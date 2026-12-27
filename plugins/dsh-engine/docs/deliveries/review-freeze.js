// P03-W52 成套审查交付冻结面（docx_deliveries）+ P09-W06 流水图谱成品登记（doc_ledger_graph_deliveries）。
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { transact } from '../governance.js'
import { readDocxParagraphTexts } from '../upstream/mike/docx-tracked-changes.mjs'
import { docsError } from '../shared/utils.js'
import { safePart, sha256Bytes, sha256Json } from './set-lifecycle.js'
import {
  exportReviewProducts, locateReviewTargets, normalizeReviewHeader, normalizeReviewItems,
  normalizeReviewSets, REVIEW_RENDERER_VERSION,
} from './review-set-export.js'

const deliveryError = (msg, status = 400, code = '') => docsError(msg, status, code)
const rawStr = (v, fb = '') => (typeof v === 'string' ? v : fb)

function reviewPayload(row, stale = null) {
  let state = {}
  try { state = JSON.parse(row.items_json || '{}') } catch {}
  return {
    id: row.id, documentId: row.document_id, documentTitle: state.documentTitle ?? '', revision: row.revision,
    sourceRevision: state.sourceRevision ?? row.revision, status: row.status,
    stale: stale ? true : state.stale === true, staleReason: stale?.reason ?? state.staleReason ?? null,
    sets: state.sets ?? [], items: state.items ?? [], files: state.files ?? [], stripped: state.stripped ?? [],
    sourceHash: state.sourceHash ?? '', artifactDir: state.artifactDir ?? '',
    approvedAt: state.approvedAt ?? null, approvedBy: state.approvedBy ?? '',
    frozenAt: row.frozen_at, verifiedAt: row.verified_at, createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

function reviewStateOf(row) {
  if (row.status === 'draft') throw deliveryError('该交付仍是草稿：冻结未完成（写盘中断），没有可校验/可批准正文', 409, 'not_frozen')
  let state
  try { state = JSON.parse(row.items_json || '') } catch { state = null }
  if (!state || !Array.isArray(state.files) || !state.files.length || !state.artifactDir || !state.basis) {
    throw deliveryError('冻结记录不完整，请重新冻结', 409, 'frozen_state_invalid')
  }
  return state
}

function reviewStaleReason(docx, state, current = {}) {
  try {
    const opened = docx.open({ documentId: state.documentId, revision: state.sourceRevision })
    if (sha256Bytes(Buffer.from(opened.contentBase64, 'base64')) !== state.basis.content_sha) {
      return { field: '材料', code: 'stale_material', reason: `材料《${state.documentTitle}》r${state.sourceRevision} 原件字节已变化（同长换字也不通过），请重新冻结后再批准` }
    }
  } catch (error) { return { field: '材料', code: 'stale_material', reason: `材料原件读取失败：${error instanceof Error ? error.message : String(error)}` } }
  if (current.items !== undefined && sha256Json(normalizeReviewItems(current.items)) !== sha256Json(state.basis.items)) return { field: '所选条目', code: 'stale_items', reason: '所选审查条目已变化（原文引用/处置动作/次序任一不同），请重新冻结后再批准' }
  if (current.sets !== undefined && sha256Json(normalizeReviewSets(current.sets)) !== sha256Json(state.sets)) return { field: '成套集合', code: 'stale_sets', reason: '成套集合（红线/清洁/意见书）已变化，请重新冻结后再批准' }
  if (current.header !== undefined && sha256Json(normalizeReviewHeader(current.header)) !== sha256Json(state.header)) return { field: '模板', code: 'stale_template', reason: '意见书抬头/模板选项已变化，请重新冻结后再批准' }
  return null
}

function collectReviewSource(docx, input = {}) {
  if (!docx || typeof docx.open !== 'function') throw deliveryError('成套审查导出需要 docx 服务（读取固定 revision 原件字节）', 500)
  const documentId = rawStr(input?.documentId ?? input?.document_id)
  if (!documentId) throw deliveryError('缺少文书 id（documentId）')
  const opened = docx.open({ documentId })
  const requested = input?.revision === undefined || input?.revision === null || input?.revision === '' ? undefined : Number(input.revision)
  if (requested !== undefined && requested !== opened.revision) {
    throw deliveryError(`文书已升版（当前 r${opened.revision}，请求 r${requested}）：快照产物引用同 docs 原件固定 revision，拒绝旧版导出（保存 CAS 不覆新稿）`, 409, 'revision_conflict')
  }
  return {
    document: { id: opened.document.id, title: opened.document.title, revision: Number(opened.revision) },
    bytes: Buffer.from(opened.contentBase64, 'base64'),
    items: normalizeReviewItems(input?.items), sets: normalizeReviewSets(input?.sets), header: normalizeReviewHeader(input?.header),
  }
}

const reviewBasis = (c) => ({ renderer_version: REVIEW_RENDERER_VERSION, document: c.document, content_sha: sha256Bytes(c.bytes), sets: c.sets, header: c.header, items: c.items })

async function doFreezeForSubmission(env, input = {}, { signal, actor = '' } = {}) {
  const { db, docx, deliveriesRoot, relativeToExportRoot, now, getReviewRow } = env
  if (signal?.aborted) throw deliveryError('冻结已取消（未写入任何内容）', 499, 'cancelled')
  const collected = collectReviewSource(docx, input), id = 'review-delivery-' + randomUUID(), ts = now()
  transact(db, () => {
    db.prepare("INSERT INTO docx_deliveries(id, document_id, revision, items_json, status, created_at, updated_at) VALUES (?,?,?,?,'draft',?,?)")
      .run(id, collected.document.id, collected.document.revision, JSON.stringify({ documentId: collected.document.id, documentTitle: collected.document.title, sourceRevision: collected.document.revision, sets: collected.sets, header: collected.header, items: collected.items, staleReason: null }), ts, ts)
  })
  const exported = await exportReviewProducts(collected, deliveriesRoot, { signal }), basis = reviewBasis(collected), sourceHash = sha256Json(basis)
  const directory = join(deliveriesRoot(), 'review-sets', `${collected.document.id}-r${collected.document.revision}-${randomUUID().slice(0, 8)}`), temporary = directory + '.writing'
  try {
    mkdirSync(temporary, { recursive: true })
    const files = exported.products.map(p => { writeFileSync(join(temporary, p.filename), p.bytes, { flag: 'wx' }); return { filename: p.filename, kind: p.kind, size: p.bytes.length, sha256: sha256Bytes(p.bytes) } })
    const itemRows = exported.items.map(r => ({ id: r.id, clause: r.clause || r.find, find: r.find, replace: r.replace, action: r.action, status: r.status, reason: r.reason || r.detail, risk: r.risk, paraIndex: r.paraIndex >= 0 ? r.paraIndex : null, range: r.start >= 0 ? [r.start, r.end] : null }))
    const manifest = { renderer_version: REVIEW_RENDERER_VERSION, delivery_id: id, document: collected.document, sourceRevision: exported.sourceRevision, source_hash: sourceHash, files, stripped: exported.stripped, items: itemRows, sets: collected.sets, header: collected.header, frozen_by: actor, frozen_at: now(), legal_assessment: 'not_performed', note: '红线/清洁为派生副本；接受建议与 Word 接受修订分别记录，不表示对方同意或合同已签' }
    writeFileSync(join(temporary, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
    if (signal?.aborted) throw deliveryError('冻结已取消（未写入任何内容）', 499, 'cancelled')
    renameSync(temporary, directory)
    transact(db, () => {
      const state = { documentId: collected.document.id, documentTitle: collected.document.title, sourceRevision: exported.sourceRevision, sets: collected.sets, header: collected.header, basis, sourceHash, files, artifactDir: relativeToExportRoot(directory), stripped: exported.stripped, items: itemRows, opinionCounts: exported.opinionCounts }
      const changed = db.prepare("UPDATE docx_deliveries SET items_json=?, status='frozen', frozen_at=?, updated_at=? WHERE id=? AND status='draft'").run(JSON.stringify(state), now(), now(), id)
      if (changed.changes !== 1) throw deliveryError('交付状态已变化，请刷新后重试', 409, 'revision_conflict')
    })
  } catch (error) { try { rmSync(temporary, { recursive: true, force: true }) } catch {} throw error }
  return reviewPayload(getReviewRow(id))
}

async function doVerifyBody(env, id, { action = 'verify', items, sets, header, actor = '' } = {}) {
  const { db, docx, resolveArtifactDir, now, getReviewRow } = env
  if (!['verify', 'approve'].includes(action)) throw deliveryError(`不支持的校验动作: ${action}`, 400)
  const row = getReviewRow(id), state = reviewStateOf(row), directory = resolveArtifactDir(state.artifactDir), verified = []
  for (const file of state.files) {
    const p = join(directory, file.filename)
    if (!existsSync(p) || !statSync(p).isFile()) throw deliveryError(`冻结产物缺失：${file.filename}`, 409, 'byte_verify_failed')
    const bytes = readFileSync(p)
    if (bytes.length !== file.size || sha256Bytes(bytes) !== file.sha256) throw deliveryError(`冻结产物字节校验不通过（原字节被换，长度相同也不通过）：${file.filename}`, 409, 'byte_verify_failed')
    verified.push({ filename: file.filename, kind: file.kind, size: file.size, sha256: file.sha256 })
  }
  const stale = reviewStaleReason(docx, state, { items, sets, header })
  transact(db, () => {
    const changed = db.prepare("UPDATE docx_deliveries SET verified_at=?, updated_at=? WHERE id=? AND status IN ('frozen','approved')").run(now(), now(), id)
    if (changed.changes !== 1) throw deliveryError('交付状态已变化，请刷新后重试', 409, 'revision_conflict')
  })
  if (action === 'approve') {
    if (stale) throw deliveryError(`批准拒绝（${stale.field}具名陈旧）：${stale.reason}`, 409, stale.code)
    transact(db, () => {
      const changed = db.prepare("UPDATE docx_deliveries SET status='approved', verified_at=?, updated_at=? WHERE id=? AND status IN ('frozen','approved')").run(now(), now(), id)
      if (changed.changes !== 1) throw deliveryError('交付状态已变化，请刷新后重试', 409, 'revision_conflict')
      const nextState = { ...JSON.parse(getReviewRow(id).items_json), approvedAt: now(), approvedBy: actor, approvedHashes: verified, staleReason: null }
      db.prepare('UPDATE docx_deliveries SET items_json=? WHERE id=?').run(JSON.stringify(nextState), id)
    })
    return reviewPayload(getReviewRow(id))
  }
  return { ...reviewPayload(getReviewRow(id), stale), files: verified }
}

async function doBuildFrozenPackage(env, id, { mode = 'final', actor = '' } = {}) {
  const { docx, deliveriesRoot, resolveArtifactDir, now, getReviewRow } = env
  if (!['preview', 'final'].includes(mode)) throw deliveryError(`不支持的打包模式: ${mode}`, 400)
  const row = getReviewRow(id), state = reviewStateOf(row)
  if (mode === 'final' && row.status !== 'approved') throw deliveryError('只有已批准的成套交付可以出正式包（先校验并批准）', 409, 'not_approved')
  const directory = resolveArtifactDir(state.artifactDir), entries = []
  for (const file of state.files) {
    const bytes = readFileSync(join(directory, file.filename))
    if (bytes.length !== file.size || sha256Bytes(bytes) !== file.sha256) throw deliveryError(`冻结产物字节校验不通过：${file.filename}`, 409, 'byte_verify_failed')
    entries.push({ name: file.filename, bytes })
  }
  let liveStale = null
  try {
    const opened = docx.open({ documentId: state.documentId, revision: state.sourceRevision })
    if (sha256Bytes(Buffer.from(opened.contentBase64, 'base64')) !== state.basis.content_sha) liveStale = `批准后材料《${state.documentTitle}》r${state.sourceRevision} 原件字节已变化；本包仍为批准时冻结字节`
  } catch (e) { liveStale = `批准后材料原件读取失败：${e instanceof Error ? e.message : String(e)}` }
  const stem = `${safePart(state.documentTitle || state.documentId)}-成套审查-${mode === 'final' ? '正式' : '复核预览'}-${now().replace(/[-:T]/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`
  const manifest = { renderer_version: REVIEW_RENDERER_VERSION, finalized: mode === 'final', delivery_id: id, document: { id: state.documentId, title: state.documentTitle }, sourceRevision: state.sourceRevision, source_hash: state.sourceHash, files: state.files.map(f => ({ filename: f.filename, kind: f.kind, size: f.size, sha256: f.sha256 })), stripped: state.stripped, live_stale: liveStale, legal_assessment: 'not_performed', exported_by: actor, exported_at: now() }
  const zip = new JSZip()
  for (const entry of entries) zip.file(entry.name, entry.bytes)
  zip.file('清单.json', JSON.stringify(manifest, null, 2))
  const packageBytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), target = join(deliveriesRoot(), stem + '.zip')
  try { writeFileSync(target, packageBytes, { flag: 'wx' }) } catch (e) { if (e?.code === 'EEXIST') throw deliveryError('同名交付包已存在，不覆盖（请重试生成新包）', 409, 'same_name_conflict'); throw e }
  try {
    const reread = await JSZip.loadAsync(packageBytes)
    for (const file of state.files) {
      const eb = await reread.file(file.filename).async('nodebuffer')
      if (!eb || sha256Bytes(eb) !== file.sha256) throw deliveryError(`打包复核不通过：${file.filename}`, 409, 'package_verify_failed')
    }
  } catch (e) { try { unlinkSync(target) } catch {} throw e }
  return { ok: true, filename: stem + '.zip', path: target, sha256: sha256Bytes(packageBytes), bytes: packageBytes.length, finalized: mode === 'final', deliveryId: id, sourceRevision: state.sourceRevision, files: state.files, stale: liveStale, manifest }
}

export function createReviewFreezeOps(env) {
  const { db, docs, docx, deliveriesRoot, now } = env
  const getReviewRow = id => { const r = db.prepare('SELECT * FROM docx_deliveries WHERE id = ?').get(String(id ?? '')); if (!r) throw deliveryError('成套审查交付不存在', 404); return r }
  const fullEnv = { ...env, getReviewRow }
  const getLedgerGraphDelivery = id => {
    const r = db.prepare('SELECT * FROM doc_ledger_graph_deliveries WHERE id = ?').get(String(id ?? ''))
    if (!r) throw deliveryError('流水图谱交付不存在', 404)
    return { id: r.id, type: r.type, title: r.title, sourceRevision: r.source_revision, documentId: r.document_id, artifact: JSON.parse(r.body_json || '{}'), createdAt: r.created_at, createdBy: r.created_by }
  }
  return {
    async collectSource(input = {}) {
      const collected = collectReviewSource(docx, input)
      const resolved = locateReviewTargets((await readDocxParagraphTexts(collected.bytes)).map(t => String(t ?? '')), collected.items)
      const items = resolved.map(r => ({ id: r.id, clause: r.clause || r.find, find: r.find, replace: r.replace, action: r.action, occurrence: r.ordinal || r.occurrence, paraIndex: r.paraIndex >= 0 ? r.paraIndex : null, range: r.start >= 0 ? [r.start, r.end] : null, status: r.status === 'located' ? (r.action === 'apply' ? 'would-apply' : 'would-comment') : r.status, reason: r.reason || r.detail }))
      return { ok: true, document: collected.document, sourceRevision: collected.document.revision, sets: collected.sets, header: collected.header, sourceHash: sha256Json(reviewBasis(collected)), items, counts: { total: items.length, applicable: items.filter(r => r.status.startsWith('would-')).length, notFound: items.filter(r => r.status === 'not-found').length, rejected: items.filter(r => r.status === 'rejected').length } }
    },
    freezeForSubmission: (input, opts) => doFreezeForSubmission(fullEnv, input, opts),
    verifyBody: (id, opts) => doVerifyBody(fullEnv, id, opts),
    buildFrozenPackage: (id, opts) => doBuildFrozenPackage(fullEnv, id, opts),
    exportReviewSet: async (input = {}, { signal } = {}) => exportReviewProducts(collectReviewSource(docx, input), deliveriesRoot, { signal }),
    listReviewDeliveries({ documentId } = {}) {
      const rows = documentId !== undefined && String(documentId) !== ''
        ? db.prepare('SELECT * FROM docx_deliveries WHERE document_id = ? ORDER BY created_at DESC, rowid').all(String(documentId))
        : db.prepare('SELECT * FROM docx_deliveries ORDER BY created_at DESC, rowid').all()
      return rows.map(row => {
        const p = reviewPayload(row)
        if (row.status !== 'draft') {
          try {
            const st = reviewStateOf(row), op = docx.open({ documentId: st.documentId, revision: st.sourceRevision })
            if (sha256Bytes(Buffer.from(op.contentBase64, 'base64')) !== st.basis.content_sha) { p.stale = true; p.staleReason = `材料《${st.documentTitle}》r${st.sourceRevision} 原件字节已变化` }
          } catch (e) { p.stale = true; p.sourceError = e instanceof Error ? e.message : String(e) }
        }
        return p
      })
    },
    registerLedgerGraphDelivery(input = {}) {
      const title = rawStr(input.title).trim() || '流水台账对手方图谱'
      if (title.length > 200) throw deliveryError('交付标题过长', 400)
      const sourceRevision = rawStr(input.sourceRevision ?? input.source_revision), artifacts = input.artifacts ?? {}, id = 'ledger-graph-' + randomUUID(), ts = now()
      const artifactBytes = Buffer.from(JSON.stringify({ schema: 'juscite.ledger-graph/v1', type: 'ledger-graph', id, title, sourceRevision, created_at: ts, artifacts }, null, 2), 'utf8')
      const filename = id + '.json', path = join(deliveriesRoot(), filename)
      writeFileSync(path, artifactBytes, { flag: 'wx' })
      const sha = sha256Bytes(artifactBytes), pointer = { filename, sha256: sha, bytes: artifactBytes.length, path }
      const documentId = typeof docs.createDocument === 'function' ? (docs.createDocument({ title, kind: 'ledger-graph', attachment_path: path, source_of: 'ledger-graph', case_id: rawStr(input.caseId ?? input.case_id), content: JSON.stringify({ type: 'ledger-graph', sourceRevision, artifact: { filename, sha256: sha, bytes: artifactBytes.length } }) })?.id ?? '') : ''
      db.prepare('INSERT INTO doc_ledger_graph_deliveries (id,title,type,source_revision,artifact_filename,artifact_sha256,artifact_bytes,document_id,body_json,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, title, 'ledger-graph', sourceRevision, filename, sha, artifactBytes.length, documentId, JSON.stringify(pointer), rawStr(input.actor), ts)
      return { id, type: 'ledger-graph', title, sourceRevision, documentId, artifact: pointer, createdAt: ts, createdBy: rawStr(input.actor) }
    },
    getLedgerGraphDelivery,
    listLedgerGraphDeliveries: () => db.prepare('SELECT id FROM doc_ledger_graph_deliveries ORDER BY created_at DESC, id').all().map(r => getLedgerGraphDelivery(r.id)),
  }
}
