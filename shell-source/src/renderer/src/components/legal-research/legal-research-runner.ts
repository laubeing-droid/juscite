import { resolveAgentTaskModel } from '../../agent/agent-task-model'
import { getProvider } from '../../agent/registry'
import { rendererRuntimeClient } from '../../agent/runtime-client'
import type { ChatBlock, ThreadDeltaEvent, ThreadEventSink, ToolEventPayload } from '../../agent/types'
import { bestAvailableLegalResearchText, splitLegalResearchMessage } from './legal-research-message'
import type { ResearchRecord, ResearchStep, ResearchUpdate } from './useLegalResearch'

export type WorkspaceRun = {
  id: string; status: string; error?: string; partialReport?: string; reportDocId?: string
  stages: { name: string; status: string; error?: string; artifactId?: string; turnId?: string; threadId?: string }[]
}
type ResearchBridge = (path: string, method: string, body?: string) => Promise<{ ok: boolean; body: string }>
export type PersistRecords = (next: ResearchRecord[] | ((prev: ResearchRecord[]) => ResearchRecord[])) => void
type TranslateFn = (key: string, opts?: Record<string, unknown>) => string

export const DEFAULT_RESEARCH_PROMPT =
  '请对以下法律问题进行多源调研：「{{query}}」。\n\n【重要要求】\n1. 所有可见内容使用中文，并在本轮直接交付最佳可用报告。\n2. 可在内部简要规划，但不要把单独规划或阶段播报作为唯一输出，也不要等待全部检索完成后才开始组织报告。\n3. 由 Agent 根据具体问题自主决定是否调用工具、调用次数和检索路径，不要求机械地调用任何来源。北大法宝或元典可作为法规与案例主来源；任一主来源已有可用内容后，不再为链接装饰或重复核验扩张检索。\n4. 只有在主要法律数据库均实际失败/无结果、存在重大效力冲突，或用户明确指定网页核验时，才按需使用一个权威网页替代来源。\n5. 某个来源或工具失败时停止反复重试，直接基于现有材料继续；资料无法核验时如实标注，不得阻塞或吞掉报告。\n6. 报告建议以 Markdown 分级标题区分结论、法律依据、相关案例、分析与风险提示、来源；保留真实 URL，没有 URL 时按数据库名称、法规名称和案号标注，不得猜测。'

export function iconForResearchTool(toolName?: string, summary?: string): string {
  const text = `${toolName ?? ''} ${summary ?? ''}`.toLowerCase()
  if (text.includes('search') || text.includes('搜索')) return 'search'
  if (text.includes('case') || text.includes('案例') || text.includes('判例')) return 'case'
  if (text.includes('paper') || text.includes('文献') || text.includes('cnki')) return 'literature'
  if (text.includes('regulation') || text.includes('law') || text.includes('法规') || text.includes('条文')) return 'regulation'
  if (text.includes('synthesis') || text.includes('summar') || text.includes('总结') || text.includes('综述')) return 'summary'
  if (text.includes('web') || text.includes('fetch') || text.includes('提取')) return 'web'
  return 'tool'
}

export function workspaceBridge(): ResearchBridge | undefined {
  const host = window as unknown as { jusciteRuntimeRequest?: ResearchBridge; dsGui?: { runtimeRequest?: ResearchBridge } }
  return host.jusciteRuntimeRequest ?? host.dsGui?.runtimeRequest
}

export async function workspaceRun(action: string, body?: object): Promise<WorkspaceRun> {
  const bridge = workspaceBridge()
  if (!bridge) throw new Error('工作区连接不可用')
  const response = await bridge('/v1/dsh/plugin-api/api/juscite-workspace/research/' + action, body ? 'POST' : 'GET', body ? JSON.stringify(body) : undefined)
  const payload = JSON.parse(response.body)
  if (!response.ok || !payload.ok) throw new Error(payload.error || '工作区操作未完成')
  return payload.run
}

export async function pollWorkspaceResearchRun(recordId: string, initial: WorkspaceRun, signal: AbortSignal, persist: PersistRecords): Promise<void> {
  let run = initial
  if (signal.aborted) { await workspaceRun('stop', { runId: run.id }); return }
  while (!signal.aborted) {
    const snap = run
    const steps: ResearchStep[] = snap.stages.map((s, i) => ({
      id: `${snap.id}-${i}`, tool: s.name, input: '', icon: iconForResearchTool(s.name),
      status: s.status === 'succeeded' ? 'done' : s.status === 'running' ? 'running' : s.status === 'queued' ? 'pending' : 'error',
      detail: s.status === 'stale' ? '来源已变化' : s.error, meta: { artifactId: s.artifactId, turnId: s.turnId }
    }))
    persist((prev) => prev.map((r) => r.id !== recordId ? r : {
      ...r, runId: snap.id, updatedAt: Date.now(), steps, reasoning: '', summary: snap.partialReport || r.summary,
      status: snap.status === 'running' ? 'running' : snap.status === 'succeeded' ? 'done' : 'error',
      error: snap.error || (snap.status === 'draft' ? '研究草稿待复核' : undefined)
    }))
    if (run.status !== 'running') break
    await new Promise((resolve) => window.setTimeout(resolve, 650))
    if (!signal.aborted) run = await workspaceRun('run?id=' + encodeURIComponent(run.id))
  }
}

function createResearchAccumulator(recordId: string, initialPlanning: string, persist: PersistRecords) {
  const segments = new Map<string, ResearchUpdate>()
  const order: string[] = []
  const toolSteps = new Map<string, ResearchStep>()
  const blocks = new Map<string, ChatBlock>()
  let planning = initialPlanning
  let pendingPatch: Partial<ResearchRecord> | null = null
  let frame = 0

  const flush = (): void => {
    frame = 0
    const patch = pendingPatch; pendingPatch = null
    if (!patch) return
    persist((prev) => prev.map((r) => r.id === recordId ? { ...r, ...patch, updatedAt: Date.now(), blocks: [...blocks.values()] } : r))
  }
  const schedule = (next: Partial<ResearchRecord>): void => {
    pendingPatch = { ...pendingPatch, ...next }
    if (!frame) frame = window.requestAnimationFrame(flush)
  }
  const commit = (next: Partial<ResearchRecord>): void => {
    schedule(next)
    if (frame) { window.cancelAnimationFrame(frame); frame = 0 }
    flush()
  }
  const flushUpdates = (): ResearchUpdate[] =>
    order.map((id) => segments.get(id)).filter((u): u is ResearchUpdate => Boolean(u?.text.trim()))
      .map((u) => ({ ...u, text: splitLegalResearchMessage(u.text).update })).filter((u) => Boolean(u.text.trim()))
  const latestReport = (): string => {
    for (let i = order.length - 1; i >= 0; i -= 1) {
      const report = splitLegalResearchMessage(segments.get(order[i])?.text ?? '').report
      if (report) return report
    }
    return ''
  }
  const bestText = (): string => bestAvailableLegalResearchText(order.map((id) => segments.get(id)?.text ?? ''), '')
  const completeUpdates = (): void => { for (const [id, u] of segments) segments.set(id, { ...u, completed: true }) }

  return {
    segments, order, toolSteps, blocks, getPlanning: () => planning, setPlanning: (p: string) => { planning = p },
    schedule, commit, flushUpdates, latestReport, bestText, completeUpdates
  }
}

type ResearchAcc = ReturnType<typeof createResearchAccumulator>

function buildResearchSink(params: {
  acc: ResearchAcc; trimmedQuery: string; t: TranslateFn; onDone: () => void; onTerminal: () => void
}): ThreadEventSink {
  const { acc, trimmedQuery, t, onDone, onTerminal } = params
  let surfacedError = ''
  const onDeltas = (deltas: ThreadDeltaEvent[]): void => {
    for (const d of deltas) {
      if (d.kind !== 'agent_message') continue
      const sid = d.itemId || 'assistant-current', prev = acc.segments.get(sid)
      if (!prev) { acc.completeUpdates(); acc.order.push(sid) }
      const text = `${prev?.text ?? ''}${d.text}`, createdAt = prev?.createdAt ?? new Date().toISOString()
      acc.segments.set(sid, { id: sid, text, createdAt, completed: false })
      const parts = splitLegalResearchMessage(text)
      if (parts.planning) acc.setPlanning(parts.planning)
      acc.blocks.set(sid, { kind: 'assistant', id: sid, createdAt, text: text.trim() })
    }
    acc.schedule({ updates: acc.flushUpdates(), summary: acc.latestReport(), planning: acc.getPlanning() })
  }
  const onTool = (ev: ToolEventPayload): void => {
    acc.completeUpdates()
    const isErr = ev.status === 'error', status = isErr ? 'error' : ev.status === 'success' ? 'done' : ev.status
    const output = isErr ? `调用失败：${ev.detail || '未知错误'}，将尝试其他方法...` : ev.detail
    const prev = acc.toolSteps.get(ev.itemId)
    acc.toolSteps.set(ev.itemId, prev
      ? { ...prev, status, output, detail: ev.detail, meta: ev.meta }
      : { id: ev.itemId, tool: ev.summary || t('legalResearchToolUnknown'), icon: isErr ? 'error' : iconForResearchTool(ev.meta?.toolName as string | undefined, ev.summary), status, input: trimmedQuery, output, detail: ev.detail, meta: ev.meta })
    acc.blocks.set(ev.itemId, { kind: 'tool', id: ev.itemId, createdAt: new Date().toISOString(), summary: ev.summary || t('legalResearchToolUnknown'), status: ev.status, toolKind: ev.toolKind, detail: ev.detail, filePath: ev.filePath, meta: ev.meta })
    acc.schedule({ steps: [...acc.toolSteps.values()], updates: acc.flushUpdates() })
  }
  return {
    onSeq: () => {}, onCompaction: () => {}, onApproval: () => {}, onUserInput: () => {}, onUserInputStatus: () => {}, onGoal: () => {},
    onDeltas, onTool,
    onUserMessage: (ev) => { acc.blocks.set(ev.itemId || 'user', { kind: 'user', id: ev.itemId || 'user', createdAt: ev.createdAt || new Date().toISOString(), text: ev.text, modelLabel: ev.modelLabel }); acc.schedule({}) },
    onTurnComplete: () => {
      onTerminal(); acc.completeUpdates()
      const finalReport = acc.bestText()
      acc.commit(finalReport
        ? { status: 'done', updates: acc.flushUpdates(), summary: finalReport, planning: acc.getPlanning(), error: undefined }
        : { status: 'error', updates: acc.flushUpdates(), summary: '', planning: acc.getPlanning(), error: t('legalResearchIncompleteReport', { defaultValue: '调研已结束，但没有收到可展示内容。' }) })
      onDone()
    },
    onError: (err: Error) => {
      onTerminal(); acc.completeUpdates()
      const raw = err.message?.trim() || ''
      if (!surfacedError && raw && !/juscite turn failed/i.test(raw)) surfacedError = raw
      const partial = acc.bestText()
      acc.commit({
        status: 'error', updates: acc.flushUpdates(), summary: partial, planning: acc.getPlanning(),
        error: partial ? '调研未完成，已保留草稿' : surfacedError ? `${t('legalResearchTurnFailed')}${surfacedError}` : t('legalResearchTurnFailed')
      })
      onDone()
    }
  }
}

async function reconcileResearchStreamEnd(threadId: string, acc: ResearchAcc, t: TranslateFn): Promise<void> {
  try {
    const detail = await getProvider().getThreadDetail(threadId)
    if (detail?.latestTurnId && detail.threadStatus !== 'running') {
      const recovered: ResearchUpdate[] = [], texts: string[] = []
      let planning = acc.getPlanning()
      for (const b of detail.blocks ?? []) {
        if (b.kind !== 'assistant' || typeof b.text !== 'string' || !b.text.trim()) continue
        texts.push(b.text)
        const parts = splitLegalResearchMessage(b.text)
        if (parts.planning) planning = parts.planning
        if (parts.update) recovered.push({ id: b.id, text: parts.update, createdAt: b.createdAt ?? new Date().toISOString(), completed: true })
      }
      const best = bestAvailableLegalResearchText(texts, '')
      if (recovered.length > 0 || best) {
        acc.order.length = 0; acc.segments.clear()
        for (const u of recovered) { acc.segments.set(u.id, u); acc.order.push(u.id) }
        acc.commit({ status: 'error', updates: acc.flushUpdates(), summary: best, planning: planning || acc.getPlanning(), error: best ? '已恢复草稿，回合终态未确认' : t('legalResearchIncompleteReport', { defaultValue: '调研已结束，但没有收到可展示内容。' }) })
        return
      }
    }
  } catch { /* best-effort reconcile */ }
  acc.commit({ status: 'error', error: t('legalResearchStreamEnded'), updates: acc.flushUpdates(), summary: acc.bestText() })
}

export async function runSingleAgentResearch(params: {
  recordId: string; trimmedQuery: string; prompt: string; immediatePlanning: string; composerModel: string
  signal: AbortSignal; persist: PersistRecords; t: TranslateFn; setDone: () => void
  onThreadMeta: (meta: { threadId?: string; turnId?: string; bestText?: () => string }) => void
}): Promise<void> {
  const { recordId, trimmedQuery, prompt, immediatePlanning, composerModel, signal, persist, t, setDone, onThreadMeta } = params
  const provider = getProvider(), settings = await rendererRuntimeClient.getSettings()
  const model = resolveAgentTaskModel(composerModel, settings.agents.juscite.model)
  const thread = await provider.createThread({ workspace: '~/.juscite/research-workspace', title: `${t('legalResearch')}: ${trimmedQuery.slice(0, 60)}`, mode: 'agent', model })
  onThreadMeta({ threadId: thread.id })
  persist((prev) => prev.map((r) => r.id === recordId ? { ...r, threadId: thread.id } : r))
  const sent = await provider.sendUserMessage(thread.id, prompt, { mode: 'agent', model })
  onThreadMeta({ turnId: sent.turnId })
  persist((prev) => prev.map((r) => r.id === recordId ? { ...r, turnId: sent.turnId } : r))
  const acc = createResearchAccumulator(recordId, immediatePlanning, persist)
  onThreadMeta({ bestText: acc.bestText })
  let terminal = false
  const sink = buildResearchSink({ acc, trimmedQuery, t, onDone: setDone, onTerminal: () => { terminal = true } })
  await provider.subscribeThreadEvents(thread.id, 0, sink, signal)
  if (!signal.aborted && !terminal) { await reconcileResearchStreamEnd(thread.id, acc, t); setDone() }
  if (signal.aborted && !terminal) acc.commit({})
}
