import { useEffect, useState, type ReactElement } from 'react'
import type { GuiUpdateInfo, GuiUpdateProgress } from '@shared/gui-update'
import { AlertCircle, CheckCircle2, Download, Github, Loader2, Megaphone, RefreshCw } from 'lucide-react'

const CANDIDATE_CAUSE_TEXT: Record<string, string> = {
  disk_full: '磁盘空间不足', tls: '安全连接失败（可能是网络拦截）', proxy: '代理或网络不可达',
  not_found: '更新源地址无效', timeout: '连接超时', unknown: '原因未知，可手动安装完整安装包'
}
type UpdateLastStatusView = { checkedAt?: string; result?: 'available' | 'not_available' | 'error' | 'not_configured'; candidateCause?: string; securityUpdateRequired?: boolean; policyReason?: string }
const LAST_STATUS_RESULT_TEXT: Record<string, string> = { available: '发现新版本', not_available: '已是最新版本', error: '上次检查失败', not_configured: '未配置更新源' }
const PANEL_TONE_CLS = {
  error: 'border-red-300 bg-red-50 text-red-950 dark:border-red-800/70 dark:bg-red-950/25 dark:text-red-100',
  warn: 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/30 dark:text-amber-100',
  good: 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-700/70 dark:bg-emerald-950/30 dark:text-emerald-100',
  neutral: 'border-ds-border bg-ds-card text-ds-ink'
} as const
const BTN_OUTLINE = 'inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:cursor-not-allowed disabled:opacity-55'

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let v = bytes, idx = 0
  while (v >= 1024 && idx < units.length - 1) { v /= 1024; idx += 1 }
  return `${v.toFixed(v >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`
}

function resolveUpdateSummary(p: {
  info: GuiUpdateInfo | null; checking: boolean; downloading: boolean; installing: boolean; downloaded: boolean
  progress: GuiUpdateProgress | null; error: string | null; t: (k: string, v?: Record<string, unknown>) => string
}): { title: string; detail: string | null; tone: keyof typeof PANEL_TONE_CLS } {
  const { info, checking, downloading, installing, downloaded, progress, error, t } = p
  if (downloading) return { title: t('guiUpdateDownloading', { percent: Math.max(0, Math.round(progress?.percent ?? 0)) }), detail: progress ? t('guiUpdateDownloadProgress', { transferred: formatBytes(progress.transferred), total: formatBytes(progress.total), speed: formatBytes(progress.bytesPerSecond) }) : null, tone: 'warn' }
  if (installing) return { title: t('guiUpdateInstalling'), detail: null, tone: 'warn' }
  if (downloaded && info?.ok) return { title: t('guiUpdateDownloaded', { version: info.latestVersion }), detail: t('guiUpdateDownloadedDesc'), tone: 'warn' }
  if (checking && !info) return { title: t('guiUpdateChecking'), detail: null, tone: 'neutral' }
  if (error) return { title: t('guiUpdateCheckFailed'), detail: error, tone: 'error' }
  if (info && !info.ok && info.code === 'not_configured') return { title: t('guiUpdateNotConfiguredTitle'), detail: t('guiUpdateErrNotConfigured'), tone: 'warn' }
  if (info?.ok && info.hasUpdate) return { title: t(info.manualOnly ? 'guiUpdateAvailableManual' : 'guiUpdateAvailable', { current: info.currentVersion, latest: info.latestVersion }), detail: null, tone: 'warn' }
  if (info?.ok) return { title: t('guiUpdateCurrent', { version: info.currentVersion }), detail: null, tone: 'good' }
  return { title: '', detail: null, tone: 'neutral' }
}

function UpdateHighlightsCard({ highlights, t }: { highlights: string[]; t: (k: string) => string }): ReactElement {
  return (
    <div className="mt-2 rounded-xl border border-ds-border bg-ds-card px-3 py-2.5 text-ds-ink shadow-sm">
      <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ds-ink"><Megaphone className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} /><span>{t('guiUpdateHighlightsTitle')}</span></div>
      {highlights.length ? <ul className="mt-1.5 space-y-1 pl-5 text-[12px] leading-5 text-ds-muted">{highlights.map((it) => <li key={it} className="list-disc break-words">{it}</li>)}</ul>
        : <div className="mt-1.5 break-words text-[12px] leading-5 text-ds-muted">{t('guiUpdateHighlightsEmpty')}</div>}
    </div>
  )
}

export function GuiUpdateControl({ info, checking, downloading, installing, downloaded, progress, error, onCheck, onDownload, onInstall, t }: {
  info: GuiUpdateInfo | null; checking: boolean; downloading: boolean; installing: boolean; downloaded: boolean
  progress: GuiUpdateProgress | null; error: string | null
  onCheck: () => Promise<void>; onDownload: () => Promise<void>; onInstall: () => Promise<void>
  t: (key: string, values?: Record<string, unknown>) => string
}): ReactElement {
  const busy = checking || downloading || installing
  const [lastStatus, setLastStatus] = useState<UpdateLastStatusView | null>(null)
  useEffect(() => {
    let active = true
    void window.dsGui?.getGuiUpdateState?.().then((s) => { const c = (s as { lastStatus?: UpdateLastStatusView }).lastStatus; if (active && c) setLastStatus(c) }).catch(() => undefined)
    return () => { active = false }
  }, [])

  const lastStatusLine = lastStatus ? [
    lastStatus.checkedAt ? `上次检查 ${new Date(lastStatus.checkedAt).toLocaleString()}` : '',
    lastStatus.result ? LAST_STATUS_RESULT_TEXT[lastStatus.result] ?? lastStatus.result : '',
    lastStatus.candidateCause ? `候选原因：${CANDIDATE_CAUSE_TEXT[lastStatus.candidateCause] ?? CANDIDATE_CAUSE_TEXT.unknown}` : ''
  ].filter(Boolean).join(' · ') : ''

  const { title, detail, tone } = resolveUpdateSummary({ info, checking, downloading, installing, downloaded, progress, error, t })
  const releaseUrl = info?.ok && info.hasUpdate ? info.releaseUrl : !info?.ok && info?.releaseUrl ? info.releaseUrl : null
  const canDownload = Boolean(info?.ok && info.hasUpdate && !info.manualOnly && !downloaded), canInstall = Boolean(info?.ok && downloaded)

  return (
    <div className="w-full min-w-0 md:max-w-md">
      <div className={`rounded-xl border px-3 py-2.5 shadow-sm ${PANEL_TONE_CLS[tone]}`}>
        <div className="flex items-start gap-2">
          {busy ? <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" strokeWidth={2} /> : error ? <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />}
          <div className="min-w-0">
            <div className="break-words text-[13px] font-semibold">{title}</div>
            {detail ? <div className="mt-0.5 break-words text-[12px] leading-5 opacity-75">{detail}</div> : null}
          </div>
        </div>
      </div>
      {!busy && lastStatusLine ? <div className="mt-2 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[12px] leading-5 text-ds-muted shadow-sm"><div className="break-words">{lastStatusLine}</div></div> : null}
      {info?.ok && (info.hasUpdate || downloaded) ? <UpdateHighlightsCard highlights={info.releaseHighlights ?? []} t={t} /> : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void onCheck()} disabled={busy} className={BTN_OUTLINE}><RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} strokeWidth={1.75} />{t('guiUpdateCheck')}</button>
        {canDownload || downloading ? <button type="button" onClick={() => void onDownload()} disabled={!canDownload || busy} className={BTN_OUTLINE}>{downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} /> : <Download className="h-3.5 w-3.5" strokeWidth={1.75} />}{t('guiUpdateDownload')}</button> : null}
        {canInstall || installing ? <button type="button" onClick={() => void onInstall()} disabled={!canInstall || installing} className="inline-flex items-center gap-1.5 rounded-xl bg-ds-userbubble px-3 py-2 text-[13px] font-medium text-ds-userbubbleFg shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-55">{installing ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} /> : <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />}{t('guiUpdateInstall')}</button> : null}
        {releaseUrl ? <button type="button" onClick={() => void window.dsGui.openExternal(releaseUrl).catch(() => undefined)} className={BTN_OUTLINE}><Github className="h-3.5 w-3.5" strokeWidth={1.75} />{lastStatus?.result === 'error' ? '手动下载完整安装包' : t('guiUpdateGithubDownload')}</button> : null}
      </div>
    </div>
  )
}
