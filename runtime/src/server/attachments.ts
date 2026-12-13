/**
 * C4 附件 HTTP face (ROADMAP B6/C4; port of the original
 * juscite-Kun版 dist/server/routes/attachments.js wire shapes and error
 * semantics, audit named-caliber-2.md §3 ①②③ 全量目标深度):
 *   POST /v1/attachments                    {name,mimeType?,dataBase64,
 *                                            textFallback?,threadId?,workspace?}
 *                                           -> 201 {attachment}
 *   POST /v1/attachments/from-file          {name,mimeType?,sourcePath,...}
 *                                           -> 201 {attachment}
 *   GET  /v1/attachments/:id                -> {attachment} | 404
 *   GET  /v1/attachments/:id/content        ?thread_id&workspace
 *                                           -> {attachment(data omitted),
 *                                               dataBase64}
 *                                           越权 -> 403 /not authorized/；
 *                                           不存在 -> 404
 *   GET  /v1/attachments/diagnostics        -> {enabled,rootDir,count,totalBytes}
 *                                           (COLLECTION-level path - the
 *                                           original routes/index.js:89-92
 *                                           shape; registers BEFORE /:id so
 *                                           the param route never swallows it)
 * Error mapping (original ERRORS table, runtime-error.js): no store -> 503
 * capability_unavailable "attachment store is unavailable"; bad body / store
 * refusal (MIME mismatch, unallowed MIME, bad fallback) -> 400
 * attachment_validation_failed; unknown id -> 404 not_found; scope miss ->
 * 403 forbidden with the /not authorized/ message.
 *
 * §11 危险路径防护（guardrail ⑦）：from-file 的 sourcePath 是用户提供的读取
 * 面 —— 必须经共享守卫 resolveUnderRoot 收口后才读盘（path-guard.ts 头注：
 * attachments 属 C 类端点，实装必须走 resolveUnderRoot）。受管根 = 附件库根
 * （<dataDir>/attachments）∪ 引用线程的 workspace ∪ 显式 workspace 参数；
 * 三者皆未命中 -> 400 attachment_validation_failed（具名拒绝，不静默）。
 */
import { readFile } from 'node:fs/promises';
import { RuntimeApiError } from '../contract/types.js';
import { resolveUnderRoot } from './path-guard.js';
import {
  parseFileUploadRequest,
  parseUploadRequest,
  type AttachmentDiagnostics,
  type AttachmentMetadata,
  type AttachmentIssue,
} from '../attachments/contracts.js';
import { FileAttachmentStore, detectImage } from '../attachments/attachment-store.js';
import { authorizedAttachmentText, resolveTurnAttachments } from '../attachments/attachment-turn.js';
import type { Store } from '../store/db.js';

export type { FileAttachmentStore };

function requireStore(store: FileAttachmentStore | undefined): FileAttachmentStore {
  if (!store) {
    throw new RuntimeApiError('capability_unavailable', 'attachment store is unavailable', 503);
  }
  return store;
}

function attachmentValidationError(message: string, issues?: AttachmentIssue[]): never {
  throw new RuntimeApiError('attachment_validation_failed', message, 400, issues);
}

/** Original uploadAttachment catch face: any store refusal is a 400
 * attachment_validation_failed with the store's message. */
function storeRefusal(error: unknown): never {
  attachmentValidationError(String(error instanceof Error ? error.message : error));
}

export async function uploadAttachmentFace(store: FileAttachmentStore | undefined, body: unknown): Promise<AttachmentMetadata> {
  const s = requireStore(store);
  const parsed = parseUploadRequest(body);
  if (!parsed.ok) attachmentValidationError('invalid attachment upload body', parsed.issues);
  try {
    return await s.create({
      name: parsed.value.name,
      ...(parsed.value.mimeType !== undefined ? { mimeType: parsed.value.mimeType } : {}),
      data: Buffer.from(parsed.value.dataBase64, 'base64'),
      ...(parsed.value.textFallback ? { textFallback: parsed.value.textFallback } : {}),
      ...(parsed.value.threadId ? { threadId: parsed.value.threadId } : {}),
      ...(parsed.value.workspace ? { workspace: parsed.value.workspace } : {}),
    });
  } catch (err) {
    storeRefusal(err);
  }
}

/** Managed roots a from-file sourcePath may resolve under: the attachment
 * store root plus the referenced thread's workspace plus the explicit
 * workspace param. Each candidate goes through the shared path guard. */
async function guardedSourcePath(sourcePath: string, store: FileAttachmentStore, threadId: string | undefined, workspace: string | undefined, db: Store): Promise<string> {
  const roots: string[] = [store.rootDir];
  if (threadId) {
    const thread = db.getThread(threadId);
    if (thread?.workspace) roots.push(thread.workspace);
  }
  if (workspace) roots.push(workspace);
  let lastReason = 'no managed root available for sourcePath';
  for (const root of roots) {
    const guarded = resolveUnderRoot(root, sourcePath);
    if (guarded.ok) return guarded.abs;
    lastReason = guarded.reason;
  }
  attachmentValidationError(`sourcePath escapes the managed roots (store root, thread workspace, workspace param): ${lastReason}`);
}

export async function uploadAttachmentFromFileFace(
  store: FileAttachmentStore | undefined,
  db: Store,
  body: unknown,
): Promise<AttachmentMetadata> {
  const s = requireStore(store);
  const parsed = parseFileUploadRequest(body);
  if (!parsed.ok) attachmentValidationError('invalid attachment file upload body', parsed.issues);
  try {
    const absolute = await guardedSourcePath(parsed.value.sourcePath, s, parsed.value.threadId, parsed.value.workspace, db);
    const data = await readFile(absolute).catch(() => {
      attachmentValidationError(`sourcePath is not readable: ${parsed.value.sourcePath}`);
    });
    return await s.create({
      name: parsed.value.name,
      ...(parsed.value.mimeType !== undefined ? { mimeType: parsed.value.mimeType } : {}),
      data,
      ...(parsed.value.textFallback ? { textFallback: parsed.value.textFallback } : {}),
      ...(parsed.value.threadId ? { threadId: parsed.value.threadId } : {}),
      ...(parsed.value.workspace ? { workspace: parsed.value.workspace } : {}),
    });
  } catch (err) {
    if (err instanceof RuntimeApiError) throw err;
    storeRefusal(err);
  }
}

export async function getAttachmentMetaFace(store: FileAttachmentStore | undefined, id: string): Promise<{ attachment: AttachmentMetadata }> {
  const s = requireStore(store);
  const attachment = await s.get(id);
  if (!attachment) throw new RuntimeApiError('not_found', `attachment not found: ${id}`, 404);
  return { attachment };
}

export interface AttachmentContentResponse {
  /** metadata without the binary (data: undefined marker, original wire). */
  attachment: AttachmentMetadata & { data?: undefined };
  dataBase64: string;
  extractedText?: string;
}

/** Original getAttachmentContent: resolveContent under the query scope; the
 * response omits the data buffer and carries dataBase64. /not authorized/ ->
 * 403 forbidden; everything else -> 404 not_found (routes/attachments.js
 * :62-83). */
export async function getAttachmentContentFace(
  store: FileAttachmentStore | undefined,
  id: string,
  query: URLSearchParams,
): Promise<AttachmentContentResponse> {
  const s = requireStore(store);
  try {
    const attachment = await s.resolveContent(id, {
      threadId: query.get('thread_id') ?? undefined,
      workspace: query.get('workspace') ?? undefined,
    });
    const derived = query.get('extract') === 'text' && !/^(image|text)\//i.test(attachment.mimeType)
      ? await authorizedAttachmentText(s, attachment) : undefined;
    return {
      ...(derived?.text.trim() ? { extractedText: derived.text.trim() } : {}),
      attachment: { ...attachment, data: undefined },
      dataBase64: attachment.data.toString('base64'),
    };
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error);
    if (/not authorized/i.test(message)) throw new RuntimeApiError('forbidden', message, 403);
    throw new RuntimeApiError('not_found', message, 404);
  }
}

export async function attachmentDiagnosticsFace(store: FileAttachmentStore | undefined): Promise<AttachmentDiagnostics> {
  // original attachmentDiagnostics: NO store keeps a 200 all-zero shape
  // ({enabled:false, rootDir:'', count:0, totalBytes:0}), not a 503
  if (!store) return { enabled: false, rootDir: '', count: 0, totalBytes: 0 };
  return store.diagnostics();
}

// ---------------------------------------------------------------------------
// capabilities.attachments real face (original RuntimeCapabilityState.attachments,
// contracts/capabilities.js:225-232 + :291-299 - providerCapabilityState over
// the store config + diagnostics availability)
// ---------------------------------------------------------------------------

/** Original RuntimeCapabilityState.attachments (contracts/capabilities.js
 * :225-232) projected with the standard status trio the shell reads. */
export interface AttachmentsCapabilityState {
  status: 'available' | 'disabled';
  enabled: boolean;
  available: boolean;
  reason?: string;
  maxImageBytes: number;
  maxImageDimension: number;
  allowedMimeTypes: string[];
  textFallbackMaxBase64Bytes: number;
  textFallbackMaxImageDimension: number;
  textFallbackPreferredMimeType: string;
}

export async function attachmentsCapabilityFace(store: FileAttachmentStore | undefined): Promise<AttachmentsCapabilityState> {
  if (!store) {
    return {
      status: 'disabled',
      enabled: false,
      available: false,
      reason: 'attachment store is unavailable',
      maxImageBytes: 0,
      maxImageDimension: 0,
      allowedMimeTypes: [],
      textFallbackMaxBase64Bytes: 0,
      textFallbackMaxImageDimension: 0,
      textFallbackPreferredMimeType: '',
    };
  }
  const config = store.config;
  const policy = store.textFallbackPolicy();
  return {
    status: 'available',
    enabled: true,
    available: true,
    maxImageBytes: config.maxImageBytes,
    maxImageDimension: config.maxImageDimension,
    allowedMimeTypes: [...config.allowedMimeTypes],
    textFallbackMaxBase64Bytes: policy.textFallbackMaxBase64Bytes,
    textFallbackMaxImageDimension: policy.textFallbackMaxImageDimension,
    textFallbackPreferredMimeType: policy.textFallbackPreferredMimeType,
  };
}

// ---------------------------------------------------------------------------
// turn-side attachment validation used by POST /v1/threads/:id/turns
// ---------------------------------------------------------------------------

/** Validate the attachmentIds reference channel at POST time (named 400,
 * never a silent drop): every referenced id must exist in the store. Scope
 * authorization happens again at turn execution (resolveTurnAttachments with
 * the thread's own scope - the original loop-time semantics). */
export async function validateTurnAttachmentIds(store: FileAttachmentStore | undefined, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const s = requireStore(store);
  for (const id of ids) {
    const meta = await s.get(id);
    if (!meta) {
      attachmentValidationError(`attachment not found: ${id}`);
    }
  }
}

export { detectImage, resolveTurnAttachments };
