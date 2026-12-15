# 基准测试结果 · 三维多连骨牌研究台

> 本文件由 `scripts/benchmark.mjs` 自动生成（数据文件：`scripts/fixtures/benchmark_results.json`）。
> 生成时间：2026-12-15T10:52:39.162Z；profile：`standard`；运行命令：`node scripts/benchmark.mjs（主基准：66 组；总 wall 310.4 s）+ node scripts/benchmark.mjs --profile standard --only inf-notched11-full-heuristic-5000,inf-longarm11-full-heuristic-5000,inf-zigzag10-full-heuristic-3000 （6 组启发式线程增补；总 wall 22.3 s）——合并同一引擎 sha256 下渲染`。

## 1. 环境与引擎

| 项目 | 值 |
|---|---|
| 日期（UTC） | 2026-12-15T10:52:39.162Z |
| 主机 / 平台 | macbook-pro.local · darwin 27.2.0 arm64 |
| CPU / 核心数 | Apple M5 / 10 |
| 内存 | 16 GB |
| Node | v24.15.0 |
| 引擎 | `engine/bin/polycube-engine` · 846064 bytes · mtime 2026-12-15T10:43:31.824Z |
| 引擎 sha256 | `3f8c3110f2239eac422b82c17dbe8f66f434974bb53af73e5da7a1857aba7b0b` |
| 用例数 / 总 wall 时间 | 70 组 / 332.7 s |

## 2. 规范化（canonicalize，全部预设）

| 预设 | n | 旋转朝向 | 全朝向 | 手性 | freeId（截断） | wall ms |
|---|---|---|---|---|---|---|
| 单立方 (single) | 1 | 1 | 1 | 否 | `0,0,0…` | 6 |
| 双联骨牌 (domino) | 2 | 3 | 3 | 否 | `0,0,0;0,0,1…` | 3 |
| 四联长条 (bar4) | 4 | 3 | 3 | 否 | `0,0,0;0,0,1;0,0,2;0,0,3…` | 4 |
| L 三联 (l-tromino) | 3 | 12 | 12 | 否 | `0,0,0;0,0,1;0,1,0…` | 4 |
| 方片四联 (square4) | 4 | 3 | 3 | 否 | `0,0,0;0,0,1;0,1,0;0,1,1…` | 4 |
| T 四联 (t-tetromino) | 4 | 12 | 12 | 否 | `0,0,0;0,0,1;0,0,2;0,1,1…` | 11 |
| 三维十字 (cross7) | 7 | 1 | 1 | 否 | `0,1,1;1,0,1;1,1,0;1,1,1;1,1,…` | 6 |
| 缺角立方 (corner7) | 7 | 8 | 8 | 否 | `0,0,0;0,0,1;0,1,0;0,1,1;1,0,…` | 18 |
| 手性折翼 (chiral7) | 7 | 24 | 48 | 是 | `0,0,0;0,0,1;0,0,2;0,0,3;0,1,…` | 14 |
| 2×2×2 立方 (cube8) | 8 | 1 | 1 | 否 | `0,0,0;0,0,1;0,1,0;0,1,1;1,0,…` | 16 |
| P 五连方柱 (p-prism10) | 10 | 24 | 24 | 否 | `0,0,0;0,0,1;0,0,2;0,1,0;0,1,…` | 17 |
| U 五连方柱 (u-prism10) | 10 | 12 | 12 | 否 | `0,0,0;0,0,1;0,0,2;0,1,0;0,1,…` | 8 |
| 回折阶梯 (zigzag10) | 10 | 24 | 48 | 否 | `0,0,0;0,0,1;0,0,2;0,0,3;0,1,…` | 6 |
| 缺角 2×2×3 (notched11) | 11 | 24 | 24 | 否 | `0,0,0;0,0,1;0,0,2;0,1,0;0,1,…` | 23 |
| 长臂十字 (longarm11) | 11 | 24 | 24 | 否 | `0,0,2;0,1,2;0,2,0;0,2,1;0,2,…` | 11 |
| 3×2×2 塔块 (tower12) | 12 | 3 | 3 | 否 | `0,0,0;0,0,1;0,0,2;0,1,0;0,1,…` | 4 |

## 3. 无限空间 · 10/11 联主表（真实引擎输出）

说明：`translations` / `full` 为对称群；`auto` / `exact` / `heuristic` 为策略；`证?` 表示 `verdict.proven`；`密度` 括注为证书算术与 `optimality`；`格点密铺` 仅 `单骨牌+translations` 时适用（`无 (133/133, 已证否)` 表示穷举全部 HNF 后证否）；`格点堆积` 为最小行列式 det 与密度（✓最优 = `provenOptimal`）。

| 用例 | 对称群 | 策略 | 预算 ms | 线程 | 判定 | 证? | 密度 | 密铺方法/周期 | 格点密铺 | 格点堆积 | 引擎 ms | wall ms | 关键统计 | 进度事件 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| inf-p-prism10-translations-auto-5000 | translations | auto | 5000 | 8 | tiles ✓ | 是 | 100.00% (10/10) proven-tiling · lattice-tiling | lattice-tiling | ✅ 有 (det=n) | det=10 (100.00%) ✓最优 | 0 | 5 | nodes=0 restarts=0 iter=0 latticeT=217 latticeP=217 boxes=0/0 | 2 |
| inf-p-prism10-translations-auto-15000 | translations | auto | 15000 | 8 | tiles ✓ | 是 | 100.00% (10/10) proven-tiling · lattice-tiling | lattice-tiling | ✅ 有 (det=n) | det=10 (100.00%) ✓最优 | 0 | 4 | nodes=0 restarts=0 iter=0 latticeT=217 latticeP=217 boxes=0/0 | 2 |
| inf-p-prism10-full-auto-5000 | full | auto | 5000 | 8 | tiles ✓ | 是 | 100.00% (50/50) proven-tiling · box-periodic | heuristic 2×5×5 | — | — | 41 | 46 | nodes=0 restarts=0 iter=0 latticeT=0 latticeP=0 boxes=0/0 | 1 |
| inf-p-prism10-full-auto-15000 | full | auto | 15000 | 8 | tiles ✓ | 是 | 100.00% (40/40) proven-tiling · box-periodic | heuristic 2×4×5 | — | — | 9 | 13 | nodes=0 restarts=0 iter=0 latticeT=0 latticeP=0 boxes=0/0 | 1 |
| inf-u-prism10-translations-auto-5000 | translations | auto | 5000 | 8 | lattice_impossible | 否 | 83.33% (10/12) proven-lattice · lattice-packing | — | 无 (217/217, 已证否) | det=12 (83.33%) ✓最优 | 2889 | 2893 | nodes=13262 bt=10100 pruned=12118 pl=327160 restarts=41281 iter=18884788 latticeT=217 latticeP=805 boxes=3162/3162 | 7 |
| inf-u-prism10-translations-auto-15000 | translations | auto | 15000 | 8 | lattice_impossible | 否 | 83.33% (10/12) proven-lattice · lattice-packing | — | 无 (217/217, 已证否) | det=12 (83.33%) ✓最优 | 8464 | 8469 | nodes=13262 bt=10100 pruned=12118 pl=327160 restarts=123229 iter=56431804 latticeT=217 latticeP=805 boxes=3162/3162 | 7 |
| inf-u-prism10-full-auto-5000 | full | auto | 5000 | 8 | tiles ✓ | 是 | 100.00% (300/300) proven-tiling · box-periodic | heuristic 5×6×10 | — | — | 187 | 192 | nodes=0 restarts=2247 iter=1013206 latticeT=0 latticeP=0 boxes=0/0 | 3 |
| inf-u-prism10-full-auto-15000 | full | auto | 15000 | 8 | tiles ✓ | 是 | 100.00% (400/400) proven-tiling · box-periodic | heuristic 5×8×10 | — | — | 183 | 188 | nodes=0 restarts=2098 iter=946426 latticeT=0 latticeP=0 boxes=0/0 | 3 |
| inf-zigzag10-translations-auto-5000 | translations | auto | 5000 | 8 | lattice_impossible | 否 | 83.33% (10/12) proven-lattice · lattice-packing | — | 无 (217/217, 已证否) | det=12 (83.33%) ✓最优 | 2880 | 2885 | nodes=19430 bt=16268 pruned=10992 pl=184740 restarts=32173 iter=14595399 latticeT=217 latticeP=805 boxes=3162/3162 | 6 |
| inf-zigzag10-translations-auto-15000 | translations | auto | 15000 | 8 | lattice_impossible | 否 | 83.33% (10/12) proven-lattice · lattice-packing | — | 无 (217/217, 已证否) | det=12 (83.33%) ✓最优 | 8383 | 8386 | nodes=19430 bt=16268 pruned=10992 pl=184740 restarts=104677 iter=47532629 latticeT=217 latticeP=805 boxes=3162/3162 | 7 |
| inf-zigzag10-full-auto-5000 | full | auto | 5000 | 8 | tiles ✓ | 是 | 100.00% (100/100) proven-tiling · box-periodic | heuristic 4×5×5 | — | — | 1095 | 1099 | nodes=0 restarts=326 iter=148855 latticeT=0 latticeP=0 boxes=0/0 | 3 |
| inf-zigzag10-full-auto-15000 | full | auto | 15000 | 8 | tiles ✓ | 是 | 100.00% (100/100) proven-tiling · box-periodic | heuristic 4×5×5 | — | — | 294 | 297 | nodes=0 restarts=82 iter=35593 latticeT=0 latticeP=0 boxes=0/0 | 2 |
| inf-notched11-translations-auto-5000 | translations | auto | 5000 | 8 | tiles ✓ | 是 | 100.00% (11/11) proven-tiling · lattice-tiling | lattice-tiling | ✅ 有 (det=n) | det=11 (100.00%) ✓最优 | 4 | 9 | nodes=0 restarts=0 iter=0 latticeT=133 latticeP=133 boxes=0/0 | 2 |
| inf-notched11-translations-auto-15000 | translations | auto | 15000 | 8 | tiles ✓ | 是 | 100.00% (11/11) proven-tiling · lattice-tiling | lattice-tiling | ✅ 有 (det=n) | det=11 (100.00%) ✓最优 | 4 | 10 | nodes=0 restarts=0 iter=0 latticeT=133 latticeP=133 boxes=0/0 | 2 |
| inf-notched11-full-auto-5000 | full | auto | 5000 | 8 | tiles ✓ | 是 | 100.00% (176/176) proven-tiling · box-periodic | periodic-exact 4×4×11 | — | — | 2915 | 2919 | nodes=122946 bt=122837 pruned=97455 pl=20504 restarts=13800 iter=6181312 latticeT=0 latticeP=0 boxes=66/275 | 7 |
| inf-notched11-full-auto-15000 | full | auto | 15000 | 8 | tiles ✓ | 是 | 100.00% (176/176) proven-tiling · box-periodic | periodic-exact 4×4×11 | — | — | 8689 | 8694 | nodes=205643 bt=205543 pruned=162760 pl=20504 restarts=46217 iter=20727771 latticeT=0 latticeP=0 boxes=66/275 | 9 |
| inf-longarm11-translations-auto-5000 | translations | auto | 5000 | 8 | lattice_impossible | 否 | 84.62% (11/13) proven-lattice · lattice-packing | — | 无 (133/133, 已证否) | det=13 (84.62%) ✓最优 | 2794 | 2798 | nodes=5180 bt=3743 pruned=2705 pl=42350 restarts=16113 iter=7475884 latticeT=133 latticeP=771 boxes=1437/1437 | 5 |
| inf-longarm11-translations-auto-15000 | translations | auto | 15000 | 8 | lattice_impossible | 否 | 84.62% (11/13) proven-lattice · lattice-packing | — | 无 (133/133, 已证否) | det=13 (84.62%) ✓最优 | 8303 | 8306 | nodes=5180 bt=3743 pruned=2705 pl=42350 restarts=48978 iter=22756024 latticeT=133 latticeP=771 boxes=1437/1437 | 5 |
| inf-longarm11-full-auto-5000 | full | auto | 5000 | 8 | no_tiling_found | 否 | 83.33% (165/198) best-found · box-periodic | — | — | — | 4751 | 4757 | nodes=332765 bt=332209 pruned=209281 pl=148896 restarts=7150 iter=3396340 latticeT=0 latticeP=0 boxes=275/275 | 20 |
| inf-longarm11-full-auto-15000 | full | auto | 15000 | 8 | no_tiling_found | 否 | 83.33% (165/198) best-found · box-periodic | — | — | — | 14403 | 14407 | nodes=916453 bt=915898 pruned=601009 pl=185856 restarts=22190 iter=10540104 latticeT=0 latticeP=0 boxes=275/275 | 54 |
| inf-notched11-translations-auto-30000 | translations | auto | 30000 | 8 | tiles ✓ | 是 | 100.00% (11/11) proven-tiling · lattice-tiling | lattice-tiling | ✅ 有 (det=n) | det=11 (100.00%) ✓最优 | 2 | 6 | nodes=0 restarts=0 iter=0 latticeT=133 latticeP=133 boxes=0/0 | 2 |
| inf-notched11-full-auto-30000 | full | auto | 30000 | 8 | tiles ✓ | 是 | 100.00% (176/176) proven-tiling · box-periodic | periodic-exact 4×4×11 | — | — | 16936 | 16939 | nodes=522828 bt=522739 pruned=410232 pl=20504 restarts=118403 iter=53142181 latticeT=0 latticeP=0 boxes=66/275 | 9 |
| inf-longarm11-translations-auto-30000 | translations | auto | 30000 | 8 | lattice_impossible | 否 | 84.62% (11/13) proven-lattice · lattice-packing | — | 无 (133/133, 已证否) | det=13 (84.62%) ✓最优 | 16536 | 16538 | nodes=5180 bt=3743 pruned=2705 pl=42350 restarts=143445 iter=66834424 latticeT=133 latticeP=771 boxes=1437/1437 | 7 |
| inf-longarm11-full-auto-30000 | full | auto | 30000 | 8 | no_tiling_found | 否 | 83.33% (165/198) best-found · box-periodic | — | — | — | 29402 | 29407 | nodes=1830825 bt=1830210 pruned=1237002 pl=211772 restarts=58333 iter=27984822 latticeT=0 latticeP=0 boxes=275/275 | 109 |

### 3.1 阶段耗时（10/11 联 · 15000ms 及以上 · auto）

数值为各 phase 的 `elapsedMs`（跳过的阶段为 `—` 或 `skipped`）。

| 用例 | 骨牌数 | 对称群 | 策略 | 预算 ms | 判定 | 密度 | 密铺 | 引擎耗时 ms | wall ms | prepare | lattice-tiling | lattice-packing | heuristic | periodic-exact | finalize |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| inf-p-prism10-translations-auto-15000 | 1 | translations | auto | 15000 | tiles ✓ | 100.00% (10/10) proven-tiling · lattice-tiling | lattice-tiling | 0 | 4 | 0 | 0 | 0 | skipped 0 | skipped 0 | 0 |
| inf-p-prism10-full-auto-15000 | 1 | full | auto | 15000 | tiles ✓ | 100.00% (40/40) proven-tiling · box-periodic | heuristic 2×4×5 | 9 | 13 | 0 | skipped 0 | skipped 0 | 9 | skipped 0 | 0 |
| inf-u-prism10-translations-auto-15000 | 1 | translations | auto | 15000 | lattice_impossible | 83.33% (10/12) proven-lattice · lattice-packing | — | 8464 | 8469 | 0 | 0 | 0 | 8264 | 200 | 0 |
| inf-u-prism10-full-auto-15000 | 1 | full | auto | 15000 | tiles ✓ | 100.00% (400/400) proven-tiling · box-periodic | heuristic 5×8×10 | 183 | 188 | 0 | skipped 0 | skipped 0 | 183 | skipped 0 | 0 |
| inf-zigzag10-translations-auto-15000 | 1 | translations | auto | 15000 | lattice_impossible | 83.33% (10/12) proven-lattice · lattice-packing | — | 8383 | 8386 | 0 | 0 | 0 | 8263 | 119 | 1 |
| inf-zigzag10-full-auto-15000 | 1 | full | auto | 15000 | tiles ✓ | 100.00% (100/100) proven-tiling · box-periodic | heuristic 4×5×5 | 294 | 297 | 0 | skipped 0 | skipped 0 | 293 | skipped 0 | 0 |
| inf-notched11-translations-auto-15000 | 1 | translations | auto | 15000 | tiles ✓ | 100.00% (11/11) proven-tiling · lattice-tiling | lattice-tiling | 4 | 10 | 0 | 1 | 1 | skipped 0 | skipped 0 | 1 |
| inf-notched11-full-auto-15000 | 1 | full | auto | 15000 | tiles ✓ | 100.00% (176/176) proven-tiling · box-periodic | periodic-exact 4×4×11 | 8689 | 8694 | 0 | skipped 0 | skipped 0 | 8265 | 424 | 0 |
| inf-longarm11-translations-auto-15000 | 1 | translations | auto | 15000 | lattice_impossible | 84.62% (11/13) proven-lattice · lattice-packing | — | 8303 | 8306 | 0 | 0 | 0 | 8261 | 42 | 0 |
| inf-longarm11-full-auto-15000 | 1 | full | auto | 15000 | no_tiling_found | 83.33% (165/198) best-found · box-periodic | — | 14403 | 14407 | 0 | skipped 0 | skipped 0 | 8253 | timeout 6150 | 0 |
| inf-notched11-translations-auto-30000 | 1 | translations | auto | 30000 | tiles ✓ | 100.00% (11/11) proven-tiling · lattice-tiling | lattice-tiling | 2 | 6 | 0 | 0 | 1 | skipped 0 | skipped 0 | 1 |
| inf-notched11-full-auto-30000 | 1 | full | auto | 30000 | tiles ✓ | 100.00% (176/176) proven-tiling · box-periodic | periodic-exact 4×4×11 | 16936 | 16939 | 0 | skipped 0 | skipped 0 | 16513 | 423 | 0 |
| inf-longarm11-translations-auto-30000 | 1 | translations | auto | 30000 | lattice_impossible | 84.62% (11/13) proven-lattice · lattice-packing | — | 16536 | 16538 | 0 | 0 | 0 | 16506 | 30 | 0 |
| inf-longarm11-full-auto-30000 | 1 | full | auto | 30000 | no_tiling_found | 83.33% (165/198) best-found · box-periodic | — | 29402 | 29407 | 0 | skipped 0 | skipped 0 | 16502 | timeout 12900 | 0 |

## 4. 策略对比（exact / heuristic）

| 用例 | 对称群 | 策略 | 预算 ms | 线程 | 判定 | 证? | 密度 | 密铺方法/周期 | 格点密铺 | 格点堆积 | 引擎 ms | wall ms | 关键统计 | 进度事件 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| inf-zigzag10-full-exact-15000 | full | exact | 15000 | 8 | tiles ✓ | 是 | 100.00% (100/100) proven-tiling · box-periodic | heuristic 4×5×5 | — | — | 10936 | 10940 | nodes=911432 bt=909608 pruned=647676 pl=1995840 restarts=186 iter=87731 latticeT=0 latticeP=0 boxes=581/581 | 88 |
| inf-zigzag10-full-heuristic-15000 | full | heuristic | 15000 | 8 | tiles ✓ | 是 | 100.00% (100/100) proven-tiling · box-periodic | heuristic 4×5×5 | — | — | 1524 | 1526 | nodes=0 restarts=758 iter=359403 latticeT=0 latticeP=0 boxes=0/0 | 3 |
| inf-notched11-full-exact-15000 | full | exact | 15000 | 8 | tiles ✓ | 是 | 100.00% (176/176) proven-tiling · box-periodic | periodic-exact 4×4×11 | — | — | 392 | 395 | nodes=428620 bt=428528 pruned=336861 pl=20504 restarts=0 iter=0 latticeT=0 latticeP=0 boxes=66/275 | 5 |
| inf-notched11-full-heuristic-15000 | full | heuristic | 15000 | 8 | no_tiling_found | 否 | 91.67% (363/396) best-found · box-periodic | — | — | — | 14413 | 14419 | nodes=0 restarts=83113 iter=37264999 latticeT=0 latticeP=0 boxes=0/0 | 5 |
| inf-longarm11-full-exact-15000 | full | exact | 15000 | 8 | no_tiling_found | 否 | 83.33% (165/198) best-found · box-periodic | — | — | — | 14418 | 14426 | nodes=1103845 bt=1103273 pruned=730544 pl=202620 restarts=9848 iter=4692908 latticeT=0 latticeP=0 boxes=275/275 | 90 |
| inf-longarm11-full-heuristic-15000 | full | heuristic | 15000 | 8 | no_tiling_found | 否 | 83.33% (165/198) best-found · box-periodic | — | — | — | 14411 | 14416 | nodes=0 restarts=23955 iter=11304894 latticeT=0 latticeP=0 boxes=0/0 | 3 |
| inf-u-prism10-translations-exact-15000 | translations | exact | 15000 | 8 | lattice_impossible | 否 | 83.33% (10/12) proven-lattice · lattice-packing | — | 无 (217/217, 已证否) | det=12 (83.33%) ✓最优 | 14417 | 14421 | nodes=13262 bt=10100 pruned=12118 pl=327160 restarts=292634 iter=134392042 latticeT=217 latticeP=805 boxes=3162/3162 | 6 |
| inf-longarm11-translations-heuristic-15000 | translations | heuristic | 15000 | 8 | no_tiling_found | 否 | 73.91% (374/506) best-found · box-periodic | — | —（阶段 skipped） | —（阶段 skipped） | 14404 | 14406 | nodes=0 restarts=101223 iter=47100048 latticeT=0 latticeP=0 boxes=0/0 | 5 |
| inf-p-prism10-translations-heuristic-15000 | translations | heuristic | 15000 | 8 | tiles ✓ | 是 | 100.00% (50/50) proven-tiling · box-periodic | heuristic 5×5×2 | —（阶段 skipped） | —（阶段 skipped） | 81 | 85 | nodes=0 restarts=2557 iter=1156924 latticeT=0 latticeP=0 boxes=0/0 | 2 |
| inf-longarm11-rotations-exact-15000 | rotations | exact | 15000 | 8 | no_tiling_found | 否 | 83.33% (165/198) best-found · box-periodic | — | — | — | 14449 | 14457 | nodes=1564340 bt=1563753 pruned=1046616 pl=209484 restarts=9303 iter=4428616 latticeT=0 latticeP=0 boxes=275/275 | 91 |

## 5. 线程使用对比（threads=1 vs threads=8 · 启发式主导）

比较方式：固定 `strategy=heuristic` 与相同 `timeMs`（notched11/longarm11 full 5000ms、zigzag10 full 3000ms），只改变 `threads`。启发式策略按时间预算收尾，固定预算下两者墙钟相近是预期；**并行能力体现在同一时间预算内的搜索吞吐（重启次数、迭代次数）与更早找到最佳构造**，而不是缩短固定预算墙钟。关键统计列中的 `restarts`/`iter` 来自 `result.stats.heuristicRestarts/heuristicIterations`。

| 用例 | 骨牌 | 对称群 | 策略 | 预算 ms | 线程 | 判定 | 密度 | 引擎耗时 ms | wall ms | 关键统计 |
|---|---|---|---|---|---|---|---|---|---|---|
| inf-notched11-full-heuristic-5000-t8 | notched11 | full | heuristic | 5000 | 8 | no_tiling_found | 91.67% (363/396) best-found · box-periodic | 4759 | 4762 | nodes=0 restarts=36652 iter=16450682 latticeT=0 latticeP=0 boxes=0/0 |
| inf-notched11-full-heuristic-5000-t1 | notched11 | full | heuristic | 5000 | 1 | no_tiling_found | 91.30% (462/506) best-found · box-periodic | 4752 | 4755 | nodes=0 restarts=8423 iter=3788762 latticeT=0 latticeP=0 boxes=0/0 |
| ↳ 对比 |  |  |  |  | 1 vs 8 |  | 密度差 0.36% | 多线程/单线程 wall 比 1.00× |  | 吞吐比（8线程/1线程）restarts 4.35× · iterations 4.34× |
| inf-longarm11-full-heuristic-5000-t8 | longarm11 | full | heuristic | 5000 | 8 | no_tiling_found | 83.33% (165/198) best-found · box-periodic | 4751 | 4754 | nodes=0 restarts=15875 iter=7571778 latticeT=0 latticeP=0 boxes=0/0 |
| inf-longarm11-full-heuristic-5000-t1 | longarm11 | full | heuristic | 5000 | 1 | no_tiling_found | 83.33% (165/198) best-found · box-periodic | 4759 | 4763 | nodes=0 restarts=3600 iter=1726006 latticeT=0 latticeP=0 boxes=0/0 |
| ↳ 对比 |  |  |  |  | 1 vs 8 |  | 密度差 0.00% | 多线程/单线程 wall 比 1.00× |  | 吞吐比（8线程/1线程）restarts 4.41× · iterations 4.39× |
| inf-zigzag10-full-heuristic-3000-t8 | zigzag10 | full | heuristic | 3000 | 8 | tiles ✓ | 100.00% (100/100) proven-tiling · box-periodic | 404 | 407 | nodes=0 restarts=195 iter=90918 latticeT=0 latticeP=0 boxes=0/0 |
| inf-zigzag10-full-heuristic-3000-t1 | zigzag10 | full | heuristic | 3000 | 1 | no_tiling_found | 90.00% (90/100) best-found · box-periodic | 2862 | 2865 | nodes=0 restarts=427 iter=208195 latticeT=0 latticeP=0 boxes=0/0 |
| ↳ 对比 |  |  |  |  | 1 vs 8 |  | 密度差 10.00% | 多线程/单线程 wall 比 0.14× |  | 吞吐比（8线程/1线程）restarts 0.46× · iterations 0.44× |

> 判读：`吞吐比（8线程/1线程）` 明显大于 1 说明多线程确实投入了并行搜索；若 8 线程在预算内提前达到 100% 密铺，则 wall 也会显著小于 1 线程。本表如实记录，密度可能因搜索路径不同而不同。

## 6. 组合密铺（2 种骨牌）

| 用例 | 对称群 | 策略 | 预算 ms | 线程 | 判定 | 证? | 密度 | 密铺方法/周期 | 格点密铺 | 格点堆积 | 引擎 ms | wall ms | 关键统计 | 进度事件 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| combo-notched11-single-full-auto-15000 | full | auto | 15000 | 8 | tiles ✓ | 是 | 100.00% (20/20) proven-tiling · box-periodic | heuristic 2×2×5 | — | — | 6 | 9 | nodes=0 restarts=0 iter=0 latticeT=0 latticeP=0 boxes=0/0 | 1 |
| combo-notched11-domino-full-auto-15000 | full | auto | 15000 | 8 | tiles ✓ | 是 | 100.00% (306/306) proven-tiling · box-periodic | heuristic 3×6×17 | — | — | 25 | 28 | nodes=0 restarts=0 iter=0 latticeT=0 latticeP=0 boxes=0/0 | 1 |
| combo-zigzag10-single-full-auto-15000 | full | auto | 15000 | 8 | tiles ✓ | 是 | 100.00% (306/306) proven-tiling · box-periodic | heuristic 3×6×17 | — | — | 35 | 39 | nodes=0 restarts=0 iter=0 latticeT=0 latticeP=0 boxes=0/0 | 1 |
| combo-p-prism10-single-full-auto-15000-reafalse | full | auto | 15000 | 8 | tiles ✓ | 是 | 100.00% (3/3) proven-tiling · box-periodic | heuristic 1×1×3 | — | — | 3 | 5 | nodes=0 restarts=0 iter=0 latticeT=0 latticeP=0 boxes=0/0 | 1 |

## 7. 有限空间

| 用例 | 盒 | 骨牌 | 目标 | 策略 | 预算 ms | 线程 | 判定 | 证? | 覆盖/盒 | 密度 | counts | 引擎 ms | wall ms | 探索统计 | 证明区间 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| fin-5x5x5-notched11-maxcov-auto-15000 | 5×5×5 | notched11 | max-coverage | auto | 15000 | 8 | best_packing_found | 否 | 88/125 | 70.40% | [8] | 14401 | 14408 | nodes=14420480 pruned=13440715 pl=1152 restarts=2466 iter=1057400 heurCov=88 | 88..121 |
| fin-5x5x5-notched11-tiling-auto-15000 | 5×5×5 | notched11 | tiling | auto | 15000 | 8 | tiling_impossible ✓ | 是 | 88/125 | 70.40% | [8] | 350 | 355 | nodes=0 pl=1152 restarts=482 iter=201571 heurCov=88 | 88..125 |
| fin-5x5x5-notched11-maxcov-heuristic-15000 | 5×5×5 | notched11 | max-coverage | heuristic | 15000 | 8 | best_packing_found | 否 | 88/125 | 70.40% | [8] | 14402 | 14406 | nodes=0 pl=1152 restarts=19846 iter=8354385 heurCov=88 | 88..121 |
| fin-5x5x5-zigzag10-maxcov-auto-15000 | 5×5×5 | zigzag10 | max-coverage | auto | 15000 | 8 | best_packing_found | 否 | 80/125 | 64.00% | [8] | 14399 | 14406 | nodes=8226816 pruned=5060860 pl=864 restarts=2084 iter=1021707 heurCov=80 | 80..120 |
| fin-5x5x5-zigzag10-tiling-auto-15000 | 5×5×5 | zigzag10 | tiling | auto | 15000 | 8 | tiling_impossible ✓ | 是 | 80/125 | 64.00% | [8] | 365 | 370 | nodes=0 pl=864 restarts=680 iter=333135 heurCov=80 | 80..125 |
| fin-5x5x5-notched11-single-tiling-auto-15000 | 5×5×5 | notched11,single | tiling | auto | 15000 | 8 | tiling_found ✓ | 是 | 125/125 | 100.00% | [8,37] | 18 | 23 | nodes=0 pl=1277 restarts=0 iter=0 heurCov=125 | 125..125 |
| fin-3x3x3-domino-maxcov-exact-5000 | 3×3×3 | domino | max-coverage | exact | 5000 | 8 | optimal_packing ✓ | 是 | 26/27 | 96.30% | [13] | 0 | 4 | nodes=1 pruned=1 pl=54 restarts=0 iter=0 | 26..26 (exhaustive) |
| fin-3x3x2-ttetromino-maxcov-exact-5000 | 3×3×2 | t-tetromino | max-coverage | exact | 5000 | 8 | optimal_packing ✓ | 是 | 16/18 | 88.89% | [4] | 0 | 4 | nodes=14 pruned=9 pl=28 restarts=0 iter=0 | 16..16 (exhaustive) |
| fin-2x2x2-single-domino-min11-auto-5000 | 2×2×2 | single,domino | max-coverage | auto | 5000 | 8 | optimal_packing ✓ | 是 | 8/8 | 100.00% | [2,3] | 0 | 4 | nodes=1 pruned=1 pl=20 restarts=0 iter=0 heurCov=8 | 8..8 (exhaustive) |
| fin-5x5x5-notched11-maxcov-exact-15000 | 5×5×5 | notched11 | max-coverage | exact | 15000 | 8 | best_packing_found | 否 | 88/125 | 70.40% | [8] | 14400 | 14407 | nodes=12428544 pruned=11581220 pl=1152 restarts=0 iter=0 | 88..121 |

## 8. 非正常结束的用例

无。所有用例均正常输出 result（或 canonicalize 结果）。

## 9. 自动汇总

- **p-prism10**：运行 5 组；最高密度 100.00%（`inf-p-prism10-translations-auto-5000`，proven-tiling）；找到 100% 密铺 5 组，方法 lattice-tiling/heuristic（首次：`inf-p-prism10-translations-auto-5000`）；verdict.proven=true 共 5 组。
- **u-prism10**：运行 5 组；最高密度 100.00%（`inf-u-prism10-full-auto-5000`，proven-tiling）；找到 100% 密铺 2 组，方法 heuristic（首次：`inf-u-prism10-full-auto-5000`）；verdict.proven=true 共 2 组。
- **zigzag10**：运行 8 组；最高密度 100.00%（`inf-zigzag10-full-auto-5000`，proven-tiling）；找到 100% 密铺 5 组，方法 heuristic（首次：`inf-zigzag10-full-auto-5000`）；verdict.proven=true 共 5 组。
- **notched11**：运行 10 组；最高密度 100.00%（`inf-notched11-translations-auto-5000`，proven-tiling）；找到 100% 密铺 7 组，方法 lattice-tiling/periodic-exact（首次：`inf-notched11-translations-auto-5000`）；verdict.proven=true 共 7 组。
- **longarm11**：运行 12 组；最高密度 84.62%（`inf-longarm11-translations-auto-5000`，proven-lattice）；所有运行均未找到 100% 密铺；verdict.proven=true 共 0 组。
- 线程对比 `notched11` full/heuristic/5000ms：threads=1 耗时 4752ms（密度 91.30%），threads=8 耗时 4759ms（密度 91.67%）；加速比（单/多）1.00×。
- 线程对比 `longarm11` full/heuristic/5000ms：threads=1 耗时 4759ms（密度 83.33%），threads=8 耗时 4751ms（密度 83.33%）；加速比（单/多）1.00×。
- 线程对比 `zigzag10` full/heuristic/3000ms：threads=1 耗时 2862ms（密度 90.00%），threads=8 耗时 404ms（密度 100.00%）；加速比（单/多）7.08×。
- 有限空间：10 组运行。`fin-5x5x5-notched11-maxcov-auto-15000` → best_packing_found（88/125，70.40%）；`fin-5x5x5-notched11-tiling-auto-15000` → tiling_impossible（88/125，70.40%）；`fin-5x5x5-notched11-maxcov-heuristic-15000` → best_packing_found（88/125，70.40%）；`fin-5x5x5-zigzag10-maxcov-auto-15000` → best_packing_found（80/125，64.00%）；`fin-5x5x5-zigzag10-tiling-auto-15000` → tiling_impossible（80/125，64.00%）；`fin-5x5x5-notched11-single-tiling-auto-15000` → tiling_found（125/125，100.00%）；`fin-3x3x3-domino-maxcov-exact-5000` → optimal_packing（26/27，96.30%）；`fin-3x3x2-ttetromino-maxcov-exact-5000` → optimal_packing（16/18，88.89%）；`fin-2x2x2-single-domino-min11-auto-5000` → optimal_packing（8/8，100.00%）；`fin-5x5x5-notched11-maxcov-exact-15000` → best_packing_found（88/125，70.40%）。
- 未找到密铺且结论为预算内未决的无限空间用例 13 组：no_tiling_found。这些结果只给出构造下界，不是“不可密铺”的证明。

## 10. 结论与诚实说明

以下结论由本轮实测数据（`scripts/fixtures/benchmark_results.json`，70 组 = 66 组主基准 + 6 组启发式线程增补，总 wall 约 332.7 s）人工核对整理；所有 100% 密铺证书、格点结论与 finite 结果均已由 `scripts/verify_certificates.mjs` 与 `scripts/reference_verify.py` 独立复核（见 `docs/VERIFICATION.md`：104/104 场景 PASS，引擎自测 15/15 PASS）。

### 10.1 环境与读数口径

- 机器：Apple M5 / 10 核 / 16 GB / macOS 27.2（Darwin 27.2.0 arm64）；Node v24.15.0；Python 3.14.5。
- 最终冻结引擎：`engine/bin/polycube-engine`，sha256 `3f8c3110f2239eac422b82c17dbe8f66f434974bb53af73e5da7a1857aba7b0b`，846064 bytes，mtime 2026-12-15 18:43:31 +08（UTC 10:43:31）。
- 基准运行时间：主基准 2026-12-15 18:46–18:51 CST（UTC 10:46–10:51，66 组，310.4 s）；启发式线程增补约 18:52 CST（UTC 10:52，6 组，22.3 s，见 `scripts/fixtures/benchmark_thread_supplement.json`）。全部 70 组均正常输出 result（无 error/硬超时/崩溃），且均为同一冻结引擎 sha256。
- 基准期间机器上同时有其他 agent 的并发负载（load average 约 18），因此**绝对毫秒数仅代表本机当时环境**；结论/证书/密度不受时间噪声影响。复跑命令：`node scripts/benchmark.mjs`；仅重渲染：`node scripts/benchmark.mjs --from-json scripts/fixtures/benchmark_results.json`。

### 10.2 10/11 联深度：结论与构造

**规范化**：全部 16 个预设 3–23 ms（10/11 联 6–23 ms）；`chiral7` 手性=true、旋转朝向 24 / 全朝向 48，与独立计算一致。

**仅平移单骨牌（格点类严格穷举 + 周期盒 ≤512 穷举）**：

| 预设 | 格点密铺 | 最优格点堆积 | ≤512 周期盒精确搜索 | 最终 verdict / 密度 |
|---|---|---|---|---|
| p-prism10 | ✅ 有（8/217 个 HNF 基；4–5 ms） | det=10，100% | 格点密铺成立后跳过 | `tiles` / 100%（lattice-tiling） |
| notched11 | ✅ 有（2/133 个 HNF 基；9–10 ms） | det=11，100% | 格点密铺成立后跳过 | `tiles` / 100%（lattice-tiling） |
| u-prism10 | ❌ 无（217/217 全部排除） | det=12，83.3333%（provenOptimal） | 完整穷举 3162/3162，无密铺 | `lattice_impossible`（proven=false）/ 83.33% |
| zigzag10 | ❌ 无（217/217 全部排除） | det=12，83.3333%（provenOptimal） | 完整穷举 3162/3162，无密铺 | `lattice_impossible`（proven=false）/ 83.33% |
| longarm11 | ❌ 无（133/133 全部排除） | det=13，84.6154%（provenOptimal） | 完整穷举 1437/1437（translations），无密铺 | `lattice_impossible`（proven=false）/ 84.62% |

- 上表与独立参考完全一致（独立枚举全部 HNF、正确顺序约化；HNF 总数 217/217/133；最小堆积 det=12/12/13）。`longarm11` 的轴周期盒 13×13×13=2197>1600，触发 `kind:"lattice"` 回退显示（8 块），验证器已独立核对。
- 注意：`u-prism10`、`zigzag10` 仅平移时无格点密铺，但在 `full` 对称群（允许旋转/镜像）下均找到 100% 密铺，印证“仅平移格点无解”≠“不可密铺”。`lattice_impossible` 的证明范围仅到：单骨牌+仅平移、全部指数 n 的 HNF 无密铺、本工具 `periodBudget=512` 内候选周期盒穷举完成；不排除更大周期或允许旋转/镜像的密铺。

**full（旋转+镜像）**：

- **p-prism10**：auto 5s/15s 均 100% 密铺（heuristic；周期盒 2×5×5 / 2×4×5），耗时 41 / 9 ms。
- **u-prism10**：auto 5s/15s 均 100%（heuristic；5×6×10 / 5×8×10），约 190 ms。
- **zigzag10**：auto 5s/15s 均 100%（heuristic），1.1 s / 0.3 s；exact 15s 在周期精确搜索 10.5 s 超时（完成 466/581 盒）后由启发式 0.43 s 找到 100%（总 10.94 s）；heuristic-only 15s 1.53 s 找到 100%。
- **notched11**：auto 5s/15s/30s 均 100%，且都由 heuristic 预算用尽后 `periodic-exact` 找到（总 2.9 s / 8.7 s / 16.9 s；30s 时 heuristic 占 16.5 s）；exact 15s 直接由 `periodic-exact` 在 0.40 s 找到 100%；heuristic-only 15s 最高 91.67%（11/12）未穷尽。→ 该形状在 ≤512 周期盒内可密铺，但启发式不保证找到。
- **longarm11**：auto 5s/15s/30s 均 `no_tiling_found`，最佳密度 83.33%（165/198，best-found，box-periodic）；周期精确搜索分别 2.0 s / 6.15 s / 12.9 s，对应完成 240/275、251/275、253/275 个候选盒，均超时未完成；full exact/heuristic 15s、rotations exact 15s 同样未找到（83.33%）。→ **诚实未决**：所有长臂十字运行均未得到 100% 证书，也未完成 ≤512 全部候选盒穷举；不声称不可密铺。
- 策略对比补充：`u-prism10 translations exact 15s`：格点证否并完整穷举周期盒（3162/3162，110 ms）后，启发式用掉余下预算，最终仍取格点堆积 83.33%（proven-lattice）；`longarm11 translations heuristic 15s`：格点/周期阶段按策略跳过，启发式仅 73.91%（best-found），低于启用格点/周期阶段时的 84.62% / 83.33%，符合“heuristic 策略不给穷举结论”的契约。

**组合（无限空间）**：`[notched11, single]`、`[notched11, domino]`、`[zigzag10, single]` 均 100%（heuristic，9 / 28 / 39 ms）；`[p-prism10, single]`（requireAllTypes=false）100% 5 ms。requireAllTypes=true 的组合密铺中两类型均至少出现一次（验证器已检查证书 counts）。

### 10.3 有限空间

- **5×5×5 + notched11 max-coverage（auto/exact/heuristic，15s）**：均 `best_packing_found`（proven=false），覆盖 88/125=70.4%，counts [8]；exact 15s 仍超时（节点 12.4M、剪枝 11.6M），auto 14.4M 节点；未声称最优。**5×5×5 + notched11 tiling**：体积 125 不能被 11 组合得到，引擎 350 ms 给出 `tiling_impossible`（proven=true，necessaryCondition），最佳展示 88/125。
- **5×5×5 + zigzag10 max-coverage**：`best_packing_found` 80/125=64.0%（counts [8]）；**tiling** 同样由体积必要条件严格判否（tiling_impossible，proven=true，best 展示 80/125）。
- **5×5×5 + [notched11, single] tiling（minCounts=[1,1], requireAllTypes=true）**：23 ms 找到 125/125 完全密铺（counts [8,37]），`tiling_found`，验证器独立核对证书/显示/约束。
- **小盒 exact 参考**：3×3×3 双联 max-coverage 26/27（optimal_packing，counts [13]）；3×3×2 T 四联 16/18（counts [4]）；2×2×2 单+双 min11 8/8（counts [2,3]）；全部与独立参考一致。更多小盒参考（15 个小盒精确最优/密铺 + 3 个体积必要条件 + 负坐标输入）见 `docs/VERIFICATION.md` §5。

### 10.4 线程使用（threads=1 vs 8，启发式主导的固定预算对比）

| 用例（full · heuristic） | 线程 | wall ms | 判定 / 密度 | heuristic restarts | heuristic iterations |
|---|---|---|---|---|---|
| notched11 · 5000ms | 1 | 4755 | no_tiling_found / 91.30% | 8,423 | 3,788,762 |
| notched11 · 5000ms | 8 | 4762 | no_tiling_found / 91.67% | 36,652 | 16,450,682 |
| longarm11 · 5000ms | 1 | 4763 | no_tiling_found / 83.33% | 3,600 | 1,726,006 |
| longarm11 · 5000ms | 8 | 4754 | no_tiling_found / 83.33% | 15,875 | 7,571,778 |
| zigzag10 · 3000ms | 1 | 2865 | no_tiling_found / 90.00% | 427 | 208,195 |
| zigzag10 · 3000ms | 8 | 407 | **tiles 100%（heuristic）** | 195 | 90,918 |

- 固定预算下，threads=1 与 8 的墙钟在 notched11/longarm11 几乎相同（4.75–4.76 s，按预算收尾是预期），但 **8 线程的重启/迭代吞吐约为 1 线程的 4.35–4.41×**（notched11：36,652 restarts / 16.45M iterations vs 8,423 / 3.79M；longarm11：15,875 / 7.57M vs 3,600 / 1.73M），且 notched11 在相同预算下密度更高（91.67% vs 91.30%）。`stats.threads` 分别记录 8 与 1。
- **zigzag10** 上并行直接改变结果：8 线程在 407 ms 内找到 100% 密铺（heuristic），1 线程用满约 2.87 s 仍只到 90%（best-found）→ 多线程/单线程墙钟比约 0.14×（约 7× 加速）。
- 结论：引擎确实投入了并行搜索；固定时间预算下“墙钟相近”是预期，并行体现在搜索吞吐（重启/迭代）与更早找到构造（如 zigzag10），而不是缩短固定预算墙钟。
- 说明：原来 §5 使用的 notched11/longarm11 full auto 15s（threads=1 vs 8）主要耗时是单线程 `periodic-exact`/预算截止（墙钟比 0.99×/1.00×），不能说明并行价值，已从 §5 移出（这些用例的 auto 15s threads=8 结果仍在 §3）；上表 6 组为同一冻结引擎 sha256 下的启发式线程增补运行（约 22.3 s），已合并进 `benchmark_results.json` 与本文件。

### 10.5 未决 / 限制与复现

- **超时未穷尽**：longarm11 full auto 5/15/30s 与 full exact/heuristic 15s、rotations exact 15s（周期搜索完成 253/275、252/275 等，均未完成）；5×5×5 notched11/zigzag10 的 max-coverage 15s（含 exact）——这些只给出预算内最佳下界/最好构造，**不是最优性或不可密铺证明**。
- **非 100% 密度的含义**：除 100% 外所有 density 都是构造下界（best-found）；`proven-lattice` 只证明“格点平移堆积类内最优”，不是任意周期堆积的全局最优。
- **10/11 联的诚实边界**：本工具在 10/11 联上能稳定给出规范化、仅平移格点穷举/最优堆积、5–30s 级启发式与 ≤512 周期盒精确搜索；对 `longarm11` full 等困难实例在 30s 内仍可能未决（如上），不承诺对任意 10/11+ 骨牌在有限时间内判定可/不可密铺。
- **复现**：
  - `bash scripts/run_verification.sh` → 参考自检 65/65、验证器自检、引擎自测 15/15、104/104 场景 PASS（57.2 s）；引擎 sha 记录于 `docs/VERIFICATION.md`。
  - `node scripts/benchmark.mjs` → 重跑完整 70 组（主基准 66 组 + 启发式线程对 6 组；约 5.5 分钟），生成 `scripts/fixtures/benchmark_results.json` 与本文件；`--profile quick` 为冒烟，`--profile full` 更全（含 10 联 30s 等）。本轮数据中线程 6 组为 `--only inf-notched11-full-heuristic-5000,inf-longarm11-full-heuristic-5000,inf-zigzag10-full-heuristic-3000` 增补后合并（`benchmark_thread_supplement.json`），其余 64 组来自主基准（旧 auto 线程对 2 组已移出）。
  - `node scripts/benchmark.mjs --from-json scripts/fixtures/benchmark_results.json` → 不重跑引擎，仅用已保存 JSON 重渲染本文件。

- 所有 100% 密铺均来自引擎输出并已由 `scripts/verify_certificates.mjs` 独立复核（见 `docs/VERIFICATION.md`）；本文件只记录基准测量数据。
- 未找到密铺的运行只表示“预算内未找到/未穷尽”，**不代表数学上不可密铺**；`lattice_impossible` 仅表示“仅平移单骨牌不存在格点密铺”，其 detail 中的周期搜索完成状态请以 `verdict`/`proof.periodicSearch` 为准。
- `proven-lattice` 仅表示“格点平移堆积类内已证最优”，不是任意周期堆积的全局最优证明；除 100% 外的 density 都是构造下界。
- 时间预算为软超时（timeMs）+ 收尾；表中 `引擎 ms` 来自 result.elapsedMs，`wall ms` 为进程墙钟；差异含启动与 JSON 序列化开销。
- 10/11 联的“深度”由可运行的时间预算、构造是否存在、格点结论与节点/重启统计体现；工具不承诺所有大骨牌实例在默认预算内可判定。
