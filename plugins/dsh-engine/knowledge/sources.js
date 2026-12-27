import { call, caseAccess, catalog, fail, identity } from './qa/groups.js';
import { createScanManager } from './source-scan.mjs';
import { locateWiki } from './tools.mjs';

async function publishSource(pending, docs, raw, authorize, row, verb) {
  const key = row.documentId + ':' + row.revision;
  if (pending.has(key)) return pending.get(key);
  const job = (async () => {
    const current = await docs({ action: 'read', documentId: row.documentId, revision: row.revision });
    if (current.currentRevision !== row.revision) fail('source_revision_changed', 409);
    await authorize();
    const status = await raw(verb, { ...row, content: current.content });
    if ((await docs({ action: 'read', documentId: row.documentId, revision: row.revision })).currentRevision !== row.revision) {
      fail('source_revision_changed', 409);
    }
    return { ...row, ...status };
  })();
  pending.set(key, job);
  try { return await job; } finally { pending.delete(key); }
}

async function handleStatusAndRetry({ action, input, hook, wiki_id, registered, raw, publish, authorize }) {
  let health = 'ready';
  let status;
  try { status = await raw('status', { items: registered }); }
  catch (error) {
    if (!String(error.message).startsWith('knowledge_unreachable:') && !error.ksStatus) throw error;
    health = 'unavailable';
  }
  const sources = registered.map((row) => {
    const indexed = status?.items.find((r) => r.documentId === row.documentId);
    const quality = indexed?.quality || 'failed';
    const reason = indexed ? indexed.reason : 'index_pending';
    const state = quality === 'disabled' || quality === 'unsupported' ? quality
      : (reason || ['needsOCR', 'empty', 'failed'].includes(quality) ? 'failed' : 'ready');
    if (state === 'failed' && health === 'ready') health = 'degraded';
    return { ...row, ...indexed, quality, reason, state, sourceId: row.documentId, retryable: state === 'failed' && quality !== 'empty' };
  });
  await authorize();
  if (action === 'retry') {
    const ids = input.sourceIds ?? [input.sourceId];
    if (!Array.isArray(ids) || ids.length > 100 || ids.some((id) => typeof id !== 'string')) fail('source_ids_required');
    const results = [];
    for (const sourceId of new Set(ids)) {
      hook.signal?.throwIfAborted();
      try {
        const item = sources.find((row) => row.sourceId === sourceId);
        if (!item?.retryable && !(input.reembed === true && item?.signature)) fail('retry_denied', 403);
        const res = await publish(registered.find((r) => r.documentId === sourceId), 'retry');
        results.push({ sourceId, ok: !!res.signature && !res.reason, reason: res.reason || res.quality });
      } catch (error) {
        hook.signal?.throwIfAborted();
        results.push({ sourceId, ok: false, reason: error.code || 'retry_failed' });
      }
    }
    await authorize();
    return { results };
  }
  if (action !== 'status') fail('source_action_invalid');
  return { wiki_id, health, items: input.failed ? sources.filter((row) => row.state === 'failed') : sources };
}

async function handleUploadSource(input, hook, wiki_id, docs, publish, authorize) {
  const { filename, documentId, revision, metadata } = input;
  const source_kind = /(交付报告|生成报告|法律意见书|deliverable)/i.test(filename) ? 'deliverable' : (input.source_kind ?? 'original');
  if (typeof input.content !== 'string') fail('content_required');
  const content = input.encoding === 'base64' ? input.content : Buffer.from(input.content).toString('base64');
  const row = await docs({ action: 'write', filename, documentId, revision, metadata, content, source_kind });
  let result;
  try { result = await publish(row, 'write'); }
  catch (error) { if (error.status || hook.signal?.aborted) throw error; result = { ...row, quality: 'failed', reason: 'index_unavailable' }; }
  await authorize();
  return { wiki_id, sourceId: row.documentId, ...result };
}

async function runSourceAction({ ks, scans, pending }, input, hook) {
  const { caseId, action } = input;
  const actor = await identity(hook);
  const write = ['upload', 'scan', 'retry', 'close'].includes(action);
  if (action === 'retry' && typeof input.sourceId === 'string' && input.sourceId.startsWith('scan-') && !input.sourceIds) {
    const { sourceId } = input;
    const before = await scans.run(caseId, 'scanStatus', hook);
    if (!before.files.some((row) => row.id === sourceId && row.state === 'failed')) fail('retry_denied', 403);
    const scan = await scans.run(caseId, 'retry', hook, sourceId);
    return { results: [{ sourceId, ok: scan.files.some((row) => row.id === sourceId && row.state === 'ready') }] };
  }
  if (['scan', 'scanStatus', 'close'].includes(action)) {
    const scan = await scans.run(caseId, action, hook);
    await caseAccess(caseId, 'edit', hook);
    return { scan };
  }
  await caseAccess(caseId, write ? 'edit' : 'view', hook);
  const wiki_id = input.wiki_id || (action === 'upload' && !actor.team ? await ks.ensureWiki() : await locateWiki(ks));
  const scope = { caseId, wiki_id };
  const authorize = async () => {
    await caseAccess(caseId, write ? 'edit' : 'view', hook);
    const user = await identity(hook);
    if (user.tenant !== actor.tenant || user.principal !== actor.principal
        || !(await catalog(ks, user, hook, write ? 'write' : 'read')).some((w) => w.wiki_id === wiki_id)) fail('source_inaccessible', 403);
  };
  await authorize();
  const docs = (body) => call('docs/source-versions', { ...scope, ...body }, hook);
  const raw = (verb, args) => ks.call('/raw/chunk/' + verb, { ...scope, ...args });
  const publish = (row, verb) => publishSource(pending, docs, raw, authorize, row, verb);
  if (action === 'upload') return handleUploadSource(input, hook, wiki_id, docs, publish, authorize);
  const list = async () => (await docs({ action: 'list' })).items;
  const registered = await list();
  const source = registered.find((row) => row.documentId === input.sourceId);
  if (input.sourceId && !source && action !== 'retry') fail('source_missing', 404);
  if (action === 'read') {
    if (!source) fail('source_missing', 404);
    const original = await docs({ action: 'read', documentId: source.documentId, revision: input.revision ?? source.revision });
    await authorize();
    return original;
  }
  if (action === 'search') {
    const items = source ? [{ ...source, revision: input.revision ?? source.revision }] : registered;
    const found = await raw('search', { items, query: input.query });
    const latest = await list();
    await authorize();
    const hits = found.items.filter((hit) => latest.some((row) => row.documentId === hit.source_id
      && (source && input.revision !== undefined ? input.revision : row.revision) === hit.source_revision));
    return { ...found, items: hits, wiki_id, note: '原文引文。无命中不代表无证据，请核对来源状态及 OCR。' };
  }
  return handleStatusAndRetry({ action, input, hook, wiki_id, registered, raw, publish, authorize });
}

export function createSourceManager({ ks, materials }) {
  const scans = createScanManager(materials);
  const pending = new Map();
  return {
    async run(input, hook) {
      try { return await runSourceAction({ ks, scans, pending }, input, hook); }
      catch (error) {
        if (input.action === 'status' && (String(error.message).startsWith('knowledge_unreachable:') || error.ksStatus >= 500)) {
          return { health: 'unavailable', items: [] };
        }
        throw error;
      }
    },
    check: scans.check,
    close: scans.close,
  };
}
