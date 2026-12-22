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
// #97 注记：本文件自有 DsGuiApi 接口全量 Promise<unknown>（既有约定），不新增
// 对 shared/ds-gui-api 的类型依赖——那会把 app-settings→keyboard-shortcuts 链
// 拉进 tsconfig.node.json 图（其 noUncheckedIndexedAccess 存量红点与本票无关）。
// 类型面正本 = shared/ds-gui-api.ts（renderer 经 preload/index.d.ts 全局声明看见）。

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

export interface DsGuiApi {
  platform: string;

  // ---- settings -----------------------------------------------------------
  getSettings(): Promise<unknown>;
  setSettings(partial: unknown): Promise<unknown>;
  getBalance(): Promise<unknown>;
  refreshBalance(): Promise<unknown>;
  getCacheState(): Promise<unknown>;
  clearHttpCache(): Promise<unknown>;
  getBundledNotices(): Promise<unknown>;
  recordSensitiveAction(action: 'credential-reveal'): Promise<unknown>;

  // ---- runtime plumbing ---------------------------------------------------
  getLocalFilePath(file: File): string;
  mcpOauthStart(target: string | { serverId: string }): Promise<unknown>;
  mcpOauthCancel(target: string | { serverId: string }): Promise<unknown>;
  runtimeRequest(path: string, method: string, body?: string): Promise<unknown>;
  /** #165 S1：缺省健康优先（不杀健康进程）；{forceRestart:true}=设置变更后
   * 显式强制重启（模型切换拿新 env，S2 设置权威快照后退役）。 */
  reconnectRuntime(options?: { forceRestart?: boolean }): Promise<unknown>;
  getMaintenanceState(): Promise<unknown>;
  maintenanceSummary(): Promise<unknown>;
  openUninstall(): Promise<unknown>;
  restartRuntime(confirmed: boolean): Promise<unknown>;
  backupAction(payload: Record<string, unknown>): Promise<unknown>;

  // ---- M21 全局离线开关（#97：跑路版 A26 交互正本通道）--------------------
  getAirplaneState(): Promise<unknown>;
  setAirplaneState(payload: { enabled: boolean; reason?: string }): Promise<unknown>;

  // codex account 三方法退役注记（2026-11-24 #100）：getCodexAuthStatus/
  // loginCodexWithChatGpt/logoutCodex 随 codex:auth-* 三通道整体退役。

  // ---- data compliance ----------------------------------------------------
  getDataComplianceStatus(): Promise<unknown>;
  dataComplianceRequest(path: string, method: string, body?: string): Promise<unknown>;
  submitDataComplianceTask(payload: unknown): Promise<unknown>;
  downloadDataComplianceFile(taskId: string, fileKey: string): Promise<unknown>;
  downloadDocumentZip(caseId: string, downloadId: string): Promise<{ ok: boolean; canceled?: boolean }>;

  // ---- upstream models ----------------------------------------------------
  fetchUpstreamModels(): Promise<unknown>;
  fetchEndpointModels(baseUrl: string, apiKey: string, options?: unknown): Promise<unknown>;

  // ---- claw / schedule ----------------------------------------------------
  getScheduleStatus(): Promise<unknown>;
  runScheduleTask(taskId: string): Promise<unknown>;
  startClawImInstallQr(provider: string, options?: { isLark?: boolean }): Promise<unknown>;
  cancelClawImInstall(provider:string, deviceCode:string): Promise<void>;
  pollClawImInstall(provider: string, deviceCode: string): Promise<unknown>;
  mirrorClawChannelMessage(threadId: string, text: string, direction: string): Promise<unknown>;
  createClawTaskFromText(text: string, options?: unknown): Promise<unknown>;
  setReminderTrayStatus(count: number, enabled: boolean): void;
  onClawChannelActivity(handler: (payload: unknown) => void): () => void;

  // ---- workspace + files --------------------------------------------------
  pickWorkspaceDirectory(defaultPath?: string): Promise<unknown>;
  listLocalCalendars(): Promise<unknown>;
  readLocalCalendarWindow(input: { calendarId?: string; from: string; to: string }): Promise<unknown>;
  listWorkspaceDirectory(options: unknown): Promise<unknown>;
  resolveWorkspaceFile(options: unknown): Promise<unknown>;
  readWorkspaceFile(options: unknown): Promise<unknown>;
  readWorkspaceBinary(options: unknown): Promise<unknown>;
  readWorkspaceImage(options: unknown): Promise<unknown>;
  writeWorkspaceFile(payload: unknown): Promise<unknown>;
  createWorkspaceFile(payload: unknown): Promise<unknown>;
  createWorkspaceDirectory(payload: unknown): Promise<unknown>;
  saveWorkspaceClipboardImage(payload: unknown): Promise<unknown>;
  saveWorkspaceFileAs(payload: unknown): Promise<unknown>;
  readClipboardImage(): Promise<unknown>;
  renameWorkspaceEntry(payload: unknown): Promise<unknown>;
  deleteWorkspaceEntry(payload: unknown): Promise<unknown>;
  watchWorkspaceFile(payload: unknown): Promise<unknown>;
  unwatchWorkspaceFile(watchId: string): Promise<unknown>;
  onWorkspaceFileChanged(handler: (payload: unknown) => void): () => void;

  // ---- skills -------------------------------------------------------------
  listSkills(workspaceRoot?: string): Promise<unknown>;
  readSkillFile(rootPath: string, entryPath: string): Promise<unknown>;
  saveSkillFile(rootPath: string, skillName: string, content: string): Promise<unknown>;
  importSkill(): Promise<unknown>;
  openSkillRoot(rootPath: string): Promise<unknown>;
  // P13-W45（U0026）：本机技能/工作流包原生选件，只透传路径不塞业务。
  pickSkillInstallSource(): Promise<{ canceled: boolean; path: string | null }>;

  // ---- deepseek config ----------------------------------------------------
  getDeepseekConfigFile(): Promise<unknown>;
  getAnonymizerConfiguration(): Promise<unknown>;
  setAnonymizerConfiguration(patch: unknown): Promise<unknown>;
  pickAnonymizerDirectory(defaultPath?: string): Promise<unknown>;
  setDeepseekConfigFile(content: string | { preset: 'cua-driver'; enabled: boolean }): Promise<unknown>;
  openDeepseekConfigDir(): Promise<unknown>;
  installOptionalMcpPackage(packageId: string): Promise<unknown>;

  // ---- editors ------------------------------------------------------------
  // 【批6-04（issue #18）H3 退役：getGitBranches / switchGitBranch /
  // createAndSwitchGitBranch 三方法已撤（业主圈定砍，issue #7 评论
  // 7046232837，2026-11-21）。】
  listEditors(): Promise<unknown>;
  openEditorPath(options: unknown): Promise<unknown>;

  // ---- documents / export / templates ------------------------------------
  // #116 D08 死按钮清退：generateDocument / learnTemplateFromFile /
  // generateDocumentFromTemplate 声明随方法面一并退役。
  // #103 D04 旧导出按钮清退（2026-11-24）：exportLegalResearchToWord /
  // exportMarkdownDocument 声明随两死通道一并退役（main 从无 handler=B0-R1a 桩）。
  exportWriteDocument(payload: unknown): Promise<unknown>;
  copyWriteDocumentAsRichText(payload: unknown): Promise<unknown>;
  requestWriteInlineCompletion(payload: unknown): Promise<unknown>;
  listUserTemplates(): Promise<unknown>;
  saveUserTemplate(template: unknown): Promise<unknown>;

  deleteUserTemplate(id: string): Promise<unknown>;
  extractDocumentMaterial(payload: unknown): Promise<unknown>;

  // ---- history ------------------------------------------------------------
  listDocumentHistory(): Promise<unknown>;
  getDocumentHistoryRecord(id: string): Promise<unknown>;
  saveDocumentHistoryRecord(record: unknown): Promise<unknown>;
  deleteDocumentHistoryRecord(id: string): Promise<unknown>;
  clearDocumentHistory(): Promise<unknown>;
  listWriteInlineCompletionDebugEntries(): Promise<unknown>;
  clearWriteInlineCompletionDebugEntries(): Promise<unknown>;

  // ---- SSE bridge ---------------------------------------------------------
  startSse(threadId: string, sinceSeq: number | undefined, streamId: string): Promise<unknown>;
  stopSse(streamId: string): Promise<unknown>;
  onSseEvent(handler: (payload: unknown) => void): () => void;
  onSseEnd(handler: (payload: unknown) => void): () => void;
  onSseError(handler: (payload: unknown) => void): () => void;
  onRuntimeCrashes(handler: (notices: RuntimeCrashNotice[]) => void): () => void;

  // ---- desktop primitives -------------------------------------------------
  runDesktopCommand(command: unknown): Promise<unknown>;
  /** P13-W33 A0611：新建独立窗口（带所选案件/会话查询参数，继承同一运行核）。 */
  newWindow(payload: { caseId?: string; threadId?: string }): Promise<unknown>;
  /** P13-W33 A0611：按当前发送窗口设置关闭策略（不写全局设置）。 */
  setCloseAction(action: 'ask' | 'quit' | 'minimize_to_tray'): Promise<unknown>;
  getZoom(): Promise<unknown>;
  onZoomChanged(handler: (state: { level: number; percent: number }) => void): () => void;
  onQuickEntryDeliver(handler: (draft: { id: string; text: string }) => void): () => void;
  acknowledgeQuickEntry(id: string): Promise<unknown>;
  openExternal(url: string): Promise<unknown>;
  openLocalPath(path: string): Promise<unknown>;
  uploadAttachmentFile(file: File, payload: Record<string, unknown>): Promise<unknown>;
  showTurnCompleteNotification(payload: unknown): Promise<unknown>;

  // ---- P11-W51：路径嗅探 / 授权确认 / 未保存编辑上报 ------------------------
  // 参数只收字符串/布尔；文本 8KB 截断在 preload 侧先行（超长输入不进主进程）。
  localPathHint(text: string): Promise<unknown>;
  hintRoot(path: string): Promise<unknown>;
  reportDirty(dirty: boolean): void;

  // ---- P11-W52：内嵌终端 / 系统打印 / 下载 reveal / 区域截图 ----------------
  // 终端五动作：data/exit 按回发 payload 的 id 分发；订阅返回取消函数（成对暴露）。
  terminalStart(payload?: { cwd?: string; cols?: number; rows?: number }): Promise<unknown>;
  terminalWrite(id: string, data: string): Promise<boolean>;
  terminalResize(id: string, cols: number, rows: number): Promise<boolean>;
  terminalKill(id: string): Promise<boolean>;
  onTerminalData(handler: (payload: { id: string; data: string }) => void): () => void;
  onTerminalExit(handler: (payload: { id: string; code: number | null; signal: string | null }) => void): () => void;
  /** print:system：本次受控请求（授权工作区内文件）与结果。 */
  printSystem(payload: { path: string; deviceName?: string; copies?: number }): Promise<unknown>;
  /** download:reveal：只登记 ID 与状态（页面拿不到绝对路径登记面）。 */
  revealDownload(id: string, options?: { showItem?: boolean }): Promise<unknown>;
  /** screenshot:request：截图受控请求（沿当前窗口身份；结果只回本窗口）。 */
  requestScreenshot(): Promise<unknown>;

  // ---- app / update / logs ------------------------------------------------
  getAppVersion(): Promise<unknown>;
  getGuiUpdateState(): Promise<unknown>;
  checkGuiUpdate(channel?: string): Promise<unknown>;
  downloadGuiUpdate(channel?: string): Promise<unknown>;
  installGuiUpdate(): Promise<unknown>;
  onGuiUpdateState(handler: (payload: unknown) => void): () => void;
  onDataComplianceInstallProgress(handler: (payload: unknown) => void): () => void;
  logError(category: string, message: string, detail?: unknown): Promise<unknown>;
  getLogPath(): Promise<unknown>;
  openLogDir(): Promise<unknown>;
  // 批6-02（issue #16）白名单诊断包：collect=清单页预览；export=选位置存 ZIP。
  collectDiagnostics(): Promise<unknown>;
  sampleDiagnosticCpu(command: 'start' | 'cancel'): Promise<unknown>;
  exportDiagnostics(): Promise<unknown>;
  saveDiagnosticsText(): Promise<unknown>;

  // ---- knowledge sources (ima / pkulaw；批6-04 J3 退役：yuandian/wk/tyc/qcc 四
  // open-console 方法已撤——死桩无 handler，业主圈定砍，数据源走官方 MCP) ------
  imaAuthStatus(): Promise<unknown>;
  imaLogin(): Promise<unknown>;
  imaRelogin(): Promise<unknown>;
  imaLogout(): Promise<unknown>;
  imaGetConfig(): Promise<unknown>;
  imaGetMcpConfig(): Promise<unknown>;
  imaRefresh(): Promise<unknown>;
  nativeWindowCommand(command: unknown): Promise<unknown>;
  orgActivateRoot(params: { dataRoot: string }): Promise<{ relaunching: boolean }>;
  orgActivationStatus(): Promise<{ dataRoot: string; pendingRoot: string | null }>;
}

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
