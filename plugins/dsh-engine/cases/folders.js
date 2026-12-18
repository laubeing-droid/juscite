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
import { randomUUID, createHash } from 'node:crypto'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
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
export function mountCaseFolders(ctx, registry, deps = {}) {
  const cases = registry?.cases
  if (!cases || !cases.db) throw new NamedApiError('internal_error', '案件主档存储未挂载', 500)
  const db = cases.db
  ensureFolderSchema(db)
  w08EnsureBindingSchema(db)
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

  // ===== P12-W08（A0087/A0247）：合同目录绑定与目录自动捕获（W07 之后追加） =====
  const bindingCtx = {
    db, cases,
    contracts: deps.contracts ?? null,
    evidenceStore: cases.evidenceStore ?? null,
    caseRoot: cases.caseRoot ?? null,
  }
  regRoute('/folders/contract-binding/preview', ['POST'], async (request) => {
    const body = await readBody(request) ?? {}
    return previewContractBinding(bindingCtx, body.contractId, body.rootPath)
  })
  regRoute('/folders/contract-binding/bind', ['POST'], async (request) => {
    const body = await readBody(request) ?? {}
    return bindContractFolder(bindingCtx, body.contractId, body.rootPath, { expectedCategory: body.expectedCategory })
  })
  regRoute('/folders/scan/start', ['POST'], async (request) => {
    const body = await readBody(request) ?? {}
    return createContractScanSession(bindingCtx, body)
  })
  regRoute('/folders/scan', ['GET', 'HEAD'], async (request) => {
    const q = new URL(request.url).searchParams
    const id = q.get('id')
    if (id) return { session: w08SessionById(db, id) }
    const ownerType = q.get('ownerType') ?? '', ownerId = q.get('ownerId') ?? ''
    if (!ownerType || !ownerId) throw invalid('请指定会话 id 或 ownerType/ownerId')
    const rows = db.prepare('SELECT * FROM contract_scan_sessions WHERE owner_type=? AND owner_id=? ORDER BY created_at DESC,id DESC').all(ownerType, ownerId)
    return { sessions: rows.map(w08RowToSession), count: rows.length }
  })
  regRoute('/folders/scan/confirm', ['POST'], async (request) => {
    const body = await readBody(request) ?? {}
    return confirmScanCandidates(bindingCtx, body.sessionId, body.ids)
  })
  deps.contracts?.setBindingHook?.((contractId, rootPath, options) => bindContractFolder(bindingCtx, contractId, rootPath, options))
  return service
}

/* ========================================================================== *
 * P12-W08（A0087/A0247）：合同文件夹绑定（contract_folder_bindings）与目录
 * 自动捕获扫描会话（contract_scan_sessions）。本段为 W07 之后追加，不动 W07 段。
 * - 目录边界：同步 fs.statSync/lstatSync 真实检查；越出 cases.caseRoot / 相对
 *   路径含 '..' / 符号链接 / 其他合同已占用分别具名拒绝，不误绑、不隐式建盘；
 * - 绑定前重查合同存在、可写（active 且未归档）、未绑定、类型未变；
 * - 扫描会话状态机 pending→running→classifying→completed（无 OCR 后处理时
 *   progress 封顶 99）/ 确认失败保留 staged / 读取失败转 failed 写 error；
 * - 同 (owner_type,owner_id) 的活动会话复用、改 scope/root 具名冲突；completed
 *   旧会话仅供历史，不阻挡新扫描；
 * - 确认逐候选重核根范围/源版本(size+mtime+sha256)/可见性，先写暂存文件，
 *   同批事务插入 evidence 与更新会话；任一失败整批回滚并清理暂存与正式文件，
 *   无半批正式材料；重复确认已入卷候选 0 新增（同来源身份去重）。
 * ========================================================================== */
const W08_SCAN_ACTIVE = ['pending', 'running', 'classifying', 'staged']
const W08_SCAN_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.txt', '.md', '.csv', '.rtf',
  '.png', '.jpg', '.jpeg', '.tif', '.tiff', '.odt', '.ods',
])

function w08EnsureBindingSchema(db) {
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

function w08PathKey(target) {
  const resolved = resolve(String(target))
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function w08IsWithin(target, root) {
  const rel = relative(w08PathKey(root), w08PathKey(target))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** 同步真实检查目录：相对路径禁 '..'、越 caseRoot、符号链接、非目录、不存在各自具名。 */
function w08ResolveFolderRoot(caseRoot, rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) throw invalid('请填写目录路径 rootPath')
  if (!caseRoot) throw new NamedApiError('folder_root_unconfigured', '案件根目录 caseRoot 未配置，不能绑定或扫描目录', 409)
  const root = resolve(String(caseRoot))
  const raw = rawPath.trim()
  let candidate
  if (!isAbsolute(raw)) {
    if (raw.split(/[\\/]+/).includes('..')) {
      throw new NamedApiError('folder_out_of_root', '目录相对路径不得包含 .. 越出案件根（caseRoot）允许范围', 400)
    }
    candidate = resolve(root, raw)
  } else candidate = resolve(raw)
  if (!w08IsWithin(candidate, root)) {
    throw new NamedApiError('folder_out_of_root', '目录越出案件根（caseRoot）允许范围', 400, { root, target: candidate })
  }
  let stat
  try { stat = lstatSync(candidate) } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') throw new NamedApiError('folder_not_found', '目录不存在：' + raw, 404)
    throw error
  }
  if (stat.isSymbolicLink()) throw new NamedApiError('folder_symlink_rejected', '不允许绑定或扫描符号链接目录', 400)
  if (!stat.isDirectory()) throw new NamedApiError('folder_not_directory', '目标路径不是目录', 400)
  const relParts = relative(root, candidate).split(sep).filter(Boolean)
  let cursor = root
  for (const part of relParts) {
    cursor = join(cursor, part)
    let partStat
    try { partStat = lstatSync(cursor) } catch { throw new NamedApiError('folder_not_found', '目录不存在：' + raw, 404) }
    if (partStat.isSymbolicLink()) throw new NamedApiError('folder_symlink_rejected', '目录路径含符号链接，拒绝绑定或扫描', 400)
  }
  let real, realRoot
  try { real = realpathSync(candidate); realRoot = realpathSync(root) } catch {
    throw new NamedApiError('folder_not_found', '目录无法解析：' + raw, 404)
  }
  if (!w08IsWithin(real, realRoot)) throw new NamedApiError('folder_out_of_root', '目录解析后越出案件根允许范围', 400)
  return { rootPath: candidate, root, folderName: basename(candidate) }
}

function w08ContractRow(ctx, contractId) {
  const id = String(contractId ?? '').trim()
  if (!id) throw invalid('请指定合同 contractId')
  let row = null
  if (ctx.contracts?.getContractRow) row = ctx.contracts.getContractRow(id)
  else {
    try { row = ctx.db.prepare('SELECT * FROM contracts WHERE id=?').get(id) } catch { row = null }
  }
  if (!row) throw new NamedApiError('not_found', '合同不存在：' + id, 404)
  return row
}

function w08BindingView(row) {
  return {
    id: row.id, contractId: row.contract_id, rootPath: row.root_path,
    bindingStatus: row.binding_status, createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

function w08BindingAtRoot(db, rootPath, exceptContractId) {
  const key = w08PathKey(rootPath)
  let rows
  try {
    rows = db.prepare(`SELECT b.*, c.title AS contract_title, c.contract_no AS contract_no
      FROM contract_folder_bindings b LEFT JOIN contracts c ON c.id=b.contract_id`).all()
  } catch {
    rows = db.prepare('SELECT * FROM contract_folder_bindings').all()
  }
  return rows.find((row) => w08PathKey(row.root_path) === key && row.contract_id !== exceptContractId) ?? null
}

/** 同目录/同名推荐候选：当前合同 + 同名或目录名相关合同（contractNo 可分辨，律师可改选）。 */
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
      folderName: resolved.folderName, state: 'already_bound', bindable: false,
      binding: w08BindingView(own), candidates,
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
  return withTransaction(db, () => {
    const contract = w08ContractRow(ctx, contractId)
    if (contract.archived || contract.status !== 'active') {
      throw new NamedApiError('contract_not_writable', '合同已归档或非 active，不能绑定目录', 409, { contractId: contract.id })
    }
    if (options?.expectedCategory !== undefined && String(options.expectedCategory) !== contract.category) {
      throw new NamedApiError('contract_type_changed', '合同类型已变化，请重新预览后再绑定', 409, { expectedCategory: options.expectedCategory, currentCategory: contract.category })
    }
    const resolved = w08ResolveFolderRoot(ctx.caseRoot, rootPath)
    const own = db.prepare('SELECT * FROM contract_folder_bindings WHERE contract_id=?').get(contract.id)
    if (own) {
      throw new NamedApiError('folder_already_bound', '该合同已绑定目录，不能重复绑定', 409, { bindingId: own.id, rootPath: own.root_path })
    }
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
    const row = db.prepare('SELECT * FROM contract_folder_bindings WHERE id=?').get(id)
    return { binding: w08BindingView(row) }
  })
}

/** 不触盘的根路径键（用于活动会话复用/冲突比较；不存在或含 '..' 时返回 ''）。 */
function w08RawRootKey(caseRoot, rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim() || !caseRoot) return ''
  const raw = rawPath.trim()
  if (!isAbsolute(raw) && raw.split(/[\\/]+/).includes('..')) return ''
  return w08PathKey(isAbsolute(raw) ? raw : resolve(resolve(String(caseRoot)), raw))
}

function w08RowToSession(row) {
  let recognition = {}, candidates = []
  try { const parsed = JSON.parse(row.recognition_json || '{}'); recognition = parsed && typeof parsed === 'object' ? parsed : {} } catch { recognition = {} }
  try { const parsed = JSON.parse(row.candidates_json || '[]'); candidates = Array.isArray(parsed) ? parsed : [] } catch { candidates = [] }
  return {
    id: row.id, ownerType: row.owner_type, ownerId: row.owner_id, rootPath: row.root_path,
    scope: row.scope, status: row.status, progress: row.progress, recognition, candidates,
    error: row.error, createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

function w08SessionById(db, id) {
  const row = db.prepare('SELECT * FROM contract_scan_sessions WHERE id=?').get(String(id ?? ''))
  if (!row) throw new NamedApiError('not_found', '扫描会话不存在', 404)
  return w08RowToSession(row)
}

/** 扫描/入卷对象：案件或合同（合同须关联有效案件）；返回目标案件与可见性重查依据。 */
function w08OwnerTarget(ctx, ownerType, ownerId) {
  const type = String(ownerType ?? '').trim()
  const id = String(ownerId ?? '').trim()
  if (!['case', 'contract'].includes(type)) throw invalid('ownerType 闭集：case/contract')
  if (!id) throw invalid('请指定 ownerId')
  if (type === 'case') {
    const row = ctx.cases.get?.(id)
    if (!row) throw new NamedApiError('not_found', '案件不存在：' + id, 404)
    return { ownerType: type, ownerId: id, caseId: id }
  }
  const contract = w08ContractRow(ctx, id)
  if (!contract.case_id || !ctx.cases.get?.(contract.case_id)) {
    throw new NamedApiError('contract_case_required', '合同未关联有效案件，扫描候选无法入卷', 409, { contractId: id })
  }
  return { ownerType: type, ownerId: id, caseId: contract.case_id }
}

function w08HashOf(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

/** 已有稳定资源身份：evidence 行（sourcePath/sha256、name/sha256）+ evidenceWorkbench 关联表 fid/name。 */
function w08ExistingIdentities(ctx, caseId) {
  const bySource = new Set(), byName = new Set()
  const store = ctx.evidenceStore ?? ctx.cases?.evidenceStore ?? null
  let rows = []
  if (store?.listByCase) { try { rows = store.listByCase(caseId) } catch { rows = [] } }
  const recordNames = new Map()
  if (store?.db) {
    try {
      const has = store.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='evidence_records'").get()
      if (has) {
        for (const record of store.db.prepare('SELECT fid,name FROM evidence_records WHERE case_id=? AND deleted_at IS NULL').all(caseId)) {
          recordNames.set(record.fid, record.name)
        }
      }
    } catch { /* evidenceWorkbench 尚未建表（W10 前） */ }
  }
  for (const row of rows) {
    const sha = row.sha256 || `size:${row.size}`
    const src = row.sourcePath || row.source_path || ''
    if (src) bySource.add(`${w08PathKey(src)}|${sha}`)
    if (row.name) byName.add(`${row.name}|${sha}`)
    const recordName = recordNames.get(row.id)
    if (recordName) byName.add(`${recordName}|${sha}`)
  }
  return { bySource, byName }
}

/** 递归列出根目录（readdirSync 全目录）：符号链接不跟随、非支持类型跳过并记 skipped。 */
function w08CollectFiles(rootDir) {
  const files = [], skipped = []
  const walk = (dir, relBase, depth) => {
    if (depth > 12) { skipped.push({ path: relBase, reason: 'depth_limit' }); return }
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => String(a.name).localeCompare(String(b.name)))
    for (const entry of entries) {
      const relativePath = relBase ? `${relBase}/${entry.name}` : entry.name
      const abs = join(dir, entry.name)
      if (entry.isSymbolicLink()) { skipped.push({ path: relativePath, reason: 'symlink' }); continue }
      if (entry.isDirectory()) { walk(abs, relativePath, depth + 1); continue }
      if (!entry.isFile()) { skipped.push({ path: relativePath, reason: 'not_file' }); continue }
      if (!W08_SCAN_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        skipped.push({ path: relativePath, reason: 'unsupported_type' })
        continue
      }
      const stat = statSync(abs)
      const buffer = readFileSync(abs)
      files.push({
        id: `cand_${randomUUID()}`, name: entry.name, relativePath, path: abs,
        size: stat.size, mtimeMs: stat.mtimeMs, sha256: w08HashOf(buffer),
        status: 'pending', detectedAt: Date.now(),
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
    const candidates = collected.files.filter((candidate) => {
      if (existing.bySource.has(`${w08PathKey(candidate.path)}|${candidate.sha256}`)) return false
      if (existing.byName.has(`${candidate.name}|${candidate.sha256}`)) return false
      return true
    })
    const recognition = {
      ownerCaseId: target.caseId, scope: sessionRow.scope,
      ocrConfigured: false, postprocess: 'not_configured', progressCap: 99,
      filesScanned: collected.files.length, newCandidates: candidates.length,
      alreadyImported: collected.files.length - candidates.length, skipped: collected.skipped,
    }
    // 无 OCR 配置：classifying 直接完成；后处理/确认未完成前 progress 封顶 99。
    update({
      status: 'completed', progress: 99,
      recognition_json: JSON.stringify(recognition), candidates_json: JSON.stringify(candidates), error: '',
    })
  } catch (error) {
    const message = `${error?.code ? error.code + ': ' : ''}${error?.message ?? String(error)}`
    update({ status: 'failed', error: message })
  }
  return db.prepare('SELECT * FROM contract_scan_sessions WHERE id=?').get(sessionRow.id)
}

/** 启动/复用扫描会话：同对象活动会话同 scope/root 复用（pending 可直接跑）；改 scope/root 具名冲突。 */
export function createContractScanSession(ctx, input = {}) {
  const { db } = ctx
  const ownerType = String(input.ownerType ?? '').trim()
  const ownerId = String(input.ownerId ?? '').trim()
  const scope = typeof input.scope === 'string' ? input.scope.trim() : ''
  if (!scope) throw invalid('请填写扫描 scope')
  const target = w08OwnerTarget(ctx, ownerType, ownerId)
  const placeholders = W08_SCAN_ACTIVE.map(() => '?').join(',')
  const active = db.prepare(`SELECT * FROM contract_scan_sessions WHERE owner_type=? AND owner_id=? AND status IN (${placeholders}) ORDER BY created_at DESC,id DESC LIMIT 1`)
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
    if (active.status === 'pending' && input.defer !== true) {
      // 恢复 pending 会话：root 若在延迟期间被删/链接化，由 w08RunScan 捕获并转 failed。
      const row = w08RunScan(ctx, active)
      return { session: w08RowToSession(row), reused: true }
    }
    return { session: w08RowToSession(active), reused: true }
  }
  const resolved = w08ResolveFolderRoot(ctx.caseRoot, input.root)
  const now = Date.now(), id = `css_${randomUUID()}`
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
  const root = envRoot !== '' ? envRoot
    : envDb !== '' ? join(dirname(envDb), 'juscite.evidence.board')
      : join(dataDir, 'modules', 'juscite.evidence.board')
  return join(root, 'cases', safe, 'evidence')
}

function w08FailConfirm(ctx, sessionId, message, extra = {}) {
  try {
    ctx.db.prepare("UPDATE contract_scan_sessions SET status='staged', error=?, updated_at=? WHERE id=?").run(message, Date.now(), sessionId)
  } catch { /* 会话更新失败不掩盖原错误 */ }
  throw new NamedApiError('scan_confirm_failed', message, 409, { sessionId, ...extra })
}

/** 确认候选入卷：逐候选重核根/源版本/可见性 → 写暂存 → 同批事务落证据行 + 会话；失败全滚无半批。 */
export function confirmScanCandidates(ctx, sessionId, ids) {
  const { db, cases } = ctx
  const store = ctx.evidenceStore ?? cases?.evidenceStore ?? null
  const id = String(sessionId ?? '').trim()
  if (!id) throw invalid('请指定扫描会话 sessionId')
  const sessionRow = db.prepare('SELECT * FROM contract_scan_sessions WHERE id=?').get(id)
  if (!sessionRow) throw new NamedApiError('not_found', '扫描会话不存在', 404)
  if (['pending', 'running', 'classifying', 'failed'].includes(sessionRow.status)) {
    throw new NamedApiError('scan_session_not_ready', `会话状态 ${sessionRow.status} 不能确认入卷`, 409, { status: sessionRow.status })
  }
  const session = w08RowToSession(sessionRow)
  const candidates = session.candidates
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
    const recordedCase = session.recognition?.ownerCaseId
    if (recordedCase && target.caseId !== recordedCase) {
      throw new NamedApiError('scan_visibility_changed', '所属案件已变化，请重扫后确认', 409)
    }
    w08ResolveFolderRoot(ctx.caseRoot, sessionRow.root_path)
  } catch (error) {
    w08FailConfirm(ctx, id, `确认重核失败：${error.message}`, { cause: error.code || 'scan_confirm_failed' })
  }

  const byId = new Map(candidates.map((c) => [c.id, c]))
  const existing = w08ExistingIdentities(ctx, target.caseId)
  const plan = [], skipped = []
  for (const cid of selected) {
    const candidate = byId.get(cid)
    if (!candidate) continue
    if (candidate.status === 'imported') { skipped.push(cid); continue }
    let lstat
    try { lstat = lstatSync(candidate.path) } catch {
      w08FailConfirm(ctx, id, `候选源文件已不存在：${candidate.name}`, { candidateId: cid, reason: 'source_missing' })
    }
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
    if (sha256 !== candidate.sha256) {
      w08FailConfirm(ctx, id, `候选源文件内容已变化：${candidate.name}`, { candidateId: cid, reason: 'source_changed' })
    }
    if (existing.bySource.has(`${w08PathKey(candidate.path)}|${sha256}`) || existing.byName.has(`${candidate.name}|${sha256}`)) {
      candidate.status = 'imported'
      candidate.alreadyExisted = true
      skipped.push(cid)
      continue
    }
    plan.push({ candidate, buffer, sha256 })
  }

  const evidenceIds = []
  if (plan.length === 0) {
    db.prepare("UPDATE contract_scan_sessions SET status='completed', progress=100, candidates_json=?, error='', updated_at=? WHERE id=?")
      .run(JSON.stringify(candidates), Date.now(), id)
    return { session: w08SessionById(db, id), added: 0, skipped, evidenceIds }
  }

  const stagedFiles = []
  try {
    const evidenceDir = w08EvidenceDir(target.caseId)
    mkdirSync(evidenceDir, { recursive: true })
    for (const item of plan) {
      const staged = {
        ...item, evidenceId: `ev_${randomUUID()}`, fileName: `${randomUUID()}${extname(item.candidate.name)}`, moved: false,
      }
      staged.finalPath = join(evidenceDir, staged.fileName)
      staged.tempPath = join(evidenceDir, `${staged.fileName}.part`)
      stagedFiles.push(staged)
      writeFileSync(staged.tempPath, item.buffer)
    }
    const eDb = store.db, cDb = db
    let eOpen = false, cOpen = false
    try {
      eDb.exec('BEGIN IMMEDIATE'); eOpen = true
      for (const staged of stagedFiles) {
        const createdAt = Date.now()
        staged.importedAt = createdAt
        store.insert({
          id: staged.evidenceId, caseId: target.caseId, name: staged.candidate.name, fileName: staged.fileName,
          sourcePath: staged.candidate.path, tag: '目录扫描 · 待核', size: staged.buffer.length,
          sha256: staged.sha256, hasText: false, createdAt, updatedAt: createdAt,
        })
        store.appendAudit?.('evidence_registered', staged.evidenceId, {
          caseId: target.caseId, name: staged.candidate.name, size: staged.buffer.length,
          sha256: staged.sha256, source: 'folder_scan', sessionId: id,
        })
      }
      cDb.exec('BEGIN IMMEDIATE'); cOpen = true
      for (const staged of stagedFiles) {
        staged.candidate.status = 'imported'
        staged.candidate.evidenceId = staged.evidenceId
        staged.candidate.importedAt = staged.importedAt
      }
      cDb.prepare("UPDATE contract_scan_sessions SET status='completed', progress=100, candidates_json=?, error='', updated_at=? WHERE id=?")
        .run(JSON.stringify(candidates), Date.now(), id)
      for (const staged of stagedFiles) { renameSync(staged.tempPath, staged.finalPath); staged.moved = true }
      eDb.exec('COMMIT'); eOpen = false
      try { cDb.exec('COMMIT'); cOpen = false } catch (error) {
        try {
          eDb.exec('BEGIN IMMEDIATE')
          for (const staged of stagedFiles) eDb.prepare('DELETE FROM evidence WHERE id=?').run(staged.evidenceId)
          eDb.exec('COMMIT')
        } catch { /* 补偿尽力：仍抛原错误 */ }
        throw error
      }
    } catch (error) {
      if (cOpen) { try { cDb.exec('ROLLBACK') } catch { /* 已回滚 */ } }
      if (eOpen) { try { eDb.exec('ROLLBACK') } catch { /* 已回滚 */ } }
      for (const staged of stagedFiles) {
        try { rmSync(staged.tempPath, { force: true }) } catch { /* best effort */ }
        if (staged.moved) { try { rmSync(staged.finalPath, { force: true }) } catch { /* best effort */ } }
      }
      throw error
    }
    evidenceIds.push(...stagedFiles.map((staged) => staged.evidenceId))
  } catch (error) {
    if (error instanceof NamedApiError && error.code === 'scan_confirm_failed') throw error
    w08FailConfirm(ctx, id, `确认入卷失败（事务已回滚，无半批正式材料）：${error.message}`, { cause: error.code || 'confirm_failed' })
  }
  return { session: w08SessionById(db, id), added: evidenceIds.length, skipped, evidenceIds }
}
