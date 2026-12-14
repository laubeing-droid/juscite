/**
 * P15-W01 记忆宿主适配面（A1005 / MEM-PATH-AND-IMPORT-01 / K0252）。
 *
 * 召回入口 POST /api/juscite-memory/turn/resolve：按 scopes.js 解析本 thread 的 home 与绑定，
 * 冻结本回合 {caseId, home, 模型} 快照；threadPolicy='none' 直接返回
 * {memoryIds:[],instructions:[],injectionText:'',captureAllowed:false}；否则调原 core 检索
 * （reason:'turn_start'，前台 3 秒预算），把命中投影为旧 MemoryRecord 形状并返回 captureAllowed:true。
 *
 * 捕获入口 POST /api/juscite-memory/turn/capture：服务端重查 threadPolicy（none 拒绝入队，
 * 不信任调用方）；剔除插件召回消息与 memory_*、memos_* 工具返回（防回忆自入库）；只接收可见
 * user/assistant/工具结果，组装原 TurnInputDTO/TurnResultDTO（upstream MemOS agent-contract/dto.ts
 * 形状）后入有界后台队列：队列去重、同 3 秒预算、取消信号、dispose 清队——机制沿原
 * adapters/deepseek-harness 桥的队列样式。每回合入队请求冻结当时 headers/scope/signal。
 *
 * 绑定 POST /api/juscite-memory/thread/bind：先经现 GET /api/juscite-cases/workbench/case?id
 * 核案件（不以 cwd 猜案），再写 personal home kv juscite.memory.binding.<threadId>。
 * 策略 POST /api/juscite-memory/thread/policy：'default'|'none' 写 kv（'none'=隐私临时会话/
 * 记忆辅助回合：零召回零捕获，重启后仍有效，不靠提示词约束）。
 *
 * 管理/查询面 /api/juscite-memory/records 与 /api/juscite-memory/legacy/import（旧 /v1/memory
 * 五路由转发到这里）；GET /api/juscite-memory/status 返回真实状态供 runtime/info capabilities.memory。
 *
 * @module @juscite/dsh-memory/host-adapter
 */

import { resolveHomeForScope, scopeDirFor, memoryHomeRoot, MemoryScopeError, BINDING_KEY_PREFIX, THREAD_POLICY_KEY_PREFIX, FOREGROUND_DEADLINE_MS, applyInjectionQuota, memoryInjectionLine } from './scopes.js';
import { createLegacyMemoryFace, MemoryRevisionConflictError } from './legacy-memory.js';

const AGENT_KIND = 'juscite';
const MAX_QUEUE = 64;
const CAPTURE_DEADLINE_MS = FOREGROUND_DEADLINE_MS;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** 池内 apiRoute catch 同款：具名错误 {code,message} 原文回带，不静默降级。 */
const guard = (handler) => async (request) => {
  try {
    return await handler(request);
  } catch (error) {
    const status = error instanceof MemoryScopeError || typeof error?.status === 'number' ? error.status : 400;
    const code = typeof error?.code === 'string' ? error.code : 'invalid_request';
    return json({ ok: false, code, error: error instanceof Error ? error.message : String(error) }, status);
  }
};

async function readBody(request) {
  let parsed = null;
  try {
    parsed = await request.json();
  } catch {
    throw new MemoryScopeError('invalid_argument', '请求体必须是 JSON', 400);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new MemoryScopeError('invalid_argument', '请求体必须是 JSON 对象', 400);
  }
  return parsed;
}

/** 案件绑定前核验：固定走现公开读面 GET /api/juscite-cases/workbench/case?id（loopback 127.0.0.1）。 */
async function verifyCaseExists(caseId, requestHeaders) {
  if (!process.env.JUSCITE_RUNTIME_URL) {
    throw new MemoryScopeError('dependency_unavailable', '本机业务接口未接通，无法核验案件', 503);
  }
  const url = new URL('/api/juscite-cases/workbench/case?id=' + encodeURIComponent(String(caseId)), process.env.JUSCITE_RUNTIME_URL);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') {
    throw new MemoryScopeError('dependency_unavailable', '案件核验仅允许本机127.0.0.1', 503);
  }
  const headers = {};
  const cookie = new Headers(requestHeaders ?? undefined).get('cookie');
  if (cookie) headers.cookie = cookie;
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`;
  let response;
  try {
    response = await fetch(url, { method: 'GET', headers, redirect: 'error' });
  } catch (error) {
    throw new MemoryScopeError('dependency_unavailable', `案件核验请求失败（${error instanceof Error ? error.message : String(error)}）`, 503);
  }
  if (!response.ok) {
    throw new MemoryScopeError('case_not_found', `绑定失败：案件不存在或不可读（HTTP ${response.status}）`, 404);
  }
  return response.json().catch(() => ({}));
}

export function createMemoryHostAdapter({ acquire, kvAt, onCaptureError, recallApproved, onRecordChanged } = {}) {
  const snapshots = new Map();
  const diagnosticsByThread = new Map();
  let lastInjectedIds = [];
  let snapshotEpoch = 0;
  const invalidateSnapshot = (threadId) => {
    snapshotEpoch++;
    snapshots.delete(threadId);
  };
  const legacy = createLegacyMemoryFace({ acquire, recallApproved, onRecordChanged: async (id) => {
    snapshotEpoch++;
    for (const [threadId, snapshot] of snapshots) {
      if (snapshot.caseId === null) snapshots.delete(threadId);
    }
    await onRecordChanged?.(id);
  } });
  legacy.bindKvAccess(kvAt);

  async function taskKey(input, headers) {
    const { taskType, scope, project = '' } = input;
    if (taskType !== 'documentGenerate' || typeof project !== 'string' ||
        (scope === 'user' ? project !== '' : scope !== 'project' || !project.trim())) {
      throw new MemoryScopeError('invalid_argument', '仅支持个人或指定案件的起草偏好', 400);
    }
    if (project && (await verifyCaseExists(project, headers)).case?.id !== project) {
      throw new MemoryScopeError('case_not_found', '案件不存在或不可读', 404);
    }
    return 'task.documentGenerate.' + Buffer.from(project).toString('base64url');
  }

  const bindingKey = (threadId) => `${BINDING_KEY_PREFIX}${threadId}`;
  const policyKey = (threadId) => `${THREAD_POLICY_KEY_PREFIX}${threadId}`;

  async function readPersonalKv(key) {
    const home = resolveHomeForScope({ dir: scopeDirFor('personal', undefined) });
    const { core, release } = await acquire({ home });
    try {
      return kvAt.getMeta(core, key);
    } finally {
      release();
    }
  }

  async function writePersonalKv(key, value) {
    const home = resolveHomeForScope({ dir: scopeDirFor('personal', undefined) });
    const { core, release } = await acquire({ home });
    try {
      kvAt.setMeta(core, key, value);
    } finally {
      release();
    }
  }

  // ── 有界后台捕获队列（沿原 deepseek-harness 桥队列样式）──
  const captureQueue = [];
  const captureSeen = new Set();
  let draining = false;
  let disposed = false;

  function enqueueCapture(job) {
    if (disposed) return false;
    if (captureQueue.length >= MAX_QUEUE) return false;
    const dedupeKey = `${job.threadId}:${job.turnId}`;
    if (captureSeen.has(dedupeKey)) return false;
    captureSeen.add(dedupeKey);
    captureQueue.push({ ...job, dedupeKey });
    void drainCaptureQueue();
    return true;
  }

  async function drainCaptureQueue() {
    if (draining) return;
    draining = true;
    try {
      while (captureQueue.length > 0) {
        const job = captureQueue.shift();
        captureSeen.delete(job.dedupeKey);
        if (disposed) continue;
        if (job.signal?.aborted) continue;
        try {
          await runCaptureJob(job);
        } catch (error) {
          if (typeof onCaptureError === 'function') onCaptureError(error, job);
        }
      }
    } finally {
      draining = false;
    }
  }

  /** 队列消费：prepareTurn（跳过前台检索）→ onTurnEnd 落 trace → closeEpisode（后台整合沿原管线）。 */
  async function runCaptureJob(job) {
    const deadlineAt = Date.now() + CAPTURE_DEADLINE_MS;
    const home = job.home;
    const { core, release } = await acquire({ home });
    try {
      const { sessionId, episodeId } = await core.prepareTurn({
        agent: AGENT_KIND,
        sessionId: `${AGENT_KIND}-capture-${job.threadId}`,
        userText: job.userText,
        contextHints: { source: 'juscite-memory-capture', threadId: job.threadId },
        deadlineAt,
      });
      try {
        await core.onTurnEnd({
          agent: AGENT_KIND,
          sessionId,
          episodeId,
          agentText: job.agentText ?? '',
          agentThinking: job.agentThinking ?? undefined,
          toolCalls: Array.isArray(job.toolCalls) ? job.toolCalls : [],
          contextHints: { source: 'juscite-memory-capture', threadId: job.threadId, turnId: job.turnId },
          ts: Date.now(),
        });
      } finally {
        await core.closeEpisode(episodeId).catch(() => { /* 收口错误经队列日志面观察 */ });
      }
    } finally {
      release();
    }
  }

  /** 可见输入筛选：剔除插件召回消息与 memory_*、memos_* 工具返回（防回忆自入库）。 */
  function visibleParts(body) {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const visible = messages.filter((message) => {
      if (!message || typeof message !== 'object') return false;
      if (message.hidden === true || message.memoryInjected === true) return false;
      const name = typeof message.toolName === 'string' ? message.toolName : '';
      if (/^(memory_|memos_)/.test(name)) return false;
      return ['user', 'assistant', 'tool_result'].includes(message.role);
    });
    const userText = visible.filter((m) => m.role === 'user').map((m) => String(m.content ?? '')).join('\n');
    const agentText = visible.filter((m) => m.role === 'assistant').map((m) => String(m.content ?? '')).join('\n');
    const toolCalls = visible.filter((m) => m.role === 'tool_result').map((m) => ({
      name: String(m.toolName ?? 'tool'),
      ok: m.ok !== false,
      output: String(m.content ?? ''),
    }));
    return { userText, agentText, toolCalls };
  }

  /** 按线程解析召回 home：显式绑定→case home（本案背景+偏好）；未绑定→personal home
   * （unboundRecall=只取已采纳个人偏好并提示未绑定）。 */
  async function resolveRecallHome(threadId) {
    const binding = await readPersonalKv(bindingKey(threadId));
    if (binding && binding.caseId) {
      return { caseId: String(binding.caseId), home: resolveHomeForScope({ dir: scopeDirFor('case', String(binding.caseId)) }), bound: true };
    }
    return { caseId: null, home: resolveHomeForScope({ dir: scopeDirFor('personal', undefined) }), bound: false };
  }

  /** 按线程解析捕获 home：显式绑定→case home；未绑定→thread 私有 home
   * （自动捕获不落 personal）。 */
  async function resolveCaptureHome(threadId) {
    const binding = await readPersonalKv(bindingKey(threadId));
    if (binding && binding.caseId) {
      return { caseId: String(binding.caseId), home: resolveHomeForScope({ dir: scopeDirFor('case', String(binding.caseId)) }) };
    }
    return { caseId: null, home: resolveHomeForScope({ dir: scopeDirFor('thread', String(threadId)) }) };
  }

  const routes = [
    {
      path: '/api/juscite-memory/turn/resolve',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: guard(async (request) => {
        const body = await readBody(request);
        const threadId = String(body.threadId ?? '');
        if (!threadId) throw new MemoryScopeError('invalid_argument', 'threadId 必填', 400);
        const prompt = String(body.prompt ?? body.userText ?? '');
        const policy = await readPersonalKv(policyKey(threadId));
        if (policy === 'none' || (body.audience !== undefined && body.audience !== 'personal')) {
          invalidateSnapshot(threadId);
          lastInjectedIds = [];
          if (diagnosticsByThread.size >= 128) diagnosticsByThread.delete(diagnosticsByThread.keys().next().value);
          diagnosticsByThread.set(threadId, { turnId: body.turnId ?? null, ids: [] });
          return json({ memoryIds: [], snapshotIds: [], omittedIds: [], memories: [], instructions: [], injectionText: '', captureAllowed: false, reason: policy === 'none' ? 'thread_policy_none' : 'organization_authority_unavailable' });
        }
        const { caseId, home, bound } = await resolveRecallHome(threadId);
        const deadlineAt = Date.now() + FOREGROUND_DEADLINE_MS;
        const { core, release } = await acquire({ home });
        let records = [];
        let omittedIds = [];
        let layerBudgets = applyInjectionQuota([]).layerBudgets;
        let degraded = null;
        try {
          async function readSnapshotRecord(entry) {
            const trace = await core.getTrace(entry.id);
            if (!trace) return null;
            const meta = kvAt.getMeta(core, legacy.metaKeyOf(trace.id));
            const record = legacy.projectRecord(trace, meta);
            if (record.state !== 'active') return null;
            if (!bound && (record.scope !== 'user' || !['profile', 'preference', 'workflow'].includes(record.category)
              || !['manual', 'explicit', 'confirmed'].includes(record.captureSource))) return null;
            if (!bound && !await recallApproved(core, record)) return null;
            return { ...record, confidence: entry.score, tier: entry.tier, refKind: 'trace' };
          }
          const day = new Date().toDateString();
          const snapshot = snapshots.get(threadId);
          const epoch = snapshotEpoch;
          let reused = false;
          if (snapshot?.day === day && snapshot.caseId === caseId) {
            const checked = await Promise.all(snapshot.entries.map(readSnapshotRecord));
            if (snapshotEpoch === epoch && checked.every((record, index) => record?.revision === snapshot.entries[index].revision)) {
              records = checked;
              omittedIds = snapshot.omittedIds;
              reused = true;
            }
          }
          if (!reused) {
            const result = await core.searchMemory({
              agent: AGENT_KIND, query: prompt, reason: 'turn_start', deadlineAt,
              contextHints: { threadId, caseId },
            });
            const eligible = [];
            for (const hit of result.hits ?? []) {
              if (hit.refKind !== 'trace') continue;
              const record = await readSnapshotRecord({ id: hit.refId, score: hit.score ?? 0, tier: hit.tier ?? null });
              if (record) eligible.push(record);
            }
            ({ memories: records, layerBudgets, omittedIds } = applyInjectionQuota(eligible));
            if (snapshotEpoch !== epoch) {
              records = [];
              omittedIds = [];
            } else {
              if (snapshots.size >= 128) snapshots.delete(snapshots.keys().next().value);
              snapshots.set(threadId, {
                caseId, day, omittedIds,
                entries: records.map((record) => ({ id: record.id, revision: record.revision, score: record.confidence, tier: record.tier })),
              });
            }
          }
        } catch (error) {
          // closing/超 3 秒预算：具名 degraded，不阻写稿、不返回伪语义成功。
          degraded = `memory_recall_degraded: ${error instanceof Error ? error.message : String(error)}`;
        } finally {
          release();
        }
        const notice = bound
          ? '以下是本案记忆，供本回合参考；与当前案卷冲突时以案卷为准。'
          : '本线程未绑定案件：以下仅已采纳个人偏好（unboundRecall），案件背景不在召回范围；绑定后本案背景可用。';
        lastInjectedIds = records.map((record) => record.id);
        if (diagnosticsByThread.size >= 128) diagnosticsByThread.delete(diagnosticsByThread.keys().next().value);
        diagnosticsByThread.set(threadId, { turnId: body.turnId ?? null, ids: lastInjectedIds });
        return json({
          memoryIds: lastInjectedIds,
          snapshotIds: lastInjectedIds,
          omittedIds,
          layerBudgets,
          memories: records,
          instructions: records.length > 0
            ? [degraded ?? notice]
            : (degraded ? [degraded] : (bound ? [] : [notice])),
          injectionText: records.map(memoryInjectionLine).join('\n'),
          captureAllowed: true,
          caseId,
          bound,
          threadId,
        });
      }),
    },
    {
      path: '/api/juscite-memory/turn/capture',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: guard(async (request) => {
        const body = await readBody(request);
        const threadId = String(body.threadId ?? '');
        const turnId = String(body.turnId ?? '');
        if (!threadId || !turnId) throw new MemoryScopeError('invalid_argument', 'threadId 与 turnId 必填', 400);
        // 服务端重查 threadPolicy：none 拒绝入队，不信任调用方。
        const policy = await readPersonalKv(policyKey(threadId));
        if (policy === 'none') {
          return json({ ok: false, code: 'capture_rejected', error: 'threadPolicy=none：本回合零捕获', queued: false }, 200);
        }
        const { home } = await resolveCaptureHome(threadId);
        const visible = visibleParts(body);
        if (!visible.userText.trim()) {
          return json({ ok: true, queued: false, reason: 'no_visible_content' });
        }
        const queued = enqueueCapture({
          threadId,
          turnId,
          home,
          userText: visible.userText,
          agentText: visible.agentText,
          agentThinking: body.agentThinking,
          toolCalls: visible.toolCalls,
          signal: request.signal,
        });
        return json({ ok: true, queued, queueLength: captureQueue.length });
      }),
    },
    {
      path: '/api/juscite-memory/thread/bind',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: guard(async (request) => {
        const body = await readBody(request);
        const threadId = String(body.threadId ?? '');
        const caseId = String(body.caseId ?? '');
        if (!threadId || !caseId) throw new MemoryScopeError('invalid_argument', 'threadId 与 caseId 必填', 400);
        // 先核案件（不以 cwd 猜案），再写绑定。
        await verifyCaseExists(caseId, request.headers);
        const previous = await readPersonalKv(bindingKey(threadId));
        const bindingRevision = Number(previous?.bindingRevision ?? 0) + 1;
        await writePersonalKv(bindingKey(threadId), { caseId, bindingRevision });
        invalidateSnapshot(threadId);
        return json({ ok: true, threadId, caseId, bindingRevision });
      }),
    },
    {
      path: '/api/juscite-memory/thread/policy',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: guard(async (request) => {
        const body = await readBody(request);
        const threadId = String(body.threadId ?? '');
        const policy = String(body.policy ?? '');
        if (!threadId) throw new MemoryScopeError('invalid_argument', 'threadId 必填', 400);
        if (policy !== 'default' && policy !== 'none') {
          throw new MemoryScopeError('invalid_argument', "policy 只允许 'default'|'none'", 400);
        }
        await writePersonalKv(policyKey(threadId), policy);
        invalidateSnapshot(threadId);
        return json({ ok: true, threadId, policy });
      }),
    },
    {
      // G2 connection methods 闭集=GET/HEAD/POST（柜台现实）；PATCH/DELETE 由
      // runtime 转发层以 POST body _override:'PATCH'|'DELETE' 承载（方法覆盖语义）。
      path: '/api/juscite-memory/records',
      methods: ['GET', 'HEAD', 'POST'],
      requestBody: 'buffered',
      fetch: guard(async (request) => {
        const url = new URL(request.url);
        const q = url.searchParams;
        if (request.method === 'GET' || request.method === 'HEAD') {
          if (q.has('taskType')) {
            const key = await taskKey(Object.fromEntries(q), request.headers);
            return json({ ok: true, memories: await legacy.listTaskPreferences(key, q.get('includeInactive') === '1') });
          }
          const id = q.get('id');
          if (id) {
            const record = await legacy.get(id, { includeInactive: q.get('includeInactive') === '1' });
            if (!record) return json({ ok: false, code: 'not_found', error: `记忆不存在: ${id}` }, 404);
            return json({ ok: true, memory: record });
          }
          if (q.get('diagnostics') === '1') {
            const threadId = q.get('threadId');
            const turnId = q.get('turnId');
            const seen = threadId ? diagnosticsByThread.get(threadId) : null;
            const ids = threadId ? (seen && (!turnId || turnId === seen.turnId) ? seen.ids : []) : lastInjectedIds;
            return json({ ...legacy.status({ memoryIds: ids, lastInjectedIds: ids }), ...(threadId && { threadId, turnId: seen?.turnId ?? null }) });
          }
          const page = await legacy.list({
            query: q.get('query') ?? q.get('q') ?? '',
            state: q.get('state') ?? undefined,
            scope: q.get('scope') ?? undefined,
            category: q.get('category') ?? undefined,
            limit: q.get('limit') ? Number(q.get('limit')) : 50,
            offset: q.get('offset') ? Number(q.get('offset')) : 0,
            includeInactive: q.get('includeInactive') === '1',
          });
          return json({ ok: true, ...page });
        }
        const body = await readBody(request);
        if (body.taskType !== undefined || String(body.id).startsWith('task.')) {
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
          }, request.headers);
          if (action && (id !== body.id || (body.project !== undefined && project !== body.project))) {
            throw new MemoryScopeError('invalid_argument', '不能更改起草偏好的所属案件', 400);
          }
          const memory = await legacy.saveTaskPreference(id, project, body);
          return json({ ok: true, memory }, action ? 200 : 201);
        }
        if (request.method === 'POST' && body._override === undefined) {
          const record = await legacy.create(body);
          return json({ ok: true, memory: record }, 201);
        }
        const override = body._override;
        if (request.method !== 'POST' || (override !== 'PATCH' && override !== 'DELETE')) {
          throw new MemoryScopeError('invalid_argument', `records 面不支持 ${request.method}${override ? `(_override=${override})` : ''}`, 405);
        }
        if (override === 'PATCH') {
          const id = String(body.id ?? q.get('id') ?? '');
          if (!id) throw new MemoryScopeError('invalid_argument', 'id 必填', 400);
          const record = await legacy.update(id, body);
          return json({ ok: true, memory: record });
        }
        // _override='DELETE'
        const id = String(body.id ?? q.get('id') ?? '');
        if (!id) throw new MemoryScopeError('invalid_argument', 'id 必填', 400);
        const expectedRevision = body.expectedRevision ?? (q.get('expectedRevision') !== null ? Number(q.get('expectedRevision')) : undefined);
        const result = await legacy.remove(id, { expectedRevision, purge: body.purge === true || q.get('permanent') === 'true' });
        // 软删保旧面响应形状：回读墓碑记录（管理读含禁用/删除项）。
        if (!result.purged) {
          const tombstone = await legacy.get(id, { includeInactive: true });
          return json({ ok: true, memory: tombstone });
        }
        return json({ ok: true, id: result.id, purged: true });
      }),
    },
    {
      path: '/api/juscite-memory/legacy/import',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: guard(async () => {
        const report = await legacy.importLegacy();
        return json({ ok: true, ...report });
      }),
    },
    {
      path: '/api/juscite-memory/status',
      methods: ['GET', 'HEAD'],
      fetch: guard(async () => {
        // 真实状态（runtime/info capabilities.memory 与诊断面消费）：计数走
        // records 同源查询，kv 窄扫算墓碑数（管理低频诊断，非热路径）。
        const page = await legacy.list({ limit: 1, includeInactive: false });
        const all = await legacy.list({ limit: 10000, includeInactive: true });
        const tombstoneCount = all.memories.filter((record) => record.state !== 'active').length;
        return json(legacy.status({
          memoryIds: [],
          rootDir: memoryHomeRoot(),
          activeCount: page.total,
          tombstoneCount,
          lastInjectedIds: [],
        }));
      }),
    },
  ];

  return {
    routes,
    invalidateSnapshot,
    legacy,
    memoryHomeRoot,
    /** dispose：先拒新工作，再清队列与去重集（在途任务由 singleflight release → core.shutdown 收口）。 */
    dispose() {
      disposed = true;
      captureQueue.length = 0;
      captureSeen.clear();
    },
  };
}
