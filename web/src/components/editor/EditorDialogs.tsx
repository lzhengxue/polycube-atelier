/**
 * 建模工坊弹窗：保存命名、重命名我的骨牌、导入（签名/JSON/文件）、导出（签名/JSON 下载）。
 */
import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Check,
  ClipboardCopy,
  Download,
  FileJson,
  FileUp,
  Pencil,
  Save,
  TriangleAlert,
  Upload,
} from 'lucide-react';
import { Modal } from '../shell/Modal';
import { useWorkspace, workspaceStore } from '../../state/workspace';
import { parseTileInput, signatureOf } from '../../lib/polycube';
import { copyText, downloadJson, downloadTextFile, safeFilename } from '../../lib/clipboard';

export type EditorDialog =
  | { type: 'save' }
  | { type: 'rename'; id: string; name: string }
  | { type: 'import' }
  | { type: 'export' };

interface Props {
  dialog: EditorDialog;
  onClose: () => void;
}

function SaveDialog({ onClose }: { onClose: () => void }) {
  const { tile, stats } = useWorkspace();
  const [name, setName] = useState(tile.name === '未命名骨牌' ? '' : tile.name);
  const valid = stats.valid;
  const trimmed = name.trim();
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!valid || !trimmed) return;
    const saved = workspaceStore.saveCurrentTile(trimmed);
    if (saved) onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="保存到我的骨牌"
      subtitle="保存在当前浏览器 localStorage，可重命名或删除"
      icon={<Save size={18} />}
      testId="save-dialog"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-testid="save-confirm"
            disabled={!valid || !trimmed}
            onClick={() => submit()}
          >
            <Save size={14} /> 保存骨牌
          </button>
        </>
      }
    >
      <form className="form-stack" onSubmit={submit}>
        <label className="field-label" htmlFor="save-name-input">
          骨牌名称
        </label>
        <input
          id="save-name-input"
          className="input"
          data-testid="save-name-input"
          data-autofocus
          type="text"
          maxLength={40}
          placeholder="例如：螺旋 8 联"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
        />
        <div className="form-meta">
          <span className="badge badge--sky">{stats.valid ? `${stats.volume} 联` : '空骨牌'}</span>
          {stats.valid ? (
            <span className="mono dim">
              包围盒 {stats.bbox[0]}×{stats.bbox[1]}×{stats.bbox[2]} · {stats.chiral ? '手性' : '非手性'}
            </span>
          ) : (
            <span className="form-error">
              <TriangleAlert size={13} /> 当前骨牌为空，请先搭建至少一块。
            </span>
          )}
        </div>
        <p className="form-hint">按 Enter 保存 · Esc 取消。保存后可在骨牌库「我的骨牌」分组找到它。</p>
      </form>
    </Modal>
  );
}

function RenameDialog({ id, initialName, onClose }: { id: string; initialName: string; onClose: () => void }) {
  const [name, setName] = useState(initialName);
  const trimmed = name.trim();
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!trimmed) return;
    workspaceStore.renameMyTile(id, trimmed);
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="重命名我的骨牌"
      subtitle="仅修改名称，不改变骨牌形状与签名"
      icon={<Pencil size={18} />}
      testId="rename-dialog"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" data-testid="rename-confirm" disabled={!trimmed} onClick={() => submit()}>
            <Check size={14} /> 确认重命名
          </button>
        </>
      }
    >
      <form className="form-stack" onSubmit={submit}>
        <label className="field-label" htmlFor="rename-input">
          新名称
        </label>
        <input
          id="rename-input"
          className="input"
          data-testid="rename-input"
          data-autofocus
          type="text"
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
        />
        <p className="form-hint">按 Enter 确认 · Esc 取消。</p>
      </form>
    </Modal>
  );
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const parsed = useMemo(() => (text.trim() ? parseTileInput(text) : null), [text]);
  const canImport = !!parsed && !parsed.error && parsed.cubes.length > 0;

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileError(null);
    if (file.size > 1024 * 1024) {
      setFileError('文件过大（上限 1 MB）');
      return;
    }
    try {
      const content = await file.text();
      setText(content);
      setFileName(file.name);
    } catch {
      setFileError('读取文件失败');
    }
  };

  const submit = () => {
    if (!parsed || parsed.error) return;
    const name = (parsed.name?.trim() || fileName?.replace(/\.[^.]+$/, '') || '导入的骨牌').slice(0, 40);
    const ok = workspaceStore.loadTilePayload(
      { name, cubes: parsed.cubes, presetId: null, customId: null, dirty: true },
      { reframe: 'reset', record: true },
    );
    if (ok) {
      workspaceStore.pushToast(`已导入：${name}（${parsed.cubes.length} 联）`, 'success');
      onClose();
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="导入骨牌"
      subtitle="支持签名文本 x,y,z;x,y,z;...、JSON 坐标数组，或包含 cubes 的 JSON 文件"
      icon={<Upload size={18} />}
      width={580}
      testId="import-dialog"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" data-testid="import-confirm" disabled={!canImport} onClick={submit}>
            <Upload size={14} /> 载入编辑器
          </button>
        </>
      }
    >
      <div className="form-stack">
        <div className="import-topline">
          <label className="field-label" htmlFor="import-textarea">
            签名或 JSON
          </label>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()}>
            <FileUp size={14} /> 选择文件…
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,.txt,application/json,text/plain"
            className="visually-hidden"
            data-testid="import-file-input"
            onChange={(e) => void onFile(e)}
          />
        </div>
        <textarea
          id="import-textarea"
          className="input textarea"
          data-testid="import-textarea"
          data-autofocus
          rows={6}
          spellCheck={false}
          placeholder={'0,0,0;1,0,0;0,1,0\n或 {"name":"L 三联","cubes":[[0,0,0],[1,0,0],[0,1,0]]}'}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setFileError(null);
          }}
        />
        <div className="import-status" data-testid="import-preview">
          {fileError ? (
            <span className="form-error">
              <TriangleAlert size={13} /> {fileError}
            </span>
          ) : parsed ? (
            parsed.error ? (
              <span className="form-error">
                <TriangleAlert size={13} /> {parsed.error}
              </span>
            ) : (
              <span className="form-ok">
                <Check size={13} /> 解析成功：{parsed.cubes.length} 联 · 包围盒{' '}
                {Math.max(...parsed.cubes.map((c) => c[0])) + 1}×{Math.max(...parsed.cubes.map((c) => c[1])) + 1}×
                {Math.max(...parsed.cubes.map((c) => c[2])) + 1}
                {parsed.name ? ` · 名称「${parsed.name}」` : ''}
              </span>
            )
          ) : (
            <span className="dim">等待输入… 导入会自动规范化坐标并检查面连通与 64 联上限。</span>
          )}
        </div>
        <p className="form-hint">{fileName ? `已读取文件 ${fileName}（内容在上方，可继续编辑）` : '导入失败时会给出具体原因，不会破坏当前骨牌。'}</p>
      </div>
    </Modal>
  );
}

function ExportDialog({ onClose }: { onClose: () => void }) {
  const { tile, stats } = useWorkspace();
  const [copied, setCopied] = useState<string | null>(null);
  const signature = useMemo(() => (stats.valid ? signatureOf(tile.cubes) : ''), [stats.valid, tile.cubes]);
  const jsonData = useMemo(
    () => ({
      name: tile.name,
      cubes: stats.normalized,
      n: stats.volume,
      bbox: stats.bbox,
      freeId: stats.freeId,
      oneSidedId: stats.oneSidedId,
      chiral: stats.chiral,
      adjacencies: stats.adjacencies,
      surfaceFaces: stats.surfaceFaces,
    }),
    [tile.name, stats],
  );

  const flash = (key: string) => {
    setCopied(key);
    window.setTimeout(() => setCopied((cur) => (cur === key ? null : cur)), 1500);
  };

  const handleCopy = async (text: string, key: string, label: string) => {
    if (!text) return;
    const ok = await copyText(text);
    if (ok) {
      flash(key);
      workspaceStore.pushToast(`已复制${label}`, 'success');
    } else {
      workspaceStore.pushToast('复制失败，请手动选择文本复制', 'warning');
    }
  };

  const handleDownloadJson = () => {
    if (!stats.valid) return;
    downloadJson(`${safeFilename(tile.name, 'polycube')}.polycube.json`, jsonData);
    workspaceStore.pushToast('已下载 JSON 文件', 'success');
  };

  const handleDownloadSignature = () => {
    if (!signature) return;
    downloadTextFile(`${safeFilename(tile.name, 'polycube')}.signature.txt`, `${signature}\n`, 'text/plain');
    workspaceStore.pushToast('已下载签名文件', 'success');
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="导出当前骨牌"
      subtitle="规范化签名（最小角对齐原点）可被引擎、导入面板与其他骨牌精确还原"
      icon={<Download size={18} />}
      width={580}
      testId="export-dialog"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            关闭
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            data-testid="export-download-txt"
            disabled={!stats.valid}
            onClick={handleDownloadSignature}
          >
            <FileJson size={14} /> 下载签名 .txt
          </button>
          <button type="button" className="btn btn-primary" data-testid="export-download-json" disabled={!stats.valid} onClick={handleDownloadJson}>
            <Download size={14} /> 下载 JSON
          </button>
        </>
      }
    >
      <div className="form-stack">
        {stats.valid ? (
          <>
            <div className="export-meta">
              <span className="badge badge--mint">{stats.volume} 联</span>
              <span className="badge badge--sky">
                包围盒 {stats.bbox[0]}×{stats.bbox[1]}×{stats.bbox[2]}
              </span>
              <span className={`badge ${stats.chiral ? 'badge--violet' : 'badge--neutral'}`}>{stats.chiral ? '手性' : '非手性'}</span>
            </div>
            <div className="field-label-row">
              <label className="field-label" htmlFor="export-signature">
                规范化签名（x,y,z;x,y,z;...）
              </label>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                data-testid="export-copy-signature"
                onClick={() => void handleCopy(signature, 'signature', '规范化签名')}
              >
                {copied === 'signature' ? <Check size={14} /> : <ClipboardCopy size={14} />} 复制签名
              </button>
            </div>
            <textarea
              id="export-signature"
              className="input textarea mono"
              data-testid="export-signature"
              data-autofocus
              readOnly
              rows={4}
              value={signature}
              onFocus={(e) => e.currentTarget.select()}
            />
            <div className="export-id-grid">
              <div className="export-id-item">
                <span className="mini-label">freeId（48 变换）</span>
                <code className="sig-value">{stats.freeId}</code>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost btn-xs"
                  onClick={() => void handleCopy(stats.freeId, 'free', ' freeId')}
                  aria-label="复制 freeId"
                >
                  {copied === 'free' ? <Check size={13} /> : <ClipboardCopy size={13} />}
                </button>
              </div>
              <div className="export-id-item">
                <span className="mini-label">oneSidedId（24 旋转）</span>
                <code className="sig-value">{stats.oneSidedId}</code>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost btn-xs"
                  onClick={() => void handleCopy(stats.oneSidedId, 'one', ' oneSidedId')}
                  aria-label="复制 oneSidedId"
                >
                  {copied === 'one' ? <Check size={13} /> : <ClipboardCopy size={13} />}
                </button>
              </div>
            </div>
            <p className="form-hint">JSON 文件包含 name、cubes、签名与手性信息，可在导入面板直接读取。</p>
          </>
        ) : (
          <div className="empty-tile-note">
            <p>当前骨牌为空，没有可导出的内容。请先搭建或载入预设。</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function EditorDialogs({ dialog, onClose }: Props) {
  switch (dialog.type) {
    case 'save':
      return <SaveDialog onClose={onClose} />;
    case 'rename':
      return <RenameDialog id={dialog.id} initialName={dialog.name} onClose={onClose} />;
    case 'import':
      return <ImportDialog onClose={onClose} />;
    case 'export':
      return <ExportDialog onClose={onClose} />;
    default:
      return null;
  }
}
