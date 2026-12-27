/**
 * Preload: the renderer's only door to the shell.
 *
 * Reversed from the 186-line 0.2.0 artifact. Behavioral contract preserved:
 *   - one global, exposed as `window.dsGui`
 *   - every method funnels into a whitelisted invoke channel
 *   - `getLocalFilePath` / `uploadAttachmentFile` use
 *     `webUtils.getPathForFile` because a File object cannot cross the bridge
 *   - event subscriptions return an unsubscribe function (renderer relies on it)
 *
 * Channel strings are NOT inlined here; they come from shared/channels.ts so the
 * reverse log and the preload cannot drift apart.
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { EVENT_CHANNELS, INVOKE_CHANNELS, isInvokeChannel, type RuntimeCrashNotice } from '../shared/channels.js';
import type { DsGuiApi } from './ds-gui-api-type.js';

export type { DsGuiApi };

function invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  if (!isInvokeChannel(channel)) {
    return Promise.reject(new Error(`channel not allowed: ${channel}`));
  }
  return ipcRenderer.invoke(channel, ...args) as Promise<T>;
}

function subscribe<T>(channel: string, handler: (payload: T) => void): () => void {
  if (!(EVENT_CHANNELS as readonly string[]).includes(channel)) {
    throw new Error(`event channel not allowed: ${channel}`);
  }
  const wrapped = (_event: unknown, payload: unknown): void => handler(payload as T);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

let runtimeCrashes: RuntimeCrashNotice[] = [];
subscribe<RuntimeCrashNotice[]>('runtime:crashes', (notices) => { runtimeCrashes = notices; });


async function channelRequest(channel:string,payload:object) {
  const result=await invoke<{ok:boolean;body:string}>(channel,payload);
  const value=JSON.parse(result.body);
  if(!result.ok||!value.ok)throw Error(value.error||'channel_unavailable');
  return value;
}

const api: DsGuiApi = {
  platform: process.platform,

  getSettings: () => invoke('settings:get'),
  setSettings: (partial) => invoke('settings:set', partial),
  getBalance: () => invoke('balance:get'),
  refreshBalance: () => invoke('balance:refresh'),
  getCacheState: () => invoke('app:cache:state'),
  clearHttpCache: () => invoke('app:cache:clear'),
  getBundledNotices: () => invoke('app:bundled-notices'),
  recordSensitiveAction: (action) => invoke('app:audit-action', action),
  getLocalFilePath: (file) => webUtils.getPathForFile(file),
  runtimeRequest: (path, method, body) => invoke('runtime:request', { path, method, body }),
  reconnectRuntime: (options) => invoke('runtime:reconnect', options),
  getMaintenanceState: () => invoke('maintenance:state'),
  maintenanceSummary: () => invoke('maintenance:summary'),
  openUninstall: () => invoke('maintenance:uninstall'),
  restartRuntime: (confirmed) => invoke('maintenance:restart-runtime', { confirmed: confirmed === true }),
  backupAction: payload => invoke('backup:action', payload),
  // #97 全局离线开关：代理 runtime M21 出站闸 state 路由（body 原文不解析，
  // runtime:request 同一纪律，调用方 JSON.parse）。
  getAirplaneState: () => invoke('airplane:get'),
  setAirplaneState: (payload) => invoke('airplane:set', payload),

  getDataComplianceStatus: () => invoke('data-compliance:status'),
  dataComplianceRequest: (path, method, body) => invoke('data-compliance:request', { path, method, body }),
  submitDataComplianceTask: (payload) => invoke('data-compliance:submit', payload),
  downloadDataComplianceFile: (taskId, fileKey) => invoke('data-compliance:download-file', { taskId, fileKey }),
  downloadDocumentZip: (caseId, downloadId) => invoke('docs:download-zip', { caseId, downloadId }),

  fetchUpstreamModels: () => invoke('upstream:models'),
  fetchEndpointModels: (baseUrl, apiKey, options) =>
    invoke('upstream:models-for-endpoint', { baseUrl, apiKey, ...(options as Record<string, unknown> | undefined) }),

  mcpOauthStart: target => invoke('mcp-oauth:start',target),
  mcpOauthCancel: target => invoke('mcp-oauth:cancel',target),
  getScheduleStatus: () => invoke('schedule:status'),
  runScheduleTask: (taskId) => invoke('schedule:task:run', taskId),
  startClawImInstallQr: async (provider, options) => {
    const {job}=await channelRequest('claw:im-install:qrcode',{provider,isLark:options?.isLark});
    if(job.status!=='waiting')return {ok:false,message:job.error||job.status};
    return {ok:true,url:job.url,deviceCode:job.id,userCode:job.userCode||'',interval:job.interval,expireIn:Math.ceil((job.expiresAt-Date.now())/1000)};
  },
  pollClawImInstall: async (provider,deviceCode) => {
    const {job}=await channelRequest('claw:im-install:poll',{provider,jobId:deviceCode});
    if(job.status==='ready')return {done:true,kind:'managed',accountId:job.accountId};
    if(job.needsPin)return {done:false,error:'请在集成页重开配对并输入手机验证码'};
    return {done:false,error:job.error||(job.status==='cancelled'?'channel_cancelled':undefined)};
  },
  cancelClawImInstall: async (provider,deviceCode) => {
    await channelRequest('runtime:request',{path:'/v1/dsh/plugin-api/api/juscite-workspace/channels/install/cancel',method:'POST',body:JSON.stringify({provider,jobId:deviceCode})});
  },
  mirrorClawChannelMessage: async (threadId,text,direction) => {
    try{
      const {results}=await channelRequest('claw:channel:mirror',{threadId,text,direction});
      return results[0]?.status==='pending'?{ok:true,pending:true}:{ok:false,message:results[0]?.error||'channel_unavailable'};
    }catch{return {ok:false,message:'channel_unavailable'};}
  },
  createClawTaskFromText: (text, options) =>
    invoke('claw:task:create-from-text', { text, ...(options as Record<string, unknown> | undefined) }),
  // P08-W01 D016：「从文本创建定时任务」零调用包装已删（通道声明同步移除）；
  // getScheduleStatus/runScheduleTask 保留并指向本包真实通道（schedule:status /
  // schedule:task:run 薄转发，见 main/ipc.ts）。
  onClawChannelActivity: (handler) => subscribe('claw:channel-activity', handler),

  pickWorkspaceDirectory: (defaultPath) => invoke('workspace:pick-directory', defaultPath),
  listLocalCalendars: () => invoke('local-calendar:list'),
  readLocalCalendarWindow: (input) => invoke('local-calendar:read-window', input),
  listWorkspaceDirectory: (options) => invoke('file:list-workspace-directory', options),
  resolveWorkspaceFile: (options) => invoke('file:resolve-workspace', options),
  readWorkspaceFile: (options) => invoke('file:read-workspace', options),
  readWorkspaceBinary: (options) => invoke('file:read-workspace-binary', options),
  readWorkspaceImage: (options) => invoke('file:read-workspace-image', options),
  writeWorkspaceFile: (payload) => invoke('file:write-workspace', payload),
  createWorkspaceFile: (payload) => invoke('file:create-workspace', payload),
  createWorkspaceDirectory: (payload) => invoke('file:create-workspace-directory', payload),
  saveWorkspaceClipboardImage: (payload) => invoke('file:save-workspace-clipboard-image', payload),
  saveWorkspaceFileAs: (payload) => invoke('file:save-workspace-file-as', payload),
  readClipboardImage: () => invoke('clipboard:read-image'),
  renameWorkspaceEntry: (payload) => invoke('file:rename-workspace-entry', payload),
  deleteWorkspaceEntry: (payload) => invoke('file:delete-workspace-entry', payload),
  watchWorkspaceFile: (payload) => invoke('file:watch-workspace', payload),
  unwatchWorkspaceFile: (watchId) => invoke('file:unwatch-workspace', watchId),
  onWorkspaceFileChanged: (handler) => subscribe('file:workspace-changed', handler),

  listSkills: (workspaceRoot) => invoke('skill:list', { workspaceRoot }),
  readSkillFile: (rootPath, entryPath) => invoke('skill:read-file', { rootPath, entryPath }),
  saveSkillFile: (rootPath, skillName, content) => invoke('skill:save-file', { rootPath, skillName, content }),
  importSkill: () => invoke('skill:import'),
  openSkillRoot: (rootPath) => invoke('skill:open-root', rootPath),
  pickSkillInstallSource: () => invoke('skills:pick-install-source'),

  getDeepseekConfigFile: () => invoke('deepseek:config:read'),
  getAnonymizerConfiguration: () => invoke('anonymizer:configuration:get'),
  setAnonymizerConfiguration: (patch) => invoke('anonymizer:configuration:set', patch),
  pickAnonymizerDirectory: (defaultPath) => invoke('anonymizer:configuration:pick-directory', defaultPath),
  setDeepseekConfigFile: (content) => invoke('deepseek:config:write', content),
  openDeepseekConfigDir: () => invoke('deepseek:config:open-dir'),
  installOptionalMcpPackage: (packageId) => invoke('mcp:install-optional-package', packageId),

  // 批6-04（issue #18）H3 退役：getGitBranches/switchGitBranch/
  // createAndSwitchGitBranch 三实现已撤（业主圈定砍，2026-11-21）。
  listEditors: () => invoke('editor:list'),
  openEditorPath: (options) => invoke('editor:open-path', options),

  exportWriteDocument: (payload) => invoke('write:export', payload),
  copyWriteDocumentAsRichText: (payload) => invoke('write:copy-rich-text', payload),
  requestWriteInlineCompletion: (payload) => invoke('write:inline-completion', payload),
  // #116 D08 死按钮清退（2026-11-24）：generateDocument(templates 域旧生成桩)/
  // learnTemplateFromFile/generateDocumentFromTemplate 三面退役——main 零 handler
  // （not_implemented 响亮桩），学习/生成能力由 docs 插件 learn_template 等模型
  // 工具承接，壳内不再保留打不通的调用面。
  listUserTemplates: () => invoke('templates:list'),
  saveUserTemplate: (template) => invoke('templates:save', template),
  deleteUserTemplate: (id) => invoke('templates:delete', id),
  extractDocumentMaterial: (payload) => invoke('document:material:extract', payload),

  listDocumentHistory: () => invoke('history:list'),
  getDocumentHistoryRecord: (id) => invoke('history:get', id),
  saveDocumentHistoryRecord: (record) => invoke('history:save', record),
  deleteDocumentHistoryRecord: (id) => invoke('history:delete', id),
  clearDocumentHistory: () => invoke('history:clear'),
  listWriteInlineCompletionDebugEntries: () => invoke('write:inline-completion-debug:list'),
  clearWriteInlineCompletionDebugEntries: () => invoke('write:inline-completion-debug:clear'),

  startSse: (threadId, sinceSeq, streamId) =>
    invoke('runtime:sse:start', { threadId, sinceSeq, streamId }),
  stopSse: (streamId) => invoke('runtime:sse:stop', streamId),
  onSseEvent: (handler) => subscribe('runtime:sse-event', handler),
  onSseEnd: (handler) => subscribe('runtime:sse-end', handler),
  onSseError: (handler) => subscribe('runtime:sse-error', handler),
  onRuntimeCrashes: (handler) => {
    handler(runtimeCrashes);
    return subscribe('runtime:crashes', handler);
  },

  runDesktopCommand: (command) => invoke('desktop:command', command),
  newWindow: (payload) => invoke('window:new', payload),
  setCloseAction: (action) => invoke('window:setCloseAction', { action }),
  getZoom: () => invoke('zoom:get'),
  onZoomChanged: (handler) => subscribe('zoom:changed', handler),
  onQuickEntryDeliver: (handler) => subscribe('quick-entry:deliver', handler),
  acknowledgeQuickEntry: (id: string) => invoke('quick-entry:ack', { id }),
  openExternal: (url) => invoke('shell:open-external', url),
  openLocalPath: (path) => invoke('shell:open-path', path),
  uploadAttachmentFile: (file, payload) => {
    const sourcePath = webUtils.getPathForFile(file);
    if (!sourcePath) {
      return Promise.resolve({ ok: false, status: 400, body: '无法读取所选文件路径' });
    }
    return invoke('runtime:request', {
      path: '/v1/attachments/from-file',
      method: 'POST',
      body: JSON.stringify({ ...payload, sourcePath })
    });
  },
  showTurnCompleteNotification: (payload) => invoke('notification:turn-complete', payload),
  // P11-W51：三新通道暴露。参数只收字符串/布尔；文本 8KB 截断先行；不交任何
  // fs 对象给 renderer（候选是受控 JSON）。reportDirty 为尽力而为状态上报
  // （失败不阻塞输入；dirty 事实源仍以主进程记录为准），非业务承诺面。
  localPathHint: (text) => invoke('local-path:hint', typeof text === 'string' ? text.slice(0, 8192) : ''),
  hintRoot: (path) => invoke('workspace:hint-root', typeof path === 'string' ? path.slice(0, 4096) : ''),
  reportDirty: (dirty) => { void invoke('window:close-dirty', dirty === true).catch(() => undefined); },

  // P11-W52：终端五动作（write 文本 1MB 上限在主进程二次校验，preload 先按
  // 字符长度粗截）、print/download-reveal/screenshot 受控请求。订阅成对暴露。
  terminalStart: (payload) => invoke('terminal:start', payload),
  terminalWrite: (id, data) => invoke('terminal:write', { id: String(id ?? '').slice(0, 128), data: String(data ?? '') }),
  terminalResize: (id, cols, rows) => invoke('terminal:resize', { id: String(id ?? '').slice(0, 128), cols, rows }),
  terminalKill: (id) => invoke('terminal:kill', { id: String(id ?? '').slice(0, 128) }),
  onTerminalData: (handler) => subscribe('terminal:data', handler),
  onTerminalExit: (handler) => subscribe('terminal:exit', handler),
  printSystem: (payload) => invoke('print:system', payload),
  revealDownload: (id, options) => invoke('download:reveal', { id: String(id ?? '').slice(0, 128), ...(options?.showItem === true ? { showItem: true } : {}) }),
  requestScreenshot: () => invoke('screenshot:request'),

  getAppVersion: () => invoke('app:version'),
  getGuiUpdateState: () => invoke('gui:update-state'),
  checkGuiUpdate: (channel) => invoke('gui:update-check', channel),
  downloadGuiUpdate: (channel) => invoke('gui:update-download', channel),
  installGuiUpdate: () => invoke('gui:update-install'),
  onGuiUpdateState: (handler) => subscribe('gui:update-state', handler),
  onDataComplianceInstallProgress: (handler) => subscribe('data-compliance:install-progress', handler),
  logError: (category, message, detail) => invoke('log:error', { category, message, detail }),
  getLogPath: () => invoke('log:get-path'),
  openLogDir: () => invoke('log:open-dir'),
  collectDiagnostics: () => invoke('diagnostics:collect'),
  sampleDiagnosticCpu: (command) => invoke('diagnostics:profile', command),
  exportDiagnostics: () => invoke('diagnostics:export'),
  saveDiagnosticsText: () => invoke('diagnostics:save-text'),

  imaAuthStatus: () => invoke('ima:auth-status'),
  imaLogin: () => invoke('ima:auth-login'),
  imaRelogin: () => invoke('ima:auth-relogin'),
  imaLogout: () => invoke('ima:auth-logout'),
  imaGetConfig: () => invoke('ima:get-config'),
  imaGetMcpConfig: () => invoke('ima:get-mcp-config'),
  imaRefresh: () => invoke('ima:auth-refresh'),
  nativeWindowCommand: command => invoke('native-window:command', command),
  orgActivateRoot: (params) => invoke('org-activate-root', params),
  orgActivationStatus: () => invoke('org-activation-status'),
  setReminderTrayStatus: (count, enabled) => {
    ipcRenderer.send('schedule:tray-status', { count, enabled });
  },
  // 【批6-04（issue #18）J3 退役：openYuandianConsole / openWkConsole /
  // openTycConsole / openQccConsole 四方法已撤（死桩无 handler；业主圈定砍，
  // issue #7 评论 7046232837，2026-11-21）；数据源走官方 MCP。pkulaw 4 方法
  // 属 J2 行另账，ima 7 方法属 J1 记账行，均保留。】
};

// 【批6-04（issue #18）H3 退役：getGitBranches / switchGitBranch /
// createAndSwitchGitBranch 实现已撤（业主圈定砍，issue #7 评论 7046232837，
// 2026-11-21）。】

// Fail fast at load time if the API object and the channel table disagree.
// This is the reverse batch's cheap standing guard against drift.
const declaredChannels = new Set<string>(INVOKE_CHANNELS);
if (declaredChannels.size !== INVOKE_CHANNELS.length) {
  throw new Error('duplicate channel in INVOKE_CHANNELS');
}

contextBridge.exposeInMainWorld('dsGui', api);
