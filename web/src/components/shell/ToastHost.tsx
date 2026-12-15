/**
 * 自定义 Toast：由 workspaceStore.pushToast(message, tone) 驱动（T6 可直接复用）。
 * 每条 toast 带 data-testid="toast"；约 3.4s 自动消失，可点击关闭。
 */
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { useWorkspace, workspaceStore } from '../../state/workspace';
import type { ToastItem } from '../../types';

const ICONS: Record<ToastItem['tone'], typeof Info> = {
  success: CircleCheck,
  warning: TriangleAlert,
  danger: CircleAlert,
  info: Info,
  neutral: Info,
};

function ToastRow({ toast }: { toast: ToastItem }) {
  useEffect(() => {
    const timer = window.setTimeout(() => workspaceStore.dismissToast(toast.id), toast.tone === 'warning' || toast.tone === 'danger' ? 3800 : 3000);
    return () => window.clearTimeout(timer);
  }, [toast.id, toast.tone]);
  const Icon = ICONS[toast.tone] ?? Info;
  return (
    <div className={`toast toast--${toast.tone}`} data-testid="toast" data-tone={toast.tone} role="status">
      <span className="toast-icon">
        <Icon size={15} />
      </span>
      <span className="toast-text">{toast.message}</span>
      <button type="button" className="toast-close" onClick={() => workspaceStore.dismissToast(toast.id)} aria-label="关闭提示">
        <X size={13} />
      </button>
    </div>
  );
}

export function ToastHost() {
  const { toasts } = useWorkspace();
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="toast-host" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <ToastRow key={toast.id} toast={toast} />
      ))}
    </div>,
    document.body,
  );
}
