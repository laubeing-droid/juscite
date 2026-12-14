import {createHash, randomUUID} from 'node:crypto'
import {existsSync,mkdirSync,readdirSync,unlinkSync,readFileSync,realpathSync,renameSync,statSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import traceIndex from './trace_index.cjs'
import {normalizeTimelineInput} from '../../timeline.js'
import {fail} from './env.js'
import {localFile} from './run.js'

const hash=value=>createHash('sha256').update(value).digest('hex')
const fixed={
  auto:{skill:'viz-timeline-master',script:'scripts/pipeline.py'},
  vertical:{skill:'viz-litigation-visual-redraw',script:'scripts/render_vcolumns.py'}
}
function loadMap(workspace,source){
  if(!source.path)return source.map
  if(!/\.json$/i.test(source.path)||source.map!==undefined)fail('workbench_input_invalid')
  const file=localFile(workspace,source.path)
  if(statSync(file).size>4*1024*1024)fail('workbench_input_too_large')
  try{return JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))}
  catch{fail('workbench_map_invalid')}
}
function mapInput(raw,action){
  if(!raw||raw.projection||!Array.isArray(raw.sources))fail('workbench_map_invalid')
  if(typeof raw.title==='string'&&[...raw.title].length>80)fail('title_capacity_exceeded: 请律师摘录确认图题')
  const data=normalizeTimelineInput({...raw,action,protocol:'capacity-v1'})
  if(!raw.lanes)data.lanes=[]
  const sources=new Map(data.sources.map(s=>[s.sid,s]))
  const witnesses=new Set()
  for(const lane of data.lanes){
    const source=sources.get(raw.lanes.find(l=>l.id===lane.id)?.sourceSid)
    if(!source||!source.quote.includes(lane.label)||witnesses.has(source.document))fail('lane_independent_source_required')
    if([...lane.label].length>10||/自认|承认|违约|抗辩|过错|欺诈|违法|责任|败诉|胜诉/.test(lane.label))fail('lane_label_invalid: 仅填写原文中的简短身份')
    witnesses.add(source.document)
    lane.sourceSid=source.sid
  }
  if(data.lanes.length===2){
    const [upper,lower]=data.lanes
    if(upper.id==='D'||lower.id==='P'||/被告/.test(upper.label)||/原告/.test(lower.label))fail('lane_order_invalid: 原告上或左，被告下或右')
  }
  for(const row of [...data.events,...data.spans]){
    if(!/^[\p{L}\p{N}_.-]+$/u.test(row.id)||!row.src_sids.length)fail('workbench_reference_required')
    const lane=data.lanes.find(l=>l.id===row.lane)
    if(lane&&!row.src_sids.some(sid=>sources.get(sid).document===sources.get(lane.sourceSid).document))fail('lane_statement_source_required')
    if(!lane)delete row.lane
    if(row.src_sids.some(id=>data.lanes.some(l=>l.id!==row.lane&&sources.get(l.sourceSid).document===sources.get(id).document)))fail('lane_conflicting_source')
  }
  data.events.forEach((event,i)=>{
    const row=raw.events[i]
    if(Number(row.band)>=4)fail('workbench_band_overflow: 每侧至多三条横带，请分页')
    if(row.band!==undefined||row.emphasis!==undefined)fail('workbench_geometry_control_denied')
    const certainty=row.certainty??row.time?.certainty??(event.date?'exact':'order')
    if(!['exact','order','range','relative'].includes(certainty)||Boolean(event.date)!==(certainty==='exact'))fail('exact_date_required')
    const date=event.date.replaceAll('-','/')
    event.time={certainty,date:date||null,date_text:date||'日期未明'}
    if(certainty==='range'){
      const {from,to}=row.time??{}
      if(![from,to].every(v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&
        new Date(v).toISOString().slice(0,10)===v)||from>to)fail('range_dates_invalid')
      event.time={certainty,from:from.replaceAll('-','/'),to:to.replaceAll('-','/'),date_text:'日期区间'}
      event.rangeLabel=from+' 至 '+to
    }
    if(certainty==='relative'){
      const anchor=row.time?.anchor
      if(!data.events.slice(0,i).some(e=>e.id===anchor))fail('relative_anchor_required')
      event.time.anchor=anchor
    }
  })
  return {...data,action}
}
const skeleton=data=>JSON.stringify({...data,action:'plan',events:data.events.map(withoutText),spans:data.spans.map(withoutText)})
function withoutText({title,note,...rest}){return rest}

export async function authorizeWorkbench(binding,exporting=false){
  if(!binding.caseId)return
  const {caseId}=binding
  const grant=await binding.read('/v1/dsh/plugin-api/api/juscite-cases/access/check',
    {caseId,resourceId:caseId,resourceType:'case',action:exporting?'export':'view'})
  if(!grant.allowed||grant.caseId!==caseId)fail('workbench_case_denied',403)
}

export function createWorkbench(root,runs,start){
  const active=new Set()
  return async function workbench(input,binding){
    const {action,path,engine='auto'}=input.workbench
    if(!Object.hasOwn(fixed,engine))fail('workbench_engine_unknown')
    await authorizeWorkbench(binding,action==='ack'||action==='archive')
    const {key,workspace}=binding
    const dir=join(root,'workbench',hash(key))
    mkdirSync(dir,{recursive:true})
    if(realpathSync(dir)!==dir)fail('workbench_storage_denied',403)
    const index=join(dir,'history.json')
    const state=existsSync(index)?JSON.parse(readFileSync(localFile(dir,'history.json'),'utf8')):{}
    const load=id=>{
      if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id)||!existsSync(join(dir,id+'.json')))fail('workbench_run_missing',404)
      return JSON.parse(readFileSync(localFile(dir,id+'.json'),'utf8'))
    }
    function save(name,data){
      const temp=join(dir,randomUUID()+'.tmp')
      writeFileSync(temp,JSON.stringify(data),{flag:'wx'})
      renameSync(temp,name)
    }
    if(action==='open'||action==='ack'){
      const id=input.workbench.id??state.latest
      const entry=load(id)
      const cwd=join(dir,id)
      if(realpathSync(cwd)!==cwd)fail('workbench_storage_denied',403)
      if(entry.svg&&entry.svg!==hash(readFileSync(localFile(cwd,'timeline.svg'))))fail('workbench_artifact_changed',409)
      if(entry.sums)for(const [name,sum] of Object.entries(entry.sums)){
        if(hash(readFileSync(localFile(cwd,name)))!==sum)fail('workbench_artifact_changed',409)
      }
      if(action==='ack'){
        if(active.has(key)||id!==state.latest||entry.record.result.status!=='draft')fail('workbench_ack_stale',409)
        const map=loadMap(workspace,input.workbench)
        if(engine!==entry.engine||path!==entry.path||JSON.stringify(map)!==JSON.stringify(entry.map))fail('workbench_ack_stale',409)
        const checks=input.workbench.checks,review=entry.record.result.review
        if(!Array.isArray(checks)||checks.length!==review.length||review.some((row,i)=>row.id!==checks[i]))fail('workbench_ack_incomplete',409)
        entry.record.result.status='delivered'
        entry.record.result.ack={checks,confirmedAt:new Date().toISOString()}
        save(join(dir,id+'.json'),entry)
      }
      const old=runs.get(id)
      if(old&&old.key!==key)fail('workbench_run_missing',404)
      runs.set(id,{cwd,key,record:entry.record,controller:new AbortController(),workbench:true,svg:entry.svg,sums:entry.sums})
      return {...entry,latest:state.latest,previous:state.previous}
    }
    if(!['plan','render','archive'].includes(action))fail('workbench_action_invalid')
    if(active.has(key))fail('workbench_busy',409)
    const map=loadMap(workspace,input.workbench)
    const archive=action==='archive'
    const data=mapInput(map,archive?'render':action)
    if(archive){
      const {id,layout,output}=input.workbench
      const source=load(id)
      if(source.record.result.status!=='delivered'||source.engine!==engine||source.path!==path||
          JSON.stringify(source.map)!==JSON.stringify(map)||id!==state.lastDraft)fail('workbench_archive_stale',409)
      if(!['dated_v2','spans_v2','vcolumns','figure'].includes(layout)||!['pages','export'].includes(output))fail('workbench_archive_invalid')
      let trace
      try{trace=traceIndex(data,source.record.result.review,map)}catch{fail('workbench_archive_source_invalid')}
      Object.assign(data,{action,layout,output,trace,sourceId:id})
    }
    if(action==='render'){
      const plan=load(input.workbench.planId)
      if(plan.record.result.status!=='planned'&&plan.record.result.status!=='redo'||plan.engine!==engine||
         plan.path!==path||skeleton(data)!==plan.skeleton)fail('workbench_replan_required',409)
    }
    active.add(key)
    try{
      const item=await start({...fixed[archive?'auto':engine],args:['workbench'],timeoutSeconds:input.timeoutSeconds},binding,null,{
        dir,setup:cwd=>writeFileSync(join(cwd,'input.json'),JSON.stringify(data),{flag:'wx'})
      })
      const {record,cwd}=item
      item.workbench=true
      item.done=item.done.then(async()=>{
        try{
          record.stages=stages(record)
          record.files=[]
          if(record.status!=='done')return
          const result=JSON.parse(readFileSync(localFile(cwd,'result.json'),'utf8'))
          if(archive){
            record.status='running'
            if(result.output==='export'&&!result.blocked)await renderPng(cwd,result)
            if(item.controller.signal.aborted){record.status='cancelled';record.error='viz_cancelled';return}
            await authorizeWorkbench(binding,true)
            if(item.controller.signal.aborted){record.status='cancelled';record.error='viz_cancelled';return}
            item.sums={}
            for(const name of result.files){
              if(!/^(?:timeline\.(?:svg|png|pptx|vsdx|drawio)|page-\d+\.svg|trace\.(?:md|docx))$/.test(name))fail('workbench_archive_invalid')
              item.sums[name]=hash(readFileSync(localFile(cwd,name)))
            }
            item.svg=item.sums['timeline.svg']
            record.files=result.files
            record.status='done'
          }
          if(result.status==='draft'){
            item.svg=hash(readFileSync(localFile(cwd,'timeline.svg')))
            record.files=['timeline.svg']
          }
          record.result=result
          const id=record.runId
          save(join(dir,id+'.json'),{map,engine,path,record,svg:item.svg,sums:item.sums,skeleton:skeleton(data)})
          if(result.status==='draft'){
            state.previous=state.lastDraft
            state.lastDraft=id
          }else state.previous=state.lastDraft
          state.latest=id
          save(index,state)
        }catch(error){
          record.status='failed';record.files=[];record.error=error.vizStatus?error.message:'workbench_save_failed'
        }finally{
          active.delete(key)
          if(archive&&record.status!=='done'){
            try{
              if(cwd!==join(dir,record.runId)||realpathSync(cwd)!==cwd)fail('workbench_storage_denied',403)
              for(const file of readdirSync(cwd,{withFileTypes:true})){
                if(file.isFile())unlinkSync(join(cwd,file.name))
              }
            }catch{record.cleanupError='workbench_cleanup_failed'}
          }
        }
      })
      return {ok:true,runId:record.runId}
    }catch(error){active.delete(key);throw error}
  }
}
export const stages=record=>[...record.stdoutTail.matchAll(/^WORKBENCH (\w+)/gm)].map(m=>m[1])
export function verifyWorkbenchFile(item,name){
  const expected=item.sums?.[name]??(name==='timeline.svg'?item.svg:null)
  if(!expected||expected!==hash(readFileSync(localFile(item.cwd,name))))fail('workbench_artifact_changed',409)
}

async function renderPng(cwd,result){
  const row=result.formats.find(v=>v.format==='PNG')
  try{
    const {createCanvas,loadImage,GlobalFonts}=await import('@napi-rs/canvas')
    if(!GlobalFonts.has('Microsoft YaHei'))throw Error('font_missing')
    const svg=readFileSync(localFile(cwd,'timeline.svg'),'utf8')
    const source=svg.replace(/font-family="[^"]*"/g,'font-family="Microsoft YaHei"')
    const [_,w,h]=source.match(/<svg[^>]*width="([\d.]+)"[^>]*height="([\d.]+)"/)||[]
    if(!(w>0&&h>0&&w*h<=20000000))throw Error('size')
    if(/<(?:image|foreignObject|script)\b|\b(?:href|src)\s*=|url\s*\(/i.test(source.replace(/>[^<]+</g,'><')))throw Error('unsafe_resource')
    const image=await loadImage(Buffer.from(source))
    const canvas=createCanvas(image.width,image.height)
    canvas.getContext('2d').drawImage(image,0,0)
    const file='timeline.png',tmp=join(cwd,file+'.tmp')
    writeFileSync(tmp,canvas.toBuffer('image/png'),{flag:'wx'})
    renameSync(tmp,join(cwd,file))
    Object.assign(row,{file,status:'ready',width:image.width,height:image.height,note:'最终 SVG 栅格化 · 微软雅黑'})
    result.files.push(file)
  }catch(error){
    row.status='failed';row.note=error.message==='font_missing'?'中文字体不可用':'PNG 栅格化不可用或图面过大'
    result.status='partial'
  }
}
