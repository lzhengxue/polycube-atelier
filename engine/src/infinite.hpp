// Infinite-space (full space) study: lattice enumeration, periodic exact cover, heuristic.
#pragma once
#include "search.hpp"

struct InfParams {
  std::vector<Tile> tiles;
  int sym = 2;
  std::string strategy = "auto";
  int64_t timeMs = 15000;
  int threads = 8;
  uint64_t seed = 20261111;
  int periodBudget = 512;
  int heuristicBudget = 512;
  int latticeMaxDet = 48;
  bool requireAllTypes = false;
};

static inline bool parseInfParams(const Json& params, InfParams& P, std::string& err) {
  if (!params.isObject()) { err = "params 必须为对象"; return false; }
  const Json* tj = params.find("tiles");
  if (!tj || !tj->isArray()) { err = "params.tiles 必须为数组"; return false; }
  if (tj->arr.empty() || tj->arr.size() > 4) { err = "骨牌种类数量必须在 1..4 之间"; return false; }
  for (size_t i = 0; i < tj->arr.size(); i++) {
    Tile t;
    if (!makeTile(tj->arr[i], (int)i, t, err)) return false;
    P.tiles.push_back(std::move(t));
  }
  int T = (int)P.tiles.size();
  {
    const Json* v = params.find("symmetry");
    if (v && !v->isNull()) {
      if (!v->isString()) { err = "symmetry 必须为字符串"; return false; }
      if (!parseSym(v->s, P.sym)) { err = "symmetry 必须为 translations|rotations|full"; return false; }
    }
  }
  {
    const Json* v = params.find("strategy");
    if (v && !v->isNull()) {
      if (!v->isString()) { err = "strategy 必须为字符串"; return false; }
      if (v->s != "auto" && v->s != "exact" && v->s != "heuristic") { err = "strategy 必须为 auto|exact|heuristic"; return false; }
      P.strategy = v->s;
    }
  }
  auto getInt = [&](const char* key, long long lo, long long hi, long long def, long long& out) -> bool {
    const Json* v = params.find(key);
    if (!v || v->isNull()) { out = def; return true; }
    if (!v->isInteger()) { err = std::string(key) + " 必须为整数"; return false; }
    long long x = v->toInt();
    if (x < lo || x > hi) { err = std::string(key) + " 超出允许范围 [" + std::to_string(lo) + "," + std::to_string(hi) + "]"; return false; }
    out = x;
    return true;
  };
  long long tm = 15000, th = std::min<long long>(8, (long long)std::max(1, (int)std::thread::hardware_concurrency())), sd = 20261111;
  if (!getInt("timeMs", 500, 120000, 15000, tm)) return false;
  if (!getInt("threads", 1, 10, th, th)) return false;
  if (!getInt("seed", LLONG_MIN / 4, LLONG_MAX / 4, 20261111, sd)) return false;
  long long pb = 512, hb = 512, lm = 0;
  if (!getInt("periodBudget", 1, 4096, 512, pb)) return false;
  if (!getInt("heuristicBudget", 1, 4096, 512, hb)) return false;
  int maxN = 0;
  for (const auto& t : P.tiles) maxN = std::max(maxN, t.n);
  long long defLm = std::max(48, std::min(192, 6 * maxN));
  if (!getInt("latticeMaxDet", 1, 4096, defLm, lm)) return false;
  P.timeMs = tm; P.threads = (int)th; P.seed = (uint64_t)sd;
  P.periodBudget = (int)pb; P.heuristicBudget = (int)hb; P.latticeMaxDet = (int)lm;
  {
    const Json* v = params.find("requireAllTypes");
    if (v && !v->isNull()) {
      if (v->type != Json::BOOL) { err = "requireAllTypes 必须为布尔值"; return false; }
      P.requireAllTypes = v->b;
    } else P.requireAllTypes = T > 1;
  }
  if (T == 1) P.requireAllTypes = false;
  return true;
}

static inline bool hnfLess(const HNF& a, const HNF& b) {
  int va[6] = {a.a, a.b, a.c, a.d, a.e, a.f};
  int vb[6] = {b.a, b.b, b.c, b.d, b.e, b.f};
  for (int i = 0; i < 6; i++) if (va[i] != vb[i]) return va[i] < vb[i];
  return false;
}

// Candidate periodic boxes (sorted dims for rotations/full; ordered triples for translations).
static inline std::vector<BoxSpec> periodicCandidates(const std::vector<Tile>& tiles, int sym, int budget, bool requireAllTypes) {
  int T = (int)tiles.size();
  int fullMask = (1 << T) - 1;
  std::vector<uint8_t> sg = semigroupAll(tiles, budget, fullMask);
  int sumN = 0;
  for (const auto& t : tiles) sumN += t.n;
  auto feasible = [&](int D) -> bool {
    if (T == 1) {
      int n = tiles[0].n;
      return D % n == 0 && D >= n;
    }
    if (requireAllTypes) {
      if (D < sumN) return false;
      return sg[(size_t)(D - sumN)] != 0;
    }
    return sg[(size_t)D] != 0;
  };
  bool sortedMode = sym != 0;
  std::vector<BoxSpec> out;
  int b = budget;
  for (int x = 1; x <= b; x++) {
    for (int y = 1; y <= b / x; y++) {
      for (int z = 1; z <= b / (x * y); z++) {
        if (sortedMode && !(x <= y && y <= z)) continue;
        int D = x * y * z;
        if (!feasible(D)) continue;
        BoxSpec s; s.x = x; s.y = y; s.z = z;
        out.push_back(s);
      }
    }
  }
  std::sort(out.begin(), out.end(), [](const BoxSpec& a, const BoxSpec& b) {
    int da = a.D(), db = b.D();
    if (da != db) return da < db;
    if (a.x != b.x) return a.x < b.x;
    if (a.y != b.y) return a.y < b.y;
    return a.z < b.z;
  });
  return out;
}

// Heuristic boxes: small feasible boxes (for tilings) + large balanced boxes (for density lower bounds).
static inline std::vector<BoxSpec> heuristicBoxes(const std::vector<Tile>& tiles, int sym, bool requireAllTypes, int budget, int maxBoxes) {
  int T = (int)tiles.size();
  int fullMask = (1 << T) - 1;
  int sumN = 0;
  for (const auto& t : tiles) sumN += t.n;
  std::vector<std::vector<uint8_t>> sg(1 << T);
  for (int mask = 0; mask <= fullMask; mask++) sg[mask] = semigroupAll(tiles, budget, mask);
  bool sortedMode = sym != 0;
  // sorted bboxes for rotations/full
  std::vector<std::array<int, 3>> sbb(tiles.size());
  for (size_t i = 0; i < tiles.size(); i++) {
    int d[3] = {tiles[i].bx, tiles[i].by, tiles[i].bz};
    std::sort(d, d + 3);
    sbb[i] = {d[0], d[1], d[2]};
  }
  auto fitMask = [&](int x, int y, int z) -> int {
    int mask = 0;
    for (int t = 0; t < T; t++) {
      bool fit;
      if (sortedMode) fit = (sbb[t][0] <= x && sbb[t][1] <= y && sbb[t][2] <= z);
      else fit = (tiles[t].bx <= x && tiles[t].by <= y && tiles[t].bz <= z);
      if (fit) mask |= (1 << t);
    }
    return mask;
  };
  auto feasible = [&](int x, int y, int z) -> bool {
    int mask = fitMask(x, y, z);
    int D = x * y * z;
    if (T == 1) return (mask & 1) && D % tiles[0].n == 0 && D >= tiles[0].n;
    if (requireAllTypes) {
      if (mask != fullMask) return false;
      if (D < sumN) return false;
      return sg[fullMask][(size_t)(D - sumN)] != 0;
    }
    if (mask == 0) return false;
    return sg[mask][(size_t)D] != 0;
  };
  struct HC { int x, y, z, D; double aspect; };
  auto aspectOf = [](int x, int y, int z) {
    int mn = std::min(x, std::min(y, z)), mx = std::max(x, std::max(y, z));
    return (double)mx / (double)std::max(1, mn);
  };
  std::map<int, HC> bestByD;
  auto consider = [&](int x, int y, int z) {
    if (!feasible(x, y, z)) return;
    int D = x * y * z;
    HC c{x, y, z, D, aspectOf(x, y, z)};
    auto it = bestByD.find(D);
    if (it == bestByD.end()) { bestByD[D] = c; return; }
    HC& o = it->second;
    if (c.aspect < o.aspect - 1e-12 || (std::fabs(c.aspect - o.aspect) <= 1e-12 && std::max(c.x, std::max(c.y, c.z)) < std::max(o.x, std::max(o.y, o.z)))) it->second = c;
  };
  if (sortedMode) {
    for (int x = 1; x <= budget; x++)
      for (int y = x; y <= budget / x; y++)
        for (int z = y; z <= budget / (x * y); z++) consider(x, y, z);
  } else {
    for (int x = 1; x <= budget; x++)
      for (int y = 1; y <= budget / x; y++)
        for (int z = 1; z <= budget / (x * y); z++) consider(x, y, z);
  }
  if (bestByD.empty()) return {};
  std::vector<int> dvals;
  for (auto& kv : bestByD) dvals.push_back(kv.first);
  std::vector<HC> chosen;
  std::set<int> usedD;
  for (size_t i = 0; i < dvals.size() && usedD.size() < 4; i++) {
    chosen.push_back(bestByD[dvals[i]]);
    usedD.insert(dvals[i]);
  }
  int targets[4] = {budget, (int)(budget * 0.8), (int)(budget * 0.6), (int)(budget * 0.4)};
  for (int ti = 0; ti < 4; ti++) {
    for (size_t i = dvals.size(); i-- > 0;) {
      if (dvals[i] <= targets[ti] && !usedD.count(dvals[i])) {
        chosen.push_back(bestByD[dvals[i]]);
        usedD.insert(dvals[i]);
        break;
      }
    }
  }
  std::set<std::tuple<int, int, int>> seen;
  std::vector<BoxSpec> out;
  auto addBox = [&](int x, int y, int z) {
    if ((int)out.size() >= maxBoxes) return;
    if (!seen.insert({x, y, z}).second) return;
    if (!feasible(x, y, z)) return;
    BoxSpec s; s.x = x; s.y = y; s.z = z;
    out.push_back(s);
  };
  for (const auto& c : chosen) {
    if (sortedMode) addBox(c.x, c.y, c.z);
    else {
      int dims[3] = {c.x, c.y, c.z};
      std::sort(dims, dims + 3);
      do {
        addBox(dims[0], dims[1], dims[2]);
      } while (std::next_permutation(dims, dims + 3));
    }
  }
  std::sort(out.begin(), out.end(), [](const BoxSpec& a, const BoxSpec& b) {
    int da = a.D(), db = b.D();
    if (da != db) return da < db;
    if (a.x != b.x) return a.x < b.x;
    if (a.y != b.y) return a.y < b.y;
    return a.z < b.z;
  });
  return out;
}

struct TilingRes {
  bool found = false;
  std::string method;
  bool isLattice = false;
  HNF hnf;
  BoxSpec box;
  std::vector<Piece> pieces;
  Json certificate;
  Json display;
  int counts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
  int covered = 0, cellCount = 0;
  int period[3] = {0, 0, 0};
  bool hasPeriod = false;
};

static inline bool prepareLatticeTiling(TilingRes& tr, const Tile& tile, const HNF& h) {
  LatticeCheck lc = checkLattice(tile, h, true);
  if (!lc.ok) return false;
  LatticeBuild lb = buildLattice(tile, h, true);
  if (!lb.ok) return false;
  if (lb.display.find("kind") && lb.display.find("kind")->s == "box") {
    const Json* cov = lb.display.find("coveredCount");
    const Json* cc = lb.display.find("cellCount");
    if (!cov || !cc || cov->toInt() != cc->toInt()) return false;
  }
  tr.found = true;
  tr.method = "lattice-tiling";
  tr.isLattice = true;
  tr.hnf = h;
  tr.pieces = {Piece(0, 0, 0, 0, 0)};
  tr.certificate = lb.certificate;
  tr.display = lb.display;
  for (int i = 0; i < 8; i++) tr.counts[i] = 0;
  tr.counts[0] = 1;
  tr.covered = tile.n;
  tr.cellCount = tile.n;
  tr.hasPeriod = false;
  return true;
}

static inline bool prepareBoxTiling(TilingRes& tr, const std::vector<Tile>& tiles, int sym,
                                    const std::vector<Piece>& pieces, const BoxSpec& box,
                                    const std::string& method, bool requireAllTypes) {
  BoxBuild b = buildBox(tiles, sym, pieces, box.x, box.y, box.z, true, symName(sym));
  if (!b.ok) return false;
  if (!b.tiling) return false;
  if (requireAllTypes) {
    for (size_t i = 0; i < tiles.size(); i++) if (b.counts[i] == 0) return false;
  }
  tr.found = true;
  tr.method = method;
  tr.isLattice = false;
  tr.box = box;
  tr.pieces = pieces;
  tr.certificate = b.certificate;
  tr.display = b.display;
  for (int i = 0; i < 8; i++) tr.counts[i] = b.counts[i];
  tr.covered = b.coveredCells;
  tr.cellCount = b.cellCount;
  tr.period[0] = box.x; tr.period[1] = box.y; tr.period[2] = box.z;
  tr.hasPeriod = true;
  return true;
}

static inline int runInfinite(Run& run, const Json& params) {
  InfParams P;
  std::string err;
  if (!parseInfParams(params, P, err)) {
    run.emitError("INVALID_INPUT", err);
    return 1;
  }
  run.configure(P.timeMs);
  const std::vector<Tile>& tiles = P.tiles;
  int T = (int)tiles.size();
  int sym = P.sym;
  std::string symStr = symName(sym);
  int maxN = 0;
  for (const auto& t : tiles) maxN = std::max(maxN, t.n);
  const int64_t globalDeadline = run.searchDeadlineWall;
  auto wall = []() { return Run::wallMs(); };
  std::vector<std::string> warnings;
  std::string firstId = tiles[0].id;

  // ---------- prepare ----------
  {
    run.phaseStart("prepare", "规范化与准备", "", Json::object());
    std::string summary;
    Json metrics = Json::object();
    metrics.set("tiles", Json::integer(T));
    Json vols = Json::array();
    for (const auto& t : tiles) vols.push(Json::integer(t.n));
    metrics.set("volumes", vols);
    metrics.set("orientations", Json::integer((long long)tiles[0].ori[sym].size()));
    if (T == 1) {
      summary = std::to_string(tiles[0].n) + " 联 · " + std::to_string(tiles[0].ori[sym].size()) + " 朝向 · " + symStr;
    } else {
      int sum = 0;
      for (const auto& t : tiles) sum += t.n;
      summary = std::to_string(T) + " 种骨牌 · 共 " + std::to_string(sum) + " 格 · " + symStr + (P.requireAllTypes ? " · 要求每种至少一次" : "");
    }
    std::string tr = "准备完成：" + std::to_string(T) + " 种骨牌";
    for (int i = 0; i < T; i++) tr += (i ? "、" : " ") + tiles[i].id + "(" + std::to_string(tiles[i].n) + " 联," + std::to_string(tiles[i].ori[sym].size()) + " 朝向)";
    tr += "；对称群 " + symStr + "；策略 " + P.strategy + "；预算 " + std::to_string(P.timeMs) + "ms；" + std::to_string(P.threads) + " 线程";
    run.traceInfo("prepare", tr);
    run.phaseEnd("prepare", "done", summary, "", metrics);
  }

  bool latticeApplicable = (sym == 0 && T == 1);
  bool ltFound = false, ltExhausted = false, ltTimedOut = false;
  long long ltTested = 0, ltTotal = 0;
  HNF ltBasis;
  long long ltP = 0, ltQ = 0, ltR = 0;
  std::string ltSummary;
  bool lpApplicable = latticeApplicable;
  bool lpFound = false, lpProvenOptimal = false, lpTimedOut = false, lpComplete = false;
  long long lpTested = 0;
  HNF lpBasis;
  long long lpP = 0, lpQ = 0, lpR = 0;
  int lpDet = 0;
  std::string lpSummary;
  std::string skipLatticeReason;
  if (!latticeApplicable) skipLatticeReason = "仅平移单骨牌适用；当前为 " + symStr + " 或多种骨牌";
  else if (P.strategy == "heuristic") skipLatticeReason = "heuristic 策略不执行格点穷举";

  if (!latticeApplicable || P.strategy == "heuristic") {
    run.phaseSkip("lattice-tiling", "格点平移密铺穷举", skipLatticeReason);
    run.phaseSkip("lattice-packing", "最优格点堆积穷举", skipLatticeReason);
  } else {
    const Tile& tile = tiles[0];
    int n = tile.n;
    // ---- lattice tiling ----
    {
      run.phaseStart("lattice-tiling", "格点平移密铺穷举", "枚举指数 " + std::to_string(n) + " 的全部 HNF 子格", Json::object());
      auto bases = hnfList(n);
      ltTotal = (long long)bases.size();
      run.traceInfo("lattice-tiling", "测试 " + std::to_string(ltTotal) + " 个指数 " + std::to_string(n) + " 的格点基");
      HNF best;
      bool have = false;
      long long bestPQR = 0;
      for (size_t i = 0; i < bases.size(); i++) {
        if ((i & 15) == 0 && run.outOfTime()) { ltTimedOut = true; break; }
        ltTested++;
        const HNF& h = bases[i];
        if (latticeInjective(tile.norm, h)) {
          long long p, q, r;
          if (!periodBoxP(h, p, q, r)) continue;
          long long pqr = p * q * r;
          bool better = !have || pqr < bestPQR || (pqr == bestPQR && hnfLess(h, best));
          if (better) { best = h; bestPQR = pqr; have = true; }
        }
      }
      ltFound = have;
      ltExhausted = (ltTested == ltTotal);
      if (have) {
        ltBasis = best;
        periodBoxP(best, ltP, ltQ, ltR);
        std::string sum = "找到指数 " + std::to_string(n) + " 的格点密铺：基 [["
          + std::to_string(best.a) + "," + std::to_string(best.b) + "," + std::to_string(best.c) + "],[0,"
          + std::to_string(best.d) + "," + std::to_string(best.e) + "],[0,0," + std::to_string(best.f) + "]]，周期盒 "
          + std::to_string(ltP) + "×" + std::to_string(ltQ) + "×" + std::to_string(ltR) + "（测试 " + std::to_string(ltTested) + "/" + std::to_string(ltTotal) + " 个基）";
        ltSummary = sum;
        run.traceGood("lattice-tiling", "找到格点平移密铺：det=" + std::to_string(n) + "，周期盒 " + std::to_string(ltP) + "×" + std::to_string(ltQ) + "×" + std::to_string(ltR) + "（测试 " + std::to_string(ltTested) + "/" + std::to_string(ltTotal) + "）");
      } else if (ltExhausted) {
        ltSummary = "穷举全部 " + std::to_string(ltTotal) + " 个指数为 " + std::to_string(n) + " 的子格，均非基本域。";
        run.traceWarn("lattice-tiling", "指数 " + std::to_string(n) + " 格点穷举完成：无格点平移密铺（" + std::to_string(ltTested) + "/" + std::to_string(ltTotal) + "）");
      } else {
        ltSummary = "受时间预算限制，仅测试 " + std::to_string(ltTested) + "/" + std::to_string(ltTotal) + " 个指数为 " + std::to_string(n) + " 的子格，未完成。";
        run.traceWarn("lattice-tiling", "指数 " + std::to_string(n) + " 格点穷举超时：已测试 " + std::to_string(ltTested) + "/" + std::to_string(ltTotal));
      }
      Json metrics = Json::object();
      metrics.set("tested", Json::integer(ltTested));
      metrics.set("total", Json::integer(ltTotal));
      metrics.set("found", Json::boolean(ltFound));
      metrics.set("elapsedMs", Json::integer(run.elapsedMs()));
      if (have) {
        Json bestJ = Json::null();
        LatticeBuild lb = buildLattice(tile, ltBasis, true);
        if (lb.ok) bestJ = lb.display;
        Json stats = Json::object();
        stats.set("elapsedMs", Json::integer(run.elapsedMs()));
        stats.set("latticeTested", Json::integer(ltTested));
        stats.set("latticeTotal", Json::integer(ltTotal));
        stats.set("latticeDet", Json::integer(n));
        stats.set("densityPct", Json::number(100.0));
        run.progress("lattice-tiling", "找到格点密铺 · det=" + std::to_string(n) + " · 测试 " + std::to_string(ltTested) + "/" + std::to_string(ltTotal), stats, bestJ, bestJ, true);
      } else {
        Json stats = Json::object();
        stats.set("elapsedMs", Json::integer(run.elapsedMs()));
        stats.set("latticeTested", Json::integer(ltTested));
        stats.set("latticeTotal", Json::integer(ltTotal));
        stats.set("latticeDet", Json::integer(n));
        run.progress("lattice-tiling", "测试格点基 " + std::to_string(ltTested) + "/" + std::to_string(ltTotal), stats, Json::null(), Json::null(), true);
      }
      std::string st = (ltTimedOut && !ltExhausted) ? "timeout" : "done";
      run.phaseEnd("lattice-tiling", st, ltSummary, "", metrics);
    }
    // ---- lattice packing ----
    {
      run.phaseStart("lattice-packing", "最优格点堆积穷举", "从 det=" + std::to_string(n) + " 递增至 latticeMaxDet=" + std::to_string(P.latticeMaxDet), Json::object());
      if (ltFound) {
        lpFound = true;
        lpBasis = ltBasis;
        lpDet = n;
        lpP = ltP; lpQ = ltQ; lpR = ltR;
        lpProvenOptimal = true;
        lpComplete = true;
        lpTested = ltTested;
        lpSummary = "格点平移密铺已在指数 " + std::to_string(n) + " 成立，格点堆积最优 det=" + std::to_string(n) + "（密度 100%）。";
        run.traceInfo("lattice-packing", "格点密铺已成立：格点堆积最优 det=" + std::to_string(n) + "（密度 100%）");
      } else if (!ltExhausted) {
        lpTimedOut = true;
        lpTested = ltTested;
        lpSummary = "时间预算耗尽，格点堆积穷举未完成（已测试 " + std::to_string(ltTested) + " 个基）。";
        run.traceWarn("lattice-packing", "格点堆积穷举因时间预算未完成");
      } else {
        lpTested = ltTested;
        bool aborted = false;
        bool have = false;
        HNF best;
        long long bestPQR = 0;
        int det0 = 0;
        for (int D = n + 1; D <= P.latticeMaxDet; D++) {
          if (run.outOfTime()) { aborted = true; break; }
          auto bases = hnfList(D);
          for (size_t i = 0; i < bases.size(); i++) {
            if ((i & 15) == 0 && run.outOfTime()) { aborted = true; break; }
            lpTested++;
            if (latticeInjective(tile.norm, bases[i])) {
              long long p, q, r;
              if (!periodBoxP(bases[i], p, q, r)) continue;
              long long pqr = p * q * r;
              bool better = !have || pqr < bestPQR || (pqr == bestPQR && hnfLess(bases[i], best));
              if (better) { best = bases[i]; bestPQR = pqr; have = true; det0 = D; }
            }
          }
          if (aborted) break;
          if (have) break;
        }
        if (have) {
          lpFound = true;
          lpBasis = best;
          lpDet = det0;
          lpProvenOptimal = true;
          periodBoxP(best, lpP, lpQ, lpR);
          lpComplete = !aborted;
          lpSummary = "指数 " + std::to_string(n) + ".." + std::to_string(det0 - 1) + " 无单射格点；指数 " + std::to_string(det0) + " 首次找到格点单射（共测试 " + std::to_string(lpTested) + " 个基），周期盒 " + std::to_string(lpP) + "×" + std::to_string(lpQ) + "×" + std::to_string(lpR) + "。";
          run.traceGood("lattice-packing", "指数 " + std::to_string(n) + ".." + std::to_string(det0 - 1) + " 无单射格点；指数 " + std::to_string(det0) + " 首次找到格点单射（测试 " + std::to_string(lpTested) + " 个基）");
        } else if (aborted) {
          lpTimedOut = true;
          lpSummary = "格点堆积穷举超时：已测试 " + std::to_string(lpTested) + " 个基，在指数 ≤ " + std::to_string(P.latticeMaxDet) + " 内未找到单射格点。";
          run.traceWarn("lattice-packing", "格点堆积穷举超时（已测试 " + std::to_string(lpTested) + " 个基）");
        } else {
          lpSummary = "指数 " + std::to_string(n) + ".." + std::to_string(P.latticeMaxDet) + " 共测试 " + std::to_string(lpTested) + " 个基，均无单射格点；未找到格点平移堆积（搜索上限 " + std::to_string(P.latticeMaxDet) + "）。";
          run.traceWarn("lattice-packing", "格点堆积穷举完成：指数 ≤ " + std::to_string(P.latticeMaxDet) + " 无单射格点（" + std::to_string(lpTested) + " 个基）");
        }
      }
      Json metrics = Json::object();
      metrics.set("tested", Json::integer(lpTested));
      metrics.set("found", Json::boolean(lpFound));
      metrics.set("provenOptimal", Json::boolean(lpFound && lpProvenOptimal));
      metrics.set("det", lpFound ? Json::integer(lpDet) : Json::null());
      metrics.set("searchMaxDet", Json::integer(P.latticeMaxDet));
      metrics.set("elapsedMs", Json::integer(run.elapsedMs()));
      Json bestJ = Json::null();
      if (lpFound) {
        LatticeBuild lb = buildLattice(tile, lpBasis, lpDet == n);
        if (lb.ok) bestJ = lb.display;
      }
      Json stats = Json::object();
      stats.set("elapsedMs", Json::integer(run.elapsedMs()));
      stats.set("latticeTested", Json::integer(lpTested));
      stats.set("latticeDet", Json::integer(lpFound ? lpDet : P.latticeMaxDet));
      stats.set("densityPct", Json::number(lpFound ? (double)n * 100.0 / lpDet : 0.0));
      std::string msg;
      if (lpFound) msg = "格点堆积最优 det=" + std::to_string(lpDet) + " · 密度 " + fmtPct((double)n * 100.0 / lpDet) + "%";
      else msg = "格点堆积搜索：" + std::to_string(lpTested) + " 个基，det ≤ " + std::to_string(P.latticeMaxDet);
      run.progress("lattice-packing", msg, stats, bestJ, bestJ, true);
      std::string st = (lpTimedOut && !lpFound) ? "timeout" : "done";
      run.phaseEnd("lattice-packing", st, lpSummary, "", metrics);
    }
  }
  // latticeExhausted / packingOptimal flags
  bool latticeTilingExhausted = latticeApplicable && ltExhausted;
  bool latticePackingOptimal = latticeApplicable && lpFound && lpProvenOptimal;

  bool tilingFound = false;
  TilingRes tiling;
  if (ltFound) {
    TilingRes tr;
    if (prepareLatticeTiling(tr, tiles[0], ltBasis)) tilingFound = true, tiling = tr;
    else warnings.push_back("格点密铺证书自检失败，已忽略");
  }

  struct HeurValid {
    bool have = false;
    bool isTiling = false;
    BoxBuild build;
    int box[3] = {0, 0, 0};
    HeuristicOutcome out;
  } heur;

  auto doHeuristic = [&](int64_t deadlineWall) {
    const std::string label = "启发式密铺与密度搜索";
    if (deadlineWall <= wall() + 2) {
      run.phaseSkip("heuristic", label, "时间预算已用尽，跳过启发式");
      return;
    }
    if (deadlineWall > globalDeadline) deadlineWall = globalDeadline;
    run.phaseStart("heuristic", label, "多起点随机贪心 + 大邻域搜索（LNS），多线程", Json::object());
    auto boxes = heuristicBoxes(tiles, sym, P.requireAllTypes, P.heuristicBudget, 24);
    run.traceInfo("heuristic", "开始启发式：" + std::to_string(boxes.size()) + " 个周期盒（体积 ≤ " + std::to_string(P.heuristicBudget) + "），" + std::to_string(P.threads) + " 线程");
    HeuristicOutcome o = runInfiniteHeuristic(run, tiles, sym, boxes, P.requireAllTypes ? 1 : 0, P.threads, P.seed, deadlineWall);
    bool ok = false;
    BoxBuild bb;
    if (o.have) {
      bb = buildBox(tiles, sym, o.pieces, o.bx, o.by, o.bz, true, symStr);
      ok = bb.ok;
      if (ok && P.requireAllTypes) {
        for (int i = 0; i < T; i++) if (bb.counts[i] == 0) ok = false;
      }
    }
    heur.have = o.have;
    heur.out = o;
    heur.build = bb;
    heur.box[0] = o.bx; heur.box[1] = o.by; heur.box[2] = o.bz;
    heur.isTiling = ok && bb.tiling;
    if (o.have && !ok) {
      warnings.push_back("启发式结果未通过自检，已丢弃");
      run.traceWarn("heuristic", "启发式结果未通过证书自检，已丢弃");
    }
    if (ok && bb.tiling && !tilingFound) {
      TilingRes tr;
      if (prepareBoxTiling(tr, tiles, sym, o.pieces, BoxSpec{o.bx, o.by, o.bz}, "heuristic", P.requireAllTypes)) {
        tilingFound = true;
        tiling = tr;
      } else {
        heur.isTiling = false;
        warnings.push_back("启发式完全密铺证书自检失败，已忽略");
      }
    }
    Json metrics = Json::object();
    metrics.set("boxes", Json::integer(o.boxesBuilt));
    metrics.set("threads", Json::integer(P.threads));
    metrics.set("restarts", Json::integer(o.restarts));
    metrics.set("iterations", Json::integer(o.iterations));
    metrics.set("improvements", Json::integer(o.improvements));
    metrics.set("elapsedMs", Json::integer(run.elapsedMs()));
    std::string summary;
    std::string detail = "在 " + std::to_string(o.boxesBuilt) + " 个周期盒上运行 " + std::to_string(P.threads) + " 线程多起点贪心 + LNS";
    if (ok) {
      double pct = o.D > 0 ? (double)o.covered * 100.0 / o.D : 0.0;
      metrics.set("bestCovered", Json::integer(o.covered));
      metrics.set("bestPeriodCells", Json::integer(o.D));
      metrics.set("densityPct", Json::number(pct));
      if (bb.tiling) {
        summary = "启发式达到 100%：在 " + std::to_string(o.bx) + "×" + std::to_string(o.by) + "×" + std::to_string(o.bz) + " 周期盒构造 " + std::to_string((int)o.pieces.size()) + " 块完全密铺";
        run.traceGood("heuristic", "启发式达到 100%，得到周期盒密铺证书（" + std::to_string(o.bx) + "×" + std::to_string(o.by) + "×" + std::to_string(o.bz) + "，" + std::to_string(o.pieces.size()) + " 块）");
      } else {
        summary = "最佳覆盖 " + std::to_string(o.covered) + "/" + std::to_string(o.D) + "（" + fmtPct(pct) + "%），未达到 100%";
        run.traceInfo("heuristic", "启发式阶段最佳覆盖 " + std::to_string(o.covered) + "/" + std::to_string(o.D) + "（" + fmtPct(pct) + "%）；" + std::to_string(o.restarts) + " 次重启，" + std::to_string(o.iterations) + " 次 LNS 迭代");
      }
    } else {
      summary = "未构造出可行周期堆积";
      run.traceWarn("heuristic", "启发式未构造出可行周期堆积");
    }
    run.phaseEnd("heuristic", "done", summary, detail, metrics);
  };

  // periodic exact state
  bool perAttempted = false, perCompleted = false, perTimedOut = false;
  long long perBoxesTested = 0, perBoxesCompleted = 0, perBoxesTotal = 0;
  uint64_t perNodes = 0, perBacktracks = 0, perPruned = 0, perPlacements = 0;
  std::string perSummary = "未执行周期盒精确覆盖";
  bool perFound = false;

  // cache heuristic best display for progress.best during periodic search
  Json heurBestDisplay = Json::null();
  int heurBestCov = 0, heurBestD = 0;
  if (heur.have && heur.build.ok && !heur.isTiling) {
    heurBestDisplay = heur.build.display;
    heurBestCov = heur.build.coveredCells;
    heurBestD = heur.build.cellCount;
  }

  auto doPeriodic = [&](int64_t deadlineWall) {
    const std::string label = "周期盒精确覆盖";
    if (deadlineWall <= wall() + 2) {
      run.phaseSkip("periodic-exact", label, "时间预算已用尽，跳过周期盒精确搜索");
      perSummary = "未执行（时间预算已用尽）";
      return;
    }
    if (deadlineWall > globalDeadline) deadlineWall = globalDeadline;
    run.phaseStart("periodic-exact", label, "枚举体积 ≤ periodBudget 的轴对齐周期盒，位棋盘 MRV/Algorithm X 精确覆盖", Json::object());
    auto cands = periodicCandidates(tiles, sym, P.periodBudget, P.requireAllTypes);
    perBoxesTotal = (long long)cands.size();
    perAttempted = true;
    run.traceInfo("periodic-exact", "候选周期盒 " + std::to_string(perBoxesTotal) + " 个（体积 ≤ " + std::to_string(P.periodBudget) + "，" + (sym == 0 ? "有序三元组" : "x≤y≤z") + "）");
    std::vector<uint8_t> status(cands.size(), 0); // 0 todo, 1 incomplete, 2 complete
    long long nonDone = perBoxesTotal;
    std::vector<int> minC((size_t)T);
    for (int i = 0; i < T; i++) minC[(size_t)i] = (T > 1 && P.requireAllTypes) ? 1 : 0;
    Json lastBest = Json::null();
    int lastBestCov = 0, lastBestD = 0;
    auto snapshotBest = [&]() {
      if (heur.have && heur.build.ok && !heur.isTiling) {
        lastBest = heur.build.display; lastBestCov = heur.build.coveredCells; lastBestD = heur.build.cellCount;
      } else { lastBest = Json::null(); lastBestCov = 0; lastBestD = 0; }
    };
    snapshotBest();
    int64_t lastProg = -100000;
    auto emitProgress = [&](const BoxSpec* curBox, const std::vector<Piece>* partial, bool force, const std::string& msgPrefix) {
      int64_t now = run.elapsedMs();
      if (!force && now - lastProg < 110) return;
      Json stats = Json::object();
      stats.set("elapsedMs", Json::integer(now));
      stats.set("boxesTested", Json::integer(perBoxesTested));
      stats.set("boxesCompleted", Json::integer(perBoxesCompleted));
      stats.set("boxesPlanned", Json::integer(perBoxesTotal));
      stats.set("boxesTotal", Json::integer(perBoxesTotal));
      if (curBox) {
        Json bd = Json::array(); bd.push(Json::integer(curBox->x)); bd.push(Json::integer(curBox->y)); bd.push(Json::integer(curBox->z));
        stats.set("boxDims", std::move(bd));
        stats.set("boxVolume", Json::integer(curBox->D()));
      }
      stats.set("nodes", Json::integer((long long)perNodes));
      stats.set("backtracks", Json::integer((long long)perBacktracks));
      stats.set("pruned", Json::integer((long long)perPruned));
      stats.set("placements", Json::integer((long long)perPlacements));
      stats.set("densityPct", Json::number(lastBestD > 0 ? (double)lastBestCov * 100.0 / lastBestD : 0.0));
      stats.set("bestCovered", Json::integer(lastBestCov));
      stats.set("bestPeriodCells", Json::integer(lastBestD));
      Json current = Json::null();
      if (curBox && partial && !partial->empty()) {
        BoxBuild cb = buildBox(tiles, sym, *partial, curBox->x, curBox->y, curBox->z, true, symStr);
        if (cb.ok) current = cb.display;
      }
      std::string msg = msgPrefix;
      if (msg.empty()) {
        if (curBox) msg = "周期盒 " + std::to_string(curBox->x) + "×" + std::to_string(curBox->y) + "×" + std::to_string(curBox->z) + " · 已测 " + std::to_string(perBoxesTested) + "/" + std::to_string(perBoxesTotal) + " 盒 · 完成 " + std::to_string(perBoxesCompleted);
        else msg = "周期盒搜索 " + std::to_string(perBoxesCompleted) + "/" + std::to_string(perBoxesTotal) + " 盒";
      }
      if (run.progress("periodic-exact", msg, stats, current, lastBest, force)) lastProg = now;
    };
    auto buildPartial = [&](const PeriodicSolver& solver, int bx, int by, int bz) {
      std::vector<Piece> pcs;
      pcs.reserve(solver.sol.size());
      for (uint32_t p : solver.sol) {
        const Placement& pl = solver.ps->pl[p];
        pcs.emplace_back((int)pl.type, (int)pl.orient, pl.ax, pl.ay, pl.az);
      }
      return pcs;
    };
    BoxSpec foundBox;
    std::vector<Piece> foundPieces;
    int foundCounts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
    bool perAbortedByTime = false;
    while (nonDone > 0) {
      if (wall() >= deadlineWall) { perAbortedByTime = true; break; }
      bool progressAny = false;
      for (size_t bi = 0; bi < cands.size(); bi++) {
        if (status[bi] == 2) continue;
        if (wall() >= deadlineWall) { perAbortedByTime = true; break; }
        long long remTime = deadlineWall - wall();
        long long cap = std::max<long long>(25, remTime * 4 / std::max<long long>(1, nonDone));
        int64_t boxDeadline = std::min(deadlineWall, wall() + cap);
        const BoxSpec& b = cands[bi];
        PlacementSet ps = buildPlacements(tiles, sym, b.x, b.y, b.z, true, boxDeadline);
        bool buildTimedOut = (wall() >= boxDeadline);
        if (buildTimedOut) {
          if (status[bi] == 0) { status[bi] = 1; perBoxesTested++; }
          progressAny = true;
          continue;
        }
        perPlacements += (long long)ps.P();
        if (status[bi] == 0) { status[bi] = 1; perBoxesTested++; }
        std::vector<uint8_t> sg = semigroupAll(tiles, b.D(), (1 << T) - 1);
        PeriodicSolver solver;
        solver.init(ps, tiles, minC, sg, 0, false, boxDeadline, 0);
        solver.onTick = [&]() {
          std::vector<Piece> partial = buildPartial(solver, b.x, b.y, b.z);
          int64_t now = run.elapsedMs();
          perNodes += 0; // nodes are accumulated after run
          if (now - lastProg >= 110) {
            // approximate aggregate node count
            Json stats = Json::object();
            stats.set("elapsedMs", Json::integer(now));
            stats.set("boxesTested", Json::integer(perBoxesTested));
            stats.set("boxesCompleted", Json::integer(perBoxesCompleted));
            stats.set("boxesPlanned", Json::integer(perBoxesTotal));
            stats.set("boxesTotal", Json::integer(perBoxesTotal));
            Json bd = Json::array(); bd.push(Json::integer(b.x)); bd.push(Json::integer(b.y)); bd.push(Json::integer(b.z));
            stats.set("boxDims", std::move(bd));
            stats.set("boxVolume", Json::integer(b.D()));
            stats.set("nodes", Json::integer((long long)(perNodes + solver.nodes)));
            stats.set("backtracks", Json::integer((long long)(perBacktracks + solver.backtracks)));
            stats.set("pruned", Json::integer((long long)(perPruned + solver.pruned)));
            stats.set("placements", Json::integer((long long)perPlacements));
            stats.set("densityPct", Json::number(lastBestD > 0 ? (double)lastBestCov * 100.0 / lastBestD : 0.0));
            stats.set("bestCovered", Json::integer(lastBestCov));
            stats.set("bestPeriodCells", Json::integer(lastBestD));
            Json current = Json::null();
            if (!partial.empty()) {
              BoxBuild cb = buildBox(tiles, sym, partial, b.x, b.y, b.z, true, symStr);
              if (cb.ok) current = cb.display;
            }
            std::string msg = "周期盒 " + std::to_string(b.x) + "×" + std::to_string(b.y) + "×" + std::to_string(b.z) + " · 已测 " + std::to_string(perBoxesTested) + "/" + std::to_string(perBoxesTotal) + " 盒";
            if (run.progress("periodic-exact", msg, stats, current, lastBest, false)) lastProg = now;
          }
        };
        bool ok = solver.run();
        perNodes += solver.nodes;
        perBacktracks += solver.backtracks;
        perPruned += solver.pruned;
        if (ok) {
          foundBox = b;
          foundPieces = buildPartial(solver, b.x, b.y, b.z);
          for (const auto& p : foundPieces) foundCounts[p.type]++;
          foundCounts[0] = foundCounts[0];
          // counts for all types
          for (int i = 0; i < 8; i++) foundCounts[i] = 0;
          for (const auto& p : foundPieces) foundCounts[p.type]++;
          perFound = true;
          status[bi] = 2;
          perBoxesCompleted++;
          nonDone--;
          break;
        }
        if (solver.aborted && solver.abortReason == 1) {
          // slice expired (or global deadline); mark incomplete and continue
          progressAny = true;
          if (wall() >= deadlineWall) { perAbortedByTime = true; break; }
          continue;
        }
        // exhaustive conclusion for this box: no tiling
        status[bi] = 2;
        perBoxesCompleted++;
        nonDone--;
        progressAny = true;
        if ((perBoxesCompleted % 8) == 0 || nonDone == 0) emitProgress(&b, nullptr, false, "");
      }
      if (perFound) break;
      if (perAbortedByTime) break;
      if (!progressAny) break;
      if (wall() < deadlineWall && nonDone > 0) emitProgress(nullptr, nullptr, false, "");
    }
    if (perFound) {
      perCompleted = false;
      perTimedOut = false;
      TilingRes tr;
      if (prepareBoxTiling(tr, tiles, sym, foundPieces, foundBox, "periodic-exact", P.requireAllTypes)) {
        if (!tilingFound) { tilingFound = true; tiling = tr; }
        run.traceGood("periodic-exact", "周期盒 " + std::to_string(foundBox.x) + "×" + std::to_string(foundBox.y) + "×" + std::to_string(foundBox.z) + "（" + std::to_string(foundBox.D()) + " 格）精确覆盖完成：找到 " + std::to_string(foundPieces.size()) + " 块完全密铺");
        perSummary = "在 " + std::to_string(foundBox.x) + "×" + std::to_string(foundBox.y) + "×" + std::to_string(foundBox.z) + " 周期盒中找到 " + std::to_string(foundPieces.size()) + " 块完全密铺（已测 " + std::to_string(perBoxesTested) + "/" + std::to_string(perBoxesTotal) + " 盒）。";
      } else {
        warnings.push_back("周期精确搜索找到的完全密铺未通过证书自检，已忽略");
        run.traceWarn("periodic-exact", "找到的完全密铺未通过证书自检，已忽略");
        perSummary = "找到的完全密铺未通过自检。";
      }
      if (wall() >= deadlineWall && perBoxesCompleted < perBoxesTotal) perTimedOut = false;
    } else {
      perCompleted = (perBoxesCompleted == perBoxesTotal) && (nonDone == 0);
      perTimedOut = !perCompleted;
      if (perCompleted) {
        perSummary = "已穷举体积 ≤ " + std::to_string(P.periodBudget) + " 的全部 " + std::to_string(perBoxesTotal) + " 个候选周期盒，均无完全密铺。";
        run.traceWarn("periodic-exact", "周期盒精确覆盖完成：全部 " + std::to_string(perBoxesTotal) + " 个候选盒无完全密铺（体积 ≤ " + std::to_string(P.periodBudget) + "）");
      } else {
        perSummary = "受时间预算限制，周期盒精确覆盖未完成：已完成 " + std::to_string(perBoxesCompleted) + "/" + std::to_string(perBoxesTotal) + " 个候选盒；未完成部分不构成否定证明。";
        run.traceWarn("periodic-exact", "周期盒精确覆盖超时：已完成 " + std::to_string(perBoxesCompleted) + "/" + std::to_string(perBoxesTotal) + " 个候选盒；未完成部分不构成否定证明");
      }
    }
    // final progress (force)
    emitProgress(nullptr, nullptr, true, "");
    Json metrics = Json::object();
    metrics.set("boxesTested", Json::integer(perBoxesTested));
    metrics.set("boxesCompleted", Json::integer(perBoxesCompleted));
    metrics.set("boxesTotal", Json::integer(perBoxesTotal));
    metrics.set("nodes", Json::integer((long long)perNodes));
    metrics.set("backtracks", Json::integer((long long)perBacktracks));
    metrics.set("pruned", Json::integer((long long)perPruned));
    metrics.set("elapsedMs", Json::integer(run.elapsedMs()));
    std::string st = perFound || perCompleted ? "done" : "timeout";
    run.phaseEnd("periodic-exact", st, perSummary, "", metrics);
  };

  // ---- orchestrate strategies ----
  if (P.strategy == "heuristic") {
    doHeuristic(globalDeadline);
    run.phaseSkip("periodic-exact", "周期盒精确覆盖", "heuristic 策略不执行周期盒精确穷举");
    perSummary = "未执行（heuristic 策略）";
  } else if (P.strategy == "auto") {
    bool skipHeur = tilingFound; // lattice tiling
    if (skipHeur) {
      run.phaseSkip("heuristic", "启发式密铺与密度搜索", "格点平移密铺已成立，无需启发式搜索");
      run.phaseSkip("periodic-exact", "周期盒精确覆盖", "格点密铺已成立，跳过周期盒精确搜索");
      perSummary = "未执行（格点密铺已成立）";
    } else {
      int64_t slice = run.startWall + (int64_t)((double)P.timeMs * 0.55);
      int64_t heurDeadline = std::min(globalDeadline, std::max(slice, wall() + 25));
      doHeuristic(heurDeadline);
      if (tilingFound) {
        run.phaseSkip("periodic-exact", "周期盒精确覆盖", "启发式已构造 100% 密铺证书，跳过周期盒精确搜索");
        perSummary = "未执行（启发式已达到 100% 密铺）";
      } else {
        doPeriodic(globalDeadline);
      }
    }
  } else { // exact
    if (tilingFound) {
      run.phaseSkip("periodic-exact", "周期盒精确覆盖", "格点平移密铺已成立，跳过周期盒精确搜索");
      run.phaseSkip("heuristic", "启发式密铺与密度搜索", "格点平移密铺已成立，无需启发式搜索");
      perSummary = "未执行（格点密铺已成立）";
    } else {
      int64_t perSlice = run.startWall + (int64_t)((double)P.timeMs * 0.70);
      int64_t perDeadline = std::min(globalDeadline, std::max(perSlice, wall() + 25));
      doPeriodic(perDeadline);
      if (tilingFound) {
        run.phaseSkip("heuristic", "启发式密铺与密度搜索", "周期精确搜索已构造 100% 密铺证书，无需启发式");
      } else {
        doHeuristic(globalDeadline);
      }
    }
  }

  // ---------- finalize ----------
  run.phaseStart("finalize", "证书校验与汇总", "", Json::object());
  // Re-verify candidates
  bool reTilingFound = tilingFound;
  if (reTilingFound) {
    if (tiling.isLattice) {
      if (!checkLattice(tiles[0], tiling.hnf, true).ok) reTilingFound = false;
    } else {
      BoxCheck bc = checkBoxPieces(tiles, sym, tiling.pieces, tiling.box.x, tiling.box.y, tiling.box.z, true);
      if (!bc.ok) reTilingFound = false;
      else if (P.requireAllTypes) {
        for (int i = 0; i < T; i++) if (bc.counts[i] == 0) reTilingFound = false;
      }
    }
    if (!reTilingFound) {
      warnings.push_back("最终密铺证书自检失败，已丢弃该证书");
      tiling = TilingRes();
    }
  }
  bool lpCertOk = false;
  Json lpCert = Json::null(), lpDisplay = Json::null();
  if (latticeApplicable && lpFound) {
    if (checkLattice(tiles[0], lpBasis, false).ok) {
      LatticeBuild lb = buildLattice(tiles[0], lpBasis, lpDet == tiles[0].n);
      if (lb.ok) {
        lpCertOk = true;
        lpCert = lb.certificate;
        lpDisplay = lb.display;
      }
    }
    if (!lpCertOk) warnings.push_back("格点堆积证书自检失败，已忽略");
  }
  bool heurCertOk = heur.have && heur.build.ok && !heur.isTiling;
  if (heurCertOk) {
    BoxCheck bc = checkBoxPieces(tiles, sym, heur.out.pieces, heur.box[0], heur.box[1], heur.box[2], true);
    if (!bc.ok) heurCertOk = false;
    if (heurCertOk && P.requireAllTypes) {
      for (int i = 0; i < T; i++) if (bc.counts[i] == 0) heurCertOk = false;
    }
    if (!heurCertOk) warnings.push_back("启发式构造证书自检失败，已忽略");
  }

  // tiling object
  Json tilingJ = Json::object();
  Json densityJ = Json::object();
  double bestPct = 0.0;
  int bestCovered = 0, bestPeriodCells = 0;
  std::string bestMethod;
  bool tilingFoundFinal = reTilingFound;
  if (tilingFoundFinal) {
    int copies = tiling.isLattice ? 1 : (int)tiling.pieces.size();
    Json counts = Json::array();
    for (int i = 0; i < T; i++) counts.push(Json::integer(tiling.counts[i]));
    tilingJ.set("found", Json::boolean(true));
    tilingJ.set("method", Json::string(tiling.method));
    if (tiling.hasPeriod) {
      Json p = Json::array(); p.push(Json::integer(tiling.period[0])); p.push(Json::integer(tiling.period[1])); p.push(Json::integer(tiling.period[2]));
      tilingJ.set("period", std::move(p));
    } else tilingJ.set("period", Json::null());
    tilingJ.set("copies", Json::integer(copies));
    tilingJ.set("counts", std::move(counts));
    tilingJ.set("certificate", tiling.certificate);
    tilingJ.set("display", tiling.display);
    // density = tiling
    Json period = Json::null();
    if (tiling.hasPeriod) {
      period = Json::array();
      period.push(Json::integer(tiling.period[0])); period.push(Json::integer(tiling.period[1])); period.push(Json::integer(tiling.period[2]));
    }
    std::string frac = std::to_string(tiling.covered) + "/" + std::to_string(tiling.cellCount);
    densityJ.set("percent", Json::number(100.0));
    densityJ.set("coveredCells", Json::integer(tiling.covered));
    densityJ.set("periodCells", Json::integer(tiling.cellCount));
    densityJ.set("fraction", Json::string(frac));
    densityJ.set("period", period);
    densityJ.set("lowerBoundPct", Json::number(100.0));
    densityJ.set("upperBoundPct", Json::number(100.0));
    densityJ.set("optimality", Json::string("proven-tiling"));
    std::string dm = tiling.isLattice ? "lattice-tiling" : (tiling.method == "heuristic" ? "heuristic" : "exact");
    densityJ.set("method", Json::string(dm));
    Json counts2 = Json::array();
    for (int i = 0; i < T; i++) counts2.push(Json::integer(tiling.counts[i]));
    densityJ.set("counts", std::move(counts2));
    densityJ.set("certificate", tiling.certificate);
    densityJ.set("display", tiling.display);
    bestPct = 100.0;
    bestCovered = tiling.covered;
    bestPeriodCells = tiling.cellCount;
    bestMethod = dm;
  } else {
    tilingJ.set("found", Json::boolean(false));
    tilingJ.set("method", Json::null());
    tilingJ.set("period", Json::null());
    tilingJ.set("copies", Json::integer(0));
    Json counts = Json::array();
    for (int i = 0; i < T; i++) counts.push(Json::integer(0));
    tilingJ.set("counts", std::move(counts));
    tilingJ.set("certificate", Json::null());
    tilingJ.set("display", Json::null());
    // pick density candidate
    struct DC {
      bool valid = false;
      int covered = 0, periodCells = 1;
      bool lattice = false;
      bool hasPeriod = false;
      int period[3] = {0, 0, 0};
      std::string method, optimality;
      Json certificate = Json::null(), display = Json::null();
      int counts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
    } best;
    auto better = [](const DC& a, const DC& b) {
      if (!b.valid) return true;
      long long lhs = (long long)a.covered * b.periodCells;
      long long rhs = (long long)b.covered * a.periodCells;
      if (lhs != rhs) return lhs > rhs;
      if (a.lattice != b.lattice) return a.lattice;
      if (a.covered != b.covered) return a.covered > b.covered;
      return a.periodCells < b.periodCells;
    };
    if (lpCertOk) {
      DC c;
      c.valid = true;
      c.covered = tiles[0].n;
      c.periodCells = lpDet;
      c.lattice = true;
      c.hasPeriod = false;
      c.method = "lattice-packing";
      c.optimality = lpProvenOptimal ? "proven-lattice" : "best-found";
      c.certificate = lpCert;
      c.display = lpDisplay;
      c.counts[0] = 1;
      if (better(c, best)) best = c;
    }
    if (heurCertOk) {
      DC c;
      c.valid = true;
      c.covered = heur.build.coveredCells;
      c.periodCells = heur.build.cellCount;
      c.lattice = false;
      c.hasPeriod = true;
      c.period[0] = heur.box[0]; c.period[1] = heur.box[1]; c.period[2] = heur.box[2];
      c.method = "heuristic";
      c.optimality = "best-found";
      c.certificate = heur.build.certificate;
      c.display = heur.build.display;
      for (int i = 0; i < 8; i++) c.counts[i] = heur.build.counts[i];
      if (better(c, best)) best = c;
    }
    if (best.valid) {
      double pct = (double)best.covered * 100.0 / best.periodCells;
      bestPct = pct; bestCovered = best.covered; bestPeriodCells = best.periodCells; bestMethod = best.method;
      densityJ.set("percent", Json::number(pct));
      densityJ.set("coveredCells", Json::integer(best.covered));
      densityJ.set("periodCells", Json::integer(best.periodCells));
      densityJ.set("fraction", Json::string(std::to_string(best.covered) + "/" + std::to_string(best.periodCells)));
      if (best.hasPeriod) {
        Json p = Json::array(); p.push(Json::integer(best.period[0])); p.push(Json::integer(best.period[1])); p.push(Json::integer(best.period[2]));
        densityJ.set("period", std::move(p));
      } else densityJ.set("period", Json::null());
      densityJ.set("lowerBoundPct", Json::number(pct));
      densityJ.set("upperBoundPct", Json::null());
      densityJ.set("optimality", Json::string(best.optimality));
      densityJ.set("method", Json::string(best.method));
      Json counts = Json::array();
      for (int i = 0; i < T; i++) counts.push(Json::integer(best.counts[i]));
      densityJ.set("counts", std::move(counts));
      densityJ.set("certificate", best.certificate);
      densityJ.set("display", best.display);
    } else {
      densityJ.set("percent", Json::number(0.0));
      densityJ.set("coveredCells", Json::integer(0));
      densityJ.set("periodCells", Json::null());
      densityJ.set("fraction", Json::string("0/0"));
      densityJ.set("period", Json::null());
      densityJ.set("lowerBoundPct", Json::number(0.0));
      densityJ.set("upperBoundPct", Json::null());
      densityJ.set("optimality", Json::string("best-found"));
      densityJ.set("method", Json::null());
      Json counts = Json::array();
      for (int i = 0; i < T; i++) counts.push(Json::integer(0));
      densityJ.set("counts", std::move(counts));
      densityJ.set("certificate", Json::null());
      densityJ.set("display", Json::null());
    }
  }

  // proof.periodicSearch
  Json perJ = Json::object();
  perJ.set("attempted", Json::boolean(perAttempted));
  perJ.set("completed", Json::boolean(perCompleted));
  perJ.set("timedOut", Json::boolean(perTimedOut));
  perJ.set("maxVolume", Json::integer(P.periodBudget));
  perJ.set("boxesTested", Json::integer(perBoxesTested));
  perJ.set("boxesTotal", Json::integer(perBoxesTotal));
  perJ.set("boxesCompleted", Json::integer(perBoxesCompleted));
  perJ.set("summary", Json::string(perSummary));
  bool provenNoLatticeTiling = latticeApplicable && !ltFound && ltExhausted;

  Json proof = Json::object();
  // tiling proof
  {
    Json p = Json::object();
    std::string status, method, scope;
    if (tilingFoundFinal) {
      status = "certified";
      method = tiling.method;
      if (tiling.isLattice) scope = "仅平移单骨牌下，由 HNF 格点证书证明存在密度 100% 的格点平移密铺；未声明最小周期。";
      else scope = "存在性由周期盒证书证明；未声明最小周期。";
    } else if (perAttempted && perCompleted) {
      if (provenNoLatticeTiling) {
        status = "none";
        method = "lattice-tiling+periodic-exact";
        scope = "已穷举全部指数 n 的 HNF 格点与体积 ≤ periodBudget 的候选周期盒；不排除更大周期的密铺，也未排除允许旋转/镜像时的密铺。";
      } else {
        status = "none";
        method = "periodic-exact";
        scope = "已穷举体积 ≤ periodBudget 的全部候选周期盒（所给对称群与朝向）；不排除更大周期的密铺。";
      }
    } else if (perAttempted) {
      status = "inconclusive";
      method = "periodic-exact";
      scope = "周期盒穷举未完成（时间预算或内部上限）；未完成部分不构成否定证明。";
    } else if (provenNoLatticeTiling) {
      status = "inconclusive";
      method = "lattice-tiling";
      scope = "已排除全部指数 n 的 HNF 格点平移密铺；周期盒穷举未执行或未完成，不能排除其他周期密铺。";
    } else {
      status = "not-attempted";
      method = "";
      scope = "启发式策略不给出穷举否定结论；未执行格点/周期穷举。";
    }
    p.set("status", Json::string(status));
    if (method.empty()) p.set("method", Json::null()); else p.set("method", Json::string(method));
    p.set("scope", Json::string(scope));
    proof.set("tiling", std::move(p));
  }
  proof.set("periodicSearch", perJ);
  proof.set("latticeTilingExhausted", Json::boolean(latticeTilingExhausted));
  proof.set("latticePackingOptimal", Json::boolean(latticePackingOptimal));
  proof.set("densityIsGlobalOptimum", Json::boolean(tilingFoundFinal));
  std::string densityScope;
  if (tilingFoundFinal) densityScope = "已构造 100% 密铺，全空间密度达到上界 100%。";
  else if (densityJ.find("optimality") && densityJ.find("optimality")->isString() && densityJ.find("optimality")->s == "proven-lattice") densityScope = "密度证书为格点平移堆积类内已证最优（det=" + std::to_string(lpDet) + "）；未声称任意周期堆积的全局密度最优。";
  else densityScope = "最佳周期构造下界；除 100% 密铺外未证明全局密度上界。";
  proof.set("densityScope", Json::string(densityScope));
  Json notes = Json::array();
  notes.push(Json::string("密度按基本周期胞内被覆盖格数 / 总格数计算；格点证书的密度为 n/det。"));
  proof.set("notes", std::move(notes));

  // verdict
  std::string vcode, vtitle, vtone, vsummary, vscope;
  bool vproven = false;
  Json vdetails = Json::array();
  if (tilingFoundFinal) {
    vcode = "tiles";
    vtitle = "可密铺 · 已构造证明";
    vtone = "success";
    vproven = true;
    if (tiling.isLattice) {
      vsummary = "在指数 " + std::to_string(tiles[0].n) + " 的 HNF 格点中找到格点平移密铺（det=" + std::to_string(tiling.cellCount) + "，周期盒 " + std::to_string(ltP) + "×" + std::to_string(ltQ) + "×" + std::to_string(ltR) + "）。";
      vscope = "仅平移单骨牌下，由 HNF 格点证书证明存在密度 100% 的格点平移密铺；未声明最小周期。";
      vdetails.push(Json::string("构造证书可由验证器独立复核"));
      vdetails.push(Json::string("格点基 [[a,b,c],[0,d,e],[0,0,f]] 的行列式等于骨牌体积，骨牌在 Z³/L 中为双射"));
    } else {
      vsummary = "在 " + std::to_string(tiling.period[0]) + "×" + std::to_string(tiling.period[1]) + "×" + std::to_string(tiling.period[2]) + " 周期盒中找到 " + std::to_string(tiling.pieces.size()) + " 块完全密铺。";
      vscope = "存在性由周期盒证书证明；未声明最小周期。";
      vdetails.push(Json::string("构造证书可由验证器独立复核"));
      vdetails.push(Json::string("周期盒基本胞内被不重叠地完全覆盖"));
      if (tiling.method == "periodic-exact") vdetails.push(Json::string("由周期盒精确覆盖搜索找到"));
      if (tiling.method == "heuristic") vdetails.push(Json::string("由多起点启发式 + LNS 构造；100% 覆盖即为构造证书"));
    }
    vdetails.push(Json::string("全空间密度 = 100%（已构造证明）"));
  } else if (provenNoLatticeTiling) {
    vcode = "lattice_impossible";
    vtitle = "无格点平移密铺 · 尚未找到密铺";
    vtone = "warning";
    vproven = false;
    std::string bestStr;
    if (bestPeriodCells > 0) bestStr = "当前最佳周期构造 " + std::to_string(bestCovered) + "/" + std::to_string(bestPeriodCells) + "（" + fmtPct(bestPct) + "%）";
    else bestStr = "暂无可用密度构造";
    vsummary = "穷举全部 " + std::to_string(ltTotal) + " 个指数 " + std::to_string(tiles[0].n) + " 的 HNF 子格，均无格点平移密铺；" + bestStr + "。";
    vscope = "仅在 HNF 格点平移类内给出否定；不排除更大周期、非格点周期或允许旋转/镜像的密铺。";
    vdetails.push(Json::string("已严格排除全部指数 n 的 HNF 子格（仅平移、单骨牌）"));
    if (perAttempted && perCompleted) vdetails.push(Json::string("体积 ≤ " + std::to_string(P.periodBudget) + " 的周期盒也已全部穷举且无完全密铺"));
    else if (perAttempted) vdetails.push(Json::string("周期盒穷举未完成（已测 " + std::to_string(perBoxesTested) + "/" + std::to_string(perBoxesTotal) + " 盒），不能排除周期盒密铺"));
    else vdetails.push(Json::string("周期盒穷举未执行（策略或预算限制）"));
    if (bestPeriodCells > 0) {
      if (densityJ.find("optimality") && densityJ.find("optimality")->s == "proven-lattice") vdetails.push(Json::string("格点平移堆积已证最优：det=" + std::to_string(lpDet) + "，密度 " + fmtPct(bestPct) + "%（仅格点平移堆积类内）"));
      vdetails.push(Json::string("最佳密度为周期构造下界；未证明全局密度上界"));
    }
  } else if (perAttempted && perCompleted) {
    vcode = "no_periodic_tiling_found";
    vtitle = "周期盒穷举未发现完全密铺";
    vtone = "warning";
    vproven = false;
    std::string bestStr = bestPeriodCells > 0 ? "当前最佳构造 " + std::to_string(bestCovered) + "/" + std::to_string(bestPeriodCells) + "（" + fmtPct(bestPct) + "%）" : "暂无可用密度构造";
    vsummary = "已穷举体积 ≤ " + std::to_string(P.periodBudget) + " 的全部 " + std::to_string(perBoxesTotal) + " 个候选周期盒，均无完全密铺；" + bestStr + "。";
    vscope = "周期盒穷举范围结论（体积 ≤ periodBudget，所给对称群与朝向）；不是全局不可密铺证明，更大周期仍可能存在密铺。";
    vdetails.push(Json::string("周期盒穷举完整结束，未发现完全密铺"));
    vdetails.push(Json::string("全局仍可能存在更大周期的密铺；不声称不可密铺"));
    if (bestPeriodCells > 0) vdetails.push(Json::string("最佳密度为周期构造下界；除 100% 密铺外未证明全局密度上界"));
  } else {
    vcode = "no_tiling_found";
    vtitle = "未发现完全密铺（预算内未穷尽）";
    vtone = "neutral";
    vproven = false;
    std::string bestStr = bestPeriodCells > 0 ? "当前最佳构造 " + std::to_string(bestCovered) + "/" + std::to_string(bestPeriodCells) + "（" + fmtPct(bestPct) + "%）" : "暂无可用密度构造";
    vsummary = "预算内未找到完全密铺；" + bestStr + "。";
    vscope = "预算内未找到密铺；周期搜索未穷尽（或未执行），不构成否定证明。";
    vdetails.push(Json::string("周期搜索未完成或未执行，不能排除更大周期或其他构造的密铺"));
    if (bestPeriodCells > 0) vdetails.push(Json::string("最佳密度为预算内构造下界；未证明全局最优"));
  }
  Json verdict = Json::object();
  verdict.set("code", Json::string(vcode));
  verdict.set("title", Json::string(vtitle));
  verdict.set("tone", Json::string(vtone));
  verdict.set("proven", Json::boolean(vproven));
  verdict.set("summary", Json::string(vsummary));
  verdict.set("details", std::move(vdetails));
  verdict.set("scope", Json::string(vscope));

  // latticeTiling / latticePacking objects
  Json ltJ = Json::object();
  ltJ.set("applicable", Json::boolean(latticeApplicable));
  ltJ.set("found", Json::boolean(latticeApplicable && ltFound));
  ltJ.set("provenNoLatticeTiling", Json::boolean(provenNoLatticeTiling));
  ltJ.set("tested", Json::integer(latticeApplicable ? ltTested : 0));
  ltJ.set("total", Json::integer(latticeApplicable ? ltTotal : 0));
  if (latticeApplicable && ltFound) {
    ltJ.set("basis", basisJson(ltBasis));
    Json p = Json::array(); p.push(Json::integer(ltP)); p.push(Json::integer(ltQ)); p.push(Json::integer(ltR));
    ltJ.set("periodBox", std::move(p));
  } else {
    ltJ.set("basis", Json::null());
    ltJ.set("periodBox", Json::null());
  }
  ltJ.set("summary", Json::string(latticeApplicable ? ltSummary : "仅平移单骨牌适用；当前不适用。"));
  Json lpJ = Json::object();
  lpJ.set("applicable", Json::boolean(latticeApplicable));
  lpJ.set("found", Json::boolean(latticeApplicable && lpFound));
  lpJ.set("provenOptimal", Json::boolean(latticeApplicable && lpFound && lpProvenOptimal));
  lpJ.set("det", latticeApplicable && lpFound ? Json::integer(lpDet) : Json::null());
  lpJ.set("densityPct", Json::number(latticeApplicable && lpFound ? (double)tiles[0].n * 100.0 / lpDet : 0.0));
  if (latticeApplicable && lpFound) {
    lpJ.set("basis", basisJson(lpBasis));
    Json p = Json::array(); p.push(Json::integer(lpP)); p.push(Json::integer(lpQ)); p.push(Json::integer(lpR));
    lpJ.set("periodBox", std::move(p));
  } else {
    lpJ.set("basis", Json::null());
    lpJ.set("periodBox", Json::null());
  }
  lpJ.set("searchMaxDet", Json::integer(P.latticeMaxDet));
  lpJ.set("tested", Json::integer(latticeApplicable ? lpTested : 0));
  lpJ.set("summary", Json::string(latticeApplicable ? lpSummary : "仅平移单骨牌适用；当前不适用。"));
  proof.set("latticeTilingExhausted", Json::boolean(latticeTilingExhausted));
  proof.set("latticePackingOptimal", Json::boolean(latticePackingOptimal));

  // warnings
  Json warnJ = Json::array();
  for (const auto& w : warnings) warnJ.push(Json::string(w));

  // stats
  Json stats = Json::object();
  stats.set("elapsedMs", Json::integer(run.elapsedMs()));
  stats.set("threads", Json::integer(P.threads));
  stats.set("seed", Json::integer((long long)P.seed));
  stats.set("timeMs", Json::integer(P.timeMs));
  stats.set("latticeTilingTested", Json::integer(ltTested));
  stats.set("latticePackingTested", Json::integer(lpTested));
  stats.set("heuristicRestarts", Json::integer(heur.out.restarts));
  stats.set("heuristicIterations", Json::integer(heur.out.iterations));
  stats.set("heuristicImprovements", Json::integer(heur.out.improvements));
  stats.set("periodicBoxesTested", Json::integer(perBoxesTested));
  stats.set("periodicBoxesCompleted", Json::integer(perBoxesCompleted));
  stats.set("periodicBoxesTotal", Json::integer(perBoxesTotal));
  stats.set("nodes", Json::integer((long long)perNodes));
  stats.set("backtracks", Json::integer((long long)perBacktracks));
  stats.set("pruned", Json::integer((long long)perPruned));
  stats.set("placements", Json::integer((long long)perPlacements));

  // limits
  Json limits = Json::object();
  limits.set("timeMs", Json::integer(P.timeMs));
  limits.set("periodBudget", Json::integer(P.periodBudget));
  limits.set("heuristicBudget", Json::integer(P.heuristicBudget));
  limits.set("latticeMaxDet", Json::integer(P.latticeMaxDet));
  limits.set("threads", Json::integer(P.threads));
  Json tilesJ = Json::array();
  for (const auto& t : tiles) tilesJ.push(tileStatsJson(t));

  run.phaseEnd("finalize", "done", "证书自检与结果汇总完成", "", Json::object());

  Json result = Json::object();
  result.set("kind", Json::string("infinite"));
  result.set("elapsedMs", Json::integer(run.elapsedMs()));
  result.set("symmetry", Json::string(symStr));
  result.set("strategy", Json::string(P.strategy));
  result.set("tiles", std::move(tilesJ));
  result.set("limits", std::move(limits));
  result.set("verdict", std::move(verdict));
  result.set("tiling", std::move(tilingJ));
  result.set("density", std::move(densityJ));
  result.set("latticeTiling", std::move(ltJ));
  result.set("latticePacking", std::move(lpJ));
  result.set("proof", std::move(proof));
  result.set("phases", run.phasesJson());
  result.set("trace", run.traceJson());
  result.set("stats", std::move(stats));
  result.set("warnings", std::move(warnJ));
  (void)firstId;
  run.emitResult(result);
  return 0;
}
