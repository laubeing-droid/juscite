import { randomUUID } from 'node:crypto'
import { nowIso, readJson, parseJsonObject, parseJsonArray } from '../shared/utils.js'
import { mapWithConcurrency, buildOwnerSummary, exportBatchFailureCsv, buildNotificationDraft, MAX_BATCH_CONCURRENCY } from '../upstream/esign-prep/batch-signing.js'
import { sigError, queryParam, makeErrorWrap } from './common.js'
import { ensureApiCreateSchema, registerApiFolder, createDocumentFromAppApi } from './api-create.js'
import { mountSigningTemplateRoutes } from './templates.js'

const EMAIL_SIMPLE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function ensureBatchAndReminderSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sign_batches (
      batch_id TEXT PRIMARY KEY, template_id TEXT NOT NULL DEFAULT '', source_revision INTEGER NOT NULL DEFAULT 1,
      owner_id TEXT NOT NULL DEFAULT 'local', owner_email TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'completed',
      total INTEGER NOT NULL DEFAULT 0, created_count INTEGER NOT NULL DEFAULT 0, failed_count INTEGER NOT NULL DEFAULT 0,
      cancelled_count INTEGER NOT NULL DEFAULT 0, unknown_count INTEGER NOT NULL DEFAULT 0,
      summary_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sign_batch_rows (
      batch_id TEXT NOT NULL, row_id TEXT NOT NULL, row_index INTEGER NOT NULL,
      recipient_email TEXT NOT NULL DEFAULT '', recipient_name TEXT NOT NULL DEFAULT '',
      doc_title TEXT NOT NULL DEFAULT '', variables_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'created', request_id TEXT NOT NULL DEFAULT '',
      message_id TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL,
      PRIMARY KEY (batch_id, row_id)
    );
    CREATE TABLE IF NOT EXISTS sign_reminder_configs (
      request_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, interval_days INTEGER NOT NULL DEFAULT 1,
      max_reminders INTEGER NOT NULL DEFAULT 15, next_remind_at TEXT NOT NULL DEFAULT '', sent_count INTEGER NOT NULL DEFAULT 0,
      last_result TEXT NOT NULL DEFAULT '', last_error TEXT NOT NULL DEFAULT '', sender_configured INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'in_progress', history_json TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sign_reminder_log (
      id TEXT PRIMARY KEY, request_id TEXT NOT NULL, tick_key TEXT NOT NULL, result TEXT NOT NULL,
      message_id TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, UNIQUE (request_id, tick_key)
    );
    CREATE TABLE IF NOT EXISTS sign_notification_log (
      id TEXT PRIMARY KEY, request_id TEXT NOT NULL, event_type TEXT NOT NULL, event_id TEXT NOT NULL,
      recipient_to TEXT NOT NULL DEFAULT '[]', cc_json TEXT NOT NULL DEFAULT '[]', bcc_json TEXT NOT NULL DEFAULT '[]',
      reply_to TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '', body_text TEXT NOT NULL DEFAULT '',
      attachment_refs_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft',
      message_id TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
      UNIQUE (request_id, event_type, event_id)
    );`)
}

function readBatchOp(db, batchId) {
  const batch = db.prepare('SELECT * FROM sign_batches WHERE batch_id = ?').get(String(batchId || ''))
  if (!batch) throw sigError('batch_not_found', `批次不存在：${batchId}`, 404)
  const rows = db.prepare('SELECT * FROM sign_batch_rows WHERE batch_id = ? ORDER BY row_index ASC').all(batch.batch_id)
  return { ...batch, summary: parseJsonObject(batch.summary_json), rows: rows.map((r) => ({ ...r, variables: parseJsonObject(r.variables_json) })) }
}

function refreshBatchCounts(db, now, batchId) {
  const rows = db.prepare('SELECT * FROM sign_batch_rows WHERE batch_id = ? ORDER BY row_index ASC').all(batchId)
  const batch = db.prepare('SELECT * FROM sign_batches WHERE batch_id = ?').get(batchId)
  const created = rows.filter((r) => r.status === 'created' || r.status === 'accepted').length
  const failed = rows.filter((r) => r.status === 'failed').length
  const cancelled = rows.filter((r) => r.status === 'cancelled').length
  const unknown = rows.filter((r) => r.status === 'unknown').length
  const failedList = rows.filter((r) => r.status === 'failed').map((r) => ({ index: r.row_index, rowId: r.row_id, error: r.error }))
  const summary = buildOwnerSummary({ ownerEmail: batch?.owner_email || '', total: rows.length, created, failed, cancelled, unknown, failedList, sendSummary: false })
  const status = cancelled > 0 && failed === 0 && created === 0 ? 'cancelled' : (failed > 0 || unknown > 0 ? 'partial_failed' : 'completed')
  db.prepare('UPDATE sign_batches SET total=?, created_count=?, failed_count=?, cancelled_count=?, unknown_count=?, status=?, summary_json=?, updated_at=? WHERE batch_id=?')
    .run(rows.length, created, failed, cancelled, unknown, status, JSON.stringify(summary), nowIso(now()), batchId)
  return readBatchOp(db, batchId)
}

async function sendRowInvite(runSerialized, effMail, senderAccount, row, reqId) {
  const draft = buildNotificationDraft({ eventType: 'invite', requestTitle: row.doc_title, signerName: row.recipient_name, ownerEmail: row.recipient_email, variables: row.variables })
  const sent = await runSerialized(senderAccount, () => effMail({ draft, row, requestId: reqId }))
  if (sent?.status === 'accepted' || sent?.status === 'sent') return { status: 'accepted', msgId: String(sent.messageId || `msg_${randomUUID().slice(0, 10)}`), err: '' }
  if (sent?.status === 'unknown') return { status: 'unknown', msgId: '', err: String(sent.error || 'smtp_disconnected_after_data') }
  return { status: 'failed', msgId: '', err: String(sent?.error || 'mail_send_failed') }
}

async function processBatchRow(c, insRow, id, row, opts) {
  const { signal, effCreateRow, effMail, sendMail, senderAccount, templateId, sourceRevision, ownerId } = opts
  const save = (st, reqId = '', msgId = '', err = '') => insRow.run(id, row.row_id, row.row_index, row.recipient_email, row.recipient_name, row.doc_title, JSON.stringify(row.variables), st, reqId, msgId, err, nowIso(c.now()))
  if (signal?.aborted) return save('cancelled', '', '', 'batch_cancelled')
  if (!row.recipient_email || !EMAIL_SIMPLE_RE.test(row.recipient_email)) return save('failed', '', '', `invalid_recipient_email: ${row.recipient_email || 'empty'}`)
  if (row.missing_vars.length > 0) return save('failed', '', '', `missing_template_variables: ${row.missing_vars.join(',')}`)
  try {
    const reqId = String((await effCreateRow({ ...row, templateId, sourceRevision, ownerId }))?.requestId || '').trim()
    if (!reqId) throw sigError('sign_row_creator_unconfigured', '批量签署建单未返回有效 requestId', 502)
    if (sendMail === true && typeof effMail === 'function') {
      const m = await sendRowInvite(c.runSerialized, effMail, senderAccount, row, reqId)
      return save(m.status, reqId, m.msgId, m.err)
    }
    return save('created', reqId)
  } catch (err) { return save('failed', '', '', String(err?.message || err)) }
}

async function createBatchOp(c, opts = {}) {
  const { batchId = '', templateId = '', sourceRevision = 1, ownerId = 'local', ownerEmail = '', rows = [], previewOnly = false, sendMail = false, senderAccount = 'default', signal = null, createRowDoc = null, mailTransport = null } = opts
  if (!Array.isArray(rows) || rows.length === 0) throw sigError('batch_empty', '批量发起至少需要 1 行收件人', 400)
  const id = String(batchId || `batch_${randomUUID().slice(0, 12)}`)
  const mapped = rows.map((r, i) => ({
    row_id: String(r.rowId || r.row_id || `row_${i + 1}`), row_index: i,
    recipient_email: String(r.email || r.recipientEmail || '').trim(), recipient_name: String(r.name || r.recipientName || '').trim(),
    doc_title: String(r.title || r.docTitle || `批量文书_${i + 1}`).trim(),
    variables: r.variables && typeof r.variables === 'object' ? r.variables : {}, missing_vars: Array.isArray(r.missingVars) ? r.missingVars : [],
  }))
  if (previewOnly === true) return { ok: true, previewOnly: true, batchId: id, templateId, sourceRevision: Number(sourceRevision), total: mapped.length, rows: mapped, externalSent: 0, createdRequests: 0 }
  const effMail = typeof mailTransport === 'function' ? mailTransport : c.defaultMailTransport
  const effCreateRow = typeof createRowDoc === 'function' ? createRowDoc : c.defaultCreateRowDoc
  if (sendMail === true && typeof effMail !== 'function') throw sigError('smtp_not_configured', '批量签署邮件发送通道未配置', 503)
  if (typeof effCreateRow !== 'function') throw sigError('sign_row_creator_unconfigured', '批量签署建单通道未配置，禁止伪造 requestId', 503)
  const ts = nowIso(c.now())
  c.db.prepare(`INSERT INTO sign_batches (batch_id, template_id, source_revision, owner_id, owner_email, status, total, created_count, failed_count, cancelled_count, unknown_count, summary_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'running', ?, 0, 0, 0, 0, '{}', ?, ?)`)
    .run(id, String(templateId || ''), Number(sourceRevision || 1), String(ownerId || 'local'), String(ownerEmail || ''), mapped.length, ts, ts)
  const insRow = c.db.prepare(`INSERT OR REPLACE INTO sign_batch_rows (batch_id, row_id, row_index, recipient_email, recipient_name, doc_title, variables_json, status, request_id, message_id, error, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  await mapWithConcurrency(mapped, MAX_BATCH_CONCURRENCY, (row) => processBatchRow(c, insRow, id, row, { signal, effCreateRow, effMail, sendMail, senderAccount, templateId, sourceRevision, ownerId }))
  return { ok: true, batch: refreshBatchCounts(c.db, c.now, id) }
}

async function retryBatchOp(c, batchId, { createRowDoc = null, mailTransport = null, senderAccount = 'default' } = {}) {
  const batch = readBatchOp(c.db, batchId)
  const effMail = typeof mailTransport === 'function' ? mailTransport : c.defaultMailTransport
  const effCreateRow = typeof createRowDoc === 'function' ? createRowDoc : c.defaultCreateRowDoc
  if (typeof effMail !== 'function') throw sigError('smtp_not_configured', '批量签署邮件发送通道未配置', 503)
  const retried = []
  for (const row of batch.rows.filter((r) => r.status === 'failed')) {
    if (!row.recipient_email || !EMAIL_SIMPLE_RE.test(row.recipient_email)) { retried.push({ rowId: row.row_id, status: 'failed', error: 'invalid_recipient_email' }); continue }
    try {
      let reqId = row.request_id
      if (!reqId) {
        if (typeof effCreateRow !== 'function') throw sigError('sign_row_creator_unconfigured', '批量签署建单通道未配置，禁止伪造 requestId', 503)
        reqId = String((await effCreateRow({ ...row, templateId: batch.template_id, sourceRevision: batch.source_revision, ownerId: batch.owner_id }))?.requestId || '')
        if (!reqId) throw sigError('sign_row_creator_unconfigured', '批量签署建单未返回有效 requestId', 502)
      }
      const m = await sendRowInvite(c.runSerialized, effMail, senderAccount, row, reqId)
      c.db.prepare('UPDATE sign_batch_rows SET status=?, request_id=?, message_id=?, error=?, updated_at=? WHERE batch_id=? AND row_id=?').run(m.status, reqId, m.msgId, m.err, nowIso(c.now()), batch.batch_id, row.row_id)
      retried.push({ rowId: row.row_id, status: m.status, messageId: m.msgId, error: m.err })
    } catch (err) {
      c.db.prepare('UPDATE sign_batch_rows SET status=?, error=?, updated_at=? WHERE batch_id=? AND row_id=?').run('failed', String(err?.message || err), nowIso(c.now()), batch.batch_id, row.row_id)
      retried.push({ rowId: row.row_id, status: 'failed', error: String(err?.message || err) })
    }
  }
  return { ok: true, retriedCount: retried.length, retried, batch: refreshBatchCounts(c.db, c.now, batch.batch_id) }
}

async function notifySignEventOp(c, { requestId, eventType = 'signed', eventId = '', requestTitle = '签署文件', signerName = '', ownerEmail = '', notifyOnSignatures = true, cc = [], bcc = [], replyTo = '', attachmentRefs = [], mailTransport = null } = {}) {
  if (eventType === 'signed' && !notifyOnSignatures) return { ok: true, skipped: true, reason: 'notify_disabled' }
  const eid = eventType === 'completed' ? 'final' : String(eventId || `ev_${randomUUID().slice(0, 10)}`)
  const existing = c.db.prepare('SELECT * FROM sign_notification_log WHERE request_id=? AND event_type=? AND event_id=?').get(String(requestId), String(eventType), eid)
  if (existing) return { ok: true, duplicateSkipped: true, record: existing }
  const draft = buildNotificationDraft({ eventType, requestTitle, signerName, ownerEmail, cc, bcc, replyTo, attachmentRefs })
  let status = 'draft', messageId = '', error = ''
  if (typeof mailTransport === 'function') {
    const sent = await mailTransport({ draft, requestId, eventType, eventId: eid })
    if (sent?.status === 'sent' || sent?.status === 'accepted') { status = 'accepted'; messageId = String(sent.messageId || `msg_${randomUUID().slice(0, 10)}`) }
    else if (sent?.status === 'unknown') { status = 'unknown'; error = String(sent.error || 'smtp_disconnected_after_data') }
    else { status = 'failed'; error = String(sent?.error || 'mail_send_failed') }
  }
  const nid = `ntf_${randomUUID().slice(0, 12)}`
  c.db.prepare(`INSERT INTO sign_notification_log (id, request_id, event_type, event_id, recipient_to, cc_json, bcc_json, reply_to, subject, body_text, attachment_refs_json, status, message_id, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(nid, String(requestId), String(eventType), eid, JSON.stringify(draft.to), JSON.stringify(draft.cc), JSON.stringify(draft.bcc), draft.replyTo, draft.subject, draft.text, JSON.stringify(draft.attachmentRefs), status, messageId, error, nowIso(c.now()))
  return { ok: true, duplicateSkipped: false, draft, status, messageId, error, id: nid }
}

function configureReminderOp(c, { requestId, enabled = true, intervalDays = 1, maxReminders = 15, senderConfigured = false, status = 'in_progress', baseIso = '' } = {}) {
  const iv = Number(intervalDays), mr = Number(maxReminders)
  if (!Number.isInteger(iv) || iv <= 0) throw sigError('invalid_reminder_interval', '催签间隔天数必须为正整数', 400)
  if (!Number.isInteger(mr) || mr < 1 || mr > 15) throw sigError('invalid_reminder_cap', '催签上限必须为 1–15 次', 400)
  const prev = c.db.prepare('SELECT * FROM sign_reminder_configs WHERE request_id = ?').get(String(requestId))
  const history = prev ? parseJsonArray(prev.history_json) : []
  if (prev) history.push({ at: nowIso(c.now()), prevIntervalDays: prev.interval_days, prevMaxReminders: prev.max_reminders, prevNext: prev.next_remind_at })
  const nextIso = nowIso((baseIso ? Date.parse(baseIso) : c.now()) + iv * 86400000)
  c.db.prepare(`INSERT INTO sign_reminder_configs (request_id, enabled, interval_days, max_reminders, next_remind_at, sent_count, last_result, last_error, sender_configured, status, history_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, '', '', ?, ?, ?, ?)
    ON CONFLICT(request_id) DO UPDATE SET enabled=excluded.enabled, interval_days=excluded.interval_days, max_reminders=excluded.max_reminders, next_remind_at=excluded.next_remind_at, sender_configured=excluded.sender_configured, status=excluded.status, history_json=excluded.history_json, updated_at=excluded.updated_at`)
    .run(String(requestId), enabled ? 1 : 0, iv, mr, nextIso, prev ? prev.sent_count : 0, senderConfigured ? 1 : 0, String(status || 'in_progress'), JSON.stringify(history), nowIso(c.now()))
  const row = c.db.prepare('SELECT * FROM sign_reminder_configs WHERE request_id = ?').get(String(requestId))
  return { ...row, enabled: Boolean(row.enabled), senderConfigured: Boolean(row.sender_configured), runningState: row.enabled && row.sender_configured ? 'active' : (!row.sender_configured ? 'unconfigured_no_sender' : 'disabled'), history: parseJsonArray(row.history_json) }
}

async function remindDueOp(c, { nowIso: nowStr = '', mailTransport = null } = {}) {
  const curMs = nowStr ? Date.parse(nowStr) : c.now(), tickKey = nowIso(curMs).slice(0, 16), results = []
  for (const r of c.db.prepare('SELECT * FROM sign_reminder_configs WHERE enabled = 1').all()) {
    if (['completed', 'declined', 'revoked', 'expired'].includes(r.status)) { results.push({ requestId: r.request_id, skipped: true, reason: `status_${r.status}` }); continue }
    if (!r.sender_configured) { results.push({ requestId: r.request_id, skipped: true, reason: 'unconfigured_no_sender' }); continue }
    if (r.sent_count >= r.max_reminders) { results.push({ requestId: r.request_id, skipped: true, reason: 'reminder_cap_reached' }); continue }
    if (r.next_remind_at && Date.parse(r.next_remind_at) > curMs) { results.push({ requestId: r.request_id, skipped: true, reason: 'not_due' }); continue }
    if (c.db.prepare('SELECT id FROM sign_reminder_log WHERE request_id = ? AND tick_key = ?').get(r.request_id, tickKey)) { results.push({ requestId: r.request_id, skipped: true, reason: 'duplicate_tick' }); continue }
    const outcome = typeof mailTransport === 'function' ? await mailTransport({ requestId: r.request_id, attempt: r.sent_count + 1 }) : { status: 'failed', error: 'mail_transport_unconfigured' }
    const st = outcome?.status || 'failed', errTxt = String(outcome?.error || ''), ts = nowIso(curMs)
    c.db.prepare('INSERT INTO sign_reminder_log (id, request_id, tick_key, result, message_id, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(`rml_${randomUUID().slice(0, 12)}`, r.request_id, tickKey, st, String(outcome?.messageId || ''), errTxt, ts)
    if (st === 'sent' || st === 'accepted') {
      const nextIso = nowIso(curMs + r.interval_days * 86400000)
      c.db.prepare('UPDATE sign_reminder_configs SET sent_count = sent_count + 1, next_remind_at = ?, last_result = ?, last_error = ?, updated_at = ? WHERE request_id = ?').run(nextIso, 'sent', '', ts, r.request_id)
      results.push({ requestId: r.request_id, sent: true, status: 'sent', sentCount: r.sent_count + 1, nextRemindAt: nextIso })
    } else {
      c.db.prepare('UPDATE sign_reminder_configs SET last_result = ?, last_error = ?, updated_at = ? WHERE request_id = ?').run(st, errTxt, ts, r.request_id)
      results.push({ requestId: r.request_id, sent: false, status: st, sentCount: r.sent_count, nextRemindAt: r.next_remind_at, error: errTxt })
    }
  }
  return { ok: true, tickKey, results }
}

export function createBatchAndReminderService({ db, now = () => Date.now(), createRowDoc: defaultCreateRowDoc = null, mailTransport: defaultMailTransport = null } = {}) {
  ensureBatchAndReminderSchema(db)
  const accountQueues = new Map()
  const runSerialized = (key, fn) => {
    const k = String(key || 'default'), next = (accountQueues.get(k) || Promise.resolve()).catch(() => {}).then(fn)
    accountQueues.set(k, next); return next
  }
  const c = { db, now, defaultCreateRowDoc, defaultMailTransport, runSerialized }
  return {
    createBatch: (o) => createBatchOp(c, o), readBatch: (id) => readBatchOp(db, id),
    retryBatch: (id, o) => retryBatchOp(c, id, o), exportBatchCsv: (id) => exportBatchFailureCsv(readBatchOp(db, id).rows),
    notifySignEvent: (o) => notifySignEventOp(c, o), configureReminder: (o) => configureReminderOp(c, o),
    remindDue: (o) => remindDueOp(c, o),
    getRemindersSummary: () => {
      const configs = db.prepare('SELECT * FROM sign_reminder_configs ORDER BY updated_at DESC').all()
      const overdue = configs.filter((r) => r.enabled && !['completed', 'declined', 'revoked', 'expired'].includes(r.status) && r.next_remind_at && Date.parse(r.next_remind_at) <= now())
      return { ok: true, overdueCount: overdue.length, items: configs.map((r) => ({ requestId: r.request_id, enabled: Boolean(r.enabled), intervalDays: r.interval_days, maxReminders: r.max_reminders, nextRemindAt: r.next_remind_at, sentCount: r.sent_count, lastResult: r.last_result, lastError: r.last_error, senderConfigured: Boolean(r.sender_configured), runningState: r.enabled && r.sender_configured ? 'active' : (!r.sender_configured ? 'unconfigured_no_sender' : 'disabled'), status: r.status })) }
    },
  }
}

export function mountBatchAndReminderRoutes(ctx, { db, apiRoute, json, mailTransport = null, createRowDoc = null } = {}) {
  const svc = createBatchAndReminderService({ db, mailTransport, createRowDoc })
  const wrap = makeErrorWrap(json, 'batch_reminder_error', { rethrowUnknown: false, includeReasonCode: true })
  apiRoute('/sign/batch/create', ['POST'], wrap(async (req) => json(await svc.createBatch(await readJson(req)))))
  apiRoute('/sign/batch/get', ['GET', 'HEAD'], wrap(async (req) => json({ ok: true, batch: svc.readBatch(queryParam(req, 'batchId')) })))
  apiRoute('/sign/batch/retry', ['POST'], wrap(async (req) => json(await svc.retryBatch((await readJson(req)).batchId))))
  apiRoute('/sign/batch/csv', ['GET', 'HEAD'], wrap(async (req) => new Response(svc.exportBatchCsv(queryParam(req, 'batchId')), { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8' } })))
  apiRoute('/sign/notify', ['POST'], wrap(async (req) => json(await svc.notifySignEvent(await readJson(req)))))
  apiRoute('/sign/reminders', ['GET', 'HEAD', 'POST'], wrap(async (req) => req.method === 'POST' ? json({ ok: true, reminder: svc.configureReminder(await readJson(req)) }) : json(svc.getRemindersSummary())))
  ensureApiCreateSchema(db)
  apiRoute('/sign/api/folders', ['POST'], wrap(async (req) => json(registerApiFolder(db, await readJson(req)))))
  apiRoute('/sign/api/create', ['POST'], wrap(async (req) => {
    const b = await readJson(req), res = createDocumentFromAppApi(db, { ...b, actorId: req.headers.get('x-juscite-actor') || b.ownerId || '' })
    return json(res, res.replayed ? 200 : 201)
  }))
  apiRoute('/sign/api/get', ['GET', 'HEAD'], wrap(async (req) => {
    const row = db.prepare('SELECT * FROM sign_api_documents WHERE document_id = ?').get(queryParam(req, 'documentId'))
    if (!row) return json({ ok: false, code: 'not_found', reason_code: 'not_found', error: '文档不存在' }, 404)
    return json({ ok: true, document: { ...row, docxBase64: row.docx_base64, senderDisplayName: row.sender_display_name } })
  }))
  mountSigningTemplateRoutes(ctx, { db, apiRoute, json, sendMail: mailTransport })
  return svc
}
