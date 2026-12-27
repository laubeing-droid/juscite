import { randomUUID } from 'node:crypto';
import { graphRow, planTree, publishDerived, withDerivedBuildLock } from './derived.mjs';
import {
  clean,
  executeResearchStep,
  FINAL_STATES,
  inspectResearchTurn,
  listResearchLibrary,
  ownerOf,
  prepareResearchStep,
  rankResearchChunks,
  reportOf,
  resolveResearchScope,
  threadPath,
  visibleTask,
} from './lib/research-ops.mjs';
import { businessRequest } from './materials-owner.mjs';
import { call, caseAccess, fail, identity } from './qa/groups.js';

async function validateAdvanceTicket(env, t, input, hook) {
  const ticket = env.tickets.get(t.id);
  const executeNow = hook.exec ? ticket?.armed : input.confirm === true;
  if (hook.exec && executeNow && ticket.threadId !== hook.exec.threadId) fail('research_thread_denied', 403);
  if (executeNow || input.arm) {
    if (!ticket || ticket.expires < Date.now() || ticket.epoch !== t.epoch || (!hook.exec && ticket.token !== input.token)) {
      fail('research_review_required', 409);
    }
    if (input.arm) {
      if (hook.exec) fail('research_review_required', 403);
      if (!input.threadId || (t.boundThread && t.boundThread !== input.threadId)) fail('research_thread_denied', 403);
      const thread = await businessRequest(threadPath(input.threadId), undefined, hook.headers, hook.signal);
      if (thread.id !== input.threadId || thread.caseId !== t.caseId) fail('research_thread_denied', 403);
      env.current(t);
      ticket.threadId = input.threadId;
      ticket.armed = true;
      return { armedResult: visibleTask(t, hook) };
    }
  }
  if (hook.exec && input.confirm) fail('research_review_required', 403);
  return { ticket, executeNow };
}

async function advanceTask(env, t, input, hook, data) {
  if (FINAL_STATES.has(t.state)) fail('research_terminal', 409);
  const prior = env.active.get(t.id);
  if (prior) return hook.exec ? visibleTask(t, hook) : prior.promise;
  if (t.state === 'running' && await inspectResearchTurn(t, hook)) fail('research_turn_live', 409);
  env.current(t);
  if (t.mode !== 'graph' && t.used >= t.max_steps) { t.state = 'exhausted'; env.save(t); return visibleTask(t, hook); }
  const { armedResult, ticket, executeNow } = await validateAdvanceTicket(env, t, input, hook);
  if (armedResult) return armedResult;
  env.tickets.delete(t.id);
  env.current(t);
  t.epoch++; t.error = null;
  if (hook.exec) { t.boundThread = hook.exec.threadId; t.threadId = hook.exec.threadId; t.turnId = hook.exec.turnId; }
  else { delete t.threadId; delete t.turnId; }
  env.save(t);
  const controller = new AbortController();
  const worker = { ...hook, signal: AbortSignal.any([controller.signal, ...(hook.signal ? [hook.signal] : [])]) };
  const promise = (async () => {
    try {
      if (t.mode === 'graph') {
        const graph = data.chunks.map(graphRow);
        await resolveResearchScope(env, t, worker, 'view', false);
        env.current(t);
        t.version = publishDerived(env.db, t.owner, t.caseId, t.pin[0], 'graph', graph);
        t.state = 'completed'; env.save(t);
        return visibleTask(t, hook);
      }
      return await (executeNow ? executeResearchStep(env, t, worker, ticket) : prepareResearchStep(env, t, worker, data));
    } catch (error) {
      const row = env.read(t.owner, t.caseId, t.id);
      if (row.epoch === t.epoch && !FINAL_STATES.has(row.state)) {
        row.state = env.isClosed() ? 'interrupted' : worker.signal.aborted ? 'cancelled' : row.used >= row.max_steps ? 'exhausted' : 'failed';
        row.error = typeof error.code === 'string' ? error.code : error.name === 'TimeoutError' ? 'timeout' : error.message === 'model_unavailable' ? 'model_unavailable' : 'research_failed';
        env.save(row);
      }
      if (env.isClosed() || worker.signal.aborted) return visibleTask(env.read(t.owner, t.caseId, t.id), hook);
      throw error;
    } finally {
      env.active.delete(t.id);
      if (t.mode !== 'research' && (FINAL_STATES.has(t.state) || (!env.tickets.has(t.id) && t.state !== 'pending'))) {
        for (const [k, id] of env.building) if (id === t.id) env.building.delete(k);
      }
    }
  })();
  env.active.set(t.id, { controller, promise });
  return promise;
}

async function startTask(env, t, input, hook, data) {
  const mode = input.mode || 'research';
  if (!['research', 'overview', 'graph'].includes(mode) || (mode !== 'research' && t.sources.length !== 1)) fail('research_mode_invalid');
  const modeKey = JSON.stringify([t.owner, t.caseId, data.documents[0], mode]);
  if (mode !== 'research' && env.building.has(modeKey)) {
    const task = env.read(t.owner, t.caseId, env.building.get(modeKey));
    if (!FINAL_STATES.has(task.state) && task.state !== 'failed') {
      const ticket = env.tickets.get(task.id);
      if (ticket && ticket.expires > Date.now()) return { ...visibleTask(task, hook), preview: { token: ticket.token, messages: ticket.messages } };
      return advanceTask(env, task, {}, hook, data);
    }
  }
  const question = clean(input.question || '', 1000);
  if (!question && mode === 'research') fail('research_question_required');
  const estimate = mode === 'overview' ? planTree(data.chunks) : undefined;
  const max_steps = mode === 'research' ? input.max_steps ?? 3 : mode === 'graph' ? 0 : estimate.groups * 2;
  if (!Number.isInteger(max_steps) || (mode === 'research' && (max_steps < 1 || max_steps > 20))) fail('research_budget_invalid');
  Object.assign(t, {
    id: randomUUID(), state: 'pending', mode, question, stance: clean(input.stance || '未指定'), asOf: clean(input.asOf || '未核'),
    plan: '', notes: '', query: question, model: clean(input.model || env.model || '', 160), epoch: 0, estimate, max_steps, used: 0,
    pin: data.documents, unresolved: [], findings: [], partial: [], log: [],
  });
  env.save(t);
  if (mode !== 'research') env.building.set(modeKey, t.id);
  return advanceTask(env, t, {}, hook, data);
}

async function runSelectionAction(env, { action, input, hook, owner, caseId, op }) {
  if (!Array.isArray(input.sources) || !input.sources.length || input.sources.length > 32
      || new Set(input.sources.map((s) => s?.documentId)).size !== input.sources.length) fail('research_selection_required');
  const refs = input.sources.map((row) => {
    if (!row?.documentId || !row.revision) fail('research_revision_required');
    return { documentId: clean(row.documentId, 240), revision: row.wiki_id ? Number(row.revision) : row.revision, ...(row.wiki_id ? { wiki_id: clean(row.wiki_id, 160) } : {}) };
  });
  const task = { owner, caseId, sources: refs };
  const data = await resolveResearchScope(env, task, hook);
  if (!data.chunks.length) fail('research_original_unreadable', 409);
  if (op === 'chunk' && action === 'status') {
    const chunk = data.chunks.find((c) => c.id === input.chunkId);
    if (!chunk) fail('research_chunk_missing', 404);
    return { chunk };
  }
  if (action === 'start') {
    if (hook.exec && input.mode && input.mode !== 'research') fail('research_interactive_only', 403);
    if (['overview', 'graph'].includes(input.mode)) {
      return withDerivedBuildLock(caseId, refs[0].documentId, [owner, input.mode, refs[0].revision, data.documents[0].indexVersion], () => startTask(env, task, input, hook, data));
    }
    return startTask(env, task, input, hook, data);
  }
  const result = await rankResearchChunks(env, { ...task, query: clean(input.query || '整体概览', 1000) }, data, hook);
  const entities = new Map();
  const relations = [];
  for (const row of result.graph) {
    for (const e of row.entities) if (!entities.has(e.id) && entities.size < 60) entities.set(e.id, { id: 'e' + entities.size, label: e.name });
    for (const e of row.edges) {
      if (relations.length >= 200 || !entities.has(e.from) || !entities.has(e.to)) continue;
      relations.push({ source: entities.get(e.from).id, target: entities.get(e.to).id, label: e.caution ? '否认或引述 · 待核' : '共现候选' });
    }
  }
  let svg;
  if (entities.size) {
    try { svg = (await call('viz/render', { type: 'relation_graph', previewOnly: true, args: { title: '原段共现候选 · 未核', entities: [...entities.values()], relations } }, hook)).svg; }
    catch { hook.signal?.throwIfAborted(); result.errors.push({ code: 'graph_preview_unavailable' }); }
  }
  await resolveResearchScope(env, { ...task, pin: data.documents }, hook, 'view', false);
  return { ...result, hits: result.hits.slice(0, 50), svg, estimate: planTree(data.chunks) };
}

async function runExistingTaskAction(env, { action, input, hook, owner, caseId, id, op }) {
  const t = env.read(owner, caseId, id);
  if (hook.exec && t.boundThread && hook.exec.threadId !== t.boundThread) fail('research_thread_denied', 403);
  if (action === 'cancel') {
    if (FINAL_STATES.has(t.state)) return visibleTask(t, { exec: true });
    const running = t.state === 'running';
    t.state = 'cancelled'; t.epoch++; env.save(t); env.tickets.delete(id);
    for (const [k, v] of env.building) if (v === id) env.building.delete(k);
    const live = env.active.get(id);
    live?.controller.abort();
    if (running && t.threadId && await inspectResearchTurn(t, hook)) {
      const res = await businessRequest(threadPath(t.threadId) + '/turns/' + encodeURIComponent(t.turnId) + '/interrupt', { reason: 'user-stop' }, hook.headers, hook.signal);
      if (!res.ok) fail('research_interrupt_failed', 503);
    }
    await live?.promise;
    return visibleTask(t, { exec: true });
  }
  const data = await resolveResearchScope(env, t, hook, action === 'report' ? 'export' : 'view');
  if (action === 'resume') {
    if (hook.exec && input.arm) fail('research_review_required', 403);
    return advanceTask(env, t, input, hook, data);
  }
  if (action === 'status') {
    if (!hook.exec && op === 'chunk') {
      const chunk = data.chunks.find((c) => c.id === input.chunkId);
      if (!chunk) fail('research_chunk_missing', 404);
      return { chunk };
    }
    if (t.state === 'running' && !env.active.has(id) && !await inspectResearchTurn(t, hook)) {
      env.current(t); t.state = 'interrupted'; env.save(t);
    }
    return hook.exec ? visibleTask(t, hook) : { ...visibleTask(t, hook), report: t.mode === 'research' ? reportOf(t, data.chunks) : undefined };
  }
  if (action === 'report') {
    if (hook.exec || t.mode !== 'research' || t.state !== 'completed' || !t.findings.length) fail('research_unfinished', 409);
    const ticket = randomUUID();
    env.reports.set(ticket, { owner, caseId, id });
    try {
      const file = await env.docs({ action: 'research', caseId, wiki_id: '@research', ticket }, hook);
      await resolveResearchScope(env, t, hook, 'export', false);
      t.reportRef = { documentId: file.documentId, revision: file.revision };
      env.save(t);
      return file;
    } finally { env.reports.delete(ticket); }
  }
  fail('research_action_invalid');
}

export function createResearchService({ ctx, ks, materials, sources, model }) {
  const db = materials.scanDatabase();
  const active = new Map();
  const tickets = new Map();
  const reports = new Map();
  const building = new Map();
  let closed = false;
  const read = (owner, caseId, id) => {
    const row = db.prepare('SELECT body FROM research_task WHERE owner=? AND case_id=? AND id=?').get(owner, caseId, id);
    if (!row) fail('research_missing', 404);
    try { return JSON.parse(row.body); } catch { fail('research_record_invalid', 409); }
  };
  const save = (t) => {
    t.updated = Date.now();
    db.prepare('INSERT OR REPLACE INTO research_task VALUES(?,?,?,?,?)').run(t.id, t.owner, t.caseId, t.updated, JSON.stringify(t));
  };
  const current = (t) => {
    const now = read(t.owner, t.caseId, t.id);
    if (now.epoch !== t.epoch || now.state === 'cancelled') fail('research_stale', 409);
  };
  const env = {
    ctx, ks, materials, sources, model, db, active, tickets, reports, building,
    isClosed: () => closed, read, save, current,
    docs: (input, hook) => call('docs/source-versions', input, hook),
  };
  return {
    async run(action, input, hook) {
      if (closed) fail('research_unavailable', 503);
      const { caseId, id, op } = input;
      const actor = await identity(hook);
      const owner = ownerOf(actor);
      await caseAccess(caseId, action === 'report' ? 'export' : 'view', hook);
      if (hook.exec && (!hook.exec.threadId || !hook.exec.turnId || !await inspectResearchTurn({ caseId, threadId: hook.exec.threadId, turnId: hook.exec.turnId }, hook))) {
        fail('research_thread_denied', 403);
      }
      if (action === 'report' && op === 'redeem') {
        const ticket = reports.get(input.ticket);
        if (!ticket || ticket.owner !== owner || ticket.caseId !== caseId) fail('research_export_denied', 403);
        reports.delete(input.ticket);
        const t = read(owner, caseId, ticket.id);
        return { id: t.id, ...reportOf(t, (await resolveResearchScope(env, t, hook, 'export')).chunks) };
      }
      if (action === 'status' && !hook.exec) {
        if (op === 'library') return listResearchLibrary(env, caseId, hook);
        if (op === 'recent') return { items: db.prepare('SELECT id,updated FROM research_task WHERE owner=? AND case_id=? ORDER BY updated DESC LIMIT 50').all(owner, caseId) };
      }
      if (action === 'start' || (action === 'status' && !id && ['lookup', 'chunk'].includes(op) && !hook.exec)) {
        return runSelectionAction(env, { action, input, hook, owner, caseId, op });
      }
      return runExistingTaskAction(env, { action, input, hook, owner, caseId, id, op });
    },
    async close() {
      closed = true; tickets.clear(); reports.clear();
      const jobs = [...active.values()];
      for (const item of jobs) item.controller.abort();
      await Promise.allSettled(jobs.map((j) => j.promise));
    },
  };
}
