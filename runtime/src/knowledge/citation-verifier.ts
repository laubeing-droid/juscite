/**
 * Citation Verifier - 论文引文核验器 (port of the original citation-verifier.js).
 * Cross-references every [N] citation marker in a draft against KB documents to
 * detect fabricated or misattributed citations. Pure and stateless.
 *
 * Parked asset (2026-11-24 #120 knowledge-base retirement): the
 * knowledge_citation_verify MCP tool retired with the knowledge base (it
 * gathered its corpus from /v1/knowledge/*); this engine has zero runtime
 * imports and is kept compile-clean + regression-gated by
 * probes/probe-b7-07-citation-f70.mjs (批7-07 F70 salvage). Rebuild home for
 * citation verification = #106 引文核验 against 法源.
 */

const CITATION_RE = /\[(\d+(?:\s*[-,]\s*\d+)*)\]/g;

export interface CitationLocation {
  rawText: string;
  line: number;
  column: number;
  context: string;
}

export function extractCitations(draft: string): CitationLocation[] {
  const locations: CitationLocation[] = [];
  const lines = draft.split('\n');
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx] ?? '';
    let match: RegExpExecArray | null;
    while ((match = CITATION_RE.exec(line)) !== null) {
      const col = match.index;
      const contextStart = Math.max(0, col - 50);
      const contextEnd = Math.min(line.length, col + match[0].length + 50);
      const context =
        (contextStart > 0 ? '...' : '') +
        line.slice(contextStart, contextEnd) +
        (contextEnd < line.length ? '...' : '');
      locations.push({ rawText: match[0]!, line: lineIdx + 1, column: col, context });
    }
  }
  return locations;
}

export function parseCitationIndices(rawText: string): number[] {
  const inner = rawText.replace(/[[\]]/g, '').trim();
  if (!inner) return [];
  const parts = inner.split(/[,，]/).map((p) => p.trim()).filter(Boolean);
  const indices = new Set<number>();
  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*[-—]\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1]!, 10);
      const end = Number.parseInt(rangeMatch[2]!, 10);
      for (let i = Math.min(start, end); i <= Math.max(start, end); i++) indices.add(i);
    } else {
      const num = Number.parseInt(part, 10);
      if (!Number.isNaN(num)) indices.add(num);
    }
  }
  return [...indices].sort((a, b) => a - b);
}

export interface ReferenceEntry {
  index: number;
  text: string;
  line: number;
}

export function extractReferenceEntries(draft: string): ReferenceEntry[] {
  const lines = draft.split('\n');
  const headingIndex = bibliographyHeadingIndex(lines);
  const start = headingIndex >= 0 ? headingIndex + 1 : 0;
  const entries: ReferenceEntry[] = [];
  for (let lineIndex = start; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex] ?? '';
    const match = /^\s*(?:\[(\d+)\]|(\d+)[.、])\s+(.{2,})\s*$/.exec(line);
    if (!match) continue;
    const index = Number.parseInt(match[1] ?? match[2] ?? '', 10);
    const text = (match[3] ?? '').trim();
    if (Number.isFinite(index) && index > 0 && text) entries.push({ index, text, line: lineIndex + 1 });
  }
  return entries;
}

export function citationReferenceSearchQueries(referenceText: string): string[] {
  const cleaned = referenceText.trim();
  if (!cleaned) return [];
  const withoutAuthors = cleaned.replace(/^.{1,120}?[.．]\s*/, '');
  const title = withoutAuthors
    .split(/\[[A-Z][^\]]*\]/i)[0]
    ?.replace(/[（(](?:期刊|出版|卷期|页码)[^）)]*(?:待核|待查)[^）)]*[）)]/g, '')
    .replace(/[.。]\s*$/, '')
    .trim();
  return [...new Set([title, cleaned].filter((value): value is string => Boolean(value)))];
}

function normalizeTitle(title: string): string {
  return title
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function bigramSimilarity(a: string, b: string): number {
  const normA = normalizeTitle(a);
  const normB = normalizeTitle(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  const bigramsA = new Set<string>();
  const bigramsB = new Set<string>();
  for (let i = 0; i < normA.length - 1; i++) bigramsA.add(normA.slice(i, i + 2));
  for (let i = 0; i < normB.length - 1; i++) bigramsB.add(normB.slice(i, i + 2));
  let intersection = 0;
  for (const bigram of bigramsA) if (bigramsB.has(bigram)) intersection++;
  const union = bigramsA.size + bigramsB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export interface VerifyDocument {
  title: string;
  relativePath: string;
  keywords?: string[];
}

export interface VerifyChunk {
  title: string;
  relativePath: string;
}

interface DocumentMatch {
  title: string;
  relativePath: string;
  score: number;
}

function matchCitationToDocument(
  citationText: string,
  documents: VerifyDocument[],
  chunks: VerifyChunk[],
): DocumentMatch | undefined {
  const cleanRef = citationText.replace(/^\s*(?:\[\d+(?:\s*[-,]\s*\d+)*\]|\d+[.、])\s*/, '').trim();
  if (!cleanRef) return undefined;
  const focusedReference = citationReferenceSearchQueries(cleanRef)[0] ?? cleanRef;
  const normalizedReference = normalizeTitle(focusedReference);
  for (const doc of documents) {
    const normalizedDocumentTitle = normalizeTitle(doc.title);
    if (
      normalizedDocumentTitle.length >= 2 &&
      (normalizedReference.includes(normalizedDocumentTitle) ||
        (normalizedReference.length >= 4 && normalizedDocumentTitle.includes(normalizedReference)))
    ) {
      return { title: doc.title, relativePath: doc.relativePath, score: 0.95 };
    }
    const sim = bigramSimilarity(focusedReference, doc.title);
    if (sim >= 0.85) return { title: doc.title, relativePath: doc.relativePath, score: sim };
  }
  for (const chunk of chunks) {
    const sim = bigramSimilarity(cleanRef, chunk.title);
    if (sim >= 0.85) return { title: chunk.title, relativePath: chunk.relativePath, score: sim };
  }
  const keywords = focusedReference.split(/\s+/).filter((k) => k.length >= 2);
  if (keywords.length > 0) {
    for (const doc of documents) {
      const docKeywords = (doc.keywords ?? []).join(' ');
      const matchCount = keywords.filter((kw) => docKeywords.toLocaleLowerCase().includes(kw.toLocaleLowerCase())).length;
      if (matchCount >= Math.min(2, keywords.length)) {
        return { title: doc.title, relativePath: doc.relativePath, score: 0.5 };
      }
    }
  }
  return undefined;
}

export type VerifyStatus = 'verified' | 'not_found_in_kb' | 'content_mismatch';

export interface VerifyResult {
  rawText: string;
  indices: number[];
  location: CitationLocation;
  status: VerifyStatus;
  details: string;
  matchedDocument?: DocumentMatch;
}

export function verifyCitation(
  citationText: string,
  documents: VerifyDocument[],
  chunks: VerifyChunk[],
  referenceText?: string,
): VerifyResult {
  const indices = parseCitationIndices(citationText);
  const candidateText = referenceText?.trim() || citationText;
  const matched = matchCitationToDocument(candidateText, documents, chunks);
  if (!matched) {
    return {
      rawText: citationText,
      indices,
      location: { rawText: citationText, line: 0, column: 0, context: '' },
      status: 'not_found_in_kb',
      details: `引用 "${citationText}" 在知识库中未找到匹配的文档。可能是幻觉引用。建议删除或替换为知识库中可验证的来源。`,
    };
  }
  if (matched.score < 0.7) {
    return {
      rawText: citationText,
      indices,
      location: { rawText: citationText, line: 0, column: 0, context: '' },
      status: 'content_mismatch',
      matchedDocument: matched,
      details: `引用 "${citationText}" 可能不精确匹配知识库中的 "${matched.title}"（相似度 ${(matched.score * 100).toFixed(0)}%）。请核对引用内容是否与源文件一致。`,
    };
  }
  return {
    rawText: citationText,
    indices,
    location: { rawText: citationText, line: 0, column: 0, context: '' },
    status: 'verified',
    matchedDocument: matched,
    details: `已在知识库中验证：${matched.title}，路径：${matched.relativePath}。`,
  };
}

export interface CitationCheck {
  rawText: string;
  indices: number[];
  location: CitationLocation;
  status: VerifyStatus;
  matchedDocument?: DocumentMatch;
  details: string;
}

export interface VerificationSummary {
  totalCitations: number;
  verified: number;
  notFound: number;
  contentMismatch: number;
  suspicious: number;
}

export interface PaperVerificationResult {
  documentStats: VerificationSummary;
  checks: CitationCheck[];
  recommendations: string[];
}

function summarizePaperChecks(checks: CitationCheck[]): { documentStats: VerificationSummary; recommendations: string[] } {
  let verified = 0, notFound = 0, contentMismatch = 0, suspicious = 0;
  for (const check of checks) {
    if (check.status === 'verified') verified++;
    else if (check.status === 'not_found_in_kb') notFound++;
    else if (check.status === 'content_mismatch') contentMismatch++;
    else suspicious++;
  }
  const recommendations: string[] = [];
  if (notFound > 0) recommendations.push(`发现 ${notFound} 条引用在知识库中无对应源文件。请删除或替换为可验证的来源。`);
  if (contentMismatch > 0) recommendations.push(`发现 ${contentMismatch} 条引用可能张冠李戴。请核对每条引用的实际内容与源文件是否一致。`);
  if (verified > 0) recommendations.push(`${verified} 条引用已通过知识库验证。`);
  if (recommendations.length === 0) recommendations.push('论文中没有发现需要核验的引用标记。');
  return { documentStats: { totalCitations: checks.length, verified, notFound, contentMismatch, suspicious }, recommendations };
}

export function verifyPaperCitations(
  draft: string,
  kbIndex: { documents: VerifyDocument[]; chunks: VerifyChunk[] },
): PaperVerificationResult {
  const references = new Map(extractReferenceEntries(draft).map((entry) => [entry.index, entry.text]));
  const bibliographyLine = bibliographyStartLine(draft);
  const locations = extractCitations(draft).filter((location) => bibliographyLine === 0 || location.line < bibliographyLine);
  const seen = new Set<string>(), checks: CitationCheck[] = [];
  for (const loc of locations) {
    if (seen.has(loc.rawText)) continue;
    seen.add(loc.rawText);
    const indices = parseCitationIndices(loc.rawText);
    const perReference = indices.map((index) => {
      const referenceText = references.get(index);
      if (!referenceText) return { index, status: 'not_found_in_kb' as const, details: `参考文献列表中缺少 [${index}] 对应条目。`, matchedDocument: undefined };
      const verified = verifyCitation(loc.rawText, kbIndex.documents, kbIndex.chunks, referenceText);
      return { index, status: verified.status, details: verified.details, matchedDocument: verified.matchedDocument };
    });
    const failed = perReference.find((e) => e.status === 'not_found_in_kb') ?? perReference.find((e) => e.status === 'content_mismatch');
    const matchedEntry = perReference.find((e) => e.matchedDocument);
    checks.push({
      rawText: loc.rawText, indices, location: loc, status: (failed?.status ?? 'verified') as VerifyStatus,
      ...(matchedEntry?.matchedDocument ? { matchedDocument: matchedEntry.matchedDocument } : {}),
      details: perReference.length > 0 ? perReference.map((e) => `[${e.index}] ${e.details}`).join(' ') : `引用 "${loc.rawText}" 不包含可识别的序号。`,
    });
  }
  const { documentStats, recommendations } = summarizePaperChecks(checks);
  return { documentStats, checks, recommendations };
}

function bibliographyHeadingIndex(lines: string[]): number {
  return lines.findIndex((line) => /^\s*(?:#{1,6}\s*)?(?:参考文献|引用文献|主要参考资料)\s*[：:]?\s*$/.test(line));
}

function bibliographyStartLine(draft: string): number {
  const index = bibliographyHeadingIndex(draft.split('\n'));
  return index >= 0 ? index + 1 : 0;
}

export * from './statute-citation-verifier.js';
