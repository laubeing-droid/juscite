import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChatBlock } from '../agent/types'
import { DEFAULT_DEV_PREVIEW_URL, normalizeDevPreviewUrlInput } from '@shared/dev-preview-url'
import { extractDetectedDevPreviewUrls } from '../lib/dev-preview-detection'
import { readBrowserStorageItem, removeBrowserStorageItem, writeBrowserStorageItem } from '../lib/browser-storage'

export type DevWebviewTag = HTMLElement & {
  canGoBack(): boolean; canGoForward(): boolean; getURL(): string
  goBack(): void; goForward(): void; reloadIgnoringCache(): void
}
type WebviewNavigateEvent = Event & { url: string }
type WebviewFailLoadEvent = Event & { errorCode: number; errorDescription: string; isMainFrame: boolean }
type WebviewTitleEvent = Event & { title: string }

const PREVIEW_URL_STORAGE_KEY = 'juscite.devPreview.url'
const PREVIEW_AUTO_FOLLOW_STORAGE_KEY = 'juscite.devPreview.autoFollow'

function readStoredUrl(): string | null {
  try {
    const raw = readBrowserStorageItem(PREVIEW_URL_STORAGE_KEY)
    const normalized = raw ? normalizeDevPreviewUrlInput(raw) : null
    if (!normalized) return null
    if (normalized === DEFAULT_DEV_PREVIEW_URL) { removeBrowserStorageItem(PREVIEW_URL_STORAGE_KEY); return null }
    const pathname = decodeURIComponent(new URL(normalized).pathname).toLowerCase()
    if (/^\/(?:health|metrics|readyz?|livez?|v\d+)(?:\/|$)/.test(pathname) || /\/(?:health|metrics|readyz?|livez?)(?:\/|$)/.test(pathname)) return null
    return normalized
  } catch { return null }
}

export function formatAddressInput(url: string): string {
  try { const p = new URL(url); return `${p.host}${p.pathname === '/' ? '' : p.pathname}${p.search}${p.hash}` }
  catch { return url }
}

export function resolveInitialDevBrowserUrl(input: { normalizedPreferredUrl?: string | null; storedUrl?: string | null; latestDetectedUrl?: string | null }): string | null {
  return input.normalizedPreferredUrl ?? input.storedUrl ?? input.latestDetectedUrl ?? null
}

export function canUseElectronWebviewEnvironment(input: { openExternalAvailable: boolean; userAgent: string }): boolean {
  return input.openExternalAvailable && /\bElectron\//.test(input.userAgent)
}

function useWebviewEvents(params: {
  webviewRef: React.RefObject<DevWebviewTag | null>; useElectronWebview: boolean; activeUrl: string | null; nonce: number
  setActiveUrl: (u: string) => void; setDraftUrl: (u: string) => void; setLoading: (v: boolean) => void
  setLoadError: (e: string | null) => void; setPageTitle: (v: string) => void
  setCanGoBack: (v: boolean) => void; setCanGoForward: (v: boolean) => void; loadFailedText: string
}): void {
  const { webviewRef, useElectronWebview, activeUrl, nonce, setActiveUrl, setDraftUrl, setLoading, setLoadError, setPageTitle, setCanGoBack, setCanGoForward, loadFailedText } = params
  useEffect(() => {
    const wv = webviewRef.current
    if (!useElectronWebview || !activeUrl || !wv) return
    const syncNav = (): void => {
      try {
        setCanGoBack(wv.canGoBack()); setCanGoForward(wv.canGoForward())
        const cur = normalizeDevPreviewUrlInput(wv.getURL())
        if (cur) { setActiveUrl(cur); setDraftUrl(formatAddressInput(cur)) }
      } catch { /* webview not yet attached */ }
    }
    const onStart = (): void => { setLoading(true); setLoadError(null) }
    const onStop = (): void => { setLoading(false); syncNav() }
    const onNav: EventListener = (ev) => {
      const cur = normalizeDevPreviewUrlInput((ev as WebviewNavigateEvent).url)
      if (!cur) return
      setActiveUrl(cur); setDraftUrl(formatAddressInput(cur)); setLoadError(null); syncNav()
    }
    const onFail: EventListener = (ev) => {
      const fe = ev as WebviewFailLoadEvent
      if (!fe.isMainFrame || fe.errorCode === -3) return
      setLoading(false); setLoadError(fe.errorDescription || loadFailedText); syncNav()
    }
    const onTitle: EventListener = (ev) => setPageTitle((ev as WebviewTitleEvent).title)
    const listeners: Array<[string, EventListener]> = [
      ['did-start-loading', onStart], ['did-stop-loading', onStop], ['did-navigate', onNav],
      ['did-navigate-in-page', onNav], ['did-fail-load', onFail], ['page-title-updated', onTitle]
    ]
    for (const [e, fn] of listeners) wv.addEventListener(e, fn)
    return () => { for (const [e, fn] of listeners) wv.removeEventListener(e, fn) }
  }, [activeUrl, loadFailedText, nonce, setActiveUrl, setCanGoBack, setCanGoForward, setDraftUrl, setLoadError, setLoading, setPageTitle, useElectronWebview, webviewRef])
}

function buildDevBrowserActions(ctx: {
  activeUrl: string | null; useElectronWebview: boolean; webviewRef: React.RefObject<DevWebviewTag | null>
  iframeLoadedUrlRef: React.MutableRefObject<string | null>; iframeBack: string[]; iframeForward: string[]
  setAutoFollow: (v: boolean) => void; setLoadError: (e: string | null) => void; setPageTitle: (v: string) => void
  setDraftUrl: (v: string) => void; setActiveUrl: (v: string | null) => void; setLoading: (v: boolean) => void
  setCanGoBack: (v: boolean) => void; setCanGoForward: (v: boolean) => void
  setIframeBack: React.Dispatch<React.SetStateAction<string[]>>; setIframeForward: React.Dispatch<React.SetStateAction<string[]>>
  setIframeReloadNonce: React.Dispatch<React.SetStateAction<number>>; setPreviewNonce: React.Dispatch<React.SetStateAction<number>>
  t: (k: string) => string
}) {
  const reload = (): void => {
    if (!ctx.activeUrl) return
    ctx.setLoading(true); ctx.setLoadError(null)
    if (!ctx.useElectronWebview) { if (!normalizeDevPreviewUrlInput(ctx.activeUrl)) return; ctx.iframeLoadedUrlRef.current = null; ctx.setIframeReloadNonce((n) => n + 1); return }
    try { if (ctx.webviewRef.current) ctx.webviewRef.current.reloadIgnoringCache(); else ctx.setPreviewNonce((n) => n + 1) } catch { ctx.setPreviewNonce((n) => n + 1) }
  }
  const loadUrl = (value: string, options: { keepAutoFollow?: boolean } = {}): void => {
    const normalized = normalizeDevPreviewUrlInput(value)
    if (!normalized) { ctx.setLoadError(ctx.t('browserInvalidUrl')); return }
    if (!options.keepAutoFollow) ctx.setAutoFollow(false)
    ctx.setLoadError(null); ctx.setPageTitle(''); ctx.setDraftUrl(formatAddressInput(normalized))
    if (normalized === ctx.activeUrl) { reload(); return }
    if (!ctx.useElectronWebview && ctx.activeUrl) { ctx.setIframeBack((s) => [...s, ctx.activeUrl!].slice(-30)); ctx.setIframeForward([]) }
    ctx.setLoading(true); ctx.setActiveUrl(normalized)
  }
  const resetPreview = (): void => {
    ctx.setAutoFollow(false); ctx.setLoadError(null); ctx.setPageTitle(''); ctx.setCanGoBack(false); ctx.setCanGoForward(false)
    ctx.setIframeBack([]); ctx.setIframeForward([]); ctx.iframeLoadedUrlRef.current = null; ctx.setIframeReloadNonce(0)
    ctx.setPreviewNonce((n) => n + 1); ctx.setDraftUrl(''); ctx.setLoading(false); ctx.setActiveUrl(null)
    removeBrowserStorageItem(PREVIEW_URL_STORAGE_KEY)
  }
  const navigateHistory = (dir: 'back' | 'forward'): void => {
    if (!ctx.activeUrl) return
    if (ctx.useElectronWebview) {
      try { if (dir === 'back' && ctx.webviewRef.current?.canGoBack()) ctx.webviewRef.current.goBack(); if (dir === 'forward' && ctx.webviewRef.current?.canGoForward()) ctx.webviewRef.current.goForward() } catch { /* ignore */ }
      return
    }
    const target = dir === 'back' ? ctx.iframeBack.at(-1) : ctx.iframeForward[0]
    if (!target) return
    if (dir === 'back') { ctx.setIframeBack((s) => s.slice(0, -1)); ctx.setIframeForward((s) => [ctx.activeUrl!, ...s].slice(0, 30)) }
    else { ctx.setIframeForward((s) => s.slice(1)); ctx.setIframeBack((s) => [...s, ctx.activeUrl!].slice(-30)) }
    ctx.setLoadError(null); ctx.setPageTitle(''); ctx.setLoading(true); ctx.setActiveUrl(target); ctx.setDraftUrl(formatAddressInput(target))
  }
  const openExternal = (): void => {
    const normalized = ctx.activeUrl ? normalizeDevPreviewUrlInput(ctx.activeUrl) : null
    if (!normalized) return
    if (typeof window.dsGui?.openExternal === 'function') void window.dsGui.openExternal(normalized).catch(() => undefined)
    else window.open(normalized, '_blank', 'noopener,noreferrer')
  }
  return { loadUrl, reload, resetPreview, openExternal, goBack: () => navigateHistory('back'), goForward: () => navigateHistory('forward') }
}

export function useDevBrowserController(blocks: ChatBlock[], preferredUrl: string | null | undefined, t: (k: string) => string) {
  const webviewRef = useRef<DevWebviewTag | null>(null), iframeLoadedUrlRef = useRef<string | null>(null)
  const detectedUrls = useMemo(() => extractDetectedDevPreviewUrls(blocks), [blocks])
  const latestDetectedUrl = detectedUrls[0] ?? null
  const useElectronWebview = canUseElectronWebviewEnvironment({ openExternalAvailable: typeof window.dsGui?.openExternal === 'function', userAgent: window.navigator.userAgent })
  const normalizedPreferredUrl = useMemo(() => (preferredUrl ? normalizeDevPreviewUrlInput(preferredUrl) : null), [preferredUrl])
  const initialUrl = resolveInitialDevBrowserUrl({ normalizedPreferredUrl, storedUrl: readStoredUrl(), latestDetectedUrl })
  const preferredUrlRef = useRef<string | null>(normalizedPreferredUrl)
  const [activeUrl, setActiveUrl] = useState<string | null>(initialUrl)
  const [draftUrl, setDraftUrl] = useState(() => (initialUrl ? formatAddressInput(initialUrl) : ''))
  const [autoFollow, setAutoFollow] = useState(() => { const r = readBrowserStorageItem(PREVIEW_AUTO_FOLLOW_STORAGE_KEY); return r == null ? true : r === 'true' })
  const [loading, setLoading] = useState(false), [loadError, setLoadError] = useState<string | null>(null), [pageTitle, setPageTitle] = useState('')
  const [canGoBack, setCanGoBack] = useState(false), [canGoForward, setCanGoForward] = useState(false)
  const [iframeBack, setIframeBack] = useState<string[]>([]), [iframeForward, setIframeForward] = useState<string[]>([])
  const [iframeReloadNonce, setIframeReloadNonce] = useState(0), [previewNonce, setPreviewNonce] = useState(0)

  useEffect(() => { writeBrowserStorageItem(PREVIEW_AUTO_FOLLOW_STORAGE_KEY, String(autoFollow)) }, [autoFollow])
  useEffect(() => { if (activeUrl) writeBrowserStorageItem(PREVIEW_URL_STORAGE_KEY, activeUrl) }, [activeUrl])
  useEffect(() => {
    if (!normalizedPreferredUrl || preferredUrlRef.current === normalizedPreferredUrl) return
    preferredUrlRef.current = normalizedPreferredUrl; setAutoFollow(true); setActiveUrl(normalizedPreferredUrl)
    setDraftUrl(formatAddressInput(normalizedPreferredUrl)); setPageTitle(''); setLoading(true); setLoadError(null)
  }, [normalizedPreferredUrl])
  useEffect(() => {
    if (!autoFollow || !latestDetectedUrl || latestDetectedUrl === activeUrl) return
    setActiveUrl(latestDetectedUrl); setDraftUrl(formatAddressInput(latestDetectedUrl)); setPageTitle(''); setLoading(true); setLoadError(null)
  }, [activeUrl, autoFollow, latestDetectedUrl])
  useWebviewEvents({ webviewRef, useElectronWebview, activeUrl, nonce: previewNonce, setActiveUrl, setDraftUrl, setLoading, setLoadError, setPageTitle, setCanGoBack, setCanGoForward, loadFailedText: t('browserLoadFailed') })
  useEffect(() => {
    if (useElectronWebview || !activeUrl) return
    iframeLoadedUrlRef.current = null; setLoading(true); setLoadError(null)
    const id = window.setTimeout(() => { if (iframeLoadedUrlRef.current !== activeUrl) { setLoading(false); setLoadError(t('browserLoadFailed')) } }, 10000)
    return () => window.clearTimeout(id)
  }, [activeUrl, iframeReloadNonce, t, useElectronWebview])

  const actions = buildDevBrowserActions({
    activeUrl, useElectronWebview, webviewRef, iframeLoadedUrlRef, iframeBack, iframeForward, setAutoFollow,
    setLoadError, setPageTitle, setDraftUrl, setActiveUrl, setLoading, setCanGoBack, setCanGoForward,
    setIframeBack, setIframeForward, setIframeReloadNonce, setPreviewNonce, t
  })
  return {
    ...actions, webviewRef, iframeLoadedUrlRef, detectedUrls, latestDetectedUrl, useElectronWebview, activeUrl, draftUrl, setDraftUrl,
    autoFollow, setAutoFollow, loading, setLoading, loadError, setLoadError, pageTitle, iframeReloadNonce, previewNonce,
    canNavigateBack: useElectronWebview ? canGoBack : iframeBack.length > 0, canNavigateForward: useElectronWebview ? canGoForward : iframeForward.length > 0
  }
}
