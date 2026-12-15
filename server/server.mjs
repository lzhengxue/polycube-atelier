#!/usr/bin/env node
// 三维多连骨牌研究台 · 本地调度服务
// 纯 Node 24 内置模块，无 npm 依赖；仅绑定 127.0.0.1。
//
// 职责：
//   - 静态托管 web/dist（SPA 回退）、/presets.json（来自 shared/presets.json）
//   - /api/health、/api/canonicalize、/api/jobs*（排队、并发上限 4、FIFO、取消、超时）
//   - 任务执行：spawn engine/bin/polycube-engine run，stdin 写入请求 JSON，逐行解析 stdout NDJSON
//   - 日志：stdout 与 .runtime/server.log（由 server_ctl 重定向时可通过 POLYCUBE_LOG_FILE="" 关闭自写文件）
//
// 环境变量：
//   POLYCUBE_PORT     监听端口（默认 5273）
//   POLYCUBE_ENGINE   引擎可执行文件路径（默认 engine/bin/polycube-engine，自测 mock 用）
//   POLYCUBE_LOG_FILE 日志文件路径；设为空字符串则只写 stdout（由外部重定向）

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import crypto from 'node:crypto';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const WEB_DIST = path.join(ROOT, 'web', 'dist');
const PRESETS_FILE = path.join(ROOT, 'shared', 'presets.json');
const DEFAULT_ENGINE = path.join(ROOT, 'engine', 'bin', 'polycube-engine');
const ENGINE_PATH = (() => {
  const raw = process.env.POLYCUBE_ENGINE;
  return raw && raw.trim() ? path.resolve(raw.trim()) : DEFAULT_ENGINE;
})();
const ENGINE_DISPLAY = ENGINE_PATH === DEFAULT_ENGINE || !ENGINE_PATH.startsWith(ROOT + path.sep)
  ? ENGINE_PATH
  : path.relative(ROOT, ENGINE_PATH);
const RUNTIME_DIR = path.join(ROOT, '.runtime');
const LOG_FILE = (() => {
  const raw = process.env.POLYCUBE_LOG_FILE;
  if (raw === '') return null;
  return path.resolve(raw && raw.trim() ? raw.trim() : path.join(RUNTIME_DIR, 'server.log'));
})();
const HOST = '127.0.0.1';
const PORT = parsePort(process.env.POLYCUBE_PORT, 5273);
const SERVICE_ID = 'polycube-atelier';

const BODY_LIMIT = 2 * 1024 * 1024; // 2MB
const MAX_RUNNING = 4;              // 并发运行上限（FIFO 排队）
const MAX_JOBS = 50;                // 内存中保留的最近任务数
const MAX_TRACE = 300;              // trace 上限：保留前 200 + 后 100
const TRACE_KEEP_HEAD = 200;
const TRACE_KEEP_TAIL = 100;
const CANON_TIMEOUT_MS = 3000;
const HARD_TIMEOUT_GRACE_MS = 8000;
const CANON_CACHE_LIMIT = 500;
const STDERR_TAIL_LIMIT = 8192;
const KILL_GRACE_MS = 2000;

// ────────────────────────────── 日志 ──────────────────────────────

function parsePort(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 65535) return fallback;
  return n;
}

function ensureRuntimeDir() {
  try { fs.mkdirSync(RUNTIME_DIR, { recursive: true }); } catch { /* ignore */ }
  if (!LOG_FILE) return;
  try {
    const st = fs.statSync(LOG_FILE);
    // 自写日志时做一次简单的体积轮转，避免无限增长（server_ctl 重定向模式在 ctl 内处理）
    if (st.size > 8 * 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.1');
  } catch { /* ignore */ }
}

function log(level, message) {
  const line = `[${new Date().toISOString()}] [${level}] ${message}`;
  try {
    if (level === 'error' || level === 'warn') process.stderr.write(line + '\n');
    else process.stdout.write(line + '\n');
  } catch { /* ignore */ }
  if (LOG_FILE) {
    try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch { /* ignore */ }
  }
}

function truncate(text, max) {
  const s = String(text ?? '');
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ────────────────────────────── 引擎探测 ──────────────────────────────

function engineStat() {
  try {
    const st = fs.statSync(ENGINE_PATH);
    return st.isFile() ? st : null;
  } catch { return null; }
}

function engineAvailable() {
  if (!engineStat()) return false;
  try { fs.accessSync(ENGINE_PATH, fs.constants.X_OK); return true; } catch { return false; }
}

function engineMissingMessage() {
  return `求解引擎尚未构建或不可执行（${ENGINE_DISPLAY}）。请先运行 bash scripts/build_engine.sh（或 bash scripts/build_all.sh）后重试。`;
}

let versionCache = { key: '', expiresAt: 0, version: null };
let versionProbeInFlight = false;

function engineVersionKey() {
  const st = engineStat();
  return st ? `${ENGINE_PATH}:${st.mtimeMs}:${st.size}` : '';
}

// 异步探测 `--version`：不阻塞事件循环；失败不影响 available 判定。
function ensureVersionProbe() {
  const key = engineVersionKey();
  if (!key) return;
  if (versionCache.key === key && Date.now() < versionCache.expiresAt) return;
  if (versionProbeInFlight) return;
  versionProbeInFlight = true;
  let out = '';
  let child = null;
  try {
    child = spawnEngine(['--version'], 'ignore');
  } catch {
    versionProbeInFlight = false;
    return;
  }
  let settled = false;
  const finish = (version) => {
    if (settled) return;
    settled = true;
    versionProbeInFlight = false;
    versionCache = {
      key,
      expiresAt: Date.now() + (version ? 30000 : 120000),
      version: version || null,
    };
    untrackChild(child);
  };
  const timer = setTimeout(() => {
    try { signalTree(child, 'SIGKILL'); } catch { /* ignore */ }
    finish(null);
  }, 1200);
  timer.unref?.();
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (d) => { if (out.length < 2048) out += d; });
  child.stderr?.on('data', (d) => { if (!out && d) out += d; });
  child.on('error', () => { clearTimeout(timer); finish(null); });
  child.on('close', (code) => {
    clearTimeout(timer);
    const line = (out.split(/\r?\n/).map((s) => s.trim()).find(Boolean) || '').slice(0, 160);
    finish(code === 0 && line ? line : null);
  });
}

function engineVersion() {
  const key = engineVersionKey();
  if (!key) return null;
  if (versionCache.key === key) {
    if (Date.now() >= versionCache.expiresAt) ensureVersionProbe();
    return versionCache.version;
  }
  ensureVersionProbe();
  return null;
}

// ────────────────────────────── 子进程管理 ──────────────────────────────

const liveChildren = new Set();

// 所有引擎子进程都放入独立进程组（detached），以便按进程树终止（process.kill(-pid)）。
function spawnEngine(args, stdinMode = 'pipe') {
  const child = spawn(ENGINE_PATH, args, {
    cwd: ROOT,
    detached: true,
    stdio: [stdinMode, 'pipe', 'pipe'],
    env: process.env,
  });
  liveChildren.add(child);
  return child;
}

function untrackChild(child) {
  if (child) liveChildren.delete(child);
}

function signalTree(child, signal) {
  if (!child || !child.pid) return;
  try {
    process.kill(-child.pid, signal);
    return;
  } catch (err) {
    if (err && err.code === 'EPERM') return;
  }
  try { child.kill(signal); } catch { /* ignore */ }
}

// ────────────────────────────── HTTP 工具 ──────────────────────────────

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function httpError(status, code, message) {
  return new HttpError(status, code, message);
}

function sendJson(res, status, obj, extraHeaders = {}) {
  if (res.headersSent) { try { res.end(); } catch { /* ignore */ } return; }
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function sendText(res, status, text) {
  if (res.headersSent) { try { res.end(); } catch { /* ignore */ } return; }
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(text);
}

function sendHtml(res, status, html) {
  if (res.headersSent) { try { res.end(); } catch { /* ignore */ } return; }
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(html);
}

// 读取 JSON 请求体（上限 2MB）。超限 → 413。
// 为避免客户端仍在上传时被重置连接：超限后继续排空请求体（最多再多 8MB），排空后返回 413；
// 声明或实际体积超过 limit + 8MB 时立即返回 413 并关闭连接。
const DRAIN_LIMIT = 8 * 1024 * 1024;

function readBody(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit + DRAIN_LIMIT) {
      req.resume();
      const err = httpError(413, 'PAYLOAD_TOO_LARGE', '请求体超过 2MB 上限');
      err.closeConnection = true;
      reject(err);
      return;
    }
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    let done = false;
    const fail = (err) => {
      if (done) return;
      done = true;
      req.removeListener('data', onData);
      req.resume();
      reject(err);
    };
    const onData = (chunk) => {
      if (done) return;
      size += chunk.length;
      if (tooLarge) {
        // 超过上限后仅排空（不缓存）；再超出 8MB 则放弃并关闭连接
        if (size > limit + DRAIN_LIMIT) {
          const err = httpError(413, 'PAYLOAD_TOO_LARGE', '请求体超过 2MB 上限');
          err.closeConnection = true;
          fail(err);
        }
        return;
      }
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    };
    req.on('data', onData);
    req.on('end', () => {
      if (done) return;
      done = true;
      if (tooLarge) {
        reject(httpError(413, 'PAYLOAD_TOO_LARGE', '请求体超过 2MB 上限'));
        return;
      }
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => fail(httpError(400, 'BAD_REQUEST', `读取请求体失败：${err?.message || err}`)));
    req.on('aborted', () => fail(httpError(400, 'BAD_REQUEST', '请求被中止')));
  });
}

function parseJsonObject(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw httpError(400, 'INVALID_INPUT', '请求体不能为空，需为 JSON 对象');
  }
  let data;
  try { data = JSON.parse(raw); } catch {
    throw httpError(400, 'INVALID_INPUT', '请求体不是有效的 JSON');
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw httpError(400, 'INVALID_INPUT', '请求体必须为 JSON 对象');
  }
  return data;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isInt(v) {
  return typeof v === 'number' && Number.isInteger(v) && Number.isSafeInteger(v);
}

function assertLocalHost(hostHeader) {
  if (!hostHeader) return;
  const h = String(hostHeader).trim().toLowerCase();
  let name;
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    name = end >= 0 ? h.slice(0, end + 1) : h;
    if (name === '[::1]') return;
  } else {
    name = h.split(':')[0];
    if (name === '127.0.0.1' || name === 'localhost') return;
  }
  throw httpError(403, 'FORBIDDEN', '仅允许通过本机地址（127.0.0.1 / localhost）访问本服务');
}

// ────────────────────────────── 输入校验（基本形状） ──────────────────────────────

function validateCubesBasic(cubes) {
  if (!Array.isArray(cubes)) return 'cubes 必须为数组';
  if (cubes.length < 1 || cubes.length > 64) return 'cubes 数量必须为 1–64';
  for (let i = 0; i < cubes.length; i++) {
    const c = cubes[i];
    if (!Array.isArray(c) || c.length !== 3 || !isInt(c[0]) || !isInt(c[1]) || !isInt(c[2])) {
      return `cubes[${i}] 必须为整数三元组 [x,y,z]`;
    }
  }
  return null;
}

function validateTilesBasic(tiles) {
  if (!Array.isArray(tiles) || tiles.length < 1 || tiles.length > 4) {
    return 'tiles 必须为 1–4 个骨牌的数组';
  }
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    if (!isPlainObject(t)) return `tiles[${i}] 必须为对象`;
    if (t.id !== undefined && typeof t.id !== 'string') return `tiles[${i}].id 必须为字符串`;
    if (t.name !== undefined && typeof t.name !== 'string') return `tiles[${i}].name 必须为字符串`;
    const err = validateCubesBasic(t.cubes);
    if (err) return `tiles[${i}].${err}`;
  }
  return null;
}

// 仅做基本形状校验；连通性、包围盒等语义约束交由引擎判定（引擎返回结构化 INVALID_INPUT）。
function validateJobRequest(body) {
  if (!isPlainObject(body)) return { error: '请求体必须为 JSON 对象' };
  if (body.clientRequestId !== undefined && typeof body.clientRequestId !== 'string') {
    return { error: 'clientRequestId 必须为字符串' };
  }
  const kind = body.kind;
  if (kind !== 'infinite' && kind !== 'finite') {
    return { error: 'kind 必须为 "infinite" 或 "finite"' };
  }
  const params = body.params;
  if (!isPlainObject(params)) return { error: 'params 必须为 JSON 对象' };

  const tilesErr = validateTilesBasic(params.tiles);
  if (tilesErr) return { error: tilesErr };

  if (params.symmetry !== undefined && !['translations', 'rotations', 'full'].includes(params.symmetry)) {
    return { error: 'symmetry 必须为 translations、rotations 或 full' };
  }
  if (params.strategy !== undefined && !['auto', 'exact', 'heuristic'].includes(params.strategy)) {
    return { error: 'strategy 必须为 auto、exact 或 heuristic' };
  }
  if (params.timeMs !== undefined && (!isInt(params.timeMs) || params.timeMs < 500 || params.timeMs > 120000)) {
    return { error: 'timeMs 必须为 500–120000 的整数' };
  }
  if (params.threads !== undefined && (!isInt(params.threads) || params.threads < 1 || params.threads > 10)) {
    return { error: 'threads 必须为 1–10 的整数' };
  }
  if (params.seed !== undefined && !isInt(params.seed)) {
    return { error: 'seed 必须为整数' };
  }
  if (params.requireAllTypes !== undefined && typeof params.requireAllTypes !== 'boolean') {
    return { error: 'requireAllTypes 必须为布尔值' };
  }

  if (kind === 'infinite') {
    for (const key of ['periodBudget', 'heuristicBudget']) {
      if (params[key] !== undefined && (!isInt(params[key]) || params[key] < 1 || params[key] > 1000000)) {
        return { error: `${key} 必须为正整数` };
      }
    }
    if (params.latticeMaxDet !== undefined && (!isInt(params.latticeMaxDet) || params.latticeMaxDet < 1 || params.latticeMaxDet > 1000000)) {
      return { error: 'latticeMaxDet 必须为正整数' };
    }
    return { error: null };
  }

  // finite
  if (!Array.isArray(params.box) || params.box.length !== 3 || !params.box.every(isInt)) {
    return { error: 'box 必须为 3 个整数 [X,Y,Z]' };
  }
  const [bx, by, bz] = params.box;
  if (bx < 1 || by < 1 || bz < 1 || bx > 16 || by > 16 || bz > 16) {
    return { error: 'box 每边必须为 1–16 的整数' };
  }
  if (bx * by * bz > 2048) return { error: 'box 总格数不能超过 2048' };
  if (params.objective !== undefined && !['tiling', 'max-coverage'].includes(params.objective)) {
    return { error: 'objective 必须为 tiling 或 max-coverage' };
  }
  const count = params.tiles.length;
  if (params.minCounts !== undefined) {
    if (!Array.isArray(params.minCounts) || params.minCounts.length !== count || !params.minCounts.every((v) => isInt(v) && v >= 0)) {
      return { error: `minCounts 必须为长度 ${count} 的非负整数数组` };
    }
  }
  if (params.maxCounts !== undefined) {
    if (!Array.isArray(params.maxCounts) || params.maxCounts.length !== count || !params.maxCounts.every((v) => v === null || (isInt(v) && v >= 0))) {
      return { error: `maxCounts 必须为长度 ${count} 的数组，元素为非负整数或 null` };
    }
  }
  if (Array.isArray(params.minCounts) && Array.isArray(params.maxCounts)) {
    for (let i = 0; i < count; i++) {
      const mx = params.maxCounts[i];
      if (mx !== null && mx !== undefined && params.minCounts[i] > mx) {
        return { error: `minCounts[${i}] 不能大于 maxCounts[${i}]` };
      }
    }
  }
  return { error: null };
}

// ────────────────────────────── 任务状态与队列 ──────────────────────────────

const jobs = new Map();      // id -> job（内部对象）
const jobOrder = [];         // 创建顺序
const jobQueue = [];         // 等待运行的 job（FIFO）
let runningJobs = 0;
let shuttingDown = false;
let listeningPort = PORT;

function newJobId() {
  return `job_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
}

function timeMsFor(params) {
  return isInt(params?.timeMs) ? params.timeMs : 15000;
}

function trimJobHistory() {
  while (jobs.size > MAX_JOBS) {
    const idx = jobOrder.findIndex((id) => {
      const j = jobs.get(id);
      return !j || j._finalized;
    });
    if (idx < 0) break;
    const [oldId] = jobOrder.splice(idx, 1);
    jobs.delete(oldId);
  }
}

function createJob({ kind, params, clientRequestId }) {
  const job = {
    id: newJobId(),
    kind,
    status: 'queued',
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    params,
    clientRequestId,
    phases: [],
    trace: [],
    progress: null,
    result: null,
    error: null,
    timedOut: false,
    cancelled: false,
    // 内部字段（不对外暴露）
    _child: null,
    _rl: null,
    _holdingSlot: false,
    _finalized: false,
    _hardTimer: null,
    _killTimer: null,
    _timeoutMs: timeMsFor(params),
    _stderrTail: '',
    _stderrBytes: 0,
    _stderrLineBuf: '',
    _badLines: 0,
    _unknownEvents: 0,
    _resultEvent: null,
    _errorEvent: null,
    _stdinError: null,
  };
  jobs.set(job.id, job);
  jobOrder.push(job.id);
  trimJobHistory();
  jobQueue.push(job);
  log('info', `任务 ${job.id} 入队（${kind}，timeMs=${job._timeoutMs}${clientRequestId !== undefined ? `，clientRequestId=${truncate(clientRequestId, 80)}` : ''}）`);
  drainQueue();
  return job;
}

function drainQueue() {
  if (shuttingDown) return;
  while (runningJobs < MAX_RUNNING && jobQueue.length > 0) {
    const job = jobQueue.shift();
    if (!job || job.status !== 'queued' || job._finalized) continue;
    startJob(job);
  }
}

function finalizeJob(job, patch) {
  if (job._finalized) return;
  job._finalized = true;
  if (job._hardTimer) { clearTimeout(job._hardTimer); job._hardTimer = null; }
  if (job._rl) { try { job._rl.close(); } catch { /* ignore */ } job._rl = null; }
  job._child = null;
  if (patch.status === 'done') job.result = patch.result ?? null;
  if (patch.error !== undefined) job.error = patch.error;
  if (patch.status === 'cancelled') job.cancelled = true;
  if (patch.status === 'timeout') job.timedOut = true;
  job.status = patch.status;
  job.finishedAt = Date.now();
  if (job._holdingSlot) {
    job._holdingSlot = false;
    runningJobs = Math.max(0, runningJobs - 1);
  }
  const elapsed = job.startedAt ? job.finishedAt - job.startedAt : 0;
  const line = `任务 ${job.id} 结束：${job.status}（用时 ${elapsed} ms）${job.error ? ' · ' + truncate(job.error.message, 180) : ''}`;
  log(job.status === 'done' ? 'info' : 'warn', line);
  drainQueue();
}

function summarizeStderr(text, max = 600) {
  const t = String(text || '').trim();
  if (!t) return '';
  return t.length > max ? t.slice(-max) : t;
}

function appendStderr(job, chunk) {
  job._stderrBytes += Buffer.byteLength(chunk);
  job._stderrTail = (job._stderrTail + chunk).slice(-STDERR_TAIL_LIMIT);
  job._stderrLineBuf += chunk;
  let idx;
  while ((idx = job._stderrLineBuf.indexOf('\n')) >= 0) {
    const line = job._stderrLineBuf.slice(0, idx).replace(/\r$/, '');
    job._stderrLineBuf = job._stderrLineBuf.slice(idx + 1);
    if (line.trim()) log('warn', `[engine ${job.id}] ${truncate(line, 500)}`);
  }
  if (job._stderrLineBuf.length > 4000) {
    log('warn', `[engine ${job.id}] ${truncate(job._stderrLineBuf, 500)}`);
    job._stderrLineBuf = '';
  }
}

function normalizeTraceItem(item) {
  const src = isPlainObject(item) ? item : {};
  return {
    t: typeof src.t === 'number' && Number.isFinite(src.t) ? src.t : 0,
    phase: typeof src.phase === 'string' ? src.phase : '',
    level: src.level === 'good' || src.level === 'warn' ? src.level : 'info',
    text: typeof src.text === 'string' ? src.text : String(src.text ?? ''),
  };
}

// trace 超过 300 条时保留前 200 + 后 100。
function capTrace(items) {
  if (items.length <= MAX_TRACE) return items;
  return [...items.slice(0, TRACE_KEEP_HEAD), ...items.slice(items.length - TRACE_KEEP_TAIL)];
}

function appendTrace(job, item) {
  job.trace.push(item);
  if (job.trace.length > MAX_TRACE) {
    job.trace.splice(TRACE_KEEP_HEAD, job.trace.length - MAX_TRACE);
  }
}

function mergePhase(job, ph) {
  if (!isPlainObject(ph)) return;
  const id = typeof ph.id === 'string' ? ph.id : (typeof ph.phase === 'string' ? ph.phase : null);
  if (!id) return;
  let target = job.phases.find((p) => p.id === id);
  if (!target) {
    target = { id, label: '', status: 'running' };
    job.phases.push(target);
  }
  if (typeof ph.label === 'string' && ph.label) target.label = ph.label;
  if (typeof ph.status === 'string' && ph.status) target.status = ph.status;
  if (typeof ph.detail === 'string') target.detail = ph.detail;
  if (typeof ph.summary === 'string') target.summary = ph.summary;
  if (isPlainObject(ph.metrics)) target.metrics = ph.metrics;
  if (typeof ph.elapsedMs === 'number' && Number.isFinite(ph.elapsedMs)) target.elapsedMs = ph.elapsedMs;
}

function handleProgressEvent(job, ev) {
  const stats = isPlainObject(ev.stats) ? ev.stats : {};
  let elapsedMs;
  if (typeof ev.elapsedMs === 'number' && Number.isFinite(ev.elapsedMs)) elapsedMs = ev.elapsedMs;
  else if (typeof stats.elapsedMs === 'number' && Number.isFinite(stats.elapsedMs)) elapsedMs = stats.elapsedMs;
  else elapsedMs = job.startedAt ? Date.now() - job.startedAt : 0;
  job.progress = {
    phase: typeof ev.phase === 'string' ? ev.phase : null,
    message: typeof ev.message === 'string' ? ev.message : '',
    stats,
    current: ev.current ?? null,
    best: ev.best ?? null,
    elapsedMs,
  };
}

function handleResultEvent(job, ev) {
  const result = ev.result;
  if (!isPlainObject(result)) {
    job._errorEvent = { code: 'ENGINE_PROTOCOL', message: '引擎 result 事件缺少 result 对象' };
    return;
  }
  job._resultEvent = result;
  // 合并结果中的完整 phases（按出现顺序，同 id 更新；事件未出现的阶段按结果顺序追加）
  if (Array.isArray(result.phases)) {
    for (const ph of result.phases) {
      if (!isPlainObject(ph) || typeof ph.id !== 'string') continue;
      const existing = job.phases.find((p) => p.id === ph.id);
      if (existing) {
        if (typeof ph.label === 'string' && ph.label) existing.label = ph.label;
        if (typeof ph.status === 'string' && ph.status) existing.status = ph.status;
        if (typeof ph.detail === 'string') existing.detail = ph.detail;
        if (typeof ph.summary === 'string') existing.summary = ph.summary;
        if (isPlainObject(ph.metrics)) existing.metrics = ph.metrics;
        if (typeof ph.elapsedMs === 'number' && Number.isFinite(ph.elapsedMs)) existing.elapsedMs = ph.elapsedMs;
      } else {
        mergePhase(job, ph);
      }
    }
  }
  // 结果中的 trace 是权威完整列表（引擎已按 300 条上限裁剪）；事件流 trace 作为运行中/回退来源
  if (Array.isArray(result.trace)) {
    const normalized = capTrace(result.trace.map(normalizeTraceItem));
    if (normalized.length > 0) job.trace = normalized;
  }
}

// ────────────────────────────── 任务执行 ──────────────────────────────

function startJob(job) {
  if (shuttingDown) return;
  if (!engineAvailable()) {
    finalizeJob(job, {
      status: 'error',
      error: { code: 'ENGINE_UNAVAILABLE', message: engineMissingMessage() },
    });
    return;
  }
  job.status = 'running';
  job.startedAt = Date.now();
  job._holdingSlot = true;
  runningJobs++;
  log('info', `任务 ${job.id} 开始运行（${job.kind}，并发 ${runningJobs}/${MAX_RUNNING}，队列 ${jobQueue.length}）`);

  let child;
  try {
    child = spawnEngine(['run'], 'pipe');
  } catch (err) {
    finalizeJob(job, {
      status: 'error',
      error: { code: 'ENGINE_SPAWN_FAILED', message: `无法启动求解引擎进程：${err?.message || err}` },
    });
    return;
  }
  job._child = child;

  // 硬超时：timeMs + 8000ms
  job._hardTimer = setTimeout(() => onHardTimeout(job), job._timeoutMs + HARD_TIMEOUT_GRACE_MS);
  job._hardTimer.unref?.();

  // stdout 逐行解析（readline 不限制行长，长行不会被截断）
  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  job._rl = rl;
  rl.on('line', (line) => {
    if (job._finalized) return;
    handleJobLine(job, line);
  });
  rl.on('error', (err) => {
    log('warn', `任务 ${job.id} 读取 stdout 出错：${err?.message || err}`);
  });

  // stderr：写入内存尾部并输出日志（不解析）
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    if (job._finalized) return;
    appendStderr(job, chunk);
  });

  // stdin：写入请求 JSON 后关闭
  child.stdin.on('error', (err) => {
    job._stdinError = err?.message || String(err);
    log('warn', `任务 ${job.id} 写入引擎 stdin 失败（引擎可能已提前退出）：${job._stdinError}`);
  });
  try {
    child.stdin.end(JSON.stringify({ kind: job.kind, params: job.params }));
  } catch (err) {
    log('warn', `任务 ${job.id} 写入引擎 stdin 异常：${err?.message || err}`);
  }

  child.on('error', (err) => {
    untrackChild(child);
    if (job._killTimer) { clearTimeout(job._killTimer); job._killTimer = null; }
    if (job._finalized) return;
    finalizeJob(job, {
      status: 'error',
      error: { code: 'ENGINE_SPAWN_FAILED', message: `无法启动/运行求解引擎进程：${err?.message || err}` },
    });
  });

  child.on('close', (code, signal) => {
    untrackChild(child);
    if (job._killTimer) { clearTimeout(job._killTimer); job._killTimer = null; }
    if (job._finalized) return;
    finalizeFromExit(job, code, signal);
  });
}

function handleJobLine(job, line) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let ev;
  try { ev = JSON.parse(trimmed); } catch {
    job._badLines++;
    if (job._badLines <= 3) {
      log('warn', `任务 ${job.id} 收到无法解析的 stdout 行（已忽略，第 ${job._badLines} 行，长度 ${trimmed.length}）`);
    }
    return;
  }
  if (!isPlainObject(ev)) return;
  switch (ev.type) {
    case 'phase':
      mergePhase(job, ev);
      break;
    case 'trace':
      appendTrace(job, normalizeTraceItem(ev));
      break;
    case 'progress':
      handleProgressEvent(job, ev);
      break;
    case 'result':
      handleResultEvent(job, ev);
      break;
    case 'error':
      job._errorEvent = {
        code: typeof ev.code === 'string' && ev.code ? ev.code : 'ENGINE_ERROR',
        message: typeof ev.message === 'string' && ev.message ? ev.message : '求解引擎报告错误',
      };
      log('warn', `任务 ${job.id} 引擎错误事件：${job._errorEvent.code} · ${truncate(job._errorEvent.message, 200)}`);
      break;
    default:
      job._unknownEvents++;
      break;
  }
}

function finalizeFromExit(job, code, signal) {
  if (job._stderrLineBuf.trim()) {
    log('warn', `[engine ${job.id}] ${truncate(job._stderrLineBuf.trim(), 500)}`);
    job._stderrLineBuf = '';
  }
  const stderr = summarizeStderr(job._stderrTail, 800);

  if (job._errorEvent) {
    finalizeJob(job, {
      status: 'error',
      error: {
        code: job._errorEvent.code,
        message: job._errorEvent.message,
        ...(stderr ? { stderrTail: stderr } : {}),
      },
    });
    return;
  }
  if (code !== 0 || signal) {
    const how = signal ? `信号 ${signal}` : `退出码 ${code}`;
    finalizeJob(job, {
      status: 'error',
      error: {
        code: 'ENGINE_FAILED',
        message: `求解引擎异常退出（${how}），未能返回结果。${stderr ? `stderr 摘要：${summarizeStderr(stderr, 500)}` : '引擎未输出诊断信息。'}`,
        ...(stderr ? { stderrTail: stderr } : {}),
      },
    });
    return;
  }
  if (!job._resultEvent) {
    finalizeJob(job, {
      status: 'error',
      error: {
        code: 'NO_RESULT',
        message: `求解引擎已退出但未返回 result 结果。${stderr ? `stderr 摘要：${summarizeStderr(stderr, 500)}` : ''}`,
        ...(stderr ? { stderrTail: stderr } : {}),
      },
    });
    return;
  }
  // 退出阶段可能还有未消费完的 stdout 行：readline 在 close 前已全部派发；保险起见这里不再处理
  finalizeJob(job, { status: 'done', result: job._resultEvent, error: null });
}

function terminateJobChild(job, child) {
  if (!child) return;
  if (job._killTimer) { clearTimeout(job._killTimer); job._killTimer = null; }
  signalTree(child, 'SIGTERM');
  const timer = setTimeout(() => {
    job._killTimer = null;
    if (child.exitCode === null && child.signalCode === null) {
      signalTree(child, 'SIGKILL');
      log('warn', `任务 ${job.id} 的引擎进程未响应 SIGTERM，已发送 SIGKILL`);
    }
  }, KILL_GRACE_MS);
  timer.unref?.();
  job._killTimer = timer;
}

function onHardTimeout(job) {
  job._hardTimer = null;
  if (job._finalized || job.status !== 'running') return;
  const child = job._child;
  finalizeJob(job, {
    status: 'timeout',
    error: {
      code: 'TIMEOUT',
      message: `任务超时：已超过时间预算 ${job._timeoutMs} ms + ${HARD_TIMEOUT_GRACE_MS} ms 硬超时上限，服务已终止引擎进程。可降低规模或提高时间预算后重试。`,
    },
  });
  if (child) terminateJobChild(job, child);
  log('warn', `任务 ${job.id} 硬超时（${job._timeoutMs + HARD_TIMEOUT_GRACE_MS} ms），已终止引擎进程`);
}

function cancelJob(job) {
  if (job._finalized) return job.status;
  if (job.status === 'queued') {
    const idx = jobQueue.indexOf(job);
    if (idx >= 0) jobQueue.splice(idx, 1);
    finalizeJob(job, { status: 'cancelled' });
    return job.status;
  }
  if (job.status === 'running') {
    const child = job._child;
    finalizeJob(job, { status: 'cancelled' });
    if (child) terminateJobChild(job, child);
    return job.status;
  }
  return job.status;
}

function jobElapsedMs(job) {
  if (!job.startedAt) return 0;
  return (job.finishedAt ?? Date.now()) - job.startedAt;
}

function jobView(job) {
  const view = {
    id: job.id,
    kind: job.kind,
    status: job.status,
    createdAt: new Date(job.createdAt).toISOString(),
    startedAt: job.startedAt ? new Date(job.startedAt).toISOString() : null,
    finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
    elapsedMs: jobElapsedMs(job),
    params: job.params,
    phases: job.phases.map((p) => ({ ...p })),
    trace: job.trace.map((t) => ({ ...t })),
    progress: job.progress,
  };
  if (job.clientRequestId !== undefined) view.clientRequestId = job.clientRequestId;
  if (job.status === 'done') view.result = job.result;
  if (job.error) view.error = job.error;
  if (job.timedOut) view.timedOut = true;
  if (job.cancelled) view.cancelled = true;
  return view;
}

function jobSummary(job) {
  const summary = {
    id: job.id,
    kind: job.kind,
    status: job.status,
    createdAt: new Date(job.createdAt).toISOString(),
    startedAt: job.startedAt ? new Date(job.startedAt).toISOString() : null,
    finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
    elapsedMs: jobElapsedMs(job),
    progressPhase: job.progress?.phase ?? null,
    progressMessage: job.progress?.message ?? '',
    traceCount: job.trace.length,
    phaseCount: job.phases.length,
  };
  if (job.clientRequestId !== undefined) summary.clientRequestId = job.clientRequestId;
  if (job.error) summary.error = { code: job.error.code, message: job.error.message };
  return summary;
}

// ────────────────────────────── 引擎 canonicalize（同步等待 + 3s 超时 + 缓存） ──────────────────────────────

const canonCache = new Map();    // key -> { status, body }
const canonInflight = new Map(); // key -> Promise

function canonKey(cubes) {
  const sorted = cubes
    .map((c) => [c[0], c[1], c[2]])
    .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]));
  return JSON.stringify(sorted);
}

function canonCacheSet(key, value) {
  if (canonCache.has(key)) canonCache.delete(key);
  canonCache.set(key, value);
  while (canonCache.size > CANON_CACHE_LIMIT) {
    const first = canonCache.keys().next().value;
    canonCache.delete(first);
  }
}

function runEngineCanonicalize(cubes) {
  return new Promise((resolve) => {
    if (!engineAvailable()) {
      resolve({ status: 503, cacheable: false, body: { valid: false, error: engineMissingMessage(), code: 'ENGINE_UNAVAILABLE' } });
      return;
    }
    let child;
    try {
      child = spawnEngine(['run'], 'pipe');
    } catch (err) {
      resolve({ status: 500, cacheable: false, body: { valid: false, error: `无法启动求解引擎进程：${err?.message || err}`, code: 'ENGINE_ERROR' } });
      return;
    }
    let settled = false;
    let resultEvent = null;
    let errorEvent = null;
    let stderrBuf = '';
    let killTimer = null;

    const finish = (status, body, cacheable) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status, cacheable, body });
    };

    const timer = setTimeout(() => {
      finish(504, { valid: false, error: '规范化请求超时（3 秒），引擎未在时限内返回。', code: 'ENGINE_TIMEOUT' }, false);
      if (child && child.exitCode === null && child.signalCode === null) {
        signalTree(child, 'SIGTERM');
        killTimer = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) signalTree(child, 'SIGKILL');
        }, 1000);
        killTimer.unref?.();
      }
    }, CANON_TIMEOUT_MS);

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on('line', (line) => {
      const t = line.trim();
      if (!t) return;
      let ev;
      try { ev = JSON.parse(t); } catch { return; }
      if (!isPlainObject(ev)) return;
      if (ev.type === 'result') resultEvent = ev.result;
      else if (ev.type === 'error') {
        errorEvent = {
          code: typeof ev.code === 'string' && ev.code ? ev.code : 'INVALID_INPUT',
          message: typeof ev.message === 'string' && ev.message ? ev.message : '输入不合法',
        };
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { stderrBuf = (stderrBuf + d).slice(-4096); });
    child.stdin.on('error', () => { /* 引擎提前退出时忽略 EPIPE */ });
    try {
      child.stdin.end(JSON.stringify({ kind: 'canonicalize', params: { cubes } }));
    } catch { /* ignore */ }

    child.on('error', (err) => {
      untrackChild(child);
      finish(500, { valid: false, error: `无法启动求解引擎进程：${err?.message || err}`, code: 'ENGINE_ERROR' }, false);
    });
    child.on('close', (code, signal) => {
      untrackChild(child);
      if (killTimer) clearTimeout(killTimer);
      if (settled) return;
      if (errorEvent) {
        finish(400, { valid: false, error: errorEvent.message, code: errorEvent.code || 'INVALID_INPUT' }, true);
        return;
      }
      if (code !== 0 || signal) {
        const tail = summarizeStderr(stderrBuf, 500);
        finish(500, {
          valid: false,
          error: `求解引擎异常退出（${signal ? `信号 ${signal}` : `退出码 ${code}`}），无法完成规范化。${tail ? ` stderr 摘要：${tail}` : ''}`,
          code: 'ENGINE_ERROR',
        }, false);
        return;
      }
      if (!isPlainObject(resultEvent)) {
        finish(500, { valid: false, error: '求解引擎未返回规范化结果。', code: 'ENGINE_ERROR' }, false);
        return;
      }
      if (resultEvent.valid === false) {
        finish(400, { valid: false, error: typeof resultEvent.error === 'string' ? resultEvent.error : '输入不合法', code: 'INVALID_INPUT' }, true);
        return;
      }
      if (!isPlainObject(resultEvent.canonical)) {
        finish(500, { valid: false, error: '求解引擎返回的规范化结果缺少 canonical 字段。', code: 'ENGINE_ERROR' }, false);
        return;
      }
      finish(200, { valid: true, canonical: resultEvent.canonical }, true);
    });
  });
}

async function handleCanonicalize(req, res) {
  const raw = await readBody(req);
  let body;
  try {
    body = parseJsonObject(raw);
  } catch (err) {
    const message = err?.message || '请求体不合法';
    sendJson(res, 400, { valid: false, error: message, code: 'INVALID_INPUT' });
    return;
  }
  const cubes = body.cubes;
  const shapeErr = cubes === undefined ? '缺少 cubes 字段' : validateCubesBasic(cubes);
  if (shapeErr) {
    sendJson(res, 400, { valid: false, error: shapeErr, code: 'INVALID_INPUT' });
    return;
  }
  if (!engineAvailable()) {
    sendJson(res, 503, { valid: false, error: engineMissingMessage(), code: 'ENGINE_UNAVAILABLE' });
    return;
  }
  const key = canonKey(cubes);
  const cached = canonCache.get(key);
  if (cached) {
    if (canonCache.has(key)) { canonCache.delete(key); canonCache.set(key, cached); } // LRU 触达
    sendJson(res, cached.status, cached.body);
    return;
  }
  let inflight = canonInflight.get(key);
  if (!inflight) {
    inflight = runEngineCanonicalize(cubes)
      .then((outcome) => {
        if (outcome.cacheable) canonCacheSet(key, { status: outcome.status, body: outcome.body });
        return outcome;
      })
      .finally(() => { canonInflight.delete(key); });
    canonInflight.set(key, inflight);
  }
  const outcome = await inflight;
  sendJson(res, outcome.status, outcome.body);
}

// ────────────────────────────── HTTP API 处理 ──────────────────────────────

function healthPayload() {
  const available = engineAvailable();
  const engine = { available, path: ENGINE_PATH };
  if (available) {
    const v = engineVersion();
    if (v) engine.version = v;
  } else {
    engine.reason = `未找到可执行文件或缺少执行权限：${ENGINE_DISPLAY}`;
  }
  return {
    ok: true,
    service: SERVICE_ID,
    pid: process.pid,
    port: listeningPort,
    engine,
    uptimeSec: Math.round(process.uptime() * 100) / 100,
    activeJobs: runningJobs,
    queuedJobs: jobQueue.length,
    maxConcurrent: MAX_RUNNING,
  };
}

async function handleCreateJob(req, res) {
  const raw = await readBody(req);
  const body = parseJsonObject(raw);
  const { error } = validateJobRequest(body);
  if (error) throw httpError(400, 'INVALID_INPUT', error);
  if (!engineAvailable()) throw httpError(503, 'ENGINE_UNAVAILABLE', engineMissingMessage());
  const job = createJob({
    kind: body.kind,
    params: body.params,
    clientRequestId: typeof body.clientRequestId === 'string' ? body.clientRequestId : undefined,
  });
  sendJson(res, 202, { jobId: job.id });
}

function sendJobNotFound(res) {
  sendJson(res, 404, { error: 'JOB_NOT_FOUND', code: 'JOB_NOT_FOUND', message: '任务不存在或已被清理' });
}

async function handleApi(req, res, method, pathname, url) {
  if (pathname === '/api/health') {
    if (method !== 'GET' && method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      throw httpError(405, 'METHOD_NOT_ALLOWED', '仅支持 GET');
    }
    const payload = healthPayload();
    if (method === 'HEAD') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    sendJson(res, 200, payload);
    return;
  }

  if (pathname === '/api/canonicalize') {
    if (method !== 'POST') {
      res.setHeader('Allow', 'POST');
      throw httpError(405, 'METHOD_NOT_ALLOWED', '仅支持 POST');
    }
    await handleCanonicalize(req, res);
    return;
  }

  if (pathname === '/api/jobs') {
    if (method === 'POST') {
      await handleCreateJob(req, res);
      return;
    }
    if (method === 'GET') {
      let limit = 50;
      const lim = url.searchParams.get('limit');
      if (lim !== null) {
        const n = Number(lim);
        if (Number.isInteger(n) && n >= 1) limit = Math.min(n, 200);
      }
      const all = jobOrder.map((id) => jobs.get(id)).filter(Boolean);
      const list = all.slice(-limit).reverse().map(jobSummary);
      sendJson(res, 200, {
        ok: true,
        jobs: list,
        count: list.length,
        total: all.length,
        running: runningJobs,
        queued: jobQueue.length,
        maxRunning: MAX_RUNNING,
      });
      return;
    }
    res.setHeader('Allow', 'GET, POST');
    throw httpError(405, 'METHOD_NOT_ALLOWED', '仅支持 GET/POST');
  }

  let m = /^\/api\/jobs\/([^/]+)\/cancel$/.exec(pathname);
  if (m) {
    let id;
    try { id = decodeURIComponent(m[1]); } catch { sendJobNotFound(res); return; }
    if (method !== 'POST') {
      res.setHeader('Allow', 'POST');
      throw httpError(405, 'METHOD_NOT_ALLOWED', '仅支持 POST');
    }
    req.resume(); // 丢弃可能的请求体
    const job = jobs.get(id);
    if (!job) { sendJobNotFound(res); return; }
    const status = cancelJob(job);
    log('info', `任务 ${job.id} 取消请求 → 状态 ${status}`);
    sendJson(res, 200, { ok: true, status });
    return;
  }

  m = /^\/api\/jobs\/([^/]+)$/.exec(pathname);
  if (m) {
    let id;
    try { id = decodeURIComponent(m[1]); } catch { sendJobNotFound(res); return; }
    if (method !== 'GET') {
      res.setHeader('Allow', 'GET');
      throw httpError(405, 'METHOD_NOT_ALLOWED', '仅支持 GET');
    }
    const job = jobs.get(id);
    if (!job) { sendJobNotFound(res); return; }
    sendJson(res, 200, jobView(job));
    return;
  }

  throw httpError(404, 'NOT_FOUND', '接口不存在');
}

// ────────────────────────────── 静态资源 ──────────────────────────────

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildHintPage() {
  const projectPath = escapeHtml(ROOT);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="5">
<title>前端产物尚未构建 · 三维多连骨牌研究台</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: radial-gradient(circle at 30% 20%, #121c2c 0%, #070a10 62%); color: #e6edf5; font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif; }
  main { max-width: 680px; padding: 40px 36px; border: 1px solid rgba(120, 220, 210, .25); border-radius: 18px; background: rgba(12, 18, 28, .82); box-shadow: 0 30px 80px rgba(0, 0, 0, .5); }
  .badge { display: inline-block; padding: 4px 12px; border-radius: 999px; font-size: 12px; letter-spacing: .08em; color: #ffcf8a; background: rgba(255, 190, 100, .12); border: 1px solid rgba(255, 190, 100, .35); }
  h1 { margin: 18px 0 10px; font-size: 24px; font-weight: 600; letter-spacing: .02em; }
  p { margin: 10px 0; line-height: 1.75; color: #a9b8c9; font-size: 14px; }
  code, pre { font-family: ui-monospace, "SF Mono", Menlo, monospace; }
  pre { margin: 14px 0; padding: 14px 16px; border-radius: 10px; background: #05080d; border: 1px solid rgba(120, 220, 210, .18); color: #8ff0df; font-size: 13px; overflow-x: auto; }
  .path { color: #7f93a8; font-size: 12px; word-break: break-all; }
</style>
</head>
<body>
<main>
  <span class="badge">前端产物未构建</span>
  <h1>研究台界面尚未构建</h1>
  <p>本地服务本身已正常启动，但静态托管目录 <code>web/dist</code> 中还没有 <code>index.html</code>。请先在项目目录运行构建脚本，然后刷新本页。</p>
  <pre>bash scripts/build_all.sh</pre>
  <p>构建完成后本页会自动刷新（每 5 秒）。也可以手动访问 <a href="/api/health" style="color:#8ff0df">/api/health</a> 检查服务状态。</p>
  <p class="path">项目目录：${projectPath}</p>
</main>
</body>
</html>`;
}

async function sendFile(req, res, filePath, stat, displayPath) {
  const ext = path.extname(filePath).toLowerCase();
  const isAsset = displayPath.startsWith('/assets/') || displayPath.startsWith('/assets');
  const cacheControl = isAsset
    ? 'public, max-age=31536000, immutable'
    : (ext === '.html' ? 'no-store' : 'no-cache');
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Last-Modified': stat.mtime.toUTCString(),
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => { try { res.destroy(); } catch { /* ignore */ } });
  res.on('close', () => { try { stream.destroy(); } catch { /* ignore */ } });
  stream.pipe(res);
}

async function servePresets(req, res, method) {
  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    throw httpError(405, 'METHOD_NOT_ALLOWED', '仅支持 GET/HEAD');
  }
  let data;
  try {
    data = await fsp.readFile(PRESETS_FILE);
  } catch {
    sendJson(res, 404, { error: '未找到预设文件 shared/presets.json', code: 'PRESETS_NOT_FOUND' });
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (method === 'HEAD') res.end();
  else res.end(data);
}

async function serveStatic(req, res, pathname) {
  const indexFile = path.join(WEB_DIST, 'index.html');
  let indexStat = null;
  try {
    const st = await fsp.stat(indexFile);
    if (st.isFile()) indexStat = st;
  } catch { /* 未构建 */ }

  if (!indexStat) {
    sendHtml(res, 503, buildHintPage());
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendText(res, 400, '400 · 路径编码不合法');
    return;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    sendText(res, 403, '403 · 禁止访问');
    return;
  }
  // 拒绝显式路径穿越片段（URL 解析器通常会规范化，但编码形式仍可能残留）
  if (decoded.split('/').some((seg) => seg === '..')) {
    sendText(res, 403, '403 · 禁止访问');
    return;
  }

  const rel = decoded.replace(/^\/+/, '');
  const target = path.resolve(WEB_DIST, rel);
  if (target !== WEB_DIST && !target.startsWith(WEB_DIST + path.sep)) {
    sendText(res, 403, '403 · 禁止访问');
    return;
  }

  let stat = null;
  try { stat = await fsp.stat(target); } catch { /* not found */ }

  if (stat && stat.isDirectory()) {
    const idx = path.join(target, 'index.html');
    try {
      const st2 = await fsp.stat(idx);
      if (st2.isFile()) {
        await sendFile(req, res, idx, st2, '/index.html');
        return;
      }
    } catch { /* fallthrough */ }
  }

  if (stat && stat.isFile()) {
    // 真实路径必须仍在 dist 内（防止符号链接逃逸）
    let real = target;
    let realRoot = WEB_DIST;
    try { real = await fsp.realpath(target); } catch { /* ignore */ }
    try { realRoot = await fsp.realpath(WEB_DIST); } catch { /* ignore */ }
    if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
      sendText(res, 403, '403 · 禁止访问');
      return;
    }
    const displayPath = '/' + rel;
    await sendFile(req, res, real, stat, displayPath);
    return;
  }

  // 不存在：带扩展名或 /assets/ 路径 → 404；其余非 /api 路径 → SPA 回退 index.html
  const ext = path.extname(decoded).toLowerCase();
  const looksLikeAsset = (ext !== '' && ext !== '.html') || rel === 'assets' || rel.startsWith('assets/');
  if (looksLikeAsset) {
    sendText(res, 404, '404 · 未找到资源');
    return;
  }
  await sendFile(req, res, indexFile, indexStat, '/index.html');
}

// ────────────────────────────── 请求分发 ──────────────────────────────

function handleRequestError(res, err, pathname) {
  if (res.headersSent) {
    try { res.end(); } catch { /* ignore */ }
    return;
  }
  const isApi = pathname === '/api' || pathname.startsWith('/api/');
  const status = err instanceof HttpError ? err.status : 500;
  const code = err instanceof HttpError ? err.code : 'INTERNAL_ERROR';
  const isCanon = pathname === '/api/canonicalize';
  const message = err instanceof HttpError
    ? err.message
    : (isCanon ? '服务器内部错误，无法完成规范化。' : '服务器内部错误');
  if (status >= 500) log('error', `请求处理失败 ${pathname}: ${err?.stack || err}`);
  if (!isApi) {
    sendText(res, status, `${status} · ${message}`);
    return;
  }
  const headers = err && err.closeConnection ? { Connection: 'close' } : {};
  if (isCanon) sendJson(res, status, { valid: false, error: message, code }, headers);
  else sendJson(res, status, { error: message, code }, headers);
}

async function handleHttp(req, res) {
  let url;
  try {
    url = new URL(req.url || '/', `http://${HOST}`);
  } catch {
    throw httpError(400, 'BAD_REQUEST', '请求 URL 不合法');
  }
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;

  assertLocalHost(req.headers.host);

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    await handleApi(req, res, method, pathname, url);
    return;
  }
  if (pathname === '/presets.json') {
    await servePresets(req, res, method);
    return;
  }
  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    throw httpError(405, 'METHOD_NOT_ALLOWED', '仅支持 GET/HEAD');
  }
  await serveStatic(req, res, pathname);
}

const server = http.createServer((req, res) => {
  let pathname = '';
  try { pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname; } catch { /* ignore */ }
  handleHttp(req, res).catch((err) => {
    handleRequestError(res, err, pathname);
  });
});

// ────────────────────────────── 优雅关闭 ──────────────────────────────

async function shutdown(signal) {
  if (shuttingDown) {
    process.exit(1);
    return;
  }
  shuttingDown = true;
  log('info', `收到 ${signal}，正在关闭服务（运行中任务 ${runningJobs} 个，子进程 ${liveChildren.size} 个）…`);
  try { server.close(); } catch { /* ignore */ }
  try { server.closeIdleConnections?.(); } catch { /* ignore */ }
  for (const child of [...liveChildren]) {
    signalTree(child, 'SIGTERM');
    const t = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) signalTree(child, 'SIGKILL');
    }, KILL_GRACE_MS);
    t.unref?.();
  }
  const started = Date.now();
  while (liveChildren.size > 0 && Date.now() - started < KILL_GRACE_MS + 700) {
    await sleep(80);
  }
  try { server.closeAllConnections?.(); } catch { /* ignore */ }
  log('info', `服务已停止（剩余引擎子进程 ${liveChildren.size} 个）`);
  process.exit(0);
}

process.on('SIGINT', () => { void shutdown('SIGINT'); });
process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
process.on('SIGHUP', () => { void shutdown('SIGHUP'); });

// 兜底：任何异常退出时，强杀所有仍存活的引擎子进程（独立进程组）
process.on('exit', () => {
  for (const child of liveChildren) {
    try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch { /* ignore */ }
  }
});

process.on('uncaughtException', (err) => {
  log('error', `未捕获异常（服务继续运行）：${err?.stack || err}`);
});
process.on('unhandledRejection', (reason) => {
  log('error', `未处理的 Promise 拒绝（服务继续运行）：${reason?.stack || reason}`);
});

// ────────────────────────────── 启动 ──────────────────────────────

ensureRuntimeDir();

server.keepAliveTimeout = 5000;
server.headersTimeout = 10000;
server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    log('error', `端口 ${PORT} 已被占用，服务无法启动。请先停止占用进程或设置 POLYCUBE_PORT 后重试。`);
    process.exit(1);
  }
  log('error', `服务监听错误：${err?.message || err}`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const addr = server.address();
  if (addr && typeof addr === 'object') listeningPort = addr.port;
  const distReady = (() => {
    try { return fs.statSync(path.join(WEB_DIST, 'index.html')).isFile(); } catch { return false; }
  })();
  log('info', '三维多连骨牌研究台 · 本地调度服务已启动');
  log('info', `地址：http://${HOST}:${listeningPort}/`);
  log('info', `引擎：${ENGINE_PATH}（${engineAvailable() ? '可用' : '不可用 · ' + engineMissingMessage()}）`);
  log('info', `前端产物：web/dist（${distReady ? '就绪' : '未构建，页面将返回 503 构建提示页'}）`);
  log('info', `并发上限 ${MAX_RUNNING} · 任务 FIFO 排队 · JSON 上限 2MB · 日志：${LOG_FILE ? LOG_FILE : 'stdout（外部重定向）'}`);
  ensureVersionProbe();
});
