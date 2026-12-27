/**
 * P15-W01 记忆宿主适配面（A1005 / MEM-PATH-AND-IMPORT-01 / K0252）。
 * 提供召回（turn/resolve）、捕获（turn/capture）、绑定（thread/bind）、策略（thread/policy）、
 * 管理读改（records）、一次性导入（legacy/import）与状态诊断（status）七条路由。
 *
 * @module @juscite/dsh-memory/host-adapter
 */

import { guardRoute, json, readBody, verifyCaseExists } from '../lib/http.mjs';
import { MANUAL_CAPTURE_SOURCES, PERSONAL_PREFERENCE_CATEGORIES } from '../lib/shared.js';
import { createLegacyMemoryFace } from './legacy-memory.js';
import {
  applyInjectionQuota,
  BINDING_KEY_PREFIX,
  FOREGROUND_DEADLINE_MS,
  memoryHomeRoot,
  memoryInjectionLine,
  MemoryScopeError,
  resolveHomeForScope,
  scopeDirFor,
  THREAD_POLICY_KEY_PREFIX,
} from './scopes.js';

const AGENT_KIND = 'juscite';
const MAX_QUEUE = 64;
const guard = (handler) => guardRoute(handler);
const bindingKey = (threadId) => `${BINDING_KEY_PREFIX}${threadId}`;
const policyKey = (threadId) => `${THREAD_POLICY_KEY_PREFIX}${threadId}`;

function visibleParts(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const visible = messages.filter((m) => {
    if (!m || typeof m !== 'object' || m.hidden === true || m.memoryInjected === true) return false;
    if (/^(memory_|memos_)/.test(typeof m.toolName === 'string' ? m.toolName : '')) return false;
    return ['user', 'assistant', 'tool_result'].includes(m.role);
  });
  return {
    userText: visible.filter((m) => m.role === 'user').map((m) => String(m.content ?? '')).join('\n'),
    agentText: visible.filter((m) => m.role === 'assistant').map((m) => String(m.content ?? '')).join('\n'),
    toolCalls: visible.filter((m) => m.role === 'tool_result').map((m) => ({
      name: String(m.toolName ?? 'tool'), ok: m.ok !== false, output: String(m.content ?? ''),
    })),
  };
}

async function taskKey(input, headers) {
  const { taskType, scope, project = '' } = input;
  if (taskType !== 'documentGenerate' || typeof project !== 'string'
      || (scope === 'user' ? project !== '' : scope !== 'project' || !project.trim())) {
    throw new MemoryScopeError('invalid_argument', '仅支持个人或指定案件的起草偏好', 400);
  }
  if (project && (await verifyCaseExists(project, headers)).case?.id !== project) {
    throw new MemoryScopeError('case_not_found', '案件不存在或不可读', 404);
  }
  return 'task.documentGenerate.' + Buffer.from(project).toString('base64url');
}

function createCaptureQueue({ acquire, onCaptureError }) {
  const queue = [];
  const seen = new Set();
  let draining = false;
  let disposed = false;

  async function runJob(job) {
    const deadlineAt = Date.now() + FOREGROUND_DEADLINE_MS;
    const { core, release } = await acquire({ home: job.home });
    try {
      const { sessionId, episodeId } = await core.prepareTurn({
        agent: AGENT_KIND, sessionId: `${AGENT_KIND}-capture-${job.threadId}`,
        userText: job.userText, contextHints: { source: 'juscite-memory-capture', threadId: job.threadId }, deadlineAt,
      });
      try {
        await core.onTurnEnd({
          agent: AGENT_KIND, sessionId, episodeId, agentText: job.agentText ?? '',
          agentThinking: job.agentThinking ?? undefined, toolCalls: Array.isArray(job.toolCalls) ? job.toolCalls : [],
          contextHints: { source: 'juscite-memory-capture', threadId: job.threadId, turnId: job.turnId }, ts: Date.now(),
        });
      } finally {
        await core.closeEpisode(episodeId).catch(() => {});
      }
    } finally {
      release();
    }
  }

  async function drain() {
    if (draining) return;
    draining = true;
    try {
      while (queue.length > 0) {
        const job = queue.shift();
        seen.delete(job.dedupeKey);
        if (disposed || job.signal?.aborted) continue;
        try { await runJob(job); } catch (error) { onCaptureError?.(error, job); }
      }
    } finally {
      draining = false;
    }
  }

  return {
    enqueue(job) {
      if (disposed || queue.length >= MAX_QUEUE) return false;
      const dedupeKey = `${job.threadId}:${job.turnId}`;
      if (seen.has(dedupeKey)) return false;
      seen.add(dedupeKey);
      queue.push({ ...job, dedupeKey });
      void drain();
      return true;
    },
    size: () => queue.length,
    dispose() { disposed = true; queue.length = 0; seen.clear(); },
  };
}

async function readCandidateRecord(core, legacy, recallApproved, bound, entry) {
  const trace = await core.getTrace(entry.id);
  if (!trace) return null;
  const record = legacy.projectRecord(trace, core.kvGet(legacy.metaKeyOf(trace.id), null));
  if (record.state !== 'active') return null;
  if (!bound && (record.scope !== 'user' || !PERSONAL_PREFERENCE_CATEGORIES.includes(record.category)
      || !MANUAL_CAPTURE_SOURCES.includes(record.captureSource))) return null;
  if (!bound && !await recallApproved(core, record)) return null;
  return { ...record, confidence: entry.score, tier: entry.tier, refKind: 'trace' };
}

async function recallForThread(state, { threadId, prompt, caseId, home, bound }) {
  const deadlineAt = Date.now() + FOREGROUND_DEADLINE_MS;
  const { core, release } = await state.acquire({ home });
  let records = [];
  let omittedIds = [];
  let layerBudgets = applyInjectionQuota([]).layerBudgets;
  let degraded = null;
  try {
    const readOne = (entry) => readCandidateRecord(core, state.legacy, state.recallApproved, bound, entry);
    const day = new Date().toDateString();
    const snap = state.snapshots.get(threadId);
    const epoch = state.getEpoch();
    let reused = false;
    if (snap?.day === day && snap.caseId === caseId) {
      const checked = await Promise.all(snap.entries.map(readOne));
      if (state.getEpoch() === epoch && checked.every((r, i) => r?.revision === snap.entries[i].revision)) {
        records = checked; omittedIds = snap.omittedIds; reused = true;
      }
    }
    if (!reused) {
      const result = await core.searchMemory({
        agent: AGENT_KIND, query: prompt, reason: 'turn_start', deadlineAt, contextHints: { threadId, caseId },
      });
      const eligible = [];
      for (const hit of result.hits ?? []) {
        if (hit.refKind !== 'trace') continue;
        const record = await readOne({ id: hit.refId, score: hit.score ?? 0, tier: hit.tier ?? null });
        if (record) eligible.push(record);
      }
      ({ memories: records, layerBudgets, omittedIds } = applyInjectionQuota(eligible));
      if (state.getEpoch() !== epoch) { records = []; omittedIds = []; }
      else {
        if (state.snapshots.size >= 128) state.snapshots.delete(state.snapshots.keys().next().value);
        state.snapshots.set(threadId, {
          caseId, day, omittedIds,
          entries: records.map((r) => ({ id: r.id, revision: r.revision, score: r.confidence, tier: r.tier })),
        });
      }
    }
  } catch (error) {
    degraded = `memory_recall_degraded: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    release();
  }
  return { records, omittedIds, layerBudgets, degraded };
}

async function handleTurnResolve(state, request) {
  const body = await readBody(request);
  const threadId = String(body.threadId ?? '');
  if (!threadId) throw new MemoryScopeError('invalid_argument', 'threadId 必填', 400);
  const policy = await state.readPersonalKv(policyKey(threadId));
  if (policy === 'none' || (body.audience !== undefined && body.audience !== 'personal')) {
    state.invalidateSnapshot(threadId);
    state.recordDiagnostics(threadId, body.turnId ?? null, []);
    return json({
      memoryIds: [], snapshotIds: [], omittedIds: [], memories: [], instructions: [], injectionText: '',
      captureAllowed: false, reason: policy === 'none' ? 'thread_policy_none' : 'organization_authority_unavailable',
    });
  }
  const binding = await state.readPersonalKv(bindingKey(threadId));
  const bound = Boolean(binding?.caseId);
  const caseId = bound ? String(binding.caseId) : null;
  const home = resolveHomeForScope({ dir: scopeDirFor(bound ? 'case' : 'personal', bound ? caseId : undefined) });
  const { records, omittedIds, layerBudgets, degraded } = await recallForThread(state, {
    threadId, prompt: String(body.prompt ?? body.userText ?? ''), caseId, home, bound,
  });
  const notice = bound
    ? '以下是本案记忆，供本回合参考；与当前案卷冲突时以案卷为准。'
    : '本线程未绑定案件：以下仅已采纳个人偏好（unboundRecall），案件背景不在召回范围；绑定后本案背景可用。';
  const ids = records.map((r) => r.id);
  state.recordDiagnostics(threadId, body.turnId ?? null, ids);
  return json({
    memoryIds: ids, snapshotIds: ids, omittedIds, layerBudgets, memories: records,
    instructions: records.length > 0 ? [degraded ?? notice] : (degraded ? [degraded] : (bound ? [] : [notice])),
    injectionText: records.map(memoryInjectionLine).join('\n'), captureAllowed: true, caseId, bound, threadId,
  });
}

async function handleRecordsGet(state, q, headers) {
  if (q.has('taskType')) {
    const key = await taskKey(Object.fromEntries(q), headers);
    return json({ ok: true, memories: await state.legacy.listTaskPreferences(key, q.get('includeInactive') === '1') });
  }
  const id = q.get('id');
  if (id) {
    const record = await state.legacy.get(id, { includeInactive: q.get('includeInactive') === '1' });
    if (!record) return json({ ok: false, code: 'not_found', error: `记忆不存在: ${id}` }, 404);
    return json({ ok: true, memory: record });
  }
  if (q.get('diagnostics') === '1') {
    const threadId = q.get('threadId');
    const turnId = q.get('turnId');
    const seen = threadId ? state.diagnosticsByThread.get(threadId) : null;
    const ids = threadId ? (seen && (!turnId || turnId === seen.turnId) ? seen.ids : []) : state.getLastInjectedIds();
    return json({ ...state.legacy.status({ memoryIds: ids, lastInjectedIds: ids }), ...(threadId && { threadId, turnId: seen?.turnId ?? null }) });
  }
  const page = await state.legacy.list({
    query: q.get('query') ?? q.get('q') ?? '', state: q.get('state') ?? undefined,
    scope: q.get('scope') ?? undefined, category: q.get('category') ?? undefined,
    limit: q.get('limit') ? Number(q.get('limit')) : 50, offset: q.get('offset') ? Number(q.get('offset')) : 0,
    includeInactive: q.get('includeInactive') === '1',
  });
  return json({ ok: true, ...page });
}

async function handleTaskPreferencePost(legacy, body, headers) {
  const action = body._override;
  if (action !== undefined && action !== 'PATCH' && action !== 'DELETE') {
    throw new MemoryScopeError('invalid_argument', '起草偏好操作无效', 400);
  }
  let project = body.project ?? '';
  if (action) {
    if (!String(body.id).startsWith('task.documentGenerate.')) throw new MemoryScopeError('invalid_argument', '起草偏好 ID 无效', 400);
    project = Buffer.from(body.id.slice('task.documentGenerate.'.length), 'base64url').toString();
  }
  const id = await taskKey({
    taskType: body.taskType ?? (action && 'documentGenerate'),
    scope: body.scope ?? (action && (project ? 'project' : 'user')), project,
  }, headers);
  if (action && (id !== body.id || (body.project !== undefined && project !== body.project))) {
    throw new MemoryScopeError('invalid_argument', '不能更改起草偏好的所属案件', 400);
  }
  return json({ ok: true, memory: await legacy.saveTaskPreference(id, project, body) }, action ? 200 : 201);
}

async function handleRecordsRoute(state, request) {
  const q = new URL(request.url).searchParams;
  if (request.method === 'GET' || request.method === 'HEAD') return handleRecordsGet(state, q, request.headers);
  const body = await readBody(request);
  if (body.taskType !== undefined || String(body.id).startsWith('task.')) {
    return handleTaskPreferencePost(state.legacy, body, request.headers);
  }
  const override = body._override;
  if (request.method === 'POST' && override === undefined) return json({ ok: true, memory: await state.legacy.create(body) }, 201);
  if (request.method !== 'POST' || (override !== 'PATCH' && override !== 'DELETE')) {
    throw new MemoryScopeError('invalid_argument', `records 面不支持 ${request.method}${override ? `(_override=${override})` : ''}`, 405);
  }
  const id = String(body.id ?? q.get('id') ?? '');
  if (!id) throw new MemoryScopeError('invalid_argument', 'id 必填', 400);
  if (override === 'PATCH') return json({ ok: true, memory: await state.legacy.update(id, body) });
  const expectedRevision = body.expectedRevision ?? (q.get('expectedRevision') !== null ? Number(q.get('expectedRevision')) : undefined);
  const result = await state.legacy.remove(id, { expectedRevision, purge: body.purge === true || q.get('permanent') === 'true' });
  if (!result.purged) return json({ ok: true, memory: await state.legacy.get(id, { includeInactive: true }) });
  return json({ ok: true, id: result.id, purged: true });
}

async function handleTurnCapture(state, queue, request) {
  const body = await readBody(request);
  const threadId = String(body.threadId ?? '');
  const turnId = String(body.turnId ?? '');
  if (!threadId || !turnId) throw new MemoryScopeError('invalid_argument', 'threadId 与 turnId 必填', 400);
  if (await state.readPersonalKv(policyKey(threadId)) === 'none') {
    return json({ ok: false, code: 'capture_rejected', error: 'threadPolicy=none：本回合零捕获', queued: false }, 200);
  }
  const binding = await state.readPersonalKv(bindingKey(threadId));
  const home = resolveHomeForScope({ dir: binding?.caseId ? scopeDirFor('case', String(binding.caseId)) : scopeDirFor('thread', threadId) });
  const visible = visibleParts(body);
  if (!visible.userText.trim()) return json({ ok: true, queued: false, reason: 'no_visible_content' });
  const queued = queue.enqueue({ threadId, turnId, home, ...visible, agentThinking: body.agentThinking, signal: request.signal });
  return json({ ok: true, queued, queueLength: queue.size() });
}

function buildRoutes(state, queue) {
  return [
    { path: '/api/juscite-memory/turn/resolve', methods: ['POST'], requestBody: 'buffered', fetch: guard((req) => handleTurnResolve(state, req)) },
    { path: '/api/juscite-memory/turn/capture', methods: ['POST'], requestBody: 'buffered', fetch: guard((req) => handleTurnCapture(state, queue, req)) },
    {
      path: '/api/juscite-memory/thread/bind', methods: ['POST'], requestBody: 'buffered',
      fetch: guard(async (request) => {
        const body = await readBody(request);
        const threadId = String(body.threadId ?? '');
        const caseId = String(body.caseId ?? '');
        if (!threadId || !caseId) throw new MemoryScopeError('invalid_argument', 'threadId 与 caseId 必填', 400);
        await verifyCaseExists(caseId, request.headers);
        const previous = await state.readPersonalKv(bindingKey(threadId));
        const bindingRevision = Number(previous?.bindingRevision ?? 0) + 1;
        await state.writePersonalKv(bindingKey(threadId), { caseId, bindingRevision });
        state.invalidateSnapshot(threadId);
        return json({ ok: true, threadId, caseId, bindingRevision });
      }),
    },
    {
      path: '/api/juscite-memory/thread/policy', methods: ['POST'], requestBody: 'buffered',
      fetch: guard(async (request) => {
        const body = await readBody(request);
        const threadId = String(body.threadId ?? '');
        const policy = String(body.policy ?? '');
        if (!threadId) throw new MemoryScopeError('invalid_argument', 'threadId 必填', 400);
        if (policy !== 'default' && policy !== 'none') throw new MemoryScopeError('invalid_argument', "policy 只允许 'default'|'none'", 400);
        await state.writePersonalKv(policyKey(threadId), policy);
        state.invalidateSnapshot(threadId);
        return json({ ok: true, threadId, policy });
      }),
    },
    { path: '/api/juscite-memory/records', methods: ['GET', 'HEAD', 'POST'], requestBody: 'buffered', fetch: guard((req) => handleRecordsRoute(state, req)) },
    { path: '/api/juscite-memory/legacy/import', methods: ['POST'], requestBody: 'buffered', fetch: guard(async () => json({ ok: true, ...(await state.legacy.importLegacy()) })) },
    {
      path: '/api/juscite-memory/status', methods: ['GET', 'HEAD'],
      fetch: guard(async () => {
        const page = await state.legacy.list({ limit: 1, includeInactive: false });
        const all = await state.legacy.list({ limit: 10000, includeInactive: true });
        return json(state.legacy.status({
          memoryIds: [], rootDir: memoryHomeRoot(), activeCount: page.total,
          tombstoneCount: all.memories.filter((r) => r.state !== 'active').length, lastInjectedIds: [],
        }));
      }),
    },
  ];
}

export function createMemoryHostAdapter({ acquire, onCaptureError, recallApproved, onRecordChanged } = {}) {
  const snapshots = new Map();
  const diagnosticsByThread = new Map();
  let lastInjectedIds = [];
  let snapshotEpoch = 0;
  const invalidateSnapshot = (threadId) => { snapshotEpoch++; snapshots.delete(threadId); };
  const legacy = createLegacyMemoryFace({
    acquire, recallApproved,
    onRecordChanged: async (id) => {
      snapshotEpoch++;
      for (const [tid, snap] of snapshots) { if (snap.caseId === null) snapshots.delete(tid); }
      await onRecordChanged?.(id);
    },
  });
  const withPersonal = async (fn) => {
    const { core, release } = await acquire({ home: resolveHomeForScope({ dir: scopeDirFor('personal', undefined) }) });
    try { return await fn(core); } finally { release(); }
  };
  const state = {
    acquire, legacy, recallApproved, snapshots, diagnosticsByThread, invalidateSnapshot,
    getEpoch: () => snapshotEpoch,
    getLastInjectedIds: () => lastInjectedIds,
    recordDiagnostics(threadId, turnId, ids) {
      lastInjectedIds = ids;
      if (diagnosticsByThread.size >= 128) diagnosticsByThread.delete(diagnosticsByThread.keys().next().value);
      diagnosticsByThread.set(threadId, { turnId, ids });
    },
    readPersonalKv: (key) => withPersonal((core) => core.kvGet(key, null)),
    writePersonalKv: (key, value) => withPersonal((core) => core.kvSet(key, value)),
  };
  const queue = createCaptureQueue({ acquire, onCaptureError });
  return { routes: buildRoutes(state, queue), invalidateSnapshot, legacy, memoryHomeRoot, dispose: () => queue.dispose() };
}
