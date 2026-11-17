/**
 * IPC registry: the single place where every renderer channel is bound.
 *
 * B0-R1a policy (this batch): a channel is either
 *   (a) RESTORED - it has a real implementation here, or
 *   (b) STUBBED LOUD - it is registered and throws `not_implemented: <channel>`
 *       with a stable code, so an incomplete reconstruction fails visibly
 *       instead of silently returning `undefined` (which the renderer would
 *       render as an empty panel).
 *
 * There is deliberately NO third state. A channel that is neither restored nor
 * registered would surface as Electron's own "no handler registered" rejection,
 * which is acceptable but harder to triage; we register all 112 so the failure
 * names the channel and the batch.
 */
import { app, clipboard, dialog, ipcMain, nativeImage, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { INVOKE_CHANNELS, type EventChannel, type InvokeChannel } from '../shared/channels.js';
import type { SettingsStore } from './settings.js';
import type { SecretStore } from './secure-store.js';
import type { LogSink } from './logs.js';
import type { RuntimeSupervisor } from './runtime-client.js';
import { assertSafeSegment, candidateEditorPaths, resolveInside, type WorkspaceFiles } from './files.js';
import { createAndSwitchBranch, listBranches, switchBranch } from './git.js';
import type { JsonCollection } from './local-store.js';
import type { Updater } from './updater.js';

export const NOT_IMPLEMENTED_CODE = 'not_implemented';

export class NotImplementedError extends Error {
  readonly code = NOT_IMPLEMENTED_CODE;
  constructor(readonly channel: string, readonly batch = 'B0-R1a') {
    super(`not_implemented: ${channel} (pending ${batch})`);
    this.name = 'NotImplementedError';
  }
}

export interface ShellContext {
  settings: SettingsStore;
  secrets: SecretStore;
  logs: LogSink;
  runtime: RuntimeSupervisor;
  files: WorkspaceFiles;
  updater: Updater;
  /** Shell-owned authoring collections (see local-store.ts for placement note). */
  templates: JsonCollection;
  templateSources: JsonCollection;
  history: JsonCollection;
  debugTraces: JsonCollection;
  getMainWindow(): BrowserWindow | null;
  broadcast(channel: EventChannel, payload: unknown): void;
}

type Handler = (payload: unknown) => Promise<unknown> | unknown;

/** Desktop command whitelist. Anything else is rejected loudly. */
const DESKTOP_COMMANDS = new Set(['minimize', 'toggle-maximize', 'close', 'reload', 'toggle-devtools']);

/**
 * Restored handlers. Keyed by channel so the reverse log can assert that the
 * restored set and this map never diverge.
 */
export function buildHandlers(ctx: ShellContext): Map<InvokeChannel, Handler> {
  const handlers = new Map<InvokeChannel, Handler>();
  const put = (channel: InvokeChannel, handler: Handler): void => {
    handlers.set(channel, handler);
  };

  // ---- settings ----------------------------------------------------------
  put('settings:get', () => {
    const value = ctx.settings.get();
    const hasAgents = Boolean(value && typeof value === 'object' && (value as { agents?: unknown }).agents);
    const runtimeRow = hasAgents ? (value as unknown as { agents: { juscite?: Record<string, unknown> } }).agents.juscite : undefined;
    ctx.logs.append({
      category: 'settings',
      message:
        `get -> hasAgents=${hasAgents} hasRuntimeRow=${Boolean(runtimeRow)} ` +
        `port=${String(runtimeRow?.['port'])} dataDir=${String(runtimeRow?.['dataDir']).slice(0, 40)} insecure=${String(runtimeRow?.['insecure'])}`
    });
    return value;
  });
  put('settings:set', (payload) => ctx.settings.patch((payload ?? {}) as Record<string, unknown>));

  // ---- runtime plumbing --------------------------------------------------
  put('runtime:request', async (payload) => {
    const p = (payload ?? {}) as { path?: unknown; method?: unknown; body?: unknown };
    if (typeof p.path !== 'string' || !p.path.startsWith('/')) {
      throw new Error('runtime:request requires an absolute runtime path');
    }
    const method = typeof p.method === 'string' && p.method ? p.method.toUpperCase() : 'GET';
    const body = typeof p.body === 'string' ? p.body : undefined;
    const startedAt = Date.now();
    try {
      const result = await ctx.runtime.request(p.path, method, body);
      ctx.logs.append({
        category: 'req',
        message: `${method} ${p.path} -> ${result.status} ok=${result.ok} ${Date.now() - startedAt}ms len=${result.body.length}`
      });
      return result;
    } catch (error) {
      ctx.logs.append({
        category: 'req',
        message: `${method} ${p.path} -> THREW after ${Date.now() - startedAt}ms: ${error instanceof Error ? error.message : String(error)}`
      });
      throw error;
    }
  });
  put('runtime:reconnect', () => ctx.runtime.reconnect());
  put('runtime:sse:start', async (payload) => {
    const p = (payload ?? {}) as { threadId?: unknown; sinceSeq?: unknown; streamId?: unknown };
    if (typeof p.threadId !== 'string' || !p.threadId) throw new Error('runtime:sse:start requires threadId');
    const streamId = typeof p.streamId === 'string' && p.streamId ? p.streamId : p.threadId;
    const sinceSeq = typeof p.sinceSeq === 'number' ? p.sinceSeq : undefined;
    await ctx.runtime.startSse(streamId, p.threadId, sinceSeq, {
      onEvent: (frame) => {
        let parsed: unknown = frame.data;
        try {
          parsed = JSON.parse(frame.data);
        } catch {
          parsed = frame.data;
        }
        ctx.broadcast('runtime:sse-event', { streamId, id: frame.id, event: frame.event, data: parsed });
      },
      onEnd: () => ctx.broadcast('runtime:sse-end', { streamId }),
      onError: (error) => ctx.broadcast('runtime:sse-error', { streamId, code: error.code, message: error.message })
    });
    return { streamId, started: true };
  });
  put('runtime:sse:stop', (payload) => ({ stopped: typeof payload === 'string' ? ctx.runtime.stopSse(payload) : false }));

  // ---- app / logs --------------------------------------------------------
  put('app:version', () => app.getVersion());
  put('log:error', (payload) => {
    const p = (payload ?? {}) as { category?: unknown; message?: unknown; detail?: unknown };
    ctx.logs.append({
      category: typeof p.category === 'string' ? p.category : 'renderer',
      message: typeof p.message === 'string' ? p.message : '(no message)',
      detail: p.detail
    });
    return { ok: true };
  });
  put('log:get-path', () => ctx.logs.getPath());
  put('log:open-dir', async () => {
    await ctx.logs.openDir();
    return { ok: true };
  });

  // ---- workspace + files -------------------------------------------------
  put('workspace:pick-directory', async (payload) => {
    const win = ctx.getMainWindow();
    const result = await dialog.showOpenDialog(win, {
      title: '选择工作区目录',
      ...(typeof payload === 'string' && payload ? { defaultPath: payload } : {}),
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true, path: null };
    const chosen = result.filePaths[0]!;
    ctx.settings.patch({ workspaceRoot: chosen });
    return { canceled: false, path: chosen };
  });
  put('file:list-workspace-directory', (payload) => {
    const p = (payload ?? {}) as { path?: unknown };
    return ctx.files.listDirectory(typeof p.path === 'string' ? p.path : '.');
  });
  put('file:resolve-workspace', (payload) => {
    const p = (payload ?? {}) as { path?: unknown };
    return { path: ctx.files.resolvePath(typeof p.path === 'string' ? p.path : '.') };
  });
  put('file:read-workspace', (payload) => {
    const p = (payload ?? {}) as { path?: unknown };
    return { content: ctx.files.readText(requirePath(p.path)) };
  });
  put('file:read-workspace-binary', (payload) => {
    const p = (payload ?? {}) as { path?: unknown };
    return ctx.files.readBinary(requirePath(p.path));
  });
  put('file:read-workspace-image', (payload) => {
    const p = (payload ?? {}) as { path?: unknown };
    const absolute = ctx.files.resolvePath(requirePath(p.path));
    const image = nativeImage.createFromPath(absolute);
    if (image.isEmpty()) throw new Error(`not a readable image: ${absolute}`);
    return { dataUrl: image.toDataURL(), size: image.getSize() };
  });
  put('file:write-workspace', (payload) => {
    const p = (payload ?? {}) as { path?: unknown; content?: unknown };
    if (typeof p.content !== 'string') throw new Error('file:write-workspace requires string content');
    return ctx.files.writeText(requirePath(p.path), p.content);
  });
  put('file:create-workspace', (payload) => {
    const p = (payload ?? {}) as { path?: unknown; content?: unknown };
    return ctx.files.writeText(requirePath(p.path), typeof p.content === 'string' ? p.content : '');
  });
  put('file:create-workspace-directory', (payload) => {
    const p = (payload ?? {}) as { path?: unknown };
    return ctx.files.createDirectory(requirePath(p.path));
  });
  put('file:rename-workspace-entry', (payload) => {
    const p = (payload ?? {}) as { from?: unknown; to?: unknown };
    return ctx.files.rename(requirePath(p.from), requirePath(p.to));
  });
  put('file:delete-workspace-entry', (payload) => {
    const p = (payload ?? {}) as { path?: unknown };
    return ctx.files.delete(requirePath(p.path));
  });
  put('file:save-workspace-clipboard-image', (payload) => {
    const p = (payload ?? {}) as { path?: unknown; dataUrl?: unknown };
    if (typeof p.dataUrl !== 'string') throw new Error('file:save-workspace-clipboard-image requires dataUrl');
    const image = nativeImage.createFromDataURL(p.dataUrl);
    if (image.isEmpty()) throw new Error('clipboard image payload is empty');
    return ctx.files.saveClipboardImage(requirePath(p.path), image.toPNG());
  });
  put('clipboard:read-image', () => {
    const image = clipboard.readImage();
    if (image.isEmpty()) return { available: false };
    return { available: true, dataUrl: image.toDataURL(), size: image.getSize() };
  });
  put('file:watch-workspace', (payload) => {
    const p = (payload ?? {}) as { watchId?: unknown; path?: unknown };
    const watchId = typeof p.watchId === 'string' && p.watchId ? p.watchId : requirePath(p.path);
    return ctx.files.watch(watchId, requirePath(p.path));
  });
  put('file:unwatch-workspace', (payload) => ({
    stopped: typeof payload === 'string' ? ctx.files.unwatch(payload) : false
  }));

  // ---- git + editors -----------------------------------------------------
  put('git:branches', (payload) => listBranches(requireString(payload, 'workspaceRoot')));
  put('git:switch-branch', (payload) => {
    const p = (payload ?? {}) as { workspaceRoot?: unknown; branch?: unknown };
    return switchBranch(requireString(p.workspaceRoot, 'workspaceRoot'), requireString(p.branch, 'branch'));
  });
  put('git:create-and-switch-branch', (payload) => {
    const p = (payload ?? {}) as { workspaceRoot?: unknown; branch?: unknown };
    return createAndSwitchBranch(requireString(p.workspaceRoot, 'workspaceRoot'), requireString(p.branch, 'branch'));
  });
  put('editor:list', () => candidateEditorPaths().filter((editor) => existsSync(editor.path)));
  put('editor:open-path', async (payload) => {
    const p = (payload ?? {}) as { path?: unknown; editorId?: unknown };
    const target = requireString(p.path, 'path');
    const editors = candidateEditorPaths().filter((editor) => existsSync(editor.path));
    const chosen =
      typeof p.editorId === 'string' ? editors.find((editor) => editor.id === p.editorId) : editors[0];
    if (!chosen) return { opened: false, reason: 'no supported editor is installed', fallback: await shell.openPath(target) };
    return { opened: true, editor: chosen.id, fallback: await shell.openPath(target) };
  });

  // ---- desktop primitives ------------------------------------------------
  put('shell:open-external', async (payload) => {
    const url = requireString(payload, 'url');
    if (!/^https?:\/\//i.test(url)) throw new Error(`refusing to open a non-http(s) url: ${url}`);
    await shell.openExternal(url);
    return { ok: true };
  });
  put('shell:open-path', async (payload) => {
    const target = requireString(payload, 'path');
    const failure = await shell.openPath(target);
    return failure ? { ok: false, message: failure } : { ok: true };
  });
  put('knowledge:open-file', async (payload) => {
    const p = (payload ?? {}) as { path?: unknown };
    const failure = await shell.openPath(requireString(p.path, 'path'));
    return failure ? { ok: false, message: failure } : { ok: true };
  });
  put('knowledge:upload-file', (payload) => {
    const p = (payload ?? {}) as { sourcePath?: unknown; targetPath?: unknown };
    const source = requireString(p.sourcePath, 'sourcePath');
    const root = ctx.settings.get().workspaceRoot;
    if (!root) throw new Error('no workspace root is configured');
    const target = resolveInside(root, requireString(p.targetPath, 'targetPath'));
    mkdirSync(join(target, '..'), { recursive: true });
    copyFileSync(source, target);
    return { ok: true, path: target, name: basename(target) };
  });
  put('notification:turn-complete', (payload) => ({ shown: showTurnComplete(payload) }));
  put('desktop:command', (payload) => {
    const command = requireString(payload, 'command');
    if (!DESKTOP_COMMANDS.has(command)) {
      throw new Error(`unsupported desktop command: ${command}`);
    }
    const win = ctx.getMainWindow();
    if (!win) return { ok: false, reason: 'no window' };
    switch (command) {
      case 'minimize':
        win.minimize();
        break;
      case 'toggle-maximize':
        win.isMaximized() ? win.unmaximize() : win.maximize();
        break;
      case 'close':
        win.close();
        break;
      case 'reload':
        win.webContents.send('desktop:command', { command: 'reload' });
        break;
      case 'toggle-devtools':
        win.webContents.openDevTools({ mode: 'detach' });
        break;
      default:
        break;
    }
    return { ok: true };
  });

  // ---- updater -----------------------------------------------------------
  put('gui:update-state', () => ctx.updater.getState());
  put('gui:update-check', () => ctx.updater.check());
  put('gui:update-download', () => ctx.updater.download());
  put('gui:update-install', () => ctx.updater.install());

  // =========================================================================
  // R1a-2: business families as verified runtime proxies (R-proxy)
  //
  // Every mapping below cites the runtime route it forwards to. A proxy is the
  // CORRECT reconstruction for a business channel: the shell must not own the
  // operation, only move the request (总纲 1). Equivalence of a proxy is bounded
  // by its runtime route - see the reverse log's verification section.
  // =========================================================================

  /** Build a handler that forwards to a fixed runtime route. */
  const proxy = (method: string, path: string | ((payload: unknown) => string)): Handler => {
    return async (payload: unknown) => {
      const target = typeof path === 'function' ? path(payload) : path;
      const body = payload === undefined ? undefined : JSON.stringify(payload);
      return ctx.runtime.request(target, method, body);
    };
  };

  // K3 codex account -> /v1/runtime/auth/{status,login,logout} (http-server.ts:1367-1398)
  put('codex:auth-status', async (payload) => {
    const p = (payload ?? {}) as { refreshToken?: unknown };
    const query = p.refreshToken === true ? '?refresh=1' : '';
    return ctx.runtime.request(`/v1/runtime/auth/status${query}`, 'GET');
  });
  put('codex:auth-login', proxy('POST', '/v1/runtime/auth/login'));
  put('codex:auth-logout', proxy('POST', '/v1/runtime/auth/logout'));

  // K1 upstream model catalog. The runtime returns its own envelope; the
  // renderer's composer expects `{ ok, modelIds, modelGroups }`
  // (AppShell `loadComposerModels`). Proxying the raw envelope leaves the pick
  // list empty and the composer disabled - that was defect CD-5.
  put('upstream:models', async () => {
    const res = await ctx.runtime.request('/v1/runtime/models', 'GET');
    if (!res.ok) {
      ctx.logs.append({ category: 'models', message: `runtime models -> HTTP ${res.status}` });
      return { ok: false, modelIds: [], modelGroups: [] };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(res.body);
    } catch {
      ctx.logs.append({ category: 'models', message: 'runtime models -> unparsable body' });
      return { ok: false, modelIds: [], modelGroups: [] };
    }
    const shaped = shapeModelCatalog(raw);
    ctx.logs.append({
      category: 'models',
      message: `runtime models -> ok=${shaped.ok} ids=${shaped.modelIds.length} groups=${shaped.modelGroups.length} rawKeys=${Object.keys(raw as object).join(',')}`
    });
    return shaped;
  });

  // F2 learning iteration, six commands -> /v1/learning-iteration/* (http-server.ts:1079-1102)
  put('learning-iteration:status', proxy('GET', '/v1/learning-iteration/status'));
  put('learning-iteration:list', proxy('GET', '/v1/learning-iteration/list'));
  put('learning-iteration:get', proxy('GET', (p) => `/v1/learning-iteration/${encodeURIComponent(requireString(p, 'id'))}`));
  put('learning-iteration:queue', proxy('POST', '/v1/learning-iteration/queue'));
  put('learning-iteration:cancel', proxy('POST', '/v1/learning-iteration/cancel'));
  put('learning-iteration:rollback', proxy('POST', (p) => `/v1/learning-iteration/${encodeURIComponent(requireString(p, 'id'))}/rollback`));

  // I1 data compliance -> /data-compliance/* (http-server.ts:1415-1499)
  put('data-compliance:status', proxy('GET', '/data-compliance/environment'));
  put('data-compliance:request', async (payload) => {
    const p = (payload ?? {}) as { path?: unknown; method?: unknown; body?: unknown };
    const path = requireString(p.path, 'path');
    // Reuse the runtime:request discipline without letting the renderer reach
    // outside the compliance subtree.
    return ctx.runtime.request(
      path.startsWith('/data-compliance/') ? path : `/data-compliance/${path.replace(/^\/+/, '')}`,
      typeof p.method === 'string' && p.method ? p.method.toUpperCase() : 'GET',
      typeof p.body === 'string' ? p.body : p.body === undefined ? undefined : JSON.stringify(p.body)
    );
  });
  put('data-compliance:submit', proxy('POST', '/data-compliance/tasks'));
  put('data-compliance:download-file', proxy('GET', (p) => {
    const payload = (p ?? {}) as { taskId?: unknown; fileKey?: unknown };
    return `/data-compliance/tasks/${encodeURIComponent(requireString(payload.taskId, 'taskId'))}/files/${encodeURIComponent(requireString(payload.fileKey, 'fileKey'))}`;
  }));

  // D2 skills list -> /v1/skills (http-server.ts:1063)
  put('skill:list', proxy('GET', '/v1/skills'));

  // =========================================================================
  // R1a-2: shell-owned families restored locally (R-local)
  //
  // These are shell-owned in the 0.2.0 artifact (user-document authoring state +
  // skill file editing). They are dependency-free JSON/filesystem operations.
  // =========================================================================

  const skillRoot = (): string => join(app.getPath('userData'), 'skills');

  // D2 skill file editing (filesystem, guarded)
  put('skill:read-file', (payload) => {
    const p = (payload ?? {}) as { rootPath?: unknown; entryPath?: unknown };
    const root = typeof p.rootPath === 'string' && p.rootPath ? p.rootPath : skillRoot();
    const target = resolveInside(root, requireString(p.entryPath, 'entryPath'));
    return { path: target, content: readFileSync(target, 'utf8') };
  });
  put('skill:save-file', (payload) => {
    const p = (payload ?? {}) as { rootPath?: unknown; skillName?: unknown; content?: unknown };
    const root = typeof p.rootPath === 'string' && p.rootPath ? p.rootPath : skillRoot();
    const name = assertSafeSegment(requireString(p.skillName, 'skillName'));
    if (typeof p.content !== 'string') throw new Error('skill:save-file requires string content');
    const dir = resolveInside(root, name);
    mkdirSync(dir, { recursive: true });
    const target = join(dir, 'SKILL.md');
    writeFileSync(target, p.content, 'utf8');
    return { path: target, bytes: Buffer.byteLength(p.content, 'utf8') };
  });
  put('skill:open-root', async (payload) => {
    const root = typeof payload === 'string' && payload ? payload : skillRoot();
    const failure = await shell.openPath(root);
    return failure ? { ok: false, message: failure } : { ok: true, path: root };
  });

  // G5 templates (user authoring state)
  put('templates:list', () => ctx.templates.list());
  put('templates:save', (payload) => ctx.templates.save(requireRecord(payload)));
  put('templates:save-source', (payload) => ctx.templateSources.save(requireRecord(payload)));
  put('templates:delete', (payload) => ({ deleted: ctx.templates.delete(requireString(payload, 'id')) }));

  // G6 document history
  put('history:list', () => ctx.history.list());
  put('history:get', (payload) => ctx.history.get(requireString(payload, 'id')) ?? null);
  put('history:save', (payload) => ctx.history.save(requireRecord(payload)));
  put('history:delete', (payload) => ({ deleted: ctx.history.delete(requireString(payload, 'id')) }));
  put('history:clear', () => ({ removed: ctx.history.clear() }));

  // G6 inline-completion debug traces
  put('write:inline-completion-debug:list', () => ctx.debugTraces.list());
  put('write:inline-completion-debug:clear', () => ({ removed: ctx.debugTraces.clear() }));

  // K1 endpoint model probe: a direct HTTP call to a user-supplied base URL.
  // The API key never leaves this call and is never logged.
  put('upstream:models-for-endpoint', async (payload) => {
    const p = (payload ?? {}) as { baseUrl?: unknown; apiKey?: unknown; headers?: unknown };
    const baseUrl = requireString(p.baseUrl, 'baseUrl').replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(baseUrl)) throw new Error('baseUrl must be http(s)');
    const headers: Record<string, string> = { accept: 'application/json' };
    const provided = (p.headers ?? {}) as Record<string, unknown>;
    for (const [key, value] of Object.entries(provided)) {
      if (typeof value === 'string') headers[key] = value;
    }
    if (typeof p.apiKey === 'string' && p.apiKey) headers['authorization'] = `Bearer ${p.apiKey}`;
    const res = await fetch(`${baseUrl}/models`, { headers, signal: AbortSignal.timeout(20_000) });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed };
  });

  return handlers;
}

/** Helper: register every channel, routing the unhandled ones to a loud stub. */
export function registerIpc(ctx: ShellContext): {
  restored: InvokeChannel[];
  stubbed: InvokeChannel[];
} {
  const handlers = buildHandlers(ctx);
  const restored: InvokeChannel[] = [];
  const stubbed: InvokeChannel[] = [];

  for (const channel of INVOKE_CHANNELS) {
    const handler = handlers.get(channel);
    if (handler) restored.push(channel);
    else stubbed.push(channel);

    ipcMain.handle(channel, async (_event: IpcMainInvokeEvent, payload: unknown) => {
      if (!handler) throw new NotImplementedError(channel);
      return handler(payload);
    });
  }
  return { restored, stubbed };
}

// ---- small argument helpers (fail loud, same discipline as the handlers) --

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`missing or empty ${field}`);
  }
  return value;
}

function requirePath(value: unknown): string {
  const path = requireString(value, 'path');
  assertSafeSegment(basename(path));
  return path;
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('expected a plain object payload');
  }
  return value as Record<string, unknown>;
}

interface ModelGroup {
  providerId: string;
  label: string;
  modelIds: string[];
}

/**
 * Project the runtime's model catalog into the composer's expected shape.
 * Tolerant on purpose: the runtime envelope carries several candidate fields
 * (`models`, `entries`, `providers`), and an empty pick list disables the
 * composer, so we accept any of them rather than guessing one.
 */
export function shapeModelCatalog(raw: unknown): { ok: boolean; modelIds: string[]; modelGroups: ModelGroup[] } {
  const ids = new Set<string>();
  const groups: ModelGroup[] = [];
  const body = (raw ?? {}) as Record<string, unknown>;

  const pushIds = (value: unknown): string[] => {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const item of value) {
      if (typeof item === 'string' && item.trim()) out.push(item.trim());
      else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const id = rec['id'] ?? rec['model'] ?? rec['name'];
        if (typeof id === 'string' && id.trim()) out.push(id.trim());
      }
    }
    return out;
  };

  const fromEntries = pushIds(body['entries'] ?? body['modelIds'] ?? body['models']);
  for (const id of fromEntries) ids.add(id);

  const providers = Array.isArray(body['providers']) ? body['providers'] : [];
  for (const provider of providers) {
    if (!provider || typeof provider !== 'object') continue;
    const rec = provider as Record<string, unknown>;
    const providerId = typeof rec['id'] === 'string' ? rec['id'] : typeof rec['providerId'] === 'string' ? rec['providerId'] : '';
    const modelIds = pushIds(rec['models'] ?? rec['modelIds']);
    if (modelIds.length === 0) continue;
    for (const id of modelIds) ids.add(id);
    groups.push({
      providerId,
      label: typeof rec['name'] === 'string' ? rec['name'] : providerId || 'models',
      modelIds
    });
  }

  // A single curated catalog (info.models) is the last resort.
  const models = body['models'];
  if (typeof models === 'object' && models !== null && !Array.isArray(models)) {
    const info = models as Record<string, unknown>;
    const curated = pushIds(info['entries'] ?? [info['primary'], info['pro'], info['flash']]);
    for (const id of curated) ids.add(id);
    if (groups.length === 0 && curated.length > 0) {
      groups.push({ providerId: '', label: 'models', modelIds: curated });
    }
  }

  const modelIds = [...ids];
  return { ok: modelIds.length > 0, modelIds, modelGroups: groups };
}

function showTurnComplete(payload: unknown): boolean {
  const p = (payload ?? {}) as { title?: unknown; body?: unknown };
  // Imported lazily to keep this module import-light and testable.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Notification } = require('electron') as typeof import('electron');
  if (!Notification.isSupported()) return false;
  const notification = new Notification({
    title: typeof p.title === 'string' ? p.title : 'Juscite',
    body: typeof p.body === 'string' ? p.body : '本轮回复已完成'
  });
  notification.show();
  return true;
}
