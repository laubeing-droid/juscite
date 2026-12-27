/**
 * lccc 镜像分面聚合（#94）、流式确定性检索（#95）、条文与沿革读取。
 */
import { CONTENTS_CSV, DOCS_CSV, WJBS_PREFIX, mirrorFingerprint, scanCsvRows, zipRow } from './csv-mirror.js';

export interface FacetBucket { key: string; count: number }
export interface MirrorFacets {
  documents: number; byAuthority: FacetBucket[]; byYear: FacetBucket[];
  byFieldCode: { field: string; counts: FacetBucket[] }[]; fingerprint: string; scannedAt: number;
}
export interface MirrorSearchHit {
  WJBS: string; BT: string; FWZH: string | null; ZDJGMC: string | null;
  GBRQ: string | null; SXRQ: string | null; score: number; matchedIn: string[];
}
export interface MirrorArticleHit { wjbs: string; contentCode: string; snippet: string }
export interface MirrorSearchResult {
  q: string; scope: 'documents' | 'articles'; limit: number; matched: number;
  items: MirrorSearchHit[]; articles?: MirrorArticleHit[];
  articlesCollected?: number; articlesCapped?: boolean; note: string;
}
export interface LawArticleRow { wjbs: string; contentCode: string; text: string }

const FACET_AUTHORITY_TOP = 20;
const ARTICLES_COLLECT_CAP = 100;
const SNIPPET_WINDOW = 160;
const SEARCH_FIELDS = { title: 4, documentNumber: 3, authority: 2, id: 1 } as const;

function bucketSortDescThenKey(map: Map<string, number>): FacetBucket[] {
  return [...map.entries()].map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

export async function scanMirrorFacets(root: string): Promise<MirrorFacets> {
  const fingerprint = await mirrorFingerprint(root);
  let documents = 0;
  const byAuthority = new Map<string, number>(), byYear = new Map<string, number>();
  const byCode = new Map<string, Map<string, number>>();
  await scanCsvRows(root, DOCS_CSV, (header, cells) => {
    documents++;
    const col = (name: string): string => { const i = header.indexOf(name); return i >= 0 ? (cells[i] ?? '').trim() : ''; };
    const authority = col('ZDJGMC');
    if (authority) byAuthority.set(authority, (byAuthority.get(authority) ?? 0) + 1);
    const gbrq = col('GBRQ');
    if (/^\d{4}/.test(gbrq)) byYear.set(gbrq.slice(0, 4), (byYear.get(gbrq.slice(0, 4)) ?? 0) + 1);
    for (const field of ['FLFGDZWJFLDM', 'SXX'] as const) {
      const v = col(field);
      if (!v) continue;
      const m = byCode.get(field) ?? new Map<string, number>();
      m.set(v, (m.get(v) ?? 0) + 1);
      byCode.set(field, m);
    }
  });
  return {
    documents,
    byAuthority: bucketSortDescThenKey(byAuthority).slice(0, FACET_AUTHORITY_TOP),
    byYear: [...byYear.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0)),
    byFieldCode: [...byCode.entries()].map(([field, m]) => ({ field, counts: bucketSortDescThenKey(m) })),
    fingerprint, scannedAt: Date.now(),
  };
}

export function splitSearchTerms(q: string): string[] {
  const terms = q.trim().split(/[\s,，。；;、/|（）()【】\[\]《》“”"']+/u)
    .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((t) => Array.from(t).length >= 2);
  return [...new Set(terms)].slice(0, 8);
}

function cmpHit(a: MirrorSearchHit, b: MirrorSearchHit): number {
  if (a.score !== b.score) return b.score - a.score;
  const da = a.GBRQ ?? '', db = b.GBRQ ?? '';
  if (da !== db) return db.localeCompare(da);
  return a.WJBS < b.WJBS ? -1 : a.WJBS > b.WJBS ? 1 : 0;
}

function hitOf(header: string[], cells: string[], terms: string[]): MirrorSearchHit | null {
  const col = (name: string): string => { const i = header.indexOf(name); return i >= 0 ? (cells[i] ?? '').trim() : ''; };
  const wjbs = col('WJBS'), bt = col('BT'), fwzh = col('FWZH'), zdjgmc = col('ZDJGMC');
  let score = 0;
  const matchedIn: string[] = [];
  for (const [name, text, weight] of [
    ['title', bt, SEARCH_FIELDS.title], ['documentNumber', fwzh, SEARCH_FIELDS.documentNumber],
    ['authority', zdjgmc, SEARCH_FIELDS.authority], ['id', wjbs, SEARCH_FIELDS.id],
  ] as const) {
    const hits = terms.filter((t) => text.includes(t)).length;
    if (hits > 0) { score += hits * weight; matchedIn.push(name); }
  }
  if (score === 0) return null;
  return { WJBS: wjbs, BT: bt, FWZH: fwzh || null, ZDJGMC: zdjgmc || null, GBRQ: col('GBRQ') || null, SXRQ: col('SXRQ') || null, score, matchedIn };
}

export async function searchMirrorDocuments(root: string, terms: string[], limit: number): Promise<{ matched: number; items: MirrorSearchHit[] }> {
  let matched = 0;
  const top: MirrorSearchHit[] = [];
  await scanCsvRows(root, DOCS_CSV, (header, cells) => {
    const hit = hitOf(header, cells, terms);
    if (!hit) return;
    matched++;
    if (top.length < limit) { top.push(hit); top.sort(cmpHit); }
    else if (cmpHit(hit, top[top.length - 1]!) < 0) { top[top.length - 1] = hit; top.sort(cmpHit); }
  });
  return { matched, items: top };
}

function snippetOf(text: string, terms: string[]): string {
  let at = -1;
  for (const t of terms) { const i = text.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; }
  const start = Math.max(0, (at < 0 ? 0 : at) - 40);
  const value = text.slice(start, start + SNIPPET_WINDOW);
  return `${start > 0 ? '…' : ''}${value}${start + SNIPPET_WINDOW < text.length ? '…' : ''}`;
}

export async function searchMirrorArticles(root: string, terms: string[], limit: number): Promise<{ collected: number; capped: boolean; items: MirrorArticleHit[] }> {
  const collected: (MirrorArticleHit & { ord: number; hits: number })[] = [];
  let ord = 0;
  await scanCsvRows(root, CONTENTS_CSV, (header, cells) => {
    if (collected.length >= ARTICLES_COLLECT_CAP) return false;
    const wjbsCol = header.indexOf('DE_01001'), codeCol = header.indexOf('DE_02001'), textCol = header.indexOf('DE_02002');
    if (wjbsCol < 0 || textCol < 0) return;
    const text = (cells[textCol] ?? '').trim();
    if (!text) return;
    const hits = terms.filter((t) => text.includes(t)).length;
    if (hits === 0) return;
    collected.push({ wjbs: (cells[wjbsCol] ?? '').trim(), contentCode: codeCol >= 0 ? (cells[codeCol] ?? '').trim() : '', snippet: snippetOf(text, terms), ord: ord++, hits });
  });
  const items = collected.sort((a, b) => b.hits - a.hits || a.ord - b.ord).slice(0, limit).map(({ wjbs, contentCode, snippet }) => ({ wjbs, contentCode, snippet }));
  return { collected: collected.length, capped: collected.length >= ARTICLES_COLLECT_CAP, items };
}

export async function readMirrorArticles(
  root: string, wjbs: string, options: { codes?: readonly string[]; limit?: number } = {},
): Promise<{ articles: LawArticleRow[]; missing: string[]; total: number; capped: boolean }> {
  const codes = (options.codes ?? []).filter((c) => c.trim());
  const codeSet = new Set(codes);
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 10), 1), 50);
  const wjbsBody = wjbs.startsWith(WJBS_PREFIX) ? wjbs.slice(WJBS_PREFIX.length) : '';
  const rows: LawArticleRow[] = [];
  const found = new Set<string>();
  let total = 0;
  await scanCsvRows(root, CONTENTS_CSV, (header, cells) => {
    const wjbsCol = header.indexOf('DE_01001'), codeCol = header.indexOf('DE_02001'), textCol = header.indexOf('DE_02002');
    if (wjbsCol < 0 || textCol < 0) return false;
    const cell = (cells[wjbsCol] ?? '').trim();
    if (cell !== wjbs && cell !== wjbsBody) return;
    const contentCode = codeCol >= 0 ? (cells[codeCol] ?? '').trim() : '';
    const text = (cells[textCol] ?? '').trim();
    if (!text || (codeSet.size > 0 && !codeSet.has(contentCode))) return;
    total += 1;
    found.add(contentCode);
    if (rows.length < limit) rows.push({ wjbs, contentCode, text });
  });
  return { articles: rows, missing: codes.filter((c) => !found.has(c)), total, capped: total > rows.length };
}

export async function readMirrorRelations(root: string, wjbs: string): Promise<{ header: string[]; relations: Record<string, string>[]; capped: boolean }> {
  const RELATIONS_CAP = 50;
  const wjbsBody = wjbs.startsWith(WJBS_PREFIX) ? wjbs.slice(WJBS_PREFIX.length) : '';
  const rows: Record<string, string>[] = [];
  let header: string[] = [], capped = false;
  await scanCsvRows(root, 'legal_relations.csv', (h, cells) => {
    header = h;
    if (capped) return;
    if (!cells.some((c) => c.includes(wjbs) || (wjbsBody !== '' && c.includes(wjbsBody)))) return;
    if (rows.length >= RELATIONS_CAP) { capped = true; return; }
    rows.push(zipRow(h, cells));
  });
  return { header, relations: rows, capped };
}
