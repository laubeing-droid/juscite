#!/usr/bin/env node
/** Real Python worker lifecycle + P/G2/tool protocol; all inputs and accounts are synthetic. */
import {spawnSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,readdirSync,symlinkSync} from 'node:fs'
import {join,dirname,resolve,basename} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createServer} from 'node:http'
const self=fileURLToPath(import.meta.url),repo=fileURLToPath(new URL('..',import.meta.url))
if(process.argv[2]!=='--worker'){
 const root=mkdtempSync(join(tmpdir(),'juscite-175-compliance-'));let status=1
 try{const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),JUSCITE_SKIP_LOCAL_ENV:'1'});status=spawnSync(process.execPath,[self,'--worker',root],{env,stdio:'inherit',windowsHide:true,timeout:240000}).status??1}
 finally{if(dirname(resolve(root))!==resolve(tmpdir())||!basename(root).startsWith('juscite-175-compliance-'))throw Error('probe_root_invalid');rmSync(root,{recursive:true,force:true,maxRetries:15,retryDelay:100})}process.exit(status)
}
const root=process.argv[3],dataDir=join(root,'data'),web=join(root,'synthetic-worker'),original='SYNTHETIC-PRIVATE-175-COMPLIANCE';mkdirSync(web,{recursive:true})
const interpreter=spawnSync('py',['-3','-c','import sys;print(sys.executable)'],{encoding:'utf8',windowsHide:true});if(interpreter.status!==0)throw Error('synthetic_python_missing');const python=interpreter.stdout.trim()
writeFileSync(join(web,'compliance_worker.py'),String.raw`
import argparse,json,os,sys,time
from pathlib import Path
class Core:
 tasks={}
 def save_task_state(self,task_id):
  Path(self.tasks[task_id]['task_path']).write_text(json.dumps(self.tasks[task_id]),encoding='utf-8')
 def set_worker_paths(self,**paths):pass
core=Core()
def log(message):raise RuntimeError('raw-log-must-be-disabled')
def write_worker_error(out,message,detail):raise RuntimeError('raw-error-must-be-disabled')
def main():
 p=argparse.ArgumentParser();p.add_argument('mode');p.add_argument('--payload');p.add_argument('--output');a=p.parse_args();td=Path(a.output);payload=json.loads(Path(a.payload).read_text());s=json.loads((td/'task_state.json').read_text());s['task_path']=str(td/'task_state.json');core.tasks[s['id']]=s
 text=Path(payload['input_path']).read_text(encoding='utf-8');print(text);print(text,file=sys.stderr)
 (td/'proof.json').write_text(json.dumps({'keys_absent':not any(os.environ.get(k) for k in ['OPENAI_API_KEY','JUSCITE_API_KEY','DEEPSEEK_API_KEY','ANTHROPIC_API_KEY']),'cookie':os.environ.get('JUSCITE_RUNTIME_COOKIE')=='synthetic-owner-cookie','local':os.environ.get('JUSCITE_RUNTIME_BASE_URL')=='http://127.0.0.1:12345','argv_clean':'synthetic-owner-cookie' not in ' '.join(sys.argv)}))
 if text.startswith('SLOW'):time.sleep(30)
 if text.startswith('FAIL'):write_worker_error(td,text,text);s['status']='failed';s['error']=text;s['error_detail']=text;core.save_task_state(s['id']);return 1
 report=td/'report.json';report.write_text(json.dumps({'synthetic-original':text}));s['status']='completed';s['progress']={'step':11,'total_steps':11,'percent':100,'message':text};s['result']={'report':str(report),'subject_mapping_json':str(report)};s['error_detail']=text;core.save_task_state(s['id']);log(text);return 0
`)
Object.assign(process.env,{JUSCITE_RUNTIME_URL:'http://127.0.0.1:12345',JUSCITE_RUNTIME_TOKEN:'synthetic-local-transport',OPENAI_API_KEY:'synthetic-must-not-pass',JUSCITE_API_KEY:'synthetic-must-not-pass'})
const{DshPluginHost}=await import('../runtime/dist/host/dsh/host.js'),{EventBus}=await import('../runtime/dist/server/events.js'),{ApprovalGate}=await import('../runtime/dist/server/approval-gate.js'),{UserInputGate}=await import('../runtime/dist/server/user-input-gate.js'),{requestCredentials}=await import('../runtime/dist/server/request-context.js'),{createComplianceService}=await import('../plugins/dsh-engine/workspace/compliance.js')
const fixture=join(root,'fixture');mkdirSync(fixture);writeFileSync(join(fixture,'package.json'),JSON.stringify({name:'@juscite/compliance-fixture',version:'0.1.0',type:'module',main:'index.js',dsh:{channel:'public',bundle:{patch:'./cordis.patch.yml'}}}));writeFileSync(join(fixture,'cordis.patch.yml'),'- insert:\n    - id: compliance-fixture\n      name: "@juscite/compliance-fixture"\n');writeFileSync(join(fixture,'index.js'),`import{defineTool}from'@deepseek-ai/dsh-tools';import{mountComplianceRoutes,registerComplianceTool}from${JSON.stringify(pathToFileURL(join(repo,'plugins/dsh-engine/workspace/compliance.js')).href)};export const name='juscite-workspace';export const inject=['connection','tools'];export function apply(ctx){const service=mountComplianceRoutes(ctx,${JSON.stringify({dataDir,compliance:{webRoot:web,pythonExecutable:python}})});registerComplianceTool(ctx,service,{dataDir:${JSON.stringify(dataDir)},defineTool})}`)
const{openStore}=await import('../runtime/dist/store/db.js'),store=openStore(join(root,'host-store'));store.createThread({id:'synthetic-thread',title:'合成线程',status:'idle',mode:'agent'});store.createTurn({id:'synthetic-turn',thread_id:'synthetic-thread',status:'running'});const bus=new EventBus(store),host=new DshPluginHost({dataDir,store,bus,gate:new ApprovalGate(store,bus),userInputGate:new UserInputGate(),approvalPolicy:'auto'})
let passed=0,failed=0;const check=(name,ok)=>{console.log((ok?'PASS ':'FAIL ')+name);ok?passed++:failed++}
const call=async(action,input)=>{const path='/api/juscite-workspace/compliance/'+action,response=await host.connectionFetchResolve(path.split('?')[0]).fetch(new Request('http://127.0.0.1:12345'+path,{method:input===undefined?'GET':'POST',headers:{cookie:'synthetic-owner-cookie'},...(input===undefined?{}:{body:JSON.stringify(input)})}));if(!response.headers.get('content-type')?.includes('application/json'))return response;return{httpStatus:response.status,...await response.json()}}
const terminal=async id=>{const deadline=Date.now()+45000;let item;while(Date.now()<deadline){item=await call('task?id='+id);if(['completed','failed','cancelled'].includes(item.task.status))return item.task;await new Promise(done=>setTimeout(done,50))}throw Error('synthetic_worker_timeout')}
try{
 const mounted=(await host.mountPackage(fixture))[0];if(mounted.status!=='started')console.log('MOUNT='+JSON.stringify(mounted));check('actual-P-G2-and-tool-owner-mount',mounted.status==='started')
 const required=['assessment:POST','collect:POST','environment:GET,HEAD','file:GET,HEAD','input:GET,HEAD','progress:GET,HEAD','task-delete:POST','task-source:GET,HEAD','task-state:GET,HEAD','task:GET,HEAD','tasks:GET,HEAD,POST'].sort()
 const actual=host.connectionFetchRoutesList().map(row=>row.path+':'+[...row.methods].sort().join(',')).sort()
 check('actual-compliance-exact-route-denominator-11',JSON.stringify(actual)===JSON.stringify(required.map(value=>'/api/juscite-workspace/compliance/'+value)))
 check('environment-is-explicit-offline-runtime',(await call('environment')).configured===true)
 let value=await call('tasks',{mode:'review',inputText:original,documentName:'合成任务'}),id=value.task_id;check('async-task-created-in-existing-directory',value.ok&&existsSync(join(dataDir,'data-compliance/tasks',id,'task_state.json')))
 let task=await terminal(id),proof=JSON.parse(readFileSync(join(dataDir,'data-compliance/tasks',id,'proof.json')))
 check('actual-Python-worker-finishes',task.status==='completed')
 check('request-cookie-captured-for-async-worker-only',proof.cookie&&proof.local&&proof.argv_clean)
 check('provider-keys-not-in-child-environment',proof.keys_absent)
 check('DTO-does-not-return-original-report-map-or-path',!JSON.stringify(task).includes(original)&&!JSON.stringify(task).includes(root)&&!JSON.stringify(task).includes('subject_mapping'))
 const statePath=join(dataDir,'data-compliance/tasks',id,'task_state.json'),payloadPath=join(dataDir,'data-compliance/tasks',id,'worker_input.json');check('cookie-never-persisted-in-task-or-payload',![statePath,payloadPath].some(path=>readFileSync(path,'utf8').includes('synthetic-owner-cookie')))
 check('worker-raw-diagnostics-not-logged-or-in-task-state',!readFileSync(statePath,'utf8').includes(original)&&!existsSync(join(dataDir,'logs/data-compliance-worker.log')))
 const file=await call('file?id='+id+'&key=report');check('human-report-download-keeps-real-artifact',file.httpStatus===200&&file['synthetic-original']===original)
 check('mapping-download-is-not-a-tool-or-HTTP-result',(await call('file?id='+id+'&key=subject_mapping_json')).httpStatus===404)
 const stream=await call('progress?id='+id);check('real-SSE-is-safe-metadata',(await stream.text()).includes('data: ')&&stream.headers.get('content-type')==='text/event-stream')
 value=await call('tasks',{mode:'review',file:{name:'x.txt',filePath:'C:/outside.txt'}});check('HTTP-arbitrary-file-path-refused-before-read',value.error==='compliance_external_path_not_allowed')
 value=await requestCredentials.run({cookie:'synthetic-owner-cookie'},()=>host.runPluginTool('data_compliance',{action:'review',text:original,document_name:original},{threadId:'synthetic-thread',turnId:'synthetic-turn',callId:crypto.randomUUID(),mode:'chat',workspace:root}));task=await terminal(value.result.task_id);check('real-Dsh-tool-returns-metadata-only',task.status==='completed'&&!JSON.stringify(value.result).includes(original)&&!JSON.stringify(value.result).includes('report.json'))
 const caseA=join(root,'case-A'),caseB=join(root,'case-B');mkdirSync(caseA);mkdirSync(caseB);writeFileSync(join(caseA,'allowed.txt'),original);writeFileSync(join(caseB,'foreign.txt'),'SYNTHETIC-FOREIGN-CASE');symlinkSync(caseB,join(caseA,'foreign-link'),'junction');store.updateThread('synthetic-thread',{workspace:caseA});const authorityReads=[]
 const threadOwner=createServer((request,response)=>{authorityReads.push(request.headers.cookie);response.setHeader('content-type','application/json');response.end(JSON.stringify(store.getThread('synthetic-thread')))});await new Promise(done=>threadOwner.listen(0,'127.0.0.1',done));process.env.JUSCITE_RUNTIME_URL='http://127.0.0.1:'+threadOwner.address().port
 const toolFile=(file,workspace)=>requestCredentials.run({cookie:'synthetic-owner-cookie'},()=>host.runPluginTool('data_compliance',{action:'review',mode:'file',file_path:file},{threadId:'synthetic-thread',turnId:'synthetic-turn',callId:crypto.randomUUID(),mode:'chat',...(workspace?{workspace}:{})}));const refused=async(operation,code)=>{try{await operation();return false}catch(failure){return failure.code===code}}
 try{value=await toolFile('allowed.txt');task=await terminal(value.result.task_id);check('file-tool-reads-persisted-thread-workspace-without-exec-hint',task.status==='completed'&&authorityReads.at(-1)==='synthetic-owner-cookie');check('forged-exec-workspace-cannot-expand-file-permission',await refused(()=>toolFile(join(caseB,'foreign.txt'),caseB),'compliance_workspace_context_mismatch'));check('foreign-case-file-refused-against-real-thread-root',await refused(()=>toolFile(join(caseB,'foreign.txt'),caseA),'compliance_path_invalid'));check('junction-cannot-escape-thread-workspace',await refused(()=>toolFile('foreign-link/foreign.txt',caseA),'compliance_path_invalid'));store.updateThread('synthetic-thread',{workspace:null});check('missing-persisted-workspace-has-named-refusal',await refused(()=>toolFile('allowed.txt',caseA),'compliance_thread_workspace_unavailable'))}finally{await new Promise(done=>threadOwner.close(done));process.env.JUSCITE_RUNTIME_URL='http://127.0.0.1:12345'}
 value=await call('tasks',{mode:'review',inputText:'FAIL '+original});task=await terminal(value.task_id);check('worker-failure-is-fixed-code-not-original',task.status==='failed'&&task.error==='compliance_worker_failed'&&!JSON.stringify(task).includes(original))
 const errorFile=readFileSync(join(dataDir,'data-compliance/tasks',value.task_id,'worker_error.json'),'utf8');check('worker-error-file-is-sanitized',!errorFile.includes(original))
 value=await call('tasks',{mode:'review',inputText:'SLOW '+original});await call('task-delete',{id:value.task_id});check('delete-waits-exit-before-removing-owned-task',!existsSync(join(dataDir,'data-compliance/tasks',value.task_id)))
 const none=createComplianceService({dataDir:join(root,'unconfigured')});check('missing-explicit-runtime-does-not-auto-install',none.environment().ok===false&&!none.environment().installing);await none.close()
 const mock=createServer((_request,response)=>{response.writeHead(403,{'content-type':'application/json'});response.end('{"ok":false,"error":"synthetic_M21_refusal"}')});await new Promise(done=>mock.listen(0,'127.0.0.1',done));process.env.JUSCITE_RUNTIME_URL='http://127.0.0.1:'+mock.address().port
 const real=createComplianceService({dataDir:join(root,'actual-vendor'),compliance:{webRoot:join(repo,'packaging/assets-src/vendor/data-compliance-review-codex/data-compliance-web'),pythonExecutable:python}})
 try{const created=await real.create({mode:'review',inputText:'合成隐私政策：收集手机号用于登录，不用于广告；用户可申请删除。',documentName:'合成供应商审查'},new Request(process.env.JUSCITE_RUNTIME_URL,{headers:{cookie:'synthetic-owner-cookie'}}));let result;const started=Date.now(),deadline=started+150000;while(Date.now()<deadline){result=(await real.task(created.task_id,new Request(process.env.JUSCITE_RUNTIME_URL))).task;if(['completed','failed'].includes(result.status))break;await new Promise(done=>setTimeout(done,100))}check('actual-existing-vendor-worker-process-exits',result.status==='completed'||result.status==='failed');check('actual-vendor-quality-mode-not-inferred-from-exit',result.modelApplied==='UNKNOWN'&&(!result.partial||result.executionMode==='local-fallback'));check('actual-worker-Markdown-key-alias-is-downloadable',result.status==='completed'&&result.downloadable_file_keys.includes('report_md')&&real.file(created.task_id,'report_md').fileName.endsWith('.md'));console.log('ACTUAL_VENDOR_MS='+(Date.now()-started));console.log('ACTUAL_VENDOR_STATUS='+result.status+' execution='+result.executionMode+' error='+(result.error||'none'))}finally{await real.close();await new Promise(done=>mock.close(done))}
}catch(failure){check('completed-without-unexpected-error',false);console.log('exception='+failure.message)}
finally{await host.disposeAllAsync()}
console.log('NOT_RUN human signing, professional accuracy, installed Python candidate and real provider; the vendor-worker result is not a legal-quality claim')
console.log(`RESULT ${passed}/${passed+failed} PASS; ${failed} FAIL`);process.exitCode=failed?1:0
