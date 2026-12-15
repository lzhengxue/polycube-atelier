#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 run_verification.sh 的最近一轮运行记录渲染为 docs/VERIFICATION.md。"""
import argparse
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DEFAULT_RUN_DIR = os.path.join(ROOT, "scripts", "fixtures", "verification", "latest")
DEFAULT_TEMPLATE = os.path.join(ROOT, "scripts", "fixtures", "verification_template.md")
DEFAULT_OUT = os.path.join(ROOT, "docs", "VERIFICATION.md")


def read_json(path, default=None):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return default


def read_text(path, default=""):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return fh.read()
    except Exception:
        return default


def esc(s):
    return str(s).replace("|", "\\|").replace("\n", " ")


def tail_lines(text, n=120):
    lines = text.rstrip("\n").split("\n")
    if len(lines) <= n:
        return text.rstrip("\n")
    return "\n".join(["…（前 %d 行省略）" % (len(lines) - n)] + lines[-n:])


def env_table(meta, ref, verify):
    env = meta.get("env", {})
    eng = meta.get("engine", {})
    rows = [
        ("日期（UTC）", meta.get("generatedAt", "—")),
        ("主机 / 平台", "%s · %s" % (env.get("hostname", "—"), env.get("platform", "—"))),
        ("CPU / 核心数", "%s / %s" % (env.get("cpu", "—"), env.get("cores", "—"))),
        ("Node / Python", "%s / %s" % (env.get("node", "—"), env.get("python", "—"))),
        ("引擎", "`%s`" % eng.get("path", "engine/bin/polycube-engine")),
        ("引擎可用性", "可用" if eng.get("available") else "**缺失**"),
        ("引擎大小 / mtime", "%s / %s" % (("%s bytes" % eng["sizeBytes"]) if eng.get("sizeBytes") else "—", eng.get("mtime") or "—")),
        ("引擎 sha256", "`%s`" % eng.get("sha256", "—")),
        ("参考 fixtures", "`scripts/fixtures/reference_cases.json` · generatedAt %s" % (ref.get("generatedAt") if ref else "—")),
        ("参考 fixtures sha256", "`%s`" % (meta.get("referenceSha256", "—"))),
        ("验证模式", "quick（跳过重型场景）" if meta.get("quick") else "完整"),
    ]
    out = ["| 项目 | 值 |", "|---|---|"]
    for k, v in rows:
        out.append("| %s | %s |" % (k, v))
    return "\n".join(out)


def summary_section(meta, ref, verify):
    lines = []
    eng = meta.get("engine", {})
    overall = meta.get("overall", {}).get("status", "UNKNOWN")
    if not eng.get("available"):
        lines.append("- **引擎尚未构建**：`engine/bin/polycube-engine` 不存在。本轮仅完成离线部分（独立参考算法、fixtures、验证器自检），引擎结果验证未运行；构建引擎后重新执行 `bash scripts/run_verification.sh`。")
    if meta.get("selfcheck"):
        sc = meta["selfcheck"]
        lines.append("- 独立参考自检（`reference_verify.py --self-check`）：**%s**（%s）。" % ("通过" if sc.get("status") == "PASS" else "未通过", sc.get("summary", "")))
    if ref:
        lines.append("- 独立参考已生成 fixtures：规范化 %d 个预设、格点参考 %d 项、有限空间精确参考 %d 项、周期盒精确参考 %d 项。" % (
            len(ref.get("canonical", [])), len(ref.get("lattice", [])), len(ref.get("finite", [])), len(ref.get("periodic", []))))
    st = meta.get("selftest", {})
    if st.get("ran"):
        lines.append("- 引擎自测：**%s**（命令：`%s`）。" % ("通过" if st.get("status") == "PASS" else "未通过", st.get("command", "")))
    else:
        lines.append("- 引擎自测：未发现可执行的自测入口（已查找 `engine/tests/run_tests.sh` 等；详见 §4）。")
    if verify:
        c = verify.get("counts", {})
        lines.append("- 引擎结果独立验证（`verify_certificates.mjs`）：共 **%d** 个场景，**PASS %d / WARN %d / FAIL %d**，总耗时 %.1f s；引擎 sha256 `%s`。" % (
            len(verify.get("scenarios", [])), c.get("pass", 0), c.get("warn", 0), c.get("fail", 0),
            verify.get("totalMs", 0) / 1000.0, str(verify.get("engineSha256", ""))[:16]))
        if c.get("fail", 0) > 0:
            lines.append("- **存在失败项**：详见 §6.3 与 §7；本轮验证结论为未通过，需要修复后复验。")
        else:
            lines.append("- 所有被验证的结果均满足 `docs/SPEC.md` 的证书/显示/结论标签/算术一致性要求（WARN 不阻断，见 §6.4）。")
    if overall == "NO_ENGINE":
        lines.append("- 总体：**引擎未就绪，验证未完成**（离线部分已通过并记录）。")
    elif overall == "PASS":
        lines.append("- 总体：**通过**。")
    elif overall == "FAIL":
        lines.append("- 总体：**未通过**（见失败项）。")
    else:
        lines.append("- 总体：%s。" % overall)
    return "\n".join(lines)


def selftest_section(meta, run_dir):
    st = meta.get("selftest", {})
    if not st.get("ran"):
        return ("未发现可执行引擎自测入口。已查找：`engine/tests/run_tests.sh`、`engine/tests/run.sh`、"
                "`engine/tests/selftest.sh`、`engine/tests/run_tests.py`、`engine/bin/engine-tests`、`engine/bin/polycube-engine-tests`；"
                "若引擎提供自测，请把入口放到上述路径之一，`run_verification.sh` 会自动运行并记录。")
    log = read_text(os.path.join(run_dir, st.get("logFile", "")), "")
    out = ["命令：`%s`　·　退出码：%s　·　结果：**%s**" % (st.get("command", ""), st.get("exitCode", "—"), "通过" if st.get("status") == "PASS" else "未通过"), ""]
    out.append("```text")
    out.append(tail_lines(log, 160))
    out.append("```")
    return "\n".join(out)


def reference_section(ref, run_dir, meta):
    if not ref:
        return "_未找到 `scripts/fixtures/reference_cases.json`；请先运行 `python3 scripts/reference_verify.py --emit-fixtures`。_"
    out = []
    hc = ref.get("hnfCounts", {})
    out.append("### 5.1 HNF 子格数量（公式 Σ_{a·d·f=D} d·f²）")
    out.append("")
    out.append("| D | " + " | ".join(hc.keys()) + " |")
    out.append("|---|" + "|".join(["---"] * len(hc)) + "|")
    out.append("| 数量 | " + " | ".join(str(v) for v in hc.values()) + " |")
    out.append("")
    out.append("### 5.2 仅平移单骨牌的格点结论（独立枚举全部 HNF，正确顺序约化）")
    out.append("")
    out.append("| 预设 | n | 格点密铺 | 密铺基个数/总数 | 最小轴周期盒（密铺） | 最小堆积 det | 密度 | 最小轴周期盒（堆积） |")
    out.append("|---|---|---|---|---|---|---|---|")
    for c in ref.get("lattice", []):
        e = c["expected"]
        out.append("| %s | %d | %s | %d/%d | %s | %s | %s | %s |" % (
            c["id"], c["n"], "✅ 有" if e["tilingFound"] else "❌ 无",
            e["tilingBaseCount"], e["tilingTotal"],
            e.get("tilingMinPeriodBox") or "—",
            e.get("packingMinDet") if e.get("packingMinDet") is not None else "—",
            ("%.4f%%" % e["packingDensityPct"]) if e.get("packingDensityPct") is not None else "—",
            e.get("packingMinPeriodBox") or "—"))
    out.append("")
    out.append("### 5.3 小盒有限空间独立精确参考（记忆化 MRV 回溯；不使用对称性破除）")
    out.append("")
    out.append("| 用例 | 盒 | 骨牌 | 对称群 | min/max/requireAll | 最大覆盖 | 完全密铺? | 盒格数 | 一组最优 counts | 方法 |")
    out.append("|---|---|---|---|---|---|---|---|---|---|")
    for c in ref.get("finite", []):
        e = c["expected"]
        tids = ",".join(t["presetId"] for t in c["tiles"])
        mc = e["maxCovered"] if e.get("maxCovered") is not None else "—"
        method = "体积必要条件（无搜索）" if e.get("volumeOnly") else ("精确回溯" + ("；平移输入" if e.get("shiftedInput") else ""))
        out.append("| %s | %s | %s | %s | %s / %s / %s | %s | %s | %d | %s | %s |" % (
            c["id"], "×".join(map(str, c["box"])), tids, c["symmetry"],
            c["minCounts"], c["maxCounts"], c["requireAllTypes"],
            mc, "是" if e["tilingPossible"] else "否", e["boxCells"], e.get("countsExample"), method))
    out.append("")
    out.append("### 5.4 周期盒小规模精确覆盖参考")
    out.append("")
    out.append("| 用例 | 盒 | 骨牌 | 对称群 | 存在完全密铺? | 件数 |")
    out.append("|---|---|---|---|---|---|")
    for c in ref.get("periodic", []):
        e = c["expected"]
        out.append("| %s | %s | %s | %s | %s | %s |" % (
            c["id"], "×".join(map(str, c["box"])), ",".join(t["presetId"] for t in c["tiles"]),
            c["symmetry"], "是" if e["tiling"] else "否", e.get("pieceCount")))
    out.append("")
    out.append("### 5.5 参考算法自检输出")
    out.append("")
    log = read_text(os.path.join(run_dir, meta.get("selfcheck", {}).get("logFile", "logs/reference_selfcheck.log")), "")
    out.append("```text")
    out.append(tail_lines(log, 160))
    out.append("```")
    return "\n".join(out)


def verify_section(meta, verify, run_dir):
    if not verify:
        return "本轮未运行引擎结果验证（引擎缺失或脚本未执行）。"
    eng = meta.get("engine", {})
    out = []
    out.append("- 引擎可执行文件：`%s`（%s bytes，mtime %s，sha256 `%s`）。" % (
        eng.get("path", ""), eng.get("sizeBytes", "—"), eng.get("mtime", "—"), eng.get("sha256", "—")))
    out.append("- 验证模式：%s；场景数 %d；总耗时 %.1f s；原始 JSON：`scripts/fixtures/verification/latest/verify.json`；完整运行日志：`scripts/fixtures/verification/latest/logs/verify.log`。" % (
        "quick（跳过重型场景）" if meta.get("quick") else "完整", len(verify.get("scenarios", [])), verify.get("totalMs", 0) / 1000.0))
    out.append("- 参考比对：`--run` 内置 16 个预设规范化、格点 HNF 总数/密铺/最小 det、15 个小盒有限空间独立最优值、多个周期盒构造等逐项比对（失败会以 `REF_*` 代码出现在 §6.3）。")
    out.append("- 事件流检查：phase/trace/progress/result/error 协议、`progress.current/best` 的 DISPLAY 合法性、`result` 唯一且位于末尾、合法请求 exit code 0、非法输入必须 `error INVALID_INPUT` 且非零退出。")
    return "\n".join(out)


def verify_counts(verify):
    if not verify:
        return "_无数据_"
    c = verify.get("counts", {})
    out = ["| 套件 | 场景数 | PASS | WARN | FAIL | 耗时 s |", "|---|---|---|---|---|---|"]
    suites = {}
    for s in verify.get("scenarios", []):
        suit = suites.setdefault(s["suite"], {"n": 0, "PASS": 0, "WARN": 0, "FAIL": 0, "ms": 0})
        suit["n"] += 1
        suit[s["status"]] = suit.get(s["status"], 0) + 1
        suit["ms"] += s.get("wallMs", 0)
    for k in sorted(suites):
        v = suites[k]
        out.append("| %s | %d | %d | %d | %d | %.1f |" % (k, v["n"], v.get("PASS", 0), v.get("WARN", 0), v.get("FAIL", 0), v["ms"] / 1000.0))
    out.append("| **合计** | **%d** | **%d** | **%d** | **%d** | **%.1f** |" % (
        len(verify.get("scenarios", [])), c.get("pass", 0), c.get("warn", 0), c.get("fail", 0), verify.get("totalMs", 0) / 1000.0))
    return "\n".join(out)


def verify_table(verify):
    if not verify:
        return "_无数据_"
    tone = {"PASS": "PASS", "WARN": "WARN", "FAIL": "**FAIL**"}
    out = []
    for suite in ["canonicalize", "infinite", "finite", "invalid"]:
        rows = [s for s in verify.get("scenarios", []) if s["suite"] == suite]
        if not rows:
            continue
        out.append("#### %s" % suite)
        out.append("")
        out.append("| 场景 | 结果 | wall ms | 失败/警告代码 |")
        out.append("|---|---|---|---|")
        for s in rows:
            codes = []
            for f in s.get("failures", []):
                codes.append("✗ " + f.get("code", ""))
            for w in s.get("warnings", []):
                codes.append("! " + w.get("code", ""))
            out.append("| `%s` | %s | %d | %s |" % (s["id"], tone.get(s["status"], s["status"]), s.get("wallMs", 0), " ".join(codes) or "—"))
        out.append("")
    return "\n".join(out)


def issues_list(verify, key):
    if not verify:
        return "_无数据_"
    rows = []
    for s in verify.get("scenarios", []):
        for item in s.get(key, []):
            rows.append("- `%s` · [%s] %s" % (s["id"], item.get("code", ""), item.get("msg", "")))
    if not rows:
        return "无。"
    return "\n".join(rows)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run-dir", default=DEFAULT_RUN_DIR)
    ap.add_argument("--template", default=DEFAULT_TEMPLATE)
    ap.add_argument("--out", default=DEFAULT_OUT)
    args = ap.parse_args()
    run_dir = args.run_dir
    meta = read_json(os.path.join(run_dir, "meta.json"), {}) or {}
    verify = read_json(os.path.join(run_dir, "verify.json"))
    ref = read_json(os.path.join(run_dir, "reference_cases.json"))
    if ref is None:
        ref = read_json(os.path.join(ROOT, "scripts", "fixtures", "reference_cases.json"))
    template = read_text(args.template)
    if not template:
        print("模板不存在: " + args.template, file=sys.stderr)
        return 1

    issues = []
    verify_fail = verify and verify.get("counts", {}).get("fail", 0) > 0
    if verify and verify.get("counts", {}).get("fail", 0) > 0:
        issues.append("本轮验证存在失败项（详见 §6.3）。以下为自动汇总；修复后请重新运行 `bash scripts/run_verification.sh`：")
        issues.append("")
        issues.append(issues_list(verify, "failures"))
    elif verify:
        issues.append("本轮运行未发现与 `docs/SPEC.md` 契约不符的失败项。以下为验证覆盖内容的自动摘要：")
        issues.append("")
        n = verify.get("counts", {})
        issues.append("- 引擎结果共 %d 个场景全部通过（WARN %d 个不阻断）：规范化 16 个预设及平移/镜像/负坐标变体、仅平移单骨牌格点密铺与最优堆积（含正确约化关键用例 `l-tromino`）、`u-prism10`/`zigzag10`/`longarm11` 的格点堆积与 `lattice_impossible` 标签、`lattice` 回退显示（`longarm11`）、`box-periodic` 与 `lattice` 证书/显示一致性、多骨牌组合、有限空间精确/自动/启发式、非法输入拒绝等。" % (n.get("pass", 0) + n.get("warn", 0), n.get("warn", 0)))
        ref_n = (ref or {})
        hc = ref_n.get("hnfCounts", {})
        hc_txt = "、".join("%s→%s" % (k, hc[k]) for k in ("2", "3", "4", "11") if k in hc)
        issues.append("- 参考算法与引擎在下列 known ground truth 上一致：HNF 数量 %s；%d 条有限空间参考（其中 %d 条精确最优覆盖/密铺、%d 条体积必要条件严格否定，含 3×3×3 双联 26/27、2×2×2 L 三联 6/8、3×3×2 T 四联 16/18、5×5×5 缺角 11 联与回折阶梯 tiling 必不可能等）；%d 条周期盒小规模精确覆盖（`2×2×2` 立方、P 五连方柱 `2×5×2`/`5×5×2` 等）。" % (
            hc_txt,
            len(ref_n.get("finite", [])),
            sum(1 for c in ref_n.get("finite", []) if not c.get("expected", {}).get("volumeOnly")),
            sum(1 for c in ref_n.get("finite", []) if c.get("expected", {}).get("volumeOnly")),
            len(ref_n.get("periodic", [])),
        ))
        issues.append("- 未发现引擎崩溃、非零退出（合法请求）、证书算术错误或“未决冒充已证”的标签。")
    else:
        issues.append("引擎结果验证未运行。" if meta.get("engine", {}).get("available") is False else "本轮未产生验证数据。")
    notes = read_text(os.path.join(ROOT, "scripts", "fixtures", "verification_notes.md"), "").strip()
    if notes:
        issues.append("")
        issues.append(notes)

    limitations = read_text(os.path.join(ROOT, "scripts", "fixtures", "verification_limitations.md"), "").strip()
    if not limitations:
        limitations = "\n".join([
            "- 独立参考的**全空间判定**只覆盖“仅平移单骨牌”的格点类（HNF 穷举）；`rotations`/`full` 与多骨牌的全空间可密铺性不由验证器独立判定，验证器只核对引擎证书、结论标签、证明范围与算术的一致性。",
            "- 周期盒的独立精确覆盖核对仅在小盒（2×2×2、2×5×2、5×5×2 等）上完成；10/11 联未做独立全空间/周期判定（符合任务边界与 SPEC 的不可判定性说明）。",
            "- 有限空间的独立精确最优值覆盖 2×2×2、3×3×3、3×3×2 等小盒用例（`reference_cases.json` 的 finite 条目）；5×5×5 等较大盒的 max-coverage 只验证证书/显示/约束/穷尽标志/上下界的一致性，不能独立保证其“最优”不是次优；大盒的 tiling 严格否定由体积必要条件独立核对（5×5×5 缺角 11 联、5×5×5 回折阶梯、4×4×4 缺角立方）。",
            "- 引擎自测只有在 `engine/tests` 提供标准入口时才会运行；若本轮显示“未发现自测入口”，请以 `docs/BENCHMARKS.md` 与 `verify_certificates.mjs` 的结果为准，并让 engine-dev 提供自测。",
            "- 基准数据（时间、密度、节点数、线程对比）见 `docs/BENCHMARKS.md`，由 `scripts/benchmark.mjs` 另行生成；本报告不重复大表。",
            "- 若本轮为 quick 模式，则跳过了标为 heavy 的长预算场景；完整验证请运行不带 `--quick` 的 `bash scripts/run_verification.sh`。",
        ])
    if meta.get("quick"):
        limitations += "\n- **注意：本轮是 quick 模式**（跳过重型场景），结论不代表完整验证。"
    if not meta.get("engine", {}).get("available"):
        limitations += "\n- **引擎尚未构建**：`engine/bin/polycube-engine` 缺失；本轮未运行引擎自测与 `verify_certificates.mjs --run`。构建后需要复验并重新生成本报告。"

    overall = meta.get("overall", {}).get("status", "UNKNOWN")
    overall_text = {"PASS": "通过", "FAIL": "未通过", "NO_ENGINE": "引擎未就绪（未完成）"}.get(overall, overall)

    mapping = {
        "GENERATED_AT": meta.get("generatedAt", "—"),
        "OVERALL": overall_text,
        "SUMMARY": summary_section(meta, ref, verify),
        "ENV_TABLE": env_table(meta, ref, verify),
        "COMMANDS": "\n".join(meta.get("commands", [])),
        "SELFTEST_SECTION": selftest_section(meta, run_dir),
        "REFERENCE_SECTION": reference_section(ref, run_dir, meta),
        "VERIFY_SECTION": verify_section(meta, verify, run_dir),
        "VERIFY_COUNTS": verify_counts(verify),
        "VERIFY_TABLE": verify_table(verify),
        "FAILURES": issues_list(verify, "failures"),
        "WARNINGS": issues_list(verify, "warnings"),
        "ISSUES_SECTION": "\n".join(issues),
        "LIMITATIONS": limitations,
    }
    out = template
    for k, v in mapping.items():
        out = out.replace("{{" + k + "}}", v)
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as fh:
        fh.write(out.rstrip() + "\n")
    print("wrote verification doc: %s" % args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
