/**
 * Workspace file access for the renderer.
 * Every path is resolved against the active workspace root and rejected if it escapes.
 */
import { shell } from 'electron';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, statSync, watch, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { decideWorkspaceRootAdmission } from '../shared/local-path-hint.js';
import { errorMessage } from './main-utils.js';
import {
  assertSafeSegment,
  BINARY_PREVIEW_MAGIC,
  BINARY_PREVIEW_TEXT_SUFFIXES,
  canonicalizeAdmittedRoot,
  DEFAULT_ADMISSION_OPS,
  isPathInsideRoot,
  mimeTypeFromPath,
  PathGuardError,
  READ_BINARY_MAX_BYTES,
  READ_TEXT_MAX_BYTES
} from './files-guard.js';

export {
  assertSafeSegment,
  candidateEditorPaths,
  DEFAULT_ADMISSION_OPS,
  extensionFilters,
  mimeTypeFromPath,
  PathGuardError,
  READ_BINARY_MAX_BYTES,
  READ_TEXT_MAX_BYTES,
  userFacingWorkspaceError
} from './files-guard.js';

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

function escapesBoundary(from: string, to: string): boolean {
  const rel = relative(from, to);
  return isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`);
}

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

/** Resolve `target` inside `root` (lexical + realpath boundary); throws when escaping. */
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

export interface WorkspaceChangedErrorPayload {
  ok: false;
  watchId: string;
  workspaceRoot: string;
  path: string;
  message: string;
  changedAt: string;
}

export type WorkspaceChangedEvent = WorkspaceChangedPayload | WorkspaceChangedErrorPayload;

export interface WorkspaceFilesOptions {
  enforceAdmittedRoots?: boolean;
  admittedRoots?: Iterable<unknown>;
}

export class WorkspaceFiles {
  private readonly watchers = new Map<string, { stop: () => void; workspaceRoot: string }>();
  private readonly admittedRoots = new Set<string>();
  private enforceRegistry: boolean;

  constructor(
    private readonly rootProvider: () => string,
    private readonly onChanged: (payload: WorkspaceChangedEvent) => void,
    options?: WorkspaceFilesOptions
  ) {
    this.enforceRegistry = options?.enforceAdmittedRoots === true;
    if (options?.admittedRoots) this.seedAdmittedRoots(options.admittedRoots);
  }

  /** #203: Admit a single directory into the main-process registry after admission validation. */
  admitRoot(rawPath: unknown): string | null {
    const canonical = canonicalizeAdmittedRoot(rawPath);
    if (!canonical) return null;
    this.admittedRoots.add(canonical);
    return canonical;
  }

  /** #203: Seed multiple persisted roots into the main-process admitted registry. */
  seedAdmittedRoots(roots: Iterable<unknown>): void {
    for (const entry of roots) this.admitRoot(entry);
  }

  /** #203: Enable strict admitted-root enforcement for overrideRoot payloads and seed known roots. */
  enableAdmittedRootRegistry(initialRoots?: Iterable<unknown>): void {
    this.enforceRegistry = true;
    this.admitRoot(this.rootProvider());
    if (initialRoots) this.seedAdmittedRoots(initialRoots);
  }

  /** Snapshot of canonical roots currently admitted in this process. */
  getAdmittedRoots(): readonly string[] {
    return [...this.admittedRoots];
  }

  private root(): string {
    const root = this.rootProvider();
    if (!root) throw new PathGuardError('no workspace root is configured', '尚未设置授权工作区，请先在工作区设置中选择根文件夹');
    return resolve(root);
  }

  private isAdmittedOverride(canonical: string): boolean {
    const active = canonicalizeAdmittedRoot(this.rootProvider());
    if (active !== null && isPathInsideRoot(canonical, active)) return true;
    for (const admitted of this.admittedRoots) {
      if (isPathInsideRoot(canonical, admitted)) return true;
    }
    return false;
  }

  private rootFor(overrideRoot?: string): string {
    if (typeof overrideRoot === 'string' && overrideRoot.trim()) {
      const decision = decideWorkspaceRootAdmission(overrideRoot, DEFAULT_ADMISSION_OPS);
      if (!decision.ok) {
        throw new PathGuardError(`workspace root override rejected (${decision.reason}): ${overrideRoot}`, '所选文件夹不能作为授权工作区，已拒绝该操作');
      }
      if (this.enforceRegistry && !this.isAdmittedOverride(decision.path)) {
        throw new PathGuardError(`workspace root override rejected (override_root_not_admitted): ${overrideRoot}`, '所选文件夹尚未获准作为授权工作区，已拒绝该操作');
      }
      return decision.path;
    }
    return this.root();
  }

  listDirectory(relativePath: string, overrideRoot?: string): DirEntry[] {
    const absolute = resolveInside(this.rootFor(overrideRoot), relativePath || '.');
    return readdirSync(absolute, { withFileTypes: true }).map((entry) => {
      const stat = statSync(join(absolute, entry.name));
      return {
        name: entry.name,
        // #204: Windows junction Dirent.isDirectory()=false; fall back to stat.isDirectory().
        kind: (entry.isDirectory() || stat.isDirectory()) ? 'directory' : 'file',
        size: stat.size,
        modifiedMs: stat.mtimeMs
      };
    });
  }

  resolvePath(relativePath: string, overrideRoot?: string): string {
    return resolveInside(this.rootFor(overrideRoot), relativePath);
  }

  readText(relativePath: string, overrideRoot?: string): TextRead {
    return readTextCapped(this.resolvePath(relativePath, overrideRoot));
  }

  /** P13-W54 (K0213): allow-listed binary preview with magic verification and byte cap. */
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

  /** P13-W33 K0007: delete moves to OS recycle bin via shell.trashItem (never permanent rm). */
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

  saveClipboardImage(relativePath: string, pngBytes: Buffer, overrideRoot?: string): { path: string; bytes: number } {
    const absolute = this.resolvePath(relativePath, overrideRoot);
    const normalized = absolute.toLowerCase().endsWith('.png') ? absolute : `${absolute}.png`;
    assertSafeSegment(basename(normalized));
    mkdirSync(dirname(normalized), { recursive: true });
    writeFileSync(normalized, pngBytes);
    return { path: normalized, bytes: pngBytes.length };
  }

  watch(watchId: string, relativePath: string, overrideRoot?: string): { watchId: string; path: string } & TextRead {
    this.unwatch(watchId);
    const workspaceRoot = this.rootFor(overrideRoot);
    const absolute = this.resolvePath(relativePath, overrideRoot);
    const emit = (): void => {
      const changedAt = new Date().toISOString();
      try {
        this.onChanged({ ok: true, watchId, workspaceRoot, path: absolute, ...readTextCapped(absolute), changedAt });
      } catch (error) {
        this.onChanged({ ok: false, watchId, workspaceRoot, path: absolute, message: errorMessage(error), changedAt });
      }
    };
    const watcher = watch(absolute, { persistent: false }, () => emit());
    this.watchers.set(watchId, { stop: () => watcher.close(), workspaceRoot });
    return { watchId, path: absolute, ...readTextCapped(absolute) };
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
