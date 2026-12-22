/**
 * P14-W13（C034 / C035 / C072 / G006 / A0629）：
 * 1. 受控外发副本短时预签名分享（`createShareProvider` / `presignShare` / `createLightFilesHandler`）：
 *    - 仅在用户显式 `confirmed === true` 后签发；未配置返回 `null` 并阻断分享（不影响本机导出）。
 *    - 禁止从调用方 URL 截 basename，拒绝含 `://`、`..`、`/`、`\` 的对象键。
 *    - 轻服务 `/files/` 契约：缺 token / >200s / 过期 / 篡改 / 文件不匹配 / 已撤销一律返回 400；有效既存文件返回 200 原字节。
 *    - DB/日志永不落 URL 与令牌，响应带 `Cache-Control: no-store`；绝不回落公开直链；不新增匿名 GET/PUT 导出端点。
 * 2. 外部签章递送归档（`createExtSignService`）：
 *    - 绑定文书 ID + 确认版本 + 外发 PDF artifact；未经人工确认零出站；未连接服务具名 `503 service_not_connected`。
 *    - 持久化 `op_key` 防重复邀请；网络超时/断线置 `uncertain_needs_reconcile` 不盲重发；`reconcile` 按远端实况落账。
 *    - 完成件与回执作为关联附件单存 `extsign_receipts`，绝不覆盖原稿字节。
 *    - 禁止默认直连 `docusign.com` / `docusign.net` / `documenso.com`（真实协议由 workspace A0552 连接器承载）。
 */
import { createHmac, randomUUID, timingSafeEqual, createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

export const DEFAULT_PRESIGN_EXPIRES_SEC = 160
export const MAX_LIGHT_TTL_SEC = 200
const FORBIDDEN_EXTERNAL_HOSTS = ['docusign.com', 'docusign.net', 'documenso.com']

function spError(code, message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { code, docsStatus: status, reasonCode: code, ...extra })
}

export function assertSafeObjectKey(rawKey) {
  const key = String(rawKey || '').trim()
  if (!key) throw spError('invalid_object_key', '对象键不能为空', 400)
  if (key.includes('://') || key.includes('..') || key.includes('/') || key.includes('\\') || key.startsWith('.')) {
    throw spError('unsafe_object_key', '禁止使用路径穿越或 URL 作为对象键（不得截 basename）', 400)
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(key)) {
    throw spError('invalid_object_key', '对象键仅允许字母/数字/点/下划线/短横线', 400)
  }
  return key
}

export function assertAllowedEndpoint(endpointUrl, { allowRealVendor = false } = {}) {
  let parsed
  try { parsed = new URL(endpointUrl) } catch { throw spError('invalid_endpoint', '外部服务地址非法', 400) }
  const host = parsed.hostname.toLowerCase()
  if (!allowRealVendor && FORBIDDEN_EXTERNAL_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) {
    throw spError('external_vendor_blocked', `已阻止未授权直连外部域名：${host}`, 403)
  }
  return parsed
}

export function createLightToken({ objectKey, secret, ttlSec = DEFAULT_PRESIGN_EXPIRES_SEC, nowMs = Date.now() }) {
  const key = assertSafeObjectKey(objectKey)
  const ttl = Number(ttlSec)
  if (!Number.isFinite(ttl) || ttl <= 0 || ttl > MAX_LIGHT_TTL_SEC) {
    throw spError('invalid_token_ttl', `短期令牌有效期须在 1–${MAX_LIGHT_TTL_SEC} 秒之间`, 400)
  }
  const exp = Math.floor(nowMs / 1000) + Math.floor(ttl)
  const payload = `${key}|${exp}`
  const sig = createHmac('sha256', String(secret)).update(payload).digest('hex')
  return { token: `${exp}.${sig}`, expiresAt: new Date(exp * 1000).toISOString(), exp }
}

/** 轻服务 `/files/` 校验处理器：无 token / 篡改 / 过期 / >200s / 换对象 / 已撤销一律 400；有效既存文件 200。 */
export function createLightFilesHandler({ storageDir, secret, maxTtlSec = MAX_LIGHT_TTL_SEC, revokedTokens = new Set(), now = () => Date.now() } = {}) {
  const root = resolve(storageDir)
  return ({ objectKey, token, requestedAtSec = null } = {}) => {
    try {
      const key = assertSafeObjectKey(objectKey)
      if (!token || typeof token !== 'string') return { status: 400, error: 'missing_token' }
      if (revokedTokens.has(token)) return { status: 400, error: 'token_revoked' }
      const dot = token.indexOf('.')
      if (dot <= 0) return { status: 400, error: 'malformed_token' }
      const expStr = token.slice(0, dot)
      const sigHex = token.slice(dot + 1)
      const exp = Number(expStr)
      if (!Number.isInteger(exp) || exp <= 0) return { status: 400, error: 'invalid_expiry' }
      const nowSec = Math.floor((requestedAtSec ?? now() / 1000))
      if (exp < nowSec) return { status: 400, error: 'token_expired' }
      if (exp - nowSec > maxTtlSec) return { status: 400, error: 'ttl_exceeds_limit' }
      const expected = createHmac('sha256', String(secret)).update(`${key}|${exp}`).digest('hex')
      const a = Buffer.from(sigHex, 'hex')
      const b = Buffer.from(expected, 'hex')
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        return { status: 400, error: 'invalid_signature_or_object_mismatch' }
      }
      const filePath = resolve(root, key)
      if (!filePath.startsWith(root + sep) || !existsSync(filePath)) {
        return { status: 400, error: 'file_not_found' }
      }
      return { status: 200, bytes: readFileSync(filePath), objectKey: key }
    } catch {
      return { status: 400, error: 'bad_request' }
    }
  }
}

export function createShareProvider(config = null) {
  if (!config || typeof config !== 'object' || !config.mode) return null
  const mode = String(config.mode).toLowerCase()
  if (mode === 'light') {
    if (!config.endpoint || !config.secret) return null
    const base = assertAllowedEndpoint(config.endpoint)
    return {
      mode: 'light',
      endpoint: base.origin,
      async presignShare({ objectKey, expiresInSec = DEFAULT_PRESIGN_EXPIRES_SEC } = {}) {
        const key = assertSafeObjectKey(objectKey)
        const ttl = Number(expiresInSec)
        if (!Number.isFinite(ttl) || ttl <= 0 || ttl > MAX_LIGHT_TTL_SEC) {
          throw spError('invalid_token_ttl', `有效期须在 1–${MAX_LIGHT_TTL_SEC} 秒`, 400)
        }
        if (config.offline === true) {
          throw spError('share_network_unavailable', '分享服务不可达，已阻止降级为公开直链', 503)
        }
        if (typeof config.fetchImpl === 'function') {
          const res = await config.fetchImpl(`${base.origin}/files/presign`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ objectKey: key, expiresInSec: ttl }),
          })
          if (!res.ok) throw spError('share_presign_failed', `轻服务签发失败：HTTP ${res.status}`, 502)
          const data = await res.json()
          return { url: data.url, expiresAt: data.expiresAt, objectKey: key, expiresInSec: ttl }
        }
        const { token, expiresAt } = createLightToken({ objectKey: key, secret: config.secret, ttlSec: ttl, nowMs: config.now?.() ?? Date.now() })
        return { url: `${base.origin}/files/${encodeURIComponent(key)}?token=${encodeURIComponent(token)}`, expiresAt, objectKey: key, expiresInSec: ttl }
      },
    }
  }
  if (mode === 's3') {
    if (typeof config.getSignedUrl !== 'function') return null
    return {
      mode: 's3',
      bucket: String(config.bucket || ''),
      async presignShare({ objectKey, expiresInSec = DEFAULT_PRESIGN_EXPIRES_SEC } = {}) {
        const key = assertSafeObjectKey(objectKey)
        const ttl = Math.min(MAX_LIGHT_TTL_SEC, Math.max(1, Number(expiresInSec) || DEFAULT_PRESIGN_EXPIRES_SEC))
        const url = await config.getSignedUrl({ bucket: String(config.bucket || ''), key, expiresInSec: ttl })
        if (!url) throw spError('share_presign_failed', 'S3 签发失败，未回落公开直链', 502)
        return { url, expiresAt: new Date((config.now?.() ?? Date.now()) + ttl * 1000).toISOString(), objectKey: key, expiresInSec: ttl }
      },
    }
  }
  return null
}

export async function presignShare(provider, { objectKey, expiresInSec = DEFAULT_PRESIGN_EXPIRES_SEC, confirmed = false } = {}) {
  if (confirmed !== true) throw spError('share_confirmation_required', '须先人工确认外发副本范围再签发短链', 400)
  if (!provider) throw spError('share_service_unconfigured', '未配置对象级分享服务，仅阻断外链分享，本机导出不受影响', 503)
  return provider.presignShare({ objectKey, expiresInSec })
}

export function createExtSignService({ db, docs = null, connector = null, now = () => Date.now() } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS share_presign_audit (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      object_key TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      confirmed_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS extsign_tasks (
      id TEXT PRIMARY KEY,
      op_key TEXT NOT NULL UNIQUE,
      document_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      pdf_artifact_id TEXT NOT NULL DEFAULT '',
      pdf_sha256 TEXT NOT NULL DEFAULT '',
      provider TEXT NOT NULL DEFAULT '',
      remote_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending_confirm',
      recipients_json TEXT NOT NULL DEFAULT '[]',
      fields_json TEXT NOT NULL DEFAULT '[]',
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS extsign_receipts (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      document_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      kind TEXT NOT NULL,
      file_path TEXT NOT NULL DEFAULT '',
      sha256 TEXT NOT NULL DEFAULT '',
      remote_id TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
  `)
  const receiptDir = docs?.exportRoot ? join(docs.exportRoot(), '..', 'extsign-receipts') : ''
  if (receiptDir) mkdirSync(receiptDir, { recursive: true })

  const toTask = (r) => r ? ({
    ...r,
    recipients: JSON.parse(r.recipients_json || '[]'),
    fields: JSON.parse(r.fields_json || '[]'),
  }) : null

  const recordShareAudit = ({ documentId, revision, objectKey, expiresAt, confirmedBy }) => {
    // Deliberately NEVER stores URL or token!
    const id = `shaud_${randomUUID().slice(0, 12)}`
    db.prepare(`INSERT INTO share_presign_audit (id, document_id, revision, object_key, expires_at, confirmed_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      id, String(documentId || ''), Number(revision || 1), String(objectKey), String(expiresAt), String(confirmedBy || 'local'), new Date(now()).toISOString(),
    )
    return id
  }

  async function deliver({
    opKey,
    documentId,
    revision = 1,
    pdfArtifactId = '',
    pdfBytes = null,
    recipients = [],
    fields = [],
    confirmed = false,
    provider = 'mock',
    endpoint = '',
    signal = null,
    overrideConnector = null,
  } = {}) {
    if (confirmed !== true || signal?.aborted) {
      throw spError('extsign_not_confirmed', '未确认或已取消，零外发', confirmed !== true ? 400 : 499)
    }
    if (endpoint) assertAllowedEndpoint(endpoint)
    const key = String(opKey || '').trim()
    if (!key) throw spError('missing_op_key', '缺少持久化操作号 opKey（用于防重复邀请）', 400)
    const existing = db.prepare('SELECT * FROM extsign_tasks WHERE op_key = ?').get(key)
    if (existing) {
      return { ok: true, duplicateSkipped: true, task: toTask(existing) }
    }
    const conn = overrideConnector || connector
    if (!conn || typeof conn.sendEnvelope !== 'function') {
      throw spError('service_not_connected', '服务未连接（DocuSign/Documenso 连接器尚未就绪）', 503)
    }
    const pdfSha = pdfBytes ? createHash('sha256').update(pdfBytes).digest('hex') : ''
    const id = `ext_${randomUUID().slice(0, 12)}`
    const ts = new Date(now()).toISOString()
    db.prepare(`INSERT INTO extsign_tasks
      (id, op_key, document_id, revision, pdf_artifact_id, pdf_sha256, provider, remote_id, status, recipients_json, fields_json, error, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, '', 'sending', ?, ?, '', ?, ?)`).run(
      id, key, String(documentId || ''), Number(revision || 1), String(pdfArtifactId || ''), pdfSha, String(provider || 'mock'),
      JSON.stringify(recipients), JSON.stringify(fields), ts, ts,
    )
    try {
      const sent = await conn.sendEnvelope({ opKey: key, documentId, revision, pdfBytes, recipients, fields, signal })
      const remoteId = String(sent?.remoteId || '')
      const nextStatus = String(sent?.status || 'pending_sign')
      db.prepare('UPDATE extsign_tasks SET remote_id = ?, status = ?, updated_at = ? WHERE id = ?')
        .run(remoteId, nextStatus, new Date(now()).toISOString(), id)
      return { ok: true, duplicateSkipped: false, task: toTask(db.prepare('SELECT * FROM extsign_tasks WHERE id = ?').get(id)) }
    } catch (err) {
      // Timeout / network drop -> NEVER blind resend! Mark uncertain_needs_reconcile.
      db.prepare("UPDATE extsign_tasks SET status = 'uncertain_needs_reconcile', error = ?, updated_at = ? WHERE id = ?")
        .run(String(err?.message || err), new Date(now()).toISOString(), id)
      return {
        ok: false,
        uncertain: true,
        code: 'uncertain_needs_reconcile',
        error: String(err?.message || err),
        task: toTask(db.prepare('SELECT * FROM extsign_tasks WHERE id = ?').get(id)),
      }
    }
  }

  async function reconcile(taskId, { overrideConnector = null } = {}) {
    const row = db.prepare('SELECT * FROM extsign_tasks WHERE id = ?').get(String(taskId || ''))
    if (!row) throw spError('task_not_found', `外部签章任务不存在：${taskId}`, 404)
    const conn = overrideConnector || connector
    if (!conn || typeof conn.getStatus !== 'function') {
      throw spError('service_not_connected', '服务未连接', 503)
    }
    const remote = await conn.getStatus({ opKey: row.op_key, remoteId: row.remote_id })
    const status = String(remote?.status || row.status)
    const remoteId = String(remote?.remoteId || row.remote_id || '')
    db.prepare('UPDATE extsign_tasks SET status = ?, remote_id = ?, error = ?, updated_at = ? WHERE id = ?')
      .run(status, remoteId, String(remote?.error || ''), new Date(now()).toISOString(), row.id)

    const receipts = []
    if (status === 'completed' && typeof conn.downloadCompleted === 'function') {
      const dl = await conn.downloadCompleted({ remoteId })
      const compBytes = dl?.signedPdfBytes ? Buffer.from(dl.signedPdfBytes) : null
      const compSha = compBytes ? createHash('sha256').update(compBytes).digest('hex') : ''
      let filePath = ''
      if (compBytes && receiptDir) {
        filePath = join(receiptDir, `${row.id}_completed.pdf`)
        writeFileSync(filePath, compBytes)
      }
      const rid = `rcpt_${randomUUID().slice(0, 12)}`
      db.prepare(`INSERT INTO extsign_receipts (id, task_id, document_id, revision, kind, file_path, sha256, remote_id, meta_json, created_at)
        VALUES (?, ?, ?, ?, 'completed_pdf', ?, ?, ?, ?, ?)`).run(
        rid, row.id, row.document_id, row.revision, filePath, compSha, remoteId, JSON.stringify(dl?.receipt || {}), new Date(now()).toISOString(),
      )
      receipts.push({ id: rid, kind: 'completed_pdf', filePath, sha256: compSha })
    }
    return { ok: true, task: toTask(db.prepare('SELECT * FROM extsign_tasks WHERE id = ?').get(row.id)), receipts }
  }

  function cancel(taskId) {
    const row = db.prepare('SELECT * FROM extsign_tasks WHERE id = ?').get(String(taskId || ''))
    if (!row) throw spError('task_not_found', `外部签章任务不存在：${taskId}`, 404)
    db.prepare("UPDATE extsign_tasks SET status = 'cancelled', updated_at = ? WHERE id = ?")
      .run(new Date(now()).toISOString(), row.id)
    return { ok: true, task: toTask(db.prepare('SELECT * FROM extsign_tasks WHERE id = ?').get(row.id)) }
  }

  function listTasks(documentId = '') {
    const rows = documentId
      ? db.prepare('SELECT * FROM extsign_tasks WHERE document_id = ? ORDER BY created_at DESC').all(String(documentId))
      : db.prepare('SELECT * FROM extsign_tasks ORDER BY created_at DESC').all()
    return rows.map((r) => ({
      ...toTask(r),
      receipts: db.prepare('SELECT * FROM extsign_receipts WHERE task_id = ? ORDER BY created_at ASC').all(r.id),
    }))
  }

  return { recordShareAudit, deliver, reconcile, cancel, listTasks }
}
