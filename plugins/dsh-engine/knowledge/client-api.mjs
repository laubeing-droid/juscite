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
import { runKnowledgePatrol, createPatrolService } from './patrol.mjs';
import { buildProjectionPreview, activateProjection, createProjectionStore } from './projections.mjs';
import { createSearchFeedbackStore } from './search-feedback.mjs';
import { readSnapshot, importCatalogSnapshot, setCatalogItemDisabled, catalogSummary, catalogState } from './legal-snapshot.mjs';
import { buildQueryReceipt, verifyQueryReceipt } from './receipts.mjs';
import { generateLocalIcon, generateAiIcon, generateReadmeCandidate, parseBrandingState } from './branding.mjs';
import { createSourceHistoryService } from './source-history.mjs';
import { readArticle, proposeCitation, applyEdit } from './corpus-article.mjs';
import { registerIngestionSource, listIngestionSources, setSourceActive, listIngestionJobs, retryIngestionJob } from './materials.mjs';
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
export function knowledgeClientRoutes(ks, materials, qa, receipts, sources, research, ima, watch, options = {}) {
  /** 上传（≤10 文件/批，KS raw/write 服务上限同款）：raw/write + ingest 一次触发。 */
  const upload = guard(async (request) => {
    const body = await readBody(request);
    const files = Array.isArray(body.files) ? body.files : [];
    if (files.length === 0) return json({ ok: false, error: 'knowledge_client_api: files 需为非空数组' }, 400);
    if (files.length > 10) return json({ ok: false, error: `knowledge_client_api: 单批 ≤10 文件（got ${files.length}）；请分批` }, 400);
    const wikiId = await ks.ensureWiki(typeof body.wiki_id === 'string' ? body.wiki_id : undefined);
    // P12-W20 (A0258): register immutable source version snapshots BEFORE /wiki/raw/write.
    const registeredRevisions = [];
    try {
      const historySvc = getSourceHistory();
      for (const f of files) {
        const fname = String(f?.filename ?? '');
        const enc = f?.encoding === 'base64' ? 'base64' : 'utf8';
        const rawBytes = Buffer.from(String(f?.content ?? ''), enc);
        if (fname) {
          const rec = historySvc.registerSourceVersion(wikiId, fname, rawBytes, {
            renamedFrom: body.renamed_from || undefined,
            movedFrom: body.moved_from || undefined,
            originId: body.origin_id || undefined,
            caseId: body.case_id || undefined,
            pendingReview: body.pending_review === true,
          });
          registeredRevisions.push(rec);
          if (!rec.idempotent && rec.status === 'active') {
            await ks.call('/memberships/sync-latest', {
              doc_id: rec.sourceKey,
              source_key: rec.sourceKey,
              filename: rec.filename,
              revision: rec.sourceRevision,
              content_hash: rec.contentHash,
            }).catch(() => {});
          }
        }
      }
    } catch { /* 源版本登记异常不阻塞既有上传主流程 */ }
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
      ...(registeredRevisions.length > 0 ? { revisions: registeredRevisions } : {}),
      status: queued.status ?? null,
      queued: queued.queued === true,
      note: '蒸馏为异步任务：status 路由轮询 wiki.status=ready 后可检索。',
    });
  });

  /** BM25 + 图多跳检索（语义同 knowledge_search 工具）。P05-W50 追加：就绪
   * 结果附 receipt 三件分区（不重算 tools 侧已附面）；body.receipt 在场=旧回
   * 执按当前计划/来源现状复验（receipt_verification，stale=查询或来源已变）。 */
  const search = guard(async (request) => {
    const body=await readBody(request);
    // P14-W03: team document ACL filter (fail-closed when team mode active or cookie sent and auth unreachable).
    let authorizedSet=null;
    const teamMode=process.env.JUSCITE_TEAM_MODE==='1';
    const cookie=request.headers.get('cookie')??'';
    if(teamMode||cookie){
      const base=String(process.env.JUSCITE_RUNTIME_URL??'').trim();
      if(teamMode&&(!cookie||!base)){
        return json({ok:false,code:'no_permission',error:'团队模式下需要有效登录凭据与授权服务'},403);
      }
      if(base){
        try{
          const headers={'content-type':'application/json'};
          if(cookie)headers.cookie=cookie;
          const token=String(process.env.JUSCITE_RUNTIME_TOKEN??'').trim();
          if(token)headers.authorization=`Bearer ${token}`;
          const res=await fetch(`${base}/v1/dsh/plugin-api/api/juscite-workspace/team/authorize`,{
            method:'POST',
            headers,
            body:JSON.stringify({kind:'document',action:'list',documentIds:Array.isArray(body?.filter?.documentIds)?body.filter.documentIds:undefined}),
            signal:AbortSignal.timeout(5000),
          });
          const data=await res.json().catch(()=>({}));
          if(res.status===404&&data?.code==='team_not_configured'&&!teamMode){
            authorizedSet=null;
          }else if(!res.ok||!Array.isArray(data?.authorizedResourceIds)){
            return json({ok:false,code:String(data?.code??'team_authorize_unavailable'),error:'无法确认团队授权，拒绝检索'},403);
          }else{
            const ids=data.authorizedResourceIds.map(String);
            authorizedSet=new Set(ids);
            body.filter={...(body.filter&&typeof body.filter==='object'?body.filter:{}),documentIds:ids};
            if(ids.length===0){
              return json({ok:true,state:'ready_no_hits',query:typeof body.query==='string'?body.query.trim():'',wiki_id:body.wiki_id??null,count:0,results:[],links:[],source_kind:'wiki_summary',meta:{state:'ready_no_hits'}},200);
            }
          }
        }catch{
          return json({ok:false,code:'team_authorize_unavailable',error:'团队授权超时或不可达，拒绝检索'},403);
        }
      }
    }
    const result=await retrieve(ks,body);
    if(authorizedSet&&Array.isArray(result.results)){
      result.results=result.results.filter(hit=>{
        const id=hit?.documentId??hit?.document_id??hit?.resourceId??hit?.case_id;
        return id===undefined?false:authorizedSet.has(String(id));
      });
      result.count=result.results.length;
      if(result.state==='ready'&&result.results.length===0)result.state='ready_no_hits';
    }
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

  // P13-W44 (U0250/U0254): 巡检候选与派生页投影预览/人手激活（同库 knowledge.db）
  let patrolSvc = null;
  const getPatrolService = () => {
    if (!patrolSvc) patrolSvc = createPatrolService({ ks, config: { dataDir: ks.cfg?.dataDir } });
    return patrolSvc;
  };
  let projectionStore = null;
  const getProjectionStore = () => {
    if (!projectionStore) projectionStore = createProjectionStore({ dataDir: ks.cfg?.dataDir });
    return projectionStore;
  };
  const patrolCandidates = guard(async (request) => {
    const body = await readBody(request).catch(() => ({}));
    const svc = getPatrolService();
    if (body.run === true) {
      return json(svc.runPatrol({
        relations: Array.isArray(body.relations) ? body.relations : [],
        nodeIds: Array.isArray(body.nodeIds) ? body.nodeIds : [],
        semanticKeys: body.semanticKeys && typeof body.semanticKeys === 'object' ? body.semanticKeys : {},
      }));
    }
    return json(svc.listCandidates({ status: typeof body.status === 'string' ? body.status : null }));
  });
  const projectionsPreview = guard(async (request) => {
    const body = await readBody(request).catch(() => ({}));
    const store = getProjectionStore();
    const prev = body.previousManifest ?? store.getManifest();
    return json(buildProjectionPreview(Array.isArray(body.sources) ? body.sources : [], {
      previousManifest: prev,
      aliases: body.aliases && typeof body.aliases === 'object' ? body.aliases : {},
    }));
  });
  const projectionsActivate = guard(async (request) => {
    const body = await readBody(request).catch(() => ({}));
    const store = getProjectionStore();
    const preview = body.preview ?? buildProjectionPreview(Array.isArray(body.sources) ? body.sources : [], { previousManifest: store.getManifest() });
    const res = await activateProjection(preview, {
      store,
      wiki: options?.projectionWiki ?? null,
      selectedPaths: Array.isArray(body.selectedPaths) ? body.selectedPaths : null,
      manualPaths: Array.isArray(body.manualPaths) ? body.manualPaths : [],
    });
    return json(res, res.ok ? 200 : 409);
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
  // ---- P09-W06 追加面（A0450 语料库自动品牌：本地图标/说明候选 + AI 美化 + 人工采纳）----
  const brandingDataDir = () => ks.cfg?.dataDir || join(process.cwd(), '.knowledge-data');
  const brandingWikiGet = (wikiId) => ks.call('/wiki/get', { team_id: 'local', wiki_id: wikiId });
  const brandingWikiUpdate = (wikiId, patch) => ks.call('/wiki/update-meta', { team_id: 'local', wiki_id: wikiId, ...patch });
  const isLoopbackHost = (hostname) => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(String(hostname || '').toLowerCase());
  const aiConfigFrom = (body = {}) => {
    const llm = ks.cfg?.llm || {};
    const image = body?.image && typeof body.image === 'object' ? body.image : {};
    const input = options?.aiImage && typeof options.aiImage === 'object' ? options.aiImage : {};
    const apiKey = String(image.apiKey ?? image.api_key ?? input.apiKey ?? input.api_key ?? llm.apiKey ?? process.env.JUSCITE_IMAGE_API_KEY ?? process.env.OPENAI_API_KEY ?? '').trim();
    const baseUrl = String(image.baseUrl ?? image.base_url ?? input.baseUrl ?? input.base_url ?? llm.baseUrl ?? process.env.JUSCITE_IMAGE_BASE_URL ?? '').trim();
    const endpoint = String(image.endpoint ?? input.endpoint ?? (baseUrl ? baseUrl.replace(/\/+$/, '') + '/images/generations' : '')).trim();
    const model = String(image.model ?? input.model ?? llm.imageModel ?? process.env.JUSCITE_IMAGE_MODEL ?? 'gpt-image-1');
    let host = '';
    try { host = endpoint ? new URL(endpoint).hostname : '' } catch { host = ''; }
    return { apiKey, baseUrl, endpoint, model, host };
  };
  const readIconDataUrl = async (iconRef) => {
    if (!iconRef) return null;
    try {
      const { readFile } = await import('node:fs/promises');
      const bytes = await readFile(join(brandingDataDir(), String(iconRef)));
      const svg = /\.svg$/i.test(String(iconRef));
      return `data:image/${svg ? 'svg+xml' : 'png'};base64,${bytes.toString('base64')}`;
    } catch { return null; }
  };
  const brandingFailureState = (state, iconRef, code, message, timestamp, extra = {}) => ({
    version: 1, ...state, stage: code === 'branding_cancelled' ? 'ai_cancelled' : 'ai_failed',
    icon_ref: iconRef || state.icon_ref || null,
    local_icon: state.local_icon || null,
    ai: { status: code === 'branding_cancelled' ? 'cancelled' : 'failed', code, message, at: timestamp },
    updated_at: timestamp, ...extra,
  });
  const brandingStatusHandler = async (body) => {
    const wikiId = typeof body.wiki_id === 'string' ? body.wiki_id.trim() : '';
    let wiki;
    if (wikiId !== '') wiki = await brandingWikiGet(wikiId);
    else {
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : '';
      if (!name) return json({ ok: false, code: 'branding_wiki_required', error: 'branding_wiki_required: 需提供 wiki_id 或 name' }, 400);
      wiki = await ks.call('/wiki/create', { team_id: 'local', name });
    }
    let state = parseBrandingState(wiki.branding_state);
    let iconRef = typeof wiki.icon_ref === 'string' ? wiki.icon_ref : '';
    let local = state.local_icon || null;
    if (!iconRef) {
      try {
        const icon = await generateLocalIcon({ dataDir: brandingDataDir(), wikiId: wiki.wiki_id, title: wiki.name, seed: wiki.wiki_id, timeoutMs: 30000 });
        iconRef = icon.ref;
        local = { ref: icon.ref, initials: icon.initials, color: icon.color, sha256: icon.sha256 };
        state = { version: 1, ...state, stage: 'local_ready', source: 'local', local_icon: local, updated_at: new Date().toISOString() };
        delete state.ai; delete state.ai_error;
        await brandingWikiUpdate(wiki.wiki_id, { icon_ref: iconRef, branding_state: state });
      } catch (error) {
        return json({ ok: false, code: error.code || 'branding_local_failed', error: error.message }, 400);
      }
    }
    if (!state.readme || !state.readme.candidate) {
      try {
        const candidate = await generateReadmeCandidate({ title: wiki.name, description: typeof body.description === 'string' ? body.description : '', timeoutMs: 20000 });
        state = { version: 1, ...state, readme: { status: 'candidate', candidate, adopted: false, adopted_text: '', generated_at: new Date().toISOString() }, updated_at: new Date().toISOString() };
        await brandingWikiUpdate(wiki.wiki_id, { branding_state: state });
      } catch { /* 说明候选失败不阻图标状态；下次 status 再生成 */ }
    }
    const fresh = await brandingWikiGet(wiki.wiki_id).catch(() => ({ ...wiki, icon_ref: iconRef, branding_state: state }));
    const freshState = parseBrandingState(fresh.branding_state);
    return json({
      ok: true, wiki_id: fresh.wiki_id, name: fresh.name, summary: fresh.summary ?? null,
      icon_ref: fresh.icon_ref ?? iconRef ?? null,
      icon_data_url: await readIconDataUrl(fresh.icon_ref ?? iconRef),
      branding_state: freshState, local_icon: freshState.local_icon || local,
      readme_candidate: freshState.readme?.candidate ?? null,
      ai_configured: Boolean(aiConfigFrom({}).apiKey && aiConfigFrom({}).endpoint),
    });
  };
  const brandingStatus = async (request) => {
    try {
      const body = request.method === 'POST' ? await readBody(request).catch(() => ({})) : Object.fromEntries(new URL(request.url).searchParams);
      return await brandingStatusHandler(body);
    } catch (error) {
      return json({ ok: false, code: error.code || 'branding_status_failed', error: error.message }, error.ksStatus === 404 ? 404 : 400);
    }
  };
  const brandingRun = guard(async (request) => {
    const body = await readBody(request);
    const wikiId = typeof body.wiki_id === 'string' ? body.wiki_id.trim() : '';
    if (!wikiId) return json({ ok: false, code: 'branding_wiki_required', error: 'branding_wiki_required: 需提供 wiki_id' }, 400);
    const wiki = await brandingWikiGet(wikiId);
    const state = parseBrandingState(wiki.branding_state);
    const baseIconRef = typeof wiki.icon_ref === 'string' ? wiki.icon_ref : '';
    const mode = typeof body.mode === 'string' ? body.mode : 'ai';
    const timestamp = new Date().toISOString();
    if (mode === 'manual') {
      const ref = typeof body.icon_ref === 'string' ? body.icon_ref.trim() : '';
      if (!ref || ref.length > 300) return json({ ok: false, code: 'branding_icon_invalid', error: '手工图标引用无效' }, 400);
      const nextState = { version: 1, ...state, stage: 'manual', source: 'manual', manual_icon: { ref, at: timestamp }, updated_at: timestamp };
      const updated = await brandingWikiUpdate(wikiId, { icon_ref: ref, branding_state: nextState });
      return json({ ok: true, wiki_id: wikiId, icon_ref: ref, branding_state: parseBrandingState(updated?.branding_state) || nextState });
    }
    if (mode === 'readme') {
      const text = typeof body.readme_text === 'string' && body.readme_text.trim()
        ? body.readme_text : await generateReadmeCandidate({ title: wiki.name, description: typeof body.description === 'string' ? body.description : '', timeoutMs: 20000 });
      const nextState = { version: 1, ...state, readme: { ...(state.readme || {}), status: 'candidate', candidate: text, adopted: false, generated_at: timestamp }, updated_at: timestamp };
      const updated = await brandingWikiUpdate(wikiId, { branding_state: nextState });
      return json({ ok: true, wiki_id: wikiId, readme_candidate: text, branding_state: parseBrandingState(updated?.branding_state) || nextState });
    }
    // AI 美化（mode 'ai'|'all'）：先保底本地图标；失败/取消不覆盖原图标与手工说明。
    let currentIcon = baseIconRef;
    let workingState = state;
    if (!currentIcon) {
      try {
        const icon = await generateLocalIcon({ dataDir: brandingDataDir(), wikiId, title: wiki.name, seed: wikiId, timeoutMs: 30000 });
        currentIcon = icon.ref;
        workingState = { version: 1, ...state, stage: 'local_ready', source: 'local', local_icon: { ref: icon.ref, initials: icon.initials, color: icon.color, sha256: icon.sha256 }, updated_at: timestamp };
        await brandingWikiUpdate(wikiId, { icon_ref: currentIcon, branding_state: workingState });
      } catch (error) {
        return json({ ok: false, code: error.code || 'branding_local_failed', error: error.message }, 400);
      }
    }
    const config = aiConfigFrom(body);
    if (!config.apiKey || !config.endpoint) {
      const message = '未配置图像生成密钥/地址（无 key 态，保留本地图标）';
      const nextState = brandingFailureState(workingState, currentIcon, 'branding_ai_unconfigured', message, timestamp);
      await brandingWikiUpdate(wikiId, { branding_state: nextState });
      return json({ ok: false, code: 'branding_ai_unconfigured', error: message, preserved: true, wiki_id: wikiId, icon_ref: currentIcon || null, branding_state: nextState });
    }
    if (!isLoopbackHost(config.host) && typeof options.assertOutbound === 'function') {
      try { await options.assertOutbound(config.host); } catch (error) {
        const message = `出站域未放行（${config.host}）：${error.message}`;
        const nextState = brandingFailureState(workingState, currentIcon, 'branding_outbound_blocked', message, timestamp);
        await brandingWikiUpdate(wikiId, { branding_state: nextState });
        return json({ ok: false, code: 'branding_outbound_blocked', error: message, preserved: true, wiki_id: wikiId, icon_ref: currentIcon || null, branding_state: nextState });
      }
    }
    const timeoutMs = Number.isFinite(Number(body.timeoutMs)) && Number(body.timeoutMs) > 0 ? Number(body.timeoutMs) : 60000;
    try {
      const icon = await generateAiIcon({ dataDir: brandingDataDir(), wikiId, title: wiki.name, description: typeof body.description === 'string' ? body.description : '', seed: body.seed ?? wikiId, ai: config, signal: request.signal, timeoutMs });
      const fresh = await brandingWikiGet(wikiId);
      const freshIcon = typeof fresh.icon_ref === 'string' ? fresh.icon_ref : '';
      if (currentIcon && freshIcon !== currentIcon) {
        const message = '运行期间图标已被手工更换，晚到 AI 结果不覆盖当前图标';
        const nextState = { version: 1, ...state, stage: 'ai_discarded', icon_ref: freshIcon, ai: { status: 'discarded', code: 'branding_late_result_discarded', message, at: timestamp }, updated_at: timestamp };
        const updated = await brandingWikiUpdate(wikiId, { branding_state: nextState });
        return json({ ok: false, code: 'branding_late_result_discarded', error: message, wiki_id: wikiId, icon_ref: freshIcon, branding_state: parseBrandingState(updated?.branding_state) || nextState });
      }
      let nextState = { version: 1, ...state, stage: 'ai_ready', source: 'ai', icon_ref: icon.ref,
        local_icon: workingState.local_icon || state.local_icon || null,
        ai: { status: 'ok', ref: icon.ref, sha256: icon.sha256, endpoint: icon.endpoint, at: timestamp }, updated_at: timestamp };
      if (!nextState.readme || !nextState.readme.candidate || body.regenerateReadme === true) {
        try {
          const candidate = await generateReadmeCandidate({ title: wiki.name, description: typeof body.description === 'string' ? body.description : '', timeoutMs: 20000 });
          nextState = { ...nextState, readme: { status: 'candidate', candidate, adopted: false, adopted_text: '', generated_at: timestamp } };
        } catch { /* 候选失败保留旧 readme */ }
      }
      const updated = await brandingWikiUpdate(wikiId, { icon_ref: icon.ref, branding_state: nextState });
      return json({ ok: true, wiki_id: wikiId, icon_ref: icon.ref, icon_data_url: await readIconDataUrl(icon.ref), branding_state: parseBrandingState(updated?.branding_state) || nextState });
    } catch (error) {
      const code = error.code || 'branding_ai_failed';
      const nextState = brandingFailureState(workingState, currentIcon, code, error.message, timestamp);
      await brandingWikiUpdate(wikiId, { branding_state: nextState });
      return json({ ok: false, code, error: error.message, preserved: true, wiki_id: wikiId, icon_ref: currentIcon || null, branding_state: nextState });
    }
  });
  const brandingAcceptReadme = guard(async (request) => {
    const body = await readBody(request);
    const wikiId = typeof body.wiki_id === 'string' ? body.wiki_id.trim() : '';
    if (!wikiId) return json({ ok: false, code: 'branding_wiki_required', error: 'branding_wiki_required: 需提供 wiki_id' }, 400);
    const wiki = await brandingWikiGet(wikiId);
    const state = parseBrandingState(wiki.branding_state);
    const timestamp = new Date().toISOString();
    if (body.action === 'discard') {
      const nextState = { version: 1, ...state, readme: { ...(state.readme || {}), status: 'discarded', adopted: false, discarded_at: timestamp }, updated_at: timestamp };
      const updated = await brandingWikiUpdate(wikiId, { branding_state: nextState });
      return json({ ok: true, wiki_id: wikiId, accepted: false, branding_state: parseBrandingState(updated?.branding_state) || nextState });
    }
    const text = typeof body.text === 'string' && body.text.trim() ? body.text.trim() : String(state.readme?.candidate || '').trim();
    if (!text) return json({ ok: false, code: 'branding_readme_missing', error: '没有可采纳的说明候选' }, 400);
    if (text.length > 20000) return json({ ok: false, code: 'branding_readme_too_long', error: '说明候选过长（>20000）' }, 400);
    const manualSummary = typeof wiki.summary === 'string' && wiki.summary.trim() !== ''
      && wiki.summary.trim() !== String(state.readme?.adopted_text || '').trim();
    if (manualSummary && body.overwrite !== true) {
      return json({ ok: false, code: 'branding_summary_exists', error: '已有手工说明，需明确 overwrite:true 才用采纳候选替换' }, 409);
    }
    const nextState = { version: 1, ...state, readme: { ...(state.readme || {}), status: 'adopted', candidate: text, adopted: true, adopted_text: text, adopted_at: timestamp }, updated_at: timestamp };
    const updated = await brandingWikiUpdate(wikiId, { summary: text, branding_state: nextState });
    return json({ ok: true, wiki_id: wikiId, accepted: true, summary: updated?.summary ?? text, branding_state: parseBrandingState(updated?.branding_state) || nextState });
  });

  // ---- P12-W20 追加面（A0513/A0448/A0512/A0514/A0258/A0198/A1254/A1256）----
  let sourceHistorySvc = null;
  const getSourceHistory = () => {
    if (!sourceHistorySvc) {
      sourceHistorySvc = createSourceHistoryService({
        dataDir: ks.cfg?.dataDir || join(process.cwd(), '.knowledge-data'),
        dbPath: ks.cfg?.dbPath || undefined,
      });
    }
    return sourceHistorySvc;
  };
  const ingestionTarget = () => (materials ?? { dataDir: ks.cfg?.dataDir || join(process.cwd(), '.knowledge-data') });
  const statusFromErr = (err) => {
    if (Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599) return err.status;
    const msg = String(err?.message ?? err ?? '');
    const m = /^ks_http_(\d{3})\b/.exec(msg);
    if (m) return Number(m[1]);
    if (/conflict/i.test(msg)) return 409;
    if (/not found/i.test(msg)) return 404;
    if (/forbidden|unauthorized/i.test(msg)) return 403;
    return 400;
  };
  const errResp = (err) => json({
    ok: false,
    code: err?.code ?? undefined,
    error: err instanceof Error ? err.message : String(err),
  }, statusFromErr(err));
  const checkWikiAuthorized = async (wikiId, body = {}, request) => {
    if (!wikiId || !String(wikiId).trim()) return { ok: false, status: 400, code: 'wiki_id_required', error: 'wiki_id 必填' };
    // Explicit authorized_wiki_ids list or options hook (supports tests & team ACL).
    const explicitAllowed = Array.isArray(body.authorized_wiki_ids) ? body.authorized_wiki_ids
      : Array.isArray(options.authorizedWikiIds) ? options.authorizedWikiIds : null;
    if (explicitAllowed && !explicitAllowed.includes(wikiId)) {
      return { ok: false, status: 403, code: 'wiki_forbidden', error: `无权访问知识库：${wikiId}` };
    }
    const list = await ks.call('/wiki/list', { team_id: 'local', limit: 200 });
    const row = (list.items ?? []).find((w) => w.wiki_id === wikiId);
    if (!row) return { ok: false, status: 404, code: 'wiki_not_found', error: `知识库不存在：${wikiId}` };
    const reqUser = request?.headers?.get?.('x-juscite-user') || body.user_id || null;
    if (row.visibility === 'private' && reqUser && row.owner_user_id && row.owner_user_id !== reqUser) {
      return { ok: false, status: 403, code: 'wiki_forbidden', error: `无权操作私有知识库：${wikiId}` };
    }
    return { ok: true, row };
  };
  const wikiGuard = (fn) => async (request) => {
    try { return await fn(request); } catch (err) { return errResp(err); }
  };

  const wikisList = wikiGuard(async (request) => {
    const body = await readBody(request).catch(() => ({}));
    return json({ ok: true, ...(await ks.call('/wikis/list', { team_id: 'local', ...body })) });
  });
  const wikisCreate = wikiGuard(async (request) => {
    const body = await readBody(request);
    const name = String(body.name ?? '').trim();
    if (!name) return json({ ok: false, code: 'wiki_name_required', error: 'name 必填' }, 400);
    const data = await ks.call('/wiki/create', { team_id: 'local', name, source_type: body.source_type, source_url: body.source_url });
    return json({ ok: true, ...data }, 201);
  });
  const wikisRename = wikiGuard(async (request) => {
    const body = await readBody(request);
    const auth = await checkWikiAuthorized(body.wiki_id, body, request);
    if (!auth.ok) return json({ ok: false, code: auth.code, error: auth.error }, auth.status);
    return json({ ok: true, ...(await ks.call('/wikis/rename', { wiki_id: body.wiki_id, name: body.name })) });
  });
  const wikisFork = wikiGuard(async (request) => {
    const body = await readBody(request);
    const parentId = body.parent_wiki_id ?? body.wiki_id;
    const auth = await checkWikiAuthorized(parentId, body, request);
    if (!auth.ok) return json({ ok: false, code: auth.code, error: auth.error }, auth.status);
    return json({ ok: true, ...(await ks.call('/wikis/fork', { team_id: 'local', ...body, parent_wiki_id: parentId })) }, 201);
  });
  const categoriesRoute = (action) => wikiGuard(async (request) => {
    const body = await readBody(request).catch(() => ({}));
    if (body.wiki_id && action !== 'list') {
      const auth = await checkWikiAuthorized(body.wiki_id, body, request);
      if (!auth.ok) return json({ ok: false, code: auth.code, error: auth.error }, auth.status);
    }
    return json({ ok: true, ...(await ks.call(`/categories/${action}`, { team_id: 'local', ...body })) }, action === 'create' ? 201 : 200);
  });
  const membershipsRoute = (action) => wikiGuard(async (request) => {
    const body = await readBody(request).catch(() => ({}));
    if (body.wiki_id) {
      const auth = await checkWikiAuthorized(body.wiki_id, body, request);
      if (!auth.ok) return json({ ok: false, code: auth.code, error: auth.error }, auth.status);
    }
    const data = await ks.call(`/memberships/${action}`, body);
    if (action === 'list' && Array.isArray(data?.items)) {
      const hist = getSourceHistory();
      data.items = data.items.map((m) => {
        const revs = (() => {
          try { return hist.listLineage(m.doc_id, { includeAncestors: false }); } catch { return []; }
        })();
        if (m.mode === 'pinned') {
          const pinnedEv = revs.find((r) => Number(r.sourceRevision) === Number(m.revision));
          return {
            ...m,
            effective_revision: Number(m.revision),
            latest_revision: Number(m.revision),
            has_update: false,
            updates: [],
            ...(pinnedEv ? { content_hash: pinnedEv.contentHash, pinned_bytes_verified: pinnedEv.bytesVerified } : {}),
          };
        }
        const activeRevs = revs.filter((r) => r.status !== 'rejected' && !r.removedReason);
        if (activeRevs.length === 0) return m;
        const latest = activeRevs[activeRevs.length - 1];
        const updates = activeRevs.filter((r) => Number(r.sourceRevision) > Number(m.revision)).map((r) => ({
          source_key: r.sourceKey,
          revision: Number(r.sourceRevision),
          content_hash: r.contentHash,
          event: r.event,
          created_at: r.createdAt,
        }));
        return {
          ...m,
          effective_revision: Math.max(Number(m.revision), Number(latest.sourceRevision)),
          latest_revision: Number(latest.sourceRevision),
          latest_content_hash: latest.contentHash,
          has_update: updates.length > 0,
          updates,
        };
      });
    }
    return json({ ok: true, ...data }, action === 'add' ? 201 : 200);
  });
  const lineageRoute = wikiGuard(async (request) => {
    const body = await readBody(request);
    const sourceKey = String(body.source_key ?? body.sourceKey ?? '').trim();
    if (!sourceKey) return json({ ok: false, code: 'source_key_required', error: 'source_key 必填' }, 400);
    const events = getSourceHistory().listLineage(sourceKey, { includeAncestors: body.include_ancestors !== false });
    return json({ ok: true, source_key: sourceKey, events });
  });
  const sourceHistoryRegister = wikiGuard(async (request) => {
    const body = await readBody(request);
    const auth = await checkWikiAuthorized(body.wiki_id, body, request);
    if (!auth.ok) return json({ ok: false, code: auth.code, error: auth.error }, auth.status);
    const enc = body.encoding === 'base64' ? 'base64' : 'utf8';
    const bytes = Buffer.from(String(body.content ?? ''), enc);
    const rec = getSourceHistory().registerSourceVersion(body.wiki_id, body.filename, bytes, {
      sourceKey: body.source_key,
      renamedFrom: body.renamed_from,
      movedFrom: body.moved_from,
      originId: body.origin_id,
      caseId: body.case_id,
      title: body.title,
      kind: body.kind,
      locator: body.locator,
      assetId: body.asset_id,
      pendingReview: body.pending_review === true,
    });
    let followLatestUpdated = [];
    if (!rec.idempotent && rec.status === 'active') {
      const sync = await ks.call('/memberships/sync-latest', {
        doc_id: body.doc_id || rec.sourceKey,
        source_key: rec.sourceKey,
        filename: rec.filename,
        revision: rec.sourceRevision,
        content_hash: rec.contentHash,
      }).catch(() => null);
      if (Array.isArray(sync?.updated)) followLatestUpdated = sync.updated;
    }
    return json({ ok: true, ...rec, follow_latest_updated: followLatestUpdated }, rec.idempotent ? 200 : 201);
  });
  const sourceHistoryRead = wikiGuard(async (request) => {
    const body = await readBody(request);
    const rec = getSourceHistory().readSourceRevisionBytes(body.source_key ?? body.sourceKey, body.revision);
    return json({
      ok: true,
      source_key: rec.sourceKey,
      revision: rec.sourceRevision,
      filename: rec.filename,
      content_hash: rec.contentHash,
      bytes_verified: rec.bytesVerified,
      verification_note: rec.verificationNote,
      content: rec.bytes ? rec.bytes.toString('utf8') : null,
      content_base64: rec.bytes ? rec.bytes.toString('base64') : null,
    });
  });
  const sourceHistoryRemove = wikiGuard(async (request) => {
    const body = await readBody(request);
    const res = getSourceHistory().softRemoveSource(body.source_key ?? body.sourceKey, body.reason);
    return json(res);
  });
  const sourceHistoryRestore = wikiGuard(async (request) => {
    const body = await readBody(request);
    return json(getSourceHistory().restoreSource(body.source_key ?? body.sourceKey, body.reason));
  });
  const sourceHistoryReview = wikiGuard(async (request) => {
    const body = await readBody(request);
    return json({ ok: true, ...getSourceHistory().reviewSourceRevision({
      sourceKey: body.source_key ?? body.sourceKey,
      revision: body.revision,
      decision: body.decision,
      reason: body.reason,
    }) });
  });
  const articleRead = wikiGuard(async (request) => {
    const body = await readBody(request);
    let md = typeof body.markdown === 'string' ? body.markdown : (typeof body.content === 'string' ? body.content : '');
    let docId = body.doc_id ?? null;
    let revision = body.revision ?? null;
    if (!md && docId && process.env.JUSCITE_RUNTIME_URL) {
      const docRes = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/documents/get?id=' + encodeURIComponent(docId), undefined, request.headers, request.signal);
      md = String(docRes?.document?.content ?? docRes?.content ?? '');
      revision = docRes?.document?.revision ?? docRes?.revision ?? revision;
    }
    const parsed = readArticle(md);
    return json({ ok: true, doc_id: docId, revision, ...parsed });
  });
  const articlePropose = wikiGuard(async (request) => {
    const body = await readBody(request);
    const sources = Array.isArray(body.sources) ? body.sources : [];
    const result = await proposeCitation(body.markdown ?? body.content ?? '', sources, {
      wikiId: body.wiki_id ?? null,
      queryText: body.query_text,
      requestedRefs: body.requested_refs,
      limit: body.limit,
      readRaw: body.wiki_id ? async ({ wikiId, filename }) => {
        const res = await ks.call('/wiki/raw/read', { team_id: 'local', wiki_id: wikiId, filenames: [filename] });
        const item = (res.items ?? [])[0];
        if (!item || item.error) return { missing: true };
        return { content: item.content ?? item.text ?? '' };
      } : null,
    });
    return json({ ok: true, ...result });
  });
  const articleApply = wikiGuard(async (request) => {
    const body = await readBody(request);
    const docId = body.doc_id ?? null;
    const docsClient = docId && process.env.JUSCITE_RUNTIME_URL ? {
      updateDocument: async ({ id, content, expected_revision }) => {
        const res = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/documents/update', {
          id, content, expected_revision,
        }, request.headers, request.signal);
        return res?.document ?? res;
      },
    } : null;
    const result = await applyEdit({
      docId,
      content: String(body.markdown ?? body.content ?? ''),
      currentRevision: body.current_revision,
      targetText: String(body.target_text ?? body.targetText ?? ''),
      replacementText: String(body.replacement_text ?? body.replacementText ?? ''),
      expectedRevision: body.expected_revision ?? body.expectedRevision,
      sources: Array.isArray(body.sources) ? body.sources : undefined,
      wikiId: body.wiki_id ?? null,
      docsClient,
    });
    return json(result, result.status ?? (result.ok ? 200 : 400));
  });
  const materialsSourcesRoute = wikiGuard(async (request) => {
    const body = await readBody(request).catch(() => ({}));
    const action = String(body.action ?? 'list');
    const target = ingestionTarget();
    if (action === 'create') {
      const src = registerIngestionSource(target, body);
      return json({ ok: true, source: src }, 201);
    }
    if (action === 'activate' || action === 'deactivate') {
      const active = action === 'activate' ? body.active !== false : false;
      const src = setSourceActive(target, body.id ?? body.name, active);
      return json({ ok: true, source: src });
    }
    const items = listIngestionSources(target, { activeOnly: body.activeOnly === true });
    return json({ ok: true, items, total: items.length });
  });
  const materialsJobsRoute = wikiGuard(async (request) => {
    const body = await readBody(request).catch(() => ({}));
    const target = ingestionTarget();
    if (body.action === 'retry') {
      const job = retryIngestionJob(target, body.job_id ?? body.id);
      return json({ ok: true, job });
    }
    const res = listIngestionJobs(target, {
      sourceId: body.sourceId ?? body.source_id,
      status: body.status,
      owner: body.owner,
      page: body.page ?? 1,
      pageSize: body.pageSize ?? body.page_size ?? 20,
    });
    return json({ ok: true, ...res });
  });

  return [
    ...(ima ? [route('/ima/sources',materialRoute(ima.sources,true)),route('/ima/research',materialRoute(ima.research,true))] : []),
    { path: `${BASE}/branding/status`, methods: ['GET', 'HEAD', 'POST'], requestBody: 'buffered', fetch: brandingStatus },
    route('/branding/run', brandingRun),
    route('/branding/accept-readme', brandingAcceptReadme),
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
    // P12-W20 追加路由
    route('/wikis/list', wikisList),
    route('/wikis/create', wikisCreate),
    route('/wikis/rename', wikisRename),
    route('/wikis/fork', wikisFork),
    route('/categories/list', categoriesRoute('list')),
    route('/categories/create', categoriesRoute('create')),
    route('/categories/update', categoriesRoute('update')),
    route('/categories/delete', categoriesRoute('delete')),
    route('/categories/link', categoriesRoute('link')),
    route('/categories/unlink', categoriesRoute('unlink')),
    route('/memberships/list', membershipsRoute('list')),
    route('/memberships/add', membershipsRoute('add')),
    route('/memberships/move', membershipsRoute('move')),
    route('/memberships/remove', membershipsRoute('remove')),
    route('/lineage', lineageRoute),
    route('/source-history/register', sourceHistoryRegister),
    route('/source-history/read', sourceHistoryRead),
    route('/source-history/remove', sourceHistoryRemove),
    route('/source-history/restore', sourceHistoryRestore),
    route('/source-history/review', sourceHistoryReview),
    route('/article/read', articleRead),
    route('/article/propose', articlePropose),
    route('/article/apply', articleApply),
    route('/materials/sources', materialsSourcesRoute),
    route('/materials/sources/create', wikiGuard(async (req) => {
      const body = await readBody(req);
      return json({ ok: true, source: registerIngestionSource(ingestionTarget(), body) }, 201);
    })),
    route('/materials/sources/activate', wikiGuard(async (req) => {
      const body = await readBody(req);
      return json({ ok: true, source: setSourceActive(ingestionTarget(), body.id ?? body.name, body.active !== false) });
    })),
    route('/materials/jobs', materialsJobsRoute),
    route('/materials/jobs/retry', wikiGuard(async (req) => {
      const body = await readBody(req);
      return json({ ok: true, job: retryIngestionJob(ingestionTarget(), body.job_id ?? body.id) });
    })),
    // P13-W44 追加路由
    route('/patrol/candidates', patrolCandidates),
    route('/projections/preview', projectionsPreview),
    route('/projections/activate', projectionsActivate),
  ];
}
