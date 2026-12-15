/**
 * 工作区共享状态（外部 store + useSyncExternalStore）。
 *
 * 设计目标：
 * - T6（研究面板/回放）与编辑器/3D 视口共享同一份 mode / currentTile / roster / view / display。
 * - 所有动作都是 workspaceStore 的方法（可在 React 事件与异步轮询回调中直接调用）。
 * - 订阅方式：`const s = useWorkspace()`（整份状态）或 `workspaceStore.getState()`（非 React 场景）。
 *
 * 关键集成面（详见 web/INTEGRATION.md）：
 *   setMode(mode) / showDisplay(displayState, view?) / updateDisplay(patch) / setView(view)
 *   setReplayStep(step) / exitToEdit() / clearDisplay() / pushToast(message, tone?) / requestReframe(reset?)
 * 编辑面：loadPreset / loadTilePayload / addCube / removeCube / undo / redo / clearTile /
 *         rotateTile / mirrorTile / normalizeTile / setTool / toggleKeyboardMode / cursor 相关 /
 *         roster 相关 / myTiles 相关。
 */
import { useSyncExternalStore } from 'react';
import type {
  DisplayState,
  EditorTile,
  EditorTool,
  MyTile,
  PresetDef,
  ResearchMode,
  RosterEntry,
  TileSnapshot,
  ToastItem,
  Vec3,
  ViewMode,
  WorkspaceState,
} from '../types';
import {
  HISTORY_LIMIT,
  checkAdd,
  checkRemove,
  computeTileStats,
  defaultCursor,
  isIntegerVec,
  mirrorCubes,
  normalizeCubes,
  rotateCubes,
  sameVec,
  validateCubes,
  vecEq,
  type Axis,
} from '../lib/polycube';
import { BOOTSTRAP_DEFAULT, DEFAULT_PRESET_ID, fetchPresets } from '../lib/presets';
import { loadMyTiles, newMyTileId, saveMyTiles } from '../lib/storage';

export const ROSTER_LIMIT = 4;
export const MAX_CURSOR_XY = 32;
export const MIN_CURSOR_XY = -24;
export const MAX_CURSOR_Z = 40;
export const MIN_CURSOR_Z = -8;

const DEFAULT_CUBES = normalizeCubes(BOOTSTRAP_DEFAULT.cubes);

function makeInitialState(): WorkspaceState {
  const myTiles = loadMyTiles();
  const tile: EditorTile = {
    name: BOOTSTRAP_DEFAULT.name,
    cubes: DEFAULT_CUBES,
    presetId: BOOTSTRAP_DEFAULT.id,
    customId: null,
    dirty: false,
  };
  const stats = computeTileStats(DEFAULT_CUBES);
  return {
    mode: 'infinite',
    view: 'edit',
    tile,
    stats,
    editTool: 'add',
    keyboardMode: false,
    cursor: defaultCursor(DEFAULT_CUBES),
    history: { past: [], future: [] },
    roster: [],
    rosterCounter: 0,
    myTiles,
    presets: [],
    presetsStatus: 'loading',
    presetsError: null,
    display: null,
    resultStale: false,
    camera: { nonce: 0, mode: 'reset' },
    toasts: [],
    toastCounter: 0,
    leftCollapsed: false,
    helpOpen: false,
  };
}

function snapshotOf(tile: EditorTile): TileSnapshot {
  return {
    cubes: tile.cubes,
    name: tile.name,
    presetId: tile.presetId,
    customId: tile.customId,
    dirty: tile.dirty,
  };
}

function tileFromSnapshot(snap: TileSnapshot): EditorTile {
  return {
    cubes: snap.cubes,
    name: snap.name,
    presetId: snap.presetId,
    customId: snap.customId,
    dirty: snap.dirty,
  };
}

function clampCursor(cell: Vec3): Vec3 {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
  return [
    clamp(cell[0], MIN_CURSOR_XY, MAX_CURSOR_XY),
    clamp(cell[1], MIN_CURSOR_XY, MAX_CURSOR_XY),
    clamp(cell[2], MIN_CURSOR_Z, MAX_CURSOR_Z),
  ];
}

function topmostCube(cubes: readonly Vec3[]): Vec3 | null {
  if (cubes.length === 0) return null;
  let best = cubes[0];
  for (const c of cubes) {
    if (c[2] > best[2] || (c[2] === best[2] && (c[1] > best[1] || (c[1] === best[1] && c[0] > best[0])))) {
      best = c;
    }
  }
  return [best[0], best[1], best[2]];
}

function keyboardCursorFor(cubes: readonly Vec3[], tool: EditorTool): Vec3 {
  if (tool === 'delete') {
    return topmostCube(cubes) ?? defaultCursor(cubes);
  }
  return defaultCursor(cubes);
}

function clampStep(display: DisplayState, step: number | null | undefined): number | null {
  const total = display.display.pieces.length;
  if (step === null || step === undefined) return step ?? null;
  const n = Math.round(step);
  return Math.max(0, Math.min(total, n));
}

interface TileChangeOptions {
  cursor?: Vec3 | null;
  reframe?: 'fit' | 'reset' | null;
  record?: boolean;
  toast?: { message: string; tone: ToastItem['tone'] };
  /** 不切回编辑视图（用于 hydrate 等） */
  keepView?: boolean;
  /** 不把结果标记为过期（用于仅元数据变化） */
  keepFresh?: boolean;
}

export interface LoadTilePayload {
  name: string;
  cubes: readonly Vec3[];
  presetId?: string | null;
  customId?: string | null;
  dirty?: boolean;
}

class WorkspaceStore {
  private state: WorkspaceState = makeInitialState();
  private listeners = new Set<() => void>();
  /** 默认引导骨牌尚未被用户动作替换时，预设加载完成后同步为服务端版本。 */
  private pristineDefault = true;
  private presetsInFlight = false;

  /* ---------------------------- store 原语 ---------------------------- */

  getState = (): WorkspaceState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private commit(next: WorkspaceState): void {
    this.state = next;
    for (const listener of [...this.listeners]) listener();
  }

  private patch(partial: Partial<WorkspaceState>): void {
    this.commit({ ...this.state, ...partial });
  }

  private appendToast(s: WorkspaceState, message: string, tone: ToastItem['tone'] = 'info'): WorkspaceState {
    const id = s.toastCounter + 1;
    return {
      ...s,
      toastCounter: id,
      toasts: [...s.toasts.slice(-2), { id, message, tone }],
    };
  }

  pushToast = (message: string, tone: ToastItem['tone'] = 'info'): void => {
    this.commit(this.appendToast(this.state, message, tone));
  };

  dismissToast = (id: number): void => {
    const s = this.state;
    if (!s.toasts.some((t) => t.id === id)) return;
    this.patch({ toasts: s.toasts.filter((t) => t.id !== id) });
  };

  /* ---------------------------- UI 壳层 ---------------------------- */

  setMode = (mode: ResearchMode): void => {
    if (this.state.mode === mode) return;
    this.patch({ mode });
  };

  toggleLeftCollapsed = (force?: boolean): void => {
    this.patch({ leftCollapsed: force ?? !this.state.leftCollapsed });
  };

  openHelp = (): void => {
    this.patch({ helpOpen: true });
  };

  closeHelp = (): void => {
    this.patch({ helpOpen: false });
  };

  requestReframe = (reset = false): void => {
    const s = this.state;
    this.patch({ camera: { nonce: s.camera.nonce + 1, mode: reset ? 'reset' : 'fit' } });
  };

  /* ------------------------- T6 展示 / 视图接口 ------------------------- */

  /** 展示结果/进度/回放数据；view 默认 'result'。 */
  showDisplay = (display: DisplayState, view: ViewMode = 'result'): void => {
    const next: DisplayState = {
      ...display,
      step: clampStep(display, display.step),
      highlight: display.highlight ?? null,
    };
    const safeView: ViewMode = view === 'edit' ? 'result' : view;
    this.patch({ display: next, view: safeView, resultStale: false, helpOpen: false });
  };

  /** 局部更新展示数据（实时进度、回放步数、徽标切换等）；不改变 view。 */
  updateDisplay = (patch: Partial<DisplayState>): void => {
    const s = this.state;
    if (!s.display) return;
    const merged: DisplayState = { ...s.display, ...patch };
    if (patch.step !== undefined) merged.step = clampStep(merged, patch.step);
    if (patch.highlight !== undefined) merged.highlight = patch.highlight;
    this.patch({ display: merged });
  };

  /** 回放步数：仅显示前 step 块（0..pieces.length）。 */
  setReplayStep = (step: number | null): void => {
    const s = this.state;
    if (!s.display) return;
    this.patch({ display: { ...s.display, step: clampStep(s.display, step) } });
  };

  /** 切换视图：edit / live / result / replay；非 edit 需要已有 display。 */
  setView = (view: ViewMode): void => {
    if (view === 'edit') {
      this.patch({ view: 'edit' });
      return;
    }
    if (!this.state.display) return;
    if (this.state.view === view) return;
    this.patch({ view });
  };

  exitToEdit = (): void => {
    if (this.state.view !== 'edit') this.patch({ view: 'edit' });
  };

  clearDisplay = (): void => {
    this.patch({ display: null, view: 'edit', resultStale: false });
  };

  /* ---------------------------- 编辑器：基础 ---------------------------- */

  private withTileChange(s: WorkspaceState, tile: EditorTile, opts: TileChangeOptions = {}): WorkspaceState {
    const stats = computeTileStats(tile.cubes);
    let past = s.history.past;
    let future = s.history.future;
    if (opts.record !== false) {
      past = [...past, snapshotOf(s.tile)];
      if (past.length > HISTORY_LIMIT) past = past.slice(past.length - HISTORY_LIMIT);
      future = [];
    }
    let next: WorkspaceState = {
      ...s,
      tile,
      stats,
      history: { past, future },
      cursor: opts.cursor ?? s.cursor,
      view: opts.keepView ? s.view : 'edit',
      camera: opts.reframe ? { nonce: s.camera.nonce + 1, mode: opts.reframe } : s.camera,
      resultStale: !opts.keepFresh && s.display ? true : s.resultStale,
    };
    if (opts.toast) {
      next = this.appendToast(next, opts.toast.message, opts.toast.tone);
    }
    return next;
  }

  private loadTileInternal(payload: LoadTilePayload, opts: { reframe?: 'fit' | 'reset'; record?: boolean; sourceLabel?: string } = {}): boolean {
    const s = this.state;
    const check = validateCubes(payload.cubes);
    if (!check.valid) {
      this.pushToast(check.error ?? '骨牌不合法', 'warning');
      return false;
    }
    const cubes = normalizeCubes(payload.cubes);
    const name = (payload.name || '未命名骨牌').trim().slice(0, 60) || '未命名骨牌';
    const presetId = payload.presetId ?? null;
    const customId = payload.customId ?? null;
    const dirty = payload.dirty ?? false;
    const sameContent =
      vecEq(s.tile.cubes, cubes) &&
      s.tile.name === name &&
      s.tile.presetId === presetId &&
      s.tile.customId === customId &&
      s.tile.dirty === dirty;
    if (sameContent) {
      if (s.view !== 'edit') this.patch({ view: 'edit' });
      return true;
    }
    const tile: EditorTile = { name, cubes, presetId, customId, dirty };
    this.pristineDefault = false;
    this.commit(
      this.withTileChange(s, tile, {
        cursor: defaultCursor(cubes),
        reframe: opts.reframe ?? 'reset',
        record: opts.record ?? true,
      }),
    );
    return true;
  }

  /** 载入预设（自动规范化、取景复位、记录历史）。 */
  loadPreset = (preset: PresetDef): void => {
    const cubes = normalizeCubes(preset.cubes);
    const s = this.state;
    const same =
      s.tile.presetId === preset.id &&
      !s.tile.dirty &&
      s.tile.customId === null &&
      vecEq(normalizeCubes(s.tile.cubes), cubes);
    if (same) {
      if (s.view !== 'edit') this.patch({ view: 'edit' });
      return;
    }
    const tile: EditorTile = {
      name: preset.name,
      cubes,
      presetId: preset.id,
      customId: null,
      dirty: false,
    };
    this.pristineDefault = false;
    this.commit(this.withTileChange(s, tile, { cursor: defaultCursor(cubes), reframe: 'reset', record: true }));
  };

  /** 通用载入（导入、我的骨牌、牌组条目等）。默认规范化并复位取景。 */
  loadTilePayload = (payload: LoadTilePayload, opts: { reframe?: 'fit' | 'reset'; record?: boolean } = {}): boolean => {
    return this.loadTileInternal(payload, { reframe: opts.reframe ?? 'reset', record: opts.record ?? true });
  };

  /** 当前骨牌加入编辑历史并返回是否成功（键盘/鼠标搭建统一走这里，保证校验一致）。 */
  addCube = (cell: Vec3): boolean => {
    const s = this.state;
    if (!isIntegerVec(cell)) {
      this.pushToast('坐标必须为整数', 'warning');
      return false;
    }
    const check = checkAdd(s.tile.cubes, cell);
    if (!check.ok) {
      this.pushToast(check.reason ?? '无法在此添加方块', 'warning');
      return false;
    }
    const tile: EditorTile = {
      ...s.tile,
      cubes: [...s.tile.cubes, [cell[0], cell[1], cell[2]]],
      dirty: true,
    };
    this.pristineDefault = false;
    this.commit(this.withTileChange(s, tile, { cursor: s.cursor, record: true }));
    return true;
  };

  removeCube = (cell: Vec3): boolean => {
    const s = this.state;
    const check = checkRemove(s.tile.cubes, cell);
    if (!check.ok) {
      this.pushToast(check.reason ?? '无法删除该方块', 'warning');
      return false;
    }
    const tile: EditorTile = {
      ...s.tile,
      cubes: s.tile.cubes.filter((c) => !sameVec(c, cell)),
      dirty: true,
    };
    this.pristineDefault = false;
    this.commit(this.withTileChange(s, tile, { cursor: s.cursor, record: true }));
    return true;
  };

  clearTile = (): void => {
    const s = this.state;
    if (s.tile.cubes.length === 0) {
      this.pushToast('画布已经是空的', 'info');
      return;
    }
    this.pristineDefault = false;
    this.commit(
      this.withTileChange(
        s,
        { name: s.tile.name, cubes: [], presetId: null, customId: null, dirty: true },
        {
          cursor: [0, 0, 0],
          reframe: 'fit',
          record: true,
          toast: { message: '已清空画布，可用撤销恢复', tone: 'info' },
        },
      ),
    );
  };

  /** 新建空白骨牌（清空并重置名称/来源；可撤销）。 */
  newBlankTile = (): void => {
    const s = this.state;
    if (s.tile.cubes.length === 0 && s.tile.name === '未命名骨牌' && s.tile.presetId === null && s.tile.customId === null) {
      this.pushToast('已经是空白骨牌', 'info');
      return;
    }
    this.pristineDefault = false;
    this.commit(
      this.withTileChange(
        s,
        { name: '未命名骨牌', cubes: [], presetId: null, customId: null, dirty: true },
        {
          cursor: [0, 0, 0],
          reframe: 'reset',
          record: true,
          toast: { message: '已新建空白骨牌', tone: 'info' },
          keepFresh: false,
        },
      ),
    );
  };

  /* ---------------------------- 历史 ---------------------------- */

  undo = (): void => {
    const s = this.state;
    if (s.history.past.length === 0) {
      this.pushToast('没有可撤销的操作', 'info');
      return;
    }
    const prev = s.history.past[s.history.past.length - 1];
    const past = s.history.past.slice(0, -1);
    const future = [...s.history.future, snapshotOf(s.tile)];
    if (future.length > HISTORY_LIMIT) future.shift();
    const tile = tileFromSnapshot(prev);
    const occupied = tile.cubes.some((c) => sameVec(c, s.cursor));
    const cursor = occupied || !isIntegerVec(s.cursor) ? defaultCursor(tile.cubes) : s.cursor;
    this.commit({
      ...s,
      tile,
      stats: computeTileStats(tile.cubes),
      history: { past, future },
      cursor,
      view: 'edit',
      resultStale: s.display ? true : s.resultStale,
    });
  };

  redo = (): void => {
    const s = this.state;
    if (s.history.future.length === 0) {
      this.pushToast('没有可重做的操作', 'info');
      return;
    }
    const next = s.history.future[s.history.future.length - 1];
    const future = s.history.future.slice(0, -1);
    const past = [...s.history.past, snapshotOf(s.tile)];
    if (past.length > HISTORY_LIMIT) past.shift();
    const tile = tileFromSnapshot(next);
    const occupied = tile.cubes.some((c) => sameVec(c, s.cursor));
    const cursor = occupied || !isIntegerVec(s.cursor) ? defaultCursor(tile.cubes) : s.cursor;
    this.commit({
      ...s,
      tile,
      stats: computeTileStats(tile.cubes),
      history: { past, future },
      cursor,
      view: 'edit',
      resultStale: s.display ? true : s.resultStale,
    });
  };

  /* ---------------------------- 整块变换 ---------------------------- */

  private transformTile(kind: 'rotate' | 'mirror' | 'normalize', axis: Axis = 'x'): void {
    const s = this.state;
    if (s.tile.cubes.length === 0) {
      this.pushToast('当前骨牌为空，无法变换', 'warning');
      return;
    }
    let cubes: Vec3[];
    if (kind === 'rotate') cubes = rotateCubes(s.tile.cubes, axis);
    else if (kind === 'mirror') cubes = mirrorCubes(s.tile.cubes, axis);
    else cubes = normalizeCubes(s.tile.cubes);
    if (vecEq(cubes, normalizeCubes(s.tile.cubes)) && kind === 'normalize') {
      // 仅坐标对齐：仍然记录一次居中以保持反馈
      this.pushToast('已是规范化坐标（最小角对齐原点）', 'info');
    }
    const tile: EditorTile = { ...s.tile, cubes, dirty: true };
    this.pristineDefault = false;
    this.commit(
      this.withTileChange(s, tile, {
        cursor: defaultCursor(cubes),
        reframe: 'fit',
        record: true,
      }),
    );
  }

  rotateTile = (axis: Axis): void => {
    this.transformTile('rotate', axis);
  };

  mirrorTile = (axis: Axis): void => {
    this.transformTile('mirror', axis);
  };

  normalizeTile = (): void => {
    this.transformTile('normalize');
  };

  /* ---------------------------- 工具 / 键盘光标 ---------------------------- */

  setTool = (tool: EditorTool): void => {
    if (this.state.editTool === tool) return;
    this.patch({ editTool: tool });
  };

  toggleKeyboardMode = (force?: boolean): void => {
    const s = this.state;
    const next = force ?? !s.keyboardMode;
    if (next === s.keyboardMode) return;
    if (!next) {
      this.patch({ keyboardMode: false });
      return;
    }
    let cursor = s.cursor;
    const onCube = s.tile.cubes.some((c) => sameVec(c, s.cursor));
    if (s.editTool === 'delete') {
      if (!onCube) cursor = keyboardCursorFor(s.tile.cubes, 'delete');
    } else if (onCube || !checkAdd(s.tile.cubes, s.cursor).ok) {
      cursor = keyboardCursorFor(s.tile.cubes, s.editTool);
    }
    this.pristineDefault = false;
    this.patch({ keyboardMode: true, cursor, view: 'edit' });
  };

  setCursor = (cell: Vec3): void => {
    if (!isIntegerVec(cell)) return;
    const cursor = clampCursor(cell);
    const s = this.state;
    if (sameVec(cursor, s.cursor)) return;
    this.patch({ cursor });
  };

  moveCursor = (dx: number, dy: number, dz: number): void => {
    const s = this.state;
    const cursor = clampCursor([s.cursor[0] + dx, s.cursor[1] + dy, s.cursor[2] + dz]);
    if (sameVec(cursor, s.cursor)) return;
    this.patch({ cursor });
  };

  setLayer = (z: number): void => {
    const s = this.state;
    const layer = clampCursor([s.cursor[0], s.cursor[1], Math.round(z)]);
    if (sameVec(layer, s.cursor)) return;
    this.patch({ cursor: [s.cursor[0], s.cursor[1], layer[2]] });
  };

  stepLayer = (delta: number): void => {
    this.setLayer(this.state.cursor[2] + delta);
  };

  /** 键盘回车/空格：在当前光标添加方块。 */
  addAtCursor = (): boolean => {
    return this.addCube(this.state.cursor);
  };

  /** 键盘 Delete/Backspace：删除光标处方块。 */
  removeAtCursor = (): boolean => {
    return this.removeCube(this.state.cursor);
  };

  /* ---------------------------- 组合牌组 ---------------------------- */

  addRosterEntry = (input: { name: string; cubes: readonly Vec3[]; source: RosterEntry['source']; sourceId?: string }): boolean => {
    const s = this.state;
    const check = validateCubes(input.cubes);
    if (!check.valid) {
      this.pushToast(check.error ?? '骨牌不合法，无法加入牌组', 'warning');
      return false;
    }
    const cubes = normalizeCubes(input.cubes);
    if (s.roster.length >= ROSTER_LIMIT) {
      this.pushToast(`组合牌组最多 ${ROSTER_LIMIT} 种骨牌，请先移除一种`, 'warning');
      return false;
    }
    const duplicate = s.roster.some((r) => vecEq(r.cubes, cubes));
    if (duplicate) {
      this.pushToast('牌组中已有相同形状的骨牌', 'info');
      return false;
    }
    const stats = computeTileStats(cubes);
    const name = (input.name || '未命名骨牌').trim().slice(0, 40) || '未命名骨牌';
    const entry: RosterEntry = {
      uid: `roster-${s.rosterCounter + 1}`,
      name,
      cubes,
      n: cubes.length,
      freeId: stats.freeId,
      source: input.source,
      sourceId: input.sourceId,
    };
    const next = this.appendToast(
      { ...s, roster: [...s.roster, entry], rosterCounter: s.rosterCounter + 1 },
      `已加入组合牌组：${name}（${cubes.length} 联）`,
      'success',
    );
    this.commit(next);
    return true;
  };

  addCurrentToRoster = (): boolean => {
    const s = this.state;
    if (!s.stats.valid) {
      this.pushToast('当前骨牌为空或不合法，无法加入牌组', 'warning');
      return false;
    }
    const source: RosterEntry['source'] = s.tile.presetId && !s.tile.dirty ? 'preset' : s.tile.customId ? 'custom' : 'current';
    const sourceId = source === 'preset' ? s.tile.presetId ?? undefined : source === 'custom' ? s.tile.customId ?? undefined : undefined;
    return this.addRosterEntry({ name: s.tile.name, cubes: normalizeCubes(s.tile.cubes), source, sourceId });
  };

  addPresetToRoster = (preset: PresetDef): boolean => {
    return this.addRosterEntry({ name: preset.name, cubes: preset.cubes, source: 'preset', sourceId: preset.id });
  };

  addMyTileToRoster = (tile: MyTile): boolean => {
    return this.addRosterEntry({ name: tile.name, cubes: tile.cubes, source: 'custom', sourceId: tile.id });
  };

  removeRosterEntry = (uid: string): void => {
    const s = this.state;
    const entry = s.roster.find((r) => r.uid === uid);
    if (!entry) return;
    const next = this.appendToast({ ...s, roster: s.roster.filter((r) => r.uid !== uid) }, `已移除：${entry.name}`, 'info');
    this.commit(next);
  };

  loadRosterEntry = (uid: string): boolean => {
    const entry = this.state.roster.find((r) => r.uid === uid);
    if (!entry) {
      this.pushToast('牌组条目不存在', 'warning');
      return false;
    }
    return this.loadTileInternal(
      {
        name: entry.name,
        cubes: entry.cubes,
        presetId: entry.source === 'preset' ? entry.sourceId ?? null : null,
        customId: entry.source === 'custom' ? entry.sourceId ?? null : null,
        dirty: false,
      },
      { reframe: 'reset', record: true },
    );
  };

  /** 一键加入入门推荐牌组（P 五连方柱 + U 五连方柱；若缺失则挑两个 10/11 联预设）。 */
  useRecommendedRoster = (): void => {
    const presets = this.state.presets;
    if (presets.length === 0) {
      this.pushToast('预设库尚未加载完成', 'info');
      return;
    }
    const prefer = ['p-prism10', 'u-prism10'];
    const picks: PresetDef[] = [];
    for (const id of prefer) {
      const found = presets.find((p) => p.id === id);
      if (found) picks.push(found);
    }
    if (picks.length < 2) {
      const fallback = presets.filter((p) => !picks.some((q) => q.id === p.id)).slice(0, 2);
      picks.push(...fallback);
    }
    let added = 0;
    for (const preset of picks) {
      if (this.state.roster.length >= ROSTER_LIMIT) break;
      if (this.state.roster.some((r) => vecEq(r.cubes, normalizeCubes(preset.cubes)))) continue;
      if (this.addPresetToRoster(preset)) added += 1;
    }
    if (added === 0) this.pushToast('推荐牌组已全部在牌组中', 'info');
  };

  /* ---------------------------- 我的骨牌 ---------------------------- */

  saveCurrentTile = (rawName: string): MyTile | null => {
    const s = this.state;
    if (!s.stats.valid) {
      this.pushToast('当前骨牌为空或不合法，无法保存', 'warning');
      return null;
    }
    const name = (rawName.trim() || s.tile.name.trim() || '未命名骨牌').slice(0, 40);
    const cubes = normalizeCubes(s.tile.cubes);
    const tile: MyTile = { id: newMyTileId(), name, cubes, createdAt: Date.now(), n: cubes.length };
    const myTiles = [tile, ...s.myTiles].slice(0, 80);
    const persisted = saveMyTiles(myTiles);
    const nextTile: EditorTile = { ...s.tile, name, cubes, presetId: null, customId: tile.id, dirty: false };
    const base = this.withTileChange(s, nextTile, { cursor: s.cursor, record: false, keepFresh: true, keepView: true });
    this.pristineDefault = false;
    const next = this.appendToast(
      { ...base, myTiles },
      persisted ? `已保存到「我的骨牌」：${name}` : `已保存到本次会话（浏览器存储不可用）：${name}`,
      persisted ? 'success' : 'warning',
    );
    this.commit(next);
    return tile;
  };

  renameMyTile = (id: string, rawName: string): void => {
    const s = this.state;
    const name = rawName.trim().slice(0, 40);
    if (!name) {
      this.pushToast('名称不能为空', 'warning');
      return;
    }
    const target = s.myTiles.find((t) => t.id === id);
    if (!target) return;
    if (target.name === name) return;
    const myTiles = s.myTiles.map((t) => (t.id === id ? { ...t, name } : t));
    saveMyTiles(myTiles);
    const tile = s.tile.customId === id ? { ...s.tile, name } : s.tile;
    this.commit(this.appendToast({ ...s, myTiles, tile }, `已重命名：${name}`, 'success'));
  };

  deleteMyTile = (id: string): void => {
    const s = this.state;
    const target = s.myTiles.find((t) => t.id === id);
    if (!target) return;
    const myTiles = s.myTiles.filter((t) => t.id !== id);
    saveMyTiles(myTiles);
    const tile = s.tile.customId === id ? { ...s.tile, customId: null, presetId: null, dirty: true } : s.tile;
    this.commit(this.appendToast({ ...s, myTiles, tile }, `已删除我的骨牌：${target.name}`, 'info'));
  };

  loadMyTile = (tile: MyTile): boolean => {
    return this.loadTileInternal(
      { name: tile.name, cubes: tile.cubes, presetId: null, customId: tile.id, dirty: false },
      { reframe: 'reset', record: true },
    );
  };

  /* ---------------------------- 预设加载 ---------------------------- */

  hydratePresets = (presets: PresetDef[]): void => {
    const s = this.state;
    const base: WorkspaceState = { ...s, presets, presetsStatus: 'ready', presetsError: null };
    if (!this.pristineDefault) {
      this.commit(base);
      return;
    }
    const defaultPreset =
      presets.find((p) => p.id === DEFAULT_PRESET_ID) ?? presets.find((p) => p.n === 11) ?? presets[0];
    if (!defaultPreset) {
      this.commit(base);
      return;
    }
    const cubes = normalizeCubes(defaultPreset.cubes);
    const same = vecEq(cubes, normalizeCubes(s.tile.cubes)) && s.tile.name === defaultPreset.name;
    if (same) {
      this.commit(base);
      return;
    }
    const tile: EditorTile = {
      name: defaultPreset.name,
      cubes,
      presetId: defaultPreset.id,
      customId: null,
      dirty: false,
    };
    this.pristineDefault = false;
    this.commit(
      this.withTileChange(
        { ...base, history: { past: [], future: [] } },
        tile,
        {
          cursor: defaultCursor(cubes),
          reframe: 'fit',
          record: false,
          keepFresh: true,
        },
      ),
    );
    this.pristineDefault = true;
  };

  setPresetsError = (message: string): void => {
    this.patch({ presetsStatus: 'error', presetsError: message });
  };

  refreshPresets = async (force = false): Promise<void> => {
    if (this.presetsInFlight && !force) return;
    this.presetsInFlight = true;
    if (this.state.presetsStatus !== 'ready') this.patch({ presetsStatus: 'loading', presetsError: null });
    try {
      const presets = await fetchPresets();
      this.hydratePresets(presets);
    } catch (err) {
      const message = err instanceof Error ? err.message : '读取预设库失败';
      if (this.state.presets.length > 0) {
        this.pushToast(message, 'warning');
      } else {
        this.patch({ presetsStatus: 'error', presetsError: message });
      }
    } finally {
      this.presetsInFlight = false;
    }
  };
}

export const workspaceStore = new WorkspaceStore();

/** 订阅整份工作区状态（引用稳定，仅在状态变化时重渲染）。 */
export function useWorkspace(): WorkspaceState {
  return useSyncExternalStore(workspaceStore.subscribe, workspaceStore.getState, workspaceStore.getState);
}

/** 把组合牌组映射为引擎请求的 TileInput（type 下标 = roster 顺序）。 */
export function rosterToTileInputs(roster: readonly RosterEntry[]): { id: string; name: string; cubes: Vec3[] }[] {
  return roster.map((entry, index) => ({
    id: String.fromCharCode(65 + index),
    name: entry.name,
    cubes: entry.cubes,
  }));
}
