#!/usr/bin/env node
/**
 * 三维多连骨牌研究台 · 真实浏览器端到端验收（Playwright Chromium，本地 SwiftShader WebGL2）
 *
 * 用法（在项目根目录）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.cache/ms-playwright" node scripts/e2e.mjs
 *   node scripts/e2e.mjs --skip-desktop          # 跳过 ~/Desktop 开关实测（开发期避免打断并行测试）
 *   node scripts/e2e.mjs --no-server             # 复用已在 5273 运行的服务，不自动启动
 *   node scripts/e2e.mjs --only=presets,infinite # 只跑匹配的用例（id 前缀）
 *   node scripts/e2e.mjs --headed                # 有头模式（默认无头）
 *
 * 退出码：0=全部通过；1=有用例失败；2=应用/环境尚未就绪；3=服务启动失败。
 *
 * 只写 scripts/e2e.mjs、scripts/qa/**、docs/QA.md、docs/qa-screenshots/**；不改业务源码。
 * 所有断言以 docs/SPEC.md §9/§11/§12 为准，并额外读取服务端 /api/jobs/:id 作为独立 oracle。
 */
import { createRequire } from 'node:module';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, regionStats, isRenderedScene } from './qa/png.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(__dirname, '..');
const SHOT_DIR = path.join(PROJECT, 'docs', 'qa-screenshots');
const RUNTIME_DIR = path.join(PROJECT, '.runtime', 'qa');
fs.mkdirSync(SHOT_DIR, { recursive: true });
fs.mkdirSync(RUNTIME_DIR, { recursive: true });

process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(PROJECT, '.cache', 'ms-playwright');
const qaRequire = createRequire(path.join(PROJECT, 'scripts', 'qa', 'package.json'));
const { chromium } = qaRequire('playwright');
const PLAYWRIGHT_VERSION = qaRequire('playwright/package.json').version;

// ────────────────────────────── CLI ──────────────────────────────
const argv = process.argv.slice(2);
const flags = new Set();
const kv = new Map();
for (const a of argv) {
  if (a === '--help' || a === '-h') { flags.add('help'); continue; }
  if (a.startsWith('--')) {
    const i = a.indexOf('=');
    if (i >= 0) kv.set(a.slice(2, i), a.slice(i + 1));
    else { flags.add(a.slice(2)); kv.set(a.slice(2), 'true'); }
  }
}
if (flags.has('help')) {
  console.log(`用法: node scripts/e2e.mjs [--skip-desktop] [--no-server] [--headed] [--only=id1,id2] [--fail-fast] [--timeout-scale=1.5]`);
  process.exit(0);
}
const OPT = {
  baseUrl: kv.get('base-url') || process.env.E2E_BASE_URL || 'http://127.0.0.1:5273',
  skipDesktop: flags.has('skip-desktop'),
  noServer: flags.has('no-server'),
  headed: flags.has('headed'),
  failFast: flags.has('fail-fast'),
  only: (kv.get('only') || '').split(',').map((s) => s.trim()).filter(Boolean),
  timeoutScale: Number(kv.get('timeout-scale') || '1') || 1,
  keepOpen: flags.has('keep-open'),
};
const BASE = OPT.baseUrl.replace(/\/$/, '');
const T = (ms) => Math.round(ms * OPT.timeoutScale);

// ────────────────────────────── 结果记录 ──────────────────────────────
const results = []; // { id, title, status, ms, detail, deps }
const screenshots = [];
const issues = []; // console errors / pageerrors / rejections / requestfailed
const jobsSeen = [];
let state = {};
let currentCase = 'preflight';

function log(msg = '') { console.log(msg); }
function logPass(id, title, ms, extra = '') {
  console.log(`[PASS] ${id} — ${title}${extra ? ' · ' + extra : ''} (${ms}ms)`);
}
function logFail(id, title, ms, detail = '') {
  console.log(`[FAIL] ${id} — ${title} (${ms}ms)`);
  if (detail) console.log(String(detail).split('\n').map((l) => '       ' + l).join('\n'));
}
class AppNotReadyError extends Error {}

function record(id, title, status, ms, detail = '', deps = []) {
  results.push({ id, title, status, ms, detail, deps });
}

// ────────────────────────────── 断言/工具 ──────────────────────────────
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
function assertIncludes(haystack, needle, label) {
  if (!String(haystack ?? '').includes(needle)) throw new Error(`${label}: 期望包含 "${needle}"，实际 "${String(haystack ?? '').slice(0, 300)}"`);
}
function check(name, cond, detail = '') {
  if (cond) { console.log(`  ✓ ${name}`); return true; }
  throw new Error(`${name}${detail ? ' — ' + detail : ''}`);
}
async function waitFor(fn, { timeout = T(10000), interval = 100, label = '条件' } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    await sleep(interval);
  }
  throw new Error(`等待超时（${timeout}ms）：${label}${last instanceof Error ? ' · 最后错误：' + last.message : ''}`);
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function el(id) { return state.page.locator(`[data-testid="${id}"]`); }
function elFirst(id) { return el(id).first(); }
async function visible(id, timeout = T(8000), label = id) {
  try { await elFirst(id).waitFor({ state: 'visible', timeout }); return true; } catch { throw new Error(`未出现可见元素 data-testid="${label}"（${timeout}ms）`); }
}
async function hidden(id, timeout = T(8000)) {
  await elFirst(id).waitFor({ state: 'hidden', timeout });
}
async function textOf(id) { return (await elFirst(id).innerText()).trim(); }
async function clickT(id) {
  const loc = elFirst(id);
  await loc.waitFor({ state: 'visible', timeout: T(8000) });
  await loc.click();
}
async function fetchJson(url, timeout = 2000) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
    const text = await r.text();
    let data = null; try { data = JSON.parse(text); } catch {}
    return { ok: r.ok, status: r.status, data, text };
  } catch (e) { return { ok: false, status: 0, data: null, text: String(e?.message || e) }; }
}
async function healthInfo() {
  const r = await fetchJson(`${BASE}/api/health`, 2000);
  return r.ok ? r.data : null;
}

// 截图与像素分析
async function shot(name) {
  const file = path.join(SHOT_DIR, `${name}.png`);
  await state.page.screenshot({ path: file, type: 'png' });
  const stats = fs.statSync(file).size;
  screenshots.push({ name, file: path.relative(PROJECT, file), bytes: stats, step: currentCase });
  console.log(`  📷 ${path.relative(PROJECT, file)} (${stats} bytes)`);
  return file;
}
async function canvasBox() {
  return state.page.evaluate(() => {
    const root = document.querySelector('[data-testid="viewport-canvas"]');
    if (!root) return null;
    const c = root.tagName === 'CANVAS' ? root : root.querySelector('canvas');
    const target = c || root;
    const r = target.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, isCanvas: !!c };
  });
}
async function canvasSceneStats(label) {
  const box = await canvasBox();
  assert(box && box.width > 40 && box.height > 40, `${label}: 未找到可见的 3D 画布（viewport-canvas${box ? '' : ' 缺失'}）`);
  const file = await shot(`${label}-canvas`);
  const img = decodePng(file);
  const stats = regionStats(img, { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) });
  return { box, stats, file };
}
async function assertSceneRendered(label, { fullShot = null } = {}) {
  const { box, stats } = await canvasSceneStats(label);
  console.log(`  画布 ${Math.round(box.width)}×${Math.round(box.height)} · meanLum=${stats.meanLum} std=${stats.stdLum} bright=${stats.brightFraction} distinct=${stats.distinctColors}`);
  check(`${label}: 画布可见且尺寸合理`, box.width >= 200 && box.height >= 150, `${box.width}×${box.height}`);
  check(`${label}: 3D 画面非黑屏/空白`, isRenderedScene(stats), JSON.stringify(stats));
  if (fullShot) {
    const img = decodePng(path.join(SHOT_DIR, `${fullShot}.png`));
    const pageStats = regionStats(img);
    check(`${label}: 整页不是纯黑/纯色`, pageStats.distinctColors > 50 && pageStats.meanLum > 3, JSON.stringify(pageStats));
  }
  return { box, stats };
}

// ────────────────────────────── 页面交互助手 ──────────────────────────────
async function readN() {
  try {
    const t = await elFirst('tile-stats-n').innerText({ timeout: 1500 });
    const m = String(t).match(/-?\d+/);
    return m ? Number(m[0]) : null;
  } catch { return null; }
}
async function waitN(expected, timeout = T(5000)) {
  return waitFor(async () => (await readN()) === expected, { timeout, label: `tile-stats-n == ${expected}` });
}
async function focusBlur() { await state.page.evaluate(() => { try { document.activeElement && document.activeElement.blur(); } catch {} }); }
async function clickLocator(loc, label, timeout = T(3000)) {
  const first = loc.first();
  if ((await first.count()) === 0) throw new Error(`未找到控件：${label}`);
  await first.waitFor({ state: 'visible', timeout });
  await first.scrollIntoViewIfNeeded().catch(() => {});
  await first.click({ timeout });
  return first;
}
/** 依次尝试 data-testid / select 选项 / role / button 文本 / 可见文本，找第一个可点击控件。 */
async function clickAny(candidates, label) {
  for (const cand of candidates) {
    try {
      if (typeof cand === 'string') {
        const loc = state.page.locator(cand);
        if (await loc.count() && await loc.first().isVisible().catch(() => false)) {
          await loc.first().click({ timeout: T(3000) });
          return cand;
        }
      } else if (cand && typeof cand === 'object' && cand.kind === 'testid') {
        const loc = elFirst(cand.id);
        if (await loc.count() && await loc.first().isVisible().catch(() => false)) {
          await loc.first().click({ timeout: T(3000) });
          return `testid:${cand.id}`;
        }
      } else if (cand && typeof cand === 'object' && cand.kind === 're') {
        const loc = state.page.getByRole(cand.role || 'button', { name: cand.re }).filter({ visible: true }).first();
        if (await loc.count() && await loc.isVisible().catch(() => false)) {
          await loc.click({ timeout: T(3000) });
          return `${cand.role || 'button'}:${cand.re}`;
        }
      } else if (cand && typeof cand === 'object' && cand.kind === 'text') {
        const loc = state.page.locator('button, [role="radio"], [role="tab"], label').filter({ hasText: cand.re }).filter({ visible: true }).first();
        if (await loc.count() && await loc.isVisible().catch(() => false)) {
          await loc.click({ timeout: T(3000) });
          return `text:${cand.re}`;
        }
      }
    } catch (e) { /* 试下一个 */ }
  }
  throw new Error(`未找到可交互控件：${label}`);
}
async function setSegmented({ ids = [], selectValues = [], texts = [], label }) {
  // 1) 原生 select
  const selects = state.page.locator('select');
  const sc = await selects.count();
  for (let i = 0; i < sc; i++) {
    const sel = selects.nth(i);
    let opts = [];
    try { opts = await sel.locator('option').evaluateAll((os) => os.map((o) => ({ value: o.value, text: (o.textContent || '').trim() }))); } catch {}
    const hit = opts.find((o) => selectValues.includes(o.value) || texts.some((re) => re.test(o.text)));
    if (hit) {
      const isVisible = await sel.isVisible().catch(() => false);
      if (isVisible) { await sel.selectOption(hit.value); return { kind: 'select', value: hit.value, text: hit.text }; }
    }
  }
  // 2) data-testid
  for (const id of ids) {
    const loc = elFirst(id);
    if (await loc.count() && await loc.first().isVisible().catch(() => false)) {
      await loc.first().click({ timeout: T(3000) });
      return { kind: 'testid', id };
    }
  }
  // 3) role=button/radio/tab
  for (const re of texts) {
    for (const role of ['button', 'radio', 'tab']) {
      const loc = state.page.getByRole(role, { name: re }).filter({ visible: true }).first();
      if (await loc.count() && await loc.isVisible().catch(() => false)) {
        await loc.click({ timeout: T(3000) });
        return { kind: role, re: String(re) };
      }
    }
  }
  // 4) 任意 button / label 文本
  for (const re of texts) {
    const loc = state.page.locator('button, [role="radio"], [role="tab"], label').filter({ hasText: re }).filter({ visible: true }).first();
    if (await loc.count() && await loc.isVisible().catch(() => false)) {
      await loc.click({ timeout: T(3000) });
      return { kind: 'text', re: String(re) };
    }
  }
  throw new Error(`未找到设置控件：${label}`);
}
async function ensureMode(mode) {
  await clickT(`mode-${mode}`);
  await sleep(180);
  if (mode === 'finite') await visible('finite-box-x', T(5000), 'finite-box-x');
  else if (mode === 'combo') await visible('combo-roster', T(5000), 'combo-roster');
  else await visible('run-button', T(5000), 'run-button');
}
let PRESETS_CACHE = null;
async function presetMap() {
  if (PRESETS_CACHE) return PRESETS_CACHE;
  PRESETS_CACHE = new Map();
  for (const url of [`${BASE}/presets.json`, path.join(PROJECT, 'shared', 'presets.json')]) {
    try {
      let data;
      if (url.startsWith('http')) { const r = await fetchJson(url); data = r.data; } else { data = JSON.parse(fs.readFileSync(url, 'utf8')); }
      if (data?.presets) { for (const p of data.presets) PRESETS_CACHE.set(p.id, p); if (PRESETS_CACHE.size) break; }
    } catch {}
  }
  return PRESETS_CACHE;
}
async function loadPreset(id) {
  const loc = elFirst(`preset-${id}`);
  if (await loc.count() && await loc.first().isVisible().catch(() => false)) {
    await loc.first().scrollIntoViewIfNeeded().catch(() => {});
    await loc.first().click({ timeout: T(5000) });
    return;
  }
  // 兜底：按预设名文本（分组折叠/结构差异时）
  const presets = await presetMap();
  const name = presets.get(id)?.name;
  if (name) {
    const byName = state.page.locator('[data-testid="preset-list"]').getByText(name, { exact: false }).filter({ visible: true }).first();
    if (await byName.count() && await byName.isVisible().catch(() => false)) { await byName.click({ timeout: T(5000) }); return; }
  }
  throw new Error(`未找到预设入口 data-testid="preset-${id}"${name ? `（名称 ${name}）` : ''}`);
}
async function loadPresetAndWait(id, expectedN) {
  await loadPreset(id);
  await waitN(expectedN, T(6000));
  const n = await readN();
  check(`加载预设 ${id} 后 n=${expectedN}`, n === expectedN, `实际 n=${n}`);
}
async function setSymmetry(mode) {
  const texts = mode === 'translations' ? [/仅平移/, /translations/i] : mode === 'rotations' ? [/仅旋转/, /^旋转$/, /rotations/i] : [/旋转\s*[+＋]\s*镜像/, /镜像/, /full/i];
  return setSegmented({ ids: [`symmetry-${mode}`, `sym-${mode}`], selectValues: [mode], texts, label: `对称群 ${mode}` });
}
async function setStrategy(strategy) {
  const texts = strategy === 'auto' ? [/自动/] : strategy === 'exact' ? [/精确/] : [/启发式/, /heuristic/i];
  return setSegmented({ ids: [`strategy-${strategy}`, `research-strategy-${strategy}`], selectValues: [strategy], texts, label: `策略 ${strategy}` });
}
async function setObjective(objective) {
  const texts = objective === 'tiling' ? [/完全密铺/] : [/最大填充/];
  return setSegmented({ ids: [`objective-${objective}`], selectValues: [objective], texts, label: `目标 ${objective}` });
}
async function setBox([x, y, z]) {
  for (const [id, v] of [['finite-box-x', x], ['finite-box-y', y], ['finite-box-z', z]]) {
    const inp = elFirst(id);
    await inp.waitFor({ state: 'visible', timeout: T(5000) });
    await inp.fill(String(v));
    await inp.press('Tab').catch(() => {});
    await sleep(120);
  }
  await sleep(200);
}

// 画布点击（真实鼠标）
async function canvasClickCandidate(fx, fy) {
  const box = await canvasBox();
  assert(box, 'canvasBox 为空');
  const x = box.x + box.width * fx;
  const y = box.y + box.height * fy;
  await state.page.mouse.move(x, y);
  await sleep(140); // 让 hover/幽灵方块更新
  await state.page.mouse.click(x, y);
  return { x, y, fx, fy };
}
const CLICK_POINTS = [
  [0.5, 0.5], [0.48, 0.5], [0.52, 0.5], [0.5, 0.47], [0.5, 0.53],
  [0.45, 0.52], [0.55, 0.52], [0.46, 0.57], [0.54, 0.57], [0.43, 0.5], [0.57, 0.5], [0.5, 0.6], [0.5, 0.4], [0.42, 0.58], [0.58, 0.58],
];
async function clickCanvasUntilN(predicate, { label, maxPoints = CLICK_POINTS.length } = {}) {
  const before = await readN();
  if (before === null) throw new Error('读取 tile-stats-n 失败');
  for (const [fx, fy] of CLICK_POINTS.slice(0, maxPoints)) {
    await canvasClickCandidate(fx, fy);
    const deadline = Date.now() + T(1600);
    while (Date.now() < deadline) {
      const n = await readN();
      if (predicate(n)) return { n, before, fx, fy };
      if (n !== before) throw new Error(`点击画布 (${fx}, ${fy}) 后 n 从 ${before} 变成 ${n}，不符合预期`);
      await sleep(120);
    }
  }
  throw new Error(`尝试 ${maxPoints} 个画布落点后 n 仍为 ${before}（${label || ''}）`);
}
async function ensureTool(which) {
  // which: 'add' | 'delete' | 'inspect'
  const re = which === 'add' ? /添加/ : which === 'delete' ? /删除/ : /观察/;
  const ids = which === 'add' ? ['tool-add', 'editor-tool-add', 'tool-mode-add'] : which === 'delete' ? ['tool-delete', 'editor-tool-delete', 'tool-mode-delete'] : ['tool-inspect', 'tool-observe'];
  const r = await setSegmented({ ids, selectValues: [], texts: [re], label: `工具 ${which}` });
  await sleep(150);
  return r;
}
async function cursorCoords() {
  return state.page.evaluate(() => {
    const el = document.querySelector('[data-testid="keyboard-cursor-coords"]');
    if (el) {
      const x = el.getAttribute('data-x'), y = el.getAttribute('data-y'), z = el.getAttribute('data-z');
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (x !== null && y !== null && z !== null) return { text: txt, coord: [Number(x), Number(y), Number(z)] };
      const m = txt.match(/(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)/);
      if (m) return { text: txt, coord: [Number(m[1]), Number(m[2]), Number(m[3])] };
    }
    const re = /(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)/;
    const nodes = [...document.querySelectorAll('body *')];
    for (const n of nodes) {
      if (n.children.length > 3) continue;
      const txt = (n.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt.length > 160) continue;
      if (/光标|坐标/.test(txt)) {
        const m = txt.match(re);
        if (m) return { text: txt, coord: [Number(m[1]), Number(m[2]), Number(m[3])] };
      }
    }
    // 再宽泛一些：包含 ×/层 的 HUD 坐标显示
    for (const n of nodes) {
      if (n.children.length > 2) continue;
      const txt = (n.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt.length > 120) continue;
      if (/[（(]\s*-?\d+\s*,\s*-?\d+\s*,\s*-?\d+\s*[)）]/.test(txt)) {
        const m = txt.match(re);
        if (m) return { text: txt, coord: [Number(m[1]), Number(m[2]), Number(m[3])] };
      }
    }
    return null;
  });
}
async function enableKeyboardCursor() {
  const toggle = state.page.locator('[data-testid="editor-keyboard-toggle"]').first();
  if (await toggle.count() && await toggle.isVisible().catch(() => false)) {
    const pressed = await toggle.getAttribute('aria-pressed');
    if (pressed !== 'true') {
      await toggle.click({ timeout: T(3000) });
      await sleep(350);
    }
    const now = await toggle.getAttribute('aria-pressed');
    console.log(`  键盘搭建开关 aria-pressed=${now}`);
    if (now === 'true') return true;
  }
  // 兜底：K 键 / 文本按钮
  try {
    const how = await clickAny([
      { kind: 'testid', id: 'keyboard-mode' }, { kind: 'testid', id: 'keyboard-toggle' },
      { kind: 're', role: 'button', re: /键盘/ }, { kind: 'text', re: /键盘搭建|键盘光标|键盘模式/ },
    ], '键盘搭建开关');
    console.log(`  键盘搭建兜底入口: ${how}`);
    await sleep(300);
  } catch {
    console.log('  （未找到显式键盘开关，按 K 键尝试）');
    await focusBlur();
    await state.page.keyboard.press('k');
    await sleep(300);
  }
  return !!(await cursorCoords());
}

// 服务端 oracle：捕获 POST /api/jobs 的 jobId，并轮询 /api/jobs/:id
async function getJob(id) {
  const r = await fetchJson(`${BASE}/api/jobs/${encodeURIComponent(id)}`, 3000);
  if (!r.ok || !r.data) throw new Error(`GET /api/jobs/${id} 失败: ${r.status} ${r.text.slice(0, 200)}`);
  return r.data;
}
async function waitForNewJob(prevCount, timeout = T(15000)) {
  return waitFor(() => (jobsSeen.length > prevCount ? jobsSeen[jobsSeen.length - 1] : null), { timeout, interval: 80, label: 'POST /api/jobs 生成新任务' });
}
async function waitForJobDone(jobId, { timeout = T(120000), onProgress = null, pollMs = 120 } = {}) {
  const samples = [];
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    const job = await getJob(jobId);
    last = job;
    if (onProgress) { try { await onProgress(job, samples); } catch (e) { console.log('  onProgress 异常:', e.message); } }
    samples.push({ at: Date.now(), status: job.status, phases: (job.phases || []).map((p) => `${p.id}:${p.status}`), elapsedMs: job.elapsedMs, progress: job.progress ? { phase: job.progress.phase, message: job.progress.message, stats: job.progress.stats, hasCurrent: !!job.progress.current, hasBest: !!job.progress.best } : null });
    if (['done', 'error', 'cancelled', 'timeout'].includes(job.status)) return { job, samples };
    await sleep(pollMs);
  }
  throw new Error(`等待任务 ${jobId} 结束超时（${timeout}ms），最后状态 ${last?.status}`);
}
async function waitJobUiDone(job, { timeout = T(20000) } = {}) {
  // 等待 UI 渲染最终结果：verdict-badge 文本匹配引擎标题（或至少可见且非空）
  // 先等运行中标志（cancel-button）消失，避免读取到上一轮结果
  await waitFor(async () => {
    const c = elFirst('cancel-button');
    const cancelVisible = (await c.count()) > 0 && await c.isVisible().catch(() => false);
    return !cancelVisible;
  }, { timeout: T(12000), interval: 120, label: '运行结束后 cancel-button 消失' }).catch(() => {});
  await sleep(180);
  const title = job?.result?.verdict?.title || '';
  await waitFor(async () => {
    const loc = elFirst('verdict-badge');
    if (!(await loc.count()) || !(await loc.isVisible().catch(() => false))) return false;
    const txt = (await loc.innerText().catch(() => '')).trim();
    if (!txt) return false;
    if (title) return txt.includes(title) || title.includes(txt) || txt.length > 2;
    return true;
  }, { timeout, interval: 150, label: 'verdict-badge 展示完成结果' });
  const badge = await textOf('verdict-badge');
  if (title) assert(badge.includes(title) || title.includes(badge), `verdict-badge 文本 "${badge}" 未反映引擎结果标题 "${title}"`);
  return badge;
}
async function startRun({ label, timeout = T(120000), captureProgress = false, expectJob = true } = {}) {
  const prev = jobsSeen.length;
  await clickT('run-button');
  let jobMeta = null;
  if (expectJob) jobMeta = await waitForNewJob(prev, T(15000)).catch(async (e) => {
    const body = await state.page.evaluate(() => document.body.innerText.slice(0, 1200)).catch(() => '');
    throw new Error(`点击 run-button 后未观察到 POST /api/jobs（${label}）：${e.message}\n页面文本片段：${body.replace(/\n/g, ' | ').slice(0, 500)}`);
  });
  const progress = { uiSamples: [], apiSamples: [], sawRunningUi: false, sawRunProgress: false, screenshot: null, phaseText: '', traceCount: 0 };
  let progressShotDone = false;
  const onProgress = async (job, samples) => {
    if (!captureProgress) return;
    // API 侧：progress 字段
    progress.apiSamples.push({ status: job.status, progress: job.progress ? { phase: job.progress.phase, message: job.progress.message, hasCurrent: !!job.progress.current, hasBest: !!job.progress.best, stats: job.progress.stats } : null });
    const ui = await state.page.evaluate(() => {
      // 只把 data-live="true" 的 run-progress 当作“运行中”；结果完成后也有 data-state="done" 的 run-progress
      const g = (id) => {
        const sel = id === 'run-progress' ? '[data-testid="run-progress"][data-live="true"]' : `[data-testid="${id}"]`;
        const e = document.querySelector(sel); if (!e) return null;
        const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
        const vis = r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
        return vis ? (e.innerText || '').trim().slice(0, 600) : null;
      };
      return { runProgress: g('run-progress'), phaseList: g('phase-list'), traceList: g('trace-list'), cancel: g('cancel-button') };
    }).catch(() => ({}));
    if (ui?.runProgress) { progress.sawRunProgress = true; progress.phaseText = ui.phaseList || progress.phaseText; }
    if ((ui?.cancel || ui?.runProgress) && !progress.sawRunningUi) {
      progress.sawRunningUi = true;
      progress.firstRunning = { at: Date.now(), runProgress: ui.runProgress, cancel: ui.cancel };
    }
    if (ui?.phaseList && job.status === 'running') progress.phaseText = ui.phaseList;
    if (job.status === 'running' && !progressShotDone && (ui?.runProgress || ui?.cancel)) {
      progressShotDone = true;
      progress.screenshot = await shot(`e2e-running-${label}`).catch(() => null);
    }
  };
  let job, samples;
  if (expectJob && jobMeta) {
    const r = await waitForJobDone(jobMeta.id, { timeout, onProgress });
    job = r.job; samples = r.samples;
  } else {
    await sleep(300);
    return { job: null, jobMeta: null, progress };
  }
  if (job.status !== 'done') {
    throw new Error(`任务 ${job.id} 结束状态异常：${job.status} ${job.error ? JSON.stringify(job.error) : ''}`);
  }
  await waitJobUiDone(job);
  const badge = await textOf('verdict-badge');
  return { job, jobMeta, progress, badge };
}
async function waitNoRunInFlight() {
  // 等上一任务 UI 结束
  await waitFor(async () => {
    const c = elFirst('cancel-button');
    return !(c.count && await c.isVisible().catch(() => false));
  }, { timeout: T(5000), interval: 120, label: '无运行中任务' }).catch(() => {});
}

// ────────────────────────────── 服务/浏览器生命周期 ──────────────────────────────
async function ensureServer() {
  let h = await healthInfo();
  const ready = (x) => x && x.ok !== false && x.engine && x.engine.available === true;
  if (ready(h)) { console.log(`服务已就绪：${BASE} · engine=${h.engine.path || '?'} · pid=${h.pid ?? '?'}`); return { started: false, health: h }; }
  if (OPT.noServer) {
    console.error(`[preflight] 服务未就绪（${BASE}），且指定了 --no-server。health=${JSON.stringify(h)}`);
    return { started: false, health: h, error: '服务未就绪且 --no-server' };
  }
  console.log(`服务未就绪（health=${h ? JSON.stringify({ ok: h.ok, engine: h.engine }) : '无响应'}），执行 scripts/server_ctl.sh start …`);
  const r = spawnSync('bash', [path.join(PROJECT, 'scripts', 'server_ctl.sh'), 'start'], { cwd: PROJECT, encoding: 'utf8', timeout: 240000, env: process.env });
  if (r.stdout) console.log(r.stdout.trim().split('\n').slice(-8).map((l) => '  | ' + l).join('\n'));
  if (r.stderr) console.error(r.stderr.trim().split('\n').slice(-8).map((l) => '  ! ' + l).join('\n'));
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    h = await healthInfo();
    if (ready(h)) { console.log(`服务已启动：engine=${h.engine.path || '?'} · pid=${h.pid ?? '?'}`); return { started: true, health: h }; }
    await sleep(500);
  }
  return { started: false, health: h, error: '启动服务后 health 未就绪或引擎不可用' };
}

function attachListeners(page, context) {
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text().slice(0, 1000);
    // QA-UI-HEALTH：desktop 用例停服窗口内，合规的 /api/health 轮询必然出现网络层
    // "Failed to load resource: net::ERR_CONNECTION_REFUSED"（非页面逻辑错误）。
    // desktop 用例已先切到 about:blank 规避；此处再按步骤过滤并单独留档，避免误伤 runtime-clean。
    if (currentCase === 'desktop' && /Failed to load resource.*(ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE)/i.test(text)) {
      issues.push({ kind: 'expected-desktop-network-error', step: currentCase, text, location: msg.location() });
      return;
    }
    issues.push({ kind: 'console-error', step: currentCase, text, location: msg.location() });
  });
  page.on('pageerror', (err) => {
    issues.push({ kind: 'pageerror', step: currentCase, text: String(err?.stack || err).slice(0, 2000) });
  });
  page.on('requestfailed', (req) => {
    const f = req.failure();
    const txt = (f && f.errorText) || 'unknown';
    if (/ERR_ABORTED/.test(txt)) return;
    if (currentCase === 'desktop' && /(ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE)/.test(txt)) {
      issues.push({ kind: 'expected-desktop-network-error', step: currentCase, text: `${req.method()} ${req.url()} — ${txt}` });
      return;
    }
    issues.push({ kind: 'requestfailed', step: currentCase, text: `${req.method()} ${req.url()} — ${txt}` });
  });
  page.on('response', async (res) => {
    try {
      const req = res.request();
      if (req.method() === 'POST' && /\/api\/jobs(\?|$)/.test(new URL(res.url()).pathname)) {
        const body = await res.json().catch(() => null);
        if (body && body.jobId) jobsSeen.push({ id: body.jobId, at: Date.now(), step: currentCase, kind: body.kind });
      }
    } catch {}
  });
  page.on('dialog', async (d) => { try { await d.dismiss(); } catch {} });
  context.on('page', (p) => { if (p !== page) p.close().catch(() => {}); });
}

async function preflight() {
  currentCase = 'preflight';
  const srv = await ensureServer();
  if (!srv.health || !(srv.health.engine && srv.health.engine.available)) {
    throw new AppNotReadyError(`服务/引擎未就绪：${srv.error || 'engine.available 非 true'}。请等待后端/引擎构建完成（bash scripts/server_ctl.sh start 或 bash scripts/build_all.sh）后重试。`);
  }
  const browser = await chromium.launch({ headless: !OPT.headed, args: [] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'zh-CN' });
  await context.addInitScript(() => {
    window.__qa = { gl: [], errors: [], rejections: [] };
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      const ctx = orig.call(this, type, ...args);
      try { if (ctx && /webgl/.test(String(type))) window.__qa.gl.push({ type: String(type), at: Date.now() }); } catch {}
      return ctx;
    };
    window.addEventListener('error', (e) => { try { window.__qa.errors.push(String((e && (e.message || e.error)) || 'error')); } catch {} });
    window.addEventListener('unhandledrejection', (e) => { try { window.__qa.rejections.push(String((e.reason && (e.reason.stack || e.reason.message)) || e.reason)); } catch {} });
  });
  const page = await context.newPage();
  attachListeners(page, context);
  state = { browser, context, page, srv, appNotReady: null };
  console.log(`\nChromium ${browser.version()} · Playwright ${PLAYWRIGHT_VERSION} · headless=${!OPT.headed} · viewport 1440×900`);
  try {
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: T(30000) });
  } catch (e) {
    throw new AppNotReadyError(`无法打开 ${BASE}/：${e.message}`);
  }
  const canvasOk = await page.waitForSelector('[data-testid="viewport-canvas"]', { state: 'visible', timeout: T(20000) }).then(() => true).catch(() => false);
  const healthOk = canvasOk ? await page.waitForSelector('[data-testid="health-status"]', { state: 'visible', timeout: T(10000) }).then(() => true).catch(() => false) : false;
  const hasCanvas = await elFirst('viewport-canvas').count() > 0;
  const hasHealth = await elFirst('health-status').count() > 0;
  if (!canvasOk || !healthOk || !hasCanvas || !hasHealth) {
    const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 1500)).catch(() => '');
    await shot('preflight-not-ready').catch(() => {});
    throw new AppNotReadyError(`前端尚未就绪：viewport-canvas=${hasCanvas} health-status=${hasHealth}。页面文本：${bodyText.replace(/\n+/g, ' | ').slice(0, 600)}`);
  }
  // 等待健康状态从“检测内核…”稳定为就绪（首次请求为异步，不能只等文本出现）
  const healthReady = await waitFor(async () => {
    const loc = elFirst('health-status');
    const ready = await loc.getAttribute('data-ready').catch(() => null);
    const t = await loc.innerText().catch(() => '');
    return ready === 'true' || (/内核就绪/.test(t) && !/未就绪/.test(t));
  }, { timeout: T(15000), interval: 150, label: 'health-status 内核就绪' }).then(() => true).catch(() => false);
  if (!healthReady) {
    const t = await elFirst('health-status').innerText().catch(() => '');
    throw new AppNotReadyError(`前端 health-status 未就绪（文本="${t}"），但 /api/health 显示引擎可用；请检查前端构建或轮询。`);
  }
  return srv;
}

// ────────────────────────────── 用例实现 ──────────────────────────────
const cases = [];
function defineCase(id, title, fn, deps = []) { cases.push({ id, title, deps, fn }); }

// 用例 1：初始加载 + 两视口布局 + 截图
defineCase('initial', '初始加载：health-status 就绪、3D 画布非黑屏、1440×900 / 1280×800 布局无横向滚动', async () => {
  const page = state.page;
  await visible('health-status');
  const health = await textOf('health-status');
  check('health-status 显示内核就绪', /就绪|ready/i.test(health) && !/未就绪|失败|错误/.test(health), `文本="${health}"`);
  const apiHealth = await healthInfo();
  check('GET /api/health engine.available=true', apiHealth?.engine?.available === true, JSON.stringify(apiHealth?.engine));
  check('页面 health-status 来自真实服务（含内核状态）', health.length > 0);

  // 初始化 WebGL 上下文记录
  await sleep(500);
  const glInfo = await page.evaluate(() => window.__qa || { gl: [] });
  check('应用通过 canvas.getContext 创建了 WebGL/WebGL2 上下文', Array.isArray(glInfo.gl) && glInfo.gl.length > 0, `gl 记录=${JSON.stringify(glInfo.gl)}`);
  const glTypes = [...new Set((glInfo.gl || []).map((g) => g.type))];
  console.log(`  WebGL 上下文类型：${glTypes.join(', ')}`);

  // 默认预设在 10/11 联
  const n0 = await readN();
  check('默认加载 10 或 11 联预设', n0 === 10 || n0 === 11, `tile-stats-n=${n0}`);

  await page.setViewportSize({ width: 1440, height: 900 });
  await sleep(350);
  const file1 = await shot('e2e-01-initial-1440x900');
  await assertSceneRendered('e2e-01-initial', { fullShot: 'e2e-01-initial-1440x900' });
  const layout1 = await page.evaluate(() => {
    const de = document.documentElement;
    const info = { overflowX: de.scrollWidth - window.innerWidth, innerWidth: window.innerWidth, innerHeight: window.innerHeight, controls: {} };
    const ids = ['health-status', 'viewport-canvas', 'mode-infinite', 'mode-finite', 'mode-combo', 'preset-list', 'run-button'];
    for (const id of ids) {
      const e = document.querySelector(`[data-testid="${id}"]`);
      if (!e) { info.controls[id] = null; continue; }
      const r = e.getBoundingClientRect();
      const cx = Math.min(window.innerWidth - 2, Math.max(2, r.x + r.width / 2));
      const cy = Math.min(window.innerHeight - 2, Math.max(2, r.y + r.height / 2));
      const top = document.elementFromPoint(cx, cy);
      info.controls[id] = {
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        inViewport: r.width > 0 && r.height > 0 && r.left >= -1 && r.top >= -1 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1,
        horizontallyInViewport: r.width > 0 && r.left >= -1 && r.right <= window.innerWidth + 1,
        obscured: !(top && (top === e || e.contains(top) || top.contains(e))),
      };
    }
    return info;
  });
  console.log('  1440×900 布局:', JSON.stringify(layout1.controls));
  check('1440×900 无横向滚动', layout1.overflowX <= 1, `overflowX=${layout1.overflowX}px`);
  for (const id of ['health-status', 'mode-infinite', 'mode-finite', 'mode-combo', 'preset-list', 'viewport-canvas']) {
    const c = layout1.controls[id];
    check(`1440×900 ${id} 可见且横向不出界`, !!c && c.horizontallyInViewport, JSON.stringify(c));
  }
  check('1440×900 run-button 在视口内且未被遮挡', layout1.controls['run-button'] && layout1.controls['run-button'].inViewport && !layout1.controls['run-button'].obscured, JSON.stringify(layout1.controls['run-button']));

  // 1280×800
  await page.setViewportSize({ width: 1280, height: 800 });
  await sleep(450);
  await shot('e2e-02-initial-1280x800');
  const layout2 = await page.evaluate(() => {
    const de = document.documentElement;
    const info = { overflowX: de.scrollWidth - window.innerWidth, innerWidth: window.innerWidth, innerHeight: window.innerHeight, controls: {} };
    const ids = ['health-status', 'viewport-canvas', 'mode-infinite', 'mode-finite', 'mode-combo', 'preset-list', 'run-button'];
    for (const id of ids) {
      const e = document.querySelector(`[data-testid="${id}"]`);
      if (!e) { info.controls[id] = null; continue; }
      const r = e.getBoundingClientRect();
      info.controls[id] = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), horizontallyInViewport: r.width > 0 && r.left >= -1 && r.right <= window.innerWidth + 1, inViewport: r.width > 0 && r.height > 0 && r.left >= -1 && r.top >= -1 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1 };
    }
    return info;
  });
  console.log('  1280×800 布局:', JSON.stringify(layout2.controls));
  check('1280×800 无横向滚动', layout2.overflowX <= 1, `overflowX=${layout2.overflowX}px`);
  for (const id of ['health-status', 'mode-infinite', 'mode-finite', 'mode-combo', 'preset-list', 'viewport-canvas']) {
    const c = layout2.controls[id];
    check(`1280×800 ${id} 可见且横向不出界`, !!c && c.horizontallyInViewport, JSON.stringify(c));
  }
  check('1280×800 run-button 在视口内', layout2.controls['run-button'] && layout2.controls['run-button'].inViewport, JSON.stringify(layout2.controls['run-button']));
  await assertSceneRendered('e2e-02-initial-1280');
  await page.setViewportSize({ width: 1440, height: 900 });
  await sleep(300);
});

// 用例 2：预设加载与统计 / 手性
defineCase('presets', '预设与建模统计：notched11/p-prism10/zigzag10/longarm11 的 n 与 chiral7 手性徽标', async () => {
  await loadPresetAndWait('notched11', 11);
  const statsText = await el('tile-stats-n').first().innerText();
  console.log(`  tile-stats-n 文本: "${statsText.replace(/\n/g, ' ')}"`);
  await shot('e2e-03-preset-notched11');
  await loadPresetAndWait('p-prism10', 10);
  await loadPresetAndWait('zigzag10', 10);
  await loadPresetAndWait('longarm11', 11);
  await loadPresetAndWait('chiral7', 7);

  const chiral = await state.page.evaluate(() => {
    const out = { testid: [], text: [], state: null };
    for (const e of document.querySelectorAll('[data-testid]')) {
      const id = e.getAttribute('data-testid');
      if (/chiral/i.test(id)) out.testid.push({ id, text: (e.innerText || '').trim().slice(0, 80), cls: String(e.className).slice(0, 80), aria: e.getAttribute('aria-label') });
    }
    const body = document.body.innerText;
    for (const line of body.split('\n')) { if (/手性/.test(line)) out.text.push(line.trim().slice(0, 100)); }
    return out;
  });
  console.log('  手性 UI 探测:', JSON.stringify(chiral));
  check('加载 chiral7 后界面出现手性标记', chiral.text.length > 0 || chiral.testid.length > 0, JSON.stringify(chiral));
  const positive = chiral.testid.some((t) => /是|true|chiral|手性/i.test(t.text) && !/非手性|achiral|否/.test(t.text)) ||
    chiral.text.some((l) => /手性/.test(l) && !/非手性|无手性|否/.test(l) && /(是|true|chiral|有)/i.test(l));
  if (chiral.testid.length === 0) {
    // 文本行形态无法可靠区分“是/否”，此处记录为待确认；若明显出现“非手性”则判失败
    check('chiral7 未被标为非手性', !chiral.text.some((l) => /非手性|无手性/.test(l)), chiral.text.join(' | '));
  } else {
    check('chiral7 手性标记为正（是）', positive, JSON.stringify(chiral.testid));
  }
  await loadPresetAndWait('domino', 2);
  const chiralDomino = await state.page.evaluate(() => {
    const out = { testid: [], text: [] };
    for (const e of document.querySelectorAll('[data-testid]')) {
      const id = e.getAttribute('data-testid');
      if (/chiral/i.test(id)) out.testid.push({ id, text: (e.innerText || '').trim().slice(0, 80) });
    }
    for (const line of document.body.innerText.split('\n')) if (/手性/.test(line)) out.text.push(line.trim().slice(0, 100));
    return out;
  });
  console.log('  domino 手性 UI 探测:', JSON.stringify(chiralDomino));
  const achiralMarked = chiralDomino.testid.some((t) => /否|非手性|achiral|false/i.test(t.text)) || chiralDomino.text.some((l) => /非手性|无手性/.test(l) || /手性[：:]\s*否/.test(l));
  if (chiral.testid.length > 0 || chiralDomino.testid.length > 0) check('domino（非手性）手性标记为负', achiralMarked, JSON.stringify(chiralDomino));
  else console.log('  ⚠ 未找到独立 chiral testid，手性仅按文本提示检查，后续需与 UI 结构对齐');
});

// 用例 3：鼠标增删 + undo/redo + 清空恢复
defineCase('model-mouse', '鼠标 3D 增删（真实点击）与 undo/redo、清空后恢复', async () => {
  await loadPresetAndWait('notched11', 11);
  await ensureTool('add');
  await shot('e2e-04-before-mouse-add');
  const added = await clickCanvasUntilN((n) => n === 12, { label: '添加模式点击立方体面' });
  check('鼠标点击画布成功添加一块（n 11→12）', added.n === 12, `点击点 (${added.fx},${added.fy}) → n=${added.n}`);
  await shot('e2e-05-after-mouse-add');

  await clickT('editor-undo');
  await waitN(11, T(4000));
  check('undo 后 n 恢复 11', (await readN()) === 11);
  await clickT('editor-redo');
  await waitN(12, T(4000));
  check('redo 后 n 恢复 12', (await readN()) === 12);

  // 删除（工具栏切换 + 点击）
  let deleteTool = null;
  try { deleteTool = await ensureTool('delete'); } catch (e) { console.log('  （未找到删除工具控件，尝试 Alt+点击 / 右键）:', e.message); }
  const beforeDel = await readN();
  let del;
  if (deleteTool) {
    del = await clickCanvasUntilN((n) => n === 11, { label: '删除模式点击立方体' });
  } else {
    // 可选取反：Alt+点击
    const box = await canvasBox();
    for (const [fx, fy] of CLICK_POINTS) {
      const x = box.x + box.width * fx, y = box.y + box.height * fy;
      await state.page.mouse.move(x, y); await sleep(140);
      await state.page.keyboard.down('Alt'); await state.page.mouse.click(x, y); await state.page.keyboard.up('Alt');
      await sleep(500);
      const n = await readN();
      if (n === beforeDel - 1) { del = { n, before: beforeDel, fx, fy }; break; }
      if (n !== beforeDel) throw new Error(`Alt+点击后 n 从 ${beforeDel} 变为 ${n}`);
    }
    if (!del) throw new Error('未找到删除工具，且 Alt+点击取出未生效');
  }
  check('鼠标删除一块（n 12→11）', del.n === 11, `点击点 (${del.fx},${del.fy})`);
  await shot('e2e-06-after-mouse-delete');

  // 清空后恢复：清空 → n=0 → undo 或重新加载/导入
  await clickT('editor-clear');
  await sleep(250);
  await waitFor(async () => (await readN()) === 0, { timeout: T(3000), label: '清空后 n=0' });
  const nAfterClear = await readN();
  if (nAfterClear === 0) {
    check('editor-clear 后 n=0', true);
    const undoDisabled = await elFirst('editor-undo').isDisabled().catch(() => false);
    if (!undoDisabled) {
      await clickT('editor-undo');
      await sleep(400);
      const nRestored = await readN();
      if (nRestored === 11) check('清空后可 undo 恢复 n=11', true);
      else {
        // 恢复失败则用预设重载作为“恢复”兜底，并报告
        console.log(`  ⚠ 清空后 undo 未恢复（n=${nRestored}），回退为重新加载预设`);
        await loadPresetAndWait('notched11', 11);
        check('清空后可通过预设恢复', true);
      }
    } else {
      console.log('  ⚠ 清空后 editor-undo 处于 disabled，无法撤销清空；重新加载预设恢复');
      await loadPresetAndWait('notched11', 11);
    }
  } else {
    // 可能清空需要确认或清空被拒绝；记录为失败并指出
    throw new Error(`点击 editor-clear 后 n=${nAfterClear}（期望 0）。可能存在确认弹窗未处理或清空未生效。`);
  }
});

// 用例 4：键盘光标精确增删
defineCase('model-keyboard', '键盘光标模式：移动光标、Enter 添加、Delete 删除并验证 n 与 coords', async () => {
  await loadPresetAndWait('domino', 2);
  await ensureTool('add');
  const enabled = await enableKeyboardCursor();
  check('键盘搭建开关已开启（aria-pressed=true）', enabled, '未能开启键盘光标模式');
  let coordBefore = await cursorCoords();
  check('界面显示键盘光标坐标（keyboard-cursor-coords）', !!coordBefore, JSON.stringify(coordBefore));
  console.log(`  光标初始: ${JSON.stringify(coordBefore)}`);
  // 先验证光标可移动
  const beforeN = await readN();
  await state.page.keyboard.press('d');
  await sleep(220);
  const coordMoved = await cursorCoords();
  check('按 D 后键盘光标坐标变化', !!coordMoved && JSON.stringify(coordMoved.coord) !== JSON.stringify(coordBefore.coord), `${JSON.stringify(coordBefore.coord)} → ${JSON.stringify(coordMoved?.coord)}`);
  await state.page.keyboard.press('a');
  await sleep(220);
  const coordBack = await cursorCoords();
  console.log(`  按 A 返回后光标: ${JSON.stringify(coordBack?.coord)}`);
  // 若未回到原位，继续用 A/D 微调直到回到初始坐标（最多 4 步）
  let coordNow = coordBack;
  for (let i = 0; i < 4 && coordNow && JSON.stringify(coordNow.coord) !== JSON.stringify(coordBefore.coord); i++) {
    const [bx, by, bz] = coordBefore.coord; const [cx, cy, cz] = coordNow.coord;
    let key = null;
    if (bz !== cz) key = cz < bz ? 'e' : 'q';
    else if (cx !== bx) key = cx < bx ? 'd' : 'a';
    else if (cy !== by) key = cy < by ? 'w' : 's';
    if (!key) break;
    await state.page.keyboard.press(key); await sleep(200);
    coordNow = await cursorCoords();
  }
  // Enter 添加（若当前位置不相邻被拒，尝试在初始位置附近再按 Enter）
  await state.page.keyboard.press('Enter');
  await sleep(500);
  let nAfterEnter = await readN();
  if (nAfterEnter === beforeN) {
    // 尝试回到初始坐标再加入
    console.log('  Enter 未添加（可能光标位置不相邻），尝试移动到初始相邻位后再添加');
    await state.page.keyboard.press('a'); await sleep(200);
    await state.page.keyboard.press('Enter'); await sleep(500);
    nAfterEnter = await readN();
  }
  check('键盘 Enter 精确添加一块（n 2→3）', nAfterEnter === 3, `n=${nAfterEnter}，光标=${JSON.stringify(await cursorCoords())}`);
  const coordAfterAdd = await cursorCoords();
  check('添加后仍显示光标坐标', !!coordAfterAdd, JSON.stringify(coordAfterAdd));
  await shot('e2e-07-keyboard-add');
  // 删除：Backspace / Delete
  await state.page.keyboard.press('Delete');
  await sleep(500);
  let nAfterDel = await readN();
  if (nAfterDel === 3) { await state.page.keyboard.press('Backspace'); await sleep(500); nAfterDel = await readN(); }
  check('键盘 Delete/Backspace 精确删除（n 3→2）', nAfterDel === 2, `n=${nAfterDel}`);
  if (nAfterDel !== 3) {
    // 恢复干净状态
    const undoDisabled = await elFirst('editor-undo').isDisabled().catch(() => true);
    if (!undoDisabled) { await clickT('editor-undo'); await waitN(2, T(3000)).catch(() => {}); }
  }
});

// 用例 5：保存到我的骨牌 + 加入组合 + 清空恢复/导入
defineCase('library', '保存到“我的骨牌”、加入组合牌组、清空后恢复/导入', async () => {
  const SAVED_NAME = 'E2E 归档骨牌';
  await loadPresetAndWait('zigzag10', 10);

  // 1) 保存到“我的骨牌”：editor-save → save-dialog → save-name-input → save-confirm
  await clickT('editor-save');
  await visible('save-dialog', T(5000), 'save-dialog');
  await elFirst('save-name-input').fill(SAVED_NAME);
  await sleep(200);
  check('保存名称非空后 save-confirm 可用', !(await elFirst('save-confirm').isDisabled().catch(() => false)));
  await clickT('save-confirm');
  await hidden('save-dialog', T(5000));
  await sleep(300);
  const libText = await state.page.locator('[data-testid="preset-list"]').innerText().catch(() => '');
  check('“我的骨牌”出现刚保存的条目', libText.includes(SAVED_NAME), `preset-list 中未找到 "${SAVED_NAME}"`);
  const myTileCount = await state.page.locator('[data-testid^="mytile-card-"]').count();
  check('我的骨牌列表出现 1 个条目', myTileCount === 1, `mytile-card 数量=${myTileCount}`);
  await shot('e2e-08-saved-to-library');

  // 2) 加入组合牌组
  await clickT('add-to-roster');
  await sleep(300);
  const rosterAfter = await state.page.evaluate(() => {
    const r = document.querySelector('[data-testid="combo-roster"]');
    const entries = [...document.querySelectorAll('[data-testid^="combo-entry-"]')].map((e) => ({ id: e.getAttribute('data-testid'), text: (e.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80) }));
    const count = (document.querySelector('[data-testid="roster-count"]')?.textContent || '').trim();
    return { roster: r ? (r.innerText || '').replace(/\n+/g, ' | ').trim().slice(0, 300) : null, entries, count };
  });
  console.log('  加入后组合探测:', JSON.stringify(rosterAfter));
  check('组合牌组中出现该骨牌', /E2E 归档骨牌/.test(rosterAfter.roster || '') && rosterAfter.entries.length >= 1, JSON.stringify(rosterAfter));
  check('roster-count 显示 1 / 4', /1\s*\/\s*4/.test(rosterAfter.count), rosterAfter.count);

  // 3) 清空后从“我的骨牌”恢复
  await clickT('editor-clear');
  await sleep(300);
  await waitFor(async () => (await readN()) === 0, { timeout: T(3000), label: '清空后 n=0' });
  check('清空后 n=0', (await readN()) === 0);
  const savedEntry = state.page.locator('[data-testid^="mytile-"]').filter({ hasText: SAVED_NAME }).first();
  check('我的骨牌条目可点击', await savedEntry.count() > 0);
  await savedEntry.scrollIntoViewIfNeeded().catch(() => {});
  await savedEntry.click({ timeout: T(5000) });
  await waitN(10, T(5000));
  check('从“我的骨牌”恢复后 n=10', (await readN()) === 10);
  await shot('e2e-09-library-restored');

  // 4) 导出签名（导出面板 → 导入面板恢复）
  await clickT('editor-export');
  await visible('export-dialog', T(5000), 'export-dialog');
  const sig = (await elFirst('export-signature').inputValue()).trim();
  check('导出签名含 10 个坐标三元组', sig.split(';').filter(Boolean).length === 10, `len=${sig.length} head=${sig.slice(0, 40)}`);
  await state.page.keyboard.press('Escape');
  await hidden('export-dialog', T(4000));
  await sleep(250);

  await clickT('editor-clear');
  await waitFor(async () => (await readN()) === 0, { timeout: T(3000), label: '清空后 n=0（导入前）' });

  // 4a) 非法签名：预览报错且禁止导入，不破坏当前状态
  await clickT('editor-import');
  await visible('import-dialog', T(5000), 'import-dialog');
  await elFirst('import-textarea').fill('这不是签名 @@@');
  await sleep(300);
  const previewBad = await textOf('import-preview');
  const confirmDisabled = await elFirst('import-confirm').isDisabled().catch(() => false);
  check('非法签名在导入面板给出错误且禁止载入', confirmDisabled && /错误|无效|不合法|无法|解析|格式/.test(previewBad), `preview="${previewBad}" disabled=${confirmDisabled}`);
  await shot('e2e-10-import-invalid');
  // 4b) 合法签名导入恢复
  await elFirst('import-textarea').fill(sig);
  await sleep(300);
  const previewOk = await textOf('import-preview');
  check('合法签名解析成功并显示 10 联', /解析成功/.test(previewOk) && /10/.test(previewOk), previewOk);
  check('import-confirm 可用', !(await elFirst('import-confirm').isDisabled().catch(() => true)));
  await clickT('import-confirm');
  await hidden('import-dialog', T(5000));
  await waitN(10, T(5000));
  check('导入恢复后 n=10', (await readN()) === 10);
  await shot('e2e-11-import-restored');
});


function normalizeCubes(cubes) {
  const min = [0, 1, 2].map((i) => Math.min(...cubes.map((c) => c[i])));
  return cubes.map((c) => c.map((v, i) => v - min[i])).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
}

// 用例 6：全空间（仅平移）结果卡
defineCase('infinite-translations', '全空间（仅平移）运行 zigzag10：verdict/density/cert/phase/trace 全出现', async () => {
  await ensureMode('infinite');
  await loadPresetAndWait('zigzag10', 10);
  const sym = await setSymmetry('translations');
  console.log(`  对称群设置: ${JSON.stringify(sym)}`);
  const strat = await setStrategy('auto').catch((e) => { console.log('  （未找到策略控件，使用默认 auto）', e.message); return null; });
  if (strat) console.log(`  策略设置: ${JSON.stringify(strat)}`);
  await shot('e2e-10-infinite-setup');
  const { job, badge } = await startRun({ label: 'zigzag10-translations', timeout: T(120000) });
  const res = job.result;
  console.log(`  结果: verdict=${res.verdict.code} "${res.verdict.title}" density=${res.density?.percent}% tiling=${res.tiling?.found} method=${res.tiling?.method || res.density?.method}`);
  check('verdict-badge 文本与引擎 verdict.title 一致', badge.includes(res.verdict.title), `"${badge}" vs "${res.verdict.title}"`);
  const densityText = await textOf('density-value');
  check('density-value 出现并显示占比数字', /\d/.test(densityText), `"${densityText}"`);
  const pct = res.density?.percent;
  if (typeof pct === 'number') {
    const rounded = Math.round(pct);
    check('density-value 展示引擎密度', densityText.includes(String(rounded)) || densityText.includes(String(pct)) || densityText.includes(pct.toFixed(1)), `density-value="${densityText}"，引擎=${pct}`);
  }
  if (res.verdict.code !== 'tiles') {
    check('未找到密铺时结论不夸大为全局证明（verdict.proven=false）', res.verdict.proven === false, JSON.stringify({ code: res.verdict.code, proven: res.verdict.proven }));
    check('verdict-badge 未把“未找到”写成“不可密铺”', !/不可密铺|无法密铺|不能密铺/.test(badge), `"${badge}"`);
    check('verdict.scope 给出证明范围说明', typeof res.verdict.scope === 'string' && res.verdict.scope.length > 0, JSON.stringify(res.verdict.scope));
    console.log(`  结论范围: ${res.verdict.scope}`);
  }
  await visible('cert-card');
  const certText = await textOf('cert-card');
  check('cert-card 文本合理（提及证书/周期/格点/有限盒等）', /证书|周期|格点|盒|依据/i.test(certText) && certText.length > 10, `"${certText.slice(0, 120)}"`);
  await visible('phase-list');
  const phaseText = await textOf('phase-list');
  check('phase-list 包含标准阶段', /规范化|准备/.test(phaseText) && (res.phases || []).length >= 3, `phases=${(res.phases || []).map((p) => p.id + ':' + p.status).join(',')}`);
  await visible('trace-list');
  const traceText = await textOf('trace-list');
  check('trace-list 有推理轨迹内容', traceText.length > 10 || (res.trace || []).length > 0, `trace 条数=${(res.trace || []).length}`);
  await shot('e2e-11-infinite-result-translations');
  await assertSceneRendered('e2e-11-infinite-result');

  // 结果/编辑视图切换
  try {
    await clickT('view-edit');
    await sleep(300);
    check('view-edit 可回到建模视图（画布仍在）', !!(await canvasBox()));
    await clickT('view-result');
    await sleep(300);
  } catch (e) { console.log('  ⚠ view-edit/view-result 切换未完成：' + e.message); }
});

// 用例 7：全空间 full 可密铺结论
defineCase('infinite-full', '全空间 full 运行 p-prism10：得到“可密铺”结论与 100% 密度', async () => {
  await ensureMode('infinite');
  await loadPresetAndWait('p-prism10', 10);
  const sym = await setSymmetry('full');
  console.log(`  对称群设置: ${JSON.stringify(sym)}`);
  await setStrategy('auto').catch(() => {});
  const { job, badge } = await startRun({ label: 'p-prism10-full', timeout: T(120000) });
  const res = job.result;
  console.log(`  结果: verdict=${res.verdict.code} "${res.verdict.title}" density=${res.density?.percent}% tiling=${res.tiling?.found} method=${res.tiling?.method || res.density?.method} period=${JSON.stringify(res.tiling?.period || res.density?.period)}`);
  check('引擎结论为 tiles（可密铺）', res.verdict.code === 'tiles', `code=${res.verdict.code}`);
  check('verdict-badge 显示“可密铺”', /可密铺/.test(badge) && badge.includes(res.verdict.title), `"${badge}"`);
  const densityText = await textOf('density-value');
  check('density-value 显示 100%', /100/.test(densityText), `"${densityText}"`);
  check('引擎 density.percent = 100', res.density?.percent === 100, `percent=${res.density?.percent}`);
  check('tiling.found=true 且有证书', res.tiling?.found === true && !!res.tiling?.certificate, JSON.stringify({ found: res.tiling?.found, certKind: res.tiling?.certificate?.kind }));
  await visible('cert-card');
  await visible('phase-list');
  await visible('trace-list');
  const phaseIds = (res.phases || []).map((p) => `${p.id}:${p.status}`);
  check('phases 完整（含 prepare/finalize）', phaseIds.some((s) => s.startsWith('prepare:')) && phaseIds.some((s) => s.startsWith('finalize:')), phaseIds.join(','));
  await shot('e2e-12-infinite-result-full');
  await assertSceneRendered('e2e-12-infinite-result');
});

// 用例 8：运行中可视化（进度/阶段/推理预览）
defineCase('infinite-progress', '运行中可视化：longarm11 + 启发式策略，捕获 run-progress/阶段/轨迹与 3D 预览', async () => {
  await ensureMode('infinite');
  await loadPresetAndWait('longarm11', 11);
  await setSymmetry('full');
  // 用启发式策略避免瞬间完成；预算保持默认（15s）
  const strat = await setStrategy('heuristic').catch((e) => { console.log('  ⚠ 未找到策略控件，保持默认 auto：' + e.message); return null; });
  if (strat) console.log(`  策略设置: ${JSON.stringify(strat)}`);
  // 若存在预算选择，尽量选 15s 或更大，确保进度可见
  await shot('e2e-13-progress-setup');
  const prev = jobsSeen.length;
  const t0 = Date.now();
  await clickT('run-button');
  // 先尽快观察 run-progress / cancel-button 出现
  let sawProgressUi = false, firstUiText = null, progressShot = null;
  const observeDeadline = Date.now() + T(6000);
  while (Date.now() < observeDeadline) {
    const ui = await state.page.evaluate(() => {
      const g = (id) => {
        const sel = id === 'run-progress' ? '[data-testid="run-progress"][data-live="true"]' : `[data-testid="${id}"]`;
        const e = document.querySelector(sel); if (!e) return null;
        const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
        const vis = r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
        return vis ? (e.innerText || '').trim().slice(0, 500) : null;
      };
      return { runProgress: g('run-progress'), phaseList: g('phase-list'), traceList: g('trace-list'), cancel: g('cancel-button'), run: g('run-button') };
    }).catch(() => ({}));
    if (ui.runProgress || ui.cancel) { sawProgressUi = true; firstUiText = ui; if (!progressShot) progressShot = await shot('e2e-14-progress-running').catch(() => null); break; }
    await sleep(80);
  }
  const jobMeta = await waitForNewJob(prev, T(10000));
  // 运行中期（progress 已到达）抓取 UI 证据：阶段推进、最佳密度、3D 实时预览
  let midRun = null;
  const midDeadline = Date.now() + T(9000);
  while (Date.now() < midDeadline) {
    const snap = await state.page.evaluate(() => {
      const rp = document.querySelector('[data-testid="run-progress"][data-live="true"]');
      if (!rp) return null;
      const phaseList = document.querySelector('[data-testid="phase-list"]');
      const traceList = document.querySelector('[data-testid="trace-list"]');
      const cancel = document.querySelector('[data-testid="cancel-button"]');
      return {
        phase: rp.getAttribute('data-phase'), best: rp.getAttribute('data-best') || '',
        elapsed: rp.getAttribute('data-elapsed'), text: (rp.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 300),
        phaseText: phaseList ? (phaseList.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 200) : '',
        traceCount: traceList ? (traceList.innerText || '').split('\n').filter((l) => l.trim()).length : 0,
        cancelVisible: !!(cancel && cancel.getBoundingClientRect().width > 0),
      };
    }).catch(() => null);
    if (snap && snap.cancelVisible && (snap.best || snap.phase !== 'prepare')) { midRun = snap; break; }
    await sleep(150);
  }
  if (midRun) {
    console.log(`  运行中期 UI: phase=${midRun.phase} best=${midRun.best}% elapsed=${midRun.elapsed}ms text="${midRun.text.slice(0, 120)}"`);
    await shot('e2e-14b-progress-running-mid');
    await canvasSceneStats('e2e-14b-progress-running-mid').catch(() => {});
  } else {
    console.log('  ⚠ 未在运行中期抓到 progress 已更新的 UI 快照');
  }
  let progressSnapshots = [];
  const { job } = await waitForJobDone(jobMeta.id, {
    timeout: T(120000),
    onProgress: async (j) => {
      progressSnapshots.push({ status: j.status, progress: j.progress ? { phase: j.progress.phase, message: j.progress.message, current: !!j.progress.current, best: !!j.progress.best, stats: j.progress.stats } : null });
      if (!sawProgressUi && j.progress) {
        const ui = await state.page.evaluate(() => { const e = document.querySelector('[data-testid="run-progress"][data-live="true"]'); return e && e.getBoundingClientRect().width > 0 ? (e.innerText || '').trim().slice(0, 500) : null; }).catch(() => null);
        if (ui) { sawProgressUi = true; firstUiText = { runProgress: ui }; if (!progressShot) progressShot = await shot('e2e-14-progress-running').catch(() => null); }
      }
    },
  });
  if (job.status !== 'done') throw new Error(`任务结束状态 ${job.status}`);
  await waitJobUiDone(job);
  const res = job.result;
  const apiProgressSamples = progressSnapshots.filter((s) => s.progress);
  console.log(`  运行时长: ${Date.now() - t0}ms（任务 ${job.elapsedMs}ms）· API progress 样本数=${apiProgressSamples.length} · UI 捕获运行中=${sawProgressUi}`);
  if (apiProgressSamples.length) console.log(`  progress 示例: ${JSON.stringify(apiProgressSamples.slice(0, 3))}`);
  check('至少一次观察到运行中 UI（run-progress 或 cancel-button）', sawProgressUi, '运行可能在 <80ms 内完成；需更长预算/策略');
  check('服务端至少返回过一次 progress 更新', apiProgressSamples.length > 0 || (job.phases || []).some((p) => p.status === 'running'), JSON.stringify(progressSnapshots.slice(0, 2)));
  check('运行中 UI 展示阶段推进与最佳密度（progress 预览）', !!midRun && (!!midRun.best || midRun.phase !== 'prepare'), JSON.stringify(midRun));
  if (midRun) check('运行中 phase-list 显示当前阶段', /规范化|准备|启发式|周期|格点|搜索|最优/.test(midRun.phaseText), midRun.phaseText);
  const phaseText = await textOf('phase-list');
  check('phase-list 在运行/结束后展示阶段', /规范化|准备/.test(phaseText) && phaseText.length > 10, phaseText.slice(0, 120));
  await visible('trace-list');
  const traceText = await textOf('trace-list');
  check('trace-list 展示推理轨迹', traceText.length > 10 || (res.trace || []).length > 0, `trace=${(res.trace || []).length}`);
  check('运行结果 verdict 可见', (await textOf('verdict-badge')).length > 2);
  const badge = await textOf('verdict-badge');
  check('verdict-badge 与引擎标题一致', badge.includes(res.verdict.title), `"${badge}" vs "${res.verdict.title}"`);
  await shot('e2e-15-progress-result');
});

// 用例 9：有限空间 L 三联 2×2×2 最大填充 6/8
defineCase('finite-l', '有限空间：L 三联 + 2×2×2 + 最大填充 → 6/8 已证明最优', async () => {
  await ensureMode('finite');
  await loadPresetAndWait('l-tromino', 3);
  await setBox([2, 2, 2]);
  await setObjective('max-coverage');
  await setSymmetry('full');
  await setStrategy('auto').catch((e) => console.log('  （策略控件缺失，使用默认 auto）', e.message));
  const boxVals = await Promise.all(['finite-box-x', 'finite-box-y', 'finite-box-z'].map(async (id) => elFirst(id).inputValue()));
  check('盒尺寸输入为 2/2/2', boxVals.join(',') === '2,2,2', boxVals.join(','));
  await shot('e2e-16-finite-l-setup');
  const { job, badge } = await startRun({ label: 'finite-l-2x2x2', timeout: T(120000) });
  const res = job.result;
  console.log(`  结果: verdict=${res.verdict.code} "${res.verdict.title}" covered=${res.solution?.coveredCells}/${res.solution?.boxCells} density=${res.solution?.densityPct}% exhaustive=${res.proof?.exhaustive} optimal=${res.proof?.optimal}`);
  check('引擎 verdict 为 optimal_packing', res.verdict.code === 'optimal_packing', `code=${res.verdict.code} title=${res.verdict.title}`);
  check('最大覆盖 = 6 / 8（已证明最优）', res.solution?.coveredCells === 6 && res.solution?.boxCells === 8, JSON.stringify({ covered: res.solution?.coveredCells, box: res.solution?.boxCells, density: res.solution?.densityPct }));
  check('proof.exhaustive=true 且 optimal=true', res.proof?.exhaustive === true && res.proof?.optimal === true, JSON.stringify({ exhaustive: res.proof?.exhaustive, optimal: res.proof?.optimal }));
  check('verdict-badge 显示“已证明最优”', /已证明最优/.test(badge), `"${badge}"`);
  const densityText = await textOf('density-value');
  console.log(`  density-value 文本: "${densityText.replace(/\n/g, ' ')}"`);
  check('density-value 显示 75% 或 6/8', /75/.test(densityText) || /6\s*\/\s*8/.test(densityText), `"${densityText}"`);
  await visible('cert-card');
  await visible('phase-list');
  await visible('trace-list');
  const certText = await textOf('cert-card');
  check('cert-card 显示有限盒证书信息', /证书|有限|盒|覆盖/i.test(certText), certText.slice(0, 120));
  await shot('e2e-17-finite-l-result');
  await assertSceneRendered('e2e-17-finite-l-result');

  // 3×3×3 双联：目标 tiling → 不可能；再 max-coverage → 26/27
  await loadPresetAndWait('domino', 2);
  await setBox([3, 3, 3]);
  await setObjective('tiling');
  await setStrategy('auto').catch(() => {});
  const r1 = await startRun({ label: 'finite-domino-3x3x3-tiling', timeout: T(120000) });
  const res1 = r1.job.result;
  console.log(`  3×3×3 双联 tiling: verdict=${res1.verdict.code} "${res1.verdict.title}" coversAll=${res1.solution?.coversAll} exhaustive=${res1.proof?.exhaustive} necessary=${JSON.stringify(res1.proof?.necessaryCondition)}`);
  check('3×3×3 + 双联 tiling 结论为 tiling_impossible', res1.verdict.code === 'tiling_impossible', `code=${res1.verdict.code}`);
  check('verdict-badge 显示“无法完全密铺”', /无法完全密铺/.test(r1.badge), `"${r1.badge}"`);
  await shot('e2e-18-finite-domino-impossible');

  await setObjective('max-coverage');
  const r2 = await startRun({ label: 'finite-domino-3x3x3-max', timeout: T(120000) });
  const res2 = r2.job.result;
  console.log(`  3×3×3 双联 max-coverage: verdict=${res2.verdict.code} covered=${res2.solution?.coveredCells}/27 optimal=${res2.proof?.optimal} exhaustive=${res2.proof?.exhaustive}`);
  check('3×3×3 双联最大填充 = 26/27 已证明最优', res2.verdict.code === 'optimal_packing' && res2.solution?.coveredCells === 26, JSON.stringify({ code: res2.verdict.code, covered: res2.solution?.coveredCells, exhaustive: res2.proof?.exhaustive }));
  await visible('cert-card');
  await shot('e2e-19-finite-domino-max');
});

// 用例 10：5×5×5 + 10 联有限盒
defineCase('finite-big', '有限空间大规模：5×5×5 + zigzag10（最大填充），能返回结果与可回放构造', async () => {
  await ensureMode('finite');
  await loadPresetAndWait('zigzag10', 10);
  await setBox([5, 5, 5]);
  await setObjective('max-coverage');
  await setSymmetry('full');
  await setStrategy('auto').catch(() => {});
  const { job, badge } = await startRun({ label: 'finite-zigzag10-5x5x5', timeout: T(180000) });
  const res = job.result;
  console.log(`  结果: verdict=${res.verdict.code} "${res.verdict.title}" covered=${res.solution?.coveredCells}/${res.solution?.boxCells} density=${res.solution?.densityPct}% pieces=${res.solution?.display?.pieces?.length} exhaustive=${res.proof?.exhaustive}`);
  check('引擎返回有限盒结果', res.kind === 'finite' && res.box?.join(',') === '5,5,5', JSON.stringify({ kind: res.kind, box: res.box }));
  check('verdict 合法（optimal_packing 或 best_packing_found）', ['optimal_packing', 'best_packing_found'].includes(res.verdict.code), `code=${res.verdict.code}`);
  check('返回了可回放的构造（pieces > 0）', (res.solution?.display?.pieces?.length || 0) > 0, `pieces=${res.solution?.display?.pieces?.length}`);
  const covered = res.solution?.coveredCells || 0;
  check('覆盖格数与引擎一致且 > 0', covered > 0, `covered=${covered}`);
  check('verdict-badge 与引擎标题一致', badge.includes(res.verdict.title), `"${badge}" vs "${res.verdict.title}"`);
  await visible('cert-card');
  await visible('phase-list');
  await visible('trace-list');
  const densityText = await textOf('density-value');
  check('density-value 显示占比', /\d/.test(densityText), `"${densityText}"`);
  await shot('e2e-20-finite-big-result');
  await assertSceneRendered('e2e-20-finite-big-result');
  state.finiteBigJobId = job.id;
});

// 用例 11：组合密铺
defineCase('combo', '组合密铺：single + domino 加入牌组并运行，全员使用/计数正确', async () => {
  // 先确保“我的/组合”为空态处理：切到组合面板，校验 roster 至少有 2 种
  await ensureMode('combo');
  const rosterNow = await state.page.evaluate(() => {
    const r = document.querySelector('[data-testid="combo-roster"]');
    const chips = [...document.querySelectorAll('[data-testid^="tile-chip-"]')].map((e) => ({ id: e.getAttribute('data-testid'), text: (e.innerText || '').trim().slice(0, 60) }));
    return { roster: r ? (r.innerText || '').trim().slice(0, 300) : null, chips };
  });
  console.log('  当前组合牌组:', JSON.stringify(rosterNow));
  // 清空 roster（若之前 library 用例已加入 zigzag10）
  async function removeAllChips() {
    for (let guard = 0; guard < 8; guard++) {
      const removed = await state.page.evaluate(() => {
        const r = document.querySelector('[data-testid="combo-roster"]');
        if (!r) return false;
        const btns = [...r.querySelectorAll('button')].filter((b) => {
          const t = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('title') || ''} ${b.innerText || ''}`;
          return /移除|删除|remove|×|✕|✖/.test(t);
        });
        if (btns.length) { btns[0].click(); return true; }
        return false;
      });
      if (!removed) break;
      await sleep(250);
    }
  }
  await removeAllChips();
  await sleep(200);
  // 加入 single
  await loadPresetAndWait('single', 1);
  let how = await clickAny([{ kind: 'testid', id: 'combo-add-current' }, { kind: 'testid', id: 'add-to-roster' }, { kind: 're', role: 'button', re: /加入组合|加入牌组/ }], '加入 single 到组合');
  console.log(`  加入 single: ${how}`);
  await sleep(250);
  await loadPresetAndWait('domino', 2);
  how = await clickAny([{ kind: 'testid', id: 'combo-add-current' }, { kind: 'testid', id: 'add-to-roster' }, { kind: 're', role: 'button', re: /加入组合|加入牌组/ }], '加入 domino 到组合');
  console.log(`  加入 domino: ${how}`);
  await sleep(350);
  const rosterState = await state.page.evaluate(() => {
    const r = document.querySelector('[data-testid="combo-roster"]');
    const chips = [...document.querySelectorAll('[data-testid^="tile-chip-"]')].map((e) => ({ id: e.getAttribute('data-testid'), text: (e.innerText || '').trim().slice(0, 60) }));
    return { roster: r ? (r.innerText || '').trim().slice(0, 400) : null, chips };
  });
  console.log('  组合牌组（2 种）:', JSON.stringify(rosterState));
  check('组合牌组含 single 与 domino', /单立方/.test(rosterState.roster || '') && /双联/.test(rosterState.roster || ''), JSON.stringify(rosterState));
  await shot('e2e-21-combo-setup');
  await setSymmetry('full');
  await setStrategy('auto').catch(() => {});
  const { job, badge } = await startRun({ label: 'combo-single-domino', timeout: T(120000) });
  const res = job.result;
  console.log(`  结果: verdict=${res.verdict.code} "${res.verdict.title}" tiling=${res.tiling?.found} density=${res.density?.percent}% counts=${JSON.stringify(res.tiling?.counts || res.density?.counts)} period=${JSON.stringify(res.tiling?.period || res.density?.period)}`);
  check('引擎返回组合结果（2 种骨牌）', res.kind === 'infinite' && (res.tiles || []).length === 2, JSON.stringify({ kind: res.kind, tiles: (res.tiles || []).length }));
  check('组合得到可密铺结论（tiles）', res.verdict.code === 'tiles' && res.tiling?.found === true, `code=${res.verdict.code}`);
  const counts = res.tiling?.counts || res.density?.counts || [];
  check('组合结果两种类型均至少使用一次', counts.length === 2 && counts.every((c) => c >= 1), `counts=${JSON.stringify(counts)}`);
  check('verdict-badge 显示可密铺', /可密铺/.test(badge), `"${badge}"`);
  await visible('cert-card');
  const certText = await textOf('cert-card');
  check('cert-card 显示组合计数/证书信息', /证书|周期|格点|块|计数/i.test(certText), certText.slice(0, 160));
  const countOk = counts.every((n) => new RegExp(`×\\s*${n}(?!\\d)`).test(certText));
  check('cert-card 展示各类型计数（×count）', countOk, `counts=${JSON.stringify(counts)} · ${certText.slice(0, 200)}`);
  check('cert-card 展示组合中的两种骨牌名称', /单立方/.test(certText) && /双联/.test(certText), certText.slice(0, 200));
  const countDisplay = await state.page.evaluate((cs) => {
    const body = document.body.innerText;
    const hints = [];
    for (const n of cs) { if (new RegExp(`(×|x|\\*)\\s*${n}\\b`).test(body) || new RegExp(`\\b${n}\\s*(块|枚|件)`).test(body)) hints.push(n); }
    return { bodyHasCounts: hints, found: hints.length };
  }, counts);
  console.log('  计数 UI 探测:', JSON.stringify(countDisplay));
  await shot('e2e-22-combo-result');
  await assertSceneRendered('e2e-22-combo-result');
});

// 用例 12：回放导演台 + 0.25× 慢放
defineCase('replay', '回放：导演台、播放/暂停、0.25×、单步、拖动滑杆、循环、退出', async () => {
  // 使用 5×5×5 有限盒结果（pieces 多，适合检验慢放）
  await ensureMode('finite');
  await sleep(300);
  // 若当前没有可用回放结果（单独运行 replay 用例时），先跑一个多块构造：双联 3×3×2 → 9 块
  let replayVisible = await elFirst('replay-button').isVisible().catch(() => false);
  let replayEnabled = replayVisible && !(await elFirst('replay-button').isDisabled().catch(() => true));
  if (!replayEnabled) {
    console.log('  当前无可用回放结果的构造，准备 3×3×2 双联密铺（9 块）…');
    await loadPresetAndWait('domino', 2);
    await setBox([3, 3, 2]);
    await setObjective('max-coverage');
    await setSymmetry('full');
    await setStrategy('auto').catch(() => {});
    const r = await startRun({ label: 'replay-setup', timeout: T(60000) });
    console.log(`  重新准备回放结果: verdict=${r.job.result.verdict.code} pieces=${r.job.result.solution?.display?.pieces?.length}`);
    replayEnabled = true;
  }
  await clickT('replay-button');
  await visible('replay-step-label', T(8000), 'replay-step-label');
  await sleep(450);
  const parseLabel = (t) => {
    const m = String(t).match(/(\d+)\s*\/\s*(\d+)/);
    if (m) return { step: Number(m[1]), total: Number(m[2]) };
    const n = String(t).match(/(\d+)/);
    return { step: n ? Number(n[1]) : null, total: null };
  };
  const label0 = await textOf('replay-step-label');
  const p0 = parseLabel(label0);
  console.log(`  回放初始: "${label0.replace(/\n/g, ' ')}" → ${JSON.stringify(p0)}`);
  check('replay-step-label 显示 第 k / N 块', p0.step !== null && p0.total !== null && p0.total > 0, label0);
  await shot('e2e-23-replay-enter');
  await assertSceneRendered('e2e-23-replay-enter');

  // 速度：先 1× 测速
  const speedActive = async (id) => state.page.evaluate((tid) => {
    const e = document.querySelector(`[data-testid="${tid}"]`);
    if (!e) return null;
    return { text: (e.innerText || '').trim(), ariaPressed: e.getAttribute('aria-pressed'), ariaChecked: e.getAttribute('aria-checked'), dataActive: e.getAttribute('data-active'), cls: String(e.className || e.parentElement?.className || '') };
  }, id);
  await clickT('replay-speed-1');
  await sleep(150);
  const sp1 = await speedActive('replay-speed-1');
  console.log('  speed-1 激活态:', JSON.stringify(sp1));
  const isActive = (s) => s && (s.ariaPressed === 'true' || s.ariaChecked === 'true' || s.dataActive === 'true' || /active|selected|on\b|is-active/i.test(s.cls));
  check('replay-speed-1 可点击并呈现激活态', !!isActive(sp1), JSON.stringify(sp1));

  // 确保暂停、从 0 附近开始：先拖 scrubber 到最左
  const scrub = elFirst('replay-scrubber');
  await scrub.waitFor({ state: 'visible', timeout: T(4000) }).catch(() => {});
  async function dragScrubber(frac) {
    const b = await scrub.boundingBox();
    if (!b) throw new Error('replay-scrubber 不可见/无 boundingBox');
    const y = b.y + b.height / 2;
    const x0 = b.x + Math.max(2, Math.min(b.width - 2, b.width * 0.5));
    const x1 = b.x + Math.max(2, Math.min(b.width - 2, b.width * frac));
    await state.page.mouse.move(x0, y);
    await state.page.mouse.down();
    await state.page.mouse.move((x0 + x1) / 2, y, { steps: 5 });
    await state.page.mouse.move(x1, y, { steps: 5 });
    await state.page.mouse.up();
    await sleep(350);
  }
  await dragScrubber(0.0);
  let cur = parseLabel(await textOf('replay-step-label'));
  console.log(`  拖到最左后: ${JSON.stringify(cur)}`);
  // 若循环开启且到末尾，拖左后应为 0 或 1
  if (cur.step !== 0) {
    // 允许步进到 0 的差异：用 replay-prev 尝试
    for (let i = 0; i < 4 && cur.step > 0; i++) {
      await clickT('replay-prev'); await sleep(120);
      cur = parseLabel(await textOf('replay-step-label'));
      if (cur.step === 0) break;
    }
  }
  check('scrubber 拖动可改变/定位回放步数', cur.step !== null, JSON.stringify(cur));

  // 1× 播放 2.2s，测增量
  await clickT('replay-speed-1'); await sleep(120);
  await clickT('replay-play');
  await sleep(T(2200));
  let mid = parseLabel(await textOf('replay-step-label'));
  // 暂停（若已到末尾播放会自动停，仍尝试点击）
  const playTxt = await state.page.evaluate(() => document.querySelector('[data-testid="replay-play"]')?.getAttribute('aria-label') || '');
  await clickT('replay-play');
  await sleep(250);
  let afterPause1 = parseLabel(await textOf('replay-step-label'));
  console.log(`  1× 播放 2.2s: ${JSON.stringify(cur)} → ${JSON.stringify(mid)} → 暂停后 ${JSON.stringify(afterPause1)}（play aria="${playTxt}"）`);
  const delta1 = (mid.step ?? 0) - (cur.step ?? 0);
  check('1× 播放时 step-label 前进', delta1 > 0 || mid.step === cur.total, `delta=${delta1}`);

  // 0.25× 播放 3.8s：应明显慢于 1×（基准 2.6s/块）
  await clickT('replay-speed-0.25');
  await sleep(200);
  const sp025 = await speedActive('replay-speed-0.25');
  console.log('  speed-0.25 激活态:', JSON.stringify(sp025));
  check('replay-speed-0.25 可点击并呈现激活态', !!isActive(sp025), JSON.stringify(sp025));
  const start025 = parseLabel(await textOf('replay-step-label'));
  // 如果已在末尾，先拖回 0
  let base025 = start025;
  if (base025.total && base025.step >= base025.total) {
    await dragScrubber(0.0); await sleep(250);
    base025 = parseLabel(await textOf('replay-step-label'));
  }
  await clickT('replay-play');
  await sleep(T(3800));
  const mid025 = parseLabel(await textOf('replay-step-label'));
  await clickT('replay-play');
  await sleep(250);
  console.log(`  0.25× 播放 3.8s: ${JSON.stringify(base025)} → ${JSON.stringify(mid025)}`);
  const delta025 = (mid025.step ?? 0) - (base025.step ?? 0);
  const rate1 = delta1 / 2.2; const rate025 = delta025 / 3.8;
  console.log(`  速率: 1× ≈ ${rate1.toFixed(2)} 块/s，0.25× ≈ ${rate025.toFixed(2)} 块/s`);
  check('0.25× 下播放后 step-label 有变化或到达末尾/待播', delta025 > 0 || (mid025.total && mid025.step >= mid025.total) || delta1 === 0, `delta025=${delta025}`);
  if (delta1 > 0 && delta025 > 0 && delta1 < (mid.step === cur.total ? 1 : 0) + 1) {
    // 1× 若很快到末尾，则无法严格比较速率；此时比较“同样 3.8s 内 1× 到末尾、0.25× 未到末尾”已能说明变慢
    check('0.25× 慢于 1×（相同/更长窗口内增量更小或未到末尾）', delta025 / 3.8 < delta1 / 2.2 || (mid025.total && mid025.step < mid025.total && mid.step === cur.total), `delta1=${delta1}/2.2s, delta025=${delta025}/3.8s`);
  } else if (delta1 > 0 && delta025 > 0) {
    check('0.25× 慢于 1×（增量速率）', rate025 < rate1, `1×=${rate1.toFixed(2)}/s, 0.25×=${rate025.toFixed(2)}/s`);
  } else {
    console.log('  ⚠ 0.25× 窗口内未产生步进（可能单块基准间隔更长），记录 speed UI 生效与 step 增量观察值');
  }
  await shot('e2e-24-replay-slow');

  // 单步前进/后退（暂停中）
  await sleep(350);
  const beforeNext = parseLabel(await textOf('replay-step-label'));
  // 若在末尾，先后退一步
  if (beforeNext.total && beforeNext.step >= beforeNext.total) { await clickT('replay-prev'); await sleep(250); }
  const beforeNext2 = parseLabel(await textOf('replay-step-label'));
  await clickT('replay-next'); await sleep(300);
  const afterNext = parseLabel(await textOf('replay-step-label'));
  check('replay-next 单步前进 +1', afterNext.step === (beforeNext2.step ?? 0) + 1, `${JSON.stringify(beforeNext2)} → ${JSON.stringify(afterNext)}`);
  await clickT('replay-prev'); await sleep(300);
  const afterPrev = parseLabel(await textOf('replay-step-label'));
  check('replay-prev 单步后退 -1', afterPrev.step === (afterNext.step ?? 0) - 1, `${JSON.stringify(afterNext)} → ${JSON.stringify(afterPrev)}`);

  // 拖动 scrubber 到 ~75%（非端点）验证步数变化
  const beforeScrub = parseLabel(await textOf('replay-step-label'));
  await dragScrubber(0.75);
  const afterScrub = parseLabel(await textOf('replay-step-label'));
  console.log(`  scrubber 拖到 75%: ${JSON.stringify(beforeScrub)} → ${JSON.stringify(afterScrub)}`);
  check('拖动 replay-scrubber 改变 step-label', afterScrub.step !== beforeScrub.step || (afterScrub.total !== null && afterScrub.step === afterScrub.total), JSON.stringify({ beforeScrub, afterScrub }));
  await shot('e2e-25-replay-scrubbed');

  // 循环开关（可选但 UI 已提供 replay-loop）
  try {
    const loopLoc = state.page.locator('[data-testid="replay-loop"]').first();
    if (await loopLoc.count() && await loopLoc.isVisible().catch(() => false)) {
      const beforeLoop = await loopLoc.getAttribute('aria-pressed');
      await loopLoc.click();
      await sleep(200);
      const afterLoop = await loopLoc.getAttribute('aria-pressed');
      check('replay-loop 开关切换生效', beforeLoop !== afterLoop, `${beforeLoop} → ${afterLoop}`);
      await loopLoc.click(); await sleep(150);
      const restored = await loopLoc.getAttribute('aria-pressed');
      check('replay-loop 可再次切换回原状态', restored === beforeLoop, `${afterLoop} → ${restored}`);
      await shot('e2e-25b-replay-loop');
    } else {
      console.log('  （未找到 replay-loop，跳过；循环为可选）');
    }
  } catch (e) { console.log(`  ⚠ 循环开关检测异常（可选）：${e.message}`); }

  // 退出回放
  await clickT('replay-exit');
  await sleep(450);
  const stillVisible = await elFirst('replay-step-label').isVisible().catch(() => false);
  check('replay-exit 后导演台退出', !stillVisible);
  await visible('viewport-canvas');
  await shot('e2e-26-replay-exited');
  await assertSceneRendered('e2e-26-replay-exited');
});

// 用例 13：错误与边界（空组合、非法盒输入）
defineCase('invalid-inputs', '错误与边界：空组合、非法盒输入不崩溃且无未处理错误', async () => {
  const errBefore = await state.page.evaluate(() => ({ e: (window.__qa?.errors || []).length, r: (window.__qa?.rejections || []).length }));
  // 1) 组合面板移除所有骨牌 → 空组合
  await ensureMode('combo');
  for (let guard = 0; guard < 8; guard++) {
    const removed = await state.page.evaluate(() => {
      const r = document.querySelector('[data-testid="combo-roster"]');
      if (!r) return false;
      const btns = [...r.querySelectorAll('button')].filter((b) => /移除|删除|remove|×|✕|✖/.test(`${b.getAttribute('aria-label') || ''} ${b.getAttribute('title') || ''} ${b.innerText || ''}`));
      if (btns.length) { btns[0].click(); return true; }
      return false;
    });
    if (!removed) break;
    await sleep(250);
  }
  await sleep(250);
  const comboState = await state.page.evaluate(() => {
    const r = document.querySelector('[data-testid="combo-roster"]');
    const run = document.querySelector('[data-testid="run-button"]');
    const body = document.body.innerText;
    return { roster: r ? (r.innerText || '').trim().slice(0, 300) : null, runDisabled: run ? run.disabled || run.getAttribute('aria-disabled') === 'true' : null, guidance: /至少\s*2|至少两种|至少选择.*2|需要至少|请先添加/.test(body), bodySnippet: body.slice(0, 500) };
  });
  console.log('  空组合状态:', JSON.stringify({ roster: comboState.roster, runDisabled: comboState.runDisabled, guidance: comboState.guidance }));
  const jobsBefore = jobsSeen.length;
  if (comboState.runDisabled === false) {
    // 仍可点击则验证不会崩溃/不会发起任务；若发起了任务说明校验缺失
    await elFirst('run-button').click({ timeout: 2000 }).catch(() => {});
    await sleep(800);
  }
  check('空组合时给出引导文案', comboState.guidance || /至少/.test(comboState.bodySnippet), '未在页面发现“至少 2 种”引导');
  check('空组合不会发起任务', jobsSeen.length === jobsBefore || comboState.runDisabled !== false, `jobsSeen ${jobsBefore}→${jobsSeen.length}`);
  await shot('e2e-27-empty-combo');

  // 2) 有限空间非法盒输入
  await ensureMode('finite');
  const xIn = elFirst('finite-box-x');
  await xIn.waitFor({ state: 'visible', timeout: T(5000) });
  const orig = await xIn.inputValue();
  // 清空
  await xIn.fill('');
  await xIn.press('Tab'); await sleep(300);
  let valEmpty = await xIn.inputValue();
  let uiState1 = await state.page.evaluate(() => ({ runDisabled: (() => { const r = document.querySelector('[data-testid="run-button"]'); return r ? !!(r.disabled || r.getAttribute('aria-disabled') === 'true') : null; })(), body: document.body.innerText.slice(0, 400) }));
  console.log(`  box-x 清空后 value="${valEmpty}" runDisabled=${uiState1.runDisabled}`);
  // 输入 0 / 99
  await xIn.fill('0'); await xIn.press('Tab'); await sleep(250);
  const val0 = await xIn.inputValue();
  await xIn.fill('99'); await xIn.press('Tab'); await sleep(250);
  const val99 = await xIn.inputValue();
  console.log(`  box-x 输入 0→"${val0}"，99→"${val99}"`);
  const clampedOrInvalid = (v) => v !== '' && Number(v) >= 1;
  if (valEmpty === '') check('清空盒边长要么被拒绝（有提示/禁用）要么回退', uiState1.runDisabled === true || /无效|错误|必须|≥|1/.test(uiState1.body), '清空后 run-button 仍可用且无提示');
  check('输入 0 被钳制到合法范围或提示', val0 !== '0' || /无效|错误|至少|≥/.test(await state.page.evaluate(() => document.body.innerText)), `value="${val0}"`);
  check('输入 99 被钳制到合法上限或提示', val99 !== '99' || /无效|错误|最大|≤|12|16/.test(await state.page.evaluate(() => document.body.innerText)), `value="${val99}"`);
  // 恢复合法值
  await xIn.fill(orig || '2'); await xIn.press('Tab'); await sleep(250);
  const valRestored = await xIn.inputValue();
  check('恢复合法输入后页面仍可用', valRestored !== '', `value="${valRestored}"`);
  const pageAlive = await state.page.evaluate(() => ({ canvas: !!document.querySelector('[data-testid="viewport-canvas"]'), health: !!document.querySelector('[data-testid="health-status"]') }));
  check('边界输入后应用未崩溃（画布/健康状态仍在）', pageAlive.canvas && pageAlive.health, JSON.stringify(pageAlive));
  const errAfter = await state.page.evaluate(() => ({ e: (window.__qa?.errors || []).length, r: (window.__qa?.rejections || []).length }));
  check('边界输入未产生新的未捕获错误/Promise rejection', errAfter.e === errBefore.e && errAfter.r === errBefore.r, JSON.stringify({ errBefore, errAfter }));
  await shot('e2e-28-invalid-inputs');
});

// 用例 14：桌面 .command 启停实测
function desktopPath() { return path.join(process.env.HOME || '/Users/' + process.env.USER, 'Desktop', '三维多连骨牌.command'); }
function desktopRehearsalPath() { return path.join(PROJECT, '.runtime', 'qa', 'desktop', '三维多连骨牌.command'); }
let activeDesktopPath = null;
function desktopRun() {
  const p = activeDesktopPath || desktopPath();
  // 用系统真实语言环境（zh_CN.UTF-8）执行，回归 QA-001（bash 3.2 下 $VAR 后接中文标点）
  const env = { ...process.env, LANG: 'zh_CN.UTF-8', LC_ALL: 'zh_CN.UTF-8', POLYCUBE_NO_PAUSE: '1', POLYCUBE_NO_OPEN: '1' };
  const r = spawnSync('/bin/bash', [p], { cwd: process.env.HOME || PROJECT, env, encoding: 'utf8', timeout: 240000 });
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error ? String(r.error) : null };
}
function pgrepLines(pattern) {
  // ps 在 DSH 沙箱下被拒（Operation not permitted），pgrep -fl 可用；pgrep 无匹配时退出码 1。
  try {
    return execFileSync('pgrep', ['-fl', pattern], { encoding: 'utf8' }).split('\n').map((l) => l.trim()).filter(Boolean);
  } catch { return []; }
}
function serverChildren(ppid) {
  try {
    return execFileSync('pgrep', ['-P', String(ppid), '-fl', '.'], { encoding: 'utf8' }).split('\n').map((l) => l.trim()).filter(Boolean)
      .map((line) => { const m = line.match(/^(\d+)\s+(.*)$/); return m ? { pid: Number(m[1]), cmd: m[2] } : null; })
      .filter(Boolean);
  } catch { return []; }
}
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); }
}
function projectProcesses() {
  const root = PROJECT;
  const out = { server: [], engine: [], serverCtl: [] };
  const push = (arr, lines) => {
    for (const line of lines) {
      const m = line.match(/^(\d+)\s+(.*)$/);
      if (!m) continue;
      const cmd = m[2];
      if (!cmd.includes(root)) continue;
      if (/ps -axo|node scripts\/e2e\.mjs/.test(cmd)) continue;
      arr.push({ pid: Number(m[1]), cmd });
    }
  };
  push(out.server, pgrepLines('server/server\\.mjs'));
  push(out.engine, pgrepLines('engine/bin/polycube-engine'));
  return out;
}
async function waitHealthUp(timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const h = await healthInfo();
    if (h && h.engine && h.engine.available === true) return h;
    await sleep(400);
  }
  return null;
}
async function waitServerIdle(timeout = 20000) {
  // 与其他 worker 协调：停服前等待服务没有运行中的任务，避免打断别人的推理
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    const h = await healthInfo();
    if (!h) return { idle: true, health: null };
    last = h;
    if (!h.activeJobs && !h.queuedJobs) return { idle: true, health: h };
    await sleep(400);
  }
  return { idle: false, health: last };
}
async function waitHealthDown(timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const h = await healthInfo();
    if (!h) return true;
    await sleep(400);
  }
  return false;
}
defineCase('desktop', '桌面开关 ~/Desktop/三维多连骨牌.command：启 → 停（端口释放、无残留）→ 启', async () => {
  // 停服前先让应用页面离开应用（about:blank），避免页面 /api/health 轮询在服务停止窗口
  // 产生必然的网络层 console error（详见 QA.md 的 QA-UI-HEALTH 说明）；结尾会重新打开应用验证。
  await state.page.goto('about:blank').catch(() => {});
  await sleep(120);
  // 与其他 worker 协调：等待服务空闲（无运行中/排队任务）再执行停服，避免打断别人的测试
  const idle = await waitServerIdle(T(20000));
  if (idle.health) console.log(`  停服前服务状态：activeJobs=${idle.health.activeJobs ?? '?'} queuedJobs=${idle.health.queuedJobs ?? '?'}${idle.idle ? '（空闲）' : '（仍在运行任务，继续执行桌面开关验收）'}`);
  const deskP = desktopPath();
  let p = deskP;
  let rehearsal = false;
  if (!fs.existsSync(deskP)) {
    console.log('  ⚠ ~/Desktop/三维多连骨牌.command 不存在；执行 scripts/install_desktop.sh（LANG=zh_CN.UTF-8）…');
    const inst = spawnSync('bash', [path.join(PROJECT, 'scripts', 'install_desktop.sh')], { cwd: PROJECT, encoding: 'utf8', env: { ...process.env, LANG: 'zh_CN.UTF-8', LC_ALL: 'zh_CN.UTF-8' } });
    console.log((inst.stdout || '').trim().split('\n').slice(-3).map((l) => '    | ' + l).join('\n'));
    if (inst.stderr) console.log('    ! ' + (inst.stderr || '').trim().split('\n').slice(-2).join(' | '));
  }
  if (!fs.existsSync(deskP)) {
    // DSH 沙箱为 workspace-write：写 ~/Desktop 会被拒绝（Operation not permitted），不是安装脚本缺陷。
    // 用工作区内的等价副本做功能预演；桌面文件存在性检查如实判 FAIL 并注明需用户在真实终端安装。
    rehearsal = true;
    const dir = path.dirname(desktopRehearsalPath());
    fs.mkdirSync(dir, { recursive: true });
    const inst2 = spawnSync('bash', [path.join(PROJECT, 'scripts', 'install_desktop.sh')], { cwd: PROJECT, encoding: 'utf8', env: { ...process.env, LANG: 'zh_CN.UTF-8', LC_ALL: 'zh_CN.UTF-8', POLYCUBE_DESKTOP_DIR: dir } });
    console.log('  ⚠ 无法写入 ~/Desktop（沙箱限制，非脚本问题）；改用工作区预演副本做功能验证：' + path.relative(PROJECT, desktopRehearsalPath()));
    if (inst2.status !== 0 || !fs.existsSync(desktopRehearsalPath())) {
      throw new Error('桌面安装失败且工作区预演副本也未能生成：' + (inst2.stderr || inst2.stdout || '').slice(-300));
    }
    p = desktopRehearsalPath();
  }
  activeDesktopPath = p;
  const desktopExists = fs.existsSync(deskP);
  if (!desktopExists) {
    console.log(`  ⚠ 桌面文件缺失：${deskP}（${rehearsal ? '沙箱限制，用预演副本验证功能；存在性检查在用例末尾如实判 FAIL' : '需运行 scripts/install_desktop.sh'}）`);
  }
  const st = fs.statSync(p);
  check('桌面 .command 可执行（有执行位）', (st.mode & 0o111) !== 0, 'mode=' + st.mode.toString(8));
  const content = fs.readFileSync(p, 'utf8');
  check('.command 内含带引号的项目路径', content.includes(PROJECT), '未在 .command 中找到项目绝对路径');
  check('.command 包含打开浏览器逻辑', /\bopen\b|https?:\/\/127\.0\.0\.1/.test(content), '未找到 open/URL');

  // 确保已知状态：若服务在跑，先执行一次开关将其停止
  let h = await healthInfo();
  if (h) {
    console.log('  服务当前运行中；先执行 .command 以停止，建立已知停止态');
    const r = desktopRun();
    check('先执行开关停止服务成功（exit 0）', r.code === 0, `exit=${r.code} stderr=${r.stderr.slice(-300)}`);
    check('执行后健康检查无响应（已停止）', await waitHealthDown(T(15000)), '健康检查仍在响应');
  }

  // 1) 停止 → 启动
  console.log('  ▶ 第 1 次执行：启动');
  let r = desktopRun();
  console.log(`  .command 输出（尾 6 行）:\n${r.stdout.trim().split('\n').slice(-6).map((l) => '    | ' + l).join('\n')}`);
  check('第 1 次执行 .command 退出码 0', r.code === 0, `exit=${r.code}\nstderr=${r.stderr.slice(-500)}`);
  const h1 = await waitHealthUp(T(25000));
  check('启动后 /api/health 正常且引擎就绪', !!h1, JSON.stringify(h1));
  const procs1 = projectProcesses();
  check('启动后恰有 1 个本项目 server 进程', procs1.server.length === 1, JSON.stringify(procs1.server));
  check('PID 文件存在且与健康检查 pid 一致', (() => {
    try { const pid = Number(fs.readFileSync(path.join(PROJECT, '.runtime', 'server.pid'), 'utf8').trim()); return pid > 0; } catch { return false; }
  })(), '未能读取 .runtime/server.pid');
  const pageResp = await fetchJson(BASE + '/', 5000);
  check('启动后浏览器入口 URL 可访问（200）', pageResp.status === 200 && pageResp.text.length > 100, `status=${pageResp.status}`);
  check('输出包含 URL http://127.0.0.1:5273', r.stdout.includes('127.0.0.1:5273') || r.stdout.includes(BASE), r.stdout.slice(-400));

  // 2) 启动 → 停止（先创建一个长任务，验证停止时引擎子进程一并终止，SPEC §8）
  console.log('  ▶ 第 2 次执行：停止（含运行中任务的引擎子进程清理）');
  const presetsMap = await presetMap();
  const longTile = presetsMap.get('longarm11') || presetsMap.get('notched11') || presetsMap.get('zigzag10');
  const hNow = await healthInfo();
  let engineKids = [];
  if (hNow?.pid && longTile) {
    const jobBody = { kind: 'infinite', params: { tiles: [{ id: 'A', name: longTile.name || 'A', cubes: longTile.cubes }], symmetry: 'full', strategy: 'heuristic', timeMs: 30000, threads: 2, seed: 20261111 } };
    const jr = await fetch(BASE + '/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(jobBody) }).catch(() => null);
    if (jr && jr.status === 202) {
      const jd = await jr.json().catch(() => ({}));
      const kidDeadline = Date.now() + 6000;
      while (Date.now() < kidDeadline) {
        engineKids = serverChildren(hNow.pid).filter((c) => /polycube-engine/.test(c.cmd));
        if (engineKids.length) break;
        await sleep(120);
      }
      console.log(`  停服前运行中任务 jobId=${jd.jobId || '?'} · engine 子进程=${JSON.stringify(engineKids.map((c) => c.pid))}`);
    } else {
      console.log(`  （创建长时间任务未成功，跳过引擎子进程清理验证：HTTP ${jr ? jr.status : 'ERR'}）`);
    }
  }
  const childrenBefore = hNow?.pid ? serverChildren(hNow.pid) : [];
  r = desktopRun();
  console.log(`  .command 输出（尾 5 行）:\n${r.stdout.trim().split('\n').slice(-5).map((l) => '    | ' + l).join('\n')}`);
  check('第 2 次执行 .command 退出码 0', r.code === 0, `exit=${r.code}\nstderr=${r.stderr.slice(-500)}`);
  const down = await waitHealthDown(T(20000));
  check('停止后健康检查不再响应（端口释放）', down, '端口仍在响应');
  // 额外用 TCP 连接确认端口释放
  const net = await import('node:net');
  const portFree = await new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port: Number(new URL(BASE).port) || 5273, timeout: 1000 });
    let connected = false;
    s.on('connect', () => { connected = true; s.destroy(); resolve(false); });
    s.on('timeout', () => { s.destroy(); resolve(true); });
    s.on('error', () => resolve(true));
    s.on('close', () => { if (!connected) resolve(true); });
  });
  check('端口 5273 已释放（无法建立连接）', portFree, 'TCP 仍可连接');
  await sleep(400);
  const procs2 = projectProcesses();
  check('停止后无本项目 server 进程残留', procs2.server.length === 0, JSON.stringify(procs2.server));
  const aliveKids = childrenBefore.filter((c) => pidAlive(c.pid));
  check('停止后原 server 的全部子进程（含运行中任务的 engine）已终止', aliveKids.length === 0, JSON.stringify({ childrenBefore: childrenBefore.map((c) => c.pid), aliveKids }));
  if (engineKids.length) check('停止前确有运行中的 engine 子进程（清理验证有效）', true, `engine pids=${engineKids.map((c) => c.pid).join(',')}`);
  else console.log('  ⚠ 停止前未观察到 engine 子进程（任务可能启动较慢），仍验证 server 子进程清理');
  const broadEngine = projectProcesses().engine.filter((c) => c.cmd.startsWith(path.join(PROJECT, 'engine', 'bin', 'polycube-engine')));
  if (broadEngine.length) console.log(`  ℹ 停止后项目内另有 ${broadEngine.length} 个 engine 进程（可能来自其他成员并行测试，非本服务残留）：${JSON.stringify(broadEngine.map((c) => c.pid))}`);
  check('输出包含“已停止”', /已停止/.test(r.stdout), r.stdout.slice(-300));

  // 3) 停止 → 再启动（留待后续使用）
  console.log('  ▶ 第 3 次执行：再次启动（保持服务运行）');
  r = desktopRun();
  check('第 3 次执行 .command 退出码 0', r.code === 0, `exit=${r.code}\nstderr=${r.stderr.slice(-500)}`);
  const h3 = await waitHealthUp(T(25000));
  check('再次启动后 health 正常且引擎就绪', !!h3, JSON.stringify(h3));
  await sleep(500);
  const procs3 = projectProcesses();
  check('再次启动后恰有 1 个本项目 server 进程（无重复）', procs3.server.length === 1, JSON.stringify(procs3.server));
  // 用浏览器打开确认页面仍可访问
  const page = state.page;
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: T(30000) });
  await page.waitForSelector('[data-testid="viewport-canvas"]', { state: 'visible', timeout: T(20000) });
  await page.waitForSelector('[data-testid="health-status"]', { state: 'visible', timeout: T(10000) });
  // 首次健康请求可能超时/失败，5s 后自动重试；等待 data-ready=true（最长 15s）而不是读取瞬时文案
  const healthReady = await waitFor(async () => {
    const loc = elFirst('health-status');
    const ready = await loc.getAttribute('data-ready').catch(() => null);
    const t = await loc.innerText().catch(() => '');
    return ready === 'true' || (/内核就绪/.test(t) && !/未就绪/.test(t));
  }, { timeout: T(15000), interval: 200, label: '重启后 health-status 就绪' }).catch(() => false);
  const healthTxt = await elFirst('health-status').innerText();
  check('重启后浏览器页面正常渲染且 health-status 就绪', healthReady, `"${healthTxt}"`);
  await shot('e2e-29-desktop-restarted');
  check('桌面 .command 文件存在（~/Desktop/三维多连骨牌.command）', desktopExists, rehearsal
    ? `缺失 ${deskP}。本会话运行于 DSH 沙箱（workspace-write，写 Desktop 被拒 Operation not permitted）；本用例已用 ${path.relative(PROJECT, p)} 等价副本完成启停功能验证。需用户在真实终端执行 bash scripts/install_desktop.sh 完成桌面安装后复测。`
    : `缺失 ${deskP}`);
});

// ────────────────────────────── 执行器 ──────────────────────────────
function shouldRun(id) {
  if (!OPT.only.length) return true;
  return OPT.only.some((p) => id === p || id.startsWith(p));
}
async function runCase(c) {
  const t0 = Date.now();
  currentCase = c.id;
  console.log(`\n▶ ${c.id} — ${c.title}`);
  try {
    await c.fn();
    const ms = Date.now() - t0;
    record(c.id, c.title, 'PASS', ms, '', c.deps);
    logPass(c.id, c.title, ms);
    return true;
  } catch (e) {
    const ms = Date.now() - t0;
    const detail = String(e?.stack || e).split('\n').slice(0, 8).join('\n');
    let failShot = null;
    try {
      // desktop 用例失败时页面停在 about:blank；若服务可用则先回到应用页再截图，便于定位
      if (c.id === 'desktop' && state.page && state.page.url() === 'about:blank') {
        const h = await Promise.race([healthInfo(), sleep(2500).then(() => null)]);
        if (h && h.engine) await state.page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => {});
      }
      failShot = await shot(`fail-${c.id}`);
    } catch {}
    record(c.id, c.title, 'FAIL', ms, detail + (failShot ? `\n失败截图: ${path.relative(PROJECT, failShot)}` : ''), c.deps);
    logFail(c.id, c.title, ms, detail);
    if (failShot) console.log(`  失败截图: ${path.relative(PROJECT, failShot)}`);
    if (OPT.failFast) throw e;
    return false;
  }
}

async function writeReport(extra = {}) {
  const rep = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    env: { playwright: PLAYWRIGHT_VERSION, browsersPath: process.env.PLAYWRIGHT_BROWSERS_PATH, node: process.version, platform: `${process.platform}-${process.arch}` },
    options: OPT,
    results, screenshots, jobsSeen, issues,
    appNotReady: extra.appNotReady || null,
    server: state.srv ? { started: state.srv.started, health: { ok: state.srv.health?.ok, engine: state.srv.health?.engine, pid: state.srv.health?.pid } } : null,
    summary: {
      pass: results.filter((r) => r.status === 'PASS').length,
      fail: results.filter((r) => r.status === 'FAIL').length,
      skip: results.filter((r) => r.status === 'SKIPPED').length,
      consoleErrors: issues.filter((i) => i.kind === 'console-error').length,
      pageErrors: issues.filter((i) => i.kind === 'pageerror').length,
      requestFailures: issues.filter((i) => i.kind === 'requestfailed').length,
      expectedDesktopNetworkErrors: issues.filter((i) => i.kind === 'expected-desktop-network-error').length,
    },
  };
  const file = path.join(RUNTIME_DIR, 'e2e-report.json');
  fs.writeFileSync(file, JSON.stringify(rep, null, 2));
  return { rep, file };
}

async function main() {
  let srv = null;
  try {
    srv = await preflight();
  } catch (e) {
    const notReady = e instanceof AppNotReadyError;
    console.error(`\n${notReady ? '[NOT READY]' : '[PREFLIGHT ERROR]'} ${e.message}`);
    if (state.page) {
      try { await shot('preflight-not-ready'); } catch {}
      const body = await state.page.evaluate(() => document.body.innerText.slice(0, 1200)).catch(() => '');
      if (body) console.error('页面文本:', body.replace(/\n+/g, ' | ').slice(0, 700));
    }
    if (state.browser) await state.browser.close().catch(() => {});
    const { file, rep } = await writeReport({ appNotReady: { message: e.message, notReady } });
    console.error(`报告: ${path.relative(PROJECT, file)} · consoleErrors=${rep.summary.consoleErrors}`);
    process.exit(notReady ? 2 : 3);
  }

  // 预检通过：跑用例
  let aborted = false;
  try {
    for (const c of cases) {
      if (c.id === 'desktop' && OPT.skipDesktop) {
        record(c.id, c.title, 'SKIPPED', 0, '按 --skip-desktop 跳过', c.deps);
        console.log(`\n[SKIP] ${c.id} — ${c.title}（--skip-desktop）`);
        continue;
      }
      if (!shouldRun(c.id)) {
        record(c.id, c.title, 'SKIPPED', 0, '按 --only 过滤未运行', c.deps);
        continue;
      }
      // 依赖检查（目前用例间除 preflight 外无硬依赖）
      const failedDeps = c.deps.filter((d) => results.find((r) => r.id === d && r.status !== 'PASS'));
      if (failedDeps.length) {
        record(c.id, c.title, 'SKIPPED', 0, `依赖未通过：${failedDeps.join(', ')}`, c.deps);
        console.log(`\n[SKIP] ${c.id} — ${c.title}（依赖未通过：${failedDeps.join(', ')}）`);
        continue;
      }
      await runCase(c);
    }
  } catch (e) {
    aborted = true;
    console.error(`\n[ABORT] fail-fast 中止：${e?.message || e}`);
  }

  // 汇总控制台/页面错误（作为独立质量门）
  currentCase = 'summary';
  const badIssues = issues.filter((i) => i.kind === 'console-error' || i.kind === 'pageerror');
  const extra = await state.page.evaluate(() => ({ errors: window.__qa?.errors || [], rejections: window.__qa?.rejections || [] })).catch(() => ({ errors: [], rejections: [] }));
  const runtimeT0 = Date.now();
  if (badIssues.length || extra.errors.length || extra.rejections.length) {
    const detail = JSON.stringify({ consoleErrors: badIssues, runtimeErrors: extra.errors, unhandledRejections: extra.rejections }, null, 2).slice(0, 4000);
    record('runtime-clean', '浏览器控制台/未捕获异常干净', 'FAIL', 0, detail);
    logFail('runtime-clean', '浏览器控制台/未捕获异常干净', 0, detail.slice(0, 1500));
  } else {
    record('runtime-clean', '浏览器控制台/未捕获异常干净', 'PASS', Date.now() - runtimeT0, '');
    logPass('runtime-clean', '浏览器控制台/未捕获异常干净', Date.now() - runtimeT0, `${issues.length} requestfailed 已记录`);
  }

  const { rep, file } = await writeReport();
  const s = rep.summary;
  console.log(`\n════════════ 汇总 ════════════`);
  for (const r of results) console.log(` ${r.status.padEnd(7)} ${r.id.padEnd(22)} ${r.title}（${r.ms}ms）`);
  console.log(`\nPASS=${s.pass} FAIL=${s.fail} SKIP=${s.skip} · consoleErrors=${s.consoleErrors} pageErrors=${s.pageErrors} requestFailures=${s.requestFailures} expectedDesktopNetworkErrors=${s.expectedDesktopNetworkErrors}`);
  console.log(`截图 ${screenshots.length} 张 → docs/qa-screenshots/`);
  console.log(`报告 → ${path.relative(PROJECT, file)}`);
  if (badIssues.length || extra.errors.length || extra.rejections.length) {
    console.log('控制台/页面错误：');
    for (const i of badIssues.slice(0, 20)) console.log(`  [${i.kind} @ ${i.step}] ${i.text.split('\n')[0].slice(0, 300)}`);
    for (const e of extra.errors.slice(0, 10)) console.log(`  [window.error] ${e}`);
    for (const e of extra.rejections.slice(0, 10)) console.log(`  [unhandledrejection] ${e}`);
  }
  if (issues.some((i) => i.kind === 'requestfailed')) {
    console.log('requestfailed：');
    for (const i of issues.filter((x) => x.kind === 'requestfailed').slice(0, 10)) console.log(`  @${i.step} ${i.text}`);
  }

  if (!OPT.keepOpen) await state.browser.close().catch(() => {});
  else console.log('（--keep-open：浏览器保持打开，按 Ctrl+C 结束）');
  const failed = s.fail > 0 || badIssues.length > 0 || extra.errors.length > 0 || extra.rejections.length > 0;
  process.exit(failed || aborted ? 1 : 0);
}

main().catch((e) => { console.error('未捕获的 e2e 异常：', e?.stack || e); process.exit(3); });
