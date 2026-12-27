/** P02-W02 可复用块库：正文片段（kind=content）与数据集图表（kind=dataset）+ 块模板 + CSV 批量导入。 */
import { statSync } from 'node:fs'
import { docsError, nowIso, parseJsonObject } from './shared/utils.js'
import { newId } from './shared/server-utils.js'

const toStr = (v) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v))
const toObj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : parseJsonObject(v))

export function ensureBlocksSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS docs_blocks (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'content',
    title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', dataset TEXT, meta TEXT NOT NULL DEFAULT '{}',
    version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS docs_block_templates (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
      serialized TEXT NOT NULL DEFAULT '{}', meta TEXT NOT NULL DEFAULT '{}', version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_docs_blocks_workspace ON docs_blocks(workspace_id, kind);`)
}

const toBlock = (row) => (row === undefined ? undefined : {
  id: row.id, workspaceId: row.workspace_id, kind: row.kind, title: row.title, body: row.body,
  dataset: row.dataset === null || row.dataset === undefined || row.dataset === '' ? undefined : JSON.parse(row.dataset),
  meta: toObj(row.meta), version: Number(row.version ?? 1), created_at: row.created_at, updated_at: row.updated_at,
})

const toBlockTemplate = (row) => (row === undefined ? undefined : {
  id: row.id, workspaceId: row.workspace_id, title: row.title, body: row.body,
  serialized: toObj(row.serialized), meta: toObj(row.meta), version: Number(row.version ?? 1),
  created_at: row.created_at, updated_at: row.updated_at,
})

function assertWorkspace(row, workspaceId, label) {
  if (row === undefined) throw docsError(`${label}不存在`, 404)
  if (row.workspace_id !== toStr(workspaceId)) throw docsError(`${label}不属于该 workspace，拒绝访问`, 403)
  return row
}

function parseCsvLine(line) {
  const cells = []
  let current = '', inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { current += '"'; i++ }
      else if (ch === '"') inQuotes = false
      else current += ch
    } else if (ch === '"') inQuotes = true
    else if (ch === ',') { cells.push(current); current = '' }
    else current += ch
  }
  cells.push(current)
  return cells
}

function createBlock(db, input = {}) {
  const ws = toStr(input.workspaceId ?? input.workspace_id), kind = toStr(input.kind || 'content'), title = toStr(input.title).trim()
  if (ws === '') throw docsError('缺少 workspaceId')
  if (!['content', 'dataset'].includes(kind)) throw docsError(`kind 只能是 content/dataset: ${kind}`)
  if (title === '') throw docsError('块标题不能为空')
  if (kind === 'dataset' && (input.dataset === undefined || input.dataset === null)) throw docsError('dataset 块必须带 dataset 数据')
  const ts = nowIso(), id = newId('block')
  db.prepare('INSERT INTO docs_blocks (id, workspace_id, kind, title, body, dataset, meta, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
    .run(id, ws, kind, title, toStr(input.body), input.dataset === undefined ? null : JSON.stringify(input.dataset), JSON.stringify(input.meta ?? {}), ts, ts)
  return toBlock(db.prepare('SELECT * FROM docs_blocks WHERE id = ?').get(id))
}

function updateBlock(db, id, ws, patch = {}) {
  const existing = assertWorkspace(db.prepare('SELECT * FROM docs_blocks WHERE id = ?').get(toStr(id)), ws, '块')
  const fields = [], params = []
  if (patch.title !== undefined) {
    const title = toStr(patch.title).trim()
    if (title === '') throw docsError('块标题不能为空')
    fields.push('title = ?'); params.push(title)
  }
  if (patch.body !== undefined) { fields.push('body = ?'); params.push(toStr(patch.body)) }
  if (patch.dataset !== undefined) { fields.push('dataset = ?'); params.push(patch.dataset === null ? null : JSON.stringify(patch.dataset)) }
  if (patch.meta !== undefined) { fields.push('meta = ?'); params.push(JSON.stringify(patch.meta)) }
  if (fields.length > 0) {
    fields.push('version = ?', 'updated_at = ?'); params.push(existing.version + 1, nowIso(), existing.id)
    db.prepare(`UPDATE docs_blocks SET ${fields.join(', ')} WHERE id = ?`).run(...params)
  }
  return toBlock(db.prepare('SELECT * FROM docs_blocks WHERE id = ?').get(existing.id))
}

function renderBlock(db, blockId, ws) {
  const existing = assertWorkspace(db.prepare('SELECT * FROM docs_blocks WHERE id = ?').get(toStr(blockId)), ws, '块')
  if (existing.kind !== 'dataset') throw docsError(`块 ${existing.id} 不是 dataset 图表块`)
  const meta = toObj(existing.meta)
  if (toStr(meta.renderer) === '' || toStr(meta.image_path) === '') throw docsError(`渲染未配置：块 ${existing.id}（${existing.title}）没有已配置的图表渲染器`, 422)
  let size
  try { size = statSync(toStr(meta.image_path)).size } catch { throw docsError(`渲染未配置：块 ${existing.id} 的图形产物文件不存在: ${meta.image_path}`, 422) }
  return { ok: true, blockId: existing.id, renderer: toStr(meta.renderer), path: toStr(meta.image_path), bytes: size }
}

function createBlockTemplate(db, input = {}) {
  const ws = toStr(input.workspaceId ?? input.workspace_id), title = toStr(input.title).trim()
  if (ws === '') throw docsError('缺少 workspaceId')
  if (title === '') throw docsError('块模板标题不能为空')
  const ts = nowIso(), id = newId('btemplate')
  db.prepare('INSERT INTO docs_block_templates (id, workspace_id, title, body, serialized, meta, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)')
    .run(id, ws, title, toStr(input.body), JSON.stringify(input.serialized ?? {}), JSON.stringify(input.meta ?? {}), ts, ts)
  return toBlockTemplate(db.prepare('SELECT * FROM docs_block_templates WHERE id = ?').get(id))
}

function updateBlockTemplate(db, id, ws, patch = {}) {
  const existing = assertWorkspace(db.prepare('SELECT * FROM docs_block_templates WHERE id = ?').get(toStr(id)), ws, '块模板')
  const fields = [], params = []
  if (patch.title !== undefined) {
    const title = toStr(patch.title).trim()
    if (title === '') throw docsError('块模板标题不能为空')
    fields.push('title = ?'); params.push(title)
  }
  if (patch.body !== undefined) { fields.push('body = ?'); params.push(toStr(patch.body)) }
  if (patch.serialized !== undefined) { fields.push('serialized = ?'); params.push(JSON.stringify(patch.serialized)) }
  if (patch.meta !== undefined) { fields.push('meta = ?'); params.push(JSON.stringify(patch.meta)) }
  if (fields.length > 0) {
    fields.push('version = ?', 'updated_at = ?'); params.push(existing.version + 1, nowIso(), existing.id)
    db.prepare(`UPDATE docs_block_templates SET ${fields.join(', ')} WHERE id = ?`).run(...params)
  }
  return toBlockTemplate(db.prepare('SELECT * FROM docs_block_templates WHERE id = ?').get(existing.id))
}

function bulkImportBlockTemplates(db, workspaceId, csvText, mapping) {
  if (typeof csvText !== 'string' || csvText.trim() === '') throw docsError('CSV 内容不能为空')
  if (!mapping || typeof mapping !== 'object') throw docsError('缺少列映射 mapping')
  for (const k of ['title', 'body']) if (toStr(mapping[k]).trim() === '') throw docsError(`列映射缺少 ${k}`)
  const nonEmpty = csvText.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim() !== '')
  if (nonEmpty.length === 0) throw docsError('CSV 没有数据行')
  const header = parseCsvLine(nonEmpty[0]).map((c) => c.trim())
  const dup = header.find((n, i) => header.indexOf(n) !== i)
  if (dup !== undefined) throw docsError(`CSV 表头有重复列名: ${dup}`)
  const colIdx = new Map(header.map((n, i) => [n, i]))
  for (const k of ['title', 'body']) if (!colIdx.has(toStr(mapping[k]).trim())) throw docsError(`CSV 表头没有映射列 "${mapping[k]}"（${k}）；现有表头: ${header.join('、')}`)
  const results = [], seenTitles = new Map()
  nonEmpty.slice(1).forEach((line, idx) => {
    const rowNumber = idx + 2
    try {
      const cells = parseCsvLine(line), title = toStr(cells[colIdx.get(toStr(mapping.title).trim())] ?? '').trim()
      if (title === '') throw new Error('标题为空')
      if (seenTitles.has(title)) throw new Error(`标题 "${title}" 与第 ${seenTitles.get(title)} 行重复：请改名或改用 update 接口，不静默覆盖`)
      const body = toStr(cells[colIdx.get(toStr(mapping.body).trim())] ?? '')
      const metaCol = toStr(mapping.meta ?? '').trim()
      const created = createBlockTemplate(db, { workspaceId, title, body, meta: metaCol !== '' ? toObj(cells[colIdx.get(metaCol)] ?? '') : {} })
      seenTitles.set(title, rowNumber)
      results.push({ row: rowNumber, ok: true, id: created.id, title })
    } catch (error) { results.push({ row: rowNumber, ok: false, error: error.message }) }
  })
  return { ok: results.every((e) => e.ok), results, total: results.length, failed: results.filter((e) => !e.ok).length }
}

export function createBlocksService({ db }) {
  ensureBlocksSchema(db)
  const getBlockRow = (id) => db.prepare('SELECT * FROM docs_blocks WHERE id = ?').get(toStr(id))
  const getTplRow = (id) => db.prepare('SELECT * FROM docs_block_templates WHERE id = ?').get(toStr(id))
  return {
    createBlock: (input) => createBlock(db, input),
    getBlock: (id, ws) => toBlock(assertWorkspace(getBlockRow(id), ws, '块')),
    listBlocks: (ws, opts = {}) => (toStr(opts.kind) === ''
      ? db.prepare('SELECT * FROM docs_blocks WHERE workspace_id = ? ORDER BY created_at DESC').all(toStr(ws))
      : db.prepare('SELECT * FROM docs_blocks WHERE workspace_id = ? AND kind = ? ORDER BY created_at DESC').all(toStr(ws), toStr(opts.kind))
    ).map(toBlock),
    updateBlock: (id, ws, patch) => updateBlock(db, id, ws, patch),
    deleteBlock: (id, ws) => {
      const existing = assertWorkspace(getBlockRow(id), ws, '块')
      db.prepare('DELETE FROM docs_blocks WHERE id = ?').run(existing.id)
      return { ok: true, id: existing.id }
    },
    insertBlock: (id, ws) => {
      const e = assertWorkspace(getBlockRow(id), ws, '块')
      return { ok: true, sourceBlockId: e.id, sourceVersion: Number(e.version), kind: e.kind, title: e.title, body: e.body, dataset: e.dataset === null ? undefined : JSON.parse(e.dataset) }
    },
    renderBlock: (id, ws) => renderBlock(db, id, ws),
    createBlockTemplate: (input) => createBlockTemplate(db, input),
    getBlockTemplate: (id, ws) => toBlockTemplate(assertWorkspace(getTplRow(id), ws, '块模板')),
    listBlockTemplates: (ws) => db.prepare('SELECT * FROM docs_block_templates WHERE workspace_id = ? ORDER BY created_at DESC').all(toStr(ws)).map(toBlockTemplate),
    updateBlockTemplate: (id, ws, patch) => updateBlockTemplate(db, id, ws, patch),
    deleteBlockTemplate: (id, ws) => {
      const existing = assertWorkspace(getTplRow(id), ws, '块模板')
      db.prepare('DELETE FROM docs_block_templates WHERE id = ?').run(existing.id)
      return { ok: true, id: existing.id }
    },
    bulkImportBlockTemplates: (ws, csvText, mapping) => bulkImportBlockTemplates(db, ws, csvText, mapping),
  }
}

export function mountBlocksRoutes(ctx, { blocksService: s, apiRoute, json }) {
  const post = (p, fn) => apiRoute(p, ['POST'], async (req) => json(fn(await req.json())))
  const get = (p, fn) => apiRoute(p, ['GET', 'HEAD'], async (req) => json(fn(new URL(req.url).searchParams)))
  post('/blocks/create', (b) => ({ ok: true, block: s.createBlock(b) }))
  get('/blocks/list', (q) => ({ ok: true, blocks: s.listBlocks(q.get('workspaceId') ?? '', { kind: q.get('kind') ?? '' }) }))
  get('/blocks/get', (q) => ({ ok: true, block: s.getBlock(q.get('id') ?? '', q.get('workspaceId') ?? '') }))
  post('/blocks/update', (b) => ({ ok: true, block: s.updateBlock(b.id, b.workspaceId, b.patch ?? {}) }))
  post('/blocks/delete', (b) => s.deleteBlock(b.id, b.workspaceId))
  post('/blocks/insert', (b) => s.insertBlock(b.id, b.workspaceId))
  post('/blocks/render', (b) => s.renderBlock(b.id, b.workspaceId))
  post('/blocks/templates/create', (b) => ({ ok: true, blockTemplate: s.createBlockTemplate(b) }))
  get('/blocks/templates/list', (q) => ({ ok: true, blockTemplates: s.listBlockTemplates(q.get('workspaceId') ?? '') }))
  get('/blocks/templates/get', (q) => ({ ok: true, blockTemplate: s.getBlockTemplate(q.get('id') ?? '', q.get('workspaceId') ?? '') }))
  post('/blocks/templates/update', (b) => ({ ok: true, blockTemplate: s.updateBlockTemplate(b.id, b.workspaceId, b.patch ?? {}) }))
  post('/blocks/templates/delete', (b) => s.deleteBlockTemplate(b.id, b.workspaceId))
  post('/blocks/templates/import', (b) => s.bulkImportBlockTemplates(b.workspaceId, b.csv ?? '', b.mapping ?? {}))
}
