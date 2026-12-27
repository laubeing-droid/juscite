/** Optional Docling layout mapping (text-layer -> structure blocks, non-blocking). */
export const LAYOUT_TIMEOUT_MS = 20000

const layoutPageOf = (prov) => {
  const first = Array.isArray(prov) ? prov.find((row) => row && Number.isFinite(Number(row.page_no))) : null
  const page = first ? Number(first.page_no) : null
  return { page, pageLevel: page === null, sourceRange: first ? { page, bbox: first.bbox ?? null } : { page: null, bbox: null } }
}

const layoutTextOf = (cell) => {
  if (cell === null || cell === undefined) return ''
  if (typeof cell === 'string') return cell
  if (typeof cell === 'number' || typeof cell === 'boolean') return String(cell)
  if (typeof cell.text === 'string') return cell.text
  if (typeof cell.value === 'string') return cell.value
  return ''
}

function mapLayoutTable(table) {
  const data = table?.data ?? {}
  const cells = Array.isArray(data.table_cells) ? data.table_cells : []
  const numCols = Math.max(Number(data.num_cols) || 0, ...cells.map((c) => Number(c.col_idx || 0) + Math.max(1, Number(c.col_span || 1))))
  const numRows = Math.max(Number(data.num_rows) || 0, ...cells.map((c) => Number(c.row_idx || 0) + Math.max(1, Number(c.row_span || 1))))
  const cellAt = new Map()
  for (const cell of cells) {
    cellAt.set(`${Number(cell.row_idx || 0)}:${Number(cell.col_idx || 0)}`, {
      ...cell, row_span: Math.max(1, Number(cell.row_span || 1)), col_span: Math.max(1, Number(cell.col_span || 1)),
    })
  }
  const entries = [...cellAt.entries()]
  const spans = entries.filter(([k]) => k.startsWith('0:')).some(([, c]) => c.col_span > 1)
  const headerRows = numRows === 0 ? 0 : (spans && numRows > 1 && entries.some(([k]) => k.startsWith('1:')) ? 2 : 1)
  const columns = []
  for (let col = 0; col < numCols; col++) {
    let name = '', topText = ''
    for (let row = 0; row < headerRows; row++) {
      const hit = entries.find(([k, c]) => { const [r, ci] = k.split(':').map(Number); return r === row && ci <= col && col < ci + c.col_span })
      const val = hit ? layoutTextOf(hit[1]) : ''
      if (row === 0) topText = val
      if (headerRows === 1) name = val
      else if (row === 1 && val) name = topText ? `${topText}/${val}` : val
    }
    if (!name) name = topText || `列${col + 1}`
    const base = name
    for (let s = 2; columns.includes(name); s++) name = `${base}#${s}`
    columns.push(name)
  }
  const nestedOf = (cell) => {
    if (!cell || typeof cell !== 'object') return undefined
    if (cell.data && Array.isArray(cell.data.table_cells)) {
      const sub = mapLayoutDocument({ tables: [{ data: cell.data, prov: [] }] })[0]
      return sub ? { nestedTable: { columns: sub.columns, rows: sub.rows } } : undefined
    }
    return Array.isArray(cell.children) ? cell.children.map((ch) => layoutTextOf(ch)) : undefined
  }
  const rows = []
  for (let row = headerRows; row < numRows; row++) {
    const rec = {}
    for (let col = 0; col < numCols; col++) {
      const cell = cellAt.get(`${row}:${col}`)
      rec[columns[col]] = cell ? nestedOf(cell) ?? layoutTextOf(cell) : ''
    }
    rows.push(rec)
  }
  return { type: 'table', columns, rows, ...layoutPageOf(table.prov), ...(table.caption ? { caption: String(table.caption) } : {}) }
}

export function mapLayoutDocument(layoutJson) {
  if (!layoutJson || typeof layoutJson !== 'object') return []
  const blocks = []
  const add = (block) => blocks.push({ order: blocks.length, ...block })
  for (const item of Array.isArray(layoutJson.texts) ? layoutJson.texts : []) {
    if (!item || typeof item !== 'object') continue
    const label = String(item.label ?? 'text'), text = String(item.text ?? item.orig ?? '')
    if (text !== '') add({ type: label === 'paragraph' ? 'text' : label, text, ...layoutPageOf(item.prov), ...(label === 'footnote' ? { footnote: true } : {}) })
  }
  for (const table of Array.isArray(layoutJson.tables) ? layoutJson.tables : []) add(mapLayoutTable(table))
  const kvs = [...(Array.isArray(layoutJson.key_value_items) ? layoutJson.key_value_items : []), ...(Array.isArray(layoutJson.form_items) ? layoutJson.form_items : [])]
  for (const item of kvs) {
    if (!item || typeof item !== 'object') continue
    const key = String(item.label ?? item.key ?? item.name ?? ''), value = layoutTextOf(item.value ?? item.text ?? '')
    if (key !== '' || value !== '') add({ type: 'key_value', key, value, ...layoutPageOf(item.prov) })
  }
  for (const pic of Array.isArray(layoutJson.pictures) ? layoutJson.pictures : []) {
    if (pic && typeof pic === 'object') {
      add({ type: 'picture', label: String(pic.label ?? 'picture'), text: null, note: '图片不自动生成文字事实；图内文字需 OCR 识别', ...layoutPageOf(pic.prov) })
    }
  }
  return blocks
}

export async function extractOptionalLayoutWithRunner(runOcrWorker, options = {}, layout) {
  if (layout?.enabled !== true) return { status: 'disabled', structureBlocks: [] }
  const signal = options?.signal
  if (signal?.aborted) return { status: 'cancelled', notice: '布局解析已取消：保留现文字层，无结构定位', structureBlocks: [] }
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), LAYOUT_TIMEOUT_MS)
  try {
    const req = { mode: 'document_layout', layout: 'docling', ...(layout.layoutJson !== undefined ? { layoutJson: layout.layoutJson } : {}) }
    const res = await runOcrWorker(req, { signal: AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]) })
    if (res?.layout === 'unavailable') return { status: 'unavailable', notice: '本机未安装 docling-core：保留现文字层，无结构定位', structureBlocks: [] }
    const blocks = Array.isArray(res?.structureBlocks) ? res.structureBlocks : (layout.layoutJson !== undefined ? mapLayoutDocument(layout.layoutJson) : [])
    return { status: 'ready', structureBlocks: blocks }
  } catch {
    if (signal?.aborted) return { status: 'cancelled', notice: '布局解析已取消：保留现文字层，无结构定位', structureBlocks: [] }
    if (controller.signal.aborted) return { status: 'timeout', notice: '布局解析超过 20 秒：保留现文字层，无结构定位', structureBlocks: [] }
    return { status: 'unavailable', notice: '布局解析不可用：保留现文字层，无结构定位', structureBlocks: [] }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}
