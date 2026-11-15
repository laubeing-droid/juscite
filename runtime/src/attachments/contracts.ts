/**
 * C4 附件契约 (ROADMAP B6/C4, audit named-caliber-2.md §3 ②): original
 * contracts/attachments.js field-for-field port (strict shapes; no zod in
 * this runtime - the same hand-rolled issue-array validation style as
 * server/user-input-gate.ts).
 */

export interface AttachmentTextFallback {
  dataBase64: string;
  mimeType: string;
  byteSize: number;
  width?: number;
  height?: number;
  wasCompressed?: boolean;
}

export interface AttachmentMetadata {
  id: string;
  name: string;
  mimeType: string;
  byteSize: number;
  hash: string;
  width?: number;
  height?: number;
  textFallback?: AttachmentTextFallback;
  threadIds: string[];
  workspaces: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AttachmentUploadRequest {
  name: string;
  mimeType?: string;
  dataBase64: string;
  textFallback?: AttachmentTextFallback;
  threadId?: string;
  workspace?: string;
}

export interface AttachmentFileUploadRequest {
  name: string;
  mimeType?: string;
  sourcePath: string;
  textFallback?: AttachmentTextFallback;
  threadId?: string;
  workspace?: string;
}

export interface AttachmentDiagnostics {
  enabled: boolean;
  rootDir: string;
  count: number;
  totalBytes: number;
}

/** Validation issue shape (original zod issue projection: {path, message}). */
export interface AttachmentIssue {
  path: (string | number)[];
  message: string;
}

export type AttachmentParseResult<T> = { ok: true; value: T } | { ok: false; issues: AttachmentIssue[] };

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

function isInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v);
}

/** AttachmentTextFallback strict parse (original zod: dataBase64/mimeType/
 * byteSize required; width/height positive ints; wasCompressed boolean). */
export function parseTextFallback(v: unknown, prefix: (string | number)[] = []): AttachmentParseResult<AttachmentTextFallback> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    return { ok: false, issues: [{ path: [...prefix], message: 'must be an object' }] };
  }
  const rec = v as Record<string, unknown>;
  const issues: AttachmentIssue[] = [];
  if (!isNonEmptyString(rec.dataBase64)) issues.push({ path: [...prefix, 'dataBase64'], message: 'required non-empty string' });
  if (!isNonEmptyString(rec.mimeType)) issues.push({ path: [...prefix, 'mimeType'], message: 'required non-empty string' });
  if (!isInt(rec.byteSize) || rec.byteSize < 0) issues.push({ path: [...prefix, 'byteSize'], message: 'required non-negative integer' });
  if (rec.width !== undefined && (!isInt(rec.width) || rec.width <= 0)) issues.push({ path: [...prefix, 'width'], message: 'must be a positive integer' });
  if (rec.height !== undefined && (!isInt(rec.height) || rec.height <= 0)) issues.push({ path: [...prefix, 'height'], message: 'must be a positive integer' });
  if (rec.wasCompressed !== undefined && typeof rec.wasCompressed !== 'boolean') {
    issues.push({ path: [...prefix, 'wasCompressed'], message: 'must be a boolean' });
  }
  for (const key of Object.keys(rec)) {
    if (!['dataBase64', 'mimeType', 'byteSize', 'width', 'height', 'wasCompressed'].includes(key)) {
      issues.push({ path: [...prefix, key], message: 'unrecognized key' });
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    value: {
      dataBase64: rec.dataBase64 as string,
      mimeType: rec.mimeType as string,
      byteSize: rec.byteSize as number,
      ...(rec.width !== undefined ? { width: rec.width as number } : {}),
      ...(rec.height !== undefined ? { height: rec.height as number } : {}),
      ...(rec.wasCompressed !== undefined ? { wasCompressed: rec.wasCompressed as boolean } : {}),
    },
  };
}

/** Common scope keys of both upload requests ({threadId?, workspace?} strict). */
function parseScopeKeys(rec: Record<string, unknown>, prefix: (string | number)[]): { issues: AttachmentIssue[]; threadId?: string; workspace?: string } {
  const issues: AttachmentIssue[] = [];
  if (rec.threadId !== undefined && !isNonEmptyString(rec.threadId)) issues.push({ path: [...prefix, 'threadId'], message: 'must be a non-empty string' });
  if (rec.workspace !== undefined && !isNonEmptyString(rec.workspace)) issues.push({ path: [...prefix, 'workspace'], message: 'must be a non-empty string' });
  return { issues, ...(isNonEmptyString(rec.threadId) ? { threadId: rec.threadId } : {}), ...(isNonEmptyString(rec.workspace) ? { workspace: rec.workspace } : {}) };
}

/** AttachmentUploadRequest strict parse (original zod field set). */
export function parseUploadRequest(v: unknown): AttachmentParseResult<AttachmentUploadRequest> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    return { ok: false, issues: [{ path: [], message: 'must be an object' }] };
  }
  const rec = v as Record<string, unknown>;
  const issues: AttachmentIssue[] = [];
  if (!isNonEmptyString(rec.name)) issues.push({ path: ['name'], message: 'required non-empty string' });
  if (rec.mimeType !== undefined && !isNonEmptyString(rec.mimeType)) issues.push({ path: ['mimeType'], message: 'must be a non-empty string' });
  if (!isNonEmptyString(rec.dataBase64)) issues.push({ path: ['dataBase64'], message: 'required non-empty string' });
  let textFallback: AttachmentTextFallback | undefined;
  if (rec.textFallback !== undefined) {
    const parsed = parseTextFallback(rec.textFallback, ['textFallback']);
    if (parsed.ok) textFallback = parsed.value;
    else issues.push(...parsed.issues);
  }
  const scope = parseScopeKeys(rec, []);
  issues.push(...scope.issues);
  for (const key of Object.keys(rec)) {
    if (!['name', 'mimeType', 'dataBase64', 'textFallback', 'threadId', 'workspace'].includes(key)) {
      issues.push({ path: [key], message: 'unrecognized key' });
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    value: {
      name: rec.name as string,
      ...(rec.mimeType !== undefined ? { mimeType: rec.mimeType as string } : {}),
      dataBase64: rec.dataBase64 as string,
      ...(textFallback ? { textFallback } : {}),
      ...(scope.threadId ? { threadId: scope.threadId } : {}),
      ...(scope.workspace ? { workspace: scope.workspace } : {}),
    },
  };
}

/** AttachmentFileUploadRequest strict parse (original zod field set). */
export function parseFileUploadRequest(v: unknown): AttachmentParseResult<AttachmentFileUploadRequest> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    return { ok: false, issues: [{ path: [], message: 'must be an object' }] };
  }
  const rec = v as Record<string, unknown>;
  const issues: AttachmentIssue[] = [];
  if (!isNonEmptyString(rec.name)) issues.push({ path: ['name'], message: 'required non-empty string' });
  if (rec.mimeType !== undefined && !isNonEmptyString(rec.mimeType)) issues.push({ path: ['mimeType'], message: 'must be a non-empty string' });
  if (!isNonEmptyString(rec.sourcePath)) issues.push({ path: ['sourcePath'], message: 'required non-empty string' });
  let textFallback: AttachmentTextFallback | undefined;
  if (rec.textFallback !== undefined) {
    const parsed = parseTextFallback(rec.textFallback, ['textFallback']);
    if (parsed.ok) textFallback = parsed.value;
    else issues.push(...parsed.issues);
  }
  const scope = parseScopeKeys(rec, []);
  issues.push(...scope.issues);
  for (const key of Object.keys(rec)) {
    if (!['name', 'mimeType', 'sourcePath', 'textFallback', 'threadId', 'workspace'].includes(key)) {
      issues.push({ path: [key], message: 'unrecognized key' });
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    value: {
      name: rec.name as string,
      ...(rec.mimeType !== undefined ? { mimeType: rec.mimeType as string } : {}),
      sourcePath: rec.sourcePath as string,
      ...(textFallback ? { textFallback } : {}),
      ...(scope.threadId ? { threadId: scope.threadId } : {}),
      ...(scope.workspace ? { workspace: scope.workspace } : {}),
    },
  };
}
