/**
 * 右侧研究面板（T6）：
 *  - 与共享 workspace.mode 同步的三个研究模式 tab；
 *  - 每模式独立配置 / 结果 / 运行状态；全局同时只允许 1 个活动任务（跨模式后台轮询，完成归档）；
 *  - 页脚常驻主行动按钮（run-button / cancel-button），保证 1280×800 下无需滚动即可操作；
 *  - 结果区：结论卡、证书与证据、密度曲线、阶段、轨迹、回放 / 返回建模；
 *  - 回放导演台通过 Portal 挂载到 #replay-dock-root；模式切换 / 开始新任务 / 编辑离开回放视图时自动退出回放。
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  Boxes,
  Combine,
  Info,
  Infinity as InfinityIcon,
  Square,
  Sparkles,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { ResearchMode, WorkspaceState } from '../../types';
import { useWorkspace, workspaceStore } from '../../state/workspace';
import { ReplayDock } from '../replay/ReplayDock';
import { ComboConfig } from './ComboConfig';
import { FiniteConfig } from './FiniteConfig';
import { InfiniteConfig } from './InfiniteConfig';
import { ResultView } from './ResultView';
import { DensityChart } from './DensityChart';
import { LiveProgressCard, PhaseList, TraceList } from './PhaseTrace';
import { researchStore, useResearch, type ActiveJob, type ResearchState } from './researchStore';
import {
  MODE_META,
  buildRequestForMode,
  formatSeconds,
  inputSignatureForMode,
  objectiveLabel,
  parseBox,
  phaseLabelOf,
  strategyLabel,
  symmetryLabel,
} from './researchModel';
import '../../styles/research.css';

const TABS: { id: ResearchMode; label: string; icon: typeof InfinityIcon }[] = [
  { id: 'infinite', label: '全空间', icon: InfinityIcon },
  { id: 'finite', label: '有限空间', icon: Boxes },
  { id: 'combo', label: '组合', icon: Combine },
];

function configSummary(mode: ResearchMode, rs: ResearchState, ws: WorkspaceState): string {
  if (mode === 'infinite') {
    const cfg = rs.configs.infinite;
    return `${symmetryLabel(cfg.symmetry)} · ${strategyLabel('infinite', cfg.strategy)} · ${cfg.timeSec}s · 周期预算 ${cfg.periodBudget} 格`;
  }
  if (mode === 'combo') {
    const cfg = rs.configs.combo;
    return `${ws.roster.length} 种牌组 · ${cfg.requireAll ? '要求全部使用' : '允许部分使用'} · ${symmetryLabel(cfg.symmetry)} · ${strategyLabel('infinite', cfg.strategy)} · ${cfg.timeSec}s`;
  }
  const cfg = rs.configs.finite;
  const box = parseBox(cfg);
  const boxText = box.ok ? `${box.x}×${box.y}×${box.z}（${box.boxCells} 格）` : '待输入';
  return `盒 ${boxText} · ${objectiveLabel(cfg.objective)} · ${symmetryLabel(cfg.symmetry)} · ${strategyLabel('finite', cfg.strategy)} · ${cfg.timeSec}s`;
}

/* ------------------------------------------------------------------ */
/* 运行中区块（当前模式）                                               */
/* ------------------------------------------------------------------ */

function RunningBlock({ active }: { active: ActiveJob }) {
  return (
    <div className="rrunning" data-testid="running-block" data-mode={active.mode}>
      <LiveProgressCard
        kind={active.kind}
        phases={active.phases}
        progress={active.progress}
        samples={active.samples}
        elapsedMs={active.elapsedMs}
        startedAt={active.startedAt}
        liveDisplay={active.liveState?.display ?? null}
      />
      <section className="rcard rcard--chart" aria-label="实时密度曲线">
        <div className="rcard-head">
          <span className="section-kicker">最佳密度曲线</span>
          <span className="rcard-note">{active.samples.length} 个采样 · LIVE</span>
        </div>
        <DensityChart samples={active.samples} />
      </section>
      <PhaseList phases={active.phases} kind={active.kind} live />
      <TraceList trace={active.trace} kind={active.kind} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 空状态引导                                                          */
/* ------------------------------------------------------------------ */

function EmptyGuide({ mode, rs, ws, configError }: { mode: ResearchMode; rs: ResearchState; ws: WorkspaceState; configError: string | undefined }) {
  const Icon = mode === 'infinite' ? InfinityIcon : mode === 'finite' ? Boxes : Combine;
  let title: string;
  let sub: string;
  let bullets: string[];
  if (mode === 'infinite') {
    title = '尚未开始全空间推理';
    sub = '提交当前编辑骨牌，研究可密铺性与最佳全空间占比。';
    bullets = [
      '格点平移密铺与最优格点堆积完全穷举（仅平移、单骨牌时）',
      '多起点启发式 + 大邻域搜索构造高密度周期盒，达到 100% 即得证书',
      '周期盒精确覆盖穷举：体积 ≤ 周期预算的全部候选盒',
      '严格区分“已证明 / 构造证书 / 预算内未决”，未找到密铺不会说成不可密铺',
    ];
  } else if (mode === 'finite') {
    title = '尚未开始盒内搜索';
    sub = '在 X×Y×Z 盒中寻找完全密铺或最大填充，可纳入 1–4 种骨牌。';
    bullets = [
      '启发式先行得到填充下界，精确分支定界 / 精确覆盖补齐证明',
      '搜索完全穷尽才声称最优或不可能；超时如实报告预算内最佳',
      '支持“每种至少使用一次”与每种最多数量约束',
      '列表顺序即类型顺序，颜色、计数与回放完全一致',
    ];
  } else {
    title = ws.roster.length < 2 ? '组合牌组尚未就绪' : '牌组已就绪，等待开始组合推理';
    sub =
      ws.roster.length < 2
        ? `组合研究至少 2 种骨牌（当前 ${ws.roster.length} 种）。请在左侧建模工坊的「组合牌组」中加入，或在上方点击“推荐牌组”。`
        : `当前共享牌组含 ${ws.roster.length} 种骨牌（上限 4 种），顺序即类型顺序。`;
    bullets = [
      '组合研究通过全空间接口提交：在周期盒中寻找同时满足类型约束的密铺 / 高密度构造',
      '默认要求每种至少使用一次，可在配置中关闭；结果计数与颜色按牌组顺序展示',
      '同时给出格点 / 周期搜索范围与密度最优性标签，不夸大证明范围',
    ];
  }
  const box = mode === 'finite' ? parseBox(rs.configs.finite) : null;
  return (
    <section className="rempty" data-testid="research-empty-guide" data-mode={mode}>
      <div className="rempty-head">
        <span className="rempty-icon">
          <Icon size={18} aria-hidden="true" />
        </span>
        <div className="rempty-main">
          <h3 className="rempty-title">{title}</h3>
          <p className="rempty-sub">{sub}</p>
        </div>
      </div>
      <ul className="rempty-list">
        {bullets.map((bullet) => (
          <li key={bullet}>{bullet}</li>
        ))}
      </ul>
      {mode === 'finite' && box && !box.ok ? (
        <div className="rnotice rnotice--error">请先修正盒尺寸：{box.error}</div>
      ) : null}
      {mode === 'combo' && ws.roster.length >= 2 ? (
        <div className="rempty-roster">
          {ws.roster.map((entry, index) => (
            <span className="rempty-roster-chip" key={entry.uid}>
              <i style={{ background: ['#45e0c4', '#ffb454', '#9b9bff', '#ff7891'][index % 4] }} aria-hidden="true" />
              {entry.name} · {entry.n} 联
            </span>
          ))}
        </div>
      ) : null}
      <div className="rempty-config">
        <Info size={11} aria-hidden="true" /> 当前配置：{configSummary(mode, rs, ws)}
      </div>
      {configError ? (
        <div className="rnotice rnotice--warn">
          <TriangleAlert size={13} aria-hidden="true" />
          <span>{configError}</span>
        </div>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 运行提示卡（错误 / 取消 / 超时）                                      */
/* ------------------------------------------------------------------ */

function NoticeCard({ notice, mode }: { notice: { type: 'error' | 'cancelled' | 'timeout'; message: string; detail?: string; at: number }; mode: ResearchMode }) {
  const isError = notice.type === 'error';
  const title = notice.type === 'cancelled' ? '本次推理已取消' : notice.type === 'timeout' ? '本次推理超时' : '本次推理失败';
  return (
    <div
      className={`rnotice rnotice--notice ${isError || notice.type === 'timeout' ? 'rnotice--error' : 'rnotice--warn'}`}
      data-testid="run-notice"
      data-notice-type={notice.type}
      role="status"
    >
      <span className="rnotice-icon">{isError || notice.type === 'timeout' ? <TriangleAlert size={14} aria-hidden="true" /> : <Info size={14} aria-hidden="true" />}</span>
      <div className="rnotice-body">
        <div className="rnotice-title">{title}</div>
        <p>{notice.message}</p>
        {notice.detail ? <p className="rnotice-detail mono">{notice.detail}</p> : null}
        {notice.type !== 'cancelled' ? (
          <p className="rnotice-detail">已停止轮询并保留/恢复该模式上一次结果（若存在）；可重新运行重试。</p>
        ) : null}
      </div>
      <button
        type="button"
        className="rnotice-close"
        aria-label="关闭提示"
        title="关闭提示"
        data-testid="run-notice-dismiss"
        onClick={() => researchStore.clearNotice(mode)}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 页脚行动区                                                          */
/* ------------------------------------------------------------------ */

function RunActionBar({ mode, built }: { mode: ResearchMode; built: ReturnType<typeof buildRequestForMode> }) {
  const rs = useResearch();
  const active = rs.active;
  const activeHere = !!active && active.mode === mode;
  const activeElse = !!active && active.mode !== mode;
  const result = rs.results[mode];
  const [now, setNow] = useState(() => Date.now());
  const activeFlag = !!active;
  useEffect(() => {
    if (!activeFlag) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [activeFlag]);

  const elapsed = active ? Math.max(active.elapsedMs, now - active.startedAt) : 0;
  const phaseId = active?.progress?.phase ?? active?.phases.find((phase) => phase.status === 'running')?.id ?? 'prepare';
  const phaseLabel = active ? phaseLabelOf(phaseId, active.kind, active.phases) : '';

  const runLabel =
    mode === 'finite'
      ? result
        ? '重新搜索'
        : '开始盒内搜索'
      : mode === 'combo'
        ? result
          ? '重新推理'
          : '开始组合研究'
        : result
          ? '重新推理'
          : '开始全空间推理';
  const runDisabled = !!active || !built.ok;
  const runTitle = activeElse
    ? `「${MODE_META[active!.mode].tab}」正在后台推理中；全局同时仅允许 1 个任务`
    : !built.ok
      ? built.error
      : '按当前配置创建任务并开始轮询';

  let message: ReactNode;
  let messageState = 'ready';
  if (activeHere && active) {
    messageState = 'running';
    message = (
      <>
        <span className="pulse-dot" aria-hidden="true" />
        <span>
          {MODE_META[active.mode].tab}推理中 · {phaseLabel} · <span className="mono-num">{formatSeconds(elapsed)}</span> · 阶段 /
          最佳值见上方实时面板
        </span>
      </>
    );
  } else if (activeElse && active) {
    messageState = 'background';
    message = (
      <>
        <span className="pulse-dot pulse-dot--amber" aria-hidden="true" />
        <span>
          「{MODE_META[active.mode].tab}」正在后台推理 · {phaseLabel} · <span className="mono-num">{formatSeconds(elapsed)}</span>
          ；完成后归档到该模式
        </span>
      </>
    );
  } else if (!built.ok) {
    messageState = 'error';
    message = (
      <>
        <TriangleAlert size={13} aria-hidden="true" />
        <span data-testid="run-block-reason">{built.error}</span>
      </>
    );
  } else {
    message = (
      <>
        <Info size={12} aria-hidden="true" />
        <span>就绪 · {configSummary(mode, rs, workspaceStore.getState())}</span>
      </>
    );
  }

  return (
    <footer className="rpanel-foot" aria-label="研究运行控制">
      <div className="rfoot-row">
        {!activeHere ? (
          <button
            type="button"
            className="btn btn-primary rbtn-run"
            data-testid="run-button"
            data-runner-mode={mode}
            disabled={runDisabled}
            title={runTitle}
            onClick={() => {
              void researchStore.startRun();
            }}
          >
            <Sparkles size={15} aria-hidden="true" /> {activeElse ? '另一模式推理中…' : runLabel}
          </button>
        ) : null}
        {active ? (
          <button
            type="button"
            className="btn btn-danger rbtn-run rbtn-cancel"
            data-testid="cancel-button"
            data-cancel-mode={active.mode}
            title="取消当前推理任务（调用服务端取消并停止轮询）"
            onClick={() => researchStore.cancelActive()}
          >
            <Square size={13} aria-hidden="true" /> {activeHere ? '停止推理' : '停止后台推理'}
          </button>
        ) : null}
      </div>
      <div className={`rfoot-msg rfoot-msg--${messageState}`} data-state={messageState} data-testid="run-foot-status">
        {message}
      </div>
    </footer>
  );
}

/* ------------------------------------------------------------------ */
/* 主组件                                                              */
/* ------------------------------------------------------------------ */

export function ResearchPanel() {
  const ws = useWorkspace();
  const rs = useResearch();
  const mode = ws.mode;
  const meta = MODE_META[mode];
  const result = rs.results[mode] ?? null;
  const notice = rs.notices[mode] ?? null;
  const active = rs.active;
  const activeHere = !!active && active.mode === mode;
  const activeElse = !!active && active.mode !== mode;
  const built = buildRequestForMode(mode, rs.configs, ws);
  const inputSig = inputSignatureForMode(mode, rs.configs, ws);
  const stale = !!result && (ws.resultStale || result.signature !== inputSig);
  const [dockRoot, setDockRoot] = useState<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const resultRef = useRef<HTMLDivElement | null>(null);
  const noticeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDockRoot(document.getElementById('replay-dock-root'));
  }, []);

  useEffect(() => researchStore.attach(), []);

  // 结果出现 / 切换模式后，把结论卡滚入视野；取消 / 错误提示优先滚到提示卡；开始新任务时回到顶部
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const scrollToEl = (el: HTMLElement | null): boolean => {
      if (!el) return false;
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      container.scrollTo({ top: Math.max(0, container.scrollTop + (eRect.top - cRect.top) - 8), behavior: 'smooth' });
      return true;
    };
    if (notice && !activeHere) {
      if (scrollToEl(noticeRef.current)) return;
    }
    if (result && scrollToEl(resultRef.current)) return;
    container.scrollTo({ top: 0, behavior: 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, result?.finishedAt, notice?.at, activeHere]);

  const stateLabel = activeHere
    ? '推理中'
    : activeElse
      ? '后台推理'
      : rs.replay
        ? '回放中'
        : result
          ? '已有结果'
          : '待运行';
  const stateKey = activeHere ? 'running' : activeElse ? 'background' : rs.replay ? 'replay' : result ? 'result' : 'idle';
  const configError = !built.ok ? built.error : undefined;

  return (
    <div className="rpanel" data-testid="research-panel" data-mode={mode} data-active={active ? active.mode : 'none'}>
      <header className="rpanel-head">
        <div className="rpanel-title-row">
          <div className="rpanel-title-main">
            <span className="eyebrow">
              <Activity size={12} aria-hidden="true" /> RESEARCH CONSOLE
            </span>
            <h2 className="rpanel-title">{meta.title}</h2>
          </div>
          <span className="rpanel-state" data-testid="research-state" data-state={stateKey}>
            {stateKey === 'running' || stateKey === 'background' ? <span className="pulse-dot" aria-hidden="true" /> : null}
            {stateLabel}
          </span>
        </div>
        <div className="research-mode-tabs" role="tablist" aria-label="研究模式">
          {TABS.map((tab) => {
            const TabIcon = tab.icon;
            const selected = mode === tab.id;
            const hasResult = !!rs.results[tab.id];
            const isActiveMode = active?.mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`research-mode-tab ${selected ? 'is-active' : ''}`}
                data-testid={`research-tab-${tab.id}`}
                data-selected={selected ? 'true' : 'false'}
                onClick={() => workspaceStore.setMode(tab.id)}
                title={MODE_META[tab.id].blurb}
              >
                <TabIcon size={14} aria-hidden="true" />
                <span>{tab.label}</span>
                {hasResult ? <span className="rtab-dot rtab-dot--result" aria-hidden="true" title="该模式已有结果" /> : null}
                {isActiveMode ? <span className="rtab-dot rtab-dot--live" aria-hidden="true" title="该模式正在推理" /> : null}
              </button>
            );
          })}
        </div>
      </header>

      <div className="rpanel-scroll scroll-area" data-testid="research-scroll" ref={scrollRef}>
        {activeHere && active ? <RunningBlock active={active} /> : null}
        {activeElse && active ? (
          <div className="rrun-banner" data-testid="background-run" data-mode={active.mode}>
            <span className="pulse-dot pulse-dot--amber" aria-hidden="true" />
            <div className="rrun-banner-main">
              <div className="rrun-banner-title">「{MODE_META[active.mode].tab}」正在后台推理</div>
              <div className="rrun-banner-sub">
                阶段 {phaseLabelOf(active.progress?.phase ?? 'prepare', active.kind, active.phases)} · 已用{' '}
                <span className="mono-num">{formatSeconds(active.elapsedMs)}</span> · 完成后归档到该模式，不打断当前模式视图。
              </div>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              data-testid="background-run-switch"
              onClick={() => workspaceStore.setMode(active.mode)}
            >
              查看该模式
            </button>
          </div>
        ) : null}

        {mode === 'infinite' ? <InfiniteConfig /> : null}
        {mode === 'finite' ? <FiniteConfig /> : null}
        {mode === 'combo' ? <ComboConfig /> : null}

        {notice && !activeHere ? (
          <div ref={noticeRef}>
            <NoticeCard notice={notice} mode={mode} />
          </div>
        ) : null}

        {!activeHere && result ? (
          <div ref={resultRef}>
            <ResultView meta={result} mode={mode} stale={stale} />
          </div>
        ) : null}
        {!activeHere && !result ? <EmptyGuide mode={mode} rs={rs} ws={ws} configError={configError} /> : null}

        {!activeHere && result && configError ? (
          <div className="rnotice rnotice--warn" data-testid="config-invalid-hint">
            <TriangleAlert size={13} aria-hidden="true" />
            <span>当前配置暂时无法运行：{configError}</span>
          </div>
        ) : null}

      </div>

      <RunActionBar mode={mode} built={built} />

      {rs.replay && dockRoot ? createPortal(<ReplayDock />, dockRoot) : null}
    </div>
  );
}
