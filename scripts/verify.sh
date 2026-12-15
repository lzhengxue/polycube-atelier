#!/usr/bin/env bash
# 三维多连骨牌研究台 · 一键验收
#
# 用法：
#   bash scripts/verify.sh                 # 完整验收：引擎自测 + 独立验证 + 前端构建 + 真实 Chromium E2E（含桌面开关）
#   bash scripts/verify.sh --quick         # 快速：引擎自测 + 独立验证 --quick + 前端类型检查/构建；不跑浏览器 E2E
#   bash scripts/verify.sh --no-desktop    # 完整 E2E 但跳过桌面开关实测（避免打断正在使用的服务）
#   bash scripts/verify.sh --no-e2e        # 引擎/算法/构建验收，不跑浏览器 E2E
#
# 说明：
# - 引擎与算法验证会刷新 docs/VERIFICATION.md（由 run_verification.sh 渲染）。
# - 完整 E2E 默认会使用/启停 http://127.0.0.1:5273 的本地服务（桌面开关用例会停止并重新启动它）。
# - 基准（docs/BENCHMARKS.md）单独运行：node scripts/benchmark.mjs。
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 2

QUICK=0
E2E=1
DESKTOP=1
for arg in "$@"; do
  case "$arg" in
    --quick) QUICK=1; E2E=0 ;;
    --no-e2e) E2E=0 ;;
    --no-desktop) DESKTOP=0 ;;
    --help|-h)
      sed -n '2,16p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *) echo "未知参数: $arg（可用 --quick / --no-e2e / --no-desktop / --help）" >&2; exit 2 ;;
  esac
done

LOGDIR="$ROOT/.runtime/verify"
mkdir -p "$LOGDIR"
STAMP="$(date '+%Y%m%d-%H%M%S')"
SUMMARY="$LOGDIR/verify-$STAMP.log"
: > "$SUMMARY"
PASS=0
FAIL=0
declare -a RESULTS=()

log() { echo "$@" | tee -a "$SUMMARY"; }
section() { log ""; log "════════ $* ════════"; }
record() {
  local ok="$1" name="$2" note="${3:-}"
  if [ "$ok" = "1" ]; then PASS=$((PASS+1)); RESULTS+=("PASS  $name  $note"); log "[PASS] $name $note";
  else FAIL=$((FAIL+1)); RESULTS+=("FAIL  $name  $note"); log "[FAIL] $name $note"; fi
}

section "0. 交付物检查"
for f in "engine/bin/polycube-engine" "web/dist/index.html" "server/server.mjs" "shared/presets.json" "docs/SPEC.md" "docs/ALGORITHMS.md"; do
  if [ -s "$f" ]; then record 1 "存在 $f" ""; else record 0 "存在 $f" "(缺失)"; fi
done
if [ -x "$HOME/Desktop/三维多连骨牌.command" ]; then
  record 1 "桌面开关可执行" "$HOME/Desktop/三维多连骨牌.command"
else
  record 0 "桌面开关可执行" "缺少 ~/Desktop/三维多连骨牌.command；可运行 bash scripts/install_desktop.sh 安装"
fi

section "1. 引擎 + 独立验证（scripts/run_verification.sh）"
VLOG="$LOGDIR/verification-$STAMP.log"
if [ "$QUICK" = "1" ]; then
  bash "$ROOT/scripts/run_verification.sh" --quick > "$VLOG" 2>&1
  VRC=$?
else
  bash "$ROOT/scripts/run_verification.sh" > "$VLOG" 2>&1
  VRC=$?
fi
if [ "$VRC" -eq 0 ]; then
  record 1 "独立验证" "log: $VLOG"
  grep -E "^结果：|引擎结果独立验证|总体" "$VLOG" | tail -n 3 | tee -a "$SUMMARY" >/dev/null || true
else
  record 0 "独立验证" "exit=$VRC；见 $VLOG"
  tail -n 15 "$VLOG" | tee -a "$SUMMARY" || true
fi

section "2. 前端类型检查与构建（npm run build）"
BLOG="$LOGDIR/web-build-$STAMP.log"
if (cd "$ROOT/web" && npm_config_cache="$ROOT/.npm-cache" npm run build > "$BLOG" 2>&1); then
  record 1 "前端构建" "web/dist 已更新；log: $BLOG"
else
  record 0 "前端构建" "见 $BLOG"; tail -n 20 "$BLOG" | tee -a "$SUMMARY" || true
fi

if [ "$E2E" = "1" ]; then
  section "3. 真实 Chromium 端到端验收（scripts/qa/run.sh）"
  ELOG="$LOGDIR/e2e-$STAMP.log"
  if [ -d "$ROOT/.cache/ms-playwright" ] && [ -d "$ROOT/scripts/qa/node_modules" ]; then
    if [ "$DESKTOP" = "0" ]; then
      bash "$ROOT/scripts/qa/run.sh" --skip-desktop > "$ELOG" 2>&1
      ERC=$?
    else
      bash "$ROOT/scripts/qa/run.sh" > "$ELOG" 2>&1
      ERC=$?
    fi
    if [ "$ERC" -eq 0 ]; then
      record 1 "浏览器 E2E" "log: $ELOG"
      grep -E "PASS=|SKIPPED|截图|报告" "$ELOG" | tail -n 4 | tee -a "$SUMMARY" >/dev/null || true
    else
      record 0 "浏览器 E2E" "exit=$ERC；见 $ELOG"
      tail -n 25 "$ELOG" | tee -a "$SUMMARY" || true
    fi
  else
    record 0 "浏览器 E2E" "缺少 .cache/ms-playwright 或 scripts/qa/node_modules；请先安装 Playwright（见 scripts/qa/README.md）"
  fi
fi

section "验收汇总"
for line in "${RESULTS[@]}"; do log "  $line"; done
log ""
log "PASS=$PASS FAIL=$FAIL · 日志: $SUMMARY"
if [ "$FAIL" -eq 0 ]; then
  log "✔ 一键验收通过"
  exit 0
else
  log "✘ 存在失败项，请查看上述日志"
  exit 1
fi
