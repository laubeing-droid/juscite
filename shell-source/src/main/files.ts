/**
 * Workspace file access for the renderer.
 *
 * Every path is resolved against the active workspace root and rejected if it
 * escapes. The 0.2.0 artifact had a dedicated path guard; this reconstruction
 * keeps the guard at the shell boundary because that is where an untrusted
 * renderer meets the filesystem.
 *
 * NOTE: reading a directory listing and reading file bytes are deliberately
 * separate channels, matching the original (`file:list-workspace-directory`
 * vs `file:read-workspace`), so the renderer can cap large reads itself.
 */
import { app, shell } from 'electron';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, statSync, watch, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { decideWorkspaceRootAdmission, type AdmissionProbeOps } from '../shared/local-path-hint.js';

export class PathGuardError extends Error {
  /** #205: 用户语言文案（无内部完整路径、无英文开发者串）。IPC 信封失败支
   * 附带此字段供 UI 直显；message 保留开发者串（含完整路径）进 workspace 日志
   * 与既有探针锚（probe-56/P11-W203/P13），诊断面不受损。 */
  readonly userMessage: string;
  constructor(message: string, userMessage?: string) {
    super(message);
    this.name = 'PathGuardError';
    this.userMessage = userMessage ?? '工作区安全边界已拒绝该操作';
  }
}

/**
 * #205: fs 错误码 → 用户语言文案（无内部路径、无英文开发者串）。
 * PathGuardError 取自带有的 userMessage；未识别错误返回 null（信封回退原
 * message），UI 文案面集中在这一张表。
 */
const FS_ERROR_USER_MESSAGES: Readonly<Record<string, string>> = {
  EISDIR: '该位置是文件夹，无法按文件打开',
  ENOENT: '文件或文件夹不存在，可能已被移动或删除',
  EACCES: '没有访问该位置的权限',
  EPERM: '没有访问该位置的权限',
  EBUSY: '该文件正被其他程序占用，请关闭后重试',
  ELOOP: '该位置存在循环链接，已停止访问',
  EMFILE: '系统打开的文件过多，请稍后重试'
};

export function userFacingWorkspaceError(error: unknown): string | null {
  if (error instanceof PathGuardError) return error.userMessage;
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' ? FS_ERROR_USER_MESSAGES[code] ?? null : null;
}

/**
 * PIT #54 (RV-07): text reads are capped so a huge workspace file cannot
 * brick the renderer editor. `truncated: true` (shared WorkspaceFileReadResult)
 * puts the renderer's write face into read-only notice mode.
 */
export const READ_TEXT_MAX_BYTES = 2 * 1024 * 1024;

/**
 * P13-W54（K0213）：二进制预览上限与白名单常量（与 READ_TEXT_MAX_BYTES 同
 * 风格）。类型白名单=MIME 表内图片/PDF 扩展名（魔数核对，见
 * BINARY_PREVIEW_MAGIC）+ 文本类扩展名；其余扩展名具名拒绝。
 */
export const READ_BINARY_MAX_BYTES = 4 * 1024 * 1024;

const BINARY_PREVIEW_TEXT_SUFFIXES: readonly string[] = [
  '.txt', '.md', '.markdown', '.json', '.csv', '.log', '.xml', '.yml', '.yaml', '.html', '.htm'
];

/** 有固定文件头的白名单类型：头不匹配即具名拒绝（防改名的可执行件冒充图）。 */
const BINARY_PREVIEW_MAGIC: ReadonlyArray<readonly [string, Buffer]> = [
  ['image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
  ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff])],
  ['image/gif', Buffer.from([0x47, 0x49, 0x46, 0x38])],
  ['image/bmp', Buffer.from([0x42, 0x4d])],
  ['application/pdf', Buffer.from([0x25, 0x50, 0x44, 0x46])]
];

/**
 * MIME → suffix map, the single source behind both `mimeTypeFromPath` and
 * `extensionFilters` (A0685). Entry order matches the old extension chain, so
 * the first suffix of an entry is the canonical one a picked file carries.
 */
const MIME_SUFFIXES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['image/png', ['.png']],
  ['image/jpeg', ['.jpg', '.jpeg']],
  ['image/gif', ['.gif']],
  ['image/webp', ['.webp']],
  ['image/bmp', ['.bmp']],
  ['image/avif', ['.avif']],
  ['image/x-icon', ['.ico']],
  ['application/pdf', ['.pdf']],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', ['.docx']],
  ['application/json', ['.json']]
];

/** Extension-based mime type for binary/image receipts (flat closed map). */
export function mimeTypeFromPath(path: string): string {
  const lower = path.toLowerCase();
  for (const [mime, suffixes] of MIME_SUFFIXES) {
    if (suffixes.some((suffix) => lower.endsWith(suffix))) return mime;
  }
  return 'application/octet-stream';
}

/** Image suffixes the MIME map already supports, for `image/*` expansion. */
const IMAGE_SUFFIXES: readonly string[] = MIME_SUFFIXES
  .filter(([mime]) => mime.startsWith('image/'))
  .flatMap(([, suffixes]) => suffixes);

/**
 * Accept MIME patterns → native dialog filter entries (A0685, adapted from the
 * source `extensionFilters`: browser-side accept strings must be expanded to
 * explicit extensions or the native picker silently drops matches). `image/*`
 * expands to every extension the MIME map supports; an unknown MIME contributes
 * nothing instead of being guessed; a bare extension passes through as typed.
 * Extensions are dotless (Electron dialog-filter convention, same as the
 * source). Returns a single combined filter (the source's 「材料文件」 shape) —
 * an empty array when nothing expands, never a guessed extension.
 */
export function extensionFilters(mimes: readonly string[]): Array<{ name: string; extensions: string[] }> {
  const extensions = new Set<string>();
  for (const mime of mimes) {
    const pattern = mime.trim().toLowerCase();
    if (!pattern || pattern === '*' || pattern === '*/*') continue;
    if (pattern === 'image/*') {
      IMAGE_SUFFIXES.forEach((suffix) => extensions.add(suffix.replace(/^\./, '')));
      continue;
    }
    const mapped = MIME_SUFFIXES.find(([entryMime]) => entryMime === pattern);
    if (mapped) {
      mapped[1].forEach((suffix) => extensions.add(suffix.replace(/^\./, '')));
      continue;
    }
    if (!pattern.includes('/')) extensions.add(pattern.replace(/^\./, ''));
  }
  return extensions.size ? [{ name: '材料文件', extensions: [...extensions] }] : [];
}

/** Shaped text read used by `file:read-workspace` and watch receipts. */
export interface TextRead {
  content: string;
  size: number;
  truncated: boolean;
}

function readTextCapped(absolute: string): TextRead {
  const buffer = readFileSync(absolute);
  const truncated = buffer.length > READ_TEXT_MAX_BYTES;
  const content = (truncated ? buffer.subarray(0, READ_TEXT_MAX_BYTES) : buffer).toString('utf8');
  return { content, size: buffer.length, truncated };
}

/** Reject `..`, separators, and Windows-illegal characters in one segment. */
export function assertSafeSegment(segment: string): string {
  if (!segment || segment === '.' || segment === '..') {
    throw new PathGuardError(`unsafe path segment: ${JSON.stringify(segment)}`, '该名称不能为空或「.」「..」，无法使用');
  }
  if (/[\\/]/.test(segment)) throw new PathGuardError(`path segment must not contain separators: ${segment}`, '该名称不能包含路径分隔符，无法使用');
  if (/[\u0000-\u001f<>:"|?*]/.test(segment)) {
    throw new PathGuardError(`path segment contains illegal characters: ${segment}`, '该名称包含不合法字符，无法使用');
  }
  return segment;
}

/** Full `..` segments or an absolute relative result escape; a name that
 * merely starts with dots (`..keep`) is legal. win32 `relative()` returns an
 * ABSOLUTE path across volumes — that must reject (PIT #56: `C:\ws` vs
 * `D:\x` passed the old `startsWith('..')` check). */
function escapesBoundary(from: string, to: string): boolean {
  const rel = relative(from, to);
  return isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`);
}

/** Canonical location of `path`: realpath when it exists, otherwise the
 * realpath of its nearest existing ancestor plus the lexical remainder (the
 * nonexistent remainder cannot carry links by definition). Walks up, so a
 * not-yet-created workspace root on first run canonicalizes against the
 * nearest existing ancestor too. */
function realLocation(path: string): string {
  let probe = path;
  for (;;) {
    if (existsSync(probe)) {
      const real = realpathSync(probe);
      const rest = relative(probe, path);
      return rest ? join(real, rest) : real;
    }
    const parent = dirname(probe);
    if (parent === probe) return probe;
    probe = parent;
  }
}

/** Resolve `target` inside `root`; throws when the result escapes.
 *
 * PIT #56 (RV-09): the old guard was lexical-only — win32 `relative()`
 * returns an ABSOLUTE path across volumes (`C:\workspace` vs `D:\external`
 * passed the `startsWith('..')` check), and fs read/write FOLLOW symlinks
 * and junctions, so a root-internal link could read/write outside the
 * workspace. Now two faces:
 *  - lexical: reject absolute relative results (cross-volume) and full `..`
 *    segments only (`..keep` is a legal name; the old check over-rejected);
 *  - realpath: the canonical location of the target must stay inside the
 *    canonical location of the root — a link that leaves the workspace is
 *    refused fail-closed, never silently followed.
 * Named boundary: node's sync fs has no openat/O_NOFOLLOW equivalent, so a
 * swap between this check and the actual read/write remains a theoretical
 * TOCTOU window; the guard runs immediately before each use. */
export function resolveInside(root: string, target: string): string {
  const absoluteRoot = resolve(root);
  const absoluteTarget = isAbsolute(target) ? resolve(target) : resolve(absoluteRoot, target);
  if (escapesBoundary(absoluteRoot, absoluteTarget)) {
    throw new PathGuardError(`path escapes the workspace root: ${target}`, '该位置已超出授权工作区范围，已拒绝访问');
  }
  if (escapesBoundary(realLocation(absoluteRoot), realLocation(absoluteTarget))) {
    throw new PathGuardError(`path escapes the workspace root (real location): ${target}`, '该位置已超出授权工作区范围，已拒绝访问');
  }
  return absoluteTarget;
}

export interface DirEntry {
  name: string;
  kind: 'file' | 'directory';
  size: number;
  modifiedMs: number;
}

/** PIT #54 (RV-07): shaped payload broadcast on `file:workspace-changed`. */
export interface WorkspaceChangedPayload {
  ok: true;
  watchId: string;
  workspaceRoot: string;
  path: string;
  content: string;
  size: number;
  truncated: boolean;
  changedAt: string;
}

/** Read-failure branch of the change payload (file deleted mid-watch etc.). */
export interface WorkspaceChangedErrorPayload {
  ok: false;
  watchId: string;
  workspaceRoot: string;
  path: string;
  message: string;
  changedAt: string;
}

/** #203: admission probes for renderer-supplied root overrides — real fs/real
 * home, the same faces `ipc.ts` `admissionOps` feed `decideWorkspaceRootAdmission`
 * with on the settings face. */
const overrideRootAdmissionOps: AdmissionProbeOps = {
  realpath: (p) => realpathSync(p),
  resolve: (p) => resolve(p),
  dirname: (p) => dirname(p),
  home: () => homedir()
};

export type WorkspaceChangedEvent = WorkspaceChangedPayload | WorkspaceChangedErrorPayload;

export class WorkspaceFiles {
  private readonly watchers = new Map<string, { stop: () => void; workspaceRoot: string }>();

  constructor(
    private readonly rootProvider: () => string,
    private readonly onChanged: (payload: WorkspaceChangedEvent) => void
  ) {}

  private root(): string {
    const root = this.rootProvider();
    if (!root) throw new PathGuardError('no workspace root is configured', '尚未设置授权工作区，请先在工作区设置中选择根文件夹');
    return resolve(root);
  }

  /**
   * PIT #54: the caller-selected root wins when provided (the write face can
   * target a workspace that differs from `settings.workspaceRoot`); an absent
   * or empty override falls back to the configured root. The resolveInside
   * guard applies to both — an override only re-bases the boundary, it never
   * relaxes it.
   *
   * #203: the renderer is the untrusted side (file header), and the channel
   * payload may carry any `workspaceRoot`. Before an override may re-base this
   * guard it must pass the SAME admission a settings root passes
   * (decideWorkspaceRootAdmission: realpath + scope gate) — otherwise one call
   * could point the boundary at a drive/filesystem root or the user home and
   * read/write outside every workspace. Rejections are named PathGuardErrors;
   * the channel family turns them into `{ok:false,message}` envelopes.
   */
  private rootFor(overrideRoot?: string): string {
    if (typeof overrideRoot === 'string' && overrideRoot.trim()) {
      const decision = decideWorkspaceRootAdmission(overrideRoot, overrideRootAdmissionOps);
      if (!decision.ok) {
        throw new PathGuardError(`workspace root override rejected (${decision.reason}): ${overrideRoot}`, '所选文件夹不能作为授权工作区，已拒绝该操作');
      }
      return decision.path;
    }
    return this.root();
  }

  listDirectory(relativePath: string, overrideRoot?: string): DirEntry[] {
    const absolute = resolveInside(this.rootFor(overrideRoot), relativePath || '.');
    return readdirSync(absolute, { withFileTypes: true }).map((entry) => {
      const full = join(absolute, entry.name);
      const stat = statSync(full);
      return {
        name: entry.name,
        // #204: Windows junction（reparse point）的 Dirent.isDirectory()=false
        // （readdir 实测报 symlink），合法链接目录被误判成 file → 面板不可
        // 浏览、点开按文件预览报 EISDIR。下面的 statSync 本就随行解析链接
        // 目标，以其 isDirectory 兜底判型，零新增系统调用。
        kind: (entry.isDirectory() || stat.isDirectory()) ? 'directory' : 'file',
        size: stat.size,
        modifiedMs: stat.mtimeMs
      } as DirEntry;
    });
  }

  resolvePath(relativePath: string, overrideRoot?: string): string {
    return resolveInside(this.rootFor(overrideRoot), relativePath);
  }

  /** Capped read (PIT #54): bytes-capped content + honest size/truncated. */
  readText(relativePath: string, overrideRoot?: string): TextRead {
    return readTextCapped(this.resolvePath(relativePath, overrideRoot));
  }

  /**
   * P13-W54（K0213）：二进制预览界限——类型白名单（图片/PDF 扩展名+魔数
   * 双验、文本类扩展名）与最大预览字节；在同一打开描述符内限量读取，超限
   * 抛具名错误、不返回部分 base64；路径解析与 MIME 推断复用现实现；大件
   * 另存/保存通道（writeText/saveClipboardImage）不经此函数，不受影响。
   */
  readBinary(relativePath: string, overrideRoot?: string): { base64: string; bytes: number } {
    const absolute = this.resolvePath(relativePath, overrideRoot);
    const mime = mimeTypeFromPath(absolute);
    const lower = absolute.toLowerCase();
    const typeAllowed = mime !== 'application/octet-stream'
      || BINARY_PREVIEW_TEXT_SUFFIXES.some((suffix) => lower.endsWith(suffix));
    if (!typeAllowed) throw new Error(`binary_preview_type_not_allowed: ${basename(absolute)}`);
    const fd = openSync(absolute, 'r');
    try {
      const size = fstatSync(fd).size;
      if (size > READ_BINARY_MAX_BYTES) {
        throw new Error(`binary_preview_too_large: ${size} bytes exceeds preview limit ${READ_BINARY_MAX_BYTES}`);
      }
      const head = Buffer.alloc(8);
      const headRead = readSync(fd, head, 0, head.length, 0);
      const magic = BINARY_PREVIEW_MAGIC.find(([entryMime]) => entryMime === mime);
      if (magic && headRead >= magic[1].length && !head.subarray(0, magic[1].length).equals(magic[1])) {
        throw new Error(`binary_preview_magic_mismatch: ${basename(absolute)}`);
      }
      const buffer = Buffer.alloc(size);
      const read = readSync(fd, buffer, 0, buffer.length, 0);
      return { base64: buffer.subarray(0, read).toString('base64'), bytes: read };
    } finally {
      closeSync(fd);
    }
  }

  writeText(relativePath: string, content: string, overrideRoot?: string): { path: string; bytes: number } {
    const absolute = this.resolvePath(relativePath, overrideRoot);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content, 'utf8');
    return { path: absolute, bytes: Buffer.byteLength(content, 'utf8') };
  }

  createDirectory(relativePath: string, overrideRoot?: string): { path: string } {
    const absolute = this.resolvePath(relativePath, overrideRoot);
    mkdirSync(absolute, { recursive: true });
    return { path: absolute };
  }

  rename(fromRelative: string, toRelative: string, overrideRoot?: string): { from: string; to: string } {
    const from = this.resolvePath(fromRelative, overrideRoot);
    const to = this.resolvePath(toRelative, overrideRoot);
    renameSync(from, to);
    return { from, to };
  }

  /**
   * P13-W33 K0007：删除走系统回收站（可还原），不再立即永久 rm。
   * shell.trashItem 抛错（占用/跨卷/拒写）时原件保持不动，向上抛带真实路径的
   * 具名错误（不进 copy+delete 兜底）；resolveInside 边界校验原样保留。
   */
  async delete(relativePath: string, overrideRoot?: string): Promise<{ path: string; existed: boolean }> {
    const absolute = this.resolvePath(relativePath, overrideRoot);
    const existed = existsSync(absolute);
    try {
      await shell.trashItem(absolute);
    } catch (error) {
      throw new Error(`删除进回收站失败: ${absolute}`, { cause: error });
    }
    return { path: absolute, existed };
  }

  /** Save a clipboard image into the workspace under a caller-chosen name. */
  saveClipboardImage(relativePath: string, pngBytes: Buffer, overrideRoot?: string): { path: string; bytes: number } {
    const absolute = this.resolvePath(relativePath, overrideRoot);
    const normalized = absolute.toLowerCase().endsWith('.png') ? absolute : `${absolute}.png`;
    assertSafeSegment(basename(normalized));
    mkdirSync(dirname(normalized), { recursive: true });
    writeFileSync(normalized, pngBytes);
    return { path: normalized, bytes: pngBytes.length };
  }

  /**
   * Watch a path; returns the initial read receipt used by
   * `file:watch-workspace` (PIT #54: the renderer remembers `watchId` from the
   * receipt and filters change events by it). The change event re-reads the
   * file and broadcasts the shaped payload the renderer's write face consumes
   * (content/size/truncated); a read failure (file deleted mid-watch) surfaces
   * as an `ok:false`-shaped message, never a thrown broadcast.
   */
  watch(watchId: string, relativePath: string, overrideRoot?: string): { watchId: string; path: string } & TextRead {
    this.unwatch(watchId);
    const workspaceRoot = this.rootFor(overrideRoot);
    const absolute = this.resolvePath(relativePath, overrideRoot);
    const emit = (): void => {
      const changedAt = new Date().toISOString();
      try {
        const read = readTextCapped(absolute);
        this.onChanged({ ok: true, watchId, workspaceRoot, path: absolute, ...read, changedAt });
      } catch (error) {
        this.onChanged({
          ok: false,
          watchId,
          workspaceRoot,
          path: absolute,
          message: error instanceof Error ? error.message : String(error),
          changedAt
        });
      }
    };
    const watcher = watch(absolute, { persistent: false }, () => {
      emit();
    });
    this.watchers.set(watchId, { stop: () => watcher.close(), workspaceRoot });
    const initial = readTextCapped(absolute);
    return { watchId, path: absolute, ...initial };
  }

  unwatch(watchId: string): boolean {
    const entry = this.watchers.get(watchId);
    if (!entry) return false;
    entry.stop();
    this.watchers.delete(watchId);
    return true;
  }

  disposeAll(): void {
    for (const entry of this.watchers.values()) entry.stop();
    this.watchers.clear();
  }
}

/** Default editors probed by `editor:list`, mirroring the artifact's intent. */
export function candidateEditorPaths(): Array<{ id: string; label: string; path: string }> {
  const localAppData = process.env['LOCALAPPDATA'] ?? '';
  const programFiles = process.env['ProgramFiles'] ?? '';
  return [
    { id: 'vscode', label: 'Visual Studio Code', path: join(localAppData, 'Programs', 'Microsoft VS Code', 'Code.exe') },
    { id: 'cursor', label: 'Cursor', path: join(localAppData, 'Programs', 'cursor', 'Cursor.exe') },
    { id: 'notepadpp', label: 'Notepad++', path: join(programFiles, 'Notepad++', 'notepad++.exe') }
  ].map((entry) => ({ ...entry, path: entry.path }));
}

export function shellUserDataPath(): string {
  return app.getPath('userData');
}
