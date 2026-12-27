/**
 * Juscite cases — 问卷会话文件面、内容加密、独占租约、薄补服务与题目朗读入口。
 * @module juscite-interviews
 */
import { NamedApiError } from './lib/shared.js'
import { mountCollaboration } from './interview-collaboration.js'
import { mountGuest } from './interview-guest.js'
import { mountQuestionnaires } from './questionnaire.js'
import { createInterviewCrypto } from './lib/interviews/crypto.js'
import { createInterviewLeaseService } from './lib/interviews/lease-service.js'
import { createInterviewSupplementService } from './lib/interviews/supplement-service.js'
import { mountInterviewTts } from './lib/interviews/tts.js'
import {
  killWorkerChild, handleLeasesRoute, handleCryptoRoute, handleOcrResult,
  handleFilesRoute, handleDownloadRoute, handleAccessRoute, handleInboxRoute, handleInboxDecision,
} from './lib/interviews/files-handlers.js'

export { createInterviewCrypto, createInterviewLeaseService, createInterviewSupplementService, mountInterviewTts }

function initInterviewFilesSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS interview_files (
      session_id TEXT NOT NULL, number INTEGER NOT NULL, case_id TEXT NOT NULL DEFAULT '',
      owner TEXT NOT NULL DEFAULT '', material_or_doc_id TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1,
      filename TEXT NOT NULL, mime TEXT NOT NULL DEFAULT 'application/octet-stream', size INTEGER NOT NULL DEFAULT 0,
      private INTEGER NOT NULL DEFAULT 1, persistent INTEGER NOT NULL DEFAULT 0, variant TEXT NOT NULL DEFAULT '',
      access_json TEXT NOT NULL DEFAULT '[]', meta_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL,
      UNIQUE(session_id, number)
    );
    CREATE INDEX IF NOT EXISTS idx_interview_files_session ON interview_files(session_id, number);
    CREATE TABLE IF NOT EXISTS interview_leases (
      session_id TEXT PRIMARY KEY, actor TEXT NOT NULL, lease_until INTEGER NOT NULL, revision INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS interview_answers (
      session_id TEXT NOT NULL, revision INTEGER NOT NULL, answers_json TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, PRIMARY KEY(session_id, revision)
    );
  `)
}

export function mountInterviews(ctx, { db, apiRoute, json, cases, comms, defineTool }) {
  if (comms && defineTool) mountQuestionnaires(ctx, comms, defineTool)
  initInterviewFilesSchema(db)
  const contentCrypto = createInterviewCrypto({
    keychain: ctx.keychain, db,
    audit: (kind, subject, payload) => cases?.appendAudit?.(kind, subject ?? 'interview-content', payload),
  })
  const s = { db, cases, contentCrypto, tokens: new Map(), jobs: new Map() }
  const route = (path, methods, handler) => apiRoute(path, methods, async (request) => {
    try {
      if (comms && path.startsWith('/interviews/')) {
        const session = request.method === 'POST' ? (await request.clone().json())?.session : new URL(request.url).searchParams.get('session')
        if (typeof session === 'string' && db.prepare('SELECT 1 FROM interview_sessions WHERE id=?').get(session.trim()))
          throw new NamedApiError('interview_forbidden', '协作问卷须使用本人角色凭据', 403)
      }
      const value = await handler(request)
      return value instanceof Response ? value : json(value)
    } catch (error) {
      if (error instanceof NamedApiError) return json({ ok: false, code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
      throw error
    }
  })
  route('/interviews/leases', ['GET', 'HEAD', 'POST'], (req) => handleLeasesRoute(s, req))
  route('/interviews/crypto', ['GET', 'HEAD', 'POST'], (req) => handleCryptoRoute(s, req))
  route('/interviews/ocr-result', ['GET'], (req) => handleOcrResult(s, req))
  route('/interviews/files', ['GET', 'HEAD', 'POST'], (req) => handleFilesRoute(s, req))
  route('/interviews/files/download', ['POST'], (req) => handleDownloadRoute(s, req))
  route('/interviews/files/access', ['POST'], (req) => handleAccessRoute(s, req))
  route('/mail/inbox', ['GET', 'HEAD'], (req) => handleInboxRoute(s, req))
  route('/mail/inbox/confirm', ['POST'], (req) => handleInboxDecision(s, req, true))
  route('/mail/inbox/reject', ['POST'], (req) => handleInboxDecision(s, req, false))
  const supplement = createInterviewSupplementService({ db, keychain: ctx.keychain, assertOutbound: ctx.connection?.assertOutbound, now: Date.now })
  const service = comms && mountCollaboration(comms)
  if (service) mountGuest(apiRoute, service)
  ctx.effect(() => () => { for (const job of s.jobs.values()) killWorkerChild(job.child); supplement.shutdown() })
  if (service) Object.assign(service, supplement)
  return service ?? supplement
}
