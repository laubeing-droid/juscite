import type { RuntimeCrashNotice } from '../shared/channels.js';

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
  reconnectRuntime(options?: { forceRestart?: boolean }): Promise<unknown>;
  getMaintenanceState(): Promise<unknown>;
  maintenanceSummary(): Promise<unknown>;
  openUninstall(): Promise<unknown>;
  restartRuntime(confirmed: boolean): Promise<unknown>;
  backupAction(payload: Record<string, unknown>): Promise<unknown>;

  // ---- M21 offline switch -------------------------------------------------
  getAirplaneState(): Promise<unknown>;
  setAirplaneState(payload: { enabled: boolean; reason?: string }): Promise<unknown>;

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
  cancelClawImInstall(provider: string, deviceCode: string): Promise<void>;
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
  listEditors(): Promise<unknown>;
  openEditorPath(options: unknown): Promise<unknown>;

  // ---- documents / export / templates ------------------------------------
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
  newWindow(payload: { caseId?: string; threadId?: string }): Promise<unknown>;
  setCloseAction(action: 'ask' | 'quit' | 'minimize_to_tray'): Promise<unknown>;
  getZoom(): Promise<unknown>;
  onZoomChanged(handler: (state: { level: number; percent: number }) => void): () => void;
  onQuickEntryDeliver(handler: (draft: { id: string; text: string }) => void): () => void;
  acknowledgeQuickEntry(id: string): Promise<unknown>;
  openExternal(url: string): Promise<unknown>;
  openLocalPath(path: string): Promise<unknown>;
  uploadAttachmentFile(file: File, payload: Record<string, unknown>): Promise<unknown>;
  showTurnCompleteNotification(payload: unknown): Promise<unknown>;

  // ---- P11-W51 / P11-W52 --------------------------------------------------
  localPathHint(text: string): Promise<unknown>;
  hintRoot(path: string): Promise<unknown>;
  reportDirty(dirty: boolean): void;
  terminalStart(payload?: { cwd?: string; cols?: number; rows?: number }): Promise<unknown>;
  terminalWrite(id: string, data: string): Promise<boolean>;
  terminalResize(id: string, cols: number, rows: number): Promise<boolean>;
  terminalKill(id: string): Promise<boolean>;
  onTerminalData(handler: (payload: { id: string; data: string }) => void): () => void;
  onTerminalExit(handler: (payload: { id: string; code: number | null; signal: string | null }) => void): () => void;
  printSystem(payload: { path: string; deviceName?: string; copies?: number }): Promise<unknown>;
  revealDownload(id: string, options?: { showItem?: boolean }): Promise<unknown>;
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
  collectDiagnostics(): Promise<unknown>;
  sampleDiagnosticCpu(command: 'start' | 'cancel'): Promise<unknown>;
  exportDiagnostics(): Promise<unknown>;
  saveDiagnosticsText(): Promise<unknown>;

  // ---- knowledge sources & org root ---------------------------------------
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
