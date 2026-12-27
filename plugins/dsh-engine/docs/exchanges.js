// P03-W03（A0110）：文档往来 exchanges/returns——七信号匹配回稿。
// 原 Bun matter-dir 注册表/HTTP routes/
// draft 编号线不搬；表结构按施工单固定 DDL（docx_exchanges，request_id UNIQUE）。
//
// 语义要点（A0110 原验收）：
//   · prepareDownload 只登记精确发件 revision 与副本路径（source='prepared'），
//     普通下载/inspect 不记 sent——/docx/open 与本服务无交集；
//   · registerSent 用 request_id 幂等：exact retry 同 requestId 返回原 receipt，
//     冲突 request 具名 409（request_conflict）；副本 bytes 变了拒（prepared_copy_changed）；
//   · 回件作为同库独立 artifact 经 docx.import 现路径导入（不覆盖当前 main），
//     与主文书/选定 base 挂逻辑 branch（link JSON）；确认采用（adopt）才调
//     docx.save CAS 成新版本，旧 main 保历史；
//   · relinkBranch 只改 link 与记录原因（baseCorrections 留痕），不搬/覆写两个
//     物理文书；
//   · 七信号候选来自 upstream/ooxml-redline/document-return-matching.js，候选行由
//     adapter（index.js 注入：readVersion=readBytes 现读面、suggest=现 Pi 薄口）
//     供给；模型建议只是建议，人工确认与七信号不受其阻塞（suggest 无会话时
//     返回 null，不影响候选与确认流程）。
//   · marker 只含非凭据版本 ID（documentId:revision），可关闭（marker=false）。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspectDocumentReturn, sha256Hex, stampDocumentReturnMarker } from './upstream/ooxml-redline/document-return-matching.js'
import { MAX_BYTES } from './shared/constants.js'
import { fail, nowIso, parseJsonObject } from './shared/utils.js'
import { newId } from './shared/server-utils.js'

const named = (message, code, status = 400) => { const error = Object.assign(new Error(message), { docsStatus: status, code, reasonCode: code }); throw error }
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,160}$/
const basename = (name) => String(name).split(/[\\/]/).pop() || name
const parseLink = (row) => parseJsonObject(row?.link)

const toExchange = (row) => {
  const link = parseLink(row)
  return {
    id: row.id, kind: row.sent_revision ? 'sent' : 'received', documentId: row.document_id,
    revision: row.sent_revision ?? null, party: row.party ?? null, baseRevision: row.base_revision ?? null,
    source: row.source ?? '', requestId: row.request_id ?? null, receivedRevision: row.received_revision ?? null,
    association: link.artifactDocumentId ? { documentId: link.artifactDocumentId, baseVersionId: row.base_revision ?? null } : undefined,
    associationCorrections: link.associationCorrections ?? [],
    match: link.match ?? null, branch: link.branch ?? null,
    adopted: link.adopted ? { revision: link.adoptedRevision, at: link.adoptedAt } : undefined,
    createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

function decodeReturnBytes(value) {
  if (typeof value !== 'string' || !value || value.length > Math.ceil(MAX_BYTES / 3) * 4) named('请选择不超过64MiB的DOCX回稿文件', 'return_too_large', 413)
  const bytes = Buffer.from(value, 'base64')
  if (!bytes.length || bytes.length > MAX_BYTES || bytes.toString('base64') !== value) named('回稿文件数据无效', 'invalid_return')
  return bytes
}

function cleanSource(source) {
  if (!source) return undefined
  const clean = Object.fromEntries(['documentName', 'attachmentId', 'sender', 'date'].flatMap(key => {
    const value = source[key]
    if (value !== undefined && typeof value !== 'string') named('回稿来源只接受文本引用', 'invalid_exchange_source')
    return value && String(value).trim() ? [[key, String(value).trim().replace(/[\r\n]+/g, ' ').slice(0, 500)]] : []
  }))
  return Object.keys(clean).length ? clean : undefined
}

function cleanMatch(match) {
  if (!match) return undefined
  if (typeof match.signal !== 'string' || typeof match.reason !== 'string') named('匹配记录必须写明证据与理由', 'invalid_exchange_match')
  return { signal: String(match.signal).replace(/[\r\n]+/g, ' ').slice(0, 500), reason: String(match.reason).replace(/[\r\n]+/g, ' ').slice(0, 1000) }
}

function buildMatchingRows(db, adapter) {
  const documents = db.prepare("SELECT id, title, revision, attachment_path FROM documents WHERE deleted_at=''").all()
  const rows = []
  for (const document of documents) {
    const sentRows = new Map(db.prepare('SELECT id, sent_revision, source FROM docx_exchanges WHERE document_id=? AND sent_revision IS NOT NULL').all(document.id).map(r => [String(r.sent_revision), r]))
    const received = db.prepare('SELECT id, received_revision, link FROM docx_exchanges WHERE document_id=? AND received_revision IS NOT NULL').all(document.id)
    const versions = db.prepare("SELECT revision, attachment_path FROM doc_versions WHERE document_id=? AND attachment_path<>''").all(document.id)
    const known = new Set(versions.map(r => r.revision))
    if (document.attachment_path && !known.has(document.revision)) versions.push({ revision: document.revision, attachment_path: document.attachment_path })
    for (const version of versions) {
      const sentRow = sentRows.get(String(version.revision))
      const receiptRows = received.filter(r => Number(r.received_revision) === Number(version.revision))
      const links = receiptRows.map(parseLink)
      rows.push({
        documentId: document.id, documentName: document.title,
        versionId: `${document.id}:${version.revision}`, versionNumber: version.revision, sha256Cache: null,
        get sha256() { return this.sha256Cache ??= sha256Hex(adapter.readVersion(document.id, version.revision) ?? new Uint8Array()) },
        current: Number(version.revision) === Number(document.revision), ext: '.docx',
        sent: !!sentRow && sentRow.source === 'sent',
        receivedSenders: links.flatMap(l => l.source?.sender ? [String(l.source.sender)] : []),
        receivedAssociations: receiptRows.filter(r => parseLink(r).associationCorrection).map(r => r.id),
      })
    }
  }
  return rows
}

function createMatchingAdapter(db, adapter, rowOf) {
  return {
    versions: () => buildMatchingRows(db, adapter),
    readVersionBytes: row => {
      const at = String(row.versionId).lastIndexOf(':')
      return adapter.readVersion(String(row.versionId).slice(0, at), Number(row.versionId.slice(at + 1)))
    },
    readLinkedBranch: receiptId => {
      const row = rowOf(receiptId)
      if (!row) return undefined
      const link = parseLink(row)
      const receivedBytes = row.received_revision ? adapter.readVersion(row.document_id, Number(row.received_revision)) : null
      const baseBytes = row.base_revision ? adapter.readVersion(row.document_id, Number(row.base_revision)) : null
      return {
        available: !!receivedBytes && (row.base_revision === null || !!baseBytes),
        targetDocumentId: link.branch?.targetDocumentId ?? row.document_id, targetName: link.branch?.targetName ?? '',
        baseVersionId: row.base_revision ? `${row.document_id}:${row.base_revision}` : null,
      }
    },
  }
}

function doPrepareDownload(env, input) {
  const { db, docx, adapter, documentOf } = env
  const document = documentOf(input?.documentId)
  const revision = input.revision === undefined || input.revision === null || input.revision === '' ? document.revision : Number(input.revision)
  if (!Number.isSafeInteger(revision) || revision < 1) named('发件版本无效', 'invalid_revision')
  const bytes = adapter.readVersion(document.id, revision)
  if (!bytes) fail('所选文书版本没有对应原件', 409)
  const marker = input.marker === false || document.attachment_path === '' ? null : { documentId: document.id, versionId: `${document.id}:${revision}` }
  let payload = bytes
  try { payload = stampDocumentReturnMarker(bytes, marker) }
  catch (error) { named(`发件副本无法安全准备（marker 未写入，原字节未改动）：${error.message}`, 'invalid_word_copy') }
  const copyPath = join(docx.filesDir, `${newId('exchanges')}.docx`)
  writeFileSync(copyPath, payload, { flag: 'wx', mode: 0o600 })
  const id = newId('exchange'), timestamp = nowIso(), sha = sha256Hex(payload)
  db.prepare(`INSERT INTO docx_exchanges (id, document_id, sent_revision, copy_path, party, base_revision, source, request_id, received_revision, link, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, document.id, revision, copyPath, String(input.party ?? '').trim() || null, null, 'prepared', null, null, JSON.stringify({ payloadSha256: sha, marker: !!marker }), timestamp, timestamp)
  return { ok: true, exchangeId: id, documentId: document.id, revision, party: input.party ?? null, contentBase64: Buffer.from(payload).toString('base64'), sha256: sha, marker: !!marker, copy_path: copyPath }
}

function doRegisterSent(env, input) {
  const { db, rowOf, rowOfRequest } = env
  const requestId = typeof input?.requestId === 'string' && REQUEST_ID.test(input.requestId) ? input.requestId : named('发件需要稳定请求标识（requestId）', 'invalid_request_id')
  const sha = typeof input?.sha256 === 'string' && /^[a-f0-9]{64}$/.test(input.sha256) ? input.sha256 : named('发件需携带准备时的副本哈希（sha256）', 'prepared_copy_changed')
  const party = String(input?.party ?? '').trim() || null
  const prior = rowOfRequest(requestId)
  if (prior) {
    if (!prior.sent_revision || prior.source !== 'sent') named('该请求标识已记录一笔不同的往来动作', 'request_conflict', 409)
    const link = parseLink(prior)
    if (prior.document_id !== String(input.documentId ?? '') || Number(prior.sent_revision) !== Number(input.revision) || prior.party !== party || link.payloadSha256 !== sha) {
      named('该请求标识已记录一笔不同的发件', 'request_conflict', 409)
    }
    return { ok: true, receipt: toExchange(prior), retry: true }
  }
  const row = input.exchangeId ? rowOf(input.exchangeId) : null
  if (!row || !row.sent_revision || row.source !== 'prepared' || row.request_id) named('没有对应的已准备发件记录', 'exchange_missing', 404)
  if (row.document_id !== String(input.documentId ?? row.document_id)) named('该准备记录属于另一份文书', 'request_conflict', 409)
  const link = parseLink(row)
  if (link.payloadSha256 && link.payloadSha256 !== sha) named('发件副本与准备时不一致：请重新准备发件', 'prepared_copy_changed', 409)
  if (!existsSync(row.copy_path) || sha256Hex(readFileSync(row.copy_path)) !== sha) named('发件副本字节已变化：请重新准备发件', 'prepared_copy_changed', 409)
  db.prepare("UPDATE docx_exchanges SET request_id=?, party=?, source='sent', updated_at=? WHERE id=?").run(requestId, party, nowIso(), row.id)
  return { ok: true, receipt: toExchange(rowOfRequest(requestId)) }
}

function doSourceProof(db, input) {
  const bytes = decodeReturnBytes(input?.contentBase64)
  const emailName = String(input?.emailName ?? '').trim()
  if (!/\.(eml|msg)$/i.test(emailName) || /[\\/\0]/.test(emailName)) named('请选择本库内保存的 .eml/.msg 邮件作为来源', 'invalid_receipt_email')
  const found = db.prepare('SELECT id, title, attachment_path, content, deleted_at FROM documents WHERE title=? ORDER BY created_at DESC LIMIT 1').get(emailName)
  if (!found || found.deleted_at) named('来源邮件不在本库或已删除', 'receipt_email_missing', 404)
  const messageBytes = found.attachment_path && existsSync(found.attachment_path) ? readFileSync(found.attachment_path) : Buffer.from(String(found.content ?? ''), 'utf8')
  if (!messageBytes.length) named('来源邮件没有可读原件', 'receipt_email_missing', 404)
  if (!messageBytes.includes(bytes.subarray(0, Math.min(bytes.length, 4096)))) {
    named('该文件的字节不是这封邮件的附件：请选择真实来源，或不要填写邮件来源', 'receipt_attachment_mismatch')
  }
  return {
    ok: true,
    source: { documentName: found.title, attachmentId: `${sha256Hex(messageBytes)}:${sha256Hex(bytes).slice(0, 16)}` },
    note: '来源证明只表示该邮件原件承载这些字节；From 字符串不当身份认证。',
  }
}

async function doRegisterReceived(env, input) {
  const { db, docx, adapter, documentOf, rowOf, rowOfRequest } = env
  if (input?.mode === 'adopt') return doAdopt(env, input)
  const document = documentOf(input?.documentId), bytes = decodeReturnBytes(input?.contentBase64)
  const filename = typeof input?.filename === 'string' && /\.docx$/i.test(input.filename) ? input.filename : named('请选择 DOCX 回稿文件', 'invalid_return')
  let source = cleanSource(input?.source)
  if (typeof input?.emailName === 'string' && input.emailName.trim() !== '') {
    source = { ...(doSourceProof(db, { contentBase64: bytes.toString('base64'), emailName: input.emailName }).source), ...(source ?? {}) }
  }
  const matching = createMatchingAdapter(db, adapter, rowOf)
  if (input.mode === undefined || input.mode === 'inspect') {
    const inspection = await inspectDocumentReturn(matching, { name: filename, bytes, source })
    return { ok: true, mode: 'inspect', documentId: document.id, inspection, suggestion: adapter.suggest ? adapter.suggest(inspection) : null, ...(source ? { source } : {}) }
  }
  const requestId = typeof input?.requestId === 'string' && REQUEST_ID.test(input.requestId) ? input.requestId : named('回稿登记需要稳定请求标识（requestId）', 'invalid_request_id')
  const prior = rowOfRequest(requestId)
  if (prior) {
    if (!prior.received_revision) named('该请求标识已记录一笔不同的往来动作', 'request_conflict', 409)
    const link = parseLink(prior)
    if (prior.document_id !== document.id || Number(prior.base_revision ?? 0) !== Number(input.baseRevision ?? 0) || prior.party !== (String(input.party ?? '').trim() || null) || link.receivedSha256 && link.receivedSha256 !== sha256Hex(bytes)) {
      named('该请求标识已记录一笔不同的回稿', 'request_conflict', 409)
    }
    return { ok: true, receipt: toExchange(prior), retry: true }
  }
  const baseRevision = input.baseRevision === undefined || input.baseRevision === null || input.baseRevision === '' ? null : Number(input.baseRevision)
  if (baseRevision !== null && (!Number.isSafeInteger(baseRevision) || baseRevision < 1)) named('回稿基版无效', 'invalid_base_revision')
  if (baseRevision !== null && !adapter.readVersion(document.id, baseRevision)) named('所选基版没有对应原件', 'version_missing', 404)
  const inspection = await inspectDocumentReturn(matching, { name: filename, bytes, source })
  const selected = inspection.candidates.find(c => c.versionId === `${document.id}:${baseRevision ?? document.revision}`)
  const match = cleanMatch(input.match) ?? (selected
    ? { signal: `${selected.signals.join(', ')}, lawyer-confirmed`, reason: `${selected.reason} 律师已显式选定该文书与基版。` }
    : { signal: 'lawyer-confirmed', reason: '律师已显式选定该文书与基版。' })
  const artifact = await docx.import({ filename: `回稿-${basename(filename)}`, contentBase64: bytes.toString('base64'), caseId: input.caseId || '' })
  const id = newId('exchange'), timestamp = nowIso()
  const link = { artifactDocumentId: artifact.document.id, receivedSha256: sha256Hex(bytes), inspection: { kind: inspection.kind, candidates: inspection.candidates }, match, source, associationCorrections: [] }
  db.prepare(`INSERT INTO docx_exchanges (id, document_id, sent_revision, copy_path, party, base_revision, source, request_id, received_revision, link, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, document.id, null, null, String(input.party ?? '').trim() || null, baseRevision, source?.documentName ? 'email' : 'manual', requestId, artifact.document.revision, JSON.stringify(link), timestamp, timestamp)
  return { ok: true, receipt: toExchange(rowOf(id)), artifact: { documentId: artifact.document.id, revision: artifact.document.revision } }
}

function doAdopt(env, input) {
  const { db, docx, documentOf, rowOf } = env
  const row = rowOf(input?.exchangeId)
  if (!row || !row.received_revision) named('回稿记录不存在或未登记', 'exchange_missing', 404)
  const document = documentOf(row.document_id), link = parseLink(row)
  if (link.adopted) return { ok: true, receipt: toExchange(row), retry: true }
  if (typeof input.expectedRevision !== 'number' || input.expectedRevision !== document.revision) {
    named('文书已有新版本；请按当前版本确认采用', 'expected_revision_changed', 409)
  }
  const bytes = Buffer.from(docx.open({ documentId: link.artifactDocumentId }).contentBase64, 'base64')
  if (link.receivedSha256 && sha256Hex(bytes) !== link.receivedSha256) named('回稿 artifact 字节与登记时不一致：请重新登记回稿', 'prepared_copy_changed', 409)
  const saved = docx.save({
    documentId: document.id, expectedRevision: input.expectedRevision, contentBase64: bytes.toString('base64'),
    note: '回稿采用（exchange ' + row.id + '）',
    changes: [{ status: 'saved', author: '用户', reason: '确认采用回稿（base r' + (row.base_revision ?? '-') + '）' }],
  })
  const ts = nowIso()
  Object.assign(link, { adopted: true, adoptedRevision: saved.revision, adoptedAt: ts })
  db.prepare('UPDATE docx_exchanges SET link=?, updated_at=? WHERE id=?').run(JSON.stringify(link), ts, row.id)
  return { ok: true, receipt: toExchange(rowOf(row.id)), document: saved.document, revision: saved.revision }
}

function doRelinkBranch(env, input) {
  const { db, adapter, documentOf, rowOf, rowOfRequest } = env
  const row = rowOf(input?.exchangeId)
  if (!row) named('回稿记录不存在', 'exchange_missing', 404)
  if (!row.received_revision) named('只有回稿记录可以改关联', 'not_a_receipt', 400)
  const requestId = typeof input?.requestId === 'string' && REQUEST_ID.test(input.requestId) ? input.requestId : named('改关联需要稳定请求标识（requestId）', 'invalid_request_id')
  const baseRevision = Number(input.baseRevision)
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) named('新基版无效', 'invalid_base_revision')
  const document = documentOf(row.document_id)
  if (!adapter.readVersion(document.id, baseRevision)) named('所选新基版没有对应原件', 'version_missing', 404)
  const link = parseLink(row), priorRow = rowOfRequest(requestId)
  if (priorRow && priorRow.id !== row.id) named('该请求标识已记录另一笔动作', 'request_conflict', 409)
  const corrections = link.associationCorrections ?? [], same = corrections.find(c => c.requestId === requestId)
  for (const other of db.prepare('SELECT id, link FROM docx_exchanges WHERE document_id=? AND received_revision IS NOT NULL AND id<>?').all(row.document_id, row.id)) {
    for (const c of parseLink(other).associationCorrections ?? []) {
      if (c.requestId === requestId && !(other.id === row.id && c.toBaseRevision === baseRevision)) named('该请求标识已记录另一笔改关联', 'request_conflict', 409)
    }
  }
  if (same && same.toBaseRevision !== baseRevision) named('该请求标识已记录另一笔改关联', 'request_conflict', 409)
  if (!same) {
    corrections.push({ requestId, fromBaseRevision: row.base_revision ?? null, toBaseRevision: baseRevision, reason: String(input.reason ?? '').replace(/[\r\n]+/g, ' ').slice(0, 500), recordedAt: nowIso(), priorMatch: link.match ?? null })
    link.match = { signal: 'lawyer-corrected', reason: '律师显式改正了这份回稿的基版关联；两份物理文书字节均未改动。' }
  }
  link.associationCorrection = true
  link.branch = { ...(link.branch ?? {}), targetDocumentId: document.id, targetName: document.title, baseRevision }
  db.prepare('UPDATE docx_exchanges SET base_revision=?, link=?, updated_at=? WHERE id=?').run(baseRevision, JSON.stringify(link), nowIso(), row.id)
  return { ok: true, receipt: toExchange(rowOf(row.id)), changed: !same || same.fromBaseRevision !== baseRevision }
}

export function createExchangesService({ db, docs, docx, adapter }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_exchanges (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, sent_revision INTEGER, copy_path TEXT, party TEXT,
    base_revision INTEGER, source TEXT, request_id TEXT UNIQUE, received_revision INTEGER, link TEXT,
    created_at TEXT, updated_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_docx_exchanges_document ON docx_exchanges(document_id)`)
  const documentOf = id => { const v = docs.getDocument(String(id || '')); if (v.deleted_at) fail('文书在回收站，请先恢复', 409); return v }
  const rowOf = id => db.prepare('SELECT * FROM docx_exchanges WHERE id=?').get(String(id || ''))
  const rowOfRequest = requestId => db.prepare('SELECT * FROM docx_exchanges WHERE request_id=?').get(String(requestId || ''))
  const env = { db, docs, docx, adapter, documentOf, rowOf, rowOfRequest }
  return {
    prepareDownload: input => doPrepareDownload(env, input),
    registerSent: input => doRegisterSent(env, input),
    registerReceived: input => doRegisterReceived(env, input),
    adopt: input => doAdopt(env, input),
    relinkBranch: input => doRelinkBranch(env, input),
    list: input => {
      const document = documentOf(input?.documentId)
      const rows = db.prepare('SELECT * FROM docx_exchanges WHERE document_id=? ORDER BY created_at, id LIMIT 500').all(document.id)
      return { ok: true, documentId: document.id, items: rows.map(toExchange) }
    },
    sourceProof: input => doSourceProof(db, input),
  }
}
