#!/usr/bin/env node
/** Real DSH host in a wholly synthetic packaged face; no KS/pool/build or timing threshold.
 * @cat:守卫
 * Usage: node probes/probe-bundled-code-loading.mjs [--runtime-dist <fresh runtime/dist>]
 */
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {copyFileSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,symlinkSync,unlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve,sep} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
const repo=fileURLToPath(new URL('..',import.meta.url)),self=fileURLToPath(import.meta.url)
if(process.argv[2]!=='--worker'){
 const at=process.argv.indexOf('--runtime-dist'),dist=resolve(at<0?join(repo,'runtime/dist'):process.argv[at+1]),root=mkdtempSync(join(tmpdir(),'juscite-bundled-loading-'))
 try{
  const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]))
  for(const dir of['roaming','local','tmp'])mkdirSync(join(root,dir))
  Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),TEMP:join(root,'tmp'),TMP:join(root,'tmp'),JUSCITE_DATA_DIR:join(root,'data'),DSH_HOME:join(root,'dsh'),JUSCITE_SKIP_LOCAL_ENV:'1'})
  const child=spawnSync(process.execPath,[self,'--worker',root,dist],{env,cwd:root,stdio:'inherit',windowsHide:true,timeout:90000});if(child.error)throw child.error;process.exitCode=child.status??1
 }finally{
  assert.equal(dirname(resolve(root)),resolve(tmpdir()));assert.ok(root.includes('juscite-bundled-loading-'))
  const modules=join(root,'face/node_modules');if(existsSync(modules)){assert.ok(lstatSync(modules).isSymbolicLink());unlinkSync(modules)}
  rmSync(root,{recursive:true,force:true,maxRetries:15})
 }
}else{
 const root=process.argv[3],dist=process.argv[4],face=join(root,'face'),packaged=join(face,'plugins/dsh-engine'),dataDir=join(root,'data'),sdk=['dsh-tools','schemastery','dsh-user-questions']
 const put=(file,value)=>{mkdirSync(dirname(file),{recursive:true});writeFileSync(file,value)}
 // Copy only current source-backed outputs, never retired/stale dist files.
 let copied=0
 function copyOutputs(source,rel=''){
  for(const entry of readdirSync(source,{withFileTypes:true})){
   const child=join(rel,entry.name),path=join(source,entry.name)
   if(entry.isDirectory())copyOutputs(path,child)
   else if(entry.isFile()&&!entry.name.endsWith('.d.ts')){const output=child.replace(/\.ts$/,'.js'),input=join(dist,output);if(existsSync(input)){mkdirSync(dirname(join(face,'dist',output)),{recursive:true});copyFileSync(input,join(face,'dist',output));copied++}}
  }
 }
 copyOutputs(join(repo,'runtime/src'));put(join(face,'package.json'),'{"type":"module","name":"synthetic-packaged-face"}')
 symlinkSync(join(dirname(dist),'node_modules'),join(face,'node_modules'),'junction')
 for(const name of sdk)for(const file of['package.json','index.js'])for(const target of[join(face,'dsh-shims'),join(packaged,'node_modules')]){
  const dest=join(target,'@deepseek-ai',name,file);mkdirSync(dirname(dest),{recursive:true});copyFileSync(join(dirname(dist),'dsh-shims/@deepseek-ai',name,file),dest)
 }
 const imp=name=>import(pathToFileURL(join(face,'dist',name+'.js')).href)
 const [{DshPluginHost},{openStore},{EventBus},{ApprovalGate},{UserInputGate},{registerExternalToolNames}]=await Promise.all(['host/dsh/host','store/db','server/events','server/approval-gate','server/user-input-gate','server/tool-allowlist'].map(imp))
 const store=openStore(dataDir),bus=new EventBus(store),host=new DshPluginHost({dataDir,store,bus,gate:new ApprovalGate(store,bus),userInputGate:new UserInputGate(),approvalPolicy:'auto',registerToolNames:registerExternalToolNames})
 store.createThread({id:'synthetic-thread',title:'Synthetic only',status:'idle',mode:'agent'});store.createTurn({id:'synthetic-turn',thread_id:'synthetic-thread',status:'running'})
 const version=JSON.parse(readFileSync(join(face,'node_modules/semver/package.json'),'utf8')).version,state={imported:[],applied:[],sequence:[],hooks:[],disposed:[]};globalThis.__bundledLoadingProbe=state
 let passed=0,failed=0;const check=(name,ok,detail='')=>{ok?passed++:failed++;console.log((ok?'PASS ':'FAIL ')+name+(detail?' :: '+detail:''))}
 function bundle(base,name,options={}){
  const dir=join(base,name),tool='probe_bundle_'+name.replaceAll('-','_'),dsh={bundle:{patch:'./cordis.patch.yml'}}
  if(options.channel!==null)dsh.channel=options.channel||'public'
  put(join(dir,'package.json'),JSON.stringify({name:'@synthetic/'+name,version:'1.0.0',type:'module',main:'index.js',dependencies:{semver:options.badDependency?'0.0.0-not-installed':version},dsh}))
  put(join(dir,'cordis.patch.yml'),'- insert:\n    - id: loading-'+name+'\n      name: "@synthetic/'+name+'"\n')
  put(join(dir,'index.js'),`import {defineTool} from '@deepseek-ai/dsh-tools';import z from '@deepseek-ai/schemastery';import{TIMED_WAIT_PARAMETER}from'@deepseek-ai/dsh-user-questions';import semver from'semver';
const state=globalThis.__bundledLoadingProbe;state.imported.push(${JSON.stringify(name)});
export const name=${JSON.stringify(name)};export const inject=['tools','events'];export const Config=z.object({label:z.string().default('synthetic-default')});
export async function apply(ctx,config){state.sequence.push(name+':start');await new Promise(resolve=>setTimeout(resolve,${options.delay||0}));state.applied.push(name);ctx.on('tools/pre-execute',(_exec,next)=>{state.hooks.push(name);return next()});ctx.tools.register(defineTool({name:${JSON.stringify(tool)},description:'Synthetic fixture',policy:'auto',parameters:{},async execute(){return{entry:import.meta.url,label:config.label,timed:TIMED_WAIT_PARAMETER,version:semver.valid(${JSON.stringify(version)})}}}));ctx.effect(()=>()=>state.disposed.push(name));state.sequence.push(name+':end')}`)
  return{dir,name,tool}
 }
 const mount=async fixture=>(await host.mountPackage(fixture.dir))[0]
 const details=async(fixture,row)=>row.status==='started'?(await host.runPluginTool(fixture.tool,{}, {threadId:'synthetic-thread',turnId:'synthetic-turn',mode:'agent'})).result:null
 const stageOf=value=>value?.entry?dirname(fileURLToPath(value.entry)):''
 const isStage=dir=>dir.startsWith(join(dataDir,'dsh-plugins/staged')+sep)
 const stagedCount=()=>host.stagedDirs.length
 const sources=[]
 try{
  check('temporary-current-source-backed-face',copied>0&&face.startsWith(root+sep)&&!Object.keys(process.env).some(key=>/API_KEY|NODE_OPTIONS|ELECTRON_RUN_AS_NODE/.test(key)))
  check('three-common-shims-are-six-ordinary-files',sdk.every(name=>['package.json','index.js'].every(file=>{const stat=lstatSync(join(packaged,'node_modules/@deepseek-ai',name,file));return stat.isFile()&&!stat.isSymbolicLink()})))
  const direct=bundle(packaged,'direct');sources.push(direct.dir);const directRow=await mount(direct),directValue=await details(direct,directRow)
  check('canonical-packaged-code-is-loaded-in-place',directRow.status==='started'&&stageOf(directValue)===direct.dir&&!host.stagedDirs.includes(direct.dir))
  check('all-three-normal-shims-and-locked-dependency-work',directValue?.label==='synthetic-default'&&directValue?.timed==='timeout'&&directValue?.version===version)
  for(const[label,base]of[['external',join(root,'external')],['prefix-shadow',join(face,'plugins/dsh-engine-shadow')],['source-layout',join(root,'source/plugins/dsh-engine')],['nested-child',join(packaged,'group')]]){
   const fixture=bundle(base,label);sources.push(fixture.dir);const row=await mount(fixture),value=await details(fixture,row)
   check(label+'-retains-normal-staging',row.status==='started'&&isStage(stageOf(value))&&stageOf(value)!==fixture.dir&&value.version===version)
  }
  const local=bundle(packaged,'local-nm');sources.push(local.dir);put(join(local.dir,'node_modules/semver/package.json'),'{"main":"index.js"}');put(join(local.dir,'node_modules/semver/index.js'),'globalThis.__bundledLoadingProbe.imported.push("poison-local-semver");module.exports={valid:()=>"poison"}');put(join(local.dir,'node_modules/dev-only/sentinel.txt'),'synthetic dev dependency');put(join(local.dir,'ks/node_modules/deep/runtime.txt'),'synthetic required deep payload')
  const localRow=await mount(local),localValue=await details(local,localRow),localStage=stageOf(localValue)
  check('package-local-node-modules-forces-staging',localRow.status==='started'&&isStage(localStage)&&localStage!==local.dir)
  check('root-dependencies-filtered-deep-payload-retained',localValue?.version===version&&!state.imported.includes('poison-local-semver')&&!existsSync(join(localStage,'node_modules/dev-only/sentinel.txt'))&&readFileSync(join(localStage,'ks/node_modules/deep/runtime.txt'),'utf8')==='synthetic required deep payload')
  const badDep=bundle(packaged,'bad-dependency',{badDependency:true}),badRow=await mount(badDep)
  check('wrong-dependency-rejected-before-package-code',badRow.status==='failed'&&badRow.reason.includes('dependency')&&!state.imported.includes(badDep.name))
  for(const[channel,code]of[[null,'bridge_channel_missing'],['unknown-channel','bridge_channel_unknown']]){
   const fixture=bundle(packaged,channel===null?'no-channel':'unknown-channel',{channel}),before=stagedCount();let error
   try{await mount(fixture)}catch(value){error=value}
   check(code+'-before-staging-or-execution',error?.code===code&&stagedCount()===before&&!state.imported.includes(fixture.name))
  }
  for(const link of['asset-link','node_modules']){
   const fixture=bundle(join(root,'external'),link==='asset-link'?'bad-link':'bad-nm-link'),target=join(root,'synthetic-link-target-'+link);mkdirSync(target);put(join(target,'keep.txt'),'synthetic target untouched');symlinkSync(target,join(fixture.dir,link),'junction');const row=await mount(fixture)
   check('external-'+link+'-still-named-refusal',row.status==='failed'&&row.reason.includes('bridge_bad_manifest')&&row.reason.includes('symlink')&&!state.imported.includes(fixture.name)&&readFileSync(join(target,'keep.txt'),'utf8')==='synthetic target untouched');unlinkSync(join(fixture.dir,link))
  }
  const marker=join(packaged,'node_modules/@deepseek-ai/dsh-tools/package.json');renameSync(marker,marker+'.bak')
  try{const fixture=bundle(packaged,'no-build-marker');sources.push(fixture.dir);const row=await mount(fixture),value=await details(fixture,row);check('missing-build-marker-falls-back-to-staging',row.status==='started'&&isStage(stageOf(value)))}finally{renameSync(marker+'.bak',marker)}
  const a=bundle(packaged,'ordered-a',{delay:12}),b=bundle(packaged,'ordered-b');sources.push(a.dir,b.dir);const manifest=join(packaged,'synthetic-manifest.json');put(manifest,JSON.stringify({version:1,plugins:[{source:'ordered-a'},{source:'ordered-b'}]}));const sequenceAt=state.sequence.length,report=await host.mountFromManifest(manifest)
  check('manifest-async-apply-remains-serial',report.started.length===2&&report.failed.length===0&&state.sequence.slice(sequenceAt).join(',')==='ordered-a:start,ordered-a:end,ordered-b:start,ordered-b:end')
  state.hooks.length=0;await details(b,report.started[1]);check('waterfall-keeps-declaration-order',state.hooks.filter(x=>x.startsWith('ordered-')).join(',')==='ordered-a,ordered-b')
  const expectedDispose=[...state.applied].reverse(),stages=[...host.stagedDirs];await host.disposeAllAsync()
  check('disposal-keeps-registered-reverse-order',state.disposed.join(',')===expectedDispose.join(','))
  check('dispose-never-deletes-bundled-or-external-sources',sources.every(dir=>existsSync(join(dir,'index.js')))&&sdk.every(name=>existsSync(join(packaged,'node_modules/@deepseek-ai',name,'package.json'))))
  check('dispose-removes-only-temporary-stage-copies',stages.length>0&&stages.every(dir=>isStage(dir)&&!existsSync(dir)))
  const cancelHost=new DshPluginHost({dataDir,store,bus,gate:new ApprovalGate(store,bus),userInputGate:new UserInputGate(),approvalPolicy:'auto',registerToolNames:registerExternalToolNames})
  try{
   const pre=bundle(join(root,'cancel-external'),'pre-aborted'),preManifest=join(root,'pre-aborted.json'),preAbort=new AbortController();put(preManifest,JSON.stringify({version:1,plugins:[{source:pre.dir}]}));preAbort.abort()
   const preReport=await cancelHost.mountFromManifest(preManifest,{signal:preAbort.signal})
   check('pre-aborted-manifest-runs-no-package-code',preReport.started.length===0&&preReport.failed.length===0&&!state.imported.includes(pre.name)&&cancelHost.stagedDirs.length===0)
   let finishApply,beginApply,finishDispose,beginDispose
   state.cancelApplyGate=new Promise(done=>{finishApply=done});const applying=new Promise(done=>{beginApply=done});state.cancelApplyEntered=beginApply
   state.cancelDisposeGate=new Promise(done=>{finishDispose=done});const disposingEntered=new Promise(done=>{beginDispose=done});state.cancelDisposeEntered=beginDispose
   const current=bundle(join(root,'cancel-external'),'cancel-current'),later=bundle(join(root,'cancel-external'),'cancel-later'),cancelManifest=join(root,'cancel-mid-apply.json'),abort=new AbortController()
   put(join(current.dir,'index.js'),`const state=globalThis.__bundledLoadingProbe;state.imported.push('cancel-current');export const name='cancel-current';export async function apply(ctx){state.cancelActive=1;state.sequence.push('cancel-current:start');state.cancelApplyEntered();await state.cancelApplyGate;ctx.effect(()=>async()=>{state.cancelDisposeEntered();await state.cancelDisposeGate;state.cancelActive=0;state.disposed.push('cancel-current')});state.sequence.push('cancel-current:end')}`)
   put(cancelManifest,JSON.stringify({version:1,plugins:[{source:current.dir},{source:later.dir}]}));const sequenceAt=state.sequence.length,mounting=cancelHost.mountFromManifest(cancelManifest,{signal:abort.signal})
   await Promise.race([applying,mounting.then(()=>{throw Error('controlled package never entered apply')})]);abort.abort();finishApply();const cancelled=await mounting
   check('mid-apply-abort-settles-current-package-without-starting-next',cancelled.started.length===1&&cancelled.failed.length===0&&!state.imported.includes(later.name)&&state.sequence.slice(sequenceAt).join(',')==='cancel-current:start,cancel-current:end')
   const cancelStages=[...cancelHost.stagedDirs];let disposalFinished=false;const disposing=cancelHost.disposeAllAsync().then(()=>{disposalFinished=true})
   await Promise.race([disposingEntered,disposing.then(()=>{throw Error('async disposer was not awaited')})]);const waited=!disposalFinished&&state.cancelActive===1;finishDispose();await disposing
   check('cancelled-mount-awaits-async-disposal-with-no-owned-stage-residue',waited&&state.cancelActive===0&&cancelStages.length===1&&cancelStages.every(dir=>isStage(dir)&&!existsSync(dir))&&existsSync(join(current.dir,'index.js'))&&existsSync(join(later.dir,'index.js')))
  }finally{await cancelHost.disposeAllAsync()}
 }finally{await host.disposeAllAsync();delete globalThis.__bundledLoadingProbe}
 console.log('PROBE-BUNDLED-CODE-LOADING: '+passed+'/'+(passed+failed)+' PASS');process.exitCode=failed?1:0
}
