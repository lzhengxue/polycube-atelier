#!/bin/bash
# 安装桌面启停开关：~/Desktop/三维多连骨牌.command
# 用法：bash scripts/install_desktop.sh
#
# 从 scripts/polycube.command.tpl 生成自包含脚本，内嵌本工作区绝对路径（含中文/空格，全部加引号），
# 并 chmod +x。可重复执行（覆盖旧文件）。
#
# 环境变量：
#   POLYCUBE_PORT        写入 .command 的默认端口（默认 5273）
#   POLYCUBE_DESKTOP_DIR 安装目录（默认 $HOME/Desktop；自动化测试可覆盖）

set -euo pipefail

export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin${PATH:+:${PATH}}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT="$(cd "${SCRIPT_DIR}/.." && pwd)"
TEMPLATE="${SCRIPT_DIR}/polycube.command.tpl"
DESKTOP_DIR="${POLYCUBE_DESKTOP_DIR:-${HOME}/Desktop}"
TARGET="${DESKTOP_DIR}/三维多连骨牌.command"
PORT="${POLYCUBE_PORT:-5273}"

say() { printf '[install_desktop] %s\n' "${*}"; }
die() { printf '[install_desktop] 错误：%s\n' "${*}" >&2; exit 1; }

[ -f "${TEMPLATE}" ] || die "缺少模板文件：${TEMPLATE}"
[ -f "${SCRIPT_DIR}/server_ctl.sh" ] || die "缺少 scripts/server_ctl.sh。"
[ -f "${PROJECT}/server/server.mjs" ] || die "缺少 server/server.mjs。"
command -v node >/dev/null 2>&1 || die "未找到 node，无法生成桌面开关。"
command -v bash >/dev/null 2>&1 || die "未找到 bash。"

case "${PORT}" in
  ''|*[!0-9]*) die "POLYCUBE_PORT 必须为数字：${PORT}" ;;
esac

if ! mkdir -p "${DESKTOP_DIR}" 2>/dev/null; then
  die "无法创建安装目录：${DESKTOP_DIR}（权限不足）。"
fi

# 在目标目录内创建临时文件，保证 mv 为原子替换
if ! TMP="$(mktemp "${DESKTOP_DIR}/.polycube-command.XXXXXX" 2>/dev/null)"; then
  die "无法写入安装目录：${DESKTOP_DIR}（权限不足，或受 macOS 隐私保护限制）。请允许终端访问“桌面”，或以有权限的用户运行本脚本；也可用 POLYCUBE_DESKTOP_DIR 指定其他目录。"
fi
trap 'rm -f "${TMP}"' EXIT

# 用 Node 做字面量替换，避免路径中特殊字符被 shell/sed 解释
node - "${TEMPLATE}" "${TMP}" "${PROJECT}" "${PORT}" <<'NODE_EOF'
const fs = require('node:fs');
const [tpl, out, project, port] = process.argv.slice(2);
let s = fs.readFileSync(tpl, 'utf8');
if (!s.includes('@@PROJECT_DIR@@')) throw new Error('模板缺少 @@PROJECT_DIR@@ 占位符');
if (!s.includes('@@PORT@@')) throw new Error('模板缺少 @@PORT@@ 占位符');
s = s.split('@@PROJECT_DIR@@').join(project).split('@@PORT@@').join(port);
if (s.includes('@@PROJECT_DIR@@') || s.includes('@@PORT@@')) throw new Error('占位符替换未完成');
fs.writeFileSync(out, s, { mode: 0o755 });
NODE_EOF
chmod 755 "${TMP}"

# 语法检查后再落盘
bash -n "${TMP}" || die "生成的 .command 脚本语法检查失败。"

chmod 755 "${TMP}"
mv -f "${TMP}" "${TARGET}"
trap - EXIT

if [ ! -x "${TARGET}" ]; then
  chmod +x "${TARGET}" 2>/dev/null || die "无法为 ${TARGET} 添加执行权限。"
fi
bash -n "${TARGET}" || die "无法读取/检查已安装文件：${TARGET}"

say "已安装桌面开关：${TARGET}"
say "权限：$(ls -ld "${TARGET}" | cut -d' ' -f1) · 可执行：$([ -x "${TARGET}" ] && echo 是 || echo 否)"
say "内嵌项目路径：${PROJECT}"
say "内嵌默认端口：${PORT}"
say "使用：双击桌面图标（未运行 → 按需构建并启动、打开 http://127.0.0.1:${PORT}；已运行 → 停止）。"
say "命令行测试：POLYCUBE_NO_PAUSE=1 POLYCUBE_NO_OPEN=1 bash \"${TARGET}\""
