/**
 * 回放导演台（T6）：通过 Portal 挂载到 #replay-dock-root（视口舞台底部），不遮挡主要构造。
 *  - 播放/暂停、上一步/下一步、自绘滑杆（实时拖动并暂停）、速度 0.25×/0.5×/1×/2×/4×、循环、重播、退出；
 *  - 当前骨牌序号/类型/颜色、已放置 k / N 块（replay-step-label）、覆盖格数；
 *  - 全局键盘：Space 播放/暂停、←/→ 单步、Home/End 跳到首尾、Esc 退出（输入框/模态框/滑杆聚焦时让位）。
 * 计时、步进与视口更新由 researchStore 统一调度（退出/切模式/卸载时清理定时器）。
 */
import { useEffect, type CSSProperties } from 'react';
import { Pause, Play, Repeat, RotateCcw, SkipBack, SkipForward, X } from 'lucide-react';
import { isTypingTarget } from '../../lib/dom';
import { typeColor } from '../../lib/colors';
import { researchStore, useResearch } from '../research/researchStore';
import { REPLAY_SPEEDS, formatPct, tileLetter } from '../research/researchModel';

export function ReplayDock() {
  const rs = useResearch();
  const replay = rs.replay;

  /* 全局键盘（仅在导演台挂载期间生效；此时视图为 replay） */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      if (document.querySelector('.modal-backdrop')) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      const state = researchStore.getState().replay;
      if (!state) return;
      switch (event.key) {
        case ' ':
        case 'Spacebar':
          event.preventDefault();
          researchStore.replayToggle();
          break;
        case 'ArrowLeft':
          event.preventDefault();
          researchStore.replayStepBy(-1);
          break;
        case 'ArrowRight':
          event.preventDefault();
          researchStore.replayStepBy(1);
          break;
        case 'Home':
          event.preventDefault();
          researchStore.replayScrub(0);
          break;
        case 'End':
          event.preventDefault();
          researchStore.replayScrub(state.pieceCount);
          break;
        case 'Escape':
          event.preventDefault();
          researchStore.replayExit();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (!replay) return null;

  const pieces = replay.base.display.pieces;
  const total = pieces.length;
  const step = Math.max(0, Math.min(total, replay.step));
  const current = step > 0 ? pieces[step - 1] : null;
  const currentName = current
    ? replay.typeNames[current.type] ?? current.label ?? `类型 ${tileLetter(current.type)}`
    : null;
  let covered = 0;
  for (let i = 0; i < step; i++) covered += pieces[i].cells.length;
  const cellCount = replay.base.display.cellCount;
  const coveragePct = cellCount > 0 ? Math.min(100, (covered / cellCount) * 100) : 0;
  const progress = total > 0 ? step / total : 0;
  const playIcon = replay.playing ? <Pause size={14} aria-hidden="true" /> : replay.ended ? <RotateCcw size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />;
  const playText = replay.playing ? '暂停' : replay.ended ? '重播' : '播放';
  const playLabel = replay.playing ? '暂停回放' : replay.ended ? '重新播放' : '播放回放';

  return (
    <div
      className="replay-dock"
      data-testid="replay-dock"
      role="group"
      aria-label="回放导演台"
      data-playing={replay.playing ? 'true' : 'false'}
      data-speed={replay.speed}
      data-loop={replay.loop ? 'true' : 'false'}
    >
      <div className="replay-top">
        <div className="replay-heading">
          <span className="replay-kicker" title={`回放结果基于求解时骨牌：${replay.typeNames.join(' + ') || '—'}`}>
            <span className="replay-live-dot" aria-hidden="true" />
            <span>回放导演台</span>
            <span className="replay-source">· 求解时骨牌：{replay.typeNames.join(' + ') || '—'}</span>
          </span>
          <div className="replay-title" title={replay.base.title}>
            {replay.base.title}
          </div>
        </div>
        <div className="replay-top-tools">
          <div className="replay-speeds" role="group" aria-label="回放速度">
            {REPLAY_SPEEDS.map((speed) => {
              const active = replay.speed === speed;
              return (
                <button
                  key={speed}
                  type="button"
                  className={`replay-speed-btn ${active ? 'is-active' : ''}`}
                  data-testid={`replay-speed-${speed}`}
                  data-active={active ? 'true' : 'false'}
                  aria-pressed={active}
                  title={`${speed}× ${speed === 0.25 ? '慢放（约 2.6s / 块）' : speed === 1 ? '基准（约 650ms / 块）' : `约 ${Math.round(650 / speed)}ms / 块`}`}
                  onClick={() => researchStore.replaySetSpeed(speed)}
                >
                  {speed}×{speed === 0.25 ? <span className="replay-slow-tag">慢放</span> : null}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className={`replay-tool ${replay.loop ? 'is-active' : ''}`}
            data-testid="replay-loop"
            aria-pressed={replay.loop}
            title={replay.loop ? '循环播放：已开启（末尾停留约 0.9s / 速度后回到 0）' : '循环播放：已关闭'}
            onClick={() => researchStore.replayToggleLoop()}
          >
            <Repeat size={13} aria-hidden="true" />
            <span>循环</span>
          </button>
          <button
            type="button"
            className="replay-tool replay-tool--icon"
            data-testid="replay-restart"
            aria-label="从头重播"
            title="从头重播（step 0 开始播放）"
            onClick={() => researchStore.replayRestart()}
          >
            <RotateCcw size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="replay-tool replay-tool--exit"
            data-testid="replay-exit"
            title="退出回放并恢复结果视图 (Esc)"
            onClick={() => researchStore.replayExit()}
          >
            <X size={13} aria-hidden="true" />
            <span>退出</span>
          </button>
        </div>
      </div>

      <div className="replay-mid">
        <button
          type="button"
          className="replay-step-btn"
          data-testid="replay-prev"
          aria-label="上一步"
          title="上一步（←）"
          disabled={step <= 0}
          onClick={() => researchStore.replayStepBy(-1)}
        >
          <SkipBack size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`replay-playbtn ${replay.playing ? 'is-playing' : ''}`}
          data-testid="replay-play"
          aria-label={playLabel}
          aria-pressed={replay.playing}
          title={`${playLabel}（Space）`}
          onClick={() => researchStore.replayToggle()}
        >
          {playIcon}
          <span>{playText}</span>
        </button>
        <button
          type="button"
          className="replay-step-btn"
          data-testid="replay-next"
          aria-label="下一步"
          title="下一步（→）"
          disabled={step >= total && !replay.playing}
          onClick={() => researchStore.replayStepBy(1)}
        >
          <SkipForward size={15} aria-hidden="true" />
        </button>

        <input
          type="range"
          className="replay-scrub"
          data-testid="replay-scrubber"
          min={0}
          max={total}
          step={1}
          value={step}
          aria-label="回放进度"
          aria-valuetext={`已放置 ${step} / ${total} 块`}
          title="拖动定位回放进度（拖动时自动暂停）"
          style={{ '--replay-fill': `${(progress * 100).toFixed(2)}%` } as CSSProperties}
          onChange={(event) => researchStore.replayScrub(Number(event.target.value))}
        />

        <div className="replay-steplabel" data-testid="replay-step-label">
          已放置 <span className="mono-num">{step}</span> / <span className="mono-num">{total}</span> 块
        </div>
      </div>

      <div className="replay-bottom">
        <div className="replay-current" data-testid="replay-current-piece">
          {current ? (
            <>
              <span className="rdot" style={{ background: typeColor(current.type) }} aria-hidden="true" />
              <span>
                第 <b className="mono-num">{step}</b> 块 · {currentName}
              </span>
            </>
          ) : (
            <>
              <span className="rdot rdot--idle" aria-hidden="true" />
              <span>准备就绪 · 尚未放置骨牌</span>
            </>
          )}
        </div>
        <div className="replay-cover" data-testid="replay-coverage">
          覆盖 <span className="mono-num">{covered}</span> / <span className="mono-num">{cellCount}</span> 格 ·{' '}
          <span className="mono-num">{formatPct(coveragePct)}%</span>
        </div>
        <div className="replay-hints">
          <kbd className="kbd kbd--tiny">Space</kbd> 播放/暂停
          <kbd className="kbd kbd--tiny">←</kbd>
          <kbd className="kbd kbd--tiny">→</kbd> 单步
          <kbd className="kbd kbd--tiny">Esc</kbd> 退出
        </div>
      </div>
    </div>
  );
}
