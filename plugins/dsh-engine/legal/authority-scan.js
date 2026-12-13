/**
 * A short, single-line snippet of the text on either side of a span, trimmed to
 * word boundaries with ellipses, for showing a hit (a citation, a redaction, a
 * defect) inside its surrounding sentence. Shared by the surfaces that need an
 * in-context preview.
 */





const DEFAULT_RADIUS = 40;

/** Snippet around an explicit [start, end) span in `text`. */
export function snippetAround(
  text        ,
  start        ,
  end        ,
  radius = DEFAULT_RADIUS,
)                 {
  let before = text.slice(Math.max(0, start - radius), start).replace(/\s+/g, " ");
  let after = text.slice(end, end + radius).replace(/\s+/g, " ");

  // Drop a dangling partial word at the far edge and mark the truncation.
  if (start - radius > 0) {
    const sp = before.indexOf(" ");
    before = "…" + (sp >= 0 ? before.slice(sp + 1) : before);
  }
  if (end + radius < text.length) {
    const sp = after.lastIndexOf(" ");
    after = (sp >= 0 ? after.slice(0, sp) : after) + "…";
  }
  return { before, after };
}


/**
 * Client-side US citation extractor. Finds candidate case-reporter citations
 * (volume reporter page) AND statute citations (federal U.S.C. / C.F.R. and
 * state code cites) so we can verify each against the corpus. The backend does
 * the authoritative parsing and matching; this only needs to find spans.
 */

// Reporter tokens ordered specific-first so "F. Supp. 2d" wins over "F.".
const REPORTERS = [
  "U\\.?\\s?S\\.?",
  "S\\.?\\s?Ct\\.?",
  "L\\.?\\s?Ed\\.?(?:\\s?2d)?",
  "F\\.?\\s?Supp\\.?(?:\\s?(?:2d|3d))?",
  "F\\.?\\s?App'?x\\.?",
  "F\\.?\\s?(?:2d|3d|4th)",
  "F\\.",
  "A\\.?\\s?(?:2d|3d)?",
  "P\\.?\\s?(?:2d|3d)?",
  "N\\.?\\s?E\\.?(?:\\s?(?:2d|3d))?",
  "N\\.?\\s?W\\.?(?:\\s?(?:2d|3d))?",
  "S\\.?\\s?E\\.?(?:\\s?(?:2d|3d))?",
  "S\\.?\\s?W\\.?(?:\\s?(?:2d|3d))?",
  "So\\.?(?:\\s?(?:2d|3d))?",
  "Cal\\.?(?:\\s?(?:App|Rptr)\\.?)?(?:\\s?(?:2d|3d|4th|5th))?",
  "N\\.?\\s?Y\\.?(?:\\s?(?:2d|3d))?",
];

const CITATION_RE = new RegExp(
  `\\b(\\d{1,4})\\s+(${REPORTERS.join("|")})\\s+(\\d{1,4})\\b`,
  "g",
);

// Federal statute / regulation cites: "18 U.S.C. 1030", "42 U.S.C. § 1983(a)",
// "42 U.S.C.A. § 1983", "17 CFR 240.10b-5", "17 C.F.R. § 240.10b-5". Title
// numbers are 1-54, so a leading one-or-two-digit volume is required (this is
// what keeps a bare case reporter like "347 U.S. 483" out of this pattern:
// there is no "C" after "U.S." there).
const FEDERAL_STATUTE_RE =
  /\b\d{1,2}\s+(?:U\.?\s?S\.?\s?C\.?(?:A\.?)?|C\.?\s?F\.?\s?R\.?)\s+(?:§+\s*)?\d[\w.-]*(?:\s*\([\w]+\))*/g;

// State code cites, anchored on a capitalized abbreviation cluster followed by
// a section symbol: "Cal. Civ. Code § 1950.5", "N.Y. CPLR § 213",
// "Tex. Bus. & Com. Code § 17.50", "Fla. Stat. § 95.11", "A.R.S. § 3-201.01".
// Requiring the "§" plus a capitalized cluster keeps ordinary prose and bare
// contract-clause references ("§ 5.2") out.
//
// The optional leading `\d{1,3}` captures a TITLE-FIRST code, where the title
// number precedes the abbreviation: "6 Del. C. § 2001" (Delaware), "11 Del. C.
// § 1201". Without it the extractor dropped the title and the resolver looked up
// a titleless "Del. C. § 2001", which cannot match (a given section exists across
// many titles). Correctly-formatted cites for codes that do NOT use a leading
// title (Cal./Fla./N.Y....) never have a digit here, so the group stays inert.
// The section body allows ":" so title:section codes keep their full number
// ("N.J.S.A. § 2C:43-6", "La. R.S. § 51:1431") instead of truncating at the colon.
const STATE_STATUTE_RE =
  /\b(?:\d{1,3}\s+)?(?:(?:[A-Z][A-Za-z.'&]{0,14}|&)\.?\s+){1,6}§+\s*\d[\w.:-]*(?:\s*\([\w]+\))*/g;

// A real state code cite carries an abbreviation-with-period ("Cal.", "N.Y.",
// "A.R.S.", "Fla.") or a code keyword. Requiring one keeps a document's own
// internal cross-references ("Agreement § 4.2") out of the statute results.
const STATE_CODE_SIGNAL_RE =
  /\b[A-Z][A-Za-z]{0,3}\.|(?:\bCode\b|\bStat(?:s|utes)?\b|\bAnn\b|\bCPLR\b|\bLaws\b|\bRev\.?\s?Stat)/;

// Cheap classifier used by the verifier to route a raw citation to the right
// endpoint without the extractor having to thread `kind` through the hook.
// A case reporter ("347 U.S. 483") contains none of these markers; a statute
// cite carries "U.S.C" / "C.F.R" / a section symbol / a code word.
const STATUTE_HINT_RE =
  /(?:U\.?\s?S\.?\s?C|C\.?\s?F\.?\s?R)\b|§|\bCode\b|\bStat(?:s|utes)?\b|\bCPLR\b/i;
















/** Coverage of the most recent extraction, so the UI can report the cap honestly. */









export const EXTRACT_CAP = 20;

/** True when a raw citation should be verified as a statute rather than a case. */
export function isStatuteCitation(raw        )          {
  return STATUTE_HINT_RE.test(raw);
}

function normalize(s        )         {
  return s.replace(/\s+/g, " ").trim();
}








function overlaps(hit     , taken       )          {
  return taken.some((t) => hit.start < t.end && t.start < hit.end);
}

function collect(re        , kind              , text        )        {
  const hits        = [];
  for (const m of text.matchAll(re)) {
    const whole = m[0];
    if (!whole) continue;
    const start = m.index ?? 0;
    hits.push({ raw: normalize(whole), start, end: start + whole.length, kind });
  }
  return hits;
}

/**
 * Extract unique case + statute citations from document text, with occurrence
 * counts. Deduped by normalized form and returned in document order; capped to
 * keep verification within rate limits. Federal statute spans are claimed
 * before state spans so a federal cite is never double-counted as a state one.
 * The full detected total is returned alongside hits.
 */
export function extractCaseCitations(text        , cap = EXTRACT_CAP) {
  const cases = collect(CITATION_RE, "case", text);
  const federal = collect(FEDERAL_STATUTE_RE, "statute", text);
  const state = collect(STATE_STATUTE_RE, "statute", text).filter((h) =>
    STATE_CODE_SIGNAL_RE.test(h.raw),
  );

  // Federal statute + case spans win over the broader state pattern so a
  // federal cite like "42 U.S.C. § 1983" is not re-captured as "U.S.C. § 1983".
  const claimed        = [...cases, ...federal];
  const stateKept = state.filter((h) => !overlaps(h, claimed));

  const ordered = [...claimed, ...stateKept].sort((a, b) => a.start - b.start);

  const byKey = new Map                           ();
  for (const h of ordered) {
    const key = h.raw.toLowerCase();
    const existing = byKey.get(key);
    if (existing) existing.count += 1;
    else
      byKey.set(key, {
        raw: h.raw,
        count: 1,
        kind: h.kind,
        context: snippetAround(text, h.start, h.end),
      });
  }

  const unique = Array.from(byKey.values());
  const capped = unique.slice(0, cap);
  return { hits: capped, detected: unique.length };
}

/** Sequential scans expose each coverage boundary, with cancellation passed to the source. */
export async function scanAuthority({ text, jurisdiction, occurrences = [], sources = {}, signal }) {
  let extraction = jurisdiction === 'US' ? extractCaseCitations(text) : null
  if (!extraction) {
    const unique = new Map()
    for (const occurrence of occurrences) {
      if (/^(?:IdCitation|SupraCitation|SupraNote|Ibid)$/.test(occurrence.kind)) continue
      const raw = occurrence.original.replace(/\s+/g, ' ').trim()
      const key = raw.toLowerCase()
      const previous = unique.get(key)
      if (previous) previous.count++
      else unique.set(key, { raw, count: 1, kind: /^(?:case_number|ECLI)$/.test(occurrence.kind) ? 'case' : 'statute',
        context: snippetAround(text, ...occurrence.span) })
    }
    extraction = { hits: [...unique.values()].slice(0, EXTRACT_CAP), detected: unique.size }
  }
  const { hits, detected } = extraction
  const rows = []
  const coverage = { detected, attempted: 0, completed: 0, cap: EXTRACT_CAP }
  let rateLimited = false
  for (const hit of hits) {
    signal?.throwIfAborted()
    const row = { ...hit, jurisdiction, existence: 'unknown', treatment: 'unknown', citationCount: null }
    const read = sources[hit.kind]
    if (rateLimited || !read) row.reason = rateLimited ? 'rate_limited_unchecked' : 'source_unavailable'
    else {
      coverage.attempted++
      try {
        const result = await read(hit, { jurisdiction, signal })
        signal?.throwIfAborted()
        if (result?.status === 429) throw Object.assign(new Error('rate limit'), { status: 429 })
        if (result?.jurisdiction === jurisdiction && result?.exact === true &&
            result?.sourceLocation && result?.sourceVersion) {
          row.existence = 'verified'
          row.sourceLocation = result.sourceLocation
          row.sourceVersion = result.sourceVersion
          row.citationCount = Number.isInteger(result.citationCount) ? result.citationCount : null
          coverage.completed++
          if (hit.kind === 'case' && sources.treatment) {
            try {
              const treatment = await sources.treatment(hit, { jurisdiction, signal, source: result })
              signal?.throwIfAborted()
              if (treatment?.jurisdiction === jurisdiction && treatment?.sourceLocation &&
                  treatment?.sourceVersion && ['good', 'caution', 'negative'].includes(treatment.status)) {
                row.treatment = treatment.status
                row.treatmentSource = treatment.sourceLocation
                row.treatmentVersion = treatment.sourceVersion
              }
            } catch (error) {
              signal?.throwIfAborted()
              rateLimited ||= error.status === 429
              row.treatmentReason = rateLimited ? 'rate_limited' : 'treatment_source_unavailable'
            }
          }
        } else if (result?.jurisdiction === jurisdiction && result?.status === 'no_match' && result.complete === true) {
          row.existence = 'no_match'
          coverage.completed++
        } else row.reason = result?.reason || 'source_did_not_confirm_identity'
      } catch (error) {
        signal?.throwIfAborted()
        rateLimited = error.status === 429
        row.reason = rateLimited ? 'rate_limited' : 'source_unavailable'
      }
    }
    rows.push(row)
  }
  return { rows, coverage }
}

