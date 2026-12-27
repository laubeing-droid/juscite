import {NamedApiError} from '../shared.js'
import {txImmediate,hasTable,ensureColumns,isPlainObject} from './utils.js'

const INTERVIEW_LEASE_TTL_MS = 5 * 60 * 1000

function requireLeaseSchema(s) {
  const { db } = s
  if (!(s.migrated && hasTable(db, 'interview_sessions') && hasTable(db, 'interview_forms'))) {
    if (hasTable(db, 'interview_sessions')) ensureColumns(db, 'interview_sessions', [['editor_principal', 'TEXT'], ['lease_until', 'INTEGER NOT NULL DEFAULT 0']])
    if (hasTable(db, 'interview_forms')) ensureColumns(db, 'interview_forms', [['exclusive', 'INTEGER NOT NULL DEFAULT 0']])
    s.migrated = hasTable(db, 'interview_sessions') && hasTable(db, 'interview_forms')
  }
  if (!hasTable(db, 'interview_sessions') || !hasTable(db, 'interview_forms'))
    throw new NamedApiError('interview_schema_missing', '问卷协作表尚未建立，独占编辑不可用', 503)
}

function sessionOf(db, sessionId) {
  const id = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (!id) throw new NamedApiError('validation_error', '需要 sessionId', 400)
  const row = db.prepare('SELECT s.*, f.exclusive AS exclusive_flag, f.id AS form_id, f.owner AS form_owner, f.scope AS form_scope FROM interview_sessions s JOIN interview_forms f ON f.id = s.form_id WHERE s.id = ?').get(id)
  if (!row) throw new NamedApiError('not_found', '问卷会话不存在或表单缺失', 404)
  return row
}

function participantOf(db, sessionId, principal, { write = true } = {}) {
  const id = typeof principal === 'string' ? principal.trim() : ''
  if (!id) throw new NamedApiError('validation_error', '需要 principal', 400)
  const row = db.prepare('SELECT * FROM interview_participants WHERE session_id = ? AND principal = ? AND left_at IS NULL').get(sessionId, id)
  if (!row) throw new NamedApiError('forbidden', '非本问卷参与人', 403)
  if (row.role === 'observer' && write) throw new NamedApiError('interview_observer_readonly', '只读旁观者没有编辑或写权限', 403)
  return row
}

const ttlOf = (s, input) => { const raw = Number(input?.ttlMs ?? input?.ttl_ms); return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : s.leaseTtlMs }
const principalOf = (input) => { const p = String(input.principal ?? input.actor ?? '').trim(); if (!p) throw new NamedApiError('validation_error', '需要 principal', 400); return p }

function claimEditor(s, input = {}) {
  requireLeaseSchema(s)
  const sessionId = input.sessionId ?? input.session_id, principal = principalOf(input), ttl = ttlOf(s, input)
  sessionOf(s.db, sessionId)
  return txImmediate(s.db, () => {
    const row = sessionOf(s.db, sessionId)
    participantOf(s.db, row.id, principal)
    if (row.state !== 'active') throw new NamedApiError('interview_not_active', '问卷不在活动状态，不能取得编辑租约', 409)
    if (input.exclusive === true) { s.db.prepare('UPDATE interview_forms SET exclusive = 1 WHERE id = ?').run(row.form_id); row.exclusive_flag = 1 }
    if (!row.exclusive_flag) return { ok: true, exclusive: false, leased: false, lease: null, sessionId: row.id, revision: row.revision }
    const time = s.clock(), until = time + ttl
    const saved = s.db.prepare("UPDATE interview_sessions SET editor_principal = ?, lease_until = ? WHERE id = ? AND state = 'active' AND (editor_principal IS NULL OR editor_principal = ? OR lease_until IS NULL OR lease_until <= ?)").run(principal, until, row.id, principal, time)
    if (saved.changes !== 1) {
      const current = sessionOf(s.db, sessionId)
      if (current.state !== 'active') throw new NamedApiError('interview_not_active', '问卷不在活动状态，不能取得编辑租约', 409)
      throw new NamedApiError('interview_editor_lease_conflict', '该问卷正由他人编辑，租约未到期，请等待或待其退出/到期后接管', 409, { holder: current.editor_principal, leaseUntil: current.lease_until, revision: current.revision })
    }
    const refreshed = sessionOf(s.db, sessionId)
    return { ok: true, exclusive: true, leased: true, sessionId: row.id, revision: refreshed.revision, lease: { principal: refreshed.editor_principal, leaseUntil: refreshed.lease_until, revision: refreshed.revision } }
  })
}

function heartbeat(s, input = {}) {
  requireLeaseSchema(s)
  const sessionId = input.sessionId ?? input.session_id, principal = principalOf(input), ttl = ttlOf(s, input)
  return txImmediate(s.db, () => {
    const row = sessionOf(s.db, sessionId)
    participantOf(s.db, row.id, principal)
    if (!row.exclusive_flag) return { ok: true, exclusive: false, renewed: false, lease: null, sessionId: row.id, revision: row.revision }
    const time = s.clock()
    if (row.editor_principal !== principal) throw new NamedApiError('interview_editor_lease_not_holder', '只有当前编辑者可以续约', 409, { holder: row.editor_principal ?? null, leaseUntil: row.lease_until ?? 0 })
    if (!(Number(row.lease_until ?? 0) > time)) throw new NamedApiError('interview_editor_lease_expired', '编辑租约已到期，请重新取得或由他人接管', 409, { revision: row.revision })
    const until = time + ttl
    if (s.db.prepare('UPDATE interview_sessions SET lease_until = ? WHERE id = ? AND editor_principal = ? AND lease_until > ?').run(until, row.id, principal, time).changes !== 1)
      throw new NamedApiError('interview_editor_lease_expired', '编辑租约已到期，请重新取得或由他人接管', 409)
    return { ok: true, exclusive: true, renewed: true, sessionId: row.id, revision: row.revision, lease: { principal, leaseUntil: until, revision: row.revision } }
  })
}

function checkout(s, input = {}) {
  requireLeaseSchema(s)
  const sessionId = input.sessionId ?? input.session_id, principal = principalOf(input)
  return txImmediate(s.db, () => {
    const row = sessionOf(s.db, sessionId)
    participantOf(s.db, row.id, principal)
    if (!row.exclusive_flag || row.editor_principal == null) return { ok: true, exclusive: Boolean(row.exclusive_flag), released: false, sessionId: row.id, revision: row.revision }
    if (row.editor_principal !== principal) throw new NamedApiError('interview_editor_lease_not_holder', '只能释放自己的编辑租约，不能释放他人租约', 403, { holder: row.editor_principal, leaseUntil: row.lease_until })
    if (s.db.prepare('UPDATE interview_sessions SET editor_principal = NULL, lease_until = 0 WHERE id = ? AND editor_principal = ?').run(row.id, principal).changes !== 1)
      throw new NamedApiError('interview_editor_lease_conflict', '租约状态已变化，请刷新后重试', 409)
    return { ok: true, exclusive: true, released: true, sessionId: row.id, revision: row.revision }
  })
}

function applyAnswerUpdate(s, row, sessionId, principal, expectedRevision, nextAnswers, hasChanges, changedKeys, time, ttl) {
  if (!hasChanges) return { ok: true, saved: true, changed: false, exclusive: Boolean(row.exclusive_flag), sessionId: row.id, revision: row.revision, answers: nextAnswers, lease: null }
  const rawHistory = JSON.parse(row.answers_history_json || '[]'), history = Array.isArray(rawHistory) ? rawHistory : []
  for (const key of changedKeys) history.push({ id: key, by: principal, at: time, value: Object.hasOwn(nextAnswers, key) ? nextAnswers[key] : null })
  const sqlBase = 'UPDATE interview_sessions SET answers_json = ?, answers_history_json = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?'
  const params = [JSON.stringify(nextAnswers), JSON.stringify(history), time, row.id, expectedRevision]
  const saved = row.exclusive_flag
    ? s.db.prepare(sqlBase + ' AND editor_principal = ? AND lease_until > ?').run(...params, principal, time)
    : s.db.prepare(sqlBase).run(...params)
  if (saved.changes !== 1) {
    const latest = sessionOf(s.db, sessionId)
    if (Number(latest.revision) !== expectedRevision) throw new NamedApiError('interview_revision_conflict', '问卷版本冲突：旧窗口内容未覆盖，请刷新核对后再提交', 409, { current: latest.revision, submitted: expectedRevision })
    throw new NamedApiError('interview_editor_lease_required', '独占问卷须持有有效编辑租约才能保存', 409, { holder: latest.editor_principal ?? null, leaseUntil: Number(latest.lease_until ?? 0) })
  }
  const nextRevision = expectedRevision + 1
  let lease = null
  if (row.exclusive_flag) {
    const until = time + ttl
    s.db.prepare('UPDATE interview_sessions SET lease_until = ? WHERE id = ? AND editor_principal = ?').run(until, row.id, principal)
    lease = { principal, leaseUntil: until, revision: nextRevision }
  }
  return { ok: true, saved: true, changed: true, exclusive: Boolean(row.exclusive_flag), sessionId: row.id, revision: nextRevision, answers: nextAnswers, lease }
}

function saveAnswer(s, input = {}) {
  requireLeaseSchema(s)
  const sessionId = input.sessionId ?? input.session_id, principal = principalOf(input)
  const expectedRevision = Number(input.expectedRevision ?? input.expected_revision)
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new NamedApiError('validation_error', '保存须携带 expectedRevision 版本号', 400)
  const hasAnswers = isPlainObject(input.answers), hasPatch = isPlainObject(input.patch)
  if (!hasAnswers && !hasPatch) throw new NamedApiError('validation_error', 'saveAnswer 需要 answers 或 patch 对象', 400)
  const ttl = ttlOf(s, input)
  return txImmediate(s.db, () => {
    const row = sessionOf(s.db, sessionId)
    participantOf(s.db, row.id, principal)
    if (row.state !== 'active') throw new NamedApiError('interview_not_active', '问卷不在活动状态，不能保存', 409)
    if (Number(row.revision) !== expectedRevision) throw new NamedApiError('interview_revision_conflict', '问卷版本冲突：旧窗口内容未覆盖，请刷新核对后再提交', 409, { current: row.revision, submitted: expectedRevision })
    const time = s.clock()
    if (row.exclusive_flag && (row.editor_principal !== principal || !(Number(row.lease_until ?? 0) > time)))
      throw new NamedApiError('interview_editor_lease_required', '独占问卷须持有有效编辑租约才能保存；无租约、过期或他人持有均拒绝', 409, { holder: row.editor_principal ?? null, leaseUntil: Number(row.lease_until ?? 0), revision: row.revision })
    const current = JSON.parse(row.answers_json || '{}') || {}
    const nextAnswers = hasAnswers ? { ...input.answers } : { ...current, ...input.patch }
    const changedKeys = [...Object.keys(nextAnswers).filter((k) => JSON.stringify(current[k]) !== JSON.stringify(nextAnswers[k])), ...Object.keys(current).filter((k) => !Object.hasOwn(nextAnswers, k))]
    return applyAnswerUpdate(s, row, sessionId, principal, expectedRevision, nextAnswers, changedKeys.length > 0, changedKeys, time, ttl)
  })
}

export function createInterviewLeaseService({ db, now = Date.now, leaseTtlMs = INTERVIEW_LEASE_TTL_MS } = {}) {
  if (!db || typeof db.prepare !== 'function') throw new Error('createInterviewLeaseService 需要 db')
  const s = { db, clock: () => Number(now()), leaseTtlMs, migrated: false }
  return {
    claimEditor: (input) => claimEditor(s, input),
    heartbeat: (input) => heartbeat(s, input),
    checkout: (input) => checkout(s, input),
    saveAnswer: (input) => saveAnswer(s, input),
    leaseStatus: (input = {}) => {
      requireLeaseSchema(s)
      const row = sessionOf(s.db, input.sessionId ?? input.session_id)
      return { sessionId: row.id, exclusive: Boolean(row.exclusive_flag), editorPrincipal: row.editor_principal ?? null, leaseUntil: Number(row.lease_until ?? 0), leaseActive: Boolean(row.editor_principal && Number(row.lease_until ?? 0) > s.clock()), revision: row.revision, state: row.state }
    },
    configureForm: (input = {}) => {
      requireLeaseSchema(s)
      const exclusive = input.exclusive === true || input.exclusive === 1
      let formId = typeof input.formId === 'string' ? input.formId.trim() : ''
      if (!formId && input.sessionId) formId = sessionOf(db, input.sessionId).form_id
      if (!formId) throw new NamedApiError('validation_error', '需要 formId 或 sessionId', 400)
      if (!db.prepare('SELECT * FROM interview_forms WHERE id = ?').get(formId)) throw new NamedApiError('not_found', '问卷表单不存在', 404)
      db.prepare('UPDATE interview_forms SET exclusive = ? WHERE id = ?').run(exclusive ? 1 : 0, formId)
      return { formId, exclusive }
    },
  }
}
