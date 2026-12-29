/** CasesRegistryStore core SQLite store (CRUD, lifecycle, conflict & import delegation). */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { NamedApiError } from '../shared.js'
import { ROLES } from './conflict-rules.js'
import { assertSafeCaseId, caseFieldDiff, clampLimit, rowToCase } from './helpers.js'
import { initCasesRegistrySchema } from './schema.js'
import { CONFLICT_QUERY_ROLE, checkConflictImpl, resolveConflictImpl, scanFirmConflictsImpl, toStoredPartyRole } from './conflict-scan.js'
import { commitImportImpl, folderPlanImpl, pageCasesImpl, purgeCaseImpl, reconnectCaseDirectoryImpl, recordAiReviewImpl, removeCaseImpl } from './store-ops.js'
import { attachSubMethods } from './cases-store-sub.js'

export class CasesRegistryStore {
  static CONFLICT_QUERY_ROLE = CONFLICT_QUERY_ROLE
  static toStoredPartyRole = toStoredPartyRole

  constructor(dbPath, caseRoot) {
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    initCasesRegistrySchema(this.db)
    this.caseRoot = caseRoot ?? null
    this.evidenceStore = null
    this.caseFolders = null
  }

  create(input) {
    const now = Date.now()
    if (this.access?.team && !this.access.state()?.creating) throw new NamedApiError('forbidden','须经团队注册后建案',403)
    const id = this.access?.state()?.creating ?? input.id ?? `case_${randomUUID()}`
    this.db
      .prepare(
        `INSERT INTO cases (id, title, case_no, party, owner, stage, summary, strategies, risk, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
      )
      .run(id, input.title, input.caseNo ?? null, input.party ?? null, input.owner ?? null, input.stage ?? 'intake', now, now)
    this.access?.created(id)
    if (input.deferDir !== true) this.ensureCaseDir(id)
    // P07-W01：notes 主档挂载后随建案生成案件笔记本（nb_<caseId>，kind='case'）
    if (this.notesStore?.onCaseCreated) this.notesStore.onCaseCreated(id, input.title)
    return this.get(id)
  }

  /** P13-W17 K0171 组合建档：案件+当事人+首条办案笔记一次提交；校验先行（事务外），
   * 失败零残留。P07-W01 起 addNote 经 notesStore 写主档，其内部自带 BEGIN IMMEDIATE，
   * 与外层手工事务同连接互斥（嵌套 BEGIN 报错）——故案件+当事人一组事务，firstNote
   * 随后经 notesStore 独立事务写入，笔记失败时补偿移除本组，保持「任一步失败零残留」
   * 的验收语义。 */
  createBundle(input) {
    if (typeof input?.title !== 'string' || !input.title.trim()) {
      throw new NamedApiError('validation_error', 'case needs a non-empty string title')
    }
    if (!Array.isArray(input.parties)) throw new NamedApiError('validation_error', 'bundle parties must be an array')
    for (const party of input.parties) {
      if (!party || typeof party !== 'object' || typeof party.name !== 'string' || !party.name.trim()) {
        throw new NamedApiError('validation_error', 'bundle party needs a non-empty string name')
      }
      if (!ROLES.includes(party.role)) throw new NamedApiError('validation_error', 'bundle party role 无效')
      if (party.clientId !== undefined && typeof party.clientId !== 'string') {
        throw new NamedApiError('validation_error', 'bundle party clientId must be a string')
      }
    }
    if (input.firstNote !== undefined && typeof input.firstNote !== 'string') {
      throw new NamedApiError('validation_error', 'bundle firstNote must be a string')
    }
    this.db.exec('BEGIN IMMEDIATE')
    let created
    try {
      created = this.create({ title: input.title })
      for (const party of input.parties) {
        this.addParty({ caseId: created.id, name: party.name, role: party.role, ...(party.clientId ? { clientId: party.clientId } : {}) })
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    if (input.firstNote !== undefined) {
      try {
        this.addNote({ caseId: created.id, body: input.firstNote })
      } catch (error) {
        this.remove(created.id)
        throw error
      }
    }
    this.appendAudit('case.bundle.create', created.id, { parties: input.parties.length, note: input.firstNote !== undefined })
    return this.detail(created.id, {})
  }

  get(id) {
    if (this.access && !this.access.visible(id)) return undefined
    const r = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
    return r ? rowToCase(r) : undefined
  }

  list(opts = {}) {
    const limit = clampLimit(opts.limit, 200)
    if (this.access?.team) return this.db.prepare("SELECT * FROM cases WHERE deleted_at='' ORDER BY created_at DESC,id").all()
      .filter(row=>this.access.visible(row.id)).slice(0,limit).map(rowToCase)
    // P13-W17 K0461：默认滤软删；includeDeleted 显式放开（回收站读面走 /cases/trash 专用路由）。
    const rows = opts.includeDeleted
      ? this.db.prepare('SELECT * FROM cases ORDER BY created_at DESC, id LIMIT ?').all(limit)
      : this.db.prepare("SELECT * FROM cases WHERE deleted_at='' ORDER BY created_at DESC, id LIMIT ?").all(limit)
    return rows.map(rowToCase)
  }

  /** cases:search：title/case_no/party 子串匹配（LIKE 转义 % _）。P13-W17 K0461：默认滤软删。
   * P13-W21（K0475）：opts.all=true 时返回权限过滤后的全部匹配（供 /cases/search 权限过滤后分页、真实 total）。 */
  search(query, opts = {}) {
    const limit = clampLimit(opts.limit, 200)
    const all = opts.all === true
    const like = `%${query.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
    const rows = this.db
      .prepare(
        `SELECT * FROM cases
         WHERE ${opts.includeDeleted ? '' : "deleted_at='' AND "}(title LIKE ? ESCAPE '\\' OR case_no LIKE ? ESCAPE '\\' OR party LIKE ? ESCAPE '\\')
         ORDER BY updated_at DESC, id LIMIT ?`,
      )
      .all(like, like, like, all || this.access?.team ? -1 : limit)
    const visible = rows.filter(row=>!this.access||this.access.visible(row.id))
    return (all ? visible : visible.slice(0, limit)).map(rowToCase)
  }

  update(id, patch, expectedRevision) {
    return this.mutateCase(id, expectedRevision, () => {
      const cur = this.get(id)
      if (!cur) return undefined
      // P13-W17 A0213 字段级审计：先比对实际变更键（本写路径可写的全部字段）；
      // 零变化不执行 UPDATE（不升业务版本）不记事件；有变化一动作一事件带 before/after 与新 revision。
      // 名单用 rowToCase 驼峰键（case_no 列名在该返回形状下恒 undefined，按驼峰才能真实比对）。
      const next = {
        title: patch.title ?? cur.title,
        caseNo: patch.caseNo !== undefined ? patch.caseNo : cur.caseNo,
        party: patch.party !== undefined ? patch.party : cur.party,
        owner: patch.owner !== undefined ? patch.owner : cur.owner,
        stage: patch.stage ?? cur.stage,
      }
      const changed = caseFieldDiff(cur, next, ['title', 'caseNo', 'party', 'owner', 'stage'])
      if (!Object.keys(changed).length) return cur
      this.db
        .prepare('UPDATE cases SET title = ?, case_no = ?, party = ?, owner = ?, stage = ?, updated_at = ?, revision = revision + 1 WHERE id = ?')
        .run(next.title, next.caseNo, next.party, next.owner, next.stage, Date.now(), id)
      const saved = this.get(id)
      this.appendAudit('case.field-update', id, { changed, revision: saved.revision })
      return saved
    })
  }

  /** #161: compare and write share the SQLite writer lock; stale writes change nothing.
   * P07-W02（主审改口 2026-12-14）：允许嵌套——已在事务内时用 SAVEPOINT，使「采纳/写入/
   * 审计」可在同一事务内完成并在任一环节失败时整体回滚；顶层调用语义不变。 */
  mutateCase(id, expectedRevision, write) {
    if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)) {
      throw new NamedApiError('invalid_request', 'expectedRevision 必须是正整数')
    }
    const nested = this.db.isTransaction === true
    if (nested) this.db.exec('SAVEPOINT case_mutate')
    else this.db.exec('BEGIN IMMEDIATE')
    try {
      const current = this.get(id)
      if (current && expectedRevision !== undefined && current.revision !== expectedRevision) {
        throw new NamedApiError('revision_conflict', '案件已被另一窗口修改，请刷新后核对再保存。', 409, {
          ok: false, error: '案件版本冲突', conflict: { current: current.revision, submitted: expectedRevision },
        })
      }
      const result = write()
      if (nested) this.db.exec('RELEASE case_mutate')
      else this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (nested) {
        try { this.db.exec('ROLLBACK TO case_mutate; RELEASE case_mutate') } catch { /* 已由外层回滚 */ }
      } else {
        this.db.exec('ROLLBACK')
      }
      throw error
    }
  }

  remove(id, options = {}) { return removeCaseImpl(this, id, options) }
  softDelete(id) {
    const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
    if (!row) return false
    if (row.deleted_at) return true
    const now = Date.now()
    const purgeAfter = now + 30 * 86400000
    const result = this.db
      .prepare("UPDATE cases SET deleted_at = ?, deleted_from_status = ?, case_status = 'archived', lifecycle = 'trash', trashed_at = ?, purge_after = ?, previous_status = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND deleted_at = ''")
      .run(new Date(now).toISOString().slice(0, 10), row.case_status, now, purgeAfter, row.case_status, now, id)
    if (!result.changes) {
      // 并发窗已先删：重读一次，已删则 true 否则 false。
      return Boolean(this.db.prepare('SELECT deleted_at FROM cases WHERE id = ?').get(id)?.deleted_at)
    }
    this.appendAudit('case.trash', id, { fromStatus: row.case_status })
    return true
  }

  /** 从回收站恢复：复用 mutateCase CAS（过期 expectedRevision=revision_conflict 409）；
   * 行不存在或不在回收站 → 404。恢复写回原 case_status 后记 case.restore。 */
  restore(id, expectedRevision) {
    return this.mutateCase(id, expectedRevision, () => {
      const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
      if (!row || !row.deleted_at) throw new NamedApiError('not_found', '回收站中不存在该案件', 404)
      this.db
        .prepare("UPDATE cases SET case_status = deleted_from_status, deleted_at = '', deleted_from_status = '', lifecycle = 'active', archived_at = NULL, trashed_at = NULL, purge_after = NULL, previous_status = '', updated_at = ?, revision = revision + 1 WHERE id = ? AND deleted_at <> ''")
        .run(Date.now(), id)
      this.appendAudit('case.restore', id, { toStatus: row.deleted_from_status })
      return this.get(id)
    })
  }

  /** 物理删除（仅回收站中的案件）：先按 /cases/delete 原六张关联业务表清单检查外引用，
   * 有引用 409 拒绝；无引用复用 remove()（其事务+子表清理+removeCaseDir）。 */
  purge(id) {
    const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
    if (!row?.deleted_at) throw new NamedApiError('conflict', '物理删除只允许对回收站中的案件执行', 409)
    for (const table of ['leads', 'consultations', 'nonlit_projects', 'case_mail_threads', 'case_couriers', 'case_intakes']) {
      if (this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table) && this.db.prepare(`SELECT id FROM ${table} WHERE case_id=? LIMIT 1`).get(id)) {
        throw new NamedApiError('conflict', '案件仍被来件/案源/咨询/非诉/邮件/快递引用，不能物理删除', 409, { table })
      }
    }
    return this.remove(id)
  }

  // ---- P12-W07 A0501 归档三态（lifecycle=active|archived|trash，与业务 case_status 分开）----
  // 三态迁移全走 mutateCase(expectedRevision) 并 appendAudit；无任何定时器自动删除。

  archiveCase(id, expectedRevision) {
    return this.mutateCase(id, expectedRevision, () => {
      const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
      if (!row) throw new NamedApiError('not_found', `案件不存在: ${id}`, 404)
      const currentLifecycle = row.lifecycle || 'active'
      if (currentLifecycle !== 'active') {
        throw new NamedApiError('lifecycle_conflict', `仅 active 案件可归档（当前 ${currentLifecycle}）`, 409, { lifecycle: currentLifecycle })
      }
      const now = Date.now()
      const previous = row.previous_status || row.case_status || ''
      this.db.prepare("UPDATE cases SET previous_status = ?, lifecycle = 'archived', archived_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?")
        .run(previous, now, now, id)
      this.appendAudit('case.lifecycle.archive', id, { from: row.case_status || '' })
      return this.get(id)
    })
  }

  trashCase(id, expectedRevision, options = {}) {
    return this.mutateCase(id, expectedRevision, () => {
      const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
      if (!row) throw new NamedApiError('not_found', `案件不存在: ${id}`, 404)
      const currentLifecycle = row.lifecycle || 'active'
      if (currentLifecycle === 'trash') {
        throw new NamedApiError('lifecycle_conflict', '案件已在回收站', 409, { lifecycle: 'trash' })
      }
      if (!['active', 'archived'].includes(currentLifecycle)) {
        throw new NamedApiError('lifecycle_conflict', `当前状态不可移入回收站（${currentLifecycle}）`, 409, { lifecycle: currentLifecycle })
      }
      // 30 天默认为用户可配置等待期，不是法律保管结论；仅作 purge_after 展示/门槛。
      const retentionDays = options?.retentionDays === undefined ? 30 : Number(options.retentionDays)
      if (!Number.isSafeInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) {
        throw new NamedApiError('validation_error', 'retentionDays 须为 1..3650 的整数', 400)
      }
      const now = Date.now()
      const purgeAfter = now + retentionDays * 86400000
      const previous = row.previous_status || row.case_status || ''
      // 同步旧 deleted_at/deleted_from_status 两列，使旧列表/dashboard 过滤与 P13-W17 回收站视图同步。
      this.db.prepare("UPDATE cases SET lifecycle = 'trash', trashed_at = ?, purge_after = ?, previous_status = ?, deleted_at = ?, deleted_from_status = ?, updated_at = ?, revision = revision + 1 WHERE id = ?")
        .run(now, purgeAfter, previous, new Date(now).toISOString().slice(0, 10), row.case_status || '', now, id)
      this.appendAudit('case.lifecycle.trash', id, { from: currentLifecycle, purgeAfter, retentionDays })
      return this.get(id)
    })
  }

  restoreCase(id, expectedRevision) {
    return this.mutateCase(id, expectedRevision, () => {
      const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
      if (!row) throw new NamedApiError('not_found', `案件不存在: ${id}`, 404)
      const currentLifecycle = row.lifecycle || 'active'
      if (currentLifecycle !== 'archived' && currentLifecycle !== 'trash') {
        throw new NamedApiError('lifecycle_conflict', `当前状态不可恢复（${currentLifecycle}）`, 409, { lifecycle: currentLifecycle })
      }
      const restoredStatus = row.previous_status || row.case_status || ''
      const now = Date.now()
      this.db.prepare("UPDATE cases SET lifecycle = 'active', archived_at = NULL, trashed_at = NULL, purge_after = NULL, case_status = ?, deleted_at = '', deleted_from_status = '', previous_status = '', updated_at = ?, revision = revision + 1 WHERE id = ?")
        .run(restoredStatus, now, id)
      this.appendAudit('case.lifecycle.restore', id, { to: restoredStatus, from: currentLifecycle })
      return this.get(id)
    })
  }

  purgeCase(id, options = {}) { return purgeCaseImpl(this, id, options) }
  pageCases(opts = {}) { return pageCasesImpl(this, opts) }
  setField(id, field, value, expectedRevision) {
    return this.mutateCase(id, expectedRevision, () => {
      const cur = this.get(id)
      if (!cur) return undefined
      if (!isDeepStrictEqual(cur[field], value)) {
        this.db.prepare(`UPDATE cases SET ${field} = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`).run(value, Date.now(), id)
        const saved = this.get(id)
        const changed = caseFieldDiff(cur, saved, [field])
        if (Object.keys(changed).length) this.appendAudit('case.field-update', id, { changed, revision: saved.revision })
        return saved
      }
      return cur
    })
  }

  count() {
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM cases').get().n)
  }

  /** 客户名软引用：party 或任一 case_party.client_name 命中该名的案件 id。 */
  caseRefsByClientName(clientName, clientId) {
    const rows = this.db
      .prepare(`SELECT DISTINCT c.id FROM cases c
                LEFT JOIN case_parties p ON p.case_id = c.id
                WHERE c.party = ? OR (p.client_name = ? AND (? IS NULL OR p.client_id='' OR p.client_id=?))`)
      .all(clientName, clientName, clientId??null, clientId??null)
    return rows.map((r) => r.id)
  }

  // ---- M02 当事人 ----
  checkConflict(queryName, rosterNames, options = {}) { return checkConflictImpl(this, queryName, rosterNames, options) }
  resolveConflict(id, decision) { return resolveConflictImpl(this, id, decision) }
  scanFirmConflicts(opts = {}) { return scanFirmConflictsImpl(this, opts) }
  folderPlan(folderPath, opts = {}, mode = 'create') { return folderPlanImpl(this, folderPath, opts, mode) }
  importPlan(folderPath, opts) { return this.folderPlan(folderPath, opts).plan }
  commitImport(input, mode = 'create', audit) { return commitImportImpl(this, input, mode, audit) }
  reconnectCaseDirectory(id, expectedRevision, candidateDir, opts = {}) { return reconnectCaseDirectoryImpl(this, id, expectedRevision, candidateDir, opts) }
  recordAiReview(input = {}) { return recordAiReviewImpl(this, input) }
}
attachSubMethods(CasesRegistryStore)
