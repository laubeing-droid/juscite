/** Outbound receipt, pending AI request, strict send, preflight, and audit helpers for privacy-control.js. */
import { randomUUID } from 'node:crypto'
import { PrivacyRulesError } from '../../privacy-rules.js'
import { PRIVACY_PENDING_PROMPT_MAX, PRIVACY_MAX_SOURCES } from '../../privacy-vault.js'
import { privacyRequestOwner } from '../../privacy.js'
import { runTx } from './helpers.js'

const MODEL_TURN_RESULTS = new Set(['prepared', 'transport_attempted', 'response_received', 'error'])
export const failControl = (code, status = 400) => { throw new PrivacyRulesError(code, status) }
export const safeFailure = failure => failure.code || (['privacy_data_key_conflict'].includes(failure.message) ? failure.message : 'privacy_control_operation_failed')
const parseIds = value => { if (!Array.isArray(value) || value.length > PRIVACY_MAX_SOURCES || value.some(id => typeof id !== 'string' || !id)) failControl('privacy_sources_invalid'); return [...new Set(value)] }
const copySummary = c => ({ sourceId: c.sourceId, role: c.role, artifactId: c.artifactId, documentId: c.documentId, sourceRevision: c.sourceRevision, title: c.title })

function assertPacketReady(packet) {
  if (packet.ready) return
  const stale = packet.blocked.some(item => item.reason === 'source_revision_changed')
  const failure = new PrivacyRulesError(stale ? 'privacy_outbound_receipt_stale' : 'privacy_outbound_blocked', 409)
  failure.blocked = packet.blocked; throw failure
}

export function sanitizeTexts(parts) {
  if (!Array.isArray(parts) || parts.some(p => typeof p !== 'string') || parts.join('').length > 200000) failControl('privacy_text_invalid')
  const seen = new Map(), aliases = {}, counts = new Map(), occupied = parts.join('\n')
  const token = (kind, raw) => {
    if (!raw) return raw
    const key = kind + '|' + raw
    if (!seen.has(key)) {
      let n = counts.get(kind) || 0
      do { n++ } while (occupied.includes('[' + kind + '-' + n + ']'))
      counts.set(kind, n); const tag = '[' + kind + '-' + n + ']'; seen.set(key, tag)
      if (kind === '姓名') aliases[tag] = '当事人' + n
    }
    return seen.get(key)
  }
  const roles = /(原告|被告|被申请人|申请人|委托人|当事人|甲方|乙方|上诉人|法定代表人)([：:\s]*)([\p{Script=Han}]{2,4}?)(?=$|[\s，。；、：,;:.！？的向将与和诉于系在已称因对及为])|(?<![A-Za-z0-9])([0-9]{17}[\dXx]|[0-9]{15,19}|1[3-9]\d{9})(?!\d)|([\w.+-]+@[\w.-]+\.\w+)/gu
  const tagged = parts.map(part => part.replace(roles, (_, role, gap, name, num, email) => name ? role + gap + token('姓名', name) : token(email ? '邮箱' : '号码', email || num)))
  const known = [...seen].filter(([k]) => k.startsWith('姓名|')).map(([k, tag]) => [k.slice(3), tag]).sort((a, b) => b[0].length - a[0].length)
  return { texts: tagged.map(text => known.reduce((out, [name, tag]) => out.replaceAll(name, tag), text)), aliases }
}

export function cleanOutboundTitle(value) {
  const raw = String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 160)
  if (!raw) return '未命名材料'
  try { return sanitizeTexts([raw]).texts[0] || '未命名材料' } catch { return '未命名材料' }
}

export function modelTurnAudit(ctx, entry) {
  if (!entry || typeof entry !== 'object') failControl('privacy_audit_entry_invalid')
  if (!MODEL_TURN_RESULTS.has(entry.result)) failControl('privacy_audit_result_invalid')
  const requestId = typeof entry.requestId === 'string' && entry.requestId.trim() ? entry.requestId.trim() : null
  const turnId = typeof entry.turnId === 'string' && entry.turnId.trim() ? entry.turnId.trim() : null
  if (!requestId && !turnId) failControl('privacy_audit_subject_invalid')
  const summary = entry.summary && typeof entry.summary === 'object' && Number.isSafeInteger(entry.summary.bytes) && entry.summary.bytes >= 0 && typeof entry.summary.sha256 === 'string' && /^[0-9a-f]{64}$/.test(entry.summary.sha256) ? { bytes: entry.summary.bytes, sha256: entry.summary.sha256 } : null
  const engineReport = entry.engineReport && typeof entry.engineReport === 'object' && Array.isArray(entry.engineReport.documentIds) && entry.engineReport.documentIds.length ? { documentIds: [...new Set(entry.engineReport.documentIds.map(id => String(id)).filter(Boolean))] } : 'report_unavailable'
  ctx.audit('privacy.model.turn', requestId || turnId, {
    requestId, turnId: turnId ?? null, result: entry.result, step: Number.isSafeInteger(entry.step) ? entry.step : null,
    provider: typeof entry.provider === 'string' ? entry.provider : null, model: typeof entry.model === 'string' ? entry.model : null,
    scenario: typeof entry.scenario === 'string' && entry.scenario.trim() ? entry.scenario.trim() : 'unreviewed_input',
    rulesRevision: Number.isSafeInteger(entry.rulesRevision) ? entry.rulesRevision : null,
    sourceRevision: typeof entry.sourceRevision === 'string' ? entry.sourceRevision : null,
    counts: entry.counts && typeof entry.counts === 'object' ? entry.counts : null, summary, engineReport,
    attempts: Number.isSafeInteger(entry.attempts) && entry.attempts > 0 ? entry.attempts : 1,
    detail: typeof entry.detail === 'string' ? entry.detail.slice(0, 200) : null,
  })
  return { ok: true, requestId, turnId }
}

const pendingRow = (ctx, id) => { const v = ctx.store.db.prepare('SELECT * FROM pending_ai_request WHERE id=?').get(String(id || '')); if (!v) failControl('privacy_pending_not_found', 404); return v }
const isCurrent = row => row.policy_version === 'public-review-v1'
const decodePending = async (ctx, v) => { try { return JSON.parse((await ctx.cipher.decrypt(Buffer.from(v.prompt_cipher, 'base64'), 'pending-ai:' + v.id)).toString('utf8')) } catch (f) { failControl(safeFailure(f), 503) } }
export const pendingDto = (ctx, v) => ({ id: v.id, scope: v.scope, sessionId: v.session_id, modelId: v.model_id, revision: v.revision, createdAt: v.created_at, updatedAt: v.updated_at, legacy: !isCurrent(v), migratedFrom: v.migration_source_id || null, migratedTo: ctx.store.db.prepare('SELECT id FROM pending_ai_request WHERE migration_source_id=?').get(v.id)?.id || null, deliveryAvailable: false, requiresCurrentReview: true })
async function savePayload(ctx, value, payload, kind) {
  const enc = (await ctx.cipher.encrypt(Buffer.from(JSON.stringify(payload)), 'pending-ai:' + value.id)).toString('base64')
  runTx(ctx.store.db, () => {
    if (!ctx.store.db.prepare('UPDATE pending_ai_request SET prompt_cipher=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').run(enc, Date.now(), value.id, value.revision).changes) failControl('privacy_pending_revision_conflict', 409)
    ctx.audit(kind, value.id, { attachmentCount: payload.attachments.length })
  })
  return pendingDto(ctx, pendingRow(ctx, value.id))
}
const authorizePending = async (ctx, payload, request) => { if (payload.caseId && (await ctx.readCase(payload.caseId, request)).case?.id !== payload.caseId) failControl('privacy_context_case_not_found', 404) }
async function fetchReviewStatus(ctx, documentId, request) {
  try { return await ctx.invokePrivacy('document-status', { documentId }, request) }
  catch (f) { if (f.code !== 'privacy_document_not_found') throw f; return { status: 'interrupted', deliveryAvailable: false, restartReviewRequired: true } }
}
async function cancelReviewDoc(ctx, documentId, request) {
  try { await ctx.invokePrivacy('document-cancel', { documentId }, request) }
  catch (f) { if (f.code !== 'privacy_document_not_found') throw f }
}

async function outboundCollect(ctx, value, payload, request) {
  const blocked = [], confirmedCopies = [], titles = []; let derivedText = null
  const promptKey = 'pending:' + value.id, promptTitle = cleanOutboundTitle(value.scope === 'document' ? '待发原格式材料' : '待发文字材料')
  if (!payload.review?.documentId) blocked.push({ sourceId: promptKey, role: 'prompt', reason: 'privacy_review_required' })
  else {
    let review
    try { review = await ctx.invokePrivacy('document-collect', { documentId: payload.review.documentId }, request) }
    catch (f) { review = null; blocked.push({ sourceId: promptKey, role: 'prompt', reason: safeFailure(f) }) }
    if (review) {
      if (review.status === 'done' && review.deliveryAvailable === true && typeof review.downloadUrl === 'string' && review.downloadUrl) {
        if (typeof review.sanitizedText === 'string' && review.sanitizedText) {
          derivedText = review.sanitizedText
          confirmedCopies.push({ sourceId: promptKey, role: 'prompt', artifactId: String(payload.review.documentId), documentId: String(payload.review.documentId), sourceRevision: String(payload.review.documentId), downloadUrl: review.downloadUrl, title: promptTitle })
          titles.push({ sourceId: promptKey, title: promptTitle })
        } else blocked.push({ sourceId: promptKey, role: 'prompt', reason: 'privacy_derived_text_unavailable' })
      } else blocked.push({ sourceId: promptKey, role: 'prompt', reason: review.reason || review.error || (review.status === 'done' ? 'privacy_delivery_unavailable' : 'privacy_review_' + String(review.status || 'required')) })
    }
  }
  for (const att of payload.attachments ?? []) {
    let item
    try { item = await ctx.sources.collect({ id: att.sourceId }, request) }
    catch (f) { blocked.push({ sourceId: att.sourceId, role: 'attachment', reason: safeFailure(f) }); continue }
    const del = item.delivery ?? {}, src = item.source ?? {}, title = cleanOutboundTitle(src.displayName || att.sourceId)
    if (del.reason === 'source_revision_changed' || del.status === 'stale_source' || Boolean(att.lineage && src.lineage && JSON.stringify(att.lineage) !== JSON.stringify(src.lineage))) { blocked.push({ sourceId: att.sourceId, role: 'attachment', reason: 'source_revision_changed' }); continue }
    if (del.status === 'done' && del.deliveryAvailable === true && typeof del.downloadUrl === 'string' && del.downloadUrl) {
      const documentId = String(del.documentId || src.reviewRef || src.id), sourceRevision = src.lineage?.docRevision ?? src.sha256 ?? src.id
      confirmedCopies.push({ sourceId: att.sourceId, role: 'attachment', artifactId: documentId, documentId, sourceRevision, downloadUrl: del.downloadUrl, title })
      titles.push({ sourceId: att.sourceId, title })
    } else blocked.push({ sourceId: att.sourceId, role: 'attachment', reason: del.reason || (del.status === 'done' ? 'privacy_delivery_unavailable' : 'privacy_review_' + String(del.status || 'required')) })
  }
  return { ready: blocked.length === 0 && confirmedCopies.length > 0 && typeof derivedText === 'string' && derivedText.length > 0, confirmedCopies, derivedText, titles, blocked }
}

export async function collectOutboundOp(ctx, input, request) {
  const value = pendingRow(ctx, input?.pendingId ?? input?.id), payload = await decodePending(ctx, value)
  if (!isCurrent(value)) failControl('privacy_legacy_pending_requires_current_review', 409)
  const packet = await outboundCollect(ctx, value, payload, request), issuedAt = new Date().toISOString()
  const prior = payload.outbound && typeof payload.outbound === 'object' ? payload.outbound : {}
  const requestId = typeof prior.requestId === 'string' && !prior.cancelledAt ? prior.requestId : 'outbound_' + randomUUID().replaceAll('-', '')
  const mappingRef = typeof prior.mappingRef === 'string' && prior.mappingRef ? prior.mappingRef : 'mapping_' + randomUUID().replaceAll('-', '')
  const targets = packet.confirmedCopies.map(copySummary); let row = value
  if (prior.requestId !== requestId || prior.mappingRef !== mappingRef || JSON.stringify(prior.copies) !== JSON.stringify(targets) || prior.ready !== packet.ready) {
    payload.outbound = { requestId, mappingRef, issuedAt, requestedAt: typeof prior.requestedAt === 'string' ? prior.requestedAt : issuedAt, copies: targets, ready: packet.ready }
    row = await savePayload(ctx, value, payload, 'privacy.pending.outbound.collect')
  }
  return { pendingId: value.id, pendingRevision: row.revision, requestId, mappingRef, ready: packet.ready, confirmedCopies: packet.confirmedCopies, derivedText: packet.derivedText, titles: packet.titles, blocked: packet.blocked, automaticCloudSend: false, requiresHumanConfirmation: true }
}

export async function confirmOutboundOp(ctx, input, request) {
  if (input?.confirm !== true && input?.confirmed !== true) failControl('privacy_outbound_confirmation_required', 409)
  const value = pendingRow(ctx, input?.pendingId ?? input?.id), payload = await decodePending(ctx, value)
  if (!isCurrent(value)) failControl('privacy_legacy_pending_requires_current_review', 409)
  if (!payload.outbound?.requestId) failControl('privacy_outbound_collect_required', 409)
  if (input?.requestId !== undefined && input.requestId !== payload.outbound.requestId) failControl('privacy_outbound_receipt_stale', 409)
  const packet = await outboundCollect(ctx, value, payload, request); assertPacketReady(packet)
  const issuedAt = new Date().toISOString(), copies = packet.confirmedCopies.map(copySummary)
  const receipt = { requestId: payload.outbound.requestId, mappingRef: payload.outbound.mappingRef, issuedAt, pendingId: value.id, copies }
  payload.outboundConfirmed = { ...receipt }; payload.outbound = { ...payload.outbound, copies, ready: true, issuedAt }
  const saved = await savePayload(ctx, value, payload, 'privacy.pending.outbound.confirm'), stored = { ...receipt, pendingRevision: saved.revision, cancelledAt: null }
  ctx.outboundReceipts.set(receipt.requestId, { pendingId: value.id, issuedAt, cancelledAt: null, receipt: stored })
  let rulesRevision = null; try { const rev = (await ctx.rules.list()).revision; rulesRevision = Number.isSafeInteger(rev) ? rev : null } catch { rulesRevision = null }
  modelTurnAudit(ctx, { requestId: receipt.requestId, turnId: null, scenario: 'reviewed_delivery', rulesRevision, sourceRevision: String(value.revision), result: 'prepared', engineReport: { documentIds: copies.map(c => c.documentId) }, detail: 'outbound receipt issued; nothing sent yet' })
  return { pending: saved, outboundReceipt: stored, ready: true, automaticCloudSend: false, requiresHumanConfirmation: true }
}

export async function cancelOutboundOp(ctx, input) {
  const requestId = typeof input === 'string' ? input : input?.requestId
  if (typeof requestId !== 'string' || !requestId) failControl('privacy_outbound_request_invalid')
  const entry = ctx.outboundReceipts.get(requestId); let pendingId = entry?.pendingId
  if (!pendingId) {
    for (const c of ctx.store.db.prepare('SELECT * FROM pending_ai_request ORDER BY updated_at DESC LIMIT 200').all()) {
      let p; try { p = await decodePending(ctx, c) } catch { continue }
      if (p.outboundConfirmed?.requestId === requestId || p.outbound?.requestId === requestId) { pendingId = c.id; break }
    }
  }
  if (!pendingId) failControl('privacy_outbound_receipt_invalid', 404)
  const value = pendingRow(ctx, pendingId), payload = await decodePending(ctx, value), cancelledAt = new Date().toISOString()
  if (payload.outbound?.requestId === requestId || payload.outboundConfirmed?.requestId === requestId) {
    if (payload.outbound?.requestId === requestId) payload.outbound = { ...payload.outbound, cancelledAt }
    if (payload.outboundConfirmed?.requestId === requestId) payload.outboundConfirmed = { ...payload.outboundConfirmed, cancelledAt }
    await savePayload(ctx, value, payload, 'privacy.pending.outbound.cancel')
  }
  ctx.outboundReceipts.set(requestId, { ...(entry || { pendingId, issuedAt: payload.outboundConfirmed?.issuedAt || null, receipt: payload.outboundConfirmed || null }), pendingId, cancelledAt })
  return { cancelled: true, requestId, cancelledAt, copiesPreserved: true, automaticCloudSend: false }
}

export async function verifyOutboundOp(ctx, input, request) {
  const value = pendingRow(ctx, input?.pendingId ?? input?.id), payload = await decodePending(ctx, value)
  if (!isCurrent(value)) failControl('privacy_legacy_pending_requires_current_review', 409)
  const requestId = input?.requestId ?? input?.receipt?.requestId, receipt = payload.outboundConfirmed
  if (!receipt || typeof requestId !== 'string' || receipt.requestId !== requestId) failControl('privacy_outbound_confirmation_required', 409)
  if (receipt.cancelledAt || ctx.outboundReceipts.get(requestId)?.cancelledAt) failControl('privacy_outbound_receipt_cancelled', 409)
  const packet = await outboundCollect(ctx, value, payload, request); assertPacketReady(packet)
  const fresh = new Map(packet.confirmedCopies.map(i => [i.sourceId + '|' + i.role, i]))
  for (const copy of receipt.copies || []) {
    const now = fresh.get(copy.sourceId + '|' + (copy.role || 'attachment'))
    if (!now || String(now.artifactId) !== String(copy.artifactId) || JSON.stringify(now.sourceRevision) !== JSON.stringify(copy.sourceRevision)) {
      const f = new PrivacyRulesError('privacy_outbound_receipt_stale', 409); f.blocked = [{ sourceId: copy.sourceId, role: copy.role || 'attachment', reason: 'source_revision_changed' }]; throw f
    }
  }
  return { ok: true, receipt, packet, pendingId: value.id, requestId }
}

export async function sendStrictOp(ctx, input, request) {
  if (input.global === true) failControl('privacy_global_reviewer_unavailable', 409)
  const entry = ctx.prepared.get(input.ticket)
  if (!entry || entry.expires < Date.now() || input.confirm !== true || entry.id !== input.id || entry.model !== input.model) failControl('privacy_preview_required', 409)
  ctx.prepared.delete(input.ticket)
  const signal = AbortSignal.any([ctx.shutdown.signal, request.signal, AbortSignal.timeout(60000)]); signal.throwIfAborted()
  const latest = pendingRow(ctx, entry.id), payload = await decodePending(ctx, latest); await authorizePending(ctx, payload, request)
  if ((await privacyRequestOwner(request)('/v1/juscite.airplane.gate/state')).enabled !== false) failControl('privacy_outbound_disabled', 403)
  if (!isCurrent(latest) || latest.revision !== entry.revision || payload.review?.documentId !== entry.documentId) failControl('privacy_pending_revision_conflict', 409)
  const signed = await ctx.privacyService.signedText(entry.documentId, request); signal.throwIfAborted()
  if (entry.expires < Date.now() || pendingRow(ctx, entry.id).revision !== entry.revision || signed !== entry.signed) failControl('privacy_pending_revision_conflict', 409)
  const result = await ctx.modelText.complete({ messages: [{ role: 'user', content: entry.texts.join('\n') }], model: entry.model, timeoutMs: 60000, signal }); signal.throwIfAborted()
  return { text: String(result.text).replace(/\[姓名-\d+\]/g, tag => entry.aliases[tag] || tag), model: entry.model, review: 'signed-text-only' }
}

export async function preflightOp(ctx, input, request) {
  if (input.global === true) failControl('privacy_global_reviewer_unavailable', 409)
  if (input.texts !== undefined) return { ...sanitizeTexts(input.texts), ready: false, review: 'unreviewed', automaticCloudSend: false }
  if (input.strict === true) {
    const value = pendingRow(ctx, input.pendingId), payload = await decodePending(ctx, value)
    if (!isCurrent(value) || input.expectedRevision !== value.revision || !payload.review?.documentId || payload.attachments.length || typeof input.model !== 'string' || !input.model.trim() || input.model.length > 160) failControl('privacy_signed_text_only', 409)
    await authorizePending(ctx, payload, request)
    const documentId = payload.review.documentId, signed = await ctx.privacyService.signedText(documentId, request)
    const { texts, aliases } = sanitizeTexts(signed.split('\n')), ticket = randomUUID()
    for (const [id, p] of ctx.prepared) if (p.expires < Date.now() || p.id === value.id) ctx.prepared.delete(id)
    if (ctx.prepared.size >= 20) failControl('privacy_preview_limit', 429)
    ctx.prepared.set(ticket, { id: value.id, expires: Date.now() + 300000, revision: value.revision, model: input.model, documentId, signed, texts, aliases })
    return { ticket, texts, aliases, ready: true, automaticCloudSend: false, review: 'signed-text-only' }
  }
  const attachments = input.pendingId ? (await decodePending(ctx, pendingRow(ctx, input.pendingId))).attachments : parseIds(input.sourceIds || []).map(sourceId => ({ sourceId })), items = []
  for (const { sourceId, lineage } of attachments) {
    let item; try { item = await ctx.sources.collect({ id: sourceId }, request) } catch (f) { if (f.code !== 'source_revision_changed') throw f; item = { ...ctx.sources.item(sourceId), delivery: { reason: f.code } } }
    if (item.delivery.reason === 'source_revision_changed' || (lineage && JSON.stringify(lineage) !== JSON.stringify(item.source.lineage))) item.delivery = { ...item.delivery, status: 'stale_source', deliveryAvailable: false, reason: 'source_revision_changed' }
    items.push(item)
  }
  return { ready: items.length > 0 && items.every(i => i.delivery.status === 'done' && i.delivery.deliveryAvailable === true), items, manualReviewRequired: true, automaticCloudSend: false }
}

export async function savePendingOp(ctx, input) {
  let prompt = input.prompt, legacySource
  if (input.legacyId) {
    if (input.confirmMigration !== true || !Array.isArray(input.sourceIds)) failControl('privacy_pending_migration_confirmation_required')
    const prior = ctx.store.db.prepare('SELECT * FROM pending_ai_request WHERE migration_source_id=?').get(String(input.legacyId)); if (prior) return { pending: pendingDto(ctx, prior), created: false }
    legacySource = pendingRow(ctx, input.legacyId); if (isCurrent(legacySource)) failControl('privacy_pending_migration_source_invalid')
    const legacy = await decodePending(ctx, legacySource); if (!Array.isArray(legacy.attachments)) failControl('privacy_cipher_invalid', 409)
    if (legacy.attachments.length && input.confirmAttachmentReplacement !== true) failControl('privacy_pending_attachment_reselection_required')
    prompt = legacy.prompt
  }
  if (typeof prompt !== 'string' || !prompt.length || prompt.length > PRIVACY_PENDING_PROMPT_MAX) failControl('privacy_pending_prompt_invalid')
  if (!['chat', 'document'].includes(input.scope)) failControl('privacy_pending_scope_invalid')
  if ((input.ruleContextId !== undefined && input.ruleContextId !== null && typeof input.ruleContextId !== 'string') || (input.caseId !== undefined && input.caseId !== null && typeof input.caseId !== 'string')) failControl('privacy_context_invalid')
  const attachments = parseIds(input.sourceIds || []), sourceRows = attachments.map(id => ctx.sources.item(id).source)
  const caseIds = [...new Set(sourceRows.map(r => r.caseId).filter(Boolean))], caseId = input.caseId || (caseIds.length === 1 ? caseIds[0] : null)
  if (caseId && sourceRows.some(r => r.caseId && r.caseId !== caseId)) failControl('privacy_pending_case_mismatch', 403)
  const outboundConfirmed = input.outboundConfirmed === undefined ? undefined : input.outboundConfirmed
  if (outboundConfirmed !== undefined && (outboundConfirmed === null || typeof outboundConfirmed !== 'object' || Array.isArray(outboundConfirmed))) failControl('privacy_outbound_receipt_invalid')
  const payload = { prompt, attachments: sourceRows.map(s => ({ sourceId: s.id, ...(s.lineage ? { lineage: s.lineage } : {}) })), caseId, ruleContextId: input.ruleContextId || null, review: null, ...(outboundConfirmed !== undefined ? { outboundConfirmed } : {}) }
  if (input.id) {
    const value = pendingRow(ctx, input.id); if (!isCurrent(value)) failControl('privacy_legacy_pending_readonly', 409)
    if (input.expectedRevision !== value.revision) failControl('privacy_pending_revision_conflict', 409)
    if (ctx.pendingReview.has(value.id) || (await decodePending(ctx, value)).review) failControl('privacy_pending_review_locked', 409)
    return { pending: await savePayload(ctx, value, payload, 'privacy.pending.update') }
  }
  const id = 'pending_' + randomUUID(), promptCipher = (await ctx.cipher.encrypt(Buffer.from(JSON.stringify(payload)), 'pending-ai:' + id)).toString('base64'), now = Date.now()
  try { runTx(ctx.store.db, () => { ctx.store.db.prepare('INSERT INTO pending_ai_request(id,scope,session_id,model_id,prompt_cipher,selections_json,policy_version,created_at,updated_at,migration_source_id)VALUES(?,?,?,?,?,?,?,?,?,?)').run(id, input.scope, typeof input.sessionId === 'string' ? input.sessionId : null, typeof input.modelId === 'string' ? input.modelId : null, promptCipher, JSON.stringify(attachments), 'public-review-v1', now, now, legacySource?.id || null); ctx.audit(legacySource ? 'privacy.pending.migrate' : 'privacy.pending.save', id, { attachmentCount: attachments.length, ...(legacySource ? { legacyId: legacySource.id } : {}) }) }) }
  catch (f) { if (legacySource) { const prior = ctx.store.db.prepare('SELECT * FROM pending_ai_request WHERE migration_source_id=?').get(legacySource.id); if (prior) return { pending: pendingDto(ctx, prior), created: false } } throw f }
  return { pending: pendingDto(ctx, pendingRow(ctx, id)), created: true }
}

export async function reviewPendingOp(ctx, input, request) {
  if (ctx.pendingReview.has(input.id)) return ctx.pendingReview.get(input.id)
  const operation = (async () => {
    const value = pendingRow(ctx, input.id), payload = await decodePending(ctx, value)
    if (!isCurrent(value)) {
      const prior = ctx.legacyReviews.get(value.id)
      if (prior) {
        const review = await fetchReviewStatus(ctx, prior.documentId, request)
        if (!input.restart) return { pending: pendingDto(ctx, value), review, requiresAttachmentReview: prior.requiresAttachmentReview }
        if (['preparing', 'review_required'].includes(review.status)) failControl('privacy_review_cancel_required', 409)
      }
      const receipt = await ctx.vault.startLegacyPendingReview(input.id, async old => ({ requiresAttachmentReview: old.attachments.length > 0, ...await ctx.invokePrivacy('review-submit', { fileName: 'pending.txt', contentBase64: Buffer.from(old.text).toString('base64') }, request, { rulesSnapshot: await ctx.scopes.snapshot(null, {}, request) }) }))
      ctx.legacyReviews.set(value.id, { documentId: receipt.documentId, requiresAttachmentReview: receipt.requiresAttachmentReview })
      return { pending: pendingDto(ctx, value), review: receipt, requiresAttachmentReview: receipt.requiresAttachmentReview }
    }
    if (input.ruleContextId !== undefined && input.ruleContextId !== payload.ruleContextId) failControl('privacy_pending_context_locked', 409)
    if (payload.review) {
      const review = await fetchReviewStatus(ctx, payload.review.documentId, request)
      if (!input.restart) return { pending: pendingDto(ctx, value), review }
      if (['preparing', 'review_required', 'reviewing'].includes(review.status)) failControl('privacy_review_cancel_required', 409)
    }
    const rulesSnapshot = await ctx.scopes.snapshot(null, { ruleContextId: payload.ruleContextId, caseId: payload.caseId }, request)
    const review = await ctx.invokePrivacy('review-submit', { fileName: 'pending.txt', contentBase64: Buffer.from(payload.prompt).toString('base64') }, request, { rulesSnapshot })
    if (!review.documentId) failControl('privacy_review_contract_invalid', 503)
    payload.review = { documentId: review.documentId }; await savePayload(ctx, value, payload, 'privacy.pending.review')
    return { pending: pendingDto(ctx, pendingRow(ctx, value.id)), review }
  })()
  ctx.pendingReview.set(input.id, operation)
  try { return await operation } finally { ctx.pendingReview.delete(input.id) }
}

export async function resumePendingOp(ctx, input, request) {
  const value = pendingRow(ctx, input.id); if (!isCurrent(value)) failControl('privacy_legacy_pending_requires_current_review', 409)
  const payload = await decodePending(ctx, value); if (!payload.review?.documentId) failControl('privacy_review_required', 409)
  const review = await ctx.invokePrivacy('document-collect', { documentId: payload.review.documentId }, request)
  if (review.status !== 'done' || !review.deliveryAvailable || !review.downloadUrl) return { pending: pendingDto(ctx, value), review, ready: false }
  const checked = payload.attachments.length ? await preflightOp(ctx, { pendingId: value.id }, request) : { ready: true, items: [] }
  const attachments = checked.items.map(({ source, delivery }) => ({ sourceId: source.id, delivery }))
  if (!checked.ready || attachments.some(({ delivery }) => !delivery.downloadUrl)) return { pending: pendingDto(ctx, value), review, attachments, ready: false, requiresAttachmentReview: true }
  ctx.audit('privacy.pending.local-delivery', value.id, { attachmentCount: attachments.length, result: 'prepared' })
  return { pending: pendingDto(ctx, value), review, attachments, ready: true, automaticCloudSend: false }
}

export async function deletePendingOp(ctx, input, request) {
  const value = pendingRow(ctx, input.id)
  if (isCurrent(value)) {
    if (input.expectedRevision !== value.revision) failControl('privacy_pending_revision_conflict', 409)
    const payload = await decodePending(ctx, value)
    if (payload.review?.documentId) await cancelReviewDoc(ctx, payload.review.documentId, request)
  } else if (ctx.legacyReviews.has(value.id)) {
    await cancelReviewDoc(ctx, ctx.legacyReviews.get(value.id).documentId, request); ctx.legacyReviews.delete(value.id)
  }
  if (ctx.pendingReview.has(input.id)) failControl('privacy_pending_review_busy', 409)
  ctx.store.deletePending(value.id); ctx.audit('privacy.pending.delete', value.id)
  return { deleted: true }
}
