import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {fail} from './env.js'
import {localFile} from './run.js'

export function templateOf(type){
  if(!['selfprint-quick-map','selfprint-timeline','selfprint-graph','selfprint-outline'].includes(type))
    fail('selfprint_unknown_template')
  return type
}

export function checkManifest(view,dir){
  const name=view.stale[0]
  if(name==='render')fail('timeline_artifact_changed',409)
  if(!existsSync(join(dir,name)))fail('missing_json:'+name,409)
  try{JSON.parse(readFileSync(localFile(dir,name),'utf8'))}catch{fail('bad_json:'+name,409)}
  fail('state_mismatch:'+name,409)
}

export async function selfprint({job,cmd,p,run,vizRunner,binding,dir,signal,check,write,read,hash,materials}){
  const source=cmd==='read'&&p.materials?materials(p.materials):job.materials
  const record=await vizRunner.pipeline(binding,dir,cwd=>{
    if(cmd==='read'){
      const bindings={}
      for(const {file,text,...meta} of source){
        writeFileSync(join(cwd,file),text,{flag:'wx'})
        bindings[file]=meta
      }
      write(cwd,'sources.json',bindings)
    }else if(cmd!=='shape'){
      write(cwd,'state.json',job.state)
      if(cmd==='offer'){
        if(typeof p.txt==='string')writeFileSync(join(cwd,'verdicts.txt'),p.txt,{flag:'wx'})
        else if(p.verdicts!==undefined)write(cwd,'verdicts.json',p.verdicts)
      }else if(job.state.verdicts)write(cwd,'verdicts.json',job.verdicts)
      if(cmd==='render'&&p.items!==undefined)write(cwd,'items.json',p.items)
      else if(cmd!=='render'&&job.state.items)write(cwd,'items.json',job.items)
    }
  },[cmd,job.template],signal)
  Object.assign(run,record)
  signal.throwIfAborted()
  const cwd=join(dir,record.runId)
  if(!existsSync(join(cwd,'selfprint.json')))fail(record.error||'selfprint_missing_result')
  const {shape,redo,error}=read(cwd,'selfprint.json')
  await check()
  signal.throwIfAborted()
  job.shape=shape
  job.redo=redo
  if(redo.length||error||record.status!=='done'){
    run.status='failed'
    run.error=error||(redo.length?'selfprint_redo':record.error)
    return
  }
  if(cmd==='shape'||cmd==='next')return
  const state=read(cwd,'state.json')
  let render
  if(cmd==='render'){
    const files=['selfprint.svg','selfprint-trace.json']
    const trace=read(cwd,files[1])
    if(!trace.rows.length||!readFileSync(localFile(cwd,files[0]),'utf8').endsWith('</svg>'))fail('selfprint_output_missing')
    render={files,trace,revision:run.revision,runId:record.runId,checked:false,
      digests:Object.fromEntries(files.map(name=>[name,hash(readFileSync(localFile(cwd,name)))]))}
  }
  if(cmd==='ack')job.render.checked=true
  else{
    if(job.render){
      job.history.push({...job.render,invalidated:true,basis:job.materials.map(({id,version})=>({id,version}))})
      job.invalidated={revision:run.revision,from:cmd}
    }
    job.render=render??null
  }
  job.materials=source
  job.state=state
  job.verdicts=state.verdicts??[]
  job.items=state.items??[]
}
