# 前端集成说明（ui-core → ui-research / T6）

> 本文件是 T5（ui-core）交付给 T6（ui-research）的接口契约。公共接口保持稳定；若确需变更，先同步 lead 与 ui-research。
> 所有路径相对 `web/src/`。构建：`cd web && npm_config_cache="../.npm-cache" npm install && npm run build`（产物 `web/dist`）。

## 1. 目录与所有权

| 路径 | 归属 | 说明 |
|---|---|---|
| `App.tsx`, `main.tsx`, `types.ts`, `styles/tokens.css`, `styles/base.css`, `styles/shell.css`, `styles/editor.css`, `styles/viewport.css`, `styles/research-slot.css`, `styles/index.css` | ui-core | 外壳、设计系统、视口与左栏样式；**研究/回放样式写到 `styles/research.css`** |
| `api/**`, `state/**`, `lib/**`, `three/**`, `components/shell/**`, `components/editor/**` | ui-core | 共享状态、API 客户端、几何库、3D 控制器、视口与建模工坊 |
| `components/research/**`, `components/replay/**`, `styles/research.css` | **ui-research (T6)** | T6 已整体替换 `ResearchPanel.tsx` 并新增 `components/research/*`、`components/replay/ReplayDock.tsx`、`styles/research.css`（由 ResearchPanel 自行 import）；ui-core 不再改这些文件 |
| 必要时最小改 App / 视口样式 | 先看本文档 | 建议优先用插槽与 CSS 变量，避免改 ui-core 全局文件；如必须改请先发消息 |

外壳布局（`App.tsx`）：
```
<div class="app-shell">
  <TopBar />                                  ← 品牌 + mode-infinite/finite/combo + health-status + help
  <main class="app-main">
    <EditorPanel />                           ← 左侧建模工坊（可折叠）
    <section class="stage">                   ← 中央视口舞台（position: relative）
      <Viewport />                            ← viewport-canvas + HUD（含 view-edit / view-result）
      <div id="replay-dock-root" class="stage-dock" />   ← T6 回放导演台 Portal 插槽
    </section>
    <aside class="research-slot glass-panel"><ResearchPanel /></aside>
  </main>
  <ToastHost /> <HelpOverlay />
</div>
```
- `aside.research-slot` 已提供玻璃卡片、圆角、高度与 `overflow:hidden`；你的 `ResearchPanel` 请 `height:100%` 自适应并自行滚动（占位组件可参考 `research-slot.css`）。
- 回放导演台：`createPortal(<ReplayDirector/>, document.getElementById('replay-dock-root')!)`。`.stage-dock` 空时自动隐藏；有内容时 `viewport.css` 会把 HUD 左下/右下自动上移 132px 让位。导演台样式写到 `research.css`。
- 如需在 `App.tsx` 增加 T6 专属挂载点，请先联系 lead/ui-core。

## 2. 共享状态：`state/workspace.ts`

```ts
import { workspaceStore, useWorkspace, rosterToTileInputs, ROSTER_LIMIT } from '../state/workspace';
const s = useWorkspace();            // React 中订阅整份 WorkspaceState（引用稳定，变化才重渲染）
const s = workspaceStore.getState(); // 轮询/异步回调里读取最新状态
```
`WorkspaceState`（`types.ts`）关键字段：
- `mode: 'infinite' | 'finite' | 'combo'` —— 与顶栏 `mode-*` 及右侧面板共享；`workspaceStore.setMode(mode)`。
- `tile: { name, cubes: Vec3[], presetId, customId, dirty }` —— 当前编辑器骨牌（坐标系可未规范化）。
- `stats: TileStats` —— 前端本地统计（n、bbox、adjacencies、surfaceFaces、freeId、oneSidedId、chiral、orientationCounts、normalized）。空/非法时 `valid=false`。
- `roster: RosterEntry[]` —— 组合牌组，上限 4，顺序即类型顺序（type=index）。条目 `{ uid, name, cubes, n, freeId, source, sourceId }`，`cubes` 已规范化。
- `view: 'edit' | 'live' | 'result' | 'replay'` —— 当前 3D 视图；`display: DisplayState | null`。
- `resultStale: boolean` —— 编辑后已有结果被标记过期（编辑不会清空结果）；`showDisplay` 重置为 false。
- `history`, `cursor`, `keyboardMode`, `editTool`, `presets`, `myTiles`, `camera`, `toasts`, `leftCollapsed`, `helpOpen`。

### 2.1 T6 使用的工作区动作（稳定）

| 动作 | 说明 |
|---|---|
| `setMode(mode)` | 切换研究模式（同步顶栏与面板） |
| `showDisplay(displayState, view = 'result')` | 展示结果/进度/回放。`view`: `'result' \| 'live' \| 'replay'`。重置 `resultStale=false`。相机按新 display 的盒尺寸自动取景（保留当前朝向）。 |
| `updateDisplay(patch)` | 局部更新 `DisplayState`（实时进度、回放 step、badge 等）；不改 `view`。 |
| `setView(view)` | 切到 `'edit' | 'live' | 'result' | 'replay'`；非 edit 需已有 display。HUD 的 `view-edit`/`view-result` 也用此动作。 |
| `setReplayStep(step)` | 设置回放步数（0..N），只显示前 `step` 块；Scene 自动高亮最新一块并播放弹出动画。 |
| `exitToEdit()` | 回到建模视图（保留 display，HUD「结果」可切回）。 |
| `clearDisplay()` | 清空展示数据并回到 edit。 |
| `pushToast(message, tone?)` | 自定义 toast（`tone: 'success' \| 'warning' \| 'danger' \| 'info'`，默认 info），自动消失。 |
| `requestReframe(reset?)` | 相机取景：`reset=true` 回到默认等轴测方向；`false` 仅适配当前内容。 |
| `loadPreset` / `addPresetToRoster` / `addCurrentToRoster` / `addRosterEntry` / `removeRosterEntry` / `loadRosterEntry` | 左栏已用；T6 面板若需要也可调用（注意不要重复相同 testid） |

`DisplayState`（`types.ts`）：
```ts
interface DisplayState {
  display: Display;            // SPEC DISPLAY：kind 'box'|'lattice'，wrapped、size、basis、pieces、cellCount、coveredCount
  title: string;               // HUD 标题（如 "缺角 2×2×3 · 周期盒密铺"）
  caption?: string;            // HUD 副标题；缺省时自动显示盒信息
  badge?: { label: string; tone: 'success'|'warning'|'danger'|'neutral' };  // HUD 状态徽标；缺省按 view 给默认（求解中/研究结果/回放中）
  step?: number | null;        // 回放步数，仅显示前 step 块；null/undefined = 全部
  highlight?: number | null;   // 指定高亮块下标；缺省：step 非空时高亮第 step-1 块，否则不高亮
  dimOthers?: boolean;         // 压暗其它块（突出当前块）
  legend?: { type:number; label:string; color:string; count:number }[]; // 缺省按 pieces 自动汇总
}
```
**回放约定**：`showDisplay({...config, step: 0}, 'replay')` 进入回放；每步 `updateDisplay({ step: k })` 或 `setReplayStep(k)`（推荐，轻量）；退出回放 `setView('result')` 或 `exitToEdit()` + 可选 `updateDisplay({ step: null })`。实时运行：`showDisplay({...config, step: null, badge:{label:'求解中', tone:'warning'}}, 'live')`，每次 progress 更新调用 `updateDisplay({ display, caption, badge, ... })`；完成后 `showDisplay({...result, badge:{label:'可密铺 · 已证明', tone:'success'}}, 'result')`。3D 不直接依赖 T6 的状态，只认 workspace 里的 `display/view`。

**回放弹层动画**：Scene 在 `step` 递增时自动对新增块做 420ms 弹出（easeOutBack），并高亮最新块；`highlight` 可覆盖；`dimOthers` 压暗其他块。相机不会因 step 变化而重置。当前显示模型全量使用 **一个 InstancedMesh**（按类型 instanceColor 着色），1331 格也能流畅渲染；盒线框、空位玻璃块、格点基线框自动生成。

**注意**
- 编辑动作会自动 `view='edit'` 并把 `resultStale` 置 true，但**不会**清空 `display`；T6 面板应继续显示上次结果并打「已过期」标记（可读 `resultStale`）。
- 同一时间只允许一个活动任务由 T6 管理；编辑动作不会取消任务。若任务运行中骨牌被编辑，T6 可在下一次 progress 时继续 `updateDisplay`（当前 view 由你控制）。
- 键盘事件：ui-core 的全局快捷键只在 `view==='edit'` 时处理键盘搭建/Tab/Esc；`view!=='edit'` 时 T6 可以安全监听 Space / ← / → / Esc 等回放按键（`?`、`R`、`F`、`Cmd/Ctrl+Z` 仍由 ui-core 处理；若焦点在输入框/按钮/滑杆上，请自行判断，参考 `lib/dom.ts` 的 `isTypingTarget`）。模态框打开时 ui-core 全部跳过；请用 `lib/dom.ts` 的 `isTypingTarget` 保护自己的快捷键。
- T6 的 `run-button` 等按钮点击后若需焦点回到视口，可调用 `lib/dom.ts` 的 `focusViewport()`。

### 2.2 类型与 API 客户端（`types.ts`, `api/client.ts`）

```ts
import { createJob, getJob, cancelJob, getHealth, canonicalize, listJobs, ApiError, errorMessage } from '../api/client';
import type { InfiniteParams, FiniteParams, JobRequest, Job, ResearchResult, InfiniteResult, FiniteResult,
  Display, DisplayState, Verdict, Certificate, TileStats, Phase, TraceEntry, TileInput, Symmetry, Strategy } from '../types';
```
- 端点：`POST /api/jobs`、`GET /api/jobs/:id`、`POST /api/jobs/:id/cancel`、`GET /api/health`、`POST /api/canonicalize`、`GET /api/jobs`。
- `createJob({ kind:'infinite'|'finite', params, clientRequestId? })` 返回 `{ jobId }`；`getJob(jobId)` 返回 `Job`（时间戳为 ISO 字符串；`job.error?.message`；`result` 仅 `status==='done'` 时存在）；`cancelJob(jobId)` 返回 `{ ok, status }`。
- 错误统一为 `ApiError`（`status`, `code`, `message`），`errorMessage(err)` 提取中文消息；`NETWORK/TIMEOUT/ABORTED` 等 code 可用于提示。轮询建议 180–250ms，并用 jobId 丢弃过期响应；取消/卸载时清理定时器与 AbortController。
- 组合研究：`rosterToTileInputs(state.roster)` → `[{id:'A',name,cubes}, ...]`，type 下标与 `roster` 顺序一致；`TYPE_COLORS`（`lib/colors.ts`）与之对应。有限空间单/多骨牌：`tileInput = { id:'A', name: state.tile.name, cubes: state.stats.normalized }`（或直接传 `state.tile.cubes`，引擎自行规范化）。
- 骨牌体积 1–64、单轴包围盒 ≤ 24、面连通。前端可先用 `lib/polycube.ts` 的 `validateCubes` 预检；空骨牌不可运行。
- `lib/polycube.ts`：`normalizeCubes`, `computeTileStats`, `validateCubes`, `orientations(cubes, symmetry)`, `rotateCubes/mirrorCubes`, `signatureOf`, `cellKey` 等（与引擎契约独立实现，可用于结果核对）。
- `lib/colors.ts`：`TYPE_COLORS`（`['#45e0c4','#ffb454','#9b9bff','#ff7891']`）、`typeColor(type)`、`buildLegendPieces(pieces)`、`TONE_COLORS`。
- `lib/dom.ts`：`isTypingTarget`, `isInteractiveTarget`, `focusViewport`。

## 3. Test ID 所有权（避免重复）

**ui-core 已提供（T6 请勿重复同名）**
- 顶栏：`mode-infinite`, `mode-finite`, `mode-combo`, `health-status`, `help-button`, `help-overlay`, `help-close`
- 视口：`viewport-canvas`, `view-edit`, `view-result`, `viewport-reset`, `viewport-projection`, `viewport-grid`, `viewport-autorotate`, `viewport-status`, `viewport-hover`, `viewport-empty-hint`, `viewport-legend`, `viewport-fallback`
- 建模工坊：`left-panel`, `left-collapse`, `left-expand`, `tool-inspect`, `tool-add`, `tool-delete`, `editor-keyboard-toggle`, `layer-down`, `layer-up`, `editor-layer`, `keyboard-cursor-coords`, `tile-summary`, `tile-stats-n`, `tile-stats-bbox`, `chiral-badge`, `signature-free-id`, `signature-one-sided-id`, `copy-free-id`, `copy-one-sided-id`, `add-to-roster`, `editor-save`, `editor-import`, `editor-export`, `editor-undo`, `editor-redo`, `editor-new`, `editor-clear`, `editor-rotate-x`, `editor-rotate-y`, `editor-rotate-z`, `editor-mirror`, `editor-mirror-y`, `editor-mirror-z`, `editor-normalize`
- 牌组/牌库：`combo-roster`, `combo-add-current`, `combo-add-recommended`, `combo-entry-<i>`, `combo-load-<i>`, `combo-remove-<i>`, `roster-count`, `preset-list`, `preset-tab-<group>`, `preset-<id>`, `preset-add-to-roster-<id>`, `preset-search`, `preset-retry`, `preset-collapse`, `mytile-<id>`, `mytile-add-to-roster-<id>`, `mytile-rename-<id>`, `mytile-delete-<id>`
- 弹窗：`save-dialog`, `save-name-input`, `save-confirm`, `rename-dialog`, `rename-input`, `rename-confirm`, `import-dialog`, `import-textarea`, `import-file-input`, `import-preview`, `import-confirm`, `export-dialog`, `export-signature`, `export-copy-signature`, `export-download-json`, `export-download-txt`
- 其他：`toast`（每条 toast）, `research-placeholder`（占位组件，将被 T6 替换）

**T6 需要提供（占位组件未实现）**
`run-button`, `cancel-button`, `verdict-badge`, `density-value`, `replay-button`, `replay-play`, `replay-prev`, `replay-next`, `replay-speed-0.25`, `replay-speed-1`, `replay-scrubber`, `replay-exit`, `replay-step-label`, `finite-box-x/y/z`, `tile-chip-<id>`, `run-progress`, `phase-list`, `trace-list`, `cert-card` 等。
- 占位 ResearchPanel 用了 `research-tab-<infinite|finite|combo>`，T6 可保留或替换（不要用 `mode-*`）。
- 右侧「组合」面板若也要放牌组卡片，请用不同 testid（如 `combo-panel-roster`）或直接复用左侧 `combo-roster` 的数据展示；`combo-add-current`/`combo-roster` 已由左侧提供，避免重复。

## 4. 样式复用

`styles/tokens.css` 提供 CSS 变量：`--bg-*`, `--ink-0..4`, `--mint`, `--amber`, `--coral`, `--violet`, `--sky`, `--type-0..3`, `--stroke*`, `--radius-*`, `--font-sans/display/mono`, `--ease-out`, `--shadow-*` 等。
`styles/base.css` 提供 `.btn`（`.btn-primary/.btn-ghost/.btn-danger/.btn-sm/.btn-icon/.btn-xs/.btn-block`）、`.seg`+`.seg-btn`、`.badge`+色调（`--success/--warning/--danger/--neutral/--mint/--sky/--amber/--violet/--coral`）、`.tag`、`.kbd`、`.input`、`.textarea`、`.field-label`、`.panel-card`、`.form-*`、`.modal-*`、`.toast*`、`.scroll-area`、`.eyebrow`、`.section-kicker`、`.mini-label`、`.mono-num`。
- 请把研究面板/回放的新样式集中写在 `web/src/styles/research.css`，并在你的组件入口 `import '../styles/research.css'`（或由 `ResearchPanel.tsx` 导入；不要修改 `styles/index.css` 中除 import 之外的内容——如确需追加 import 先与 ui-core 说一声）。
- 视口内 HUD 位置：左上对象卡、右上视角工具、左下罗盘+提示、右下图例；`#replay-dock-root` 位于底部；回放导演台出现时底部 HUD 会自动上移。
- 全局键盘监听在 `App.tsx`（`installHotkeys`）：模态框打开 / 输入框聚焦时让位；`view !== 'edit'` 时只保留 `?`、`R`、`F`、撤销/重做。T6 的回放按键监听请只在 `view === 'replay'` 且非输入框时生效。

## 5. 视觉/交互要点（供 T6 保持一致）

- 暗夜精密实验室：`#070a10` 底 + 青瓷/薄荷主色 + 琥珀强调 + 珊瑚错误；玻璃面板、细描边、克制高亮。
- 类型颜色：roster 下标 → `TYPE_COLORS`；HUD 图例与 3D instanceColor 同源。T6 的结论徽标、证书卡、回放导演台应复用这些颜色与 `.badge` 色调。
- 结论展示必须区分「已证明 / 构造证书 / 预算内未决」；`verdict.tone`（success/warning/danger/neutral）直接映射 `.badge--*` 与 `verdict-badge`。
- 运行中在视口展示 `progress.best ?? progress.current`：`updateDisplay({ display: best ?? current, caption, badge: { label: phaseLabel, tone: 'warning' } })`，注意 `current/best` 可能为 null（保持上一帧或显示空盒线框）。
- 完成时优先展示 `tiling.display ?? density.display ?? solution.display`（按 SPEC），无 display 时切回编辑视图并提示。

## 6. 已知限制（T5 范围）

- 编辑器上限 64 联、单轴包围盒 ≤ 24 格；层 Z 允许 -8..40，X/Y 光标范围 -24..32（超出区域无法添加，会有 toast）。
- 预设库依赖 `/api` 同源服务或 vite dev 中间件；构建产物 `web/dist/presets.json` 由 `vite.config.ts` 从 `shared/presets.json` 复制兜底，生产由 Node 服务优先返回 shared 文件。
- 完整研究逻辑、回放导演台、进度曲线、证书卡由 T6 实现；当前 `ResearchPanel` 为占位。
- 未做移动端布局（目标桌面 1280×800 / 1440×900 起）；<1180 有基础窄化处理。

## 7. 运行时补充（T5 收尾更新）

- **开发代理**：`vite.config.ts` 支持 `POLYCUBE_DEV_API`（默认 `http://127.0.0.1:5273`）覆盖 /api 代理目标，便于多人并行时用独立端口自检；`/presets.json` 在 dev 下由 Vite 中间件直接读取 `shared/presets.json`。
- **调试句柄**：`window.__polycube = { store, scene? }`。`store` 是 `workspaceStore`（可在控制台检查/驱动状态）；`scene` 是当前 `SceneController` 实例（Viewport 挂载后可用，dispose 时清空）。不参与任何业务逻辑，供开发/E2E 调试。
- **健康检查（useHealth）**：每 5s 轮询 `/api/health`，窗口聚焦/页面可见时若距上次检查 ≥1.2s 且无在飞请求则立即补查；同一时刻最多一个请求，**不会中止在飞请求**；请求超时 6s；被 abort 的请求不改变状态；只有真实的网络/服务端失败才显示「内核未就绪」。初始文案为「内核检查中…」（E2E 稳定等待正则已覆盖），首个请求通常 60–100ms 内变为「内核就绪 · N 线程」。
- **WebGL 初始化延后约 60ms**：让首屏 HTML/CSS 与 `/api/health` 先完成，避免软件渲染器下环境贴图生成阻塞健康状态显示；`viewport-canvas` 元素本身立即存在。WebGL 失败（含上下文丢失）会显示 `viewport-fallback`。
- **自适应渲染（SceneController）**：
  - 空闲时**按需渲染**（rAF 只做相机变化检测，不重绘）；相机阻尼/自动旋转/回放弹出/键盘光标脉冲/任何状态变化会触发重绘。
  - 阴影贴图 `autoUpdate=false`，只在内容变化（编辑方块、display 重建、回放 step 变化）时重绘一次，相机运动不重算阴影。
  - 检测到软件光栅器（SwiftShader/llvmpipe）时自动降档：DPR×0.82、阴影 1024 + PCF、材质用 MeshStandardMaterial（硬件 GPU 仍用 MeshPhysicalMaterial + clearcoat、2048 PCFSoft、DPR≤2）；空位玻璃块上限 280。画面观感基本一致，保证无头 Chromium 的 E2E 可交互。
  - display 全量骨牌为**单个 InstancedMesh**（instanceColor 按类型着色）＋盒线框 + 空位玻璃块 + lattice 基框；回放 step 通过 `mesh.count` 截断（实例按 piece 顺序连续排布），高亮/压暗只重写颜色缓冲；新块弹出动画只改新增块的矩阵。
- **回放高亮**：`highlight` 显式给出时按之；否则 `step != null` 时高亮 `step-1`（当前最新块）；`dimOthers` 时其余块 ×0.4 压暗。退出回放后请将 `step/highlight` 复位为 null（T6 已按此约定实现）。
- **左侧栏**：新增 `jump-library`（滚动到骨牌库）与 `left-collapse`/`left-expand`；默认顺序 工具→统计→操作/变换→组合牌组→骨牌库（可滚动，底部有渐隐提示）。1280×800 首屏可见统计卡的全部操作按钮（加入组合牌组/保存/导入/导出）。
- **已验证**：T5 功能自检（预设加载、鼠标增删/Alt/右键、撤销重做清空、键盘光标 W/A/S/D/Q/E/Enter/Delete/Tab/Esc、保存/重命名/删除我的骨牌、导入非法/合法签名、导出签名、加入/移除牌组、手性徽标）与 T6 集成流程（全空间/有限空间运行 → 结果 → view-edit/view-result → 回放 step → replay-exit）在 Chromium(SwiftShader) 下通过，控制台无错误。
