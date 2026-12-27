// P02-W08 交付集合五态状态机、来源冻结、字节校验与预览/正式打包。
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import JSZip from 'jszip'
import { transact } from '../governance.js'
import { MAX_BYTES } from '../shared/constants.js'
import { docsError } from '../shared/utils.js'

export const STATUS = { DRAFT: '草稿', REVIEW: '待复核', RETURNED: '已退回', APPROVED: '已批准', VOID: '已作废' }
const REVIEW_ACTIONS = ['return', 'approve', 'void']
const RENDERER_VERSION = 'docs-deliveries/1'
const MAX_SET_DOCUMENTS = 200
const deliveryError = (msg, status = 400, code = '') => docsError(msg, status, code)
const rawStr = (v, fb = '') => (typeof v === 'string' ? v : fb)

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return JSON.stringify(value) ?? 'null'
  const keys = Object.keys(value).filter(k => value[k] !== undefined).sort()
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
}
export const sha256Json = (v) => createHash('sha256').update(canonicalJson(v), 'utf8').digest('hex')
export const sha256Bytes = (b) => createHash('sha256').update(b).digest('hex')
export const safePart = (name) => (String(name ?? '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || '文书').slice(0, 80)
const csvRow = (cells) => cells.map(c => { const t = c == null ? '' : String(c); return `"${(/^[=+\-@\t]/.test(t) ? "'" + t : t).replaceAll('"', '""')}"` }).join(',')

export function collectSetSource(db, setId, template) {
  if (typeof setId !== 'string' || !setId.trim()) throw deliveryError('缺少交付集合（deliverable_batch）')
  const rows = db.prepare("SELECT id, title, kind, revision, artifact_role, source_of, attachment_path, content FROM documents WHERE deliverable_batch = ? AND deleted_at = '' ORDER BY created_at, rowid").all(setId)
  if (!rows.length) throw deliveryError(`交付集合没有文书: ${setId}`, 404)
  if (rows.length > MAX_SET_DOCUMENTS) throw deliveryError(`交付集合文书数超上限（${rows.length}>${MAX_SET_DOCUMENTS}）`, 400)
  const documents = [], files = new Map()
  for (const row of rows) {
    const declaredFile = rawStr(row.attachment_path) !== ''
    if (declaredFile && !existsSync(row.attachment_path)) throw deliveryError(`文书原件缺失，请补齐后再签发：《${row.title}》`, 400, 'attachment_validation_failed')
    const bytes = declaredFile ? readFileSync(row.attachment_path) : Buffer.from(String(row.content ?? ''), 'utf8')
    if (bytes.length > MAX_BYTES) throw deliveryError(`文书超出打包上限（${row.title}）`, 400)
    documents.push({ id: row.id, title: row.title, kind: row.kind ?? '', revision: Number(row.revision ?? 1), artifact_role: row.artifact_role ?? 'unknown', source_of: row.source_of ?? '', has_file: declaredFile, content_sha: sha256Bytes(bytes), bytes: bytes.length })
    files.set(row.id, declaredFile ? { path: resolve(row.attachment_path) } : { text: String(row.content ?? '') })
  }
  const source = { renderer_version: RENDERER_VERSION, set_id: setId, template: { name: rawStr(template), blocks: ['清单.csv', '说明.md'] }, documents, counts: { documents: documents.length, files: documents.filter(i => i.has_file).length, text_only: documents.filter(i => !i.has_file).length } }
  return { source, files, sourceHash: sha256Json(source) }
}

export const currentSourceHash = (db, setId, template) => collectSetSource(db, setId, template).sourceHash

export function freezeDeliveryBody(env, source, files, { setId, deliveryId, seq, actor, sourceHash }) {
  const { db, deliveriesRoot, relativeToExportRoot, now } = env
  const directory = join(deliveriesRoot(), `${setId}--${deliveryId}-${seq}-${randomUUID().slice(0, 8)}`), temporary = directory + '.writing'
  const blocks = [], attachments = []
  let body
  try {
    mkdirSync(temporary, { recursive: true })
    const manifestRows = [['文件名', '类型', '版本', '字节摘要', '角色', '来源引用']]
    let index = 0
    for (const doc of source.documents) {
      index += 1
      const mat = files.get(doc.id) ?? {}
      const bytes = doc.has_file ? readFileSync(mat.path) : Buffer.from(String(mat.text ?? ''), 'utf8')
      const name = `${String(index).padStart(3, '0')}-${safePart(doc.title)}${doc.has_file ? '.bin' : '.md'}`
      writeFileSync(join(temporary, name), bytes, { flag: 'wx' })
      if (doc.has_file) attachments.push({ document_id: doc.id, title: doc.title, archive_name: name, size: bytes.length, sha256: sha256Bytes(bytes) })
      else blocks.push({ type: 'document_text', title: doc.title, archive_name: name, size: bytes.length, sha256: sha256Bytes(bytes) })
      manifestRows.push([doc.title, doc.kind, `r${doc.revision}`, doc.content_sha, doc.artifact_role, doc.source_of || ''])
    }
    const catalog = '\ufeff' + manifestRows.map(csvRow).join('\r\n') + '\r\n', catalogName = '001-清单.csv'
    writeFileSync(join(temporary, catalogName), catalog, { flag: 'wx' })
    blocks.unshift({ type: 'catalog_csv', title: '交付清单', archive_name: catalogName, size: Buffer.byteLength(catalog), sha256: sha256Bytes(Buffer.from(catalog, 'utf8')) })
    body = { blocks, attachments }
    writeFileSync(join(temporary, 'body.json'), JSON.stringify(body, null, 2) + '\n', { flag: 'wx' })
    renameSync(temporary, directory)
  } catch (error) { try { rmSync(temporary, { recursive: true, force: true }) } catch {} throw error }
  const relativeDir = relativeToExportRoot(directory), contentHash = sha256Json(body), versionId = 'delivery-version-' + randomUUID(), frozenSourceHash = sourceHash ?? sha256Json(source)
  db.prepare('INSERT INTO doc_delivery_versions(id, delivery_id, seq, delivery_version, template, renderer_version, source_json, source_hash, content_json, content_hash, artifact_dir, status, frozen_by, frozen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(versionId, deliveryId, seq, 0, source.template.name, source.renderer_version, JSON.stringify(source), frozenSourceHash, JSON.stringify(body), contentHash, relativeDir, 'frozen', actor, now())
  return { id: versionId, seq, artifactDir: relativeDir, contentHash, sourceHash: frozenSourceHash, source, body }
}

export function verifyFrozenBody(resolveArtifactDir, versionRow) {
  let body, source
  try { body = JSON.parse(versionRow.content_json) } catch { throw deliveryError('冻结正文记录损坏，请重新提交复核', 409) }
  if (sha256Json(body) !== versionRow.content_hash) throw deliveryError('冻结正文摘要不一致，请重新提交复核', 409)
  try { source = JSON.parse(versionRow.source_json) } catch { throw deliveryError('冻结来源记录损坏，请重新提交复核', 409) }
  if (sha256Json(source) !== versionRow.source_hash) throw deliveryError('冻结来源摘要不一致，请重新提交复核', 409)
  const directory = resolveArtifactDir(versionRow.artifact_dir)
  for (const e of body.blocks) {
    const p = join(directory, e.archive_name)
    if (!existsSync(p) || !statSync(p).isFile()) throw deliveryError(`冻结正文文件缺失：${e.archive_name}`, 409)
    const b = readFileSync(p)
    if (b.length !== e.size || sha256Bytes(b) !== e.sha256) throw deliveryError(`冻结正文文件已变化：${e.archive_name}`, 409)
  }
  for (const a of body.attachments) {
    const p = join(directory, a.archive_name)
    if (!existsSync(p)) throw deliveryError(`冻结附件缺失：${a.archive_name}`, 409)
    const b = readFileSync(p)
    if (b.length !== a.size || sha256Bytes(b) !== a.sha256) throw deliveryError(`冻结附件内容已变化：${a.archive_name}`, 409)
  }
  return { body, source, directory }
}

function buildManifest(now, { source, finalized, delivery, version, packageFilename }) {
  return {
    generated_at: now(), schema_version: RENDERER_VERSION, renderer_version: source.renderer_version, finalized: Boolean(finalized),
    package_file: packageFilename, set: { id: source.set_id, counts: source.counts }, template: source.template,
    documents: source.documents.map(i => ({ id: i.id, title: i.title, kind: i.kind, revision: i.revision, artifact_role: i.artifact_role, content_hash: i.content_sha, bytes: i.bytes, has_file: i.has_file })),
    report: delivery == null ? null : { id: delivery.id, version: delivery.version, title: delivery.title, status: delivery.status, prepared_by: delivery.prepared_by, reviewed_by: delivery.reviewed_by, approved_by: delivery.approved_by, approved_at: delivery.approved_at, content_hash: delivery.content_hash, source_hash: delivery.source_hash, frozen_version_id: version?.id ?? '', frozen_seq: version?.seq ?? null },
    frozen: version == null ? null : { version_id: version.id, seq: version.seq, content_hash: version.contentHash, source_hash: version.sourceHash, renderer_version: version.renderer_version, frozen_at: version.frozenAt },
  }
}

async function writePackage(deliveriesRoot, stem, manifest, entries) {
  const zip = new JSZip()
  for (const entry of entries) zip.file(entry.name, entry.bytes)
  zip.file('清单.json', JSON.stringify(manifest, null, 2))
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  const target = join(deliveriesRoot(), stem + '.zip')
  writeFileSync(target, bytes, { flag: 'wx' })
  return { path: target, sha256: sha256Bytes(bytes), bytes: bytes.length, filename: stem + '.zip' }
}

function applyDeliveryAction(env, row, deliveryId, action, acting, note) {
  const { db, resolveArtifactDir, recordEvent, now } = env
  if (action === 'submit') {
    if (![STATUS.DRAFT, STATUS.RETURNED].includes(row.status)) throw deliveryError('只有草稿或已退回的交付可以提交复核', 409)
    const seq = Number(db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM doc_delivery_versions WHERE delivery_id = ?').get(deliveryId).next)
    let frozen
    try { const col = collectSetSource(db, row.set_id, row.template); frozen = freezeDeliveryBody(env, col.source, col.files, { setId: row.set_id, deliveryId, seq, actor: acting, sourceHash: col.sourceHash }) }
    catch (e) { throw e instanceof RangeError ? deliveryError(`冻结失败：${e.message}`, 400) : e }
    const changed = db.prepare("UPDATE doc_deliveries SET status='待复核', prepared_by=?, submitted_at=?, updated_at=?, return_reason='', frozen_version_id=?, content_hash=?, source_hash=?, basis_json=?, row_version=row_version+1 WHERE id=? AND status=? AND row_version=?")
      .run(acting, now(), now(), frozen.id, frozen.contentHash, frozen.sourceHash, JSON.stringify(frozen.source.counts ?? {}), deliveryId, row.status, row.row_version)
    if (changed.changes !== 1) throw deliveryError('交付已被其他人修改，请刷新后重试', 409, 'revision_conflict')
    recordEvent(deliveryId, { action: 'submit', actor: acting, from: row.status, to: STATUS.REVIEW })
  } else if (action === 'return') {
    if (row.status !== STATUS.REVIEW) throw deliveryError('只有待复核的交付可以退回', 409)
    db.prepare("UPDATE doc_deliveries SET status='已退回', reviewed_by=?, return_reason=?, updated_at=?, row_version=row_version+1 WHERE id=?").run(acting, String(note).trim(), now(), deliveryId)
    recordEvent(deliveryId, { action: 'return', actor: acting, from: STATUS.REVIEW, to: STATUS.RETURNED, note: String(note).trim() })
  } else if (action === 'approve') {
    if (row.status !== STATUS.REVIEW) throw deliveryError('只有待复核的交付可以批准', 409)
    const vRow = row.frozen_version_id ? db.prepare('SELECT * FROM doc_delivery_versions WHERE id = ?').get(row.frozen_version_id) : undefined
    if (!vRow) throw deliveryError('该交付没有冻结的交付正文，请重新提交复核后再批准', 409)
    verifyFrozenBody(resolveArtifactDir, vRow)
    if (currentSourceHash(db, row.set_id, row.template) !== vRow.source_hash) throw deliveryError('提交复核后集合内文书或模板已变化，请退回并要求重新提交', 409, 'source_changed')
    db.prepare("UPDATE doc_deliveries SET status='已作废', superseded_by=?, updated_at=?, row_version=row_version+1 WHERE set_id=? AND status='已批准' AND id<>?").run(deliveryId, now(), row.set_id, deliveryId)
    const changed = db.prepare("UPDATE doc_deliveries SET status='已批准', reviewed_by=?, approved_by=?, approved_at=?, approved_version_id=?, content_hash=?, source_hash=?, updated_at=?, row_version=row_version+1 WHERE id=? AND status='待复核' AND row_version=?")
      .run(acting, acting, now(), vRow.id, vRow.content_hash, vRow.source_hash, now(), deliveryId, row.row_version)
    if (changed.changes !== 1) throw deliveryError('交付已被其他人处理，请刷新后重试', 409, 'revision_conflict')
    recordEvent(deliveryId, { action: 'approve', actor: acting, from: STATUS.REVIEW, to: STATUS.APPROVED, note })
  } else {
    if (row.status === STATUS.VOID) throw deliveryError('交付已作废', 409)
    db.prepare("UPDATE doc_deliveries SET status='已作废', voided_at=?, updated_at=?, row_version=row_version+1 WHERE id=?").run(now(), now(), deliveryId)
    recordEvent(deliveryId, { action: 'void', actor: acting, from: row.status, to: STATUS.VOID, note })
  }
}

export function doActOnDelivery(env, deliveryId, input = {}) {
  const { db, getRow, payloadOf } = env
  const { action, note = '', actor = '' } = input, expectedRowVersion = input.expectedRowVersion ?? input.expected_row_version
  if (!['submit', ...REVIEW_ACTIONS].includes(action)) throw deliveryError(`不支持的交付动作: ${action}`, 400)
  if (!Number.isSafeInteger(expectedRowVersion) || expectedRowVersion < 1) throw deliveryError('需要 expectedRowVersion（客户端必传，防并发覆盖）', 400, 'invalid_request')
  if (action === 'return' && !String(note ?? '').trim()) throw deliveryError('退回必须填写原因', 400)
  return transact(db, () => {
    const row = getRow(deliveryId)
    if (row.row_version !== expectedRowVersion) throw deliveryError('交付已被其他人处理，请刷新后重试', 409, 'revision_conflict')
    applyDeliveryAction(env, row, deliveryId, action, rawStr(actor), note)
    const updated = getRow(deliveryId)
    try { return payloadOf(updated, currentSourceHash(db, updated.set_id, updated.template)) }
    catch (e) { return { ...payloadOf(updated, ''), stale: true, sourceError: true, sourceErrorReason: e instanceof Error ? e.message : String(e) } }
  })
}

export async function doBuildExportPackage(env, deliveryId, { mode = 'final', template = '', actor = '' } = {}) {
  const { db, getRow, deliveriesRoot, resolveArtifactDir, recordEvent, now } = env
  if (!['preview', 'final'].includes(mode)) throw deliveryError(`不支持的导出模式: ${mode}`, 400)
  const row = getRow(deliveryId), acting = rawStr(actor)
  if (mode === 'preview') {
    const col = collectSetSource(db, row.set_id, template || row.template)
    const entries = col.source.documents.map(d => {
      const m = col.files.get(d.id) ?? {}
      return d.has_file ? { name: `原始文书/${safePart(d.title)}.bin`, bytes: readFileSync(m.path) } : { name: `文书文本/${safePart(d.title)}.md`, bytes: Buffer.from(String(m.text ?? ''), 'utf8') }
    })
    const stem = `${safePart(row.title || row.set_id)}-预览-${now().replace(/[-:T]/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`
    const manifest = buildManifest(now, { source: col.source, finalized: false, delivery: null, version: null, packageFilename: stem + '.zip' })
    const pkg = await writePackage(deliveriesRoot, stem, manifest, entries)
    recordEvent(row.id, { action: 'preview_export', actor: acting, from: row.status, to: row.status, note: pkg.filename })
    db.prepare('INSERT INTO doc_delivery_downloads(id, delivery_id, delivery_version, frozen_version_id, package_sha, filename, finalized, created_at) VALUES (?,?,?,?,?,?,0,?)')
      .run('download-' + randomUUID(), row.id, row.version, '', pkg.sha256, pkg.filename, now())
    return { ...pkg, finalized: false, deliveryId: row.id, manifest }
  }
  if (row.status !== STATUS.APPROVED) throw deliveryError('只有已批准的交付可以出正式包', 409, 'not_approved')
  if (rawStr(template) !== '' && rawStr(template) !== row.template) throw deliveryError('已确认交付的模板不能临时更换（A 模板确认后不能换 B 模板出件）', 409, 'template_locked')
  const vRow = row.approved_version_id ? db.prepare('SELECT * FROM doc_delivery_versions WHERE id = ?').get(row.approved_version_id) : undefined
  if (!vRow) throw deliveryError('该交付批准时没有冻结交付正文，请重新准备并提交复核后批准', 409)
  if (vRow.status !== 'frozen') throw deliveryError('最后一次冻结未完成，不能交付，请重新提交复核', 409)
  const { body, source, directory } = verifyFrozenBody(resolveArtifactDir, vRow)
  const entries = [
    ...body.blocks.map(b => ({ name: b.archive_name, bytes: readFileSync(join(directory, b.archive_name)) })),
    ...body.attachments.map(a => ({ name: `原始文书/${a.title}.bin`, bytes: readFileSync(join(directory, a.archive_name)) })),
  ]
  const stem = `${safePart(row.title || row.set_id)}-正式-${now().replace(/[-:T]/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`
  const frozenInfo = { id: vRow.id, seq: vRow.seq, contentHash: vRow.content_hash, sourceHash: vRow.source_hash, renderer_version: vRow.renderer_version, frozenAt: vRow.frozen_at }
  const manifest = buildManifest(now, { source, finalized: true, delivery: getRow(deliveryId), version: frozenInfo, packageFilename: stem + '.zip' })
  const pkg = await writePackage(deliveriesRoot, stem, manifest, entries)
  return transact(db, () => {
    const cur = getRow(deliveryId)
    if (cur.status !== STATUS.APPROVED || cur.approved_version_id !== vRow.id) throw deliveryError('交付状态或批准版本在导出期间变化，已拒绝本次交付', 409, 'delivery_changed')
    if (currentSourceHash(db, cur.set_id, cur.template) !== vRow.source_hash) throw deliveryError('交付依据集合在导出期间已变化，已拒绝本次交付，请重新复核并批准', 409, 'delivery_changed')
    const downloadId = 'download-' + randomUUID()
    db.prepare('INSERT INTO doc_delivery_downloads(id, delivery_id, delivery_version, frozen_version_id, package_sha, filename, finalized, created_at) VALUES (?,?,?,?,?,?,1,?)')
      .run(downloadId, deliveryId, cur.version, vRow.id, pkg.sha256, pkg.filename, now())
    recordEvent(deliveryId, { action: 'formal_export', actor: acting, from: STATUS.APPROVED, to: STATUS.APPROVED, note: `版本#${vRow.id} 正文摘要 ${vRow.content_hash.slice(0, 16)} 包摘要 ${pkg.sha256.slice(0, 16)} 文件 ${pkg.filename}` })
    return { ...pkg, finalized: true, deliveryId, deliveryVersion: cur.version, frozenVersionId: vRow.id, manifest, downloadId }
  })
}
