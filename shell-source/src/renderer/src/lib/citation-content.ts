import type { ChatBlock, DocumentCitationSource } from '../agent/types'

const OPEN = '<CITATIONS>'
const BLOCK = /<CITATIONS>\s*([\s\S]*?)\s*<\/CITATIONS>/
type State = { rawBody:string; cleanBody:string; tail:string; opened:boolean; refs:DocumentCitationSource[] }

export function parseCitationTail(chunk:string, state?:State): State {
  const rawBody=(state?.rawBody??'')+chunk
  const combined=(state?.tail??'')+chunk
  const marker=combined.indexOf(OPEN)
  if(state?.opened||marker>=0){
    const cleanBody=state?.opened?state.cleanBody:((state?.cleanBody??'')+combined.slice(0,marker)).trimEnd()
    const match=rawBody.match(BLOCK)
    let refs:DocumentCitationSource[]=[]
    if(match){
      try { refs=resolveCitationRefs(JSON.parse(match[1])) }
      catch(error){if(!(error instanceof SyntaxError))throw error}
    }
    return {rawBody,cleanBody,opened:true,tail:'',refs}
  }
  let keep=Math.min(OPEN.length-1,combined.length)
  while(keep&&!combined.endsWith(OPEN.slice(0,keep)))keep--
  return {rawBody,cleanBody:(state?.cleanBody??'')+combined.slice(0,combined.length-keep),
    tail:combined.slice(combined.length-keep),opened:false,refs:[]}
}

export function stripCitationTags(body:string,declared=false):string {
  return declared?parseCitationTail(body).cleanBody:body
}

export function resolveCitationRefs(value:unknown,caseId?:string,trusted=false):DocumentCitationSource[]{
  if(!Array.isArray(value))return []
  const refs:DocumentCitationSource[]=[]
  for(const row of value.slice(0,50)){
    if(!row||!Number.isSafeInteger(row.ref)||row.ref<1||row.ref>50||row.quotes!==undefined)continue
    const sourceId=row.document_id??row.sourceID??row.sourceId??row.doc_id
    const revision=row.revision??row.version
    const quote=typeof row.quote==='string'?row.quote:undefined
    const loc=row.locator??row
    const kind=typeof row.kind==='string'&&['document','law','case','knowledge'].includes(row.kind)?row.kind:
      row.kind||row.tier&&row.tier!=='tool'?'unknown':sourceId?'document':'unknown'
    const locator:DocumentCitationSource['locator']=loc.sheet&&loc.cell?{kind:'sheet-cell',sheet:String(loc.sheet),cell:String(loc.cell),mergedRange:typeof loc.mergedRange==='string'?loc.mergedRange:undefined}:
      Number.isSafeInteger(loc.page)&&loc.page>0?{kind:'page',page:loc.page,endPage:Number.isSafeInteger(loc.endPage)?loc.endPage:undefined,printPage:Number.isSafeInteger(loc.printPage)?loc.printPage:undefined}:
      {kind:loc.kind==='unpaginated'||Number.isSafeInteger(loc.start)?'unpaginated':'unknown'}
    const bound=typeof sourceId==='string'&&sourceId.length>0&&((typeof revision==='string'&&revision.length>0)||(Number.isSafeInteger(revision)&&revision>0))
    const literal=trusted&&bound&&kind==='document'&&quote?.trim()&&row.verifyStatus==='verified'&&
      (row.quoteSupported===true||row.verified===true&&row.source_excerpt===quote&&row.needs_correction===false&&!quote.includes('...')&&!quote.includes('…'))
    refs.push({ref:row.ref,kind,caseId,sourceId:typeof sourceId==='string'?sourceId:'',revision:bound?revision:undefined,locator,quote,
      document_id:typeof row.document_id==='string'?row.document_id:typeof row.doc_id==='string'?row.doc_id:undefined,
      title:typeof row.title==='string'?row.title:undefined,articleNo:typeof row.articleNo==='string'?row.articleNo:undefined,
      asOf:typeof row.asOf==='string'?row.asOf:undefined,reason:typeof row.reason==='string'?row.reason:undefined,
      sourceRead:trusted&&bound&&(row.sourceRead===true||row.verified===true),
      verifyStatus:literal?'verified':'UNKNOWN',legalEffect:trusted&&kind==='law'&&['ALLOWED','BLOCKED'].includes(row.legalEffect)?row.legalEffect:'UNKNOWN'})
  }
  return refs
}

export function citationBody(blocks:ChatBlock[],rawBody:string){
  const record=blocks.filter(b=>b.kind==='tool'&&b.status==='success'&&b.meta?.citationProtocol==='CITATIONS').at(-1)
  if(record?.kind!=='tool'){
    const result=blocks.filter(b=>b.kind==='tool'&&b.status==='success'&&b.meta?.refs?.length).at(-1)
    return result?.kind==='tool'?{text:rawBody,refs:result.meta?.refs}:{text:rawBody}
  }
  const {cleanBody,refs:generated}=parseCitationTail(rawBody)
  const byRef=new Map((record.meta?.refs??[]).map(ref=>[ref.ref,ref]))
  for(const ref of generated)if(!byRef.has(ref.ref))byRef.set(ref.ref,ref)
  return {text:cleanBody,cleanBody,rawBody,refs:[...byRef.values()]}
}

export function locatePageQuote(text:string,quote:string){
  const fold=(s:string)=>s.replace(/[！-～]/g,c=>String.fromCharCode(c.charCodeAt(0)-65248)).replace(/\u3000/g,' ')
  const body=fold(text),needle=fold(quote)
  const start=body.indexOf(needle)
  if(!needle.trim()||start<0)return {status:'mismatch'}
  if(body.indexOf(needle,start+1)>=0)return {status:'ambiguous'}
  const end=start+needle.length
  return {status:text.slice(start,end)===quote?'exact':'candidate',charStart:start,charEnd:end}
}

type Node = {type:string;value?:string;url?:string;children?:Node[]}
export function markerLinks(refs:DocumentCitationSource[]){
  return ()=>function visit(node:Node):void{
    if(!Array.isArray(node.children)||['link','linkReference','inlineCode','code'].includes(node.type))return
    node.children=node.children.flatMap(child=>{
      if(child.type!=='text'||!child.value){visit(child);return [child]}
      const result:Node[]=[]
      let index=0
      for(const m of child.value.matchAll(/\[(?:资料)?(\d+)\]/g)){
        if(!refs.some(ref=>ref.ref===Number(m[1])))continue
        result.push({type:'text',value:child.value.slice(index,m.index)},
          {type:'link',url:'#juscite-ref-'+m[1],children:[{type:'text',value:m[0]}]})
        index=m.index+m[0].length
      }
      return [...result,{type:'text',value:child.value.slice(index)}]
    })
  }
}
