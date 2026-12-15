#!/usr/bin/env node
// 独立证书验证器 · 三维多连骨牌研究台（docs/SPEC.md §2–§7, §12）
//
// 独立性声明：本文件按 docs/SPEC.md 的数学定义从零实现，不读取、不复用 engine/src 的
// 任何内部逻辑。只使用 Node 内置模块。验证器不信任引擎给出的 orientation/anchor：
// 每个 piece 的 cells 都被独立核对“是某允许朝向 + 整数平移”；HNF 约化采用正确的
// 顺序约化（先用 row1 化 x、再用 row2 化 y、最后 row3 化 z），而非对坐标朴素取模。
//
// 用法：
//   node scripts/verify_certificates.mjs --run                 # 运行内置场景（调用引擎）
//   node scripts/verify_certificates.mjs --run --quick         # 跳过重型场景
//   node scripts/verify_certificates.mjs --run --suite infinite,finite
//   node scripts/verify_certificates.mjs --result-file F --request-file R
//   node scripts/verify_certificates.mjs --self-test
// 任何 FAIL 非零退出；WARN 不影响退出码。

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const DEFAULT_ENGINE = path.join(ROOT, 'engine', 'bin', 'polycube-engine');
const PRESETS_PATH = path.join(ROOT, 'shared', 'presets.json');
const REFERENCE_PATH = path.join(ROOT, 'scripts', 'fixtures', 'reference_cases.json');

const PCT_TOL = 0.011;         // 百分比舍入容差（模板用例：91.6667 / 83.3 等）
const WRAP_LIMIT = 1600;       // §5.4
const SOFT_TIMEOUT_SLACK = 6000; // 软超时收尾宽限（实际应 ≤600ms，留余量）

// ============================================================================
// 1. 数学基础：有符号置换矩阵（48 变换）、规范化、朝向、规范化签名
// ============================================================================

function buildTransforms() {
  const perms = [
    [0, 1, 2], [0, 2, 1], [1, 0, 2],
    [1, 2, 0], [2, 0, 1], [2, 1, 0],
  ];
  const rotations = [];
  const full = [];
  for (const perm of perms) {
    const inv = (perm[0] > perm[1] ? 1 : 0) + (perm[0] > perm[2] ? 1 : 0) + (perm[1] > perm[2] ? 1 : 0);
    for (const s0 of [1, -1]) for (const s1 of [1, -1]) for (const s2 of [1, -1]) {
      const det = (inv % 2 ? -1 : 1) * s0 * s1 * s2;
      const t = { perm, signs: [s0, s1, s2] };
      full.push(t);
      if (det === 1) rotations.push(t);
    }
  }
  if (rotations.length !== 24 || full.length !== 48) throw new Error('transform table broken');
  return { rotations, full };
}
const TRANSFORMS = buildTransforms();

function cmpCell(a, b) {
  return (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);
}
function sortCells(cells) {
  return cells.slice().sort(cmpCell);
}
function normalizeCells(cells) {
  const mn = [Infinity, Infinity, Infinity];
  for (const c of cells) for (let i = 0; i < 3; i++) if (c[i] < mn[i]) mn[i] = c[i];
  return sortCells(cells.map(c => [c[0] - mn[0], c[1] - mn[1], c[2] - mn[2]]));
}
function cellsKey(cells) {
  return cells.map(c => `${c[0]},${c[1]},${c[2]}`).join(';');
}
function idString(cells) {
  return cellsKey(sortCells(cells));
}
function applyTransform(cells, t) {
  const { perm, signs } = t;
  return normalizeCells(cells.map(c => [
    signs[0] * c[perm[0]], signs[1] * c[perm[1]], signs[2] * c[perm[2]],
  ]));
}

const oriCache = new Map();
function orientations(cells, symmetry) {
  const norm = normalizeCells(cells);
  const key = `${symmetry}|${cellsKey(norm)}`;
  const hit = oriCache.get(key);
  if (hit) return hit;
  let res;
  if (symmetry === 'translations') {
    res = [norm];
  } else {
    const table = TRANSFORMS[symmetry];
    if (!table) throw new Error(`unknown symmetry ${symmetry}`);
    const map = new Map();
    for (const t of table) {
      const o = applyTransform(norm, t);
      map.set(cellsKey(o), o);
    }
    res = [...map.values()].sort((a, b) => {
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        const d = cmpCell(a[i], b[i]);
        if (d) return d;
      }
      return a.length - b.length;
    });
  }
  oriCache.set(key, res);
  return res;
}

function computeAdjacencies(cells) {
  const set = new Set(cells.map(c => c.join(',')));
  let adj = 0;
  for (const [x, y, z] of cells) {
    if (set.has(`${x + 1},${y},${z}`)) adj++;
    if (set.has(`${x},${y + 1},${z}`)) adj++;
    if (set.has(`${x},${y},${z + 1}`)) adj++;
  }
  return adj;
}
function isFaceConnected(cells) {
  const set = new Set(cells.map(c => c.join(',')));
  if (!set.size) return false;
  const start = cells[0];
  const seen = new Set([start.join(',')]);
  const stack = [start];
  while (stack.length) {
    const [x, y, z] = stack.pop();
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const k = `${x + dx},${y + dy},${z + dz}`;
      if (set.has(k) && !seen.has(k)) {
        seen.add(k);
        stack.push([x + dx, y + dy, z + dz]);
      }
    }
  }
  return seen.size === set.size;
}

function canonicalStats(cubes, id = 'A', name = id) {
  if (!Array.isArray(cubes)) throw new Error('cubes 必须是数组');
  const parsed = [];
  for (const c of cubes) {
    if (!Array.isArray(c) || c.length !== 3) throw new Error('cube 必须是三元组');
    if (!c.every(v => Number.isInteger(v))) throw new Error('cube 坐标必须是整数');
    parsed.push([c[0], c[1], c[2]]);
  }
  if (parsed.length < 1 || parsed.length > 64) throw new Error('volume 必须在 1..64');
  if (new Set(parsed.map(c => c.join(','))).size !== parsed.length) throw new Error('重复立方体');
  if (!isFaceConnected(parsed)) throw new Error('非面连通');
  const norm = normalizeCells(parsed);
  const bbox = [0, 1, 2].map(i => Math.max(...norm.map(c => c[i])) + 1);
  if (Math.max(...bbox) > 24) throw new Error('包围盒单边 > 24');
  const rot = orientations(norm, 'rotations');
  const full = orientations(norm, 'full');
  const oneSidedId = idString(rot[0]);
  const freeId = idString(full[0]);
  const n = norm.length;
  const adj = computeAdjacencies(norm);
  return {
    id, name, valid: true, volume: n, bbox,
    normalized: norm, freeId, oneSidedId, chiral: oneSidedId !== freeId,
    adjacencies: adj, surfaceFaces: 6 * n - 2 * adj,
    orientationCounts: { translations: 1, rotations: rot.length, full: full.length },
  };
}

// ============================================================================
// 2. HNF：计数、合法基、正确顺序约化、轴周期 P=(p,q,r)
// ============================================================================

function hnfCount(D) {
  let total = 0;
  for (let a = 1; a <= D; a++) {
    if (D % a) continue;
    const rem = D / a;
    for (let d = 1; d <= rem; d++) {
      if (rem % d) continue;
      const f = rem / d;
      total += d * f * f;
    }
  }
  return total;
}

function validHNF(B) {
  if (!Array.isArray(B) || B.length !== 3) return false;
  for (const row of B) if (!Array.isArray(row) || row.length !== 3 || !row.every(Number.isInteger)) return false;
  const [[a, b, c], [r20, d, e], [r30, r31, f]] = B;
  if (r20 !== 0 || r30 !== 0 || r31 !== 0) return false;
  if (!(a >= 1 && d >= 1 && f >= 1)) return false;
  if (!(b >= 0 && b < d)) return false;
  if (!(c >= 0 && c < f)) return false;
  if (!(e >= 0 && e < f)) return false;
  return true;
}
function basisDet(B) {
  return B[0][0] * B[1][1] * B[2][2];
}
function gcdInt(a, b) {
  a = Math.abs(a); b = Math.abs(b);
  while (b) { const t = a % b; a = b; b = t; }
  return a;
}
function modInt(x, m) {
  const r = x % m;
  return r < 0 ? r + m : r;
}
function reduceHNF(p, B) {
  const [[a, b, c], [, d, e], [, , f]] = B;
  let x = p[0], y = p[1], z = p[2];
  const k1 = Math.floor(x / a);
  x -= k1 * a; y -= k1 * b; z -= k1 * c;
  const k2 = Math.floor(y / d);
  y -= k2 * d; z -= k2 * e;
  const k3 = Math.floor(z / f);
  z -= k3 * f;
  return [x, y, z];
}
function reduceNaiveWrong(p, B) {
  const [[a], [, d], [, , f]] = B;
  return [modInt(p[0], a), modInt(p[1], d), modInt(p[2], f)];
}
function latticeInjective(cells, B) {
  const seen = new Set();
  for (const p of cells) {
    const r = reduceHNF(p, B);
    const k = r.join(',');
    if (seen.has(k)) return false;
    seen.add(k);
  }
  return true;
}
function axisPeriods(B) {
  const [[a, b, c], [, d, e], [, , f]] = B;
  const r = f;
  const q = (d * f) / gcdInt(e, f);
  const g = gcdInt(c * d - b * e, d * f);
  const A0 = (d * f) / g;
  const alpha = A0 * (d / gcdInt(d, A0 * b));
  const p = a * alpha;
  return [p, q, r];
}
function isInLattice(p, B) {
  return reduceHNF(p, B).every(v => v === 0);
}

// ============================================================================
// 3. 校验辅助
// ============================================================================

class Checker {
  constructor(id) {
    this.id = id;
    this.failures = [];
    this.warnings = [];
  }
  fail(code, msg) { this.failures.push({ code, msg }); return false; }
  warn(code, msg) { this.warnings.push({ code, msg }); }
  check(cond, code, msg) { if (!cond) return this.fail(code, msg); return true; }
  eq(actual, expected, code, label) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return this.fail(code, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
    return true;
  }
  near(actual, expected, tol, code, label) {
    if (typeof actual !== 'number' || !Number.isFinite(actual) || Math.abs(actual - expected) > tol) {
      return this.fail(code, `${label}: expected ${expected} (±${tol}), got ${JSON.stringify(actual)}`);
    }
    return true;
  }
  isInt(v, code, label, min = -Infinity, max = Infinity) {
    if (!Number.isInteger(v) || v < min || v > max) {
      return this.fail(code, `${label}: expected integer in [${min},${max}], got ${JSON.stringify(v)}`);
    }
    return true;
  }
  isStr(v, code, label) {
    if (typeof v !== 'string') return this.fail(code, `${label}: expected string, got ${JSON.stringify(v)}`);
    return true;
  }
  isBool(v, code, label) {
    if (typeof v !== 'boolean') return this.fail(code, `${label}: expected boolean, got ${JSON.stringify(v)}`);
    return true;
  }
  finish() {
    return {
      id: this.id,
      status: this.failures.length ? 'FAIL' : (this.warnings.length ? 'WARN' : 'PASS'),
      failures: this.failures,
      warnings: this.warnings,
    };
  }
}

function parseCells(cells) {
  if (!Array.isArray(cells) || cells.length === 0) return null;
  const out = [];
  for (const c of cells) {
    if (!Array.isArray(c) || c.length !== 3 || !c.every(Number.isInteger)) return null;
    out.push([c[0], c[1], c[2]]);
  }
  return out;
}
function parseVec(v) {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isInteger)) return null;
  return [v[0], v[1], v[2]];
}
function isSortedStd(cells) {
  for (let i = 1; i < cells.length; i++) if (cmpCell(cells[i - 1], cells[i]) >= 0) return false;
  return true;
}
function foldCells(cells, period) {
  return cells.map(c => [modInt(c[0], period[0]), modInt(c[1], period[1]), modInt(c[2], period[2])]);
}
function sortedFoldedKey(cells, period) {
  return idString(period ? foldCells(cells, period) : cells);
}

// 独立核对 piece 形状：cells 必须是某允许朝向 + 整数平移（foldPeriod 非空时按周期折叠）。
function analyzePiece(piece, tile, symmetry, foldPeriod, ck, label, opts = {}) {
  const oris = orientations(tile.cells, symmetry);
  const cells = parseCells(piece && piece.cells);
  if (!cells) { ck.fail('PIECE_CELLS', `${label}: cells 不是非空整数三元组数组`); return null; }
  const ckey = sortedFoldedKey(cells, foldPeriod);
  if (opts.requireSorted && !isSortedStd(cells)) {
    ck.fail('PIECE_SORT', `${label}: cells 未按升序排列`);
  }
  if (opts.withinBox) {
    const [X, Y, Z] = opts.withinBox;
    for (const c of cells) {
      if (!(c[0] >= 0 && c[0] < X && c[1] >= 0 && c[1] < Y && c[2] >= 0 && c[2] < Z)) {
        ck.fail('PIECE_BOUNDS', `${label}: cell ${JSON.stringify(c)} 越出盒 [${X},${Y},${Z})`);
        break;
      }
    }
  }
  if (new Set(cells.map(c => c.join(','))).size !== cells.length) {
    ck.fail('PIECE_DUP_CELL', `${label}: cells 内有重复格`);
  }
  if (cells.length !== tile.volume) {
    ck.fail('PIECE_SIZE', `${label}: cells 数量 ${cells.length} ≠ 骨牌体积 ${tile.volume}`);
  }
  // 独立 witness 搜索（不依赖 orientation/anchor 字段）
  function shapeKeyOf(ori, anchor, period) {
    const out = period
      ? ori.map(c => [modInt(c[0] + anchor[0], period[0]), modInt(c[1] + anchor[1], period[1]), modInt(c[2] + anchor[2], period[2])])
      : ori.map(c => [c[0] + anchor[0], c[1] + anchor[1], c[2] + anchor[2]]);
    return idString(out);
  }
  let witness = null;
  if (!foldPeriod) {
    // 平移保持字典序：anchor 由 cells[0]-ori[0] 唯一确定
    for (let oi = 0; oi < oris.length; oi++) {
      const ori = oris[oi];
      const anchor = [cells[0][0] - ori[0][0], cells[0][1] - ori[0][1], cells[0][2] - ori[0][2]];
      if (shapeKeyOf(ori, anchor, null) === ckey) { witness = { oi, anchor }; break; }
    }
  } else {
    const P = foldPeriod;
    outer: for (let oi = 0; oi < oris.length; oi++) {
      const ori = oris[oi];
      const tried = new Set();
      for (let k = 0; k < ori.length; k++) {
        const anchor = [
          modInt(cells[0][0] - ori[k][0], P[0]),
          modInt(cells[0][1] - ori[k][1], P[1]),
          modInt(cells[0][2] - ori[k][2], P[2]),
        ];
        const ak = anchor.join(',');
        if (tried.has(ak)) continue;
        tried.add(ak);
        if (shapeKeyOf(ori, anchor, P) === ckey) { witness = { oi, anchor }; break outer; }
      }
    }
  }
  if (!witness) {
    ck.fail('PIECE_SHAPE', `${label}: cells 不是该骨牌任一允许朝向 + 整数平移${foldPeriod ? '（按周期折叠）' : ''}`);
    return null;
  }
  // 元数据（orientation/anchor 为辅助信息）：必须能复现同一 cells
  const declaredOri = piece.orientation;
  const declaredAnchor = parseVec(piece.anchor);
  let metaOk = false;
  let metaMsg = null;
  if (!Number.isInteger(declaredOri) || declaredOri < 0 || declaredOri >= oris.length) {
    metaMsg = `orientation=${JSON.stringify(declaredOri)} 不在允许范围 [0,${oris.length})`;
  } else if (!declaredAnchor) {
    metaMsg = `anchor=${JSON.stringify(piece.anchor)} 不是整数三元组`;
  } else if (shapeKeyOf(oris[declaredOri], declaredAnchor, foldPeriod) !== ckey) {
    metaMsg = `已声明 orientation=${declaredOri} anchor=${JSON.stringify(declaredAnchor)} 不能复现 cells（独立 witness: orientation=${witness.oi}, anchor=${JSON.stringify(witness.anchor)}）`;
  } else {
    metaOk = true;
  }
  if (!metaOk) {
    ck.fail('PIECE_METADATA', `${label}: ${metaMsg}`);
  }
  return {
    cells, cellsKey: ckey, ori: declaredOri, anchor: declaredAnchor,
    witness, shapeOk: true, metaOk,
  };
}

// ---- 显示/证书公共结构 ------------------------------------------------------

function validateTileStats(engineTile, reqTile, ck, label, refExpected) {
  // reqTile: {id, name, cubes}；若为 --result-file 无请求，则只核对内部自洽
  ck.isStr(engineTile?.id, 'TILE_ID', `${label}.id`);
  ck.isInt(engineTile?.volume, 'TILE_VOL', `${label}.volume`, 1, 64);
  ck.isBool(engineTile?.valid, 'TILE_VALID', `${label}.valid`);
  ck.check(engineTile?.valid === true, 'TILE_INVALID', `${label}.valid 不为 true`);
  if (!reqTile) {
    // 仅内部一致性：从 normalized 重算
    const cells = parseCells(engineTile?.normalized);
    if (!cells) { ck.fail('TILE_NORM', `${label}.normalized 非法`); return null; }
    try {
      const st = canonicalStats(cells, engineTile.id, engineTile.name ?? engineTile.id);
      compareStats(engineTile, st, ck, label, false);
      return st;
    } catch (e) {
      ck.fail('TILE_NORM', `${label}.normalized 不是合法骨牌: ${e.message}`);
      return null;
    }
  }
  let expected;
  try {
    expected = canonicalStats(reqTile.cubes, reqTile.id ?? 'A', reqTile.name ?? reqTile.id ?? 'A');
  } catch (e) {
    ck.fail('REQ_TILE', `请求骨牌非法（测试数据问题）: ${e.message}`);
    return null;
  }
  if (refExpected) {
    const diff = compareStatsObjects(expected, refExpected);
    if (diff.length) ck.fail('REF_CANON_JS', `${label}: JS 独立规范化与 Python fixture 不一致: ${diff.join('; ')}`);
  }
  compareStats(engineTile, expected, ck, label, true);
  if (reqTile.id !== undefined) ck.eq(engineTile.id, reqTile.id, 'TILE_ID_ECHO', `${label}.id`);
  if (reqTile.name !== undefined) ck.eq(engineTile.name, reqTile.name, 'TILE_NAME_ECHO', `${label}.name`);
  return expected;
}

function compareStatsObjectKeys() {
  return ['volume', 'bbox', 'normalized', 'freeId', 'oneSidedId', 'chiral', 'adjacencies', 'surfaceFaces', 'orientationCounts'];
}
function compareStats(actual, expected, ck, label, strictAll) {
  for (const k of compareStatsObjectKeys()) {
    const a = k === 'normalized' ? (actual?.[k] ?? null) : actual?.[k];
    const e = expected[k];
    // normalized 可能是数组数组/对象；统一 JSON 比较前保持结构
    if (JSON.stringify(a) !== JSON.stringify(e)) {
      ck.fail('TILE_STATS', `${label}.${k}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
    }
  }
  if (strictAll) ck.check(actual?.valid === true, 'TILE_STATS', `${label}.valid 不为 true`);
}
function compareStatsObjects(a, b) {
  const diff = [];
  for (const k of compareStatsObjectKeys()) {
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) diff.push(k);
  }
  return diff;
}

function validateDisplay(display, ctx, ck, label) {
  // ctx: { tiles, symmetry, periodic, expectSize?, expectCellCount?, expectCoveredCount?, expectCounts?,
  //        kind: 'box'|'lattice', needKind? }
  if (!display || typeof display !== 'object') { ck.fail('DISPLAY_MISSING', `${label}: display 缺失`); return null; }
  const { tiles, symmetry } = ctx;
  const kind = display.kind;
  if (kind === 'box') {
    const size = parseVec(display.size);
    if (!size || size.some(v => v < 1)) { ck.fail('DISPLAY_SIZE', `${label}: size 非法 ${JSON.stringify(display.size)}`); return null; }
    ck.eq(display.wrapped, true, 'DISPLAY_WRAPPED', `${label}.wrapped (box 应为 true)`);
    ck.isBool(display.periodic, 'DISPLAY_PERIODIC', `${label}.periodic`);
    if (ctx.periodic !== undefined) ck.eq(display.periodic, ctx.periodic, 'DISPLAY_PERIODIC', `${label}.periodic`);
    ck.check(display.basis === null || display.basis === undefined, 'DISPLAY_BASIS', `${label}.basis 对 box 应为 null`);
    if (ctx.periodic === true) {
      // 周期盒显示也可能有 wrapped=false? SPEC：wrapped=true 时 cells 在盒内；周期解按周期盒取模折叠。
      ck.eq(display.wrapped, true, 'DISPLAY_WRAPPED', `${label}.wrapped`);
    }
    const product = size[0] * size[1] * size[2];
    if (ctx.expectSize) ck.eq(size, ctx.expectSize, 'DISPLAY_SIZE_EXPECT', `${label}.size`);
    if (ctx.expectCellCount !== undefined) ck.eq(display.cellCount, ctx.expectCellCount, 'DISPLAY_CELLCOUNT_EXPECT', `${label}.cellCount`);
    ck.eq(display.cellCount, product, 'DISPLAY_CELLCOUNT', `${label}.cellCount`);
    const pieces = display.pieces;
    if (!Array.isArray(pieces)) { ck.fail('DISPLAY_PIECES', `${label}.pieces 不是数组`); return null; }
    const foldPeriod = display.periodic ? size : null;
    const counts = new Array(tiles.length).fill(0);
    const seen = new Map();
    let sum = 0;
    let bad = 0;
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      const typeIdx = p?.type;
      if (!Number.isInteger(typeIdx) || typeIdx < 0 || typeIdx >= tiles.length) {
        ck.fail('DISPLAY_TYPE', `${label}.pieces[${i}].type 非法 ${JSON.stringify(typeIdx)}`); bad++; continue;
      }
      counts[typeIdx]++;
      if (ctx.tiles?.[typeIdx]?.id !== undefined) ck.eq(p.label, tiles[typeIdx].id, 'DISPLAY_LABEL', `${label}.pieces[${i}].label`);
      const an = analyzePiece(p, tiles[typeIdx], symmetry, foldPeriod, ck, `${label}.pieces[${i}]`, { requireSorted: true });
      if (!an) { bad++; continue; }
      sum += an.cells.length;
      for (const c of an.cells) {
        const k = c.join(',');
        if (seen.has(k)) {
          ck.fail('DISPLAY_OVERLAP', `${label}: 格 ${k} 被 pieces[${seen.get(k)}] 与 pieces[${i}] 重复覆盖`);
        } else {
          seen.set(k, i);
        }
      }
    }
    ck.check(bad === 0, 'DISPLAY_BAD_PIECES', `${label}: ${bad} 个 piece 结构非法`);
    ck.eq(display.coveredCount, seen.size, 'DISPLAY_COVERED', `${label}.coveredCount 与去重覆盖格数`);
    ck.eq(sum, seen.size, 'DISPLAY_NO_OVERLAP', `${label}: 各 piece 格数之和与覆盖格数不等（存在重叠）`);
    if (ctx.expectCoveredCount !== undefined) ck.eq(display.coveredCount, ctx.expectCoveredCount, 'DISPLAY_COVERED_EXPECT', `${label}.coveredCount`);
    if (ctx.expectCounts) ck.eq(counts, ctx.expectCounts, 'DISPLAY_COUNTS', `${label}: 各类型件数`);
    return {
      size, cellCount: product, coveredCount: seen.size, counts,
      pieces: pieces.map((p, i) => ({ index: i, type: p.type, key: sortedFoldedKey(parseCells(p.cells) || [], foldPeriod), cells: parseCells(p.cells) })),
      cellsMap: seen,
    };
  }
  if (kind === 'lattice') {
    ck.eq(display.wrapped, false, 'DISPLAY_WRAPPED', `${label}.wrapped (lattice 应为 false)`);
    ck.eq(display.periodic, true, 'DISPLAY_PERIODIC', `${label}.periodic (lattice 应为 true)`);
    ck.check(display.size === null || display.size === undefined, 'DISPLAY_SIZE', `${label}.size 对 lattice 应为 null`);
    const B = display.basis;
    if (!validHNF(B)) { ck.fail('DISPLAY_BASIS', `${label}.basis 不是合法 HNF: ${JSON.stringify(B)}`); return null; }
    if (ctx.basis) ck.eq(B, ctx.basis, 'DISPLAY_BASIS_EXPECT', `${label}.basis 应与证书 basis 一致`);
    const det = basisDet(B);
    ck.eq(display.cellCount, det, 'DISPLAY_CELLCOUNT', `${label}.cellCount (lattice=det)`);
    if (ctx.expectCellCount !== undefined) ck.eq(display.cellCount, ctx.expectCellCount, 'DISPLAY_CELLCOUNT_EXPECT', `${label}.cellCount`);
    const n = tiles.reduce((s, t) => s + t.volume, 0);
    ck.eq(display.pieces?.length, 8, 'DISPLAY_LATTICE_PIECES', `${label}: lattice 回退显示应有 8 块`);
    ck.eq(display.coveredCount, 8 * n, 'DISPLAY_LATTICE_COVERED', `${label}.coveredCount 应为 8n=${8 * n}`);
    if (ctx.expectCoveredCount !== undefined) ck.eq(display.coveredCount, ctx.expectCoveredCount, 'DISPLAY_COVERED_EXPECT', `${label}.coveredCount`);
    // 独立构造 8 个中心 u*b1+v*b2+w*b3
    const centers = [];
    for (const u of [0, 1]) for (const v of [0, 1]) for (const w of [0, 1]) {
      centers.push([
        u * B[0][0] + v * B[1][0] + w * B[2][0],
        u * B[0][1] + v * B[1][1] + w * B[2][1],
        u * B[0][2] + v * B[1][2] + w * B[2][2],
      ]);
    }
    const expectedSet = new Map();
    for (const c of centers) {
      const cells = tiles[0].cells.map(q => [q[0] + c[0], q[1] + c[1], q[2] + c[2]]);
      expectedSet.set(cellsKey(sortCells(cells)), { center: c, cells });
    }
    const seen = new Map();
    let bad = 0;
    const pieces = display.pieces || [];
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (p?.type !== 0) { ck.fail('DISPLAY_LATTICE_TYPE', `${label}.pieces[${i}].type 应为 0`); bad++; continue; }
      if (tiles[0].id !== undefined) ck.eq(p.label, tiles[0].id, 'DISPLAY_LABEL', `${label}.pieces[${i}].label`);
      const an = analyzePiece(p, tiles[0], symmetry, null, ck, `${label}.pieces[${i}]`, { requireSorted: true });
      if (!an) { bad++; continue; }
      const k = an.cellsKey;
      if (!expectedSet.has(k)) {
        ck.fail('DISPLAY_LATTICE_CELLS', `${label}.pieces[${i}]: 不是 A + 中心(u·b1+v·b2+w·b3, u,v,w∈{0,1}) 的完整骨牌`);
      } else if (seen.has(k)) {
        ck.fail('DISPLAY_LATTICE_DUP', `${label}.pieces[${i}]: 与 pieces[${seen.get(k)}] 中心重复`);
      } else {
        seen.set(k, i);
      }
    }
    if (seen.size !== 8 && bad === 0) ck.fail('DISPLAY_LATTICE_COUNT', `${label}: 8 个中心覆盖 ${seen.size} 个不同骨牌`);
    return { kind: 'lattice', basis: B, det, cellCount: det, coveredCount: 8 * n, centers };
  }
  ck.fail('DISPLAY_KIND', `${label}.kind 非法: ${JSON.stringify(kind)}`);
  return null;
}

// ============================================================================
// 4. 证书验证（四种 kind）
// ============================================================================

function validateCertificate(cert, tiles, symmetry, ck, label, opts = {}) {
  if (!cert || typeof cert !== 'object') { ck.fail('CERT_MISSING', `${label}: certificate 缺失`); return null; }
  const kind = cert.kind;
  ck.isStr(kind, 'CERT_KIND', `${label}.kind`);
  if (cert.symmetry !== undefined) ck.eq(cert.symmetry, symmetry, 'CERT_SYMMETRY', `${label}.symmetry`);
  else ck.fail('CERT_SYMMETRY', `${label}.symmetry 缺失`);
  const pieces = Array.isArray(cert.pieces) ? cert.pieces : null;
  if (!pieces) { ck.fail('CERT_PIECES', `${label}.pieces 不是数组`); return null; }

  if (kind === 'lattice-tiling' || kind === 'lattice-packing') {
    if (tiles.length !== 1) ck.fail('CERT_LATTICE_TILES', `${label}: 格点证书要求单骨牌，实际 ${tiles.length}`);
    if (symmetry !== 'translations') ck.fail('CERT_LATTICE_SYM', `${label}: 格点证书要求 symmetry=translations，实际 ${symmetry}`);
    const B = cert.basis;
    if (!validHNF(B)) { ck.fail('CERT_BASIS', `${label}.basis 不是合法 HNF: ${JSON.stringify(B)}`); return null; }
    const det = basisDet(B);
    ck.eq(cert.det, det, 'CERT_DET', `${label}.det 与 a*d*f`);
    ck.eq(cert.periodic, true, 'CERT_PERIODIC', `${label}.periodic`);
    if (cert.box !== null && cert.box !== undefined) ck.fail('CERT_BOX', `${label}.box 对格点证书应为 null`);
    if (cert.period !== null && cert.period !== undefined) {
      const P = axisPeriods(B);
      ck.eq(cert.period, P, 'CERT_PERIOD', `${label}.period 若给出应为轴周期 P`);
    }
    const n = tiles[0].volume;
    if (kind === 'lattice-tiling') {
      ck.eq(det, n, 'CERT_TILING_DET', `${label}: lattice-tiling 要求 det=n`);
      ck.eq(cert.tiling, true, 'CERT_TILING_FLAG', `${label}.tiling`);
    } else {
      ck.check(det >= n, 'CERT_PACK_DET', `${label}: lattice-packing 要求 det≥n (det=${det}, n=${n})`);
      ck.eq(cert.tiling, det === n, 'CERT_TILING_FLAG', `${label}.tiling 应为 (det===n)`);
    }
    if (pieces.length !== 1) {
      ck.fail('CERT_LATTICE_PIECES', `${label}: 格点证书应只含一块（实际 ${pieces.length}）`);
    }
    if (pieces.length < 1) return null;
    const piece = pieces[0];
    ck.eq(piece.type, 0, 'CERT_PIECE_TYPE', `${label}.pieces[0].type`);
    const an = analyzePiece(piece, tiles[0], symmetry, null, ck, `${label}.pieces[0]`, {});
    if (!an) return null;
    if (!latticeInjective(an.cells, B)) {
      ck.fail('CERT_LATTICE_INJECTIVE', `${label}: 骨牌格在 Z³/L 中的像不单射（根据顺序约化）`);
    }
    const P = axisPeriods(B);
    return {
      kind, basis: B, det, pqr: P, n, pieces: [piece], cells: an.cells,
      coveredCells: n, cellCount: det, counts: [1],
      uncoveredInjective: latticeInjective(an.cells, B),
    };
  }

  if (kind === 'finite-box') {
    const box = parseVec(cert.box);
    if (!box || box.some(v => v < 1)) { ck.fail('CERT_BOX', `${label}.box 非法 ${JSON.stringify(cert.box)}`); return null; }
    if (symmetry !== undefined && cert.symmetry !== undefined) ck.eq(cert.symmetry, symmetry, 'CERT_SYMMETRY', `${label}.symmetry`);
    ck.eq(cert.periodic, false, 'CERT_PERIODIC', `${label}.periodic (finite 应为 false)`);
    if (cert.basis !== null && cert.basis !== undefined) ck.fail('CERT_BASIS', `${label}.basis 对 finite 应为 null`);
    if (cert.period !== null && cert.period !== undefined) ck.fail('CERT_PERIOD', `${label}.period 对 finite 应为 null`);
    if (cert.det !== null && cert.det !== undefined) ck.fail('CERT_DET', `${label}.det 对 finite 应为 null`);
    const boxCells = box[0] * box[1] * box[2];
    const product = boxCells;
    const counts = new Array(tiles.length).fill(0);
    const seen = new Map();
    let sum = 0;
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (!Number.isInteger(p?.type) || p.type < 0 || p.type >= tiles.length) { ck.fail('CERT_TYPE', `${label}.pieces[${i}].type 非法`); continue; }
      counts[p.type]++;
      const an = analyzePiece(p, tiles[p.type], symmetry, null, ck, `${label}.pieces[${i}]`, { withinBox: box });
      if (!an) continue;
      sum += an.cells.length;
      for (const c of an.cells) {
        const k = c.join(',');
        if (seen.has(k)) ck.fail('CERT_OVERLAP', `${label}: 格 ${k} 被 pieces[${seen.get(k)}] 与 pieces[${i}] 重复覆盖`);
        else seen.set(k, i);
      }
    }
    const union = seen.size;
    if (cert.cellsCount !== undefined) ck.check(Number.isInteger(cert.cellsCount) && cert.cellsCount >= 0, 'CERT_CELLSCOUNT', `${label}.cellsCount 应为非负整数`);
    ck.eq(cert.coveredCells, union, 'CERT_COVERED', `${label}.coveredCells 与去重覆盖格数`);
    ck.eq(cert.cellCount, boxCells, 'CERT_CELLCOUNT', `${label}.cellCount 与盒体积`);
    ck.eq(cert.tiling, union === boxCells, 'CERT_TILING_FLAG', `${label}.tiling 应为 (coveredCells===cellCount)`);
    ck.eq(sum, union, 'CERT_NO_OVERLAP', `${label}: 各 piece 格数之和与覆盖格数不等（存在重叠）`);
    return {
      kind, box, boxCells, coveredCells: union, cellCount: boxCells, counts,
      pieces: pieces.map((p, i) => ({
        index: i, type: p.type, cells: parseCells(p.cells),
        key: idString(parseCells(p.cells) || []),
      })),
    };
  }

  if (kind === 'box-periodic') {
    const period = parseVec(cert.period);
    if (!period || period.some(v => v < 1)) { ck.fail('CERT_PERIOD', `${label}.period 非法 ${JSON.stringify(cert.period)}`); return null; }
    ck.eq(cert.periodic, true, 'CERT_PERIODIC', `${label}.periodic`);
    if (cert.box !== null && cert.box !== undefined) ck.fail('CERT_BOX', `${label}.box 对 box-periodic 应为 null`);
    if (cert.basis !== null && cert.basis !== undefined) ck.fail('CERT_BASIS', `${label}.basis 对 box-periodic 应为 null`);
    if (cert.det !== null && cert.det !== undefined) ck.fail('CERT_DET', `${label}.det 对 box-periodic 应为 null`);
    const periodCells = period[0] * period[1] * period[2];
    const counts = new Array(tiles.length).fill(0);
    const seen = new Map();
    let sum = 0;
    const foldedPieces = [];
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (!Number.isInteger(p?.type) || p.type < 0 || p.type >= tiles.length) { ck.fail('CERT_TYPE', `${label}.pieces[${i}].type 非法`); continue; }
      counts[p.type]++;
      // 证书 pieces 为未折叠放置：cells = 朝向 + 整数平移
      const an = analyzePiece(p, tiles[p.type], symmetry, null, ck, `${label}.pieces[${i}]`, {});
      if (!an) continue;
      const folded = foldCells(an.cells, period);
      const fkey = idString(folded);
      foldedPieces.push({ index: i, type: p.type, cells: folded, key: fkey });
      sum += folded.length;
      for (const c of folded) {
        const k = c.join(',');
        if (seen.has(k)) ck.fail('CERT_OVERLAP', `${label}: 折叠后格 ${k} 被 pieces[${seen.get(k)}] 与 pieces[${i}] 重复覆盖`);
        else seen.set(k, i);
      }
    }
    const union = seen.size;
    ck.eq(cert.coveredCells, union, 'CERT_COVERED', `${label}.coveredCells 与模周期去重覆盖格数`);
    ck.eq(cert.cellCount, periodCells, 'CERT_CELLCOUNT', `${label}.cellCount 与周期盒体积`);
    ck.eq(cert.tiling, union === periodCells, 'CERT_TILING_FLAG', `${label}.tiling 应为 (coveredCells===cellCount)`);
    ck.eq(sum, union, 'CERT_NO_OVERLAP', `${label}: 折叠后各 piece 格数之和与覆盖格数不等（存在重叠）`);
    return {
      kind, period, periodCells, coveredCells: union, cellCount: periodCells, counts,
      pieces: pieces.map((p, i) => ({ index: i, type: p.type, cells: parseCells(p.cells) })),
      foldedPieces,
    };
  }

  ck.fail('CERT_KIND', `${label}.kind 非法: ${JSON.stringify(kind)}`);
  return null;
}

// 证书 → 显示一致性（无限空间 box-periodic / lattice-*；有限空间另由 validateFinite 处理）
function validateCertDisplay(display, cert, certInfo, tiles, symmetry, ck, label) {
  if (!certInfo) { ck.fail('CERT_DISPLAY_NO_CERT', `${label}: 缺少可用证书信息`); return null; }
  const n = tiles.reduce((s, t) => s + t.volume, 0);
  if (certInfo.kind === 'box-periodic') {
    const period = certInfo.period;
    const expected = new Map();
    for (const fp of certInfo.foldedPieces) {
      const k = fp.key;
      if (!expected.has(k)) expected.set(k, { type: fp.type, count: 0 });
      expected.get(k).count++;
    }
    const info = validateDisplay(display, {
      tiles, symmetry, periodic: true,
      expectSize: period, expectCellCount: certInfo.cellCount,
      expectCoveredCount: certInfo.coveredCells,
    }, ck, label);
    if (info) {
      ck.eq(info.coveredCount, certInfo.coveredCells, 'DISPLAY_CERT_COVERED', `${label}.coveredCount 与证书 coveredCells`);
      ck.eq(info.counts, certInfo.counts, 'DISPLAY_CERT_COUNTS', `${label}: 各类型件数与证书`);
      ck.eq(info.pieces.length, certInfo.foldedPieces.length, 'DISPLAY_CERT_PIECES', `${label}: 件数与证书`);
      // 展示的折叠格集合应与证书折叠结果逐块一致
      const displaySet = new Map();
      for (const p of info.pieces) {
        if (!displaySet.has(p.key)) displaySet.set(p.key, { types: [], count: 0 });
        displaySet.get(p.key).types.push(p.type);
        displaySet.get(p.key).count++;
      }
      if (displaySet.size !== expected.size) {
        ck.fail('DISPLAY_CERT_MISMATCH', `${label}: 显示覆盖的不同骨牌格集合数 ${displaySet.size} ≠ 证书折叠后 ${expected.size}`);
      } else {
        for (const [k, exp] of expected) {
          const got = displaySet.get(k);
          if (!got) { ck.fail('DISPLAY_CERT_MISMATCH', `${label}: 显示缺少证书折叠出的骨牌格集合 ${k}`); break; }
          const typeCounts = {};
          for (const t of got.types) typeCounts[t] = (typeCounts[t] || 0) + 1;
          if ((typeCounts[exp.type] || 0) !== exp.count) {
            ck.fail('DISPLAY_CERT_MISMATCH', `${label}: 骨牌格集合 ${k} 的类型计数与证书不一致`);
            break;
          }
        }
      }
    }
    return info;
  }
  if (certInfo.kind === 'lattice-tiling' || certInfo.kind === 'lattice-packing') {
    const B = certInfo.basis;
    const P = axisPeriods(B);
    const det = basisDet(B);
    const pqr = P[0] * P[1] * P[2];
    const baseTile = tiles[0];
    const tileCells = baseTile.cells;
    if (pqr <= WRAP_LIMIT) {
      // §5.4：轴周期 P-模式，取 L 中所有模 P 不同的中心，每中心一块，按 P 折叠
      const centerSet = new Set();
      for (let u = 0; u < P[0]; u++) for (let v = 0; v < P[1]; v++) for (let w = 0; w < P[2]; w++) {
        const c = [
          modInt(u * B[0][0] + v * B[1][0] + w * B[2][0], P[0]),
          modInt(u * B[0][1] + v * B[1][1] + w * B[2][1], P[1]),
          modInt(u * B[0][2] + v * B[1][2] + w * B[2][2], P[2]),
        ];
        centerSet.add(c.join(','));
      }
      const centers = [...centerSet].map(s => s.split(',').map(Number));
      const expectedSet = new Map();
      for (const c of centers) {
        const folded = foldCells(tileCells.map(q => [q[0] + c[0], q[1] + c[1], q[2] + c[2]]), P);
        expectedSet.set(idString(folded), c);
      }
      ck.eq(centers.length, pqr / det, 'LATTICE_CENTER_COUNT', `${label}: L 模 P 的中心数应 = pqr/det`);
      const info = validateDisplay(display, {
        tiles, symmetry, periodic: true, expectSize: P, expectCellCount: pqr,
        expectCoveredCount: centers.length * baseTile.volume,
      }, ck, label);
      if (info) {
        ck.eq(info.pieces.length, centers.length, 'DISPLAY_LATTICE_COUNT', `${label}: 显示件数应为 pqr/det`);
        if (display.kind === 'box') {
          // 逐块核对折叠后的格集合（多重集）
          const got = new Map();
          for (const p of info.pieces) got.set(p.key, (got.get(p.key) || 0) + 1);
          if (got.size !== expectedSet.size) {
            ck.fail('DISPLAY_LATTICE_MISMATCH', `${label}: 显示的不同格集合数 ${got.size} ≠ 期望的 L-周期模式 ${expectedSet.size}`);
          } else {
            for (const [k] of expectedSet) {
              if (!got.has(k)) { ck.fail('DISPLAY_LATTICE_MISMATCH', `${label}: 显示缺少 L-周期模式中的骨牌格集合 ${k}`); break; }
            }
          }
        }
        ck.eq(info.coveredCount, centers.length * baseTile.volume, 'DISPLAY_LATTICE_COVERED', `${label}.coveredCount 应为 件数×n`);
        ck.eq(info.coveredCount, Math.round(pqr * baseTile.volume / det), 'DISPLAY_LATTICE_COVERED2', `${label}.coveredCount 应为 pqr*n/det`);
        if (certInfo.kind === 'lattice-tiling') ck.eq(info.coveredCount, pqr, 'DISPLAY_LATTICE_FULL', `${label}: 密铺显示应覆盖整个 P 盒`);
      }
      return info;
    }
    // pqr > WRAP_LIMIT：lattice 回退显示
    const info = validateDisplay(display, {
      tiles, symmetry, periodic: true, basis: B, expectCellCount: det,
      expectCoveredCount: 8 * baseTile.volume,
    }, ck, label);
    if (info && display.kind !== 'lattice') {
      ck.fail('DISPLAY_LATTICE_FALLBACK', `${label}: pqr=${pqr}>${WRAP_LIMIT} 应使用 kind=lattice 回退显示，实际 ${display.kind}`);
    }
    return info;
  }
  ck.fail('CERT_DISPLAY_KIND', `${label}: 证书 kind=${certInfo.kind} 不支持`);
  return null;
}

// ============================================================================
// 5. 结果级验证：infinite
// ============================================================================

const INF_PHASES = ['prepare', 'lattice-tiling', 'lattice-packing', 'heuristic', 'periodic-exact', 'finalize'];
const FIN_PHASES = ['prepare', 'heuristic', 'exact', 'finalize'];
const PHASE_STATUS = new Set(['running', 'done', 'skipped', 'failed', 'timeout']);
const TRACE_LEVELS = new Set(['info', 'good', 'warn']);
const INF_VERDICTS = {
  tiles: { title: '可密铺 · 已构造证明', tone: 'success', proven: true },
  lattice_impossible: { title: '无格点平移密铺 · 尚未找到密铺', tone: 'warning', proven: false },
  no_periodic_tiling_found: { title: '周期盒穷举未发现完全密铺', tone: 'warning', proven: false },
  no_tiling_found: { title: '未发现完全密铺（预算内未穷尽）', tone: 'neutral', proven: false },
};
const FIN_VERDICTS = {
  tiling_found: { title: '盒内完全密铺 · 已构造证明', tone: 'success', proven: true },
  tiling_impossible: { title: '盒内无法完全密铺 · 已穷举证明', tone: 'danger', proven: true },
  no_tiling_found: { title: '未找到完全密铺（预算内未穷尽）', tone: 'warning', proven: false },
  optimal_packing: { title: '盒内最大填充 · 已证明最优', tone: 'success', proven: true },
  best_packing_found: { title: '盒内高密度填充 · 预算内最佳', tone: 'neutral', proven: false },
};
const STRATEGIES = new Set(['auto', 'exact', 'heuristic']);
const SYMMETRIES = new Set(['translations', 'rotations', 'full']);

function validateVerdict(verdict, table, ck, label) {
  if (!verdict || typeof verdict !== 'object') { ck.fail('VERDICT_MISSING', `${label} 缺失`); return; }
  const spec = table[verdict.code];
  if (!spec) { ck.fail('VERDICT_CODE', `${label}.code 非法: ${JSON.stringify(verdict.code)}`); return; }
  ck.eq(verdict.tone, spec.tone, 'VERDICT_TONE', `${label}.tone`);
  ck.eq(verdict.proven, spec.proven, 'VERDICT_PROVEN', `${label}.proven`);
  if (verdict.title !== spec.title) {
    ck.fail('VERDICT_TITLE', `${label}.title: expected ${JSON.stringify(spec.title)}（SPEC 枚举表）, got ${JSON.stringify(verdict.title)}`);
  }
  ck.isStr(verdict.summary, 'VERDICT_SUMMARY', `${label}.summary`);
  ck.isStr(verdict.scope, 'VERDICT_SCOPE', `${label}.scope`);
  ck.check(Array.isArray(verdict.details), 'VERDICT_DETAILS', `${label}.details 应为数组`);
}

function validatePhases(result, expectedIds, ck, label, altOrders = []) {
  const phases = result.phases;
  if (!Array.isArray(phases)) { ck.fail('PHASES', `${label}.phases 不是数组`); return new Map(); }
  const ids = phases.map(p => p.id);
  const missing = expectedIds.filter(id => !ids.includes(id));
  const extra = ids.filter(id => !expectedIds.includes(id));
  ck.check(missing.length === 0, 'PHASE_MISSING', `${label}.phases 缺少阶段 ${JSON.stringify(missing)}（完整集合含 skipped）`);
  ck.check(extra.length === 0, 'PHASE_EXTRA', `${label}.phases 含未知阶段 ${JSON.stringify(extra)}`);
  ck.check(new Set(ids).size === ids.length, 'PHASE_DUP', `${label}.phases 阶段 id 重复`);
  const allOrders = [expectedIds, ...altOrders];
  if (!allOrders.some(o => JSON.stringify(ids) === JSON.stringify(o))) {
    ck.warn('PHASE_ORDER', `${label}.phases 顺序为 ${JSON.stringify(ids)}（允许顺序 ${JSON.stringify(allOrders)}）`);
  }
  const map = new Map();
  for (const p of phases) {
    ck.check(PHASE_STATUS.has(p.status), 'PHASE_STATUS', `${label}.phases[${p.id}].status=${JSON.stringify(p.status)} 非法`);
    ck.check(p.status !== 'running', 'PHASE_RUNNING', `${label}.phases[${p.id}] 在最终结果中仍为 running`);
    ck.isStr(p.label, 'PHASE_LABEL', `${label}.phases[${p.id}].label`);
    ck.check(p.detail === undefined || typeof p.detail === 'string', 'PHASE_DETAIL', `${label}.phases[${p.id}].detail 应为字符串`);
    ck.check(typeof p.elapsedMs === 'number' && p.elapsedMs >= 0, 'PHASE_ELAPSED', `${label}.phases[${p.id}].elapsedMs=${JSON.stringify(p.elapsedMs)}`);
    map.set(p.id, p);
  }
  return map;
}

function validateTrace(trace, ck, label) {
  if (!Array.isArray(trace)) { ck.fail('TRACE', `${label}.trace 不是数组`); return; }
  ck.check(trace.length <= 300, 'TRACE_LIMIT', `${label}.trace 条数 ${trace.length} > 300`);
  for (let i = 0; i < trace.length; i++) {
    const t = trace[i];
    if (!t || typeof t !== 'object') { ck.fail('TRACE_ITEM', `${label}.trace[${i}] 非法`); continue; }
    ck.isInt(t.t, 'TRACE_T', `${label}.trace[${i}].t`, 0, 1e9);
    ck.check(TRACE_LEVELS.has(t.level), 'TRACE_LEVEL', `${label}.trace[${i}].level=${JSON.stringify(t.level)}`);
    ck.isStr(t.phase, 'TRACE_PHASE', `${label}.trace[${i}].phase`);
    ck.isStr(t.text, 'TRACE_TEXT', `${label}.trace[${i}].text`);
  }
}

function validateStatsElapsed(result, limits, wallMs, ck, label) {
  ck.isInt(limits?.timeMs, 'LIMITS_TIME', `${label}.limits.timeMs`, 500, 120000);
  ck.isInt(limits?.threads, 'LIMITS_THREADS', `${label}.limits.threads`, 1, 10);
  ck.isInt(result?.stats?.elapsedMs, 'STATS_ELAPSED', `${label}.stats.elapsedMs`, 0, 1e9);
  ck.isInt(result?.elapsedMs, 'ELAPSED', `${label}.elapsedMs`, 0, 1e9);
  if (result.stats && result.stats.threads !== undefined) {
    ck.eq(result.stats.threads, limits.threads, 'STATS_THREADS', `${label}.stats.threads 与 limits.threads`);
  }
  if (typeof result.elapsedMs === 'number' && typeof limits?.timeMs === 'number') {
    ck.check(result.elapsedMs <= limits.timeMs + SOFT_TIMEOUT_SLACK + 2000,
      'ELAPSED_BUDGET', `${label}.elapsedMs=${result.elapsedMs} 超过 timeMs=${limits.timeMs} 过多（软超时不应超过预算 + 收尾）`);
  }
}

function validateBoxPeriodicOrLatticeDensityCert(cert, tiles, symmetry, ck, label) {
  return validateCertificate(cert, tiles, symmetry, ck, label);
}

function validateInfinite(result, request, sc, events, ck, refCtx) {
  const params = request?.params ?? {};
  const label = 'result';
  ck.eq(result.kind, 'infinite', 'KIND', 'result.kind');
  const strategy = result.strategy;
  ck.check(STRATEGIES.has(strategy), 'STRATEGY', `result.strategy=${JSON.stringify(strategy)}`);
  if (params.strategy !== undefined) ck.eq(strategy, params.strategy, 'STRATEGY_ECHO', 'result.strategy');
  const symmetry = result.symmetry;
  ck.check(SYMMETRIES.has(symmetry), 'SYMMETRY', `result.symmetry=${JSON.stringify(symmetry)}`);
  if (params.symmetry !== undefined) ck.eq(symmetry, params.symmetry, 'SYMMETRY_ECHO', 'result.symmetry');

  // ---- tiles ----
  if (!Array.isArray(result.tiles) || result.tiles.length < 1 || result.tiles.length > 4) {
    ck.fail('TILES', `result.tiles 数量非法: ${result.tiles?.length}`);
  }
  const reqTiles = Array.isArray(params.tiles) ? params.tiles : null;
  if (reqTiles && reqTiles.length !== result.tiles.length) {
    ck.fail('TILES_COUNT', `result.tiles 数量 ${result.tiles.length} ≠ 请求 ${reqTiles.length}`);
  }
  const refCanon = refCtx?.reference?.canonical || [];
  const refById = new Map(refCanon.map(c => [c.id, c.expected]));
  const tiles = [];
  for (let i = 0; i < result.tiles.length; i++) {
    const rt = reqTiles?.[i] ?? null;
    let refExpected = null;
    if (rt && refById.has(rt.id) && refCanon.find(c => c.id === rt.id)?.cubes && cellsKey(normalizeCells(refCanon.find(c => c.id === rt.id).cubes)) === cellsKey(normalizeCells(rt.cubes))) {
      refExpected = refById.get(rt.id);
    }
    const expected = validateTileStats(result.tiles[i], rt, ck, `result.tiles[${i}]`, refExpected);
    const norm = parseCells(result.tiles[i]?.normalized);
    if (norm) tiles.push({ id: result.tiles[i].id, cells: sortCells(norm), volume: result.tiles[i].volume ?? norm.length });
  }
  if (tiles.length !== result.tiles.length) { ck.fail('TILES_NORM', 'result.tiles[].normalized 不可用，无法继续验证证书'); return; }
  ck.check(tiles.every(t => t.volume === t.cells.length), 'TILES_VOLUME', 'result.tiles[].volume 与 normalized 数量不一致');

  // ---- phases / trace ----
  // exact 策略按 §3 先周期精确再启发式；auto/heuristic 按 SPEC 列表顺序
  const altOrders = [['prepare', 'lattice-tiling', 'lattice-packing', 'periodic-exact', 'heuristic', 'finalize']];
  const phaseMap = validatePhases(result, INF_PHASES, ck, 'result', altOrders);
  validateTrace(result.trace, ck, 'result');
  // ---- limits ----
  const lim = result.limits || {};
  validateStatsElapsed(result, lim, sc?.wallMs, ck, 'result');
  const expectedLimits = {};
  expectedLimits.timeMs = params.timeMs ?? 15000;
  expectedLimits.periodBudget = params.periodBudget ?? 512;
  expectedLimits.heuristicBudget = params.heuristicBudget ?? 512;
  expectedLimits.threads = params.threads ?? Math.min(8, os.cpus().length);
  expectedLimits.latticeMaxDet = Math.max(48, Math.min(192, 6 * Math.max(...tiles.map(t => t.volume))));
  if (request) {
    ck.eq(lim.timeMs, expectedLimits.timeMs, 'LIMITS_TIME_ECHO', 'limits.timeMs');
    ck.eq(lim.periodBudget, expectedLimits.periodBudget, 'LIMITS_PERIODBUDGET', 'limits.periodBudget');
    ck.eq(lim.heuristicBudget, expectedLimits.heuristicBudget, 'LIMITS_HEURISTICBUDGET', 'limits.heuristicBudget');
    ck.eq(lim.threads, expectedLimits.threads, 'LIMITS_THREADS_ECHO', 'limits.threads');
    ck.eq(lim.latticeMaxDet, expectedLimits.latticeMaxDet, 'LIMITS_LATTICEMAXDET', 'limits.latticeMaxDet (max(48,min(192,6*maxVolume)))');
  } else {
    ck.eq(lim.latticeMaxDet, expectedLimits.latticeMaxDet, 'LIMITS_LATTICEMAXDET', 'limits.latticeMaxDet');
  }
  const singleTile = tiles.length === 1;
  const latticeApplicable = singleTile && symmetry === 'translations';
  const phaseStatus = id => phaseMap.get(id)?.status;
  const isHeuristicStrategy = strategy === 'heuristic';

  // ---- verdict ----
  const verdict = result.verdict || {};
  validateVerdict(verdict, INF_VERDICTS, ck, 'result.verdict');
  const code = verdict.code;

  // ---- tiling ----
  const tiling = result.tiling;
  if (!tiling || typeof tiling !== 'object') {
    ck.fail('TILING_MISSING', 'result.tiling 缺失');
  }
  ck.isBool(tiling?.found, 'TILING_FOUND', 'tiling.found');
  const tilingFound = tiling?.found === true;
  let tilingCertInfo = null;
  let tilingCert = null;
  if (tilingFound) {
    ck.check(['heuristic', 'periodic-exact', 'lattice-tiling'].includes(tiling.method), 'TILING_METHOD', `tiling.method=${JSON.stringify(tiling.method)} 非法`);
    tilingCert = tiling.certificate;
    if (!tilingCert) {
      ck.fail('TILING_CERT_MISSING', 'tiling.found=true 但 tiling.certificate 为空');
    } else {
      tilingCertInfo = validateCertificate(tilingCert, tiles, symmetry, ck, 'tiling.certificate');
      if (tilingCertInfo) {
        if (tilingCertInfo.kind === 'lattice-tiling') {
          ck.eq(tiling.method, 'lattice-tiling', 'TILING_METHOD_KIND', `lattice-tiling 证书的 tiling.method 应为 "lattice-tiling"`);
          ck.eq(tilingCertInfo.coveredCells, tilingCertInfo.cellCount, 'TILING_CERT_FULL', 'lattice-tiling 证书应覆盖全胞');
        } else if (tilingCertInfo.kind === 'box-periodic') {
          ck.check(['heuristic', 'periodic-exact'].includes(tiling.method), 'TILING_METHOD_KIND', `box-periodic 证书的 tiling.method 应为 heuristic/periodic-exact，实际 ${tiling.method}`);
          ck.eq(tilingCertInfo.coveredCells, tilingCertInfo.cellCount, 'TILING_CERT_FULL', 'tiling 证书必须覆盖整个周期盒（tiling=true）');
          ck.eq(tilingCertInfo.counts.reduce((s, v) => s + v, 0), tiling.certificate.pieces.length, 'TILING_COPIES', 'tiling.certificate 件数');
          ck.eq(tiling.copies, tiling.certificate.pieces.length, 'TILING_COPIES', 'tiling.copies 与证书件数');
          ck.eq(tiling.counts, tilingCertInfo.counts, 'TILING_COUNTS', 'tiling.counts 与证书件数');
          ck.eq(tiling.period, tilingCertInfo.period, 'TILING_PERIOD', 'tiling.period 与证书 period');
          const reqAll = params.requireAllTypes;
          const effectiveRequireAll = tiles.length > 1 && (reqAll === undefined ? true : reqAll === true);
          if (effectiveRequireAll) {
            ck.check(tilingCertInfo.counts.every(c => c >= 1), 'TILING_REQUIRE_ALL', `requireAllTypes=true 但 tiling.counts=${JSON.stringify(tilingCertInfo.counts)} 含 0`);
          }
        } else {
          ck.fail('TILING_CERT_KIND', `tiling 证书 kind=${tilingCertInfo.kind} 非法`);
        }
        if (tiling.method === 'lattice-tiling') {
          ck.check(tilingCertInfo.kind === 'lattice-tiling', 'TILING_METHOD_KIND', 'method=lattice-tiling 时证书 kind 应为 lattice-tiling');
          if (tiling.period !== null && tiling.period !== undefined) ck.eq(tiling.period, tilingCertInfo.pqr, 'TILING_PERIOD', 'tiling.period（格点）若给出应为轴周期 P');
        }
      }
    }
    validateDisplay(tiling.display, { tiles, symmetry, periodic: true }, ck, 'tiling.display');
    if (tilingCertInfo) validateCertDisplay(tiling.display, tilingCert, tilingCertInfo, tiles, symmetry, ck, 'tiling.display');
  } else {
    ck.check(tiling?.method === null || tiling?.method === undefined, 'TILING_METHOD_NULL', `tiling.found=false 时 method 应为 null，实际 ${JSON.stringify(tiling?.method)}`);
    ck.check(tiling?.certificate === null || tiling?.certificate === undefined, 'TILING_CERT_NULL', 'tiling.found=false 时 certificate 应为 null');
    ck.check(tiling?.period === null || tiling?.period === undefined, 'TILING_PERIOD_NULL', 'tiling.found=false 时 period 应为 null');
    if (tiling?.display !== null && tiling?.display !== undefined && tiling.display?.pieces?.length) {
      ck.fail('TILING_DISPLAY_NO_TILING', 'tiling.found=false 但 tiling.display 含 pieces');
    }
  }

  // ---- density ----
  const density = result.density;
  if (!density || typeof density !== 'object') {
    ck.fail('DENSITY_MISSING', 'result.density 缺失');
  }
  const densityCert = density?.certificate;
  let densityCertInfo = null;
  let densityPercent = null;
  if (density) {
    ck.isStr(density.optimality, 'DENSITY_OPTIMALITY', 'density.optimality');
    ck.check(['proven-tiling', 'proven-lattice', 'best-found'].includes(density.optimality), 'DENSITY_OPTIMALITY_ENUM', `density.optimality=${JSON.stringify(density.optimality)}`);
    if (densityCert === null || densityCert === undefined) {
      ck.eq(density.percent, 0, 'DENSITY_EMPTY_PCT', 'density.certificate=null 时 percent 应为 0');
      ck.eq(density.coveredCells, 0, 'DENSITY_EMPTY_COV', 'density.certificate=null 时 coveredCells 应为 0');
      ck.check(density.periodCells === null, 'DENSITY_EMPTY_PERIOD', 'density.certificate=null 时 periodCells 应为 null');
      ck.check(density.display === null || density.display === undefined, 'DENSITY_EMPTY_DISPLAY', 'density.certificate=null 时 display 应为 null');
      ck.check(density.optimality === 'best-found', 'DENSITY_EMPTY_OPT', 'density.certificate=null 时 optimality 应为 best-found');
      ck.check(!tilingFound, 'DENSITY_EMPTY_TILING', 'tiling.found=true 但 density.certificate=null');
    } else {
      densityCertInfo = validateCertificate(densityCert, tiles, symmetry, ck, 'density.certificate');
      if (densityCertInfo) {
        const covered = densityCertInfo.coveredCells;
        const period = densityCertInfo.cellCount;
        densityPercent = 100 * covered / period;
        ck.eq(density.coveredCells, covered, 'DENSITY_COVERED', 'density.coveredCells 与证书');
        ck.eq(density.periodCells, period, 'DENSITY_PERIODCELLS', 'density.periodCells 与证书 cellCount');
        ck.eq(density.fraction, `${covered}/${period}`, 'DENSITY_FRACTION', 'density.fraction 与证书算术');
        ck.near(density.percent, densityPercent, PCT_TOL, 'DENSITY_PERCENT', 'density.percent 与证书 covered/period');
        ck.near(density.lowerBoundPct, density.percent, PCT_TOL, 'DENSITY_LOWERBOUND', 'density.lowerBoundPct 应等于 density.percent');
        const expUpper = tilingFound ? 100 : null;
        ck.eq(density.upperBoundPct, expUpper, 'DENSITY_UPPERBOUND', 'density.upperBoundPct 应为 (tiling.found?100:null)');
        // optimality 与证书一致性
        if (densityPercent > 100 - 1e-9) {
          ck.check(density.optimality === 'proven-tiling', 'DENSITY_OPT', `density 覆盖 100% 时 optimality 应为 proven-tiling，实际 ${density.optimality}`);
          ck.check(tilingFound, 'DENSITY_100_NO_TILING', 'density 证书覆盖 100% 但 tiling.found=false');
        } else {
          ck.check(density.optimality !== 'proven-tiling', 'DENSITY_OPT', 'density 未覆盖 100% 不得标 proven-tiling');
        }
        if (density.optimality === 'proven-lattice') {
          ck.check(densityCertInfo.kind === 'lattice-packing', 'DENSITY_PROVEN_LATTICE', `proven-lattice 要求 density.certificate.kind=lattice-packing，实际 ${densityCertInfo.kind}`);
          ck.check(result.latticePacking?.provenOptimal === true, 'DENSITY_PROVEN_LATTICE', 'proven-lattice 要求 latticePacking.provenOptimal=true');
        }
        if (densityCertInfo.kind === 'lattice-packing') {
          ck.eq(density.optimality, 'proven-lattice', 'DENSITY_LATTICE_OPT', 'lattice-packing 密度证书的 optimality 应为 proven-lattice');
          ck.eq(density.method, 'lattice-packing', 'DENSITY_METHOD', 'lattice-packing 密度证书的 method 应为 "lattice-packing"');
          ck.check(result.latticePacking?.found === true && result.latticePacking?.det === densityCertInfo.det, 'DENSITY_LATTICE_MATCH', 'density 的 lattice-packing 证书应与 latticePacking 的 det/basis 一致');
          ck.eq(density.period === null || density.period === undefined ? null : density.period, density.period === null || density.period === undefined ? null : densityCertInfo.pqr, 'DENSITY_PERIOD', 'density.period（格点）应等于轴周期 P');
        } else if (densityCertInfo.kind === 'lattice-tiling') {
          ck.eq(density.optimality, 'proven-tiling', 'DENSITY_LATTICE_OPT', 'lattice-tiling 密度证书的 optimality 应为 proven-tiling');
          ck.eq(density.method, 'lattice-tiling', 'DENSITY_METHOD', 'lattice-tiling 密度证书的 method 应为 "lattice-tiling"');
          ck.check(tilingFound, 'DENSITY_LATTICE_NO_TILING', 'density 使用 lattice-tiling 证书但 tiling.found=false');
          ck.eq(density.period === null || density.period === undefined ? null : density.period, density.period === null || density.period === undefined ? null : densityCertInfo.pqr, 'DENSITY_PERIOD', 'density.period（格点）应等于轴周期 P');
        } else if (densityCertInfo.kind === 'box-periodic') {
          ck.eq(density.period, densityCertInfo.period, 'DENSITY_PERIOD', 'density.period 与 box-periodic 证书 period');
          ck.check(['heuristic', 'exact'].includes(density.method), 'DENSITY_METHOD', `box-periodic 密度证书的 method 应为 heuristic/exact，实际 ${JSON.stringify(density.method)}`);
          ck.eq(density.counts, densityCertInfo.counts, 'DENSITY_COUNTS', 'density.counts 与证书件数');
          const effRequireAll = tiles.length > 1 && (params.requireAllTypes === undefined ? true : params.requireAllTypes === true);
          if (effRequireAll) {
            ck.check(densityCertInfo.counts.every(c => c >= 1), 'DENSITY_REQUIRE_ALL', `requireAllTypes=true 但 density 证书 counts=${JSON.stringify(densityCertInfo.counts)} 含 0`);
          }
        } else {
          ck.fail('DENSITY_CERT_KIND', `density.certificate.kind=${densityCertInfo.kind} 不能用于无限空间密度`);
        }
        if (Array.isArray(density.counts)) ck.check(density.counts.length === tiles.length && density.counts.every(v => Number.isInteger(v) && v >= 0), 'DENSITY_COUNTS', `density.counts 非法 ${JSON.stringify(density.counts)}`);
        // density display 与证书
        validateDisplay(density.display, {
          tiles, symmetry, periodic: true,
          expectCellCount: densityCertInfo.kind === 'box-periodic' ? densityCertInfo.cellCount : undefined,
          expectCoveredCount: densityCertInfo.kind === 'box-periodic' ? covered : undefined,
        }, ck, 'density.display');
        validateCertDisplay(density.display, densityCert, densityCertInfo, tiles, symmetry, ck, 'density.display');
        if (densityCertInfo.kind === 'box-periodic') {
          ck.eq(density.display?.coveredCount, covered, 'DENSITY_DISPLAY_COVERED', 'density.display.coveredCount 与 density.coveredCells');
        }
      }
    }
    if (densityPercent !== null) {
      ck.check(tilingFound === (densityPercent > 100 - 1e-9) || !tilingFound,
        'DENSITY_TILING_PCT', 'tiling.found=true 要求 density 覆盖 100%');
    }
    if (tilingFound && densityCertInfo && densityCertInfo.coveredCells !== densityCertInfo.cellCount) {
      ck.fail('DENSITY_TILING_CERT', 'tiling.found=true 但 density 证书非 100%');
    }
  }

  // ---- latticeTiling ----
  const lt = result.latticeTiling;
  if (!lt || typeof lt !== 'object') {
    ck.fail('LATTICE_TILING_MISSING', 'result.latticeTiling 缺失');
  } else {
    ck.isBool(lt.applicable, 'LT_APPLICABLE', 'latticeTiling.applicable');
    ck.isBool(lt.found, 'LT_FOUND', 'latticeTiling.found');
    ck.isBool(lt.provenNoLatticeTiling, 'LT_PROVEN_NO', 'latticeTiling.provenNoLatticeTiling');
    ck.eq(lt.applicable, latticeApplicable, 'LT_APPLICABLE', `latticeTiling.applicable 应为 ${latticeApplicable}（单骨牌+translations）`);
    const ltPhase = phaseStatus('lattice-tiling');
    if (!latticeApplicable) {
      ck.check(lt.found === false, 'LT_FOUND', 'latticeTiling 不适用时 found 应为 false');
      ck.check(lt.provenNoLatticeTiling === false, 'LT_PROVEN_NO', 'latticeTiling 不适用时 provenNoLatticeTiling 应为 false');
      ck.check(ltPhase === 'skipped', 'LT_PHASE', `latticeTiling 不适用时 lattice-tiling 阶段应为 skipped，实际 ${ltPhase}`);
    } else if (lt.found) {
      if (!validHNF(lt.basis)) {
        ck.fail('LT_BASIS', `latticeTiling.basis 不是合法 HNF: ${JSON.stringify(lt.basis)}`);
      } else {
        const det = basisDet(lt.basis);
        ck.eq(det, tiles[0].volume, 'LT_BASIS_DET', 'latticeTiling.basis det 应 = n');
        // 用规范化骨牌独立验证单射
        if (!latticeInjective(tiles[0].cells, lt.basis)) ck.fail('LT_BASIS_INJECTIVE', 'latticeTiling.basis 不能给出双射（顺序约化下碰撞）');
        const P = axisPeriods(lt.basis);
        if (lt.periodBox !== null && lt.periodBox !== undefined) ck.eq(lt.periodBox, P, 'LT_PERIODBOX', 'latticeTiling.periodBox 应为轴周期 P');
        ck.check(lt.provenNoLatticeTiling === false, 'LT_BOTH', 'latticeTiling.found=true 时 provenNoLatticeTiling 应为 false');
        // tiling 结果应反映格点密铺
        ck.eq(tilingFound, true, 'LT_TILING_FOUND', 'latticeTiling.found=true 但 tiling.found=false');
        ck.eq(tiling.method, 'lattice-tiling', 'LT_TILING_METHOD', `latticeTiling.found=true 时 tiling.method 应为 lattice-tiling（实际 ${tiling.method}）`);
        // 若有限状态提供 tiling 证书，应为 lattice-tiling 且 basis 一致
        if (tilingCertInfo && tilingCertInfo.kind === 'lattice-tiling') {
          ck.eq(tilingCertInfo.basis, lt.basis, 'LT_CERT_BASIS', 'latticeTiling.basis 与 tiling 证书 basis 一致');
        }
      }
    } else {
      if (lt.provenNoLatticeTiling) {
        ck.check(lt.tested === lt.total, 'LT_PROVEN_COUNT', `provenNoLatticeTiling=true 要求 tested===total（实际 ${lt.tested}/${lt.total}）`);
        ck.eq(lt.total, hnfCount(tiles[0].volume), 'LT_TOTAL', `latticeTiling.total 应等于 HNF 数量 Σd·f²`);
        ck.check(ltPhase === 'done', 'LT_PHASE', `provenNoLatticeTiling=true 要求 lattice-tiling 阶段 done，实际 ${ltPhase}`);
        ck.check(tilingFound === false, 'LT_PROVEN_NO_TILING', 'provenNoLatticeTiling=true 但 tiling.found=true');
        ck.check(verdict.code !== 'tiles', 'LT_PROVEN_VERDICT', 'provenNoLatticeTiling=true 但 verdict=tiles');
      }
      if (ltPhase === 'done') {
        ck.eq(lt.total, hnfCount(tiles[0].volume), 'LT_TOTAL', `latticeTiling.total 应等于 HNF 数量 ${hnfCount(tiles[0].volume)}`);
        ck.check(lt.tested >= 1 && lt.tested <= lt.total + 1e-9, 'LT_TESTED', `latticeTiling.tested=${lt.tested} 超出 [0,total]`);
        ck.check(lt.provenNoLatticeTiling === (lt.tested === lt.total), 'LT_PROVEN_FLAG', `latticeTiling.provenNoLatticeTiling 应为 (tested===total)，实际 ${lt.provenNoLatticeTiling}（${lt.tested}/${lt.total}）`);
      }
    }
    if (ltPhase === 'skipped') {
      if (latticeApplicable && !isHeuristicStrategy) {
        ck.fail('LT_SKIPPED', 'auto/exact 策略下单骨牌 translations 的 lattice-tiling 阶段不应 skipped');
      }
      ck.check(lt.provenNoLatticeTiling !== true, 'LT_SKIP_PROVEN', 'lattice-tiling 阶段 skipped 时不得声称 provenNoLatticeTiling=true');
    }
  }

  // ---- latticePacking ----
  const lp = result.latticePacking;
  if (!lp || typeof lp !== 'object') {
    ck.fail('LATTICE_PACKING_MISSING', 'result.latticePacking 缺失');
  } else {
    ck.isBool(lp.applicable, 'LP_APPLICABLE', 'latticePacking.applicable');
    ck.isBool(lp.found, 'LP_FOUND', 'latticePacking.found');
    ck.isBool(lp.provenOptimal, 'LP_PROVEN', 'latticePacking.provenOptimal');
    ck.eq(lp.applicable, latticeApplicable, 'LP_APPLICABLE', `latticePacking.applicable 应为 ${latticeApplicable}`);
    const lpPhase = phaseStatus('lattice-packing');
    if (!latticeApplicable) {
      ck.check(lp.found === false, 'LP_FOUND', 'latticePacking 不适用时 found 应为 false');
      ck.check(lp.provenOptimal === false, 'LP_PROVEN', 'latticePacking 不适用时 provenOptimal 应为 false');
      ck.check(lpPhase === 'skipped', 'LP_PHASE', `latticePacking 不适用时 lattice-packing 阶段应为 skipped，实际 ${lpPhase}`);
    } else {
      if (request) ck.eq(lp.searchMaxDet, lim.latticeMaxDet, 'LP_MAXDET', 'latticePacking.searchMaxDet 应等于 limits.latticeMaxDet');
      if (lp.found) {
        if (!validHNF(lp.basis)) {
          ck.fail('LP_BASIS', `latticePacking.basis 不是合法 HNF: ${JSON.stringify(lp.basis)}`);
        } else {
          const det = basisDet(lp.basis);
          ck.eq(lp.det, det, 'LP_DET', 'latticePacking.det 与 basis det');
          ck.check(det >= tiles[0].volume, 'LP_DET_RANGE', `latticePacking det=${det} < n=${tiles[0].volume}`);
          ck.near(lp.densityPct, 100 * tiles[0].volume / det, PCT_TOL, 'LP_DENSITY', 'latticePacking.densityPct 应为 100*n/det');
          if (!latticeInjective(tiles[0].cells, lp.basis)) ck.fail('LP_INJECTIVE', 'latticePacking.basis 对骨牌非单射（顺序约化下碰撞）');
          const P = axisPeriods(lp.basis);
          if (lp.periodBox !== null && lp.periodBox !== undefined) ck.eq(lp.periodBox, P, 'LP_PERIODBOX', 'latticePacking.periodBox 应为轴周期 P');
        }
        if (lp.provenOptimal && lt.found && lp.det !== tiles[0].volume) ck.fail('LP_OPT', 'latticeTiling.found=true 时 latticePacking 最优 det 应为 n');
      } else {
        ck.check(lp.provenOptimal === false, 'LP_PROVEN', 'latticePacking.found=false 时 provenOptimal 应为 false');
      }
      if (lpPhase === 'skipped') {
        ck.check(lp.provenOptimal !== true, 'LP_SKIP_PROVEN', 'lattice-packing 阶段 skipped 时不得声称 provenOptimal=true');
      }
    }
  }

  // ---- proof ----
  const proof = result.proof;
  if (!proof || typeof proof !== 'object') {
    ck.fail('PROOF_MISSING', 'result.proof 缺失');
  } else {
    const pt = proof.tiling || {};
    ck.check(['certified', 'none', 'not-attempted', 'inconclusive'].includes(pt.status), 'PROOF_TILING_STATUS', `proof.tiling.status=${JSON.stringify(pt.status)} 非法`);
    ck.eq(pt.status === 'certified', tilingFound, 'PROOF_TILING_CERTIFIED', 'proof.tiling.status=certified 应与 tiling.found 一致');
    ck.isStr(pt.scope, 'PROOF_TILING_SCOPE', 'proof.tiling.scope');
    const ps = proof.periodicSearch || {};
    ck.isBool(ps.attempted, 'PROOF_PS_ATTEMPTED', 'proof.periodicSearch.attempted');
    ck.isBool(ps.completed, 'PROOF_PS_COMPLETED', 'proof.periodicSearch.completed');
    ck.isBool(ps.timedOut, 'PROOF_PS_TIMEDOUT', 'proof.periodicSearch.timedOut');
    ck.check(ps.completed !== true || ps.timedOut !== true, 'PROOF_PS_FLAGS', 'periodicSearch.completed 与 timedOut 不应同时为 true');
    if (ps.attempted) {
      ck.check(phaseStatus('periodic-exact') !== 'skipped', 'PROOF_PS_SKIP', 'periodicSearch.attempted=true 但 periodic-exact 阶段 skipped');
      if (ps.maxVolume !== undefined) ck.eq(ps.maxVolume, lim.periodBudget, 'PROOF_PS_MAXVOL', 'periodicSearch.maxVolume 应等于 limits.periodBudget');
    } else {
      ck.check(phaseStatus('periodic-exact') === 'skipped' || phaseStatus('periodic-exact') === undefined, 'PROOF_PS_ATTEMPTED', 'periodicSearch.attempted=false 但 periodic-exact 阶段未 skipped');
    }
    if (ps.completed) {
      ck.check(ps.attempted === true, 'PROOF_PS_COMPLETED_ATTEMPT', 'periodicSearch.completed=true 要求 attempted=true');
      ck.check(tilingFound === false || tiling.method !== 'periodic-exact', 'PROOF_PS_COMPLETED_FOUND', 'periodicSearch.completed=true 且未找到密铺时不应用于已找到的 periodic-exact 密铺');
      ck.check(phaseStatus('periodic-exact') === 'done', 'PROOF_PS_COMPLETED_PHASE', 'periodicSearch.completed=true 要求 periodic-exact 阶段 done');
      if (typeof ps.boxesTotal === 'number' && typeof ps.boxesCompleted === 'number') {
        ck.eq(ps.boxesCompleted, ps.boxesTotal, 'PROOF_PS_BOXES', 'periodicSearch.completed=true 要求 boxesCompleted===boxesTotal');
      }
      if (typeof ps.boxesTested === 'number' && typeof ps.boxesTotal === 'number') {
        ck.check(ps.boxesTested <= ps.boxesTotal, 'PROOF_PS_BOXES2', `boxesTested=${ps.boxesTested} 不应超过 boxesTotal=${ps.boxesTotal}`);
      }
      ck.check(ps.timedOut === false, 'PROOF_PS_TIMEOUT', 'periodicSearch.completed=true 时 timedOut 应为 false');
    }
    if (ps.timedOut) ck.check(phaseStatus('periodic-exact') === 'timeout' || phaseStatus('periodic-exact') === 'done', 'PROOF_PS_TIMEOUT_PHASE', 'periodicSearch.timedOut=true 时 periodic-exact 阶段应为 timeout（或已收尾 done）');
    ck.isBool(proof.latticeTilingExhausted, 'PROOF_LT_EXHAUSTED', 'proof.latticeTilingExhausted');
    ck.isBool(proof.latticePackingOptimal, 'PROOF_LP_OPTIMAL', 'proof.latticePackingOptimal');
    if (latticeApplicable) {
      if (phaseStatus('lattice-tiling') === 'skipped') ck.check(proof.latticeTilingExhausted !== true, 'PROOF_LT_SKIP', 'lattice-tiling 阶段 skipped 时 latticeTilingExhausted 不应为 true');
      if (lt?.provenNoLatticeTiling) ck.check(proof.latticeTilingExhausted === true, 'PROOF_LT_NO', 'provenNoLatticeTiling=true 要求 proof.latticeTilingExhausted=true');
      if (phaseStatus('lattice-packing') === 'skipped') ck.check(proof.latticePackingOptimal !== true, 'PROOF_LP_SKIP', 'lattice-packing 阶段 skipped 时 latticePackingOptimal 不应为 true');
      if (lp?.provenOptimal) ck.check(proof.latticePackingOptimal === true, 'PROOF_LP_OPT', 'latticePacking.provenOptimal=true 要求 proof.latticePackingOptimal=true');
    } else {
      ck.check(proof.latticeTilingExhausted !== true, 'PROOF_LT_NA', '格点不适用时 latticeTilingExhausted 应为 false');
      ck.check(proof.latticePackingOptimal !== true, 'PROOF_LP_NA', '格点不适用时 latticePackingOptimal 应为 false');
    }
    ck.eq(proof.densityIsGlobalOptimum, tilingFound, 'PROOF_DENSITY_GLOBAL', 'proof.densityIsGlobalOptimum 应仅在 tiling.found=true 时为 true');
    ck.isStr(proof.densityScope, 'PROOF_DENSITY_SCOPE', 'proof.densityScope');
    ck.check(Array.isArray(proof.notes), 'PROOF_NOTES', 'proof.notes 应为数组');

    // verdict 触发条件
    if (code === 'tiles') {
      ck.check(tilingFound, 'VERDICT_TILES', 'verdict=tiles 必须有 tiling.found=true 与证书');
    } else {
      ck.check(!tilingFound, 'VERDICT_NO_TILING', `verdict=${code} 但 tiling.found=true`);
    }
    if (code === 'lattice_impossible') {
      ck.check(latticeApplicable, 'VERDICT_LI_APPLICABLE', 'verdict=lattice_impossible 仅适用于单骨牌+translations');
      ck.check(lt?.provenNoLatticeTiling === true, 'VERDICT_LI_PROOF', 'verdict=lattice_impossible 要求 latticeTiling.provenNoLatticeTiling=true');
      ck.check(!tilingFound, 'VERDICT_LI_TILING', 'verdict=lattice_impossible 时不得找到密铺');
    }
    if (code === 'no_periodic_tiling_found') {
      ck.check(ps.completed === true, 'VERDICT_NPTF', 'verdict=no_periodic_tiling_found 要求 periodicSearch.completed=true');
      ck.check(!(latticeApplicable && lt?.provenNoLatticeTiling === true), 'VERDICT_NPTF_LI', '单骨牌+translations 且无格点密铺应优先 verdict=lattice_impossible');
      ck.check(!tilingFound, 'VERDICT_NPTF_TILING', 'verdict=no_periodic_tiling_found 时不得找到密铺');
    }
    if (code === 'no_tiling_found') {
      ck.check(ps.completed !== true, 'VERDICT_NTF', 'verdict=no_tiling_found 要求周期搜索未完整完成');
      ck.check(!(latticeApplicable && lt?.provenNoLatticeTiling === true), 'VERDICT_NTF_LI', '单骨牌+translations 且无格点密铺时不应为 verdict=no_tiling_found');
      ck.check(!tilingFound, 'VERDICT_NTF_TILING', 'verdict=no_tiling_found 时不得找到密铺');
    }
    if (!tilingFound && code === 'tiles') ck.fail('VERDICT_CONSIST', '未找到密铺却声称为 tiles');
    if (isHeuristicStrategy) {
      ck.check(lt?.provenNoLatticeTiling !== true, 'HEUR_LT', 'heuristic 策略不得给出格点密铺否定结论');
      ck.check(lp?.provenOptimal !== true, 'HEUR_LP', 'heuristic 策略不得给出格点堆积最优结论');
      ck.check(ps.attempted !== true, 'HEUR_PS', 'heuristic 策略不应运行 periodic-exact');
      ck.check(phaseStatus('lattice-tiling') === 'skipped' && phaseStatus('lattice-packing') === 'skipped' && phaseStatus('periodic-exact') === 'skipped', 'HEUR_PHASES', 'heuristic 策略要求 lattice-tiling/lattice-packing/periodic-exact 阶段为 skipped');
      ck.check(proof.latticeTilingExhausted !== true && proof.latticePackingOptimal !== true, 'HEUR_PROOF', 'heuristic 策略不得给出格点穷举/最优证明');
    }
    if (strategy === 'auto' && tilingFound && tiling.method === 'lattice-tiling') {
      ck.check(phaseStatus('heuristic') === 'skipped', 'AUTO_LATTICE_HEUR', '格点密铺成立时 heuristic 阶段应 skipped');
      ck.check(phaseStatus('periodic-exact') === 'skipped', 'AUTO_LATTICE_PE', '格点密铺成立时 periodic-exact 阶段应 skipped');
    }
    if (verdict.code === 'tiles' && tilingCertInfo && densityCertInfo) {
      // 密铺证书与密度证书都为 100% 构造；允许不同构造，但都需合法
      ck.check(densityCertInfo.coveredCells === densityCertInfo.cellCount, 'VERDICT_TILES_DENSITY', 'verdict=tiles 时 density 证书应覆盖 100%');
    }
  }

  // ---- reference 比对（仅单骨牌 translations 且 fixture 可用） ----
  if (refCtx?.reference && latticeApplicable && (strategy === 'auto' || strategy === 'exact')) {
    const refEntry = (refCtx.reference.lattice || []).find(e => e.id === tiles[0].id);
    if (refEntry) {
      const exp = refEntry.expected;
      const ltPhase = phaseStatus('lattice-tiling');
      if (ltPhase === 'done') {
        ck.eq(lt.total, exp.tilingTotal, 'REF_LT_TOTAL', 'latticeTiling.total 与参考 HNF 数量');
        if (exp.tilingFound) {
          ck.check(lt.found === true, 'REF_LT_FOUND', `参考：存在格点密铺（${exp.tilingBaseCount}/${exp.tilingTotal} 个基），引擎未找到`);
          ck.check(tilingFound && tiling.method === 'lattice-tiling', 'REF_LT_METHOD', `参考：存在格点密铺，引擎 tiling.method 应为 lattice-tiling（实际 ${tiling.method}）`);
          if (lt.found) ck.check(lt.tested <= exp.tilingTotal, 'REF_LT_TESTED', 'latticeTiling.tested 不应超过 total');
        } else {
          ck.check(lt.found === false, 'REF_LT_NO_FOUND', '参考：不存在格点密铺，引擎却声称找到');
          ck.check(lt.provenNoLatticeTiling === true, 'REF_LT_PROVEN', '参考：不存在格点密铺，引擎应给出 provenNoLatticeTiling=true');
          ck.eq(lt.tested, exp.tilingTotal, 'REF_LT_TESTED', 'latticeTiling.tested 应等于 total');
        }
      } else if (ltPhase === 'skipped') {
        ck.fail('REF_LT_SKIPPED', '参考：auto/exact 策略下单骨牌 translations 的 lattice-tiling 阶段不应 skipped');
      }
      const lpPhase = phaseStatus('lattice-packing');
      if (lpPhase === 'done') {
        if (exp.packingFound) {
          ck.check(lp.found === true, 'REF_LP_FOUND', `参考：最小格点堆积 det=${exp.packingMinDet}，引擎未找到`);
          if (lp.found) {
            ck.eq(lp.det, exp.packingMinDet, 'REF_LP_DET', `latticePacking.det 应为参考最小行列式 ${exp.packingMinDet}`);
            ck.near(lp.densityPct, exp.packingDensityPct, 0.001, 'REF_LP_DENSITY', 'latticePacking.densityPct 与参考');
            if (lp.provenOptimal !== true) {
              ck.fail('REF_LP_OPT', '参考已证明该 det 最小，latticePacking.provenOptimal 应为 true');
            }
            if (exp.packingMinPeriodBox && lp.basis && validHNF(lp.basis)) {
              const P = axisPeriods(lp.basis);
              const refP = exp.packingMinPeriodBox;
              if (P[0] * P[1] * P[2] > refP[0] * refP[1] * refP[2]) {
                ck.warn('LP_PERIODBOX_PREF', `引擎所选基的轴周期盒 ${P} 大于同 det 下最小 pqr ${refP}（SPEC 仅要求“优先”）`);
              }
            }
          }
        } else {
          ck.check(lp.found === false, 'REF_LP_NO_FOUND', '参考：searchMaxDet 内无格点堆积，引擎却声称找到');
        }
      } else if (lpPhase === 'skipped') {
        if (!lt.found) ck.fail('REF_LP_SKIPPED', '参考：单骨牌 translations 未找到格点密铺时 lattice-packing 阶段不应 skipped');
      } else {
        ck.fail('REF_LP_PHASE', `参考：lattice-packing 阶段状态为 ${lpPhase}，未完成（auto/exact 应完成格点穷举）`);
      }
      if (exp.packingFound && lim.latticeMaxDet !== undefined) {
        ck.eq(lim.latticeMaxDet, refEntry.maxDet, 'REF_MAXDET', 'limits.latticeMaxDet 与参考 maxDet');
      }
    }
  }

  return { tiles, tilingFound, densityPercent, phaseMap };
}

// ============================================================================
// 6. 结果级验证：finite
// ============================================================================

function validateFinite(result, request, sc, events, ck, refCtx) {
  const params = request?.params ?? {};
  const label = 'result';
  ck.eq(result.kind, 'finite', 'KIND', 'result.kind');
  const box = parseVec(result.box);
  if (!box || box.some(v => v < 1 || v > 16)) { ck.fail('BOX', `result.box 非法 ${JSON.stringify(result.box)}`); return; }
  if (params.box) ck.eq(result.box, params.box, 'BOX_ECHO', 'result.box');
  const boxCells = box[0] * box[1] * box[2];
  ck.check(boxCells <= 2048, 'BOX_CELLS', `boxCells=${boxCells} 超过 2048（输入校验应拒绝）`);
  ck.eq(result.boxCells, boxCells, 'BOXCELLS', 'result.boxCells');
  const symmetry = result.symmetry;
  ck.check(SYMMETRIES.has(symmetry), 'SYMMETRY', `result.symmetry=${JSON.stringify(symmetry)}`);
  if (params.symmetry !== undefined) ck.eq(symmetry, params.symmetry, 'SYMMETRY_ECHO', 'result.symmetry');
  const objective = result.objective;
  ck.check(objective === 'tiling' || objective === 'max-coverage', 'OBJECTIVE', `result.objective=${JSON.stringify(objective)}`);
  if (params.objective !== undefined) ck.eq(objective, params.objective, 'OBJECTIVE_ECHO', 'result.objective');
  const strategy = result.strategy;
  ck.check(STRATEGIES.has(strategy), 'STRATEGY', `result.strategy=${JSON.stringify(strategy)}`);
  if (params.strategy !== undefined) ck.eq(strategy, params.strategy, 'STRATEGY_ECHO', 'result.strategy');

  // tiles
  if (!Array.isArray(result.tiles) || result.tiles.length < 1 || result.tiles.length > 4) {
    ck.fail('TILES', `result.tiles 数量非法: ${result.tiles?.length}`);
  }
  const reqTiles = Array.isArray(params.tiles) ? params.tiles : null;
  if (reqTiles && reqTiles.length !== result.tiles.length) ck.fail('TILES_COUNT', `result.tiles 数量 ${result.tiles.length} ≠ 请求 ${reqTiles.length}`);
  const refCanon = refCtx?.reference?.canonical || [];
  const refById = new Map(refCanon.map(c => [c.id, c.expected]));
  const tiles = [];
  for (let i = 0; i < result.tiles.length; i++) {
    const rt = reqTiles?.[i] ?? null;
    let refExpected = null;
    const refC = refCanon.find(c => c.id === rt?.id);
    if (refC && rt && cellsKey(normalizeCells(refC.cubes)) === cellsKey(normalizeCells(rt.cubes))) refExpected = refC.expected;
    validateTileStats(result.tiles[i], rt, ck, `result.tiles[${i}]`, refExpected);
    const norm = parseCells(result.tiles[i]?.normalized);
    if (norm) tiles.push({ id: result.tiles[i].id, cells: sortCells(norm), volume: result.tiles[i].volume ?? norm.length });
  }
  if (tiles.length !== result.tiles.length) { ck.fail('TILES_NORM', 'result.tiles[].normalized 不可用'); return; }

  // phases / trace
  const phaseMap = validatePhases(result, FIN_PHASES, ck, 'result');
  validateTrace(result.trace, ck, 'result');
  const phaseStatus = id => phaseMap.get(id)?.status;

  // limits
  const lim = result.limits || {};
  validateStatsElapsed(result, lim, sc?.wallMs, ck, 'result');
  const k = tiles.length;
  const reqMin = Array.isArray(params.minCounts) ? params.minCounts : (Array.isArray(lim.minCounts) ? lim.minCounts : new Array(k).fill(0));
  const reqMax = Array.isArray(params.maxCounts) ? params.maxCounts : (Array.isArray(lim.maxCounts) ? lim.maxCounts : new Array(k).fill(null));
  const reqAll = params.requireAllTypes !== undefined ? params.requireAllTypes === true : lim.requireAllTypes === true;
  if (request) {
    ck.eq(lim.timeMs, params.timeMs ?? 15000, 'LIMITS_TIME_ECHO', 'limits.timeMs');
    ck.eq(lim.threads, params.threads ?? Math.min(8, os.cpus().length), 'LIMITS_THREADS_ECHO', 'limits.threads');
    const effMinEcho = reqMin.map((v, i) => Math.max(v ?? 0, reqAll ? 1 : 0));
    ck.check(JSON.stringify(lim.minCounts) === JSON.stringify(reqMin) || JSON.stringify(lim.minCounts) === JSON.stringify(effMinEcho), 'LIMITS_MINCOUNTS', `limits.minCounts 应回显请求 minCounts ${JSON.stringify(reqMin)}（或 requireAllTypes 提升后的 ${JSON.stringify(effMinEcho)}），实际 ${JSON.stringify(lim.minCounts)}`);
    ck.eq(lim.maxCounts, reqMax, 'LIMITS_MAXCOUNTS', 'limits.maxCounts');
    ck.eq(lim.requireAllTypes, reqAll, 'LIMITS_REQUIREALL', 'limits.requireAllTypes');
  }
  const minCounts = reqMin.map((v, i) => Math.max(v ?? 0, reqAll ? 1 : 0));
  const maxCounts = reqMax.map(v => (v === undefined ? null : v));

  // verdict
  const verdict = result.verdict || {};
  validateVerdict(verdict, FIN_VERDICTS, ck, 'result.verdict');
  const code = verdict.code;

  // proof first (for verdict checks)
  const proof = result.proof;
  if (!proof || typeof proof !== 'object') {
    ck.fail('PROOF_MISSING', 'result.proof 缺失');
  } else {
    ck.isBool(proof.exhaustive, 'PROOF_EXHAUSTIVE', 'proof.exhaustive');
    ck.isBool(proof.optimal, 'PROOF_OPTIMAL', 'proof.optimal');
    ck.isBool(proof.timedOut, 'PROOF_TIMEDOUT', 'proof.timedOut');
    ck.isBool(proof.searchCompleted, 'PROOF_SEARCHCOMPLETED', 'proof.searchCompleted');
    ck.check(proof.exhaustive === proof.searchCompleted, 'PROOF_EXH_EQ', 'proof.exhaustive 应等于 proof.searchCompleted');
    ck.check(!(proof.exhaustive && proof.timedOut), 'PROOF_TL', 'exhaustive=true 时 timedOut 应为 false');
    for (const key of ['nodes', 'leaves', 'pruned', 'placements', 'elapsedInSearchMs']) {
      ck.check(typeof proof[key] === 'number' && Number.isFinite(proof[key]) && proof[key] >= 0, 'PROOF_NUM', `proof.${key}=${JSON.stringify(proof[key])} 应为非负数`);
    }
    ck.check(typeof proof.lowerBound === 'number' && typeof proof.upperBound === 'number', 'PROOF_BOUNDS', 'proof.lowerBound/upperBound 应为数字');
    ck.check(proof.lowerBound <= proof.upperBound, 'PROOF_BOUNDS_ORDER', `proof.lowerBound=${proof.lowerBound} > upperBound=${proof.upperBound}`);
    ck.isStr(proof.summary, 'PROOF_SUMMARY', 'proof.summary');
    ck.check(proof.necessaryCondition === null || typeof proof.necessaryCondition === 'string', 'PROOF_NEC', 'proof.necessaryCondition 应为 null 或字符串');
    const expectedOptimal = (strategy !== 'heuristic') && proof.exhaustive === true;
    ck.eq(proof.optimal, expectedOptimal, 'PROOF_OPTIMAL_CONSIST', `proof.optimal 应为 (strategy 含精确搜索 && exhaustive) = ${expectedOptimal}`);
  }

  // solution
  const sol = result.solution;
  if (!sol || typeof sol !== 'object') { ck.fail('SOLUTION_MISSING', 'result.solution 缺失'); return; }
  ck.isBool(sol.found, 'SOL_FOUND', 'solution.found');
  ck.isBool(sol.coversAll, 'SOL_COVERSALL', 'solution.coversAll');
  ck.eq(sol.boxCells, boxCells, 'SOL_BOXCELLS', 'solution.boxCells');
  const countsZero = new Array(k).fill(0);
  let certInfo = null;
  if (sol.certificate) {
    certInfo = validateCertificate(sol.certificate, tiles, symmetry, ck, 'solution.certificate');
    if (certInfo) {
      ck.eq(certInfo.box, box, 'SOL_CERT_BOX', 'solution.certificate.box 与 result.box');
      ck.eq(sol.coveredCells, certInfo.coveredCells, 'SOL_COVERED', 'solution.coveredCells 与证书');
      ck.eq(sol.coversAll, certInfo.coveredCells === boxCells, 'SOL_COVERSALL_CERT', 'solution.coversAll 与证书覆盖');
      ck.eq(sol.coversAll, sol.coveredCells === boxCells, 'SOL_COVERSALL', 'solution.coversAll === (coveredCells===boxCells)');
      ck.near(sol.densityPct, 100 * sol.coveredCells / boxCells, PCT_TOL, 'SOL_DENSITY', 'solution.densityPct');
      ck.eq(sol.counts, certInfo.counts, 'SOL_COUNTS', 'solution.counts 与证书件数');
      // 显示与证书一致（有限盒：同一组 pieces）
      if (sol.display) {
        const dinfo = validateDisplay(sol.display, {
          tiles, symmetry, periodic: false, expectSize: box, expectCellCount: boxCells,
          expectCoveredCount: sol.coveredCells,
        }, ck, 'solution.display');
        if (dinfo) {
          ck.eq(dinfo.counts, certInfo.counts, 'SOL_DISPLAY_COUNTS', 'solution.display 各类型件数与证书');
          ck.eq(dinfo.pieces.length, certInfo.pieces.length, 'SOL_DISPLAY_PIECES', 'solution.display 件数与证书');
          const certKeys = certInfo.pieces.map(p => p.key).sort();
          const dispKeys = dinfo.pieces.map(p => p.key).sort();
          ck.eq(dispKeys, certKeys, 'SOL_DISPLAY_CERT', 'solution.display 的格集合应与证书逐块一致');
        }
      } else {
        ck.fail('SOL_DISPLAY', 'solution.display 缺失');
      }
    }
  } else {
    // 无放置：允许 certificate=null
    ck.eq(sol.coveredCells, 0, 'SOL_COVERED_EMPTY', '无证书时 coveredCells 应为 0');
    ck.eq(sol.coversAll, false, 'SOL_COVERSALL_EMPTY', '无证书时 coversAll 应为 false');
    ck.check(sol.counts === undefined || JSON.stringify(sol.counts) === JSON.stringify(countsZero), 'SOL_COUNTS_EMPTY', `无证书时 counts 应为全 0，实际 ${JSON.stringify(sol.counts)}`);
    if (sol.display) {
      const dinfo = validateDisplay(sol.display, { tiles, symmetry, periodic: false, expectSize: box, expectCellCount: boxCells, expectCoveredCount: 0 }, ck, 'solution.display');
      if (dinfo) ck.eq(dinfo.pieces.length, 0, 'SOL_DISPLAY_EMPTY', '无解时 display.pieces 应为空');
    }
  }
  if (!sol.certificate) ck.check(sol.coveredCells === 0, 'SOL_NO_CERT_COVERED', '无证书但 coveredCells > 0');
  ck.check(sol.display !== null && sol.display !== undefined, 'SOL_DISPLAY_REQ', 'solution.display 应始终给出（无解时为空 pieces）');
  // found 语义
  if (objective === 'tiling') {
    ck.eq(sol.found, sol.coversAll, 'SOL_FOUND_TILING', 'tiling 目标：solution.found 应等于 coversAll');
  } else {
    ck.eq(sol.found, sol.coveredCells > 0, 'SOL_FOUND_MAXCOV', 'max-coverage 目标：solution.found 应等于 (coveredCells>0)');
  }
  // 数量约束（最终解必须满足 min/max；requireAllTypes 已折算进 minCounts）
  // 例外（经 lead 确认）：tiling 目标未找到密铺时返回的是“最佳部分填充/展示”，
  // 若 minCounts 约束下已无可行解，该展示可能不满足 minCounts；此时只记 WARN（maxCounts 仍强制）。
  const finalCounts = certInfo ? certInfo.counts : countsZero;
  const partialTilingDisplay = objective === 'tiling' && sol.coversAll !== true;
  for (let i = 0; i < k; i++) {
    if (maxCounts[i] !== null && maxCounts[i] !== undefined) {
      ck.check(finalCounts[i] <= maxCounts[i], 'SOL_MAXCOUNT', `类型 ${i} 件数 ${finalCounts[i]} 超过 maxCounts[${i}]=${maxCounts[i]}`);
    }
    if (finalCounts[i] < minCounts[i]) {
      if (partialTilingDisplay) {
        ck.warn('SOL_MINCOUNT_PARTIAL', `tiling 未找到密铺，部分填充展示的类型 ${i} 件数 ${finalCounts[i]} 少于 minCounts[${i}]=${minCounts[i]}（按展示处理，不视为失败）`);
      } else {
        ck.fail('SOL_MINCOUNT', `类型 ${i} 件数 ${finalCounts[i]} 少于 minCounts[${i}]=${minCounts[i]}（含 requireAllTypes）`);
      }
    }
  }
  // bestPacking 预留字段
  ck.check(result.bestPacking === null || result.bestPacking === undefined, 'BESTPACKING', 'bestPacking 应为 null');

  // verdict 与证明一致性
  if (code === 'tiling_found') {
    ck.check(objective === 'tiling' && sol.coversAll === true, 'VERDICT_TF', 'tiling_found 要求 objective=tiling 且 solution 覆盖全盒');
    ck.check(verdict.proven === true, 'VERDICT_TF_P', 'tiling_found 应 proven=true');
  } else if (code === 'tiling_impossible') {
    ck.check(objective === 'tiling' && sol.coversAll === false, 'VERDICT_TI', 'tiling_impossible 要求 objective=tiling 且未覆盖全盒');
    ck.check(proof && (proof.exhaustive === true || (typeof proof.necessaryCondition === 'string' && proof.necessaryCondition.length > 0)), 'VERDICT_TI_PROOF', 'tiling_impossible 要求 exhaustive=true 或 necessaryCondition 非空');
  } else if (code === 'no_tiling_found') {
    ck.check(objective === 'tiling' && sol.coversAll === false, 'VERDICT_NTF', 'no_tiling_found 要求 objective=tiling 且未覆盖全盒');
    ck.check(!(proof && (proof.exhaustive === true || (typeof proof.necessaryCondition === 'string' && proof.necessaryCondition.length > 0))), 'VERDICT_NTF_PROOF', 'no_tiling_found 时不应已有严格证明');
    ck.check(proof && proof.optimal === false, 'VERDICT_NTF_OPT', 'no_tiling_found 时 proof.optimal 应为 false');
  } else if (code === 'optimal_packing') {
    ck.check(objective === 'max-coverage', 'VERDICT_OP', 'optimal_packing 要求 objective=max-coverage');
    ck.check(proof && (proof.exhaustive === true || sol.coversAll === true), 'VERDICT_OP_PROOF', 'optimal_packing 要求 exhaustive=true（或已覆盖全盒）');
  } else if (code === 'best_packing_found') {
    ck.check(objective === 'max-coverage', 'VERDICT_BP', 'best_packing_found 要求 objective=max-coverage');
    ck.check(verdict.proven === false, 'VERDICT_BP_P', 'best_packing_found 应 proven=false');
    ck.check(!(proof && proof.exhaustive === true), 'VERDICT_BP_EXH', 'best_packing_found 不应在 exhaustive=true 时出现');
  }
  if (proof) {
    if (objective === 'max-coverage' && proof.exhaustive === true) {
      ck.eq(code, 'optimal_packing', 'VERDICT_EXH', 'max-coverage 且 exhaustive=true 时 verdict 应为 optimal_packing');
      ck.eq(proof.lowerBound, sol.coveredCells, 'PROOF_LB', 'exhaustive max-coverage：lowerBound 应等于 coveredCells');
      ck.eq(proof.upperBound, sol.coveredCells, 'PROOF_UB', 'exhaustive max-coverage：upperBound 应等于 coveredCells');
    } else if (objective === 'max-coverage') {
      ck.check(proof.upperBound >= sol.coveredCells, 'PROOF_UB', `proof.upperBound=${proof.upperBound} 不应小于已构造 coveredCells=${sol.coveredCells}`);
    }
    if (objective === 'tiling' && proof.exhaustive === true && sol.coversAll === true) {
      ck.eq(proof.upperBound, boxCells, 'PROOF_UB_TILING', '密铺时 upperBound 应为 boxCells');
      ck.eq(proof.lowerBound, boxCells, 'PROOF_LB_TILING', '密铺时 lowerBound 应为 boxCells');
    }
    ck.check(proof.lowerBound <= sol.coveredCells, 'PROOF_LB2', `proof.lowerBound=${proof.lowerBound} 不应大于已构造 coveredCells=${sol.coveredCells}`);
    ck.check(proof.upperBound >= sol.coveredCells, 'PROOF_UB2', `proof.upperBound=${proof.upperBound} 不应小于已构造 coveredCells=${sol.coveredCells}`);
    // 策略与 phases
    if (strategy === 'heuristic') {
      ck.check(phaseStatus('exact') === 'skipped', 'HEUR_EXACT_PHASE', `heuristic 策略要求 exact 阶段 skipped，实际 ${phaseStatus('exact')}`);
      ck.check(proof.exhaustive === false && proof.optimal === false, 'HEUR_PROOF', 'heuristic 策略要求 exhaustive=false 且 optimal=false');
      ck.check(code !== 'optimal_packing', 'HEUR_OPT', 'heuristic 策略不得给出 optimal_packing');
      if (code === 'tiling_impossible') {
        ck.check(typeof proof.necessaryCondition === 'string' && proof.necessaryCondition.length > 0, 'HEUR_NEC', 'heuristic 策略下 tiling_impossible 仅可由 necessaryCondition 严格证明');
      }
    }
    if (strategy === 'exact') {
      ck.check(phaseStatus('heuristic') === 'skipped', 'EXACT_HEUR_PHASE', `exact 策略要求 heuristic 阶段 skipped，实际 ${phaseStatus('heuristic')}`);
    }
    if (code === 'tiling_impossible' && proof.exhaustive === false) {
      ck.check(typeof proof.necessaryCondition === 'string' && proof.necessaryCondition.length > 0, 'TI_NEC', 'exhaustive=false 的 tiling_impossible 需要 necessaryCondition');
    }
  }
  // heuristic 策略时 limits 的 requireAllTypes 等已校验

  // ---- reference 比对 ----
  if (refCtx?.reference && sc?.refCaseId) {
    const refCase = (refCtx.reference.finite || []).find(c => c.id === sc.refCaseId);
    if (refCase) {
      const exp = refCase.expected;
      // 确保场景与 fixture 一致
      const sameBox = JSON.stringify(refCase.box) === JSON.stringify(result.box);
      const sameSym = refCase.symmetry === result.symmetry;
      if (!sameBox || !sameSym) {
        ck.fail('REF_SETUP', `场景与参考用例不一致（box/symmetry）: ${sc.refCaseId}`);
      } else {
        if (objective === 'tiling') {
          if (exp.tilingPossible) {
            ck.check(sol.coversAll === true, 'REF_FINITE_TILING', `参考：存在满足约束的完全密铺（maxCovered ${exp.maxCovered}/${exp.boxCells}），引擎未找到（verdict=${code}, covered=${sol.coveredCells}）`);
            ck.eq(code, 'tiling_found', 'REF_FINITE_VERDICT', '参考：存在密铺，verdict 应为 tiling_found');
          } else {
            ck.check(sol.coversAll === false, 'REF_FINITE_NO_TILING', `参考：不存在完全密铺，引擎却覆盖全盒`);
            ck.eq(code, 'tiling_impossible', 'REF_FINITE_VERDICT', '参考：不存在密铺，verdict 应为 tiling_impossible');
            if (exp.maxCovered !== null && exp.maxCovered !== undefined) {
              ck.check(sol.coveredCells <= exp.maxCovered, 'REF_FINITE_COVER', `参考最大覆盖 ${exp.maxCovered}，引擎部分填充 ${sol.coveredCells} 超出`);
            } else if (exp.volumeOnly) {
              const hasNec = typeof proof?.necessaryCondition === 'string' && proof.necessaryCondition.length > 0;
              ck.check(hasNec || proof?.exhaustive === true, 'REF_FINITE_VOLUME', `参考：体积必要条件直接判否（${exp.tilingImpossibleReason}），引擎应以 necessaryCondition 或 exhaustive 给出严格否定（verdict=${code}）`);
            }
          }
        } else {
          ck.eq(sol.coveredCells, exp.maxCovered, 'REF_FINITE_OPT', `参考独立精确最优覆盖 ${exp.maxCovered}，引擎 ${sol.coveredCells}`);
          if (sol.coveredCells === exp.maxCovered) {
            if (proof && proof.exhaustive === true) {
              ck.eq(code, 'optimal_packing', 'REF_FINITE_VERDICT', '参考最优已证；引擎 exhaustive 时 verdict 应为 optimal_packing');
            } else {
              ck.warn('REF_FINITE_NOT_PROVEN', `引擎覆盖=${exp.maxCovered} 与参考最优一致，但未声称穷尽（verdict=${code}, exhaustive=${proof?.exhaustive}）`);
            }
          }
        }
      }
    }
  }
  return { tiles, box, boxCells, phaseMap, code, covered: sol.coveredCells, objective, strategy };
}

// ============================================================================
// 7. 事件流验证（phase/trace/progress/result/error）
// ============================================================================

function validateEventStream(out, sc, ck) {
  const { events, parseErrors, exitCode, signal, timedOut, stderr } = out;
  if (parseErrors.length) {
    ck.fail('EV_PARSE', `stdout 有 ${parseErrors.length} 行不是合法 JSON（首条: ${parseErrors[0]}）`);
  }
  if (timedOut) ck.fail('EV_TIMEOUT', '引擎进程被硬超时终止（未在 timeMs+8000ms 内退出）');
  const resultEvents = events.filter(e => e.type === 'result');
  const errorEvents = events.filter(e => e.type === 'error');
  const progressEvents = events.filter(e => e.type === 'progress');
  if (sc.expectError) {
    ck.check(errorEvents.length >= 1, 'EV_ERROR_MISSING', `非法输入应输出 error 事件（实际 events: ${events.map(e => e.type).join(',')}）`);
    if (errorEvents.length) {
      ck.eq(errorEvents[0].code, 'INVALID_INPUT', 'EV_ERROR_CODE', 'error.code');
      ck.check(typeof errorEvents[0].message === 'string' && errorEvents[0].message.length > 0, 'EV_ERROR_MSG', 'error.message 应为非空字符串');
    }
    ck.check(resultEvents.length === 0, 'EV_ERROR_RESULT', '非法输入不应输出 result 事件');
    ck.check(exitCode !== 0, 'EV_ERROR_EXIT', `非法输入应以非 0 退出（实际 exitCode=${exitCode}）`);
    ck.check(signal === null, 'EV_ERROR_SIGNAL', `非法输入不应被信号终止（signal=${signal}）`);
    return { result: null, events };
  }
  ck.eq(errorEvents.length, 0, 'EV_UNEXPECTED_ERROR', `合法请求不应输出 error 事件（${errorEvents.map(e => `${e.code}: ${e.message}`).join('; ')}）`);
  ck.eq(resultEvents.length, 1, 'EV_RESULT_COUNT', `应恰好一个 result 事件，实际 ${resultEvents.length}`);
  ck.eq(exitCode, 0, 'EV_EXIT', `合法请求应 exit code 0（实际 ${exitCode}, signal=${signal}）`);
  ck.check(signal === null, 'EV_SIGNAL', `合法请求不应被信号终止（signal=${signal}）`);
  if (resultEvents.length) {
    const idx = events.lastIndexOf(resultEvents[0]);
    if (idx !== events.length - 1) {
      const after = events.slice(idx + 1).map(e => e.type);
      ck.warn('EV_AFTER_RESULT', `result 事件后还有 ${after.length} 个事件: ${after.join(',')}`);
    }
  }
  // phase / trace / progress 事件结构
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!ev || typeof ev.type !== 'string') { ck.fail('EV_ITEM', `事件 #${i} 缺少 type`); continue; }
    if (ev.type === 'phase') {
      ck.check(PHASE_STATUS.has(ev.status), 'EV_PHASE_STATUS', `事件 #${i} phase.status=${JSON.stringify(ev.status)} 非法`);
      ck.isStr(ev.id, 'EV_PHASE_ID', `事件 #${i} phase.id`);
    } else if (ev.type === 'trace') {
      ck.check(TRACE_LEVELS.has(ev.level), 'EV_TRACE_LEVEL', `事件 #${i} trace.level=${JSON.stringify(ev.level)}`);
      ck.isStr(ev.text, 'EV_TRACE_TEXT', `事件 #${i} trace.text`);
    } else if (ev.type === 'progress') {
      ck.isStr(ev.phase, 'EV_PROGRESS_PHASE', `事件 #${i} progress.phase`);
      ck.check(typeof ev.elapsedMs === 'number' && ev.elapsedMs >= 0, 'EV_PROGRESS_ELAPSED', `事件 #${i} progress.elapsedMs`);
      if (ev.stats !== undefined) ck.check(ev.stats && typeof ev.stats === 'object', 'EV_PROGRESS_STATS', `事件 #${i} progress.stats 应为对象`);
      if (ev.stats && ev.stats.densityPct !== undefined) {
        ck.check(typeof ev.stats.densityPct === 'number' && ev.stats.densityPct >= 0 && ev.stats.densityPct <= 100.0001, 'EV_PROGRESS_DENSITY', `事件 #${i} progress.stats.densityPct=${ev.stats.densityPct}`);
      }
    } else if (ev.type === 'error') {
      ck.isStr(ev.code, 'EV_ERROR_CODE', `事件 #${i} error.code`);
      ck.isStr(ev.message, 'EV_ERROR_MESSAGE', `事件 #${i} error.message`);
    } else if (ev.type === 'result') {
      ck.check(ev.result && typeof ev.result === 'object', 'EV_RESULT_BODY', `事件 #${i} result.result 缺失`);
    }
  }
  return { result: resultEvents[0]?.result ?? null, events, progressEvents };
}

function validateProgressDisplays(events, result, symmetry, ck) {
  // 用最终 result.tiles 验证 progress 的 current/best DISPLAY（box，wrapped=true, periodic 依任务类型）
  if (!result || !Array.isArray(result.tiles)) return;
  const tiles = [];
  for (const t of result.tiles) {
    const norm = parseCells(t?.normalized);
    if (!norm) return;
    tiles.push({ id: t.id, cells: sortCells(norm), volume: t.volume ?? norm.length });
  }
  const periodic = result.kind === 'infinite';
  const seenKeys = new Set();
  let checked = 0;
  let invalid = 0;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.type !== 'progress') continue;
    for (const field of ['current', 'best']) {
      const d = ev[field];
      if (d === null || d === undefined) continue;
      let key;
      try { key = JSON.stringify(d); } catch { key = null; }
      if (key && seenKeys.has(key)) continue;
      if (key) seenKeys.add(key);
      checked++;
      const ck2 = new Checker(`progress#${i}.${field}`);
      const info = validateDisplay(d, { tiles, symmetry, periodic }, ck2, `progress#${i}.${field}`);
      if (info) {
        // stats 中声明的 best 覆盖数若存在，需与 best display 一致
        if (field === 'best' && ev.stats && typeof ev.stats.bestCovered === 'number') {
          ck2.eq(info.coveredCount, ev.stats.bestCovered, 'PROGRESS_BESTCOVERED', `progress#${i}.stats.bestCovered 与 best.coveredCount`);
        }
      }
      if (ck2.failures.length) {
        invalid++;
        for (const f of ck2.failures.slice(0, 3)) ck.fail('PROGRESS_DISPLAY', `progress#${i}.${field}: [${f.code}] ${f.msg}`);
        if (ck2.failures.length > 3) ck.fail('PROGRESS_DISPLAY', `progress#${i}.${field}: 另有 ${ck2.failures.length - 3} 条错误`);
      }
    }
  }
  // 通过时不额外产生 WARN；validateProgressDisplays 的失败会记录为 PROGRESS_DISPLAY
}

// ============================================================================
// 8. 引擎调用
// ============================================================================

function runEngine(request, enginePath, hardTimeoutMs) {
  return new Promise(resolve => {
    const started = Date.now();
    let child;
    try {
      child = spawn(enginePath, ['run'], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ spawnError: String(e), events: [], parseErrors: [], exitCode: null, signal: null, timedOut: false, stderr: '', wallMs: 0 });
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let done = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
    }, hardTimeoutMs);
    child.stdout.on('data', d => { stdout += d.toString('utf8'); });
    child.stderr.on('data', d => { stderr += d.toString('utf8'); });
    child.on('error', e => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ spawnError: String(e), events: [], parseErrors: [], exitCode: null, signal: null, timedOut, stderr, wallMs: Date.now() - started });
    });
    child.on('close', (exitCode, signal) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const events = [];
      const parseErrors = [];
      const lines = stdout.split(/\r?\n/).filter(l => l.trim().length > 0);
      for (const line of lines) {
        try {
          const ev = JSON.parse(line);
          if (!ev || typeof ev !== 'object') parseErrors.push(line.slice(0, 200));
          else events.push(ev);
        } catch {
          parseErrors.push(line.slice(0, 200));
        }
      }
      resolve({ events, parseErrors, exitCode, signal, timedOut, stderr, wallMs: Date.now() - started, stdout });
    });
    try {
      child.stdin.write(JSON.stringify(request));
      child.stdin.end();
    } catch { /* ignore */ }
  });
}

// ============================================================================
// 9. 场景定义
// ============================================================================

function loadPresets() {
  const data = JSON.parse(fs.readFileSync(PRESETS_PATH, 'utf8'));
  return { data, presets: data.presets, byId: Object.fromEntries(data.presets.map(p => [p.id, p])) };
}
function tileInput(p) {
  return { id: p.id, name: p.name, cubes: p.cubes.map(c => [c[0], c[1], c[2]]) };
}
function presetCubes(p) { return p.cubes.map(c => [c[0], c[1], c[2]]); }

function buildScenarios(presets, byId, reference) {
  const scenarios = [];
  const push = s => scenarios.push(s);

  // ---------- canonicalize: 全部预设 ----------
  for (const p of presets) {
    push({
      suite: 'canonicalize', id: `canon-preset-${p.id}`, expectError: false,
      request: { kind: 'canonicalize', params: { cubes: presetCubes(p) } },
      presetId: p.id, expectedCubes: presetCubes(p),
      hardTimeoutMs: 5000, referenceRequired: true,
    });
  }
  // 平移/负坐标/镜像变换后的规范化一致性
  const shift = (cubes, d) => cubes.map(c => [c[0] + d[0], c[1] + d[1], c[2] + d[2]]);
  const mirrorX = cubes => cubes.map(c => [-c[0], c[1], c[2]]);
  if (byId.notched11) {
    push({
      suite: 'canonicalize', id: 'canon-translated-notched11', expectError: false,
      request: { kind: 'canonicalize', params: { cubes: shift(byId.notched11.cubes, [7, -5, 11]) } },
      expectedCubes: shift(byId.notched11.cubes, [7, -5, 11]), hardTimeoutMs: 5000,
    });
  }
  if (byId.chiral7) {
    push({
      suite: 'canonicalize', id: 'canon-mirrored-chiral7', expectError: false,
      request: { kind: 'canonicalize', params: { cubes: mirrorX(byId.chiral7.cubes) } },
      expectedCubes: mirrorX(byId.chiral7.cubes), hardTimeoutMs: 5000,
    });
    push({
      suite: 'canonicalize', id: 'canon-rotated-chiral7', expectError: false,
      request: { kind: 'canonicalize', params: { cubes: mirrorX(byId.chiral7.cubes).map(c => [c[1], c[2], c[0]]) } },
      expectedCubes: mirrorX(byId.chiral7.cubes).map(c => [c[1], c[2], c[0]]), hardTimeoutMs: 5000,
    });
  }
  if (byId.cross7) {
    push({
      suite: 'canonicalize', id: 'canon-negative-cross7', expectError: false,
      request: { kind: 'canonicalize', params: { cubes: presetCubes(byId.cross7) } },
      expectedCubes: presetCubes(byId.cross7), hardTimeoutMs: 5000,
    });
  }
  // 非法 canonicalize
  const invalidCanon = [
    ['canon-invalid-disconnected', [[0, 0, 0], [2, 0, 0]]],
    ['canon-invalid-duplicate', [[0, 0, 0], [0, 0, 0]]],
    ['canon-invalid-empty', []],
    ['canon-invalid-too-many', Array.from({ length: 65 }, (_, i) => [0, 0, i])],
    ['canon-invalid-noninteger', [[0, 0, 0], [1.5, 0, 0]]],
    ['canon-invalid-short-tuple', [[0, 0], [1, 0, 0]]],
    ['canon-invalid-bbox25', Array.from({ length: 25 }, (_, i) => [i, 0, 0])],
    ['canon-invalid-diagonal-only', [[0, 0, 0], [1, 1, 0]]],
  ];
  for (const [id, cubes] of invalidCanon) {
    push({
      suite: 'invalid', id, expectError: true, hardTimeoutMs: 5000,
      request: { kind: 'canonicalize', params: { cubes } },
    });
  }

  // ---------- infinite ----------
  const inf = (id, tileIds, opts = {}) => {
    const tiles = tileIds.map(tid => tileInput(byId[tid]));
    const params = {
      tiles, symmetry: opts.symmetry ?? 'full', strategy: opts.strategy ?? 'auto',
      timeMs: opts.timeMs ?? 5000, threads: opts.threads ?? 4, seed: 20261111,
      periodBudget: opts.periodBudget ?? 512, heuristicBudget: opts.heuristicBudget ?? 512,
    };
    if (opts.requireAllTypes !== undefined) params.requireAllTypes = opts.requireAllTypes;
    push({
      suite: 'infinite', id, expectError: false,
      request: { kind: 'infinite', params },
      psetId: tileIds.length === 1 ? tileIds[0] : null,
      presetId: tileIds.length === 1 ? tileIds[0] : null,
      heavy: opts.heavy ?? false,
      expectedLatticeApplicable: tileIds.length === 1 && params.symmetry === 'translations',
      desc: opts.desc,
      hardTimeoutMs: params.timeMs + 8000,
    });
  };
  // 单骨牌 translations auto：格点密铺/最优堆积参考（快速结束）
  inf('inf-single-trans-auto', ['single'], { symmetry: 'translations', timeMs: 3000, desc: '单立方·仅平移·格点密铺 det=1' });
  inf('inf-domino-trans-auto', ['domino'], { symmetry: 'translations', timeMs: 3000, desc: '双联·仅平移·格点密铺 det=2' });
  inf('inf-ltromino-trans-auto', ['l-tromino'], { symmetry: 'translations', timeMs: 3000, desc: 'L 三联·仅平移·存在 3 个格点密铺基（正确约化关键用例）' });
  inf('inf-pprism10-trans-auto', ['p-prism10'], { symmetry: 'translations', timeMs: 5000, desc: 'P 五连方柱·仅平移·格点密铺（轴周期 5×5×2，5 块显示）' });
  inf('inf-notched11-trans-auto', ['notched11'], { symmetry: 'translations', timeMs: 6000, desc: '11 联缺角·仅平移·格点密铺（11×11×11 显示，121 块）' });
  inf('inf-chiral7-trans-auto', ['chiral7'], { symmetry: 'translations', timeMs: 4000, desc: '手性 7 联·仅平移·格点密铺（7×7×7 显示）' });
  inf('inf-uprism10-trans-auto', ['u-prism10'], { symmetry: 'translations', timeMs: 6000, heavy: true, desc: 'U 五连方柱·无格点密铺·最优格点堆积 det=12 (83.33%)' });
  inf('inf-zigzag10-trans-auto', ['zigzag10'], { symmetry: 'translations', timeMs: 6000, heavy: true, desc: '回折阶梯·无格点密铺·最优格点堆积 det=12·P=12×12×4=576' });
  inf('inf-longarm11-trans-auto', ['longarm11'], { symmetry: 'translations', timeMs: 7000, heavy: true, desc: '长臂十字·无格点密铺·最优格点堆积 det=13 (84.62%)·P=13×13×13>1600 → lattice 回退显示' });
  // 单骨牌 full：infinite 通用验证
  inf('inf-cube8-full-auto', ['cube8'], { symmetry: 'full', timeMs: 4000, desc: '2×2×2 立方·full·auto（已知可密铺）' });
  inf('inf-pprism10-full-auto', ['p-prism10'], { symmetry: 'full', timeMs: 6000, heavy: true, desc: 'P 五连方柱·full·auto' });
  inf('inf-notched11-full-auto', ['notched11'], { symmetry: 'full', timeMs: 8000, heavy: true, desc: '11 联缺角·full·auto（无格点参考；验证结论标签与证书）' });
  inf('inf-longarm11-full-heuristic', ['longarm11'], { symmetry: 'full', strategy: 'heuristic', timeMs: 4000, heavy: true, desc: '11 联长臂十字·full·heuristic（不得给出穷举结论）' });
  inf('inf-zigzag10-full-exact', ['zigzag10'], { symmetry: 'full', strategy: 'exact', timeMs: 6000, heavy: true, desc: '10 联回折阶梯·full·exact（周期精确 + 启发式收尾）' });
  inf('inf-longarm11-rotations-exact', ['longarm11'], { symmetry: 'rotations', strategy: 'exact', timeMs: 9000, heavy: true, desc: '11 联长臂十字·rotations·exact（周期精确 + 启发式；验证时间预算内未穷尽的 no_tiling_found/收尾）' });
  inf('inf-longarm11-rotations-auto-pb128', ['longarm11'], { symmetry: 'rotations', strategy: 'auto', timeMs: 5000, periodBudget: 128, heuristicBudget: 128, desc: '11 联长臂十字·rotations·auto·periodBudget=128（周期盒 35/35 完整穷举、无密铺 → no_periodic_tiling_found 触发）' });
  inf('inf-pprism10-trans-heuristic', ['p-prism10'], { symmetry: 'translations', strategy: 'heuristic', timeMs: 3000, desc: '仅平移但 heuristic 策略：格点阶段应 skipped、不得证否' });
  inf('inf-cross7-rotations-heuristic', ['cross7'], { symmetry: 'rotations', strategy: 'heuristic', timeMs: 3000, desc: '三维十字·rotations·heuristic' });
  // 多骨牌（组合）
  inf('inf-single-domino-full-auto', ['single', 'domino'], { symmetry: 'full', timeMs: 3000, desc: '组合[单立方,双联]·full·auto·requireAllTypes 默认 true' });
  inf('inf-ltromino-domino-full-auto', ['l-tromino', 'domino'], { symmetry: 'full', timeMs: 3000, desc: '组合[L三联,双联]·full·auto' });
  inf('inf-pprism10-single-full-auto-false', ['p-prism10', 'single'], { symmetry: 'full', timeMs: 4000, heavy: true, requireAllTypes: false, desc: '组合[P柱,单立方]·requireAllTypes=false' });
  inf('inf-uprism10-single-full-auto', ['u-prism10', 'single'], { symmetry: 'full', timeMs: 5000, heavy: true, requireAllTypes: true, desc: '组合[U柱,单立方]·requireAllTypes=true' });
  inf('inf-pprism10-domino-trans-exact', ['p-prism10', 'domino'], { symmetry: 'translations', strategy: 'exact', timeMs: 4000, heavy: true, desc: '组合[P柱,双联]·仅平移·exact（多骨牌无格点阶段）' });

  // ---------- finite: 参考用例 ----------
  const refFinite = reference?.finite || [];
  for (const fc of refFinite) {
    const objective = /-tiling$/.test(fc.id) ? 'tiling' : 'max-coverage';
    const tiles = fc.tiles.map(t => ({ id: t.id, name: byId[t.presetId]?.name ?? t.id, cubes: t.cubes.map(c => [...c]) }));
    const params = {
      box: [...fc.box], tiles, symmetry: fc.symmetry, objective,
      minCounts: [...fc.minCounts], maxCounts: fc.maxCounts.map(v => v),
      requireAllTypes: fc.requireAllTypes, strategy: 'exact', timeMs: 4000,
      threads: 4, seed: 20261111,
    };
    push({
      suite: 'finite', id: `fin-ref-${fc.id}`, expectError: false,
      request: { kind: 'finite', params }, refCaseId: fc.id,
      hardTimeoutMs: 4000 + 8000,
    });
  }
  // 一个 auto 策略参考用例（组合约束 + 自动策略）
  if (refFinite.find(c => c.id === 'f-3x3x2-single-domino-ltromino-min111')) {
    const fc = refFinite.find(c => c.id === 'f-3x3x2-single-domino-ltromino-min111');
    const tiles = fc.tiles.map(t => ({ id: t.id, name: byId[t.presetId]?.name ?? t.id, cubes: t.cubes.map(c => [...c]) }));
    push({
      suite: 'finite', id: 'fin-ref-auto-f-3x3x2-single-domino-ltromino-min111', expectError: false,
      request: { kind: 'finite', params: {
        box: [...fc.box], tiles, symmetry: fc.symmetry, objective: 'max-coverage',
        minCounts: [...fc.minCounts], maxCounts: fc.maxCounts.map(v => v), requireAllTypes: fc.requireAllTypes,
        strategy: 'auto', timeMs: 4000, threads: 4, seed: 20261111,
      } },
      refCaseId: fc.id, hardTimeoutMs: 4000 + 8000,
    });
  }
  // 有限空间通用场景（无参考；验证一致性）
  const fin = (id, tileIds, opts) => {
    const tiles = tileIds.map(tid => tileInput(byId[tid]));
    const k = tiles.length;
    const params = {
      box: [...opts.box], tiles, symmetry: opts.symmetry ?? 'full', objective: opts.objective ?? 'max-coverage',
      minCounts: opts.minCounts ?? new Array(k).fill(0),
      maxCounts: opts.maxCounts ?? new Array(k).fill(null),
      requireAllTypes: opts.requireAllTypes ?? false,
      strategy: opts.strategy ?? 'auto', timeMs: opts.timeMs ?? 5000,
      threads: opts.threads ?? 4, seed: 20261111,
    };
    push({
      suite: 'finite', id, expectError: false,
      request: { kind: 'finite', params }, heavy: opts.heavy ?? false, desc: opts.desc,
      hardTimeoutMs: params.timeMs + 8000,
    });
  };
  fin('fin-5x5x5-notched11-maxcov-auto', ['notched11'], { box: [5, 5, 5], objective: 'max-coverage', strategy: 'auto', timeMs: 7000, heavy: true, desc: '5×5×5 + 11 联缺角·max-coverage·auto' });
  fin('fin-5x5x5-notched11-tiling-auto', ['notched11'], { box: [5, 5, 5], objective: 'tiling', strategy: 'auto', timeMs: 4000, heavy: true, desc: '5×5×5 + 11 联缺角·tiling（体积 125 不可整除 → 严格不可能）' });
  fin('fin-5x5x5-zigzag10-maxcov-auto', ['zigzag10'], { box: [5, 5, 5], objective: 'max-coverage', strategy: 'auto', timeMs: 6000, heavy: true, desc: '5×5×5 + 回折阶梯·max-coverage·auto' });
  fin('fin-5x5x5-notched11-maxcov-heuristic', ['notched11'], { box: [5, 5, 5], objective: 'max-coverage', strategy: 'heuristic', timeMs: 4000, heavy: true, desc: '5×5×5 + 11 联缺角·max-coverage·heuristic（不得声称最优）' });
  fin('fin-5x5x5-notched11-single-tiling', ['notched11', 'single'], { box: [5, 5, 5], objective: 'tiling', strategy: 'auto', timeMs: 5000, heavy: true, minCounts: [1, 1], requireAllTypes: true, desc: '5×5×5 + 缺角11 + 单立方·tiling·组合（125=11a+1b; a≥1,b≥1）' });
  fin('fin-4x4x4-corner7-tiling-exact', ['corner7'], { box: [4, 4, 4], objective: 'tiling', strategy: 'exact', timeMs: 5000, heavy: true, desc: '4×4×4 + 缺角立方·tiling·exact（64 不被 7 整除 → 严格不可能）' });
  fin('fin-2x2x2-cube8-tiling-auto', ['cube8'], { box: [2, 2, 2], objective: 'tiling', strategy: 'auto', timeMs: 3000, desc: '2×2×2 + 2×2×2 立方·tiling（1 块）' });
  fin('fin-5x3x2-pprism10-tiling-auto', ['p-prism10'], { box: [5, 3, 2], objective: 'tiling', strategy: 'auto', timeMs: 5000, heavy: true, desc: '5×3×2 + P柱·tiling（30 格 = 3 块；参考：P 柱可铺 2×5×2，本盒可能不可能）' });

  // 非法 infinite / finite 输入
  const baseTile = byId.domino ? tileInput(byId.domino) : null;
  const invalidInf = [
    ['inf-invalid-zero-tiles', { tiles: [], symmetry: 'full', strategy: 'auto' }],
    ['inf-invalid-five-tiles', { tiles: [0, 1, 2, 3, 4].map(() => tileInput(byId.single)), symmetry: 'full', strategy: 'auto' }],
    ['inf-invalid-symmetry', { tiles: [tileInput(byId.domino)], symmetry: 'bogus', strategy: 'auto' }],
    ['inf-invalid-strategy', { tiles: [tileInput(byId.domino)], symmetry: 'full', strategy: 'bogus' }],
    ['inf-invalid-timeMs-low', { tiles: [tileInput(byId.domino)], symmetry: 'full', strategy: 'auto', timeMs: 100 }],
    ['inf-invalid-threads', { tiles: [tileInput(byId.domino)], symmetry: 'full', strategy: 'auto', threads: 11 }],
    ['inf-invalid-disconnected-tile', { tiles: [{ id: 'X', cubes: [[0, 0, 0], [2, 0, 0]] }], symmetry: 'full', strategy: 'auto' }],
    ['inf-invalid-periodBudget', { tiles: [tileInput(byId.domino)], symmetry: 'full', strategy: 'auto', periodBudget: 0 }],
    ['inf-invalid-65-tile', { tiles: [{ id: 'X', cubes: Array.from({ length: 65 }, (_, i) => [0, 0, i]) }], symmetry: 'full', strategy: 'auto' }],
  ];
  for (const [id, params] of invalidInf) {
    push({ suite: 'invalid', id, expectError: true, request: { kind: 'infinite', params }, hardTimeoutMs: 6000 });
  }
  const invalidFin = [
    ['fin-invalid-box-zero', { box: [0, 2, 2], tiles: [baseTile], symmetry: 'full', objective: 'max-coverage', strategy: 'auto' }],
    ['fin-invalid-box-17', { box: [17, 1, 1], tiles: [baseTile], symmetry: 'full', objective: 'max-coverage', strategy: 'auto' }],
    ['fin-invalid-boxcells-2049', { box: [16, 16, 9], tiles: [baseTile], symmetry: 'full', objective: 'max-coverage', strategy: 'auto' }],
    ['fin-invalid-objective', { box: [2, 2, 2], tiles: [baseTile], symmetry: 'full', objective: 'bogus', strategy: 'auto' }],
    ['fin-invalid-minmax', { box: [2, 2, 2], tiles: [baseTile], symmetry: 'full', objective: 'tiling', strategy: 'auto', minCounts: [3], maxCounts: [2] }],
    ['fin-invalid-five-tiles', { box: [2, 2, 2], tiles: [0, 1, 2, 3, 4].map(() => tileInput(byId.single)), symmetry: 'full', objective: 'max-coverage', strategy: 'auto' }],
    ['fin-invalid-mincounts-len', { box: [2, 2, 2], tiles: [baseTile], symmetry: 'full', objective: 'tiling', strategy: 'auto', minCounts: [0, 0] }],
    ['fin-invalid-timeMs-high', { box: [2, 2, 2], tiles: [baseTile], symmetry: 'full', objective: 'tiling', strategy: 'auto', timeMs: 200000 }],
  ];
  for (const [id, params] of invalidFin) {
    push({ suite: 'invalid', id, expectError: true, request: { kind: 'finite', params }, hardTimeoutMs: 6000 });
  }

  return scenarios;
}

// ============================================================================
// 10. 场景执行
// ============================================================================

async function executeScenario(sc, ctx) {
  const ck = new Checker(sc.id);
  const started = Date.now();
  const out = await runEngine(sc.request, ctx.enginePath, sc.hardTimeoutMs ?? 20000);
  const wallMs = Date.now() - started;
  if (out.spawnError) {
    ck.fail('SPAWN', `无法启动引擎: ${out.spawnError}`);
    return { id: sc.id, suite: sc.suite, checks: ck.finish(), wallMs, request: sc.request };
  }
  const ev = validateEventStream(out, sc, ck);
  const events = ev.events;
  if (!sc.expectError) {
    if (ev.result) {
      try {
        if (sc.request.kind === 'canonicalize') {
          const res = ev.result;
          if (!res || res.valid !== true) {
            ck.fail('CANON_VALID', `canonicalize 结果 valid 不为 true: ${JSON.stringify(res)?.slice(0, 300)}`);
          } else {
            const canonical = res.canonical;
            let expected;
            if (sc.presetId && ctx.reference) {
              const refC = (ctx.reference.canonical || []).find(c => c.id === sc.presetId);
              if (refC) {
                expected = refC.expected;
                // JS 独立计算与 Python fixture 交叉核对
                const js = canonicalStats(sc.expectedCubes ?? refC.cubes, sc.presetId, sc.presetId);
                const diff = compareStatsObjects(js, expected);
                if (diff.length) ck.fail('REF_CANON_JS', `JS 独立规范化与 Python fixture 不一致: ${diff.join(',')}`);
              }
            }
            if (!expected) expected = canonicalStats(sc.expectedCubes, sc.presetId ?? 'A', sc.presetId ?? 'A');
            compareStats(canonical, expected, ck, 'result.canonical', true);
            ck.check(canonical && canonical.valid === true, 'CANON_VALID', 'canonical.valid 应为 true');
            // 允许 id/name 任意（canonicalize 无 tile id）；只核对计算字段
          }
        } else if (sc.request.kind === 'infinite') {
          const info = validateInfinite(ev.result, sc.request, { ...sc, wallMs }, events, ck, ctx);
          if (info) validateProgressDisplays(events, ev.result, ev.result.symmetry, ck);
        } else if (sc.request.kind === 'finite') {
          const info = validateFinite(ev.result, sc.request, { ...sc, wallMs }, events, ck, ctx);
          if (info) validateProgressDisplays(events, ev.result, ev.result.symmetry, ck);
        } else {
          ck.fail('KIND_UNKNOWN', `未知 kind: ${sc.request.kind}`);
        }
      } catch (e) {
        ck.fail('EXCEPTION', `验证器内部异常: ${e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e}`);
      }
    }
  }
  return {
    id: sc.id, suite: sc.suite, checks: ck.finish(), wallMs,
    request: sc.request, raw: ctx.rawDir ? out : undefined,
    expectError: sc.expectError,
  };
}

// ============================================================================
// 11. 结果文件模式
// ============================================================================

function loadResultFile(file) {
  const content = fs.readFileSync(file, 'utf8').trim();
  let events = [];
  let embeddedRequest = null;
  let bareResult = null;
  let parsedSingle = null;
  try { parsedSingle = JSON.parse(content); } catch { parsedSingle = null; }
  if (parsedSingle && typeof parsedSingle === 'object' && !Array.isArray(parsedSingle) && typeof parsedSingle.type === 'string') {
    events = [parsedSingle];
    if (parsedSingle.type === 'result') bareResult = parsedSingle.result;
  } else if (parsedSingle && typeof parsedSingle === 'object' && !Array.isArray(parsedSingle) && Array.isArray(parsedSingle.events)) {
    events = parsedSingle.events;
    embeddedRequest = parsedSingle.request ?? null;
    if (parsedSingle.result && !events.some(e => e.type === 'result')) events.push({ type: 'result', result: parsedSingle.result });
  } else if (Array.isArray(parsedSingle)) {
    events = parsedSingle;
  } else if (parsedSingle && typeof parsedSingle === 'object' && (parsedSingle.kind === 'infinite' || parsedSingle.kind === 'finite')) {
    bareResult = parsedSingle;
  } else if (parsedSingle && typeof parsedSingle === 'object' && parsedSingle.result) {
    bareResult = parsedSingle.result;
  } else {
    const lines = content.split(/\r?\n/).filter(l => l.trim());
    for (const line of lines) events.push(JSON.parse(line));
  }
  return { events, embeddedRequest, bareResult };
}

async function resultFileMode(opts) {
  const file = opts.resultFile;
  if (!fs.existsSync(file)) {
    console.error(`result file 不存在: ${file}`);
    return 2;
  }
  const { events, embeddedRequest, bareResult } = loadResultFile(file);
  let request = embeddedRequest;
  if (opts.requestFile) request = JSON.parse(fs.readFileSync(opts.requestFile, 'utf8'));
  if (request && request.request) request = request.request;
  const resultEvent = events.find(e => e.type === 'result');
  const result = bareResult ?? resultEvent?.result ?? (events[0]?.kind ? events[0] : null);
  const ck = new Checker('result-file');
  const reference = opts.noReference || !fs.existsSync(REFERENCE_PATH) ? null : JSON.parse(fs.readFileSync(REFERENCE_PATH, 'utf8'));
  if (!result) {
    ck.fail('NO_RESULT', '结果文件中没有 result 事件/对象');
    printScenarios([{ id: 'result-file', suite: 'result-file', checks: ck.finish(), wallMs: 0 }]);
    return 1;
  }
  const kind = result.kind ?? (request?.kind);
  try {
    if (kind === 'infinite') {
      validateInfinite(result, request, {}, events, ck, { reference });
      const errEvents = events.filter(e => e.type === 'error');
      if (errEvents.length) ck.fail('EV_ERROR', `结果文件含 error 事件: ${JSON.stringify(errEvents[0])}`);
      validateProgressDisplays(events, result, result.symmetry, ck);
    } else if (kind === 'finite') {
      validateFinite(result, request, {}, events, ck, { reference });
      const errEvents = events.filter(e => e.type === 'error');
      if (errEvents.length) ck.fail('EV_ERROR', `结果文件含 error 事件: ${JSON.stringify(errEvents[0])}`);
      validateProgressDisplays(events, result, result.symmetry, ck);
    } else if (kind === 'canonicalize') {
      const res = result.result ?? result;
      if (!res || res.valid !== true) ck.fail('CANON_VALID', 'canonicalize 结果 valid 不为 true');
      else {
        let expected = null;
        const cubes = request?.params?.cubes;
        if (cubes) expected = canonicalStats(cubes, res.canonical?.id ?? 'A');
        if (expected) compareStats(res.canonical, expected, ck, 'result.canonical', true);
      }
    } else {
      ck.fail('KIND', `未知结果 kind: ${JSON.stringify(kind)}`);
    }
  } catch (e) {
    ck.fail('EXCEPTION', `验证器内部异常: ${e && e.stack ? e.stack.split('\n').slice(0, 5).join(' | ') : e}`);
  }
  const rec = { id: 'result-file', suite: 'result-file', checks: ck.finish(), wallMs: 0 };
  printScenarios([rec]);
  return rec.checks.status === 'FAIL' ? 1 : 0;
}

// ============================================================================
// 12. 自检（验证器数学核心）
// ============================================================================

function selfTest() {
  let failures = 0;
  const ok = (name, cond, detail = '') => {
    if (cond) console.log(`  PASS ${name}`);
    else { failures++; console.log(`  FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
  };
  console.log('[self-test] 变换与规范化');
  ok('rotations=24, full=48', TRANSFORMS.rotations.length === 24 && TRANSFORMS.full.length === 48);
  ok('hnfCount(2)=7', hnfCount(2) === 7);
  ok('hnfCount(3)=13', hnfCount(3) === 13);
  ok('hnfCount(4)=35', hnfCount(4) === 35);
  ok('hnfCount(11)=133', hnfCount(11) === 133);
  // 正确约化 vs 朴素取模
  {
    const B = [[1, 1, 0], [0, 2, 0], [0, 0, 2]];
    const A = [[0, 0, 0], [1, 0, 0]];
    const correct = latticeInjective(A, B);
    const naive = new Set(A.map(p => reduceNaiveWrong(p, B).join(','))).size === A.length;
    ok('正确约化下 B=[[1,1,0],[0,2,0],[0,0,2]] 对 domino 单射', correct === true);
    ok('同一例朴素取模误判碰撞', naive === false, `naive=${naive}`);
    const Bad = [[0, 0, 0], [1, 1, 0], [0, 0, 1], [1, 1, 1]];
    ok('正确约化下含 (1,1,0) 的 4 格集合碰撞', latticeInjective(Bad, B) === false);
    ok('(1,1,0) ∈ L', isInLattice([1, 1, 0], B));
    ok('B 的轴周期 P=(2,2,2)', JSON.stringify(axisPeriods(B)) === '[2,2,2]');
    ok('(2,0,0),(0,2,0),(0,0,2) ∈ L', [[2, 0, 0], [0, 2, 0], [0, 0, 2]].every(p => isInLattice(p, B)));
  }
  {
    const B = [[1, 0, 1], [0, 2, 1], [0, 0, 2]];
    ok('B=[[1,0,1],[0,2,1],[0,0,2]] 轴周期 P=(2,4,2)', JSON.stringify(axisPeriods(B)) === '[2,4,2]');
    ok('P∈L', [[2, 0, 0], [0, 4, 0], [0, 0, 2]].every(p => isInLattice(p, B)));
  }
  // 朝向与手性
  {
    const { byId } = loadPresets();
    const st = canonicalStats(byId.chiral7.cubes, 'chiral7', 'chiral7');
    ok('chiral7 chiral=true', st.chiral === true);
    ok('chiral7 rotations=24 full=48', st.orientationCounts.rotations === 24 && st.orientationCounts.full === 48);
    const st2 = canonicalStats([[0, 0, 0], [1, 0, 0]], 'domino', 'domino');
    ok('domino orientationCounts={1,3,3}', JSON.stringify(st2.orientationCounts) === JSON.stringify({ translations: 1, rotations: 3, full: 3 }), JSON.stringify(st2.orientationCounts));
  }
  // 证书/显示验证核心：domino 用非对角 HNF 密铺
  {
    const tile = { id: 'domino', cells: [[0, 0, 0], [1, 0, 0]], volume: 2 };
    const ck = new Checker('selftest');
    const cert = { kind: 'lattice-tiling', box: null, period: null, basis: [[1, 1, 0], [0, 2, 0], [0, 0, 1]], det: 2, symmetry: 'translations', periodic: true, tiling: true, coveredCells: 2, cellCount: 2, pieces: [{ type: 0, orientation: 0, anchor: [0, 0, 0], cells: [[0, 0, 0], [1, 0, 0]] }] };
    const info = validateCertificate(cert, [tile], 'translations', ck, 'selftest.cert');
    ok('lattice-tiling 证书（非对角基）通过', ck.failures.length === 0 && info && info.det === 2, JSON.stringify(ck.failures));
  }
  {
    // 错误证书：collision
    const tile = { id: 'bad', cells: [[0, 0, 0], [1, 1, 0], [0, 0, 1], [1, 1, 1]], volume: 4 };
    const ck = new Checker('selftest');
    const cert = { kind: 'lattice-tiling', box: null, period: null, basis: [[1, 1, 0], [0, 2, 0], [0, 0, 2]], det: 4, symmetry: 'translations', periodic: true, tiling: true, coveredCells: 4, cellCount: 4, pieces: [{ type: 0, orientation: 0, anchor: [0, 0, 0], cells: [[0, 0, 0], [1, 1, 0], [0, 0, 1], [1, 1, 1]] }] };
    validateCertificate(cert, [tile], 'translations', ck, 'selftest.bad');
    ok('错误格点证书（真实碰撞）被拒绝', ck.failures.some(f => f.code === 'CERT_LATTICE_INJECTIVE'), JSON.stringify(ck.failures.map(f => f.code)));
  }
  console.log('[self-test] HNF 合法性、陪集代表元与轴周期（随机小基穷举）');
  {
    const badBases = [
      ['b>=d', [[1, 2, 0], [0, 2, 0], [0, 0, 1]]],
      ['c>=f', [[1, 0, 2], [0, 1, 0], [0, 0, 2]]],
      ['e>=f', [[1, 0, 0], [0, 1, 2], [0, 0, 2]]],
      ['a=0', [[0, 0, 0], [0, 1, 0], [0, 0, 1]]],
      ['nonzero lower-left', [[1, 0, 0], [1, 1, 0], [0, 0, 1]]],
      ['negative b', [[2, -1, 0], [0, 1, 0], [0, 0, 1]]],
      ['non-integer', [[1.5, 0, 0], [0, 1, 0], [0, 0, 1]]],
    ];
    for (const [name, B] of badBases) ok(`validHNF 拒绝 ${name}`, validHNF(B) === false);
    ok('validHNF 接受 [[2,1,1],[0,3,2],[0,0,4]]', validHNF([[2, 1, 1], [0, 3, 2], [0, 0, 4]]) === true);
    ok('basisDet=24', basisDet([[2, 1, 1], [0, 3, 2], [0, 0, 4]]) === 24);
    let tested = 0, bad = 0;
    const pts = [[0, 0, 0], [1, 0, 0], [-1, 2, -3], [5, -7, 11], [-13, 17, -19], [23, 29, 31]];
    for (let a = 1; a <= 3; a++) for (let d = 1; d <= 3; d++) for (let f = 1; f <= 3; f++) {
      for (let b = 0; b < d; b++) for (let c = 0; c < f; c++) for (let e = 0; e < f; e++) {
        const B = [[a, b, c], [0, d, e], [0, 0, f]];
        const P = axisPeriods(B);
        if (![P[0] > 0, P[1] > 0, P[2] > 0].every(Boolean)) bad++;
        if (![[P[0], 0, 0], [0, P[1], 0], [0, 0, P[2]]].every(v => isInLattice(v, B))) bad++;
        for (const p of pts) {
          const r = reduceHNF(p, B);
          if (!(r[0] >= 0 && r[0] < a && r[1] >= 0 && r[1] < d && r[2] >= 0 && r[2] < f)) bad++;
          if (!isInLattice([p[0] - r[0], p[1] - r[1], p[2] - r[2]], B)) bad++;
          tested++;
        }
        // 同一陪集内所有点的代表元相同
        const r0 = reduceHNF([0, 0, 0], B);
        for (const row of B) if (JSON.stringify(reduceHNF(row, B)) !== JSON.stringify(r0)) bad++;
      }
    }
    ok(`HNF 代表元/陪集/轴周期性质（${tested} 次点测试）`, bad === 0, `bad=${bad}`);
  }
  console.log('[self-test] 非法证书被拒绝');
  {
    const tile = { id: 'domino', cells: [[0, 0, 0], [1, 0, 0]], volume: 2 };
    const mk = (over) => ({ kind: 'lattice-tiling', box: null, period: null, basis: [[2, 0, 0], [0, 1, 0], [0, 0, 1]], det: 2, symmetry: 'translations', periodic: true, tiling: true, coveredCells: 2, cellCount: 2, pieces: [{ type: 0, orientation: 0, anchor: [0, 0, 0], cells: [[0, 0, 0], [1, 0, 0]] }], ...over });
    {
      const ck = new Checker('st'); validateCertificate(mk({ basis: [[1, 2, 0], [0, 1, 0], [0, 0, 2]], det: 2 }), [tile], 'translations', ck, 'bad-basis');
      ok('非法 HNF (b>=d) 被拒绝', ck.failures.some(f => f.code === 'CERT_BASIS'), JSON.stringify(ck.failures.map(f => f.code)));
    }
    {
      const ck = new Checker('st'); validateCertificate(mk({ det: 4 }), [tile], 'translations', ck, 'bad-det');
      ok('det 字段与 a*d*f 不符被拒绝', ck.failures.some(f => f.code === 'CERT_DET'));
    }
    {
      const ck = new Checker('st'); validateCertificate(mk({ pieces: [{ type: 0, orientation: 2, anchor: [0, 0, 0], cells: [[0, 0, 0], [1, 0, 0]] }] }), [tile], 'translations', ck, 'bad-meta');
      ok('orientation 与 cells 不符被拒绝', ck.failures.some(f => f.code === 'PIECE_METADATA'));
    }
    {
      const ck = new Checker('st');
      const cert = { kind: 'box-periodic', box: null, period: [2, 2, 1], basis: null, det: null, symmetry: 'translations', periodic: true, tiling: false, coveredCells: 2, cellCount: 4, pieces: [{ type: 0, orientation: 0, anchor: [0, 0, 0], cells: [[0, 0, 0], [1, 0, 0]] }, { type: 0, orientation: 0, anchor: [0, 0, 0], cells: [[0, 0, 0], [1, 0, 0]] }] };
      validateCertificate(cert, [tile], 'translations', ck, 'bad-overlap');
      ok('周期盒证书折叠后重叠被拒绝', ck.failures.some(f => f.code === 'CERT_OVERLAP'), JSON.stringify(ck.failures.map(f => f.code)));
    }
    {
      const ck = new Checker('st');
      const cert = { kind: 'lattice-tiling', box: null, period: null, basis: [[1, 1, 0], [0, 2, 0], [0, 0, 1]], det: 2, symmetry: 'translations', periodic: true, tiling: true, coveredCells: 2, cellCount: 2, pieces: [{ type: 0, orientation: 0, anchor: [0, 0, 0], cells: [[0, 0, 0], [1, 0, 0]] }] };
      validateCertificate(cert, [tile], 'translations', ck, 'good-nondiag');
      ok('非对角正 HNF 密铺证书被接受', ck.failures.length === 0, JSON.stringify(ck.failures));
    }
  }
  console.log(`[self-test] ${failures === 0 ? 'OK' : 'FAILED'} (${failures} failures)`);
  return failures === 0 ? 0 : 1;
}

// ============================================================================
// 13. 输出与 CLI
// ============================================================================

function printScenarios(records) {
  for (const rec of records) {
    const c = rec.checks;
    const tag = c.status === 'PASS' ? 'PASS' : c.status === 'FAIL' ? 'FAIL' : 'WARN';
    console.log(`[${tag}] ${c.id} (${rec.wallMs} ms)`);
    for (const f of c.failures) console.log(`    ✗ [${f.code}] ${f.msg}`);
    for (const w of c.warnings) console.log(`    ! [${w.code}] ${w.msg}`);
  }
}

function summarize(records, totalMs) {
  const fails = records.filter(r => r.checks.status === 'FAIL');
  const warns = records.filter(r => r.checks.status === 'WARN' && r.checks.failures.length === 0);
  const pass = records.filter(r => r.checks.status === 'PASS');
  console.log('');
  console.log('='.repeat(78));
  console.log(`场景合计 ${records.length}: PASS ${pass.length}, WARN ${warns.length}, FAIL ${fails.length}; 总耗时 ${(totalMs / 1000).toFixed(1)}s`);
  if (fails.length) {
    console.log('失败场景:');
    for (const f of fails) {
      console.log(`  - ${f.id}: ${f.checks.failures.length} 项失败 [${[...new Set(f.checks.failures.map(x => x.code))].join(', ')}]`);
    }
  }
  console.log('='.repeat(78));
  return { pass: pass.length, warn: warns.length, fail: fails.length };
}

function buildRawDump(rec, rawDir) {
  if (!rawDir || !rec.raw) return null;
  try {
    fs.mkdirSync(rawDir, { recursive: true });
    const p = path.join(rawDir, `${rec.id.replace(/[^a-zA-Z0-9_.-]/g, '_')}.json`);
    fs.writeFileSync(p, JSON.stringify({ request: rec.request, events: rec.raw.events, exitCode: rec.raw.exitCode, signal: rec.raw.signal, timedOut: rec.raw.timedOut, stderr: rec.raw.stderr, parseErrors: rec.raw.parseErrors }, null, 2));
    return p;
  } catch { return null; }
}

async function runMode(opts) {
  if (!fs.existsSync(opts.enginePath)) {
    console.error(`引擎不存在: ${opts.enginePath}`);
    console.error('请先运行 bash scripts/build_engine.sh 构建引擎。验证器可先运行 node scripts/verify_certificates.mjs --self-test 或 python3 scripts/reference_verify.py --self-check。');
    return 2;
  }
  const presetsInfo = loadPresets();
  let reference = null;
  if (!opts.noReference && fs.existsSync(REFERENCE_PATH)) {
    reference = JSON.parse(fs.readFileSync(REFERENCE_PATH, 'utf8'));
  } else if (!opts.noReference) {
    console.log('提示: 未找到 scripts/fixtures/reference_cases.json，跳过参考比对（可先运行 python3 scripts/reference_verify.py）。');
  }
  let scenarios = buildScenarios(presetsInfo.presets, presetsInfo.byId, reference);
  if (opts.suite) {
    const suites = new Set(opts.suite.split(',').map(s => s.trim()).filter(Boolean));
    scenarios = scenarios.filter(s => suites.has(s.suite));
  }
  if (opts.quick) scenarios = scenarios.filter(s => !s.heavy);
  const idsFilter = opts.only ? new Set(opts.only.split(',').map(s => s.trim())) : null;
  if (idsFilter) scenarios = scenarios.filter(s => idsFilter.has(s.id));
  if (opts.list) {
    for (const s of scenarios) console.log(`${s.suite}\t${s.id}\t${s.heavy ? 'heavy' : ''}\t${s.request.kind}`);
    console.log(`共 ${scenarios.length} 个场景`);
    return 0;
  }
  console.log(`引擎: ${opts.enginePath}`);
  if (fs.existsSync(opts.enginePath)) {
    const st = fs.statSync(opts.enginePath);
    console.log(`引擎大小 ${st.size} bytes, mtime ${st.mtime.toISOString()}, sha256 ${crypto.createHash('sha256').update(fs.readFileSync(opts.enginePath)).digest('hex').slice(0, 16)}`);
  }
  console.log(`场景数: ${scenarios.length}${opts.quick ? '（quick 模式跳过重型场景）' : ''}`);
  console.log(`参考 fixtures: ${reference ? `${(reference.canonical || []).length} canonical, ${(reference.lattice || []).length} lattice, ${(reference.finite || []).length} finite, ${(reference.periodic || []).length} periodic` : '未加载'}`);
  console.log('');
  const started = Date.now();
  const records = [];
  const rawDir = opts.rawDir;
  const ctx = { enginePath: opts.enginePath, reference, rawDir };
  for (const sc of scenarios) {
    const rec = await executeScenario(sc, ctx);
    records.push(rec);
    const c = rec.checks;
    const tag = c.status === 'PASS' ? 'PASS' : c.status === 'FAIL' ? 'FAIL' : 'WARN';
    console.log(`[${tag}] ${c.id} (${rec.wallMs} ms)`);
    if (opts.verbose || c.status !== 'PASS') {
      for (const f of c.failures) console.log(`    ✗ [${f.code}] ${f.msg}`);
      for (const w of c.warnings) console.log(`    ! [${w.code}] ${w.msg}`);
    }
    if (c.status === 'FAIL' && rawDir) {
      const p = buildRawDump(rec, rawDir);
      if (p) console.log(`    ↳ 原始事件已保存: ${p}`);
    }
  }
  const totalMs = Date.now() - started;
  const counts = summarize(records, totalMs);
  const summary = {
    timestamp: new Date().toISOString(),
    engine: opts.enginePath,
    engineSha256: fs.existsSync(opts.enginePath) ? crypto.createHash('sha256').update(fs.readFileSync(opts.enginePath)).digest('hex') : null,
    node: process.version,
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    quick: !!opts.quick,
    totalMs,
    counts,
    scenarios: records.map(r => ({
      id: r.id, suite: r.suite, status: r.checks.status, wallMs: r.wallMs,
      failures: r.checks.failures, warnings: r.checks.warnings,
    })),
  };
  if (opts.jsonOut) {
    fs.mkdirSync(path.dirname(path.resolve(opts.jsonOut)), { recursive: true });
    fs.writeFileSync(opts.jsonOut, JSON.stringify(summary, null, 2) + '\n');
    console.log(`JSON 摘要已写入: ${opts.jsonOut}`);
  }
  return counts.fail > 0 ? 1 : 0;
}

function parseArgs(argv) {
  const opts = { enginePath: DEFAULT_ENGINE, run: false, resultFile: null, requestFile: null, suite: null, quick: false, verbose: false, jsonOut: null, rawDir: null, list: false, selfTest: false, noReference: false, only: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--run') opts.run = true;
    else if (a === '--self-test') opts.selfTest = true;
    else if (a === '--quick') opts.quick = true;
    else if (a === '--verbose' || a === '-v') opts.verbose = true;
    else if (a === '--list') opts.list = true;
    else if (a === '--no-reference') opts.noReference = true;
    else if (a === '--engine') opts.enginePath = path.resolve(argv[++i]);
    else if (a === '--result-file') opts.resultFile = path.resolve(argv[++i]);
    else if (a === '--request-file') opts.requestFile = path.resolve(argv[++i]);
    else if (a === '--suite') opts.suite = argv[++i];
    else if (a === '--only') opts.only = argv[++i];
    else if (a === '--json-out') opts.jsonOut = path.resolve(argv[++i]);
    else if (a === '--raw-dir') opts.rawDir = path.resolve(argv[++i]);
    else if (a === '--help' || a === '-h') {
      console.log('用法: node scripts/verify_certificates.mjs [--run] [--quick] [--suite canonicalize,infinite,finite,invalid] [--only id1,id2]\n      [--engine PATH] [--result-file FILE] [--request-file FILE] [--json-out FILE] [--raw-dir DIR]\n      [--list] [--self-test] [--no-reference] [--verbose]');
      process.exit(0);
    } else {
      console.error(`未知参数: ${a}`);
      process.exit(2);
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.selfTest) return selfTest();
  if (opts.resultFile) return await resultFileMode(opts);
  if (opts.list) return await runMode(opts);
  // 默认运行场景
  return await runMode(opts);
}

main().then(code => {
  process.exitCode = typeof code === 'number' ? code : 0;
}).catch(e => {
  console.error('验证器崩溃:', e);
  process.exitCode = 3;
});
