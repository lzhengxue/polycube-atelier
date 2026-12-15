#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""独立参考实现（reference_verify.py）· 三维多连骨牌研究台

本脚本完全独立于引擎实现，仅使用 Python 标准库，不调用引擎、不读取引擎源码。
用途：
  1. 按 docs/SPEC.md §2 的数学定义独立实现：48 变换、允许朝向、规范化、
     oneSidedId/freeId/chiral、HNF 枚举、格点密铺/最优格点堆积、§5.4 轴周期换算。
  2. 小盒有限空间的独立精确参考（带记忆化的 MRV 回溯，与验证器相互独立）。
  3. 小周期盒的独立精确覆盖（Algorithm-X 风格）核对典型可密铺形状。
  4. 生成 scripts/fixtures/reference_cases.json，供 verify_certificates.mjs
     与引擎结果比对；`--self-check` 校验已知数学常数与交叉核对目标。

实现要点（与 SPEC §2 一致）：
  * HNF 基 B = [[a,b,c],[0,d,e],[0,0,f]]，a,d,f>=1，0<=b<d，0<=c<f，0<=e<f，
    det = a*d*f；L = {u*row1+v*row2+w*row3}。
  * 正确约化：先用 row1 把 x 减到 [0,a)（同步更新 y,z），再用 row2 把 y 减到
    [0,d)（同步更新 z），最后用 row3 把 z 减到 [0,f)。所得 (x,y,z) 是 Z^3/L 的
    唯一代表元（盒子 [0,a)x[0,d)x[0,f)）。直接对各坐标取模不是陪集代表系。
  * 格点密铺：|A| = n = det L 且 A 的约化像两两不同（等价于双射）。
  * 最优格点堆积：从 D=|A| 起递增枚举全部指数 D 的 HNF，首个存在单射的 D 即
    D0；密度 = n/D0。

用法：
  python3 scripts/reference_verify.py                 # 重算并写 fixtures，打印摘要
  python3 scripts/reference_verify.py --self-check    # 只做自检
  python3 scripts/reference_verify.py --no-write      # 不写 fixtures
  python3 scripts/reference_verify.py --json          # 打印完整 JSON
"""

import argparse
import datetime
import hashlib
import itertools
import json
import math
import os
import sys
import time

# ----------------------------------------------------------------------------
# 基本工具：变换、规范化、朝向、签名
# ----------------------------------------------------------------------------

def _perm_sign(perm):
    inv = sum(1 for i in range(3) for j in range(i + 1, 3) if perm[i] > perm[j])
    return -1 if inv % 2 else 1


def _build_transforms():
    """返回 (rotations, full) 两个变换列表；变换为 (perm, signs)，
    作用：out[i] = signs[i] * v[perm[i]]。共 24 / 48 个。"""
    rotations, full = [], []
    for perm in itertools.permutations(range(3)):
        for signs in itertools.product((1, -1), repeat=3):
            det = _perm_sign(perm) * signs[0] * signs[1] * signs[2]
            t = (perm, signs)
            full.append(t)
            if det == 1:
                rotations.append(t)
    assert len(rotations) == 24 and len(full) == 48
    return rotations, full


ROTATIONS, FULL = _build_transforms()


def transform_cells(cells, t):
    perm, signs = t
    return [(signs[i] * c[perm[i]] for i in range(3)) for c in cells]


def normalize(cells):
    """整体平移使每轴最小值为 0，再按 (x,y,z) 数值字典序排序。返回 tuple。"""
    mn = [min(c[i] for c in cells) for i in range(3)]
    return tuple(sorted(tuple(int(c[i]) - mn[i] for i in range(3)) for c in cells))


def apply_transform(cells, t):
    perm, signs = t
    out = []
    for c in cells:
        out.append((signs[0] * c[perm[0]], signs[1] * c[perm[1]], signs[2] * c[perm[2]]))
    return normalize(out)


_ORIENT_CACHE = {}


def orientation_list(cells, symmetry):
    """允许朝向：对变换后规范化、去重、按规范化坐标列表数值字典序排序。"""
    cells = normalize(cells)
    key = (cells, symmetry)
    if key in _ORIENT_CACHE:
        return _ORIENT_CACHE[key]
    if symmetry == "translations":
        res = [cells]
    else:
        table = {"rotations": ROTATIONS, "full": FULL}[symmetry]
        res = sorted({apply_transform(cells, t) for t in table})
    _ORIENT_CACHE[key] = res
    return res


def tile_id(cells):
    return ";".join("%d,%d,%d" % c for c in cells)


def tile_id_of(cells):
    return tile_id(normalize(cells))


def adjacencies(cells):
    s = set(cells)
    adj = 0
    for (x, y, z) in s:
        if (x + 1, y, z) in s:
            adj += 1
        if (x, y + 1, z) in s:
            adj += 1
        if (x, y, z + 1) in s:
            adj += 1
    return adj


def is_face_connected(cells):
    s = set(cells)
    if not s:
        return False
    start = next(iter(s))
    seen = {start}
    stack = [start]
    while stack:
        x, y, z = stack.pop()
        for d in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)):
            q = (x + d[0], y + d[1], z + d[2])
            if q in s and q not in seen:
                seen.add(q)
                stack.append(q)
    return len(seen) == len(s)


def canonical_stats(cubes, tid="A", name=None):
    """独立计算 TileStats（docs/SPEC.md §5.1）。"""
    if not isinstance(cubes, list) or not cubes:
        raise ValueError("cubes 必须是非空数组")
    parsed = []
    for c in cubes:
        if not isinstance(c, (list, tuple)) or len(c) != 3:
            raise ValueError("cube 必须是三元组")
        if any(isinstance(v, bool) or not isinstance(v, int) for v in c):
            raise ValueError("cube 坐标必须是整数")
        parsed.append(tuple(c))
    if len(parsed) > 64:
        raise ValueError("volume > 64")
    if len(set(parsed)) != len(parsed):
        raise ValueError("重复立方体")
    if not is_face_connected(parsed):
        raise ValueError("非面连通")
    norm = normalize(parsed)
    bbox = [max(c[i] for c in norm) + 1 for i in range(3)]
    if max(bbox) > 24:
        raise ValueError("包围盒单边 > 24")
    full_orientations = orientation_list(norm, "full")
    rot_orientations = orientation_list(norm, "rotations")
    free_id = tile_id(full_orientations[0])
    one_sided_id = tile_id(rot_orientations[0])
    n = len(norm)
    adj = adjacencies(norm)
    stats = {
        "id": tid,
        "name": name if name is not None else tid,
        "valid": True,
        "volume": n,
        "bbox": bbox,
        "normalized": [list(c) for c in norm],
        "freeId": free_id,
        "oneSidedId": one_sided_id,
        "chiral": one_sided_id != free_id,
        "adjacencies": adj,
        "surfaceFaces": 6 * n - 2 * adj,
        "orientationCounts": {
            "translations": 1,
            "rotations": len(rot_orientations),
            "full": len(full_orientations),
        },
    }
    return stats


# ----------------------------------------------------------------------------
# HNF 枚举、约化、格点密铺/最优格点堆积
# ----------------------------------------------------------------------------

def hnf_count(D):
    """指数 D 的 HNF 数量：Σ_{a·d·f=D} d·f²（b∈[0,d), c∈[0,f), e∈[0,f)）。"""
    total = 0
    for a in range(1, D + 1):
        if D % a:
            continue
        rem = D // a
        for d in range(1, rem + 1):
            if rem % d:
                continue
            f = rem // d
            total += d * f * f
    return total


def hnf_bases(D):
    """枚举指数 D 的全部 HNF 基（顺序确定）。"""
    out = []
    for a in range(1, D + 1):
        if D % a:
            continue
        rem = D // a
        for d in range(1, rem + 1):
            if rem % d:
                continue
            f = rem // d
            for b in range(d):
                for c in range(f):
                    for e in range(f):
                        out.append(((a, b, c), (0, d, e), (0, 0, f)))
    return out


def reduce_hnf(p, B):
    """Z³/L -> [0,a)x[0,d)x[0,f) 的唯一代表元（顺序约化：row1, row2, row3）。"""
    (a, b, c), (_, d, e), (_, _, f) = B
    x, y, z = p
    u = x // a
    x -= u * a
    y -= u * b
    z -= u * c
    v = y // d
    y -= v * d
    z -= v * e
    w = z // f
    z -= w * f
    return (x, y, z)


def reduce_naive_wrong(p, B):
    """SPEC 旧括注的朴素坐标取模——仅用于自检中演示其错误，绝不用于判定。"""
    (a, _, _), (_, d, _), (_, _, f) = B
    return (p[0] % a, p[1] % d, p[2] % f)


def is_in_lattice(p, B):
    return reduce_hnf(p, B) == (0, 0, 0)


def lattice_injective(cells, B):
    """A 在 Z³/L 中的像是否单射（点到点不同代表元）。"""
    seen = set()
    for p in cells:
        r = reduce_hnf(p, B)
        if r in seen:
            return False
        seen.add(r)
    return True


def axis_periods(B):
    """§5.4：HNF 基的最小轴对齐周期 P=(p,q,r)，(p,0,0),(0,q,0),(0,0,r) ∈ L。"""
    (a, b, c), (_, d, e), (_, _, f) = B
    r = f
    q = d * f // math.gcd(e, f)
    g = math.gcd(c * d - b * e, d * f)
    A0 = d * f // g
    alpha = A0 * (d // math.gcd(d, A0 * b))
    p = a * alpha
    return (p, q, r)


def lattice_tiling_search(cells):
    """指数 n 的全部 HNF；返回全部合法密铺基及最小轴周期盒。"""
    cells = normalize(cells)
    n = len(cells)
    bases = [B for B in hnf_bases(n) if lattice_injective(cells, B)]
    total = hnf_count(n)
    periods = [axis_periods(B) for B in bases]
    min_period = min(periods, key=lambda P: (P[0] * P[1] * P[2], P)) if periods else None
    return {
        "n": n,
        "found": bool(bases),
        "baseCount": len(bases),
        "tested": total,
        "total": total,
        "bases": [basis_to_json(B) for B in bases],
        "periodBoxes": sorted(set(periods)),
        "minPeriodBox": list(min_period) if min_period else None,
    }


def lattice_packing_search(cells, max_det=None):
    """从 D=n 起递增枚举 HNF，找最小行列式 D0 的单射格点堆积。
    若 D=n 有合法基（格点密铺），最优堆积 det 即 n。"""
    cells = normalize(cells)
    n = len(cells)
    if max_det is None:
        max_det = max(48, min(192, 6 * n))
    tiling = lattice_tiling_search(cells)
    if tiling["found"]:
        bases = [json_to_basis(b) for b in tiling["bases"]]
        periods = [axis_periods(B) for B in bases]
        min_period = min(periods, key=lambda P: (P[0] * P[1] * P[2], P))
        return {
            "n": n,
            "maxDet": max_det,
            "tilingFound": True,
            "minDet": n,
            "densityPct": 100.0,
            "baseCountAtMinDet": len(bases),
            "basis": tiling["bases"][0],
            "minPeriodBox": list(min_period),
            "allBaseCountAtMinDetPeriodBoxes": sorted(set(periods)),
            "provenMinDetWithinMaxDet": True,
            "testedMatched": True,
            "tiling": tiling,
        }
    for D in range(n + 1, max_det + 1):
        bases = [B for B in hnf_bases(D) if lattice_injective(cells, B)]
        if bases:
            periods = [axis_periods(B) for B in bases]
            min_period = min(periods, key=lambda P: (P[0] * P[1] * P[2], P))
            return {
                "n": n,
                "maxDet": max_det,
                "tilingFound": False,
                "minDet": D,
                "densityPct": round(100.0 * n / D, 6),
                "baseCountAtMinDet": len(bases),
                "basis": basis_to_json(bases[0]),
                "minPeriodBox": list(min_period),
                "allBaseCountAtMinDetPeriodBoxes": sorted(set(periods)),
                "provenMinDetWithinMaxDet": True,
                # 已排除 D=n..D-1 的全部 HNF
                "exhaustedDetBelow": D,
                "tiling": tiling,
            }
    return {
        "n": n,
        "maxDet": max_det,
        "tilingFound": False,
        "minDet": None,
        "densityPct": None,
        "baseCountAtMinDet": 0,
        "basis": None,
        "minPeriodBox": None,
        "provenMinDetWithinMaxDet": False,
        "tiling": tiling,
        "note": "在 maxDet 范围内未找到任何单射格点；不能据此声称全局无格点堆积。",
    }


def basis_to_json(B):
    return [list(row) for row in B]


def json_to_basis(B):
    return tuple(tuple(row) for row in B)


# ----------------------------------------------------------------------------
# 小盒有限空间：独立精确参考（记忆化 MRV 回溯）
# ----------------------------------------------------------------------------

def _box_placements(box, tiles, symmetry, periodic=False):
    """生成合法放置 (type, mask)。
    periodic=False：锚点使整块落在盒内（有限盒）；
    periodic=True：每个朝向 × 所有平移，按盒各轴取模折叠后去重（周期盒，允许跨界）。"""
    X, Y, Z = box
    placements = []  # (type, mask)
    for ti, cubes in enumerate(tiles):
        cells = normalize(cubes)
        seen = set()
        for ori in orientation_list(cells, symmetry):
            if periodic:
                anchors = [(ax, ay, az) for ax in range(X) for ay in range(Y) for az in range(Z)]
            else:
                bx = [max(c[i] for c in ori) + 1 for i in range(3)]
                if bx[0] > X or bx[1] > Y or bx[2] > Z:
                    continue
                anchors = [(ax, ay, az)
                           for ax in range(X - bx[0] + 1)
                           for ay in range(Y - bx[1] + 1)
                           for az in range(Z - bx[2] + 1)]
            for ax, ay, az in anchors:
                mask = 0
                for c in ori:
                    x, y, z = c[0] + ax, c[1] + ay, c[2] + az
                    if periodic:
                        x %= X
                        y %= Y
                        z %= Z
                    idx = x + X * (y + Y * z)
                    mask |= 1 << idx
                if periodic and mask.bit_count() != len(cells):
                    # 周期折叠后同一块自身的立方体若占据同一格，则该放置不合法（自重叠）
                    continue
                if mask in seen:
                    continue
                seen.add(mask)
                placements.append((ti, mask))
    return placements


def solve_finite_reference(box, tiles, symmetry="full", min_counts=None, max_counts=None):
    """独立精确求 max-coverage 最优值（同时给出 tiling 是否存在）。
    状态 = (未决格集合 undec, 已用数量 used)。任取（MRV 的）未决格 c：
      * c 留空；
      * 用任一包含 c 且完全落在未决格内的合法放置覆盖 c。
    记忆化 + 最少数量可行剪枝；完全精确、不使用任何对称性破除。"""
    X, Y, Z = box
    N = X * Y * Z
    k = len(tiles)
    if min_counts is None:
        min_counts = [0] * k
    if max_counts is None:
        max_counts = [None] * k
    volumes = [len(normalize(t)) for t in tiles]
    placements = _box_placements(box, tiles, symmetry)
    by_cell = [[] for _ in range(N)]
    for ti, m in placements:
        mm = m
        while mm:
            lsb = mm & -mm
            c = lsb.bit_length() - 1
            mm ^= lsb
            by_cell[c].append((ti, m))
    full = (1 << N) - 1
    NEG = -10 ** 9
    memo = {}

    def dfs(undec, used):
        key = (undec, used)
        cached = memo.get(key)
        if cached is not None:
            return cached
        need_vol = 0
        for i in range(k):
            if used[i] < min_counts[i]:
                need_vol += (min_counts[i] - used[i]) * volumes[i]
        if undec.bit_count() < need_vol:
            memo[key] = (NEG, None)
            return NEG, None
        if undec == 0:
            ok = all(
                used[i] >= min_counts[i]
                and (max_counts[i] is None or used[i] <= max_counts[i])
                for i in range(k)
            )
            res = (0, used) if ok else (NEG, None)
            memo[key] = res
            return res
        # MRV：选可用放置最少的未决格
        best_opts = None
        best_bit = 0
        u = undec
        while u:
            lsb = u & -u
            c = lsb.bit_length() - 1
            u ^= lsb
            opts = []
            for ti, m in by_cell[c]:
                if (m & undec) == m and (max_counts[ti] is None or used[ti] < max_counts[ti]):
                    opts.append((ti, m))
            if best_opts is None or len(opts) < len(best_opts):
                best_opts = opts
                best_bit = lsb
                if not opts:
                    break
        # 分支 1：该格留空
        best = dfs(undec & ~best_bit, used)
        # 分支 2：用某放置覆盖该格
        for ti, m in best_opts:
            nu = list(used)
            nu[ti] += 1
            nu = tuple(nu)
            val, cu = dfs(undec & ~m, nu)
            if val > NEG // 2:
                val += m.bit_count()
                if val > best[0]:
                    best = (val, cu)
        memo[key] = best
        return best

    val, used = dfs(full, tuple([0] * k))
    max_covered = val if val > NEG // 2 else 0
    feasible = val > NEG // 2
    return {
        "maxCovered": max_covered,
        "tilingPossible": feasible and max_covered == N,
        "countsExample": list(used) if used is not None else None,
        "feasible": feasible,
        "states": len(memo),
        "placements": len(placements),
        "boxCells": N,
    }


# ----------------------------------------------------------------------------
# 周期盒：独立精确覆盖（仅判定给定小盒内是否存在完全密铺）
# ----------------------------------------------------------------------------

def solve_periodic_tiling_reference(box, tiles, symmetry="full", require_all_types=False):
    X, Y, Z = box
    N = X * Y * Z
    k = len(tiles)
    placements = _box_placements(box, tiles, symmetry, periodic=True)
    by_cell = [[] for _ in range(N)]
    for ti, m in placements:
        mm = m
        while mm:
            lsb = mm & -mm
            c = lsb.bit_length() - 1
            mm ^= lsb
            by_cell[c].append((ti, m))
    full = (1 << N) - 1
    memo = set()
    solution = []

    def dfs(undec, chosen):
        if undec == 0:
            if require_all_types:
                if len({ti for ti, _ in chosen}) < k:
                    return False
            solution[:] = list(chosen)
            return True
        if undec in memo:
            return False
        best = None
        u = undec
        while u:
            lsb = u & -u
            c = lsb.bit_length() - 1
            u ^= lsb
            opts = [(ti, m) for ti, m in by_cell[c] if (m & undec) == m]
            if best is None or len(opts) < len(best):
                best = opts
                if not opts:
                    break
        if not best:
            memo.add(undec)
            return False
        for ti, m in best:
            chosen.append((ti, m))
            if dfs(undec & ~m, chosen):
                return True
            chosen.pop()
        memo.add(undec)
        return False

    ok = dfs(full, [])
    counts = [0] * k
    for ti, _ in solution:
        counts[ti] += 1
    return {
        "tiling": ok,
        "pieceCount": len(solution),
        "counts": counts if ok else None,
        "placements": len(placements),
        "boxCells": N,
    }


def volume_tiling_possible(box_cells, volumes, min_counts, max_counts):
    """独立必要条件：盒体积能否表示为 Σ c_i·n_i，c_i ∈ [min_i, max_i]（max_i=None 不限）。
    返回 (possible, reason)。possible=False 是“不可能完全密铺”的严格证明（不依赖任何搜索）。"""
    k = len(volumes)
    memo = {}

    def go(i, rem):
        key = (i, rem)
        if key in memo:
            return memo[key]
        if i == k:
            res = (rem == 0)
            memo[key] = res
            return res
        lo = min_counts[i]
        hi = max_counts[i] if max_counts[i] is not None else rem // volumes[i]
        hi = min(hi, rem // volumes[i])
        ok = False
        for c in range(lo, hi + 1):
            if go(i + 1, rem - c * volumes[i]):
                ok = True
                break
        memo[key] = ok
        return ok

    possible = go(0, box_cells)
    if possible:
        return True, None
    vols = ", ".join(str(v) for v in volumes)
    cons = ", ".join(
        "[%s,%s]" % (min_counts[i], "∞" if max_counts[i] is None else max_counts[i])
        for i in range(k)
    )
    reason = "盒体积 %d 无法由骨牌体积 [%s] 在数量约束 (%s) 下组合得到" % (box_cells, vols, cons)
    return False, reason


# ----------------------------------------------------------------------------
# fixtures 构建
# ----------------------------------------------------------------------------

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PRESETS_PATH = os.path.join(PROJECT_ROOT, "shared", "presets.json")
FIXTURES_DIR = os.path.join(PROJECT_ROOT, "scripts", "fixtures")
DEFAULT_FIXTURE_PATH = os.path.join(FIXTURES_DIR, "reference_cases.json")

# 独立核对目标（来自 SPEC §12 与 lead 交叉核对，仅作 self-check 断言，不参与计算）
KNOWN_TILING_IDS = [
    "single", "domino", "bar4", "l-tromino", "square4", "t-tetromino",
    "cross7", "corner7", "chiral7", "cube8", "p-prism10", "notched11", "tower12",
]
KNOWN_PACKING_MIN_DET = {
    "u-prism10": 12,
    "zigzag10": 12,
    "longarm11": 13,
}


def load_presets(path=PRESETS_PATH):
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    presets = data["presets"]
    by_id = {p["id"]: p for p in presets}
    return data, presets, by_id


def _tile_entry(preset):
    return {
        "id": preset["id"],
        "name": preset.get("name", preset["id"]),
        "n": len(preset["cubes"]),
        "cubes": [list(c) for c in preset["cubes"]],
    }


def build_reference_cases(presets, by_id, include_lattice=True):
    cases = {
        "generator": "scripts/reference_verify.py",
        "version": 1,
        "generatedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "presetsFile": "shared/presets.json",
        "presetsSha256": hashlib.sha256(open(PRESETS_PATH, "rb").read()).hexdigest(),
        "method": {
            "canonical": "独立实现 24/48 有符号置换矩阵；规范化、去重、字典序排序；freeId/oneSidedId 取最小 idString；chiral=(oneSidedId!=freeId)。",
            "hnf": "枚举 a*d*f=D、0<=b<d、0<=c<f、0<=e<f 的全部 HNF；数量 Σ d·f²。",
            "latticeTiling": "det=n 的全部 HNF；按正确顺序约化定义 reduce(x,y,z)：先用 row1 化 x，再用 row2 化 y，最后 row3 化 z；A 的像两两不同即密铺。",
            "latticePacking": "从 D=n 起递增枚举全部指数 D 的 HNF，首个存在单射的 D 为最小行列式 D0；密度 n/D0。maxDet 默认 max(48,min(192,6n))。",
            "finite": "独立记忆化 MRV 回溯：状态 (未决格位掩码, 已用数量元组)；对选定未决格分支‘留空’或‘用包含它的放置覆盖’；最少数量可行剪枝；不使用对称性破除。",
            "periodic": "独立精确覆盖（MRV + 失败状态记忆）判定给定小周期盒内是否存在完全覆盖。",
        },
        "hnfCounts": {str(D): hnf_count(D) for D in (1, 2, 3, 4, 5, 7, 8, 10, 11, 12)},
        "canonical": [],
        "lattice": [],
        "finite": [],
        "periodic": [],
    }

    for p in presets:
        st = canonical_stats(p["cubes"], tid=p["id"], name=p.get("name", p["id"]))
        cases["canonical"].append({
            "id": p["id"],
            "name": p.get("name", p["id"]),
            "cubes": [list(c) for c in p["cubes"]],
            "expected": st,
            "method": "canonical_stats",
        })

    if include_lattice:
        for p in presets:
            cells = normalize(p["cubes"])
            n = len(cells)
            tiling = lattice_tiling_search(cells)
            pack = lattice_packing_search(cells)
            cases["lattice"].append({
                "id": p["id"],
                "n": n,
                "maxDet": pack["maxDet"],
                "expected": {
                    "tilingFound": tiling["found"],
                    "tilingBaseCount": tiling["baseCount"],
                    "tilingTested": tiling["tested"],
                    "tilingTotal": tiling["total"],
                    "tilingMinPeriodBox": tiling["minPeriodBox"],
                    "tilingPeriodBoxes": [list(x) for x in tiling["periodBoxes"]],
                    "packingMinDet": pack["minDet"],
                    "packingDensityPct": pack["densityPct"],
                    "packingMinPeriodBox": pack["minPeriodBox"],
                    "packingFound": pack["minDet"] is not None,
                },
                "method": "lattice_tiling_search + lattice_packing_search",
            })

    # ---- 小盒有限空间参考用例（SPEC §12.5 + 多骨牌组合约束） ----
    def tile_specs(ids):
        out = []
        for tid in ids:
            p = by_id[tid]
            out.append({"presetId": tid, "id": tid, "cubes": [list(c) for c in p["cubes"]]})
        return out

    finite_specs = [
        dict(id="f-2x2x2-single-tiling", box=[2, 2, 2], tiles=["single"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-2x2x2-single-maxcov", box=[2, 2, 2], tiles=["single"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-3x3x3-domino-tiling", box=[3, 3, 3], tiles=["domino"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-3x3x3-domino-maxcov", box=[3, 3, 3], tiles=["domino"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-3x3x3-domino-maxcov-translations", box=[3, 3, 3], tiles=["domino"], symmetry="translations",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-2x2x2-ltromino-maxcov", box=[2, 2, 2], tiles=["l-tromino"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-3x3x2-ttetromino-tiling", box=[3, 3, 2], tiles=["t-tetromino"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-3x3x2-ttetromino-maxcov", box=[3, 3, 2], tiles=["t-tetromino"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-2x2x2-single-domino-min11", box=[2, 2, 2], tiles=["single", "domino"], symmetry="full",
             minCounts=[1, 1], maxCounts=[None, None], requireAllTypes=True),
        dict(id="f-2x2x2-single-domino-max22", box=[2, 2, 2], tiles=["single", "domino"], symmetry="full",
             minCounts=[0, 0], maxCounts=[2, 2], requireAllTypes=False),
        dict(id="f-3x3x2-single-domino-ltromino-min111", box=[3, 3, 2],
             tiles=["single", "domino", "l-tromino"], symmetry="full",
             minCounts=[1, 1, 1], maxCounts=[None, None, None], requireAllTypes=True),
        dict(id="f-3x3x2-single-domino-ltromino-maxdom1", box=[3, 3, 2],
             tiles=["single", "domino", "l-tromino"], symmetry="full",
             minCounts=[1, 1, 1], maxCounts=[None, 1, None], requireAllTypes=True),
        dict(id="f-3x3x2-single-domino-min11", box=[3, 3, 2], tiles=["single", "domino"], symmetry="full",
             minCounts=[1, 1], maxCounts=[None, None], requireAllTypes=True),
        dict(id="f-1x1x1-domino-maxcov", box=[1, 1, 1], tiles=["domino"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-2x3x2-chiral7-maxcov", box=[2, 3, 2], tiles=["chiral7"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-2x2x2-domino-tiling", box=[2, 2, 2], tiles=["domino"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-3x3x2-ltromino-maxcov", box=[3, 3, 2], tiles=["l-tromino"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-3x3x2-single-domino-tiling", box=[3, 3, 2], tiles=["single", "domino"], symmetry="full",
             minCounts=[1, 1], maxCounts=[None, None], requireAllTypes=True),
        dict(id="f-3x3x2-single-domino-requireall", box=[3, 3, 2], tiles=["single", "domino"], symmetry="full",
             minCounts=[0, 0], maxCounts=[None, None], requireAllTypes=True),
        dict(id="f-3x3x3-ltromino-maxcov", box=[3, 3, 3], tiles=["l-tromino"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-2x2x2-ttetromino-maxcov", box=[2, 2, 2], tiles=["t-tetromino"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-3x3x2-square4-maxcov", box=[3, 3, 2], tiles=["square4"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-2x3x2-corner7-maxcov", box=[2, 3, 2], tiles=["corner7"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
    ]
    for spec in finite_specs:
        tiles = [by_id[t]["cubes"] for t in spec["tiles"]]
        ref = solve_finite_reference(
            tuple(spec["box"]), tiles, spec["symmetry"], spec["minCounts"], spec["maxCounts"]
        )
        case = {
            "id": spec["id"],
            "box": spec["box"],
            "tiles": tile_specs(spec["tiles"]),
            "symmetry": spec["symmetry"],
            "minCounts": spec["minCounts"],
            "maxCounts": spec["maxCounts"],
            "requireAllTypes": spec["requireAllTypes"],
            "expected": {
                "maxCovered": ref["maxCovered"],
                "tilingPossible": ref["tilingPossible"],
                "countsExample": ref["countsExample"],
                "boxCells": ref["boxCells"],
            },
            "method": "solve_finite_reference (memoized MRV backtracking); states=%d, placements=%d"
                      % (ref["states"], ref["placements"]),
        }
        cases["finite"].append(case)

    # ---- 体积必要条件（不搜索）：大盒的严格否定，如 5×5×5 与 4×4×4 ----
    volume_specs = [
        dict(id="f-5x5x5-notched11-tiling", box=[5, 5, 5], tiles=["notched11"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-5x5x5-zigzag10-tiling", box=[5, 5, 5], tiles=["zigzag10"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
        dict(id="f-4x4x4-corner7-tiling", box=[4, 4, 4], tiles=["corner7"], symmetry="full",
             minCounts=[0], maxCounts=[None], requireAllTypes=False),
    ]
    for spec in volume_specs:
        box_cells = spec["box"][0] * spec["box"][1] * spec["box"][2]
        volumes = [len(by_id[t]["cubes"]) for t in spec["tiles"]]
        minc = [max(spec["minCounts"][i], 1 if spec["requireAllTypes"] else 0) for i in range(len(volumes))]
        possible, reason = volume_tiling_possible(box_cells, volumes, minc, spec["maxCounts"])
        cases["finite"].append({
            "id": spec["id"],
            "box": spec["box"],
            "tiles": tile_specs(spec["tiles"]),
            "symmetry": spec["symmetry"],
            "minCounts": spec["minCounts"],
            "maxCounts": spec["maxCounts"],
            "requireAllTypes": spec["requireAllTypes"],
            "expected": {
                "maxCovered": None,
                "tilingPossible": bool(possible),
                "countsExample": None,
                "boxCells": box_cells,
                "volumeOnly": True,
                "tilingImpossibleReason": reason,
            },
            "method": "volume semigroup necessary condition (no search) — 严格否定，不依赖搜索",
        })

    # ---- 负坐标/平移输入：规范化后应与既有参考一致 ----
    shift = [(-5, 3, -7), (9, -2, 4)]
    shifted_tiles = []
    for i, tid in enumerate(["single", "domino"]):
        p = by_id[tid]
        d = shift[i]
        shifted_tiles.append({
            "presetId": tid, "id": tid,
            "cubes": [[c[0] + d[0], c[1] + d[1], c[2] + d[2]] for c in p["cubes"]],
        })
    ref_shift = solve_finite_reference((2, 2, 2), [by_id["single"]["cubes"], by_id["domino"]["cubes"]],
                                       "full", [1, 1], [None, None])
    cases["finite"].append({
        "id": "f-shifted-2x2x2-single-domino-min11",
        "box": [2, 2, 2],
        "tiles": shifted_tiles,
        "symmetry": "full",
        "minCounts": [1, 1],
        "maxCounts": [None, None],
        "requireAllTypes": True,
        "expected": {
            "maxCovered": ref_shift["maxCovered"],
            "tilingPossible": ref_shift["tilingPossible"],
            "countsExample": ref_shift["countsExample"],
            "boxCells": ref_shift["boxCells"],
            "shiftedInput": True,
        },
        "method": "solve_finite_reference (memoized MRV backtracking)；输入坐标为负/平移，验证规范化",
    })

    # ---- 周期盒小规模精确覆盖参考用例 ----
    periodic_specs = [
        dict(id="p-cube8-2x2x2", box=[2, 2, 2], tiles=["cube8"], symmetry="full"),
        dict(id="p-pprism10-2x5x2", box=[2, 5, 2], tiles=["p-prism10"], symmetry="full"),
        dict(id="p-pprism10-2x5x2-rotations", box=[2, 5, 2], tiles=["p-prism10"], symmetry="rotations"),
        dict(id="p-pprism10-2x5x2-translations", box=[2, 5, 2], tiles=["p-prism10"], symmetry="translations"),
        dict(id="p-pprism10-5x5x2", box=[5, 5, 2], tiles=["p-prism10"], symmetry="full"),
        dict(id="p-ltromino-2x2x2", box=[2, 2, 2], tiles=["l-tromino"], symmetry="full"),
        dict(id="p-square4-2x2x1", box=[2, 2, 1], tiles=["square4"], symmetry="full"),
        dict(id="p-domino-1x2x1", box=[1, 2, 1], tiles=["domino"], symmetry="full"),
        dict(id="p-single-1x1x1", box=[1, 1, 1], tiles=["single"], symmetry="full"),
    ]
    for spec in periodic_specs:
        tiles = [by_id[t]["cubes"] for t in spec["tiles"]]
        ref = solve_periodic_tiling_reference(tuple(spec["box"]), tiles, spec["symmetry"])
        cases["periodic"].append({
            "id": spec["id"],
            "box": spec["box"],
            "tiles": tile_specs(spec["tiles"]),
            "symmetry": spec["symmetry"],
            "requireAllTypes": False,
            "expected": {
                "tiling": ref["tiling"],
                "pieceCount": ref["pieceCount"] if ref["tiling"] else 0,
                "counts": ref["counts"],
                "boxCells": ref["boxCells"],
            },
            "method": "solve_periodic_tiling_reference; placements=%d" % ref["placements"],
        })
    return cases


# ----------------------------------------------------------------------------
# 自检
# ----------------------------------------------------------------------------

def self_check(verbose=True):
    """校验已知数学常数与交叉核对目标；返回 (ok, failures)。"""
    failures = []

    def check(name, cond, detail=""):
        if verbose:
            print(("  PASS " if cond else "  FAIL ") + name + ((" :: " + detail) if detail else ""))
        if not cond:
            failures.append((name, detail))

    print("[self-check] 1) HNF 计数公式 Σ_{a·d·f=D} d·f²")
    expected_counts = {1: 1, 2: 7, 3: 13, 4: 35, 11: 133}
    for D, want in expected_counts.items():
        got = hnf_count(D)
        check("hnf_count(%d)=%d (got %d)" % (D, want, got), got == want)
        check("hnf_bases(%d) 数量=%d" % (D, want), len(hnf_bases(D)) == want)

    print("[self-check] 2) 顺序约化 vs 朴素取模")
    B = ((1, 1, 0), (0, 2, 0), (0, 0, 2))
    # 合法密铺格：A={(0,0,0),(1,0,0)} 在正确约化下单射；朴素取模误判碰撞
    A_ok = [(0, 0, 0), (1, 0, 0)]
    check("B=[[1,1,0],[0,2,0],[0,0,2]] 对 A={(0,0,0),(1,0,0)} 正确约化单射",
          lattice_injective(A_ok, B) is True)
    naive_imgs = [reduce_naive_wrong(p, B) for p in A_ok]
    check("同一例朴素取模误判碰撞", len(set(naive_imgs)) < len(A_ok))
    # 假阳性：A={(0,0,0),(1,1,0),...}，朴素取模接受但真实碰撞
    A_bad = [(0, 0, 0), (1, 1, 0), (0, 0, 1), (1, 1, 1)]
    check("同一 B 对 A={(0,0,0),(1,1,0),(0,0,1),(1,1,1)} 正确约化碰撞",
          lattice_injective(A_bad, B) is False)
    check("(1,1,0) ∈ L 且 (0,0,0) 与 (1,1,0) 同陪集",
          is_in_lattice((1, 1, 0), B) and reduce_hnf((1, 1, 0), B) == reduce_hnf((0, 0, 0), B))
    # 轴周期公式抽查
    for Bt in (B, ((1, 0, 1), (0, 2, 1), (0, 0, 2)), ((2, 0, 0), (0, 2, 0), (0, 0, 2))):
        P = axis_periods(Bt)
        in_l = all(is_in_lattice(v, Bt) for v in ((P[0], 0, 0), (0, P[1], 0), (0, 0, P[2])))
        check("周期 P=%s 属于 L (B=%s)" % (P, basis_to_json(Bt)), in_l)
        # 最小性：任何更小正周期不成立（在 p,q,r 的素因子约简上检查）
        minimal = True
        for axis in range(3):
            for div in range(1, P[axis]):
                if P[axis] % div:
                    continue
                v = [0, 0, 0]
                v[axis] = div
                if is_in_lattice(tuple(v), Bt):
                    minimal = False
        check("周期 P=%s 在轴上最小" % (P,), minimal)

    print("[self-check] 3) 预设规范化与手性")
    _, presets, by_id = load_presets()
    check("预设数量 >= 15 (got %d)" % len(presets), len(presets) >= 15)
    if "chiral7" in by_id:
        st = canonical_stats(by_id["chiral7"]["cubes"], tid="chiral7")
        check("chiral7 chiral=true", st["chiral"] is True)
        check("chiral7 rotations=24, full=48",
              st["orientationCounts"]["rotations"] == 24 and st["orientationCounts"]["full"] == 48)
    for pid in ("p-prism10", "u-prism10", "zigzag10", "notched11", "longarm11", "chiral7"):
        if pid not in by_id:
            check("缺少预设 " + pid, False)
            continue
        st = canonical_stats(by_id[pid]["cubes"], tid=pid)
        check("%s n=%d 面连通/规范化有效" % (pid, st["volume"]),
              st["volume"] == len(by_id[pid]["cubes"]))

    print("[self-check] 4) 仅平移单骨牌格点结论（交叉核对 lead 清单）")
    for p in presets:
        cells = normalize(p["cubes"])
        pid = p["id"]
        til = lattice_tiling_search(cells)
        want_tiling = pid in KNOWN_TILING_IDS
        check("%s 格点密铺=%s (独立: %s, 基 %d/%d)" % (
            pid, want_tiling, til["found"], til["baseCount"], til["total"]),
            til["found"] == want_tiling)
        if pid in KNOWN_PACKING_MIN_DET:
            pack = lattice_packing_search(cells)
            check("%s 无格点密铺且最小格点堆积 det=%d (独立: %s, %.4f%%)" % (
                pid, KNOWN_PACKING_MIN_DET[pid], pack["minDet"], pack["densityPct"] or 0),
                pack["minDet"] == KNOWN_PACKING_MIN_DET[pid] and not til["found"])

    print("[self-check] 5) 小盒有限空间已知最优值")
    known_finite = [
        ([2, 2, 2], ["single"], "full", [0], [None], 8, True),
        ([3, 3, 3], ["domino"], "full", [0], [None], 26, False),
        ([3, 3, 3], ["domino"], "translations", [0], [None], 18, False),
        ([2, 2, 2], ["l-tromino"], "full", [0], [None], 6, False),
        ([3, 3, 2], ["t-tetromino"], "full", [0], [None], 16, False),
        ([2, 2, 2], ["single", "domino"], "full", [1, 1], [None, None], 8, True),
        ([2, 2, 2], ["single", "domino"], "full", [0, 0], [2, 2], 6, False),
        ([3, 3, 2], ["single", "domino", "l-tromino"], "full", [1, 1, 1], [None, None, None], 18, True),
        ([3, 3, 2], ["single", "domino", "l-tromino"], "full", [1, 1, 1], [None, 1, None], 18, True),
        ([1, 1, 1], ["domino"], "full", [0], [None], 0, False),
    ]
    for box, tids, sym, mn, mx, want, want_tiling in known_finite:
        ref = solve_finite_reference(tuple(box), [by_id[t]["cubes"] for t in tids], sym, mn, mx)
        check("box=%s tiles=%s sym=%s min=%s max=%s -> maxCov=%d tiling=%s (独立: %d/%s)" % (
            box, tids, sym, mn, mx, want, want_tiling, ref["maxCovered"], ref["tilingPossible"]),
            ref["maxCovered"] == want and ref["tilingPossible"] == want_tiling)

    print("[self-check] 6) 周期盒精确覆盖已知用例")
    for box, tids, sym, want in [
        ([2, 2, 2], ["cube8"], "full", True),
        ([2, 5, 2], ["p-prism10"], "full", True),
        ([2, 5, 2], ["p-prism10"], "rotations", True),
        ([2, 5, 2], ["p-prism10"], "translations", False),
        ([5, 5, 2], ["p-prism10"], "full", True),
        ([2, 2, 2], ["l-tromino"], "full", False),
        ([2, 2, 1], ["square4"], "full", True),
    ]:
        ref = solve_periodic_tiling_reference(tuple(box), [by_id[t]["cubes"] for t in tids], sym)
        check("periodic box=%s tiles=%s sym=%s tiling=%s (独立: %s)" % (
            box, tids, sym, want, ref["tiling"]), ref["tiling"] == want)

    if verbose:
        print("[self-check] %s (%d failures)" % ("OK" if not failures else "FAILED", len(failures)))
    return (not failures), failures


# ----------------------------------------------------------------------------
# CLI
# ----------------------------------------------------------------------------

def summary(cases):
    print("=" * 78)
    print("独立参考结果摘要（reference_verify.py）")
    print("=" * 78)
    print("HNF 计数: " + ", ".join("n=%s→%s" % (k, v) for k, v in cases["hnfCounts"].items()))
    print("\n[仅平移单骨牌 · 格点结论]")
    print("%-12s %4s %8s %8s %10s %8s %-16s" % (
        "preset", "n", "tiling?", "bases", "detPack", "density%", "minPeriodBox"))
    for c in cases["lattice"]:
        e = c["expected"]
        print("%-12s %4d %8s %8s %10s %8s %-16s" % (
            c["id"], c["n"], "yes" if e["tilingFound"] else "no",
            "%d/%d" % (e["tilingBaseCount"], e["tilingTotal"]),
            e["packingMinDet"], ("%.4f" % e["packingDensityPct"]) if e["packingDensityPct"] is not None else "-",
            str(e["packingMinPeriodBox"])))
    print("\n[小盒有限空间 · 独立精确参考]")
    print("%-42s %-12s %6s %7s %8s %-12s" % ("case", "box", "maxCov", "tiling", "boxCells", "counts"))
    for c in cases["finite"]:
        e = c["expected"]
        print("%-42s %-12s %6s %7s %8d %-12s" % (
            c["id"], "x".join(map(str, c["box"])),
            e["maxCovered"] if e["maxCovered"] is not None else "—", e["tilingPossible"],
            e["boxCells"], e["countsExample"]))
    print("\n[周期盒精确覆盖 · 独立参考]")
    for c in cases["periodic"]:
        e = c["expected"]
        print("%-36s box=%-10s tiles=%-10s sym=%-12s tiling=%s pieces=%s" % (
            c["id"], "x".join(map(str, c["box"])), ",".join(t["presetId"] for t in c["tiles"]),
            c["symmetry"], e["tiling"], e["pieceCount"]))
    print("\n[规范化] %d 个预设；手性预设: %s" % (
        len(cases["canonical"]),
        ", ".join(c["id"] for c in cases["canonical"] if c["expected"]["chiral"]) or "(none)"))
    print("=" * 78)


def main(argv=None):
    ap = argparse.ArgumentParser(description="独立参考算法（不调用引擎）")
    ap.add_argument("--emit-fixtures", nargs="?", const=DEFAULT_FIXTURE_PATH, default=None,
                    help="生成 fixtures JSON（默认路径 scripts/fixtures/reference_cases.json）")
    ap.add_argument("--no-write", action="store_true", help="不写 fixtures（等价于不传 --emit-fixtures 且不默认写入）")
    ap.add_argument("--self-check", action="store_true", help="只运行自检")
    ap.add_argument("--json", action="store_true", help="打印完整 JSON")
    ap.add_argument("--summary", action="store_true", help="打印摘要（默认行为）")
    ap.add_argument("--skip-lattice", action="store_true", help="跳过格点参考（调试用）")
    args = ap.parse_args(argv)

    if args.self_check and not (args.emit_fixtures or args.json or args.summary):
        ok, failures = self_check()
        return 0 if ok else 1

    _, presets, by_id = load_presets()
    t0 = time.time()
    cases = build_reference_cases(presets, by_id, include_lattice=not args.skip_lattice)
    cases["computeSeconds"] = round(time.time() - t0, 3)

    if args.emit_fixtures or (not args.no_write and not args.json and not args.summary):
        out_path = args.emit_fixtures or DEFAULT_FIXTURE_PATH
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        with open(out_path, "w", encoding="utf-8") as fh:
            json.dump(cases, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        print("wrote fixtures: %s (%d bytes)" % (out_path, os.path.getsize(out_path)))

    if args.json:
        print(json.dumps(cases, ensure_ascii=False, indent=2))
    elif args.summary or not args.no_write:
        summary(cases)

    if args.self_check:
        ok, failures = self_check()
        if not ok:
            print("SELF-CHECK FAILED: %d" % len(failures))
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
