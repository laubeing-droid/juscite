import { randomUUID } from 'node:crypto'
import { accessSync, constants as fsConstants, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { SKIP_DIRS, nowIso, sha256Hex } from '../lib/shared.js'
import { intakeFail } from './intake-offline.js'
import { watchStatesForRoot } from './intake-watcher.js'

export const WATCH_MAX_FILES = 2000
export const WATCH_MAX_DEPTH = 5
export const pathCmp = (v) => process.platform === 'win32' ? String(v).toLowerCase() : String(v)
export const normRootPath = (v) => { const r = typeof v === 'string' ? v.trim() : ''; return r === '' ? '' : resolve(r) }
export const samePath = (a, b) => normRootPath(a) !== '' && pathCmp(normRootPath(a)) === pathCmp(normRootPath(b))

export function isPathUnder(value, root) {
  const target = normRootPath(value), base = normRootPath(root)
  if (base === '' || target === '') return false
  if (pathCmp(target) === pathCmp(base)) return true
  const rel = relative(base, target)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

export function replaceRootPrefix(value, oldRoot, newRoot) {
  const target = normRootPath(value), oldBase = normRootPath(oldRoot), newBase = normRootPath(newRoot)
  if (target === '' || oldBase === '' || newBase === '') return null
  if (pathCmp(target) === pathCmp(oldBase)) return { value: newBase, replaced: true, exact: true }
  if (!isPathUnder(target, oldBase)) return null
  const rel = relative(oldBase, target)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null
  return { value: resolve(newBase, rel), replaced: true, exact: false }
}

const mapRegistryRow = (r, resolveRoot) => ({
  workspaceId: String(r.workspaceId), root: resolveRoot ? resolve(r.root) : String(r.root),
  label: typeof r.label === 'string' ? r.label : '', active: r.active === true,
  ...(r.lastSeen ? { lastSeen: r.lastSeen } : {}), ...(r.caseIds ? { caseIds: r.caseIds } : {}),
  ...(r.previousRoot ? { previousRoot: r.previousRoot } : {}), ...(r.relocatedAt ? { relocatedAt: r.relocatedAt } : {}),
})

export function readWorkspaceRootRegistry(dataDir = process.env.JUSCITE_DATA_DIR) {
  const base = typeof dataDir === 'string' && dataDir ? dataDir : ''
  if (base === '') return []
  try {
    const rows = JSON.parse(readFileSync(join(base, 'workspace-roots.json'), 'utf8'))
    return Array.isArray(rows) ? rows.filter((r) => r && typeof r.workspaceId === 'string' && typeof r.root === 'string' && r.root !== '').map((r) => mapRegistryRow(r, true)) : []
  } catch { return [] }
}

export function writeWorkspaceRootRegistry(dataDir, entries) {
  const base = typeof dataDir === 'string' && dataDir ? dataDir : ''
  if (base === '') throw intakeFail('workspace_root_storage_unavailable', '数据目录尚未配置', 503)
  mkdirSync(base, { recursive: true })
  const path = join(base, 'workspace-roots.json')
  const rows = (Array.isArray(entries) ? entries : []).map((r) => mapRegistryRow(r, false))
  const tmp = path + '.tmp-' + process.pid + '-' + randomUUID().slice(0, 8)
  writeFileSync(tmp, JSON.stringify(rows, null, 2), { mode: 0o600 })
  renameSync(tmp, path)
  return rows
}

export function workspaceRootStatus(root) {
  const path = typeof root === 'string' ? root.trim() : ''
  if (path === '') return { status: 'missing', code: 'ENOENT', exists: false }
  let real
  try { real = realpathSync(path) }
  catch (err) {
    const code = err?.code || 'ENOENT'
    return { status: ['ENOENT', 'ENOTDIR', 'ENOTFOUND'].includes(code) ? 'missing' : 'unreadable', code, exists: false }
  }
  try {
    if (!statSync(real).isDirectory()) return { status: 'unreadable', code: 'ENOTDIR_ROOT', exists: true }
    accessSync(real, fsConstants.R_OK)
    readdirSync(real)
    return { status: 'available', code: 'OK', exists: true, realPath: real }
  } catch (err) {
    const code = err?.code || 'EACCES'
    return { status: ['ENOENT', 'ENOTFOUND'].includes(code) ? 'missing' : 'unreadable', code, exists: !['ENOENT', 'ENOTFOUND'].includes(code) }
  }
}

function readWorkspaceMarker(root) {
  try {
    const v = JSON.parse(readFileSync(join(root, 'workspace.json'), 'utf8'))
    if (v && typeof v === 'object' && typeof v.workspaceId === 'string' && v.workspaceId.trim() !== '') {
      return { workspaceId: v.workspaceId.trim(), label: typeof v.label === 'string' ? v.label : (typeof v.name === 'string' ? v.name : '') }
    }
  } catch { /* ignore */ }
  return null
}

function walkDiscoveryRoot(real, declared, registered, state) {
  const queue = [{ dir: real, depth: 0 }]
  let scanned = 0
  while (queue.length > 0 && scanned < WATCH_MAX_FILES) {
    const { dir, depth } = queue.shift()
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) }
    catch (err) { state.warnings.push({ path: dir, code: err?.code || 'EACCES', outcome: 'unreadable', message: '目录不可读或权限拒绝；未把其中内容当作删除' }); continue }
    scanned += 1
    const marker = readWorkspaceMarker(dir), regHit = registered.find((r) => samePath(r.root, dir))
    if (marker || regHit) {
      const workspaceId = marker?.workspaceId ?? regHit?.workspaceId ?? ('ws-' + sha256Hex(pathCmp(dir)).slice(0, 12))
      const key = workspaceId + '|' + pathCmp(dir)
      if (!state.seen.has(key)) {
        state.seen.add(key)
        const st = workspaceRootStatus(dir), lbl = marker?.label || regHit?.label || basename(dir)
        state.discovered.push({ workspaceId, root: dir, path: dir, name: lbl, label: lbl, exists: st.status === 'available', status: st.status, lastSeen: nowIso(), source: marker ? 'marker' : (declared ? 'registered' : 'root') })
      }
    }
    if (entries.some((e) => e.isDirectory() && e.name === '.iwe')) state.candidates.push({ path: dir, kind: 'iwe', importable: true, note: '防御模板 .iwe 仅作可导入候选，不自动当本产品工作区' })
    for (const entry of entries) {
      if ((entry.isDirectory() && SKIP_DIRS.has(entry.name)) || entry.name === '.iwe') continue
      const full = join(dir, entry.name)
      if (entry.isSymbolicLink()) {
        try { if (!isPathUnder(realpathSync(full), real)) { state.warnings.push({ path: full, code: 'link_outside_root', outcome: 'skipped', message: '链接指向所选根外，未遍历' }); continue } }
        catch { state.warnings.push({ path: full, code: 'link_broken', outcome: 'skipped', message: '悬空链接，未遍历' }); continue }
      }
      if (entry.isDirectory()) { if (depth + 1 <= 2) queue.push({ dir: full, depth: depth + 1 }) }
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.iwe')) state.candidates.push({ path: full, kind: 'iwe', importable: true, note: '防御模板 .iwe 文件仅作可导入候选，不自动当本产品工作区' })
    }
  }
}

export function discoverWorkspaceRoots({ roots = [], registered = [] } = {}) {
  const state = { discovered: [], warnings: [], candidates: [], seen: new Set(), seenRoot: new Set() }
  const inspectRoot = (rootPath, declared = false) => {
    const raw = typeof rootPath === 'string' ? rootPath.trim() : ''
    if (!raw) return
    if (!isAbsolute(raw)) { state.warnings.push({ path: raw, code: 'not_absolute', outcome: 'skipped', message: '只接受用户选择的本机绝对目录' }); return }
    const root = resolve(raw)
    if (state.seenRoot.has(pathCmp(root))) return
    state.seenRoot.add(pathCmp(root))
    let real
    try { real = realpathSync(root) }
    catch (err) {
      const s = workspaceRootStatus(root)
      state.warnings.push({ path: root, code: err?.code || 'ENOENT', outcome: s.status, message: s.status === 'unreadable' ? '目录不可读或权限拒绝' : '目录不存在' })
      return
    }
    let info
    try { info = statSync(real) } catch (err) { state.warnings.push({ path: root, code: err?.code || 'EACCES', outcome: 'unreadable', message: '目录不可访问' }); return }
    if (!info.isDirectory()) { state.warnings.push({ path: root, code: 'not_directory', outcome: 'skipped', message: '所选路径是文件，不遍历也不当作工作区' }); return }
    walkDiscoveryRoot(real, declared, registered, state)
  }
  for (const r of Array.isArray(roots) ? roots : []) if (typeof r === 'string') inspectRoot(r, true)
  for (const row of Array.isArray(registered) ? registered : []) if (row?.root) inspectRoot(row.root, true)
  return { ok: true, discovered: state.discovered, candidates: state.candidates, warnings: state.warnings, scannedRoots: state.seenRoot.size }
}

export function scanRootFiles(root, { maxFiles = WATCH_MAX_FILES, maxDepth = WATCH_MAX_DEPTH } = {}) {
  const files = [], queue = [{ dir: root, depth: 0 }]
  while (queue.length > 0 && files.length < maxFiles) {
    const { dir, depth } = queue.shift()
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (files.length >= maxFiles) break
      if ((entry.isDirectory() && SKIP_DIRS.has(entry.name)) || entry.isSymbolicLink()) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) { if (depth + 1 < maxDepth) queue.push({ dir: full, depth: depth + 1 }) }
      else if (entry.isFile()) files.push(relative(root, full).split(sep).join('/'))
    }
  }
  return files
}

export function scanRootDirs(root, { maxDirs = WATCH_MAX_FILES, maxDepth = WATCH_MAX_DEPTH } = {}) {
  const dirs = [], queue = [{ dir: root, depth: 0 }]
  while (queue.length > 0 && dirs.length < maxDirs) {
    const { dir, depth } = queue.shift()
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (dirs.length >= maxDirs) break
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name) || entry.isSymbolicLink()) continue
      const full = join(dir, entry.name)
      dirs.push(relative(root, full).split(sep).join('/'))
      if (depth + 1 < maxDepth) queue.push({ dir: full, depth: depth + 1 })
    }
  }
  return dirs
}

function casesDbPathFromEnv() {
  const paths = [process.env.JUSCITE_CASES_DB, process.env.JUSCITE_CASES_REGISTRY_DB]
    .map((v) => typeof v === 'string' ? v.trim() : '').filter(Boolean)
  return [...new Set(paths.map((v) => pathCmp(resolve(v))))].map((k) => paths.find((v) => pathCmp(resolve(v)) === k))
}

function readCaseWorkspaceRows(dbPath) {
  if (!dbPath || !existsSync(dbPath)) return null
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    if (!new Set(db.prepare('PRAGMA table_info(cases)').all().map((r) => r.name)).has('workspace_path')) return null
    return db.prepare('SELECT id, title, workspace_path FROM cases').all()
  } catch { return null } finally { try { db?.close() } catch { /* closed */ } }
}

export function collectRootRefs(dataDir, oldRoot) {
  const refs = [], oldN = normRootPath(oldRoot)
  for (const dbPath of casesDbPathFromEnv()) {
    for (const row of readCaseWorkspaceRows(dbPath) ?? []) {
      if (typeof row.workspace_path !== 'string' || !row.workspace_path.trim() || !isPathUnder(row.workspace_path, oldRoot)) continue
      const np = normRootPath(row.workspace_path)
      refs.push({ kind: 'case', db: dbPath, id: row.id, title: row.title ?? '', path: row.workspace_path, rel: relative(oldN, np).split(sep).join('/'), basename: basename(np) })
    }
  }
  for (const state of watchStatesForRoot(dataDir, oldRoot)) {
    for (const [rel, info] of Object.entries(state.snapshot ?? {})) refs.push({ kind: 'file', fid: info.fid, path: join(oldN, rel), rel, basename: basename(rel) })
  }
  return refs
}

export function relocatePreview({ oldRoot, newRoot, refs = [], dataDir = process.env.JUSCITE_DATA_DIR } = {}) {
  const oldN = normRootPath(oldRoot)
  if (!oldN) throw intakeFail('relocate_old_root_required', '缺少原根目录', 400)
  if (typeof newRoot !== 'string' || !newRoot.trim()) throw intakeFail('relocate_new_root_required', '请选择新的已存在目录', 400)
  let newN
  try { newN = realpathSync(resolve(newRoot.trim())) }
  catch (err) {
    const code = err?.code || 'ENOENT', deny = code === 'EACCES' || code === 'EPERM'
    throw intakeFail(deny ? 'relocate_new_root_unreadable' : 'relocate_new_root_missing', code === 'ENOENT' ? '新目录不存在，不自动创建空目录冒恢复' : `新目录不可访问（${code}）`, deny ? 403 : 400)
  }
  if (!statSync(newN).isDirectory()) throw intakeFail('relocate_new_root_invalid', '新根不是目录', 400)
  if (pathCmp(oldN) === pathCmp(newN)) throw intakeFail('relocate_same_root', '新根不能与原根相同', 400)
  const seen = new Set(), allRefs = []
  for (const ref of (Array.isArray(refs) && refs.length ? refs : collectRootRefs(dataDir, oldN))) {
    if (!ref || typeof ref !== 'object') continue
    const key = `${ref.kind}|${ref.db ?? ''}|${ref.id ?? ref.fid ?? ''}|${normRootPath(ref.path ?? '')}`
    if (!seen.has(key)) { seen.add(key); allRefs.push(ref) }
  }
  const newFiles = scanRootFiles(newN), newDirs = scanRootDirs(newN)
  const indexByBase = (list) => { const m = new Map(); for (const x of list) { const n = basename(x); (m.get(n) ?? m.set(n, []).get(n)).push(x) } return m }
  const fileByBase = indexByBase(newFiles), dirByBase = indexByBase(newDirs)
  const matches = [], ambiguous = [], candidates = [], missing = []
  for (const ref of allRefs) {
    const rel = typeof ref.rel === 'string' && ref.rel !== '' ? ref.rel : (isPathUnder(ref.path, oldN) ? relative(oldN, normRootPath(ref.path)).split(sep).join('/') : '')
    if (!rel) continue
    const target = resolve(newN, rel)
    let isDir = false
    if (ref.kind === 'case') { try { isDir = statSync(target).isDirectory() } catch { /* ignore */ } }
    if (ref.kind === 'case' ? isDir : existsSync(target)) { matches.push({ ...ref, oldPath: ref.path, newPath: target, status: 'matched', recovered: ref.missing === true }); continue }
    const name = basename(rel), hints = ((ref.kind === 'case' ? dirByBase : fileByBase).get(name) ?? []).filter((c) => c !== rel)
    if (hints.length > 1) ambiguous.push({ ...ref, oldPath: ref.path, basename: name, status: 'ambiguous', candidates: hints })
    else if (hints.length === 1) candidates.push({ ...ref, oldPath: ref.path, basename: name, status: 'candidate', candidates: hints, note: '仅同名但相对路径不同，不自动认成同一材料' })
    else missing.push({ ...ref, oldPath: ref.path, rel, status: 'missing' })
  }
  return { ok: true, oldRoot: oldN, newRoot: newN, requiresConfirm: true, matches, ambiguous, candidates, missing, recovered: matches.filter((r) => r.recovered), counts: { refs: allRefs.length, matched: matches.length, ambiguous: ambiguous.length, candidates: candidates.length, missing: missing.length, scannedFiles: newFiles.length } }
}

function applyCasePathUpdates(dbPath, updates) {
  if (!updates.length) return 0
  const db = new DatabaseSync(dbPath)
  try {
    if (!new Set(db.prepare('PRAGMA table_info(cases)').all().map((r) => r.name)).has('workspace_path')) throw intakeFail('relocate_cases_schema_missing', '案件库缺少 workspace_path，未更新', 409)
    db.exec('BEGIN IMMEDIATE')
    const stmt = db.prepare('UPDATE cases SET workspace_path=? WHERE id=? AND workspace_path=?')
    try {
      for (const u of updates) { if (Number(stmt.run(u.newPath, u.id, u.oldPath).changes) !== 1) throw intakeFail('relocate_cas_conflict', '搬迁重指 CAS 冲突：案件根旧值已变，请刷新后重试', 409) }
      db.exec('COMMIT')
      return updates.length
    } catch (err) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw err }
  } finally { try { db.close() } catch { /* ignore */ } }
}

function rollbackCasePathUpdates(dbPath, updates) {
  if (!updates.length) return
  try {
    const db = new DatabaseSync(dbPath)
    try {
      db.exec('BEGIN IMMEDIATE')
      const stmt = db.prepare('UPDATE cases SET workspace_path=? WHERE id=? AND workspace_path=?')
      for (const u of updates) stmt.run(u.oldPath, u.id, u.newPath)
      db.exec('COMMIT')
    } catch { try { db.exec('ROLLBACK') } catch { /* ignore */ } } finally { try { db.close() } catch { /* ignore */ } }
  } catch { /* best-effort rollback */ }
}

function reconcileRelocatedMatches(matches) {
  const bad = []
  for (const m of matches) {
    if (m.kind === 'case') { try { if (!statSync(m.newPath).isDirectory()) bad.push(m.newPath) } catch { bad.push(m.newPath) } }
    else if (!existsSync(m.newPath)) bad.push(m.newPath)
  }
  return bad
}

export function relocateWorkspaceRoot({ dataDir = process.env.JUSCITE_DATA_DIR, workspaceId, oldRoot, newRoot, expectedRoot, refs, registryEntries, registered = false } = {}) {
  const entries = Array.isArray(registryEntries) ? registryEntries.map((r) => ({ ...r })) : readWorkspaceRootRegistry(dataDir)
  const entry = workspaceId ? entries.find((r) => r.workspaceId === workspaceId) : null
  if (workspaceId && !entry) throw intakeFail('relocate_workspace_not_found', '找不到该工作区登记：' + workspaceId, 404)
  const currentRoot = entry ? entry.root : (typeof oldRoot === 'string' ? normRootPath(oldRoot) : '')
  if (!currentRoot) throw intakeFail('relocate_old_root_required', '缺少原根目录或工作区登记', 400)
  if (expectedRoot != null && !samePath(expectedRoot, currentRoot)) throw Object.assign(intakeFail('relocate_root_conflict', '根绑定已被修改（CAS 旧值不符），请刷新后重试', 409), { currentRoot })
  if (oldRoot != null && !samePath(oldRoot, currentRoot)) throw Object.assign(intakeFail('relocate_root_conflict', '原根与登记不一致（CAS 旧值不符），请刷新后重试', 409), { currentRoot })
  const preview = relocatePreview({ oldRoot: currentRoot, newRoot, refs, dataDir })
  const grouped = new Map(), applied = []
  for (const m of preview.matches) if (m.kind === 'case' && m.db) (grouped.get(m.db) ?? grouped.set(m.db, []).get(m.db)).push({ id: m.id, oldPath: m.oldPath, newPath: m.newPath })
  let registrySaved = false
  try {
    for (const [dbPath, updates] of grouped) applied.push({ dbPath, updates, count: applyCasePathUpdates(dbPath, updates) })
    const stamp = nowIso()
    let savedEntry = null
    if (entry) {
      savedEntry = { ...entry, root: preview.newRoot, previousRoot: currentRoot, relocatedAt: stamp, lastSeen: stamp }
      entries[entries.findIndex((r) => r.workspaceId === entry.workspaceId)] = savedEntry
      if (!registered) writeWorkspaceRootRegistry(dataDir, entries)
    }
    const unreconciled = reconcileRelocatedMatches(preview.matches)
    if (unreconciled.length) throw Object.assign(intakeFail('relocate_reconcile_partial', '搬迁后复核发现文件缺失，已回滚原根与路径', 409), { partial: { unreconciled, retryable: true } })
    registrySaved = Boolean(savedEntry)
    const partial = preview.missing.length || preview.ambiguous.length || preview.candidates.length ? {
      missing: preview.missing.map((r) => ({ kind: r.kind, id: r.id ?? r.fid ?? '', path: r.oldPath ?? r.path, status: r.status })),
      ambiguous: preview.ambiguous.map((r) => ({ kind: r.kind, id: r.id ?? r.fid ?? '', basename: r.basename, candidates: r.candidates })),
      candidates: preview.candidates.map((r) => ({ kind: r.kind, id: r.id ?? r.fid ?? '', basename: r.basename, candidates: r.candidates })),
      retryable: true, note: 'missing/歧义/候选未自动恢复或改路径；仅实际存在者恢复',
    } : undefined
    return { ok: true, workspaceId: entry?.workspaceId ?? null, oldRoot: currentRoot, newRoot: preview.newRoot, updatedCases: applied.reduce((s, r) => s + r.count, 0), updatedFiles: preview.matches.filter((r) => r.kind !== 'case').length, matches: preview.matches, recovered: preview.recovered, missing: preview.missing, ambiguous: preview.ambiguous, candidates: preview.candidates, ...(partial ? { partial } : {}), registry: savedEntry, idStable: true }
  } catch (error) {
    if (!registrySaved) {
      for (const { dbPath, updates } of applied.reverse()) rollbackCasePathUpdates(dbPath, updates)
      if (entry) { try { const latest = readWorkspaceRootRegistry(dataDir); const idx = latest.findIndex((r) => r.workspaceId === entry.workspaceId); if (idx >= 0) { latest[idx] = { ...latest[idx], root: error.partial ? currentRoot : latest[idx].root }; writeWorkspaceRootRegistry(dataDir, latest) } } catch { /* ignore */ } }
    }
    error.partial = error.partial ? { ...error.partial, rolledBack: true } : { rolledBack: true, retryable: true }
    throw error
  }
}

export function relocatePreviewWithRegistry({ dataDir, workspaceId, oldRoot, newRoot, refs } = {}) {
  let currentRoot = typeof oldRoot === 'string' ? oldRoot : ''
  if (workspaceId) {
    const entry = readWorkspaceRootRegistry(dataDir).find((r) => r.workspaceId === workspaceId)
    if (!entry) throw intakeFail('relocate_workspace_not_found', '找不到该工作区登记：' + workspaceId, 404)
    currentRoot = entry.root
  }
  return relocatePreview({ oldRoot: currentRoot, newRoot, refs, dataDir })
}
