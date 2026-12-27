import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChatBlock } from '../../agent/types'
import { useChatStore } from '../../store/chat-store'
import { applyLegalResearchSummaryEdit } from './legal-research-records'
import { buildImmediateResearchPlan } from './legal-research-plan'
import {
  DEFAULT_RESEARCH_PROMPT, pollWorkspaceResearchRun, runSingleAgentResearch,
  workspaceBridge, workspaceRun, type WorkspaceRun
} from './legal-research-runner'

type ResearchStepStatus = 'pending' | 'running' | 'done' | 'error'

export interface ResearchStep {
  id: string; tool: string; icon: string; status: ResearchStepStatus; input: string
  output?: string; detail?: string; meta?: Record<string, unknown>
}
export interface ResearchUpdate { id: string; text: string; createdAt: string; completed?: boolean }
export interface ResearchRecord {
  runId?: string; id: string; query: string; timestamp: string; updatedAt?: number
  status: 'running' | 'done' | 'error'; blocks: ChatBlock[]; steps: ResearchStep[]; updates: ResearchUpdate[]
  summary: string; editedSummary?: string; reportRevision?: number; reasoning: string
  planning?: string; threadId: string; turnId?: string; error?: string
}

const STORAGE_KEY = 'juscite.legal-research.records'
const RECORDS_PERSIST_DELAY_MS = 240

function loadRecords(): ResearchRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) as ResearchRecord[] : []
    return Array.isArray(parsed) ? parsed.map((r) => ({ ...r, blocks: r.blocks ?? [], steps: r.steps ?? [], updates: r.updates ?? [] })) : []
  } catch { return [] }
}

function usePersistedResearchRecords() {
  const [records, setRecords] = useState<ResearchRecord[]>(loadRecords)
  const recordsRef = useRef(records)
  const timerRef = useRef<number | null>(null)
  useEffect(() => {
    recordsRef.current = records
    if (timerRef.current !== null) return
    timerRef.current = window.setTimeout(() => { timerRef.current = null; localStorage.setItem(STORAGE_KEY, JSON.stringify(recordsRef.current)) }, RECORDS_PERSIST_DELAY_MS)
  }, [records])
  useEffect(() => () => {
    if (timerRef.current !== null) { window.clearTimeout(timerRef.current); timerRef.current = null }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(recordsRef.current))
  }, [])
  const persist = useCallback((next: ResearchRecord[] | ((prev: ResearchRecord[]) => ResearchRecord[])) => {
    setRecords((prev) => (typeof next === 'function' ? next(prev) : next))
  }, [])
  return { records, persist }
}

function recordRunFailure(persist: (fn: (prev: ResearchRecord[]) => ResearchRecord[]) => void, recordId: string, trimmedQuery: string, threadId: string, turnId: string, partial: string, message: string): void {
  persist((prev) => prev.some((r) => r.id === recordId)
    ? prev.map((r) => r.id === recordId ? { ...r, status: 'error', updatedAt: Date.now(), summary: partial || r.summary, error: partial ? '调研未完成，已保留部分草稿' : `调研启动失败：${message}` } : r)
    : [{ id: recordId, query: trimmedQuery, timestamp: new Date().toLocaleString('zh-CN', { hour12: false }), updatedAt: Date.now(), status: 'error', blocks: [], steps: [], updates: [], summary: '', reasoning: '', threadId, turnId, error: `初始化遇到问题：${message}` }, ...prev])
}

async function tryWorkspaceDispatch(query: string, mode: 'single' | 'strict'): Promise<WorkspaceRun | undefined> {
  if (!workspaceBridge()) { if (mode === 'strict') throw new Error('工作区不可达，无法启动严格模式'); return undefined }
  try { return await workspaceRun('run', { query, mode }) }
  catch (e) { if (mode !== 'single' || !/ECONNREFUSED|ERR_CONNECTION_REFUSED/.test(String(e))) throw e; return undefined }
}

export function useLegalResearch() {
  const { t } = useTranslation('common')
  const composerModel = useChatStore((s) => s.composerModel)
  const { records, persist } = usePersistedResearchRecords()
  const [activeRecordId, setActiveRecordId] = useState<string | null>(null)
  const [isResearching, setIsResearching] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const activeRecord = records.find((r) => r.id === activeRecordId) ?? null

  const resumeResearch = useCallback(async () => {
    if (!activeRecord?.runId || isResearching) return
    const controller = new AbortController(); abortRef.current = controller; setIsResearching(true)
    try { await pollWorkspaceResearchRun(activeRecord.id, await workspaceRun('run', { resumeRunId: activeRecord.runId }), controller.signal, persist) }
    catch (e) { persist((prev) => prev.map((r) => r.id === activeRecord.id ? { ...r, status: 'error', error: String(e) } : r)) }
    finally { if (abortRef.current === controller) setIsResearching(false) }
  }, [activeRecord, isResearching, persist])

  const runResearch = useCallback(async (query: string, mode: 'single' | 'strict' = 'single') => {
    if (!query.trim() || isResearching) return
    const trimmedQuery = query.trim(), recordId = `research-${Date.now()}`
    abortRef.current?.abort(); abortRef.current = new AbortController(); const signal = abortRef.current.signal
    setIsResearching(true)
    const immediatePlanning = buildImmediateResearchPlan(trimmedQuery)
    persist((prev) => [{ id: recordId, query: trimmedQuery, timestamp: new Date().toLocaleString('zh-CN', { hour12: false }), updatedAt: Date.now(), status: 'running', blocks: [], steps: [], updates: [], summary: '', reasoning: '', planning: immediatePlanning, threadId: '' }, ...prev])
    setActiveRecordId(recordId)
    let threadId = '', turnId = '', bestText = (): string => ''
    try {
      const started = await tryWorkspaceDispatch(trimmedQuery, mode)
      if (started) { await pollWorkspaceResearchRun(recordId, started, signal, persist); if (abortRef.current?.signal === signal) setIsResearching(false); return }
      if (signal.aborted) return
      const prompt = t('legalResearchAgentPrompt', { query: trimmedQuery, defaultValue: DEFAULT_RESEARCH_PROMPT })
      await runSingleAgentResearch({
        recordId, trimmedQuery, prompt, immediatePlanning, composerModel, signal, persist, t, setDone: () => setIsResearching(false),
        onThreadMeta: (m) => { if (m.threadId) threadId = m.threadId; if (m.turnId) turnId = m.turnId; if (m.bestText) bestText = m.bestText }
      })
    } catch (err) {
      recordRunFailure(persist, recordId, trimmedQuery, threadId, turnId, bestText(), err instanceof Error ? err.message : String(err ?? 'unknown error'))
      setActiveRecordId(recordId); setIsResearching(false)
    }
  }, [composerModel, isResearching, persist, t])

  const stopResearch = useCallback(() => {
    if (activeRecord?.runId) void workspaceRun('stop', { runId: activeRecord.runId }).catch((e) => persist((p) => p.map((r) => r.id === activeRecord.id ? { ...r, error: '停止未确认：' + String(e) } : r)))
    abortRef.current?.abort(); abortRef.current = null; setIsResearching(false)
    persist((prev) => prev.map((r) => r.id === activeRecordId && r.status === 'running' ? { ...r, status: 'error', updatedAt: Date.now(), error: t('legalResearchStopped') } : r))
  }, [activeRecord, activeRecordId, persist, t])

  const deleteRecord = useCallback((id: string) => { persist((prev) => prev.filter((r) => r.id !== id)); if (activeRecordId === id) setActiveRecordId(null) }, [activeRecordId, persist])
  const clearHistory = useCallback(() => { if (window.confirm(t('legalResearchClearConfirm'))) { persist([]); setActiveRecordId(null) } }, [persist, t])
  const saveEditedSummary = useCallback((id: string, edited: string) => { persist((prev) => applyLegalResearchSummaryEdit(prev, id, edited)) }, [persist])

  return { records, activeRecord, activeRecordId, setActiveRecordId, isResearching, runResearch, resumeResearch, stopResearch, saveEditedSummary, deleteRecord, clearHistory }
}

export type ReturnUseLegalResearch = ReturnType<typeof useLegalResearch>
