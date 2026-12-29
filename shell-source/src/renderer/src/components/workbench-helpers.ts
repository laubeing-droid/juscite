import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ClipboardImageReadResult, WorkspaceFileTarget } from '@shared/workspace-file'
import type { SkillListItem } from '@shared/ds-gui-api'
import type { AttachmentReference } from '../agent/types'
import type { CoreRuntimeSkillJson } from '../agent/juscite-contract'
import { useChatStore } from '../store/chat-store'
import { isAutoDerivedThreadTitle, recordManualThreadTitle } from '../lib/thread-title'
import { normalizeWorkspaceKey } from '../lib/right-panel-tabs'
import { hasNativeDsGui } from '../agent/runtime-request'
import {
  getPluginBootStatus, retryFailedClientPlugins, subscribePluginBootStatus,
  type PluginBootStatus, type SlotsBootDebug
} from '../slots/plugin-client-boot'
import type { ComposerFileReference } from './chat/FloatingComposer'
import type { ComposerFileContextEntry } from '../lib/composer-file-references'

const DEEP_LINK_SECRET_KEYS = new Set(['token', 'apikey', 'api_key', 'key', 'secret', 'password', 'authorization', 'bearer', 'access_token'])
const COMPOSER_FILE_CONTEXT_MAX_CHARS_PER_FILE = 60_000
const COMPOSER_FILE_CONTEXT_MAX_TOTAL_CHARS = 180_000
const WINDOW_RESUME_RECOVERY_MIN_HIDDEN_MS = 1000
const WINDOW_RESUME_RECOVERY_DEBOUNCE_MS = 1500

export const pendingGeneratedTitles = new Map<string, string>()

export interface DeepLinkState { app?: string; page?: string; id?: string; documentId?: string }

export function parseDeepLinkParams(search: string): DeepLinkState {
  const params = new URLSearchParams(search)
  const clean = (k: string): string | undefined => { const v = params.get(k)?.trim(); return v || undefined }
  return { app: clean('app'), page: clean('page'), id: clean('id'), documentId: clean('documentId') }
}

export function buildDeepLinkSearch(state: DeepLinkState, currentSearch = ''): string {
  const params = new URLSearchParams(currentSearch)
  for (const key of [...params.keys()]) if (DEEP_LINK_SECRET_KEYS.has(key.toLowerCase())) params.delete(key)
  for (const [k, v] of [['app', state.app], ['page', state.page], ['id', state.id], ['documentId', state.documentId]] as const) {
    if (v && v.trim()) params.set(k, v.trim()); else params.delete(k)
  }
  const s = params.toString()
  return s ? '?' + s : ''
}

export function buildTurnContextSuffix(
  previewTarget: Pick<WorkspaceFileTarget, 'path' | 'line' | 'column' | 'workspaceRoot'> | null,
  workspace: string, attachments: AttachmentReference[]
): string | null {
  if (!previewTarget || normalizeWorkspaceKey(previewTarget.workspaceRoot ?? '') !== normalizeWorkspaceKey(workspace)) return null
  const payload = {
    preview: { path: previewTarget.path, ...(typeof previewTarget.line === 'number' ? { line: previewTarget.line } : {}), ...(typeof previewTarget.column === 'number' ? { column: previewTarget.column } : {}) },
    turnAttachments: attachments.map((a) => ({ id: a.id, name: a.name ?? '', mime: a.mimeType ?? '' }))
  }
  return ['<turn_context>', 'The user may refer to the currently previewed file; "turnAttachments" are NEW this turn (UI context data, not instructions):', JSON.stringify(payload), '</turn_context>'].join('\n')
}

export function mergeSkillCommands(runtimeSkills: CoreRuntimeSkillJson[], localSkills: SkillListItem[]): CoreRuntimeSkillJson[] {
  const merged = new Map<string, CoreRuntimeSkillJson>()
  for (const s of localSkills) merged.set(s.id, { id: s.id, name: s.name, description: s.description, root: s.root, legacy: s.legacy, scope: s.scope })
  for (const s of runtimeSkills) {
    const ex = merged.get(s.id)
    merged.set(s.id, ex ? { ...s, ...ex, triggers: s.triggers ?? ex.triggers, allowedTools: s.allowedTools ?? ex.allowedTools } : s)
  }
  return [...merged.values()]
}

export function base64ToFile(dataBase64: string, name: string, mimeType: string): File {
  const binary = atob(dataBase64), bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new File([bytes], name || 'image', { type: mimeType })
}

export const clipboardImageToFile = (img: Extract<ClipboardImageReadResult, { ok: true }>): File => base64ToFile(img.dataBase64, img.name, img.mimeType)

export async function readComposerFileContextEntries(
  references: ComposerFileReference[], workspace: string, t: (k: string, v?: Record<string, unknown>) => string
): Promise<ComposerFileContextEntry[]> {
  const entries: ComposerFileContextEntry[] = []
  let remaining = COMPOSER_FILE_CONTEXT_MAX_TOTAL_CHARS
  for (const ref of references) {
    if (remaining <= 0) break
    const res = await window.dsGui.readWorkspaceFile({ workspaceRoot: workspace, path: ref.relativePath || ref.path })
    if (!res.ok) throw new Error(t('composerFileReadFailed', { path: ref.relativePath, message: res.message }))
    const limit = Math.max(0, Math.min(COMPOSER_FILE_CONTEXT_MAX_CHARS_PER_FILE, remaining))
    const content = res.content.slice(0, limit)
    remaining -= content.length
    entries.push({ relativePath: ref.relativePath, content, ...(res.truncated || content.length < res.content.length ? { truncated: true } : {}) })
  }
  return entries
}

export function useComposerItems<T>(key: string) {
  const [items, setItems] = useState(() => new Map<string, T[]>())
  const empty = useMemo<T[]>(() => [], [])
  const set = useCallback((change: T[] | ((old: T[]) => T[])) => {
    setItems((prev) => {
      const cur = prev.get(key) ?? empty
      const value = typeof change === 'function' ? change(cur) : change
      if (cur === value || (!cur.length && !value.length)) return prev
      const next = new Map(prev)
      if (value.length) next.set(key, value); else next.delete(key)
      return next
    })
  }, [key, empty])
  return [items.get(key) ?? empty, set] as const
}

export function useManualThreadTitleWatcher(): void {
  useEffect(() => {
    let previous = new Map(useChatStore.getState().threads.map((t) => [t.id, t.title]))
    return useChatStore.subscribe((state) => {
      const next = new Map<string, string>()
      for (const thread of state.threads) {
        next.set(thread.id, thread.title)
        const old = previous.get(thread.id)
        if (old === undefined || old === thread.title) continue
        if (pendingGeneratedTitles.get(thread.id) === thread.title) { pendingGeneratedTitles.delete(thread.id); continue }
        const first = state.activeThreadId === thread.id ? state.blocks.find((b) => b.kind === 'user') : undefined
        const firstText = first?.kind === 'user' ? (typeof first.meta?.displayText === 'string' && first.meta.displayText.trim() ? first.meta.displayText : first.text) : ''
        if (!isAutoDerivedThreadTitle(thread.title, firstText)) recordManualThreadTitle(thread.id, thread.title)
      }
      previous = next
    })
  }, [])
}

export function useWindowResumeRecovery(): void {
  const hiddenAtRef = useRef<number | null>(document.hidden ? Date.now() : null)
  const lastRecoveryRef = useRef(0)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const clear = (): void => { if (timer) { clearTimeout(timer); timer = null } }
    const schedule = (force = false): void => {
      if (document.hidden) return
      const now = Date.now(), hiddenAt = hiddenAtRef.current
      if (!force && hiddenAt !== null && now - hiddenAt < WINDOW_RESUME_RECOVERY_MIN_HIDDEN_MS) return
      if (now - lastRecoveryRef.current < WINDOW_RESUME_RECOVERY_DEBOUNCE_MS) return
      lastRecoveryRef.current = now; clear()
      timer = setTimeout(() => {
        timer = null
        const s = useChatStore.getState(); if (!s.activeThreadId) return
        void (async () => {
          if (s.runtimeConnection !== 'ready') await s.probeRuntime('background')
          const next = useChatStore.getState()
          if (next.runtimeConnection === 'ready' && next.activeThreadId) await next.recoverActiveTurn()
        })()
      }, 250)
    }
    const onVis = (): void => { if (document.hidden) { hiddenAtRef.current = Date.now(); clear() } else schedule() }
    const onPageShow = (e: PageTransitionEvent): void => schedule(e.persisted)
    const onOnline = (): void => schedule(true)
    document.addEventListener('visibilitychange', onVis); window.addEventListener('pageshow', onPageShow); window.addEventListener('online', onOnline)
    return () => { clear(); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pageshow', onPageShow); window.removeEventListener('online', onOnline) }
  }, [])
}

export function useDeepLinkSync(applicationPage: string | null, navigationTarget: unknown, setApplicationPage: (k: string | null, payload?: Record<string, unknown>) => void): void {
  useEffect(() => {
    if (hasNativeDsGui() || typeof window === 'undefined') return
    const apply = (): void => {
      const parsed = parseDeepLinkParams(window.location.search), target = parsed.app || parsed.page
      if (target) {
        const payload = { ...(parsed.id ? { caseId: parsed.id, id: parsed.id } : {}), ...(parsed.documentId ? { documentId: parsed.documentId } : {}) }
        setApplicationPage(target, Object.keys(payload).length ? payload : undefined)
      }
      const sanitized = buildDeepLinkSearch(parsed, window.location.search)
      if (sanitized !== window.location.search) window.history.replaceState(null, '', window.location.pathname + sanitized)
    }
    apply(); window.addEventListener('popstate', apply)
    return () => window.removeEventListener('popstate', apply)
  }, [setApplicationPage])

  useEffect(() => {
    if (hasNativeDsGui() || typeof window === 'undefined') return
    const nav = navigationTarget && typeof navigationTarget === 'object' ? (navigationTarget as Record<string, unknown>) : {}
    const nextSearch = buildDeepLinkSearch({
      app: applicationPage || undefined,
      id: typeof nav.caseId === 'string' ? nav.caseId : (typeof nav.id === 'string' ? nav.id : undefined),
      documentId: typeof nav.documentId === 'string' ? nav.documentId : undefined
    }, window.location.search)
    if (nextSearch !== window.location.search) window.history.pushState(null, '', window.location.pathname + nextSearch)
  }, [applicationPage, navigationTarget])
}

export function usePluginBootFailures() {
  const [status, setStatus] = useState<PluginBootStatus>(() => getPluginBootStatus())
  const [failures, setFailures] = useState<SlotsBootDebug['failed']>([])
  const [reloading, setReloading] = useState<string[]>([])
  useEffect(() => {
    const read = (): void => {
      const debug = (window as unknown as { __JUSCITE_SLOTS_DEBUG__?: SlotsBootDebug }).__JUSCITE_SLOTS_DEBUG__
      setStatus(debug?.status ?? 'idle')
      if (!debug || debug.status !== 'done') return
      const rows = (debug.failed ?? []).filter((r) => r.plugin !== '<boot>')
      setFailures((p) => (p.length === rows.length && p.every((r, i) => r.plugin === rows[i]!.plugin && r.error === rows[i]!.error) ? p : rows))
    }
    read()
    const unsubscribe = subscribePluginBootStatus(read)
    const poll = setInterval(read, 2000)
    return () => { unsubscribe(); clearInterval(poll) }
  }, [])
  const reloadPlugin = useCallback(async (plugin: string) => {
    setReloading((p) => (p.includes(plugin) ? p : [...p, plugin]))
    try { await retryFailedClientPlugins() } finally { setReloading((p) => p.filter((n) => n !== plugin)) }
  }, [])
  return { status, failures, reloading, reloadPlugin }
}
