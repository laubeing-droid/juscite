// 来源登记（P06-W51 / A0057；细目见 plugins/dsh-engine/PROVENANCE.md 本包节）：
// - mike backend/src/modules/chat/engine/citeSources.ts（MIT，20261206_克隆）：
//   CITE_TABLE_CELLS_TOOL 形状、tabularCitations 的 build/verify/sourceOf 闭包、
//   createCitationRecorder（ref 去重/MAX_CITATIONS 上限/未找到提示/gap 提示/
//   uniqueSources/unrecordedMarkerRefs）；本文件去 TypeScript 类型改写为 ESM。
// - review-anchor backend/src/routes/tabular.ts:910-945（AGPL-3.0）：旧 <CITATIONS>
//   尾块 parseTabularCitations 仅作存量兼容面；按本包验收补坏尾块/越界/
//   重复 ref/未读格的具名拒绝且保留其余合法引用。
// 本仓适配：行列读取按矩阵 (row_id, column_id) 稳定身份（col_index/row_index 仅作
// 当次快照索引）；逐字回核经现 MCP 桥调 flow 已注册 quote_back_verify
// （toolId=juscite-dsh/quote_back_verify），不复制第二验证器；model_quote 与
// matched_excerpt 分开保存，绝不自动替换错引文；找不到匹配具名 not_found 不高亮。

export const MAX_CITATIONS = 50
export const CITE_TABLE_CELLS_TOOL_NAME = 'cite_table_cells'
const MAX_ECHOED_QUOTE_CHARS = 160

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
          type: 'array',
          maxItems: MAX_CITATIONS,
          items: { type: 'integer', minimum: 1 },
          description: 'Previously recorded refs to remove before recording the supplied citations.',
        },
        citations: {
          type: 'array',
          maxItems: MAX_CITATIONS,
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

const PUNCT_FOLD = new Map([
  ['，', ','], ['、', ','], ['。', '.'], ['；', ';'], ['：', ':'],
  ['（', '('], ['）', ')'], ['！', '!'], ['？', '?'],
  ['《', '<'], ['》', '>'], ['【', '['], ['】', ']'], ['〔', '['], ['〕', ']'],
  ['「', '"'], ['」', '"'], ['『', '"'], ['』', '"'], ['“', '"'], ['”', '"'], ['‘', "'"], ['’', "'"],
  ['－', '-'], ['～', '~'], ['　', ''],
])

function foldChar(ch) {
  if (PUNCT_FOLD.has(ch)) return PUNCT_FOLD.get(ch)
  const code = ch.codePointAt(0)
  if (code >= 0xff01 && code <= 0xff5e) return String.fromCharCode(code - 0xfee0)
  return ch
}

/** 与 flow quote-back 同口径归一：全半角/中文标点折算后剔空白（仅用于定位，不改原值）。 */
export function normalizeQuoteText(text) {
  let out = ''
  for (const ch of String(text ?? '')) {
    const c = foldChar(ch)
    if (/\s/u.test(c) || c === '') continue
    out += c
  }
  return out
}

function normalizeWithMap(text) {
  let norm = ''
  const map = []
  let index = 0
  for (const ch of String(text ?? '')) {
    const c = foldChar(ch)
    if (!(/\s/u.test(c) || c === '')) {
      norm += c
      map.push(index)
    }
    index += ch.length
  }
  return { norm, map }
}

/**
 * 从格 summary 原文取逐字匹配摘录：先直接子串；否则归一定位后映射回原文切片。
 * 找不到返回 null（错引文不自动修成真引文）。
 */
export function matchedExcerptOf(sourceText, quote) {
  const source = String(sourceText ?? '')
  const rawQuote = String(quote ?? '')
  if (!rawQuote.trim()) return null
  const direct = source.indexOf(rawQuote)
  if (direct >= 0) return source.slice(direct, direct + rawQuote.length)
  const trimmed = rawQuote.trim()
  const trimmedAt = source.indexOf(trimmed)
  if (trimmedAt >= 0) return source.slice(trimmedAt, trimmedAt + trimmed.length)
  const { norm, map } = normalizeWithMap(source)
  const nq = normalizeQuoteText(rawQuote)
  if (!nq) return null
  const at = norm.indexOf(nq)
  if (at < 0) return null
  const last = at + nq.length - 1
  return source.slice(map[at], map[last] + 1)
}

function citationError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

export function echoQuote(quote) {
  const value = String(quote ?? '')
  return value.length > MAX_ECHOED_QUOTE_CHARS ? `${value.slice(0, MAX_ECHOED_QUOTE_CHARS)}…` : value
}

function entryRef(raw) {
  const ref = asRecord(raw).ref
  return typeof ref === 'number' && Number.isSafeInteger(ref) ? ref : null
}
function asRecord(raw) {
  return raw && typeof raw === 'object' ? raw : {}
}
const isIndex = value => typeof value === 'number' && Number.isInteger(value) && value >= 0

export function cellIsGenerated(cell) {
  const status = String(cell?.status ?? '')
  if (status === 'done' || status === 'completed') return true
  if (status === 'queued' || status === 'pending' || status === 'generating' || status === 'error') return false
  return String(cell?.content ?? '').trim() !== ''
}

/**
 * 从 reviewDetail 结果构造引用 store（行列按稳定 (row_id, column_id) 身份；
 * columns/rows 排序后位置即当次快照 COL:N / ROW:N）。
 * options.readCells 如传 Set(`${rowId}:${columnId}`) 则未读格具名拒绝。
 */
export function buildCitationStore(detail, parseContent = null, options = {}) {
  const parse = typeof parseContent === 'function' ? parseContent : (raw => {
    if (!raw) return null
    if (typeof raw === 'object') return raw
    try { const parsed = JSON.parse(String(raw)); return parsed && typeof parsed === 'object' ? parsed : { summary: String(raw) } } catch { return { summary: String(raw), flag: 'grey', reasoning: '' } }
  })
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
    reviewId: detail?.review?.id ?? '',
    revision: detail?.review?.revision ?? 0,
    columns,
    rows,
    documents: rows,
    cells,
    readCells: options.readCells instanceof Set ? options.readCells : null,
  }
}

/** 解析一条引用项的格身份（稳定 id 优先，兼容 0-based 快照索引）。 */
export function resolveCellTarget(raw, store) {
  const entry = asRecord(raw)
  const ref = entryRef(raw)
  let column = null
  let row = null
  let colIndex = -1
  let rowIndex = -1
  if (typeof entry.column_id === 'string' && typeof entry.row_id === 'string') {
    column = store.columns.find(item => item.id === entry.column_id) ?? null
    row = store.rows.find(item => item.id === entry.row_id) ?? null
    colIndex = column ? column.position : -1
    rowIndex = row ? row.position : -1
    if (!column || !row) {
      return { ok: false, ref, code: 'out_of_range', col_index: colIndex, row_index: rowIndex, column, row, error: `ROW:${String(entry.row_id)} COL:${String(entry.column_id)} is not a cell of this review.` }
    }
  } else if (isIndex(entry.col_index) && isIndex(entry.row_index)) {
    colIndex = entry.col_index
    rowIndex = entry.row_index
    column = store.columns[colIndex] ?? null
    row = store.rows[rowIndex] ?? null
    if (!column || !row) {
      return { ok: false, ref, code: 'out_of_range', col_index: colIndex, row_index: rowIndex, column, row, error: `COL:${colIndex} ROW:${rowIndex} is not a cell of this review.` }
    }
  } else {
    return { ok: false, ref, code: 'invalid_entry', col_index: -1, row_index: -1, column: null, row: null, error: 'Each entry needs row_id and column_id (or col_index and row_index).' }
  }
  const key = `${row.id}:${column.id}`
  const cell = store.cells.get(key) ?? null
  return { ok: true, ref, code: null, col_index: colIndex, row_index: rowIndex, column, row, key, cell }
}

/** Citations of a tabular review's cells, checked against what was read. */
export function tabularCitations(store, options = {}) {
  return {
    tool: CITE_TABLE_CELLS_TOOL,
    entryShape: 'ref, row_id (or col_index), column_id (or row_index), and quote',
    build(raw) {
      const entry = asRecord(raw)
      const ref = entryRef(raw)
      const quote = entry.quote
      if (ref === null || ref < 1 || typeof quote !== 'string' || !quote.trim()) {
        return {
          ref,
          code: 'invalid_entry',
          error: 'Each entry needs a positive integer ref, a cell identity (row_id/column_id or col_index/row_index), and a non-empty quote.',
        }
      }
      const target = resolveCellTarget(raw, store)
      if (!target.ok) return { ref, code: target.code, error: target.error }
      const { column, row, cell, col_index: col, row_index: rowPos, key } = target
      if (cell === null) {
        return { ref, code: 'out_of_range', error: `COL:${col} ROW:${rowPos} is not a cell of this review.` }
      }
      if (store.readCells instanceof Set && !store.readCells.has(key)) {
        return { ref, code: 'not_read', error: `Read COL:${col} ROW:${rowPos} with read_table_cells before citing it.` }
      }
      if (cell.not_yet_generated) {
        return { ref, code: 'not_yet_generated', error: `COL:${col} ROW:${rowPos} is not yet generated.` }
      }
      if (cell.status === 'error') {
        return { ref, code: 'cell_error', error: `COL:${col} ROW:${rowPos} failed to generate (${cell.error_text || 'error'}).` }
      }
      if (!cell.summary) {
        return { ref, code: 'cell_empty', error: `COL:${col} ROW:${rowPos} is empty (the generated cell has no extracted value).` }
      }
      return {
        citation: {
          type: 'tabular_citation',
          ref,
          col_index: col,
          row_index: rowPos,
          col_name: column.name,
          doc_name: row.label ?? row.filename ?? row.id,
          row_id: row.id,
          column_id: column.id,
          cell_id: cell.id ?? null,
          cell_revision: cell.generation ?? 0,
          source_revision: cell.sourceRevision ?? 0,
          review_id: store.reviewId,
          review_revision: store.revision,
          quote,
          model_quote: quote,
          source_excerpt: cell.summary,
        },
      }
    },
    async verify(built, ctx = {}) {
      const summaryByRef = new Map()
      for (const citation of built) {
        const cell = store.cells.get(`${citation.row_id}:${citation.column_id}`)
        summaryByRef.set(citation.ref, cell?.summary ?? '')
      }
      const pairs = built.map(citation => ({
        ref: citation.ref,
        model_quote: citation.quote,
        source_excerpt: summaryByRef.get(citation.ref) ?? '',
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
          ...citation,
          verified: verdict.verified === true,
          verification: verdict.status === 'verified' ? 'verified' : 'not_found',
          code: verdict.verified ? undefined : 'not_found',
          model_quote: citation.quote,
          matched_excerpt: verdict.verified ? verdict.matched_excerpt : null,
          match_reason: verdict.reason ?? '',
        }
      })
      return { citations, notFound }
    },
    sourceOf(citation) {
      const name = String(citation.doc_name ?? '')
      return { name, type: sourceTypeOf(name), ref: citation.ref, row_id: citation.row_id ?? null, row_index: citation.row_index ?? null }
    },
  }
}

/**
 * 逐字引文回验：pairs=[{ref, model_quote, source_excerpt}] → {results, counts}。
 * 经 options.callTool(entries) 调 flow quote_back_verify（value=model_quote，
 * quote=source_excerpt：pass 当且仅当模型引文归一后是格 summary 的子串）；
 * 缺省 callTool 走 MCP 桥 POST /v1/runtime/mcp/call toolId=juscite-dsh/quote_back_verify。
 * pass → matched_excerpt=格 summary 中的逐字切片；mismatch/fabricated → 具名 not_found，
 * matched_excerpt=null；不修改 model_quote。
 */
export async function verifyQuoteBack(pairs, options = {}) {
  const list = Array.isArray(pairs) ? pairs : []
  const results = []
  const counts = { verified: 0, not_found: 0 }
  if (!list.length) return { results, counts }
  const sendable = []
  for (const pair of list) {
    const modelQuote = String(pair?.model_quote ?? '')
    if (!modelQuote.trim()) {
      results.push({ ref: pair?.ref ?? null, verified: false, status: 'not_found', code: 'not_found', model_quote: modelQuote, matched_excerpt: null, reason: '模型引文为空，按未找到处理（不自动替换）' })
      counts.not_found += 1
    } else {
      sendable.push({ ref: pair.ref, model_quote: modelQuote, source_excerpt: String(pair?.source_excerpt ?? '') })
    }
  }
  if (sendable.length) {
    const callTool = typeof options.callTool === 'function' ? options.callTool : createMcpQuoteBackCaller(options)
    const entries = sendable.map(item => ({ value: item.model_quote, quote: item.source_excerpt, ref: item.ref }))
    const reply = await callTool(entries)
    const parsed = unwrapToolResult(reply)
    if (!parsed || !Array.isArray(parsed.results)) {
      throw citationError('quote_back_verify_invalid_response', 'quote_back_verify 返回不可解析（缺 results 数组）')
    }
    const byRef = new Map()
    if (parsed.results.every(item => item && item.ref !== undefined)) {
      for (const item of parsed.results) byRef.set(item.ref, item)
    }
    sendable.forEach((pair, index) => {
      const raw = byRef.get(pair.ref) ?? parsed.results[index] ?? null
      const pass = raw?.verdict === 'pass'
      if (pass) {
        const excerpt = matchedExcerptOf(pair.source_excerpt, pair.model_quote)
        if (excerpt !== null) {
          results.push({ ref: pair.ref, verified: true, status: 'verified', code: null, model_quote: pair.model_quote, matched_excerpt: excerpt, reason: raw?.reason ?? '' })
          counts.verified += 1
          return
        }
      }
      results.push({
        ref: pair.ref, verified: false, status: 'not_found', code: 'not_found',
        model_quote: pair.model_quote, matched_excerpt: null,
        reason: raw?.reason ?? '引文未在格内逐字找到（不自动替换）',
      })
      counts.not_found += 1
    })
  }
  results.sort((a, b) => (a.ref ?? 0) - (b.ref ?? 0))
  return { results, counts }
}

function unwrapToolResult(reply) {
  if (!reply || typeof reply !== 'object') return null
  if (Array.isArray(reply.results)) return reply
  const inner = reply.result ?? reply
  if (Array.isArray(inner?.results)) return inner
  if (Array.isArray(inner?.structuredContent?.results)) return inner.structuredContent
  if (Array.isArray(inner?.content)) {
    const text = inner.content.find(part => part?.type === 'text')?.text
    if (typeof text === 'string') {
      try { const parsed = JSON.parse(text); if (Array.isArray(parsed?.results)) return parsed } catch { /* fallthrough */ }
    }
  }
  return null
}

/** MCP 桥默认调用器：POST /v1/runtime/mcp/call toolId=juscite-dsh/quote_back_verify。 */
export function createMcpQuoteBackCaller(options = {}) {
  return async entries => {
    const base = options.runtimeUrl || process.env.JUSCITE_RUNTIME_URL || ''
    if (!base) throw citationError('quote_back_verify_unavailable', '本机 runtime 接口未接通（JUSCITE_RUNTIME_URL 缺失），无法回验引文')
    let url
    try { url = new URL('/v1/runtime/mcp/call', base) } catch { throw citationError('quote_back_verify_unavailable', 'runtime 地址无效，无法回验引文') }
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw citationError('quote_back_verify_unavailable', '逐字回验仅允许本机 127.0.0.1')
    if (!options.threadId) throw citationError('quote_back_verify_unavailable', '缺少线程上下文（threadId），无法回验引文')
    const headers = { 'content-type': 'application/json' }
    const cookie = new Headers(options.requestHeaders || undefined).get('cookie')
    if (cookie) headers.cookie = cookie
    if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
    const response = await fetch(url, {
      method: 'POST',
      headers,
      signal: options.signal ?? undefined,
      redirect: 'error',
      body: JSON.stringify({
        toolId: 'juscite-dsh/quote_back_verify',
        threadId: options.threadId,
        ...(options.turnId ? { turnId: options.turnId } : {}),
        ...(options.callId ? { callId: options.callId } : {}),
        arguments: { entries },
      }),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok) {
      const detail = typeof body?.error === 'string' ? body.error : body?.error?.message || body?.message || `HTTP ${response.status}`
      throw citationError('quote_back_verify_unavailable', `quote_back_verify 调用失败：${detail}`)
    }
    if (body?.isError || body?.result?.isError) {
      throw citationError('quote_back_verify_unavailable', 'quote_back_verify 返回错误，不能按已核验放行')
    }
    return body
  }
}

function sourceTypeOf(name) {
  const lower = String(name ?? '').toLowerCase()
  if (lower.endsWith('.docx') || lower.endsWith('.doc')) return 'docx'
  if (lower.endsWith('.pdf')) return 'pdf'
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) return 'spreadsheet'
  return 'tabular'
}

/** Each source once, under its lowest ref (citations come in ref order). */
function uniqueSources(citations, sourceOf) {
  const byKey = new Map()
  for (const citation of citations) {
    const source = sourceOf(citation)
    const key = JSON.stringify(['row', citation.row_id ?? citation.row_index])
    if (!byKey.has(key)) byKey.set(key, source)
  }
  return [...byKey.values()]
}

/**
 * Collects one answer's citations from its cite_table_cells calls. Each call is
 * verified as it arrives, and keeps a history of corrections/drops.
 */
export function createCitationRecorder(kind, options = {}) {
  const byRef = new Map()
  const history = []

  const record = async (input, ctx = {}) => {
    const args = input && typeof input === 'object' ? input : {}
    const entries = args.citations
    const drop = args.drop_refs ?? []
    if (
      !Array.isArray(entries) ||
      !Array.isArray(drop) ||
      drop.length > MAX_CITATIONS ||
      !drop.every(ref => Number.isSafeInteger(ref) && ref > 0) ||
      (entries.length === 0 && drop.length === 0)
    ) {
      const error = `Pass a non-empty citations array: one entry per [N] marker, each with ${kind.entryShape}, or citations: [] with positive integer drop_refs (up to ${MAX_CITATIONS}).`
      return {
        content: JSON.stringify({ error }),
        event: { type: 'citations_recorded', refs: [], sources: [], quotes_not_found: 0, rejected: 0 },
        recorded_refs: [...byRef.keys()].sort((a, b) => a - b),
        removed_refs: [],
        quotes_not_found: [],
        rejected: [{ ref: null, code: 'invalid_request', error }],
        committed: [],
        citations: [...byRef.values()].sort((a, b) => a.ref - b.ref),
        history: [...history],
      }
    }

    const rejected = []
    const built = new Map()
    const refsAfterCall = new Set(byRef.keys())
    for (const ref of drop) refsAfterCall.delete(ref)
    for (const raw of entries) {
      const result = kind.build(raw)
      if ('error' in result) {
        rejected.push({ ref: result.ref ?? null, code: result.code ?? 'invalid_entry', error: result.error })
        continue
      }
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

    const { citations: verified, notFound } = await kind.verify([...built.values()], ctx)
    const removed = []
    for (const ref of drop) {
      if (byRef.delete(ref) && !built.has(ref)) {
        removed.push(ref)
        history.push({ action: 'drop', ref, at: new Date().toISOString() })
      }
    }
    for (const citation of verified) {
      if (byRef.has(citation.ref)) history.push({ action: 'replace', ref: citation.ref, previous: byRef.get(citation.ref), next: citation, at: new Date().toISOString() })
      else history.push({ action: 'set', ref: citation.ref, next: citation, at: new Date().toISOString() })
      byRef.set(citation.ref, citation)
    }

    const refs = [...byRef.keys()].sort((a, b) => a - b)
    const gapless = refs.every((ref, index) => ref === index + 1)
    const notes = []
    if (notFound.length) {
      notes.push('Some quotes were not found verbatim in their cell summary (code not_found). Call cite_table_cells again with the same ref and a quote copied exactly from the cell summary, or drop the claim and remove its ref with drop_refs. The wrong quote was NOT replaced automatically.')
    }
    if (rejected.length) {
      notes.push('Rejected entries were not recorded; correct and resend them.')
    }
    if (!gapless) {
      notes.push('Recorded refs have gaps. Number markers 1 through N in first-appearance order.')
    }
    notes.push('Then write the answer with an inline [N] marker for each recorded ref, where the claim it supports appears. Do not list the citations or quotes in the answer.')

    const thisCall = [...verified].sort((a, b) => a.ref - b.ref)
    const allCitations = [...byRef.values()].sort((a, b) => a.ref - b.ref)
    return {
      content: JSON.stringify({
        recorded_refs: refs,
        ...(notFound.length ? { quotes_not_found: notFound } : {}),
        ...(rejected.length ? { rejected } : {}),
        next: notes.join(' '),
      }),
      event: {
        type: 'citations_recorded',
        refs: [...new Set(thisCall.map(c => c.ref))],
        ...(removed.length ? { removed_refs: removed } : {}),
        sources: uniqueSources(thisCall, kind.sourceOf),
        quotes_not_found: notFound.length,
        rejected: rejected.length,
      },
      recorded_refs: refs,
      removed_refs: removed,
      quotes_not_found: notFound,
      rejected,
      committed: thisCall,
      citations: allCitations,
      history: [...history],
    }
  }

  return {
    tool: kind.tool,
    record,
    /** The recorded citations, in ref order. */
    citations() {
      return [...byRef.values()].sort((a, b) => a.ref - b.ref)
    },
    history() {
      return [...history]
    },
    reset() {
      byRef.clear()
      history.length = 0
    },
    ...(options && options.exposeStore ? { store: options.store } : {}),
  }
}

const CITATION_MARKER = /\[(\d+(?:,\s*\d+)*)\]/g

/** The refs the answer's markers use that no recorded citation backs, ascending. */
export function unrecordedMarkerRefs(answer, recorded) {
  const known = new Set(recorded)
  const missing = new Set()
  for (const [, refs] of String(answer ?? '').matchAll(CITATION_MARKER)) {
    for (const ref of refs.split(',').map(Number)) {
      if (ref >= 1 && ref <= MAX_CITATIONS && !known.has(ref)) missing.add(ref)
    }
  }
  return [...missing].sort((a, b) => a - b)
}

/** What the model is told when its finished answer has unrecorded markers. */
export function unrecordedMarkersNotice(refs) {
  const markers = refs.map(ref => `[${ref}]`).join(', ')
  const one = refs.length === 1
  return `Note: your answer contains ${markers}, which ${one ? 'looks like a citation marker' : 'look like citation markers'}, but no citation was recorded for ${one ? 'it' : 'them'}. If ${one ? 'it is a citation' : 'any of them are citations'}, record ${one ? 'it' : 'those'} with ${CITE_TABLE_CELLS_TOOL_NAME} under the same ref, quoting the passage that supports the claim. If ${one ? 'it is' : 'they are'} part of the text for another reason, such as a quote, a paragraph reference or a footnote, no action is needed.`
}

// ---------------------------------------------------------------------------
// Legacy <CITATIONS> tail block (review-anchor 存量兼容面；解析后先验结构再映快照)
// ---------------------------------------------------------------------------

const TABULAR_CITATIONS_BLOCK_RE = /<CITATIONS>\s*([\s\S]*?)\s*<\/CITATIONS>/

/**
 * 解析旧 <CITATIONS> 尾块：[{ref, col_index, row_index, quote}]。
 * 坏尾块 / 非法条目 / 越界 / 未读格 / 重复 ref 分别具名拒绝，其余合法引用保留；
 * 传 store 时映射到稳定 (row_id, column_id) 与来源快照（刷新/重排后仍到原格）。
 */
export function parseTabularCitations(text, store = null, options = {}) {
  const source = String(text ?? '')
  const match = source.match(TABULAR_CITATIONS_BLOCK_RE)
  if (!match) return { block_found: false, citations: [], rejected: [] }
  let raw
  try {
    raw = JSON.parse(match[1])
  } catch (error) {
    return {
      block_found: true, citations: [],
      rejected: [{ index: null, ref: null, code: 'bad_tail_block', error: `CITATIONS 尾块不是合法 JSON：${error?.message ?? error}` }],
    }
  }
  if (!Array.isArray(raw)) {
    return {
      block_found: true, citations: [],
      rejected: [{ index: null, ref: null, code: 'bad_tail_block', error: 'CITATIONS 尾块必须是数组' }],
    }
  }
  const citations = []
  const rejected = []
  const seen = new Set()
  const readCells = options.readCells ?? (store?.readCells instanceof Set ? store.readCells : null)
  raw.forEach((entry, index) => {
    const record = asRecord(entry)
    const ref = entryRef(record)
    const col = record.col_index
    const row = record.row_index
    const quote = record.quote
    if (ref === null || ref < 1 || !isIndex(col) || !isIndex(row) || typeof quote !== 'string' || !quote.trim()) {
      rejected.push({ index, ref, code: 'invalid_entry', error: `第 ${index + 1} 条引用缺少有效的 ref/col_index/row_index/quote` })
      return
    }
    if (seen.has(ref)) {
      rejected.push({ index, ref, code: 'duplicate_ref', error: `ref ${ref} 重复（保留首次出现项）` })
      return
    }
    if (!store) {
      seen.add(ref)
      citations.push({ type: 'tabular_citation', legacy_tail: true, ref, col_index: col, row_index: row, quote: quote.trim(), model_quote: quote.trim() })
      return
    }
    const column = store.columns[col]
    const rowObj = store.rows[row]
    if (!column || !rowObj) {
      rejected.push({ index, ref, code: 'out_of_range', error: `COL:${col} ROW:${row} 越界` })
      return
    }
    const key = `${rowObj.id}:${column.id}`
    if (readCells instanceof Set && !readCells.has(key)) {
      rejected.push({ index, ref, code: 'not_read', error: `COL:${col} ROW:${row} 未读格，拒绝引用` })
      return
    }
    const cell = store.cells.get(key)
    if (!cell) {
      rejected.push({ index, ref, code: 'out_of_range', error: `COL:${col} ROW:${row} 不是本矩阵的格` })
      return
    }
    seen.add(ref)
    citations.push({
      type: 'tabular_citation',
      legacy_tail: true,
      ref,
      col_index: col,
      row_index: row,
      col_name: column.name,
      doc_name: rowObj.label ?? rowObj.filename ?? rowObj.id,
      row_id: rowObj.id,
      column_id: column.id,
      cell_id: cell.id ?? null,
      cell_revision: cell.generation ?? 0,
      source_revision: cell.sourceRevision ?? 0,
      review_id: store.reviewId,
      review_revision: store.revision,
      quote: quote.trim(),
      model_quote: quote.trim(),
    })
  })
  return { block_found: true, citations, rejected }
}
