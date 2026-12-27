// Tabular review cell citations: schema, store builder, cell target resolution, and tabularCitations adapter.
import {
  normalizeQuoteText, matchedExcerptOf, echoQuote, verifyQuoteBack, createMcpQuoteBackCaller,
} from './matrix/citations-verify.js'
import {
  MAX_CITATIONS, CITE_TABLE_CELLS_TOOL_NAME,
  createCitationRecorder, unrecordedMarkerRefs, unrecordedMarkersNotice, parseTabularCitations,
} from './matrix/citations-recorder.js'

export {
  MAX_CITATIONS, CITE_TABLE_CELLS_TOOL_NAME,
  normalizeQuoteText, matchedExcerptOf, echoQuote, verifyQuoteBack, createMcpQuoteBackCaller,
  createCitationRecorder, unrecordedMarkerRefs, unrecordedMarkersNotice, parseTabularCitations,
}

const REF_PROPERTY = {
  type: 'integer',
  minimum: 1,
  description: 'The marker number: the entry with ref 2 backs every [2] in the answer. Every quote has its own ref. Refs run 1 through N with no gaps.',
}

export const CITE_TABLE_CELLS_TOOL = {
  type: 'function',
  function: {
    name: CITE_TABLE_CELLS_TOOL_NAME,
    description:
      'Record the passages your answer will cite from a tabular review cell. Call it after reading the cells and BEFORE you write the answer, with one entry per [N] marker the answer will contain and one quote per entry, then write the answer placing those markers. Each quote is checked verbatim against its cell summary and the result lists any quotes not found (code not_found, with matched_excerpt null) so you can correct them first; a wrong quote is never silently replaced. To drop a claim, pass its refs in drop_refs, with citations: [] if dropping only. Calling it again adds entries; an entry whose ref was already recorded replaces it. Cell content is returned with Summary/Flag/Reasoning; a cell not yet generated is reported as not yet generated (distinct from an extracted empty value).',
    parameters: {
      type: 'object',
      properties: {
        reviewId: { type: 'string', description: 'The tabular review id. Positions COL:N / ROW:N are 0-based indices in that review snapshot.' },
        drop_refs: {
          type: 'array', maxItems: MAX_CITATIONS, items: { type: 'integer', minimum: 1 },
          description: 'Previously recorded refs to remove before recording the supplied citations.',
        },
        citations: {
          type: 'array', maxItems: MAX_CITATIONS,
          description: 'One entry per citation marker, in the order the markers first appear in the answer.',
          items: {
            type: 'object',
            properties: {
              ref: REF_PROPERTY,
              row_id: { type: 'string', description: 'Stable matrix row id (preferred identity).' },
              column_id: { type: 'string', description: 'Stable matrix column id (preferred identity).' },
              col_index: { type: 'integer', minimum: 0, description: 'Legacy snapshot index: the N of COL:N (only when row_id/column_id omitted).' },
              row_index: { type: 'integer', minimum: 0, description: 'Legacy snapshot index: the N of ROW:N (only when row_id/column_id omitted).' },
              quote: { type: 'string', description: "Exact verbatim text from the cell's summary, as returned for that cell." },
            },
            required: ['ref', 'quote'],
          },
        },
      },
      required: ['reviewId', 'citations'],
    },
  },
}

const asRecord = raw => (raw && typeof raw === 'object' ? raw : {})
const entryRef = raw => {
  const ref = asRecord(raw).ref
  return typeof ref === 'number' && Number.isSafeInteger(ref) ? ref : null
}
const isIndex = value => typeof value === 'number' && Number.isInteger(value) && value >= 0

export function cellIsGenerated(cell) {
  const status = String(cell?.status ?? '')
  if (status === 'done' || status === 'completed') return true
  if (status === 'queued' || status === 'pending' || status === 'generating' || status === 'error') return false
  return String(cell?.content ?? '').trim() !== ''
}

function defaultParseCellContent(raw) {
  if (!raw) return null
  if (typeof raw === 'object') return raw
  try {
    const parsed = JSON.parse(String(raw))
    return parsed && typeof parsed === 'object' ? parsed : { summary: String(raw) }
  } catch {
    return { summary: String(raw), flag: 'grey', reasoning: '' }
  }
}

/** 从 reviewDetail 结果构造引用 store（行列按稳定 (row_id, column_id) 身份）。 */
export function buildCitationStore(detail, parseContent = null, options = {}) {
  const parse = typeof parseContent === 'function' ? parseContent : defaultParseCellContent
  const columns = [...(detail?.columns ?? [])]
    .sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0) || String(a.id).localeCompare(String(b.id)))
    .map((col, position) => ({ ...col, position }))
  const rows = [...(detail?.rows ?? [])]
    .sort((a, b) => (Number(a.sortIndex) || 0) - (Number(b.sortIndex) || 0) || String(a.id).localeCompare(String(b.id)))
    .map((row, position) => ({ ...row, position, filename: row.label ?? row.id }))
  const cells = new Map()
  for (const cell of detail?.cells ?? []) {
    const parsed = parse(cell.content) ?? {}
    const generated = cellIsGenerated(cell)
    const summary = typeof parsed.summary === 'string' ? parsed.summary : ''
    cells.set(`${cell.rowId}:${cell.columnId}`, {
      ...cell,
      summary: generated ? summary : '',
      flag: parsed.flag,
      reasoning: typeof parsed.reasoning === 'string' ? parsed.reasoning : '',
      generated,
      not_yet_generated: !generated && cell.status !== 'error',
      error_text: cell.status === 'error' ? (summary || String(cell.content ?? '').trim() || parsed.error || 'error') : '',
    })
  }
  return {
    reviewId: detail?.review?.id ?? '', revision: detail?.review?.revision ?? 0,
    columns, rows, documents: rows, cells,
    readCells: options.readCells instanceof Set ? options.readCells : null,
  }
}

/** 解析一条引用项的格身份（稳定 id 优先，兼容 0-based 快照索引）。 */
export function resolveCellTarget(raw, store) {
  const entry = asRecord(raw), ref = entryRef(raw)
  let column = null, row = null, colIndex = -1, rowIndex = -1
  if (typeof entry.column_id === 'string' && typeof entry.row_id === 'string') {
    column = store.columns.find(item => item.id === entry.column_id) ?? null
    row = store.rows.find(item => item.id === entry.row_id) ?? null
    colIndex = column ? column.position : -1
    rowIndex = row ? row.position : -1
    if (!column || !row) {
      return { ok: false, ref, code: 'out_of_range', col_index: colIndex, row_index: rowIndex, column, row, error: `ROW:${String(entry.row_id)} COL:${String(entry.column_id)} is not a cell of this review.` }
    }
  } else if (isIndex(entry.col_index) && isIndex(entry.row_index)) {
    colIndex = entry.col_index; rowIndex = entry.row_index
    column = store.columns[colIndex] ?? null; row = store.rows[rowIndex] ?? null
    if (!column || !row) {
      return { ok: false, ref, code: 'out_of_range', col_index: colIndex, row_index: rowIndex, column, row, error: `COL:${colIndex} ROW:${rowIndex} is not a cell of this review.` }
    }
  } else {
    return { ok: false, ref, code: 'invalid_entry', col_index: -1, row_index: -1, column: null, row: null, error: 'Each entry needs row_id and column_id (or col_index and row_index).' }
  }
  const key = `${row.id}:${column.id}`
  return { ok: true, ref, code: null, col_index: colIndex, row_index: rowIndex, column, row, key, cell: store.cells.get(key) ?? null }
}

function sourceTypeOf(name) {
  const lower = String(name ?? '').toLowerCase()
  if (lower.endsWith('.docx') || lower.endsWith('.doc')) return 'docx'
  if (lower.endsWith('.pdf')) return 'pdf'
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) return 'spreadsheet'
  return 'tabular'
}

function buildTabularCitation(store, raw) {
  const entry = asRecord(raw), ref = entryRef(raw), quote = entry.quote
  if (ref === null || ref < 1 || typeof quote !== 'string' || !quote.trim()) {
    return { ref, code: 'invalid_entry', error: 'Each entry needs a positive integer ref, a cell identity (row_id/column_id or col_index/row_index), and a non-empty quote.' }
  }
  const target = resolveCellTarget(raw, store)
  if (!target.ok) return { ref, code: target.code, error: target.error }
  const { column, row, cell, col_index: col, row_index: rowPos, key } = target
  if (cell === null) return { ref, code: 'out_of_range', error: `COL:${col} ROW:${rowPos} is not a cell of this review.` }
  if (store.readCells instanceof Set && !store.readCells.has(key)) return { ref, code: 'not_read', error: `Read COL:${col} ROW:${rowPos} with read_table_cells before citing it.` }
  if (cell.not_yet_generated) return { ref, code: 'not_yet_generated', error: `COL:${col} ROW:${rowPos} is not yet generated.` }
  if (cell.status === 'error') return { ref, code: 'cell_error', error: `COL:${col} ROW:${rowPos} failed to generate (${cell.error_text || 'error'}).` }
  if (!cell.summary) return { ref, code: 'cell_empty', error: `COL:${col} ROW:${rowPos} is empty (the generated cell has no extracted value).` }
  return {
    citation: {
      type: 'tabular_citation', ref, col_index: col, row_index: rowPos, col_name: column.name,
      doc_name: row.label ?? row.filename ?? row.id, row_id: row.id, column_id: column.id,
      cell_id: cell.id ?? null, cell_revision: cell.generation ?? 0, source_revision: cell.sourceRevision ?? 0,
      review_id: store.reviewId, review_revision: store.revision,
      quote, model_quote: quote, source_excerpt: cell.summary,
    },
  }
}

async function verifyTabularCitations(store, options, built, ctx = {}) {
  const pairs = built.map(c => ({
    ref: c.ref, model_quote: c.quote, source_excerpt: store.cells.get(`${c.row_id}:${c.column_id}`)?.summary ?? '',
  }))
  const verification = await verifyQuoteBack(pairs, { ...options, ...ctx })
  const byRef = new Map(verification.results.map(item => [item.ref, item]))
  const notFound = []
  const citations = built.map(citation => {
    const verdict = byRef.get(citation.ref) ?? {
      ref: citation.ref, verified: false, status: 'not_found', code: 'not_found',
      model_quote: citation.quote, matched_excerpt: null, reason: '回验未返回结果',
    }
    if (!verdict.verified) notFound.push({ ref: citation.ref, quote: echoQuote(citation.quote), code: 'not_found' })
    return {
      ...citation, verified: verdict.verified === true,
      verification: verdict.status === 'verified' ? 'verified' : 'not_found',
      code: verdict.verified ? undefined : 'not_found',
      model_quote: citation.quote, matched_excerpt: verdict.verified ? verdict.matched_excerpt : null,
      match_reason: verdict.reason ?? '',
    }
  })
  return { citations, notFound }
}

/** Citations of a tabular review's cells, checked against what was read. */
export function tabularCitations(store, options = {}) {
  return {
    tool: CITE_TABLE_CELLS_TOOL,
    entryShape: 'ref, row_id (or col_index), column_id (or row_index), and quote',
    build: raw => buildTabularCitation(store, raw),
    verify: (built, ctx = {}) => verifyTabularCitations(store, options, built, ctx),
    sourceOf(citation) {
      const name = String(citation.doc_name ?? '')
      return { name, type: sourceTypeOf(name), ref: citation.ref, row_id: citation.row_id ?? null, row_index: citation.row_index ?? null }
    },
  }
}
