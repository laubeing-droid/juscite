import type { ReactElement } from 'react'
import { useState } from 'react'
import { ChevronDown, ChevronRight, Copy, FolderOpen } from 'lucide-react'
import { AstryxButton } from './astryx/AstryxButton'

const GHOST_AMBER_CLS = 'text-amber-900/80 hover:bg-amber-50/70 hover:text-amber-900 dark:text-amber-100 dark:hover:bg-amber-900/30'

type Props = {
  message: string; detail?: string | null; code?: string | null; logPath?: string | null
  onOpenLogDir?: () => Promise<{ ok: boolean; message?: string }>; onOpenSettings: () => void
  onRetryConnection: () => void; runtimeReady: boolean; stageInsetClass: string; t: (key: string) => string
}

function RuntimeBannerDetails({ detailText, copied, onCopy, t }: { detailText: string; copied: boolean; onCopy: () => void; t: (k: string) => string }): ReactElement {
  return (
    <div id="runtime-banner-details" className="rounded-lg border border-amber-300/60 bg-white/70 p-3 dark:border-amber-800/50 dark:bg-amber-950/25">
      <div className="mb-2 flex items-center justify-between gap-3">
        <span className="text-[12px] font-semibold text-amber-950 dark:text-amber-100">{t('runtimeErrorTechnicalDetails')}</span>
        <AstryxButton variant="ghost" size="sm" onClick={onCopy} className="text-amber-900/80 hover:bg-amber-100/70 hover:text-amber-900 dark:text-amber-100 dark:hover:bg-amber-900/40">
          <Copy className="h-3.5 w-3.5" strokeWidth={2} />{copied ? t('copySuccess') : t('copyDetails')}
        </AstryxButton>
      </div>
      <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-5 text-amber-950 dark:text-amber-100">{detailText}</pre>
    </div>
  )
}

export function RuntimeBanner({ message, detail, code, logPath, onOpenLogDir, onOpenSettings, onRetryConnection, runtimeReady, stageInsetClass, t }: Props): ReactElement {
  const [detailsOpen, setDetailsOpen] = useState(false), [copied, setCopied] = useState(false), [logOpenError, setLogOpenError] = useState<string | null>(null)
  const cleanedLogPath = logPath?.trim() ?? ''
  const technicalDetailText = [code ? `Code: ${code}` : '', detail?.trim() ?? ''].filter(Boolean).join('\n\n')
  const detailText = [technicalDetailText, cleanedLogPath ? `${t('runtimeErrorLogPath')}: ${cleanedLogPath}` : ''].filter(Boolean).join('\n\n')
  const hasDetail = technicalDetailText.trim().length > 0

  const copyDetails = async (): Promise<void> => {
    if (!hasDetail || !navigator?.clipboard?.writeText) return
    await navigator.clipboard.writeText(detailText); setCopied(true); window.setTimeout(() => setCopied(false), 1400)
  }
  const openLogDir = async (): Promise<void> => {
    if (!onOpenLogDir) return
    setLogOpenError(null)
    try { const r = await onOpenLogDir(); if (!r.ok) setLogOpenError(r.message ?? t('runtimeErrorOpenLogsFailed')) }
    catch (e) { setLogOpenError(e instanceof Error ? e.message : String(e)) }
  }

  return (
    <div role="alert" className="ds-no-drag shrink-0 border-b border-amber-200/70 bg-[rgba(255,248,235,0.82)] backdrop-blur-lg dark:border-amber-800/50 dark:bg-amber-950/35">
      <div className={`${stageInsetClass} flex w-full min-w-0 flex-col gap-2 py-3`}>
        <div className="flex w-full min-w-0 items-start justify-between gap-3">
          <p className="min-w-0 flex-1 text-[14px] leading-6 text-amber-950 dark:text-amber-100">{message}</p>
          <div className="flex shrink-0 items-center gap-2">
            {hasDetail ? <AstryxButton variant="ghost" size="sm" aria-expanded={detailsOpen} aria-controls="runtime-banner-details" onClick={() => setDetailsOpen((v) => !v)} className={GHOST_AMBER_CLS}>{detailsOpen ? <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} /> : <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />}{t('runtimeErrorDetails')}</AstryxButton> : null}
            {!runtimeReady ? (
              <>
                <AstryxButton variant="outline" size="sm" onClick={onRetryConnection} className="border-amber-300/70 bg-white text-amber-950 hover:bg-amber-100/80 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-100 dark:hover:bg-amber-900/40">{t('retryConnection')}</AstryxButton>
                <AstryxButton variant="ghost" size="sm" onClick={onOpenSettings} className={GHOST_AMBER_CLS}>{t('openSettings')}</AstryxButton>
              </>
            ) : null}
          </div>
        </div>
        {cleanedLogPath ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-[12px] leading-5 text-amber-900/80 dark:text-amber-100/85">
            <span className="font-medium">{t('runtimeErrorLogPath')}</span>
            <code className="min-w-0 max-w-full break-all rounded-md bg-white/70 px-2 py-0.5 font-mono text-[12px] text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">{cleanedLogPath}</code>
            {onOpenLogDir ? <AstryxButton variant="ghost" size="sm" onClick={() => void openLogDir()} className={`h-auto px-2 py-0.5 ${GHOST_AMBER_CLS}`}><FolderOpen className="h-3.5 w-3.5" strokeWidth={2} />{t('windowsMenuOpenLogDir')}</AstryxButton> : null}
            {logOpenError ? <span className="text-red-700 dark:text-red-300">{logOpenError}</span> : null}
          </div>
        ) : null}
        {hasDetail && detailsOpen ? <RuntimeBannerDetails detailText={detailText} copied={copied} onCopy={() => void copyDetails()} t={t} /> : null}
      </div>
    </div>
  )
}
