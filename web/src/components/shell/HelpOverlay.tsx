/**
 * 操作指南 / 快捷键浮层。由 workspaceStore.helpOpen 控制。
 */
import { Command, Keyboard, MousePointer2, Scale, Sparkles } from 'lucide-react';
import { useWorkspace, workspaceStore } from '../../state/workspace';
import { Modal } from './Modal';

function Key({ children }: { children: string }) {
  return <kbd className="kbd">{children}</kbd>;
}

export function HelpOverlay() {
  const { helpOpen } = useWorkspace();
  return (
    <Modal
      open={helpOpen}
      onClose={() => workspaceStore.closeHelp()}
      title="操作指南与快捷键"
      subtitle="暗夜精密实验室 · 鼠标搭建、键盘光标与整块变换"
      icon={<Keyboard size={18} />}
      width={640}
      testId="help-overlay"
      footer={
        <div className="help-foot">
          <span className="help-foot-note">
            <Scale size={13} /> 编辑上限：64 联 · 单轴包围盒 ≤ 24 格 · 始终面连通
          </span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => workspaceStore.closeHelp()} data-testid="help-close">
            知道了
          </button>
        </div>
      }
    >
      <div className="help-grid">
        <section className="help-section">
          <h3>
            <MousePointer2 size={14} /> 鼠标搭建
          </h3>
          <ul className="help-list">
            <li>
              <span>左键拖拽旋转视角，滚轮缩放，右键拖拽平移</span>
            </li>
            <li>
              <span>
                <b>添加模式</b>：点击方块的面，在相邻格放置方块；空画布时点击地面放置第一块
              </span>
            </li>
            <li>
              <span>
                <b>删除模式</b>：点击方块删除；若会断开面连通或只剩一块则拒绝并提示
              </span>
            </li>
            <li>
              <span>
                <b>观察模式</b>：点击方块或地面，把键盘光标移到该处（不修改骨牌）
              </span>
            </li>
            <li>
              <span>
                <b>取反</b>：添加时 <Key>Alt</Key> 或右键点击 = 删除；删除时 = 添加
              </span>
            </li>
          </ul>
        </section>

        <section className="help-section">
          <h3>
            <Keyboard size={14} /> 键盘搭建（<Key>K</Key> 开启 / <Key>Esc</Key> 退出）
          </h3>
          <ul className="help-list help-list--keys">
            <li>
              <span className="help-keys">
                <Key>W</Key>
                <Key>A</Key>
                <Key>S</Key>
                <Key>D</Key> / 方向键
              </span>
              <span>在 X-Y 平面移动光标</span>
            </li>
            <li>
              <span className="help-keys">
                <Key>Q</Key>
                <Key>E</Key> / <Key>PgUp</Key>
                <Key>PgDn</Key> / <Key>[</Key>
                <Key>]</Key>
              </span>
              <span>切换 Z 层</span>
            </li>
            <li>
              <span className="help-keys">
                <Key>Enter</Key>
                <Key>Space</Key>
              </span>
              <span>在光标处添加方块（须面相邻）</span>
            </li>
            <li>
              <span className="help-keys">
                <Key>Delete</Key>
                <Key>Backspace</Key>
              </span>
              <span>删除光标处方块（保持连通）</span>
            </li>
            <li>
              <span className="help-keys">
                <Key>Tab</Key>
              </span>
              <span>切换 添加 / 删除 工具</span>
            </li>
            <li>
              <span className="help-keys">
                <Key>Esc</Key>
              </span>
              <span>退出键盘光标模式</span>
            </li>
          </ul>
        </section>

        <section className="help-section">
          <h3>
            <Command size={14} /> 全局快捷键
          </h3>
          <ul className="help-list help-list--keys">
            <li>
              <span className="help-keys">
                <Key>⌘/Ctrl</Key> + <Key>Z</Key>
              </span>
              <span>撤销（历史 ≥ 100 步）</span>
            </li>
            <li>
              <span className="help-keys">
                <Key>⇧</Key> + <Key>⌘/Ctrl</Key> + <Key>Z</Key>
              </span>
              <span>重做</span>
            </li>
            <li>
              <span className="help-keys">
                <Key>R</Key> / <Key>F</Key>
              </span>
              <span>视角复位 / 聚焦当前内容</span>
            </li>
            <li>
              <span className="help-keys">
                <Key>?</Key>
              </span>
              <span>打开本说明</span>
            </li>
            <li>
              <span className="help-keys">
                <Key>K</Key>
              </span>
              <span>开启 / 关闭键盘光标</span>
            </li>
          </ul>
          <p className="help-note">焦点位于输入框、滑杆或按钮时，空格 / 回车 / 方向键保持浏览器默认行为，不会被画布劫持。</p>
        </section>

        <section className="help-section">
          <h3>
            <Sparkles size={14} /> 研究流程与诚实边界
          </h3>
          <ul className="help-list">
            <li>
              <span>在左侧建模后，选择顶部「全空间密铺 / 有限空间堆叠 / 组合密铺」，在右侧面板运行研究。</span>
            </li>
            <li>
              <span>结果视图可切换到「结果 / 建模」；回放由研究面板与视口底部导演台控制。</span>
            </li>
            <li>
              <span>编辑骨牌后已有结果会标记为「已过期」，但不会被清除，直到下一次运行或切换预设。</span>
            </li>
            <li>
              <span>
                结论严格区分「已证明 / 构造证书 / 预算内未决」。除 100% 密铺外，不声称任意非格点周期构造的全局密度最优性；10/11 联在默认预算内不保证判定。
              </span>
            </li>
          </ul>
        </section>
      </div>
    </Modal>
  );
}
