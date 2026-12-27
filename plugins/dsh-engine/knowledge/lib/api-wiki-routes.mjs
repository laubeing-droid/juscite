/**
 * P12-W20 wiki/category/membership, source-history, corpus-article,
 * and material ingestion source/job routes.
 */
import { join } from 'node:path';
import { applyEdit, proposeCitation, readArticle } from '../corpus-article.mjs';
import { businessRequest } from '../materials-owner.mjs';
import { listIngestionJobs, listIngestionSources, registerIngestionSource, retryIngestionJob, setSourceActive } from '../materials.mjs';
import { readBody, route } from './api-core-routes.mjs';
import { json } from './http.mjs';

function statusFromErr(err) {
  if (Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599) return err.status;
  const msg = String(err?.message ?? err ?? '');
  const m = /^ks_http_(\d{3})\b/.exec(msg);
  if (m) return Number(m[1]);
  if (/conflict/i.test(msg)) return 409;
  if (/not found/i.test(msg)) return 404;
  if (/forbidden|unauthorized/i.test(msg)) return 403;
  return 400;
}

const wikiGuard = (fn) => async (request) => {
  try { return await fn(request); }
  catch (err) { return json({ ok: false, code: err?.code ?? undefined, error: err instanceof Error ? err.message : String(err) }, statusFromErr(err)); }
};

async function checkWikiAuthorized(ks, options, wikiId, body = {}, request) {
  if (!wikiId || !String(wikiId).trim()) return { ok: false, status: 400, code: 'wiki_id_required', error: 'wiki_id 必填' };
  const explicit = Array.isArray(body.authorized_wiki_ids) ? body.authorized_wiki_ids
    : Array.isArray(options.authorizedWikiIds) ? options.authorizedWikiIds : null;
  if (explicit && !explicit.includes(wikiId)) return { ok: false, status: 403, code: 'wiki_forbidden', error: `无权访问知识库：${wikiId}` };
  const list = await ks.call('/wiki/list', { team_id: 'local', limit: 200 });
  const row = (list.items ?? []).find((w) => w.wiki_id === wikiId);
  if (!row) return { ok: false, status: 404, code: 'wiki_not_found', error: `知识库不存在：${wikiId}` };
  const reqUser = request?.headers?.get?.('x-juscite-user') || body.user_id || null;
  if (row.visibility === 'private' && reqUser && row.owner_user_id && row.owner_user_id !== reqUser) {
    return { ok: false, status: 403, code: 'wiki_forbidden', error: `无权操作私有知识库：${wikiId}` };
  }
  return { ok: true, row };
}

function enrichMembershipItem(hist, m) {
  let revs = [];
  try { revs = hist.listLineage(m.doc_id, { includeAncestors: false }); } catch { revs = []; }
  if (m.mode === 'pinned') {
    const pinnedEv = revs.find((r) => Number(r.sourceRevision) === Number(m.revision));
    return {
      ...m, effective_revision: Number(m.revision), latest_revision: Number(m.revision), has_update: false, updates: [],
      ...(pinnedEv ? { content_hash: pinnedEv.contentHash, pinned_bytes_verified: pinnedEv.bytesVerified } : {}),
    };
  }
  const activeRevs = revs.filter((r) => r.status !== 'rejected' && !r.removedReason);
  if (!activeRevs.length) return m;
  const latest = activeRevs[activeRevs.length - 1];
  const updates = activeRevs.filter((r) => Number(r.sourceRevision) > Number(m.revision)).map((r) => ({
    source_key: r.sourceKey, revision: Number(r.sourceRevision), content_hash: r.contentHash, event: r.event, created_at: r.createdAt,
  }));
  return {
    ...m, effective_revision: Math.max(Number(m.revision), Number(latest.sourceRevision)),
    latest_revision: Number(latest.sourceRevision), latest_content_hash: latest.contentHash, has_update: updates.length > 0, updates,
  };
}

function buildSourceHistoryRoutes(ks, options, getSourceHistory) {
  return [
    route('/lineage', wikiGuard(async (req) => {
      const b = await readBody(req);
      const sourceKey = String(b.source_key ?? b.sourceKey ?? '').trim();
      if (!sourceKey) return json({ ok: false, code: 'source_key_required', error: 'source_key 必填' }, 400);
      return json({ ok: true, source_key: sourceKey, events: getSourceHistory().listLineage(sourceKey, { includeAncestors: b.include_ancestors !== false }) });
    })),
    route('/source-history/register', wikiGuard(async (req) => {
      const b = await readBody(req);
      const auth = await checkWikiAuthorized(ks, options, b.wiki_id, b, req);
      if (!auth.ok) return json({ ok: false, code: auth.code, error: auth.error }, auth.status);
      const bytes = Buffer.from(String(b.content ?? ''), b.encoding === 'base64' ? 'base64' : 'utf8');
      const rec = getSourceHistory().registerSourceVersion(b.wiki_id, b.filename, bytes, {
        sourceKey: b.source_key, renamedFrom: b.renamed_from, movedFrom: b.moved_from, originId: b.origin_id,
        caseId: b.case_id, title: b.title, kind: b.kind, locator: b.locator, assetId: b.asset_id, pendingReview: b.pending_review === true,
      });
      let followLatestUpdated = [];
      if (!rec.idempotent && rec.status === 'active') {
        const sync = await ks.call('/memberships/sync-latest', {
          doc_id: b.doc_id || rec.sourceKey, source_key: rec.sourceKey, filename: rec.filename, revision: rec.sourceRevision, content_hash: rec.contentHash,
        }).catch(() => null);
        if (Array.isArray(sync?.updated)) followLatestUpdated = sync.updated;
      }
      return json({ ok: true, ...rec, follow_latest_updated: followLatestUpdated }, rec.idempotent ? 200 : 201);
    })),
    route('/source-history/read', wikiGuard(async (req) => {
      const b = await readBody(req);
      const rec = getSourceHistory().readSourceRevisionBytes(b.source_key ?? b.sourceKey, b.revision);
      return json({
        ok: true, source_key: rec.sourceKey, revision: rec.sourceRevision, filename: rec.filename,
        content_hash: rec.contentHash, bytes_verified: rec.bytesVerified, verification_note: rec.verificationNote,
        content: rec.bytes ? rec.bytes.toString('utf8') : null, content_base64: rec.bytes ? rec.bytes.toString('base64') : null,
      });
    })),
    route('/source-history/remove', wikiGuard(async (req) => {
      const b = await readBody(req);
      return json(getSourceHistory().softRemoveSource(b.source_key ?? b.sourceKey, b.reason));
    })),
    route('/source-history/restore', wikiGuard(async (req) => {
      const b = await readBody(req);
      return json(getSourceHistory().restoreSource(b.source_key ?? b.sourceKey, b.reason));
    })),
    route('/source-history/review', wikiGuard(async (req) => {
      const b = await readBody(req);
      return json({ ok: true, ...getSourceHistory().reviewSourceRevision({ sourceKey: b.source_key ?? b.sourceKey, revision: b.revision, decision: b.decision, reason: b.reason }) });
    })),
  ];
}

function buildArticleRoutes(ks) {
  return [
    route('/article/read', wikiGuard(async (req) => {
      const b = await readBody(req);
      let md = typeof b.markdown === 'string' ? b.markdown : (typeof b.content === 'string' ? b.content : '');
      const docId = b.doc_id ?? null;
      let revision = b.revision ?? null;
      if (!md && docId && process.env.JUSCITE_RUNTIME_URL) {
        const docRes = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/documents/get?id=' + encodeURIComponent(docId), undefined, req.headers, req.signal);
        md = String(docRes?.document?.content ?? docRes?.content ?? '');
        revision = docRes?.document?.revision ?? docRes?.revision ?? revision;
      }
      return json({ ok: true, doc_id: docId, revision, ...readArticle(md) });
    })),
    route('/article/propose', wikiGuard(async (req) => {
      const b = await readBody(req);
      const res = await proposeCitation(b.markdown ?? b.content ?? '', Array.isArray(b.sources) ? b.sources : [], {
        wikiId: b.wiki_id ?? null, queryText: b.query_text, requestedRefs: b.requested_refs, limit: b.limit,
        readRaw: b.wiki_id ? async ({ wikiId, filename }) => {
          const item = ((await ks.call('/wiki/raw/read', { team_id: 'local', wiki_id: wikiId, filenames: [filename] })).items ?? [])[0];
          return !item || item.error ? { missing: true } : { content: item.content ?? item.text ?? '' };
        } : null,
      });
      return json({ ok: true, ...res });
    })),
    route('/article/apply', wikiGuard(async (req) => {
      const b = await readBody(req);
      const docId = b.doc_id ?? null;
      const docsClient = docId && process.env.JUSCITE_RUNTIME_URL ? {
        updateDocument: async ({ id, content, expected_revision }) => {
          const res = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/documents/update', { id, content, expected_revision }, req.headers, req.signal);
          return res?.document ?? res;
        },
      } : null;
      const res = await applyEdit({
        docId, content: String(b.markdown ?? b.content ?? ''), currentRevision: b.current_revision,
        targetText: String(b.target_text ?? b.targetText ?? ''), replacementText: String(b.replacement_text ?? b.replacementText ?? ''),
        expectedRevision: b.expected_revision ?? b.expectedRevision, sources: Array.isArray(b.sources) ? b.sources : undefined,
        wikiId: b.wiki_id ?? null, docsClient,
      });
      return json(res, res.status ?? (res.ok ? 200 : 400));
    })),
  ];
}

function buildIngestionRoutes(ks, materials) {
  const target = () => (materials ?? { dataDir: ks.cfg?.dataDir || join(process.cwd(), '.knowledge-data') });
  return [
    route('/materials/sources', wikiGuard(async (req) => {
      const b = await readBody(req).catch(() => ({}));
      const action = String(b.action ?? 'list');
      if (action === 'create') return json({ ok: true, source: registerIngestionSource(target(), b) }, 201);
      if (action === 'activate' || action === 'deactivate') return json({ ok: true, source: setSourceActive(target(), b.id ?? b.name, action === 'activate' ? b.active !== false : false) });
      const items = listIngestionSources(target(), { activeOnly: b.activeOnly === true });
      return json({ ok: true, items, total: items.length });
    })),
    route('/materials/sources/create', wikiGuard(async (req) => json({ ok: true, source: registerIngestionSource(target(), await readBody(req)) }, 201))),
    route('/materials/sources/activate', wikiGuard(async (req) => {
      const b = await readBody(req);
      return json({ ok: true, source: setSourceActive(target(), b.id ?? b.name, b.active !== false) });
    })),
    route('/materials/jobs', wikiGuard(async (req) => {
      const b = await readBody(req).catch(() => ({}));
      if (b.action === 'retry') return json({ ok: true, job: retryIngestionJob(target(), b.job_id ?? b.id) });
      return json({ ok: true, ...listIngestionJobs(target(), { sourceId: b.sourceId ?? b.source_id, status: b.status, owner: b.owner, page: b.page ?? 1, pageSize: b.pageSize ?? b.page_size ?? 20 }) });
    })),
    route('/materials/jobs/retry', wikiGuard(async (req) => {
      const b = await readBody(req);
      return json({ ok: true, job: retryIngestionJob(target(), b.job_id ?? b.id) });
    })),
  ];
}

export function buildWikiRoutes({ ks, materials, options, getSourceHistory }) {
  const categoriesRoute = (action) => wikiGuard(async (req) => {
    const b = await readBody(req).catch(() => ({}));
    if (b.wiki_id && action !== 'list') {
      const auth = await checkWikiAuthorized(ks, options, b.wiki_id, b, req);
      if (!auth.ok) return json({ ok: false, code: auth.code, error: auth.error }, auth.status);
    }
    return json({ ok: true, ...(await ks.call(`/categories/${action}`, { team_id: 'local', ...b })) }, action === 'create' ? 201 : 200);
  });
  const membershipsRoute = (action) => wikiGuard(async (req) => {
    const b = await readBody(req).catch(() => ({}));
    if (b.wiki_id) {
      const auth = await checkWikiAuthorized(ks, options, b.wiki_id, b, req);
      if (!auth.ok) return json({ ok: false, code: auth.code, error: auth.error }, auth.status);
    }
    const data = await ks.call(`/memberships/${action}`, b);
    if (action === 'list' && Array.isArray(data?.items)) {
      const hist = getSourceHistory();
      data.items = data.items.map((m) => enrichMembershipItem(hist, m));
    }
    return json({ ok: true, ...data }, action === 'add' ? 201 : 200);
  });
  return [
    route('/wikis/list', wikiGuard(async (req) => json({ ok: true, ...(await ks.call('/wikis/list', { team_id: 'local', ...(await readBody(req).catch(() => ({}))) })) }))),
    route('/wikis/create', wikiGuard(async (req) => {
      const b = await readBody(req);
      const name = String(b.name ?? '').trim();
      if (!name) return json({ ok: false, code: 'wiki_name_required', error: 'name 必填' }, 400);
      return json({ ok: true, ...(await ks.call('/wiki/create', { team_id: 'local', name, source_type: b.source_type, source_url: b.source_url })) }, 201);
    })),
    route('/wikis/rename', wikiGuard(async (req) => {
      const b = await readBody(req);
      const auth = await checkWikiAuthorized(ks, options, b.wiki_id, b, req);
      if (!auth.ok) return json({ ok: false, code: auth.code, error: auth.error }, auth.status);
      return json({ ok: true, ...(await ks.call('/wikis/rename', { wiki_id: b.wiki_id, name: b.name })) });
    })),
    route('/wikis/fork', wikiGuard(async (req) => {
      const b = await readBody(req);
      const parentId = b.parent_wiki_id ?? b.wiki_id;
      const auth = await checkWikiAuthorized(ks, options, parentId, b, req);
      if (!auth.ok) return json({ ok: false, code: auth.code, error: auth.error }, auth.status);
      return json({ ok: true, ...(await ks.call('/wikis/fork', { team_id: 'local', ...b, parent_wiki_id: parentId })) }, 201);
    })),
    ...['list', 'create', 'update', 'delete', 'link', 'unlink'].map((a) => route('/categories/' + a, categoriesRoute(a))),
    ...['list', 'add', 'move', 'remove'].map((a) => route('/memberships/' + a, membershipsRoute(a))),
    ...buildSourceHistoryRoutes(ks, options, getSourceHistory),
    ...buildArticleRoutes(ks),
    ...buildIngestionRoutes(ks, materials),
  ];
}
