# 独立验证报告 · 三维多连骨牌研究台

> 本文件由 `bash scripts/run_verification.sh` 运行后自动渲染（模板：`scripts/fixtures/verification_template.md`；渲染器：`scripts/fixtures/render_verification_doc.py`；原始记录：`scripts/fixtures/verification/latest/`）。
> 最近运行（UTC）：{{GENERATED_AT}}　·　总体结果：**{{OVERALL}}**

## 1. 结论摘要

{{SUMMARY}}

## 2. 环境与执行命令

{{ENV_TABLE}}

本轮依次执行的命令：

```text
{{COMMANDS}}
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

{{SELFTEST_SECTION}}

## 5. 独立参考算法结果（`scripts/reference_verify.py`，不调用引擎）

{{REFERENCE_SECTION}}

## 6. 引擎结果独立验证（`scripts/verify_certificates.mjs`）

{{VERIFY_SECTION}}

### 6.1 通过 / 失败统计

{{VERIFY_COUNTS}}

### 6.2 场景明细

{{VERIFY_TABLE}}

### 6.3 失败项

{{FAILURES}}

### 6.4 警告项

{{WARNINGS}}

## 7. 发现的问题与处理

{{ISSUES_SECTION}}

## 8. 未完成项与限制

{{LIMITATIONS}}
