export const SHORT_QUOTE = 20
export const MAX_RENDERED_HITS = 5

/** Word's hyphen and non-breaking hyphen (U+2010, U+2011), the figure dash, en
 * dash and minus sign (U+2012, U+2013, U+2212), which a page shows as or in
 * place of "-", read as "-" on both sides of every quote check. Not the em
 * dash, which sets off an aside. */
const HYPHENS = /[\u2010-\u2013\u2212]/g

export function normalize(text) {
  return text
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(HYPHENS, "-")
    .replace(/\s+/g, " ")
    .trim()
}

// ASCII punctuation a Markdown writer may escape with a backslash. Ingested
// sources converted through Markdown can carry `\.` or `\(` where the document
// shows `.` or `(`; a faithful quote of the document must still match.
const MARKDOWN_ESCAPABLE = /^[!-\/:-@\[-`{-~]$/

/** One reading of a source: the format markup it reads past, so a quote of the
 * words matches (source side only: a quote is never unescaped, so a quote's
 * own marks still have to be in the source). Each reading reads the source as
 * written (normalize) and, with
 * - `escapes`: without a backslash before ASCII punctuation;
 * - `markdown` (or its older name `unescapeMarkdown`): also without paired
 *   bold and emphasis marks (strongMarks, EMPHASIS), a code span's backticks
 *   (CODE_SPAN) and a link's brackets and target (LINK), with ENTITIES and
 *   numeric entities decoded;
 * - `replies`: without an email's reply marks (REPLY_MARKS), and never across
 *   a change of reply depth (replyDepthChanges);
 * - `rules`: with a PDF's page-break rule (RULE_LINE, pageBreak) read as a space;
 * - `csv`: without a spreadsheet's CSV quoting (csvQuotes).
 * sourceReadings says which a document gets. */

/** The readings a quotation of `document` (a matter document's name or a
 * playbook's source id) is matched against, in order, as ingest writes each
 * format's text: every source as written and without backslash escapes; Markdown
 * (a .md file, a playbook), an email body and a PDF's Markdown-like text also
 * without Markdown formatting; an email also without its reply marks; a PDF
 * also across its page breaks; a spreadsheet without its CSV quoting. A Word
 * document's text is mammoth's plain text, where "*", "[", "&gt;" and "---"
 * are what the page shows, so it and any other format are read strictly. */
export function sourceReadings(document) {
  const name = document?.toLowerCase() ?? ""
  const email = /\.(?:eml|msg)$/.test(name), pdf = name.endsWith(".pdf")
  return [
    {},
    { escapes: true },
    ...(email || pdf || /\.(?:md|markdown)$/.test(name) || name.startsWith("playbook:") ? [{ markdown: true }] : []),
    ...(email ? [{ markdown: true, replies: true }] : []),
    ...(pdf ? [{ markdown: true, rules: true }] : []),
    ...(name.endsWith(".xlsx") ? [{ csv: true }] : []),
  ]
}

/** Stands for a change of reply depth in an email's reading: never part of a
 * quote, which normalize reads as a space, so no quote matches across it. */
const DEPTH_CHANGE = "\u2029"

// A rule line ("-----"), read as a space where a blank line or the text's edge
// is either side of it, as LiteParse writes the break between PDF pages: a
// page break is no paragraph break. A table's "---" cell or a form's blank line
// has words beside it and stays.
const RULE_LINE = /(?<![^\n])[^\S\n]*-{3,}[^\S\n]*(?![^\n])/g
// Reply marks opening a line of an email: "> ", or "&gt; " (or "&amp;gt; ") in
// an HTML body.
const REPLY_MARKS = /(?<![^\n])[^\S\n]*(?:(?:>|&gt;|&amp;gt;)[^\S\n]*)+/g
// A single "*" either side of emphasised words on one line: opening after a
// space, a line's start or an opening bracket or quote mark, closing after
// neither, and before neither a word nor another "*". A "*" after a figure or
// a closing bracket ("5%*", "(per claim)*") marks a footnote and stays.
const EMPHASIS = /(?<![^\s([{"'\u201C\u2018])\*(?=[^\s*)\]}])[^*\n]*?[^\s*\\([{\u201C\u2018]\*(?![*\p{L}\p{N}])/gu
// A code span's single backticks either side of words on one line, as in a file
// name typed "`draft.docx`".
const CODE_SPAN = /(?<!`)`(?=[^\s`])[^`\n]*?[^\s`]`(?!`)|(?<!`)`[^\s`]`(?!`)/g
// A link, "[Schedule 2](#s2)", whose target is an anchor, a URL or a path, not
// joined to a word either side. Brackets without one ("[insert date]", "[●]",
// "clause [4](a)", "[£5m](TBC:board)") stay, as does a footnote link inside a
// figure ("£5[1](#fn1),000").
const LINK = /(?<![\\!\p{L}\p{N}])\[[^[\]\n]*\]\((?:#|(?:https?|ftp|file):\/\/|mailto:|tel:|\.{0,2}\/)[^()\s]*\)(?![\p{L}\p{N}])/giu
// Entities an HTML email body keeps, read as the characters they stand for, as
// are numeric ones ("&#8217;", "&#x2019;").
const ENTITIES = new Map(Object.entries({
  lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: "\u00A0", lsquo: "\u2018", rsquo: "\u2019",
  ldquo: "\u201C", rdquo: "\u201D", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026",
}))
const ENTITY = /^&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|([a-z]+));/

/** The characters an entity at `at` stands for and its raw length, if any. */
function entityAt(raw, at) {
  const match = ENTITY.exec(raw.slice(at, at + 10))
  if (!match) return
  const code = match[1] ? Number(match[1]) : match[2] ? parseInt(match[2], 16) : undefined
  const text = code === undefined ? ENTITIES.get(match[3]) : code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : undefined
  return text === undefined ? undefined : { text, length: match[0].length }
}

/** The raw offsets of each `**` or `***` run that opens or closes bold words
 * on one line: an opening run not after a letter or digit and before a
 * non-space, then a closing run of the same length after a non-space and not
 * before a letter or digit. A run with no such partner ("£10,000,000**",
 * "10**6", "Cap**: £1m; Basket**: £100k", "pay *** within") stays, as does an
 * escaped one. */
function strongMarks(raw, skip) {
  const word = (ch) => !!ch && /[\p{L}\p{N}]/u.test(ch)
  let open
  for (const run of raw.matchAll(/\*+|\n/g)) {
    if (run[0] === "\n") open = undefined
    if (run[0].length < 2 || run[0].length > 3 || raw[run.index - 1] === "\\") continue
    const at = run.index, length = run[0].length, before = raw[at - 1], after = raw[at + length]
    if (open?.length === length && /\S/.test(before ?? "") && !word(after)) {
      for (const from of [open.at, at]) for (let mark = from; mark < from + length; mark++) skip.add(mark)
      open = undefined
    } else if (!word(before) && /\S/.test(after ?? "")) open = { at, length }
  }
}

/** The line starts of an email where the reply depth (the number of reply
 * marks opening a line) differs from the last line with any text. */
function replyDepthChanges(raw, depths) {
  const changes = new Set()
  let previous
  for (let start = 0, next = 0; start <= raw.length; start = next + 1) {
    next = raw.indexOf("\n", start)
    if (next === -1) next = raw.length
    if (!/\S/.test(raw.slice(start, next))) continue
    const depth = depths.get(start) ?? 0
    if (previous !== undefined && depth !== previous) changes.add(start)
    previous = depth
  }
  return changes
}

/** Whether the rule line `raw.slice(from, to)` has a blank line or the text's
 * edge either side. */
function pageBreak(raw, from, to) {
  const before = from === 0 ? "" : raw.slice(raw.lastIndexOf("\n", from - 2) + 1, from - 1)
  const next = raw.indexOf("\n", to + 1)
  const after = to >= raw.length ? "" : raw.slice(to + 1, next === -1 ? raw.length : next)
  return !/\S/.test(before) && !/\S/.test(after)
}

/** The raw offsets a reading reads as a space (`space`: page-break rules) or
 * leaves out (`skip`: bold and emphasis marks, code-span backticks, a link's brackets and target,
 * reply marks), and the line starts where the reply depth changes (`depth`). */
function readingMarks(raw, reading) {
  const space = new Set(), skip = new Set()
  const add = (set, from, to) => { for (let at = from; at < to; at++) set.add(at) }
  if (reading.rules) for (const match of raw.matchAll(RULE_LINE))
    if (pageBreak(raw, match.index, match.index + match[0].length)) add(space, match.index, match.index + match[0].length)
  if (reading.markdown) {
    strongMarks(raw, skip)
    for (const match of raw.matchAll(EMPHASIS)) skip.add(match.index).add(match.index + match[0].length - 1)
    for (const match of raw.matchAll(CODE_SPAN)) skip.add(match.index).add(match.index + match[0].length - 1)
    for (const match of raw.matchAll(LINK)) {
      skip.add(match.index)
      add(skip, match.index + match[0].indexOf("]("), match.index + match[0].length)
    }
  }
  const depths = new Map()
  if (reading.replies) for (const match of raw.matchAll(REPLY_MARKS)) {
    add(skip, match.index, match.index + match[0].length)
    depths.set(match.index, match[0].match(/&amp;gt;|&gt;|>/g) .length)
  }
  return { space, skip, depth: reading.replies ? replyDepthChanges(raw, depths) : undefined }
}

/** The raw offsets of the quote marks a spreadsheet's CSV text (ingest writes
 * each sheet with sheet_to_csv) puts around a cell holding a comma, quote or
 * line break, and of the first of each doubled quote inside one, so the cells
 * read as the sheet shows them. Read from the start of the text, as a quoted
 * cell can hold a line break. A cell keeps its marks when its digits would run
 * into a neighbouring cell's across the comma between them: cells "5,000" and
 * "250" never read as 5,000,250. */
function csvQuotes(raw) {
  const skip = new Set()

  const runOn = (a, b) => !!a && !!b && /\p{N}$/u.test(a.value) && /^\p{N}/u.test(b.value)
  let row = []
  for (let at = 0; at <= raw.length; at++) {
    const cell = { marks: [], value: "" }
    let end = at
    if (raw[at] === '"') {
      cell.marks.push(at)
      for (end = at + 1; end < raw.length && (raw[end] !== '"' || raw[end + 1] === '"'); end++) {
        if (raw[end] === '"') cell.marks.push(end++)
        cell.value += raw[end]
      }
      // Its closing mark ends the cell; a cell with other text there is read as written.
      if (end < raw.length && /^[,\n]?$/.test(raw[end + 1] ?? "")) cell.marks.push(end++)
      else {
        cell.marks = []
        end = at
      }
    }
    if (!cell.marks.length) {
      while (end < raw.length && raw[end] !== "," && raw[end] !== "\n") end++
      cell.value = raw.slice(at, end)
    }
    row.push(cell)
    if (raw[end] !== ",") {
      row.forEach((cell, index) => {
        if (!runOn(row[index - 1], cell) && !runOn(cell, row[index + 1])) cell.marks.forEach(mark => skip.add(mark))
      })
      row = []
    }
    at = end
  }
  return skip
}

/** Normalized text in one `reading` (SourceReading) plus, for each output
 * character, the raw offset it starts at (`map`) and the one just past its last
 * raw character (`end`: past the whole of a decoded entity), so `raw.slice(
 * map[first], end[last])` is the source of a match as written. A space
 * stands for a whitespace run, read past marks included; `breaks` are the
 * output offsets of those that hold a paragraph break (a blank line, but not
 * one around a page-break rule the reading reads as a space) and of each
 * DEPTH_CHANGE. An escaped character is literal ("\*"); underscores stay, as
 * they mark blanks. */
export function normalizeWithMap(raw, options = {}) {
  const markdown = !!(options.markdown || options.unescapeMarkdown)
  const unescape = markdown || !!options.escapes
  const marks = markdown || options.replies || options.rules ? readingMarks(raw, { markdown, replies: options.replies, rules: options.rules }) : undefined
  const quotes = options.csv ? csvQuotes(raw) : undefined
  let out = ""
  const map = [], end = [], breaks = []
  // The pending whitespace run: where it starts, whether it holds a blank
  // line, a page-break rule or a reply-depth change, and whether its current
  // line is blank so far.
  let spaceAt = -1, paragraph = false, rule = false, depth = false, blank = false
  const emit = (text, from, to) => {
    if (spaceAt !== -1) {
      if (depth || paragraph && !rule) breaks.push(out.length)
      out += depth ? DEPTH_CHANGE : " "
      map.push(spaceAt)
      end.push(spaceAt + 1)
      spaceAt = -1
    }
    paragraph = rule = depth = blank = false
    const folded = text.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'").replace(HYPHENS, "-")
    for (let at = 0; at < folded.length; at++) {
      map.push(from)
      end.push(to)
    }
    out += folded
  }
  for (let i = 0; i < raw.length; i++) {
    if (marks?.depth?.has(i)) depth = true
    const ch = raw[i]
    if (quotes?.has(i) || marks?.skip.has(i)) continue
    if (unescape && ch === "\\" && MARKDOWN_ESCAPABLE.test(raw[i + 1] ?? "")) {
      emit(raw[i + 1], i + 1, i + 2)
      i++
      continue
    }
    const entity = markdown && ch === "&" ? entityAt(raw, i) : undefined
    const isRule = !!marks?.space.has(i)
    if (/\s/.test(entity?.text ?? ch) || isRule) {
      if (out.length > 0 && spaceAt === -1) spaceAt = i
      if (isRule) {
        rule = true
        blank = false
      } else if (ch === "\n") {
        paragraph ||= blank
        blank = true
      }
      if (entity) i += entity.length - 1
      continue
    }
    emit(entity?.text ?? ch, i, i + (entity?.length ?? 1))
    if (entity) i += entity.length - 1
  }
  return { text: out, map, end, breaks }
}

const CASE_CHANGE = /\[(\p{L}+)\]/gu

/** The offsets in `text` (a reading of a source) of `needle` (a normalized
 * quotation), each `length` characters of `text` long, in either case with
 * `ignoreCase`, and only the first with `first`. Where `needle` is not in
 * `text` as written, it is read without the brackets of each change of case
 * (CASE_CHANGE): their letters match the source's letters there in either
 * case, so "[d]raft" quotes "Draft". Brackets around anything else, and
 * letters other than the source's ("[the Company]", "[x]raft"), stay. */
export function quotePlaces(text, needle, options = {}) {
  if (!needle) return { places: [], length: 0 }
  const read = (value) => options.ignoreCase ? lowerChars(value) : value
  const haystack = read(text)
  const places = (within, wanted, kept = () => true) => {
    const found = []
    for (let at = within.indexOf(wanted); at !== -1 && !(options.first && found.length); at = within.indexOf(wanted, at + 1))
      if (kept(at)) found.push(at)
    return found
  }
  const exact = places(haystack, read(needle))
  // The needle without its case-change brackets, and the offsets in it of
  // the letters they held.
  let plain = "", from = 0
  const changed = new Set()
  for (const match of needle.matchAll(CASE_CHANGE)) {
    plain += needle.slice(from, match.index)
    for (let at = 0; at < match[1] .length; at++) changed.add(plain.length + at)
    plain += match[1]
    from = match.index + match[0].length
  }
  if (exact.length || !changed.size) return { places: exact, length: needle.length }
  plain = read(plain + needle.slice(from))
  const asWritten = (at) => {
    for (let index = 0; index < plain.length; index++) if (!changed.has(index) && haystack[at + index] !== plain[index]) return false
    return true
  }
  return { places: places(options.ignoreCase ? haystack : lowerChars(text), lowerChars(plain), asWritten), length: plain.length }
}

function lowerChars(text) {
  return Array.from(text, ch => {
    const lower = ch.toLowerCase()
    return lower.length === ch.length ? lower : ch
  }).join("")
}
export function findQuote(text, quote, document, near) {
  const matches = findQuotes(text, quote, document)
  const first = matches[0]
  if (!first) return undefined
  if (near === undefined) return first
  return matches.slice(1).reduce((a, b) => (Math.abs(b.start - near) < Math.abs(a.start - near) ? b : a), first)
}

// Every match of the first search (findQuote's order) that finds one, as raw
// spans. Matches from a later reading never join an earlier one's, so a quote
// found once as written stays unique when an escaped copy of it is elsewhere;
// two copies read the same way are two matches. A normalized match (quotePlaces,
// which also reads a quotation's bracketed change of case) maps back through
// normalizeWithMap's offsets: its first character's raw start to its last's raw
// end (past a whole decoded entity).
export function findQuotes(text, quote, document, limit = Infinity) {
  if (!quote.trim()) return []
  const span = (start, end) => ({ start, end, excerpt: text.slice(start, end) })
  const exact = []
  for (const match of text.matchAll(quoteRegExp(quote))) {
    exact.push(span(match.index, match.index + match[0].length))
    if (exact.length === limit) break
  }
  if (exact.length) return exact
  const needle = normalizeWithMap(quote).text
  if (!needle) return []
  for (const reading of sourceReadings(document)) {
    const { text: normalized, map, end } = normalizeWithMap(text, reading)
    const { places, length } = quotePlaces(normalized, needle)
    // Matches do not overlap: each starts past the last one's end.
    const found = []
    let next = 0
    for (const at of places) if (at >= next) {
      found.push(span(map[at], end[at + length - 1]))
      if (found.length === limit) break
      next = at + length
    }
    if (found.length) return found
  }
  return []
}

// Match the quote exactly where possible, but tolerate differing whitespace runs.
// Escape every regex metacharacter, then let any whitespace run stand in for any
// other so a copied quote anchors despite extractor-specific line breaks.
export function quoteRegExp(quote) {
  return new RegExp(quote.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"), "g")
}
