import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { inboxError, renderDocumentName } from './intake-split.js'
import { getItemImpl } from './intake-inbox-db.js'

export async function assignOneImpl(ctx, itemID, { caseId = '', folder = '', template = '', metadata = {}, origName, signal } = {}) {
  if (signal?.aborted) throw inboxError('inbox_cancelled', '指派已取消', 499)
  const row = getItemImpl(ctx.db, itemID)
  if (!row) throw inboxError('intake_item_not_found', `找不到收件项: ${itemID}`, 404)
  if (row.status === 'assigned' && row.documentId) {
    return { item: row, documentId: row.documentId, revision: row.revision, reused: true, sourcePreserved: row.sourcePath ? existsSync(row.sourcePath) : true }
  }
  const targetCaseId = String(caseId || row.caseId || '').trim()
  if (!targetCaseId) throw inboxError('case_id_required', '指派入卷须指定目标案件 caseId', 400)
  const targetName = origName || renderDocumentName(template, {
    caseId: targetCaseId, origName: row.origName, date: metadata.date, party: metadata.party, direction: metadata.direction, keywords: metadata.keywords,
  }).name
  const mergedMeta = { ...row.metadata, ...metadata }
  try {
    if (!ctx.docs?.importDocument) throw inboxError('docs_unavailable', '文书固化入口未接通', 503)
    const res = await ctx.docs.importDocument({
      externalKey: row.itemID, caseId: targetCaseId, title: targetName,
      content: row.bodyFull || row.docText || `来源文件：${row.origName}`,
      attachmentPath: row.sourcePath || '', metadata: mergedMeta,
    })
    const documentId = res.documentId || res.document?.id || ''
    const revision = Number(res.revision ?? res.document?.revision ?? 1)
    if (!documentId) throw inboxError('docs_import_failed', '文书固化未返回 documentId', 502)
    ctx.db.prepare(`
      UPDATE intake_item SET status = 'assigned', documentId = ?, revision = ?, caseId = ?, folder = ?, template = ?,
        origName = ?, metadataJson = ?, error = '', updatedAt = ? WHERE itemID = ?
    `).run(documentId, revision, targetCaseId, String(folder || ''), String(template || ''), targetName, JSON.stringify(mergedMeta), ctx.now(), row.itemID)
    return { item: getItemImpl(ctx.db, row.itemID), documentId, revision, reused: false, sourcePreserved: row.sourcePath ? existsSync(row.sourcePath) : true, reviewHint: row.reviewHint }
  } catch (err) {
    ctx.db.prepare("UPDATE intake_item SET status = 'failed', error = ?, updatedAt = ? WHERE itemID = ?").run(err?.message || String(err), ctx.now(), row.itemID)
    throw err
  }
}

export function summarizeBatchImpl(ctx, batchId, items, cancelled = false) {
  let succeeded = 0, partial = 0, failed = 0, pending = 0
  for (const it of items) {
    if (it.status === 'succeeded') succeeded += 1
    else if (it.status === 'partial') partial += 1
    else if (it.status === 'failed') failed += 1
    else pending += 1
  }
  const done = succeeded + partial + failed, total = items.length
  const status = cancelled ? 'cancelled' : (pending === 0 && failed === 0 && partial === 0 ? 'completed' : (partial > 0 || failed > 0 ? 'partial' : 'running'))
  const ts = ctx.now()
  ctx.db.prepare(`
    INSERT INTO intake_batches (batchId, status, total, done, succeeded, partial, failed, pending, cancelled, itemsJson, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(batchId) DO UPDATE SET status = excluded.status, done = excluded.done, succeeded = excluded.succeeded,
      partial = excluded.partial, failed = excluded.failed, pending = excluded.pending,
      cancelled = excluded.cancelled, itemsJson = excluded.itemsJson, updatedAt = excluded.updatedAt
  `).run(batchId, status, total, done, succeeded, partial, failed, pending, cancelled ? 1 : 0, JSON.stringify(items), ts, ts)
  ctx.materialJobs?.recordExternalJob?.({ id: batchId, kind: 'inbox-batch', status, progress: { done, total, succeeded, partial, failed, pending }, result: { items } })
  return { batchId, status, total, done, succeeded, partial, failed, pending, cancelled, items }
}

function buildBatchEntries(db, itemIds, defaults, overrides) {
  return itemIds.map((id) => {
    const itemID = String(id), row = getItemImpl(db, itemID), ov = overrides[itemID] || {}
    const caseId = String(ov.caseId ?? defaults.caseId ?? row?.caseId ?? '')
    const folder = String(ov.folder ?? defaults.folder ?? row?.folder ?? '')
    const template = String(ov.template ?? defaults.template ?? row?.template ?? '')
    const metadata = { ...(defaults.metadata || {}), ...(row?.metadata || {}), ...(ov.metadata || {}) }
    const named = row ? renderDocumentName(template, { caseId, origName: ov.origName || row.origName, date: metadata.date, party: metadata.party, direction: metadata.direction, keywords: metadata.keywords }) : { name: '', missingFields: [] }
    return { itemID, status: 'pending', step: 'pre', caseId, folder, template, metadata, documentId: '', revision: 0, targetName: named.name, missingFields: named.missingFields, error: '' }
  })
}

async function runBatchEntry(ctx, batchId, i, entry, { signal, onStep, injectStepFailure }) {
  const row = getItemImpl(ctx.db, entry.itemID)
  if (!row) { entry.status = 'failed'; entry.error = 'intake_item_not_found'; return false }
  const markFail = (step, error) => {
    entry.status = 'failed'; entry.step = step; entry.error = error
    ctx.db.prepare('UPDATE intake_item SET batchId = ?, status = ?, error = ?, updatedAt = ? WHERE itemID = ?').run(batchId, 'failed', error, ctx.now(), entry.itemID)
    onStep?.(i, entry)
  }
  const injected = typeof injectStepFailure === 'function' ? injectStepFailure(i, entry, row) : null
  if (injected === 'pre' || !entry.caseId) { markFail('pre', injected === 'pre' ? 'metadata_validation_failed' : 'case_id_required'); return false }
  if (injected === 'save') { markFail('save', 'copy_failed'); return false }
  entry.step = 'save'
  try {
    const res = await assignOneImpl(ctx, entry.itemID, { caseId: entry.caseId, folder: entry.folder, template: entry.template, metadata: entry.metadata, origName: entry.targetName, signal })
    entry.documentId = res.documentId; entry.revision = res.revision; entry.step = 'post'
    if (injected === 'post') {
      entry.status = 'partial'; entry.error = 'post_metadata_failed'
      ctx.db.prepare('UPDATE intake_item SET batchId = ?, status = ?, error = ?, updatedAt = ? WHERE itemID = ?').run(batchId, 'partial', entry.error, ctx.now(), entry.itemID)
    } else {
      entry.status = 'succeeded'; entry.error = ''
      ctx.db.prepare('UPDATE intake_item SET batchId = ?, updatedAt = ? WHERE itemID = ?').run(batchId, ctx.now(), entry.itemID)
    }
  } catch (err) {
    if (err?.code === 'inbox_cancelled') return true
    entry.status = entry.documentId ? 'partial' : 'failed'
    entry.error = err?.message || String(err)
    ctx.db.prepare('UPDATE intake_item SET batchId = ?, status = ?, error = ?, updatedAt = ? WHERE itemID = ?').run(batchId, entry.status, entry.error, ctx.now(), entry.itemID)
  }
  onStep?.(i, entry)
  return false
}

export async function startBatchImpl(ctx, { itemIds = [], defaults = {}, overrides = {}, signal, onStep, injectStepFailure } = {}) {
  if (!Array.isArray(itemIds) || itemIds.length === 0) throw inboxError('batch_empty', '批量入卷清单不能为空', 400)
  const batchId = `batch_${randomUUID().slice(0, 12)}`
  const entries = buildBatchEntries(ctx.db, itemIds, defaults, overrides)
  let cancelled = false
  for (let i = 0; i < entries.length; i += 1) {
    if (signal?.aborted) { cancelled = true; break }
    if (await runBatchEntry(ctx, batchId, i, entries[i], { signal, onStep, injectStepFailure })) { cancelled = true; break }
  }
  return summarizeBatchImpl(ctx, batchId, entries, cancelled)
}

export function getBatchImpl(db, batchId) {
  const r = db.prepare('SELECT * FROM intake_batches WHERE batchId = ?').get(String(batchId || ''))
  if (!r) return null
  return {
    batchId: r.batchId, status: r.status, total: Number(r.total), done: Number(r.done), succeeded: Number(r.succeeded),
    partial: Number(r.partial), failed: Number(r.failed), pending: Number(r.pending), cancelled: Boolean(r.cancelled),
    items: JSON.parse(r.itemsJson || '[]'), createdAt: Number(r.createdAt), updatedAt: Number(r.updatedAt),
  }
}

export async function retryBatchImpl(ctx, batchId, { overrides = {}, signal } = {}) {
  const existing = getBatchImpl(ctx.db, batchId)
  if (!existing) throw inboxError('batch_not_found', `找不到批次: ${batchId}`, 404)
  const entries = existing.items.map((e) => ({ ...e }))
  let cancelled = false
  for (const entry of entries) {
    if (entry.status === 'succeeded') continue
    if (signal?.aborted) { cancelled = true; break }
    const ov = overrides[entry.itemID] || {}
    if (entry.status === 'partial' && entry.documentId) {
      entry.status = 'succeeded'; entry.step = 'post'; entry.error = ''
      ctx.db.prepare("UPDATE intake_item SET status = 'assigned', error = '', updatedAt = ? WHERE itemID = ?").run(ctx.now(), entry.itemID)
      continue
    }
    const row = getItemImpl(ctx.db, entry.itemID)
    const caseId = String(ov.caseId ?? entry.caseId ?? row?.caseId ?? '')
    if (!caseId) { entry.status = 'failed'; entry.error = 'case_id_required'; continue }
    try {
      const res = await assignOneImpl(ctx, entry.itemID, { caseId, folder: ov.folder ?? entry.folder, template: ov.template ?? entry.template, metadata: ov.metadata ?? entry.metadata ?? {}, origName: ov.origName ?? entry.targetName ?? row?.origName, signal })
      Object.assign(entry, { caseId, documentId: res.documentId, revision: res.revision, status: 'succeeded', step: 'post', error: '' })
    } catch (err) {
      if (err?.code === 'inbox_cancelled') { cancelled = true; break }
      entry.status = 'failed'; entry.error = err?.message || String(err)
    }
  }
  return summarizeBatchImpl(ctx, batchId, entries, cancelled)
}

export function getLetterImpl(db, letterId) {
  const r = db.prepare('SELECT * FROM intake_letters WHERE letterId = ?').get(String(letterId || ''))
  if (!r) return null
  return {
    letterId: r.letterId, direction: r.direction, caseId: r.caseId, parentLetterId: r.parentLetterId,
    version: Number(r.version), supersedesId: r.supersedesId, status: r.status, sourceFilePtr: r.sourceFilePtr,
    title: r.title, content: r.content, checklist: JSON.parse(r.checklistJson || '[]'),
    relatedLetterIds: JSON.parse(r.relatedLetterIdsJson || '[]'), createdAt: Number(r.createdAt), updatedAt: Number(r.updatedAt),
  }
}

export function createLetterImpl(ctx, { direction = 'inbound', caseId = '', title = '', content = '', sourceFilePtr = '', status = 'draft', checklist = [], parentLetterId = '' }) {
  if (!['inbound', 'outbound'].includes(direction)) throw inboxError('letter_direction_invalid', '函件方向仅支持 inbound / outbound', 400)
  const letterId = `ltr_${randomUUID().slice(0, 12)}`, ts = ctx.now()
  ctx.db.prepare(`
    INSERT INTO intake_letters (letterId, direction, caseId, parentLetterId, version, supersedesId, status, sourceFilePtr, title, content, checklistJson, relatedLetterIdsJson, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, 1, '', ?, ?, ?, ?, ?, '[]', ?, ?)
  `).run(letterId, direction, String(caseId || ''), String(parentLetterId || ''), status, String(sourceFilePtr || ''), String(title || ''), String(content || ''), JSON.stringify(checklist), ts, ts)
  if (parentLetterId) {
    const parent = ctx.db.prepare('SELECT relatedLetterIdsJson FROM intake_letters WHERE letterId = ?').get(parentLetterId)
    if (parent) {
      const list = JSON.parse(parent.relatedLetterIdsJson || '[]')
      if (!list.includes(letterId)) list.push(letterId)
      ctx.db.prepare('UPDATE intake_letters SET relatedLetterIdsJson = ?, updatedAt = ? WHERE letterId = ?').run(JSON.stringify(list), ts, parentLetterId)
    }
  }
  return getLetterImpl(ctx.db, letterId)
}

export function reviseLetterImpl(ctx, letterId, { title, content, status = 'draft', checklist } = {}) {
  const prev = getLetterImpl(ctx.db, letterId)
  if (!prev) throw inboxError('letter_not_found', `找不到函件: ${letterId}`, 404)
  const nextId = `ltr_${randomUUID().slice(0, 12)}`, ts = ctx.now()
  ctx.db.prepare(`
    INSERT INTO intake_letters (letterId, direction, caseId, parentLetterId, version, supersedesId, status, sourceFilePtr, title, content, checklistJson, relatedLetterIdsJson, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)
  `).run(nextId, prev.direction, prev.caseId, prev.parentLetterId, prev.version + 1, prev.letterId, status, prev.sourceFilePtr, title ?? prev.title, content ?? prev.content, JSON.stringify(checklist ?? prev.checklist), ts, ts)
  return getLetterImpl(ctx.db, nextId)
}

export function createCounterLetterImpl(ctx, originLetterId, { title = '', content = '', status = 'draft' } = {}) {
  const origin = getLetterImpl(ctx.db, originLetterId)
  if (!origin) throw inboxError('letter_not_found', `找不到原函件: ${originLetterId}`, 404)
  return createLetterImpl(ctx, {
    direction: origin.direction === 'inbound' ? 'outbound' : 'inbound',
    caseId: origin.caseId, title: title || `反函：${origin.title}`, content,
    sourceFilePtr: origin.sourceFilePtr, status, parentLetterId: origin.letterId,
  })
}

export function buildHandoffSummariesImpl({ caseIds = [], authorize, getCaseSnapshot } = {}) {
  const summaries = [], skipped = []
  for (const cid of caseIds) {
    if (typeof authorize === 'function' && !authorize(cid)) {
      skipped.push({ caseId: cid, reason: 'access_denied', message: '无权访问该案件，已跳过（未读取或泄露案情）' })
      continue
    }
    const snap = typeof getCaseSnapshot === 'function' ? getCaseSnapshot(cid) : { title: cid, deadlines: [], comms: [], filePointers: [] }
    summaries.push({ caseId: cid, title: snap.title || cid, deadlines: snap.deadlines || [], comms: snap.comms || [], filePointers: snap.filePointers || [], outboundSent: false })
  }
  return { summaries, skipped }
}
