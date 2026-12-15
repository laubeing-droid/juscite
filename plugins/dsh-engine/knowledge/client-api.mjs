/**
 * 知识库壳 UI 出线面（#121 批6；壳 client bundle 的后端通道）。
 *
 * 六条 G2 connection 路由（ctx.connection.fetch.register → /v1/dsh/plugin-api
 * 表尾分派，#122 步3 既有链；ks-host.mjs 头注钉定「对外服务面走 G2 plugin-api
 * 分派不直连端口」）：壳 client bundle（client/knowledge-client.js）经壳 IPC
 * 代理（window.dsGui.runtimeRequest → runtime HTTP）打到本面，本面 1:1 代理
 * KS HTTP（同 tools.mjs 六工具语义，同一 KsHost 实例——不含任何第二 KS 通道）。
 *
 * 路由形状按池内既有惯例（cases/docs/skills/workspace index.js apiRoute 同款）：
 * path=/api/juscite-knowledge/*、methods 闭集 ['POST']、requestBody='buffered'
 * （JSON 总量上限=宿主既有面）、handler(request: Request) → Response(json)。
 * 错误统一 {ok:false, error} 400 具名回带（KS 具名错误原文透传：模型/壳可见
 * fail-closed 同语义，不静默降级）。
 *
 * 零路由表回归：全部挂 G2 柜台，I-1 真表仅 /v1/dsh/plugin-api/* 一条既有
 * catch-all（http-server.ts 批4-01/#122 具名位），本文件零新增宿主路由。
 *
 * @module @juscite/dsh-knowledge/client-api
 */

import { businessRequest } from './materials-owner.mjs';
import { retrieve, retrievalStatus } from './retrieval-state.mjs';
import { KS_SERVICE_ID } from './ks-host.mjs';
import { runKnowledgePatrol } from './patrol.mjs';
import { createSearchFeedbackStore } from './search-feedback.mjs';
import { readSnapshot, importCatalogSnapshot, setCatalogItemDisabled, catalogSummary, catalogState } from './legal-snapshot.mjs';
import { buildQueryReceipt, verifyQueryReceipt } from './receipts.mjs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = '/api/juscite-knowledge';

/** 池内 json 同款（路由状态映射用；no-store 防 UI 陈旧读）。 */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** 池内 apiRoute catch 同款：KS 具名错误原文透传（knowledge_unreachable:* /
 * ks_http_NNN:*），400 + {ok:false,error}，不静默降级。 */
const guard = (handler) => async (request) => {
  try {
    return await handler(request);
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400);
  }
};

/** JSON 体读面（buffered 分派臂已解析重建 Request body；非 JSON = 具名 400）。 */
async function readBody(request) {
  let parsed = null;
  try {
    parsed = await request.json();
  } catch {
    throw new Error('knowledge_client_api: request body must be JSON');
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('knowledge_client_api: request body must be a JSON object');
  return parsed;
}

/**
 * 构造六条 G2 路由（index.js apply 内逐条 ctx.effect(() =>
 * ctx.connection.fetch.register(route))——disposer 即退役，宿主 disposeAll
 * /挂载失败回滚统一消费）。ks = 与六工具同一个 KsHost 实例（index.js 闭包）。
 * @param {import('./ks-host.mjs').KsHost} ks KS sidecar 托管柄。
 * @returns {Array<{path: string, methods: string[], requestBody: 'buffered', fetch: (request: Request) => Promise<Response>}>}
 */
import {library} from './qa/groups.js';
import {locateWiki} from './tools.mjs';
export function knowledgeClientRoutes(ks, materials, qa, receipts, sources, research, ima, watch) {
  /** 上传（≤10 文件/批，KS raw/write 服务上限同款）：raw/write + ingest 一次触发。 */
  const upload = guard(async (request) => {
    const body = await readBody(request);
    const files = Array.isArray(body.files) ? body.files : [];
    if (files.length === 0) return json({ ok: false, error: 'knowledge_client_api: files 需为非空数组' }, 400);
    if (files.length > 10) return json({ ok: false, error: `knowledge_client_api: 单批 ≤10 文件（got ${files.length}）；请分批` }, 400);
    const wikiId = await ks.ensureWiki(typeof body.wiki_id === 'string' ? body.wiki_id : undefined);
    await ks.call('/wiki/raw/write', {
      team_id: 'local',
      wiki_id: wikiId,
      files: files.map((f) => ({
        filename: String(f?.filename ?? ''),
        content: String(f?.content ?? ''),
        encoding: f?.encoding === 'base64' ? 'base64' : 'utf8',
      })),
    });
    const queued = await ks.call('/wiki/ingest', { team_id: 'local', wiki_id: wikiId });
    return json({
      ok: true,
      wiki_id: wikiId,
      uploaded: files.length,
      files: files.map((f) => ({ filename: String(f?.filename ?? ''), ok: true })),
      status: queued.status ?? null,
      queued: queued.queued === true,
      note: '蒸馏为异步任务：status 路由轮询 wiki.status=ready 后可检索。',
    });
  });

  /** BM25 + 图多跳检索（语义同 knowledge_search 工具）。P05-W50 追加：就绪
   * 结果附 receipt 三件分区（不重算 tools 侧已附面）；body.receipt 在场=旧回
   * 执按当前计划/来源现状复验（receipt_verification，stale=查询或来源已变）。 */
  const search = guard(async request => {
    const body=await readBody(request);
    const result=await retrieve(ks,body);
    const code=result.state==='ks_unavailable'?503:result.error?400:200;
    const payload={ok:code===200,...result,source_kind:'wiki_summary',meta:{state:result.state}};
    if(result.state==='ready'||result.state==='ready_no_hits'){
      try{
        const plan={query:result.query??String(body.query),wiki_id:result.wiki_id??null,limit:body.limit??20,hop:body.hop??0,scope:'wiki'};
        payload.receipt=await buildQueryReceipt(ks,{plan,hits:result.results,scope:'wiki',wikiId:result.wiki_id});
        if(body.receipt&&typeof body.receipt==='object')payload.receipt_verification=await verifyQueryReceipt(ks,body.receipt,{plan});
      }catch{ /* 回执构建失败不阻塞检索主结果 */ }
    }
    return json(payload,code);
  });
  const diagnostic=mode=>guard(async request=>{
    const result=await retrieve(ks,await readBody(request),mode);
    const valid=result.state!=='invalid_query';
    return json({ok:valid,...result},valid?200:400);
  });

  /** 读 wiki 页全文（语义同 knowledge_read_page 工具；refs=search 结果 path）。 */
  const pagesRead = guard(async (request) => {
    const body = await readBody(request);
    const refs = Array.isArray(body.refs) ? body.refs.map(String) : [];
    if (refs.length === 0) return json({ ok: false, error: 'knowledge_client_api: refs 需为非空字符串数组' }, 400);
    const wikiId = await locateWiki(ks, body.wiki_id);
    const data = await ks.call('/wiki/page/read', { team_id: 'local', wiki_id: wikiId, refs });
    return json({ ok: true, wiki_id: wikiId, count: data.items?.length ?? 0, items: data.items ?? [] });
  });

  /** 列页面清单（语义同 knowledge_list_pages 工具）。 */
  const pagesList = guard(async (request) => {
    const body = await readBody(request);
    const wikiId = await locateWiki(ks, body.wiki_id);
    const data = await ks.call('/wiki/page/ls', { team_id: 'local', wiki_id: wikiId });
    return json({ ok: true, wiki_id: wikiId, count: data.items?.length ?? 0, items: data.items ?? [] });
  });

  /** 读原始源文件（[来源 N] 跳转原文面；语义同 KS /wiki/raw/read）。 */
  const rawRead = guard(async (request) => {
    const body = await readBody(request);
    const filenames = Array.isArray(body.filenames) ? body.filenames.map(String) : [];
    if (filenames.length === 0) return json({ ok: false, error: 'knowledge_client_api: filenames 需为非空字符串数组' }, 400);
    const wikiId = await locateWiki(ks, body.wiki_id);
    const data = await ks.call('/wiki/raw/read', { team_id: 'local', wiki_id: wikiId, filenames });
    return json({ ok: true, wiki_id: wikiId, count: data.items?.length ?? 0, items: data.items ?? [] });
  });

  /** KS 存活/库状态/摄取进度（语义同 knowledge_status 工具）。 */
  const status = guard(async request=>{
    const body=await readBody(request).catch(()=>({}));
    const result=await retrievalStatus(ks,body.wiki_id);
    return json({ok:result.state!=='invalid_query',...result},result.state==='invalid_query'?400:200);
  });

  const route = (suffix, handler) => ({
    path: `${BASE}${suffix}`,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: handler,
  });

  // ---- P12-W19 追加面（A1315 巡检 / A0859 反馈回执；均沿用同款 route/guard/readBody/json）----

  /** 巡检进行中并发表（单 runtime 进程内）：同库重复提交具名 409，不做队列不做后台。 */
  const patrolInFlight = new Set();
  /** 插件私有反馈存储懒建（A0859：dataDir 下 feedback.db 单文件，非第二正文库）。 */
  let feedbackStore = null;
  const getFeedbackStore = () => {
    if (!feedbackStore) feedbackStore = createSearchFeedbackStore(ks.cfg.dataDir);
    return feedbackStore;
  };

  /** 按需只读巡检（A1315）：wiki_id 必填且必须已登记——禁用 ensureWiki 兜底建库
   * （它会 create），先经 /wiki/list 核库存在且可访问，不存在回具名 404。 */
  const patrol = guard(async (request) => {
    const body = await readBody(request);
    const wikiId = typeof body.wiki_id === 'string' ? body.wiki_id : '';
    if (wikiId.trim() === '') return json({ ok: false, error: 'patrol_wiki_required: wiki_id 必填' }, 400);
    const list = await ks.call('/wiki/list', { team_id: 'local', limit: 100 });
    const row = (list.items ?? []).find((w) => w.wiki_id === wikiId);
    if (!row) return json({ ok: false, error: 'patrol_wiki_not_found' }, 404);
    if (patrolInFlight.has(wikiId)) return json({ ok: false, error: 'patrol_in_progress: 该库巡检进行中，稍后再试' }, 409);
    patrolInFlight.add(wikiId);
    try {
      const result = await runKnowledgePatrol(ks, { wikiId, budget: body.budget, query: body.query });
      return json({ ok: true, ...result });
    } finally {
      patrolInFlight.delete(wikiId);
    }
  });

  /** 搜索回执签发（A0859）：对最近一次 /search 的 results 引用签发有界可过期 opaque
   * 回执（只存作用域指纹与有序页引用，不存 query/正文）；无结果不签发。 */
  const feedbackIssue = guard(async (request) => {
    const body = await readBody(request);
    const store = getFeedbackStore();
    const receipt = store.issueReceipt(
      typeof body.wiki_id === 'string' ? body.wiki_id : '',
      Array.isArray(body.results) ? body.results : [],
    );
    return json({ ok: true, ...receipt });
  });

  /** 六维反馈提交（A0859）：按回执校验存在/未过期/库一致/字段帽；重复提交返回
   * feedback_duplicate（幂等，HTTP 200 + ok:false，不重复落库）。反馈只供人审。 */
  const feedbackSubmit = guard(async (request) => {
    const body = await readBody(request);
    const store = getFeedbackStore();
    const outcome = store.submitFeedback(typeof body.receiptId === 'string' ? body.receiptId : '', {
      wikiId: typeof body.wiki_id === 'string' ? body.wiki_id : '',
      outcome: body.outcome,
      observation: body.observation,
      missing_knowledge: body.missing_knowledge,
      missing_sources: body.missing_sources,
      incorrect_relations: body.incorrect_relations,
      budget_failures: body.budget_failures,
    });
    if (outcome.code === 'feedback_duplicate') {
      return json({ ok: false, error: 'feedback_duplicate: 该回执已提交过反馈', code: outcome.code }, 200);
    }
    return json(outcome);
  });

  // ---- P14-W71 追加面（A0451 语料库投票；沿用同款 route/guard/readBody/json）----

  const KS_LOOPBACK_TIMEOUT_MS = 120_000;
  /** KS 回环 GET/DELETE（ks.call 只发 POST；撤票 DELETE /votes、读合计 GET /votes
   * 需要另两个方法）。错误语义与 ks.call 同表：不可达=knowledge_unreachable 具名，
   * KS 具名错误=ks_http_NNN 原文透传（fail-closed 不静默降级）。 */
  const ksCallMethod = async (method, path, body) => {
    if (!ks.ready || !ks.child) {
      throw new Error(`knowledge_unreachable: ${ks.deadReason ?? 'sidecar not ready'} (port=${ks.port})`);
    }
    let res;
    try {
      res = await fetch(`http://127.0.0.1:${ks.port}/v3${path}`, {
        method,
        headers: { 'content-type': 'application/json', 'x-tdai-service-id': KS_SERVICE_ID },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(KS_LOOPBACK_TIMEOUT_MS),
        redirect: 'error',
      });
    } catch (err) {
      throw new Error(`knowledge_unreachable: loopback ${method} failed: ${String(err?.message ?? err)}`);
    }
    let envelope = null;
    try { envelope = await res.json(); } catch { /* 非 JSON → 走状态码分支 */ }
    if (!res.ok || !envelope || envelope.code !== 0) {
      throw new Error(`ks_http_${envelope?.code ?? res.status}: ${envelope?.message ?? `http ${res.status}`}`);
    }
    return envelope.data;
  };

  /** 投票人身份（A0451 每 principal 每库一票）。多人 principal/read 子能力
   * （P14-W03）未接通的降级形态：缺省本机单一身份 'local'，与 KS_TEAM_ID 同源；
   * 个人评价与公共合计分开——principal 不进合计展示面。 */
  const votePrincipal = (body) => (typeof body.principal === 'string' && body.principal.trim() ? body.principal.trim() : 'local');

  const voteWikiId = (body) => {
    const wikiId = typeof body.wiki_id === 'string' ? body.wiki_id : '';
    if (wikiId.trim() === '') throw new Error('votes_wiki_required: wiki_id 必填');
    return wikiId;
  };

  /** 库投票（vote='up'|'down' 幂等改票 → KS POST /votes；vote='none' 撤票 →
   * KS DELETE /votes）。创建者自投/无权库由 KS 具名 403/404 原文透传。 */
  const votes = guard(async (request) => {
    const body = await readBody(request);
    const wikiId = voteWikiId(body);
    const principal = votePrincipal(body);
    if (body.vote === 'none') {
      const data = await ksCallMethod('DELETE', '/votes', { wiki_id: wikiId, principal });
      return json({ ok: true, ...data });
    }
    if (body.vote !== 'up' && body.vote !== 'down') {
      return json({ ok: false, error: "votes_value_invalid: vote 需为 'up' | 'down' | 'none'" }, 400);
    }
    const data = await ks.call('/votes', { wiki_id: wikiId, principal, vote: body.vote });
    return json({ ok: true, ...data });
  });

  /** 本人票态（KS GET /votes 的 mine 子集；个人票不进公共合计面）。 */
  const votesMine = guard(async (request) => {
    const body = await readBody(request);
    const wikiId = voteWikiId(body);
    const principal = votePrincipal(body);
    const data = await ksCallMethod('GET', `/votes?wiki_id=${encodeURIComponent(wikiId)}&principal=${encodeURIComponent(principal)}`);
    return json({ ok: true, corpus_id: wikiId, vote: data.mine?.vote ?? null, updated_at: data.mine?.updated_at ?? null });
  });

  /** 他人合计（KS GET /votes 的 up/down/score 子集）。高票只是使用反馈，
   * 不解释为权威或现行有效——回带固定 note，壳 UI 原样展示。 */
  const votesSummary = guard(async (request) => {
    const body = await readBody(request);
    const wikiId = voteWikiId(body);
    const principal = votePrincipal(body);
    const data = await ksCallMethod('GET', `/votes?wiki_id=${encodeURIComponent(wikiId)}&principal=${encodeURIComponent(principal)}`);
    return json({ ok: true, corpus_id: wikiId, up: data.up, down: data.down, score: data.score, note: '使用反馈，不代表权威或现行有效' });
  });

  // ---- P05-W50 追加面（A0208/A0202 快照导入 · A0326 法规增量；沿用同款 route/guard/readBody/json）----

  /** 法源快照导入：body {snapshotPath, sha256} 直接校验切分，或 {sourceId,
   * snapshotPath} 走随包事实索引逐件校验（失配/缺件停引并显示未核状态）；
   * {sourceId, disable} 停用/恢复。目录状态在知识数据目录，不收外部目录路径
   * （fail-closed：只认随包事实索引）。 */
  const snapshotImport = guard(async request => {
    const body = await readBody(request);
    const dataDir = ks.cfg?.dataDir;
    if (body.sourceId && body.disable !== undefined) return json(setCatalogItemDisabled({ sourceId: String(body.sourceId), disable: body.disable !== false, reason: body.reason, dataDir }));
    if (body.sourceId) {
      const result = importCatalogSnapshot({ sourceId: String(body.sourceId), snapshotPath: String(body.snapshotPath ?? ''), dataDir });
      // 原验收：来源逐份 SHA-256 校验，失配即 409 拒绝使用（缺件 404；均 fail-closed 不可引用）
      if (result.check === 'mismatch') return json({ ...result, error: result.display ?? '快照校验失配，拒绝引用' }, 409);
      if (result.check === 'missing') return json({ ...result, error: result.display ?? '快照缺件，拒绝引用' }, 404);
      return json(result);
    }
    try {
      return json(readSnapshot({ snapshotPath: String(body.snapshotPath ?? ''), sha256: String(body.sha256 ?? '') }));
    } catch (error) {
      if (error?.code === 'snapshot_hash_mismatch') return json({ ok: false, error: error.message, code: error.code }, 409);
      throw error;
    }
  });

  /** 目录逐项引用状态总览（资产页展示面）。 */
  const snapshotCatalog = guard(async () => json(catalogSummary(undefined, catalogState(ks.cfg?.dataDir))));

  /** 法规增量人控面：run=立即跑批（manual 必填）；report=历次运行+条目；
   * coverage=覆盖缺口；configure=true 配置 watchlist/feeds（新源真实探测）。
   * 无调度器。 */
  const watchRoute = (action) => guard(async request => {
    const body = await readBody(request).catch(() => ({}));
    if (action === 'report') return json(watch.report());
    if (action === 'coverage') return json(watch.coverage());
    if (body.configure) return json(await watch.configure({ watchlist: body.watchlist, feeds: body.feeds }));
    if (body.manual !== true) return json({ ok: false, error: 'regwatch_manual_required: 人控跑批须显式 manual:true（无自动调度器）' }, 400);
    return json(await watch.runWatchBatch({ manual: true, caseId: typeof body.caseId === 'string' ? body.caseId : undefined }));
  });

  const materialRoute = (handler, enforceOrigin=false) => async request => {
    try {
      const body = await readBody(request);
      if(enforceOrigin&&request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin)
        return json({ok:false,error:'origin_rejected'},403);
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
  return [
    ...(ima ? [route('/ima/sources',materialRoute(ima.sources,true)),route('/ima/research',materialRoute(ima.research,true))] : []),
    ...(research ? ['start','status','cancel','resume','report'].map(action=>
      route('/research/'+action,materialRoute((input,hook)=>research.run(action,input,hook),true))) : []),
    ...(sources ? [route('/sources',materialRoute(sources.run,true))] : []),
    ...(qa ? [
      route('/qa',materialRoute(qa,true)),
      route('/citations/detail',materialRoute((input,hook)=>qa({...input,action:'detail'},hook),true)),
      route('/groups',materialRoute((input,hook)=>library(ks,input,hook),true)),
      route('/groups/members',materialRoute((input,hook)=>library(ks,input,hook,'members'),true)),
      route('/groups/search',materialRoute((input,hook)=>library(ks,input,hook,'search'),true))
    ] : []),
    ...(materials ? [
      route('/materials/calr',materialRoute(async (body,hook)=>{
        let tenant='local';
        if(process.env.JUSCITE_TEAM_MODE==='1'){
          const url=new URL('/v1/dsh/plugin-api/api/juscite-workspace/team/prefs',process.env.JUSCITE_RUNTIME_URL);
          if(url.protocol!=='http:' || url.hostname!=='127.0.0.1')throw new Error('calr_owner_unavailable');
          const headers={cookie:hook.headers.get('cookie')||''};
          if(process.env.JUSCITE_RUNTIME_TOKEN)headers.authorization='Bearer '+process.env.JUSCITE_RUNTIME_TOKEN;
          const response=await fetch(url,{headers,redirect:'error',signal:hook.signal});
          const prefs=await response.json();
          if(!response.ok||!prefs.ok||!prefs.organizationId||!prefs.principalId||!['owner','admin'].includes(prefs.role))
            throw new Error('calr_owner_unavailable');
          tenant='org:'+prefs.organizationId;
        }
        return materials.calr(body,{tenant,signal:hook.signal});
      })),
      route('/materials/search', materialRoute((body, hook) => materials.search(body, hook))),
      route('/materials/source-page', materialRoute((body, hook) => materials.readSourcePage(body, hook))),
      route('/embedding/dense', materialRoute(async ({ texts }, hook) => {
        const { modelId, dimensions, rows, durationMs } = await materials.encode({ texts, kind: 'dense' }, hook);
        return { modelId, dimensions, vectors: rows.map(row => row.dense), durationMs };
      })),
    ] : []),
    {
      path: `${BASE}/backup-scope`, methods: ['GET', 'HEAD'], requestBody: 'buffered',
      fetch: async () => {
        // Match the existing KS child cwd and its expandHome path semantics.
        const absolute = value => resolve(fileURLToPath(new URL('./ks/', import.meta.url)),
          value.startsWith('~/') || value.startsWith('~\\') ? join(homedir(), value.slice(2)) : value);
        return json({ ok: true, dataDir: absolute(ks.cfg.dataDir), dbPath: absolute(ks.cfg.dbPath),
          privateDirectories: [absolute(process.env.KNOWLEDGE_SSH_KEY_DIR || join(ks.cfg.dataDir, 'ssh-keys'))],
          credentialTables: ['knowledge_source_credential', 'llm_binding'], nestedDatabaseNames: ['index.db'],
          pid: (await ks.probe()).pid });
      },
    },
    route('/authority-source', guard(async request => {
      const {caseId,ids} = await readBody(request)
      if (typeof caseId !== 'string' || !caseId.trim() || !Array.isArray(ids) || !ids.length || ids.length > 2 ||
          ids.some(id => typeof id !== 'string' || !/^ev_[0-9a-f-]{36}$/.test(id))) throw new Error('authority_source_invalid')
      const url = new URL('/v1/dsh/plugin-api/api/juscite-cases/evidence',process.env.JUSCITE_RUNTIME_URL)
      if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('authority_loopback_required')
      url.searchParams.set('caseId',caseId)
      const headers = {cookie:request.headers.get('cookie') || ''}
      if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = 'Bearer '+process.env.JUSCITE_RUNTIME_TOKEN
      const response = await fetch(url,{headers,redirect:'error',signal:request.signal})
      if (!response.ok) throw new Error('authority_source_unavailable')
      const {evidence} = await response.json()
      const files = ids.map(id => {
        const row = evidence.find(r => r.id === id && r.caseId === caseId)
        if (!row || !/^authority:(?:usc-\d+:[\da-z-]+@\d+\/\d+|cfr-\d+:\d+\.[\da-z-]+@\d{4}-\d\d-\d\d|fedreg:\d+\.\d+@\d{4}-\d+)$/i.test(row.tag))
          throw new Error('authority_source_mismatch')
        return {filename:id+'.txt',encoding:'utf8',content:JSON.stringify({
          originalId:id,caseId,source:row.tag,sha256:row.sha256,status:'unknown',verified:false,
        })}
      })
      const wiki_id = await ks.ensureWiki()
      await ks.call('/wiki/raw/write',{team_id:'local',wiki_id,files})
      return json({ok:true,ids,wiki_id,ingested:false})
    })),
    route('/extract',guard(async request=>{
      const {caseId,requestId,materialId}=await readBody(request)
      const path='/v1/dsh/plugin-api/api/juscite-workspace/extract?'+new URLSearchParams({mode:'structured',caseId,requestId,materialId})
      return json(await businessRequest(path,undefined,request.headers,request.signal))
    })),
    route('/extract/cancel',guard(async request=>{
      const {caseId,requestId}=await readBody(request)
      return json(await businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/extract/cancel',{caseId,requestId},request.headers,request.signal))
    })),
    route('/upload', upload),
    route('/search', search),
    route('/diagnostics/retrieve',diagnostic('retrieve')),
    route('/diagnostics/compare',diagnostic('compare')),
    route('/pages/read', pagesRead),
    route('/pages/list', pagesList),
    route('/raw/read', rawRead),
    route('/status', status),
    ...['capsules/compile','capsules/verify','receipts/register','receipts/list','receipts/show','receipts/verify'].map(action=>
      route('/'+action,guard(async request=>{
        if(request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin)
          return json({ok:false,error:'origin_rejected'},403)
        const result=await receipts.run(action,await readBody(request),{headers:request.headers,signal:request.signal})
        return json({ok:true,...result})
      }))),
    route('/patrol', patrol),
    route('/feedback/issue', feedbackIssue),
    route('/feedback', feedbackSubmit),
    route('/votes', votes),
    route('/votes/mine', votesMine),
    route('/votes/summary', votesSummary),
    route('/legal-snapshot/import', snapshotImport),
    route('/legal-snapshot/catalog', snapshotCatalog),
    route('/regulatory-watch/run', watchRoute('run')),
    route('/regulatory-watch/report', watchRoute('report')),
    route('/regulatory-watch/coverage', watchRoute('coverage')),
  ];
}
