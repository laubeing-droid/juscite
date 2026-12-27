import { useRef } from 'react'
import { DEFAULT_CLAW_MODEL, type ClawImChannelV1 } from '@shared/app-settings'
import { parseClawCommand } from '@shared/claw-commands'
import type { WorkspaceFileTarget } from '@shared/workspace-file'
import type { AttachmentReference, NormalizedThread } from '../agent/types'
import { useChatStore } from '../store/chat-store'
import type { AppRoute, ChatState } from '../store/chat-store-types'
import { normalizeWorkspaceRoot } from '../lib/workspace-path'
import { buildComposerFileContextPrompt } from '../lib/composer-file-references'
import { wireQuotedRefs, type ComposerQuotedRef } from '../lib/quoted-refs'
import { parseGuiPlanCommand } from '../plan/plan-command'
import { buildSelectedSkillPrompt, type ComposerSkillSelection } from './chat/composer-skill-selection'
import type { ComposerFileReference, DraftBridge } from './chat/FloatingComposer'
import { composerReasoningEffortRequestValue, type ComposerReasoningEffort } from './chat/FloatingComposerModelPicker'
import type { RightPanelMode } from './chat/WorkbenchTopBar'
import { buildTurnContextSuffix, readComposerFileContextEntries } from './workbench-helpers'

type SendParams = {
  input: string; inputKey: string; setInput: (v: string | ((c: string) => string)) => void
  route: AppRoute; mode: 'plan' | 'agent'; activeThreadId: string | null; threads: NormalizedThread[]; workspaceRoot: string
  composerModel: string; composerProviderId: string; composerModelGroups: ChatState['composerModelGroups']
  composerReasoningEffort: ComposerReasoningEffort; selectedComposerSkill: ComposerSkillSelection | null
  setSelectedComposerSkill: React.Dispatch<React.SetStateAction<ComposerSkillSelection | null>>
  composerAttachments: AttachmentReference[]; setComposerAttachments: (c: AttachmentReference[] | ((o: AttachmentReference[]) => AttachmentReference[])) => void
  composerFileReferences: ComposerFileReference[]; setComposerFileReferences: (c: ComposerFileReference[] | ((o: ComposerFileReference[]) => ComposerFileReference[])) => void
  composerQuotedRefs: ComposerQuotedRef[]; setComposerQuotedRefs: (c: ComposerQuotedRef[] | ((o: ComposerQuotedRef[]) => ComposerQuotedRef[])) => void
  rightPanelMode: RightPanelMode; filePreviewTarget: WorkspaceFileTarget | null
  activeClawChannelId: string | null; activeClawChannel: ClawImChannelV1 | null
  resetClawChannelSession: ChatState['resetClawChannelSession']; setClawChannelModel: ChatState['setClawChannelModel']
  appendLocalClawTurn: ChatState['appendLocalClawTurn']; selectClawChannel: ChatState['selectClawChannel']
  sendMessage: ChatState['sendMessage']; sendPlanTurn: (text: string, o?: Record<string, unknown>) => Promise<boolean>
  handleGuiPlanCommand: (req?: string) => Promise<void>; interrupt: ChatState['interrupt']; setError: ChatState['setError']
  t: (k: string, v?: Record<string, unknown>) => string
}

async function mirrorClaw(activeThreadId: string | null, userText: string, replyText: string): Promise<void> {
  if (!activeThreadId || typeof window.dsGui?.mirrorClawChannelMessage !== 'function') return
  const r = await window.dsGui.mirrorClawChannelMessage(activeThreadId, userText, 'user')
  if (r.ok) await window.dsGui.mirrorClawChannelMessage(activeThreadId, replyText, 'assistant')
}

function handleClawSend(p: SendParams, v: string, reasoningEffort: string | undefined): void {
  const cmd = parseClawCommand(v)
  const requireChannel = (): boolean => { if (p.activeClawChannelId) return true; p.setError(p.t('clawNoActiveIm')); return false }
  if (cmd?.kind === 'clear') {
    if (!requireChannel()) return
    p.setInput('')
    void (async () => { await p.resetClawChannelSession(p.activeClawChannelId!); const r = p.t('clawNewSessionStarted'); p.appendLocalClawTurn(v, r); await mirrorClaw(p.activeThreadId, v, r) })()
    return
  }
  if (cmd?.kind === 'help') {
    const r = [p.t('clawHelpTitle'), '', `- \`/help\`: ${p.t('clawHelpCommandHelp')}`, `- \`/new\`: ${p.t('clawHelpCommandNew')}`, `- \`/model auto\`: ${p.t('clawHelpCommandModelAuto')}`, `- \`/model pro\`: ${p.t('clawHelpCommandModelPro')}`, `- \`/model flash\`: ${p.t('clawHelpCommandModelFlash')}`, `- \`/model\`: ${p.t('clawHelpCommandModelShow')}`].join('\n')
    p.setInput(''); p.appendLocalClawTurn(v, r); void mirrorClaw(p.activeThreadId, v, r); return
  }
  if (cmd?.kind === 'model') {
    if (!requireChannel()) return
    p.setInput('')
    void (async () => { await p.setClawChannelModel(p.activeClawChannelId!, cmd.model); const r = p.t('clawModelChanged', { model: cmd.model }); p.appendLocalClawTurn(v, r); await mirrorClaw(p.activeThreadId, v, r) })()
    return
  }
  if (cmd?.kind === 'showModel') {
    if (!requireChannel()) return
    const r = p.t('clawModelCurrent', { model: p.activeClawChannel?.model ?? DEFAULT_CLAW_MODEL })
    p.setInput(''); p.appendLocalClawTurn(v, r); void mirrorClaw(p.activeThreadId, v, r); return
  }
  if (cmd?.kind === 'invalidModel') { p.setError(p.t('clawModelCommandHint')); return }
  if (!requireChannel()) return
  p.setInput('')
  void (async () => {
    const res = typeof window.dsGui?.createClawTaskFromText === 'function' ? await window.dsGui.createClawTaskFromText(v, { channelId: p.activeClawChannelId!, modelHint: p.activeClawChannel?.model, mode: p.mode }) : { kind: 'noop' as const }
    if (res.kind === 'created') { p.appendLocalClawTurn(v, res.confirmationText); await mirrorClaw(p.activeThreadId, v, res.confirmationText); return }
    if (res.kind === 'error') { p.appendLocalClawTurn(v, `Failed to create scheduled task: ${res.message}`); return }
    const turnMode = p.mode === 'plan' ? 'plan' : 'agent', opts = reasoningEffort ? { reasoningEffort } : {}
    if (!p.activeThreadId) { await p.selectClawChannel(p.activeClawChannelId!); await useChatStore.getState().sendMessage(v, turnMode, opts); return }
    await p.sendMessage(v, turnMode, opts)
  })()
}

async function prepareChatMessagePayload(p: SendParams, v: string, attachments: AttachmentReference[], fileReferences: ComposerFileReference[], quotedOnly: boolean): Promise<{ text: string; displayText?: string } | null> {
  const emptyPrompt = fileReferences.length && attachments.length ? p.t('composerFileAndAttachmentOnlyPrompt') : fileReferences.length ? p.t('composerFileOnlyPrompt') : p.t('composerAttachmentOnlyPrompt')
  const emptyDisplay = v ? undefined : quotedOnly ? p.t('quoteOnlyDisplay') : fileReferences.length && attachments.length ? p.t('composerFileAndAttachmentOnlyDisplay', { count: fileReferences.length }) : fileReferences.length ? p.t('composerFileOnlyDisplay', { count: fileReferences.length }) : p.t('composerAttachmentOnlyDisplay')
  const messageText = v || (quotedOnly ? p.t('quoteOnlyPrompt') : emptyPrompt)
  const workspace = normalizeWorkspaceRoot(p.threads.find((th) => th.id === p.activeThreadId)?.workspace || p.workspaceRoot)
  const suffix = p.route === 'chat' && p.rightPanelMode === 'file' ? buildTurnContextSuffix(p.filePreviewTarget, workspace, attachments) : null
  const withCtx = (text: string): string => (suffix ? `${text}\n\n${suffix}` : text)
  if (!fileReferences.length) {
    const displayText = p.selectedComposerSkill && v ? v : emptyDisplay ?? (suffix ? v : undefined)
    return { text: withCtx(buildSelectedSkillPrompt(p.selectedComposerSkill, messageText)), ...(displayText ? { displayText } : {}) }
  }
  if (!workspace) { p.setError(p.t('workspaceRequiredToCreateThread')); return null }
  try {
    const ctxEntries = await readComposerFileContextEntries(fileReferences, workspace, p.t)
    const displayText = v || emptyDisplay
    return { text: withCtx(buildSelectedSkillPrompt(p.selectedComposerSkill, buildComposerFileContextPrompt(messageText, ctxEntries))), ...(displayText ? { displayText } : {}) }
  } catch (e) { p.setError(e instanceof Error ? e.message : String(e)); return null }
}

export function useWorkbenchSend(p: SendParams) {
  const draftBridge = useRef<DraftBridge | null>(null)
  const sendingDrafts = useRef(new Set<string>())

  const handleSendAsync = async (): Promise<void> => {
    const v = p.input.trim()
    const attachments = p.route === 'chat' ? p.composerAttachments : [], attachmentIds = attachments.map((a) => a.id)
    const fileReferences = p.route === 'chat' ? p.composerFileReferences : []
    const quoted = p.route === 'chat' ? wireQuotedRefs(p.composerQuotedRefs) : []
    const reasoningEffort = composerReasoningEffortRequestValue(p.composerReasoningEffort)
    if (!v && !attachmentIds.length && !fileReferences.length && !quoted.length) return
    if (p.route !== 'claw' && p.composerProviderId && p.composerModel && p.composerModel !== 'auto' && !p.composerModelGroups.some((g) => g.providerId === p.composerProviderId && g.modelIds.includes(p.composerModel))) {
      p.setError('所选模型已失效，请重新选择模型或选择自动。'); return
    }
    const planCmd = parseGuiPlanCommand(v)
    if (planCmd) { p.setInput(''); void p.handleGuiPlanCommand(planCmd.kind === 'create' ? planCmd.request : undefined); return }
    if (p.route === 'claw') { handleClawSend(p, v, reasoningEffort); return }
    if (sendingDrafts.current.has(p.inputKey)) return
    sendingDrafts.current.add(p.inputKey)
    try {
      const prepared = await prepareChatMessagePayload(p, v, attachments, fileReferences, !v && quoted.length > 0)
      if (!prepared) return
      const ticket = draftBridge.current ? await draftBridge.current(p.inputKey, p.input, attachmentIds) : undefined
      if (p.activeThreadId && p.activeThreadId !== useChatStore.getState().activeThreadId) return
      let receipt: { threadId: string; turnId: string; messageId: string } | undefined
      const overrides = {
        ...(prepared.displayText ? { displayText: prepared.displayText } : {}), ...(reasoningEffort ? { reasoningEffort } : {}),
        ...(attachmentIds.length ? { attachmentIds, attachments } : {}), ...(quoted.length ? { quoted } : {}),
        expectedThreadId: p.activeThreadId ?? undefined, onAccepted: (val: NonNullable<typeof receipt>) => { receipt = val }
      }
      const sent = p.mode === 'plan' ? await p.sendPlanTurn(prepared.text, overrides) : await p.sendMessage(prepared.text, 'agent', overrides)
      if (!sent && !receipt) return
      if (ticket && !receipt) { p.setError('缺少接收凭据，已保留草稿。请核对消息后再操作。'); return }
      if (ticket && receipt) await ticket(receipt)
      p.setInput((c) => (c === p.input ? '' : c))
      p.setSelectedComposerSkill((c) => (c === p.selectedComposerSkill ? null : c))
      p.setComposerAttachments((c) => c.filter((it) => !p.composerAttachments.includes(it)))
      for (const a of p.composerAttachments) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl)
      p.setComposerFileReferences((c) => (c === p.composerFileReferences ? [] : c))
      p.setComposerQuotedRefs((c) => (c === p.composerQuotedRefs ? [] : c))
    } catch (e) { p.setError(e instanceof Error ? e.message : String(e)) }
    finally { sendingDrafts.current.delete(p.inputKey) }
  }

  const handleSend = (): void => { void handleSendAsync() }
  const handleInterruptAndSend = (): void => { p.interrupt(); window.setTimeout(handleSend, 0) }
  const handleGuideQueuedMessage = (id: string): void => {
    const s = useChatStore.getState(), msg = s.queuedMessages.find((m) => m.id === id)
    if (!msg) return
    s.removeQueuedMessage(id); p.interrupt(); window.setTimeout(() => { void s.sendMessage(msg.text) }, 0)
  }
  return { draftBridge, handleSend, handleInterruptAndSend, handleGuideQueuedMessage }
}
