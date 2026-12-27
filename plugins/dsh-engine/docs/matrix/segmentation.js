// Source text segmentation: newline/Intl exact index segmentation and optional SaT worker bridge.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { matrixError } from './schema.js'

function conceptSourceForSegmentation(source) {
  if (typeof source === 'string') return { text: source, paragraphs: null, sourceId: '', sourceRevision: 0 }
  const value = source && typeof source === 'object' ? source : {}
  const paragraphs = Array.isArray(value.paragraphs) && value.paragraphs.length
    ? value.paragraphs.map(item => (typeof item === 'string' ? { text: item } : { ...item })) : null
  const text = typeof value.text === 'string' && value.text !== ''
    ? value.text : (paragraphs ? paragraphs.map(item => String(item.text ?? '')).join('\n') : '')
  return { text, paragraphs, sourceId: value.sourceId !== undefined ? String(value.sourceId) : '', sourceRevision: Number(value.sourceRevision ?? 0) }
}

function intlSentenceSegments(text) {
  const segments = []
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    try {
      for (const part of new Intl.Segmenter('zh', { granularity: 'sentence' }).segment(text)) {
        const raw = String(part.segment ?? ''), trimmed = raw.trim()
        if (!trimmed) continue
        const lead = raw.indexOf(trimmed), charStart = Number(part.index) + (lead >= 0 ? lead : 0)
        segments.push({ text: trimmed, charStart, charEnd: charStart + trimmed.length })
      }
      return segments
    } catch { /* fall through */ }
  }
  const regex = /[^。！？!?；;\n]+[。！？!?；;]?/g
  for (let match; (match = regex.exec(text)) !== null;) {
    const raw = match[0], trimmed = raw.trim()
    if (!trimmed) continue
    const lead = raw.indexOf(trimmed), charStart = match.index + (lead >= 0 ? lead : 0)
    segments.push({ text: trimmed, charStart, charEnd: charStart + trimmed.length })
  }
  return segments
}

function segmentParagraphRanges(text, paragraphsInput) {
  const rawText = String(text ?? ''), collected = []
  if (Array.isArray(paragraphsInput) && paragraphsInput.length) {
    let cursor = 0
    paragraphsInput.forEach((item, index) => {
      const pText = String(item?.text ?? item?.raw_text ?? '')
      if (!pText) return
      const foundAt = rawText.indexOf(pText, cursor)
      if (foundAt === -1) throw matrixError('segmentation_mismatch', '来源段落未按顺序逐字出现在原文中，拒绝伪造精确位置')
      collected.push({
        index, text: pText, charStart: foundAt, charEnd: foundAt + pText.length,
        pageNumbers: Array.isArray(item?.pageNumbers) ? item.pageNumbers.slice() : (Array.isArray(item?.page_numbers) ? item.page_numbers.slice() : []),
        additionalContext: String(item?.additionalContext ?? item?.additional_context ?? ''),
        sentencesInput: Array.isArray(item?.sentences) ? item.sentences : [],
      })
      cursor = foundAt + pText.length
    })
    return collected
  }
  const regex = /[^\r\n]+/g
  for (let match, index = 0; (match = regex.exec(rawText)) !== null;) {
    const raw = match[0], trimmed = raw.trim()
    if (!trimmed) continue
    const lead = raw.indexOf(trimmed), charStart = match.index + (lead >= 0 ? lead : 0)
    collected.push({ index: index++, text: trimmed, charStart, charEnd: charStart + trimmed.length, pageNumbers: [], additionalContext: '', sentencesInput: [] })
  }
  return collected
}

function buildNewlineSegmentation(text, paragraphsInput, meta = {}) {
  const paragraphs = segmentParagraphRanges(text, paragraphsInput).map(paragraph => {
    const sentences = []
    if (paragraph.sentencesInput.length) {
      let cursor = paragraph.charStart
      paragraph.sentencesInput.forEach((raw, sentenceIndex) => {
        const sentenceText = typeof raw === 'string' ? raw : String(raw?.text ?? raw?.raw_text ?? '')
        if (!sentenceText) return
        const foundAt = text.indexOf(sentenceText, cursor)
        if (foundAt === -1) throw matrixError('segmentation_mismatch', '段落既有句子未在原文逐字匹配，拒绝伪造位置')
        sentences.push({ index: sentenceIndex, text: sentenceText, charStart: foundAt, charEnd: foundAt + sentenceText.length, paragraphIndex: paragraph.index, pageNumbers: paragraph.pageNumbers.slice(), additionalContext: paragraph.additionalContext })
        cursor = foundAt + sentenceText.length
      })
    } else {
      intlSentenceSegments(paragraph.text).forEach((segment, sentenceIndex) => {
        const charStart = paragraph.charStart + segment.charStart, charEnd = charStart + segment.text.length
        if (text.slice(charStart, charEnd) !== segment.text) throw matrixError('segmentation_mismatch', 'Intl 句索引与原文切片不一致')
        sentences.push({ index: sentenceIndex, text: segment.text, charStart, charEnd, paragraphIndex: paragraph.index, pageNumbers: paragraph.pageNumbers.slice(), additionalContext: paragraph.additionalContext })
      })
    }
    return { index: paragraph.index, text: paragraph.text, charStart: paragraph.charStart, charEnd: paragraph.charEnd, pageNumbers: paragraph.pageNumbers, additionalContext: paragraph.additionalContext, sentences }
  })
  return {
    ok: true, mode: 'newlines', ...meta, text: String(text ?? ''),
    paragraphs: paragraphs.map(({ sentences: s, ...rest }) => ({ ...rest, sentenceCount: s.length })),
    sentences: paragraphs.flatMap(p => p.sentences),
  }
}

function satPythonCommand(options = {}) {
  const parts = String(options.python || process.env.JUSCITE_OFFICE_PYTHON || process.env.JUSCITE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')).trim().split(/\s+/).filter(Boolean)
  return { command: parts[0], prefix: parts.slice(1) }
}

function attachSatListeners(child, { responsePath, timeoutMs, signal, cleanup, resolve }) {
  let settled = false, stderr = '', killedReason = ''
  const onAbort = () => { killedReason = killedReason || 'cancelled'; try { child.kill() } catch {} }
  const settle = payload => {
    if (settled) return
    settled = true; clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); cleanup(); resolve(payload)
  }
  const timer = setTimeout(() => { killedReason = killedReason || 'timeout'; try { child.kill() } catch {} }, timeoutMs)
  if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }) }
  child.stderr?.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-600) })
  child.stdout?.on('data', () => {})
  child.on('error', err => settle({ ok: false, code: 'sat_unavailable', error: `sat_unavailable: ${String(err?.message ?? err)}` }))
  child.on('close', code => {
    if (killedReason === 'cancelled') return settle({ ok: false, code: 'cancelled', error: '已取消' })
    let payload = null
    if (existsSync(responsePath)) { try { const p = JSON.parse(readFileSync(responsePath, 'utf8')); payload = p && typeof p === 'object' ? p : null } catch {} }
    if (payload) return settle(payload)
    if (killedReason === 'timeout') return settle({ ok: false, code: 'sat_unavailable', error: 'sat_unavailable: SaT worker 超时' })
    settle({ ok: false, code: 'sat_unavailable', error: `sat_unavailable: SaT worker 未返回结果（exit ${code}）${stderr ? ': ' + stderr.slice(-200) : ''}` })
  })
}

function runSatWorker(request, options = {}) {
  return new Promise(resolve => {
    const work = mkdtempSync(join(tmpdir(), 'juscite-sat-'))
    const requestPath = join(work, 'request.json'), responsePath = join(work, 'response.json')
    const cleanup = () => { try { rmSync(work, { recursive: true, force: true }) } catch {} }
    writeFileSync(requestPath, JSON.stringify(request), 'utf8')
    const python = satPythonCommand(options)
    if (!python.command) { cleanup(); return resolve({ ok: false, code: 'sat_unavailable', error: 'sat_unavailable: Python 解释器未配置' }) }
    const script = (typeof options.workerPath === 'string' && options.workerPath) || fileURLToPath(new URL('../review-worker.py', import.meta.url))
    const args = [...python.prefix, '-X', 'utf8', script, '--segment-sat', '--mode', String(request.mode || 'sentences')]
    if (options.modelDir) args.push('--model-dir', String(options.modelDir))
    if (options.modelId) args.push('--model-id', String(options.modelId))
    args.push(requestPath, responsePath)
    let child
    try { child = spawn(python.command, args, { cwd: work, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }) }
    catch (error) { cleanup(); return resolve({ ok: false, code: 'sat_unavailable', error: `sat_unavailable: 无法启动 worker: ${String(error?.message ?? error)}` }) }
    attachSatListeners(child, { responsePath, timeoutMs: Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 60000, signal: options.signal, cleanup, resolve })
  })
}

function formatSatSentenceOutput(result, { granularity, input, text }) {
  const paragraphs = [], sentences = []
  ;(Array.isArray(result.paragraphs) ? result.paragraphs : []).forEach((paragraph, paragraphIndex) => {
    const pageNumbers = Array.isArray(paragraph.page_numbers) ? paragraph.page_numbers : []
    const additionalContext = String(paragraph.additional_context ?? ''), paragraphSentences = []
    ;(Array.isArray(paragraph.sentences) ? paragraph.sentences : []).forEach((sentence, sentenceIndex) => {
      const row = {
        index: sentenceIndex, text: String(sentence.text ?? ''), paragraphIndex,
        pageNumbers: Array.isArray(sentence.page_numbers) ? sentence.page_numbers : pageNumbers.slice(),
        additionalContext: String(sentence.additional_context ?? additionalContext),
        ...(sentence.custom_data !== undefined ? { customData: sentence.custom_data } : {}),
      }
      paragraphSentences.push(row); sentences.push(row)
    })
    paragraphs.push({ index: paragraphIndex, text: String(paragraph.text ?? ''), pageNumbers, additionalContext, sentences: paragraphSentences, sentenceCount: paragraphSentences.length })
  })
  return { ok: true, mode: 'sat', granularity, sourceId: input.sourceId, sourceRevision: input.sourceRevision, text, paragraphs, sentences }
}

export async function segmentSourceText(source, options = {}) {
  const mode = String(options.mode ?? 'newlines').trim().toLowerCase()
  const input = conceptSourceForSegmentation(source), text = input.text
  if (typeof text !== 'string' || !text.trim()) throw matrixError('empty_source_text', '来源文本为空，无法分段')
  if (mode === 'newlines') {
    const base = buildNewlineSegmentation(text, input.paragraphs, { sourceId: input.sourceId, sourceRevision: input.sourceRevision })
    return options.granularity === 'paragraphs' ? { ...base, sentences: [] } : base
  }
  if (mode !== 'sat') throw matrixError('invalid_segmentation_mode', '分段 mode 只允许 newlines 或 sat')
  const granularity = options.granularity === 'paragraphs' ? 'paragraphs' : 'sentences'
  if (granularity === 'paragraphs') {
    const result = await runSatWorker({ mode: 'paragraphs', text, model_dir: options.modelDir ?? null, model_id: options.modelId ?? null }, options)
    if (!result.ok) { const c = result.code || 'sat_unavailable'; throw matrixError(c, result.error || 'sat_unavailable: SaT 分段不可用', c === 'sat_unavailable' ? 503 : (c === 'cancelled' ? 499 : 400)) }
    const paragraphs = (Array.isArray(result.paragraphs) ? result.paragraphs : []).map((t, i) => ({ index: i, text: String(t), pageNumbers: [], additionalContext: '', sentenceCount: 0 }))
    return { ok: true, mode: 'sat', granularity, sourceId: input.sourceId, sourceRevision: input.sourceRevision, text, paragraphs, sentences: [] }
  }
  const srcParagraphs = input.paragraphs ?? buildNewlineSegmentation(text, null, {}).paragraphs.map(p => ({ text: p.text, additional_context: p.additionalContext, page_numbers: p.pageNumbers, custom_data: {} }))
  const result = await runSatWorker({
    mode: 'sentences', model_dir: options.modelDir ?? null, model_id: options.modelId ?? null,
    paragraphs: srcParagraphs.map(p => ({
      text: String(p.text ?? p.raw_text ?? ''), additional_context: String(p.additionalContext ?? p.additional_context ?? ''),
      page_numbers: Array.isArray(p.pageNumbers) ? p.pageNumbers : (Array.isArray(p.page_numbers) ? p.page_numbers : []),
      ...(p.customData !== undefined ? { custom_data: p.customData } : {}), ...(p.custom_data !== undefined ? { custom_data: p.custom_data } : {}),
    })),
  }, options)
  if (!result.ok) { const c = result.code || 'sat_unavailable'; throw matrixError(c, result.error || 'sat_unavailable: SaT 分段不可用', c === 'sat_unavailable' ? 503 : (c === 'cancelled' ? 499 : 400)) }
  return formatSatSentenceOutput(result, { granularity, input, text })
}
