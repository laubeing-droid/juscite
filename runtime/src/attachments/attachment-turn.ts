/**
 * C4 turn 集成 (ROADMAP B6/C4): the architecture translation of the original
 * agent-loop resolveAttachments + attachment context builders
 * (juscite-Kun版/loop/agent-loop.js:4505-4560 resolveAttachments,
 * :4655-4835 context instructions, :4861-4881 pipeline telemetry).
 *
 * Original flow: every turn resolved the EFFECTIVE attachment ids
 * (attachmentIdsForTurn = persisted user_message attachmentIds across the
 * thread + the turn's own), scope-checked each against the store
 * (threadId/workspace), then classified per the model modality:
 *   image/* on an image-input model  -> imageAttachments (base64 image parts)
 *   image/* on a text-only model     -> textFallbacks (base64 text blocks)
 *   non-image                        -> fileReferences + documentMap
 *   deepseek non-vision              -> OCR extraction (40k cap)
 * The non-image context (file access + document map + OCR) rode the model
 * request as untrusted quoted content wrapped in <attachment_context>.
 *
 * This runtime's translation: the kernel takes ONE text prompt + optional
 * file parts (session.prompt_async FilePartInput) - so resolution happens in
 * the TurnManager (it owns the store + the persisted items), the delegate
 * gets the resolution on its input, appends instructionText to the kernel
 * prompt (the same injection channel as the C1 memory / D3 skill blocks)
 * and hands imageAttachments to the kernel as data-URL file parts.
 *
 * Modality detection (modelImageInput): the original read per-model context
 * profiles (inputModalities). This runtime serves ONE configured model and
 * carries no profile table - the deterministic translation is text-only by
 * default (fail-closed: images ride the textFallback channel, content is
 * never dropped), flipped ONLY by the explicit JUSCITE_IMAGE_INPUT=1 env
 * (or forced back with =0). No model-id pattern guessing: guessing a vision
 * model would ship bytes the endpoint may reject, guessing text-only is the
 * safe side of the same uncertainty.
 */
import { readFile, writeFile, rename, rm, lstat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { extractDocumentText } from '../knowledge/text-extractor.js';
import { buildDocumentMap, renderDocumentMapText, type DocumentMap } from './document-map.js';
import { attachmentOcrInstruction, extractImageAttachmentOcr, shouldRunAttachmentOcr, type OcrResult } from './attachment-ocr.js';
import type { FileAttachmentStore } from './attachment-store.js';

const MAX_ATTACHMENT_DOCUMENT_TEXT_CHARS = 300_000;
const MAX_ATTACHMENT_DOCUMENT_CONTEXT_CHARS = 300_000;

export function modelImageInput(model: string | undefined): boolean {
  const mode = String(process.env.JUSCITE_IMAGE_INPUT ?? '').trim().toLowerCase();
  if (mode === '1' || mode === 'true') return true;
  if (mode === '0' || mode === 'false') return false;
  return false; // fail-closed default: text-only, images ride textFallback
}

export interface TurnImageAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataBase64: string;
  width?: number;
  height?: number;
  localFilePath?: string;
}

export interface TurnTextFallback {
  id: string;
  name: string;
  mimeType: string;
  /** '' when the base64 exceeds the text-fallback budget (original: content
   * omitted with a named note, metadata still delivered). */
  dataBase64: string;
  byteSize: number;
  width?: number;
  height?: number;
  wasCompressed?: boolean;
  localFilePath?: string;
}

export interface TurnFileReference {
  id: string;
  name: string;
  mimeType: string;
  localFilePath: string;
}

export interface TurnDocumentMapEntry {
  id: string;
  name: string;
  status: 'extracted' | 'empty' | 'unavailable';
  localFilePath?: string;
  text?: string;
  extractionReused?: boolean;
  truncated?: boolean;
  totalLines?: number;
  totalChars?: number;
  contentStartLine?: number;
  headText?: string;
  sections?: DocumentMap['sections'];
  noHeadings?: boolean;
}

export interface TurnAttachmentsResolution {
  /** effective (deduped) ids this turn resolved */
  ids: string[];
  imageInput: boolean;
  imageAttachments: TurnImageAttachment[];
  textFallbacks: TurnTextFallback[];
  fileReferences: TurnFileReference[];
  ocrResults: OcrResult[];
  documentMaps: TurnDocumentMapEntry[];
  /** <attachment_context> injection block ('' when nothing to inject). */
  instructionText: string;
  /** original "用户发送了图片…" vision note ('' when no image parts ride). */
  visionInstruction: string;
  /** original attachmentRequestPipelineDetails (pre_send stage telemetry). */
  pipelineDetails: Record<string, unknown>;
}

export const EMPTY_TURN_ATTACHMENTS: TurnAttachmentsResolution = {
  ids: [],
  imageInput: false,
  imageAttachments: [],
  textFallbacks: [],
  fileReferences: [],
  ocrResults: [],
  documentMaps: [],
  instructionText: '',
  visionInstruction: '',
  pipelineDetails: {},
};

/** attachmentIdsForTurn (agent-loop.js:560-566): persisted user_message
 * attachmentIds across the thread merged with this turn's own ids - thread
 * attachment context INHERITS into later turns regardless of prompt wording. */
export function effectiveAttachmentIds(persistedItems: { kind: string; attachmentIds?: string[] }[], turnAttachmentIds: string[] | undefined): string[] {
  const persisted = persistedItems.flatMap((item) => (item.kind === 'user_message' ? item.attachmentIds ?? [] : []));
  return [...new Set([...persisted, ...(turnAttachmentIds ?? [])].map((v) => v.trim()).filter(Boolean))];
}

/** resolveAttachments port. Throws when the store is missing, an id is
 * unknown, or the scope is not authorized - the turn fails with that named
 * error (original loop semantics), content is never silently dropped. */
export async function resolveTurnAttachments(input: {
  store: FileAttachmentStore | undefined;
  attachmentIds: string[];
  threadId: string;
  workspace?: string;
  model?: string;
}): Promise<TurnAttachmentsResolution> {
  if (input.attachmentIds.length === 0) return EMPTY_TURN_ATTACHMENTS;
  if (!input.store) throw new Error('attachment store is unavailable');
  const imageInput = modelImageInput(input.model);
  const textFallbackPolicy = input.store.textFallbackPolicy();
  const imageAttachments: TurnImageAttachment[] = [];
  const textFallbacks: TurnTextFallback[] = [];
  const fileReferences: TurnFileReference[] = [];
  const ocrResults: OcrResult[] = [];
  const documentMaps: TurnDocumentMapEntry[] = [];
  const shouldRunImageOcr = shouldRunAttachmentOcr(input.model ?? '');
  for (const id of input.attachmentIds) {
    const attachment = await input.store.resolveContent(id, {
      threadId: input.threadId,
      workspace: input.workspace,
    });
    if (attachment.localFilePath) {
      fileReferences.push({
        id: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        localFilePath: attachment.localFilePath,
      });
      if (!attachment.mimeType.toLowerCase().startsWith('image/')) {
        const extracted = await extractAttachmentDocumentMap(input.store, attachment);
        documentMaps.push(extracted);
      }
    }
    if (shouldRunImageOcr) {
      const ocrResult = await extractImageAttachmentOcr(attachment);
      if (ocrResult) ocrResults.push(ocrResult);
    }
    if (imageInput && attachment.mimeType.toLowerCase().startsWith('image/')) {
      imageAttachments.push({
        id: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        dataBase64: attachment.data.toString('base64'),
        ...(attachment.width ? { width: attachment.width } : {}),
        ...(attachment.height ? { height: attachment.height } : {}),
        ...(attachment.localFilePath ? { localFilePath: attachment.localFilePath } : {}),
      });
      continue;
    }
    if (attachment.mimeType.toLowerCase().startsWith('image/')) {
      // 仅图片附件走文本 fallback（文本模型需要 base64 内容）。
      // 非图片附件（docx/pdf 等）的路径和文档地图会绑定到原始
      // user_message，后续上传不会改写已经发送过的历史前缀。
      textFallbacks.push(buildTextAttachmentFallback(attachment, textFallbackPolicy.textFallbackMaxBase64Bytes));
    }
  }
  return {
    ids: [...input.attachmentIds],
    imageInput,
    imageAttachments,
    textFallbacks,
    fileReferences,
    ocrResults,
    documentMaps,
    instructionText: attachmentContextInstruction({ fileReferences, documentMaps, ocrResults }),
    visionInstruction: imageAttachments.length > 0 ? '用户发送了图片，你具备图像视觉能力，可以直接查看图片内容，无需依赖 OCR 文字描述。' : '',
    pipelineDetails: attachmentPipelineDetails({
      attachmentIds: input.attachmentIds,
      imageAttachments,
      textFallbacks,
      ocrResults,
      imageInput,
    }),
  };
}

/** buildTextAttachmentFallback (agent-loop.js:4596-4647): prefer the stored
 * textFallback payload; fall back to the original bytes; over-budget content
 * is omitted with metadata intact (never a silent drop - the [Attached file]
 * block says so explicitly). */
function buildTextAttachmentFallback(attachment: {
  id: string;
  name: string;
  mimeType: string;
  data: Buffer;
  byteSize: number;
  width?: number;
  height?: number;
  textFallback?: { dataBase64: string; mimeType: string; byteSize: number; width?: number; height?: number; wasCompressed?: boolean };
  localFilePath?: string;
}, maxBase64Bytes: number): TurnTextFallback {
  const fallback = attachment.textFallback;
  if (fallback) {
    const fallbackBase64Bytes = Buffer.byteLength(fallback.dataBase64, 'utf8');
    return {
      id: attachment.id,
      name: attachment.name,
      mimeType: fallback.mimeType,
      dataBase64: fallbackBase64Bytes > maxBase64Bytes ? '' : fallback.dataBase64,
      byteSize: fallback.byteSize,
      ...(fallback.width ? { width: fallback.width } : {}),
      ...(fallback.height ? { height: fallback.height } : {}),
      ...(fallback.wasCompressed !== undefined ? { wasCompressed: fallback.wasCompressed } : {}),
      ...(attachment.localFilePath ? { localFilePath: attachment.localFilePath } : {}),
    };
  }
  const originalBase64 = attachment.data.toString('base64');
  if (Buffer.byteLength(originalBase64, 'utf8') > maxBase64Bytes) {
    return {
      id: attachment.id,
      name: attachment.name,
      mimeType: attachment.mimeType,
      dataBase64: '',
      byteSize: attachment.byteSize,
      ...(attachment.width ? { width: attachment.width } : {}),
      ...(attachment.height ? { height: attachment.height } : {}),
      ...(attachment.localFilePath ? { localFilePath: attachment.localFilePath } : {}),
      wasCompressed: false,
    };
  }
  return {
    id: attachment.id,
    name: attachment.name,
    mimeType: attachment.mimeType,
    dataBase64: originalBase64,
    byteSize: attachment.byteSize,
    ...(attachment.width ? { width: attachment.width } : {}),
    ...(attachment.height ? { height: attachment.height } : {}),
    ...(attachment.localFilePath ? { localFilePath: attachment.localFilePath } : {}),
    wasCompressed: false,
  };
}

type AuthorizedAttachment = Awaited<ReturnType<FileAttachmentStore['resolveContent']>>;
type TextResult = { text: string; reused: boolean };
const parsing = new Map<string,Promise<TextResult>>();

// Both callers resolveContent under the current scope before consulting derived text.
export async function authorizedAttachmentText(store: FileAttachmentStore, attachment: AuthorizedAttachment): Promise<TextResult> {
  const { id, name, hash, mimeType, localFilePath } = attachment;
  const target = store.contentPath(id) + '.text-v1';
  const prior = parsing.get(target);
  if (prior) return prior;
  const task = (async () => {
    try {
      if ((await lstat(target)).isFile()) {
        const cached = JSON.parse(await readFile(target, 'utf8'));
        if (cached.id === id && cached.hash === hash && cached.mimeType === mimeType && cached.name === name &&
            typeof cached.text === 'string' && cached.text.trim()) return { text: cached.text, reused: true };
      }
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT')
        return { text: (await extractDocumentText(localFilePath)).text, reused: false };
    }
    const text = (await extractDocumentText(localFilePath)).text;
    if (text.trim()) {
      const temp = target + '.' + randomUUID();
      try {
        await writeFile(temp, JSON.stringify({ id, name, hash, mimeType, text }), { flag: 'wx', mode: 0o600 });
        const metadata = await store.get(id);
        if (metadata && !('orphanedAt' in metadata)) await rename(temp, target);
        else await rm(temp, { force: true });
      } catch {
        // Storage failure must not suppress the successful current extraction.
        await rm(temp, { force: true }).catch(() => undefined);
      }
    }
    return { text, reused: false };
  })();
  parsing.set(target, task);
  try { return await task; } finally { parsing.delete(target); }
}

/** P10-W04：纯文本附件的正文直读。extractDocumentText 只按二进制扩展名分发
 * （pdf/docx/pptx/xlsx/图片），.txt/.md 等文本附件提取恒空 → documentMap 恒
 * 'empty'，零工具回合（严格分析链）的正文载体随之失效。此处对 text/* 与常见
 * 文本扩展名按 UTF-8 严格解码直读（有损字节如实降级为 empty，不冒读）。 */
const TEXTUAL_ATTACHMENT_EXTENSIONS = new Set(['.txt', '.md', '.markdown', '.csv', '.log', '.json', '.xml', '.yaml', '.yml']);

function textualAttachment(attachment: { mimeType: string; name: string }): boolean {
  const mime = attachment.mimeType.toLowerCase();
  if (mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml' || mime === 'application/yaml') return true;
  const dot = attachment.name.lastIndexOf('.');
  return dot >= 0 && TEXTUAL_ATTACHMENT_EXTENSIONS.has(attachment.name.slice(dot).toLowerCase());
}

async function extractAttachmentDocumentMap(store: FileAttachmentStore, attachment: AuthorizedAttachment): Promise<TurnDocumentMapEntry> {
  if (!attachment.localFilePath) {
    return { id: attachment.id, name: attachment.name, status: 'unavailable' };
  }
  try {
    const result = await authorizedAttachmentText(store, attachment);
    let text = result.text.trim();
    if (!text && textualAttachment(attachment)) {
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(attachment.localFilePath)).trim();
      } catch {
        text = '';
      }
    }
    if (!text) return { id: attachment.id, name: attachment.name, status: 'empty' };
    const bounded = text.slice(0, MAX_ATTACHMENT_DOCUMENT_TEXT_CHARS);
    const map = buildDocumentMap(bounded);
    return {
      id: attachment.id,
      name: attachment.name,
      status: 'extracted',
      localFilePath: attachment.localFilePath,
      text: bounded,
      extractionReused: result.reused,
      ...(text.length > MAX_ATTACHMENT_DOCUMENT_TEXT_CHARS ? { truncated: true } : {}),
      totalLines: map.totalLines,
      totalChars: map.totalChars,
      contentStartLine: map.contentStartLine,
      headText: map.headText,
      sections: map.sections,
      noHeadings: map.noHeadings,
    };
  } catch {
    return { id: attachment.id, name: attachment.name, status: 'unavailable' };
  }
}

const ATTACHMENT_CONTEXT_BEGIN = '<attachment_context>';
const ATTACHMENT_CONTEXT_END = '</attachment_context>';

/** attachmentContextForIds + attachmentDocumentMapInstruction +
 * attachmentFileReferenceInstruction port (agent-loop.js:4698-4835), with the
 * one architecture adaptation the kernel forces: kernel read/grep built-ins
 * are deny-by-default on this runtime, so the per-segment reading rules name
 * the juscite-gui attachment_read_content MCP tool (this batch) instead of
 * the kernel built-ins the original assumed. */
export function attachmentContextInstruction(resolved: Pick<TurnAttachmentsResolution, 'fileReferences' | 'documentMaps' | 'ocrResults'>): string {
  if (
    resolved.fileReferences.length === 0 &&
    resolved.documentMaps.length === 0 &&
    resolved.ocrResults.length === 0
  ) {
    return '';
  }
  const context = [
    attachmentFileReferenceInstruction(resolved.fileReferences),
    attachmentDocumentMapInstruction(resolved.documentMaps),
    attachmentOcrInstruction(resolved.ocrResults),
  ]
    .filter(Boolean)
    .join('\n\n');
  if (!context) return '';
  return [ATTACHMENT_CONTEXT_BEGIN, context, ATTACHMENT_CONTEXT_END].join('\n\n');
}

function attachmentFileReferenceInstruction(references: TurnFileReference[]): string {
  if (references.length === 0) return '';
  const lines = [
    'Uploaded file access:',
    '- Files attached to the current user message have already been saved to local disk.',
    '- When the user asks you to inspect, process, OCR, redact, summarize, or transform an attachment, use the local file path below with the attachment tools instead of asking where the file is.',
    '- Read attached file content through the attachment_read_content tool (pass the attachment id); the local path is the stored original for tools that accept file paths.',
  ];
  for (const reference of references) {
    lines.push(`- ${reference.name} (${reference.mimeType}, ${reference.id}): ${reference.localFilePath}`);
  }
  return lines.join('\n');
}

function attachmentDocumentMapInstruction(entries: TurnDocumentMapEntry[]): string {
  if (entries.length === 0) return '';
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
      lines.push('ALREADY_INDEXED_SUMMARY ' + JSON.stringify({attachmentId:entry.id, mapLines:entry.totalLines,
        mapTruncated:!!entry.truncated, readCoverage:'UNKNOWN'}) + ' 已复用提取文本，未证明通读。全文任务请用 attachment_read_content 从首行连续读到末行。');
      continue;
    }
    if (entry.status === 'extracted' && entry.headText) {
      const map: DocumentMap = {
        totalLines: entry.totalLines ?? 0,
        totalChars: entry.totalChars ?? 0,
        contentStartLine: entry.contentStartLine ?? 1,
        headText: entry.headText,
        sections: entry.sections ?? [],
        noHeadings: entry.noHeadings ?? false,
      };
      lines.push(`--- MAP BEGIN: ${entry.name} (${entry.id}) ---`, renderDocumentMapText(map, entry.name, entry.totalChars), `--- MAP END: ${entry.name} (${entry.id}) ---`);
    } else {
      lines.push(`- ${entry.name} (${entry.id})：${entry.status === 'empty' ? '未提取到可读文本' : '当前格式无法自动提取'}`);
    }
  }
  lines.push('</uploaded_document_map>');
  return lines.join('\n');
}

/** formatAttachmentTextFallback (deepseek-compat-model-client.js:2258-2275):
 * the wire form of one text-fallback attachment on the kernel prompt. */
export function formatTextFallbackBlock(attachment: TurnTextFallback): string {
  const lines = [
    '[Attached file]',
    `Name: ${attachment.name}`,
    `FilePath: ${attachment.localFilePath ?? 'unknown'}`,
    `MIME: ${attachment.mimeType}`,
    `Bytes: ${attachment.byteSize}`,
    ...(attachment.width && attachment.height ? [`Dimensions: ${attachment.width}x${attachment.height}`] : []),
  ];
  if (attachment.dataBase64) {
    lines.push('Base64:', '```base64', attachment.dataBase64, '```');
  } else {
    lines.push('Content: omitted because the file exceeds the text fallback size limit.');
  }
  lines.push('[/Attached file]');
  return lines.join('\n');
}

/** All text-side attachment blocks joined (fallbacks + context) - what the
 * delegate appends to the kernel prompt. */
export function attachmentPromptBlocks(resolution: TurnAttachmentsResolution): string {
  const parts = [
    ...resolution.textFallbacks.map(formatTextFallbackBlock),
    resolution.instructionText,
    resolution.visionInstruction,
  ].filter(Boolean);
  return parts.join('\n\n');
}

/** attachmentRequestPipelineDetails (agent-loop.js:4861-4881) - pre_send
 * stage telemetry, the assertion surface for "附件真实进内核". */
export function attachmentPipelineDetails(input: {
  attachmentIds: string[];
  imageAttachments: TurnImageAttachment[];
  textFallbacks: TurnTextFallback[];
  ocrResults: OcrResult[];
  imageInput: boolean;
}): Record<string, unknown> {
  if (input.attachmentIds.length === 0 && input.imageAttachments.length === 0 && input.textFallbacks.length === 0 && input.ocrResults.length === 0) {
    return {};
  }
  return {
    attachmentIds: [...input.attachmentIds],
    modelInputModalities: input.imageInput ? ['text', 'image'] : ['text'],
    imageAttachmentCount: input.imageAttachments.length,
    imageAttachmentBase64Bytes: input.imageAttachments.reduce((total, attachment) => total + Buffer.byteLength(attachment.dataBase64, 'base64'), 0),
    imageAttachmentMimeTypes: [...new Set(input.imageAttachments.map((attachment) => attachment.mimeType))],
    textFallbackCount: input.textFallbacks.length,
    textFallbackBase64Bytes: input.textFallbacks.reduce((total, attachment) => total + Buffer.byteLength(attachment.dataBase64, 'utf8'), 0),
    textFallbackMimeTypes: [...new Set(input.textFallbacks.map((attachment) => attachment.mimeType))],
    ocrAttemptedCount: input.ocrResults.length,
    ocrRecognizedCount: input.ocrResults.filter((result) => result.status === 'recognized').length,
  };
}

/** Clamp the assembled context block (original MAX_ATTACHMENT_DOCUMENT_CONTEXT_CHARS). */
export function clampAttachmentContext(text: string): string {
  return text.length > MAX_ATTACHMENT_DOCUMENT_CONTEXT_CHARS ? text.slice(0, MAX_ATTACHMENT_DOCUMENT_CONTEXT_CHARS) : text;
}

/** Serve-entry closure shape (TurnManager AttachmentTurnResolver): pins the
 * store + the served model so runTurn only supplies ids/scope. */
export function createAttachmentTurnResolver(
  store: FileAttachmentStore,
  model: string | undefined,
): (input: { attachmentIds: string[]; threadId: string; workspace?: string; model?: string }) => Promise<TurnAttachmentsResolution> {
  return async ({ attachmentIds, threadId, workspace, model: modelOverride }) =>
    resolveTurnAttachments({ store, attachmentIds, threadId, workspace, model: modelOverride ?? model });
}
