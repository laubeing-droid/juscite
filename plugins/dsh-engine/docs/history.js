// P03-W03（A0111）：条款历史 clause-history——只读计算。
// 按记录卡 take：
// 历史读版接当前同库 doc_versions 与 W02 回稿 branch；expectedRevision 替代源
// currentHash；不造条款第二正文表/模型推理沿革；相似但不同条款与歧义不得默认
// 链接（correspondHistoryParagraphs 原判据拒绝）；无 reason 明确 not-recorded，
// 不从修改后文字编谈判动机。原 Bun DB/matter-dir/proposal pin（redlines 表）不搬；
// 决定事件接现 docx_changes（boundDecision 的 accepted/rejected 状态行）。
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { readComparisonParagraphs, compareParagraphs } from './upstream/ooxml-redline/version-compare.js'
import { readDocxMarkup } from './upstream/ooxml-redline/docx-markup.js'
import { correspondHistoryParagraphs, historyParagraph, resolveHistoryAnchor } from './upstream/ooxml-redline/clause-history.js'

const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }
const named = (message, code, status = 400) => { const error = new Error(message); error.docsStatus = status; error.code = code; error.reasonCode = code; throw error }
const sha256Hex = bytes => createHash('sha256').update(bytes).digest('hex')
const SCOPES = ['body', 'header', 'footer', 'footnote', 'endnote']
const MAX_FILE = 32 * 1024 * 1024
const MAX_COMPARISON_BYTES = 128 * 1024 * 1024
const actor = name => !name || name === 'unknown' ? null : name

export function createClauseHistoryService({ db, docx }) {
  const documentOf = id => {
    const value = db.prepare("SELECT id, title, revision, attachment_path, deleted_at FROM documents WHERE id=?").get(String(id || ''))
    if (!value || value.deleted_at) fail('文书不存在或在回收站', 404)
    return value
  }
  // 历史版本清单（升序）：doc_versions 全行 + 当前原件（当前原件行不在
  // doc_versions 时补一行——updateDocument 先快照后覆盖，正常已含）。
  const versionsOf = document => {
    const rows = db.prepare('SELECT revision, attachment_path, note, created_at FROM doc_versions WHERE document_id=? AND attachment_path<>\'\'').all(document.id)
    const known = new Set(rows.map(row => Number(row.revision)))
    if (document.attachment_path && existsSync(document.attachment_path) && !known.has(Number(document.revision)))
      rows.push({ revision: document.revision, attachment_path: document.attachment_path, note: '', created_at: document.created_at })
    return rows.sort((left, right) => Number(left.revision) - Number(right.revision))
  }
  const bytesOf = (document, revision) => {
    const row = versionsOf(document).find(row => Number(row.revision) === Number(revision))
    const path = row ? row.attachment_path : document.attachment_path
    if (!row && Number(revision) !== Number(document.revision)) named('所选文书版本不存在', 'history_version_missing', 404)
    if (!path || !existsSync(path)) named('这个历史版本没有对应原件或原件已不存在', 'history_version_damaged', 409)
    const bytes = readFileSync(path)
    if (bytes.length > MAX_FILE) named('这个版本超过条款历史的有界比较上限', 'history_large', 413)
    return bytes
  }
  // W02 回稿 branch：本文书名下的 received exchange 行 → 独立 artifact（同库另一
  // 物理文书）。跨物理文书不以同 paraId 认对应（对应计算剥 nativeId）。
  const linkedReturnsOf = documentId => {
    let rows = []
    try { rows = db.prepare('SELECT id, received_revision, base_revision, link FROM docx_exchanges WHERE document_id=? AND received_revision IS NOT NULL').all(documentId) } catch { return [] }
    return rows.flatMap(row => {
      let link = {}
      try { link = row.link ? JSON.parse(row.link) : {} } catch { link = {} }
      const artifactId = link.artifactDocumentId
      if (!artifactId) return []
      const artifact = db.prepare("SELECT id, title, revision, attachment_path, deleted_at FROM documents WHERE id=? AND deleted_at=''").get(artifactId)
      if (!artifact || !artifact.attachment_path || !existsSync(artifact.attachment_path)) return []
      return [{ exchangeId: row.id, document: artifact, baseRevision: row.base_revision ?? null,
        baseVersionId: row.base_revision ? `${documentId}:${row.base_revision}` : null }]
    })
  }
  // 决定事件：docx_changes 行（boundDecision/status=accepted|rejected），按
  // change_ids 与本版本修订 id 相交映射；事件本身即记录，不推谈判动机。
  const decisionsFor = (documentId, revisionIds) => {
    if (!revisionIds.size) return []
    const rows = db.prepare("SELECT seq, base_revision, revision, author, status, change_ids, created_at FROM docx_changes WHERE document_id=? AND status IN ('accepted','rejected') ORDER BY seq").all(documentId)
    return rows.flatMap(row => {
      let ids = []
      try { ids = JSON.parse(row.change_ids || '[]').map(String) } catch { ids = [] }
      return ids.filter(id => revisionIds.has(id)).map(id => ({
        kind: 'decision', text: '', author: actor(row.author), date: row.created_at,
        decision: row.status === 'accepted' ? 'accept' : 'reject',
        source: { kind: 'decision', id: `${row.seq}:${id}` },
      }))
    })
  }
  // 记录拼装（ingest/src/clause-history.ts records() 转录）：有原 comment/revision
  // 显示作者/日期/源版/ID；没原因写未记录；不模型补因。
  const historyRecords = (documentId, versionId, hash, markup, paragraphs, decisions) => {
    const commentIds = new Set(paragraphs.flatMap(paragraph => paragraph.comments))
    // Replies inherit the root's exact native comment association, not a text match.
    for (let changed = true; changed;) {
      changed = false
      for (const comment of markup.comments) if (comment.parent !== null && commentIds.has(comment.parent) && !commentIds.has(comment.id)) { commentIds.add(comment.id); changed = true }
    }
    const comments = markup.comments.filter(comment => commentIds.has(comment.id) && (!comment.detached || comment.parent !== null && commentIds.has(comment.parent))).map(comment => ({
      kind: 'comment', text: comment.text, author: actor(comment.author), date: comment.date,
      parent: comment.parent === null ? null : String(comment.parent), resolved: comment.resolved,
      source: { versionId, hash, kind: 'comment', id: String(comment.id) },
    }))
    const revisions = new Set(paragraphs.flatMap(paragraph => paragraph.revisions ?? []))
    const changes = markup.revisions.filter(revision => revisions.has(revision.id)).map(revision => ({
      kind: revision.kind, text: revision.text, author: actor(revision.author), date: revision.date,
      source: { versionId, hash, kind: 'revision', id: revision.id },
    }))
    const events = decisions.filter(decision => revisions.has(String(decision.source.id).split(':').pop())).map(decision => ({
      ...decision, source: { ...decision.source, versionId, hash },
    }))
    return { reasons: [...comments, ...events], changes,
      reasonStatus: comments.length || events.some(event => event.decision) ? 'recorded' : 'not-recorded' }
  }
  const versionMeta = (document, revision, hash) => ({
    id: `${document.id}:${revision}`, number: Number(revision), hash,
    createdAt: db.prepare('SELECT created_at FROM doc_versions WHERE document_id=? AND revision=? ORDER BY created_at DESC LIMIT 1').get(document.id, revision)?.created_at ?? document.created_at,
    note: db.prepare('SELECT note FROM doc_versions WHERE document_id=? AND revision=? ORDER BY created_at DESC LIMIT 1').get(document.id, revision)?.note ?? '',
  })

  // 只读计算（readClauseHistory 转录）：anchor 版按选区文本定位，逐版对应并拼记录。
  const readClauseHistory = async input => {
    const document = documentOf(input?.documentId)
    const clauseText = String(input?.clauseText ?? '')
    if (!clauseText.trim()) named('请选中一段完整条款原文', 'invalid_clause_history')
    if (clauseText.length > 128_000) named('选中文本超过条款历史的有界输入', 'history_large', 413)
    const scope = SCOPES.includes(input?.scope) ? input.scope : 'body'
    const anchorRevision = input?.revision === undefined || input?.revision === null || input?.revision === '' ? document.revision : Number(input.revision)
    if (!Number.isSafeInteger(anchorRevision) || anchorRevision < 1) named('anchor 版本无效', 'invalid_revision')
    // expectedRevision 替代源 currentHash：调用方声明其看到的当前版本，变了就 409。
    if (input?.expectedRevision !== undefined && Number(input.expectedRevision) !== Number(document.revision))
      named('文书已有新版本，请刷新后再查历史', 'history_current_changed', 409)
    const anchorBytes = bytesOf(document, anchorRevision)
    let inventory
    try { inventory = await readComparisonParagraphs(anchorBytes) }
    catch { named('anchor 版原件无法读取为条款历史', 'history_unreadable', 422) }
    const anchorHash = sha256Hex(anchorBytes)
    const selected = resolveHistoryAnchor(inventory, { scope, text: clauseText, ...(input?.anchorId ? { anchorId: String(input.anchorId) } : {}) })
    if (selected.status !== 'verified')
      named(`未保存选区与 anchor 版不一致，不提供历史：${selected.reason}`, 'history_anchor_mismatch', 422)
    const anchorMeta = versionMeta(document, anchorRevision, anchorHash)
    let comparedBytes = anchorBytes.length
    const rounds = []
    for (const version of versionsOf(document)) {
      const revision = Number(version.revision)
      const meta = revision === anchorRevision ? anchorMeta : versionMeta(document, revision, '')
      if (revision !== anchorRevision && comparedBytes + 2 * anchorBytes.length > MAX_COMPARISON_BYTES) {
        rounds.push({ version: meta, status: 'unavailable', reason: '该版本超出有界历史比较工作量，未做对应。', paragraphs: [], reasons: [], changes: [], reasonStatus: 'unavailable' })
        continue
      }
      try {
        const bytes = bytesOf(document, revision)
        const hash = sha256Hex(bytes)
        comparedBytes += bytes.length
        const own = revision === anchorRevision ? inventory : await readComparisonParagraphs(bytes)
        const relation = revision === anchorRevision ? selected : correspondHistoryParagraphs(await compareParagraphs(anchorBytes, bytes), selected.paragraphs)
        if (relation.status !== 'verified') {
          rounds.push({ version: { ...meta, hash }, status: 'unresolved', reason: relation.reason, paragraphs: [], reasons: [], changes: [], reasonStatus: 'unavailable' })
          continue
        }
        const markup = await readDocxMarkup(bytes)
        const paragraphs = relation.paragraphs.map(paragraph => own.find(candidate => candidate.anchorId === paragraph.anchorId) ?? paragraph)
        const revisionIds = new Set(paragraphs.flatMap(paragraph => paragraph.revisions ?? []))
        rounds.push({ version: { ...meta, hash }, status: 'verified', evidence: relation.evidence,
          paragraphs: paragraphs.map(historyParagraph),
          ...historyRecords(document.id, `${document.id}:${revision}`, hash, markup, paragraphs, decisionsFor(document.id, revisionIds)) })
      } catch (error) {
        rounds.push({ version: meta, status: 'unavailable', reason: '该版本无法读取或比较，不主张条款对应。', paragraphs: [], reasons: [], changes: [], reasonStatus: 'unavailable',
          detail: error instanceof Error ? error.message : String(error) })
      }
    }
    // W02 回稿 branch：跨物理文书剥 nativeId 对应；来源回精确物理文件与 base。
    for (const branch of linkedReturnsOf(document.id)) {
      const meta = { id: `${branch.document.id}:${branch.document.revision}`, number: branch.document.revision,
        hash: '', linkedReturn: { exchangeId: branch.exchangeId, sourceDocumentId: branch.document.id,
          sourceDocumentName: branch.document.title, targetDocumentId: document.id, baseVersionId: branch.baseVersionId } }
      try {
        const bytes = readFileSync(branch.document.attachment_path)
        if (bytes.length > MAX_FILE || comparedBytes + bytes.length + anchorBytes.length > MAX_COMPARISON_BYTES) {
          rounds.push({ version: meta, status: 'unavailable', reason: '该回稿超出有界历史比较工作量。', paragraphs: [], reasons: [], changes: [], reasonStatus: 'unavailable' })
          continue
        }
        comparedBytes += bytes.length + anchorBytes.length
        const hash = sha256Hex(bytes)
        meta.hash = hash
        const comparison = await compareParagraphs(anchorBytes, bytes)
        const withoutNative = paragraph => ({ ...paragraph, nativeId: undefined })
        const relation = correspondHistoryParagraphs({ ...comparison, left: comparison.left.map(withoutNative), right: comparison.right.map(withoutNative) }, selected.paragraphs.map(withoutNative))
        if (relation.status !== 'verified') {
          rounds.push({ version: meta, status: 'unresolved', reason: relation.reason, paragraphs: [], reasons: [], changes: [], reasonStatus: 'unavailable' })
          continue
        }
        const own = await readComparisonParagraphs(bytes)
        const paragraphs = relation.paragraphs.map(paragraph => own.find(candidate => candidate.anchorId === paragraph.anchorId) ?? paragraph)
        const markup = await readDocxMarkup(bytes)
        const revisionIds = new Set(paragraphs.flatMap(paragraph => paragraph.revisions ?? []))
        const records = historyRecords(branch.document.id, `${branch.document.id}:${branch.document.revision}`, hash, markup, paragraphs, decisionsFor(branch.document.id, revisionIds))
        rounds.push({ version: meta, status: 'verified', evidence: relation.evidence, paragraphs: paragraphs.map(historyParagraph),
          ...records, reasons: records.reasons.map(reason => ({ ...reason, source: { ...reason.source, exchangeId: branch.exchangeId } })),
          changes: records.changes.map(change => ({ ...change, source: { ...change.source, exchangeId: branch.exchangeId } })) })
      } catch {
        rounds.push({ version: meta, status: 'unavailable', reason: '该回稿无法读取或其关联不可用。', paragraphs: [], reasons: [], changes: [], reasonStatus: 'unavailable' })
      }
    }
    rounds.sort((left, right) => Number(left.version.number) - Number(right.version.number))
    // 重读当前版本：历史加载期间文书变了就拒绝（history_current_changed 语义保留）。
    const fresh = documentOf(document.id)
    if (fresh.revision !== document.revision) named('历史加载期间文书已变化，请刷新', 'history_current_changed', 409)
    return { document: { id: document.id, name: document.title, currentRevision: document.revision },
      anchorVersion: anchorMeta.id, currentVersion: `${document.id}:${document.revision}`,
      anchor: { status: selected.status, paragraphs: selected.paragraphs.map(historyParagraph) },
      rounds, wordingView: 'current-text',
      limitations: ['Wording shows the current-text projection of each saved version. Pending tracked edits remain proposals in the original version.',
        'Comments are recorded notes; a local decision is not evidence of external agreement. Missing reasons are not reconstructed from changed wording.'] }
  }

  // readClauseHistorySource：返回精确物理文件（该版本原件 bytes）与 base（父版）。
  const readClauseHistorySource = async input => {
    const document = documentOf(input?.documentId)
    const versionId = String(input?.versionId ?? '')
    const at = versionId.lastIndexOf(':')
    if (at < 0 || versionId.slice(0, at) !== document.id) named('该历史来源不属于这份文书', 'history_source_missing', 404)
    const revision = Number(versionId.slice(at + 1))
    if (!Number.isSafeInteger(revision) || revision < 1) named('来源版本无效', 'history_source_missing', 404)
    const bytes = bytesOf(document, revision)
    const hash = sha256Hex(bytes)
    if (input?.hash && input.hash !== hash) named('来源版本与该历史条目不符', 'history_source_changed', 409)
    const base = { documentId: document.id, revision: Number(document.revision), title: document.title,
      baseRevision: revision > 1 ? revision - 1 : null }
    let reason, change
    try {
      const markup = await readDocxMarkup(bytes)
      const paragraphs = await readComparisonParagraphs(bytes)
      const revisionIds = new Set(paragraphs.flatMap(paragraph => paragraph.revisions ?? []))
      const records = historyRecords(document.id, versionId, hash, markup, paragraphs, decisionsFor(document.id, revisionIds))
      reason = records.reasons.find(row => row.source.kind === input?.kind && row.source.id === String(input?.id ?? ''))
      change = records.changes.find(row => row.source.kind === input?.kind && row.source.id === String(input?.id ?? ''))
      if (!reason && !change) named('该记录来源未能在精确保存版本中定位', 'history_record_missing', 404)
    } catch (error) {
      if (error?.code) throw error
      named('来源版本无法读取为条款历史', 'history_source_unavailable', 410)
    }
    return { ok: true, version: { id: versionId, number: revision, hash }, source: { kind: input?.kind, id: input?.id },
      ...(reason ? { reason } : {}), ...(change ? { change } : {}),
      physical: { path: versionsOf(document).find(row => Number(row.revision) === revision)?.attachment_path ?? document.attachment_path,
        contentBase64: bytes.toString('base64'), sha256: hash }, base }
  }

  return { readClauseHistory, readClauseHistorySource, historyRecords }
}
