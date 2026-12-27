import { randomUUID, createHash } from 'node:crypto'
import { dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { NamedApiError, parseJsonSafe } from '../shared.js'
import { w08PathKey, w08ResolveFolderRoot, w08ContractRow } from './folders-bind.js'

const invalid = (message, extra) => new NamedApiError('validation_error', message, 400, extra)
const W08_SCAN_ACTIVE = ['pending', 'running', 'classifying', 'staged']
const W08_SCAN_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.txt', '.md', '.csv', '.rtf',
  '.png', '.jpg', '.jpeg', '.tif', '.tiff', '.odt', '.ods',
])

const w08HashOf = (buffer) => createHash('sha256').update(buffer).digest('hex')

function w08RawRootKey(caseRoot, rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim() || !caseRoot) return ''
  const raw = rawPath.trim()
  if (!isAbsolute(raw) && raw.split(/[\\/]+/).includes('..')) return ''
  return w08PathKey(isAbsolute(raw) ? raw : resolve(resolve(String(caseRoot)), raw))
}

export function w08RowToSession(row) {
  const rec = parseJsonSafe(row.recognition_json || '{}', {})
  const cands = parseJsonSafe(row.candidates_json || '[]', [])
  return {
    id: row.id, ownerType: row.owner_type, ownerId: row.owner_id, rootPath: row.root_path,
    scope: row.scope, status: row.status, progress: row.progress,
    recognition: rec && typeof rec === 'object' ? rec : {},
    candidates: Array.isArray(cands) ? cands : [],
    error: row.error, createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

export function w08SessionById(db, id) {
  const row = db.prepare('SELECT * FROM contract_scan_sessions WHERE id=?').get(String(id ?? ''))
  if (!row) throw new NamedApiError('not_found', '扫描会话不存在', 404)
  return w08RowToSession(row)
}

function w08OwnerTarget(ctx, ownerType, ownerId) {
  const type = String(ownerType ?? '').trim(), id = String(ownerId ?? '').trim()
  if (!['case', 'contract'].includes(type)) throw invalid('ownerType 闭集：case/contract')
  if (!id) throw invalid('请指定 ownerId')
  if (type === 'case') {
    if (!ctx.cases.get?.(id)) throw new NamedApiError('not_found', '案件不存在：' + id, 404)
    return { ownerType: type, ownerId: id, caseId: id }
  }
  const contract = w08ContractRow(ctx, id)
  if (!contract.case_id || !ctx.cases.get?.(contract.case_id)) {
    throw new NamedApiError('contract_case_required', '合同未关联有效案件，扫描候选无法入卷', 409, { contractId: id })
  }
  return { ownerType: type, ownerId: id, caseId: contract.case_id }
}

function w08ExistingIdentities(ctx, caseId) {
  const bySource = new Set(), byName = new Set()
  const store = ctx.evidenceStore ?? ctx.cases?.evidenceStore ?? null
  let rows = []
  if (store?.listByCase) { try { rows = store.listByCase(caseId) } catch { rows = [] } }
  const recordNames = new Map()
  if (store?.db) {
    try {
      if (store.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='evidence_records'").get()) {
        for (const r of store.db.prepare('SELECT fid,name FROM evidence_records WHERE case_id=? AND deleted_at IS NULL').all(caseId)) {
          recordNames.set(r.fid, r.name)
        }
      }
    } catch {}
  }
  for (const row of rows) {
    const sha = row.sha256 || `size:${row.size}`, src = row.sourcePath || row.source_path || ''
    if (src) bySource.add(`${w08PathKey(src)}|${sha}`)
    if (row.name) byName.add(`${row.name}|${sha}`)
    const recordName = recordNames.get(row.id)
    if (recordName) byName.add(`${recordName}|${sha}`)
  }
  return { bySource, byName }
}

function w08CollectFiles(rootDir) {
  const files = [], skipped = []
  const walk = (dir, relBase, depth) => {
    if (depth > 12) { skipped.push({ path: relBase, reason: 'depth_limit' }); return }
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => String(a.name).localeCompare(String(b.name)))
    for (const entry of entries) {
      const relativePath = relBase ? `${relBase}/${entry.name}` : entry.name, abs = join(dir, entry.name)
      if (entry.isSymbolicLink()) { skipped.push({ path: relativePath, reason: 'symlink' }); continue }
      if (entry.isDirectory()) { walk(abs, relativePath, depth + 1); continue }
      if (!entry.isFile()) { skipped.push({ path: relativePath, reason: 'not_file' }); continue }
      if (!W08_SCAN_EXTENSIONS.has(extname(entry.name).toLowerCase())) { skipped.push({ path: relativePath, reason: 'unsupported_type' }); continue }
      const stat = statSync(abs), buffer = readFileSync(abs)
      files.push({
        id: `cand_${randomUUID()}`, name: entry.name, relativePath, path: abs,
        size: stat.size, mtimeMs: stat.mtimeMs, sha256: w08HashOf(buffer), status: 'pending', detectedAt: Date.now(),
      })
    }
  }
  walk(rootDir, '', 0)
  return { files, skipped }
}

function w08RunScan(ctx, sessionRow) {
  const db = ctx.db
  const update = (fields) => {
    const sets = Object.keys(fields).map((key) => `${key}=?`).join(',')
    db.prepare(`UPDATE contract_scan_sessions SET ${sets},updated_at=? WHERE id=?`).run(...Object.values(fields), Date.now(), sessionRow.id)
  }
  update({ status: 'running', progress: 10 })
  try {
    const target = w08OwnerTarget(ctx, sessionRow.owner_type, sessionRow.owner_id)
    const resolved = w08ResolveFolderRoot(ctx.caseRoot, sessionRow.root_path)
    update({ status: 'classifying', progress: 30 })
    const existing = w08ExistingIdentities(ctx, target.caseId)
    const collected = w08CollectFiles(resolved.rootPath)
    const candidates = collected.files.filter((c) => !existing.bySource.has(`${w08PathKey(c.path)}|${c.sha256}`) && !existing.byName.has(`${c.name}|${c.sha256}`))
    const recognition = {
      ownerCaseId: target.caseId, scope: sessionRow.scope, ocrConfigured: false, postprocess: 'not_configured', progressCap: 99,
      filesScanned: collected.files.length, newCandidates: candidates.length, alreadyImported: collected.files.length - candidates.length, skipped: collected.skipped,
    }
    update({ status: 'completed', progress: 99, recognition_json: JSON.stringify(recognition), candidates_json: JSON.stringify(candidates), error: '' })
  } catch (error) {
    update({ status: 'failed', error: `${error?.code ? error.code + ': ' : ''}${error?.message ?? String(error)}` })
  }
  return db.prepare('SELECT * FROM contract_scan_sessions WHERE id=?').get(sessionRow.id)
}

/** 启动/复用扫描会话：同对象活动会话同 scope/root 复用（pending 可直接跑）；改 scope/root 具名冲突。 */
export function createContractScanSession(ctx, input = {}) {
  const { db } = ctx
  const scope = typeof input.scope === 'string' ? input.scope.trim() : ''
  if (!scope) throw invalid('请填写扫描 scope')
  const target = w08OwnerTarget(ctx, String(input.ownerType ?? '').trim(), String(input.ownerId ?? '').trim())
  const active = db.prepare(`SELECT * FROM contract_scan_sessions WHERE owner_type=? AND owner_id=? AND status IN (${W08_SCAN_ACTIVE.map(() => '?').join(',')}) ORDER BY created_at DESC,id DESC LIMIT 1`)
    .get(target.ownerType, target.ownerId, ...W08_SCAN_ACTIVE)
  if (active) {
    if (active.scope !== scope) {
      throw new NamedApiError('scan_scope_conflict', `同一对象已有活动扫描会话（scope=${active.scope}），切换 scope 须先确认或等待完成`, 409, {
        sessionId: active.id, existingScope: active.scope, requestedScope: scope,
      })
    }
    const rawKey = w08RawRootKey(ctx.caseRoot, input.root)
    if (!rawKey || rawKey !== w08PathKey(active.root_path)) {
      throw new NamedApiError('scan_root_conflict', `同一对象已有活动扫描会话（root=${active.root_path}），更换目录须先确认或等待完成`, 409, {
        sessionId: active.id, existingRoot: active.root_path, requestedRoot: typeof input.root === 'string' ? input.root.trim() : '',
      })
    }
    if (active.status === 'pending' && input.defer !== true) return { session: w08RowToSession(w08RunScan(ctx, active)), reused: true }
    return { session: w08RowToSession(active), reused: true }
  }
  const resolved = w08ResolveFolderRoot(ctx.caseRoot, input.root), now = Date.now(), id = `css_${randomUUID()}`
  db.prepare(`INSERT INTO contract_scan_sessions(id,owner_type,owner_id,root_path,scope,status,progress,
    recognition_json,candidates_json,error,created_at,updated_at) VALUES(?,?,?,?,?,'pending',0,'{}','[]','',?,?)`)
    .run(id, target.ownerType, target.ownerId, resolved.rootPath, scope, now, now)
  let row = db.prepare('SELECT * FROM contract_scan_sessions WHERE id=?').get(id)
  if (input.defer !== true) row = w08RunScan(ctx, row)
  return { session: w08RowToSession(row), reused: false }
}

function w08EvidenceDir(caseId) {
  const safe = String(caseId ?? '')
  if (!safe || /[\\/]/.test(safe)) throw new NamedApiError('validation_error', '案件 ID 非法', 400)
  const envRoot = typeof process.env.JUSCITE_EVIDENCE_ROOT === 'string' ? process.env.JUSCITE_EVIDENCE_ROOT.trim() : ''
  const envDb = typeof process.env.JUSCITE_EVIDENCE_DB === 'string' ? process.env.JUSCITE_EVIDENCE_DB.trim() : ''
  const dataDir = typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : ''
  const root = envRoot !== '' ? envRoot : envDb !== '' ? join(dirname(envDb), 'juscite.evidence.board') : join(dataDir, 'modules', 'juscite.evidence.board')
  return join(root, 'cases', safe, 'evidence')
}

function w08FailConfirm(ctx, sessionId, message, extra = {}) {
  try { ctx.db.prepare("UPDATE contract_scan_sessions SET status='staged', error=?, updated_at=? WHERE id=?").run(message, Date.now(), sessionId) } catch {}
  throw new NamedApiError('scan_confirm_failed', message, 409, { sessionId, ...extra })
}

function buildConfirmPlan(ctx, id, candidates, selected, target) {
  const byId = new Map(candidates.map((c) => [c.id, c])), existing = w08ExistingIdentities(ctx, target.caseId)
  const plan = [], skipped = []
  for (const cid of selected) {
    const candidate = byId.get(cid)
    if (!candidate) continue
    if (candidate.status === 'imported') { skipped.push(cid); continue }
    let lstat
    try { lstat = lstatSync(candidate.path) } catch { w08FailConfirm(ctx, id, `候选源文件已不存在：${candidate.name}`, { candidateId: cid, reason: 'source_missing' }) }
    if (lstat.isSymbolicLink()) w08FailConfirm(ctx, id, `候选源文件变为符号链接：${candidate.name}`, { candidateId: cid, reason: 'source_symlink' })
    if (!lstat.isFile()) w08FailConfirm(ctx, id, `候选源不是普通文件：${candidate.name}`, { candidateId: cid, reason: 'source_not_file' })
    let stat, buffer
    try { stat = statSync(candidate.path); buffer = readFileSync(candidate.path) } catch (error) {
      w08FailConfirm(ctx, id, `读取候选源文件失败：${candidate.name}（${error.message}）`, { candidateId: cid, reason: 'source_unreadable' })
    }
    if (stat.size !== candidate.size || Math.abs(stat.mtimeMs - candidate.mtimeMs) > 2) {
      w08FailConfirm(ctx, id, `候选源文件已变化（大小/修改时间不一致）：${candidate.name}`, { candidateId: cid, reason: 'source_changed' })
    }
    const sha256 = w08HashOf(buffer)
    if (sha256 !== candidate.sha256) w08FailConfirm(ctx, id, `候选源文件内容已变化：${candidate.name}`, { candidateId: cid, reason: 'source_changed' })
    if (existing.bySource.has(`${w08PathKey(candidate.path)}|${sha256}`) || existing.byName.has(`${candidate.name}|${sha256}`)) {
      candidate.status = 'imported'; candidate.alreadyExisted = true; skipped.push(cid); continue
    }
    plan.push({ candidate, buffer, sha256 })
  }
  return { plan, skipped }
}

function commitStagedPlan(ctx, store, id, target, candidates, plan) {
  const stagedFiles = [], evidenceDir = w08EvidenceDir(target.caseId)
  mkdirSync(evidenceDir, { recursive: true })
  for (const item of plan) {
    const fileName = `${randomUUID()}${extname(item.candidate.name)}`
    const staged = { ...item, evidenceId: `ev_${randomUUID()}`, fileName, moved: false, finalPath: join(evidenceDir, fileName), tempPath: join(evidenceDir, `${fileName}.part`) }
    stagedFiles.push(staged)
    writeFileSync(staged.tempPath, item.buffer)
  }
  const eDb = store.db, cDb = ctx.db
  let eOpen = false, cOpen = false
  try {
    eDb.exec('BEGIN IMMEDIATE'); eOpen = true
    for (const staged of stagedFiles) {
      const createdAt = Date.now()
      staged.importedAt = createdAt
      store.insert({
        id: staged.evidenceId, caseId: target.caseId, name: staged.candidate.name, fileName: staged.fileName,
        sourcePath: staged.candidate.path, tag: '目录扫描 · 待核', size: staged.buffer.length, sha256: staged.sha256, hasText: false, createdAt, updatedAt: createdAt,
      })
      store.appendAudit?.('evidence_registered', staged.evidenceId, {
        caseId: target.caseId, name: staged.candidate.name, size: staged.buffer.length, sha256: staged.sha256, source: 'folder_scan', sessionId: id,
      })
    }
    cDb.exec('BEGIN IMMEDIATE'); cOpen = true
    for (const staged of stagedFiles) { staged.candidate.status = 'imported'; staged.candidate.evidenceId = staged.evidenceId; staged.candidate.importedAt = staged.importedAt }
    cDb.prepare("UPDATE contract_scan_sessions SET status='completed', progress=100, candidates_json=?, error='', updated_at=? WHERE id=?").run(JSON.stringify(candidates), Date.now(), id)
    for (const staged of stagedFiles) { renameSync(staged.tempPath, staged.finalPath); staged.moved = true }
    eDb.exec('COMMIT'); eOpen = false
    try { cDb.exec('COMMIT'); cOpen = false } catch (error) {
      try {
        eDb.exec('BEGIN IMMEDIATE')
        for (const staged of stagedFiles) eDb.prepare('DELETE FROM evidence WHERE id=?').run(staged.evidenceId)
        eDb.exec('COMMIT')
      } catch {}
      throw error
    }
    return stagedFiles.map((s) => s.evidenceId)
  } catch (error) {
    if (cOpen) try { cDb.exec('ROLLBACK') } catch {}
    if (eOpen) try { eDb.exec('ROLLBACK') } catch {}
    for (const staged of stagedFiles) {
      try { rmSync(staged.tempPath, { force: true }) } catch {}
      if (staged.moved) try { rmSync(staged.finalPath, { force: true }) } catch {}
    }
    throw error
  }
}

/** 确认候选入卷：逐候选重核根/源版本/可见性 → 写暂存 → 同批事务落证据行 + 会话；失败全滚无半批。 */
export function confirmScanCandidates(ctx, sessionId, ids) {
  const { db, cases } = ctx, store = ctx.evidenceStore ?? cases?.evidenceStore ?? null
  const id = String(sessionId ?? '').trim()
  if (!id) throw invalid('请指定扫描会话 sessionId')
  const sessionRow = db.prepare('SELECT * FROM contract_scan_sessions WHERE id=?').get(id)
  if (!sessionRow) throw new NamedApiError('not_found', '扫描会话不存在', 404)
  if (['pending', 'running', 'classifying', 'failed'].includes(sessionRow.status)) {
    throw new NamedApiError('scan_session_not_ready', `会话状态 ${sessionRow.status} 不能确认入卷`, 409, { status: sessionRow.status })
  }
  const session = w08RowToSession(sessionRow), candidates = session.candidates
  if (candidates.length === 0) return { session, added: 0, skipped: [], evidenceIds: [] }
  let selected
  if (ids === undefined || ids === null) selected = candidates.filter((c) => c.status !== 'imported').map((c) => c.id)
  else {
    if (!Array.isArray(ids)) throw invalid('ids 须为候选 id 数组')
    const known = new Set(candidates.map((c) => c.id))
    for (const cid of ids) if (!known.has(String(cid))) throw invalid('候选不存在：' + cid)
    selected = [...new Set(ids.map(String))]
  }
  if (selected.length === 0) return { session, added: 0, skipped: [], evidenceIds: [] }
  if (!store) w08FailConfirm(ctx, id, '证据存储未挂载，确认失败')
  let target
  try {
    target = w08OwnerTarget(ctx, sessionRow.owner_type, sessionRow.owner_id)
    if (session.recognition?.ownerCaseId && target.caseId !== session.recognition.ownerCaseId) {
      throw new NamedApiError('scan_visibility_changed', '所属案件已变化，请重扫后确认', 409)
    }
    w08ResolveFolderRoot(ctx.caseRoot, sessionRow.root_path)
  } catch (error) {
    w08FailConfirm(ctx, id, `确认重核失败：${error.message}`, { cause: error.code || 'scan_confirm_failed' })
  }
  const { plan, skipped } = buildConfirmPlan(ctx, id, candidates, selected, target)
  if (plan.length === 0) {
    db.prepare("UPDATE contract_scan_sessions SET status='completed', progress=100, candidates_json=?, error='', updated_at=? WHERE id=?").run(JSON.stringify(candidates), Date.now(), id)
    return { session: w08SessionById(db, id), added: 0, skipped, evidenceIds: [] }
  }
  try {
    const evidenceIds = commitStagedPlan(ctx, store, id, target, candidates, plan)
    return { session: w08SessionById(db, id), added: evidenceIds.length, skipped, evidenceIds }
  } catch (error) {
    if (error instanceof NamedApiError && error.code === 'scan_confirm_failed') throw error
    w08FailConfirm(ctx, id, `确认入卷失败（事务已回滚，无半批正式材料）：${error.message}`, { cause: error.code || 'confirm_failed' })
  }
}
