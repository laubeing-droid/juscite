/**
 * C4 附件存储 (ROADMAP B6/C4, audit named-caliber-2.md §3 ②): original
 * attachments/attachment-store.js logic port (rewritten in TS - the four
 * reference trees stay read-only, logic copy is allowed, file copy is not).
 *
 * Semantics kept from the original:
 *  - sha256 content addressing: id = `att_` + first 24 hex of the hash ->
 *    same content re-upload merges scope and returns the SAME id (idempotent);
 *  - image detection by magic bytes (PNG magic + readUInt32BE 16/20 for the
 *    dimensions, JPEG/WEBP signatures) - no image library dependency;
 *  - declared MIME vs detected image MIME mismatch -> refuse;
 *  - MIME allow-list (config.allowedMimeTypes; bare types plus the two
 *    wildcard forms - all-mime and suffixed-group);
 *  - textFallback MIME must also be allow-listed;
 *  - scope authorization: threadIds/workspaces; a scopeless attachment is
 *    globally readable, a scoped one only for its threads/workspaces;
 *    workspace paths are ~-expanded and normalized so "~/Desktop" and the
 *    absolute form are the same scope;
 *  - on-disk layout {rootDir}/{id}.bin + {id}.json + files/{id}/{safe name}.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, normalize, resolve } from 'node:path';
import type {
  AttachmentDiagnostics,
  AttachmentMetadata,
  AttachmentTextFallback,
} from './contracts.js';

export interface AttachmentStoreConfig {
  enabled: boolean;
  maxImageBytes: number;
  maxImageDimension: number;
  allowedMimeTypes: string[];
  textFallbackMaxBase64Bytes: number;
  textFallbackMaxImageDimension: number;
  textFallbackPreferredMimeType: string;
}

/** Original AttachmentsCapabilityConfig defaults (contracts/capabilities.js
 * :160-170: 5MB images, 4096 dimension cap, allow-all MIME wildcard, 512KiB /
 * 1280px webp-preferred text-fallback policy). */
export const DEFAULT_ATTACHMENT_STORE_CONFIG: AttachmentStoreConfig = {
  enabled: true,
  maxImageBytes: 5 * 1024 * 1024,
  maxImageDimension: 4096,
  allowedMimeTypes: ['*/*'],
  textFallbackMaxBase64Bytes: 512 * 1024,
  textFallbackMaxImageDimension: 1280,
  textFallbackPreferredMimeType: 'image/webp',
};

const ATTACHMENT_ID_RE = /^att_[a-f0-9]{24}$/;

export interface CreateAttachmentInput {
  name: string;
  mimeType?: string;
  data: Buffer;
  textFallback?: AttachmentTextFallback;
  threadId?: string;
  workspace?: string;
}

export interface ResolvedAttachment extends AttachmentMetadata {
  data: Buffer;
  /** Named content copy under files/{id}/{safe name} (tools read the
   * original file here; content-addressed {id}.bin keeps dedup intact). */
  localFilePath: string;
}

export interface ResolveScope {
  threadId?: string;
  workspace?: string;
}

export class FileAttachmentStore {
  private readonly writeLocks = new Map<string, Promise<void>>();

  constructor(
    private options: { rootDir: string; config: AttachmentStoreConfig; nowIso?: () => string },
  ) {}

  /** Serialize concurrent mutations for the same content-addressed id so
   * parallel idempotent uploads never truncate or race each other's files. */
  private async withIdLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.writeLocks.get(id) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((r) => { release = r; });
    const chain = prev.then(() => next);
    this.writeLocks.set(id, chain);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.writeLocks.get(id) === chain) {
        this.writeLocks.delete(id);
      }
    }
  }

  /** Atomic write via same-dir temp file + rename (with bounded Windows
   * EPERM/EBUSY retry) so concurrent readers never observe a truncated file. */
  private async writeFileAtomic(targetPath: string, data: Buffer | string, encoding?: BufferEncoding): Promise<void> {
    const tmpPath = `${targetPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      if (typeof data === 'string') {
        await writeFile(tmpPath, data, encoding ?? 'utf8');
      } else {
        await writeFile(tmpPath, data);
      }
      for (let attempt = 0; ; attempt++) {
        try {
          await rename(tmpPath, targetPath);
          return;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if ((code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') && attempt < 8) {
            await new Promise((r) => setTimeout(r, 5 * (attempt + 1)));
            continue;
          }
          throw err;
        }
      }
    } catch (err) {
      await rm(tmpPath, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  /** Managed root (path-guard base + capability face). */
  get rootDir(): string {
    return this.options.rootDir;
  }

  /** MIME allow-list in force (capability face + tests). */
  get config(): AttachmentStoreConfig {
    return this.options.config;
  }

  async create(input: CreateAttachmentInput): Promise<AttachmentMetadata> {
    await mkdir(this.options.rootDir, { recursive: true });
    const image = detectImage(input.data);
    const mimeType = image?.mimeType ?? input.mimeType ?? 'application/octet-stream';
    if (image && input.mimeType && input.mimeType !== image.mimeType) {
      throw new Error('declared MIME type does not match image content');
    }
    if (!mimeTypeAllowed(mimeType, this.options.config.allowedMimeTypes)) {
      throw new Error(`attachment MIME type is not allowed: ${mimeType}`);
    }
    if (input.textFallback) validateTextFallback(input.textFallback, this.options.config);
    const hash = createHash('sha256').update(input.data).digest('hex');
    const id = `att_${hash.slice(0, 24)}`;
    return this.withIdLock(id, async () => {
      const contentPath = this.contentPath(id);
      const metadataPath = this.metadataPath(id);
      const now = this.options.nowIso?.() ?? new Date().toISOString();
      const existing = await this.get(id);
      if (existing) {
        const next: AttachmentMetadata = {
          ...mergeScope(existing, input),
          ...(input.textFallback ? { textFallback: input.textFallback } : {}),
          updatedAt: now,
        };
        await this.writeFileAtomic(contentPath, input.data);
        await this.writeNamedContentFile(next, input.data);
        await this.writeFileAtomic(metadataPath, JSON.stringify(next, null, 2), 'utf8');
        return next;
      }
      const metadata: AttachmentMetadata = {
        id,
        name: input.name,
        mimeType,
        byteSize: input.data.byteLength,
        hash,
        ...(image?.width ? { width: image.width } : {}),
        ...(image?.height ? { height: image.height } : {}),
        ...(input.textFallback ? { textFallback: input.textFallback } : {}),
        threadIds: [],
        workspaces: [],
        createdAt: now,
        updatedAt: now,
      };
      const merged = mergeScope(metadata, input);
      await this.writeFileAtomic(contentPath, input.data);
      await this.writeNamedContentFile(merged, input.data);
      await this.writeFileAtomic(metadataPath, JSON.stringify(merged, null, 2), 'utf8');
      return merged;
    });
  }

  /** Metadata-only read; invalid ids and corrupt/missing records answer null
   * (the route maps that to 404). */
  async get(id: string): Promise<AttachmentMetadata | null> {
    try {
      validateAttachmentId(id);
    } catch {
      return null;
    }
    const metaPath = this.metadataPath(id);
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        return JSON.parse(await readFile(metaPath, 'utf8')) as AttachmentMetadata;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
          await new Promise((r) => setTimeout(r, 5 * (attempt + 1)));
          continue;
        }
        return null;
      }
    }
    return null;
  }

  /** #165 S4.1 ①：无主临时件清理标记（接纳失败/重复请求的 inline 上传孤儿）。
   * 内容寻址存储（id=内容哈希，跨线程共享）**不物理删除**——软标 orphanedAt
   * 入元数据，diagnostics 面可报告；后续没有任何回合引用时按运维面回收。 */
  async discard(id: string): Promise<void> {
    await this.withIdLock(id, async () => {
      const metadata = await this.get(id);
      if (!metadata) return;
      if ((metadata as AttachmentMetadata & { orphanedAt?: string }).orphanedAt) {
        await rm(this.contentPath(id) + '.text-v1', { force: true });
        return;
      }
      const next = { ...metadata, orphanedAt: this.options.nowIso?.() ?? new Date().toISOString() } as AttachmentMetadata;
      await this.writeFileAtomic(this.metadataPath(id), JSON.stringify(next, null, 2), 'utf8');
      await rm(this.contentPath(id) + '.text-v1', { force: true });
    });
  }

  /** Content read under scope authorization (original resolveContent). */
  async resolveContent(id: string, scope: ResolveScope): Promise<ResolvedAttachment> {
    validateAttachmentId(id);
    const metadata = await this.get(id);
    if (!metadata) throw new Error(`attachment not found: ${id}`);
    if (!isAuthorized(metadata, scope)) {
      throw new Error(`attachment is not authorized for this turn: ${id}`);
    }
    const data = await readFile(this.contentPath(id));
    return {
      ...metadata,
      data,
      localFilePath: await this.writeNamedContentFile(metadata, data),
    };
  }

  async diagnostics(): Promise<AttachmentDiagnostics> {
    await mkdir(this.options.rootDir, { recursive: true });
    const entries = await readdir(this.options.rootDir).catch(() => []);
    const metadata = await Promise.all(
      entries
        .filter((entry) => entry.endsWith('.json'))
        .map((entry) =>
          readFile(join(this.options.rootDir, entry), 'utf8')
            .then((text) => JSON.parse(text) as AttachmentMetadata)
            .catch(() => null),
        ),
    );
    const records = metadata.filter((record): record is AttachmentMetadata => Boolean(record));
    return {
      enabled: this.options.config.enabled,
      rootDir: this.options.rootDir,
      count: records.length,
      totalBytes: records.reduce((total, record) => total + record.byteSize, 0),
    };
  }

  textFallbackPolicy() {
    return {
      textFallbackMaxBase64Bytes: this.options.config.textFallbackMaxBase64Bytes,
      textFallbackMaxImageDimension: this.options.config.textFallbackMaxImageDimension,
      textFallbackPreferredMimeType: this.options.config.textFallbackPreferredMimeType,
    };
  }

  contentPath(id: string): string {
    return join(this.options.rootDir, `${id}.bin`);
  }

  namedContentPath(metadata: AttachmentMetadata): string {
    return join(this.options.rootDir, 'files', metadata.id, safeAttachmentFilename(metadata.name));
  }

  async writeNamedContentFile(metadata: AttachmentMetadata, data: Buffer): Promise<string> {
    const path = this.namedContentPath(metadata);
    await mkdir(dirname(path), { recursive: true });
    await this.writeFileAtomic(path, data);
    return path;
  }

  metadataPath(id: string): string {
    return join(this.options.rootDir, `${id}.json`);
  }
}

function validateAttachmentId(id: string): void {
  if (!ATTACHMENT_ID_RE.test(id)) {
    throw new Error(`invalid attachment id: ${id}`);
  }
}

function safeAttachmentFilename(name: string): string {
  const raw = basename(name.trim() || 'attachment');
  const safe = raw.replace(/[^\w一-龥 .()[\]-]+/g, '_').replace(/^[ ._]+|[ ._]+$/g, '');
  return safe || 'attachment';
}

function mergeScope(metadata: AttachmentMetadata, input: CreateAttachmentInput): AttachmentMetadata {
  return {
    ...metadata,
    threadIds: mergeUnique(metadata.threadIds, input.threadId),
    workspaces: mergeUnique(metadata.workspaces, input.workspace),
  };
}

function mergeUnique(values: string[], value: string | undefined): string[] {
  return value && !values.includes(value) ? [...values, value] : values;
}

/** Expand ~ and normalize per the current platform so "~/Desktop" and the
 * absolute form are one scope (original normalizeWorkspacePath). */
function normalizeWorkspacePath(path: string): string {
  const expanded = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path;
  return normalize(resolve(expanded));
}

function isAuthorized(metadata: AttachmentMetadata, scope: ResolveScope): boolean {
  if (metadata.threadIds.length === 0 && metadata.workspaces.length === 0) return true;
  if (scope.threadId && metadata.threadIds.includes(scope.threadId)) return true;
  if (scope.workspace) {
    const scopeWs = normalizeWorkspacePath(scope.workspace);
    return metadata.workspaces.some((ws) => normalizeWorkspacePath(ws) === scopeWs);
  }
  return false;
}

function validateTextFallback(fallback: AttachmentTextFallback, config: AttachmentStoreConfig): void {
  if (!mimeTypeAllowed(fallback.mimeType, config.allowedMimeTypes)) {
    throw new Error(`fallback attachment MIME type is not allowed: ${fallback.mimeType}`);
  }
}

function mimeTypeAllowed(mimeType: string, allowedMimeTypes: string[]): boolean {
  return allowedMimeTypes.some(
    (allowed) =>
      allowed === '*/*' ||
      allowed === mimeType ||
      (allowed.endsWith('/*') && mimeType.startsWith(allowed.slice(0, -1))),
  );
}

export interface DetectedImage {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  width?: number;
  height?: number;
}

/** Magic-byte image sniffing (original detectImage): PNG carries the IHDR
 * width/height at fixed BE offsets 16/20; JPEG/WEBP are signature-only. */
export function detectImage(buffer: Buffer): DetectedImage | null {
  if (buffer.length >= 24 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { mimeType: 'image/png', width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg' };
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mimeType: 'image/webp' };
  }
  return null;
}
