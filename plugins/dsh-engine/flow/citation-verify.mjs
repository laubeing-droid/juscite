function isDashBetweenDigits(text, i) {
  return (
    /[\p{Pd}\u2212]/u.test(text[i]) &&
    /\p{N}/u.test(text[i - 1] ?? "") &&
    /\p{N}/u.test(text[i + 1] ?? "")
  );
}

/** A character is "punctuation" for tolerant matching if it is not a letter,
 *  number, or whitespace. Dropped entirely (not replaced with a space) so
 *  "U.S." collapses to "us" and "plaintiff's" to "plaintiffs". */
function isPunctuation(ch) {
  return !/[\p{L}\p{N}\s]/u.test(ch);
}

/**
 * Build a whitespace-collapsed, lowercased copy of `text`, plus a map from
 * each character index in the normalized form back to the corresponding
 * index in the original text. Used by `findInDocumentContent` (and server-side
 * citation verification) so matches are tolerant of case + whitespace variance
 * but can still return the exact original excerpt.
 *
 * With `stripPunctuation`, punctuation characters are removed from the
 * normalized form too, making matching tolerant of punctuation drift (e.g. a
 * model that adds a stray comma or drops a period). The index map still points
 * back at the surviving original characters so the recovered excerpt is exact.
 *
 * With `joinLineEndHyphens`, a word hyphenated at the end of a line (PDF text
 * "indem-", newline, "nification") is joined with the next line: "keep" keeps
 * the hyphen ("1998-", newline, "2001" -> "1998-2001"), "drop" removes it
 * ("indemnification"). See `lineEndHyphenJoin` for exactly what counts.
 */
export function normalizeWithMap(
  text,
  opts = {},
) {
  const stripPunctuation = opts.stripPunctuation ?? false;
  const join = opts.joinLineEndHyphens;
  // A stripped hyphen disappears even in "keep" mode, so it joins only letters.
  const hyphenVanishes = join === "drop" || stripPunctuation;
  const norm = [];
  const origIdx = [];
  let prevSpace = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const joinTo = join ? lineEndHyphenJoin(text, i, hyphenVanishes) : null;
    if (joinTo !== null) {
      if (!hyphenVanishes) {
        norm.push(ch);
        origIdx.push(i);
      }
      // Skip the line break and indentation; the next word continues here.
      i = joinTo - 1;
    } else if (/\s/.test(ch)) {
      if (!prevSpace) {
        norm.push(" ");
        origIdx.push(i);
        prevSpace = true;
      }
    } else if (stripPunctuation && isPunctuation(ch)) {
      // A dash between two digits belongs to a number range or identifier
      // ("pp. 3-7", "No. 21-1234"); deleting it would make "pp. 3-7" equal
      // "pp. 37". Keep one canonical hyphen there instead, so "3-7" still
      // matches "3–7" but never "37".
      if (isDashBetweenDigits(text, i)) {
        norm.push("-");
        origIdx.push(i);
        prevSpace = false;
      }
      // Drop other punctuation without disturbing the space-collapsing state
      // so "foo, bar" -> "foo bar" but "U.S." -> "us".
      continue;
    } else {
      const folded = ch.toLowerCase();
      norm.push(folded);
      for (let unit=0;unit<folded.length;unit++) origIdx.push(i);
      prevSpace = false;
    }
  }
  return { norm: norm.join(""), origIdx };
}

// "-", Unicode hyphen, non-breaking hyphen, soft hyphen.
const LINE_END_HYPHENS = new Set(["-", "\u2010", "\u2011", "\u00ad"]);
const LETTER = /\p{L}/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const COMBINING_MARK = /\p{M}/u;
// Whitespace that does not end a line: spaces, tabs, no-break spaces.
const HORIZONTAL_SPACE = /[^\S\n\r\f\v\u0085\u2028\u2029]/;

/**
 * When `text[i]` is a hyphen that ends a line inside a word, the index of the
 * word's continuation on the next line; otherwise null. A real line-end
 * hyphenation needs all of:
 *   - a letter or digit before the hyphen (combining accents skipped), and a
 *     letter or digit starting the next line;
 *   - exactly one line break (`\n`, `\r\n` or `\r`) after it, with only
 *     spaces or tabs around that break. A blank line is a paragraph or page
 *     break, not hyphenation, so "2024-", blank line, "Renewal" stays apart;
 *   - letters on BOTH sides when the hyphen will vanish (`hyphenVanishes`).
 *     Joining "3-", newline, "7" into "37" would turn a page range into a
 *     different number, so digits are only ever joined with the hyphen kept.
 */
function lineEndHyphenJoin(
  text,
  i,
  hyphenVanishes,
) {
  if (!LINE_END_HYPHENS.has(text[i])) return null;
  const wordChar = hyphenVanishes ? LETTER : LETTER_OR_DIGIT;
  let before = i - 1;
  while (before >= 0 && COMBINING_MARK.test(text[before])) before--;
  if (before < 0 || !wordChar.test(text[before])) return null;
  let j = i + 1;
  while (j < text.length && HORIZONTAL_SPACE.test(text[j])) j++;
  if (text[j] === "\r") j += text[j + 1] === "\n" ? 2 : 1;
  else if (text[j] === "\n") j++;
  else return null;
  while (j < text.length && HORIZONTAL_SPACE.test(text[j])) j++;
  return j < text.length && wordChar.test(text[j]) ? j : null;
}
const PAGE_BREAK_SENTINEL = "[[PAGE_BREAK]]";
const ELLIPSIS_PATTERN = /\.{3}|…/;

// Cross-page quote fragments should straddle one page boundary, but extracted
// text may place headers, footers, or footnotes between them. Keep the bound
// deliberately generous while refusing to join passages from distant pages.
const MAX_PAGE_BREAK_SPAN_CHARS = 5_000;

// Repeated phrases require trying later occurrences when an early match cannot
// form a valid chain. Bound that search and fail closed on pathological input.
const MAX_LOCATE_ATTEMPTS = 64;

// Source-text sentinels returned by readDocumentContent when a document can't
// be read. Treat these as "no source" so every quote falls back to unverified
// rather than false-negative matching against the literal error string.
const UNREADABLE_SOURCES = new Set([
  "Document could not be read.",
  "Document not found.",
]);

// Tiers 2 and 3: whitespace + case, then also punctuation-tolerant.
const CHEAP_TIERS = [{}, { stripPunctuation: true }];
// Tier 4: words hyphenated at a line end in the extracted text ("indem-",
// newline, "nification"), quoted joined. Tried, and indexed, only after the
// cheap tiers miss, and only for a source that has a line-end hyphen at all.
const LINE_END_HYPHEN_TIERS = [
  { joinLineEndHyphens: "keep" },
  { joinLineEndHyphens: "drop" },
  { stripPunctuation: true, joinLineEndHyphens: "drop" },
];
const MAY_HAVE_LINE_END_HYPHEN = /[-\u2010\u2011\u00ad][^\S\n\r]*[\n\r]/;

// Cached indexes are keyed by EVERY option: an index built with one join mode
// served to another tier would match text that tier is meant to reject.
const optionsKey = (opts) =>
  `${opts.stripPunctuation ? "strip" : "punct"}/${opts.joinLineEndHyphens ?? "nojoin"}`;

const prepareSource = (source) => ({ source, normalized: new Map(), needles: new Map() });

function lineEndHyphenTiers(prepared) {
  prepared.mayHaveLineEndHyphen ??= MAY_HAVE_LINE_END_HYPHEN.test(prepared.source);
  return prepared.mayHaveLineEndHyphen ? LINE_END_HYPHEN_TIERS : [];
}

export function locateQuote(
  source,
  quote,
  prepared = prepareSource(source),
) {
  if (!source || !quote) return null;

  // Tier 1: exact.
  const exactIdx = source.indexOf(quote);
  if (exactIdx >= 0) {
    return { start: exactIdx, end: exactIdx + quote.length, excerpt: quote };
  }

  for (const opts of [...CHEAP_TIERS, ...lineEndHyphenTiers(prepared)]) {
    const location = locateNormalized(prepared, quote, opts);
    if (location) return location;
  }
  return null;
}

const earliest = (locations) =>
  locations.reduce((first, candidate) =>
    candidate && (!first || candidate.start < first.start) ? candidate : first, null);

/** Locate a quote at or after `from`, preserving offsets into `source`. */
function locateQuoteFrom(
  prepared,
  quote,
  from,
) {
  const { source } = prepared;
  if (from >= source.length) return null;
  const offset = Math.max(0, from);
  const exactIndex = source.indexOf(quote, offset);
  const exact = exactIndex >= 0 ? { start: exactIndex, end: exactIndex + quote.length, excerpt: quote } : null;
  const at = (opts) => locateNormalized(prepared, quote, opts, offset);
  // Line-end hyphen indexes are built only when no cheap tier matches.
  return earliest([exact, ...CHEAP_TIERS.map(at)]) ?? earliest(lineEndHyphenTiers(prepared).map(at));
}

function locateNormalized(
  prepared,
  quote,
  opts,
  from = 0,
) {
  const tier = optionsKey(opts);
  let normalized = prepared.normalized.get(tier);
  if (!normalized) {
    normalized = normalizeWithMap(prepared.source, opts);
    prepared.normalized.set(tier, normalized);
  }
  const { norm, origIdx } = normalized;
  const key = `${tier}:${quote}`;
  let needle = prepared.needles.get(key);
  if (needle === undefined) {
    needle = normalizeWithMap(quote, opts).norm.trim();
    prepared.needles.set(key, needle);
  }
  if (!needle) return null;
  // Locate the normalized offset in O(log L), without rebuilding a suffix map.
  let low = 0, high = origIdx.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (origIdx[mid] < from) low = mid + 1; else high = mid;
  }
  const pos = norm.indexOf(needle, low);
  if (pos < 0) return null;
  const start = origIdx[pos] ?? 0;
  const end = origIdx[pos + needle.length - 1] + 1;
  return { start, end, excerpt: prepared.source.slice(start, end) };
}

const unverified = reason => ({status:'unverified',verified:false,reason})
const invalid = text => typeof text !== 'string' || !text.trim() || !text.isWellFormed() ||
  UNREADABLE_SOURCES.has(text.trim()) || text.includes(PAGE_BREAK_SENTINEL)

function matchSequence(parts, indexes) {
  let attempts = 0
  function search(i,previous) {
    if (i === parts.length) return []
    const part = parts[i]
    const source = indexes[part.side]
    const cross = previous && previous.side !== part.side
    let cursor = !previous || cross ? 0 : previous.end
    while (attempts < MAX_LOCATE_ATTEMPTS) {
      attempts++
      const hit = locateQuoteFrom(source,part.text,cursor)
      if (!hit) return null
      if (cross && indexes[0].source.length-previous.end+hit.start > MAX_PAGE_BREAK_SPAN_CHARS) return null
      const located = {...hit,side:part.side}
      const rest = search(i+1,located)
      if (rest) return [located,...rest]
      cursor = hit.start+1
    }
    return null
  }
  const spans = search(0,null)
  return spans ? {verified:true,spans,attempts} :
    {...unverified(attempts===MAX_LOCATE_ATTEMPTS?'citation_budget_exhausted':'citation_sequence_missing'),attempts}
}

function verifySegments(indexes,fragments) {
  const parts = fragments.flatMap((fragment,side)=>fragment.split(ELLIPSIS_PATTERN)
    .map(text=>({side,text:text.trim()})))
  if (parts.some(p=>invalid(p.text) || !/[\p{L}\p{N}]/u.test(p.text))) return unverified('citation_fragment_invalid')
  const result = matchSequence(parts,indexes)
  if (!result.verified) return result
  const source_excerpt = result.spans.map(s=>s.excerpt).join(' ... ')
  return {...result,status:'verified',source_excerpt,needs_correction:parts.some((p,i)=>p.text!==result.spans[i].excerpt)}
}

export function verifyCrossPageCitation(pages,quote,{page,endPage}={}) {
  const fragments = typeof quote === 'string' && quote.length<=4096 ? quote.split(PAGE_BREAK_SENTINEL) : []
  if (fragments.length!==2 || !Array.isArray(pages) || !Number.isSafeInteger(page) || page<1 ||
      endPage!==page+1 || pages[page-1]?.page!==page || pages[page]?.page!==endPage) return unverified('citation_adjacent_pages_required')
  const texts = [pages[page-1].text,pages[page].text]
  if (texts.some(text=>invalid(text)||text.length>2_000_000)) return unverified('citation_page_unreadable')
  const result = verifySegments(texts.map(prepareSource),fragments)
  if (result.verified) result.spans = result.spans.map(({side,...hit})=>({...hit,page:page+side}))
  return result
}

export function createQuoteVerifier(source) {
  const prepared = prepareSource(source)
  return quote => {
    if (invalid(source) || invalid(quote) || quote.length>4096 || source.length>2_000_000) return unverified('citation_invalid_input')
    if (ELLIPSIS_PATTERN.test(quote)) return verifySegments([prepared],[quote])
    const hit = locateQuote(source,quote,prepared)
    if (!hit) return unverified('citation_not_found')
    return {status:'verified',verified:true,needs_correction:hit.excerpt!==quote,
      start_char:hit.start,end_char:hit.end,source_excerpt:hit.excerpt}
  }
}

export function verifyQuoteAgainstSource(source,quote) {
  return createQuoteVerifier(source)(quote)
}

export async function verifyDocumentCitationAnnotation(entry,readSourceText,signal) {
  const {sourceID,revision,quote,locator={}} = entry
  if (typeof sourceID!=='string'||!sourceID || typeof quote!=='string'||!quote || quote.length>4096 ||
      !locator || typeof locator!=='object' || (revision!==undefined && (typeof revision!=='string'||!revision))) {
    return unverified('citation_invalid_input')
  }
  signal?.throwIfAborted()
  let doc
  try {
    doc = await readSourceText(sourceID,revision)
  } catch {
    signal?.throwIfAborted()
    return unverified('citation_read_failed')
  }
  signal?.throwIfAborted()
  if (doc?.status==='version_stale') {
    return {...unverified('historical_revision_unavailable'),versionStatus:'version_stale',currentRevision:doc.revision}
  }
  if (doc?.status !== 'read') return unverified(doc?.reason || 'citation_read_failed')
  if (doc.sourceID!==sourceID || !doc.revision || (revision && revision!==doc.revision)) return unverified('citation_revision_mismatch')
  const meta = {revision:doc.revision,quality:doc.quality??'not_evaluated',degradedExtraction:doc.degradedExtraction}
  if (quote.includes(PAGE_BREAK_SENTINEL)) return {...meta,...verifyCrossPageCitation(doc.pages,quote,locator)}
  if (locator.endPage!==undefined) return {...meta,...unverified('citation_unexpected_end_page')}
  if (doc.pages?.length || locator.page!==undefined) {
    const {page}=locator
    if (!Number.isSafeInteger(page) || page<1 || doc.pages?.[page-1]?.page!==page) return {...meta,...unverified('citation_page_required')}
    return {...meta,...verifyQuoteAgainstSource(doc.pages[page-1].text,quote)}
  }
  return {...meta,...verifyQuoteAgainstSource(doc.text,quote)}
}
