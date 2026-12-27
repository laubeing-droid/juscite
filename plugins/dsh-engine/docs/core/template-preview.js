// Deterministic template placeholder preview engine (extracted from docs/index.js).

function locateProposal(entryIndex, proposal, paragraphs) {
  const quote = String(proposal?.quote ?? '')
  const variable = String(proposal?.variable ?? proposal?.key ?? '').trim()
  if (quote === '') return { error: { entryIndex, code: 'missing_quote', message: '提案缺少 quote（原文引句）' } }
  if (variable === '' || /[{}]/.test(variable)) return { error: { entryIndex, code: 'invalid_variable', message: '提案 variable 为空或含花括号' } }
  const explicitParagraph = proposal?.paragraph_index ?? proposal?.paragraphIndex
  let targetParagraphs
  if (explicitParagraph !== undefined && explicitParagraph !== null) {
    const pIndex = Number(explicitParagraph)
    if (!Number.isInteger(pIndex) || pIndex < 0 || pIndex >= paragraphs.length) {
      return { error: { entryIndex, code: 'paragraph_out_of_range', message: `段落序号越界：${String(explicitParagraph)}` } }
    }
    targetParagraphs = [pIndex]
  } else {
    targetParagraphs = paragraphs.map((_, index) => index)
  }
  const hits = []
  for (const pIndex of targetParagraphs) {
    const text = paragraphs[pIndex]
    for (let from = 0; ;) {
      const at = text.indexOf(quote, from)
      if (at < 0) break
      hits.push({ paragraphIndex: pIndex, offset: at })
      from = at + Math.max(1, quote.length)
    }
  }
  const occurrenceRaw = proposal?.occurrence ?? proposal?.occurrence_index ?? proposal?.occurrenceIndex
  let hit
  if (occurrenceRaw === undefined || occurrenceRaw === null) {
    if (!hits.length) return { error: { entryIndex, code: 'quote_not_found', message: `原文未找到引句：${quote.slice(0, 40)}` } }
    if (hits.length > 1) return { error: { entryIndex, code: 'ambiguous_quote', message: `原文引句出现 ${hits.length} 次，须指定 occurrence（出现次序）`, occurrences: hits.length } }
    hit = { ...hits[0], occurrenceIndex: 0, occurrences: 1 }
  } else {
    const occ = Number(occurrenceRaw)
    if (!Number.isInteger(occ) || occ < 0) return { error: { entryIndex, code: 'invalid_occurrence', message: 'occurrence 必须是非负整数' } }
    if (!hits.length) return { error: { entryIndex, code: 'quote_not_found', message: `原文未找到引句：${quote.slice(0, 40)}` } }
    if (occ >= hits.length) return { error: { entryIndex, code: 'occurrence_out_of_range', message: `该引句仅出现 ${hits.length} 次，occurrence ${occ} 越界`, occurrences: hits.length } }
    hit = { ...hits[occ], occurrenceIndex: occ, occurrences: hits.length }
  }
  return { located: { entryIndex, quote, variable, paragraph_index: hit.paragraphIndex, offset: hit.offset, occurrence: hit.occurrenceIndex, occurrences: hit.occurrences } }
}

function checkOverlaps(byParagraph) {
  for (const [pIndex, items] of byParagraph.entries()) {
    const sorted = items.slice().sort((a, b) => a.offset - b.offset)
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i].offset < sorted[i - 1].offset + sorted[i - 1].quote.length) {
        return { ok: false, code: 'overlapping_proposals', errors: [{ code: 'overlapping_proposals', message: `段落 ${pIndex} 的多个提案相互重叠` }], batch_rejected: true, applied: 0 }
      }
    }
  }
  return null
}

export function computeTemplatePreview(paragraphsInput, proposalsInput) {
  const paragraphs = Array.isArray(paragraphsInput) ? paragraphsInput.map((p) => String(p ?? '')) : String(paragraphsInput ?? '').split(/\r?\n/)
  const proposals = Array.isArray(proposalsInput) ? proposalsInput : []
  if (proposals.length === 0) return { ok: false, code: 'proposals_required', errors: [{ code: 'proposals_required', message: '至少需要一条占位符替换提案' }], batch_rejected: true }
  const errors = [], located = []
  for (const [entryIndex, proposal] of proposals.entries()) {
    const res = locateProposal(entryIndex, proposal, paragraphs)
    if (res.error) errors.push(res.error)
    else located.push(res.located)
  }
  if (errors.length > 0) return { ok: false, code: errors[0].code, errors, batch_rejected: true, applied: 0 }
  const byParagraph = new Map()
  for (const item of located) {
    if (!byParagraph.has(item.paragraph_index)) byParagraph.set(item.paragraph_index, [])
    byParagraph.get(item.paragraph_index).push(item)
  }
  const overlapErr = checkOverlaps(byParagraph)
  if (overlapErr) return overlapErr
  const out = paragraphs.slice()
  const placeholders = []
  for (const item of located.slice().sort((a, b) => a.paragraph_index - b.paragraph_index || a.offset - b.offset)) {
    if (!placeholders.includes(item.variable)) placeholders.push(item.variable)
  }
  for (const [pIndex, items] of byParagraph.entries()) {
    let text = out[pIndex]
    for (const item of items.slice().sort((a, b) => b.offset - a.offset)) {
      text = text.slice(0, item.offset) + `{{${item.variable}}}` + text.slice(item.offset + item.quote.length)
    }
    out[pIndex] = text
  }
  return { ok: true, preview_body: out.join('\n'), placeholders, applied: located.length, proposals: located, batch_rejected: false }
}
