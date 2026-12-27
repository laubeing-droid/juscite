import { createHash, randomUUID } from 'node:crypto'
import { nowIso } from '../shared/utils.js'
import { sigError, inImmediateTx } from './common.js'

export function ensureApiCreateSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sign_api_folders (
      folder_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, org_id TEXT NOT NULL DEFAULT 'default',
      ext_user_id TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT 'Folder',
      archived INTEGER NOT NULL DEFAULT 0, title TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sign_api_documents (
      document_id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 1, title TEXT NOT NULL,
      target_id TEXT NOT NULL, owner_id TEXT NOT NULL, org_id TEXT NOT NULL DEFAULT 'default',
      sender_display_name TEXT NOT NULL DEFAULT '', docx_base64 TEXT NOT NULL,
      content_sha256 TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
      draft_request_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sign_api_submissions (
      principal TEXT NOT NULL, target_id TEXT NOT NULL, submission_id TEXT NOT NULL,
      content_sha256 TEXT NOT NULL, document_id TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, PRIMARY KEY (principal, target_id, submission_id)
    );`)
}

export function registerApiFolder(db, { folderId, ownerId = 'local', orgId = 'default', extUserId = '', type = 'Folder', archived = false, title = '' } = {}) {
  ensureApiCreateSchema(db)
  const id = String(folderId || `fld_${randomUUID().slice(0, 10)}`)
  db.prepare(`INSERT OR REPLACE INTO sign_api_folders (folder_id, owner_id, org_id, ext_user_id, type, archived, title, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, String(ownerId), String(orgId), String(extUserId || ''), String(type || 'Folder'), archived ? 1 : 0, String(title || id), nowIso())
  return { ok: true, folder: db.prepare('SELECT * FROM sign_api_folders WHERE folder_id = ?').get(id) }
}

/** 适配 Esign getOwnedDocumentFolder（AGPL-3.0）。 */
export function getOwnedDocumentFolder(db, { targetId, actorId, orgId = 'default', extUserId = '' } = {}) {
  const folder = db.prepare('SELECT * FROM sign_api_folders WHERE folder_id = ?').get(String(targetId || ''))
  if (!folder) throw sigError('folder_not_found', '授权目标文件夹不存在', 404)
  if (folder.type !== 'Folder') throw sigError('target_not_folder', '目标类型不是 Folder，已拒绝建档', 400)
  if (folder.archived) throw sigError('folder_archived', '目标文件夹已归档，拒绝建档', 409)
  if (String(folder.owner_id) !== String(actorId) || String(folder.org_id) !== String(orgId)) throw sigError('forbidden', '无权访问该目标文件夹', 403)
  if (folder.ext_user_id && extUserId && String(folder.ext_user_id) !== String(extUserId)) throw sigError('forbidden', '文件夹绑定账户与当前调用方不一致', 403)
  return folder
}

function validateAppApiInput(input) {
  const actorId = String(input.actorId || input.ownerId || '').trim()
  if (!actorId) throw sigError('unauthorized', '未授权调用方', 401)
  const orgId = String(input.orgId || 'default').trim(), targetId = String(input.targetId || '').trim()
  const submissionId = String(input.submissionId || '').trim(), title = String(input.title || '').trim()
  if (!targetId || !submissionId || !title) throw sigError('invalid_payload', 'targetId / submissionId / title 均为必填', 400)
  const b64 = String(input.docxBase64 || '').trim()
  if (!b64) throw sigError('invalid_docx_container', 'docxBase64 必填', 400)
  const raw = Buffer.from(b64, 'base64')
  if (raw.length < 4 || raw[0] !== 0x50 || raw[1] !== 0x4b) throw sigError('invalid_docx_container', '非合法 DOCX 字节流，已拒绝建档', 400)
  return { actorId, orgId, targetId, submissionId, title, b64, sha: createHash('sha256').update(raw).digest('hex') }
}

/** 适配 Esign createDocumentFromApp（AGPL-3.0）：幂等 (principal,targetId,submissionId)，零邮件零签署。 */
export function createDocumentFromAppApi(db, input = {}) {
  ensureApiCreateSchema(db)
  const { actorId, orgId, targetId, submissionId, title, b64, sha } = validateAppApiInput(input)
  getOwnedDocumentFolder(db, { targetId, actorId, orgId, extUserId: input.extUserId || '' })
  const existingSub = db.prepare('SELECT * FROM sign_api_submissions WHERE principal=? AND target_id=? AND submission_id=?').get(actorId, targetId, submissionId)
  if (existingSub) {
    if (existingSub.content_sha256 !== sha) throw sigError('submission_conflict', '同 submissionId 重用但 DOCX 内容不一致', 409)
    const existingDoc = db.prepare('SELECT * FROM sign_api_documents WHERE document_id = ?').get(existingSub.document_id)
    return {
      ok: true, replayed: true, documentId: existingSub.document_id, revision: existingSub.revision,
      title: existingDoc?.title || title, senderDisplayName: existingDoc?.sender_display_name || '',
      createdBy: existingDoc?.owner_id || actorId, signedUrl: null, docSentAt: null, mailSent: false, signingTriggered: false,
    }
  }
  const senderDisplayName = input.useNameAsSender === true ? String(input.senderName || '') : ''
  const docId = `apidoc_${randomUUID().slice(0, 12)}`, ts = nowIso()
  inImmediateTx(db, () => {
    db.prepare(`INSERT INTO sign_api_documents (document_id, revision, title, target_id, owner_id, org_id, sender_display_name, docx_base64, content_sha256, note, draft_request_id, created_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)`)
      .run(docId, title, targetId, actorId, orgId, senderDisplayName, b64, sha, String(input.note || ''), ts)
    db.prepare(`INSERT INTO sign_api_submissions (principal, target_id, submission_id, content_sha256, document_id, revision, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)`)
      .run(actorId, targetId, submissionId, sha, docId, ts)
  })
  return {
    ok: true, replayed: false, documentId: docId, revision: 1, title, targetId, ownerId: actorId,
    createdBy: actorId, senderDisplayName, signedUrl: null, docSentAt: null, mailSent: false, signingTriggered: false,
  }
}
