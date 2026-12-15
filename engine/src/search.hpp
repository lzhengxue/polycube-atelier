// Exact cover solvers (periodic & finite), branch-and-bound, packing heuristics.
#pragma once
#include "engine.hpp"
#include <random>
#include <memory>

static inline uint64_t xorshift64(uint64_t& s) {
  s ^= s << 13;
  s ^= s >> 7;
  s ^= s << 17;
  return s;
}
static inline uint32_t randBelow(uint64_t& s, uint32_t n) {
  if (n == 0) return 0;
  return (uint32_t)(xorshift64(s) % n);
}
template <class T>
static inline void shuffleVec(std::vector<T>& v, uint64_t& s) {
  for (size_t i = v.size(); i > 1; i--) {
    size_t j = (size_t)(xorshift64(s) % i);
    std::swap(v[i - 1], v[j]);
  }
}

static inline std::vector<uint8_t> semigroupAll(const std::vector<Tile>& tiles, int D, int mask) {
  std::vector<uint8_t> sg((size_t)D + 1, 0);
  sg[0] = 1;
  for (int s = 0; s <= D; s++) {
    if (!sg[(size_t)s]) continue;
    for (int i = 0; i < (int)tiles.size(); i++) {
      if (!(mask & (1 << i))) continue;
      int nv = s + tiles[i].n;
      if (nv <= D) sg[(size_t)nv] = 1;
    }
  }
  return sg;
}

// randomized exact-cover solver for a periodic box (single or multi tile with min counts)
struct PeriodicSolver {
  const PlacementSet* ps = nullptr;
  const std::vector<Tile>* tiles = nullptr;
  int D = 0, T = 0;
  std::vector<int> minC;
  std::vector<uint8_t> semigroup;
  std::vector<uint64_t> occ;
  std::vector<int> cnt;
  std::vector<uint32_t> sol;
  int covered = 0;
  bool found = false;
  bool aborted = false;
  int abortReason = 0;   // 1 timeout, 2 node limit
  int64_t deadlineWall = -1;
  uint64_t nodeLimit = 0;
  bool randomize = false;
  uint64_t rng = 0x9E3779B97F4A7C15ULL;
  uint64_t nodes = 0, backtracks = 0, pruned = 0;
  int maxDepth = 0;
  std::function<void()> onTick;

  void init(const PlacementSet& p, const std::vector<Tile>& ts, const std::vector<int>& minCounts,
            const std::vector<uint8_t>& sg, uint64_t seed, bool rnd, int64_t dl, uint64_t nlimit) {
    ps = &p; tiles = &ts; D = p.D; T = (int)ts.size();
    minC = minCounts;
    semigroup = sg;
    occ.assign((size_t)p.W, 0);
    cnt.assign((size_t)T, 0);
    sol.clear(); covered = 0;
    found = false; aborted = false; abortReason = 0;
    deadlineWall = dl; nodeLimit = nlimit;
    randomize = rnd; rng = seed ? seed : 0x9E3779B97F4A7C15ULL;
    nodes = backtracks = pruned = 0; maxDepth = 0;
    onTick = nullptr;
  }

  bool dfs() {
    if (aborted) return false;
    nodes++;
    if (nodeLimit && nodes > nodeLimit) { aborted = true; abortReason = 2; return false; }
    if ((nodes & 511) == 0) {
      if (onTick) onTick();
      if (deadlineWall >= 0 && Run::wallMs() >= deadlineWall) { aborted = true; abortReason = 1; return false; }
    }
    if ((int)sol.size() > maxDepth) maxDepth = (int)sol.size();
    if (covered == D) {
      for (int i = 0; i < T; i++) if (cnt[(size_t)i] < minC[(size_t)i]) { pruned++; return false; }
      found = true;
      return true;
    }
    int remaining = D - covered;
    int needVol = 0;
    bool anyMissing = false;
    for (int i = 0; i < T; i++) {
      int need = minC[(size_t)i] - cnt[(size_t)i];
      if (need > 0) { needVol += need * (*tiles)[(size_t)i].n; anyMissing = true; }
    }
    if (needVol > remaining) { pruned++; return false; }
    if (!semigroup[(size_t)(remaining - needVol)]) { pruned++; return false; }
    if (anyMissing) {
      for (int i = 0; i < T; i++) {
        if (cnt[(size_t)i] >= minC[(size_t)i]) continue;
        bool any = false;
        for (uint32_t p : ps->byType[(size_t)i]) {
          if (ps->disjoint(p, occ)) { any = true; break; }
        }
        if (!any) { pruned++; return false; }
      }
    }
    int bestCell = -1, bestCount = INT32_MAX;
    const auto& cover = ps->cover;
    for (int c = 0; c < D; c++) {
      if ((occ[(size_t)(c >> 6)] >> (c & 63)) & 1ULL) continue;
      int count = 0;
      for (uint32_t p : cover[(size_t)c]) {
        if (ps->disjoint(p, occ)) {
          count++;
          if (count >= bestCount) break;
        }
      }
      if (count == 0) { pruned++; return false; }
      if (count < bestCount) { bestCount = count; bestCell = c; }
    }
    if (bestCell < 0) { pruned++; return false; }
    std::vector<uint32_t> cand;
    cand.reserve((size_t)bestCount);
    for (uint32_t p : cover[(size_t)bestCell]) {
      if (ps->disjoint(p, occ)) cand.push_back(p);
    }
    if (randomize) shuffleVec(cand, rng);
    for (uint32_t p : cand) {
      int t = (int)ps->pl[p].type;
      ps->addTo(p, occ);
      cnt[(size_t)t]++;
      sol.push_back(p);
      covered += (*tiles)[(size_t)t].n;
      if (dfs()) return true;
      covered -= (*tiles)[(size_t)t].n;
      sol.pop_back();
      cnt[(size_t)t]--;
      ps->removeFrom(p, occ);
      if (aborted) return false;
      backtracks++;
    }
    return false;
  }

  bool run() {
    dfs();
    return found;
  }
};

// Branch and bound / exact cover for a finite box.
struct FiniteSolver {
  const PlacementSet* ps = nullptr;
  const std::vector<Tile>* tiles = nullptr;
  int D = 0, W = 0, T = 0;
  bool tilingObjective = true;
  std::vector<int> minC, maxC;
  std::vector<uint8_t> semigroup[16];
  std::vector<uint64_t> occ;
  std::vector<uint64_t> blocked;
  std::vector<int> cnt;
  std::vector<uint32_t> current;
  int covered = 0;
  // results
  bool found = false;                 // tiling found
  bool haveBest = false;
  int bestCovered = 0;
  std::vector<Piece> bestPieces;
  int bestCounts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
  std::vector<Piece> tilingPieces;
  int tilingCounts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
  bool aborted = false;
  int abortReason = 0;
  uint64_t nodes = 0, leaves = 0, pruned = 0, backtracks = 0;
  int64_t deadlineWall = -1;
  uint64_t nodeLimit = 0;
  int pendingUB = 0;
  bool randomize = false;
  uint64_t rng = 0x2545F4914F6CDD1DULL;
  int maxDepth = 0;
  int globalUB = INT32_MAX;   // safe global upper bound on covered cells (volume semigroup / maxCounts)
  std::function<void()> onTick;

  void init(const PlacementSet& p, const std::vector<Tile>& ts, bool tiling,
            const std::vector<int>& minCounts, const std::vector<int>& maxCounts) {
    ps = &p; tiles = &ts; D = p.D; W = p.W; T = (int)ts.size();
    tilingObjective = tiling;
    minC = minCounts; maxC = maxCounts;
    for (int mask = 0; mask < (1 << T); mask++) semigroup[mask] = semigroupAll(ts, D, mask);
    occ.assign((size_t)W, 0);
    blocked.assign((size_t)W, 0);
    cnt.assign((size_t)T, 0);
    current.clear();
    covered = 0;
    found = false; haveBest = false; bestCovered = 0; bestPieces.clear();
    for (int i = 0; i < 8; i++) bestCounts[i] = 0;
    aborted = false; abortReason = 0;
    nodes = leaves = pruned = backtracks = 0;
    deadlineWall = -1; nodeLimit = 0; pendingUB = 0; randomize = false;
    rng = 0x2545F4914F6CDD1DULL;
    maxDepth = 0;
    globalUB = INT32_MAX;
    onTick = nullptr;
  }

  inline bool occupied(int c) const { return ((occ[(size_t)(c >> 6)] >> (c & 63)) & 1ULL) != 0; }
  inline bool isBlocked(int c) const { return ((blocked[(size_t)(c >> 6)] >> (c & 63)) & 1ULL) != 0; }
  inline bool typeAllowed(int t) const { return maxC[(size_t)t] < 0 || cnt[(size_t)t] < maxC[(size_t)t]; }
  inline bool compat(uint32_t p) const {
    if (maxC[(size_t)ps->pl[p].type] >= 0 && cnt[(size_t)ps->pl[p].type] >= maxC[(size_t)ps->pl[p].type]) return false;
    return ps->disjoint(p, occ);
  }

  void snapshotSolution(bool tiling) {
    std::vector<Piece> pcs;
    pcs.reserve(current.size());
    int counts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
    for (uint32_t pi : current) {
      const Placement& pl = ps->pl[pi];
      pcs.emplace_back((int)pl.type, (int)pl.orient, pl.ax, pl.ay, pl.az);
      counts[pl.type]++;
    }
    if (tiling) {
      found = true;
      tilingPieces = std::move(pcs);
      for (int i = 0; i < 8; i++) tilingCounts[i] = counts[i];
    } else {
      haveBest = true;
      bestCovered = covered;
      bestPieces = std::move(pcs);
      for (int i = 0; i < 8; i++) bestCounts[i] = counts[i];
    }
  }

  bool dfsTiling() {
    if (aborted) return false;
    nodes++;
    if (nodeLimit && nodes > nodeLimit) { aborted = true; abortReason = 2; return false; }
    if ((nodes & 511) == 0) {
      if (onTick) onTick();
      if (deadlineWall >= 0 && Run::wallMs() >= deadlineWall) { aborted = true; abortReason = 1; return false; }
    }
    if ((int)current.size() > maxDepth) maxDepth = (int)current.size();
    if (covered == D) {
      for (int i = 0; i < T; i++) if (cnt[(size_t)i] < minC[(size_t)i]) { pruned++; return false; }
      snapshotSolution(true);
      return true;
    }
    int remaining = D - covered;
    int needVol = 0, capMask = 0;
    long long capVol = 0;
    bool anyUnbounded = false;
    for (int i = 0; i < T; i++) {
      int need = minC[(size_t)i] - cnt[(size_t)i];
      if (need < 0) need = 0;
      int cap = maxC[(size_t)i] < 0 ? INT32_MAX : maxC[(size_t)i] - cnt[(size_t)i];
      if (cap < need) { pruned++; return false; }
      needVol += need * (*tiles)[(size_t)i].n;
      if (cap == INT32_MAX) {
        anyUnbounded = true;
        if (cap > need) capMask |= (1 << i);
      } else {
        capVol += (long long)(cap - need) * (*tiles)[(size_t)i].n;
        if (cap > need) capMask |= (1 << i);
      }
    }
    if (needVol > remaining) { pruned++; return false; }
    int extra = remaining - needVol;
    if (!semigroup[capMask][(size_t)extra]) { pruned++; return false; }
    if (!anyUnbounded && capVol < extra) { pruned++; return false; }
    int bestCell = -1, bestCount = INT32_MAX;
    for (int c = 0; c < D; c++) {
      if (occupied(c)) continue;
      int count = 0;
      for (uint32_t p : ps->cover[(size_t)c]) {
        if (!compat(p)) continue;
        count++;
        if (count >= bestCount) break;
      }
      if (count == 0) { pruned++; return false; }
      if (count < bestCount) { bestCount = count; bestCell = c; }
    }
    if (bestCell < 0) { pruned++; return false; }
    std::vector<uint32_t> cand;
    cand.reserve((size_t)bestCount);
    for (uint32_t p : ps->cover[(size_t)bestCell]) if (compat(p)) cand.push_back(p);
    if (randomize) shuffleVec(cand, rng);
    for (uint32_t p : cand) {
      int t = (int)ps->pl[p].type;
      ps->addTo(p, occ);
      cnt[(size_t)t]++;
      covered += (*tiles)[(size_t)t].n;
      current.push_back(p);
      if (dfsTiling()) return true;
      current.pop_back();
      covered -= (*tiles)[(size_t)t].n;
      cnt[(size_t)t]--;
      ps->removeFrom(p, occ);
      if (aborted) return false;
      backtracks++;
    }
    return false;
  }

  void dfsMax() {
    if (aborted) return;
    nodes++;
    if (nodeLimit && nodes > nodeLimit) { aborted = true; abortReason = 2; return; }
    if ((nodes & 255) == 0) {
      if (onTick) onTick();
      if (deadlineWall >= 0 && Run::wallMs() >= deadlineWall) { aborted = true; abortReason = 1; return; }
    }
    if ((int)current.size() > maxDepth) maxDepth = (int)current.size();
    // propagate dead cells and choose MRV cell
    std::vector<int> newlyDead;
    newlyDead.reserve(8);
    int aliveFree = 0;
    int bestCell = -1, bestCount = INT32_MAX;
    for (int c = 0; c < D; c++) {
      if (occupied(c) || isBlocked(c)) continue;
      int count = 0;
      for (uint32_t p : ps->cover[(size_t)c]) {
        const Placement& pl = ps->pl[p];
        if (maxC[(size_t)pl.type] >= 0 && cnt[(size_t)pl.type] >= maxC[(size_t)pl.type]) continue;
        if (!ps->disjoint(p, occ)) continue;
        count++;
        if (count >= bestCount) break;
      }
      if (count == 0) {
        blocked[(size_t)(c >> 6)] |= 1ULL << (c & 63);
        newlyDead.push_back(c);
        continue;
      }
      aliveFree++;
      if (count < bestCount) { bestCount = count; bestCell = c; }
    }
    auto restoreDead = [&]() {
      for (int c : newlyDead) blocked[(size_t)(c >> 6)] &= ~(1ULL << (c & 63));
    };
    int needVol = 0;
    long long capVol = 0;
    bool anyUnbounded = false;
    for (int i = 0; i < T; i++) {
      int need = minC[(size_t)i] - cnt[(size_t)i];
      if (need > 0) needVol += need * (*tiles)[(size_t)i].n;
      if (maxC[(size_t)i] < 0) anyUnbounded = true;
      else capVol += (long long)(maxC[(size_t)i] - cnt[(size_t)i]) * (*tiles)[(size_t)i].n;
    }
    int capFree = anyUnbounded ? aliveFree : (int)std::min<long long>(aliveFree, capVol);
    int ub = covered + capFree;
    if (ub > globalUB) ub = globalUB;
    if (needVol > aliveFree) { pruned++; restoreDead(); return; }
    if (haveBest && ub <= bestCovered) { pruned++; restoreDead(); return; }
    if (aliveFree == 0) {
      leaves++;
      if (needVol == 0) {
        if (!haveBest || covered > bestCovered) {
          snapshotSolution(false);
        }
      } else {
        pruned++;
      }
      restoreDead();
      return;
    }
    std::vector<uint32_t> cand;
    for (uint32_t p : ps->cover[(size_t)bestCell]) {
      const Placement& pl = ps->pl[p];
      if (maxC[(size_t)pl.type] >= 0 && cnt[(size_t)pl.type] >= maxC[(size_t)pl.type]) continue;
      if (ps->disjoint(p, occ)) cand.push_back(p);
    }
    if (randomize) shuffleVec(cand, rng);
    for (uint32_t p : cand) {
      int t = (int)ps->pl[p].type;
      ps->addTo(p, occ);
      cnt[(size_t)t]++;
      covered += (*tiles)[(size_t)t].n;
      current.push_back(p);
      dfsMax();
      current.pop_back();
      covered -= (*tiles)[(size_t)t].n;
      cnt[(size_t)t]--;
      ps->removeFrom(p, occ);
      if (aborted) {
        if (ub > pendingUB) pendingUB = ub;
        restoreDead();
        return;
      }
    }
    // leave bestCell empty
    blocked[(size_t)(bestCell >> 6)] |= 1ULL << (bestCell & 63);
    dfsMax();
    blocked[(size_t)(bestCell >> 6)] &= ~(1ULL << (bestCell & 63));
    if (aborted) {
      if (ub > pendingUB) pendingUB = ub;
      restoreDead();
      return;
    }
    restoreDead();
  }

  // Seed a feasible incumbent for max-coverage (from heuristic or greedy).
  void setIncumbent(int cov, const std::vector<Piece>& pcs, const int* counts) {
    haveBest = true;
    bestCovered = cov;
    bestPieces = pcs;
    for (int i = 0; i < 8; i++) bestCounts[i] = counts[i];
  }

  bool runTiling() {
    dfsTiling();
    return found;
  }
  void runMax() { dfsMax(); }
};

// ---------------- Heuristic: packing state + LNS ----------------
struct LnsConfig {
  int minC[4] = {0, 0, 0, 0};
  int maxC[4] = {-1, -1, -1, -1};   // -1 unlimited
  int T = 1;
};

struct LnsState {
  const PlacementSet* ps = nullptr;
  const std::vector<Tile>* tiles = nullptr;
  int D = 0, W = 0, T = 1;
  int minC[4] = {0, 0, 0, 0};
  int maxC[4] = {-1, -1, -1, -1};
  std::vector<uint64_t> occ;
  int cnt[4] = {0, 0, 0, 0};
  int covered = 0;
  std::vector<uint32_t> chosen;

  void init(const PlacementSet& p, const std::vector<Tile>& ts, const LnsConfig& cfg) {
    ps = &p; tiles = &ts; D = p.D; W = p.W; T = cfg.T;
    for (int i = 0; i < 4; i++) { minC[i] = cfg.minC[i]; maxC[i] = cfg.maxC[i]; }
    occ.assign((size_t)W, 0);
    for (int i = 0; i < 4; i++) cnt[i] = 0;
    covered = 0;
    chosen.clear();
  }
  inline bool canAdd(uint32_t p) const {
    const Placement& pl = ps->pl[p];
    if (maxC[pl.type] >= 0 && cnt[pl.type] >= maxC[pl.type]) return false;
    return ps->disjoint(p, occ);
  }
  inline void add(uint32_t p) {
    const Placement& pl = ps->pl[p];
    ps->addTo(p, occ);
    cnt[pl.type]++;
    covered += (*tiles)[pl.type].n;
    chosen.push_back(p);
  }
  inline void removeAt(size_t idx) {
    uint32_t p = chosen[idx];
    const Placement& pl = ps->pl[p];
    ps->removeFrom(p, occ);
    cnt[pl.type]--;
    covered -= (*tiles)[pl.type].n;
    chosen[idx] = chosen.back();
    chosen.pop_back();
  }
};

static inline std::vector<Piece> piecesOfState(const LnsState& s) {
  std::vector<Piece> pcs;
  pcs.reserve(s.chosen.size());
  for (uint32_t p : s.chosen) {
    const Placement& pl = s.ps->pl[p];
    pcs.emplace_back((int)pl.type, (int)pl.orient, pl.ax, pl.ay, pl.az);
  }
  return pcs;
}

// Place required types first, then fill greedily in random order. Returns false if required cannot be placed.
static inline bool lnsInit(LnsState& s, uint64_t& rng, std::vector<uint32_t>& order) {
  s.occ.assign((size_t)s.W, 0);
  for (int i = 0; i < 4; i++) s.cnt[i] = 0;
  s.covered = 0;
  s.chosen.clear();
  const PlacementSet& ps = *s.ps;
  for (int t = 0; t < s.T; t++) {
    for (int k = 0; k < s.minC[t]; k++) {
      const auto& lst = ps.byType[(size_t)t];
      if (lst.empty()) return false;
      bool placed = false;
      uint32_t start = randBelow(rng, (uint32_t)lst.size());
      for (size_t tries = 0; tries < lst.size(); tries++) {
        uint32_t p = lst[(start + tries) % lst.size()];
        if (s.canAdd(p)) { s.add(p); placed = true; break; }
      }
      if (!placed) return false;
    }
  }
  order.resize(ps.P());
  for (size_t i = 0; i < order.size(); i++) order[i] = (uint32_t)i;
  shuffleVec(order, rng);
  for (uint32_t p : order) if (s.canAdd(p)) s.add(p);
  return true;
}

static inline void lnsRefill(LnsState& s, uint64_t& rng, std::vector<uint32_t>& order) {
  shuffleVec(order, rng);
  for (uint32_t p : order) if (s.canAdd(p)) s.add(p);
}

struct LnsRunStats {
  long long iterations = 0;
  long long restarts = 0;
  long long improvements = 0;
};

// One LNS run on a placement set. Updates global best / current via SharedBest.
static inline LnsRunStats lnsRun(const PlacementSet& ps, const std::vector<Tile>& tiles, const LnsConfig& cfg,
                                 int bx, int by, int bz, SharedBest& sb, std::atomic<bool>& stopFlag,
                                 std::atomic<long long>& restarts, std::atomic<long long>& iterations,
                                 std::atomic<long long>& improvements, int64_t deadlineWall,
                                 uint64_t seed, int batchIters = 48) {
  LnsRunStats st;
  LnsState s;
  s.init(ps, tiles, cfg);
  uint64_t rng = seed ? seed : 0x1234567ULL;
  std::vector<uint32_t> order;
  std::vector<uint32_t> savedChosen;
  std::vector<uint64_t> savedOcc;
  int savedCnt[4] = {0, 0, 0, 0};
  int savedCovered = 0;

  auto publish = [&](bool& hitFull) {
    std::vector<Piece> pcs = piecesOfState(s);
    int counts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
    for (int i = 0; i < s.T && i < 8; i++) counts[i] = s.cnt[i];
    if (sb.update(s.covered, s.D, bx, by, bz, pcs, counts)) improvements.fetch_add(1);
    sb.updateCurrent(s.covered, bx, by, bz, pcs, counts);
    hitFull = (s.covered == s.D);
  };

  st.restarts++;
  restarts.fetch_add(1);
  if (!lnsInit(s, rng, order)) return st;
  bool hit = false;
  publish(hit);
  if (hit) { stopFlag.store(true, std::memory_order_relaxed); return st; }
  int localBest = s.covered;
  int idle = 0;
  int batchesSincePublish = 0;
  while (true) {
    if (stopFlag.load(std::memory_order_relaxed)) break;
    if (deadlineWall >= 0 && Run::wallMs() >= deadlineWall) break;
    bool restart = false;
    for (int it = 0; it < batchIters; it++) {
      st.iterations++;
      iterations.fetch_add(1);
      savedChosen = s.chosen;
      savedOcc = s.occ;
      for (int i = 0; i < 4; i++) savedCnt[i] = s.cnt[i];
      savedCovered = s.covered;
      int r = (int)(xorshift64(rng) % 100);
      if (r < 80) {
        int maxK = (int)s.chosen.size();
        int k = maxK == 0 ? 0 : 1 + (int)(xorshift64(rng) % (uint64_t)std::min(5, maxK));
        std::vector<uint32_t> idxs;
        int tries = 0;
        while ((int)idxs.size() < k && tries < k * 8 && !s.chosen.empty()) {
          tries++;
          uint32_t p = s.chosen[(size_t)(xorshift64(rng) % s.chosen.size())];
          int ty = (int)ps.pl[p].type;
          int removedTy = 0;
          for (uint32_t q : idxs) if ((int)ps.pl[q].type == ty) removedTy++;
          if (s.cnt[ty] - removedTy <= s.minC[ty]) continue;
          bool dup = false;
          for (uint32_t q : idxs) if (q == p) { dup = true; break; }
          if (dup) continue;
          idxs.push_back(p);
        }
        for (uint32_t p : idxs) {
          for (size_t j = 0; j < s.chosen.size(); j++) {
            if (s.chosen[j] == p) { s.removeAt(j); break; }
          }
        }
        lnsRefill(s, rng, order);
      } else if (ps.P() > 0) {
        uint32_t p = randBelow(rng, (uint32_t)ps.P());
        const Placement& pl = ps.pl[p];
        std::vector<size_t> conflictIdx;
        const uint64_t* ma = ps.mask(p);
        for (size_t j = 0; j < s.chosen.size(); j++) {
          const uint64_t* mb = ps.mask(s.chosen[j]);
          bool ov = false;
          for (int w = 0; w < ps.W; w++) if (ma[w] & mb[w]) { ov = true; break; }
          if (ov) conflictIdx.push_back(j);
        }
        int remByType[4] = {0, 0, 0, 0};
        for (size_t j : conflictIdx) remByType[ps.pl[s.chosen[j]].type]++;
        bool ok = true;
        for (int t = 0; t < s.T; t++) if (s.cnt[t] - remByType[t] < s.minC[t]) { ok = false; break; }
        if (s.maxC[pl.type] >= 0 && s.cnt[pl.type] - remByType[pl.type] >= s.maxC[pl.type]) ok = false;
        if (ok) {
          std::sort(conflictIdx.begin(), conflictIdx.end(), std::greater<size_t>());
          for (size_t j : conflictIdx) s.removeAt(j);
          if (s.canAdd(p)) s.add(p);
          lnsRefill(s, rng, order);
        }
      }
      if (s.covered > savedCovered) {
        idle = 0;
        if (s.covered > localBest) {
          localBest = s.covered;
          bool h = false;
          publish(h);
          batchesSincePublish = 0;
          if (h) { stopFlag.store(true, std::memory_order_relaxed); break; }
        }
      } else if (s.covered == savedCovered) {
        if ((xorshift64(rng) % 100) < 12) {
          // accept sideways move
        } else {
          s.occ = savedOcc; s.chosen = savedChosen;
          for (int i = 0; i < 4; i++) s.cnt[i] = savedCnt[i];
          s.covered = savedCovered;
          idle++;
        }
      } else {
        s.occ = savedOcc; s.chosen = savedChosen;
        for (int i = 0; i < 4; i++) s.cnt[i] = savedCnt[i];
        s.covered = savedCovered;
        idle++;
      }
      if (stopFlag.load(std::memory_order_relaxed)) break;
      if (idle > 400) { restart = true; break; }
    }
    if (stopFlag.load(std::memory_order_relaxed)) break;
    if (deadlineWall >= 0 && Run::wallMs() >= deadlineWall) break;
    if (restart) {
      st.restarts++;
      restarts.fetch_add(1);
      if (!lnsInit(s, rng, order)) break;
      bool h = false;
      publish(h);
      if (h) { stopFlag.store(true, std::memory_order_relaxed); break; }
      localBest = s.covered;
      idle = 0;
      batchesSincePublish = 0;
    } else if (++batchesSincePublish >= 8) {
      batchesSincePublish = 0;
      std::vector<Piece> pcs = piecesOfState(s);
      int counts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
      for (int j = 0; j < s.T && j < 8; j++) counts[j] = s.cnt[j];
      sb.updateCurrent(s.covered, bx, by, bz, pcs, counts);
    }
    (void)localBest;
  }
  return st;
}

struct BoxSpec { int x = 0, y = 0, z = 0; int D() const { return x * y * z; } };

struct BoxData {
  BoxSpec box;
  int D = 0;
  PlacementSet ps;
  std::vector<uint8_t> semigroup;
  bool usable = false;
};

struct HeuristicOutcome {
  bool have = false;
  int bx = 0, by = 0, bz = 0, D = 0, covered = 0;
  bool tiling = false;
  std::vector<Piece> pieces;
  int counts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
  long long restarts = 0, iterations = 0, improvements = 0;
  int boxesBuilt = 0;
  int boxesAttempted = 0;
  bool reached = false;
};

static inline Json progressBoxDisplay(const std::vector<Tile>& tiles, int sym, const std::vector<Piece>& pcs, int bx, int by, int bz, bool periodic, const std::string& symStr, bool& ok) {
  BoxBuild b = buildBox(tiles, sym, pcs, bx, by, bz, periodic, symStr);
  ok = b.ok;
  return b.display;
}

// Infinite-space periodic heuristic: multiple boxes, multiple threads, tiling attempts + LNS.
static inline HeuristicOutcome runInfiniteHeuristic(Run& run, const std::vector<Tile>& tiles, int sym,
                                                    const std::vector<BoxSpec>& boxes, int requireAllTypes,
                                                    int threads, uint64_t seed, int64_t deadlineWall) {
  HeuristicOutcome out;
  int T = (int)tiles.size();
  std::vector<BoxData> bds;
  for (const auto& b : boxes) {
    if (Run::wallMs() >= deadlineWall) break;
    BoxData bd;
    bd.box = b;
    bd.D = b.D();
    bd.ps = buildPlacements(tiles, sym, b.x, b.y, b.z, true, deadlineWall);
    if ((int)bd.ps.P() == 0) continue;
    bd.semigroup = semigroupAll(tiles, bd.D, (1 << T) - 1);
    bd.usable = true;
    bds.push_back(std::move(bd));
  }
  out.boxesBuilt = (int)bds.size();
  if (bds.empty()) return out;
  LnsConfig cfg;
  cfg.T = T;
  for (int i = 0; i < T; i++) {
    cfg.minC[i] = (T > 1 && requireAllTypes) ? 1 : 0;
    cfg.maxC[i] = -1;
  }
  SharedBest sb;
  std::atomic<bool> stopFlag{false};
  std::atomic<long long> restarts{0}, iterations{0}, improvements{0};
  std::atomic<int> boxesAttempted{0};
  int B = (int)bds.size();
  // Weighted schedule: small boxes appear twice (better chance to find 100% tilings),
  // large density boxes once. Workers grab the next slot atomically.
  std::vector<int> schedule;
  for (int i = 0; i < B; i++) schedule.push_back(i);
  for (int i = 0; i < std::min(4, B); i++) schedule.push_back(i);
  std::atomic<uint64_t> schedCounter{0};
  std::vector<std::thread> ths;
  for (int w = 0; w < threads; w++) {
    ths.emplace_back([&, w, B]() {
      uint64_t seedW = seed + 0x9E3779B97F4A7C15ULL * (uint64_t)(w + 1) + 0x1234567ULL * (uint64_t)w;
      uint64_t rng = seedW ? seedW : 1;
      while (!stopFlag.load(std::memory_order_relaxed)) {
        if (Run::wallMs() >= deadlineWall) break;
        uint64_t tick = schedCounter.fetch_add(1);
        int bi = schedule[(size_t)(tick % schedule.size())];
        BoxData& bd = bds[(size_t)bi];
        boxesAttempted.fetch_add(1);
        // tiling attempt with randomized exact cover, small node limit
        {
          std::vector<int> minC((size_t)T);
          for (int i = 0; i < T; i++) minC[(size_t)i] = cfg.minC[i];
          PeriodicSolver solver;
          int64_t dl = std::min(deadlineWall, Run::wallMs() + 50);
          uint64_t nl = 1500 + (xorshift64(rng) % 1500);
          solver.init(bd.ps, tiles, minC, bd.semigroup, xorshift64(rng), true, dl, nl);
          if (solver.run()) {
            std::vector<Piece> pcs;
            pcs.reserve(solver.sol.size());
            int counts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
            for (uint32_t p : solver.sol) {
              const Placement& pl = bd.ps.pl[p];
              pcs.emplace_back((int)pl.type, (int)pl.orient, pl.ax, pl.ay, pl.az);
              counts[pl.type]++;
            }
            if (sb.update(bd.D, bd.D, bd.box.x, bd.box.y, bd.box.z, pcs, counts)) improvements.fetch_add(1);
            sb.updateCurrent(bd.D, bd.box.x, bd.box.y, bd.box.z, pcs, counts);
            stopFlag.store(true, std::memory_order_relaxed);
            return;
          }
        }
        if (stopFlag.load(std::memory_order_relaxed) || Run::wallMs() >= deadlineWall) break;
        int64_t sliceDeadline = std::min(deadlineWall, Run::wallMs() + 80);
        lnsRun(bd.ps, tiles, cfg, bd.box.x, bd.box.y, bd.box.z, sb, stopFlag, restarts, iterations, improvements, sliceDeadline, xorshift64(rng));
      }
    });
  }
  // main thread: throttled progress until deadline / stop
  int lastKey = -1;
  while (Run::wallMs() < deadlineWall && !stopFlag.load(std::memory_order_relaxed)) {
    int cov, d, bx, by, bz;
    std::vector<Piece> pcs;
    int counts[8];
    if (sb.snapshot(cov, d, bx, by, bz, pcs, counts)) {
      int key = cov * 1000000 + d;
      if (key != lastKey) {
        bool ok1 = true, ok2 = true;
        std::string symStr = symName(sym);
        Json best = progressBoxDisplay(tiles, sym, pcs, bx, by, bz, true, symStr, ok1);
        Json current = Json::null();
        int ccov, cbx, cby, cbz;
        std::vector<Piece> cpcs;
        int ccounts[8];
        if (sb.snapshotCurrent(ccov, cbx, cby, cbz, cpcs, ccounts)) {
          current = progressBoxDisplay(tiles, sym, cpcs, cbx, cby, cbz, true, symStr, ok2);
        } else current = best;
        if (ok1) {
          Json stats = Json::object();
          stats.set("elapsedMs", Json::integer(run.elapsedMs()));
          stats.set("densityPct", Json::number(d > 0 ? (double)cov * 100.0 / d : 0.0));
          stats.set("bestCovered", Json::integer(cov));
          stats.set("bestPeriodCells", Json::integer(d));
          stats.set("restarts", Json::integer(restarts.load()));
          stats.set("iterations", Json::integer(iterations.load()));
          stats.set("improvements", Json::integer(improvements.load()));
          stats.set("pieceCount", Json::integer((int)pcs.size()));
          stats.set("capacity", Json::integer(0));
          stats.set("boxesTested", Json::integer(boxesAttempted.load()));
          stats.set("boxesBuilt", Json::integer(B));
          std::string msg = "最佳 " + fmtPct(d > 0 ? (double)cov * 100.0 / d : 0.0) + "% · " + std::to_string(cov) + "/" + std::to_string(d) + (cov == d ? " · 已达成完全密铺" : "");
          bool emitted = run.progress("heuristic", msg, stats, current, best, false);
          if (emitted) lastKey = key;
        }
      }
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(15));
  }
  for (auto& t : ths) if (t.joinable()) t.join();
  // final snapshot
  {
    int cov, d, bx, by, bz;
    std::vector<Piece> pcs;
    int counts[8];
    if (sb.snapshot(cov, d, bx, by, bz, pcs, counts)) {
      out.have = true;
      out.covered = cov; out.D = d;
      out.bx = bx; out.by = by; out.bz = bz;
      out.pieces = pcs;
      for (int i = 0; i < 8; i++) out.counts[i] = counts[i];
      out.tiling = (cov == d);
      out.reached = out.tiling;
    }
  }
  out.restarts = restarts.load();
  out.iterations = iterations.load();
  out.improvements = improvements.load();
  out.boxesAttempted = boxesAttempted.load();
  // force final progress if we have a best and the last one may have been throttled
  if (out.have) {
    std::string symStr = symName(sym);
    bool ok1 = true;
    Json best = progressBoxDisplay(tiles, sym, out.pieces, out.bx, out.by, out.bz, true, symStr, ok1);
    if (ok1) {
      Json stats = Json::object();
      stats.set("elapsedMs", Json::integer(run.elapsedMs()));
      stats.set("densityPct", Json::number(out.D > 0 ? (double)out.covered * 100.0 / out.D : 0.0));
      stats.set("bestCovered", Json::integer(out.covered));
      stats.set("bestPeriodCells", Json::integer(out.D));
      stats.set("restarts", Json::integer(out.restarts));
      stats.set("iterations", Json::integer(out.iterations));
      stats.set("improvements", Json::integer(out.improvements));
      stats.set("pieceCount", Json::integer((int)out.pieces.size()));
      stats.set("capacity", Json::integer(0));
      stats.set("boxesTested", Json::integer(out.boxesAttempted));
      stats.set("boxesBuilt", Json::integer(out.boxesBuilt));
      std::string msg = "阶段结束 · 最佳 " + fmtPct(out.D > 0 ? (double)out.covered * 100.0 / out.D : 0.0) + "% · " + std::to_string(out.covered) + "/" + std::to_string(out.D);
      run.progress("heuristic", msg, stats, best, best, true);
    }
  }
  return out;
}

// Finite-box heuristic: tiling attempts (randomized exact cover) + LNS on one box.
static inline HeuristicOutcome runFiniteHeuristic(Run& run, const std::vector<Tile>& tiles, int sym,
                                                  int X, int Y, int Z, const PlacementSet& ps,
                                                  const std::vector<int>& minC, const std::vector<int>& maxC,
                                                  int threads, uint64_t seed, int64_t deadlineWall,
                                                  int stopAtCovered = 0) {
  HeuristicOutcome out;
  int T = (int)tiles.size();
  int D = X * Y * Z;
  LnsConfig cfg;
  cfg.T = T;
  for (int i = 0; i < T; i++) {
    cfg.minC[i] = minC[(size_t)i];
    cfg.maxC[i] = maxC[(size_t)i];
  }
  out.boxesBuilt = 1;
  if (ps.P() == 0) return out;
  SharedBest sb;
  std::atomic<bool> stopFlag{false};
  std::atomic<long long> restarts{0}, iterations{0}, improvements{0};
  std::atomic<int> attempts{0};
  std::vector<std::thread> ths;
  for (int w = 0; w < threads; w++) {
    ths.emplace_back([&, w]() {
      uint64_t seedW = seed + 0x9E3779B97F4A7C15ULL * (uint64_t)(w + 1) + 0x1234567ULL * (uint64_t)w;
      uint64_t rng = seedW ? seedW : 1;
      while (!stopFlag.load(std::memory_order_relaxed)) {
        if (Run::wallMs() >= deadlineWall) break;
        attempts.fetch_add(1);
        {
          FiniteSolver solver;
          solver.init(ps, tiles, true, minC, maxC);
          solver.randomize = true;
          solver.rng = xorshift64(rng);
          uint64_t nl = 1500 + (xorshift64(rng) % 1500);
          solver.nodeLimit = nl;
          solver.deadlineWall = std::min(deadlineWall, Run::wallMs() + 55);
          if (solver.runTiling()) {
            std::vector<Piece> pcs = solver.tilingPieces;
            int counts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
            for (int i = 0; i < 8; i++) counts[i] = solver.tilingCounts[i];
            if (sb.update(D, D, X, Y, Z, pcs, counts)) improvements.fetch_add(1);
            sb.updateCurrent(D, X, Y, Z, pcs, counts);
            stopFlag.store(true, std::memory_order_relaxed);
            return;
          }
        }
        if (stopFlag.load(std::memory_order_relaxed) || Run::wallMs() >= deadlineWall) break;
        int64_t sliceDeadline = std::min(deadlineWall, Run::wallMs() + 50);
        lnsRun(ps, tiles, cfg, X, Y, Z, sb, stopFlag, restarts, iterations, improvements, sliceDeadline, xorshift64(rng));
      }
    });
  }
  int lastKey = -1;
  while (Run::wallMs() < deadlineWall && !stopFlag.load(std::memory_order_relaxed)) {
    int cov, d, bx, by, bz;
    std::vector<Piece> pcs;
    int counts[8];
    if (sb.snapshot(cov, d, bx, by, bz, pcs, counts)) {
      if (stopAtCovered > 0 && cov >= stopAtCovered) {
        stopFlag.store(true, std::memory_order_relaxed);
        break;
      }
      int key = cov * 1000000 + d;
      if (key != lastKey) {
        bool ok1 = true, ok2 = true;
        std::string symStr = symName(sym);
        Json best = progressBoxDisplay(tiles, sym, pcs, X, Y, Z, false, symStr, ok1);
        Json current = Json::null();
        int ccov, cbx, cby, cbz;
        std::vector<Piece> cpcs;
        int ccounts[8];
        if (sb.snapshotCurrent(ccov, cbx, cby, cbz, cpcs, ccounts)) {
          current = progressBoxDisplay(tiles, sym, cpcs, X, Y, Z, false, symStr, ok2);
        } else current = best;
        if (ok1) {
          int minN = tiles[0].n;
          for (const auto& t : tiles) minN = std::min(minN, t.n);
          Json stats = Json::object();
          stats.set("elapsedMs", Json::integer(run.elapsedMs()));
          stats.set("densityPct", Json::number((double)cov * 100.0 / D));
          stats.set("bestCovered", Json::integer(cov));
          stats.set("bestPeriodCells", Json::integer(D));
          stats.set("restarts", Json::integer(restarts.load()));
          stats.set("iterations", Json::integer(iterations.load()));
          stats.set("improvements", Json::integer(improvements.load()));
          stats.set("pieceCount", Json::integer((int)pcs.size()));
          stats.set("capacity", Json::integer(minN > 0 ? D / minN : 0));
          stats.set("boxesTested", Json::integer(attempts.load()));
          std::string msg = "最佳 " + fmtPct((double)cov * 100.0 / D) + "% · " + std::to_string(cov) + "/" + std::to_string(D) + (cov == D ? " · 已完全覆盖" : "");
          bool emitted = run.progress("heuristic", msg, stats, current, best, false);
          if (emitted) lastKey = key;
        }
      }
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(15));
  }
  for (auto& t : ths) if (t.joinable()) t.join();
  {
    int cov, d, bx, by, bz;
    std::vector<Piece> pcs;
    int counts[8];
    if (sb.snapshot(cov, d, bx, by, bz, pcs, counts)) {
      out.have = true;
      out.covered = cov; out.D = d;
      out.bx = X; out.by = Y; out.bz = Z;
      out.pieces = pcs;
      for (int i = 0; i < 8; i++) out.counts[i] = counts[i];
      out.tiling = (cov == D);
      out.reached = out.tiling;
    }
  }
  out.restarts = restarts.load();
  out.iterations = iterations.load();
  out.improvements = improvements.load();
  out.boxesAttempted = attempts.load();
  if (out.have) {
    bool ok1 = true;
    std::string symStr = symName(sym);
    Json best = progressBoxDisplay(tiles, sym, out.pieces, X, Y, Z, false, symStr, ok1);
    if (ok1) {
      Json stats = Json::object();
      stats.set("elapsedMs", Json::integer(run.elapsedMs()));
      stats.set("densityPct", Json::number((double)out.covered * 100.0 / D));
      stats.set("bestCovered", Json::integer(out.covered));
      stats.set("bestPeriodCells", Json::integer(D));
      stats.set("restarts", Json::integer(out.restarts));
      stats.set("iterations", Json::integer(out.iterations));
      stats.set("improvements", Json::integer(out.improvements));
      stats.set("pieceCount", Json::integer((int)out.pieces.size()));
      stats.set("capacity", Json::integer(0));
      stats.set("boxesTested", Json::integer(out.boxesAttempted));
      std::string msg = "阶段结束 · 最佳 " + fmtPct((double)out.covered * 100.0 / D) + "% · " + std::to_string(out.covered) + "/" + std::to_string(D);
      run.progress("heuristic", msg, stats, best, best, true);
    }
  }
  return out;
}
