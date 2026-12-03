/** Actual cases/Butler packages over an isolated loopback HTTP server. */
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtempSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {EventBus} from '../runtime/dist/server/events.js'
import {ApprovalGate} from '../runtime/dist/server/approval-gate.js'
import {UserInputGate} from '../runtime/dist/server/user-input-gate.js'
import {DshPluginHost} from '../runtime/dist/host/dsh/host.js'
import {sendDshPluginResponse,sendJson} from '../runtime/dist/server/http-server.js'
export async function courierRig(extraRoute=()=>false,prefix='p174-'){
 const repo=resolve(dirname(fileURLToPath(import.meta.url)),'..'),root=mkdtempSync(join(repo,'probes/out',prefix));console.log('ARTIFACTS='+root)
 const environment={DSH_HOME:join(root,'dsh'),JUSCITE_DATA_DIR:join(root,'data'),JUSCITE_CASES_DIR:join(root,'engine'),JUSCITE_CASES_REGISTRY_DB:join(root,'registry.db'),JUSCITE_CASES_REGISTRY_ROOT:join(root,'files'),JUSCITE_CLIENTS_BOOK_DB:join(root,'clients.db'),JUSCITE_EVIDENCE_DB:join(root,'evidence.db'),JUSCITE_EVIDENCE_ROOT:join(root,'evidence'),JUSCITE_CALC_DB:join(root,'calc.db'),JUSCITE_RUNTIME_TOKEN:'synthetic-174',JUSCITE_SKIP_LOCAL_ENV:'1'},saved=new Map([...Object.keys(environment),'JUSCITE_RUNTIME_URL'].map(k=>[k,process.env[k]]));Object.assign(process.env,environment)
 const store={},bus=new EventBus(store),makeHost=()=>new DshPluginHost({dataDir:environment.JUSCITE_DATA_DIR,store,bus,gate:new ApprovalGate(store,bus),userInputGate:new UserInputGate(),approvalPolicy:'auto'});let host=makeHost(),taskFailure=true
 const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://127.0.0.1');if(await extraRoute(req,res,url,()=>host))return
  if(url.pathname==='/v1/dsh/plugin-api/api/juscite-butler/tasks/derive'&&taskFailure)return sendJson(res,503,{message:'合成待办服务暂不可用'})
  const route=host.connectionFetchResolve(url.pathname.replace('/v1/dsh/plugin-api',''));if(!route)return sendJson(res,404,{message:'synthetic route missing'});const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=Buffer.concat(chunks);return sendDshPluginResponse(res,await route.fetch(new Request(url.href,{method:req.method,...(body.length?{body,headers:{'content-type':'application/json'}}:{})})))
 }catch(error){sendJson(res,error.status||500,{message:error.message})}})
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;process.env.JUSCITE_RUNTIME_URL=base
 const mount=async()=>{assert.equal((await host.mountPackage(join(repo,'plugins/dsh-engine/cases')))[0].status,'started');assert.equal((await host.mountPackage(join(repo,'..','juscite/plugins/dsh-engine/data-provider')))[0].status,'started');assert.equal((await host.mountPackage(process.env.JUSCITE_TEST_BUTLER_PACKAGE||join(repo,'..','juscite/plugins/dsh-engine/butler'),{config:{enabled:false,tasksDbPath:join(root,'tasks.db')}}))[0].status,'started')};await mount()
 const request=async(path,body,domain='cases')=>{const response=await fetch(base+'/v1/dsh/plugin-api/api/juscite-'+domain+path,body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});return{status:response.status,body:await response.json()}}
 const api=async(path,body,domain)=>{const value=await request(path,body,domain);assert.equal(value.status,200,JSON.stringify(value.body));return value.body}
 return{root,repo,base,get host(){return host},api,request,set taskFailure(value){taskFailure=value},async reopen(){await host.disposeAllAsync();host=makeHost();await mount()},async close(){server.closeAllConnections();if(server.listening)await new Promise(r=>server.close(r));await host.disposeAllAsync();for(const[k,v]of saved){if(v===undefined)delete process.env[k];else process.env[k]=v}}}
}
