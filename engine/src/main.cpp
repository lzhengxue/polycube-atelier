// polycube-engine: NDJSON event solver for the 3D polycube research workbench.
#include "json.hpp"
#include "geom.hpp"
#include "engine.hpp"
#include "search.hpp"
#include "infinite.hpp"
#include "finite.hpp"
#include <cstdio>
#include <string>
#include <iostream>

static int handleCanonicalize(Run& run, const Json& params) {
  const Json* cubes = nullptr;
  if (params.isObject()) {
    cubes = params.find("cubes");
    if (!cubes) {
      const Json* tile = params.find("tile");
      if (tile && tile->isObject()) cubes = tile->find("cubes");
    }
  }
  if (!cubes || !cubes->isArray()) {
    run.emitError("INVALID_INPUT", "canonicalize 需要 params.cubes 数组");
    return 1;
  }
  Json tj = Json::object();
  tj.set("cubes", *cubes);
  if (params.isObject()) {
    if (const Json* id = params.find("id"); id && id->isString()) tj.set("id", *id);
    if (const Json* name = params.find("name"); name && name->isString()) tj.set("name", *name);
    if (const Json* tile = params.find("tile"); tile && tile->isObject()) {
      if (const Json* id = tile->find("id"); id && id->isString() && !tj.has("id")) tj.set("id", *id);
      if (const Json* name = tile->find("name"); name && name->isString() && !tj.has("name")) tj.set("name", *name);
    }
  }
  Tile t;
  std::string err;
  if (!makeTile(tj, 0, t, err)) {
    run.emitError("INVALID_INPUT", err);
    return 1;
  }
  Json canonical = tileStatsJson(t);
  Json result = Json::object();
  result.set("valid", Json::boolean(true));
  result.set("canonical", std::move(canonical));
  run.emitResult(result);
  return 0;
}

static std::string readStdinAll() {
  std::string data;
  char buf[65536];
  size_t n;
  while ((n = std::fread(buf, 1, sizeof(buf), stdin)) > 0) data.append(buf, n);
  return data;
}

int main(int argc, char** argv) {
  std::string cmd;
  if (argc >= 2) cmd = argv[1];
  if (cmd == "--version" || cmd == "-v" || cmd == "version") {
    std::printf("polycube-engine 1.0.0\n");
    return 0;
  }
  if (cmd == "--help" || cmd == "-h") {
    std::printf("usage: polycube-engine run < request.json\n       polycube-engine --version\n");
    return 0;
  }
  // Treat missing command as "run" for robustness; unknown commands error out.
  if (!cmd.empty() && cmd != "run") {
    std::fprintf(stderr, "unknown command: %s\n", cmd.c_str());
    return 2;
  }
  std::string input = readStdinAll();
  Json req;
  std::string perr;
  JsonParser parser(input);
  Run run;
  if (!parser.parse(req, perr)) {
    run.emitError("INVALID_INPUT", "JSON 解析失败：" + perr);
    return 1;
  }
  if (!req.isObject()) {
    run.emitError("INVALID_INPUT", "请求必须是 JSON 对象 {kind, params}");
    return 1;
  }
  const Json* kindJ = req.find("kind");
  const Json* paramsJ = req.find("params");
  if (!kindJ || !kindJ->isString()) {
    run.emitError("INVALID_INPUT", "缺少 kind 字段（infinite|finite|canonicalize）");
    return 1;
  }
  const std::string& kind = kindJ->s;
  try {
    if (kind == "canonicalize") {
      if (!paramsJ) {
        run.emitError("INVALID_INPUT", "缺少 params 字段");
        return 1;
      }
      return handleCanonicalize(run, *paramsJ);
    }
    if (kind == "infinite" || kind == "finite") {
      if (!paramsJ) {
        run.emitError("INVALID_INPUT", "缺少 params 字段");
        return 1;
      }
      if (kind == "infinite") return runInfinite(run, *paramsJ);
      return runFinite(run, *paramsJ);
    }
    run.emitError("INVALID_INPUT", "未知 kind：" + kind + "（期望 infinite|finite|canonicalize）");
    return 1;
  } catch (const std::exception& e) {
    run.emitError("INTERNAL_ERROR", std::string("引擎内部错误：") + e.what());
    return 1;
  } catch (...) {
    run.emitError("INTERNAL_ERROR", "引擎内部未知错误");
    return 1;
  }
}
