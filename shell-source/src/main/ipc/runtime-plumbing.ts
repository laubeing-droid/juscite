/** Runtime request/SSE plumbing, airplane gate, logs, updater, compliance, claw IM, and material extraction IPC. */
import { app } from 'electron';
import { basename } from 'node:path';
import { describeDataComplianceUnreachable, shapeDataComplianceStatus } from '../../shared/ds-gui-api.js';
import { errorMessage, safeJsonParse, WORKSPACE_API_PREFIX } from '../main-utils.js';
import { RuntimeError } from '../runtime-client.js';
import { requireRecord, requireString, type IpcRegistrarDeps, type ShellContext } from './types.js';

const COMPLIANCE_ROUTES = new Set(['environment', 'tasks', 'task', 'task-delete', 'progress', 'file', 'input', 'task-state', 'collect']);
const COMPLIANCE_FILE_KEYS = new Set(['report', 'report_md', 'remediation', 'evidence', 'sdk_pack', 'cross_border_pack', 'privacy_pack', 'code_suggestions']);

async function pollDocumentExtractJob(ctx: ShellContext, intakeRoot: string, fileName: string, jobId: string, signal: AbortSignal) {
  while (!signal.aborted) {
    await new Promise((done) => setTimeout(done, 300));
    const poll = await ctx.runtime.request(`${intakeRoot}/jobs?id=${encodeURIComponent(jobId)}`, 'GET');
    const job = safeJsonParse(poll.body).job as { status?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown } } | undefined;
    if (!poll.ok || !job) return { ok: false, code: 'document_extract_job_lost', message: '解析作业状态不可读取，请重试' };
    if (job.status === 'completed') {
      const result = (job.result ?? {}) as { sourceText?: unknown; document?: unknown };
      const doc = (result.document ?? {}) as { name?: unknown; kind?: unknown; method?: unknown; pages?: unknown; coverage?: unknown };
      return {
        ok: true,
        content: typeof result.sourceText === 'string' ? result.sourceText : '',
        source: { name: typeof doc.name === 'string' ? doc.name : fileName, kind: doc.kind, method: doc.method, pages: doc.pages, coverage: doc.coverage }
      };
    }
    if (job.status === 'failed') {
      return {
        ok: false,
        code: typeof job.error?.code === 'string' ? job.error.code : 'document_extract_failed',
        message: typeof job.error?.message === 'string' ? job.error.message : '文档解析未完成，原文未替换'
      };
    }
    if (job.status === 'cancelled') return { ok: false, code: 'document_extract_cancelled', message: '文档解析已取消' };
  }
  await ctx.runtime.request(`${intakeRoot}/cancel`, 'POST', JSON.stringify({ id: jobId }));
  return { ok: false, code: 'document_extract_timeout', message: '文档解析超时已取消，未产生结果' };
}

function registerRuntimeTransportHandlers({ ctx, put }: IpcRegistrarDeps): void {
  put('runtime:request', async (payload) => {
    const p = (payload ?? {}) as { path?: unknown; method?: unknown; body?: unknown };
    if (typeof p.path !== 'string' || !p.path.startsWith('/')) throw new Error('runtime:request requires an absolute runtime path');
    const method = typeof p.method === 'string' && p.method ? p.method.toUpperCase() : 'GET';
    const body = typeof p.body === 'string' ? p.body : undefined;
    const startedAt = Date.now();
    const isInterrupt = method === 'POST' && /^\/v1\/threads\/[^/?#]+\/turns\/[^/?#]+\/interrupt(?:[?#]|$)/.test(p.path);
    try {
      if (!isInterrupt) {
        const offline = await ctx.maintenance?.offlineRequest(p.path, method, body);
        if (offline) return offline;
      }
      const result = await ctx.runtime.request(p.path, method, body);
      ctx.logs.append({ category: 'req', message: `${method} ${p.path} -> ${result.status} ok=${result.ok} ${Date.now() - startedAt}ms len=${result.body.length}` });
      return result;
    } catch (error) {
      ctx.logs.append({ category: 'req', message: `${method} ${p.path} -> THREW after ${Date.now() - startedAt}ms: ${errorMessage(error)}` });
      const threadTurn = method === 'POST' && /^\/v1\/threads\/[^/?#]+\/turns(?:[?#]|$)/.test(p.path);
      const code = error instanceof RuntimeError && error.code === 'runtime_offline' ? 'runtime_offline' : 'runtime_request_failed';
      ctx.diagnostics.record({ feature: 'runtime', step: threadTurn ? 'post-thread-turn' : 'runtime-request', code });
      throw error;
    }
  });
  put('runtime:reconnect', (payload) => ctx.runtime.reconnect({ forceRestart: (payload as { forceRestart?: unknown } | null)?.forceRestart === true }));
  put('maintenance:state', () => ctx.maintenance?.state() ?? { busy: false, blocked: false, phase: 'unavailable', code: '' });
  put('backup:action', async (payload) => {
    if (!ctx.maintenance) throw new Error('backup_owner_unavailable');
    try { return { ok: true, result: await ctx.maintenance.action(requireRecord(payload)) }; }
    catch (error) {
      const value = error as { code?: string; details?: unknown };
      return { ok: false, code: value.code || 'backup_operation_failed', details: value.details };
    }
  });
  put('airplane:get', () => ctx.runtime.request('/v1/juscite.airplane.gate/state', 'GET'));
  put('airplane:set', (payload) => {
    const p = (payload ?? {}) as { enabled?: unknown; reason?: unknown };
    if (typeof p.enabled !== 'boolean') throw new Error('airplane:set requires boolean enabled');
    const body = typeof p.reason === 'string' && p.reason.trim() ? { enabled: p.enabled, reason: p.reason } : { enabled: p.enabled };
    return ctx.runtime.request('/v1/juscite.airplane.gate/state', 'POST', JSON.stringify(body));
  });
  put('runtime:sse:start', async (payload) => {
    const p = (payload ?? {}) as { threadId?: unknown; sinceSeq?: unknown; streamId?: unknown };
    if (typeof p.threadId !== 'string' || !p.threadId) throw new Error('runtime:sse:start requires threadId');
    const streamId = typeof p.streamId === 'string' && p.streamId ? p.streamId : p.threadId;
    const sinceSeq = typeof p.sinceSeq === 'number' ? p.sinceSeq : undefined;
    await ctx.runtime.startSse(streamId, p.threadId, sinceSeq, {
      onEvent: (frame) => {
        let parsed: unknown = frame.data;
        try { parsed = JSON.parse(frame.data); } catch { /* raw frame text */ }
        ctx.broadcast('runtime:sse-event', { streamId, id: frame.id, event: frame.event, data: parsed });
      },
      onEnd: () => ctx.broadcast('runtime:sse-end', { streamId }),
      onError: (error) => ctx.broadcast('runtime:sse-error', { streamId, code: error.code, message: error.message })
    });
    return { streamId, started: true };
  });
  put('runtime:sse:stop', (payload) => ({ stopped: typeof payload === 'string' ? ctx.runtime.stopSse(payload) : false }));
}

function registerComplianceAndIntakeHandlers({ ctx, put, proxy }: IpcRegistrarDeps): void {
  put('claw:im-install:qrcode', proxy('POST', `${WORKSPACE_API_PREFIX}/channels/install/qr`));
  put('claw:im-install:poll', proxy('POST', `${WORKSPACE_API_PREFIX}/channels/install/poll`));
  put('claw:channel:mirror', proxy('POST', `${WORKSPACE_API_PREFIX}/channels/mirror`));
  put('data-compliance:status', async () => {
    try {
      return shapeDataComplianceStatus(await ctx.runtime.request(`${WORKSPACE_API_PREFIX}/compliance/environment`, 'GET'));
    } catch (error) {
      return { ok: false, running: false, installing: false, baseUrl: '', message: describeDataComplianceUnreachable(error instanceof Error ? error.message : '') };
    }
  });
  put('data-compliance:request', (payload) => {
    const p = (payload ?? {}) as { path?: unknown; method?: unknown; body?: unknown };
    const suffix = requireString(p.path, 'path').replace(/^\/?(?:data-compliance\/)?/, '');
    if (!COMPLIANCE_ROUTES.has(suffix.split('?')[0]!)) throw new Error('compliance_route_retired_use_workspace');
    return ctx.runtime.request(
      `${WORKSPACE_API_PREFIX}/compliance/${suffix}`,
      typeof p.method === 'string' && p.method ? p.method.toUpperCase() : 'GET',
      typeof p.body === 'string' ? p.body : p.body === undefined ? undefined : JSON.stringify(p.body)
    );
  });
  put('data-compliance:submit', proxy('POST', `${WORKSPACE_API_PREFIX}/compliance/tasks`));
  put('data-compliance:download-file', async (payload) => {
    const p = (payload ?? {}) as { taskId?: unknown; fileKey?: unknown };
    const id = requireString(p.taskId, 'taskId');
    const key = requireString(p.fileKey, 'fileKey');
    if (!COMPLIANCE_FILE_KEYS.has(key)) throw new Error('compliance_file_unavailable');
    const res = await ctx.runtime.requestBinary(`${WORKSPACE_API_PREFIX}/compliance/file?id=${encodeURIComponent(id)}&key=${encodeURIComponent(key)}`);
    if (!res.ok) return { ok: false, message: `报告读取失败（HTTP ${res.status}），请确认登录及作业状态。` };
    return { ok: true, dataBase64: res.body, contentType: res.contentType || 'application/octet-stream', filename: basename(res.filename || `${id}-${key}`) };
  });
  put('document:material:extract', async (payload) => {
    const input = (payload && typeof payload === 'object' ? payload : {}) as { fileName?: unknown; dataBase64?: unknown; timeoutMs?: unknown };
    const fileName = requireString(input.fileName, 'fileName');
    const dataBase64 = requireString(input.dataBase64, 'dataBase64');
    const timeoutMs = typeof input.timeoutMs === 'number' && input.timeoutMs > 0 && input.timeoutMs <= 180_000 ? input.timeoutMs : 100_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('document_extract_timeout')), timeoutMs);
    const intakeRoot = `${WORKSPACE_API_PREFIX}/intake`;
    try {
      const started = await ctx.runtime.request(`${intakeRoot}/document-text`, 'POST', JSON.stringify({ name: fileName, dataBase64 }));
      const startBody = safeJsonParse(started.body);
      const startJob = startBody.job as { id?: unknown } | undefined;
      if (!started.ok || startBody.ok === false || typeof startJob?.id !== 'string') {
        return { ok: false, code: 'document_extract_start_failed', message: '文档解析作业未能启动，请确认本机服务已运行' };
      }
      return await pollDocumentExtractJob(ctx, intakeRoot, fileName, startJob.id, controller.signal);
    } finally {
      clearTimeout(timer);
    }
  });
}

export function registerRuntimePlumbingHandlers(deps: IpcRegistrarDeps): void {
  const { ctx, put } = deps;
  registerRuntimeTransportHandlers(deps);
  registerComplianceAndIntakeHandlers(deps);
  put('app:version', () => app.getVersion());
  put('log:error', (payload) => {
    const p = (payload ?? {}) as { category?: unknown; message?: unknown; detail?: unknown };
    ctx.logs.append({ category: typeof p.category === 'string' ? p.category : 'renderer', message: typeof p.message === 'string' ? p.message : '(no message)', detail: p.detail });
    ctx.diagnostics.record({ feature: p.category ?? 'renderer', step: 'renderer-error', code: 'unknown' });
    return { ok: true };
  });
  put('log:get-path', () => ctx.logs.getPath());
  put('log:open-dir', async () => { await ctx.logs.openDir(); return { ok: true }; });
  put('gui:update-state', () => ctx.updater.getState());
  put('gui:update-check', () => ctx.updater.check());
  put('gui:update-download', () => ctx.updater.download());
  put('gui:update-install', () => ctx.updater.install());
}
