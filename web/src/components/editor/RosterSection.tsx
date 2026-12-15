/**
 * 组合牌组（共享 roster，上限 4）：从库条目、推荐牌组或当前骨牌加入；条目可载入编辑器、移除。
 * 颜色按 roster 下标稳定映射到 TYPE_COLORS（T6 组合研究 / 回放必须复用该顺序）。
 * 稳定锚点：combo-roster、combo-add-current、combo-add-recommended、combo-entry-<i>、combo-load-<i>、combo-remove-<i>。
 */
import type { CSSProperties } from 'react';
import { Layers, PackagePlus, Sparkles, X } from 'lucide-react';
import { useWorkspace, workspaceStore, ROSTER_LIMIT } from '../../state/workspace';
import { TYPE_COLORS, TYPE_COLOR_NAMES } from '../../lib/colors';
import { normalizeCubes, vecEq } from '../../lib/polycube';
import { MiniTileIcon } from './MiniTileIcon';

export function RosterSection() {
  const { roster, tile } = useWorkspace();
  const currentNormalized = normalizeCubes(tile.cubes);
  const full = roster.length >= ROSTER_LIMIT;

  return (
    <section className="editor-card roster-section" aria-label="组合牌组">
      <div className="card-head">
        <span className="section-kicker">
          <Layers size={12} aria-hidden="true" /> COMBO ROSTER
        </span>
        <span className={`count-pill ${full ? 'count-pill--full' : ''}`} data-testid="roster-count">
          {roster.length} / {ROSTER_LIMIT}
        </span>
      </div>
      <p className="card-desc">
        组合研究与回放共用的类型牌组；颜色按牌组顺序固定映射。
        {roster.length < 2 ? '至少 2 种骨牌才能进行组合研究。' : ''}
      </p>

      <div className="roster-list" data-testid="combo-roster" data-count={roster.length}>
        {roster.length === 0 ? (
          <div className="roster-empty">
            <span className="roster-empty-icon">
              <PackagePlus size={16} />
            </span>
            <span>牌组为空。把当前骨牌加入，或从下方骨牌库点击加入按钮。</span>
          </div>
        ) : (
          roster.map((entry, index) => {
            const color = TYPE_COLORS[index % TYPE_COLORS.length];
            const active = vecEq(currentNormalized, entry.cubes);
            return (
              <div
                key={entry.uid}
                className={`roster-entry ${active ? 'is-active' : ''}`}
                data-testid={`combo-entry-${index}`}
                data-active={active ? 'true' : 'false'}
                style={{ '--entry-color': color } as CSSProperties}
              >
                <button
                  type="button"
                  className="roster-entry-main"
                  data-testid={`combo-load-${index}`}
                  onClick={() => workspaceStore.loadRosterEntry(entry.uid)}
                  title={`载入「${entry.name}」到编辑器`}
                >
                  <span className="roster-swatch" style={{ background: color }} aria-hidden="true">
                    <span className="roster-swatch-idx">{index + 1}</span>
                  </span>
                  <MiniTileIcon cubes={entry.cubes} color={color} className="roster-thumb" label={`${entry.name} 缩略图`} />
                  <span className="roster-info">
                    <span className="roster-name">{entry.name}</span>
                    <span className="roster-meta">
                      {entry.n} 联 · {TYPE_COLOR_NAMES[index % TYPE_COLOR_NAMES.length]}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost btn-xs roster-remove"
                  data-testid={`combo-remove-${index}`}
                  onClick={() => workspaceStore.removeRosterEntry(entry.uid)}
                  aria-label={`从牌组移除 ${entry.name}`}
                  title="从牌组移除"
                >
                  <X size={14} />
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="roster-actions">
        <button
          type="button"
          className="btn btn-ghost btn-sm roster-add-current"
          data-testid="combo-add-current"
          onClick={() => workspaceStore.addCurrentToRoster()}
          title="把当前编辑骨牌加入组合牌组"
        >
          <PackagePlus size={14} /> 当前骨牌入组
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          data-testid="combo-add-recommended"
          onClick={() => workspaceStore.useRecommendedRoster()}
          title="一键加入推荐入门牌组（P 五连方柱 + U 五连方柱）"
        >
          <Sparkles size={14} /> 推荐牌组
        </button>
      </div>
      {roster.length > 0 && roster.length < ROSTER_LIMIT ? (
        <p className="roster-tip">
          点击条目载入编辑器；点 <span className="mono">×</span> 移除。
        </p>
      ) : null}
    </section>
  );
}
