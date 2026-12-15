// Finite-box study: box tiling / max coverage exact search + heuristic.
#pragma once
#include "search.hpp"

struct FinParams {
  std::vector<Tile> tiles;
  int sym = 2;
  std::string strategy = "auto";
  std::string objective = "max-coverage";
  int X = 1, Y = 1, Z = 1;
  int64_t timeMs = 15000;
  int threads = 8;
  uint64_t seed = 20261111;
  std::vector<int> minC, maxC;
  std::vector<int> rawMinC;   // minCounts exactly as requested (before requireAllTypes lift)
  bool requireAllTypes = false;
};

static inline bool parseFinParams(const Json& params, FinParams& P, std::string& err) {
  if (!params.isObject()) { err = "params 必须为对象"; return false; }
  const Json* bj = params.find("box");
  if (!bj || !bj->isArray() || bj->arr.size() != 3) { err = "params.box 必须为 [X,Y,Z]"; return false; }
  int dims[3];
  for (int a = 0; a < 3; a++) {
    if (!bj->arr[a].isInteger()) { err = "box 边长必须为整数"; return false; }
    long long v = bj->arr[a].toInt();
    if (v < 1 || v > 16) { err = "box 边长必须在 1..16 之间"; return false; }
    dims[a] = (int)v;
  }
  if ((long long)dims[0] * dims[1] * dims[2] > 2048) { err = "盒总格数超过 2048"; return false; }
  P.X = dims[0]; P.Y = dims[1]; P.Z = dims[2];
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
  {
    const Json* v = params.find("objective");
    if (v && !v->isNull()) {
      if (!v->isString()) { err = "objective 必须为字符串"; return false; }
      if (v->s != "tiling" && v->s != "max-coverage") { err = "objective 必须为 tiling 或 max-coverage"; return false; }
      P.objective = v->s;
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
  P.timeMs = tm; P.threads = (int)th; P.seed = (uint64_t)sd;
  // minCounts
  P.minC.assign((size_t)T, 0);
  P.maxC.assign((size_t)T, -1);
  {
    const Json* v = params.find("minCounts");
    if (v && !v->isNull()) {
      if (!v->isArray()) { err = "minCounts 必须为数组"; return false; }
      if ((int)v->arr.size() != T) { err = "minCounts 长度必须等于骨牌种类数"; return false; }
      for (int i = 0; i < T; i++) {
        if (!v->arr[(size_t)i].isInteger()) { err = "minCounts 元素必须为整数"; return false; }
        long long c = v->arr[(size_t)i].toInt();
        if (c < 0 || c > 1000000000LL) { err = "minCounts 元素超出范围"; return false; }
        P.minC[(size_t)i] = (int)c;
      }
    }
  }
  P.rawMinC = P.minC;
  {
    const Json* v = params.find("maxCounts");
    if (v && !v->isNull()) {
      if (!v->isArray()) { err = "maxCounts 必须为数组"; return false; }
      if ((int)v->arr.size() != T) { err = "maxCounts 长度必须等于骨牌种类数"; return false; }
      for (int i = 0; i < T; i++) {
        const Json& e = v->arr[(size_t)i];
        if (e.isNull()) { P.maxC[(size_t)i] = -1; continue; }
        if (!e.isInteger()) { err = "maxCounts 元素必须为整数或 null"; return false; }
        long long c = e.toInt();
        if (c < 0 || c > 1000000000LL) { err = "maxCounts 元素超出范围"; return false; }
        P.maxC[(size_t)i] = (int)c;
      }
    }
  }
  {
    const Json* v = params.find("requireAllTypes");
    if (v && !v->isNull()) {
      if (v->type != Json::BOOL) { err = "requireAllTypes 必须为布尔值"; return false; }
      P.requireAllTypes = v->b;
    }
  }
  if (P.requireAllTypes) {
    for (int i = 0; i < T; i++) P.minC[(size_t)i] = std::max(P.minC[(size_t)i], 1);
  }
  for (int i = 0; i < T; i++) {
    if (P.maxC[(size_t)i] >= 0 && P.minC[(size_t)i] > P.maxC[(size_t)i]) {
      err = "minCounts[" + std::to_string(i) + "] 超过 maxCounts[" + std::to_string(i) + "]";
      return false;
    }
  }
  return true;
}

struct QuickGreedyOut {
  bool ok = false;
  int covered = 0;
  int counts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
  std::vector<Piece> pieces;
};

static inline QuickGreedyOut quickGreedyFinite(const PlacementSet& ps, const std::vector<Tile>& tiles,
                                               const std::vector<int>& minC, const std::vector<int>& maxC, uint64_t seed) {
  QuickGreedyOut best;
  int T = (int)tiles.size();
  LnsConfig cfg;
  cfg.T = T;
  for (int i = 0; i < T; i++) { cfg.minC[i] = minC[(size_t)i]; cfg.maxC[i] = maxC[(size_t)i]; }
  for (int trial = 0; trial < 4; trial++) {
    LnsState s;
    s.init(ps, tiles, cfg);
    std::vector<uint32_t> order;
    uint64_t rng = seed + (uint64_t)(trial + 1) * 0x9E3779B97F4A7C15ULL + 0x1234567ULL;
    if (!lnsInit(s, rng, order)) continue;
    if (!best.ok || s.covered > best.covered) {
      best.ok = true;
      best.covered = s.covered;
      best.pieces = piecesOfState(s);
      for (int i = 0; i < 8; i++) best.counts[i] = i < T ? s.cnt[i] : 0;
    }
  }
  return best;
}

static inline int runFinite(Run& run, const Json& params) {
  FinParams P;
  std::string err;
  if (!parseFinParams(params, P, err)) {
    run.emitError("INVALID_INPUT", err);
    return 1;
  }
  run.configure(P.timeMs);
  const std::vector<Tile>& tiles = P.tiles;
  int T = (int)tiles.size();
  int X = P.X, Y = P.Y, Z = P.Z;
  int D = X * Y * Z;
  int sym = P.sym;
  std::string symStr = symName(sym);
  bool tilingObj = (P.objective == "tiling");
  const int64_t globalDeadline = run.searchDeadlineWall;
  auto wall = []() { return Run::wallMs(); };
  std::vector<std::string> warnings;
  int minC[4] = {0, 0, 0, 0}, maxC[4] = {-1, -1, -1, -1};
  for (int i = 0; i < T; i++) { minC[i] = P.minC[(size_t)i]; maxC[i] = P.maxC[(size_t)i]; }
  std::vector<int> minCv((size_t)T), maxCv((size_t)T);
  for (int i = 0; i < T; i++) { minCv[(size_t)i] = minC[i]; maxCv[(size_t)i] = maxC[i]; }

  // ---------- prepare ----------
  PlacementSet ps;
  bool buildOk = true;
  bool minVolOk = false, minGeomOk = true, volumeFeasible = false, enforceMin = false;
  int ubCovered = 0;
  std::string necessaryCondition;
  int64_t minVol = 0;
  {
    run.phaseStart("prepare", "规范化与准备", "", Json::object());
    ps = buildPlacements(tiles, sym, X, Y, Z, false, globalDeadline);
    if (wall() >= globalDeadline) buildOk = false;
    for (int i = 0; i < T; i++) minVol += (long long)minC[i] * tiles[i].n;
    minVolOk = (minVol <= D);
    for (int i = 0; i < T; i++) if (minC[i] > 0 && ps.byType[(size_t)i].empty()) minGeomOk = false;
    enforceMin = minVolOk && minGeomOk;
    // volume feasibility for exact tiling with counts in [min, max]
    if (minVolOk) {
      std::vector<uint8_t> dp((size_t)D + 1, 0), ndp;
      dp[0] = 1;
      for (int i = 0; i < T; i++) {
        ndp.assign((size_t)D + 1, 0);
        long long cap = maxC[i] < 0 ? (D / tiles[i].n) : std::min(maxC[i], D / tiles[i].n);
        if (minC[i] > cap) { dp.assign((size_t)D + 1, 0); break; }
        for (int s = 0; s <= D; s++) {
          if (!dp[(size_t)s]) continue;
          for (long long c = minC[i]; c <= cap; c++) {
            long long ns = s + c * tiles[i].n;
            if (ns > D) break;
            ndp[(size_t)ns] = 1;
          }
        }
        dp.swap(ndp);
      }
      volumeFeasible = dp[(size_t)D] != 0;
    }
    if (!minGeomOk) {
      for (int i = 0; i < T; i++) {
        if (minC[i] > 0 && ps.byType[(size_t)i].empty()) {
          necessaryCondition = "骨牌 " + tiles[i].id + " 无法放入 " + std::to_string(X) + "×" + std::to_string(Y) + "×" + std::to_string(Z) + " 盒内，但最少数量为 " + std::to_string(minC[i]);
          break;
        }
      }
    } else if (!minVolOk) {
      necessaryCondition = "最少数量所需体积 " + std::to_string(minVol) + " 超过盒体积 " + std::to_string(D);
    } else if (tilingObj && !volumeFeasible) {
      std::string vs;
      for (int i = 0; i < T; i++) vs += (i ? "," : "") + std::to_string(tiles[i].n);
      necessaryCondition = "盒体积 " + std::to_string(D) + " 无法由骨牌体积（" + vs + "）在数量约束（min/max）下组合得到";
    }
    // safe coverage upper bound (volume semigroup, capped by maxCounts when all finite)
    {
      std::vector<uint8_t> sg = semigroupAll(tiles, D, (1 << T) - 1);
      for (int s2 = D; s2 >= 0; s2--) if (sg[(size_t)s2]) { ubCovered = s2; break; }
      bool allFinite = true;
      long long cap = 0;
      for (int i = 0; i < T; i++) {
        if (maxC[i] < 0) { allFinite = false; break; }
        cap += (long long)maxC[i] * tiles[i].n;
      }
      if (allFinite && cap < ubCovered) ubCovered = (int)cap;
    }
    std::string summary;
    if (T == 1) summary = std::to_string(tiles[0].n) + " 联 · " + std::to_string(tiles[0].ori[sym].size()) + " 朝向 · " + symStr + " · 盒 " + std::to_string(X) + "×" + std::to_string(Y) + "×" + std::to_string(Z);
    else {
      int sum = 0;
      for (const auto& t : tiles) sum += t.n;
      summary = std::to_string(T) + " 种骨牌 · 共 " + std::to_string(sum) + " 格 · " + symStr + " · 盒 " + std::to_string(X) + "×" + std::to_string(Y) + "×" + std::to_string(Z);
    }
    std::string tr = "准备完成：盒 " + std::to_string(X) + "×" + std::to_string(Y) + "×" + std::to_string(Z) + "（" + std::to_string(D) + " 格），" + std::to_string(T) + " 种骨牌，" + std::to_string(ps.P()) + " 个候选放置；目标 " + P.objective + "；策略 " + P.strategy + "；预算 " + std::to_string(P.timeMs) + "ms";
    if (!necessaryCondition.empty()) tr += "；必要条件判否：" + necessaryCondition;
    run.traceInfo("prepare", tr);
    Json metrics = Json::object();
    metrics.set("boxCells", Json::integer(D));
    metrics.set("placements", Json::integer((long long)ps.P()));
    metrics.set("orientations", Json::integer((long long)tiles[0].ori[sym].size()));
    if (!necessaryCondition.empty()) metrics.set("necessaryCondition", Json::string(necessaryCondition));
    run.phaseEnd("prepare", buildOk ? "done" : "timeout", summary, necessaryCondition, metrics);
  }
  bool necessaryFailTiling = tilingObj && !necessaryCondition.empty();
  bool infeasibleMax = !tilingObj && !enforceMin;

  // state
  bool tilingFound = false;
  std::vector<Piece> tilingPieces;
  int tilingCounts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
  bool heuristicRan = false;
  bool heurValid = false;
  HeuristicOutcome hout;
  // exact search state
  bool exactRan = false, exactExhaustive = false, exactTimedOut = false, exactFound = false, directExactDone = false;
  int exactNodes = 0;
  uint64_t exNodes = 0, exLeaves = 0, exPruned = 0, exBacktracks = 0;
  int exactUpper = -1;
  int exactCovered = -1;
  int exactCounts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
  std::vector<Piece> exactBestPieces;
  bool haveExactBest = false;
  int64_t searchStartElapsed = run.elapsedMs();

  auto doHeuristicPhase = [&](int64_t deadlineWall, bool relaxed, const std::string& detail) -> bool {
    const std::string label = "启发式填充";
    heuristicRan = true;
    if (deadlineWall <= wall() + 2) {
      run.phaseSkip("heuristic", label, "时间预算已用尽，跳过启发式");
      return false;
    }
    if (deadlineWall > globalDeadline) deadlineWall = globalDeadline;
    run.phaseStart("heuristic", label, detail, Json::object());
    run.traceInfo("heuristic", "开始启发式：" + std::to_string(ps.P()) + " 个候选放置，" + std::to_string(P.threads) + " 线程，多起点随机贪心 + LNS" + (relaxed ? "（最少数量约束不可满足，展示时忽略）" : ""));
    std::vector<int> hMin = relaxed ? std::vector<int>(minCv.size(), 0) : minCv;
    std::vector<int> hMax = maxCv;
    int stopAt = (tilingObj && !relaxed) ? D : ubCovered;
    hout = runFiniteHeuristic(run, tiles, sym, X, Y, Z, ps, hMin, hMax, P.threads, P.seed, deadlineWall, stopAt);
    bool ok = false;
    BoxBuild bb;
    if (hout.have) {
      bb = buildBox(tiles, sym, hout.pieces, X, Y, Z, false, symStr);
      ok = bb.ok;
      if (ok) {
        for (int i = 0; i < T; i++) {
          if (maxC[i] >= 0 && bb.counts[i] > maxC[i]) ok = false;
          if (!relaxed && enforceMin && bb.counts[i] < minC[i]) ok = false;
        }
        if (ok && tilingObj && bb.tiling && enforceMin) {
          for (int i = 0; i < T; i++) if (bb.counts[i] < minC[i]) ok = false;
        }
      }
    }
    heurValid = ok;
    if (hout.have && !ok) {
      warnings.push_back("启发式结果未通过自检，已丢弃");
      run.traceWarn("heuristic", "启发式结果未通过证书自检，已丢弃");
    }
    if (ok && bb.tiling && !tilingFound) {
      tilingFound = true;
      tilingPieces = hout.pieces;
      for (int i = 0; i < 8; i++) tilingCounts[i] = bb.counts[i];
      run.traceGood("heuristic", "启发式达到完全覆盖：" + std::to_string(hout.pieces.size()) + " 块覆盖全部 " + std::to_string(D) + " 格");
    }
    Json metrics = Json::object();
    metrics.set("threads", Json::integer(P.threads));
    metrics.set("restarts", Json::integer(hout.restarts));
    metrics.set("iterations", Json::integer(hout.iterations));
    metrics.set("improvements", Json::integer(hout.improvements));
    metrics.set("elapsedMs", Json::integer(run.elapsedMs()));
    std::string summary;
    if (ok) {
      double pct = (double)bb.coveredCells * 100.0 / D;
      metrics.set("bestCovered", Json::integer(bb.coveredCells));
      metrics.set("bestPeriodCells", Json::integer(D));
      metrics.set("densityPct", Json::number(pct));
      summary = "最佳覆盖 " + std::to_string(bb.coveredCells) + "/" + std::to_string(D) + "（" + fmtPct(pct) + "%）" + (bb.tiling ? "，已完全覆盖" : "");
      run.traceInfo("heuristic", "启发式阶段最佳覆盖 " + std::to_string(bb.coveredCells) + "/" + std::to_string(D) + "（" + fmtPct(pct) + "%）；" + std::to_string(hout.restarts) + " 次重启，" + std::to_string(hout.iterations) + " 次 LNS 迭代");
    } else {
      summary = "未构造出可行放置";
      run.traceWarn("heuristic", "启发式未构造出可行放置");
    }
    run.phaseEnd("heuristic", "done", summary, detail, metrics);
    return ok;
  };

  // quick greedy fallback (for exact strategy display / incumbent)
  QuickGreedyOut greedyFeasible, greedyRelaxed;
  bool greedyComputed = false;
  auto computeGreedy = [&]() {
    if (greedyComputed) return;
    greedyComputed = true;
    greedyFeasible = quickGreedyFinite(ps, tiles, minCv, maxCv, P.seed);
    std::vector<int> zero((size_t)T, 0);
    greedyRelaxed = quickGreedyFinite(ps, tiles, zero, maxCv, P.seed);
  };

  if (!buildOk) {
    run.phaseSkip("heuristic", "启发式填充", "准备阶段超时，未生成完整候选放置");
    run.phaseSkip("exact", "精确搜索（完整密铺 / 最大填充分支定界）", "准备阶段超时，未生成完整候选放置");
  } else if (tilingObj && necessaryFailTiling) {
    // direct proof of impossibility; still try to give best partial fill for display
    if (P.strategy == "exact") {
      run.phaseSkip("heuristic", "启发式填充", "exact 策略不运行启发式阶段；必要条件已判否");
      computeGreedy();
      run.phaseSkip("exact", "精确搜索（完整密铺 / 最大填充分支定界）", "必要条件直接判否：" + necessaryCondition);
    } else {
      int64_t shortDeadline = std::min(globalDeadline, wall() + 350);
      doHeuristicPhase(shortDeadline, true, "必要条件已直接判否；仅用短时启发式生成最佳部分填充");
      run.phaseSkip("exact", "精确搜索（完整密铺 / 最大填充分支定界）", "必要条件直接判否：" + necessaryCondition);
    }
  } else if (!tilingObj && infeasibleMax) {
    run.phaseSkip("heuristic", "启发式填充", "数量约束不可满足，无可行放置");
    if (P.strategy == "heuristic") {
      run.phaseSkip("exact", "精确搜索（完整密铺 / 最大填充分支定界）", "heuristic 策略不执行精确搜索；数量约束不可满足");
    } else {
      run.phaseStart("exact", "精确搜索（完整密铺 / 最大填充分支定界）", "", Json::object());
      directExactDone = true;
      exactRan = true;
      exactExhaustive = true;
      run.traceInfo("exact", "数量约束不可满足（" + necessaryCondition + "），无可行放置，最优覆盖为 0");
      Json metrics = Json::object();
      metrics.set("nodes", Json::integer(0));
      metrics.set("leaves", Json::integer(0));
      metrics.set("pruned", Json::integer(0));
      metrics.set("placements", Json::integer((long long)ps.P()));
      metrics.set("elapsedMs", Json::integer(run.elapsedMs()));
      run.phaseEnd("exact", "done", "最少数量约束不可满足，无可行放置；最优覆盖 0/" + std::to_string(D), "由必要条件直接判否，无需遍历分支", metrics);
    }
  } else {
    // feasible case
    if (P.strategy == "auto") {
      int64_t slice = std::min<int64_t>(1200, (int64_t)((double)P.timeMs * 0.18));
      int64_t heurDeadline = std::min(globalDeadline, wall() + slice);
      doHeuristicPhase(heurDeadline, false, "先启发式获取填充下界/可能的完全密铺（上限 " + std::to_string(slice) + "ms，达到安全上界即停）");
      if (tilingObj && tilingFound) {
        run.phaseSkip("exact", "精确搜索（完整密铺 / 最大填充分支定界）", "启发式已构造完全密铺，无需精确搜索");
      } else {
        // exact search with heuristic incumbent
        run.phaseStart("exact", "精确搜索（完整密铺 / 最大填充分支定界）", "", Json::object());
        FiniteSolver solver;
        solver.init(ps, tiles, tilingObj, minCv, maxCv);
        solver.deadlineWall = globalDeadline;
        solver.nodeLimit = 0;
        solver.randomize = false;
        int impCov = 0;
        if (!tilingObj) {
          if (heurValid && (int)hout.pieces.size() >= 0 && hout.have) {
            BoxBuild hb = buildBox(tiles, sym, hout.pieces, X, Y, Z, false, symStr);
            if (hb.ok) {
              solver.setIncumbent(hb.coveredCells, hout.pieces, hb.counts);
              impCov = hb.coveredCells;
            }
          } else {
            computeGreedy();
            if (greedyFeasible.ok) {
              solver.setIncumbent(greedyFeasible.covered, greedyFeasible.pieces, greedyFeasible.counts);
              impCov = greedyFeasible.covered;
            }
          }
        }
        // progress callback
        int lastProg = -1000;
        Json bestDisplay = Json::null();
        int bestCov = impCov;
        auto refreshBest = [&]() {
          if (solver.haveBest) { bestCov = solver.bestCovered; }
          BoxBuild bb = buildBox(tiles, sym, solver.haveBest ? solver.bestPieces : hout.pieces, X, Y, Z, false, symStr);
          if (bb.ok) bestDisplay = bb.display;
        };
        if (solver.haveBest) refreshBest();
        else if (heuristicRan && heurValid) {
          BoxBuild hb = buildBox(tiles, sym, hout.pieces, X, Y, Z, false, symStr);
          if (hb.ok) { bestDisplay = hb.display; bestCov = hb.coveredCells; }
        }
        solver.onTick = [&]() {
          int64_t now = run.elapsedMs();
          if (now - lastProg < 120) return;
          lastProg = (int)now;
          Json stats = Json::object();
          stats.set("elapsedMs", Json::integer(now));
          stats.set("nodes", Json::integer((long long)solver.nodes));
          stats.set("leaves", Json::integer((long long)solver.leaves));
          stats.set("pruned", Json::integer((long long)solver.pruned));
          stats.set("placements", Json::integer((long long)ps.P()));
          stats.set("depth", Json::integer((int)solver.current.size()));
          stats.set("maxDepth", Json::integer(solver.maxDepth));
          stats.set("densityPct", Json::number((double)bestCov * 100.0 / D));
          stats.set("bestCovered", Json::integer(bestCov));
          stats.set("bestPeriodCells", Json::integer(D));
          Json cur = Json::null();
          if (!solver.current.empty()) {
            std::vector<Piece> pcs;
            for (uint32_t p : solver.current) {
              const Placement& pl = ps.pl[p];
              pcs.emplace_back((int)pl.type, (int)pl.orient, pl.ax, pl.ay, pl.az);
            }
            BoxBuild cb = buildBox(tiles, sym, pcs, X, Y, Z, false, symStr);
            if (cb.ok) cur = cb.display;
          }
          std::string msg = "精确搜索节点 " + std::to_string(solver.nodes) + " · 最佳 " + std::to_string(bestCov) + "/" + std::to_string(D);
          run.progress("exact", msg, stats, cur, bestDisplay, false);
        };
        bool ok = false;
        if (tilingObj) {
          ok = solver.runTiling();
          exactFound = ok;
          exactExhaustive = ok || !solver.aborted;
        } else {
          solver.globalUB = ubCovered;
          solver.runMax();
          exactExhaustive = !solver.aborted;
        }
        exactRan = true;
        exactTimedOut = solver.aborted;
        exNodes = solver.nodes; exLeaves = solver.leaves; exPruned = solver.pruned; exBacktracks = solver.backtracks;
        exactNodes = (int)solver.nodes;
        if (tilingObj) {
          if (ok) {
            tilingFound = true;
            tilingPieces = solver.tilingPieces;
            for (int i = 0; i < 8; i++) tilingCounts[i] = solver.tilingCounts[i];
          }
        } else {
          haveExactBest = solver.haveBest;
          if (solver.haveBest) {
            exactBestPieces = solver.bestPieces;
            exactCovered = solver.bestCovered;
            for (int i = 0; i < 8; i++) exactCounts[i] = solver.bestCounts[i];
          }
          if (solver.aborted) {
            int up = (int)std::max<long long>(solver.pendingUB, solver.haveBest ? solver.bestCovered : 0);
            if (up < exactCovered && exactCovered >= 0) up = exactCovered;
            if (up <= 0) up = ubCovered;
            if (up > ubCovered) up = ubCovered;
            exactUpper = up;
          } else {
            exactUpper = solver.haveBest ? solver.bestCovered : 0;
          }
        }
        // final progress (force)
        refreshBest();
        {
          Json stats = Json::object();
          stats.set("elapsedMs", Json::integer(run.elapsedMs()));
          stats.set("nodes", Json::integer((long long)solver.nodes));
          stats.set("leaves", Json::integer((long long)solver.leaves));
          stats.set("pruned", Json::integer((long long)solver.pruned));
          stats.set("placements", Json::integer((long long)ps.P()));
          stats.set("depth", Json::integer(0));
          stats.set("maxDepth", Json::integer(solver.maxDepth));
          stats.set("densityPct", Json::number((double)bestCov * 100.0 / D));
          stats.set("bestCovered", Json::integer(bestCov));
          stats.set("bestPeriodCells", Json::integer(D));
          std::string msg = "精确搜索结束 · 覆盖 " + std::to_string(bestCov) + "/" + std::to_string(D) + (solver.aborted ? "（预算耗尽）" : "（搜索完成）");
          run.progress("exact", msg, stats, bestDisplay, bestDisplay, true);
        }
        Json metrics = Json::object();
        metrics.set("nodes", Json::integer((long long)solver.nodes));
        metrics.set("leaves", Json::integer((long long)solver.leaves));
        metrics.set("pruned", Json::integer((long long)solver.pruned));
        metrics.set("backtracks", Json::integer((long long)solver.backtracks));
        metrics.set("placements", Json::integer((long long)ps.P()));
        metrics.set("elapsedMs", Json::integer(run.elapsedMs()));
        std::string summary;
        if (tilingObj) {
          if (ok) summary = "在 " + std::to_string(X) + "×" + std::to_string(Y) + "×" + std::to_string(Z) + " 盒中找到 " + std::to_string(tilingPieces.size()) + " 块完全密铺（穷尽搜索在找到证书后结束）";
          else if (exactExhaustive) summary = "已穷尽全部搜索分支：盒内无法完全密铺";
          else summary = "受时间预算限制，精确搜索未完成；未完成部分不构成否定证明";
        } else {
          if (exactExhaustive) summary = "分支定界搜索完整结束：最大覆盖 " + std::to_string(exactCovered >= 0 ? exactCovered : 0) + "/" + std::to_string(D) + " 已证最优";
          else summary = "分支定界搜索被时间预算截断；当前最佳 " + std::to_string(exactCovered >= 0 ? exactCovered : 0) + "/" + std::to_string(D);
        }
        std::string st = (tilingObj ? (ok || exactExhaustive) : exactExhaustive) ? "done" : "timeout";
        run.phaseEnd("exact", st, summary, "", metrics);
        run.traceInfo("exact", summary);
      }
    } else if (P.strategy == "exact") {
      run.phaseSkip("heuristic", "启发式填充", "exact 策略不运行启发式阶段（内部快速贪心仅提供初始 incumbent）");
      computeGreedy();
      run.phaseStart("exact", "精确搜索（完整密铺 / 最大填充分支定界）", "", Json::object());
      FiniteSolver solver;
      solver.init(ps, tiles, tilingObj, minCv, maxCv);
      solver.deadlineWall = globalDeadline;
      solver.nodeLimit = 0;
      solver.randomize = false;
      int bestCovInit = 0;
      if (!tilingObj) {
        if (greedyFeasible.ok) {
          solver.setIncumbent(greedyFeasible.covered, greedyFeasible.pieces, greedyFeasible.counts);
          bestCovInit = greedyFeasible.covered;
        } else {
          // incumbent must be feasible; if min counts cannot be satisfied geometrically, search proves it
        }
      }
      int lastProg = -1000;
      int bestCov = bestCovInit;
      Json bestDisplay = Json::null();
      auto refreshBest2 = [&]() {
        if (solver.haveBest) { bestCov = solver.bestCovered; }
        BoxBuild bb = buildBox(tiles, sym, solver.haveBest ? solver.bestPieces : (greedyFeasible.ok ? greedyFeasible.pieces : greedyRelaxed.pieces), X, Y, Z, false, symStr);
        if (bb.ok) bestDisplay = bb.display;
      };
      refreshBest2();
      solver.onTick = [&]() {
        int64_t now = run.elapsedMs();
        if (now - lastProg < 120) return;
        lastProg = (int)now;
        Json stats = Json::object();
        stats.set("elapsedMs", Json::integer(now));
        stats.set("nodes", Json::integer((long long)solver.nodes));
        stats.set("leaves", Json::integer((long long)solver.leaves));
        stats.set("pruned", Json::integer((long long)solver.pruned));
        stats.set("placements", Json::integer((long long)ps.P()));
        stats.set("depth", Json::integer((int)solver.current.size()));
        stats.set("maxDepth", Json::integer(solver.maxDepth));
        stats.set("densityPct", Json::number((double)bestCov * 100.0 / D));
        stats.set("bestCovered", Json::integer(bestCov));
        stats.set("bestPeriodCells", Json::integer(D));
        Json cur = Json::null();
        if (!solver.current.empty()) {
          std::vector<Piece> pcs;
          for (uint32_t p : solver.current) {
            const Placement& pl = ps.pl[p];
            pcs.emplace_back((int)pl.type, (int)pl.orient, pl.ax, pl.ay, pl.az);
          }
          BoxBuild cb = buildBox(tiles, sym, pcs, X, Y, Z, false, symStr);
          if (cb.ok) cur = cb.display;
        }
        std::string msg = "精确搜索节点 " + std::to_string(solver.nodes) + " · 最佳 " + std::to_string(bestCov) + "/" + std::to_string(D);
        run.progress("exact", msg, stats, cur, bestDisplay, false);
      };
      bool ok = false;
      if (tilingObj) {
        ok = solver.runTiling();
        exactFound = ok;
        exactExhaustive = ok || !solver.aborted;
      } else {
        solver.globalUB = ubCovered;
        solver.runMax();
        exactExhaustive = !solver.aborted;
      }
      exactRan = true;
      exactTimedOut = solver.aborted;
      exNodes = solver.nodes; exLeaves = solver.leaves; exPruned = solver.pruned; exBacktracks = solver.backtracks;
      exactNodes = (int)solver.nodes;
      if (tilingObj) {
        if (ok) {
          tilingFound = true;
          tilingPieces = solver.tilingPieces;
          for (int i = 0; i < 8; i++) tilingCounts[i] = solver.tilingCounts[i];
        }
      } else {
        haveExactBest = solver.haveBest;
        if (solver.haveBest) {
          exactBestPieces = solver.bestPieces;
          exactCovered = solver.bestCovered;
          for (int i = 0; i < 8; i++) exactCounts[i] = solver.bestCounts[i];
        }
        if (solver.aborted) {
          int up = (int)std::max<long long>(solver.pendingUB, solver.haveBest ? solver.bestCovered : 0);
          if (up < exactCovered && exactCovered >= 0) up = exactCovered;
          if (up <= 0) up = ubCovered;
          if (up > ubCovered) up = ubCovered;
          exactUpper = up;
        } else {
          exactUpper = solver.haveBest ? solver.bestCovered : 0;
        }
      }
      refreshBest2();
      {
        Json stats = Json::object();
        stats.set("elapsedMs", Json::integer(run.elapsedMs()));
        stats.set("nodes", Json::integer((long long)solver.nodes));
        stats.set("leaves", Json::integer((long long)solver.leaves));
        stats.set("pruned", Json::integer((long long)solver.pruned));
        stats.set("placements", Json::integer((long long)ps.P()));
        stats.set("depth", Json::integer(0));
        stats.set("maxDepth", Json::integer(solver.maxDepth));
        stats.set("densityPct", Json::number((double)bestCov * 100.0 / D));
        stats.set("bestCovered", Json::integer(bestCov));
        stats.set("bestPeriodCells", Json::integer(D));
        std::string msg = "精确搜索结束 · 覆盖 " + std::to_string(bestCov) + "/" + std::to_string(D) + (solver.aborted ? "（预算耗尽）" : "（搜索完成）");
        run.progress("exact", msg, stats, bestDisplay, bestDisplay, true);
      }
      Json metrics = Json::object();
      metrics.set("nodes", Json::integer((long long)solver.nodes));
      metrics.set("leaves", Json::integer((long long)solver.leaves));
      metrics.set("pruned", Json::integer((long long)solver.pruned));
      metrics.set("backtracks", Json::integer((long long)solver.backtracks));
      metrics.set("placements", Json::integer((long long)ps.P()));
      metrics.set("elapsedMs", Json::integer(run.elapsedMs()));
      std::string summary;
      if (tilingObj) {
        if (ok) summary = "在 " + std::to_string(X) + "×" + std::to_string(Y) + "×" + std::to_string(Z) + " 盒中找到 " + std::to_string(tilingPieces.size()) + " 块完全密铺";
        else if (exactExhaustive) summary = "已穷尽全部搜索分支：盒内无法完全密铺";
        else summary = "受时间预算限制，精确搜索未完成；未完成部分不构成否定证明";
      } else {
        if (exactExhaustive) summary = "分支定界搜索完整结束：最大覆盖 " + std::to_string(exactCovered >= 0 ? exactCovered : 0) + "/" + std::to_string(D) + " 已证最优";
        else summary = "分支定界搜索被时间预算截断；当前最佳 " + std::to_string(exactCovered >= 0 ? exactCovered : 0) + "/" + std::to_string(D);
      }
      std::string st = (tilingObj ? (ok || exactExhaustive) : exactExhaustive) ? "done" : "timeout";
      run.phaseEnd("exact", st, summary, "", metrics);
      run.traceInfo("exact", summary);
    } else { // heuristic strategy
      doHeuristicPhase(globalDeadline, false, "只运行启发式（多起点随机贪心 + LNS），不声称最优");
      run.phaseSkip("exact", "精确搜索（完整密铺 / 最大填充分支定界）", "heuristic 策略不执行精确搜索，不给出最优性证明");
    }
  }
  int64_t searchElapsed = run.elapsedMs() - searchStartElapsed;

  // ---------- finalize ----------
  run.phaseStart("finalize", "证书校验与汇总", "", Json::object());
  // choose best solution pieces
  std::vector<Piece> solPieces;
  bool solFromTiling = false;
  bool solEmpty = true;
  if (buildOk) {
    if (tilingFound) {
      solPieces = tilingPieces;
      solFromTiling = true;
    } else if (tilingObj) {
      if (heurValid) {
        solPieces = hout.pieces;
      } else {
        computeGreedy();
        if (greedyFeasible.ok) solPieces = greedyFeasible.pieces;
        else if (greedyRelaxed.ok) solPieces = greedyRelaxed.pieces;
        else if (haveExactBest) solPieces = exactBestPieces;
      }
    } else {
      if (haveExactBest) solPieces = exactBestPieces;
      else if (heurValid) solPieces = hout.pieces;
      else {
        computeGreedy();
        if (greedyFeasible.ok) solPieces = greedyFeasible.pieces;
        else if (greedyRelaxed.ok) solPieces = greedyRelaxed.pieces;
      }
    }
  }
  // build & validate certificate
  BoxBuild sb = buildBox(tiles, sym, solPieces, X, Y, Z, false, symStr);
  bool certOk = sb.ok;
  if (certOk) {
    for (int i = 0; i < T; i++) {
      if (maxC[i] >= 0 && sb.counts[i] > maxC[i]) certOk = false;
      if (enforceMin && sb.counts[i] < minC[i]) certOk = false;
    }
    if (solFromTiling) {
      if (!sb.tiling) certOk = false;
      if (enforceMin) for (int i = 0; i < T; i++) if (sb.counts[i] < minC[i]) certOk = false;
    }
  }
  if (!certOk) {
    warnings.push_back("有限盒构造证书自检失败，已回退为空构造");
    solPieces.clear();
    solFromTiling = false;
    sb = buildBox(tiles, sym, solPieces, X, Y, Z, false, symStr);
    certOk = sb.ok;
  }
  bool solCoversAll = sb.ok && sb.tiling;

  // proof fields
  bool tilingImpossibleProven = false;
  if (tilingObj) {
    if (solCoversAll) tilingImpossibleProven = false;
    else if (necessaryFailTiling) tilingImpossibleProven = true;
    else if (exactRan && exactExhaustive && !exactFound) tilingImpossibleProven = true;
  }
  bool optimalProven = false;
  if (!tilingObj) {
    if (P.strategy == "heuristic") optimalProven = false;
    else if (infeasibleMax && (P.strategy == "auto" || P.strategy == "exact")) optimalProven = true;
    else optimalProven = exactRan && exactExhaustive;
  }
  bool proofExhaustive = false;
  if (tilingObj) proofExhaustive = exactRan && exactExhaustive;
  else {
    if (infeasibleMax && (P.strategy == "auto" || P.strategy == "exact")) proofExhaustive = true;
    else proofExhaustive = exactRan && exactExhaustive;
  }
  bool proofOptimal = tilingObj ? (exactRan && exactExhaustive) : optimalProven;
  bool proofTimedOut = exactRan && exactTimedOut;
  int lowerBound = sb.ok ? sb.coveredCells : 0;
  int upperBound = D;
  if (!tilingObj) {
    if (optimalProven) upperBound = lowerBound;
    else if (infeasibleMax) upperBound = 0;
    else if (exactRan && exactTimedOut) {
      int up = exactUpper;
      if (up < lowerBound) up = lowerBound;
      upperBound = up;
    } else upperBound = std::min(D, ubCovered > 0 ? ubCovered : D);
  }
  if (upperBound < lowerBound) upperBound = lowerBound;

  // verdict
  std::string vcode, vtitle, vtone, vsummary, vscope;
  bool vproven = false;
  Json vdetails = Json::array();
  double pct = (double)lowerBound * 100.0 / D;
  int piecesCount = (int)solPieces.size();
  if (tilingObj) {
    if (solCoversAll) {
      vcode = "tiling_found";
      vtitle = "盒内完全密铺 · 已构造证明";
      vtone = "success";
      vproven = true;
      vsummary = "在 " + std::to_string(X) + "×" + std::to_string(Y) + "×" + std::to_string(Z) + " 盒内找到 " + std::to_string(piecesCount) + " 块完全密铺（" + std::to_string(D) + "/" + std::to_string(D) + " 格）。";
      vdetails.push(Json::string("构造证书可由验证器独立复核"));
      vdetails.push(Json::string("完全覆盖且两两不重叠，数量约束满足"));
      if (solFromTiling && P.strategy == "auto" && !(exactRan && exactExhaustive)) vdetails.push(Json::string("由启发式构造 100% 覆盖，属于构造证明；未做穷尽搜索"));
      if (exactRan && exactExhaustive) vdetails.push(Json::string("精确搜索已找到完全密铺证书"));
      vscope = "在给定盒、对称群、数量约束与目标下构造完全覆盖；证书可由验证器复核。";
    } else if (tilingImpossibleProven) {
      vcode = "tiling_impossible";
      vtitle = "盒内无法完全密铺 · 已穷举证明";
      vtone = "danger";
      vproven = true;
      if (necessaryFailTiling) {
        vsummary = "必要条件直接判否：" + necessaryCondition + "；最佳部分填充 " + std::to_string(lowerBound) + "/" + std::to_string(D) + "（" + fmtPct(pct) + "%）。";
        vdetails.push(Json::string("由体积/数量/几何必要条件直接判定为不可能，无需遍历搜索分支"));
        vscope = "必要条件判定为严格结论；仍展示最佳部分填充用于预览/回放。";
      } else {
        vsummary = "已穷尽搜索全部放置分支，盒内无法完全密铺；最佳部分填充 " + std::to_string(lowerBound) + "/" + std::to_string(D) + "（" + fmtPct(pct) + "%）。";
        vdetails.push(Json::string("精确搜索完整结束（未超时）且所有分支被穷尽或安全剪枝"));
        vscope = "在给定盒、对称群、数量约束与目标下穷尽搜索。";
      }
      vdetails.push(Json::string("展示的是最佳部分填充，不代表完全密铺"));
    } else {
      vcode = "no_tiling_found";
      vtitle = "未找到完全密铺（预算内未穷尽）";
      vtone = "warning";
      vproven = false;
      vsummary = "预算内未找到完全密铺；当前最佳部分填充 " + std::to_string(lowerBound) + "/" + std::to_string(D) + "（" + fmtPct(pct) + "%）。";
      vdetails.push(Json::string("精确搜索未完成或未执行，不能排除完全密铺的存在"));
      vscope = "预算内结果；不构成不可密铺证明。";
    }
  } else {
    if (optimalProven) {
      vcode = "optimal_packing";
      vtitle = "盒内最大填充 · 已证明最优";
      vtone = "success";
      vproven = true;
      if (infeasibleMax && lowerBound == 0) {
        vsummary = "数量约束不可满足，无可行放置；最优覆盖 0/" + std::to_string(D) + "。";
        vdetails.push(Json::string("最少数量约束（" + necessaryCondition + "）直接判否，无可行解"));
      } else {
        vsummary = "最大覆盖 " + std::to_string(lowerBound) + "/" + std::to_string(D) + " 格（" + fmtPct(pct) + "%），已穷尽搜索证明最优。" + (solCoversAll ? "（达到 100% 完全覆盖）" : "");
        vdetails.push(Json::string("分支定界搜索完整结束，所有分支被穷尽或安全剪枝"));
        if (solCoversAll) vdetails.push(Json::string("覆盖全部盒格，达到上界 100%"));
      }
      vdetails.push(Json::string("构造证书可由验证器独立复核"));
      vscope = "在给定盒、对称群、数量约束与目标下穷尽搜索。";
    } else {
      vcode = "best_packing_found";
      vtitle = "盒内高密度填充 · 预算内最佳";
      vtone = "neutral";
      vproven = false;
      if (infeasibleMax) {
        vsummary = "数量约束不可满足，无可行放置（最优覆盖 0/" + std::to_string(D) + "）；启发式策略不声称最优。";
        vdetails.push(Json::string("最少数量约束（" + necessaryCondition + "）判否，无可行解"));
      } else {
        vsummary = "当前最佳覆盖 " + std::to_string(lowerBound) + "/" + std::to_string(D) + " 格（" + fmtPct(pct) + "%）；搜索未穷尽，未证明最优。";
        vdetails.push(Json::string("精确搜索未完成或未执行，不构成最优性证明"));
        if (upperBound < D && upperBound > lowerBound) vdetails.push(Json::string("未探索分支的安全上界为 " + std::to_string(upperBound) + " 格"));
      }
      vscope = "预算内最佳构造；不声称全局最优。";
    }
  }
  Json verdict = Json::object();
  verdict.set("code", Json::string(vcode));
  verdict.set("title", Json::string(vtitle));
  verdict.set("tone", Json::string(vtone));
  verdict.set("proven", Json::boolean(vproven));
  verdict.set("summary", Json::string(vsummary));
  verdict.set("details", std::move(vdetails));
  verdict.set("scope", Json::string(vscope));

  // solution object
  Json countsJ = Json::array();
  for (int i = 0; i < T; i++) countsJ.push(Json::integer(sb.ok ? sb.counts[i] : 0));
  Json solution = Json::object();
  solution.set("found", Json::boolean(tilingObj ? solCoversAll : lowerBound > 0));
  solution.set("coversAll", Json::boolean(solCoversAll));
  solution.set("coveredCells", Json::integer(lowerBound));
  solution.set("boxCells", Json::integer(D));
  solution.set("densityPct", Json::number(pct));
  solution.set("counts", std::move(countsJ));
  solution.set("certificate", sb.certificate);
  solution.set("display", sb.display);

  // proof object
  Json proof = Json::object();
  proof.set("exhaustive", Json::boolean(proofExhaustive));
  proof.set("optimal", Json::boolean(proofOptimal));
  proof.set("timedOut", Json::boolean(proofTimedOut));
  proof.set("searchCompleted", Json::boolean(proofExhaustive));
  proof.set("nodes", Json::integer((long long)exNodes));
  proof.set("leaves", Json::integer((long long)exLeaves));
  proof.set("pruned", Json::integer((long long)exPruned));
  proof.set("placements", Json::integer((long long)ps.P()));
  proof.set("lowerBound", Json::integer(lowerBound));
  proof.set("upperBound", Json::integer(upperBound));
  proof.set("elapsedInSearchMs", Json::integer(searchElapsed));
  std::string proofSummary;
  if (tilingObj) {
    if (necessaryFailTiling) proofSummary = "必要条件直接判否：" + necessaryCondition + "。";
    else if (solCoversAll) proofSummary = proofExhaustive ? "精确搜索找到完全密铺证书。" : "启发式构造完全密铺证书；未做穷尽搜索。";
    else if (exactRan && exactExhaustive) proofSummary = "分支定界/精确覆盖搜索完整结束；所有分支被穷尽或安全剪枝，盒内无法完全密铺。";
    else proofSummary = "精确搜索未完成（时间预算或未执行）；当前结果不构成不可密铺证明。";
  } else {
    if (infeasibleMax && P.strategy == "heuristic") proofSummary = "数量约束不可满足（" + necessaryCondition + "），无可行放置；启发式策略不声称最优。";
    else if (infeasibleMax) proofSummary = "数量约束不可满足（" + necessaryCondition + "），无可行放置；最优覆盖为 0。";
    else if (exactRan && exactExhaustive) proofSummary = "分支定界搜索完整结束；所有分支被穷尽或安全剪枝，已证最优。";
    else proofSummary = "分支定界搜索未完成（时间预算或未执行）；当前最佳为下界，未证明最优。";
  }
  proof.set("summary", Json::string(proofSummary));
  if (necessaryCondition.empty()) proof.set("necessaryCondition", Json::null());
  else proof.set("necessaryCondition", Json::string(necessaryCondition));

  // limits
  Json limits = Json::object();
  limits.set("timeMs", Json::integer(P.timeMs));
  limits.set("threads", Json::integer(P.threads));
  Json minJ = Json::array();
  for (int i = 0; i < T; i++) minJ.push(Json::integer(P.rawMinC[(size_t)i]));
  limits.set("minCounts", std::move(minJ));
  Json maxJ = Json::array();
  for (int i = 0; i < T; i++) {
    if (P.maxC[(size_t)i] < 0) maxJ.push(Json::null());
    else maxJ.push(Json::integer(P.maxC[(size_t)i]));
  }
  limits.set("maxCounts", std::move(maxJ));
  limits.set("requireAllTypes", Json::boolean(P.requireAllTypes));

  Json tilesJ = Json::array();
  for (const auto& t : tiles) tilesJ.push(tileStatsJson(t));
  Json warnJ = Json::array();
  for (const auto& w : warnings) warnJ.push(Json::string(w));

  // stats
  Json stats = Json::object();
  stats.set("elapsedMs", Json::integer(run.elapsedMs()));
  stats.set("threads", Json::integer(P.threads));
  stats.set("seed", Json::integer((long long)P.seed));
  stats.set("timeMs", Json::integer(P.timeMs));
  stats.set("placements", Json::integer((long long)ps.P()));
  stats.set("nodes", Json::integer((long long)exNodes));
  stats.set("leaves", Json::integer((long long)exLeaves));
  stats.set("pruned", Json::integer((long long)exPruned));
  stats.set("backtracks", Json::integer((long long)exBacktracks));
  stats.set("heuristicRestarts", Json::integer(hout.restarts));
  stats.set("heuristicIterations", Json::integer(hout.iterations));
  stats.set("heuristicImprovements", Json::integer(hout.improvements));
  stats.set("heuristicCovered", Json::integer(heurValid ? hout.covered : 0));
  stats.set("exactExhaustive", Json::boolean(proofExhaustive));

  run.phaseEnd("finalize", "done", "证书自检与结果汇总完成", "", Json::object());

  Json result = Json::object();
  result.set("kind", Json::string("finite"));
  result.set("elapsedMs", Json::integer(run.elapsedMs()));
  Json boxJ = Json::array();
  boxJ.push(Json::integer(X)); boxJ.push(Json::integer(Y)); boxJ.push(Json::integer(Z));
  result.set("box", std::move(boxJ));
  result.set("boxCells", Json::integer(D));
  result.set("symmetry", Json::string(symStr));
  result.set("objective", Json::string(P.objective));
  result.set("strategy", Json::string(P.strategy));
  result.set("tiles", std::move(tilesJ));
  result.set("limits", std::move(limits));
  result.set("verdict", std::move(verdict));
  result.set("solution", std::move(solution));
  result.set("bestPacking", Json::null());
  result.set("proof", std::move(proof));
  result.set("phases", run.phasesJson());
  result.set("trace", run.traceJson());
  result.set("stats", std::move(stats));
  result.set("warnings", std::move(warnJ));
  run.emitResult(result);
  return 0;
}
