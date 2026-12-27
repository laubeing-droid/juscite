import {mkdirSync, readFileSync, existsSync, renameSync, writeFileSync, realpathSync} from 'node:fs'
import {join} from 'node:path'
import {createHash, randomUUID} from 'node:crypto'
import {compile} from './pi-schema/validator.js'
import {fail} from './env.js'
import {resolveScript, localFile} from './run.js'
import {geocode, providers} from '../../geo.js'

import {createRequire} from 'node:module'
const requireChart=createRequire(import.meta.url)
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
export function registerCharts(ctx,{route,scope,runs,dir,start}){
  const active=new Map()
  ctx.effect(()=>()=>{for(const controller of active.values())controller.abort();active.clear()})
  route('charts',['POST'],async request=>{
    const input=await request.json()
    const binding=await scope(input.threadId,request)
    const {key,workspace}=binding
    const recheck=async()=>{if((await scope(input.threadId,request)).key!==key)fail('chart_scope_changed',403)}
    switch(input.action){
      case 'library':
      case 'extra':{
        if(binding.caseId){
          const grant=await binding.read('/v1/dsh/plugin-api/api/juscite-cases/access/check',
            {caseId:binding.caseId,resourceId:binding.caseId,resourceType:'case',action:input.action==='extra'?'export':'view'})
          if(!grant.allowed||grant.caseId!==binding.caseId)fail('chart_scope_changed',403)
        }
        if(input.action==='extra'){
          const svg=renderExtraChart(input.family,input.typedData)
          await recheck()
          return {svg}
        }
        if(active.has(key))fail('chart_busy',409)
        const query={ready:input.ready===true}
        for(const k of ['area','intent','scene','form','words','id']){
          const value=input[k]??''
          if(typeof value!=='string'||value.length>140)fail('invalid_chart_query')
          query[k]=value.trim()
        }
        const controller=new AbortController()
        active.set(key,controller)
        let item
        try{
          mkdirSync(dir,{recursive:true})
          const signal=AbortSignal.any([controller.signal,request.signal])
          item=await start({skill,script:'scripts/find.py',args:['--lookup'],timeoutSeconds:30},binding,signal,{
            dir,setup(cwd){writeFileSync(join(cwd,'query.json'),JSON.stringify(query),{flag:'wx'})}})
          await item.done
          await recheck()
          if(signal.aborted)fail('chart_cancelled',409)
          if(item.record.status!=='done')fail(item.record.error||'library_unavailable')
          return JSON.parse(readFileSync(localFile(item.cwd,'matches.json'),'utf8'))
        }finally{
          if(item)runs.delete(item.record.runId)
          active.delete(key)
        }
      }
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

function seriesData({labels,series},bounds=false){
  const names=labelsOf(labels)
  if(!Array.isArray(series)||!series.length||series.length>32)fail('chart_series_required')
  return series.map(row=>{
    if(!row||!Array.isArray(row.values)||row.values.length!==names.length)fail('chart_values_mismatch')
    return {name:labelOf(row.name),data:row.values.map((v,i)=>{
      if(!Number.isFinite(v)||bounds&&(v<0||v>bounds[i]))fail('chart_value_out_of_scale')
      return v
    })}
  })
}
function labelOf(s){
  if(typeof s!=='string'||!s.trim()||s.length>100||/[<>\u0000-\u001f]|(?:https?:|url\s*\()/i.test(s))fail('chart_label_invalid')
  return s
}
function labelsOf(labels){
  if(!Array.isArray(labels)||!labels.length||labels.length>366||new Set(labels).size!==labels.length)fail('chart_labels_invalid')
  return labels.map(labelOf)
}
function xy(data,type,extra={}){
  return {xAxis:{type:'category',data:labelsOf(data.labels)},yAxis:{type:'value'},
    series:seriesData(data).map(row=>({...row,type,...extra}))}
}
function pairs(data){
  if(!Array.isArray(data.points)||!data.points.length||data.points.length>1000||
     data.points.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)))fail('chart_pairs_required')
  return data.points
}
function metric(data){
  if(!Array.isArray(data.max)||data.max.length!==labelsOf(data.labels).length||data.max.some(v=>!Number.isFinite(v)||v<=0))fail('chart_limits_required')
  return seriesData(data,data.max)
}
function items(data){
  const labels=labelsOf(data.labels)
  if(!Array.isArray(data.values)||labels.length!==data.values.length||!data.values.some(v=>v>0))fail('chart_values_mismatch')
  return labels.map((name,i)=>{
    const value=data.values[i]
    if(!Number.isFinite(value)||value<0)fail('chart_nonnegative_required')
    return {name,value}
  })
}
const extraFamilies={
  stack:d=>{
    const out=xy(d,'bar',{stack:'sum'})
    if(out.series.some(row=>row.data.some(x=>x<0)))fail('chart_nonnegative_required')
    return out
  },
  lines:d=>xy(d,'line'),
  stepcurve:d=>{
    const values=pairs(d)
    if(values.some(([x],i)=>i&&x<=values[i-1][0]))fail('chart_threshold_order')
    return {xAxis:{type:'value'},yAxis:{type:'value'},series:[{type:'line',step:'end',data:values}]}
  },
  breakpoint:d=>{
    if(!d.labels?.includes(d.at)||d.labels.indexOf(d.at)===0||d.labels.at(-1)===d.at)fail('chart_breakpoint_required')
    return xy(d,'line',{markLine:{symbol:'none',data:[{xAxis:d.at,name:'分界'}]}})
  },
  calendar:d=>{
    if(!Array.isArray(d.days)||!d.days.length||d.days.length>366)fail('chart_days_required')
    const year=String(d.days[0]?.[0]).slice(0,4),dates=new Set()
    for(const day of d.days){
      if(!Array.isArray(day)||day.length!==2||typeof day[0]!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day[0])||
        !day[0].startsWith(year)||dates.has(day[0])||!Number.isFinite(Date.parse(day[0]))||
        new Date(day[0]).toISOString().slice(0,10)!==day[0]||!Number.isFinite(day[1])||day[1]<0)fail('chart_day_invalid')
      dates.add(day[0])
    }
    return {calendar:{range:year,top:95,left:65,right:30,cellSize:['auto',22]},visualMap:{min:0,max:Math.max(1,...d.days.map(x=>x[1])),orient:'horizontal',left:'center',bottom:20},
      series:[{type:'heatmap',coordinateSystem:'calendar',data:d.days}]}
  },
  scatter:d=>({xAxis:{type:'value',name:labelOf(d.x)},yAxis:{type:'value',name:labelOf(d.y)},series:[{type:'scatter',data:pairs(d)}]}),
  treemap:d=>({series:[{type:'treemap',roam:false,breadcrumb:{show:false},data:items(d)}]}),
  radar:d=>{
    const rows=metric(d)
    if(d.labels.length<3)fail('chart_radar_axes')
    return {radar:{indicator:d.labels.map((name,i)=>({name,max:d.max[i]}))},series:[{type:'radar',data:rows.map(r=>({name:r.name,value:r.data}))}]}
  },
  parallel:d=>{
    const rows=metric(d)
    if(d.labels.length<2)fail('chart_parallel_axes')
    return {parallel:{top:100},parallelAxis:d.labels.map((name,dim)=>({dim,name,min:0,max:d.max[dim]})),
      series:rows.map(row=>({name:row.name,type:'parallel',data:[row.data]}))}
  },
  gauge:d=>{
    if(!Number.isFinite(d.max)||d.max<=0||!Number.isFinite(d.value)||d.value<0||d.value>d.max)fail('chart_gauge_denominator')
    return {series:[{type:'gauge',max:d.max,data:[{name:labelOf(d.name),value:d.value}]}]}
  },
  yearring:d=>{
    if(!Number.isInteger(d.year)||d.year<1000||d.year>9999||d.values?.length!==12)fail('chart_year_required')
    return {series:[{type:'pie',radius:['35%','62%'],data:items({labels:d.values.map((_,i)=>d.year+'年'+(i+1)+'月'),values:d.values})}]}
  }
}
export function renderExtraChart(family,typedData,{width=960,height=600}={}){
  if(typeof family!=='string'||!Object.hasOwn(extraFamilies,family)||!typedData||
    !Number.isInteger(width)||!Number.isInteger(height)||width<480||height<360||width>2400||height>1800)fail('chart_typed_data_required')
  const option=extraFamilies[family](typedData)
  const echarts=requireChart('./ssr/echarts.cjs')
  const chart=echarts.init(null,null,{renderer:'svg',ssr:true,width,height})
  try{
    chart.setOption({animation:false,backgroundColor:'#fff',color:['#14685c','#c2732a','#555d89','#4e8fa4'],
      title:{text:labelOf(typedData.title),left:'center',subtext:labelOf(typedData.unit)+' · '+labelOf(typedData.source)},
      legend:{show:['stack','lines','breakpoint','radar','parallel'].includes(family),bottom:2},...option})
    return chart.renderToSVGString()
  }finally{chart.dispose()}
}
