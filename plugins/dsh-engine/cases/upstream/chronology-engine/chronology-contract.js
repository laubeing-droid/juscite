/**
 * Matter-local chronology contracts. Dates describe the source's precision;
 * evidence verification is a text match, never a finding that an event is true.
 *
 * 来源：upstream-docs（GPL-3.0）upstream-docs/lib/chronology.ts（20261206_克隆，335 行）
 * TS→JS 类型擦除转写（P07-W03/A1135）；类型标注改 JSDoc typedef，全部类型守卫/
 * 纯函数/常量逐函数保留（validChronology 系列在 chronology-store.js，本件=契约与
 * 纯函数）。源英文日期别名/规则不冒充通用中文规则；中文日期归一分支见
 * chronology-generation.js normaliseChronologyDate 本包节。逐函数对应见
 * plugins/dsh-engine/PROVENANCE.md P07-W03 节。许可与义务：GPL-3.0，
 * 本目录 LICENSE.txt = upstream-docs 仓库根 LICENSE 全文原样复制。
 *
 * @typedef {"all-cleared"|"mixed"|"stop"} ChronologyPrivilege
 * @typedef {{
 *   original: string,
 *   precision: "exact"|"approximate"|"month"|"year"|"ambiguous"|"relative"|"undated",
 *   start?: string, end?: string,
 *   rangeKind?: "duration"|"uncertainty",
 *   time?: string, timezone?: string, qualifier?: string, documentDate?: string,
 *   anchorFreshness?: "current"|"stale"|"unavailable",
 *   anchorIssue?: string,
 *   relative?: {
 *     expression: string, anchorDocument: string, anchorDate?: string,
 *     anchorSourceId?: string, anchorVersion?: string, offsetDays?: number,
 *     calculation?: string,
 *     interpretation?: "document-stated"|"legal-interpretation",
 *   },
 *   correction?: { original: ChronologyDate, at: number, actor: string },
 * }} ChronologyDate
 * @typedef {{
 *   id: string, documentName: string, sourceId: string, version: string,
 *   excerpt: string, section: string, charStart: number, charEnd: number,
 *   verified: boolean,
 *   freshness: "current"|"stale"|"unavailable"|"unverified",
 *   provenance: "source"|"supplied-chronology",
 *   sourceKind?: string, issue?: string,
 * }} ChronologyEvidence
 * @typedef {{ name: string, canonicalName: string, status: "supported"|"uncertain", evidenceIds: string[] }} ChronologyNameAssociation
 * @typedef {{
 *   id: string, title: string, detail: string, date: ChronologyDate,
 *   evidence: ChronologyEvidence[], attribution?: string,
 *   privilege: "cleared"|"uncertain"|"privileged"|"not-privileged",
 *   significance: "key"|"relevant"|"background",
 *   people: string[], nameAssociations?: ChronologyNameAssociation[],
 *   status: "reported"|"scheduled"|"required", obligationId?: string, gaps: string[],
 * }} ChronologyAccount
 * @typedef {{
 *   id: string, title: string, detail: string, date: ChronologyDate,
 *   accounts: ChronologyAccount[], origin: "generated"|"manual",
 *   original?: { title: string, detail: string, date: ChronologyDate },
 *   reviewed: boolean, reviewedAt?: number, reviewedBy?: string,
 *   opened: boolean, hidden: boolean, key: boolean, disputed: boolean,
 *   dispute?: string, note: string, lawyerEdited: boolean,
 *   createdAt: number, updatedAt: number, previousIds: string[],
 *   supersededBy?: string[],
 * }} ChronologyEvent
 * @typedef {{
 *   sourceId: string, documentName: string, version: string,
 *   status: "pending"|"processing"|"complete"|"partial"|"failed"|"unreadable"|"unsupported"|"removed",
 *   uploaded: boolean, textExtracted: boolean, sections: number,
 *   processedSections: number[], completedKeys: string[], events: number,
 *   issues: string[], suppliedChronology: boolean,
 * }} ChronologyCoverage
 * @typedef {{
 *   id: string, kind: "addition"|"amendment"|"conflict"|"removal"|"merge"|"split",
 *   targetIds: string[], baseEventHashes: Record<string, string>,
 *   sourceSetKey?: string, events: ChronologyEvent[], reason: string,
 *   recommendation: string, status: "pending"|"deferred"|"accepted"|"kept",
 *   origin: "refresh"|"chat"|"source-date", createdAt: number,
 *   decidedAt?: number, actor?: string,
 * }} ChronologyProposal
 * @typedef {{
 *   id: string, mode: "initial"|"refresh",
 *   status: "running"|"stopped"|"failed"|"complete",
 *   privilege: Exclude<ChronologyPrivilege, "stop">, startedAt: number,
 *   completedAt?: number, model?: string, sourceKeys: string[],
 *   completedKeys: string[], errors: string[],
 *   usage?: { input: number, output: number, cost?: number },
 * }} ChronologyRun
 * @typedef {{
 *   status: "unknown"|"relevant"|"irrelevant"|"insufficient"|"hidden"|"later",
 *   reason: string, assessedKey?: string, dismissedKey?: string, assessedAt?: number,
 * }} ChronologySuggestion
 * @typedef {{ id: string, at: number, actor: string, action: string, eventIds: string[], detail?: string }} ChronologyHistory
 * @typedef {{
 *   schemaVersion: 1, revision: number, created: boolean,
 *   events: ChronologyEvent[], coverage: ChronologyCoverage[],
 *   proposals: ChronologyProposal[],
 *   sourceDates: Record<string, {
 *     date: string, at: number, actor: string, sourceId?: string,
 *     version?: string, freshness?: "current"|"stale"|"unavailable", issue?: string,
 *   }>,
 *   suggestion: ChronologySuggestion, run?: ChronologyRun,
 *   history: ChronologyHistory[], framing: string, gaps: string[],
 * }} Chronology
 * @typedef {{
 *   type: "open"|"review"|"edit"|"note"|"key"|"hide"|"dispute"|"add"|"merge"|"split"|"source-date"|"invitation"|"discard-refresh",
 *   eventId?: string, reviewed?: boolean, title?: string, detail?: string,
 *   date?: ChronologyDate, note?: string, key?: boolean, hidden?: boolean,
 *   dispute?: string, disputed?: boolean, eventIds?: string[],
 *   parts?: { title: string, detail: string, date: ChronologyDate, accountIds: string[] }[],
 *   preview?: boolean, documentName?: string,
 *   date?: ChronologyDate | string,
 *   choice?: "hide"|"later"|"show",
 * }} ChronologyAction
 * @typedef {"accept"|"keep"|"defer"} ChronologyDecision
 */

export function chronologyNeedsAttention(event) {
  return (
    event.disputed ||
    (event.date.anchorFreshness !== undefined && event.date.anchorFreshness !== "current") ||
    (event.origin === "generated" && event.accounts.length === 0) ||
    event.accounts.some(
      (a) =>
        (a.date.anchorFreshness !== undefined && a.date.anchorFreshness !== "current") ||
        a.evidence.length === 0 ||
        a.evidence.some((e) => !e.verified || e.freshness !== "current"),
    )
  )
}

export function chronologyCounters(state) {
  const visible = state.events.filter((e) => !e.hidden)
  return {
    new: visible.filter((e) => !e.opened).length,
    unreviewed: visible.filter((e) => !e.reviewed).length,
    attention: visible.filter(chronologyNeedsAttention).length,
    updates: state.proposals.filter((p) => p.status === "pending" || p.status === "deferred").length,
    sources: state.coverage.filter((c) => c.status !== "complete").length,
  }
}

/** A model-supplied day count is usable only when the recorded expression
 * supplies the same explicit calendar-day rule. Business/calendar conventions
 * and legal interpretations need a lawyer rather than a guessed conversion. */
export function chronologyCalendarDayOffset(relative) {
  const expression = relative.expression.toLocaleLowerCase()
  if (
    relative.interpretation === "legal-interpretation" ||
    /business|working|court|statut|under\s+(?:the\s+)?law|except|excluding|inclusive|exclusive|weekend|holiday|clear\s+days|hundred|thousand|million|\bor\b|\bbetween\b/.test(
      expression,
    )
  )
    return
  const numeric = expression.match(
    /\b(\d+|(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?)\s+(?:calendar\s+)?days?\s+(after|before|from|of)\b/,
  )
  if (!numeric || relative.offsetDays === undefined) return
  const words = {
    zero: 0,
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    eleven: 11,
    twelve: 12,
    thirteen: 13,
    fourteen: 14,
    fifteen: 15,
    sixteen: 16,
    seventeen: 17,
    eighteen: 18,
    nineteen: 19,
    twenty: 20,
    thirty: 30,
    forty: 40,
    fifty: 50,
    sixty: 60,
    seventy: 70,
    eighty: 80,
    ninety: 90,
  }
  const count = /^\d+$/.test(numeric[1])
    ? Number(numeric[1])
    : numeric[1].split(/[ -]/).reduce((sum, word) => sum + (words[word] ?? NaN), 0)
  const days = count * (numeric[2] === "before" ? -1 : 1)
  return days === relative.offsetDays && Math.abs(days) <= 36525 ? days : undefined
}

/** Supported aliases need an explicit identity/defined-name phrase. Names
 * merely appearing in one passage never establish that they are the same party. */
export function supportedNameAssociationQuote(name, canonicalName, quote) {
  if (
    !name.trim() ||
    !canonicalName.trim() ||
    name === canonicalName ||
    !quote.includes(name) ||
    !quote.includes(canonicalName)
  )
    return false
  const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const whole = (value) => `(?<![\\p{L}\\p{N}_])${escape(value)}(?![\\p{L}\\p{N}_])`
  for (const [from, to] of [
    [name, canonicalName],
    [canonicalName, name],
  ]) {
    const left = whole(from),
      right = whole(to)
    const defined = new RegExp(`${left}\\s*\\(\\s*(?:the\\s+)?["'“‘]${right}["'”’]\\s*\\)`, "iu")
    const explicit = new RegExp(
      `${left}\\s*[,;(]?\\s*(?:(?:(?:is|was|are|were)\\s+)?(?:(?:also|formerly|now|previously)\\s+)?(?:known\\s+as|referred\\s+to\\s+as|defined\\s+as)|(?:(?:is|was|are|were)\\s+|also\\s+)called|a\\.?k\\.?a\\.?|alias)\\s+["'“‘]?${right}`,
      "iu",
    )
    for (const expression of [defined, explicit]) {
      const match = expression.exec(quote)
      if (!match) continue
      const preceding = quote.slice(Math.max(0, match.index - 70), match.index)
      if (
        /\b(?:not|never|den(?:y|ies|ied)|disput(?:e|es|ed)|incorrect(?:ly)?|mistaken(?:ly)?|false|untrue)\b[^.!?;\n]{0,60}$/i.test(
          preceding,
        )
      )
        continue
      return true
    }
  }
  return false
}

export const SUPPLIED_CHRONOLOGY_EVIDENCE_ISSUE =
  "Supported by a supplied chronology. Its underlying original source has not been independently established by this passage."

/** Explicit intake provenance survives filenames that do not say chronology. */
export function isSuppliedChronologySource(name, sourceProvenance) {
  return sourceProvenance === "supplied-chronology" || isSuppliedChronologyName(name)
}

/** Recognise clearly named supplied chronologies without inferring a document's
 * role from its contents. Source registration/access is checked by the caller. */
export function isSuppliedChronologyName(name) {
  if (/[\\/]/.test(name) || !/\.(?:md|markdown|docx|pdf|xlsx|eml|msg)$/i.test(name)) return false
  const stem = name.slice(0, name.lastIndexOf(".")).normalize("NFKC")
  const tokens = stem
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .replace(/(\p{L})(\p{N})/gu, "$1 $2")
    .replace(/(\p{N})(\p{L})/gu, "$1 $2")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase()
    .split(/\s+/)
  return (
    tokens.some((token) => token === "chronology" || token === "chronologies") &&
    !tokens.some((token) => /^(?:guides?|templates?|instructions?|requests?|checklists?)$/.test(token))
  )
}
