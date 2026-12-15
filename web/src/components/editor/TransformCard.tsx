/**
 * 操作与整块变换：撤销 / 重做 / 新建 / 清空；绕 X/Y/Z 旋转 90°、镜像 X/Y/Z、规范化居中。
 */
import {
  FilePlus2,
  FlipHorizontal2,
  FlipVertical2,
  Move3d,
  Redo2,
  RotateCw,
  Scan,
  Trash2,
  Undo2,
} from 'lucide-react';
import { useWorkspace, workspaceStore } from '../../state/workspace';

export function TransformCard() {
  const { history, tile } = useWorkspace();
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;
  const empty = tile.cubes.length === 0;

  return (
    <section className="editor-card transform-card" aria-label="操作与整块变换">
      <div className="card-head">
        <span className="section-kicker">OPERATIONS</span>
        <span className="card-head-note">
          历史 {history.past.length + history.future.length} 步
        </span>
      </div>

      <div className="op-row" role="group" aria-label="基础操作">
        <button
          type="button"
          className="btn btn-ghost btn-sm op-btn"
          data-testid="editor-undo"
          onClick={() => workspaceStore.undo()}
          disabled={!canUndo}
          title="撤销（⌘/Ctrl+Z）"
        >
          <Undo2 size={14} /> 撤销
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm op-btn"
          data-testid="editor-redo"
          onClick={() => workspaceStore.redo()}
          disabled={!canRedo}
          title="重做（⇧+⌘/Ctrl+Z）"
        >
          <Redo2 size={14} /> 重做
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm op-btn"
          data-testid="editor-new"
          onClick={() => workspaceStore.newBlankTile()}
          title="新建空白骨牌"
        >
          <FilePlus2 size={14} /> 新建
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm op-btn op-btn--danger"
          data-testid="editor-clear"
          onClick={() => workspaceStore.clearTile()}
          disabled={empty}
          title={`清空画布（可撤销）`}
        >
          <Trash2 size={14} /> 清空
        </button>
      </div>

      <div className="transform-rows">
        <div className="transform-row">
          <span className="transform-row-label">
            <Rotate3dIcon /> 绕轴旋转 <em>90°</em>
          </span>
          <div className="transform-btns" role="group" aria-label="绕轴旋转 90 度">
            <button
              type="button"
              className="xform-btn"
              data-testid="editor-rotate-x"
              onClick={() => workspaceStore.rotateTile('x')}
              title="绕 X 轴旋转 90°"
            >
              <span className="xform-axis xform-axis--x">X</span>
              <RotateCw size={13} />
            </button>
            <button
              type="button"
              className="xform-btn"
              data-testid="editor-rotate-y"
              onClick={() => workspaceStore.rotateTile('y')}
              title="绕 Y 轴旋转 90°"
            >
              <span className="xform-axis xform-axis--y">Y</span>
              <RotateCw size={13} />
            </button>
            <button
              type="button"
              className="xform-btn"
              data-testid="editor-rotate-z"
              onClick={() => workspaceStore.rotateTile('z')}
              title="绕 Z 轴旋转 90°"
            >
              <span className="xform-axis xform-axis--z">Z</span>
              <RotateCw size={13} />
            </button>
          </div>
        </div>

        <div className="transform-row">
          <span className="transform-row-label">
            <FlipHorizontal2 size={13} /> 镜像反射
          </span>
          <div className="transform-btns" role="group" aria-label="镜像反射">
            <button
              type="button"
              className="xform-btn"
              data-testid="editor-mirror"
              onClick={() => workspaceStore.mirrorTile('x')}
              title="关于 YZ 平面镜像（X 取反）后规范化"
            >
              <span className="xform-axis xform-axis--x">X</span>
              <FlipHorizontal2 size={13} />
            </button>
            <button
              type="button"
              className="xform-btn"
              data-testid="editor-mirror-y"
              onClick={() => workspaceStore.mirrorTile('y')}
              title="关于 XZ 平面镜像（Y 取反）后规范化"
            >
              <span className="xform-axis xform-axis--y">Y</span>
              <FlipVertical2 size={13} />
            </button>
            <button
              type="button"
              className="xform-btn"
              data-testid="editor-mirror-z"
              onClick={() => workspaceStore.mirrorTile('z')}
              title="关于 XY 平面镜像（Z 取反）后规范化"
            >
              <span className="xform-axis xform-axis--z">Z</span>
              <FlipHorizontal2 size={13} />
            </button>
          </div>
        </div>

        <button
          type="button"
          className="btn btn-ghost btn-sm normalize-btn"
          data-testid="editor-normalize"
          onClick={() => workspaceStore.normalizeTile()}
          title="平移使最小角对齐原点并重新排序坐标（自动取景）"
        >
          <Scan size={14} /> 规范化居中
        </button>
      </div>
    </section>
  );
}

function Rotate3dIcon() {
  return <Move3d size={13} aria-hidden="true" />;
}
