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
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspectDocumentReturn, sha256Hex, stampDocumentReturnMarker } from './upstream/ooxml-redline/document-return-matching.js'

const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }
// 与 docx.js 同款错误形状（code 供 apiRoute 透传）。
const named = (message, code, status = 400) => { const error = new Error(message); error.docsStatus = status; error.code = code; error.reasonCode = code; throw error }
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,160}$/
const MAX_BYTES = 64 * 1024 * 1024

export function createExchangesService({ db, docs, docx, adapter }) {
  // 施工单固定 DDL：docx_exchanges。
  db.exec(`CREATE TABLE IF NOT EXISTS docx_exchanges (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, sent_revision INTEGER, copy_path TEXT, party TEXT,
    base_revision INTEGER, source TEXT, request_id TEXT UNIQUE, received_revision INTEGER, link TEXT,
    created_at TEXT, updated_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_docx_exchanges_document ON docx_exchanges(document_id)`)
  const filesDir = docx.filesDir
  const documentOf = id => {
    const value = docs.getDocument(String(id || ''))
    if (value.deleted_at) fail('文书在回收站，请先恢复', 409)
    return value
  }
  const rowOf = id => db.prepare('SELECT * FROM docx_exchanges WHERE id=?').get(String(id || ''))
  const rowOfRequest = requestId => db.prepare('SELECT * FROM docx_exchanges WHERE request_id=?').get(String(requestId || ''))
  const now = () => new Date().toISOString()
  const parseLink = row => { try { return row.link ? JSON.parse(row.link) : {} } catch { return {} } }
  // receipt 视图（DocumentExchange 转录形）：sent 行给 revision/copy，received 行给 artifact/base/link。
  const toExchange = row => {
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
  // 候选行（upstream matching 的 adapter.versions()）：同库每份文书的每个 docx 版本，
  // 带七信号需要的 sent/received 侧信息与惰性字节读取。readVersionBytes 复用
  // adapter.readVersion（现 doc_versions 历史字节读面），不另建版本库。
  const matchingRows = () => {
    const documents = db.prepare("SELECT id, title, revision, attachment_path FROM documents WHERE deleted_at=''").all()
    const rows = []
    for (const document of documents) {
      const sentRows = new Map(db.prepare('SELECT id, sent_revision FROM docx_exchanges WHERE document_id=? AND sent_revision IS NOT NULL').all(document.id)
        .flatMap(row => [[String(row.sent_revision), row]]))
      const received = db.prepare('SELECT id, received_revision, link FROM docx_exchanges WHERE document_id=? AND received_revision IS NOT NULL').all(document.id)
      const versions = db.prepare('SELECT revision, attachment_path FROM doc_versions WHERE document_id=? AND attachment_path<>\'\'').all(document.id)
      const known = new Set(versions.map(row => row.revision))
      if (document.attachment_path && !known.has(document.revision)) versions.push({ revision: document.revision, attachment_path: document.attachment_path })
      for (const version of versions) {
        const sentRow = sentRows.get(String(version.revision))
        const receiptRows = received.filter(row => Number(row.received_revision) === Number(version.revision))
        const links = receiptRows.map(row => parseLink(row))
        rows.push({
          documentId: document.id, documentName: document.title,
          versionId: `${document.id}:${version.revision}`, versionNumber: version.revision,
          sha256Cache: null,
          get sha256() { return this.sha256Cache ??= sha256Hex(adapter.readVersion(document.id, version.revision) ?? new Uint8Array()) },
          current: Number(version.revision) === Number(document.revision), ext: '.docx',
          sent: !!sentRow && sentRow.source === 'sent',
          receivedSenders: links.flatMap(link => link.source?.sender ? [String(link.source.sender)] : []),
          receivedAssociations: receiptRows.filter(row => parseLink(row).associationCorrection).map(row => row.id),
        })
      }
    }
    return rows
  }
  const matchingAdapter = () => ({
    versions: matchingRows,
    readVersionBytes: row => {
      const at = String(row.versionId).lastIndexOf(':')
      return adapter.readVersion(String(row.versionId).slice(0, at), Number(row.versionId.slice(at + 1)))
    },
    readLinkedBranch: receiptId => {
      const row = rowOf(receiptId)
      if (!row) return undefined
      const link = parseLink(row)
      // 分支可用=回稿 artifact 字节仍可读，且所选 base 版本字节仍可读。
      const receivedBytes = row.received_revision ? adapter.readVersion(row.document_id, Number(row.received_revision)) : null
      const baseBytes = row.base_revision ? adapter.readVersion(row.document_id, Number(row.base_revision)) : null
      return {
        available: !!receivedBytes && (row.base_revision === null || !!baseBytes),
        targetDocumentId: link.branch?.targetDocumentId ?? row.document_id,
        targetName: link.branch?.targetName ?? '',
        baseVersionId: row.base_revision ? `${row.document_id}:${row.base_revision}` : null,
      }
    },
  })
  const decode = value => {
    if (typeof value !== 'string' || !value || value.length > Math.ceil(MAX_BYTES / 3) * 4) named('请选择不超过64MiB的DOCX回稿文件', 'return_too_large', 413)
    const bytes = Buffer.from(value, 'base64')
    if (!bytes.length || bytes.length > MAX_BYTES || bytes.toString('base64') !== value) named('回稿文件数据无效', 'invalid_return')
    return bytes
  }
  const sourceOf = source => {
    if (!source) return undefined
    const clean = Object.fromEntries(['documentName', 'attachmentId', 'sender', 'date'].flatMap(key => {
      const value = source[key]
      if (value !== undefined && typeof value !== 'string') named('回稿来源只接受文本引用', 'invalid_exchange_source')
      return value && String(value).trim() ? [[key, String(value).trim().replace(/[\r\n]+/g, ' ').slice(0, 500)]] : []
    }))
    return Object.keys(clean).length ? clean : undefined
  }
  const matchOf = match => {
    if (!match) return undefined
    if (typeof match.signal !== 'string' || typeof match.reason !== 'string') named('匹配记录必须写明证据与理由', 'invalid_exchange_match')
    return { signal: String(match.signal).replace(/[\r\n]+/g, ' ').slice(0, 500), reason: String(match.reason).replace(/[\r\n]+/g, ' ').slice(0, 1000) }
  }
  const writeCopy = bytes => {
    const path = join(filesDir, `exchanges-${randomUUID()}.docx`)
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 })
    return path
  }

  // (2) prepareDownload：登记精确发件 revision 与副本路径。marker 只含非凭据版本
  // ID、可关闭；普通下载/inspect 不走这里（/docx/open 不记 sent）。
  const prepareDownload = input => {
    const document = documentOf(input?.documentId)
    const revision = input.revision === undefined || input.revision === null || input.revision === '' ? document.revision : Number(input.revision)
    if (!Number.isSafeInteger(revision) || revision < 1) named('发件版本无效', 'invalid_revision')
    const bytes = adapter.readVersion(document.id, revision)
    if (!bytes) fail('所选文书版本没有对应原件', 409)
    const marker = input.marker === false || document.attachment_path === '' ? null : { documentId: document.id, versionId: `${document.id}:${revision}` }
    let payload = bytes
    try { payload = stampDocumentReturnMarker(bytes, marker) }
    catch (error) { named(`发件副本无法安全准备（marker 未写入，原字节未改动）：${error.message}`, 'invalid_word_copy') }
    const copyPath = writeCopy(payload)
    const id = `exchange-${randomUUID()}`
    const timestamp = now()
    db.prepare(`INSERT INTO docx_exchanges (id, document_id, sent_revision, copy_path, party, base_revision, source, request_id, received_revision, link, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, document.id, revision, copyPath, String(input.party ?? '').trim() || null, null, 'prepared', null, null,
        JSON.stringify({ payloadSha256: sha256Hex(payload), marker: !!marker }), timestamp, timestamp)
    return { ok: true, exchangeId: id, documentId: document.id, revision, party: input.party ?? null,
      contentBase64: Buffer.from(payload).toString('base64'), sha256: sha256Hex(payload), marker: !!marker, copy_path: copyPath }
  }

  // (3) registerSent：request_id 幂等——exact retry 同 requestId 返回原 receipt，
  // 冲突 request 具名 409；副本 bytes 与登记哈希不符拒（prepared_copy_changed）。
  const registerSent = input => {
    const requestId = typeof input?.requestId === 'string' && REQUEST_ID.test(input.requestId)
      ? input.requestId : named('发件需要稳定请求标识（requestId）', 'invalid_request_id')
    const sha = typeof input?.sha256 === 'string' && /^[a-f0-9]{64}$/.test(input.sha256)
      ? input.sha256 : named('发件需携带准备时的副本哈希（sha256）', 'prepared_copy_changed')
    const party = String(input?.party ?? '').trim() || null
    const prior = rowOfRequest(requestId)
    if (prior) {
      if (!prior.sent_revision || prior.source !== 'sent') named('该请求标识已记录一笔不同的往来动作', 'request_conflict', 409)
      const link = parseLink(prior)
      if (prior.document_id !== String(input.documentId ?? '') || Number(prior.sent_revision) !== Number(input.revision) || prior.party !== party || link.payloadSha256 !== sha)
        named('该请求标识已记录一笔不同的发件', 'request_conflict', 409)
      return { ok: true, receipt: toExchange(prior), retry: true }
    }
    const row = input.exchangeId ? rowOf(input.exchangeId) : null
    if (!row || !row.sent_revision || row.source !== 'prepared' || row.request_id) named('没有对应的已准备发件记录', 'exchange_missing', 404)
    if (row.document_id !== String(input.documentId ?? row.document_id)) named('该准备记录属于另一份文书', 'request_conflict', 409)
    const link = parseLink(row)
    if (link.payloadSha256 && link.payloadSha256 !== sha) named('发件副本与准备时不一致：请重新准备发件', 'prepared_copy_changed', 409)
    if (!existsSync(row.copy_path) || sha256Hex(readFileSync(row.copy_path)) !== sha) named('发件副本字节已变化：请重新准备发件', 'prepared_copy_changed', 409)
    db.prepare("UPDATE docx_exchanges SET request_id=?, party=?, source='sent', updated_at=? WHERE id=?")
      .run(requestId, party, now(), row.id)
    return { ok: true, receipt: toExchange(rowOfRequest(requestId)) }
  }

  // (4) registerReceived：mode=inspect 只出七信号候选不写任何记录；mode=receipt
  // 经 docx.import 现路径把回稿导入为同库独立 artifact 并登记 receipt 行（request_id
  // 幂等，冲突拒）；mode=adopt 确认采用（同主文书 CAS 成新版本）；三者都不静默
  // 覆盖当前 main——inspect/receipt 不动主文书字节，adopt 显式才成新版本。
  // 带 emailName 时先核来源（document-return-email-source.ts 语义转录）：须为本库
  // 已登记邮件且其原件承载这些回稿字节，否则拒来源证明；From 字符串不当身份认证。
  const registerReceived = async input => {
    if (input?.mode === 'adopt') return adopt(input)
    const document = documentOf(input?.documentId)
    const bytes = decode(input?.contentBase64)
    const filename = typeof input?.filename === 'string' && /\.docx$/i.test(input.filename)
      ? input.filename : named('请选择 DOCX 回稿文件', 'invalid_return')
    let source = sourceOf(input?.source)
    if (typeof input?.emailName === 'string' && input.emailName.trim() !== '') {
      source = { ...(sourceProof({ contentBase64: bytes.toString('base64'), emailName: input.emailName }).source), ...(source ?? {}) }
    }
    if (input.mode === undefined || input.mode === 'inspect') {
      const inspection = await inspectDocumentReturn(matchingAdapter(), { name: filename, bytes, source })
      // 模型建议与人工确认分区：suggest 是薄口建议，为空不阻塞候选与确认。
      const suggestion = adapter.suggest ? adapter.suggest(inspection) : null
      return { ok: true, mode: 'inspect', documentId: document.id, inspection, suggestion, ...(source ? { source } : {}) }
    }
    const requestId = typeof input?.requestId === 'string' && REQUEST_ID.test(input.requestId)
      ? input.requestId : named('回稿登记需要稳定请求标识（requestId）', 'invalid_request_id')
    const prior = rowOfRequest(requestId)
    if (prior) {
      if (!prior.received_revision) named('该请求标识已记录一笔不同的往来动作', 'request_conflict', 409)
      const link = parseLink(prior)
      if (prior.document_id !== document.id || Number(prior.base_revision ?? 0) !== Number(input.baseRevision ?? 0) || prior.party !== (String(input.party ?? '').trim() || null) || link.receivedSha256 && link.receivedSha256 !== sha256Hex(bytes))
        named('该请求标识已记录一笔不同的回稿', 'request_conflict', 409)
      return { ok: true, receipt: toExchange(prior), retry: true }
    }
    const baseRevision = input.baseRevision === undefined || input.baseRevision === null || input.baseRevision === '' ? null : Number(input.baseRevision)
    if (baseRevision !== null && (!Number.isSafeInteger(baseRevision) || baseRevision < 1)) named('回稿基版无效', 'invalid_base_revision')
    if (baseRevision !== null) {
      const baseBytes = adapter.readVersion(document.id, baseRevision)
      if (!baseBytes) named('所选基版没有对应原件', 'version_missing', 404)
    }
    const inspection = await inspectDocumentReturn(matchingAdapter(), { name: filename, bytes, source })
    const selected = inspection.candidates.find(candidate => candidate.versionId === `${document.id}:${baseRevision ?? document.revision}`)
    const match = matchOf(input.match) ?? (selected ? { signal: `${selected.signals.join(', ')}, lawyer-confirmed`, reason: `${selected.reason} 律师已显式选定该文书与基版。` } : { signal: 'lawyer-confirmed', reason: '律师已显式选定该文书与基版。' })
    // 回件作为同库独立 artifact 导入（docx.import 现路径：新文书行，主文书/当前
    // main 字节零改动）。
    const artifact = await docx.import({ filename: `回稿-${basename(filename)}`, contentBase64: bytes.toString('base64'), caseId: input.caseId || '' })
    const id = `exchange-${randomUUID()}`
    const timestamp = now()
    const link = { artifactDocumentId: artifact.document.id, receivedSha256: sha256Hex(bytes), inspection: { kind: inspection.kind, candidates: inspection.candidates }, match, source, associationCorrections: [] }
    db.prepare(`INSERT INTO docx_exchanges (id, document_id, sent_revision, copy_path, party, base_revision, source, request_id, received_revision, link, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, document.id, null, null, String(input.party ?? '').trim() || null, baseRevision, source?.documentName ? 'email' : 'manual', requestId,
        artifact.document.revision, JSON.stringify(link), timestamp, timestamp)
    return { ok: true, receipt: toExchange(rowOf(id)), artifact: { documentId: artifact.document.id, revision: artifact.document.revision } }
  }

  // (5) adopt：确认采用——同主文书 CAS（docx.save expectedRevision=当前 revision）
  // 成新版本；旧 main 保历史。回稿字节来自已登记 artifact（同一行可重复调用：
  // 已采用的 receipt 原样返回）。
  const adopt = input => {
    const row = rowOf(input?.exchangeId)
    if (!row || !row.received_revision) named('回稿记录不存在或未登记', 'exchange_missing', 404)
    const document = documentOf(row.document_id)
    const link = parseLink(row)
    if (link.adopted) return { ok: true, receipt: toExchange(row), retry: true }
    if (typeof input.expectedRevision !== 'number' || input.expectedRevision !== document.revision)
      named('文书已有新版本；请按当前版本确认采用', 'expected_revision_changed', 409)
    const artifactDocumentId = link.artifactDocumentId
    const opened = docx.open({ documentId: artifactDocumentId })
    const bytes = Buffer.from(opened.contentBase64, 'base64')
    if (link.receivedSha256 && sha256Hex(bytes) !== link.receivedSha256) named('回稿 artifact 字节与登记时不一致：请重新登记回稿', 'prepared_copy_changed', 409)
    const saved = docx.save({ documentId: document.id, expectedRevision: input.expectedRevision,
      contentBase64: bytes.toString('base64'), note: '回稿采用（exchange ' + row.id + '）',
      changes: [{ status: 'saved', author: '用户', reason: '确认采用回稿（base r' + (row.base_revision ?? '-') + '）' }] })
    link.adopted = true
    link.adoptedRevision = saved.revision
    link.adoptedAt = now()
    db.prepare('UPDATE docx_exchanges SET link=?, updated_at=? WHERE id=?').run(JSON.stringify(link), now(), row.id)
    return { ok: true, receipt: toExchange(rowOf(row.id)), document: saved.document, revision: saved.revision }
  }

  // (6) relinkBranch：只改 link 与记录原因（associationCorrections 留痕 + match 改
  // lawyer-corrected），不搬/覆写两个物理文书（artifact 与主文书字节均不动）。
  // 原 receipt 的 request_id 不动（回稿登记重试语义保持）；改关联的 requestId 只
  // 记在 link.associationCorrections，并与其他行/历史纠正的请求标识冲突核验。
  const relinkBranch = input => {
    const row = rowOf(input?.exchangeId)
    if (!row) named('回稿记录不存在', 'exchange_missing', 404)
    if (!row.received_revision) named('只有回稿记录可以改关联', 'not_a_receipt', 400)
    const requestId = typeof input?.requestId === 'string' && REQUEST_ID.test(input.requestId)
      ? input.requestId : named('改关联需要稳定请求标识（requestId）', 'invalid_request_id')
    const baseRevision = Number(input.baseRevision)
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) named('新基版无效', 'invalid_base_revision')
    const document = documentOf(row.document_id)
    const baseBytes = adapter.readVersion(document.id, baseRevision)
    if (!baseBytes) named('所选新基版没有对应原件', 'version_missing', 404)
    const link = parseLink(row)
    const priorRow = rowOfRequest(requestId)
    if (priorRow && priorRow.id !== row.id) named('该请求标识已记录另一笔动作', 'request_conflict', 409)
    const corrections = link.associationCorrections ?? []
    const same = corrections.find(row => row.requestId === requestId)
    for (const other of db.prepare('SELECT id, link FROM docx_exchanges WHERE document_id=? AND received_revision IS NOT NULL AND id<>?').all(row.document_id, row.id)) {
      for (const correction of parseLink(other).associationCorrections ?? [])
        if (correction.requestId === requestId && !(other.id === row.id && correction.toBaseRevision === baseRevision))
          named('该请求标识已记录另一笔改关联', 'request_conflict', 409)
    }
    if (same && same.toBaseRevision !== baseRevision) named('该请求标识已记录另一笔改关联', 'request_conflict', 409)
    if (!same) {
      corrections.push({ requestId, fromBaseRevision: row.base_revision ?? null, toBaseRevision: baseRevision,
        reason: String(input.reason ?? '').replace(/[\r\n]+/g, ' ').slice(0, 500), recordedAt: now(),
        priorMatch: link.match ?? null })
      link.match = { signal: 'lawyer-corrected', reason: '律师显式改正了这份回稿的基版关联；两份物理文书字节均未改动。' }
    }
    link.associationCorrection = true
    link.branch = { ...(link.branch ?? {}), targetDocumentId: document.id, targetName: document.title, baseRevision }
    db.prepare('UPDATE docx_exchanges SET base_revision=?, link=?, updated_at=? WHERE id=?')
      .run(baseRevision, JSON.stringify(link), now(), row.id)
    return { ok: true, receipt: toExchange(rowOf(row.id)), changed: !same || same.fromBaseRevision !== baseRevision }
  }

  const list = input => {
    const document = documentOf(input?.documentId)
    const rows = db.prepare('SELECT * FROM docx_exchanges WHERE document_id=? ORDER BY created_at, id LIMIT 500').all(document.id)
    return { ok: true, documentId: document.id, items: rows.map(toExchange) }
  }

  // 失败场景（必补）：选错邮件附件/伪手填 From 拒来源证明——来源（source）只有
  // 文本引用语义（from 字符串不当身份认证）；带 emailName 时须为同库已登记邮件
  // 且其原件承载这些回稿字节才出具来源证明。
  const sourceProof = input => {
    const bytes = decode(input?.contentBase64)
    const emailName = String(input?.emailName ?? '').trim()
    if (!/\.(eml|msg)$/i.test(emailName) || /[\\/\0]/.test(emailName))
      named('请选择本库内保存的 .eml/.msg 邮件作为来源', 'invalid_receipt_email')
    const found = db.prepare("SELECT id, title, attachment_path, content, deleted_at FROM documents WHERE title=? ORDER BY created_at DESC LIMIT 1").get(emailName)
    if (!found || found.deleted_at) named('来源邮件不在本库或已删除', 'receipt_email_missing', 404)
    // 邮件原件字节：优先 attachment（真实 .eml 文件件），否则用库内文本件 content
    //（.eml 文本入 content 的存储形态）承载同一核验：回稿字节必须真的出现在邮件
    // 原件里，From 字符串不当身份认证。
    const messageBytes = found.attachment_path && existsSync(found.attachment_path)
      ? readFileSync(found.attachment_path)
      : Buffer.from(String(found.content ?? ''), 'utf8')
    if (!messageBytes.length) named('来源邮件没有可读原件', 'receipt_email_missing', 404)
    const attachmentHash = sha256Hex(bytes)
    // 邮件原件内不含这段回稿字节（.eml 原文无该二进制）→ 拒来源证明。
    if (!messageBytes.includes(bytes.subarray(0, Math.min(bytes.length, 4096))))
      named('该文件的字节不是这封邮件的附件：请选择真实来源，或不要填写邮件来源', 'receipt_attachment_mismatch')
    const messageHash = sha256Hex(messageBytes)
    return { ok: true, source: { documentName: found.title, attachmentId: `${messageHash}:${attachmentHash.slice(0, 16)}` },
      note: '来源证明只表示该邮件原件承载这些字节；From 字符串不当身份认证。' }
  }

  return { prepareDownload, registerSent, registerReceived, adopt, relinkBranch, list, sourceProof }
}

// basename 的本地等价（window/path 语义只处理正反斜杠末段，避免引入第二个 path 依赖面）。
function basename(name) {
  return String(name).split(/[\\/]/).pop() || name
}
