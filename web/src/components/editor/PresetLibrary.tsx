/**
 * 骨牌库：预设（动态读取 /presets.json，分组 + 标签 + 搜索）与「我的骨牌」（localStorage）。
 * 稳定锚点：preset-list、preset-tab-<group>、preset-<id>、preset-add-to-roster-<id>、
 *           mytile-<id>、mytile-add-to-roster-<id>、mytile-rename-<id>、mytile-delete-<id>。
 */
import { useMemo, useState, type CSSProperties } from 'react';
import {
  Check,
  ChevronDown,
  Library,
  PackagePlus,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import type { MyTile, PresetDef, PresetGroupId, Vec3 } from '../../types';
import { useWorkspace, workspaceStore } from '../../state/workspace';
import { PRESET_GROUPS, filterPresets, tagTone } from '../../lib/presets';
import { normalizeCubes, vecEq } from '../../lib/polycube';
import { MiniTileIcon } from './MiniTileIcon';
import type { EditorDialog } from './EditorDialogs';

const PRESET_ACCENTS = ['#45e0c4', '#7fd8ff', '#ffb454', '#a5a0ff', '#ff8fa1', '#8fe388', '#f0cf7a'];
const MY_ACCENT = '#ffb454';

interface Props {
  onOpenDialog: (dialog: EditorDialog) => void;
}

function matchesQuery(name: string, tags: readonly string[], query: string): boolean {
  if (!query) return true;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return name.toLowerCase().includes(q) || tags.some((t) => t.toLowerCase().includes(q));
}

export function PresetLibrary({ onOpenDialog }: Props) {
  const { presets, presetsStatus, presetsError, myTiles, tile, roster } = useWorkspace();
  const [group, setGroup] = useState<PresetGroupId>('all');
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState(false);

  const normalize = (cubes: readonly Vec3[]) => normalizeCubes(cubes);

  const activePresetId = tile.presetId && !tile.dirty && tile.customId === null ? tile.presetId : null;
  const activeMyId = tile.customId && !tile.dirty ? tile.customId : null;

  const accentById = useMemo(() => {
    const map = new Map<string, string>();
    presets.forEach((p, i) => map.set(p.id, PRESET_ACCENTS[i % PRESET_ACCENTS.length]));
    return map;
  }, [presets]);

  const visiblePresets = useMemo(() => {
    const base = group === 'mine' ? [] : filterPresets(presets, group);
    return base.filter((p) => matchesQuery(p.name, p.tags, query) || matchesQuery(p.subtitle ?? '', p.tags, query));
  }, [presets, group, query]);

  const visibleMyTiles = useMemo(() => {
    if (group !== 'all' && group !== 'mine') return [];
    return myTiles.filter((m) => matchesQuery(m.name, ['我的骨牌'], query));
  }, [myTiles, group, query]);

  const groups = useMemo(() => {
    return PRESET_GROUPS.map((g) => ({
      ...g,
      count: g.id === 'all' ? presets.length : filterPresets(presets, g.id).length,
    }));
  }, [presets]);

  const inRoster = (cubes: readonly Vec3[]) => {
    const normalized = normalize(cubes);
    return roster.some((r) => vecEq(r.cubes, normalized));
  };

  const renderMyTile = (m: MyTile) => {
    const active = activeMyId === m.id;
    return (
      <div key={m.id} className={`preset-card preset-card--mine ${active ? 'is-active' : ''}`} data-testid={`mytile-card-${m.id}`}>
        <button
          type="button"
          className="preset-main"
          data-testid={`mytile-${m.id}`}
          onClick={() => workspaceStore.loadMyTile(m)}
          title={`载入「${m.name}」到编辑器`}
        >
          <span className="preset-thumb preset-thumb--mine">
            <MiniTileIcon cubes={m.cubes} color={MY_ACCENT} className="preset-thumb-svg" label={`${m.name} 缩略图`} />
          </span>
          <span className="preset-info">
            <span className="preset-name-row">
              <span className="preset-name">{m.name}</span>
            </span>
            <span className="preset-sub">
              {m.n} 联 · 我的骨牌 · {new Date(m.createdAt).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })}
            </span>
          </span>
          <span className="preset-n-badge">{m.n}</span>
        </button>
        <div className="mine-actions">
          <button
            type="button"
            className={`btn btn-icon btn-ghost btn-xs ${inRoster(m.cubes) ? 'is-added' : ''}`}
            data-testid={`mytile-add-to-roster-${m.id}`}
            onClick={() => workspaceStore.addMyTileToRoster(m)}
            aria-label={`将 ${m.name} 加入组合牌组`}
            title="加入组合牌组"
            disabled={inRoster(m.cubes)}
          >
            {inRoster(m.cubes) ? <Check size={13} /> : <PackagePlus size={13} />}
          </button>
          <button
            type="button"
            className="btn btn-icon btn-ghost btn-xs"
            data-testid={`mytile-rename-${m.id}`}
            onClick={() => onOpenDialog({ type: 'rename', id: m.id, name: m.name })}
            aria-label={`重命名 ${m.name}`}
            title="重命名"
          >
            <Pencil size={13} />
          </button>
          <button
            type="button"
            className="btn btn-icon btn-ghost btn-xs danger-hover"
            data-testid={`mytile-delete-${m.id}`}
            onClick={() => workspaceStore.deleteMyTile(m.id)}
            aria-label={`删除 ${m.name}`}
            title="删除我的骨牌"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>
    );
  };

  const renderPreset = (p: PresetDef) => {
    const active = activePresetId === p.id;
    const added = inRoster(p.cubes);
    const accent = accentById.get(p.id) ?? PRESET_ACCENTS[0];
    return (
      <div key={p.id} className={`preset-card ${active ? 'is-active' : ''}`} data-active={active ? 'true' : 'false'}>
        <button
          type="button"
          className="preset-main"
          data-testid={`preset-${p.id}`}
          data-preset-id={p.id}
          onClick={() => workspaceStore.loadPreset(p)}
          title={p.note ?? `载入「${p.name}」`}
        >
          <span className="preset-thumb" style={{ '--thumb-accent': accent } as CSSProperties}>
            <MiniTileIcon cubes={p.cubes} color={accent} className="preset-thumb-svg" label={`${p.name} 缩略图`} />
          </span>
          <span className="preset-info">
            <span className="preset-name-row">
              <span className="preset-name">{p.name}</span>
              {active ? <span className="active-mark">编辑中</span> : null}
            </span>
            <span className="preset-sub">{p.subtitle ?? p.tags.join(' · ')}</span>
            <span className="preset-tags">
              {p.tags.slice(0, 3).map((tag) => (
                <span key={tag} className={`tag tag--${tagTone(tag)}`}>
                  {tag}
                </span>
              ))}
            </span>
          </span>
          <span className="preset-n-badge" title={`${p.n} 联`}>
            {p.n}
            <small>联</small>
          </span>
        </button>
        <button
          type="button"
          className={`preset-add-btn ${added ? 'is-added' : ''}`}
          data-testid={`preset-add-to-roster-${p.id}`}
          onClick={() => workspaceStore.addPresetToRoster(p)}
          aria-label={`将 ${p.name} 加入组合牌组`}
          title={added ? '已在组合牌组中' : '加入组合牌组'}
          disabled={added}
        >
          {added ? <Check size={14} /> : <PackagePlus size={14} />}
        </button>
      </div>
    );
  };

  const loading = presetsStatus === 'loading' && presets.length === 0;
  const errored = presetsStatus === 'error' && presets.length === 0;

  return (
    <section className="editor-card preset-section" aria-label="骨牌库">
      <div className="card-head">
        <span className="section-kicker">
          <Library size={12} aria-hidden="true" /> LIBRARY
        </span>
        <button
          type="button"
          className="btn btn-icon btn-ghost btn-xs"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? '展开骨牌库' : '收起骨牌库'}
          title={collapsed ? '展开骨牌库' : '收起骨牌库'}
          data-testid="preset-collapse"
        >
          <ChevronDown size={15} style={{ transform: collapsed ? 'rotate(-90deg)' : 'none', transition: 'transform .18s ease' }} />
        </button>
      </div>
      {collapsed ? (
        <button type="button" className="preset-collapsed-bar" onClick={() => setCollapsed(false)}>
          <span>骨牌库 · {presets.length} 个预设</span>
          <span className="preset-collapsed-note">点击展开</span>
        </button>
      ) : (
        <>
          <div className="preset-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              className="preset-search-input"
              placeholder="筛选骨牌名称或标签…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="筛选骨牌"
              data-testid="preset-search"
            />
          </div>

          <div className="preset-tabs" role="tablist" aria-label="骨牌分组">
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                role="tab"
                aria-selected={group === g.id}
                className={`preset-tab ${group === g.id ? 'is-active' : ''}`}
                data-testid={`preset-tab-${g.id}`}
                title={g.hint}
                onClick={() => setGroup(g.id)}
              >
                {g.label}
                <span className="preset-tab-count">{g.count}</span>
              </button>
            ))}
            <button
              type="button"
              role="tab"
              aria-selected={group === 'mine'}
              className={`preset-tab preset-tab--mine ${group === 'mine' ? 'is-active' : ''}`}
              data-testid="preset-tab-mine"
              title="保存在浏览器本地的我的骨牌"
              onClick={() => setGroup('mine')}
            >
              我的骨牌
              <span className="preset-tab-count">{myTiles.length}</span>
            </button>
          </div>

          <div className="preset-list" data-testid="preset-list" data-group={group}>
            {loading ? (
              <div className="preset-skeletons" aria-label="正在加载骨牌库">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="preset-skeleton" />
                ))}
              </div>
            ) : null}

            {errored ? (
              <div className="preset-error" role="alert">
                <TriangleAlert size={18} />
                <div>
                  <strong>骨牌库加载失败</strong>
                  <p>{presetsError ?? '无法读取 /presets.json'}</p>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  data-testid="preset-retry"
                  onClick={() => void workspaceStore.refreshPresets(true)}
                >
                  <RefreshCw size={13} /> 重试
                </button>
              </div>
            ) : null}

            {!loading && !errored && visiblePresets.map(renderPreset)}
            {group === 'all' || group === 'mine' ? visibleMyTiles.map(renderMyTile) : null}

            {!loading && !errored && visiblePresets.length === 0 && visibleMyTiles.length === 0 ? (
              <div className="preset-empty">
                {group === 'mine'
                  ? '还没有保存的骨牌。在建模工坊点击「保存」，即可命名并存入「我的骨牌」。'
                  : query
                    ? '没有匹配的骨牌，试试其他关键词或分组。'
                    : '该分组暂无骨牌。'}
              </div>
            ) : null}
          </div>
          {presetsStatus === 'ready' ? (
            <p className="preset-foot">
              共 {presets.length} 个预设 · 动态读取 /presets.json · 支持 10/11 联与手性样例
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
