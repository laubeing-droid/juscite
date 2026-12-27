import type { FormEvent, ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ArrowRight, ExternalLink, Globe2, Loader2, PanelRightClose, Plus, RefreshCw, Sparkles, X } from 'lucide-react'
import { SendIcon } from './icons/SendIcon'
import type { ChatBlock } from '../agent/types'
import { formatDevPreviewUrlLabel } from '../lib/dev-preview-detection'
import {
  canUseElectronWebviewEnvironment, resolveInitialDevBrowserUrl, useDevBrowserController
} from './dev-browser-controller'

export { canUseElectronWebviewEnvironment, resolveInitialDevBrowserUrl }

type Ctrl = ReturnType<typeof useDevBrowserController>

function DevBrowserHeader({ ctrl, onCollapse, t }: { ctrl: Ctrl; onCollapse: () => void; t: (k: string) => string }): ReactElement {
  const tabLabel = ctrl.activeUrl ? ctrl.pageTitle || formatDevPreviewUrlLabel(ctrl.activeUrl) : t('browserNewTab')
  const submitUrl = (e: FormEvent<HTMLFormElement>): void => { e.preventDefault(); ctrl.loadUrl(ctrl.draftUrl) }
  return (
    <div className="shrink-0 border-b border-ds-border-muted bg-white/92 dark:bg-ds-card">
      <div className="flex h-10 min-w-0 items-center gap-2 border-b border-[color-mix(in_srgb,var(--ds-border-muted)_70%,transparent)] bg-[color-mix(in_srgb,var(--ds-surface-subtle)_55%,transparent)] px-3 dark:bg-white/[0.035]">
        <div className="flex h-8 min-w-0 max-w-[15rem] items-center gap-2 rounded-[8px] bg-white px-2.5 pl-3 text-[12px] font-semibold text-ds-ink shadow-[0_1px_0_rgba(15,23,42,0.04)] dark:bg-white/[0.09]">
          <Globe2 className="h-3.5 w-3.5 shrink-0 text-ds-muted" strokeWidth={1.75} />
          <span className="min-w-0 flex-1 truncate">{tabLabel}</span>
          <button type="button" onClick={onCollapse} className="-mr-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink dark:hover:bg-white/10" aria-label={t('browserCloseTab')} title={t('browserCloseTab')}><X className="h-3.5 w-3.5" strokeWidth={1.85} /></button>
        </div>
        <button type="button" onClick={ctrl.resetPreview} className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ds-faint transition hover:bg-white hover:text-ds-ink dark:hover:bg-white/10" aria-label={t('browserNewTab')} title={t('browserNewTab')}><Plus className="h-3.5 w-3.5" strokeWidth={1.8} /></button>
      </div>
      <form onSubmit={submitUrl} className="flex h-12 min-w-0 items-center gap-2 px-3">
        <button type="button" onClick={onCollapse} className="ds-sidebar-toggle-button shrink-0" aria-label={t('rightPanelCollapse')} title={t('rightPanelCollapse')}><PanelRightClose className="h-4 w-4" strokeWidth={1.85} /></button>
        <div className="flex shrink-0 items-center gap-1 rounded-full bg-ds-surface-subtle p-0.5 dark:bg-white/[0.08]">
          <button type="button" onClick={ctrl.goBack} disabled={!ctrl.canNavigateBack} className="inline-flex h-7 w-7 items-center justify-center rounded-full text-ds-faint transition hover:bg-white hover:text-ds-ink disabled:cursor-default disabled:opacity-35 dark:hover:bg-white/10" aria-label={t('browserBack')} title={t('browserBack')}><ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.8} /></button>
          <button type="button" onClick={ctrl.goForward} disabled={!ctrl.canNavigateForward} className="inline-flex h-7 w-7 items-center justify-center rounded-full text-ds-faint transition hover:bg-white hover:text-ds-ink disabled:cursor-default disabled:opacity-35 dark:hover:bg-white/10" aria-label={t('browserForward')} title={t('browserForward')}><ArrowRight className="h-3.5 w-3.5" strokeWidth={1.8} /></button>
          <button type="button" onClick={ctrl.reload} disabled={!ctrl.activeUrl} className="inline-flex h-7 w-7 items-center justify-center rounded-full text-ds-faint transition hover:bg-white hover:text-ds-ink disabled:cursor-default disabled:opacity-35 dark:hover:bg-white/10" aria-label={t('browserReload')} title={t('browserReload')}>
            {ctrl.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} /> : <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.8} />}
          </button>
        </div>
        <div className="flex h-8 min-w-[7rem] flex-1 items-center gap-2 rounded-full border border-ds-border-muted bg-ds-surface-subtle px-3 text-ds-muted transition focus-within:border-ds-border-strong focus-within:bg-white dark:bg-white/[0.07] dark:focus-within:bg-white/10">
          <Globe2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
          <input value={ctrl.draftUrl} onChange={(e) => ctrl.setDraftUrl(e.target.value)} className="h-full w-full min-w-0 bg-transparent text-[13px] font-medium text-ds-ink outline-none" placeholder={t('browserAddressPlaceholder')} spellCheck={false} />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button type="submit" className="inline-flex h-8 w-8 items-center justify-center rounded-full text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink" aria-label={t('browserOpen')} title={t('browserOpen')}><SendIcon className="h-3.5 w-3.5" /></button>
          <button type="button" onClick={() => ctrl.setAutoFollow((v) => !v)} className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-ds-hover ${ctrl.autoFollow ? 'text-sky-500 dark:text-sky-300' : 'text-ds-faint hover:text-ds-ink'}`} aria-label={t('browserAutoFollow')} aria-pressed={ctrl.autoFollow} title={t('browserAutoFollow')}><Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} /></button>
          <button type="button" onClick={ctrl.resetPreview} className="inline-flex h-8 w-8 items-center justify-center rounded-full text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink" aria-label={t('browserReset')} title={t('browserReset')}><Plus className="h-3.5 w-3.5" strokeWidth={1.8} /></button>
          <button type="button" onClick={ctrl.openExternal} disabled={!ctrl.activeUrl} className="inline-flex h-8 w-8 items-center justify-center rounded-full text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink disabled:cursor-default disabled:opacity-35" aria-label={t('browserOpenExternal')} title={t('browserOpenExternal')}><ExternalLink className="h-3.5 w-3.5" strokeWidth={1.8} /></button>
        </div>
      </form>
      {ctrl.pageTitle ? <div className="min-w-0 truncate px-3 pb-2 text-[11px] font-medium leading-4 text-ds-muted">{ctrl.pageTitle}</div> : null}
      {ctrl.detectedUrls.length > 0 ? (
        <div className="flex min-w-0 gap-1.5 overflow-x-auto px-3 pb-2">
          {ctrl.detectedUrls.map((url) => <button key={url} type="button" onClick={() => ctrl.loadUrl(url, { keepAutoFollow: url === ctrl.latestDetectedUrl })} className="shrink-0 rounded-full border border-ds-border-muted bg-ds-surface-subtle px-2.5 py-1 text-[10.5px] font-medium text-ds-muted transition hover:border-ds-border-strong hover:text-ds-ink dark:bg-white/[0.06]" title={url}>{formatDevPreviewUrlLabel(url)}</button>)}
        </div>
      ) : null}
    </div>
  )
}

export function DevBrowserPanel({ blocks, preferredUrl, className, onCollapse }: {
  blocks: ChatBlock[]; preferredUrl?: string | null; className?: string; onCollapse: () => void
}): ReactElement {
  const { t } = useTranslation('common')
  const ctrl = useDevBrowserController(blocks, preferredUrl, t)
  const primaryDetectedUrl = ctrl.latestDetectedUrl ?? ctrl.detectedUrls[0] ?? null

  return (
    <aside className={`ds-no-drag flex min-h-0 flex-col border-l border-ds-border-muted bg-white backdrop-blur-xl dark:bg-ds-canvas ${className ?? ''}`}>
      <DevBrowserHeader ctrl={ctrl} onCollapse={onCollapse} t={t} />
      {ctrl.loadError ? <div className="shrink-0 border-b border-red-200/70 bg-red-50/85 px-3 py-2 text-[11px] leading-5 text-red-800 dark:border-red-900/50 dark:bg-red-950/35 dark:text-red-100">{ctrl.loadError}</div> : null}
      <div className="relative min-h-0 flex-1 bg-white dark:bg-ds-canvas">
        {!ctrl.activeUrl ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <Globe2 className="h-16 w-16 text-zinc-400 dark:text-zinc-500" strokeWidth={1.45} />
            <div className="mt-7 text-[14px] font-semibold text-ds-ink">{t('browserEmptyTitle')}</div>
            <div className="mt-2 text-[12px] font-medium text-ds-faint">{t('browserEmptySubtitle')}</div>
            <button type="button" onClick={() => { if (primaryDetectedUrl) ctrl.loadUrl(primaryDetectedUrl, { keepAutoFollow: primaryDetectedUrl === ctrl.latestDetectedUrl }); else ctrl.setAutoFollow(true) }} className="mt-6 inline-flex h-8 items-center justify-center rounded-full bg-ds-surface-subtle px-3 text-[12px] font-semibold text-ds-ink transition hover:bg-ds-hover dark:bg-white/[0.08] dark:hover:bg-white/[0.12]">{t('browserShowAll')}</button>
          </div>
        ) : ctrl.useElectronWebview ? (
          <webview key={`webview:${ctrl.previewNonce}`} ref={ctrl.webviewRef} src={ctrl.activeUrl} partition="persist:deepseek-dev-browser" webpreferences="contextIsolation=yes,nodeIntegration=no,sandbox=yes" className="flex h-full w-full bg-white" />
        ) : (
          <iframe key={`iframe:${ctrl.previewNonce}:${ctrl.activeUrl}:${ctrl.iframeReloadNonce}`} src={ctrl.activeUrl} title={ctrl.pageTitle || t('browserTitle')} sandbox="allow-downloads allow-forms allow-modals allow-popups allow-same-origin allow-scripts" referrerPolicy="no-referrer" onLoad={() => { ctrl.iframeLoadedUrlRef.current = ctrl.activeUrl; ctrl.setLoading(false); ctrl.setLoadError(null) }} className="block h-full w-full border-0 bg-white" />
        )}
      </div>
    </aside>
  )
}
