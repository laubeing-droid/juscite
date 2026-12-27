import type { ReactElement } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpCircle, Loader2, RefreshCw } from 'lucide-react'
import type { GuiUpdateState } from '@shared/gui-update'
import { DEFAULT_GUI_UPDATE_CHANNEL } from '@shared/gui-update'

function ExternalLinkIcon({ className, strokeWidth = 1.75 }: { className?: string; strokeWidth?: number }): ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  )
}

function resolveBadgePresentation(state: GuiUpdateState, busy: boolean, t: (k: string, v?: Record<string, unknown>) => string): { icon: ReactElement; label: string; badgeClass: string } | null {
  const { status, info } = state
  const hasUpdate = Boolean(info?.ok && info.hasUpdate), isManualOnly = Boolean(info?.ok && info.manualOnly)
  const isDownloaded = Boolean((info?.ok && info.downloaded) || status === 'downloaded')
  if (status === 'downloading' || busy) {
    const percent = state.status === 'downloading' ? Math.max(0, Math.round(state.progress?.percent ?? 0)) : 0
    return { icon: <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />, label: t('guiUpdateTopbarDownloading', { percent }), badgeClass: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800' }
  }
  if (status === 'installing') return { icon: <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />, label: t('settings:guiUpdateInstalling'), badgeClass: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800' }
  if (isDownloaded && hasUpdate) return { icon: <RefreshCw className="h-4 w-4" strokeWidth={2} />, label: t('settings:guiUpdateInstall'), badgeClass: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800 animate-pulse' }
  if (isManualOnly) return { icon: <ExternalLinkIcon className="h-4 w-4" />, label: t('guiUpdateTopbarManual', { version: info?.ok ? info.latestVersion : '' }), badgeClass: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800' }
  if (hasUpdate) return { icon: <ArrowUpCircle className="h-4 w-4" strokeWidth={2} />, label: t('guiUpdateTopbarAvailable', { version: info?.ok ? info.latestVersion : '' }), badgeClass: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800 animate-pulse' }
  return null
}

export function GuiUpdateBadge(): ReactElement | null {
  const { t } = useTranslation(['common', 'settings'])
  const [state, setState] = useState<GuiUpdateState>({ status: 'idle' }), [busy, setBusy] = useState(false)

  useEffect(() => {
    if (typeof window.dsGui?.onGuiUpdateState !== 'function') return
    const unsub = window.dsGui.onGuiUpdateState(setState)
    if (typeof window.dsGui?.getGuiUpdateState === 'function') void window.dsGui.getGuiUpdateState().then(setState).catch(() => undefined)
    return unsub
  }, [])

  const { status, info } = state, hasUpdate = Boolean(info?.ok && info.hasUpdate)
  if (status === 'checking' && !hasUpdate) {
    return (
      <button type="button" disabled className="flex min-h-[34px] w-full items-center gap-2.5 rounded-[8px] px-3 py-1.5 text-[13px] text-[#888888] opacity-60" title={t('settings:guiUpdateChecking')}>
        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} /><span className="truncate">{t('settings:guiUpdateChecking')}</span>
      </button>
    )
  }
  if (status === 'idle' || status === 'not_available' || (status === 'error' && !hasUpdate)) return null

  const badge = resolveBadgePresentation(state, busy, t)
  if (!badge) return null
  const isManualOnly = Boolean(info?.ok && info.manualOnly), isDownloading = status === 'downloading' || busy, isInstalling = status === 'installing'
  const isDownloaded = Boolean((info?.ok && info.downloaded) || status === 'downloaded')

  const handleClick = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      if (isManualOnly && info?.ok) await window.dsGui.openExternal(info.releaseUrl)
      else if (hasUpdate && isDownloaded && !isInstalling) await window.dsGui.installGuiUpdate()
      else if (hasUpdate && !isManualOnly && !isDownloaded && !isDownloading) {
        const res = await window.dsGui.downloadGuiUpdate(info?.ok ? info.channel : DEFAULT_GUI_UPDATE_CHANNEL)
        if (!res.ok) console.warn('[gui-update-badge] download failed:', res.message)
      } else await window.dsGui.checkGuiUpdate(DEFAULT_GUI_UPDATE_CHANNEL)
    } finally { setBusy(false) }
  }

  return (
    <button type="button" onClick={() => void handleClick()} disabled={busy || isDownloading || isInstalling} className={`flex min-h-[34px] w-full items-center gap-2.5 rounded-[8px] border px-3 py-1.5 text-[13px] font-medium shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-55 ${badge.badgeClass}`} title={isManualOnly && info?.ok ? t('settings:guiUpdateAvailableManual', { current: info.currentVersion, latest: info.latestVersion }) : badge.label}>
      <span className="flex h-5 w-5 shrink-0 items-center justify-center">{badge.icon}</span>
      <span className="min-w-0 flex-1 truncate text-left">{badge.label}</span>
      {!isDownloading && !isInstalling ? <span className="shrink-0 text-[11px] opacity-70">{isManualOnly ? t('settings:guiUpdateOpenRelease') : t('settings:guiUpdateDownload')}</span> : null}
    </button>
  )
}
