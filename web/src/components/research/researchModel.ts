/**
 * 研究面板的纯逻辑层（无 React 依赖）：
 *  - 各模式配置类型 / 默认值与选项；
 *  - 请求构建与前端校验（与 SPEC §3 对齐）；
 *  - 展示（DisplayState）标题 / 图例 / 证书标签 / 文本格式化等。
 * 供 researchStore 与各配置/结果组件共用，保证“展示”与“实际请求”一致。
 */
import type {
  Certificate,
  Display,
  DisplayLegendItem,
  DisplayState,
  FiniteParams,
  InfiniteParams,
  InfiniteResult,
  JobKind,
  JobProgress,
  JobRequest,
  Objective,
  Phase,
  ResearchMode,
  ResearchResult,
  RosterEntry,
  Strategy,
  Symmetry,
  TileInput,
  TraceEntry,
  Vec3,
  WorkspaceState,
} from '../../types';
import { rosterToTileInputs } from '../../state/workspace';
import { normalizeCubes, validateCubes } from '../../lib/polycube';
import { typeColor } from '../../lib/colors';

/* ------------------------------------------------------------------ */
/* 选项与默认值                                                        */
/* ------------------------------------------------------------------ */

export const TIME_OPTIONS = [5, 15, 30, 60] as const;
export type TimeSec = (typeof TIME_OPTIONS)[number];
export const PERIOD_BUDGET_OPTIONS = [128, 256, 512, 1024] as const;
export const HEURISTIC_BUDGET_OPTIONS = [256, 512, 1024] as const;
export const MAX_BOX_EDGE = 16;
export const MAX_BOX_CELLS = 2048;
export const BOX_SOFT_HINT_CELLS = 512;
export const MAX_RESEARCH_TILES = 4;

export const SYMMETRY_OPTIONS: { value: Symmetry; label: string; short: string; title: string }[] = [
  { value: 'translations', label: '仅平移', short: '1 朝向', title: '仅平移：1 个朝向（仅恒等变换）' },
  { value: 'rotations', label: '旋转', short: '24 朝向', title: '旋转：24 个保定向旋转朝向' },
  { value: 'full', label: '旋转 + 镜像', short: '48 朝向', title: '旋转 + 镜像：48 个有符号置换朝向' },
];

export const STRATEGY_OPTIONS: Record<'infinite' | 'finite', { value: Strategy; label: string; desc: string }[]> = {
  infinite: [
    { value: 'auto', label: '综合策略', desc: '格点穷举 → 启发式（约 55% 预算）→ 周期盒精确覆盖；已得 100% 密铺即提前结束。' },
    { value: 'exact', label: '穷举优先', desc: '先格点穷举与周期盒精确覆盖（约 70% 预算），剩余预算用启发式补充密度下界。' },
    { value: 'heuristic', label: '启发式快速', desc: '只跑多起点启发式与 LNS；速度快，但不给出任何穷举否定结论。' },
  ],
  finite: [
    { value: 'auto', label: '综合策略', desc: '先启发式得到填充下界，再用精确搜索补齐；穷尽即证明最优。' },
    { value: 'exact', label: '穷举优先', desc: '只跑精确分支定界 / 精确覆盖；穷尽即证明，超时则如实报告预算内最佳。' },
    { value: 'heuristic', label: '启发式快速', desc: '只跑启发式，不声称最优，也不给出不可密铺的否定结论。' },
  ],
};

export const OBJECTIVE_OPTIONS: { value: Objective; label: string; desc: string }[] = [
  { value: 'max-coverage', label: '最大填充', desc: '在数量约束下最大化盒内被覆盖的格数。' },
  { value: 'tiling', label: '完全密铺', desc: '要求覆盖整个盒，且满足数量约束（含“每种至少使用一次”）。' },
];

export const REPLAY_SPEEDS = [0.25, 0.5, 1, 2, 4] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];
export const REPLAY_BASE_INTERVAL_MS = 650;
export const REPLAY_LOOP_HOLD_MS = 900;

export interface InfiniteConfigState {
  symmetry: Symmetry;
  strategy: Strategy;
  timeSec: TimeSec;
  periodBudget: number;
  heuristicBudget: number;
}

export interface FiniteTileSlot {
  uid: string;
  name: string;
  cubes: Vec3[];
  n: number;
  freeId: string;
}

export interface FiniteConfigState {
  symmetry: Symmetry;
  strategy: Strategy;
  timeSec: TimeSec;
  objective: Objective;
  /** 盒边长输入框的原始字符串（失焦时钳制到 1–16）。 */
  boxX: string;
  boxY: string;
  boxZ: string;
  /** 最近一次合法输入（清空/非法失焦时回退）。 */
  boxLastValid: Vec3;
  requireAll: boolean;
  /** 每种骨牌最多数量（原始字符串，空 = 不限，0 = 禁用），与生效参与列表下标对齐。 */
  maxCounts: string[];
  /** 为 true 时参与列表恒为 [当前编辑骨牌]，随编辑同步。 */
  followCurrent: boolean;
  /** followCurrent=false 时的固定参与列表。 */
  tiles: FiniteTileSlot[];
}

export interface ComboConfigState {
  symmetry: Symmetry;
  strategy: Strategy;
  timeSec: TimeSec;
  periodBudget: number;
  heuristicBudget: number;
  requireAll: boolean;
}

export interface ResearchConfigs {
  infinite: InfiniteConfigState;
  finite: FiniteConfigState;
  combo: ComboConfigState;
}

export function defaultResearchConfigs(): ResearchConfigs {
  return {
    infinite: { symmetry: 'full', strategy: 'auto', timeSec: 15, periodBudget: 512, heuristicBudget: 512 },
    finite: {
      symmetry: 'full',
      strategy: 'auto',
      timeSec: 15,
      objective: 'max-coverage',
      boxX: '5',
      boxY: '5',
      boxZ: '5',
      boxLastValid: [5, 5, 5],
      requireAll: false,
      maxCounts: [],
      followCurrent: true,
      tiles: [],
    },
    combo: { symmetry: 'full', strategy: 'auto', timeSec: 15, periodBudget: 512, heuristicBudget: 512, requireAll: true },
  };
}

/* ------------------------------------------------------------------ */
/* 运行记录 / 回放状态                                                  */
/* ------------------------------------------------------------------ */

export interface DensitySample {
  /** 引擎/墙钟耗时（毫秒）。 */
  t: number;
  densityPct: number;
  phase?: string | null;
}

export interface RunNotice {
  type: 'error' | 'cancelled' | 'timeout';
  message: string;
  detail?: string;
  at: number;
}

export interface ModeResult {
  mode: ResearchMode;
  kind: JobKind;
  result: ResearchResult;
  /** 驱动 3D 的完整展示状态；无可用构造时为 null。 */
  displayState: DisplayState | null;
  samples: DensitySample[];
  phases: Phase[];
  trace: TraceEntry[];
  finishedAt: number;
  elapsedMs: number;
  /** 运行时的输入骨牌指纹（用于判断结果是否已过期）。 */
  signature: string;
  tileNames: string[];
}

export interface ReplayState {
  mode: ResearchMode;
  base: DisplayState;
  pieceCount: number;
  typeNames: string[];
  step: number;
  playing: boolean;
  speed: ReplaySpeed;
  loop: boolean;
  ended: boolean;
}

/* ------------------------------------------------------------------ */
/* 标签与格式化                                                        */
/* ------------------------------------------------------------------ */

export const MODE_META: Record<ResearchMode, { label: string; tab: string; title: string; blurb: string }> = {
  infinite: {
    label: '全空间密铺',
    tab: '全空间',
    title: '全空间推理',
    blurb: '对当前骨牌做可密铺性分析与最佳全空间占比（周期构造 / 格点证书）。',
  },
  finite: {
    label: '有限空间堆叠',
    tab: '有限空间',
    title: '盒内搜索',
    blurb: '在 X×Y×Z 盒内寻找完全密铺或最大填充，最多 4 种骨牌。',
  },
  combo: {
    label: '组合密铺',
    tab: '组合',
    title: '组合推理',
    blurb: '用共享牌组（2–4 种）做组合周期密铺与密度研究。',
  },
};

export const PHASE_FALLBACK: Record<JobKind, Record<string, string>> = {
  infinite: {
    prepare: '规范化与准备',
    'lattice-tiling': '格点平移密铺穷举',
    'lattice-packing': '最优格点堆积穷举',
    heuristic: '启发式密铺与密度搜索',
    'periodic-exact': '周期盒精确覆盖',
    finalize: '证书校验与汇总',
  },
  finite: {
    prepare: '规范化与准备',
    heuristic: '启发式填充',
    exact: '精确搜索',
    finalize: '证书校验与汇总',
  },
};

/** LIVE 视图 HUD 使用的短阶段名（避免视口标题/徽标被截断；右侧面板保留完整阶段名）。 */
export const LIVE_PHASE_SHORT: Record<JobKind, Record<string, string>> = {
  infinite: {
    prepare: '准备',
    'lattice-tiling': '格点穷举',
    'lattice-packing': '格点堆积',
    heuristic: '启发式',
    'periodic-exact': '周期覆盖',
    finalize: '汇总',
  },
  finite: {
    prepare: '准备',
    heuristic: '启发式',
    exact: '精确搜索',
    finalize: '汇总',
  },
};

export function livePhaseShortLabel(phaseId: string, kind: JobKind): string {
  return LIVE_PHASE_SHORT[kind][phaseId] ?? PHASE_FALLBACK[kind][phaseId] ?? phaseId;
}

export const PHASE_ORDER: Record<JobKind, string[]> = {
  infinite: ['prepare', 'lattice-tiling', 'lattice-packing', 'heuristic', 'periodic-exact', 'finalize'],
  finite: ['prepare', 'heuristic', 'exact', 'finalize'],
};

export function phaseLabelOf(phaseId: string, kind: JobKind, phases?: { id: string; label?: string }[]): string {
  const hit = phases?.find((p) => p.id === phaseId);
  if (hit?.label) return hit.label;
  return PHASE_FALLBACK[kind][phaseId] ?? phaseId;
}

export function symmetryLabel(value: Symmetry): string {
  return SYMMETRY_OPTIONS.find((s) => s.value === value)?.label ?? value;
}

export function strategyLabel(kind: 'infinite' | 'finite', value: Strategy): string {
  return STRATEGY_OPTIONS[kind].find((s) => s.value === value)?.label ?? value;
}

export function objectiveLabel(value: Objective): string {
  return OBJECTIVE_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

export function certificateKindLabel(kind: Certificate['kind'] | null | undefined): string {
  switch (kind) {
    case 'box-periodic':
      return 'box-periodic · 周期盒证书';
    case 'finite-box':
      return 'finite-box · 有限盒证书';
    case 'lattice-tiling':
      return 'lattice-tiling · 格点平移密铺证书';
    case 'lattice-packing':
      return 'lattice-packing · 格点平移堆积证书';
    default:
      return '暂无证书';
  }
}

/** 视口 HUD 的紧凑结论徽标（右侧面板仍展示 verdict.title 全文；tone 保持 verdict.tone）。 */
export function hudVerdictLabel(result: ResearchResult): string {
  const code = result.verdict.code;
  if (result.kind === 'infinite') {
    switch (code) {
      case 'tiles':
        return '已构造证明';
      case 'lattice_impossible':
        return '尚无密铺';
      case 'no_periodic_tiling_found':
        return '有界穷举无密铺';
      case 'no_tiling_found':
      default:
        return '未发现密铺';
    }
  }
  switch (code) {
    case 'tiling_found':
      return '已构造证明';
    case 'tiling_impossible':
      return '已证不可密铺';
    case 'no_tiling_found':
      return '未发现密铺';
    case 'optimal_packing':
      return '已证明最优';
    case 'best_packing_found':
    default:
      return '预算内最佳';
  }
}

export function infiniteOptimalityLabel(opt: InfiniteResult['density']['optimality']): string {
  switch (opt) {
    case 'proven-tiling':
      return '已构造证明 100%';
    case 'proven-lattice':
      return '格点平移堆积已证最优（非全部堆积的全局证明）';
    case 'best-found':
    default:
      return '最佳周期构造成果，未证全局最优';
  }
}

export function infiniteMethodLabel(result: InfiniteResult): string {
  const t = result.tiling;
  if (t.found && t.method) {
    if (t.method === 'lattice-tiling') return '格点平移密铺证书';
    if (t.method === 'periodic-exact') return '周期盒精确覆盖';
    if (t.method === 'heuristic') return '启发式 100% 构造';
  }
  switch (result.density.method) {
    case 'lattice-packing':
      return '格点平移最优堆积证书';
    case 'lattice-tiling':
      return '格点平移密铺证书';
    case 'heuristic':
      return '启发式周期构造';
    case 'exact':
      return '周期盒精确覆盖';
    default:
      return '无可用密度构造';
  }
}

export function tilingProofStatusLabel(status: string): string {
  switch (status) {
    case 'certified':
      return '已认证';
    case 'none':
      return '未找到密铺';
    case 'not-attempted':
      return '未尝试';
    case 'inconclusive':
      return '未决';
    default:
      return status;
  }
}

/** 占比格式化：整数不带小数，否则保留 1 位（与引擎数值一致又不丢可读性）。 */
export function formatPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (Math.abs(value - 100) < 0.0005) return '100';
  if (Math.abs(value - Math.round(value)) < 0.0005) return String(Math.round(value));
  return value.toFixed(1);
}

export function formatVec(value: readonly number[] | null | undefined): string {
  if (!value || value.length === 0) return '—';
  return value.join('×');
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)}s`;
}

export function formatSeconds(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  return `${(ms / 1000).toFixed(1)}s`;
}

export function formatCount(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.round(value * 100) / 100);
  return null;
}

export function shortId(text: string, head = 14, tail = 6): string {
  if (text.length <= head + tail + 1) return text;
  return `${text.slice(0, head)}…${text.slice(-tail)}`;
}

export function tileLetter(index: number): string {
  return String.fromCharCode(65 + (index % 26));
}

export function tileNameOf(
  tiles: readonly { name?: string; id?: string }[] | undefined,
  index: number,
  fallbackNames?: readonly string[],
): string {
  const name = tiles?.[index]?.name || fallbackNames?.[index] || tiles?.[index]?.id;
  return name || `类型 ${tileLetter(index)}`;
}

export function resultTileNames(result: ResearchResult, fallbackNames?: readonly string[]): string[] {
  const length = Math.max(
    result.tiles.length,
    fallbackNames?.length ?? 0,
    result.kind === 'finite' ? result.solution.counts.length : 0,
  );
  const names: string[] = [];
  for (let i = 0; i < length; i++) names.push(tileNameOf(result.tiles, i, fallbackNames));
  return names;
}

export function phaseMetricsEntries(metrics: Record<string, unknown> | undefined): { key: string; value: string }[] {
  if (!metrics) return [];
  const out: { key: string; value: string }[] = [];
  for (const [key, raw] of Object.entries(metrics)) {
    if (raw === null || raw === undefined) continue;
    let value: string;
    if (typeof raw === 'number') value = Number.isInteger(raw) ? String(raw) : String(Math.round(raw * 1000) / 1000);
    else if (typeof raw === 'string') value = raw;
    else if (typeof raw === 'boolean') value = raw ? '是' : '否';
    else if (Array.isArray(raw)) value = `[${raw.map((v) => String(v)).join(', ')}]`;
    else value = JSON.stringify(raw);
    out.push({ key, value });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 进度 → 密度样本 / 当前显示                                          */
/* ------------------------------------------------------------------ */

export function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function statsNumber(stats: Record<string, unknown> | undefined, key: string): number | null {
  if (!stats) return null;
  const raw = stats[key];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

/** 从 progress 中提取当前最佳密度（%）；stats 缺失时退回到 best/current display 或 covered/period。 */
export function extractDensityPct(progress: JobProgress): number | null {
  const stats = progress.stats ?? {};
  const direct = statsNumber(stats, 'densityPct');
  if (direct !== null) return clampPct(direct);
  const covered = statsNumber(stats, 'bestCovered');
  if (covered !== null) {
    let denom = statsNumber(stats, 'bestPeriodCells');
    if (denom === null) denom = statsNumber(stats, 'boxVolume');
    if (denom === null || denom <= 0) {
      const ref = progress.best ?? progress.current;
      denom = ref && ref.cellCount > 0 ? ref.cellCount : null;
    }
    if (denom !== null && denom > 0) return clampPct((covered / denom) * 100);
  }
  const display = progress.best ?? progress.current;
  if (display && display.cellCount > 0) return clampPct((display.coveredCount / display.cellCount) * 100);
  return null;
}

/** 选择实时 3D 预览的 display：优先 best；精确搜索阶段 current 不差于 best 时展示 current。 */
export function pickProgressDisplay(progress: JobProgress): Display | null {
  const { best, current, phase } = progress;
  const exactPhase = phase === 'exact' || phase === 'periodic-exact';
  if (exactPhase && current) {
    if (!best) return current;
    if (current.cellCount === best.cellCount && current.coveredCount >= best.coveredCount && current.coveredCount > 0) {
      return current;
    }
  }
  return best ?? current ?? null;
}

export function pushDensitySample(
  samples: DensitySample[],
  t: number,
  densityPct: number,
  phase?: string | null,
): DensitySample[] {
  const pct = Math.round(clampPct(densityPct) * 100) / 100;
  const time = Math.max(0, Math.round(t));
  const last = samples[samples.length - 1];
  if (!last) return [{ t: time, densityPct: pct, phase: phase ?? null }];
  const changed = Math.abs(last.densityPct - pct) > 0.004;
  if (changed || time - last.t >= 400) {
    return [...samples, { t: Math.max(time, last.t + 1), densityPct: pct, phase: phase ?? null }];
  }
  return samples;
}

export function pushFinalSample(
  samples: DensitySample[],
  t: number,
  densityPct: number,
  phase = 'finalize',
): DensitySample[] {
  const pct = Math.round(clampPct(densityPct) * 100) / 100;
  const time = Math.max(0, Math.round(t));
  const last = samples[samples.length - 1];
  if (!last) return [{ t: time, densityPct: pct, phase }];
  const changed = Math.abs(last.densityPct - pct) > 0.004;
  if (changed || time - last.t >= 400) {
    return [...samples, { t: Math.max(time, last.t + 1), densityPct: pct, phase }];
  }
  return samples;
}

export function buildProgressCaption(progress: JobProgress, kind: JobKind): string {
  const message = progress.message?.trim();
  if (message) return message;
  const stats = progress.stats ?? {};
  const bits: string[] = [];
  const density = extractDensityPct(progress);
  if (density !== null) bits.push(`最佳 ${formatPct(density)}%`);
  const covered = statsNumber(stats, 'bestCovered');
  const cells = statsNumber(stats, 'bestPeriodCells') ?? statsNumber(stats, 'boxVolume');
  if (covered !== null && cells !== null) bits.push(`${Math.round(covered)}/${Math.round(cells)} 格`);
  const lt = statsNumber(stats, 'latticeTested');
  const ltotal = statsNumber(stats, 'latticeTotal');
  if (lt !== null && ltotal !== null) bits.push(`格点 ${Math.round(lt)}/${Math.round(ltotal)}`);
  const boxesTested = statsNumber(stats, 'boxesTested');
  if (boxesTested !== null) bits.push(`周期盒 ${Math.round(boxesTested)}`);
  const nodes = statsNumber(stats, 'nodes');
  if (nodes !== null) bits.push(`节点 ${Math.round(nodes)}`);
  const iterations = statsNumber(stats, 'iterations');
  if (iterations !== null) bits.push(`迭代 ${Math.round(iterations)}`);
  if (bits.length > 0) return bits.join(' · ');
  return kind === 'finite' ? '盒内搜索进行中' : '周期搜索进行中';
}

/** 展示数据的轻量指纹：用于避免每次轮询都让 3D 重建同一构造。 */
export function displaySignature(display: Display): string {
  let hash = 2166136261;
  const mix = (text: string): void => {
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  };
  mix(`${display.kind}|${display.periodic ? 1 : 0}|${display.wrapped ? 1 : 0}|${display.size?.join(',') ?? ''}`);
  mix(`|${display.basis ? display.basis.map((row) => row.join(',')).join(';') : ''}`);
  mix(`|${display.cellCount}|${display.coveredCount}|${display.pieces.length}`);
  for (const piece of display.pieces) {
    mix(`#${piece.type}`);
    for (const cell of piece.cells) mix(`${cell[0]},${cell[1]},${cell[2]};`);
  }
  return `${display.pieces.length}:${display.coveredCount}:${(hash >>> 0).toString(36)}`;
}

export function legendSignature(legend: readonly DisplayLegendItem[]): string {
  return legend.map((item) => `${item.type}:${item.count}:${item.label}`).join('|');
}

export function legendForPieces(pieces: readonly { type: number; label?: string }[], tileNames: readonly string[]): DisplayLegendItem[] {
  const counts = new Map<number, number>();
  for (const piece of pieces) counts.set(piece.type, (counts.get(piece.type) ?? 0) + 1);
  const typeCount = Math.max(tileNames.length, counts.size, 1);
  const items: DisplayLegendItem[] = [];
  for (let t = 0; t < typeCount; t++) {
    const count = counts.get(t) ?? 0;
    if (count === 0 && t >= tileNames.length) continue;
    items.push({
      type: t,
      label: tileNames[t] || `类型 ${tileLetter(t)}`,
      color: typeColor(t),
      count,
    });
  }
  return items;
}

/* ------------------------------------------------------------------ */
/* 有限空间：生效参与列表 / 盒解析                                       */
/* ------------------------------------------------------------------ */

export function slotFromCurrent(ws: WorkspaceState): FiniteTileSlot | null {
  if (!ws.stats.valid || ws.tile.cubes.length === 0) return null;
  const cubes = normalizeCubes(ws.tile.cubes);
  return {
    uid: 'current',
    name: ws.tile.name || '当前骨牌',
    cubes,
    n: cubes.length,
    freeId: ws.stats.freeId || '',
  };
}

export function slotFromRoster(entry: RosterEntry): FiniteTileSlot {
  return { uid: entry.uid, name: entry.name, cubes: normalizeCubes(entry.cubes), n: entry.cubes.length, freeId: entry.freeId };
}

export function effectiveFiniteTiles(cfg: FiniteConfigState, ws: WorkspaceState): FiniteTileSlot[] {
  if (cfg.followCurrent) {
    const cur = slotFromCurrent(ws);
    return cur ? [cur] : [];
  }
  return cfg.tiles;
}

export function tileInputsFromSlots(slots: readonly FiniteTileSlot[]): TileInput[] {
  return slots.map((slot, index) => ({ id: tileLetter(index), name: slot.name, cubes: slot.cubes }));
}

export interface BoxParse {
  ok: boolean;
  x: number | null;
  y: number | null;
  z: number | null;
  boxCells: number | null;
  error?: string;
}

function parseEdge(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1 || value > MAX_BOX_EDGE) return null;
  return value;
}

export function parseBox(cfg: Pick<FiniteConfigState, 'boxX' | 'boxY' | 'boxZ'>): BoxParse {
  const x = parseEdge(cfg.boxX);
  const y = parseEdge(cfg.boxY);
  const z = parseEdge(cfg.boxZ);
  if (x === null || y === null || z === null) {
    return { ok: false, x, y, z, boxCells: null, error: `盒尺寸无效：每边必须为 1–${MAX_BOX_EDGE} 的整数` };
  }
  const boxCells = x * y * z;
  if (boxCells > MAX_BOX_CELLS) {
    return { ok: false, x, y, z, boxCells, error: `盒体积 ${boxCells} 格超过上限 ${MAX_BOX_CELLS} 格，请缩小盒尺寸` };
  }
  return { ok: true, x, y, z, boxCells };
}

/** 失焦时钳制盒边长输入：空/非整数回退到最近合法值，越界钳制到 1–16。 */
export function clampBoxInput(raw: string, lastValid: number): number {
  const text = raw.trim();
  if (!/^-?\d+$/.test(text)) return Math.max(1, Math.min(MAX_BOX_EDGE, Math.round(lastValid) || 1));
  const value = Number(text);
  if (!Number.isFinite(value)) return Math.max(1, Math.min(MAX_BOX_EDGE, Math.round(lastValid) || 1));
  return Math.max(1, Math.min(MAX_BOX_EDGE, Math.round(value)));
}

export function parseMaxCount(raw: string): number | null | 'invalid' {
  const text = raw.trim();
  if (text === '') return null;
  if (!/^\d+$/.test(text)) return 'invalid';
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0) return 'invalid';
  return value;
}

/* ------------------------------------------------------------------ */
/* 输入指纹（判断结果是否已过期）                                       */
/* ------------------------------------------------------------------ */

export function inputSignatureForMode(mode: ResearchMode, configs: ResearchConfigs, ws: WorkspaceState): string {
  if (mode === 'infinite') return ws.stats.valid && ws.tile.cubes.length > 0 ? ws.stats.freeId : '';
  if (mode === 'combo') return ws.roster.map((entry) => entry.freeId).join(',');
  return effectiveFiniteTiles(configs.finite, ws)
    .map((slot) => slot.freeId)
    .join(',');
}

/* ------------------------------------------------------------------ */
/* 请求构建与校验                                                      */
/* ------------------------------------------------------------------ */

export interface BuildResult {
  ok: boolean;
  error?: string;
  request?: JobRequest;
  kind?: JobKind;
  tileNames?: string[];
  signature?: string;
}

function fail(error: string): BuildResult {
  return { ok: false, error };
}

function tileCheck(cubes: readonly Vec3[], label: string): string | null {
  const check = validateCubes(cubes);
  if (!check.valid) return `${label}：${check.error ?? '不合法（需非空、整数坐标且面连通）'}`;
  if (cubes.length > 64) return `${label}：体积 ${cubes.length} 超过 64 联上限`;
  return null;
}

export function buildInfiniteRequest(cfg: InfiniteConfigState, ws: WorkspaceState): BuildResult {
  if (!ws.stats.valid || ws.tile.cubes.length === 0) {
    return fail('当前骨牌为空或不连通：请先在左侧建模工坊搭建，或从预设库载入一枚骨牌');
  }
  const invalid = tileCheck(ws.tile.cubes, `当前骨牌「${ws.tile.name || '未命名'}」`);
  if (invalid) return fail(invalid);
  const cubes = normalizeCubes(ws.tile.cubes);
  const name = (ws.tile.name || '当前骨牌').trim() || '当前骨牌';
  const params: InfiniteParams = {
    tiles: [{ id: 'A', name, cubes }],
    symmetry: cfg.symmetry,
    strategy: cfg.strategy,
    timeMs: cfg.timeSec * 1000,
    periodBudget: cfg.periodBudget,
    heuristicBudget: cfg.heuristicBudget,
  };
  return {
    ok: true,
    request: { kind: 'infinite', params },
    kind: 'infinite',
    tileNames: [name],
    signature: ws.stats.freeId,
  };
}

export function buildComboRequest(cfg: ComboConfigState, ws: WorkspaceState): BuildResult {
  if (ws.roster.length < 2) {
    return fail(`组合研究至少 2 种骨牌（当前 ${ws.roster.length} 种）：请在左侧「组合牌组」加入骨牌，或使用推荐牌组`);
  }
  if (ws.roster.length > MAX_RESEARCH_TILES) {
    return fail(`组合牌组最多 ${MAX_RESEARCH_TILES} 种骨牌`);
  }
  for (let i = 0; i < ws.roster.length; i++) {
    const invalid = tileCheck(ws.roster[i].cubes, `牌组第 ${i + 1} 项「${ws.roster[i].name}」`);
    if (invalid) return fail(invalid);
  }
  const tiles = rosterToTileInputs(ws.roster);
  const params: InfiniteParams = {
    tiles,
    symmetry: cfg.symmetry,
    strategy: cfg.strategy,
    timeMs: cfg.timeSec * 1000,
    periodBudget: cfg.periodBudget,
    heuristicBudget: cfg.heuristicBudget,
    requireAllTypes: cfg.requireAll,
  };
  return {
    ok: true,
    request: { kind: 'infinite', params },
    kind: 'infinite',
    tileNames: tiles.map((tile) => tile.name || '未命名骨牌'),
    signature: ws.roster.map((entry) => entry.freeId).join(','),
  };
}

export function buildFiniteRequest(cfg: FiniteConfigState, ws: WorkspaceState): BuildResult {
  const box = parseBox(cfg);
  if (!box.ok || box.x === null || box.y === null || box.z === null) return fail(box.error ?? '盒尺寸无效');
  const slots = effectiveFiniteTiles(cfg, ws);
  if (slots.length === 0) return fail('尚未选择参与堆叠的骨牌：请先搭建当前骨牌，或从组合牌组导入');
  if (slots.length > MAX_RESEARCH_TILES) return fail(`最多 ${MAX_RESEARCH_TILES} 种骨牌参与盒内研究`);
  for (let i = 0; i < slots.length; i++) {
    const invalid = tileCheck(slots[i].cubes, `参与骨牌「${slots[i].name}」`);
    if (invalid) return fail(invalid);
  }
  const minCounts: number[] = [];
  const maxCounts: (number | null)[] = [];
  for (let i = 0; i < slots.length; i++) {
    const min = cfg.requireAll ? 1 : 0;
    const parsed = parseMaxCount(cfg.maxCounts[i] ?? '');
    if (parsed === 'invalid') return fail(`「${slots[i].name}」的最多数量必须是非负整数（留空 = 不限）`);
    if (parsed !== null && parsed < min) {
      return fail(
        cfg.requireAll
          ? `「${slots[i].name}」要求每种至少使用一次（最少 1 块），但最多数量为 ${parsed}，约束冲突`
          : `「${slots[i].name}」最多数量不能为负数`,
      );
    }
    minCounts.push(min);
    maxCounts.push(parsed);
  }
  const tiles = tileInputsFromSlots(slots);
  const params: FiniteParams = {
    box: [box.x, box.y, box.z],
    tiles,
    symmetry: cfg.symmetry,
    objective: cfg.objective,
    minCounts,
    maxCounts,
    requireAllTypes: cfg.requireAll,
    strategy: cfg.strategy,
    timeMs: cfg.timeSec * 1000,
  };
  return {
    ok: true,
    request: { kind: 'finite', params },
    kind: 'finite',
    tileNames: slots.map((slot) => slot.name),
    signature: slots.map((slot) => slot.freeId).join(','),
  };
}

export function buildRequestForMode(mode: ResearchMode, configs: ResearchConfigs, ws: WorkspaceState): BuildResult {
  if (mode === 'infinite') return buildInfiniteRequest(configs.infinite, ws);
  if (mode === 'combo') return buildComboRequest(configs.combo, ws);
  return buildFiniteRequest(configs.finite, ws);
}

/* ------------------------------------------------------------------ */
/* 结果 → DisplayState（3D 展示 / 回放基准）                            */
/* ------------------------------------------------------------------ */

function legendForResult(result: ResearchResult, fallbackNames: readonly string[]): DisplayLegendItem[] {
  const names = resultTileNames(result, fallbackNames);
  const pieces =
    result.kind === 'finite'
      ? result.solution.display?.pieces ?? []
      : (result.tiling.found && result.tiling.display ? result.tiling.display : result.density.display)?.pieces ?? [];
  return legendForPieces(pieces, names);
}

/** 结果驱动 3D 的 DisplayState；无可用构造返回 null。 */
export function buildResultDisplayState(result: ResearchResult, fallbackNames: readonly string[]): DisplayState | null {
  if (result.kind === 'infinite') {
    const tilingDisplay = result.tiling.found ? result.tiling.display : null;
    const display = tilingDisplay ?? result.density.display ?? null;
    if (!display) return null;
    const viaTiling = tilingDisplay !== null;
    const period = viaTiling ? result.tiling.period : result.density.period;
    const prefix = result.tiles.length > 1 ? '组合构造' : '全空间构造';
    let title: string;
    if (display.kind === 'lattice') {
      title = `${prefix} · 格点平移${viaTiling ? '密铺' : '堆积'}`;
    } else {
      const dims = period ?? display.size;
      const dimLabel = dims ? dims.join('×') : '';
      title = dims
        ? `${prefix} · ${dimLabel} ${display.periodic ? '周期胞' : '盒'}`
        : prefix;
    }
    const method = infiniteMethodLabel(result);
    const captionParts: string[] = [`${display.pieces.length} 块`];
    if (display.kind === 'lattice') captionParts.push(`覆盖 ${display.coveredCount} 格 · det ${display.cellCount}`);
    else captionParts.push(`覆盖 ${display.coveredCount}/${display.cellCount}`);
    captionParts.push(method);
    if (viaTiling || result.density.percent >= 100) captionParts.push('100% 密铺');
    else if (result.density.percent > 0) captionParts.push(`占比 ${formatPct(result.density.percent)}%`);
    return {
      display,
      title,
      caption: captionParts.join(' · '),
      badge: { label: hudVerdictLabel(result), tone: result.verdict.tone },
      step: null,
      highlight: null,
      dimOthers: false,
      legend: legendForResult(result, fallbackNames),
    };
  }
  const display = result.solution.display;
  if (!display) return null;
  const title = `盒内构造 · ${result.box.join('×')}`;
  const caption =
    `${display.pieces.length} 块 · 覆盖 ${result.solution.coveredCells}/${result.solution.boxCells}` +
    ` · ${formatPct(result.solution.densityPct)}% · ${objectiveLabel(result.objective)}`;
  return {
    display,
    title,
    caption,
    badge: { label: hudVerdictLabel(result), tone: result.verdict.tone },
    step: null,
    highlight: null,
    dimOthers: false,
    legend: legendForResult(result, fallbackNames),
  };
}

export function resultDensityPct(result: ResearchResult): number {
  return result.kind === 'infinite' ? result.density.percent : result.solution.densityPct;
}

/** 回放时每个块类型对应的显示名（来自结果 tiles）。 */
export function replayTypeNames(result: ResearchResult, fallbackNames: readonly string[]): string[] {
  return resultTileNames(result, fallbackNames);
}
