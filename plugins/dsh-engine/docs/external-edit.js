/**
 * P03-W13 外部编辑观察器（A0535）：受管副本 session（open/watch/finish/recover/listSessions）。
 *
 * 来源登记（登记集中 PROVENANCE.md 本包节，成品代码不加文件头声明）：
 *   court-directory-org（AGPL-3.0）DocumentObserver/ObservedDocumentStore 的「外部 Office 保存
 *   自动回库」职责转写为 Node fs；原 mtime 提前 ack / 目录任意 ~$ 锁判已保存不照搬
 *   （A0535 差异明示）。juscite-channel（无许可文件）dist-electron/workspace.js 的
 *   syncCaseWorkspaceTodos 不在本文件（本文件只做外部编辑回写）。
 *
 * 行为合同（施工单照做清单 2 与验收五节）：
 *   - openSession 把现原件 bytes 写受管副本（docx.filesDir/external-edits/<id>.docx，
 *     原 canonical 永不直接交外部 Office 改）并用注入的 shellOpen 交给外部 Office；
 *   - watch 用 node:fs watch（父目录 + 文件名过滤）+ mtime/长度兜底轮询：
 *     同长度内容变化仍导入（逐字节 equals，不比长度）、原子 rename 靠目录级 watch +
 *     读重试等待稳定、短暂 0 字节/文件忙（EBUSY/EPERM）限时重试（上限具名）；
 *   - 最终 bytes 经 docx.save（expectedRevision CAS）成新版本：连续重复事件
 *     （bytes 与上次成功导入/当前版本相同）不重复升版；Agent/另一窗口先升版则
 *     CAS 409 具名冲突，外部 bytes 原封保留（不默覆盖，原 r1/r2 不变）；
 *   - finish 先最后完整读/比较/保存再关闭：导入成功才清受管 staging；失败不释放
 *     状态不删唯一修改；discard 丢弃副本；
 *   - recover/listSessions 供退出重开找回未保存 session 与客户端 recoveryPane；
 *   - 会话副本按 session id 独立落盘，同一目录下 Office ~$ 锁文件（其他文档）
 *     不影响本会话（事件按精确文件名过滤）。
 *   - publish（A1025）：FID 绑定一份 canonical——docx.save 记录 docx_source_bindings
 *     后由本函数把已保存版本发布回原路径：漏 expectedRevision / 原路径字节已不对应
 *     任何已知版本（同秒外部改写）具名拒绝覆盖；原路径只读失败返回两状态
 *     （文书已保存 / 项目文件未同步）可恢复重试，不误报已同步。
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, watch, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/** 具名失败：docsStatus 决定 HTTP 状态（与 docx.js fail 同款）。 */
const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** 单次导入检测的重试预算（0 字节/文件忙/原子 rename 未完成）：限时+上限具名。 */
const READ_DEADLINE_MS = 5_000
const READ_RETRY_MS = 250
/** mtime/长度兜底轮询间隔（fs.watch 事件之外的兜底面）。 */
const POLL_MS = 750

export function createExternalEditService({ db, docx, shellOpen }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_external_sessions (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, base_revision INTEGER NOT NULL,
    copy_path TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', last_seen_mtime INTEGER,
    created_at TEXT, updated_at TEXT)`)
  // P11-W56（A0535 release 子集/A0545 doc-unlock）：会话 owner 列（释放权限按 actor 判）。
  if (!db.prepare('PRAGMA table_info(docx_external_sessions)').all().some(column => column.name === 'owner')) {
    db.exec("ALTER TABLE docx_external_sessions ADD COLUMN owner TEXT NOT NULL DEFAULT ''")
  }
  const externalDir = join(docx.filesDir, 'external-edits')
  mkdirSync(externalDir, { recursive: true })

  /** 上次成功导入的 bytes（内存；equals 去重无新 Hash）+ 会话 CAS 基线 + 冲突信息。 */
  const lastImported = new Map()
  const expectedRevision = new Map()
  const watchers = new Map()
  const conflicts = new Map()
  const inFlight = new Set()

  const rowOf = id => {
    const row = db.prepare('SELECT * FROM docx_external_sessions WHERE id=?').get(String(id || ''))
    if (!row) fail('外部编辑会话不存在', 404)
    return row
  }
  const touch = (id, fields = {}) => {
    db.prepare('UPDATE docx_external_sessions SET last_seen_mtime=COALESCE(?,last_seen_mtime), updated_at=?, status=COALESCE(?,status) WHERE id=?')
      .run(fields.mtime ?? null, new Date().toISOString(), fields.status ?? null, id)
  }

  /** 读受管副本完整 bytes：短暂 0 字节/文件忙（Office 原子 rename 半程）限时重试。 */
  const readCopyStable = async copyPath => {
    const deadline = Date.now() + READ_DEADLINE_MS
    let lastReason = ''
    while (Date.now() < deadline) {
      try {
        const info = statSync(copyPath)
        if (info.size === 0) { lastReason = '外部副本短暂为 0 字节（保存未完成）'; await sleep(READ_RETRY_MS); continue }
        const bytes = readFileSync(copyPath)
        if (bytes.length === 0) { lastReason = '外部副本读出 0 字节（保存未完成）'; await sleep(READ_RETRY_MS); continue }
        return { bytes, mtime: info.mtimeMs }
      } catch (error) {
        // 原子 rename 半程 ENOENT / Office 独占 EBUSY/EPERM：等下一拍再读
        lastReason = `外部副本暂不可读（${error.code || 'fs 错误'}）`
        await sleep(READ_RETRY_MS)
      }
    }
    return { bytes: null, reason: `${lastReason}：重试上限（${READ_DEADLINE_MS}ms）内未读到完整内容，副本与状态原样保留，下一事件继续` }
  }

  /** 一次导入尝试：去重（与上次成功导入/当前版本 equals）→ docx.save CAS 成新版本。 */
  const importOnce = async sessionId => {
    const session = rowOf(sessionId)
    if (session.status !== 'open') return { imported: false, reason: 'session-closed' }
    const { bytes, mtime, reason } = await readCopyStable(session.copy_path)
    if (!bytes) return { imported: false, reason: 'unreadable', error: reason }
    // 连续重复事件（同内容）不重复升版
    if (lastImported.get(session.id)?.equals(bytes)) return { imported: false, reason: 'duplicate' }
    const current = await docx.open({ documentId: session.document_id })
    if (Buffer.from(current.contentBase64, 'base64').equals(bytes)) {
      lastImported.set(session.id, bytes)
      expectedRevision.set(session.id, current.revision)
      touch(session.id, { mtime })
      return { imported: false, reason: 'already-current' }
    }
    // CAS 基线=会话已同步到的版本：Agent/另一窗口先升版（当前版本 ≠ 会话基线）时
    // 具名 409，外部 bytes 原封保留（原 r1/r2 不被默覆盖）；重启后从会话行基线起步。
    const expected = expectedRevision.get(session.id) ?? session.base_revision
    if (current.revision !== expected) {
      conflicts.set(session.id, `文书已由其他窗口升版（当前 r${current.revision}，会话基线 r${expected}）：外部回写暂停，外部副本保留待人工核对`)
      return { imported: false, reason: 'conflict', error: conflicts.get(session.id) }
    }
    try {
      const saved = await docx.save({ documentId: session.document_id, expectedRevision: expected,
        contentBase64: bytes.toString('base64'), note: '外部编辑回写' })
      expectedRevision.set(session.id, saved.revision)
      lastImported.set(session.id, bytes)
      conflicts.delete(session.id)
      touch(session.id, { mtime })
      return { imported: true, revision: saved.revision }
    } catch (error) {
      // CAS 409（Agent/另一窗口先升版）或字节校验失败：外部 bytes 原封保留，
      // lastImported 不推进，会话保持 open，修复后自动重试。
      conflicts.set(session.id, error instanceof Error ? error.message : String(error))
      return { imported: false, reason: 'conflict', error: conflicts.get(session.id) }
    }
  }

  const queueImport = sessionId => {
    if (inFlight.has(sessionId)) return
    inFlight.add(sessionId)
    Promise.resolve().then(() => importOnce(sessionId))
      .catch(() => { /* importOnce 内部已具名落 conflict；观察器面不让异常逸出 */ })
      .finally(() => inFlight.delete(sessionId))
  }

  const startWatch = session => {
    if (watchers.has(session.id)) return
    const dir = dirname(session.copy_path), base = basename(session.copy_path)
    let dirWatcher = null
    try {
      // 监听父目录并按精确文件名过滤：原子 rename/同长度改写/同目录其他文档
      // （含 ~$ Office 锁文件）都不误伤
      dirWatcher = watch(dir, { persistent: false }, (_event, filename) => {
        if (filename === null || filename === base) queueImport(session.id)
      })
    } catch { dirWatcher = null }
    const poll = setInterval(() => queueImport(session.id), POLL_MS)
    if (poll.unref) poll.unref()
    watchers.set(session.id, { dirWatcher, poll })
  }

  const stopWatch = sessionId => {
    const handle = watchers.get(sessionId)
    if (!handle) return
    clearInterval(handle.poll)
    try { handle.dirWatcher?.close() } catch { /* 已关闭时幂等 */ }
    watchers.delete(sessionId)
  }

  const toSession = row => ({ id: row.id, document_id: row.document_id, base_revision: row.base_revision,
    copy_path: row.copy_path, status: row.status, last_seen_mtime: row.last_seen_mtime,
    created_at: row.created_at, updated_at: row.updated_at,
    ...(conflicts.has(row.id) ? { conflict: conflicts.get(row.id) } : {}) })

  return {
    /** A0535：受管副本交给外部 Office；shellOpen 未注入=具名拒绝外部编辑功能。 */
    async openSession(input) {
      if (typeof shellOpen !== 'function') {
        fail('外部编辑未接通：宿主 shell.openPath 能力未注入（shellOpen 缺失），外部编辑功能不可用', 503)
      }
      const documentId = String(input?.documentId ?? input?.document_id ?? '')
      if (!documentId) fail('缺少文书 id（documentId）')
      const file = await docx.open({ documentId })
      const bytes = Buffer.from(file.contentBase64, 'base64')
      const id = `ext-${randomUUID()}`
      const copyPath = join(externalDir, `${id}.docx`)
      writeFileSync(copyPath, bytes, { flag: 'wx', mode: 0o600 })
      const now = new Date().toISOString()
      // P11-W56：登记会话 owner（actor 可选；未传按空=本机单用户遗留语义）。
      const owner = typeof input?.actor === 'string' ? input.actor.trim() : ''
      db.prepare(`INSERT INTO docx_external_sessions (id, document_id, base_revision, copy_path, status, last_seen_mtime, created_at, updated_at, owner)
        VALUES (?,?,?,?,'open',?,?,?,?,?)`).run(id, documentId, file.revision, copyPath, Date.now(), now, now, owner)
      // 开会话时的副本即基线：同内容事件不重复升版；CAS 基线=开会话版本
      lastImported.set(id, bytes)
      expectedRevision.set(id, file.revision)
      startWatch({ id, copy_path: copyPath })
      try { await shellOpen(copyPath) } catch (error) {
        stopWatch(id)
        try { unlinkSync(copyPath) } catch { /* 副本清理失败不掩盖原错 */ }
        db.prepare('DELETE FROM docx_external_sessions WHERE id=?').run(id)
        lastImported.delete(id)
        fail(`外部 Office 打开失败：${error instanceof Error ? error.message : String(error)}`, 502)
      }
      return { ok: true, session: toSession(db.prepare('SELECT * FROM docx_external_sessions WHERE id=?').get(id)) }
    },

    /** 手动触发一次导入检测（观察器的显式入口；watch 事件也走同一函数）。 */
    async watch(input) {
      const id = String(input?.id ?? '')
      const session = rowOf(id)
      if (session.status !== 'open') fail('会话已结束，无法继续观察', 409)
      startWatch(session)
      return { ok: true, ...(await importOnce(id)) }
    },

    /** 结束编辑：先最后完整读/比较/保存，成功才关会话并清受管 staging。 */
    async finish(input) {
      const id = String(input?.id ?? '')
      const session = rowOf(id)
      if (session.status !== 'open') return { ok: true, session: toSession(session), already: true }
      if (input?.discard === true) {
        stopWatch(id)
        try { unlinkSync(session.copy_path) } catch { /* 已被外部清理时幂等 */ }
        touch(id, { status: 'discarded' })
        lastImported.delete(id)
        conflicts.delete(id)
        return { ok: true, discarded: true, session: toSession(db.prepare('SELECT * FROM docx_external_sessions WHERE id=?').get(id)) }
      }
      const outcome = await importOnce(id)
      if (!outcome.imported && !['already-current', 'duplicate'].includes(outcome.reason)) {
        // 导入失败不释放状态不删唯一修改：副本与会话保持 open（退出重开可回收）
        return { ok: false, reason: outcome.reason, error: outcome.error, session: toSession(rowOf(id)) }
      }
      stopWatch(id)
      try { unlinkSync(session.copy_path) } catch { /* staging 清理失败不掩盖成功导入 */ }
      touch(id, { status: 'finished' })
      lastImported.delete(id)
      expectedRevision.delete(id)
      conflicts.delete(id)
      return { ok: true, imported: outcome.imported, ...(outcome.imported ? { revision: outcome.revision } : {}), session: toSession(rowOf(id)) }
    },

    /** 退出重开恢复：重挂观察器并立即尝试一次回库（只动已保存内容）。 */
    async recover(input) {
      const id = String(input?.id ?? '')
      const session = rowOf(id)
      if (session.status !== 'open') fail('该会话已结束，无需恢复', 409)
      startWatch(session)
      const outcome = await importOnce(id)
      return { ok: true, recovered: true, ...(outcome.imported ? { imported: true, revision: outcome.revision } : outcome), session: toSession(rowOf(id)) }
    },

    /** recoveryPane 数据面：open 会话列表（可按文书过滤）。 */
    listSessions(input = {}) {
      const rows = input?.documentId || input?.document_id
        ? db.prepare("SELECT * FROM docx_external_sessions WHERE document_id=? ORDER BY created_at DESC LIMIT 50").all(String(input.documentId ?? input.document_id))
        : db.prepare("SELECT * FROM docx_external_sessions WHERE status='open' ORDER BY created_at DESC LIMIT 50").all()
      return rows.map(toSession)
    },
    status(input = {}) {
      const sessions = this.listSessions(input)
      return { ok: true, sessions }
    },

    /** A1025 项目 FID 发布：把已保存版本写回原路径（唯一 canonical，不改版本链）。 */
    async publish(input) {
      const fid = String(input?.fid ?? '').trim()
      if (fid === '') fail('缺少项目文件坐标（fid）')
      const binding = db.prepare('SELECT * FROM docx_source_bindings WHERE fid=?').get(fid)
      if (!binding) fail('该项目文件尚未绑定文书（先带 sourceFid 保存一次）', 404)
      if (!Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision < 1) {
        fail('发布需要 expectedRevision：漏版本号拒绝覆盖（乐观锁必传）', 409)
      }
      const current = await docx.open({ documentId: binding.document_id })
      if (current.revision !== input.expectedRevision) {
        fail(`文书已有新版本（当前 r${current.revision}，基线 r${input.expectedRevision}）：请刷新后重试发布`, 409)
      }
      // 原路径实际字节必须仍对应某个已知版本（同秒外部改写=字节对不上任何版本→拒绝覆盖）
      let targetBytes
      try { targetBytes = readFileSync(fid) } catch (error) {
        return { ok: false, code: 'publish_failed', document_saved: true, published: false, recoverable: true,
          reason: `项目文件暂不可读（${error.code || 'fs 错误'}）：文书已保存，项目文件未同步，可修复权限后重试` }
      }
      let expectedBytes = null
      if (Number.isSafeInteger(binding.last_published_revision) && binding.last_published_revision >= 1) {
        const published = await docx.open({ documentId: binding.document_id, revision: binding.last_published_revision })
        expectedBytes = Buffer.from(published.contentBase64, 'base64')
      } else {
        for (const row of db.prepare("SELECT revision FROM doc_versions WHERE document_id=? AND attachment_path<>'' ORDER BY revision DESC LIMIT 50").all(binding.document_id)) {
          const candidate = await docx.open({ documentId: binding.document_id, revision: row.revision })
          const bytes = Buffer.from(candidate.contentBase64, 'base64')
          if (bytes.equals(targetBytes)) { expectedBytes = bytes; break }
        }
      }
      if (!expectedBytes || !expectedBytes.equals(targetBytes)) {
        fail('项目文件在库外被改写过（当前字节不对应任何已知版本）：拒绝覆盖，请先核对库外修改', 409)
      }
      const bytes = Buffer.from(current.contentBase64, 'base64')
      const temporary = `${fid}.juscite-publish-${randomUUID()}.tmp`
      try {
        writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 })
        renameSync(temporary, fid)
      } catch (error) {
        try { unlinkSync(temporary) } catch { /* 临时件清理幂等 */ }
        return { ok: false, code: 'publish_readonly', document_saved: true, published: false, recoverable: true,
          reason: `项目文件写入失败（${error.code || 'fs 错误'}）：文书已保存，项目文件未同步（两状态），可恢复历史/重试` }
      }
      db.prepare('UPDATE docx_source_bindings SET last_published_revision=? WHERE fid=?').run(current.revision, fid)
      return { ok: true, fid, document_id: binding.document_id, published_revision: current.revision }
    },

    /** 停用全部观察器（插件卸载/探针收尾）。 */
    close() {
      for (const id of [...watchers.keys()]) stopWatch(id)
      lastImported.clear()
      expectedRevision.clear()
      conflicts.clear()
    },

    /** P11-W56（A0535 release 子集/A0545 doc-unlock）：释放一个外部编辑会话。
     *  只允许当前 actor 释放自己的会话（或本机遗留无 owner 会话）；他人活跃会话
     *  409 具名拒绝（不能取消别人活跃 CAS）；非 open 会话幂等返回。 */
    async release(input) {
      const outcome = releaseExternalSession(db, input?.id, input?.actor)
      if (outcome.released) stopWatch(String(input?.id ?? ''))
      return outcome
    },
  }
}

/** P11-W56：释放外部编辑会话的独立面（服务方法与运维 CLI doc-unlock 共用同一实现）。
 *  db=docs 库连接。actor 缺失或非本人（owner 非空且不等）→ 409；未 open 幂等。 */
export function releaseExternalSession(db, id, actor) {
  const sessionId = String(id ?? '')
  const who = typeof actor === 'string' ? actor.trim() : ''
  if (!sessionId) fail('缺少外部编辑会话 id（id）')
  if (!who) fail('释放会话须携带 actor（本机单用户为 local）')
  const row = db.prepare('SELECT * FROM docx_external_sessions WHERE id=?').get(sessionId)
  if (!row) fail('外部编辑会话不存在', 404)
  if (row.status !== 'open') return { ok: true, released: false, already: true, session: { id: row.id, status: row.status } }
  if (row.owner && row.owner !== who) {
    fail('他人的活跃外部编辑会话不能由本 actor 释放（不能取消别人活跃 CAS）', 409)
  }
  const now = new Date().toISOString()
  db.prepare("UPDATE docx_external_sessions SET status='released', updated_at=? WHERE id=?").run(now, sessionId)
  try { unlinkSync(row.copy_path) } catch { /* staging 清理失败不掩盖释放本身；副本可能已被外部清理 */ }
  return { ok: true, released: true, session: { id: sessionId, document_id: row.document_id, status: 'released', releasedBy: who } }
}

/** P11-W56：外部编辑会话列表与释放路由（A0535 同函数面；CLI doc-unlock 走
 *  releaseExternalSession 独立面，本路由面供 docs 客户端/运维 UI 使用）。
 *  DSH 插件路由为精确路径（无 :param），释放按动词子路径 POST /external-edit/sessions/release。 */
export function registerExternalEditRoutes(ctx, { docs } = {}) {
  if (!docs || typeof docs.listSessions !== 'function' || typeof docs.release !== 'function')
    throw new Error('registerExternalEditRoutes 需要 docs 外部编辑服务（listSessions/release）')
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-docs${path}`, methods, requestBody: 'buffered',
    async fetch(request) {
      try {
        return await handler(request)
      } catch (error) {
        const status = error?.docsStatus || 400
        return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, status)
      }
    },
  }), `juscite-docs: /api/juscite-docs${path}`)
  route('/external-edit/sessions', ['GET', 'HEAD'], request => {
    const url = new URL(request.url)
    return json({ ok: true, sessions: docs.listSessions({ documentId: url.searchParams.get('documentId') ?? undefined }) })
  })
  route('/external-edit/sessions/release', ['POST'], async request => {
    const body = await request.json()
    return json({ ok: true, ...await docs.release({ id: body?.id, actor: body?.actor }) })
  })
}
