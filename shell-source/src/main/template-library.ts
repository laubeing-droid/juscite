/**
 * Template library — docs plugin as the single template library (#122 步7，验收⑥).
 * 零 Electron 依赖：transport/store 以结构接口注入（探针可经 out/main 直驱）。
 */
import { builtInTemplates } from '../shared/builtin-templates.js';
import { DOCS_API_PREFIX, errorMessage } from './main-utils.js';

export interface RuntimeTransport {
  request(path: string, method: string, body?: string): Promise<{ ok: boolean; status: number; body: string }>;
}

export interface TemplateStoreFace {
  list(): Array<Record<string, unknown>>;
}

export interface DocsTemplate {
  id: string;
  name: string;
  kind: string;
  body: string;
  placeholders: string[];
  created_at: string;
  updated_at: string;
}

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
  createdAt: string;
  updatedAt: string;
}

async function docsRequest(
  runtime: RuntimeTransport,
  path: string,
  method: 'GET' | 'POST',
  body?: Record<string, unknown>
): Promise<{ ok: boolean; status: number; json: Record<string, unknown> | null }> {
  const res = await runtime.request(`${DOCS_API_PREFIX}${path}`, method, body === undefined ? undefined : JSON.stringify(body));
  let json: Record<string, unknown> | null = null;
  try {
    json = res.body === '' ? null : (JSON.parse(res.body) as Record<string, unknown>);
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json };
}

export function docsKindToCategory(kind: string): UserTemplateRecord['category'] {
  if (kind === '诉讼文书') return 'litigation';
  if (kind === '非诉文书') return 'non-litigation';
  return 'custom';
}

export function categoryToDocsKind(category: string): string {
  if (category === 'litigation') return '诉讼文书';
  if (category === 'non-litigation') return '非诉文书';
  return '自定义';
}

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

async function listDocsLibraryRaw(runtime: RuntimeTransport): Promise<DocsTemplate[]> {
  const res = await docsRequest(runtime, '/state', 'GET');
  if (!res.ok || res.json?.ok !== true) throw new Error(`docs 库不可达（/state -> HTTP ${res.status}）`);
  return Array.isArray(res.json.templates) ? (res.json.templates as DocsTemplate[]) : [];
}

export async function listDocsLibrary(runtime: RuntimeTransport): Promise<UserTemplateRecord[]> {
  return (await listDocsLibraryRaw(runtime)).map(docsTemplateToUserTemplate);
}

async function createDocsTemplate(runtime: RuntimeTransport, name: string, kind: string, body: string): Promise<UserTemplateRecord> {
  const res = await docsRequest(runtime, '/templates/create', 'POST', { name, kind, body });
  if (!res.ok || res.json?.ok !== true) throw new Error(`docs 模板创建失败（/templates/create -> HTTP ${res.status}）`);
  return docsTemplateToUserTemplate(res.json.template as DocsTemplate);
}

async function updateDocsTemplate(runtime: RuntimeTransport, id: string, name: string, kind: string, body: string): Promise<UserTemplateRecord> {
  const res = await docsRequest(runtime, '/templates/update', 'POST', { id, name, kind, body });
  if (!res.ok || res.json?.ok !== true) throw new Error(`docs 模板更新失败（/templates/update -> HTTP ${res.status}）`);
  return docsTemplateToUserTemplate(res.json.template as DocsTemplate);
}

export async function saveDocsTemplate(runtime: RuntimeTransport, record: Record<string, unknown>): Promise<UserTemplateRecord> {
  const name = typeof record.name === 'string' && record.name.trim() !== '' ? record.name.trim() : '';
  if (name === '') throw new Error('模板名称不能为空');
  const content = typeof record.content === 'string' ? record.content : '';
  const kind = categoryToDocsKind(typeof record.category === 'string' ? record.category : 'custom');
  const library = await listDocsLibraryRaw(runtime);
  const existing = typeof record.id === 'string' && record.id !== '' ? library.find((t) => t.id === record.id) : undefined;
  return existing ? updateDocsTemplate(runtime, existing.id, name, kind, content) : createDocsTemplate(runtime, name, kind, content);
}

export async function deleteDocsTemplate(runtime: RuntimeTransport, id: string): Promise<boolean> {
  const res = await docsRequest(runtime, '/templates/delete', 'POST', { id });
  if (!res.ok || res.json?.ok !== true) throw new Error(`docs 模板删除失败（/templates/delete -> HTTP ${res.status}）`);
  return true;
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

type ImportCandidate = { source: 'builtin' | 'local'; record: Record<string, unknown> };

async function importSingleCandidate(
  runtime: RuntimeTransport,
  candidate: ImportCandidate,
  byName: Map<string, DocsTemplate>,
  report: ImportReport
): Promise<void> {
  const name = typeof candidate.record.name === 'string' ? candidate.record.name.trim() : '';
  if (name === '') {
    report.failed.push({ source: candidate.source, name, action: 'failed', detail: '名字为空' });
    return;
  }
  if (byName.has(name)) {
    report.skipped.push({
      source: candidate.source, name, action: 'skipped', id: byName.get(name)?.id,
      detail: 'docs 已有同名（docs 内置为正 / 重跑幂等）'
    });
    return;
  }
  try {
    const kind = categoryToDocsKind(typeof candidate.record.category === 'string' ? candidate.record.category : 'custom');
    const content = typeof candidate.record.content === 'string' ? candidate.record.content : '';
    const saved = await createDocsTemplate(runtime, name, kind, content);
    byName.set(saved.name, { id: saved.id, name: saved.name, kind, body: content, placeholders: [], created_at: saved.createdAt, updated_at: saved.updatedAt });
    report.created.push({ source: candidate.source, name: saved.name, action: 'created', id: saved.id });
  } catch (error) {
    report.failed.push({ source: candidate.source, name, action: 'failed', detail: errorMessage(error) });
  }
}

/** 既有模板一次性导入（幂等可重跑）：壳内置 40 件 + 壳本地库 → docs 库。 */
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
    log?.(`模板导入跳过：${errorMessage(error)}`);
    return { ...report, ran: false };
  }
  const byName = new Map(library.map((t) => [t.name, t]));
  const candidates: ImportCandidate[] = [
    ...builtInTemplates.map((t) => ({ source: 'builtin' as const, record: { name: t.name, category: t.category, content: t.content } as Record<string, unknown> })),
    ...localTemplates.list().map((record) => ({ source: 'local' as const, record }))
  ];
  for (const candidate of candidates) await importSingleCandidate(runtime, candidate, byName, report);
  log?.(`模板导入对账：created=${report.created.length} skipped=${report.skipped.length} failed=${report.failed.length}`
    + (report.failed.length > 0 ? ` failed 明细=${JSON.stringify(report.failed)}` : ''));
  return report;
}
