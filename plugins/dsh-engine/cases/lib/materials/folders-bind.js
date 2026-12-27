import { randomUUID } from 'node:crypto'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { lstatSync, realpathSync } from 'node:fs'
import { NamedApiError } from '../shared.js'

const invalid = (message, extra) => new NamedApiError('validation_error', message, 400, extra)

export function withFolderTx(db, fn) {
  if (db.isTransaction) {
    db.exec('SAVEPOINT case_folder_apply')
    try {
      const value = fn()
      db.exec('RELEASE case_folder_apply')
      return value
    } catch (error) {
      try { db.exec('ROLLBACK TO case_folder_apply; RELEASE case_folder_apply') } catch {}
      throw error
    }
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = fn()
    db.exec('COMMIT')
    return value
  } catch (error) {
    try { db.exec('ROLLBACK') } catch {}
    throw error
  }
}

export function w08EnsureBindingSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS contract_folder_bindings(
    id TEXT PRIMARY KEY,contract_id TEXT NOT NULL UNIQUE,root_path TEXT NOT NULL,
    binding_status TEXT NOT NULL DEFAULT 'bound',created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS contract_scan_sessions(
    id TEXT PRIMARY KEY,owner_type TEXT NOT NULL,owner_id TEXT NOT NULL,root_path TEXT NOT NULL,
    scope TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',progress INTEGER NOT NULL DEFAULT 0,
    recognition_json TEXT NOT NULL DEFAULT '{}',candidates_json TEXT NOT NULL DEFAULT '[]',
    error TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_contract_scan_sessions_owner ON contract_scan_sessions(owner_type,owner_id,status);`)
}

export function w08PathKey(target) {
  const resolved = resolve(String(target))
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function w08IsWithin(target, root) {
  const rel = relative(w08PathKey(root), w08PathKey(target))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** 同步真实检查目录：相对路径禁 '..'、越 caseRoot、符号链接、非目录、不存在各自具名。 */
export function w08ResolveFolderRoot(caseRoot, rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) throw invalid('请填写目录路径 rootPath')
  if (!caseRoot) throw new NamedApiError('folder_root_unconfigured', '案件根目录 caseRoot 未配置，不能绑定或扫描目录', 409)
  const root = resolve(String(caseRoot)), raw = rawPath.trim()
  let candidate
  if (!isAbsolute(raw)) {
    if (raw.split(/[\\/]+/).includes('..')) throw new NamedApiError('folder_out_of_root', '目录相对路径不得包含 .. 越出案件根（caseRoot）允许范围', 400)
    candidate = resolve(root, raw)
  } else candidate = resolve(raw)
  if (!w08IsWithin(candidate, root)) throw new NamedApiError('folder_out_of_root', '目录越出案件根（caseRoot）允许范围', 400, { root, target: candidate })
  let stat
  try { stat = lstatSync(candidate) } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') throw new NamedApiError('folder_not_found', '目录不存在：' + raw, 404)
    throw error
  }
  if (stat.isSymbolicLink()) throw new NamedApiError('folder_symlink_rejected', '不允许绑定或扫描符号链接目录', 400)
  if (!stat.isDirectory()) throw new NamedApiError('folder_not_directory', '目标路径不是目录', 400)
  let cursor = root
  for (const part of relative(root, candidate).split(sep).filter(Boolean)) {
    cursor = join(cursor, part)
    let partStat
    try { partStat = lstatSync(cursor) } catch { throw new NamedApiError('folder_not_found', '目录不存在：' + raw, 404) }
    if (partStat.isSymbolicLink()) throw new NamedApiError('folder_symlink_rejected', '目录路径含符号链接，拒绝绑定或扫描', 400)
  }
  let real, realRoot
  try { real = realpathSync(candidate); realRoot = realpathSync(root) } catch { throw new NamedApiError('folder_not_found', '目录无法解析：' + raw, 404) }
  if (!w08IsWithin(real, realRoot)) throw new NamedApiError('folder_out_of_root', '目录解析后越出案件根允许范围', 400)
  return { rootPath: candidate, root, folderName: basename(candidate) }
}

export function w08ContractRow(ctx, contractId) {
  const id = String(contractId ?? '').trim()
  if (!id) throw invalid('请指定合同 contractId')
  let row = null
  if (ctx.contracts?.getContractRow) row = ctx.contracts.getContractRow(id)
  else { try { row = ctx.db.prepare('SELECT * FROM contracts WHERE id=?').get(id) } catch { row = null } }
  if (!row) throw new NamedApiError('not_found', '合同不存在：' + id, 404)
  return row
}

const w08BindingView = (row) => ({
  id: row.id, contractId: row.contract_id, rootPath: row.root_path,
  bindingStatus: row.binding_status, createdAt: row.created_at, updatedAt: row.updated_at,
})

function w08BindingAtRoot(db, rootPath, exceptContractId) {
  const key = w08PathKey(rootPath)
  let rows
  try {
    rows = db.prepare(`SELECT b.*, c.title AS contract_title, c.contract_no AS contract_no
      FROM contract_folder_bindings b LEFT JOIN contracts c ON c.id=b.contract_id`).all()
  } catch { rows = db.prepare('SELECT * FROM contract_folder_bindings').all() }
  return rows.find((row) => w08PathKey(row.root_path) === key && row.contract_id !== exceptContractId) ?? null
}

function w08BindingCandidates(ctx, contract, rootPath) {
  const folderName = String(basename(rootPath) ?? '').toLowerCase()
  let rows = []
  try { rows = ctx.db.prepare('SELECT id,title,contract_no,category FROM contracts ORDER BY created_at,id').all() } catch { rows = [] }
  const currentTitle = String(contract.title ?? '').toLowerCase()
  const matches = rows.filter((row) => {
    if (row.id === contract.id) return true
    const title = String(row.title ?? '').toLowerCase()
    return (currentTitle && title === currentTitle) || (folderName && title && (title.includes(folderName) || folderName.includes(title)))
  })
  if (!matches.some((row) => row.id === contract.id)) {
    matches.unshift({ id: contract.id, title: contract.title, contract_no: contract.contract_no, category: contract.category })
  }
  return matches.map((row) => ({
    contractId: row.id, title: row.title, contractNo: row.contract_no ?? '',
    category: row.category ?? '', selected: row.id === contract.id,
  }))
}

/** 预览合同目录绑定：真实检查 + 占用/越界/符号链接具名拒绝 + 候选推荐（不落库）。 */
export function previewContractBinding(ctx, contractId, rootPath) {
  const contract = w08ContractRow(ctx, contractId)
  const resolved = w08ResolveFolderRoot(ctx.caseRoot, rootPath)
  if (contract.archived || contract.status !== 'active') {
    throw new NamedApiError('contract_not_writable', '合同已归档或非 active，不能绑定目录', 409, { contractId: contract.id })
  }
  const own = ctx.db.prepare('SELECT * FROM contract_folder_bindings WHERE contract_id=?').get(contract.id)
  const candidates = w08BindingCandidates(ctx, contract, resolved.rootPath)
  if (own) {
    return {
      ok: true, contractId: contract.id, category: contract.category, rootPath: resolved.rootPath,
      folderName: resolved.folderName, state: 'already_bound', bindable: false, binding: w08BindingView(own), candidates,
    }
  }
  const occupied = w08BindingAtRoot(ctx.db, resolved.rootPath, contract.id)
  if (occupied) {
    throw new NamedApiError('folder_occupied', `目录已被另一合同「${occupied.contract_title ?? occupied.contract_id}」（${occupied.contract_id}）绑定，不能重复绑定`, 409, {
      occupiedBy: { contractId: occupied.contract_id, title: occupied.contract_title ?? '', contractNo: occupied.contract_no ?? '', bindingId: occupied.id },
      candidates,
    })
  }
  return {
    ok: true, contractId: contract.id, category: contract.category, rootPath: resolved.rootPath,
    folderName: resolved.folderName, state: 'bindable', bindable: true, binding: null, candidates,
  }
}

/** 绑定合同目录：事务内重查合同存在/可写/未绑定/类型未变 + 路径边界/占用；不建目录。 */
export function bindContractFolder(ctx, contractId, rootPath, options = {}) {
  const { db, cases } = ctx
  return withFolderTx(db, () => {
    const contract = w08ContractRow(ctx, contractId)
    if (contract.archived || contract.status !== 'active') {
      throw new NamedApiError('contract_not_writable', '合同已归档或非 active，不能绑定目录', 409, { contractId: contract.id })
    }
    if (options?.expectedCategory !== undefined && String(options.expectedCategory) !== contract.category) {
      throw new NamedApiError('contract_type_changed', '合同类型已变化，请重新预览后再绑定', 409, { expectedCategory: options.expectedCategory, currentCategory: contract.category })
    }
    const resolved = w08ResolveFolderRoot(ctx.caseRoot, rootPath)
    const own = db.prepare('SELECT * FROM contract_folder_bindings WHERE contract_id=?').get(contract.id)
    if (own) throw new NamedApiError('folder_already_bound', '该合同已绑定目录，不能重复绑定', 409, { bindingId: own.id, rootPath: own.root_path })
    const occupied = w08BindingAtRoot(db, resolved.rootPath, contract.id)
    if (occupied) {
      throw new NamedApiError('folder_occupied', `目录已被另一合同「${occupied.contract_title ?? occupied.contract_id}」（${occupied.contract_id}）绑定，不能重复绑定`, 409, {
        occupiedBy: { contractId: occupied.contract_id, title: occupied.contract_title ?? '', contractNo: occupied.contract_no ?? '', bindingId: occupied.id },
      })
    }
    const now = Date.now(), id = `cfb_${randomUUID()}`
    db.prepare('INSERT INTO contract_folder_bindings(id,contract_id,root_path,binding_status,created_at,updated_at) VALUES(?,?,?,?,?,?)')
      .run(id, contract.id, resolved.rootPath, 'bound', now, now)
    cases.appendAudit?.('contract.folder.bind', id, { contractId: contract.id, rootPath: resolved.rootPath })
    return { binding: w08BindingView(db.prepare('SELECT * FROM contract_folder_bindings WHERE id=?').get(id)) }
  })
}
