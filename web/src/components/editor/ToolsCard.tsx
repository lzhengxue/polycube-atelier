/**
 * 工具区：观察/添加/删除、键盘搭建开关、层与光标坐标。
 */
import { Eraser, Eye, Keyboard, Plus } from 'lucide-react';
import type { EditorTool } from '../../types';
import { useWorkspace, workspaceStore } from '../../state/workspace';
import { focusViewport } from '../../lib/dom';

const TOOLS: { id: EditorTool; label: string; icon: typeof Eye; hint: string }[] = [
  { id: 'inspect', label: '观察', icon: Eye, hint: '点击方块或地面定位光标' },
  { id: 'add', label: '添加', icon: Plus, hint: '点击方块面添加 · Alt/右键取反删除' },
  { id: 'delete', label: '删除', icon: Eraser, hint: '点击方块删除 · Alt/右键取反添加' },
];

export function ToolsCard() {
  const { editTool, keyboardMode, cursor } = useWorkspace();
  const tool = TOOLS.find((t) => t.id === editTool) ?? TOOLS[1];
  const ToolIcon = tool.icon;

  const pickTool = (id: EditorTool) => {
    workspaceStore.setTool(id);
    if (keyboardMode) focusViewport();
  };

  const toggleKeyboard = () => {
    workspaceStore.toggleKeyboardMode();
    // 开启时把焦点交给画布，避免按钮占用 Space/方向键；关闭时无需处理
    window.setTimeout(() => {
      if (workspaceStore.getState().keyboardMode) focusViewport();
    }, 0);
  };

  const moveLayer = (delta: number) => {
    workspaceStore.stepLayer(delta);
    if (keyboardMode) focusViewport();
  };

  return (
    <section className="editor-card tools-card" aria-label="搭建工具与键盘光标">
      <div className="card-head">
        <span className="section-kicker">BUILD TOOLS</span>
        <span className="card-head-note">鼠标 / 键盘</span>
      </div>

      <div className="tool-seg" role="group" aria-label="编辑工具">
        {TOOLS.map((t) => {
          const Icon = t.icon;
          const active = editTool === t.id;
          return (
            <button
              key={t.id}
              type="button"
              className={`tool-btn tool-btn--${t.id} ${active ? 'is-active' : ''}`}
              data-testid={`tool-${t.id}`}
              data-active={active ? 'true' : 'false'}
              aria-pressed={active}
              title={t.hint}
              onClick={() => pickTool(t.id)}
            >
              <Icon size={15} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      <div className="keyboard-row">
        <button
          type="button"
          className={`keyboard-toggle ${keyboardMode ? 'is-on' : ''}`}
          data-testid="editor-keyboard-toggle"
          data-active={keyboardMode ? 'true' : 'false'}
          aria-pressed={keyboardMode}
          onClick={toggleKeyboard}
          title="开启后可用方向键/WASD 移动光标，Q/E 换层，Enter 添加，Delete 删除，Tab 切换工具，Esc 退出"
        >
          <Keyboard size={15} />
          <span className="keyboard-toggle-label">键盘搭建</span>
          <span className="keyboard-toggle-state">{keyboardMode ? '已开启' : '关闭'}</span>
        </button>
        <span className="key-hint">
          <kbd className="kbd">K</kbd>
        </span>
      </div>

      <div className="cursor-strip">
        <div className="cursor-block">
          <span className="mini-label">层 Z</span>
          <div className="layer-stepper" role="group" aria-label="选择 Z 层">
            <button
              type="button"
              className="layer-btn"
              data-testid="layer-down"
              aria-label="降低 Z 层"
              title="降低一层（Q / PageDown / [）"
              onClick={() => moveLayer(-1)}
            >
              −
            </button>
            <span className="layer-value" data-testid="editor-layer" data-layer={cursor[2]}>
              Z={cursor[2]}
            </span>
            <button
              type="button"
              className="layer-btn"
              data-testid="layer-up"
              aria-label="升高 Z 层"
              title="升高一层（E / PageUp / ]）"
              onClick={() => moveLayer(1)}
            >
              +
            </button>
          </div>
        </div>
        <div className="cursor-block cursor-block--coords">
          <span className="mini-label">光标坐标</span>
          <code
            className="cursor-coords"
            data-testid="keyboard-cursor-coords"
            data-x={cursor[0]}
            data-y={cursor[1]}
            data-z={cursor[2]}
            title="键盘光标当前坐标（观察模式点击也会同步到这里）"
          >
            ({cursor[0]}, {cursor[1]}, {cursor[2]})
          </code>
        </div>
      </div>

      <p className="tool-hint">
        <ToolIcon size={13} aria-hidden="true" />
        <span>
          {tool.label}模式：{tool.hint}
        </span>
      </p>
    </section>
  );
}
