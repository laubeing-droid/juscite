const same=(saved,live)=>['caseId','threadId','sourceId','selectionId','revision','kind'].every(key=>
  saved?.[key]!=null&&String(saved[key])!==''&&String(saved[key])===String(live?.[key]))&&
  (saved.kind!=='video'||Number.isInteger(live.attempt)&&saved.attempt===live.attempt)

function readable(item){
  const quality=item.quality?.status??item.quality
  return !item.truncated&&!item.quality?.truncated&&(!quality||['not_evaluated','good','ok','ready','normal'].includes(quality))
}
export function canReuseIndexedDocument(saved,live){
  if(!same(saved,live)||!readable(live)||!readable(saved)||saved.coverage?.status!=='complete')return false
  if(live.kind==='video')return live.status==='completed'&&live.digest===true&&live.gaps===0&&live.ocrFailures===0
  const {ranges,total}=saved.coverage
  return live.status==='ready'&&total>0&&ranges?.length===1&&ranges[0][0]===0&&ranges[0][1]===total
}
export function buildAlreadyIndexedBlock(saved,live){
  if(!same(saved,live))return null
  const reusable=canReuseIndexedDocument(saved,live)
  const coverage={...saved.coverage,status:reusable?'complete':saved.coverage?.status==='pending'?'pending':'partial'}
  return {tag:'ALREADY_INDEXED_SUMMARY',caseId:live.caseId,threadId:live.threadId,selectionId:live.selectionId,
    sourceId:live.sourceId,revision:live.revision,kind:live.kind,coverage,reusable,
    ...(live.kind==='video'?{attempt:live.attempt}:{}),
    notice:reusable?'仅复用当前版已交付的提取结果。全文或核实请求须回读原件，未核图像和事实。':'未完整覆盖，检索命中不代表已通读。请分段回读并说明缺口。'}
}

export function initializeCoverage(db){
  db?.exec('CREATE TABLE IF NOT EXISTS workspace_read_coverage(case_id TEXT,thread_id TEXT,selection_id TEXT,revision TEXT,coverage TEXT,PRIMARY KEY(case_id,thread_id,selection_id,revision))')
}
export function coveragePointer(db,live,segment){
  if(live.kind==='video'){
    const complete=live.status==='completed'&&live.digest===true&&live.gaps===0&&live.ocrFailures===0
    return buildAlreadyIndexedBlock({...live,coverage:{status:complete?'complete':live.status==='partial'?'partial':'pending',
      stages:live.stages,gaps:live.gaps,ocrFailures:live.ocrFailures}},live)
  }
  if(!db)return null
  const key=[live.caseId,live.threadId,live.selectionId,String(live.revision)]
  const row=db.prepare('SELECT coverage FROM workspace_read_coverage WHERE case_id=? AND thread_id=? AND selection_id=? AND revision=?').get(...key)
  let coverage=row?JSON.parse(row.coverage):{status:'pending',ranges:[]}
  if(segment){
    const {total,start,end,missingPages}=segment
    const ranges=[]
    const spans=coverage.total===total?[...coverage.ranges]:[]
    if(end>start)spans.push([start,end])
    for(const [a,b] of spans.sort((x,y)=>x[0]-y[0])){
      const last=ranges.at(-1)
      if(last&&a<=last[1])last[1]=Math.max(last[1],b)
      else ranges.push([a,b])
    }
    const complete=readable(live)&&!missingPages.length&&ranges.length===1&&ranges[0][0]===0&&ranges[0][1]===total
    coverage={status:complete?'complete':'partial',unit:'unicode_codepoint',total,ranges,missingPages}
    db.prepare('INSERT OR REPLACE INTO workspace_read_coverage VALUES(?,?,?,?,?)').run(...key,JSON.stringify(coverage))
  }
  return buildAlreadyIndexedBlock({...live,coverage},live)
}
