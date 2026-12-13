import {call,fail,caseAccess,ids} from './groups.js'
export const page=(caseId,s,citationAction,hook)=>call('workspace/materials/source-page',{
  caseId,document:s.sourceDocId,revision:s.sourceRevision,page:s.page||1,archiveId:s.archiveId,citationAction
},hook)

export async function publish(materials,input,hook) {
  const {caseId,document,revision}=input
  await caseAccess(caseId,'edit',hook)
  ids([document,revision])
  const source={sourceDocId:document,sourceRevision:revision}
  const original=await page(caseId,source,'publish',hook)
  const profile={}
  for(const key of ['kind','jurisdiction','purpose','maintainer','checkedAt','source','author','number','effectiveDate','court','topic']) {
    const value=input.profile?.[key]
    if(value===undefined||value==='')continue
    if(typeof value!=='string'||value.length>250)fail('qa_profile_invalid')
    profile[key]=value.trim()
  }
  const chunks=[],positions=[]
  function add(text,position) {
    for(let i=0;i<text.length;i+=1500){
      const content=text.slice(i,i+1500)
      if(!content.trim())continue
      positions.push({...position,chunkIndex:chunks.length,anchorText:content.slice(0,100)})
      chunks.push({content,metadata:{profile}})
    }
  }
  if(original.documentText){
    const {text,blocks}=original.documentText
    if(original.extension==='.txt') text.split(/\r?\n/).forEach((line,i)=>add(line,{locatorType:'line',lineStart:i+1,lineEnd:i+1}))
    else if(blocks.length) blocks.forEach((block,i)=>add(block.content||'',{
      locatorType:'paragraph',paragraphIndex:block.positionRef?.index??i}))
    else add(text,{locatorType:'document'})
  }else for(const p of original.pages){
    const loc={pageNumber:p.page,locatorType:'page',contentSource:p.source}
    const rows=p.layout?.blocks?.map(b=>{
      const [x,y,right,bottom]=b.bbox??[]
      return {text:b.text,rect:{x,y,width:right-x,height:bottom-y,pageWidth:p.layout.width,pageHeight:p.layout.height,space:'image'}}
    })??p.lines
    const text=p.text||''
    if(!rows?.length){ add(text,loc);continue }
    // 仅使用原提取块与页文本可逐字对齐的框，保留块间所有文字。
    let last=0
    const ranges=[]
    for(const row of rows){
      if(!row.text?.trim())continue
      const start=text.indexOf(row.text,last)
      if(start<0)continue
      last=start+row.text.length
      if(row.rect)ranges.push({start,end:last,rect:row.rect})
    }
    for(let i=0;i<text.length;i+=1050){
      const rects=ranges.filter(r=>r.start<i+1050&&r.end>i).map(r=>r.rect)
      add(text.slice(i,i+1050),{...loc,bbox:rects.length?rects:null})
    }
  }
  if(!chunks.length)fail('qa_text_unavailable',409)
  return materials.commitIndex({caseId,documentId:'qa-'+encodeURIComponent(caseId)+'-'+document,title:original.title,
    sourceDocumentId:document,sourceRevision:revision,chunks,positions},
    {...hook,readRevision:async()=>{await caseAccess(caseId,'edit',hook);return (await page(caseId,source,'check',hook)).revision}})
}

export async function live(items,caseId,hook) {
  const docs=new Map()
  for(const item of items) {
    if(!item.documentId?.startsWith('qa-')||docs.has(item.documentId))continue
    docs.set(item.documentId,item)
    await page(caseId,item,'check',hook)
  }
}

