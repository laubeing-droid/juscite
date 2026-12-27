// Matrix cell content protocol, format suffixes, prompt drafting, export formatting, presets, and NDJSON line consumer.
import { str } from '../shared/utils.js'
import {
  PROMPT_PRESETS as ANCHOR_COLUMN_PRESETS,
  COLUMN_PRESETS_ZH_ALIASES,
  getPresetConfig as anchorGetPresetConfig,
} from '../upstream/review-anchor/column-presets.js'

export const CELL_FLAGS = ['green', 'grey', 'yellow', 'red']
export const numberOrUndefined = value => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)

export function parseCellContent(raw) {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw === 'object') {
    if (!Array.isArray(raw) && ('summary' in raw || 'value' in raw)) {
      const confidence = numberOrUndefined(raw.reported_confidence ?? raw.confidence)
      return {
        summary: String(raw.summary ?? raw.value ?? ''),
        flag: CELL_FLAGS.includes(raw.flag) ? raw.flag : undefined,
        reasoning: typeof raw.reasoning === 'string' ? raw.reasoning : '',
        ...(confidence !== undefined ? { confidence } : {}),
        ...(raw.source && typeof raw.source === 'object' ? { source: raw.source } : {}),
      }
    }
    return null
  }
  if (typeof raw === 'string') {
    let parsed
    try { parsed = JSON.parse(raw) } catch { return { summary: raw, flag: 'grey', reasoning: '' } }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { summary: raw, flag: 'grey', reasoning: '' }
    const confidence = numberOrUndefined(parsed.reported_confidence ?? parsed.confidence)
    return {
      summary: String(parsed.summary ?? parsed.value ?? '').trim(),
      flag: CELL_FLAGS.includes(parsed.flag) ? parsed.flag : undefined,
      reasoning: typeof parsed.reasoning === 'string' ? parsed.reasoning : '',
      ...(confidence !== undefined ? { confidence } : {}),
      ...(parsed.source && typeof parsed.source === 'object' ? { source: parsed.source } : {}),
    }
  }
  return null
}

export function parseGeneratedCellContent(rawText) {
  const trimmed = String(rawText ?? '').trim()
  if (!trimmed) return null
  const unfenced = trimmed.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```$/, '').trim()
  let parsed
  try { parsed = JSON.parse(unfenced) } catch { return { summary: trimmed.slice(0, 500), flag: 'grey', reasoning: '' } }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { summary: trimmed.slice(0, 500), flag: 'grey', reasoning: '' }
  const summary = String(parsed.summary ?? parsed.value ?? '').trim()
  const confidence = numberOrUndefined(parsed.reported_confidence ?? parsed.confidence)
  return {
    summary: summary || 'Not addressed',
    flag: CELL_FLAGS.includes(parsed.flag) ? parsed.flag : 'grey',
    reasoning: String(parsed.reasoning ?? ''),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(parsed.source && typeof parsed.source === 'object' ? { source: parsed.source } : {}),
  }
}

export function formatPromptSuffix(format, tags) {
  switch (format) {
    case 'bulleted_list':
      return ' The "summary" field in your JSON response must be a markdown bulleted list only — no prose. Format: each item on its own line, prefixed with "* " (asterisk + single space), e.g.\n* First item\n* Second item\n* Third item'
    case 'number':
      return ' The "summary" field in your JSON response must be a single number only. No units or explanation.'
    case 'percentage':
      return ' The "summary" field in your JSON response must be a single percentage value only (e.g. 42%). No explanation.'
    case 'monetary_amount':
      return ' The "summary" field in your JSON response must be the monetary value only, including currency symbol (e.g. $1,234.56). No explanation.'
    case 'currency':
      return ' The "summary" field in your JSON response must contain only the currency code(s). Wrap each code in double square brackets, e.g. [[USD]] or [[EUR]]. No other text.'
    case 'yes_no':
      return ' The "summary" field in your JSON response must be [[Yes]] or [[No]] only. The "reasoning" field MUST include an inline citation [[document:SOURCE_DOCUMENT_ID||page:N||quote:verbatim excerpt ≤25 words]] pointing to the exact language in the document that supports the Yes/No answer.'
    case 'date':
      return ' The "summary" field in your JSON response must be the date only in DD Month YYYY format (e.g. 1 January 2024). If a range, give both dates separated by an em dash. The "reasoning" field MUST include an inline citation [[document:SOURCE_DOCUMENT_ID||page:N||quote:verbatim excerpt ≤25 words]] pointing to the exact place in the document where the date is found.'
    case 'tag':
      return tags?.length
        ? ` The "summary" field in your JSON response must contain exactly one tag wrapped in double square brackets. Available tags: ${tags.map(t => `[[${t}]]`).join(', ')}. No other text. The "reasoning" field MUST include an inline citation [[document:SOURCE_DOCUMENT_ID||page:N||quote:verbatim excerpt ≤25 words]] pointing to the exact language in the document that supports the chosen tag.`
        : ''
    default: return ''
  }
}

function buildDraftPromptMessages({ title, format, tags, documentName }) {
  const formatDescriptions = {
    text: 'free-form text', bulleted_list: 'a bulleted list', number: 'a single number',
    percentage: 'a percentage value', monetary_amount: 'a monetary amount', currency: 'a currency code',
    yes_no: 'Yes or No', date: 'a date', tag: tags.length ? `one of these tags: ${tags.join(', ')}` : 'a tag',
  }
  const userMessage = `Column title: ${title}`
    + (documentName ? `\nDocument type/name: ${documentName}` : '')
    + `\nExpected response format: ${formatDescriptions[format] ?? 'free-form text'}`
    + (format === 'tag' && tags.length ? `\nAvailable tags: ${tags.join(', ')}` : '')
    + '\n\nWrite the best extraction prompt for a legal tabular review column with this title. Do NOT include any instruction about the response format in the prompt — format handling is applied separately and must not be duplicated inside the prompt text.'
  return [
    { role: 'system', content: 'You write high-quality column prompts for legal tabular review workflows. Return only valid JSON with a single field: {"prompt": string}. The prompt you write must focus solely on what to extract — never on how to format the response.' },
    { role: 'user', content: userMessage },
  ]
}

export async function draftColumnPrompt(input = {}, options = {}) {
  const complete = options.complete, title = str(input?.title)
  if (!title) return { ok: false, status: 400, code: 'validation_error', error: 'title is required' }
  if (typeof complete !== 'function') return { ok: false, status: 503, code: 'model_unavailable', error: '模型通道不可用（modelText.complete 未接线）' }
  const format = str(input.format) || 'text'
  const tags = Array.isArray(input.tags) ? input.tags.map(String).filter(Boolean) : []
  const documentName = str(input.documentName ?? input.document_name)
  const signal = options.signal
  const cancelled = () => ({ ok: false, status: 499, code: 'cancelled', error: '已取消（未生成提示，未修改列）' })
  if (signal?.aborted) return cancelled()
  let completion
  try {
    completion = await complete({
      model: str(input.model) || 'auto', messages: buildDraftPromptMessages({ title, format, tags, documentName }),
      maxTokens: 512, timeoutMs: options.timeoutMs ?? input.timeoutMs ?? 60_000, signal,
    })
  } catch (error) {
    if (signal?.aborted || error?.code === 'aborted' || error?.name === 'AbortError' || error?.code === 'model_text_aborted') return cancelled()
    const message = String(error?.message ?? error)
    const timedOut = error?.code === 'provider_timeout' || error?.code === 'timeout' || error?.name === 'TimeoutError' || /timeout|timed out/i.test(message)
    return timedOut ? { ok: false, status: 502, code: 'prompt_timeout', error: '起草列提示超时（未修改列）' } : { ok: false, status: 502, code: 'prompt_failed', error: `Failed to generate prompt from LLM: ${message}` }
  }
  if (signal?.aborted) return cancelled()
  const unfenced = String(completion?.text ?? '').trim().replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```$/, '').trim()
  let parsed
  try { parsed = JSON.parse(unfenced) } catch { return { ok: false, status: 502, code: 'prompt_failed', error: 'Failed to generate prompt from LLM' } }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.prompt === 'string' && parsed.prompt.trim()) {
    const prompt = parsed.prompt.trim()
    return { ok: true, data: { prompt, source: 'llm' }, prompt, source: 'llm', format, ...(tags.length ? { tags: [...tags] } : {}), format_suffix: formatPromptSuffix(format, tags) }
  }
  return { ok: false, status: 502, code: 'prompt_empty', error: 'LLM returned an empty prompt' }
}

export function sanitizeFilename(name) {
  return String(name ?? '').replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Tabular Review'
}

export function extractCitationMarkers(text) {
  const markers = [], pattern = /\[\[([^\[\]]*\|\|[^\[\]]*)\]\]/g
  let match
  while ((match = pattern.exec(String(text ?? ''))) !== null) {
    const body = match[1]
    if (!/\b(?:page|quote|sheet|cell)\s*:/i.test(body)) continue
    const parts = body.split('||').map(p => p.trim())
    const pagePart = parts.find(p => /^page\s*:/i.test(p)), quotePart = parts.find(p => /^quote\s*:/i.test(p))
    markers.push({ raw: match[0], page: pagePart ? pagePart.replace(/^page\s*:\s*/i, '') : '', quote: quotePart ? quotePart.replace(/^quote\s*:\s*/i, '') : '' })
  }
  return markers
}

export function stripCitationsForExport(text) {
  return String(text ?? '')
    .replace(/\[\[(?:document:[^\[\]|]*\|\|)?(?:page\s*:\s*[^\[\]|]+|sheet\s*:[^\[\]|[]+\|\|cell\s*:[^\[\]|]+)\|\|[^\[\]]*\]\]/gi, '')
    .replace(/\[\[[^\[\]]*\|\|[^\[\]]*\]\]/g, '')
    .replace(/§\d+§/g, '')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/[ \t]+/g, ' ').trim()
}

export function formatCellForExport(cell) {
  if (!cell) return ''
  const status = String(cell.status ?? '')
  if (status === 'pending' || status === 'generating' || status === 'queued') return ''
  if (status === 'error') return 'Error'
  const summary = (cell.parsedInfo ?? parseCellContent(cell.content))?.summary ?? ''
  return summary ? stripCitationsForExport(summary) : ''
}

export const hasInlineCitation = text => /\[\[[^\[\]]*(?:page\s*:\s*\d+|sheet\s*:[^\[\]|]+\|\|\s*cell\s*:[^\[\]|]+)[^\[\]]*\]\]/i.test(String(text ?? ''))

const isSingleDateText = value => /^\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}$/.test(String(value ?? '').trim()) || /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '').trim())

function isParseableDateSummary(summary) {
  const text = String(summary ?? '').trim()
  if (!text) return false
  if (/^(not\s+specified|not\s+found|not\s+addressed)$/i.test(text) || isSingleDateText(text)) return true
  const parts = text.split(/\s*(?:—|–|\s+to\s+)\s*/i).map(p => p.trim()).filter(Boolean)
  return parts.length === 2 && parts.every(isSingleDateText)
}

export function checkCellFormat(input = {}) {
  const summary = String(input.summary ?? '').trim(), reasoning = String(input.reasoning ?? '')
  const format = String(input.format ?? ''), tags = Array.isArray(input.tags) ? input.tags : [], reasons = []
  if (!summary) { reasons.push('empty_summary') } else {
    const tagMatch = summary.match(/^\[\[([^\[\]]+)\]\]$/)
    if (format === 'tag') {
      const found = tagMatch ? tagMatch[1].trim() : null
      if (!found) reasons.push('tag_not_wrapped')
      else if (!tags.some(tag => tag === found)) reasons.push('tag_not_in_enum')
      if (!hasInlineCitation(reasoning)) reasons.push('missing_citation')
    } else if (format === 'yes_no') {
      const norm = tagMatch ? tagMatch[1].trim().toLowerCase() : summary.toLowerCase()
      if (norm !== 'yes' && norm !== 'no') reasons.push('invalid_yes_no')
      if (!hasInlineCitation(reasoning)) reasons.push('missing_citation')
    } else if (format === 'date') {
      if (!isParseableDateSummary(summary)) reasons.push('unparseable_date')
      if (!hasInlineCitation(reasoning)) reasons.push('missing_citation')
    } else if (format === 'number' && !/^-?\d+(?:[.,]\d+)?$/.test(summary)) reasons.push('unparseable_number')
    else if (format === 'percentage' && !/^-?\d+(?:[.,]\d+)?\s*%$/.test(summary)) reasons.push('unparseable_percentage')
    else if (format === 'monetary_amount' && (!(/[¥$€£₹]/.test(summary) || /\b(?:USD|EUR|CNY|RMB|GBP|JPY|HKD|SGD|AUD|CAD|CHF)\b/i.test(summary)) || !/\d/.test(summary))) reasons.push('unparseable_monetary')
    else if (format === 'currency' && !/^(?:\[\[[A-Z]{3}\]\])(?:\s*\[\[[A-Z]{3}\]\])*$/.test(summary)) reasons.push('invalid_currency')
    else if (format === 'bulleted_list') {
      const lines = summary.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
      if (!lines.length || !lines.every(l => /^[*-]\s+/.test(l))) reasons.push('not_bulleted_list')
    }
    if (typeof input.confidence === 'number' && Number.isFinite(input.confidence) && input.confidence < 0.7) reasons.push('low_confidence')
    if (input.hasSource === false) reasons.push('missing_source')
  }
  const status = reasons.length === 0 ? 'ok' : (reasons.length === 1 && reasons[0] === 'empty_summary' ? 'unverified' : 'needs_review')
  return {
    status, reasons, format,
    format_guaranteed: status === 'ok' && ['bulleted_list', 'number', 'percentage', 'monetary_amount', 'currency', 'yes_no', 'date', 'tag'].includes(format),
    confidence: typeof input.confidence === 'number' ? input.confidence : null, has_source: input.hasSource !== false,
  }
}

export function listColumnPresets() {
  return ANCHOR_COLUMN_PRESETS.map(p => ({
    name: p.name, format: p.format, prompt: p.prompt, pattern: p.matches?.source ?? '', flags: p.matches?.flags ?? 'i',
    ...(p.tags ? { tags: [...p.tags] } : {}), zh_aliases: [...(COLUMN_PRESETS_ZH_ALIASES[p.name] ?? [])],
  }))
}

export function importColumnPresets(input) {
  if (input && typeof input === 'object' && (input.list === true || input.action === 'list')) return { ok: true, presets: listColumnPresets() }
  const title = typeof input === 'string' ? input : String(input?.title ?? input?.name ?? '')
  const config = anchorGetPresetConfig(title)
  if (!config) return { ok: true, title, matched: false, preset: null }
  return {
    ok: true, title, matched: true, name: config.name, matched_by: config.matched_by,
    ...(config.matched_alias ? { matched_alias: config.matched_alias } : {}),
    prompt: config.prompt, format: config.format, ...(config.tags ? { tags: [...config.tags] } : {}),
    preset: { name: config.name, prompt: config.prompt, format: config.format, ...(config.tags ? { tags: [...config.tags] } : {}) },
  }
}

export async function consumeCellResultLines(input, persist) {
  const lines = Array.isArray(input) ? input : String(input ?? '').split(/\r?\n/)
  const persisted = [], skipped = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = String(lines[index] ?? '').trim()
    if (!line) continue
    let parsed
    try { parsed = JSON.parse(line) } catch (error) { skipped.push({ index, reason: 'invalid_json', error: String(error?.message ?? error), line }); continue }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { skipped.push({ index, reason: 'invalid_shape', error: 'NDJSON 行必须是 JSON 对象', line }); continue }
    if (typeof persist !== 'function') { skipped.push({ index, reason: 'invalid_persist', error: '缺少持久化回调', line }); continue }
    try { persisted.push({ index, value: await persist(parsed) }) } catch (error) {
      throw Object.assign(new Error(`持久化回调失败（第 ${index + 1} 行）：${error?.message ?? error}`), { code: 'cell_persist_failed', cause: error, persisted, skipped })
    }
  }
  return { persisted, skipped }
}
