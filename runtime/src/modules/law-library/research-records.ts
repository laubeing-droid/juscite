/**
 * 法规研究记录文件式 JSON 存储（原子 tmp+rename 写盘，原始 question 不可改写）。
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RuntimeApiError } from '../../contract/types.js';
import { isoNow } from '../../shared/runtime-utils.js';
import { splitSearchTerms } from './search-facets.js';

export interface ResearchRecord {
  id: string; title: string | null; question: string | null; createdAt: string; updatedAt: string;
  facts: { known: string[]; unknown: string[] }; issues: string[]; plan: string[];
  notes: { at: string; text: string }[];
  candidates: { lawId: string; title?: string; articleNo?: string; query?: string; status: 'unread' | 'read' | 'inapplicable'; savedAt: string }[];
  passages: Record<string, { title?: string; articles: { code: string; text: string }[]; savedAt: string }>;
  questions: string[]; nextSteps: string[];
}

const RECORD_ID_RE = /^rr_[A-Za-z0-9-]{6,64}$/;
const WRITABLE_KEYS = ['title', 'facts', 'issues', 'plan', 'notes', 'candidates', 'passages', 'questions', 'nextSteps'] as const;

export class ResearchRecordStore {
  constructor(private readonly dir: string) {}

  private pathOf(id: string): string {
    if (!RECORD_ID_RE.test(id)) throw new RuntimeApiError('validation_error', `research record id must match ${RECORD_ID_RE.source}`, 400);
    return join(this.dir, `${id}.json`);
  }

  create(input: { title?: unknown; question?: unknown } = {}): ResearchRecord {
    const now = isoNow();
    const record: ResearchRecord = {
      id: `rr_${randomUUID()}`,
      title: typeof input.title === 'string' && input.title.trim() ? input.title.trim() : null,
      question: typeof input.question === 'string' && input.question.trim() ? input.question.trim() : null,
      createdAt: now, updatedAt: now, facts: { known: [], unknown: [] },
      issues: [], plan: [], notes: [], candidates: [], passages: {}, questions: [], nextSteps: [],
    };
    this.write(record);
    return record;
  }

  get(id: string): ResearchRecord {
    const raw = readFileSync(this.pathOf(id), 'utf8');
    try { return JSON.parse(raw) as ResearchRecord; }
    catch { throw new RuntimeApiError('internal_error', `research record file is not valid JSON: ${id}`, 500); }
  }

  patch(id: string, patch: Record<string, unknown>): ResearchRecord {
    const record = this.get(id);
    if (patch.question !== undefined && patch.question !== record.question) throw new RuntimeApiError('validation_error', 'research record question is immutable (原始问题不可改写)', 400);
    if (patch.id !== undefined && patch.id !== id) throw new RuntimeApiError('validation_error', 'research record id is immutable', 400);
    const next: ResearchRecord = { ...record };
    const writable = next as unknown as Record<string, unknown>;
    for (const key of WRITABLE_KEYS) if (patch[key] !== undefined) writable[key] = patch[key];
    next.updatedAt = isoNow();
    this.write(next);
    return next;
  }

  readArticles(id: string, options: { lawIds?: readonly string[]; maxChars?: number; offset?: number } = {}) {
    const record = this.get(id);
    const wanted = (options.lawIds ?? []).filter((s) => s.trim());
    const keys = Object.keys(record.passages).filter((k) => wanted.length === 0 || wanted.includes(k));
    const maxChars = Math.min(Math.max(Math.floor(options.maxChars ?? 40_000), 200), 200_000);
    const offset = Math.max(Math.floor(options.offset ?? 0), 0);
    const chunks: string[] = [];
    for (const key of keys) {
      const passage = record.passages[key]!;
      chunks.push(`《${passage.title ?? key}》[${key}]`);
      for (const a of passage.articles) chunks.push(`${a.code || '（无条号）'}\n${a.text}`);
    }
    const full = chunks.join('\n\n');
    return { lawIds: keys, content: full.slice(offset, offset + maxChars), nextOffset: offset + maxChars < full.length ? offset + maxChars : null, totalChars: full.length };
  }

  refine(id: string, queries: readonly string[], topK = 10) {
    const record = this.get(id);
    const terms: string[] = [];
    for (const q of queries.slice(0, 5)) for (const t of splitSearchTerms(String(q))) if (!terms.includes(t)) terms.push(t);
    if (!terms.length) throw new RuntimeApiError('validation_error', 'refine needs at least one usable query term', 400);
    const pool = new Map<string, { title?: string; query?: string; status: string }>();
    for (const c of record.candidates) pool.set(c.lawId, { title: c.title, query: c.query, status: c.status });
    for (const [lawId, p] of Object.entries(record.passages)) if (!pool.has(lawId)) pool.set(lawId, { title: p.title, status: 'read' });
    const ranked = [...pool.entries()].map(([lawId, entry], ord) => {
      const hits: string[] = [];
      let score = 0;
      const title = entry.title ?? '', query = entry.query ?? '';
      const text = record.passages[lawId]?.articles.map((a) => a.text).join('\n').toLowerCase() ?? '';
      for (const term of terms) {
        const lt = term.toLowerCase();
        if (title.toLowerCase().includes(lt)) { score += 2; if (!hits.includes(term)) hits.push(term); }
        if (text.includes(lt)) { score += 1; if (!hits.includes(term)) hits.push(term); }
        if (query.toLowerCase().includes(lt)) { score += 1; if (!hits.includes(term)) hits.push(term); }
      }
      return { lawId, title, score, hits, status: entry.status, ord };
    });
    const k = Math.min(Math.max(Math.floor(topK), 1), 20);
    return {
      queries: terms, poolSize: pool.size,
      ranked: ranked.sort((a, b) => b.score - a.score || a.ord - b.ord).slice(0, k).map(({ lawId, title, score, hits, status }) => ({ lawId, title, score, hits, status })),
    };
  }

  savePassages(id: string, lawId: string, title: string | undefined, articles: readonly { contentCode: string; text: string }[]): void {
    const record = this.get(id), now = isoNow();
    record.passages = { ...record.passages, [lawId]: { ...(title ? { title } : {}), articles: articles.map((a) => ({ code: a.contentCode, text: a.text })), savedAt: now } };
    record.notes = [...record.notes, { at: now, text: `saved ${articles.length} article(s) of 《${title ?? lawId}》[${lawId}]` }];
    record.updatedAt = now;
    this.write(record);
  }

  private write(record: ResearchRecord): void {
    mkdirSync(this.dir, { recursive: true });
    const tmp = join(this.dir, `.${record.id}.${process.pid}.tmp`);
    writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8');
    renameSync(tmp, this.pathOf(record.id));
  }
}
