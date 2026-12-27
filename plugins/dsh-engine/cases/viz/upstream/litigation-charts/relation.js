import {readFileSync,writeFileSync,readdirSync,realpathSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {authorizeWorkbench} from './timeline-workbench.js'
import {localFile,resolveScript} from './run.js'
import {fail} from './env.js'
import {png} from './png.js'

const skill='viz-legal-relation-master',script='scripts/make.py'
const hash=data=>createHash('sha256').update(data).digest('hex')
function normalize(spec){
  function text(v,max=80){
    if(typeof v!=='string'||!v.trim()||v.length>max||/[\x00-\x1f]/.test(v))fail('relation_text_invalid')
    return v
  }
  if(!Array.isArray(spec.nodes)||!Array.isArray(spec.edges)||spec.nodes.length>100||spec.edges.length>500)fail('relation_input_invalid')
  const nodes=spec.nodes.map(n=>{
    if(typeof n?.id!=='string'||!/^[\p{L}\p{N}_-]{1,64}$/u.test(n.id)||!['主体','客体'].includes(n.kind))fail('relation_node_invalid')
    return {id:n.id,name:text(n.name),kind:n.kind,note:n.note?text(n.note):''}
  })
  const edges=spec.edges.map(e=>({from:text(e?.from),to:text(e.to),label:text(e.label,40),line:e.line==='虚线'?'虚线':'实线'}))
  const slug=(spec.slug??'relation')
  if(typeof slug!=='string'||slug.length>256)fail('relation_name_invalid')
  const name=slug.split(/[\\/]/).at(-1)
  if(!/^[\p{L}\p{N}_-]{1,80}$/u.test(name)||/^(?:NUL|CON|PRN|AUX|LPT\d|COM\d)$/i.test(name))fail('relation_name_invalid')
  return {slug:name,nodes,edges,title:text(spec.title||'关系图'),planOnly:spec.planOnly===true}
}

function version(){
  const {dir}=resolveScript(skill,script)
  const digest=createHash('sha256')
  for(const path of ['scripts','assets']){
    for(const name of readdirSync(join(dir,path)).filter(n=>path==='scripts'?n.endsWith('.py'):['idx_small.json','plan_index.json','index_all.json'].includes(n)).sort()){
      digest.update(name).update(readFileSync(localFile(dir,path+'/'+name)))
    }
  }
  return digest.digest('hex')
}

export function verifyRelation(item,name){
  if(!item.record.files.includes(name)||realpathSync(item.cwd)!==item.cwd||
      hash(readFileSync(localFile(item.cwd,name)))!==item.relation.get(name))fail('relation_file_changed',409)
}

export function createRelation(start){
  const cache=new Map()
  return async(input,binding)=>{
    await authorizeWorkbench(binding)
    const spec=normalize(input.relationSpec),seconds=input.timeoutSeconds??300
    if(input.args||input.script||input.skill||input.chartSpec)fail('relation_fixed_script')
    const revision=version(),key=hash(JSON.stringify([binding.key,revision,spec]))
    const saved=cache.get(key)
    const item=await start({skill,script,args:['--workbench'],timeoutSeconds:seconds,runId:input.runId},binding,null,{
      setup(cwd){
        writeFileSync(join(cwd,'relation.json'),JSON.stringify({...spec,seconds}),{flag:'wx'})
        if(saved)writeFileSync(join(cwd,'layout.json'),saved,{flag:'wx'})
      }
    })
    const {record,cwd,controller}=item
    item.relation=new Map()
    const read=name=>readFileSync(localFile(cwd,name))
    item.done=item.done.then(async()=>{
      let timer
      try{
        const files=record.files
        record.files=[]
        controller.signal.throwIfAborted()
        if(!files.includes('report.json')){
          if(record.status==='done')throw Error('relation_report_missing')
          return
        }
        const report=record.relation=JSON.parse(read('report.json'))
        if(record.status!=='done'){
          if(record.error==='viz_script_failed'&&report.error)record.error=report.error
          return
        }
        if(spec.planOnly)return
        if(report.svg!==spec.slug+(report.passed?'.svg':'-draft.svg'))throw Error('relation_report_invalid')
        const bytes=read(report.svg)
        if(hash(bytes)!==report.sha256)throw Error('relation_file_changed')
        item.relation.set(report.svg,report.sha256)
        if(!report.passed){
          record.status='failed';record.error='relation_draft_only';record.files=[report.svg];return
        }
        record.status='running'
        record.stage='PNG'
        delete record.finished
        timer=setTimeout(()=>controller.abort('timeout'),Math.max(1,seconds*1000-Date.now()+record.started))
        writeFileSync(join(cwd,'.raster.svg'),bytes.toString().replaceAll('<marker ','<marker viewBox="0 0 12 8.4" '),{flag:'wx'})
        const row={file:spec.slug+'.png',family:'Microsoft YaHei'}
        await png(cwd,'.raster.svg',row,1800,controller,seconds)
        await authorizeWorkbench(binding)
        controller.signal.throwIfAborted()
        if(version()!==revision||hash(read(report.svg))!==report.sha256)throw Error('relation_file_changed')
        item.relation.set(row.file,hash(read(row.file)))
        report.raster=row.engine
        if(cache.size>=24)cache.delete(cache.keys().next().value)
        cache.set(key,read('layout.json'))
        record.files=[...item.relation.keys()]
        record.status='done'
      }catch(error){
        const cancelled=controller.signal.aborted&&controller.signal.reason!=='timeout'
        record.status=cancelled?'cancelled':'failed'
        record.error=cancelled?'viz_cancelled':controller.signal.aborted?'viz_timeout':error.message||'relation_failed'
        record.files=[]
      }finally{clearTimeout(timer);record.finished=Date.now()}
    })
    return {ok:true,runId:record.runId}
  }
}
