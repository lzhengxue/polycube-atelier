# 三维多连骨牌研究台 · 产品与技术契约（冻结版 v1）

> 本文件是前端、Node 服务、C++ 内核、验证与 QA 的唯一契约来源。字段名、枚举值、证明标签必须一致；若实现中确实需要变更，先由 lead 更新本文件并通知所有成员。

## 1. 产品目标与硬性验收

一个**本地运行、离线可用、视觉精工**的三维多连骨牌（polycube）研究台：

1. **建模工坊**：鼠标点击立方体面增删、键盘光标 + 快捷键精确搭建，支持层移动、撤销/重做、整块旋转/镜像、清空、预设库、导入/导出；实时统计 n、包围盒、面数、邻接数、自由/单侧规范化签名、手性、朝向数；支持把当前骨牌保存进库并加入组合牌组。至少提供 10 联、11 联示例预设（见 `shared/presets.json`），允许构建到 64 联。
2. **全空间研究（单骨牌）**：对当前骨牌做可密铺性分析与最佳全空间密铺占比。结合：
   - 格点平移密铺的**完全穷举**（HNF 格点，指数 = n；对“仅平移”单骨牌是严格证明）；
   - 最优格点平移堆积的**完全穷举**（找到最小行列式 D0 的格点，严格证明格点堆积最优性；仅平移单骨牌）；
   - 轴对齐周期盒的**精确覆盖穷举**（单/多骨牌、三种对称群、单/多朝向；可作为证书，搜索完成时给出“≤ periodBudget 格的周期盒内无解”的严格范围结论）；
   - **多起点大邻域/迭代贪心启发式**求高密度周期堆积与 100% 密铺构造；
   - 所有结果必须区分“已证明/构造证书/预算内未决”，禁止把未决说成不可密铺。
3. **有限空间研究**：给定 X×Y×Z 盒（≤16 每边，总格 ≤2048）、一个或多个骨牌、可选每种最少/最多数量、对称群、目标（完全密铺 / 最大填充）、策略（auto/exact/heuristic）、时间预算。输出最优（或预算内最佳）放置方案、占比与证明状态。
4. **组合密铺研究**：同时纳入 2–4 种骨牌，在周期盒/有限盒中研究组合密铺与密度；可要求每种至少使用一次；返回各类型计数、证书与回放。
5. **推理可视化**：任务运行时通过轮询获得阶段、指标、轨迹、当前探索状态与最佳构造的三维预览，并显示最佳密度曲线；结束后展示结论徽标、证书、范围说明、搜索统计与推理轨迹。
6. **构造回放**：对任意结果的三维显示执行回放：逐块出现，支持播放/暂停、上一步/下一步、拖动进度、0.25× 慢放（及 0.5×/1×/2×/4×）、循环。显示当前骨牌序号/类型/方位与覆盖率。
7. **桌面开关**：`~/Desktop/三维多连骨牌.command` 可执行；双击或终端执行时若服务未运行则启动并打开 `http://127.0.0.1:5273`，若已运行则停止。重复启停可靠、无重复进程、不误杀未知进程。
8. **质量档位**：polished。真实浏览器（Chromium）端到端验收通过、独立验证器通过、基准数据与文档齐全。

### 明确的非目标 / 诚实边界

- 三维单多连骨牌平移密铺的判定问题**在一般情况下不可判定**（Demaine & Langerman, 2026, arXiv:2610.12392，co-RE-complete；即使允许旋转/镜像仍不可判定）。因此本工具**不承诺**对任意 10/11 联及更大骨牌在有限时间内给出“可/不可”的完备答案。
- 无法构造完全密铺时，界面显示**最佳周期构造的全空间占比**（构造下界）与“格点堆积已证最优（若适用）”。除 100% 密铺外，不声称任意非格点周期构造的全局密度最优性。
- 不支持任意分割/非周期平铺证明、不做通用 CAD、不做云端计算、不做账号系统。
- 10/11 联的“深度”通过真实可运行的时间预算、周期预算与基准展示；不承诺所有 11 联实例在默认预算内可判定。

## 2. 术语与规范化

- **Tile（骨牌）**：有限非空、面连通的整数立方体集合 A ⊂ Z³；`volume = |A|`。输入坐标任意整数，引擎负责校验与规范化。
- **normalized**：坐标整体平移使每轴最小值为 0，再按 (x,y,z) 数值字典序排列。`idString` 为 `"x,y,z;x,y,z;..."`。
- **对称群 `symmetry`**：
  - `"translations"`：仅恒等朝向（1 个）；
  - `"rotations"`：24 个保定向立方体旋转，等价于行列式 +1 的有符号置换矩阵；
  - `"full"`：48 个有符号置换矩阵（旋转 + 镜像）。
  对每个矩阵作用后规范化、去重，按规范化坐标列表数值字典序排序，得到唯一朝向列表。证书中的 `orientation` 为该列表下标，`anchor` 为加在朝向规范化坐标上的平移向量。
- **规范化签名**：`oneSidedId` = 在 24 个旋转下所有规范化列表中数值字典序最小者的 idString；`freeId` = 在 48 个变换下最小者的 idString。`chiral = (oneSidedId !== freeId)`。
- **盒坐标**：有限盒为 `[0,X)×[0,Y)×[0,Z)` 中所有整数格，原点在最小角。`boxCells = X*Y*Z`。
- **周期盒**：轴对齐周期胞 `[0,Lx)×[0,Ly)×[0,Lz)`，格点坐标按各轴取模。周期平铺/堆积的“全空间占比”= 基本周期胞内被覆盖的不同格数 / (Lx·Ly·Lz)。
- **HNF 格**：行阶梯基 `B = [[a,b,c],[0,d,e],[0,0,f]]`，其中 `a,d,f ≥ 1`，`0 ≤ b < d`，`0 ≤ e < f`，`0 ≤ c < f`，行列式 `det = a·d·f`。格 L = {u·row1 + v·row2 + w·row3}。任意指数 D 的子格恰有一个这样的 HNF。**约化映射 `reduce(p)`（必须按行依次约化，不是对坐标各自朴素取模）**：对 `p=(X,Y,Z)`，
  1. `k1 = floor(X/a)`；`X1 = X - k1·a`（∈[0,a)）；`Y1 = Y - k1·b`；`Z1 = Z - k1·c`；
  2. `k2 = floor(Y1/d)`；`Y2 = Y1 - k2·d`（∈[0,d)）；`Z2 = Z1 - k2·e`；
  3. `k3 = floor(Z2/f)`；`Z3 = Z2 - k3·f`（∈[0,f)）；
  4. 代表元为 `(X1, Y2, Z3)`，编码为 `X1 + a*(Y2 + d*Z3)`。
  例如 `B=[[1,1,0],[0,2,0],[0,0,2]]` 时 `(0,0,0)` 与 `(1,1,0)=(0,0,0)+row1` 必须得到相同代表元。所有子格数量公式：`Σ_{a·d·f=D} d·f²`。
- **格点平移密铺**：单骨牌 A、仅平移，存在指数 n 的格 L 使 A 在 Z³/L 的像为双射（|A|=n=det L），即平移中心集合为 L。
- **格点平移堆积**：单骨牌 A、仅平移，存在指数 D 的格 L 使 A 在 Z³/L 的像单射；密度 = n/D，越小 D 越优。
- **周期盒构造**：在某个周期盒内给出若干合法放置，两两不重叠（按模坐标）。若覆盖全盒则证书为完全密铺；否则覆盖占比为可构造的下界。
- **显示数据（display）**：给前端的三维数据；**证书（certificate）**：给独立验证器的严格数据。两者必须同时返回且一致。

## 3. 输入约束与策略语义

- 骨牌数量：全空间/组合 1–4 种；有限空间 1–4 种。每种 `1 ≤ volume ≤ 64` 且面连通；单轴包围盒边长 ≤ 24（建议 ≤ 16）。不合法输入返回结构化校验错误（HTTP 400 或 engine error），不得崩溃。
- 盒：`1 ≤ 边长 ≤ 16`，`boxCells ≤ 2048`；精确搜索建议 ≤ 512 格，超出由时间预算控制并如实报告未穷尽。
- 线程：`threads` 为 1..10，默认 `min(8, hardware_concurrency)`。
- 随机种子：`seed` 整数，默认 20261111；同一 seed 的结果至少保证单线程可复现，测试不依赖多线程并列最优的具体选择。
- 时间预算：`timeMs` 整数，范围 500..120000，默认 15000。引擎必须在预算内自行收尾并输出 `result`（软超时，预留 ≤ 600ms 收尾）；Node 在 `timeMs + 8000` 处硬终止作为保险。
- **无限空间 `strategy`**（默认 `auto`）：
  - `auto`（综合）：`prepare` →（仅平移 + 单骨牌时）`lattice-tiling`、`lattice-packing` 快速穷举 → `heuristic`（LNS/多起点，占比约 55% 预算；提前达到 100% 即停）→ 若尚未得到密铺，执行 `periodic-exact`（剩余预算；尝试找到密铺并完成 ≤ `periodBudget` 周期盒穷举）→ `finalize`。若格点密铺已成立，直接跳过 heuristic 与 periodic-exact。
  - `exact`（穷举优先）：格点穷举 → `periodic-exact`（先用约 70% 预算）→ 若仍未密铺，用剩余预算跑 `heuristic` 获取密度下界（可很少）→ `finalize`。
  - `heuristic`（启发式快速）：只跑 `prepare` → `heuristic` → `finalize`，其余阶段 `skipped`。不给出穷举否定结论。
- **无限空间周期精确搜索**：枚举所有轴对齐盒 `(x,y,z)`，`x·y·z ≤ periodBudget`。`symmetry` 为 rotations/full 时盒维数可排序为 `x≤y≤z`（旋转/镜像使坐标置换等价）；仅平移时必须枚举**有序**三元组。体积 D 必须可表示：
  - 单骨牌：`D % n == 0` 且 `D ≥ n`；
  - 多骨牌：存在非负整数 `c_i` 使 `D = Σ c_i·n_i`；若 `requireAllTypes=true`，还要求 `c_i ≥ 1`，即 `D ≥ Σ n_i` 且 `D - Σ n_i` 可表示。
  对每个候选盒生成所有合法放置（每个允许朝向 × 所有平移，落在周期盒模坐标中，去重），用位棋盘精确覆盖（MRV/Algorithm X）判定是否存在完全覆盖且满足类型计数要求。找到即返回证书并停止。
- **无限空间启发式**：在若干“可密铺体积”的周期盒（体积 ≤ `heuristicBudget`，尽量让骨牌包围盒放得下、接近立方、并覆盖不同尺度）上并行运行多起点随机贪心 + 大邻域搜索/迭代改进；目标是最大化覆盖占比；多骨牌且 `requireAllTypes=true` 时，构造的周期堆积中每种类型至少出现一次。找到 100% 即证书；返回当前最优的 `display` 与 `certificate`（领域模型为周期盒）。
- 无限空间参数：`{tiles:[TileInput...], symmetry, strategy, timeMs, threads, seed, periodBudget=512, heuristicBudget=512, requireAllTypes=(tiles.length>1), latticeMaxDet=max(48,min(192,6*maxVolume))}`。`requireAllTypes` 仅在多骨牌时生效。
- **有限空间 `strategy`**（默认 `auto`）：
  - `auto`：先启发式（约 40% 预算，得到填充下界/可能的完全密铺），再精确搜索（余下预算，完全穷尽时证明最优/不可密铺）；
  - `exact`：只跑精确分支定界/精确覆盖（穷尽即证明；超时则报告当前最优与上界）；
  - `heuristic`：只跑启发式，不声称最优。
  - 体积/最少数量等必要条件立即判否时，可在 `prepare` 后直接给出严格结论（此时仍应尽量给出最佳部分填充）。
- 有限空间参数：`{box:[X,Y,Z], tiles:[TileInput...], symmetry, objective:"tiling"|"max-coverage", minCounts?:[int...], maxCounts?:(int|null)[], requireAllTypes?:bool, strategy, timeMs, threads, seed}`。
  - `minCounts` 默认全 0；`requireAllTypes=true` 等价于把每个 `minCounts[i]` 提升到 ≥1；`maxCounts` 默认全 `null`（不限），某类型为 0 表示禁用；`minCounts[i] > maxCounts[i]` 为非法输入。
  - 目标 `tiling`：要求完全覆盖盒；约束用满时也必须满足 `minCounts`。目标 `max-coverage`：任意合法放置集合，在约束下最大化覆盖格数。
  - 精确搜索必须正确且完备：MRV 选未覆盖格；完全密铺仅分支覆盖该格的放置；最大填充分支“覆盖该格的放置”或“标记该格为空”，并带安全上界剪枝（已覆盖 + 剩余未覆盖格数、剩余数量允许的最大体积、当前全局最优）。不得使用不健全的对称性破除。
  - 有限空间允许理论上无法完全覆盖时（体积不整除、库存不足等）直接严格判否。
- 组合密铺：不是独立接口，而是无限空间/有限空间传入 `tiles.length ≥ 2`；全空间默认 `requireAllTypes=true`；有限空间通过 `minCounts/requireAllTypes` 控制。

## 4. 引擎 CLI 与事件协议

可执行：`engine/bin/polycube-engine`。构建：`scripts/build_engine.sh`（clang++/g++，`-std=c++20 -O3 -march=native -pthread`，输出到 `engine/bin/`）。

调用：`polycube-engine run` 从 **stdin 读取一个 JSON 请求**，向 **stdout 逐行输出 NDJSON 事件**（UTF-8，每行一个 JSON，写完即 flush；stderr 可写诊断日志，Node 存日志不解析）。请求：

```json
{ "kind": "infinite" | "finite" | "canonicalize", "params": { ... } }
```

`canonicalize` 的 `params` 形状固定为 `{"cubes":[[x,y,z],...]}`（可选 `"name"` 仅用于回显）；成功时 result 为 `{"valid":true,"canonical":{...TileStats...}}`。Node 的 `POST /api/canonicalize` body 为 `{cubes:[...]}`，直接转成该请求转发给引擎。

事件（每行含 `type`）：

```json
{ "type": "phase", "id": "heuristic", "label": "大邻域启发式密铺", "status": "running", "detail": "在 4 个周期盒上并行搜索", "metrics": { "boxes": 4 } }
{ "type": "trace", "t": 123, "phase": "heuristic", "level": "info", "text": "开始启发式：384 格周期盒，8 线程" }
{ "type": "progress", "phase": "heuristic", "elapsedMs": 450, "message": "最佳 91.7% · 354/384", "stats": { "densityPct": 91.7, "restarts": 12, "iterations": 4800, "boxesTested": 3 }, "current": {DISPLAY}, "best": {DISPLAY} }
{ "type": "result", "result": { ... } }
{ "type": "error", "code": "INVALID_INPUT", "message": "..." }
```

- `phase` 状态：`running | done | skipped | failed | timeout`。同一 `id` 先 running 后终态；`skipped` 带 `detail` 说明原因。所有结果 `phases` 都包含完整阶段列表（含 skipped）。
- `trace` 文本简洁中文，记录关键决策/发现（如“测试 133 个指数 11 的格，无格点平移密铺”“RING-384 精确覆盖完成：无完全密铺”“启发式达到 100%，得到周期盒密铺证书”）。数量上限 300 条，超出保留前 200 + 后 100。
- `progress` 仅在状态变化时发送且节流（建议 ≤ 每秒 8 次，最终阶段结束前补发一次）：`current` 为当前尝试/部分放置的 display（可为 null），`best` 为当前最佳构造的 display（改善或阶段结束时发送，可为 null）。`stats` 数值键自由扩展，但下表键必须使用一致语义。
- `canonicalize` 成功输出 `{"type":"result","result":{"valid":true,"canonical":{...}}}`；不合法时输出 `{"type":"error","code":"INVALID_INPUT","message":"..."}` 并以非 0 退出。`infinite/finite` 遇到参数错误同样 `error` + 非 0 退出；运行期预算耗尽不是错误，必须输出 `result`。
- `current`/`best` 的 DISPLAY 结构见 §5.1。进度事件里的 `current` 适合始终为 `kind:"box", wrapped:true, periodic:true/false`。

### 进度 stats 约定键（按需出现）

| 键 | 含义 |
|---|---|
| `elapsedMs` | 任务已运行毫秒 |
| `densityPct` | 当前最佳全空间/盒内占比（0–100） |
| `bestCovered`, `bestPeriodCells` | 最佳覆盖格数 / 对应周期或盒总格数 |
| `nodes`, `backtracks`, `pruned`, `placements` | 精确搜索节点、回溯、剪枝、候选放置数 |
| `boxesTested`, `boxesCompleted`, `boxesPlanned`, `boxDims`, `boxVolume` | 周期盒搜索进度 |
| `latticeTested`, `latticeTotal`, `latticeDet` | 格点穷举进度 |
| `restarts`, `iterations`, `improvements` | 启发式进度 |
| `pieceCount`, `capacity` | 当前最佳/当前尝试的放置数与容量（有限盒或周期盒） |
| `depth`, `maxDepth` | 搜索深度 |

## 5. 公共数据结构

### 5.1 TileInput / TileStats

输入：`{ "id": "A", "name": "可选显示名", "cubes": [[x,y,z], ...] }`。`id` 建议短字符串；未提供时服务端/引擎生成 `T0,T1...`。`cubes` 必须为整数三元组，1–64 个，面连通，包围盒每边 ≤ 24。

`TileStats`（引擎结果中的 `tiles[i]` 与 canonicalize 结果）：

```json
{
  "id": "A", "name": "回折阶梯", "valid": true, "volume": 10,
  "bbox": [4, 3, 3],
  "normalized": [[0,0,0], [1,0,0], "..."],
  "freeId": "0,0,0;...", "oneSidedId": "0,0,0;...", "chiral": false,
  "adjacencies": 9, "surfaceFaces": 42,
  "orientationCounts": { "translations": 1, "rotations": 8, "full": 8 }
}
```

`adjacencies` 为面相邻立方体对数；`surfaceFaces = 6n - 2·adjacencies`。无效输入时返回 `{valid:false, error:"..."}`（canonicalize）。

### 5.2 DISPLAY（三维显示数据）

```json
{
  "kind": "box",
  "size": [6, 11, 2],
  "wrapped": true,
  "periodic": true,
  "basis": null,
  "pieces": [
    { "type": 0, "label": "A", "orientation": 3, "anchor": [0,0,0],
      "cells": [[0,0,0],[1,0,0],"..."] }
  ],
  "cellCount": 132,
  "coveredCount": 132
}
```

- `kind:"box"`：`size=[Lx,Ly,Lz]`；`wrapped=true` 时所有 `cells` 都在 `[0,Lx)×[0,Ly)×[0,Lz)` 内（周期解按周期盒取模折叠，因此一个骨牌跨界时其 `cells` 可能分散在盒的两侧；前端按 piece 分组/同色显示）。`periodic=true` 表示这是周期盒（无限空间），`false` 表示有限盒。
- `kind:"lattice"`（仅在格点证书的轴周期盒过大时的回退显示，见 §5.4）：`basis` 为 3×3 行基；`wrapped=false`；`pieces` 为完整骨牌，`cells` 可超出胞腔；前端自动适配视图并画出以原点为顶点的平行六面体线框。
- `pieces` 的顺序即回放顺序（建议按 z/y/x 质心自下而上排序；wrapped 后以折叠后的格质心排序）。`cells` 升序排列。`type` 为 tiles 下标，`label` 为该类型 id。
- `cellCount`：box 时为盒总格数；lattice 时为 `det`。`coveredCount`：被覆盖的不同格数（box）或所有显示骨牌的格数（lattice，可能 > det）。
- 空/无解：`pieces: []`，`coveredCount: 0`。

### 5.3 CERTIFICATE（证书）

```json
{
  "kind": "box-periodic" | "finite-box" | "lattice-tiling" | "lattice-packing",
  "box": [X,Y,Z] | null,
  "period": [Lx,Ly,Lz] | null,
  "basis": [[a,b,c],[0,d,e],[0,0,f]] | null,
  "det": 11 | null,
  "symmetry": "translations",
  "periodic": true,
  "tiling": true,
  "cellsCounted": 11,
  "coveredCells": 11,
  "cellCount": 11,
  "pieces": [
    { "type": 0, "orientation": 3, "anchor": [0,0,0],
      "cells": [[0,0,0], "..."] }
  ]
}
```

- `finite-box`：`box=[X,Y,Z]`；每块 `cells` 全在盒内；覆盖全盒时 `tiling=true`；最大填充时 `tiling=false`。`coveredCells` = 不重复覆盖格数，`cellCount` = 盒体积。
- `box-periodic`：`period=[Lx,Ly,Lz]`；`pieces` 为**未折叠**的合法放置（每块是某个允许朝向的规范化骨牌加整数平移 `anchor`；坐标取任意整数，建议平移在 `[0,L)` 内），验证时对所有格按 `period` 取模。证书 `coveredCells` = 模坐标下不重复格数，`cellCount` = 周期盒体积，`tiling = (coveredCells == cellCount)`。`display` 是把这些放入折叠后的结果。
- `lattice-tiling`：`basis` 为 HNF（det = n，单骨牌、仅平移）；`pieces` 包含一块（通常 `orientation:0, anchor:[0,0,0], cells: normalized tile`）；证明 A 在 Z³/L 中双射。`coveredCells=cellCount=det=n`，`tiling=true`。
- `lattice-packing`：`basis` 为 HNF（det=D0，单骨牌、仅平移）；`pieces` 包含一块（normalized tile）；证明 A 在 Z³/L 中单射；`coveredCells=n`，`cellCount=D0`，`tiling=false`（除非 D0=n）。
- `orientation` 与 `anchor` 是辅助信息，验证器必须独立从 `cells` 验证形状等于某允许朝向 + 平移；不能只信 `orientation`。

### 5.4 格点证书的显示

对 HNF 基 `B=[[a,b,c],[0,d,e],[0,0,f]]`，计算最小轴对齐周期 `P=(p,q,r)`（`(p,0,0),(0,q,0),(0,0,r) ∈ L`）：`r=f`，`q=d·f/gcd(e,f)`，令 `g=gcd(c·d-b·e, d·f)`，`A0=d·f/g`，`α=A0·(d/gcd(d, A0·b))`，`p=a·α`。若 `p·q·r ≤ 1600`（`WRAP_LIMIT`）：
- 构造 P-周期模式：取 L 中所有模 P 不同的中心（数量 `p·q·r/det`），每个中心放一块骨牌，格坐标按 P 取模折叠；因此 `display = {kind:"box", size:[p,q,r], wrapped:true, periodic:true, pieces, cellCount:p*q*r, coveredCount: 件数·n}`（对 tiling 即 pqr）。证书仍保留原 `basis/det` 与单块。
- 引擎在枚举到多个同 det 的合法格点时，优先选择 `p·q·r` 最小的基。
若 `p·q·r > 1600`：`display = {kind:"lattice", size:null, wrapped:false, periodic:true, basis:B, pieces: 对 u,v,w∈{0,1} 的 8 个中心 u·b1+v·b2+w·b3 放置的完整骨牌, cellCount:det, coveredCount: 8n}`。前端必须兼容此回退。

### 5.5 PHASE / TRACE / RESULT 公共片段

```json
"phases": [
  { "id": "prepare", "label": "规范化与准备", "status": "done", "summary": "11 联 · 24 朝向 · 仅平移", "detail": "", "elapsedMs": 2, "metrics": {} }
],
"trace": [ { "t": 120, "phase": "lattice-tiling", "level": "info", "text": "测试 133 个指数 11 的格点基" } ],
"stats": { "elapsedMs": 2345, "threads": 8 }
```

标准 phase id 与中文 label（顺序按引擎执行顺序，skipped 也保留；完整集合如下）：
- `prepare` 规范化与准备
- `lattice-tiling` 格点平移密铺穷举
- `lattice-packing` 最优格点堆积穷举
- `heuristic` 启发式密铺与密度搜索
- `periodic-exact` 周期盒精确覆盖
- `finalize` 证书校验与汇总

有限空间 phase id：`prepare` 规范化与准备、`heuristic` 启发式填充、`exact` 精确搜索（完整密铺 / 最大填充分支定界）、`finalize` 证书校验与汇总。

`level`: `"info" | "good" | "warn"`。`t` 为从任务开始的毫秒数。

## 6. 无限空间结果（kind: "infinite"）

请求 `params` 见 §3。结果：

```json
{
  "kind": "infinite",
  "elapsedMs": 1840,
  "symmetry": "full",
  "strategy": "auto",
  "tiles": [ { "id":"A", "name":"...", "volume":11, "...": "TileStats" } ],
  "limits": { "timeMs": 15000, "periodBudget": 512, "heuristicBudget": 512, "latticeMaxDet": 66, "threads": 8 },
  "verdict": {
    "code": "tiles",
    "title": "可密铺 · 已构造证明",
    "tone": "success",
    "proven": true,
    "summary": "在 2×11×2 周期盒中找到 4 块完全密铺。",
    "details": ["构造证书可由验证器独立复核", "..."],
    "scope": "存在性由周期盒证书证明；未声明最小周期。"
  },
  "tiling": {
    "found": true,
    "method": "heuristic" | "periodic-exact" | "lattice-tiling" | null,
    "period": [2,11,2] | null,
    "copies": 4,
    "counts": [4],
    "certificate": { "CERTIFICATE": "kind=box-periodic 或 lattice-tiling" },
    "display": { "DISPLAY": "对应构造，回放用" }
  },
  "density": {
    "percent": 100.0,
    "coveredCells": 44,
    "periodCells": 44,
    "fraction": "44/44",
    "period": [2,11,2] | null,
    "lowerBoundPct": 100.0,
    "upperBoundPct": 100.0,
    "optimality": "proven-tiling" | "proven-lattice" | "best-found",
    "method": "lattice-packing" | "heuristic" | "exact" | "lattice-tiling",
    "counts": [4],
    "certificate": { "CERTIFICATE" },
    "display": { "DISPLAY" }
  },
  "latticeTiling": {
    "applicable": true, "found": false, "provenNoLatticeTiling": true,
    "tested": 133, "total": 133,
    "basis": null, "periodBox": null,
    "summary": "穷举全部 133 个指数为 11 的子格，均非基本域。"
  },
  "latticePacking": {
    "applicable": true, "found": true, "provenOptimal": true,
    "det": 12, "densityPct": 91.6667,
    "basis": [[2,0,0],[0,2,0],[0,0,3]], "searchMaxDet": 66, "tested": 2450,
    "periodBox": [2,2,3],
    "summary": "在指数 12 首次找到单射格点；指数 11 已全部排除，故格点平移堆积最优密度为 11/12=91.6667%。"
  },
  "proof": {
    "tiling": { "status": "certified" | "none" | "not-attempted" | "inconclusive", "method": "...", "scope": "..." },
    "periodicSearch": {
      "attempted": true, "completed": false, "timedOut": true,
      "maxVolume": 512, "boxesTested": 17, "boxesTotal": 96, "boxesCompleted": 12,
      "summary": "受时间预算限制，仅穷举部分周期盒；未完成部分不构成否定证明。"
    },
    "latticeTilingExhausted": true,
    "latticePackingOptimal": true,
    "densityIsGlobalOptimum": false,
    "densityScope": "最佳周期构造下界；除 100% 密铺外未证明全局密度上界。",
    "notes": ["..."]
  },
  "phases": [ "..." ],
  "trace": [ "..." ],
  "stats": { "elapsedMs": 1840, "threads": 8, "...": "..." },
  "warnings": []
}
```

### 6.1 verdict 枚举（无限）

| code | title（引擎给出，前端可直接显示） | tone | proven | 触发条件 |
|---|---|---|---|---|
| `tiles` | `可密铺 · 已构造证明` | success | true | 找到周期证书或格点密铺；含 `exact` 穷尽/启发式 100% |
| `lattice_impossible` | `无格点平移密铺 · 尚未找到密铺` | warning | false（整体） | 仅平移单骨牌，`latticeTiling.provenNoLatticeTiling=true`，且未找到其他密铺；细节注明周期搜索是否穷尽、最佳密度 |
| `no_periodic_tiling_found` | `周期盒穷举未发现完全密铺` | warning | false（全局） | 未找到密铺，且周期精确搜索在 ≤ `periodBudget` 的所有候选盒上**完整完成**；`proof.periodicSearch.completed=true`，`proven` 指该范围否定是严格的，但全局仍可能有更大周期密铺 |
| `no_tiling_found` | `未发现完全密铺（预算内未穷尽）` | neutral | false | 未找到密铺，周期搜索未完成/未尝试（heuristic 策略或超时） |

`verdict.proven=true` 仅当 `tiles`；对 `no_periodic_tiling_found` 与 `lattice_impossible`，`verdict.proven=false`，`summary/details/scope` 必须把已证明的范围说清楚。`latticeTiling.provenNoLatticeTiling=true` 本身是严格子结论。

### 6.2 判定与合并规则

- 若得到格点密铺（`lattice-tiling` 证书），`tiling.found=true, method="lattice-tiling"`；`density=100%, optimality="proven-tiling"`；显示使用格点证书 display。
- 启发式达到 100%：`tiling.found=true, method="heuristic"`；证书 kind `box-periodic`；`density=100%`。
- 周期精确搜索找到密铺：`method="periodic-exact"`；证书 kind `box-periodic`。
- 未找到密铺时，`tiling.found=false`，`tiling.certificate=null`；`density` 取所有可用构造（启发式最佳、格点最优堆积、若精确搜索有部分填充也可作为候选）中占比最高者。若占比相同，优先选择格点证书（可标注“格点堆积已证最优”）> 周期盒证书（格更多/更规整）。`density.optimality`：
  - `"proven-tiling"` 仅当 100% 密铺；
  - `"proven-lattice"` 当密度证书是 `lattice-packing`（格点平移堆积类内已证最优；不是所有堆积的全局证明）；
  - `"best-found"` 其他（启发式/周期盒精确构造下界）。
  `density.upperBoundPct = 100` 当密铺；否则 `null`。`proof.densityIsGlobalOptimum` 仅当密铺为 true，否则 false。
- 若 `density` 没有任何构造（如 exact 策略无时间跑启发式且无格点堆积），`display=null`、`certificate=null`、`percent=0`、`coveredCells=0`、`periodCells=null`；前端显示“无可用密度构造”。
- `periodic-exact` 对多骨牌且 `requireAllTypes=true`：完整覆盖且每种至少一块才算密铺。`boxesTotal` 为按规则应测试的候选盒总数（可以不预先全部生成，但结果/进度中的 `boxesPlanned/boxesTotal` 若给出必须真实；至少给出 `boxesTested` 与 `completed` 标志）。`completed=true` 要求：所有符合规则的候选盒都被完整测试（不存在因时间/内部上限而跳过的候选）。若实现为在启发式已经给出 100% 密铺后跳过，则 `periodic-exact` 状态为 skipped，`proof.periodicSearch.attempted=false, completed=false`。

## 7. 有限空间结果（kind: "finite"）

请求 `params` 见 §3。结果：

```json
{
  "kind": "finite",
  "elapsedMs": 960,
  "box": [5, 5, 5],
  "boxCells": 125,
  "symmetry": "full",
  "objective": "max-coverage",
  "strategy": "auto",
  "tiles": [ "TileStats", "..." ],
  "limits": { "timeMs": 15000, "threads": 8, "minCounts": [0], "maxCounts": [null], "requireAllTypes": false },
  "verdict": {
    "code": "optimal_packing",
    "title": "盒内最大填充 · 已证明最优",
    "tone": "success",
    "proven": true,
    "summary": "最大覆盖 121/125 格（96.8%），已穷尽搜索证明最优。",
    "details": ["..."],
    "scope": "在给定盒、对称群、数量约束与目标下穷尽搜索。"
  },
  "solution": {
    "found": true,
    "coversAll": false,
    "coveredCells": 121,
    "boxCells": 125,
    "densityPct": 96.8,
    "counts": [11],
    "certificate": { "CERTIFICATE": "kind=finite-box" },
    "display": { "DISPLAY": "kind=box, periodic=false, wrapped=true" }
  },
  "bestPacking": null,
  "proof": {
    "exhaustive": true,
    "optimal": true,
    "timedOut": false,
    "searchCompleted": true,
    "nodes": 18293, "leaves": 431, "pruned": 17862, "placements": 9420,
    "lowerBound": 121,
    "upperBound": 121,
    "elapsedInSearchMs": 870,
    "summary": "分支定界搜索完整结束；所有分支被穷尽或安全剪枝。",
    "necessaryCondition": null
  },
  "phases": [ "..." ],
  "trace": [ "..." ],
  "stats": { "elapsedMs": 960, "threads": 8, "...": "..." },
  "warnings": []
}
```

- `solution.found`：目标 `tiling` 时表示找到完全密铺；目标 `max-coverage` 时表示 `coveredCells > 0`。无任何放置时 `display.pieces=[]`。
- `solution.coversAll = (coveredCells === boxCells)`；`tiling` 目标找到密铺时 counts 满足约束。
- 若目标 `tiling` 未找到密铺，`solution` 仍返回启发式找到的最佳部分填充（`coversAll=false`），用于预览/回放；`counts` 为实际使用数。若精确证明不可密铺，`verdict` 为不可能，但仍展示最佳尝试。
- `proof.exhaustive`：精确搜索完整结束（未超时、所有分支处理完）；`proof.optimal` 仅当策略包含精确搜索且 `exhaustive=true`（对 tiling 目标：证否或证书；对 max-coverage：已证最优）。启发式策略两者均 false。
- `proof.upperBound`：若穷尽，等于最优覆盖格数（对于 `tiling` 目标且不可能时，为搜索上界/证明值，可置 `boxCells`，并靠 verdict 说明；对于 max-coverage 为证明的最优值）；未穷尽时为未探索分支的安全上界（如 已覆盖 + 剩余格）。若无法给出安全非平凡上界，允许为 `boxCells` 或从已探索分支计算的安全值，但不得小于 `lowerBound`。前端主要显示 `lowerBound/upperBound` 与是否已证。
- `bestPacking` 保留为 `null`（预留字段）。
- verdict 枚举：

| code | title | tone | proven | 条件 |
|---|---|---|---|---|
| `tiling_found` | `盒内完全密铺 · 已构造证明` | success | true | 目标 tiling，solution.coversAll |
| `tiling_impossible` | `盒内无法完全密铺 · 已穷举证明` | danger | true | 目标 tiling，未覆盖全盒且证明成立（`proof.exhaustive=true` 或 `necessaryCondition` 非空） |
| `no_tiling_found` | `未找到完全密铺（预算内未穷尽）` | warning | false | 目标 tiling，未覆盖全盒且没有严格证明（启发式或超时） |
| `optimal_packing` | `盒内最大填充 · 已证明最优` | success | true | 目标 max-coverage，`proof.exhaustive=true`（若 coversAll 可在 summary 注明 100% 密铺） |
| `best_packing_found` | `盒内高密度填充 · 预算内最佳` | neutral | false | 目标 max-coverage，未穷尽；若启发式策略无严格证明 |

- `proof.necessaryCondition`：若因体积不整除、库存不足、最少数量体积超过盒体积等直接判否，给出字符串原因，此时即使没有跑搜索也算严格证明；`exhaustive` 可置 true 或仅靠 necessaryCondition，`verdict.proven=true`。对 max-coverage 目标，必要条件不直接结束搜索（仍要优化），除非没有任何可行放置。

### 7.1 有限空间搜索细节

- 放置生成：对每类型 i 每个唯一允许朝向，`anchor = (ox,oy,oz)` 使朝向包围盒放入盒内（`0 ≤ ox ≤ X-bx` 等），`cells = oriented_normalized + anchor`。同一类型内按 `cells` 去重；不同类型即使 `cells` 相同也各自保留（数量约束不同）。排序确定性（type, orientation, anchor）。
- 约束：`used_i ≤ max_i`（若非 null）；叶/完全覆盖时 `used_i ≥ min_i`。搜索中若 `Σ_i volume_i·used_i + 剩余未覆盖格数` 之类必然违反最少数量，可安全剪枝：对每个 i 需要 `need_i = max(0, min_i - used_i)` 块，故至少还需覆盖体积 `needVol = Σ need_i·n_i`；若剩余未覆盖格数（或可覆盖格数）< needVol，剪枝。最大覆盖中“标记为空”会减少剩余可用格，此剪枝仍安全。反过来，最多可覆盖格数上界：`currentCovered + min(freeUncoveredCells, Σ_i max(0, max_i? - used_i : ∞) · n_i)`，若所有 max 都有限则取体积和，否则用 freeUncoveredCells。
- 精确目标 tiling：若盒体积不在允许体积半群中（考虑 min/max counts）可直接判否；否则 MRV 覆盖。选择未覆盖格中可行放置数最少者（可行=类型剩余额度>0、所有格未覆盖、放置被标记的 blocked? tiling 无 blocked）；若 0 则回溯。MRV 计数必须包含所有可用放置，并实时反映已用数量和覆盖集合。
- 精确目标 max-coverage：见 §3； incumbent 初始来自启发式（auto）或内部快速贪心（exact，但该贪心只提供 incumbent，不改变最优性证明）。若时间耗尽，返回当前最佳 + 未完成标志，不得谎称最优。为证明最优，所有顶层分支必须完成；共享 incumbent 的剪枝是安全的（只能使剪枝更强，且全局 best 单调不减；需在根分支结束后确认所有线程结束且无超时）。
- 启发式：多起点随机贪心 + 局部改进/rip-up；tiling 目标要尝试完全覆盖（可用带重启的受限回溯/贪心 MRV 覆盖）；max-coverage 用随机贪心 + 破坏重建。每个线程返回最优；进度节流。
- 结果展示回放顺序：按 z、y、x 质心排序（`cells` 的均值，升序）。

## 8. Node 服务与 HTTP API

- 目录：`server/server.mjs`（纯 Node 24 内置模块，不需 npm 安装），默认 `HOST=127.0.0.1`、`PORT=5273`（环境变量 `POLYCUBE_PORT` 可覆盖）。静态根 `web/dist`；若未构建 dist，返回明确提示页/503 并说明先运行构建脚本（不应静默 404）。
- 启动时检查引擎可执行文件存在（`engine/bin/polycube-engine`）；不存在则 `/api/health` 报告未就绪，任务接口返回 503 与中文提示。
- 数据持久化：仅内存保存最近 50 个任务与静态资源；不写数据库。引擎每个任务单独 `spawn`（参数 `run`），stdin 写入请求 JSON 后关闭，读取 stdout 按行解析事件；stderr 写入日志文件（`server.log` 或内存尾部）。任务结束/取消/超时后确保子进程已终止（SIGTERM，2s 后 SIGKILL）。
- 任务状态：`queued | running | done | error | cancelled | timeout`。
- 端点：
  - `GET /api/health` → `200 {ok, engine:{available, path, version?}, uptimeSec, activeJobs, port}`
  - `POST /api/canonicalize`，body `{cubes:[[x,y,z],...]}` → `200 {valid:true, canonical:TileStats}` 或 `400 {valid:false,error}`；内部可缓存（key=规范化 cubes 字符串）。直接调用引擎 `canonicalize`（同步等待，超时 3s）。
  - `POST /api/jobs`，body `{kind:"infinite"|"finite", params:{...}}` → `202 {jobId}`；校验 JSON、kind、params 基本形状；非法 → `400 {error, code:"INVALID_INPUT"}`；引擎不可用 → `503`；并发运行任务上限 4（超出的排队，FIFO）。请求可带 `clientRequestId` 仅用于调试回显。
  - `GET /api/jobs/:id` → `200 {id, kind, status, createdAt, startedAt, finishedAt, elapsedMs, params, phases, trace, progress, result, error?, timedOut?, cancelled?}`。`progress` 为最新 progress 状态：`{phase, message, stats, current, best, elapsedMs}` 或 null。`phases` 按出现顺序（同 id 更新）；`trace` 最多 300 条；`result` 仅 done 时存在。未知 id → 404 `{error:"JOB_NOT_FOUND"}`。
  - `POST /api/jobs/:id/cancel` → `200 {ok:true, status}`；不存在 404；已结束幂等返回当前状态。
  - `GET /api/jobs` → 最近任务概要列表（调试/测试用）。
  - 静态文件：`/`、`/index.html`、`/assets/*`、`/presets.json`（来自 `shared/presets.json`）以及 `web/dist` 下其他文件；未知非 `/api` 路径回退 `index.html`（SPA）。
  - 安全：仅绑定 127.0.0.1；不提供任意文件读取（路径穿越防护）；JSON body 上限 2MB。
- 健康检查和 CORS：同源无需 CORS；`Cache-Control: no-store` 用于 API 与 index.html；静态资源带 hash 可长缓存。
- 日志：服务 stdout 简单中文日志；`.runtime/server.log`。退出信号 SIGINT/SIGTERM 时清理运行中的引擎子进程并退出。
- `.command` 与 `scripts/server_ctl.sh`：
  - `server_ctl.sh start|stop|status|restart`：使用 `scripts/build_engine.sh` 按需构建引擎（若二进制缺失或源码更新）；检查已有 pid；后台启动 Node 服务（`nohup` 且与脚本脱离，日志 `.runtime/server.log`，PID 写入 `.runtime/server.pid`）；等待 `/api/health` 成功（≤15s）；失败打印日志尾部并清理；stop 仅终止 PID 文件对应的 `server/server.mjs` 进程（校验命令行），等待端口释放。
  - 桌面安装脚本 `scripts/install_desktop.sh` 生成 `~/Desktop/三维多连骨牌.command`，内容自包含项目绝对路径（此工作区路径含中文/空格，所有变量必须正确引号）；首次执行 `chmod +x`；行为：
    * 服务未运行：先确保前端/引擎构建产物存在（缺失则运行构建脚本），启动服务，打开浏览器 `http://127.0.0.1:5273`，打印状态，等待用户按键后退出（保留窗口信息）。
    * 服务已运行：停止服务，打印“已停止”，等待按键后退出。
    * 无论终端双击还是命令行执行都能工作；不依赖当前目录；不误杀非本服务进程；不产生重复进程。
  - 构建脚本：`scripts/build_all.sh` 构建引擎和前端（若 `web/node_modules` 缺失则用工作区内 npm cache 安装依赖，构建 `web/dist`）。交付时已包含构建产物，`.command` 正常无需重新构建。

## 9. 前端产品与视觉契约

### 9.1 设计方向（必须达到 polished）

- 气质：**暗夜精密实验室 / 计算几何工作台**。不是普通后台模板，也不是霓虹赛博朋克噪音。深墨蓝近黑底（`#070a10` 附近）、带微弱网格/星尘与动态光晕；半透明玻璃面板、细描边、克制的高亮；主色“青瓷/薄荷青”与暖琥珀用于“已证明/最优”强调，玫红/珊瑚用于不可能/错误。中文主字体使用系统 `PingFang SC`/`Hiragino Sans GB`，标题与数字结合 `Avenir Next`/`SF Pro Display`/`ui-monospace` 数字；精致字距与层级。
- 3D 视口是视觉主角：占据中部最大面积；立方体要有高级材质（略带粗糙度的金属/陶瓷感或半透明发光边缘，按骨牌类型配色，选中/预览高亮），软阴影/接触阴影、地面网格、坐标轴/罗盘指示、平滑轨道控制。不要用默认丑陋的灰色 Three.js 方块了事。
- 面板布局（桌面优先，目标 1440×900 与 1280×800 无溢出）：
  - 顶栏（约 64px）：品牌标志 + “多连骨牌研究台 / POLYCUBE ATELIER”；中间主导航（`全空间密铺`、`有限空间堆叠`、`组合密铺` 三个研究模式，外加 `建模工坊` 聚焦/展开编辑面板）；右侧内核状态（“内核就绪 · 8 线程”实时来自 /api/health）、快捷键说明按钮。
  - 左侧栏（约 316–332px，可折叠）：建模工坊。工具按钮（添加/删除/观察）、层高/光标坐标与键盘提示、当前骨牌统计卡（n、包围盒、面数、手性、freeId 可复制/缩略）、操作按钮（撤销、重做、清空、绕轴旋转/镜像、保存当前到骨牌库、新建）、骨牌库/预设（分组：基础、经典、10 联、11 联、我的骨牌；每个预设/库条目可点击加载、加入组合）。
  - 中央：3D 视口 + 叠加 HUD（左上：当前对象与模式/状态徽标“编辑中 / 求解中 / 构造证书 / 回放中”；右上：视角复位、等轴测/透视、网格/层显示、自动旋转等小按钮；左下：操作提示/坐标；右下：颜色图例或周期/盒信息）。视口底部在回放时滑出“导演台”控制条（播放/暂停、上一步/下一步、进度滑杆、速度 0.25×/0.5×/1×/2×/4×、循环、当前骨牌信息），不遮挡主要 3D 内容；右上可有“退出回放”。回放时可用鼠标继续旋转/缩放视角。
  - 右侧栏（约 400–430px，可滚动）：研究面板。顶部三段式切换：`全空间` / `有限空间` / `组合`（对应顶部主导航；两个入口状态同步）。内部结构：配置卡（骨牌选择/牌组摘要、对称群三选一、策略、预算滑杆等）→ 主行动按钮“开始推理”（运行中显示“停止/取消”与计时、阶段进度）→ 结论卡（大徽标 + 巨型占比数字/环或条 + 摘要 + 证明范围）→ 指标/证书卡（周期胞、件数、方法、格点/周期搜索统计、格点最优密度等）→ 推理轨迹（阶段列表带耗时/状态与可展开详情、轨迹日志）→ 操作按钮（回放构造、在有限空间研究/加入组合等）。
  - 空状态/未运行时：右侧保持配置 + 说明；中央显示编辑模型或当前结果。运行时中央实时显示当前探索/最佳构造（来自 progress.current/best），HUD 显示阶段与最佳占比；右侧显示密度曲线（SVG 折线/面积图，由轮询到的 progress 样本累计；新任务清空旧样本）与阶段进度。
- 交互与状态：
  - 编辑改变当前骨牌 → 标记已有结果“已过期/基于旧骨牌”，但不强制清空；重新运行后替换。切到其他预设/骨牌时 3D 回到编辑视图（若正在回放则退出回放）。删除/添加/旋转等操作必须保持骨牌面连通；若某编辑会断开连通性，则拒绝并 toast 提示（清空除外）。所有编辑可撤销/重做（建议历史栈 ≥100）。
  - 3D 编辑交互细节：
    * 添加模式：悬停某个已有立方体的面时出现半透明幽灵方块（吸附在相邻格）；点击左键添加；不可添加时（例如超出最大 64 或超范围）不显示/提示。
    * 删除模式：悬停已有立方体高亮；点击删除；若删除导致不连通或只剩 0 个，拒绝并提示。
    * 右键/Alt+点击可取反操作（添加模式下删除，删除模式下添加）可选。
    * 键盘精确搭建：`W/A/S/D` 或方向键在 X-Y 平面移动“键盘光标”，`Q/E` 或 `PageUp/PageDown` 改变当前 Z 层；空格/Enter 在该坐标添加立方体（若与现有骨牌面相邻或为首块；不相邻则拒绝并提示）；`Backspace/Delete` 删除光标处（保持连通）；`[` / `]` 或按钮切换层；`Tab` 切换添加/删除；`Shift+方向键` 呢？避免与轨道冲突；`Esc` 退出键盘光标/回放；`Cmd/Ctrl+Z` 撤销，`Shift+Cmd/Ctrl+Z` 重做；`R` 视角复位；`F` 聚焦。3D 中渲染键盘光标（线框发光方块 + 轴向十字/层投影），HUD 显示坐标 `(x,y,z)` 与层。键盘光标初始化在现有骨牌相邻的空位（或原点）。焦点在输入框/滑杆时不触发画布快捷键。
    * 左侧工具栏有层选择器/当前光标坐标显示；有“键盘搭建：开启/关闭”的提示；操作说明可在帮助浮层查看。
    * 整块变换：绕 X/Y/Z 轴旋转 90°（按钮/快捷键可选）、镜像（关于 X/Y/Z 平面或整体镜像）、规范化居中。整块变换不需要保持坐标，但保持连通。
  - 预设库：从 `/presets.json` 加载；显示名称、n 徽标、迷你等距图标（可用 CSS/SVG 立方体示意或小 canvas/three 预览；至少精致的等距块图标）；点击加载到编辑器；有“加入组合”按钮；用户可保存当前骨牌到“我的骨牌”（localStorage 持久化，名称可编辑/可删除）。导出/导入：JSON 文件或复制/粘贴签名（格式 `x,y,z;x,y,z;...` 或 JSON）；至少提供“复制签名”和“导入”弹窗。
  - 组合牌组：一个共享 roster（最多 4 种）。初始为空/或当前骨牌不自动加入。用户从预设库/我的骨牌点击“加入组合”，或点击当前骨牌旁的“加入组合”。在“组合”面板中显示牌组卡片（颜色、名称、n、移除/替换为当前骨牌），必须至少 2 种才能运行组合研究；少于 2 时给出引导（可一键加入一个推荐搭配）。同时“有限空间”面板也显示“参与堆叠的骨牌”列表（默认只含当前骨牌；可从组合牌组或库添加；当前骨牌变化时：若列表只有当前骨牌则跟随更新，否则保持列表并允许移除/添加）。更简单统一：维护 `tileset` 组合牌组；“有限空间”默认使用“仅当前骨牌”除非用户点“使用组合牌组”（把 roster 复制进有限空间选择）或手动添加。为了减少状态复杂度，前端可实现：
       * `roster: Tile[]` 共享组合牌组（上限 4）。
       * 全空间面板固定使用当前编辑骨牌（单骨牌）。若当前骨牌已在 roster 中且 roster 长度>1，显示提示“组合研究请前往组合面板”。
       * 组合面板使用 `roster`（2–4 种）；提供“把当前骨牌加入/替换到牌组”按钮。
       * 有限空间面板使用 `finiteTiles`：默认 `[当前骨牌]`；提供一个“牌组选择”区域显示参与骨牌（初始当前骨牌），可从 combo roster 一键导入或添加当前/库中骨牌（最多 4），可移除（至少 1）。当用户只编辑未添加时，跟随当前骨牌；一旦手动增删，则固定集合；移除到只剩 1 个且等于当前骨牌时可恢复跟随。为了清晰，有限空间默认始终显示当前骨牌作为第一项；用户点“加入组合牌组”可将 roster 全部带入作为一个开关“使用组合牌组”。Hmm。让 ui-core + ui-research 自行定得直观即可，但必须满足：单骨牌、组合均可在有限空间研究；组合密铺面板必须用 2–4 种不同骨牌；组合类型数量与顺序与请求一致。
  - 配置默认值：
    * 全空间：对称群 `旋转 + 镜像 (full)`；策略 `自动（推荐）`；时间 `15s`（选项 5/15/30/60s 或滑杆 2–60s）；周期预算 512 格（滑杆/选项 128/256/512/1024）；启发式预算 512 格。可折叠“高级设置”调整周期预算、启发式预算、线程/随机种子（非必需但可提供）。按钮“开始全空间推理”。
    * 有限空间：盒尺寸 X/Y/Z 数字输入（默认 5/5/5，范围 1–12 或 16，前端软上限 12 并显示总格数；若总格 >512 提示精确搜索可能耗时/改用启发式）；对称群 `full`；目标 `最大填充` 或 `完全密铺` 切换；策略 `自动`；时间 15s；组合牌组/素材；每种最少/最多数量可选（非必需 UI，但支持“每种至少一块”开关和数量上限输入）。按钮“开始盒内搜索”。
    * 组合：roster 2–4；对称群 `full`；要求全部使用默认开；策略 `自动`；时间 15s；周期/启发式预算同全空间；按钮“开始组合研究”。可附加入门推荐组合：`P 五连方柱 + U 五连方柱` 或 `单立方 + 双联骨牌` 等（添加“推荐牌组”按钮）。
  - 结果状态处理：
    * 运行中：轮询间隔 180–250ms；`GET /api/jobs/:id`；完成后停止轮询；取消按钮调用 cancel；组件卸载/切换任务时清理定时器；旧任务响应丢弃（用 job id 校验）。运行中允许新任务？应取消/停止旧任务或禁用开始按钮（单活动任务即可，按面板/全局单任务；切换模式不取消正在运行的任务？为简化，全局一个 activeJob；切换面板继续轮询并展示对应视口？最佳：同一时间仅一个运行任务；开始新任务前若已有运行任务则禁用或取消。切到其他研究面板时运行中的任务仍继续并在完成后保留其结果状态在各面板；视口优先显示当前面板结果或正在运行任务。这要求状态管理全局。可接受更简单：切换主模式时若任务正在运行，不取消但仍在后台完成；每个模式独立的结果槽/任务状态。前端 agent 设计合理即可，但需确保 E2E 稳定。）
    * 完成：结果视口切到构造（tiling.display 或 density.display，优先 tiling），若为空则显示当前骨牌/空盒；结论 tone 决定徽标色；密度曲线定格；证书卡可展开/收起；显示 `trace` 与 phases；回放按钮仅在有 `display.pieces.length>0` 时可用。
    * 结果/编辑视图切换：视口 HUD 提供“查看结果 / 返回建模”切换（结果存在时）；编辑动作自动回到编辑视图并标记结果过期；运行/完成自动切到结果或 LIVE 视图。回放按钮进入回放模式；回放中修改配置不应破坏当前回放（开始新任务时退出回放）。
  - 回放实现要求：
    * 状态：`step`（已放置骨牌数 0..N）、`playing`、`speed`（0.25/0.5/1/2/4）、`loop`。每个骨牌的进场间隔基准如 650ms（1× 时；0.25× 约 2.6s 一块，便于慢放观察），单块动画（缩放/透明度/边缘高亮）约 450ms 基准并随速度缩放。回放显示前 `step` 块骨牌；当前刚加入的骨牌以高亮描边/发光，前面骨牌正常显示；用平滑补间或 CSS/Three 动画。逐步按钮：单步前进/后退（暂停中可用；后退直接重绘前一步）；滑杆可拖动到任意步；循环在最后一块后停留约 0.8s（按速度缩放）再从 0 开始；播放到末尾无循环则停在末尾并显示重播按钮（或切回播放图标）。
    * 回放 HUD/导演台：显示 `第 k / N 块`、当前骨牌类型名/颜色、覆盖率（已放置格数/总格数，注意 wrapped 骨牌可能跨边界但格数计入）、速度 0.25× 等；进度条用 N 段或滑杆。键盘：空格播放/暂停，←/→ 单步，Esc 退出回放（仅当焦点不在输入框；全局 keydown 处理）。
    * 3D 场景回放：保留周期盒/有限盒线框、网格；隐藏编辑光标/幽灵；当前骨牌最亮，其他可稍暗；相机可自动缓慢环绕（可选开关）且用户仍可拖拽。回放结束展示完整构造（或循环）。生命周期：退出回放恢复到结果/编辑视图的静态构造。
  - 其他 UI 品质：加载/错误/空状态都有精心设计的提示；错误 toast 或面板内错误卡；按钮 hover/active/focus 可见；键盘可达性基本（tab 顺序、aria-label）；避免布局漂移/横向滚动；字体清晰、数字用 tabular-nums；小屏（<1100）可折叠左栏/右栏或垂直堆叠但以 1280×800 为最低验收。中文文案统一、专业、不啰嗦。不要出现 "lorem ipsum"、占位图或未实现按钮。
  - 技术：前端使用 React 18/19 + TypeScript + Vite + three.js（直接使用 three，不引入重型 R3F 除非需要）+ lucide-react 图标。CSS 手写设计令牌与组件样式；不要依赖运行时外网资源（字体/图片均本地或系统）。组件拆分合理：`src/App.tsx`, `src/state/...`, `src/api.ts`, `src/components/...`, `src/three/Scene.ts`。Three 场景必须正确 dispose/resize，避免卸载后 WebGL 上下文泄漏；渲染循环用 requestAnimationFrame；装饰性网格/粒子克制，优先保证稳定 30–60fps。SVG 图标/迷你骨牌缩略图可用纯 TS 生成。
  - 必须暴露稳定 `data-testid`（或语义 role/label）供 E2E：
    `mode-infinite`, `mode-finite`, `mode-combo`, `run-button`, `cancel-button`, `verdict-badge`, `density-value`, `replay-button`, `replay-play`, `replay-prev`, `replay-next`, `replay-speed-0.25`, `replay-speed-1`, `replay-scrubber`, `replay-exit`, `replay-step-label`, `preset-list`, `preset-<id>`, `tile-stats-n`, `tile-chip-<id>`（库/组合中的项目，若重复加后缀）, `add-to-roster`, `editor-undo`, `editor-redo`, `editor-clear`, `view-result`, `view-edit`, `finite-box-x/y/z`, `combo-roster`, `combo-add-current`, `run-progress`, `phase-list`, `trace-list`, `cert-card`, `health-status`, `toast`。
    3D 画布：`data-testid="viewport-canvas"`。E2E 可点击画布中心来添加/删除（编辑初始只有单立方时点击面应有响应）；至少确保加载预设→切换模式→运行→查看结果→回放 的核心流程有可靠 selector。测试可通过 UI 按钮完成 10/11 联选择与求解。
  - 视口需要支持 WebGL 不可用时的降级提示（体面错误），但目标环境 Chromium 支持 WebGL（SwiftShader 也可）。Three.js 渲染器设置 `antialias:true, alpha:true`，`preserveDrawingBuffer` 无需；色彩空间 SRGB；toneMapping ACESFilmic；PBR 材质 + 环境光/方向光/自发光描边；地面用大网格 + 渐隐。立方体几何可用圆角盒（RoundedBoxGeometry from three/examples/jsm/geometries/RoundedBoxGeometry.js）并有细边线；实例化非必需（数量 ≤ ~1500，用 Groups/Mesh 即可，但注意 1331 个方块性能；可用 InstancedMesh 或 merge，回放按 step 控制可见性；每个 piece 一个 Group 更易动画，方块数多时 1331*mesh 可能慢，建议 InstancedMesh per piece 或合并 piece 内 N 个 cube 成 group 少量 mesh；回放需要淡入每组。每块骨牌一个 Group 内放置 N 个小 mesh，最多 1331 个 mesh 在 SwiftShader 下可能卡；应使用按类型/材质合并几何或 InstancedMesh 按 piece 管理矩阵）。前端 worker 自行优化，E2E 时应流畅。
  - 顶部主导航的“建模工坊”入口：可打开/收起帮助或让左栏聚焦并切回编辑视图；不是必须的第四研究面板。建议顶部导航只有三个研究模式 + 左侧工坊始终可见；另加“回到编辑”按钮。需在 README 与 UI 提示中清晰。

### 9.2 初始数据与示例

- `/presets.json` 从 `shared/presets.json` 读取；至少 15 个预设，其中 10 联 ≥3、11 联 ≥2（当前含 `p-prism10`, `u-prism10`, `zigzag10`, `notched11`, `longarm11`）。
- 首次打开：编辑器加载 `zigzag10`（回折阶梯，10 联）或 `notched11`；为突出研究感建议默认加载 `notched11`（11 联）并可在库中一键切换 10 联；E2E 用例可显式选择预设，不依赖默认。默认 3D 视角好看地对准模型；左栏统计显示 11 联。

## 10. 协作边界与文件所有权

| 区域 | 负责人 | 允许修改路径 |
|---|---|---|
| 契约、预设、最终验收 | lead | `docs/SPEC.md`, `shared/**`, 根目录文档 |
| C++ 内核 | engine-dev | `engine/**`, `scripts/build_engine.sh` |
| Node 服务/启停/桌面 | backend-dev | `server/**`, `scripts/server_ctl.sh`, `scripts/install_desktop.sh`, `scripts/polycube.command.tpl`, `scripts/build_all.sh` |
| 前端骨架/3D 编辑 | ui-core | `web/package.json`, `web/package-lock.json`, `web/vite.config.ts`, `web/tsconfig*.json`, `web/index.html`, `web/src/main.tsx`, `web/src/App.tsx`（骨架）, `web/src/styles/**`, `web/src/api/**`, `web/src/state/**`, `web/src/three/**`, `web/src/components/editor/**`, `web/src/components/shell/**`, `web/src/lib/**`, `web/src/types.ts`（公共类型） |
| 研究面板/回放 | ui-research | `web/src/components/research/**`, `web/src/components/replay/**`, `web/src/styles/research.css`（集中追加，避免改 ui-core 的全局文件；如需改共享小范围文件先与 lead 协调/发消息） |
| 独立验证与基准 | verifier | `scripts/verify_certificates.mjs`, `scripts/reference_verify.py`（或 .mjs）, `scripts/benchmark.mjs`, `scripts/fixtures/**`, `docs/BENCHMARKS.md`, `docs/VERIFICATION.md`（由 lead 合并最终文档） |
| E2E/QA | qa-e2e | `scripts/e2e.mjs`, `scripts/qa/**`, `docs/QA.md`；只报缺陷给对应 owner/lead，不直接改业务源码（除非 lead 指派修复） |

- 协作规范：各 owner 按契约实现；接口字段变更必须先告知 lead 并更新 SPEC；同一文件不做并行写入；前端 ui-research 依赖 ui-core 的脚手架完成（可先建立公共类型与 API 接口文档，由 lead 协调开始时间）。交付前 lead 统一集成、跑测试与最终验收。

## 11. 构建、运行与桌面开关（验收命令）

- 工作目录：`$HOME/Documents/deepseek harness/三维多连骨牌`（路径含空格/中文，所有脚本必须加引号）。
- 引擎构建：`bash scripts/build_engine.sh` → `engine/bin/polycube-engine`。
- 前端构建：`cd web && npm run build` → `web/dist`（依赖安装可用 `npm_config_cache="$PROJECT/.npm-cache" npm install`）。`scripts/build_all.sh` 负责两者。
- 服务：`bash scripts/server_ctl.sh start|stop|status`，URL `http://127.0.0.1:5273`；日志 `.runtime/server.log`，PID `.runtime/server.pid`。
- 一键验收：`bash scripts/verify.sh`（由 lead/集成后补充，至少包含：引擎单测、独立证书验证、前端构建、E2E 核心流程或如浏览器缺失给出明确 fails）。
- 桌面开关：`~/Desktop/三维多连骨牌.command`（由 `scripts/install_desktop.sh` 安装并 chmod +x）。验收时实际执行两次：第一次后 `/api/health` 正常、浏览器 URL 可访问、进程存在；第二次后服务停止、端口释放、无残留引擎子进程；第三次可再启动。

## 12. 关键正确性 / 验收测试清单（最低）

1. **规范化**：单立方、双联、三维十字、手性样例（如长臂十字是否为手性由双方独立计算核对；可以构造一个明确的 3D 手性形状：如 2×2×2 去角? 不对称；或在一层 2×2 方片上加一个沿 +x/+y/+z 的螺旋臂；至少验证前端与引擎对同一批预设的 freeId/oneSidedId/chiral/orientationCounts 完全一致）。
2. **格点平移密铺穷举**：单立方、双联、四联长条（仅平移）应找到格点密铺；HNF 指数 n 的枚举数目 = Σ_{a·d·f=n} d·f²（n=2→7，n=3→13，n=4→35，n=11→133）。
3. **格点最优堆积**：单立方 n=1 密度 100%（det=1）；长条/双联 det=n；构造一个无格点密铺但有格点堆积的样例并核对首次 det 与密度；独立验证器检查证书。
4. **周期盒精确覆盖**：已知可密铺（2×2×2 立方、P/P? 等）应找到证书；对盒内体积不整除等直接不可能；与独立小规模穷举对照。
5. **有限空间**：
   - 盒 2×2×2 + 单立方，可完全密铺（8 块）；
   - 盒 3×3×3 + 双联，体积 27 不可整除 → 严格不可能或最大填充 26（若 UI 目标是 tiling；max-coverage 最优 26/27，已证）；用独立暴力验证；
   - 盒 2×2×2 + L 三联 (3)：最大填充 6/8（两块）已证；
   - 盒 3×3×2 + T 四联：体积 18 不整除 4 → tiling 不可能；max-coverage 最优 16? 独立验证。
   - 多骨牌组合：盒 3×3×2 + 单立方 + 双联 + L三联 等，minCounts/requireAllTypes 生效。
6. **无限空间密度**：
   - 三维十字、缺角立方、10/11 联预设均能跑出结论/构造；100% 证书可被独立验证；非 100% 时占比与构造严格一致，且界面标签不夸大为不可密铺/全局最优。
   - 至少一个不在 ≤512 周期盒内密铺但格点/更大周期可密铺？由测试数据探索；至少验证 `lattice_impossible` 与 `no_periodic_tiling_found`、`no_tiling_found` 的触发条件。
7. **10/11 联性能**：11 联 `notched11`/`longarm11` 至少能完成规范化 + 格点穷举（毫秒级）+ 启发式/周期搜索并在默认/加长预算内返回可回放构造；在 `docs/BENCHMARKS.md` 记录真实数字（多组预算/形状/策略、耗时、节点、密度）。
8. **推理可视化与回放**：E2E 验证运行中能看到 `run-progress`/阶段/轨迹（10/11 用例或增大预算；小模型可能极快，测试应使用能触发进度或使用“放慢/长任务”用例；必须实际出现至少一次 progress.current/best 更新；如引擎过快，可对 11 联设置 15s heuristic 预算以产生足够进度事件，但结果仍需在合理时间被 E2E 等待；或前端在完成后显示阶段/轨迹同样算可视化。E2E 验证回放按钮、播放/暂停、0.25×、单步、拖动、退出、当前骨牌标签与进度变化）。
9. **桌面开关**：实际执行 3 次（启→停→启），健康检查、PID、浏览器访问、停止后端口释放。
10. **视觉**：真实 Chromium 截图检查 1440×900 与 1280×800 主界面/运行/结果/回放；控制台无错误、无未捕获 Promise；界面无溢出截断；WebGL 正常渲染（截图可见 3D 模型，不只是黑屏）。

## 13. 交付物清单

- 可执行：`engine/bin/polycube-engine`、`web/dist/` 构建产物。
- 服务与开关：`server/server.mjs`、`scripts/server_ctl.sh`、`scripts/install_desktop.sh`、`~/Desktop/三维多连骨牌.command`。
- 文档：`README.md`（用户入口）、`docs/SPEC.md`、`docs/ALGORITHMS.md`、`docs/BENCHMARKS.md`、`docs/VERIFICATION.md`、`docs/QA.md`。
- 测试/验证：引擎自测、`scripts/verify_certificates.mjs`、`scripts/benchmark.mjs`、`scripts/e2e.mjs`、`scripts/verify.sh`。
- 截图/证据：`docs/qa-screenshots/*.png`（真实浏览器截图，关键页面）。
- 用户桌面：`~/Desktop/三维多连骨牌.command`。
