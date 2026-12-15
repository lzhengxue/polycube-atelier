#!/usr/bin/env python3
"""Engine self-tests for polycube-engine (SPEC §12 core cases).

Usage: python3 engine/tests/run_tests.py [--filter SUBSTR]
Runs the built binary engine/bin/polycube-engine and independently verifies
canonicalization, lattice certificates, periodic-box certificates, finite-box
certificates, verdict/proof semantics, progress/phase NDJSON events and soft
timeouts.
"""
import itertools
import json
import os
import subprocess
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
ENGINE = os.path.join(ROOT, "engine", "bin", "polycube-engine")
PRESETS = {p["id"]: p for p in json.load(open(os.path.join(ROOT, "shared", "presets.json")))["presets"]}

TESTS = []


def test(fn):
    TESTS.append(fn)
    return fn


class CheckError(Exception):
    pass


def need(cond, msg):
    if not cond:
        raise CheckError(msg)


def approx(a, b, eps=1e-3):
    return abs(a - b) <= eps


# ---------------- independent geometry ----------------
def signed_perms():
    out = []
    for perm in itertools.permutations(range(3)):
        inv = sum(1 for i in range(3) for j in range(i + 1, 3) if perm[i] > perm[j])
        for signs in itertools.product((1, -1), repeat=3):
            det = (1 if inv % 2 == 0 else -1) * signs[0] * signs[1] * signs[2]
            out.append((perm, signs, det))
    return out


MATS = signed_perms()


def norm(cells):
    cells = list(cells)
    mn = [min(c[i] for c in cells) for i in range(3)]
    return tuple(sorted((c[0] - mn[0], c[1] - mn[1], c[2] - mn[2]) for c in cells))


def transform(cells, perm, signs):
    return tuple((signs[0] * c[perm[0]], signs[1] * c[perm[1]], signs[2] * c[perm[2]]) for c in cells)


def ori_set(cells, sym):
    cells = [tuple(c) for c in cells]
    out = set()
    for perm, signs, det in MATS:
        if sym == "translations":
            if perm != (0, 1, 2) or signs != (1, 1, 1):
                continue
        elif sym == "rotations":
            if det != 1:
                continue
        out.add(norm(transform(cells, perm, signs)))
    return out


def id_string(cells):
    return ";".join("%d,%d,%d" % (c[0], c[1], c[2]) for c in cells)


def independent_tile(cubes):
    cells = [tuple(c) for c in cubes]
    n = len(cells)
    nc = norm(cells)
    cs = set(cells)
    adj = 0
    for c in cells:
        for d in ((1, 0, 0), (0, 1, 0), (0, 0, 1)):
            if (c[0] + d[0], c[1] + d[1], c[2] + d[2]) in cs:
                adj += 1
    bbox = [max(c[i] for c in cells) - min(c[i] for c in cells) + 1 for i in range(3)]
    ones = ori_set(cells, "rotations")
    full = ori_set(cells, "full")
    one_sided = min(ones)
    free = min(full)
    return {
        "volume": n,
        "bbox": bbox,
        "normalized": [list(c) for c in nc],
        "freeId": id_string(free),
        "oneSidedId": id_string(one_sided),
        "chiral": id_string(one_sided) != id_string(free),
        "adjacencies": adj,
        "surfaceFaces": 6 * n - 2 * adj,
        "orientationCounts": {"translations": 1, "rotations": len(ones), "full": len(full)},
    }


def reduce_code(basis, p):
    (a, b, c) = basis[0]
    (d, e) = basis[1][1], basis[1][2]
    f = basis[2][2]
    k1 = p[0] // a
    x1 = p[0] - k1 * a
    y1 = p[1] - k1 * b
    z1 = p[2] - k1 * c
    k2 = y1 // d
    y2 = y1 - k2 * d
    z2 = z1 - k2 * e
    k3 = z2 // f
    z3 = z2 - k3 * f
    return x1 + a * (y2 + d * z3)


def hnf_count(D):
    total = 0
    for a in range(1, D + 1):
        if D % a:
            continue
        rest = D // a
        for d in range(1, rest + 1):
            if rest % d:
                continue
            f = rest // d
            total += d * f * f
    return total


def periodic_candidate_count(tiles, sym, budget, require_all):
    """Independent count of axis-aligned periodic boxes per SPEC §3 rules."""
    vols = [len(t["cubes"]) if isinstance(t, dict) else t for t in tiles]
    T = len(vols)
    # semigroup over tile volumes
    sg = [False] * (budget + 1)
    sg[0] = True
    for s in range(budget + 1):
        if not sg[s]:
            continue
        for v in vols:
            if s + v <= budget:
                sg[s + v] = True
    sumN = sum(vols)

    def feasible(D):
        if T == 1:
            return D % vols[0] == 0 and D >= vols[0]
        if require_all:
            return D >= sumN and sg[D - sumN]
        return sg[D]

    cnt = 0
    b = budget
    for x in range(1, b + 1):
        for y in range(1, b // x + 1):
            for z in range(1, b // (x * y) + 1):
                if sym != "translations" and not (x <= y <= z):
                    continue
                if feasible(x * y * z):
                    cnt += 1
    return cnt


# ---------------- process helpers ----------------
def run_engine(request, timeout=60, argv=None):
    if argv is None:
        argv = [ENGINE, "run"]
    data = None if request is None else json.dumps(request)
    t0 = time.time()
    p = subprocess.run(arr := argv, input=data, capture_output=True, text=True, timeout=timeout)
    dt = time.time() - t0
    events = []
    if argv and argv[-1] == "run":
        for line in p.stdout.splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                events.append(json.loads(line))
            except Exception as e:
                raise CheckError("stdout 非 NDJSON 行: %r (%s)" % (line[:120], e))
    return p.returncode, dt, events, p


def engine_run(request, timeout=60, expect_rc=0):
    rc, dt, events, p = run_engine(request, timeout)
    if expect_rc is not None:
        need(rc == expect_rc, "退出码 %s != %s；stderr=%r" % (rc, expect_rc, p.stderr[-300:]))
    results = [e for e in events if e.get("type") == "result"]
    need(len(results) <= 1, "出现多个 result 事件")
    need(events and events[-1].get("type") == "result", "result 事件必须是最后一行")
    result = results[0]["result"] if results else None
    return result, events, dt, p


def engine_result(request, timeout=60):
    return engine_run(request, timeout)[0]


def engine_error(request, timeout=20):
    rc, dt, events, p = run_engine(request, timeout)
    need(rc != 0, "非法输入应以非 0 退出")
    errs = [e for e in events if e.get("type") == "error"]
    need(len(errs) == 1, "非法输入应输出一个 error 事件")
    need(errs[0].get("code") == "INVALID_INPUT", "error.code 应为 INVALID_INPUT，实际 %r" % errs[0].get("code"))
    need(not any(e.get("type") == "result" for e in events), "非法输入不应输出 result")
    need(isinstance(errs[0].get("message"), str) and errs[0]["message"], "error.message 应为非空字符串")
    return errs[0]


def pct_str(v):
    return v


# ---------------- certificate verification ----------------
def verify_lattice_cert(result, cert, display, label, period_box):
    tiles = result["tiles"]
    n = tiles[0]["volume"]
    need(cert["symmetry"] == "translations", label + ": lattice cert symmetry")
    basis = cert["basis"]
    need(isinstance(basis, list) and len(basis) == 3, label + ": basis shape")
    a, b, c = basis[0]
    need(basis[1][0] == 0 and basis[2][0] == 0 and basis[2][1] == 0, label + ": basis not triangular")
    d, e = basis[1][1], basis[1][2]
    f = basis[2][2]
    need(a >= 1 and d >= 1 and f >= 1 and 0 <= b < d and 0 <= e < f and 0 <= c < f, label + ": HNF ranges")
    det = a * d * f
    need(cert["det"] == det, label + ": det")
    kind = cert["kind"]
    need(kind in ("lattice-tiling", "lattice-packing"), label + ": kind")
    need(cert["tiling"] == (kind == "lattice-tiling"), label + ": tiling flag")
    need(cert["tiling"] == (det == n), label + ": tiling iff det==n")
    need(cert["coveredCells"] == n and cert["cellCount"] == det and cert["cellsCounted"] == n, label + ": counts")
    need(cert["box"] is None and cert["period"] is None, label + ": box/period null")
    norm_tile = norm([tuple(x) for x in tiles[0]["normalized"]])
    need(len(cert["pieces"]) == 1, label + ": lattice cert one piece")
    p = cert["pieces"][0]
    need(p["type"] == 0 and p["orientation"] == 0 and p["anchor"] == [0, 0, 0], label + ": lattice piece meta")
    cells = tuple(sorted(tuple(x) for x in p["cells"]))
    need(cells == norm_tile, label + ": lattice piece cells = normalized tile")
    codes = [reduce_code(basis, x) for x in cells]
    need(len(set(codes)) == n, label + ": lattice not injective")
    if kind == "lattice-tiling":
        need(len(set(codes)) == det, label + ": lattice tiling must be bijective")
    need(period_box is not None and len(period_box) == 3, label + ": periodBox missing")
    need(reduce_code(basis, (period_box[0], 0, 0)) == 0, label + ": (p,0,0) not in L")
    need(reduce_code(basis, (0, period_box[1], 0)) == 0, label + ": (0,q,0) not in L")
    need(reduce_code(basis, (0, 0, period_box[2])) == 0, label + ": (0,0,r) not in L")
    # display
    need(isinstance(display, dict), label + ": missing display")
    if display["kind"] == "lattice":
        need(display["size"] is None and display["wrapped"] is False and display["periodic"] is True, label + ": lattice display flags")
        need(display["basis"] == basis, label + ": lattice display basis")
        need(display["cellCount"] == det and display["coveredCount"] == 8 * n, label + ": lattice display counts")
        need(len(display["pieces"]) == 8, label + ": lattice display 8 pieces")
        centers = set()
        for pc in display["pieces"]:
            cs = tuple(sorted(tuple(x) for x in pc["cells"]))
            an = tuple(pc["anchor"])
            need(cs == tuple(sorted((an[0] + x, an[1] + y, an[2] + z) for x, y, z in norm_tile)), label + ": lattice fallback cells")
            need(norm(cs) == norm_tile, label + ": lattice fallback shape")
            centers.add(an)
        expected = set()
        for u in (0, 1):
            for v in (0, 1):
                for w in (0, 1):
                    expected.add((u * basis[0][0] + v * basis[1][0] + w * basis[2][0],
                                  u * basis[0][1] + v * basis[1][1] + w * basis[2][1],
                                  u * basis[0][2] + v * basis[1][2] + w * basis[2][2]))
        need(centers == expected, label + ": lattice fallback centers")
        return
    need(display["kind"] == "box", label + ": lattice display kind")
    need(display["size"] == period_box, label + ": lattice box display size should equal periodBox")
    Lx, Ly, Lz = period_box
    pqr = Lx * Ly * Lz
    need(pqr <= 1600, label + ": wrapped lattice display used for pqr>1600")
    need(display["wrapped"] is True and display["periodic"] is True and display["basis"] is None, label + ": lattice box display flags")
    need(display["cellCount"] == pqr, label + ": lattice box display cellCount")
    need(len(display["pieces"]) == pqr // det, label + ": lattice box display center count")
    covered = set()
    total = 0
    for pc in display["pieces"]:
        cs = tuple(sorted(tuple(x) for x in pc["cells"]))
        an = tuple(pc["anchor"])
        need(0 <= an[0] < Lx and 0 <= an[1] < Ly and 0 <= an[2] < Lz, label + ": lattice box anchor out of P")
        need(reduce_code(basis, an) == 0, label + ": lattice box anchor not a lattice point")
        expected = tuple(sorted(((an[0] + x) % Lx, (an[1] + y) % Ly, (an[2] + z) % Lz) for x, y, z in norm_tile))
        need(cs == expected, label + ": lattice box piece folded cells")
        for q in cs:
            need(q not in covered, label + ": lattice box display overlap")
            covered.add(q)
        total += len(cs)
    need(display["coveredCount"] == total, label + ": lattice box display coveredCount")
    if kind == "lattice-tiling":
        need(total == pqr, label + ": lattice tiling display must cover P box")


def verify_box_cert(result, cert, display, label, constraints=None):
    tiles = result["tiles"]
    sym = result["symmetry"]
    T = len(tiles)
    norms = [norm([tuple(x) for x in t["normalized"]]) for t in tiles]
    oris = [ori_set(norms[i], sym) for i in range(T)]
    kind = cert["kind"]
    need(kind in ("box-periodic", "finite-box"), label + ": kind")
    periodic = kind == "box-periodic"
    need(cert["symmetry"] == sym, label + ": symmetry")
    need(cert["periodic"] == periodic, label + ": periodic flag")
    if periodic:
        dims = cert["period"]
        need(cert["box"] is None, label + ": box must be null for periodic cert")
    else:
        dims = cert["box"]
        need(cert["period"] is None, label + ": period must be null for finite cert")
    need(isinstance(dims, list) and len(dims) == 3 and all(isinstance(v, int) and v >= 1 for v in dims), label + ": dims")
    D = dims[0] * dims[1] * dims[2]
    need(cert["basis"] is None and cert["det"] is None, label + ": basis/det null for box cert")
    covered = set()
    total = 0
    counts = [0] * T
    folded_pieces = []
    for pc in cert["pieces"]:
        t = pc["type"]
        need(isinstance(t, int) and 0 <= t < T, label + ": piece type range")
        cells = [tuple(x) for x in pc["cells"]]
        need(len(cells) == tiles[t]["volume"], label + ": piece cell count != tile volume")
        need(norm(cells) in oris[t], label + ": piece shape is not an allowed orientation")
        mn = (min(c[0] for c in cells), min(c[1] for c in cells), min(c[2] for c in cells))
        need(pc["anchor"] == list(mn), label + ": anchor must equal min corner of cells")
        counts[t] += 1
        total += len(cells)
        folded = []
        for x, y, z in cells:
            if periodic:
                q = (x % dims[0], y % dims[1], z % dims[2])
            else:
                need(0 <= x < dims[0] and 0 <= y < dims[1] and 0 <= z < dims[2], label + ": finite cell outside box")
                q = (x, y, z)
            need(q not in covered, label + ": overlapping pieces in certificate")
            covered.add(q)
            folded.append(q)
        folded_pieces.append((t, pc["orientation"], tuple(pc["anchor"]), tuple(sorted(folded))))
    need(cert["cellsCounted"] == total, label + ": cellsCounted")
    need(cert["coveredCells"] == len(covered), label + ": coveredCells")
    need(cert["cellCount"] == D, label + ": cellCount")
    need(cert["tiling"] == (len(covered) == D), label + ": tiling flag")
    if constraints:
        minc = constraints.get("min")
        maxc = constraints.get("max")
        enforce_min = constraints.get("enforceMin", True)
        req_all = constraints.get("requireAll", False)
        if maxc is not None:
            for i in range(T):
                if maxc[i] is not None:
                    need(counts[i] <= maxc[i], label + ": maxCounts violated (%d > %d)" % (counts[i], maxc[i]))
        if enforce_min and minc is not None:
            for i in range(T):
                need(counts[i] >= minc[i], label + ": minCounts violated (%d < %d)" % (counts[i], minc[i]))
        if req_all:
            for i in range(T):
                need(counts[i] >= 1, label + ": requireAllTypes violated for type %d" % i)
        if periodic and req_all:
            for i in range(T):
                need(counts[i] >= 1, label + ": requireAllTypes violated for type %d" % i)
    # display
    need(isinstance(display, dict), label + ": missing display")
    need(display["kind"] == "box", label + ": display kind")
    need(display["size"] == dims, label + ": display size")
    need(display["wrapped"] is True, label + ": display wrapped")
    need(display["periodic"] == periodic, label + ": display periodic")
    need(display["basis"] is None, label + ": display basis null")
    need(display["cellCount"] == D, label + ": display cellCount")
    need(display["coveredCount"] == cert["coveredCells"], label + ": display coveredCount")
    need(len(display["pieces"]) == len(cert["pieces"]), label + ": display piece count")
    need(len(display["pieces"]) == len(folded_pieces), label + ": display piece count 2")
    avail = list(folded_pieces)
    for pc in display["pieces"]:
        cells = [tuple(x) for x in pc["cells"]]
        need(cells == sorted(cells), label + ": display cells must be sorted")
        need(pc["label"] == tiles[pc["type"]]["id"], label + ": display label")
        key = (pc["type"], pc["orientation"], tuple(pc["anchor"]), tuple(cells))
        need(key in avail, label + ": display piece does not match folded certificate piece")
        avail.remove(key)
        for x, y, z in cells:
            need(0 <= x < dims[0] and 0 <= y < dims[1] and 0 <= z < dims[2], label + ": display cell outside box")
    need(not avail, label + ": unmatched certificate pieces")


def verify_display_only(result, display, label):
    """Validate a progress display (box, possibly partial packing/tiling)."""
    if display is None:
        return
    need(isinstance(display, dict) and display.get("kind") == "box", label + ": display kind")
    dims = display["size"]
    need(isinstance(dims, list) and len(dims) == 3 and all(isinstance(v, int) and v >= 1 for v in dims), label + ": size")
    Lx, Ly, Lz = dims
    D = Lx * Ly * Lz
    need(display["cellCount"] == D, label + ": cellCount")
    need(display["wrapped"] is True, label + ": wrapped")
    need(isinstance(display["periodic"], bool), label + ": periodic flag")
    need(display["basis"] is None, label + ": basis")
    tiles = result["tiles"]
    sym = result["symmetry"]
    ori_lists = [sorted(ori_set(norm([tuple(c) for c in t["normalized"]]), sym)) for t in tiles]
    periodic = display["periodic"]
    seen = set()
    total = 0
    for pc in display["pieces"]:
        t = pc["type"]
        cells = [tuple(x) for x in pc["cells"]]
        need(cells == sorted(cells), label + ": display cells sorted")
        need(0 <= pc["orientation"] < len(ori_lists[t]), label + ": display orientation range")
        shape = ori_lists[t][pc["orientation"]]
        an = pc["anchor"]
        if periodic:
            expected = sorted(((an[0] + x) % Lx, (an[1] + y) % Ly, (an[2] + z) % Lz) for x, y, z in shape)
        else:
            expected = sorted((an[0] + x, an[1] + y, an[2] + z) for x, y, z in shape)
        need(cells == expected, label + ": display piece does not match orientation+anchor")
        for q in cells:
            need(0 <= q[0] < Lx and 0 <= q[1] < Ly and 0 <= q[2] < Lz, label + ": display cell range")
            need(q not in seen, label + ": display overlap")
            seen.add(q)
        total += len(cells)
    need(display["coveredCount"] == total, label + ": display coveredCount != unique cells")
    need(display["coveredCount"] == len(seen), label + ": display coveredCount mismatch")


def verify_infinite_result(result, request, label, verify_density=True):
    params = request["params"]
    tiles_in = params["tiles"]
    T = len(tiles_in)
    sym = params.get("symmetry", "full")
    require_all = params.get("requireAllTypes", T > 1) if T > 1 else False
    need(result["kind"] == "infinite", label + ": kind")
    need(result["symmetry"] == sym, label + ": symmetry echo")
    need(result["strategy"] == params.get("strategy", "auto"), label + ": strategy echo")
    need(len(result["tiles"]) == T, label + ": tiles count")
    # tiling object
    t = result["tiling"]
    if t["found"]:
        need(t["certificate"] is not None and t["display"] is not None, label + ": tiling found needs cert+display")
        cert = t["certificate"]
        need(sum(t["counts"]) == t["copies"], label + ": tiling counts/copies")
        need(len(t["counts"]) == T, label + ": tiling counts length")
        if cert["kind"] == "lattice-tiling":
            need(t["method"] == "lattice-tiling", label + ": lattice-tiling method")
            need(t["period"] is None, label + ": lattice tiling period must be null")
            verify_lattice_cert(result, cert, t["display"], label + ".tiling", result["latticeTiling"]["periodBox"])
        else:
            need(cert["kind"] == "box-periodic", label + ": tiling cert kind")
            need(t["method"] in ("heuristic", "periodic-exact"), label + ": box tiling method")
            need(t["period"] == cert["period"], label + ": tiling period != cert period")
            need(cert["tiling"] is True, label + ": tiling cert tiling flag")
            verify_box_cert(result, cert, t["display"], label + ".tiling", {"requireAll": require_all, "enforceMin": False})
    else:
        need(t["certificate"] is None and t["display"] is None and t["method"] is None, label + ": tiling found=false must have null cert/display/method")
        need(t["copies"] == 0, label + ": tiling copies")
    # density
    d = result["density"]
    if d["certificate"] is not None:
        cert = d["certificate"]
        need(d["display"] is not None, label + ": density display missing")
        if cert["kind"] in ("lattice-tiling", "lattice-packing"):
            pb = result["latticeTiling"]["periodBox"] if cert["kind"] == "lattice-tiling" else result["latticePacking"]["periodBox"]
            verify_lattice_cert(result, cert, d["display"], label + ".density", pb)
            n = result["tiles"][0]["volume"]
            need(d["coveredCells"] == n and d["periodCells"] == cert["det"], label + ": lattice density counts")
            need(approx(d["percent"], n * 100.0 / cert["det"], 2e-3), label + ": lattice density pct")
            need(d["fraction"] == "%d/%d" % (n, cert["det"]), label + ": lattice density fraction")
            need(d["period"] is None, label + ": lattice density period must be null")
            if cert["kind"] == "lattice-packing":
                need(d["optimality"] == ("proven-lattice" if result["latticePacking"]["provenOptimal"] else "best-found"), label + ": lattice-packing optimality")
            else:
                need(d["optimality"] == "proven-tiling", label + ": lattice-tiling optimality")
        else:
            verify_box_cert(result, cert, d["display"], label + ".density", {"requireAll": require_all, "enforceMin": False})
            need(d["coveredCells"] == cert["coveredCells"] and d["periodCells"] == cert["cellCount"], label + ": density box counts")
            need(d["period"] == cert["period"], label + ": density period")
            need(approx(d["percent"], cert["coveredCells"] * 100.0 / cert["cellCount"], 2e-3), label + ": density pct")
            need(d["fraction"] == "%d/%d" % (cert["coveredCells"], cert["cellCount"]), label + ": density fraction")
            need(d["optimality"] == ("proven-tiling" if cert["tiling"] else "best-found"), label + ": density box optimality")
        need(d["method"] in ("lattice-packing", "heuristic", "exact", "lattice-tiling"), label + ": density method")
    else:
        need(d["display"] is None and d["coveredCells"] == 0 and d["percent"] == 0, label + ": empty density fields")
        need(d["periodCells"] is None and d["period"] is None and d["upperBoundPct"] is None, label + ": empty density nulls")
    if t["found"]:
        need(d["optimality"] == "proven-tiling" and approx(d["percent"], 100.0) and d["upperBoundPct"] == 100.0 and d["lowerBoundPct"] == 100.0, label + ": tiling density flags")
    else:
        need(d["upperBoundPct"] is None, label + ": non-tiling upperBoundPct must be null")
        need(d["lowerBoundPct"] == d["percent"], label + ": lowerBoundPct != percent")
    # verdict
    v = result["verdict"]
    if t["found"]:
        need(v["code"] == "tiles" and v["proven"] is True and v["tone"] == "success", label + ": verdict tiles")
        need(v["title"] == "可密铺 · 已构造证明", label + ": tiles title")
    else:
        need(v["proven"] is False, label + ": non-tiling verdict must not claim proven")
        need(v["code"] in ("lattice_impossible", "no_periodic_tiling_found", "no_tiling_found"), label + ": verdict code " + str(v["code"]))
        lt = result["latticeTiling"]
        ps = result["proof"]["periodicSearch"]
        if v["code"] == "lattice_impossible":
            need(lt["applicable"] and lt["provenNoLatticeTiling"], label + ": lattice_impossible needs provenNoLatticeTiling")
            need(sym == "translations" and T == 1, label + ": lattice_impossible only for translations single tile")
        elif v["code"] == "no_periodic_tiling_found":
            need(ps["attempted"] and ps["completed"], label + ": no_periodic_tiling_found needs completed periodic search")
            need(not lt["provenNoLatticeTiling"], label + ": lattice_impossible should take precedence")
        else:
            need(not (ps["attempted"] and ps["completed"]), label + ": no_tiling_found must not have completed periodic search")
    # lattice objects
    lt = result["latticeTiling"]
    lp = result["latticePacking"]
    pr = result["proof"]
    need(lt["applicable"] == (sym == "translations" and T == 1), label + ": latticeTiling.applicable")
    need(lp["applicable"] == lt["applicable"], label + ": latticePacking.applicable")
    if lt["applicable"]:
        need(lt["total"] == hnf_count(result["tiles"][0]["volume"]), label + ": lattice tiling total HNF count")
        need(lt["tested"] <= lt["total"], label + ": lattice tested <= total")
        need(lt["provenNoLatticeTiling"] == (not lt["found"] and lt["tested"] == lt["total"]), label + ": provenNoLatticeTiling")
    else:
        need(lt["tested"] == 0 and lt["total"] == 0 and not lt["found"] and not lt["provenNoLatticeTiling"], label + ": non-applicable lattice fields")
    need(pr["latticeTilingExhausted"] == (lt["applicable"] and lt["tested"] == lt["total"]), label + ": latticeTilingExhausted")
    need(pr["latticePackingOptimal"] == (lp["applicable"] and lp["found"] and lp["provenOptimal"]), label + ": latticePackingOptimal")
    need(pr["densityIsGlobalOptimum"] == t["found"], label + ": densityIsGlobalOptimum")
    if lp["found"]:
        need(lp["det"] is not None and lp["basis"] is not None and lp["periodBox"] is not None, label + ": packing fields")
        n = result["tiles"][0]["volume"]
        need(lp["det"] >= n, label + ": packing det >= n")
        need(approx(lp["densityPct"], n * 100.0 / lp["det"], 2e-3), label + ": packing densityPct")
        need(lp["provenOptimal"] is True, label + ": packing provenOptimal must be true when found")
    need(pr["densityScope"] and isinstance(pr["notes"], list), label + ": proof notes")
    # periodic search consistency
    ps = pr["periodicSearch"]
    need(ps["maxVolume"] == result["limits"]["periodBudget"], label + ": periodic maxVolume")
    need(ps["boxesCompleted"] <= ps["boxesTested"] <= ps["boxesTotal"], label + ": periodic counters order")
    if ps["completed"]:
        need(ps["attempted"], label + ": completed implies attempted")
        need(ps["boxesCompleted"] == ps["boxesTotal"] and ps["boxesTested"] == ps["boxesTotal"], label + ": completed counters")
        need(ps["timedOut"] is False, label + ": completed implies not timedOut")
    if not ps["attempted"]:
        need(ps["boxesTested"] == 0 and ps["boxesCompleted"] == 0 and ps["boxesTotal"] == 0, label + ": non-attempted periodic counters must be 0")
    # trace / phases
    check_common_result(result, label)
    # heuristic stats echo
    if "heuristicRestarts" in result["stats"]:
        need(result["stats"]["threads"] == result["limits"]["threads"], label + ": stats threads")


def verify_finite_result(result, request, label):
    params = request["params"]
    T = len(params["tiles"])
    box = params["box"]
    D = box[0] * box[1] * box[2]
    sym = params.get("symmetry", "full")
    obj = params.get("objective", "max-coverage")
    strategy = params.get("strategy", "auto")
    need(result["kind"] == "finite", label + ": kind")
    need(result["box"] == box and result["boxCells"] == D, label + ": box echo")
    need(result["symmetry"] == sym and result["objective"] == obj and result["strategy"] == strategy, label + ": params echo")
    minc = params.get("minCounts", [0] * T)
    rawmax = params.get("maxCounts", [None] * T)
    maxc = list(rawmax) if rawmax is not None else [None] * T
    req_all = params.get("requireAllTypes", False)
    min_eff = [max(minc[i], 1 if req_all else 0) for i in range(T)]
    sol = result["solution"]
    pr = result["proof"]
    v = result["verdict"]
    need(result["bestPacking"] is None, label + ": bestPacking must be null")
    # cert/display
    cert = sol["certificate"]
    need(cert is not None and sol["display"] is not None, label + ": solution cert/display")
    need(cert["kind"] == "finite-box" and cert["box"] == box, label + ": finite cert kind/box")
    enforce_min = True
    # When a necessary condition proves the objective impossible, the displayed best
    # partial fill may relax min counts (no feasible fill exists at all).
    constraints = {"min": min_eff, "max": maxc, "enforceMin": True, "requireAll": False}
    verify_box_cert(result, cert, sol["display"], label + ".solution", constraints)
    need(sol["coversAll"] == cert["tiling"], label + ": coversAll != cert tiling")
    need(sol["coveredCells"] == cert["coveredCells"], label + ": solution coveredCells")
    need(sol["boxCells"] == D, label + ": solution boxCells")
    # counts recomputed from cert
    counts = [0] * T
    for pc in cert["pieces"]:
        counts[pc["type"]] += 1
    need(sol["counts"] == counts, label + ": solution counts != cert counts")
    need(approx(sol["densityPct"], sol["coveredCells"] * 100.0 / D, 2e-3), label + ": solution densityPct")
    need(sol["found"] == (sol["coversAll"] if obj == "tiling" else sol["coveredCells"] > 0), label + ": solution.found semantics")
    # proof
    need(isinstance(pr["exhaustive"], bool) and isinstance(pr["optimal"], bool) and isinstance(pr["timedOut"], bool), label + ": proof bools")
    need(pr["searchCompleted"] == pr["exhaustive"], label + ": searchCompleted == exhaustive")
    need(pr["lowerBound"] == sol["coveredCells"], label + ": lowerBound == covered")
    if obj == "max-coverage":
        if pr["exhaustive"]:
            need(pr["upperBound"] == pr["lowerBound"], label + ": exhaustive max-coverage upper == lower")
    else:
        need(pr["upperBound"] >= pr["lowerBound"], label + ": upperBound >= lowerBound")
        if sol["coversAll"]:
            need(pr["lowerBound"] == D and pr["upperBound"] == D, label + ": tiling bounds")
    if strategy == "heuristic":
        need(pr["exhaustive"] is False and pr["optimal"] is False, label + ": heuristic strategy proof flags")
    # verdict
    if obj == "tiling":
        if sol["coversAll"]:
            need(v["code"] == "tiling_found" and v["proven"] is True and v["tone"] == "success", label + ": verdict tiling_found")
            need(v["title"] == "盒内完全密铺 · 已构造证明", label + ": tiling_found title")
        elif pr["exhaustive"] or pr["necessaryCondition"]:
            need(v["code"] == "tiling_impossible" and v["proven"] is True and v["tone"] == "danger", label + ": verdict tiling_impossible")
            need(v["title"] == "盒内无法完全密铺 · 已穷举证明", label + ": tiling_impossible title")
        else:
            need(v["code"] == "no_tiling_found" and v["proven"] is False, label + ": verdict no_tiling_found")
        if pr["necessaryCondition"]:
            need(isinstance(pr["necessaryCondition"], str) and pr["necessaryCondition"], label + ": necessaryCondition string")
    else:
        if strategy != "heuristic" and pr["exhaustive"]:
            need(v["code"] == "optimal_packing" and v["proven"] is True and v["tone"] == "success", label + ": verdict optimal_packing")
            need(v["title"] == "盒内最大填充 · 已证明最优", label + ": optimal_packing title")
        else:
            need(v["code"] == "best_packing_found" and v["proven"] is False, label + ": verdict best_packing_found")
            need(v["title"] == "盒内高密度填充 · 预算内最佳", label + ": best_packing_found title")
    # phases
    ids = [p["id"] for p in result["phases"]]
    need(ids == ["prepare", "heuristic", "exact", "finalize"], label + ": finite phase ids/order: %r" % (ids,))
    check_common_result(result, label)
    # limits echo
    lim = result["limits"]
    need(lim["timeMs"] == int(params.get("timeMs", 15000)), label + ": limits.timeMs")
    need(lim["threads"] == int(params.get("threads", lim["threads"])), label + ": limits.threads")
    need(lim["minCounts"] == minc, label + ": limits.minCounts echo")
    need(lim["maxCounts"] == maxc, label + ": limits.maxCounts echo")
    need(lim["requireAllTypes"] == req_all, label + ": limits.requireAllTypes echo")
    return counts


def check_common_result(result, label):
    phases = result["phases"]
    need(isinstance(phases, list) and phases, label + ": phases")
    for p in phases:
        need(p["status"] in ("done", "skipped", "failed", "timeout"), label + ": phase status " + str(p["status"]))
        need(isinstance(p["label"], str) and p["label"], label + ": phase label")
        need(isinstance(p["elapsedMs"], int) and p["elapsedMs"] >= 0, label + ": phase elapsed")
        need(isinstance(p["metrics"], dict), label + ": phase metrics")
        need(isinstance(p["summary"], str) and isinstance(p["detail"], str), label + ": phase summary/detail")
    tr = result["trace"]
    need(isinstance(tr, list) and len(tr) <= 300, label + ": trace length <= 300")
    for t in tr:
        need(set(["t", "phase", "level", "text"]).issubset(t.keys()), label + ": trace entry keys")
        need(t["level"] in ("info", "good", "warn"), label + ": trace level")
    need(isinstance(result["stats"], dict) and isinstance(result["stats"].get("elapsedMs"), int), label + ": stats.elapsedMs")
    need(isinstance(result["warnings"], list), label + ": warnings list")
    need(isinstance(result["verdict"]["details"], list) and isinstance(result["verdict"]["summary"], str) and isinstance(result["verdict"]["scope"], str), label + ": verdict text fields")
    need(isinstance(result["elapsedMs"], int) and result["elapsedMs"] >= 0, label + ": result elapsedMs")


def check_phase_events(events, expected_ids, label):
    """Validate phase event protocol; return dict id -> list of statuses in order."""
    seq = {}
    for e in events:
        if e.get("type") != "phase":
            continue
        need("id" in e and "label" in e and "status" in e and "detail" in e and "metrics" in e, label + ": phase event fields")
        st = e["status"]
        if st == "running":
            need("summary" not in e and "elapsedMs" not in e, label + ": running phase event should not carry summary/elapsedMs")
        else:
            need(st in ("done", "skipped", "failed", "timeout"), label + ": terminal phase status " + str(st))
            need(isinstance(e.get("elapsedMs"), int), label + ": terminal phase elapsedMs")
            need(isinstance(e.get("summary"), str), label + ": terminal phase summary")
        seq.setdefault(e["id"], []).append(st)
    need(list(seq.keys()) == list(expected_ids), label + ": phase event order %r != %r" % (list(seq.keys()), list(expected_ids)))
    for pid, sts in seq.items():
        if sts[0] == "skipped":
            need(sts == ["skipped"], label + ": skipped phase must not have running event")
        else:
            need(sts == ["running", sts[-1]] and sts[-1] in ("done", "failed", "timeout"), label + ": phase %s status seq %r" % (pid, sts))


# ---------------- tests ----------------
@test
def test_version():
    p = subprocess.run([ENGINE, "--version"], capture_output=True, text=True, timeout=10)
    need(p.returncode == 0, "--version exit code")
    need(p.stdout.strip().startswith("polycube-engine "), "--version output: %r" % p.stdout)
    out, events, dt, p2 = engine_run({"kind": "finite", "params": {"box": [1, 1, 1], "tiles": [{"id": "A", "cubes": [[0, 0, 0]]}], "objective": "tiling", "timeMs": 800, "threads": 1}}, timeout=20)
    need(out["tiles"][0]["id"] == "A", "id echo")


@test
def test_canonicalize_all_presets():
    for pid, pr in PRESETS.items():
        res = engine_result({"kind": "canonicalize", "params": {"cubes": pr["cubes"]}})
        need(res.get("valid") is True and "canonical" in res, pid + ": canonicalize result wrapper")
        c = res["canonical"]
        exp = independent_tile(pr["cubes"])
        for key in ("volume", "bbox", "normalized", "freeId", "oneSidedId", "chiral", "adjacencies", "surfaceFaces", "orientationCounts"):
            need(c[key] == exp[key], "%s: canonicalize %s mismatch: engine=%r independent=%r" % (pid, key, c[key], exp[key]))
        need(c["valid"] is True and c["id"] == "T0" and c["volume"] == pr["n"], pid + ": stats meta")


@test
def test_canonicalize_chiral_and_meta():
    res = engine_result({"kind": "canonicalize", "params": {"cubes": PRESETS["chiral7"]["cubes"], "id": "myTile", "name": "手性样例"}})
    c = res["canonical"]
    need(c["id"] == "myTile" and c["name"] == "手性样例", "id/name echo")
    need(c["chiral"] is True and c["oneSidedId"] != c["freeId"], "chiral7 must be chiral")
    need(c["orientationCounts"] == {"translations": 1, "rotations": 24, "full": 48}, "chiral7 orientation counts")
    res2 = engine_result({"kind": "canonicalize", "params": {"cubes": PRESETS["cross7"]["cubes"]}})
    c2 = res2["canonical"]
    need(c2["chiral"] is False and c2["orientationCounts"] == {"translations": 1, "rotations": 1, "full": 1}, "cross7 symmetry stats")
    exp = independent_tile(PRESETS["chiral7"]["cubes"])
    need(c["freeId"] == exp["freeId"] and c["oneSidedId"] == exp["oneSidedId"], "chiral7 ids vs independent")


@test
def test_canonicalize_invalid():
    bad = [
        [[0, 0, 0], [2, 0, 0]],                       # disconnected
        [[0, 0, 0], [0, 0, 0]],                       # duplicate
        [[0, 0, 0], [1, 0, 0], [0, 0, 1.5]],          # non-integer
        [[0, 0, 0], [1, 0, 0], [0, 0]],               # malformed coordinate
        [[i, 0, 0] for i in range(25)],               # bbox > 24 and volume <= 64
        [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
         [2, 0, 0], [3, 0, 0], [4, 0, 0], [5, 0, 0], [6, 0, 0], [7, 0, 0], [8, 0, 0], [9, 0, 0],
         [10, 0, 0], [11, 0, 0], [12, 0, 0], [13, 0, 0], [14, 0, 0], [15, 0, 0], [16, 0, 0], [17, 0, 0],
         [18, 0, 0], [19, 0, 0], [20, 0, 0], [21, 0, 0], [22, 0, 0], [23, 0, 0], [24, 0, 0], [25, 0, 0]],
    ]
    for cubes in bad:
        engine_error({"kind": "canonicalize", "params": {"cubes": cubes}})
    engine_error({"kind": "canonicalize", "params": {}})
    engine_error({"kind": "canonicalize", "params": {"cubes": []}})
    engine_error({"kind": "canonicalize", "params": {"cubes": "nope"}})


@test
def test_invalid_requests():
    tile = {"id": "A", "cubes": [[0, 0, 0]]}
    engine_error({"kind": "bogus", "params": {}})
    engine_error({"kind": "infinite", "params": {}})
    engine_error({"kind": "infinite", "params": {"tiles": [tile], "timeMs": 100}})
    engine_error({"kind": "infinite", "params": {"tiles": [tile], "threads": 11}})
    engine_error({"kind": "infinite", "params": {"tiles": [tile], "symmetry": "nope"}})
    engine_error({"kind": "infinite", "params": {"tiles": [tile], "strategy": "nope"}})
    engine_error({"kind": "infinite", "params": {"tiles": []}})
    engine_error({"kind": "infinite", "params": {"tiles": [tile] * 5}})
    engine_error({"kind": "finite", "params": {"box": [0, 2, 2], "tiles": [tile]}})
    engine_error({"kind": "finite", "params": {"box": [17, 1, 1], "tiles": [tile]}})
    engine_error({"kind": "finite", "params": {"box": [16, 16, 16], "tiles": [tile]}})
    engine_error({"kind": "finite", "params": {"box": [2, 2, 2], "tiles": [tile], "minCounts": [3], "maxCounts": [2]}})
    engine_error({"kind": "finite", "params": {"box": [2, 2, 2], "tiles": [tile], "requireAllTypes": True, "maxCounts": [0]}})
    engine_error({"kind": "finite", "params": {"box": [2, 2, 2], "tiles": [tile], "objective": "nope"}})
    engine_error({"kind": "finite", "params": {"box": [2, 2, 2], "tiles": [tile], "minCounts": [1, 2]}})
    # malformed JSON / non-object JSON
    p = subprocess.run([ENGINE, "run"], input="{not json", capture_output=True, text=True, timeout=10)
    need(p.returncode != 0, "malformed JSON exit code")
    ev = [json.loads(l) for l in p.stdout.splitlines() if l.strip()]
    need(ev and ev[-1]["type"] == "error" and ev[-1]["code"] == "INVALID_INPUT", "malformed JSON error event")
    p = subprocess.run([ENGINE, "run"], input="[1,2,3]", capture_output=True, text=True, timeout=10)
    need(p.returncode != 0, "non-object request exit code")


@test
def test_hnf_counts():
    expected = {"single": 1, "domino": 7, "l-tromino": 13, "bar4": 35, "notched11": 133}
    for pid, total in expected.items():
        pr = PRESETS[pid]
        req = {"kind": "infinite", "params": {"tiles": [{"id": pid, "cubes": pr["cubes"]}], "symmetry": "translations", "strategy": "auto", "timeMs": 500, "threads": 4}}
        res = engine_result(req, 30)
        lt = res["latticeTiling"]
        need(lt["total"] == total, "%s: HNF count total %d != %d" % (pid, lt["total"], total))
        need(lt["tested"] == total and lt["found"] is True, "%s: lattice tiling should be found after full enumeration" % pid)
        need(lt["provenNoLatticeTiling"] is False, pid + ": found implies not provenNo")
        need(total == hnf_count(pr["n"]), "independent HNF formula mismatch for " + pid)
        need(res["verdict"]["code"] == "tiles" and res["tiling"]["method"] == "lattice-tiling", pid + ": verdict/method")
        verify_infinite_result(res, req, pid)


@test
def test_lattice_tiling_presets():
    tiling_ids = ["single", "domino", "bar4", "l-tromino", "square4", "t-tetromino", "cross7", "corner7", "chiral7", "cube8", "p-prism10", "notched11", "tower12"]
    for pid in tiling_ids:
        pr = PRESETS[pid]
        req = {"kind": "infinite", "params": {"tiles": [{"id": pid, "cubes": pr["cubes"]}], "symmetry": "translations", "strategy": "auto", "timeMs": 500, "threads": 4}}
        res = engine_result(req, 30)
        lt = res["latticeTiling"]
        lp = res["latticePacking"]
        n = pr["n"]
        need(res["verdict"]["code"] == "tiles", pid + ": verdict %r" % res["verdict"]["code"])
        need(res["tiling"]["method"] == "lattice-tiling", pid + ": method")
        need(res["density"]["optimality"] == "proven-tiling" and approx(res["density"]["percent"], 100.0), pid + ": density")
        need(res["density"]["certificate"]["kind"] == "lattice-tiling", pid + ": density cert kind")
        need(lt["found"] is True and lt["tested"] == lt["total"] == hnf_count(n), pid + ": lattice tiling enumeration")
        need(lt["periodBox"] is not None and lt["basis"] is not None, pid + ": lattice basis/periodBox")
        need(lp["found"] is True and lp["det"] == n and lp["provenOptimal"] is True, pid + ": lattice packing at det n")
        need(res["proof"]["latticeTilingExhausted"] is True and res["proof"]["latticePackingOptimal"] is True, pid + ": proof flags")
        need(res["proof"]["periodicSearch"]["attempted"] is False, pid + ": periodic search should be skipped")
        need(res["phases"][3]["status"] == "skipped" and res["phases"][4]["status"] == "skipped", pid + ": heuristic/periodic skipped")
        verify_infinite_result(res, req, pid)
    # chiral7 basis must still be a valid HNF lattice tiling (injectivity verified in helper)


@test
def test_lattice_packing_opt():
    cases = [("u-prism10", 12), ("zigzag10", 12), ("longarm11", 13)]
    for pid, det0 in cases:
        pr = PRESETS[pid]
        n = pr["n"]
        req = {"kind": "infinite", "params": {"tiles": [{"id": pid, "cubes": pr["cubes"]}], "symmetry": "translations", "strategy": "auto", "timeMs": 1000,
                                               "periodBudget": 8, "heuristicBudget": 16, "threads": 4}}
        res = engine_result(req, 30)
        lt = res["latticeTiling"]
        lp = res["latticePacking"]
        need(res["verdict"]["code"] == "lattice_impossible", pid + ": verdict %r" % res["verdict"]["code"])
        need(lt["found"] is False and lt["provenNoLatticeTiling"] is True and lt["tested"] == lt["total"] == hnf_count(n), pid + ": lattice tiling none")
        need(lp["found"] is True and lp["det"] == det0 and lp["provenOptimal"] is True, "%s: det %r != %d" % (pid, lp["det"], det0))
        need(approx(lp["densityPct"], n * 100.0 / det0, 2e-3), pid + ": lattice packing densityPct")
        need(res["density"]["optimality"] == "proven-lattice", pid + ": density optimality")
        need(res["density"]["method"] == "lattice-packing", pid + ": density method")
        need(res["density"]["certificate"]["kind"] == "lattice-packing", pid + ": density cert kind")
        need(res["density"]["fraction"] == "%d/%d" % (n, det0), pid + ": density fraction")
        need(res["density"]["percent"] < 100.0, pid + ": density < 100")
        need(res["proof"]["periodicSearch"]["completed"] is True and res["proof"]["periodicSearch"]["boxesTotal"] == 0, pid + ": empty periodic range should complete")
        need(res["proof"]["latticeTilingExhausted"] is True and res["proof"]["latticePackingOptimal"] is True, pid + ": proof flags")
        need(res["tiling"]["found"] is False, pid + ": no tiling")
        verify_infinite_result(res, req, pid)


@test
def test_periodic_exact():
    # cross7 full: 7x7x7 tiling via periodic exact cover
    cases = [
        ("cross7", [7, 7, 7], 49, 512),
        ("corner7", [2, 7, 7], 14, 512),
    ]
    for pid, period, copies, budget in cases:
        pr = PRESETS[pid]
        req = {"kind": "infinite", "params": {"tiles": [{"id": pid, "cubes": pr["cubes"]}], "symmetry": "full", "strategy": "exact", "timeMs": 4000, "threads": 4}}
        res = engine_result(req, 40)
        need(res["verdict"]["code"] == "tiles", pid + ": verdict")
        need(res["tiling"]["method"] == "periodic-exact", pid + ": method %r" % res["tiling"]["method"])
        need(res["tiling"]["period"] == period, "%s: period %r != %r" % (pid, res["tiling"]["period"], period))
        need(res["tiling"]["copies"] == copies, pid + ": copies")
        need(res["tiling"]["counts"] == [copies], pid + ": counts")
        need(res["phases"][3]["id"] == "periodic-exact" and res["phases"][3]["status"] == "done", pid + ": periodic phase status")
        need(res["phases"][4]["id"] == "heuristic" and res["phases"][4]["status"] == "skipped", pid + ": heuristic skipped after exact finds tiling")
        ps = res["proof"]["periodicSearch"]
        need(ps["attempted"] is True and ps["completed"] is False and ps["timedOut"] is False, pid + ": periodic search flags")
        exp_total = periodic_candidate_count([{"cubes": pr["cubes"]}], "full", budget, False)
        need(ps["boxesTotal"] == exp_total, "%s: boxesTotal %d != %d" % (pid, ps["boxesTotal"], exp_total))
        need(0 < ps["boxesTested"] <= ps["boxesTotal"] and ps["boxesCompleted"] <= ps["boxesTested"], pid + ": periodic counters")
        verify_infinite_result(res, req, pid)
    # notched11 full: 4x5x11 tiling (volume 220)
    pr = PRESETS["notched11"]
    req = {"kind": "infinite", "params": {"tiles": [{"id": "notched11", "cubes": pr["cubes"]}], "symmetry": "full", "strategy": "exact", "timeMs": 5000, "threads": 4}}
    res = engine_result(req, 40)
    need(res["verdict"]["code"] == "tiles" and res["tiling"]["method"] == "periodic-exact", "notched11: verdict/method")
    period = res["tiling"]["period"]
    need(period[0] * period[1] * period[2] % 11 == 0, "notched11: period volume multiple of 11")
    need(res["tiling"]["copies"] * 11 == period[0] * period[1] * period[2], "notched11: copies*11 == period volume")
    need(res["density"]["percent"] == 100.0, "notched11: 100% density")
    need(res["proof"]["periodicSearch"]["boxesTotal"] == periodic_candidate_count([{"cubes": pr["cubes"]}], "full", 512, False), "notched11: boxesTotal")
    verify_infinite_result(res, req, "notched11-exact")
    # T4 full with periodBudget=4 (heuristicBudget=4): completed exhaustive periodic search, no tiling
    t4 = PRESETS["t-tetromino"]
    req = {"kind": "infinite", "params": {"tiles": [{"id": "t4", "cubes": t4["cubes"]}], "symmetry": "full", "strategy": "exact", "timeMs": 1000,
                                          "periodBudget": 4, "heuristicBudget": 4, "threads": 4}}
    res = engine_result(req, 30)
    ps = res["proof"]["periodicSearch"]
    need(res["verdict"]["code"] == "no_periodic_tiling_found", "T4: verdict %r" % res["verdict"]["code"])
    need(ps["attempted"] is True and ps["completed"] is True and ps["timedOut"] is False, "T4: periodic flags")
    need(ps["boxesTotal"] == 2 and ps["boxesTested"] == 2 and ps["boxesCompleted"] == 2, "T4: box counters")
    need(ps["boxesTotal"] == periodic_candidate_count([{"cubes": t4["cubes"]}], "full", 4, False), "T4: independent box count")
    need(res["tiling"]["found"] is False and res["tiling"]["certificate"] is None, "T4: no tiling/cert")
    need(res["density"]["certificate"] is None and res["density"]["percent"] == 0, "T4: no density construction")
    need(res["proof"]["tiling"]["status"] == "none", "T4: proof.tiling.status %r" % res["proof"]["tiling"]["status"])
    need(res["verdict"]["title"] == "周期盒穷举未发现完全密铺", "T4: verdict title")
    verify_infinite_result(res, req, "T4-completed")


@test
def test_lattice_impossible_and_periodic_completion():
    pr = PRESETS["u-prism10"]
    req = {"kind": "infinite", "params": {"tiles": [{"id": "u-prism10", "cubes": pr["cubes"]}], "symmetry": "translations", "strategy": "auto", "timeMs": 2000,
                                           "periodBudget": 20, "heuristicBudget": 16, "threads": 4}}
    res = engine_result(req, 30)
    ps = res["proof"]["periodicSearch"]
    need(res["verdict"]["code"] == "lattice_impossible", "verdict %r" % res["verdict"]["code"])
    need(res["latticeTiling"]["provenNoLatticeTiling"] is True and res["latticeTiling"]["applicable"] is True, "lattice no tiling")
    need(res["latticePacking"]["found"] is True and res["latticePacking"]["det"] == 12, "lattice packing det 12")
    need(ps["attempted"] is True and ps["completed"] is True, "periodic should complete within tiny range")
    exp = periodic_candidate_count([{"cubes": pr["cubes"]}], "translations", 20, False)
    need(ps["boxesTotal"] == exp and ps["boxesTested"] == exp and ps["boxesCompleted"] == exp, "periodic box counters")
    need(ps["boxesTotal"] > 0, "expected non-empty ordered candidate set")
    need(res["density"]["optimality"] == "proven-lattice" and res["density"]["method"] == "lattice-packing", "density from lattice packing")
    need(res["proof"]["latticePackingOptimal"] is True, "latticePackingOptimal")
    need("周期盒" in res["verdict"]["summary"] or "周期盒" in " ".join(res["verdict"]["details"]), "lattice_impossible details should mention periodic search scope")
    verify_infinite_result(res, req, "u-prism10-lattice-impossible")


@test
def test_heuristic_tiling_100():
    cases = [
        ("p-prism10", 2000, {}),
        ("u-prism10", 4000, {}),
        ("zigzag10", 15000, {}),
    ]
    for pid, tm, opt in cases:
        pr = PRESETS[pid]
        req = {"kind": "infinite", "params": {"tiles": [{"id": pid, "cubes": pr["cubes"]}], "symmetry": "full", "strategy": "auto", "timeMs": tm, "threads": 8}}
        res = engine_result(req, tm / 1000.0 + 20)
        need(res["verdict"]["code"] == "tiles", "%s: verdict %r" % (pid, res["verdict"]["code"]))
        need(res["tiling"]["method"] == "heuristic", "%s: method %r" % (pid, res["tiling"]["method"]))
        need(res["density"]["optimality"] == "proven-tiling" and approx(res["density"]["percent"], 100.0), pid + ": density 100")
        need(res["tiling"]["certificate"]["kind"] == "box-periodic", pid + ": cert kind")
        need(res["phases"][3]["id"] == "heuristic" and res["phases"][3]["status"] == "done", pid + ": heuristic done")
        need(res["phases"][4]["id"] == "periodic-exact" and res["phases"][4]["status"] == "skipped", pid + ": periodic skipped")
        need(res["proof"]["periodicSearch"]["attempted"] is False, pid + ": periodic not attempted")
        if "period" in opt:
            need(res["tiling"]["period"] == opt["period"], "%s: period %r" % (pid, res["tiling"]["period"]))
        p3 = res["tiling"]["period"]
        need(p3[0] * p3[1] * p3[2] % res["tiles"][0]["volume"] == 0, "%s: tiling period volume must be multiple of tile volume" % pid)
        verify_infinite_result(res, req, pid + "-heuristic-100")


@test
def test_heuristic_strategy_and_progress():
    pid = "longarm11"
    pr = PRESETS[pid]
    req = {"kind": "infinite", "params": {"tiles": [{"id": pid, "cubes": pr["cubes"]}], "symmetry": "full", "strategy": "heuristic", "timeMs": 1500, "threads": 8}}
    res, events, dt, p = engine_run(req, 30)
    need(dt < 3.0, "heuristic run took %.2fs" % dt)
    need(res["verdict"]["code"] in ("tiles", "no_tiling_found"), "heuristic verdict %r" % res["verdict"]["code"])
    if res["verdict"]["code"] == "no_tiling_found":
        need(res["verdict"]["proven"] is False, "heuristic verdict must not be proven")
    need(res["proof"]["periodicSearch"]["attempted"] is False, "heuristic strategy: periodic not attempted")
    need(res["latticeTiling"]["applicable"] is False and res["latticePacking"]["applicable"] is False, "lattice not applicable for full symmetry")
    ids = [ph["id"] for ph in res["phases"]]
    need(ids == ["prepare", "lattice-tiling", "lattice-packing", "heuristic", "periodic-exact", "finalize"], "heuristic phase order %r" % (ids,))
    need(res["phases"][1]["status"] == "skipped" and res["phases"][2]["status"] == "skipped" and res["phases"][4]["status"] == "skipped", "skipped phases")
    check_phase_events(events, ids, "longarm11-heuristic")
    need(res["density"]["certificate"] is not None, "heuristic should produce a density construction")
    need(res["density"]["optimality"] == "best-found", "heuristic density optimality")
    need(res["density"]["method"] == "heuristic", "heuristic density method")
    verify_infinite_result(res, req, "longarm11-heuristic")
    # progress events
    progress = [e for e in events if e.get("type") == "progress"]
    need(len(progress) >= 1, "expected at least one progress event")
    need(len(progress) <= 40, "progress throttling: got %d events in %.2fs" % (len(progress), dt))
    good = 0
    for e in progress:
        need(e["phase"] in ("prepare", "lattice-tiling", "lattice-packing", "heuristic", "periodic-exact", "finalize"), "progress phase")
        need(isinstance(e["elapsedMs"], int), "progress elapsedMs")
        need(isinstance(e["message"], str) and isinstance(e["stats"], dict), "progress text fields")
        need("elapsedMs" in e["stats"], "progress stats.elapsedMs")
        need("current" in e and "best" in e, "progress current/best fields")
        if e["phase"] == "heuristic" and e["current"] is not None and e["best"] is not None:
            verify_display_only(res, e["current"], "progress.current")
            verify_display_only(res, e["best"], "progress.best")
            need("densityPct" in e["stats"] and "bestCovered" in e["stats"] and "bestPeriodCells" in e["stats"], "progress stats keys")
            need("iterations" in e["stats"] and "restarts" in e["stats"], "progress heuristic counters")
            if e["stats"]["bestPeriodCells"] > 0:
                need(approx(e["stats"]["densityPct"], e["stats"]["bestCovered"] * 100.0 / e["stats"]["bestPeriodCells"], 0.05), "progress densityPct")
            good += 1
    need(good >= 1, "expected a heuristic progress event with non-null current and best")
    # final result should expose heuristic stats
    need(res["stats"]["threads"] == 8, "result stats.threads")
    need(res["stats"]["heuristicIterations"] > 0 and res["stats"]["heuristicRestarts"] > 0, "heuristic stats counters")


@test
def test_infinite_timeout_soft():
    pr = PRESETS["longarm11"]
    tm = 600
    req = {"kind": "infinite", "params": {"tiles": [{"id": "longarm11", "cubes": pr["cubes"]}], "symmetry": "full", "strategy": "auto", "timeMs": tm, "threads": 4}}
    res, events, dt, p = engine_run(req, 15)
    need(dt < 2.5, "soft timeout: took %.2fs for timeMs=%d" % (dt, tm))
    need(res["verdict"]["code"] == "no_tiling_found", "timeout verdict %r" % res["verdict"]["code"])
    ps = res["proof"]["periodicSearch"]
    need(ps["attempted"] is True and ps["completed"] is False and ps["timedOut"] is True, "periodic search should time out: %r" % ({k: ps[k] for k in ('attempted', 'completed', 'timedOut')},))
    need(res["phases"][4]["id"] == "periodic-exact" and res["phases"][4]["status"] == "timeout", "periodic phase status timeout")
    need(res["density"]["certificate"] is not None, "expected heuristic construction even when periodic times out")
    verify_infinite_result(res, req, "longarm11-timeout")
    check_phase_events(events, [ph["id"] for ph in res["phases"]], "longarm11-timeout")


@test
def test_finite_core():
    single = {"id": "A", "cubes": [[0, 0, 0]]}
    domino = {"id": "B", "cubes": [[0, 0, 0], [1, 0, 0]]}
    l3 = {"id": "C", "cubes": [[0, 0, 0], [1, 0, 0], [0, 1, 0]]}
    t4 = {"id": "D", "cubes": [[0, 0, 0], [1, 0, 0], [2, 0, 0], [1, 1, 0]]}

    def do(label, box, tiles, obj, strategy="auto", timeMs=5000, **extra):
        params = {"box": box, "tiles": tiles, "symmetry": "full", "strategy": strategy, "objective": obj, "timeMs": timeMs, "threads": 4}
        params.update(extra)
        req = {"kind": "finite", "params": params}
        res, events, dt, p = engine_run(req, timeMs / 1000.0 + 20)
        need(dt < 3.0 or timeMs >= 4000, "%s: took %.2fs" % (label, dt))
        counts = verify_finite_result(res, req, label)
        check_phase_events(events, ["prepare", "heuristic", "exact", "finalize"], label)
        return res, events, dt, counts

    # 1) 2x2x2 + single cube, tiling: heuristic constructs full cover
    res, ev, dt, counts = do("2x2x2 single tiling", [2, 2, 2], [single], "tiling", timeMs=15000)
    need(res["verdict"]["code"] == "tiling_found" and res["solution"]["coversAll"] is True, "2x2x2 single tiling")
    need(counts == [8] and res["solution"]["counts"] == [8], "2x2x2 single counts")
    need(res["proof"]["exhaustive"] is False and res["proof"]["optimal"] is False, "heuristic full cover: no exact proof flags")
    need(res["phases"][2]["status"] == "skipped", "2x2x2 single: exact skipped")
    need(dt < 1.0, "2x2x2 single tiling too slow: %.2fs" % dt)
    # 2) 3x3x3 + domino, tiling: necessary condition -> strict impossible, best partial 26
    res, ev, dt, counts = do("3x3x3 domino tiling", [3, 3, 3], [domino], "tiling")
    need(res["verdict"]["code"] == "tiling_impossible" and res["verdict"]["proven"] is True, "3x3x3 domino tiling verdict")
    need(res["proof"]["necessaryCondition"], "3x3x3 domino tiling necessaryCondition")
    need(res["proof"]["exhaustive"] is False and res["proof"]["optimal"] is False, "necessary condition does not claim exhaustive search")
    need(res["solution"]["coveredCells"] == 26 and res["solution"]["coversAll"] is False, "3x3x3 domino tiling best partial 26")
    need(res["phases"][2]["status"] == "skipped", "3x3x3 domino tiling: exact skipped")
    need(dt < 0.8, "3x3x3 domino tiling auto too slow: %.2fs" % dt)
    # 3) 3x3x3 + domino, max coverage: optimum 26 proven
    res, ev, dt, counts = do("3x3x3 domino max-coverage", [3, 3, 3], [domino], "max-coverage")
    need(res["verdict"]["code"] == "optimal_packing" and res["verdict"]["proven"] is True, "3x3x3 domino max verdict")
    need(res["solution"]["coveredCells"] == 26 and res["proof"]["exhaustive"] is True and res["proof"]["optimal"] is True, "3x3x3 domino max proof")
    need(res["proof"]["lowerBound"] == 26 and res["proof"]["upperBound"] == 26, "3x3x3 domino max bounds")
    need(res["proof"]["timedOut"] is False, "3x3x3 domino max timedOut")
    # 4) 2x2x2 + L3, max coverage: optimum 6
    res, ev, dt, counts = do("2x2x2 L3 max-coverage", [2, 2, 2], [l3], "max-coverage")
    need(res["verdict"]["code"] == "optimal_packing" and res["solution"]["coveredCells"] == 6, "2x2x2 L3 max")
    need(res["proof"]["exhaustive"] is True and res["proof"]["optimal"] is True, "2x2x2 L3 max proof")
    # 5) 2x2x2 + L3, tiling: necessary condition impossible, best 6
    res, ev, dt, counts = do("2x2x2 L3 tiling", [2, 2, 2], [l3], "tiling")
    need(res["verdict"]["code"] == "tiling_impossible" and res["proof"]["necessaryCondition"], "2x2x2 L3 tiling impossible")
    need(res["solution"]["coveredCells"] == 6 and res["solution"]["coversAll"] is False, "2x2x2 L3 best partial")
    # 6) 3x3x2 + T4, tiling impossible by volume; max coverage 16
    res, ev, dt, counts = do("3x3x2 T4 tiling", [3, 3, 2], [t4], "tiling")
    need(res["verdict"]["code"] == "tiling_impossible" and res["proof"]["necessaryCondition"], "3x3x2 T4 tiling impossible")
    need(res["solution"]["coveredCells"] == 16, "3x3x2 T4 best partial 16")
    res, ev, dt, counts = do("3x3x2 T4 max-coverage", [3, 3, 2], [t4], "max-coverage")
    need(res["verdict"]["code"] == "optimal_packing" and res["solution"]["coveredCells"] == 16, "3x3x2 T4 max")
    need(res["proof"]["exhaustive"] is True and res["proof"]["optimal"] is True and res["proof"]["timedOut"] is False, "3x3x2 T4 max proof")
    # 7) heuristic strategy: no optimality claim
    res, ev, dt, counts = do("2x2x2 L3 heuristic", [2, 2, 2], [l3], "max-coverage", strategy="heuristic", timeMs=1000)
    need(res["verdict"]["code"] == "best_packing_found" and res["verdict"]["proven"] is False, "heuristic strategy verdict")
    need(res["proof"]["exhaustive"] is False and res["proof"]["optimal"] is False and res["phases"][2]["status"] == "skipped", "heuristic strategy proof flags")
    need(res["solution"]["coveredCells"] == 6 and res["proof"]["upperBound"] >= 6, "heuristic strategy result")
    # 8) exact strategy: exhaustive proof, heuristic skipped
    res, ev, dt, counts = do("2x2x2 L3 exact", [2, 2, 2], [l3], "max-coverage", strategy="exact", timeMs=2000)
    need(res["verdict"]["code"] == "optimal_packing" and res["phases"][1]["status"] == "skipped" and res["phases"][2]["status"] == "done", "exact strategy phases")
    need(res["proof"]["exhaustive"] is True and res["proof"]["optimal"] is True and res["proof"]["nodes"] > 0, "exact strategy proof")
    # 9) 5x5x5 + domino: safe volume upper bound -> heuristic reaches it, exact root prunes
    res, ev, dt, counts = do("5x5x5 domino max-coverage", [5, 5, 5], [domino], "max-coverage")
    need(res["verdict"]["code"] == "optimal_packing" and res["solution"]["coveredCells"] == 124, "5x5x5 domino max 124")
    need(res["proof"]["exhaustive"] is True and res["proof"]["timedOut"] is False and res["proof"]["lowerBound"] == res["proof"]["upperBound"] == 124, "5x5x5 domino proof")
    need(dt < 0.8, "5x5x5 domino auto too slow: %.2fs" % dt)
    # 10) 5x5x5 + T4: heuristic reaches safe bound, exact prunes
    res, ev, dt, counts = do("5x5x5 T4 max-coverage", [5, 5, 5], [t4], "max-coverage")
    need(res["verdict"]["code"] == "optimal_packing" and res["solution"]["coveredCells"] == 124, "5x5x5 T4 max 124")
    need(res["proof"]["exhaustive"] is True and res["proof"]["timedOut"] is False, "5x5x5 T4 proof")
    need(dt < 1.5, "5x5x5 T4 auto too slow: %.2fs" % dt)
    # 11) maxCounts constraint
    res, ev, dt, counts = do("2x2x2 single maxCounts=4", [2, 2, 2], [single], "max-coverage", timeMs=2000, maxCounts=[4])
    need(res["verdict"]["code"] == "optimal_packing" and res["solution"]["coveredCells"] == 4 and res["solution"]["counts"] == [4], "maxCounts=4 optimum 4")
    need(res["proof"]["exhaustive"] is True and res["proof"]["optimal"] is True, "maxCounts proof")
    # 12) multi-tile requireAllTypes
    tiles3 = [single, domino, l3]
    res, ev, dt, counts = do("3x3x2 multi tiling", [3, 3, 2], tiles3, "tiling", requireAllTypes=True)
    need(res["verdict"]["code"] == "tiling_found" and res["solution"]["coversAll"] is True, "3x3x2 multi tiling")
    need(all(c >= 1 for c in counts), "multi tiling requireAllTypes counts %r" % (counts,))
    need(res["solution"]["coveredCells"] == 18, "multi tiling covers 18")
    res, ev, dt, counts = do("3x3x2 multi max-coverage", [3, 3, 2], tiles3, "max-coverage", requireAllTypes=True)
    need(res["verdict"]["code"] == "optimal_packing" and res["proof"]["exhaustive"] is True and res["proof"]["optimal"] is True, "multi max proof")
    need(res["solution"]["coveredCells"] == 18 and all(c >= 1 for c in counts), "multi max result")
    # 13) minCounts/maxCounts impossible by volume
    res, ev, dt, counts = do("2x2x2 single+domino bounds", [2, 2, 2], [single, domino], "tiling", minCounts=[1, 1], maxCounts=[2, 2])
    need(res["verdict"]["code"] == "tiling_impossible" and res["proof"]["necessaryCondition"], "bounds tiling impossible")
    need(res["proof"]["necessaryCondition"] and "8" in res["proof"]["necessaryCondition"], "bounds necessaryCondition text")
    # 14) exact strategy timeout: returns best + safe upper bound, never claims optimal
    req = {"kind": "finite", "params": {"box": [6, 6, 6], "tiles": [t4], "symmetry": "full", "strategy": "exact", "objective": "max-coverage", "timeMs": 600, "threads": 4}}
    res, events, dt, p = engine_run(req, 15)
    need(dt < 2.5, "finite exact timeout took %.2fs" % dt)
    need(res["verdict"]["code"] == "best_packing_found" and res["verdict"]["proven"] is False, "finite timeout verdict")
    pr = res["proof"]
    need(pr["exhaustive"] is False and pr["optimal"] is False and pr["timedOut"] is True, "finite timeout proof flags")
    need(res["phases"][2]["status"] == "timeout", "finite exact phase timeout status")
    need(pr["upperBound"] >= pr["lowerBound"] and pr["upperBound"] <= 216, "finite timeout bounds: %r" % (pr,))
    need(pr["lowerBound"] == res["solution"]["coveredCells"], "finite timeout lowerBound")
    verify_finite_result(res, req, "finite-timeout")
    check_phase_events(events, ["prepare", "heuristic", "exact", "finalize"], "finite-timeout")
    progress = [e for e in events if e.get("type") == "progress"]
    need(len(progress) >= 1, "finite exact progress events expected")
    need(any(e["phase"] == "exact" and e["current"] is not None and e["best"] is not None for e in progress), "finite exact progress current/best")
    for e in progress:
        need("nodes" in e["stats"] and "depth" in e["stats"] and "bestCovered" in e["stats"], "finite exact progress stats")
        verify_display_only(res, e.get("best"), "finite-exact-progress.best")
        verify_display_only(res, e.get("current"), "finite-exact-progress.current")


@test
def test_multithread_smoke():
    # 4-thread infinite heuristic returns a verified result and emits progress; 1-thread also works
    pr = PRESETS["u-prism10"]
    for th in (1, 4, 8):
        req = {"kind": "infinite", "params": {"tiles": [{"id": "u-prism10", "cubes": pr["cubes"]}], "symmetry": "full", "strategy": "heuristic", "timeMs": 800, "threads": th}}
        res, events, dt, p = engine_run(req, 30)
        need(dt < 2.0, "threads=%d heuristic took %.2fs" % (th, dt))
        need(res["verdict"]["code"] in ("tiles", "no_tiling_found"), "threads=%d verdict" % th)
        need(res["limits"]["threads"] == th and res["stats"]["threads"] == th, "threads=%d echo" % th)
        need(any(e.get("type") == "progress" for e in events), "threads=%d progress events" % th)
        need(res["density"]["certificate"] is not None, "threads=%d density cert" % th)
        verify_infinite_result(res, req, "threads-%d" % th)


def main():
    args = sys.argv[1:]
    filt = None
    if "--filter" in args:
        filt = args[args.index("--filter") + 1]
    if not os.path.exists(ENGINE):
        print("引擎二进制不存在：%s（请先运行 bash scripts/build_engine.sh）" % ENGINE)
        return 2
    if not os.access(ENGINE, os.X_OK):
        print("引擎二进制不可执行：%s" % ENGINE)
        return 2
    total = 0
    failed = 0
    for fn in TESTS:
        name = fn.__name__
        if filt and filt not in name:
            continue
        total += 1
        t0 = time.time()
        try:
            fn()
            print("PASS %-42s %6.2fs" % (name, time.time() - t0))
        except CheckError as e:
            failed += 1
            print("FAIL %-42s %6.2fs  %s" % (name, time.time() - t0, e))
        except Exception as e:
            failed += 1
            print("ERROR %-41s %6.2fs  %s: %s" % (name, time.time() - t0, type(e).__name__, e))
            traceback.print_exc()
    print("-" * 64)
    print("engine self-test: %d run, %d failed" % (total, failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
