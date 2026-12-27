/**
 * Core knowledge client API routes: upload, search (+ team ACL + receipts),
 * diagnostics, pages/raw/status, materials/calr/dense, qa, sources, research, ima,
 * authority-source, extract, backup-scope, capsules & receipts.
 */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { businessRequest } from '../materials-owner.mjs';
import { library } from '../qa/groups.js';
import { buildQueryReceipt, verifyQueryReceipt } from '../receipts.mjs';
import { retrievalStatus, retrieve } from '../retrieval-state.mjs';
import { locateWiki } from '../tools.mjs';
import { json } from './http.mjs';

export const BASE = '/api/juscite-knowledge';

export const guard = (handler) => async (request) => {
  try { return await handler(request); }
  catch (error) { return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400); }
};

export async function readBody(request) {
  let parsed = null;
  try { parsed = await request.json(); }
  catch { throw new Error('knowledge_client_api: request body must be JSON'); }
  if (!parsed || typeof parsed !== 'object') throw new Error('knowledge_client_api: request body must be a JSON object');
  return parsed;
}

export const route = (suffix, handler) => ({
  path: `${BASE}${suffix}`, methods: ['POST'], requestBody: 'buffered', fetch: handler,
});

export function materialRoute(handler, enforceOrigin = false) {
  return async (request) => {
    try {
      const body = await readBody(request);
      if (enforceOrigin && request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin) {
        return json({ ok: false, error: 'origin_rejected' }, 403);
      }
      const value = await handler(body, { signal: request.signal, deadlineAt: body.deadlineAt, headers: request.headers });
      request.signal.throwIfAborted();
      return json({ ok: true, ...value });
    } catch (error) {
      const cancelled = request.signal.aborted || error.name === 'AbortError';
      const code = cancelled ? 'cancelled' : error.name === 'TimeoutError' ? 'materials_deadline_exceeded'
        : error.code ?? (error.message.startsWith('knowledge_client_api:') ? 'invalid_request' : 'materials_unavailable');
      const status = cancelled ? 499 : error.name === 'TimeoutError' ? 408 : error.status ?? (code === 'invalid_request' ? 400 : 503);
      return json({ ok: false, code, error: code, ...(error.degradedPaths ? { degradedPaths: error.degradedPaths } : {}) }, status);
    }
  };
}

async function authorizeTeamSearch(request, body) {
  const teamMode = process.env.JUSCITE_TEAM_MODE === '1';
  const cookie = request.headers.get('cookie') ?? '';
  if (!teamMode && !cookie) return { authorizedSet: null };
  const base = String(process.env.JUSCITE_RUNTIME_URL ?? '').trim();
  if (teamMode && (!cookie || !base)) {
    return { response: json({ ok: false, code: 'no_permission', error: '团队模式下需要有效登录凭据与授权服务' }, 403) };
  }
  if (!base) return { authorizedSet: null };
  try {
    const headers = { 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const token = String(process.env.JUSCITE_RUNTIME_TOKEN ?? '').trim();
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}/v1/dsh/plugin-api/api/juscite-workspace/team/authorize`, {
      method: 'POST', headers, signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ kind: 'document', action: 'list', documentIds: Array.isArray(body?.filter?.documentIds) ? body.filter.documentIds : undefined }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404 && data?.code === 'team_not_configured' && !teamMode) return { authorizedSet: null };
    if (!res.ok || !Array.isArray(data?.authorizedResourceIds)) {
      return { response: json({ ok: false, code: String(data?.code ?? 'team_authorize_unavailable'), error: '无法确认团队授权，拒绝检索' }, 403) };
    }
    const ids = data.authorizedResourceIds.map(String);
    body.filter = { ...(body.filter && typeof body.filter === 'object' ? body.filter : {}), documentIds: ids };
    if (!ids.length) {
      return {
        response: json({
          ok: true, state: 'ready_no_hits', query: typeof body.query === 'string' ? body.query.trim() : '',
          wiki_id: body.wiki_id ?? null, count: 0, results: [], links: [], source_kind: 'wiki_summary', meta: { state: 'ready_no_hits' },
        }, 200),
      };
    }
    return { authorizedSet: new Set(ids) };
  } catch {
    return { response: json({ ok: false, code: 'team_authorize_unavailable', error: '团队授权超时或不可达，拒绝检索' }, 403) };
  }
}

async function handleUpload(ks, getSourceHistory, request) {
  const body = await readBody(request);
  const files = Array.isArray(body.files) ? body.files : [];
  if (!files.length) return json({ ok: false, error: 'knowledge_client_api: files 需为非空数组' }, 400);
  if (files.length > 10) return json({ ok: false, error: `knowledge_client_api: 单批 ≤10 文件（got ${files.length}）；请分批` }, 400);
  const wikiId = await ks.ensureWiki(typeof body.wiki_id === 'string' ? body.wiki_id : undefined);
  const registeredRevisions = [];
  try {
    const historySvc = getSourceHistory();
    for (const f of files) {
      const fname = String(f?.filename ?? '');
      if (!fname) continue;
      const rec = historySvc.registerSourceVersion(wikiId, fname, Buffer.from(String(f?.content ?? ''), f?.encoding === 'base64' ? 'base64' : 'utf8'), {
        renamedFrom: body.renamed_from || undefined, movedFrom: body.moved_from || undefined,
        originId: body.origin_id || undefined, caseId: body.case_id || undefined, pendingReview: body.pending_review === true,
      });
      registeredRevisions.push(rec);
      if (!rec.idempotent && rec.status === 'active') {
        await ks.call('/memberships/sync-latest', { doc_id: rec.sourceKey, source_key: rec.sourceKey, filename: rec.filename, revision: rec.sourceRevision, content_hash: rec.contentHash }).catch(() => {});
      }
    }
  } catch { /* 源版本登记异常不阻塞既有上传主流程 */ }
  await ks.call('/wiki/raw/write', {
    team_id: 'local', wiki_id: wikiId,
    files: files.map((f) => ({ filename: String(f?.filename ?? ''), content: String(f?.content ?? ''), encoding: f?.encoding === 'base64' ? 'base64' : 'utf8' })),
  });
  const queued = await ks.call('/wiki/ingest', { team_id: 'local', wiki_id: wikiId });
  return json({
    ok: true, wiki_id: wikiId, uploaded: files.length, files: files.map((f) => ({ filename: String(f?.filename ?? ''), ok: true })),
    ...(registeredRevisions.length ? { revisions: registeredRevisions } : {}),
    status: queued.status ?? null, queued: queued.queued === true, note: '蒸馏为异步任务：status 路由轮询 wiki.status=ready 后可检索。',
  });
}

async function handleSearch(ks, request) {
  const body = await readBody(request);
  const acl = await authorizeTeamSearch(request, body);
  if (acl.response) return acl.response;
  const result = await retrieve(ks, body);
  if (acl.authorizedSet && Array.isArray(result.results)) {
    result.results = result.results.filter((hit) => {
      const id = hit?.documentId ?? hit?.document_id ?? hit?.resourceId ?? hit?.case_id;
      return id !== undefined && acl.authorizedSet.has(String(id));
    });
    result.count = result.results.length;
    if (result.state === 'ready' && !result.results.length) result.state = 'ready_no_hits';
  }
  const code = result.state === 'ks_unavailable' ? 503 : result.error ? 400 : 200;
  const payload = { ok: code === 200, ...result, source_kind: 'wiki_summary', meta: { state: result.state } };
  if (result.state === 'ready' || result.state === 'ready_no_hits') {
    try {
      const plan = { query: result.query ?? String(body.query), wiki_id: result.wiki_id ?? null, limit: body.limit ?? 20, hop: body.hop ?? 0, scope: 'wiki' };
      payload.receipt = await buildQueryReceipt(ks, { plan, hits: result.results, scope: 'wiki', wikiId: result.wiki_id });
      if (body.receipt && typeof body.receipt === 'object') payload.receipt_verification = await verifyQueryReceipt(ks, body.receipt, { plan });
    } catch { /* 回执构建失败不阻塞检索主结果 */ }
  }
  return json(payload, code);
}

async function handleAuthoritySource(ks, request) {
  const { caseId, ids } = await readBody(request);
  if (typeof caseId !== 'string' || !caseId.trim() || !Array.isArray(ids) || !ids.length || ids.length > 2
      || ids.some((id) => typeof id !== 'string' || !/^ev_[0-9a-f-]{36}$/.test(id))) throw new Error('authority_source_invalid');
  const url = new URL('/v1/dsh/plugin-api/api/juscite-cases/evidence', process.env.JUSCITE_RUNTIME_URL);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('authority_loopback_required');
  url.searchParams.set('caseId', caseId);
  const headers = { cookie: request.headers.get('cookie') || '' };
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN;
  const response = await fetch(url, { headers, redirect: 'error', signal: request.signal });
  if (!response.ok) throw new Error('authority_source_unavailable');
  const { evidence } = await response.json();
  const files = ids.map((id) => {
    const row = evidence.find((r) => r.id === id && r.caseId === caseId);
    if (!row || !/^authority:(?:usc-\d+:[\da-z-]+@\d+\/\d+|cfr-\d+:\d+\.[\da-z-]+@\d{4}-\d\d-\d\d|fedreg:\d+\.\d+@\d{4}-\d+)$/i.test(row.tag)) {
      throw new Error('authority_source_mismatch');
    }
    return { filename: id + '.txt', encoding: 'utf8', content: JSON.stringify({ originalId: id, caseId, source: row.tag, sha256: row.sha256, status: 'unknown', verified: false }) };
  });
  const wiki_id = await ks.ensureWiki();
  await ks.call('/wiki/raw/write', { team_id: 'local', wiki_id, files });
  return json({ ok: true, ids, wiki_id, ingested: false });
}

async function handleCalr(materials, body, hook) {
  let tenant = 'local';
  if (process.env.JUSCITE_TEAM_MODE === '1') {
    const url = new URL('/v1/dsh/plugin-api/api/juscite-workspace/team/prefs', process.env.JUSCITE_RUNTIME_URL);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('calr_owner_unavailable');
    const headers = { cookie: hook.headers.get('cookie') || '' };
    if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN;
    const response = await fetch(url, { headers, redirect: 'error', signal: hook.signal });
    const prefs = await response.json();
    if (!response.ok || !prefs.ok || !prefs.organizationId || !prefs.principalId || !['owner', 'admin'].includes(prefs.role)) {
      throw new Error('calr_owner_unavailable');
    }
    tenant = 'org:' + prefs.organizationId;
  }
  return materials.calr(body, { tenant, signal: hook.signal });
}

function buildFeatureRoutes({ ks, materials, qa, sources, research, ima }) {
  return [
    ...(ima ? [route('/ima/sources', materialRoute(ima.sources, true)), route('/ima/research', materialRoute(ima.research, true))] : []),
    ...(research ? ['start', 'status', 'cancel', 'resume', 'report'].map((a) => route('/research/' + a, materialRoute((i, h) => research.run(a, i, h), true))) : []),
    ...(sources ? [route('/sources', materialRoute(sources.run, true))] : []),
    ...(qa ? [
      route('/qa', materialRoute(qa, true)),
      route('/citations/detail', materialRoute((i, h) => qa({ ...i, action: 'detail' }, h), true)),
      route('/groups', materialRoute((i, h) => library(ks, i, h), true)),
      route('/groups/members', materialRoute((i, h) => library(ks, i, h, 'members'), true)),
      route('/groups/search', materialRoute((i, h) => library(ks, i, h, 'search'), true)),
    ] : []),
    ...(materials ? [
      route('/materials/calr', materialRoute((b, h) => handleCalr(materials, b, h))),
      route('/materials/search', materialRoute((b, h) => materials.search(b, h))),
      route('/materials/source-page', materialRoute((b, h) => materials.readSourcePage(b, h))),
      route('/embedding/dense', materialRoute(async ({ texts }, h) => {
        const { modelId, dimensions, rows, durationMs } = await materials.encode({ texts, kind: 'dense' }, h);
        return { modelId, dimensions, vectors: rows.map((r) => r.dense), durationMs };
      })),
    ] : []),
  ];
}

function buildPageAndReceiptRoutes(ks, receipts) {
  return [
    route('/pages/read', guard(async (req) => {
      const body = await readBody(req);
      const refs = Array.isArray(body.refs) ? body.refs.map(String) : [];
      if (!refs.length) return json({ ok: false, error: 'knowledge_client_api: refs 需为非空字符串数组' }, 400);
      const wikiId = await locateWiki(ks, body.wiki_id);
      const data = await ks.call('/wiki/page/read', { team_id: 'local', wiki_id: wikiId, refs });
      return json({ ok: true, wiki_id: wikiId, count: data.items?.length ?? 0, items: data.items ?? [] });
    })),
    route('/pages/list', guard(async (req) => {
      const wikiId = await locateWiki(ks, (await readBody(req)).wiki_id);
      const data = await ks.call('/wiki/page/ls', { team_id: 'local', wiki_id: wikiId });
      return json({ ok: true, wiki_id: wikiId, count: data.items?.length ?? 0, items: data.items ?? [] });
    })),
    route('/raw/read', guard(async (req) => {
      const body = await readBody(req);
      const filenames = Array.isArray(body.filenames) ? body.filenames.map(String) : [];
      if (!filenames.length) return json({ ok: false, error: 'knowledge_client_api: filenames 需为非空字符串数组' }, 400);
      const wikiId = await locateWiki(ks, body.wiki_id);
      const data = await ks.call('/wiki/raw/read', { team_id: 'local', wiki_id: wikiId, filenames });
      return json({ ok: true, wiki_id: wikiId, count: data.items?.length ?? 0, items: data.items ?? [] });
    })),
    route('/status', guard(async (req) => {
      const body = await readBody(req).catch(() => ({}));
      const res = await retrievalStatus(ks, body.wiki_id);
      return json({ ok: res.state !== 'invalid_query', ...res }, res.state === 'invalid_query' ? 400 : 200);
    })),
    ...['capsules/compile', 'capsules/verify', 'receipts/register', 'receipts/list', 'receipts/show', 'receipts/verify'].map((a) => route('/' + a, guard(async (req) => {
      if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) return json({ ok: false, error: 'origin_rejected' }, 403);
      return json({ ok: true, ...(await receipts.run(a, await readBody(req), { headers: req.headers, signal: req.signal })) });
    }))),
  ];
}

export function buildCoreRoutes(deps) {
  const { ks, receipts, getSourceHistory } = deps;
  const diagnostic = (mode) => guard(async (req) => {
    const res = await retrieve(ks, await readBody(req), mode);
    const valid = res.state !== 'invalid_query';
    return json({ ok: valid, ...res }, valid ? 200 : 400);
  });
  return [
    ...buildFeatureRoutes(deps),
    {
      path: `${BASE}/backup-scope`, methods: ['GET', 'HEAD'], requestBody: 'buffered',
      fetch: async () => {
        const abs = (v) => resolve(fileURLToPath(new URL('../ks/', import.meta.url)), v.startsWith('~/') || v.startsWith('~\\') ? join(homedir(), v.slice(2)) : v);
        return json({
          ok: true, dataDir: abs(ks.cfg.dataDir), dbPath: abs(ks.cfg.dbPath),
          privateDirectories: [abs(process.env.KNOWLEDGE_SSH_KEY_DIR || join(ks.cfg.dataDir, 'ssh-keys'))],
          credentialTables: ['knowledge_source_credential', 'llm_binding'], nestedDatabaseNames: ['index.db'], pid: (await ks.probe()).pid,
        });
      },
    },
    route('/authority-source', guard((req) => handleAuthoritySource(ks, req))),
    route('/extract', guard(async (req) => {
      const { caseId, requestId, materialId } = await readBody(req);
      return json(await businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/extract?' + new URLSearchParams({ mode: 'structured', caseId, requestId, materialId }), undefined, req.headers, req.signal));
    })),
    route('/extract/cancel', guard(async (req) => {
      const { caseId, requestId } = await readBody(req);
      return json(await businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/extract/cancel', { caseId, requestId }, req.headers, req.signal));
    })),
    route('/upload', guard((req) => handleUpload(ks, getSourceHistory, req))),
    route('/search', guard((req) => handleSearch(ks, req))),
    route('/diagnostics/retrieve', diagnostic('retrieve')),
    route('/diagnostics/compare', diagnostic('compare')),
    ...buildPageAndReceiptRoutes(ks, receipts),
  ];
}
