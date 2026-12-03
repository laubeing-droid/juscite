#!/usr/bin/env node
/** Actual owning SQL/G2/R calendar/M21 + real RFC libraries; all accounts/traffic are synthetic 127 fixtures. */
import {spawnSync}from'node:child_process'
import{createServer}from'node:http'
import{createServer as createSecureServer}from'node:https'
import{createRequire}from'node:module'
import{mkdtempSync,mkdirSync,writeFileSync,rmSync,readFileSync,copyFileSync,existsSync}from'node:fs'
import{join,dirname,resolve,basename}from'node:path'
import{tmpdir}from'node:os'
import{fileURLToPath,pathToFileURL}from'node:url'
const REPO=fileURLToPath(new URL('..',import.meta.url)),SELF=fileURLToPath(import.meta.url)
if(process.argv[2]!=='--worker'){
  const root=mkdtempSync(join(tmpdir(),'juscite-140-'));let status=1
  try{const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));const generated=spawnSync('py',['-3',join(REPO,'probes/probe-140-tls.py'),root],{env,windowsHide:true,stdio:'inherit'});if(generated.status!==0)throw Error('synthetic_certificate_generation_failed');Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),JUSCITE_SKIP_LOCAL_ENV:'1',NODE_EXTRA_CA_CERTS:join(root,'synthetic-calendar-cert.pem')});status=spawnSync(process.execPath,[SELF,'--worker',root],{env,windowsHide:true,stdio:'inherit',timeout:240000}).status??1}
  finally{if(dirname(resolve(root))!==resolve(tmpdir())||!basename(root).startsWith('juscite-140-'))throw Error('probe_root_invalid');rmSync(root,{recursive:true,force:true,maxRetries:15,retryDelay:100})}process.exit(status)
}
const root=process.argv[3],build=join(REPO,'runtime','.probe-build-140-'+process.pid)
let pass=0,fail=0;const check=(name,ok)=>{console.log((ok?'PASS ':'FAIL ')+name);ok?pass++:fail++}
const compiled=spawnSync(process.execPath,[join(REPO,'runtime/node_modules/typescript/bin/tsc'),'-p',join(REPO,'runtime/tsconfig.json'),'--outDir',build],{encoding:'utf8',windowsHide:true,timeout:150000});check('fresh-runtime-compile',compiled.status===0);if(compiled.status!==0){console.log(compiled.stdout?.slice(0,2000));process.exit(1)}
const imp=name=>import(pathToFileURL(join(build,name+'.js')).href)
const {Router}=await imp('server/router'),{mountDeadlineLawModule}=await imp('modules/deadline-law'),{openStore}=await imp('store/db'),{EventBus}=await imp('server/events'),{ApprovalGate}=await imp('server/approval-gate'),{UserInputGate}=await imp('server/user-input-gate'),{DshPluginHost}=await imp('host/dsh/host'),{AirplaneGateStore}=await imp('modules/airplane-gate')
const {openScheduleBoardDatabase,createHearingService}=await import('../plugins/dsh-engine/schedule-links/board.js'),{createCalendarService,calendarCulture}=await import('../plugins/dsh-engine/schedule-links/calendar.js'),{aggregateNotifications}=await import('../plugins/dsh-engine/butler/notifications.js'),{createAccessService}=await import('../plugins/dsh-engine/workspace/access.js')
const {openTasksBoardDatabase,createTasksBoardService}=await import('../plugins/dsh-engine/butler/tasks.js')
const require=createRequire(join(REPO,'runtime/package.json')),ICAL=(await import(pathToFileURL(require.resolve('ical.js')).href)).default,{Solar}=require('lunar-javascript')
const router=new Router(),annual=mountDeadlineLawModule(router),store=openStore(join(root,'host')),bus=new EventBus(store),gate=new AirplaneGateStore(join(root,'gate.db'))
const secrets=new Map(),keychain={get:async key=>secrets.get(key)||null,set:async(key,value)=>{secrets.set(key,value)},delete:async key=>{secrets.delete(key)}}
let now=Date.parse('2026-11-26T01:00:00Z'),networkCalls=0,trapCalls=0,origin,davOrigin,reportIncomplete=false,force412=false,sequence=0,credentialCalls=0
const auth=createAccessService({dataDir:join(root,'access'),keychain,now:()=>now}),setup=await auth.handle(new Request('http://127.0.0.1/api/juscite-workspace/access/setup',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'synthetic140',password:'Synthetic-only-password-140',confirmPassword:'Synthetic-only-password-140'})}))
const cookie=setup.headers.get('set-cookie')?.split(';')[0]
const elevated=await auth.handle(new Request('http://127.0.0.1/api/juscite-workspace/access/step-up',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({currentPassword:'Synthetic-only-password-140'})}));check('real-synthetic-owner-stepup',elevated.status===200)
const host=new DshPluginHost({dataDir:join(root,'host'),store,bus,gate:new ApprovalGate(store,bus,{timeoutMs:1000}),userInputGate:new UserInputGate(),approvalPolicy:'auto',keychain,assertOutbound:domain=>gate.assertOutboundAllowed(domain)})
const dbPath=join(root,'schedule.db'),db=openScheduleBoardDatabase(dbPath),hearings=createHearingService(db,{now:()=>new Date(now)}),calendar=createCalendarService({db,hearings,ICAL})
const taskDbPath=join(root,'tasks.db'),taskDb=openTasksBoardDatabase(taskDbPath),taskService=createTasksBoardService(taskDb)
for(let i=0;i<120;i++)taskService.create({title:'合成待办'+i,due:'2026-11-27'})
const remote=new Map(),escape=value=>String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
const eventText=(uid='external-1',summary='合成外部日程')=>'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Synthetic//Calendar//ZH\r\nBEGIN:VEVENT\r\nUID:'+uid+'\r\nDTSTAMP:20261126T010000Z\r\nDTSTART:20261127T020000Z\r\nSUMMARY:'+summary+'\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'
remote.set('/calendars/test/work/foreign.ics',{text:eventText(),etag:'"external-1"'})
const multistatus=rows=>'<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">'+rows.map(row=>'<d:response><d:href>'+escape(row.href)+'</d:href><d:propstat><d:prop>'+row.props+'</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>').join('')+'</d:multistatus>'
const handler=async(req,res)=>{
  const send=(value,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value))},xml=rows=>{res.writeHead(207,{'content-type':'application/xml'});res.end(multistatus(rows))}
  try{const url=new URL(req.url,origin);let raw='';for await(const chunk of req)raw+=chunk
    if(url.pathname==='/trap'){trapCalls++;res.end('not allowed');return}
    if(url.pathname.startsWith('/dav')||url.pathname.startsWith('/principals')||url.pathname.startsWith('/calendars')||url.pathname.endsWith('.ics')){
      networkCalls++;if(req.headers.cookie)throw Error('calendar-network-received-session-cookie')
      if(req.headers.authorization===('Basic '+Buffer.from('synthetic-user:synthetic-password').toString('base64')))credentialCalls++
      if(url.pathname==='/redirect.ics'){res.writeHead(302,{location:origin+'/trap'});res.end();return}
      if(url.pathname==='/subscribe.ics'){res.end(eventText('subscription-1'));return}
      if(req.method==='PROPFIND'){
        if(url.pathname==='/dav/')return xml([{href:'/dav/',props:'<d:current-user-principal><d:href>/principals/test/</d:href></d:current-user-principal>'}])
        if(url.pathname==='/principals/test/')return xml([{href:url.pathname,props:'<c:calendar-home-set><d:href>/calendars/test/</d:href></c:calendar-home-set>'}])
        return xml(['work','private'].map(name=>({href:'/calendars/test/'+name+'/',props:'<d:displayname>合成'+name+'</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype>'})))
      }
      if(req.method==='REPORT'){if(reportIncomplete)return xml([{href:'/broken.ics',props:'<d:getetag>broken</d:getetag>'}]);return xml([...remote].filter(([path])=>path.startsWith(url.pathname)).map(([path,item])=>({href:path,props:'<d:getetag>'+escape(item.etag)+'</d:getetag><c:calendar-data>'+escape(item.text)+'</c:calendar-data>'})))}
      if(req.method==='PUT'){const previous=remote.get(url.pathname);if(force412||req.headers['if-none-match']==='*'&&previous||req.headers['if-match']&&req.headers['if-match']!==previous?.etag){res.writeHead(412);res.end();return}const etag='"r'+(++sequence)+'"';remote.set(url.pathname,{text:raw,etag});res.writeHead(previous?204:201,{etag});res.end();return}
      res.writeHead(404);res.end();return
    }
    if(url.pathname.endsWith('/juscite-workspace/access/authorize')){const result=await auth.authorizeRequest(new Request(origin+req.url,{headers:req.headers}),{stepUp:req.headers['x-juscite-step-up']==='1'});return send(result,result.status||200)}
    if(req.headers.cookie!==cookie)return send({error:'access_login_required'},401)
    const resolved=router.resolve(req.method,url.pathname);if(resolved&&resolved!=='method_mismatch')return send(await resolved.handler(req,{params:resolved.params,query:url.searchParams},undefined,res))
    if(url.pathname.endsWith('/juscite-cases/workbench/case')){const id=url.searchParams.get('id');return send({case:{id,title:id==='case-a'?'合成甲案':'合成乙案',caseNo:id==='case-a'?'合成A号':'合成B号',party:id==='case-a'?'合成甲方':'合成乙方'},nodes:[]})}
    const route=host.connectionFetchResolve(url.pathname.replace('/v1/dsh/plugin-api',''));if(!route)return send({error:'not_found'},404);const reply=await route.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers,...(raw?{body:raw}:{})}));return send(await reply.json(),reply.status)
  }catch(error){send({error:error.message},error.status||500)}
}
const server=createServer(handler),davServer=createSecureServer({cert:readFileSync(join(root,'synthetic-calendar-cert.pem')),key:readFileSync(join(root,'synthetic-calendar-key.pem'))},handler)
const api=async(path,body,withCookie=true)=>{const result=await fetch(origin+'/v1/dsh/plugin-api/api/juscite-schedule-links'+path,{method:body===undefined?'GET':'POST',headers:{...(withCookie?{cookie}:{}),'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:result.status,data:await result.json()}}
const fixture=join(root,'fixture');mkdirSync(fixture)
const production=JSON.parse(readFileSync(join(REPO,'plugins/dsh-engine/schedule-links/package.json'),'utf8'))
writeFileSync(join(fixture,'package.json'),JSON.stringify({name:'@juscite/calendar-probe',version:'0.1.0',type:'module',main:'index.js',dependencies:production.dependencies,files:['index.js','board.js','calendar.js','period.js','cordis.patch.yml'],dsh:{channel:'public',bundle:{patch:'./cordis.patch.yml'}}}))
writeFileSync(join(fixture,'cordis.patch.yml'),'- insert:\n    - id: calendar-probe\n      name: "@juscite/calendar-probe"\n')
for(const file of ['board.js','calendar.js','period.js'])copyFileSync(join(REPO,'plugins/dsh-engine/schedule-links',file),join(fixture,file))
writeFileSync(join(fixture,'index.js'),`import{mountBoardFace}from'./board.js';import{mountTasksFace}from${JSON.stringify(pathToFileURL(join(REPO,'plugins/dsh-engine/butler/tasks.js')).href)};export const name='calendar-probe';export const inject=['connection','keychain'];export function apply(ctx,config){mountBoardFace(ctx,config,{now:()=>new Date('2026-11-26T01:00:00Z')});mountTasksFace(ctx,config)}`)
try{
  await new Promise(done=>server.listen(0,'127.0.0.1',done));origin='http://127.0.0.1:'+server.address().port;process.env.JUSCITE_RUNTIME_URL=origin;process.env.JUSCITE_RUNTIME_TOKEN='synthetic-only'
  await new Promise(done=>davServer.listen(0,'127.0.0.1',done));davOrigin='https://127.0.0.1:'+davServer.address().port
  const mounted=await host.mountPackage(fixture,{config:{boardDbPath:dbPath,tasksDbPath:taskDbPath,baseUrl:origin}});check('actual-G2-calendar-owner-mounted',mounted[0]?.status==='started')
  check('original-eleven-board-deadline-routes-retain-order',host.connectionFetchRoutesList().slice(0,11).at(-1)?.path.endsWith('/deadlines/state'))
  let result=await api('/hearings/save',{type:'谈话',date:'2026-11-27',time:'10:30',caseId:'case-a',court:'合成法院',courtroom:'合成法庭一',chiefJudge:'合成审判长',judge:'合成法官',clerk:'合成书记员',notes:'合成备注'}),hearing=result.data.hearing
  check('hearing-case-talk-default-planned',hearing?.status==='planned'&&hearing.type==='谈话'&&hearing.caseId==='case-a'&&hearing.caseNo==='合成A号')
  result=await api('/hearings/save',{type:'庭前会议',date:'2026-11-28',time:'09:00'});const unlinked=result.data.hearing;check('unassociated-case-allowed-no-case-invented',unlinked?.caseId===null&&unlinked.status==='planned')
  check('four-types-and-real-date-required',(await api('/hearings/save',{type:'其他',date:'2026-11-27',time:'10:00'})).status===400&&(await api('/hearings/save',{type:'开庭',date:'2026-02-30',time:'10:00'})).status===400)
  check('planned-cannot-skip-confirmation',(await api('/hearings/state',{id:hearing.id,status:'held',expectedRevision:hearing.revision})).status===409)
  hearing=(await api('/hearings/state',{id:hearing.id,status:'confirmed',expectedRevision:hearing.revision})).data.hearing
  hearing=(await api('/hearings/state',{id:hearing.id,status:'held',expectedRevision:hearing.revision})).data.hearing
  check('confirmed-held-stops-countdown',hearing.status==='held'&&hearing.countdownSeconds===null)
  check('stale-revision-no-side-effect',(await api('/hearings/save',{...hearing,expectedRevision:1,notes:'must-not-write'})).status===409&&hearings.get(hearing.id).notes==='合成备注')
  db.exec("CREATE TRIGGER synthetic_hearing_fault BEFORE INSERT ON audit_events WHEN NEW.kind='hearing.update' BEGIN SELECT RAISE(ABORT,'synthetic-audit-fault'); END")
  check('audit-failure-rolls-back-hearing-and-revision',(await api('/hearings/save',{...hearing,expectedRevision:hearing.revision,notes:'must-roll-back'})).status===500&&hearings.get(hearing.id).notes==='合成备注'&&hearings.get(hearing.id).revision===hearing.revision);db.exec('DROP TRIGGER synthetic_hearing_fault')
  check('malformed-state-and-fractional-paging-refused',(await api('/hearings/state',{})).status===400&&(await api('/hearings?page=1.5')).status===400)
  for(const q of ['合成A号','合成甲方','合成法庭一','合成审判长'])check('search-'+q,(await api('/hearings?q='+encodeURIComponent(q))).data.total===1)
  result=await api('/hearings?sort=start&direction=desc');check('time-sort-and-total-denominator',result.data.hearings[0].id===unlinked.id&&result.data.summary.count===2)
  check('same-case-item-guard',(await api('/hearings/item?id='+hearing.id+'&caseId=case-b')).status===404)
  let model=(await api('/calendar?from=2026-11-01&to=2026-12-06&selected=2026-11-26')).data
  check('monthly-projection-shares-same-hearings-and-all-tasks',model.hearings.length===2&&model.tasks.length===120&&model.sourceStatus.todo==='available')
  const culture=model.culture;check('HKO-2026-Nov26-lunar-and-day-anchor',culture.lunar.month===10&&culture.lunar.day===18&&culture.lunar.yearGanZhi==='丙午'&&culture.lunar.zodiac==='马'&&culture.lunar.dayGanZhi==='甲辰')
  check('public-fixed-noon-hexagram-rule-and-cultural-disclaimer',culture.hexagram.name==='睽'&&culture.hexagram.changedName==='归妹'&&culture.hexagram.movingLine===6&&culture.rule.includes('午时7')&&culture.disclaimer.includes('不预测案件结果')&&culture.yi.length>0&&culture.ji.length>0)
  check('lunar-month-and-leap-boundary',calendarCulture('2025-07-24',Solar).lunar.month===6&&calendarCulture('2025-07-25',Solar).lunar.month===-6&&calendarCulture('2025-08-23',Solar).lunar.month===7)
  model=(await api('/calendar?from=2026-01-01&to=2026-01-31')).data;check('same-official-year-holiday-source',model.calendars[0].holidays.some(row=>row.date==='2026-01-01'))
  model=(await api('/calendar?from=2026-10-01&to=2026-10-31')).data;check('official-national-day-makeup-not-inferred-weekend',model.calendars[0].makeup.some(row=>row.date==='2026-10-10'))
  model=(await api('/calendar?from=2028-01-01&to=2028-01-31')).data;check('missing-holiday-year-explicit-not-empty-success',model.calendars[0].available===false)
  let text=(await api('/ics/export')).data.text;check('ICS-export-stable-UID-UTC-and-escaped-facts',text.includes('UID:'+hearing.uid)&&text.includes('DTSTART:20261127T023000Z')&&text.includes('X-JUSCITE-TYPE:谈话'))
  result=await api('/ics/import',{text});check('ICS-import-is-external-never-auto-hearing-or-legal-deadline',result.data.created===2&&hearings.list({status:'all'}).total===2&&Number(db.prepare("SELECT count(*) n FROM schedule_event WHERE kind='deadline'").get().n)===0)
  result=await api('/ics/import',{text});check('ICS-UID-idempotence-no-duplicate',result.data.created===0&&result.data.unchanged===2)
  const reexport=new ICAL.Component(ICAL.parse((await api('/ics/export')).data.text));check('reexport-does-not-duplicate-imported-own-UID',reexport.getAllSubcomponents('vevent').length===2)
  const recurring=eventText('recurring','折叠长标题').replace('DTSTART:20261127T020000Z','DTSTART:20261127T020000Z\r\nRRULE:FREQ=DAILY;COUNT=3\r\nEXDATE:20261128T020000Z');await api('/ics/import',{text:recurring});const occurrences=calendar.external('2026-11-26','2026-11-30');check('RFC-library-recurrence-and-exdate',occurrences.events.filter(row=>row.uid==='recurring').length===2&&occurrences.issues.length===0)
  check('invalid-ICS-atomic-no-empty-success',(await api('/ics/import',{text:'not a calendar'})).status===400)
  result=await api('/calendars/connect',{kind:'caldav',name:'合成账户',url:origin+'/dav/',username:'synthetic-user',password:'synthetic-password'});check('password-requires-HTTPS-no-network',result.status===400&&networkCalls===0);if(result.status!==400)console.log('public-error='+JSON.stringify(result))
  result=await api('/calendars/connect',{kind:'caldav',name:'合成账户',url:davOrigin+'/dav/',username:'synthetic-user',password:'synthetic-password'});const connection=result.data.connection;check('actual-tsdav-RFC-discovery-two-calendars-over-TLS',connection?.calendars.length===2&&credentialCalls===3);if(!connection)console.log('public-error='+JSON.stringify(result))
  check('normal-state-never-returns-private-address-or-credentials',!JSON.stringify(result.data).includes(origin)&&!JSON.stringify(result.data).includes('password')&&!JSON.stringify(result.data).includes('username'))
  const discoveredCalls=networkCalls;result=await api('/calendars/sync',{id:connection.id});check('unselected-calendars-skip-network-explicitly',result.data.skipped===true&&networkCalls===discoveredCalls)
  const selected=connection.calendars.find(row=>row.name==='合成work');await api('/calendars/select',{id:connection.id,selectedIds:[selected.id],defaultId:selected.id})
  result=await api('/calendars/sync',{id:connection.id});check('real-REPORT-pull-plus-conditional-PUT-default-calendar',result.data.complete&&result.data.imported===1&&result.data.pushed===2&&remote.size===3)
  result=await api('/calendars/sync',{id:connection.id});check('repeat-sync-no-duplicate-or-remote-rewrite',result.data.pushed===0&&result.data.pulled===0&&result.data.imported===0)
  const remotePath=[...remote].find(([,value])=>value.text.includes(hearing.uid))[0],remoteItem=remote.get(remotePath)
  remoteItem.text=remoteItem.text.replace('DTSTART:20261127T023000Z','DTSTART:20261129T033000Z');remoteItem.etag='"remote-moved"'
  result=await api('/calendars/sync',{id:connection.id});hearing=hearings.get(hearing.id);check('remote-edit-updates-existing-hearing-as-rescheduled-with-audit',result.data.pulled===1&&hearing.date==='2026-11-29'&&hearing.status==='rescheduled');if(result.data.pulled!==1)console.log('synthetic-pull-debug='+JSON.stringify({result,date:hearing.date,state:hearing.status}))
  hearing=(await api('/hearings/save',{...hearing,expectedRevision:hearing.revision,notes:'合成本机新备注'})).data.hearing
  result=await api('/calendars/sync',{id:connection.id});check('local-edit-pushes-with-known-ETag',result.data.pushed===1&&remote.get(remotePath).text.includes('合成本机新备注'))
  hearing=(await api('/hearings/save',{...hearing,expectedRevision:hearing.revision,notes:'双改本机保留'})).data.hearing;remote.get(remotePath).etag='"simultaneous-remote"';const before=remote.get(remotePath).text
  result=await api('/calendars/sync',{id:connection.id});check('both-changed-refuses-overwrite-explicit-partial',!result.data.complete&&result.data.conflicts.some(row=>row.id===hearing.id&&row.reason==='both_changed')&&remote.get(remotePath).text===before&&hearings.get(hearing.id).notes==='双改本机保留')
  const originalCalls=networkCalls;gate.set({enabled:true});result=await api('/calendars/sync',{id:connection.id});check('actual-M21-host-assert-denies-every-transport-before-network',result.status===403&&networkCalls===originalCalls);gate.set({enabled:false})
  reportIncomplete=true;const beforeIncomplete=hearings.get(unlinked.id).status;result=await api('/calendars/sync',{id:connection.id});check('incomplete-REPORT-does-not-falsely-cancel-hearings',result.status===409&&hearings.get(unlinked.id).status===beforeIncomplete);reportIncomplete=false
  let other=hearings.get(unlinked.id);other=(await api('/hearings/save',{...other,expectedRevision:other.revision,notes:'合成412测试'})).data.hearing;force412=true;result=await api('/calendars/sync',{id:connection.id});check('conditional-PUT-412-visible-no-overwrite',result.data.conflicts.some(row=>row.id===other.id&&row.reason==='remote_changed_during_write'));force412=false
  result=await api('/calendars/sync',{id:connection.id});const otherPath=[...remote].find(([,item])=>item.text.includes(other.uid))[0];remote.delete(otherPath);result=await api('/calendars/sync',{id:connection.id});check('remote-delete-only-cancels-known-unmodified-hearing',hearings.get(other.id).status==='cancelled'&&result.data.pulled===1)
  const source=(await api('/notification-sources')).data;check('hearing-source-is-real-and-closed-states-do-not-remind',source.available.hearing===true&&source.hearing.length===2&&aggregateNotifications(source,'2026-11-26').filter(row=>row.kind==='hearing').length===0)
  result=await api('/calendars/connect',{kind:'ics',name:'合成重定向',url:origin+'/redirect.ics'});const redirectId=result.data.connection.id;result=await api('/calendars/sync',{id:redirectId});check('redirect-refused-session-and-calendar-secrets-stay-local',result.status===503&&trapCalls===0)
  result=await api('/calendars/connect',{kind:'ics',name:'合成订阅',url:davOrigin+'/subscribe.ics?private=synthetic-calendar-secret-140'});const subscription=result.data.connection;result=await api('/calendars/sync',{id:subscription.id});check('private-ICS-subscription-imports-only-external',result.data.created===1)
  const subscriptionCalls=networkCalls;await api('/calendars/select',{id:subscription.id,selectedIds:[]});result=await api('/calendars/sync',{id:subscription.id});check('deselected-subscription-hides-projection-and-never-fetches',result.data.skipped===true&&networkCalls===subscriptionCalls&&db.prepare("SELECT status FROM schedule_event WHERE kind='external' AND source_id=?").get(subscription.calendars[0].id).status==='cancelled')
  await api('/calendars/select',{id:subscription.id,selectedIds:[subscription.calendars[0].id]});result=await api('/calendars/sync',{id:subscription.id});check('reselect-and-refresh-reactivates-same-UID-without-duplicate',result.data.updated===1&&result.data.created===0&&Number(db.prepare("SELECT count(*) n FROM schedule_event WHERE kind='external' AND source_id=? AND status='queued'").get(subscription.calendars[0].id).n)===1)
  check('ICS-subscription-cannot-be-write-default',(await api('/calendars/select',{id:subscription.id,selectedIds:subscription.calendars.map(row=>row.id),defaultId:subscription.calendars[0].id})).status===400)
  const serialized=db.prepare('SELECT group_concat(calendar_json) text FROM schedule_event').get().text||'';check('SQL-and-normal-status-exclude-connection-secrets',!serialized.includes(origin)&&!(await api('/calendars/status')).data.connections.some(row=>row.url||row.password||row.username)&&[...secrets.values()].some(value=>value.includes(origin)))
  const sensitive=['synthetic-user','synthetic-password','synthetic-calendar-secret-140'],sqlFiles=[dbPath,dbPath+'-wal'].filter(existsSync).map(path=>readFileSync(path)),audit=JSON.stringify(host.auditLogList()),publicState=JSON.stringify((await api('/calendars/status')).data)
  check('real-credentials-and-private-link-absent-SQL-WAL-status-audit',sensitive.every(value=>sqlFiles.every(bytes=>!bytes.includes(Buffer.from(value)))&&!audit.includes(value)&&!publicState.includes(value))&&[...secrets.values()].some(value=>sensitive.every(secret=>value.includes(secret))||value.includes('synthetic-calendar-secret-140')))
  check('disconnect-erases-private-connection-and-owned-external-projection',(await api('/calendars/disconnect',{id:subscription.id})).data.disconnected&&(await api('/calendars/status')).data.connections.every(row=>row.id!==subscription.id)&&Number(db.prepare("SELECT count(*) n FROM schedule_event WHERE source_id=?").get(subscription.calendars[0].id).n)===0)
  const roundDb=openScheduleBoardDatabase(join(root,'roundtrip.db')),roundHearings=createHearingService(roundDb,{readCase:async id=>({case:{id,title:'合成往返案',caseNo:'合成往返号',party:'合成往返双方'}})}),roundCalendar=createCalendarService({db:roundDb,hearings:roundHearings,ICAL})
  let original=(await roundHearings.save({type:'谈话',date:'2026-11-27',time:'10:30',caseId:'case-a',court:'合成法院',courtroom:'合成第一法庭',chiefJudge:'合成审判长',judge:'合成法官',clerk:'合成书记员',notes:'合成完整往返'})).hearing
  original=roundHearings.state({id:original.id,status:'confirmed',expectedRevision:original.revision}).hearing;original=roundHearings.state({id:original.id,status:'held',expectedRevision:original.revision}).hearing
  const originalIcs=roundCalendar.exportIcs();roundDb.prepare("DELETE FROM schedule_event WHERE kind='hearing'").run();roundCalendar.importIcs(originalIcs)
  const external=roundCalendar.external('2026-11-26','2026-11-30').events[0],restoreInput={...external.registrationHint,date:external.date,time:external.time,notes:external.description,externalId:external.id,externalRevision:external.revision}
  check('clear-then-import-remains-unverified-with-all-restoration-hints',roundHearings.list({status:'all'}).total===0&&restoreInput.type==='谈话'&&restoreInput.confirmedState==='held'&&restoreInput.courtroom==='合成第一法庭')
  let refusal;try{await roundHearings.save(restoreInput)}catch(error){refusal=error.code}check('no-registration-without-explicit-court-notice-confirmation',refusal==='hearing_notice_review_required'&&roundHearings.list({status:'all'}).total===0)
  const restored=(await roundHearings.save({...restoreInput,courtNoticeConfirmed:true})).hearing
  check('reviewed-ICS-roundtrip-retains-UID-fields-state-and-source-receipt',['uid','type','caseId','date','time','court','courtroom','chiefJudge','judge','clerk','notes','status'].every(key=>restored[key]===original[key])&&restored.sourceReview.courtNoticeConfirmed===true&&restored.registeredFromExternalId===external.id)
  check('reviewed-origin-retry-keeps-single-human-record',(await roundHearings.save({...restoreInput,courtNoticeConfirmed:true,notes:'retry-must-not-win'})).preserved&&roundHearings.list({status:'all'}).total===1&&roundHearings.get(restored.id).notes===original.notes)
  check('confirmed-own-UID-suppresses-duplicate-external-projection',roundCalendar.external('2026-11-26','2026-11-30').events.length===0)
  roundCalendar.importIcs(originalIcs.replace('合成完整往返','合成外部后来变更'));refusal=null;try{await roundHearings.save({...restoreInput,courtNoticeConfirmed:true})}catch(error){refusal=error.code}check('changed-source-requires-fresh-human-review',refusal==='conflict'&&roundHearings.get(restored.id).notes===original.notes);roundDb.close()
  now+=16*60000;const beforeExpiry=networkCalls;result=await api('/calendars/sync',{id:redirectId});check('owner-stepup-expiry-refuses-sensitive-calendar-operation',result.status===403&&result.data.error==='access_step_up_required'&&networkCalls===beforeExpiry)
  check('owner-no-cookie-refused',(await api('/calendars/status',undefined,false)).status===401)
  const reopened=openScheduleBoardDatabase(dbPath),again=createHearingService(reopened);check('same-SQL-reopen-keeps-facts-and-history',again.get(hearing.id).notes==='双改本机保留'&&again.history(hearing.id).length>=5);reopened.close()
}catch(error){check('unexpected-error',false);console.log('exception='+error.name+':'+error.message.slice(0,220))}
finally{for(const service of[server,davServer]){service.closeAllConnections();await new Promise(done=>service.close(done))}await host.disposeAllAsync();annual.host.disposeAll();gate.close();db.close();taskDb.close();await auth.close();if(dirname(resolve(build))!==resolve(join(REPO,'runtime'))||!basename(build).startsWith('.probe-build-140-'))throw Error('build_root_invalid');rmSync(build,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
console.log('SCOPE synthetic 127 CalDAV/ICS accounts and actual owning G2/M21/SQL. Native UI, real iCloud accounts and legal-rule applicability NOT_RUN')
console.log(`RESULT ${pass}/${pass+fail} PASS; ${fail} FAIL`);process.exitCode=fail?1:0
