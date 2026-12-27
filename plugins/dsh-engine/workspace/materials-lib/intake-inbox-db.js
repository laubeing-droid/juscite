import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, statSync } from 'node:fs'
import { basename, join, relative, resolve, sep } from 'node:path'
import { sha256Hex } from '../lib/shared.js'
import { IGNORED_DIRS, inboxError, isInsideDir, pathNormKey, sleep } from './intake-split.js'

const SKIP_WATCH_SUFFIXES = ['.tmp', '.lock', '.part', '.crdownload']
const COURT_DOC_HINT = /判决书|裁定书|传票|举证通知书|开庭通知/

const INBOX_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS intake_source (
    sourceId TEXT PRIMARY KEY, kind TEXT NOT NULL, externalId TEXT NOT NULL DEFAULT '',
    uidvalidity TEXT NOT NULL DEFAULT '', fidRefs TEXT NOT NULL DEFAULT '[]', json TEXT NOT NULL DEFAULT '{}'
  );
  CREATE TABLE IF NOT EXISTS intake_item (
    itemID TEXT PRIMARY KEY, sourceKind TEXT NOT NULL, accountId TEXT NOT NULL DEFAULT '',
    uid INTEGER, uidvalidity TEXT NOT NULL DEFAULT '', dirRelPath TEXT NOT NULL DEFAULT '',
    sourcePath TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0, mtime INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending', origName TEXT NOT NULL DEFAULT '', receivedAt INTEGER NOT NULL,
    docText TEXT NOT NULL DEFAULT '', bodyFull TEXT NOT NULL DEFAULT '', bodyHtml TEXT NOT NULL DEFAULT '',
    attachmentsJson TEXT NOT NULL DEFAULT '[]', documentId TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 0, batchId TEXT NOT NULL DEFAULT '', caseId TEXT NOT NULL DEFAULT '',
    folder TEXT NOT NULL DEFAULT '', template TEXT NOT NULL DEFAULT '', metadataJson TEXT NOT NULL DEFAULT '{}',
    parentItemID TEXT NOT NULL DEFAULT '', reviewHint TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '', updatedAt INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_intake_item_status ON intake_item(status, receivedAt DESC);
  CREATE TABLE IF NOT EXISTS intake_imap_cursors (
    accountId TEXT PRIMARY KEY, uidvalidity TEXT NOT NULL DEFAULT '', lastUid INTEGER NOT NULL DEFAULT 0, updatedAt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS intake_batches (
    batchId TEXT PRIMARY KEY, status TEXT NOT NULL, total INTEGER NOT NULL, done INTEGER NOT NULL,
    succeeded INTEGER NOT NULL, partial INTEGER NOT NULL, failed INTEGER NOT NULL, pending INTEGER NOT NULL,
    cancelled INTEGER NOT NULL DEFAULT 0, itemsJson TEXT NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS intake_message_packages (
    packageId TEXT PRIMARY KEY, messageKey TEXT NOT NULL UNIQUE, status TEXT NOT NULL,
    attachmentsJson TEXT NOT NULL DEFAULT '[]', missingAttachmentsJson TEXT NOT NULL DEFAULT '[]',
    documentIdsJson TEXT NOT NULL DEFAULT '[]', revision INTEGER NOT NULL DEFAULT 1,
    error TEXT NOT NULL DEFAULT '', createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS intake_letters (
    letterId TEXT PRIMARY KEY, direction TEXT NOT NULL, caseId TEXT NOT NULL DEFAULT '',
    parentLetterId TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1, supersedesId TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft', sourceFilePtr TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '', checklistJson TEXT NOT NULL DEFAULT '[]',
    relatedLetterIdsJson TEXT NOT NULL DEFAULT '[]', createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS intake_split_imports (
    rootKey TEXT PRIMARY KEY, rootPath TEXT NOT NULL, casesJson TEXT NOT NULL DEFAULT '[]',
    sharedRefsJson TEXT NOT NULL DEFAULT '[]', importedAt INTEGER NOT NULL
  );
`

export const ensureInboxSchema = (db) => db.exec(INBOX_SCHEMA_SQL)

export const computeReviewHint = (origName) => (
  COURT_DOC_HINT.test(String(origName || '')) ? '收到法院文书候选：仅作待核提示，未核送达日前不自动创建法定期限' : ''
)

export function rowToItem(r) {
  if (!r) return null
  return {
    itemID: r.itemID, sourceKind: r.sourceKind, accountId: r.accountId, uid: r.uid, uidvalidity: r.uidvalidity,
    dirRelPath: r.dirRelPath, sourcePath: r.sourcePath, size: Number(r.size), mtime: Number(r.mtime),
    status: r.status, origName: r.origName, receivedAt: Number(r.receivedAt), docText: r.docText,
    bodyFull: r.bodyFull, bodyHtml: r.bodyHtml, attachments: JSON.parse(r.attachmentsJson || '[]'),
    documentId: r.documentId, revision: Number(r.revision || 0), batchId: r.batchId, caseId: r.caseId,
    folder: r.folder, template: r.template, metadata: JSON.parse(r.metadataJson || '{}'),
    parentItemID: r.parentItemID, reviewHint: r.reviewHint, error: r.error, updatedAt: Number(r.updatedAt || 0),
  }
}

export function upsertSource(db, { sourceId, kind, externalId = '', uidvalidity = '', fidRefs = [], meta = {} }) {
  db.prepare(`
    INSERT INTO intake_source (sourceId, kind, externalId, uidvalidity, fidRefs, json) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(sourceId) DO UPDATE SET uidvalidity = excluded.uidvalidity, fidRefs = excluded.fidRefs, json = excluded.json
  `).run(sourceId, kind, externalId, uidvalidity, JSON.stringify(fidRefs), JSON.stringify(meta))
}

export function listItemsImpl(db, { cursor = '', limit = 50, status = '', sourceKind = '' } = {}) {
  const cap = Math.min(Math.max(Number(limit) || 50, 1), 200)
  const offset = cursor ? Math.max(Number(cursor) || 0, 0) : 0
  const clauses = [], params = []
  if (status) { clauses.push('status = ?'); params.push(status) }
  if (sourceKind) { clauses.push('sourceKind = ?'); params.push(sourceKind) }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  const rows = db.prepare(`SELECT * FROM intake_item ${where} ORDER BY receivedAt DESC, itemID LIMIT ? OFFSET ?`).all(...params, cap, offset)
  const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM intake_item ${where}`).get(...params).n)
  return {
    items: rows.map(rowToItem), total, nextCursor: offset + rows.length < total ? String(offset + rows.length) : null,
    sources: db.prepare('SELECT * FROM intake_source').all().map((s) => ({
      sourceId: s.sourceId, kind: s.kind, externalId: s.externalId, uidvalidity: s.uidvalidity,
      fidRefs: JSON.parse(s.fidRefs || '[]'), meta: JSON.parse(s.json || '{}'),
    })),
  }
}

export const getItemImpl = (db, itemID) => rowToItem(db.prepare('SELECT * FROM intake_item WHERE itemID = ?').get(String(itemID || '')))

function collectWatchCandidates(root) {
  const seenRel = new Set(), skipped = []
  const walk = (cur) => {
    let entries = []
    try { entries = readdirSync(cur, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (e.name.startsWith('.')) { skipped.push(e.name); continue }
      const full = join(cur, e.name)
      if (e.isDirectory()) { if (!IGNORED_DIRS.has(e.name)) walk(full); continue }
      if (!e.isFile()) continue
      const rel = relative(root, full).split(sep).join('/')
      if (SKIP_WATCH_SUFFIXES.some((sfx) => e.name.toLowerCase().endsWith(sfx))) skipped.push(rel)
      else seenRel.add(rel)
    }
  }
  walk(root)
  return { seenRel, skipped }
}

function recordStableWatchItem(ctx, root, rel, second, added) {
  const existing = ctx.db.prepare("SELECT * FROM intake_item WHERE sourceKind = 'watch_dir' AND dirRelPath = ?").get(rel)
  const ts = ctx.now()
  if (existing) {
    const sql = existing.status === 'missing'
      ? "UPDATE intake_item SET status = 'pending', size = ?, mtime = ?, updatedAt = ? WHERE itemID = ?"
      : 'UPDATE intake_item SET size = ?, mtime = ?, updatedAt = ? WHERE itemID = ?'
    ctx.db.prepare(sql).run(second.size, second.mtime, ts, existing.itemID)
    return
  }
  const itemID = `inb_${sha256Hex(`watch_dir|${rel}|${second.mtime}`).slice(0, 20)}`
  const origName = basename(rel)
  ctx.db.prepare(`
    INSERT INTO intake_item (itemID, sourceKind, dirRelPath, sourcePath, size, mtime, status, origName, receivedAt, reviewHint, updatedAt)
    VALUES (?, 'watch_dir', ?, ?, ?, ?, 'pending', ?, ?, ?, ?)
  `).run(itemID, rel, join(root, rel), second.size, second.mtime, origName, ts, computeReviewHint(origName), ts)
  added.push(itemID)
}

export async function scanOnceImpl(ctx, dir, { signal, waitMs = ctx.stableWaitMs } = {}) {
  const root = resolve(String(dir || ''))
  if (!existsSync(root) || !statSync(root).isDirectory()) throw inboxError('inbox_dir_invalid', `观察目录不存在或不是目录: ${root}`, 400)
  if (ctx.allowedDirs.length > 0 && !ctx.allowedDirs.some((base) => isInsideDir(root, base))) {
    throw inboxError('inbox_dir_forbidden', `观察目录不在允许白名单内: ${root}`, 403)
  }
  const startedAt = ctx.now(), scanId = `scan_${randomUUID().slice(0, 12)}`
  const { seenRel, skipped } = collectWatchCandidates(root)
  const firstStats = new Map(), added = [], unstable = [], missing = []
  for (const rel of seenRel) {
    if (signal?.aborted) throw inboxError('inbox_cancelled', '扫描已取消', 499)
    try {
      const st = lstatSync(join(root, rel))
      if (st.isFile() && !st.isSymbolicLink()) firstStats.set(rel, { size: st.size, mtime: Math.floor(st.mtimeMs) })
    } catch { /* vanished */ }
  }
  await sleep(waitMs, signal)
  for (const [rel, first] of firstStats.entries()) {
    if (signal?.aborted) {
      ctx.materialJobs?.recordExternalJob?.({ id: scanId, kind: 'inbox-scan', status: 'cancelled', progress: { done: added.length, total: firstStats.size } })
      throw inboxError('inbox_cancelled', '扫描已取消', 499)
    }
    let second
    try {
      const st = lstatSync(join(root, rel))
      if (!st.isFile() || st.isSymbolicLink()) continue
      second = { size: st.size, mtime: Math.floor(st.mtimeMs) }
    } catch { continue }
    if (second.size !== first.size || second.mtime !== first.mtime) { unstable.push(rel); continue }
    recordStableWatchItem(ctx, root, rel, second, added)
  }
  for (const row of ctx.db.prepare("SELECT itemID, dirRelPath, sourcePath, status FROM intake_item WHERE sourceKind = 'watch_dir'").all()) {
    if (row.sourcePath && isInsideDir(row.sourcePath, root) && !seenRel.has(row.dirRelPath) && row.status !== 'missing') {
      ctx.db.prepare("UPDATE intake_item SET status = 'missing', updatedAt = ? WHERE itemID = ?").run(ctx.now(), row.itemID)
      missing.push(row.itemID)
    }
  }
  upsertSource(ctx.db, { sourceId: `watch:${pathNormKey(root)}`, kind: 'watch_dir', externalId: root, meta: { dir: root, lastScanAt: startedAt, addedCount: added.length, unstableCount: unstable.length, missingCount: missing.length } })
  ctx.materialJobs?.recordExternalJob?.({ id: scanId, kind: 'inbox-scan', status: 'completed', progress: { done: added.length, total: firstStats.size }, result: { added, unstable, missing, skipped } })
  return { scanId, dir: root, added, unstable, missing, skipped }
}

export function syncImapMessagesImpl(ctx, { accountId, uidvalidity, messages = [] }) {
  const acct = String(accountId || '').trim()
  if (!acct) throw inboxError('imap_account_missing', '缺少 IMAP accountId', 400)
  const nextUv = String(uidvalidity || '1')
  const cur = ctx.db.prepare('SELECT * FROM intake_imap_cursors WHERE accountId = ?').get(acct)
  const uidvalidityReset = Boolean(cur && cur.uidvalidity && cur.uidvalidity !== nextUv)
  let maxUid = uidvalidityReset ? 0 : Number(cur?.lastUid || 0)
  const ingested = [], ts = ctx.now()
  for (const msg of messages) {
    const uid = Number(msg.uid || 0)
    if (!uidvalidityReset && cur && uid <= Number(cur.lastUid || 0)) continue
    const msgUv = String(msg.uidvalidity || nextUv)
    const itemID = `mail_${sha256Hex(`imap|${acct}|${msgUv}|${uid}`).slice(0, 20)}`
    const bodyFull = String(msg.bodyTextFull ?? msg.textPreview ?? '')
    if (!ctx.db.prepare('SELECT itemID FROM intake_item WHERE itemID = ?').get(itemID)) {
      const origName = `${msg.subject || `mail-${uid}`}.eml`
      ctx.db.prepare(`
        INSERT INTO intake_item (itemID, sourceKind, accountId, uid, uidvalidity, dirRelPath, sourcePath, size, mtime, status, origName,
          receivedAt, docText, bodyFull, bodyHtml, attachmentsJson, reviewHint, updatedAt)
        VALUES (?, 'imap', ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        itemID, acct, uid, msgUv, `${acct}/${msgUv}/${uid}.eml`, msg.sourcePath || '',
        Number(msg.rawSize || Buffer.byteLength(bodyFull)), ts, origName, ts,
        String(msg.textPreview ?? msg.bodyTextFull ?? '').slice(0, 2000), bodyFull, String(msg.bodyHtml ?? ''),
        JSON.stringify(Array.isArray(msg.attachments) ? msg.attachments : []), computeReviewHint(origName), ts,
      )
      ingested.push(itemID)
    }
    if (uid > maxUid) maxUid = uid
  }
  ctx.db.prepare(`
    INSERT INTO intake_imap_cursors (accountId, uidvalidity, lastUid, updatedAt) VALUES (?, ?, ?, ?)
    ON CONFLICT(accountId) DO UPDATE SET uidvalidity = excluded.uidvalidity, lastUid = excluded.lastUid, updatedAt = excluded.updatedAt
  `).run(acct, nextUv, maxUid, ts)
  upsertSource(ctx.db, { sourceId: `imap:${acct}`, kind: 'imap', externalId: acct, uidvalidity: nextUv, fidRefs: ingested, meta: { accountId: acct, uidvalidity: nextUv, lastUid: maxUid, uidvalidityReset, lastSyncAt: ts } })
  return { accountId: acct, uidvalidity: nextUv, lastUid: maxUid, uidvalidityReset, ingested }
}

async function processPackageAttachments(ctx, key, existing, attachments, fetchAttachment) {
  const savedByName = new Map((existing ? JSON.parse(existing.attachmentsJson || '[]') : []).map((a) => [a.filename, a]))
  const docIds = [...(existing ? JSON.parse(existing.documentIdsJson || '[]') : [])], missing = []
  for (const att of attachments) {
    const fname = String(att.filename || att.name || 'attachment')
    if (savedByName.has(fname)) continue
    try {
      const fetched = typeof fetchAttachment === 'function' ? await fetchAttachment(att) : att
      if (!fetched || fetched.status === 404) { missing.push({ filename: fname, status: 404, error: 'attachment_not_found' }); continue }
      let docId = fetched.documentId || ''
      if (!docId && ctx.docs?.importDocument) {
        const res = await ctx.docs.importDocument({ externalKey: `pkg:${key}:${fname}`, title: fname, content: String(fetched.content || '') })
        docId = res.documentId || res.document?.id || ''
      }
      savedByName.set(fname, { filename: fname, status: 'saved', documentId: docId })
      if (docId && !docIds.includes(docId)) docIds.push(docId)
    } catch (err) {
      missing.push({ filename: fname, status: err?.status || 500, error: err?.message || String(err) })
    }
  }
  return { savedList: [...savedByName.values()], missing, docIds, status: missing.length > 0 ? 'partial' : 'completed' }
}

export async function convertMessageToPackageImpl(ctx, { messageKey, attachments = [], fetchAttachment, expectedRevision }) {
  const key = String(messageKey || '').trim()
  if (!key) throw inboxError('message_key_missing', '缺少 messageKey', 400)
  if (ctx.inFlightPackages.has(key)) return ctx.inFlightPackages.get(key)
  const work = (async () => {
    const existing = ctx.db.prepare('SELECT * FROM intake_message_packages WHERE messageKey = ?').get(key)
    if (existing && expectedRevision !== undefined && Number(existing.revision) !== Number(expectedRevision)) {
      throw inboxError('draft_revision_conflict', `草稿版本冲突（期望 ${expectedRevision}，当前 ${existing.revision}），原附件仍可预览`, 409)
    }
    const { savedList, missing, docIds, status } = await processPackageAttachments(ctx, key, existing, attachments, fetchAttachment)
    const ts = ctx.now()
    if (existing) {
      const nextRev = Number(existing.revision) + 1
      ctx.db.prepare('UPDATE intake_message_packages SET status = ?, attachmentsJson = ?, missingAttachmentsJson = ?, documentIdsJson = ?, revision = ?, updatedAt = ? WHERE packageId = ?')
        .run(status, JSON.stringify(savedList), JSON.stringify(missing), JSON.stringify(docIds), nextRev, ts, existing.packageId)
      return { packageId: existing.packageId, messageKey: key, status, attachments: savedList, missingAttachments: missing, documentIds: docIds, revision: nextRev, reused: true }
    }
    const packageId = `pkg_${sha256Hex(key).slice(0, 16)}`
    ctx.db.prepare('INSERT INTO intake_message_packages (packageId, messageKey, status, attachmentsJson, missingAttachmentsJson, documentIdsJson, revision, error, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, 1, \'\', ?, ?)')
      .run(packageId, key, status, JSON.stringify(savedList), JSON.stringify(missing), JSON.stringify(docIds), ts, ts)
    return { packageId, messageKey: key, status, attachments: savedList, missingAttachments: missing, documentIds: docIds, revision: 1, reused: false }
  })()
  ctx.inFlightPackages.set(key, work)
  try { return await work } finally { ctx.inFlightPackages.delete(key) }
}

export function confirmSplitImportImpl(ctx, plan, { selectedDirs, rebindExistingCaseId = '' } = {}) {
  const rootKey = pathNormKey(plan.root)
  const existing = ctx.db.prepare('SELECT * FROM intake_split_imports WHERE rootKey = ?').get(rootKey)
  if (existing) {
    return { skippedDuplicate: true, preservedCaseId: rebindExistingCaseId || '', cases: JSON.parse(existing.casesJson || '[]'), sharedRefs: JSON.parse(existing.sharedRefsJson || '[]') }
  }
  const chosen = Array.isArray(selectedDirs) ? plan.cases.filter((c) => selectedDirs.includes(c.dir)) : plan.cases.filter((c) => c.defaultSelected)
  const sharedRefs = (plan.sharedDirs || []).map((dir) => ({ sourceId: `shared_${sha256Hex(pathNormKey(dir)).slice(0, 12)}`, dir }))
  const sourceIds = sharedRefs.map((s) => s.sourceId)
  const createdCases = chosen.map((cand) => {
    const caseId = ctx.cases?.createDraftCaseWithLinks
      ? ctx.cases.createDraftCaseWithLinks({ title: cand.suggestedName, sourceFolder: cand.dir }, sourceIds).id
      : `draft_${sha256Hex(pathNormKey(cand.dir)).slice(0, 12)}`
    return { dir: cand.dir, caseId, title: cand.suggestedName, sharedSourceIds: sourceIds, queuedFiles: cand.docCount }
  })
  ctx.db.prepare('INSERT INTO intake_split_imports (rootKey, rootPath, casesJson, sharedRefsJson, importedAt) VALUES (?, ?, ?, ?, ?)')
    .run(rootKey, plan.root, JSON.stringify(createdCases), JSON.stringify(sharedRefs), ctx.now())
  return { skippedDuplicate: false, cases: createdCases, sharedRefs }
}
