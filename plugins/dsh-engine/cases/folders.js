/**
 * Juscite cases — 案卷夹与夹模板（P12-W07 A0533）。
 *
 * 来源（来源卡 A0533）：court-directory-org AGPL-3.0 ArchiveFileService.java:5984
 * cloneFolderTemplateRecursive / :6141 applyFolderTemplate 与 DocumentFolderTemplate.java；
 * 只引用算法思路，未逐字节复制（copied=false）。登记见 plugins/dsh-engine/PROVENANCE.md。
 *
 * 复制后适配（施工单 A0533 差异）：
 *  - 「按名递归补缺」明确为「同父下同名唯一」（唯一索引 + 同名跳过递归）；
 *  - 套用/克隆在单个 SQLite 事务内完成并写 case_folder_applications；
 *  - 重套不重复建夹、不删律师自建夹、不移动已在夹内的原件；
 *  - 移动沿 parent_id 链向上走 visited Set 拒自环/后代/跨案并保稳定 folderID；
 *  - 模板保存时快照 tree_json，克隆后改源夹或模板不影响旧案；
 *  - 逻辑案卷树不依赖物理工作区；物理镜像仅在显式 mirror=1 且 caseRoot 已配置时
 *    按现 caseDir 只读映射，不隐式建盘。
 *
 * @module juscite-case-folders
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { NamedApiError } from './index.js'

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
  const dto = {
    id: row.id,
    caseId: row.case_id,
    parentId: row.parent_id ?? null,
    name: row.name,
    position: row.position,
    createdAt: row.created_at,
  }
  if (physicalPath !== undefined) dto.physicalPath = physicalPath
  return dto
}

/** 建表（幂等）：case_folders / case_folder_templates / case_folder_applications。 */
export function ensureFolderSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS case_folders (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      parent_id TEXT,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_case_folders_parent_name
      ON case_folders(case_id, COALESCE(parent_id,''), name);
    CREATE INDEX IF NOT EXISTS idx_case_folders_case_parent_name
      ON case_folders(case_id, parent_id, name);
    CREATE TABLE IF NOT EXISTS case_folder_templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      tree_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_case_folder_templates_name
      ON case_folder_templates(name);
    CREATE TABLE IF NOT EXISTS case_folder_applications (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      template_id TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_case_folder_applications_case
      ON case_folder_applications(case_id, template_id, applied_at);
  `)
}

function withTransaction(db, fn) {
  if (db.isTransaction) {
    db.exec('SAVEPOINT case_folder_apply')
    try {
      const value = fn()
      db.exec('RELEASE case_folder_apply')
      return value
    } catch (error) {
      try { db.exec('ROLLBACK TO case_folder_apply; RELEASE case_folder_apply') } catch { /* 外层回滚 */ }
      throw error
    }
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = fn()
    db.exec('COMMIT')
    return value
  } catch (error) {
    try { db.exec('ROLLBACK') } catch { /* 已回滚 */ }
    throw error
  }
}

function folderRowOf(db, caseId, folderId) {
  if (typeof folderId !== 'string' || !folderId.trim()) throw invalid('请指定文件夹 ID（folderId）')
  const row = db.prepare('SELECT * FROM case_folders WHERE id = ?').get(folderId)
  if (!row) throw new NamedApiError('not_found', `文件夹不存在: ${folderId}`, 404)
  if (row.case_id !== caseId) throw invalid('文件夹不属于当前案件')
  return row
}

/** 树快照：{caseId, folders: 扁平清单, tree: 嵌套树}（顺序=position,created_at,id）。 */
export function folderTree(db, caseId, options = {}) {
  const rows = db.prepare(
    'SELECT * FROM case_folders WHERE case_id = ? ORDER BY position ASC, created_at ASC, id ASC',
  ).all(caseId)
  const byId = new Map(rows.map((row) => [row.id, row]))
  const mirrorRoot = options.mirrorRoot ?? null
  const pathOf = (row) => {
    if (!mirrorRoot) return undefined
    const parts = []
    const seen = new Set()
    let cursor = row
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id)
      parts.unshift(cursor.name)
      cursor = cursor.parent_id ? byId.get(cursor.parent_id) : null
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
  const duplicate = db.prepare(
    "SELECT id FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'') AND name = ?",
  ).get(caseId, parentId, name)
  if (duplicate) throw invalid(`同父下已存在同名文件夹「${name}」`, { folderId: duplicate.id })
  const position = Number.isSafeInteger(input.position) && input.position >= 0
    ? input.position
    : Number(db.prepare(
      "SELECT COALESCE(MAX(position),0) AS pos FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'')",
    ).get(caseId, parentId).pos) + 1
  const id = `fld_${randomUUID()}`
  const createdAt = Date.now()
  db.prepare(
    'INSERT INTO case_folders(id, case_id, parent_id, name, position, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, caseId, parentId, name, position, createdAt)
  return rowToFolder({ id, case_id: caseId, parent_id: parentId, name, position, created_at: createdAt })
}

export function renameCaseFolder(db, caseId, folderId, rawName) {
  const row = folderRowOf(db, caseId, folderId)
  const name = normalizeFolderName(rawName)
  if (name === row.name) return rowToFolder(row)
  const duplicate = db.prepare(
    "SELECT id FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'') AND name = ? AND id <> ?",
  ).get(caseId, row.parent_id ?? null, name, row.id)
  if (duplicate) throw invalid(`同父下已存在同名文件夹「${name}」`, { folderId: duplicate.id })
  db.prepare('UPDATE case_folders SET name = ? WHERE id = ?').run(name, row.id)
  return rowToFolder({ ...row, name })
}

function detachFolderDocuments(db, folderIds) {
  if (!folderIds.length) return
  const candidates = [
    ['case_folder_documents', 'folder_id'],
    ['case_documents', 'parent_id'],
    ['case_documents', 'folder_id'],
    ['documents', 'parent_id'],
    ['documents', 'folder_id'],
  ]
  const marks = folderIds.map(() => '?').join(',')
  for (const [table, column] of candidates) {
    if (!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) continue
    const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((col) => col.name)
    if (!columns.includes(column)) continue
    db.prepare(`UPDATE ${table} SET ${column} = NULL WHERE ${column} IN (${marks})`).run(...folderIds)
  }
}

/** 删除文件夹（含其后代夹行）：只删夹行并把可选 document 关联置 NULL，不删任何原件。 */
export function deleteCaseFolder(db, caseId, folderId) {
  const root = folderRowOf(db, caseId, folderId)
  const ids = []
  const queue = [root.id]
  while (queue.length) {
    const current = queue.shift()
    ids.push(current)
    const children = db.prepare('SELECT id FROM case_folders WHERE case_id = ? AND parent_id = ?').all(caseId, current)
    for (const child of children) queue.push(child.id)
  }
  withTransaction(db, () => {
    detachFolderDocuments(db, ids)
    const marks = ids.map(() => '?').join(',')
    db.prepare(`DELETE FROM case_folders WHERE case_id = ? AND id IN (${marks})`).run(caseId, ...ids)
  })
  return ids
}

/** 移动文件夹：沿 parent_id 链向上走 visited Set，拒自身/后代/跨案；保留稳定 folderID。 */
export function moveCaseFolder(db, caseId, folderId, targetParentId) {
  const row = folderRowOf(db, caseId, folderId)
  const target = targetParentId === undefined || targetParentId === null || targetParentId === '' ? null : String(targetParentId)
  if (target !== null) {
    const visited = new Set([row.id])
    let cursor = target
    while (cursor) {
      if (visited.has(cursor)) throw invalid('不能将文件夹移动到自身或其后代', { folderId: row.id, parentId: target })
      visited.add(cursor)
      const parent = db.prepare('SELECT id, case_id, parent_id FROM case_folders WHERE id = ?').get(cursor)
      if (!parent) throw invalid('目标父文件夹不存在', { parentId: target })
      if (parent.case_id !== caseId) throw invalid('目标父文件夹不属于当前案件', { parentId: target })
      cursor = parent.parent_id ?? null
    }
    const duplicate = db.prepare(
      "SELECT id FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'') AND name = ? AND id <> ?",
    ).get(caseId, target, row.name, row.id)
    if (duplicate) throw invalid(`目标父文件夹下已存在同名文件夹「${row.name}」`, { folderId: duplicate.id })
  }
  const position = Number(db.prepare(
    "SELECT COALESCE(MAX(position),0) AS pos FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'') AND id <> ?",
  ).get(caseId, target, row.id).pos) + 1
  db.prepare('UPDATE case_folders SET parent_id = ?, position = ? WHERE id = ?').run(target, position, row.id)
  return rowToFolder({ ...row, parent_id: target, position })
}

/** 模板树深拷贝/规范化（只接受 {name, children[]}；不合并同名，供事务内唯一约束暴露）。 */
export function cloneCaseFolderTemplate(tree) {
  const cloneNode = (node) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) throw invalid('夹模板节点必须为对象')
    const name = normalizeFolderName(node.name)
    const rawChildren = Array.isArray(node.children) ? node.children : (Array.isArray(node.folders) ? node.folders : [])
    return { name, children: rawChildren.map(cloneNode) }
  }
  return (Array.isArray(tree) ? tree : [tree]).map(cloneNode)
}

/**
 * 递归补缺（原 cloneFolderTemplateRecursive 的「同父同名唯一」转写）：
 * 同父下同名夹已存在则跳过并递归其子，否则按树序 INSERT；返回新建 id 列表。
 */
export function cloneMissingFolders(db, caseId, templateTree, targetParentId = null, now = Date.now()) {
  if (targetParentId !== null && targetParentId !== undefined) {
    const parent = db.prepare('SELECT id, case_id FROM case_folders WHERE id = ?').get(targetParentId)
    if (!parent || parent.case_id !== caseId) throw invalid('目标父文件夹不属于当前案件', { parentId: targetParentId })
  }
  const rootParent = targetParentId ?? null
  const findExisting = db.prepare(
    "SELECT id FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'') AND name = ?",
  )
  const maxPosition = db.prepare(
    "SELECT COALESCE(MAX(position),0) AS pos FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = COALESCE(?,'')",
  )
  const insert = db.prepare(
    'INSERT INTO case_folders(id, case_id, parent_id, name, position, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
  const created = []
  const walk = (nodes, parentId) => {
    let position = Number(maxPosition.get(caseId, parentId).pos)
    for (const node of nodes) {
      const existing = findExisting.get(caseId, parentId, node.name)
      let folderId
      if (existing) {
        folderId = existing.id
      } else {
        position += 1
        folderId = `fld_${randomUUID()}`
        insert.run(folderId, caseId, parentId, node.name, position, now)
        created.push(folderId)
      }
      walk(node.children ?? [], folderId)
    }
  }
  walk(cloneCaseFolderTemplate(templateTree), rootParent)
  return created
}

/** 套用模板：单 SQLite 事务内补缺全部夹并写 case_folder_applications；异常整体回滚。 */
export function applyCaseFolderTemplate(db, caseId, templateId) {
  if (typeof templateId !== 'string' || !templateId.trim()) throw invalid('请指定夹模板 templateId')
  return withTransaction(db, () => {
    const template = db.prepare('SELECT * FROM case_folder_templates WHERE id = ?').get(templateId)
    if (!template) throw new NamedApiError('not_found', `夹模板不存在: ${templateId}`, 404)
    let parsed
    try { parsed = JSON.parse(template.tree_json) } catch { throw invalid('夹模板 tree_json 损坏，无法套用') }
    const normalized = cloneCaseFolderTemplate(parsed)
    const createdIds = cloneMissingFolders(db, caseId, normalized, null)
    const application = { id: `cfa_${randomUUID()}`, caseId, templateId, appliedAt: Date.now() }
    db.prepare(
      'INSERT INTO case_folder_applications(id, case_id, template_id, applied_at) VALUES (?, ?, ?, ?)',
    ).run(application.id, caseId, templateId, application.appliedAt)
    return { application, createdIds, createdCount: createdIds.length }
  })
}

/** 把某文件夹子树序列化为 tree_json 存为模板（快照；之后改源夹不影响已存模板）。 */
export function saveCaseFolderAsTemplate(db, caseId, folderId, rawName) {
  const row = folderRowOf(db, caseId, folderId)
  const name = normalizeFolderName(rawName)
  const childrenOf = db.prepare(
    "SELECT * FROM case_folders WHERE case_id = ? AND COALESCE(parent_id,'') = ? ORDER BY position ASC, created_at ASC, id ASC",
  )
  const build = (node) => ({ name: node.name, children: childrenOf.all(caseId, node.id).map(build) })
  const tree = [build(row)]
  const id = `tpl_${randomUUID()}`
  const createdAt = Date.now()
  db.prepare('INSERT INTO case_folder_templates(id, name, tree_json, created_at) VALUES (?, ?, ?, ?)')
    .run(id, name, JSON.stringify(tree), createdAt)
  return { id, name, createdAt, tree }
}

/** 模板清单（解出 tree 便于下拉预览；按创建时间倒序）。 */
export function listCaseFolderTemplates(db) {
  return db.prepare('SELECT * FROM case_folder_templates ORDER BY created_at DESC, id ASC').all().map((row) => {
    let tree = []
    try { tree = JSON.parse(row.tree_json) } catch { tree = [] }
    return { id: row.id, name: row.name, createdAt: row.created_at, tree }
  })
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
    applications: (caseId) => db.prepare(
      'SELECT * FROM case_folder_applications WHERE case_id = ? ORDER BY applied_at DESC, id ASC',
    ).all(caseId).map((row) => ({ id: row.id, caseId: row.case_id, templateId: row.template_id, appliedAt: row.applied_at })),
  }
}

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

/**
 * 挂载 /api/juscite-cases/{folders*,templates*} 路由（包装同 registry regRoute）。
 * 所有写路由携带 expectedRevision 并经 registry.cases.mutateCase 执行。
 */
export function mountCaseFolders(ctx, registry) {
  const cases = registry?.cases
  if (!cases || !cases.db) throw new NamedApiError('internal_error', '案件主档存储未挂载', 500)
  const db = cases.db
  ensureFolderSchema(db)
  const service = createCaseFolderService(db, registry)
  registry.caseFolders = service
  cases.caseFolders = service

  const readBody = async (request) => {
    const text = await request.text()
    if (text === '') return undefined
    try { return JSON.parse(text) } catch { throw invalid('request body must be valid JSON') }
  }
  const requireCaseId = (raw) => {
    const caseId = typeof raw === 'string' ? raw.trim() : ''
    if (!caseId) throw invalid('请指定案件 caseId')
    if (!cases.get(caseId)) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
    return caseId
  }
  const requireRevision = (value) => {
    if (!Number.isSafeInteger(value) || value < 1) throw invalid('写操作须携带案件 expectedRevision 正整数')
    return value
  }
  const regRoute = (path, methods, handler) => {
    const register = () => ctx.connection.fetch.register({
      path: `/api/juscite-cases${path}`,
      methods,
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const result = registry.access?.route ? await registry.access.route(path, request, () => handler(request)) : await handler(request)
          return jsonResponse(result)
        } catch (error) {
          if (error instanceof NamedApiError) {
            return jsonResponse({ code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
          }
          return jsonResponse({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
        }
      },
    })
    return ctx.effect(register, `juscite-cases: /api/juscite-cases${path}`)
  }

  regRoute('/folders', ['GET', 'HEAD'], async (request) => {
    const q = new URL(request.url).searchParams
    const caseId = requireCaseId(q.get('caseId') ?? '')
    return service.tree(caseId, { mirror: q.get('mirror') === '1' || q.get('mirror') === 'true' })
  })
  regRoute('/folders/create', ['POST'], async (request) => {
    const body = await readBody(request) ?? {}
    const caseId = requireCaseId(body.caseId)
    const expectedRevision = requireRevision(body.expectedRevision)
    return cases.mutateCase(caseId, expectedRevision, () => {
      const folder = service.create(caseId, body)
      return { folder, ...service.tree(caseId) }
    })
  })
  regRoute('/folders/rename', ['POST'], async (request) => {
    const body = await readBody(request) ?? {}
    const caseId = requireCaseId(body.caseId)
    const expectedRevision = requireRevision(body.expectedRevision)
    return cases.mutateCase(caseId, expectedRevision, () => {
      const folder = service.rename(caseId, body.folderId, body.name)
      return { folder, ...service.tree(caseId) }
    })
  })
  regRoute('/folders/move', ['POST'], async (request) => {
    const body = await readBody(request) ?? {}
    const caseId = requireCaseId(body.caseId)
    const expectedRevision = requireRevision(body.expectedRevision)
    return cases.mutateCase(caseId, expectedRevision, () => {
      const folder = service.move(caseId, body.folderId, body.parentId)
      return { folder, ...service.tree(caseId) }
    })
  })
  regRoute('/folders/delete', ['POST'], async (request) => {
    const body = await readBody(request) ?? {}
    const caseId = requireCaseId(body.caseId)
    const expectedRevision = requireRevision(body.expectedRevision)
    return cases.mutateCase(caseId, expectedRevision, () => {
      const deletedFolderIds = service.delete(caseId, body.folderId)
      return { deletedFolderIds, ...service.tree(caseId) }
    })
  })
  regRoute('/folders/apply-template', ['POST'], async (request) => {
    const body = await readBody(request) ?? {}
    const caseId = requireCaseId(body.caseId)
    const expectedRevision = requireRevision(body.expectedRevision)
    return cases.mutateCase(caseId, expectedRevision, () => {
      const applied = service.applyTemplate(caseId, body.templateId)
      return { ...applied, ...service.tree(caseId) }
    })
  })
  regRoute('/templates/save-from-case', ['POST'], async (request) => {
    const body = await readBody(request) ?? {}
    const caseId = requireCaseId(body.caseId)
    const expectedRevision = requireRevision(body.expectedRevision)
    return cases.mutateCase(caseId, expectedRevision, () => service.saveTemplate(caseId, body.folderId, body.name))
  })
  regRoute('/templates', ['GET', 'HEAD'], async () => ({ templates: service.templates() }))
  return service
}
