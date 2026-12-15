/**
 * 有限空间配置：盒尺寸 / 目标 / 对称群 / 策略 / 时间；参与骨牌列表（默认跟随当前骨牌）；
 * 高级：每种至少使用一次 + 每种最多数量。
 */
import { Boxes, Minus, Plus, RotateCcw, X } from 'lucide-react';
import { typeColor } from '../../lib/colors';
import { useWorkspace } from '../../state/workspace';
import { MiniTileIcon } from '../editor/MiniTileIcon';
import { Advanced, Field, StrategyControl, SymmetryControl, Switch, TimeControl, Segmented } from './ConfigControls';
import { researchStore, useResearch } from './researchStore';
import {
  BOX_SOFT_HINT_CELLS,
  MAX_BOX_CELLS,
  MAX_RESEARCH_TILES,
  OBJECTIVE_OPTIONS,
  effectiveFiniteTiles,
  objectiveLabel,
  parseBox,
  parseMaxCount,
  slotFromCurrent,
  type FiniteConfigState,
} from './researchModel';

type BoxAxis = 'x' | 'y' | 'z';

const BOX_FIELDS: { axis: BoxAxis; key: 'boxX' | 'boxY' | 'boxZ' }[] = [
  { axis: 'x', key: 'boxX' },
  { axis: 'y', key: 'boxY' },
  { axis: 'z', key: 'boxZ' },
];

export function FiniteConfig() {
  const ws = useWorkspace();
  const cfg = useResearch().configs.finite;
  const eff = effectiveFiniteTiles(cfg, ws);
  const curSlot = slotFromCurrent(ws);
  const box = parseBox(cfg);

  const maxErrors: (string | null)[] = eff.map((slot, index) => {
    const parsed = parseMaxCount(cfg.maxCounts[index] ?? '');
    if (parsed === 'invalid') return `「${slot.name}」最多数量需为非负整数`;
    if (cfg.requireAll && parsed !== null && parsed < 1) return `「${slot.name}」要求至少 1 块，最多数量为 ${parsed} 冲突`;
    if (parsed !== null && parsed < 0) return `「${slot.name}」最多数量不能为负`;
    return null;
  });

  const currentInList = !!curSlot && eff.some((slot) => slot.freeId === curSlot.freeId);
  const addCurrentDisabled = !curSlot || currentInList || eff.length >= MAX_RESEARCH_TILES;

  const updateBox = (key: 'boxX' | 'boxY' | 'boxZ', value: string): void => {
    researchStore.setFiniteConfig({ [key]: value } as Partial<FiniteConfigState>);
  };

  return (
    <>
      <section className="rcard" aria-label="盒与目标">
        <div className="rcard-head">
          <span className="section-kicker">
            <Boxes size={12} aria-hidden="true" /> 盒与目标
          </span>
          <span className="rcard-note">每边 1–16 · 总格 ≤ {MAX_BOX_CELLS}</span>
        </div>
        <div className="rbox-grid">
          {BOX_FIELDS.map(({ axis, key }) => (
            <label className="rbox-field" key={axis}>
              <span className="mini-label rbox-axis">{axis.toUpperCase()} 轴</span>
              <input
                className="input rbox-input mono-num"
                data-testid={`finite-box-${axis}`}
                type="number"
                inputMode="numeric"
                min={1}
                max={16}
                step={1}
                value={cfg[key]}
                aria-label={`盒尺寸 ${axis.toUpperCase()}`}
                onChange={(event) => updateBox(key, event.target.value)}
                onBlur={() => researchStore.commitFiniteBox(axis)}
              />
            </label>
          ))}
        </div>
        <div className="rbox-meta">
          <span>
            总格数 <b className="mono-num">{box.boxCells !== null ? box.boxCells : '—'}</b>
          </span>
          <span className="rbox-dim mono-num">
            {box.x !== null && box.y !== null && box.z !== null ? `${box.x} × ${box.y} × ${box.z}` : '1–16'}
            <span className="rbox-dim-arrow"> → {box.boxCells !== null ? `${box.boxCells} 格` : '待输入'}</span>
          </span>
        </div>
        {!box.ok ? (
          <div className="rnotice rnotice--error" data-testid="finite-box-error">
            {box.error}
          </div>
        ) : null}
        {box.ok && box.boxCells !== null && box.boxCells > BOX_SOFT_HINT_CELLS ? (
          <div className="rnotice rnotice--warn" data-testid="finite-box-hint">
            盒内共 {box.boxCells} 格（&gt; {BOX_SOFT_HINT_CELLS}）：精确搜索可能较慢，引擎会自动使用时间预算控制；可考虑“启发式快速”策略或缩小盒尺寸。
          </div>
        ) : null}
        <Field label="目标" hint={OBJECTIVE_OPTIONS.find((option) => option.value === cfg.objective)?.desc}>
          <Segmented
            ariaLabel="盒内目标"
            testid="finite-objective"
            value={cfg.objective}
            onChange={(next) => researchStore.setFiniteConfig({ objective: next as FiniteConfigState['objective'] })}
            options={OBJECTIVE_OPTIONS.map((option) => ({
              value: option.value,
              label: option.label,
              title: option.desc,
              testid: `objective-${option.value}`,
            }))}
          />
        </Field>
        <Field label="对称群" hint="允许的骨牌朝向集合；与全空间研究一致。">
          <SymmetryControl
            testid="finite-symmetry"
            value={cfg.symmetry}
            onChange={(symmetry) => researchStore.setFiniteConfig({ symmetry })}
          />
        </Field>
        <Field label="搜索策略">
          <StrategyControl
            kind="finite"
            testid="finite-strategy"
            value={cfg.strategy}
            onChange={(strategy) => researchStore.setFiniteConfig({ strategy })}
          />
        </Field>
        <Field label="时间预算" hint="超时后如实返回预算内最佳构造；未穷尽时不会声称最优。">
          <TimeControl
            testid="finite-time"
            value={cfg.timeSec}
            onChange={(timeSec) => researchStore.setFiniteConfig({ timeSec })}
          />
        </Field>
      </section>

      <section className="rcard" aria-label="参与骨牌">
        <div className="rcard-head">
          <span className="section-kicker">参与骨牌</span>
          <span className="rcard-note">
            {eff.length} / {MAX_RESEARCH_TILES} 种{cfg.followCurrent ? ' · 跟随当前' : ' · 固定集合'}
          </span>
        </div>
        <div className="rtilelist" data-testid="finite-tiles">
          {eff.length === 0 ? (
            <div className="rnotice rnotice--warn">
              当前没有参与堆叠的骨牌。请在左侧搭建当前骨牌，或从组合牌组导入/追加骨牌。
            </div>
          ) : null}
          {eff.map((slot, index) => (
            <div className="rtile-row" key={slot.uid} data-testid={`finite-tile-${index}`}>
              <span className="rdot" style={{ background: typeColor(index) }} aria-hidden="true" />
              <MiniTileIcon
                cubes={slot.cubes}
                color={typeColor(index)}
                className="rtile-thumb rtile-thumb--sm"
                label={`${slot.name} 缩略图`}
              />
              <div className="rtile-main">
                <div className="rtile-rowname">{slot.name || '未命名骨牌'}</div>
                <div className="rtile-meta">
                  {slot.n} 联 · 类型 {String.fromCharCode(65 + index)}（{['青瓷', '琥珀', '紫晶', '珊瑚'][index] ?? '类型'}）
                  {index === 0 && cfg.followCurrent ? ' · 跟随当前骨牌' : ''}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-icon btn-ghost btn-xs"
                data-testid={`finite-remove-${index}`}
                aria-label={`移除 ${slot.name}`}
                title={eff.length <= 1 ? '至少保留 1 种参与骨牌' : `移除 ${slot.name}`}
                disabled={eff.length <= 1}
                onClick={() => researchStore.finiteRemoveTile(index)}
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
        <div className="rtile-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            data-testid="finite-add-current"
            disabled={addCurrentDisabled}
            onClick={() => researchStore.finiteAddCurrent()}
            title={
              !curSlot
                ? '当前骨牌为空或不合法'
                : currentInList
                  ? '当前骨牌已在参与列表中'
                  : eff.length >= MAX_RESEARCH_TILES
                    ? '最多 4 种骨牌'
                    : '把当前编辑骨牌追加进参与列表'
            }
          >
            <Plus size={13} aria-hidden="true" /> 加入当前骨牌
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            data-testid="finite-use-roster"
            disabled={ws.roster.length === 0}
            onClick={() => researchStore.finiteUseRoster()}
            title={ws.roster.length === 0 ? '组合牌组为空，请在左侧加入骨牌' : '用组合牌组替换参与列表'}
          >
            导入组合牌组
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            data-testid="finite-add-roster"
            disabled={ws.roster.length === 0 || eff.length >= MAX_RESEARCH_TILES}
            onClick={() => researchStore.finiteAddRoster()}
            title={ws.roster.length === 0 ? '组合牌组为空' : '把牌组中尚未包含的骨牌追加进来'}
          >
            <Plus size={13} aria-hidden="true" /> 追加牌组
          </button>
          {!cfg.followCurrent ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              data-testid="finite-follow-current"
              disabled={!curSlot}
              onClick={() => researchStore.finiteResetToCurrent()}
              title="只研究当前编辑骨牌，并随编辑同步"
            >
              <RotateCcw size={12} aria-hidden="true" /> 仅当前骨牌
            </button>
          ) : null}
        </div>
        <p className="rhint">
          <Plus size={11} aria-hidden="true" /> 列表顺序即类型顺序（颜色、计数、回放一致）。
          {cfg.followCurrent
            ? '当前默认只研究编辑中的骨牌，并随编辑实时同步；手动增删后转为固定集合。'
            : '已固定参与集合：编辑当前骨牌不会改变本列表；可用“仅当前骨牌”恢复跟随。'}
        </p>
      </section>

      <section className="rcard" aria-label="数量约束">
        <Advanced
          label="数量约束与高级设置"
          summary={cfg.requireAll ? '每种 ≥ 1 块' : '数量不限'}
          testid="finite-advanced"
        >
          <Switch
            testid="finite-require-all"
            checked={cfg.requireAll}
            onChange={(requireAll) => researchStore.setFiniteConfig({ requireAll })}
            label="每种至少使用一次"
            hint="映射为 requireAllTypes=true，并把每种骨牌的最少数量提升到 1；与“最多 0 块”冲突时将禁止运行。"
          />
          <div className="rmax-block">
            <div className="rfield-labelrow">
              <span className="field-label">每种最多数量</span>
              <span className="rfield-hint">留空 = 不限 · 0 = 禁用</span>
            </div>
            <div className="rmax-list">
              {eff.map((slot, index) => (
                <div className="rmax-row" key={slot.uid}>
                  <span className="rdot" style={{ background: typeColor(index) }} aria-hidden="true" />
                  <span className="rmax-name" title={slot.name}>
                    {slot.name}
                  </span>
                  <input
                    className="input rmax-input mono-num"
                    data-testid={`finite-max-${index}`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    placeholder="不限"
                    value={cfg.maxCounts[index] ?? ''}
                    aria-label={`${slot.name} 最多数量`}
                    onChange={(event) => researchStore.setFiniteMaxCount(index, event.target.value)}
                  />
                  <span className="rmax-unit">块</span>
                </div>
              ))}
              {eff.length === 0 ? <p className="rfield-hint">暂无参与骨牌，无法设置数量约束。</p> : null}
            </div>
            {maxErrors.some((error) => error !== null) ? (
              <div className="rnotice rnotice--error">
                {maxErrors
                  .filter((error): error is string => error !== null)
                  .map((error, index) => (
                    <span key={index}>{error}</span>
                  ))}
              </div>
            ) : null}
          </div>
          <p className="rfield-hint">
            当前目标：{objectiveLabel(cfg.objective)}。最少数量由“每种至少使用一次”统一控制（0 或 1）；请求会同时携带
            requireAllTypes、minCounts 与 maxCounts，保证三者一致。
          </p>
          <div className="rform-foot">
            <span className="rform-foot-item">
              <Minus size={11} aria-hidden="true" /> 0 = 禁用该类型
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => researchStore.setFiniteConfig({ maxCounts: [] })}
              title="清空所有最多数量限制"
            >
              清空数量上限
            </button>
          </div>
        </Advanced>
      </section>
    </>
  );
}
