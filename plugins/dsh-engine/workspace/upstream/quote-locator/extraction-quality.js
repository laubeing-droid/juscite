const SCANNED_CHARS_PER_PAGE = 100
const looksScanned = (text, pages) => text.trim().length < SCANNED_CHARS_PER_PAGE * pages

// Extraction quality gate (#239). After a source's text is extracted and
// normalised, a deterministic check says whether it is usable: ok, degraded
// (indexed, but the text may be incomplete or garbled, with the signals that
// tripped) or no_readable_text (the file is kept and nothing is indexed). The
// result is stored on the document (documents.extraction_quality) and shown
// wherever the document is used. It is never a prompt-injection finding.

// What the extractor knows beyond the text itself.
// pdf: its page count. email: the message body (normalised like the text), how
// many attachments it lists, and whether it has a body that could not be read
// (an Outlook RTF body that is damaged or past the reader's limits). workbook: how many cells hold anything, and how
// many of those are formulas saved without a calculated value. archive: a zip
// file, whose text only lists the files inside.

// The thresholds, all in one place. Each follows from what the signal means,
// the same for every document, never tuned to a document type, jurisdiction or
// test file.
export const QUALITY_THRESHOLDS = {
  // Correctly decoded text has no replacement (U+FFFD) or control residue; a
  // stray one can come from a single odd glyph. At one visible character in a
  // hundred the decoding has failed somewhere a reader would notice (degraded);
  // at half, residue outnumbers text and nothing usable is left.
  degradedResidueShare: 0.01,
  unreadableResidueShare: 0.5,
  // Of the visible characters other than punctuation and symbols in any script
  // (so table rules, CSV commas, dashes, leaders and check marks do not count),
  // real text is mostly letters (with their combining marks) and digits. Below
  // half, the rest is noise such as private-use glyphs or control residue.
  degradedLetterShare: 0.5,
  // A PDF of two or more pages with less text than this per page is what ingest
  // already treats as a scan (looksScanned in pdf.ts), so text this thin after
  // OCR (or without it) has missed what the pages show. A one-page PDF with any
  // readable text is ok: a single short page (a signature page, a cover note) is
  // normal.
  minPdfCharactersPerPage: SCANNED_CHARS_PER_PAGE,
}

// Letters with their combining marks (Devanagari vowel signs, Hebrew points)
// and digits.
const READABLE = /[\p{L}\p{M}\p{N}]/gu
// Replacement characters, control characters left after normalisation,
// unassigned code points and lone surrogates.
const RESIDUE = /[\uFFFD\p{Cc}\p{Cn}\p{Cs}]/gu
const PUNCTUATION_OR_SYMBOL = /[\p{P}\p{S}]/gu

function count(text, pattern) {
  let n = 0
  while (pattern.test(text)) n++
  return n
}

// The status and signals for the text alone.
function textQuality(text) {
  const compact = text.replace(/\s+/gu, "")
  const visible = compact.length - count(compact, /[\u{10000}-\u{10ffff}]/gu)
  if (!visible) return { status: "no_readable_text", signals: [{ code: "empty", detail: "No text could be extracted" }] }
  const residue = count(compact, RESIDUE)
  const residueSignal = {
    code: "replacement_characters",
    detail: `${residue} of ${visible} characters are replacement or control characters`,
  }
  if (residue / visible >= QUALITY_THRESHOLDS.unreadableResidueShare) return { status: "no_readable_text", signals: [residueSignal] }
  const readable = count(text, READABLE)
  if (!readable)
    return { status: "no_readable_text", signals: [{ code: "no_letters_or_digits", detail: "The extracted text has no letters or digits" }] }
  const signals = []
  if (residue / visible >= QUALITY_THRESHOLDS.degradedResidueShare) signals.push(residueSignal)
  const considered = visible - count(compact, PUNCTUATION_OR_SYMBOL)
  if (considered > 0 && readable / considered < QUALITY_THRESHOLDS.degradedLetterShare)
    signals.push({ code: "few_letters_or_digits", detail: `Only ${readable} of ${considered} text characters are letters or digits` })
  return signals.length ? { status: "degraded", signals } : { status: "ok" }
}

function result(signals, unreadable) {
  if (unreadable) return { status: "no_readable_text", signals }
  return signals.length ? { status: "degraded", signals } : { status: "ok" }
}

function signalsOf(quality) {
  return quality.status === "ok" ? [] : quality.signals
}

// The quality of a source's normalised text.
export function assessExtraction(text, facts) {
  // A zip file is a container: its content is in the documents made from the
  // files inside, each with its own result. Its listing is never a reading
  // failure, even when the archive is empty.
  if (facts.format === "archive") return { status: "ok" }
  // An email's headers are readable metadata; its content is the body. A body
  // that is missing or unreadable leaves the email indexed by its headers and
  // marked degraded, unless the email has no body and only carries
  // attachments. A body that could not be read is never taken for none.
  if (facts.format === "email") {
    const body = textQuality(facts.body)
    if (body.status !== "no_readable_text") return body
    const empty = body.signals[0]?.code === "empty"
    if (empty && facts.attachments > 0 && !facts.bodyUnreadable) return { status: "ok" }
    const headers = textQuality(text.endsWith(facts.body) ? text.slice(0, text.length - facts.body.length) : text)
    if (headers.status === "no_readable_text") return headers
    return {
      status: "degraded",
      signals: [{
        code: "no_email_body",
        detail: facts.bodyUnreadable
          ? "The message body could not be read; only its headers were indexed"
          : empty
            ? "The email has no message body; only its headers were indexed"
            : `The message body has no readable text (${body.signals[0] .detail.toLowerCase()}); only its headers were indexed`,
      }],
    }
  }
  const base = textQuality(text)
  if (base.status === "no_readable_text") return base
  const signals = signalsOf(base)
  if (facts.format === "pdf" && facts.pages >= 2 && looksScanned(text, facts.pages))
    signals.push({
      code: "little_text_per_page",
      detail: `${text.trim().length} characters over ${facts.pages} pages; pages may be images whose text was not read`,
    })
  if (facts.format === "workbook" && facts.formulasWithoutValue > 0) {
    const all = facts.formulasWithoutValue === facts.cells
    signals.push({
      code: "formulas_without_values",
      detail: all
        ? "Every filled cell is a formula saved without a calculated value"
        : `${facts.formulasWithoutValue} of ${facts.cells} filled cells are formulas saved without a calculated value`,
    })
    // With no value anywhere, the text is only the formulas themselves (SheetJS
    // prints "=SUM(B1:B2)" for a formula with no cached value), so nothing
    // readable is left to index.
    return result(signals, all)
  }
  return result(signals, false)
}

// The stored form (documents.extraction_quality) read back; undefined for a
// document ingested before the gate, which shows nothing.
export function readExtractionQuality(value) {
  if (!value) return { status: "unknown" }
  return JSON.parse(value)
}

export function assessExtractionQuality(text, facts, incomplete = false) {
  const result = assessExtraction(text, facts)
  const signals = result.signals ?? []
  if (incomplete) signals.push({ code: 'partial', detail: '部分内容未读取或待核对' })
  const status = incomplete && result.status === 'ok' ? 'degraded' : result.status
  return { status, signals, facts, ...(status === 'degraded' && {warning:'提取可能不完整或有乱码，不能据此认定缺少条款，请核对原件。'}) }
}
