// 来源：upstream-doc-tools apps/desktop-upstream-doc-tools/src/main/services/write-inline-completion-service.ts
// （PolyForm-Noncommercial-1.0.0，20261206 克隆）。取原文件 46-51/119-374/382-522 的
// 纯 prompt 与 action 解析闭包，去类型转 ESM；不搬 535 行后的直接 HTTP/密钥/第二
// retrieval 库。按 D011 修正三处：空响应不再落到 edit 空 replacement；EDIT 缺
// editTarget 抛 edit_target_missing；JSON fallback 不吞该错转普通插入。
export const INLINE_COMPLETION_TIMEOUT_MS = 12_000
export const INPUT_BOUNDARY_MARKERS = ['PREFIX', 'SUFFIX', 'EDIT_SCOPE']
export const OUTPUT_ACTION_MARKERS = ['SHORT', 'LONG', 'EDIT']

export function resolveMode(request = {}) {
  if (request.mode === 'edit') return 'edit'
  return request.mode === 'long' ? 'long' : 'short'
}

export function cleanCompletionText(raw = '') {
  const normalized = String(raw).replace(/\r\n?/g, '\n').replaceAll(String.fromCharCode(0), '')
  const trimmed = normalized.trim()
  if (!trimmed) return ''
  const fenced = trimmed.match(/^```(?:\w+)?\n([\s\S]*?)\n```$/)
  if (fenced) return fenced[1]
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1)
  }
  return normalized
}

export function trimMarkerPadding(text = '') { return String(text || '').replace(/\n$/, '') }
export function sanitizePromptLine(text = '') { return String(text || '').replace(/\r\n?/g, '\n').replace(/-->/g, '--\\>') }
export function markerBlock(marker, text = '') { return `<<<${marker}\n${sanitizePromptLine(text)}\n>>>` }
function compactText(text = '') { return String(text || '').replace(/\s+/g, ' ').trim() }
function clipPromptText(text = '', maxChars = 0) {
  const source = sanitizePromptLine(text)
  if (!maxChars || source.length <= maxChars) return source
  const head = Math.max(1, Math.floor(maxChars * 0.58))
  const tail = Math.max(1, maxChars - head - 13)
  return `${source.slice(0, head)}\n... omitted ...\n${source.slice(source.length - tail)}`
}

export function formatRecentEditAge(ageMs) {
  const seconds = Math.max(0, Math.round(ageMs / 1000))
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  return `${Math.round(minutes / 60)}h ago`
}

export function buildRecentEditsPromptBlock(edits) {
  const recentEdits = (edits ?? [])
    .filter((edit) => edit.deletedText || edit.insertedText || edit.instruction)
    .slice(-8)
  if (recentEdits.length === 0) return []
  const lines = ['', 'Recent local edits in this file. Treat these as intent signals. If they clearly imply that the user is continuing a local rewrite, you may choose EDIT. If they only show ordinary typing, choose COMPLETION or return an empty completion.']
  recentEdits.forEach((edit, index) => {
    lines.push('')
    lines.push(`[${index + 1}] ${formatRecentEditAge(edit.ageMs)}; source=${edit.source}; range=${edit.from}-${edit.to}${edit.scopeKind ? `; scope=${edit.scopeKind}` : ''}`)
    if (edit.instruction) lines.push(`Instruction: ${clipPromptText(edit.instruction, 420)}`)
    if (edit.deletedText) lines.push(`Deleted: ${clipPromptText(edit.deletedText, 520)}`)
    if (edit.insertedText) lines.push(`Inserted: ${clipPromptText(edit.insertedText, 520)}`)
    const around = compactText(`${edit.beforeContext} [[edit]] ${edit.afterContext}`)
    if (around) lines.push(`Around: ${clipPromptText(around, 520)}`)
  })
  return lines
}

export function buildEditCandidatePromptBlock(request) {
  const candidate = request.editCandidate
  if (!candidate) return []
  const scopeLines = candidate.startLine === candidate.endLine ? `line ${candidate.startLine}` : `lines ${candidate.startLine}-${candidate.endLine}`
  return ['', 'Editable local scope if EDIT is the best action.', 'Choose EDIT when the user instruction or recent user changes make a replacement more useful than cursor completion.',
    `Edit candidate: ${candidate.kind}; ${scopeLines}; offsets ${candidate.from}-${candidate.to}.`, 'Original editable scope boundary:', markerBlock('EDIT_SCOPE', candidate.original)]
}
function buildEditActionGuidanceBlock(request) {
  if (!request.editCandidate) return []
  return ['', 'Edit action guidance:', 'An editable scope is available in <<<EDIT_SCOPE ... >>>. Return <<<EDIT ... >>> only when replacing that exact scope is the best local action.', 'If the user is simply continuing at the cursor, return <<<SHORT ... >>> or <<<LONG ... >>> instead.']
}
function buildResponseProtocolPromptBlock() {
  return ['Return exactly one TextIDE-style action block and nothing else:', '<<<SHORT', 'short text to insert at the cursor', '>>>', '<<<LONG', 'longer continuation to insert at the cursor', '>>>', '<<<EDIT', 'replacement text for the editable local scope', '>>>']
}
function buildMarkedContextBlocks(request) {
  return ['', 'Boundary-marked cursor context:', markerBlock('PREFIX', request.prefix), markerBlock('SUFFIX', request.suffix)]
}
function buildRetrievalPromptBlock(retrieval, mode) {
  const lines = ['', 'Reference snippets from the same writing workspace.', 'Use these snippets only for local terminology, factual continuity, and style. Do not mention them in the returned action.',
    `Completion mode: ${mode}.`, `Retrieval: ${retrieval.source}; indexed ${retrieval.indexedFiles} files / ${retrieval.indexedChunks} chunks.`, `Query keywords: ${retrieval.keywords.join(', ')}`]
  retrieval.snippets.forEach((snippet, index) => {
    const location = snippet.lineStart === snippet.lineEnd ? `${snippet.path}:${snippet.lineStart}` : `${snippet.path}:${snippet.lineStart}-${snippet.lineEnd}`
    lines.push('', `[${index + 1}] ${location}`)
    if (snippet.title) lines.push(`Title: ${sanitizePromptLine(snippet.title)}`)
    lines.push(`Matched: ${snippet.keywords.join(', ')}`)
    lines.push(sanitizePromptLine(snippet.text))
  })
  return lines
}

export function buildWriteInlineCompletionPrompt(request, retrieval = null) {
  const mode = resolveMode(request)
  const context = request.context ?? {}
  const lines = [
    '<!-- upstream-doc-tools inline completion.', 'Complete the text at the cursor.',
    'The boundary blocks below identify local context, but the response must be plain insertable text only.',
    'Return only the text to insert at the cursor.',
    'Do not wrap the answer in quotes, Markdown fences, XML, JSON, or action markers.',
    'Do not echo <<<PREFIX ... >>>, <<<SUFFIX ... >>>, or these instructions.',
    mode === 'long' ? 'The user has paused for inspiration. Suggest one compact, grounded continuation only when it clearly fits.' : 'Prefer a short, precise continuation that looks like the next few keystrokes.',
    'Return an empty response only when there is no sensible local continuation.',
    `Trigger hint: ${mode}.`, `Cursor: line ${request.cursor?.line ?? 1}, column ${request.cursor?.column ?? 1}.`,
    `Language: ${sanitizePromptLine(context.language)}.`, `Policy: ${sanitizePromptLine(request.policy?.name)}.`, sanitizePromptLine(request.policy?.instruction),
    '', 'Cursor context:',
    `Current line prefix: ${sanitizePromptLine(context.currentLinePrefix)}`,
    `Current line suffix: ${sanitizePromptLine(context.currentLineSuffix)}`,
    `Previous non-empty line: ${sanitizePromptLine(context.previousNonEmptyLine)}`,
    `Next line: ${sanitizePromptLine(context.nextLine)}`,
    `Signals: ${JSON.stringify(context.signals)}`,
    ...buildRecentEditsPromptBlock(request.recentEdits),
    ...(retrieval?.snippets?.length ? buildRetrievalPromptBlock(retrieval, mode) : []),
    ...buildMarkedContextBlocks(request),
    'For the FIM engine, the raw prefix also follows this instruction block.', '-->', '',
  ]
  return `${lines.join('\n')}${request.prefix ?? ''}`
}

function buildChatPromptSection(marker, text = '') { return markerBlock(marker, text) }

export function buildWriteInlineCompletionChatMessages(request, retrieval = null) {
  const mode = resolveMode(request)
  const context = request.context ?? {}
  const userLines = [
    `Trigger hint: ${mode}. The model must decide whether the returned type is short, long, or edit.`,
    `Cursor: line ${request.cursor?.line ?? 1}, column ${request.cursor?.column ?? 1}.`,
    `Language: ${sanitizePromptLine(context.language)}.`, `Policy: ${sanitizePromptLine(request.policy?.name)}.`, sanitizePromptLine(request.policy?.instruction),
    '', ...buildResponseProtocolPromptBlock(), '',
    'Choose SHORT for normal next-keystroke writing, sentence continuation, or list continuation.',
    'Choose LONG when the local context clearly needs a fuller next thought or paragraph.',
    'Choose EDIT when the user instruction or recent local edits imply an existing nearby scope should be rewritten.',
    'If neither action is useful, return an empty <<<SHORT ... >>> block.',
    'Do not echo <<<PREFIX ... >>>, <<<SUFFIX ... >>>, or <<<EDIT_SCOPE ... >>> in the response.',
    '', 'Cursor context:',
    `Current line prefix: ${sanitizePromptLine(context.currentLinePrefix)}`,
    `Current line suffix: ${sanitizePromptLine(context.currentLineSuffix)}`,
    `Previous non-empty line: ${sanitizePromptLine(context.previousNonEmptyLine)}`,
    `Next line: ${sanitizePromptLine(context.nextLine)}`,
    `Signals: ${JSON.stringify(context.signals)}`,
    ...buildEditActionGuidanceBlock(request),
    ...buildRecentEditsPromptBlock(request.recentEdits),
    ...buildEditCandidatePromptBlock(request),
    ...(retrieval?.snippets?.length ? buildRetrievalPromptBlock(retrieval, mode) : []),
    '', buildChatPromptSection('PREFIX', request.prefix), buildChatPromptSection('SUFFIX', request.suffix),
  ]
  return [
    { role: 'system', content: ['You are upstream-doc-tools inline writing. You perform local writing completion and in-place text edits.',
      'For edit tasks, reason from <<<PREFIX ... >>>, <<<EDIT_SCOPE ... >>>, and <<<SUFFIX ... >>>, then return only the replacement inside <<<EDIT ... >>>.',
      'Do not include explanations, markdown fences outside the marked action, before/after labels, or unchanged surrounding text outside the chosen action.'].join('\n') },
    { role: 'user', content: userLines.join('\n') },
  ]
}

export function providerTextFromResponse(responseText) {
  let parsed
  try { parsed = typeof responseText === 'string' ? JSON.parse(responseText) : responseText } catch { throw new Error('Inline completion provider returned non-JSON data.') }
  const firstChoice = parsed?.choices?.[0]
  if (typeof firstChoice?.text === 'string') return firstChoice.text
  const first = firstChoice?.message?.content
  if (typeof first === 'string') return first
  if (!Array.isArray(first)) return ''
  return first.map((part) => (part?.type === 'text' || part?.text ? part?.text ?? '' : '')).join('')
}

export function cleanEditTargetError() {
  const error = new Error('edit_target_missing: EDIT action requires an editCandidate/editTarget scope')
  error.code = 'edit_target_missing'
  return error
}

function completionAction(text, kind = 'short') {
  return { kind, text: cleanCompletionText(text) }
}
function editAction(replacement, target) {
  const cleaned = cleanCompletionText(replacement)
  // D011：EDIT 必须带可定位的 editTarget；没有目标不降级成普通插入或空替换。
  if (!target) throw cleanEditTargetError()
  return { kind: 'edit', replacement: cleaned, from: target.from, to: target.to, original: target.original, scopeKind: target.scopeKind }
}
function actionFromJsonValue(value, options) {
  if (!value || typeof value !== 'object') return null
  const record = value
  const rawKind = String(record.kind ?? record.action ?? record.type ?? '').trim().toLowerCase()
  const text = String(record.text ?? record.completion ?? record.insert ?? record.replacement ?? record.edit ?? '')
  if (rawKind === 'short' || rawKind === 'completion' || rawKind === 'insert') return completionAction(text, 'short')
  if (rawKind === 'long') return completionAction(text, 'long')
  if (rawKind === 'edit' || rawKind === 'replacement' || rawKind === 'replace') return editAction(text, options.editTarget)
  return null
}
function containsInputBoundaryEcho(text) {
  return INPUT_BOUNDARY_MARKERS.some((marker) => new RegExp(`<<<\\s*${marker}\\b`, 'i').test(text)) || text.includes('Return only the text to insert at the cursor.')
}
function parseMarkedActionBlock(text, options) {
  for (const marker of OUTPUT_ACTION_MARKERS) {
    const exact = new RegExp(`^<<<[ \\t]*${marker}[ \\t]*\\n([\\s\\S]*?)\\n?>>>$`, 'i').exec(text)
    const embedded = exact ?? new RegExp(`<<<[ \\t]*${marker}[ \\t]*\\n([\\s\\S]*?)\\n?>>>`, 'i').exec(text)
    if (!embedded) continue
    const body = trimMarkerPadding(embedded[1])
    if (marker === 'SHORT') return completionAction(body, 'short')
    if (marker === 'LONG') return completionAction(body, 'long')
    return editAction(body, options.editTarget)
  }
  return null
}

/** 空响应/边界回声返回空文本动作（不删原段）；EDIT 无 editTarget 抛 edit_target_missing。 */
function emptyFallback(fallbackKind) {
  return completionAction('', fallbackKind === 'long' ? 'long' : 'short')
}

export function parseWriteInlineAction(raw, options = {}) {
  const fallbackKind = options.fallbackKind ?? 'short'
  const normalized = String(raw ?? '').replace(/\r\n?/g, '\n').replaceAll(String.fromCharCode(0), '')
  const trimmed = normalized.trim()
  // D011：空响应不删原段。
  if (!trimmed) return emptyFallback(fallbackKind)
  if (containsInputBoundaryEcho(trimmed)) return emptyFallback(fallbackKind)

  const marked = parseMarkedActionBlock(trimmed, { editTarget: options.editTarget })
  if (marked) return marked

  try {
    const parsed = JSON.parse(trimmed)
    const action = actionFromJsonValue(parsed, { editTarget: options.editTarget })
    if (action) return action
  } catch (error) {
    // D011：JSON fallback 不可吞 edit_target_missing 后转普通插入。
    if (error?.code === 'edit_target_missing') throw error
    /* XML/plain-text fallbacks below. */
  }

  const short = trimmed.match(/^<short(?:\s[^>]*)?>([\s\S]*?)<\/short>$/i) ?? trimmed.match(/<short(?:\s[^>]*)?>([\s\S]*?)<\/short>/i)
  if (short) return completionAction(short[1], 'short')
  const long = trimmed.match(/^<long(?:\s[^>]*)?>([\s\S]*?)<\/long>$/i) ?? trimmed.match(/<long(?:\s[^>]*)?>([\s\S]*?)<\/long>/i)
  if (long) return completionAction(long[1], 'long')
  const completion = trimmed.match(/^<completion(?:\s[^>]*)?>([\s\S]*?)<\/completion>$/i) ?? trimmed.match(/<completion(?:\s[^>]*)?>([\s\S]*?)<\/completion>/i)
  if (completion) return completionAction(completion[1], fallbackKind === 'long' ? 'long' : 'short')
  const edit = trimmed.match(/^<edit(?:\s[^>]*)?>([\s\S]*?)<\/edit>$/i) ?? trimmed.match(/<edit(?:\s[^>]*)?>([\s\S]*?)<\/edit>/i)
  if (edit) return editAction(edit[1], options.editTarget)

  const labeledCompletion = trimmed.match(/^(?:completion|insert)[:：]\s*([\s\S]*)$/i)
  if (labeledCompletion) return completionAction(labeledCompletion[1], fallbackKind === 'long' ? 'long' : 'short')
  const labeledShort = trimmed.match(/^(?:short)[:：]\s*([\s\S]*)$/i)
  if (labeledShort) return completionAction(labeledShort[1], 'short')
  const labeledLong = trimmed.match(/^(?:long)[:：]\s*([\s\S]*)$/i)
  if (labeledLong) return completionAction(labeledLong[1], 'long')
  const labeledEdit = trimmed.match(/^(?:edit|replacement|replace|new text|edited text|替换文本|修改后|修改|替换)[:：]\s*([\s\S]*)$/i)
  if (labeledEdit) return editAction(labeledEdit[1], options.editTarget)

  if (fallbackKind === 'edit') return editAction(normalized, options.editTarget)
  return completionAction(normalized, fallbackKind === 'long' ? 'long' : 'short')
}

export function extractWriteInlineAction(responseText, options = {}) {
  return parseWriteInlineAction(providerTextFromResponse(responseText), options)
}
