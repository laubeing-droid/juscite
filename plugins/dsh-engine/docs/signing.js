/**
 * P03-W12（A0070 / A0099 / A0215 / A0273 / A0393 / A0507 / U0061）：
 * PDF 批注/表单持久化、AcroForm /Sig 手写签名域嵌入、自签直通、真实 PKCS#7/CMS 验签与生命周期动作。
 */
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DOCX_READONLY_HINT } from './shared/constants.js'
import { readJson } from './shared/utils.js'
import { createSignaturesService } from './signatures.js'
import { signingError, runPythonJson } from './signing/py-runner.js'
import { PY_INSPECT_ACROFORM } from './signing/py-annotations.js'
import { PY_VERIFY_PDF_SIG } from './signing/py-verify-cms.js'
import { initSigningSchema, getAnnotationsOp, saveAnnotationsOp, fillPdfSignatureFieldsOp, selfSignOp } from './signing/annotations-ops.js'
import { createAuditLogger, listAuditOp, listArtifactsOp, createLifecycleOps, createDocMetaOps } from './signing/lifecycle-ops.js'

export { DOCX_READONLY_HINT }

export function inspectPdfAcroForm(pdfPath) {
  if (!pdfPath || !existsSync(pdfPath)) throw signingError('pdf_missing', `PDF 文件不存在：${pdfPath}`, 400)
  return runPythonJson(PY_INSPECT_ACROFORM, [pdfPath])
}

export function verifyPdfSignatureBytes({ pdfPath, expectedHash = '' } = {}) {
  if (!pdfPath || !existsSync(pdfPath)) throw signingError('pdf_missing', `待验签 PDF 文件不存在：${pdfPath}`, 400)
  return runPythonJson(PY_VERIFY_PDF_SIG, [pdfPath, String(expectedHash || '')])
}

export function createSigningService({ db, docs }) {
  const sigSvc = createSignaturesService({ db, docs })
  const outDir = join(docs.exportRoot(), '..', 'signing-artifacts')
  mkdirSync(outDir, { recursive: true })
  initSigningSchema(db)
  const logAudit = createAuditLogger(db)
  const lifecycle = createLifecycleOps(db, sigSvc, logAudit)
  const docMeta = createDocMetaOps(db, sigSvc, logAudit)
  return {
    signatures: sigSvc,
    inspectPdfAcroForm,
    getAnnotations: (id) => getAnnotationsOp(db, id),
    saveAnnotations: (opts) => saveAnnotationsOp(db, outDir, opts),
    fillPdfSignatureFields: (opts) => fillPdfSignatureFieldsOp(outDir, opts),
    selfSign: (opts) => selfSignOp(db, sigSvc, logAudit, opts),
    verifyPdfSignature: verifyPdfSignatureBytes,
    ...lifecycle,
    ...docMeta,
    listAudit: (id) => listAuditOp(db, id),
    listArtifacts: (id) => listArtifactsOp(db, id),
  }
}

function makeSigningWrap(json) {
  return (fn) => async (req) => {
    try { return await fn(req) }
    catch (err) {
      return json({
        ok: false, code: err?.code || 'signing_error', reason_code: err?.code || 'signing_error',
        error: err?.message || '签署服务错误',
        ...(err?.currentRevision !== undefined ? { currentRevision: err.currentRevision } : {}),
        ...(err?.expectedRevision !== undefined ? { expectedRevision: err.expectedRevision } : {}),
        ...(err?.missingFields ? { missingFields: err.missingFields } : {}),
        ...(err?.errors ? { errors: err.errors } : {}),
        ...(err?.hint ? { hint: err.hint } : {}),
        ...(err?.ownerId !== undefined ? { ownerId: err.ownerId } : {}),
        ...(err?.requestId ? { requestId: err.requestId } : {}),
        ...(err?.status ? { status: err.status } : {}),
      }, Number(err?.docsStatus) || 500)
    }
  }
}

export function mountSigningRoutes(ctx, { db, apiRoute, json, docs }) {
  const svc = createSigningService({ db, docs })
  const actorOf = (req, b = {}) => req.headers.get('x-juscite-actor') || b.actorId || b.ownerId || ''
  const wrap = makeSigningWrap(json)
  const q = (req, name) => new URL(req.url, 'http://localhost').searchParams.get(name) || ''
  const post = (path, fn) => apiRoute(path, ['POST'], wrap(async (req) => json(await fn(await readJson(req), req))))
  const get = (path, fn) => apiRoute(path, ['GET', 'HEAD'], wrap(async (req) => fn(req)))

  post('/signing/inspect', (b) => svc.inspectPdfAcroForm(b.pdfPath))
  post('/signing/annotations/save', (b, req) => svc.saveAnnotations({ ...b, actorId: actorOf(req, b) || 'local' }))
  get('/signing/annotations/get', (req) => json({ ok: true, state: svc.getAnnotations(q(req, 'documentId')) }))
  post('/signing/fill', (b) => svc.fillPdfSignatureFields(b))
  post('/signing/self-sign', (b, req) => svc.selfSign({ ...b, ownerId: actorOf(req, b) || 'local' }))
  post('/signing/verify', (b) => svc.verifyPdfSignature({ pdfPath: b.pdfPath, expectedHash: b.expectedHash }))
  post('/signing/link/create', (b, req) => svc.createShareLink({ requestId: b.requestId, ownerId: actorOf(req, b), expiresAt: b.expiresAt }))
  get('/signing/link/check', (req) => { const res = svc.checkShareLink({ token: q(req, 'token'), nowIso: q(req, 'nowIso') }); return json(res, res.ok ? 200 : 409) })
  post('/signing/extend', (b, req) => svc.extendExpiry({ id: b.id, expiresAt: b.expiresAt, ownerId: actorOf(req, b) }))
  post('/signing/revoke', (b, req) => svc.revokeLink({ id: b.id, ownerId: actorOf(req, b), reason: b.reason }))
  post('/signing/decline', (b) => svc.declineRequest({ id: b.id, recipientId: b.recipientId, reason: b.reason }))
  post('/signing/recreate', (b, req) => svc.recreateDocument({ id: b.id, ownerId: actorOf(req, b) }))
  post('/signing/rename', (b, req) => svc.renameDocument({ id: b.id, title: b.title, ownerId: actorOf(req, b) }))
  post('/signing/archive', (b, req) => svc.archiveDocument({ id: b.id, ownerId: actorOf(req, b) }))
  get('/signing/audit', (req) => json({ ok: true, items: svc.listAudit(q(req, 'requestId')) }))
  get('/signing/artifacts', (req) => json({ ok: true, items: svc.listArtifacts(q(req, 'requestId')) }))
}
