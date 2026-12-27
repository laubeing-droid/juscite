import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { DiagnosticProfileResult, DiagnosticSummary } from '@shared/diagnostics-contract'
import { Check, Loader2, ShieldCheck, X } from 'lucide-react'
import { SettingsCard, SettingRow, Toggle } from './settings-controls'
import { AppearanceCards, DesktopBehaviorCard, GeneralPreferencesCard, LogAndDiagCard } from './settings-section-general-cards'

type SettingsT = (key: string, values?: Record<string, unknown>) => string

async function fetchAirplaneEnabled(t: SettingsT): Promise<boolean> {
  if (typeof window.dsGui?.getAirplaneState !== 'function') throw new Error(t('airplaneModeBridgeMissing'))
  const res = await window.dsGui.getAirplaneState()
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const state = JSON.parse(res.body) as { enabled: boolean }
  if (typeof state.enabled !== 'boolean') throw new Error('隐私保护状态回执缺少 enabled，状态未知。')
  return state.enabled
}

async function applyAirplaneEnabled(next: boolean): Promise<boolean> {
  const res = await window.dsGui.setAirplaneState({ enabled: next })
  let state: { enabled: boolean; message?: string }
  try {
    state = JSON.parse(res.body) as { enabled: boolean; message?: string }
  } catch {
    throw new Error('隐私保护回执无法读取，未确认切换成功。')
  }
  if (!res.ok) throw new Error(String(state.message ?? `HTTP ${res.status}`))
  if (typeof state.enabled !== 'boolean') throw new Error('隐私保护状态未知，未确认切换成功。')
  return state.enabled
}

/**
 * #97 全局离线开关：状态真源为 runtime M21 出站闸模块库（airplane:get/set IPC）。
 * 闸 on = 运行时全出站具名拒绝（policy_blocked）；off = 恢复放行；持久化在 runtime。
 */
export function AirplaneModeCard({ t }: { t: SettingsT }): ReactElement {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetchAirplaneEnabled(t).then(
      (value) => { if (!cancelled) { setEnabled(value); setError(null) } },
      (e) => {
        if (cancelled) return
        const msg = e instanceof Error ? e.message : String(e)
        setError(msg === t('airplaneModeBridgeMissing') ? msg : t('airplaneModeLoadFailed', { message: msg }))
      }
    )
    return () => { cancelled = true }
  }, [t])

  const toggle = async (next: boolean): Promise<void> => {
    if (typeof window.dsGui?.setAirplaneState !== 'function' || busy) return
    setBusy(true); setError(null)
    try { setEnabled(await applyAirplaneEnabled(next)) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  return (
    <SettingsCard title="联网隐私保护">
      <SettingRow
        title="联网隐私保护"
        description="开启后暂停当前已接线的联网模型、MCP 和工具出站。第三方独立进程与系统其他软件不在此开关的全物理断网承诺内；状态无法读取时请勿认为已经允许联网。"
        control={<span data-97-airplane-toggle><Toggle checked={enabled === true} disabled={enabled === null || busy} onChange={(v) => void toggle(v)} /></span>}
      />
      <div className="mt-1 flex min-w-0 flex-col gap-1 px-1">
        {enabled !== null && !error ? <p role="status" className="text-[12.5px] text-ds-muted">{enabled ? '已开启：当前接线出站暂停' : '已关闭：当前接线允许按需出站'}</p> : null}
        {error ? <p role="alert" className="text-[12px] text-red-700 dark:text-red-300">{error}</p> : null}
      </div>
    </SettingsCard>
  )
}

export function AppearanceSettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  return (
    <div className="space-y-5">
      <AirplaneModeCard t={ctx.t} />
      <AppearanceCards ctx={ctx} />
      <details className="rounded-md border border-ds-border p-4">
        <summary className="cursor-pointer text-[14px] font-medium text-ds-ink">通用与高级设置</summary>
        <div className="mt-4"><GeneralSettingsSectionBody ctx={{ ...ctx, hideAppearance: true, appearanceWrapper: false }} /></div>
      </details>
      <p className="text-xs leading-6 text-ds-muted">本软件界面使用小米提供的 MiSans 与 MiSans L3 字体，保留原字体及其许可协议。</p>
    </div>
  )
}

function useDiagnosticsState() {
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

  useEffect(() => () => { if (profileActive.current) void window.dsGui.sampleDiagnosticCpu('cancel').catch(() => undefined) }, [])

  const sampleProfile = async (): Promise<void> => {
    if (profileActive.current) return
    profileActive.current = true; setProfileBusy(true); setProfileResult(null)
    try { setProfileResult(await window.dsGui.sampleDiagnosticCpu('start')) }
    catch { setProfileResult({ ok: false, code: 'profile_unavailable' }) }
    finally { profileActive.current = false; setProfileBusy(false) }
  }
  const openDiagModal = async (): Promise<void> => {
    setDiagError(null); setDiagSavedPath(null); setDiagSummary(null); setDiagCollecting(true); setDiagModalOpen(true)
    try { setDiagSummary(await window.dsGui.collectDiagnostics()) }
    catch (e) { setDiagError(e instanceof Error ? e.message : String(e)) }
    finally { setDiagCollecting(false) }
  }
  const exportDiagBundle = async (): Promise<void> => {
    setDiagError(null); setDiagTextCanceled(false); setDiagBusy(true)
    try {
      const result = await window.dsGui.exportDiagnostics()
      if (result.ok) { setDiagSavedPath(result.path); setDiagSummary(result.summary) }
      else if (!('canceled' in result && result.canceled)) setDiagError(('message' in result ? result.message : null) ?? 'Unknown error')
    } catch (e) { setDiagError(e instanceof Error ? e.message : String(e)) }
    finally { setDiagBusy(false) }
  }
  const saveDiagText = async (): Promise<void> => {
    if (diagBusy || typeof window.dsGui?.saveDiagnosticsText !== 'function') return
    setDiagError(null); setDiagSavedPath(null); setDiagTextCanceled(false); setDiagBusy(true)
    try {
      const result = await window.dsGui.saveDiagnosticsText()
      if (result.saved) { setDiagSavedPath(result.path); setDiagSummary(result.summary) }
      else if ('canceled' in result && result.canceled) setDiagTextCanceled(true)
      else setDiagError(('message' in result ? result.message : null) ?? 'Unknown error')
    } catch (e) { setDiagError(e instanceof Error ? e.message : String(e)) }
    finally { setDiagBusy(false) }
  }
  const closeDiagModal = (): void => {
    if (profileActive.current) void window.dsGui.sampleDiagnosticCpu('cancel').catch(() => undefined)
    setDiagModalOpen(false)
  }
  return { diagModalOpen, diagSummary, diagBusy, diagCollecting, diagError, diagSavedPath, diagTextCanceled, profileBusy, profileResult, setProfileResult, sampleProfile, openDiagModal, exportDiagBundle, saveDiagText, closeDiagModal }
}

type DiagnosticsSummaryBodyProps = {
  t: SettingsT
  diagSummary: DiagnosticSummary | null
  diagCollecting: boolean
  profileBusy: boolean
  profileResult: DiagnosticProfileResult | null
  onSampleProfile: () => void
  onCancelProfile: () => void
}

function DiagnosticsSummaryBody({ t, diagSummary, diagCollecting, profileBusy, profileResult, onSampleProfile, onCancelProfile }: DiagnosticsSummaryBodyProps): ReactElement {
  if (!diagSummary) return diagCollecting ? <p role="status" className="text-[12.5px] text-ds-muted">{t('diagCollecting')}</p> : <></>
  return (
    <>
      <p className="text-[12.5px] font-medium text-ds-ink">{t('diagIncludedTitle')}</p>
      <ul className="mt-1.5 flex flex-col gap-1">
        {[t('diagItemVersion'), t('diagItemSystem'), t('diagItemErrors'), t('diagItemSanitized')].map((item) => (
          <li key={item} className="flex items-start gap-1.5 text-[12.5px] text-ds-muted"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" strokeWidth={2} /><span>{item}</span></li>
        ))}
      </ul>
      <ul className="mt-3 text-[12.5px] text-ds-muted">
        {(['api', 'workspaceDb'] as const).map((key) => {
          const check = diagSummary.health[key]
          return <li key={key}>{t(key === 'api' ? 'diagRuntimeHealth' : 'diagWorkspaceHealth')} · {t(`diagHealth_${check.status}`)} · {check.elapsedMs} ms</li>
        })}
      </ul>
      <p className="mt-3 text-[12.5px] font-medium text-ds-ink">{t('diagEntriesTitle', { total: diagSummary.errors.length })}</p>
      {diagSummary.errors.length === 0 ? <p className="mt-1.5 text-[12.5px] text-ds-muted">{t('diagEntriesEmpty')}</p> : (
        <ul className="mt-1.5 flex flex-col gap-1.5">
          {diagSummary.errors.map((entry) => (
            <li key={entry.ts} data-diag-entry className="rounded-lg bg-[color-mix(in_srgb,var(--ds-bg-main)_70%,transparent)] px-2.5 py-1.5 text-[12px] text-ds-muted">
              <span className="font-mono">{entry.ts}</span><span className="ml-1.5">{entry.summary}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="rounded-xl border border-ds-border px-3 py-1.5 text-[12.5px] disabled:opacity-50" disabled={profileBusy || typeof window.dsGui?.sampleDiagnosticCpu !== 'function'} onClick={onSampleProfile}>{t(profileBusy ? 'diagCpuSampling' : 'diagCpuSample')}</button>
        {profileBusy && <button type="button" className="rounded-xl border border-ds-border px-3 py-1.5 text-[12.5px]" onClick={onCancelProfile}>{t('diagCpuCancel')}</button>}
      </div>
      {profileResult?.ok ? <ul className="mt-1.5 text-[12.5px] text-ds-muted">{profileResult.hotspots.map(({ name, location, percent }) => <li key={name + ':' + location}>{name} · {location} · {percent}%</li>)}</ul>
        : profileResult ? <p role="status" className="mt-1.5 text-[12.5px] text-ds-muted">{t(`diagCpu_${profileResult.code}`)}</p> : null}
      <p className="mt-3 text-[12.5px] font-medium text-ds-ink">{t('diagExcludedTitle')}</p>
      <ul className="mt-1.5 flex flex-col gap-1">
        {[t('diagExcludedCases'), t('diagExcludedLogs'), t('diagExcludedSecrets')].map((item) => (
          <li key={item} className="flex items-start gap-1.5 text-[12.5px] text-ds-muted"><X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" strokeWidth={2} /><span>{item}</span></li>
        ))}
      </ul>
      <p className="mt-3 text-[12px] text-ds-muted">{t('diagModalNote')}</p>
    </>
  )
}

function DiagnosticsModal({
  t, diagSummary, diagCollecting, diagBusy, diagSavedPath, diagTextCanceled, diagError,
  profileBusy, profileResult, onSampleProfile, onCancelProfile, onClose, onSaveText, onExportBundle
}: {
  t: SettingsT
  diagSummary: DiagnosticSummary | null
  diagCollecting: boolean
  diagBusy: boolean
  diagSavedPath: string | null
  diagTextCanceled: boolean
  diagError: string | null
  profileBusy: boolean
  profileResult: DiagnosticProfileResult | null
  onSampleProfile: () => void
  onCancelProfile: () => void
  onClose: () => void
  onSaveText: () => void
  onExportBundle: () => void
}): ReactElement {
  return (
    <div className="ds-no-drag fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby="diag-modal-title" className="flex w-[min(560px,94vw)] flex-col overflow-hidden rounded-2xl border border-ds-border bg-ds-card shadow-[0_26px_80px_rgba(15,23,42,0.28)]">
        <div className="flex min-h-[56px] shrink-0 items-center justify-between gap-3 border-b border-ds-border-muted px-4 py-3">
          <div className="min-w-0">
            <h2 id="diag-modal-title" className="text-[15px] font-semibold text-ds-ink">{t('diagModalTitle')}</h2>
            {diagSummary ? <p className="mt-1 text-[12px] text-ds-muted">{t('diagModalMeta', { version: diagSummary.app.version, platform: diagSummary.system.platform, count: diagSummary.errors.length })}</p> : null}
          </div>
        </div>
        <div className="min-h-0 overflow-auto px-4 py-3">
          <DiagnosticsSummaryBody t={t} diagSummary={diagSummary} diagCollecting={diagCollecting} profileBusy={profileBusy} profileResult={profileResult} onSampleProfile={onSampleProfile} onCancelProfile={onCancelProfile} />
        </div>
        <div className="flex shrink-0 flex-col gap-2 border-t border-ds-border-muted px-4 py-3">
          {diagSavedPath ? <p role="status" className="break-all text-[12px] text-emerald-700 dark:text-emerald-300">{t('diagSavedOk')}<code className="ml-1 font-mono">{diagSavedPath}</code></p> : null}
          {diagTextCanceled ? <p role="status" className="text-[12px] text-ds-muted">{t('diagTextCanceled')}</p> : null}
          {diagError ? <p role="alert" className="text-[12px] text-red-700 dark:text-red-300">{diagError}</p> : null}
          <div className="flex items-center justify-end gap-2">
            <button type="button" className="rounded-xl border border-ds-border bg-ds-card px-3 py-1.5 text-[12.5px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover" onClick={onClose}>{t('diagClose')}</button>
            {diagSummary ? (
              <>
                <button type="button" data-p13-w37-diag-save-txt className="inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-1.5 text-[12.5px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:cursor-not-allowed disabled:opacity-50" disabled={diagBusy || typeof window.dsGui?.saveDiagnosticsText !== 'function'} onClick={onSaveText}>{t('diagSaveTextAction')}</button>
                <button type="button" className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-[12.5px] font-medium text-white shadow-sm transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50" disabled={diagBusy || typeof window.dsGui?.exportDiagnostics !== 'function'} onClick={onExportBundle}>
                  {diagBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} /> : <ShieldCheck className="h-3.5 w-3.5" strokeWidth={2} />}
                  {diagBusy ? t('diagSaving') : t('diagSaveAction')}
                </button>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

function GeneralSettingsSectionBody({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const diag = useDiagnosticsState()
  const { t } = ctx
  const diagExportRow = (
    <SettingRow title={t('diagExportTitle')} description={t('diagExportDesc')} wideControl control={
      <div className="flex w-full min-w-0 flex-col items-start gap-2">
        <button type="button" data-b6-02-diag-export className="inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-1.5 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:opacity-50" disabled={typeof window.dsGui?.collectDiagnostics !== 'function'} onClick={() => void diag.openDiagModal()}>
          <ShieldCheck className="h-4 w-4" />{t('diagExportAction')}
        </button>
        {diag.diagError ? <p role="alert" className="text-[12px] text-red-700 dark:text-red-300">{diag.diagError}</p> : null}
      </div>
    } />
  )
  return (
    <>
      {!ctx.hideAppearance && <AirplaneModeCard t={t} />}
      <GeneralPreferencesCard ctx={ctx} />
      <DesktopBehaviorCard ctx={ctx} />
      <LogAndDiagCard ctx={ctx} diagExportRow={diagExportRow} />
      {diag.diagModalOpen ? (
        <DiagnosticsModal
          t={t}
          diagSummary={diag.diagSummary}
          diagCollecting={diag.diagCollecting}
          diagBusy={diag.diagBusy}
          diagSavedPath={diag.diagSavedPath}
          diagTextCanceled={diag.diagTextCanceled}
          diagError={diag.diagError}
          profileBusy={diag.profileBusy}
          profileResult={diag.profileResult}
          onSampleProfile={() => void diag.sampleProfile()}
          onCancelProfile={() => void window.dsGui.sampleDiagnosticCpu('cancel').catch(() => diag.setProfileResult({ ok: false, code: 'profile_unavailable' }))}
          onClose={diag.closeDiagModal}
          onSaveText={() => void diag.saveDiagText()}
          onExportBundle={() => void diag.exportDiagBundle()}
        />
      ) : null}
    </>
  )
}

export function GeneralSettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  return ctx.appearanceWrapper && !ctx.hideAppearance
    ? <AppearanceSettingsSection ctx={ctx} />
    : <GeneralSettingsSectionBody ctx={ctx} />
}
