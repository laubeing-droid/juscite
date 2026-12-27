import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type { ApprovalPolicy, AppSettingsV1, SandboxMode } from '@shared/app-settings'
import type { DiagnosticProfileResult, DiagnosticSummary } from '@shared/diagnostics-contract'
import {
  BUILTIN_MODEL_PROVIDER_PRESETS,
  DEFAULT_WRITE_INLINE_COMPLETION_BASE_URL,
  DEFAULT_WRITE_INLINE_COMPLETION_MAX_TOKENS,
  DEFAULT_WRITE_INLINE_COMPLETION_MODEL,
  DEFAULT_WRITE_INLINE_LONG_COMPLETION_MAX_TOKENS,
  DEFAULT_JUSCITE_DATA_DIR,
  DEFAULT_MODEL_PROVIDER_ID,
  WRITE_INLINE_COMPLETION_MODEL_IDS,
  getBuiltinModelProviderPreset,
  getModelProviderProfile,
  isJusciteRuntimeInsecure,
  jusciteSettingsPatch
} from '@shared/app-settings'
import type { SkillRootId } from '../lib/skill-root-preference'
import { Check, FolderOpen, Loader2, PencilLine, RefreshCw, Settings, ShieldCheck, X } from 'lucide-react'
import {
  InlineNoticeView,
  SecretInput,
  SectionJumpButton,
  SettingsCard,
  SettingRow,
  Toggle
} from './settings-controls'
import { ModelListPicker } from './settings-model-list-picker'

type SettingsT = (key: string, values?: Record<string, unknown>) => string

/**
 * #97 全局离线开关（2026-11-24，跑路版 A26 交互正本：面板第一页的专门离线开关）。
 * 状态真源 = runtime M21 出站闸模块库（airplane:get/set IPC 代理既有
 * /v1/juscite.airplane.gate/state 路由，壳零第二份持久化——DSH 半成品的
 * localStorage 路线不重蹈）。闸 on = 运行时全出站具名拒绝（policy_blocked）；
 * off = 恢复放行；持久化在 runtime，重启保持。内核 provider 自有网络通道
 * （模型对话）不经此闸——具名边界如实标注在文案里，不冒充全断网。
 */
export function AirplaneModeCard({ t }: { t: SettingsT }): ReactElement {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      if (typeof window.dsGui?.getAirplaneState !== 'function') {
        if (!cancelled) setError(t('airplaneModeBridgeMissing'))
        return
      }
      try {
        const res = await window.dsGui.getAirplaneState()
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const state = JSON.parse(res.body) as { enabled: boolean }
        if (typeof state.enabled !== 'boolean') throw new Error('隐私保护状态回执缺少 enabled，状态未知。')
        if (!cancelled) {
          setEnabled(state.enabled)
          setError(null)
        }
      } catch (e) {
        if (!cancelled) setError(t('airplaneModeLoadFailed', { message: e instanceof Error ? e.message : String(e) }))
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [t])

  const toggle = async (next: boolean): Promise<void> => {
    if (typeof window.dsGui?.setAirplaneState !== 'function' || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await window.dsGui.setAirplaneState({ enabled: next })
      let state: { enabled: boolean }
      try {
        state = JSON.parse(res.body) as { enabled: boolean }
      } catch {
        throw new Error('隐私保护回执无法读取，未确认切换成功。')
      }
      if (!res.ok) {
        // 具名拒绝透传（runtime policy_blocked 等错误信封），不静默假成功。
        throw new Error(String((state as { message?: string }).message ?? `HTTP ${res.status}`))
      }
      if (typeof state.enabled !== 'boolean') throw new Error('隐私保护状态未知，未确认切换成功。')
      setEnabled(state.enabled)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsCard title="联网隐私保护">
      <SettingRow
        title="联网隐私保护"
        description="开启后暂停当前已接线的联网模型、MCP 和工具出站。第三方独立进程与系统其他软件不在此开关的全物理断网承诺内；状态无法读取时请勿认为已经允许联网。"
        control={
          <span data-97-airplane-toggle>
            <Toggle
              checked={enabled === true}
              disabled={enabled === null || busy}
              onChange={(v) => void toggle(v)}
            />
          </span>
        }
      />
      <div className="mt-1 flex min-w-0 flex-col gap-1 px-1">
        {enabled !== null && !error ? (
          <p className="text-[12.5px] text-ds-muted">{enabled ? '已开启：当前接线出站暂停' : '已关闭：当前接线允许按需出站'}</p>
        ) : null}
        {error ? <p className="text-[12px] text-red-700 dark:text-red-300">{error}</p> : null}
      </div>
    </SettingsCard>
  )
}

export function GeneralSettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const {
    t,
    tCommon,
    form,
    provider,
    juscite,
    activeApiKey,
    update,
    updateJuscite,
    updateSharedCredential,
    sharedApiKey,
    sharedBaseUrl,
    showApiKey,
    setShowApiKey,
    showRuntimeToken,
    setShowRuntimeToken,
    portError,
    selectControlClass,
    openOnboardingPreview,
    pickWorkspace,
    resetWorkspaceToDefault,
    workspacePickerError,
    
    
    
    
    
    
    
    
    
    
    logPath,
    logDirOpenError,
    setLogDirOpenError,
    pickWriteWorkspace,
    resetWriteWorkspaceToDefault,
    writeWorkspacePickerError,
    writeInlineBaseUrlInherited,
    effectiveWriteInlineBaseUrl,
    writeInlineModelInherited,
    effectiveWriteInlineModel,
    setWriteDebugModalOpen,
    loadWriteDebugEntries,
    scrollToAgentSection,
    agentsSectionRef,
    skillSectionRef,
    mcpSectionRef,
    permissionsSectionRef,
    selectedSkillRoot,
    skillRootOptions,
    skillRootId,
    setSkillRootId,
    skillNotice,
    openSkillRoot,
    openPlugins,
    mcpConfigPath,
    mcpConfigExists,
    mcpConfigText,
    setMcpConfigText,
    mcpLoading,
    mcpBusy,
    mcpNotice,
    saveMcpConfig,
    loadMcpConfig,
    openMcpConfigDir,
    pickClawWorkspace,
    resetClawWorkspaceToDefault,
    clawWorkspacePickerError,
    splitSettingsList,
    listSettingsText
  } = ctx
  const platform = typeof window !== 'undefined' ? window.dsGui?.platform ?? '' : ''
  const openAtLoginSupported = platform === 'win32' || platform === 'darwin'
  const startMinimizedSupported = platform === 'win32'
  const desktopBehavior = form.appBehavior

  // 批6-02（issue #16）白名单诊断包三步交互：点导出 → 看清单 → 选位置存 ZIP。
  const [diagModalOpen, setDiagModalOpen] = useState(false)
  const [diagSummary, setDiagSummary] = useState<DiagnosticSummary | null>(null)
  const [diagBusy, setDiagBusy] = useState(false)
  const [diagCollecting, setDiagCollecting] = useState(false)
  const [diagError, setDiagError] = useState<string | null>(null)
  const [diagSavedPath, setDiagSavedPath] = useState<string | null>(null)
  const [diagTextCanceled, setDiagTextCanceled] = useState(false)
  const [profileBusy, setProfileBusy] = useState(false)
  const [profileResult, setProfileResult] = useState<DiagnosticProfileResult | null>(null)
  const profileActive = useRef(false)

  useEffect(() => () => {
    if (profileActive.current) void window.dsGui.sampleDiagnosticCpu('cancel').catch(() => undefined)
  }, [])

  const sampleProfile = async (): Promise<void> => {
    if (profileActive.current) return
    profileActive.current = true
    setProfileBusy(true)
    setProfileResult(null)
    try {
      setProfileResult(await window.dsGui.sampleDiagnosticCpu('start'))
    } catch {
      setProfileResult({ ok: false, code: 'profile_unavailable' })
    } finally {
      profileActive.current = false
      setProfileBusy(false)
    }
  }

  // #199（P2）：点击即开弹层——collectDiagnostics 慢（健康探针链路负载下可达几十
  // 秒）或失败时反馈都落在弹层内（fixed 覆盖层），不再依赖「通用与高级设置」折叠
  // details 是否展开；失败具名错误走弹层页脚既有 diagError 回执位。
  const openDiagModal = async (): Promise<void> => {
    setDiagError(null)
    setDiagSavedPath(null)
    setDiagSummary(null)
    setDiagCollecting(true)
    setDiagModalOpen(true)
    try {
      const summary = await window.dsGui.collectDiagnostics()
      setDiagSummary(summary)
    } catch (e) {
      setDiagError(e instanceof Error ? e.message : String(e))
    } finally {
      setDiagCollecting(false)
    }
  }

  const exportDiagBundle = async (): Promise<void> => {
    setDiagError(null)
    setDiagTextCanceled(false)
    setDiagBusy(true)
    try {
      const result = await window.dsGui.exportDiagnostics()
      if (result.ok) {
        setDiagSavedPath(result.path)
        // 批9-02（issue #92）预览=保存同源：保存成功后用导出那次 collect 的同一份
        // summary 刷新清单页——屏幕上每条固定说明 == ZIP 内 diagnostic-summary.json。
        setDiagSummary(result.summary)
      } else if (!('canceled' in result && result.canceled)) {
        setDiagError(('message' in result ? result.message : null) ?? 'Unknown error')
      }
    } catch (e) {
      setDiagError(e instanceof Error ? e.message : String(e))
    } finally {
      setDiagBusy(false)
    }
  }

  const saveDiagText = async (): Promise<void> => {
    if (diagBusy || typeof window.dsGui?.saveDiagnosticsText !== 'function') return
    setDiagError(null)
    setDiagSavedPath(null)
    setDiagTextCanceled(false)
    setDiagBusy(true)
    try {
      const result = await window.dsGui.saveDiagnosticsText()
      if (result.saved) {
        setDiagSavedPath(result.path)
        setDiagSummary(result.summary)
      } else if ('canceled' in result && result.canceled) {
        setDiagTextCanceled(true)
      } else {
        setDiagError(('message' in result ? result.message : null) ?? 'Unknown error')
      }
    } catch (e) {
      setDiagError(e instanceof Error ? e.message : String(e))
    } finally {
      setDiagBusy(false)
    }
  }

  return (
            <>
              {/* #97 全局离线开关：设置首屏第一卡（跑路版 A26「面板第一页的专门
                  离线开关」位置口径），票面 DoD2「设置页首屏可见」。 */}
              {!ctx.hideAppearance && <AirplaneModeCard t={t} />}

              <SettingsCard title={t('sectionGeneral')} className="mt-6">
                <SettingRow
                  title={t('language')}
                  description={t('languageDesc')}
                  control={
                    <select
                      className={selectControlClass}
                      value={form.locale}
                      onChange={(e) => update({ locale: e.target.value as 'en' | 'zh' })}
                    >
                      <option value="en">English</option>
                      <option value="zh">简体中文</option>
                    </select>
                  }
                />
                {!ctx.hideAppearance && <>
                <SettingRow
                  title={t('theme')}
                  description={t('themeDesc')}
                  control={
                    <select
                      className={selectControlClass}
                      value={form.theme}
                      onChange={(e) => update({ theme: e.target.value as AppSettingsV1['theme'] })}
                    >
                      <option value="system">{t('themeSystem')}</option>
                      <option value="light">{t('themeLight')}</option>
                      <option value="dark">{t('themeDark')}</option>
                    </select>
                  }
                />
                </>}
                <SettingRow
                  title={t('onboardingPreview')}
                  description={t('onboardingPreviewDesc')}
                  control={
                    <button
                      type="button"
                      onClick={openOnboardingPreview}
                      className="w-full rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[14px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover"
                    >
                      {t('onboardingPreviewOpen')}
                    </button>
                  }
                />
                {!ctx.hideAppearance && <>
                <SettingRow
                  title={t('fontScale')}
                  description={t('fontScaleDesc')}
                  control={
                    <select
                      className={selectControlClass}
                      value={form.uiFontScale}
                      onChange={(e) =>
                        update({
                          uiFontScale: e.target.value as AppSettingsV1['uiFontScale']
                        })
                      }
                    >
                      <option value="small">{t('fontScaleSmall')}</option>
                      <option value="medium">{t('fontScaleMedium')}</option>
                      <option value="large">{t('fontScaleLarge')}</option>
                    </select>
                  }
                />
                </>}
                <SettingRow
                  title={t('turnCompleteNotification')}
                  description={t('turnCompleteNotificationDesc')}
                  control={
                    <Toggle
                      checked={form.notifications.turnComplete}
                      onChange={(v) => update({ notifications: { turnComplete: v } })}
                    />
                  }
                />
                <SettingRow
                  title={t('workspaceRoot')}
                  description={t('workspaceRootDesc')}
                  control={
                    <div className="w-full min-w-[200px] md:max-w-xl">
                      <div className="flex items-center gap-2">
                        <input
                          className="w-full rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[14px] text-ds-ink shadow-sm focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:outline-none focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)]"
                          value={form.workspaceRoot}
                          onChange={(e) => update({ workspaceRoot: e.target.value })}
                          placeholder={t('workspaceRootPlaceholder')}
                        />
                        <button
                          type="button"
                          onClick={resetWorkspaceToDefault}
                          className="shrink-0 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover"
                        >
                          {t('restoreWorkspaceDefault')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void pickWorkspace()}
                          className="shrink-0 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover"
                        >
                          {t('browse')}
                        </button>
                      </div>
                      {workspacePickerError ? (
                        <p className="mt-2 text-[13px] leading-5 text-amber-700 dark:text-amber-300">
                          {workspacePickerError}
                        </p>
                      ) : null}
                    </div>
                  }
                />
              </SettingsCard>

              <SettingsCard title={t('desktopBehavior')} className="mt-6">
                <SettingRow
                  title={t('desktopOpenAtLogin')}
                  description={
                    openAtLoginSupported
                      ? t('desktopOpenAtLoginDesc')
                      : t('desktopOpenAtLoginUnsupportedDesc')
                  }
                  control={
                    <Toggle
                      checked={desktopBehavior.openAtLogin}
                      disabled={!openAtLoginSupported}
                      onChange={(v) =>
                        update({
                          appBehavior: {
                            openAtLogin: v,
                            startMinimized: v ? desktopBehavior.startMinimized : false
                          }
                        })
                      }
                    />
                  }
                />
                <SettingRow
                  title={t('desktopStartMinimized')}
                  description={
                    desktopBehavior.openAtLogin && startMinimizedSupported
                      ? t('desktopStartMinimizedDesc')
                      : t('desktopStartMinimizedDisabledDesc')
                  }
                  control={
                    <Toggle
                      checked={desktopBehavior.startMinimized}
                      disabled={!desktopBehavior.openAtLogin || !startMinimizedSupported}
                      onChange={(v) => update({ appBehavior: { startMinimized: v } })}
                    />
                  }
                />
                <SettingRow
                  title={t('desktopCloseToTray')}
                  description={t('desktopCloseToTrayDesc')}
                  control={
                    <Toggle
                      checked={desktopBehavior.closeToTray}
                      onChange={(v) => update({ appBehavior: { closeToTray: v } })}
                    />
                  }
                />
              </SettingsCard>

              <SettingsCard title={t('logTitle')} className="mt-6">
                <SettingRow
                  title={t('logEnabled')}
                  description={t('logEnabledDesc')}
                  control={
                    <Toggle
                      checked={form.log.enabled}
                      onChange={(v) => update({ log: { enabled: v } })}
                    />
                  }
                />
                <SettingRow
                  title={t('logRetention')}
                  description={t('logRetentionDesc')}
                  control={
                    <select
                      className={selectControlClass}
                      value={form.log.retentionDays}
                      onChange={(e) =>
                        update({ log: { retentionDays: Number(e.target.value) } })
                      }
                    >
                      <option value={1}>{t('logRetentionOne')}</option>
                      <option value={2}>{t('logRetentionTwo')}</option>
                      <option value={3}>{t('logRetentionThree')}</option>
                      <option value={5}>{t('logRetentionFive')}</option>
                      <option value={7}>{t('logRetentionSeven')}</option>
                    </select>
                  }
                />
                <SettingRow
                  title={t('logDir')}
                  description={t('logDirDesc')}
                  wideControl
                  control={
                    <div className="flex w-full min-w-0 flex-col items-start gap-2">
                      {logPath ? (
                        <code className="block w-full max-w-full break-all rounded-xl bg-[color-mix(in_srgb,var(--ds-bg-main)_70%,transparent)] px-3 py-2 font-mono text-[12px] text-ds-muted shadow-sm">
                          {logPath}
                        </code>
                      ) : (
                        <span className="text-[13px] text-ds-faint">…</span>
                      )}
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-1.5 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:opacity-50"
                        disabled={typeof window.dsGui?.openLogDir !== 'function'}
                        onClick={async () => {
                          if (typeof window.dsGui?.openLogDir !== 'function') return
                          setLogDirOpenError(null)
                          try {
                            const result = await window.dsGui.openLogDir()
                            if (!result.ok) setLogDirOpenError(result.message ?? 'Unknown error')
                          } catch (e) {
                            setLogDirOpenError(e instanceof Error ? e.message : String(e))
                          }
                        }}
                      >
                        <FolderOpen className="h-4 w-4" />
                        {t('logDirOpen')}
                      </button>
                      {logDirOpenError ? (
                        <p className="text-[12px] text-red-700 dark:text-red-300">
                          {logDirOpenError}
                        </p>
                      ) : null}
                    </div>
                  }
                />
                <SettingRow
                  title={t('diagExportTitle')}
                  description={t('diagExportDesc')}
                  wideControl
                  control={
                    <div className="flex w-full min-w-0 flex-col items-start gap-2">
                      <button
                        type="button"
                        data-b6-02-diag-export
                        className="inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-1.5 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:opacity-50"
                        disabled={typeof window.dsGui?.collectDiagnostics !== 'function'}
                        onClick={() => void openDiagModal()}
                      >
                        <ShieldCheck className="h-4 w-4" />
                        {t('diagExportAction')}
                      </button>
                      {diagError ? (
                        <p className="text-[12px] text-red-700 dark:text-red-300">
                          {diagError}
                        </p>
                      ) : null}
                    </div>
                  }
                />
              </SettingsCard>
              {diagModalOpen ? (
                <div className="ds-no-drag fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm">
                  <div className="flex w-[min(560px,94vw)] flex-col overflow-hidden rounded-2xl border border-ds-border bg-ds-card shadow-[0_26px_80px_rgba(15,23,42,0.28)]">
                    <div className="flex min-h-[56px] shrink-0 items-center justify-between gap-3 border-b border-ds-border-muted px-4 py-3">
                      <div className="min-w-0">
                        <h2 className="text-[15px] font-semibold text-ds-ink">{t('diagModalTitle')}</h2>
                        {diagSummary ? (
                          <p className="mt-1 text-[12px] text-ds-muted">
                            {t('diagModalMeta', {
                              version: diagSummary.app.version,
                              platform: diagSummary.system.platform,
                              count: diagSummary.errors.length
                            })}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <div className="min-h-0 overflow-auto px-4 py-3">
                      {/* #199：collect 未落位期间弹层不空白——具名收集态（role=status）；
                          清单正文仍只在 summary 在场时渲染，成功路径逐字节不变。 */}
                      {diagSummary ? <>
                      <p className="text-[12.5px] font-medium text-ds-ink">{t('diagIncludedTitle')}</p>
                      <ul className="mt-1.5 flex flex-col gap-1">
                        {[t('diagItemVersion'), t('diagItemSystem'), t('diagItemErrors'), t('diagItemSanitized')].map((item) => (
                          <li key={item} className="flex items-start gap-1.5 text-[12.5px] text-ds-muted">
                            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" strokeWidth={2} />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                      <ul className="mt-3 text-[12.5px] text-ds-muted">
                        {(['api', 'workspaceDb'] as const).map((key) => {
                          const check = diagSummary.health[key]
                          return <li key={key}>{t(key === 'api' ? 'diagRuntimeHealth' : 'diagWorkspaceHealth')} · {t(`diagHealth_${check.status}`)} · {check.elapsedMs} ms</li>
                        })}
                      </ul>
                      {/* 批9-02（issue #92）：渲染包内实际条目（每条固定说明全文），与
                          ZIP 内 diagnostic-summary.json 同一数据源——所见即所得。 */}
                      <p className="mt-3 text-[12.5px] font-medium text-ds-ink">
                        {t('diagEntriesTitle', { total: diagSummary.errors.length })}
                      </p>
                      {diagSummary.errors.length === 0 ? (
                        <p className="mt-1.5 text-[12.5px] text-ds-muted">{t('diagEntriesEmpty')}</p>
                      ) : (
                        <ul className="mt-1.5 flex flex-col gap-1.5">
                          {diagSummary.errors.map((entry) => (
                            <li
                              key={entry.ts}
                              data-diag-entry
                              className="rounded-lg bg-[color-mix(in_srgb,var(--ds-bg-main)_70%,transparent)] px-2.5 py-1.5 text-[12px] text-ds-muted"
                            >
                              <span className="font-mono">{entry.ts}</span>
                              <span className="ml-1.5">{entry.summary}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className="rounded-xl border border-ds-border px-3 py-1.5 text-[12.5px] disabled:opacity-50"
                          disabled={profileBusy || typeof window.dsGui?.sampleDiagnosticCpu !== 'function'}
                          onClick={() => void sampleProfile()}
                        >{t(profileBusy ? 'diagCpuSampling' : 'diagCpuSample')}</button>
                        {profileBusy && <button
                          type="button"
                          className="rounded-xl border border-ds-border px-3 py-1.5 text-[12.5px]"
                          onClick={() => void window.dsGui.sampleDiagnosticCpu('cancel').catch(() => {
                            setProfileResult({ ok: false, code: 'profile_unavailable' })
                          })}
                        >{t('diagCpuCancel')}</button>}
                      </div>
                      {profileResult?.ok ? (
                        <ul className="mt-1.5 text-[12.5px] text-ds-muted">
                          {profileResult.hotspots.map(({ name, location, percent }) => (
                            <li key={name + ':' + location}>{name} · {location} · {percent}%</li>
                          ))}
                        </ul>
                      ) : profileResult && (
                        <p role="status" className="mt-1.5 text-[12.5px] text-ds-muted">{t(`diagCpu_${profileResult.code}`)}</p>
                      )}
                      <p className="mt-3 text-[12.5px] font-medium text-ds-ink">{t('diagExcludedTitle')}</p>
                      <ul className="mt-1.5 flex flex-col gap-1">
                        {[t('diagExcludedCases'), t('diagExcludedLogs'), t('diagExcludedSecrets')].map((item) => (
                          <li key={item} className="flex items-start gap-1.5 text-[12.5px] text-ds-muted">
                            <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" strokeWidth={2} />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-3 text-[12px] text-ds-muted">{t('diagModalNote')}</p>
                      </> : diagCollecting ? (
                        <p role="status" className="text-[12.5px] text-ds-muted">{t('diagCollecting')}</p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-col gap-2 border-t border-ds-border-muted px-4 py-3">
                      {diagSavedPath ? (
                        <p className="break-all text-[12px] text-emerald-700 dark:text-emerald-300">
                          {t('diagSavedOk')}
                          <code className="ml-1 font-mono">{diagSavedPath}</code>
                        </p>
                      ) : null}
                      {diagTextCanceled ? (
                        <p role="status" className="text-[12px] text-ds-muted">{t('diagTextCanceled')}</p>
                      ) : null}
                      {diagError ? (
                        <p className="text-[12px] text-red-700 dark:text-red-300">{diagError}</p>
                      ) : null}
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          className="rounded-xl border border-ds-border bg-ds-card px-3 py-1.5 text-[12.5px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover"
                          onClick={() => {
                            if (profileActive.current) void window.dsGui.sampleDiagnosticCpu('cancel').catch(() => undefined)
                            setDiagModalOpen(false)
                          }}
                        >
                          {t('diagClose')}
                        </button>
                        {diagSummary ? <>
                        <button
                          type="button"
                          data-p13-w37-diag-save-txt
                          className="inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-1.5 text-[12.5px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:cursor-not-allowed disabled:opacity-50"
                          disabled={diagBusy || typeof window.dsGui?.saveDiagnosticsText !== 'function'}
                          onClick={() => void saveDiagText()}
                        >
                          {t('diagSaveTextAction')}
                        </button>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-[12.5px] font-medium text-white shadow-sm transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                          disabled={diagBusy || typeof window.dsGui?.exportDiagnostics !== 'function'}
                          onClick={() => void exportDiagBundle()}
                        >
                          {diagBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                          ) : (
                            <ShieldCheck className="h-3.5 w-3.5" strokeWidth={2} />
                          )}
                          {diagBusy ? t('diagSaving') : t('diagSaveAction')}
                        </button>
                        </> : null}
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
            </>
  )
}
