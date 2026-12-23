import {createHash,randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {existsSync,mkdirSync,readFileSync,realpathSync,statSync,writeFileSync} from 'node:fs'
import {fail} from './env.js'
import {localFile} from './run.js'
import {authorizeWorkbench} from './timeline-workbench.js'

const hash=text=>createHash('sha256').update(text).digest('hex')
function digest(cwd,name){return hash(readFileSync(localFile(cwd,name)))}
function manifest(item){
  const file=localFile(item.cwd,'pages.json')
  if(!item.reading||digest(item.cwd,'pages.json')!==item.sums?.['pages.json'])fail('viz_pages_changed',409)
  return JSON.parse(readFileSync(file,'utf8'))
}

export async function startReading(input,binding,{root,start,find}){
  await authorizeWorkbench(binding)
  const {paths,mode='probe',previousRunId,manual={},numbering={}}=input.readSources
  if(!['probe','ocr','manual'].includes(mode))fail('viz_vision_not_enabled')
  const reading={mode,manual,numbering}
  if(mode==='probe'){
    if(!Array.isArray(paths)||!paths.length||paths.length>40)fail('viz_sources_required')
    let total=0
    reading.sources=paths.map(path=>{
      const original=localFile(binding.workspace,path)
      if(/^(?:viz-runs|\.)(?:[\\/]|$)/i.test(path)||(total+=statSync(original).size)>128*1024*1024)fail('viz_material_limit')
      return {sourceId:randomUUID(),path}
    })
  }else{
    const previous=find(previousRunId,binding)
    const result=manifest(previous)
    if(!result.complete)fail('viz_preflight_missing',409)
    reading.sources=result.sources.map(({sourceId,version},i)=>({sourceId,version,path:previous.reading.sources[i].path}))
  }
  if(!manual||!numbering||JSON.stringify(reading).length>1000000)fail('viz_source_input_limit')
  for(const [id,edits] of Object.entries(manual)){
    if(!reading.sources.some(s=>s.sourceId===id)||!edits||typeof edits!=='object'||
      Object.entries(edits).some(([k,v])=>!/^[1-9]\d{0,3}$/.test(k)||typeof v!=='string'))fail('viz_transcript_invalid')
  }
  for(const [id,check] of Object.entries(numbering)){
    const totals=check?.series_totals??{},pages=check?.pages_declared??[]
    if(!reading.sources.some(s=>s.sourceId===id)||!check||typeof check!=='object'||Array.isArray(check)||
      !Array.isArray(pages)||pages.length>500||typeof totals!=='object'||Array.isArray(totals)||
      Object.values(totals).some(n=>!Number.isInteger(n)||n<1||n>100000)||
      Object.values(totals).reduce((a,b)=>a+b,0)>100000||
      pages.some(d=>!/^\d{1,4}(-\d{1,4})?$/.test(d?.pages)||d.series!==undefined&&
        (typeof d.series!=='string'||!d.series||!Number.isInteger(d.from)||!Number.isInteger(d.to)))||
      pages.reduce((a,d)=>a+(d.series?Math.max(0,d.to-d.from+1):0),0)>100000)fail('viz_numbering_invalid')
  }
  const dir=join(root,'reading',hash(binding.key))
  mkdirSync(dir,{recursive:true})
  if(realpathSync(dir)!==dir)fail('viz_storage_denied',403)
  const item=await start({skill:'viz-timeline-master',script:'scripts/source_pages.py',
    args:reading.sources.map(s=>'@material:'+s.path),timeoutSeconds:input.readSources.timeoutSeconds??1200},binding,undefined,{
    dir,setup(cwd){writeFileSync(join(cwd,'.selection.json'),JSON.stringify(reading),{mode:0o600,flag:'wx'})}
  })
  item.reading=reading
  item.done=item.done.then(()=>{
    if(!existsSync(join(item.cwd,'pages.json')))return
    try{
      const report=JSON.parse(readFileSync(localFile(item.cwd,'pages.json'),'utf8'))
      const names=['pages.json']
      for(const source of report.sources){
        names.push(...[source.markdown,source.sentences,...source.pages.map(p=>p.preview)].filter(Boolean))
      }
      item.sums=Object.fromEntries(names.map(name=>[name,digest(item.cwd,name)]))
      item.record.files=names
      if(item.record.exitCode===3&&report.complete&&item.record.status==='failed'){
        item.record.status='awaiting_choice'
        delete item.record.error
      }
    }catch{
      item.record.files=[]
      item.record.status='failed'
      item.record.error='viz_reading_invalid'
    }
  })
  return {ok:true,runId:item.record.runId}
}

export async function readResponse(item,binding,action,input,{artifact,cancel}){
  await authorizeWorkbench(binding,action==='artifact')
  if(action==='artifact'){
    const {name}=input
    if(!Object.hasOwn(item.sums||{},name)||digest(item.cwd,name)!==item.sums[name])fail('viz_artifact_changed',409)
    return artifact(item,input)
  }
  if(action==='cancel')await cancel(item)
  const record=item.record
  return {...record,reading:item.sums?manifest(item):undefined}
}

export function selectedSources(item){
  const result=manifest(item)
  if(!result.complete||!['awaiting_choice','done'].includes(item.record.status))fail('viz_reading_incomplete')
  const entries=[]
  for(const source of result.sources){
    const blocks=source.pages.flatMap(p=>p.blocks)
    if(!blocks.length)continue
    entries.push({id:source.sourceId,name:source.name,version:source.version,
      unit:source.unit,medium:blocks.some(b=>b.medium==='image')?'image':'text',locator:source.unit+' 1–'+source.pageCount,
      text:blocks.map(b=>b.derived).join('\n'),blocks,runId:item.record.runId,readingGaps:result.gaps})
  }
  if(!entries.length)fail('viz_no_readable_material')
  return entries
}
