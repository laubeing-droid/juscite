export const MAX_CITATIONS = 50;
export const CITE_SOURCES_TOOL_NAME = "cite_sources";

const CITATION_MARKER = /\[(\d+(?:,\s*\d+)*)\]/g;

/**
 * The refs the answer's markers use that no recorded citation backs, in
 * ascending order. A number past the citation cap ([2024]) is not a ref.
 */
export function unrecordedMarkerRefs(
  answer,
  recorded,
) {
  const known = new Set(recorded);
  const missing = new Set();
  for (const [, refs] of answer.matchAll(CITATION_MARKER)) {
    for (const ref of refs.split(",").map(Number)) {
      if (ref >= 1 && ref <= MAX_CITATIONS && !known.has(ref)) missing.add(ref);
    }
  }
  return [...missing].sort((a, b) => a - b);
}

/**
 * What the model is told when its finished answer has unrecorded markers.
 * A notice, not an order: a bracketed number can be part of a quote, a
 * paragraph reference or a footnote rather than a citation marker.
 */
export function unrecordedMarkersNotice(refs) {
  const markers = refs.map((ref) => `[${ref}]`).join(", ");
  const one = refs.length === 1;
  return `Note: your answer contains ${markers}, which ${one ? "looks like a citation marker" : "look like citation markers"}, but no citation was recorded for ${one ? "it" : "them"}. If ${one ? "it is a citation" : "any of them are citations"}, record ${one ? "it" : "those"} with ${CITE_SOURCES_TOOL_NAME} under the same ref, quoting the passage that supports the claim. If ${one ? "it is" : "they are"} part of the text for another reason, such as a quote, a paragraph reference or a footnote, no action is needed. Your answer has already been sent, so do not write anything further.`;
}

/**
 * A cite_sources input limited to adding `refs`. After the answer has been
 * sent, a late call may only record what it left out: dropping or replacing
 * a citation would change one the user has already seen.
 */
export function onlyAddingRefs(
  input,
  refs,
) {
  const entries = input?.citations;
  return {
    citations: Array.isArray(entries)
      ? entries.filter((entry) => {
          const ref = entry?.ref;
          return typeof ref === "number" && refs.has(ref);
        })
      : [],
  };
}


const validRef = n => Number.isSafeInteger(n) && n>=1 && n<=MAX_CITATIONS

// Use the ledger's actual successful tool calls. Never restore a prior verification flag.
export function getTurnRefs(turn,caseId) {
  const rows = new Map()
  const calls = new Map()
  for (const item of turn.items) {
    if (item.turnId!==turn.id || item.threadId!==turn.threadId || item.toolName!==CITE_SOURCES_TOOL_NAME || item.background) continue
    if (item.kind==='tool_call') {
      calls.set(item.callId,item.arguments)
      continue
    }
    if (item.kind!=='tool_result' || item.status!=='completed' || item.isError || item.role!=='tool') continue
    const args = calls.get(item.callId)
    if (args?.caseId!==caseId) continue
    let output = item.output
    if (typeof output==='string') {
      try { output=JSON.parse(output) } catch { return null }
    }
    if (output?.recorded!==true || output.caseId!==caseId) continue
    if (![output.refs,output.changed,output.dropped,args.refs].every(Array.isArray)) return null
    for (const ref of output.dropped) rows.delete(ref)
    for (const entry of args.refs??[]) {
      const row = output.refs.find(value=>value.ref===entry.ref)
      if (row && output.changed.includes(entry.ref)) rows.set(entry.ref,{...entry,revision:row.revision})
    }
  }
  return [...rows.values()]
}

export function createCitationRecorder({getTurnRefs,setTurnRefs,verify}) {
  return async function record({refs=[],drop_refs=[],answer=''}) {
    const previous = getTurnRefs()
    if (!previous) return {recorded:false,reason:'citation_history_unreadable'}
    const byRef = new Map(previous.map(entry=>[entry.ref,entry]))
    if (!Array.isArray(refs)||!Array.isArray(drop_refs)||!drop_refs.every(validRef)||
        refs.some(entry=>!validRef(entry?.ref))||new Set(refs.map(r=>r.ref)).size!==refs.length||
        refs.some(r=>drop_refs.includes(r.ref))) return {recorded:false,reason:'citation_invalid_refs'}
    const missing = unrecordedMarkerRefs(answer,byRef.keys())
    if (answer) {
      const allowed = onlyAddingRefs({citations:refs},new Set(missing)).citations
      if (drop_refs.length || allowed.length!==refs.length) return {recorded:false,reason:'citation_after_answer_add_only'}
    }
    for (const ref of drop_refs) byRef.delete(ref)
    for (const entry of refs) byRef.set(entry.ref,entry)
    const checked = []
    for (const entry of byRef.values()) checked.push(await verify(entry))
    const unrecorded = unrecordedMarkerRefs(answer,byRef.keys())
    const result = setTurnRefs({recorded:true,changed:refs.map(r=>r.ref),dropped:drop_refs,refs:checked,
      missing:unrecorded,notice:unrecorded.length?unrecordedMarkersNotice(unrecorded):undefined})
    // Keep the persisted object below the host's 8000-character truncation boundary.
    if (JSON.stringify(result).length>7400) return {recorded:false,reason:'citation_result_limit'}
    return result
  }
}
