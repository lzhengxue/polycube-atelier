/**
 * 全空间（单骨牌）配置：当前骨牌摘要 + 对称群 / 策略 / 时间预算 + 高级预算。
 * 所有改动即时写入研究 store；运行前校验由 researchModel 统一完成。
 */
import { Infinity as InfinityIcon, Layers, ShieldQuestion } from 'lucide-react';
import { TYPE_COLORS } from '../../lib/colors';
import { useWorkspace } from '../../state/workspace';
import { MiniTileIcon } from '../editor/MiniTileIcon';
import { Advanced, BudgetControl, Field, StrategyControl, SymmetryControl, TimeControl } from './ConfigControls';
import { researchStore, useResearch } from './researchStore';
import { shortId } from './researchModel';

export function InfiniteConfig() {
  const ws = useWorkspace();
  const cfg = useResearch().configs.infinite;
  const valid = ws.stats.valid && ws.tile.cubes.length > 0;
  const inRoster = valid && ws.roster.length > 1 && ws.roster.some((entry) => entry.freeId === ws.stats.freeId);

  return (
    <>
      <section className="rcard" aria-label="当前骨牌">
        <div className="rcard-head">
          <span className="section-kicker">
            <InfinityIcon size={12} aria-hidden="true" /> 当前骨牌
          </span>
          <span className="rcard-note">单骨牌 · 全空间</span>
        </div>
        {valid ? (
          <div className="rtile" data-testid="infinite-current-tile">
            <MiniTileIcon
              cubes={ws.tile.cubes}
              color={TYPE_COLORS[0]}
              className="rtile-thumb"
              label={`${ws.tile.name || '当前骨牌'} 缩略图`}
            />
            <div className="rtile-main">
              <div className="rtile-name">{ws.tile.name || '未命名骨牌'}</div>
              <div className="rtile-meta">
                <span className="mono-num">{ws.stats.volume}</span> 联 · 包围盒 {ws.stats.bbox.join('×')} ·{' '}
                {ws.stats.chiral ? '手性' : '非手性'} · {ws.stats.orientationCounts.full} 朝向
              </div>
              <div className="rtile-id" title={`freeId: ${ws.stats.freeId}`}>
                自由规范 ID <span className="mono">{shortId(ws.stats.freeId)}</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="rnotice rnotice--warn">
            <ShieldQuestion size={14} aria-hidden="true" />
            <span>当前骨牌为空。请在左侧建模工坊搭建一枚面连通骨牌，或从预设库载入后再开始全空间推理。</span>
          </div>
        )}
        {inRoster ? (
          <p className="rhint">
            <Layers size={12} aria-hidden="true" /> 当前骨牌也在组合牌组中；如需 2–4 种骨牌联合研究，请切换到“组合”面板。
          </p>
        ) : null}
      </section>

      <section className="rcard" aria-label="全空间推理配置">
        <div className="rcard-head">
          <span className="section-kicker">推理配置</span>
          <span className="rcard-note">周期构造 · 格点证书</span>
        </div>
        <Field label="对称群" hint="决定允许的朝向集合：仅平移 1 个、旋转 24 个、旋转 + 镜像 48 个。">
          <SymmetryControl
            testid="infinite-symmetry"
            value={cfg.symmetry}
            onChange={(symmetry) => researchStore.setInfiniteConfig({ symmetry })}
          />
        </Field>
        <Field label="搜索策略">
          <StrategyControl
            kind="infinite"
            testid="infinite-strategy"
            value={cfg.strategy}
            onChange={(strategy) => researchStore.setInfiniteConfig({ strategy })}
          />
        </Field>
        <Field label="时间预算" hint="引擎在预算内自行收尾；超时不会丢失已找到的最佳构造。">
          <TimeControl
            testid="infinite-time"
            value={cfg.timeSec}
            onChange={(timeSec) => researchStore.setInfiniteConfig({ timeSec })}
          />
        </Field>
        <Advanced summary={`周期 ${cfg.periodBudget} 格 · 启发式 ${cfg.heuristicBudget} 格`} testid="infinite-advanced">
          <Field label="周期预算" hint="周期盒精确覆盖枚举的最大周期盒体积（轴对齐盒 x·y·z）。">
            <BudgetControl
              kind="period"
              testid="infinite-period-budget"
              value={cfg.periodBudget}
              onChange={(periodBudget) => researchStore.setInfiniteConfig({ periodBudget })}
            />
          </Field>
          <Field label="启发式预算" hint="启发式搜索使用的周期盒体积上限，越大越可能找到高密度构造。">
            <BudgetControl
              kind="heuristic"
              testid="infinite-heuristic-budget"
              value={cfg.heuristicBudget}
              onChange={(heuristicBudget) => researchStore.setInfiniteConfig({ heuristicBudget })}
            />
          </Field>
        </Advanced>
      </section>
    </>
  );
}
