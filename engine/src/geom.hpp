// Geometry, canonicalization, orientation lists, HNF lattices, display/certificate builders.
#pragma once
#include "json.hpp"
#include <array>
#include <map>
#include <set>
#include <queue>
#include <unordered_set>
#include <unordered_map>
#include <functional>
#include <numeric>
#include <cassert>
#include <chrono>

struct V3 {
  int x = 0, y = 0, z = 0;
  V3() = default;
  V3(int x_, int y_, int z_) : x(x_), y(y_), z(z_) {}
  bool operator==(const V3& o) const { return x == o.x && y == o.y && z == o.z; }
  bool operator!=(const V3& o) const { return !(*this == o); }
  bool operator<(const V3& o) const { return x != o.x ? x < o.x : (y != o.y ? y < o.y : z < o.z); }
  V3 operator+(const V3& o) const { return V3(x + o.x, y + o.y, z + o.z); }
  V3 operator-(const V3& o) const { return V3(x - o.x, y - o.y, z - o.z); }
};

inline std::string cellsToString(const std::vector<V3>& cells) {
  std::string s;
  char buf[64];
  for (size_t k = 0; k < cells.size(); k++) {
    if (k) s.push_back(';');
    std::snprintf(buf, sizeof(buf), "%d,%d,%d", cells[k].x, cells[k].y, cells[k].z);
    s += buf;
  }
  return s;
}

static std::string symName(int sym) {
  switch (sym) { case 0: return "translations"; case 1: return "rotations"; default: return "full"; }
}
static bool parseSym(const std::string& s, int& out) {
  if (s == "translations") { out = 0; return true; }
  if (s == "rotations") { out = 1; return true; }
  if (s == "full") { out = 2; return true; }
  return false;
}

// A tile with normalized cells, statistics and orientation lists for the three symmetry groups.
struct Tile {
  std::string id;
  std::string name;
  std::vector<V3> norm;                    // normalized + lexicographically sorted
  int n = 0;
  int bx = 0, by = 0, bz = 0;             // bbox size
  int adjacency = 0;
  int surfaceFaces = 0;
  std::string freeId, oneSidedId;
  bool chiral = false;
  std::vector<std::vector<V3>> ori[3];     // sorted unique orientations per symmetry
  std::vector<std::array<int, 3>> bb[3];   // bbox per orientation
};

// Signed permutation matrices: q[i] = sign[i] * p[perm[i]].
struct Matrix3 { int perm[3]; int sign[3]; int det; };
inline std::vector<Matrix3> allMatrices() {
  static std::vector<Matrix3> mats;
  if (!mats.empty()) return mats;
  int perms[6][3] = {{0,1,2},{0,2,1},{1,0,2},{1,2,0},{2,0,1},{2,1,0}};
  int par[6] = {1,-1,-1,1,1,-1};
  for (int pi = 0; pi < 6; pi++) {
    for (int mask = 0; mask < 8; mask++) {
      Matrix3 m;
      for (int i = 0; i < 3; i++) {
        m.perm[i] = perms[pi][i];
        m.sign[i] = (mask & (1 << i)) ? -1 : 1;
      }
      m.det = par[pi] * m.sign[0] * m.sign[1] * m.sign[2];
      mats.push_back(m);
    }
  }
  return mats;
}

inline std::vector<V3> applyMatrix(const std::vector<V3>& cells, const Matrix3& m) {
  std::vector<V3> out;
  out.reserve(cells.size());
  for (const auto& c : cells) {
    int v[3] = {c.x, c.y, c.z};
    out.emplace_back(m.sign[0] * v[m.perm[0]], m.sign[1] * v[m.perm[1]], m.sign[2] * v[m.perm[2]]);
  }
  return out;
}

inline void normalizeCells(std::vector<V3>& cells) {
  if (cells.empty()) return;
  int mnx = cells[0].x, mny = cells[0].y, mnz = cells[0].z;
  for (const auto& c : cells) { mnx = std::min(mnx, c.x); mny = std::min(mny, c.y); mnz = std::min(mnz, c.z); }
  for (auto& c : cells) { c.x -= mnx; c.y -= mny; c.z -= mnz; }
  std::sort(cells.begin(), cells.end());
}

inline std::vector<int> flattenCells(const std::vector<V3>& cells) {
  std::vector<int> f;
  f.reserve(cells.size() * 3);
  for (const auto& c : cells) { f.push_back(c.x); f.push_back(c.y); f.push_back(c.z); }
  return f;
}

inline void bboxOf(const std::vector<V3>& cells, int& bx, int& by, int& bz) {
  int mnx = 1e9, mny = 1e9, mnz = 1e9, mxx = -1e9, mxy = -1e9, mxz = -1e9;
  for (const auto& c : cells) {
    mnx = std::min(mnx, c.x); mny = std::min(mny, c.y); mnz = std::min(mnz, c.z);
    mxx = std::max(mxx, c.x); mxy = std::max(mxy, c.y); mxz = std::max(mxz, c.z);
  }
  bx = mxx - mnx + 1; by = mxy - mny + 1; bz = mxz - mnz + 1;
}

inline void genOrientations(const std::vector<V3>& norm, int sym,
                            std::vector<std::vector<V3>>& out, std::vector<std::array<int, 3>>& bbx) {
  out.clear(); bbx.clear();
  if (sym == 0) {
    out.push_back(norm);
  } else {
    std::map<std::vector<int>, std::vector<V3>> uniq;
    for (const auto& m : allMatrices()) {
      if (sym == 1 && m.det != 1) continue;
      std::vector<V3> t = applyMatrix(norm, m);
      normalizeCells(t);
      uniq.emplace(flattenCells(t), std::move(t));
    }
    for (auto& kv : uniq) out.push_back(kv.second);
  }
  for (const auto& o : out) {
    int bx, by, bz;
    bboxOf(o, bx, by, bz);
    bbx.push_back({bx, by, bz});
  }
}

inline Json tileStatsJson(const Tile& t) {
  Json o = Json::object();
  o.set("id", Json::string(t.id));
  o.set("name", Json::string(t.name));
  o.set("valid", Json::boolean(true));
  o.set("volume", Json::integer(t.n));
  Json bb = Json::array();
  bb.push(Json::integer(t.bx)); bb.push(Json::integer(t.by)); bb.push(Json::integer(t.bz));
  o.set("bbox", std::move(bb));
  Json norm = Json::array();
  for (const auto& c : t.norm) { Json a = Json::array(); a.push(Json::integer(c.x)); a.push(Json::integer(c.y)); a.push(Json::integer(c.z)); norm.push(std::move(a)); }
  o.set("normalized", std::move(norm));
  o.set("freeId", Json::string(t.freeId));
  o.set("oneSidedId", Json::string(t.oneSidedId));
  o.set("chiral", Json::boolean(t.chiral));
  o.set("adjacencies", Json::integer(t.adjacency));
  o.set("surfaceFaces", Json::integer(t.surfaceFaces));
  Json oc = Json::object();
  oc.set("translations", Json::integer((long long)t.ori[0].size()));
  oc.set("rotations", Json::integer((long long)t.ori[1].size()));
  oc.set("full", Json::integer((long long)t.ori[2].size()));
  o.set("orientationCounts", std::move(oc));
  return o;
}

// Parse and validate a TileInput. idx is used for default ids.
inline bool makeTile(const Json& tj, int idx, Tile& t, std::string& err) {
  if (!tj.isObject()) { err = "tiles[" + std::to_string(idx) + "] 必须是对象"; return false; }
  const Json* cj = tj.find("cubes");
  if (!cj || !cj->isArray()) { err = "tiles[" + std::to_string(idx) + "].cubes 必须是数组"; return false; }
  if (cj->arr.empty() || cj->arr.size() > 64) { err = "tiles[" + std::to_string(idx) + "].cubes 数量必须在 1..64 之间"; return false; }
  std::vector<V3> cubes;
  cubes.reserve(cj->arr.size());
  long long minv[3] = {LLONG_MAX, LLONG_MAX, LLONG_MAX}, maxv[3] = {LLONG_MIN, LLONG_MIN, LLONG_MIN};
  for (size_t k = 0; k < cj->arr.size(); k++) {
    const Json& c = cj->arr[k];
    if (!c.isArray() || c.arr.size() != 3) { err = "tiles[" + std::to_string(idx) + "].cubes[" + std::to_string(k) + "] 必须是整数三元组"; return false; }
    long long v[3];
    for (int a = 0; a < 3; a++) {
      if (!c.arr[a].isInteger()) { err = "tiles[" + std::to_string(idx) + "].cubes[" + std::to_string(k) + "] 坐标必须为整数"; return false; }
      v[a] = c.arr[a].toInt();
      if (v[a] < -1000000 || v[a] > 1000000) { err = "坐标超出允许范围（±1000000）"; return false; }
      minv[a] = std::min(minv[a], v[a]);
      maxv[a] = std::max(maxv[a], v[a]);
    }
    cubes.emplace_back((int)v[0], (int)v[1], (int)v[2]);
  }
  for (int a = 0; a < 3; a++) {
    if (maxv[a] - minv[a] + 1 > 24) { err = "tiles[" + std::to_string(idx) + "] 包围盒单轴超过 24"; return false; }
  }
  std::sort(cubes.begin(), cubes.end());
  for (size_t k = 1; k < cubes.size(); k++) {
    if (cubes[k] == cubes[k - 1]) { err = "tiles[" + std::to_string(idx) + "].cubes 存在重复立方体"; return false; }
  }
  // connectivity (face adjacency)
  {
    std::set<std::tuple<int, int, int>> cs;
    for (const auto& c : cubes) cs.insert({c.x, c.y, c.z});
    std::set<std::tuple<int, int, int>> vis;
    std::queue<V3> q;
    q.push(cubes[0]);
    vis.insert({cubes[0].x, cubes[0].y, cubes[0].z});
    while (!q.empty()) {
      V3 c = q.front(); q.pop();
      const int d[6][3] = {{1,0,0},{-1,0,0},{0,1,0},{0,-1,0},{0,0,1},{0,0,-1}};
      for (int k = 0; k < 6; k++) {
        std::tuple<int, int, int> nb(c.x + d[k][0], c.y + d[k][1], c.z + d[k][2]);
        if (cs.count(nb) && !vis.count(nb)) { vis.insert(nb); q.emplace(c.x + d[k][0], c.y + d[k][1], c.z + d[k][2]); }
      }
    }
    if (vis.size() != cubes.size()) { err = "tiles[" + std::to_string(idx) + "] 的立方体不是面连通的"; return false; }
  }
  t = Tile();
  const Json* idj = tj.find("id");
  if (idj && !idj->isNull()) {
    if (!idj->isString()) { err = "tiles[" + std::to_string(idx) + "].id 必须为字符串"; return false; }
    t.id = idj->s;
  }
  if (t.id.empty()) t.id = "T" + std::to_string(idx);
  const Json* namej = tj.find("name");
  if (namej && !namej->isNull()) {
    if (!namej->isString()) { err = "tiles[" + std::to_string(idx) + "].name 必须为字符串"; return false; }
    t.name = namej->s;
  }
  if (t.name.empty()) t.name = t.id;
  t.norm = cubes;
  normalizeCells(t.norm);
  t.n = (int)t.norm.size();
  bboxOf(t.norm, t.bx, t.by, t.bz);
  // adjacency
  {
    std::set<std::tuple<int, int, int>> cs;
    for (const auto& c : t.norm) cs.insert({c.x, c.y, c.z});
    int adj = 0;
    for (const auto& c : t.norm) {
      if (cs.count({c.x + 1, c.y, c.z})) adj++;
      if (cs.count({c.x, c.y + 1, c.z})) adj++;
      if (cs.count({c.x, c.y, c.z + 1})) adj++;
    }
    t.adjacency = adj;
    t.surfaceFaces = 6 * t.n - 2 * adj;
  }
  for (int s = 0; s < 3; s++) genOrientations(t.norm, s, t.ori[s], t.bb[s]);
  t.oneSidedId = cellsToString(t.ori[1].empty() ? t.norm : t.ori[1][0]);
  t.freeId = cellsToString(t.ori[2].empty() ? t.norm : t.ori[2][0]);
  t.chiral = (t.oneSidedId != t.freeId);
  return true;
}

// ---------------- HNF lattices ----------------
struct HNF {
  int a = 1, b = 0, c = 0, d = 1, e = 0, f = 1;
  int det() const { return a * d * f; }
};

inline long long floorDivLL(long long x, long long m) {
  // m > 0
  if (x >= 0) return x / m;
  return -(((-x) + m - 1) / m);
}

// reduce per SPEC: sequential row reduction; representative (X1,Y2,Z3), code = X1 + a*(Y2 + d*Z3).
inline long long reduceCode(const HNF& h, long long X, long long Y, long long Z) {
  long long k1 = floorDivLL(X, h.a);
  long long X1 = X - k1 * h.a;
  long long Y1 = Y - k1 * h.b;
  long long Z1 = Z - k1 * h.c;
  long long k2 = floorDivLL(Y1, h.d);
  long long Y2 = Y1 - k2 * h.d;
  long long Z2 = Z1 - k2 * h.e;
  long long k3 = floorDivLL(Z2, h.f);
  long long Z3 = Z2 - k3 * h.f;
  return X1 + (long long)h.a * (Y2 + (long long)h.d * Z3);
}

inline std::vector<HNF> hnfList(int D) {
  std::vector<HNF> out;
  for (int a = 1; a <= D; a++) {
    if (D % a) continue;
    int rest = D / a;
    for (int d = 1; d <= rest; d++) {
      if (rest % d) continue;
      int f = rest / d;
      for (int b = 0; b < d; b++)
        for (int c = 0; c < f; c++)
          for (int e = 0; e < f; e++) {
            HNF h; h.a = a; h.b = b; h.c = c; h.d = d; h.e = e; h.f = f;
            out.push_back(h);
          }
    }
  }
  return out;
}

inline long long igcd(long long a, long long b) {
  if (a < 0) a = -a;
  if (b < 0) b = -b;
  while (b) { long long t = a % b; a = b; b = t; }
  return a;
}

// Minimal axis-aligned period P of the lattice. Returns false on overflow.
inline bool periodBoxP(const HNF& h, long long& p, long long& q, long long& r) {
  r = h.f;
  long long ge = igcd(h.e, h.f);
  q = (long long)h.d * h.f / (ge ? ge : 1);
  long long g = igcd((long long)h.c * h.d - (long long)h.b * h.e, (long long)h.d * h.f);
  long long A0 = (long long)h.d * h.f / (g ? g : 1);
  long long gd = igcd(h.d, A0 * h.b);
  long long alpha = A0 * ((long long)h.d / (gd ? gd : 1));
  long long pp = (long long)h.a * alpha;
  if (pp <= 0 || q <= 0 || r <= 0) return false;
  // guard against overflow when counting
  if (pp > 1000000000LL || q > 1000000000LL || r > 1000000000LL) return false;
  p = pp;
  return true;
}

inline bool latticeInjective(const std::vector<V3>& cells, const HNF& h) {
  int det = h.det();
  if (cells.size() > (size_t)det) return false;
  std::vector<uint8_t> seen((size_t)det, 0);
  for (const auto& c : cells) {
    long long code = reduceCode(h, c.x, c.y, c.z);
    if (code < 0 || code >= det) return false;
    if (seen[(size_t)code]) return false;
    seen[(size_t)code] = 1;
  }
  return true;
}

inline Json basisJson(const HNF& h) {
  Json b = Json::array();
  auto row = [](int x, int y, int z) {
    Json r = Json::array();
    r.push(Json::integer(x)); r.push(Json::integer(y)); r.push(Json::integer(z));
    return r;
  };
  b.push(row(h.a, h.b, h.c));
  b.push(row(0, h.d, h.e));
  b.push(row(0, 0, h.f));
  return b;
}

// ---------------- Pieces, display, certificates ----------------
struct Piece {
  int type = 0;
  int orient = 0;
  int ax = 0, ay = 0, az = 0;
  Piece() = default;
  Piece(int t, int o, int x, int y, int z) : type(t), orient(o), ax(x), ay(y), az(z) {}
};
struct PieceCell {
  Piece p;
  std::vector<V3> cells;       // folded (periodic) or box coords (finite), sorted
  std::vector<V3> rawCells;    // oriented + anchor, sorted
};

inline int modPos(long long v, int m) {
  long long r = v % m;
  if (r < 0) r += m;
  return (int)r;
}

// Build display + certificate for box-like collections (finite box or periodic box).
struct BoxBuild {
  Json display;
  Json certificate;
  int coveredCells = 0;
  int cellCount = 0;
  bool tiling = false;
  int cellsCounted = 0;
  int counts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
  bool ok = true;
  std::string error;
};

inline BoxBuild buildBox(const std::vector<Tile>& tiles, int sym, const std::vector<Piece>& pieces,
                         int Lx, int Ly, int Lz, bool periodic, const std::string& symStr) {
  BoxBuild r;
  int D = Lx * Ly * Lz;
  r.cellCount = D;
  std::vector<PieceCell> pcs;
  pcs.reserve(pieces.size());
  std::vector<uint8_t> seen((size_t)D, 0);
  int covered = 0;
  bool ok = true;
  for (const auto& p : pieces) {
    if (p.type < 0 || p.type >= (int)tiles.size()) { ok = false; r.error = "piece type out of range"; break; }
    const Tile& t = tiles[p.type];
    if (p.orient < 0 || p.orient >= (int)t.ori[sym].size()) { ok = false; r.error = "piece orientation out of range"; break; }
    if (p.type < 8) r.counts[p.type]++;
    PieceCell pc; pc.p = p;
    for (const auto& c : t.ori[sym][p.orient]) {
      V3 raw(p.ax + c.x, p.ay + c.y, p.az + c.z);
      pc.rawCells.push_back(raw);
      V3 q = raw;
      if (periodic) q = V3(modPos(raw.x, Lx), modPos(raw.y, Ly), modPos(raw.z, Lz));
      else {
        if (q.x < 0 || q.x >= Lx || q.y < 0 || q.y >= Ly || q.z < 0 || q.z >= Lz) { ok = false; r.error = "finite piece out of box"; break; }
      }
      pc.cells.push_back(q);
      int idx = q.x + Lx * (q.y + Ly * q.z);
      if (seen[(size_t)idx]) { ok = false; r.error = "overlap detected"; }
      seen[(size_t)idx] = 1;
      covered++;
    }
    if (!ok) break;
    std::sort(pc.cells.begin(), pc.cells.end());
    std::sort(pc.rawCells.begin(), pc.rawCells.end());
    r.cellsCounted += (int)pc.cells.size();
    pcs.push_back(std::move(pc));
  }
  r.ok = ok;
  if (!ok) return r;
  // unique covered count (if overlap bug, seen has count; compute)
  int uniq = 0;
  for (int k = 0; k < D; k++) if (seen[(size_t)k]) uniq++;
  r.coveredCells = uniq;
  r.tiling = (uniq == D);
  // sort pieces by centroid z, y, x of folded/cell coordinates, ascending
  auto centroid = [](const std::vector<V3>& cells) {
    double sx = 0, sy = 0, sz = 0;
    for (const auto& c : cells) { sx += c.x; sy += c.y; sz += c.z; }
    double m = cells.empty() ? 1.0 : (double)cells.size();
    return std::array<double, 3>{sx / m, sy / m, sz / m};
  };
  std::sort(pcs.begin(), pcs.end(), [&](const PieceCell& a, const PieceCell& b) {
    auto ca = centroid(a.cells), cb = centroid(b.cells);
    if (ca[2] != cb[2]) return ca[2] < cb[2];
    if (ca[1] != cb[1]) return ca[1] < cb[1];
    if (ca[0] != cb[0]) return ca[0] < cb[0];
    if (a.cells != b.cells) return a.cells < b.cells;
    if (a.p.type != b.p.type) return a.p.type < b.p.type;
    return a.p.orient < b.p.orient;
  });
  // display
  Json disp = Json::object();
  disp.set("kind", Json::string("box"));
  Json size = Json::array();
  size.push(Json::integer(Lx)); size.push(Json::integer(Ly)); size.push(Json::integer(Lz));
  disp.set("size", std::move(size));
  disp.set("wrapped", Json::boolean(true));
  disp.set("periodic", Json::boolean(periodic));
  disp.set("basis", Json::null());
  Json dpieces = Json::array();
  for (const auto& pc : pcs) {
    Json pj = Json::object();
    pj.set("type", Json::integer(pc.p.type));
    pj.set("label", Json::string(tiles[pc.p.type].id));
    pj.set("orientation", Json::integer(pc.p.orient));
    Json an = Json::array(); an.push(Json::integer(pc.p.ax)); an.push(Json::integer(pc.p.ay)); an.push(Json::integer(pc.p.az));
    pj.set("anchor", std::move(an));
    Json cs = Json::array();
    for (const auto& c : pc.cells) { Json a = Json::array(); a.push(Json::integer(c.x)); a.push(Json::integer(c.y)); a.push(Json::integer(c.z)); cs.push(std::move(a)); }
    pj.set("cells", std::move(cs));
    dpieces.push(std::move(pj));
  }
  disp.set("pieces", std::move(dpieces));
  disp.set("cellCount", Json::integer(D));
  disp.set("coveredCount", Json::integer(uniq));
  r.display = std::move(disp);
  // certificate
  Json cert = Json::object();
  cert.set("kind", Json::string(periodic ? "box-periodic" : "finite-box"));
  if (periodic) cert.set("box", Json::null());
  else {
    Json bx = Json::array(); bx.push(Json::integer(Lx)); bx.push(Json::integer(Ly)); bx.push(Json::integer(Lz));
    cert.set("box", std::move(bx));
  }
  if (periodic) {
    Json per = Json::array(); per.push(Json::integer(Lx)); per.push(Json::integer(Ly)); per.push(Json::integer(Lz));
    cert.set("period", std::move(per));
  } else cert.set("period", Json::null());
  cert.set("basis", Json::null());
  cert.set("det", Json::null());
  cert.set("symmetry", Json::string(symStr));
  cert.set("periodic", Json::boolean(periodic));
  cert.set("tiling", Json::boolean(r.tiling));
  cert.set("cellsCounted", Json::integer(r.cellsCounted));
  cert.set("coveredCells", Json::integer(uniq));
  cert.set("cellCount", Json::integer(D));
  Json cpieces = Json::array();
  for (const auto& pc : pcs) {
    Json pj = Json::object();
    pj.set("type", Json::integer(pc.p.type));
    pj.set("orientation", Json::integer(pc.p.orient));
    Json an = Json::array(); an.push(Json::integer(pc.p.ax)); an.push(Json::integer(pc.p.ay)); an.push(Json::integer(pc.p.az));
    pj.set("anchor", std::move(an));
    Json cs = Json::array();
    for (const auto& c : pc.rawCells) { Json a = Json::array(); a.push(Json::integer(c.x)); a.push(Json::integer(c.y)); a.push(Json::integer(c.z)); cs.push(std::move(a)); }
    pj.set("cells", std::move(cs));
    cpieces.push(std::move(pj));
  }
  cert.set("pieces", std::move(cpieces));
  r.certificate = std::move(cert);
  return r;
}

// Build lattice certificate + display per SPEC §5.3/§5.4.
struct LatticeBuild {
  Json display;
  Json certificate;
  bool wrapped = false;      // display kind box (true) or lattice fallback (false)
  long long p = 0, q = 0, r = 0;
  bool ok = true;
  std::string error;
};

inline LatticeBuild buildLattice(const Tile& t, const HNF& h, bool tiling) {
  LatticeBuild out;
  int det = h.det();
  long long p = 0, q = 0, r = 0;
  if (!periodBoxP(h, p, q, r)) { out.ok = false; out.error = "period overflow"; return out; }
  out.p = p; out.q = q; out.r = r;
  // certificate
  Json cert = Json::object();
  cert.set("kind", Json::string(tiling ? "lattice-tiling" : "lattice-packing"));
  cert.set("box", Json::null());
  cert.set("period", Json::null());
  cert.set("basis", basisJson(h));
  cert.set("det", Json::integer(det));
  cert.set("symmetry", Json::string("translations"));
  cert.set("periodic", Json::boolean(true));
  cert.set("tiling", Json::boolean(tiling));
  cert.set("cellsCounted", Json::integer(t.n));
  cert.set("coveredCells", Json::integer(t.n));
  cert.set("cellCount", Json::integer(det));
  Json pieces = Json::array();
  Json pj = Json::object();
  pj.set("type", Json::integer(0));
  pj.set("orientation", Json::integer(0));
  Json an = Json::array(); an.push(Json::integer(0)); an.push(Json::integer(0)); an.push(Json::integer(0));
  pj.set("anchor", std::move(an));
  Json cs = Json::array();
  for (const auto& c : t.norm) { Json a = Json::array(); a.push(Json::integer(c.x)); a.push(Json::integer(c.y)); a.push(Json::integer(c.z)); cs.push(std::move(a)); }
  pj.set("cells", std::move(cs));
  pieces.push(std::move(pj));
  cert.set("pieces", std::move(pieces));
  out.certificate = std::move(cert);
  // display
  long long pqr = 0;
  bool small = false;
  if (p <= 1600 && q <= 1600 && r <= 1600 && p * q * r <= 1600) { pqr = p * q * r; small = true; }
  std::vector<PieceCell> pcs;
  if (small) {
    int Lx = (int)p, Ly = (int)q, Lz = (int)r;
    std::vector<uint8_t> seen((size_t)pqr, 0);
    for (int z = 0; z < Lz; z++)
      for (int y = 0; y < Ly; y++)
        for (int x = 0; x < Lx; x++) {
          if (reduceCode(h, x, y, z) != 0) continue;
          PieceCell pc; pc.p = Piece(0, 0, x, y, z);
          for (const auto& c : t.norm) {
            V3 raw(x + c.x, y + c.y, z + c.z);
            pc.rawCells.push_back(raw);
            V3 f(modPos(raw.x, Lx), modPos(raw.y, Ly), modPos(raw.z, Lz));
            pc.cells.push_back(f);
            seen[(size_t)(f.x + Lx * (f.y + Ly * f.z))] = 1;
          }
          std::sort(pc.cells.begin(), pc.cells.end());
          std::sort(pc.rawCells.begin(), pc.rawCells.end());
          pcs.push_back(std::move(pc));
        }
    int covered = 0;
    for (long long k = 0; k < pqr; k++) if (seen[(size_t)k]) covered++;
    auto centroid = [](const std::vector<V3>& cells) {
      double sx = 0, sy = 0, sz = 0;
      for (const auto& c : cells) { sx += c.x; sy += c.y; sz += c.z; }
      double m = cells.empty() ? 1.0 : (double)cells.size();
      return std::array<double, 3>{sx / m, sy / m, sz / m};
    };
    std::sort(pcs.begin(), pcs.end(), [&](const PieceCell& a, const PieceCell& b) {
      auto ca = centroid(a.cells), cb = centroid(b.cells);
      if (ca[2] != cb[2]) return ca[2] < cb[2];
      if (ca[1] != cb[1]) return ca[1] < cb[1];
      if (ca[0] != cb[0]) return ca[0] < cb[0];
      if (a.cells != b.cells) return a.cells < b.cells;
      return a.p.ax < b.p.ax || (a.p.ax == b.p.ax && (a.p.ay < b.p.ay || (a.p.ay == b.p.ay && a.p.az < b.p.az)));
    });
    Json disp = Json::object();
    disp.set("kind", Json::string("box"));
    Json size = Json::array(); size.push(Json::integer(Lx)); size.push(Json::integer(Ly)); size.push(Json::integer(Lz));
    disp.set("size", std::move(size));
    disp.set("wrapped", Json::boolean(true));
    disp.set("periodic", Json::boolean(true));
    disp.set("basis", Json::null());
    Json dpieces = Json::array();
    for (const auto& pc : pcs) {
      Json j = Json::object();
      j.set("type", Json::integer(0));
      j.set("label", Json::string(t.id));
      j.set("orientation", Json::integer(0));
      Json an = Json::array(); an.push(Json::integer(pc.p.ax)); an.push(Json::integer(pc.p.ay)); an.push(Json::integer(pc.p.az));
      j.set("anchor", std::move(an));
      Json csj = Json::array();
      for (const auto& c : pc.cells) { Json a = Json::array(); a.push(Json::integer(c.x)); a.push(Json::integer(c.y)); a.push(Json::integer(c.z)); csj.push(std::move(a)); }
      j.set("cells", std::move(csj));
      dpieces.push(std::move(j));
    }
    disp.set("pieces", std::move(dpieces));
    disp.set("cellCount", Json::integer(pqr));
    disp.set("coveredCount", Json::integer(covered));
    out.display = std::move(disp);
    out.wrapped = true;
  } else {
    // lattice fallback display: 8 complete tiles at u*r1 + v*r2 + w*r3
    std::vector<Piece> ps;
    for (int w = 0; w < 2; w++)
      for (int v = 0; v < 2; v++)
        for (int u = 0; u < 2; u++) {
          Piece p(u == 1 ? 0 : 0, 0, u * h.a + v * 0 + w * 0, u * h.b + v * h.d + w * 0, u * h.c + v * h.e + w * h.f);
          ps.push_back(p);
        }
    std::vector<PieceCell> cellsList;
    for (const auto& p : ps) {
      PieceCell pc; pc.p = p;
      for (const auto& c : t.norm) {
        V3 raw(p.ax + c.x, p.ay + c.y, p.az + c.z);
        pc.rawCells.push_back(raw);
        pc.cells.push_back(raw);
      }
      std::sort(pc.cells.begin(), pc.cells.end());
      std::sort(pc.rawCells.begin(), pc.rawCells.end());
      cellsList.push_back(std::move(pc));
    }
    auto centroid = [](const std::vector<V3>& cells) {
      double sx = 0, sy = 0, sz = 0;
      for (const auto& c : cells) { sx += c.x; sy += c.y; sz += c.z; }
      double m = cells.empty() ? 1.0 : (double)cells.size();
      return std::array<double, 3>{sx / m, sy / m, sz / m};
    };
    std::sort(cellsList.begin(), cellsList.end(), [&](const PieceCell& a, const PieceCell& b) {
      auto ca = centroid(a.cells), cb = centroid(b.cells);
      if (ca[2] != cb[2]) return ca[2] < cb[2];
      if (ca[1] != cb[1]) return ca[1] < cb[1];
      if (ca[0] != cb[0]) return ca[0] < cb[0];
      if (a.cells != b.cells) return a.cells < b.cells;
      return a.p.ax < b.p.ax || (a.p.ax == b.p.ax && (a.p.ay < b.p.ay || (a.p.ay == b.p.ay && a.p.az < b.p.az)));
    });
    Json disp = Json::object();
    disp.set("kind", Json::string("lattice"));
    disp.set("size", Json::null());
    disp.set("wrapped", Json::boolean(false));
    disp.set("periodic", Json::boolean(true));
    disp.set("basis", basisJson(h));
    Json dpieces = Json::array();
    for (const auto& pc : cellsList) {
      Json j = Json::object();
      j.set("type", Json::integer(0));
      j.set("label", Json::string(t.id));
      j.set("orientation", Json::integer(0));
      Json an = Json::array(); an.push(Json::integer(pc.p.ax)); an.push(Json::integer(pc.p.ay)); an.push(Json::integer(pc.p.az));
      j.set("anchor", std::move(an));
      Json csj = Json::array();
      for (const auto& c : pc.cells) { Json a = Json::array(); a.push(Json::integer(c.x)); a.push(Json::integer(c.y)); a.push(Json::integer(c.z)); csj.push(std::move(a)); }
      j.set("cells", std::move(csj));
      dpieces.push(std::move(j));
    }
    disp.set("pieces", std::move(dpieces));
    disp.set("cellCount", Json::integer(det));
    disp.set("coveredCount", Json::integer(8 * t.n));
    out.display = std::move(disp);
    out.wrapped = false;
  }
  return out;
}

// Self-check of a box certificate's pieces: shapes match allowed orientations, no overlaps, cover counts.
struct BoxCheck {
  bool ok = true;
  std::string error;
  int covered = 0;
  int counts[8] = {0, 0, 0, 0, 0, 0, 0, 0};
  int cellsCounted = 0;
};
inline BoxCheck checkBoxPieces(const std::vector<Tile>& tiles, int sym, const std::vector<Piece>& pieces,
                               int Lx, int Ly, int Lz, bool periodic) {
  BoxCheck r;
  int D = Lx * Ly * Lz;
  std::vector<uint8_t> seen((size_t)D, 0);
  for (const auto& p : pieces) {
    if (p.type < 0 || p.type >= (int)tiles.size()) { r.ok = false; r.error = "type"; return r; }
    const Tile& t = tiles[p.type];
    if (p.orient < 0 || p.orient >= (int)t.ori[sym].size()) { r.ok = false; r.error = "orient"; return r; }
    r.counts[p.type]++;
    for (const auto& c : t.ori[sym][p.orient]) {
      V3 raw(p.ax + c.x, p.ay + c.y, p.az + c.z);
      V3 q = raw;
      if (periodic) q = V3(modPos(raw.x, Lx), modPos(raw.y, Ly), modPos(raw.z, Lz));
      else if (q.x < 0 || q.x >= Lx || q.y < 0 || q.y >= Ly || q.z < 0 || q.z >= Lz) { r.ok = false; r.error = "out-of-box"; return r; }
      int idx = q.x + Lx * (q.y + Ly * q.z);
      if (seen[(size_t)idx]) { r.ok = false; r.error = "overlap"; return r; }
      seen[(size_t)idx] = 1;
      r.cellsCounted++;
    }
  }
  int uniq = 0;
  for (int k = 0; k < D; k++) if (seen[(size_t)k]) uniq++;
  r.covered = uniq;
  if (uniq != r.cellsCounted) { r.ok = false; r.error = "overlap"; }
  return r;
}

struct LatticeCheck {
  bool ok = true;
  std::string error;
};
inline LatticeCheck checkLattice(const Tile& t, const HNF& h, bool tiling) {
  LatticeCheck r;
  if (h.a < 1 || h.d < 1 || h.f < 1 || h.b < 0 || h.b >= h.d || h.e < 0 || h.e >= h.f || h.c < 0 || h.c >= h.f) { r.ok = false; r.error = "hnf-range"; return r; }
  if (tiling && h.det() != t.n) { r.ok = false; r.error = "det!=n"; return r; }
  if (!latticeInjective(t.norm, h)) { r.ok = false; r.error = "not-injective"; return r; }
  if (tiling) {
    // injective on n cells into n cosets => bijective
  }
  // check period P
  long long p, q, rr;
  if (!periodBoxP(h, p, q, rr)) { r.ok = false; r.error = "period"; return r; }
  if (reduceCode(h, p, 0, 0) != 0 || reduceCode(h, 0, q, 0) != 0 || reduceCode(h, 0, 0, rr) != 0) { r.ok = false; r.error = "period-not-in-L"; return r; }
  return r;
}

// Parse JSON array of [x,y,z] into cells (used for tests / canonicalize).
inline bool parseCubeArray(const Json& arr, std::vector<V3>& out, std::string& err) {
  if (!arr.isArray()) { err = "cubes 必须为数组"; return false; }
  for (size_t k = 0; k < arr.arr.size(); k++) {
    const Json& c = arr.arr[k];
    if (!c.isArray() || c.arr.size() != 3) { err = "每个立方体必须是 [x,y,z]"; return false; }
    long long v[3];
    for (int a = 0; a < 3; a++) {
      if (!c.arr[a].isInteger()) { err = "坐标必须为整数"; return false; }
      v[a] = c.arr[a].toInt();
    }
    out.emplace_back((int)v[0], (int)v[1], (int)v[2]);
  }
  return true;
}
