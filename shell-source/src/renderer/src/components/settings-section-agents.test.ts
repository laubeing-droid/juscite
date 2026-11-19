import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { defaultJusciteRuntimeSettings } from '@shared/app-settings'
import { AgentsSettingsSection } from './settings-section-agents'

const labels: Record<string, string> = {
  agentsQuickBase: 'Base',
  agentsQuickSkill: 'Skills',
  agentsQuickMcp: 'MCP',
  agentsQuickPermissions: 'Permissions',
  agents: 'Agents',
  jusciteProvider: 'Provider',
  jusciteProviderDesc: 'Provider description',
  jusciteApiKey: 'Juscite API key',
  jusciteApiKeyDesc: 'Juscite API key description',
  jusciteApiKeyPlaceholder: 'Inherit API key',
  jusciteApiKeyInherited: 'Inherited API key',
  jusciteApiKeyMissing: 'Missing API key',
  jusciteApiKeyOverride: 'Override API key',
  jusciteBaseUrl: 'Juscite base URL',
  jusciteBaseUrlDesc: 'Juscite base URL description',
  jusciteBaseUrlPlaceholder: 'Inherit base URL',
  jusciteBaseUrlOfficial: 'Official base URL',
  jusciteBaseUrlInherited: 'Inherited base URL',
  jusciteBaseUrlOverride: 'Override base URL',
  jusciteAssistantAdvanced: 'Assistant advanced settings',
  jusciteAssistantAdvancedDesc: 'Assistant advanced settings description',
  autoStart: 'Auto start',
  autoStartDesc: 'Auto start description',
  port: 'Port',
  portDesc: 'Port description',
  jusciteBinary: 'Juscite binary',
  jusciteBinaryDesc: 'Juscite binary description',
  jusciteBinaryPlaceholder: 'Bundled Juscite',
  jusciteDataDir: 'Data dir',
  jusciteDataDirDesc: 'Data dir description',
  jusciteModel: 'Model',
  jusciteModelDesc: 'Model description',
  jusciteTokenEconomy: 'Token-saving mode',
  jusciteTokenEconomyDesc: 'Token-saving mode description',
  jusciteTokenEconomySavings: 'Saved {{tokens}} / {{cost}}',
  jusciteTokenEconomySavingsLoading: 'Loading savings',
  jusciteTokenEconomySavingsEmpty: 'Savings empty',
  jusciteTokenEconomyAdvanced: 'Token-saving advanced settings',
  jusciteTokenEconomyAdvancedDesc: 'Token-saving advanced settings description',
  jusciteTokenEconomyOptions: 'Token-saving options',
  jusciteTokenEconomyOptionsDesc: 'Token-saving options description',
  jusciteCompressToolDescriptions: 'Compress tool descriptions',
  jusciteCompressToolResults: 'Compress tool results',
  jusciteConciseResponses: 'Concise responses',
  jusciteHistoryHygiene: 'History guard',
  jusciteHistoryHygieneDesc: 'History guard description',
  jusciteHistoryMaxResultLines: 'Max result lines',
  jusciteHistoryMaxResultBytes: 'Max result bytes',
  jusciteHistoryMaxResultTokens: 'Max result tokens',
  jusciteHistoryMaxArgumentBytes: 'Max argument bytes',
  jusciteHistoryMaxArgumentTokens: 'Max argument tokens',
  jusciteHistoryMaxArrayItems: 'Max array items',
  runtimeToken: 'Runtime token',
  runtimeTokenDesc: 'Runtime token description',
  showSecret: 'Show',
  hideSecret: 'Hide',
  jusciteInsecure: 'Insecure',
  jusciteInsecureDesc: 'Insecure description',
  jusciteInsecureForcedDesc: 'Insecure forced',
  jusciteAdvanced: 'Advanced runtime settings',
  jusciteAdvancedDetails: 'Storage, model context, and tool guards',
  jusciteAdvancedDetailsDesc: 'Per-model context policy comes from models.profiles',
  jusciteStorageBackend: 'Storage backend',
  jusciteStorageBackendDesc: 'Storage backend description',
  jusciteStorageHybrid: 'Hybrid storage',
  jusciteStorageFile: 'Pure JSONL file storage',
  jusciteStorageSqlitePath: 'SQLite path',
  jusciteStorageSqlitePathDesc: 'SQLite path description',
  jusciteStorageSqlitePathPlaceholder: 'Automatic SQLite path',
  jusciteModelContextProfile: 'Current model context policy',
  jusciteModelContextProfileDesc: 'Current model context policy description',
  jusciteModelContextModel: 'Matched model',
  jusciteModelContextWindow: 'Context window',
  jusciteModelContextSoft: 'Model soft threshold',
  jusciteModelContextHard: 'Model hard threshold',
  jusciteModelContextSourceBuiltIn: 'Built-in model config',
  jusciteModelContextSourceFallback: 'Fallback model config',
  jusciteCompactionThresholds: 'Fallback compaction thresholds',
  jusciteCompactionThresholdsDesc: 'Fallback compaction thresholds description',
  jusciteCompactionSoftThreshold: 'Fallback soft threshold',
  jusciteCompactionHardThreshold: 'Fallback hard threshold',
  jusciteCompactionSummary: 'Compaction summary',
  jusciteCompactionSummaryDesc: 'Compaction summary description',
  jusciteCompactionSummaryMode: 'Summary mode',
  jusciteCompactionSummaryHeuristic: 'Heuristic summary',
  jusciteCompactionSummaryModel: 'Model summary',
  jusciteCompactionSummaryTimeout: 'Summary timeout',
  jusciteCompactionSummaryMaxTokens: 'Summary max tokens',
  jusciteCompactionSummaryInputBytes: 'Summary input bytes',
  jusciteToolStorm: 'Tool storm',
  jusciteToolStormDesc: 'Tool storm description',
  jusciteToolStormLimits: 'Tool storm limits',
  jusciteToolStormLimitsDesc: 'Tool storm limits description',
  jusciteToolStormWindowSize: 'Tool storm window',
  jusciteToolStormThreshold: 'Tool storm threshold',
  jusciteToolArgumentRepair: 'Tool argument repair',
  jusciteToolArgumentRepairDesc: 'Tool argument repair description',
  jusciteDiagnostics: 'Juscite diagnostics',
  jusciteDiagnosticsAdvanced: 'Detailed diagnostics',
  jusciteDiagnosticsAdvancedDesc: 'Detailed diagnostics description',
  jusciteRuntimeCapabilities: 'Runtime capabilities',
  jusciteRuntimeCapabilitiesDesc: 'Runtime capabilities description',
  jusciteRuntimeModel: 'Runtime model',
  jusciteRuntimePid: 'Runtime PID',
  jusciteDiagnosticsRefresh: 'Refresh diagnostics',
  jusciteToolDiagnostics: 'Tool diagnostics',
  jusciteToolDiagnosticsDesc: 'Tool diagnostics description',
  jusciteDiagnosticsProviders: 'Providers',
  jusciteDiagnosticsMcpServers: 'MCP servers',
  jusciteDiagnosticsSkills: 'Discovered Skills',
  jusciteDiagnosticsAttachments: 'Attachments',
  jusciteMemoryRecords: 'Memory records',
  jusciteMemoryRecordsDesc: 'Memory records description',
  jusciteMemoryEmpty: 'No memories',
  jusciteMemoryDisable: 'Disable memory',
  jusciteMemoryDelete: 'Delete memory',
  jusciteMemoryDisabled: 'Disabled',
  jusciteMemoryActiveCount: '{{count}} active memories',
  jusciteMemoryTrashCount: '{{count}} in Trash',
  jusciteMemoryManage: 'Manage all memories',
  skill: 'Skill',
  skillsLocation: 'Skill location',
  skillsLocationDesc: 'Skill location description',
  skillsPath: 'Skills path',
  skillsPathDesc: 'Skills path description',
  skillsRootUnavailable: 'Unavailable',
  skillsScanDirs: 'Scan dirs',
  skillsScanDirsDesc: 'Scan dirs description',
  skillsActions: 'Skill actions',
  skillsActionsDesc: 'Skill actions description',
  skillsOpenRoot: 'Open root',
  skillsOpenPlugins: 'Open plugins',
  mcp: 'MCP',
  mcpSearchEnabled: 'MCP search enabled',
  mcpSearchEnabledDesc: 'MCP search description',
  mcpServers: 'Connected MCP services',
  mcpServersDesc: 'Connected MCP services description',
  mcpServersEmpty: 'No MCP services configured',
  mcpServerEnabled: 'Enabled',
  mcpServerDisabled: 'Disabled',
  mcpServerAuth: 'Auth',
  mcpServerTools: '{{count}} tools',
  mcpEnable: 'Enable',
  mcpDisable: 'Disable',
  mcpRemove: 'Remove',
  mcpYuandian: 'Yuandian Legal Intelligence MCP',
  mcpYuandianDesc: 'Yuandian MCP description',
  mcpYuandianKeyPlaceholder: 'Yuandian API key',
  mcpYuandianAdd: 'Add Yuandian MCP',
  mcpYuandianKeyRequired: 'Yuandian API key required',
  mcpCustomAdd: 'Add any MCP',
  mcpCustomAddDesc: 'Add any MCP description',
  mcpCustomId: 'Service ID',
  mcpCustomUrl: 'MCP URL',
  mcpCustomCommand: 'Command',
  mcpCustomArgs: 'Arguments',
  mcpCustomHeaders: 'Headers JSON',
  mcpCustomEnv: 'Env JSON',
  mcpCustomAddButton: 'Add MCP',
  mcpCustomIdRequired: 'MCP ID required',
  mcpCustomIdExists: 'MCP ID exists',
  mcpCustomUrlRequired: 'MCP URL required',
  mcpAdvanced: 'MCP advanced settings',
  mcpAdvancedDesc: 'MCP advanced settings description',
  mcpSearchMode: 'MCP search mode',
  mcpSearchModeDesc: 'MCP search mode description',
  mcpSearchModeAuto: 'Auto mode',
  mcpSearchModeSearch: 'Search mode',
  mcpSearchModeDirect: 'Direct mode',
  mcpSearchLimits: 'MCP search limits',
  mcpSearchLimitsDesc: 'MCP search limits description',
  mcpSearchAutoThreshold: 'Auto threshold',
  mcpSearchTopKDefault: 'Default results',
  mcpSearchTopKMax: 'Max results',
  mcpSearchMinScore: 'Minimum score',
  mcpSearchDiagnostics: 'MCP search diagnostics',
  mcpSearchDiagnosticsDesc: 'MCP search diagnostics description',
  mcpSearchStatus: 'MCP search status',
  mcpSearchActive: 'Active',
  mcpSearchInactive: 'Inactive',
  mcpSearchIndexed: 'Indexed',
  mcpSearchAdvertised: 'Advertised',
  configFilePath: 'External tool config path',
  mcpPathDesc: 'MCP JSON path description',
  mcpEditor: 'MCP editor',
  mcpEditorDesc: 'Model and API credentials do not live in this MCP file',
  mcpFileStatusReady: 'MCP config ready',
  mcpFileStatusMissing: 'MCP config missing',
  loading: 'Loading',
  mcpActions: 'MCP actions',
  mcpRuntimeHint: 'MCP runtime hint',
  mcpSave: 'Save MCP config',
  mcpReload: 'Reload MCP config',
  mcpOpenDir: 'Open MCP directory',
  permissions: 'Permissions',
  approvalPolicy: 'Approval policy',
  approvalPolicyDesc: 'Approval policy description',
  approvalAuto: 'Auto',
  approvalOnRequest: 'On request',
  approvalUntrusted: 'Untrusted',
  approvalSuggest: 'Suggest',
  approvalNever: 'Never',
  sandboxMode: 'Sandbox mode',
  sandboxModeDesc: 'Sandbox description',
  sandboxWorkspaceWrite: 'Workspace write',
  sandboxReadOnly: 'Read only',
  sandboxFullAccess: 'Full access',
  sandboxExternal: 'External sandbox'
}

function t(key: string, options?: Record<string, unknown>): string {
  let value = labels[key] ?? key
  for (const [name, replacement] of Object.entries(options ?? {})) {
    value = value.replace(`{{${name}}}`, String(replacement))
  }
  return value
}

function baseCtx(): Record<string, unknown> {
  const noop = () => undefined
  const asyncNoop = async () => undefined
  const ref = { current: null }
  const juscite = {
    ...defaultJusciteRuntimeSettings(),
    autoStart: true,
    runtimeToken: '',
    insecure: true
  }
  return {
    t,
    tCommon: t,
    form: { claw: { skills: { extraDirs: ['/tmp/project/.agents/skills'] } } },
    juscite,
    activeApiKey: '',
    update: noop,
    updateJuscite: noop,
    updateSharedCredential: noop,
    sharedApiKey: '',
    sharedBaseUrl: '',
    showApiKey: false,
    setShowApiKey: noop,
    showRuntimeToken: false,
    setShowRuntimeToken: noop,
    portError: '',
    selectControlClass: 'select',
    openOnboardingPreview: noop,
    pickWorkspace: asyncNoop,
    resetWorkspaceToDefault: noop,
    workspacePickerError: '',
    guiUpdateInfo: null,
    checkingGuiUpdate: false,
    downloadingGuiUpdate: false,
    installingGuiUpdate: false,
    guiUpdateDownloaded: false,
    guiUpdateProgress: null,
    guiUpdateError: null,
    checkGuiUpdate: asyncNoop,
    downloadGuiUpdate: asyncNoop,
    installGuiUpdate: asyncNoop,
    logPath: '',
    logDirOpenError: '',
    setLogDirOpenError: noop,
    pickWriteWorkspace: asyncNoop,
    resetWriteWorkspaceToDefault: noop,
    writeWorkspacePickerError: '',
    writeInlineBaseUrlInherited: false,
    effectiveWriteInlineBaseUrl: '',
    writeInlineModelInherited: false,
    effectiveWriteInlineModel: '',
    setWriteDebugModalOpen: noop,
    loadWriteDebugEntries: asyncNoop,
    scrollToAgentSection: noop,
    agentsSectionRef: ref,
    skillSectionRef: ref,
    mcpSectionRef: ref,
    permissionsSectionRef: ref,
    selectedSkillRoot: {
      id: 'workspace',
      label: 'Workspace',
      path: '/tmp/project/.agents/skills',
      available: true
    },
    skillRootOptions: [
      {
        id: 'workspace',
        label: 'Workspace',
        path: '/tmp/project/.agents/skills',
        available: true
      }
    ],
    skillRootId: 'workspace',
    setSkillRootId: noop,
    skillNotice: null,
    openSkillRoot: asyncNoop,
    openPlugins: noop,
    mcpConfigPath: '/tmp/project/.juscite/mcp.json',
    mcpConfigExists: true,
    mcpConfigText: '{"mcpServers":{}}',
    setMcpConfigText: noop,
    mcpLoading: false,
    mcpBusy: false,
    mcpNotice: null,
    saveMcpConfig: asyncNoop,
    loadMcpConfig: asyncNoop,
    openMcpConfigDir: asyncNoop,
    runtimeInfo: null,
    toolDiagnostics: null,
    memoryRecords: [],
    runtimeDiagnosticsBusy: false,
    runtimeDiagnosticsNotice: null,
    refreshJusciteDiagnostics: asyncNoop,
    disableMemoryRecord: asyncNoop,
    deleteMemoryRecord: asyncNoop,
    openMemorySettings: noop,
    pickClawWorkspace: asyncNoop,
    resetClawWorkspaceToDefault: noop,
    clawWorkspacePickerError: '',
    splitSettingsList: (value: string) => value.split('\n').filter(Boolean),
    listSettingsText: (value: string[]) => value.join('\n')
  }
}

describe('AgentsSettingsSection Juscite diagnostics smoke', () => {
  it('keeps advanced agent controls behind collapsed disclosures', () => {
    const html = renderToStaticMarkup(createElement(AgentsSettingsSection, { ctx: baseCtx() }))

    expect(html).toContain('Assistant advanced settings')
    expect(html).toContain('Token-saving advanced settings')
    expect(html).toContain('MCP advanced settings')
    expect(html).not.toContain('<details open')
  })

  it('renders pure JSONL as a selectable storage backend', () => {
    const html = renderToStaticMarkup(createElement(AgentsSettingsSection, { ctx: baseCtx() }))

    expect(html).toContain('Storage backend')
    expect(html).toContain('<option value="hybrid"')
    expect(html).toContain('Hybrid storage')
    expect(html).toContain('<option value="file"')
    expect(html).toContain('Pure JSONL file storage')
  })

  it('shows DeepSeek V4 model compaction thresholds from the model profile', () => {
    const html = renderToStaticMarkup(createElement(AgentsSettingsSection, { ctx: baseCtx() }))

    expect(html).toContain('Current model context policy')
    expect(html).toContain('deepseek-v4-pro')
    expect(html).toContain('Built-in model config')
    expect(html).toContain('1,000,000')
    expect(html).toContain('980,000')
    expect(html).toContain('990,000')
    expect(html).toContain('Fallback compaction thresholds')
  })

  it('keeps long MCP identifiers, commands, and errors inside their service card', () => {
    const serverId = 'service-with-an-extremely-long-identifier-that-has-no-natural-break-point'
    const command = '/Applications/juscite.app/Contents/Frameworks/juscite Helper.app/Contents/MacOS/juscite Helper'
    const argument = '/Users/example/Library/Application Support/juscite/a-very-deep-workspace-path-without-a-short-label'
    const lastError = 'ENOENT:/Users/example/Library/Application Support/juscite/a-very-long-missing-runtime-file-name'
    const ctx = {
      ...baseCtx(),
      mcpConfigText: JSON.stringify({
        servers: {
          [serverId]: {
            command,
            args: [argument]
          }
        }
      }),
      toolDiagnostics: {
        mcpServers: [{ id: serverId, status: 'error', lastError }]
      }
    }

    const html = renderToStaticMarkup(createElement(AgentsSettingsSection, { ctx }))

    expect(html).toContain('flex w-full min-w-0 flex-col gap-3')
    expect(html).toContain('grid min-w-0 gap-2')
    expect(html).toContain('min-w-0 max-w-full overflow-hidden rounded-xl')
    expect(html).toContain('max-w-full break-all font-mono')
    expect(html).toContain('mt-1 min-w-0 break-all text-[12px] leading-5')
    expect(html).toContain('whitespace-pre-wrap break-all text-[12px] leading-5')
    expect(html).toContain(serverId)
    expect(html).toContain(command)
    expect(html).toContain(argument)
    expect(html).toContain(lastError)
    expect(html).not.toContain('mt-1 truncate text-[12px] text-ds-muted')
  })

  it('renders MCP, Skill, web, attachment, and memory diagnostics', () => {
    const ctx = {
      ...baseCtx(),
      runtimeInfo: {
        pid: 123,
        capabilities: {
          model: { id: 'deepseek-chat' },
          mcp: { status: 'available', configuredServers: 2, connectedServers: 2 },
          web: { status: 'available', provider: 'brave-search' },
          skills: { status: 'available' },
          subagents: { status: 'available' },
          attachments: { status: 'available' },
          memory: { status: 'available' }
        }
      },
      toolDiagnostics: {
        providers: [{ id: 'builtin' }, { id: 'mcp' }, { id: 'web' }, { id: 'memory' }],
        mcpServers: [{ id: 'github' }],
        skills: { skills: [{ id: 'skill_docs' }] },
        attachments: { count: 1 },
        memory: { activeCount: 1, tombstoneCount: 2 }
      },
      memoryRecords: [
        {
          id: 'mem_1',
          content: 'Prefer pnpm for this workspace',
          scope: 'workspace',
          tags: ['tooling']
        }
      ]
    }

    const html = renderToStaticMarkup(createElement(AgentsSettingsSection, { ctx }))

    expect(html).toContain('Juscite diagnostics')
    expect(html).toContain('MCP')
    expect(html).toContain('available')
    expect(html).toContain('2/2')
    expect(html).toContain('brave-search')
    expect(html).toContain('Providers')
    expect(html).toContain('MCP servers')
    expect(html).toContain('Discovered Skills')
    expect(html).toContain('1 active memories')
    expect(html).toContain('2 in Trash')
    expect(html).toContain('Manage all memories')
  })

  it('describes MCP config as an external-tool JSON file instead of model credentials', () => {
    const html = renderToStaticMarkup(createElement(AgentsSettingsSection, { ctx: baseCtx() }))

    expect(html).toContain('External tool config path')
    expect(html).toContain('/tmp/project/.juscite/mcp.json')
    expect(html).toContain('Model and API credentials do not live in this MCP file')
    expect(html).not.toContain('DeepSeek auth')
    expect(html).not.toContain('Base URL are stored in this file')
    expect(html).not.toContain('config.toml')
  })
})
