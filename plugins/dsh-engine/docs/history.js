// P03-W03（A0111）：条款历史 clause-history——只读计算。
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { docsError, fail, parseJsonArray, parseJsonObject } from './shared/utils.js'
import { compareParagraphs, readComparisonParagraphs } from './upstream/ooxml-redline/version-compare.js'
import { readDocxMarkup } from './upstream/ooxml-redline/docx-markup.js'
import { correspondHistoryParagraphs, historyParagraph, resolveHistoryAnchor } from './upstream/ooxml-redline/clause-history.js'

const named = (msg, code, status = 400) => { const e = docsError(msg, status, code); e.reasonCode = code; throw e }
const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex')
const SCOPES = ['body', 'header', 'footer', 'footnote', 'endnote']
const MAX_FILE = 32 * 1024 * 1024
const MAX_COMPARISON_BYTES = 128 * 1024 * 1024
const actor = (name) => (!name || name === 'unknown' ? null : name)

function documentOf(db, id) {
  const value = db.prepare('SELECT id, title, revision, attachment_path, deleted_at FROM documents WHERE id=?').get(String(id || ''))
  if (!value || value.deleted_at) fail('文书不存在或在回收站', 404)
  return value
}

function versionsOf(db, document) {
  const rows = db.prepare("SELECT revision, attachment_path, note, created_at FROM doc_versions WHERE document_id=? AND attachment_path<>''").all(document.id)
  const known = new Set(rows.map((r) => Number(r.revision)))
  if (document.attachment_path && existsSync(document.attachment_path) && !known.has(Number(document.revision))) {
    rows.push({ revision: document.revision, attachment_path: document.attachment_path, note: '', created_at: document.created_at })
  }
  return rows.sort((l, r) => Number(l.revision) - Number(r.revision))
}

function bytesOf(db, document, revision) {
  const row = versionsOf(db, document).find((r) => Number(r.revision) === Number(revision))
  const filePath = row ? row.attachment_path : document.attachment_path
  if (!row && Number(revision) !== Number(document.revision)) named('所选文书版本不存在', 'history_version_missing', 404)
  if (!filePath || !existsSync(filePath)) named('这个历史版本没有对应原件或原件已不存在', 'history_version_damaged', 409)
  const bytes = readFileSync(filePath)
  if (bytes.length > MAX_FILE) named('这个版本超过条款历史的有界比较上限', 'history_large', 413)
  return bytes
}

function linkedReturnsOf(db, documentId) {
  let rows = []
  try { rows = db.prepare('SELECT id, received_revision, base_revision, link FROM docx_exchanges WHERE document_id=? AND received_revision IS NOT NULL').all(documentId) } catch { return [] }
  return rows.flatMap((row) => {
    const artifactId = parseJsonObject(row.link).artifactDocumentId
    if (!artifactId) return []
    const artifact = db.prepare("SELECT id, title, revision, attachment_path, deleted_at FROM documents WHERE id=? AND deleted_at=''").get(artifactId)
    if (!artifact || !artifact.attachment_path || !existsSync(artifact.attachment_path)) return []
    return [{ exchangeId: row.id, document: artifact, baseRevision: row.base_revision ?? null, baseVersionId: row.base_revision ? `${documentId}:${row.base_revision}` : null }]
  })
}

function decisionsFor(db, documentId, revisionIds) {
  if (!revisionIds.size) return []
  const rows = db.prepare("SELECT seq, base_revision, revision, author, status, change_ids, created_at FROM docx_changes WHERE document_id=? AND status IN ('accepted','rejected') ORDER BY seq").all(documentId)
  return rows.flatMap((row) => parseJsonArray(row.change_ids).map(String).filter((id) => revisionIds.has(id)).map((id) => ({
    kind: 'decision', text: '', author: actor(row.author), date: row.created_at,
    decision: row.status === 'accepted' ? 'accept' : 'reject', source: { kind: 'decision', id: `${row.seq}:${id}` },
  })))
}

function historyRecords(documentId, versionId, hash, markup, paragraphs, decisions) {
  const commentIds = new Set(paragraphs.flatMap((p) => p.comments))
  for (let changed = true; changed;) {
    changed = false
    for (const c of markup.comments) if (c.parent !== null && commentIds.has(c.parent) && !commentIds.has(c.id)) { commentIds.add(c.id); changed = true }
  }
  const comments = markup.comments.filter((c) => commentIds.has(c.id) && (!c.detached || (c.parent !== null && commentIds.has(c.parent)))).map((c) => ({
    kind: 'comment', text: c.text, author: actor(c.author), date: c.date, parent: c.parent === null ? null : String(c.parent),
    resolved: c.resolved, source: { versionId, hash, kind: 'comment', id: String(c.id) },
  }))
  const revisions = new Set(paragraphs.flatMap((p) => p.revisions ?? []))
  const changes = markup.revisions.filter((r) => revisions.has(r.id)).map((r) => ({
    kind: r.kind, text: r.text, author: actor(r.author), date: r.date, source: { versionId, hash, kind: 'revision', id: r.id },
  }))
  const events = decisions.filter((d) => revisions.has(String(d.source.id).split(':').pop())).map((d) => ({ ...d, source: { ...d.source, versionId, hash } }))
  return { reasons: [...comments, ...events], changes, reasonStatus: comments.length || events.some((e) => e.decision) ? 'recorded' : 'not-recorded' }
}

const versionMeta = (db, document, revision, hash) => {
  const row = db.prepare('SELECT created_at, note FROM doc_versions WHERE document_id=? AND revision=? ORDER BY created_at DESC LIMIT 1').get(document.id, revision)
  return { id: `${document.id}:${revision}`, number: Number(revision), hash, createdAt: row?.created_at ?? document.created_at, note: row?.note ?? '' }
}

const emptyRound = (version, status, reason, extra = {}) => ({ version, status, reason, paragraphs: [], reasons: [], changes: [], reasonStatus: 'unavailable', ...extra })

async function buildVersionRound(db, document, version, ctx) {
  const revision = Number(version.revision)
  const meta = revision === ctx.anchorRevision ? ctx.anchorMeta : versionMeta(db, document, revision, '')
  if (revision !== ctx.anchorRevision && ctx.comparedBytes + 2 * ctx.anchorBytes.length > MAX_COMPARISON_BYTES) {
    return emptyRound(meta, 'unavailable', '该版本超出有界历史比较工作量，未做对应。')
  }
  try {
    const bytes = bytesOf(db, document, revision), hash = sha256Hex(bytes)
    ctx.comparedBytes += bytes.length
    const own = revision === ctx.anchorRevision ? ctx.inventory : await readComparisonParagraphs(bytes)
    const relation = revision === ctx.anchorRevision ? ctx.selected : correspondHistoryParagraphs(await compareParagraphs(ctx.anchorBytes, bytes), ctx.selected.paragraphs)
    if (relation.status !== 'verified') return emptyRound({ ...meta, hash }, 'unresolved', relation.reason)
    const markup = await readDocxMarkup(bytes)
    const paragraphs = relation.paragraphs.map((p) => own.find((c) => c.anchorId === p.anchorId) ?? p)
    const revIds = new Set(paragraphs.flatMap((p) => p.revisions ?? []))
    return { version: { ...meta, hash }, status: 'verified', evidence: relation.evidence, paragraphs: paragraphs.map(historyParagraph), ...historyRecords(document.id, `${document.id}:${revision}`, hash, markup, paragraphs, decisionsFor(db, document.id, revIds)) }
  } catch (error) {
    return emptyRound(meta, 'unavailable', '该版本无法读取或比较，不主张条款对应。', { detail: error instanceof Error ? error.message : String(error) })
  }
}

async function buildReturnRound(db, document, branch, ctx) {
  const meta = {
    id: `${branch.document.id}:${branch.document.revision}`, number: branch.document.revision, hash: '',
    linkedReturn: { exchangeId: branch.exchangeId, sourceDocumentId: branch.document.id, sourceDocumentName: branch.document.title, targetDocumentId: document.id, baseVersionId: branch.baseVersionId },
  }
  try {
    const bytes = readFileSync(branch.document.attachment_path)
    if (bytes.length > MAX_FILE || ctx.comparedBytes + bytes.length + ctx.anchorBytes.length > MAX_COMPARISON_BYTES) return emptyRound(meta, 'unavailable', '该回稿超出有界历史比较工作量。')
    ctx.comparedBytes += bytes.length + ctx.anchorBytes.length
    const hash = sha256Hex(bytes); meta.hash = hash
    const cmp = await compareParagraphs(ctx.anchorBytes, bytes), strip = (p) => ({ ...p, nativeId: undefined })
    const relation = correspondHistoryParagraphs({ ...cmp, left: cmp.left.map(strip), right: cmp.right.map(strip) }, ctx.selected.paragraphs.map(strip))
    if (relation.status !== 'verified') return emptyRound(meta, 'unresolved', relation.reason)
    const own = await readComparisonParagraphs(bytes)
    const paragraphs = relation.paragraphs.map((p) => own.find((c) => c.anchorId === p.anchorId) ?? p)
    const revIds = new Set(paragraphs.flatMap((p) => p.revisions ?? []))
    const records = historyRecords(branch.document.id, `${branch.document.id}:${branch.document.revision}`, hash, await readDocxMarkup(bytes), paragraphs, decisionsFor(db, branch.document.id, revIds))
    return {
      version: meta, status: 'verified', evidence: relation.evidence, paragraphs: paragraphs.map(historyParagraph), ...records,
      reasons: records.reasons.map((r) => ({ ...r, source: { ...r.source, exchangeId: branch.exchangeId } })),
      changes: records.changes.map((c) => ({ ...c, source: { ...c.source, exchangeId: branch.exchangeId } })),
    }
  } catch { return emptyRound(meta, 'unavailable', '该回稿无法读取或其关联不可用。') }
}

async function readClauseHistory(db, input) {
  const document = documentOf(db, input?.documentId), clauseText = String(input?.clauseText ?? '')
  if (!clauseText.trim()) named('请选中一段完整条款原文', 'invalid_clause_history')
  if (clauseText.length > 128_000) named('选中文本超过条款历史的有界输入', 'history_large', 413)
  const scope = SCOPES.includes(input?.scope) ? input.scope : 'body'
  const anchorRevision = input?.revision === undefined || input?.revision === null || input?.revision === '' ? document.revision : Number(input.revision)
  if (!Number.isSafeInteger(anchorRevision) || anchorRevision < 1) named('anchor 版本无效', 'invalid_revision')
  if (input?.expectedRevision !== undefined && Number(input.expectedRevision) !== Number(document.revision)) named('文书已有新版本，请刷新后再查历史', 'history_current_changed', 409)
  const anchorBytes = bytesOf(db, document, anchorRevision)
  let inventory
  try { inventory = await readComparisonParagraphs(anchorBytes) } catch { named('anchor 版原件无法读取为条款历史', 'history_unreadable', 422) }
  const anchorHash = sha256Hex(anchorBytes)
  const selected = resolveHistoryAnchor(inventory, { scope, text: clauseText, ...(input?.anchorId ? { anchorId: String(input.anchorId) } : {}) })
  if (selected.status !== 'verified') named(`未保存选区与 anchor 版不一致，不提供历史：${selected.reason}`, 'history_anchor_mismatch', 422)
  const anchorMeta = versionMeta(db, document, anchorRevision, anchorHash)
  const ctx = { anchorRevision, anchorBytes, anchorMeta, inventory, selected, comparedBytes: anchorBytes.length }
  const rounds = []
  for (const version of versionsOf(db, document)) rounds.push(await buildVersionRound(db, document, version, ctx))
  for (const branch of linkedReturnsOf(db, document.id)) rounds.push(await buildReturnRound(db, document, branch, ctx))
  rounds.sort((l, r) => Number(l.version.number) - Number(r.version.number))
  if (documentOf(db, document.id).revision !== document.revision) named('历史加载期间文书已变化，请刷新', 'history_current_changed', 409)
  return {
    document: { id: document.id, name: document.title, currentRevision: document.revision },
    anchorVersion: anchorMeta.id, currentVersion: `${document.id}:${document.revision}`,
    anchor: { status: selected.status, paragraphs: selected.paragraphs.map(historyParagraph) },
    rounds, wordingView: 'current-text',
    limitations: ['Wording shows the current-text projection of each saved version. Pending tracked edits remain proposals in the original version.', 'Comments are recorded notes; a local decision is not evidence of external agreement. Missing reasons are not reconstructed from changed wording.'],
  }
}

async function readClauseHistorySource(db, input) {
  const document = documentOf(db, input?.documentId), versionId = String(input?.versionId ?? ''), at = versionId.lastIndexOf(':')
  if (at < 0 || versionId.slice(0, at) !== document.id) named('该历史来源不属于这份文书', 'history_source_missing', 404)
  const revision = Number(versionId.slice(at + 1))
  if (!Number.isSafeInteger(revision) || revision < 1) named('来源版本无效', 'history_source_missing', 404)
  const bytes = bytesOf(db, document, revision), hash = sha256Hex(bytes)
  if (input?.hash && input.hash !== hash) named('来源版本与该历史条目不符', 'history_source_changed', 409)
  const base = { documentId: document.id, revision: Number(document.revision), title: document.title, baseRevision: revision > 1 ? revision - 1 : null }
  let reason, change
  try {
    const markup = await readDocxMarkup(bytes), paragraphs = await readComparisonParagraphs(bytes)
    const revIds = new Set(paragraphs.flatMap((p) => p.revisions ?? []))
    const records = historyRecords(document.id, versionId, hash, markup, paragraphs, decisionsFor(db, document.id, revIds))
    reason = records.reasons.find((r) => r.source.kind === input?.kind && r.source.id === String(input?.id ?? ''))
    change = records.changes.find((r) => r.source.kind === input?.kind && r.source.id === String(input?.id ?? ''))
    if (!reason && !change) named('该记录来源未能在精确保存版本中定位', 'history_record_missing', 404)
  } catch (error) { if (error?.code) throw error; named('来源版本无法读取为条款历史', 'history_source_unavailable', 410) }
  return {
    ok: true, version: { id: versionId, number: revision, hash }, source: { kind: input?.kind, id: input?.id },
    ...(reason ? { reason } : {}), ...(change ? { change } : {}),
    physical: { path: versionsOf(db, document).find((r) => Number(r.revision) === revision)?.attachment_path ?? document.attachment_path, contentBase64: bytes.toString('base64'), sha256: hash },
    base,
  }
}

export function createClauseHistoryService({ db }) {
  return {
    readClauseHistory: (input) => readClauseHistory(db, input),
    readClauseHistorySource: (input) => readClauseHistorySource(db, input),
    historyRecords,
  }
}
