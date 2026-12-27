/**
 * C4 turn 集成: resolve effective attachment ids, classify images/text-fallbacks/documentMaps/OCR,
 * and assemble <attachment_context> blocks and pre_send pipeline telemetry.
 */
import { readFile, writeFile, rename, rm, lstat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { extractDocumentText } from '../knowledge/text-extractor.js';
import {
  attachmentContextInstruction, attachmentPipelineDetails, attachmentPromptBlocks, buildDocumentMap,
  clampAttachmentContext, EMPTY_TURN_ATTACHMENTS, formatTextFallbackBlock, MAX_ATTACHMENT_DOCUMENT_TEXT_CHARS,
  type TurnAttachmentsResolution, type TurnDocumentMapEntry, type TurnFileReference,
  type TurnImageAttachment, type TurnTextFallback,
} from './document-map.js';
import { extractImageAttachmentOcr, shouldRunAttachmentOcr, type OcrResult } from './attachment-ocr.js';
import type { FileAttachmentStore } from './attachment-store.js';

export {
  attachmentContextInstruction, attachmentPipelineDetails, attachmentPromptBlocks,
  clampAttachmentContext, EMPTY_TURN_ATTACHMENTS, formatTextFallbackBlock,
  type TurnAttachmentsResolution, type TurnDocumentMapEntry, type TurnFileReference,
  type TurnImageAttachment, type TurnTextFallback,
};

export function modelImageInput(_model: string | undefined): boolean {
  const mode = String(process.env.JUSCITE_IMAGE_INPUT ?? '').trim().toLowerCase();
  if (mode === '1' || mode === 'true') return true;
  if (mode === '0' || mode === 'false') return false;
  return false;
}

export function effectiveAttachmentIds(persistedItems: { kind: string; attachmentIds?: string[] }[], turnAttachmentIds: string[] | undefined): string[] {
  const persisted = persistedItems.flatMap((item) => (item.kind === 'user_message' ? item.attachmentIds ?? [] : []));
  return [...new Set([...persisted, ...(turnAttachmentIds ?? [])].map((v) => v.trim()).filter(Boolean))];
}

type AuthorizedAttachment = Awaited<ReturnType<FileAttachmentStore['resolveContent']>>;

interface AttachmentAccum {
  imageAttachments: TurnImageAttachment[];
  textFallbacks: TurnTextFallback[];
  fileReferences: TurnFileReference[];
  ocrResults: OcrResult[];
  documentMaps: TurnDocumentMapEntry[];
}

async function resolveSingleAttachment(
  store: FileAttachmentStore, attachment: AuthorizedAttachment,
  imageInput: boolean, shouldRunImageOcr: boolean, maxBase64Bytes: number, acc: AttachmentAccum,
): Promise<void> {
  const isImage = attachment.mimeType.toLowerCase().startsWith('image/');
  if (attachment.localFilePath) {
    acc.fileReferences.push({ id: attachment.id, name: attachment.name, mimeType: attachment.mimeType, localFilePath: attachment.localFilePath });
    if (!isImage) acc.documentMaps.push(await extractAttachmentDocumentMap(store, attachment));
  }
  if (shouldRunImageOcr) {
    const ocrResult = await extractImageAttachmentOcr(attachment);
    if (ocrResult) acc.ocrResults.push(ocrResult);
  }
  if (!isImage) return;
  if (imageInput) {
    acc.imageAttachments.push({
      id: attachment.id, name: attachment.name, mimeType: attachment.mimeType, dataBase64: attachment.data.toString('base64'),
      ...(attachment.width ? { width: attachment.width } : {}),
      ...(attachment.height ? { height: attachment.height } : {}),
      ...(attachment.localFilePath ? { localFilePath: attachment.localFilePath } : {}),
    });
  } else {
    acc.textFallbacks.push(buildTextAttachmentFallback(attachment, maxBase64Bytes));
  }
}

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
  const { textFallbackMaxBase64Bytes } = input.store.textFallbackPolicy();
  const shouldRunImageOcr = shouldRunAttachmentOcr(input.model ?? '');
  const acc: AttachmentAccum = { imageAttachments: [], textFallbacks: [], fileReferences: [], ocrResults: [], documentMaps: [] };
  for (const id of input.attachmentIds) {
    const attachment = await input.store.resolveContent(id, { threadId: input.threadId, workspace: input.workspace });
    await resolveSingleAttachment(input.store, attachment, imageInput, shouldRunImageOcr, textFallbackMaxBase64Bytes, acc);
  }
  return {
    ids: [...input.attachmentIds],
    imageInput,
    ...acc,
    instructionText: attachmentContextInstruction(acc),
    visionInstruction: acc.imageAttachments.length > 0 ? '用户发送了图片，你具备图像视觉能力，可以直接查看图片内容，无需依赖 OCR 文字描述。' : '',
    pipelineDetails: attachmentPipelineDetails({ attachmentIds: input.attachmentIds, ...acc, imageInput }),
  };
}

function buildTextAttachmentFallback(attachment: {
  id: string; name: string; mimeType: string; data: Buffer; byteSize: number;
  width?: number; height?: number;
  textFallback?: { dataBase64: string; mimeType: string; byteSize: number; width?: number; height?: number; wasCompressed?: boolean };
  localFilePath?: string;
}, maxBase64Bytes: number): TurnTextFallback {
  const fallback = attachment.textFallback;
  if (fallback) {
    const over = Buffer.byteLength(fallback.dataBase64, 'utf8') > maxBase64Bytes;
    return {
      id: attachment.id, name: attachment.name, mimeType: fallback.mimeType,
      dataBase64: over ? '' : fallback.dataBase64, byteSize: fallback.byteSize,
      ...(fallback.width ? { width: fallback.width } : {}),
      ...(fallback.height ? { height: fallback.height } : {}),
      ...(fallback.wasCompressed !== undefined ? { wasCompressed: fallback.wasCompressed } : {}),
      ...(attachment.localFilePath ? { localFilePath: attachment.localFilePath } : {}),
    };
  }
  const originalBase64 = attachment.data.toString('base64');
  return {
    id: attachment.id, name: attachment.name, mimeType: attachment.mimeType,
    dataBase64: Buffer.byteLength(originalBase64, 'utf8') > maxBase64Bytes ? '' : originalBase64,
    byteSize: attachment.byteSize,
    ...(attachment.width ? { width: attachment.width } : {}),
    ...(attachment.height ? { height: attachment.height } : {}),
    ...(attachment.localFilePath ? { localFilePath: attachment.localFilePath } : {}),
    wasCompressed: false,
  };
}

type TextResult = { text: string; reused: boolean };
const parsing = new Map<string, Promise<TextResult>>();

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
        await rm(temp, { force: true }).catch(() => undefined);
      }
    }
    return { text, reused: false };
  })();
  parsing.set(target, task);
  try { return await task; } finally { parsing.delete(target); }
}

const TEXTUAL_ATTACHMENT_EXTENSIONS = new Set(['.txt', '.md', '.markdown', '.csv', '.log', '.json', '.xml', '.yaml', '.yml']);

function textualAttachment(attachment: { mimeType: string; name: string }): boolean {
  const mime = attachment.mimeType.toLowerCase();
  if (mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml' || mime === 'application/yaml') return true;
  const dot = attachment.name.lastIndexOf('.');
  return dot >= 0 && TEXTUAL_ATTACHMENT_EXTENSIONS.has(attachment.name.slice(dot).toLowerCase());
}

async function extractAttachmentDocumentMap(store: FileAttachmentStore, attachment: AuthorizedAttachment): Promise<TurnDocumentMapEntry> {
  if (!attachment.localFilePath) return { id: attachment.id, name: attachment.name, status: 'unavailable' };
  try {
    const result = await authorizedAttachmentText(store, attachment);
    let text = result.text.trim();
    if (!text && textualAttachment(attachment)) {
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(attachment.localFilePath)).trim(); }
      catch { text = ''; }
    }
    if (!text) return { id: attachment.id, name: attachment.name, status: 'empty' };
    const bounded = text.slice(0, MAX_ATTACHMENT_DOCUMENT_TEXT_CHARS);
    const map = buildDocumentMap(bounded);
    return {
      id: attachment.id, name: attachment.name, status: 'extracted', localFilePath: attachment.localFilePath,
      text: bounded, extractionReused: result.reused,
      ...(text.length > MAX_ATTACHMENT_DOCUMENT_TEXT_CHARS ? { truncated: true } : {}),
      totalLines: map.totalLines, totalChars: map.totalChars, contentStartLine: map.contentStartLine,
      headText: map.headText, sections: map.sections, noHeadings: map.noHeadings,
    };
  } catch {
    return { id: attachment.id, name: attachment.name, status: 'unavailable' };
  }
}

export function createAttachmentTurnResolver(
  store: FileAttachmentStore, model: string | undefined,
): (input: { attachmentIds: string[]; threadId: string; workspace?: string; model?: string }) => Promise<TurnAttachmentsResolution> {
  return async ({ attachmentIds, threadId, workspace, model: modelOverride }) =>
    resolveTurnAttachments({ store, attachmentIds, threadId, workspace, model: modelOverride ?? model });
}
