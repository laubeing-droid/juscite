// Citation recorder, unrecorded marker detector, and legacy <CITATIONS> tail block parser.
import { nowIso } from '../shared/utils.js'

export const MAX_CITATIONS = 50
export const CITE_TABLE_CELLS_TOOL_NAME = 'cite_table_cells'

const asRecord = raw => (raw && typeof raw === 'object' ? raw : {})
const entryRef = raw => {
  const ref = asRecord(raw).ref
  return typeof ref === 'number' && Number.isSafeInteger(ref) ? ref : null
}
const isIndex = value => typeof value === 'number' && Number.isInteger(value) && value >= 0

function uniqueSources(citations, sourceOf) {
  const byKey = new Map()
  for (const citation of citations) {
    const key = JSON.stringify(['row', citation.row_id ?? citation.row_index])
    if (!byKey.has(key)) byKey.set(key, sourceOf(citation))
  }
  return [...byKey.values()]
}

function collectCitationEntries(entries, drop, byRef, kind) {
  const rejected = [], built = new Map(), refsAfterCall = new Set(byRef.keys())
  for (const ref of drop) refsAfterCall.delete(ref)
  for (const raw of entries) {
    const result = kind.build(raw)
    if ('error' in result) { rejected.push({ ref: result.ref ?? null, code: result.code ?? 'invalid_entry', error: result.error }); continue }
    const { ref } = result.citation
    if (built.has(ref)) {
      rejected.push({ ref, code: 'duplicate_ref', error: `Ref ${ref} is already used by another entry in this call. Give every quote its own ref.` })
      continue
    }
    if (!refsAfterCall.has(ref) && refsAfterCall.size >= MAX_CITATIONS) {
      rejected.push({ ref, code: 'too_many_citations', error: `An answer can cite at most ${MAX_CITATIONS} entries.` })
      continue
    }
    refsAfterCall.add(ref)
    built.set(ref, result.citation)
  }
  return { rejected, built }
}

function buildRecorderNotes(notFound, rejected, gapless) {
  const notes = []
  if (notFound.length) {
    notes.push('Some quotes were not found verbatim in their cell summary (code not_found). Call cite_table_cells again with the same ref and a quote copied exactly from the cell summary, or drop the claim and remove its ref with drop_refs. The wrong quote was NOT replaced automatically.')
  }
  if (rejected.length) notes.push('Rejected entries were not recorded; correct and resend them.')
  if (!gapless) notes.push('Recorded refs have gaps. Number markers 1 through N in first-appearance order.')
  notes.push('Then write the answer with an inline [N] marker for each recorded ref, where the claim it supports appears. Do not list the citations or quotes in the answer.')
  return notes.join(' ')
}

async function recordCitationsOp(state, input, ctx = {}) {
  const { kind, byRef, history } = state
  const args = asRecord(input)
  const entries = args.citations, drop = args.drop_refs ?? []
  if (!Array.isArray(entries) || !Array.isArray(drop) || drop.length > MAX_CITATIONS ||
    !drop.every(ref => Number.isSafeInteger(ref) && ref > 0) || (entries.length === 0 && drop.length === 0)) {
    const error = `Pass a non-empty citations array: one entry per [N] marker, each with ${kind.entryShape}, or citations: [] with positive integer drop_refs (up to ${MAX_CITATIONS}).`
    return {
      content: JSON.stringify({ error }),
      event: { type: 'citations_recorded', refs: [], sources: [], quotes_not_found: 0, rejected: 0 },
      recorded_refs: [...byRef.keys()].sort((a, b) => a - b),
      removed_refs: [], quotes_not_found: [],
      rejected: [{ ref: null, code: 'invalid_request', error }],
      committed: [], citations: [...byRef.values()].sort((a, b) => a.ref - b.ref), history: [...history],
    }
  }
  const { rejected, built } = collectCitationEntries(entries, drop, byRef, kind)
  const { citations: verified, notFound } = await kind.verify([...built.values()], ctx)
  const removed = []
  for (const ref of drop) {
    if (byRef.delete(ref) && !built.has(ref)) { removed.push(ref); history.push({ action: 'drop', ref, at: nowIso() }) }
  }
  for (const citation of verified) {
    history.push(byRef.has(citation.ref)
      ? { action: 'replace', ref: citation.ref, previous: byRef.get(citation.ref), next: citation, at: nowIso() }
      : { action: 'set', ref: citation.ref, next: citation, at: nowIso() })
    byRef.set(citation.ref, citation)
  }
  const refs = [...byRef.keys()].sort((a, b) => a - b)
  const thisCall = [...verified].sort((a, b) => a.ref - b.ref)
  return {
    content: JSON.stringify({
      recorded_refs: refs,
      ...(notFound.length ? { quotes_not_found: notFound } : {}),
      ...(rejected.length ? { rejected } : {}),
      next: buildRecorderNotes(notFound, rejected, refs.every((ref, i) => ref === i + 1)),
    }),
    event: {
      type: 'citations_recorded', refs: [...new Set(thisCall.map(c => c.ref))],
      ...(removed.length ? { removed_refs: removed } : {}),
      sources: uniqueSources(thisCall, kind.sourceOf), quotes_not_found: notFound.length, rejected: rejected.length,
    },
    recorded_refs: refs, removed_refs: removed, quotes_not_found: notFound, rejected,
    committed: thisCall, citations: [...byRef.values()].sort((a, b) => a.ref - b.ref), history: [...history],
  }
}

/** Collects one answer's citations from its cite_table_cells calls. */
export function createCitationRecorder(kind, options = {}) {
  const byRef = new Map(), history = []
  const state = { kind, byRef, history }
  return {
    tool: kind.tool,
    record: (input, ctx = {}) => recordCitationsOp(state, input, ctx),
    citations: () => [...byRef.values()].sort((a, b) => a.ref - b.ref),
    history: () => [...history],
    reset() { byRef.clear(); history.length = 0 },
    ...(options && options.exposeStore ? { store: options.store } : {}),
  }
}

const CITATION_MARKER = /\[(\d+(?:,\s*\d+)*)\]/g

export function unrecordedMarkerRefs(answer, recorded) {
  const known = new Set(recorded), missing = new Set()
  for (const [, refs] of String(answer ?? '').matchAll(CITATION_MARKER)) {
    for (const ref of refs.split(',').map(Number)) {
      if (ref >= 1 && ref <= MAX_CITATIONS && !known.has(ref)) missing.add(ref)
    }
  }
  return [...missing].sort((a, b) => a - b)
}

export function unrecordedMarkersNotice(refs) {
  const markers = refs.map(ref => `[${ref}]`).join(', '), one = refs.length === 1
  return `Note: your answer contains ${markers}, which ${one ? 'looks like a citation marker' : 'look like citation markers'}, but no citation was recorded for ${one ? 'it' : 'them'}. If ${one ? 'it is a citation' : 'any of them are citations'}, record ${one ? 'it' : 'those'} with ${CITE_TABLE_CELLS_TOOL_NAME} under the same ref, quoting the passage that supports the claim. If ${one ? 'it is' : 'they are'} part of the text for another reason, such as a quote, a paragraph reference or a footnote, no action is needed.`
}

const TABULAR_CITATIONS_BLOCK_RE = /<CITATIONS>\s*([\s\S]*?)\s*<\/CITATIONS>/

function parseLegacyCitationItem(entry, index, store, readCells, seen) {
  const record = asRecord(entry), ref = entryRef(record)
  const { col_index: col, row_index: row, quote } = record
  if (ref === null || ref < 1 || !isIndex(col) || !isIndex(row) || typeof quote !== 'string' || !quote.trim()) {
    return { rejected: { index, ref, code: 'invalid_entry', error: `第 ${index + 1} 条引用缺少有效的 ref/col_index/row_index/quote` } }
  }
  if (seen.has(ref)) return { rejected: { index, ref, code: 'duplicate_ref', error: `ref ${ref} 重复（保留首次出现项）` } }
  if (!store) {
    seen.add(ref)
    return { citation: { type: 'tabular_citation', legacy_tail: true, ref, col_index: col, row_index: row, quote: quote.trim(), model_quote: quote.trim() } }
  }
  const column = store.columns[col], rowObj = store.rows[row]
  if (!column || !rowObj) return { rejected: { index, ref, code: 'out_of_range', error: `COL:${col} ROW:${row} 越界` } }
  const key = `${rowObj.id}:${column.id}`
  if (readCells instanceof Set && !readCells.has(key)) return { rejected: { index, ref, code: 'not_read', error: `COL:${col} ROW:${row} 未读格，拒绝引用` } }
  const cell = store.cells.get(key)
  if (!cell) return { rejected: { index, ref, code: 'out_of_range', error: `COL:${col} ROW:${row} 不是本矩阵的格` } }
  seen.add(ref)
  return {
    citation: {
      type: 'tabular_citation', legacy_tail: true, ref, col_index: col, row_index: row,
      col_name: column.name, doc_name: rowObj.label ?? rowObj.filename ?? rowObj.id,
      row_id: rowObj.id, column_id: column.id, cell_id: cell.id ?? null,
      cell_revision: cell.generation ?? 0, source_revision: cell.sourceRevision ?? 0,
      review_id: store.reviewId, review_revision: store.revision,
      quote: quote.trim(), model_quote: quote.trim(),
    },
  }
}

/** 解析旧 <CITATIONS> 尾块：[{ref, col_index, row_index, quote}]。 */
export function parseTabularCitations(text, store = null, options = {}) {
  const match = String(text ?? '').match(TABULAR_CITATIONS_BLOCK_RE)
  if (!match) return { block_found: false, citations: [], rejected: [] }
  let raw
  try { raw = JSON.parse(match[1]) } catch (error) {
    return { block_found: true, citations: [], rejected: [{ index: null, ref: null, code: 'bad_tail_block', error: `CITATIONS 尾块不是合法 JSON：${error?.message ?? error}` }] }
  }
  if (!Array.isArray(raw)) {
    return { block_found: true, citations: [], rejected: [{ index: null, ref: null, code: 'bad_tail_block', error: 'CITATIONS 尾块必须是数组' }] }
  }
  const citations = [], rejected = [], seen = new Set()
  const readCells = options.readCells ?? (store?.readCells instanceof Set ? store.readCells : null)
  raw.forEach((entry, index) => {
    const res = parseLegacyCitationItem(entry, index, store, readCells, seen)
    if (res.rejected) rejected.push(res.rejected)
    else citations.push(res.citation)
  })
  return { block_found: true, citations, rejected }
}
