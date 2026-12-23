/** DocContext PreviewSummaryStatus 保留三态；无模型在 preview.js 层回 NOT_RUN（保原件）。 */

/**
 * DocContext hasMeaningfulText 适配：≥25 个 ASCII 字母数字 → ≥25 个真实 CJK+字母数字
 * 字符（\p{Script=Han} 覆盖中文字；长度阈值 50 保留）。纯中文 100 字可摘要。
 */
export function hasMeaningfulText(text) {
  const normalized = String(text).replace(/\s+/g, ' ').trim()
  const meaningfulCount = (normalized.match(/[\p{Script=Han}A-Za-z0-9]/gu) ?? []).length
  return normalized.length >= 50 && meaningfulCount >= 25
}

/**
 * DocContext extractPreviewSummaryText：解析走注入 extractText 端口
 * （preview.js 提供：现 docs 提取链）；无意义文本按 format 给具体原因
 * （PDF/Word/表格文案逐字保留）；aborted 原样抛（取消语义）；unsupported-format
 * 与其余错误回 { text:null, detail }。
 */
export async function extractPreviewSummaryText(input) {
  try {
    const extracted = await input.extractText({
      bytes: input.bytes,
      filename: input.filename,
      mimeType: input.mimeType,
      fileType: input.fileType,
      signal: input.signal,
    })
    const format = String(extracted?.format ?? '')
    const text = typeof extracted?.text === 'string' ? extracted.text : null
    if (text !== null && hasMeaningfulText(text)) return { text }
    if (format === 'pdf') {
      return { text: null, detail: 'No extractable text was found in this PDF.' }
    }
    if (format === 'docx') {
      return { text: null, detail: 'No extractable text was found in this Word document.' }
    }
    if (format === 'spreadsheet') {
      return { text: null, detail: 'No readable worksheet text was found in this spreadsheet.' }
    }
    return { text: null, detail: 'This file does not contain enough text to summarize.' }
  } catch (error) {
    if (error && error.code === 'aborted') throw error
    if (error && error.code === 'unsupported-format') {
      return { text: null, detail: 'This file type is not supported for summary extraction.' }
    }
    const detail = error instanceof Error ? error.message : 'Could not extract text from this file.'
    return { text: null, detail }
  }
}

/**
 * DocContext generateSummary：complete 端口回模型文本（preview.js 接现 Pi 回面
 * ctx.modelText.complete，signal 贯穿）；要点行解析逐字保留（减号/星号/圆点
 * 开头，最多 5 条，无要点回占位句）。
 */
async function generateSummary(text, filename, complete, signal) {
  const response = await complete({
    systemPrompt:
      'You are a legal document analyst. Generate a concise summary of the file as 3-5 bullet points. Each bullet should be a single sentence capturing a key point. Return ONLY the bullet points, one per line, starting each line with "- ".',
    user: `Summarize this file titled "${filename}":\n\n${text.slice(0, 15000)}`,
    maxTokens: 500,
    signal,
  })

  const bullets = String(response)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('-') || line.startsWith('*') || line.startsWith('\u2022'))
    .map((line) => line.replace(/^[-*\u2022]\s*/, '').trim())
    .filter(Boolean)

  return bullets.length ? bullets.slice(0, 5) : ['Summary could not be generated.']
}

/**
 * DocContext buildPreviewSummary 原流程（bytes 缺失 empty → 提取 empty+原因 →
 * 无模型 NOT_RUN（本包新态，保原件不改写）→ 摘要 ready → 模型失败 error）。
 * @param {object} input - { id, sourceType, filename, bytes, userId, mimeType,
 *   fileType, signal, extractText, complete }；extractText/complete 为注入端口
 *   （本包适配：原默认 import 换端口；complete 缺失或抛 model 类不可用错误时
 *   返回 status='NOT_RUN'，不落假摘要）。
 * @returns {Promise<{ id: string, source_type: string, filename: string,
 *   summary: string[], status: 'ready'|'empty'|'error'|'NOT_RUN', detail?: string, reason?: string }>}
 */
export async function buildPreviewSummary(input) {
  if (!input.bytes && typeof input.extractText !== 'function') {
    return {
      id: input.id,
      source_type: input.sourceType,
      filename: input.filename,
      summary: [],
      status: 'empty',
      detail: 'File bytes could not be loaded.',
    }
  }

  const extracted = await extractPreviewSummaryText({
    bytes: input.bytes,
    filename: input.filename,
    mimeType: input.mimeType,
    fileType: input.fileType,
    signal: input.signal,
    extractText: input.extractText,
  })
  if (!extracted.text) {
    return {
      id: input.id,
      source_type: input.sourceType,
      filename: input.filename,
      summary: [],
      status: 'empty',
      detail: extracted.detail,
    }
  }

  if (typeof input.complete !== 'function') {
    return {
      id: input.id,
      source_type: input.sourceType,
      filename: input.filename,
      summary: [],
      status: 'NOT_RUN',
      reason: 'AI model session is not configured.',
    }
  }

  try {
    return {
      id: input.id,
      source_type: input.sourceType,
      filename: input.filename,
      summary: await generateSummary(extracted.text, input.filename, input.complete, input.signal),
      status: 'ready',
    }
  } catch (error) {
    // 无模型/模型不可用（model_unavailable、bridge 未接线）→ NOT_RUN（如实未跑，
    // 不落假摘要，原件不变）；其余模型失败保持 DocContext error 态（detail=错误消息）。
    const message = error instanceof Error ? error.message : String(error)
    if (message === 'model_unavailable'
      || (error && error.name === 'DshBridgeError')
      || /model_unavailable|not wired/i.test(message)) {
      return {
        id: input.id,
        source_type: input.sourceType,
        filename: input.filename,
        summary: [],
        status: 'NOT_RUN',
        reason: message,
      }
    }
    return {
      id: input.id,
      source_type: input.sourceType,
      filename: input.filename,
      summary: [],
      status: 'error',
      detail: message,
    }
  }
}
