/**
 * P02-W02 可复用块库：正文片段（kind=content）与数据集图表（kind=dataset）两种对象
 * 同 docs.db 库存；块模板（block_templates）CRUD + CSV 批量导入逐行结果。
 * 图表渲染未配置时具名「渲染未配置」，绝不返回假图表 URL 成功。
 */
import { statSync } from 'node:fs'

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function nowIso() {
  return new Date().toISOString()
}

function str(value) {
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value)
}

function blocksError(message, status = 400) {
  const error = new Error(message)
  error.docsStatus = status
  return error
}

function parseJsonObjectOrEmpty(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return {}
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch {}
  return {}
}

function parseJsonArrayOrEmpty(value) {
  if (Array.isArray(value)) return value
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return []
  try {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) return parsed
  } catch {}
  return []
}

export function ensureBlocksSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS docs_blocks (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'content',
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      dataset TEXT,
      meta TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docs_block_templates (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      serialized TEXT NOT NULL DEFAULT '{}',
      meta TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_docs_blocks_workspace ON docs_blocks(workspace_id, kind);
  `)
}

const toBlock = (row) => row === undefined ? undefined : {
  id: row.id,
  workspaceId: row.workspace_id,
  kind: row.kind,
  title: row.title,
  body: row.body,
  dataset: row.dataset === null || row.dataset === undefined || row.dataset === '' ? undefined : JSON.parse(row.dataset),
  meta: parseJsonObjectOrEmpty(row.meta),
  version: Number(row.version ?? 1),
  created_at: row.created_at,
  updated_at: row.updated_at,
}

const toBlockTemplate = (row) => row === undefined ? undefined : {
  id: row.id,
  workspaceId: row.workspace_id,
  title: row.title,
  body: row.body,
  serialized: parseJsonObjectOrEmpty(row.serialized),
  meta: parseJsonObjectOrEmpty(row.meta),
  version: Number(row.version ?? 1),
  created_at: row.created_at,
  updated_at: row.updated_at,
}

/**
 * Build the blocks service over the open docs database.
 * @param {{ db: import('node:sqlite').DatabaseSync }} input
 */
export function createBlocksService({ db }) {
  ensureBlocksSchema(db)

  const getBlockRow = (id) => db.prepare('SELECT * FROM docs_blocks WHERE id = ?').get(str(id))
  const getBlockTemplateRow = (id) => db.prepare('SELECT * FROM docs_block_templates WHERE id = ?').get(str(id))

  const assertWorkspace = (row, workspaceId, label) => {
    if (row === undefined) throw blocksError(`${label}不存在`, 404)
    if (row.workspace_id !== str(workspaceId)) throw blocksError(`${label}不属于该 workspace，拒绝访问`, 403)
    return row
  }

  const run = (fn) => {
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

  return {
    createBlock(input = {}) {
      const workspaceId = str(input.workspaceId ?? input.workspace_id)
      if (workspaceId === '') throw blocksError('缺少 workspaceId')
      const kind = str(input.kind || 'content')
      if (!['content', 'dataset'].includes(kind)) throw blocksError(`kind 只能是 content/dataset: ${kind}`)
      const title = str(input.title).trim()
      if (title === '') throw blocksError('块标题不能为空')
      if (kind === 'dataset' && (input.dataset === undefined || input.dataset === null)) throw blocksError('dataset 块必须带 dataset 数据')
      const timestamp = nowIso()
      const id = newId('block')
      db.prepare('INSERT INTO docs_blocks (id, workspace_id, kind, title, body, dataset, meta, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
        .run(id, workspaceId, kind, title, str(input.body),
          input.dataset === undefined ? null : JSON.stringify(input.dataset), JSON.stringify(input.meta ?? {}), timestamp, timestamp)
      return toBlock(getBlockRow(id))
    },
    getBlock(id, workspaceId) {
      return toBlock(assertWorkspace(getBlockRow(str(id)), workspaceId, '块'))
    },
    listBlocks(workspaceId, options = {}) {
      const kind = str(options.kind)
      const rows = kind === ''
        ? db.prepare('SELECT * FROM docs_blocks WHERE workspace_id = ? ORDER BY created_at DESC').all(str(workspaceId))
        : db.prepare('SELECT * FROM docs_blocks WHERE workspace_id = ? AND kind = ? ORDER BY created_at DESC').all(str(workspaceId), kind)
      return rows.map(toBlock)
    },
    updateBlock(id, workspaceId, patch = {}) {
      const existing = assertWorkspace(getBlockRow(str(id)), workspaceId, '块')
      const fields = []
      const params = []
      if (patch.title !== undefined) {
        const title = str(patch.title).trim()
        if (title === '') throw blocksError('块标题不能为空')
        fields.push('title = ?')
        params.push(title)
      }
      if (patch.body !== undefined) {
        fields.push('body = ?')
        params.push(str(patch.body))
      }
      if (patch.dataset !== undefined) {
        fields.push('dataset = ?')
        params.push(patch.dataset === null ? null : JSON.stringify(patch.dataset))
      }
      if (patch.meta !== undefined) {
        fields.push('meta = ?')
        params.push(JSON.stringify(patch.meta))
      }
      if (fields.length > 0) {
        fields.push('version = ?')
        params.push(existing.version + 1)
        fields.push('updated_at = ?')
        params.push(nowIso(), existing.id)
        db.prepare(`UPDATE docs_blocks SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      }
      return toBlock(getBlockRow(existing.id))
    },
    deleteBlock(id, workspaceId) {
      const existing = assertWorkspace(getBlockRow(str(id)), workspaceId, '块')
      db.prepare('DELETE FROM docs_blocks WHERE id = ?').run(existing.id)
      return { ok: true, id: existing.id }
    },
    /** 插入=物化独立副本：回源版本与内容副本，原库不改（文书各自编辑不污染块库）。 */
    insertBlock(id, workspaceId) {
      const existing = assertWorkspace(getBlockRow(str(id)), workspaceId, '块')
      return {
        ok: true,
        sourceBlockId: existing.id,
        sourceVersion: Number(existing.version),
        kind: existing.kind,
        title: existing.title,
        body: existing.body,
        dataset: existing.dataset === null ? undefined : JSON.parse(existing.dataset),
      }
    },
    /** 图表渲染：未配置渲染器时具名「渲染未配置」；有本地图形产物才回真实文件。 */
    renderBlock(blockId, workspaceId) {
      const existing = assertWorkspace(getBlockRow(str(blockId)), workspaceId, '块')
      if (existing.kind !== 'dataset') throw blocksError(`块 ${existing.id} 不是 dataset 图表块`)
      const meta = parseJsonObjectOrEmpty(existing.meta)
      if (str(meta.renderer) === '' || str(meta.image_path) === '') {
        throw blocksError(`渲染未配置：块 ${existing.id}（${existing.title}）没有已配置的图表渲染器`, 422)
      }
      let size
      try {
        size = statSync(str(meta.image_path)).size
      } catch {
        throw blocksError(`渲染未配置：块 ${existing.id} 的图形产物文件不存在: ${meta.image_path}`, 422)
      }
      return { ok: true, blockId: existing.id, renderer: str(meta.renderer), path: str(meta.image_path), bytes: size }
    },

    /* ---- 块模板 ---- */
    createBlockTemplate(input = {}) {
      const workspaceId = str(input.workspaceId ?? input.workspace_id)
      if (workspaceId === '') throw blocksError('缺少 workspaceId')
      const title = str(input.title).trim()
      if (title === '') throw blocksError('块模板标题不能为空')
      const timestamp = nowIso()
      const id = newId('btemplate')
      db.prepare('INSERT INTO docs_block_templates (id, workspace_id, title, body, serialized, meta, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)')
        .run(id, workspaceId, title, str(input.body), JSON.stringify(input.serialized ?? {}), JSON.stringify(input.meta ?? {}), timestamp, timestamp)
      return toBlockTemplate(getBlockTemplateRow(id))
    },
    getBlockTemplate(id, workspaceId) {
      return toBlockTemplate(assertWorkspace(getBlockTemplateRow(str(id)), workspaceId, '块模板'))
    },
    listBlockTemplates(workspaceId) {
      return db.prepare('SELECT * FROM docs_block_templates WHERE workspace_id = ? ORDER BY created_at DESC')
        .all(str(workspaceId)).map(toBlockTemplate)
    },
    updateBlockTemplate(id, workspaceId, patch = {}) {
      const existing = assertWorkspace(getBlockTemplateRow(str(id)), workspaceId, '块模板')
      const fields = []
      const params = []
      if (patch.title !== undefined) {
        const title = str(patch.title).trim()
        if (title === '') throw blocksError('块模板标题不能为空')
        fields.push('title = ?')
        params.push(title)
      }
      if (patch.body !== undefined) {
        fields.push('body = ?')
        params.push(str(patch.body))
      }
      if (patch.serialized !== undefined) {
        fields.push('serialized = ?')
        params.push(JSON.stringify(patch.serialized))
      }
      if (patch.meta !== undefined) {
        fields.push('meta = ?')
        params.push(JSON.stringify(patch.meta))
      }
      if (fields.length > 0) {
        fields.push('version = ?')
        params.push(existing.version + 1)
        fields.push('updated_at = ?')
        params.push(nowIso(), existing.id)
        db.prepare(`UPDATE docs_block_templates SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      }
      return toBlockTemplate(getBlockTemplateRow(existing.id))
    },
    deleteBlockTemplate(id, workspaceId) {
      const existing = assertWorkspace(getBlockTemplateRow(str(id)), workspaceId, '块模板')
      db.prepare('DELETE FROM docs_block_templates WHERE id = ?').run(existing.id)
      return { ok: true, id: existing.id }
    },
    /**
     * block_template_bulk_insert 移植：CSV 按表头名映射（mapping: { title: '列名',
     * body: '列名', meta?: '列名' }），乱序表头按名取列（修原件 Map.keys 列序缺陷），
     * 逐行结果：{ row, ok, id?, title?, error? }；坏行精确报行号与原因。
     */
    bulkImportBlockTemplates(workspaceId, csvText, mapping) {
      if (typeof csvText !== 'string' || csvText.trim() === '') throw blocksError('CSV 内容不能为空')
      if (!mapping || typeof mapping !== 'object') throw blocksError('缺少列映射 mapping')
      for (const key of ['title', 'body']) {
        if (str(mapping[key]).trim() === '') throw blocksError(`列映射缺少 ${key}`)
      }
      const lines = csvText.replace(/\r\n?/g, '\n').split('\n').filter((line, index, all) => !(line === '' && index === all.length - 1))
      const nonEmpty = lines.filter((line) => line.trim() !== '')
      if (nonEmpty.length === 0) throw blocksError('CSV 没有数据行')
      const parseCsvLine = (line) => {
        const cells = []
        let current = ''
        let inQuotes = false
        for (let index = 0; index < line.length; index++) {
          const char = line[index]
          if (inQuotes) {
            if (char === '"' && line[index + 1] === '"') { current += '"'; index++ }
            else if (char === '"') inQuotes = false
            else current += char
          } else if (char === '"') inQuotes = true
          else if (char === ',') { cells.push(current); current = '' }
          else current += char
        }
        cells.push(current)
        return cells
      }
      const header = parseCsvLine(nonEmpty[0]).map((cell) => cell.trim())
      const duplicateHeader = header.find((name, index) => header.indexOf(name) !== index)
      if (duplicateHeader !== undefined) throw blocksError(`CSV 表头有重复列名: ${duplicateHeader}`)
      const columnIndex = new Map(header.map((name, index) => [name, index]))
      for (const key of ['title', 'body']) {
        if (!columnIndex.has(str(mapping[key]).trim())) throw blocksError(`CSV 表头没有映射列 "${mapping[key]}"（${key}）；现有表头: ${header.join('、')}`)
      }
      const results = []
      const seenTitles = new Map()
      nonEmpty.slice(1).forEach((line, index) => {
        const rowNumber = index + 2
        try {
          const cells = parseCsvLine(line)
          const title = str(cells[columnIndex.get(str(mapping.title).trim())] ?? '').trim()
          if (title === '') throw new Error('标题为空')
          if (seenTitles.has(title)) {
            throw new Error(`标题 "${title}" 与第 ${seenTitles.get(title)} 行重复：请改名或改用 update 接口，不静默覆盖`)
          }
          const body = str(cells[columnIndex.get(str(mapping.body).trim())] ?? '')
          const metaColumn = str(mapping.meta ?? '').trim()
          const meta = metaColumn !== '' ? parseJsonObjectOrEmpty(cells[columnIndex.get(metaColumn)] ?? '') : {}
          const created = this.createBlockTemplate({ workspaceId, title, body, meta })
          seenTitles.set(title, rowNumber)
          results.push({ row: rowNumber, ok: true, id: created.id, title })
        } catch (error) {
          results.push({ row: rowNumber, ok: false, error: error.message })
        }
      })
      return { ok: results.every((entry) => entry.ok), results, total: results.length, failed: results.filter((entry) => !entry.ok).length }
    },
  }
}

/**
 * Mount the /blocks/* routes on the shared apiRoute channel.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ blocksService: ReturnType<typeof createBlocksService>, apiRoute: Function, json: Function }} input
 */
export function mountBlocksRoutes(ctx, { blocksService, apiRoute, json }) {
  apiRoute('/blocks/create', ['POST'], async (request) => json({ ok: true, block: blocksService.createBlock(await request.json()) }))
  apiRoute('/blocks/list', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, blocks: blocksService.listBlocks(url.searchParams.get('workspaceId') ?? '', { kind: url.searchParams.get('kind') ?? '' }) })
  })
  apiRoute('/blocks/get', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, block: blocksService.getBlock(url.searchParams.get('id') ?? '', url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/blocks/update', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, block: blocksService.updateBlock(body.id, body.workspaceId, body.patch ?? {}) })
  })
  apiRoute('/blocks/delete', ['POST'], async (request) => {
    const body = await request.json()
    return json(blocksService.deleteBlock(body.id, body.workspaceId))
  })
  apiRoute('/blocks/insert', ['POST'], async (request) => {
    const body = await request.json()
    return json(blocksService.insertBlock(body.id, body.workspaceId))
  })
  apiRoute('/blocks/render', ['POST'], async (request) => {
    const body = await request.json()
    return json(blocksService.renderBlock(body.id, body.workspaceId))
  })
  apiRoute('/blocks/templates/create', ['POST'], async (request) => json({ ok: true, blockTemplate: blocksService.createBlockTemplate(await request.json()) }))
  apiRoute('/blocks/templates/list', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, blockTemplates: blocksService.listBlockTemplates(url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/blocks/templates/get', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, blockTemplate: blocksService.getBlockTemplate(url.searchParams.get('id') ?? '', url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/blocks/templates/update', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, blockTemplate: blocksService.updateBlockTemplate(body.id, body.workspaceId, body.patch ?? {}) })
  })
  apiRoute('/blocks/templates/delete', ['POST'], async (request) => {
    const body = await request.json()
    return json(blocksService.deleteBlockTemplate(body.id, body.workspaceId))
  })
  apiRoute('/blocks/templates/import', ['POST'], async (request) => {
    const body = await request.json()
    return json(blocksService.bulkImportBlockTemplates(body.workspaceId, body.csv ?? '', body.mapping ?? {}))
  })
}
