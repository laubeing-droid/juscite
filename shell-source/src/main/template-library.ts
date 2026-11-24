/**
 * Template library — docs plugin as the single template library (#122 步7，验收⑥).
 *
 * 模板库归一（票面 #94 裁定原文「模板库只保留一份，归 docs 插件」）：
 *   - 壳 templates:list / templates:save / templates:delete 三 IPC 通道改道
 *     docs 插件同源 HTTP API（`/v1/dsh/plugin-api/api/juscite-docs/*`——#122 步3
 *     分派行上的真实 HTTP，与 DSH client 同一面）；docs 不可达时具名退回壳本地
 *     JSON 库（degraded 模式，逐条日志留痕）。
 *   - 既有模板一次性导入（幂等可重跑）：壳本地库既有模板 + 渲染端 40 内置模板
 *     → docs 库；对账清单逐条具名（created/skipped/failed）。名字冲突合并规则
 *     = docs 内置为正（民事起诉状/律师函两件先落库），壳侧同名者具名跳过。
 *   - templates:save-source（原始 DOCX 侧车）不动——学习/原件域属 #116（死按钮
 *     templates:learn/generate 无 handler，本件不越界）。
 *
 * 结构性映射损失（对账清单具名，#116 域收口）：docs doc_templates 只有
 * {name, kind, body, placeholders}——UserTemplate 的 description/fields 结构化
 * 元数据（label/type/options/required）/learningStatus/sourceDocument 不入 docs；
 * 读回面 fields=[] 交渲染端 withInferredTemplateFields 从 {{占位符}} 推断。
 *
 * 零 Electron 依赖：transport/store 以结构接口注入（探针可经 out/main 直驱）。
 */
import { builtInTemplates } from '../renderer/src/components/document-writing/legal-templates.js';

/** Minimal structural face of RuntimeSupervisor (bytes in/out, no domain logic). */
export interface RuntimeTransport {
  request(path: string, method: string, body?: string): Promise<{ ok: boolean; status: number; body: string }>;
}

/** Minimal structural face of the shell local template collection. */
export interface TemplateStoreFace {
  list(): Array<Record<string, unknown>>;
}

const DOCS_API = '/v1/dsh/plugin-api/api/juscite-docs';

export interface DocsTemplate {
  id: string;
  name: string;
  kind: string;
  body: string;
  placeholders: string[];
  created_at: string;
  updated_at: string;
}

/** UserTemplate shape (structural copy of shared/user-templates.ts; importing
 *  the shared module would pull zod into the main bundle for one type). */
export interface UserTemplateRecord {
  id: string;
  name: string;
  description: string;
  category: 'litigation' | 'non-litigation' | 'custom';
  content: string;
  fields: Array<Record<string, unknown>>;
  legalBasis?: string[];
  sourceFile?: string;
  sourceDocument?: { storedFileName: string; sha256: string };
  learningStatus?: 'idle' | 'analyzing' | 'done' | 'failed';
  learningError?: string;
  createdAt: string;
  updatedAt: string;
}

async function docsRequest(
  runtime: RuntimeTransport,
  path: string,
  method: 'GET' | 'POST',
  body?: Record<string, unknown>
): Promise<{ ok: boolean; status: number; json: Record<string, unknown> | null }> {
  const res = await runtime.request(
    `${DOCS_API}${path}`,
    method,
    body === undefined ? undefined : JSON.stringify(body)
  );
  let json: Record<string, unknown> | null = null;
  try {
    json = res.body === '' ? null : (JSON.parse(res.body) as Record<string, unknown>);
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json };
}

/** docs kind（自由文本）→ 壳三分类；未知 kind = custom。 */
export function docsKindToCategory(kind: string): UserTemplateRecord['category'] {
  if (kind === '诉讼文书') return 'litigation';
  if (kind === '非诉文书') return 'non-litigation';
  return 'custom';
}

/** 壳三分类 → docs kind（写面约定；两内置 docs kind 原词保留）。 */
export function categoryToDocsKind(category: string): string {
  if (category === 'litigation') return '诉讼文书';
  if (category === 'non-litigation') return '非诉文书';
  return '自定义';
}

/** docs 模板行 → UserTemplate（fields=[] 交渲染端占位符推断——见头注映射损失）。 */
export function docsTemplateToUserTemplate(row: DocsTemplate): UserTemplateRecord {
  return {
    id: row.id,
    name: row.name,
    description: '',
    category: docsKindToCategory(row.kind ?? ''),
    content: row.body ?? '',
    fields: [],
    createdAt: row.created_at ?? '',
    updatedAt: row.updated_at ?? ''
  };
}

/** 读取 docs 模板库全量（/state 的 templates 段）。失败具名抛错（调用方退回本地）。 */
export async function listDocsLibrary(runtime: RuntimeTransport): Promise<UserTemplateRecord[]> {
  const res = await docsRequest(runtime, '/state', 'GET');
  if (!res.ok || res.json?.ok !== true) {
    throw new Error(`docs 库不可达（/state -> HTTP ${res.status}）`);
  }
  const templates = Array.isArray(res.json.templates) ? (res.json.templates as DocsTemplate[]) : [];
  return templates.map(docsTemplateToUserTemplate);
}

/** docs templates/create 原语（name/kind/body；placeholders 交 docs 抽取）。 */
async function createDocsTemplate(
  runtime: RuntimeTransport,
  name: string,
  kind: string,
  body: string
): Promise<UserTemplateRecord> {
  const res = await docsRequest(runtime, '/templates/create', 'POST', { name, kind, body });
  if (!res.ok || res.json?.ok !== true) {
    throw new Error(`docs 模板创建失败（/templates/create -> HTTP ${res.status}）`);
  }
  return docsTemplateToUserTemplate(res.json.template as DocsTemplate);
}

/** docs templates/update 原语。 */
async function updateDocsTemplate(
  runtime: RuntimeTransport,
  id: string,
  name: string,
  kind: string,
  body: string
): Promise<UserTemplateRecord> {
  const res = await docsRequest(runtime, '/templates/update', 'POST', { id, name, kind, body });
  if (!res.ok || res.json?.ok !== true) {
    throw new Error(`docs 模板更新失败（/templates/update -> HTTP ${res.status}）`);
  }
  return docsTemplateToUserTemplate(res.json.template as DocsTemplate);
}

/**
 * Upsert 一个模板到 docs 库：id 命中 → templates/update；否则 templates/create
 * （docs 派发新 id——渲染端保存返回值即携带新 id 的正本记录）。
 */
export async function saveDocsTemplate(
  runtime: RuntimeTransport,
  record: Record<string, unknown>
): Promise<UserTemplateRecord> {
  const name = typeof record.name === 'string' && record.name.trim() !== '' ? record.name.trim() : '';
  if (name === '') throw new Error('模板名称不能为空');
  const content = typeof record.content === 'string' ? record.content : '';
  const kind = categoryToDocsKind(typeof record.category === 'string' ? record.category : 'custom');
  const library = await listDocsLibraryRaw(runtime);
  const existing = typeof record.id === 'string' && record.id !== ''
    ? library.find((t) => t.id === record.id)
    : undefined;
  if (existing) {
    return updateDocsTemplate(runtime, existing.id, name, kind, content);
  }
  return createDocsTemplate(runtime, name, kind, content);
}

/** 删除 docs 库模板（POST /templates/delete）。 */
export async function deleteDocsTemplate(runtime: RuntimeTransport, id: string): Promise<boolean> {
  const res = await docsRequest(runtime, '/templates/delete', 'POST', { id });
  if (!res.ok || res.json?.ok !== true) {
    throw new Error(`docs 模板删除失败（/templates/delete -> HTTP ${res.status}）`);
  }
  return true;
}

/** /state 原样模板行（导入对账用，不做 UserTemplate 映射）。 */
async function listDocsLibraryRaw(runtime: RuntimeTransport): Promise<DocsTemplate[]> {
  const res = await docsRequest(runtime, '/state', 'GET');
  if (!res.ok || res.json?.ok !== true) {
    throw new Error(`docs 库不可达（/state -> HTTP ${res.status}）`);
  }
  return Array.isArray(res.json.templates) ? (res.json.templates as DocsTemplate[]) : [];
}

export interface ImportEntry {
  source: 'builtin' | 'local';
  name: string;
  action: 'created' | 'skipped' | 'failed';
  id?: string;
  detail?: string;
}

export interface ImportReport {
  ran: boolean;
  created: ImportEntry[];
  skipped: ImportEntry[];
  failed: ImportEntry[];
}

/**
 * 既有模板一次性导入（幂等可重跑）：壳内置 40 件（渲染端 legal-templates 数据）
 * + 壳本地库既有模板 → docs 库。按名字对账：docs 已有同名 = skipped（docs 内置
 * 为正的合并规则；重跑时上轮 created 也按名命中 skipped = 幂等）。返回对账清单
 * （created/skipped/failed 逐条具名），不静默丢。
 */
export async function importTemplatesOnce(
  runtime: RuntimeTransport,
  localTemplates: TemplateStoreFace,
  log?: (message: string) => void
): Promise<ImportReport> {
  const report: ImportReport = { ran: true, created: [], skipped: [], failed: [] };
  let library: DocsTemplate[];
  try {
    library = await listDocsLibraryRaw(runtime);
  } catch (error) {
    log?.(`模板导入跳过：${error instanceof Error ? error.message : String(error)}`);
    return { ...report, ran: false };
  }
  const byName = new Map(library.map((t) => [t.name, t]));

  type Candidate = { source: 'builtin' | 'local'; record: Record<string, unknown> };
  const candidates: Candidate[] = [
    ...builtInTemplates.map((t) => ({
      source: 'builtin' as const,
      record: { name: t.name, category: t.category, content: t.content } as Record<string, unknown>
    })),
    ...localTemplates.list().map((record) => ({ source: 'local' as const, record }))
  ];

  for (const candidate of candidates) {
    const name = typeof candidate.record.name === 'string' ? candidate.record.name.trim() : '';
    const label = `${candidate.source}:${name}`;
    if (name === '') {
      report.failed.push({ source: candidate.source, name, action: 'failed', detail: '名字为空' });
      continue;
    }
    if (byName.has(name)) {
      report.skipped.push({
        source: candidate.source,
        name,
        action: 'skipped',
        id: byName.get(name)?.id,
        detail: 'docs 已有同名（docs 内置为正 / 重跑幂等）'
      });
      continue;
    }
    try {
      const kind = categoryToDocsKind(typeof candidate.record.category === 'string' ? candidate.record.category : 'custom');
      const content = typeof candidate.record.content === 'string' ? candidate.record.content : '';
      const saved = await createDocsTemplate(runtime, name, kind, content);
      byName.set(saved.name, {
        id: saved.id, name: saved.name, kind,
        body: content, placeholders: [], created_at: saved.createdAt, updated_at: saved.updatedAt
      });
      report.created.push({ source: candidate.source, name: saved.name, action: 'created', id: saved.id });
    } catch (error) {
      report.failed.push({
        source: candidate.source,
        name,
        action: 'failed',
        detail: error instanceof Error ? error.message : String(error)
      });
    }
  }
  log?.(
    `模板导入对账：created=${report.created.length} skipped=${report.skipped.length} failed=${report.failed.length}`
    + (report.failed.length > 0 ? ` failed 明细=${JSON.stringify(report.failed)}` : '')
  );
  return report;
}
