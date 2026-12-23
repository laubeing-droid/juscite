/**
 * Juscite docs — 模板访谈向导状态机与模板学习字段识别确认流（P02-W52 / A0090, K0270, M022）。
 *
 * 来源：doc-context（AGPL-3.0 — 许可原文见 upstream/template-interview/LICENSE.txt，**不得重新标注为 MIT**）
 *   原文件：backend/src/lib/templateInterview.ts（逐字节副本见 upstream/template-interview/templateInterview.ts）
 *   改了什么：
 *     - TS→JS 完整转写 InterviewState 状态机（getNextField / buildFieldQuestion / getNextQuestion /
 *       isInterviewComplete / advanceInterview / applySkip / extractFieldAnswer / save/load/cancel/complete）。
 *     - 原 normalizeFieldName 会删掉所有非 ASCII 字母导致中文字段碰撞 → 改为 Unicode 字母数字保留的
 *       normalizeFieldId（甲方名称 与 乙方名称 互不碰撞）。
 *     - DB 持久化换为 docs.db 同库表 template_interviews，并关联 threadId / templateId / templateRevision。
 *     - 新增 resumeInterview（取消后保留已收字段可恢复）与完成时必填缺失校验＋幂等单 documentId 创建。
 *     - 新增 K0270/M022 模板学习字段识别候选与确认校验（不改 learnFromDocx 既有路径）：
 *       超 30k 字符提示未覆盖与分批；非 JSON 拒绝；fields 非数组拒绝；无 confirm=true 不写入模板库。
 */
const nowIso = () => new Date().toISOString()

function interviewError(message, status = 400, code = 'interview_error', extra = undefined) {
  const err = new Error(message)
  err.docsStatus = status
  err.code = code
  if (extra) err.extra = extra
  return err
}

/**
 * Unicode 安全字段键归一（替代 DocContext 原仅保留 [a-z0-9] 的 normalizeFieldName，防止中文字段碰撞）。
 * @param {string} value
 * @returns {string}
 */
export function normalizeFieldId(value) {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/[{}]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_]+/gu, '')
}

function hasRequiredValue(state, field) {
  const v = state.collectedValues?.[field.id]
  return typeof v === 'string' && v.trim() !== ''
}

function hasOptionalValueOrSkip(state, field) {
  return Object.prototype.hasOwnProperty.call(state.collectedValues ?? {}, field.id)
}

export function getNextField(state) {
  const fields = Array.isArray(state?.fields) ? state.fields : []
  return (
    fields.find((field) => field.required && !hasRequiredValue(state, field)) ??
    fields.find((field) => !field.required && !hasOptionalValueOrSkip(state, field)) ??
    null
  )
}

export function getMissingRequiredFields(state) {
  const fields = Array.isArray(state?.fields) ? state.fields : []
  return fields
    .filter((field) => field.required && !hasRequiredValue(state, field))
    .map((field) => ({ id: field.id, label: field.label || field.id }))
}

function currentIndexFor(state) {
  const field = getNextField(state)
  return field
    ? state.fields.findIndex((candidate) => candidate.id === field.id)
    : state.fields.length
}

export function buildFieldQuestion(field) {
  const label = field.label || field.id
  const options = Array.isArray(field.options) && field.options.length ? ` 选项：${field.options.join('、')}。` : ''
  const hint = String(field.type || '').toLowerCase() === 'date' ? '（例如 2026-01-01）' : ''
  const optional = field.required ? '（必填）' : '（可选，可输入 skip 跳过）'
  return `请填写「${label}」${hint}${options}${optional}`
}

export function getNextQuestion(state) {
  const field = getNextField(state)
  return field ? buildFieldQuestion(field) : null
}

export function isInterviewComplete(state) {
  return getNextField(state) === null
}

export function advanceInterview(state, fieldId, value) {
  const nextState = {
    ...state,
    collectedValues: {
      ...(state.collectedValues ?? {}),
      [fieldId]: value,
    },
    updatedAt: nowIso(),
  }
  return {
    ...nextState,
    currentFieldIndex: currentIndexFor(nextState),
  }
}

export function applySkip(state) {
  const field = getNextField(state)
  if (!field) return { state, skipped: false, required: false, field: null }
  if (field.required) return { state, skipped: false, required: true, field }
  return {
    state: advanceInterview(state, field.id, ''),
    skipped: true,
    required: false,
    field,
  }
}

export function extractFieldAnswer(state, message, options = {}) {
  const out = {}
  const fieldByName = new Map()
  for (const field of (Array.isArray(state?.fields) ? state.fields : [])) {
    const idKey = normalizeFieldId(field.id)
    const labelKey = normalizeFieldId(field.label || field.id)
    if (idKey) fieldByName.set(idKey, field)
    if (labelKey) fieldByName.set(labelKey, field)
    if (field.placeholder) {
      const phKey = normalizeFieldId(field.placeholder)
      if (phKey) fieldByName.set(phKey, field)
    }
  }

  for (const line of String(message ?? '').split(/\r?\n/)) {
    const match = line.match(/^\s*([^:=：]{1,100})\s*[:=：]\s*(.+?)\s*$/)
    if (!match) continue
    const key = normalizeFieldId(match[1])
    const field = fieldByName.get(key)
    if (field) out[field.id] = match[2].trim()
  }

  const trimmed = String(message ?? '').trim()
  if (Object.keys(out).length === 0 && options.allowCurrentFieldFallback !== false && trimmed) {
    const field = getNextField(state)
    if (field) out[field.id] = trimmed
  }
  return out
}

function normalizeFields(rawFields) {
  if (!Array.isArray(rawFields)) {
    throw interviewError('fields 必须是数组', 400, 'fields_must_be_array')
  }
  const seen = new Set()
  return rawFields.map((raw, idx) => {
    if (!raw || typeof raw !== 'object') {
      throw interviewError(`fields[${idx}] 必须是对象`, 400, 'invalid_field')
    }
    const label = String(raw.label ?? raw.name ?? raw.id ?? `字段${idx + 1}`).trim()
    let id = normalizeFieldId(raw.id ?? raw.name ?? label)
    if (!id) id = `field_${idx + 1}`
    if (seen.has(id)) {
      let suffix = 2
      while (seen.has(`${id}_${suffix}`)) suffix += 1
      id = `${id}_${suffix}`
    }
    seen.add(id)
    return {
      id,
      label,
      type: String(raw.type || 'text'),
      required: raw.required !== false,
      placeholder: raw.placeholder ? String(raw.placeholder) : `{{${label}}}`,
      options: Array.isArray(raw.options) ? raw.options.map(String) : undefined,
    }
  })
}

export const LEARN_MAX_CHARS = 30_000

/**
 * K0270 / M022：模板学习字段识别候选解析与校验（不修改原模板，确认后才落库）。
 */
export function extractTemplateLearnCandidate({ text = '', modelOutput = '', maxChars = LEARN_MAX_CHARS } = {}) {
  const sourceText = String(text ?? '')
  const limit = Number.isInteger(maxChars) && maxChars > 0 ? maxChars : LEARN_MAX_CHARS
  const truncated = sourceText.length > limit
  const uncoveredChars = truncated ? sourceText.length - limit : 0
  const batches = []
  if (truncated) {
    for (let offset = 0; offset < sourceText.length; offset += limit) {
      batches.push({ index: batches.length, start: offset, end: Math.min(offset + limit, sourceText.length) })
    }
  }

  let parsed = null
  if (typeof modelOutput === 'object' && modelOutput !== null) {
    parsed = modelOutput
  } else {
    const raw = String(modelOutput ?? '').trim()
    try {
      parsed = JSON.parse(raw)
    } catch {
      return {
        ok: false,
        canApply: false,
        code: 'non_json_output',
        error: '模型输出不是合法 JSON，未生成可填模板候选',
        truncated,
        uncoveredChars,
        batches,
      }
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      canApply: false,
      code: 'invalid_candidate_object',
      error: '模板学习候选须为 JSON 对象',
      truncated,
      uncoveredChars,
      batches,
    }
  }
  if (!Array.isArray(parsed.fields)) {
    return {
      ok: false,
      canApply: false,
      code: 'fields_must_be_array',
      error: 'fields 必须是数组',
      truncated,
      uncoveredChars,
      batches,
    }
  }

  const normalizedFields = normalizeFields(parsed.fields)
  return {
    ok: true,
    canApply: true,
    requiresConfirmation: true,
    name: typeof parsed.name === 'string' ? parsed.name.trim() : '',
    body: typeof parsed.body === 'string' ? parsed.body : '',
    fields: normalizedFields,
    truncated,
    uncoveredChars,
    batchSuggested: truncated,
    batches,
    warning: truncated ? `源文本超过 ${limit} 字符（未覆盖 ${uncoveredChars} 字符），建议分批学习` : null,
  }
}

function ensureInterviewSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS template_interviews (
      chat_id TEXT PRIMARY KEY,
      template_id TEXT NOT NULL,
      template_revision INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      state_json TEXT NOT NULL,
      created_document_id TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_template_interviews_template ON template_interviews(template_id, status);
  `)
}

function isInterviewState(value) {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof value.chatId === 'string' &&
    typeof value.templateId === 'string' &&
    typeof value.templateName === 'string' &&
    Array.isArray(value.fields) &&
    value.collectedValues &&
    typeof value.collectedValues === 'object'
  )
}

export function createInterviewService({ db, docs } = {}) {
  if (!db) throw new Error('createInterviewService requires db')
  ensureInterviewSchema(db)

  function saveInterviewState(chatId, state) {
    const storedState = { ...state, chatId, updatedAt: nowIso() }
    db.prepare(
      `INSERT INTO template_interviews (chat_id, template_id, template_revision, status, state_json, created_document_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(chat_id) DO UPDATE SET
         template_id = excluded.template_id,
         template_revision = excluded.template_revision,
         status = excluded.status,
         state_json = excluded.state_json,
         created_document_id = excluded.created_document_id,
         updated_at = excluded.updated_at`,
    ).run(
      chatId,
      storedState.templateId,
      Number(storedState.templateRevision ?? 1),
      storedState.status,
      JSON.stringify(storedState),
      storedState.createdDocumentId ?? null,
      storedState.updatedAt,
    )
    return storedState
  }

  function getInterview(chatId) {
    const row = db.prepare('SELECT * FROM template_interviews WHERE chat_id = ?').get(String(chatId ?? ''))
    if (!row) return null
    let state
    try { state = JSON.parse(row.state_json) } catch { return null }
    if (!isInterviewState(state)) return null
    return {
      ...state,
      nextField: getNextField(state),
      nextQuestion: getNextQuestion(state),
      missingRequired: getMissingRequiredFields(state),
      complete: isInterviewComplete(state),
    }
  }

  function loadActiveInterview(chatId) {
    const row = db.prepare('SELECT state_json, status FROM template_interviews WHERE chat_id = ?').get(String(chatId ?? ''))
    if (!row || row.status !== 'active') return null
    try {
      const state = JSON.parse(row.state_json)
      return isInterviewState(state) ? state : null
    } catch {
      return null
    }
  }

  function startInterview({ chatId, templateId, templateName, templateRevision = 1, fields } = {}) {
    const cid = String(chatId ?? '').trim()
    if (!cid) throw interviewError('chatId 不能为空', 400, 'invalid_chat_id')
    let resolvedTemplateId = String(templateId ?? '').trim()
    let resolvedName = String(templateName ?? '').trim()
    let resolvedRevision = Number(templateRevision) || 1
    let resolvedFields = fields

    if (resolvedTemplateId && docs?.getTemplate) {
      try {
        const tpl = docs.getTemplate(resolvedTemplateId)
        if (tpl) {
          resolvedName = resolvedName || tpl.name
          resolvedRevision = Number(tpl.revision ?? resolvedRevision)
          if (!resolvedFields && Array.isArray(tpl.placeholders)) {
            resolvedFields = tpl.placeholders.map((p) => ({
              id: p,
              label: p,
              type: 'text',
              required: true,
              placeholder: `{{${p}}}`,
            }))
          }
        }
      } catch {}
    }
    if (!resolvedTemplateId) resolvedTemplateId = 'manual'
    if (!resolvedName) resolvedName = resolvedTemplateId
    const normalized = normalizeFields(resolvedFields)
    const state = {
      chatId: cid,
      templateId: resolvedTemplateId,
      templateName: resolvedName,
      templateRevision: resolvedRevision,
      fields: normalized,
      collectedValues: {},
      currentFieldIndex: 0,
      status: 'active',
      createdDocumentId: null,
      updatedAt: nowIso(),
    }
    const saved = saveInterviewState(cid, state)
    return {
      ...saved,
      nextField: getNextField(saved),
      nextQuestion: getNextQuestion(saved),
      missingRequired: getMissingRequiredFields(saved),
      complete: isInterviewComplete(saved),
    }
  }

  function answerInterview({ chatId, message, fieldId, value, allowCurrentFieldFallback = true } = {}) {
    const current = loadActiveInterview(chatId)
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
    for (const [fid, val] of Object.entries(updates)) {
      next = advanceInterview(next, fid, val)
    }
    const saved = saveInterviewState(current.chatId, next)
    return {
      ...saved,
      updatedFields: updates,
      nextField: getNextField(saved),
      nextQuestion: getNextQuestion(saved),
      missingRequired: getMissingRequiredFields(saved),
      complete: isInterviewComplete(saved),
    }
  }

  function skipInterview(chatId) {
    const current = loadActiveInterview(chatId)
    if (!current) throw interviewError('未找到进行中的访谈会话', 404, 'interview_not_active')
    const result = applySkip(current)
    if (result.required) {
      throw interviewError(`必填字段「${result.field?.label || result.field?.id}」不能跳过`, 400, 'required_field_cannot_skip', {
        fieldId: result.field?.id,
      })
    }
    const saved = saveInterviewState(current.chatId, result.state)
    return {
      ...saved,
      skipped: result.skipped,
      skippedField: result.field,
      nextField: getNextField(saved),
      nextQuestion: getNextQuestion(saved),
      missingRequired: getMissingRequiredFields(saved),
      complete: isInterviewComplete(saved),
    }
  }

  function cancelInterview(chatId) {
    const current = loadActiveInterview(chatId)
    if (!current) throw interviewError('未找到进行中的访谈会话', 404, 'interview_not_active')
    // 取消保留已收 collectedValues
    const saved = saveInterviewState(current.chatId, {
      ...current,
      status: 'cancelled',
      updatedAt: nowIso(),
    })
    return {
      ...saved,
      preservedCount: Object.keys(saved.collectedValues ?? {}).length,
    }
  }

  function resumeInterview(chatId) {
    const row = db.prepare('SELECT state_json, status FROM template_interviews WHERE chat_id = ?').get(String(chatId ?? ''))
    if (!row) throw interviewError('访谈会话不存在', 404, 'interview_not_found')
    const state = JSON.parse(row.state_json)
    if (state.status === 'completed') return getInterview(chatId)
    const saved = saveInterviewState(state.chatId, { ...state, status: 'active', updatedAt: nowIso() })
    return {
      ...saved,
      nextField: getNextField(saved),
      nextQuestion: getNextQuestion(saved),
      missingRequired: getMissingRequiredFields(saved),
      complete: isInterviewComplete(saved),
    }
  }

  function completeInterview({ chatId, title, kind = '访谈成稿', caseId = '' } = {}) {
    const existing = getInterview(chatId)
    if (!existing) throw interviewError('访谈会话不存在', 404, 'interview_not_found')
    // 幂等：已完成只返回既有 createdDocumentId，不重复创建文档
    if (existing.status === 'completed' && existing.createdDocumentId) {
      return { ...existing, idempotent: true, createdDocumentId: existing.createdDocumentId }
    }
    if (existing.status !== 'active') {
      throw interviewError(`当前状态（${existing.status}）无法完成生成，请先恢复`, 409, 'interview_not_active')
    }
    const missing = getMissingRequiredFields(existing)
    if (missing.length > 0) {
      throw interviewError(
        `仍有必填字段未填写：${missing.map((m) => m.label).join('、')}`,
        400,
        'missing_required_fields',
        { missingRequired: missing },
      )
    }
    if (!docs?.createDocument) {
      throw interviewError('docs.createDocument 未注入', 500, 'docs_unavailable')
    }
    // 使用 templateRevision 关联来源模板（不覆盖原模板）
    const lines = existing.fields.map((f) => `${f.label}：${existing.collectedValues[f.id] ?? ''}`)
    const doc = docs.createDocument({
      title: String(title || `${existing.templateName}（访谈生成）`),
      kind,
      caseId,
      content: lines.join('\n'),
      sourceOf: `${existing.templateId}@r${existing.templateRevision}`,
      artifactRole: 'deliverable',
      externalKey: `interview:${existing.chatId}`,
    })
    const saved = saveInterviewState(existing.chatId, {
      ...existing,
      status: 'completed',
      createdDocumentId: doc.id,
      updatedAt: nowIso(),
    })
    return {
      ...saved,
      idempotent: false,
      createdDocumentId: doc.id,
      document: doc,
      templateRef: { templateId: existing.templateId, revision: existing.templateRevision },
    }
  }

  function confirmLearnTemplate({ candidate, confirm = false, name, kind = '其他', body } = {}) {
    if (confirm !== true) {
      throw interviewError('未显式确认（confirm=true），不会写入或覆盖模板库', 400, 'confirmation_required')
    }
    if (!candidate || candidate.ok !== true || !Array.isArray(candidate.fields)) {
      throw interviewError('无效的模板学习候选，拒绝写入', 400, 'invalid_candidate')
    }
    const tplName = String(name || candidate.name || '').trim()
    if (!tplName) throw interviewError('模板名称不能为空', 400, 'validation_error')
    const tplBody = String(body || candidate.body || candidate.fields.map((f) => `${f.label}：{{${f.label}}}`).join('\n'))
    const created = docs.createTemplate({
      name: tplName,
      kind,
      body: tplBody,
      placeholders: candidate.fields.map((f) => f.label),
      fieldSchema: { fields: candidate.fields },
    })
    return { ok: true, template: created }
  }

  return {
    startInterview,
    getInterview,
    loadActiveInterview,
    answerInterview,
    skipInterview,
    cancelInterview,
    resumeInterview,
    completeInterview,
    extractTemplateLearnCandidate,
    confirmLearnTemplate,
  }
}
