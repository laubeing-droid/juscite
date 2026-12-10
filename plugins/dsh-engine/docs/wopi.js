/**
 * P03-W13 WOPI 在线 Office 编辑宿主（A0567）——可选适配，默认不挂
 * （docs/index.js 只在 config.wopiEnabled 为真时创建本服务并注册路由）。
 *
 * 来源登记（登记集中 PROVENANCE.md 本包节，成品代码不加文件头声明）：
 *   court-directory-org（AGPL-3.0）WopiEndpoint.java 的四端点合同（CheckFileInfo/GetFile/
 *   PutFile/lockOperation）与「令牌绑定文档（jti）+用户（sub）、无角色令牌重放无处
 *   可用」的授权面转写；原 EJB/WildFly/JWT-Elytron 容器面、内存锁 ConcurrentHashMap
 *   不照搬——锁落 docs 同库表（进程重启后锁到期行为一致），签名用 node:crypto HMAC。
 *
 * 行为合同：
 *   - 令牌限本插件路由（普通 Host routes 不接受 WOPI 令牌——它们走宿主连接鉴权，
 *     本令牌只被本服务校验）；校验：签名/过期/文档绑定三者任一不符一律 401，
 *     A 的令牌不能读写 B；TTL 上限 12h（请求超出按 12h 截断）；
 *   - PutFile：锁不匹配 409（X-WOPI-Lock 回当前锁）；漏 X-JUSCITE-Expected-Revision
 *     或版本过期（旧 revision）一律 409 不覆盖新稿；字节经现 docx.save CAS 入库
 *     （decode/预算校验/原生修订链/Agent 事件全同 docs 库）；
 *   - lockOperation：LOCK/REFRESH_LOCK/UNLOCK/UNLOCK_AND_RELOCK/GET_LOCK，两用户
 *     锁冲突/refresh 不匹配/unlock 不匹配/relock oldLock 不匹配一致 409；锁 30 分钟
 *     到期后 GET_LOCK 为空、LOCK 可重新持有（进程重启表仍在，到期判定同一逻辑）；
 *   - editorConfig：provider 未配置时明确 unavailable（不伪称可编辑），主编辑入口
 *     （本地 OnlyOffice 链）不受本文件影响——本文件默认不挂载。
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/** 具名失败：docsStatus 决定 HTTP 状态。 */
const fail = (message, status = 401) => { const error = new Error(message); error.docsStatus = status; throw error }

const TOKEN_TTL_MAX_SECONDS = 12 * 60 * 60
const LOCK_TTL_SECONDS = 30 * 60

/** base64url（无填充）。 */
const b64u = buffer => Buffer.from(buffer).toString('base64url')

export function createWopiService({ db, docs, docx, apiRoute, json, providerUrl = '' }) {
  db.exec(`CREATE TABLE IF NOT EXISTS wopi_locks (
    file_id TEXT PRIMARY KEY, lock_id TEXT NOT NULL, expires_at INTEGER NOT NULL)`)

  // 令牌签名密钥：每服务实例随机（重启后旧令牌全部失效=fail-closed，锁与文档不受影响）
  const key = randomBytes(32)

  const issueToken = (documentId, user, ttlSeconds) => {
    const ttl = Math.min(Number.isSafeInteger(ttlSeconds) && ttlSeconds > 0 ? ttlSeconds : TOKEN_TTL_MAX_SECONDS, TOKEN_TTL_MAX_SECONDS)
    const expires = Math.floor(Date.now() / 1000) + ttl
    const payload = b64u(`${documentId}|${user}|${expires}`)
    const signature = b64u(createHmac('sha256', key).update(payload).digest())
    return { token: `${payload}.${signature}`, expires_at: expires, ttl_seconds: ttl }
  }

  /** 校验令牌并核对文档绑定（court-directory validate 同构：签名→过期→jti=documentId）。 */
  const verifyToken = (token, documentId) => {
    if (typeof token !== 'string' || token === '') fail('缺少 access_token')
    const dot = token.indexOf('.')
    if (dot <= 0) fail('access_token 格式无效')
    const payload = token.slice(0, dot), signature = token.slice(dot + 1)
    const expected = createHmac('sha256', key).update(payload).digest()
    let given
    try { given = Buffer.from(signature, 'base64url') } catch { fail('access_token 签名无效') }
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) fail('access_token 签名无效')
    const parts = Buffer.from(payload, 'base64url').toString('utf8').split('|')
    if (parts.length !== 3) fail('access_token 载荷无效')
    const [boundDocument, user, expires] = parts
    if (Number(expires) * 1000 < Date.now()) fail('access_token 已过期', 401)
    if (documentId !== boundDocument) fail('access_token 不适用于该文档', 401)
    return user
  }

  /** 当前未过期锁；到期即清（court-directory currentLock 同语义，落库保重启一致）。 */
  const currentLock = fileId => {
    const row = db.prepare('SELECT lock_id, expires_at FROM wopi_locks WHERE file_id=?').get(fileId)
    if (!row) return null
    if (row.expires_at < Math.floor(Date.now() / 1000)) {
      db.prepare('DELETE FROM wopi_locks WHERE file_id=?').run(fileId)
      return null
    }
    return row.lock_id
  }
  const putLock = (fileId, lockId) => {
    db.prepare('INSERT INTO wopi_locks (file_id, lock_id, expires_at) VALUES (?,?,?) '
      + 'ON CONFLICT(file_id) DO UPDATE SET lock_id=excluded.lock_id, expires_at=excluded.expires_at')
      .run(fileId, lockId ?? '', Math.floor(Date.now() / 1000) + LOCK_TTL_SECONDS)
  }

  const requireDocument = documentId => {
    let document
    try { document = docs.getDocument(String(documentId || '')) } catch { fail('文档不存在', 404) }
    if (!document || document.deleted_at) fail('文档不存在', 404)
    return document
  }

  const queryOf = request => new URL(request.url).searchParams

  // ---- CheckFileInfo（court-directory @GET /{id} 合同；路径参数改 query——同插件 apiRoute 面为精确路由）----
  apiRoute('/wopi/token', ['POST'], async request => {
    const body = await request.json().catch(() => null)
    const documentId = String(body?.documentId ?? body?.document_id ?? '')
    if (!documentId) fail('缺少 documentId', 400)
    const document = requireDocument(documentId)
    const user = String(body?.user ?? 'wopi-user').slice(0, 120)
    const minted = issueToken(document.id, user, Number(body?.ttlSeconds))
    return json({ ok: true, document_id: document.id, ...minted })
  })
  apiRoute('/wopi/files/info', ['GET', 'HEAD'], async request => {
    const query = queryOf(request)
    const documentId = query.get('documentId') ?? ''
    const user = verifyToken(query.get('access_token'), documentId)
    const document = requireDocument(documentId)
    let size = 0
    try { size = (await docx.open({ documentId: document.id })).contentBase64.length } catch { size = 0 }
    return json({
      ok: true, BaseFileName: document.title || 'document.docx', Size: size,
      Version: String(document.revision), OwnerId: 'juscite', UserId: user, UserFriendlyName: user,
      UserCanWrite: true, SupportsUpdate: true, SupportsLocks: true, PostMessageOrigin: '*',
    })
  })
  apiRoute('/wopi/files/contents', ['GET', 'HEAD', 'POST'], async request => {
    const query = queryOf(request)
    const documentId = query.get('documentId') ?? ''
    if (request.method === 'GET' || request.method === 'HEAD') {
      verifyToken(query.get('access_token'), documentId)
      const document = requireDocument(documentId)
      const file = await docx.open({ documentId: document.id })
      return new Response(Buffer.from(file.contentBase64, 'base64'), {
        status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' },
      })
    }
    // PutFile：锁合同 + 漏/旧 revision 一律 409，字节走现 docx.save CAS
    const user = verifyToken(query.get('access_token'), documentId)
    const document = requireDocument(documentId)
    const current = currentLock(document.id)
    const givenLock = request.headers.get('x-wopi-lock')
    if (current !== null && current !== (givenLock ?? '')) {
      return new Response(JSON.stringify({ ok: false, code: 'wopi_lock_conflict', message: 'WOPI 锁不匹配：Put 被拒绝' }), {
        status: 409, headers: { 'content-type': 'application/json; charset=utf-8', 'x-wopi-lock': current },
      })
    }
    const expectedRevision = Number(request.headers.get('x-juscite-expected-revision'))
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
      fail('Put 需携带当前版本号（X-JUSCITE-Expected-Revision）：漏版本号不覆盖新稿', 409)
    }
    if (document.revision !== expectedRevision) {
      fail(`文书已有新版本（当前 r${document.revision}，Put 基线 r${expectedRevision}）：旧 revision 不覆盖新稿`, 409)
    }
    const bytes = Buffer.from(await request.arrayBuffer())
    if (!bytes.length) fail('PutFile 请求体为空', 400)
    const saved = await docx.save({ documentId: document.id, expectedRevision, contentBase64: bytes.toString('base64'),
      note: `WOPI 外部编辑（${user}）` })
    return json({ ok: true, document_id: document.id, Version: String(saved.revision) })
  })
  apiRoute('/wopi/files/lock', ['POST'], async request => {
    const query = queryOf(request)
    const documentId = query.get('documentId') ?? ''
    verifyToken(query.get('access_token'), documentId)
    const document = requireDocument(documentId)
    const override = request.headers.get('x-wopi-override')
    if (!override) fail('缺少 X-WOPI-Override', 400)
    const lock = request.headers.get('x-wopi-lock'), oldLock = request.headers.get('x-wopi-oldlock')
    const current = currentLock(document.id)
    const conflict = value => new Response(JSON.stringify({ ok: false, code: 'wopi_lock_conflict', message: 'WOPI 锁操作冲突' }), {
      status: 409, headers: { 'content-type': 'application/json; charset=utf-8', 'x-wopi-lock': value ?? '' },
    })
    switch (override) {
      case 'GET_LOCK':
        return json({ ok: true, lock: current ?? '' })
      case 'LOCK':
        if (current === null || current === lock) { putLock(document.id, lock); return json({ ok: true }) }
        return conflict(current)
      case 'REFRESH_LOCK':
        if (current !== null && current === lock) { putLock(document.id, lock); return json({ ok: true }) }
        return conflict(current ?? '')
      case 'UNLOCK':
        if (current !== null && current === lock) { db.prepare('DELETE FROM wopi_locks WHERE file_id=?').run(document.id); return json({ ok: true }) }
        return conflict(current ?? '')
      case 'UNLOCK_AND_RELOCK':
        if (current !== null && current === oldLock) { putLock(document.id, lock); return json({ ok: true }) }
        return conflict(current ?? '')
      default:
        fail(`未知锁操作：${override}`, 400)
    }
  })
  apiRoute('/wopi/editor-config', ['GET', 'HEAD'], async request => {
    const documentId = queryOf(request).get('documentId') ?? ''
    requireDocument(documentId)
    if (typeof providerUrl !== 'string' || providerUrl.trim() === '') {
      return json({ ok: true, available: false, document_id: documentId,
        reason: '外部 Office provider 未配置：WOPI 为可选适配，本地 OnlyOffice 主编辑入口不受影响' })
    }
    return json({ ok: true, available: true, document_id: documentId, provider: providerUrl.trim(),
      token_ttl_seconds: TOKEN_TTL_MAX_SECONDS, lock_ttl_seconds: LOCK_TTL_SECONDS })
  })

  return {
    issueToken,
    verifyToken,
    currentLock: fileId => currentLock(String(fileId || '')),
    close() { /* 锁表随 docs 库持久；内存签名密钥随实例结束失效（fail-closed） */ },
  }
}
