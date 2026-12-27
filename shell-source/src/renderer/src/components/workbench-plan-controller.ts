import type { Dispatch, SetStateAction } from 'react'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { ChatBlock } from '../agent/types'
import { useChatStore } from '../store/chat-store'
import type { ChatState, GuiPlanMessageContext, SendMessageOverrides } from '../store/chat-store-types'
import { buildPlanBuildPrompt } from '../plan/plan-prompts'
import { CODE_PANEL_PREFERRED } from './workbench-layout'
import { createGuiPlanArtifact, guiPlanMatchesContext, useGuiPlanStore, type GuiPlanArtifact } from '../plan/plan-store'
import { GUI_PLAN_RELATIVE_DIR, nextAvailablePlanRelativePath, planFeatureNameFromRequest } from '../plan/plan-path'
import { extractPlanMetadataFromBlock } from '../plan/plan-tool'
import type { RightPanelMode } from './chat/WorkbenchTopBar'
import { normalizeWorkspaceRoot } from '../lib/workspace-path'

type PlanResultMatch = { blockId: string; meta: NonNullable<ReturnType<typeof extractPlanMetadataFromBlock>> }
type PlanTurnOverrides = Pick<SendMessageOverrides, 'attachmentIds' | 'attachments' | 'displayText' | 'guiPlan' | 'model' | 'reasoningEffort' | 'quoted' | 'expectedThreadId' | 'onAccepted'> & { workspaceRoot?: string }
type WorkbenchPlanControllerOptions = {
  blocks: ChatBlock[]; busy: boolean; mode: 'plan' | 'agent'; route: ChatState['route']
  sendMessage: ChatState['sendMessage']; setError: ChatState['setError']; setMode: Dispatch<SetStateAction<'plan' | 'agent'>>
  setRightPanelMode: (mode: RightPanelMode) => void; setRightSidebarWidth: Dispatch<SetStateAction<number>>
  t: (key: string) => string; workspaceRoot: string; onPlanBuildStarted?: (plan: GuiPlanArtifact) => void | Promise<void>
}

const normalizePlanWorkspaceRoot = (v: string | undefined): string => normalizeWorkspaceRoot(v).replaceAll('\\', '/').replace(/\/+$/, '')

export const resolvePlanTurnWorkspaceRoot = (preferred: string | undefined, fallback: string | undefined): string =>
  normalizePlanWorkspaceRoot(preferred) || normalizePlanWorkspaceRoot(fallback)

function latestSuccessfulPlanBlock(blocks: ChatBlock[]): PlanResultMatch | null {
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const b = blocks[i]
    if (b.kind !== 'tool' || b.status !== 'success') continue
    const meta = extractPlanMetadataFromBlock(b)
    if (meta) return { blockId: b.id, meta }
  }
  return null
}

export function buildGuiPlanTurnOverrides(plan: GuiPlanArtifact | null, workspaceRoot: string, activeThreadId: string | null): { guiPlan?: GuiPlanMessageContext } | undefined {
  if (!plan || !guiPlanMatchesContext(plan, workspaceRoot, activeThreadId)) return undefined
  return { guiPlan: { operation: 'refine', workspaceRoot: plan.workspaceRoot, relativePath: plan.relativePath, planId: plan.id, sourceRequest: plan.sourceRequest, title: plan.featureName } }
}

export function buildDraftGuiPlanTurnOverrides(input: { request: string; workspaceRoot: string; activeThreadId: string | null; existingRelativePaths?: Iterable<string> }): { guiPlan: GuiPlanMessageContext } {
  const sourceRequest = input.request.trim()
  const relativePath = nextAvailablePlanRelativePath(planFeatureNameFromRequest(sourceRequest), input.existingRelativePaths ?? [])
  const plan = createGuiPlanArtifact({ workspaceRoot: input.workspaceRoot, threadId: input.activeThreadId, relativePath, sourceRequest })
  return { guiPlan: { operation: 'draft', workspaceRoot: plan.workspaceRoot, relativePath: plan.relativePath, planId: plan.id, sourceRequest: plan.sourceRequest, title: plan.featureName } }
}

async function savePlanContentToDisk(plan: GuiPlanArtifact, content: string): Promise<boolean> {
  useGuiPlanStore.getState().setSaveStatus('saving')
  try {
    const res = await window.dsGui.writeWorkspaceFile({ workspaceRoot: plan.workspaceRoot, path: plan.relativePath, content })
    if (!res.ok) { useGuiPlanStore.getState().setSaveStatus('error', res.message); return false }
    const latest = useGuiPlanStore.getState()
    if (latest.activePlan?.id === plan.id) latest.markSaved(content)
    return true
  } catch (e) { useGuiPlanStore.getState().setSaveStatus('error', e instanceof Error ? e.message : String(e)); return false }
}

async function readExistingPlanRelativePaths(workspaceRoot: string): Promise<string[]> {
  try {
    const res = await window.dsGui.listWorkspaceDirectory({ workspaceRoot, path: GUI_PLAN_RELATIVE_DIR })
    return res.ok ? res.entries.filter((e) => e.type === 'file' && e.name.toLowerCase().endsWith('.md')).map((e) => `${GUI_PLAN_RELATIVE_DIR}/${e.name}`) : []
  } catch { return [] }
}

export function useWorkbenchPlanController({ blocks, busy, mode, route, sendMessage, setError, setMode, setRightPanelMode, setRightSidebarWidth, t, workspaceRoot, onPlanBuildStarted }: WorkbenchPlanControllerOptions) {
  const activeGuiPlan = useGuiPlanStore((s) => s.activePlan)
  const latestPlanBlock = useMemo(() => latestSuccessfulPlanBlock(blocks), [blocks])
  const planTurnInFlightRef = useRef(false), lastLoadedPlanBlockIdRef = useRef<string | null>(null)

  const openGuiPlanPanel = useCallback((): void => { setRightSidebarWidth((w) => Math.max(w, CODE_PANEL_PREFERRED)); setRightPanelMode('plan') }, [setRightPanelMode, setRightSidebarWidth])
  const loadPlanFromMeta = useCallback(async (meta: PlanResultMatch['meta'], shouldOpen: boolean): Promise<void> => {
    const res = await window.dsGui.readWorkspaceFile({ workspaceRoot: meta.workspaceRoot, path: meta.relativePath })
    if (!res.ok) { useGuiPlanStore.getState().setOperationStatus('error', res.message); return }
    const base = createGuiPlanArtifact({ workspaceRoot: meta.workspaceRoot, threadId: useChatStore.getState().activeThreadId, relativePath: meta.relativePath, absolutePath: meta.absolutePath ?? res.path, sourceRequest: meta.sourceRequest ?? '' })
    useGuiPlanStore.getState().setActivePlan(meta.title?.trim() ? { ...base, featureName: meta.title.trim() } : base, res.content)
    if (shouldOpen) openGuiPlanPanel()
  }, [openGuiPlanPanel])

  const sendPlanTurn = async (text: string, overrides?: PlanTurnOverrides): Promise<boolean> => {
    const chat = useChatStore.getState(), plan = useGuiPlanStore.getState().activePlan
    const targetWs = resolvePlanTurnWorkspaceRoot(overrides?.workspaceRoot, chat.workspaceRoot || workspaceRoot || plan?.workspaceRoot)
    if (!targetWs) { setError(t('workspaceRequiredToCreateThread')); return false }
    planTurnInFlightRef.current = true
    const { workspaceRoot: _ws, ...msgOverrides } = overrides ?? {}
    const guiPlan = msgOverrides.guiPlan ?? buildGuiPlanTurnOverrides(plan, targetWs, chat.activeThreadId)?.guiPlan ?? buildDraftGuiPlanTurnOverrides({ request: text, workspaceRoot: targetWs, activeThreadId: chat.activeThreadId, existingRelativePaths: await readExistingPlanRelativePaths(targetWs) }).guiPlan
    const sent = await sendMessage(text, 'plan', { ...msgOverrides, guiPlan })
    if (!sent) planTurnInFlightRef.current = false
    return sent
  }

  const buildGuiPlan = async (): Promise<void> => {
    const { activePlan: plan, content } = useGuiPlanStore.getState()
    if (!plan) return
    if (useChatStore.getState().busy) { setError(t('composerQueuePlaceholder')); return }
    if (!(await savePlanContentToDisk(plan, content))) return
    setMode('agent')
    if (await sendMessage(buildPlanBuildPrompt(plan.relativePath), 'agent', { displayText: `${t('planBuild')}: ${plan.relativePath}` })) await onPlanBuildStarted?.(plan)
  }

  useEffect(() => { if (route !== 'chat' && mode === 'plan') setMode('agent') }, [mode, route, setMode])
  useEffect(() => {
    if (!latestPlanBlock || lastLoadedPlanBlockIdRef.current === latestPlanBlock.blockId) return
    lastLoadedPlanBlockIdRef.current = latestPlanBlock.blockId
    const shouldOpen = planTurnInFlightRef.current || mode === 'plan'; planTurnInFlightRef.current = false
    void loadPlanFromMeta(latestPlanBlock.meta, shouldOpen).catch((e) => useGuiPlanStore.getState().setOperationStatus('error', e instanceof Error ? e.message : String(e)))
  }, [latestPlanBlock, loadPlanFromMeta, mode])
  useEffect(() => { if (!busy) planTurnInFlightRef.current = false }, [busy])

  return { activeGuiPlan, buildGuiPlan, openGuiPlanPanel, sendPlanTurn, handleGuiPlanCommand: async (req?: string) => { setMode('plan'); if (req?.trim()) await sendPlanTurn(req.trim()) } }
}
