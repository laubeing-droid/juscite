/** Upstream model catalog/probing (reusing shared SSOT presets/URLs), external editors, and desktop command IPC. */
import { app, BrowserWindow, shell } from 'electron';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { DESKTOP_COMMANDS as GUI_DESKTOP_COMMANDS } from '../../shared/ds-gui-api.js';
import {
  BUILTIN_MODEL_PROVIDER_PRESETS,
  getBuiltinModelProviderPreset,
  normalizeModelProviderId
} from '../../shared/model-providers.js';
import { upstreamOpenAiModelsUrl } from '../../shared/openai-compat-url.js';
import { candidateEditorPaths } from '../files.js';
import { DEFAULT_STOP_TIMEOUT_MS, errorMessage } from '../main-utils.js';
import { assertRuntimeOutbound } from '../outbound-policy.js';
import { SECRET_MASK } from '../settings.js';
import { requireString, type PutFn, type ShellContext } from './types.js';

export interface ModelGroup {
  providerId: string;
  label: string;
  modelIds: string[];
}

interface ProviderProfile {
  id: string; name: string; apiKey: string; baseUrl: string; endpointFormat: string; models: string[];
}

interface EditorRow {
  id: string; label: string; kind: 'editor' | 'viewer'; supportsLine: boolean; available: boolean;
}

const DEFAULT_MODEL_PROVIDER_ID = 'deepseek';
const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
const UPSTREAM_MODELS_TIMEOUT_MS = 8_000;
const DESKTOP_COMMANDS = new Set<string>([...GUI_DESKTOP_COMMANDS, 'toggle-maximize', 'toggle-devtools']);
const SYSTEM_EDITOR_ROW: EditorRow = { id: 'system', label: 'System default', kind: 'viewer', supportsLine: false, available: true };

let shellLog: ((message: string) => void) | null = null;
export function registerShellLog(log: (message: string) => void): void { shellLog = log; }

function normalizeDeepseekBaseUrl(baseUrl: unknown): string {
  const trimmed = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  return trimmed || DEFAULT_DEEPSEEK_BASE_URL;
}

function normalizeProviderModels(models: unknown, fallback: string[] = [], providerId = ''): string[] {
  if (!Array.isArray(models)) return [...fallback];
  const ids = new Set<string>();
  for (const model of models) {
    if (typeof model !== 'string') continue;
    let trimmed = model.trim();
    if (providerId === 'deepseek' && ['deepseek-v4-flash', 'deepseek-chat', 'deepseek-reasoner'].includes(trimmed.toLowerCase())) {
      trimmed = 'deepseek-flash';
    }
    if (trimmed) ids.add(trimmed);
  }
  return [...ids].sort((a, b) => a.localeCompare(b));
}

function shouldUseOpenAiResponses(id: string, baseUrl: string, endpointFormat: string): boolean {
  if (id !== 'openai' || endpointFormat !== 'chat_completions') return false;
  try { return new URL(baseUrl).hostname.toLowerCase() === 'api.openai.com'; } catch { return false; }
}

function defaultModelProviderProfile(apiKey: string, baseUrl: unknown, id = DEFAULT_MODEL_PROVIDER_ID): ProviderProfile {
  const preset = getBuiltinModelProviderPreset(id);
  return {
    id,
    name: preset?.name ?? (id === DEFAULT_MODEL_PROVIDER_ID ? 'DeepSeek' : id),
    apiKey: apiKey.trim(),
    baseUrl: id === 'custom' ? String(baseUrl || '').trim() : normalizeDeepseekBaseUrl(baseUrl),
    endpointFormat: preset?.endpointFormat ?? 'chat_completions',
    models: [...(preset?.models ?? [])]
  };
}

function normalizeModelProviderProfile(input: unknown): ProviderProfile | null {
  const rec = (input ?? {}) as Record<string, unknown>;
  const id = normalizeModelProviderId(rec['id']);
  if (!id) return null;
  const preset = getBuiltinModelProviderPreset(id);
  const name = typeof rec['name'] === 'string' && rec['name'].trim() ? rec['name'].trim() : preset?.name ?? id;
  const baseUrl = typeof rec['baseUrl'] === 'string' && rec['baseUrl'].trim() ? normalizeDeepseekBaseUrl(rec['baseUrl']) : preset?.baseUrl ?? DEFAULT_DEEPSEEK_BASE_URL;
  const configured = typeof rec['endpointFormat'] === 'string' && rec['endpointFormat'].trim() ? rec['endpointFormat'].trim() : preset?.endpointFormat ?? 'chat_completions';
  return {
    id, name, baseUrl,
    apiKey: typeof rec['apiKey'] === 'string' ? rec['apiKey'].trim() : '',
    endpointFormat: shouldUseOpenAiResponses(id, baseUrl, configured) ? 'responses' : configured,
    models: normalizeProviderModels(rec['models'], preset?.models, id)
  };
}

function getModelProviderSettings(settings: Record<string, unknown>): { apiKey: string; baseUrl: string; providers: ProviderProfile[] } {
  const input = (settings['provider'] ?? {}) as Record<string, unknown>;
  const apiKey = typeof input['apiKey'] === 'string' ? input['apiKey'].trim() : '';
  const baseUrl = typeof input['baseUrl'] === 'string' && input['baseUrl'].trim() ? normalizeDeepseekBaseUrl(input['baseUrl']) : DEFAULT_DEEPSEEK_BASE_URL;
  const defaultProvider = defaultModelProviderProfile(apiKey, baseUrl);
  const providersById = new Map<string, ProviderProfile>();
  for (const preset of BUILTIN_MODEL_PROVIDER_PRESETS) {
    providersById.set(preset.id, preset.id === DEFAULT_MODEL_PROVIDER_ID ? defaultProvider : defaultModelProviderProfile('', preset.baseUrl, preset.id));
  }
  for (const rawProvider of Array.isArray(input['providers']) ? input['providers'] : []) {
    const provider = normalizeModelProviderProfile(rawProvider);
    if (!provider) continue;
    providersById.set(provider.id, provider.id === DEFAULT_MODEL_PROVIDER_ID ? { ...defaultProvider, ...provider, apiKey, baseUrl } : provider);
  }
  return { apiKey, baseUrl, providers: [...providersById.values()] };
}

function isSelectableConversationModel(modelId: string): boolean {
  const id = modelId.trim().toLowerCase();
  if (!id) return false;
  return !/(^|[-_/.])(embedding|rerank|moderation|whisper|tts|speech|transcrib|realtime|audio|image|dall-e|sora|video|ocr)([-_/.]|$)/.test(id)
    && !/^(babbage|davinci)-/.test(id) && !id.includes('computer-use');
}

async function fetchModelsForEndpoint(
  baseUrl: string,
  apiKey: string,
  options: { providerId?: string; endpointFormat?: string; headers?: Record<string, string> },
  assertOutbound: (url: string) => Promise<void>
): Promise<{ ok: boolean; modelIds?: string[]; message?: string }> {
  const key = apiKey.trim();
  if (!key) return { ok: false, message: 'Missing API key; cannot query upstream /v1/models.' };
  const base = baseUrl.trim();
  if (!base) return { ok: false, message: 'Missing base URL; cannot query upstream /v1/models.' };
  const google = options.endpointFormat?.trim() === 'google';
  const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
  if (google) headers['x-goog-api-key'] = key;
  else headers.authorization = `Bearer ${key}`;
  if (!google && (options.endpointFormat?.trim() === 'messages' || options.providerId?.trim() === 'claude')) {
    headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
  }
  try {
    const url = google ? `${base.replace(/\/+$/, '')}/models` : upstreamOpenAiModelsUrl(base);
    await assertOutbound(url);
    const res = await fetch(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(UPSTREAM_MODELS_TIMEOUT_MS) });
    const text = await res.text();
    if (!res.ok) return { ok: false, message: `Models request failed (${res.status})` };
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { return { ok: false, message: 'Upstream /v1/models returned non-JSON body.' }; }
    const data = (parsed as Record<string, unknown> | null)?.[google ? 'models' : 'data'];
    if (!Array.isArray(data)) return { ok: false, message: 'Upstream model list is missing.' };
    const ids = new Set<string>();
    for (const row of data) {
      if (!row || typeof row !== 'object') continue;
      if (google && (!Array.isArray(row.supportedGenerationMethods) || !row.supportedGenerationMethods.includes('generateContent'))) continue;
      const value = google ? row.name : row.id;
      if (typeof value !== 'string') continue;
      const id = (google ? value.replace(/^models\//, '') : value).trim();
      if (id) ids.add(id);
    }
    const sorted = [...ids].filter(isSelectableConversationModel).sort((a, b) => a.localeCompare(b));
    return sorted.length ? { ok: true, modelIds: sorted } : { ok: false, message: 'Upstream returned an empty model list.' };
  } catch (error) { return { ok: false, message: errorMessage(error) }; }
}

async function probeEndpointReachability(
  baseUrl: string,
  options: { endpointFormat?: string; timeoutMs?: number },
  assertOutbound: (url: string) => Promise<void>
): Promise<{ ok: boolean; reachable: boolean; modelIds?: string[]; message?: string }> {
  const base = baseUrl.trim();
  if (!base) return { ok: false, reachable: false, message: 'Missing base URL.' };
  const timeoutMs = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
    ? Math.min(Math.max(Math.trunc(options.timeoutMs), 500), 10_000)
    : 3_000;
  const google = options.endpointFormat?.trim() === 'google';
  try {
    const url = google ? `${base.replace(/\/+$/, '')}/models` : upstreamOpenAiModelsUrl(base);
    await assertOutbound(url);
    const res = await fetch(url, { method: 'GET', headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      return { ok: false, reachable: false, message: `Upstream unavailable (${res.status})` };
    }
    return { ok: true, reachable: true, modelIds: [] };
  } catch (error) {
    return { ok: false, reachable: false, message: errorMessage(error) };
  }
}

async function fetchUpstreamModelIds(settings: Record<string, unknown>, assertOutbound: (url: string) => Promise<void>) {
  const configured = getModelProviderSettings(settings).providers.filter((p) => p.apiKey.trim() && p.baseUrl.trim());
  if (configured.length === 0) return { ok: false, modelIds: [] as string[], modelGroups: [] as ModelGroup[] };
  const results = await Promise.all(configured.map(async (provider) => ({
    provider,
    result: await fetchModelsForEndpoint(provider.baseUrl, provider.apiKey, { providerId: provider.id, endpointFormat: provider.endpointFormat }, assertOutbound)
  })));
  const modelGroups: ModelGroup[] = results
    .filter((r) => r.result.ok && r.result.modelIds?.length)
    .map(({ provider, result }) => ({ providerId: provider.id, label: provider.name, modelIds: result.modelIds! }));
  if (modelGroups.length === 0) return { ok: false, modelIds: [], modelGroups: [] };
  const ordered = new Set<string>(['auto']);
  for (const group of modelGroups) for (const id of group.modelIds) ordered.add(id);
  const tail = [...ordered].filter((id) => id !== 'auto').sort((a, b) => a.localeCompare(b));
  return { ok: true, modelIds: ['auto', ...tail], modelGroups };
}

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
  for (const id of pushIds(body['entries'] ?? body['modelIds'] ?? body['models'])) ids.add(id);
  for (const provider of Array.isArray(body['providers']) ? body['providers'] : []) {
    if (!provider || typeof provider !== 'object') continue;
    const rec = provider as Record<string, unknown>;
    const providerId = typeof rec['id'] === 'string' ? rec['id'] : typeof rec['providerId'] === 'string' ? rec['providerId'] : '';
    const modelIds = pushIds(rec['models'] ?? rec['modelIds']);
    if (!modelIds.length) continue;
    for (const id of modelIds) ids.add(id);
    groups.push({ providerId, label: typeof rec['name'] === 'string' ? rec['name'] : providerId || 'models', modelIds });
  }
  const models = body['models'];
  if (typeof models === 'object' && models !== null && !Array.isArray(models)) {
    const info = models as Record<string, unknown>;
    const curated = pushIds(info['entries'] ?? [info['primary'], info['pro'], info['flash']]);
    for (const id of curated) ids.add(id);
    if (groups.length === 0 && curated.length > 0) groups.push({ providerId: '', label: 'models', modelIds: curated });
  }
  const modelIds = [...ids];
  return { ok: modelIds.length > 0, modelIds, modelGroups: groups };
}

function windowZoom(window: BrowserWindow) {
  const level = window.webContents.getZoomLevel();
  return { level, percent: Math.round(100 * 1.2 ** level) };
}

async function openViaSystem(target: string) {
  const failure = await shell.openPath(target);
  return failure ? { ok: false, message: failure } : { ok: true, path: target, editorId: SYSTEM_EDITOR_ROW.id };
}

function editorLineArgs(editorId: string, target: string, line?: number, column?: number): string[] {
  const safeLine = typeof line === 'number' && Number.isFinite(line) && line > 0 ? Math.floor(line) : undefined;
  const safeColumn = typeof column === 'number' && Number.isFinite(column) && column > 0 ? Math.floor(column) : undefined;
  if (!safeLine) return [target];
  return editorId === 'notepadpp' ? ['-n', String(safeLine), target] : ['-g', `${target}:${safeLine}${safeColumn ? `:${safeColumn}` : ''}`];
}

async function openEditorInApp(payload: { target: string; line?: number; column?: number; workspaceRoot?: string; editorId?: string }) {
  const target = payload.workspaceRoot && !isAbsolute(payload.target) ? resolve(payload.workspaceRoot, payload.target) : payload.target;
  const requested = payload.editorId?.trim();
  const chosen = requested && requested !== SYSTEM_EDITOR_ROW.id ? candidateEditorPaths().find((e) => e.id === requested) : undefined;
  if (!chosen) return openViaSystem(target);
  if (!existsSync(chosen.path)) {
    try { shellLog?.(`editor:open-path: requested editor ${chosen.id} is not installed; falling back to system default`); } catch { /* ignore */ }
    return openViaSystem(target);
  }
  try {
    await new Promise<void>((done, reject) => execFile(chosen.path, editorLineArgs(chosen.id, target, payload.line, payload.column), { timeout: DEFAULT_STOP_TIMEOUT_MS, windowsHide: true }, (err) => (err ? reject(err) : done())));
    return { ok: true, path: target, editorId: chosen.id };
  } catch (error) {
    try { shellLog?.(`editor:open-path: launching ${chosen.id} failed (${errorMessage(error)}); falling back to system default`); } catch { /* ignore */ }
    return openViaSystem(target);
  }
}

function applyDesktopWindowCommand(win: BrowserWindow, command: string): void {
  if (command === 'minimize') win.minimize();
  else if (command === 'toggle-maximize' || command === 'toggleMaximize') win.isMaximized() ? win.unmaximize() : win.maximize();
  else if (command === 'close') win.close();
  else if (command === 'reload') win.webContents.reload();
  else if (command === 'toggle-devtools' || command === 'toggleDevTools') win.webContents.toggleDevTools();
  else if (command === 'zoomIn' || command === 'zoomOut' || command === 'resetZoom') {
    win.webContents.setZoomLevel(command === 'resetZoom' ? 0 : win.webContents.getZoomLevel() + (command === 'zoomIn' ? 0.5 : -0.5));
    win.webContents.send('zoom:changed', windowZoom(win));
  } else if (command === 'undo' || command === 'redo' || command === 'cut' || command === 'copy' || command === 'paste' || command === 'selectAll') {
    win.webContents[command]();
  }
}

function registerEditorDesktopHandlers(ctx: ShellContext, put: PutFn, isAllowedExternalUrl: (url: string) => boolean): void {
  put('editor:list', () => ({
    editors: [...candidateEditorPaths().map((e) => ({ id: e.id, label: e.label, kind: 'editor' as const, supportsLine: true, available: existsSync(e.path) })), SYSTEM_EDITOR_ROW],
    defaultEditorId: SYSTEM_EDITOR_ROW.id
  }));
  put('editor:open-path', (payload) => {
    const p = (payload ?? {}) as { path?: unknown; line?: unknown; column?: unknown; workspaceRoot?: unknown; editorId?: unknown };
    return openEditorInApp({
      target: requireString(p.path, 'path'),
      line: typeof p.line === 'number' ? p.line : undefined,
      column: typeof p.column === 'number' ? p.column : undefined,
      workspaceRoot: typeof p.workspaceRoot === 'string' && p.workspaceRoot ? p.workspaceRoot : undefined,
      editorId: typeof p.editorId === 'string' ? p.editorId : undefined
    });
  });
  put('shell:open-external', async (payload) => {
    const url = requireString(payload, 'url');
    if (!isAllowedExternalUrl(url)) {
      ctx.logs.append({ category: 'shell', message: 'open-external rejected: EXTERNAL_URL_NOT_ALLOWED' });
      return { ok: false, message: 'EXTERNAL_URL_NOT_ALLOWED' };
    }
    await shell.openExternal(url);
    return { ok: true };
  });
  put('shell:open-path', async (payload) => {
    const failure = await shell.openPath(requireString(payload, 'path'));
    return failure ? { ok: false, message: failure } : { ok: true };
  });
  put('zoom:get', () => {
    const win = ctx.getMainWindow();
    if (!win || win.isDestroyed()) throw new Error('zoom_window_unavailable');
    return windowZoom(win);
  });
  put('quick-entry:ack', (payload) => {
    const id = (payload as { id?: unknown } | null)?.id;
    return typeof id === 'string' && ctx.quickEntry?.acknowledge(id) === true;
  });
  put('desktop:command', (payload, event) => {
    const command = typeof payload === 'string' ? payload : requireString(payload, 'command');
    if (!DESKTOP_COMMANDS.has(command)) throw new Error(`unsupported desktop command: ${command}`);
    if (command === 'quit') { app.quit(); return { ok: true }; }
    const senderWindow = event ? BrowserWindow.fromWebContents(event.sender) : null;
    const win = senderWindow && !senderWindow.isDestroyed() ? senderWindow : ctx.getMainWindow();
    if (!win) return { ok: false, reason: 'no window' };
    applyDesktopWindowCommand(win, command);
    return { ok: true };
  });
}

function registerUpstreamModelsHandlers(ctx: ShellContext, put: PutFn): void {
  put('upstream:models', async () => {
    const fromSettings = await fetchUpstreamModelIds(ctx.settings.get() as Record<string, unknown>, (url) => assertRuntimeOutbound(ctx.runtime, url));
    if (fromSettings.ok) {
      ctx.logs.append({ category: 'models', message: `settings model directory -> ok=true ids=${fromSettings.modelIds.length} groups=${fromSettings.modelGroups.length}` });
      return fromSettings;
    }
    const res = await ctx.runtime.request('/v1/runtime/models', 'GET');
    if (!res.ok) { ctx.logs.append({ category: 'models', message: `runtime models -> HTTP ${res.status}` }); return { ok: false, modelIds: [], modelGroups: [] }; }
    let raw: unknown;
    try { raw = JSON.parse(res.body); } catch { ctx.logs.append({ category: 'models', message: 'runtime models -> unparsable body' }); return { ok: false, modelIds: [], modelGroups: [] }; }
    const shaped = shapeModelCatalog(raw);
    ctx.logs.append({ category: 'models', message: `runtime models -> ok=${shaped.ok} ids=${shaped.modelIds.length} groups=${shaped.modelGroups.length} rawKeys=${Object.keys(raw as object).join(',')}` });
    return shaped;
  });
  put('upstream:models-for-endpoint', async (payload) => {
    const p = (payload ?? {}) as { baseUrl?: unknown; apiKey?: unknown; headers?: unknown; providerId?: unknown; endpointFormat?: unknown; probeOnly?: unknown; timeoutMs?: unknown };
    const baseUrl = requireString(p.baseUrl, 'baseUrl').replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(baseUrl)) throw new Error('baseUrl must be http(s)');
    if (p.probeOnly === true) {
      return probeEndpointReachability(baseUrl, {
        endpointFormat: typeof p.endpointFormat === 'string' ? p.endpointFormat : undefined,
        timeoutMs: typeof p.timeoutMs === 'number' ? p.timeoutMs : undefined
      }, (url) => assertRuntimeOutbound(ctx.runtime, url));
    }
    let apiKey = typeof p.apiKey === 'string' ? p.apiKey : '';
    if (apiKey === SECRET_MASK) {
      const bound = getModelProviderSettings(ctx.settings.get() as Record<string, unknown>).providers.find((row) => row.id === p.providerId);
      if (!bound || bound.baseUrl.replace(/\/+$/, '') !== baseUrl || (p.endpointFormat && bound.endpointFormat !== p.endpointFormat)) {
        throw new Error('被遮罩的凭据只能用于其已保存的服务地址与协议。');
      }
      apiKey = bound.apiKey;
    }
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((p.headers ?? {}) as Record<string, unknown>)) {
      if (value === SECRET_MASK) throw new Error('请求头不能使用凭据占位符。');
      if (typeof value === 'string') headers[key] = value;
    }
    return fetchModelsForEndpoint(baseUrl, apiKey, {
      headers,
      providerId: typeof p.providerId === 'string' ? p.providerId : undefined,
      endpointFormat: typeof p.endpointFormat === 'string' ? p.endpointFormat : undefined
    }, (url) => assertRuntimeOutbound(ctx.runtime, url));
  });
}

export function registerModelsAndEditorsHandlers(ctx: ShellContext, put: PutFn, isAllowedExternalUrl: (url: string) => boolean): void {
  registerEditorDesktopHandlers(ctx, put, isAllowedExternalUrl);
  registerUpstreamModelsHandlers(ctx, put);
}
