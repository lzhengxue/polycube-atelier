/**
 * 顶栏：品牌 + 三个研究模式（全空间 / 有限空间 / 组合）+ 内核状态 + 快捷键说明。
 * 模式状态写入共享 workspaceStore（T6 的研究面板读取同一状态）。
 */
import { Boxes, CircleHelp, Combine, Infinity as InfinityIcon } from 'lucide-react';
import type { ResearchMode } from '../../types';
import { useWorkspace, workspaceStore } from '../../state/workspace';
import { HealthStatus } from './HealthStatus';

const MODES: { id: ResearchMode; label: string; short: string; icon: typeof InfinityIcon }[] = [
  { id: 'infinite', label: '全空间密铺', short: '单骨牌周期构造与最优密度', icon: InfinityIcon },
  { id: 'finite', label: '有限空间堆叠', short: '盒内完全密铺或最大填充', icon: Boxes },
  { id: 'combo', label: '组合密铺', short: '2–4 种骨牌联合研究', icon: Combine },
];

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 48 48" role="img">
        <defs>
          <linearGradient id="pc-top" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#b9fff2" />
            <stop offset="100%" stopColor="#49e0c5" />
          </linearGradient>
          <linearGradient id="pc-right" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#2fb9a8" />
            <stop offset="100%" stopColor="#16877f" />
          </linearGradient>
          <linearGradient id="pc-left" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#3dd6bf" />
            <stop offset="100%" stopColor="#117069" />
          </linearGradient>
          <linearGradient id="pc-amber" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffd79a" />
            <stop offset="100%" stopColor="#ffab45" />
          </linearGradient>
          <radialGradient id="pc-glow" cx="50%" cy="45%" r="55%">
            <stop offset="0%" stopColor="#45e0c4" stopOpacity="0.5" />
            <stop offset="100%" stopColor="#45e0c4" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="24" cy="25" r="22" fill="url(#pc-glow)" />
        {/* 后方立方 */}
        <g>
          <polygon points="24,7 36,13.6 24,20.2 12,13.6" fill="url(#pc-top)" opacity="0.92" />
          <polygon points="36,13.6 36,26.4 24,33 24,20.2" fill="url(#pc-right)" opacity="0.92" />
          <polygon points="12,13.6 24,20.2 24,33 12,26.4" fill="url(#pc-left)" opacity="0.92" />
        </g>
        {/* 前方左侧立方 */}
        <g>
          <polygon points="17,21 29,27.6 17,34.2 5,27.6" fill="url(#pc-top)" />
          <polygon points="29,27.6 29,40.4 17,47 17,34.2" fill="url(#pc-right)" />
          <polygon points="5,27.6 17,34.2 17,47 5,40.4" fill="url(#pc-left)" />
        </g>
        {/* 前方右侧琥珀立方（组合牌组意象） */}
        <g>
          <polygon points="31,24 41,29.5 31,35 21,29.5" fill="url(#pc-amber)" />
          <polygon points="41,29.5 41,41.5 31,47 31,35" fill="#d98a28" />
          <polygon points="21,29.5 31,35 31,47 21,41.5" fill="#f2a23c" />
        </g>
        <g fill="none" stroke="#eafffb" strokeOpacity="0.5" strokeWidth="0.8" strokeLinejoin="round">
          <polygon points="17,21 29,27.6 17,34.2 5,27.6" />
          <polygon points="31,24 41,29.5 31,35 21,29.5" />
        </g>
      </svg>
    </span>
  );
}

export function TopBar() {
  const { mode } = useWorkspace();
  return (
    <header className="topbar">
      <div className="brand">
        <BrandMark />
        <div className="brand-text">
          <div className="brand-title">多连骨牌研究台</div>
          <div className="brand-sub">POLYCUBE ATELIER</div>
        </div>
        <span className="brand-spec" title="精工计算几何工作台">
          3D
        </span>
      </div>

      <nav className="mode-nav" aria-label="研究模式">
        <div className="mode-nav-track" role="tablist" aria-label="研究模式切换">
          {MODES.map((m) => {
            const Icon = m.icon;
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`mode-tab ${active ? 'is-active' : ''}`}
                data-testid={`mode-${m.id}`}
                data-active={active ? 'true' : 'false'}
                title={m.short}
                onClick={() => workspaceStore.setMode(m.id)}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <div className="topbar-right">
        <HealthStatus />
        <button
          type="button"
          className="btn btn-icon btn-ghost topbar-help"
          onClick={() => workspaceStore.openHelp()}
          aria-label="快捷键与操作说明"
          data-testid="help-button"
          title="快捷键与操作说明 (?)"
        >
          <CircleHelp size={18} />
        </button>
      </div>
    </header>
  );
}
