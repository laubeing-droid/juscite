import {mkdirSync, readFileSync, existsSync, renameSync, writeFileSync, realpathSync} from 'node:fs'
import {join} from 'node:path'
import {createHash, randomUUID} from 'node:crypto'
import {compile} from './pi-schema/validator.js'
import {fail} from './env.js'
import {resolveScript, localFile} from './run.js'
import {geocode, providers} from '../../geo.js'

const skill='viz-legal-chart-master'
const ids='bar hbar waffle rose dumbbell strip sankey ribbon waterfall matrix fan converge cascade lineage interval radpie funnel'.split(' ')
const families=['flowchart','graph','LR','TD','TB','BT','RL','sequenceDiagram','classDiagram','gantt','pie','radar-beta','sankey','sankey-beta','mindmap','venn-beta']
function checkVenn(source){
  // Mermaid assigns a synthetic size to any omitted value and silently fills missing pairs.
  const sets=new Map(),intersections=new Map()
  for(const line of source.split('\n')){
    if(!/^\s*(set|union)\b/i.test(line))continue
    const match=line.match(/^\s*(set|union)\s+(.+?)\s*(?:\[[^\]]*\])?\s*:\s*(\d+(?:\.\d+)?)\s*(?:%%.*)?$/i)
    if(!match)fail('venn_intersection_required: 集合与交集必须显式提供数量')
    const names=match[2].split(',').map(x=>x.trim().replace(/^"|"$/g,'')).sort()
    const value=Number(match[3])
    if(!Number.isFinite(value)||names.some(n=>!n)||new Set(names).size!==names.length)fail('venn_invalid')
    if(match[1].toLowerCase()==='set'){
      if(names.length!==1||sets.has(names[0]))fail('venn_invalid')
      sets.set(names[0],value)
    }else{
      const key=JSON.stringify(names)
      if(names.length<2||intersections.has(key))fail('venn_invalid')
      intersections.set(key,value)
    }
  }
  if(sets.size<2||intersections.size!==2**sets.size-sets.size-1)fail('venn_intersection_required: 请逐项给出所有交集数量')
  for(const [key,n] of intersections){
    if(JSON.parse(key).some(name=>!sets.has(name)||sets.get(name)<n))fail('venn_invalid: 交集与集合数量不符')
  }
}
function catalog(){
  const {dir}=resolveScript(skill)
  const read=name=>readFileSync(localFile(dir,name),'utf8')
  const schema=JSON.parse(read('schemas/chart.schema.json'))
  const charts=Object.fromEntries([...read('references/catalog.md').matchAll(/\|\s*\x60(\w+)\x60\s+([^|]+)\|/g)]
    .filter(m=>ids.includes(m[1])).map(m=>[m[1],m[2].trim()]))
  if(ids.some(id=>!charts[id]||!schema.properties.chart.enum.includes(id)))fail('chart_catalog_mismatch',503)
  return {schema,charts,families}
}
export function validateChart(spec){
  if(!ids.includes(spec?.chart))fail('unsupported: '+String(spec?.chart))
  const validator=compile(catalog().schema)
  if(!validator.check(spec))fail('chart_schema_invalid: '+JSON.stringify(validator.errors(spec)))
  return {ok:true,chart:spec.chart}
}
export function chartInput(input){
  validateChart(input.chartSpec)
  return {skill,script:'scripts/make.py',args:['spec.json','--report','-o','chart','--formats',input.png===true?'svg,pptx,png':'svg,pptx'],
    timeoutSeconds:input.timeoutSeconds}
}
function location(dir,key,kind){
  return join(dir,createHash('sha256').update(key).digest('hex')+'-'+kind+'.json')
}
function save(dir,key,kind,record){
  mkdirSync(dir,{recursive:true})
  const dest=location(dir,key,kind),tmp=dest+'.'+randomUUID()
  writeFileSync(tmp,JSON.stringify(record),{flag:'wx'})
  renameSync(tmp,dest)
}
function read(dir,key,kind){
  const path=location(dir,key,kind)
  return existsSync(path)?JSON.parse(readFileSync(path,'utf8')):null
}
export function finishChart(dir,item,input){
  const {record,cwd,key}=item
  try{
    if(record.files.includes('guards.json')){
      const report=JSON.parse(readFileSync(localFile(cwd,'guards.json'),'utf8'))
      const {title,dataset}=input.chartSpec
      if(/增长|上升|下降|减少|同比|环比/.test(title))report.warnings.push('数字可推算，时序语义待核。')
      if(dataset?.ref){
        const refs=new Map()
        dataset.rows.forEach((row,i)=>{
          const value=row[dataset.ref]
          if(value==null||value==='')return
          if(!refs.has(value))refs.set(value,[])
          refs.get(value).push(i)
        })
        report.duplicates=[...refs].filter(([,indices])=>indices.length>1)
        if(report.duplicates.length)report.warnings.push('来源编号重复，计数仍按原始行，请复核。')
      }
      record.guards=report
    }
    if(record.status!=='done')return
    if(!record.guards||record.guards.problems.length||!['chart.svg','chart.pptx'].every(name=>record.files.includes(name)))fail('chart_incomplete')
    save(dir,key,'catalog',{record,spec:input.chartSpec})
  }catch(error){
    record.status='failed'
    record.error=error.vizStatus?error.message:'chart_report_or_save_failed'
  }
}
export function registerCharts(ctx,{route,scope,runs,dir}){
  const active=new Map()
  ctx.effect(()=>()=>{for(const controller of active.values())controller.abort();active.clear()})
  route('charts',['POST'],async request=>{
    const input=await request.json()
    const {key,workspace}=await scope(input.threadId,request)
    const recheck=async()=>{if((await scope(input.threadId,request)).key!==key)fail('chart_scope_changed',403)}
    switch(input.action){
      case 'catalog':return catalog()
      case 'validate':return validateChart(input.spec)
      case 'open':{
        if(!['geo','mermaid','catalog'].includes(input.kind))fail('unsupported')
        const result=read(dir,key,input.kind)
        if(result&&input.kind==='catalog'){
          const {record}=result,cwd=join(workspace,'viz-runs',record.runId)
          if(!existsSync(cwd)||realpathSync(cwd)!==cwd)fail('chart_files_unavailable',404)
          const old=runs.get(record.runId)
          if(old&&old.key!==key)fail('chart_scope_changed',403)
          if(!old)runs.set(record.runId,{record,cwd,key,controller:new AbortController()})
        }
        return {result}
      }
      case 'mermaid-failfix':{
        const {source,origin}=input
        if(typeof source!=='string'||!source.trim()||source.length>50000||typeof origin!=='string'||!origin.trim())fail('mermaid_source_required')
        const first=source.split('\n').find(s=>s.trim()&&!s.trim().startsWith('%%'))?.trim().split(/\s/)[0]
        if(!families.includes(first))fail('unsupported: '+first)
        if(/%%\{|<\s*(?:script|image|img|iframe|object|style)\b|(?:^|\s)click\s|url\s*\(|https?:\/\//im.test(source))fail('mermaid_external_disabled')
        if(first==='venn-beta')checkVenn(source)
        const result={source,origin,family:first}
        if(input.save===true)save(dir,key,'mermaid',result)
        return result
      }
      case 'credential':{
        if(!providers.includes(input.provider)||typeof input.secret!=='string'||!ctx.keychain)fail('geo_secret_unavailable')
        const id='viz.geo.'+input.provider
        if(input.secret.trim())await ctx.keychain.set(id,input.secret.trim())
        else await ctx.keychain.delete(id)
        return {ok:true}
      }
      case 'cancel':active.get(key)?.abort();return {ok:true}
      case 'geo':{
        if(active.has(key))fail('geo_busy',409)
        const controller=new AbortController()
        active.set(key,controller)
        try{
          const result=await geocode(input,{assertOutbound:host=>ctx.connection.assertOutbound(host),
            getSecret:provider=>ctx.keychain?.get('viz.geo.'+provider),recheck,
            signal:AbortSignal.any([controller.signal,request.signal])})
          await recheck()
          if(!controller.signal.aborted&&!result.cancelled&&(result.pins.some(p=>p.geocoded)||!result.online))save(dir,key,'geo',result)
          return result
        }finally{active.delete(key)}
      }
      default:fail('unsupported')
    }
  })
}
