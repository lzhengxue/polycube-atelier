/**
 * 推理阶段列表 / 推理轨迹 / 运行进度 / 完成摘要。
 *  - phase-list：每项 id=phase-<id>，状态图标（running 旋转 / done 对勾 / skipped 短横 / failed|timeout 警告），
 *    显示 label、耗时、summary，可展开 detail 与 metrics。
 *  - trace-list：滚动区域，自动滚到底部；带 t、phase 标签、level 色点。
 *  - run-progress：运行时实时数据属性（data-phase / data-elapsed / data-live）；完成后保留摘要。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  CircleCheck,
  LoaderCircle,
  Minus,
  ListTree,
  Terminal,
  Timer,
  TriangleAlert,
} from 'lucide-react';
import type { Display, JobKind, JobProgress, Phase, PhaseStatus, TraceEntry } from '../../types';
import {
  PHASE_ORDER,
  extractDensityPct,
  formatMs,
  formatPct,
  formatSeconds,
  phaseLabelOf,
  phaseMetricsEntries,
  type DensitySample,
} from './researchModel';

function StatusIcon({ status }: { status: PhaseStatus }) {
  switch (status) {
    case 'running':
      return <LoaderCircle size={13} className="rspin" aria-hidden="true" />;
    case 'done':
      return <Check size={13} aria-hidden="true" />;
    case 'skipped':
      return <Minus size={13} aria-hidden="true" />;
    case 'failed':
    case 'timeout':
      return <TriangleAlert size={13} aria-hidden="true" />;
    default:
      return <Minus size={13} aria-hidden="true" />;
  }
}

function statusText(status: PhaseStatus): string {
  switch (status) {
    case 'running':
      return '进行中';
    case 'done':
      return '完成';
    case 'skipped':
      return '跳过';
    case 'failed':
      return '失败';
    case 'timeout':
      return '超时';
    default:
      return status;
  }
}

/** 运行刚开始、引擎阶段事件尚未到达时的占位阶段（仅用于展示）。 */
function fallbackPhases(kind: JobKind): Phase[] {
  return [{ id: 'prepare', label: phaseLabelOf('prepare', kind), status: 'running', summary: '等待内核阶段事件…' }];
}

export function PhaseList({
  phases,
  kind,
  live = false,
}: {
  phases: Phase[];
  kind: JobKind;
  live?: boolean;
}) {
  const list = phases.length > 0 ? phases : fallbackPhases(kind);
  const doneCount = list.filter((phase) => phase.status === 'done' || phase.status === 'skipped').length;
  return (
    <section className="rcard rcard--phases" aria-label="推理阶段">
      <div className="rcard-head">
        <span className="section-kicker">
          <ListTree size={12} aria-hidden="true" /> 推理阶段
        </span>
        <span className="rcard-note">
          {live ? '实时 · ' : ''}
          {doneCount}/{list.length} 完成
        </span>
      </div>
      <ol className="rphases" data-testid="phase-list" data-kind={kind}>
        {list.map((phase) => {
          const metrics = phaseMetricsEntries(phase.metrics);
          const hasMore = !!phase.detail || metrics.length > 0;
          return (
            <li
              key={phase.id}
              id={`phase-${phase.id}`}
              data-testid={`phase-${phase.id}`}
              className={`rphase rphase--${phase.status}`}
              data-status={phase.status}
            >
              <span className="rphase-icon" aria-hidden="true">
                <StatusIcon status={phase.status} />
              </span>
              <div className="rphase-main">
                <div className="rphase-title-row">
                  <span className="rphase-label">{phase.label || phaseLabelOf(phase.id, kind)}</span>
                  {typeof phase.elapsedMs === 'number' ? (
                    <span className="rphase-time mono-num">{formatMs(phase.elapsedMs)}</span>
                  ) : null}
                  <span className="rphase-status-text">{statusText(phase.status)}</span>
                </div>
                {phase.summary ? <p className="rphase-summary">{phase.summary}</p> : null}
                {hasMore ? (
                  <details className="rphase-more">
                    <summary>详情{metrics.length > 0 ? ` · ${metrics.length} 项指标` : ''}</summary>
                    {phase.detail ? <p>{phase.detail}</p> : null}
                    {metrics.length > 0 ? (
                      <div className="rphase-metrics">
                        {metrics.map((metric) => (
                          <span className="rmetric" key={metric.key}>
                            {metric.key}={metric.value}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </details>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function TraceList({ trace, kind }: { trace: TraceEntry[]; kind: JobKind }) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastLenRef = useRef(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // 新轨迹到达（或首次出现大量轨迹）时滚到底部；用户手动上翻后仍跟随最新
    if (trace.length !== lastLenRef.current) {
      lastLenRef.current = trace.length;
      el.scrollTop = el.scrollHeight;
    }
  }, [trace.length]);

  return (
    <section className="rcard rcard--trace" aria-label="推理轨迹">
      <div className="rcard-head">
        <span className="section-kicker">
          <Terminal size={12} aria-hidden="true" /> 推理轨迹
        </span>
        <span className="rcard-note">{trace.length} 条</span>
      </div>
      <div className="rtrace scroll-area" data-testid="trace-list" data-count={trace.length} ref={scrollRef}>
        {trace.length === 0 ? (
          <p className="rtrace-empty">等待内核输出推理轨迹…</p>
        ) : (
          trace.map((entry, index) => (
            <div className={`rtrace-line rtrace-line--${entry.level}`} key={`${index}-${entry.t}`} data-level={entry.level}>
              <span className="rtrace-t mono-num">{(entry.t / 1000).toFixed(2)}s</span>
              <span className="rtrace-phase" title={entry.phase}>
                {phaseLabelOf(entry.phase, kind)}
              </span>
              <span className="rtrace-dot" aria-hidden="true" />
              <span className="rtrace-text">{entry.text}</span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function buildPhaseSegments(kind: JobKind, phases: Phase[]): { id: string; label: string; status: string }[] {
  const order = PHASE_ORDER[kind];
  const byId = new Map(phases.map((phase) => [phase.id, phase]));
  const segments = order.map((id) => {
    const phase = byId.get(id);
    return {
      id,
      label: phase?.label || phaseLabelOf(id, kind),
      status: phase ? phase.status : 'pending',
    };
  });
  // 引擎可能返回非标准阶段 id：追加在末尾
  for (const phase of phases) {
    if (!order.includes(phase.id)) segments.push({ id: phase.id, label: phase.label || phase.id, status: phase.status });
  }
  return segments;
}

export function LiveProgressCard({
  kind,
  phases,
  progress,
  samples,
  elapsedMs,
  startedAt,
  liveDisplay,
}: {
  kind: JobKind;
  phases: Phase[];
  progress: JobProgress | null;
  samples: DensitySample[];
  elapsedMs: number;
  startedAt: number;
  liveDisplay: Display | null;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  const elapsed = Math.max(elapsedMs, now - startedAt, progress?.elapsedMs ?? 0);
  const segments = useMemo(() => buildPhaseSegments(kind, phases), [kind, phases]);
  const phaseId = progress?.phase ?? phases.find((phase) => phase.status === 'running')?.id ?? 'prepare';
  const phaseLabel = phaseLabelOf(phaseId, kind, phases);
  const bestPct = progress ? extractDensityPct(progress) : samples.length > 0 ? samples[samples.length - 1].densityPct : null;
  const doneSegments = segments.filter((segment) => segment.status === 'done' || segment.status === 'skipped').length;
  const caption = progress?.message?.trim() || (bestPct !== null ? `最佳 ${formatPct(bestPct)}%` : '正在建立搜索空间…');

  return (
    <section
      className="rcard rcard--running"
      data-testid="run-progress"
      data-live="true"
      data-state="running"
      data-phase={phaseId}
      data-elapsed={Math.round(elapsed)}
      data-best={bestPct !== null ? formatPct(bestPct) : ''}
      aria-label="推理进行中"
    >
      <div className="rpg">
        <div className="rpg-head">
          <span className="rpg-live">
            <span className="pulse-dot" aria-hidden="true" /> LIVE · 推理中
          </span>
          <span className="rpg-phase">{phaseLabel}</span>
          <span className="rpg-timer mono-num" data-testid="run-progress-timer">
            <Timer size={11} aria-hidden="true" /> {formatSeconds(elapsed)}
          </span>
        </div>
        <div className="rpg-bar" role="progressbar" aria-label="阶段进度" aria-valuemin={0} aria-valuemax={segments.length} aria-valuenow={doneSegments}>
          {segments.map((segment) => (
            <span
              key={segment.id}
              className={`rpg-seg ${
                segment.status === 'running'
                  ? 'is-running'
                  : segment.status === 'done' || segment.status === 'skipped'
                    ? 'is-done'
                    : segment.status === 'failed' || segment.status === 'timeout'
                      ? 'is-failed'
                      : ''
              }`}
              title={`${segment.label} · ${segment.status}`}
            />
          ))}
        </div>
        <div className="rpg-sub">
          <span>
            阶段 <b className="mono-num">{doneSegments}</b> / <b className="mono-num">{segments.length}</b>
          </span>
          {bestPct !== null ? (
            <span className="rpg-best">最佳 {formatPct(bestPct)}%</span>
          ) : null}
          {liveDisplay ? (
            <span>
              构造 {liveDisplay.pieces.length} 块 · {liveDisplay.coveredCount}/{liveDisplay.cellCount} 格
            </span>
          ) : null}
        </div>
        <p className="rpg-msg">{caption}</p>
      </div>
    </section>
  );
}

export function DoneProgressSummary({
  kind,
  phases,
  elapsedMs,
  densityPct,
  verdictTitle,
}: {
  kind: JobKind;
  phases: Phase[];
  elapsedMs: number;
  densityPct: number;
  verdictTitle: string;
}) {
  const segments = buildPhaseSegments(kind, phases);
  const doneCount = segments.filter((segment) => segment.status === 'done' || segment.status === 'skipped').length;
  const lastPhase = [...phases].reverse().find((phase) => phase.id !== 'finalize') ?? phases[phases.length - 1];
  return (
    <div
      className="rpg rpg--done"
      data-testid="run-progress"
      data-live="false"
      data-state="done"
      data-phase={lastPhase?.id ?? 'finalize'}
      data-elapsed={Math.round(elapsedMs)}
      data-best={formatPct(densityPct)}
    >
      <div className="rpg-head">
        <span className="rpg-done">
          <CircleCheck size={13} aria-hidden="true" /> 推理完成
        </span>
        <span className="rpg-phase rpg-phase--done">{verdictTitle}</span>
        <span className="rpg-timer mono-num">
          <Activity size={11} aria-hidden="true" /> {formatMs(elapsedMs)}
        </span>
      </div>
      <div className="rpg-sub">
        <span>
          阶段 <b className="mono-num">{doneCount}</b> / <b className="mono-num">{segments.length}</b>
        </span>
        <span className="rpg-best">最佳 {formatPct(densityPct)}%</span>
        <span>耗时 {formatMs(elapsedMs)}</span>
      </div>
    </div>
  );
}
