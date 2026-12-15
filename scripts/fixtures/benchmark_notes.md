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
