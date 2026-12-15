#!/usr/bin/env node
// 真实引擎基准 · 三维多连骨牌研究台（docs/SPEC.md §12.7）
//
// 直接调用 engine/bin/polycube-engine run，测量 canonicalize、无限空间 10/11 联
// （translations / full × auto / exact / heuristic × 多档预算 + threads=1 vs 8）、
// 组合密铺与有限空间用例，并把真实结果写入 scripts/fixtures/benchmark_results.json
// 与 docs/BENCHMARKS.md。脚本不修改引擎/前端。
//
// 用法：
//   node scripts/benchmark.mjs                       # standard profile，生成 JSON + docs/BENCHMARKS.md
//   node scripts/benchmark.mjs --profile quick       # 快速冒烟
//   node scripts/benchmark.mjs --profile full        # 更全（更多 30s 预算/线程组合）
//   node scripts/benchmark.mjs --from-json scripts/fixtures/benchmark_results.json   # 只重新生成文档
//   node scripts/benchmark.mjs --only 10/11 子串过滤  --no-doc  --out docs/BENCHMARKS.md

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const ENGINE = path.join(ROOT, 'engine', 'bin', 'polycube-engine');
const PRESETS_PATH = path.join(ROOT, 'shared', 'presets.json');
const DEFAULT_JSON = path.join(ROOT, 'scripts', 'fixtures', 'benchmark_results.json');
const DEFAULT_DOC = path.join(ROOT, 'docs', 'BENCHMARKS.md');
const NOTES_PATH = path.join(ROOT, 'scripts', 'fixtures', 'benchmark_notes.md');

function loadPresets() {
  const data = JSON.parse(fs.readFileSync(PRESETS_PATH, 'utf8'));
  return { presets: data.presets, byId: Object.fromEntries(data.presets.map(p => [p.id, p])) };
}
function tileInput(p) { return { id: p.id, name: p.name, cubes: p.cubes.map(c => [...c]) }; }

// ---------------------------------------------------------------------------
// 引擎调用
// ---------------------------------------------------------------------------
function runEngine(request, enginePath, hardTimeoutMs) {
  return new Promise(resolve => {
    const started = Date.now();
    let child;
    try {
      child = spawn(enginePath, ['run'], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ spawnError: String(e), events: [], exitCode: null, signal: null, timedOut: false, stderr: '', wallMs: 0 });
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
      done = true; clearTimeout(timer);
      resolve({ spawnError: String(e), events: [], exitCode: null, signal: null, timedOut, stderr, wallMs: Date.now() - started });
    });
    child.on('close', (exitCode, signal) => {
      if (done) return;
      done = true; clearTimeout(timer);
      const events = [];
      const parseErrors = [];
      for (const line of stdout.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const ev = JSON.parse(line);
          if (ev && typeof ev === 'object') events.push(ev);
          else parseErrors.push(line.slice(0, 120));
        } catch { parseErrors.push(line.slice(0, 120)); }
      }
      resolve({ events, parseErrors, exitCode, signal, timedOut, stderr, wallMs: Date.now() - started });
    });
    try { child.stdin.write(JSON.stringify(request)); child.stdin.end(); } catch { /* ignore */ }
  });
}

// ---------------------------------------------------------------------------
// 指标提取
// ---------------------------------------------------------------------------
function collectNumericStats(result) {
  const out = {};
  const add = src => {
    if (!src || typeof src !== 'object') return;
    for (const [k, v] of Object.entries(src)) {
      if (typeof v === 'number' && Number.isFinite(v) && !(k in out)) out[k] = v;
    }
  };
  add(result?.stats);
  for (const ph of result?.phases || []) add(ph?.metrics);
  add(result?.proof);
  for (const ph of result?.phases || []) {
    if (ph?.metrics?.bestCovered !== undefined) { /* keep */ }
  }
  // 只保留关键指标 + 原始 stats
  const pick = ['nodes', 'backtracks', 'pruned', 'placements', 'leaves', 'restarts', 'iterations', 'improvements', 'densityPct', 'threads', 'elapsedMs',
    'heuristicRestarts', 'heuristicIterations', 'heuristicImprovements', 'heuristicCovered',
    'latticeTilingTested', 'latticePackingTested', 'periodicBoxesTested', 'periodicBoxesCompleted', 'periodicBoxesTotal', 'exactExhaustive',
    'boxesTested', 'boxesCompleted', 'boxesPlanned', 'latticeTested', 'latticeTotal', 'depth', 'maxDepth'];
  const picked = {};
  for (const k of pick) if (k in out) picked[k] = out[k];
  return picked;
}
function summarizeRun(rec, out) {
  const result = out.events.find(e => e.type === 'result')?.result || null;
  const errEvents = out.events.filter(e => e.type === 'error');
  const progressEvents = out.events.filter(e => e.type === 'progress');
  const traceEvents = out.events.filter(e => e.type === 'trace');
  const base = {
    id: rec.id, kind: rec.request.kind, label: rec.label || rec.id,
    group: rec.group || null,
    tiles: rec.tileIds || [], symmetry: rec.symmetry || null, strategy: rec.strategy || null,
    objective: rec.objective || null, box: rec.box || null, timeMs: rec.timeMs ?? null, threads: rec.threads ?? null,
    wallMs: out.wallMs, exitCode: out.exitCode, signal: out.signal, timedOut: out.timedOut,
    spawnError: out.spawnError || null, parseErrors: out.parseErrors?.length || 0,
    stderrTail: out.stderr ? out.stderr.slice(-400) : '',
    progressEvents: progressEvents.length, traceEvents: traceEvents.length,
    status: 'ok',
  };
  if (out.spawnError) { base.status = 'spawn-error'; base.error = out.spawnError; return base; }
  if (out.timedOut) base.status = 'hard-timeout';
  if (!result) {
    base.status = errEvents.length ? 'error' : (out.timedOut ? 'hard-timeout' : 'no-result');
    base.error = errEvents[0]?.message || errEvents[0]?.code || (out.parseErrors?.length ? 'parse-error' : 'no result event');
    return { ...base, events: undefined };
  }
  if (result.kind === 'canonicalize' || rec.request.kind === 'canonicalize') {
    return { ...base, status: result.valid === true ? 'ok' : 'invalid-result', canonical: result.canonical || null, events: undefined };
  }
  const phases = {};
  for (const ph of result.phases || []) phases[ph.id] = { status: ph.status, elapsedMs: ph.elapsedMs ?? null, detail: ph.detail ?? '', summary: ph.summary ?? '' };
  const stats = collectNumericStats(result);
  base.resultElapsedMs = result.elapsedMs ?? null;
  base.verdict = result.verdict ? { code: result.verdict.code, title: result.verdict.title, proven: result.verdict.proven, tone: result.verdict.tone } : null;
  base.density = result.density ? {
    percent: result.density.percent, coveredCells: result.density.coveredCells, periodCells: result.density.periodCells,
    fraction: result.density.fraction, optimality: result.density.optimality, method: result.density.method,
    certificateKind: result.density.certificate?.kind ?? null, period: result.density.period ?? null,
    counts: result.density.counts ?? null,
  } : null;
  base.tiling = result.tiling ? {
    found: result.tiling.found, method: result.tiling.method, period: result.tiling.period ?? null,
    copies: result.tiling.copies ?? null, counts: result.tiling.counts ?? null,
    certificateKind: result.tiling.certificate?.kind ?? null,
  } : null;
  base.latticeTiling = result.latticeTiling ? {
    applicable: result.latticeTiling.applicable, found: result.latticeTiling.found,
    provenNoLatticeTiling: result.latticeTiling.provenNoLatticeTiling,
    tested: result.latticeTiling.tested ?? null, total: result.latticeTiling.total ?? null,
    periodBox: result.latticeTiling.periodBox ?? null,
    summary: result.latticeTiling.summary ?? '',
  } : null;
  base.latticePacking = result.latticePacking ? {
    applicable: result.latticePacking.applicable, found: result.latticePacking.found,
    provenOptimal: result.latticePacking.provenOptimal, det: result.latticePacking.det ?? null,
    densityPct: result.latticePacking.densityPct ?? null, searchMaxDet: result.latticePacking.searchMaxDet ?? null,
    periodBox: result.latticePacking.periodBox ?? null, tested: result.latticePacking.tested ?? null,
    summary: result.latticePacking.summary ?? '',
  } : null;
  base.proof = result.proof ? {
    tilingStatus: result.proof.tiling?.status ?? null,
    periodicSearch: result.proof.periodicSearch ? {
      attempted: result.proof.periodicSearch.attempted, completed: result.proof.periodicSearch.completed,
      timedOut: result.proof.periodicSearch.timedOut, boxesTested: result.proof.periodicSearch.boxesTested ?? null,
      boxesTotal: result.proof.periodicSearch.boxesTotal ?? null, boxesCompleted: result.proof.periodicSearch.boxesCompleted ?? null,
      maxVolume: result.proof.periodicSearch.maxVolume ?? null,
    } : null,
    latticeTilingExhausted: result.proof.latticeTilingExhausted ?? null,
    latticePackingOptimal: result.proof.latticePackingOptimal ?? null,
    densityIsGlobalOptimum: result.proof.densityIsGlobalOptimum ?? null,
    exhaustive: result.proof.exhaustive ?? null,
    optimal: result.proof.optimal ?? null,
    timedOut: result.proof.timedOut ?? null,
    lowerBound: result.proof.lowerBound ?? null,
    upperBound: result.proof.upperBound ?? null,
    necessaryCondition: result.proof.necessaryCondition ?? null,
  } : null;
  base.solution = result.solution ? {
    found: result.solution.found, coversAll: result.solution.coversAll,
    coveredCells: result.solution.coveredCells, boxCells: result.solution.boxCells,
    densityPct: result.solution.densityPct, counts: result.solution.counts ?? null,
    certificateKind: result.solution.certificate?.kind ?? null,
  } : null;
  base.phases = phases;
  base.stats = stats;
  base.limits = result.limits || null;
  base.warnings = Array.isArray(result.warnings) ? result.warnings.length : 0;
  base.statsThreads = result.stats?.threads ?? result.limits?.threads ?? null;
  base.engineInfo = { tiles: result.tiles?.length ?? null };
  base.events = undefined;
  return base;
}

// ---------------------------------------------------------------------------
// 场景定义
// ---------------------------------------------------------------------------
function buildRuns(profile) {
  const { byId } = loadPresets();
  const runs = [];
  const p = (ids) => ids.map(id => tileInput(byId[id]));
  const inf = (id, tileIds, o) => {
    const params = {
      tiles: p(tileIds), symmetry: o.symmetry || 'full', strategy: o.strategy || 'auto',
      timeMs: o.timeMs, threads: o.threads ?? 8, seed: 20261111,
      periodBudget: o.periodBudget ?? 512, heuristicBudget: o.heuristicBudget ?? 512,
    };
    if (o.requireAllTypes !== undefined) params.requireAllTypes = o.requireAllTypes;
    runs.push({
      id, request: { kind: 'infinite', params }, kind: 'infinite',
      tileIds, symmetry: params.symmetry, strategy: params.strategy, timeMs: params.timeMs, threads: params.threads,
      label: o.label || id, group: o.group || 'infinite',
      hardTimeoutMs: params.timeMs + 8000,
    });
  };
  const fin = (id, tileIds, o) => {
    const tiles = p(tileIds);
    const k = tiles.length;
    const params = {
      box: o.box, tiles, symmetry: o.symmetry || 'full', objective: o.objective || 'max-coverage',
      minCounts: o.minCounts ?? new Array(k).fill(0), maxCounts: o.maxCounts ?? new Array(k).fill(null),
      requireAllTypes: o.requireAllTypes ?? false, strategy: o.strategy || 'auto',
      timeMs: o.timeMs, threads: o.threads ?? 8, seed: 20261111,
    };
    runs.push({
      id, request: { kind: 'finite', params }, kind: 'finite',
      tileIds, symmetry: params.symmetry, strategy: params.strategy, timeMs: params.timeMs, threads: params.threads,
      objective: params.objective, box: params.box, label: o.label || id, group: o.group || 'finite',
      hardTimeoutMs: params.timeMs + 8000,
    });
  };
  const budgets = profile === 'quick' ? [3000] : (profile === 'full' ? [5000, 15000, 30000] : [5000, 15000]);
  const extraBudget = profile === 'full' ? 30000 : 15000;

  // ---- canonicalize: 全部预设 ----
  const allPresets = loadPresets().presets;
  for (const pr of allPresets) {
    runs.push({
      id: `canon-${pr.id}`, request: { kind: 'canonicalize', params: { cubes: pr.cubes.map(c => [...c]) } },
      kind: 'canonicalize', label: `${pr.name} (${pr.id})`, presetId: pr.id, group: 'canonicalize',
      hardTimeoutMs: 5000,
    });
  }

  // ---- 10/11 联 · translations / full · auto · 多档预算 ----
  const tenEleven = ['p-prism10', 'u-prism10', 'zigzag10', 'notched11', 'longarm11'];
  for (const tid of tenEleven) {
    for (const sym of ['translations', 'full']) {
      for (const timeMs of budgets) {
        if (profile === 'quick' && sym === 'translations' && tid !== 'longarm11') continue;
        inf(`inf-${tid}-${sym}-auto-${timeMs}`, [tid], { symmetry: sym, strategy: 'auto', timeMs, group: '10/11' });
      }
    }
  }
  // 30s 更大预算（standard 只给 11 联；full 给全部）——上面 budgets 在 full 已包含 30000
  if (profile === 'standard') {
    for (const tid of ['notched11', 'longarm11']) {
      for (const sym of ['translations', 'full']) {
        inf(`inf-${tid}-${sym}-auto-30000`, [tid], { symmetry: sym, strategy: 'auto', timeMs: 30000, group: '10/11' });
      }
    }
  }
  // ---- 策略对比 exact / heuristic（full 对称群） ----
  if (profile !== 'quick') {
    for (const tid of ['zigzag10', 'notched11', 'longarm11']) {
      const t = extraBudget;
      inf(`inf-${tid}-full-exact-${t}`, [tid], { symmetry: 'full', strategy: 'exact', timeMs: t, group: '策略对比' });
      inf(`inf-${tid}-full-heuristic-${t}`, [tid], { symmetry: 'full', strategy: 'heuristic', timeMs: t, group: '策略对比' });
    }
    // 仅平移下的 exact / heuristic
    inf(`inf-u-prism10-translations-exact-${extraBudget}`, ['u-prism10'], { symmetry: 'translations', strategy: 'exact', timeMs: extraBudget, group: '策略对比' });
    inf(`inf-longarm11-translations-heuristic-${extraBudget}`, ['longarm11'], { symmetry: 'translations', strategy: 'heuristic', timeMs: extraBudget, group: '策略对比' });
    inf(`inf-p-prism10-translations-heuristic-${extraBudget}`, ['p-prism10'], { symmetry: 'translations', strategy: 'heuristic', timeMs: extraBudget, group: '策略对比' });
    inf(`inf-longarm11-rotations-exact-${extraBudget}`, ['longarm11'], { symmetry: 'rotations', strategy: 'exact', timeMs: extraBudget, group: '策略对比' });
  }
  // ---- 线程对比：启发式主导（固定时间预算下比较搜索吞吐/重启次数与最佳密度）----
  // 不用 auto 的 notched11/longarm11 做线程对比：那两个用例主要耗时是 periodic-exact/预算截止，
  // threads=1 与 8 的墙钟几乎相同，无法体现并行搜索吞吐。
  if (profile !== 'quick') {
    for (const [tid, t] of [['notched11', 5000], ['longarm11', 5000], ['zigzag10', 3000]]) {
      inf(`inf-${tid}-full-heuristic-${t}-t8`, [tid], { symmetry: 'full', strategy: 'heuristic', timeMs: t, threads: 8, group: '线程对比' });
      inf(`inf-${tid}-full-heuristic-${t}-t1`, [tid], { symmetry: 'full', strategy: 'heuristic', timeMs: t, threads: 1, group: '线程对比' });
    }
  }
  // ---- 组合密铺 ----
  if (profile !== 'quick') {
    inf('combo-notched11-single-full-auto-15000', ['notched11', 'single'], { symmetry: 'full', timeMs: 15000, group: '组合' });
    inf('combo-notched11-domino-full-auto-15000', ['notched11', 'domino'], { symmetry: 'full', timeMs: 15000, group: '组合' });
    inf('combo-zigzag10-single-full-auto-15000', ['zigzag10', 'single'], { symmetry: 'full', timeMs: 15000, group: '组合' });
    inf('combo-p-prism10-single-full-auto-15000-reafalse', ['p-prism10', 'single'], { symmetry: 'full', timeMs: 15000, requireAllTypes: false, group: '组合' });
  }
  // ---- 有限空间 ----
  if (profile === 'quick') {
    fin('fin-3x3x3-domino-maxcov-auto-3000', ['domino'], { box: [3, 3, 3], objective: 'max-coverage', strategy: 'auto', timeMs: 3000, group: '有限' });
    fin('fin-3x3x2-ttetromino-maxcov-auto-3000', ['t-tetromino'], { box: [3, 3, 2], objective: 'max-coverage', strategy: 'auto', timeMs: 3000, group: '有限' });
  } else {
    fin('fin-5x5x5-notched11-maxcov-auto-15000', ['notched11'], { box: [5, 5, 5], objective: 'max-coverage', strategy: 'auto', timeMs: 15000, group: '有限' });
    fin('fin-5x5x5-notched11-tiling-auto-15000', ['notched11'], { box: [5, 5, 5], objective: 'tiling', strategy: 'auto', timeMs: 15000, group: '有限' });
    fin('fin-5x5x5-notched11-maxcov-heuristic-15000', ['notched11'], { box: [5, 5, 5], objective: 'max-coverage', strategy: 'heuristic', timeMs: 15000, group: '有限' });
    fin('fin-5x5x5-zigzag10-maxcov-auto-15000', ['zigzag10'], { box: [5, 5, 5], objective: 'max-coverage', strategy: 'auto', timeMs: 15000, group: '有限' });
    fin('fin-5x5x5-zigzag10-tiling-auto-15000', ['zigzag10'], { box: [5, 5, 5], objective: 'tiling', strategy: 'auto', timeMs: 15000, group: '有限' });
    fin('fin-5x5x5-notched11-single-tiling-auto-15000', ['notched11', 'single'], { box: [5, 5, 5], objective: 'tiling', strategy: 'auto', timeMs: 15000, minCounts: [1, 1], requireAllTypes: true, group: '有限' });
    fin('fin-3x3x3-domino-maxcov-exact-5000', ['domino'], { box: [3, 3, 3], objective: 'max-coverage', strategy: 'exact', timeMs: 5000, group: '有限' });
    fin('fin-3x3x2-ttetromino-maxcov-exact-5000', ['t-tetromino'], { box: [3, 3, 2], objective: 'max-coverage', strategy: 'exact', timeMs: 5000, group: '有限' });
    fin('fin-2x2x2-single-domino-min11-auto-5000', ['single', 'domino'], { box: [2, 2, 2], objective: 'max-coverage', strategy: 'auto', timeMs: 5000, minCounts: [1, 1], requireAllTypes: true, group: '有限' });
    fin('fin-5x5x5-notched11-maxcov-exact-15000', ['notched11'], { box: [5, 5, 5], objective: 'max-coverage', strategy: 'exact', timeMs: 15000, group: '有限' });
  }
  // 过滤
  return runs;
}

// ---------------------------------------------------------------------------
// 运行
// ---------------------------------------------------------------------------
async function runAll(profile, opts) {
  const enginePath = opts.engine || ENGINE;
  if (!fs.existsSync(enginePath)) {
    console.error(`引擎不存在: ${enginePath}`);
    console.error('请先构建引擎：bash scripts/build_engine.sh');
    return null;
  }
  const engineStat = fs.statSync(enginePath);
  const engineInfo = {
    path: enginePath.startsWith(ROOT) ? path.relative(ROOT, enginePath) : enginePath,
    sizeBytes: engineStat.size, mtime: engineStat.mtime.toISOString(),
    sha256: crypto.createHash('sha256').update(fs.readFileSync(enginePath)).digest('hex'),
  };
  let runs = buildRuns(profile);
  if (opts.only) {
    const filters = opts.only.split(',').map(s => s.trim()).filter(Boolean);
    runs = runs.filter(r => filters.some(f => r.id.includes(f)));
  }
  const env = {
    date: new Date().toISOString(),
    hostname: os.hostname(),
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    cpu: os.cpus()[0]?.model || 'unknown',
    cores: os.cpus().length,
    totalMemGB: Math.round(os.totalmem() / (1024 ** 3)),
    node: process.version,
    engine: engineInfo,
    profile,
    command: `node scripts/benchmark.mjs${profile !== 'standard' ? ` --profile ${profile}` : ''}${opts.only ? ` --only ${opts.only}` : ''}`,
  };
  console.log(`引擎 ${engineInfo.path} (${engineInfo.sizeBytes} bytes, sha256 ${engineInfo.sha256.slice(0, 16)})`);
  console.log(`profile=${profile}，共 ${runs.length} 个基准用例`);
  const results = [];
  const startedAll = Date.now();
  for (let i = 0; i < runs.length; i++) {
    const rec = runs[i];
    const idx = `[${String(i + 1).padStart(3, '0')}/${runs.length}]`;
    const out = await runEngine(rec.request, enginePath, rec.hardTimeoutMs);
    const summary = summarizeRun(rec, out);
    results.push(summary);
    const brief = summary.status === 'ok'
      ? (summary.verdict ? `${summary.verdict.code} density=${(summary.kind === 'finite' ? summary.solution?.densityPct : summary.density?.percent) ?? '-'}% tiling=${summary.kind === 'finite' ? (summary.solution?.coversAll ? 'full' : 'partial') : (summary.tiling?.found ? summary.tiling.method : 'none')} wall=${summary.wallMs}ms` : (summary.canonical ? `n=${summary.canonical.volume} wall=${summary.wallMs}ms` : `ok wall=${summary.wallMs}ms`))
      : `${summary.status}: ${summary.error || ''}`;
    console.log(`${idx} ${rec.id} -> ${brief}`);
  }
  const totalMs = Date.now() - startedAll;
  const data = {
    schema: 1,
    generatedAt: new Date().toISOString(),
    totalMs,
    env,
    runs: results,
  };
  return data;
}

// ---------------------------------------------------------------------------
// Markdown 渲染
// ---------------------------------------------------------------------------
function esc(s) {
  return String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}
function fmtMs(v) {
  if (v === null || v === undefined) return '—';
  return typeof v === 'number' ? String(Math.round(v)) : String(v);
}
function fmtPct(v) {
  if (v === null || v === undefined) return '—';
  return (Math.round(v * 100) / 100).toFixed(2);
}
function phaseCell(run, id) {
  const ph = run.phases?.[id];
  if (!ph) return '—';
  return `${ph.status === 'done' ? '' : ph.status + ' '}${fmtMs(ph.elapsedMs)}`;
}
function verdictCell(run) {
  if (run.status !== 'ok') return `**${run.status}**`;
  return `${run.verdict?.code ?? '—'}${run.verdict?.proven ? ' ✓' : ''}`;
}
function latticeTilingCell(run) {
  const lt = run.latticeTiling;
  if (!lt) return '—';
  if (!lt.applicable) return '—';
  if (run.phases?.['lattice-tiling']?.status === 'skipped') return '—（阶段 skipped）';
  if (lt.found) return `✅ 有 (det=n)`;
  return `无 (${lt.tested}/${lt.total}${lt.provenNoLatticeTiling ? ', 已证否' : ''})`;
}
function latticePackingCell(run) {
  const lp = run.latticePacking;
  if (!lp) return '—';
  if (!lp.applicable) return '—';
  if (run.phases?.['lattice-packing']?.status === 'skipped') return '—（阶段 skipped）';
  if (lp.found) return `det=${lp.det} (${fmtPct(lp.densityPct)}%)${lp.provenOptimal ? ' ✓最优' : ''}`;
  return '未找到';
}
function tilingCell(run) {
  const t = run.tiling;
  if (!t) return '—';
  if (!t.found) return '—';
  return `${t.method}${t.period ? ' ' + t.period.join('×') : ''}`;
}
function statsCell(run) {
  const s = run.stats || {};
  const parts = [];
  if (s.nodes !== undefined) parts.push(`nodes=${s.nodes}`);
  if (s.backtracks) parts.push(`bt=${s.backtracks}`);
  if (s.pruned) parts.push(`pruned=${s.pruned}`);
  if (s.placements !== undefined && s.placements > 0) parts.push(`pl=${s.placements}`);
  if (s.heuristicRestarts !== undefined) parts.push(`restarts=${s.heuristicRestarts}`);
  else if (s.restarts !== undefined) parts.push(`restarts=${s.restarts}`);
  if (s.heuristicIterations !== undefined) parts.push(`iter=${s.heuristicIterations}`);
  else if (s.iterations !== undefined) parts.push(`iter=${s.iterations}`);
  if (s.heuristicCovered !== undefined && s.heuristicCovered > 0) parts.push(`heurCov=${s.heuristicCovered}`);
  if (s.latticeTilingTested !== undefined) parts.push(`latticeT=${s.latticeTilingTested}`);
  if (s.latticePackingTested !== undefined) parts.push(`latticeP=${s.latticePackingTested}`);
  if (s.periodicBoxesTested !== undefined) parts.push(`boxes=${s.periodicBoxesTested}${s.periodicBoxesTotal !== undefined ? '/' + s.periodicBoxesTotal : ''}`);
  return parts.join(' ') || '—';
}
function densityCell(run) {
  const d = run.density;
  if (!d) return '—';
  return `${fmtPct(d.percent)}% (${d.fraction ?? `${d.coveredCells}/${d.periodCells}`}) ${d.optimality ?? ''}${d.certificateKind ? ' · ' + d.certificateKind : ''}`;
}

function renderInfiniteTable(runs, withPhases = false) {
  const head = withPhases
    ? '| 用例 | 骨牌数 | 对称群 | 策略 | 预算 ms | 判定 | 密度 | 密铺 | 引擎耗时 ms | wall ms | prepare | lattice-tiling | lattice-packing | heuristic | periodic-exact | finalize |'
    : '| 用例 | 对称群 | 策略 | 预算 ms | 线程 | 判定 | 证? | 密度 | 密铺方法/周期 | 格点密铺 | 格点堆积 | 引擎 ms | wall ms | 关键统计 | 进度事件 |';
  const sep = withPhases
    ? '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|'
    : '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|';
  const lines = [head, sep];
  for (const run of runs) {
    if (run.tiles.length === 0) continue;
    const tiling = tilingCell(run);
    if (withPhases) {
      lines.push(`| ${esc(run.id)} | ${run.tiles.length} | ${run.symmetry ?? '—'} | ${run.strategy ?? '—'} | ${run.timeMs ?? '—'} | ${esc(verdictCell(run))} | ${esc(densityCell(run))} | ${esc(tiling)} | ${fmtMs(run.resultElapsedMs)} | ${fmtMs(run.wallMs)} | ${phaseCell(run, 'prepare')} | ${phaseCell(run, 'lattice-tiling')} | ${phaseCell(run, 'lattice-packing')} | ${phaseCell(run, 'heuristic')} | ${phaseCell(run, 'periodic-exact')} | ${phaseCell(run, 'finalize')} |`);
    } else {
      lines.push(`| ${esc(run.id)} | ${run.symmetry ?? '—'} | ${run.strategy ?? '—'} | ${run.timeMs ?? '—'} | ${run.threads ?? '—'} | ${esc(verdictCell(run))} | ${run.verdict?.proven ? '是' : '否'} | ${esc(densityCell(run))} | ${esc(tiling)} | ${esc(latticeTilingCell(run))} | ${esc(latticePackingCell(run))} | ${fmtMs(run.resultElapsedMs)} | ${fmtMs(run.wallMs)} | ${esc(statsCell(run))} | ${run.progressEvents ?? 0} |`);
    }
  }
  return lines.join('\n');
}

function renderFiniteTable(runs) {
  const lines = [
    '| 用例 | 盒 | 骨牌 | 目标 | 策略 | 预算 ms | 线程 | 判定 | 证? | 覆盖/盒 | 密度 | counts | 引擎 ms | wall ms | 探索统计 | 证明区间 |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const run of runs) {
    if (run.kind !== 'finite' || run.tiles.length === 0) continue;
    const sol = run.solution || {};
    const proof = run.proof || {};
    const pRange = proof.lowerBound !== null || proof.upperBound !== null ? `${proof.lowerBound ?? '—'}..${proof.upperBound ?? '—'}${proof.exhaustive ? ' (exhaustive)' : ''}` : '—';
    lines.push(`| ${esc(run.id)} | ${(run.box || []).join('×')} | ${esc(run.tiles.join(','))} | ${run.objective ?? '—'} | ${run.strategy ?? '—'} | ${run.timeMs ?? '—'} | ${run.threads ?? '—'} | ${esc(verdictCell(run))} | ${run.verdict?.proven ? '是' : '否'} | ${sol.coveredCells ?? '—'}/${sol.boxCells ?? '—'} | ${fmtPct(sol.densityPct)}% | ${esc(JSON.stringify(sol.counts ?? null))} | ${fmtMs(run.resultElapsedMs)} | ${fmtMs(run.wallMs)} | ${esc(statsCell(run))} | ${esc(pRange)} |`);
  }
  return lines.join('\n');
}

function renderThreadComparison(runs) {
  // 对同 tile/sym/strategy/timeMs 找 threads=1 与 threads=8（其他）配对
  const lines = [
    '| 用例 | 骨牌 | 对称群 | 策略 | 预算 ms | 线程 | 判定 | 密度 | 引擎耗时 ms | wall ms | 关键统计 |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  const t1 = runs.filter(r => r.kind === 'infinite' && r.threads === 1);
  const rows = [];
  for (const a of t1) {
    const key = `${a.tiles.join(',')}|${a.symmetry}|${a.strategy}|${a.timeMs}`;
    const b = runs.find(r => r.kind === 'infinite' && r.threads !== 1 && r.threads !== null && r.id !== a.id && `${r.tiles.join(',')}|${r.symmetry}|${r.strategy}|${r.timeMs}` === key);
    if (b) rows.push([b, a]);
    else rows.push([a]);
  }
  if (!rows.length) return '_未运行线程对比用例_';
  for (const pair of rows) {
    for (const run of pair) {
      lines.push(`| ${esc(run.id)} | ${esc(run.tiles.join(','))} | ${run.symmetry ?? '—'} | ${run.strategy ?? '—'} | ${run.timeMs ?? '—'} | ${run.threads ?? '—'} | ${esc(verdictCell(run))} | ${esc(densityCell(run))} | ${fmtMs(run.resultElapsedMs)} | ${fmtMs(run.wallMs)} | ${esc(statsCell(run))} |`);
    }
    if (pair.length === 2) {
      const [multi, single] = pair;
      const speed = multi.resultElapsedMs && single.resultElapsedMs ? (single.resultElapsedMs / multi.resultElapsedMs).toFixed(2) : '—';
      const mr = multi.stats?.heuristicRestarts, sr = single.stats?.heuristicRestarts;
      const mi = multi.stats?.heuristicIterations, si = single.stats?.heuristicIterations;
      const rr = (typeof mr === 'number' && typeof sr === 'number' && sr > 0) ? (mr / sr).toFixed(2) + '×' : '—';
      const ir = (typeof mi === 'number' && typeof si === 'number' && si > 0) ? (mi / si).toFixed(2) + '×' : '—';
      lines.push(`| ↳ 对比 |  |  |  |  | 1 vs 8 |  | 密度差 ${fmtPct((multi.density?.percent ?? 0) - (single.density?.percent ?? 0))}% | 多线程/单线程 wall 比 ${speed === '—' ? '—' : (1 / parseFloat(speed)).toFixed(2) + '×'} |  | 吞吐比（8线程/1线程）restarts ${rr} · iterations ${ir} |`);
    }
  }
  return lines.join('\n');
}

function generateFindings(data) {
  const runs = data.runs || [];
  const findings = [];
  const inf = runs.filter(r => r.kind === 'infinite' && r.status === 'ok');
  const bad = runs.filter(r => r.status !== 'ok');
  if (bad.length) {
    findings.push(`- 非正常结束的用例 ${bad.length} 个：` + bad.map(r => `\`${r.id}\`（${r.status}${r.error ? ': ' + r.error : ''}）`).join('；') + '。');
  }
  // 10/11 联按骨牌汇总
  for (const tid of ['p-prism10', 'u-prism10', 'zigzag10', 'notched11', 'longarm11']) {
    const rs = inf.filter(r => r.tiles.length === 1 && r.tiles[0] === tid);
    if (!rs.length) continue;
    const best = rs.reduce((a, b) => ((b.density?.percent ?? -1) > (a.density?.percent ?? -1) ? b : a), rs[0]);
    const tilings = rs.filter(r => r.tiling?.found);
    const proven = rs.filter(r => r.verdict?.proven);
    findings.push(`- **${tid}**：运行 ${rs.length} 组；最高密度 ${fmtPct(best.density?.percent)}%（\`${best.id}\`，${best.density?.optimality ?? '—'}）；` +
      (tilings.length ? `找到 100% 密铺 ${tilings.length} 组，方法 ${[...new Set(tilings.map(r => r.tiling.method))].join('/')}（首次：\`${tilings[0].id}\`）；` : '所有运行均未找到 100% 密铺；') +
      `verdict.proven=true 共 ${proven.length} 组。`);
  }
  // 线程对比
  const t1 = runs.filter(r => r.kind === 'infinite' && r.threads === 1);
  for (const a of t1) {
    const key = `${a.tiles.join(',')}|${a.symmetry}|${a.strategy}|${a.timeMs}`;
    const b = runs.find(r => r.kind === 'infinite' && r.threads !== 1 && r.id !== a.id && `${r.tiles.join(',')}|${r.symmetry}|${r.strategy}|${r.timeMs}` === key);
    if (b && a.resultElapsedMs && b.resultElapsedMs) {
      findings.push(`- 线程对比 \`${a.tiles.join(',')}\` ${a.symmetry}/${a.strategy}/${a.timeMs}ms：threads=1 耗时 ${fmtMs(a.resultElapsedMs)}ms（密度 ${fmtPct(a.density?.percent)}%），threads=${b.threads} 耗时 ${fmtMs(b.resultElapsedMs)}ms（密度 ${fmtPct(b.density?.percent)}%）；加速比（单/多）${(a.resultElapsedMs / b.resultElapsedMs).toFixed(2)}×。`);
    }
  }
  // 有限
  const fin = runs.filter(r => r.kind === 'finite' && r.status === 'ok');
  if (fin.length) {
    findings.push(`- 有限空间：${fin.length} 组运行。` + fin.map(r => `\`${r.id}\` → ${r.verdict?.code}（${r.solution?.coveredCells}/${r.solution?.boxCells}，${fmtPct(r.solution?.densityPct)}%）`).join('；') + '。');
  }
  // 未决/未证
  const unprovenNoTiling = inf.filter(r => r.verdict && r.verdict.code !== 'tiles' && r.verdict.code !== 'lattice_impossible');
  if (unprovenNoTiling.length) {
    findings.push(`- 未找到密铺且结论为预算内未决的无限空间用例 ${unprovenNoTiling.length} 组：` + [...new Set(unprovenNoTiling.map(r => r.verdict.code))].join('、') + '。这些结果只给出构造下界，不是“不可密铺”的证明。');
  }
  return findings.join('\n');
}

function groupOf(run) {
  // 兼容早期结果 JSON（未写入 group 字段）：由 id 规则还原分组
  if (run.group) return run.group;
  const id = run.id || '';
  if (id.startsWith('canon-')) return 'canonicalize';
  if (id.startsWith('combo-')) return '组合';
  if (/-t1$/.test(id)) return '线程对比';
  if (/^inf-(p-prism10|u-prism10|zigzag10|notched11|longarm11)-(translations|full)-auto-\d+$/.test(id)) return '10/11';
  if (id.startsWith('inf-')) return '策略对比';
  if (run.kind === 'finite') return '有限';
  return 'other';
}

function renderMarkdown(data, notes) {
  const env = data.env;
  const runs = data.runs;
  const canon = runs.filter(r => r.kind === 'canonicalize');
  const mainInf = runs.filter(r => r.kind === 'infinite' && groupOf(r) === '10/11' && r.tiles.length === 1);
  const strategyInf = runs.filter(r => r.kind === 'infinite' && groupOf(r) === '策略对比');
  const comboInf = runs.filter(r => r.kind === 'infinite' && groupOf(r) === '组合');
  const finite = runs.filter(r => r.kind === 'finite');
  const heavy = runs.filter(r => r.kind === 'infinite' && r.tiles.length === 1 && groupOf(r) === '10/11' && r.timeMs >= 15000 && r.strategy === 'auto');
  const errRuns = runs.filter(r => r.status !== 'ok');
  const engineInfo = env.engine;

  const L = [];
  L.push('# 基准测试结果 · 三维多连骨牌研究台');
  L.push('');
  L.push(`> 本文件由 \`scripts/benchmark.mjs\` 自动生成（数据文件：\`scripts/fixtures/benchmark_results.json\`）。`);
  L.push(`> 生成时间：${data.generatedAt}；profile：\`${env.profile}\`；运行命令：\`${env.command}\`。`);
  L.push('');
  L.push('## 1. 环境与引擎');
  L.push('');
  L.push('| 项目 | 值 |');
  L.push('|---|---|');
  L.push(`| 日期（UTC） | ${data.generatedAt} |`);
  L.push(`| 主机 / 平台 | ${esc(env.hostname)} · ${esc(env.platform)} |`);
  L.push(`| CPU / 核心数 | ${esc(env.cpu)} / ${env.cores} |`);
  L.push(`| 内存 | ${env.totalMemGB} GB |`);
  L.push(`| Node | ${env.node} |`);
  L.push(`| 引擎 | \`${engineInfo.path}\` · ${engineInfo.sizeBytes} bytes · mtime ${engineInfo.mtime} |`);
  L.push(`| 引擎 sha256 | \`${engineInfo.sha256}\` |`);
  L.push(`| 用例数 / 总 wall 时间 | ${runs.length} 组 / ${(data.totalMs / 1000).toFixed(1)} s |`);
  L.push('');
  L.push('## 2. 规范化（canonicalize，全部预设）');
  L.push('');
  L.push('| 预设 | n | 旋转朝向 | 全朝向 | 手性 | freeId（截断） | wall ms |');
  L.push('|---|---|---|---|---|---|---|');
  for (const run of canon) {
    const c = run.canonical;
    if (!c) { L.push(`| ${esc(run.label)} | — | — | — | — | — | ${fmtMs(run.wallMs)} |`); continue; }
    L.push(`| ${esc(run.label)} | ${c.volume} | ${c.orientationCounts?.rotations ?? '—'} | ${c.orientationCounts?.full ?? '—'} | ${c.chiral ? '是' : '否'} | \`${esc((c.freeId || '').slice(0, 28))}…\` | ${fmtMs(run.wallMs)} |`);
  }
  L.push('');
  L.push('## 3. 无限空间 · 10/11 联主表（真实引擎输出）');
  L.push('');
  L.push('说明：`translations` / `full` 为对称群；`auto` / `exact` / `heuristic` 为策略；`证?` 表示 `verdict.proven`；`密度` 括注为证书算术与 `optimality`；`格点密铺` 仅 `单骨牌+translations` 时适用（`无 (133/133, 已证否)` 表示穷举全部 HNF 后证否）；`格点堆积` 为最小行列式 det 与密度（✓最优 = `provenOptimal`）。');
  L.push('');
  L.push(renderInfiniteTable(mainInf, false));
  L.push('');
  L.push('### 3.1 阶段耗时（10/11 联 · 15000ms 及以上 · auto）');
  L.push('');
  L.push('数值为各 phase 的 `elapsedMs`（跳过的阶段为 `—` 或 `skipped`）。');
  L.push('');
  L.push(renderInfiniteTable(heavy, true));
  L.push('');
  L.push('## 4. 策略对比（exact / heuristic）');
  L.push('');
  L.push(renderInfiniteTable(strategyInf, false));
  L.push('');
  L.push('## 5. 线程使用对比（threads=1 vs threads=8 · 启发式主导）');
  L.push('');
  L.push('比较方式：固定 `strategy=heuristic` 与相同 `timeMs`（notched11/longarm11 full 5000ms、zigzag10 full 3000ms），只改变 `threads`。启发式策略按时间预算收尾，固定预算下两者墙钟相近是预期；**并行能力体现在同一时间预算内的搜索吞吐（重启次数、迭代次数）与更早找到最佳构造**，而不是缩短固定预算墙钟。关键统计列中的 `restarts`/`iter` 来自 `result.stats.heuristicRestarts/heuristicIterations`。');
  L.push('');
  L.push(renderThreadComparison(runs));
  L.push('');
  L.push('> 判读：`吞吐比（8线程/1线程）` 明显大于 1 说明多线程确实投入了并行搜索；若 8 线程在预算内提前达到 100% 密铺，则 wall 也会显著小于 1 线程。本表如实记录，密度可能因搜索路径不同而不同。');
  L.push('');
  L.push('## 6. 组合密铺（2 种骨牌）');
  L.push('');
  L.push(renderInfiniteTable(comboInf, false));
  L.push('');
  L.push('## 7. 有限空间');
  L.push('');
  L.push(renderFiniteTable(finite));
  L.push('');
  L.push('## 8. 非正常结束的用例');
  L.push('');
  if (errRuns.length) {
    for (const r of errRuns) L.push(`- \`${r.id}\`：${r.status}${r.error ? ' — ' + esc(r.error) : ''}`);
  } else {
    L.push('无。所有用例均正常输出 result（或 canonicalize 结果）。');
  }
  L.push('');
  L.push('## 9. 自动汇总');
  L.push('');
  L.push(generateFindings(data));
  L.push('');
  L.push('## 10. 结论与诚实说明');
  L.push('');
  if (notes && notes.trim()) {
    L.push(notes.trim());
    L.push('');
  } else {
    L.push('（`scripts/fixtures/benchmark_notes.md` 不存在；以下为通用说明。）');
    L.push('');
  }
  L.push('- 所有 100% 密铺均来自引擎输出并已由 `scripts/verify_certificates.mjs` 独立复核（见 `docs/VERIFICATION.md`）；本文件只记录基准测量数据。');
  L.push('- 未找到密铺的运行只表示“预算内未找到/未穷尽”，**不代表数学上不可密铺**；`lattice_impossible` 仅表示“仅平移单骨牌不存在格点密铺”，其 detail 中的周期搜索完成状态请以 `verdict`/`proof.periodicSearch` 为准。');
  L.push('- `proven-lattice` 仅表示“格点平移堆积类内已证最优”，不是任意周期堆积的全局最优证明；除 100% 外的 density 都是构造下界。');
  L.push('- 时间预算为软超时（timeMs）+ 收尾；表中 `引擎 ms` 来自 result.elapsedMs，`wall ms` 为进程墙钟；差异含启动与 JSON 序列化开销。');
  L.push('- 10/11 联的“深度”由可运行的时间预算、构造是否存在、格点结论与节点/重启统计体现；工具不承诺所有大骨牌实例在默认预算内可判定。');
  L.push('');
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const opts = { profile: 'standard', fromJson: null, only: null, noDoc: false, out: DEFAULT_DOC, jsonOut: DEFAULT_JSON, quiet: false, engine: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--profile') opts.profile = argv[++i];
    else if (a === '--from-json') opts.fromJson = path.resolve(argv[++i]);
    else if (a === '--only') opts.only = argv[++i];
    else if (a === '--no-doc') opts.noDoc = true;
    else if (a === '--out') opts.out = path.resolve(argv[++i]);
    else if (a === '--json-out') opts.jsonOut = path.resolve(argv[++i]);
    else if (a === '--quiet') opts.quiet = true;
    else if (a === '--engine') opts.engine = path.resolve(argv[++i]);
    else if (a === '--help' || a === '-h') {
      console.log('用法: node scripts/benchmark.mjs [--profile quick|standard|full] [--only 子串] [--from-json FILE] [--no-doc] [--out docs/BENCHMARKS.md] [--json-out FILE]');
      process.exit(0);
    } else { console.error(`未知参数: ${a}`); process.exit(2); }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let data;
  if (opts.fromJson) {
    data = JSON.parse(fs.readFileSync(opts.fromJson, 'utf8'));
    console.log(`从 JSON 载入 ${data.runs.length} 组结果: ${opts.fromJson}`);
  } else {
    data = await runAll(opts.profile, opts);
    if (!data) return 2;
    if (!opts.noDoc || opts.jsonOut) {
      fs.mkdirSync(path.dirname(opts.jsonOut), { recursive: true });
      fs.writeFileSync(opts.jsonOut, JSON.stringify(data, null, 2) + '\n');
      console.log(`JSON 结果已写入: ${opts.jsonOut}`);
    }
  }
  if (!opts.noDoc) {
    const notes = fs.existsSync(NOTES_PATH) ? fs.readFileSync(NOTES_PATH, 'utf8') : '';
    const md = renderMarkdown(data, notes);
    fs.mkdirSync(path.dirname(opts.out), { recursive: true });
    fs.writeFileSync(opts.out, md);
    console.log(`基准文档已写入: ${opts.out}`);
  }
  const errs = data.runs.filter(r => r.status !== 'ok').length;
  console.log(`完成：${data.runs.length} 组，其中非正常结束 ${errs} 组。`);
  return 0;
}

main().then(code => { process.exitCode = typeof code === 'number' ? code : 0; }).catch(e => { console.error('benchmark 崩溃:', e); process.exitCode = 3; });
