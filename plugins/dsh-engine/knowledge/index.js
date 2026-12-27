/**
 * Juscite knowledge — Host half（#121：托管 TencentDB-Agent-Memory MemoryKnowledge
 * sidecar 的 DSH 插件）。批3 = KS 子进程生命周期 + knowledge_* 六模型工具 + 行
 * config→LLM env 注入（批2 = 挂载骨架 + ks/ vendor）。批6 = +connection 出线
 * 面（client-api.mjs 六条 G2 路由，壳 client bundle 的后端通道；client 半端
 * exports["./client"] 见 package.json / client/knowledge-client.js）。
 *
 * 本插件承载 vendored 上游 KS（钉版 2.0.4@083c64b，MIT）：LLM 两阶段蒸馏 wiki +
 * SQLite FTS5 BM25 全文 + 图多跳检索（法律文书知识库回归面，修订记录六钉的归家点）。
 *
 * 挂载形状（批2 钉定，批3 不改）：
 *   - `inject: ['tools']` = 唯一柜台依赖（knowledge_* 工具经 ctx.tools.register 走
 *     既有 EXACT-NAME→I-3 审批链；G1/G2/存储域不用，数据走 KS 自持目录）。
 *   - apply(ctx, config)：config = 插件行 config（plugins.json entry.config / 宿主
 *     mountPackage config；host.ts mountRow:506-508 既有注入面）。
 *
 * 批3 生命周期（件件落点见各模块头注）：
 *   1. `ks-host.mjs`：apply 内 spawn vendored KS（`node ks/win-start.mjs` Windows
 *      直启垫片）绑 127.0.0.1，就绪握手（垫片 KS_READY_FILE + /health 200），运行期
 *      探活，退役 kill。await 起服——起不来=挂载失败具名回滚（宿主 mountRow 既有
 *      语义，单行失败其余插件继续）。
 *   2. `tools.mjs`：knowledge_ingest/search/read_page/list_pages/status/migrate 六件
 *      经 ctx.tools.register(defineTool(...))——政策面 ingest/migrate=on-request（I-3
 *      parking）、读四面=auto 直行（wire/translate.ts 批3 起 definition.policy 出线）。
 *   3. LLM 绑定（业主 U5 决议 2026-11-24）：沿用用户在壳设置自填的既有 LLM 配置
 *      （provider/baseURL/key 同源），经插件行 config `llm.{baseUrl,apiKey,model,
 *      protocol}` 注入 KS 子进程 env（LLM_MODE=custom 直连）——凭据不进 Git，
 *      插件包内零凭据。
 *   4. 退役 disposer：ctx.effect(() => () => ks.stop())——宿主 disposeAll（壳关停
 *      serve-entry:647）与挂载失败回滚统一消费（host.ts collectShimDisposer 既有链）。
 *
 * KS 不挂载面（装而不用，PROVENANCE 具名）：code-graph 引擎（@colbymchenry 平台
 * 二进制不 vendor，face 关闭）、auto-sync（KS 侧 config 默认关，批2 烟测实证）、
 * telemetry/Langfuse/ClickHouse（默认关，无 key 即 no-op）、Swagger /docs
 * （openapi.yaml 不随包，KS 具名 warn 降级）。
 *
 * @module @juscite/dsh-knowledge
 */

import { defineTool } from '@deepseek-ai/dsh-tools';
import { reviewedRetrieval } from './retrieval-plan.mjs';
import { createMaterialService } from './materials.mjs';
import { authorizeMaterialSearch, readOwnerMaterialPage } from './materials-owner.mjs';
import { KsHost, normalizeKsConfig } from './ks-host.mjs';
import { knowledgeTools } from './tools.mjs';
import { createQA } from './qa/service.js';
import { library,fail,call } from './qa/groups.js';
import { retrieve } from './qa/sources.js';
import { businessRequest } from './materials-owner.mjs';
import {createResearchService} from './research.mjs'
import {createSourceManager} from './sources.js'
import { createReceiptService } from './receipts.mjs';
import { createImaResearch } from './ima-research.mjs';
import { createRegulatoryWatch } from './regulatory-watch.js';
import { knowledgeClientRoutes } from './client-api.mjs';
import { mountMemory, MEMORY_TOOL_NAMES } from './memory/index.js';

export { MEMORY_TOOL_NAMES };

/** Stable Cordis plugin name; matches the profile patch row id（juscite.bridge.juscite-knowledge）。 */
export const name = 'juscite-knowledge'

/** 柜台依赖（含 knowledge + memory 合入所需 tools/connection/events/keychain/modelText 五键）。 */
export const inject = ['tools', 'connection', 'events', 'keychain', 'modelText']

/**
 * Register the knowledge plugin：起 KS sidecar → 注册六件模型工具 → 挂退役
 * disposer。async apply（宿主 startSync 后补 await，host.ts:539-541 既有语义）：
 * KS 起不来 = 具名抛错 → 该插件行 failed，runtime 与其余插件不受影响。
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context（DSH face）。
 * @param {Record<string, unknown>} config - 插件行 config（port/dataDir/dbPath/
 *   logLevel/llm{baseUrl,apiKey,model,protocol}）。
 */
export async function apply(ctx, config) {
  console.error(`[juscite-knowledge-phase] apply-enter at=${Date.now()} pid=${process.pid}`);
  const ks = new KsHost(normalizeKsConfig(config), domain => ctx.connection.assertOutbound(domain));
  console.error(`[juscite-knowledge-phase] start-before at=${Date.now()} pid=${process.pid}`);
  await ks.start();
  ctx.effect(() => () => ks.stop());
  const materials = createMaterialService({
    ...normalizeKsConfig(config), embeddingModelDir: config?.materialEmbedding?.modelDir,
    reviewedRetrieval: reviewedRetrieval({
      config: {...config?.knowledgeRetrieval,model:config?.knowledgeRetrieval?.model || config?.llm?.model},
      complete: input => ctx.modelText.complete(input),
      assertOutbound: domain => ctx.connection.assertOutbound(domain),
    }),
    authorizeSearch: authorizeMaterialSearch, readSourcePage: readOwnerMaterialPage,
    checkPublished:(row,hook)=>row.id.startsWith('scan-')?sources.check(row,hook):readOwnerMaterialPage({...row,page:1,citationAction:'check'},hook),
  });
  ctx.effect(() => () => materials.close());
  const sources=createSourceManager({ks,materials})
  ctx.effect(()=>()=>sources.close())
  const research=createResearchService({ctx,ks,materials,sources,model:config?.knowledgeRetrieval?.model||config?.llm?.model})
  ctx.effect(()=>()=>research.close())
  for(const action of ['start','status','cancel','resume']){
    ctx.tools.register(defineTool({
      name:'knowledge_research_'+action,policy:action==='start'?'on-request':'auto',
      description:({start:'仅用本案明确所选材料建立研究计划，在知识库人工审阅后才调用模型。',
        status:'查看本人本案研究进度和预算。',cancel:'取消本人本案研究。',resume:'继续本人本案研究，仅可执行本人在界面已授权的单步。'})[action],
      parameters:{caseId:{type:'string',required:true},id:{type:'string',required:action!=='start'},
        ...(action==='start'?{question:{type:'string',required:true},stance:{type:'string'},asOf:{type:'string'},
          max_steps:{type:'integer'},sources:{type:'array',required:true,items:{type:'object',additionalProperties:false,required:['documentId','revision'],properties:{documentId:{type:'string'},wiki_id:{type:'string'},revision:{description:'原件数字版或材料版本字符串',type:'string'}}}}}:{})},
      execute:(input,exec)=>research.run(action,input,{signal:exec?.signal,headers:ctx.connection.requestHeaders(),exec})
    }))
  }
  ctx.tools.register(defineTool({
    name: 'knowledge_materials_search',
    policy: 'auto',
    description: '检索本地已发布的材料，返回原始位置、来源版本和可用通路。',
    parameters: {
      query: { type: 'string', required: true, description: '检索词' },
      caseId: { type: 'string', description: '当前案卷 ID' },
      scope: { type: 'string', description: 'current_case、legal、precedent 或用户明确选择的 all' },
      currentDocumentId: { type: 'string', description: '限定材料的索引 ID' },
      topK: { type: 'integer', description: '结果上限' },
    },
    async execute(args, exec) {
      if (args.scope === 'all') {
        throw new Error('materials_scope_requires_user: 全库范围须在工作台显式选择');
      }
      return materials.search({...args, review:undefined, cancel:false}, { fromTool:true, signal: exec?.signal, headers: ctx.connection.requestHeaders?.() });
    },
  }));
  const qa = createQA(ctx,ks,materials);
  const current = exec => ({ signal:exec?.signal, headers:ctx.connection.requestHeaders() });
  ctx.tools.register(defineTool({
    name:'agent_current_case_retrieval',policy:'auto',description:'仅在绑定的当前案卷内检索已发布的材料。返回候选和版本，不能据此断定法律效力。',
    parameters:{
      caseId:{type:'string',required:true,description:'当前案卷 ID'},
      query:{type:'string',required:true,description:'关键词'},
      scope:{type:'string',required:true,description:'current_case 或 selected'},
      documentIds:{type:'array',items:{type:'string'},description:'选定索引 ID'}
    },
    async execute(input,exec){
      const hook=current(exec)
      if(!exec?.threadId||!exec.turnId)fail('qa_thread_required',403)
      const thread=await businessRequest('/v1/threads/'+encodeURIComponent(exec.threadId),undefined,hook.headers,hook.signal)
      if(thread.id!==exec.threadId||!thread.caseId||thread.caseId!==input.caseId||
        !thread.turns?.some(t=>t.id===exec.turnId&&t.status==='running'&&!t.background))fail('qa_case_denied',403)
      const {items,meta,degraded,query}=await retrieve(materials,input,hook)
      const texts=[input.caseId,input.query,query,...items.flatMap(row=>[row.documentTitle,row.content])]
      const preview=await call('workspace/privacy/preflight',{texts},hook)
      if(!preview.ok||preview.texts?.length!==texts.length)fail('privacy_unavailable',503)
      const [caseLabel,question,expanded,...sanitized]=preview.texts
      return {caseLabel,question,expanded,review:'unreviewed',routes:meta,degraded,
        items:items.map(({documentId,revision,chunkId,page,positions},i)=>({
          documentId,revision,chunkId,page,documentTitle:sanitized[2*i],content:sanitized[2*i+1],
          positions:positions?.map(({pageNumber,paragraphIndex,lineStart,lineEnd,bbox})=>({pageNumber,paragraphIndex,lineStart,lineEnd,bbox}))
        }))}

    }
  }))
  ctx.tools.register(defineTool({
    name:'wiki_group',policy:'auto',description:'在指定组内逐库检索当前可见资料。wiki 归纳不作原件。',
    parameters:{groupId:{type:'string',required:true,description:'库组 ID'},query:{type:'string',required:true,description:'检索词'},
      limit:{type:'integer',description:'逐库上限'},hop:{type:'integer',description:'0 至 2 跳'}},
    async execute(input,exec){
      if(!input.groupId)fail('wiki_group_required')
      const hook=current(exec)
      const result=await library(ks,input,hook,'search')
      const slots=[]
      function visit(value){
        for(const [key,item] of Object.entries(value)){
          if(typeof item==='string')slots.push([value,key])
          else if(item&&typeof item==='object')visit(item)
        }
      }
      visit(result)
      const texts=slots.map(([row,key])=>row[key])
      const checked=await call('workspace/privacy/preflight',{texts},hook)
      if(!checked.ok||checked.texts?.length!==texts.length)fail('privacy_unavailable',503)
      slots.forEach(([row,key],i)=>{row[key]=checked.texts[i]})
      return {...result,review:'unreviewed'}
    }
  }))
  // P05-W50（A0326）：法规增量 watch——配置/游标/run 报告存同知识数据目录；
  // 新条目原文入 KS 原 source 库去重（raw/chunk/write 同 (documentId,revision)
  // 幂等回带旧态）；出站过既有 assertOutbound；无调度器（人控 manual 跑批）。
  const ksConfig = normalizeKsConfig(config);
  const watch = createRegulatoryWatch({
    dataDir: ksConfig.dataDir,
    assertOutbound: domain => ctx.connection.assertOutbound(domain),
    ingestOriginal: async ({ caseId, documentId, filename, content }) => {
      const wiki_id = await ks.ensureWiki();
      const result = await ks.call('/raw/chunk/write', { caseId, wiki_id, documentId, revision: 1, source_kind: 'original', filename, content });
      return { ok: true, quality: result?.quality ?? null };
    },
  });
  ctx.effect(() => () => watch.close());
  for (const tool of knowledgeTools(ks, async(input,exec)=>{
    const hook=current(exec)
    if(!exec?.threadId)fail('source_thread_required',403)
    const thread=await businessRequest('/v1/threads/'+encodeURIComponent(exec.threadId),undefined,hook.headers,hook.signal)
    if(thread.id!==exec.threadId||!thread.caseId||thread.caseId!==input.caseId||!thread.turns?.some(t=>t.id===exec.turnId&&t.status==='running'&&!t.background))fail('source_thread_mismatch',403)
    const result=await sources.run(input,hook)
    if(input.action==='search'&&result.items.length){
      const checked=await call('workspace/privacy/preflight',{texts:result.items.map(row=>row.quote)},hook)
      if(!checked.ok||checked.texts?.length!==result.items.length)fail('privacy_unavailable',503)
      result.items=result.items.map(({source_id,source_revision,id,paragraph_offset,page_offset,source_kind},i)=>({source_id,source_revision,id,paragraph_offset,page_offset,source_kind,quote:checked.texts[i]}))
      result.review='unreviewed'
    }
    if(input.action==='status')result.items=result.items.map(({sourceId,revision,state,reason,quality})=>({sourceId,revision,state,reason,quality}))
    return result
  }, watch, current)) ctx.tools.register(tool);
  // 批6：壳 client bundle 出线面（client/knowledge-client.js 经 /v1/dsh/
  // client-bundles 装载后，其上传/检索/列表/原文跳转全走这六条 G2 路由——
  // ks-host.mjs 头注钉定「对外服务面走 G2 plugin-api 分派不直连端口」）。
  const receipts=createReceiptService(ks,normalizeKsConfig(config).dbPath)
  ctx.effect(()=>()=>receipts.close())
  const ima=createImaResearch({ctx,ks,materials})
  ctx.effect(()=>()=>ima.close())
  // P09-W06（A0450）：branding 三条路由的现配置与出站闸（AI 图像可选，无限流/无 key 不阻建库）。
  const brandingOptions = {
    assertOutbound: domain => ctx.connection.assertOutbound(domain),
    aiImage: config?.image && typeof config.image === 'object' ? config.image : undefined,
  };
  for (const route of knowledgeClientRoutes(ks, materials, qa, receipts, sources, research, ima, watch, brandingOptions)) {
    ctx.effect(() => ctx.connection.fetch.register(route));
  }
  await mountMemory(ctx, config?.memory ?? config);
}
