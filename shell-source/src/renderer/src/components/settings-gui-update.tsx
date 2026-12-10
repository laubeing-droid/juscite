import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { GuiUpdateInfo, GuiUpdateProgress } from '@shared/gui-update'
import { AlertCircle, CheckCircle2, Download, Github, Loader2, Megaphone, RefreshCw } from 'lucide-react'

/** P13-W36 (K0017)：candidateCause 候选原因文案映射——永远写候选原因，不写确定性因果。 */
const CANDIDATE_CAUSE_TEXT: Record<string, string> = {
  disk_full: '磁盘空间不足',
  tls: '安全连接失败（可能是网络拦截）',
  proxy: '代理或网络不可达',
  not_found: '更新源地址无效',
  timeout: '连接超时',
  unknown: '原因未知，可手动安装完整安装包'
}

/** P13-W36 (K0103)：lastStatus 回显视图（main 侧 UpdateLastStatus 经 gui:update-state 透传）。 */
type UpdateLastStatusView = {
  checkedAt?: string
  result?: 'available' | 'not_available' | 'error' | 'not_configured'
  candidateCause?: string
  securityUpdateRequired?: boolean
  policyReason?: string
}

const LAST_STATUS_RESULT_TEXT: Record<string, string> = {
  available: '发现新版本',
  not_available: '已是最新版本',
  error: '上次检查失败',
  not_configured: '未配置更新源'
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  const fractionDigits = value >= 10 || unitIndex === 0 ? 0 : 1
  return `${value.toFixed(fractionDigits)} ${units[unitIndex]}`
}

export function GuiUpdateControl({
  info,
  checking,
  downloading,
  installing,
  downloaded,
  progress,
  error,
  onCheck,
  onDownload,
  onInstall,
  t
}: {
  info: GuiUpdateInfo | null
  checking: boolean
  downloading: boolean
  installing: boolean
  downloaded: boolean
  progress: GuiUpdateProgress | null
  error: string | null
  onCheck: () => Promise<void>
  onDownload: () => Promise<void>
  onInstall: () => Promise<void>
  t: (key: string, values?: Record<string, unknown>) => string
}): ReactElement {
  const busy = checking || downloading || installing

  // P13-W36 (K0103)：组件加载时经现 invoke 读 lastStatus（gui:update-state 载荷随
  // updater.getState() 透传；回显尽力而为，状态通道不可用就不显示上次结果）。
  const [lastStatus, setLastStatus] = useState<UpdateLastStatusView | null>(null)
  useEffect(() => {
    let active = true
    void window.dsGui?.getGuiUpdateState?.()
      .then((state) => {
        if (!active) return
        const carried = (state as { lastStatus?: UpdateLastStatusView }).lastStatus
        if (carried) setLastStatus(carried)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])
  const lastStatusLine = lastStatus
    ? [
        lastStatus.checkedAt ? `上次检查 ${new Date(lastStatus.checkedAt).toLocaleString()}` : '',
        lastStatus.result ? LAST_STATUS_RESULT_TEXT[lastStatus.result] ?? lastStatus.result : '',
        lastStatus.candidateCause
          ? `候选原因：${CANDIDATE_CAUSE_TEXT[lastStatus.candidateCause] ?? CANDIDATE_CAUSE_TEXT.unknown}`
          : ''
      ]
        .filter(Boolean)
        .join(' · ')
    : ''
  // P13-W36 (K0017/K0103)：上次检查失败时保留手动下载完整安装包入口（沿用现 openExternal 路径）。
  const lastCheckFailed = lastStatus?.result === 'error'

  let title = ''
  let detail: string | null = null
  let tone: 'neutral' | 'good' | 'warn' | 'error' = 'neutral'

  if (downloading) {
    title = t('guiUpdateDownloading', { percent: Math.max(0, Math.round(progress?.percent ?? 0)) })
    detail = progress
      ? t('guiUpdateDownloadProgress', {
          transferred: formatBytes(progress.transferred),
          total: formatBytes(progress.total),
          speed: formatBytes(progress.bytesPerSecond)
        })
      : null
    tone = 'warn'
  } else if (installing) {
    title = t('guiUpdateInstalling')
    tone = 'warn'
  } else if (downloaded && info?.ok) {
    title = t('guiUpdateDownloaded', { version: info.latestVersion })
    detail = t('guiUpdateDownloadedDesc')
    tone = 'warn'
  } else if (checking && !info) {
    title = t('guiUpdateChecking')
  } else if (error) {
    title = t('guiUpdateCheckFailed')
    detail = error
    tone = 'error'
  } else if (info && !info.ok && info.code === 'not_configured') {
    title = t('guiUpdateNotConfiguredTitle')
    detail = t('guiUpdateErrNotConfigured')
    tone = 'warn'
  } else if (info?.ok && info.hasUpdate) {
    title = info.manualOnly
      ? t('guiUpdateAvailableManual', { current: info.currentVersion, latest: info.latestVersion })
      : t('guiUpdateAvailable', { current: info.currentVersion, latest: info.latestVersion })
    tone = 'warn'
  } else if (info?.ok) {
    title = t('guiUpdateCurrent', { version: info.currentVersion })
    tone = 'good'
  }

  const releaseUrl: string | null =
    info?.ok && info.hasUpdate
      ? info.releaseUrl
      : !info?.ok && info?.releaseUrl
        ? info.releaseUrl
        : null
  const canDownload = Boolean(info?.ok && info.hasUpdate && !info.manualOnly && !downloaded)
  const canInstall = Boolean(info?.ok && downloaded)
  const shouldShowHighlights = Boolean(info?.ok && (info.hasUpdate || downloaded))
  const releaseHighlights = info?.ok ? (info.releaseHighlights ?? []) : []

  const panelClass =
    tone === 'error'
      ? 'border-red-300 bg-red-50 text-red-950 dark:border-red-800/70 dark:bg-red-950/25 dark:text-red-100'
      : tone === 'warn'
        ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/30 dark:text-amber-100'
        : tone === 'good'
          ? 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-700/70 dark:bg-emerald-950/30 dark:text-emerald-100'
          : 'border-ds-border bg-ds-card text-ds-ink'

  return (
    <div className="w-full min-w-0 md:max-w-md">
      <div className={`rounded-xl border px-3 py-2.5 shadow-sm ${panelClass}`}>
        <div className="flex items-start gap-2">
          {busy ? (
            <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" strokeWidth={2} />
          ) : error ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
          )}
          <div className="min-w-0">
            <div className="break-words text-[13px] font-semibold">{title}</div>
            {detail ? (
              <div className="mt-0.5 break-words text-[12px] leading-5 opacity-75">{detail}</div>
            ) : null}
          </div>
        </div>
      </div>
      {!busy && lastStatusLine ? (
        <div className="mt-2 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[12px] leading-5 text-ds-muted shadow-sm">
          <div className="break-words">{lastStatusLine}</div>
        </div>
      ) : null}
      {shouldShowHighlights ? (
        <div className="mt-2 rounded-xl border border-ds-border bg-ds-card px-3 py-2.5 text-ds-ink shadow-sm">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ds-ink">
            <Megaphone className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>{t('guiUpdateHighlightsTitle')}</span>
          </div>
          {releaseHighlights.length ? (
            <ul className="mt-1.5 space-y-1 pl-5 text-[12px] leading-5 text-ds-muted">
              {releaseHighlights.map((item) => (
                <li key={item} className="list-disc break-words">
                  {item}
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-1.5 break-words text-[12px] leading-5 text-ds-muted">
              {t('guiUpdateHighlightsEmpty')}
            </div>
          )}
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void onCheck()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:cursor-not-allowed disabled:opacity-55"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} strokeWidth={1.75} />
          {t('guiUpdateCheck')}
        </button>
        {canDownload || downloading ? (
          <button
            type="button"
            onClick={() => void onDownload()}
            disabled={!canDownload || busy}
            className="inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:cursor-not-allowed disabled:opacity-55"
          >
            {downloading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
            ) : (
              <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
            )}
            {t('guiUpdateDownload')}
          </button>
        ) : null}
        {canInstall || installing ? (
          <button
            type="button"
            onClick={() => void onInstall()}
            disabled={!canInstall || installing}
            className="inline-flex items-center gap-1.5 rounded-xl bg-ds-userbubble px-3 py-2 text-[13px] font-medium text-ds-userbubbleFg shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-55"
          >
            {installing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
            )}
            {t('guiUpdateInstall')}
          </button>
        ) : null}
        {releaseUrl ? (
          <button
            type="button"
            onClick={() => void window.dsGui.openExternal(releaseUrl).catch(() => undefined)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover"
          >
            <Github className="h-3.5 w-3.5" strokeWidth={1.75} />
            {lastCheckFailed ? '手动下载完整安装包' : t('guiUpdateGithubDownload')}
          </button>
        ) : null}
      </div>
    </div>
  )
}
