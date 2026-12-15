/**
 * 应用外壳：顶栏 + 左侧建模工坊 + 中央 3D 视口（含 T6 覆盖层插槽）+ 右侧研究面板插槽。
 * 全局快捷键在 window keydown 上集中处理（输入框/滑杆/按钮聚焦时让位给浏览器原生行为）。
 */
import { useEffect } from 'react';
import { TopBar } from './components/shell/TopBar';
import { ToastHost } from './components/shell/ToastHost';
import { HelpOverlay } from './components/shell/HelpOverlay';
import { EditorPanel } from './components/editor/EditorPanel';
import { Viewport } from './components/editor/Viewport';
import { ResearchPanel } from './components/research/ResearchPanel';
import { useWorkspace, workspaceStore } from './state/workspace';
import { isInteractiveTarget, isTypingTarget } from './lib/dom';

let presetsBootstrapped = false;

function installHotkeys(): () => void {
  const onKeyDown = (e: KeyboardEvent): void => {
    // 模态框打开时，键盘由模态框自己处理（Esc 关闭 / Tab 循环）
    if (document.querySelector('.modal-backdrop')) return;
    if (isTypingTarget(e.target)) return;

    const s = workspaceStore.getState();
    const key = e.key;
    const mod = e.metaKey || e.ctrlKey;
    const interactive = isInteractiveTarget(e.target);

    // 全局：撤销 / 重做（任何视图，非输入状态）
    if (mod && !e.altKey && (key === 'z' || key === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) workspaceStore.redo();
      else workspaceStore.undo();
      return;
    }
    if (mod && !e.altKey && (key === 'y' || key === 'Y')) {
      e.preventDefault();
      workspaceStore.redo();
      return;
    }
    if (mod || e.altKey) return;

    if (key === 'Escape') {
      if (s.view === 'edit' && s.keyboardMode) {
        e.preventDefault();
        workspaceStore.toggleKeyboardMode(false);
      }
      // 其余 Esc（帮助浮层由 Modal 处理；回放退出由 T6 处理）
      return;
    }

    // 帮助 / 视角
    if (key === '?' || (key === '/' && e.shiftKey)) {
      if (!interactive) {
        e.preventDefault();
        workspaceStore.openHelp();
      }
      return;
    }
    if (key === 'r' || key === 'R') {
      if (!interactive) {
        e.preventDefault();
        workspaceStore.requestReframe(true);
      }
      return;
    }
    if (key === 'f' || key === 'F') {
      if (!interactive) {
        e.preventDefault();
        workspaceStore.requestReframe(false);
      }
      return;
    }
    if (key === 'k' || key === 'K') {
      if (!interactive && s.view === 'edit') {
        e.preventDefault();
        workspaceStore.toggleKeyboardMode();
      }
      return;
    }

    // 以下编辑快捷键只在编辑视图、键盘光标开启时生效
    if (s.view !== 'edit' || !s.keyboardMode) return;
    // 按钮等交互元素聚焦时：空格 / 回车 / 方向键 / Tab 等保持原生行为
    if (
      interactive &&
      (key === ' ' || key === 'Enter' || key === 'Tab' || key === 'Backspace' || key === 'Delete' || key.startsWith('Arrow') || key === 'PageUp' || key === 'PageDown')
    ) {
      return;
    }
    if (e.repeat && (key === 'Enter' || key === ' ' || key === 'Tab')) return;

    switch (key) {
      case 'ArrowLeft':
      case 'a':
      case 'A':
        e.preventDefault();
        workspaceStore.moveCursor(-1, 0, 0);
        return;
      case 'ArrowRight':
      case 'd':
      case 'D':
        e.preventDefault();
        workspaceStore.moveCursor(1, 0, 0);
        return;
      case 'ArrowUp':
      case 'w':
      case 'W':
        e.preventDefault();
        workspaceStore.moveCursor(0, 1, 0);
        return;
      case 'ArrowDown':
      case 's':
      case 'S':
        e.preventDefault();
        workspaceStore.moveCursor(0, -1, 0);
        return;
      case 'q':
      case 'Q':
      case 'PageDown':
      case '[':
        e.preventDefault();
        workspaceStore.stepLayer(-1);
        return;
      case 'e':
      case 'E':
      case 'PageUp':
      case ']':
        e.preventDefault();
        workspaceStore.stepLayer(1);
        return;
      case 'Enter':
      case ' ':
        e.preventDefault();
        workspaceStore.addAtCursor();
        return;
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        workspaceStore.removeAtCursor();
        return;
      case 'Tab':
        e.preventDefault();
        workspaceStore.setTool(s.editTool === 'add' ? 'delete' : 'add');
        return;
      default:
        return;
    }
  };

  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}

export default function App() {
  const { leftCollapsed, mode } = useWorkspace();

  useEffect(() => {
    if (!presetsBootstrapped) {
      presetsBootstrapped = true;
      void workspaceStore.refreshPresets();
    }
  }, []);

  useEffect(() => installHotkeys(), []);

  return (
    <div className="app-shell" data-mode={mode}>
      <div className="app-backdrop" aria-hidden="true">
        <span className="aurora aurora--mint" />
        <span className="aurora aurora--sky" />
        <span className="aurora aurora--amber" />
        <span className="starfield" />
      </div>
      <TopBar />
      <main className={`app-main ${leftCollapsed ? 'is-left-collapsed' : ''}`}>
        <EditorPanel />
        <section className="stage" aria-label="三维视口舞台">
          <Viewport />
          {/* T6：回放导演台 / 视口底部覆盖层 Portal 插槽（为空时自动隐藏） */}
          <div id="replay-dock-root" className="stage-dock" />
        </section>
        <aside className="research-slot glass-panel" aria-label="研究面板">
          <ResearchPanel />
        </aside>
      </main>
      <ToastHost />
      <HelpOverlay />
    </div>
  );
}
