/**
 * 组合配置：共享牌组（2–4 种，顺序即类型顺序与颜色顺序）+ 要求全部使用 / 对称群 / 策略 / 时间 / 高级预算。
 * 组合研究提交到全空间接口（kind=infinite，tiles 来自 roster）。
 */
import { Combine, Layers, Plus, Sparkles } from 'lucide-react';
import { TYPE_COLORS, hexToRgba } from '../../lib/colors';
import { useWorkspace, workspaceStore } from '../../state/workspace';
import { MiniTileIcon } from '../editor/MiniTileIcon';
import { Advanced, BudgetControl, Field, StrategyControl, SymmetryControl, Switch, TimeControl } from './ConfigControls';
import { researchStore, useResearch } from './researchStore';
import { MAX_RESEARCH_TILES } from './researchModel';

export function ComboConfig() {
  const ws = useWorkspace();
  const cfg = useResearch().configs.combo;
  const roster = ws.roster;
  const currentValid = ws.stats.valid && ws.tile.cubes.length > 0;
  const currentInRoster = currentValid && roster.some((entry) => entry.freeId === ws.stats.freeId);
  const canRecommend = ws.presets.length > 0;

  return (
    <>
      <section className="rcard" aria-label="组合牌组">
        <div className="rcard-head">
          <span className="section-kicker">
            <Combine size={12} aria-hidden="true" /> 共享组合牌组
          </span>
          <span className="rcard-note">
            {roster.length} / {MAX_RESEARCH_TILES} 种 · 顺序即类型顺序
          </span>
        </div>
        <div className="rtilelist" data-testid="combo-panel-roster" data-count={roster.length}>
          {roster.length === 0 ? (
            <div className="rnotice rnotice--warn">
              <Layers size={14} aria-hidden="true" />
              <span>组合研究至少 2 种骨牌（最多 4 种）。请在左侧建模工坊的「组合牌组」中把预设或当前骨牌加入，或使用下方推荐牌组。</span>
            </div>
          ) : null}
          {roster.map((entry, index) => (
            <div className="rtile-row" key={entry.uid} data-testid={`combo-panel-entry-${index}`}>
              <span className="rdot" style={{ background: TYPE_COLORS[index % TYPE_COLORS.length] }} aria-hidden="true" />
              <MiniTileIcon
                cubes={entry.cubes}
                color={TYPE_COLORS[index % TYPE_COLORS.length]}
                className="rtile-thumb rtile-thumb--sm"
                label={`${entry.name} 缩略图`}
              />
              <div className="rtile-main">
                <div className="rtile-rowname">{entry.name || '未命名骨牌'}</div>
                <div className="rtile-meta">
                  {entry.n} 联 · 类型 {String.fromCharCode(65 + index)}
                </div>
              </div>
              <span
                className="rtype-tag"
                style={{ color: TYPE_COLORS[index % TYPE_COLORS.length], borderColor: hexToRgba(TYPE_COLORS[index % TYPE_COLORS.length], 0.34), background: hexToRgba(TYPE_COLORS[index % TYPE_COLORS.length], 0.08) }}
                title={`类型 ${String.fromCharCode(65 + index)} · 回放与图例使用该颜色`}
              >
                T{index}
              </span>
            </div>
          ))}
        </div>
        {roster.length === 1 ? (
          <div className="rnotice rnotice--info">
            <span>还需要 1 种骨牌才能开始组合研究；可在左侧继续加入，或点击“推荐牌组”。</span>
          </div>
        ) : null}
        <div className="rtile-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            data-testid="research-combo-add-current"
            disabled={!currentValid || roster.length >= MAX_RESEARCH_TILES || currentInRoster}
            onClick={() => workspaceStore.addCurrentToRoster()}
            title={
              !currentValid
                ? '当前骨牌为空或不合法'
                : currentInRoster
                  ? '当前骨牌已在组合牌组中'
                  : roster.length >= MAX_RESEARCH_TILES
                    ? '牌组已满（最多 4 种）'
                    : '把当前编辑骨牌加入共享组合牌组'
            }
          >
            <Plus size={13} aria-hidden="true" /> 加入当前骨牌
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            data-testid="research-combo-recommended"
            disabled={!canRecommend}
            onClick={() => workspaceStore.useRecommendedRoster()}
            title={canRecommend ? '加入入门推荐搭配：P 五连方柱 + U 五连方柱' : '预设库尚未加载完成'}
          >
            <Sparkles size={13} aria-hidden="true" /> 推荐牌组
          </button>
        </div>
        <p className="rhint">
          组合牌组由左侧「组合牌组」统一维护（顺序 = type 下标 = 颜色 = 回放顺序）。想在有限盒中研究组合，请切换到“有限空间”并点击“导入组合牌组”。
        </p>
      </section>

      <section className="rcard" aria-label="组合推理配置">
        <div className="rcard-head">
          <span className="section-kicker">推理配置</span>
          <span className="rcard-note">周期盒 · 多类型计数</span>
        </div>
        <Switch
          testid="combo-require-all"
          checked={cfg.requireAll}
          onChange={(requireAll) => researchStore.setComboConfig({ requireAll })}
          label="要求每种至少使用一次"
          hint="多骨牌周期构造中每种骨牌至少出现一块（requireAllTypes=true）。关闭后允许只使用部分类型。"
        />
        <Field label="对称群" hint="允许的骨牌朝向集合；镜像会同时作用于牌组中的所有骨牌。">
          <SymmetryControl
            testid="combo-symmetry"
            value={cfg.symmetry}
            onChange={(symmetry) => researchStore.setComboConfig({ symmetry })}
          />
        </Field>
        <Field label="搜索策略">
          <StrategyControl
            kind="infinite"
            testid="combo-strategy"
            value={cfg.strategy}
            onChange={(strategy) => researchStore.setComboConfig({ strategy })}
          />
        </Field>
        <Field label="时间预算" hint="组合周期搜索通常比单骨牌更耗时，可根据牌组规模适当加大预算。">
          <TimeControl
            testid="combo-time"
            value={cfg.timeSec}
            onChange={(timeSec) => researchStore.setComboConfig({ timeSec })}
          />
        </Field>
        <Advanced summary={`周期 ${cfg.periodBudget} 格 · 启发式 ${cfg.heuristicBudget} 格`} testid="combo-advanced">
          <Field label="周期预算" hint="周期盒精确覆盖枚举的最大周期盒体积（需可表示为各类型体积的非负组合）。">
            <BudgetControl
              kind="period"
              testid="combo-period-budget"
              value={cfg.periodBudget}
              onChange={(periodBudget) => researchStore.setComboConfig({ periodBudget })}
            />
          </Field>
          <Field label="启发式预算" hint="启发式搜索使用的周期盒体积上限。">
            <BudgetControl
              kind="heuristic"
              testid="combo-heuristic-budget"
              value={cfg.heuristicBudget}
              onChange={(heuristicBudget) => researchStore.setComboConfig({ heuristicBudget })}
            />
          </Field>
        </Advanced>
      </section>
    </>
  );
}
