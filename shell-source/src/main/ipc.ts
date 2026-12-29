/**
 * IPC registry: binds every declared renderer channel to its domain handler or a loud stub.
 * Domain handlers live under `./ipc/*`; this entry orchestrates registration, sender verification,
 * external URL gating, and core shell channels.
 */
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INVOKE_CHANNELS, isFallbackOnlyChannel, type InvokeChannel } from '../shared/channels.js';
import { registerDesktopOutputIpc } from './ipc/desktop-output.js';
import { registerDiagnosticsAndMaintenanceHandlers, saveDiagnosticText, verifyFallbackSender } from './ipc/diagnostics-maintenance.js';
import { registerModelsAndEditorsHandlers, registerShellLog, shapeModelCatalog } from './ipc/models-editors.js';
import { registerRuntimePlumbingHandlers } from './ipc/runtime-plumbing.js';
import { buildSettingsSnapshot, changesConnectionSecrets, readBalanceSnapshot, registerSettingsAndConfigHandlers } from './ipc/settings-balance.js';
import { handleInlineCompletion, registerSkillsAndAuthoringHandlers } from './ipc/skills-authoring.js';
import { NotImplementedError, requireString, type Handler, type IpcRegistrarDeps, type ProxyFn, type PutFn, type ShellContext } from './ipc/types.js';
import { admitWorkspaceRoot as runAdmitWorkspaceRoot, handleLocalPathHint, registerWorkspaceFileHandlers, seedAdmittedRootsFromSettings } from './ipc/workspace-files.js';
import { cancelMcpOauthLoopback, startMcpOauthLoopback, type McpLoopback } from './mcp-oauth-loopback.js';
import { SECRET_MASK } from './settings.js';
import { syncTrayState } from './tray-status.js';

export { NotImplementedError, type ShellContext, type TerminalIpcController } from './ipc/types.js';
export { saveDiagnosticText, verifyFallbackSender } from './ipc/diagnostics-maintenance.js';
export { registerShellLog, shapeModelCatalog } from './ipc/models-editors.js';

export const NOT_IMPLEMENTED_CODE = 'not_implemented';
const OFFICIAL_DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
const OFFICIAL_DEEPSEEK_BALANCE_PATH = '/user/balance';
const SYSTEM_OPENER = { id: 'system' } as const;
const DEV_RENDERER_URLS: readonly string[] = [];
export const EXTERNAL_URL_POLICY = { serviceDomains: [] as string[] };

const PUBLIC_IPC_CHANNELS: readonly string[] = [
  'settings:get', 'settings:set', 'balance:get', 'balance:refresh', 'runtime:request', 'runtime:reconnect',
  'maintenance:state', 'maintenance:summary', 'maintenance:uninstall', 'maintenance:restart-runtime',
  'diagnostics:save-text', 'backup:action', 'desktop:command', 'zoom:get', 'quick-entry:ack',
  'window:new', 'window:setCloseAction', 'app:version', 'app:bundled-notices', 'log:error'
];

function registerWriteIpc(ctx: ShellContext, put: PutFn): void {
  put('write:inline-completion', (payload) => handleInlineCompletion(ctx, payload));
}

function registerScheduleAndWindowIpc(ctx: ShellContext, put: PutFn, proxy: ProxyFn): void {
  put('notification:turn-complete', (payload) => {
    const p = (payload ?? {}) as { eventId?: unknown };
    const eventId = typeof p.eventId === 'string' && p.eventId !== '' ? p.eventId : '';
    const viewReminder = eventId === '' ? undefined : async (): Promise<void> => {
      const res = (await proxy('POST', '/v1/dsh/plugin-api/api/juscite-schedule-links/reminders/viewed')({ eventId })) as { ok?: boolean } | undefined;
      if (!res?.ok) ctx.logs.append({ category: 'notifications', message: `reminders/viewed -> HTTP 请求未成功；点击回执未落账，投递保持未查看（eventId=${eventId}）` });
    };
    return { shown: showTurnComplete(payload, viewReminder) };
  });
  put('schedule:status', (payload) => {
    const taskId = typeof payload === 'string' ? payload
      : typeof (payload as { id?: unknown } | null)?.id === 'string' ? (payload as { id: string }).id
        : typeof (payload as { taskId?: unknown } | null)?.taskId === 'string' ? (payload as { taskId: string }).taskId : '';
    return proxy('GET', `/v1/dsh/plugin-api/api/juscite-schedule-links/scheduled-jobs/get?id=${encodeURIComponent(taskId)}`)(undefined);
  });
  put('schedule:task:run', (payload) => {
    const input = (typeof payload === 'object' && payload !== null ? payload : {}) as { taskId?: unknown; id?: unknown; expectedRevision?: unknown };
    const taskId = typeof input.taskId === 'string' ? input.taskId : typeof input.id === 'string' ? input.id : '';
    return proxy('POST', '/v1/dsh/plugin-api/api/juscite-schedule-links/scheduled-jobs/run')({
      id: taskId, expectedRevision: input.expectedRevision, clientRunId: `shell-${Date.now()}`
    });
  });
  put('claw:task:create-from-text', (payload) => proxy('POST', '/v1/dsh/plugin-api/api/juscite-schedule-links/jobs/prepare-from-text')(payload));
  put('window:new', (payload, event) => {
    const source = event ? BrowserWindow.fromWebContents(event.sender) : null;
    if (!source || source.isDestroyed()) throw new Error('window:new requires a live sender window');
    if (!ctx.createWindow) throw new Error('window:new unavailable: shell window factory not wired');
    const input = (payload ?? {}) as { caseId?: unknown; threadId?: unknown };
    const created = ctx.createWindow({
      from: source,
      ...(typeof input.caseId === 'string' && input.caseId ? { caseId: input.caseId } : {}),
      ...(typeof input.threadId === 'string' && input.threadId ? { threadId: input.threadId } : {})
    });
    return { ok: true, windowId: created.id };
  });
  put('window:setCloseAction', (payload, event) => {
    const source = event ? BrowserWindow.fromWebContents(event.sender) : null;
    if (!source || source.isDestroyed()) throw new Error('window:setCloseAction requires a live sender window');
    const input = (payload ?? {}) as { windowId?: unknown; action?: unknown };
    if (input.windowId !== undefined && input.windowId !== source.id) throw new Error('window:setCloseAction windowId mismatch');
    if (input.action !== 'ask' && input.action !== 'quit' && input.action !== 'minimize_to_tray') throw new Error(`window:setCloseAction invalid action: ${String(input.action)}`);
    if (!ctx.setWindowCloseAction) throw new Error('window:setCloseAction unavailable: shell window policy not wired');
    ctx.setWindowCloseAction(source, input.action);
    return { ok: true, windowId: source.id, action: input.action };
  });
  put('window:close-dirty', (payload, event) => {
    const host = event ? BrowserWindow.fromWebContents(event.sender) : null;
    if (!host) return { ok: false, message: 'ipc_sender_window_unavailable' };
    ctx.setWindowDirty?.(host, payload === true);
    return { ok: true, dirty: payload === true };
  });
}

function registerWorkspaceAndSettingsEntryIpc(deps: IpcRegistrarDeps): void {
  const { ctx, put, recordNative } = deps;
  const admitWorkspaceRoot = (rawPath: unknown, win: BrowserWindow | null, opts: { via: 'picker' | 'settings' | 'hint'; threadId?: string }) =>
    runAdmitWorkspaceRoot(ctx, rawPath, win, opts);

  put('settings:set', async (payload) => {
    const partial = structuredClone((payload ?? {}) as Record<string, unknown>);
    delete partial.accessProtectionConfigured;
    delete partial.nativeAudit;
    const permission = await ctx.runtime.checkAccess(changesConnectionSecrets(ctx.settings.get(), partial));
    if (!permission.ok) throw new Error(permission.error || 'access_login_required');
    const runtime = (partial.agents as { juscite?: Record<string, unknown> } | undefined)?.juscite;
    if (runtime?.runtimeToken === SECRET_MASK) delete runtime.runtimeToken;
    if (typeof partial.workspaceRoot === 'string' && partial.workspaceRoot.trim()) {
      const current = (ctx.settings.get() as { workspaceRoot?: unknown }).workspaceRoot;
      if (typeof current !== 'string' || resolve(partial.workspaceRoot) !== resolve(current)) {
        const admission = await admitWorkspaceRoot(partial.workspaceRoot, ctx.getMainWindow(), { via: 'settings' });
        if (admission.admitted) partial.workspaceRoot = admission.path;
        else delete partial.workspaceRoot;
      }
    }
    ctx.settings.patch(partial);
    const quickEntry = Object.hasOwn(partial, 'keyboardShortcuts') ? ctx.quickEntry?.refresh() : undefined;
    return { ...await buildSettingsSnapshot(ctx), ...(quickEntry ? { quickEntry } : {}), nativeAudit: await recordNative('shell.settings.changed', 'settings') };
  });
  put('balance:get', () => readBalanceSnapshot(ctx, false, OFFICIAL_DEEPSEEK_BASE_URL, OFFICIAL_DEEPSEEK_BALANCE_PATH));
  put('balance:refresh', () => readBalanceSnapshot(ctx, true, OFFICIAL_DEEPSEEK_BASE_URL, OFFICIAL_DEEPSEEK_BALANCE_PATH));
  put('workspace:pick-directory', async (payload) => {
    const win = ctx.getMainWindow();
    const opts = (typeof payload === 'object' && payload !== null ? payload : {}) as { defaultPath?: unknown; threadId?: unknown };
    const defaultPath = typeof payload === 'string' ? payload : (typeof opts.defaultPath === 'string' ? opts.defaultPath : '');
    const threadId = typeof opts.threadId === 'string' && opts.threadId ? opts.threadId : undefined;
    const result = await dialog.showOpenDialog(win!, { title: '选择工作区目录', ...(defaultPath ? { defaultPath } : {}), properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true, path: null };
    const admission = await admitWorkspaceRoot(result.filePaths[0]!, win, { via: 'picker', ...(threadId ? { threadId } : {}) });
    if (!admission.admitted) return { canceled: false, path: null, reason: admission.reason ?? 'workspace_root_rejected' };
    ctx.settings.patch({ workspaceRoot: admission.path! });
    return { canceled: false, path: admission.path };
  });
  put('workspace:hint-root', async (payload) => {
    const opts = (typeof payload === 'object' && payload !== null ? payload : {}) as { path?: unknown; threadId?: unknown };
    const rawPath = typeof payload === 'string' ? payload : opts.path;
    const admission = await admitWorkspaceRoot(rawPath, ctx.getMainWindow(), {
      via: 'hint', ...(typeof opts.threadId === 'string' && opts.threadId ? { threadId: opts.threadId } : {})
    });
    if (!admission.admitted) return { admitted: false, reason: admission.reason ?? 'workspace_root_rejected' };
    ctx.settings.patch({ workspaceRoot: admission.path! });
    return { admitted: true, path: admission.path };
  });
  put('local-path:hint', (payload) => handleLocalPathHint(ctx, payload));
}

function registerMcpOauthIpc(put: PutFn, proxy: ProxyFn): void {
  const oauthWaits=new Map<string,Promise<McpLoopback>>();
  const oauthPost=async(kind:'connector'|'server',action:string,body:unknown)=>{
    const route=kind==='server'?'/v1/runtime/mcp/oauth/'+action:'/v1/dsh/plugin-api/api/juscite-workspace/connectors/'+action;
    const response=await proxy('POST',route)(body) as {ok:boolean;body:string};
    if (!response.ok) throw Error('oauth_request_failed');
    const parsed=JSON.parse(response.body);
    return parsed && typeof parsed==='object' && 'data' in parsed ? parsed.data : parsed;
  };
  const parseOauthTarget=(payload:unknown):{kind:'connector'|'server';id:string;key:string}=>{
    if (payload && typeof payload==='object' && !Array.isArray(payload) && 'serverId' in payload) {
      const serverId=requireString((payload as Record<string,unknown>).serverId,'serverId').trim();
      if (!serverId) throw Error('oauth_invalid');
      return {kind:'server',id:serverId,key:'server:'+serverId};
    }
    const connectorId=requireString(payload,'connectorId');
    return {kind:'connector',id:connectorId,key:connectorId};
  };
  const idBody=(target:{kind:'connector'|'server';id:string},extra:Record<string,unknown>={})=>
    target.kind==='server'?{serverId:target.id,...extra}:{connectorId:target.id,...extra};
  put('mcp-oauth:start',async payload=>{
    const target=parseOauthTarget(payload);
    if (oauthWaits.has(target.key)) throw Error('oauth_busy');
    const wait=startMcpOauthLoopback();
    oauthWaits.set(target.key,wait);
    let started=false;
    try {
      const handle=await wait;
      const auth=await oauthPost(target.kind,target.kind==='server'?'start':'authorize',idBody(target,{redirectUri:handle.redirectUri}));
      started=true;
      handle.bind(auth.state);
      const url=new URL(auth.authorizationUrl);
      const isLoopback=url.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname);
      if ((url.protocol!=='https:' && !(target.kind==='server' && isLoopback)) || url.searchParams.get('state')!==auth.state) throw Error('oauth_invalid');
      await shell.openExternal(url.href);
      const {state,code}=await handle.result;
      await oauthPost(target.kind,'callback',idBody(target,{state,code}));
      return {ok:true};
    } catch(error) {
      if (started) await oauthPost(target.kind,'cancel',idBody(target));
      throw Error(error instanceof Error && ['oauth_timeout','oauth_cancelled'].includes(error.message)?error.message:'oauth_failed');
    } finally {
      oauthWaits.delete(target.key);
      (await wait).cancel();
    }
  });
  put('mcp-oauth:cancel',async payload=>{
    const target=parseOauthTarget(payload);
    const wait=oauthWaits.get(target.key);
    if (wait) cancelMcpOauthLoopback(await wait);
    await oauthPost(target.kind,'cancel',idBody(target));
    return {ok:true};
  });
  // K3 codex account retired (#100)
}

export function buildHandlers(ctx: ShellContext): Map<InvokeChannel, Handler> {
  const handlers = new Map<InvokeChannel, Handler>();
  const put: PutFn = (channel, handler) => { handlers.set(channel, handler); };
  const proxy: ProxyFn = (method, path) => async (payload) =>
    ctx.runtime.request(typeof path === 'function' ? path(payload) : path, method, payload === undefined ? undefined : JSON.stringify(payload));
  const recordNative = async (kind: string, subject: string) => {
    try {
      const result = await ctx.runtime.request('/v1/juscite.audit.ledger/entries', 'POST', JSON.stringify({ kind, subject }));
      return result.ok ? { recorded: true } : { recorded: false, code: 'native_audit_unavailable' };
    } catch { return { recorded: false, code: 'native_audit_unavailable' }; }
  };
  const deps: IpcRegistrarDeps = { ctx, put, proxy, recordNative };
  void SYSTEM_OPENER;
  registerDesktopOutputIpc(ctx, put);
  registerSettingsAndConfigHandlers(deps);
  registerWorkspaceAndSettingsEntryIpc(deps);
  registerWorkspaceFileHandlers(ctx, put);
  registerRuntimePlumbingHandlers(deps);
  registerScheduleAndWindowIpc(ctx, put, proxy);
  registerMcpOauthIpc(put, proxy);
  registerSkillsAndAuthoringHandlers(ctx, put);
  registerWriteIpc(ctx, put);
  registerModelsAndEditorsHandlers(ctx, put, isAllowedExternalUrl);
  registerDiagnosticsAndMaintenanceHandlers(ctx, put);
  return handlers;
}

function rendererEntryPaths(): string[] {
  const appRoot = app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked') : join(__dirname, '..', '..');
  return [
    join(__dirname, '..', 'renderer', 'index.html'),
    join(__dirname, '..', '..', 'renderer-vendored', 'index.html'),
    join(appRoot, 'renderer', 'index.html')
  ];
}

function isRendererEntryUrl(url: string): boolean {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  for (const dev of DEV_RENDERER_URLS) {
    try { if (parsed.origin === new URL(dev).origin) return true; } catch { /* ignore invalid dev entry */ }
  }
  if (parsed.protocol !== 'file:') return false;
  try {
    const targetPath = resolve(fileURLToPath(parsed));
    return rendererEntryPaths().some((entry) => {
      const entryPath = resolve(entry);
      return process.platform === 'win32' ? entryPath.toLowerCase() === targetPath.toLowerCase() : entryPath === targetPath;
    });
  } catch { return false; }
}

/** P10-W06 A0659: verify IPC sender belongs to main or registered shell window main frame. */
export function verifyIpcSender(ctx: ShellContext, event: IpcMainInvokeEvent): string | null {
  const main = ctx.getMainWindow();
  if (!main) return 'main_window_unavailable';
  const senderWindow = BrowserWindow.fromWebContents(event.sender);
  const extraWindow = senderWindow !== null && senderWindow !== main && ctx.isShellWindow?.(senderWindow) === true ? senderWindow : null;
  if (event.sender !== main.webContents && event.sender !== extraWindow?.webContents) return 'sender_not_main_window';
  if (!event.senderFrame) return 'sender_frame_missing';
  if (event.senderFrame !== main.webContents.mainFrame && event.senderFrame !== extraWindow?.webContents.mainFrame) return 'sender_frame_not_main_frame';
  if (!isRendererEntryUrl(event.senderFrame.url)) return 'sender_url_not_renderer_entry';
  return null;
}

/** P13-W54 (G046): external URL allow-list (https + declared product service domains). */
export function isAllowedExternalUrl(url: string, serviceDomains: readonly string[] = EXTERNAL_URL_POLICY.serviceDomains): boolean {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.protocol.toLowerCase() !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return serviceDomains.some((domain) => {
    const normalized = domain.trim().toLowerCase().replace(/\.$/, '');
    return !!normalized && (host === normalized || host.endsWith(`.${normalized}`));
  });
}

export function registerIpc(ctx: ShellContext): { restored: InvokeChannel[]; stubbed: InvokeChannel[] } {
  seedAdmittedRootsFromSettings(ctx);
  const handlers = buildHandlers(ctx);
  const restored: InvokeChannel[] = [];
  const stubbed: InvokeChannel[] = [];
  for (const channel of INVOKE_CHANNELS) {
    const handler = handlers.get(channel);
    if (handler) restored.push(channel);
    else stubbed.push(channel);
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, payload: unknown) => {
      if (isFallbackOnlyChannel(channel)) {
        if (!verifyFallbackSender(ctx, event)) throw new Error('fallback_bridge_forbidden');
        if (!handler) throw new NotImplementedError(channel);
        return handler(payload, event);
      }
      const senderRejection = verifyIpcSender(ctx, event);
      if (senderRejection) throw new Error(`ipc_sender_rejected: ${channel} (${senderRejection})`);
      const host = BrowserWindow.fromWebContents(event.sender);
      const registeredHost = host !== null && (host.id === ctx.mainWindowId || ctx.isShellWindow?.(host) === true);
      if (!host || !registeredHost || event.senderFrame !== event.sender.mainFrame) throw new Error('ipc_sender_rejected: ' + channel);
      if (!handler) throw new NotImplementedError(channel);
      if (!PUBLIC_IPC_CHANNELS.includes(channel)) {
        const permission = await ctx.runtime.checkAccess(false);
        if (!permission.ok) throw new Error(permission.error || 'access_login_required');
      }
      return handler(payload, event);
    });
  }
  ipcMain.removeAllListeners('schedule:tray-status');
  ipcMain.on('schedule:tray-status', (_event, payload: unknown) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      ctx.logs.append({ category: 'tray', message: 'debug: ignored invalid schedule:tray-status payload (not object)' });
      return;
    }
    const { count, enabled } = payload as Record<string, unknown>;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || typeof enabled !== 'boolean') {
      ctx.logs.append({ category: 'tray', message: 'debug: ignored invalid schedule:tray-status fields' });
      return;
    }
    syncTrayState({ count, enabled });
  });
  return { restored, stubbed };
}

function showTurnComplete(payload: unknown, viewReminder?: () => Promise<void>): boolean {
  const p = (payload ?? {}) as { title?: unknown; body?: unknown; eventId?: unknown };
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Notification } = require('electron') as typeof import('electron');
  if (!Notification.isSupported()) return false;
  const notification = new Notification({
    title: typeof p.title === 'string' ? p.title : 'Juscite',
    body: typeof p.body === 'string' ? p.body : '本轮回复已完成'
  });
  if (typeof p.eventId === 'string' && p.eventId !== '' && typeof viewReminder === 'function') {
    notification.once('click', () => {
      viewReminder().catch((error: unknown) => {
        console.error('[notification] 提醒已读回执失败（投递保持未查看）：', error);
      });
    });
  }
  notification.show();
  return true;
}
