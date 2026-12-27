export function extractCitations(draft) {
  const markers = []
  for (const [lineIndex, line] of draft.split('\n').entries()) {
    for (const m of line.matchAll(/\[(?:资料)?(\d+(?:\s*[-—,，]\s*\d+)*)\]/g)) {
      markers.push({
        rawText: m[0],
        line: lineIndex + 1,
        column: m.index,
        context: line.slice(Math.max(0, m.index - 50), m.index + m[0].length + 50),
      })
    }
  }
  return markers
}

export function parseCitationIndices(rawText) {
  const indices = new Set()
  for (const part of rawText.replace(/[\[\]资料]/g, '').split(/[,，]/)) {
    const [start, end = start] = part.split(/[-—]/).map(Number)
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || Math.min(start, end) < 1 || Math.max(start, end) > 50) return [0]
    for (let i = Math.min(start, end); i <= Math.max(start, end); i++) indices.add(i)
  }
  return [...indices].sort((a, b) => a - b)
}

export function extractReferenceEntries(draft) {
  const entries = []
  for (const [i, line] of draft.split('\n').entries()) {
    const match = /^\s*(?:\[(\d+)\]|(\d+)[.、])\s+(.{2,})\s*$/.exec(line)
    if (match) entries.push({ index: Number(match[1] || match[2]), text: match[3].trim(), line: i + 1 })
  }
  return entries
}

function address(text) {
  const m = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(text)
  if (!m) return null
  const col = [...m[1]].reduce((n, c) => 26 * n + c.charCodeAt(0) - 64, 0)
  const row = Number(m[2])
  return col <= 16384 && row <= 1048576 ? { col, row } : null
}

function range(raw) {
  const parts = raw.split(':')
  const start = address(parts[0]), end = address(parts.at(-1))
  if (parts.length > 2 || !start || !end || end.row < start.row || end.col < start.col) return null
  return { start, end, contains: p => p && p.row >= start.row && p.row <= end.row && p.col >= start.col && p.col <= end.col }
}

export function resolveCitationLocator(source, locator, quote) {
  const bad = reason => ({ reason, addressValid: false })
  if (!locator || typeof locator !== 'object') return bad('citation_locator_required')
  const { page, endPage, printPage, sheet, cell } = locator
  const kind = locator.kind ?? (sheet || cell ? 'sheet-cell' : page ? 'page' : undefined)
  if (source.format === 'xlsx' || source.format === 'xlsm') {
    if (kind !== 'sheet-cell' || typeof sheet !== 'string' || typeof cell !== 'string' || page != null || endPage != null || printPage != null) return bad('citation_cell_required')
    const tab = source.sheets?.find(s => s.name === sheet)
    if (!tab) return bad('citation_sheet_missing')
    if (!Array.isArray(tab.cells)) return bad('citation_extraction_failed')
    const key = cell.toUpperCase(), area = range(key), bounds = tab.range && range(tab.range)
    if (!area || !bounds?.contains(area.start) || !bounds.contains(area.end)) return bad('citation_cell_invalid')
    const merge = tab.merges?.find(m => range(m)?.contains(area.start))
    if (merge && key !== merge.split(':')[0] && key !== merge) return bad('citation_merged_anchor_required')
    const cells = tab.cells.filter(c => area.contains(address(c.address)))
    if (!cells.length) return bad('citation_cell_empty')
    return {
      addressValid: true,
      locator: { kind, sheet, cell: merge ? merge.split(':')[0] : key, ...(merge ? { mergedRange: merge } : {}) },
      segments: cells.map(c => ({ text: c.displayText, cell: c.address })),
    }
  }
  if (sheet != null || cell != null) return bad('citation_locator_invalid')
  if (source.format === 'pdf') {
    if (kind !== 'page' || !Number.isSafeInteger(page) || page < 1 || source.pages?.[page - 1]?.page !== page) return bad('citation_page_required')
    if (printPage !== undefined && (!Number.isSafeInteger(printPage) || printPage < 1)) return bad('citation_print_label_invalid')
    const cross = quote.includes('[[PAGE_BREAK]]')
    if (cross ? (endPage !== page + 1 || source.pages[page]?.page !== endPage) : endPage !== undefined) return bad('citation_adjacent_pages_required')
    const segments = source.pages.slice(page - 1, endPage ?? page)
    if (segments.some(p => !p.text?.trim())) return bad('citation_needs_ocr')
    return { addressValid: true, locator: { kind, page, endPage, printPage }, segments }
  }
  if (kind !== 'unpaginated' || page != null || endPage != null || printPage != null) return bad('citation_unpaginated')
  if (!source.text?.trim()) return bad(source.format === 'law' ? 'citation_article_unavailable' : 'citation_extraction_failed')
  return { addressValid: true, locator: { kind }, segments: [{ text: source.text }] }
}

// Width folding is for locating candidates. Report literal evidence separately.
function matches({ text, page, cell }, quote) {
  const fold = s => s.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248)).replace(/\u3000/g, ' ')
  const haystack = fold(text), needle = fold(quote), hits = []
  for (let i = haystack.indexOf(needle); i >= 0 && hits.length < 2; i = haystack.indexOf(needle, i + 1)) {
    hits.push({ page, cell, start: i, end: i + needle.length, excerpt: text.slice(i, i + needle.length) })
  }
  return hits
}

function matchQuoteGroups(segments, parts) {
  return parts.map((part, i) => {
    if (parts.length === 2) return matches(segments[i], part)
    const hits = []
    for (const segment of segments) {
      hits.push(...matches(segment, part))
      if (hits.length > 1) break
    }
    return hits
  })
}

function verifyQuoteAgainstSource(row, source, quote, locator, preview) {
  if (typeof quote !== 'string' || !quote.trim() || quote.length > 4096) { row.reason = 'citation_quote_invalid'; return }
  const resolved = resolveCitationLocator(source, locator, quote)
  row.addressValid = resolved.addressValid
  if (source.format === 'pdf') row.pageValid = row.addressValid
  if (!row.addressValid) {
    if (preview && resolved.reason === 'citation_needs_ocr') row.pdfBase64 = source.pdfBase64
    row.reason = resolved.reason; return
  }
  row.locator = resolved.locator
  const parts = quote.split('[[PAGE_BREAK]]')
  if (parts.some(p => !p.trim()) || (parts.length > 1 && (source.format !== 'pdf' || parts.length !== 2))) {
    row.reason = 'citation_fragment_invalid'; return
  }
  const groups = matchQuoteGroups(resolved.segments, parts)
  if (preview) {
    if (source.pdfBase64) row.pdfBase64 = source.pdfBase64
    else row.preview = resolved.segments.filter(s => !groups[0][0]?.cell || groups[0][0].cell === s.cell).slice(0, 50).map(s => {
      const start = Math.max(0, (groups[0][0]?.start ?? 0) - 150)
      return { cell: s.cell, text: s.text.slice(start, start + quote.length + 300) }
    })
  }
  if (groups.some(h => !h.length)) { row.reason = 'citation_not_found'; return }
  if (groups.some(h => h.length !== 1)) { row.reason = 'citation_ambiguous'; return }
  row.spans = groups.map(h => h[0])
  if (row.spans.some((h, i) => h.excerpt !== parts[i])) { row.reason = 'citation_width_candidate'; return }
  if (parts.length === 2 && (resolved.segments[0].text.slice(row.spans[0].end).trim() || resolved.segments[1].text.slice(0, row.spans[1].start).trim())) {
    row.reason = 'citation_noncontiguous'; return
  }
  row.quoteSupported = true
  if (row.titleMatched === false) { row.reason = 'citation_title_mismatch'; return }
  if (row.articleValid === false) { row.reason = 'citation_article_invalid'; return }
  row.verifyStatus = 'verified'
  row.verified = true
}

async function verifySingleCitation(entry, read, references, preview, signal) {
  signal?.throwIfAborted()
  const { ref, document_id, sourceID = document_id, revision, quote, locator, kind = 'document', articleNo, asOf } = entry ?? {}
  const row = {
    ref, kind, sourceID, document_id, revision, quote, locator, articleNo, asOf,
    sourceRead: false, quoteSupported: false, titleMatched: 'not_assessed', articleValid: 'not_assessed',
    pageValid: 'not_assessed', addressValid: false, verifyStatus: 'unverified',
    legalEffect: 'UNKNOWN', legalConclusion: 'UNKNOWN', semanticReview: 'not_assessed',
  }
  if (typeof sourceID !== 'string' || !sourceID || (document_id !== undefined && document_id !== sourceID) ||
    !['document', 'law'].includes(kind) || (entry.tier !== undefined && entry.tier !== 'tool') ||
    (ref !== undefined && (!Number.isSafeInteger(ref) || ref < 1 || ref > 50)) ||
    (entry.citationID !== undefined && entry.citationID !== sourceID)) {
    row.reason = 'citation_identity_invalid'
    return row
  }
  let source
  try { source = await read(entry) } catch (error) {
    signal?.throwIfAborted()
    row.reason = error.docsStatus === 404 ? 'citation_case_denied' : 'citation_extraction_failed'
    return row
  }
  signal?.throwIfAborted()
  if (source?.status !== 'read') { row.reason = source?.reason || 'citation_extraction_failed'; return row }
  if (source.sourceID !== sourceID || !source.revision || (revision !== undefined && String(source.revision) !== String(revision))) {
    row.reason = 'citation_revision_mismatch'; return row
  }
  const title = source.title ?? sourceID.split('/').at(-1)
  const expected = entry.title ?? references.find(r => r.index === ref)?.text
  Object.assign(row, {
    sourceRead: true, title, revision: source.revision, format: source.format,
    titleMatched: expected === undefined ? 'not_assessed' : title === expected,
    articleValid: source.articleValid ?? 'not_assessed', legalEffect: source.legalEffect ?? 'UNKNOWN',
  })
  verifyQuoteAgainstSource(row, source, quote, locator, preview)
  return row
}

export async function verifyDocumentCitations(input, read, signal) {
  const refs = [], entries = input?.refs
  if (!Array.isArray(entries) || entries.length > 50 || (input.preview === true && entries.length !== 1)) {
    return { refs, valid: false, reason: 'citation_invalid_refs' }
  }
  const draft = typeof input.draft === 'string' ? input.draft : ''
  const references = extractReferenceEntries(draft)
  const cited = new Set(extractCitations(draft).flatMap(m => parseCitationIndices(m.rawText)))
  for (const entry of entries) refs.push(await verifySingleCitation(entry, read, references, input.preview === true, signal))
  const missing = [...cited].filter(n => refs.filter(r => r.ref === n).length !== 1)
  const valid = refs.length > 0 && !missing.length && refs.every(r => r.verified && (!draft || cited.has(r.ref))) &&
    (refs.length === 1 || (new Set(refs.map(r => r.ref)).size === refs.length && refs.every(r => r.ref)))
  return { refs, missing, valid, scope: 'literal_quotes_only', semanticReview: 'not_assessed' }
}
