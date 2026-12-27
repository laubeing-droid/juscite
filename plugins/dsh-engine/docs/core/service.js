// Manifest export, review/learn/evidence workers, PPTX storage, and createDocsService assembler.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { buildProjectExportManifest } from '../export-manifest.js'
import { initializeSigningKey } from '../upstream/manifest-signing.js'
import { executeDocsReview } from '../review.js'
import { MAX_BYTES } from '../shared/constants.js'
import { str, nowIso, docsError } from '../shared/utils.js'
import { docsErrorNamed, newDocsId } from './schemas.js'
import { buildZip, extractDocxParagraphs, paragraphsToTemplateBody, resolveDocxSource, safeExportName, sanitizeDispositionFilename } from './zip-docx.js'
import { buildEvidenceList, normalizeEvidenceItem, resolveReviewText, runContractReview } from './review-evidence.js'
import { TEMPLATE_METHODS } from './service-templates.js'
import { DOCUMENT_METHODS } from './service-documents.js'

function parseRevisionSpec(revisionsInput) {
  const revisions = {}
  for (const [id, value] of Object.entries(revisionsInput && typeof revisionsInput === 'object' ? revisionsInput : {})) {
    if (value === 'all' || value === 'current' || value === undefined) { revisions[id] = value === 'current' ? 'current' : 'all'; continue }
    const n = Number(value)
    if (!Number.isSafeInteger(n) || n < 1) throw docsError(`选定 revision 无效: ${id}`, 400)
    revisions[id] = n
  }
  return revisions
}

async function resolveExportSigningKey(keychain) {
  if (!keychain || typeof keychain.get !== 'function' || typeof keychain.set !== 'function') {
    const err = docsError('签名密钥存储通道未接线（keychain 缺失）：不出签名单也不出 unsigned 件', 503)
    err.code = 'signing_key_unavailable'; err.reasonCode = 'signing_key_unavailable'
    throw err
  }
  const seedKey = 'docs.export.signing.seed'
  return initializeSigningKey({ load: async () => await keychain.get(seedKey), save: async (s) => await keychain.set(seedKey, s) })
}

async function exportWithManifest(input = {}) {
  const ids = Array.isArray(input.documentIds) ? input.documentIds : (typeof input.documentIds === 'string' && input.documentIds.trim() ? [input.documentIds] : [])
  if (!ids.length || ids.length > 200) throw docsError('成套导出需要 1–200 个文书 id（documentIds）', 400)
  for (const id of ids) this.getDocument(str(id), { includeDeleted: true })
  const snapshot = new Map()
  const bytesFor = (docId, rev, row) => {
    const key = `${docId}@${rev}`
    if (snapshot.has(key)) return snapshot.get(key)
    const p = row?.attachment_path ?? ''
    let bytes = null
    if (p && existsSync(p)) { try { bytes = readFileSync(p) } catch { bytes = null }; if (bytes && bytes.length > MAX_BYTES) bytes = null }
    snapshot.set(key, bytes)
    return bytes
  }
  const signingKey = input.sign === true ? await resolveExportSigningKey(this._keychain) : null
  const manifest = await buildProjectExportManifest({ db: this._db, documentIds: ids.map(str), revisions: parseRevisionSpec(input.revisions), readBytes: bytesFor, signingKey })
  const files = []
  for (const doc of manifest.documents) {
    for (const ver of doc.versions) {
      const bytes = bytesFor(doc.document_id, ver.revision)
      if (!bytes) continue
      files.push({ name: `${doc.document_id}/r${ver.revision}_${sanitizeDispositionFilename(`${doc.title || doc.document_id}-r${ver.revision}`)}.docx`, data: bytes })
    }
  }
  files.push({ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') })
  const filename = safeExportName(str(input.filename), `成套导出-${manifest.exported_at.slice(0, 19).replace(/[:T]/g, '')}-manifest`, 'zip')
  const sig = manifest.signature
  return { filename, zip: buildZip(files), manifest, publicKeyId: sig && typeof sig === 'object' ? sig.key_id : null, signature: sig }
}

function learnFromDocx(path, meta = {}) {
  const target = resolveDocxSource(path), name = str(meta?.name)
  if (!name) throw docsError('缺少模板名称（name）', 400)
  const paragraphs = extractDocxParagraphs(readFileSync(target))
  const { body, placeholders } = paragraphsToTemplateBody(paragraphs)
  if (!placeholders.length) throw docsError('未从文书中学到可填槽位（无「标签：值」字段行）', 400)
  const template = this.createTemplate({ name, kind: str(meta?.kind) || '其他', body })
  const structure = paragraphs.reduce((acc, n) => {
    if (n.type === 'heading' || n.type === 'field') acc[n.type] += 1
    else if (n.numbered) acc.item += 1
    else acc.text += 1
    return acc
  }, { heading: 0, field: 0, text: 0, item: 0 })
  return { template, source_path: target, paragraphs: paragraphs.length, structure }
}

function contractReview(input = {}) { return { contract: runContractReview(resolveReviewText(input)) } }

function evidenceList(caseName, items, options = {}) {
  if (!Array.isArray(items) || !items.length) throw docsError('证据清单 items 必须是非空数组', 400)
  if (items.length > 500) throw docsError('证据清单一次最多 500 项', 400)
  const result = buildEvidenceList(caseName, items.map(normalizeEvidenceItem), options)
  if (options.variant !== 'catalog') return result
  const catalogBody = '# 证据目录\n\n举证方：{{举证方}}\n案号：{{案号}}\n案由：{{案由}}\n举证期限：{{举证期限}}\n提交日期：{{提交日期}}\n\n{{证据表}}\n\n提交人：{{提交人}}\n'
  const template = options.template_id ? this.getTemplate(options.template_id)
    : this.listTemplates().find((r) => r.name === '证据目录' && r.body === catalogBody) ?? this.createTemplate({ name: '证据目录', kind: '诉讼文书', body: catalogBody })
  const rendered = this.renderTemplate(template.id, {
    举证方: str(options.party) || '待填写', 案号: str(options.case_number) || '待填写', 案由: str(options.cause) || '待填写',
    举证期限: str(options.deadline) || '待核定', 提交日期: str(options.submission_date) || '待填写',
    证据表: result.content.replace(/^# [^\n]+\n\n/, ''), 提交人: str(options.signatory) || '待填写',
  })
  return { ...result, content: rendered.content, missing: rendered.missing }
}

async function docxComments(input = {}, options = {}) {
  const operation = input.operation ?? 'read'
  if (!['write', 'read', 'verify'].includes(operation)) throw docsError('operation 只允许 write/read/verify', 400)
  const payload = { ...input, operation }
  if (operation === 'write') payload.output_path = resolve(this._exportsDir, safeExportName(input.filename, '批注副本', 'docx'))
  return executeDocsReview(payload, options)
}

async function contractCompare(input = {}, options = {}) {
  const result = await executeDocsReview({ ...input, operation: 'compare' }, options)
  if (input.filename) { mkdirSync(this._exportsDir, { recursive: true }); result.path = join(this._exportsDir, safeExportName(input.filename, '合同比对', 'md')); writeFileSync(result.path, result.content, 'utf8') }
  return result
}

async function doclingImport(input = {}, options = {}) { return executeDocsReview({ ...input, operation: 'docling-import' }, { ...options, controlRoot: resolve(this._exportsDir, 'ocr-jobs') }) }
async function doclingSegment(input = {}, options = {}) { return executeDocsReview({ ...input, operation: 'sat-segment' }, { ...options, controlRoot: resolve(this._exportsDir, 'ocr-jobs') }) }

function savePptxSlideDeck(documentId, bytes, meta = {}) {
  const buf = Buffer.isBuffer(bytes) ? bytes : (bytes instanceof Uint8Array ? Buffer.from(bytes) : null)
  if (!buf || !buf.length) throw docsErrorNamed('PPTX 内容为空，拒绝落盘', 400, 'pptx_empty_bytes')
  const title = str(meta.title) || 'Juscite 演示文稿', pptxDir = resolve(this._exportsDir, 'pptx')
  mkdirSync(pptxDir, { recursive: true })
  const versionId = newDocsId('version')
  const safeName = safeExportName(meta.filename || `${title}-${versionId.slice(-8)}`, title, 'pptx')
  const target = resolve(pptxDir, safeName)
  if (!target.startsWith(`${pptxDir}${sep}`)) throw docsErrorNamed('PPTX 输出路径非法（必须位于受控目录内）', 400, 'pptx_path_invalid')
  const sha256 = createHash('sha256').update(buf).digest('hex')
  writeFileSync(target, buf)
  const slideCount = Number(meta.slideCount) || 0
  const doc = str(documentId) ? this.getDocument(str(documentId)) : this.createDocument({
    title, kind: '演示文稿', caseId: str(meta.caseId ?? meta.case_id), content: `[PPTX] ${title}（${slideCount} 页）`, artifact_role: 'deliverable', source_of: 'pptx-generate',
  })
  const nextRevision = Number(doc.revision) + 1, relPath = `pptx/${safeName}`, now = nowIso()
  const note = str(meta.note) || `PPTX 生成（${slideCount} 页${meta.overflow ? '，含长要点拆页提示' : ''}）`
  this._db.prepare('INSERT INTO doc_versions (id, document_id, revision, title, kind, content, display_name, attachment_path, content_sha256, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(versionId, doc.id, nextRevision, title, doc.kind || '演示文稿', `[PPTX] ${title}（${slideCount} 页）`, safeName, relPath, sha256, note, now)
  this._db.prepare('UPDATE documents SET revision = ?, attachment_path = ?, updated_at = ? WHERE id = ?').run(nextRevision, relPath, now, doc.id)
  return {
    ok: true, id: versionId, versionId, documentId: doc.id, revision: nextRevision, title, filename: safeName,
    attachment_path: relPath, bytes: buf.length, sha256, slideCount, overflow: Boolean(meta.overflow),
    warnings: Array.isArray(meta.warnings) ? meta.warnings : [],
    downloadPath: `/api/juscite-docs/pptx/download?id=${encodeURIComponent(versionId)}`, created_at: now,
  }
}

function listPptxSlideDecks(documentId = '') {
  const did = str(documentId)
  const rows = did
    ? this._db.prepare("SELECT id, document_id, revision, title, kind, display_name, attachment_path, content_sha256, note, created_at FROM doc_versions WHERE document_id = ? AND lower(attachment_path) LIKE '%.pptx' ORDER BY created_at DESC, rowid DESC").all(did)
    : this._db.prepare("SELECT id, document_id, revision, title, kind, display_name, attachment_path, content_sha256, note, created_at FROM doc_versions WHERE lower(attachment_path) LIKE '%.pptx' ORDER BY created_at DESC, rowid DESC").all()
  return rows.map((r) => ({ ...r, versionId: r.id, documentId: r.document_id, filename: r.display_name || basename(r.attachment_path || ''), downloadPath: `/api/juscite-docs/pptx/download?id=${encodeURIComponent(r.id)}` }))
}

function readPptxSlideDeck(versionId) {
  const vid = str(versionId); if (!vid) throw docsErrorNamed('缺少 PPTX 版本 id', 400, 'pptx_id_missing')
  const row = this._db.prepare("SELECT id, document_id, revision, title, display_name, attachment_path, content_sha256 FROM doc_versions WHERE id = ? AND lower(attachment_path) LIKE '%.pptx'").get(vid)
  if (!row) throw docsErrorNamed(`PPTX 版本不存在: ${vid}`, 404, 'pptx_not_found')
  const root = resolve(this._exportsDir), target = resolve(root, row.attachment_path)
  if (!target.startsWith(`${root}${sep}`) || !existsSync(target)) throw docsErrorNamed('PPTX 产物文件缺失或路径越界', 404, 'pptx_file_missing')
  return { row, filename: row.display_name || basename(row.attachment_path), bytes: readFileSync(target) }
}

function stats() {
  const count = (sql) => Number(this._db.prepare(sql).get().n)
  return {
    templates: count('SELECT COUNT(*) AS n FROM doc_templates'),
    renders: count('SELECT COUNT(*) AS n FROM doc_renders'),
    documents: count("SELECT COUNT(*) AS n FROM documents WHERE deleted_at = ''"),
    documents_trash: count("SELECT COUNT(*) AS n FROM documents WHERE deleted_at <> ''"),
    versions: count('SELECT COUNT(*) AS n FROM doc_versions'),
  }
}

const EXTRA_METHODS = {
  exportWithManifest, learnFromDocx, contractReview, evidenceList, docxComments,
  contractCompare, doclingImport, doclingSegment, savePptxSlideDeck, listPptxSlideDecks, readPptxSlideDeck, stats,
}

export function createDocsService(db, dbPath, options = {}) {
  const svc = { ...TEMPLATE_METHODS, ...DOCUMENT_METHODS, ...EXTRA_METHODS }
  Object.defineProperties(svc, {
    _db: { value: db, enumerable: false },
    _exportsDir: { value: join(dirname(dbPath), 'exports'), enumerable: false },
    _keychain: { value: options.keychain ?? null, enumerable: false },
  })
  return svc
}
