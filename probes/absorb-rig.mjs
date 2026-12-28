/** 吸收套件底座：隔离数据目录＋回环 HTTP＋真实插件挂载（与 patentRig 同形，挂载清单由调用方给） */
// 来源：产品仓 juscite probes/patent-rig.mjs 整文件复制改造（自家代码，absorb 副本基线）；按 PREP-03 施工单改 5 处参数化，其中改法(5) 的字面默认参 domain=domain 系自引用（TDZ，实测 ReferenceError），按最直接等价写法改为 d=domain（fetch 行同步用 d），其余逐字。
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,rmdirSync,statSync,symlinkSync,unlinkSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {openStore} from '../runtime/dist/store/db.js'
import {EventBus} from '../runtime/dist/server/events.js'
import {ApprovalGate} from '../runtime/dist/server/approval-gate.js'
import {UserInputGate} from '../runtime/dist/server/user-input-gate.js'
import {DshPluginHost} from '../runtime/dist/host/dsh/host.js'
import {sendDshPluginResponse,sendJson} from '../runtime/dist/server/http-server.js'
export async function absorbRig({prefix='abs-',plugins=[],domain='patent',toolOwner='juscite.bridge.juscite-legal',modelTextComplete,assertOutbound,keychain,turns,extra=()=>false}={}){
 const repo=resolve(dirname(fileURLToPath(import.meta.url)),'..')
 const dataRoot=process.env.JUSCITE_PROBE_DATA_ROOT||join(repo,'probes/out')
 mkdirSync(dataRoot,{recursive:true})
 const root=mkdtempSync(join(dataRoot,prefix));console.log('ARTIFACTS='+root)
 const environment={DSH_HOME:join(root,'dsh'),JUSCITE_DATA_DIR:join(root,'runtime'),JUSCITE_CASES_DIR:join(root,'engine'),JUSCITE_CASES_REGISTRY_DB:join(root,'registry.db'),JUSCITE_CASES_REGISTRY_ROOT:join(root,'files'),JUSCITE_CLIENTS_BOOK_DB:join(root,'clients.db'),JUSCITE_EVIDENCE_DB:join(root,'evidence.db'),JUSCITE_EVIDENCE_ROOT:join(root,'evidence'),JUSCITE_PATENT_DB:join(root,'patent.db'),JUSCITE_DOCS_DB:join(root,'docs.db'),JUSCITE_RUNTIME_TOKEN:'synthetic-abs',JUSCITE_SKIP_LOCAL_ENV:'1'},saved=new Map([...Object.keys(environment),'JUSCITE_RUNTIME_URL'].map(k=>[k,process.env[k]]));Object.assign(process.env,environment)
 // P05-W08 只移动合成宿主临时装载区。原插件从候选树重新挂载，保留每次独立副本。
 const stage=join(environment.JUSCITE_DATA_DIR,'dsh-plugins','staged')
 let scratch
 if(process.platform==='win32' && process.env.JUSCITE_PROBE_STAGE_ROOT){
   mkdirSync(dirname(stage),{recursive:true})
   scratch=mkdtempSync(join(process.env.JUSCITE_PROBE_STAGE_ROOT,'juscite-probe-'))
   // 插件按 import.meta.url 向上查找随包依赖，跨盘也必须指向同一候选的资产。
   mkdirSync(join(scratch,'staged'))
   symlinkSync(join(repo,'packaging','assets-src'),join(scratch,'assets'),'junction')
   mkdirSync(join(scratch,'packaging'))
   symlinkSync(join(repo,'packaging','assets-src'),join(scratch,'packaging','assets-src'),'junction')
   symlinkSync(join(scratch,'staged'),stage,'junction')
 }
 const store=openStore(environment.JUSCITE_DATA_DIR),bus=new EventBus(store),names=[],policies=[];let host
 // P03-W06：可选 turns 注入（TurnManager 实例或 ({store,bus})=>TurnManager 工厂）；缺省旧行为不变。
 const turnManager=typeof turns==='function'?turns({store,bus}):turns
 const makeHost=()=>new DshPluginHost({modelTextComplete,assertOutbound,keychain,...(turnManager?{documentTurns:turnManager}:{}),dataDir:environment.JUSCITE_DATA_DIR,store,bus,gate:new ApprovalGate(store,bus),userInputGate:new UserInputGate(),approvalPolicy:'auto',registerToolNames:values=>names.push(...values),registerToolPolicies:values=>policies.push(...values)})
 host=makeHost();const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://127.0.0.1');if(await extra(req,res,url,()=>host))return
 const route=host.connectionFetchResolve(url.pathname.replace('/v1/dsh/plugin-api',''));if(!route)return sendJson(res,404,{message:'synthetic route missing'});const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=Buffer.concat(chunks);return sendDshPluginResponse(res,await route.fetch(new Request(url.href,{method:req.method,...(body.length?{body,headers:{'content-type':'application/json'}}:{})})))
 }catch(error){sendJson(res,error.status||500,{message:error.message})}})
 server.keepAliveTimeout=120_000;server.headersTimeout=125_000 // P01-W58：段内长间隔（如 W52 的 node --test ~7s）超 node 默认 5s keep-alive 会让下一请求 ECONNRESET；调大只影响空闲连接复用，不改任何断言
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;process.env.JUSCITE_RUNTIME_URL=base
 const mount=async()=>{const mounted=new Set();for(const raw of plugins){const aliasMap={patent:'legal',calc:'legal','data-provider':'workspace',memory:'knowledge',viz:'cases'};const name=aliasMap[raw]&&!existsSync(join(repo,'plugins/dsh-engine',raw))?aliasMap[raw]:raw;if(mounted.has(name))continue;mounted.add(name);const value=await host.mountPackage(join(repo,'plugins/dsh-engine',name));assert.equal(value[0].status,'started',JSON.stringify(value))}}
 async function close(){
   try{
     server.closeAllConnections()
     if(server.listening)await new Promise(r=>server.close(r))
     await host.disposeAllAsync()
   }finally{
     for(const[k,v]of saved){if(v===undefined)delete process.env[k];else process.env[k]=v}
     if(scratch){
       for(const link of [stage,join(scratch,'packaging','assets-src'),join(scratch,'assets')]){
         try{if(existsSync(link))unlinkSync(link)}catch{}
       }
       try{rmdirSync(join(scratch,'packaging'))}catch{}
       try{rmSync(join(scratch,'staged'),{recursive:true,force:true})}catch{}
       try{rmdirSync(scratch)}catch{}
       scratch=undefined
     }
   }
 }
 try{await mount()}catch(error){await close();throw error}
 const request=async(path,body,d=domain)=>{const response=await fetch(base+'/v1/dsh/plugin-api/api/juscite-'+d+path,body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});return{status:response.status,body:await response.json()}}
 const api=async(path,body,domain)=>{const value=await request(path,body,domain);assert.equal(value.status,200,JSON.stringify(value.body));return value.body}
 let calls=0;const tool=async(name,args,owner=toolOwner)=>{const id='patent-probe-'+(++calls);store.createThread({id,title:id,status:'idle',mode:'agent'});store.createTurn({id:'turn_'+id,thread_id:id,status:'running'});const declaration=host.moduleHost().toolsOf(owner).find(t=>t.name===name);assert.ok(declaration);return declaration.run(args,{threadId:id,turnId:'turn_'+id,callId:'call_'+id,mode:'agent'})}
 return{repo,root,base,server,store,bus,turns:turnManager,names,policies,api,request,tool,get host(){return host},async reopen(){await host.disposeAllAsync();host=makeHost();await mount()},close}
}

export const EXPECTED_DOMAINS = Object.freeze(['butler', 'cases', 'docs', 'flow', 'knowledge', 'legal', 'schedule-links', 'skills', 'workspace'])
export const EXPECTED_MODULES = Object.freeze(EXPECTED_DOMAINS.map((d) => `juscite.bridge.juscite-${d}`))

export function readSourceTree(targetPath, exts = ['.ts', '.tsx', '.js', '.mjs', '.jsx']) {
  if (!existsSync(targetPath)) return ''
  if (statSync(targetPath).isFile()) return readFileSync(targetPath, 'utf8')
  const out = []
  const skipDirs = new Set(['node_modules', 'vendor', 'upstream', 'test', 'tests', '__tests__', 'dist', 'out'])
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.isDirectory()) { if (!skipDirs.has(ent.name)) walk(join(dir, ent.name)) }
      else if (ent.isFile() && exts.some((e) => ent.name.endsWith(e)) && !ent.name.includes('.test.') && !ent.name.includes('.spec.')) {
        out.push(readFileSync(join(dir, ent.name), 'utf8'))
      }
    }
  }
  walk(targetPath)
  return out.join('\n')
}

export function readShellIpcSource(repoOrMainDir) {
  const mainDir = existsSync(join(repoOrMainDir, 'ipc.ts')) || existsSync(join(repoOrMainDir, 'ipc.js'))
    ? repoOrMainDir
    : join(repoOrMainDir, 'shell-source', 'src', 'main')
  const parts = []
  for (const name of ['ipc.ts', 'ipc.js']) {
    const p = join(mainDir, name)
    if (existsSync(p)) { parts.push(readFileSync(p, 'utf8')); break }
  }
  if (existsSync(join(mainDir, 'ipc'))) parts.push(readSourceTree(join(mainDir, 'ipc'), ['.ts', '.js']))
  return parts.join('\n')
}

export function readDocsClientSource(repo) {
  const base = join(repo, 'plugins', 'dsh-engine', 'docs', 'client')
  return [
    existsSync(join(base, 'docs-client.js')) ? readFileSync(join(base, 'docs-client.js'), 'utf8') : '',
    readSourceTree(join(base, 'sections')),
  ].filter(Boolean).join('\n')
}

export function readCasesClientSource(repo) {
  const base = join(repo, 'plugins', 'dsh-engine', 'cases', 'client')
  return [
    existsSync(join(base, 'cases-client-source.js')) ? readFileSync(join(base, 'cases-client-source.js'), 'utf8') : '',
    existsSync(join(base, 'viz-lazy-page.js')) ? readFileSync(join(base, 'viz-lazy-page.js'), 'utf8') : '',
    readSourceTree(join(base, 'panels')),
  ].filter(Boolean).join('\n')
}

export function readWorkspaceClientSource(repo) {
  const base = join(repo, 'plugins', 'dsh-engine', 'workspace', 'client')
  return [
    existsSync(join(base, 'workspace-client.js')) ? readFileSync(join(base, 'workspace-client.js'), 'utf8') : '',
    readSourceTree(join(base, 'ws-parts')),
    readSourceTree(join(base, 'components')),
    readSourceTree(join(base, 'helpers')),
  ].filter(Boolean).join('\n')
}

