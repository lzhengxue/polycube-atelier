/**
 * 顶栏内核状态：轮询 /api/health，显示「内核就绪 · N 线程」/「内核未就绪」。
 */
import { Cpu } from 'lucide-react';
import { useHealth } from '../../state/useHealth';

export function HealthStatus() {
  const health = useHealth(5000);
  const ready = health.phase === 'ready';
  const checking = health.phase === 'checking';
  const label = ready ? '内核就绪' : checking ? '内核检查中…' : '内核未就绪';
  const title = ready
    ? `C++ 求解内核可用${health.data?.engine?.version ? ` · ${health.data.engine.version}` : ''}${health.data?.engine?.path ? `\n${health.data.engine.path}` : ''}${health.data?.activeJobs ? `\n运行中任务：${health.data.activeJobs}` : ''}`
    : checking
      ? '正在连接本地求解服务…'
      : `${health.error ?? '无法连接 /api/health'}${health.checkedAt ? `\n最近检查：${new Date(health.checkedAt).toLocaleTimeString('zh-CN')}` : ''}`;

  return (
    <div
      className={`health-pill health-pill--${health.phase}`}
      data-testid="health-status"
      data-state={health.phase}
      data-ready={ready ? 'true' : 'false'}
      title={title}
      role="status"
      aria-live="polite"
    >
      <span className="health-dot" aria-hidden="true" />
      <Cpu size={13} aria-hidden="true" />
      <span className="health-label" data-ready={ready ? 'true' : 'false'}>
        {ready ? (
          <>
            内核就绪 <span className="health-sep">·</span> <span className="mono-num">{health.threads}</span> 线程
          </>
        ) : (
          label
        )}
      </span>
    </div>
  );
}
