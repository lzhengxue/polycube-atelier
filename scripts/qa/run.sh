#!/bin/bash
# 三维多连骨牌 QA：固定本地 Playwright 环境后运行 E2E 验收
# 用法：bash scripts/qa/run.sh [e2e.mjs 的参数，如 --skip-desktop --only=initial]
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT="$(cd "$SCRIPT_DIR/../.." && pwd)"
export PLAYWRIGHT_BROWSERS_PATH="$PROJECT/.cache/ms-playwright"
export npm_config_cache="$PROJECT/.npm-cache"
cd "$PROJECT"
exec node "$PROJECT/scripts/e2e.mjs" "$@"
