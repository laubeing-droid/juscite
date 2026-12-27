/** Real mounted patent/cases/data-provider owners; synthetic local HTTP and SQLite only. */
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {existsSync,mkdirSync,mkdtempSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {openStore} from '../runtime/dist/store/db.js'
import {EventBus} from '../runtime/dist/server/events.js'
import {ApprovalGate} from '../runtime/dist/server/approval-gate.js'
import {UserInputGate} from '../runtime/dist/server/user-input-gate.js'
import {DshPluginHost} from '../runtime/dist/host/dsh/host.js'
import {sendDshPluginResponse,sendJson} from '../runtime/dist/server/http-server.js'
export async function patentRig(prefix='p131-',extra=()=>false,{includeDocs=false}={}){
 const repo=resolve(dirname(fileURLToPath(import.meta.url)),'..');mkdirSync(join(repo,'probes/out'),{recursive:true});const root=mkdtempSync(join(repo,'probes/out',prefix));console.log('ARTIFACTS='+root)
 const environment={DSH_HOME:join(root,'dsh'),JUSCITE_DATA_DIR:join(root,'runtime'),JUSCITE_CASES_DIR:join(root,'engine'),JUSCITE_CASES_REGISTRY_DB:join(root,'registry.db'),JUSCITE_CASES_REGISTRY_ROOT:join(root,'files'),JUSCITE_CLIENTS_BOOK_DB:join(root,'clients.db'),JUSCITE_EVIDENCE_DB:join(root,'evidence.db'),JUSCITE_EVIDENCE_ROOT:join(root,'evidence'),JUSCITE_PATENT_DB:join(root,'patent.db'),JUSCITE_DOCS_DB:join(root,'docs.db'),JUSCITE_RUNTIME_TOKEN:'synthetic-131',JUSCITE_SKIP_LOCAL_ENV:'1'},saved=new Map([...Object.keys(environment),'JUSCITE_RUNTIME_URL'].map(k=>[k,process.env[k]]));Object.assign(process.env,environment)
 const store=openStore(environment.JUSCITE_DATA_DIR),bus=new EventBus(store),names=[],policies=[];let host
 const makeHost=()=>new DshPluginHost({dataDir:environment.JUSCITE_DATA_DIR,store,bus,gate:new ApprovalGate(store,bus),userInputGate:new UserInputGate(),approvalPolicy:'auto',registerToolNames:values=>names.push(...values),registerToolPolicies:values=>policies.push(...values)})
 host=makeHost();const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://127.0.0.1');if(await extra(req,res,url,()=>host))return
 const route=host.connectionFetchResolve(url.pathname.replace('/v1/dsh/plugin-api',''));if(!route)return sendJson(res,404,{message:'synthetic route missing'});const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=Buffer.concat(chunks);return sendDshPluginResponse(res,await route.fetch(new Request(url.href,{method:req.method,...(body.length?{body,headers:{'content-type':'application/json'}}:{})})))
 }catch(error){sendJson(res,error.status||500,{message:error.message})}})
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;process.env.JUSCITE_RUNTIME_URL=base
 const dataProviderPkg=existsSync(join(repo,'plugins/dsh-engine/data-provider'))?'data-provider':'workspace'
 const pkgs=['cases',dataProviderPkg,'legal',...(includeDocs?['docs']:[])]
 const mount=async()=>{for(const pkg of pkgs){const value=await host.mountPackage(join(repo,'plugins/dsh-engine',pkg));assert.equal(value[0].status,'started',JSON.stringify(value))}};await mount()
 const request=async(path,body,domain='patent')=>{const response=await fetch(base+'/v1/dsh/plugin-api/api/juscite-'+domain+path,body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});return{status:response.status,body:await response.json()}}
 const api=async(path,body,domain)=>{const value=await request(path,body,domain);assert.equal(value.status,200,JSON.stringify(value.body));return value.body}
 let calls=0;const tool=async(name,args)=>{const id='patent-probe-'+(++calls);store.createThread({id,title:id,status:'idle',mode:'agent'});store.createTurn({id:'turn_'+id,thread_id:id,status:'running'});const declaration=host.moduleHost().toolsOf('juscite.bridge.juscite-legal').find(t=>t.name===name);assert.ok(declaration);return declaration.run(args,{threadId:id,turnId:'turn_'+id,callId:'call_'+id,mode:'agent'})}
 return{repo,root,base,server,store,names,policies,api,request,tool,get host(){return host},async reopen(){await host.disposeAllAsync();host=makeHost();await mount()},async close(){server.closeAllConnections();if(server.listening)await new Promise(r=>server.close(r));await host.disposeAllAsync();for(const[k,v]of saved){if(v===undefined)delete process.env[k];else process.env[k]=v}}}
}
