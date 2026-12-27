/**
 * P15-W02 记忆库面板后端（A0982/C011/K0126）：插件页 memory-library 的页面向。
 *
 * mountMemoryPanel(ctx, { scopes, records }) 在 P15-W01 基础路由之后追加注册：
 *   GET  /api/juscite-memory/audit           审计视图：同库 audit_events（listKind/list 同款
 *                                            形状——AuditEventRow 只有 ts/actor/kind/target/
 *                                            detail_json，detail 只放动作/ID/版本引用，不放
 *                                            正文）+ kv 历史副本索引（juscite.memory.history.
 *                                            <traceId>.<revision> 前缀分页，不回读正文）。
 *   POST /api/juscite-memory/audit/action    编辑/禁用/恢复/删除/归案动作代理：expectedRevision
 *                                            必带（CAS）；personal 记录代理到 records 路由同一
 *                                            legacy face（同 ID 读版本写入）；其他 home（case/
 *                                            approved-experience/legacy-unassigned）走同语义
 *                                            CAS（core.updateTrace editor 路径 + kv legacy
 *                                            接回，照 legacy-memory.update）。动作成功后向
 *                                            同库 audit_events append 一行（不另建审计库）。
 *   GET  /api/juscite-memory/panel/list      三作用域+待归属列表（home=personal 走 records.list；
 *                                            case/approved-experience/legacy-unassigned 按各自
 *                                            home 列出，projectRecord 投影与 records 同源）。
 *   GET  /api/juscite-memory/panel/binding   当前线程绑定状态读（personal kv binding key）。
 *   POST /api/juscite-memory/panel/binding/unbind  解绑（thread/bind 只写绑定，解绑在此收口）。
 *
 * 不另拷文件仓/审计数据库：审计读与 append 都打 personal home 的同一 memos.db（core 的
 * migrations 建表）；core facade 只暴露 kvGet/kvSet/kvDel（无 audit repo、无 kv listPrefix），
 * 面板按 upstream/MemOS 原 repo 的 SQL 形状直读同库（audit.js 的 COLUMNS/排序、kv.js 的
 * listPrefix 前缀分页同款），value_json 不反序列化回显，杜绝正文出库。
 *
 * @module @juscite/dsh-memory/memory-panel
 */

import { createRequire } from 'node:module';
import { MemoryRevisionConflictError } from './legacy-memory.js';
import { MemoryScopeError, resolveHomeForScope, scopeDirFor, BINDING_KEY_PREFIX } from './scopes.js';

// better-sqlite3 是 upstream MemOS 的原生依赖（core 存储同款；panel 不装第二份）。
const require = createRequire(new URL('../upstream/MemOS/package.json', import.meta.url));
const Database = require('better-sqlite3');

const HISTORY_PREFIX = 'juscite.memory.history.';
const LEGACY_IMPORT_PREFIX = 'juscite.memory.legacy.';
const AUDIT_DEFAULT_LIMIT = 50;
const AUDIT_MAX_LIMIT = 200;

/** 池内 apiRoute catch 同款（host-adapter.js guard 原样；该文件非本包点名文件，不跨包改）。 */
const guard = (handler) => async (request) => {
  try {
    return await handler(request);
  } catch (error) {
    const status = error instanceof MemoryScopeError || typeof error?.status === 'number' ? error.status : 400;
    const code = typeof error?.code === 'string' ? error.code : 'invalid_request';
    return json({ ok: false, code, error: error instanceof Error ? error.message : String(error) }, status);
  }
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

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

/** 动作面 home 解析（客户端只传 kind+caseId，不传 home 路径——MEM-PATH-AND-IMPORT-01）。 */
function homeForScope(kind, caseId) {
  if (kind === 'case' && !(caseId && String(caseId).trim())) {
    throw new MemoryScopeError('invalid_argument', 'home=case 时 caseId 必填', 400);
  }
  return resolveHomeForScope({ dir: scopeDirFor(kind, kind === 'case' ? String(caseId) : undefined) });
}

const isHomeKind = (value) => ['personal', 'case', 'approved-experience', 'legacy-unassigned'].includes(value);

/** 案件绑定前核验（host-adapter verifyCaseExists 同款：现公开读面 + 127.0.0.1 回环）。 */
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

/**
 * 归案动作：legacy-unassigned → case home 迁移（MEM-PATH-AND-IMPORT-01：取源记录+读版本，
 * 成功才改归属映射，失败不删旧正文）。迁移次序：先在目标 home 写副本 → 改 personal kv
 * 归属映射 → 才删源 trace 与源 meta；任一步抛错即中止，源正文保留。
 */
async function assignCase({ scopes, records }, { traceId, expectedRevision, caseId }, requestHeaders) {
  await verifyCaseExists(caseId, requestHeaders);
  const sourceHome = homeForScope('legacy-unassigned', undefined);
  const targetHome = homeForScope('case', caseId);

  // ① 读源（同 ID 读版本：CAS 与编辑同语义）。
  const source = await scopes.acquire({ home: sourceHome });
  let trace;
  let meta;
  try {
    trace = await source.core.getTrace(String(traceId), undefined, { includeInactive: true });
    if (!trace) throw new MemoryScopeError('not_found', `记忆不存在: ${traceId}`, 404);
    meta = source.core.kvGet(records.metaKeyOf(String(traceId)), null);
    const currentRevision = Number(meta?.revision ?? 0);
    if (Number(expectedRevision) !== currentRevision) {
      throw new MemoryRevisionConflictError('记忆已被另一窗口修改，请刷新后按新版本重提', { expectedRevision, currentRevision });
    }
  } finally {
    source.release();
  }

  // ② 目标 home 写副本（legacy-memory.writeTraceForContent 同款正规入口，不第二正文仓）。
  const target = await scopes.acquire({ home: targetHome });
  let newTraceId;
  try {
    const sessionId = await target.core.openSession({ agent: 'juscite', meta: { origin: 'juscite-memory-assign' } });
    try {
      const episodeId = await target.core.openEpisode({ sessionId, userMessage: '' });
      try {
        const result = await target.core.onTurnEnd({
          agent: 'juscite',
          sessionId,
          episodeId,
          agentText: String(trace.agentText ?? trace.userText ?? ''),
          toolCalls: [],
          ts: Date.now(),
        });
        newTraceId = result.traceId;
      } finally {
        await target.core.closeEpisode(episodeId).catch(() => { /* 关闭失败不掩盖主结果 */ });
      }
    } finally {
      await target.core.closeSession(sessionId).catch(() => { /* 同上 */ });
    }
    target.core.kvSet(records.metaKeyOf(String(newTraceId)), {
      revision: 0,
      state: meta?.state === 'disabled' || meta?.state === 'deleted' ? meta.state : 'active',
      legacy: { ...(meta?.legacy ?? {}), project: String(caseId) },
    });
  } finally {
    target.release();
  }

  // ③ 改 personal kv 归属映射（juscite.memory.legacy.<legacyId> 的 traceId/home 指向新处）。
  const personalHome = homeForScope('personal', undefined);
  const personal = await scopes.acquire({ home: personalHome });
  try {
    const rows = listKvRows(personalHome.dbFile, LEGACY_IMPORT_PREFIX, 10_000, 0);
    const entry = rows.map((row) => ({ key: row.key, value: parseJsonSafe(row.valueJson) }))
      .find((row) => row.value && String(row.value.traceId ?? '') === String(traceId));
    if (entry) {
      personal.core.kvSet(entry.key, { ...entry.value, traceId: String(newTraceId), home: 'case', caseId: String(caseId) });
    }
  } finally {
    personal.release();
  }

  // ④ 前三步都成功才删源（失败不删旧正文——上面任一步抛错到不了这里）。
  const cleanup = await scopes.acquire({ home: sourceHome });
  try {
    await cleanup.core.deleteTrace(String(traceId));
    cleanup.core.kvDel(records.metaKeyOf(String(traceId)));
  } finally {
    cleanup.release();
  }
  return { traceId: String(newTraceId), from: 'legacy-unassigned', to: 'case', caseId: String(caseId) };
}

function parseJsonSafe(text) {
  try {
    return JSON.parse(String(text));
  } catch {
    return null;
  }
}

/** 同库 kv 前缀分页（upstream kv.js listPrefix 的 SQL 形状；value 不反序列化）。 */
function listKvRows(dbFile, prefix, limit, offset) {
  const db = openDb(dbFile);
  try {
    return db.prepare('SELECT key, value_json, updated_at FROM kv WHERE key LIKE @prefix || \'%\' ORDER BY key LIMIT @limit OFFSET @offset')
      .all({ prefix, limit, offset });
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
}

function isMissingTable(error) {
  return String(error?.message ?? '').includes('no such table');
}

/** 审计/homework 连接：插件生命周期内复用一个同库连接（WAL；dispose 时关闭）。 */
let auditDb = null;
function openDb(dbFile) {
  if (!auditDb) {
    auditDb = new Database(dbFile);
  }
  return auditDb;
}

function closeDb() {
  if (auditDb) {
    auditDb.close();
    auditDb = null;
  }
}

/** 动作审计行 append（同库 audit_events；列形状照 upstream audit.js COLUMNS）。 */
function appendAudit(row) {
  const home = homeForScope('personal', undefined);
  const db = openDb(home.dbFile);
  db.prepare('INSERT INTO audit_events (ts, actor, kind, target, detail_json) VALUES (@ts, @actor, @kind, @target, @detail)')
    .run({ ts: Date.now(), actor: row.actor, kind: row.kind, target: row.target ?? null, detail: JSON.stringify(row.detail ?? {}) });
}

/**
 * 跨 home CAS 更新（case/approved-experience/legacy-unassigned 的编辑语义源 =
 * legacy-memory.update：读 kv revision → expectedRevision 比较 → core.updateTrace editor
 * 路径 → legacy 字段接回同键 → revision 由 updateTrace 恰 +1；仅旧面字段变化时 kv 层 CAS +1）。
 */
async function crossHomeUpdate({ scopes, records }, kind, caseId, args) {
  const { traceId, expectedRevision, content, tags, disabled, restore } = args;
  if (!Number.isSafeInteger(Number(expectedRevision)) || Number(expectedRevision) < 0) {
    throw new MemoryScopeError('invalid_argument', '编辑记忆须携带 expectedRevision 整数版本号', 400);
  }
  const home = homeForScope(kind, caseId);
  const { core, release } = await scopes.acquire({ home });
  try {
    const key = records.metaKeyOf(String(traceId));
    const meta = core.kvGet(key, null);
    const currentRevision = Number(meta?.revision ?? 0);
    if (currentRevision !== Number(expectedRevision)) {
      throw new MemoryRevisionConflictError('记忆已被另一窗口修改，请刷新后按新版本重提', { expectedRevision, currentRevision });
    }
    const nowIso = new Date().toISOString();
    let tracePatch;
    let editor;
    if (restore === true || disabled === false) {
      editor = { expectedRevision: Number(expectedRevision), action: 'restore' };
    } else if (disabled === true) {
      editor = { expectedRevision: Number(expectedRevision), action: 'state', targetState: 'disabled' };
    }
    const body = content === undefined ? undefined : String(content);
    if (body !== undefined) {
      if (!body.trim()) throw new MemoryScopeError('invalid_argument', '记忆正文不能为空', 400);
      tracePatch = { agentText: body };
      editor = { expectedRevision: Number(expectedRevision), action: 'content', ...(editor?.targetState ? { targetState: editor.targetState } : {}) };
    }
    if (Array.isArray(tags)) {
      tracePatch = { ...(tracePatch ?? {}), tags };
    }
    if (tracePatch || editor) {
      await core.updateTrace(String(traceId), tracePatch ?? {}, editor);
      const written = core.kvGet(key, null);
      const legacyMerged = { ...(written?.legacy ?? meta?.legacy ?? {}) };
      if (body !== undefined) {
        legacyMerged.captureSource = 'confirmed';
        legacyMerged.origin = 'manual';
      }
      if (restore === true || disabled === false) legacyMerged.disabledAt = undefined;
      else if (disabled === true) legacyMerged.disabledAt = nowIso;
      legacyMerged.updatedAt = nowIso;
      core.kvSet(key, { ...(written ?? {}), legacy: legacyMerged });
    } else {
      const legacy = { ...(meta?.legacy ?? {}) };
      legacy.updatedAt = nowIso;
      const baseState = meta?.state === 'disabled' || meta?.state === 'deleted' ? meta.state : 'active';
      core.kvSet(key, { revision: currentRevision + 1, state: baseState, legacy });
    }
    const authoritative = core.kvGet(key, null);
    const trace = await core.getTrace(String(traceId), undefined, { includeInactive: true });
    if (!trace) throw new MemoryScopeError('not_found', `记忆不存在: ${traceId}`, 404);
    return records.projectRecord(trace, authoritative);
  } finally {
    release();
  }
}

/** 跨 home 删除（语义源 = legacy-memory.remove：软删=kv 墓碑；purge=原 deleteTrace+清 meta）。 */
async function crossHomeRemove({ scopes, records }, kind, caseId, args) {
  const { traceId, expectedRevision, purge = false } = args;
  if (expectedRevision !== undefined && (!Number.isSafeInteger(Number(expectedRevision)) || Number(expectedRevision) < 0)) {
    throw new MemoryScopeError('invalid_argument', 'expectedRevision 须为非负整数', 400);
  }
  const home = homeForScope(kind, caseId);
  const { core, release } = await scopes.acquire({ home });
  try {
    const key = records.metaKeyOf(String(traceId));
    const meta = core.kvGet(key, null);
    const currentRevision = Number(meta?.revision ?? 0);
    if (expectedRevision !== undefined && currentRevision !== Number(expectedRevision)) {
      throw new MemoryRevisionConflictError('记忆已被另一窗口修改，请刷新后按新版本重提', { expectedRevision, currentRevision });
    }
    if (purge === true) {
      await core.deleteTrace(String(traceId));
      core.kvDel(key);
      return { id: String(traceId), deleted: true, purged: true };
    }
    const legacy = { ...(meta?.legacy ?? {}) };
    const nowIso = new Date().toISOString();
    core.kvSet(key, { revision: currentRevision + 1, state: 'deleted', legacy: { ...legacy, deletedAt: nowIso, updatedAt: nowIso } });
    return { id: String(traceId), deleted: true, purged: false };
  } finally {
    release();
  }
}

export function mountMemoryPanel(ctx, { scopes, records }) {
  const deps = { scopes, records };

  const routes = [
    {
      path: '/api/juscite-memory/audit',
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered',
      fetch: guard(async (request) => {
        const q = new URL(request.url).searchParams;
        const limit = Math.max(1, Math.min(AUDIT_MAX_LIMIT, Number(q.get('limit') ?? AUDIT_DEFAULT_LIMIT) || AUDIT_DEFAULT_LIMIT));
        const offset = Math.max(0, Number(q.get('offset') ?? 0) || 0);
        const home = homeForScope('personal', undefined);
        const db = openDb(home.dbFile);
        // audit_events 行（list 同款排序分页；detail 只含动作/ID/版本引用——写入点见 action 路由）。
        let actions = [];
        try {
          actions = db.prepare('SELECT id, ts, actor, kind, target, detail_json FROM audit_events ORDER BY ts DESC LIMIT @limit OFFSET @offset')
            .all({ limit, offset })
            .map((row) => ({ id: row.id, ts: row.ts, actor: row.actor, kind: row.kind, target: row.target, detail: parseJsonSafe(row.detail_json) ?? {} }));
        } catch (error) {
          if (!isMissingTable(error)) throw error;
        }
        // kv 历史副本索引（juscite.memory.history.<traceId>.<revision> 前缀分页；只回键与时间，不回正文）。
        const history = listKvRows(home.dbFile, HISTORY_PREFIX, limit, offset).map((row) => {
          const tail = String(row.key).slice(HISTORY_PREFIX.length);
          const split = tail.lastIndexOf('.');
          return {
            key: row.key,
            traceId: split > 0 ? tail.slice(0, split) : tail,
            revision: split > 0 ? Number(tail.slice(split + 1)) : null,
            savedAt: row.updatedAt,
          };
        });
        return json({ ok: true, actions, history });
      }),
    },
    {
      path: '/api/juscite-memory/audit/action',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: guard(async (request) => {
        const body = await readBody(request);
        const action = String(body.action ?? '');
        const traceId = String(body.traceId ?? body.id ?? '');
        if (!traceId) throw new MemoryScopeError('invalid_argument', 'traceId 必填', 400);
        const home = isHomeKind(String(body.home ?? '')) ? String(body.home) : 'personal';
        const caseId = body.caseId === undefined ? undefined : String(body.caseId);
        if (home === 'case' && !(caseId && caseId.trim())) {
          throw new MemoryScopeError('invalid_argument', 'home=case 时 caseId 必填', 400);
        }
        // 编辑/禁用/恢复/删除/归案一律同 ID 读版本写入（expectedRevision 必带）。
        if (!Number.isSafeInteger(Number(body.expectedRevision)) || Number(body.expectedRevision) < 0) {
          throw new MemoryScopeError('invalid_argument', '面板动作必须携带 expectedRevision 非负整数（读版本写入）', 400);
        }
        let result;
        let revisionAfter;
        if (action === 'assign-case') {
          result = await assignCase(deps, { traceId, expectedRevision: body.expectedRevision, caseId }, request.headers);
          revisionAfter = 0;
        } else if (action === 'update' || action === 'disable' || action === 'restore') {
          const patch = { expectedRevision: body.expectedRevision, content: body.content, tags: body.tags, disabled: action === 'disable' ? true : body.disabled, restore: action === 'restore' ? true : body.restore };
          result = home === 'personal'
            ? { memory: await records.update(traceId, patch) }
            : { memory: await crossHomeUpdate(deps, home, caseId, { traceId, ...patch }) };
          revisionAfter = Number(result.memory?.revision ?? 0);
        } else if (action === 'delete' || action === 'purge') {
          const removeArgs = { expectedRevision: body.expectedRevision, purge: action === 'purge' || body.purge === true };
          result = home === 'personal'
            ? await records.remove(traceId, removeArgs)
            : await crossHomeRemove(deps, home, caseId, { traceId, ...removeArgs });
          if (!result.purged) {
            // 软删保旧面响应形状：回读墓碑（与 records DELETE 同款）。
            const tombstone = home === 'personal'
              ? await records.get(traceId, { includeInactive: true })
              : null;
            if (tombstone) result = { memory: tombstone };
          }
        } else {
          throw new MemoryScopeError('invalid_argument', `未知面板动作: ${action}`, 400);
        }
        // 动作成功后一行审计（detail 只放动作/ID/版本引用，不放正文——K0126/K0252）。
        appendAudit({
          actor: 'lawyer',
          kind: `memory.${action}`,
          target: traceId,
          detail: { action, id: traceId, revision: revisionAfter, ...(home !== 'personal' ? { home } : {}), ...(action === 'assign-case' ? { caseId, movedTo: result?.traceId } : {}) },
        });
        return json({ ok: true, ...result });
      }),
    },
    {
      path: '/api/juscite-memory/panel/list',
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered',
      fetch: guard(async (request) => {
        const q = new URL(request.url).searchParams;
        const kind = String(q.get('home') ?? 'personal');
        if (!isHomeKind(kind)) {
          throw new MemoryScopeError('invalid_argument', `未知记忆作用域: ${kind}`, 400);
        }
        const caseId = q.get('caseId');
        if (kind === 'personal') {
          return json({ ok: true, ...(await records.list({ query: q.get('query') ?? '', includeInactive: true, limit: q.get('limit') ? Number(q.get('limit')) : 200 })) });
        }
        const home = homeForScope(kind, caseId);
        const { core, release } = await scopes.acquire({ home });
        try {
          const rows = await core.listTraces({ q: q.get('query') || undefined, limit: 500, includeAllNamespaces: true });
          const memories = rows.map((trace) => records.projectRecord(trace, core.kvGet(records.metaKeyOf(trace.id), null)));
          return json({ ok: true, query: q.get('query') ?? '', total: memories.length, memories, home: kind });
        } finally {
          release();
        }
      }),
    },
    {
      path: '/api/juscite-memory/panel/binding',
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered',
      fetch: guard(async (request) => {
        const threadId = new URL(request.url).searchParams.get('threadId');
        if (!threadId) throw new MemoryScopeError('invalid_argument', 'threadId 必填', 400);
        const home = homeForScope('personal', undefined);
        const { core, release } = await scopes.acquire({ home });
        try {
          const binding = core.kvGet(`${BINDING_KEY_PREFIX}${threadId}`, null);
          return json({ ok: true, threadId, bound: Boolean(binding?.caseId), caseId: binding?.caseId ?? null, bindingRevision: Number(binding?.bindingRevision ?? 0) });
        } finally {
          release();
        }
      }),
    },
    {
      path: '/api/juscite-memory/panel/binding/unbind',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: guard(async (request) => {
        const body = await readBody(request);
        const threadId = String(body.threadId ?? '');
        if (!threadId) throw new MemoryScopeError('invalid_argument', 'threadId 必填', 400);
        const home = homeForScope('personal', undefined);
        const { core, release } = await scopes.acquire({ home });
        try {
          core.kvDel(`${BINDING_KEY_PREFIX}${threadId}`);
        } finally {
          release();
        }
        return json({ ok: true, threadId, bound: false });
      }),
    },
  ];

  for (const route of routes) {
    ctx.effect(() => ctx.connection.fetch.register(route));
  }
  ctx.effect(() => () => closeDb());
  return { routes };
}
