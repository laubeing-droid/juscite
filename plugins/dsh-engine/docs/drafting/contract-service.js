import { newId } from '../shared/server-utils.js'
import {
  abortPromise, DraftingError, extractJsonObject, makeClient,
  messagePrompt, nowIso, providerFail, record, safeParse, str,
} from './common.js'
import {
  draftSystemPrompt, knownValuesText, normalizeParties, normalizeStance,
  parseKeyClauses, parseStrings, planSystemPrompt, preferencesBlock,
  reviseSystemPrompt, STANCE_SHORTS,
} from './contract-prompts.js'

const DRAFT_COLS = 'id, document_id AS documentId, case_id AS caseId, contract_name AS contractName, contract_type AS contractType, stance, requirement, status, latest_version AS latestVersion, created_at AS createdAt, updated_at AS updatedAt'

function ensureContractTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS doc_contract_drafts (id TEXT PRIMARY KEY, document_id TEXT NOT NULL, case_id TEXT NOT NULL DEFAULT '', contract_name TEXT NOT NULL, contract_type TEXT NOT NULL DEFAULT '', stance TEXT NOT NULL, requirement TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'working', latest_version INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS doc_contract_draft_versions (id TEXT PRIMARY KEY, draft_id TEXT NOT NULL, document_id TEXT NOT NULL, revision INTEGER NOT NULL, version_no INTEGER NOT NULL, source TEXT NOT NULL, based_on_version INTEGER, purpose TEXT NOT NULL DEFAULT '', change_summary TEXT NOT NULL DEFAULT '', is_final INTEGER NOT NULL DEFAULT 0, meta_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS doc_contract_plans (id TEXT PRIMARY KEY, document_id TEXT NOT NULL DEFAULT '', requirement TEXT NOT NULL, stance TEXT NOT NULL, contract_type_hint TEXT NOT NULL DEFAULT '', plan_json TEXT NOT NULL, answers_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS doc_contract_preferences (id TEXT PRIMARY KEY, contract_type TEXT NOT NULL DEFAULT '', topic TEXT NOT NULL DEFAULT '', preference TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'user', created_at TEXT NOT NULL);`)
}

const draftRow = (db, id) => db.prepare(`SELECT ${DRAFT_COLS} FROM doc_contract_drafts WHERE id = ?`).get(str(id))
const prefRow = (db, id) => db.prepare('SELECT id, contract_type AS contractType, topic, preference, source, created_at AS createdAt FROM doc_contract_preferences WHERE id = ?').get(str(id))

function versionRow(db, id) {
  const row = db.prepare('SELECT id, draft_id AS draftId, document_id AS documentId, revision, version_no AS versionNo, source, based_on_version AS basedOnVersion, purpose, change_summary AS changeSummary, is_final AS isFinal, meta_json AS metaJson, created_at AS createdAt FROM doc_contract_draft_versions WHERE id = ?').get(str(id))
  return row ? { ...row, isFinal: Boolean(row.isFinal), meta: safeParse(row.metaJson, {}) } : undefined
}

function planRow(db, id) {
  const row = db.prepare('SELECT id, document_id AS documentId, requirement, stance, contract_type_hint AS contractTypeHint, plan_json AS planJson, answers_json AS answersJson, created_at AS createdAt, updated_at AS updatedAt FROM doc_contract_plans WHERE id = ?').get(str(id))
  return row ? { id: row.id, documentId: row.documentId, requirement: row.requirement, stance: row.stance, contractTypeHint: row.contractTypeHint, plan: safeParse(row.planJson, {}), answers: safeParse(row.answersJson, []), createdAt: row.createdAt, updatedAt: row.updatedAt } : undefined
}

function preferencesFor(db, contractType) {
  const exact = str(contractType)
  if (!exact) return []
  return db.prepare('SELECT id, contract_type AS contractType, topic, preference, source, created_at AS createdAt FROM doc_contract_preferences WHERE contract_type = ? ORDER BY created_at ASC').all(exact)
    .filter((r) => r.contractType.trim() === exact)
}

function withSavepoint(db, name, fn) {
  db.exec(`SAVEPOINT ${name}`)
  try { const res = fn(); db.exec(`RELEASE ${name}`); return res }
  catch (err) { try { db.exec(`ROLLBACK TO ${name}`) } catch {} try { db.exec(`RELEASE ${name}`) } catch {} throw err }
}

function assertEditableDoc(docs, documentId, caseId, expectedInput, conflictMsg) {
  let current
  try { current = docs.getDocument(documentId) } catch { throw new DraftingError('document not found', 'document_not_found', 404) }
  if (!current || current.deleted_at) throw new DraftingError('document not found', 'document_not_found', 404)
  if (caseId && current.case_id && current.case_id !== caseId) throw new DraftingError('case does not own the document', 'case_mismatch', 403)
  if (/\.docx$/i.test(current.attachment_path ?? '')) {
    throw new DraftingError('canonical DOCX cannot be replaced by markdown; use the native DOCX edit/review chain', 'docx_canonical_requires_native_edit', 409)
  }
  const expected = expectedInput !== undefined ? Number(expectedInput) : current.revision
  if (!Number.isSafeInteger(expected) || expected < 1) throw new DraftingError('expectedRevision must be a positive integer', 'expected_revision_required', 400)
  if (Number(current.revision) !== expected) throw new DraftingError(conflictMsg, 'document_revision_changed', 409, { expectedRevision: expected, currentRevision: current.revision })
  return { current, expected }
}

async function callJson(client, prompt, title, model, signal, diagnostics = {}) {
  let result
  try {
    result = await Promise.race([
      client.runTurn({ prompt, title, model, toolPolicy: 'none', memoryPolicy: 'none', signal, timeoutMs: 10 * 60 * 1000 }),
      ...(signal ? [abortPromise(signal)] : []),
    ])
  } catch (error) { throw providerFail(error, diagnostics) }
  try { return { parsed: extractJsonObject(result.text), threadId: result.threadId, turnId: result.turnId, text: result.text } }
  catch (error) {
    throw new DraftingError('model reply is not valid JSON', 'invalid_model_json', 422, { ...diagnostics, threadId: result.threadId, turnId: result.turnId, parse_error: String(error?.message ?? error), raw_excerpt: String(result.text ?? '').slice(0, 300) })
  }
}

async function planContract(c, input = {}, options = {}) {
  const requirement = str(input.requirement)
  if (!requirement) throw new DraftingError('交易需求为空,无法规划起草', 'requirement_required', 400)
  if (requirement.length > 50_000) throw new DraftingError('requirement is too long', 'requirement_too_long', 400)
  const stance = normalizeStance(input.stance), contractTypeHint = str(input.contractTypeHint ?? input.contractType)
  const parties = normalizeParties(input.parties)
  const { parsed, threadId, turnId } = await callJson(c.client, messagePrompt([
    { role: 'system', content: planSystemPrompt(stance, contractTypeHint, parties) },
    { role: 'user', content: `交易需求描述:\n${requirement}` },
  ]), 'Contract draft plan', str(input.model) || undefined, options.signal, { stage: 'plan' })
  if (!record(parsed) || !str(parsed.contract_type)) throw new DraftingError('plan JSON is incomplete: contract_type is required', 'invalid_plan', 422, { threadId, turnId })
  if (!Array.isArray(parsed.structure_outline) && !Array.isArray(parsed.required_info)) throw new DraftingError('plan JSON is incomplete: structure_outline or required_info is required', 'invalid_plan', 422, { threadId, turnId })
  const plan = {
    contract_type: str(parsed.contract_type), transaction_essence: str(parsed.transaction_essence),
    structure_outline: parseStrings(parsed.structure_outline),
    required_info: Array.isArray(parsed.required_info) ? parsed.required_info.filter(record).map((r) => ({ field: str(r.field), why: str(r.why), example: str(r.example), required: r.required === true })).filter((r) => r.field) : [],
    clarifying_questions: parseStrings(parsed.clarifying_questions), notes: str(parsed.notes),
  }
  if (!plan.structure_outline.length && !plan.required_info.length && !plan.clarifying_questions.length) {
    throw new DraftingError('empty plan JSON is not a completed plan', 'invalid_plan', 422, { threadId, turnId })
  }
  const id = newId('plan'), ts = nowIso()
  c.db.prepare("INSERT INTO doc_contract_plans (id, document_id, requirement, stance, contract_type_hint, plan_json, answers_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?)")
    .run(id, str(input.documentId), requirement, stance, contractTypeHint, JSON.stringify(plan), ts, ts)
  return { ok: true, planId: id, plan, stance, stance_label: STANCE_SHORTS[stance], parties, threadId, turnId, requirement }
}

function collectFacts(c, input = {}) {
  const planId = str(input.planId), stored = planId ? planRow(c.db, planId) : undefined
  if (planId && !stored) throw new DraftingError('plan not found', 'plan_not_found', 404)
  const answers = (Array.isArray(input.answers) ? input.answers : []).flatMap((r) => {
    if (!record(r)) return []
    const field = str(r.field ?? r.name), value = typeof r.value === 'string' ? r.value.trim() : typeof r.answer === 'string' ? r.answer.trim() : ''
    return field && value ? [{ field, value, source: 'lawyer_answer' }] : []
  })
  if (!answers.length && !str(input.collectedInfo) && typeof input.answer !== 'string') throw new DraftingError('answers or collectedInfo is required', 'answers_required', 400)
  const collectedInfo = str(input.collectedInfo) || knownValuesText(answers) || str(input.answer)
  const plan = stored?.plan, answeredFields = new Set(answers.map((r) => r.field))
  const missingFields = (plan?.required_info ?? []).filter((r) => r.required && !answeredFields.has(r.field)).map((r) => r.field)
  const merged = [...(stored?.answers ?? []), ...answers.filter((r) => !(stored?.answers ?? []).some((o) => o.field === r.field && o.value === r.value))]
  if (stored) c.db.prepare('UPDATE doc_contract_plans SET answers_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(merged), nowIso(), stored.id)
  return { ok: true, planId: stored?.id ?? null, collectedInfo, known_values: merged, missing_fields: missingFields, unanswered_questions: plan?.clarifying_questions ?? [], plan: plan ?? null }
}

function mergeKnownValues(inputAnswers, storedAnswers) {
  const knownValues = []
  if (Array.isArray(inputAnswers)) {
    for (const r of inputAnswers) {
      if (!record(r)) continue
      const field = str(r.field ?? r.name), value = typeof r.value === 'string' ? r.value.trim() : typeof r.answer === 'string' ? r.answer.trim() : ''
      if (field && value) knownValues.push({ field, value, source: 'lawyer_answer' })
    }
  }
  if (storedAnswers?.length) {
    const seen = new Set(knownValues.map((r) => `${r.field}\u0000${r.value}`))
    for (const r of storedAnswers) if (!seen.has(`${r.field}\u0000${r.value}`)) knownValues.push(r)
  }
  return knownValues
}

function commitGeneratedContract(c, ctx) {
  const { db, docs } = c
  const { input, stored, existingDraft, draftId, caseId, targetDocumentId, contractName, contractTypeResolved, stance, requirement, draftMd, meta, knownValues, preferences, missingInfo, assumptions, risks, keyClauses, threadId, turnId } = ctx
  return withSavepoint(db, 'contract_draft_generate', () => {
    let document, versionNo = 1, basedOnVersion = null, source = 'initial'
    if (targetDocumentId) {
      const { current, expected } = assertEditableDoc(docs, targetDocumentId, caseId, input.expectedRevision, '文书已有新版本（409）：请保留输入并重读当前版本')
      if (existingDraft) {
        basedOnVersion = existingDraft.latestVersion; versionNo = existingDraft.latestVersion + 1; source = 'model'
        db.prepare('UPDATE doc_contract_draft_versions SET is_final = 0 WHERE draft_id = ?').run(draftId)
      }
      try { document = docs.updateDocument(targetDocumentId, { expected_revision: expected, content: draftMd, title: contractName.slice(0, 200), note: `contract-draft:${draftId}` }) }
      catch (err) {
        if (err?.docsStatus === 409) throw new DraftingError('文书已有新版本（409）：请保留输入并重读当前版本', 'document_revision_changed', 409, { expectedRevision: expected, currentRevision: current.revision })
        throw err
      }
    } else {
      document = docs.createDocument({ title: contractName.slice(0, 200), kind: '合同', case_id: caseId, content: draftMd, artifact_role: 'deliverable', source_of: `contract-draft:${draftId}`, deliverable_batch: `contract-${draftId}` })
    }
    const ts = nowIso(), versionId = newId('version')
    if (!existingDraft) {
      db.prepare(`INSERT INTO doc_contract_drafts (id, document_id, case_id, contract_name, contract_type, stance, requirement, status, latest_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'working', 1, ?, ?)`)
        .run(draftId, document.id, caseId || document.case_id || '', contractName, contractTypeResolved, stance, requirement, ts, ts)
    } else {
      db.prepare("UPDATE doc_contract_drafts SET latest_version = ?, status = 'working', updated_at = ? WHERE id = ?").run(versionNo, ts, draftId)
    }
    db.prepare(`INSERT INTO doc_contract_draft_versions (id, draft_id, document_id, revision, version_no, source, based_on_version, purpose, change_summary, is_final, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`)
      .run(versionId, draftId, document.id, document.revision, versionNo, source, basedOnVersion, str(input.purpose) || (source === 'initial' ? '初稿' : '重生成'), '', JSON.stringify(meta), ts)
    if (stored?.id) db.prepare('UPDATE doc_contract_plans SET document_id = ?, updated_at = ? WHERE id = ?').run(document.id, ts, stored.id)
    return {
      ok: true, draft: draftRow(db, draftId), version: versionRow(db, versionId), document,
      plan: stored?.plan ?? null, known_values: knownValues,
      applied_preferences: preferences.map((r) => ({ id: r.id, topic: r.topic, contractType: r.contractType })),
      missing_info: missingInfo, assumptions, risks, key_clauses: keyClauses, threadId, turnId,
    }
  })
}

async function generateContract(c, input = {}, options = {}) {
  const stored = input.planId ? planRow(c.db, str(input.planId)) : undefined
  if (input.planId && !stored) throw new DraftingError('plan not found', 'plan_not_found', 404)
  const requirement = str(input.requirement) || stored?.requirement || ''
  if (!requirement) throw new DraftingError('交易需求为空,无法起草', 'requirement_required', 400)
  const stance = normalizeStance(input.stance ?? stored?.stance)
  const contractType = str(input.contractType ?? input.contractTypeHint ?? stored?.contractTypeHint ?? stored?.plan?.contract_type)
  const parties = normalizeParties(input.parties), knownValues = mergeKnownValues(input.answers, stored?.answers)
  const collectedInfo = str(input.collectedInfo) || knownValuesText(knownValues)
  const preferences = preferencesFor(c.db, contractType)
  const draftId = str(input.draftId) || newId('draft'), existingDraft = input.draftId ? draftRow(c.db, draftId) : undefined
  if (input.draftId && !existingDraft) throw new DraftingError('draft not found', 'draft_not_found', 404)
  const caseId = str(input.caseId) || existingDraft?.caseId || ''
  if (stored?.documentId && input.documentId && stored.documentId !== str(input.documentId)) throw new DraftingError('plan belongs to another document', 'plan_document_mismatch', 409)
  const targetDocumentId = existingDraft?.documentId ?? (str(input.documentId) || stored?.documentId || '')
  if (targetDocumentId) assertEditableDoc(c.docs, targetDocumentId, caseId, input.expectedRevision, '文书已有新版本（409）：请保留输入并重读当前版本')
  const system = draftSystemPrompt(stance, contractType, parties) + preferencesBlock(preferences)
  const user = collectedInfo ? `交易需求描述:\n${requirement}\n\n已采集/补充的信息:\n${collectedInfo}` : `交易需求描述:\n${requirement}`
  const { parsed, threadId, turnId } = await callJson(c.client, messagePrompt([{ role: 'system', content: system }, { role: 'user', content: user }]), 'Contract draft generate', str(input.model) || undefined, options.signal, { stage: 'generate' })
  if (!record(parsed)) throw new DraftingError('draft JSON must be an object', 'invalid_draft', 422, { threadId, turnId })
  const draftMd = typeof parsed.draft_md === 'string' ? parsed.draft_md : ''
  if (!draftMd.trim()) throw new DraftingError('empty draft JSON is not a completed contract', 'invalid_draft', 422, { threadId, turnId })
  const contractName = str(parsed.contract_name) || str(parsed.contract_type) || '合同', contractTypeResolved = str(parsed.contract_type) || contractType
  const missingInfo = parseStrings(parsed.missing_info), keyClauses = parseKeyClauses(parsed.key_clauses)
  const risks = parseStrings(parsed.risks), assumptions = parseStrings(parsed.assumptions)
  if (draftMd.includes('____') && missingInfo.length === 0) throw new DraftingError('draft contains ____ placeholders but missing_info is empty', 'invalid_draft', 422, { threadId, turnId, reason: 'placeholder_missing_info_mismatch' })
  const meta = {
    contract_type: contractTypeResolved, contract_name: contractName, stance, stance_label: STANCE_SHORTS[stance], parties, known_values: knownValues,
    applied_preferences: preferences.map((r) => ({ id: r.id, contractType: r.contractType, topic: r.topic })),
    key_clauses: keyClauses, risks, assumptions, missing_info: missingInfo, requirement, thread_id: threadId, turn_id: turnId,
  }
  return commitGeneratedContract(c, { input, stored, existingDraft, draftId, caseId, targetDocumentId, contractName, contractTypeResolved, stance, requirement, draftMd, meta, knownValues, preferences, missingInfo, assumptions, risks, keyClauses, threadId, turnId })
}

async function reviseDraft(c, input = {}, options = {}) {
  const draftId = str(input.draftId), feedback = str(input.feedback)
  if (!draftId) throw new DraftingError('draftId is required', 'draft_required', 400)
  const existing = draftRow(c.db, draftId)
  if (!existing) throw new DraftingError('draft not found', 'draft_not_found', 404)
  if (!feedback) throw new DraftingError('未填写修订要求', 'feedback_required', 400)
  if (feedback.length > 20_000) throw new DraftingError('feedback is too long', 'feedback_too_long', 400)
  if (!Number.isSafeInteger(input.expectedRevision)) throw new DraftingError('expectedRevision is required for a revision (CAS)', 'expected_revision_required', 400)
  const expectedRevision = Number(input.expectedRevision)
  const { current } = assertEditableDoc(c.docs, existing.documentId, '', expectedRevision, '文书已有新版本（409）：本窗口修订未提交，输入已保留')
  const latestMeta = versionRow(c.db, c.db.prepare('SELECT id FROM doc_contract_draft_versions WHERE draft_id = ? ORDER BY version_no DESC LIMIT 1').get(draftId)?.id)?.meta ?? {}
  const stance = normalizeStance(input.stance ?? existing.stance), parties = normalizeParties(input.parties ?? latestMeta.parties ?? [])
  const preferences = preferencesFor(c.db, existing.contractType || latestMeta.contract_type || '')
  const { parsed, threadId, turnId } = await callJson(c.client, messagePrompt([
    { role: 'system', content: reviseSystemPrompt(stance, parties) + preferencesBlock(preferences) },
    { role: 'user', content: `现有合同草案:\n${String(current.content ?? '').trim()}\n\n本轮修订要求:\n${feedback}` },
  ]), 'Contract draft revise', str(input.model) || undefined, options.signal, { stage: 'revise', draftId })
  if (!record(parsed) || typeof parsed.draft_md !== 'string' || !parsed.draft_md.trim()) throw new DraftingError('empty draft_md is not a completed revision', 'invalid_revise', 422, { threadId, turnId })
  const changeSummary = str(parsed.change_summary)
  return withSavepoint(c.db, 'contract_draft_revise', () => {
    let updated
    try { updated = c.docs.updateDocument(existing.documentId, { expected_revision: expectedRevision, content: parsed.draft_md, note: `合同起草修订：${feedback.slice(0, 60)}` }) }
    catch (err) {
      if (err?.docsStatus === 409) {
        let rev = current.revision
        try { rev = c.docs.getDocument(existing.documentId).revision } catch {}
        throw new DraftingError('文书已有新版本（409）：本窗口修订未提交，输入已保留', 'document_revision_changed', 409, { expectedRevision, currentRevision: rev })
      }
      throw err
    }
    const latest = c.db.prepare('SELECT version_no AS versionNo FROM doc_contract_draft_versions WHERE draft_id = ? ORDER BY version_no DESC LIMIT 1').get(draftId)
    const versionNo = Number(latest?.versionNo ?? existing.latestVersion) + 1, ts = nowIso(), versionId = newId('version')
    c.db.prepare('UPDATE doc_contract_draft_versions SET is_final = 0 WHERE draft_id = ?').run(draftId)
    const versionMeta = { ...latestMeta, stance, stance_label: STANCE_SHORTS[stance], parties, applied_preferences: preferences.map((r) => ({ id: r.id, contractType: r.contractType, topic: r.topic })), change_summary: changeSummary, purpose: str(input.purpose) || '修订', key_clauses: parseKeyClauses(parsed.key_clauses), risks: parseStrings(parsed.risks), thread_id: threadId, turn_id: turnId, feedback }
    c.db.prepare(`INSERT INTO doc_contract_draft_versions (id, draft_id, document_id, revision, version_no, source, based_on_version, purpose, change_summary, is_final, meta_json, created_at) VALUES (?, ?, ?, ?, ?, 'revise', ?, ?, ?, 0, ?, ?)`)
      .run(versionId, draftId, existing.documentId, updated.revision, versionNo, existing.latestVersion, str(input.purpose) || '修订', changeSummary, JSON.stringify(versionMeta), ts)
    c.db.prepare("UPDATE doc_contract_drafts SET latest_version = ?, status = 'working', updated_at = ? WHERE id = ?").run(versionNo, ts, draftId)
    return { ok: true, draft: draftRow(c.db, draftId), version: versionRow(c.db, versionId), document: updated, change_summary: changeSummary, applied_preferences: preferences.map((r) => ({ id: r.id, topic: r.topic, contractType: r.contractType })), threadId, turnId }
  })
}

function markFinal(c, input = {}) {
  const draftId = str(input.draftId), versionId = str(input.versionId)
  if (!draftId) throw new DraftingError('draftId is required', 'draft_required', 400)
  if (!versionId) throw new DraftingError('versionId is required', 'version_required', 400)
  const existing = draftRow(c.db, draftId)
  if (!existing) throw new DraftingError('draft not found', 'draft_not_found', 404)
  const version = versionRow(c.db, versionId)
  if (!version || version.draftId !== existing.id) throw new DraftingError('终稿版本不属于此起草事项', 'version_not_in_draft', 404)
  if (input.documentId && str(input.documentId) !== existing.documentId) throw new DraftingError('version does not belong to this document', 'version_document_mismatch', 409)
  let document
  try { document = c.docs.getDocument(existing.documentId) } catch { throw new DraftingError('document not found', 'document_not_found', 404) }
  if (!document || document.deleted_at) throw new DraftingError('document not found', 'document_not_found', 404)
  const hist = c.db.prepare('SELECT id FROM doc_versions WHERE document_id = ? AND revision = ? LIMIT 1').get(document.id, version.revision)
  if (version.revision !== document.revision && !hist) throw new DraftingError('终稿版本号不属于该 document 的版本链', 'version_not_in_document', 409)
  return withSavepoint(c.db, 'contract_draft_final', () => {
    c.db.prepare('UPDATE doc_contract_draft_versions SET is_final = 0 WHERE draft_id = ?').run(draftId)
    if (c.db.prepare('UPDATE doc_contract_draft_versions SET is_final = 1 WHERE id = ? AND draft_id = ? AND document_id = ?').run(versionId, draftId, existing.documentId).changes !== 1) {
      throw new DraftingError('终稿标记未写入', 'version_mark_failed', 409)
    }
    c.db.prepare("UPDATE doc_contract_drafts SET status = 'final', updated_at = ? WHERE id = ?").run(nowIso(), draftId)
    return { ok: true, draft: draftRow(c.db, draftId), version: versionRow(c.db, versionId), document }
  })
}

function history(c, input = {}) {
  const draftId = str(input.draftId), documentId = str(input.documentId)
  let drafts
  if (draftId) {
    const row = draftRow(c.db, draftId)
    if (!row) throw new DraftingError('draft not found', 'draft_not_found', 404)
    drafts = [row]
  } else if (documentId) drafts = c.db.prepare(`SELECT ${DRAFT_COLS} FROM doc_contract_drafts WHERE document_id = ? ORDER BY created_at DESC`).all(documentId)
  else drafts = c.db.prepare(`SELECT ${DRAFT_COLS} FROM doc_contract_drafts ORDER BY updated_at DESC`).all()
  const result = drafts.map((draft) => {
    const versions = c.db.prepare('SELECT id FROM doc_contract_draft_versions WHERE draft_id = ? ORDER BY version_no ASC').all(draft.id).map((r) => versionRow(c.db, r.id))
    let doc = null
    try { doc = c.docs.getDocument(draft.documentId) ?? null } catch { doc = null }
    const plans = c.db.prepare('SELECT id FROM doc_contract_plans WHERE document_id = ? ORDER BY created_at ASC').all(draft.documentId).map((r) => planRow(c.db, r.id)).filter(Boolean)
    return { draft, versions, plans, document: doc ? { id: doc.id, title: doc.title, revision: doc.revision, case_id: doc.case_id, deleted_at: doc.deleted_at, source_mode: doc.source_mode } : null }
  })
  return { ok: true, ...(draftId ? { draft: result[0]?.draft, versions: result[0]?.versions ?? [], plans: result[0]?.plans ?? [], document: result[0]?.document ?? null } : { items: result }) }
}

export function createContractDraftingService(deps = {}) {
  const { db, docs } = deps
  ensureContractTables(db)
  const c = { db, docs, client: makeClient(deps, 40, 10 * 60 * 1000) }
  return {
    planContract: (input, opts) => planContract(c, input, opts),
    collectFacts: (input) => collectFacts(c, input),
    generateContract: (input, opts) => generateContract(c, input, opts),
    reviseDraft: (input, opts) => reviseDraft(c, input, opts),
    markFinal: (input) => markFinal(c, input),
    history: (input) => history(c, input),
    listPreferences(input = {}) {
      const ct = input.contractType === undefined ? undefined : str(input.contractType)
      const items = db.prepare('SELECT id, contract_type AS contractType, topic, preference, source, created_at AS createdAt FROM doc_contract_preferences ORDER BY contract_type ASC, created_at ASC').all()
        .filter((r) => ct === undefined || r.contractType === ct)
      return { ok: true, items }
    },
    addPreference(input = {}) {
      const pref = str(input.preference)
      if (!pref) throw new DraftingError('preference is required', 'preference_required', 400)
      if (pref.length > 4000) throw new DraftingError('preference is too long', 'preference_too_long', 400)
      const id = newId('pref')
      db.prepare('INSERT INTO doc_contract_preferences (id, contract_type, topic, preference, source, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, str(input.contractType ?? input.contract_type), str(input.topic), pref, str(input.source) || 'user', nowIso())
      return { ok: true, preference: prefRow(db, id) }
    },
    deletePreference(input = {}) {
      const id = str(input.id)
      if (!id) throw new DraftingError('preference id is required', 'preference_id_required', 400)
      return { ok: true, deleted: db.prepare('DELETE FROM doc_contract_preferences WHERE id = ?').run(id).changes, id }
    },
  }
}
