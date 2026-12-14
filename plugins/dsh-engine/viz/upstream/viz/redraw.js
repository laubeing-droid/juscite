import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {existsSync,mkdirSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {localFile} from './run.js'
import {fail} from './env.js'
import {authorizeWorkbench} from './timeline-workbench.js'
import {png} from './png.js'
import {checkMap} from './semantic.js'

const skill='viz-litigation-visual-redraw'
const hash=data=>createHash('sha256').update(data).digest('hex')
const bytes=(cwd,name)=>readFileSync(localFile(cwd,name))
const formats=['svg','pptx','vsdx','drawio','png']
function read(dir,id){
  if(!/^[a-f0-9-]{36}$/.test(id)||!existsSync(join(dir,id+'.json')))fail('redraw_missing',404)
  const cwd=join(dir,id)
  const entry=JSON.parse(bytes(dir,id+'.json'))
  if(realpathSync(cwd)!==cwd||entry.record.runId!==id)fail('redraw_changed',409)
  for(const [name,sum] of Object.entries(entry.sums)){
    if(hash(bytes(cwd,name))!==sum)fail('redraw_changed',409)
  }
  return {cwd,...entry}
}
export function verifyRedraw(item,name){
  if(!item.sums?.[name]||hash(bytes(item.cwd,name))!==item.sums[name])fail('redraw_changed',409)
}

export function createRedraw(root,runs,start){
  const active=new Set()
  return async(input,binding)=>{
    const {action,map,from,width=1600}=input.redraw
    await authorizeWorkbench(binding,action==='retry'||action==='render')
    const {key}=binding
    const dir=join(root,'redraw',hash(key))
    mkdirSync(dir,{recursive:true})
    if(realpathSync(dir)!==dir)fail('redraw_directory_denied',403)
    if(action==='open'){
      if(!from&&!existsSync(join(dir,'latest')))return {ok:true,empty:true}
      const item=read(dir,from||bytes(dir,'latest').toString())
      Object.assign(item,{key,controller:new AbortController(),redraw:true})
      runs.set(item.record.runId,item)
      return {ok:true,record:item.record}
    }
    if(!['check','render','retry'].includes(action))fail('redraw_unknown_action')
    if(active.has(key))fail('redraw_busy',409)
    if(!Number.isInteger(width)||width<300||width>4800)fail('redraw_width_invalid')
    let answers={},requested=[],source=map,master,prior
    if(action==='check'){
      const errors=checkMap(source)
      if(errors.length)return {ok:true,errors}
    }else{
      const prev=read(dir,from)
      source=prev.record.map
      answers=action==='retry'?prev.record.answers:input.redraw.answers??{}
      if(action==='retry'){
        if(!prev.record.result.master||!formats.includes(input.redraw.format))fail('redraw_retry_invalid')
        requested=[...new Set(['svg',input.redraw.format])]
        master=bytes(prev.cwd,prev.record.result.master)
        prior=prev
      }else{
        const {structure,style,emphasis,formats:chosen}=answers
        if(!answers||Array.isArray(answers)||typeof answers!=='object')fail('redraw_answers_invalid')
        if(JSON.stringify(source)!==JSON.stringify(map))fail('材料有变化，请重新核对',409)
        if(structure!=null&&typeof structure!=='boolean'||style&&!['qichuan','guizang','baimiao'].includes(style)||
          emphasis&&emphasis!=='none'&&(!Number.isInteger(emphasis)||emphasis<1||emphasis>prev.record.result.questions.emphasis.length)||
          chosen&&(!Array.isArray(chosen)||!chosen.length||chosen.some(f=>!formats.includes(f))))fail('redraw_answers_invalid')
        requested=['svg',...chosen??['pptx']]
      }
    }
    const data={action,map:source,answers,formats:[...new Set(requested)]}
    if(Buffer.byteLength(JSON.stringify(data))>1024*1024)fail('redraw_input_too_large',413)
    active.add(key)
    let item
    try{
      item=await start({skill,script:'scripts/redraw.py',timeoutSeconds:input.timeoutSeconds},binding,null,{
        dir,setup:cwd=>{
          writeFileSync(join(cwd,'input.json'),JSON.stringify(data),{flag:'wx'})
          if(master)writeFileSync(join(cwd,'master.svg'),master,{flag:'wx'})
        }
      })
    }catch(error){active.delete(key);throw error}
    const {cwd,record:worker,controller}=item
    const {runId}=worker
    const record=item.record={...worker,map:source,answers}
    item.redraw=true
    item.done=item.done.then(async()=>{
      const signal=controller.signal
      try{
        signal.throwIfAborted()
        if(worker.status!=='done')throw Error(worker.stderrTail||worker.error)
        const result=JSON.parse(bytes(cwd,'result.json'))
        const row=result.formats?.find(r=>r.format==='png')
        if(row?.status==='pending'){
          const deadline=(input.timeoutSeconds??300)*1000-(Date.now()-worker.started)
          if(deadline<=0)controller.abort('timeout')
          const timer=setTimeout(()=>controller.abort('timeout'),Math.max(0,deadline))
          try{
            await png(cwd,result.master,row,width,controller,Math.ceil(deadline/1000))
          }catch(e){row.status='failed';row.error=e.message}
          finally{clearTimeout(timer)}
        }
        signal.throwIfAborted()
        if(prior){
          for(const previous of prior.record.result.formats){
            if(requested.includes(previous.format))continue
            if(previous.status==='done'){
              const data=bytes(prior.cwd,previous.file)
              if(hash(data)!==prior.sums[previous.file])fail('redraw_changed',409)
              writeFileSync(join(cwd,previous.file),data,{flag:'wx'})
            }
            result.formats.push(previous)
          }
        }
        const files=(result.formats??[]).filter(row=>row.status==='done').map(row=>row.file)
        item.sums=Object.fromEntries(files.map(name=>[name,hash(bytes(cwd,name))]))
        result.partial=result.formats?.some(r=>r.status==='failed')??false
        const final={...record,...worker,files,result,finished:Date.now()}
        writeFileSync(join(dir,runId+'.json'),JSON.stringify({record:final,sums:item.sums}),{flag:'wx'})
        const next=join(dir,randomUUID()+'.tmp')
        writeFileSync(next,runId,{flag:'wx'})
        renameSync(next,join(dir,'latest'))
        Object.assign(record,final)
      }catch(e){
        const timeout=signal.reason==='timeout'
        Object.assign(record,{status:signal.aborted&&!timeout?'cancelled':'failed',finished:Date.now(),
          error:timeout?'viz_timeout':signal.aborted?'viz_cancelled':e.message,files:[]})
        try{
          if(realpathSync(cwd)===cwd)rmSync(cwd,{recursive:true,force:true,maxRetries:3})
        }catch(error){record.cleanupError=error.code}
      }
    }).finally(()=>active.delete(key))
    return {ok:true,runId}
  }
}
