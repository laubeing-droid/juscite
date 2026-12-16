import type { AgentProvider, NormalizedThread, ThreadEventSink } from '../agent/types'
import i18n from '../i18n'

const LEGACY_PLACEHOLDER_TITLES = new Set(['New Thread', '新会话'])
const INTERNAL_PLACEHOLDER_TITLE_PATTERN = /^__codex_[a-z0-9_]+__$/i
const MAX_THREAD_TITLE_LENGTH = 48

function normalizeTitleLine(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^>\s+/, '')
    .replace(/^[-*+]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/`+/g, '')
    .replace(/\[(.*?)\]\((.*?)\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripTrailingPunctuation(text: string): string {
  return text.replace(/[\s,.;:!?，。；：！？、'"`()[\]{}]+$/g, '').trim()
}

function shortenTitle(text: string): string {
  if (text.length <= MAX_THREAD_TITLE_LENGTH) return text
  const sliced = text.slice(0, MAX_THREAD_TITLE_LENGTH)
  const lastSpace = sliced.lastIndexOf(' ')
  const compact = lastSpace >= 18 ? sliced.slice(0, lastSpace) : sliced
  return `${compact.trim()}...`
}

export function getDefaultThreadTitle(): string {
  return i18n.t('common:untitledThread')
}

export function deriveThreadTitleFromPrompt(prompt: string): string {
  const fallback = getDefaultThreadTitle()
  const lines = prompt
    .split(/\r?\n/)
    .filter((line) => !/^\s*(```|~~~)/.test(line))
    .map((line) => normalizeTitleLine(line))
    .filter((line) => line)

  const firstLine = lines[0] ?? normalizeTitleLine(prompt)
  if (!firstLine) return fallback

  const sentenceBreak = firstLine.search(/[。！？.!?]/)
  const core = sentenceBreak >= 8 ? firstLine.slice(0, sentenceBreak) : firstLine
  const trimmed = stripTrailingPunctuation(shortenTitle(core))
  return trimmed || fallback
}

export function isInternalPlaceholderThreadTitle(title: string | null | undefined): boolean {
  const raw = title?.trim() ?? ''
  return INTERNAL_PLACEHOLDER_TITLE_PATTERN.test(raw)
}

export function hasThreadIdFallbackTitle(
  thread: Pick<NormalizedThread, 'id' | 'title'> | null | undefined
): boolean {
  const raw = thread?.title?.trim() ?? ''
  if (!thread || !raw) return false
  return raw === thread.id.slice(0, 8)
}

export function shouldAutoTitleThread(
  thread: Pick<NormalizedThread, 'id' | 'title'> | null | undefined
): boolean {
  const raw = thread?.title?.trim() ?? ''
  if (!raw) return true
  if (raw === getDefaultThreadTitle()) return true
  if (LEGACY_PLACEHOLDER_TITLES.has(raw)) return true
  if (hasThreadIdFallbackTitle(thread)) return true
  return false
}

// ---- P13-W38 K0230：手动『生成标题』（空侧回合 toolPolicy:none + 现线程 rename）----
export const AI_TITLE_PROMPT_PREFIX = '为以下法律工作会话生成不超过 16 字的标题，只输出标题本身：\n'
export const AI_TITLE_INPUT_MAX_CHARS = 500
export const AI_TITLE_MAX_TOKENS = 64

export function buildAiTitlePrompt(firstUserMessage: string): string {
  return AI_TITLE_PROMPT_PREFIX + firstUserMessage.trim().slice(0, AI_TITLE_INPUT_MAX_CHARS)
}

function titleTokenCost(ch: string): number {
  return /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch) ? 1 : 0.25
}

/** 截断到给定 token 预算（中文按 1 字≈1 token、其余按 4 字符≈1 token 的保守估算）。 */
export function clipTitleToTokenBudget(text: string, maxTokens = AI_TITLE_MAX_TOKENS): string {
  let used = 0
  let out = ''
  for (const ch of Array.from(text)) {
    const cost = titleTokenCost(ch)
    if (used + cost > maxTokens) break
    used += cost
    out += ch
  }
  return out
}

export function normalizeAiGeneratedTitle(raw: string): string {
  const firstLine = String(raw ?? '').split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? ''
  let text = firstLine
    .replace(/^#{1,6}\s+/, '')
    .replace(/^[-*+]\s+/, '')
    .replace(/^(?:建议)?标题\s*[:：]\s*/i, '')
    .replace(/^title\s*[:：]\s*/i, '')
    .replace(/^[「『“"'`]+/, '')
    .replace(/[」』”"'`]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
  text = stripTrailingPunctuation(text)
  return clipTitleToTokenBudget(text)
}

export function isAutoDerivedThreadTitle(title: string, firstUserMessage?: string | null): boolean {
  const raw = title.trim()
  if (!raw) return true
  if (raw === getDefaultThreadTitle()) return true
  if (LEGACY_PLACEHOLDER_TITLES.has(raw)) return true
  const prompt = firstUserMessage?.trim() ?? ''
  return Boolean(prompt) && raw === deriveThreadTitleFromPrompt(prompt)
}

// 手动改名登记（仅内存 + 可选 localStorage；用于阻止 AI 标题覆盖律师手改名）。
const MANUAL_TITLE_STORAGE_KEY = 'juscite:manual-thread-titles'
let manualThreadTitles: Record<string, string> = loadManualThreadTitles()

function loadManualThreadTitles(): Record<string, string> {
  try {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return {}
    const parsed: unknown = JSON.parse(window.localStorage.getItem(MANUAL_TITLE_STORAGE_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, string>
      : {}
  } catch {
    return {}
  }
}

function persistManualThreadTitles(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      window.localStorage.setItem(MANUAL_TITLE_STORAGE_KEY, JSON.stringify(manualThreadTitles))
    }
  } catch {
    /* localStorage unavailable: in-memory registry still works */
  }
}

export function recordManualThreadTitle(threadId: string, title: string): void {
  const id = threadId.trim()
  const value = title.trim()
  if (!id || !value) return
  manualThreadTitles[id] = value
  persistManualThreadTitles()
}

export function isManualThreadTitle(threadId: string, currentTitle: string): boolean {
  const id = threadId.trim()
  const value = currentTitle.trim()
  return Boolean(id && value && manualThreadTitles[id] === value)
}

export function forgetManualThreadTitle(threadId: string): void {
  const id = threadId.trim()
  if (!id || !(id in manualThreadTitles)) return
  delete manualThreadTitles[id]
  persistManualThreadTitles()
}

export function resetManualThreadTitlesForTests(): void {
  manualThreadTitles = {}
  persistManualThreadTitles()
}

export type ThreadTitleGenerationResult =
  | { ok: true; title: string }
  | { ok: false; code: string }

export type ThreadTitleProvider = Pick<
  AgentProvider,
  'createThread' | 'sendUserMessage' | 'subscribeThreadEvents' | 'interruptTurn' | 'getThreadDetail'
>

export type GenerateAndApplyThreadTitleInput = {
  provider: ThreadTitleProvider
  threadId: string
  currentTitle: string
  firstUserMessage: string
  workspace?: string
  model?: string
  signal?: AbortSignal
  isManuallyTitled?: () => boolean
  renameThread: (threadId: string, title: string) => Promise<void>
}

/**
 * 点击『生成标题』时走空侧回合（toolPolicy:none + memoryPolicy:none）：建空白
 * side 线程 → 发固定提示 → 取流式回复 → 截断到 64 token → 调现线程 rename。
 * 只改 title，不写主线程消息与主回合；失败/取消/手改名时不动旧标题。
 */
export async function generateAndApplyThreadTitle(
  input: GenerateAndApplyThreadTitleInput
): Promise<ThreadTitleGenerationResult> {
  const firstMessage = input.firstUserMessage.trim().slice(0, AI_TITLE_INPUT_MAX_CHARS)
  if (!firstMessage) return { ok: false, code: 'empty_prompt' }
  if (input.isManuallyTitled?.()) return { ok: false, code: 'manual_title' }
  if (input.signal?.aborted) return { ok: false, code: 'cancelled' }
  const provider = input.provider
  let sideId: string
  try {
    const created = await provider.createThread({
      ...(input.workspace ? { workspace: input.workspace } : {}),
      title: '生成标题',
      mode: 'agent',
      ...(input.model ? { model: input.model } : {}),
      sideParentId: input.threadId
    })
    sideId = created.id
  } catch {
    return { ok: false, code: 'side_thread_failed' }
  }
  const sideThreadId = sideId
  let turnId: string | null = null
  let settled = false
  let assistantText = ''
  let resolveDone!: (value: { status: 'completed' | 'aborted' | 'error'; code?: string }) => void
  const done = new Promise<{ status: 'completed' | 'aborted' | 'error'; code?: string }>((resolve) => {
    resolveDone = resolve
  })
  const finish = (value: { status: 'completed' | 'aborted' | 'error'; code?: string }): void => {
    if (settled) return
    settled = true
    resolveDone(value)
  }
  const subAbort = new AbortController()
  const sink: ThreadEventSink = {
    onSeq: () => undefined,
    onDeltas: (deltas) => {
      for (const delta of deltas) if (delta.kind === 'agent_message') assistantText += delta.text
    },
    onUserMessage: () => undefined,
    onTool: () => undefined,
    onCompaction: () => undefined,
    onApproval: () => undefined,
    onUserInput: () => undefined,
    onUserInputStatus: () => undefined,
    onGoal: () => undefined,
    onTodos: () => undefined,
    onTurnComplete: (status, reason) => {
      if (status === 'completed') finish({ status: 'completed' })
      else finish({ status: 'aborted', code: reason === 'user-stop' ? 'cancelled' : 'turn_aborted' })
    },
    onError: () => finish({ status: 'error', code: 'turn_failed' })
  }
  const interruptSide = async (): Promise<void> => {
    if (!turnId) return
    try {
      await provider.interruptTurn(sideThreadId, turnId, { reason: 'user-stop', discard: true })
    } catch {
      /* side thread cleanup is best effort */
    }
  }
  const onAbort = (): void => {
    finish({ status: 'aborted', code: 'cancelled' })
    void interruptSide()
  }
  if (input.signal) input.signal.addEventListener('abort', onAbort, { once: true })
  void Promise.resolve(provider.subscribeThreadEvents(sideThreadId, 0, sink, subAbort.signal)).catch(() => {
    finish({ status: 'error', code: 'turn_failed' })
  })
  try {
    const sent = await provider.sendUserMessage(sideThreadId, buildAiTitlePrompt(firstMessage), {
      mode: 'agent',
      ...(input.model ? { model: input.model } : {}),
      toolPolicy: 'none',
      memoryPolicy: 'none'
    })
    turnId = sent.turnId
    if (input.signal?.aborted) {
      finish({ status: 'aborted', code: 'cancelled' })
      await interruptSide()
    }
    const outcome = await done
    if (outcome.status !== 'completed') return { ok: false, code: outcome.code ?? 'turn_failed' }
    let raw = assistantText.trim()
    if (!raw) {
      try {
        const detail = await provider.getThreadDetail(sideThreadId)
        const last = [...detail.blocks].reverse().find((block) => block.kind === 'assistant')
        if (last && last.kind === 'assistant') raw = last.text.trim()
      } catch {
        /* fall through to empty_title */
      }
    }
    const title = normalizeAiGeneratedTitle(raw)
    if (!title) return { ok: false, code: 'empty_title' }
    if (input.isManuallyTitled?.()) return { ok: false, code: 'manual_title' }
    try {
      await input.renameThread(input.threadId, title)
    } catch {
      return { ok: false, code: 'rename_failed' }
    }
    return { ok: true, title }
  } catch (error) {
    if ((error as { name?: string })?.name === 'AbortError') return { ok: false, code: 'cancelled' }
    return { ok: false, code: 'turn_failed' }
  } finally {
    input.signal?.removeEventListener('abort', onAbort)
    subAbort.abort()
    // 侧线程保持 relation=side（不进主会话列表）：删线程会连带删除现 usage
    // 事件，导致本次生成消耗不计入 /v1/usage，故不清理。
  }
}

export function threadTitleFailureNotice(code: string): string {
  const labels: Record<string, string> = {
    empty_prompt: '未生成：没有可用的用户消息',
    manual_title: '未生成：已手动改名，不覆盖',
    cancelled: '未生成：已取消',
    empty_title: '未生成：模型未返回标题',
    turn_aborted: '未生成：模型回合已中断',
    turn_failed: '未生成：模型调用失败或未配置模型',
    side_thread_failed: '未生成：无法建立标题会话',
    rename_failed: '未生成：标题保存失败'
  }
  return labels[code] ?? `未生成（${code}）`
}
