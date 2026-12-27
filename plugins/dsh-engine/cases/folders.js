/**
 * Juscite cases — 案卷夹与夹模板（P12-W07 A0533）与合同目录绑定/自动捕获（P12-W08 A0087/A0247）。
 *
 * 来源（来源卡 A0533）：court-dir-org AGPL-3.0 ArchiveFileService.java:5984
 * cloneFolderTemplateRecursive / :6141 applyFolderTemplate 与 DocumentFolderTemplate.java；
 * 只引用算法思路，未逐字节复制（copied=false）。登记见 plugins/dsh-engine/PROVENANCE.md。
 *
 * @module juscite-case-folders
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { NamedApiError, parseJsonSafe, queryOf } from './lib/shared.js'
import { makeAccessRouter, readOptionalJsonBody } from './lib/materials/tx.js'
import {
  withFolderTx,
  w08EnsureBindingSchema,
  previewContractBinding,
  bindContractFolder,
} from './lib/materials/folders-bind.js'
import {
  w08RowToSession,
  w08SessionById,
  createContractScanSession,
  confirmScanCandidates,
} from './lib/materials/folders-scan.js'

export { previewContractBinding, bindContractFolder, createContractScanSession, confirmScanCandidates }

const invalid = (message, extra) => new NamedApiError('validation_error', message, 400, extra)
const MAX_NAME = 200

function normalizeFolderName(raw) {
  if (typeof raw !== 'string') throw invalid('文件夹名称必须为文本')
  const name = raw.trim()
  if (!name) throw invalid('文件夹名称不得为空')
  if (name.length > MAX_NAME) throw invalid(`文件夹名称不得超过 ${MAX_NAME} 字`)
  if (/[\\/\0]/.test(name)) throw invalid('文件夹名称不得包含路径分隔符或空字符')
  return name
}

function rowToFolder(row, physicalPath) {
  const dto = { id: row.id, caseId: row.case_id, parentId: row.parent_id ?? null, name: row.name, position: row.position, createdAt: row.created_at }
  if (physicalPath !== undefined) dto.physicalPath = physicalPath
  return dto
}

const FOLDER_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS case_folders (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, parent_id TEXT,
    name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_case_folders_parent_name ON case_folders(case_id, COALESCE(parent_id,''), name);
  CREATE INDEX IF NOT EXISTS idx_case_folders_case_parent_name ON case_folders(case_id, parent_id, name);
  CREATE TABLE IF NOT EXISTS case_folder_templates (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, tree_json TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_case_folder_templates_name ON case_folder_templates(name);
  CREATE TABLE IF NOT EXISTS case_folder_applications (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, template_id TEXT NOT NULL, applied_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_case_folder_applications_case ON case_folder_applications(case_id, template_id, applied_at);
`

/** 建表（幂等）：case_folders / case_folder_templates / case_folder_applications。 */
export function ensureFolderSchema(db) { db.exec(FOLDER_SCHEMA_SQL) }

function folderRowOf(db, caseId, folderId) {
  if (typeof folderId !== 'string' || !folderId.trim()) throw invalid('请指定文件夹 ID（folderId）')
  const row = db.prepare('SELECT * FROM case_folders WHERE id = ?').get(folderId)
  if (!row) throw new NamedApiError('not_found', `文件夹不存在: ${folderId}`, 404)
  if (row.case_id !== caseId) throw invalid('文件夹不属于当前案件')
  return row
}

/** 树快照：{caseId, folders: 扁平清单, tree: 嵌套树}（顺序=position,created_at,id）。 */
export function folderTree(db, caseId, options = {}) {
  const rows = db.prepare('SELECT * FROM case_folders WHERE case_id = ? ORDER BY position ASC, created_at ASC, id ASC').all(caseId)
  const byId = new Map(rows.map((row) => [row.id, row])), mirrorRoot = options.mirrorRoot ?? null
  const pathOf = (row) => {
    if (!mirrorRoot) return undefined
    const parts = [], seen = new Set()
    for (let cursor = row; cursor && !seen.has(cursor.id); cursor = cursor.parent_id ? byId.get(cursor.parent_id) : null) {
      seen.add(cursor.id); parts.unshift(cursor.name)
    }
    return join(mirrorRoot, ...parts)
  }
  const folders = rows.map((row) => rowToFolder(row, pathOf(row)))
  const nodes = new Map(rows.map((row) => [row.id, { ...rowToFolder(row, pathOf(row)), children: [] }]))
  const tree = []
  for (const row of rows) {
    const node = nodes.get(row.id)
    if (row.parent_id && nodes.has(row.parent_id)) nodes.get(row.parent_id).children.push(node)
    else tree.push(node)
  }
  return { caseId, folders, tree }
}

/** 新建文件夹：同父下同名唯一；parentId 空=顶层。 */
export function createCaseFolder(db, caseId, input = {}) {
  const name = normalizeFolderName(input.name)
  const parentId = input.parentId === undefined || input.parentId === null || input.parentId === '' ? null : String(input.parentId)
  if (parentId !== null) {
    const parent = db.prepare('SELECT * FROM case_folders WHERE id = ?').get(parentId)
    if (!parent) throw invalid('父文件夹不存在', { parentId })
    if (parent.case_id !== caseId) throw invalid('父文件夹不属于当前案件', { parentId })
  }
  const duplicate = db.prepare("SELECT id FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'') AND name = ?").get(caseId, parentId, name)
  if (duplicate) throw invalid(`同父下已存在同名文件夹「${name}」`, { folderId: duplicate.id })
  const position = Number.isSafeInteger(input.position) && input.position >= 0
    ? input.position
    : Number(db.prepare("SELECT COALESCE(MAX(position),0) AS pos FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'')").get(caseId, parentId).pos) + 1
  const id = `fld_${randomUUID()}`, createdAt = Date.now()
  db.prepare('INSERT INTO case_folders(id, case_id, parent_id, name, position, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, caseId, parentId, name, position, createdAt)
  return rowToFolder({ id, case_id: caseId, parent_id: parentId, name, position, created_at: createdAt })
}

export function renameCaseFolder(db, caseId, folderId, rawName) {
  const row = folderRowOf(db, caseId, folderId), name = normalizeFolderName(rawName)
  if (name === row.name) return rowToFolder(row)
  const duplicate = db.prepare("SELECT id FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'') AND name = ? AND id <> ?")
    .get(caseId, row.parent_id ?? null, name, row.id)
  if (duplicate) throw invalid(`同父下已存在同名文件夹「${name}」`, { folderId: duplicate.id })
  db.prepare('UPDATE case_folders SET name = ? WHERE id = ?').run(name, row.id)
  return rowToFolder({ ...row, name })
}

function detachFolderDocuments(db, folderIds) {
  if (!folderIds.length) return
  const candidates = [['case_folder_documents', 'folder_id'], ['case_documents', 'parent_id'], ['case_documents', 'folder_id'], ['documents', 'parent_id'], ['documents', 'folder_id']]
  const marks = folderIds.map(() => '?').join(',')
  for (const [table, column] of candidates) {
    if (!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) continue
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some((col) => col.name === column)) continue
    db.prepare(`UPDATE ${table} SET ${column} = NULL WHERE ${column} IN (${marks})`).run(...folderIds)
  }
}

/** 删除文件夹（含其后代夹行）：只删夹行并把可选 document 关联置 NULL，不删任何原件。 */
export function deleteCaseFolder(db, caseId, folderId) {
  const root = folderRowOf(db, caseId, folderId), ids = [], queue = [root.id]
  while (queue.length) {
    const current = queue.shift()
    ids.push(current)
    for (const child of db.prepare('SELECT id FROM case_folders WHERE case_id = ? AND parent_id = ?').all(caseId, current)) queue.push(child.id)
  }
  withFolderTx(db, () => {
    detachFolderDocuments(db, ids)
    db.prepare(`DELETE FROM case_folders WHERE case_id = ? AND id IN (${ids.map(() => '?').join(',')})`).run(caseId, ...ids)
  })
  return ids
}

/** 移动文件夹：沿 parent_id 链向上走 visited Set，拒自身/后代/跨案；保留稳定 folderID。 */
export function moveCaseFolder(db, caseId, folderId, targetParentId) {
  const row = folderRowOf(db, caseId, folderId)
  const target = targetParentId === undefined || targetParentId === null || targetParentId === '' ? null : String(targetParentId)
  if (target !== null) {
    const visited = new Set([row.id])
    for (let cursor = target; cursor; ) {
      if (visited.has(cursor)) throw invalid('不能将文件夹移动到自身或其后代', { folderId: row.id, parentId: target })
      visited.add(cursor)
      const parent = db.prepare('SELECT id, case_id, parent_id FROM case_folders WHERE id = ?').get(cursor)
      if (!parent) throw invalid('目标父文件夹不存在', { parentId: target })
      if (parent.case_id !== caseId) throw invalid('目标父文件夹不属于当前案件', { parentId: target })
      cursor = parent.parent_id ?? null
    }
    const duplicate = db.prepare("SELECT id FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'') AND name = ? AND id <> ?").get(caseId, target, row.name, row.id)
    if (duplicate) throw invalid(`目标父文件夹下已存在同名文件夹「${row.name}」`, { folderId: duplicate.id })
  }
  const position = Number(db.prepare("SELECT COALESCE(MAX(position),0) AS pos FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'') AND id <> ?").get(caseId, target, row.id).pos) + 1
  db.prepare('UPDATE case_folders SET parent_id = ?, position = ? WHERE id = ?').run(target, position, row.id)
  return rowToFolder({ ...row, parent_id: target, position })
}

/** 模板树深拷贝/规范化（只接受 {name, children[]}；不合并同名，供事务内唯一约束暴露）。 */
export function cloneCaseFolderTemplate(tree) {
  const cloneNode = (node) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) throw invalid('夹模板节点必须为对象')
    const rawChildren = Array.isArray(node.children) ? node.children : (Array.isArray(node.folders) ? node.folders : [])
    return { name: normalizeFolderName(node.name), children: rawChildren.map(cloneNode) }
  }
  return (Array.isArray(tree) ? tree : [tree]).map(cloneNode)
}

/** 递归补缺：同父下同名夹已存在则跳过并递归其子，否则按树序 INSERT；返回新建 id 列表。 */
export function cloneMissingFolders(db, caseId, templateTree, targetParentId = null, now = Date.now()) {
  if (targetParentId !== null && targetParentId !== undefined) {
    const parent = db.prepare('SELECT id, case_id FROM case_folders WHERE id = ?').get(targetParentId)
    if (!parent || parent.case_id !== caseId) throw invalid('目标父文件夹不属于当前案件', { parentId: targetParentId })
  }
  const findExisting = db.prepare("SELECT id FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'') AND name = ?")
  const maxPosition = db.prepare("SELECT COALESCE(MAX(position),0) AS pos FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'')")
  const insert = db.prepare('INSERT INTO case_folders(id, case_id, parent_id, name, position, created_at) VALUES (?, ?, ?, ?, ?, ?)')
  const created = []
  const walk = (nodes, parentId) => {
    let position = Number(maxPosition.get(caseId, parentId).pos)
    for (const node of nodes) {
      const existing = findExisting.get(caseId, parentId, node.name)
      const folderId = existing ? existing.id : `fld_${randomUUID()}`
      if (!existing) { position += 1; insert.run(folderId, caseId, parentId, node.name, position, now); created.push(folderId) }
      walk(node.children ?? [], folderId)
    }
  }
  walk(cloneCaseFolderTemplate(templateTree), targetParentId ?? null)
  return created
}

/** 套用模板：单 SQLite 事务内补缺全部夹并写 case_folder_applications；异常整体回滚。 */
export function applyCaseFolderTemplate(db, caseId, templateId) {
  if (typeof templateId !== 'string' || !templateId.trim()) throw invalid('请指定夹模板 templateId')
  return withFolderTx(db, () => {
    const template = db.prepare('SELECT * FROM case_folder_templates WHERE id = ?').get(templateId)
    if (!template) throw new NamedApiError('not_found', `夹模板不存在: ${templateId}`, 404)
    let parsed
    try { parsed = JSON.parse(template.tree_json) } catch { throw invalid('夹模板 tree_json 损坏，无法套用') }
    const createdIds = cloneMissingFolders(db, caseId, cloneCaseFolderTemplate(parsed), null)
    const application = { id: `cfa_${randomUUID()}`, caseId, templateId, appliedAt: Date.now() }
    db.prepare('INSERT INTO case_folder_applications(id, case_id, template_id, applied_at) VALUES (?, ?, ?, ?)')
      .run(application.id, caseId, templateId, application.appliedAt)
    return { application, createdIds, createdCount: createdIds.length }
  })
}

/** 把某文件夹子树序列化为 tree_json 存为模板（快照；之后改源夹不影响已存模板）。 */
export function saveCaseFolderAsTemplate(db, caseId, folderId, rawName) {
  const row = folderRowOf(db, caseId, folderId), name = normalizeFolderName(rawName)
  const childrenOf = db.prepare("SELECT * FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = ? ORDER BY position ASC, created_at ASC, id ASC")
  const build = (node) => ({ name: node.name, children: childrenOf.all(caseId, node.id).map(build) })
  const tree = [build(row)], id = `tpl_${randomUUID()}`, createdAt = Date.now()
  db.prepare('INSERT INTO case_folder_templates(id, name, tree_json, created_at) VALUES (?, ?, ?, ?)').run(id, name, JSON.stringify(tree), createdAt)
  return { id, name, createdAt, tree }
}

/** 模板清单（解出 tree 便于下拉预览；按创建时间倒序）。 */
export function listCaseFolderTemplates(db) {
  return db.prepare('SELECT * FROM case_folder_templates ORDER BY created_at DESC, id ASC').all().map((row) => ({
    id: row.id, name: row.name, createdAt: row.created_at, tree: parseJsonSafe(row.tree_json, []),
  }))
}

/** 服务面：供 routes/close-archive 复用；tree 可选 mirror 只读映射。 */
export function createCaseFolderService(db, registry = {}) {
  return {
    tree(caseId, options = {}) {
      if (options.mirror) {
        const root = registry.cases?.caseDir?.(caseId) ?? null
        if (!root) throw new NamedApiError('case_root_missing', '案件文件区根未配置（caseRoot），不能物理镜像', 409)
        return folderTree(db, caseId, { mirrorRoot: root })
      }
      return folderTree(db, caseId)
    },
    create: (caseId, input) => createCaseFolder(db, caseId, input),
    rename: (caseId, folderId, name) => renameCaseFolder(db, caseId, folderId, name),
    delete: (caseId, folderId) => deleteCaseFolder(db, caseId, folderId),
    move: (caseId, folderId, parentId) => moveCaseFolder(db, caseId, folderId, parentId),
    applyTemplate: (caseId, templateId) => applyCaseFolderTemplate(db, caseId, templateId),
    saveTemplate: (caseId, folderId, name) => saveCaseFolderAsTemplate(db, caseId, folderId, name),
    templates: () => listCaseFolderTemplates(db),
    applications: (caseId) => db.prepare('SELECT * FROM case_folder_applications WHERE case_id = ? ORDER BY applied_at DESC, id ASC')
      .all(caseId).map((row) => ({ id: row.id, caseId: row.case_id, templateId: row.template_id, appliedAt: row.applied_at })),
  }
}

function mountW08FolderRoutes(regRoute, db, bindingCtx) {
  regRoute('/folders/contract-binding/preview', ['POST'], async (req) => {
    const body = (await readOptionalJsonBody(req)) ?? {}
    return previewContractBinding(bindingCtx, body.contractId, body.rootPath)
  })
  regRoute('/folders/contract-binding/bind', ['POST'], async (req) => {
    const body = (await readOptionalJsonBody(req)) ?? {}
    return bindContractFolder(bindingCtx, body.contractId, body.rootPath, { expectedCategory: body.expectedCategory })
  })
  regRoute('/folders/scan/start', ['POST'], async (req) => createContractScanSession(bindingCtx, (await readOptionalJsonBody(req)) ?? {}))
  regRoute('/folders/scan', ['GET', 'HEAD'], async (req) => {
    const q = queryOf(req), id = q.get('id')
    if (id) return { session: w08SessionById(db, id) }
    const ownerType = q.get('ownerType') ?? '', ownerId = q.get('ownerId') ?? ''
    if (!ownerType || !ownerId) throw invalid('请指定会话 id 或 ownerType/ownerId')
    const rows = db.prepare('SELECT * FROM contract_scan_sessions WHERE owner_type=? AND owner_id=? ORDER BY created_at DESC,id DESC').all(ownerType, ownerId)
    return { sessions: rows.map(w08RowToSession), count: rows.length }
  })
  regRoute('/folders/scan/confirm', ['POST'], async (req) => {
    const body = (await readOptionalJsonBody(req)) ?? {}
    return confirmScanCandidates(bindingCtx, body.sessionId, body.ids)
  })
}

/** 挂载 /api/juscite-cases/{folders*,templates*} 路由（写路由经 registry.cases.mutateCase）。 */
export function mountCaseFolders(ctx, registry, deps = {}) {
  const cases = registry?.cases
  if (!cases || !cases.db) throw new NamedApiError('internal_error', '案件主档存储未挂载', 500)
  const db = cases.db
  ensureFolderSchema(db)
  w08EnsureBindingSchema(db)
  const service = createCaseFolderService(db, registry)
  registry.caseFolders = service
  cases.caseFolders = service

  const requireCaseId = (raw) => {
    const caseId = typeof raw === 'string' ? raw.trim() : ''
    if (!caseId) throw invalid('请指定案件 caseId')
    if (!cases.get(caseId)) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
    return caseId
  }
  const mutateRoute = (path, fn) => regRoute(path, ['POST'], async (req) => {
    const body = (await readOptionalJsonBody(req)) ?? {}
    const caseId = requireCaseId(body.caseId)
    if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 1) throw invalid('写操作须携带案件 expectedRevision 正整数')
    return cases.mutateCase(caseId, body.expectedRevision, () => fn(caseId, body))
  })
  const regRoute = makeAccessRouter(ctx, registry)

  regRoute('/folders', ['GET', 'HEAD'], async (req) => {
    const q = queryOf(req)
    return service.tree(requireCaseId(q.get('caseId') ?? ''), { mirror: q.get('mirror') === '1' || q.get('mirror') === 'true' })
  })
  mutateRoute('/folders/create', (c, b) => ({ folder: service.create(c, b), ...service.tree(c) }))
  mutateRoute('/folders/rename', (c, b) => ({ folder: service.rename(c, b.folderId, b.name), ...service.tree(c) }))
  mutateRoute('/folders/move', (c, b) => ({ folder: service.move(c, b.folderId, b.parentId), ...service.tree(c) }))
  mutateRoute('/folders/delete', (c, b) => ({ deletedFolderIds: service.delete(c, b.folderId), ...service.tree(c) }))
  mutateRoute('/folders/apply-template', (c, b) => ({ ...service.applyTemplate(c, b.templateId), ...service.tree(c) }))
  mutateRoute('/templates/save-from-case', (c, b) => service.saveTemplate(c, b.folderId, b.name))
  regRoute('/templates', ['GET', 'HEAD'], async () => ({ templates: service.templates() }))

  const bindingCtx = { db, cases, contracts: deps.contracts ?? null, evidenceStore: cases.evidenceStore ?? null, caseRoot: cases.caseRoot ?? null }
  mountW08FolderRoutes(regRoute, db, bindingCtx)
  deps.contracts?.setBindingHook?.((contractId, rootPath, options) => bindContractFolder(bindingCtx, contractId, rootPath, options))
  return service
}
