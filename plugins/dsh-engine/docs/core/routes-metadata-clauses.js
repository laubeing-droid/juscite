// Reviews lock/undo/precheck, DOCX metadata parts, change-requests, clauses, and contract-history routes.
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createReviewsService } from '../reviews.js'
import { createDocxMetadata, claimsSignedOff, projectClauses } from '../docx-metadata.js'
import { createChangeRequestService } from '../change-requests.js'
import { createClausesService } from '../clauses.js'
import { createDocContractReviews } from '../contract-reviews.js'
import { createContractHistoryService } from '../contract-history.js'
import { mountTranslation } from '../translation.js'
import { mountReviewDelivery } from '../review-delivery.js'
import { mountInlineCompletion } from '../inline-completion.js'
import { businessRequest } from '../playbooks.js'
import { str, docsError } from '../shared/utils.js'

function documentBytesOf(body) {
  const b64 = body.contentBase64 ?? body.content_base64
  if (typeof b64 !== 'string' || !b64) throw docsError('请提供 DOCX 原件（contentBase64）')
  const bytes = Buffer.from(b64, 'base64')
  if (!bytes.length || bytes.toString('base64') !== b64) throw docsError('DOCX 文件数据无效')
  return bytes
}

async function assertExportableSigned(db, meta, body, bytes) {
  if (!claimsSignedOff(body.stamp?.status)) return
  const docId = str(body.documentId ?? body.document_id ?? '')
  if (docId && db.prepare("SELECT id FROM docx_reviews WHERE document_id=? AND status='generating'").get(docId)) {
    throw docsError('该文书有进行中的审查（pending review）：不能导出「已签核」字样', 409)
  }
  const ledger = await meta.ledgerCheck(bytes)
  if (!(ledger.present && ledger.ledger?.status === 'signed_off' && ledger.integrityState === 'verified')) {
    throw docsError('导出带「已签核」字样须有对应状态：文件内治理台账须为 signed_off 且完整性 verified（防篡改不防剥离，均不等授权证明）', 409)
  }
}

function mountDocxMetadataRoutes({ db, docs, meta, apiRoute, json }) {
  apiRoute('/docx-metadata/stamp', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, bytes = documentBytesOf(b)
    if (b.action === 'read') { const d = await meta.readReviewStamp(bytes); return json({ ok: true, present: d.present, properties: d.properties, juscite: d.juscite, legacy: d.legacy, source: d.source }) }
    await assertExportableSigned(db, meta, b, bytes)
    return json({ ok: true, contentBase64: (await meta.stampReview(bytes, b.stamp)).toString('base64'), stamp: b.stamp })
  })
  apiRoute('/docx-metadata/snapshot', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, bytes = documentBytesOf(b), docId = str(b.documentId ?? b.document_id ?? '')
    const curRev = docId ? (docs.getDocument(docId)?.revision ?? null) : null
    if (b.action === 'write') {
      if (!b.snapshot || typeof b.snapshot !== 'object') throw docsError('snapshot.write 需要 snapshot 对象')
      if (typeof b.snapshot.decisions !== 'object' || b.snapshot.decisions === null) throw docsError('审查快照需要 decisions（独立决定集）')
      return json({ ok: true, contentBase64: (await meta.snapshotWrite(bytes, b.snapshot)).toString('base64'), snapshot: b.snapshot })
    }
    const { present, snapshot } = await meta.snapshotRead(bytes)
    const stale = Boolean(present && snapshot && curRev !== null && Number.isSafeInteger(Number(snapshot.sourceRevision)) && Number(snapshot.sourceRevision) !== Number(curRev))
    return json({ ok: true, present, snapshot: present ? snapshot : null, ...(present && !snapshot ? { reason: '快照部件存在但载荷无效：不恢复、不触发审查已完成' } : {}), stale })
  })
  apiRoute('/docx-metadata/negotiation', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, bytes = documentBytesOf(b)
    if (b.action === 'write') { const proj = projectClauses(b.items); return json({ ok: true, contentBase64: (await meta.negotiationWrite(bytes, proj)).toString('base64'), projection: proj }) }
    const { present, state } = await meta.negotiationRead(bytes)
    return json({ ok: true, present, state, candidateOnly: true, note: present ? '回稿旧 XML 只作候选：请对照 cases 条款主档人工核对，不自动覆盖本地较新轮次' : '' })
  })
  apiRoute('/docx-metadata/ledger', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, bytes = documentBytesOf(b)
    if (b.action === 'append') {
      if (!Array.isArray(b.entries) || !b.entries.length) throw docsError('ledger.append 需要 entries（事件数组）')
      const { output, ledger, integrityState } = await meta.ledgerAppendBytes(bytes, b.entries, b.status ? { status: String(b.status) } : {})
      return json({ ok: true, contentBase64: output.toString('base64'), ledger, integrity: integrityState })
    }
    const { present, ledger, integrityState } = await meta.ledgerCheck(bytes)
    return json({ ok: true, present, ledger, integrity: integrityState, caveat: 'hash 可重算、整 part 可剥：verified 只表示 payload 与 hash 匹配，不代表法律正确/授权身份/未被剥离' })
  })
  apiRoute('/docx-metadata/verify', ['POST'], async (req) => {
    const bytes = documentBytesOf((await req.json()) ?? {})
    const [stamp, snap, neg, ledger] = await Promise.all([meta.readReviewStamp(bytes), meta.snapshotRead(bytes), meta.negotiationRead(bytes), meta.ledgerCheck(bytes)])
    return json({ ok: true, stamp, snapshot: { present: snap.present, snapshot: snap.snapshot }, negotiation: { present: neg.present, state: neg.state }, ledger })
  })
}

export function mountMetadataAndClauses(ctx, { db, docs, docxService, apiRoute, json }) {
  mountInlineCompletion(ctx, { apiRoute, json, businessRequest })
  const reviews = createReviewsService({ db, docs, docx: docxService })
  apiRoute('/reviews/lock', ['POST'], async (req) => json(reviews.submitReview(await req.json())))
  apiRoute('/reviews/undo', ['POST'], async (req) => json(reviews.undoReviewResult(await req.json())))
  apiRoute('/reviews/precheck', ['POST'], async (req) => json(await reviews.precheck(await req.json())))
  const reviewWorkerPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'review-worker.py')
  const meta = createDocxMetadata({ reviewWorkerPath })
  mountDocxMetadataRoutes({ db, docs, meta, apiRoute, json })
  const changeRequests = createChangeRequestService({ db, docs })
  apiRoute('/change-requests/create', ['POST'], async (req) => json(changeRequests.create(await req.json())))
  apiRoute('/change-requests/approve', ['POST'], async (req) => json(changeRequests.approve(await req.json())))
  apiRoute('/change-requests/reject', ['POST'], async (req) => json(changeRequests.reject(await req.json())))
  apiRoute('/change-requests/pending', ['GET', 'HEAD'], async (req) => json(changeRequests.listPending(Object.fromEntries(new URL(req.url).searchParams))))
  const clauses = createClausesService({ db, docs })
  createDocContractReviews({ db, docs, docx: docxService })
  const contractHistory = createContractHistoryService({ db, docs })
  apiRoute('/clauses/create', ['POST'], async (req) => json(clauses.create((await req.json()) ?? {})))
  apiRoute('/clauses', ['GET', 'HEAD'], async () => json({ ok: true, clauses: clauses.list() }))
  apiRoute('/clauses/update', ['POST'], async (req) => json(clauses.update((await req.json()) ?? {})))
  apiRoute('/clauses/rung', ['POST'], async (req) => json(clauses.appendRung((await req.json()) ?? {})))
  apiRoute('/clauses/append-playbook', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, clause = clauses.list().find((i) => i.id === String(b.clauseId ?? ''))
    if (!clause) return json({ ok: false, error: 'not_found', message: '条款不存在，未追加 playbook' }, 404)
    return json(await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/contract-reviews/append-playbook', { playbookId: b.playbookId, clauseId: clause.id, clauseKey: clause.clauseKey, edited: clause.body, priority: clause.priority, sourceDocumentId: clause.sourceDocumentId, sourceRevision: clause.sourceRevision }))
  })
  apiRoute('/contract-history/input', ['POST'], async (req) => json(contractHistory.buildAmendmentInput((await req.json()) ?? {})))
  apiRoute('/contract-history/trace', ['POST'], async (req) => json(contractHistory.indexTrace((await req.json()) ?? {})))
  mountTranslation(ctx, { db, docx: docxService, apiRoute, json })
  mountReviewDelivery(ctx, { db, docs, apiRoute, json })
  return { meta }
}
