import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { processPdf, signPdfWithP12, verifySignedPdfBytes, sha256Hex } from '../upstream/esign-prep/pdf-process.js'
import { generateSignedCertificate } from '../upstream/esign-prep/GenerateCertificate.js'
import { parseJsonArray } from '../shared/utils.js'
import { sigError, inImmediateTx } from './common.js'
import { getRequestRow, getRequest, assertWorkflowOwner } from './workflow-schema.js'

function syncDocSignatureRequest(db, nowIso, reqRow, signedPath, certPath) {
  try {
    if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='doc_signature_requests'").get()) return
    if (db.prepare('SELECT id FROM doc_signature_requests WHERE id = ?').get(reqRow.id)) {
      db.prepare('UPDATE doc_signature_requests SET status = ?, signed_pdf_path = ?, certificate_pdf_path = ? WHERE id = ?').run('completed', signedPath || '', certPath || '', reqRow.id)
    } else {
      db.prepare(`INSERT INTO doc_signature_requests (id, document_id, document_revision, title, status, signed_pdf_path, certificate_pdf_path, created_at) VALUES (?, ?, ?, ?, 'completed', ?, ?, ?)`)
        .run(reqRow.id, reqRow.document_id, Number(reqRow.revision), reqRow.title || reqRow.document_id, signedPath || '', certPath || '', nowIso())
    }
  } catch {}
}

async function resolveSigningProfile(keychain, { signingProfileId, pfxBytes, passphrase } = {}) {
  if (pfxBytes) return { profileId: String(signingProfileId || 'inline-p12'), pfxBytes: Buffer.from(pfxBytes), passphrase: String(passphrase ?? '') }
  const pid = String(signingProfileId || '').trim()
  if (pid && keychain && typeof keychain.get === 'function') {
    const entry = await keychain.get(pid)
    if (entry && entry.pfxBytes) return { profileId: pid, pfxBytes: Buffer.from(entry.pfxBytes), passphrase: String(entry.passphrase ?? '') }
  }
  throw sigError('signing_profile_missing', '未提供可用的 P12 签署证书或 keychain profile', 400)
}

function resolveSourcePdfBytes(db, { pdfBytes, sourcePdfPath } = {}, reqRow) {
  if (pdfBytes) return Buffer.from(pdfBytes)
  if (sourcePdfPath && existsSync(sourcePdfPath)) return readFileSync(sourcePdfPath)
  if (reqRow?.source_artifact_id && existsSync(reqRow.source_artifact_id)) return readFileSync(reqRow.source_artifact_id)
  try {
    const row = db.prepare('SELECT pdf_path FROM doc_signature_drafts WHERE id = ?').get(reqRow.source_artifact_id)
    if (row?.pdf_path && existsSync(row.pdf_path)) return readFileSync(row.pdf_path)
  } catch {}
  throw sigError('source_pdf_missing', `找不到待签署源 PDF：${reqRow?.source_artifact_id || '(空)'}`, 400)
}

async function generateAndStoreCertificate(c, reqRow, opts = {}) {
  const { pfxBytes, passphrase = '', fontPath, logoPath = '', organization = '', outputDir = null, reason = 'Juscite Certificate of Completion' } = opts
  const participants = c.db.prepare('SELECT * FROM sign_participants WHERE request_id = ? ORDER BY sequence ASC, created_at ASC').all(reqRow.id)
  const events = c.db.prepare('SELECT * FROM sign_events WHERE request_id = ? ORDER BY id ASC').all(reqRow.id)
  const certRes = await generateSignedCertificate({
    pfxBytes, passphrase, reason, documentId: reqRow.document_id, title: reqRow.title || reqRow.document_id,
    revision: reqRow.revision, resultHash: reqRow.result_hash, organization: organization || reqRow.org_id || 'unknown',
    createdAt: reqRow.created_at, completedAt: reqRow.completed_at || c.nowIso(), originIp: reqRow.origin_ip || 'unknown',
    participants, events, fontPath, logoPath,
  })
  const certHash = sha256Hex(certRes.pdfBytes), dir = outputDir || c.resolvedArtifactDir
  let certPath = ''
  try { mkdirSync(dir, { recursive: true }); certPath = join(dir, `${reqRow.id}_certificate_r${reqRow.revision}.pdf`); writeFileSync(certPath, certRes.pdfBytes) }
  catch (err) { throw sigError('certificate_write_failed', `完成证书写盘失败：${err instanceof Error ? err.message : String(err)}`, 500) }
  const now = c.nowIso()
  c.db.prepare('INSERT INTO sign_artifacts (id, request_id, document_id, source_revision, kind, file_path, sha256, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(`sart_${randomUUID().slice(0, 12)}`, reqRow.id, reqRow.document_id, Number(reqRow.revision), 'certificate_pdf', certPath, certHash, certRes.pdfBytes.length, now)
  c.db.prepare("UPDATE sign_requests SET certificate_status = 'completed', certificate_artifact_path = ?, certificate_hash = ?, updated_at = ? WHERE id = ?").run(certPath, certHash, now, reqRow.id)
  c.db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, ?, ?, ?)').run(reqRow.id, 'certificate_generated', 'unknown', JSON.stringify({ certificate_hash: certHash, result_hash: reqRow.result_hash }), now)
  syncDocSignatureRequest(c.db, c.nowIso, reqRow, reqRow.result_artifact_path, certPath)
  return { certificate_artifact_path: certPath, certificate_hash: certHash, certificate_verify: certRes.verify }
}

function lockForFinalize(c, requestId, actorPrincipal) {
  return inImmediateTx(c.db, () => {
    const reqRow = getRequestRow(c.db, requestId)
    if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    assertWorkflowOwner(reqRow, actorPrincipal)
    if (['revoked', 'declined', 'expired'].includes(reqRow.status)) throw sigError(`request_${reqRow.status}`, `当前状态 ${reqRow.status} 不可盖章完成`, 409)
    if (reqRow.result_artifact_path && reqRow.result_hash) throw sigError('already_finalized', '该签署请求已生成最终签署 PDF，拒绝重复盖章', 409)
    const res = c.db.prepare("UPDATE sign_requests SET finalizing = 1, updated_at = ? WHERE id = ? AND finalizing = 0 AND (result_artifact_path IS NULL OR result_artifact_path = '')").run(c.nowIso(), requestId)
    if (res.changes === 0) throw sigError('finalize_conflict', '并行盖章冲突：已有另一个 finalize 任务正在执行或已完成', 409)
    const participants = c.db.prepare('SELECT * FROM sign_participants WHERE request_id = ?').all(requestId)
    const allowedActions = parseJsonArray(reqRow.allowed_actions_json)
    const lowerAllowed = (allowedActions.length ? allowedActions : ['Signed']).map((a) => String(a).toLowerCase())
    const requiredSigners = participants.filter((p) => Number(p.required) === 1 && p.role !== 'viewer' && p.role !== 'prefill')
    const completedDistinct = new Set(requiredSigners.filter((p) => lowerAllowed.includes(p.state.toLowerCase())).map((p) => p.id))
    if (requiredSigners.length === 0 || completedDistinct.size < requiredSigners.length) {
      c.db.prepare('UPDATE sign_requests SET finalizing = 0 WHERE id = ?').run(requestId)
      throw sigError('signers_incomplete', `仍有必需参与人未完成签署（${completedDistinct.size}/${requiredSigners.length}）`, 409)
    }
    return reqRow
  })
}

async function signAndPersistBody(c, locked, opts) {
  const { pdfBytes = null, sourcePdfPath = null, signingProfileId = null, pfxBytes = null, passphrase = '', reason = 'Juscite Digital Signature', signatureLength = 8192, isQES = false, outputDir = null, simulateTamper = false } = opts
  const profile = await resolveSigningProfile(c.keychain, { signingProfileId: signingProfileId || locked.signing_profile_id, pfxBytes, passphrase })
  const flattened = await processPdf(null, resolveSourcePdfBytes(c.db, { pdfBytes, sourcePdfPath }, locked), reason)
  let signedBytes = await signPdfWithP12({ pdfBytes: flattened, pfxBytes: profile.pfxBytes, passphrase: profile.passphrase, reason, signatureLength, isQES })
  if (simulateTamper) { signedBytes = Buffer.from(signedBytes); signedBytes[Math.min(128, signedBytes.length - 1)] ^= 0xff }
  const resultHash = sha256Hex(signedBytes), verify = verifySignedPdfBytes(signedBytes, resultHash)
  if (!verify?.ok || !verify?.allMathValid || verify?.modifiedAfterSign || verify?.hashComparison !== 'match') {
    throw sigError('signature_verification_failed', 'PKCS#7 数学验签未通过或文件在签后被篡改，拒绝完成', 422, { verify })
  }
  const dir = outputDir || c.resolvedArtifactDir
  let signedPath = ''
  try { mkdirSync(dir, { recursive: true }); signedPath = join(dir, `${locked.id}_signed_r${locked.revision}.pdf`); writeFileSync(signedPath, signedBytes) }
  catch (err) { throw sigError('pdf_write_failed', `签署 PDF 写盘失败：${err instanceof Error ? err.message : String(err)}`, 500) }
  const completedAt = c.nowIso()
  inImmediateTx(c.db, () => {
    c.db.prepare('INSERT INTO sign_artifacts (id, request_id, document_id, source_revision, kind, file_path, sha256, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(`sart_${randomUUID().slice(0, 12)}`, locked.id, locked.document_id, Number(locked.revision), 'signed_pdf', signedPath, resultHash, signedBytes.length, completedAt)
    c.db.prepare("UPDATE sign_requests SET status = 'completed', signing_profile_id = ?, result_artifact_path = ?, result_hash = ?, completed_at = ?, certificate_status = 'pending', finalizing = 0, row_revision = row_revision + 1, updated_at = ? WHERE id = ?")
      .run(profile.profileId, signedPath, resultHash, completedAt, completedAt, locked.id)
    c.db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, ?, ?, ?)').run(locked.id, 'finalized', 'unknown', JSON.stringify({ source_revision: Number(locked.revision), result_hash: resultHash, signing_profile_id: profile.profileId }), completedAt)
  })
  syncDocSignatureRequest(c.db, c.nowIso, locked, signedPath, '')
  return { profile, signedPath, resultHash, verify }
}

export async function finalizeWorkflowOp(c, requestId, opts = {}) {
  if (opts.isQES === true) throw sigError('qes_not_supported_locally', '本机不接受客户端伪造 QES 标志跳过本地签名', 400)
  const locked = lockForFinalize(c, requestId, opts.actorPrincipal ?? 'local')
  let signed
  try { signed = await signAndPersistBody(c, locked, opts) }
  catch (err) { c.db.prepare('UPDATE sign_requests SET finalizing = 0, updated_at = ? WHERE id = ?').run(c.nowIso(), locked.id); throw err }
  const completedRow = getRequestRow(c.db, locked.id)
  try {
    const certOut = await generateAndStoreCertificate(c, completedRow, { pfxBytes: signed.profile.pfxBytes, passphrase: signed.profile.passphrase, fontPath: opts.fontPath, logoPath: opts.logoPath ?? '', organization: opts.organization ?? '', outputDir: opts.outputDir ?? null })
    return { ok: true, status: 'completed', source_revision: Number(completedRow.revision), result_artifact_path: signed.signedPath, result_hash: signed.resultHash, verify: signed.verify, certificate_status: 'completed', ...certOut, request: getRequest(c.db, locked.id) }
  } catch (certErr) {
    const code = certErr?.code || 'certificate_failed', msg = certErr instanceof Error ? certErr.message : String(certErr), now = c.nowIso()
    c.db.prepare("UPDATE sign_requests SET certificate_status = 'pending_retry', updated_at = ? WHERE id = ?").run(now, locked.id)
    c.db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, ?, ?, ?)').run(locked.id, 'certificate_failed', 'unknown', JSON.stringify({ code, error: msg }), now)
    return { ok: true, status: 'completed', source_revision: Number(completedRow.revision), result_artifact_path: signed.signedPath, result_hash: signed.resultHash, verify: signed.verify, certificate_status: 'pending_retry', certificate_error: { code, message: msg }, request: getRequest(c.db, locked.id) }
  }
}

export async function retryCertificateOp(c, requestId, { actorPrincipal = 'local', signingProfileId = null, pfxBytes = null, passphrase = '', fontPath, logoPath = '', organization = '', outputDir = null } = {}) {
  const reqRow = getRequestRow(c.db, requestId)
  if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
  assertWorkflowOwner(reqRow, actorPrincipal)
  if (!reqRow.result_artifact_path || !reqRow.result_hash) throw sigError('body_not_finalized', '正文尚未完成盖章签署，不能单独重试证书', 409)
  const profile = await resolveSigningProfile(c.keychain, { signingProfileId: signingProfileId || reqRow.signing_profile_id, pfxBytes, passphrase })
  const certOut = await generateAndStoreCertificate(c, reqRow, { pfxBytes: profile.pfxBytes, passphrase: profile.passphrase, fontPath, logoPath, organization, outputDir })
  return { ok: true, status: reqRow.status, source_revision: Number(reqRow.revision), result_artifact_path: reqRow.result_artifact_path, result_hash: reqRow.result_hash, certificate_status: 'completed', ...certOut, request: getRequest(c.db, requestId) }
}
