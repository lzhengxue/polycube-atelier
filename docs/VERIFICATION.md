# 独立验证报告 · 三维多连骨牌研究台

> 本文件由 `bash scripts/run_verification.sh` 运行后自动渲染（模板：`scripts/fixtures/verification_template.md`；渲染器：`scripts/fixtures/render_verification_doc.py`；原始记录：`scripts/fixtures/verification/latest/`）。
> 最近运行（UTC）：2026-12-15T10:55:49Z　·　总体结果：**通过**

## 1. 结论摘要

- 独立参考自检（`reference_verify.py --self-check`）：**通过**（65 项 PASS, 0 项 FAIL）。
- 独立参考已生成 fixtures：规范化 16 个预设、格点参考 16 项、有限空间精确参考 27 项、周期盒精确参考 9 项。
- 引擎自测：**通过**（命令：`bash engine/tests/run_tests.sh`）。
- 引擎结果独立验证（`verify_certificates.mjs`）：共 **104** 个场景，**PASS 104 / WARN 0 / FAIL 0**，总耗时 56.5 s；引擎 sha256 `3f8c3110f2239eac`。
- 所有被验证的结果均满足 `docs/SPEC.md` 的证书/显示/结论标签/算术一致性要求（WARN 不阻断，见 §6.4）。
- 总体：**通过**。

## 2. 环境与执行命令

| 项目 | 值 |
|---|---|
| 日期（UTC） | 2026-12-15T10:55:49Z |
| 主机 / 平台 | macbook-pro.local · Darwin 27.2.0 arm64 |
| CPU / 核心数 | Apple M5 / 10 |
| Node / Python | v24.15.0 / Python 3.14.5 |
| 引擎 | `engine/bin/polycube-engine` |
| 引擎可用性 | 可用 |
| 引擎大小 / mtime | 846064 bytes / 2026-12-15T10:43:31Z |
| 引擎 sha256 | `3f8c3110f2239eac422b82c17dbe8f66f434974bb53af73e5da7a1857aba7b0b` |
| 参考 fixtures | `scripts/fixtures/reference_cases.json` · generatedAt 2026-12-15T10:54:45Z |
| 参考 fixtures sha256 | `6fb57d4a9069b5c60cb252bf5e2c71aecb9c101df433f20a29694b2b7ad1ed40` |
| 验证模式 | 完整 |

本轮依次执行的命令：

```text
[PASS] python3 scripts/reference_verify.py --self-check --emit-fixtures scripts/fixtures/reference_cases.json
[PASS] node scripts/verify_certificates.mjs --self-test
[PASS] bash engine/tests/run_tests.sh
[PASS] node scripts/verify_certificates.mjs --run --json-out scripts/fixtures/verification/latest/verify.json --raw-dir scripts/fixtures/verification/latest/raw
```

## 3. 独立验证方法与原则

- **独立于引擎实现**：验证器 `scripts/verify_certificates.mjs` 与参考算法 `scripts/reference_verify.py` 仅依据 `docs/SPEC.md` 的数学定义从零实现，未读取或复用 `engine/src` 的内部逻辑；两者互为不同实现（JavaScript / Python），参考算法还与小盒有限空间的朴素记忆化 MRV 回溯交叉核对。
- **不信任辅助字段**：每个 `pieces[].cells` 都被独立核对“是某允许朝向（24/48 有符号置换矩阵，规范化为字典序最小）加整数平移”；`orientation`/`anchor` 仅作为附加元数据复核，不能单独作为合法性依据。
- **HNF 正确约化**：`reduce(x,y,z)` 严格按行顺序（先 row1 化 x、再 row2 化 y、最后 row3 化 z）得到 Z³/L 的唯一代表元；对“坐标各自取模”的朴素做法有专门反例自检（`self-check` 第 2 节）。格点密铺 = `det=n` 且骨牌约化像两两不同；最优格点堆积 = 自 `D=n` 起递增枚举全部 HNF，首个存在单射的 `D0`。
- **证书四类全覆盖**：`finite-box`、`box-periodic`、`lattice-tiling`、`lattice-packing`；同时校验 `display` 与证书一致（覆盖格数、件数、折叠/展开、回放 pieces 合法、`wrapped`/`periodic`/`cellCount`/`coveredCount`），以及 `progress.current/best` 的 DISPLAY 合法性。
- **结论标签与证明范围**：校验 `verdict` 枚举/title/tone/proven 与证书存在性、`proof` 标志（`periodicSearch.completed` 要求全部候选盒完成、`lattice_impossible` 要求 `translations` 单骨牌 `provenNoLatticeTiling=true`、未找到密铺不得声称 `proven`）、`density.optimality` 与证书类型（`proven-lattice` ⇔ 格点堆积证书 + `provenOptimal` + `latticePackingOptimal`；100% 才可 `proven-tiling`）、`density.percent`/`fraction`/`lowerBoundPct`/`upperBoundPct` 与证书算术一致。
- **参考比对**：`reference_cases.json` 中的独立 ground truth 与引擎结果逐项比对（规范化全部 16 个预设、格点密铺/最优堆积的 det 与 HNF 总数、15 个小盒有限空间精确最优值、9 个小周期盒精确覆盖结论）。
- **诚实边界**：对 10/11 联与超预算的 instance，验证器只校验引擎声明的一致性（证书/标签/算术/范围），不要求其必须给出密铺或完整否定结论；`no_tiling_found` 与未完成的 `periodicSearch` 按 SPEC 接受为“预算内未决”。

## 4. 引擎自测

命令：`bash engine/tests/run_tests.sh`　·　退出码：0　·　结果：**通过**

```text
PASS test_version                                 0.03s
PASS test_canonicalize_all_presets                0.03s
PASS test_canonicalize_chiral_and_meta            0.00s
PASS test_canonicalize_invalid                    0.02s
PASS test_invalid_requests                        0.03s
PASS test_hnf_counts                              0.02s
PASS test_lattice_tiling_presets                  0.04s
PASS test_lattice_packing_opt                     0.01s
PASS test_periodic_exact                          0.24s
PASS test_lattice_impossible_and_periodic_completion   0.00s
PASS test_heuristic_tiling_100                    1.65s
PASS test_heuristic_strategy_and_progress         1.44s
PASS test_infinite_timeout_soft                   0.54s
PASS test_finite_core                             0.90s
PASS test_multithread_smoke                       1.10s
----------------------------------------------------------------
engine self-test: 15 run, 0 failed
```

## 5. 独立参考算法结果（`scripts/reference_verify.py`，不调用引擎）

### 5.1 HNF 子格数量（公式 Σ_{a·d·f=D} d·f²）

| D | 1 | 2 | 3 | 4 | 5 | 7 | 8 | 10 | 11 | 12 |
|---|---|---|---|---|---|---|---|---|---|---|
| 数量 | 1 | 7 | 13 | 35 | 31 | 57 | 155 | 217 | 133 | 455 |

### 5.2 仅平移单骨牌的格点结论（独立枚举全部 HNF，正确顺序约化）

| 预设 | n | 格点密铺 | 密铺基个数/总数 | 最小轴周期盒（密铺） | 最小堆积 det | 密度 | 最小轴周期盒（堆积） |
|---|---|---|---|---|---|---|---|
| single | 1 | ✅ 有 | 1/1 | [1, 1, 1] | 1 | 100.0000% | [1, 1, 1] |
| domino | 2 | ✅ 有 | 4/7 | [2, 1, 1] | 2 | 100.0000% | [2, 1, 1] |
| bar4 | 4 | ✅ 有 | 16/35 | [4, 1, 1] | 4 | 100.0000% | [4, 1, 1] |
| l-tromino | 3 | ✅ 有 | 3/13 | [3, 3, 1] | 3 | 100.0000% | [3, 3, 1] |
| square4 | 4 | ✅ 有 | 12/35 | [2, 2, 1] | 4 | 100.0000% | [2, 2, 1] |
| t-tetromino | 4 | ✅ 有 | 4/35 | [4, 2, 1] | 4 | 100.0000% | [4, 2, 1] |
| cross7 | 7 | ✅ 有 | 8/57 | [7, 7, 7] | 7 | 100.0000% | [7, 7, 7] |
| corner7 | 7 | ✅ 有 | 2/57 | [7, 7, 7] | 7 | 100.0000% | [7, 7, 7] |
| chiral7 | 7 | ✅ 有 | 2/57 | [7, 7, 7] | 7 | 100.0000% | [7, 7, 7] |
| cube8 | 8 | ✅ 有 | 25/155 | [2, 2, 2] | 8 | 100.0000% | [2, 2, 2] |
| p-prism10 | 10 | ✅ 有 | 8/217 | [5, 5, 2] | 10 | 100.0000% | [5, 5, 2] |
| u-prism10 | 10 | ❌ 无 | 0/217 | — | 12 | 83.3333% | [3, 2, 2] |
| zigzag10 | 10 | ❌ 无 | 0/217 | — | 12 | 83.3333% | [12, 12, 4] |
| notched11 | 11 | ✅ 有 | 2/133 | [11, 11, 11] | 11 | 100.0000% | [11, 11, 11] |
| longarm11 | 11 | ❌ 无 | 0/133 | — | 13 | 84.6154% | [13, 13, 13] |
| tower12 | 12 | ✅ 有 | 44/455 | [3, 2, 2] | 12 | 100.0000% | [3, 2, 2] |

### 5.3 小盒有限空间独立精确参考（记忆化 MRV 回溯；不使用对称性破除）

| 用例 | 盒 | 骨牌 | 对称群 | min/max/requireAll | 最大覆盖 | 完全密铺? | 盒格数 | 一组最优 counts | 方法 |
|---|---|---|---|---|---|---|---|---|---|
| f-2x2x2-single-tiling | 2×2×2 | single | full | [0] / [None] / False | 8 | 是 | 8 | [8] | 精确回溯 |
| f-2x2x2-single-maxcov | 2×2×2 | single | full | [0] / [None] / False | 8 | 是 | 8 | [8] | 精确回溯 |
| f-3x3x3-domino-tiling | 3×3×3 | domino | full | [0] / [None] / False | 26 | 否 | 27 | [13] | 精确回溯 |
| f-3x3x3-domino-maxcov | 3×3×3 | domino | full | [0] / [None] / False | 26 | 否 | 27 | [13] | 精确回溯 |
| f-3x3x3-domino-maxcov-translations | 3×3×3 | domino | translations | [0] / [None] / False | 18 | 否 | 27 | [9] | 精确回溯 |
| f-2x2x2-ltromino-maxcov | 2×2×2 | l-tromino | full | [0] / [None] / False | 6 | 否 | 8 | [2] | 精确回溯 |
| f-3x3x2-ttetromino-tiling | 3×3×2 | t-tetromino | full | [0] / [None] / False | 16 | 否 | 18 | [4] | 精确回溯 |
| f-3x3x2-ttetromino-maxcov | 3×3×2 | t-tetromino | full | [0] / [None] / False | 16 | 否 | 18 | [4] | 精确回溯 |
| f-2x2x2-single-domino-min11 | 2×2×2 | single,domino | full | [1, 1] / [None, None] / True | 8 | 是 | 8 | [6, 1] | 精确回溯 |
| f-2x2x2-single-domino-max22 | 2×2×2 | single,domino | full | [0, 0] / [2, 2] / False | 6 | 否 | 8 | [2, 2] | 精确回溯 |
| f-3x3x2-single-domino-ltromino-min111 | 3×3×2 | single,domino,l-tromino | full | [1, 1, 1] / [None, None, None] / True | 18 | 是 | 18 | [13, 1, 1] | 精确回溯 |
| f-3x3x2-single-domino-ltromino-maxdom1 | 3×3×2 | single,domino,l-tromino | full | [1, 1, 1] / [None, 1, None] / True | 18 | 是 | 18 | [13, 1, 1] | 精确回溯 |
| f-3x3x2-single-domino-min11 | 3×3×2 | single,domino | full | [1, 1] / [None, None] / True | 18 | 是 | 18 | [16, 1] | 精确回溯 |
| f-1x1x1-domino-maxcov | 1×1×1 | domino | full | [0] / [None] / False | 0 | 否 | 1 | [0] | 精确回溯 |
| f-2x3x2-chiral7-maxcov | 2×3×2 | chiral7 | full | [0] / [None] / False | 0 | 否 | 12 | [0] | 精确回溯 |
| f-2x2x2-domino-tiling | 2×2×2 | domino | full | [0] / [None] / False | 8 | 是 | 8 | [4] | 精确回溯 |
| f-3x3x2-ltromino-maxcov | 3×3×2 | l-tromino | full | [0] / [None] / False | 18 | 是 | 18 | [6] | 精确回溯 |
| f-3x3x2-single-domino-tiling | 3×3×2 | single,domino | full | [1, 1] / [None, None] / True | 18 | 是 | 18 | [16, 1] | 精确回溯 |
| f-3x3x2-single-domino-requireall | 3×3×2 | single,domino | full | [0, 0] / [None, None] / True | 18 | 是 | 18 | [18, 0] | 精确回溯 |
| f-3x3x3-ltromino-maxcov | 3×3×3 | l-tromino | full | [0] / [None] / False | 27 | 是 | 27 | [9] | 精确回溯 |
| f-2x2x2-ttetromino-maxcov | 2×2×2 | t-tetromino | full | [0] / [None] / False | 0 | 否 | 8 | [0] | 精确回溯 |
| f-3x3x2-square4-maxcov | 3×3×2 | square4 | full | [0] / [None] / False | 16 | 否 | 18 | [4] | 精确回溯 |
| f-2x3x2-corner7-maxcov | 2×3×2 | corner7 | full | [0] / [None] / False | 7 | 否 | 12 | [1] | 精确回溯 |
| f-5x5x5-notched11-tiling | 5×5×5 | notched11 | full | [0] / [None] / False | — | 否 | 125 | None | 体积必要条件（无搜索） |
| f-5x5x5-zigzag10-tiling | 5×5×5 | zigzag10 | full | [0] / [None] / False | — | 否 | 125 | None | 体积必要条件（无搜索） |
| f-4x4x4-corner7-tiling | 4×4×4 | corner7 | full | [0] / [None] / False | — | 否 | 64 | None | 体积必要条件（无搜索） |
| f-shifted-2x2x2-single-domino-min11 | 2×2×2 | single,domino | full | [1, 1] / [None, None] / True | 8 | 是 | 8 | [6, 1] | 精确回溯；平移输入 |

### 5.4 周期盒小规模精确覆盖参考

| 用例 | 盒 | 骨牌 | 对称群 | 存在完全密铺? | 件数 |
|---|---|---|---|---|---|
| p-cube8-2x2x2 | 2×2×2 | cube8 | full | 是 | 1 |
| p-pprism10-2x5x2 | 2×5×2 | p-prism10 | full | 是 | 2 |
| p-pprism10-2x5x2-rotations | 2×5×2 | p-prism10 | rotations | 是 | 2 |
| p-pprism10-2x5x2-translations | 2×5×2 | p-prism10 | translations | 否 | 0 |
| p-pprism10-5x5x2 | 5×5×2 | p-prism10 | full | 是 | 5 |
| p-ltromino-2x2x2 | 2×2×2 | l-tromino | full | 否 | 0 |
| p-square4-2x2x1 | 2×2×1 | square4 | full | 是 | 1 |
| p-domino-1x2x1 | 1×2×1 | domino | full | 是 | 1 |
| p-single-1x1x1 | 1×1×1 | single | full | 是 | 1 |

### 5.5 参考算法自检输出

```text
wrote fixtures: scripts/fixtures/reference_cases.json (77710 bytes)
==============================================================================
独立参考结果摘要（reference_verify.py）
==============================================================================
HNF 计数: n=1→1, n=2→7, n=3→13, n=4→35, n=5→31, n=7→57, n=8→155, n=10→217, n=11→133, n=12→455

[仅平移单骨牌 · 格点结论]
preset          n  tiling?    bases    detPack density% minPeriodBox    
single          1      yes      1/1          1 100.0000 [1, 1, 1]       
domino          2      yes      4/7          2 100.0000 [2, 1, 1]       
bar4            4      yes    16/35          4 100.0000 [4, 1, 1]       
l-tromino       3      yes     3/13          3 100.0000 [3, 3, 1]       
square4         4      yes    12/35          4 100.0000 [2, 2, 1]       
t-tetromino     4      yes     4/35          4 100.0000 [4, 2, 1]       
cross7          7      yes     8/57          7 100.0000 [7, 7, 7]       
corner7         7      yes     2/57          7 100.0000 [7, 7, 7]       
chiral7         7      yes     2/57          7 100.0000 [7, 7, 7]       
cube8           8      yes   25/155          8 100.0000 [2, 2, 2]       
p-prism10      10      yes    8/217         10 100.0000 [5, 5, 2]       
u-prism10      10       no    0/217         12  83.3333 [3, 2, 2]       
zigzag10       10       no    0/217         12  83.3333 [12, 12, 4]     
notched11      11      yes    2/133         11 100.0000 [11, 11, 11]    
longarm11      11       no    0/133         13  84.6154 [13, 13, 13]    
tower12        12      yes   44/455         12 100.0000 [3, 2, 2]       

[小盒有限空间 · 独立精确参考]
case                                       box          maxCov  tiling boxCells counts      
f-2x2x2-single-tiling                      2x2x2             8    True        8 [8]         
f-2x2x2-single-maxcov                      2x2x2             8    True        8 [8]         
f-3x3x3-domino-tiling                      3x3x3            26   False       27 [13]        
f-3x3x3-domino-maxcov                      3x3x3            26   False       27 [13]        
f-3x3x3-domino-maxcov-translations         3x3x3            18   False       27 [9]         
f-2x2x2-ltromino-maxcov                    2x2x2             6   False        8 [2]         
f-3x3x2-ttetromino-tiling                  3x3x2            16   False       18 [4]         
f-3x3x2-ttetromino-maxcov                  3x3x2            16   False       18 [4]         
f-2x2x2-single-domino-min11                2x2x2             8    True        8 [6, 1]      
f-2x2x2-single-domino-max22                2x2x2             6   False        8 [2, 2]      
f-3x3x2-single-domino-ltromino-min111      3x3x2            18    True       18 [13, 1, 1]  
f-3x3x2-single-domino-ltromino-maxdom1     3x3x2            18    True       18 [13, 1, 1]  
f-3x3x2-single-domino-min11                3x3x2            18    True       18 [16, 1]     
f-1x1x1-domino-maxcov                      1x1x1             0   False        1 [0]         
f-2x3x2-chiral7-maxcov                     2x3x2             0   False       12 [0]         
f-2x2x2-domino-tiling                      2x2x2             8    True        8 [4]         
f-3x3x2-ltromino-maxcov                    3x3x2            18    True       18 [6]         
f-3x3x2-single-domino-tiling               3x3x2            18    True       18 [16, 1]     
f-3x3x2-single-domino-requireall           3x3x2            18    True       18 [18, 0]     
f-3x3x3-ltromino-maxcov                    3x3x3            27    True       27 [9]         
f-2x2x2-ttetromino-maxcov                  2x2x2             0   False        8 [0]         
f-3x3x2-square4-maxcov                     3x3x2            16   False       18 [4]         
f-2x3x2-corner7-maxcov                     2x3x2             7   False       12 [1]         
f-5x5x5-notched11-tiling                   5x5x5             —   False      125 None        
f-5x5x5-zigzag10-tiling                    5x5x5             —   False      125 None        
f-4x4x4-corner7-tiling                     4x4x4             —   False       64 None        
f-shifted-2x2x2-single-domino-min11        2x2x2             8    True        8 [6, 1]      

[周期盒精确覆盖 · 独立参考]
p-cube8-2x2x2                        box=2x2x2      tiles=cube8      sym=full         tiling=True pieces=1
p-pprism10-2x5x2                     box=2x5x2      tiles=p-prism10  sym=full         tiling=True pieces=2
p-pprism10-2x5x2-rotations           box=2x5x2      tiles=p-prism10  sym=rotations    tiling=True pieces=2
p-pprism10-2x5x2-translations        box=2x5x2      tiles=p-prism10  sym=translations tiling=False pieces=0
p-pprism10-5x5x2                     box=5x5x2      tiles=p-prism10  sym=full         tiling=True pieces=5
p-ltromino-2x2x2                     box=2x2x2      tiles=l-tromino  sym=full         tiling=False pieces=0
p-square4-2x2x1                      box=2x2x1      tiles=square4    sym=full         tiling=True pieces=1
p-domino-1x2x1                       box=1x2x1      tiles=domino     sym=full         tiling=True pieces=1
p-single-1x1x1                       box=1x1x1      tiles=single     sym=full         tiling=True pieces=1

[规范化] 16 个预设；手性预设: chiral7
==============================================================================
[self-check] 1) HNF 计数公式 Σ_{a·d·f=D} d·f²
  PASS hnf_count(1)=1 (got 1)
  PASS hnf_bases(1) 数量=1
  PASS hnf_count(2)=7 (got 7)
  PASS hnf_bases(2) 数量=7
  PASS hnf_count(3)=13 (got 13)
  PASS hnf_bases(3) 数量=13
  PASS hnf_count(4)=35 (got 35)
  PASS hnf_bases(4) 数量=35
  PASS hnf_count(11)=133 (got 133)
  PASS hnf_bases(11) 数量=133
[self-check] 2) 顺序约化 vs 朴素取模
  PASS B=[[1,1,0],[0,2,0],[0,0,2]] 对 A={(0,0,0),(1,0,0)} 正确约化单射
  PASS 同一例朴素取模误判碰撞
  PASS 同一 B 对 A={(0,0,0),(1,1,0),(0,0,1),(1,1,1)} 正确约化碰撞
  PASS (1,1,0) ∈ L 且 (0,0,0) 与 (1,1,0) 同陪集
  PASS 周期 P=(2, 2, 2) 属于 L (B=[[1, 1, 0], [0, 2, 0], [0, 0, 2]])
  PASS 周期 P=(2, 2, 2) 在轴上最小
  PASS 周期 P=(2, 4, 2) 属于 L (B=[[1, 0, 1], [0, 2, 1], [0, 0, 2]])
  PASS 周期 P=(2, 4, 2) 在轴上最小
  PASS 周期 P=(2, 2, 2) 属于 L (B=[[2, 0, 0], [0, 2, 0], [0, 0, 2]])
  PASS 周期 P=(2, 2, 2) 在轴上最小
[self-check] 3) 预设规范化与手性
  PASS 预设数量 >= 15 (got 16)
  PASS chiral7 chiral=true
  PASS chiral7 rotations=24, full=48
  PASS p-prism10 n=10 面连通/规范化有效
  PASS u-prism10 n=10 面连通/规范化有效
  PASS zigzag10 n=10 面连通/规范化有效
  PASS notched11 n=11 面连通/规范化有效
  PASS longarm11 n=11 面连通/规范化有效
  PASS chiral7 n=7 面连通/规范化有效
[self-check] 4) 仅平移单骨牌格点结论（交叉核对 lead 清单）
  PASS single 格点密铺=True (独立: True, 基 1/1)
  PASS domino 格点密铺=True (独立: True, 基 4/7)
  PASS bar4 格点密铺=True (独立: True, 基 16/35)
  PASS l-tromino 格点密铺=True (独立: True, 基 3/13)
  PASS square4 格点密铺=True (独立: True, 基 12/35)
  PASS t-tetromino 格点密铺=True (独立: True, 基 4/35)
  PASS cross7 格点密铺=True (独立: True, 基 8/57)
  PASS corner7 格点密铺=True (独立: True, 基 2/57)
  PASS chiral7 格点密铺=True (独立: True, 基 2/57)
  PASS cube8 格点密铺=True (独立: True, 基 25/155)
  PASS p-prism10 格点密铺=True (独立: True, 基 8/217)
  PASS u-prism10 格点密铺=False (独立: False, 基 0/217)
  PASS u-prism10 无格点密铺且最小格点堆积 det=12 (独立: 12, 83.3333%)
  PASS zigzag10 格点密铺=False (独立: False, 基 0/217)
  PASS zigzag10 无格点密铺且最小格点堆积 det=12 (独立: 12, 83.3333%)
  PASS notched11 格点密铺=True (独立: True, 基 2/133)
  PASS longarm11 格点密铺=False (独立: False, 基 0/133)
  PASS longarm11 无格点密铺且最小格点堆积 det=13 (独立: 13, 84.6154%)
  PASS tower12 格点密铺=True (独立: True, 基 44/455)
[self-check] 5) 小盒有限空间已知最优值
  PASS box=[2, 2, 2] tiles=['single'] sym=full min=[0] max=[None] -> maxCov=8 tiling=True (独立: 8/True)
  PASS box=[3, 3, 3] tiles=['domino'] sym=full min=[0] max=[None] -> maxCov=26 tiling=False (独立: 26/False)
  PASS box=[3, 3, 3] tiles=['domino'] sym=translations min=[0] max=[None] -> maxCov=18 tiling=False (独立: 18/False)
  PASS box=[2, 2, 2] tiles=['l-tromino'] sym=full min=[0] max=[None] -> maxCov=6 tiling=False (独立: 6/False)
  PASS box=[3, 3, 2] tiles=['t-tetromino'] sym=full min=[0] max=[None] -> maxCov=16 tiling=False (独立: 16/False)
  PASS box=[2, 2, 2] tiles=['single', 'domino'] sym=full min=[1, 1] max=[None, None] -> maxCov=8 tiling=True (独立: 8/True)
  PASS box=[2, 2, 2] tiles=['single', 'domino'] sym=full min=[0, 0] max=[2, 2] -> maxCov=6 tiling=False (独立: 6/False)
  PASS box=[3, 3, 2] tiles=['single', 'domino', 'l-tromino'] sym=full min=[1, 1, 1] max=[None, None, None] -> maxCov=18 tiling=True (独立: 18/True)
  PASS box=[3, 3, 2] tiles=['single', 'domino', 'l-tromino'] sym=full min=[1, 1, 1] max=[None, 1, None] -> maxCov=18 tiling=True (独立: 18/True)
  PASS box=[1, 1, 1] tiles=['domino'] sym=full min=[0] max=[None] -> maxCov=0 tiling=False (独立: 0/False)
[self-check] 6) 周期盒精确覆盖已知用例
  PASS periodic box=[2, 2, 2] tiles=['cube8'] sym=full tiling=True (独立: True)
  PASS periodic box=[2, 5, 2] tiles=['p-prism10'] sym=full tiling=True (独立: True)
  PASS periodic box=[2, 5, 2] tiles=['p-prism10'] sym=rotations tiling=True (独立: True)
  PASS periodic box=[2, 5, 2] tiles=['p-prism10'] sym=translations tiling=False (独立: False)
  PASS periodic box=[5, 5, 2] tiles=['p-prism10'] sym=full tiling=True (独立: True)
  PASS periodic box=[2, 2, 2] tiles=['l-tromino'] sym=full tiling=False (独立: False)
  PASS periodic box=[2, 2, 1] tiles=['square4'] sym=full tiling=True (独立: True)
[self-check] OK (0 failures)
```

## 6. 引擎结果独立验证（`scripts/verify_certificates.mjs`）

- 引擎可执行文件：`engine/bin/polycube-engine`（846064 bytes，mtime 2026-12-15T10:43:31Z，sha256 `3f8c3110f2239eac422b82c17dbe8f66f434974bb53af73e5da7a1857aba7b0b`）。
- 验证模式：完整；场景数 104；总耗时 56.5 s；原始 JSON：`scripts/fixtures/verification/latest/verify.json`；完整运行日志：`scripts/fixtures/verification/latest/logs/verify.log`。
- 参考比对：`--run` 内置 16 个预设规范化、格点 HNF 总数/密铺/最小 det、15 个小盒有限空间独立最优值、多个周期盒构造等逐项比对（失败会以 `REF_*` 代码出现在 §6.3）。
- 事件流检查：phase/trace/progress/result/error 协议、`progress.current/best` 的 DISPLAY 合法性、`result` 唯一且位于末尾、合法请求 exit code 0、非法输入必须 `error INVALID_INPUT` 且非零退出。

### 6.1 通过 / 失败统计

| 套件 | 场景数 | PASS | WARN | FAIL | 耗时 s |
|---|---|---|---|---|---|
| canonicalize | 20 | 20 | 0 | 0 | 0.0 |
| finite | 36 | 36 | 0 | 0 | 17.5 |
| infinite | 23 | 23 | 0 | 0 | 38.7 |
| invalid | 25 | 25 | 0 | 0 | 0.0 |
| **合计** | **104** | **104** | **0** | **0** | **56.5** |

### 6.2 场景明细

#### canonicalize

| 场景 | 结果 | wall ms | 失败/警告代码 |
|---|---|---|---|
| `canon-preset-single` | PASS | 2 | — |
| `canon-preset-domino` | PASS | 2 | — |
| `canon-preset-bar4` | PASS | 1 | — |
| `canon-preset-l-tromino` | PASS | 1 | — |
| `canon-preset-square4` | PASS | 1 | — |
| `canon-preset-t-tetromino` | PASS | 1 | — |
| `canon-preset-cross7` | PASS | 1 | — |
| `canon-preset-corner7` | PASS | 1 | — |
| `canon-preset-chiral7` | PASS | 2 | — |
| `canon-preset-cube8` | PASS | 1 | — |
| `canon-preset-p-prism10` | PASS | 2 | — |
| `canon-preset-u-prism10` | PASS | 1 | — |
| `canon-preset-zigzag10` | PASS | 1 | — |
| `canon-preset-notched11` | PASS | 1 | — |
| `canon-preset-longarm11` | PASS | 2 | — |
| `canon-preset-tower12` | PASS | 1 | — |
| `canon-translated-notched11` | PASS | 1 | — |
| `canon-mirrored-chiral7` | PASS | 1 | — |
| `canon-rotated-chiral7` | PASS | 1 | — |
| `canon-negative-cross7` | PASS | 1 | — |

#### infinite

| 场景 | 结果 | wall ms | 失败/警告代码 |
|---|---|---|---|
| `inf-single-trans-auto` | PASS | 2 | — |
| `inf-domino-trans-auto` | PASS | 2 | — |
| `inf-ltromino-trans-auto` | PASS | 1 | — |
| `inf-pprism10-trans-auto` | PASS | 2 | — |
| `inf-notched11-trans-auto` | PASS | 5 | — |
| `inf-chiral7-trans-auto` | PASS | 3 | — |
| `inf-uprism10-trans-auto` | PASS | 3405 | — |
| `inf-zigzag10-trans-auto` | PASS | 3409 | — |
| `inf-longarm11-trans-auto` | PASS | 3894 | — |
| `inf-cube8-full-auto` | PASS | 25 | — |
| `inf-pprism10-full-auto` | PASS | 31 | — |
| `inf-notched11-full-auto` | PASS | 4622 | — |
| `inf-longarm11-full-heuristic` | PASS | 3815 | — |
| `inf-zigzag10-full-exact` | PASS | 5095 | — |
| `inf-longarm11-rotations-exact` | PASS | 8561 | — |
| `inf-longarm11-rotations-auto-pb128` | PASS | 2773 | — |
| `inf-pprism10-trans-heuristic` | PASS | 174 | — |
| `inf-cross7-rotations-heuristic` | PASS | 2858 | — |
| `inf-single-domino-full-auto` | PASS | 4 | — |
| `inf-ltromino-domino-full-auto` | PASS | 4 | — |
| `inf-pprism10-single-full-auto-false` | PASS | 5 | — |
| `inf-uprism10-single-full-auto` | PASS | 5 | — |
| `inf-pprism10-domino-trans-exact` | PASS | 18 | — |

#### finite

| 场景 | 结果 | wall ms | 失败/警告代码 |
|---|---|---|---|
| `fin-ref-f-2x2x2-single-tiling` | PASS | 1 | — |
| `fin-ref-f-2x2x2-single-maxcov` | PASS | 1 | — |
| `fin-ref-f-3x3x3-domino-tiling` | PASS | 1 | — |
| `fin-ref-f-3x3x3-domino-maxcov` | PASS | 1 | — |
| `fin-ref-f-3x3x3-domino-maxcov-translations` | PASS | 1 | — |
| `fin-ref-f-2x2x2-ltromino-maxcov` | PASS | 1 | — |
| `fin-ref-f-3x3x2-ttetromino-tiling` | PASS | 1 | — |
| `fin-ref-f-3x3x2-ttetromino-maxcov` | PASS | 1 | — |
| `fin-ref-f-2x2x2-single-domino-min11` | PASS | 1 | — |
| `fin-ref-f-2x2x2-single-domino-max22` | PASS | 2 | — |
| `fin-ref-f-3x3x2-single-domino-ltromino-min111` | PASS | 1 | — |
| `fin-ref-f-3x3x2-single-domino-ltromino-maxdom1` | PASS | 2 | — |
| `fin-ref-f-3x3x2-single-domino-min11` | PASS | 2 | — |
| `fin-ref-f-1x1x1-domino-maxcov` | PASS | 1 | — |
| `fin-ref-f-2x3x2-chiral7-maxcov` | PASS | 1 | — |
| `fin-ref-f-2x2x2-domino-tiling` | PASS | 1 | — |
| `fin-ref-f-3x3x2-ltromino-maxcov` | PASS | 1 | — |
| `fin-ref-f-3x3x2-single-domino-tiling` | PASS | 2 | — |
| `fin-ref-f-3x3x2-single-domino-requireall` | PASS | 1 | — |
| `fin-ref-f-3x3x3-ltromino-maxcov` | PASS | 2 | — |
| `fin-ref-f-2x2x2-ttetromino-maxcov` | PASS | 1 | — |
| `fin-ref-f-3x3x2-square4-maxcov` | PASS | 2 | — |
| `fin-ref-f-2x3x2-corner7-maxcov` | PASS | 1 | — |
| `fin-ref-f-5x5x5-notched11-tiling` | PASS | 2 | — |
| `fin-ref-f-5x5x5-zigzag10-tiling` | PASS | 2 | — |
| `fin-ref-f-4x4x4-corner7-tiling` | PASS | 2 | — |
| `fin-ref-f-shifted-2x2x2-single-domino-min11` | PASS | 1 | — |
| `fin-ref-auto-f-3x3x2-single-domino-ltromino-min111` | PASS | 24 | — |
| `fin-5x5x5-notched11-maxcov-auto` | PASS | 6652 | — |
| `fin-5x5x5-notched11-tiling-auto` | PASS | 360 | — |
| `fin-5x5x5-zigzag10-maxcov-auto` | PASS | 5703 | — |
| `fin-5x5x5-notched11-maxcov-heuristic` | PASS | 3819 | — |
| `fin-5x5x5-notched11-single-tiling` | PASS | 26 | — |
| `fin-4x4x4-corner7-tiling-exact` | PASS | 1 | — |
| `fin-2x2x2-cube8-tiling-auto` | PASS | 2 | — |
| `fin-5x3x2-pprism10-tiling-auto` | PASS | 912 | — |

#### invalid

| 场景 | 结果 | wall ms | 失败/警告代码 |
|---|---|---|---|
| `canon-invalid-disconnected` | PASS | 1 | — |
| `canon-invalid-duplicate` | PASS | 1 | — |
| `canon-invalid-empty` | PASS | 1 | — |
| `canon-invalid-too-many` | PASS | 2 | — |
| `canon-invalid-noninteger` | PASS | 1 | — |
| `canon-invalid-short-tuple` | PASS | 1 | — |
| `canon-invalid-bbox25` | PASS | 1 | — |
| `canon-invalid-diagonal-only` | PASS | 1 | — |
| `inf-invalid-zero-tiles` | PASS | 1 | — |
| `inf-invalid-five-tiles` | PASS | 1 | — |
| `inf-invalid-symmetry` | PASS | 1 | — |
| `inf-invalid-strategy` | PASS | 1 | — |
| `inf-invalid-timeMs-low` | PASS | 2 | — |
| `inf-invalid-threads` | PASS | 1 | — |
| `inf-invalid-disconnected-tile` | PASS | 1 | — |
| `inf-invalid-periodBudget` | PASS | 1 | — |
| `inf-invalid-65-tile` | PASS | 1 | — |
| `fin-invalid-box-zero` | PASS | 1 | — |
| `fin-invalid-box-17` | PASS | 2 | — |
| `fin-invalid-boxcells-2049` | PASS | 1 | — |
| `fin-invalid-objective` | PASS | 1 | — |
| `fin-invalid-minmax` | PASS | 1 | — |
| `fin-invalid-five-tiles` | PASS | 1 | — |
| `fin-invalid-mincounts-len` | PASS | 1 | — |
| `fin-invalid-timeMs-high` | PASS | 1 | — |


### 6.3 失败项

无。

### 6.4 警告项

无。

## 7. 发现的问题与处理

本轮运行未发现与 `docs/SPEC.md` 契约不符的失败项。以下为验证覆盖内容的自动摘要：

- 引擎结果共 104 个场景全部通过（WARN 0 个不阻断）：规范化 16 个预设及平移/镜像/负坐标变体、仅平移单骨牌格点密铺与最优堆积（含正确约化关键用例 `l-tromino`）、`u-prism10`/`zigzag10`/`longarm11` 的格点堆积与 `lattice_impossible` 标签、`lattice` 回退显示（`longarm11`）、`box-periodic` 与 `lattice` 证书/显示一致性、多骨牌组合、有限空间精确/自动/启发式、非法输入拒绝等。
- 参考算法与引擎在下列 known ground truth 上一致：HNF 数量 2→7、3→13、4→35、11→133；27 条有限空间参考（其中 24 条精确最优覆盖/密铺、3 条体积必要条件严格否定，含 3×3×3 双联 26/27、2×2×2 L 三联 6/8、3×3×2 T 四联 16/18、5×5×5 缺角 11 联与回折阶梯 tiling 必不可能等）；9 条周期盒小规模精确覆盖（`2×2×2` 立方、P 五连方柱 `2×5×2`/`5×5×2` 等）。
- 未发现引擎崩溃、非零退出（合法请求）、证书算术错误或“未决冒充已证”的标签。

## 8. 未完成项与限制

- 独立参考的**全空间判定**只覆盖“仅平移单骨牌”的格点类（HNF 穷举）；`rotations`/`full` 与多骨牌的全空间可密铺性不由验证器独立判定，验证器只核对引擎证书、结论标签、证明范围与算术的一致性。
- 周期盒的独立精确覆盖核对仅在小盒（2×2×2、2×5×2、5×5×2 等）上完成；10/11 联未做独立全空间/周期判定（符合任务边界与 SPEC 的不可判定性说明）。
- 有限空间的独立精确最优值覆盖 2×2×2、3×3×3、3×3×2 等小盒用例（`reference_cases.json` 的 finite 条目）；5×5×5 等较大盒的 max-coverage 只验证证书/显示/约束/穷尽标志/上下界的一致性，不能独立保证其“最优”不是次优；大盒的 tiling 严格否定由体积必要条件独立核对（5×5×5 缺角 11 联、5×5×5 回折阶梯、4×4×4 缺角立方）。
- 引擎自测只有在 `engine/tests` 提供标准入口时才会运行；若本轮显示“未发现自测入口”，请以 `docs/BENCHMARKS.md` 与 `verify_certificates.mjs` 的结果为准，并让 engine-dev 提供自测。
- 基准数据（时间、密度、节点数、线程对比）见 `docs/BENCHMARKS.md`，由 `scripts/benchmark.mjs` 另行生成；本报告不重复大表。
- 若本轮为 quick 模式，则跳过了标为 heavy 的长预算场景；完整验证请运行不带 `--quick` 的 `bash scripts/run_verification.sh`。
