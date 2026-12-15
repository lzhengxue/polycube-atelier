#!/bin/bash
# 三维多连骨牌研究台 · 桌面启停开关
# 本文件由 scripts/install_desktop.sh 从 scripts/polycube.command.tpl 生成；重新安装会覆盖。
#
# 双击 / 终端执行：
#   - 服务未运行：按需构建（引擎或前端产物缺失时）→ 启动本地服务 → 打开浏览器 http://127.0.0.1:5273
#   - 服务已运行：停止服务并打印状态
# 可反复执行；不依赖当前目录；只会停止本项目的 server/server.mjs 进程，不影响其他服务。
#
# 可选环境变量：
#   POLYCUBE_NO_PAUSE=1  结束后不等待按键（自动化测试用）
#   POLYCUBE_NO_OPEN=1   不自动打开浏览器
#   POLYCUBE_SKIP_BUILD=1 跳过按需构建检查
#   POLYCUBE_PORT=xxxx   使用非默认端口（默认 5273）
#   POLYCUBE_ENGINE=path 使用自定义引擎可执行文件（自测 mock 用）

set -uo pipefail

export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin${PATH:+:${PATH}}"

PROJECT="@@PROJECT_DIR@@"
PORT="${POLYCUBE_PORT:-@@PORT@@}"
URL="http://127.0.0.1:${PORT}"
CTL="${PROJECT}/scripts/server_ctl.sh"
BUILD_ALL="${PROJECT}/scripts/build_all.sh"
LOG_FILE="${PROJECT}/.runtime/server.log"

say() { printf '%s\n' "${*}"; }
err() { printf '[错误] %s\n' "${*}" >&2; }

# 仅在交互终端（双击打开 Terminal 窗口）时等待按键；管道 / 重定向 / 自动化场景直接退出。
pause_and_exit() {
  local code="${1:-0}"
  if [ -t 0 ] && [ -t 1 ] && [ -z "${POLYCUBE_NO_PAUSE:-}" ]; then
    printf '\n按任意键关闭此窗口…'
    IFS= read -r -n 1 -s _key || true
    printf '\n'
  fi
  exit "${code}"
}

is_running() {
  local j
  j="$(curl -fsS --max-time 1 "http://127.0.0.1:${PORT}/api/health" 2>/dev/null)" || return 1
  case "${j}" in
    *'"service":"polycube-atelier"'*) return 0 ;;
  esac
  return 1
}

print_status() {
  local j eng pid
  j="$(curl -fsS --max-time 1 "http://127.0.0.1:${PORT}/api/health" 2>/dev/null || true)"
  if [ -z "${j}" ]; then
    say "状态：健康检查无响应（${URL}）"
    return 0
  fi
  pid="$(printf '%s' "${j}" | sed -n 's/.*"pid":\([0-9][0-9]*\).*/\1/p')"
  case "${j}" in
    *'"engine":{"available":true'*) eng="内核就绪" ;;
    *) eng="内核未就绪（请运行 bash scripts/build_all.sh）" ;;
  esac
  say "状态：运行中 · ${eng} · PID ${pid:-?} · ${URL}"
  return 0
}

say "=== 三维多连骨牌研究台 ==="
say "项目目录：${PROJECT}"

if [ ! -f "${CTL}" ]; then
  err "缺少 scripts/server_ctl.sh，无法启停服务。"
  pause_and_exit 1
fi
if ! command -v curl >/dev/null 2>&1; then
  err "未找到 curl，无法检查服务状态。"
  pause_and_exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  err "未找到 node（需要 Node 24），请安装后重试。"
  pause_and_exit 1
fi

cd "${PROJECT}" 2>/dev/null || { err "无法进入项目目录：${PROJECT}"; pause_and_exit 1; }

# ── 情况 1：服务已运行 → 停止 ──
if is_running; then
  say "检测到研究台服务正在运行，正在停止…"
  if bash "${CTL}" stop; then
    say "已停止 三维多连骨牌研究台（端口 ${PORT} 已释放）。"
    pause_and_exit 0
  else
    err "停止服务失败，请查看上方输出与日志：${LOG_FILE}"
    pause_and_exit 1
  fi
fi

# ── 情况 2：服务未运行 → 按需构建 → 启动 → 打开浏览器 ──
if [ "${POLYCUBE_SKIP_BUILD:-0}" != "1" ]; then
  need_build=0
  reason=""
  if [ -n "${POLYCUBE_ENGINE:-}" ] && [ -x "${POLYCUBE_ENGINE}" ]; then
    : # 使用自定义引擎（自测 mock），视为引擎已就绪
  elif [ ! -x "${PROJECT}/engine/bin/polycube-engine" ]; then
    need_build=1
    reason="引擎二进制缺失"
  elif [ ! -f "${PROJECT}/web/dist/index.html" ]; then
    need_build=1
    reason="前端构建产物缺失"
  fi
  if [ "${need_build}" = "1" ]; then
    say "检测到${reason}，开始构建（scripts/build_all.sh）…"
    if [ ! -f "${BUILD_ALL}" ]; then
      err "缺少 scripts/build_all.sh，无法自动构建。"
      pause_and_exit 1
    fi
    if ! bash "${BUILD_ALL}"; then
      err "构建失败，无法启动研究台。请修复构建错误后重试。"
      pause_and_exit 1
    fi
  fi
fi

say "正在启动本地服务…"
if ! bash "${CTL}" start; then
  err "启动失败，请查看上方输出与日志：${LOG_FILE}"
  pause_and_exit 1
fi

# 再次确认健康检查（server_ctl 已等待，最多 15s；这里再兜底 15s）
ok=0
for ((i = 0; i < 60; i++)); do
  if is_running; then ok=1; break; fi
  sleep 0.25
done
if [ "${ok}" != "1" ]; then
  err "服务健康检查超时，请查看日志：${LOG_FILE}"
  if [ -f "${LOG_FILE}" ]; then tail -n 20 "${LOG_FILE}" >&2; fi
  pause_and_exit 1
fi

print_status
if [ -z "${POLYCUBE_NO_OPEN:-}" ] && command -v open >/dev/null 2>&1; then
  open "${URL}" >/dev/null 2>&1 || say "（未能自动打开浏览器，请手动访问 ${URL}）"
fi
say "研究台地址：${URL}"
say "再次双击桌面图标（或运行 bash \"${CTL}\" stop）即可停止服务。"
say "日志：${LOG_FILE}"
pause_and_exit 0
