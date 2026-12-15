/**
 * 研究任务 / 回放引擎（模块级外部 store + useSyncExternalStore）。
 *
 * 职责：
 *  - 每个研究模式独立的结果槽与配置；全局同时只允许一个活动任务（跨模式后台继续轮询）；
 *  - 约 200ms 轮询 /api/jobs/:id，合并 phases/trace/progress，累计密度样本并驱动 3D 实时预览；
 *  - 完成 / 取消 / 错误的状态流转、旧任务响应丢弃、定时器与卸载清理；
 *  - 回放导演台计时器（650ms / 速度；循环末尾停留 900ms / 速度）；
 *  - 监听 workspace 的 mode/view 变化：模式切换时展示对应结果 / LIVE / 回到编辑；离开 replay 视图时退出回放。
 *
 * 该模块不直接操作 three；只调用 workspaceStore 的稳定动作。
 */
import { useSyncExternalStore } from 'react';
import type {
  DisplayState,
  Job,
  JobKind,
  JobProgress,
  JobRequest,
  Phase,
  ResearchMode,
  TraceEntry,
} from '../../types';
import { workspaceStore } from '../../state/workspace';
import { ApiError, cancelJob, createJob, errorMessage, getJob } from '../../api/client';
import {
  REPLAY_BASE_INTERVAL_MS,
  REPLAY_LOOP_HOLD_MS,
  buildProgressCaption,
  buildRequestForMode,
  buildResultDisplayState,
  defaultResearchConfigs,
  displaySignature,
  extractDensityPct,
  legendForPieces,
  legendSignature,
  livePhaseShortLabel,
  pickProgressDisplay,
  pushDensitySample,
  pushFinalSample,
  resultDensityPct,
  resultTileNames,
  effectiveFiniteTiles,
  slotFromCurrent,
  slotFromRoster,
  type ComboConfigState,
  type DensitySample,
  type FiniteConfigState,
  type FiniteTileSlot,
  type InfiniteConfigState,
  type ModeResult,
  type ReplaySpeed,
  type ReplayState,
  type ResearchConfigs,
  type RunNotice,
} from './researchModel';

/* ------------------------------------------------------------------ */
/* 状态类型                                                            */
/* ------------------------------------------------------------------ */

export interface ActiveJob {
  jobId: string | null;
  mode: ResearchMode;
  kind: JobKind;
  /** starting = 已点击运行、等待 POST /api/jobs 返回 jobId。 */
  status: 'starting' | 'running';
  tileNames: string[];
  signature: string;
  request: JobRequest;
  startedAt: number;
  elapsedMs: number;
  phases: Phase[];
  trace: TraceEntry[];
  progress: JobProgress | null;
  samples: DensitySample[];
  /** 最近一次驱动视口的 LIVE DisplayState（引用只在 display 变化时更新）。 */
  liveState: DisplayState | null;
  liveKey: string;
  liveMetaKey: string;
  failures: number;
}

export interface ResearchState {
  configs: ResearchConfigs;
  results: Partial<Record<ResearchMode, ModeResult>>;
  /** 运行期间暂存的上一次结果（失败/取消时恢复，成功则丢弃）。 */
  backups: Partial<Record<ResearchMode, ModeResult>>;
  active: ActiveJob | null;
  notices: Partial<Record<ResearchMode, RunNotice>>;
  replay: ReplayState | null;
}

function makeInitialState(): ResearchState {
  return {
    configs: defaultResearchConfigs(),
    results: {},
    backups: {},
    active: null,
    notices: {},
    replay: null,
  };
}

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

class ResearchStore {
  private state: ResearchState = makeInitialState();
  private listeners = new Set<() => void>();
  private refCount = 0;
  private attached = false;
  private unsubWorkspace: (() => void) | null = null;
  private lastMode: ResearchMode | null = null;
  private lastView: string | null = null;

  private jobGen = 0;
  private pollTimer: number | null = null;
  private pollAbort: AbortController | null = null;
  private pollToken = 0;
  private pollBusy = false;

  private replayTimer: number | null = null;

  // 视口同步控制（不进入 state，避免多余渲染）
  private liveViewAllowed = true;
  private liveShowing = false;
  private lastLiveKeyShown = '';
  private lastLiveMetaShown = '';

  /* ---------------------------- 订阅原语 ---------------------------- */

  getState = (): ResearchState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private patch(partial: Partial<ResearchState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of [...this.listeners]) listener();
  }

  private setConfigs<K extends keyof ResearchConfigs>(key: K, next: ResearchConfigs[K]): void {
    this.patch({ configs: { ...this.state.configs, [key]: next } });
  }

  /* ---------------------------- 生命周期 ---------------------------- */

  attach(): () => void {
    this.refCount += 1;
    if (this.refCount === 1) {
      this.attached = true;
      const ws = workspaceStore.getState();
      this.lastMode = ws.mode;
      this.lastView = ws.view;
      this.unsubWorkspace = workspaceStore.subscribe(this.onWorkspaceChange);
      window.addEventListener('beforeunload', this.onBeforeUnload);
      const active = this.state.active;
      if (active && active.jobId) this.schedulePoll(active.jobId, this.jobGen, 80);
      if (this.state.replay?.playing) this.scheduleReplay(this.baseReplayInterval());
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.refCount = Math.max(0, this.refCount - 1);
      if (this.refCount === 0) this.detach();
    };
  }

  private detach(): void {
    this.attached = false;
    this.unsubWorkspace?.();
    this.unsubWorkspace = null;
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    this.clearReplayTimer();
    this.stopPolling();
  }

  private onBeforeUnload = (): void => {
    this.clearReplayTimer();
    this.stopPolling();
  };

  /* ---------------------------- workspace 同步 ---------------------------- */

  private onWorkspaceChange = (): void => {
    const ws = workspaceStore.getState();
    const prevMode = this.lastMode;
    const prevView = this.lastView;
    this.lastMode = ws.mode;
    this.lastView = ws.view;
    if (prevMode !== null && ws.mode !== prevMode) this.handleModeChange(ws.mode);
    if (prevView !== ws.view) this.handleViewChange(ws.view);
  };

  private handleModeChange(mode: ResearchMode): void {
    if (this.state.replay) this.exitReplayInternal(false);
    this.liveShowing = false;
    this.lastLiveKeyShown = '';
    this.lastLiveMetaShown = '';
    this.liveViewAllowed = true;
    this.applyModeView(mode);
  }

  /** 按当前模式状态把 3D 视口切到：运行中 LIVE / 已存结果 / 编辑视图。 */
  private applyModeView(mode: ResearchMode): void {
    const active = this.state.active;
    if (active && active.mode === mode) {
      if (active.liveState) {
        workspaceStore.showDisplay(active.liveState, 'live');
        this.liveShowing = true;
        this.liveViewAllowed = true;
        this.lastLiveKeyShown = active.liveKey;
        this.lastLiveMetaShown = active.liveMetaKey;
        return;
      }
      const fallback = this.state.backups[mode] ?? this.state.results[mode];
      if (fallback?.displayState) workspaceStore.showDisplay(fallback.displayState, 'result');
      else workspaceStore.clearDisplay();
      return;
    }
    const result = this.state.results[mode];
    if (result?.displayState) workspaceStore.showDisplay(result.displayState, 'result');
    else workspaceStore.clearDisplay();
  }

  private handleViewChange(view: string): void {
    // 回放中切到“结果”视图视为退出回放并恢复完整构造；切到“建模”只清理步数截断、不改变视图
    if (this.state.replay && view !== 'replay') this.exitReplayInternal(view === 'result');
    const active = this.state.active;
    const mode = workspaceStore.getState().mode;
    if (view === 'live') {
      if (active && active.mode === mode) this.liveViewAllowed = true;
      return;
    }
    if (this.liveShowing) this.liveShowing = false;
    if (active && active.mode === mode) {
      if (view === 'edit') this.liveViewAllowed = false;
      else if (view === 'result') this.liveViewAllowed = true;
    }
  }

  /* ---------------------------- 配置动作 ---------------------------- */

  setInfiniteConfig(patch: Partial<InfiniteConfigState>): void {
    this.setConfigs('infinite', { ...this.state.configs.infinite, ...patch });
  }

  setComboConfig(patch: Partial<ComboConfigState>): void {
    this.setConfigs('combo', { ...this.state.configs.combo, ...patch });
  }

  setFiniteConfig(patch: Partial<FiniteConfigState>): void {
    const current = this.state.configs.finite;
    const next = { ...current, ...patch };
    // 输入合法的盒边长时记录最近合法值，供失焦回退
    if (patch.boxX !== undefined || patch.boxY !== undefined || patch.boxZ !== undefined) {
      const last: [number, number, number] = [...current.boxLastValid] as [number, number, number];
      const tryEdge = (raw: string): number | null => {
        const text = raw.trim();
        if (!/^\d+$/.test(text)) return null;
        const value = Number(text);
        return value >= 1 && value <= 16 ? value : null;
      };
      const x = tryEdge(next.boxX);
      const y = tryEdge(next.boxY);
      const z = tryEdge(next.boxZ);
      if (patch.boxX !== undefined && x !== null) last[0] = x;
      if (patch.boxY !== undefined && y !== null) last[1] = y;
      if (patch.boxZ !== undefined && z !== null) last[2] = z;
      next.boxLastValid = last;
    }
    this.setConfigs('finite', next);
  }

  /** 盒边长输入框失焦：空/非法回退最近合法值，越界钳制到 1–16。 */
  commitFiniteBox(axis: 'x' | 'y' | 'z'): void {
    const cfg = this.state.configs.finite;
    const key = axis === 'x' ? 'boxX' : axis === 'y' ? 'boxY' : 'boxZ';
    const index = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    const fallback = cfg.boxLastValid[index] ?? 5;
    const raw = cfg[key].trim();
    let value: number;
    if (/^-?\d+$/.test(raw)) {
      value = Math.max(1, Math.min(16, Math.round(Number(raw))));
    } else {
      value = fallback;
    }
    const last: [number, number, number] = [...cfg.boxLastValid] as [number, number, number];
    last[index] = value;
    this.setConfigs('finite', { ...cfg, [key]: String(value), boxLastValid: last });
  }

  setFiniteMaxCount(index: number, raw: string): void {
    const cfg = this.state.configs.finite;
    const next = [...cfg.maxCounts];
    while (next.length <= index) next.push('');
    next[index] = raw;
    this.setConfigs('finite', { ...cfg, maxCounts: next });
  }

  private alignedMaxCounts(cfg: FiniteConfigState, length: number): string[] {
    const next: string[] = [];
    for (let i = 0; i < length; i++) next.push(cfg.maxCounts[i] ?? '');
    return next;
  }

  /** 有限空间：把当前编辑骨牌追加进参与列表。 */
  finiteAddCurrent(): void {
    const ws = workspaceStore.getState();
    const cfg = this.state.configs.finite;
    const cur = slotFromCurrent(ws);
    if (!cur) {
      workspaceStore.pushToast('当前骨牌为空或不合法，无法加入参与列表', 'warning');
      return;
    }
    const eff = effectiveFiniteTiles(cfg, ws);
    if (eff.some((slot) => slot.freeId === cur.freeId)) {
      workspaceStore.pushToast('当前骨牌已在参与列表中', 'info');
      return;
    }
    if (eff.length >= 4) {
      workspaceStore.pushToast('最多 4 种骨牌参与盒内研究', 'warning');
      return;
    }
    const maxCounts = this.alignedMaxCounts(cfg, eff.length);
    maxCounts.push('');
    const uid = `finite-${Date.now().toString(36)}-${eff.length}`;
    const tiles: FiniteTileSlot[] = [...eff, { ...cur, uid }];
    this.setConfigs('finite', { ...cfg, followCurrent: false, tiles, maxCounts });
    workspaceStore.pushToast(`已加入参与骨牌：${cur.name}（${cur.n} 联）`, 'success');
  }

  /** 有限空间：用共享组合牌组替换参与列表。 */
  finiteUseRoster(): void {
    const ws = workspaceStore.getState();
    const cfg = this.state.configs.finite;
    if (ws.roster.length === 0) {
      workspaceStore.pushToast('组合牌组为空：请先在左侧把骨牌加入组合牌组', 'info');
      return;
    }
    if (ws.roster.length > 4) {
      workspaceStore.pushToast('组合牌组最多 4 种骨牌', 'warning');
      return;
    }
    const tiles = ws.roster.map(slotFromRoster);
    const cur = slotFromCurrent(ws);
    const followCurrent = tiles.length === 1 && !!cur && tiles[0].freeId === cur.freeId;
    this.setConfigs('finite', {
      ...cfg,
      followCurrent,
      tiles: followCurrent ? [] : tiles,
      maxCounts: this.alignedMaxCounts(cfg, followCurrent ? 1 : tiles.length).map((v, i) => (i === 0 ? v : '')),
    });
    workspaceStore.pushToast(`已从组合牌组导入 ${tiles.length} 种骨牌`, 'success');
  }

  /** 有限空间：把组合牌组中尚未包含的骨牌追加进参与列表。 */
  finiteAddRoster(): void {
    const ws = workspaceStore.getState();
    const cfg = this.state.configs.finite;
    if (ws.roster.length === 0) {
      workspaceStore.pushToast('组合牌组为空：请先在左侧把骨牌加入组合牌组', 'info');
      return;
    }
    const eff = effectiveFiniteTiles(cfg, ws);
    const tiles: FiniteTileSlot[] = [...eff];
    const maxCounts = this.alignedMaxCounts(cfg, eff.length);
    let added = 0;
    for (const entry of ws.roster) {
      if (tiles.length >= 4) break;
      if (tiles.some((slot) => slot.freeId === entry.freeId)) continue;
      const slot = slotFromRoster(entry);
      tiles.push({ ...slot, uid: `${slot.uid}-in-${tiles.length}` });
      maxCounts.push('');
      added += 1;
    }
    if (added === 0) {
      workspaceStore.pushToast('牌组中的骨牌均已在参与列表中，或列表已满', 'info');
      return;
    }
    const cur = slotFromCurrent(ws);
    const followCurrent = tiles.length === 1 && !!cur && tiles[0].freeId === cur.freeId;
    this.setConfigs('finite', { ...cfg, followCurrent, tiles: followCurrent ? [] : tiles, maxCounts });
    workspaceStore.pushToast(`已追加 ${added} 种牌组骨牌`, 'success');
  }

  /** 有限空间：移除参与列表中的第 index 项（至少保留 1 种）。 */
  finiteRemoveTile(index: number): void {
    const ws = workspaceStore.getState();
    const cfg = this.state.configs.finite;
    const eff = effectiveFiniteTiles(cfg, ws);
    if (eff.length <= 1) {
      workspaceStore.pushToast('至少保留 1 种参与骨牌', 'info');
      return;
    }
    if (index < 0 || index >= eff.length) return;
    const tiles = eff.filter((_, i) => i !== index);
    const maxCounts = this.alignedMaxCounts(cfg, eff.length).filter((_, i) => i !== index);
    const removed = eff[index];
    const cur = slotFromCurrent(ws);
    const followCurrent = tiles.length === 1 && !!cur && tiles[0].freeId === cur.freeId;
    this.setConfigs('finite', {
      ...cfg,
      followCurrent,
      tiles: followCurrent ? [] : tiles,
      maxCounts,
    });
    workspaceStore.pushToast(`已移除：${removed.name}`, 'info');
  }

  /** 有限空间：恢复为“只研究当前编辑骨牌，并随编辑同步”。 */
  finiteResetToCurrent(): void {
    const ws = workspaceStore.getState();
    const cfg = this.state.configs.finite;
    if (!slotFromCurrent(ws)) {
      workspaceStore.pushToast('当前骨牌为空，无法跟随', 'warning');
      return;
    }
    this.setConfigs('finite', { ...cfg, followCurrent: true, tiles: [], maxCounts: [] });
    workspaceStore.pushToast('已切回：仅研究当前编辑骨牌', 'info');
  }

  /* ---------------------------- 运行任务 ---------------------------- */

  clearNotice(mode: ResearchMode): void {
    if (!this.state.notices[mode]) return;
    const notices = { ...this.state.notices };
    delete notices[mode];
    this.patch({ notices });
  }

  /** 开始当前模式的研究任务；校验失败返回 false。 */
  async startRun(): Promise<boolean> {
    if (this.state.active) {
      workspaceStore.pushToast('已有推理任务正在运行，请先等待完成或取消', 'info');
      return false;
    }
    const ws = workspaceStore.getState();
    const mode = ws.mode;
    const built = buildRequestForMode(mode, this.state.configs, ws);
    if (!built.ok || !built.request || !built.kind) {
      workspaceStore.pushToast(built.error ?? '当前配置无法运行，请检查输入', 'warning');
      return false;
    }
    if (this.state.replay) this.exitReplayInternal(true);

    // 新任务开始：清掉上一轮残留的 toast（例如“推理完成…”），避免在 LIVE 视图中造成误解
    for (const toast of [...workspaceStore.getState().toasts]) workspaceStore.dismissToast(toast.id);

    const previous = this.state.results[mode] ?? null;
    this.jobGen += 1;
    const gen = this.jobGen;
    this.stopPolling();
    this.liveViewAllowed = true;
    this.liveShowing = false;
    this.lastLiveKeyShown = '';
    this.lastLiveMetaShown = '';

    const active: ActiveJob = {
      jobId: null,
      mode,
      kind: built.kind,
      status: 'starting',
      tileNames: built.tileNames ?? [],
      signature: built.signature ?? '',
      request: built.request,
      startedAt: Date.now(),
      elapsedMs: 0,
      phases: [],
      trace: [],
      progress: null,
      samples: [],
      liveState: null,
      liveKey: '',
      liveMetaKey: '',
      failures: 0,
    };
    const results = { ...this.state.results };
    delete results[mode];
    const backups = { ...this.state.backups };
    if (previous) backups[mode] = previous;
    else delete backups[mode];
    const notices = { ...this.state.notices };
    delete notices[mode];
    this.patch({ active, results, backups, notices });

    try {
      const { jobId } = await createJob(built.request);
      if (gen !== this.jobGen || !this.state.active) {
        // 已被取消/替换：立刻取消刚创建的任务，避免泄漏后台任务
        void cancelJob(jobId).catch(() => undefined);
        return false;
      }
      const currentActive = this.state.active as ActiveJob | null;
      if (!currentActive || currentActive.jobId !== null) return false;
      this.patch({ active: { ...currentActive, jobId, status: 'running' } });
      this.schedulePoll(jobId, gen, 100);
      return true;
    } catch (err) {
      if (gen !== this.jobGen) return false;
      const message = errorMessage(err);
      this.failActive(message, mode);
      return false;
    }
  }

  /** 取消当前活动任务（若有）。 */
  cancelActive(): void {
    const active = this.state.active;
    if (!active) return;
    const jobId = active.jobId;
    this.jobGen += 1;
    this.stopPolling();
    if (jobId) void cancelJob(jobId).catch(() => undefined);
    this.settleWithoutResult(active, { type: 'cancelled', message: '轮询已停止，任务已取消；可调整配置后重新运行。', at: Date.now() }, '已取消推理', 'info');
  }

  private settleWithoutResult(active: ActiveJob, notice: RunNotice, toastMessage: string, tone: 'info' | 'warning' | 'success' | 'danger'): void {
    const mode = active.mode;
    const backup = this.state.backups[mode] ?? null;
    const results = { ...this.state.results };
    if (backup) results[mode] = backup;
    else delete results[mode];
    const backups = { ...this.state.backups };
    delete backups[mode];
    this.patch({ active: null, results, backups, notices: { ...this.state.notices, [mode]: notice } });
    this.liveShowing = false;
    this.lastLiveKeyShown = '';
    this.lastLiveMetaShown = '';
    if (workspaceStore.getState().mode === mode) this.applyModeView(mode);
    if (toastMessage) workspaceStore.pushToast(toastMessage, tone);
  }

  private failActive(message: string, mode: ResearchMode): void {
    const active = this.state.active;
    if (!active) return;
    this.jobGen += 1;
    this.stopPolling();
    const backup = this.state.backups[mode] ?? null;
    const results = { ...this.state.results };
    if (backup) results[mode] = backup;
    else delete results[mode];
    const backups = { ...this.state.backups };
    delete backups[mode];
    const notice: RunNotice = { type: 'error', message, at: Date.now() };
    this.patch({ active: null, results, backups, notices: { ...this.state.notices, [mode]: notice } });
    this.liveShowing = false;
    this.lastLiveKeyShown = '';
    this.lastLiveMetaShown = '';
    if (workspaceStore.getState().mode === mode) this.applyModeView(mode);
    workspaceStore.pushToast(`推理失败：${message}`, 'danger');
  }

  /* ---------------------------- 轮询 ---------------------------- */

  private stopPolling(): void {
    this.pollToken += 1;
    if (this.pollTimer !== null) {
      window.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.pollAbort) {
      try {
        this.pollAbort.abort();
      } catch {
        /* 忽略 */
      }
      this.pollAbort = null;
    }
    this.pollBusy = false;
  }

  private schedulePoll(jobId: string, gen: number, delay: number): void {
    if (!this.attached) return;
    if (this.pollTimer !== null) window.clearTimeout(this.pollTimer);
    this.pollTimer = window.setTimeout(() => {
      this.pollTimer = null;
      void this.pollOnce(jobId, gen);
    }, delay);
  }

  private async pollOnce(jobId: string, gen: number): Promise<void> {
    if (!this.attached || gen !== this.jobGen) return;
    const active = this.state.active;
    if (!active || active.jobId !== jobId) return;
    if (this.pollBusy) {
      this.schedulePoll(jobId, gen, 100);
      return;
    }
    this.pollBusy = true;
    const token = this.pollToken;
    const controller = new AbortController();
    this.pollAbort = controller;
    let job: Job;
    try {
      job = await getJob(jobId, { signal: controller.signal });
    } catch (err) {
      if (token !== this.pollToken) return;
      this.pollBusy = false;
      if (this.pollAbort === controller) this.pollAbort = null;
      if (!this.attached || gen !== this.jobGen) return;
      const stillActive = this.state.active;
      if (!stillActive || stillActive.jobId !== jobId) return;
      if (err instanceof ApiError && (err.code === 'ABORTED' || err.code === 'TIMEOUT')) {
        this.schedulePoll(jobId, gen, 300);
        return;
      }
      if (err instanceof ApiError && err.code === 'JOB_NOT_FOUND') {
        this.failActive('任务不存在或已被服务清理，请重新运行', stillActive.mode);
        return;
      }
      const failures = stillActive.failures + 1;
      if (failures >= 4) {
        this.failActive(`无法获取任务状态：${errorMessage(err)}`, stillActive.mode);
        return;
      }
      this.patch({ active: { ...stillActive, failures } });
      this.schedulePoll(jobId, gen, 450);
      return;
    }
    if (token !== this.pollToken) return;
    this.pollBusy = false;
    if (this.pollAbort === controller) this.pollAbort = null;
    if (!this.attached || gen !== this.jobGen) return;
    const cur = this.state.active;
    if (!cur || cur.jobId !== jobId) return;
    this.applyJobSnapshot(job, gen);
  }

  private applyJobSnapshot(job: Job, gen: number): void {
    const active = this.state.active;
    if (!active || active.jobId !== job.id) return;
    const phases: Phase[] = job.phases && job.phases.length > 0 ? job.phases : active.phases;
    const trace: TraceEntry[] = job.trace && job.trace.length > 0 ? job.trace : active.trace;
    const progress: JobProgress | null = job.progress ?? active.progress;
    const elapsed =
      typeof job.elapsedMs === 'number' && Number.isFinite(job.elapsedMs)
        ? job.elapsedMs
        : progress?.elapsedMs ?? Date.now() - active.startedAt;

    let samples = active.samples;
    let liveState = active.liveState;
    let liveKey = active.liveKey;
    let liveMetaKey = active.liveMetaKey;

    if (job.progress) {
      const pct = extractDensityPct(job.progress);
      if (pct !== null) {
        // 时间轴用墙钟（任务开始至今）：引擎 progress 稀疏时仍能每 ~400ms 定期采样
        const t = Math.max(0, Math.round(Date.now() - active.startedAt));
        samples = pushDensitySample(samples, t, pct, job.progress.phase);
      }
      const candidate = pickProgressDisplay(job.progress);
      if (candidate) {
        const key = displaySignature(candidate);
        // HUD 用短阶段名，右侧面板保留完整阶段名（避免标题/徽标在 1280 宽度下被截断）
        const shortPhase = livePhaseShortLabel(job.progress.phase, active.kind);
        const title = `推理进行中 · ${shortPhase}`;
        const caption = buildProgressCaption(job.progress, active.kind);
        const badge = { label: `LIVE · ${shortPhase}`, tone: 'neutral' as const };
        const legend = legendForPieces(candidate.pieces, active.tileNames);
        if (liveState && key === liveKey) {
          liveState = { ...liveState, title, caption, badge, legend };
        } else {
          liveState = {
            display: candidate,
            title,
            caption,
            badge,
            legend,
            step: null,
            highlight: null,
            dimOthers: false,
          };
          liveKey = key;
        }
        liveMetaKey = `${title}|${caption}|${badge.label}|${legendSignature(legend)}`;
      }
    }

    const next: ActiveJob = {
      ...active,
      status: 'running',
      phases,
      trace,
      progress,
      elapsedMs: elapsed,
      samples,
      liveState,
      liveKey,
      liveMetaKey,
      failures: 0,
    };
    this.patch({ active: next });

    if (job.status === 'done') {
      this.finalizeJob(job, gen);
      return;
    }
    if (job.status === 'error' || job.status === 'timeout') {
      const base = job.error?.message?.trim();
      const message =
        base && base.length > 0
          ? base
          : job.status === 'timeout'
            ? '内核超出时间预算被终止'
            : '内核返回错误';
      if (job.status === 'timeout') {
        this.settleWithoutResult(
          next,
          { type: 'timeout', message: `推理超时：${message}`, detail: job.error?.stderrTail, at: Date.now() },
          `推理超时：${message}`,
          'warning',
        );
      } else {
        this.failActive(message, next.mode);
      }
      return;
    }
    if (job.status === 'cancelled') {
      this.settleWithoutResult(
        next,
        { type: 'cancelled', message: '任务已在服务端取消；轮询已停止，可重新运行。', at: Date.now() },
        '推理已取消',
        'info',
      );
      return;
    }
    this.applyLiveToViewport(next, gen);
    this.schedulePoll(job.id, gen, 200);
  }

  private applyLiveToViewport(active: ActiveJob, gen: number): void {
    if (gen !== this.jobGen) return;
    if (!active.liveState || !active.liveKey) return;
    if (this.state.replay) return;
    const ws = workspaceStore.getState();
    if (ws.mode !== active.mode) {
      this.liveShowing = false;
      return;
    }
    if (!this.liveViewAllowed) return;
    if (!this.liveShowing || active.liveKey !== this.lastLiveKeyShown) {
      workspaceStore.showDisplay(active.liveState, 'live');
      this.liveShowing = true;
      this.lastLiveKeyShown = active.liveKey;
      this.lastLiveMetaShown = active.liveMetaKey;
      return;
    }
    if (active.liveMetaKey !== this.lastLiveMetaShown) {
      // 仅文案/徽标/图例变化：不替换 display 引用，避免 3D 重建
      workspaceStore.updateDisplay({
        title: active.liveState.title,
        caption: active.liveState.caption,
        badge: active.liveState.badge,
        legend: active.liveState.legend,
      });
      this.lastLiveMetaShown = active.liveMetaKey;
    }
  }

  private finalizeJob(job: Job, gen: number): void {
    if (gen !== this.jobGen) return;
    const active = this.state.active;
    if (!active || active.jobId !== job.id) return;
    const result = job.result;
    if (!result) {
      this.failActive('任务已完成，但服务端未返回结果', active.mode);
      return;
    }
    const mode = active.mode;
    const displayState = buildResultDisplayState(result, active.tileNames);
    const finalPct = resultDensityPct(result);
    const samples = pushFinalSample(
      active.samples,
      result.elapsedMs ?? job.elapsedMs ?? active.elapsedMs,
      finalPct,
      'finalize',
    );
    const phases = result.phases && result.phases.length > 0 ? result.phases : active.phases;
    const trace = result.trace && result.trace.length > 0 ? result.trace : active.trace;
    const modeResult: ModeResult = {
      mode,
      kind: active.kind,
      result,
      displayState,
      samples,
      phases,
      trace,
      finishedAt: Date.now(),
      elapsedMs: result.elapsedMs ?? job.elapsedMs ?? active.elapsedMs,
      signature: active.signature,
      tileNames: active.tileNames,
    };
    this.jobGen += 1;
    this.stopPolling();
    const results = { ...this.state.results, [mode]: modeResult };
    const backups = { ...this.state.backups };
    delete backups[mode];
    const notices = { ...this.state.notices };
    delete notices[mode];
    this.patch({ active: null, results, backups, notices });
    this.liveShowing = false;
    this.lastLiveKeyShown = '';
    this.lastLiveMetaShown = '';
    if (workspaceStore.getState().mode === mode) {
      if (displayState) workspaceStore.showDisplay(displayState, 'result');
      else workspaceStore.clearDisplay();
    }
    const tone = result.verdict.tone;
    workspaceStore.pushToast(
      `推理完成 · ${result.verdict.title}`,
      tone === 'success' ? 'success' : tone === 'danger' ? 'warning' : 'info',
    );
  }

  /* ---------------------------- 回放 ---------------------------- */

  private clearReplayTimer(): void {
    if (this.replayTimer !== null) {
      window.clearTimeout(this.replayTimer);
      this.replayTimer = null;
    }
  }

  private baseReplayInterval(): number {
    const speed = this.state.replay?.speed ?? 1;
    return Math.max(30, Math.round(REPLAY_BASE_INTERVAL_MS / speed));
  }

  private scheduleReplay(delayMs: number): void {
    this.clearReplayTimer();
    if (!this.attached) return;
    this.replayTimer = window.setTimeout(this.onReplayTimer, Math.max(10, Math.round(delayMs)));
  }

  private onReplayTimer = (): void => {
    this.replayTimer = null;
    const replay = this.state.replay;
    if (!replay || !replay.playing) return;
    const total = replay.base.display.pieces.length;
    if (replay.step >= total) {
      if (replay.loop) {
        this.applyReplayStep(0, { playing: true });
        this.scheduleReplay(this.baseReplayInterval());
      } else {
        this.patch({ replay: { ...replay, playing: false, ended: true } });
      }
      return;
    }
    const next = replay.step + 1;
    if (next >= total) {
      if (replay.loop) {
        this.applyReplayStep(next, { playing: true });
        this.scheduleReplay(REPLAY_LOOP_HOLD_MS / replay.speed);
      } else {
        this.applyReplayStep(next, { playing: false });
      }
    } else {
      this.applyReplayStep(next, { playing: true });
      this.scheduleReplay(this.baseReplayInterval());
    }
  };

  private applyReplayStep(step: number, opts: { playing?: boolean } = {}): void {
    const replay = this.state.replay;
    if (!replay) return;
    const total = replay.base.display.pieces.length;
    const next = Math.max(0, Math.min(total, Math.round(step)));
    const playing = opts.playing ?? replay.playing;
    const ended = next >= total && !playing && !replay.loop;
    this.patch({ replay: { ...replay, step: next, playing, ended } });
    workspaceStore.updateDisplay({
      step: next,
      highlight: next > 0 ? next - 1 : null,
      dimOthers: true,
    });
  }

  /** 进入回放：暂停在 step=0，显示空盒/线框，导演台挂载。 */
  enterReplay(): void {
    const ws = workspaceStore.getState();
    const mode = ws.mode;
    const active = this.state.active;
    if (active && active.mode === mode) {
      workspaceStore.pushToast('推理进行中，完成后即可回放构造', 'info');
      return;
    }
    const meta = this.state.results[mode];
    const base = meta?.displayState;
    if (!meta || !base || base.display.pieces.length === 0) {
      workspaceStore.pushToast('暂无可回放的构造（需要至少一块骨牌）', 'warning');
      return;
    }
    this.clearReplayTimer();
    // 回放开始：清掉残留 toast（例如“推理完成…”），避免遮挡导演台
    for (const toast of [...workspaceStore.getState().toasts]) workspaceStore.dismissToast(toast.id);
    const replay: ReplayState = {
      mode,
      base,
      pieceCount: base.display.pieces.length,
      typeNames: resultTileNames(meta.result, meta.tileNames),
      step: 0,
      playing: false,
      speed: 1,
      loop: false,
      ended: false,
    };
    this.patch({ replay });
    workspaceStore.showDisplay({ ...base, step: 0, highlight: null, dimOthers: true }, 'replay');
  }

  private exitReplayInternal(restore: boolean): void {
    const replay = this.state.replay;
    if (!replay) return;
    this.clearReplayTimer();
    this.patch({ replay: null });
    const mode = workspaceStore.getState().mode;
    if (mode !== replay.mode) return;
    if (!restore) {
      // 仍在当前模式（例如用户切到建模视图）：清除 step 截断 / 高亮 / 压暗，保持当前视图
      workspaceStore.updateDisplay({ step: null, highlight: null, dimOthers: false });
      return;
    }
    const meta = this.state.results[replay.mode];
    if (meta?.displayState) workspaceStore.showDisplay(meta.displayState, 'result');
    else if (this.state.active && this.state.active.mode === replay.mode) this.applyModeView(replay.mode);
    else workspaceStore.clearDisplay();
  }

  /** 公开退出回放：恢复该模式结果的静态构造（或编辑视图）。 */
  replayExit(): void {
    this.exitReplayInternal(true);
  }

  replayToggle(): void {
    const replay = this.state.replay;
    if (!replay) return;
    if (replay.playing) {
      this.clearReplayTimer();
      const total = replay.base.display.pieces.length;
      this.patch({
        replay: { ...replay, playing: false, ended: replay.step >= total && !replay.loop },
      });
      return;
    }
    const total = replay.base.display.pieces.length;
    const fromEnd = replay.step >= total;
    const startStep = fromEnd ? 0 : replay.step;
    this.applyReplayStep(startStep, { playing: true });
    this.scheduleReplay(this.baseReplayInterval());
  }

  replayStepBy(delta: number): void {
    const replay = this.state.replay;
    if (!replay) return;
    this.clearReplayTimer();
    this.applyReplayStep(replay.step + delta, { playing: false });
  }

  replayScrub(step: number): void {
    const replay = this.state.replay;
    if (!replay) return;
    this.clearReplayTimer();
    this.applyReplayStep(step, { playing: false });
  }

  replaySetSpeed(speed: ReplaySpeed): void {
    const replay = this.state.replay;
    if (!replay || replay.speed === speed) return;
    this.patch({ replay: { ...replay, speed } });
    if (!replay.playing) return;
    const total = replay.base.display.pieces.length;
    // 速度切换立即生效：按新速度重排定时器
    if (replay.step >= total) this.scheduleReplay(REPLAY_LOOP_HOLD_MS / speed);
    else this.scheduleReplay(REPLAY_BASE_INTERVAL_MS / speed);
  }

  replayToggleLoop(): void {
    const replay = this.state.replay;
    if (!replay) return;
    const loop = !replay.loop;
    const total = replay.base.display.pieces.length;
    const ended = replay.step >= total && !replay.playing && !loop;
    this.patch({ replay: { ...replay, loop, ended } });
  }

  replayRestart(): void {
    const replay = this.state.replay;
    if (!replay) return;
    this.clearReplayTimer();
    this.applyReplayStep(0, { playing: true });
    this.scheduleReplay(this.baseReplayInterval());
  }
}

export const researchStore = new ResearchStore();

const subscribe = researchStore.subscribe;
const getSnapshot = researchStore.getState;

/** 订阅研究 store 的 React Hook。 */
export function useResearch(): ResearchState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** 供组件判断“某模式当前是否有可回放构造”。 */
export function replayAvailability(state: ResearchState, mode: ResearchMode): { available: boolean; reason: string | null; pieceCount: number } {
  const meta = state.results[mode];
  const active = state.active;
  if (active && active.mode === mode) {
    return { available: false, reason: '推理进行中，完成后即可回放', pieceCount: 0 };
  }
  if (!meta) return { available: false, reason: '完成一次推理后即可回放构造', pieceCount: 0 };
  if (!meta.displayState) return { available: false, reason: '本次结果没有可用的三维构造（无可用密度构造）', pieceCount: 0 };
  const count = meta.displayState.display.pieces.length;
  if (count === 0) return { available: false, reason: '本次结果未放置任何骨牌（空构造）', pieceCount: 0 };
  return { available: true, reason: null, pieceCount: count };
}
