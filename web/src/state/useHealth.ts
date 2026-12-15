/**
 * /api/health 轮询：顶栏「内核就绪 · N 线程 / 内核未就绪」。
 *
 * 设计要点（避免误报/竞态）：
 * - 同一时刻最多一个健康检查在飞；focus / visibilitychange 触发的“立即补查”只在没有在飞请求且
 *   距上次检查 > 1.2s 时执行，**绝不中止**正在进行的请求（首次加载时尤其重要）。
 * - 只有请求真正失败（网络错误/超时/服务端错误）才会切到 down；被 abort 的请求直接忽略。
 * - 轮询调度只在请求收尾（finally）里安排，保证不会被 silent 分支“吃掉”。
 * - 卸载时中止请求并清理定时器与监听器。
 */
import { useEffect, useState } from 'react';
import { getHealth } from '../api/client';
import type { HealthResponse } from '../types';

export type HealthPhase = 'checking' | 'ready' | 'down';

export interface HealthState {
  phase: HealthPhase;
  data: HealthResponse | null;
  error: string | null;
  checkedAt: number | null;
  /** 默认引擎线程数 min(8, hardwareConcurrency)，仅用于顶栏展示。 */
  threads: number;
}

function defaultThreads(): number {
  if (typeof navigator === 'undefined') return 8;
  const cores = navigator.hardwareConcurrency;
  return Math.max(1, Math.min(8, Number.isFinite(cores) ? cores : 8));
}

function isAbortLike(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: string };
  return e.name === 'AbortError' || e.code === 'ABORTED';
}

export function useHealth(pollMs = 5000): HealthState {
  const [state, setState] = useState<HealthState>({
    phase: 'checking',
    data: null,
    error: null,
    checkedAt: null,
    threads: defaultThreads(),
  });

  useEffect(() => {
    let disposed = false;
    let timer: number | null = null;
    let inFlight = false;
    let lastStartedAt = 0;
    let controller: AbortController | null = null;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const schedule = () => {
      if (disposed) return;
      clearTimer();
      timer = window.setTimeout(() => {
        timer = null;
        void check();
      }, pollMs);
    };

    const check = async (): Promise<void> => {
      if (disposed || inFlight) return;
      inFlight = true;
      lastStartedAt = Date.now();
      const myController = new AbortController();
      controller = myController;
      try {
        const data = await getHealth({ signal: myController.signal, timeoutMs: 6000 });
        if (disposed || myController.signal.aborted) return;
        const ready = data.ok === true && data.engine?.available === true;
        setState((prev) => ({
          phase: ready ? 'ready' : 'down',
          data,
          error: ready ? null : '引擎不可用',
          checkedAt: Date.now(),
          threads: prev.threads,
        }));
      } catch (err) {
        if (disposed || myController.signal.aborted || isAbortLike(err, myController.signal)) return;
        const message = err instanceof Error ? err.message : '健康检查失败';
        setState((prev) => ({
          phase: 'down',
          data: prev.data,
          error: message,
          checkedAt: Date.now(),
          threads: prev.threads,
        }));
      } finally {
        if (controller === myController) controller = null;
        inFlight = false;
        if (!disposed) schedule();
      }
    };

    /** 窗口聚焦/页面可见时的补查：不打断在飞请求，也不在高频触发时重复请求。 */
    const checkIfStale = () => {
      if (disposed || inFlight) return;
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastStartedAt < 1200) return;
      clearTimer();
      void check();
    };

    void check();
    window.addEventListener('focus', checkIfStale);
    document.addEventListener('visibilitychange', checkIfStale);

    return () => {
      disposed = true;
      clearTimer();
      controller?.abort();
      window.removeEventListener('focus', checkIfStale);
      document.removeEventListener('visibilitychange', checkIfStale);
    };
  }, [pollMs]);

  return state;
}
