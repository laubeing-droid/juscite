import {pinyin} from './vendor/pinyin-pro/index.mjs'

export function normalizeProjectTerms(raw){
  const seen=new Set(),terms=[]
  const omitted={duplicate:0,length:0,count:0,bytes:0}
  let bytes=2
  for(const item of raw){
    const term=typeof item==='string'?item.trim():''
    if(term.length<2||term.length>32){omitted.length++;continue}
    if(seen.has(term)){omitted.duplicate++;continue}
    seen.add(term)
    const cost=Buffer.byteLength(JSON.stringify(term))+(terms.length?1:0)
    if(terms.length>=200){omitted.count++;continue}
    if(bytes+cost>16384){omitted.bytes++;continue}
    bytes+=cost;terms.push(term)
  }
  return {terms,omitted,bytes}
}
export function getProjectTerms(caseId,record,additional=''){
  if(!caseId||record?.id!==caseId)throw Error('video_case_required')
  const parties=Array.isArray(record.parties)?record.parties:[]
  return normalizeProjectTerms([record.court,record.caseNumber,record.caseNo,record.case_no,record.clientName,record.party,
    ...parties.filter(p=>!(p.caseId||p.case_id)||(p.caseId||p.case_id)===caseId).map(p=>p.name),
    ...String(additional).split(/[,，、;\n；]+/)].filter(Boolean))
}
const digits='零一二三四五六七八九'
function keys(text){
  const clean=text.replace(/[〇零一二三四五六七八九]/gu,c=>String(Math.max(0,digits.indexOf(c))))
  return pinyin(clean,{toneType:'none',type:'array',nonZh:'spaced'})
}
export function correctLegalTerms(segments,terms){
  const table=new Map(),candidates=[]
  for(const term of terms){
    const sounds=keys(term)
    if(sounds.length!==Array.from(term).length)continue
    if(!table.has(sounds[0]))table.set(sounds[0],[])
    table.get(sounds[0]).push({term,sounds})
  }
  for(const [segmentIndex,row] of segments.entries()){
    const text=String(row.text||''),letters=Array.from(text),sounds=keys(text)
    if(sounds.length!==letters.length)continue
    for(let i=0;i<sounds.length;i++){
      for(const {term,sounds:expected} of table.get(sounds[i])||[]){
        if(!expected.every((sound,j)=>sound===sounds[i+j]))continue
        const before=letters.slice(i,i+expected.length).join('')
        if(before===term)continue
        candidates.push({id:'term-'+candidates.length,segmentIndex,offset:i,before,after:term,
          rule:/[0-9]/.test(term)?'案号数字或同音':'本案同音词',timeMs:row.startMs,status:'pending'})
        if(candidates.length===1000)return {candidates,truncated:true}
      }
    }
  }
  return {candidates,truncated:false}
}
