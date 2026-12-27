/**
 * C4 附件文档地图 (ROADMAP B6/C4): compact structure index + head preview
 * for large attachments (readStrategy 'map').
 */
export const DEFAULT_MAP_HEAD_CHARS = 1_200;
export const DEFAULT_MAP_MAX_SECTIONS = 32;
export const DEFAULT_MAP_PREVIEW_CHARS = 50;
export const MAX_MAP_HEADING_CHARS = 40;

const OCR_NOISE_PATTERNS = [
  /^\s*第\s*[0-9零一二三四五六七八九十百千万两]+\s*页\s*$/,
  /^\s*第\s*\d+\s*页\s*共\s*\d+\s*页\s*$/,
  /^\s*[-—–]+\s*\d{1,4}\s*[-—–]+\s*$/,
  /^\s*\d{1,4}\s*[/／]\s*\d{1,4}\s*$/,
  /^\s*(?:page|p\.?)\s*\d{1,4}\s*$/i,
  /^\s*\d{1,4}\s*$/,
];

const KEY_HEADINGS = new Set([
  '本院认为', '判决如下', '裁定如下', '本院查明', '经审理查明',
  '判决结果', '裁定结果', '裁判理由', '裁判结果',
]);

export interface DocumentMapSection { line: number; heading?: string; preview: string; charStart: number }
export interface DocumentMap {
  totalLines: number; totalChars: number; contentStartLine: number;
  headText: string; sections: DocumentMapSection[]; noHeadings: boolean;
}

type HeadingAnchor = { line: number; marker: { level: number; label: string }; charStart: number };

export function parseHeadingMarker(line: string): { level: number; label: string; articleNumber?: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const md = /^(#{1,6})\s+(.+)$/.exec(trimmed);
  if (md) return { level: md[1]!.length, label: md[2]!.trim() };
  const cn = /^第([零〇一二三四五六七八九十百千万两\d]+)(编|章|节|条)(之[零〇一二三四五六七八九十百千万两\d]+)?\s*(.*)$/.exec(trimmed);
  if (cn) {
    const unit = cn[2]!;
    const articleNumber = unit === '条' ? `第${cn[1]}条${cn[3] ?? ''}` : undefined;
    const level = unit === '编' ? 1 : unit === '章' ? 2 : unit === '节' ? 3 : 4;
    const base = articleNumber ?? `第${cn[1]}${unit}${cn[3] ?? ''}`;
    return { level, label: [base, cn[4]?.trim()].filter(Boolean).join(' '), ...(articleNumber ? { articleNumber } : {}) };
  }
  if (/^(本院认为|本院查明|经审理查明|诉讼请求|事实和理由|争议焦点|裁判理由|裁判结果|判决如下|裁定如下|判决结果|裁定结果)[：:]?$/.test(trimmed)) {
    return { level: 2, label: trimmed.replace(/[：:]$/, '') };
  }
  const cnNum = /^([一二三四五六七八九十百]+)、\s*(.+)$/.exec(trimmed);
  if (cnNum) return { level: 2, label: `${cnNum[1]}、${cnNum[2]}` };
  const arNum = /^(\d{1,3})[.、]\s*(.+)$/.exec(trimmed);
  if (arNum) return { level: 2, label: `${arNum[1]}. ${arNum[2]}` };
  return null;
}

export function isOcrNoiseLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.length > 0 && OCR_NOISE_PATTERNS.some((re) => re.test(trimmed));
}

function previewLineAt(allLines: string[], fromIndex: number, previewChars: number): string {
  for (let i = fromIndex; i < allLines.length; i++) {
    const line = allLines[i]!.trim();
    if (line.length > 0 && !isOcrNoiseLine(line)) return line.slice(0, previewChars);
  }
  return '';
}

function extractHeadText(allLines: string[], startIdx: number, headChars: number): string {
  const parts: string[] = [];
  let budget = headChars;
  for (let i = startIdx; i < allLines.length && budget > 0; i++) {
    if (isOcrNoiseLine(allLines[i]!)) continue;
    if (parts.length > 0) budget -= 1;
    if (budget <= 0) break;
    const take = allLines[i]!.slice(0, budget);
    if (take) parts.push(take);
    budget -= take.length;
  }
  return parts.join('\n');
}

function sampleHeadingSections(allLines: string[], anchors: HeadingAnchor[], maxSections: number, previewChars: number): DocumentMapSection[] {
  const picked: HeadingAnchor[] = anchors.filter((a) => KEY_HEADINGS.has(a.marker.label)).slice(0, maxSections);
  const rest = anchors.filter((a) => !KEY_HEADINGS.has(a.marker.label));
  const cap = maxSections - picked.length;
  if (cap > 0 && rest.length > 0) {
    const step = Math.max(1, Math.ceil(rest.length / cap));
    for (let h = 0; h < rest.length && picked.length < maxSections; h += step) picked.push(rest[h]!);
    const last = anchors.at(-1)!;
    if (picked.length < maxSections && !picked.includes(last)) picked.push(last);
  }
  picked.sort((a, b) => a.line - b.line);
  return picked.map(({ line, marker, charStart }) => ({
    line, heading: marker.label, preview: previewLineAt(allLines, line - 1, previewChars), charStart,
  }));
}

export function buildDocumentMap(text: string, options?: { headChars?: number; maxSections?: number; previewChars?: number }): DocumentMap {
  const headChars = options?.headChars ?? DEFAULT_MAP_HEAD_CHARS;
  const maxSections = options?.maxSections ?? DEFAULT_MAP_MAX_SECTIONS;
  const previewChars = options?.previewChars ?? DEFAULT_MAP_PREVIEW_CHARS;
  const normalized = text.replace(/\r\n/g, '\n');
  const allLines = normalized.split('\n');
  const startIdx = Math.max(0, allLines.findIndex((l) => l.trim().length > 0 && !isOcrNoiseLine(l)));
  const contentStartLine = startIdx + 1;
  const headText = extractHeadText(allLines, startIdx, headChars);
  const anchors: HeadingAnchor[] = [];
  let charStart = 0;
  for (let i = 0; i < allLines.length; i++) {
    const marker = parseHeadingMarker(allLines[i]!);
    if (marker) anchors.push({ line: i + 1, marker, charStart });
    charStart += allLines[i]!.length + 1;
  }
  const noHeadings = anchors.length === 0;
  let sections: DocumentMapSection[];
  if (noHeadings) {
    sections = [];
    const interval = Math.max(1, Math.ceil(allLines.length / maxSections));
    let offset = allLines.slice(0, startIdx).reduce((acc, l) => acc + l.length + 1, 0);
    for (let i = startIdx; i < allLines.length && sections.length < maxSections; i += interval) {
      sections.push({ line: i + 1, preview: previewLineAt(allLines, i, previewChars), charStart: offset });
      for (let j = i; j < Math.min(allLines.length, i + interval); j++) offset += allLines[j]!.length + 1;
    }
  } else {
    sections = sampleHeadingSections(allLines, anchors, maxSections, previewChars);
  }
  return { totalLines: allLines.length, totalChars: normalized.length, contentStartLine, headText, sections, noHeadings };
}

export function renderDocumentMapText(map: DocumentMap, fileName?: string, totalCharsOverride?: number): string {
  const lines: string[] = [];
  if (fileName) {
    const charInfo = totalCharsOverride != null ? `（${totalCharsOverride} 字符）` : '';
    lines.push(`文件 ${fileName}，共 ${map.totalLines} 行${charInfo}。`);
  }
  lines.push(`正文起点：第 ${map.contentStartLine} 行。`);
  const fullTextIncluded = map.totalChars <= DEFAULT_MAP_HEAD_CHARS;
  if (map.headText) {
    lines.push(fullTextIncluded ? '全文：' : '开头预览：', map.headText.slice(0, DEFAULT_MAP_HEAD_CHARS));
  }
  if (!fullTextIncluded) {
    lines.push(map.noHeadings
      ? '结构索引（全文无结构化标题，按固定间隔取样，[行号] 行首内容）：'
      : '结构索引（[行号] 标题：该段开头）：');
    for (const s of map.sections) {
      const h = s.heading ? `${s.heading.length > MAX_MAP_HEADING_CHARS ? `${s.heading.slice(0, MAX_MAP_HEADING_CHARS)}…` : s.heading}：` : '';
      lines.push(`[${s.line}] ${h}${s.preview}`);
    }
  }
  return lines.join('\n');
}

import { attachmentOcrInstruction, type OcrResult } from './attachment-ocr.js';

export const MAX_ATTACHMENT_DOCUMENT_TEXT_CHARS = 300_000;
export const MAX_ATTACHMENT_DOCUMENT_CONTEXT_CHARS = 300_000;

export interface TurnImageAttachment {
  id: string; name: string; mimeType: string; dataBase64: string;
  width?: number; height?: number; localFilePath?: string;
}
export interface TurnTextFallback {
  id: string; name: string; mimeType: string; dataBase64: string; byteSize: number;
  width?: number; height?: number; wasCompressed?: boolean; localFilePath?: string;
}
export interface TurnFileReference { id: string; name: string; mimeType: string; localFilePath: string; }
export interface TurnDocumentMapEntry {
  id: string; name: string; status: 'extracted' | 'empty' | 'unavailable';
  localFilePath?: string; text?: string; extractionReused?: boolean; truncated?: boolean;
  totalLines?: number; totalChars?: number; contentStartLine?: number;
  headText?: string; sections?: DocumentMap['sections']; noHeadings?: boolean;
}
export interface TurnAttachmentsResolution {
  ids: string[]; imageInput: boolean; imageAttachments: TurnImageAttachment[];
  textFallbacks: TurnTextFallback[]; fileReferences: TurnFileReference[];
  ocrResults: OcrResult[]; documentMaps: TurnDocumentMapEntry[];
  instructionText: string; visionInstruction: string; pipelineDetails: Record<string, unknown>;
}
export const EMPTY_TURN_ATTACHMENTS: TurnAttachmentsResolution = {
  ids: [], imageInput: false, imageAttachments: [], textFallbacks: [], fileReferences: [],
  ocrResults: [], documentMaps: [], instructionText: '', visionInstruction: '', pipelineDetails: {},
};

const ATTACHMENT_CONTEXT_BEGIN = '<attachment_context>';
const ATTACHMENT_CONTEXT_END = '</attachment_context>';

export function attachmentContextInstruction(resolved: Pick<TurnAttachmentsResolution, 'fileReferences' | 'documentMaps' | 'ocrResults'>): string {
  if (!resolved.fileReferences.length && !resolved.documentMaps.length && !resolved.ocrResults.length) return '';
  const context = [
    attachmentFileReferenceInstruction(resolved.fileReferences),
    attachmentDocumentMapInstruction(resolved.documentMaps),
    attachmentOcrInstruction(resolved.ocrResults),
  ].filter(Boolean).join('\n\n');
  return context ? [ATTACHMENT_CONTEXT_BEGIN, context, ATTACHMENT_CONTEXT_END].join('\n\n') : '';
}

function attachmentFileReferenceInstruction(references: TurnFileReference[]): string {
  if (!references.length) return '';
  const lines = [
    'Uploaded file access:',
    '- Files attached to the current user message have already been saved to local disk.',
    '- When the user asks you to inspect, process, OCR, redact, summarize, or transform an attachment, use the local file path below with the attachment tools instead of asking where the file is.',
    '- Read attached file content through the attachment_read_content tool (pass the attachment id); the local path is the stored original for tools that accept file paths.',
  ];
  for (const r of references) lines.push(`- ${r.name} (${r.mimeType}, ${r.id}): ${r.localFilePath}`);
  return lines.join('\n');
}

function attachmentDocumentMapInstruction(entries: TurnDocumentMapEntry[]): string {
  if (!entries.length) return '';
  const lines = [
    '<uploaded_document_map>',
    '本轮上传的文档已保存到本地，未整体注入上下文。请用 attachment_read_content 工具按需读取，规则如下：',
    '- 目标明确的任务（核实条款、定位案号、查某段事实）：先用 attachment_read_content（mode="grep"）拿行号，再按行号分段读取，不要盲翻。',
    '- 全文档任务（总结、通读、整体审查）：用尽可能少的分段顺序读取；返回结果提示 "Use offset=N to continue" 时再从 N 继续，不要为提高命中率人为拆成大量小读取。',
    '- read 的 offset 从 1 开始、按行；单次读取有行数/字节上限，超长单行按字符续读（下一段必须递增 charStart）。',
    '- 已经读取的内容直接从当前上下文使用，不要为"复核"重复读取同一范围。',
    '- 若文档开头是扫描噪声页（页眉/页码/乱码），以结构索引行号和定位为准，不要以开头几行判断内容或选题。',
  ];
  for (const entry of entries) {
    if (entry.status === 'extracted' && entry.extractionReused) {
      lines.push('ALREADY_INDEXED_SUMMARY ' + JSON.stringify({ attachmentId: entry.id, mapLines: entry.totalLines, mapTruncated: !!entry.truncated, readCoverage: 'UNKNOWN' }) + ' 已复用提取文本，未证明通读。全文任务请用 attachment_read_content 从首行连续读到末行。');
    } else if (entry.status === 'extracted' && entry.headText) {
      const map: DocumentMap = { totalLines: entry.totalLines ?? 0, totalChars: entry.totalChars ?? 0, contentStartLine: entry.contentStartLine ?? 1, headText: entry.headText, sections: entry.sections ?? [], noHeadings: entry.noHeadings ?? false };
      lines.push(`--- MAP BEGIN: ${entry.name} (${entry.id}) ---`, renderDocumentMapText(map, entry.name, entry.totalChars), `--- MAP END: ${entry.name} (${entry.id}) ---`);
    } else {
      lines.push(`- ${entry.name} (${entry.id})：${entry.status === 'empty' ? '未提取到可读文本' : '当前格式无法自动提取'}`);
    }
  }
  lines.push('</uploaded_document_map>');
  return lines.join('\n');
}

export function formatTextFallbackBlock(attachment: TurnTextFallback): string {
  const lines = [
    '[Attached file]', `Name: ${attachment.name}`, `FilePath: ${attachment.localFilePath ?? 'unknown'}`,
    `MIME: ${attachment.mimeType}`, `Bytes: ${attachment.byteSize}`,
    ...(attachment.width && attachment.height ? [`Dimensions: ${attachment.width}x${attachment.height}`] : []),
  ];
  if (attachment.dataBase64) lines.push('Base64:', '```base64', attachment.dataBase64, '```');
  else lines.push('Content: omitted because the file exceeds the text fallback size limit.');
  lines.push('[/Attached file]');
  return lines.join('\n');
}

export function attachmentPromptBlocks(resolution: TurnAttachmentsResolution): string {
  return [...resolution.textFallbacks.map(formatTextFallbackBlock), resolution.instructionText, resolution.visionInstruction].filter(Boolean).join('\n\n');
}

export function attachmentPipelineDetails(input: {
  attachmentIds: string[]; imageAttachments: TurnImageAttachment[];
  textFallbacks: TurnTextFallback[]; ocrResults: OcrResult[]; imageInput: boolean;
}): Record<string, unknown> {
  if (!input.attachmentIds.length && !input.imageAttachments.length && !input.textFallbacks.length && !input.ocrResults.length) return {};
  return {
    attachmentIds: [...input.attachmentIds],
    modelInputModalities: input.imageInput ? ['text', 'image'] : ['text'],
    imageAttachmentCount: input.imageAttachments.length,
    imageAttachmentBase64Bytes: input.imageAttachments.reduce((t, a) => t + Buffer.byteLength(a.dataBase64, 'base64'), 0),
    imageAttachmentMimeTypes: [...new Set(input.imageAttachments.map((a) => a.mimeType))],
    textFallbackCount: input.textFallbacks.length,
    textFallbackBase64Bytes: input.textFallbacks.reduce((t, a) => t + Buffer.byteLength(a.dataBase64, 'utf8'), 0),
    textFallbackMimeTypes: [...new Set(input.textFallbacks.map((a) => a.mimeType))],
    ocrAttemptedCount: input.ocrResults.length,
    ocrRecognizedCount: input.ocrResults.filter((r) => r.status === 'recognized').length,
  };
}

export function clampAttachmentContext(text: string): string {
  return text.length > MAX_ATTACHMENT_DOCUMENT_CONTEXT_CHARS ? text.slice(0, MAX_ATTACHMENT_DOCUMENT_CONTEXT_CHARS) : text;
}
