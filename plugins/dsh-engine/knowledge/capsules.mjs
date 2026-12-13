const words = text => new Set(text.toLowerCase().match(/[a-z0-9]+|[\p{Script=Han}]/gu) ?? [])
const isOriginal = hit => Boolean(hit.sourceDocumentId && hit.sourceRevision && !hit.summary && hit.sourceType !== 'summary')
function dayOf(hit) {
  if (Number.isFinite(hit.documentDate)) {
    const d = new Date(hit.documentDate * 1000)
    if (Number.isFinite(+d)) return d.toISOString().slice(0,10)
  }
  const day = hit.documentDate?.match?.(/^\d{4}-\d\d-\d\d$/)?.[0]
  if (day && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day)) return day
  return null
}

export function rankByPurpose(hits, {purpose,query,targetId}) {
  const terms = words(query)
  return hits.map(hit => {
    const exact = Boolean(targetId && [hit.chunkId,hit.sourceDocumentId,hit.articleId].includes(targetId))
    const overlap = words(hit.content).intersection(terms).size / Math.max(1,terms.size)
    const day = dayOf(hit)
    const gaps = []
    if (!isOriginal(hit)) gaps.push('source_unverified')
    if (hit.contradiction) gaps.push('contradiction')
    if (hit.stale || hit.expired) gaps.push('freshness')
    if (purpose === 'timeline' && !day) gaps.push('missing_date')
    return {...hit,assessment:{exact,overlap,day,gaps,original:isOriginal(hit)}}
  }).sort(({assessment:a},{assessment:b}) =>
    (purpose === 'timeline' ? Number(!!b.day)-Number(!!a.day) || (a.day ?? '').localeCompare(b.day ?? '') : Number(b.original)-Number(a.original))
    || Number(b.exact)-Number(a.exact) || b.overlap-a.overlap)
}

export function matchDuties(hits,duties) {
  return duties.map(duty => {
    const sources = hits.filter(h => h.content.includes(duty) && h.sourceRevision && h.chunkId)
      .map(h => ({chunkId:h.chunkId,revision:h.sourceRevision}))
    return {duty,sources,status:sources.length ? 'candidate' : 'gap'}
  })
}

// 每个候选均保留来源与未入选原因。按 UTF-8 字节切片，绝不截断码点。
export function applyPurposeBudget(ranked,budget=400) {
  let left = Math.max(0,Math.min(400,Math.trunc(budget)))
  return ranked.map(({chunkId,sourceRevision,content,assessment},index) => {
    const allowance = Math.floor(left / Math.min(3,ranked.length-index))
    let text = '', used = 0
    for (const ch of content) {
      const width = Buffer.byteLength(ch)
      if (used + width > allowance) break
      text += ch
      used += width
    }
    left -= used
    return {chunkId,sourceRevision,assessment,text,reason:!text?'budget_exhausted':text!==content?'truncated':null}
  })
}
