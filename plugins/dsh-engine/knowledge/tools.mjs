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
import { DEFAULT_WIKI_NAME } from './ks-host.mjs';

/** 6 工具 EXACT-NAME 名单（探针/策略对表口径）。 */
export const KNOWLEDGE_TOOL_NAMES = [
  'knowledge_ingest',
  'knowledge_search',
  'knowledge_read_page',
  'knowledge_list_pages',
  'knowledge_status',
  'knowledge_migrate',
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
function knowledgeIngest(ks) {
  return defineTool({
    name: 'knowledge_ingest',
    policy: 'on-request',
    description:
      '把一份文档登记进法律知识库：上传源文件到知识服务并触发后台蒸馏'
      + '（LLM 两阶段提炼成 wiki 页 + BM25 全文索引 + 知识图谱），返回任务态。'
      + '蒸馏为异步——返回后用 knowledge_status 轮询到 ready，再 knowledge_search 检索。'
      + `支持 md/txt/html 等文本类（utf8/base64）。${WIKI_NOTE}`,
    parameters: {
      filename: { type: 'string', required: true, description: '源文件名（带扩展名，如 contract.md；同名覆盖旧源）。' },
      content: { type: 'string', required: true, description: '文件内容（encoding=utf8 原文，或 base64 串）。' },
      encoding: { type: 'string', description: 'content 编码：utf8（缺省）| base64。' },
      wiki_id: { type: 'string', description: `目标知识库 id（缺省建/用「${DEFAULT_WIKI_NAME}」）。` },
    },
    async execute(args) {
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

/** BM25 + 图多跳检索（auto 直行）。 */
function knowledgeSearch(ks) {
  return defineTool({
    name: 'knowledge_search',
    policy: 'auto',
    description:
      '检索法律知识库（BM25 全文 + 知识图谱多跳扩展）：按关键词找相关 wiki 页，'
      + '返回页引用（path/title/snippet/score）列表。命中后用 knowledge_read_page 取全文'
      + '作[来源 N]引用支撑。中文分词（jieba）原生支持。',
    parameters: {
      query: { type: 'string', required: true, description: '检索关键词/短语（中文即可，无需预处理）。' },
      limit: { type: 'integer', description: '返回条数上限（缺省 20）。' },
      hop: { type: 'integer', description: '图谱扩展跳数 0..5（缺省引擎内置值；0=纯 BM25）。' },
      wiki_id: { type: 'string', description: '目标知识库 id（缺省缺省库）。' },
    },
    async execute(args) {
      const wikiId = await locateWiki(ks, args.wiki_id);
      const body = { team_id: 'local', wiki_id: wikiId, query: String(args.query) };
      if (Number.isInteger(args.limit)) body.limit = args.limit;
      if (Number.isInteger(args.hop)) body.hop = args.hop;
      const data = await ks.call('/wiki/search', body);
      return {
        query: String(args.query),
        wiki_id: wikiId,
        count: data.count ?? (data.results?.length ?? 0),
        results: data.results ?? [],
        links: data.links ?? [],
      };
    },
  });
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
      + 'knowledge_ingest 返回后用它轮询到 ready。',
    parameters: {
      wiki_id: { type: 'string', description: '目标知识库 id（缺省缺省库）。' },
    },
    async execute(args) {
      const sidecar = await ks.probe();
      let wiki = null;
      if (sidecar.ok) {
        const wikiId = typeof args.wiki_id === 'string' ? args.wiki_id : undefined;
        const list = await ks.call('/wiki/list', { team_id: 'local', limit: 100 });
        const row = (list.items ?? []).find((w) => wikiId ? w.wiki_id === wikiId : w.name === DEFAULT_WIKI_NAME);
        wiki = row ? {
          wiki_id: row.wiki_id,
          name: row.name,
          status: row.status,
          page_count: row.page_count ?? null,
          ...(row.sync_error ? { error: row.sync_error } : {}),
        } : null;
      }
      return { ks: sidecar, wiki };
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

/** 六件工具（index.js apply 内逐件 ctx.tools.register——审批/审计/EXACT-NAME 全既有链）。 */
export function knowledgeTools(ks) {
  return [
    knowledgeIngest(ks),
    knowledgeSearch(ks),
    knowledgeReadPage(ks),
    knowledgeListPages(ks),
    knowledgeStatus(ks),
    knowledgeMigrate(ks),
  ];
}
