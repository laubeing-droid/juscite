/** Workspace path guard errors, MIME/preview policy, and admission probe ops. */
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { decideWorkspaceRootAdmission, type AdmissionProbeOps } from '../shared/local-path-hint.js';
import { PNG_SIGNATURE } from './main-utils.js';

export class PathGuardError extends Error {
  /** #205: 用户语言文案（无内部完整路径、无英文开发者串）；message 保留开发者串进日志与探针。 */
  readonly userMessage: string;
  constructor(message: string, userMessage?: string) {
    super(message);
    this.name = 'PathGuardError';
    this.userMessage = userMessage ?? '工作区安全边界已拒绝该操作';
  }
}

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

/** PIT #54: text reads are capped so huge workspace files cannot brick the renderer. */
export const READ_TEXT_MAX_BYTES = 2 * 1024 * 1024;

/** P13-W54 (K0213): binary preview byte limit & allow-listed text/magic signatures. */
export const READ_BINARY_MAX_BYTES = 4 * 1024 * 1024;

export const BINARY_PREVIEW_TEXT_SUFFIXES: readonly string[] = [
  '.txt', '.md', '.markdown', '.json', '.csv', '.log', '.xml', '.yml', '.yaml', '.html', '.htm'
];

export const BINARY_PREVIEW_MAGIC: ReadonlyArray<readonly [string, Buffer]> = [
  ['image/png', PNG_SIGNATURE],
  ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff])],
  ['image/gif', Buffer.from([0x47, 0x49, 0x46, 0x38])],
  ['image/bmp', Buffer.from([0x42, 0x4d])],
  ['application/pdf', Buffer.from([0x25, 0x50, 0x44, 0x46])]
];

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

export function mimeTypeFromPath(path: string): string {
  const lower = path.toLowerCase();
  for (const [mime, suffixes] of MIME_SUFFIXES) {
    if (suffixes.some((suffix) => lower.endsWith(suffix))) return mime;
  }
  return 'application/octet-stream';
}

const IMAGE_SUFFIXES: readonly string[] = MIME_SUFFIXES
  .filter(([mime]) => mime.startsWith('image/'))
  .flatMap(([, suffixes]) => suffixes);

/** Accept MIME patterns -> Electron native dialog filter entries (A0685). */
export function extensionFilters(mimes: readonly string[]): Array<{ name: string; extensions: string[] }> {
  const extensions = new Set<string>();
  for (const mime of mimes) {
    const pattern = mime.trim().toLowerCase();
    if (!pattern || pattern === '*' || pattern === '*/*') continue;
    if (pattern === 'image/*') {
      IMAGE_SUFFIXES.forEach((s) => extensions.add(s.replace(/^\./, '')));
      continue;
    }
    const mapped = MIME_SUFFIXES.find(([entryMime]) => entryMime === pattern);
    if (mapped) {
      mapped[1].forEach((s) => extensions.add(s.replace(/^\./, '')));
      continue;
    }
    if (!pattern.includes('/')) extensions.add(pattern.replace(/^\./, ''));
  }
  return extensions.size ? [{ name: '材料文件', extensions: [...extensions] }] : [];
}

/** Reject `..`, separators, and Windows-illegal characters in one segment. */
export function assertSafeSegment(segment: string): string {
  if (!segment || segment === '.' || segment === '..') {
    throw new PathGuardError(`unsafe path segment: ${JSON.stringify(segment)}`, '该名称不能为空或「.」「..」，无法使用');
  }
  if (/[\\/]/.test(segment)) {
    throw new PathGuardError(`path segment must not contain separators: ${segment}`, '该名称不能包含路径分隔符，无法使用');
  }
  if (/[\u0000-\u001f<>:"|?*]/.test(segment)) {
    throw new PathGuardError(`path segment contains illegal characters: ${segment}`, '该名称包含不合法字符，无法使用');
  }
  return segment;
}

/** Shared real-fs admission probe ops used by both WorkspaceFiles and IPC admission. */
export const DEFAULT_ADMISSION_OPS: AdmissionProbeOps = {
  realpath: (p) => realpathSync(p),
  resolve: (p) => resolve(p),
  dirname: (p) => dirname(p),
  home: () => homedir()
};

/** #203: Canonicalize a workspace root through the admission gate, returning null if rejected. */
export function canonicalizeAdmittedRoot(rawPath: unknown): string | null {
  const decision = decideWorkspaceRootAdmission(rawPath, DEFAULT_ADMISSION_OPS);
  return decision.ok ? decision.path : null;
}

/** #203: True when canonical `candidate` equals or lies strictly inside canonical `admittedRoot`. */
export function isPathInsideRoot(candidate: string, admittedRoot: string): boolean {
  const rel = relative(admittedRoot, candidate);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}

/** Default editors probed by `editor:list`. */
export function candidateEditorPaths(): Array<{ id: string; label: string; path: string }> {
  const localAppData = process.env['LOCALAPPDATA'] ?? '';
  const programFiles = process.env['ProgramFiles'] ?? '';
  return [
    { id: 'vscode', label: 'Visual Studio Code', path: join(localAppData, 'Programs', 'Microsoft VS Code', 'Code.exe') },
    { id: 'cursor', label: 'Cursor', path: join(localAppData, 'Programs', 'cursor', 'Cursor.exe') },
    { id: 'notepadpp', label: 'Notepad++', path: join(programFiles, 'Notepad++', 'notepad++.exe') }
  ];
}
