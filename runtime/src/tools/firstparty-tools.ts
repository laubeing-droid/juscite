/**
 * 一方 24 工具声明表（EXACT 名注册面 + 政策面）。
 */
import type { ToolDef } from './juscite-gui-tools.js';
import {
  checkPartyConflict, getCase, getDocument, getLaw, getLawArticles, getLawHistory,
  listCaseFiles, listCases, listDocuments, listSchedule, listSkillResources, listTasks,
  readCaseMaterial, readDocumentAttachment, readResearchRecord, readSkillResource,
  refineResearchCandidates, searchDocuments, searchLaws, searchLawsBatch, searchSkillResources,
  searchWorkspace, updateResearchRecord,
} from './firstparty-handlers.js';

const str = (description: string) => ({ type: 'string', description });
const num = (description: string) => ({ type: 'number', description });
const obj = (properties: Record<string, unknown>, required?: string[]) => ({ type: 'object', properties, ...(required ? { required } : {}), additionalProperties: false });

export const FIRST_PARTY_TOOL_DEFS: ToolDef[] = [
  {
    name: 'search_laws', policy: 'auto', run: (a) => searchLaws(a),
    description: '检索本机法规镜像（lccc 唯一入口，约 1700 部法规/条文）。用户问「法条怎么规定」「法律依据」「某法第几条」时先用。scope=articles（缺省）返回命中文档元数据与条文片段；scope=documents 只查文档元数据。零命中必须如实告知「法规库未覆盖」，不得编造条文或条号；把命中的 WJBS/标题传给 get_law_article 读全文。冷查询需全库流式扫描，可能需数秒。',
    inputSchema: obj({ query: str('检索关键词（分隔符切分多词，字母数字连续段 ≥2 位有效）。'), scope: str("可选 'documents' | 'articles'，缺省 articles。"), limit: num('最多返回条数 1..100，缺省 20。') }, ['query']),
  },
  {
    name: 'search_laws_batch', policy: 'auto', run: (a) => searchLawsBatch(a),
    description: '一次检索多个独立法规关键词（最多 5 个，每个词各自返回命中）。适合一句话问多个法律概念；单个问题用 search_laws。任一查询失败如实报告该词 error，不影响其余查询。',
    inputSchema: obj({ queries: { type: 'array', items: { type: 'string' }, description: '检索词数组，≤5 个。' }, limit: num('每个词最多返回条数 1..20，缺省 5。') }, ['queries']),
  },
  {
    name: 'get_law', policy: 'auto', run: (a) => getLaw(a),
    description: '按 WJBS 或法规全名精确读取镜像中的法规元数据行（GB/T 编码主键定位）。未命中如实报告，不得猜测。',
    inputSchema: obj({ lawId: str('WJBS 编码或法规全名（精确等值匹配）。') }, ['lawId']),
  },
  {
    name: 'get_law_article', policy: 'auto', run: (a) => getLawArticles(a, false),
    description: '读取一部法规的条文全文（WJBS 或全名定位；articleNo 指定条号如「第四百条」）。可选 recordId：把读取的原文自动存入该研究记录（工具原文由程序保存）。引文只能逐字复制返回的原文，不得拼接或改写。',
    inputSchema: obj({ lawId: str('WJBS 编码或法规全名。'), articleNo: str('条号，如「第四百条」；可空 = 按行序限量返回。'), limit: num('不指定条号时最多返回条数 1..50，缺省 10。'), recordId: str('可选研究记录 id（rr_…）：原文自动存入记录。') }, ['lawId']),
  },
  {
    name: 'get_law_articles_batch', policy: 'auto', run: (a) => getLawArticles(a, true),
    description: '按条号批量读取同一部法规的多条原文（一次最多 50 条）。用户一次问好几个条文时用它替代多次 get_law_article；返回找到的条文与 missing 未找到条号，未找到的必须如实告知，不得编造。重复请求条号只算一次命中；镜像里同一代码多行时逐行返回（articles 可能多于去重后的条号数，capped=true 表示超出本次预算未全回）；missing 按请求逐项如实报告。',
    inputSchema: obj({ lawId: str('WJBS 编码或法规全名。'), articleNos: { type: 'array', items: { type: 'string' }, description: '条号数组，如 ["第五百零九条","第五百七十七条"]，≤50。' }, recordId: str('可选研究记录 id：原文自动存入记录。') }, ['lawId', 'articleNos']),
  },
  {
    name: 'get_law_history', policy: 'auto', run: (a) => getLawHistory(a),
    description: '读取一部法规的沿革关系（lccc legal_relations.csv 中引用该 WJBS 的原始行）。当前镜像该文件可能尚无数据行——返回具名空面与 note，如实告知「沿革数据待语料灌装」，不得据此断言效力状态。',
    inputSchema: obj({ lawId: str('WJBS 编码或法规全名。') }, ['lawId']),
  },
  {
    name: 'refine_research_candidates', policy: 'auto', run: (a) => refineResearchCandidates(a),
    description: '法规研究进行中、候选过多或分支不清时使用：只在当前研究记录已保存的结果池内，用更有区分度的短查询二次检索和重排；不得为缩小候选规模再次全库检索（全库检索只能由已读正文暴露的实质法源缺口触发，走 search_laws）。',
    inputSchema: obj({ recordId: str('研究记录 id（rr_…）。'), queries: { type: 'array', items: { type: 'string' }, description: '短检索词数组，≤5 个。' }, topK: num('重排后保留前 K 条 1..20，缺省 10。') }, ['recordId', 'queries']),
  },
  {
    name: 'read_research_record', policy: 'auto', run: (a) => readResearchRecord(a),
    description: '读取法规研究记录：缺省返回记录索引（事实/争点/计划/候选池计数等结构摘要）；传 lawIds + maxChars 直接分页恢复已保存的精确正文（nextOffset 非空 = 非全文，用 offset 续页）。遇上下文压缩或进度恢复时用它，不访问 SQLite 或任意本地文件。',
    inputSchema: obj({ recordId: str('研究记录 id（rr_…）。'), lawIds: { type: 'array', items: { type: 'string' }, description: '可选 WJBS 数组：分页读这些法规的已存正文。' }, maxChars: num('可选单页字符预算（200..200000，缺省 40000）。'), offset: num('可选续页偏移（上一次 nextOffset）。') }, ['recordId']),
  },
  {
    name: 'update_research_record', policy: 'on-request', run: (a) => updateResearchRecord(a),
    description: '写入法规研究记录进度：已知/待明事实、争点、检索计划、发现笔记、未读候选、待核问题与下一步。只记录可核验的工作成果，不记录内部思考；原始问题（question）建后不可改写。不带 recordId 且带 title/question 时新建记录（返回新 recordId）。',
    inputSchema: obj({
      recordId: str('研究记录 id（rr_…）；缺省 = 新建记录。'), title: str('新建时的标题。'), question: str('新建时的原始问题（建后不可改写）。'),
      facts: { type: 'object', description: '{known[],unknown[]} 已知/待明事实（整组替换）。' }, issues: { type: 'array', items: { type: 'string' }, description: '争点清单（整组替换）。' },
      plan: { type: 'array', items: { type: 'string' }, description: '检索计划（整组替换）。' }, notes: { type: 'array', items: { type: 'object' }, description: '发现笔记 [{at,text}]（整组替换）。' },
      candidates: { type: 'array', items: { type: 'object' }, description: '候选池 [{lawId,title?,articleNo?,query?,status,savedAt}]（整组替换）。' },
      questions: { type: 'array', items: { type: 'string' }, description: '待核问题（整组替换）。' }, nextSteps: { type: 'array', items: { type: 'string' }, description: '下一步（整组替换）。' },
    }),
  },
  { name: 'list_cases', policy: 'auto', run: (a) => listCases(a), description: '列出案件主档（案件列表）。需要具体案件内容时用 get_case。', inputSchema: obj({ limit: num('最多返回条数 1..100，缺省 20。') }) },
  { name: 'get_case', policy: 'auto', run: (a) => getCase(a), description: '按案件 id 读取案件主档单行（标题/案号/当事人/阶段等）。', inputSchema: obj({ caseId: str('案件 id。') }, ['caseId']) },
  { name: 'list_case_files', policy: 'auto', run: (a) => listCaseFiles(a), description: '列出某案件的证据材料清单（名称/标签/大小/是否有已登记全文），不出正文；读正文用 read_case_material。', inputSchema: obj({ caseId: str('案件 id。') }, ['caseId']) },
  { name: 'search_workspace', policy: 'auto', run: (a) => searchWorkspace(a), description: '在已登记全文的证据材料中做确定性全文检索（LIKE 口径），返回命中材料与片段。', inputSchema: obj({ query: str('检索关键词。') }, ['query']) },
  { name: 'read_case_material', policy: 'auto', run: (a) => readCaseMaterial(a), description: '读取一件证据材料已登记的全文文本（extract 登记后的文本面）。', inputSchema: obj({ evidenceId: str('证据 id。') }, ['evidenceId']) },
  { name: 'list_skill_resources', policy: 'auto', run: (a) => listSkillResources(a), description: '列出某技能包资源树（技能 root 下文件相对路径，≤200 项）。', inputSchema: obj({ skillId: str('技能 id 或名称。') }, ['skillId']) },
  { name: 'read_skill_resource', policy: 'auto', run: (a) => readSkillResource(a), description: '读取技能包内一个资源文件全文（≤512KB；路径必须落在该技能 root 内）。', inputSchema: obj({ skillId: str('技能 id 或名称。'), path: str('技能 root 内相对路径。') }, ['skillId', 'path']) },
  { name: 'search_skill_resources', policy: 'auto', run: (a) => searchSkillResources(a), description: '在技能包资源文件内做确定性子串检索（≤20 命中，各带片段）。', inputSchema: obj({ skillId: str('技能 id 或名称。'), query: str('检索关键词。') }, ['skillId', 'query']) },
  { name: 'list_documents', policy: 'auto', run: (a) => listDocuments(a), description: '列出文书清单（不出正文）；caseId 在场按案件过滤。读正文用 get_document。', inputSchema: obj({ caseId: str('可选案件 id 过滤。') }) },
  { name: 'get_document', policy: 'auto', run: (a) => getDocument(a), description: '按文书 id 读取文书（含正文内容）。', inputSchema: obj({ documentId: str('文书 id。') }, ['documentId']) },
  { name: 'search_documents', policy: 'auto', run: (a) => searchDocuments(a), description: '按标题/正文确定性检索文书清单。', inputSchema: obj({ query: str('检索关键词。') }, ['query']) },
  { name: 'read_document_attachment', policy: 'auto', run: (a, ctx) => readDocumentAttachment(a, ctx), description: '读取附件内容（元数据 + dataBase64；线程作用域校验，越权具名 403）。', inputSchema: obj({ attachmentId: str('附件 id。') }, ['attachmentId']) },
  { name: 'list_schedule', policy: 'auto', run: (a) => listSchedule(a), description: '按开始时间升序列出日程事件。', inputSchema: obj({ limit: num('最多返回条数 1..100，缺省 50。') }) },
  { name: 'list_tasks', policy: 'auto', run: (a) => listTasks(a), description: '倒序列出案件待办；caseId 在场按案件过滤（技术储备原型缺案返空数组语义同款）。', inputSchema: obj({ caseId: str('可选案件 id 过滤。'), limit: num('最多返回条数 1..100，缺省 50。') }) },
  { name: 'check_party_conflict', policy: 'on-request', run: (a) => checkPartyConflict(a), description: '利益冲突核查：按当事方名称对案件当事人与客户名册做归一化四级匹配（全半角/括号/组织后缀归一、互含），命中带严重度与理由；核查与否都落一条台账记录（mutating，asking 策略下过审批门）。', inputSchema: obj({ partyName: str('当事方名称。') }, ['partyName']) },
];
