/**
 * 左侧建模工坊：工具 → 统计 → 操作/变换 → 组合牌组 → 骨牌库。可折叠为窄轨。
 */
import { useRef, useState } from 'react';
import { Hammer, Keyboard, Library, PanelLeftClose, PanelLeftOpen, Redo2, Undo2 } from 'lucide-react';
import { useWorkspace, workspaceStore } from '../../state/workspace';
import { focusViewport } from '../../lib/dom';
import { TileSummaryCard } from './TileSummaryCard';
import { ToolsCard } from './ToolsCard';
import { TransformCard } from './TransformCard';
import { RosterSection } from './RosterSection';
import { PresetLibrary } from './PresetLibrary';
import { EditorDialogs, type EditorDialog } from './EditorDialogs';

function dialogKey(dialog: EditorDialog): string {
  return dialog.type === 'rename' ? `rename:${dialog.id}` : dialog.type;
}

export function EditorPanel() {
  const { leftCollapsed, keyboardMode, history } = useWorkspace();
  const [dialog, setDialog] = useState<EditorDialog | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const jumpToLibrary = () => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const target = scroller.querySelector<HTMLElement>('[data-section="library"]');
    if (!target) return;
    scroller.scrollTo({ top: Math.max(0, target.offsetTop - 6), behavior: 'smooth' });
  };

  if (leftCollapsed) {
    return (
      <aside className="left-panel glass-panel is-collapsed" data-testid="left-panel" data-collapsed="true" aria-label="建模工坊（已折叠）">
        <div className="left-rail">
          <button
            type="button"
            className="btn btn-icon btn-ghost rail-btn rail-btn--expand"
            data-testid="left-expand"
            onClick={() => workspaceStore.toggleLeftCollapsed(false)}
            aria-label="展开建模工坊"
            title="展开建模工坊"
          >
            <PanelLeftOpen size={18} />
          </button>
          <span className="rail-label">建模工坊</span>
          <div className="rail-actions">
            <button
              type="button"
              className="btn btn-icon btn-ghost rail-btn"
              onClick={() => workspaceStore.undo()}
              disabled={history.past.length === 0}
              aria-label="撤销"
              title="撤销 (⌘/Ctrl+Z)"
            >
              <Undo2 size={16} />
            </button>
            <button
              type="button"
              className="btn btn-icon btn-ghost rail-btn"
              onClick={() => workspaceStore.redo()}
              disabled={history.future.length === 0}
              aria-label="重做"
              title="重做 (⇧+⌘/Ctrl+Z)"
            >
              <Redo2 size={16} />
            </button>
            <button
              type="button"
              className={`btn btn-icon btn-ghost rail-btn ${keyboardMode ? 'is-on' : ''}`}
              onClick={() => {
                workspaceStore.toggleKeyboardMode();
                window.setTimeout(() => {
                  if (workspaceStore.getState().keyboardMode) focusViewport();
                }, 0);
              }}
              aria-label="切换键盘搭建"
              aria-pressed={keyboardMode}
              title="键盘搭建开关 (K)"
            >
              <Keyboard size={16} />
            </button>
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside className="left-panel glass-panel" data-testid="left-panel" data-collapsed="false" aria-label="建模工坊">
      <header className="left-head">
        <div className="left-head-main">
          <span className="eyebrow">
            <Hammer size={12} aria-hidden="true" /> MODELER
          </span>
          <h2 className="left-title">建模工坊</h2>
        </div>
        <div className="left-head-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm left-jump"
            data-testid="jump-library"
            onClick={jumpToLibrary}
            title="滚动到骨牌库（预设与我的骨牌）"
          >
            <Library size={13} /> 骨牌库
          </button>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            data-testid="left-collapse"
            onClick={() => workspaceStore.toggleLeftCollapsed(true)}
            aria-label="折叠建模工坊"
            title="折叠左侧栏"
          >
            <PanelLeftClose size={17} />
          </button>
        </div>
      </header>
      <div className="left-scroll scroll-area" ref={scrollRef}>
        <ToolsCard />
        <TileSummaryCard onOpenDialog={setDialog} />
        <TransformCard />
        <RosterSection />
        <div data-section="library" className="left-section-anchor">
          <PresetLibrary onOpenDialog={setDialog} />
        </div>
        <footer className="left-foot">
          <span>精工建模 · 本地离线可用</span>
          <span className="mono">POLYCUBE ATELIER v1</span>
        </footer>
      </div>
      {dialog ? <EditorDialogs key={dialogKey(dialog)} dialog={dialog} onClose={() => setDialog(null)} /> : null}
    </aside>
  );
}
