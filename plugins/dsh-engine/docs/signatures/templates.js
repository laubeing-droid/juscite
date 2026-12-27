import { createHash, randomInt, randomUUID } from 'node:crypto'
import { nowIso, parseJsonArray, escapeHtml } from '../shared/utils.js'
import { sigError, safeEqualHex, makeErrorWrap, actorHeader } from './common.js'

export const SIGN_TEMPLATE_ADMIN_ACTIONS = Object.freeze([
  'use', 'duplicate', 'rename', 'edit', 'archive', 'share', 'revoke_share', 'resend', 'bulksend',
])
const SENDER_OTP_TTL_MS = 10 * 60 * 1000
const SENDER_OTP_MAX_ATTEMPTS = 5
const hashSenderOtp = (address, code) => createHash('sha256').update(`sender:${String(address).trim().toLowerCase()}:${String(code)}`).digest('hex')

export function ensureSigningTemplatesSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS signing_templates (
      id TEXT PRIMARY KEY, base_template_id TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active', owner_principal TEXT NOT NULL DEFAULT 'local', org_id TEXT NOT NULL DEFAULT 'local',
      shared_with_json TEXT NOT NULL DEFAULT '[]', roles_json TEXT NOT NULL DEFAULT '[]', placeholders_json TEXT NOT NULL DEFAULT '[]',
      send_in_order INTEGER NOT NULL DEFAULT 0, strict_order INTEGER NOT NULL DEFAULT 0, otp_enabled INTEGER NOT NULL DEFAULT 0,
      auto_reminders INTEGER NOT NULL DEFAULT 0, remind_once_in_every INTEGER NOT NULL DEFAULT 5, next_reminder_date TEXT,
      request_subject TEXT NOT NULL DEFAULT '', request_body TEXT NOT NULL DEFAULT '', email_editor_type TEXT NOT NULL DEFAULT 'basic',
      time_to_complete_days INTEGER NOT NULL DEFAULT 15, origin_ip TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS signing_template_versions (
      template_id TEXT NOT NULL, version INTEGER NOT NULL, snapshot_json TEXT NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY (template_id, version)
    );
    CREATE TABLE IF NOT EXISTS sender_email_verifications (
      address TEXT PRIMARY KEY, code_hash TEXT, expires_at TEXT, attempts INTEGER NOT NULL DEFAULT 0,
      consumed_at TEXT, verified_at TEXT, updated_at TEXT NOT NULL
    );`)
}

function hydrateSigningTemplate(row) {
  if (!row) return null
  return {
    id: row.id, base_template_id: row.base_template_id, name: row.name, version: Number(row.version),
    status: row.status, owner_principal: row.owner_principal, org_id: row.org_id,
    shared_with: parseJsonArray(row.shared_with_json), roles: parseJsonArray(row.roles_json), placeholders: parseJsonArray(row.placeholders_json),
    send_in_order: Boolean(row.send_in_order), strict_order: Boolean(row.strict_order), otp_enabled: Boolean(row.otp_enabled),
    auto_reminders: Boolean(row.auto_reminders), remind_once_in_every: Number(row.remind_once_in_every),
    next_reminder_date: row.next_reminder_date || null, request_subject: row.request_subject, request_body: row.request_body,
    email_editor_type: row.email_editor_type, time_to_complete_days: Number(row.time_to_complete_days),
    origin_ip: row.origin_ip, created_at: row.created_at, updated_at: row.updated_at,
  }
}

const canReadTemplate = (row, actor) => !!row && (!actor || actor === row.owner_principal || parseJsonArray(row.shared_with_json).includes(actor))

function assertTemplateOwner(row, actorPrincipal) {
  if (!row) throw sigError('template_not_found', '签署模板不存在', 404)
  if (actorPrincipal && actorPrincipal !== row.owner_principal) throw sigError('template_forbidden', '仅模板所有者可执行此管理操作', 403)
}

function resetPlaceholdersForTemplate(placeholders = [], isSelfSign = false) {
  const arr = Array.isArray(placeholders) ? placeholders : []
  const resetWidget = (w, forceRequired) => {
    const { SignUrl, ...rest } = w || {}
    return {
      ...rest, type: w.type === 'text' ? 'text input' : w.type,
      ...(forceRequired || w.type === 'signature' ? { signatureType: '' } : {}),
      options: forceRequired
        ? { ...(w.options || {}), status: 'required', response: '', defaultValue: '', isReadOnly: false }
        : { ...(w.options || {}), response: '', ...(w?.options?.defaultValue !== undefined ? { defaultValue: '' } : {}), ...(w?.options?.isReadOnly ? { isReadOnly: false } : {}) },
    }
  }
  if (isSelfSign) {
    return [{ signerObjId: '', Id: `role_${randomUUID().slice(0, 8)}`, blockColor: '#93a3db', Role: 'Role 1', email: '', placeHolder: arr.map((p) => ({ ...p, pos: (Array.isArray(p?.pos) ? p.pos : []).map((w) => resetWidget(w, true)) })) }]
  }
  return arr.filter((x) => String(x?.Role || x?.role || '').toLowerCase() !== 'prefill').map((s, idx) => ({
    ...s, signerObjId: '', email: '', Role: s?.Role || s?.role || `Role ${idx + 1}`,
    placeHolder: (Array.isArray(s?.placeHolder) ? s.placeHolder : []).map((pg) => ({ ...pg, pos: (Array.isArray(pg?.pos) ? pg.pos : []).map((w) => resetWidget(w, false)) })),
  }))
}

export function saveAsSigningTemplate(db, input = {}, { actorPrincipal = 'local', nowFn = () => Date.now() } = {}) {
  ensureSigningTemplatesSchema(db)
  const name = String(input.name ?? input.title ?? '').trim()
  if (!name) throw sigError('template_name_required', '签署模板名称必填', 400)
  const id = input.id ? String(input.id) : `stpl_${randomUUID().slice(0, 12)}`, nowMs = Number(nowFn()), now = nowIso(nowMs)
  const resetPh = resetPlaceholdersForTemplate(input.placeholders, Boolean(input.isSignyourself))
  const roles = Array.isArray(input.roles) && input.roles.length > 0
    ? input.roles.filter((r) => String(r?.role || r?.Role || r).toLowerCase() !== 'prefill').map((r, i) => typeof r === 'string' ? { role: r, sequence: i + 1 } : { ...r, email: '', signerObjId: '', sequence: r.sequence ?? i + 1 })
    : resetPh.map((s, i) => ({ role: s.Role, sequence: i + 1 }))
  const autoReminders = input.autoReminders || input.auto_reminders ? 1 : 0
  const remindEvery = Math.max(1, Math.floor(Number(input.remindOnceInEvery ?? input.remind_once_in_every ?? 5)))
  const nextReminderDate = autoReminders ? nowIso(nowMs + remindEvery * 86_400_000) : null
  const days = Math.max(1, Math.floor(Number(input.timeToCompleteDays ?? input.time_to_complete_days ?? 15)))
  db.prepare(`INSERT INTO signing_templates (id, base_template_id, name, version, status, owner_principal, org_id, shared_with_json, roles_json, placeholders_json, send_in_order, strict_order, otp_enabled, auto_reminders, remind_once_in_every, next_reminder_date, request_subject, request_body, email_editor_type, time_to_complete_days, origin_ip, created_at, updated_at) VALUES (?, ?, ?, 1, 'active', ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, String(input.baseTemplateId ?? input.base_template_id ?? ''), name, String(actorPrincipal || 'local'), String(input.orgId ?? input.org_id ?? 'local'), JSON.stringify(roles), JSON.stringify(resetPh), input.sendInOrder || input.send_in_order ? 1 : 0, input.strictOrder || input.strict_order ? 1 : 0, input.otpEnabled || input.otp_enabled ? 1 : 0, autoReminders, remindEvery, nextReminderDate, String(input.requestSubject ?? input.request_subject ?? ''), String(input.requestBody ?? input.request_body ?? ''), String(input.emailEditorType ?? input.email_editor_type ?? 'basic'), days, String(input.originIp ?? input.origin_ip ?? ''), now, now)
  const tpl = hydrateSigningTemplate(db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(id))
  db.prepare('INSERT INTO signing_template_versions (template_id, version, snapshot_json, created_at) VALUES (?, 1, ?, ?)').run(id, JSON.stringify(tpl), now)
  return tpl
}

export function instantiateSigningTemplate(db, templateId, { actorPrincipal = 'local', recipients = [], title, deadline, nowFn = () => Date.now() } = {}) {
  ensureSigningTemplatesSchema(db)
  const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(String(templateId ?? ''))
  if (!row) throw sigError('template_not_found', `签署模板不存在：${templateId}`, 404)
  if (!canReadTemplate(row, actorPrincipal)) throw sigError('template_forbidden', '无权使用该签署模板', 403)
  if (row.status === 'archived') throw sigError('template_archived', '已归档模板不可发起新签署实例', 409)
  const tpl = hydrateSigningTemplate(row), nowMs = Number(nowFn()), now = nowIso(nowMs), requestId = `sreq_tpl_${randomUUID().slice(0, 12)}`
  const boundParticipants = tpl.roles.map((r, idx) => {
    const rec = recipients[idx] || recipients.find((x) => x.role === r.role) || {}
    return { id: `sp_${randomUUID().slice(0, 10)}`, role: r.role || `Role ${idx + 1}`, sequence: r.sequence ?? idx + 1, email: String(rec.email || '').trim().toLowerCase(), name: String(rec.name || rec.display_name || ''), state: 'pending' }
  })
  const inst = {
    request_id: requestId, template_id: tpl.id, template_version: tpl.version, title: String(title || tpl.name), status: 'draft',
    deadline: deadline || nowIso(nowMs + tpl.time_to_complete_days * 86_400_000), send_in_order: tpl.send_in_order, strict_order: tpl.strict_order,
    otp_enabled: tpl.otp_enabled, auto_reminders: tpl.auto_reminders, remind_once_in_every: tpl.remind_once_in_every,
    participants: boundParticipants, placeholders: JSON.parse(JSON.stringify(tpl.placeholders)), created_at: now,
  }
  db.exec('CREATE TABLE IF NOT EXISTS signing_template_instances (request_id TEXT PRIMARY KEY, template_id TEXT NOT NULL, template_version INTEGER NOT NULL, instance_json TEXT NOT NULL, created_at TEXT NOT NULL)')
  db.prepare('INSERT INTO signing_template_instances (request_id, template_id, template_version, instance_json, created_at) VALUES (?, ?, ?, ?, ?)').run(requestId, tpl.id, tpl.version, JSON.stringify(inst), now)
  return inst
}

export function duplicateTemplate(db, templateId, { actorPrincipal = 'local', newName } = {}) {
  ensureSigningTemplatesSchema(db)
  const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(String(templateId ?? ''))
  if (!row) throw sigError('template_not_found', `签署模板不存在：${templateId}`, 404)
  if (!canReadTemplate(row, actorPrincipal)) throw sigError('template_forbidden', '无权复制该签署模板', 403)
  const tpl = hydrateSigningTemplate(row)
  return saveAsSigningTemplate(db, { ...tpl, id: undefined, name: newName || `${tpl.name}（副本）`, baseTemplateId: tpl.base_template_id }, { actorPrincipal })
}

export function renameTemplate(db, templateId, newName, { actorPrincipal = 'local', expectedVersion } = {}) {
  ensureSigningTemplatesSchema(db)
  const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(String(templateId ?? ''))
  assertTemplateOwner(row, actorPrincipal)
  const cleanName = String(newName ?? '').trim()
  if (!cleanName) throw sigError('template_name_required', '新模板名称必填', 400)
  if (expectedVersion !== undefined && Number(row.version) !== Number(expectedVersion)) throw sigError('version_conflict', '模板版本冲突，请刷新后重试', 409)
  const nextVer = Number(row.version) + 1, now = nowIso()
  db.prepare('UPDATE signing_templates SET name = ?, version = ?, updated_at = ? WHERE id = ?').run(cleanName, nextVer, now, row.id)
  const tpl = hydrateSigningTemplate(db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(row.id))
  db.prepare('INSERT INTO signing_template_versions (template_id, version, snapshot_json, created_at) VALUES (?, ?, ?, ?)').run(row.id, nextVer, JSON.stringify(tpl), now)
  return tpl
}

export function updateSigningTemplate(db, templateId, patch = {}, { actorPrincipal = 'local', expectedVersion } = {}) {
  ensureSigningTemplatesSchema(db)
  const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(String(templateId ?? ''))
  assertTemplateOwner(row, actorPrincipal)
  if (expectedVersion !== undefined && Number(row.version) !== Number(expectedVersion)) throw sigError('version_conflict', '模板版本冲突', 409)
  const nextVer = Number(row.version) + 1, now = nowIso()
  db.prepare('UPDATE signing_templates SET name = ?, roles_json = ?, placeholders_json = ?, request_subject = ?, request_body = ?, version = ?, updated_at = ? WHERE id = ?')
    .run(patch.name !== undefined ? String(patch.name).trim() : row.name, patch.roles !== undefined ? JSON.stringify(patch.roles) : row.roles_json, patch.placeholders !== undefined ? JSON.stringify(resetPlaceholdersForTemplate(patch.placeholders, false)) : row.placeholders_json, patch.requestSubject !== undefined ? String(patch.requestSubject) : row.request_subject, patch.requestBody !== undefined ? String(patch.requestBody) : row.request_body, nextVer, now, row.id)
  const tpl = hydrateSigningTemplate(db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(row.id))
  db.prepare('INSERT INTO signing_template_versions (template_id, version, snapshot_json, created_at) VALUES (?, ?, ?, ?)').run(row.id, nextVer, JSON.stringify(tpl), now)
  return tpl
}

export function archiveTemplate(db, templateId, { actorPrincipal = 'local' } = {}) {
  ensureSigningTemplatesSchema(db)
  const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(String(templateId ?? ''))
  assertTemplateOwner(row, actorPrincipal)
  db.prepare("UPDATE signing_templates SET status = 'archived', updated_at = ? WHERE id = ?").run(nowIso(), row.id)
  return hydrateSigningTemplate(db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(row.id))
}

export function shareWithTeam(db, templateId, { actorPrincipal = 'local', targetPrincipals = [], revoke = false } = {}) {
  ensureSigningTemplatesSchema(db)
  const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(String(templateId ?? ''))
  assertTemplateOwner(row, actorPrincipal)
  const cur = new Set(parseJsonArray(row.shared_with_json))
  for (const t of (Array.isArray(targetPrincipals) ? targetPrincipals : [targetPrincipals]).map((s) => String(s || '').trim()).filter(Boolean)) {
    if (revoke) cur.delete(t); else cur.add(t)
  }
  db.prepare('UPDATE signing_templates SET shared_with_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify([...cur]), nowIso(), row.id)
  return hydrateSigningTemplate(db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(row.id))
}

export function createSenderEmailVerifier(db, { nowFn = () => Date.now() } = {}) {
  ensureSigningTemplatesSchema(db)
  const norm = (addr) => String(addr ?? '').trim().toLowerCase()
  const requestCode = async (address, { sendMail } = {}) => {
    const addr = norm(address)
    if (!addr || !addr.includes('@')) throw sigError('invalid_sender_email', '发件邮箱格式无效', 400)
    if (typeof sendMail !== 'function') throw sigError('smtp_not_configured', '发件邮箱验证通道未配置，未发放验证码', 503)
    const code = String(randomInt(100000, 1000000)), nowMs = Number(nowFn()), expiresAt = nowIso(nowMs + SENDER_OTP_TTL_MS)
    try { await sendMail({ kind: 'sender_otp', to: addr, code, expiresAt }) }
    catch (err) {
      if (Number(err?.docsStatus || err?.status) === 503 || err?.code === 'smtp_not_configured') throw sigError('smtp_not_configured', err?.message || '发件邮箱验证通道未配置，未发放验证码', 503)
      throw sigError('sender_otp_send_failed', `验证码邮件发送失败：${err instanceof Error ? err.message : String(err)}`, 502)
    }
    db.prepare(`INSERT INTO sender_email_verifications (address, code_hash, expires_at, attempts, consumed_at, verified_at, updated_at) VALUES (?, ?, ?, 0, NULL, NULL, ?) ON CONFLICT(address) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at, attempts=0, consumed_at=NULL, updated_at=excluded.updated_at`).run(addr, hashSenderOtp(addr, code), expiresAt, nowIso(nowMs))
    return { ok: true, address: addr, expiresAt }
  }
  const verifyCode = (address, code) => {
    const addr = norm(address), row = db.prepare('SELECT * FROM sender_email_verifications WHERE address = ?').get(addr)
    if (!row) throw sigError('sender_otp_not_requested', '尚未向该发件地址请求验证码', 400)
    if (row.consumed_at) throw sigError('sender_otp_replay', '该验证码已消费，禁止重放', 409)
    if (Number(row.attempts) >= SENDER_OTP_MAX_ATTEMPTS) throw sigError('sender_otp_locked', '验证码错误次数已达上限', 429)
    const nowMs = Number(nowFn()), timeOk = row.expires_at && Date.parse(row.expires_at) > nowMs
    if (!timeOk || !row.code_hash || !safeEqualHex(hashSenderOtp(addr, String(code ?? '').trim()), row.code_hash)) {
      db.prepare('UPDATE sender_email_verifications SET attempts = attempts + 1, updated_at = ? WHERE address = ?').run(nowIso(nowMs), addr)
      if (!timeOk) throw sigError('sender_otp_expired', '发件邮箱验证码已过期', 400)
      throw sigError('sender_otp_invalid', '发件邮箱验证码错误', 400)
    }
    const now = nowIso(nowMs)
    db.prepare('UPDATE sender_email_verifications SET code_hash = NULL, consumed_at = ?, verified_at = ?, updated_at = ? WHERE address = ?').run(now, now, now, addr)
    return { ok: true, address: addr, verifiedAt: now }
  }
  const isVerified = (address) => Boolean(db.prepare('SELECT verified_at FROM sender_email_verifications WHERE address = ?').get(norm(address))?.verified_at)
  const assertSenderVerified = (address) => {
    const addr = norm(address)
    if (!addr || !isVerified(addr)) throw sigError('email-not-verified', `发件邮箱 ${addr || '(空)'} 尚未完成预验证，拒绝发送`, 403)
    return addr
  }
  return { requestCode, verifyCode, isVerified, assertSenderVerified }
}

export function renderInviteForRecipient({ subject = '', body = '', vars = {}, isHtml = false } = {}) {
  const replace = (tpl, esc) => String(tpl ?? '').replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, k) => {
    const val = vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : `{{${k}:缺失}}`
    return esc ? escapeHtml(val) : val
  })
  return { subject: replace(subject, false).replace(/[\r\n]+/g, ' '), body: replace(body, isHtml) }
}

async function sendTemplateInvites(verifier, sendMail, b) {
  const sender = verifier.assertSenderVerified(b.senderAddress ?? b.from)
  if (typeof sendMail !== 'function') throw sigError('smtp_not_configured', '邮件发送通道未配置，未外发签署邀请', 503)
  const results = []
  for (const r of (Array.isArray(b.recipients) ? b.recipients : [])) {
    const rendered = renderInviteForRecipient({ subject: b.subject, body: b.body, vars: { name: r.name, email: r.email, ...(r.vars || {}) }, isHtml: Boolean(b.isHtml) })
    try {
      await sendMail({ kind: 'invite', from: sender, to: r.email, subject: rendered.subject, body: rendered.body, isHtml: Boolean(b.isHtml) })
      results.push({ email: r.email, status: 'sent', renderedSubject: rendered.subject, renderedBody: rendered.body })
    } catch (err) {
      if (Number(err?.docsStatus || err?.status) === 503 || err?.code === 'smtp_not_configured') throw sigError('smtp_not_configured', err?.message || '邮件发送通道未配置，未外发签署邀请', 503)
      results.push({ email: r.email, status: 'failed', error: String(err?.message || err) })
    }
  }
  const sent = results.filter((x) => x.status === 'sent').length, failed = results.length - sent
  return { ok: true, sender, status: failed === 0 ? 'COMPLETE' : (sent === 0 ? 'FAILED' : 'PARTIAL'), sent, failed, results }
}

export function mountSigningTemplateRoutes(ctx, { db, apiRoute, json, nowFn = () => Date.now(), sendMail = null }) {
  ensureSigningTemplatesSchema(db)
  const verifier = createSenderEmailVerifier(db, { nowFn })
  const actorOf = (req, b = {}) => actorHeader(req, b.actorPrincipal || 'local')
  const wrap = makeErrorWrap(json, 'template_error', { includeReasonCode: true })
  const post = (p, fn, status = 200) => apiRoute(p, ['POST'], wrap(async (req) => json(await fn((await req.json()) ?? {}, req), status)))
  post('/signatures-templates/save', (b, req) => ({ ok: true, template: saveAsSigningTemplate(db, b, { actorPrincipal: actorOf(req, b), nowFn }) }), 201)
  apiRoute('/signatures-templates', ['GET', 'HEAD'], wrap(async (req) => {
    const rows = db.prepare('SELECT * FROM signing_templates ORDER BY updated_at DESC').all().filter((r) => canReadTemplate(r, actorOf(req))).map(hydrateSigningTemplate)
    return json({ ok: true, items: rows, total: rows.length, actions: SIGN_TEMPLATE_ADMIN_ACTIONS })
  }))
  apiRoute('/signatures-templates/get', ['GET', 'HEAD'], wrap(async (req) => {
    const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(new URL(req.url).searchParams.get('id') || '')
    if (!row) throw sigError('template_not_found', '签署模板不存在', 404)
    if (!canReadTemplate(row, actorOf(req))) throw sigError('template_forbidden', '无权读取该签署模板', 403)
    return json({ ok: true, template: hydrateSigningTemplate(row) })
  }))
  post('/signatures-templates/instantiate', (b, req) => ({ ok: true, instance: instantiateSigningTemplate(db, b.templateId ?? b.id, { actorPrincipal: actorOf(req, b), recipients: b.recipients || [], title: b.title, deadline: b.deadline, nowFn }) }), 201)
  post('/signatures-templates/duplicate', (b, req) => ({ ok: true, template: duplicateTemplate(db, b.templateId ?? b.id, { actorPrincipal: actorOf(req, b), newName: b.name }) }), 201)
  post('/signatures-templates/rename', (b, req) => ({ ok: true, template: renameTemplate(db, b.templateId ?? b.id, b.name, { actorPrincipal: actorOf(req, b), expectedVersion: b.expectedVersion }) }))
  post('/signatures-templates/update', (b, req) => ({ ok: true, template: updateSigningTemplate(db, b.templateId ?? b.id, b, { actorPrincipal: actorOf(req, b), expectedVersion: b.expectedVersion }) }))
  post('/signatures-templates/archive', (b, req) => ({ ok: true, template: archiveTemplate(db, b.templateId ?? b.id, { actorPrincipal: actorOf(req, b) }) }))
  post('/signatures-templates/share', (b, req) => ({ ok: true, template: shareWithTeam(db, b.templateId ?? b.id, { actorPrincipal: actorOf(req, b), targetPrincipals: b.targetPrincipals || [], revoke: false }) }))
  post('/signatures-templates/revoke-share', (b, req) => ({ ok: true, template: shareWithTeam(db, b.templateId ?? b.id, { actorPrincipal: actorOf(req, b), targetPrincipals: b.targetPrincipals || [], revoke: true }) }))
  post('/signatures-templates/resend', async (b) => {
    const targetRecipient = String(b.recipientId ?? '').trim()
    if (!targetRecipient) throw sigError('recipient_required', '必须指定单个重发收件人 ID，禁止全体误发', 400)
    if (typeof sendMail !== 'function') throw sigError('smtp_not_configured', '邮件发送通道未配置，无法重发签署邀请', 503)
    await sendMail({ kind: 'resend', requestId: String(b.requestId || ''), recipientId: targetRecipient })
    return { ok: true, requestId: b.requestId || '', resentTo: [targetRecipient], broadcast: false }
  })
  post('/signatures-templates/sender/request-otp', (b) => verifier.requestCode(b.senderAddress ?? b.address, { sendMail }))
  post('/signatures-templates/sender/verify-otp', (b) => verifier.verifyCode(b.senderAddress ?? b.address, b.code))
  post('/signatures-templates/invite/send', (b) => sendTemplateInvites(verifier, sendMail, b))
  return verifier
}
