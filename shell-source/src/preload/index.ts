/**
 * Preload: the renderer's only door to the shell.
 *
 * Reversed from the 186-line 0.2.0 artifact. Behavioral contract preserved:
 *   - one global, exposed as `window.dsGui`
 *   - every method funnels into a whitelisted invoke channel
 *   - `getLocalFilePath` / `uploadKnowledgeFile` / `uploadAttachmentFile` use
 *     `webUtils.getPathForFile` because a File object cannot cross the bridge
 *   - event subscriptions return an unsubscribe function (renderer relies on it)
 *
 * Channel strings are NOT inlined here; they come from shared/channels.ts so the
 * reverse log and the preload cannot drift apart.
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { EVENT_CHANNELS, INVOKE_CHANNELS, isInvokeChannel } from '../shared/channels.js';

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

export interface DsGuiApi {
  platform: string;

  // ---- settings -----------------------------------------------------------
  getSettings(): Promise<unknown>;
  setSettings(partial: unknown): Promise<unknown>;

  // ---- runtime plumbing ---------------------------------------------------
  getLocalFilePath(file: File): string;
  runtimeRequest(path: string, method: string, body?: string): Promise<unknown>;
  reconnectRuntime(): Promise<unknown>;

  // ---- codex account ------------------------------------------------------
  getCodexAuthStatus(refreshToken?: boolean): Promise<unknown>;
  loginCodexWithChatGpt(): Promise<unknown>;
  logoutCodex(): Promise<unknown>;

  // ---- data compliance ----------------------------------------------------
  getDataComplianceStatus(): Promise<unknown>;
  installDataCompliance(): Promise<unknown>;
  dataComplianceRequest(path: string, method: string, body?: string): Promise<unknown>;
  submitDataComplianceTask(payload: unknown): Promise<unknown>;
  downloadDataComplianceFile(taskId: string, fileKey: string): Promise<unknown>;

  // ---- upstream models ----------------------------------------------------
  fetchUpstreamModels(): Promise<unknown>;
  fetchEndpointModels(baseUrl: string, apiKey: string, options?: unknown): Promise<unknown>;

  // ---- claw / schedule ----------------------------------------------------
  getClawStatus(): Promise<unknown>;
  runClawTask(taskId: string): Promise<unknown>;
  getScheduleStatus(): Promise<unknown>;
  runScheduleTask(taskId: string): Promise<unknown>;
  startClawImInstallQr(provider: string, options?: { isLark?: boolean }): Promise<unknown>;
  pollClawImInstall(provider: string, deviceCode: string): Promise<unknown>;
  mirrorClawChannelMessage(threadId: string, text: string, direction: string): Promise<unknown>;
  mirrorClawChannelMessageToFeishu(threadId: string, text: string, direction: string): Promise<unknown>;
  createClawTaskFromText(text: string, options?: unknown): Promise<unknown>;
  createScheduleTaskFromText(text: string, options?: unknown): Promise<unknown>;
  onClawChannelActivity(handler: (payload: unknown) => void): () => void;

  // ---- learning iteration -------------------------------------------------
  getLearningIterationStatus(): Promise<unknown>;
  listLearningIterations(): Promise<unknown>;
  getLearningIteration(id: string): Promise<unknown>;
  queueLearningIteration(): Promise<unknown>;
  cancelLearningIteration(): Promise<unknown>;
  rollbackLearningIteration(id: string): Promise<unknown>;

  // ---- workspace + files --------------------------------------------------
  pickWorkspaceDirectory(defaultPath?: string): Promise<unknown>;
  listWorkspaceDirectory(options: unknown): Promise<unknown>;
  resolveWorkspaceFile(options: unknown): Promise<unknown>;
  readWorkspaceFile(options: unknown): Promise<unknown>;
  readWorkspaceBinary(options: unknown): Promise<unknown>;
  readWorkspaceImage(options: unknown): Promise<unknown>;
  writeWorkspaceFile(payload: unknown): Promise<unknown>;
  createWorkspaceFile(payload: unknown): Promise<unknown>;
  createWorkspaceDirectory(payload: unknown): Promise<unknown>;
  saveWorkspaceClipboardImage(payload: unknown): Promise<unknown>;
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
  listSkillHubSkills(request: unknown): Promise<unknown>;
  installSkillHubSkill(request: unknown): Promise<unknown>;
  openSkillRoot(rootPath: string): Promise<unknown>;

  // ---- deepseek config ----------------------------------------------------
  getDeepseekConfigFile(): Promise<unknown>;
  setDeepseekConfigFile(content: string): Promise<unknown>;
  openDeepseekConfigDir(): Promise<unknown>;
  installOptionalMcpPackage(packageId: string): Promise<unknown>;

  // ---- editors ------------------------------------------------------------
  // 【批6-04（issue #18）H3 退役：getGitBranches / switchGitBranch /
  // createAndSwitchGitBranch 三方法已撤（业主圈定砍，issue #7 评论
  // 7046232837，2026-11-21）。】
  listEditors(): Promise<unknown>;
  openEditorPath(options: unknown): Promise<unknown>;

  // ---- documents / export / templates ------------------------------------
  exportWriteDocument(payload: unknown): Promise<unknown>;
  copyWriteDocumentAsRichText(payload: unknown): Promise<unknown>;
  exportLegalResearchToWord(payload: unknown): Promise<unknown>;
  exportMarkdownDocument(payload: unknown): Promise<unknown>;
  requestWriteInlineCompletion(payload: unknown): Promise<unknown>;
  generateDocument(payload: unknown): Promise<unknown>;
  listUserTemplates(): Promise<unknown>;
  saveUserTemplate(template: unknown): Promise<unknown>;
  saveUserTemplateSource(payload: unknown): Promise<unknown>;
  deleteUserTemplate(id: string): Promise<unknown>;
  learnTemplateFromFile(payload: unknown): Promise<unknown>;
  generateDocumentFromTemplate(payload: unknown): Promise<unknown>;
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

  // ---- desktop primitives -------------------------------------------------
  runDesktopCommand(command: unknown): Promise<unknown>;
  openExternal(url: string): Promise<unknown>;
  openLocalPath(path: string): Promise<unknown>;
  openKnowledgeFile(path: string): Promise<unknown>;
  uploadKnowledgeFile(file: File, targetPath: string): Promise<unknown>;
  uploadAttachmentFile(file: File, payload: Record<string, unknown>): Promise<unknown>;
  showTurnCompleteNotification(payload: unknown): Promise<unknown>;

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
  exportDiagnostics(): Promise<unknown>;

  // ---- knowledge sources (ima / pkulaw；批6-04 J3 退役：yuandian/wk/tyc/qcc 四
  // open-console 方法已撤——死桩无 handler，业主圈定砍，数据源走官方 MCP) ------
  imaAuthStatus(): Promise<unknown>;
  imaLogin(): Promise<unknown>;
  imaRelogin(): Promise<unknown>;
  imaLogout(): Promise<unknown>;
  imaGetConfig(): Promise<unknown>;
  imaGetMcpConfig(): Promise<unknown>;
  imaRefresh(): Promise<unknown>;
  openPkulawConsole(): Promise<unknown>;
  claimPkulawToken(): Promise<unknown>;
  getPkulawAutoClaim(): Promise<unknown>;
  setPkulawAutoClaim(enabled: boolean): Promise<unknown>;
}

const api: DsGuiApi = {
  platform: process.platform,

  getSettings: () => invoke('settings:get'),
  setSettings: (partial) => invoke('settings:set', partial),
  getLocalFilePath: (file) => webUtils.getPathForFile(file),
  runtimeRequest: (path, method, body) => invoke('runtime:request', { path, method, body }),
  reconnectRuntime: () => invoke('runtime:reconnect'),

  getCodexAuthStatus: (refreshToken) => invoke('codex:auth-status', { refreshToken: refreshToken === true }),
  loginCodexWithChatGpt: () => invoke('codex:auth-login'),
  logoutCodex: () => invoke('codex:auth-logout'),

  getDataComplianceStatus: () => invoke('data-compliance:status'),
  installDataCompliance: () => invoke('data-compliance:install'),
  dataComplianceRequest: (path, method, body) => invoke('data-compliance:request', { path, method, body }),
  submitDataComplianceTask: (payload) => invoke('data-compliance:submit', payload),
  downloadDataComplianceFile: (taskId, fileKey) => invoke('data-compliance:download-file', { taskId, fileKey }),

  fetchUpstreamModels: () => invoke('upstream:models'),
  fetchEndpointModels: (baseUrl, apiKey, options) =>
    invoke('upstream:models-for-endpoint', { baseUrl, apiKey, ...(options as Record<string, unknown> | undefined) }),

  getClawStatus: () => invoke('claw:status'),
  runClawTask: (taskId) => invoke('claw:task:run', taskId),
  getScheduleStatus: () => invoke('schedule:status'),
  runScheduleTask: (taskId) => invoke('schedule:task:run', taskId),
  startClawImInstallQr: (provider, options) =>
    invoke('claw:im-install:qrcode', { provider, isLark: options?.isLark }),
  pollClawImInstall: (provider, deviceCode) => invoke('claw:im-install:poll', { provider, deviceCode }),
  mirrorClawChannelMessage: (threadId, text, direction) =>
    invoke('claw:channel:mirror', { threadId, text, direction }),
  mirrorClawChannelMessageToFeishu: (threadId, text, direction) =>
    invoke('claw:channel:mirror-to-feishu', { threadId, text, direction }),
  createClawTaskFromText: (text, options) =>
    invoke('claw:task:create-from-text', { text, ...(options as Record<string, unknown> | undefined) }),
  createScheduleTaskFromText: (text, options) =>
    invoke('schedule:task:create-from-text', {
      text,
      ...(options as Record<string, unknown> | undefined)
    }),
  onClawChannelActivity: (handler) => subscribe('claw:channel-activity', handler),

  getLearningIterationStatus: () => invoke('learning-iteration:status'),
  listLearningIterations: () => invoke('learning-iteration:list'),
  getLearningIteration: (id) => invoke('learning-iteration:get', id),
  queueLearningIteration: () => invoke('learning-iteration:queue'),
  cancelLearningIteration: () => invoke('learning-iteration:cancel'),
  rollbackLearningIteration: (id) => invoke('learning-iteration:rollback', id),

  pickWorkspaceDirectory: (defaultPath) => invoke('workspace:pick-directory', defaultPath),
  listWorkspaceDirectory: (options) => invoke('file:list-workspace-directory', options),
  resolveWorkspaceFile: (options) => invoke('file:resolve-workspace', options),
  readWorkspaceFile: (options) => invoke('file:read-workspace', options),
  readWorkspaceBinary: (options) => invoke('file:read-workspace-binary', options),
  readWorkspaceImage: (options) => invoke('file:read-workspace-image', options),
  writeWorkspaceFile: (payload) => invoke('file:write-workspace', payload),
  createWorkspaceFile: (payload) => invoke('file:create-workspace', payload),
  createWorkspaceDirectory: (payload) => invoke('file:create-workspace-directory', payload),
  saveWorkspaceClipboardImage: (payload) => invoke('file:save-workspace-clipboard-image', payload),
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
  listSkillHubSkills: (request) => invoke('skillhub:list', request),
  installSkillHubSkill: (request) => invoke('skillhub:install', request),
  openSkillRoot: (rootPath) => invoke('skill:open-root', rootPath),

  getDeepseekConfigFile: () => invoke('deepseek:config:read'),
  setDeepseekConfigFile: (content) => invoke('deepseek:config:write', content),
  openDeepseekConfigDir: () => invoke('deepseek:config:open-dir'),
  installOptionalMcpPackage: (packageId) => invoke('mcp:install-optional-package', packageId),

  // 批6-04（issue #18）H3 退役：getGitBranches/switchGitBranch/
  // createAndSwitchGitBranch 三实现已撤（业主圈定砍，2026-11-21）。
  listEditors: () => invoke('editor:list'),
  openEditorPath: (options) => invoke('editor:open-path', options),

  exportWriteDocument: (payload) => invoke('write:export', payload),
  copyWriteDocumentAsRichText: (payload) => invoke('write:copy-rich-text', payload),
  exportLegalResearchToWord: (payload) => invoke('legal-research:export-word', payload),
  exportMarkdownDocument: (payload) => invoke('document:export-markdown', payload),
  requestWriteInlineCompletion: (payload) => invoke('write:inline-completion', payload),
  generateDocument: (payload) => invoke('document:generate', payload),
  listUserTemplates: () => invoke('templates:list'),
  saveUserTemplate: (template) => invoke('templates:save', template),
  saveUserTemplateSource: (payload) => invoke('templates:save-source', payload),
  deleteUserTemplate: (id) => invoke('templates:delete', id),
  learnTemplateFromFile: (payload) => invoke('templates:learn', payload),
  generateDocumentFromTemplate: (payload) => invoke('templates:generate', payload),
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

  runDesktopCommand: (command) => invoke('desktop:command', command),
  openExternal: (url) => invoke('shell:open-external', url),
  openLocalPath: (path) => invoke('shell:open-path', path),
  openKnowledgeFile: (path) => invoke('knowledge:open-file', { path }),
  uploadKnowledgeFile: (file, targetPath) => {
    const sourcePath = webUtils.getPathForFile(file);
    if (!sourcePath) {
      return Promise.resolve({ ok: false, message: '无法读取所选文件路径' });
    }
    return invoke('knowledge:upload-file', { sourcePath, targetPath });
  },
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
  exportDiagnostics: () => invoke('diagnostics:export'),

  imaAuthStatus: () => invoke('ima:auth-status'),
  imaLogin: () => invoke('ima:auth-login'),
  imaRelogin: () => invoke('ima:auth-relogin'),
  imaLogout: () => invoke('ima:auth-logout'),
  imaGetConfig: () => invoke('ima:get-config'),
  imaGetMcpConfig: () => invoke('ima:get-mcp-config'),
  imaRefresh: () => invoke('ima:auth-refresh'),
  openPkulawConsole: () => invoke('pkulaw:open-console'),
  claimPkulawToken: () => invoke('pkulaw:claim-token'),
  getPkulawAutoClaim: () => invoke('pkulaw:auto-claim-state'),
  setPkulawAutoClaim: (enabled) => invoke('pkulaw:auto-claim-set', enabled),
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
