#!/usr/bin/env bash
# 一键独立验证 · 三维多连骨牌研究台（T3）
#   1) 独立参考算法自检 + 生成 fixtures（reference_verify.py，不调用引擎）
#   2) 引擎自测（若 engine/tests 或 engine/bin 提供可执行入口）
#   3) 引擎结果独立证书验证（verify_certificates.mjs --run，内置参考比对）
#   4) 生成/更新 docs/VERIFICATION.md
#
# 用法：
#   bash scripts/run_verification.sh [--quick] [--with-benchmark] [--no-write-doc] [--engine PATH]
# 退出码：0 全部通过；1 有失败项；2 引擎尚未就绪（离线部分通过）。
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 3

QUICK=0
WITH_BENCH=0
WRITE_DOC=1
ENGINE="$ROOT/engine/bin/polycube-engine"
while [ $# -gt 0 ]; do
  case "$1" in
    --quick) QUICK=1 ;;
    --with-benchmark) WITH_BENCH=1 ;;
    --no-write-doc) WRITE_DOC=0 ;;
    --engine) shift; ENGINE="${1:-$ENGINE}" ;;
    --help|-h)
      echo "用法: bash scripts/run_verification.sh [--quick] [--with-benchmark] [--no-write-doc] [--engine PATH]"
      exit 0
      ;;
    *) echo "未知参数: $1" >&2; exit 3 ;;
  esac
  shift
done

RUN_DIR="$ROOT/scripts/fixtures/verification/latest"
LOG_DIR="$RUN_DIR/logs"
RAW_DIR="$RUN_DIR/raw"
rm -rf "$RUN_DIR"
mkdir -p "$LOG_DIR" "$RAW_DIR"

CMD_REF="python3 scripts/reference_verify.py --self-check --emit-fixtures scripts/fixtures/reference_cases.json"
CMD_VERIFY="node scripts/verify_certificates.mjs --run --json-out scripts/fixtures/verification/latest/verify.json --raw-dir scripts/fixtures/verification/latest/raw"
if [ "$QUICK" = "1" ]; then CMD_VERIFY="$CMD_VERIFY --quick"; fi
CMD_SELFCHECK="node scripts/verify_certificates.mjs --self-test"
CMD_BENCH="node scripts/benchmark.mjs --profile quick"
COMMANDS=()

echo "======================================================================="
echo " 三维多连骨牌 · 独立验证（run_verification.sh）"
echo " 工作目录: $ROOT"
echo " 引擎: $ENGINE"
echo " 模式: $([ "$QUICK" = "1" ] && echo quick || echo 完整)  ·  时间(UTC): $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "======================================================================="

# ---------------------------------------------------------------- 1) 参考算法
echo ""
echo "[1/4] 独立参考算法自检 + 生成 fixtures ..."
SELFCHECK_STATUS="FAIL"; SELFCHECK_SUMMARY=""
python3 scripts/reference_verify.py --self-check --emit-fixtures scripts/fixtures/reference_cases.json > "$LOG_DIR/reference_selfcheck.log" 2>&1
REF_RC=$?
PASS_N=$(grep -c "  PASS " "$LOG_DIR/reference_selfcheck.log" 2>/dev/null || true)
FAIL_N=$(grep -c "  FAIL " "$LOG_DIR/reference_selfcheck.log" 2>/dev/null || true)
if [ "$REF_RC" = "0" ]; then SELFCHECK_STATUS="PASS"; else SELFCHECK_STATUS="FAIL"; fi
SELFCHECK_SUMMARY="$PASS_N 项 PASS, $FAIL_N 项 FAIL"
tail -n 4 "$LOG_DIR/reference_selfcheck.log"
echo " -> 参考自检: ${SELFCHECK_STATUS}（${SELFCHECK_SUMMARY}）"
COMMANDS+=("[$( [ "$SELFCHECK_STATUS" = "PASS" ] && echo PASS || echo FAIL )] $CMD_REF")
if [ -f "$ROOT/scripts/fixtures/reference_cases.json" ]; then
  cp "$ROOT/scripts/fixtures/reference_cases.json" "$RUN_DIR/reference_cases.json" 2>/dev/null || true
fi

# ------------------------------------------------------- 1b) 验证器数学自检
echo ""
echo "[1b] 验证器数学核心自检（node verify_certificates.mjs --self-test）..."
node scripts/verify_certificates.mjs --self-test > "$LOG_DIR/verifier_selftest.log" 2>&1
VSELF_RC=$?
if [ "$VSELF_RC" = "0" ]; then VSELF_STATUS="PASS"; else VSELF_STATUS="FAIL"; fi
tail -n 3 "$LOG_DIR/verifier_selftest.log"
echo " -> 验证器自检: $VSELF_STATUS"
COMMANDS+=("[$( [ "$VSELF_STATUS" = "PASS" ] && echo PASS || echo FAIL )] $CMD_SELFCHECK")

# ---------------------------------------------------------------- 2) 引擎自测
echo ""
echo "[2/4] 引擎自测 ..."
SELFTEST_RAN=0; SELFTEST_STATUS="SKIP"; SELFTEST_CMD=""; SELFTEST_EXIT=""
ENGINE_AVAILABLE=0
if [ -x "$ENGINE" ]; then ENGINE_AVAILABLE=1; fi
if [ "$ENGINE_AVAILABLE" = "1" ]; then
  SELFTEST_TARGET=""
  for cand in "engine/tests/run_tests.sh:bash" "engine/tests/run.sh:bash" "engine/tests/selftest.sh:bash" "engine/tests/test.sh:bash" "engine/tests/run_tests.py:python3" "engine/tests/selftest.py:python3" "engine/tests/run.py:python3" "engine/tests/selftest:direct" "engine/bin/engine-tests:direct" "engine/bin/polycube-engine-tests:direct" "engine/bin/engine-selftest:direct"; do
    p="${cand%%:*}"; kind="${cand##*:}"
    if [ -f "$ROOT/$p" ]; then SELFTEST_TARGET="$p|$kind"; break; fi
  done
  # 通用查找：engine/tests/*.sh、engine/tests/{run_,selftest,test_}*.py、engine/bin/*test* 可执行文件
  if [ -z "$SELFTEST_TARGET" ]; then
    for f in "$ROOT"/engine/tests/*.sh; do
      if [ -f "$f" ]; then SELFTEST_TARGET="engine/tests/$(basename "$f")|bash"; break; fi
    done
  fi
  if [ -z "$SELFTEST_TARGET" ]; then
    for pat in "run_*.py" "selftest*.py" "test_*.py"; do
      for f in "$ROOT"/engine/tests/$pat; do
        if [ -f "$f" ]; then SELFTEST_TARGET="engine/tests/$(basename "$f")|python3"; break 2; fi
      done
    done
  fi
  if [ -z "$SELFTEST_TARGET" ]; then
    for f in "$ROOT"/engine/bin/*test* "$ROOT"/engine/bin/*selftest*; do
      if [ -x "$f" ] && [ -f "$f" ]; then SELFTEST_TARGET="engine/bin/$(basename "$f")|direct"; break; fi
    done
  fi
  if [ -n "$SELFTEST_TARGET" ]; then
    p="${SELFTEST_TARGET%%|*}"; kind="${SELFTEST_TARGET##*|}"
    SELFTEST_RAN=1
    case "$kind" in
      bash) SELFTEST_CMD="bash $p" ;;
      python3) SELFTEST_CMD="python3 $p" ;;
      direct) SELFTEST_CMD="bash $p" ;;
    esac
    bash -c "$SELFTEST_CMD" > "$LOG_DIR/engine_selftest.log" 2>&1
    SELFTEST_EXIT=$?
    if [ "$SELFTEST_EXIT" = "0" ]; then SELFTEST_STATUS="PASS"; else SELFTEST_STATUS="FAIL"; fi
    echo " 运行: $SELFTEST_CMD -> ${SELFTEST_STATUS} (exit $SELFTEST_EXIT)"
    tail -n 6 "$LOG_DIR/engine_selftest.log" | sed 's/^/   /'
    COMMANDS+=("[$SELFTEST_STATUS] $SELFTEST_CMD")
  else
    echo " 未发现引擎自测入口（engine/tests/run_tests.sh 等）；跳过。"
    echo " 已查找: engine/tests/run_tests.sh|run.sh|selftest.sh|test.sh|run_tests.py|selftest.py|run.py、engine/tests/*.sh、engine/tests/{run_,selftest,test_}*.py、engine/bin/{engine-tests,polycube-engine-tests,engine-selftest}、engine/bin/*test* 可执行文件"
    : > "$LOG_DIR/engine_selftest.log"
  fi
else
  echo " 引擎不存在（${ENGINE}）：跳过引擎自测与结果验证。"
  echo " 请运行 bash scripts/build_engine.sh 构建后重新执行本脚本。"
fi

# ---------------------------------------------------------------- 3) 结果验证
VERIFY_STATUS="SKIP"; VERIFY_RC=""
if [ "$ENGINE_AVAILABLE" = "1" ]; then
  echo ""
  echo "[3/4] 引擎结果独立证书验证（${CMD_VERIFY}）..."
  node scripts/verify_certificates.mjs --run --json-out "$RUN_DIR/verify.json" --raw-dir "$RAW_DIR" $( [ "$QUICK" = "1" ] && echo --quick ) > "$LOG_DIR/verify.log" 2>&1
  VERIFY_RC=$?
  if [ "$VERIFY_RC" = "0" ]; then VERIFY_STATUS="PASS"; else VERIFY_STATUS="FAIL"; fi
  tail -n 14 "$LOG_DIR/verify.log"
  echo " -> 结果验证: $VERIFY_STATUS (exit $VERIFY_RC)"
  COMMANDS+=("[$VERIFY_STATUS] $CMD_VERIFY")
else
  echo ""
  echo "[3/4] 引擎不存在：跳过结果验证。"
fi

# ---------------------------------------------------------------- 3b) 可选基准
if [ "$WITH_BENCH" = "1" ] && [ "$ENGINE_AVAILABLE" = "1" ]; then
  echo ""
  echo "[3b] 基准测试（quick profile）..."
  node scripts/benchmark.mjs --profile quick > "$LOG_DIR/benchmark.log" 2>&1
  BENCH_RC=$?
  echo " -> benchmark: $([ "$BENCH_RC" = "0" ] && echo PASS || echo FAIL) (exit $BENCH_RC)；结果见 docs/BENCHMARKS.md"
  COMMANDS+=("[$( [ "$BENCH_RC" = "0" ] && echo PASS || echo FAIL )] $CMD_BENCH")
else
  CMD_BENCH=""
fi

# ---------------------------------------------------------------- 4) 元数据 + 渲染
echo ""
echo "[4/4] 生成验证元数据并渲染 docs/VERIFICATION.md ..."
ENGINE_SHA=""; ENGINE_SIZE=""; ENGINE_MTIME=""
if [ "$ENGINE_AVAILABLE" = "1" ]; then
  ENGINE_SHA=$(shasum -a 256 "$ENGINE" 2>/dev/null | awk '{print $1}')
  ENGINE_SIZE=$(wc -c < "$ENGINE" | tr -d ' ')
  ENGINE_MTIME=$(python3 - "$ENGINE" <<'PY'
import os, sys, datetime
print(datetime.datetime.fromtimestamp(os.path.getmtime(sys.argv[1]), datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'))
PY
)
fi
REF_SHA=""
if [ -f "$RUN_DIR/reference_cases.json" ]; then REF_SHA=$(shasum -a 256 "$RUN_DIR/reference_cases.json" | awk '{print $1}'); fi
HOSTNAME_V=$(hostname)
PLATFORM_V="$(uname -s) $(uname -r) $(uname -m)"
if [ "$(uname -s)" = "Darwin" ]; then
  CPU_V=$(sysctl -n machdep.cpu.brand_string 2>/dev/null || echo unknown)
  CORES_V=$(sysctl -n hw.ncpu 2>/dev/null || echo unknown)
else
  CPU_V=$(grep -m1 "model name" /proc/cpuinfo 2>/dev/null | cut -d: -f2- | sed 's/^ *//' || echo unknown)
  CORES_V=$(nproc 2>/dev/null || echo unknown)
fi
NODE_V=$(node --version 2>/dev/null || echo unknown)
PY_V=$(python3 --version 2>&1 || echo unknown)

# 计算总体状态
OVERALL="PASS"; EXIT_CODE=0
if [ "$SELFCHECK_STATUS" != "PASS" ] || [ "$VSELF_STATUS" != "PASS" ] || [ "$SELFTEST_STATUS" = "FAIL" ] || [ "$VERIFY_STATUS" = "FAIL" ]; then
  OVERALL="FAIL"; EXIT_CODE=1
fi
if [ "$ENGINE_AVAILABLE" = "0" ]; then
  OVERALL="NO_ENGINE"; EXIT_CODE=2
fi

RUN_DIR="$RUN_DIR" QUICK="$QUICK" OVERALL="$OVERALL" ENGINE_AVAILABLE="$ENGINE_AVAILABLE" ENGINE="$ENGINE" ENGINE_SHA="$ENGINE_SHA" ENGINE_SIZE="$ENGINE_SIZE" ENGINE_MTIME="$ENGINE_MTIME" \
SELFCHECK_STATUS="$SELFCHECK_STATUS" SELFCHECK_SUMMARY="$SELFCHECK_SUMMARY" VSELF_STATUS="$VSELF_STATUS" \
SELFTEST_RAN="$SELFTEST_RAN" SELFTEST_STATUS="$SELFTEST_STATUS" SELFTEST_CMD="$SELFTEST_CMD" SELFTEST_EXIT="$SELFTEST_EXIT" \
VERIFY_STATUS="$VERIFY_STATUS" VERIFY_RC="$VERIFY_RC" REF_SHA="$REF_SHA" \
HOSTNAME_V="$HOSTNAME_V" PLATFORM_V="$PLATFORM_V" CPU_V="$CPU_V" CORES_V="$CORES_V" NODE_V="$NODE_V" PY_V="$PY_V" ROOT_V="$ROOT" \
python3 - "$RUN_DIR" "${COMMANDS[@]}" <<'PY'
import json, os, sys, datetime
run_dir = sys.argv[1]
commands = sys.argv[2:]
env = os.environ
meta = {
    "generatedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "env": {
        "hostname": env.get("HOSTNAME_V", ""),
        "platform": env.get("PLATFORM_V", ""),
        "cpu": env.get("CPU_V", ""),
        "cores": env.get("CORES_V", ""),
        "node": env.get("NODE_V", ""),
        "python": env.get("PY_V", ""),
    },
    "engine": {
        "available": env.get("ENGINE_AVAILABLE") == "1",
        "path": os.path.relpath(env.get("ENGINE", ""), env.get("ROOT_V", ".")) if env.get("ENGINE") else "",
        "sha256": env.get("ENGINE_SHA", ""),
        "sizeBytes": int(env["ENGINE_SIZE"]) if env.get("ENGINE_SIZE") else None,
        "mtime": env.get("ENGINE_MTIME", ""),
    },
    "quick": env.get("QUICK") == "1",
    "commands": commands,
    "referenceSha256": env.get("REF_SHA", ""),
    "selfcheck": {
        "status": env.get("SELFCHECK_STATUS", ""),
        "summary": env.get("SELFCHECK_SUMMARY", ""),
        "logFile": "logs/reference_selfcheck.log",
    },
    "verifierSelfTest": {
        "status": env.get("VSELF_STATUS", ""),
        "logFile": "logs/verifier_selftest.log",
    },
    "selftest": {
        "ran": env.get("SELFTEST_RAN") == "1",
        "status": env.get("SELFTEST_STATUS", ""),
        "command": env.get("SELFTEST_CMD", ""),
        "exitCode": env.get("SELFTEST_EXIT", ""),
        "logFile": "logs/engine_selftest.log",
    },
    "verify": {
        "status": env.get("VERIFY_STATUS", ""),
        "exitCode": env.get("VERIFY_RC", ""),
        "logFile": "logs/verify.log",
        "jsonFile": "verify.json",
    },
    "overall": {
        "status": env.get("OVERALL", ""),
    },
}
with open(os.path.join(run_dir, "meta.json"), "w", encoding="utf-8") as fh:
    json.dump(meta, fh, ensure_ascii=False, indent=2)
    fh.write("\n")
print("meta.json written")
PY

if [ "$WRITE_DOC" = "1" ]; then
  python3 scripts/fixtures/render_verification_doc.py --run-dir "$RUN_DIR" --out "$ROOT/docs/VERIFICATION.md"
fi

echo ""
echo "======================================================================="
echo " 验证汇总: 参考自检=$SELFCHECK_STATUS · 验证器自检=$VSELF_STATUS · 引擎自测=$SELFTEST_STATUS · 结果验证=$VERIFY_STATUS · 总体=$OVERALL"
echo " 记录目录: $RUN_DIR"
if [ "$WRITE_DOC" = "1" ]; then echo " 报告: $ROOT/docs/VERIFICATION.md"; fi
if [ "$OVERALL" = "NO_ENGINE" ]; then
  echo " 引擎尚未就绪：离线部分已通过；构建引擎后请重新运行本脚本完成验证。"
fi
echo "======================================================================="
exit "$EXIT_CODE"
