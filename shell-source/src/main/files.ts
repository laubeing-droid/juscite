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
import { app } from 'electron';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export class PathGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathGuardError';
  }
}

/** Reject `..`, separators, and Windows-illegal characters in one segment. */
export function assertSafeSegment(segment: string): string {
  if (!segment || segment === '.' || segment === '..') {
    throw new PathGuardError(`unsafe path segment: ${JSON.stringify(segment)}`);
  }
  if (/[\\/]/.test(segment)) throw new PathGuardError(`path segment must not contain separators: ${segment}`);
  if (/[\u0000-\u001f<>:"|?*]/.test(segment)) {
    throw new PathGuardError(`path segment contains illegal characters: ${segment}`);
  }
  return segment;
}

/** Resolve `target` inside `root`; throws when the result escapes. */
export function resolveInside(root: string, target: string): string {
  const absoluteRoot = resolve(root);
  const absoluteTarget = isAbsolute(target) ? resolve(target) : resolve(absoluteRoot, target);
  const rel = relative(absoluteRoot, absoluteTarget);
  if (rel.startsWith('..') || (rel !== '' && rel.split(sep)[0] === '..')) {
    throw new PathGuardError(`path escapes the workspace root: ${target}`);
  }
  return absoluteTarget;
}

export interface DirEntry {
  name: string;
  kind: 'file' | 'directory';
  size: number;
  modifiedMs: number;
}

export class WorkspaceFiles {
  private readonly watchers = new Map<string, () => void>();

  constructor(
    private readonly rootProvider: () => string,
    private readonly onChanged: (payload: { watchId: string; path: string; event: string }) => void
  ) {}

  private root(): string {
    const root = this.rootProvider();
    if (!root) throw new PathGuardError('no workspace root is configured');
    return resolve(root);
  }

  listDirectory(relativePath: string): DirEntry[] {
    const absolute = resolveInside(this.root(), relativePath || '.');
    return readdirSync(absolute, { withFileTypes: true }).map((entry) => {
      const full = join(absolute, entry.name);
      const stat = statSync(full);
      return {
        name: entry.name,
        kind: entry.isDirectory() ? 'directory' : 'file',
        size: stat.size,
        modifiedMs: stat.mtimeMs
      } as DirEntry;
    });
  }

  resolvePath(relativePath: string): string {
    return resolveInside(this.root(), relativePath);
  }

  readText(relativePath: string): string {
    return readFileSync(this.resolvePath(relativePath), 'utf8');
  }

  readBinary(relativePath: string): { base64: string; bytes: number } {
    const buffer = readFileSync(this.resolvePath(relativePath));
    return { base64: buffer.toString('base64'), bytes: buffer.length };
  }

  writeText(relativePath: string, content: string): { path: string; bytes: number } {
    const absolute = this.resolvePath(relativePath);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content, 'utf8');
    return { path: absolute, bytes: Buffer.byteLength(content, 'utf8') };
  }

  createDirectory(relativePath: string): { path: string } {
    const absolute = this.resolvePath(relativePath);
    mkdirSync(absolute, { recursive: true });
    return { path: absolute };
  }

  rename(fromRelative: string, toRelative: string): { from: string; to: string } {
    const from = this.resolvePath(fromRelative);
    const to = this.resolvePath(toRelative);
    renameSync(from, to);
    return { from, to };
  }

  delete(relativePath: string): { path: string; existed: boolean } {
    const absolute = this.resolvePath(relativePath);
    const existed = existsSync(absolute);
    rmSync(absolute, { recursive: true, force: true });
    return { path: absolute, existed };
  }

  /** Save a clipboard image into the workspace under a caller-chosen name. */
  saveClipboardImage(relativePath: string, pngBytes: Buffer): { path: string; bytes: number } {
    const absolute = this.resolvePath(relativePath);
    const normalized = absolute.toLowerCase().endsWith('.png') ? absolute : `${absolute}.png`;
    assertSafeSegment(basename(normalized));
    mkdirSync(dirname(normalized), { recursive: true });
    writeFileSync(normalized, pngBytes);
    return { path: normalized, bytes: pngBytes.length };
  }

  /** Watch a path; returns the id used by `file:unwatch-workspace`. */
  watch(watchId: string, relativePath: string): { watchId: string; path: string } {
    this.unwatch(watchId);
    const absolute = this.resolvePath(relativePath);
    const watcher = watch(absolute, { persistent: false }, (event) => {
      this.onChanged({ watchId, path: absolute, event });
    });
    this.watchers.set(watchId, () => watcher.close());
    return { watchId, path: absolute };
  }

  unwatch(watchId: string): boolean {
    const stop = this.watchers.get(watchId);
    if (!stop) return false;
    stop();
    this.watchers.delete(watchId);
    return true;
  }

  disposeAll(): void {
    for (const stop of this.watchers.values()) stop();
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
