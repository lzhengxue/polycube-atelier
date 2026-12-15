/**
 * 中央 3D 视口 + HUD：
 *  - 承载 SceneController（three.js），由 workspace 状态驱动编辑/展示/回放；
 *  - 鼠标点击编辑（添加/删除/观察 + Alt/右键取反）统一走 workspaceStore 校验与 toast；
 *  - HUD：当前对象与状态徽标、视图切换（view-edit / view-result）、视角工具、坐标轴罗盘、图例、操作提示、空状态、WebGL 降级。
 *  - T6 可通过 workspace 的 showDisplay/updateDisplay/setView/setReplayStep 驱动展示，并把回放导演台 Portal 到 #replay-dock-root。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Compass as CompassIcon,
  Cuboid,
  Eye,
  Grid3x3,
  Keyboard,
  Orbit,
  Pencil,
  RotateCcw,
  ScanEye,
  TriangleAlert,
} from 'lucide-react';
import {
  SceneController,
  type OrientationAxes,
  type ProjectionKind,
  type SceneClickEvent,
} from '../../three/SceneController';
import { useWorkspace, workspaceStore } from '../../state/workspace';
import type { Display, DisplayState, HoverInfo, Tone } from '../../types';
import { TYPE_COLORS, buildLegendPieces, typeColor } from '../../lib/colors';

type StatusTone = Tone | 'info';

const DEFAULT_AXES: OrientationAxes = {
  x: [0.82, 0.3],
  y: [0.56, -0.44],
  z: [0, -0.86],
};

function displayFrameKey(display: Display | null): string {
  if (!display) return 'none';
  if (display.kind === 'box') return `box:${display.size?.join('x') ?? '?'}:${display.periodic ? 'p' : 'f'}`;
  return `lattice:${JSON.stringify(display.basis)}`;
}

function describeDisplay(display: Display, step: number | null | undefined): string {
  const total = display.pieces.length;
  const stepText = step !== null && step !== undefined ? ` · 已显示 ${Math.min(step, total)}/${total} 块` : '';
  if (display.kind === 'box' && display.size) {
    const [x, y, z] = display.size;
    return `${display.periodic ? '周期盒' : '有限盒'} ${x}×${y}×${z} · ${total} 块 · 覆盖 ${display.coveredCount}/${display.cellCount}${stepText}`;
  }
  return `格点胞（HNF）· ${total} 块 · det ${display.cellCount} · 覆盖 ${display.coveredCount}${stepText}`;
}

/** 视口点击 → 工作区编辑动作（模块级函数，始终读取最新 store 状态）。 */
function handleViewportClick(event: SceneClickEvent): void {
  const s = workspaceStore.getState();
  if (s.view !== 'edit') return;
  const { pick, button, altKey } = event;
  const invert = button === 2 || altKey;
  let tool = s.editTool;
  if (tool !== 'inspect' && invert) tool = tool === 'add' ? 'delete' : 'add';

  if (tool === 'inspect') {
    const cell = pick.cube ?? pick.adjacent ?? pick.ground;
    if (cell) workspaceStore.setCursor(cell);
    return;
  }
  if (tool === 'add') {
    const cubes = s.tile.cubes;
    const cell = pick.adjacent ?? (cubes.length === 0 ? pick.ground : null);
    if (!cell) return;
    workspaceStore.addCube(cell);
    return;
  }
  if (!pick.cube) return;
  workspaceStore.removeCube(pick.cube);
}

function Compass({ axes }: { axes: OrientationAxes }) {
  const order: ('x' | 'y' | 'z')[] = ['z', 'x', 'y'];
  return (
    <div className="compass" title="坐标轴方向指示（X / Y / Z，Z 轴向上）" aria-hidden="true">
      <svg viewBox="-34 -34 68 68">
        <circle r="27" className="compass-ring" />
        <circle r="20.5" className="compass-ring compass-ring--inner" />
        {order.map((axis) => {
          const [dx, dy] = axes[axis];
          const x = dx * 22;
          const y = dy * 22;
          return (
            <g key={axis} className={`compass-axis compass-axis--${axis}`}>
              <line x1="0" y1="0" x2={x} y2={y} />
              <circle cx={x} cy={y} r="6.4" />
              <text x={x} y={y + 3.1} textAnchor="middle">
                {axis.toUpperCase()}
              </text>
            </g>
          );
        })}
        <circle r="1.9" className="compass-origin" />
      </svg>
    </div>
  );
}

interface BadgeInfo {
  label: string;
  tone: StatusTone;
}

export function Viewport() {
  const state = useWorkspace();
  const { view, display, tile, stats, editTool, keyboardMode, cursor, camera, resultStale, roster, mode } = state;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<SceneController | null>(null);
  const frameRef = useRef<{ view: string | null; key: string; nonce: number }>({ view: null, key: '', nonce: -1 });
  const kbPrevRef = useRef(false);

  const [ready, setReady] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [axes, setAxes] = useState<OrientationAxes>(DEFAULT_AXES);
  const [autoRotate, setAutoRotate] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [projection, setProjection] = useState<ProjectionKind>('perspective');

  const displayData = display?.display ?? null;
  const isEditView = view === 'edit' || displayData === null;
  const displayStep = display?.step ?? null;
  const displayHighlight = display?.highlight ?? null;
  const displayDim = display?.dimOthers ?? false;
  const frameKey = useMemo(() => displayFrameKey(displayData), [displayData]);

  /* ------------------------------ 场景生命周期 ------------------------------ */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let scene: SceneController | null = null;
    let cancelled = false;

    // 让首屏 HTML/CSS 与 /api/health 先完成（WebGL 环境贴图在软件渲染器上初始化较重，
    // 推迟约一帧启动可避免顶栏健康状态被主线程阻塞而延迟显示）。
    const init = () => {
      if (cancelled) return;
      try {
        scene = new SceneController(canvas, {
          onHover: (info) => setHover(info),
          onClick: handleViewportClick,
          onOrientation: (next) => setAxes(next),
          onContextLost: () => setWebglError('WebGL 上下文丢失（可能由显卡驱动重置或标签页休眠引起）。请刷新页面恢复渲染。'),
          onContextRestored: () => setWebglError(null),
        });
      } catch (err) {
        setWebglError(err instanceof Error ? err.message : 'WebGL 初始化失败');
        return;
      }
      sceneRef.current = scene;
      if (window.__polycube) window.__polycube.scene = scene;
      setReady(true);
    };
    const timer = window.setTimeout(init, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (window.__polycube) window.__polycube.scene = undefined;
      sceneRef.current = null;
      setReady(false);
      scene?.dispose();
    };
  }, []);

  /* ------------------------------ 状态 → 场景 ------------------------------ */
  // 编辑视图同步
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !ready) return;
    if (isEditView) {
      scene.setEditorState({ cubes: tile.cubes, tool: editTool, keyboardMode, cursor });
    }
  }, [ready, isEditView, tile.cubes, editTool, keyboardMode, cursor]);

  // 展示数据构建（引用变化时才重建）
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !ready) return;
    if (!isEditView && displayData) {
      scene.setDisplay(displayData, { step: displayStep, highlight: displayHighlight, dimOthers: displayDim });
    }
    // 仅依赖展示数据引用与视图状态；step 等变化由下一个 effect 处理
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, isEditView, displayData]);

  // 展示状态（回放步数/高亮/渐暗）
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !ready || isEditView || !displayData) return;
    scene.updateDisplayState({ step: displayStep, highlight: displayHighlight, dimOthers: displayDim });
  }, [ready, isEditView, displayData, displayStep, displayHighlight, displayDim]);

  // 取景（自动适配 + 视角复位请求）
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !ready) return;
    if (!isEditView && !displayData) return;
    const viewKey = isEditView ? 'edit' : frameKey;
    const last = frameRef.current;
    const changed = last.view !== view || last.key !== viewKey || last.nonce !== camera.nonce;
    if (!changed) return;
    const animate = last.view !== null;
    const resetDirection = last.view === null || (camera.mode === 'reset' && camera.nonce !== last.nonce);
    scene.frameCurrent({ resetDirection, animate });
    frameRef.current = { view, key: viewKey, nonce: camera.nonce };
  }, [ready, isEditView, view, displayData, frameKey, camera.nonce, camera.mode]);

  useEffect(() => {
    sceneRef.current?.setAutoRotate(autoRotate);
  }, [autoRotate, ready]);

  useEffect(() => {
    sceneRef.current?.setGridVisible(showGrid);
  }, [showGrid, ready]);

  // 开启键盘搭建时把焦点交给画布
  useEffect(() => {
    if (keyboardMode && !kbPrevRef.current) {
      canvasRef.current?.focus({ preventScroll: true });
    }
    kbPrevRef.current = keyboardMode;
  }, [keyboardMode]);

  useEffect(() => {
    if (!isEditView) setHover(null);
  }, [isEditView]);

  /* ------------------------------ 派生展示信息 ------------------------------ */
  const valid = stats.valid && tile.cubes.length > 0;
  const displayPieces = displayData?.pieces ?? [];
  const legendItems = useMemo(() => {
    if (display && !isEditView) return display.legend ?? buildLegendPieces(display.display.pieces);
    return [];
  }, [display, isEditView]);

  let badge: BadgeInfo;
  let title: string;
  let caption: string;
  let eyebrow: string;
  if (isEditView) {
    eyebrow = '建模对象';
    badge = { label: '编辑中', tone: 'success' };
    title = valid ? tile.name || '未命名骨牌' : '空白骨牌';
    caption = valid
      ? `${stats.volume} 联 · 包围盒 ${stats.bbox[0]}×${stats.bbox[1]}×${stats.bbox[2]} · ${editTool === 'add' ? '添加模式' : editTool === 'delete' ? '删除模式' : '观察模式'}${keyboardMode ? ' · 键盘光标已开启' : ''}`
      : '空白画布 · 等待搭建';
  } else {
    const d = display as DisplayState;
    eyebrow = view === 'live' ? '实时求解' : view === 'replay' ? '构造回放' : '研究结果';
    badge = d.badge ?? defaultBadge(view);
    title = d.title || '研究结果';
    caption = d.caption ?? describeDisplay(d.display, d.step ?? null);
  }

  const emptyTile = isEditView && tile.cubes.length === 0;
  const toolHint =
    editTool === 'add'
      ? '点击方块面添加 · Alt/右键点击删除'
      : editTool === 'delete'
        ? '点击方块删除 · Alt/右键点击添加'
        : '点击方块或地面定位光标';

  let hoverText: string | null = null;
  if (hover && isEditView) {
    const kindLabel = hover.kind === 'add' ? '添加' : hover.kind === 'delete' ? '删除' : '定位';
    let stateLabel: string;
    if (hover.kind === 'add') stateLabel = hover.valid ? '可添加' : '不可添加';
    else if (hover.kind === 'delete') stateLabel = hover.valid ? '可删除' : '不可删除（会断开连通或仅剩一块）';
    else stateLabel = '观察定位';
    hoverText = `${kindLabel} (${hover.cell[0]}, ${hover.cell[1]}, ${hover.cell[2]}) · ${stateLabel}`;
  }

  const toggleProjection = () => {
    const next: ProjectionKind = projection === 'perspective' ? 'orthographic' : 'perspective';
    setProjection(next);
    sceneRef.current?.setProjection(next);
  };

  return (
    <section className="viewport" data-view={isEditView ? 'edit' : view} data-tool={editTool} aria-label="三维视口">
      <canvas
        ref={canvasRef}
        className={`viewport-canvas tool-${editTool} ${keyboardMode ? 'is-keyboard' : ''}`}
        data-testid="viewport-canvas"
        tabIndex={0}
        aria-label="三维视口：左键拖动旋转、滚轮缩放、右键拖动平移、点击方块面编辑"
      />

      <div className="viewport-vignette" aria-hidden="true" />
      <div className="viewport-glow" aria-hidden="true" />

      {webglError ? (
        <div className="viewport-fallback" role="alert" data-testid="viewport-fallback">
          <span className="fallback-icon">
            <TriangleAlert size={26} />
          </span>
          <h3>3D 视口暂时不可用</h3>
          <p>{webglError}</p>
          <p className="fallback-sub">此设备或浏览器未能启用 WebGL2。请尝试开启硬件加速、使用 Chromium 内核浏览器，或更新显卡驱动后重新加载。</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => window.location.reload()}>
            重新加载页面
          </button>
        </div>
      ) : null}

      <div className="viewport-hud" aria-label="视口叠加信息">
        {/* 左上：当前对象 / 状态 / 视图切换 */}
        <div className="hud hud-tl">
          <div className="hud-card object-card">
            <div className="object-eyebrow">
              <span className="object-dot" data-tone={badge.tone} aria-hidden="true" />
              <span>{eyebrow}</span>
              <span className="object-eyebrow-sep">/</span>
              <span className="object-eyebrow-mode">{mode === 'infinite' ? '全空间' : mode === 'finite' ? '有限空间' : '组合'}</span>
            </div>
            <div className="object-title-row">
              <h2 className="object-title" title={title}>
                {title}
              </h2>
              <span className={`status-badge status-badge--${badge.tone}`} data-testid="viewport-status" data-tone={badge.tone}>
                {badge.label}
              </span>
            </div>
            <p className="object-caption" title={caption}>
              {caption}
            </p>
            <div className="object-footer">
              <div className="view-switch" role="group" aria-label="编辑与结果视图切换">
                <button
                  type="button"
                  className={`view-switch-btn ${isEditView ? 'is-active' : ''}`}
                  data-testid="view-edit"
                  aria-pressed={isEditView}
                  onClick={() => workspaceStore.setView('edit')}
                  title="返回建模视图（编辑动作也会自动回到这里）"
                >
                  <Pencil size={12} /> 建模
                </button>
                <button
                  type="button"
                  className={`view-switch-btn ${!isEditView ? 'is-active' : ''}`}
                  data-testid="view-result"
                  aria-pressed={!isEditView}
                  disabled={!display}
                  onClick={() => workspaceStore.setView('result')}
                  title={display ? '查看最近一次研究结果 / 构造' : '尚无结果可查看'}
                >
                  <ScanEye size={12} /> 结果
                  {display && resultStale && isEditView ? <span className="stale-dot" title="结果基于旧骨牌，已过期（重新运行后更新）" /> : null}
                </button>
              </div>
              <span className="object-footer-note">
                {isEditView ? (keyboardMode ? '键盘光标生效中' : `层 Z=${cursor[2]}`) : displayStep !== null ? `回放 ${displayStep}/${displayPieces.length}` : `${displayPieces.length} 块骨牌`}
              </span>
            </div>
          </div>
        </div>

        {/* 右上：视角工具 */}
        <div className="hud hud-tr">
          <div className="hud-controls" role="group" aria-label="视角工具">
            <button
              type="button"
              className="hud-icon-btn"
              data-testid="viewport-reset"
              onClick={() => workspaceStore.requestReframe(true)}
              aria-label="视角复位"
              title="视角复位（R）"
            >
              <RotateCcw size={16} />
            </button>
            <button
              type="button"
              className={`hud-icon-btn ${autoRotate ? 'is-active' : ''}`}
              data-testid="viewport-autorotate"
              aria-pressed={autoRotate}
              onClick={() => setAutoRotate((v) => !v)}
              aria-label="自动旋转视角"
              title="自动旋转视角"
            >
              <Orbit size={16} />
            </button>
            <span className="hud-controls-sep" aria-hidden="true" />
            <button
              type="button"
              className={`hud-icon-btn hud-icon-btn--wide ${projection === 'orthographic' ? 'is-active' : ''}`}
              data-testid="viewport-projection"
              aria-pressed={projection === 'orthographic'}
              onClick={toggleProjection}
              aria-label={projection === 'perspective' ? '切换为正交投影' : '切换为透视投影'}
              title={projection === 'perspective' ? '透视投影 · 点击切换为正交（等轴测）' : '正交投影 · 点击切换为透视'}
            >
              {projection === 'perspective' ? <Cuboid size={15} /> : <Box size={15} />}
              <span>{projection === 'perspective' ? '透视' : '正交'}</span>
            </button>
            <button
              type="button"
              className={`hud-icon-btn ${showGrid ? 'is-active' : ''}`}
              data-testid="viewport-grid"
              aria-pressed={showGrid}
              onClick={() => setShowGrid((v) => !v)}
              aria-label="显示或隐藏地面网格"
              title="显示 / 隐藏地面网格"
            >
              <Grid3x3 size={16} />
            </button>
          </div>
        </div>

        {/* 左下：罗盘 + 操作提示 */}
        <div className="hud hud-bl">
          <div className="hud-hints-wrap">
            <Compass axes={axes} />
            <div className="hud-hints">
              {isEditView ? (
                <>
                  <div className="hud-hint-line hud-hint-line--main">
                    <span className="hint-tag">{editTool === 'add' ? '添加' : editTool === 'delete' ? '删除' : '观察'}</span>
                    <span>{toolHint}</span>
                  </div>
                  <div className="hud-hint-line">
                    {keyboardMode ? (
                      <>
                        <Keyboard size={12} aria-hidden="true" />
                        <span>
                          <kbd className="kbd kbd--tiny">W A S D</kbd> / 方向键移动 · <kbd className="kbd kbd--tiny">Q</kbd>
                          <kbd className="kbd kbd--tiny">E</kbd> 换层 · <kbd className="kbd kbd--tiny">Enter</kbd> 添加 ·{' '}
                          <kbd className="kbd kbd--tiny">Del</kbd> 删除 · <kbd className="kbd kbd--tiny">Tab</kbd> 切换 · <kbd className="kbd kbd--tiny">Esc</kbd> 退出
                        </span>
                      </>
                    ) : (
                      <>
                        <span>左键拖拽旋转 · 滚轮缩放 · 右键拖拽平移 · 悬停预览 · 按</span>
                        <kbd className="kbd kbd--tiny">K</kbd>
                        <span>开启键盘搭建</span>
                      </>
                    )}
                  </div>
                  <div className="hud-hint-line hud-hint-line--coords">
                    <span className="coord-chip">
                      层 Z=<span className="mono-num">{cursor[2]}</span>
                    </span>
                    <span className="coord-chip">
                      光标 <span className="mono-num">({cursor[0]}, {cursor[1]}, {cursor[2]})</span>
                    </span>
                    {hoverText ? (
                      <span className="hover-readout" data-testid="viewport-hover" data-valid={hover?.valid ? 'true' : 'false'}>
                        <Eye size={12} aria-hidden="true" /> {hoverText}
                      </span>
                    ) : null}
                  </div>
                </>
              ) : (
                <>
                  <div className="hud-hint-line hud-hint-line--main">
                    <span className="hint-tag hint-tag--view">{view === 'replay' ? '回放' : view === 'live' ? '实时' : '结果'}</span>
                    <span>拖拽旋转 · 滚轮缩放 · 右键平移 · 按 R 视角复位</span>
                  </div>
                  <div className="hud-hint-line">
                    <CompassIcon size={12} aria-hidden="true" />
                    <span>{describeDisplay(displayData as Display, displayStep)}</span>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* 右下：图例 */}
        <div className="hud hud-br">
          <div className="hud-card legend-card" data-testid="viewport-legend">
            <div className="legend-head">
              <span className="section-kicker">LEGEND</span>
              {!isEditView && displayData ? <span className="legend-box-info">{displayData.kind === 'box' ? (displayData.periodic ? 'PERIODIC BOX' : 'FINITE BOX') : 'HNF LATTICE'}</span> : <span className="legend-box-info">EDITOR</span>}
            </div>
            {isEditView ? (
              <ul className="legend-list">
                <li className="legend-item">
                  <span className="legend-dot" style={{ background: TYPE_COLORS[0] }} />
                  <span className="legend-label">当前骨牌</span>
                  <span className="legend-count">{valid ? `${stats.volume} 联` : '空'}</span>
                </li>
                {roster.map((entry, index) => (
                  <li key={entry.uid} className="legend-item">
                    <span className="legend-dot" style={{ background: typeColor(index) }} />
                    <span className="legend-label">{entry.name}</span>
                    <span className="legend-count">类型 {String.fromCharCode(65 + index)}</span>
                  </li>
                ))}
              </ul>
            ) : legendItems.length > 0 ? (
              <ul className="legend-list">
                {legendItems.map((item) => (
                  <li key={item.type} className="legend-item">
                    <span className="legend-dot" style={{ background: item.color }} />
                    <span className="legend-label">{item.label}</span>
                    <span className="legend-count">×{item.count}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="legend-empty">暂无骨牌块</p>
            )}
            {!isEditView && displayData && displayStep !== null ? (
              <div className="legend-step">
                <span>
                  第 <span className="mono-num">{Math.min(displayStep, displayPieces.length)}</span> /{' '}
                  <span className="mono-num">{displayPieces.length}</span> 块
                </span>
                <span className="legend-step-bar" aria-hidden="true">
                  <span
                    className="legend-step-fill"
                    style={{ width: `${displayPieces.length > 0 ? Math.min(100, (displayStep / displayPieces.length) * 100) : 0}%` }}
                  />
                </span>
              </div>
            ) : null}
          </div>
        </div>

        {/* 中央空状态 */}
        {emptyTile && !webglError ? (
          <div className="viewport-empty" data-testid="viewport-empty-hint">
            <div className="empty-cube" aria-hidden="true">
              <span className="empty-cube-plus">+</span>
            </div>
            <h3>空白骨牌</h3>
            <p>点击地面基座放置第一块，或按 K 开启键盘搭建</p>
            <div className="empty-keys">
              <kbd className="kbd kbd--tiny">K</kbd>
              <span>键盘搭建</span>
              <span className="empty-keys-sep">·</span>
              <kbd className="kbd kbd--tiny">Enter</kbd>
              <span>添加</span>
            </div>
          </div>
        ) : null}

        {!ready && !webglError ? (
          <div className="viewport-loading" aria-hidden="true">
            <span className="loading-orbit" />
            <span>正在点亮实验台…</span>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function defaultBadge(view: string): BadgeInfo {
  if (view === 'live') return { label: '求解中', tone: 'warning' };
  if (view === 'replay') return { label: '回放中', tone: 'info' };
  return { label: '研究结果', tone: 'info' };
}

