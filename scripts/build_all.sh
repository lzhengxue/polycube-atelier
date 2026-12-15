#!/bin/bash
# 三维多连骨牌研究台 · 一键构建引擎与前端
# 用法：bash scripts/build_all.sh
#
#   1) 引擎：调用 scripts/build_engine.sh（若存在）→ engine/bin/polycube-engine
#   2) 前端：web 目录下 npm install（若缺 node_modules，使用工作区 .npm-cache）→ npm run build → web/dist
#
# 前端工程尚未就绪（缺 web/package.json 等）时会给出清晰错误并退出非 0。

set -uo pipefail

export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin${PATH:+:${PATH}}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT="$(cd "${SCRIPT_DIR}/.." && pwd)"
NPM_CACHE="${PROJECT}/.npm-cache"

say() { printf '[build_all] %s\n' "${*}"; }
err() { printf '[build_all] 错误：%s\n' "${*}" >&2; }

cd "${PROJECT}" || { err "无法进入项目目录：${PROJECT}"; exit 1; }

# ────────────── 0) 前端工程就绪检查（先于引擎构建，保证“前端未就绪”有清晰错误） ──────────────

if [ ! -f "${PROJECT}/web/package.json" ]; then
  err "前端工程尚未就绪：缺少 web/package.json。请等待前端脚手架（ui-core）完成后再运行本脚本。"
  exit 1
fi
if [ ! -f "${PROJECT}/web/index.html" ]; then
  err "前端工程尚未就绪：缺少 web/index.html。请等待前端脚手架（ui-core）完成后再运行本脚本。"
  exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  err "未找到 npm，请安装 Node 24（自带 npm）后重试。"
  exit 1
fi

# ────────────── 1) 引擎 ──────────────

say "=== 1/2 构建引擎 ==="
if [ -f "${SCRIPT_DIR}/build_engine.sh" ]; then
  if ! bash "${SCRIPT_DIR}/build_engine.sh"; then
    err "引擎构建失败（scripts/build_engine.sh 返回非 0）。"
    exit 1
  fi
else
  say "未找到 scripts/build_engine.sh，跳过引擎构建。"
fi
if [ ! -x "${PROJECT}/engine/bin/polycube-engine" ]; then
  err "引擎产物缺失或不可执行：engine/bin/polycube-engine。请确认 engine-dev 已交付源代码与 scripts/build_engine.sh。"
  exit 1
fi
say "引擎就绪：engine/bin/polycube-engine"

# ────────────── 2) 前端 ──────────────

say "=== 2/2 构建前端 ==="
say "Node: $(node --version 2>/dev/null || echo '未知') · npm: $(npm --version 2>/dev/null || echo '未知')"

if [ ! -d "${PROJECT}/web/node_modules" ]; then
  say "安装前端依赖（npm install，缓存目录 .npm-cache）…"
  if ! ( cd "${PROJECT}/web" && npm_config_cache="${NPM_CACHE}" npm install --no-audit --no-fund ); then
    err "前端依赖安装失败。请检查网络或 .npm-cache 缓存后重试。"
    exit 1
  fi
else
  say "web/node_modules 已存在，跳过依赖安装。"
fi

say "执行前端构建（npm run build）…"
if ! ( cd "${PROJECT}/web" && npm run build ); then
  err "前端构建失败（npm run build 返回非 0）。"
  exit 1
fi

if [ ! -f "${PROJECT}/web/dist/index.html" ]; then
  err "前端构建结束但未找到 web/dist/index.html，构建产物不完整。"
  exit 1
fi

say "=== 构建完成 ==="
say "引擎：engine/bin/polycube-engine"
say "前端：web/dist/index.html"
