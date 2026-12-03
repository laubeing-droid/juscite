#!/usr/bin/env node
/** Actual P skill activation, resolver, model tool and durable configuration; synthetic roots. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const repo=fileURLToPath(new URL('..',import.meta.url)), self=fileURLToPath(import.meta.url)
if(process.argv[2]!=='--worker'){
 const root=mkdtempSync(join(tmpdir(),'juscite-137-skills-'))
 try{
  const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]))
  Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),DSH_HOME:join(root,'dsh'),JUSCITE_DATA_DIR:root,JUSCITE_SKIP_LOCAL_ENV:'1'})
  const result=spawnSync(process.execPath,[self,'--worker',root],{env,windowsHide:true,stdio:'inherit',timeout:90000});if(result.error)throw result.error;process.exitCode=result.status??1
 }finally{assert.equal(dirname(resolve(root)),resolve(tmpdir()));rmSync(root,{recursive:true,force:true,maxRetries:10})}
}else{
 const root=process.argv[3], skills=join(root,'native-skills'), skill=join(skills,'synthetic-review')
 mkdirSync(skill,{recursive:true});writeFileSync(join(skill,'skill.json'),JSON.stringify({name:'synthetic-review',description:'合成复核技能',triggers:{commands:['/synthetic-review'],promptPatterns:[],fileTypes:[]}}));writeFileSync(join(skill,'SKILL.md'),'# 合成技能\nSYNTHETIC-INSTRUCTION-MARKER-137\n')
 Object.assign(process.env,{JUSCITE_SKILL_ROOTS:skills,JUSCITE_NATIVE_SKILL_ROOTS:skills,JUSCITE_USER_SKILL_ROOT:join(root,'installed')})
 const {openStore}=await import('../runtime/dist/store/db.js'),{EventBus}=await import('../runtime/dist/server/events.js'),{ApprovalGate}=await import('../runtime/dist/server/approval-gate.js'),{UserInputGate}=await import('../runtime/dist/server/user-input-gate.js'),{DshPluginHost}=await import('../runtime/dist/host/dsh/host.js')
 const store=openStore(join(root,'host')),bus=new EventBus(store),options={dataDir:root,store,bus,gate:new ApprovalGate(store,bus),userInputGate:new UserInputGate(),approvalPolicy:'auto'};let host=new DshPluginHost(options)
 let count=0;const check=(label,value)=>{assert.ok(value,label);count++;console.log('PASS '+label)}
 const call=async(path,body)=>{const url=new URL('http://127.0.0.1/api/juscite-skills-catalog/'+path),route=host.connectionFetchResolve(url.pathname);assert.ok(route,path);return route.fetch(new Request(url,{method:body===undefined?'GET':'POST',...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})}))}
 let serial=0
 const tool=async(name,args)=>{const id='skill-'+ ++serial;store.createThread({id,title:id,status:'idle',mode:'agent'});store.createTurn({id:'turn-'+id,thread_id:id,status:'running'});return host.moduleHost().toolsOf('juscite.bridge.juscite-skills').find(row=>row.name===name).run(args,{threadId:id,turnId:'turn-'+id,mode:'agent',callId:'call-'+id})}
 try{
  const mounted=await host.mountPackage(join(repo,'plugins/dsh-engine/skills'));check('actual-skills-package-and-client-mounted',mounted.every(row=>row.status==='started')&&host.clientBundles().some(row=>row.plugin==='@juscite/dsh-skills'))
  const listed=await(await call('list')).json(),item=listed.skills.find(row=>row.name==='synthetic-review');check('actual-directory-provides-existing-default',item&&item.enabled!==false)
  let injected=await(await call('resolve-turn',{prompt:'/synthetic-review',filePaths:[]})).json();check('enabled-skill-reaches-real-D3-resolver',injected.injectionText?.includes('SYNTHETIC-INSTRUCTION-MARKER-137'))
  let value=await(await call('activation',{id:item.id,enabled:false})).json();check('public-toggle-persists-one-owner-config',value.skills.find(row=>row.id===item.id).enabled===false&&JSON.parse(readFileSync(join(root,'skills/custom/.activation.json'),'utf8')).disabled.includes(item.id))
  injected=await(await call('resolve-turn',{prompt:'/synthetic-review',filePaths:[]})).json();check('disabled-skill-never-reaches-D3',injected.activeSkillIds.length===0&&!JSON.stringify(injected).includes('SYNTHETIC-INSTRUCTION-MARKER-137'))
  const loaded=await tool('load_skill',{skill_id:item.id});check('model-load-tool-cannot-bypass-disabled-skill',loaded.found===false&&!JSON.stringify(loaded).includes('SYNTHETIC-INSTRUCTION-MARKER-137'))
  check('admin-can-still-read-disabled-description',(await call('detail?id='+encodeURIComponent(item.id))).ok)
  check('resource-tool-refuses-disabled-skill',!(await(await call('resources?skill='+encodeURIComponent(item.id))).json()).files)
  await host.disposeAllAsync();host=new DshPluginHost(options);check('fresh-host-reopens-same-owned-skill-state',(await host.mountPackage(join(repo,'plugins/dsh-engine/skills'))).every(row=>row.status==='started'))
  value=await(await call('list')).json();check('disable-survives-actual-package-reopen',value.skills.find(row=>row.id===item.id).enabled===false)
  await call('activation',{id:item.id,enabled:true});injected=await(await call('resolve-turn',{prompt:'/synthetic-review',filePaths:[]})).json();check('explicit-enable-restores-real-injection',injected.injectionText?.includes('SYNTHETIC-INSTRUCTION-MARKER-137'))
  const before=readFileSync(join(root,'skills/custom/.activation.json'),'utf8');check('unknown-skill-refused-without-writing',(await call('activation',{id:'missing',enabled:false})).status===404&&readFileSync(join(root,'skills/custom/.activation.json'),'utf8')===before)
  check('invalid-state-refused-at-HTTP-boundary',(await call('activation',{id:item.id,enabled:'false'})).status===400)
  console.log('RESULT '+count+'/'+count+' PASS; native candidate NOT_RUN')
 }finally{await host.disposeAllAsync()}
}
