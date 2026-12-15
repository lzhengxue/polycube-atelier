# QA / 端到端验收记录

> 负责人：qa-e2e（T7）。验收对象：`docs/SPEC.md` v1，重点 §9（data-testid / 视觉与交互契约）、§11（构建/运行/桌面开关）、§12（关键正确性/验收测试清单）。
> 本文档记录真实浏览器（本地 Playwright Chromium，无系统 Chrome）E2E 的环境、命令、每个用例 PASS/FAIL、截图、缺陷与复测。**业务源码（web/src、engine、server）不在 QA 修改范围；缺陷只报给 lead 对应 owner。**

**最终状态（2026-12-15 18:54，最终构建 `index-DE1-V94C.js` / `index-BTCCCdIY.css`，web/dist 18:52:07）：完整 E2E 全量通过 — `PASS=15 FAIL=0 SKIP=0`，`consoleErrors=0 pageErrors=0 requestFailures=0`，退出码 0。** 含真实 `~/Desktop/三维多连骨牌.command` 启→停→启实测（`LANG=zh_CN.UTF-8`，无残留进程；停服前 30s 任务 engine 子进程已清理）。报告 `.runtime/qa/e2e-report.json`（generatedAt 2026-12-15T10:54:01Z），最终日志 **`.runtime/qa/e2e-full-final.log`**，43 张截图见 `docs/qa-screenshots/`。历史缺陷 QA-001 已修复并复测；无未关闭的 P0/P1 缺陷（见 §4，含 2 条非阻塞观察项）。T6 最后一轮 polish（LIVE HUD 短标题、新增 result-source/stale 提示、回放滑杆改原生 range 等）后本轮全量通过，断言未放松。

---

## 1. 运行环境（已实测）

| 项 | 值 |
|---|---|
| 工作目录 | `$HOME/Documents/deepseek harness/三维多连骨牌`（含中文/空格，命令均加引号） |
| 系统 | macOS 27.2.1（arm64，Apple Silicon）；系统语言 `zh_CN`；**无系统 Chrome**，仅 Safari |
| Node / npm | Node v24.15.0 / npm 12.0.1 |
| Playwright | 1.56.1（独立 npm 工程 `scripts/qa/`，含 `package.json` / `package-lock.json` / `node_modules`） |
| Chromium | **141.0.7390.37**（Playwright build v1194；`chromium-1194` 与 `chromium_headless_shell-1194` 均已安装） |
| 浏览器路径 | 项目内 `.cache/ms-playwright`（`PLAYWRIGHT_BROWSERS_PATH`）；**不依赖** `~/Library/Caches/ms-playwright` 或系统 Chrome |
| npm 缓存 | 项目内 `.npm-cache`（`npm_config_cache`） |
| E2E 启动方式 | `chromium.launch({ headless: true, args: [] })`（默认 headless shell；**不需要** `channel:'chromium'` 或额外 flag） |
| WebGL | WebGL2 ✅ / WebGL1 ✅；renderer `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)`；GLSL ES 3.00；可编译着色器并绘制三角形；`gl.getError()=0` |
| 截图 | 1440×900 PNG 自检通过（`docs/qa-screenshots/qa-webgl-check-chromium-headless-default.png`，41,662 bytes） |
| 机器可读环境报告 | `scripts/qa/env-report.json`（Playwright 版本、browsersPath、workingConfig、各配置探测结果）、`scripts/qa/README.md`（运行说明） |

备用方案（默认失败时才需要，已写入 `scripts/qa/webgl-check.mjs` 的探测序列）：
`--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist --enable-webgl`，以及 `channel:'chromium'`（完整 Chromium 新 headless）。本次均未用到。

### 真实命令与结果（环境自检）

```bash
cd "$HOME/Documents/deepseek harness/三维多连骨牌"

# 1) 安装（已执行）
cd scripts/qa
npm_config_cache="$HOME/Documents/deepseek harness/三维多连骨牌/.npm-cache" npm install
PLAYWRIGHT_BROWSERS_PATH="$HOME/Documents/deepseek harness/三维多连骨牌/.cache/ms-playwright" \
  npx playwright install chromium
# 结果：playwright 1.56.1；Chromium 141.0.7390.37 / headless shell 下载到 .cache/ms-playwright
#       （chromium-1194 299M、chromium_headless_shell-1194 178M、ffmpeg-1011 2.5M）

# 2) WebGL / 截图自检（已执行）
PLAYWRIGHT_BROWSERS_PATH="$PWD/.cache/ms-playwright" node scripts/qa/webgl-check.mjs
# 结果：workingConfig=chromium-headless-default；
#   probe.webgl2=true, probe.webgl1=true, drew=true, glError=0, consoleErrors=[],
#   chromium=141.0.7390.37, screenshot=docs/qa-screenshots/qa-webgl-check-chromium-headless-default.png (41662 bytes)

# 3) E2E 在应用未就绪时的行为（已执行）
PLAYWRIGHT_BROWSERS_PATH="$PWD/.cache/ms-playwright" node scripts/e2e.mjs --no-server --skip-desktop
# 结果：输出 [NOT READY] …；退出码 2；写出 .runtime/qa/e2e-report.json

# 4) 完整验收（已执行，最终通过）
bash scripts/qa/run.sh
# 结果：退出码 0；PASS=15 FAIL=0 SKIP=0；consoleErrors=0 pageErrors=0 requestFailures=0
```

`webgl-check.mjs` 用最小页面 `canvas.getContext('webgl2')` 探测并绘制三角形；截图人工复核可见青色底与琥珀色三角形（非黑屏）。Doctor 的 `readPixels` 因截图在合成后读取、且未开启 `preserveDrawingBuffer` 返回全 0，不影响渲染/截图判定（E2E 用 PNG 像素统计与 Playwright 截图判定）。

---

## 2. E2E 运行方式

```bash
cd "$HOME/Documents/deepseek harness/三维多连骨牌"
bash scripts/qa/run.sh                       # 完整验收（自动启动服务；含桌面开关实测）
bash scripts/qa/run.sh --skip-desktop        # 跳过桌面开关（开发期避免打断并行测试）
bash scripts/qa/run.sh --only=initial,presets,infinite-full
bash scripts/qa/run.sh --no-server           # 复用已运行服务
# 可选：--headed、--fail-fast、--timeout-scale=1.5、--keep-open、--base-url=...
```

- 服务：优先复用 `http://127.0.0.1:5273`；不可用时执行 `bash scripts/server_ctl.sh start`，等待 `/api/health` 且 `engine.available=true`（≤45s）。
- 浏览器：本地 Playwright Chromium；`PLAYWRIGHT_BROWSERS_PATH` 默认指向项目 `.cache/ms-playwright`（`scripts/qa/run.sh` 已设置）。
- 输出：每个用例 `[PASS]/[FAIL]` + 断言明细；截图到 `docs/qa-screenshots/`（失败用例 `fail-<id>.png`）；报告 `.runtime/qa/e2e-report.json`（results、screenshots、console/page/request 错误、jobs 列表、server 信息）。
- 错误收集：`console error`、`pageerror`、`window` 级 error/unhandledrejection、`requestfailed`（忽略 `net::ERR_ABORTED`）。前三类任一非空 → 追加 `runtime-clean` 失败，退出码 1。`desktop` 步骤停服窗口内预期的 `ERR_CONNECTION_REFUSED` 类事件单独归类为 `expected-desktop-network-error`（见 QA-UI-HEALTH），不计入失败。
- 退出码：`0` 全部通过；`1` 用例失败或控制台/页面错误；`2` 应用/引擎未就绪（NOT READY）；`3` 服务启动/预检异常。
- 独立 oracle：脚本监听 `POST /api/jobs` 响应获取 `jobId`，轮询 `GET /api/jobs/:id`，用引擎返回的 `verdict.code/title`、`density.percent`、`solution.coveredCells`、`tiling.counts`、`phases` 等与 UI 文本/数字交叉核对，避免只信界面文案。
- 协调：`desktop` 用例停服前会等待 `/api/health` 的 `activeJobs/queuedJobs` 归零（最长 20s）；先 `page.goto('about:blank')` 再停服，避免页面健康轮询产生必然网络错误；结尾重新打开应用校验。桌面 `.command` 以 `LANG=zh_CN.UTF-8`、`POLYCUBE_NO_PAUSE=1`、`POLYCUBE_NO_OPEN=1` 执行（不实际弹出系统浏览器；URL 可达性由 HTTP 200 与 Playwright 验证）。
- 用例 id 与覆盖见 `scripts/qa/README.md` 与下方矩阵。E2E 实际使用的额外稳定锚点（ui-core/ui-research 已实现）：`chiral-badge`、`editor-save`/`editor-import`/`editor-export`、`save-dialog`/`save-name-input`/`save-confirm`、`import-dialog`/`import-textarea`/`import-preview`/`import-confirm`、`export-dialog`/`export-signature`、`tool-add`/`tool-delete`/`tool-inspect`、`editor-keyboard-toggle`、`keyboard-cursor-coords`、`combo-entry-<i>`/`combo-remove-<i>`/`roster-count`、`mytile-<id>`、`preset-tab-<group>`、`run-button`/`cancel-button`、`run-progress[data-live]`、`replay-dock` 等。

---

## 3. 验收用例矩阵（2026-12-15 18:46 最终全量运行：15/15 PASS）

状态图例：**PASS** = 真实 Chromium 执行并通过；最终运行 `PASS=15 FAIL=0 SKIP=0`。

| # | 用例 id | 验收点（对应 SPEC/任务） | 状态 | 实测证据 |
|---|---|---|---|---|
| 1 | `initial` | health-status 就绪；WebGL 上下文由应用创建；3D 画布非黑屏（截图+像素统计）；默认 10/11 联；1440×900 与 1280×800 无横向滚动、关键控件可见不遮挡；无 console error | **PASS** | health-status「内核就绪 · 8 线程」+ `/api/health` engine.available=true；应用创建 WebGL2 上下文；默认 notched11 n=11；1440×900 无横向滚动，canvas 618×808（meanLum 52.23、std 62.41、bright 25.4%、distinct 218），run-button 位于 (1008,814) 可见未遮挡；1280×800 无横向滚动，canvas 541×708（meanLum 52.38、bright 25.6%），run-button (896,714) 可见。截图 `e2e-01-initial-1440x900.png`、`e2e-01-initial-canvas.png`、`e2e-02-initial-1280x800.png`、`e2e-02-initial-1280-canvas.png` |
| 2 | `presets` | notched11 n=11；p-prism10/zigzag10 n=10；longarm11 n=11；chiral7 手性徽标（与 domino 非手性对照） | **PASS** | n 依次 11/10/10/11/7；`chiral-badge`=“手性 · 对映不同”，domino=“非手性 · 镜像等价”。截图 `e2e-03-preset-notched11.png` |
| 3 | `model-mouse` | 真实鼠标点击画布添加（n 11→12）、undo/redo、切删除工具点击删除（12→11）、clear→恢复 | **PASS** | 真实 `page.mouse.click` 画布中心落点添加 11→12；undo→11、redo→12；`tool-delete` 点击删除 12→11；`editor-clear` n=0，undo 恢复 11。截图 `e2e-04-before-mouse-add.png`、`e2e-05-after-mouse-add.png`、`e2e-06-after-mouse-delete.png` |
| 4 | `model-keyboard` | 键盘光标移动、Enter 精确添加（n 2→3）、Delete 删除（n→2）、坐标 HUD | **PASS** | `editor-keyboard-toggle` aria-pressed=true；光标 (0,0,1) → 按 D 坐标变化 → 按 A 返回；Enter n 2→3；Delete n 3→2。截图 `e2e-07-keyboard-add.png` |
| 5 | `library` | 保存到“我的骨牌”、加入组合牌组、清空后恢复、导出签名→非法签名拦截→导入恢复 | **PASS** | 保存命名“E2E 归档骨牌”（mytile-card=1）；`add-to-roster` 后 roster-count=1/4、combo-entry-0；清空后点我的骨牌恢复 n=10；导出签名 10 个三元组；非法签名预览报错且 import-confirm 禁用；合法签名导入恢复 n=10。截图 `e2e-08-saved-to-library.png`、`e2e-09-library-restored.png`、`e2e-10-import-invalid.png`、`e2e-11-import-restored.png` |
| 6 | `infinite-translations` | zigzag10 + 仅平移：verdict-badge、density-value、cert-card、phase-list、trace-list 出现且文本合理；不夸大结论；view-edit/view-result | **PASS** | 引擎：`verdict=lattice_impossible`「无格点平移密铺 · 尚未找到密铺」，`proven=false`，`density=83.3333%`（11/12 类内最优，method=lattice-packing），scope=「仅在 HNF 格点平移类内给出否定；不排除更大周期、非格点周期或允许旋转/镜像的密铺。」；UI badge 与标题一致、density-value 显示 83.3%、cert-card/phase-list/trace-list 非空；view-edit→view-result 正常。截图 `e2e-10-infinite-setup.png`、`e2e-11-infinite-result-translations.png` |
| 7 | `infinite-full` | p-prism10 + full：引擎 `tiles`、UI “可密铺”、density 100%、证书、完整 phases | **PASS** | 引擎：`verdict=tiles`「可密铺 · 已构造证明」，`density=100%`，`tiling.found=true`，period=[2,2,5]，method=heuristic，5 块（启发式多线程下具体周期可能随运行变化，如另一次为 [2,5,5]）；UI badge 含“可密铺”、density-value 含 100、cert-card 有周期/证书；phases 含 prepare/finalize。截图 `e2e-12-infinite-result-full.png` |
| 8 | `infinite-progress` | longarm11：捕获运行中 run-progress/阶段/轨迹与 3D 实时预览；progress.current/best 更新 | **PASS** | 策略=启发式、默认 15s：UI 捕获运行中（data-live=true）；运行中期 phase=heuristic、best=83.3%、阶段 3/6、LIVE 构造 15 块 · 165/198 格（另一次运行为 10 块 · 110/132 格）、密度曲线可见；API 多次 progress 样本（current/best 为真）；结束 verdict 与引擎一致。截图 `e2e-13-progress-setup.png`、`e2e-14-progress-running.png`、`e2e-14b-progress-running-mid.png`（3D 实时预览+曲线+阶段）、`e2e-15-progress-result.png` |
| 9 | `finite-l` | L 三联 + 2×2×2 + max-coverage → 6/8 已证明最优；3×3×3 双联 tiling 不可能，max-coverage 26/27 | **PASS** | L 三联：`optimal_packing`「盒内最大填充 · 已证明最优」，covered=6/8，density=75%，exhaustive=true、optimal=true；UI density-value="75 %"、badge 含“已证明最优”。3×3×3 双联 tiling：`tiling_impossible`「盒内无法完全密铺 · 已穷举证明」（necessary=盒体积 27 不可由体积 2 组合）；max-coverage：`optimal_packing` 26/27，optimal=true、exhaustive=true。截图 `e2e-16-finite-l-setup.png`、`e2e-17-finite-l-result.png`、`e2e-18-finite-domino-impossible.png`、`e2e-19-finite-domino-max.png` |
| 10 | `finite-big` | 5×5×5 + zigzag10 最大填充：返回结果与构造（pieces>0）、证书/阶段/轨迹 | **PASS** | auto 15s：`best_packing_found`「盒内高密度填充 · 预算内最佳」，covered=80/125（64%），pieces=8，exhaustive=false（UI 不声称最优）；verdict-badge 与标题一致，cert/phase/trace 非空；3D 画布 meanLum 57.58 / bright 29% 非黑屏。截图 `e2e-20-finite-big-result.png` |
| 11 | `combo` | single + domino 组合：牌组 2 种、全部类型均使用（counts 各 ≥1）、verdict/cert/计数展示 | **PASS** | 牌组 single+domino（roster 2/4）；引擎 `tiles` 100%，counts=[1,2]，period=[1,1,5]，共 3 块（另一次运行为 counts=[2,1]、period=[1,2,2]；均满足两类型各 ≥1）；UI badge“可密铺”、density 100%、cert-card 显示两类型名称与 `×2`/`×1` 计数；3D 双色构造。截图 `e2e-21-combo-setup.png`、`e2e-22-combo-result.png` |
| 12 | `replay` | replay-button → 导演台；step-label 初始/播放变化、暂停/播放、0.25× 激活且慢于 1×、单步 ±1、scrubber 拖动、循环、退出 | **PASS** | 进入回放 step 0/8；1× 播放 2.2s 读到 step 3；切 0.25× 激活（aria-pressed=true）播放 3.8s：3→4；实测速率 1× ≈ 1.36 块/s vs 0.25× ≈ 0.26 块/s；next/prev 步进 ±1；原生 range scrubber 真实鼠标拖动到 75%（4→6）；replay-loop 可切换并还原；退出后导演台消失。回放中 3D 构造可见（meanLum 27.8/亮部 15.5% at step0、回放慢放截图含构造）。截图 `e2e-23-replay-enter.png`、`e2e-24-replay-slow.png`、`e2e-25-replay-scrubbed.png`、`e2e-25b-replay-loop.png`、`e2e-26-replay-exited.png` |
| 13 | `invalid-inputs` | 空组合引导且不发起任务；盒边长空/0/99 被钳制或提示；不崩溃；无未捕获错误/Promise rejection | **PASS** | 空组合：roster 空、run-button disabled、页面引导“至少 2 种骨牌才能进行组合研究”、未产生新 job；有限盒：清空输入→失焦后回退 5；0→钳制 1；99→钳制 16；恢复后页面可用；无新增 window error/unhandledrejection。截图 `e2e-27-empty-combo.png`、`e2e-28-invalid-inputs.png` |
| 14 | `desktop` | `~/Desktop/三维多连骨牌.command` 存在可执行、含项目路径与打开浏览器逻辑；启→停（端口释放、无 server/engine 残留、输出“已停止”）→启；浏览器可访问 | **PASS** | 真实桌面文件 `$HOME/Desktop/三维多连骨牌.command`（-rwxr-xr-x，5133 bytes；由 lead 18:41 安装）；`LANG=zh_CN.UTF-8`；停服前 activeJobs=0；第 1 次→启动（health 就绪、恰 1 个本项目 server、PID 与 health 一致、`GET /`=200、输出含 URL）；停服前启动 30s 任务（job_mxol38gw_1aa417761f）并观测到 engine 子进程 PID 37549；第 2 次→停止（exit 0、health 无响应、TCP 端口释放、无 server 残留、原 server 全部子进程含 engine 已终止、输出“已停止”）；第 3 次→再次启动（health 就绪、恰 1 个 server、Playwright 打开页面 health-status 就绪）。截图 `e2e-29-desktop-restarted.png` |
| 15 | `runtime-clean` | 全流程无 console error / pageerror / 未处理 Promise rejection | **PASS** | 最终全量：consoleErrors=0、pageErrors=0、requestFailures=0、expectedDesktopNetworkErrors=0、unhandledrejection=0 |

补充验证（同脚本覆盖）：`view-edit` / `view-result` 切换；WebGL 上下文只由应用创建且创建成功；每次运行 `POST /api/jobs` 均能对应到结果（全量 8 个 job）；`preset-list` 动态读取 16 个预设且 10/11 联可达；回放 3D 视图在进入/退出时非黑屏；页面两档视口布局无横向滚动与遮挡。

### 关键观察（非缺陷）

- **5×5×5 + zigzag10 auto 15s** 返回 `best_packing_found` 80/125（64%），界面明确显示“预算内最佳”，未夸大为已证明最优；SPEC 允许预算内结果如实标注。若需要更高覆盖可增大预算或改用启发式/更长周期设置。
- **回放测速**：基准 650ms/块，0.25× 约 2.6s/块；实测与实现一致（见用例 12）。
- **`desktop` 的“实际弹出系统浏览器”分支**：自动化使用 `POLYCUBE_NO_OPEN=1`，未实际弹出 Safari；`.command` 内 `open` 逻辑已检查存在（`/usr/bin/open` 分支），URL 可达性由 HTTP 200 与 Playwright 验证。真实双击时由 `open` 打开默认浏览器。
- **健康状态首次请求异步**：应用首屏从“内核检查中…”→“内核就绪”约 0.15–1.3s；E2E 预检与桌面重启后均等待 `health-status[data-ready=true]`（≤15s），不读取瞬时文案。桌面停止后重启时曾观察到一次首屏“内核未就绪”，5s 轮询后恢复就绪（E2E 等待后通过），非功能性失败；若需更快恢复可让 ui-core 在首轮失败后短暂重试（见 QA-OBS-001）。

---

## 4. 缺陷记录

### QA-001（P0，**已修复并复测通过**，归属 backend-dev）：`server_ctl.sh` / `.command` 在 macOS bash 3.2 + UTF-8 locale 下变量名被中文标点吞并导致 `unbound variable`

- **位置**：`scripts/server_ctl.sh`（20 处）、`scripts/polycube.command.tpl`（3 处）、`scripts/install_desktop.sh`（3 处）。`$VAR` 后紧跟中文全角字符（如 `）`、`，`、`…`），例如 `say "未运行（$URL）"`、`say "正在启动服务（PID $child）…"`。
- **环境**：macOS 27.2.1 bash 3.2.57；系统语言 `zh_CN`；UTF-8 locale（`LANG=C.UTF-8`、`zh_CN.UTF-8`、`en_US.UTF-8`）均复现；`LANG=C`/空 locale 不触发。
- **复现步骤**：
  ```bash
  cd "$HOME/Documents/deepseek harness/三维多连骨牌"
  LANG=zh_CN.UTF-8 LC_ALL=zh_CN.UTF-8 bash scripts/server_ctl.sh status
  ```
- **实际（修复前）**：`scripts/server_ctl.sh: line 409: URL�: unbound variable`（退出 1）；`start` 的 `"正在启动服务（PID $child）…"` 等同样中断。
- **期望**：所有变量统一 `${VAR}`，或在脚本内固定 `LANG=C`；`LANG=zh_CN.UTF-8` 下 `start/status/stop` 与 `.command` 正常。
- **证据/修复**：18:29 报 lead 并转 backend-dev；18:37 复测脚本已全部改为 `${VAR}`（逐行扫描 unbraced `$VAR`+非 ASCII = 0 处）。
- **复测记录**：
  - 18:37 `LANG=zh_CN.UTF-8 bash scripts/server_ctl.sh status` → 正常输出运行状态与内核就绪，退出 0。
  - 18:39 用工作区等价副本完成 `.command` 启→停→启（含运行中任务 engine 子进程 PID 27122 清理）。
  - 18:42 用真实 `~/Desktop/三维多连骨牌.command` 完成 `.command` 启→停→启（含 30s 任务 engine 子进程清理）。
  - 18:54 最终全量 E2E（`LANG=zh_CN.UTF-8`）`desktop` 用例 PASS（真实桌面文件，停服前 engine 子进程 PID 37549 已清理）。**关闭**。
- 备注：E2E 在本沙箱中用 `pgrep -P <pid> -fl` + `process.kill(pid,0)` 做进程/子进程检查（`ps` 命令被拒绝）。

### QA-UI-HEALTH（非缺陷，**已缓解**）：desktop 停服窗口内的 `/api/health` 轮询网络错误

- **来源**：ui-core 报告；前端每 5s 轮询 `/api/health`（窗口聚焦立即补一次）。`desktop` 用例停服期间页面轮询会产生 console error `Failed to load resource: net::ERR_CONNECTION_REFUSED`（及 `requestfailed /api/health`），可能误伤 `runtime-clean`。
- **处理（已写入 `scripts/e2e.mjs`）**：
  1. `desktop` 用例开始先 `page.goto('about:blank')`，停服窗口内无应用页面轮询；结尾重新 `goto(BASE)` 校验 health-status 并截图。
  2. 监听器将 `step==='desktop'` 且网络错误为 `ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE` 的 console/requestfailed 归类为 `expected-desktop-network-error`（报告单独计数，不触发 `runtime-clean`）；其余步骤仍严格判失败。
- **结果**：最终全量运行该计数为 0（页面已离开应用），`runtime-clean` PASS；ui-core 保持 5s 轮询无需改动。**关闭（缓解）**。

### QA-ENV-001（环境限制，**已解除**）：DSH 沙箱禁止写 `~/Desktop`

- **现象**：本 QA 会话为 DSH `workspace-write` 沙箱，`touch ~/Desktop/…` 返回 `Operation not permitted`，`install_desktop.sh` 无法写桌面（非脚本缺陷）。
- **解除**：lead 于 18:41 用提升权限执行 `install_desktop.sh` 落盘 `$HOME/Desktop/三维多连骨牌.command`（-rwxr-xr-x，5133 bytes）。E2E 已改用真实桌面文件并通过 `desktop` 用例。**关闭**。

### QA-OBS-001（观察项，非阻塞，归属 ui-core，建议可选优化）：首屏健康请求首轮超时后需等 5s 才恢复

- **现象**：桌面用例在服务重启后首次打开页面时，偶尔观察到 `health-status` 短暂显示“内核未就绪”（首轮 `getHealth` 2.5s 超时），随后 5s 轮询恢复为“内核就绪”；`/api/health` 本身正常、无 console error。首屏正常路径约 0.15–1.3s 就绪。
- **影响**：用户可能短暂看到“未就绪”最长约 5s；不影响功能与结论。E2E 已等待 `data-ready=true`，不再误判。
- **建议**：首轮失败后 1s 内做一次快速重试（或把首轮超时从 2.5s 放宽到 5s）；不阻塞验收。

### QA-OBS-002（观察项，非阻塞，归属 ui-core）：控制台 warning

- `THREE.WebGLShadowMap: PCFSoftShadowMap has been removed. Using PCFShadowMap instead.`（three 版本移除该项，自动回退但打印 warning）；另有 SwiftShader 的 `GPU stall due to ReadPixels` 性能提示（环境相关）。
- **影响**：仅 warning，不是 error，`runtime-clean` 通过；阴影回退可接受。**建议**：将 `PCFSoftShadowMap` 改为 `PCFShadowMap`/`VSMShadowMap` 以消除弃用告警。不阻塞验收。

---

## 5. 截图清单（真实 Chromium，1440×900；`docs/qa-screenshots/`）

最终全量运行生成 **43 张**截图；关键文件（全部为真实浏览器截图）：

| 文件 | 内容 |
|---|---|
| `qa-webgl-check-chromium-headless-default.png` | WebGL2 环境自检（三角形渲染 + 探测信息） |
| `e2e-01-initial-1440x900.png` / `e2e-02-initial-1280x800.png` | 初始主界面两档视口（默认 notched11、3D 画布、研究面板配置、run-button 可见） |
| `e2e-01-initial-canvas.png` / `e2e-02-initial-1280-canvas.png` | 画布区域截图像素统计用 |
| `e2e-03-preset-notched11.png` | 预设 notched11 加载 |
| `e2e-04-before-mouse-add.png` / `e2e-05-after-mouse-add.png` / `e2e-06-after-mouse-delete.png` | 鼠标添加/删除前后 |
| `e2e-07-keyboard-add.png` | 键盘光标添加 |
| `e2e-08-saved-to-library.png` / `e2e-09-library-restored.png` | 保存到我的骨牌 / 清空后从库恢复 |
| `e2e-10-import-invalid.png` / `e2e-11-import-restored.png` | 非法签名拦截 / 导入恢复 |
| `e2e-10-infinite-setup.png` / `e2e-11-infinite-result-translations.png` | 全空间仅平移 zigzag10 配置与结果（lattice_impossible 83.3%） |
| `e2e-12-infinite-result-full.png` | 全空间 full p-prism10 结果（tiles 100%，2×5×5 周期盒/5 块） |
| `e2e-13-progress-setup.png` / `e2e-14-progress-running.png` / `e2e-14b-progress-running-mid.png` / `e2e-15-progress-result.png` | longarm11 运行中（LIVE、阶段 3/6、83.3%、密度曲线、3D 实时预览）与结果 |
| `e2e-16-finite-l-setup.png` / `e2e-17-finite-l-result.png` | 有限空间 L 三联 2×2×2 配置与结果（75% / 6/8 已证明最优） |
| `e2e-18-finite-domino-impossible.png` / `e2e-19-finite-domino-max.png` | 3×3×3 双联 tiling 不可能 / max-coverage 26/27 |
| `e2e-20-finite-big-result.png` | 5×5×5 + zigzag10 结果（80/125，预算内最佳，8 块） |
| `e2e-21-combo-setup.png` / `e2e-22-combo-result.png` | 组合牌组与组合结果（single+domino，100%，×2/×1，双色 3D） |
| `e2e-23-replay-enter.png` / `e2e-24-replay-slow.png` / `e2e-25-replay-scrubbed.png` / `e2e-25b-replay-loop.png` / `e2e-26-replay-exited.png` | 回放导演台进入（0/8）、0.25× 慢放（4/8→5/8）、拖动、循环、退出 |
| `e2e-27-empty-combo.png` / `e2e-28-invalid-inputs.png` | 空组合引导、非法盒输入钳制后的界面 |
| `e2e-29-desktop-restarted.png` | `.command` 重启服务后浏览器页面 health-status 就绪 |
| `*-canvas.png` | 对应结果的 3D 画布区域（像素统计，非黑屏） |

截图中不再保留早期失败的 `fail-*.png` 与 `preflight-not-ready.png`（应用未就绪阶段的中间产物已清理）；最终运行无失败截图。人工复核：初始界面、全空间结果、运行中 LIVE、有限空间结果、组合结果、回放慢放、桌面重启后页面均显示正常，3D 骨牌/盒体/图例/曲线/阶段/导演台清晰，无溢出遮挡。

---

## 6. 复测记录

| 时间（2026-12-15） | 缺陷/用例 | 环境 | 结果 | 备注 |
|---|---|---|---|---|
| 18:24 | 浏览器环境（WebGL2 + 截图） | Playwright 1.56.1 / Chromium 141.0.7390.37 / headless | ✅ 通过 | `env-report.json`；workingConfig=chromium-headless-default |
| 18:27 | E2E NOT READY 路径 | 无服务 | ✅ 按预期退出码 2 | `.runtime/qa/e2e-report.json` |
| 18:28 | QA-001 复现 | `LANG=zh_CN.UTF-8` / bash 3.2 | ❌ 复现 | 已报 lead/backend-dev |
| 18:36 | T5 建模用例（presets/model-mouse/model-keyboard/library） | 真实服务 5273 | ✅ 4/4 PASS | 修复 preflight health 等待竞态（等 data-ready=true） |
| 18:37 | QA-001 脚本修复检查 | `zh_CN.UTF-8` | ✅ 修复 | unbraced `$VAR`+非 ASCII 扫描 0 处；status 正常 |
| 18:39 | `desktop`（工作区预演副本） | `zh_CN.UTF-8` | ✅ 功能 PASS（桌面文件存在性因沙箱 FAIL） | 含 engine 子进程清理 |
| 18:41 | `initial` + `infinite-full` | T6 构建后 | ✅ PASS | 应用完整可用 |
| 18:50 | 全量 E2E（18:49 构建） | 真实服务 + 真实桌面 .command | ✅ 15/15 PASS | 日志 `.runtime/qa/e2e-full-final2.log`（18:52 再次重建后复跑） |
| 18:42 | `desktop`（真实桌面文件，lead 已安装） | `zh_CN.UTF-8` | ✅ PASS | 修复 health-ready 等待；含 30s 任务 engine 清理 |
| 18:46 | 全量 E2E（18:41 构建） | 真实服务 + 真实桌面 .command | ✅ 15/15 PASS | 日志 `.runtime/qa/e2e-full-with-desktop.log`（中间构建的留档） |
| 18:43 | `infinite-translations`、`infinite-progress` | 真实服务 | ✅ PASS | API progress 多次样本、mid-run 证据 |
| 18:43 | `finite-l`、`finite-big`、`combo` | 真实服务 | ✅ PASS | 6/8、26/27、5×5×5 80/125、组合 counts[2,1] |
| 18:44 | `replay`、`invalid-inputs` | 真实服务 | ✅ PASS | 速率 0.91 vs 0.26 块/s；空组合/盒钳制 |
| 18:44 | 全量 `--skip-desktop` | 真实服务 | ✅ 14/15 PASS（desktop 跳过）+ runtime-clean | 日志 `.runtime/qa/e2e-full.log` |
| **18:54** | **最终全量 `bash scripts/qa/run.sh`（T6 polish 后构建 index-DE1-V94C.js）** | 真实服务 + 真实桌面 .command | ✅ **15/15 PASS，退出码 0** | 最终日志 **`.runtime/qa/e2e-full-final.log`**；报告 `.runtime/qa/e2e-report.json`；43 张截图 |

---

## 7. 结论与遗留风险

**结论**：`docs/SPEC.md` §9/§11/§12 的浏览器端到端验收在真实 Chromium 141（本地 SwiftShader WebGL2）下全部通过（最终轮：18:52–18:54，构建 `index-DE1-V94C.js`，15/15 PASS，退出码 0）；应用可离线本地运行、3D 渲染正常、建模（鼠标/键盘/库/导入导出）与三类研究（全空间/有限空间/组合）、运行中推理可视化、回放 0.25× 慢放、错误边界、桌面 `.command` 启停与引擎子进程清理均实测 PASS；控制台无 error/未捕获异常。

**非阻塞观察（可选跟进）**：
1. `QA-OBS-001` 首屏健康请求首轮超时后需等 5s 轮询恢复（ui-core，可选优化）。
2. `QA-OBS-002` THREE `PCFSoftShadowMap` 弃用 warning 与 SwiftShader 性能提示（ui-core / 环境，仅 warning）。
3. `desktop` 的“自动打开系统浏览器”分支未在自动化中实际弹出（使用 `POLYCUBE_NO_OPEN=1`；`open` 逻辑存在且 URL 可达性已验证），真实双击由用户终端验证。
4. 10/11 联在短预算下的密度结果为预算内下界（例如 5×5×5 + zigzag10 auto 15s 为 80/125），界面已如实标注“预算内最佳”，符合 SPEC 的诚实边界；更长预算/基准数据由 engine-dev/verifier 的 BENCHMARKS 覆盖。

**验收清单（对应 SPEC §12.10）**：真实 Chromium 截图检查 1440×900 与 1280×800 的主界面/运行/结果/回放均已完成，控制台无错误，界面无溢出截断，WebGL 正常渲染（像素统计 + 人工复核截图，非黑屏）。**QA 验收通过。**

---

## 8. T8 集成复验（lead，最终一键验收）

- 在 T6 最终 polish 构建（`web/dist`：`index-DE1-V94C.js` / `index-BTCCCdIY.css`，2026-12-15 18:55 由 `npm run build` 复现同一 hash）上执行 `bash scripts/verify.sh`：
  - 交付物检查 7/7 PASS（引擎、dist、server、presets、SPEC、ALGORITHMS、真实桌面 `~/Desktop/三维多连骨牌.command` 可执行）；
  - 独立验证 104/104 PASS、参考自检 65/65 PASS、引擎自测 15/15 PASS（`docs/VERIFICATION.md` 已刷新，最近运行 2026-12-15T10:55:49Z，引擎 sha256 `3f8c3110…`）；
  - 前端 `tsc --noEmit && vite build` PASS；
  - 真实 Chromium E2E 再次全量 15/15 PASS（含真实桌面 `.command` 启→停→启），consoleErrors=0、pageErrors=0、requestFailures=0；日志 `.runtime/verify/e2e-20261215-185445.log`（副本 `.runtime/qa/e2e-full-verify-185445.log`），截图更新至 `docs/qa-screenshots/`（43 张 E2E + 1 张 WebGL 自检）。
- `scripts/verify.sh` 退出码 0、`PASS=10 FAIL=0`，验收日志 `.runtime/verify/verify-20261215-185445.log`。此轮验证后服务保持运行于 `http://127.0.0.1:5273`（仅 1 个 server 监听，无残留其他端口）。
