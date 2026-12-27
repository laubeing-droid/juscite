import { type LegalTemplate, withInferredTemplateFields } from './legal-templates'
import { documentInvolvesLoanAmounts, validateLoanAmountDraft } from '../../../../shared/money-consistency'
import type { UserTemplate } from '../../../../shared/user-templates'
import { getProvider } from '../../agent/registry'
import { rendererRuntimeClient } from '../../agent/runtime-client'
import type { ThreadDeltaEvent, ThreadEventSink, ToolEventPayload } from '../../agent/types'
import {
  advanceDocumentWritingStage, assessDocumentWritingContent, buildDocumentWritingAgentPrompt,
  completeDocumentWritingStages, createDocumentWritingStages, documentWritingStageForTool,
  resolveDocumentWritingModel, updateDocumentWritingStages, type DocumentWritingStage
} from './document-writing-agent'

export type UploadedMaterial = { id: string; file: File; name: string; content: string; loaded: boolean; error?: string }
export type DocumentWritingWorkflow = { status: 'idle' | 'running' | 'done' | 'partial' | 'error'; stages: DocumentWritingStage[]; toolCount: number; reasoning: string; lastTool?: string; error?: string }
export type DocumentWritingWorkflowVisibility = 'expanded' | 'minimized' | 'hidden'

const TEMPLATE_CONTENT_MAX_CHARS = 50_000
const TEMPLATE_OPERATION_TIMEOUT_MS = 30_000
const TEMPLATE_OCR_TIMEOUT_MS = 180_000
const OCR_LIKE_EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff'])

export function idleWorkflow(): DocumentWritingWorkflow {
  return { status: 'idle', stages: createDocumentWritingStages(0).map((s) => ({ ...s, status: 'pending' })), toolCount: 0, reasoning: '' }
}

export function userTemplateToLegalTemplate(ut: UserTemplate): LegalTemplate {
  return withInferredTemplateFields({
    id: ut.id, name: ut.name, category: ut.category, description: ut.description, content: ut.content,
    fields: ut.fields.map((f) => ({ ...f, type: f.type as LegalTemplate['fields'][number]['type'] })),
    legalBasis: ut.legalBasis, icon: '📄', hasSourceDocument: false
  })
}

export function loadedMaterials(materials: UploadedMaterial[]): Array<{ fileName: string; content: string }> {
  return materials.filter((m) => m.loaded && m.content.trim()).map((m) => ({ fileName: m.name, content: m.content }))
}

export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let id: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => { id = setTimeout(() => reject(new Error(message)), timeoutMs) })
  try { return await Promise.race([promise, timeout]) } finally { if (id) clearTimeout(id) }
}

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export async function extractMaterialText(file: File): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (['txt', 'md', 'markdown', 'csv', 'json', 'html', 'xml'].includes(ext)) return file.text()
  if (typeof window.dsGui?.extractDocumentMaterial === 'function') {
    const result = await window.dsGui.extractDocumentMaterial({ fileName: file.name, mimeType: file.type || undefined, dataBase64: await fileToBase64(file) })
    if (result.ok) return result.content
    throw new Error(result.message)
  }
  throw new Error('当前版本无法读取该材料格式，请先转换为 txt 或 md。')
}

export async function extractTemplateText(file: File): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  const ms = OCR_LIKE_EXTENSIONS.has(ext) ? TEMPLATE_OCR_TIMEOUT_MS : TEMPLATE_OPERATION_TIMEOUT_MS
  const content = await withTimeout(extractMaterialText(file), ms, '读取模板文件超时，请确认文件可正常打开后重试。')
  const normalized = content.split('\u0000').join('').trim()
  if (!normalized) throw new Error('未能从模板文件中提取到文字。')
  return normalized.slice(0, TEMPLATE_CONTENT_MAX_CHARS)
}

export type GenerationRunDeps = {
  template: LegalTemplate; fieldValues: Record<string, string>; materials: Array<{ fileName: string; content: string }>
  instruction: string; composerModel: string; runId: number; abortController: AbortController
  isCurrentRun: () => boolean; setActiveRun: (r: { threadId: string; turnId: string } | null) => void
  setWorkflow: React.Dispatch<React.SetStateAction<DocumentWritingWorkflow>>
  setGeneratedContent: (c: string) => void; setError: (e: string | null) => void; saveHistory: (c: string) => Promise<void>
}

function createGenerationSettler(deps: GenerationRunDeps, threadId: string, loanAmountScenario: boolean, getAssistantText: () => string) {
  let completed = false
  let settling = false
  const updateWf = (fn: (c: DocumentWritingWorkflow) => DocumentWritingWorkflow): void => { if (deps.isCurrentRun()) deps.setWorkflow(fn) }
  const fail = (message: string): void => {
    if (completed || !deps.isCurrentRun()) return
    completed = true
    updateWf((c) => ({ ...c, status: 'error', error: message, stages: updateDocumentWritingStages(c.stages, c.stages.find((s) => s.status === 'running')?.id ?? 'materials', 'error', message) }))
    deps.setError(message)
  }
  const finishWithContent = (candidates: readonly string[], forcePartial = false): boolean => {
    if (completed || !deps.isCurrentRun()) return false
    const assessment = [...candidates].reverse().map(assessDocumentWritingContent).find((a) => a !== null)
    if (!assessment) return false
    const moneyIssues = loanAmountScenario ? validateLoanAmountDraft(assessment.content) : []
    const isPartial = moneyIssues.length > 0 || forcePartial || assessment.completeness === 'partial'
    completed = true
    deps.setGeneratedContent(assessment.content)
    void deps.saveHistory(assessment.content)
    updateWf((c) => ({
      ...c, status: isPartial ? 'partial' : 'done', stages: completeDocumentWritingStages(c.stages),
      error: isPartial ? (moneyIssues.length > 0 ? `检测到诉请金额仍需核对：${moneyIssues.join('；')} 已保留草稿，请核实事实后修正再提交。` : '已保留当前可用文书草稿，可继续编辑或重新生成。') : undefined
    }))
    return true
  }
  const settle = async (outcome: 'completed' | 'aborted' | 'failed', failureMessage?: string): Promise<void> => {
    if (completed || settling || !deps.isCurrentRun()) return
    settling = true
    const candidates = [getAssistantText()]
    try {
      const detail = await getProvider().getThreadDetail(threadId)
      for (const b of detail.blocks ?? []) if (b.kind === 'assistant' && typeof b.text === 'string' && b.text.trim()) candidates.push(b.text)
    } catch { /* fallback to stream text */ }
    if (!finishWithContent(candidates, outcome !== 'completed')) {
      fail(outcome === 'aborted' ? '文书生成已中止，未产生可用文书正文。' : failureMessage || '文书 Agent 已结束，但未返回可用文书正文。')
    }
    deps.abortController.abort()
  }
  return { updateWf, settle, isCompleted: () => completed }
}

function createGenerationSink(
  deps: GenerationRunDeps,
  settler: ReturnType<typeof createGenerationSettler>,
  onDeltaText: (kind: string, text: string) => { assistantText: string; reasoning: string }
): ThreadEventSink {
  return {
    onSeq: () => {}, onUserMessage: () => {}, onCompaction: () => {}, onApproval: () => {}, onUserInput: () => {}, onUserInputStatus: () => {}, onGoal: () => {},
    onDeltas: (deltas: ThreadDeltaEvent[]) => {
      let state = { assistantText: '', reasoning: '' }
      for (const d of deltas) state = onDeltaText(d.kind, d.text)
      settler.updateWf((c) => ({
        ...c, reasoning: state.reasoning.trim(),
        stages: state.assistantText.trim()
          ? advanceDocumentWritingStage(c.stages, 'drafting', '正在组织并写入文书正文')
          : advanceDocumentWritingStage(c.stages, 'issues', '正在归纳争议焦点和证明要点')
      }))
    },
    onTool: (ev: ToolEventPayload) => {
      const stageId = documentWritingStageForTool(ev.summary, typeof ev.meta?.toolName === 'string' ? ev.meta.toolName : undefined)
      settler.updateWf((c) => ({
        ...c, toolCount: c.toolCount + (ev.status === 'running' ? 1 : 0), lastTool: ev.summary || '正在调用法律工具',
        stages: advanceDocumentWritingStage(c.stages, stageId, ev.status === 'error' ? `${ev.summary || '工具调用'}未成功，正在尝试其他来源` : ev.summary || c.stages.find((s) => s.id === stageId)?.detail)
      }))
    },
    onTurnComplete: (status) => { if (deps.isCurrentRun()) void settler.settle(status) },
    onError: (ev) => { void settler.settle('failed', `文书生成失败：${ev.message}`) }
  }
}

export async function runDocumentWritingGeneration(deps: GenerationRunDeps): Promise<void> {
  const provider = getProvider()
  const settings = await rendererRuntimeClient.getSettings()
  const documentModel = resolveDocumentWritingModel(deps.composerModel, settings.agents.juscite.model)
  const thread = await provider.createThread({ workspace: '~/.juscite/document-workspace', title: `文书写作：${deps.template.name}`, mode: 'agent', model: documentModel })
  const agentPrompt = buildDocumentWritingAgentPrompt({
    template: { id: deps.template.id, name: deps.template.name, description: deps.template.description, content: deps.template.content, fields: deps.template.fields, legalBasis: deps.template.legalBasis, source: deps.template.category === 'custom' ? 'user' : 'catalog' },
    fieldValues: deps.fieldValues, materials: deps.materials.length > 0 ? deps.materials : undefined, instructions: deps.instruction.trim() || undefined
  })
  const sent = await provider.sendUserMessage(thread.id, agentPrompt, { mode: 'agent', model: documentModel })
  deps.setActiveRun({ threadId: thread.id, turnId: sent.turnId })
  let assistantText = '', reasoning = ''
  const settler = createGenerationSettler(deps, thread.id, documentInvolvesLoanAmounts(agentPrompt), () => assistantText)
  const sink = createGenerationSink(deps, settler, (kind, text) => {
    if (kind === 'agent_message') assistantText += text; else reasoning += text
    return { assistantText, reasoning }
  })
  await provider.subscribeThreadEvents(thread.id, 0, sink, deps.abortController.signal)
  if (!deps.abortController.signal.aborted && !settler.isCompleted()) {
    await settler.settle('failed', '文书生成连接已结束，但未收到完成事件。')
  }
}
