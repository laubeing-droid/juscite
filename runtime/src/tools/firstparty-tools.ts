/**
 * 批3-01 一方 24 工具 (issue #3① EXACT-NAME 注册面 + #3④ 法规/研究域 8 项
 * 执行面) —— the original firstPartyServer.js 六 stdio server / 24 工具
 * （mcp-legal-data 9 / mcp-case 2 / mcp-workspace 6 / mcp-doc 4 /
 * mcp-schedule 2 / mcp-compliance 1，docs/archaeology/
 * 03-opencode-sdk-integration.md §3 工具清单；EXACT 名双源清点 =
 * docs/internal/research/2026-11-19-DSH-compat-and-absorb/
 * absorb-opencode-line.md:76 + port-plan-modular-20261117.md:520）。
 *
 * 架构翻译（原版六独立 stdio server → 本仓既有链）：原版经 opencode.json
 * mcp 段 spawn 六个进程、直开 App DB；本仓执行器全部落在 juscite-gui 这一个
 * MCP stdio server（TOOLS 表追加，tools/mcp-server.ts），经 runtime HTTP 面
 * 调各模块——cases/evidence/skills/documents/attachments/schedule/tasks 七面
 * 已承载（port-plan:1436「17 项执行面已承载」的嘴），law-library 检索面
 * （批6a #95）+ 批3-01 新建条文全文/沿革/研究记录三面（law-library 模块段尾
 * 6 条路由）。名字注册走既有链：server/tool-allowlist.ts FIRST_PARTY 家族
 * 具名放行 + AUTO 劈分 + server/gui-tools.ts context ladder（审批归属）。
 *
 * 法规域工具描述纪律参照 engine laws 包 corpus_search/corpus_get（只读参照，
 * 零代码搬运）：零命中必须如实告知「未覆盖」，不得编造条文/条号/法规名；
 * 批量上限（≤50 条号 / ≤5 检索词）沿用该参照的算力护栏口径。
 *
 * 政策面（server/tool-allowlist.ts）：23 只读 auto；update_research_record
 * 持久化研究记录 on-request（记忆 update/delete 同款）。officecli 是内核
 * 直连注入（opencode-runtime.ts writeConfig），不经过本 server、不在本表。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { resolveUnderRoot } from '../server/path-guard.js';
import { sharedSkillCatalog } from './skill-catalog.js';
import { runtimeFetch } from './runtime-face.js';
import { ToolError, ToolResultIsError } from './tool-result.js';
import type { ToolDef } from './mcp-server.js';

// （类型引用说明：ToolDef 仅 type import，编译期擦除——本文件与 mcp-server.ts
// 无运行时循环依赖：mcp-server 值引用本文件的 FIRST_PARTY_TOOL_DEFS。）

const string = (description: string) => ({ type: 'string', description });
const number = (description: string) => ({ type: 'number', description });

/** 模块面调用：非 2xx → 具名 ToolError（message 透传 runtime 面的
 * {code,message}，不吞不改；503 capability_unavailable = fail-closed 原样）。 */
async function face(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await runtimeFetch(path, { method, ...(body !== undefined ? { body } : {}) });
  if (res.status < 200 || res.status >= 300) {
    const message = String(res.body?.message ?? res.body?.error ?? `face ${method} ${path} -> ${res.status}`);
    throw new ToolError(`${method} ${path} failed (${res.status}): ${message}`);
  }
  return (res.body ?? {}) as Record<string, unknown>;
}

const requireStr = (args: Record<string, unknown>, key: string): string => {
  const value = args[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw new ToolError(`${key} must be a non-empty string`);
  }
  return value.trim();
};

const optionalStr = (args: Record<string, unknown>, key: string): string | undefined => {
  const value = args[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

const clampInt = (args: Record<string, unknown>, key: string, min: number, max: number, fallback: number): number => {
  const raw = args[key];
  const value = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : fallback;
  return Math.min(Math.max(value, min), max);
};

// ---------------------------------------------------------------------------
// 执行器
// ---------------------------------------------------------------------------

// #124 案件域搬迁批1b（2026-11-25）：cases 域三工具执行面重锚 cases DSH 插件承接面
// （/api/juscite-cases/* 经既有 /v1/dsh/plugin-api/* 分派行；工具名/参数/响应形状零变）。
const CASES = '/v1/dsh/plugin-api/api/juscite-cases';
// #124 案件域搬迁批1a（2026-11-25）：evidence 三工具执行面重锚 cases DSH 插件
// 承接面（/api/juscite-cases/evidence* 经既有 /v1/dsh/plugin-api/* 分派行；
// 工具名/参数/响应形状零变；read_case_material 读面随承接面形状改 query 传参）。
const EVIDENCE = '/v1/dsh/plugin-api/api/juscite-cases';
// 文书域搬迁（2026-11-25）：documents 三工具执行面重锚 docs DSH 插件承接面
// （/api/juscite-docs/shelf/documents* 经既有 /v1/dsh/plugin-api/* 分派行；
// 工具名/参数/响应形状零变；get_document 读面随承接面 G2 形状改 query 传参）。
const DOCUMENTS = '/v1/dsh/plugin-api/api/juscite-docs/shelf';
const SCHEDULE = '/v1/juscite.schedule.board';
const TASKS = '/v1/juscite.tasks.board';
const LAW = '/v1/juscite.law.library';

async function listCases(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const limit = clampInt(args, 'limit', 1, 100, 20);
  return face('GET', `${CASES}/cases?limit=${limit}`);
}

async function getCase(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const id = requireStr(args, 'caseId');
  return face('GET', `${CASES}/cases/get?id=${encodeURIComponent(id)}`);
}

async function listCaseFiles(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const caseId = requireStr(args, 'caseId');
  return face('GET', `${EVIDENCE}/evidence?caseId=${encodeURIComponent(caseId)}`);
}

async function searchWorkspace(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const q = requireStr(args, 'query');
  return face('GET', `${EVIDENCE}/evidence/search?q=${encodeURIComponent(q)}`);
}

async function readCaseMaterial(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const id = requireStr(args, 'evidenceId');
  return face('GET', `${EVIDENCE}/evidence/text?evidenceId=${encodeURIComponent(id)}`);
}

/** D2 技能资源三工具（原版 mcp-workspace 后三件）：资源 = 技能 root 下文件
 * （SKILL.md 与 assets 同树）。粒度差异具名（port-plan:1436）：原版按清单式
 * 资源索引，本仓以技能 root 目录树为准（sharedSkillCatalog 同进程同源，
 * resolveUnderRoot 收口后读盘——文件读取外边界纪律）。 */
function skillEntryOf(key: string): { root: string; id: string } | undefined {
  const hit = sharedSkillCatalog().diagnostics().skills.find((skill) => skill.id === key || skill.name === key);
  return hit ? { root: hit.root, id: hit.id } : undefined;
}

async function listSkillResources(args: Record<string, unknown>): Promise<Record<string, unknown> | ToolResultIsError> {
  const key = requireStr(args, 'skillId');
  await sharedSkillCatalog().ensureLoaded();
  const entry = skillEntryOf(key);
  if (!entry) return new ToolResultIsError({ error: `skill not found: ${key}` });
  const files = walkFiles(entry.root, entry.root, 0);
  return { skillId: entry.id, root: entry.root, files, count: files.length };
}

const SKILL_WALK_CAP = 200;

function walkFiles(root: string, dir: string, depth: number): string[] {
  if (depth > 5) return [];
  const out: string[] = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const item of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (out.length >= SKILL_WALK_CAP) break;
    const abs = join(dir, item.name);
    if (item.isDirectory()) out.push(...walkFiles(root, abs, depth + 1));
    else if (item.isFile()) out.push(abs.slice(root.length + 1).replaceAll('\\', '/'));
  }
  return out;
}

async function readSkillResource(args: Record<string, unknown>): Promise<Record<string, unknown> | ToolResultIsError> {
  const key = requireStr(args, 'skillId');
  const relPath = requireStr(args, 'path');
  await sharedSkillCatalog().ensureLoaded();
  const entry = skillEntryOf(key);
  if (!entry) return new ToolResultIsError({ error: `skill not found: ${key}` });
  const guarded = resolveUnderRoot(entry.root, relPath);
  if (!guarded.ok) return new ToolResultIsError({ error: `path escapes the skill root: ${guarded.reason}` });
  let stat;
  try {
    stat = statSync(guarded.abs);
  } catch {
    return new ToolResultIsError({ error: `skill resource not found: ${relPath}` });
  }
  if (!stat.isFile()) return new ToolResultIsError({ error: `skill resource is not a file: ${relPath}` });
  if (stat.size > 512 * 1024) return new ToolResultIsError({ error: `skill resource exceeds 512KB: ${relPath}` });
  const content = readFileSync(guarded.abs, 'utf8');
  return { skillId: entry.id, path: relPath, size: stat.size, content };
}

async function searchSkillResources(args: Record<string, unknown>): Promise<Record<string, unknown> | ToolResultIsError> {
  const key = requireStr(args, 'skillId');
  const q = requireStr(args, 'query');
  await sharedSkillCatalog().ensureLoaded();
  const entry = skillEntryOf(key);
  if (!entry) return new ToolResultIsError({ error: `skill not found: ${key}` });
  const needle = q.toLowerCase();
  const hits: { path: string; snippet: string }[] = [];
  for (const rel of walkFiles(entry.root, entry.root, 0)) {
    if (hits.length >= 20) break;
    const abs = join(entry.root, rel);
    try {
      if (statSync(abs).size > 512 * 1024) continue;
      const text = readFileSync(abs, 'utf8');
      const at = text.toLowerCase().indexOf(needle);
      if (at < 0) continue;
      hits.push({ path: rel, snippet: text.slice(Math.max(0, at - 40), at + 120) });
    } catch {
      // 不可读文件跳过（二进制等），不中断检索
    }
  }
  return { skillId: entry.id, query: q, hits, count: hits.length };
}

async function listDocuments(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const caseId = optionalStr(args, 'caseId');
  return face('GET', `${DOCUMENTS}/documents${caseId ? `?caseId=${encodeURIComponent(caseId)}` : ''}`);
}

async function getDocument(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const id = requireStr(args, 'documentId');
  // 承接面 G2 形状：GET /shelf/documents/get?id=（无路径参数）；响应=DocumentRow 原样。
  return face('GET', `${DOCUMENTS}/documents/get?id=${encodeURIComponent(id)}`);
}

async function searchDocuments(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const q = requireStr(args, 'query');
  return face('GET', `${DOCUMENTS}/documents/search?q=${encodeURIComponent(q)}`);
}

async function readDocumentAttachment(args: Record<string, unknown>, ctx: { threadId: string; workspace?: string }): Promise<Record<string, unknown>> {
  const id = requireStr(args, 'attachmentId');
  const params = new URLSearchParams({ thread_id: ctx.threadId });
  if (ctx.workspace) params.set('workspace', ctx.workspace);
  return face('GET', `/v1/attachments/${encodeURIComponent(id)}/content?${params.toString()}`);
}

async function listSchedule(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const limit = clampInt(args, 'limit', 1, 100, 50);
  return face('GET', `${SCHEDULE}/events?limit=${limit}`);
}

async function listTasks(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const caseId = optionalStr(args, 'caseId');
  const limit = clampInt(args, 'limit', 1, 100, 50);
  const params = new URLSearchParams({ limit: String(limit) });
  if (caseId) params.set('caseId', caseId);
  return face('GET', `${TASKS}/tasks?${params.toString()}`);
}

async function checkPartyConflict(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const queryName = requireStr(args, 'partyName');
  return face('POST', `${CASES}/conflicts`, { queryName });
}

// ---- 法规/研究域（law-library 面）----

async function searchLaws(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const q = requireStr(args, 'query');
  const scope = optionalStr(args, 'scope');
  if (scope !== undefined && scope !== 'documents' && scope !== 'articles') {
    throw new ToolError("scope must be 'documents' | 'articles'");
  }
  const limit = clampInt(args, 'limit', 1, 100, 20);
  const params = new URLSearchParams({ q, limit: String(limit), ...(scope ? { scope } : { scope: 'articles' }) });
  return face('GET', `${LAW}/search?${params.toString()}`);
}

async function searchLawsBatch(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const raw = args.queries;
  const queries = Array.isArray(raw) ? raw.map(String).map((s) => s.trim()).filter(Boolean) : [];
  if (queries.length === 0) throw new ToolError('queries must be a non-empty string array');
  if (queries.length > 5) throw new ToolError('at most 5 queries per batch call');
  const limit = clampInt(args, 'limit', 1, 20, 5);
  const results: Record<string, unknown>[] = [];
  for (const q of queries) {
    const params = new URLSearchParams({ q, limit: String(limit), scope: 'articles' });
    try {
      const body = await face('GET', `${LAW}/search?${params.toString()}`);
      results.push({ query: q, count: Number(body.matched ?? 0), documents: body.items ?? [], articles: body.articles ?? [] });
    } catch (error) {
      results.push({ query: q, error: error instanceof ToolError ? error.message : String((error as Error)?.message ?? error) });
    }
  }
  return { queries: queries.length, results };
}

async function getLaw(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const key = requireStr(args, 'lawId');
  return face('GET', `${LAW}/documents/${encodeURIComponent(key)}`);
}

/** get_law_article / get_law_articles_batch 共用执行器：face 返回条文全文；
 * recordId 在场时把原文回写研究记录（工具原文由程序自动保存——
 * juscite-statute-research 工作流口径）。 */
async function getLawArticles(args: Record<string, unknown>, batch: boolean): Promise<Record<string, unknown>> {
  const key = requireStr(args, 'lawId');
  const codesRaw = batch ? args.articleNos : args.articleNo;
  const codes = Array.isArray(codesRaw)
    ? codesRaw.map(String).map((s) => s.trim()).filter(Boolean)
    : typeof codesRaw === 'string' && codesRaw.trim() ? [codesRaw.trim()] : [];
  if (batch && codes.length === 0) throw new ToolError('articleNos must be a non-empty string array');
  if (codes.length > 50) throw new ToolError('at most 50 article codes per call');
  const params = new URLSearchParams();
  if (codes.length > 0) params.set('codes', codes.join(','));
  if (!batch) params.set('limit', String(clampInt(args, 'limit', 1, 50, 10)));
  // PIT #71（RV-24）：批量显式传 limit=校验后的请求条号数（≤50 已在上限闸
  // 保证）——服务端缺省 limit=10，11..50 条请求只回前 10 条（票面锚：12 条
  // 请求 total=12 但 articles.length=10、capped=true）；结果预算与请求条号数
  // 对齐，一次批量调用即可取全已明确请求的条号。
  else params.set('limit', String(codes.length));
  const body = await face('GET', `${LAW}/documents/${encodeURIComponent(key)}/articles?${params.toString()}`);
  const recordId = optionalStr(args, 'recordId');
  if (recordId) {
    const articles = (body.articles ?? []) as { contentCode: string; text: string }[];
    try {
      await face('PATCH', `${LAW}/research-records/${encodeURIComponent(recordId)}`, {
        passagesPatch: { lawId: String(body.WJBS ?? key), title: body.BT ?? undefined, articles },
      });
    } catch (error) {
      return { ...body, passageSaveError: error instanceof ToolError ? error.message : String((error as Error)?.message ?? error) };
    }
  }
  return body;
}

async function getLawHistory(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const key = requireStr(args, 'lawId');
  return face('GET', `${LAW}/documents/${encodeURIComponent(key)}/history`);
}

async function refineResearchCandidates(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const recordId = requireStr(args, 'recordId');
  const raw = args.queries;
  const queries = Array.isArray(raw) ? raw.map(String).map((s) => s.trim()).filter(Boolean) : [];
  if (queries.length === 0) throw new ToolError('queries must be a non-empty string array');
  const topK = clampInt(args, 'topK', 1, 20, 10);
  return face('POST', `${LAW}/research-records/${encodeURIComponent(recordId)}/refine`, { queries, topK });
}

/** 研究记录读：缺省读记录索引（结构摘要），law_ids/max_chars 在场走已存正文
 * 分页（nextOffset 非空 = 非全文，juscite-statute-research 口径）。 */
async function readResearchRecord(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const recordId = requireStr(args, 'recordId');
  const lawIds = Array.isArray(args.lawIds)
    ? args.lawIds.map(String).map((s) => s.trim()).filter(Boolean)
    : typeof args.lawIds === 'string' && args.lawIds.trim() ? args.lawIds.split(/[,，、]/).map((s) => s.trim()).filter(Boolean) : [];
  const maxChars = typeof args.maxChars === 'number' && Number.isFinite(args.maxChars) ? Math.floor(args.maxChars) : undefined;
  const offset = typeof args.offset === 'number' && Number.isFinite(args.offset) ? Math.floor(args.offset) : undefined;
  const params = new URLSearchParams();
  if (lawIds.length > 0) params.set('law_ids', lawIds.join(','));
  if (maxChars !== undefined) params.set('max_chars', String(maxChars));
  if (offset !== undefined) params.set('offset', String(offset));
  const query = params.toString();
  return face('GET', `${LAW}/research-records/${encodeURIComponent(recordId)}${query ? `?${query}` : ''}`);
}

async function updateResearchRecord(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const recordId = optionalStr(args, 'recordId');
  if (!recordId) {
    const title = optionalStr(args, 'title');
    const question = optionalStr(args, 'question');
    if (!title && !question) throw new ToolError('update_research_record without recordId needs a title or question (creates the record)');
    return face('POST', `${LAW}/research-records`, { ...(title ? { title } : {}), ...(question ? { question } : {}) });
  }
  const patch: Record<string, unknown> = {};
  // title/question 透传：question 改写由面侧具名拒绝（原始问题不可改写——
  // 让模型拿到不可改写语义而非泛化参数错误）
  for (const key of ['title', 'question', 'facts', 'issues', 'plan', 'notes', 'candidates', 'questions', 'nextSteps'] as const) {
    if (args[key] !== undefined) patch[key] = args[key];
  }
  if (Object.keys(patch).length === 0) throw new ToolError('update_research_record needs at least one patch field (facts/issues/plan/notes/candidates/questions/nextSteps)');
  return face('PATCH', `${LAW}/research-records/${encodeURIComponent(recordId)}`, patch);
}

// ---------------------------------------------------------------------------
// 工具定义表（TOOLS 表追加段；EXACT 名 = gui-tools.ts FIRST_PARTY_TOOL_NAMES）
// ---------------------------------------------------------------------------

export const FIRST_PARTY_TOOL_DEFS: ToolDef[] = [
  {
    name: 'search_laws',
    description:
      '检索本机法规镜像（lccc 唯一入口，约 1700 部法规/条文）。用户问「法条怎么规定」「法律依据」「某法第几条」时先用。'
      + 'scope=articles（缺省）返回命中文档元数据与条文片段；scope=documents 只查文档元数据。零命中必须如实告知'
      + '「法规库未覆盖」，不得编造条文或条号；把命中的 WJBS/标题传给 get_law_article 读全文。冷查询需全库流式扫描，可能需数秒。',
    inputSchema: {
      type: 'object',
      properties: {
        query: string('检索关键词（分隔符切分多词，字母数字连续段 ≥2 位有效）。'),
        scope: string("可选 'documents' | 'articles'，缺省 articles。"),
        limit: number('最多返回条数 1..100，缺省 20。'),
      },
      required: ['query'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => searchLaws(args),
  },
  {
    name: 'search_laws_batch',
    description:
      '一次检索多个独立法规关键词（最多 5 个，每个词各自返回命中）。适合一句话问多个法律概念；单个问题用 search_laws。'
      + '任一查询失败如实报告该词 error，不影响其余查询。',
    inputSchema: {
      type: 'object',
      properties: {
        queries: { type: 'array', items: { type: 'string' }, description: '检索词数组，≤5 个。' },
        limit: number('每个词最多返回条数 1..20，缺省 5。'),
      },
      required: ['queries'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => searchLawsBatch(args),
  },
  {
    name: 'get_law',
    description: '按 WJBS 或法规全名精确读取镜像中的法规元数据行（GB/T 编码主键定位）。未命中如实报告，不得猜测。',
    inputSchema: {
      type: 'object',
      properties: { lawId: string('WJBS 编码或法规全名（精确等值匹配）。') },
      required: ['lawId'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => getLaw(args),
  },
  {
    name: 'get_law_article',
    description:
      '读取一部法规的条文全文（WJBS 或全名定位；articleNo 指定条号如「第四百条」）。'
      + '可选 recordId：把读取的原文自动存入该研究记录（工具原文由程序保存）。'
      + '引文只能逐字复制返回的原文，不得拼接或改写。',
    inputSchema: {
      type: 'object',
      properties: {
        lawId: string('WJBS 编码或法规全名。'),
        articleNo: string('条号，如「第四百条」；可空 = 按行序限量返回。'),
        limit: number('不指定条号时最多返回条数 1..50，缺省 10。'),
        recordId: string('可选研究记录 id（rr_…）：原文自动存入记录。'),
      },
      required: ['lawId'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => getLawArticles(args, false),
  },
  {
    name: 'get_law_articles_batch',
    description:
      '按条号批量读取同一部法规的多条原文（一次最多 50 条）。用户一次问好几个条文时用它替代多次 get_law_article；'
      + '返回找到的条文与 missing 未找到条号，未找到的必须如实告知，不得编造。'
      + '重复请求条号只算一次命中；镜像里同一代码多行时逐行返回（articles 可能多于去重后的条号数，capped=true 表示超出本次预算未全回）；missing 按请求逐项如实报告。',
    inputSchema: {
      type: 'object',
      properties: {
        lawId: string('WJBS 编码或法规全名。'),
        articleNos: { type: 'array', items: { type: 'string' }, description: '条号数组，如 ["第五百零九条","第五百七十七条"]，≤50。' },
        recordId: string('可选研究记录 id：原文自动存入记录。'),
      },
      required: ['lawId', 'articleNos'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => getLawArticles(args, true),
  },
  {
    name: 'get_law_history',
    description:
      '读取一部法规的沿革关系（lccc legal_relations.csv 中引用该 WJBS 的原始行）。'
      + '当前镜像该文件可能尚无数据行——返回具名空面与 note，如实告知「沿革数据待语料灌装」，不得据此断言效力状态。',
    inputSchema: {
      type: 'object',
      properties: { lawId: string('WJBS 编码或法规全名。') },
      required: ['lawId'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => getLawHistory(args),
  },
  {
    name: 'refine_research_candidates',
    description:
      '法规研究进行中、候选过多或分支不清时使用：只在当前研究记录已保存的结果池内，用更有区分度的短查询二次检索和重排；'
      + '不得为缩小候选规模再次全库检索（全库检索只能由已读正文暴露的实质法源缺口触发，走 search_laws）。',
    inputSchema: {
      type: 'object',
      properties: {
        recordId: string('研究记录 id（rr_…）。'),
        queries: { type: 'array', items: { type: 'string' }, description: '短检索词数组，≤5 个。' },
        topK: number('重排后保留前 K 条 1..20，缺省 10。'),
      },
      required: ['recordId', 'queries'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => refineResearchCandidates(args),
  },
  {
    name: 'read_research_record',
    description:
      '读取法规研究记录：缺省返回记录索引（事实/争点/计划/候选池计数等结构摘要）；'
      + '传 lawIds + maxChars 直接分页恢复已保存的精确正文（nextOffset 非空 = 非全文，用 offset 续页）。'
      + '遇上下文压缩或进度恢复时用它，不访问 SQLite 或任意本地文件。',
    inputSchema: {
      type: 'object',
      properties: {
        recordId: string('研究记录 id（rr_…）。'),
        lawIds: { type: 'array', items: { type: 'string' }, description: '可选 WJBS 数组：分页读这些法规的已存正文。' },
        maxChars: number('可选单页字符预算（200..200000，缺省 40000）。'),
        offset: number('可选续页偏移（上一次 nextOffset）。'),
      },
      required: ['recordId'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => readResearchRecord(args),
  },
  {
    name: 'update_research_record',
    description:
      '写入法规研究记录进度：已知/待明事实、争点、检索计划、发现笔记、未读候选、待核问题与下一步。'
      + '只记录可核验的工作成果，不记录内部思考；原始问题（question）建后不可改写。'
      + '不带 recordId 且带 title/question 时新建记录（返回新 recordId）。',
    inputSchema: {
      type: 'object',
      properties: {
        recordId: string('研究记录 id（rr_…）；缺省 = 新建记录。'),
        title: string('新建时的标题。'),
        question: string('新建时的原始问题（建后不可改写）。'),
        facts: { type: 'object', description: '{known[],unknown[]} 已知/待明事实（整组替换）。' },
        issues: { type: 'array', items: { type: 'string' }, description: '争点清单（整组替换）。' },
        plan: { type: 'array', items: { type: 'string' }, description: '检索计划（整组替换）。' },
        notes: { type: 'array', items: { type: 'object' }, description: '发现笔记 [{at,text}]（整组替换）。' },
        candidates: { type: 'array', items: { type: 'object' }, description: '候选池 [{lawId,title?,articleNo?,query?,status,savedAt}]（整组替换）。' },
        questions: { type: 'array', items: { type: 'string' }, description: '待核问题（整组替换）。' },
        nextSteps: { type: 'array', items: { type: 'string' }, description: '下一步（整组替换）。' },
      },
      additionalProperties: false,
    },
    policy: 'on-request',
    run: (args) => updateResearchRecord(args),
  },
  {
    name: 'list_cases',
    description: '列出案件主档（案件列表）。需要具体案件内容时用 get_case。',
    inputSchema: {
      type: 'object',
      properties: { limit: number('最多返回条数 1..100，缺省 20。') },
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => listCases(args),
  },
  {
    name: 'get_case',
    description: '按案件 id 读取案件主档单行（标题/案号/当事人/阶段等）。',
    inputSchema: {
      type: 'object',
      properties: { caseId: string('案件 id。') },
      required: ['caseId'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => getCase(args),
  },
  {
    name: 'list_case_files',
    description: '列出某案件的证据材料清单（名称/标签/大小/是否有已登记全文），不出正文；读正文用 read_case_material。',
    inputSchema: {
      type: 'object',
      properties: { caseId: string('案件 id。') },
      required: ['caseId'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => listCaseFiles(args),
  },
  {
    name: 'search_workspace',
    description: '在已登记全文的证据材料中做确定性全文检索（LIKE 口径），返回命中材料与片段。',
    inputSchema: {
      type: 'object',
      properties: { query: string('检索关键词。') },
      required: ['query'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => searchWorkspace(args),
  },
  {
    name: 'read_case_material',
    description: '读取一件证据材料已登记的全文文本（extract 登记后的文本面）。',
    inputSchema: {
      type: 'object',
      properties: { evidenceId: string('证据 id。') },
      required: ['evidenceId'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => readCaseMaterial(args),
  },
  {
    name: 'list_skill_resources',
    description: '列出某技能包资源树（技能 root 下文件相对路径，≤200 项）。',
    inputSchema: {
      type: 'object',
      properties: { skillId: string('技能 id 或名称。') },
      required: ['skillId'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => listSkillResources(args),
  },
  {
    name: 'read_skill_resource',
    description: '读取技能包内一个资源文件全文（≤512KB；路径必须落在该技能 root 内）。',
    inputSchema: {
      type: 'object',
      properties: {
        skillId: string('技能 id 或名称。'),
        path: string('技能 root 内相对路径。'),
      },
      required: ['skillId', 'path'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => readSkillResource(args),
  },
  {
    name: 'search_skill_resources',
    description: '在技能包资源文件内做确定性子串检索（≤20 命中，各带片段）。',
    inputSchema: {
      type: 'object',
      properties: {
        skillId: string('技能 id 或名称。'),
        query: string('检索关键词。'),
      },
      required: ['skillId', 'query'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => searchSkillResources(args),
  },
  {
    name: 'list_documents',
    description: '列出文书清单（不出正文）；caseId 在场按案件过滤。读正文用 get_document。',
    inputSchema: {
      type: 'object',
      properties: { caseId: string('可选案件 id 过滤。') },
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => listDocuments(args),
  },
  {
    name: 'get_document',
    description: '按文书 id 读取文书（含正文内容）。',
    inputSchema: {
      type: 'object',
      properties: { documentId: string('文书 id。') },
      required: ['documentId'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => getDocument(args),
  },
  {
    name: 'search_documents',
    description: '按标题/正文确定性检索文书清单。',
    inputSchema: {
      type: 'object',
      properties: { query: string('检索关键词。') },
      required: ['query'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => searchDocuments(args),
  },
  {
    name: 'read_document_attachment',
    description: '读取附件内容（元数据 + dataBase64；线程作用域校验，越权具名 403）。',
    inputSchema: {
      type: 'object',
      properties: { attachmentId: string('附件 id。') },
      required: ['attachmentId'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args, ctx) => readDocumentAttachment(args, ctx),
  },
  {
    name: 'list_schedule',
    description: '按开始时间升序列出日程事件。',
    inputSchema: {
      type: 'object',
      properties: { limit: number('最多返回条数 1..100，缺省 50。') },
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => listSchedule(args),
  },
  {
    name: 'list_tasks',
    description: '倒序列出案件待办；caseId 在场按案件过滤（原版缺案返空数组语义同款）。',
    inputSchema: {
      type: 'object',
      properties: {
        caseId: string('可选案件 id 过滤。'),
        limit: number('最多返回条数 1..100，缺省 50。'),
      },
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => listTasks(args),
  },
  {
    name: 'check_party_conflict',
    description: '利益冲突核查：按当事方名称对案件当事人与客户名册做归一化四级匹配（全半角/括号/组织后缀归一、互含），命中带严重度与理由；核查与否都落一条台账记录（mutating，asking 策略下过审批门）。',
    inputSchema: {
      type: 'object',
      properties: { partyName: string('当事方名称。') },
      required: ['partyName'],
      additionalProperties: false,
    },
    policy: 'on-request',
    run: (args) => checkPartyConflict(args),
  },
];
