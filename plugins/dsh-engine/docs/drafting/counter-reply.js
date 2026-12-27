import { unzipSync } from 'fflate'
import {
  abortPromise, DraftingError, extractJsonObject, makeClient,
  providerFail, record, sha256, str,
} from './common.js'

export const COUNTER_REPLY_PROMPT = "You are counsel responding to the OTHER SIDE's tracked change to a contract, on our client's behalf. Our preferred and fallback positions are in the context (when provided). Write a SHORT, professional reply comment addressed to the counterparty that we could paste into the margin next to their change: either accept it briefly, push back with a concise reason, or propose a SPECIFIC compromise grounded in our fallback position. Be concrete and courteous, in the register one counsel uses to another. Do not invent facts, numbers, or authority that are not given. Keep it under 60 words. Output ONLY the comment text: no preamble, no surrounding quotes, no label."

export function countReplyWords(text) {
  const source = String(text ?? '').trim()
  if ((source.match(/[\u4e00-\u9fff]/g) ?? []).length > 0) {
    return { word_count: source.replace(/\s+/g, '').length, unit: 'characters', limit: null, over_limit: false }
  }
  const words = source ? source.split(/\s+/).filter(Boolean) : []
  return { word_count: words.length, unit: 'words', limit: 60, over_limit: words.length > 60 }
}

export function trimReplyToSixtyWords(text) {
  const source = String(text ?? '').trim(), counted = countReplyWords(source)
  if (counted.unit !== 'words' || counted.word_count <= 60) return { text: source, truncated: false, ...counted }
  return { text: source.split(/\s+/).filter(Boolean).slice(0, 60).join(' '), truncated: true, word_count: 60, unit: 'words', limit: 60, over_limit: false }
}

function normalizePlaybookRungs(playbook) {
  if (!record(playbook)) return { present: false, rungs: [] }
  const rungs = (Array.isArray(playbook.rungs) ? playbook.rungs : []).flatMap((r, i) => {
    if (!record(r)) return []
    const text = str(r.text)
    if (!text) return []
    return [{
      id: str(r.id) || `rung-${i + 1}`, label: str(r.label) || `rung-${i + 1}`,
      ...(r.months !== undefined ? { months: Number(r.months) } : {}),
      text, authorized: r.authorized === true, source: str(r.source),
    }]
  })
  return { present: true, rungs, clause: str(playbook.clause ?? playbook.clauseKey ?? playbook.name) }
}

function bodyProjectionSha(bytes) {
  try {
    const doc = unzipSync(new Uint8Array(bytes))['word/document.xml']
    if (!doc) return null
    const xml = Buffer.from(doc).toString('utf8'), texts = []
    for (const m of xml.matchAll(/<w:(?:t|delText)(?:\s[^>]*)?>([\s\S]*?)<\/w:(?:t|delText)>/g)) {
      texts.push(m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"))
    }
    return sha256(Buffer.from(texts.join('\u0000'), 'utf8'))
  } catch { return null }
}

function parseCounterReplyOutput(rawText, internalNote, playbook, authorizedRungs) {
  let replyText = String(rawText ?? '').trim(), usedRungId = null, unparsed = false
  try {
    const parsed = extractJsonObject(replyText)
    if (record(parsed)) {
      replyText = str(parsed.reply ?? parsed.reply_text ?? parsed.text)
      usedRungId = typeof parsed.used_rung === 'string' && parsed.used_rung.trim() ? parsed.used_rung.trim() : null
    }
  } catch { unparsed = true }
  if (!replyText) throw new DraftingError('reply could not be generated: empty response', 'empty_reply', 502, { raw_excerpt: String(rawText ?? '').slice(0, 200) })
  if (internalNote && replyText.includes(internalNote)) throw new DraftingError('draft echoed an internal floor note into outgoing text', 'internal_note_leak', 422)
  let usedRung = null
  if (playbook.present && usedRungId) {
    usedRung = authorizedRungs.find((r) => r.id === usedRungId) ?? null
    if (!usedRung) throw new DraftingError(`model chose an unauthorized rung: ${usedRungId}`, 'unauthorized_rung', 422, { used_rung: usedRungId, authorized_rungs: authorizedRungs.map((r) => r.id) })
  }
  return { replyText, usedRung, unparsed }
}

async function draftCounterReply(deps, runReplyPrompt, input = {}, options = {}) {
  if (!record(input)) throw new DraftingError('counter reply request must be an object', 'invalid_request', 400)
  const changeText = str(input.changeText ?? input.change_text)
  if (!changeText) throw new DraftingError('changeText is required', 'change_text_required', 400)
  if (changeText.length > 20_000) throw new DraftingError('changeText is too long', 'change_text_too_long', 400)
  const signal = options.signal ?? input.signal, playbook = normalizePlaybookRungs(input.playbook)
  const authorizedRungs = playbook.rungs.filter((r) => r.authorized === true)
  if (playbook.present && !authorizedRungs.length) throw new DraftingError('playbook has no authorized rung; refusing to invent a fallback position', 'no_authorized_rung', 422)
  const hasFallback = authorizedRungs.some((r) => /备选|fallback|walk.?away|alternative/i.test(`${r.label} ${r.id}`))
  const positionsLines = authorizedRungs.map((r) => `[${r.id}] ${r.label}${r.months !== undefined ? ` (${r.months} 月)` : ''}: ${r.text}${r.source ? `  (source: ${r.source})` : ''}`).join('\n')
  const context = (authorizedRungs.length ? `OUR AUTHORIZED POSITIONS (use only these rungs; never invent another position):\n${positionsLines}\n\n` : 'OUR POSITIONS: (none provided; do not claim any playbook grounding)\n\n') + `THEIR CHANGE:\n${changeText}`
  const prompt = `${COUNTER_REPLY_PROMPT}\n\nIf authorized positions are listed, return JSON {"reply": string, "used_rung": string} choosing one authorized rung id and citing no other position; otherwise return JSON {"reply": string, "used_rung": null}. Do not include internal notes or margins data.\n\n${context}`
  const internalNote = typeof input.internalNote === 'string' ? input.internalNote.trim() : ''
  let acc = '', rawText
  try {
    rawText = await runReplyPrompt(prompt, 'Counterparty reply draft', str(input.model) || undefined, signal, (d) => { acc += String(d ?? '') })
  } catch (error) {
    if (error?.code === 'aborted' || error?.name === 'AbortError') throw new DraftingError('答复草拟已取消', 'cancelled', 499)
    if (acc.trim()) {
      return {
        ok: true, status: 'partial', partial: true, editable: true, send_ready: false, text: acc.trim(), truncated: false,
        ...countReplyWords(acc.trim()), grounded: false, grounding: 'partial_stream', used_rung: null, source: null,
        authorized_rungs: authorizedRungs.map((r) => ({ id: r.id, label: r.label, source: r.source })),
        stream_error: String(error?.message ?? error), auto_sent: false, applied_to_body: false, internal_note_forwarded: false,
      }
    }
    throw providerFail(error, { stage: 'counter_reply' })
  }
  if (signal?.aborted) throw new DraftingError('答复草拟已取消', 'cancelled', 499)
  const { replyText, usedRung, unparsed } = parseCounterReplyOutput(rawText, internalNote, playbook, authorizedRungs)
  const trimmed = trimReplyToSixtyWords(replyText)
  const grounded = Boolean(playbook.present && authorizedRungs.length > 0 && hasFallback && usedRung && !unparsed)
  return {
    ok: true, status: 'completed', partial: false, editable: true, send_ready: false,
    text: trimmed.text, truncated: trimmed.truncated, word_count: trimmed.word_count, unit: trimmed.unit, limit: trimmed.limit, over_limit: trimmed.over_limit,
    grounded, grounding: grounded ? 'complete_snapshot_rung' : (playbook.present ? 'partial_or_unverified' : 'ungrounded_no_playbook'),
    used_rung: usedRung ? { id: usedRung.id, label: usedRung.label, months: usedRung.months ?? null, text: usedRung.text } : null,
    source: usedRung?.source || null, source_known: Boolean(usedRung?.source),
    authorized_rungs: authorizedRungs.map((r) => ({ id: r.id, label: r.label, months: r.months ?? null, source: r.source })),
    ...(playbook.present && !hasFallback ? { missing: ['fallback'] } : {}),
    auto_sent: false, applied_to_body: false, internal_note_forwarded: false,
    ...(internalNote ? { internal_note_handled: 'excluded_from_outgoing' } : {}),
  }
}

async function insertCounterReply(deps, input = {}, options = {}) {
  const { docs, markup } = deps
  if (!record(input)) throw new DraftingError('insert request must be an object', 'invalid_request', 400)
  const documentId = str(input.documentId), commentId = input.commentId ?? input.thread, text = str(input.text)
  if (!documentId) throw new DraftingError('documentId is required', 'document_required', 400)
  if (commentId === undefined || commentId === null || String(commentId).trim() === '') throw new DraftingError('commentId is required', 'comment_required', 400)
  if (!text) throw new DraftingError('reply text is required', 'reply_text_required', 400)
  const internalNote = typeof input.internalNote === 'string' ? input.internalNote.trim() : ''
  if (internalNote && text.includes(internalNote)) throw new DraftingError('internal floor note must not be sent in outgoing reply text', 'internal_note_leak', 422)
  if (!markup || typeof markup.replyOne !== 'function') throw new DraftingError('comment thread writer is not wired', 'markup_unavailable', 503)
  let document
  try { document = docs.getDocument(documentId) } catch { throw new DraftingError('文书不存在', 'document_not_found', 404) }
  if (!document || document.deleted_at) throw new DraftingError('文书不存在', 'document_not_found', 404)
  const baseRevision = input.baseRevision === undefined || input.baseRevision === null ? document.revision : Number(input.baseRevision)
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) throw new DraftingError('baseRevision must be a positive integer', 'invalid_revision', 400)
  if (Number(document.revision) !== baseRevision) throw new DraftingError('文书已有新版本（409）：请刷新批注线程后重试，原输入已保留', 'document_revision_changed', 409, { baseRevision, currentRevision: document.revision })
  const projOf = (rev) => { try { return bodyProjectionSha(Buffer.from(deps.docx.open({ documentId, revision: rev }).contentBase64, 'base64')) } catch { return null } }
  const beforeProjection = projOf(baseRevision)
  const result = await markup.replyOne({ documentId, baseRevision, expectedRevision: baseRevision, commentId: String(commentId), text, by: str(input.by) || '律师' }, options)
  if (result?.status !== 'inserted') {
    return { ok: result?.status !== 'failed_target', status: result?.status ?? 'failed_target', reason: result?.reason ?? '批注回复未写入', documentId, revision: result?.revision ?? baseRevision, internal_note_forwarded: false, applied_to_body: false }
  }
  const afterProjection = projOf(result.revision)
  return {
    ok: true, status: 'inserted', documentId, revision: result.revision, commentId: String(result.id), thread: String(result.thread ?? commentId),
    body_projection_unchanged: beforeProjection !== null && afterProjection !== null && beforeProjection === afterProjection,
    body_projection_sha256_before: beforeProjection, body_projection_sha256_after: afterProjection,
    internal_note_forwarded: false, applied_to_body: false,
  }
}

export function createCounterReplyService(deps = {}) {
  const client = makeClient(deps, 40, 2 * 60 * 1000), stream = deps.streamReply ?? null
  const runReplyPrompt = async (prompt, title, model, signal, onDelta) => {
    if (typeof stream === 'function') return await stream({ prompt, model, signal, onDelta })
    const res = await Promise.race([
      client.runTurn({ prompt, title, model, toolPolicy: 'none', memoryPolicy: 'none', signal, timeoutMs: deps.replyTimeoutMs ?? 60_000, onDelta }),
      ...(signal ? [abortPromise(signal)] : []),
    ])
    return res.text
  }
  return {
    draftCounterReply: (input, opts) => draftCounterReply(deps, runReplyPrompt, input, opts),
    insertCounterReply: (input, opts) => insertCounterReply(deps, input, opts),
  }
}
