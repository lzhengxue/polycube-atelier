/**
 * 结果视图：结论卡 → 证书卡 → 密度曲线 + 运行摘要 → 推理阶段 → 推理轨迹 → 回放/编辑操作。
 * 结果过期（resultStale 或输入指纹变化）时显示醒目提示，但不隐藏/篡改已有结论。
 */
import { History, Info, PlayCircle, RotateCcw, SquarePen, Tags } from 'lucide-react';
import type { ResearchMode } from '../../types';
import { workspaceStore } from '../../state/workspace';
import { CertCard } from './CertCard';
import { DensityChart } from './DensityChart';
import { DoneProgressSummary, PhaseList, TraceList } from './PhaseTrace';
import { VerdictCard } from './VerdictCard';
import { researchStore, replayAvailability, useResearch } from './researchStore';
import { formatPct, resultDensityPct, resultTileNames, type ModeResult } from './researchModel';

function ResultActions({ replayReason, replayAvailable, replayPieceCount }: { replayReason: string | null; replayAvailable: boolean; replayPieceCount: number }) {
  return (
    <section className="rcard rcard--actions" aria-label="结果操作" data-testid="result-actions">
      <div className="ractions-row">
        <button
          type="button"
          className="btn btn-primary rbtn-replay"
          data-testid="replay-button"
          data-available={replayAvailable ? 'true' : 'false'}
          disabled={!replayAvailable}
          title={replayReason ?? '回放当前构造：逐块出现，可慢放、单步、拖动、循环'}
          onClick={() => researchStore.enterReplay()}
        >
          <PlayCircle size={15} aria-hidden="true" /> 回放最优构造
          {replayAvailable ? <span className="btn-count">{replayPieceCount} 块</span> : null}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm rbtn-edit"
          data-testid="research-goto-edit"
          onClick={() => workspaceStore.exitToEdit()}
          title="回到建模视图（也可使用视口左上角的“建模”切换）"
        >
          <SquarePen size={13} aria-hidden="true" /> 返回建模视图
        </button>
      </div>
      <p className="ractions-hint">
        {replayAvailable ? (
          <>
            逐块出现 · 0.25× 慢放 · 循环 · 键盘 <kbd className="kbd kbd--tiny">Space</kbd> 播放/暂停、
            <kbd className="kbd kbd--tiny">←</kbd>
            <kbd className="kbd kbd--tiny">→</kbd> 单步、<kbd className="kbd kbd--tiny">Esc</kbd> 退出
          </>
        ) : (
          replayReason
        )}
      </p>
      <p className="ractions-hint rractions-hint--muted">
        <Info size={11} aria-hidden="true" /> 可随时用视口左上角的“建模 / 结果”切回编辑视图或再次查看结果；重新运行会替换该模式当前结果。
      </p>
    </section>
  );
}

export function ResultView({ meta, mode, stale }: { meta: ModeResult; mode: ResearchMode; stale: boolean }) {
  const rs = useResearch();
  const availability = replayAvailability(rs, mode);
  const densityPct = resultDensityPct(meta.result);
  const sampleCount = meta.samples.length;
  const sourceNames = resultTileNames(meta.result, meta.tileNames);
  const sourceTiles = meta.result.tiles;

  return (
    <div className="rresult" data-testid="research-result" data-mode={mode} data-verdict={meta.result.verdict.code}>
      {stale ? (
        <div className="rnotice rnotice--stale" data-testid="result-stale-notice" role="status">
          <History size={14} aria-hidden="true" />
          <span>当前结果基于修改前的骨牌，模型已变化；可重新运行以更新结果（旧结果仍保留供参考）。</span>
        </div>
      ) : null}

      <div className={`rsource ${stale ? 'rsource--stale' : ''}`} data-testid="result-source" data-stale={stale ? 'true' : 'false'}>
        <span className="rsource-kicker">
          <Tags size={11} aria-hidden="true" /> 结果来源
        </span>
        <span className="rsource-tiles">
          {sourceNames.map((name, index) => (
            <span className="rsource-tile" key={`${name}-${index}`}>
              <i style={{ background: ['#45e0c4', '#ffb454', '#9b9bff', '#ff7891'][index % 4] }} aria-hidden="true" />
              <span className="rsource-name">{name}</span>
              <span className="rsource-n">{sourceTiles[index]?.volume ?? '—'} 联</span>
            </span>
          ))}
        </span>
        <span className="rsource-note">
          求解时骨牌与输入{stale ? '已变化：当前编辑器 / 配置与结果不一致，重新运行后才会更新' : '一致；已保存结果不随配置预览改变'}
        </span>
      </div>

      <VerdictCard meta={meta} />
      <CertCard meta={meta} />

      <section className="rcard rcard--chart" aria-label="最佳密度曲线">
        <div className="rcard-head">
          <span className="section-kicker">最佳密度曲线</span>
          <span className="rcard-note">
            {sampleCount} 个采样 · 最终 {formatPct(densityPct)}%
          </span>
        </div>
        <DensityChart samples={meta.samples} />
        <DoneProgressSummary
          kind={meta.kind}
          phases={meta.phases}
          elapsedMs={meta.elapsedMs}
          densityPct={densityPct}
          verdictTitle={meta.result.verdict.title}
        />
      </section>

      <PhaseList phases={meta.phases} kind={meta.kind} />
      <TraceList trace={meta.trace} kind={meta.kind} />

      <ResultActions
        replayAvailable={availability.available}
        replayReason={availability.reason}
        replayPieceCount={availability.pieceCount}
      />

      <p className="rresult-foot">
        <RotateCcw size={11} aria-hidden="true" /> 使用下方“重新推理”按钮可在当前配置下再次运行；新结果将替换本结果。
      </p>
    </div>
  );
}
