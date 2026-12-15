/**
 * 三维多连骨牌研究台 · 公共类型契约（与 docs/SPEC.md v1 对齐）
 *
 * 说明：
 * - 本文件同时服务于编辑器、API 客户端与研究面板（T6）。
 * - 引擎/服务端字段名保持与 SPEC 一致，前端不重命名。
 * - UI 状态类型（WorkspaceState / DisplayState 等）也集中在本文件，便于集成。
 */

export type Vec3 = [number, number, number];

export type Symmetry = 'translations' | 'rotations' | 'full';
export type Strategy = 'auto' | 'exact' | 'heuristic';
export type Objective = 'tiling' | 'max-coverage';
export type JobKind = 'infinite' | 'finite';
export type ResearchMode = 'infinite' | 'finite' | 'combo';
export type Tone = 'success' | 'warning' | 'danger' | 'neutral';
export type PhaseStatus = 'running' | 'done' | 'skipped' | 'failed' | 'timeout';

/* ------------------------------------------------------------------ */
/* 公共数据结构（SPEC §5）                                             */
/* ------------------------------------------------------------------ */

export interface TileInput {
  id: string;
  name?: string;
  cubes: Vec3[];
}

export interface OrientationCounts {
  translations: number;
  rotations: number;
  full: number;
}

/**
 * 骨牌统计。前端统计（lib/polycube.ts）始终给出完整字段；
 * 无效输入时 valid=false 且 volume=0 等，error 说明原因。
 * 引擎 canonicalize 无效时只返回 { valid:false, error }。
 */
export interface TileStats {
  id?: string;
  name?: string;
  valid: boolean;
  error?: string;
  volume: number;
  bbox: Vec3;
  normalized: Vec3[];
  freeId: string;
  oneSidedId: string;
  chiral: boolean;
  adjacencies: number;
  surfaceFaces: number;
  orientationCounts: OrientationCounts;
}

export interface DisplayPiece {
  type: number;
  label?: string;
  orientation?: number;
  anchor?: Vec3;
  cells: Vec3[];
}

/**
 * 三维显示数据。
 * - kind:"box"：size=[Lx,Ly,Lz]；wrapped=true 时 cells 均落在盒内（周期解按盒取模折叠）。
 * - kind:"lattice"：basis 为 3x3 行基；wrapped=false；cells 可超出胞腔。
 */
export interface Display {
  kind: 'box' | 'lattice';
  size: Vec3 | null;
  wrapped: boolean;
  periodic: boolean;
  basis: number[][] | null;
  pieces: DisplayPiece[];
  cellCount: number;
  coveredCount: number;
}

export type CertificateKind = 'box-periodic' | 'finite-box' | 'lattice-tiling' | 'lattice-packing';

export interface CertificatePiece {
  type: number;
  orientation?: number;
  anchor?: Vec3;
  cells: Vec3[];
}

/** 证书（供独立验证器严格复核，前端只读展示/传递给 T6）。 */
export interface Certificate {
  kind: CertificateKind;
  box: Vec3 | null;
  period: Vec3 | null;
  basis: number[][] | null;
  det: number | null;
  symmetry: Symmetry;
  periodic: boolean;
  tiling: boolean;
  cellsCounted: number;
  coveredCells: number;
  cellCount: number;
  pieces: CertificatePiece[];
}

export interface Phase {
  id: string;
  label: string;
  status: PhaseStatus;
  summary?: string;
  detail?: string;
  elapsedMs?: number;
  metrics?: Record<string, unknown>;
}

export interface TraceEntry {
  t: number;
  phase: string;
  level: 'info' | 'good' | 'warn';
  text: string;
}

/** 结论徽标（引擎给出，前端直接展示，不夸大证明范围）。 */
export interface Verdict {
  code: string;
  title: string;
  tone: Tone;
  proven: boolean;
  summary: string;
  details?: string[];
  scope?: string;
}

export interface VerdictTilingProof {
  status: 'certified' | 'none' | 'not-attempted' | 'inconclusive';
  method?: string | null;
  scope?: string;
}

export interface PeriodicSearchProof {
  attempted: boolean;
  completed: boolean;
  timedOut: boolean;
  maxVolume?: number | null;
  boxesTested?: number;
  boxesTotal?: number | null;
  boxesCompleted?: number;
  summary?: string;
}

/* ---------------------------- 无限空间结果 ---------------------------- */

export interface InfiniteTiling {
  found: boolean;
  method: 'heuristic' | 'periodic-exact' | 'lattice-tiling' | null;
  period: Vec3 | null;
  copies: number;
  counts: number[];
  certificate: Certificate | null;
  display: Display | null;
}

export interface InfiniteDensity {
  percent: number;
  coveredCells: number;
  periodCells: number | null;
  fraction: string;
  period: Vec3 | null;
  lowerBoundPct: number | null;
  upperBoundPct: number | null;
  optimality: 'proven-tiling' | 'proven-lattice' | 'best-found';
  method: 'lattice-packing' | 'heuristic' | 'exact' | 'lattice-tiling' | null;
  counts: number[];
  certificate: Certificate | null;
  display: Display | null;
}

export interface LatticeTilingInfo {
  applicable: boolean;
  found: boolean;
  provenNoLatticeTiling: boolean;
  tested: number;
  total: number;
  basis: number[][] | null;
  periodBox: Vec3 | null;
  summary: string;
}

export interface LatticePackingInfo {
  applicable: boolean;
  found: boolean;
  provenOptimal: boolean;
  det: number | null;
  densityPct: number | null;
  basis: number[][] | null;
  searchMaxDet: number | null;
  tested: number | null;
  periodBox: Vec3 | null;
  summary: string;
}

export interface InfiniteProof {
  tiling: VerdictTilingProof;
  periodicSearch: PeriodicSearchProof;
  latticeTilingExhausted: boolean;
  latticePackingOptimal: boolean;
  densityIsGlobalOptimum: boolean;
  densityScope: string;
  notes: string[];
}

export interface InfiniteLimits {
  timeMs: number;
  periodBudget: number;
  heuristicBudget: number;
  latticeMaxDet: number;
  threads: number;
}

export interface InfiniteResult {
  kind: 'infinite';
  elapsedMs: number;
  symmetry: Symmetry;
  strategy: Strategy;
  tiles: TileStats[];
  limits: InfiniteLimits;
  verdict: Verdict;
  tiling: InfiniteTiling;
  density: InfiniteDensity;
  latticeTiling: LatticeTilingInfo;
  latticePacking: LatticePackingInfo;
  proof: InfiniteProof;
  phases: Phase[];
  trace: TraceEntry[];
  stats: Record<string, unknown>;
  warnings: string[];
}

/* ---------------------------- 有限空间结果 ---------------------------- */

export interface FiniteSolution {
  found: boolean;
  coversAll: boolean;
  coveredCells: number;
  boxCells: number;
  densityPct: number;
  counts: number[];
  certificate: Certificate | null;
  display: Display | null;
}

export interface FiniteProof {
  exhaustive: boolean;
  optimal: boolean;
  timedOut: boolean;
  searchCompleted: boolean;
  nodes?: number;
  leaves?: number;
  pruned?: number;
  placements?: number;
  lowerBound?: number | null;
  upperBound?: number | null;
  elapsedInSearchMs?: number;
  summary: string;
  necessaryCondition: string | null;
}

export interface FiniteLimits {
  timeMs: number;
  threads: number;
  minCounts: number[];
  maxCounts: (number | null)[];
  requireAllTypes: boolean;
}

export interface FiniteResult {
  kind: 'finite';
  elapsedMs: number;
  box: Vec3;
  boxCells: number;
  symmetry: Symmetry;
  objective: Objective;
  strategy: Strategy;
  tiles: TileStats[];
  limits: FiniteLimits;
  verdict: Verdict;
  solution: FiniteSolution;
  bestPacking: null;
  proof: FiniteProof;
  phases: Phase[];
  trace: TraceEntry[];
  stats: Record<string, unknown>;
  warnings: string[];
}

export type ResearchResult = InfiniteResult | FiniteResult;

/* ------------------------------------------------------------------ */
/* 请求参数（SPEC §3）                                                 */
/* ------------------------------------------------------------------ */

export interface InfiniteParams {
  tiles: TileInput[];
  symmetry: Symmetry;
  strategy: Strategy;
  timeMs: number;
  threads?: number;
  seed?: number;
  periodBudget?: number;
  heuristicBudget?: number;
  requireAllTypes?: boolean;
  latticeMaxDet?: number;
}

export interface FiniteParams {
  box: Vec3;
  tiles: TileInput[];
  symmetry: Symmetry;
  objective: Objective;
  minCounts?: number[];
  maxCounts?: (number | null)[];
  requireAllTypes?: boolean;
  strategy: Strategy;
  timeMs: number;
  threads?: number;
  seed?: number;
}

export type JobRequest =
  | { kind: 'infinite'; params: InfiniteParams; clientRequestId?: string }
  | { kind: 'finite'; params: FiniteParams; clientRequestId?: string };

/* ------------------------------------------------------------------ */
/* HTTP API（SPEC §8）                                                 */
/* ------------------------------------------------------------------ */

export interface HealthResponse {
  ok: boolean;
  service?: string;
  pid?: number;
  port?: number;
  engine: {
    available: boolean;
    path?: string;
    version?: string;
  };
  uptimeSec?: number;
  activeJobs?: number;
  queuedJobs?: number;
}

export interface CanonicalizeSuccess {
  valid: true;
  canonical: TileStats;
}

export interface CanonicalizeFailure {
  valid: false;
  error: string;
  code?: string;
}

export type CanonicalizeResponse = CanonicalizeSuccess | CanonicalizeFailure;

export type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled' | 'timeout';

export interface JobProgress {
  phase: string;
  message: string;
  stats: Record<string, unknown>;
  current: Display | null;
  best: Display | null;
  elapsedMs: number;
}

export interface JobError {
  code?: string;
  message: string;
  stderrTail?: string;
}

export interface Job {
  id: string;
  kind: JobKind;
  status: JobStatus;
  /** ISO 8601 字符串（如 "2026-12-15T10:00:00.000Z"）。 */
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  elapsedMs: number | null;
  params: Record<string, unknown>;
  phases: Phase[];
  trace: TraceEntry[];
  progress: JobProgress | null;
  result: ResearchResult | null;
  error?: JobError | null;
  timedOut?: boolean;
  cancelled?: boolean;
  clientRequestId?: string;
}

export interface CreateJobResponse {
  jobId: string;
}

export interface CancelJobResponse {
  ok: boolean;
  status: JobStatus;
}

export interface JobSummary {
  id: string;
  kind: JobKind;
  status: JobStatus;
  createdAt?: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  elapsedMs?: number | null;
  clientRequestId?: string;
  progressPhase?: string | null;
  progressMessage?: string | null;
}

export interface JobListResponse {
  ok: boolean;
  jobs: JobSummary[];
  count: number;
  running: number;
  queued: number;
}

export interface ApiErrorPayload {
  error?: string;
  code?: string;
}

/** 进度 stats 的常用键（SPEC §4，全部可选）。 */
export interface ProgressStats {
  elapsedMs?: number;
  densityPct?: number;
  bestCovered?: number;
  bestPeriodCells?: number;
  nodes?: number;
  backtracks?: number;
  pruned?: number;
  placements?: number;
  boxesTested?: number;
  boxesCompleted?: number;
  boxesPlanned?: number;
  boxDims?: Vec3;
  boxVolume?: number;
  latticeTested?: number;
  latticeTotal?: number;
  latticeDet?: number;
  restarts?: number;
  iterations?: number;
  improvements?: number;
  pieceCount?: number;
  capacity?: number;
  depth?: number;
  maxDepth?: number;
  [key: string]: unknown;
}

/* ------------------------------------------------------------------ */
/* 前端编辑器 / 工作区类型                                             */
/* ------------------------------------------------------------------ */

export interface PresetDef {
  id: string;
  name: string;
  subtitle?: string;
  n: number;
  tags: string[];
  cubes: Vec3[];
  note?: string;
}

export interface PresetFile {
  version: number;
  generatedFor?: string;
  presets: PresetDef[];
}

/** localStorage 中的“我的骨牌”。 */
export interface MyTile {
  id: string;
  name: string;
  cubes: Vec3[];
  createdAt: number;
  n: number;
}

export type EditorTool = 'inspect' | 'add' | 'delete';

export type ViewMode = 'edit' | 'live' | 'result' | 'replay';

export interface EditorTile {
  name: string;
  /** 编辑坐标系下的方块（不强制规范化，统计时规范化）。 */
  cubes: Vec3[];
  /** 当前内容来源的预设 id（仅未编辑时高亮/标识用）。 */
  presetId: string | null;
  /** 当前内容来源的“我的骨牌” id。 */
  customId: string | null;
  /** 是否相对来源被修改过。 */
  dirty: boolean;
}

export interface TileSnapshot {
  cubes: Vec3[];
  name: string;
  presetId: string | null;
  customId: string | null;
  dirty: boolean;
}

/** 组合牌组条目（按数组下标映射类型 type 与颜色）。 */
export interface RosterEntry {
  uid: string;
  name: string;
  cubes: Vec3[];
  n: number;
  freeId: string;
  source: 'preset' | 'custom' | 'current';
  sourceId?: string;
}

/** 视口展示的数据（T6 通过 showDisplay/updateDisplay 写入）。 */
export interface DisplayLegendItem {
  label: string;
  color: string;
  count: number;
  type: number;
}

export interface DisplayBadge {
  label: string;
  tone: Tone;
}

/**
 * T6 展示接口：
 * - display：任意结果/进度 DISPLAY（kind box/lattice、wrapped 均支持）；
 * - step：回放步数（仅显示前 step 块）；null/undefined 表示全部；
 * - highlight：高亮骨牌下标；缺省时回放自动高亮最新一块；
 * - badge：HUD 状态徽标（如“构造证书 / 求解中”）；
 * - legend：HUD 右下角图例（缺省由展示数据自动汇总）。
 */
export interface DisplayState {
  display: Display;
  title: string;
  caption?: string;
  badge?: DisplayBadge;
  step?: number | null;
  highlight?: number | null;
  dimOthers?: boolean;
  legend?: DisplayLegendItem[];
}

export interface ToastItem {
  id: number;
  message: string;
  tone: Tone | 'info';
}

export interface HoverInfo {
  kind: 'add' | 'delete' | 'inspect';
  cell: Vec3;
  valid: boolean;
}

export interface CameraRequest {
  nonce: number;
  mode: 'fit' | 'reset';
}

export interface WorkspaceState {
  mode: ResearchMode;
  view: ViewMode;
  tile: EditorTile;
  stats: TileStats;
  editTool: EditorTool;
  keyboardMode: boolean;
  /** 键盘光标 / 当前层坐标；z 即「层」。 */
  cursor: Vec3;
  history: {
    past: TileSnapshot[];
    future: TileSnapshot[];
  };
  roster: RosterEntry[];
  rosterCounter: number;
  myTiles: MyTile[];
  presets: PresetDef[];
  presetsStatus: 'loading' | 'ready' | 'error';
  presetsError: string | null;
  /** T6 展示数据；null 表示暂无结果。 */
  display: DisplayState | null;
  /** 当前编辑内容相对最近一次结果是否已过期（编辑后置 true，showDisplay 重置）。 */
  resultStale: boolean;
  camera: CameraRequest;
  toasts: ToastItem[];
  toastCounter: number;
  /** 左侧建模工坊是否折叠。 */
  leftCollapsed: boolean;
  /** 帮助浮层是否打开。 */
  helpOpen: boolean;
}

/** 预设库分组（前端展示用）。 */
export type PresetGroupId = 'all' | 'basic' | 'classic' | 'rule' | 'ten' | 'eleven' | 'mine';
