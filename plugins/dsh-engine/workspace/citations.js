import { open, realpath } from 'node:fs/promises'
import { extname, isAbsolute, relative, resolve } from 'node:path'
import { extractFile, extractFileDetailed, EXTRACTABLE_EXTENSIONS, MAX_EXTRACT_BYTES, revisionKey } from './extract.mjs'
import { findQuotes, SHORT_QUOTE } from './upstream/quote-locator/quote-matcher.js'
import { degradedExtractions, formatCitations } from './upstream/quote-locator/citation-format.js'

const rejected = (reason, fields) => ({ ...fields, status: 'unverified', reason })
const unsupported = new Set(['Document could not be read.', 'Document not found.'])
const RICH_EXTS = new Set(['.pdf', '.docx', '.xlsx', '.xlsm'])

async function readSourceImpl(ctx, caseId, relPath, revision, signal, locatorRead) {
  signal?.throwIfAborted()
  if (!caseId || typeof relPath !== 'string' || !relPath || isAbsolute(relPath) ||
      /[:\0]/.test(relPath) || relPath.split(/[/\\]/).some(p => !p || p === '.' || p === '..')) {
    return rejected('citation_path_denied')
  }
  const ext = extname(relPath).toLowerCase()
  if (!EXTRACTABLE_EXTENSIONS.includes(ext)) return rejected('citation_type_unsupported')
  let file
  try {
    const found = ctx.readWorkspacePath(caseId)
    if (found.caseId !== caseId) return rejected('citation_case_denied')
    const root = await realpath(found.root)
    const target = resolve(root, relPath)
    const canonical = await realpath(target)
    const path = relative(root, canonical)
    if (!path || isAbsolute(path) || /^\.\.(?:[/\\]|$)/.test(path) || relative(target, canonical)) return rejected('citation_path_denied')
    file = await open(canonical, 'r')
    const info = await file.stat()
    if (!info.isFile() || info.size > MAX_EXTRACT_BYTES) return rejected('citation_size_or_type')
    const bytes = await file.readFile({ signal })
    const after = await file.stat()
    if (bytes.length !== info.size || info.mtimeMs !== after.mtimeMs || await realpath(target) !== canonical) return rejected('citation_changed')
    const meta = { caseId, sourceID: path.replaceAll('\\', '/'), revision: revisionKey(bytes), mtimeMs: info.mtimeMs }
    if (revision !== undefined && revision !== meta.revision) {
      return { ...meta, status: 'version_stale', requestedRevision: revision, reason: 'historical_revision_unavailable', notice: '已登记版本与本地当前原件不一致。旧版不可读，未按新版替代核验。' }
    }
    const rich = RICH_EXTS.has(ext)
    if (ext === '.pdf' && !bytes.subarray(0, 1024).includes('%PDF-')) return rejected('citation_read_failed', meta)
    if (!rich && bytes.includes(0)) return rejected('citation_binary', meta)
    const parsed = rich ? await ctx.extractDetailed(bytes, canonical, { signal }) : await extractFile(bytes, canonical)
    signal?.throwIfAborted()
    const pages = ext === '.pdf' ? parsed.pages : []
    const text = pages.length ? pages.map(p => p.text).join('\n\n') : parsed.text
    if (!text?.trim() && locatorRead === 'preview' && ext === '.pdf') {
      return { ...meta, status: 'read', format: 'pdf', extractionQuality: parsed.quality, pages, pdfBase64: bytes.toString('base64'), text: '' }
    }
    if (!text?.trim()) return rejected(ext === '.pdf' ? 'citation_needs_ocr' : 'citation_empty', meta)
    if (text.length > 2_000_000 || parsed.truncated) return rejected('citation_text_limit', meta)
    if (unsupported.has(text.trim()) || text.includes('[[PAGE_BREAK]]')) return rejected('citation_unreadable', meta)
    const degradedExtraction = degradedExtractions(parsed)
    const addressed = locatorRead
      ? { extractionQuality: parsed.quality, sheets: parsed.sheets, format: ext.slice(1), ...(locatorRead === 'preview' && ext === '.pdf' ? { pdfBase64: bytes.toString('base64') } : {}) }
      : {}
    return { ...meta, ...addressed, status: 'read', text, pages, degradedExtraction, quality: degradedExtraction ? 'degraded' : 'not_evaluated' }
  } catch {
    signal?.throwIfAborted()
    return rejected('citation_read_failed')
  } finally {
    await file?.close()
  }
}

async function inspectQuote(ctx, caseId, relPath, quote, anchor = {}, signal) {
  if (!anchor || typeof quote !== 'string' || !quote.trim() || quote.length > 4096 || !quote.isWellFormed() ||
      quote.includes('[[PAGE_BREAK]]') || unsupported.has(quote.trim())) return rejected('citation_quote_invalid')
  const { text, pages, ...meta } = await readSourceImpl(ctx, caseId, relPath, anchor.revision, signal)
  if (meta.status !== 'read') return meta
  const needle = quote.trim()
  const matches = findQuotes(text, needle, relPath, 1001)
  if (matches.length > 1000) return rejected('citation_too_many_matches', meta)
  signal?.throwIfAborted()
  if (!matches.length) return rejected('citation_not_found', meta)
  const chosen = anchor.occurrence
  if (chosen !== undefined && !Number.isSafeInteger(chosen)) return rejected('citation_occurrence_invalid', meta)
  if (chosen === undefined && matches.length > 1) {
    const candidates = matches.map(({ start, end }, i) => ({ start, end, occurrence: i + 1 }))
    if (Number.isSafeInteger(anchor.near)) candidates.sort((a, b) => Math.abs(a.start - anchor.near) - Math.abs(b.start - anchor.near))
    return rejected('citation_ambiguous', { ...meta, total: matches.length, candidates: candidates.slice(0, 100) })
  }
  const occurrence = chosen ?? 1
  const rawSpan = matches[occurrence - 1]
  if (!rawSpan) return rejected('citation_occurrence_invalid', meta)
  if (pages.length) {
    let offset = 0
    for (const page of pages) {
      if (rawSpan.start >= offset && rawSpan.end <= offset + page.text.length) rawSpan.page = page.page
      offset += page.text.length + 2
    }
    if (!rawSpan.page) return rejected('citation_page_boundary', meta)
  }
  const tier = rawSpan.excerpt === needle ? 'exact' : rawSpan.excerpt.replace(/\s+/g, ' ') === needle.replace(/\s+/g, ' ') ? 'whitespace' : 'source_reading'
  const row = {
    ...meta, status: 'verbatim_verified', rawSpan, occurrence, tier,
    reanchored: Number.isSafeInteger(anchor.near) && rawSpan.start !== anchor.near,
    weakLocation: needle.length < SHORT_QUOTE, pinpoint: 'UNKNOWN', legalEffect: 'UNKNOWN',
    documentName: meta.sourceID, section: `${rawSpan.start}..${rawSpan.end}`, excerpt: rawSpan.excerpt,
    provenance: `${meta.sourceID} @ ${meta.revision} · ${meta.quality}`,
  }
  return { ...row, formatted: formatCitations([row]) }
}

export function createCitationsService({ readWorkspacePath, extractDetailed = extractFileDetailed }) {
  const ctx = { readWorkspacePath, extractDetailed }
  return {
    readSource: (caseId, relPath, revision, signal, locatorRead) => readSourceImpl(ctx, caseId, relPath, revision, signal, locatorRead),
    anchorQuote: (caseId, relPath, quote, near, signal) => inspectQuote(ctx, caseId, relPath, quote, typeof near === 'number' ? { near } : near, signal),
    verifyQuote: (caseId, relPath, quote, anchor, signal) => inspectQuote(ctx, caseId, relPath, quote, { ...anchor, near: anchor?.near ?? anchor?.rawSpan?.start }, signal),
    async anchorCitations({ caseId, docPath, relPath = docPath, quotes = [] }, { signal } = {}) {
      if (!Array.isArray(quotes) || quotes.length > 200) return rejected('citation_batch_invalid', { total: 0 })
      const results = []
      for (const entry of quotes) {
        signal?.throwIfAborted()
        const quote = typeof entry === 'string' ? entry : entry?.quote
        const anchor = typeof entry === 'object' && entry ? { near: entry.near, occurrence: entry.occurrence, revision: entry.revision } : {}
        results.push(await inspectQuote(ctx, caseId, relPath, quote, anchor, signal))
      }
      const verified = results.filter(row => row.status === 'verbatim_verified')
      return { total: results.length, verified: verified.length, rejected: results.length - verified.length, results, formatted: formatCitations(verified) }
    },
    async verifyQuotes({ citations = [] }, { signal } = {}) {
      if (!Array.isArray(citations) || citations.length > 200) return rejected('citation_batch_invalid', { total: 0 })
      const results = []
      for (const c of citations) {
        signal?.throwIfAborted()
        if (!c || typeof c !== 'object') { results.push(rejected('citation_row_invalid', {})); continue }
        results.push(await inspectQuote(ctx, c.caseId, c.relPath ?? c.docPath, c.quote, { near: c.rawSpan?.start, occurrence: c.occurrence, revision: c.revision }, signal))
      }
      const citable = results.filter(row => row.status === 'verbatim_verified')
      return {
        total: results.length, citable: citable.length, stale: results.filter(r => r.status === 'version_stale').length,
        rejected: results.length - citable.length, results,
        citableSet: citable.map(r => ({ sourceID: r.sourceID, revision: r.revision, start: r.rawSpan.start, end: r.rawSpan.end, occurrence: r.occurrence, excerpt: r.excerpt, page: r.rawSpan.page })),
      }
    },
  }
}
