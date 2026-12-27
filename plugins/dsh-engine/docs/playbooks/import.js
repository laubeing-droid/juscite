// Playbook compilation & import pipeline.
import { fail, nowIso } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'
import { validatePlaybookCompilationWithRetry, PlaybookRequestError } from '../upstream/playbooks.schemas.js'
import { extractPlaybookWordStructure } from '../upstream/playbooks.word.js'
import { piBeginTurn, piWaitTurn, piInterrupt, withCompilationTimeout, playbookCompilationTimeoutMs } from './pi-client.js'

export const INTERRUPTED_IMPORT_ERROR = '导入在完成前停止，请重新导入。'
export const PLAYBOOK_BEING_REPLACED_ERROR = '该规则库正在被替换导入，请等待导入完成。'
export const PLAYBOOK_EDITED_DURING_REPLACEMENT_ERROR = '替换编译期间规则库被编辑过，请重新替换。'
export const MAX_PLAYBOOK_IMPORT_BYTES = 25 * 1024 * 1024
export const PLAYBOOK_IMPORT_GENERIC_FAILURE = '规则库导入失败，请重试。'

export function playbookImportFileType(filename) {
  const extension = filename.toLowerCase().match(/\.(docx|pdf)$/)?.[1]
  return extension === 'docx' || extension === 'pdf' ? extension : null
}

export function playbookImportFailureMessage(stage, error, timeoutMs = playbookCompilationTimeoutMs()) {
  const message = error instanceof Error ? error.message : String(error)
  const name = error instanceof Error ? error.name : ''
  if ((stage === 'compiling' || stage === 'repairing_output') && (name === 'TimeoutError' || /timed?\s*out|aborted due to timeout/i.test(message))) {
    const minutes = Math.max(1, Math.round(timeoutMs / 60_000))
    return `所选模型未在 ${minutes} 分钟内完成。请重试或换一个模型。`
  }
  if (error instanceof PlaybookRequestError) return message
  return PLAYBOOK_IMPORT_GENERIC_FAILURE
}

function compilationPrompt(structure, requestedName) {
  return `Convert the supplied human-authored legal playbook into structured rules. Preserve concepts and sample clauses; do not invent policy. A source marker such as [P4] or [T2R3C1] identifies the exact paragraph or table cell. Every rule and sample clause must cite the relevant sourceRefs.

Rules may contain a standard position, fallback positions, unacceptable positions, guidance, conditions, and escalation actions. A position can be a concept or exact language. Mark sample clause usage as illustrative, preferred, verbatim, accepted, or unacceptable. Use verbatim only when the source clearly requires exact wording. If a clause must be present, set required true. Keep uncertain material in guidance rather than guessing.

The conditions field must always be an array of plain JSON strings, for example ["Applies when annual fees exceed $100,000"]. Never put objects, arrays, numbers, or booleans inside conditions. Express each condition as one readable sentence. Only actions may contain objects, and every action object must contain string fields named scenario and instruction.

Return JSON only with this shape:
{"name":"${requestedName.replace(/["\\]/g, '')}","description":"","representedParty":"","documentTypes":[],"jurisdictions":[],"topics":[{"id":"topic-1","name":"","rules":[{"id":"topic-1-rule-1","name":"","concept":"","scope":"clause|agreement","required":false,"guidance":"","standard":{"name":"Standard","criteria":"","sampleClauses":[{"text":"","usage":"illustrative|preferred|verbatim|accepted|unacceptable","sourceRefs":["P1"]}]}|null,"fallbacks":[],"unacceptable":[],"conditions":[],"actions":[{"scenario":"","instruction":""}],"sourceRefs":["P1"]}]}]}

SOURCE PLAYBOOK:
${structure.text.slice(0, 150_000)}`
}

function compilationRetryPrompt(structure, requestedName, validationError) {
  return `${compilationPrompt(structure, requestedName)}

RETRY REQUIREMENT:
The previous response could not be imported for this reason:
${validationError}

Recompile the source from the beginning. Start the response with { and end it with }. Return one complete JSON object only; do not include analysis, commentary, or Markdown fences.`
}

function publishCompiledPlaybook(db, { replacing, content, documentId, revision, model, principal, startedAt, importId }) {
  const publishedAt = nowIso()
  let playbookId, playbookRevision
  db.exec('SAVEPOINT playbook_publish')
  try {
    if (replacing) {
      const updated = db.prepare('UPDATE playbooks SET name=?, description=?, content_json=?, revision=revision+1, source_document_id=?, source_revision=?, import_model=?, updated_at=? WHERE id=? AND revision=?')
        .run(content.name, content.description, JSON.stringify(content), documentId, revision, model, publishedAt, replacing.id, replacing.revision)
      if (!updated.changes) throw new PlaybookRequestError(PLAYBOOK_EDITED_DURING_REPLACEMENT_ERROR, 409)
      playbookId = replacing.id; playbookRevision = replacing.revision + 1
    } else {
      playbookId = newId(); playbookRevision = 1
      db.prepare(`INSERT INTO playbooks (id, name, description, content_json, kind, visibility, revision, source_document_id, source_revision, import_model, created_by, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(playbookId, content.name, content.description, JSON.stringify(content), 'guide', 'private', 1, documentId, revision, model, principal, startedAt, publishedAt)
    }
    db.prepare('INSERT INTO playbook_rules_version (playbook_id, revision, content_json, source, source_ref, published_at) VALUES (?,?,?,?,?,?)')
      .run(playbookId, playbookRevision, JSON.stringify(content), 'import', importId, publishedAt)
    db.exec('RELEASE playbook_publish')
  } catch (error) {
    db.exec('ROLLBACK TO playbook_publish'); db.exec('RELEASE playbook_publish'); throw error
  }
  return { playbookId, publishedAt }
}

async function runImportCompileStage(store, { importId, name, structure, setStage, signal }) {
  const timeoutMs = playbookCompilationTimeoutMs()
  const compileAttempt = async prompt => {
    const { threadId, turnId } = await piBeginTurn(prompt, `规则库编译：${name}`, signal)
    try {
      return await withCompilationTimeout(piWaitTurn(threadId, turnId, signal), timeoutMs)
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        if (!(await piInterrupt(threadId, turnId, 'guardrail-timeout'))) store.updateImportAttempt(importId, { billing_status: 'UNKNOWN' })
      }
      throw error
    }
  }
  const raw = await compileAttempt(compilationPrompt(structure, name))
  return validatePlaybookCompilationWithRetry({
    raw, structure,
    retry: async validationError => {
      setStage('repairing_output')
      const retried = await compileAttempt(compilationRetryPrompt(structure, name, validationError))
      setStage('validating_output')
      return retried
    },
  })
}

export async function compileImportOp(store, input, exec = {}) {
  const { db, docs, docx } = store
  const documentId = String(input.documentId || '')
  const document = docs.getDocument(documentId)
  if (!document || document.deleted_at) fail('源文书不存在', 404)
  const filename = String(document.title || 'guide.docx')
  if (playbookImportFileType(filename) !== 'docx') fail('规则库导入需要 .docx 指南文件（本环境 PDF 文本层提取链未接入）')
  const revision = input.revision === undefined || input.revision === null || input.revision === '' ? document.revision : Number(input.revision)
  const principal = String(input.principal || 'local')
  const replacingId = input.playbookId ? String(input.playbookId) : null
  let replacing = null
  if (replacingId) {
    const row = store.getRow(replacingId)
    if (!row) fail('要替换的规则库不存在', 404)
    store.assertRole(row, principal, 'editor')
    replacing = store.toPublicPlaybook(row, principal)
  }
  const importId = newId(), startedAt = nowIso(), model = String(input.model || '')
  db.prepare(`INSERT INTO playbook_imports (id, playbook_id, status, stage, error, filename, requested_name, document_id, document_revision, target_revision, model, started_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(importId, replacingId || null, 'running', 'validating_file', '', filename, input.name?.trim() || null, documentId, revision, replacing ? replacing.revision : null, model, startedAt, startedAt)

  let stage = 'validating_file'
  const setStage = next => { stage = next; store.updateImportAttempt(importId, { stage }) }
  try {
    setStage('checking_model')
    const bytes = Buffer.from(docx.open({ documentId, revision }).contentBase64, 'base64')
    if (!bytes.length) fail('指南内容为空')
    if (bytes.length > MAX_PLAYBOOK_IMPORT_BYTES) fail('指南文件过大，无法导入')
    setStage('extracting_text')
    const structure = await extractPlaybookWordStructure(bytes)
    if (!structure.text) fail('指南不含可读文本（可能为扫描件，需先 OCR）')
    if (structure.text.length > 150_000) fail('指南过长，无法一次编译。请拆分为较小的指南后再导入。')
    const name = input.name?.trim() || replacing?.name || filename.replace(/\.docx$/i, '').trim() || 'Imported playbook'
    setStage('compiling')
    const content = await runImportCompileStage(store, { importId, name, structure, setStage, signal: exec.signal })
    setStage('saving_playbook')
    const { playbookId, publishedAt } = publishCompiledPlaybook(db, { replacing, content, documentId, revision, model, principal, startedAt, importId })
    db.prepare("UPDATE playbook_imports SET status='completed', stage='completed', playbook_id=?, completed_at=?, updated_at=? WHERE id=? AND status='running'")
      .run(playbookId, publishedAt, publishedAt, importId)
    return { ok: true, import: store.publicImport(store.importRowOf(importId), new Set()), playbook: store.toPublicPlaybook(store.getRow(playbookId), principal) }
  } catch (error) {
    const stopped = exec.signal?.aborted === true
    const message = stopped ? INTERRUPTED_IMPORT_ERROR : playbookImportFailureMessage(stage, error)
    db.prepare("UPDATE playbook_imports SET status='failed', stage=?, error=?, completed_at=?, updated_at=? WHERE id=? AND status='running'")
      .run(stage, message, nowIso(), nowIso(), importId)
    throw error instanceof PlaybookRequestError && !stopped ? error : Object.assign(new Error(message), { docsStatus: 502, cause: error })
  }
}
