/**
 * 当前骨牌统计卡：n / 包围盒 / 面数 / 邻接 / 朝向计数 / 手性徽标 / freeId & oneSidedId 复制 / 操作入口。
 */
import { useState } from 'react';
import { Check, Copy, Download, PackagePlus, Save, Upload } from 'lucide-react';
import { useWorkspace, workspaceStore } from '../../state/workspace';
import { copyText } from '../../lib/clipboard';
import type { EditorDialog } from './EditorDialogs';

interface Props {
  onOpenDialog: (dialog: EditorDialog) => void;
}

function sourceLabel(customId: string | null, presetId: string | null, dirty: boolean, empty: boolean): string {
  if (empty) return '空白';
  if (customId && !dirty) return '我的骨牌';
  if (presetId && !dirty) return '预设';
  if (dirty) return '自定义';
  return '骨牌';
}

export function TileSummaryCard({ onOpenDialog }: Props) {
  const { tile, stats } = useWorkspace();
  const [copied, setCopied] = useState<'free' | 'one' | null>(null);
  const valid = stats.valid && tile.cubes.length > 0;
  const source = sourceLabel(tile.customId, tile.presetId, tile.dirty, tile.cubes.length === 0);

  const handleCopy = async (kind: 'free' | 'one') => {
    const text = kind === 'free' ? stats.freeId : stats.oneSidedId;
    if (!text) {
      workspaceStore.pushToast('骨牌为空，没有可复制的签名', 'warning');
      return;
    }
    const ok = await copyText(text);
    if (ok) {
      setCopied(kind);
      window.setTimeout(() => setCopied((cur) => (cur === kind ? null : cur)), 1500);
      workspaceStore.pushToast(kind === 'free' ? '已复制 freeId（全 48 变换规范签名）' : '已复制 oneSidedId（24 旋转规范签名）', 'success');
    } else {
      workspaceStore.pushToast('复制失败，请打开导出面板手动复制', 'warning');
    }
  };

  return (
    <section className="editor-card tile-summary" data-testid="tile-summary" aria-label="当前骨牌统计">
      <header className="tile-head">
        <div className="tile-head-main">
          <span className="section-kicker">CURRENT TILE</span>
          <h3 className="tile-name" title={tile.name}>
            {tile.name || '未命名骨牌'}
          </h3>
        </div>
        <span className={`source-pill ${valid ? '' : 'source-pill--empty'}`} title="当前骨牌来源">
          {source}
        </span>
      </header>

      <div className="stats-hero">
        <div className="stats-n-wrap">
          <span className="stats-n" data-testid="tile-stats-n">
            {valid ? stats.volume : 0}
          </span>
          <span className="stats-n-unit">联</span>
        </div>
        <div className="stats-hero-meta">
          <span className={`badge ${valid ? (stats.chiral ? 'badge--violet' : 'badge--sky') : 'badge--neutral'}`} data-testid="chiral-badge" title="手性：oneSidedId ≠ freeId（镜像无法通过旋转重合）">
            {valid ? (stats.chiral ? '手性 · 对映不同' : '非手性 · 镜像等价') : '等待搭建'}
          </span>
          <span className="stats-validity" data-valid={valid ? 'true' : 'false'}>
            {valid ? '面连通 · 合法输入' : tile.cubes.length === 0 ? '画布为空' : stats.error ?? '输入不合法'}
          </span>
        </div>
      </div>

      {valid ? (
        <>
          <dl className="stats-grid">
            <div className="stat-cell">
              <dt>包围盒</dt>
              <dd className="mono-num" data-testid="tile-stats-bbox">
                {stats.bbox[0]}×{stats.bbox[1]}×{stats.bbox[2]}
              </dd>
            </div>
            <div className="stat-cell">
              <dt>邻接 / 表面</dt>
              <dd className="mono-num">
                {stats.adjacencies} <span className="stat-sep">/</span> {stats.surfaceFaces}
              </dd>
            </div>
            <div className="stat-cell">
              <dt>旋转朝向</dt>
              <dd className="mono-num">{stats.orientationCounts.rotations}</dd>
            </div>
            <div className="stat-cell">
              <dt>全变换朝向</dt>
              <dd className="mono-num">{stats.orientationCounts.full}</dd>
            </div>
          </dl>

          <div className="sig-rows">
            <div className="sig-row">
              <span className="sig-label" title="在全部 48 个有符号置换变换下的最小规范化签名">
                freeId <em>48</em>
              </span>
              <code className="sig-value" data-testid="signature-free-id" title={stats.freeId}>
                {stats.freeId}
              </code>
              <button
                type="button"
                className="btn btn-icon btn-ghost btn-xs"
                onClick={() => void handleCopy('free')}
                aria-label="复制 freeId"
                data-testid="copy-free-id"
                title="复制 freeId"
              >
                {copied === 'free' ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
            <div className="sig-row">
              <span className="sig-label" title="在 24 个保定向旋转下的最小规范化签名">
                oneSidedId <em>24</em>
              </span>
              <code className="sig-value" data-testid="signature-one-sided-id" title={stats.oneSidedId}>
                {stats.oneSidedId}
              </code>
              <button
                type="button"
                className="btn btn-icon btn-ghost btn-xs"
                onClick={() => void handleCopy('one')}
                aria-label="复制 oneSidedId"
                data-testid="copy-one-sided-id"
                title="复制 oneSidedId"
              >
                {copied === 'one' ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
          </div>
        </>
      ) : (
        <div className="empty-tile-note">
          <p>{tile.cubes.length === 0 ? '点击视口地面基座放置第一块，或开启键盘搭建。' : stats.error ?? '输入不合法，请撤销或重新载入预设。'}</p>
          <p className="empty-tile-hint">
            按 <kbd className="kbd">K</kbd> 开启键盘光标，<kbd className="kbd">Enter</kbd> 添加第一块。
          </p>
        </div>
      )}

      <div className="summary-actions">
        <button
          type="button"
          className="btn btn-primary btn-block"
          data-testid="add-to-roster"
          onClick={() => workspaceStore.addCurrentToRoster()}
          disabled={!valid}
          title={valid ? '把当前骨牌作为组合牌组的一种类型（最多 4 种）' : '骨牌为空，无法加入牌组'}
        >
          <PackagePlus size={15} /> 加入组合牌组
        </button>
        <div className="summary-action-row">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            data-testid="editor-save"
            onClick={() => onOpenDialog({ type: 'save' })}
            title="保存当前骨牌到「我的骨牌」（浏览器本地持久化）"
          >
            <Save size={14} /> 保存
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            data-testid="editor-import"
            onClick={() => onOpenDialog({ type: 'import' })}
            title="从签名或 JSON 导入骨牌"
          >
            <Upload size={14} /> 导入
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            data-testid="editor-export"
            onClick={() => onOpenDialog({ type: 'export' })}
            title="查看 / 复制签名，或下载 JSON"
          >
            <Download size={14} /> 导出
          </button>
        </div>
      </div>
    </section>
  );
}
