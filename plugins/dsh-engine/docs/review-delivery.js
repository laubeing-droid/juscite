/**
 * P02-W09 A0032/A0033/A0034 + P02-W59 A0329/A0330/A0336 + P04-W10/W12：
 * 文书交付服务、合规成套 manifest、以及纯函数导出面。
 */
import { fail, nowIso, parseJsonArray, str } from './shared/utils.js'
const newId = prefix => `${prefix}_${globalThis.crypto.randomUUID()}`
import {
  assessConsentGate, assessPiaOutcome, attendanceFromInvites, checkLength, COMPLIANCE_KINDS,
  countWords, DELIVERY_KINDS, reconcileRecipients, tallyItem,
} from './deliveries/review-checks.js'
import {
  buildGroups, buildNativeInventory, classifyEffect, clusterPositions, memoToMarkdown,
  natureOf, onePageTable, QUALITY_STAGES, qualityStages, qualityVerdict, reconcileCounts,
} from './deliveries/review-analysis.js'

export {
  countWords, checkLength, reconcileRecipients, assessConsentGate, attendanceFromInvites, tallyItem, assessPiaOutcome,
  classifyEffect, buildNativeInventory, clusterPositions, reconcileCounts, onePageTable,
  natureOf, buildGroups, memoToMarkdown, QUALITY_STAGES, qualityStages, qualityVerdict,
}

const assertNotAborted = signal => { if (signal?.aborted) fail('起草已取消：未产出任何交付记录，无半成品') }

const toDelivery = row => row === undefined ? undefined : {
  id: row.id, review_id: row.review_id, review_revision: Number(row.review_revision),
  kind: row.kind, audience: row.audience, channel: row.channel, language: row.language,
  internal_notes: row.internal_notes, clean_copy: row.clean_copy,
  length: { cap: Number(row.length_cap), words: Number(row.length_words), pass: Number(row.length_pass) === 1 },
  recipients: parseJsonArray(row.recipients), status: row.status, document_id: row.document_id,
  sent_evidence: row.sent_evidence, gate: row.gate, source_of: row.source_of,
  conditions: parseJsonArray(row.conditions), created_at: row.created_at, updated_at: row.updated_at,
}

function sourceDocumentOf(docs, reviewId, revision) {
  const documentId = str(reviewId)
  if (!documentId) fail('缺少来源审查/文书 id（缺 seed 不编造）')
  let document
  try { document = docs.getDocument(documentId) } catch { fail(`来源审查/文书不存在: ${documentId}`, 404) }
  const expected = Number(revision)
  if (Number.isSafeInteger(expected) && expected > 0 && expected !== Number(document.revision)) {
    fail(`来源已有新版本（当前 r${document.revision}，请求 r${expected}），请重新读取后再交付`, 409)
  }
  return document
}

function doCreateSnapshot({ db, docs, rowById }, input = {}) {
  assertNotAborted(input.signal)
  const kind = str(input.kind)
  if (!DELIVERY_KINDS.includes(kind)) fail(`kind 只能是 ${DELIVERY_KINDS.join('/')}: ${kind}`)
  const audience = str(input.audience)
  if (!audience) fail('缺少受众/会议/决议缺项说明（缺受众不编造）')
  const document = sourceDocumentOf(docs, input.review_id ?? input.reviewId, input.revision)
  const channel = str(input.channel) || 'email', cleanCopy = str(input.clean_copy ?? input.cleanCopy)
  const check = checkLength({ text: cleanCopy, channel }), timestamp = nowIso(), id = newId('delivery')
  const gate = kind === 'written-consent'
    ? assessConsentGate({ category: input.category, sameDay: input.same_day ?? input.sameDay, hasSeed: input.has_seed ?? input.hasSeed, hasRepository: input.has_repository ?? input.hasRepository }).gate
    : ''
  db.prepare(`INSERT INTO review_deliveries
    (id, review_id, review_revision, kind, audience, channel, language, internal_notes, clean_copy,
     length_cap, length_words, length_pass, recipients, status, gate, source_of, conditions, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`).run(
    id, document.id, Number(document.revision), kind, audience, channel, str(input.language),
    str(input.internal_notes ?? input.internalNotes), cleanCopy, check.cap, check.words, check.pass ? 1 : 0,
    JSON.stringify(Array.isArray(input.recipients) ? input.recipients : []), gate,
    `review:${document.id}@${document.revision}`, JSON.stringify(Array.isArray(input.conditions) ? input.conditions : []), timestamp, timestamp,
  )
  return { ok: true, delivery: toDelivery(rowById(id)), length: check }
}

function doRegisterDelivery({ db, docs, rowById, requireDelivery }, input = {}) {
  assertNotAborted(input.signal)
  const delivery = requireDelivery(input.id ?? input.delivery_id)
  if (delivery.status === 'registered' || delivery.status === 'sent') fail(`该交付已登记（${delivery.status}），不重复登记`)
  if (delivery.clean_copy === '') fail('清洁稿为空，不登记空交付')
  sourceDocumentOf(docs, delivery.review_id, input.expected_revision ?? input.expectedRevision)
  const lengthPass = Number.isInteger(input.limit) && input.limit > 0
    ? checkLength({ text: delivery.clean_copy, channel: delivery.channel, limit: input.limit })
    : checkLength({ text: delivery.clean_copy, channel: delivery.channel })
  if (!lengthPass.pass) fail(`长度核销未过（${lengthPass.message}），拒收后再压缩`)
  const registered = docs.createDocument({
    title: input.title || `${delivery.audience} · ${delivery.kind}`, kind: delivery.kind, content: delivery.clean_copy,
    artifact_role: 'deliverable', source_of: `review:${delivery.review_id}@${delivery.review_revision}`,
    deliverable_batch: delivery.id, case_id: input.case_id ?? input.caseId,
  })
  db.prepare(`UPDATE review_deliveries SET status = 'registered', document_id = ?,
    length_cap = ?, length_words = ?, length_pass = 1, updated_at = ? WHERE id = ?`)
    .run(registered.id, lengthPass.cap, lengthPass.words, nowIso(), delivery.id)
  return { ok: true, delivery: toDelivery(rowById(delivery.id)), document: registered, length: lengthPass }
}

function doReconcile({ docs, requireDelivery }, input = {}) {
  const delivery = requireDelivery(input.id ?? input.delivery_id)
  const length = checkLength({ text: delivery.clean_copy, channel: delivery.channel })
  const recipients = reconcileRecipients({ targets: delivery.recipients, produced: [delivery.audience] })
  const regDoc = delivery.document_id === '' ? undefined : docs.getDocument(delivery.document_id)
  return {
    ok: true, delivery_id: delivery.id, length, recipients,
    canClaimTracked: delivery.status === 'registered' && recipients.complete,
    canClaimSent: delivery.status === 'sent',
    unverified: [
      ...(!length.pass ? [`长度未过核销：${length.message}`] : []),
      ...(recipients.missing.length > 0 ? [`收件人未覆盖：${recipients.missing.join('、')}`] : []),
      ...(delivery.status !== 'registered' && delivery.status !== 'sent' ? ['未真实登记：不得写 tracked/已发送'] : []),
    ],
    registered_document: regDoc === undefined ? undefined : { id: regDoc.id, revision: regDoc.revision, artifact_role: regDoc.artifact_role },
  }
}

function doCreatePlainLanguageDerived(docs, input = {}) {
  assertNotAborted(input.signal)
  const document = sourceDocumentOf(docs, input.document_id ?? input.documentId, input.revision)
  const explanation = str(input.explanation ?? input.content)
  if (!explanation) fail('缺少白话解释文本（由模型会话产出后传入，不在此生成）')
  const derived = docs.createDocument({
    title: input.title || `${document.title} 白话解释`, kind: 'plain-language-explanation', content: explanation,
    artifact_role: 'deliverable', source_of: `derived:${document.id}@${document.revision}`,
    deliverable_batch: input.deliverable_batch ?? input.deliverableBatch, case_id: input.case_id ?? input.caseId,
  })
  return { ok: true, derived, canonical: { id: document.id, revision: document.revision, unchanged: true } }
}

export function createReviewDeliveryService({ db, docs } = {}) {
  if (!db || typeof docs?.createDocument !== 'function') fail('review-delivery 需要 docs 库与文书服务注入', 500)
  db.exec(`CREATE TABLE IF NOT EXISTS review_deliveries (
    id TEXT PRIMARY KEY, review_id TEXT NOT NULL, review_revision INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL, audience TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT '',
    internal_notes TEXT NOT NULL DEFAULT '', clean_copy TEXT NOT NULL DEFAULT '',
    length_cap INTEGER NOT NULL DEFAULT 0, length_words INTEGER NOT NULL DEFAULT 0, length_pass INTEGER NOT NULL DEFAULT 1,
    recipients TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft',
    document_id TEXT NOT NULL DEFAULT '', sent_evidence TEXT NOT NULL DEFAULT '',
    gate TEXT NOT NULL DEFAULT '', source_of TEXT NOT NULL DEFAULT '', conditions TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_review_deliveries_review ON review_deliveries(review_id, kind)`)
  if (!db.prepare('PRAGMA table_info(review_deliveries)').all().some(c => c.name === 'conditions')) {
    db.exec("ALTER TABLE review_deliveries ADD COLUMN conditions TEXT NOT NULL DEFAULT '[]'")
  }
  const rowById = id => db.prepare('SELECT * FROM review_deliveries WHERE id = ?').get(str(id))
  const requireDelivery = id => { const d = toDelivery(rowById(id)); if (!d) fail(`交付草稿不存在: ${str(id)}`, 404); return d }
  const env = { db, docs, rowById, requireDelivery }
  return {
    createSnapshot: input => doCreateSnapshot(env, input),
    markPendingSignature(input = {}) {
      assertNotAborted(input.signal)
      const delivery = requireDelivery(input.id ?? input.delivery_id)
      if (delivery.status !== 'draft') fail(`只有草稿可转待签，当前 ${delivery.status}`)
      db.prepare("UPDATE review_deliveries SET status = 'pending_signature', updated_at = ? WHERE id = ?").run(nowIso(), delivery.id)
      return { ok: true, delivery: toDelivery(rowById(delivery.id)) }
    },
    registerDelivery: input => doRegisterDelivery(env, input),
    markSent(input = {}) {
      assertNotAborted(input.signal)
      const delivery = requireDelivery(input.id ?? input.delivery_id), evidence = str(input.evidence)
      if (delivery.status !== 'registered') fail(`只有已登记的交付可标已发送，当前 ${delivery.status}（未真实登记不写 tracked/已发送）`)
      if (!evidence) fail('缺少发送证据注记（如 SMTP message id / 收件回执编号）；无证据不写已发送')
      db.prepare("UPDATE review_deliveries SET status = 'sent', sent_evidence = ?, updated_at = ? WHERE id = ?").run(evidence, nowIso(), delivery.id)
      return { ok: true, delivery: toDelivery(rowById(delivery.id)) }
    },
    reconcile: input => doReconcile(env, input),
    createPlainLanguageDerived: input => doCreatePlainLanguageDerived(docs, input),
    listDeliveries(input = {}) {
      const reviewId = str(input.review_id ?? input.reviewId), kind = str(input.kind)
      const rows = (reviewId && kind
        ? db.prepare('SELECT * FROM review_deliveries WHERE review_id = ? AND kind = ? ORDER BY updated_at DESC LIMIT 200').all(reviewId, kind)
        : reviewId
          ? db.prepare('SELECT * FROM review_deliveries WHERE review_id = ? ORDER BY updated_at DESC LIMIT 200').all(reviewId)
          : db.prepare('SELECT * FROM review_deliveries ORDER BY updated_at DESC LIMIT 200').all())
      return { ok: true, items: rows.map(toDelivery) }
    },
    getDelivery: (input = {}) => ({ ok: true, delivery: requireDelivery(input.id ?? input.delivery_id) }),
  }
}

export function attachComplianceManifest(service, { db, docs } = {}) {
  if (!service || typeof db?.prepare !== 'function' || typeof docs?.getDocument !== 'function') fail('attachComplianceManifest 需要交付服务与 db/docs 注入', 500)
  const placeholders = COMPLIANCE_KINDS.map(() => '?').join(', ')
  service.complianceManifest = (input = {}) => {
    const reviewId = str(input.review_id ?? input.reviewId)
    if (!reviewId) fail('缺少来源审查/文书 id（缺 id 不出 manifest）')
    let current
    try { current = docs.getDocument(reviewId) } catch { fail(`来源审查/文书不存在: ${reviewId}`, 404) }
    const expected = Number(input.revision)
    if (Number.isSafeInteger(expected) && expected > 0 && expected !== Number(current.revision)) {
      fail(`来源已有新版本（当前 r${current.revision}，请求 r${expected}），请重新读取后再出 manifest`, 409)
    }
    const currentRevision = Number(current.revision)
    const rows = db.prepare(`SELECT * FROM review_deliveries WHERE review_id = ? AND kind IN (${placeholders}) ORDER BY created_at`).all(reviewId, ...COMPLIANCE_KINDS)
    const items = rows.map(row => ({
      id: row.id, kind: row.kind, status: row.status, audience: row.audience,
      review_revision: Number(row.review_revision), stale: Number(row.review_revision) < currentRevision,
      document_id: row.document_id, source_of: row.source_of, has_internal_notes: str(row.internal_notes) !== '',
      conditions: parseJsonArray(row.conditions),
    }))
    const separationChecks = rows.filter(r => str(r.internal_notes) !== '' && r.document_id !== '').map(row => {
      let registered
      try { registered = docs.getDocument(row.document_id) } catch { registered = undefined }
      const leaked = registered !== undefined && typeof registered.content === 'string' && registered.content.includes(str(row.internal_notes))
      return { delivery_id: row.id, document_id: row.document_id, internal_notes_separated: !leaked }
    })
    return {
      ok: true, review_id: reviewId, current_revision: currentRevision,
      manifest: {
        pia: items.filter(r => r.kind === 'pia'), policy_core: items.filter(r => r.kind === 'policy-core'),
        policy_supplements: items.filter(r => r.kind === 'policy-supplement'),
        internal_notes: rows.filter(r => str(r.internal_notes) !== '').map(r => ({ delivery_id: r.id, kind: r.kind, internal_notes: str(r.internal_notes), internal_only: true })),
        conditions: items.filter(r => r.conditions.length > 0).map(r => ({ delivery_id: r.id, items: r.conditions })),
      },
      same_revision: items.length > 0 && items.every(r => r.review_revision === items[0].review_revision),
      stale_ids: items.filter(r => r.stale).map(r => r.id),
      separation_ok: separationChecks.every(r => r.internal_notes_separated),
      separation_checks: separationChecks,
    }
  }
  return service
}

export function mountReviewDelivery(_ctx, { db, docs, apiRoute, json }) {
  const service = attachComplianceManifest(createReviewDeliveryService({ db, docs }), { db, docs })
  const query = request => Object.fromEntries(new URL(request.url).searchParams)
  apiRoute('/review-deliveries/snapshot', ['POST'], async request => json(service.createSnapshot({ ...(await request.json()), signal: request.signal })))
  apiRoute('/review-deliveries/register', ['POST'], async request => json(service.registerDelivery({ ...(await request.json()), signal: request.signal })))
  apiRoute('/review-deliveries/sign-pending', ['POST'], async request => json(service.markPendingSignature(await request.json())))
  apiRoute('/review-deliveries/send', ['POST'], async request => json(service.markSent(await request.json())))
  apiRoute('/review-deliveries/reconcile', ['POST'], async request => json(service.reconcile(await request.json())))
  apiRoute('/review-deliveries/plain-language', ['POST'], async request => json(service.createPlainLanguageDerived({ ...(await request.json()), signal: request.signal })))
  apiRoute('/review-deliveries', ['GET', 'HEAD'], async request => json(service.listDeliveries(query(request))))
  apiRoute('/review-deliveries/get', ['GET', 'HEAD'], async request => json(service.getDelivery(query(request))))
  apiRoute('/review-deliveries/compliance-manifest', ['GET', 'HEAD'], async request => json(service.complianceManifest(query(request))))
  return service
}
