// Matrix preset runner (extract/suggest/refine run, latest, confirm) and column prompt drafting.
import { nowIso, str } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'
import {
  applyOutputLanguage, normalizeMatrixType, validateMatrixOutput,
  locateQuoteInText, extractJsonObjectFromText,
} from './presets.js'
import { resolveModelCatalog, resolveFallbackChain } from './models.js'
import { draftColumnPrompt } from './cell-format.js'

export function documentOf(docs, id) {
  const value = id ? docs.getDocument(String(id)) : undefined
  if (!value || value.deleted_at) throw Object.assign(new Error('文书不存在或已删除'), { code: 'document_not_found', docsStatus: 404 })
  return value
}

export function draftOf(db, documentId, type) {
  const row = db.prepare('SELECT * FROM doc_matrix_drafts WHERE document_id=? AND type=?').get(String(documentId), String(type))
  if (!row) return null
  return {
    documentId: row.document_id, type: row.type, revision: row.revision,
    result: JSON.parse(row.result_json), locators: JSON.parse(row.locators_json || '[]'), updatedAt: row.updated_at,
  }
}

export function recordPresetRun(db, id, patch) {
  const ts = nowIso()
  db.prepare(`INSERT INTO doc_matrix_runs
    (id, document_id, revision, type, preset, status, result_json, error_code, error_message, structured_transport, workflow_id, workflow_revision, config_json, source_manifest_json, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET status=excluded.status, result_json=excluded.result_json,
      error_code=excluded.error_code, error_message=excluded.error_message,
      structured_transport=excluded.structured_transport, updated_at=excluded.updated_at`).run(
    id, patch.documentId ?? '', patch.revision ?? 0, patch.type ?? '', patch.preset ?? '',
    patch.status ?? 'running', patch.resultJson ?? '', patch.errorCode ?? '', patch.errorMessage ?? '',
    patch.transport ?? '', patch.workflowId ?? '', patch.workflowRevision ?? 1, patch.configJson ?? '{}',
    patch.sourceManifestJson ?? '[]', patch.createdAt ?? ts, patch.updatedAt ?? ts)
}

export async function readPresetSource(docx, document, input = {}) {
  if (typeof input.text === 'string' && input.text.trim() !== '') return { text: input.text, paragraphs: input.text.split(/\r?\n/) }
  if (document.attachment_path) {
    const read = await docx.read({ document_id: document.id, revision: document.revision }, {})
    return { text: String(read.text ?? ''), paragraphs: (read.paragraphs ?? []).map(row => String(row?.text ?? '')) }
  }
  const text = String(document.content ?? '')
  return { text, paragraphs: text.split(/\r?\n/) }
}

const isAbortErr = (signal, err) => Boolean(signal?.aborted || err?.code === 'aborted' || err?.name === 'AbortError' || err?.code === 'model_text_aborted')

async function completePresetModel(modelText, { model, messages, preset, allowSchemaFallback, timeoutMs, signal }) {
  try {
    const completion = await modelText.complete({
      model, signal, timeoutMs, messages,
      responseSchema: { strict: true, name: preset.name, schema: preset.schema }, allowSchemaFallback,
    })
    return { ok: true, completion, transport: completion?.structuredOutput?.transport ?? 'native_schema', fallbackReason: completion?.structuredOutput?.fallbackReason }
  } catch (error) {
    if (isAbortErr(signal, error)) return { ok: false, cancelled: true }
    const message = String(error?.message ?? error)
    const unsupported = /structured_output_unavailable|unsupported.*schema|schema.*unsupported/i.test(message) || error?.code === 'structured_output_unavailable'
    if (unsupported && allowSchemaFallback) {
      try {
        const completion = await modelText.complete({ model, signal, timeoutMs, messages })
        return { ok: true, completion, transport: 'json_text', fallbackReason: 'provider_unsupported' }
      } catch (fbErr) {
        if (isAbortErr(signal, fbErr)) return { ok: false, cancelled: true }
        return { ok: false, message: String(fbErr?.message ?? fbErr) }
      }
    }
    return { ok: false, message }
  }
}

function finalizePresetRun({ db, runId, document, type, preset, source, outputLanguage, completion, transport, fallbackReason, previous, createdAt }) {
  const base = { documentId: document.id, revision: document.revision, type, preset: preset.name, transport, createdAt }
  const rawText = String(completion?.text ?? '')
  if (rawText.trim() === '') {
    recordPresetRun(db, runId, { ...base, status: 'failed', errorCode: 'empty_output', errorMessage: '模型输出为空白' })
    return { ok: false, code: 'empty_output', error: '模型输出为空白（未覆盖上次有效稿）', previousDraft: previous }
  }
  const parsed = extractJsonObjectFromText(rawText)
  if (parsed === null) {
    const refusal = /^(i\s+(cannot|can't|am unable)|sorry\b|抱歉|对不起|无法(提供|处理|协助|完成)|我不能)/i.test(rawText.trim())
    const code = refusal ? 'refusal' : 'invalid_json'
    recordPresetRun(db, runId, { ...base, status: 'failed', errorCode: code, errorMessage: rawText.slice(0, 300) })
    return { ok: false, code, error: refusal ? '模型拒绝输出（未覆盖上次有效稿）' : '模型输出不是有效 JSON（未覆盖上次有效稿）', previousDraft: previous }
  }
  const validated = validateMatrixOutput(type, parsed)
  if (!validated.ok) {
    recordPresetRun(db, runId, { ...base, status: 'failed', errorCode: validated.code, errorMessage: validated.error })
    return { ok: false, code: validated.code, error: validated.error, issues: validated.issues, previousDraft: previous }
  }
  const locators = type === 'suggestion'
    ? validated.value.suggestions.map((row, index) => ({ index, ...locateQuoteInText(source.text, row.text_to_replace), sourceRevision: document.revision }))
    : []
  const result = {
    ...validated.value, sourceRevision: document.revision, documentId: document.id, preset: preset.name, type,
    ...(outputLanguage ? {
      output_language: outputLanguage.outputLanguage, language_instruction: outputLanguage.languageInstruction,
      preservation: { ids_untranslated: true, original_refs_original: true, mixed_values_original: true },
    } : {}),
  }
  const updatedAt = nowIso()
  db.prepare(`INSERT INTO doc_matrix_drafts (document_id, type, revision, result_json, locators_json, updated_at)
    VALUES (?,?,?,?,?,?) ON CONFLICT(document_id, type) DO UPDATE SET revision=excluded.revision,
    result_json=excluded.result_json, locators_json=excluded.locators_json, updated_at=excluded.updated_at`)
    .run(document.id, type, document.revision, JSON.stringify(result), JSON.stringify(locators), updatedAt)
  recordPresetRun(db, runId, { ...base, status: 'completed', resultJson: JSON.stringify(result), updatedAt })
  return {
    ok: true, runId, type, preset: preset.name, documentId: document.id, revision: document.revision,
    sourceRevision: document.revision, transport, ...(fallbackReason ? { fallbackReason } : {}),
    ...(outputLanguage ? { output_language: outputLanguage.outputLanguage, language_instruction: outputLanguage.languageInstruction } : {}),
    structuredOutput: { requested: 'strict', transport, ...(fallbackReason ? { fallbackReason } : {}) },
    result, locators, applied: false,
  }
}

export async function runPresetOp({ db, docs, docx, modelText }, input = {}, options = {}) {
  const normalized = normalizeMatrixType(input.type)
  if (!normalized.ok) return { ...normalized }
  const { type, preset } = normalized
  const languageInput = input.outputLanguage !== undefined ? input.outputLanguage : input.output_language
  let outputLanguage
  if (languageInput !== undefined) {
    outputLanguage = applyOutputLanguage({ outputLanguage: languageInput })
    if (!outputLanguage.ok) return { ...outputLanguage }
  }
  const document = documentOf(docs, input.documentId ?? input.document_id)
  const expected = input.revision === undefined || input.revision === null ? document.revision : Number(input.revision)
  if (!Number.isSafeInteger(expected) || expected < 1) return { ok: false, code: 'invalid_revision', error: 'revision 无效' }
  if (expected !== document.revision) {
    return { ok: false, code: 'revision_conflict', error: '文书已有新版本：请重新读取当前版本后再运行（不覆盖旧基线结果）', expectedRevision: expected, currentRevision: document.revision, previousDraft: draftOf(db, document.id, type) }
  }
  const previous = draftOf(db, document.id, type)
  if (typeof modelText?.complete !== 'function') return { ok: false, code: 'model_unavailable', error: '模型通道不可用（modelText.complete 未接线）', previousDraft: previous }
  const runId = newId('matrix'), createdAt = nowIso()
  const base = { documentId: document.id, revision: document.revision, type, preset: preset.name, createdAt }
  recordPresetRun(db, runId, { ...base, status: 'running' })
  let source
  try { source = await readPresetSource(docx, document, input) } catch (error) {
    recordPresetRun(db, runId, { ...base, status: 'failed', errorCode: 'source_unavailable', errorMessage: String(error?.message ?? error) })
    return { ok: false, code: 'source_unavailable', error: `读取文书失败：${String(error?.message ?? error)}`, previousDraft: previous }
  }
  const messages = [
    { role: 'system', content: `${preset.system}${outputLanguage ? `\n${outputLanguage.languageInstruction}` : ''}\nJSON Schema:\n${JSON.stringify(preset.schema)}` },
    { role: 'user', content: JSON.stringify({ document_id: document.id, revision: document.revision, title: document.title, text: source.text }) },
  ]
  const done = await completePresetModel(modelText, {
    model: str(input.model) || 'auto', messages, preset, allowSchemaFallback: input.allowSchemaFallback !== false,
    timeoutMs: input.timeoutMs ?? 90_000, signal: options.signal,
  })
  if (done.cancelled || options.signal?.aborted) {
    recordPresetRun(db, runId, { ...base, status: 'cancelled', errorCode: 'cancelled', errorMessage: '已取消' })
    return { ok: false, code: 'cancelled', error: '已取消（未修改原件，保留上次有效稿）', previousDraft: previous }
  }
  if (!done.ok) {
    recordPresetRun(db, runId, { ...base, status: 'failed', errorCode: 'model_failed', errorMessage: done.message })
    return { ok: false, code: 'model_failed', error: `模型调用失败：${done.message}`, previousDraft: previous }
  }
  return finalizePresetRun({ db, runId, document, type, preset, source, outputLanguage, completion: done.completion, transport: done.transport, fallbackReason: done.fallbackReason, previous, createdAt })
}

export function latestPresetOp({ db, docs }, input = {}) {
  const document = documentOf(docs, input.documentId ?? input.document_id)
  if (input.type !== undefined && input.type !== '') {
    const normalized = normalizeMatrixType(input.type)
    if (!normalized.ok) return { ...normalized }
    return { ok: true, documentId: document.id, revision: document.revision, type: input.type, draft: draftOf(db, document.id, input.type) }
  }
  return {
    ok: true, documentId: document.id, revision: document.revision,
    drafts: { extraction: draftOf(db, document.id, 'extraction'), suggestion: draftOf(db, document.id, 'suggestion'), refinement: draftOf(db, document.id, 'refinement') },
  }
}

async function applyRefinementConfirm({ docs, docx }, { document, draft, expected, input, options }) {
  const refined = String(draft.result?.refined_content ?? '')
  if (refined.trim() === '') return { ok: false, code: 'empty_output', error: '润色草稿为空，未写入' }
  if (!document.attachment_path) {
    const updated = docs.updateDocument(document.id, { content: refined, expected_revision: expected, note: 'AI 润色草稿经用户确认' })
    return { ok: true, type: 'refinement', action: 'applied_refinement', documentId: document.id, previousRevision: document.revision, revision: updated.revision, document: updated, docx_downloadable: Boolean(updated.attachment_path), applied: true }
  }
  const source = await readPresetSource(docx, document, {})
  const oldParagraphs = source.paragraphs, newParagraphs = refined.split(/\r?\n/)
  if (oldParagraphs.length !== newParagraphs.length) return { ok: false, code: 'refinement_not_directly_applicable', error: '润色草稿段落数与原件不一致，无法安全逐段应用；原件未覆盖' }
  const edits = []
  for (let i = 0; i < oldParagraphs.length; i += 1) {
    if (oldParagraphs[i] === newParagraphs[i]) continue
    if (!oldParagraphs[i].trim()) return { ok: false, code: 'refinement_not_directly_applicable', error: `第 ${i + 1} 段原为空段，无法唯一定位；原件未覆盖` }
    const located = locateQuoteInText(source.text, oldParagraphs[i])
    if (located.status !== 'located') return { ok: false, code: 'refinement_not_directly_applicable', error: `第 ${i + 1} 段原文${located.status === 'ambiguous' ? '重复出现' : '未找到'}，不猜位置；原件未覆盖` }
    edits.push({ find: oldParagraphs[i], replace: newParagraphs[i], reason: 'AI 润色草稿经用户确认' })
  }
  if (!edits.length) return { ok: false, code: 'no_change', error: '润色草稿与原文一致，无需升版' }
  const saved = await docx.edit({ document_id: document.id, expected_revision: expected, author: input.author || 'Juscite Agent', edits }, options)
  return {
    ok: true, type: 'refinement', action: 'applied_refinement', documentId: document.id, previousRevision: document.revision,
    revision: saved.revision, status: saved.status, changes: saved.changes, errors: saved.errors,
    docx_downloadable: Boolean(document.attachment_path), applied: saved.status === 'applied' || saved.status === 'partial',
  }
}

export async function confirmPresetOp({ db, docs, docx }, input = {}, options = {}) {
  const normalized = normalizeMatrixType(input.type)
  if (!normalized.ok) return { ...normalized }
  const { type } = normalized
  const document = documentOf(docs, input.documentId ?? input.document_id)
  const draft = draftOf(db, document.id, type)
  if (!draft) return { ok: false, code: 'no_draft', error: '没有可确认的草稿，请先运行 preset' }
  const expected = input.expectedRevision === undefined || input.expectedRevision === null ? document.revision : Number(input.expectedRevision)
  if (!Number.isSafeInteger(expected) || expected !== document.revision) return { ok: false, code: 'revision_conflict', error: '文书已有新版本：过期 revision 的确认被拒绝，未覆盖当前稿', expectedRevision: expected, currentRevision: document.revision }
  if (draft.revision !== document.revision) return { ok: false, code: 'revision_conflict', error: '草稿基于旧版本：请重新运行 preset 后再确认', draftRevision: draft.revision, currentRevision: document.revision }
  if (type === 'extraction') return { ok: false, code: 'not_applicable', error: '提取结果只读，无需应用到原件' }
  if (type === 'refinement') return applyRefinementConfirm({ docs, docx }, { document, draft, expected, input, options })
  const suggestions = draft.result?.suggestions ?? []
  const wanted = input.index === undefined && input.indices === undefined ? suggestions.map((_, i) => i) : (Array.isArray(input.indices) ? input.indices : [input.index])
  if (!Array.isArray(wanted) || !wanted.length) return { ok: false, code: 'selection_required', error: '请选择要应用的建议项' }
  const edits = []
  for (const index of wanted) {
    const row = suggestions[Number(index)]
    if (!row) return { ok: false, code: 'invalid_selection', error: `建议序号不存在：${String(index)}` }
    const locator = (draft.locators ?? [])[Number(index)] ?? locateQuoteInText((await readPresetSource(docx, document, {})).text, row.text_to_replace)
    if (locator.status === 'ambiguous') return { ok: false, code: 'ambiguous_quote', error: `建议 ${Number(index) + 1} 原文重复出现（${locator.occurrences} 处），不猜位置、未写入` }
    if (locator.status !== 'located') return { ok: false, code: 'quote_not_found', error: `建议 ${Number(index) + 1} 的原文锚未找到，未写入` }
    edits.push({ find: row.text_to_replace, replace: row.text_replacement, reason: row.reason || row.title || 'AI 建议（已确认）' })
  }
  if (!document.attachment_path) return { ok: false, code: 'no_docx_attachment', error: '该文书没有可写入原生修订的 DOCX 原件' }
  const saved = await docx.edit({ document_id: document.id, expected_revision: expected, author: input.author || 'Juscite Agent', edits }, options)
  const applied = saved.status === 'applied' || saved.status === 'partial'
  return { ok: applied, type, action: 'applied_suggestions', documentId: document.id, previousRevision: document.revision, revision: saved.revision, status: saved.status, changes: saved.changes, errors: saved.errors, docx_downloadable: Boolean(document.attachment_path), applied }
}

export async function draftColumnPromptOp({ modelText, modelCatalog, taskPreferences }, input = {}, options = {}) {
  const rawModel = str(input?.model)
  const catalog = typeof modelCatalog === 'function' ? modelCatalog() : resolveModelCatalog(process.env)
  let model = rawModel
  if (model !== '' && taskPreferences && typeof taskPreferences.resolve === 'function') {
    const resolved = taskPreferences.resolve({ task: 'review.matrix', explicitModel: rawModel, catalog })
    if (!resolved?.ok) return { ok: false, status: 502, code: resolved?.code || 'model_unavailable', error: resolved?.error || '模型不可用', reason_code: resolved?.code || 'model_unavailable' }
    model = resolved.model
  }
  if (!model) {
    if (taskPreferences && typeof taskPreferences.resolve === 'function') {
      const resolved = taskPreferences.resolve({ task: 'review.matrix', explicitModel: '', catalog })
      if (resolved?.ok) model = resolved.model
      else if (resolved?.code === 'model_removed') return { ok: false, status: 502, code: 'model_unavailable', error: resolved.error, reason_code: 'model_removed' }
    }
    if (!model) {
      const resolved = resolveFallbackChain({ task: 'review.matrix' }, undefined, { catalog, preferences: taskPreferences?.all?.() ?? {} })
      if (resolved?.ok) model = resolved.primary.modelId
    }
  }
  if (!model) return { ok: false, status: 502, code: 'model_unavailable', error: '未配置可用模型，无法起草列提示（未修改列）' }
  const complete = typeof modelText?.complete === 'function' ? modelText.complete.bind(modelText) : undefined
  return draftColumnPrompt({ ...input, model }, { complete, signal: options.signal, timeoutMs: options.timeoutMs })
}
