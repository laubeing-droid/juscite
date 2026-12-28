/**
 * Dev mock for window.dsGui (Electron preload bridge).
 * Loaded only in standalone Vite dev server so the frontend can render in a browser.
 */
if (typeof window.dsGui === 'undefined') {
  const noop = () => {}
  const unsub = () => noop
  const okTrue = () => Promise.resolve({ ok: true })
  const resolveVoid = () => Promise.resolve()

  const createAgentsDefaults = () => ({
    enabled: true,
    allowAnonymousMetrics: false,
    longTermMemory: false,
    customHosts: [],
    mcp: { servers: [] },
    hooks: { enabled: false },
    guardrails: { allowPaths: [], blockPaths: [], maxTokensPerTurn: 0, requireApproval: false },
    juscite: {
      binaryPath: '',
      port: 5101,
      autoStart: true,
      apiKey: 'mock-api-key',
      baseUrl: '',
      providerId: '',
      runtimeToken: 'mock-token',
      dataDir: '',
      model: 'deepseek-chat',
      approvalPolicy: 'auto',
      sandboxMode: 'never',
      tokenEconomyMode: false,
      insecure: false
    }
  })

  const getDefaultSettings = () => ({
    version: 1,
    locale: 'zh',
    theme: 'dark',
    uiFontScale: 'medium',
    provider: { profiles: [], activeProfileId: '', upstreamModelIds: [] },
    agents: createAgentsDefaults(),
    workspaceRoot: '',
    log: { enabled: true, retentionDays: 2 },
    notifications: { turnComplete: true },
    appBehavior: { openAtLogin: false, startMinimized: false, closeToTray: false },
    write: { enabled: true, workspaces: [], defaultWorkspaceRoot: '', activeWorkspaceRoot: '' },
    claw: { enabled: true, channels: [], im: { enabled: false }, tasks: [] },
    schedule: { enabled: true, tasks: [] },
    guiUpdate: { channel: 'stable', autoDownload: false, autoInstall: false }
  })

  const createRuntimeHandlers = (mockThreads) => ({
    getSettings: () => Promise.resolve(getDefaultSettings()),
    setSettings: (partial) => {
      console.log('[dsGui:mock] setSettings', partial)
      return Promise.resolve({ ...getDefaultSettings(), ...partial })
    },
    runtimeRequest: (path, method) => {
      console.log('[dsGui:mock] runtimeRequest', path, method)
      if (path === '/health') {
        return Promise.resolve({ ok: true, status: 200, body: JSON.stringify({ status: 'ok' }) })
      }
      if (path.startsWith('/v1/threads')) {
        return Promise.resolve({ ok: true, status: 200, body: JSON.stringify({ threads: mockThreads }) })
      }
      return Promise.resolve({ ok: true, status: 200, body: '{}' })
    },
    fetchUpstreamModels: () => Promise.resolve({ ok: true, modelIds: [], modelGroups: [] }),
    getScheduleStatus: () => Promise.resolve({ ok: true, running: false, tasks: [] }),
    runScheduleTask: okTrue,
    pickWorkspaceDirectory: () => Promise.resolve({ canceled: true, path: '' }),
    listSkills: () => Promise.resolve({ ok: true, skills: [] }),
    saveSkillFile: okTrue,
    openSkillRoot: resolveVoid,
    getDeepseekConfigFile: () => Promise.resolve({ ok: true, content: '' }),
    setDeepseekConfigFile: okTrue,
    openDeepseekConfigDir: resolveVoid,
    listEditors: () => Promise.resolve({ ok: true, editors: [] }),
    openEditorPath: okTrue
  })

  const createWorkspaceHandlers = () => ({
    listWorkspaceDirectory: (opts) => {
      console.log('[dsGui:mock] listWorkspaceDirectory', opts)
      return Promise.resolve({ ok: true, entries: [] })
    },
    resolveWorkspaceFile: (opts) => Promise.resolve({ ok: true, resolvedPath: opts?.relativePath || '' }),
    readWorkspaceFile: () => Promise.resolve({ ok: true, data: '' }),
    readWorkspaceBinary: () => Promise.resolve({ ok: false, message: 'Binary preview unavailable in browser mock.' }),
    readWorkspaceImage: () => Promise.resolve({ ok: true, data: '', mimeType: 'image/png' }),
    writeWorkspaceFile: okTrue,
    createWorkspaceFile: () => Promise.resolve({ ok: true, path: '' }),
    createWorkspaceDirectory: () => Promise.resolve({ ok: true, path: '' }),
    saveWorkspaceClipboardImage: () => Promise.resolve({ ok: true, path: '' }),
    readClipboardImage: () => Promise.resolve({ ok: true, data: null }),
    renameWorkspaceEntry: okTrue,
    deleteWorkspaceEntry: okTrue,
    watchWorkspaceFile: () => Promise.resolve({ ok: true, watchId: 'mock' }),
    unwatchWorkspaceFile: () => Promise.resolve(true),
    onWorkspaceFileChanged: unsub
  })

  const createWriteAndSseHandlers = () => ({
    exportWriteDocument: () => Promise.resolve({ ok: true, data: '', mimeType: '' }),
    copyWriteDocumentAsRichText: okTrue,
    requestWriteInlineCompletion: () => Promise.resolve({ ok: true, completion: '' }),
    listUserTemplates: () => Promise.resolve([]),
    saveUserTemplate: okTrue,
    deleteUserTemplate: okTrue,
    listDocumentHistory: () => Promise.resolve([]),
    getDocumentHistoryRecord: () => Promise.resolve(null),
    saveDocumentHistoryRecord: okTrue,
    deleteDocumentHistoryRecord: okTrue,
    clearDocumentHistory: okTrue,
    listWriteInlineCompletionDebugEntries: () => Promise.resolve([]),
    clearWriteInlineCompletionDebugEntries: resolveVoid,
    startSse: () => Promise.resolve({ streamId: 'mock-stream' }),
    stopSse: () => Promise.resolve(true),
    onSseEvent: unsub,
    onSseEnd: unsub,
    onSseError: unsub
  })

  const createSystemHandlers = () => ({
    onClawChannelActivity: unsub,
    mirrorClawChannelMessage: () => Promise.resolve({ ok: false, message: 'dev mock' }),
    cancelClawImInstall: resolveVoid,
    createClawTaskFromText: () => Promise.resolve({ ok: true, taskId: 'mock' }),
    createScheduleTaskFromText: () => Promise.resolve({ ok: true, taskId: 'mock' }),
    runDesktopCommand: okTrue,
    openExternal: resolveVoid,
    showTurnCompleteNotification: resolveVoid,
    getAppVersion: () => Promise.resolve('0.1.0-dev'),
    getGuiUpdateState: () => Promise.resolve({ state: 'up-to-date' }),
    checkGuiUpdate: () => Promise.resolve({ ok: true, info: null }),
    downloadGuiUpdate: okTrue,
    installGuiUpdate: okTrue,
    onGuiUpdateState: unsub,
    getDataComplianceStatus: () =>
      Promise.resolve({ ok: false, running: false, installing: false, baseUrl: '', message: 'dev mock' }),
    dataComplianceRequest: () => Promise.resolve({ ok: true, status: 200, body: '' }),
    submitDataComplianceTask: okTrue,
    startClawImInstallQr: () => Promise.resolve({ ok: false, message: 'dev mock' }),
    pollClawImInstall: () => Promise.resolve({ ok: false, message: 'dev mock' }),
    logError: resolveVoid,
    getLogPath: () => Promise.resolve(''),
    openLogDir: resolveVoid,
    collectDiagnostics: () =>
      Promise.resolve({
        generatedAt: new Date().toISOString(),
        app: { version: '0.0.0-dev', productName: 'juscite' },
        system: { platform: 'mock', release: '', arch: process.arch, locale: 'zh' },
        errors: [],
        health: { api: { status: 'not_checked', elapsedMs: 0 }, workspaceDb: { status: 'not_checked', elapsedMs: 0 } }
      }),
    sampleDiagnosticCpu: (command) =>
      Promise.resolve({ ok: false, code: command === 'cancel' ? 'profile_canceled' : 'profile_unavailable' }),
    exportDiagnostics: () => Promise.resolve({ ok: false, message: 'dev mock' })
  })

  window.dsGui = {
    platform: 'darwin',
    ...createRuntimeHandlers([]),
    ...createWorkspaceHandlers(),
    ...createWriteAndSseHandlers(),
    ...createSystemHandlers()
  }

  console.log('[dsGui:mock] Dev mock injected. window.dsGui ready.')
}
