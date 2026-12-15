#!/usr/bin/env bash
# Engine self-test entry point (used by scripts/run_verification.sh and developers).
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$DIR/../.." && pwd)"
if [ ! -x "$ROOT/engine/bin/polycube-engine" ]; then
  echo "[engine-tests] binary missing, building..."
  bash "$ROOT/scripts/build_engine.sh"
fi
if command -v python3 >/dev/null 2>&1; then
  PY=python3
elif [ -x /usr/bin/python3 ]; then
  PY=/usr/bin/python3
else
  echo "[engine-tests] python3 not found" >&2
  exit 2
fi
exec "$PY" "$DIR/run_tests.py" "$@"
