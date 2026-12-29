/**
 * P15-W02 记忆库面板后端（A0982/C011/K0126）：插件页 memory-library 的页面向。
 * 提供 audit / audit/action / panel/list / panel/binding / panel/binding/unbind 五条路由。
 *
 * @module @juscite/dsh-memory/memory-panel
 */

import { createRequire } from 'node:module';
import { memosRoot } from './memos-root.js';
import { guardRoute, json, readBody, verifyCaseExists } from '../lib/http.mjs';
import { isHomeKind, parseJsonSafe } from '../lib/shared.js';
import {
  casRemoveRecord,
  casUpdateRecord,
  MemoryRevisionConflictError,
  writeTraceForContent,
} from './legacy-memory.js';
import { BINDING_KEY_PREFIX, MemoryScopeError, resolveHomeForScope, scopeDirFor } from './scopes.js';

import { DatabaseSync } from 'node:sqlite';

const HISTORY_PREFIX = 'juscite.memory.history.';
const LEGACY_IMPORT_PREFIX = 'juscite.memory.legacy.';
const AUDIT_DEFAULT_LIMIT = 50;
const AUDIT_MAX_LIMIT = 200;
const guard = (handler) => guardRoute(handler);
const isMissingTable = (error) => String(error?.message ?? '').includes('no such table');

let auditDb = null;
function openDb(dbFile) {
  if (auditDb) return auditDb;
  try {
    const BetterSqlite3 = createRequire(new URL('package.json', memosRoot))('better-sqlite3');
    auditDb = new BetterSqlite3(dbFile);
  } catch {
    auditDb = new DatabaseSync(dbFile);
  }
  return auditDb;
}
const closeDb = () => { if (auditDb) { auditDb.close(); auditDb = null; } };

function homeForScope(kind, caseId) {
  if (kind === 'case' && !(caseId && String(caseId).trim())) {
    throw new MemoryScopeError('invalid_argument', 'home=case 时 caseId 必填', 400);
  }
  return resolveHomeForScope({ dir: scopeDirFor(kind, kind === 'case' ? String(caseId) : undefined) });
}

async function withHome(scopes, kind, caseId, task) {
  const home = homeForScope(kind, caseId);
  const { core, release } = await scopes.acquire({ home });
  try { return await task(core, home); } finally { release(); }
}

function listKvRows(dbFile, prefix, limit, offset) {
  try {
    return openDb(dbFile)
      .prepare("SELECT key, value_json, updated_at FROM kv WHERE key LIKE ? || '%' ORDER BY key LIMIT ? OFFSET ?")
      .all(prefix, limit, offset);
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
}

function appendAudit(row) {
  const db = openDb(homeForScope('personal', undefined).dbFile);
  db.prepare('INSERT INTO audit_events (ts, actor, kind, target, detail_json) VALUES (?, ?, ?, ?, ?)')
    .run(Date.now(), row.actor, row.kind, row.target ?? null, JSON.stringify(row.detail ?? {}));
}

async function assignCase({ scopes, records }, { traceId, expectedRevision, caseId }, requestHeaders) {
  await verifyCaseExists(caseId, requestHeaders);
  const { trace, meta } = await withHome(scopes, 'legacy-unassigned', undefined, async (core) => {
    const t = await core.getTrace(String(traceId), undefined, { includeInactive: true });
    if (!t) throw new MemoryScopeError('not_found', `记忆不存在: ${traceId}`, 404);
    const m = core.kvGet(records.metaKeyOf(String(traceId)), null);
    const currentRevision = Number(m?.revision ?? 0);
    if (Number(expectedRevision) !== currentRevision) {
      throw new MemoryRevisionConflictError('记忆已被另一窗口修改，请刷新后按新版本重提', { expectedRevision, currentRevision });
    }
    return { trace: t, meta: m };
  });
  const newTraceId = await withHome(scopes, 'case', caseId, async (core) => {
    const id = await writeTraceForContent(core, String(trace.agentText ?? trace.userText ?? ''), 'juscite-memory-assign');
    const state = meta?.state === 'disabled' || meta?.state === 'deleted' ? meta.state : 'active';
    core.kvSet(records.metaKeyOf(String(id)), { revision: 0, state, legacy: { ...(meta?.legacy ?? {}), project: String(caseId) } });
    return id;
  });
  await withHome(scopes, 'personal', undefined, (core, home) => {
    const entry = listKvRows(home.dbFile, LEGACY_IMPORT_PREFIX, 10_000, 0)
      .map((row) => ({ key: row.key, value: parseJsonSafe(row.value_json ?? row.valueJson) }))
      .find((row) => row.value && String(row.value.traceId ?? '') === String(traceId));
    if (entry) core.kvSet(entry.key, { ...entry.value, traceId: String(newTraceId), home: 'case', caseId: String(caseId) });
  });
  await withHome(scopes, 'legacy-unassigned', undefined, async (core) => {
    await core.deleteTrace(String(traceId));
    core.kvDel(records.metaKeyOf(String(traceId)));
  });
  return { traceId: String(newTraceId), from: 'legacy-unassigned', to: 'case', caseId: String(caseId) };
}

function handleAuditGet(request) {
  const q = new URL(request.url).searchParams;
  const limit = Math.max(1, Math.min(AUDIT_MAX_LIMIT, Number(q.get('limit') ?? AUDIT_DEFAULT_LIMIT) || AUDIT_DEFAULT_LIMIT));
  const offset = Math.max(0, Number(q.get('offset') ?? 0) || 0);
  const home = homeForScope('personal', undefined);
  let actions = [];
  try {
    actions = openDb(home.dbFile)
      .prepare('SELECT id, ts, actor, kind, target, detail_json FROM audit_events ORDER BY ts DESC LIMIT ? OFFSET ?')
      .all(limit, offset)
      .map((row) => ({ id: row.id, ts: row.ts, actor: row.actor, kind: row.kind, target: row.target, detail: parseJsonSafe(row.detail_json) ?? {} }));
  } catch (error) {
    if (!isMissingTable(error)) throw error;
  }
  const history = listKvRows(home.dbFile, HISTORY_PREFIX, limit, offset).map((row) => {
    const tail = String(row.key).slice(HISTORY_PREFIX.length);
    const split = tail.lastIndexOf('.');
    return {
      key: row.key,
      traceId: split > 0 ? tail.slice(0, split) : tail,
      revision: split > 0 ? Number(tail.slice(split + 1)) : null,
      savedAt: row.updatedAt ?? row.updated_at,
    };
  });
  return json({ ok: true, actions, history });
}

async function executePanelAction(deps, { action, traceId, home, caseId, body, headers }) {
  if (action === 'assign-case') {
    const result = await assignCase(deps, { traceId, expectedRevision: body.expectedRevision, caseId }, headers);
    return { result, revisionAfter: 0 };
  }
  if (action === 'update' || action === 'disable' || action === 'restore') {
    const patch = {
      expectedRevision: body.expectedRevision, content: body.content, tags: body.tags,
      disabled: action === 'disable' ? true : body.disabled, restore: action === 'restore' ? true : body.restore,
    };
    const memory = home === 'personal'
      ? await deps.records.update(traceId, patch)
      : await withHome(deps.scopes, home, caseId, (core) => casUpdateRecord(core, traceId, patch, { checkSecrets: false, markManualOnContent: true, requireTrace: true }));
    return { result: { memory }, revisionAfter: Number(memory?.revision ?? 0) };
  }
  if (action === 'delete' || action === 'purge') {
    const removeArgs = { expectedRevision: body.expectedRevision, purge: action === 'purge' || body.purge === true };
    let result = home === 'personal'
      ? await deps.records.remove(traceId, removeArgs)
      : await withHome(deps.scopes, home, caseId, (core) => casRemoveRecord(core, traceId, removeArgs));
    if (!result.purged && home === 'personal') {
      const tombstone = await deps.records.get(traceId, { includeInactive: true });
      if (tombstone) result = { memory: tombstone };
    }
    return { result, revisionAfter: undefined };
  }
  throw new MemoryScopeError('invalid_argument', `未知面板动作: ${action}`, 400);
}

async function handleAuditAction(deps, request) {
  const body = await readBody(request);
  const action = String(body.action ?? '');
  const traceId = String(body.traceId ?? body.id ?? '');
  if (!traceId) throw new MemoryScopeError('invalid_argument', 'traceId 必填', 400);
  const home = isHomeKind(String(body.home ?? '')) ? String(body.home) : 'personal';
  const caseId = body.caseId === undefined ? undefined : String(body.caseId);
  if (home === 'case' && !(caseId && caseId.trim())) {
    throw new MemoryScopeError('invalid_argument', 'home=case 时 caseId 必填', 400);
  }
  if (!Number.isSafeInteger(Number(body.expectedRevision)) || Number(body.expectedRevision) < 0) {
    throw new MemoryScopeError('invalid_argument', '面板动作必须携带 expectedRevision 非负整数（读版本写入）', 400);
  }
  const { result, revisionAfter } = await executePanelAction(deps, { action, traceId, home, caseId, body, headers: request.headers });
  appendAudit({
    actor: 'lawyer', kind: `memory.${action}`, target: traceId,
    detail: { action, id: traceId, revision: revisionAfter, ...(home !== 'personal' ? { home } : {}), ...(action === 'assign-case' ? { caseId, movedTo: result?.traceId } : {}) },
  });
  return json({ ok: true, ...result });
}

async function handlePanelList(deps, request) {
  const q = new URL(request.url).searchParams;
  const kind = String(q.get('home') ?? 'personal');
  if (!isHomeKind(kind)) throw new MemoryScopeError('invalid_argument', `未知记忆作用域: ${kind}`, 400);
  if (kind === 'personal') {
    return json({ ok: true, ...(await deps.records.list({ query: q.get('query') ?? '', includeInactive: true, limit: q.get('limit') ? Number(q.get('limit')) : 200 })) });
  }
  return withHome(deps.scopes, kind, q.get('caseId'), async (core) => {
    const rows = await core.listTraces({ q: q.get('query') || undefined, limit: 500, includeAllNamespaces: true });
    const memories = rows.map((t) => deps.records.projectRecord(t, core.kvGet(deps.records.metaKeyOf(t.id), null)));
    return json({ ok: true, query: q.get('query') ?? '', total: memories.length, memories, home: kind });
  });
}

export function mountMemoryPanel(ctx, { scopes, records }) {
  const deps = { scopes, records };
  const routes = [
    { path: '/api/juscite-memory/audit', methods: ['GET', 'HEAD'], requestBody: 'buffered', fetch: guard(handleAuditGet) },
    { path: '/api/juscite-memory/audit/action', methods: ['POST'], requestBody: 'buffered', fetch: guard((req) => handleAuditAction(deps, req)) },
    { path: '/api/juscite-memory/panel/list', methods: ['GET', 'HEAD'], requestBody: 'buffered', fetch: guard((req) => handlePanelList(deps, req)) },
    {
      path: '/api/juscite-memory/panel/binding', methods: ['GET', 'HEAD'], requestBody: 'buffered',
      fetch: guard(async (request) => {
        const threadId = new URL(request.url).searchParams.get('threadId');
        if (!threadId) throw new MemoryScopeError('invalid_argument', 'threadId 必填', 400);
        return withHome(scopes, 'personal', undefined, (core) => {
          const binding = core.kvGet(`${BINDING_KEY_PREFIX}${threadId}`, null);
          return json({ ok: true, threadId, bound: Boolean(binding?.caseId), caseId: binding?.caseId ?? null, bindingRevision: Number(binding?.bindingRevision ?? 0) });
        });
      }),
    },
    {
      path: '/api/juscite-memory/panel/binding/unbind', methods: ['POST'], requestBody: 'buffered',
      fetch: guard(async (request) => {
        const threadId = String((await readBody(request)).threadId ?? '');
        if (!threadId) throw new MemoryScopeError('invalid_argument', 'threadId 必填', 400);
        await withHome(scopes, 'personal', undefined, (core) => { core.kvDel(`${BINDING_KEY_PREFIX}${threadId}`); });
        return json({ ok: true, threadId, bound: false });
      }),
    },
  ];
  for (const route of routes) ctx.effect(() => ctx.connection.fetch.register(route));
  ctx.effect(() => () => closeDb());
  return { routes };
}
