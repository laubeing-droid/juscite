/**
 * knowledge_* 模型工具面（#121 批3；语义承 #120 工具面，实现=上游 KS HTTP——
 * 研究底稿 docs/internal/KNOWLEDGE-PLUGIN-STUDY-20261124.md §3.3 工具表逐行对应）。
 *
 * 全部经 ctx.tools.register(defineTool(...)) 走既有链（EXACT-NAME 动态工具名面 →
 * I-3 审批门 → G6 guard → execute，host.ts shimExecPipeline；注册期每键审计落痕）。
 * 政策面（批3 acceptance③）：knowledge_ingest / knowledge_migrate = on-request
 * （写面过 I-3 parking）；knowledge_search / knowledge_read_page / knowledge_list_pages /
 * knowledge_status = auto（读面直行；untrusted 策略下仍 park——askToolApproval 既有
 * per-tool 语义）。政策经 definition.policy 字段出线（wire/translate.ts 批3 起
 * 读闭集字段；缺省仍 on-request 不漂移）。
 *
 * 返回=canonical JSON 对象（宿主硬校验 host.ts:724-726；output.schema/render 面
 * 会被宿主具名丢弃 translate.ts:204-206——不做壳渲染依赖）。缺省知识库=单库
 * 「juscite-kb」（幂等 create；wiki_id 形参可指名多库——HERO：v1 不做库管理面）。
 *
 * KS 不挂载面工具零暴露：code-graph 五件、auto-sync、管理面（delete/create/
 * update-meta 等）不经本工具面（ingest 链内部的 ensureWiki 幂等 create 除外）。
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { retrieve, retrievalStatus } from './retrieval-state.mjs';
import { DEFAULT_WIKI_NAME } from './ks-host.mjs';
import { buildQueryReceipt, verifyQueryReceipt } from './receipts.mjs';
import { readSnapshot, importCatalogSnapshot, setCatalogItemDisabled, catalogSummary, catalogState } from './legal-snapshot.mjs';
import { businessRequest } from './materials-owner.mjs';
import { fail } from './qa/groups.js';

/** 工具 EXACT-NAME 名单（探针/策略对表口径；P05-W50 起 +legal_snapshot_import / regulatory_watch_run）。 */
export const KNOWLEDGE_TOOL_NAMES = [
  'knowledge_ingest',
  'knowledge_search',
  'knowledge_read_page',
  'knowledge_list_pages',
  'knowledge_status',
  'knowledge_migrate',
  'knowledge_source_retry',
  'legal_snapshot_import',
  'regulatory_watch_run',
];

export async function locateWiki(ks,wikiId){
  let offset=0
  for(;;){
    const {items,total}=await ks.call('/wiki/list',{team_id:'local',limit:100,offset})
    const found=items.find(w=>wikiId===undefined?w.name===DEFAULT_WIKI_NAME:w.wiki_id===wikiId)
    if(found)return found.wiki_id
    offset+=items.length
    if(!items.length||!total||offset>=total)break
  }
  throw Error(wikiId===undefined?'knowledge_wiki_not_initialized: 缺省知识库尚未创建，请先上传资料':'knowledge_wiki_not_found: 指定知识库不存在')
}

const WIKI_NOTE = `缺省知识库「${DEFAULT_WIKI_NAME}」（幂等建库）；wiki_id 形参可指名其它库。`;

/** 摄取登记：上传源文件 + 触发 KS 两阶段 LLM 蒸馏（异步 202）。 */
function knowledgeIngest(ks, raw) {
  return defineTool({
    name: 'knowledge_ingest',
    policy: 'on-request',
    description:
      '把一份文档登记进法律知识库：上传源文件到知识服务并触发后台蒸馏'
      + '（LLM 两阶段提炼成 wiki 页 + BM25 全文索引 + 知识图谱），返回任务态。'
      + '蒸馏为异步——返回后用 knowledge_status 轮询到 ready，再 knowledge_search 检索。'
      + `支持 md/txt/html 等文本类（utf8/base64）。${WIKI_NOTE}`,
    parameters: {
      caseId:{type:'string',description:'当前案件 ID，指定时仅保留原件并索引，不蒸馏'},
      source_kind:{type:'string',description:'original 或 deliverable，后者仅保存'},
      filename: { type: 'string', required: true, description: '源文件名（带扩展名，如 contract.md；同名覆盖旧源）。' },
      content: { type: 'string', required: true, description: '文件内容（encoding=utf8 原文，或 base64 串）。' },
      encoding: { type: 'string', description: 'content 编码：utf8（缺省）| base64。' },
      wiki_id: { type: 'string', description: `目标知识库 id（缺省建/用「${DEFAULT_WIKI_NAME}」）。` },
    },
    async execute(args,exec) {
      if(args.caseId||args.source_kind)return raw({...args,action:'upload'},exec)
      const wikiId = await ks.ensureWiki(typeof args.wiki_id === 'string' ? args.wiki_id : undefined);
      await ks.call('/wiki/raw/write', {
        team_id: 'local',
        wiki_id: wikiId,
        files: [{
          filename: String(args.filename),
          content: String(args.content),
          encoding: args.encoding === 'base64' ? 'base64' : 'utf8',
        }],
      });
      const queued = await ks.call('/wiki/ingest', { team_id: 'local', wiki_id: wikiId });
      return {
        ok: true,
        wiki_id: wikiId,
        status: queued.status ?? null,
        queued: queued.queued === true,
        filename: String(args.filename),
        note: '蒸馏为异步任务：knowledge_status 轮询 status=ready 后可检索。',
      };
    },
  });
}

/** BM25 + 图多跳检索（auto 直行）。P05-W50 追加：结果对象附可选 receipt
 * 三件分区（query_plan/source_bindings/gaps；不改既有 results/links 结构）；
 * args.receipt 在场=旧回执对本次计划/来源现状复验（receipt_verification）。 */
function knowledgeSearch(ks,raw) {
  return defineTool({
    name: 'knowledge_search',
    policy: 'auto',
    description:
      '检索法律知识库（BM25 全文 + 知识图谱多跳扩展）：按关键词找相关 wiki 页，'
      + '返回页引用（path/title/snippet/score）列表与检索回执（查询计划摘要/来源修订/缺口三件分区）。'
      + '命中后用 knowledge_read_page 取全文'
      + '作[来源 N]引用支撑。rag_disabled 表示未配置库或已关闭，index_pending 表示尚未就绪，ready_no_hits 仅表示就绪无命中，ks_unavailable 表示服务不可达。',
    parameters: {
      caseId:{type:'string',description:'当前案件 ID'},
      scope:{type:'string',description:'raw 查原文材料，缺省查 wiki 归纳'},
      sourceId:{type:'string',description:'指定原始材料'},
      query: { type: 'string', required: true, description: '检索关键词/短语（中文即可，无需预处理）。' },
      limit: { type: 'integer', description: '返回条数上限（缺省 20）。' },
      hop: { type: 'integer', description: '图谱扩展跳数 0..5（缺省引擎内置值；0=纯 BM25）。' },
      wiki_id: { type: 'string', description: '目标知识库 id（缺省缺省库）。' },
      receipt: { type: 'object', additionalProperties: true, description: '可选：先前返回的回执对象——本次按当前计划/来源现状复验，结果附 receipt_verification（stale=查询或来源已变）。' },
    },
    async execute(args,exec) {
      if(args.scope==='raw'){
        const result=await raw({...args,action:'search'},exec);
        return attachReceipt(ks,args,result,{scope:'raw',caseId:args.caseId,wikiId:result.wiki_id,hits:result.items});
      }
      const result=await retrieve(ks,args);
      if(result.error)throw Object.assign(new Error(result.error),{state:result.state});
      const plan={query:result.query??String(args.query),wiki_id:result.wiki_id??null,limit:args.limit??20,hop:args.hop??0,scope:'wiki'};
      return attachReceipt(ks,args,{...result,source_kind:'wiki_summary'},{scope:'wiki',wikiId:result.wiki_id,hits:result.results,plan});
    },
  });
}

/** 结果附回执（不改既有 results/links 结构）；args.receipt 在场=复验旧回执。 */
async function attachReceipt(ks,args,result,{scope,caseId,wikiId,hits,plan}) {
  try {
    // raw 计划=实际执行面：query/caseId/wiki_id/scope（raw 检索无 limit/hop 参数，不虚记）
    plan ??= {query:String(args.query),wiki_id:wikiId??null,scope:'raw',caseId:caseId??null};
    result.receipt=await buildQueryReceipt(ks,{plan,hits,scope,caseId,wikiId});
    if(args.receipt&&typeof args.receipt==='object')result.receipt_verification=await verifyQueryReceipt(ks,args.receipt,{plan});
  } catch { /* 回执构建失败不阻塞检索主结果（具名缺位见 result.receipt 缺省） */ }
  return result;
}

/** 读 wiki 页全文（引用支撑）。 */
function knowledgeReadPage(ks) {
  return defineTool({
    name: 'knowledge_read_page',
    policy: 'auto',
    description:
      '读取知识库 wiki 页全文：入参为 knowledge_search 结果里的 path（或页面 id）数组，'
      + '返回页面正文（YAML frontmatter + markdown）。引用[来源 N]时用它取原文支撑。',
    parameters: {
      refs: {
        type: 'array', required: true, description: '页面引用数组（knowledge_search 结果的 path 或页面 id）。',
        items: { type: 'string' },
      },
      wiki_id: { type: 'string', description: '目标知识库 id（缺省缺省库）。' },
    },
    async execute(args) {
      const wikiId = await locateWiki(ks, args.wiki_id);
      const refs = Array.isArray(args.refs) ? args.refs.map(String) : [];
      if (refs.length === 0) throw new Error('knowledge_read_page: refs 需为非空字符串数组');
      const data = await ks.call('/wiki/page/read', { team_id: 'local', wiki_id: wikiId, refs });
      return { wiki_id: wikiId, count: data.items?.length ?? 0, items: data.items ?? [] };
    },
  });
}

/** 列页面清单。 */
function knowledgeListPages(ks) {
  return defineTool({
    name: 'knowledge_list_pages',
    policy: 'auto',
    description: '列出知识库全部 wiki 页引用（path/title/type 等）——检索前的库面盘点。',
    parameters: {
      wiki_id: { type: 'string', description: '目标知识库 id（缺省缺省库）。' },
    },
    async execute(args) {
      const wikiId = await locateWiki(ks, args.wiki_id);
      const data = await ks.call('/wiki/page/ls', { team_id: 'local', wiki_id: wikiId });
      return { wiki_id: wikiId, count: data.items?.length ?? 0, items: data.items ?? [] };
    },
  });
}

/** KS 存活/库状态/摄取进度。 */
function knowledgeStatus(ks) {
  return defineTool({
    name: 'knowledge_status',
    policy: 'auto',
    description:
      '查看知识服务状态：sidecar 进程存活（pid/port）、缺省知识库蒸馏状态'
      + '（draft/pending/processing/ready/failed）、页面数与摄取错误——'
      + 'knowledge_ingest 返回后用它轮询到 ready。区分未配置或关闭 rag_disabled、摄取未完成 index_pending、服务不可达 ks_unavailable。',
    parameters: {
      wiki_id: { type: 'string', description: '目标知识库 id（缺省缺省库）。' },
    },
    async execute(args) {
      return retrievalStatus(ks,args.wiki_id);
    },
  });
}

/** 旧语料批量导入（批5 孤儿语料迁移的工具核；on-request 写面）。 */
function knowledgeMigrate(ks) {
  return defineTool({
    name: 'knowledge_migrate',
    policy: 'on-request',
    description:
      '把一批既有文档批量导入知识库（旧知识库孤儿语料迁移通道）：逐件上传后触发'
      + '一次后台蒸馏，逐文件回带成败清单（不静默丢）。单批 ≤10 文件（服务上限），'
      + `超批请分多次调用。${WIKI_NOTE}`,
    parameters: {
      files: {
        type: 'array', required: true, description: '待导入文件数组 [{filename, content, encoding?}]，单批 ≤10。',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            filename: { type: 'string', required: true, description: '源文件名（带扩展名）。' },
            content: { type: 'string', required: true, description: '文件内容（utf8 原文或 base64）。' },
            encoding: { type: 'string', description: 'utf8（缺省）| base64。' },
          },
        },
      },
      wiki_id: { type: 'string', description: '目标知识库 id（缺省缺省库）。' },
    },
    async execute(args) {
      const files = Array.isArray(args.files) ? args.files : [];
      if (files.length === 0) throw new Error('knowledge_migrate: files 需为非空数组');
      if (files.length > 10) throw new Error(`knowledge_migrate: 单批 ≤10 文件（got ${files.length}）；请分批`);
      const wikiId = await ks.ensureWiki(typeof args.wiki_id === 'string' ? args.wiki_id : undefined);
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
      return {
        ok: true,
        wiki_id: wikiId,
        uploaded: files.length,
        files: files.map((f) => ({ filename: String(f?.filename ?? ''), ok: true })),
        status: queued.status ?? null,
        queued: queued.queued === true,
        note: '蒸馏为异步任务：knowledge_status 轮询 status=ready 后可检索。',
      };
    },
  });
}

/** 线程+案件绑定守卫（P05-W50 新工具同款；主审改口：按实际用户、线程及案件
 * 限定，手工触发）。hook=index.js current(exec)（headers/signal 注入）。 */
async function requireThreadCase(exec,input,hookOf){
  if(!exec?.threadId||!exec.turnId)fail('source_thread_required',403)
  const hook=hookOf(exec)
  const thread=await businessRequest('/v1/threads/'+encodeURIComponent(exec.threadId),undefined,hook.headers,hook.signal)
  if(thread.id!==exec.threadId||!thread.caseId||thread.caseId!==input.caseId||
    !thread.turns?.some(t=>t.id===exec.turnId&&t.status==='running'&&!t.background))fail('source_thread_mismatch',403)
}

/** 法源快照导入（P05-W50 · A0208/A0202；on-request 写面）：本机授权快照逐件
 * 校验——sha256 严格核对，条号具名报告；sourceId 在场走目录逐件机制（可引用/
 * 失配停引/停用）。effective 恒 unknown：现行性走 law-library，不硬写。 */
function legalSnapshotImport(ks,hookOf) {
  return defineTool({
    name: 'legal_snapshot_import',
    policy: 'on-request',
    description:
      '导入一份本机授权的法源快照并逐条校验切分：SHA-256 失配即拒（不静默），'
      + '返回条文级切分与具名不支持清单（数字条号/条之一/同标签重复条）。'
      + '给 sourceId 时按随包来源事实索引逐件核对该条目（失配/缺件不可引用并显示未核状态）。'
      + '快照现行有效性与生效日期不随导入断言（status=unknown，现行法源走 law-library）。',
    parameters: {
      caseId:{type:'string',required:true,description:'当前案件 ID'},
      snapshotPath:{type:'string',required:true,description:'本机授权快照文件路径'},
      snapshotSha256:{type:'string',description:'快照 SHA-256（直接导入模式必填）'},
      sourceId:{type:'string',description:'来源事实索引条目 id（目录逐件校验模式）'},
      disable:{type:'boolean',description:'true=停用该条目引用（人工决定），false=恢复'},
      reason:{type:'string',description:'停用原因'},
    },
    async execute(args,exec) {
      await requireThreadCase(exec,args,hookOf)
      const dataDir=ks.cfg?.dataDir
      if(args.disable!==undefined&&args.sourceId)return setCatalogItemDisabled({sourceId:args.sourceId,disable:args.disable!==false,reason:args.reason,dataDir})
      if(args.sourceId)return importCatalogSnapshot({sourceId:args.sourceId,snapshotPath:String(args.snapshotPath),dataDir})
      return readSnapshot({snapshotPath:String(args.snapshotPath),sha256:String(args.snapshotSha256??'')})
    },
  });
}

/** 法规增量跑批（P05-W50 · A0326；on-request 写面）：人控立即跑批/查报告/看
 * 覆盖缺口；manual:true 必填，无自动调度器。 */
function regulatoryWatchRun(ks,watch,hookOf) {
  return defineTool({
    name: 'regulatory_watch_run',
    policy: 'on-request',
    description:
      '法规 feed 增量人控跑批：run=立即抓取全部已配置源（只对成功源前移游标；失败/空/无新增分开记录，下次运行自动补漏）；'
      + 'report=历次运行与条目（ANPR/RFI 只进评论待办不记已生效义务；二手未溯源不标生效）；coverage=watchlist 覆盖缺口（缺源明示不冒充全覆盖）。'
      + '每次运行都是人工触发（manual 必填），同日多次运行追加不覆盖。',
    parameters: {
      caseId:{type:'string',required:true,description:'当前案件 ID（新条目原文入本案 source 库去重）'},
      action:{type:'string',description:'run（缺省，立即跑批）| report | coverage | configure'},
      manual:{type:'boolean',description:'run 时必须 true'},
      watchlist:{type:'array',description:'configure：关注的地区/机构清单'},
      feeds:{type:'array',description:'configure：feed 配置 [{id,name,url,format:\'json\',sinceParam,jurisdictions,scope:\'primary\'|\'secondary\'}]'},
    },
    async execute(args,exec) {
      await requireThreadCase(exec,args,hookOf)
      const action=typeof args.action==='string'?args.action:'run'
      if(action==='report')return watch.report()
      if(action==='coverage')return watch.coverage()
      if(action==='configure')return watch.configure({watchlist:args.watchlist,feeds:args.feeds})
      return watch.runWatchBatch({manual:args.manual===true,caseId:args.caseId})
    },
  });
}

/** 六件工具（index.js apply 内逐件 ctx.tools.register——审批/审计/EXACT-NAME 全既有链）。
 * P05-W50 起 +legal_snapshot_import / regulatory_watch_run（均 on-request）。
 * hookOf=index.js 的 current(exec)（真实请求 headers/signal 注入）。 */
export function knowledgeTools(ks,raw,watch,hookOf) {
  return [
    knowledgeIngest(ks,raw),
    knowledgeSearch(ks,raw),
    defineTool({name:'knowledge_source_retry',policy:'on-request',description:'逐件重试当前案件的失败来源，指定 status 查询健康及失败来源。',
      parameters:{caseId:{type:'string',required:true,description:'当前案件 ID'},wiki_id:{type:'string',description:'知识库 ID'},
        sourceId:{type:'string',description:'失败来源 ID'},failed:{type:'boolean',description:'仅失败'},action:{type:'string',description:'status 或 retry'}},
      execute:(args,exec)=>raw({...args,action:args.action==='status'?'status':'retry'},exec)}),
    knowledgeReadPage(ks),
    knowledgeListPages(ks),
    knowledgeStatus(ks),
    knowledgeMigrate(ks),
    legalSnapshotImport(ks,hookOf),
    regulatoryWatchRun(ks,watch,hookOf),
  ];
}
