/**
 * Knowledge operational routes: patrol, projections, feedback, votes,
 * legal-snapshot, regulatory-watch, and branding (status/run/accept-readme).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { generateAiIcon, generateLocalIcon, generateReadmeCandidate, parseBrandingState } from '../branding.mjs';
import { KS_SERVICE_ID } from '../ks-host.mjs';
import { catalogState, catalogSummary, importCatalogSnapshot, readSnapshot, setCatalogItemDisabled } from '../legal-snapshot.mjs';
import { createPatrolService, runKnowledgePatrol } from '../patrol.mjs';
import { activateProjection, buildProjectionPreview, createProjectionStore } from '../projections.mjs';
import { createSearchFeedbackStore } from '../search-feedback.mjs';
import { BASE, guard, readBody, route } from './api-core-routes.mjs';
import { json } from './http.mjs';

const KS_LOOPBACK_TIMEOUT_MS = 120_000;
const isLoopbackHost = (h) => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(String(h || '').toLowerCase());
const votePrincipal = (b) => (typeof b.principal === 'string' && b.principal.trim() ? b.principal.trim() : 'local');

function voteWikiId(body) {
  const wikiId = typeof body.wiki_id === 'string' ? body.wiki_id : '';
  if (wikiId.trim() === '') throw new Error('votes_wiki_required: wiki_id 必填');
  return wikiId;
}

async function ksCallMethod(ks, method, path, body) {
  if (!ks.ready || !ks.child) throw new Error(`knowledge_unreachable: ${ks.deadReason ?? 'sidecar not ready'} (port=${ks.port})`);
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${ks.port}/v3${path}`, {
      method, headers: { 'content-type': 'application/json', 'x-tdai-service-id': KS_SERVICE_ID },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(KS_LOOPBACK_TIMEOUT_MS), redirect: 'error',
    });
  } catch (err) { throw new Error(`knowledge_unreachable: loopback ${method} failed: ${String(err?.message ?? err)}`); }
  const env = await res.json().catch(() => null);
  if (!res.ok || !env || env.code !== 0) throw new Error(`ks_http_${env?.code ?? res.status}: ${env?.message ?? `http ${res.status}`}`);
  return env.data;
}

function aiConfigFrom(ks, options, body = {}) {
  const llm = ks.cfg?.llm || {};
  const image = body?.image && typeof body.image === 'object' ? body.image : {};
  const input = options?.aiImage && typeof options.aiImage === 'object' ? options.aiImage : {};
  const apiKey = String(image.apiKey ?? image.api_key ?? input.apiKey ?? input.api_key ?? llm.apiKey ?? process.env.JUSCITE_IMAGE_API_KEY ?? process.env.OPENAI_API_KEY ?? '').trim();
  const baseUrl = String(image.baseUrl ?? image.base_url ?? input.baseUrl ?? input.base_url ?? llm.baseUrl ?? process.env.JUSCITE_IMAGE_BASE_URL ?? '').trim();
  const endpoint = String(image.endpoint ?? input.endpoint ?? (baseUrl ? baseUrl.replace(/\/+$/, '') + '/images/generations' : '')).trim();
  const model = String(image.model ?? input.model ?? llm.imageModel ?? process.env.JUSCITE_IMAGE_MODEL ?? 'gpt-image-1');
  let host = '';
  try { host = endpoint ? new URL(endpoint).hostname : ''; } catch { host = ''; }
  return { apiKey, baseUrl, endpoint, model, host };
}

async function readIconDataUrl(dataDir, iconRef) {
  if (!iconRef) return null;
  try {
    const bytes = await readFile(join(dataDir, String(iconRef)));
    return `data:image/${/\.svg$/i.test(String(iconRef)) ? 'svg+xml' : 'png'};base64,${bytes.toString('base64')}`;
  } catch { return null; }
}

const brandingFailState = (state, iconRef, code, message, ts) => ({
  version: 1, ...state, stage: code === 'branding_cancelled' ? 'ai_cancelled' : 'ai_failed',
  icon_ref: iconRef || state.icon_ref || null, local_icon: state.local_icon || null,
  ai: { status: code === 'branding_cancelled' ? 'cancelled' : 'failed', code, message, at: ts }, updated_at: ts,
});

async function handleBrandingStatus(ks, options, dataDir, body) {
  const wikiId = typeof body.wiki_id === 'string' ? body.wiki_id.trim() : '';
  let wiki;
  if (wikiId) wiki = await ks.call('/wiki/get', { team_id: 'local', wiki_id: wikiId });
  else {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) return json({ ok: false, code: 'branding_wiki_required', error: 'branding_wiki_required: 需提供 wiki_id 或 name' }, 400);
    wiki = await ks.call('/wiki/create', { team_id: 'local', name });
  }
  let state = parseBrandingState(wiki.branding_state);
  let iconRef = typeof wiki.icon_ref === 'string' ? wiki.icon_ref : '';
  let local = state.local_icon || null;
  if (!iconRef) {
    try {
      const icon = await generateLocalIcon({ dataDir, wikiId: wiki.wiki_id, title: wiki.name, seed: wiki.wiki_id, timeoutMs: 30000 });
      iconRef = icon.ref;
      local = { ref: icon.ref, initials: icon.initials, color: icon.color, sha256: icon.sha256 };
      state = { version: 1, ...state, stage: 'local_ready', source: 'local', local_icon: local, updated_at: new Date().toISOString() };
      delete state.ai; delete state.ai_error;
      await ks.call('/wiki/update-meta', { team_id: 'local', wiki_id: wiki.wiki_id, icon_ref: iconRef, branding_state: state });
    } catch (e) { return json({ ok: false, code: e.code || 'branding_local_failed', error: e.message }, 400); }
  }
  if (!state.readme?.candidate) {
    try {
      const candidate = await generateReadmeCandidate({ title: wiki.name, description: typeof body.description === 'string' ? body.description : '', timeoutMs: 20000 });
      state = { version: 1, ...state, readme: { status: 'candidate', candidate, adopted: false, adopted_text: '', generated_at: new Date().toISOString() }, updated_at: new Date().toISOString() };
      await ks.call('/wiki/update-meta', { team_id: 'local', wiki_id: wiki.wiki_id, branding_state: state });
    } catch { /* 说明候选失败不阻图标状态 */ }
  }
  const fresh = await ks.call('/wiki/get', { team_id: 'local', wiki_id: wiki.wiki_id }).catch(() => ({ ...wiki, icon_ref: iconRef, branding_state: state }));
  const fsState = parseBrandingState(fresh.branding_state);
  const aiCfg = aiConfigFrom(ks, options, {});
  return json({
    ok: true, wiki_id: fresh.wiki_id, name: fresh.name, summary: fresh.summary ?? null, icon_ref: fresh.icon_ref ?? iconRef ?? null,
    icon_data_url: await readIconDataUrl(dataDir, fresh.icon_ref ?? iconRef), branding_state: fsState,
    local_icon: fsState.local_icon || local, readme_candidate: fsState.readme?.candidate ?? null, ai_configured: Boolean(aiCfg.apiKey && aiCfg.endpoint),
  });
}

async function runAiBranding(ks, options, dataDir, { wikiId, wiki, state, currentIcon, workingState, body, request, ts }) {
  const update = (patch) => ks.call('/wiki/update-meta', { team_id: 'local', wiki_id: wikiId, ...patch });
  const fail = async (code, message) => {
    const nextState = brandingFailState(workingState, currentIcon, code, message, ts);
    await update({ branding_state: nextState });
    return json({ ok: false, code, error: message, preserved: true, wiki_id: wikiId, icon_ref: currentIcon || null, branding_state: nextState });
  };
  const cfg = aiConfigFrom(ks, options, body);
  if (!cfg.apiKey || !cfg.endpoint) return fail('branding_ai_unconfigured', '未配置图像生成密钥/地址（无 key 态，保留本地图标）');
  if (!isLoopbackHost(cfg.host) && typeof options.assertOutbound === 'function') {
    try { await options.assertOutbound(cfg.host); } catch (e) { return fail('branding_outbound_blocked', `出站域未放行（${cfg.host}）：${e.message}`); }
  }
  const timeoutMs = Number.isFinite(Number(body.timeoutMs)) && Number(body.timeoutMs) > 0 ? Number(body.timeoutMs) : 60000;
  try {
    const icon = await generateAiIcon({ dataDir, wikiId, title: wiki.name, description: typeof body.description === 'string' ? body.description : '', seed: body.seed ?? wikiId, ai: cfg, signal: request.signal, timeoutMs });
    const freshIcon = typeof (await ks.call('/wiki/get', { team_id: 'local', wiki_id: wikiId })).icon_ref === 'string' ? (await ks.call('/wiki/get', { team_id: 'local', wiki_id: wikiId })).icon_ref : '';
    if (currentIcon && freshIcon !== currentIcon) {
      const msg = '运行期间图标已被手工更换，晚到 AI 结果不覆盖当前图标';
      const ns = { version: 1, ...state, stage: 'ai_discarded', icon_ref: freshIcon, ai: { status: 'discarded', code: 'branding_late_result_discarded', message: msg, at: ts }, updated_at: ts };
      const upd = await update({ branding_state: ns });
      return json({ ok: false, code: 'branding_late_result_discarded', error: msg, wiki_id: wikiId, icon_ref: freshIcon, branding_state: parseBrandingState(upd?.branding_state) || ns });
    }
    let ns = { version: 1, ...state, stage: 'ai_ready', source: 'ai', icon_ref: icon.ref, local_icon: workingState.local_icon || state.local_icon || null, ai: { status: 'ok', ref: icon.ref, sha256: icon.sha256, endpoint: icon.endpoint, at: ts }, updated_at: ts };
    if (!ns.readme?.candidate || body.regenerateReadme === true) {
      try {
        const candidate = await generateReadmeCandidate({ title: wiki.name, description: typeof body.description === 'string' ? body.description : '', timeoutMs: 20000 });
        ns = { ...ns, readme: { status: 'candidate', candidate, adopted: false, adopted_text: '', generated_at: ts } };
      } catch { /* 候选失败保留旧 readme */ }
    }
    const upd = await update({ icon_ref: icon.ref, branding_state: ns });
    return json({ ok: true, wiki_id: wikiId, icon_ref: icon.ref, icon_data_url: await readIconDataUrl(dataDir, icon.ref), branding_state: parseBrandingState(upd?.branding_state) || ns });
  } catch (e) { return fail(e.code || 'branding_ai_failed', e.message); }
}

async function handleBrandingRun(ks, options, dataDir, request) {
  const body = await readBody(request);
  const wikiId = typeof body.wiki_id === 'string' ? body.wiki_id.trim() : '';
  if (!wikiId) return json({ ok: false, code: 'branding_wiki_required', error: 'branding_wiki_required: 需提供 wiki_id' }, 400);
  const wiki = await ks.call('/wiki/get', { team_id: 'local', wiki_id: wikiId });
  const state = parseBrandingState(wiki.branding_state);
  const update = (patch) => ks.call('/wiki/update-meta', { team_id: 'local', wiki_id: wikiId, ...patch });
  const mode = typeof body.mode === 'string' ? body.mode : 'ai';
  const ts = new Date().toISOString();
  if (mode === 'manual') {
    const ref = typeof body.icon_ref === 'string' ? body.icon_ref.trim() : '';
    if (!ref || ref.length > 300) return json({ ok: false, code: 'branding_icon_invalid', error: '手工图标引用无效' }, 400);
    const ns = { version: 1, ...state, stage: 'manual', source: 'manual', manual_icon: { ref, at: ts }, updated_at: ts };
    const upd = await update({ icon_ref: ref, branding_state: ns });
    return json({ ok: true, wiki_id: wikiId, icon_ref: ref, branding_state: parseBrandingState(upd?.branding_state) || ns });
  }
  if (mode === 'readme') {
    const text = typeof body.readme_text === 'string' && body.readme_text.trim()
      ? body.readme_text : await generateReadmeCandidate({ title: wiki.name, description: typeof body.description === 'string' ? body.description : '', timeoutMs: 20000 });
    const ns = { version: 1, ...state, readme: { ...(state.readme || {}), status: 'candidate', candidate: text, adopted: false, generated_at: ts }, updated_at: ts };
    const upd = await update({ branding_state: ns });
    return json({ ok: true, wiki_id: wikiId, readme_candidate: text, branding_state: parseBrandingState(upd?.branding_state) || ns });
  }
  let currentIcon = typeof wiki.icon_ref === 'string' ? wiki.icon_ref : '';
  let workingState = state;
  if (!currentIcon) {
    try {
      const icon = await generateLocalIcon({ dataDir, wikiId, title: wiki.name, seed: wikiId, timeoutMs: 30000 });
      currentIcon = icon.ref;
      workingState = { version: 1, ...state, stage: 'local_ready', source: 'local', local_icon: { ref: icon.ref, initials: icon.initials, color: icon.color, sha256: icon.sha256 }, updated_at: ts };
      await update({ icon_ref: currentIcon, branding_state: workingState });
    } catch (e) { return json({ ok: false, code: e.code || 'branding_local_failed', error: e.message }, 400); }
  }
  return runAiBranding(ks, options, dataDir, { wikiId, wiki, state, currentIcon, workingState, body, request, ts });
}

async function handleBrandingAcceptReadme(ks, request) {
  const body = await readBody(request);
  const wikiId = typeof body.wiki_id === 'string' ? body.wiki_id.trim() : '';
  if (!wikiId) return json({ ok: false, code: 'branding_wiki_required', error: 'branding_wiki_required: 需提供 wiki_id' }, 400);
  const wiki = await ks.call('/wiki/get', { team_id: 'local', wiki_id: wikiId });
  const state = parseBrandingState(wiki.branding_state);
  const ts = new Date().toISOString();
  if (body.action === 'discard') {
    const ns = { version: 1, ...state, readme: { ...(state.readme || {}), status: 'discarded', adopted: false, discarded_at: ts }, updated_at: ts };
    const upd = await ks.call('/wiki/update-meta', { team_id: 'local', wiki_id: wikiId, branding_state: ns });
    return json({ ok: true, wiki_id: wikiId, accepted: false, branding_state: parseBrandingState(upd?.branding_state) || ns });
  }
  const text = typeof body.text === 'string' && body.text.trim() ? body.text.trim() : String(state.readme?.candidate || '').trim();
  if (!text) return json({ ok: false, code: 'branding_readme_missing', error: '没有可采纳的说明候选' }, 400);
  if (text.length > 20000) return json({ ok: false, code: 'branding_readme_too_long', error: '说明候选过长（>20000）' }, 400);
  const manual = typeof wiki.summary === 'string' && wiki.summary.trim() !== '' && wiki.summary.trim() !== String(state.readme?.adopted_text || '').trim();
  if (manual && body.overwrite !== true) return json({ ok: false, code: 'branding_summary_exists', error: '已有手工说明，需明确 overwrite:true 才用采纳候选替换' }, 409);
  const ns = { version: 1, ...state, readme: { ...(state.readme || {}), status: 'adopted', candidate: text, adopted: true, adopted_text: text, adopted_at: ts }, updated_at: ts };
  const upd = await ks.call('/wiki/update-meta', { team_id: 'local', wiki_id: wikiId, summary: text, branding_state: ns });
  return json({ ok: true, wiki_id: wikiId, accepted: true, summary: upd?.summary ?? text, branding_state: parseBrandingState(upd?.branding_state) || ns });
}

function buildPatrolAndFeedbackRoutes(ks, options) {
  const patrolInFlight = new Set();
  let feedbackStore = null;
  let patrolSvc = null;
  let projStore = null;
  const getFb = () => (feedbackStore ??= createSearchFeedbackStore(ks.cfg.dataDir));
  const getPatrol = () => (patrolSvc ??= createPatrolService({ ks, config: { dataDir: ks.cfg?.dataDir } }));
  const getProj = () => (projStore ??= createProjectionStore({ dataDir: ks.cfg?.dataDir }));
  return [
    route('/patrol', guard(async (req) => {
      const body = await readBody(req);
      const wikiId = typeof body.wiki_id === 'string' ? body.wiki_id : '';
      if (!wikiId.trim()) return json({ ok: false, error: 'patrol_wiki_required: wiki_id 必填' }, 400);
      const list = await ks.call('/wiki/list', { team_id: 'local', limit: 100 });
      if (!(list.items ?? []).find((w) => w.wiki_id === wikiId)) return json({ ok: false, error: 'patrol_wiki_not_found' }, 404);
      if (patrolInFlight.has(wikiId)) return json({ ok: false, error: 'patrol_in_progress: 该库巡检进行中，稍后再试' }, 409);
      patrolInFlight.add(wikiId);
      try { return json({ ok: true, ...(await runKnowledgePatrol(ks, { wikiId, budget: body.budget, query: body.query })) }); }
      finally { patrolInFlight.delete(wikiId); }
    })),
    route('/patrol/candidates', guard(async (req) => {
      const b = await readBody(req).catch(() => ({}));
      const svc = getPatrol();
      return json(b.run === true
        ? svc.runPatrol({ relations: Array.isArray(b.relations) ? b.relations : [], nodeIds: Array.isArray(b.nodeIds) ? b.nodeIds : [], semanticKeys: b.semanticKeys && typeof b.semanticKeys === 'object' ? b.semanticKeys : {} })
        : svc.listCandidates({ status: typeof b.status === 'string' ? b.status : null }));
    })),
    route('/projections/preview', guard(async (req) => {
      const b = await readBody(req).catch(() => ({}));
      const store = getProj();
      return json(buildProjectionPreview(Array.isArray(b.sources) ? b.sources : [], { previousManifest: b.previousManifest ?? store.getManifest(), aliases: b.aliases && typeof b.aliases === 'object' ? b.aliases : {} }));
    })),
    route('/projections/activate', guard(async (req) => {
      const b = await readBody(req).catch(() => ({}));
      const store = getProj();
      const preview = b.preview ?? buildProjectionPreview(Array.isArray(b.sources) ? b.sources : [], { previousManifest: store.getManifest() });
      const res = await activateProjection(preview, { store, wiki: options?.projectionWiki ?? null, selectedPaths: Array.isArray(b.selectedPaths) ? b.selectedPaths : null, manualPaths: Array.isArray(b.manualPaths) ? b.manualPaths : [] });
      return json(res, res.ok ? 200 : 409);
    })),
    route('/feedback/issue', guard(async (req) => {
      const b = await readBody(req);
      return json({ ok: true, ...getFb().issueReceipt(typeof b.wiki_id === 'string' ? b.wiki_id : '', Array.isArray(b.results) ? b.results : []) });
    })),
    route('/feedback', guard(async (req) => {
      const b = await readBody(req);
      const out = getFb().submitFeedback(typeof b.receiptId === 'string' ? b.receiptId : '', {
        wikiId: typeof b.wiki_id === 'string' ? b.wiki_id : '', outcome: b.outcome, observation: b.observation,
        missing_knowledge: b.missing_knowledge, missing_sources: b.missing_sources, incorrect_relations: b.incorrect_relations, budget_failures: b.budget_failures,
      });
      return out.code === 'feedback_duplicate' ? json({ ok: false, error: 'feedback_duplicate: 该回执已提交过反馈', code: out.code }, 200) : json(out);
    })),
  ];
}

function buildVoteAndSnapshotRoutes(ks) {
  return [
    route('/votes', guard(async (req) => {
      const b = await readBody(req);
      const wikiId = voteWikiId(b);
      const principal = votePrincipal(b);
      if (b.vote === 'none') return json({ ok: true, ...(await ksCallMethod(ks, 'DELETE', '/votes', { wiki_id: wikiId, principal })) });
      if (b.vote !== 'up' && b.vote !== 'down') return json({ ok: false, error: "votes_value_invalid: vote 需为 'up' | 'down' | 'none'" }, 400);
      return json({ ok: true, ...(await ks.call('/votes', { wiki_id: wikiId, principal, vote: b.vote })) });
    })),
    route('/votes/mine', guard(async (req) => {
      const b = await readBody(req);
      const wikiId = voteWikiId(b);
      const data = await ksCallMethod(ks, 'GET', `/votes?wiki_id=${encodeURIComponent(wikiId)}&principal=${encodeURIComponent(votePrincipal(b))}`);
      return json({ ok: true, corpus_id: wikiId, vote: data.mine?.vote ?? null, updated_at: data.mine?.updated_at ?? null });
    })),
    route('/votes/summary', guard(async (req) => {
      const b = await readBody(req);
      const wikiId = voteWikiId(b);
      const data = await ksCallMethod(ks, 'GET', `/votes?wiki_id=${encodeURIComponent(wikiId)}&principal=${encodeURIComponent(votePrincipal(b))}`);
      return json({ ok: true, corpus_id: wikiId, up: data.up, down: data.down, score: data.score, note: '使用反馈，不代表权威或现行有效' });
    })),
    route('/legal-snapshot/import', guard(async (req) => {
      const b = await readBody(req);
      const dd = ks.cfg?.dataDir;
      if (b.sourceId && b.disable !== undefined) return json(setCatalogItemDisabled({ sourceId: String(b.sourceId), disable: b.disable !== false, reason: b.reason, dataDir: dd }));
      if (b.sourceId) {
        const res = importCatalogSnapshot({ sourceId: String(b.sourceId), snapshotPath: String(b.snapshotPath ?? ''), dataDir: dd });
        if (res.check === 'mismatch') return json({ ...res, error: res.display ?? '快照校验失配，拒绝引用' }, 409);
        if (res.check === 'missing') return json({ ...res, error: res.display ?? '快照缺件，拒绝引用' }, 404);
        return json(res);
      }
      try { return json(readSnapshot({ snapshotPath: String(b.snapshotPath ?? ''), sha256: String(b.sha256 ?? '') })); }
      catch (e) { if (e?.code === 'snapshot_hash_mismatch') return json({ ok: false, error: e.message, code: e.code }, 409); throw e; }
    })),
    route('/legal-snapshot/catalog', guard(async () => json(catalogSummary(undefined, catalogState(ks.cfg?.dataDir))))),
  ];
}

export function buildOpsRoutes({ ks, watch, options }) {
  const dataDir = () => ks.cfg?.dataDir || join(process.cwd(), '.knowledge-data');
  const watchRoute = (action) => guard(async (req) => {
    const body = await readBody(req).catch(() => ({}));
    if (action === 'report') return json(watch.report());
    if (action === 'coverage') return json(watch.coverage());
    if (body.configure) return json(await watch.configure({ watchlist: body.watchlist, feeds: body.feeds }));
    if (body.manual !== true) return json({ ok: false, error: 'regwatch_manual_required: 人控跑批须显式 manual:true（无自动调度器）' }, 400);
    return json(await watch.runWatchBatch({ manual: true, caseId: typeof body.caseId === 'string' ? body.caseId : undefined }));
  });
  return [
    ...buildPatrolAndFeedbackRoutes(ks, options),
    {
      path: `${BASE}/branding/status`, methods: ['GET', 'HEAD', 'POST'], requestBody: 'buffered',
      fetch: async (req) => {
        try {
          const body = req.method === 'POST' ? await readBody(req).catch(() => ({})) : Object.fromEntries(new URL(req.url).searchParams);
          return await handleBrandingStatus(ks, options, dataDir(), body);
        } catch (e) { return json({ ok: false, code: e.code || 'branding_status_failed', error: e.message }, e.ksStatus === 404 ? 404 : 400); }
      },
    },
    route('/branding/run', guard((req) => handleBrandingRun(ks, options, dataDir(), req))),
    route('/branding/accept-readme', guard((req) => handleBrandingAcceptReadme(ks, req))),
    ...buildVoteAndSnapshotRoutes(ks),
    route('/regulatory-watch/run', watchRoute('run')),
    route('/regulatory-watch/report', watchRoute('report')),
    route('/regulatory-watch/coverage', watchRoute('coverage')),
  ];
}
