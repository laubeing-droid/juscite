/** Juscite docs — 模板访谈向导状态机与模板学习字段识别确认流（P02-W52 / A0090, K0270, M022）。 */
import { nowIso, parseJson } from './shared/utils.js'
import {
  advanceInterview, applySkip, buildFieldQuestion, extractFieldAnswer,
  extractTemplateLearnCandidate, getMissingRequiredFields, getNextField,
  getNextQuestion, interviewError, isInterviewComplete, LEARN_MAX_CHARS,
  normalizeFieldId, normalizeFields,
} from './templates-mod/interview-state.js'

export {
  normalizeFieldId, getNextField, getMissingRequiredFields, buildFieldQuestion,
  getNextQuestion, isInterviewComplete, advanceInterview, applySkip,
  extractFieldAnswer, LEARN_MAX_CHARS, extractTemplateLearnCandidate,
}

function ensureInterviewSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS template_interviews (
    chat_id TEXT PRIMARY KEY, template_id TEXT NOT NULL, template_revision INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'active', state_json TEXT NOT NULL, created_document_id TEXT, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_template_interviews_template ON template_interviews(template_id, status);`)
}

const isInterviewState = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
  && typeof v.chatId === 'string' && typeof v.templateId === 'string' && typeof v.templateName === 'string'
  && Array.isArray(v.fields) && Boolean(v.collectedValues) && typeof v.collectedValues === 'object'

const withNextInfo = (state, extra = {}) => ({
  ...state, ...extra, nextField: getNextField(state), nextQuestion: getNextQuestion(state),
  missingRequired: getMissingRequiredFields(state), complete: isInterviewComplete(state),
})

function saveInterviewState(db, chatId, state) {
  const stored = { ...state, chatId, updatedAt: nowIso() }
  db.prepare(`INSERT INTO template_interviews (chat_id, template_id, template_revision, status, state_json, created_document_id, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(chat_id) DO UPDATE SET template_id = excluded.template_id, template_revision = excluded.template_revision,
      status = excluded.status, state_json = excluded.state_json, created_document_id = excluded.created_document_id, updated_at = excluded.updated_at`)
    .run(chatId, stored.templateId, Number(stored.templateRevision ?? 1), stored.status, JSON.stringify(stored), stored.createdDocumentId ?? null, stored.updatedAt)
  return stored
}

function getInterview(db, chatId) {
  const row = db.prepare('SELECT * FROM template_interviews WHERE chat_id = ?').get(String(chatId ?? ''))
  const state = row ? parseJson(row.state_json, null) : null
  return isInterviewState(state) ? withNextInfo(state) : null
}

function loadActiveInterview(db, chatId) {
  const row = db.prepare('SELECT state_json, status FROM template_interviews WHERE chat_id = ?').get(String(chatId ?? ''))
  if (!row || row.status !== 'active') return null
  const state = parseJson(row.state_json, null)
  return isInterviewState(state) ? state : null
}

function startInterview(db, docs, { chatId, templateId, templateName, templateRevision = 1, fields } = {}) {
  const cid = String(chatId ?? '').trim()
  if (!cid) throw interviewError('chatId 不能为空', 400, 'invalid_chat_id')
  let tplId = String(templateId ?? '').trim(), tplName = String(templateName ?? '').trim()
  let rev = Number(templateRevision) || 1, resolvedFields = fields
  if (tplId && docs?.getTemplate) {
    try {
      const tpl = docs.getTemplate(tplId)
      if (tpl) {
        tplName = tplName || tpl.name
        rev = Number(tpl.revision ?? rev)
        if (!resolvedFields && Array.isArray(tpl.placeholders)) {
          resolvedFields = tpl.placeholders.map((p) => ({ id: p, label: p, type: 'text', required: true, placeholder: `{{${p}}}` }))
        }
      }
    } catch {}
  }
  tplId = tplId || 'manual'; tplName = tplName || tplId
  const state = {
    chatId: cid, templateId: tplId, templateName: tplName, templateRevision: rev,
    fields: normalizeFields(resolvedFields), collectedValues: {}, currentFieldIndex: 0,
    status: 'active', createdDocumentId: null, updatedAt: nowIso(),
  }
  return withNextInfo(saveInterviewState(db, cid, state))
}

function answerInterview(db, { chatId, message, fieldId, value, allowCurrentFieldFallback = true } = {}) {
  const current = loadActiveInterview(db, chatId)
  if (!current) throw interviewError('未找到进行中的访谈会话', 404, 'interview_not_active')
  let updates = {}
  if (fieldId !== undefined && fieldId !== null && String(fieldId).trim() !== '') {
    const targetKey = normalizeFieldId(fieldId)
    const matched = current.fields.find((f) => f.id === fieldId || normalizeFieldId(f.id) === targetKey || normalizeFieldId(f.label) === targetKey)
    if (!matched) throw interviewError(`未知字段: ${fieldId}`, 400, 'unknown_field')
    updates[matched.id] = String(value ?? '')
  } else {
    updates = extractFieldAnswer(current, String(message ?? ''), { allowCurrentFieldFallback })
  }
  let next = current
  for (const [fid, val] of Object.entries(updates)) next = advanceInterview(next, fid, val)
  return withNextInfo(saveInterviewState(db, current.chatId, next), { updatedFields: updates })
}

function skipInterview(db, chatId) {
  const current = loadActiveInterview(db, chatId)
  if (!current) throw interviewError('未找到进行中的访谈会话', 404, 'interview_not_active')
  const res = applySkip(current)
  if (res.required) throw interviewError(`必填字段「${res.field?.label || res.field?.id}」不能跳过`, 400, 'required_field_cannot_skip', { fieldId: res.field?.id })
  return withNextInfo(saveInterviewState(db, current.chatId, res.state), { skipped: res.skipped, skippedField: res.field })
}

function cancelInterview(db, chatId) {
  const current = loadActiveInterview(db, chatId)
  if (!current) throw interviewError('未找到进行中的访谈会话', 404, 'interview_not_active')
  const saved = saveInterviewState(db, current.chatId, { ...current, status: 'cancelled', updatedAt: nowIso() })
  return { ...saved, preservedCount: Object.keys(saved.collectedValues ?? {}).length }
}

function resumeInterview(db, chatId) {
  const row = db.prepare('SELECT state_json, status FROM template_interviews WHERE chat_id = ?').get(String(chatId ?? ''))
  if (!row) throw interviewError('访谈会话不存在', 404, 'interview_not_found')
  const state = JSON.parse(row.state_json)
  if (state.status === 'completed') return getInterview(db, chatId)
  return withNextInfo(saveInterviewState(db, state.chatId, { ...state, status: 'active', updatedAt: nowIso() }))
}

function completeInterview(db, docs, { chatId, title, kind = '访谈成稿', caseId = '' } = {}) {
  const existing = getInterview(db, chatId)
  if (!existing) throw interviewError('访谈会话不存在', 404, 'interview_not_found')
  if (existing.status === 'completed' && existing.createdDocumentId) {
    return { ...existing, idempotent: true, createdDocumentId: existing.createdDocumentId }
  }
  if (existing.status !== 'active') throw interviewError(`当前状态（${existing.status}）无法完成生成，请先恢复`, 409, 'interview_not_active')
  const missing = getMissingRequiredFields(existing)
  if (missing.length > 0) {
    throw interviewError(`仍有必填字段未填写：${missing.map((m) => m.label).join('、')}`, 400, 'missing_required_fields', { missingRequired: missing })
  }
  if (!docs?.createDocument) throw interviewError('docs.createDocument 未注入', 500, 'docs_unavailable')
  const doc = docs.createDocument({
    title: String(title || `${existing.templateName}（访谈生成）`), kind, caseId,
    content: existing.fields.map((f) => `${f.label}：${existing.collectedValues[f.id] ?? ''}`).join('\n'),
    sourceOf: `${existing.templateId}@r${existing.templateRevision}`, artifactRole: 'deliverable',
    externalKey: `interview:${existing.chatId}`,
  })
  const saved = saveInterviewState(db, existing.chatId, { ...existing, status: 'completed', createdDocumentId: doc.id, updatedAt: nowIso() })
  return { ...saved, idempotent: false, createdDocumentId: doc.id, document: doc, templateRef: { templateId: existing.templateId, revision: existing.templateRevision } }
}

function confirmLearnTemplate(docs, { candidate, confirm = false, name, kind = '其他', body } = {}) {
  if (confirm !== true) throw interviewError('未显式确认（confirm=true），不会写入或覆盖模板库', 400, 'confirmation_required')
  if (!candidate || candidate.ok !== true || !Array.isArray(candidate.fields)) throw interviewError('无效的模板学习候选，拒绝写入', 400, 'invalid_candidate')
  const tplName = String(name || candidate.name || '').trim()
  if (!tplName) throw interviewError('模板名称不能为空', 400, 'validation_error')
  const tplBody = String(body || candidate.body || candidate.fields.map((f) => `${f.label}：{{${f.label}}}`).join('\n'))
  return { ok: true, template: docs.createTemplate({ name: tplName, kind, body: tplBody, placeholders: candidate.fields.map((f) => f.label), fieldSchema: { fields: candidate.fields } }) }
}

export function createInterviewService({ db, docs } = {}) {
  if (!db) throw new Error('createInterviewService requires db')
  ensureInterviewSchema(db)
  return {
    startInterview: (opts) => startInterview(db, docs, opts),
    getInterview: (chatId) => getInterview(db, chatId),
    loadActiveInterview: (chatId) => loadActiveInterview(db, chatId),
    answerInterview: (opts) => answerInterview(db, opts),
    skipInterview: (chatId) => skipInterview(db, chatId),
    cancelInterview: (chatId) => cancelInterview(db, chatId),
    resumeInterview: (chatId) => resumeInterview(db, chatId),
    completeInterview: (opts) => completeInterview(db, docs, opts),
    extractTemplateLearnCandidate,
    confirmLearnTemplate: (opts) => confirmLearnTemplate(docs, opts),
  }
}
