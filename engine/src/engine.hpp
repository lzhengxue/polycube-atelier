// Run context: clock, NDJSON event emission, phases, trace, throttled progress.
#pragma once
#include "json.hpp"
#include "geom.hpp"
#include <chrono>
#include <thread>
#include <atomic>
#include <mutex>

struct PhaseRec {
  std::string id, label, status, summary, detail;
  int64_t elapsedMs = 0;
  int64_t tStart = 0;
  Json metrics = Json::object();
};

struct Run {
  using Clock = std::chrono::steady_clock;
  Clock::time_point t0 = Clock::now();
  int64_t timeMs = 15000;
  int64_t reserveMs = 600;
  int64_t startWall = 0;
  int64_t searchDeadlineWall = 0;
  std::vector<PhaseRec> phases;
  std::vector<Json> traces;
  std::string currentPhase = "prepare";
  int64_t lastProgressMs = -1000000;
  int progressCount = 0;
  int traceCount = 0;

  int64_t elapsedMs() const {
    return std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - t0).count();
  }
  static int64_t wallMs() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now().time_since_epoch()).count();
  }
  int64_t deadlineMs() const { return timeMs - reserveMs; }
  bool outOfTime() const { return elapsedMs() >= deadlineMs(); }
  bool outOfTime(int64_t useMs) const { return elapsedMs() >= useMs; }

  void configure(int64_t tm) {
    startWall = wallMs();
    timeMs = tm;
    reserveMs = std::min<int64_t>(600, std::max<int64_t>(60, tm / 20));
    if (reserveMs > tm / 2) reserveMs = tm / 2;
    searchDeadlineWall = startWall + (tm - reserveMs);
  }

  void emitLine(const Json& j) {
    std::string s = jsonDump(j);
    s.push_back('\n');
    std::fwrite(s.data(), 1, s.size(), stdout);
    std::fflush(stdout);
  }

  Json phaseEventJson(const PhaseRec& p, bool running) {
    Json e = Json::object();
    e.set("type", Json::string("phase"));
    e.set("id", Json::string(p.id));
    e.set("label", Json::string(p.label));
    e.set("status", Json::string(running ? "running" : p.status));
    e.set("detail", Json::string(p.detail));
    if (!running) {
      e.set("summary", Json::string(p.summary));
      e.set("elapsedMs", Json::integer(p.elapsedMs));
    }
    e.set("metrics", p.metrics);
    return e;
  }

  int phaseIndex(const std::string& id) {
    for (int k = (int)phases.size() - 1; k >= 0; k--) if (phases[k].id == id) return k;
    return -1;
  }

  void phaseStart(const std::string& id, const std::string& label, const std::string& detail = "", Json metrics = Json::object()) {
    currentPhase = id;
    PhaseRec p;
    p.id = id; p.label = label; p.status = "running"; p.detail = detail; p.metrics = std::move(metrics);
    p.tStart = elapsedMs();
    phases.push_back(p);
    emitLine(phaseEventJson(phases.back(), true));
  }

  void phaseEnd(const std::string& id, const std::string& status, const std::string& summary, const std::string& detail = "", Json metrics = Json::object()) {
    int idx = phaseIndex(id);
    if (idx < 0) return;
    PhaseRec& p = phases[idx];
    p.status = status;
    p.summary = summary;
    p.detail = detail;
    p.elapsedMs = elapsedMs() - p.tStart;
    if (!metrics.isNull()) p.metrics = std::move(metrics);
    currentPhase = id;
    emitLine(phaseEventJson(p, false));
  }

  void phaseSkip(const std::string& id, const std::string& label, const std::string& detail, const std::string& summary = "") {
    PhaseRec p;
    p.id = id; p.label = label; p.status = "skipped"; p.summary = summary; p.detail = detail;
    p.elapsedMs = 0;
    p.metrics = Json::object();
    phases.push_back(p);
    currentPhase = id;
    emitLine(phaseEventJson(p, false));
  }

  void trace(const std::string& phase, const std::string& level, const std::string& text) {
    Json e = Json::object();
    e.set("type", Json::string("trace"));
    e.set("t", Json::integer(elapsedMs()));
    e.set("phase", Json::string(phase));
    e.set("level", Json::string(level));
    e.set("text", Json::string(text));
    emitLine(e);
    traceCount++;
    if ((int)traces.size() < 400) {
      Json t = Json::object();
      t.set("t", Json::integer(elapsedMs()));
      t.set("phase", Json::string(phase));
      t.set("level", Json::string(level));
      t.set("text", Json::string(text));
      traces.push_back(std::move(t));
    }
  }
  void traceInfo(const std::string& phase, const std::string& text) { trace(phase, "info", text); }
  void traceGood(const std::string& phase, const std::string& text) { trace(phase, "good", text); }
  void traceWarn(const std::string& phase, const std::string& text) { trace(phase, "warn", text); }

  // Returns true if emitted. Enforces throttle ~8/s unless force.
  bool progress(const std::string& phase, const std::string& message, const Json& stats, const Json& current, const Json& best, bool force) {
    int64_t now = elapsedMs();
    if (!force && now - lastProgressMs < 120) return false;
    Json e = Json::object();
    e.set("type", Json::string("progress"));
    e.set("phase", Json::string(phase));
    e.set("elapsedMs", Json::integer(now));
    e.set("message", Json::string(message));
    e.set("stats", stats);
    e.set("current", current);
    e.set("best", best);
    emitLine(e);
    lastProgressMs = now;
    progressCount++;
    return true;
  }

  void emitError(const std::string& code, const std::string& message) {
    Json e = Json::object();
    e.set("type", Json::string("error"));
    e.set("code", Json::string(code));
    e.set("message", Json::string(message));
    emitLine(e);
  }
  void emitResult(const Json& result) {
    Json e = Json::object();
    e.set("type", Json::string("result"));
    e.set("result", result);
    emitLine(e);
  }

  Json phasesJson() const {
    Json a = Json::array();
    for (const auto& p : phases) {
      Json o = Json::object();
      o.set("id", Json::string(p.id));
      o.set("label", Json::string(p.label));
      o.set("status", Json::string(p.status));
      o.set("summary", Json::string(p.summary));
      o.set("detail", Json::string(p.detail));
      o.set("elapsedMs", Json::integer(p.elapsedMs));
      o.set("metrics", p.metrics);
      a.push(std::move(o));
    }
    return a;
  }

  // result trace: at most 300 entries; if more, keep first 200 + last 100.
  Json traceJson() const {
    Json a = Json::array();
    size_t n = traces.size();
    if (n <= 300) {
      for (const auto& t : traces) a.push(t);
    } else {
      for (size_t k = 0; k < 200; k++) a.push(traces[k]);
      for (size_t k = n - 100; k < n; k++) a.push(traces[k]);
    }
    return a;
  }
};

// ---------------- Placement sets ----------------
// Placements of all tile types in a finite box or a periodic box.
// Cells are indexed by x + Lx*(y + Ly*z); for periodic boxes cells are folded modulo the box.
struct Placement {
  uint32_t type = 0;
  uint16_t orient = 0;
  int16_t ax = 0, ay = 0, az = 0;
};

struct PlacementSet {
  int D = 0;
  int W = 0;                       // 64-bit words
  int T = 0;                       // number of tile types
  bool periodic = false;
  int Lx = 0, Ly = 0, Lz = 0;     // finite box or periodic dims
  int sym = 0;
  std::vector<uint64_t> masks;     // P * W
  std::vector<Placement> pl;
  std::vector<std::vector<uint32_t>> cover;   // cell -> placement indices
  std::vector<std::vector<uint32_t>> byType;  // type -> placement indices
  int cellsPerWord = 64;

  size_t P() const { return pl.size(); }
  const uint64_t* mask(uint32_t p) const { return &masks[(size_t)p * W]; }
  inline bool disjoint(uint32_t p, const std::vector<uint64_t>& occ) const {
    const uint64_t* m = mask(p);
    for (int w = 0; w < W; w++) if (m[w] & occ[w]) return false;
    return true;
  }
  inline bool disjointArr(uint32_t p, const uint64_t* occ) const {
    const uint64_t* m = mask(p);
    for (int w = 0; w < W; w++) if (m[w] & occ[w]) return false;
    return true;
  }
  inline void addTo(uint32_t p, std::vector<uint64_t>& occ) const {
    const uint64_t* m = mask(p);
    for (int w = 0; w < W; w++) occ[w] |= m[w];
  }
  inline void removeFrom(uint32_t p, std::vector<uint64_t>& occ) const {
    const uint64_t* m = mask(p);
    for (int w = 0; w < W; w++) occ[w] &= ~m[w];
  }
  inline int popcount(const std::vector<uint64_t>& occ) const {
    int c = 0;
    for (int w = 0; w < W; w++) c += __builtin_popcountll(occ[w]);
    return c;
  }
};

// Generate placements. For periodic boxes anchors run over [0,L) and cells fold modulo L;
// placements whose folded cells self-overlap and duplicate folded masks are removed.
// For finite boxes anchors keep cells inside the box; dedupe by cells within a type.
inline PlacementSet buildPlacements(const std::vector<Tile>& tiles, int sym, int Lx, int Ly, int Lz,
                                    bool periodic, int64_t deadlineMs = -1) {
  PlacementSet ps;
  ps.T = (int)tiles.size();
  ps.periodic = periodic;
  ps.Lx = Lx; ps.Ly = Ly; ps.Lz = Lz;
  ps.sym = sym;
  int D = Lx * Ly * Lz;
  ps.D = D;
  ps.W = (D + 63) / 64;
  if (ps.W < 1) ps.W = 1;
  ps.cover.assign((size_t)D, {});
  ps.byType.assign((size_t)ps.T, {});
  std::vector<V3> folded;
  std::unordered_set<std::string> seenMasks;
  std::unordered_set<uint64_t> seenCellsFinite;
  auto now = []() { return Run::wallMs(); };
  int checks = 0;
  for (int t = 0; t < ps.T; t++) {
    const Tile& tile = tiles[t];
    const auto& oris = tile.ori[sym];
    for (int o = 0; o < (int)oris.size(); o++) {
      const auto& shape = oris[o];
      int bx, by, bz;
      bboxOf(shape, bx, by, bz);
      int maxX = periodic ? Lx - 1 : Lx - bx;
      int maxY = periodic ? Ly - 1 : Ly - by;
      int maxZ = periodic ? Lz - 1 : Lz - bz;
      if (maxX < 0 || maxY < 0 || maxZ < 0) continue;
      for (int az = 0; az <= maxZ; az++) {
        for (int ay = 0; ay <= maxY; ay++) {
          for (int ax = 0; ax <= maxX; ax++) {
            if (deadlineMs >= 0 && (++checks & 255) == 0 && now() >= deadlineMs) return ps;
            folded.clear();
            bool selfOverlap = false;
            if (periodic) {
              for (const auto& c : shape) {
                V3 q(modPos(ax + c.x, Lx), modPos(ay + c.y, Ly), modPos(az + c.z, Lz));
                folded.push_back(q);
              }
              std::sort(folded.begin(), folded.end());
              for (size_t k = 1; k < folded.size(); k++) if (folded[k] == folded[k - 1]) { selfOverlap = true; break; }
              if (selfOverlap) continue;
            }
            std::vector<uint64_t> m((size_t)ps.W, 0);
            if (periodic) {
              for (const auto& q : folded) {
                int idx = q.x + Lx * (q.y + Ly * q.z);
                m[(size_t)(idx >> 6)] |= 1ULL << (idx & 63);
              }
              std::string key((const char*)m.data(), (size_t)ps.W * 8);
              if (!seenMasks.insert(key).second) continue;
            } else {
              for (const auto& c : shape) {
                int x = ax + c.x, y = ay + c.y, z = az + c.z;
                int idx = x + Lx * (y + Ly * z);
                m[(size_t)(idx >> 6)] |= 1ULL << (idx & 63);
              }
            }
            uint32_t pi = (uint32_t)ps.pl.size();
            Placement pl; pl.type = (uint32_t)t; pl.orient = (uint16_t)o;
            pl.ax = (int16_t)ax; pl.ay = (int16_t)ay; pl.az = (int16_t)az;
            ps.pl.push_back(pl);
            ps.masks.insert(ps.masks.end(), m.begin(), m.end());
            ps.byType[(size_t)t].push_back(pi);
            // cover lists: iterate set bits
            for (int w = 0; w < ps.W; w++) {
              uint64_t bits = m[(size_t)w];
              while (bits) {
                int b = __builtin_ctzll(bits);
                int idx = w * 64 + b;
                if (idx < D) ps.cover[(size_t)idx].push_back(pi);
                bits &= bits - 1;
              }
            }
          }
        }
      }
    }
  }
  return ps;
}

// Runtime state shared by heuristic workers.
struct SharedBest {
  std::mutex mtx;
  bool have = false;
  int covered = 0;
  int D = 0;
  int bx = 0, by = 0, bz = 0;
  std::vector<Piece> pieces;
  int counts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
  // current representative attempt (for progress.current)
  int curCovered = -1;
  int curBx = 0, curBy = 0, curBz = 0;
  std::vector<Piece> curPieces;
  int curCounts[8] = {0, 0, 0, 0, 0, 0, 0, 0};

  bool better(int cov, int d) const {
    if (!have) return true;
    // higher density (cov/d), then higher covered, then smaller D
    long long lhs = (long long)cov * D;
    long long rhs = (long long)covered * d;
    if (lhs != rhs) return lhs > rhs;
    if (cov != covered) return cov > covered;
    return d < D;
  }
  bool update(int cov, int d, int x, int y, int z, const std::vector<Piece>& pcs, const int* cnts) {
    std::lock_guard<std::mutex> lk(mtx);
    if (!better(cov, d)) return false;
    have = true;
    covered = cov;
    D = d;
    bx = x; by = y; bz = z;
    pieces = pcs;
    for (int i = 0; i < 8; i++) counts[i] = cnts[i];
    return true;
  }
  void updateCurrent(int cov, int x, int y, int z, const std::vector<Piece>& pcs, const int* cnts) {
    std::lock_guard<std::mutex> lk(mtx);
    if (cov < curCovered) return;
    curCovered = cov;
    curBx = x; curBy = y; curBz = z;
    curPieces = pcs;
    for (int i = 0; i < 8; i++) curCounts[i] = cnts[i];
  }
  bool snapshot(int& cov, int& d, int& x, int& y, int& z, std::vector<Piece>& pcs, int* cnts) {
    std::lock_guard<std::mutex> lk(mtx);
    if (!have) return false;
    cov = covered; d = D; pcs = pieces;
    x = bx; y = by; z = bz;
    for (int i = 0; i < 8; i++) cnts[i] = counts[i];
    return true;
  }
  bool snapshotCurrent(int& cov, int& x, int& y, int& z, std::vector<Piece>& pcs, int* cnts) {
    std::lock_guard<std::mutex> lk(mtx);
    if (curCovered < 0) return false;
    cov = curCovered; pcs = curPieces;
    x = curBx; y = curBy; z = curBz;
    for (int i = 0; i < 8; i++) cnts[i] = curCounts[i];
    return true;
  }
};
