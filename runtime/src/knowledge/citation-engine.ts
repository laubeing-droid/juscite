/**
 * Citation Engine - GB/T 7714-2015 信息与文献参考文献著录规则 (port of the
 * original citation-engine.js). Citation formatting, source type detection,
 * bibliography generation. Pure and stateless.
 *
 * Parked asset (2026-11-24 #120 knowledge-base retirement): the KB-coupled
 * consumers (retrieval pipeline bibliography, knowledge face GB/T fields,
 * knowledge_citation_verify tool) retired with the knowledge base; this
 * engine has zero runtime imports and is kept compile-clean +
 * regression-gated by probes/probe-b5-c3-citation.mjs (C3 GB/T 7714 守卫).
 * Rebuild home = #106 引文核验 against 法源.
 */

export type CitationSourceType =
  | 'journal_article' | 'book' | 'legal_statute' | 'legal_case' | 'conference_paper'
  | 'thesis' | 'web_resource' | 'legal_interpretation' | 'standard' | 'other';

export interface CitationFields {
  title: string;
  sourceType: CitationSourceType;
  authors?: string[];
  year?: number;
  issue?: string;
  pages?: string;
  edition?: string;
  place?: string;
  publisher?: string;
  journalName?: string;
  doi?: string;
  institution?: string;
  lawName?: string;
  promulgationDate?: string;
  articleNumber?: string;
  court?: string;
  caseNumber?: string;
  judgmentDate?: string;
  url?: string;
  accessDate?: string;
}

const TYPE_MARKERS: Record<CitationSourceType, string> = {
  journal_article: 'J',
  book: 'M',
  legal_statute: 'Z',
  legal_case: 'Z',
  conference_paper: 'C',
  thesis: 'D',
  web_resource: 'EB/OL',
  legal_interpretation: 'Z',
  standard: 'S',
  other: 'Z',
};

export function sourceTypeMarker(sourceType: CitationSourceType): string {
  return TYPE_MARKERS[sourceType];
}

/** Format a single citation in GB/T 7714-2015 style. */
export function formatGbt7714(fields: CitationFields, index?: number): string {
  const prefix = index !== undefined ? `[${index}] ` : '';
  switch (fields.sourceType) {
    case 'journal_article':
      return `${prefix}${formatAuthors(fields.authors)}${fields.title}[J]. ${fields.journalName ?? ''}, ${fields.year ?? ''}${fields.issue ? `(${fields.issue})` : ''}: ${formatPages(fields.pages)}.`;
    case 'book':
      return `${prefix}${formatAuthors(fields.authors)}${fields.title}[M]. ${fields.edition ? `${fields.edition}版. ` : ''}${fields.place ? `${fields.place}: ` : ''}${fields.publisher ?? ''}, ${fields.year ?? ''}: ${formatPages(fields.pages)}.`;
    case 'thesis':
      return `${prefix}${formatAuthors(fields.authors)}${fields.title}[D]. ${fields.place ?? ''}: ${fields.institution ?? ''}, ${fields.year ?? ''}.`;
    case 'legal_statute':
      return `${prefix}${fields.lawName ?? fields.title}[Z]. ${fields.promulgationDate ? `${fields.promulgationDate}: ` : ''}${fields.articleNumber ?? ''}.`;
    case 'legal_case':
      return `${prefix}${fields.court ?? ''}. ${fields.caseNumber ?? ''}${fields.title ? ` ${fields.title}` : ''}[Z]. ${fields.judgmentDate ?? ''}.`;
    case 'legal_interpretation':
      return `${prefix}${fields.title}[Z]. ${fields.promulgationDate ?? ''}.`;
    case 'conference_paper':
      return `${prefix}${formatAuthors(fields.authors)}${fields.title}[C]. ${fields.place ?? ''}: ${fields.publisher ?? ''}, ${fields.year ?? ''}.`;
    case 'web_resource':
      return `${prefix}${formatAuthors(fields.authors)}${fields.title}[EB/OL]. ${fields.url ?? ''}, ${fields.accessDate ?? fields.year?.toString() ?? ''}.`;
    case 'standard':
      return `${prefix}${fields.title}[S]. ${fields.place ?? ''}: ${fields.publisher ?? ''}, ${fields.year ?? ''}.`;
    case 'other':
    default:
      return `${prefix}${formatAuthors(fields.authors)}${fields.title}[Z]. ${fields.place ?? ''}: ${fields.publisher ?? ''}, ${fields.year ?? ''}.`;
  }
}

function formatAuthors(authors?: string[]): string {
  if (!authors || authors.length === 0) return '';
  return `${authors.join(', ')}. `;
}

function formatPages(pages?: string): string {
  return pages ?? '';
}

const SOURCE_TYPE_EXTENSION_MAP: { extensions: string[]; type: CitationSourceType }[] = [
  { extensions: ['.md', '.markdown', '.txt'], type: 'other' },
  { extensions: ['.pdf'], type: 'journal_article' },
];

const SOURCE_TYPE_CATEGORY_MAP: Record<string, CitationSourceType> = {
  论文: 'journal_article',
  案例判例: 'legal_case',
  法规规范: 'legal_statute',
  调研报告: 'other',
  会议记录: 'conference_paper',
  模板范本: 'other',
};

export interface KnowledgeMetaLike {
  tags?: string[];
  category?: string;
  source?: string;
  author?: string;
  confidence?: string;
}

/** Detect source type from KB document metadata, path, and content classification. */
export function detectSourceType(meta: KnowledgeMetaLike, relativePath: string, category?: string): CitationSourceType {
  if (meta.tags) {
    if (meta.tags.some((t) => /法规|法条|法律|条例|办法|规定|施行/i.test(t))) return 'legal_statute';
    if (meta.tags.some((t) => /案例|判决|裁判|案号|法院|裁定/i.test(t))) return 'legal_case';
    if (meta.tags.some((t) => /期刊|学报|学术|论文|研究/i.test(t))) return 'journal_article';
    if (meta.tags.some((t) => /学位|博士|硕士|毕业论文/i.test(t))) return 'thesis';
    if (meta.tags.some((t) => /标准|国标|GB|ISO/i.test(t))) return 'standard';
  }
  const cat = category || meta.category;
  if (cat && SOURCE_TYPE_CATEGORY_MAP[cat]) return SOURCE_TYPE_CATEGORY_MAP[cat]!;
  const ext = relativePath.slice(relativePath.lastIndexOf('.')).toLowerCase();
  for (const mapping of SOURCE_TYPE_EXTENSION_MAP) {
    if (mapping.extensions.includes(ext)) return mapping.type;
  }
  return 'other';
}

export interface KnowledgeMetaFieldsInput {
  source?: string;
  author?: string;
  category?: string;
  tags?: string[];
  confidence?: string;
}

/** Build CitationFields from knowledge store metadata + document info. */
export function fieldsFromKnowledgeMeta(
  title: string,
  relativePath: string,
  meta: KnowledgeMetaFieldsInput,
  category?: string,
  contentPreview?: string,
): CitationFields {
  const sourceType = detectSourceType(meta, relativePath, category);
  const fields: CitationFields = { title, sourceType };
  const extracted = extractMetadataFromContent(contentPreview ?? '', relativePath);
  if (meta.author) fields.authors = [meta.author];
  else if (extracted.authors.length > 0) fields.authors = extracted.authors;
  const yearFromContent = extractYear(contentPreview ?? '');
  const yearFromPath = extractYear(relativePath);
  fields.year = yearFromContent ?? yearFromPath ?? extracted.publicationYear;
  fields.doi = extracted.doi;
  if (sourceType === 'journal_article') fields.journalName = extracted.journal;
  if (sourceType === 'legal_statute') fields.lawName = meta.source || title;
  if (sourceType === 'legal_case') fields.court = meta.source || undefined;
  return fields;
}

/** Build a complete bibliography from an array of CitationFields. */
export function buildBibliography(entries: CitationFields[], style: 'gbt7714' | 'plain' = 'gbt7714'): string {
  if (entries.length === 0) return '';
  const lines = ['## 参考文献', ''];
  entries.forEach((entry, index) => {
    if (style === 'gbt7714') lines.push(formatGbt7714(entry, index + 1));
    else lines.push(`${index + 1}. ${entry.title}`);
  });
  lines.push('');
  return lines.join('\n');
}

// ── Helper extractors (lightweight regex, no NLP) ──────────

export function extractDoi(text: string): string | undefined {
  const match = text.match(/\b(?:doi|DOI)\s*[:：]\s*(10\.\d{4,}\/[^\s,;]{3,})|https:\/\/doi\.org\/(10\.\d{4,}\/[^\s,;]{3,})/);
  return ((match?.[1] ?? match?.[2])?.replace(/[.。，、;；:：)）\]}]+$/, '')) || undefined;
}

export function extractYear(text?: string): number | undefined {
  if (!text) return undefined;
  const match = text.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/);
  return match ? Number.parseInt(match[0]!, 10) : undefined;
}

export function extractJournal(text: string): string | undefined {
  const inBrackets = text.match(/载[《（]([^》）]+)[》）]/);
  if (inBrackets) return inBrackets[1];
  const journalMatch = text.match(/([^\s，。]{2,}(?:学报|研究|评论|月刊|季刊|周刊|期刊))/);
  return journalMatch?.[1];
}

export function extractAuthors(text: string): string[] {
  const match = text.match(/作者[：:]\s*([^\n]{1,60})/);
  if (match?.[1]) {
    return match[1].split(/[,，、;；]/).map((a) => a.trim()).filter(Boolean).slice(0, 5);
  }
  return [];
}

export function extractMetadataFromContent(content: string, filePath: string): {
  doi?: string;
  publicationYear?: number;
  journal?: string;
  authors: string[];
} {
  return {
    doi: extractDoi(content),
    publicationYear: extractYear(content) ?? extractYear(filePath),
    journal: extractJournal(content),
    authors: extractAuthors(content),
  };
}
