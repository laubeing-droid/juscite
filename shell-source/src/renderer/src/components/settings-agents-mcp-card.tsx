import { useState, type ReactElement } from 'react'
import { FolderOpen, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { InlineNoticeView, SettingsCard, SettingRow, Toggle } from './settings-controls'
import {
  AdvancedSettingsDisclosure,
  MCP_PRESET_GROUPS,
  NumericSettingField,
  formatMcpConfig,
  isJsonRecord,
  parseJsonObjectInput,
  parseMcpConfigText,
  summarizeMcpServers,
  type JsonRecord,
  type McpPresetGroup,
  type McpServerSummary,
  type SettingsTranslate
} from './settings-agents-helpers'

const COMPACT_INPUT_CLASS =
  'h-10 min-w-0 rounded-xl border border-ds-border bg-ds-card px-3 text-[13px] text-ds-ink shadow-sm outline-none focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)]'

const MONO_AREA_CLASS =
  'min-h-20 rounded-xl border border-ds-border bg-ds-card px-3 py-2 font-mono text-[12px] leading-5 text-ds-ink shadow-sm outline-none focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)]'

function McpServerItemCard({
  server,
  onToggle,
  onRemove,
  t
}: {
  server: McpServerSummary
  onToggle: (id: string, enabled: boolean) => void
  onRemove: (id: string) => void
  t: SettingsTranslate
}): ReactElement {
  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_40%,transparent)] px-3 py-2">
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0 max-w-full break-all font-mono text-[13px] font-semibold leading-5 text-ds-ink" title={server.id}>{server.id}</span>
            <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ${server.enabled ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-200' : 'bg-ds-subtle text-ds-faint'}`}>
              {server.enabled ? t('mcpServerEnabled') : t('mcpServerDisabled')}
            </span>
            {server.requiresNetwork ? <span className="shrink-0 rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-200">{t('mcpServerRequiresNetwork')}</span>
              : server.diagnosticStatus ? <span className="shrink-0 rounded-md bg-ds-subtle px-2 py-0.5 text-[11px] font-semibold text-ds-muted">{server.diagnosticStatus}</span> : null}
            {server.hasAuthHeader ? <span className="shrink-0 rounded-md bg-ds-subtle px-2 py-0.5 text-[11px] font-semibold text-ds-muted">{t('mcpServerAuth')}</span> : null}
            {server.needsToken ? <span className="shrink-0 rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-200">{t('mcpServerTokenRequired')}</span> : null}
          </div>
          <div className="mt-1 min-w-0 break-all text-[12px] leading-5 text-ds-muted">
            <span className="font-mono">{server.transport || 'auto'}</span>
            {server.target ? <span className="font-mono" title={server.target}> · {server.target}</span> : null}
            {server.toolCount != null ? <span> · {t('mcpServerTools', { count: server.toolCount })}</span> : null}
          </div>
          {server.requiresNetwork ? <div className="mt-1 min-w-0 break-words text-[12px] leading-5 text-amber-700 dark:text-amber-200">{t('mcpServerRequiresNetworkHint')}</div>
            : server.lastError ? <div className="mt-1 min-w-0 whitespace-pre-wrap break-all text-[12px] leading-5 text-red-700 dark:text-red-300" title={server.lastError}>{server.lastError}</div> : null}
          {server.needsToken ? <div className="mt-1 min-w-0 break-words text-[12px] leading-5 text-amber-700 dark:text-amber-200">{t('mcpServerTokenRequiredHint')}</div> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={() => onToggle(server.id, !server.enabled)} className="rounded-lg px-2 py-1.5 text-[12px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink">
            {server.enabled ? t('mcpDisable') : t('mcpEnable')}
          </button>
          <button type="button" onClick={() => onRemove(server.id)} className="rounded-lg p-1.5 text-ds-muted transition hover:bg-red-500/10 hover:text-red-600" aria-label={t('mcpRemove')} title={t('mcpRemove')}>
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
        </div>
      </div>
    </div>
  )
}

function McpPresetRow({
  group,
  value,
  onChange,
  onAdd,
  t
}: {
  group: McpPresetGroup
  value: string
  onChange: (value: string) => void
  onAdd: () => void
  t: SettingsTranslate
}): ReactElement {
  return (
    <SettingRow
      title={t(group.titleKey)}
      description={t(group.descKey)}
      wideControl
      control={
        <div className="grid gap-3 rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_35%,transparent)] p-3">
          <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto]">
            <input type="password" value={value} onChange={(e) => onChange(e.target.value)} placeholder={t(group.placeholderKey)} autoComplete="off" className={COMPACT_INPUT_CLASS} />
            <button type="button" onClick={onAdd} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-ds-userbubble px-3 text-[13px] font-semibold text-ds-userbubbleFg shadow-sm transition hover:opacity-90">
              <Plus className="h-3.5 w-3.5" strokeWidth={1.9} />{t(group.addKey)}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {group.servers.map((server) => (
              <span key={server.id} className="rounded-md border border-ds-border-muted bg-ds-card px-2 py-0.5 font-mono text-[11px] text-ds-muted">{server.id}</span>
            ))}
          </div>
        </div>
      }
    />
  )
}

function buildCustomMcpEntry(fields: {
  id: string; transport: 'streamable-http' | 'sse' | 'stdio'; url: string; command: string; args: string; headers: string; env: string
}, servers: JsonRecord, t: SettingsTranslate): { id: string; server: JsonRecord } {
  const id = fields.id.trim()
  if (!id) throw new Error(t('mcpCustomIdRequired'))
  if (Object.prototype.hasOwnProperty.call(servers, id)) throw new Error(t('mcpCustomIdExists'))
  const server: JsonRecord = { enabled: false, transport: fields.transport, trustScope: 'user', timeoutMs: 30000 }
  if (fields.transport === 'stdio') {
    if (!fields.command.trim()) throw new Error('请填写已安装的本机程序。')
    server.command = fields.command.trim()
    server.args = fields.args.split('\n').map((s) => s.trim()).filter(Boolean)
    const parsedEnv = parseJsonObjectInput(fields.env, 'env')
    if (Object.keys(parsedEnv).length > 0) server.env = parsedEnv
  } else {
    if (!fields.url.trim()) throw new Error(t('mcpCustomUrlRequired'))
    server.url = fields.url.trim()
    const parsedHeaders = parseJsonObjectInput(fields.headers, 'headers')
    if (Object.keys(parsedHeaders).length > 0) server.headers = parsedHeaders
  }
  return { id, server }
}

function McpCustomAddForm({ servers, selectControlClass, formError, setFormError, onUpdateServers, t }: {
  servers: JsonRecord; selectControlClass: string; formError: string; setFormError: (msg: string) => void; onUpdateServers: (next: JsonRecord) => void; t: SettingsTranslate
}): ReactElement {
  const [f, setF] = useState({ id: '', transport: 'streamable-http' as 'streamable-http' | 'sse' | 'stdio', url: '', command: '', args: '', headers: '', env: '' })
  const handleAdd = (): void => {
    try {
      const { id, server } = buildCustomMcpEntry(f, servers, t)
      onUpdateServers({ ...servers, [id]: server })
      setF({ id: '', transport: f.transport, url: '', command: '', args: '', headers: '', env: '' }); setFormError('')
    } catch (error) { setFormError(error instanceof Error ? error.message : String(error)) }
  }
  return (
    <SettingRow title={t('mcpCustomAdd')} description={t('mcpCustomAddDesc')} wideControl control={
      <div className="grid gap-3 rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_35%,transparent)] p-3">
        <div className="grid gap-3 md:grid-cols-3">
          <input value={f.id} onChange={(e) => setF({ ...f, id: e.target.value })} placeholder={t('mcpCustomId')} className={COMPACT_INPUT_CLASS} />
          <select value={f.transport} onChange={(e) => setF({ ...f, transport: e.target.value as 'streamable-http' | 'sse' | 'stdio' })} className={selectControlClass}>
            <option value="streamable-http">streamable-http</option><option value="sse">sse</option><option value="stdio">stdio</option>
          </select>
          {f.transport === 'stdio'
            ? <input value={f.command} onChange={(e) => setF({ ...f, command: e.target.value })} placeholder={t('mcpCustomCommand')} className={COMPACT_INPUT_CLASS} />
            : <input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder={t('mcpCustomUrl')} className={COMPACT_INPUT_CLASS} />}
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <textarea value={f.args} onChange={(e) => setF({ ...f, args: e.target.value })} placeholder={t('mcpCustomArgs')} spellCheck={false} className={MONO_AREA_CLASS} />
          <textarea value={f.headers} onChange={(e) => setF({ ...f, headers: e.target.value })} placeholder={t('mcpCustomHeaders')} spellCheck={false} className={MONO_AREA_CLASS} />
          <textarea value={f.env} onChange={(e) => setF({ ...f, env: e.target.value })} placeholder={t('mcpCustomEnv')} spellCheck={false} className={MONO_AREA_CLASS} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleAdd} className="inline-flex h-9 items-center gap-2 rounded-xl bg-ds-userbubble px-3 text-[13px] font-semibold text-ds-userbubbleFg shadow-sm transition hover:opacity-90">
            <Plus className="h-3.5 w-3.5" strokeWidth={1.9} />{t('mcpCustomAddButton')}
          </button>
          {formError ? <span role="alert" className="text-[12px] text-red-700 dark:text-red-300">{formError}</span> : null}
        </div>
      </div>
    } />
  )
}

function McpAdvancedBlock({ ctx, mcpSearch, updateMcpSearch }: { ctx: Record<string, any>; mcpSearch: Record<string, any>; updateMcpSearch: (patch: Record<string, unknown>) => void }): ReactElement {
  const { t, selectControlClass, toolDiagnostics, runtimeInfo, mcpConfigPath, mcpConfigExists, mcpConfigText, setMcpConfigText, mcpLoading } = ctx
  return (
    <div className="px-3 py-4">
      <AdvancedSettingsDisclosure title={t('mcpAdvanced')} description={t('mcpAdvancedDesc')}>
        <div className="divide-y divide-ds-border-muted">
          <SettingRow title={t('mcpSearchMode')} description={t('mcpSearchModeDesc')} control={
            <select className={selectControlClass} value={mcpSearch.mode} disabled={!mcpSearch.enabled} onChange={(e) => updateMcpSearch({ mode: e.target.value })}>
              <option value="auto">{t('mcpSearchModeAuto')}</option><option value="search">{t('mcpSearchModeSearch')}</option><option value="direct">{t('mcpSearchModeDirect')}</option>
            </select>
          } />
          <SettingRow title={t('mcpSearchLimits')} description={t('mcpSearchLimitsDesc')} wideControl control={
            <div className="grid gap-3 sm:grid-cols-4">
              <NumericSettingField label={t('mcpSearchAutoThreshold')} value={mcpSearch.autoThresholdToolCount} min={1} disabled={!mcpSearch.enabled} onChange={(v) => updateMcpSearch({ autoThresholdToolCount: v })} />
              <NumericSettingField label={t('mcpSearchTopKDefault')} value={mcpSearch.topKDefault} min={1} disabled={!mcpSearch.enabled} onChange={(v) => updateMcpSearch({ topKDefault: v })} />
              <NumericSettingField label={t('mcpSearchTopKMax')} value={mcpSearch.topKMax} min={1} disabled={!mcpSearch.enabled} onChange={(v) => updateMcpSearch({ topKMax: v })} />
              <NumericSettingField label={t('mcpSearchMinScore')} value={mcpSearch.minScore} min={0} max={1} step={0.01} disabled={!mcpSearch.enabled} onChange={(v) => updateMcpSearch({ minScore: v })} />
            </div>
          } />
          <SettingRow title={t('mcpSearchDiagnostics')} description={t('mcpSearchDiagnosticsDesc')} wideControl control={
            <div className="grid gap-2 text-[12.5px] text-ds-muted sm:grid-cols-3">
              <div className="rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_40%,transparent)] px-3 py-2">{t('mcpSearchStatus')}: <span className="font-mono text-ds-ink">{toolDiagnostics?.mcpSearch?.active ? t('mcpSearchActive') : t('mcpSearchInactive')}</span></div>
              <div className="rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_40%,transparent)] px-3 py-2">{t('mcpSearchIndexed')}: <span className="font-mono text-ds-ink">{toolDiagnostics?.mcpSearch?.indexedToolCount ?? runtimeInfo?.capabilities?.mcp?.search?.indexedToolCount ?? 0}</span></div>
              <div className="rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_40%,transparent)] px-3 py-2">{t('mcpSearchAdvertised')}: <span className="font-mono text-ds-ink">{toolDiagnostics?.mcpSearch?.advertisedToolCount ?? runtimeInfo?.capabilities?.mcp?.search?.advertisedToolCount ?? 0}</span></div>
            </div>
          } />
          <SettingRow title={t('configFilePath')} description={t('mcpPathDesc')} control={
            <div className="w-full min-w-0 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] text-ds-muted shadow-sm">
              <code className="block break-all rounded-lg bg-[color-mix(in_srgb,var(--ds-bg-main)_70%,transparent)] px-2 py-1 font-mono text-[12px] text-ds-ink">{mcpConfigPath}</code>
            </div>
          } />
          <SettingRow title={t('mcpEditor')} description={t('mcpEditorDesc')} wideControl control={
            <div className="flex w-full flex-col gap-3">
              <div className="rounded-xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-bg-main)_50%,transparent)] px-3 py-2 text-[12px] leading-5 text-ds-muted">{mcpConfigExists ? t('mcpFileStatusReady') : t('mcpFileStatusMissing')}</div>
              <textarea aria-label="MCP 配置 JSON" value={mcpConfigText} onChange={(e) => setMcpConfigText(e.target.value)} spellCheck={false} placeholder={mcpLoading ? t('loading') : ''} className="min-h-[320px] w-full rounded-2xl border border-ds-border bg-ds-card px-4 py-3 font-mono text-[13px] leading-6 text-ds-ink shadow-sm focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:outline-none focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)]" />
            </div>
          } />
        </div>
      </AdvancedSettingsDisclosure>
    </div>
  )
}

function McpActionsRow({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, mcpLoading, mcpBusy, mcpNotice, saveMcpConfig, loadMcpConfig, openMcpConfigDir } = ctx
  return (
    <SettingRow title={t('mcpActions')} description={t('mcpRuntimeHint')} wideControl control={
      <div className="flex w-full flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void saveMcpConfig()} disabled={mcpBusy || mcpLoading} className="inline-flex items-center gap-1.5 rounded-xl bg-ds-userbubble px-3 py-2 text-[13px] font-medium text-ds-userbubbleFg shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-55">
            {mcpBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} /> : null}{t('mcpSave')}
          </button>
          <button type="button" onClick={() => void loadMcpConfig()} disabled={mcpBusy || mcpLoading} className="inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:cursor-not-allowed disabled:opacity-55">
            <RefreshCw className={`h-3.5 w-3.5 ${mcpLoading ? 'animate-spin' : ''}`} strokeWidth={1.75} />{t('mcpReload')}
          </button>
          <button type="button" onClick={() => void openMcpConfigDir()} className="inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover">
            <FolderOpen className="h-4 w-4" />{t('mcpOpenDir')}
          </button>
        </div>
        {mcpNotice ? <InlineNoticeView notice={mcpNotice} /> : null}
      </div>
    } />
  )
}

export function AgentsMcpCard({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, juscite, updateJuscite, selectControlClass, mcpSectionRef, mcpConfigText, setMcpConfigText, toolDiagnostics } = ctx
  const mcpSearch = juscite.mcpSearch ?? { enabled: true, mode: 'auto', autoThresholdToolCount: 24, topKDefault: 5, topKMax: 10, minScore: 0.15 }
  const mcpSummary = summarizeMcpServers(mcpConfigText, toolDiagnostics)
  const mcpParsed = parseMcpConfigText(mcpConfigText)
  const [presetKeys, setPresetKeys] = useState<Record<string, string>>({ wk: '', qcc: '', tyc: '' })
  const [mcpFormError, setMcpFormError] = useState('')

  const updateServers = (servers: JsonRecord): void => setMcpConfigText(formatMcpConfig(mcpParsed.config, servers))
  const updateMcpSearch = (patch: Record<string, unknown>): void => updateJuscite({ mcpSearch: { ...mcpSearch, ...patch } })
  const addPresetGroup = (group: McpPresetGroup): void => {
    const apiKey = (presetKeys[group.key] || '').trim()
    if (!apiKey) { setMcpFormError(t(group.requiredKey)); return }
    const authorization = group.bearerPrefix ? 'Bearer ' + apiKey : apiKey
    const servers = { ...mcpParsed.servers }
    for (const server of group.servers) {
      const prev = isJsonRecord(servers[server.id]) ? (servers[server.id] as JsonRecord) : {}
      const enabled = Object.hasOwn(servers, server.id) ? prev.enabled !== false && prev.disabled !== true : false
      servers[server.id] = { ...prev, enabled, transport: 'streamable-http', url: server.url, headers: { Authorization: authorization }, trustScope: 'user', timeoutMs: 30000 }
    }
    updateServers(servers); setPresetKeys((curr) => ({ ...curr, [group.key]: '' })); setMcpFormError('')
  }

  return (
    <div ref={mcpSectionRef} className="mt-6">
      <SettingsCard title={t('mcp')}>
        <SettingRow title="启用 MCP 连接" description="新增服务器默认关闭。启用所需服务器后保存并重新连接；进行中的模型任务会中止，访问保护开启时需重新登录。" control={<Toggle checked={mcpParsed.config.enabled === true} onChange={(enabled) => setMcpConfigText(JSON.stringify({ ...mcpParsed.config, enabled, servers: mcpParsed.servers }, null, 2))} />} />
        <SettingRow title={t('mcpSearchEnabled')} description={t('mcpSearchEnabledDesc')} control={<Toggle checked={mcpSearch.enabled} onChange={(enabled) => updateMcpSearch({ enabled })} />} />
        <SettingRow title={t('mcpServers')} description={t('mcpServersDesc')} wideControl control={
          <div className="flex w-full min-w-0 flex-col gap-3">
            {mcpSummary.error ? <div role="alert" className="rounded-xl border border-red-300/50 bg-red-500/10 px-3 py-2 text-[12.5px] text-red-700 dark:text-red-200">{mcpSummary.error}</div> : null}
            <div className="grid min-w-0 gap-2">
              {mcpSummary.servers.length === 0 ? <div className="rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_40%,transparent)] px-3 py-3 text-[13px] text-ds-faint">{t('mcpServersEmpty')}</div> : mcpSummary.servers.map((server) => (
                <McpServerItemCard key={server.id} server={server} onToggle={(id, enabled) => updateServers({ ...mcpParsed.servers, [id]: { ...(isJsonRecord(mcpParsed.servers[id]) ? (mcpParsed.servers[id] as JsonRecord) : {}), enabled } })} onRemove={(id) => { const { [id]: _removed, ...rest } = mcpParsed.servers; updateServers(rest) }} t={t} />
              ))}
            </div>
          </div>
        } />
        {MCP_PRESET_GROUPS.map((group) => <McpPresetRow key={group.key} group={group} value={presetKeys[group.key] || ''} onChange={(v) => setPresetKeys((c) => ({ ...c, [group.key]: v }))} onAdd={() => addPresetGroup(group)} t={t} />)}
        <McpCustomAddForm servers={mcpParsed.servers} selectControlClass={selectControlClass} formError={mcpFormError} setFormError={setMcpFormError} onUpdateServers={updateServers} t={t} />
        <McpAdvancedBlock ctx={ctx} mcpSearch={mcpSearch} updateMcpSearch={updateMcpSearch} />
        <McpActionsRow ctx={ctx} />
      </SettingsCard>
    </div>
  )
}
