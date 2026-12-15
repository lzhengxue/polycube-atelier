// Dev helper: probe whether a tile tiles a given periodic box (exact cover with node limit).
#include "../src/json.hpp"
#include "../src/geom.hpp"
#include "../src/engine.hpp"
#include "../src/search.hpp"
#include <cstdio>
#include <string>
int main() {
  std::string input;
  char buf[4096]; size_t n;
  while ((n = fread(buf, 1, sizeof(buf), stdin)) > 0) input.append(buf, n);
  Json req; std::string err; JsonParser p(input);
  if (!p.parse(req, err)) { printf("parse error %s\n", err.c_str()); return 1; }
  Json tj = Json::object(); tj.set("cubes", *req.find("cubes"));
  Tile tile; if (!makeTile(tj, 0, tile, err)) { printf("tile error %s\n", err.c_str()); return 1; }
  int sym = 2; if (req.find("symmetry")) parseSym(req.find("symmetry")->s, sym);
  auto bj = req.find("box"); int X = bj->arr[0].toInt(), Y = bj->arr[1].toInt(), Z = bj->arr[2].toInt();
  double t = req.find("timeMs") ? req.find("timeMs")->toDouble() : 8000.0;
  int64_t dl = Run::wallMs() + (int64_t)t;
  PlacementSet ps = buildPlacements({tile}, sym, X, Y, Z, true, dl);
  std::vector<uint8_t> sg = semigroupAll({tile}, X*Y*Z, 1);
  PeriodicSolver solver; solver.init(ps, {tile}, {0}, sg, 1, false, dl, 0);
  bool ok = solver.run();
  printf("box %dx%dx%d D=%d placements=%zu found=%d nodes=%llu backtracks=%llu pruned=%llu aborted=%d reason=%d time=%lldms\n", X, Y, Z, X*Y*Z, ps.P(), ok?1:0, (unsigned long long)solver.nodes, (unsigned long long)solver.backtracks, (unsigned long long)solver.pruned, solver.aborted?1:0, solver.abortReason, (long long)(Run::wallMs()-(dl-(int64_t)t)));
  if (ok) {
    std::vector<Piece> pieces;
    for (uint32_t pi : solver.sol) { const Placement& pl = ps.pl[pi]; pieces.emplace_back((int)pl.type, (int)pl.orient, pl.ax, pl.ay, pl.az); }
    BoxBuild bb = buildBox({tile}, sym, pieces, X, Y, Z, true, symName(sym));
    printf("cert ok=%d tiling=%d covered=%d pieces=%zu\n", bb.ok?1:0, bb.tiling?1:0, bb.coveredCells, pieces.size());
  }
  return 0;
}
