/**
 * Node 服务 HTTP 客户端（原生 fetch，无第三方依赖）。
 * 端点与字段按 docs/SPEC.md §8 以及 backend-dev 的字段约定实现；T6 直接复用。
 *
 * 用法：
 *   const { jobId } = await createJob({ kind: 'infinite', params });
 *   const job = await getJob(jobId);           // 轮询，间隔 180–250ms
 *   const health = await getHealth();          // engine.available 判断内核就绪
 *   const res = await canonicalize(cubes);     // { valid, canonical? , error? }
 */
import type {
  CancelJobResponse,
  CanonicalizeResponse,
  CreateJobResponse,
  HealthResponse,
  Job,
  JobListResponse,
  JobRequest,
  Vec3,
} from '../types';

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status = 0, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

interface RequestOptions {
  /** 单次请求超时（毫秒）。 */
  timeoutMs?: number;
  signal?: AbortSignal;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

function buildSignal(timeoutMs: number, external?: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), timeoutMs);
  let onAbort: (() => void) | null = null;
  if (external) {
    if (external.aborted) controller.abort(external.reason);
    else {
      onAbort = () => controller.abort(external.reason);
      external.addEventListener('abort', onAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      window.clearTimeout(timer);
      if (external && onAbort) external.removeEventListener('abort', onAbort);
    },
  };
}

interface RawResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  text: string;
}

async function rawJson<T>(url: string, init: RequestInit, opts: RequestOptions): Promise<RawResult<T>> {
  const timeoutMs = opts.timeoutMs ?? 10000;
  const { signal, cleanup } = buildSignal(timeoutMs, opts.signal);
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal, headers: { Accept: 'application/json', ...(init.headers ?? {}) } });
  } catch (err) {
    cleanup();
    if (isAbortError(err) || signal.aborted) {
      const externalAborted = opts.signal?.aborted === true;
      if (externalAborted) throw new ApiError('请求已取消', 0, 'ABORTED');
      throw new ApiError('请求超时', 0, 'TIMEOUT');
    }
    throw new ApiError('无法连接本地服务（请确认服务已启动）', 0, 'NETWORK');
  }
  let text = '';
  try {
    text = await res.text();
  } catch (err) {
    if (isAbortError(err) || signal.aborted || opts.signal?.aborted) {
      const externalAborted = opts.signal?.aborted === true;
      throw new ApiError(externalAborted ? '请求已取消' : '请求超时', 0, externalAborted ? 'ABORTED' : 'TIMEOUT');
    }
    throw new ApiError('读取响应失败', 0, 'READ_FAILED');
  } finally {
    cleanup();
  }
  let data: T | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as T;
    } catch {
      data = null;
    }
  }
  return { ok: res.ok, status: res.status, data, text };
}

function pickError(data: unknown, fallback: string): { message: string; code?: string } {
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    const message = typeof obj.error === 'string' ? obj.error : typeof obj.message === 'string' ? obj.message : fallback;
    const code = typeof obj.code === 'string' ? obj.code : undefined;
    return { message, code };
  }
  return { message: fallback };
}

/** 健康检查（只读 engine.available 判断内核是否就绪）。 */
export async function getHealth(opts: RequestOptions = {}): Promise<HealthResponse> {
  const res = await rawJson<HealthResponse>('/api/health', { method: 'GET', cache: 'no-store' }, { timeoutMs: 2500, ...opts });
  if (!res.ok || !res.data) {
    const info = pickError(res.data, `健康检查失败（HTTP ${res.status}）`);
    throw new ApiError(info.message, res.status, info.code);
  }
  return res.data;
}

/**
 * 规范化（服务端引擎）。注意：编辑器日常统计使用前端 lib/polycube.ts 的本地计算，
 * 只有需要与引擎交叉核对时才调用本接口。
 * 400/503/504 等返回结构化失败，不抛异常（除网络/超时外）。
 */
export async function canonicalize(cubes: Vec3[], opts: RequestOptions = {}): Promise<CanonicalizeResponse> {
  const res = await rawJson<CanonicalizeResponse>(
    '/api/canonicalize',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cubes }),
    },
    { timeoutMs: 6000, ...opts },
  );
  if (res.data && typeof res.data === 'object' && 'valid' in res.data) {
    return res.data;
  }
  const info = pickError(res.data, `规范化失败（HTTP ${res.status}）`);
  return { valid: false, error: info.message, code: info.code };
}

/** 创建研究任务（infinite / finite），返回 jobId。 */
export async function createJob(request: JobRequest, opts: RequestOptions = {}): Promise<CreateJobResponse> {
  const { kind, params, clientRequestId } = request;
  const body: Record<string, unknown> = { kind, params };
  if (clientRequestId) body.clientRequestId = clientRequestId;
  const res = await rawJson<CreateJobResponse & { error?: string; code?: string }>(
    '/api/jobs',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    { timeoutMs: 8000, ...opts },
  );
  if (!res.ok || !res.data || typeof res.data.jobId !== 'string') {
    const info = pickError(res.data, `创建任务失败（HTTP ${res.status}）`);
    throw new ApiError(info.message, res.status, info.code);
  }
  return { jobId: res.data.jobId };
}

/** 查询任务（轮询）。 */
export async function getJob(jobId: string, opts: RequestOptions = {}): Promise<Job> {
  const res = await rawJson<Job & { error?: unknown }>(
    `/api/jobs/${encodeURIComponent(jobId)}`,
    { method: 'GET', cache: 'no-store' },
    { timeoutMs: 6000, ...opts },
  );
  if (res.status === 404) {
    throw new ApiError('任务不存在或已被清理', 404, 'JOB_NOT_FOUND');
  }
  if (!res.ok || !res.data || typeof res.data.id !== 'string') {
    const info = pickError(res.data, `查询任务失败（HTTP ${res.status}）`);
    throw new ApiError(info.message, res.status, info.code);
  }
  return res.data as Job;
}

/** 取消任务（已结束时服务端幂等返回当前状态）。 */
export async function cancelJob(jobId: string, opts: RequestOptions = {}): Promise<CancelJobResponse> {
  const res = await rawJson<CancelJobResponse>(
    `/api/jobs/${encodeURIComponent(jobId)}/cancel`,
    { method: 'POST' },
    { timeoutMs: 5000, ...opts },
  );
  if (!res.ok || !res.data || typeof res.data.ok !== 'boolean') {
    const info = pickError(res.data, `取消任务失败（HTTP ${res.status}）`);
    throw new ApiError(info.message, res.status, info.code);
  }
  return res.data;
}

/** 最近任务概要（调试/恢复用）。 */
export async function listJobs(opts: RequestOptions = {}): Promise<JobListResponse> {
  const res = await rawJson<JobListResponse>('/api/jobs', { method: 'GET', cache: 'no-store' }, { timeoutMs: 5000, ...opts });
  if (!res.ok || !res.data || !Array.isArray(res.data.jobs)) {
    const info = pickError(res.data, `查询任务列表失败（HTTP ${res.status}）`);
    throw new ApiError(info.message, res.status, info.code);
  }
  return res.data;
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return String(err);
}
