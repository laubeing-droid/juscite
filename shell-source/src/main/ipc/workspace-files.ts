/** Workspace root admission, local path hints, workspace file CRUD, clipboard images, and local calendar IPC. */
import { BrowserWindow, clipboard, dialog, nativeImage, type IpcMainInvokeEvent } from 'electron';
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import type { InvokeChannel } from '../../shared/channels.js';
import { decideWorkspaceRootAdmission, detectLocalPath, resolveHint, type LocalPathProbeOps } from '../../shared/local-path-hint.js';
import { assertSafeSegment, DEFAULT_ADMISSION_OPS, mimeTypeFromPath, resolveInside, userFacingWorkspaceError } from '../files.js';
import { listLocalCalendars, readLocalCalendarWindow } from '../local-calendar.js';
import { errorMessage, PNG_SIGNATURE } from '../main-utils.js';
import { requirePath, requireString, showMessageBoxFor, type PutFn, type ShellContext } from './types.js';

export type AdmitVia = 'picker' | 'settings' | 'hint';

const CLIPBOARD_PNG_MAX_BYTES = 20 * 1024 * 1024;
const CLIPBOARD_PNG_MAX_PIXELS = 4096 * 4096;

async function warnWorkspaceRoot(ctx: ShellContext, win: BrowserWindow | null, title: string, message: string, detail: string): Promise<void> {
  try {
    await showMessageBoxFor(win, { type: 'warning', buttons: ['知道了'], title, message, detail, noLink: true });
  } catch (error) {
    ctx.logs.append({ category: 'workspace', message: `workspace root warning dialog failed: ${errorMessage(error)}` });
  }
}

async function threadBusyFact(ctx: ShellContext, threadId: string): Promise<{ state: 'busy' | 'idle' | 'unknown'; running: number; queued: number }> {
  try {
    const response = await ctx.runtime.request(`/v1/threads/${encodeURIComponent(threadId)}`, 'GET');
    if (!response.ok) return { state: 'unknown', running: 0, queued: 0 };
    const parsed = JSON.parse(response.body) as { busy?: unknown; running?: unknown; queued?: unknown };
    if (typeof parsed.busy !== 'boolean') return { state: 'unknown', running: 0, queued: 0 };
    return { state: parsed.busy ? 'busy' : 'idle', running: typeof parsed.running === 'number' ? parsed.running : 0, queued: typeof parsed.queued === 'number' ? parsed.queued : 0 };
  } catch {
    return { state: 'unknown', running: 0, queued: 0 };
  }
}

/** Unified workspace root admission: realpath + scope gate + thread busy check + OS confirmation. */
export async function admitWorkspaceRoot(
  ctx: ShellContext,
  rawPath: unknown,
  win: BrowserWindow | null,
  opts: { via: AdmitVia; threadId?: string }
): Promise<{ admitted: boolean; path?: string; reason?: string }> {
  const decision = decideWorkspaceRootAdmission(rawPath, DEFAULT_ADMISSION_OPS);
  if (!decision.ok) {
    const detail = decision.reason === 'path_required'
      ? '未提供可解析的目录路径，已保留原设置。'
      : decision.reason === 'path_unresolvable'
        ? `主进程 realpath 无法解析该路径（不存在或不可达），已保留原设置。\n${String(rawPath).slice(0, 400)}`
        : '整个磁盘、文件系统根或整个用户主目录不能设为授权根。\nAI 能读写的就是这个根 —— 选到这一级等于把这台电脑上的所有文件都交出去。\n请选一个具体的文件夹，比如「文档/合同」。';
    if (decision.reason !== 'path_required') {
      await warnWorkspaceRoot(ctx, win, decision.reason === 'too_broad' ? '这个文件夹范围太大' : '无法解析的路径',
        decision.reason === 'too_broad' ? '磁盘根或用户主目录不能设为本地授权根。' : '该路径无法解析，已保留原设置。', detail);
    }
    ctx.logs.append({ category: 'workspace', message: `admitWorkspaceRoot refused: reason=${decision.reason} via=${opts.via}` });
    return { admitted: false, reason: decision.reason };
  }
  if (opts.threadId) {
    const busy = await threadBusyFact(ctx, opts.threadId);
    if (busy.state !== 'idle') {
      ctx.logs.append({ category: 'workspace', message: `admitWorkspaceRoot refused: reason=turn_in_progress thread=${opts.threadId} state=${busy.state}` });
      await warnWorkspaceRoot(ctx, win, '本轮对话进行中', '该会话正在运行中，授权范围变更已拒绝。',
        `先停止当前回复再改授权范围（busy 事实来自运行核：running=${busy.running} queued=${busy.queued}）。`);
      return { admitted: false, reason: busy.state === 'busy' ? 'turn_in_progress' : 'thread_busy_unknown' };
    }
  }
  if (opts.via !== 'picker') {
    const previous = (ctx.settings.get() as { workspaceRoot?: unknown }).workspaceRoot;
    const confirm = await showMessageBoxFor(win, {
      type: 'question', buttons: ['设为授权根', '取消'], defaultId: 1, cancelId: 1,
      title: '把这个文件夹设为授权根？', message: '把这个文件夹设为授权根？', noLink: true,
      detail: `${decision.path}\n\n· AI 可以直接读写这个根里的文件\n· 它能碰到的就是这一个根\n`
        + (typeof previous === 'string' && previous ? `· 原来的「${previous}」当场失效\n` : '')
    });
    if (confirm.response !== 0) {
      ctx.logs.append({ category: 'workspace', message: `admitWorkspaceRoot declined: via=${opts.via}` });
      return { admitted: false, reason: 'declined' };
    }
  }
  ctx.files?.admitRoot?.(decision.path);
  return { admitted: true, path: decision.path };
}

/** #203: Extract persisted workspace roots from settings snapshot for boot-time seeding. */
export function collectPersistedWorkspaceRoots(settings: unknown): string[] {
  const s = (settings && typeof settings === 'object' ? settings : {}) as Record<string, unknown>;
  const write = (s.write && typeof s.write === 'object' ? s.write : {}) as Record<string, unknown>;
  const schedule = (s.schedule && typeof s.schedule === 'object' ? s.schedule : {}) as Record<string, unknown>;
  const claw = (s.claw && typeof s.claw === 'object' ? s.claw : {}) as Record<string, unknown>;
  const clawIm = (claw.im && typeof claw.im === 'object' ? claw.im : {}) as Record<string, unknown>;
  const candidates: unknown[] = [
    s.workspaceRoot,
    write.defaultWorkspaceRoot,
    write.activeWorkspaceRoot,
    ...(Array.isArray(write.workspaces) ? write.workspaces : []),
    schedule.defaultWorkspaceRoot,
    clawIm.workspaceRoot
  ];
  return candidates.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0);
}

/** #203: Enable admitted-root registry on ctx.files and seed persisted settings roots. */
export function seedAdmittedRootsFromSettings(ctx: ShellContext): void {
  const settingsSnapshot = typeof ctx.settings?.get === 'function' ? ctx.settings.get() : undefined;
  ctx.files?.enableAdmittedRootRegistry?.(collectPersistedWorkspaceRoots(settingsSnapshot));
}

export function handleLocalPathHint(ctx: ShellContext, payload: unknown) {
  const p = (payload ?? {}) as { text?: unknown; threadRoot?: unknown };
  const detected = detectLocalPath(typeof p.text === 'string' ? p.text.slice(0, 8192) : '');
  if (!detected) return { candidates: [], suggestionOnly: false, detected: false };
  const configured = (ctx.settings.get() as { workspaceRoot?: unknown }).workspaceRoot;
  const root = (typeof p.threadRoot === 'string' && p.threadRoot.trim() ? p.threadRoot.trim() : undefined)
    ?? (typeof configured === 'string' && configured.trim() ? configured.trim() : undefined);
  const hintOps: LocalPathProbeOps = {
    exists: (c) => { try { return existsSync(c); } catch { return false; } },
    isFile: (c) => { try { return statSync(c).isFile(); } catch { return false; } },
    isDir: (c) => { try { return statSync(c).isDirectory(); } catch { return false; } },
    dirname: (c) => dirname(c)
  };
  const resolved = resolveHint(detected.raw, hintOps);
  if (!resolved || !root) return { candidates: [], suggestionOnly: true, detected: true, rawPath: detected.raw };
  const insideOf = (target: string): string | null => {
    try { return resolveInside(resolve(root), resolve(target)); } catch { return null; }
  };
  const candidates: Array<{ path: string; kind: 'file' | 'dir'; inside: boolean }> = [];
  const file = resolved.file ? insideOf(resolved.file) : null;
  if (file) candidates.push({ path: file, kind: 'file', inside: true });
  const dir = insideOf(resolved.dir);
  if (dir) candidates.push({ path: dir, kind: 'dir', inside: true });
  if (candidates.length === 0) return { candidates: [], suggestionOnly: true, detected: true, rawPath: detected.raw };
  return { candidates, suggestionOnly: false, detected: true };
}

function classifyClipboardPng(png: Buffer): string | null {
  if (png.length < 24) return 'clipboard_png_too_short';
  if (!png.subarray(0, 8).equals(PNG_SIGNATURE)) return 'clipboard_png_bad_header';
  if (png.length > CLIPBOARD_PNG_MAX_BYTES) return 'clipboard_png_too_large';
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (width === 0 || height === 0) return 'clipboard_png_bad_dimensions';
  if (width * height > CLIPBOARD_PNG_MAX_PIXELS) return 'clipboard_png_dimensions_exceeded';
  return null;
}

async function readClipboardPng(event?: IpcMainInvokeEvent): Promise<Buffer | null> {
  const win = event ? BrowserWindow.fromWebContents(event.sender) : null;
  const foreground = (): boolean => !!win && !win.isDestroyed() && win.isFocused() === true;
  if (event && !foreground()) throw new Error('clipboard_window_not_foreground');
  const item = (await clipboard.read()).find((i) => i.types.includes('image/png'));
  if (!item) return null;
  const png = Buffer.from(await (await item.getType('image/png')).arrayBuffer());
  if (event && !foreground()) throw new Error('clipboard_window_not_foreground');
  const violation = classifyClipboardPng(png);
  if (violation) throw new Error(violation);
  return png;
}

const wsOverrideRoot = (payload: unknown): string | undefined => {
  const root = (payload as { workspaceRoot?: unknown } | null)?.workspaceRoot;
  return typeof root === 'string' && root ? root : undefined;
};

function wrapWorkspace(ctx: ShellContext, channel: InvokeChannel, run: () => unknown): Promise<unknown> {
  return Promise.resolve().then(run).catch((error: unknown) => {
    ctx.logs.append({ category: 'workspace', message: `${channel} failed: ${errorMessage(error)}` });
    const userMessage = userFacingWorkspaceError(error) ?? undefined;
    return { ok: false, message: errorMessage(error), ...(userMessage ? { userMessage } : {}) };
  });
}

function registerWorkspaceReadHandlers(ctx: ShellContext, put: PutFn): void {
  put('local-calendar:list', () => listLocalCalendars());
  put('local-calendar:read-window', (payload) => {
    const input = (payload && typeof payload === 'object' ? payload : {}) as { calendarId?: unknown; from?: unknown; to?: unknown };
    if (typeof input.from !== 'string' || typeof input.to !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.from) || !/^\d{4}-\d{2}-\d{2}$/.test(input.to)) {
      throw new Error('local_calendar_invalid_window');
    }
    return readLocalCalendarWindow({ ...(typeof input.calendarId === 'string' && input.calendarId ? { calendarId: input.calendarId } : {}), from: input.from, to: input.to });
  });
  put('file:list-workspace-directory', (payload) => wrapWorkspace(ctx, 'file:list-workspace-directory', () => {
    const p = (payload ?? {}) as { path?: unknown };
    const override = wsOverrideRoot(payload);
    const rel = typeof p.path === 'string' ? p.path : '.';
    const root = ctx.files.resolvePath(rel, override);
    const entries = ctx.files.listDirectory(rel, override).map((entry) => ({
      name: entry.name, path: join(root, entry.name), type: entry.kind, ext: extname(entry.name).toLowerCase()
    }));
    return { ok: true, root, entries };
  }));
  put('file:resolve-workspace', (payload) => wrapWorkspace(ctx, 'file:resolve-workspace', () => {
    const p = (payload ?? {}) as { path?: unknown };
    return { ok: true, path: ctx.files.resolvePath(typeof p.path === 'string' ? p.path : '.', wsOverrideRoot(payload)) };
  }));
  put('file:read-workspace', (payload) => wrapWorkspace(ctx, 'file:read-workspace', () => {
    const p = (payload ?? {}) as { path?: unknown; line?: unknown; column?: unknown };
    const rel = requirePath(p.path);
    const override = wsOverrideRoot(payload);
    const read = ctx.files.readText(rel, override);
    return { ok: true, path: ctx.files.resolvePath(rel, override), ...read, ...(typeof p.line === 'number' ? { line: p.line } : {}), ...(typeof p.column === 'number' ? { column: p.column } : {}) };
  }));
  put('file:read-workspace-binary', (payload) => wrapWorkspace(ctx, 'file:read-workspace-binary', () => {
    const rel = requirePath((payload as { path?: unknown } | null)?.path);
    const override = wsOverrideRoot(payload);
    const path = ctx.files.resolvePath(rel, override);
    const binary = ctx.files.readBinary(rel, override);
    return { ok: true, path, dataBase64: binary.base64, mimeType: mimeTypeFromPath(path), size: binary.bytes };
  }));
  put('file:read-workspace-image', (payload) => wrapWorkspace(ctx, 'file:read-workspace-image', () => {
    const path = ctx.files.resolvePath(requirePath((payload as { path?: unknown } | null)?.path), wsOverrideRoot(payload));
    const image = nativeImage.createFromPath(path);
    if (image.isEmpty()) throw new Error(`not a readable image: ${path}`);
    const png = image.toPNG();
    return { ok: true, path, dataUrl: image.toDataURL(), mimeType: mimeTypeFromPath(path) || 'image/png', size: png.length };
  }));
}

function registerWorkspaceWriteHandlers(ctx: ShellContext, put: PutFn): void {
  put('file:write-workspace', (payload) => wrapWorkspace(ctx, 'file:write-workspace', () => {
    const p = (payload ?? {}) as { path?: unknown; content?: unknown };
    if (typeof p.content !== 'string') throw new Error('file:write-workspace requires string content');
    return { ok: true, path: ctx.files.writeText(requirePath(p.path), p.content, wsOverrideRoot(payload)).path, savedAt: new Date().toISOString() };
  }));
  put('file:save-workspace-file-as', (payload) => wrapWorkspace(ctx, 'file:save-workspace-file-as', async () => {
    const p = (payload ?? {}) as { path?: unknown; suggestedName?: unknown };
    const sourceRelative = requirePath(p.path);
    const sourceAbs = ctx.files.resolvePath(sourceRelative, wsOverrideRoot(payload));
    if (!existsSync(sourceAbs)) throw new Error(`source file not found: ${sourceRelative}`);
    const suggested = typeof p.suggestedName === 'string' && p.suggestedName.trim() ? p.suggestedName.trim() : basename(sourceAbs);
    const result = await dialog.showSaveDialog(ctx.getMainWindow()!, { title: '另存为', defaultPath: suggested });
    if (result.canceled || !result.filePath) return { ok: false, message: 'canceled', canceled: true };
    copyFileSync(sourceAbs, result.filePath);
    return { ok: true, path: result.filePath, savedAt: new Date().toISOString() };
  }));
  put('file:create-workspace', (payload) => wrapWorkspace(ctx, 'file:create-workspace', () => {
    const p = (payload ?? {}) as { path?: unknown; content?: unknown };
    const written = ctx.files.writeText(requirePath(p.path), typeof p.content === 'string' ? p.content : '', wsOverrideRoot(payload));
    return { ok: true, path: written.path, createdAt: new Date().toISOString() };
  }));
  put('file:create-workspace-directory', (payload) => wrapWorkspace(ctx, 'file:create-workspace-directory', () => {
    const created = ctx.files.createDirectory(requirePath((payload as { path?: unknown } | null)?.path), wsOverrideRoot(payload));
    return { ok: true, path: created.path, createdAt: new Date().toISOString() };
  }));
  put('file:rename-workspace-entry', (payload) => wrapWorkspace(ctx, 'file:rename-workspace-entry', () => {
    const p = (payload ?? {}) as { path?: unknown; newName?: unknown };
    const override = wsOverrideRoot(payload);
    const from = ctx.files.resolvePath(requirePath(p.path), override);
    const to = resolveInside(dirname(from), assertSafeSegment(requireString(p.newName, 'newName')));
    const renamed = ctx.files.rename(from, to, override);
    return { ok: true, path: renamed.to, previousPath: renamed.from, renamedAt: new Date().toISOString() };
  }));
  put('file:delete-workspace-entry', (payload) => wrapWorkspace(ctx, 'file:delete-workspace-entry', async () => {
    const deleted = await ctx.files.delete(requirePath((payload as { path?: unknown } | null)?.path), wsOverrideRoot(payload));
    return { ok: true, path: deleted.path, deletedAt: new Date().toISOString() };
  }));
}

function registerClipboardAndWatchHandlers(ctx: ShellContext, put: PutFn): void {
  put('file:save-workspace-clipboard-image', (payload, event) => wrapWorkspace(ctx, 'file:save-workspace-clipboard-image', async () => {
    const p = (payload ?? {}) as { currentFilePath?: unknown; imageDirectory?: unknown };
    const override = wsOverrideRoot(payload);
    const currentFile = ctx.files.resolvePath(requirePath(p.currentFilePath), override);
    const baseDir = typeof p.imageDirectory === 'string' && p.imageDirectory ? ctx.files.resolvePath(p.imageDirectory, override) : dirname(currentFile);
    const png = await readClipboardPng(event);
    if (!png) throw new Error('no image on the clipboard');
    const fileName = `clipboard-${Date.now()}.png`;
    assertSafeSegment(fileName);
    mkdirSync(baseDir, { recursive: true });
    const saved = join(baseDir, fileName);
    writeFileSync(saved, png);
    return { ok: true, path: saved, markdownPath: relative(dirname(currentFile), saved).replace(/\\/g, '/'), createdAt: new Date().toISOString() };
  }));
  put('clipboard:read-image', async (_payload, event) => {
    try {
      const png = await readClipboardPng(event);
      if (!png) return { ok: false, message: 'no image on the clipboard' };
      return { ok: true, name: 'clipboard-image.png', mimeType: 'image/png', dataBase64: png.toString('base64'), byteSize: png.length, width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    } catch (error) {
      return { ok: false, message: errorMessage(error) };
    }
  });
  put('file:watch-workspace', (payload) => wrapWorkspace(ctx, 'file:watch-workspace', () => {
    const p = (payload ?? {}) as { watchId?: unknown; path?: unknown };
    const rel = requirePath(p.path);
    const override = wsOverrideRoot(payload);
    const watchId = typeof p.watchId === 'string' && p.watchId ? p.watchId : ctx.files.resolvePath(rel, override);
    return { ok: true, ...ctx.files.watch(watchId, rel, override), startedAt: new Date().toISOString() };
  }));
  put('file:unwatch-workspace', (payload) => {
    try { return typeof payload === 'string' ? ctx.files.unwatch(payload) : false; }
    catch (error) { ctx.logs.append({ category: 'workspace', message: `file:unwatch-workspace failed: ${errorMessage(error)}` }); return false; }
  });
}

export function registerWorkspaceFileHandlers(ctx: ShellContext, put: PutFn): void {
  registerWorkspaceReadHandlers(ctx, put);
  registerWorkspaceWriteHandlers(ctx, put);
  registerClipboardAndWatchHandlers(ctx, put);
}
