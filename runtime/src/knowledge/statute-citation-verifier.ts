/**
 * 批7-07（issue #25）· 法条引证核验面（确定性正则+状态机解析与逐条范围记账）。
 * Split from knowledge/citation-verifier.ts (re-exported there for backwards compatibility).
 */

export type StatuteGateLike = {
  decision: 'ALLOWED' | 'BLOCKED' | 'UNKNOWN';
  code: string;
  status_label: string | null;
  replacement?: unknown;
  replacement_reason?: string;
  reasons?: readonly string[];
};

export interface StatuteDocRow {
  WJBS: string;
  BT: string;
  SXX?: string;
  DE_01018?: string;
  SXRQ?: string;
  SHXRQ?: string;
}

export const STATUTE_STATUS_CURRENT = '现行';
export const STATUTE_STATUS_AMENDED = '已修订';
export const STATUTE_STATUS_ABOLISHED = '已废止';
export const STATUTE_STATUS_SUPERSEDED = '替代';
export const STATUTE_STATUS_FABRICATED = '虚构';
export const STATUTE_STATUS_EXPIRED = '失效';
export const STATUTE_STATUS_MISCITED = '误引';
export const STATUTE_STATUS_UNKNOWN = '未知';

export type StatuteStatus =
  | typeof STATUTE_STATUS_CURRENT | typeof STATUTE_STATUS_AMENDED
  | typeof STATUTE_STATUS_ABOLISHED | typeof STATUTE_STATUS_SUPERSEDED
  | typeof STATUTE_STATUS_FABRICATED | typeof STATUTE_STATUS_EXPIRED
  | typeof STATUTE_STATUS_MISCITED | typeof STATUTE_STATUS_UNKNOWN;

export const STATUTE_NEVER_FULLY_VERIFIED: readonly StatuteStatus[] = [
  STATUTE_STATUS_FABRICATED, STATUTE_STATUS_EXPIRED, STATUTE_STATUS_MISCITED,
];

export class StatuteCitationError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = 'StatuteCitationError';
  }
}

const DATE8_RE_STATUTE = /^\d{8}$/;
const LOCAL_FACE_NAME = 'lccc 唯一镜像（documents CSV BT 精确对表）';
const LOCAL_ONLY_DEGRADATION = {
  chain: 'local_only',
  reason: '主仓形态=lccc 唯一镜像本地段：本地未命中≠全局不存在；无付费/web 段可声明（law-library.ts 批5-01 具名不搬同口径），不据此自采、不编造',
} as const;

const CN_DIGITS: Record<string, number> = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

export function parseCnNumeral(text: string): number | null {
  if (!text) return null;
  let total = 0, current = 0, sawDigit = false;
  for (const ch of text) {
    if (ch in CN_DIGITS) { current = current * 10 + CN_DIGITS[ch]!; sawDigit = true; }
    else if (ch in CN_UNITS) {
      if (!sawDigit || current === 0) current = 1;
      total += current * CN_UNITS[ch]!;
      current = 0; sawDigit = false;
    } else return null;
  }
  return total + current;
}

const STATUTE_NUMERAL = '[零一二三四五六七八九十百千]+';
const ARTICLE_RE = new RegExp(`第(${STATUTE_NUMERAL})条(?:之(${STATUTE_NUMERAL}))?`, 'g');
const SUBREF_RE = /第(?:[一二三四五六七八九十百千零]+|[0-9]+)[款项]/y;
const TITLE_RE = /《([^《》\n]{1,120})》/g;
const SENTENCE_END = new Set(['。', '；', '\n', '\r']);
const QUOTE_OPEN: Record<string, string> = { '\u201c': '\u201d', '「': '」', '"': '"' };

export function stripCitationDecorations(text: string): string {
  let out = '';
  for (const ch of text) {
    if (ch === '*' || ch === '-' || ch === ' ' || ch === '\u3000' || ch === '\t' || ch === '>') continue;
    out += ch;
  }
  return out;
}

export interface StatuteArticleRow { code: string; text: string; }

export function groupStatuteArticleRows(rows: readonly StatuteArticleRow[]): Map<string, string> {
  const articleStart = new RegExp(`^(?:第(${STATUTE_NUMERAL})条)(?:之(${STATUTE_NUMERAL}))?`);
  const articles = new Map<string, string>();
  let currentKey: string | null = null;
  const chunks: string[] = [];
  for (const row of rows) {
    const stripped = row.text.trim();
    const match = stripped ? articleStart.exec(stripped) : null;
    if (match) {
      const num = parseCnNumeral(match[1]!);
      if (num === null) continue;
      if (currentKey !== null) articles.set(currentKey, chunks.join('\n'));
      currentKey = String(num) + (match[2] ? `之${match[2]}` : '');
      chunks.length = 0;
      chunks.push(row.text);
    } else if (currentKey !== null) {
      chunks.push(row.text);
    }
  }
  if (currentKey !== null) articles.set(currentKey, chunks.join('\n'));
  return articles;
}

export interface StatuteCitation {
  span: [number, number];
  citationText: string;
  title: string;
  articleRef: string | null;
  articleNumber: number | null;
  articleSub: string | null;
  subrefs: string;
  quote: string | null;
}

function scanCitationSegment(text: string, start: number): { end: number; quote: string | null } {
  let inQuote: string | null = null, quote: string | null = null, quoteStart = -1, i = start;
  while (i < text.length) {
    const ch = text[i]!;
    if (inQuote !== null) {
      if (ch === inQuote) { if (quote === null) quote = text.slice(quoteStart + 1, i); inQuote = null; }
    } else if (ch in QUOTE_OPEN) {
      inQuote = QUOTE_OPEN[ch]!;
      if (quoteStart < 0) quoteStart = i;
    } else if (SENTENCE_END.has(ch) || ch === '《') {
      return { end: i, quote };
    }
    i += 1;
  }
  return { end: text.length, quote };
}

export function parseStatuteCitations(text: string): StatuteCitation[] {
  if (typeof text !== 'string' || !text) return [];
  const results: StatuteCitation[] = [];
  TITLE_RE.lastIndex = 0;
  let titleMatch: RegExpExecArray | null;
  while ((titleMatch = TITLE_RE.exec(text)) !== null) {
    const title = titleMatch[1]!, titleEnd = titleMatch.index + titleMatch[0].length;
    const { end: segEnd, quote } = scanCitationSegment(text, titleEnd);
    const tail = text.slice(titleEnd, segEnd);
    const articleMatches = [...tail.matchAll(ARTICLE_RE)];
    if (articleMatches.length === 0) {
      results.push({ span: [titleMatch.index, titleEnd], citationText: titleMatch[0], title, articleRef: null, articleNumber: null, articleSub: null, subrefs: '', quote });
      continue;
    }
    let cursor = 0;
    for (const art of articleMatches) {
      const num = parseCnNumeral(art[1]!);
      if (num === null) continue;
      let subrefText = '', probeTail = art.index + art[0].length;
      SUBREF_RE.lastIndex = probeTail;
      for (;;) {
        const sub = SUBREF_RE.exec(tail);
        if (!sub) break;
        subrefText += sub[0]; probeTail = SUBREF_RE.lastIndex;
      }
      results.push({
        span: [titleMatch.index, titleEnd + probeTail],
        citationText: titleMatch[0] + tail.slice(art.index, probeTail),
        title, articleRef: art[0], articleNumber: num, articleSub: art[2] ?? null, subrefs: subrefText, quote: cursor === 0 ? quote : null,
      });
      cursor += 1;
    }
  }
  results.sort((a, b) => a.span[0] - b.span[0]);
  return results;
}

export interface StatuteVersionResolution {
  rows: readonly StatuteDocRow[];
  chosen: string | null;
  gate: StatuteGateLike | null;
  ambiguous: boolean;
  gates?: Record<string, StatuteGateLike>;
}

export function resolveStatuteVersion(rows: readonly StatuteDocRow[], asOf: string, gateOf: (row: StatuteDocRow) => StatuteGateLike): StatuteVersionResolution {
  if (rows.length === 0) return { rows: [], chosen: null, gate: null, ambiguous: false };
  if (rows.length === 1) return { rows, chosen: rows[0]!.WJBS, gate: gateOf(rows[0]!), ambiguous: false };
  const gates: Record<string, StatuteGateLike> = {};
  for (const row of rows) gates[row.WJBS] = gateOf(row);
  const allowed = Object.keys(gates).filter((w) => gates[w]!.decision === 'ALLOWED');
  let chosenWjbs: string | null = null, ambiguous = false;
  if (allowed.length === 1) chosenWjbs = allowed[0]!;
  else if (allowed.length > 1) ambiguous = true;
  else {
    const eligible = rows.filter((r) => r.SXRQ && r.SXRQ <= asOf);
    if (eligible.length === 0) ambiguous = true;
    else {
      const latest = eligible.reduce((acc, r) => (r.SXRQ! > acc ? r.SXRQ! : acc), '');
      const tied = eligible.filter((r) => r.SXRQ === latest);
      if (tied.length !== 1) ambiguous = true;
      else chosenWjbs = tied[0]!.WJBS;
    }
  }
  return chosenWjbs === null
    ? { rows, chosen: null, gate: null, ambiguous, gates }
    : { rows, chosen: chosenWjbs, gate: gates[chosenWjbs]!, ambiguous, gates };
}

export function newerSameTitleExists(rows: readonly StatuteDocRow[], chosenWjbs: string): boolean {
  const chosen = rows.find((r) => r.WJBS === chosenWjbs);
  return Boolean(chosen?.SXRQ && rows.some((r) => r.WJBS !== chosenWjbs && r.SXRQ && r.SXRQ > chosen.SXRQ!));
}

export function statuteStatusFromGate(gate: StatuteGateLike, newerExists: boolean): StatuteStatus {
  if (gate.decision === 'ALLOWED') return STATUTE_STATUS_CURRENT;
  const code = gate.code ?? '';
  if (code === 'ABOLISHED_NOT_CITABLE') return newerExists ? STATUTE_STATUS_SUPERSEDED : STATUTE_STATUS_ABOLISHED;
  if (code === 'SUPERSEDED_NOT_CITABLE') {
    if (newerExists) return STATUTE_STATUS_SUPERSEDED;
    return gate.status_label === '已修改' ? STATUTE_STATUS_AMENDED : STATUTE_STATUS_EXPIRED;
  }
  return STATUTE_STATUS_UNKNOWN;
}

export interface StatuteSupport {
  articleLocated: boolean; articleText: string | null; quoteInArticle: boolean | null;
  quoteInDocument: boolean | null; textCarrier: string | null; documentTextPresent?: boolean;
}

export interface StatuteCitationRecord {
  citationText: string | null; title: string; articleRef: string | null; articleNumber: number | null;
  quote: string | null; identifier: string | null; status: StatuteStatus; decision: string | null;
  code: string | null; reasons: string[]; scope: string[]; verifiedScoped: boolean;
  support: StatuteSupport | null; replacement: unknown; replacementReason: string;
  degradation: { chain: string; reason: string } | null;
}

export interface StatuteCitationInput {
  citationText: string; title: string; articleNumber: number | null;
  articleSub?: string | null; quote?: string | null; asOf: string | null;
}

export interface StatuteMirrorHost {
  findRowsByExactTitle(title: string): Promise<StatuteDocRow[]>;
  gateOf(row: StatuteDocRow, asOf: string): StatuteGateLike;
  readArticleRows(wjbs: string): Promise<StatuteArticleRow[]>;
}

function requireAsOfStatute(asOf: unknown): string {
  if (asOf === null || asOf === undefined) throw new StatuteCitationError('citation_as_of_required_fail_closed');
  if (typeof asOf !== 'string' || !DATE8_RE_STATUTE.test(asOf)) throw new StatuteCitationError('citation_as_of_must_be_yyyymmdd');
  return asOf;
}

async function locateStatuteSupport(parsed: StatuteCitationInput, wjbs: string, host: StatuteMirrorHost): Promise<StatuteSupport> {
  const support: StatuteSupport = { articleLocated: false, articleText: null, quoteInArticle: null, quoteInDocument: null, textCarrier: null };
  const articleRows = await host.readArticleRows(wjbs);
  if (articleRows.length === 0) return support;
  support.textCarrier = 'legal_contents.csv';
  if (parsed.articleNumber === null) { support.documentTextPresent = true; return support; }
  const key = String(parsed.articleNumber) + (parsed.articleSub ? `之${parsed.articleSub}` : '');
  const articleText = groupStatuteArticleRows(articleRows).get(key);
  if (articleText === undefined) return support;
  support.articleLocated = true;
  support.articleText = articleText.trim();
  if (parsed.quote) {
    const normalizedQuote = stripCitationDecorations(parsed.quote);
    support.quoteInArticle = stripCitationDecorations(support.articleText).includes(normalizedQuote);
    support.quoteInDocument = stripCitationDecorations(articleRows.map((r) => r.text).join('\n')).includes(normalizedQuote);
  }
  return support;
}

function applyStatuteSupportVerdict(record: StatuteCitationRecord, parsed: StatuteCitationInput, gate: StatuteGateLike, initialStatus: StatuteStatus, support: StatuteSupport): void {
  let status = initialStatus;
  if (status === STATUTE_STATUS_CURRENT) {
    const scope = ['title_lookup:hit', 'version:resolved', `effect:${gate.code}`];
    if (parsed.articleNumber !== null) {
      if (!support.articleLocated) {
        status = STATUTE_STATUS_MISCITED;
        record.code = 'ARTICLE_NOT_IN_REAL_TEXT';
        record.reasons.push('真实取文定位失败：正文无此条文号（或无载体）——引用条文不存在于真实文本，判误引');
      } else if (parsed.quote) {
        if (support.quoteInArticle === true) scope.push('quote:supported_in_located_article');
        else {
          status = STATUTE_STATUS_MISCITED;
          record.code = support.quoteInDocument === true ? 'QUOTE_MISATTRIBUTED' : 'QUOTE_NOT_IN_REAL_TEXT';
          record.reasons.push('引文不在所引条文真实正文中' + (support.quoteInDocument === true ? '（存在于文中他处=张冠李戴）' : '（全文亦无=伪引文）'));
        }
      }
    }
    record.scope = scope;
  } else {
    record.scope = ['title_lookup:hit', 'version:resolved', `effect:${gate.code}`, 'support_check:not_applicable_non_citable'];
  }
  record.status = status;
  record.support = support;
  record.verifiedScoped = status === STATUTE_STATUS_CURRENT && (parsed.articleNumber === null || support.articleLocated) && (!parsed.quote || support.quoteInArticle === true);
}

export async function verifyStatuteCitation(parsed: StatuteCitationInput, host: StatuteMirrorHost): Promise<StatuteCitationRecord> {
  const asOf = requireAsOfStatute(parsed.asOf), title = parsed.title;
  if (typeof title !== 'string' || !title) throw new StatuteCitationError('citation_title_required');
  const record: StatuteCitationRecord = {
    citationText: parsed.citationText, title, articleRef: null, articleNumber: parsed.articleNumber,
    quote: parsed.quote ?? null, identifier: null, status: STATUTE_STATUS_UNKNOWN, decision: null,
    code: null, reasons: [], scope: [], verifiedScoped: false, support: null, replacement: null,
    replacementReason: '', degradation: null,
  };
  const rows = await host.findRowsByExactTitle(title);
  if (rows.length === 0) {
    record.status = STATUTE_STATUS_FABRICATED; record.code = 'LOCAL_FACE_TITLE_MISS';
    record.reasons = [`本地面标题精确匹配未命中（${LOCAL_FACE_NAME}）`, LOCAL_ONLY_DEGRADATION.reason];
    record.degradation = { ...LOCAL_ONLY_DEGRADATION }; record.scope = ['title_lookup:local_exact_miss'];
    return record;
  }
  const resolution = resolveStatuteVersion(rows, asOf, (row) => host.gateOf(row, asOf));
  if (resolution.ambiguous) {
    record.code = 'VERSION_UNRESOLVED_FAIL_CLOSED'; record.reasons = ['多版本且无可引版本/施行时点不可定——不猜版本'];
    record.scope = ['title_lookup:hit', 'version_resolution:ambiguous'];
    return record;
  }
  const wjbs = resolution.chosen!, gate = resolution.gate!;
  record.identifier = wjbs; record.decision = gate.decision; record.code = gate.code;
  record.reasons = [...(gate.reasons ?? [])]; record.replacement = gate.replacement ?? null;
  record.replacementReason = gate.replacement_reason ?? '';
  const initialStatus = statuteStatusFromGate(gate, newerSameTitleExists(resolution.rows, wjbs));
  const support = await locateStatuteSupport(parsed, wjbs, host);
  applyStatuteSupportVerdict(record, parsed, gate, initialStatus, support);
  return record;
}

export interface StatuteDocumentSummary {
  total: number; byStatus: Partial<Record<StatuteStatus, number>>;
  notFullyVerifiableStatuses: readonly StatuteStatus[];
  accounting: 'per_citation_scoped'; note: string; localFace: string; sourceStrategy: 'local_only';
}

export interface StatuteDocumentResult {
  citations: (StatuteCitationRecord & { index: number; span: [number, number] })[];
  summary: StatuteDocumentSummary;
}

export async function verifyStatuteDocument(text: string, asOf: string | null, host: StatuteMirrorHost): Promise<StatuteDocumentResult> {
  if (typeof text !== 'string' || !text) throw new StatuteCitationError('citation_document_text_required');
  const checkedAsOf = requireAsOfStatute(asOf);
  const parsedItems = parseStatuteCitations(text);
  const citations: (StatuteCitationRecord & { index: number; span: [number, number] })[] = [];
  for (let index = 0; index < parsedItems.length; index++) {
    const parsed = parsedItems[index]!;
    const record = await verifyStatuteCitation({
      citationText: parsed.citationText, title: parsed.title, articleNumber: parsed.articleNumber,
      articleSub: parsed.articleSub, quote: parsed.quote, asOf: checkedAsOf,
    }, host);
    citations.push({ ...record, index, span: parsed.span });
  }
  const byStatus: Partial<Record<StatuteStatus, number>> = {};
  for (const record of citations) byStatus[record.status] = (byStatus[record.status] ?? 0) + 1;
  return {
    citations,
    summary: {
      total: citations.length, byStatus, notFullyVerifiableStatuses: STATUTE_NEVER_FULLY_VERIFIED,
      accounting: 'per_citation_scoped',
      note: '逐条范围记账——无文档级 PASS 笼统结论；虚构/失效/误引任一在册即该条不标全核，文档级核验结论不存在',
      localFace: LOCAL_FACE_NAME, sourceStrategy: 'local_only',
    },
  };
}
