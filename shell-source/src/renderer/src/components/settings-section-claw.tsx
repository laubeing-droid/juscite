import type { ReactElement } from 'react'
import { CLAW_MODEL_IDS, type AppSettingsPatch, type AppSettingsV1, type ClawImAgentProfileV1, type ClawImChannelV1, type ClawModel } from '@shared/app-settings'
import { SettingsCard, SettingRow, Toggle } from './settings-controls'

type ClawSettingsContext = {
  t: (key: string, values?: Record<string, unknown>) => string; form: AppSettingsV1
  update: (partial: AppSettingsPatch) => void; selectControlClass: string
  pickClawWorkspace: () => Promise<void>; resetClawWorkspaceToDefault: () => void; clawWorkspacePickerError: string | null
}

const PROVIDER_LABELS: Record<string, string> = { weixin: 'WeChat', qq: 'QQ', dingtalk: 'DingTalk', wecom: 'WeCom' }
const PROFILE_FIELDS: Array<{ key: keyof ClawImAgentProfileV1; labelKey: string; placeholderKey: string; rows: number }> = [
  { key: 'description', labelKey: 'clawManageAgentDescription', placeholderKey: 'clawManageAgentDescriptionPlaceholder', rows: 2 },
  { key: 'identity', labelKey: 'clawManageAgentIdentity', placeholderKey: 'clawManageAgentIdentityPlaceholder', rows: 4 },
  { key: 'personality', labelKey: 'clawManageAgentPersonality', placeholderKey: 'clawManageAgentPersonalityPlaceholder', rows: 3 },
  { key: 'userContext', labelKey: 'clawManageAgentUserContext', placeholderKey: 'clawManageAgentUserContextPlaceholder', rows: 3 },
  { key: 'replyRules', labelKey: 'clawManageAgentReplyRules', placeholderKey: 'clawManageAgentReplyRulesPlaceholder', rows: 4 }
]

const textInputClass = (extra = ''): string =>
  `w-full rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[14px] text-ds-ink shadow-sm focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:outline-none focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)] ${extra}`
const updateChannel = (form: AppSettingsV1, update: (p: AppSettingsPatch) => void, channelId: string, patch: Partial<ClawImChannelV1>): void => {
  const now = new Date().toISOString()
  update({ claw: { channels: form.claw.channels.map((c) => (c.id === channelId ? { ...c, ...patch, updatedAt: now } : c)) } })
}
const updateChannelProfile = (form: AppSettingsV1, update: (p: AppSettingsPatch) => void, channel: ClawImChannelV1, patch: Partial<ClawImAgentProfileV1>): void => {
  const nextProfile = { ...channel.agentProfile, ...patch }
  updateChannel(form, update, channel.id, { label: nextProfile.name.trim() || channel.label, agentProfile: nextProfile })
}

function QqMarkdownFields({ channel, form, update, t }: { channel: ClawImChannelV1; form: AppSettingsV1; update: (p: AppSettingsPatch) => void; t: (k: string, v?: Record<string, unknown>) => string }): ReactElement | null {
  if (channel.platformCredential?.kind !== 'qq') return null
  const cred = channel.platformCredential
  const patchQq = (patch: { markdownTemplateId?: string; markdownTemplateKey?: string }) => updateChannel(form, update, channel.id, { platformCredential: { ...cred, ...patch } })
  return (
    <div className="rounded-xl border border-ds-border bg-ds-card p-3 md:col-span-2">
      <div className="text-[12px] font-semibold text-ds-muted">{t('clawQqMarkdownTitle')}</div>
      <p className="mt-1 text-[12px] leading-5 text-ds-faint">{t('clawQqMarkdownDescription')}</p>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <label className="block min-w-0"><span className="mb-1.5 block text-[12px] font-semibold text-ds-muted">{t('clawQqMarkdownTemplateId')}</span><input className={textInputClass()} value={cred.markdownTemplateId ?? ''} onChange={(e) => patchQq({ markdownTemplateId: e.target.value })} placeholder={t('clawQqMarkdownTemplateIdPlaceholder')} /></label>
        <label className="block min-w-0"><span className="mb-1.5 block text-[12px] font-semibold text-ds-muted">{t('clawQqMarkdownTemplateKey')}</span><input className={textInputClass()} value={cred.markdownTemplateKey ?? 'content'} onChange={(e) => patchQq({ markdownTemplateKey: e.target.value })} placeholder="content" /></label>
      </div>
      <p className="mt-2 text-[11px] leading-5 text-ds-faint">{t('clawQqMarkdownTemplateHint', { template: '{{.content}}' })}</p>
    </div>
  )
}

function ClawChannelCard({ channel, form, update, selectControlClass, t }: {
  channel: ClawImChannelV1; form: AppSettingsV1; update: (p: AppSettingsPatch) => void; selectControlClass: string; t: (k: string, v?: Record<string, unknown>) => string
}): ReactElement {
  const workspace = channel.workspaceRoot.trim() || form.claw.im.workspaceRoot.trim() || form.workspaceRoot
  return (
    <div className="px-3 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="truncate text-[14px] font-semibold text-ds-ink">{channel.agentProfile.name.trim() || channel.label}</div>
          <div className="mt-1 text-[12px] text-ds-faint">{t('clawManageAgentMeta', { provider: PROVIDER_LABELS[channel.provider] ?? 'Feishu / Lark', model: channel.model, workspace })}</div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-[12px] font-medium text-ds-muted">{channel.enabled ? t('clawManageAgentEnabled') : t('clawManageAgentDisabled')}</span>
          <Toggle checked={channel.enabled} onChange={(v) => updateChannel(form, update, channel.id, { enabled: v })} />
        </div>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="block min-w-0"><span className="mb-1.5 block text-[12px] font-semibold text-ds-muted">{t('clawManageAgentName')}</span><input className={textInputClass()} value={channel.agentProfile.name} onChange={(e) => updateChannelProfile(form, update, channel, { name: e.target.value })} placeholder={t('clawManageAgentNamePlaceholder')} /></label>
        <label className="block min-w-0"><span className="mb-1.5 block text-[12px] font-semibold text-ds-muted">{t('clawModel')}</span><select className={selectControlClass} value={channel.model} onChange={(e) => updateChannel(form, update, channel.id, { model: e.target.value as ClawModel })}>{CLAW_MODEL_IDS.map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
        <label className="block min-w-0 md:col-span-2"><span className="mb-1.5 block text-[12px] font-semibold text-ds-muted">{t('clawWorkspaceOverride')}</span><input className={textInputClass()} value={channel.workspaceRoot} onChange={(e) => updateChannel(form, update, channel.id, { workspaceRoot: e.target.value })} placeholder={t('clawWorkspaceInherit', { path: form.claw.im.workspaceRoot.trim() || form.workspaceRoot })} /></label>
        <QqMarkdownFields channel={channel} form={form} update={update} t={t} />
      </div>
      <div className="mt-4 grid gap-3">
        {PROFILE_FIELDS.map((f) => (
          <label key={f.key} className="block min-w-0"><span className="mb-1.5 block text-[12px] font-semibold text-ds-muted">{t(f.labelKey)}</span><textarea className={textInputClass('resize-y leading-5')} rows={f.rows} value={channel.agentProfile[f.key]} onChange={(e) => updateChannelProfile(form, update, channel, { [f.key]: e.target.value })} placeholder={t(f.placeholderKey)} /></label>
        ))}
      </div>
    </div>
  )
}

export function ClawSettingsSection({ ctx }: { ctx: ClawSettingsContext }): ReactElement {
  const { t, form, update, selectControlClass, pickClawWorkspace, resetClawWorkspaceToDefault, clawWorkspacePickerError } = ctx
  return (
    <>
      <SettingsCard title={t('clawRuntime')}>
        <SettingRow title={t('clawEnabled')} description={t('clawEnabledDesc')} control={<Toggle checked={form.claw.enabled} onChange={(v) => update({ claw: { enabled: v } })} />} />
        <SettingRow
          title={t('clawDefaultWorkspace')} description={t('clawDefaultWorkspaceDesc')}
          control={(
            <div className="w-full min-w-[200px] md:max-w-xl">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input className={textInputClass()} value={form.claw.im.workspaceRoot} onChange={(e) => update({ claw: { im: { workspaceRoot: e.target.value } } })} placeholder={t('clawDefaultWorkspacePlaceholder', { path: form.workspaceRoot })} />
                <button type="button" onClick={resetClawWorkspaceToDefault} className="shrink-0 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover">{t('clawDefaultWorkspaceReset')}</button>
                <button type="button" onClick={() => void pickClawWorkspace()} className="shrink-0 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover">{t('browse')}</button>
              </div>
              {clawWorkspacePickerError ? <p className="mt-2 text-[13px] leading-5 text-amber-700 dark:text-amber-300">{clawWorkspacePickerError}</p> : null}
            </div>
          )}
        />
      </SettingsCard>
      <SettingsCard title={t('clawManageAgents')} className="mt-6">
        {!form.claw.channels.length ? <div className="px-3 py-4 text-[13px] leading-6 text-ds-muted">{t('clawManageAgentsEmpty')}</div>
          : form.claw.channels.map((ch) => <ClawChannelCard key={ch.id} channel={ch} form={form} update={update} selectControlClass={selectControlClass} t={t} />)}
      </SettingsCard>
    </>
  )
}
