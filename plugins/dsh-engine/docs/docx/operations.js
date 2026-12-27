// DOCX write operations: save, lock/unlock, legacy .doc import, copy-template, import, transfer.
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, unlinkSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { documentSkillExecute } from '../tools.js'
import { MAX_BYTES } from '../shared/constants.js'
import { fail, nowIso } from '../shared/utils.js'
import { docFormatOfDocument, officeFormatOf } from './container.js'

function applySaveSideEffects(env, document, previous, input, bound) {
  const { db, event, archiveContentDigest } = env
  archiveContentDigest(document.id, previous.revision)
  const changes = input.changes?.length ? input.changes : [{ author: input.author, status: 'saved', reason: input.note }]
  const changeIds = changes.map(change => event(document, previous.revision, change))
  if (bound) {
    const wanted = new Set(bound.ids.map(String)), boundStatus = bound.action === 'accept' ? 'accepted' : 'rejected'
    for (const row of db.prepare('SELECT seq,change_ids FROM docx_changes WHERE document_id=?').all(document.id)) {
      if (JSON.parse(row.change_ids || '[]').map(String).some(id => wanted.has(id))) {
        db.prepare('UPDATE docx_changes SET status=? WHERE seq=?').run(boundStatus, row.seq)
      }
    }
  }
  let sourceFid
  if (typeof input.sourceFid === 'string' && input.sourceFid.trim() !== '') {
    sourceFid = input.sourceFid.trim()
    const existing = db.prepare('SELECT document_id FROM docx_source_bindings WHERE fid=?').get(sourceFid)
    if (existing && existing.document_id !== document.id) fail(`项目文件（${sourceFid}）已绑定另一文书（${existing.document_id}）：一个项目文件只绑定一份 canonical`, 409)
    if (!existing) db.prepare('INSERT INTO docx_source_bindings (fid, document_id, last_published_revision) VALUES (?,?,NULL)').run(sourceFid, document.id)
  }
  return { changeIds, sourceFid }
}

function doSave(env, input, exec = {}) {
  const { db, docs, filesDir, documentOf, assertNotLocked, decodeBase64, validateByFormat, plainTextFor, writeBlob, transaction, readBytes } = env
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) fail('保存需要读取时的文书版本')
  exec.authorizeWrite?.()
  assertNotLocked(input.documentId)
  const format = docFormatOfDocument(documentOf(input.documentId))
  if (input.expectedFormat !== undefined && input.expectedFormat !== null && input.expectedFormat !== '') {
    const declared = String(input.expectedFormat).toLowerCase().replace(/^\./, '')
    const normalized = declared === 'word' || declared === 'docx' ? 'docx' : declared === 'cell' || declared === 'xlsx' ? 'xlsx' : declared === 'slide' || declared === 'pptx' ? 'pptx' : declared
    if (normalized !== format) throw Object.assign(new Error(`保存格式与文书格式不符：文书为 ${format.toUpperCase()}，收到 ${declared.toUpperCase()}；拒绝写错格式 canonical`), { docsStatus: 409, code: 'office_format_mismatch' })
  }
  const bytes = validateByFormat(decodeBase64(input.contentBase64, format.toUpperCase()), format)
  const plain = plainTextFor(bytes, format), path = writeBlob(bytes, '.' + format)
  if (exec.signal?.aborted) { unlinkSync(path); fail('保存已取消（未写入任何内容）', 499) }
  const bound = input.boundDecision && typeof input.boundDecision === 'object' ? input.boundDecision : null
  if (bound && (!['accept', 'reject'].includes(bound.action) || !Array.isArray(bound.ids) || !bound.ids.length)) fail('boundDecision 需要 ids 与 accept/reject 动作')
  try {
    return transaction(() => {
      let previous = documentOf(input.documentId)
      if (previous.revision !== input.expectedRevision) fail('文书已有新版本；当前编辑已保留，请重新读取或另存', 409)
      if (previous.attachment_path && !resolve(previous.attachment_path).startsWith(resolve(filesDir) + sep)) {
        const captured = writeBlob(readBytes(previous), '.' + docFormatOfDocument(previous))
        db.prepare('UPDATE documents SET attachment_path=? WHERE id=?').run(captured, previous.id)
        previous = documentOf(previous.id)
      }
      const document = docs.updateDocument(previous.id, { attachment_path: path, content: plain, expected_revision: input.expectedRevision, note: input.note || `原${format.toUpperCase()}编辑` })
      const { changeIds, sourceFid } = applySaveSideEffects(env, document, previous, input, bound)
      return { ok: true, document, revision: document.revision, changeIds, ...(sourceFid !== undefined ? { sourceFid } : {}) }
    })
  } catch (error) { unlinkSync(path); throw error }
}

async function doImportLegacyDoc(env, input) {
  const { docs, filesDir, extractDocxParagraphs, plainText, writeBlob, transaction, event, recordRendition } = env
  if (typeof input.contentBase64 !== 'string' || !input.contentBase64 || input.contentBase64.length > Math.ceil(MAX_BYTES / 3) * 4) fail('请选择不超过64MiB的DOC原文件', 413)
  const sourceBytes = Buffer.from(input.contentBase64, 'base64')
  if (!sourceBytes.length || sourceBytes.length > MAX_BYTES || sourceBytes.toString('base64') !== input.contentBase64) fail('DOC文件数据无效')
  const sourcePath = writeBlob(sourceBytes, '.doc'), workingPath = join(filesDir, randomUUID() + '.docx')
  try {
    const outcome = await documentSkillExecute({ kind: 'legacy', operation: 'convert', args: ['--input', sourcePath, '--output', workingPath] }, {})
    if (outcome.output?.status === 'unsupported') {
      if (outcome.output?.detail?.converter_found === false) fail('本机未检测到可用的 LibreOffice（libreoffice_unavailable）：旧 .doc 需先转换为 DOCX 工作副本才能编辑', 503)
      fail(`.doc 本机转换未成功（libreoffice_convert_failed）：${outcome.output?.reason || '请核对文件是否为有效 .doc'}`, 503)
    }
    if (outcome.isError || outcome.output?.status !== 'ok') fail(`.doc 转换未完成：${outcome.output?.error || outcome.output?.reason || 'legacy convert 未产出工作副本'}`, 502)
    const bytes = readFileSync(workingPath)
    if (bytes.length > MAX_BYTES) fail('转换出的DOCX超过64MiB', 413)
    extractDocxParagraphs(bytes)
    let document
    try {
      document = transaction(() => {
        const created = docs.createDocument({ title: basename(input.filename.replaceAll('\\', '/')), content: plainText(bytes), attachment_path: workingPath, case_id: input.caseId || '', kind: '其他' })
        event(created, 0, { status: 'imported', author: '用户' })
        return created
      })
    } catch (error) { unlinkSync(workingPath); throw error }
    recordRendition({ documentId: document.id, revision: document.revision, kind: 'doc-source', status: 'ok', pdfPath: sourcePath, engine: outcome.output?.converter || 'legacy-convert' })
    return { ok: true, document, revision: document.revision, source_path: sourcePath, source_kind: 'doc', converted: true }
  } catch (error) {
    try { unlinkSync(sourcePath) } catch {}
    try { unlinkSync(workingPath) } catch {}
    throw error
  }
}

function doCopyTemplate(env, input) {
  const { docs, filesDir, documentOf, attachmentForRevision, plainText, listRenditions, writeBlob, transaction, event, recordRendition } = env
  const sourceId = String(input.sourceDocId ?? input.sourceDocumentId ?? '').trim()
  if (!sourceId) fail('缺少源文书 id（sourceDocId）')
  const source = documentOf(sourceId)
  const revision = input.revision === undefined || input.revision === null || input.revision === '' ? source.revision : Number(input.revision)
  if (!Number.isSafeInteger(revision) || revision < 1) fail('复制来源版本无效')
  const count = input.count === undefined ? 1 : Number(input.count)
  if (!Number.isSafeInteger(count) || count < 1 || count > 20) fail('复制数量为 1–20 份（count 上限 20）')
  const sourcePath = attachmentForRevision(source, revision, input.includeRenditions === true), sourceBytes = readFileSync(sourcePath)
  if (sourceBytes.length > MAX_BYTES) fail('原件超过64MiB', 413)
  const sourceExt = (sourcePath.match(/\.(docx|doc|pdf|xlsx|pptx)$/i) || ['.docx'])[0].toLowerCase()
  const base = String(input.filename ?? input.newFilename ?? '').trim().replace(/\.(docx|doc|pdf|xlsx|pptx)$/i, '') || `${(source.title || '文书').replace(/\.(docx|doc|pdf|xlsx|pptx)$/i, '')} 副本`
  const provenance = `复制自 ${sourceId}@${revision}`, content = sourceExt === '.docx' ? plainText(sourceBytes) : ''
  const sourceRenditions = input.includeRenditions === true ? listRenditions({ documentId: sourceId }).items.filter(r => r.revision === revision && r.status === 'ok' && /\.pdf$/i.test(r.pdf_path)) : []
  const renditions = {}, created = [], failed = []
  for (let i = 1; i <= count; i += 1) {
    const name = count === 1 ? `${base}${sourceExt}` : `${base}（${i}）${sourceExt}`
    try {
      const path = writeBlob(sourceBytes, sourceExt)
      let document
      try {
        document = transaction(() => {
          const d = docs.createDocument({ title: name, content, attachment_path: path, case_id: input.caseId || source.case_id || '', kind: input.kind || source.kind || '其他', source_of: provenance })
          event(d, 0, { status: 'copied', reason: provenance, author: '用户' })
          return d
        })
      } catch (error) { unlinkSync(path); throw error }
      created.push(document)
      if (input.includeRenditions !== true) continue
      renditions[document.id] = sourceRenditions.map(row => {
        let pdfPath
        try {
          const sp = realpathSync(row.pdf_path), roots = [filesDir, docs.exportRoot()].filter(existsSync).map(r => realpathSync(r) + sep)
          if (!roots.some(r => sp.startsWith(r))) fail('派生件不在受管目录', 403)
          pdfPath = writeBlob(readFileSync(sp), '.pdf')
          recordRendition({ documentId: document.id, revision: document.revision, kind: row.kind, pdfPath, status: 'ok', engine: row.engine })
          return { kind: row.kind, status: 'copied' }
        } catch { if (pdfPath) unlinkSync(pdfPath); return { kind: row.kind, status: 'rendition_skipped' } }
      })
    } catch (error) { failed.push({ filename: name, error: error instanceof Error ? error.message : String(error) }) }
  }
  if (!created.length && failed.length) fail(`复制未完成：${failed[0].error}`)
  return { ok: true, source: { documentId: sourceId, revision }, count: created.length, partial: failed.length > 0, documents: created, failed, ...(input.includeRenditions === true ? { renditions } : {}) }
}

function doMoveDocument({ db, documentOf, transaction, event }, source, documentId, targetCaseId, reason, input) {
  if (input?.expectedRevision !== undefined && input?.expectedRevision !== null && Number(input.expectedRevision) !== Number(source.revision)) {
    throw Object.assign(new Error(`文书已有新版本（预期 r${input.expectedRevision}，当前 r${source.revision}），请重新读取后再移入事项`), { docsStatus: 409, code: 'revision_conflict' })
  }
  if (source.case_id && source.case_id !== targetCaseId) throw Object.assign(new Error(`文书 ${source.id} 已绑定另一事项（${source.case_id}），请使用 copy 模式复制到新事项`), { docsStatus: 409, code: 'doc_bound_to_other_case' })
  if (source.case_id === targetCaseId) return { ok: true, mode: 'move', moved: false, documentId: source.id, document: source, targetCaseId }
  return transaction(() => {
    const fresh = documentOf(documentId)
    if (input?.expectedRevision !== undefined && input?.expectedRevision !== null && Number(input.expectedRevision) !== Number(fresh.revision)) throw Object.assign(new Error('文书版本冲突'), { docsStatus: 409, code: 'revision_conflict' })
    if (fresh.case_id && fresh.case_id !== targetCaseId) throw Object.assign(new Error(`文书 ${fresh.id} 已绑定另一事项（${fresh.case_id}）`), { docsStatus: 409, code: 'doc_bound_to_other_case' })
    db.prepare('UPDATE documents SET case_id=?, updated_at=? WHERE id=?').run(targetCaseId, nowIso(), fresh.id)
    event(fresh, fresh.revision, { status: 'moved', reason: reason || `移入事项 ${targetCaseId}`, author: String(input?.author || '用户') })
    const updated = documentOf(fresh.id)
    return { ok: true, mode: 'move', moved: true, documentId: updated.id, revision: updated.revision, targetCaseId, document: updated }
  })
}

function doTransferDocument(env, input) {
  const { db, docs, documentOf, attachmentForRevision, plainText, writeBlob, listRenditions, recordRendition, transaction, event } = env
  const documentId = String(input?.documentId ?? input?.document_id ?? '').trim()
  const targetCaseId = String(input?.targetCaseId ?? input?.target_case_id ?? '').trim()
  const mode = String(input?.mode || 'move').trim().toLowerCase(), reason = String(input?.reason || '').trim()
  if (!documentId) fail('缺少文书 ID（documentId）', 400)
  if (!targetCaseId) fail('缺少目标事项 ID（targetCaseId）', 400)
  if (!['move', 'copy'].includes(mode)) fail(`不支持的转移模式: ${mode}（仅支持 move / copy）`, 400)
  const source = documentOf(documentId)
  if (mode === 'move') return doMoveDocument(env, source, documentId, targetCaseId, reason, input)
  const revision = input?.revision === undefined || input?.revision === null || input?.revision === '' ? source.revision : Number(input.revision)
  if (!Number.isSafeInteger(revision) || revision < 1) fail('复制来源版本无效', 400)
  const srcPath = attachmentForRevision(source, revision, false), srcBytes = readFileSync(srcPath)
  if (srcBytes.length > MAX_BYTES) fail('原件超过64MiB', 413)
  const srcExt = (srcPath.match(/\.(docx|doc|pdf|xlsx|pptx)$/i) || ['.docx'])[0].toLowerCase(), content = srcExt === '.docx' ? plainText(srcBytes) : ''
  const tempBlobs = []
  let newPdfPath = null, pdfRenditions = []
  try {
    const mainBlob = writeBlob(srcBytes, srcExt); tempBlobs.push(mainBlob)
    if (input?.simulateFailureAfterBlob === true) throw Object.assign(new Error('模拟复制中途失败（断电/写盘异常）'), { docsStatus: 500, code: 'transfer_copy_simulated_failure' })
    pdfRenditions = listRenditions({ documentId: source.id }).items.filter(r => r.revision === revision && r.status === 'ok' && r.pdf_path && existsSync(r.pdf_path))
    if (pdfRenditions.length) { newPdfPath = writeBlob(readFileSync(pdfRenditions[0].pdf_path), '.pdf'); tempBlobs.push(newPdfPath) }
    return transaction(() => {
      const provenance = `复制自 ${source.id}@${revision}`
      const copied = docs.createDocument({ title: String(input?.title || '').trim() || source.title, content, attachment_path: mainBlob, case_id: targetCaseId, kind: input?.kind || source.kind || '其他', artifact_role: source.artifact_role, source_of: provenance })
      db.prepare('UPDATE documents SET source_document=?, source_revision=? WHERE id=?').run(source.id, revision, copied.id)
      if (newPdfPath) recordRendition({ documentId: copied.id, revision: copied.revision, kind: 'pdf', pdfPath: newPdfPath, status: 'ok', engine: pdfRenditions[0].engine || 'copied' })
      event(copied, 0, { status: 'copied', reason: reason || provenance, author: String(input?.author || '用户') })
      const hydrated = documentOf(copied.id)
      return { ok: true, mode: 'copy', documentId: hydrated.id, revision: hydrated.revision, source_document: source.id, source_revision: revision, sourceDocumentId: source.id, sourceRevision: revision, targetCaseId, pdfRenditionCopied: Boolean(newPdfPath), document: hydrated }
    })
  } catch (error) {
    for (const p of tempBlobs) { try { if (existsSync(p)) unlinkSync(p) } catch {} }
    throw error
  }
}

export function createDocxWriteOps(env) {
  const { db, docs, documentOf, lockRowOf, lastLockFlow, lockEvent, decodeBase64, validateByFormat, plainTextFor, writeBlob, transaction, event } = env
  const save = (input, exec) => doSave(env, input, exec)
  const copyTemplate = input => doCopyTemplate(env, input)
  const importDocument = async input => {
    if (input.sourceDocId !== undefined || input.sourceDocumentId !== undefined) return copyTemplate(input)
    const declared = typeof input.filename === 'string' ? officeFormatOf(input.filename) : ''
    if (!declared) fail('请选择 DOCX、DOC、XLSX 或 PPTX 文件')
    if (declared === 'doc') return doImportLegacyDoc(env, input)
    const bytes = validateByFormat(decodeBase64(input.contentBase64, declared.toUpperCase()), declared)
    const path = writeBlob(bytes, '.' + declared)
    try {
      return transaction(() => {
        const document = docs.createDocument({ title: basename(input.filename.replaceAll('\\', '/')), content: plainTextFor(bytes, declared), attachment_path: path, case_id: input.caseId || '', kind: '其他', artifact_role: input.artifactRole, source_of: input.sourceOf, deliverable_batch: input.deliverableBatch })
        event(document, 0, { status: 'imported', author: '用户' })
        return { ok: true, document, revision: document.revision }
      })
    } catch (error) { unlinkSync(path); throw error }
  }
  return {
    save, copyTemplate, importDocument,
    transferDocument: input => doTransferDocument(env, input),
    lockDocument(input) {
      const document = documentOf(input?.documentId ?? input?.document_id), by = String(input?.by ?? '').trim()
      if (!by) fail('锁稿需要操作者（by）')
      const flow = String(input?.flow ?? '').trim(), existing = lockRowOf(document.id)
      if (existing) {
        const lockedFlow = lastLockFlow(document.id)
        fail(flow && lockedFlow && flow !== lockedFlow ? `文书已被 ${existing.locked_by} 按 flow=${lockedFlow} 锁稿：不能按其他 flow（${flow}）重复加锁或改状态` : `文书已被 ${existing.locked_by} 锁稿（${existing.locked_at}）：不能重复加锁`, 409)
      }
      const ts = nowIso()
      db.prepare('INSERT INTO docx_locks (document_id, locked_by, locked_at) VALUES (?,?,?)').run(document.id, by, ts)
      lockEvent(document.id, 'lock', by, input?.reason, flow)
      return { ok: true, document_id: document.id, locked_by: by, locked_at: ts, flow }
    },
    unlockDocument(input) {
      const documentId = String(input?.documentId ?? input?.document_id ?? ''), by = String(input?.by ?? '').trim()
      if (!by) fail('解锁需要操作者（by）')
      const row = lockRowOf(documentId)
      if (!row) fail('该文书没有锁稿记录', 404)
      const lockedFlow = lastLockFlow(documentId), flow = String(input?.flow ?? '').trim()
      if (flow && lockedFlow && flow !== lockedFlow) fail(`锁稿按 flow=${lockedFlow} 登记：拒绝按其他 flow（${flow}）解锁`, 409)
      if (by !== row.locked_by && input?.owner !== true) fail(`只有锁稿作者（${row.locked_by}）或宿主有权者可解锁`, 403)
      db.prepare('DELETE FROM docx_locks WHERE document_id=?').run(documentId)
      lockEvent(documentId, 'unlock', by, input?.reason, lockedFlow)
      return { ok: true, document_id: documentId, unlocked_by: by }
    },
    lockState: documentId => { const row = lockRowOf(String(documentId || '')); return row ? { locked: true, locked_by: row.locked_by, locked_at: row.locked_at, flow: lastLockFlow(row.document_id) } : { locked: false } },
    lockHistory(documentId) {
      const doc = documentOf(documentId)
      return { ok: true, document_id: doc.id, items: db.prepare('SELECT * FROM docx_lock_events WHERE document_id=? ORDER BY seq DESC LIMIT 100').all(doc.id).map(r => ({ seq: r.seq, action: r.action, by: r.by, reason: r.reason, flow: r.flow, created_at: r.created_at })) }
    },
  }
}
