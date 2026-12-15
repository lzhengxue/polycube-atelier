# QA 环境与 E2E 运行说明

本目录只属于 QA/端到端验收（T7），不包含业务源码。E2E 主脚本是 `../e2e.mjs`，验收记录在 `../../docs/QA.md`，截图在 `../../docs/qa-screenshots/`。

## 1. 环境（已实测，2026-12-15）

| 项 | 值 |
|---|---|
| 系统 | macOS 27.2.1 (arm64)，系统语言 `zh_CN`，**无系统 Chrome**，仅有 Safari |
| Node / npm | Node v24.15.0 / npm 12.0.1 |
| Playwright | 1.56.1（装在 `scripts/qa/node_modules`，本目录独立 npm 工程） |
| Chromium | 141.0.7390.37（Playwright build v1194；同时安装 `chromium-1194` 与 `chromium_headless_shell-1194`） |
| 浏览器缓存 | 项目内 `.cache/ms-playwright`（**不是** `~/Library/Caches/ms-playwright`） |
| npm 缓存 | 项目内 `.npm-cache` |
| WebGL | 默认 headless 即可用：`webgl2=true`、`webgl1=true`，renderer 为 SwiftShader（ANGLE Vulkan SwiftShader），可画三角形、可截图 |
| WebGL 验收配置 | `chromium.launch({ headless: true, args: [] })`（**无需**额外启动参数；`--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist --enable-webgl` 作为备用方案保留在 doctor 脚本中） |
| 截图自检 | `docs/qa-screenshots/qa-webgl-check-chromium-headless-default.png`（1440×900 PNG，41,662 bytes） |
| 报告 | `scripts/qa/env-report.json` |

安装命令（已执行，供重建参考）：

```bash
cd "$HOME/Documents/deepseek harness/三维多连骨牌/scripts/qa"
npm_config_cache="$HOME/Documents/deepseek harness/三维多连骨牌/.npm-cache" npm install
PLAYWRIGHT_BROWSERS_PATH="$HOME/Documents/deepseek harness/三维多连骨牌/.cache/ms-playwright" \
  npx playwright install chromium
```

验证浏览器环境：

```bash
cd "$HOME/Documents/deepseek harness/三维多连骨牌"
bash scripts/qa/run.sh --help                    # 查看 E2E 参数
PLAYWRIGHT_BROWSERS_PATH="$PWD/.cache/ms-playwright" node scripts/qa/webgl-check.mjs
```

`webgl-check.mjs` 会依次尝试 3 种配置（默认 headless、加 SwiftShader 参数、channel:'chromium'），取第一个 WebGL2 可用的，并把结果写入 `env-report.json`；当前第一种即可用，所以只记录第一种。

## 2. 运行 E2E

```bash
cd "$HOME/Documents/deepseek harness/三维多连骨牌"

# 完整验收（自动确保服务运行；包含桌面 .command 启停实测）
bash scripts/qa/run.sh

# 开发/联调期：跳过会停启服务的桌面开关用例，避免打断其他成员并行测试
bash scripts/qa/run.sh --skip-desktop

# 只跑某些用例（按 id 前缀）
bash scripts/qa/run.sh --only=initial,presets,infinite-full

# 复用已运行服务（不自动 server_ctl start）
bash scripts/qa/run.sh --no-server

# 其他参数：--headed（有头）、--fail-fast、--timeout-scale=1.5、--keep-open、--base-url=...
```

行为：

- 启动时先访问 `http://127.0.0.1:5273/api/health`；不可用则执行 `bash scripts/server_ctl.sh start`（会自动按需构建引擎），并等待 health + `engine.available=true`（最长约 45s）。
- 用本地 Playwright Chromium 打开应用，按 SPEC §9 的 `data-testid` 执行各用例；每个用例输出 `[PASS]/[FAIL]`，并额外通过 `GET /api/jobs/:id` 作为独立 oracle 校验 verdict/密度/计数等数字。
- 收集 `console error`、`pageerror`、未捕获 Promise rejection、`requestfailed`；`console error`/`pageerror`/`unhandledrejection` 非空时追加 `runtime-clean` 失败（`requestfailed` 全部记录在报告，`net::ERR_ABORTED` 除外）。
- 截图保存到 `docs/qa-screenshots/`，失败用例额外保存 `fail-<case-id>.png`。机器可读报告写到 `.runtime/qa/e2e-report.json`。
- 退出码：`0` 全部通过；`1` 有用例失败或控制台错误；`2` 应用/引擎尚未就绪（NOT READY，不启动浏览器或预检失败）；`3` 服务启动/预检异常。

## 3. 用例与 id

| id | 内容 |
|---|---|
| `initial` | 初始加载 health-status、WebGL 上下文、3D 非黑屏、1440×900 与 1280×800 布局无横向滚动/遮挡 |
| `presets` | notched11 / p-prism10 / zigzag10 / longarm11 的 n；chiral7 手性徽标（与 domino 对照） |
| `model-mouse` | 真实鼠标点击画布加一块（n 11→12）、undo/redo、切删除工具点击删一块（12→11）、clear→undo 恢复 |
| `model-keyboard` | 键盘光标移动、Enter 添加、Delete 删除，验证 n 与坐标 HUD |
| `library` | 保存到“我的骨牌”、加入组合牌组、清空后从库恢复、复制签名→导入弹窗恢复 |
| `infinite-translations` | 全空间仅平移 zigzag10：verdict-badge/density-value/cert-card/phase-list/trace-list，结果/编辑视图切换 |
| `infinite-full` | 全空间 full p-prism10：可密铺结论、100% 密度、证书、阶段/轨迹 |
| `infinite-progress` | longarm11 + heuristic：捕获运行中 run-progress/阶段/轨迹、3D 预览与 API progress |
| `finite-l` | L 三联 2×2×2 max-coverage=6/8 已证明最优；3×3×3 双联 tiling 不可能 + max-coverage 26/27 |
| `finite-big` | 5×5×5 + zigzag10 最大填充：返回构造、证书、可回放 |
| `combo` | single + domino 组合：要求都用、counts 均 ≥1、verdict/cert/计数展示 |
| `replay` | 导演台进入、step-label、1× 与 0.25× 速度、播放/暂停、单步、scrubber 拖动、循环、退出 |
| `invalid-inputs` | 空组合引导且不发起任务；盒边长非法输入被钳制/提示，不崩溃、无未捕获错误 |
| `desktop` | `~/Desktop/三维多连骨牌.command` 启→停（端口释放、无 server/engine 残留）→启，浏览器入口可访问 |

`desktop` 用例使用 `POLYCUBE_NO_PAUSE=1 POLYCUBE_NO_OPEN=1` 自动化执行（不弹 Terminal 等待、不实际打开系统默认浏览器；浏览器可达性由 Playwright 与 HTTP 验证）。实测时会先确保服务处于已知状态。

## 4. 当前状态

**2026-12-15 18:54 最终全量验收通过（构建 index-DE1-V94C.js）：`PASS=15 FAIL=0 SKIP=0`，退出码 0，console/page/request 错误均为 0。** 真实 `~/Desktop/三维多连骨牌.command` 启→停→启（`LANG=zh_CN.UTF-8`，含运行中任务 engine 子进程清理）已实测通过。结果与截图说明见 `docs/QA.md`；机器可读报告 `.runtime/qa/e2e-report.json`，最终日志 `.runtime/qa/e2e-full-final.log`（中间运行 `.runtime/qa/e2e-full-with-desktop.log`）。

- 应用未就绪时，`bash scripts/qa/run.sh` 会以退出码 2 报告 `NOT READY`（并给出缺失项），不会修改任何业务源码。
- 运行参数、用例 id、退出码见上文；在并行开发期可用 `--skip-desktop` 避免停启服务。
