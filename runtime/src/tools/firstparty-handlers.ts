/**
 * 一方 24 工具执行器（cases / evidence / skills / documents / schedule / tasks / law-library）。
 */
import { errorMessage } from '../shared/runtime-utils.js';
import { runtimeFetch } from './runtime-face.js';
import { ToolError, ToolResultIsError } from './tool-result.js';

const CASES = '/v1/dsh/plugin-api/api/juscite-cases';
const DOCUMENTS = '/v1/dsh/plugin-api/api/juscite-docs/shelf';
const SCHEDULE = '/v1/dsh/plugin-api/api/juscite-schedule-links';
const TASKS = '/v1/dsh/plugin-api/api/juscite-butler';
const SKILLS_FACE = '/v1/dsh/plugin-api/api/juscite-skills-catalog';
const LAW = '/v1/juscite.law.library';

async function face(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await runtimeFetch(path, { method, ...(body !== undefined ? { body } : {}) });
  if (res.status < 200 || res.status >= 300) {
    throw new ToolError(`${method} ${path} failed (${res.status}): ${String(res.body?.message ?? res.body?.error ?? `face ${method} ${path} -> ${res.status}`)}`);
  }
  return (res.body ?? {}) as Record<string, unknown>;
}

const requireStr = (args: Record<string, unknown>, key: string): string => {
  if (typeof args[key] !== 'string' || !(args[key] as string).trim()) throw new ToolError(`${key} must be a non-empty string`);
  return (args[key] as string).trim();
};
const optionalStr = (args: Record<string, unknown>, key: string): string | undefined =>
  typeof args[key] === 'string' && (args[key] as string).trim() ? (args[key] as string).trim() : undefined;
const clampInt = (args: Record<string, unknown>, key: string, min: number, max: number, fb: number): number =>
  Math.min(Math.max(typeof args[key] === 'number' && Number.isFinite(args[key] as number) ? Math.floor(args[key] as number) : fb, min), max);

export const listCases = (a: Record<string, unknown>) => face('GET', `${CASES}/cases?limit=${clampInt(a, 'limit', 1, 100, 20)}`);
export const getCase = (a: Record<string, unknown>) => face('GET', `${CASES}/cases/get?id=${encodeURIComponent(requireStr(a, 'caseId'))}`);
export const listCaseFiles = (a: Record<string, unknown>) => face('GET', `${CASES}/evidence?caseId=${encodeURIComponent(requireStr(a, 'caseId'))}`);
export const searchWorkspace = (a: Record<string, unknown>) => face('GET', `${CASES}/evidence/search?q=${encodeURIComponent(requireStr(a, 'query'))}`);
export const readCaseMaterial = (a: Record<string, unknown>) => face('GET', `${CASES}/evidence/text?evidenceId=${encodeURIComponent(requireStr(a, 'evidenceId'))}`);
export const checkPartyConflict = (a: Record<string, unknown>) => face('POST', `${CASES}/conflicts`, { queryName: requireStr(a, 'partyName') });

async function unwrapSkillError(bodyPromise: Promise<Record<string, unknown>>): Promise<Record<string, unknown> | ToolResultIsError> {
  const body = await bodyPromise;
  return typeof body.error === 'string' ? new ToolResultIsError({ error: body.error }) : body;
}
export const listSkillResources = (a: Record<string, unknown>) => unwrapSkillError(face('GET', `${SKILLS_FACE}/resources?skill=${encodeURIComponent(requireStr(a, 'skillId'))}`));
export const readSkillResource = (a: Record<string, unknown>) => unwrapSkillError(face('GET', `${SKILLS_FACE}/resource?skill=${encodeURIComponent(requireStr(a, 'skillId'))}&path=${encodeURIComponent(requireStr(a, 'path'))}`));
export const searchSkillResources = (a: Record<string, unknown>) => unwrapSkillError(face('POST', `${SKILLS_FACE}/resources-search`, { skillId: requireStr(a, 'skillId'), query: requireStr(a, 'query') }));

export const listDocuments = (a: Record<string, unknown>) => { const c = optionalStr(a, 'caseId'); return face('GET', `${DOCUMENTS}/documents${c ? `?caseId=${encodeURIComponent(c)}` : ''}`); };
export const getDocument = (a: Record<string, unknown>) => face('GET', `${DOCUMENTS}/documents/get?id=${encodeURIComponent(requireStr(a, 'documentId'))}`);
export const searchDocuments = (a: Record<string, unknown>) => face('GET', `${DOCUMENTS}/documents/search?q=${encodeURIComponent(requireStr(a, 'query'))}`);
export const readDocumentAttachment = (a: Record<string, unknown>, ctx: { threadId: string; workspace?: string }) => {
  const params = new URLSearchParams({ thread_id: ctx.threadId });
  if (ctx.workspace) params.set('workspace', ctx.workspace);
  return face('GET', `/v1/attachments/${encodeURIComponent(requireStr(a, 'attachmentId'))}/content?${params.toString()}`);
};
export const listSchedule = (a: Record<string, unknown>) => face('GET', `${SCHEDULE}/events?limit=${clampInt(a, 'limit', 1, 100, 50)}`);
export const listTasks = (a: Record<string, unknown>) => {
  const params = new URLSearchParams({ limit: String(clampInt(a, 'limit', 1, 100, 50)) });
  const c = optionalStr(a, 'caseId');
  if (c) params.set('caseId', c);
  return face('GET', `${TASKS}/tasks?${params.toString()}`);
};

export async function searchLaws(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const q = requireStr(args, 'query'), scope = optionalStr(args, 'scope');
  if (scope !== undefined && scope !== 'documents' && scope !== 'articles') throw new ToolError("scope must be 'documents' | 'articles'");
  return face('GET', `${LAW}/search?${new URLSearchParams({ q, limit: String(clampInt(args, 'limit', 1, 100, 20)), scope: scope ?? 'articles' }).toString()}`);
}

export async function searchLawsBatch(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const queries = Array.isArray(args.queries) ? args.queries.map(String).map((s) => s.trim()).filter(Boolean) : [];
  if (!queries.length) throw new ToolError('queries must be a non-empty string array');
  if (queries.length > 5) throw new ToolError('at most 5 queries per batch call');
  const limit = clampInt(args, 'limit', 1, 20, 5), results: Record<string, unknown>[] = [];
  for (const q of queries) {
    try {
      const body = await face('GET', `${LAW}/search?${new URLSearchParams({ q, limit: String(limit), scope: 'articles' }).toString()}`);
      results.push({ query: q, count: Number(body.matched ?? 0), documents: body.items ?? [], articles: body.articles ?? [] });
    } catch (err) { results.push({ query: q, error: errorMessage(err) }); }
  }
  return { queries: queries.length, results };
}

export const getLaw = (a: Record<string, unknown>) => face('GET', `${LAW}/documents/${encodeURIComponent(requireStr(a, 'lawId'))}`);
export const getLawHistory = (a: Record<string, unknown>) => face('GET', `${LAW}/documents/${encodeURIComponent(requireStr(a, 'lawId'))}/history`);

export async function getLawArticles(args: Record<string, unknown>, batch: boolean): Promise<Record<string, unknown>> {
  const key = requireStr(args, 'lawId'), raw = batch ? args.articleNos : args.articleNo;
  const codes = Array.isArray(raw) ? raw.map(String).map((s) => s.trim()).filter(Boolean) : typeof raw === 'string' && raw.trim() ? [raw.trim()] : [];
  if (batch && !codes.length) throw new ToolError('articleNos must be a non-empty string array');
  if (codes.length > 50) throw new ToolError('at most 50 article codes per call');
  const params = new URLSearchParams();
  if (codes.length) params.set('codes', codes.join(','));
  params.set('limit', String(batch ? codes.length : clampInt(args, 'limit', 1, 50, 10)));
  const body = await face('GET', `${LAW}/documents/${encodeURIComponent(key)}/articles?${params.toString()}`);
  const recordId = optionalStr(args, 'recordId');
  if (recordId) {
    try { await face('PATCH', `${LAW}/research-records/${encodeURIComponent(recordId)}`, { passagesPatch: { lawId: String(body.WJBS ?? key), title: body.BT ?? undefined, articles: (body.articles ?? []) as { contentCode: string; text: string }[] } }); }
    catch (err) { return { ...body, passageSaveError: errorMessage(err) }; }
  }
  return body;
}

export async function refineResearchCandidates(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const recordId = requireStr(args, 'recordId');
  const queries = Array.isArray(args.queries) ? args.queries.map(String).map((s) => s.trim()).filter(Boolean) : [];
  if (!queries.length) throw new ToolError('queries must be a non-empty string array');
  return face('POST', `${LAW}/research-records/${encodeURIComponent(recordId)}/refine`, { queries, topK: clampInt(args, 'topK', 1, 20, 10) });
}

export async function readResearchRecord(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const recordId = requireStr(args, 'recordId');
  const lawIds = Array.isArray(args.lawIds) ? args.lawIds.map(String).map((s) => s.trim()).filter(Boolean) : typeof args.lawIds === 'string' && args.lawIds.trim() ? args.lawIds.split(/[,，、]/).map((s) => s.trim()).filter(Boolean) : [];
  const params = new URLSearchParams();
  if (lawIds.length) params.set('law_ids', lawIds.join(','));
  if (typeof args.maxChars === 'number' && Number.isFinite(args.maxChars)) params.set('max_chars', String(Math.floor(args.maxChars)));
  if (typeof args.offset === 'number' && Number.isFinite(args.offset)) params.set('offset', String(Math.floor(args.offset)));
  const q = params.toString();
  return face('GET', `${LAW}/research-records/${encodeURIComponent(recordId)}${q ? `?${q}` : ''}`);
}

export async function updateResearchRecord(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const recordId = optionalStr(args, 'recordId');
  if (!recordId) {
    const title = optionalStr(args, 'title'), question = optionalStr(args, 'question');
    if (!title && !question) throw new ToolError('update_research_record without recordId needs a title or question (creates the record)');
    return face('POST', `${LAW}/research-records`, { ...(title ? { title } : {}), ...(question ? { question } : {}) });
  }
  const patch: Record<string, unknown> = {};
  for (const k of ['title', 'question', 'facts', 'issues', 'plan', 'notes', 'candidates', 'questions', 'nextSteps'] as const) if (args[k] !== undefined) patch[k] = args[k];
  if (!Object.keys(patch).length) throw new ToolError('update_research_record needs at least one patch field (facts/issues/plan/notes/candidates/questions/nextSteps)');
  return face('PATCH', `${LAW}/research-records/${encodeURIComponent(recordId)}`, patch);
}
