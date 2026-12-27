import { randomUUID } from 'node:crypto';
import { ASK, IMA_RESEARCH_TIMEOUT_SECONDS, LIST, listImaSources, localResults, resolveImaCatalogSelection } from './ima-source.mjs';
import { businessRequest } from './materials-owner.mjs';
import { call, fail } from './qa/groups.js';
import { retrieve } from './retrieval-state.mjs';

const ceiling = IMA_RESEARCH_TIMEOUT_SECONDS * 1000;
const fresh = (entry) => entry && entry.expires > Date.now();

function questionText(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 3000
      || /(?:^|[\s:：])\/(?!\/)|\.\.[\\/]|\\\\/.test(text)
      || /[\x00-\x1f]|(?:[a-z]:[\\/]|\\\\|\/(?:home|users|tmp|mnt)\/|file:|data:|!\[)/i.test(text)) {
    fail('ima_plain_question_required');
  }
  return text.trim();
}

function gap(e) {
  if (e.name === 'TimeoutError' || /timeout/i.test(e.message)) return 'timeout';
  if ([401, 403].includes(e.status) || /\b(401|403)\b/.test(e.message)) return 'authorization_failed';
  return 'cloud_unavailable';
}

async function callImaOutbound(env, binding, toolId, args, hook, until) {
  const left = until - Date.now();
  if (left < 1) throw new DOMException('timeout', 'TimeoutError');
  const signal = AbortSignal.any([hook.signal, AbortSignal.timeout(left)]);
  const ticket = randomUUID();
  env.tickets.set(ticket, { toolId, args, binding, hook: { headers: hook.headers, signal }, until });
  try {
    env.ctx.connection.assertOutbound('ima-knowledge-base');
    const res = await businessRequest('/v1/runtime/mcp/call', {
      threadId: binding.threadId, turnId: binding.turnId, callId: randomUUID(), toolId, arguments: args, imaTicket: ticket,
    }, hook.headers, signal);
    if (env.tickets.has(ticket) || res.toolId !== toolId || res.isError || res.result?.isError) fail('ima_call_failed', 502);
    if (res.result.structuredContent) return res.result.structuredContent;
    if (res.result.content?.length !== 1 || res.result.content[0].type !== 'text') fail('ima_bad_result', 502);
    return JSON.parse(res.result.content[0].text);
  } finally { env.tickets.delete(ticket); }
}

async function recheckBinding(env, binding, hook) {
  hook.signal.throwIfAborted();
  if (env.isClosed() || (await listImaSources(binding.threadId, hook))?.key !== binding.key) fail('ima_scope_changed', 403);
  hook.signal.throwIfAborted();
}

async function fetchImaSources(env, input, hook) {
  const binding = await listImaSources(input.threadId, hook);
  if (!binding) return { sources: [], reason: 'contract_not_verified' };
  if (input.selected !== true) return { available: true, sources: [] };
  if (input.confirm !== true) fail('ima_consent_required', 403);
  const cached = env.cache.get(binding.key);
  if (fresh(cached)) return { available: true, sources: cached.items };
  try {
    const res = await callImaOutbound(env, binding, LIST, {}, hook, Date.now() + ceiling);
    await recheckBinding(env, binding, hook);
    const rows = res.libraries;
    if (!Array.isArray(rows) || rows.length > 1000) fail('ima_catalog_invalid', 502);
    const items = rows.map(({ id, name, description = '' }) => {
      if (![id, name, description].every((s) => typeof s === 'string' && s.length <= 1000) || !id || !name) fail('ima_catalog_invalid', 502);
      return { id, name, description };
    });
    if (new Set(items.map((item) => item.id)).size !== items.length) fail('ima_catalog_invalid', 502);
    for (const [key, entry] of env.cache) if (!fresh(entry) || entry.generation !== binding.generation) env.cache.delete(key);
    env.cache.set(binding.key, { items, generation: binding.generation, expires: Date.now() + 60000 });
    return { available: true, sources: items };
  } catch (error) {
    hook.signal.throwIfAborted();
    env.cache.delete(binding.key);
    return { sources: [], reason: gap(error) };
  }
}

async function runImaWork(env, job, binding, hook, preview) {
  const { question, selected } = preview;
  let error = 'no_catalog_match';
  if (selected.length) {
    try {
      const res = await callImaOutbound(env, binding, ASK, { question, libraryIds: selected }, hook, job.deadlineAt);
      await recheckBinding(env, binding, hook);
      if (job.state !== 'running') return;
      if (typeof res.answer !== 'string' || !res.answer.trim()) fail('ima_empty', 502);
      const references = (Array.isArray(res.references) ? res.references : [])
        .filter((r) => selected.includes(r?.libraryId) && typeof r.title === 'string' && r.title.trim())
        .map(({ title, libraryId, location }) => ({ title, libraryId, location: typeof location === 'string' ? location : '' }));
      Object.assign(job, { state: 'completed', answer: res.answer, references, verification: references.length ? '来源待核' : '缺出处，未核验' });
      return;
    } catch (e) {
      if (job.state !== 'running') return;
      error = gap(e);
      if (error === 'authorization_failed') env.cache.delete(binding.key);
    }
  }
  const fallback = await localResults(env.ks, question, hook, retrieve);
  await recheckBinding(env, binding, hook);
  if (job.state === 'running') Object.assign(job, { state: 'fallback', error, local: fallback });
}

async function handleImaResearch(env, input, hook) {
  if (env.isClosed()) fail('ima_closed', 503);
  if (input.op === 'redeem') {
    const grant = env.tickets.get(input.ticket);
    env.tickets.delete(input.ticket);
    if (!grant || input.threadId !== grant.binding.threadId || input.toolId !== grant.toolId
        || JSON.stringify(input.args) !== JSON.stringify(grant.args) || grant.until <= Date.now()) fail('ima_ticket_invalid', 403);
    await recheckBinding(env, grant.binding, grant.hook);
    env.ctx.connection.assertOutbound('ima-knowledge-base');
    return { generation: grant.binding.generation, deadlineAt: grant.until };
  }
  const binding = await listImaSources(input.threadId, hook);
  if (!binding) fail('ima_not_authorized', 403);
  const { op, requestId } = input;
  if (typeof requestId !== 'string' || !/^[\w-]{1,100}$/.test(requestId)) fail('ima_request_id_required');
  const key = JSON.stringify([binding.key, requestId]);
  const existing = env.jobs.get(key);
  if (existing) {
    if (op === 'cancel' && existing.job.state === 'running') {
      Object.assign(existing.job, { state: 'cancelled', cancelledLocal: true, remoteConfirmed: false });
      existing.controller.abort();
    }
    return existing.job;
  }
  if (op === 'status' || op === 'cancel') fail('ima_job_missing', 404);
  if (input.selected !== true) fail('ima_consent_required', 403);
  if (op === 'preview') {
    if (Object.keys(input).some((k) => !['op', 'requestId', 'threadId', 'question', 'libraryIds', 'selected'].includes(k))) fail('ima_plain_question_required');
    const catalog = env.cache.get(binding.key);
    const ids = input.libraryIds;
    if (!fresh(catalog)) fail('ima_refresh_required', 409);
    if (!Array.isArray(ids) || !ids.length || ids.some((id) => !catalog.items.some((r) => r.id === id))) fail('ima_no_access', 403);
    const result = await call('workspace/privacy/preflight', { texts: [questionText(input.question)] }, hook);
    if (!result.ok || result.texts?.length !== 1) fail('ima_privacy_unavailable', 503);
    const question = questionText(result.texts[0]);
    const selected = resolveImaCatalogSelection(question, catalog.items.filter((row) => ids.includes(row.id)));
    const token = randomUUID();
    for (const [k, value] of env.previews) if (!fresh(value)) env.previews.delete(k);
    env.previews.set(key, { token, question, selected, expires: catalog.expires, catalog });
    return { state: 'review', question, selected, token, ready: result.ready === true };
  }
  const preview = env.previews.get(key);
  if (op !== 'start' || !fresh(preview) || input.confirm !== true || input.token !== preview.token || env.cache.get(binding.key) !== preview.catalog) fail('ima_review_required', 403);
  env.previews.delete(key);
  if (!env.db.prepare('INSERT OR IGNORE INTO ima_attempt VALUES(?,?)').run(binding.owner, requestId).changes) fail('ima_already_attempted', 409);
  const job = { requestId, state: 'running', deadlineAt: Math.min(Number.isSafeInteger(input.deadlineAt) ? input.deadlineAt : Infinity, Date.now() + ceiling), selected: preview.selected };
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, hook.signal]);
  const entry = { job, controller, expires: Date.now() + 900000 };
  for (const [k, value] of env.jobs) if (!fresh(value) && value.job.state !== 'running') env.jobs.delete(k);
  env.jobs.set(key, entry);
  entry.running = runImaWork(env, job, binding, { signal, headers: hook.headers }, preview).catch((e) => {
    if (job.state === 'running') Object.assign(job, signal.aborted ? { state: 'cancelled', cancelledLocal: true, remoteConfirmed: false } : { state: 'failed', error: gap(e) });
  });
  return job;
}

export function createImaResearch({ ctx, ks, materials }) {
  const db = materials.scanDatabase();
  db.exec('CREATE TABLE IF NOT EXISTS ima_attempt(owner TEXT,request_id TEXT,PRIMARY KEY(owner,request_id))');
  let closed = false;
  const env = { ctx, ks, db, jobs: new Map(), tickets: new Map(), previews: new Map(), cache: new Map(), isClosed: () => closed };
  return {
    research: (input, hook) => handleImaResearch(env, input, hook),
    sources: (input, hook) => fetchImaSources(env, input, hook),
    async close() {
      closed = true;
      const pending = [...env.jobs.values()];
      for (const entry of pending) entry.controller.abort();
      env.cache.clear(); env.previews.clear(); env.tickets.clear(); env.jobs.clear();
      await Promise.allSettled(pending.map((entry) => entry.running));
    },
  };
}
