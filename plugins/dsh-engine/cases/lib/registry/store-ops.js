/** Heavy store operations for CasesRegistryStore: remove, purge, paging, folder import, directory recovery, AI review. */
import { randomUUID } from 'node:crypto'
import {
  closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { NamedApiError } from '../shared.js'
import {
  CASE_DIR_SUBDIRS, IMPORT_MAX_FILES, changedFolder, hashImport, importKindFor, importRows, resolveImportSource, scanImportFolder,
} from './helpers.js'

function deleteCaseCoreRows(db, id) {
  db.prepare('DELETE FROM cases WHERE id = ?').run(id)
  db.prepare('DELETE FROM case_parties WHERE case_id = ?').run(id)
  db.prepare('DELETE FROM case_stage_events WHERE case_id = ?').run(id)
  db.prepare('DELETE FROM case_notes WHERE case_id = ?').run(id)
  for (const row of db.prepare('SELECT id,hit_detail FROM conflict_checks WHERE hit_case_id=?').all(id)) {
    if (!row.hit_detail || JSON.parse(row.hit_detail).detailed !== true) db.prepare('DELETE FROM conflict_checks WHERE id=?').run(row.id)
  }
  db.prepare('DELETE FROM case_material_manifests WHERE case_id = ?').run(id)
}

function detachOrDeleteCaseNotes(db, id, cur, keepNotes) {
  if (keepNotes) {
    const nb = db.prepare('SELECT id, name FROM notebooks WHERE case_id = ?').get(id)
    if (!nb) return
    db.prepare("UPDATE notebooks SET kind = 'custom', case_id = NULL, name = ?, updated_at = ? WHERE id = ?").run(`${cur.title}（笔记）`, Date.now(), nb.id)
    db.prepare("UPDATE note_links_v2 SET target_note_id = NULL, status = 'broken', resolved_at = NULL WHERE target_note_id IN (SELECT id FROM notes WHERE case_id = ?)").run(id)
    db.prepare('UPDATE notes SET case_id = NULL, source_json = ? WHERE case_id = ?').run(JSON.stringify({ unavailable: '原案件已删除', removedAt: Date.now() }), id)
    return
  }
  const rows = db.prepare('SELECT n.id, n.case_id FROM notes n LEFT JOIN notebooks b ON b.id = n.notebook_id WHERE n.case_id = ? OR b.case_id = ?').all(id, id)
  if (rows.some((r) => r.case_id !== null && r.case_id !== id)) throw new NamedApiError('conflict', '案本含其他案件的笔记，请移出后再清除案件', 409)
  const noteIds = rows.map((r) => r.id)
  if (noteIds.length) {
    const m = noteIds.map(() => '?').join(',')
    for (const sql of [
      `DELETE FROM note_kb_imports WHERE note_id IN (${m})`,
      `DELETE FROM note_links_v2 WHERE source_note_id IN (${m})`,
      `UPDATE note_links_v2 SET target_note_id = NULL, status = 'broken', resolved_at = NULL WHERE target_note_id IN (${m})`,
      `DELETE FROM note_fts WHERE note_id IN (${m})`,
      `DELETE FROM case_note_versions WHERE note_id IN (${m})`,
      `DELETE FROM case_note_materials WHERE note_id IN (${m})`,
      `DELETE FROM notes WHERE id IN (${m})`,
    ]) db.prepare(sql).run(...noteIds)
  }
  db.prepare('DELETE FROM notebooks WHERE case_id = ?').run(id)
}

export function removeCaseImpl(store, id, options = {}) {
  const cur = store.get(id)
  if (!cur) return false
  const hasNotes = Boolean(store.notesStore) && Boolean(store.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='notebooks'").get())
  store.db.exec('BEGIN')
  try {
    // /cases/purge 和 /workbench/purge 共用这一事务，在动笔记和案件目录前拒绝悬空引用。
    for (const table of ['leads', 'consultations', 'nonlit_projects', 'case_mail_threads', 'case_couriers', 'case_intakes']) {
      if (store.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table) && store.db.prepare(`SELECT id FROM ${table} WHERE case_id=? LIMIT 1`).get(id)) {
        throw new NamedApiError('conflict', '案件仍被来件/案源/咨询/非诉/邮件/快递引用，不能物理删除', 409, { table })
      }
    }
    if (hasNotes) detachOrDeleteCaseNotes(store.db, id, cur, Boolean(options.keepNotes))
    deleteCaseCoreRows(store.db, id)
    store.db.exec('COMMIT')
  } catch (err) {
    try { store.db.exec('ROLLBACK') } catch {}
    throw err
  }
  store.removeCaseDir(id)
  return true
}

export function purgeCaseImpl(store, id, options = {}) {
  const row = store.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
  if (!row) throw new NamedApiError('not_found', `案件不存在: ${id}`, 404)
  if ((row.lifecycle || 'active') !== 'trash') throw new NamedApiError('conflict', '物理删除只允许对回收站中的案件执行', 409)
  const blocking = []
  if (row.case_status === 'active') blocking.push({ kind: 'case_status', code: 'active_case', message: '案件仍在办（case_status=active）' })
  const openStages = store.db.prepare("SELECT id, name FROM case_stage_events WHERE case_id = ? AND status = 'open' ORDER BY position ASC, created_at ASC, id ASC").all(id)
  if (openStages.length) blocking.push({ kind: 'open_stages', code: 'open_stage_events', count: openStages.length, items: openStages.map((i) => ({ id: i.id, name: i.name })), message: `存在 ${openStages.length} 个未完成工作节点` })
  let evCount = 0
  if (typeof store.evidenceStore?.listByCase === 'function') {
    try { evCount = store.evidenceStore.listByCase(id).length }
    catch (err) { blocking.push({ kind: 'evidence', code: 'evidence_unreadable', message: '证据登记无法读取：' + (err?.message ?? '未知错误') }) }
  }
  if (evCount > 0) blocking.push({ kind: 'evidence', code: 'evidence_registered', count: evCount, message: `存在 ${evCount} 项证据登记` })
  const openConf = store.db.prepare("SELECT id, query_name FROM conflict_checks WHERE hit_case_id = ? AND status = 'open' ORDER BY created_at ASC, id ASC").all(id)
  if (openConf.length) blocking.push({ kind: 'conflict_checks', code: 'open_conflict_check', count: openConf.length, items: openConf.map((i) => ({ id: i.id, queryName: i.query_name })), message: `存在 ${openConf.length} 条待核对利冲记录` })
  if (blocking.length) throw new NamedApiError('purge_blocked', '存在阻止永久清理的事项，未删除任何数据', 409, { blocking })
  if (options?.confirm !== true) throw new NamedApiError('purge_unconfirmed', '永久清理须人工显式确认（confirm:true）', 400)
  if (!store.remove(id)) throw new NamedApiError('not_found', `案件不存在: ${id}`, 404)
  store.appendAudit('case.lifecycle.purge', id, {})
  return { purged: true, id }
}

export function pageCasesImpl(store, { query = '', status = '', court = '', our_role = '', lifecycle = '', page = 1, pageSize = 20 } = {}) {
  if (!Number.isSafeInteger(page) || page < 1) throw new NamedApiError('validation_error', 'page 必须为正整数', 400)
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 500) throw new NamedApiError('validation_error', 'pageSize 必须为 1..500 的正整数', 400)
  const where = [lifecycle === 'trash' ? "lifecycle = 'trash'" : lifecycle === 'archived' ? "lifecycle = 'archived' AND deleted_at = ''" : "lifecycle <> 'trash' AND deleted_at = ''"], params = []
  const needle = typeof query === 'string' ? query.trim() : ''
  if (needle) {
    const like = `%${needle.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
    where.push("(title LIKE ? ESCAPE '\\' OR case_no LIKE ? ESCAPE '\\' OR party LIKE ? ESCAPE '\\' OR owner LIKE ? ESCAPE '\\' OR case_status LIKE ? ESCAPE '\\')")
    params.push(like, like, like, like, like)
  }
  if (typeof status === 'string' && status.trim()) {
    if (!['draft', 'active', 'closed', 'archived'].includes(status.trim())) throw new NamedApiError('validation_error', '案件状态筛选值无效', 400)
    where.push('case_status = ?'); params.push(status.trim())
  }
  if (typeof court === 'string' && court.trim()) { where.push('court = ?'); params.push(court.trim()) }
  if (typeof our_role === 'string' && our_role.trim()) { where.push('our_role = ?'); params.push(our_role.trim()) }
  const whereSql = `WHERE ${where.join(' AND ')}`
  const total = Number(store.db.prepare(`SELECT COUNT(*) AS total FROM cases ${whereSql}`).get(...params).total)
  const rows = store.db.prepare(`SELECT id FROM cases ${whereSql} ORDER BY updated_at DESC, id ASC LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize)
  return { ids: rows.map((r) => r.id), total }
}

export function folderPlanImpl(store, folderPath, { caseId, previousToken } = {}, mode = 'create') {
  if (store.access?.team) throw new NamedApiError('forbidden', '团队连接不能导入服务器目录', 403)
  const path = resolveImportSource(folderPath), source = realpathSync(path)
  if (source !== path || lstatSync(path).isSymbolicLink()) throw new NamedApiError('validation_error', '请选择真实目录，不能使用目录链接')
  if (!store.caseRoot) throw new NamedApiError('internal_error', '未配置案件目录', 500)
  const diff = relative(source, resolve(store.caseRoot))
  if (!diff || (!isAbsolute(diff) && diff !== '..' && !diff.startsWith('..' + sep))) throw new NamedApiError('validation_error', '导入源不得包含案件存储目录')
  const actor = store.access?.state()?.actor?.principalId || 'local'
  const last = store.db.prepare('SELECT * FROM case_import_batches WHERE actor=? AND source=? AND mode=? ORDER BY rowid DESC LIMIT 1').get(actor, source, mode)
  if ((caseId && caseId !== last?.case_id) || (previousToken && previousToken !== last?.token)) throw changedFolder()
  if (last && (!store.get(last.case_id) || !store.db.prepare("SELECT 1 FROM cases WHERE id=? AND deleted_at=''").get(last.case_id))) throw changedFolder()
  const dest = last && join(store.caseDir(last.case_id), 'evidence')
  if (dest && (!existsSync(dest) || realpathSync(dest) !== dest || lstatSync(dest).isSymbolicLink())) throw changedFolder()
  const old = new Map(last ? JSON.parse(last.saved).map((r) => [r.path, r]) : []), used = new Set(dest ? readdirSync(dest).map((s) => s.toLowerCase()) : [])
  const rows = scanImportFolder(source, mode === 'create' ? CASE_DIR_SUBDIRS : []), digest = hashImport(JSON.stringify([actor, source, mode, rows])), names = []
  for (const r of rows) {
    if (r.status) continue
    const prior = old.get(r.path)
    if (prior?.hash === r.hash) {
      r.name = prior.name
      try {
        const file = join(dest, prior.name), meta = lstatSync(file)
        if (!meta.isFile() || meta.size !== r.bytes || realpathSync(file) !== file || hashImport(readFileSync(file)) !== r.hash) throw changedFolder()
        r.status = 'skipped'; r.reason = 'already_imported'
      } catch (e) { r.status = 'failed'; r.reason = 'target_changed'; r.error = e.code || e.message }
      continue
    }
    if (prior) r.updated = true
    if (names.length >= IMPORT_MAX_FILES) { r.status = 'skipped'; r.reason = 'batch_limit'; continue }
    const base = basename(r.path); let name = base
    for (let n = 2; used.has(name.toLowerCase()); n++) name = base.replace(/(\.[^.]+)?$/, '_' + n + '$1')
    used.add(name.toLowerCase()); names.push(name); r.status = 'accepted'; r.name = name
  }
  const planToken = hashImport(JSON.stringify([digest, last?.token, rows]))
  const plan = { ok: true, planToken, folderPath: source, count: names.length, names, ...importRows(rows), action: last ? 'continue-case-folder' : 'create-case-from-folder', ...(last ? { caseId: last.case_id, previousToken: last.token } : {}) }
  return { plan, digest, actor, old }
}

export function commitImportImpl(store, input, mode = 'create', audit) {
  const { folderPath, planToken, owner, caseId, previousToken } = input
  const prior = store.db.prepare('SELECT * FROM case_import_batches WHERE token=? AND mode=?').get(planToken || '', mode)
  const { plan, actor, digest, old } = store.folderPlan(folderPath, prior ? {} : input, mode)
  if (prior) {
    if (plan.failed.some((r) => r.reason === 'target_changed') || prior.actor !== actor || prior.digest !== digest || prior.case_id !== plan.caseId || (caseId && caseId !== prior.case_id) || (previousToken && previousToken !== prior.previous)) throw changedFolder()
    return { ...JSON.parse(prior.response), alreadyCommitted: true }
  }
  if (planToken !== plan.planToken) throw changedFolder()
  const id = plan.caseId || 'case_' + randomUUID(), dir = store.caseDir(id)
  if (!dir || (!plan.caseId && existsSync(dir))) throw changedFolder()
  const created = [], files = []
  store.db.exec('BEGIN IMMEDIATE')
  try {
    const cursor = store.db.prepare('SELECT token FROM case_import_batches WHERE actor=? AND source=? AND mode=? ORDER BY rowid DESC LIMIT 1').get(actor, plan.folderPath, mode)
    if (cursor?.token !== plan.previousToken) throw changedFolder()
    if (!plan.caseId) store.create({ title: basename(plan.folderPath) || '导入案件', id, ...(mode === 'import' ? { stage: '导入' } : {}), ...(typeof owner === 'string' && owner.trim() ? { owner: owner.trim() } : {}) })
    const target = join(dir, 'evidence')
    if (realpathSync(target) !== target || lstatSync(target).isSymbolicLink()) throw changedFolder()
    for (const r of plan.items) {
      if (r.status !== 'accepted') continue
      const src = join(plan.folderPath, r.path), dest = join(target, r.name)
      if (realpathSync(src) !== src || lstatSync(src).size !== r.bytes) throw changedFolder()
      const bytes = readFileSync(src); if (hashImport(bytes) !== r.hash) throw changedFolder()
      let fd
      try { fd = openSync(dest, 'wx'); try { writeFileSync(fd, bytes) } finally { closeSync(fd) } }
      catch (e) { if (e.code === 'EEXIST') throw changedFolder(); if (fd !== undefined) unlinkSync(dest); r.status = 'failed'; r.reason = 'copy_failed'; r.error = e.code || e.message; continue }
      created.push(dest); files.push({ name: r.name, kind: importKindFor(r.name), bytes: r.bytes, parseStatus: 'deferred' })
      old.set(r.path, { path: r.path, hash: r.hash, name: r.name })
    }
    if (hashImport(JSON.stringify([actor, plan.folderPath, mode, scanImportFolder(plan.folderPath, mode === 'create' ? CASE_DIR_SUBDIRS : [])])) !== digest) throw changedFolder()
    const result = { ok: true, alreadyCommitted: false, caseId: id, folderPath: plan.folderPath, files, imported: files.length, ...importRows(plan.items), previousToken: planToken }
    const event = { kind: mode === 'import' ? 'case.importFolder' : 'case.create', subject: id, payload: { title: basename(plan.folderPath), sourceDir: plan.folderPath, files: files.length, via: mode === 'import' ? 'importFromFolder' : 'createFromFolder' } }
    if (!plan.caseId) { if (audit) audit(event); else store.appendAudit(event.kind, id, event.payload) }
    store.appendAudit('case.import.commit', planToken, { caseId: id, files: files.length, failed: result.failed.length, skipped: result.skipped.length })
    store.db.prepare('INSERT INTO case_import_batches VALUES(?,?,?,?,?,?,?,?,?)').run(planToken, actor, plan.folderPath, mode, id, digest, plan.previousToken || null, JSON.stringify([...old.values()]), JSON.stringify(result))
    store.db.exec('COMMIT'); return result
  } catch (error) {
    store.db.exec('ROLLBACK')
    if (!plan.caseId && store.caseDir(id) === dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true })
    else for (const file of created) unlinkSync(file)
    throw error
  }
}

function inspectRecoveryDir(resolvedDir, id) {
  let isKnownSame = false, unknownOwnership = false, dirEmpty = false
  try { dirEmpty = readdirSync(resolvedDir).length === 0 } catch {}
  const metaPath = join(resolvedDir, 'case.json')
  if (existsSync(metaPath)) {
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8'))
      if (meta?.caseId && meta.caseId !== id) throw new NamedApiError('recovery_dir_mismatch', `目录内 case.json 属于案件 ${meta.caseId}，与当前案件不符`, 409, { otherCaseId: meta.caseId })
      if (meta?.caseId === id) isKnownSame = true; else unknownOwnership = true
    } catch (err) { if (err instanceof NamedApiError) throw err; unknownOwnership = true }
  } else unknownOwnership = true
  return { isKnownSame, unknownOwnership, dirEmpty }
}

export function reconnectCaseDirectoryImpl(store, id, expectedRevision, candidateDir, { confirm = false } = {}) {
  const dir = String(candidateDir ?? '').trim()
  if (!dir) throw new NamedApiError('validation_error', '请选择有效目录', 400)
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new NamedApiError('recovery_dir_invalid', `目录不存在或不可读取：${dir}`, 400)
  return store.mutateCase(id, expectedRevision, () => {
    const resolvedDir = resolve(dir), owner = store.db.prepare('SELECT id FROM cases WHERE recovery_dir = ? AND id <> ?').get(resolvedDir, id)
    if (owner) throw new NamedApiError('recovery_dir_owned_by_other', `该目录已绑定至其他案件（${owner.id}），拒绝关联`, 409, { otherCaseId: owner.id })
    const { isKnownSame, unknownOwnership, dirEmpty } = inspectRecoveryDir(resolvedDir, id)
    if (unknownOwnership && confirm !== true) {
      return { bound: false, unknownOwnership: true, dirEmpty, warning: dirEmpty ? '所选目录为空目录，无法确认归属；确认后仅重建四子目录骨架，不虚构历史材料。' : '所选目录为非空普通目录且归属未知，请显式确认后才绑定并补建四子目录骨架。' }
    }
    for (const sub of CASE_DIR_SUBDIRS) mkdirSync(join(resolvedDir, sub), { recursive: true })
    store.db.prepare('UPDATE cases SET recovery_dir = ?, updated_at = ?, revision = revision + 1 WHERE id = ?').run(resolvedDir, Date.now(), id)
    store.appendAudit('case.recovery.bind', id, { candidateDir: resolvedDir, unknownOwnership, dirEmpty, isKnownSame })
    return { bound: true, caseId: id, recoveryDir: resolvedDir, revision: store.get(id).revision, unknownOwnership, dirEmpty, materialsRestored: false }
  })
}

export function recordAiReviewImpl(store, input = {}) {
  const requestId = typeof input?.requestId === 'string' ? input.requestId.trim() : ''
  if (!requestId) throw new NamedApiError('validation_error', 'AI复核需要 requestId')
  const row = store.db.prepare('SELECT * FROM case_ai_requests WHERE id = ?').get(requestId)
  if (!row || !['autoFill', 'analyzeImportFolder', 'recognizeContract', 'review_memo_start', 'classify_rows', 'refine'].includes(row.kind)) throw new NamedApiError('not_found', 'AI请求台账行不存在', 404)
  if (typeof input.id === 'string' && input.id && row.case_id && row.case_id !== input.id) throw new NamedApiError('not_found', 'AI请求台账行不存在', 404)
  if (!['adopted', 'rejected', 'edited'].includes(input.decision)) throw new NamedApiError('validation_error', 'decision 须为 adopted、rejected 或 edited')
  const now = Date.now(), guarded = Number.isSafeInteger(input.expectedRevision)
  const result = { suggestion: input.suggestion ?? null, finalText: input.finalText ?? null, decision: input.decision, reason: input.reason ?? '', inputRevision: input.inputRevision ?? null, objectType: input.objectType ?? '', objectId: input.objectId ?? '', reviewedAt: now, ...(input.usage ? { usage: input.usage } : {}) }
  const updated = store.db.prepare(`UPDATE case_ai_requests SET result = ?, status = 'reviewed', updated_at = ? WHERE id = ?${guarded ? " AND status != 'reviewed'" : ''}`).run(JSON.stringify(result), now, requestId)
  if (guarded && Number(updated.changes) !== 1) throw new NamedApiError('revision_conflict', '该产物已被另一窗口复核归档，不能重放旧版本', 409)
  store.appendAudit('ai.review', requestId, { caseId: input.id, decision: input.decision, inputRevision: input.inputRevision, objectId: input.objectId })
  return store.getAiRequest(requestId)
}
