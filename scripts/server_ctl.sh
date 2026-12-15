#!/bin/bash
# 三维多连骨牌研究台 · 本地服务启停控制
# 用法：bash scripts/server_ctl.sh start|stop|status|restart
#
#   start   按需构建引擎，后台启动 Node 服务（nohup，日志 .runtime/server.log，PID .runtime/server.pid），
#           等待 /api/health 成功（≤15s）；端口被未知进程占用时报错退出且不会终止未知进程。
#   stop    仅终止 PID 文件对应、命令行匹配 server/server.mjs 的本服务进程，等待端口释放；
#           超时后 SIGKILL。不会误杀其他进程。
#   status  打印服务状态；退出码：0=运行中且健康，1=异常（端口被占用/健康检查失败），3=未运行。
#   restart stop + start。
#
# 环境变量：
#   POLYCUBE_PORT     端口（默认 5273）
#   POLYCUBE_ENGINE   自定义引擎路径（默认 engine/bin/polycube-engine，自测 mock 用）
#   POLYCUBE_NODE     node 可执行文件（默认 PATH 中的 node）
#   POLYCUBE_SKIP_BUILD=1 跳过启动时的引擎按需构建（自测用）

set -uo pipefail

export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin${PATH:+:${PATH}}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT="$(cd "${SCRIPT_DIR}/.." && pwd)"
SERVER_JS="${PROJECT}/server/server.mjs"
BUILD_ENGINE="${SCRIPT_DIR}/build_engine.sh"
ENGINE_BIN="${PROJECT}/engine/bin/polycube-engine"
RUNTIME_DIR="${PROJECT}/.runtime"
PID_FILE="${RUNTIME_DIR}/server.pid"
LOG_FILE="${RUNTIME_DIR}/server.log"
HOST="127.0.0.1"
PORT="${POLYCUBE_PORT:-5273}"
URL="http://${HOST}:${PORT}"
HEALTH_URL="${URL}/api/health"
START_WAIT_SECONDS=15
KILL_WAIT_SECONDS=5

say() { printf '[server_ctl] %s\n' "${*}"; }
err() { printf '[server_ctl] 错误：%s\n' "${*}" >&2; }

# ────────────────────────── 健康检查 / 端口 ──────────────────────────

health_json() {
  curl -fsS --max-time 1 "${HEALTH_URL}" 2>/dev/null
}

health_ours() {
  local j
  j="$(health_json)" || return 1
  case "${j}" in
    *'"service":"polycube-atelier"'*) return 0 ;;
  esac
  return 1
}

health_pid() {
  local j
  j="$(health_json)" || return 1
  printf '%s' "${j}" | sed -n 's/.*"pid":\([0-9][0-9]*\).*/\1/p'
}

port_listener_pid() {
  if ! command -v lsof >/dev/null 2>&1; then return 0; fi
  lsof -nP -iTCP:"${PORT}" -sTCP:LISTEN -t 2>/dev/null | sed -n '1p'
}

port_in_use() {
  if [ -n "$(port_listener_pid)" ]; then return 0; fi
  # lsof 可能看不到其他用户的进程；再用 HTTP 探测兜底（连接成功即视为占用）
  if curl -s -o /dev/null --max-time 1 "http://${HOST}:${PORT}/" 2>/dev/null; then return 0; fi
  return 1
}

wait_health() {
  local limit="${1:-5}" waited=0
  while [ "${waited}" -lt $((limit * 4)) ]; do
    if health_ours; then return 0; fi
    sleep 0.25
    waited=$((waited + 1))
  done
  return 1
}

print_health_summary() {
  local j eng upd act que
  j="$(health_json)" || { say "健康检查：无响应"; return 0; }
  case "${j}" in
    *'"engine":{"available":true'*)
      eng="$(printf '%s' "${j}" | sed -n 's/.*"version":"\([^"]*\)".*/\1/p')"
      say "内核状态：引擎就绪${eng:+（${eng}）}"
      ;;
    *)
      say "内核状态：引擎未就绪（任务接口将返回 503；请运行 bash scripts/build_engine.sh）"
      ;;
  esac
  upd="$(printf '%s' "${j}" | sed -n 's/.*"uptimeSec":\([0-9][0-9.]*\).*/\1/p')"
  act="$(printf '%s' "${j}" | sed -n 's/.*"activeJobs":\([0-9][0-9]*\).*/\1/p')"
  que="$(printf '%s' "${j}" | sed -n 's/.*"queuedJobs":\([0-9][0-9]*\).*/\1/p')"
  say "运行中任务：${act:-0}，排队：${que:-0}，运行时长：${upd:-?}s"
  return 0
}

# ────────────────────────── 进程校验 ──────────────────────────

pid_alive() {
  [ -n "${1:-}" ] && kill -0 "${1}" 2>/dev/null
}

# 获取进程命令行：优先 ps；在受限环境（ps 不可用）退回 pgrep -fl。
process_command_line() {
  local pid="${1:-}" cmd=""
  cmd="$(ps -ww -p "${pid}" -o command= 2>/dev/null || true)"
  if [ -z "${cmd}" ] && command -v pgrep >/dev/null 2>&1; then
    cmd="$(pgrep -fl . 2>/dev/null | sed -n "s/^${pid} //p" | sed -n '1p' || true)"
  fi
  printf '%s' "${cmd}"
}

# 仅当 PID 确实是本项目 server/server.mjs 的 node 进程时才返回 0。
is_our_server_pid() {
  local pid="${1:-}" cmd cwd
  [ -n "${pid}" ] || return 1
  pid_alive "${pid}" || return 1
  cmd="$(process_command_line "${pid}")"
  [ -n "${cmd}" ] || return 1
  case "${cmd}" in
    *"${SERVER_JS}"*) return 0 ;;
  esac
  # 兼容以相对路径启动（cwd 为本项目）的情形
  case "${cmd}" in
    *server/server.mjs*)
      cwd="$(lsof -a -p "${pid}" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | sed -n '1p')"
      [ "${cwd}" = "${PROJECT}" ] && return 0
      ;;
  esac
  return 1
}

read_pid_file() {
  [ -f "${PID_FILE}" ] || return 1
  local pid
  pid="$(tr -d '[:space:]' < "${PID_FILE}" 2>/dev/null || true)"
  case "${pid}" in
    ''|*[!0-9]*) return 1 ;;
  esac
  printf '%s' "${pid}"
}

# 解析本服务正在运行的 PID：优先 PID 文件（校验命令行）；否则从健康检查取 pid 并校验。
resolve_server_pid() {
  local pid hpid
  pid="$(read_pid_file || true)"
  if [ -n "${pid}" ] && is_our_server_pid "${pid}"; then
    printf '%s' "${pid}"
    return 0
  fi
  hpid="$(health_pid || true)"
  if [ -n "${hpid}" ] && is_our_server_pid "${hpid}"; then
    printf '%s' "${hpid}"
    return 0
  fi
  return 1
}

# ────────────────────────── 引擎按需构建 ──────────────────────────

engine_build_needed() {
  if [ ! -x "${ENGINE_BIN}" ]; then return 0; fi
  if [ -f "${BUILD_ENGINE}" ] && [ "${BUILD_ENGINE}" -nt "${ENGINE_BIN}" ]; then return 0; fi
  if [ -d "${PROJECT}/engine/src" ]; then
    if [ -n "$(find "${PROJECT}/engine/src" -type f -newer "${ENGINE_BIN}" -print -quit 2>/dev/null)" ]; then return 0; fi
  fi
  if [ -d "${PROJECT}/engine/include" ]; then
    if [ -n "$(find "${PROJECT}/engine/include" -type f -newer "${ENGINE_BIN}" -print -quit 2>/dev/null)" ]; then return 0; fi
  fi
  return 1
}

ensure_engine() {
  if [ "${POLYCUBE_SKIP_BUILD:-0}" = "1" ]; then
    say "POLYCUBE_SKIP_BUILD=1，跳过引擎按需构建检查"
    return 0
  fi
  if [ -n "${POLYCUBE_ENGINE:-}" ] && [ -x "${POLYCUBE_ENGINE}" ]; then
    say "使用自定义引擎（POLYCUBE_ENGINE=${POLYCUBE_ENGINE}），跳过默认引擎构建"
    return 0
  fi
  if ! engine_build_needed; then return 0; fi
  if [ ! -f "${BUILD_ENGINE}" ]; then
    say "未找到 scripts/build_engine.sh，跳过引擎按需构建（服务仍可启动；引擎就绪前任务接口返回 503）"
    return 0
  fi
  say "按需构建引擎（bash scripts/build_engine.sh）…"
  if ! ( cd "${PROJECT}" && bash "${BUILD_ENGINE}" ); then
    err "引擎构建失败，无法启动。请修复编译错误后重试。"
    return 1
  fi
  if [ ! -x "${ENGINE_BIN}" ]; then
    err "scripts/build_engine.sh 已执行，但未找到可执行文件 engine/bin/polycube-engine。"
    return 1
  fi
  say "引擎构建完成：engine/bin/polycube-engine"
  return 0
}

# ────────────────────────── start ──────────────────────────

cmd_start() {
  mkdir -p "${RUNTIME_DIR}"
  local node
  node="$(command -v "${POLYCUBE_NODE:-node}" 2>/dev/null || true)"
  if [ -z "${node}" ]; then
    err "未找到 node 可执行文件，请安装 Node 24（或设置 POLYCUBE_NODE）。"
    return 1
  fi
  if [ ! -f "${SERVER_JS}" ]; then
    err "缺少 server/server.mjs。"
    return 1
  fi
  if ! command -v curl >/dev/null 2>&1; then
    err "未找到 curl，无法进行健康检查。"
    return 1
  fi

  # 1) 已有 PID 文件
  local pid
  pid="$(read_pid_file || true)"
  if [ -n "${pid}" ]; then
    if pid_alive "${pid}" && is_our_server_pid "${pid}"; then
      if wait_health 5; then
        say "服务已在运行（PID ${pid}）· ${URL}"
        print_health_summary
        return 0
      fi
      err "已有服务进程（PID ${pid}）但健康检查失败；可运行 bash scripts/server_ctl.sh restart 重试。"
      return 1
    fi
    say "清理失效的 PID 文件（PID ${pid:-?} 已不存在或不是本服务）。"
    rm -f "${PID_FILE}"
  fi

  # 2) 健康检查 / 端口占用
  if health_ours; then
    local hpid
    hpid="$(health_pid || true)"
    if [ -n "${hpid}" ] && is_our_server_pid "${hpid}"; then
      printf '%s\n' "${hpid}" > "${PID_FILE}"
      say "服务已在运行（PID ${hpid}，来自健康检查）· ${URL}"
      print_health_summary
      return 0
    fi
    say "检测到本服务已在端口 ${PORT} 运行（未记录 PID）· ${URL}"
    print_health_summary
    return 0
  fi
  if port_in_use; then
    local occ
    occ="$(port_listener_pid || true)"
    err "端口 ${PORT} 已被其他进程占用${occ:+（PID ${occ}）}，不会终止未知进程。请先释放该端口，或设置 POLYCUBE_PORT 使用其他端口。"
    return 1
  fi

  # 3) 按需构建引擎
  if ! ensure_engine; then return 1; fi

  # 前端产物提示（不阻塞启动：服务会返回构建提示页）
  if [ ! -f "${PROJECT}/web/dist/index.html" ]; then
    say "提示：web/dist 尚未构建，页面将显示构建提示；可运行 bash scripts/build_all.sh。"
  fi

  # 4) 日志轮转 + 启动标记（服务日志写 stdout，这里重定向到 server.log）
  if [ -f "${LOG_FILE}" ]; then
    local size
    size="$(wc -c < "${LOG_FILE}" 2>/dev/null | tr -d '[:space:]')"
    if [ -n "${size}" ] && [ "${size}" -gt 8388608 ]; then
      mv -f "${LOG_FILE}" "${LOG_FILE}.1" 2>/dev/null || true
    fi
  fi
  printf '\n[%s] [ctl] 启动服务（PORT=%s，NODE=%s）\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "${PORT}" "${node}" >> "${LOG_FILE}"

  # 5) nohup 后台启动并脱离终端；POLYCUBE_LOG_FILE="" 关闭服务自写文件（避免与重定向重复）
  local -a env_args=(POLYCUBE_LOG_FILE= "POLYCUBE_PORT=${PORT}")
  if [ -n "${POLYCUBE_ENGINE:-}" ]; then env_args+=("POLYCUBE_ENGINE=${POLYCUBE_ENGINE}"); fi
  nohup env "${env_args[@]}" "${node}" "${SERVER_JS}" >> "${LOG_FILE}" 2>&1 < /dev/null &
  local child=${!}
  printf '%s\n' "${child}" > "${PID_FILE}"
  say "正在启动服务（PID ${child}）…"

  # 6) 等待健康检查（≤15s），且必须是我们刚启动的这个进程
  local waited=0 hpid=""
  while [ "${waited}" -lt $((START_WAIT_SECONDS * 4)) ]; do
    if health_ours; then
      hpid="$(health_pid || true)"
      if [ "${hpid}" = "${child}" ]; then
        say "服务已启动（PID ${child}）· ${URL}"
        print_health_summary
        return 0
      fi
      break
    fi
    if ! pid_alive "${child}"; then break; fi
    sleep 0.25
    waited=$((waited + 1))
  done

  err "服务启动失败或健康检查超时（${START_WAIT_SECONDS}s）。日志尾部如下："
  if [ -f "${LOG_FILE}" ]; then tail -n 30 "${LOG_FILE}" >&2; fi
  # 清理：只终止刚启动的进程（校验命令行）
  if pid_alive "${child}" && is_our_server_pid "${child}"; then
    kill -TERM "${child}" 2>/dev/null || true
    local i
    for i in 1 2 3 4 5 6 7 8 9 10; do
      pid_alive "${child}" || break
      sleep 0.2
    done
    if pid_alive "${child}"; then kill -KILL "${child}" 2>/dev/null || true; fi
  fi
  rm -f "${PID_FILE}"
  return 1
}

# ────────────────────────── stop ──────────────────────────

cmd_stop() {
  local pid=""
  pid="$(resolve_server_pid || true)"

  if [ -z "${pid}" ]; then
    # 处理失效 / 非本服务的 PID 文件
    if [ -f "${PID_FILE}" ]; then
      local stale
      stale="$(read_pid_file || true)"
      if [ -n "${stale}" ] && pid_alive "${stale}" && ! is_our_server_pid "${stale}"; then
        err "PID 文件中的进程（PID ${stale}）命令行不匹配本服务，拒绝终止；已清理失效 PID 文件。"
      fi
      rm -f "${PID_FILE}"
    fi
    if health_ours; then
      err "端口 ${PORT} 上有本服务响应，但无法定位到匹配的 PID；请检查端口占用（lsof -nP -iTCP:${PORT} -sTCP:LISTEN）后手动处理。"
      return 1
    fi
    if port_in_use; then
      local occ
      occ="$(port_listener_pid || true)"
      say "端口 ${PORT} 被其他进程占用${occ:+（PID ${occ}）}，非本服务，未做处理。"
      return 1
    fi
    say "服务未在运行。"
    return 0
  fi

  say "正在停止服务（PID ${pid}）…"
  kill -TERM "${pid}" 2>/dev/null || true
  local waited=0
  while [ "${waited}" -lt $((KILL_WAIT_SECONDS * 4)) ]; do
    if ! pid_alive "${pid}"; then break; fi
    sleep 0.25
    waited=$((waited + 1))
  done
  if pid_alive "${pid}"; then
    say "进程未在 ${KILL_WAIT_SECONDS}s 内退出，发送 SIGKILL…"
    kill -KILL "${pid}" 2>/dev/null || true
    sleep 0.5
  fi

  # 等待端口释放（最多 3s）
  waited=0
  while [ "${waited}" -lt 12 ]; do
    if ! port_in_use; then break; fi
    sleep 0.25
    waited=$((waited + 1))
  done

  rm -f "${PID_FILE}"
  if pid_alive "${pid}"; then
    err "无法终止服务进程 PID ${pid}。"
    return 1
  fi
  if port_in_use; then
    err "服务进程已退出，但端口 ${PORT} 仍被占用，请检查是否有残留进程。"
    return 1
  fi
  say "已停止（PID ${pid}），端口 ${PORT} 已释放。"
  return 0
}

# ────────────────────────── status ──────────────────────────

cmd_status() {
  local pid=""
  pid="$(resolve_server_pid || true)"

  if [ -n "${pid}" ]; then
    if health_ours; then
      say "运行中（PID ${pid}）· ${URL}"
      print_health_summary
      return 0
    fi
    err "进程存在（PID ${pid}）但健康检查失败（${HEALTH_URL} 无响应或响应异常）。"
    if [ -f "${LOG_FILE}" ]; then
      say "日志尾部："
      tail -n 10 "${LOG_FILE}"
    fi
    return 1
  fi

  local stale=""
  stale="$(read_pid_file || true)"
  if [ -n "${stale}" ] && pid_alive "${stale}" && ! is_our_server_pid "${stale}"; then
    err "PID 文件中的进程（PID ${stale}）不是本服务。"
  fi
  if health_ours; then
    say "运行中（未记录 PID）· ${URL}"
    print_health_summary
    return 0
  fi
  if port_in_use; then
    local occ
    occ="$(port_listener_pid || true)"
    err "端口 ${PORT} 被其他进程占用${occ:+（PID ${occ}）}，本服务未运行。"
    return 1
  fi
  say "未运行（${URL}）"
  return 3
}

# ────────────────────────── restart ──────────────────────────

cmd_restart() {
  local rc=0
  cmd_stop || rc=${?}
  if [ "${rc}" -ne 0 ]; then
    err "停止阶段失败（退出码 ${rc}），取消重启。"
    return "${rc}"
  fi
  cmd_start
}

# ────────────────────────── main ──────────────────────────

# 不依赖调用方当前目录（.command / 终端 / 自动化均可在任意 cwd 执行）
cd "${PROJECT}" 2>/dev/null || { err "无法进入项目目录：${PROJECT}"; exit 1; }

case "${1:-}" in
  start) cmd_start ;;
  stop) cmd_stop ;;
  status) cmd_status ;;
  restart) cmd_restart ;;
  *)
    printf '用法：bash scripts/server_ctl.sh <start|stop|status|restart>\n' >&2
    exit 2
    ;;
esac
