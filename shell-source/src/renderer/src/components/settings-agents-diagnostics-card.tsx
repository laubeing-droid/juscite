import type { ReactElement } from 'react'
import type { ApprovalPolicy } from '@shared/app-settings'
import type { SkillRootId } from '../lib/skill-root-preference'
import { FolderOpen, RefreshCw, Settings } from 'lucide-react'
import { InlineNoticeView, SettingsCard, SettingRow, Toggle } from './settings-controls'
import { AdvancedSettingsDisclosure, statusPill } from './settings-agents-helpers'

const DIAG_TILE_CLASS =
  'rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_40%,transparent)] px-3 py-2'

function RuntimeCapabilitiesRow({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, runtimeInfo, runtimeDiagnosticsBusy, runtimeDiagnosticsNotice, refreshJusciteDiagnostics } = ctx
  const capabilities = [
    ['MCP', runtimeInfo?.capabilities?.mcp?.status], ['Web', runtimeInfo?.capabilities?.web?.status],
    ['Skills', runtimeInfo?.capabilities?.skills?.status], ['Subagents', runtimeInfo?.capabilities?.subagents?.status],
    ['Files', runtimeInfo?.capabilities?.attachments?.status], ['Memory', runtimeInfo?.capabilities?.memory?.status]
  ] as const
  return (
    <SettingRow title={t('jusciteRuntimeCapabilities')} description={t('jusciteRuntimeCapabilitiesDesc')} wideControl control={
      <div className="flex w-full flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          {capabilities.map(([label, status]) => (
            <span key={label} className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] font-semibold ${statusPill(status as string | undefined)}`}>
              {label}<span className="font-mono text-[11px] opacity-75">{status || 'unknown'}</span>
            </span>
          ))}
        </div>
        <div className="grid gap-2 text-[12.5px] text-ds-muted sm:grid-cols-2">
          <div className={DIAG_TILE_CLASS}>{t('jusciteRuntimeModel')}: <span className="font-mono text-ds-ink">{runtimeInfo?.capabilities?.model?.id ?? 'unknown'}</span></div>
          <div className={DIAG_TILE_CLASS}>{t('jusciteRuntimePid')}: <span className="font-mono text-ds-ink">{runtimeInfo?.pid ?? 'unknown'}</span></div>
          <div className={DIAG_TILE_CLASS}>MCP: <span className="font-mono text-ds-ink">{runtimeInfo?.capabilities?.mcp?.connectedServers ?? 0}/{runtimeInfo?.capabilities?.mcp?.configuredServers ?? 0}</span></div>
          <div className={DIAG_TILE_CLASS}>Web: <span className="font-mono text-ds-ink">{runtimeInfo?.capabilities?.web?.provider ?? 'none'}</span></div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void refreshJusciteDiagnostics()} disabled={runtimeDiagnosticsBusy} className="inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:cursor-not-allowed disabled:opacity-55">
            <RefreshCw className={`h-3.5 w-3.5 ${runtimeDiagnosticsBusy ? 'animate-spin' : ''}`} strokeWidth={1.75} />{t('jusciteDiagnosticsRefresh')}
          </button>
          {runtimeDiagnosticsNotice ? <InlineNoticeView notice={runtimeDiagnosticsNotice} /> : null}
        </div>
      </div>
    } />
  )
}

export function AgentsDiagnosticsCard({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, toolDiagnostics, memoryRecords, openMemorySettings } = ctx
  return (
    <div className="mt-6">
      <SettingsCard title={t('jusciteDiagnostics')}>
        <div className="px-3 py-4">
          <AdvancedSettingsDisclosure title={t('jusciteDiagnosticsAdvanced')} description={t('jusciteDiagnosticsAdvancedDesc')}>
            <div className="divide-y divide-ds-border-muted">
              <RuntimeCapabilitiesRow ctx={ctx} />
              <SettingRow title={t('jusciteToolDiagnostics')} description={t('jusciteToolDiagnosticsDesc')} wideControl control={
                <div className="grid gap-2 text-[12.5px] text-ds-muted sm:grid-cols-2">
                  <div className={DIAG_TILE_CLASS}>{t('jusciteDiagnosticsProviders')}: <span className="font-mono text-ds-ink">{toolDiagnostics?.providers?.length ?? 0}</span></div>
                  <div className={DIAG_TILE_CLASS}>{t('jusciteDiagnosticsMcpServers')}: <span className="font-mono text-ds-ink">{toolDiagnostics?.mcpServers?.length ?? 0}</span></div>
                  <div className={DIAG_TILE_CLASS}>{t('jusciteDiagnosticsSkills')}: <span className="font-mono text-ds-ink">{toolDiagnostics?.skills?.skills?.length ?? 0}</span></div>
                  <div className={DIAG_TILE_CLASS}>{t('jusciteDiagnosticsAttachments')}: <span className="font-mono text-ds-ink">{toolDiagnostics?.attachments?.count ?? 0}</span></div>
                </div>
              } />
              <SettingRow title={t('jusciteMemoryRecords')} description={t('jusciteMemoryRecordsDesc')} wideControl control={
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_40%,transparent)] px-3 py-3">
                  <div>
                    <div className="text-[14px] font-semibold text-ds-ink">{t('jusciteMemoryActiveCount', { count: toolDiagnostics?.memory?.activeCount ?? memoryRecords.filter((m: any) => !m.disabledAt).length })}</div>
                    <div className="mt-1 text-[12px] text-ds-muted">{t('jusciteMemoryTrashCount', { count: toolDiagnostics?.memory?.tombstoneCount ?? 0 })}</div>
                  </div>
                  <button type="button" onClick={openMemorySettings} className="inline-flex min-h-8 items-center rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover">{t('jusciteMemoryManage')}</button>
                </div>
              } />
            </div>
          </AdvancedSettingsDisclosure>
        </div>
      </SettingsCard>
    </div>
  )
}

export function AgentsSkillsCard({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, tCommon, form, update, selectControlClass, skillSectionRef, selectedSkillRoot, skillRootOptions, skillRootId, setSkillRootId, skillNotice, openSkillRoot, openPlugins, splitSettingsList, listSettingsText } = ctx
  return (
    <div ref={skillSectionRef} className="mt-6">
      <SettingsCard title={t('skill')}>
        <SettingRow title={t('skillsLocation')} description={t('skillsLocationDesc')} control={
          <select className={selectControlClass} value={selectedSkillRoot?.id ?? skillRootId} onChange={(e) => setSkillRootId(e.target.value as SkillRootId)}>
            {skillRootOptions.map((option: any) => (
              <option key={option.id} value={option.id} disabled={!option.available}>
                {option.available ? option.label : `${option.label} · ${tCommon('pluginSkillRootNeedsWorkspace')}`}
              </option>
            ))}
          </select>
        } />
        <SettingRow title={t('skillsPath')} description={t('skillsPathDesc')} control={
          <div className="w-full min-w-0 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] text-ds-muted shadow-sm">
            <code className="block break-all rounded-lg bg-[color-mix(in_srgb,var(--ds-bg-main)_70%,transparent)] px-2 py-1 font-mono text-[12px] text-ds-ink">
              {selectedSkillRoot?.path || t('skillsRootUnavailable')}
            </code>
          </div>
        } />
        <SettingRow title={t('skillsScanDirs')} description={t('skillsScanDirsDesc')} wideControl control={
          <textarea
            value={listSettingsText(form.claw.skills.extraDirs)}
            onChange={(e) => update({ claw: { skills: { extraDirs: splitSettingsList(e.target.value) } } })}
            spellCheck={false}
            placeholder={selectedSkillRoot?.path || '~/.agents/skills'}
            className="min-h-24 w-full rounded-2xl border border-ds-border bg-ds-card px-4 py-3 font-mono text-[13px] leading-6 text-ds-ink shadow-sm focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:outline-none focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)]"
          />
        } />
        <SettingRow title={t('skillsActions')} description={t('skillsActionsDesc')} wideControl control={
          <div className="flex w-full flex-col gap-3">
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void openSkillRoot()} className="inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover">
                <FolderOpen className="h-4 w-4" />{t('skillsOpenRoot')}
              </button>
              <button type="button" onClick={() => openPlugins()} className="inline-flex items-center gap-1.5 rounded-xl bg-ds-userbubble px-3 py-2 text-[13px] font-medium text-ds-userbubbleFg shadow-sm transition hover:opacity-90">
                <Settings className="h-4 w-4" />{t('skillsOpenPlugins')}
              </button>
            </div>
            {skillNotice ? <InlineNoticeView notice={skillNotice} /> : null}
          </div>
        } />
      </SettingsCard>
    </div>
  )
}

export function AgentsPermissionsCard({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, juscite, updateJuscite, selectControlClass, permissionsSectionRef } = ctx
  return (
    <div ref={permissionsSectionRef} className="mt-6">
      <SettingsCard title={t('permissions')}>
        <SettingRow title={t('approvalPolicy')} description={t('approvalPolicyDesc')} control={
          <select className={selectControlClass} value={juscite.approvalPolicy} onChange={(e) => updateJuscite({ approvalPolicy: e.target.value as ApprovalPolicy })}>
            <option value="auto">{t('approvalAuto')}</option>
            <option value="on-request">{t('approvalOnRequest')}</option>
            <option value="untrusted">{t('approvalUntrusted')}</option>
            <option value="suggest">{t('approvalSuggest')}</option>
            <option value="never">{t('approvalNever')}</option>
          </select>
        } />
        <SettingRow title={t('restrictFileAccessToWorkspace')} description={t('restrictFileAccessToWorkspaceDesc')} control={
          <Toggle checked={juscite.restrictFileAccessToWorkspace === true} onChange={(v) => updateJuscite({ restrictFileAccessToWorkspace: v, sandboxMode: v ? 'workspace-write' : 'danger-full-access' })} />
        } />
      </SettingsCard>
    </div>
  )
}
