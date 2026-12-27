import { randomUUID } from 'node:crypto';
import { call, caseAccess, catalog, fail, identity, ids, library } from './groups.js';
import { live, page, publish } from './publish.js';
import { assemble, bind, messages, outgoing, retrieve } from './sources.js';

function cacheEntry(map, value) {
  const key = randomUUID();
  for (const [id, v] of map) if (v.until < Date.now()) map.delete(id);
  if (map.size >= 100) fail('qa_busy', 429);
  map.set(key, { ...value, until: Date.now() + 300000 });
  return key;
}

async function checkLibraries(ks, sources, actor, hook, action) {
  const libs = sources.filter((s) => s.kind === 'wiki');
  if (!libs.length) return;
  const allowed = await catalog(ks, actor, hook, action);
  if (libs.some((s) => !allowed.some((l) => l.wiki_id === s.wiki_id && (!action || l.version === s.version)))) {
    fail('wiki_unavailable', 403);
  }
}

async function handleScan(env, { caseId, scope, input, hook }) {
  const old = input.cursor === undefined ? null : env.cursors.get(input.cursor);
  if (input.cursor !== undefined && (!old || old.until < Date.now() || old.scope !== scope)) fail('scope_cursor_invalid', 409);
  const documentIds = old ? old.documentIds : (input.documentIds === undefined ? undefined : ids(input.documentIds));
  const start = old?.offset ?? 0;
  const { documents, items, total, offset, char } = await env.materials.publishedScope({ caseId, documentIds, pin: old?.pin, offset: start, char: old?.char }, hook);
  await live(documents.map((d) => ({ ...d, documentId: d.id, sourceRevision: d.revision })), caseId, hook);
  const pending = documents.filter((d) => d.status !== 'indexed' || !d.revision || !d.indexVersion);
  const cursor = offset < total ? cacheEntry(env.cursors, { scope, documentIds, pin: documents, offset, char }) : null;
  return {
    cursor, items, documents,
    coverage: { start, consumed: offset, partialChars: char, total, remaining: total - offset, complete: total > 0 && !cursor && !pending.length && documents.reduce((n, d) => n + d.chunks, 0) === total, pending: pending.map((d) => d.id) },
  };
}

async function pinMaterialSources(caseId, sources, hook) {
  const pins = new Map();
  for (const s of sources.filter((x) => x.kind === 'material')) {
    const key = JSON.stringify([s.sourceDocId, s.sourceRevision]);
    if (!pins.has(key)) {
      try { pins.set(key, (await page(caseId, s, 'pin', hook)).archiveId); }
      catch (err) {
        hook.signal?.throwIfAborted();
        if (err.status === 403 || err.status === 401 || s.documentId.startsWith('qa-')) throw err;
        pins.set(key, null);
      }
    }
    s.archiveId = pins.get(key);
  }
}

async function handlePreview(env, { caseId, scope, actor, history, input, hook }) {
  const query = typeof input.query === 'string' && input.query.trim();
  if (!query || query.length > 5000) fail('qa_query_invalid');
  const documentIds = input.documentIds === undefined ? undefined : ids(input.documentIds);
  const { case: row } = await call('cases/workbench/case?id=' + encodeURIComponent(caseId), undefined, hook);
  if (row?.id !== caseId) fail('qa_case_denied', 403);
  const { documents } = await env.materials.publishedScope({ caseId, documentIds, metadataOnly: true }, hook);
  const [result, { collections }] = await Promise.all([
    documentIds?.length === 0 ? { items: [], query } : retrieve(env.materials, { caseId, query, documentIds }, hook),
    input.groupId || input.wikiIds?.length ? library(env.ks, input, hook, 'search') : { collections: [] },
  ]);
  const sources = assemble(result.items, collections);
  for (const s of sources) {
    if (s.kind !== 'material') continue;
    const source = documents.find((d) => d.id === s.documentId);
    if (!source || s.sourceRevision !== source.revision) fail('scope_revision_changed', 409);
    const p = source.profile;
    Object.assign(s, { profile: p, indexVersion: source.indexVersion, type: p.kind || s.type, maintainer: p.maintainer, author: p.author });
    const special = { 法规: ['number', 'effectiveDate'], 判例: ['court', 'number'], 观点: ['author', 'topic'] }[s.type];
    s.fields = Object.fromEntries((Array.isArray(special) ? special : []).map((k) => [k, p[k] || '未载明']));
  }
  const model = typeof input.model === 'string' ? input.model.trim() : '';
  const msg = {
    id: randomUUID(), query, model, sources, caseId, documentIds, collections, paths: result.meta, createdAt: Date.now(), answer: '',
    binding: bind('', sources),
    status: !sources.length ? (documents.some((d) => d.status !== 'indexed') || collections.some((c) => c.state === 'unindexed') ? 'indexing' : 'no_hits') : 'draft',
  };
  if (sources.some((s) => s.type === '制度目录')) {
    msg.answer = '仅有制度目录，请提供制度全文。考核与解除条件未知，不能从标题推定。';
    msg.status = 'full_text_required';
  }
  await pinMaterialSources(caseId, sources, hook);
  await checkLibraries(env.ks, sources, actor, hook, 'read');
  await caseAccess(caseId, 'view', hook);
  if (sources.length && msg.status !== 'full_text_required') {
    const texts = outgoing(query, row.title || '', result.query, sources);
    let preview;
    try { preview = await call('workspace/privacy/preflight', { texts }, hook); }
    catch { hook.signal?.throwIfAborted(); msg.warning = 'privacy_unavailable'; }
    if (preview?.ok && Array.isArray(preview.texts) && preview.texts.length === texts.length && preview.texts.every((t) => typeof t === 'string')) {
      msg.messages = messages(preview.texts);
      msg.review = 'manual_required';
      if (model && model.length <= 160 && !sources.some((s) => s.kind === 'material' && !s.archiveId)) {
        msg.ticket = cacheEntry(env.tickets, { scope, id: msg.id, pin: documents, aliases: preview.aliases || {} });
      }
    } else msg.warning = 'privacy_unavailable';
  }
  const { ticket, ...saved } = msg;
  history(msg.id, saved);
  return { message: msg };
}

async function handleDetailOrForget(env, { action, caseId, messageId, msg, actor, history, input, hook }) {
  if (action === 'forget' && env.running.has(messageId)) fail('qa_busy', 409);
  if (!input.citationId && action === 'detail') return { sources: msg.sources };
  const s = msg.sources.find((item) => item.id === input.citationId);
  if (!s) fail('citation_unavailable', 404);
  if (s.kind === 'wiki') {
    if (action !== 'detail') fail('citation_unavailable', 404);
    await checkLibraries(env.ks, [s], actor, hook, 'read');
    const base = { team_id: 'local', wiki_id: s.wiki_id };
    const { items } = await env.ks.call('/wiki/page/read', { ...base, refs: [s.path] });
    if (!items[0]?.content) fail('citation_unavailable', 404);
    const checkRaw = async () => {
      const entries = (await env.ks.call('/wiki/raw/ls', base)).items;
      if (s.sources.some((name, i) => !s.originalVersions[i] || entries.find((e) => e.filename === name)?.updated_at !== s.originalVersions[i])) fail('wiki_version_unavailable', 409);
    };
    if (s.sources.length) await checkRaw();
    const originals = s.sources.length ? (await env.ks.call('/wiki/raw/read', { ...base, filenames: s.sources })).items : [];
    await checkLibraries(env.ks, [s], actor, hook, 'read');
    if (s.sources.length) await checkRaw();
    for (const orig of originals) {
      if (orig.binary && /\.txt$/i.test(orig.filename)) { orig.content = Buffer.from(orig.content, 'base64').toString('utf8'); orig.binary = false; }
    }
    return { source: s, content: items[0].content, originals };
  }
  if (!s.archiveId) fail('citation_unavailable', 404);
  const value = await page(caseId, s, action === 'detail' ? 'resolve' : 'forget', hook);
  if (action === 'forget') {
    for (const other of msg.sources) if (other.archiveId === s.archiveId) other.archiveId = null;
    msg.binding = bind(msg.answer, msg.sources);
    history(messageId, msg);
    return { deleted: true };
  }
  return { source: s, ...value };
}

async function handleLocalPackage(caseId, msg, input, hook) {
  const selected = ids(input.selected);
  if (input.reviewed !== true || !selected.length) fail('qa_selection_required');
  await caseAccess(caseId, 'export', hook);
  const entries = [];
  for (const id of selected) {
    const s = msg.sources.find((item) => item.id === id);
    if (!s?.archiveId || s.versionStatus !== 'published' || !['法规', '判例', '企业制度', '律师参考清单'].includes(s.type) || !s.maintainer || !s.profile.checkedAt) {
      fail('qa_release_unavailable', 403);
    }
    await page(caseId, s, 'check', hook);
    await page(caseId, s, 'resolve', hook);
    entries.push({
      kind: s.type, title: s.title, revision: s.sourceRevision, maintainer: s.maintainer, checkedAt: s.profile.checkedAt,
      chunkId: s.chunkId, page: s.positions[0]?.page, paragraph: s.positions[0]?.paragraph, line: s.positions[0]?.line, text: s.text,
    });
  }
  await caseAccess(caseId, 'export', hook);
  return { delivery: 'local_only', shared: false, entries };
}

async function handleStart(env, { caseId, messageId, scope, msg, usedLibraries, actor, history, input, hook }) {
  const pending = env.tickets.get(input.ticket);
  if (!pending || pending.scope !== scope || pending.id !== messageId || pending.until < Date.now() || input.confirmed !== true
      || input.model !== msg.model || JSON.stringify(input.messages) !== JSON.stringify(msg.messages)) fail('qa_review_required', 409);
  env.tickets.delete(input.ticket);
  const controller = new AbortController();
  env.running.set(messageId, controller);
  const signal = AbortSignal.any([hook.signal, controller.signal, AbortSignal.timeout(90000)]);
  const session = { ...hook, signal };
  try {
    await env.materials.publishedScope({ caseId, documentIds: msg.documentIds, metadataOnly: true, pin: pending.pin }, session);
    for (const s of msg.sources.filter((item) => item.kind === 'material')) {
      if (!s.archiveId) fail('citation_unavailable', 409);
      await page(caseId, s, 'check', session);
    }
    await checkLibraries(env.ks, usedLibraries, actor, session, 'export');
    await caseAccess(caseId, 'export', session);
    const now = await identity(session);
    if (now.principal !== actor.principal || now.tenant !== actor.tenant) fail('qa_login_required', 403);
    signal.throwIfAborted();
    env.ctx.connection.assertOutbound('pi-model-provider');
    msg.status = 'running'; history(messageId, msg);
    try {
      const res = await env.ctx.modelText.complete({ model: msg.model, toolPolicy: 'none', memoryPolicy: 'none', signal, timeoutMs: 90000, messages: msg.messages });
      signal.throwIfAborted();
      if (!res.text?.trim()) fail('qa_empty_answer', 502);
      msg.answer = res.text.replace(/\[姓名-\d+\]/g, (tag) => pending.aliases[tag] || tag);
      msg.usage = res.usage; msg.actualModel = res.model; msg.status = 'completed';
      msg.binding = bind(msg.answer, msg.sources);
    } catch (error) {
      msg.status = signal.aborted ? (signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled') : 'failed';
      msg.error = signal.aborted ? msg.status : (error.code || 'model_unavailable');
    }
    history(messageId, msg);
    await caseAccess(caseId, 'view', hook);
    await checkLibraries(env.ks, usedLibraries, actor, hook);
    return { message: msg };
  } finally { env.running.delete(messageId); }
}

async function runMessageAction(env, { action, caseId, messageId, scope, actor, history, input, hook }) {
  if (typeof messageId !== 'string' || !messageId) fail('qa_message_required');
  const msg = history(messageId);
  if (action === 'stop') {
    const active = env.running.get(messageId);
    if (!active) fail('qa_not_running', 409);
    active.abort();
    return { stopping: true };
  }
  const usedLibraries = msg.collections.map((c) => ({ kind: 'wiki', wiki_id: c.wiki_id, version: c.version }));
  await checkLibraries(env.ks, usedLibraries, actor, hook);
  if (action === 'detail' || action === 'forget') return handleDetailOrForget(env, { action, caseId, messageId, msg, actor, history, input, hook });
  if (action === 'local-package' || action === 'get') {
    if (action === 'get' && env.running.has(messageId)) return { message: msg };
    const { documents } = await env.materials.publishedScope({ caseId, metadataOnly: true }, hook);
    for (const s of msg.sources.filter((item) => item.kind === 'material')) {
      const current = documents.find((d) => d.id === s.documentId);
      s.versionStatus = current?.revision === s.sourceRevision && current.indexVersion === s.indexVersion ? 'published' : 'updated_or_deleted';
    }
  }
  if (action === 'local-package') return handleLocalPackage(caseId, msg, input, hook);
  if (action === 'get') {
    if (msg.status === 'running' && !env.running.has(messageId)) { msg.status = 'interrupted'; history(messageId, msg); }
    return { message: msg };
  }
  if (env.running.has(messageId)) fail('qa_busy', 409);
  if (action === 'save') {
    if (typeof input.answer !== 'string' || input.answer.length > 100000) fail('qa_answer_invalid');
    msg.answer = input.answer; msg.binding = bind(msg.answer, msg.sources); msg.status = 'draft';
    history(messageId, msg);
    return { message: msg };
  }
  if (action !== 'start') fail('qa_action_invalid');
  return handleStart(env, { caseId, messageId, scope, msg, usedLibraries, actor, history, input, hook });
}

export function createQA(ctx, ks, materials) {
  const env = { ctx, ks, materials, cursors: new Map(), tickets: new Map(), running: new Map() };
  ctx.effect(() => () => {
    for (const job of env.running.values()) job.abort();
    env.tickets.clear(); env.cursors.clear();
  });
  return async function run(input, hook) {
    const { action, caseId, messageId } = input;
    const actor = await identity(hook);
    const owner = JSON.stringify([actor.tenant, actor.principal]);
    if (action === 'cases') {
      const { cases } = await call('cases/workbench/cases', undefined, hook);
      return { cases: cases.map(({ id, title }) => ({ id, title })) };
    }
    await caseAccess(caseId, 'view', hook);
    const scope = JSON.stringify([owner, caseId]);
    const history = (id, record) => materials.qaHistory(owner, caseId, id, record);
    if (action === 'list') return { history: history(), items: (await page(caseId, {}, 'list', hook)).items, documents: (await materials.publishedScope({ caseId, metadataOnly: true }, hook)).documents };
    if (action === 'refresh' || action === 'parse') return page(caseId, { sourceDocId: input.document, sourceRevision: input.revision }, action, hook);
    if (action === 'publish') return publish(materials, input, hook);
    if (action === 'scan') return handleScan(env, { caseId, scope, input, hook });
    if (action === 'preview') return handlePreview(env, { caseId, scope, actor, history, input, hook });
    return runMessageAction(env, { action, caseId, messageId, scope, actor, history, input, hook });
  };
}
