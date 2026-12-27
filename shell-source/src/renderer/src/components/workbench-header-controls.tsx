import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { getProvider } from '../agent/registry'
import { useChatStore } from '../store/chat-store'
import { forgetManualThreadTitle, generateAndApplyThreadTitle, isManualThreadTitle, threadTitleFailureNotice } from '../lib/thread-title'
import { SlotOutlet } from '../slots/SlotOutlet'
import type { SlotsBootDebug } from '../slots/plugin-client-boot'
import type { AttachmentReference } from '../agent/types'
import { base64ToFile, pendingGeneratedTitles } from './workbench-helpers'

async function runThreadTitleGeneration(threadId: string, composerModel: string, abort: AbortController): Promise<string> {
  const state = useChatStore.getState(), target = state.threads.find((t) => t.id === threadId)
  if (!target) return ''
  if (state.runtimeConnection !== 'ready') return threadTitleFailureNotice('turn_failed')
  const firstUser = (state.activeThreadId === threadId ? state.blocks : []).find((b) => b.kind === 'user')
  const firstText = firstUser?.kind === 'user' ? (typeof firstUser.meta?.displayText === 'string' && firstUser.meta.displayText.trim() ? firstUser.meta.displayText : firstUser.text) : ''
  if (isManualThreadTitle(threadId, target.title)) return threadTitleFailureNotice('manual_title')
  if (!firstText.trim()) return threadTitleFailureNotice('empty_prompt')
  try {
    const res = await generateAndApplyThreadTitle({
      provider: getProvider(), threadId, currentTitle: target.title, firstUserMessage: firstText,
      ...(target.workspace ? { workspace: target.workspace } : {}),
      ...(target.model || composerModel ? { model: target.model || composerModel } : {}),
      signal: abort.signal,
      isManuallyTitled: () => isManualThreadTitle(threadId, useChatStore.getState().threads.find((t) => t.id === threadId)?.title ?? ''),
      renameThread: async (id, title) => {
        pendingGeneratedTitles.set(id, title)
        try { forgetManualThreadTitle(id); await useChatStore.getState().renameThread(id, title) }
        finally { pendingGeneratedTitles.delete(id) }
      }
    })
    return res.ok ? '标题已生成' : threadTitleFailureNotice(res.code)
  } catch { return threadTitleFailureNotice('turn_failed') }
}

export function ThreadTitleGenerateControl({ threadId, className = '' }: { threadId: string | null; className?: string }): ReactElement {
  const composerModel = useChatStore((s) => s.composerModel)
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  useEffect(() => () => abortRef.current?.abort(), [])

  const startGeneration = async (): Promise<void> => {
    if (busy || !threadId) return
    const abort = new AbortController(); abortRef.current = abort; setBusy(true); setNotice('')
    try { const msg = await runThreadTitleGeneration(threadId, composerModel, abort); if (msg) setNotice(msg) }
    finally { abortRef.current = null; setBusy(false) }
  }

  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 ${className}`} data-thread-title-control>
      <button type="button" data-thread-title-generate aria-busy={busy} disabled={busy || !threadId} onClick={() => void startGeneration()} className="shrink-0 rounded-full border border-ds-border bg-ds-card px-2.5 py-1 text-[11.5px] font-medium text-ds-muted hover:bg-ds-hover hover:text-ds-ink disabled:opacity-50">{busy ? '生成中…' : '生成标题'}</button>
      {busy ? <button type="button" data-thread-title-cancel onClick={() => abortRef.current?.abort()} className="shrink-0 rounded-full border border-ds-border px-2.5 py-1 text-[11.5px] font-medium text-ds-muted hover:bg-ds-hover">取消生成</button> : null}
      {notice ? <span role="status" data-thread-title-notice className="shrink-0 text-[11.5px] text-ds-faint">{notice}</span> : null}
    </span>
  )
}

export function WorkbenchBalanceChip(): ReactElement {
  const [state, setState] = useState<{ text: string; stale: boolean; code: string | null }>({ text: '余额 —', stale: false, code: null })
  useEffect(() => {
    let active = true
    const bridge = typeof window !== 'undefined' ? window.dsGui : undefined
    if (!bridge || typeof bridge.getBalance !== 'function') return
    void bridge.getBalance()
      .then((s) => { if (active) setState(s.ok ? { text: `${s.currency} ${s.current.toFixed(2)}`, stale: false, code: null } : { text: '余额未查询', stale: false, code: s.code }) })
      .catch(() => { if (active) setState({ text: '余额不可用', stale: false, code: 'balance_unavailable' }) })
    return () => { active = false }
  }, [])
  const refresh = async (): Promise<void> => {
    const bridge = typeof window !== 'undefined' ? window.dsGui : undefined
    if (!bridge || typeof bridge.refreshBalance !== 'function') return
    try {
      const s = await bridge.refreshBalance()
      setState((p) => (s.ok ? { text: `${s.currency} ${s.current.toFixed(2)}`, stale: false, code: null } : { ...p, stale: true, code: s.code }))
    } catch { setState((p) => ({ ...p, stale: true, code: 'balance_unavailable' })) }
  }
  return (
    <button type="button" data-workbench-balance title={state.code ?? 'DeepSeek 余额快照（点击刷新）'} onClick={() => void refresh()} className="shrink-0 rounded-full border border-ds-border bg-ds-card px-2.5 py-1 text-[11.5px] font-medium text-ds-muted hover:bg-ds-hover">
      {state.text}{state.stale ? ' · 已过期' : ''}
    </button>
  )
}

type AppPageProps = {
  pageKey: string; retained?: boolean; activeApplicationPage: string | null; activeThreadId: string | null
  navigationTarget: unknown; pendingIntent?: { id: string } | null
  setApplicationPage: (k: string | null, p?: Record<string, unknown>) => void; openThread: (id: string) => void
  applicationThreadRef: React.MutableRefObject<string | null>; attachingTranscriptRef: React.MutableRefObject<boolean>
  attachmentUploadEnabled: boolean; composerAttachments: AttachmentReference[]
  handlePickAttachments: (files: File[], currentThread?: () => boolean) => Promise<boolean | void>
  setInput: (v: string | ((c: string) => string)) => void
  bootFailures: SlotsBootDebug['failed']; reloadingPlugins: string[]; onReloadPlugin: (plugin: string) => void
}

function buildAppPageCallbacks(p: AppPageProps) {
  const { pageKey: key, activeThreadId, setApplicationPage, openThread, applicationThreadRef, attachingTranscriptRef, attachmentUploadEnabled, composerAttachments, handlePickAttachments, setInput } = p
  return {
    attachSourcePage: async (thread: string, runId: string, page: string) => {
      const current = () => key === 'case-visualization' && !!thread && thread === activeThreadId && thread === useChatStore.getState().activeThreadId && useChatStore.getState().applicationPage === key
      if (!current() || !/^[a-f0-9-]{36}$/.test(runId) || !/^s[1-9]\d?-p\d{4}\.jpg$/.test(page)) throw Error('请重新核对当前会话和来源页')
      if (attachingTranscriptRef.current || !attachmentUploadEnabled) throw Error('当前未开启附件功能')
      const name = `原件读图-${runId}-${page}`
      if (composerAttachments.some((i) => i.name === name)) throw Error('该页已在当前草稿中')
      attachingTranscriptRef.current = true
      try {
        const q = new URLSearchParams({ threadId: thread, runId, name: page, encoding: 'base64', sourcePage: '1' })
        const res = await window.dsGui.runtimeRequest('/v1/dsh/plugin-api/api/juscite-viz/viz-run/artifact?' + q, 'GET')
        if (!res.ok || !current()) throw Error('会话已切换或该页不可导出')
        const data = JSON.parse(res.body).contentBase64
        if (typeof data !== 'string' || !data.startsWith('/9j/') || data.length > 12 * 1024 * 1024) throw Error('页图无效或超出附件限制')
        if (!await handlePickAttachments([base64ToFile(data, name, 'image/jpeg')], current) || !current()) throw Error('附件未加入或会话已切换')
        setApplicationPage(null)
      } finally { attachingTranscriptRef.current = false }
    },
    attachTranscript: async (thread: string, job: string, ids: number[], text: string) => {
      const current = () => !!thread && thread === activeThreadId && thread === useChatStore.getState().activeThreadId
      if (!current() || key !== 'workspace-video' || useChatStore.getState().applicationPage !== key || !/^[a-f0-9]{12}$/.test(job) || !text.trim() || !ids.length || ids.some((id) => !Number.isSafeInteger(id) || id < 0)) throw Error('请重新选择当前会话和转写片段')
      if (attachingTranscriptRef.current || !attachmentUploadEnabled) throw Error('当前会话暂不可附入')
      const prefix = `转写-${job}-`
      const dup = composerAttachments.some((i) => i.name?.startsWith(prefix) && i.name.slice(prefix.length, -4).split('_').some((id) => ids.includes(Number(id))))
      if (dup || new Set(ids).size !== ids.length) throw Error('已有片段在当前草稿中')
      const name = `${prefix}${ids.join('_')}.txt`
      if (name.length > 180) throw Error('请分批附入所选片段')
      attachingTranscriptRef.current = true
      try {
        if (!await handlePickAttachments([new File([text], name, { type: 'text/plain' })], current) || !current()) throw Error('附件未能提交或会话已切换')
        setApplicationPage(null)
      } finally { attachingTranscriptRef.current = false }
    },
    insertApplicationDraft: (text: string, expectedThreadId?: string) => {
      if (!text.trim() || (expectedThreadId !== undefined && (!expectedThreadId || expectedThreadId !== useChatStore.getState().activeThreadId || expectedThreadId !== activeThreadId))) return false
      setInput((ex) => (ex ? `${ex}\n${text}` : text)); setApplicationPage(null); return true
    },
    onAskAgent: async (text: string) => {
      if (!useChatStore.getState().activeThreadId) { await useChatStore.getState().createThread(); applicationThreadRef.current = useChatStore.getState().activeThreadId }
      const store = useChatStore.getState()
      if (!store.activeThreadId) throw new Error('尚未建立工作对话，请检查工作文件夹与连接')
      store.openApplicationPage(key)
      const sideId = await store.spawnSideConversation(text, { carryContext: false })
      if (!sideId) throw new Error(useChatStore.getState().error || '未能启动文书对话')
      return sideId
    },
    openDraftThread: (id: string) => { setApplicationPage(null); if (id !== activeThreadId) openThread(id) }
  }
}

export function WorkbenchApplicationPage(p: AppPageProps): ReactElement {
  const hidden = Boolean(p.retained && p.activeApplicationPage !== p.pageKey)
  const callbacks = buildAppPageCallbacks(p)
  return (
    <div className="ds-no-drag flex min-h-0 flex-1 flex-col" data-application-page={p.pageKey} hidden={hidden} style={hidden ? { display: 'none' } : undefined}>
      <div className="flex shrink-0 items-center justify-between border-b border-ds-border px-4 py-2">
        <button type="button" onClick={() => p.setApplicationPage(null)} className="rounded px-2 py-1 text-[13px] hover:bg-ds-hover">返回工作台</button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        {p.bootFailures.length > 0 ? (
          <div className="flex flex-col gap-1.5 px-4 py-2" data-plugin-boot-failures="">
            {p.bootFailures.map((row) => (
              <div key={row.plugin} role="alert" data-plugin-boot-failure={row.plugin} className="flex items-center justify-between gap-2 rounded border border-ds-border bg-ds-card px-3 py-2 text-[12.5px]">
                <span className="min-w-0 truncate text-ds-text">插件 {row.plugin} 加载失败（{row.error}）</span>
                <button type="button" disabled={p.reloadingPlugins.includes(row.plugin)} onClick={() => p.onReloadPlugin(row.plugin)} className="shrink-0 rounded px-2 py-1 text-[12.5px] hover:bg-ds-hover">{p.reloadingPlugins.includes(row.plugin) ? '重载中…' : '重载插件'}</button>
              </div>
            ))}
          </div>
        ) : null}
        <SlotOutlet slot="sidebar.pages" keyedValue={p.pageKey} ownerProps={{
          activeThreadId: p.activeThreadId, onSelectThread: p.openThread,
          navigationTarget: p.activeApplicationPage === p.pageKey ? p.navigationTarget : undefined,
          onNavigateApplication: p.setApplicationPage,
          pendingIntent: p.activeApplicationPage === p.pageKey ? p.pendingIntent : undefined,
          ackApplicationIntent: (id: string) => useChatStore.getState().ackApplicationIntent(id, p.pageKey),
          runApplicationIntent: (intent: { id: string } | null, handle: () => void) => { if (intent && useChatStore.getState().claimApplicationIntent(intent.id, p.pageKey)) handle() },
          ...callbacks
        }} />
      </div>
    </div>
  )
}
