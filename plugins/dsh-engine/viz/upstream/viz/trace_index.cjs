// Source fidelity belongs to the original sid, never to an inferred text match.
module.exports = function traceIndex(input, review, original) {
  const sources = new Map(input.sources.map((s,i) => [s.sid, {...s,quote:original.sources[i].quote,occurrence:original.sources[i].occurrence}]))
  const audits = new Map(review.map(r=>[r.id,r]))
  return [...input.events,...input.spans].map(row=>{
    const audit=audits.get(row.id)
    if(!audit) throw Error('workbench_review_missing')
    return {id:row.id,head:row.title+row.note,omitted:audit.omitted,hits:audit.hits,
      sources:row.src_sids.map(sid=>{
        const {document,locator,medium,pageSpan,quote,occurrence}=sources.get(sid)
        if(typeof quote!=='string'||quote.length>16000||occurrence!=null&&(!Number.isSafeInteger(occurrence)||occurrence<1))
          throw Error('workbench_source_invalid')
        return {sid,document,locator,medium,pageSpan,quote,occurrence}
      })}
  })
}
