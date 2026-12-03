#!/usr/bin/env node
/** #163: synthetic SQLite facts, actual owning plugins and protected loopback, never external send. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openTasksBoardDatabase } from '../plugins/dsh-engine/butler/tasks.js'
import { aggregateNotifications, createNotificationService, NOTIFICATION_KINDS, notificationToday } from '../plugins/dsh-engine/butler/notifications.js'
import { createAccessService } from '../plugins/dsh-engine/workspace/access.js'
import { DshPluginHost } from '../runtime/dist/host/dsh/host.js'
import { EventBus } from '../runtime/dist/server/events.js'
import { ApprovalGate } from '../runtime/dist/server/approval-gate.js'
import { UserInputGate } from '../runtime/dist/server/user-input-gate.js'

const root = mkdtempSync(join(tmpdir(), 'juscite-163-synthetic-'))
const databases = new Set()
let passed = 0, failed = 0
const check = (name, assertion) => { try { assertion() } catch (error) { console.error('FAIL assertion: ' + name); throw error } passed++; console.log('PASS ' + name) }
const ok = value => assert.ok(value)
const group = async (name, action) => { try { await action() } catch (error) { failed++; console.error('FAIL group ' + name + ': ' + error.name + '/' + (error.code || '')) } }
try {
  await group('persistent fact mechanism', async () => {
    const path = join(root, 'mechanism.db'), db = openTasksBoardDatabase(path)
    databases.add(db)
    let time = 1000
    const events = []
    let service = createNotificationService(db, { now: () => time, onChange: event => { db.exec('BEGIN'); db.exec('ROLLBACK'); events.push(event) } })
    check('empty library exact seven-field pagination contract', () => assert.deepEqual(service.list(), { ok: true, items: [], total: 0, page: 1, pageSize: 20, unread: 0, counts: {} }))
    const values = NOTIFICATION_KINDS.map(kind => ({ kind, title: 'synthetic ' + kind, detail: '2026-12-04', route: 'source-page', target: { sourceId: kind + '-1', caseId: null } }))
    service.refresh(values)
    check('all seven keys can enter and query independently', () => ok(service.list().total === 7 && NOTIFICATION_KINDS.every(kind => service.list({ kind }).total === 1)))
    let wrongKind = false
    try { service.list({ kind: 'eighth' }) } catch (error) { wrongKind = error.status === 400 }
    check('eighth key named 400', () => ok(wrongKind))
    const normalized = service.list().items
    check('source identity and target preserved without signature disclosure', () => ok(normalized.every(item => item.id === item.kind + ':' + item.target.sourceId && item.target.caseId === null && !Object.hasOwn(item, 'signature'))))
    service.markRead({ ids: ['todo:todo-1'] })
    const before = db.prepare("SELECT read_at,updated_at FROM notifications WHERE id='todo:todo-1'").get()
    time = 2000
    service.refresh(values.map(row => ({ ...row, target: { caseId: null, sourceId: row.target.sourceId } })))
    const same = db.prepare("SELECT read_at,updated_at FROM notifications WHERE id='todo:todo-1'").get()
    check('same canonical signature retains read_at AND updated_at', () => ok(same.read_at === before.read_at && same.updated_at === before.updated_at))
    service.refresh(values.map(row => row.kind === 'todo' ? { ...row, title: 'changed synthetic title' } : row))
    const changed = db.prepare("SELECT read_at,updated_at FROM notifications WHERE id='todo:todo-1'").get()
    check('content change resets only changed notification to unread', () => ok(changed.read_at === null && changed.updated_at === time))
    service.markRead({ ids: ['deadline:deadline-1'] })
    check('unread rows always precede read rows', () => ok(service.list().items.at(-1).id === 'deadline:deadline-1'))
    check('equal timestamp ties sort by stable id', () => {
      const unread = service.list({ unread: true }).items.filter(item => item.updated_at === 1000).map(item => item.id)
      assert.deepEqual(unread, [...unread].sort())
    })
    service.refresh(values.filter(row => !['todo', 'mail'].includes(row.kind)))
    check('missing non-mail becomes inactive; mail is never passively deactivated', () => ok(service.list({ kind: 'todo' }).total === 0 && service.list({ kind: 'mail' }).total === 1))
    let emptyRead = false
    try { service.markRead({ ids: [] }) } catch (error) { emptyRead = error.status === 400 }
    check('empty read selection rejected; missing id is idempotent', () => { ok(emptyRead); assert.deepEqual(service.markRead({ ids: ['not-present'] }), { ok: true }) })
    service.markRead({ all_active: true })
    check('all_active clears active unread counts only', () => ok(service.list().unread === 0 && Object.keys(service.list().counts).length === 0 && db.prepare("SELECT read_at FROM notifications WHERE id='todo:todo-1'").get().read_at === null))
    check('page and pageSize clamp match contract', () => ok(service.list({ page: 0, pageSize: 5 }).page === 1 && service.list({ pageSize: 5 }).pageSize === 10 && service.list({ pageSize: 200 }).pageSize === 100))
    service.refresh(values)
    const snapshot = JSON.stringify(db.prepare('SELECT * FROM notifications ORDER BY id').all()), eventCount = events.length
    db.exec("CREATE TRIGGER synthetic_abort BEFORE INSERT ON notifications WHEN NEW.id='deadline:reject' BEGIN SELECT RAISE(ABORT,'synthetic rollback'); END")
    let rolledBack = false
    try { service.refresh([{ ...values[0], title: 'must roll back' }, { ...values[1], target: { sourceId: 'reject', caseId: null } }]) } catch { rolledBack = true }
    check('mid-batch SQL failure atomically restores every fact and emits nothing', () => ok(rolledBack && JSON.stringify(db.prepare('SELECT * FROM notifications ORDER BY id').all()) === snapshot && events.length === eventCount))
    db.exec('DROP TRIGGER synthetic_abort')
    check('post-commit events derive exact unread/counts from same SQL source', () => { const last = events.at(-1), listing = service.list(); ok(last.type === 'notifications.changed' && last.unread === listing.unread); assert.deepEqual(last.counts, listing.counts) })
    service.markRead({ all_active: true })
    const storedRead = service.list().items.map(item => [item.id, item.read_at])
    db.close()
    databases.delete(db)
    const reopened = openTasksBoardDatabase(path)
    databases.add(reopened)
    service = createNotificationService(reopened, { now: () => 3000 })
    check('restart retains read status and stable identifiers', () => assert.deepEqual(service.list().items.map(item => [item.id, item.read_at]), storedRead))
    const lockScript = join(root, 'writer.mjs')
    writeFileSync(lockScript, "import{DatabaseSync}from'node:sqlite';const d=new DatabaseSync(process.argv[2]);d.exec('BEGIN IMMEDIATE');process.send('locked');setTimeout(()=>{d.exec('COMMIT');d.close();process.exit(0)},200)")
    const child = spawn(process.execPath, [lockScript, path], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true })
    await once(child, 'message')
    const started = Date.now(); service.refresh(values); const waited = Date.now() - started
    await once(child, 'exit')
    check('BEGIN IMMEDIATE waits for a real concurrent writer without losing read state', () => ok(waited >= 100 && service.list().unread === 0))
    service.recordPatrol({ id: 'legacy-law', kind: 'law_unknown', title: 'synthetic advisory', body: 'UNKNOWN', createdAt: '2026-12-04T00:00:00Z', ref: {} })
    check('legacy patrol advice shares storage without inventing an eighth business kind', () => ok(service.patrolRows().length === 1 && service.list().items.every(item => NOTIFICATION_KINDS.includes(item.kind))))
    reopened.close()
    databases.delete(reopened)
  })
  await group('seven-source window', async () => {
    const today = '2026-12-04', available = Object.fromEntries(NOTIFICATION_KINDS.map(kind => [kind, true]))
    const sources = { available, todo: ['2026-11-24','2026-12-04','2026-12-11','2026-12-12'].map((due, i) => ({ id: 'todo' + i, title: 'synthetic', due, status: 'queued' })),
      deadline: [{ id: 'd1', title: 'synthetic', due: today, status: 'done' }], hearing: [{ id: 'h1', title: 'synthetic', due: today, status: 'held' }],
      intake: [{ id: 'i1', title: 'synthetic', due: today, archived: true }, { id: 'i2', title: 'synthetic', due: today, archived: false }],
      lead: [{ id: 'l1', title: 'synthetic', nextFollowUp: today, status: 'open' }, { id: 'l2', title: 'synthetic', nextFollowUp: today, status: 'converted' }],
      advance: [{ id: 'a1', title: 'synthetic', due: today, direction: 'advance', paid: true, recovered: false }, { id: 'a2', title: 'synthetic', due: today, direction: 'advance', paid: true, recovered: true }],
      mail: [{ id: 'm1', title: 'synthetic', detail: 'registered mail' }] }
    const rows = aggregateNotifications(sources, today)
    check('overdue/today/+7 included and +8 excluded', () => assert.deepEqual(rows.filter(row => row.kind === 'todo').map(row => row.target.sourceId), ['todo0','todo1','todo2']))
    check('completion/filing/conversion/recovery source status filters are explicit', () => ok(!rows.some(row => ['deadline','hearing'].includes(row.kind)) && ['intake','lead','advance','mail'].every(kind => rows.filter(row => row.kind === kind).length === 1)))
    sources.advance.push({ id: 'a3', title: 'no agreed date', direction: 'advance', paid: true, recovered: false })
    check('missing agreed recovery date never invents one', () => ok(!aggregateNotifications(sources,today).some(row => row.target.sourceId === 'a3')))
  })
  await group('actual butler/schedule owners and protected loopback', async () => {
    const dir = join(root, 'host'); mkdirSync(dir)
    const oldEnv = Object.fromEntries(['JUSCITE_DATA_DIR','DSH_HOME','JUSCITE_RUNTIME_URL','JUSCITE_RUNTIME_TOKEN','JUSCITE_TASKS_BOARD_DB','JUSCITE_SCHEDULE_BOARD_DB'].map(key => [key, process.env[key]]))
    process.env.JUSCITE_DATA_DIR = dir; process.env.DSH_HOME = join(dir,'dsh'); process.env.JUSCITE_TASKS_BOARD_DB = join(dir,'tasks.db'); process.env.JUSCITE_SCHEDULE_BOARD_DB = join(dir,'schedule.db')
    const domainPath = join(dir,'dsh-plugins','storages','butler_state.json')
    mkdirSync(dirname(domainPath),{recursive:true})
    writeFileSync(domainPath,JSON.stringify({fileFormat:1,domain:'butler_state',domainVersion:1,tables:{settings:{},runs:{},meta:{},notifications:{'legacy-law':{id:'legacy-law',kind:'law_unknown',title:'synthetic migrated advice',body:'UNKNOWN',ref:{},channels:{inApp:true,desktop:true},createdAt:'2026-12-04T00:00:00Z'}}}}))
    const store = {}, bus = new EventBus(store)
    const host = new DshPluginHost({ dataDir: dir, store, bus, gate: new ApprovalGate(store,bus), userInputGate: new UserInputGate(), approvalPolicy:'auto' })
    const auth = createAccessService({ dataDir: join(dir,'auth') })
    const signed = await auth.handle(new Request('http://127.0.0.1/api/juscite-workspace/access/setup', { method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'synthetic163',password:'Synthetic-password-163',confirmPassword:'Synthetic-password-163'}) }))
    const cookie = signed.headers.get('set-cookie').split(';')[0], seen = []
    let casesAvailable = true, redirect = false, traps = 0
    const trap = createServer((req,res)=>{traps++;res.end('{}')}); await new Promise(done=>trap.listen(0,'127.0.0.1',done))
    const today = notificationToday()
    const server = createServer(async (req,res)=>{
      const url = 'http://127.0.0.1' + req.url, headers = {cookie:req.headers.cookie || ''}
      if (req.url.endsWith('/api/juscite-workspace/access/status')) { const result = await auth.handle(new Request(url,{headers}));res.writeHead(result.status,{'content-type':'application/json'});res.end(await result.text());return }
      const access = await auth.authorizeRequest(new Request(url,{headers}));if(!access.ok){res.writeHead(access.status);res.end('{}');return}
      seen.push(req.headers.cookie)
      const pathname=new URL(url).pathname
      if(pathname==='/v1/dsh/plugin-api/api/juscite-data-provider/schedule'){
        const result=await host.connectionFetchResolve('/api/juscite-schedule-links/events').fetch(new Request('http://127.0.0.1/api/juscite-schedule-links/events',{headers}));res.writeHead(result.status,{'content-type':'application/json'});res.end(await result.text());return
      }
      if(pathname==='/v1/dsh/plugin-api/api/juscite-data-provider/cases'){res.setHeader('content-type','application/json');res.end(JSON.stringify({cases:[{id:'synthetic-a',title:'synthetic A',stage:'active'},{id:'synthetic-b',title:'synthetic B',stage:'active'}]}));return}
      if(pathname==='/v1/dsh/plugin-api/api/juscite-data-provider/manifest'){const found=new URL(url).searchParams.get('caseId')==='synthetic-b';res.writeHead(found?200:404,{'content-type':'application/json'});res.end('{}');return}
      if(pathname==='/v1/dsh/plugin-api/api/juscite-data-provider/law'){const found=new URL(url).searchParams.get('wjbs')==='synthetic-changed';res.setHeader('content-type','application/json');res.end(JSON.stringify({effectivity:found?{found:true,status_code:'03'}:{found:false}}));return}
      if(req.url.endsWith('/api/juscite-cases/notification-sources')) {
        if(redirect){res.writeHead(302,{location:'http://127.0.0.1:'+trap.address().port+'/trap'});res.end();return}
        res.setHeader('content-type','application/json');res.end(JSON.stringify({ok:true,available:{intake:false,lead:false,mail:casesAvailable},mail:[{id:'registered-mail',title:'synthetic saved mail'}]}));return
      }
      if(req.url.endsWith('/api/juscite-calc/notification-sources')) {res.setHeader('content-type','application/json');res.end(JSON.stringify({ok:true,available:{advance:true},advance:[{id:'saved-fee',title:'synthetic advance',due:today,direction:'advance',paid:true,recovered:false}],partial:{advance:{status:'PARTIAL',missing_due_on:2,missing_paid_on:1,note:'synthetic missing dates'}}}));return}
      const route = host.connectionFetchResolve(req.url.replace(/^\/v1\/dsh\/plugin-api/,''));if(!route){res.writeHead(404);res.end('{}');return}
      const result = await route.fetch(new Request(url,{headers}));res.writeHead(result.status,{'content-type':'application/json'});res.end(await result.text())
    })
    await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin='http://127.0.0.1:'+server.address().port
    process.env.JUSCITE_RUNTIME_URL=origin;process.env.JUSCITE_RUNTIME_TOKEN='SYNTHETIC-163-TRANSPORT'
    const call=async(path,body,credential=cookie)=>{const route=host.connectionFetchResolve(path.split('?')[0]);ok(route);const response=await route.fetch(new Request(origin+path,{method:body===undefined?'GET':'POST',headers:credential?{cookie:credential}:{},...(body===undefined?{}:{body:JSON.stringify(body)})}));return{status:response.status,value:await response.json()}}
    try {
      const repo=fileURLToPath(new URL('..',import.meta.url))
      const schedules=await host.mountPackage(join(repo,'plugins/dsh-engine/schedule-links'),{config:{dbPath:join(dir,'links.db'),boardDbPath:join(dir,'schedule.db')}})
      const butler=await host.mountPackage(join(repo,'plugins/dsh-engine/butler'),{config:{enabled:false}})
      check('real existing owning packages mount',()=>ok(schedules[0].status==='started'&&butler[0].status==='started'))
      let migrated
      for(let i=0;i<20;i++){migrated=await call('/api/juscite-butler/notifications?limit=500');if(migrated.value.notifications?.length)break;await new Promise(done=>setTimeout(done,25))}
      check('old G5 patrol outbox migrates once to the same SQL fact store',()=>ok(migrated.value.notifications.length===1&&migrated.value.notifications[0].id==='legacy-law'&&Object.keys(JSON.parse(readFileSync(domainPath,'utf8')).tables.notifications).length===0))
      const task=await call('/api/juscite-butler/tasks',{title:'synthetic task',due:today})
      await call('/api/juscite-schedule-links/events',{title:'synthetic manual date',start:today+'T12:00:00+08:00'})
      const ago=new Date(Date.parse(today+'T00:00:00Z')-3*86400000).toISOString().slice(0,10),far=new Date(Date.parse(today+'T00:00:00Z')+30*86400000).toISOString().slice(0,10)
      await call('/api/juscite-schedule-links/events',{title:'synthetic overdue',start:ago+'T12:00:00+08:00'})
      await call('/api/juscite-schedule-links/events',{title:'synthetic outside window',start:far+'T12:00:00+08:00'})
      await call('/api/juscite-butler/settings',{lawWatch:[{wjbs:'synthetic-changed'},{wjbs:'synthetic-unknown'}]})
      const patrol=await call('/api/juscite-butler/patrol',{})
      const compatibility=await call('/api/juscite-butler/notifications?limit=500')
      check('current patrol rule/legacy projection retains five finding types through same fact store',()=>ok(patrol.status===200&&patrol.value.report.ok&&patrol.value.notifications.length===5&&['deadline','deadline_overdue','evidence_gap','law_change','law_unknown'].every(kind=>compatibility.value.notifications.some(row=>row.kind===kind))))
      const samePatrol=await call('/api/juscite-butler/patrol',{})
      check('same-day repeat patrol creates no duplicate source facts',()=>ok(samePatrol.value.notifications.length===0))
      const before=readFileSync(process.env.JUSCITE_TASKS_BOARD_DB)
      const refreshed=await call('/api/juscite-butler/notifications/refresh',{})
      check('authorized real source aggregation includes own task and actual schedule owner',()=>ok(refreshed.status===200&&refreshed.value.counts.todo===1&&refreshed.value.counts.deadline===2&&seen.every(value=>value===cookie)))
      check('calc availability does not hide PARTIAL missing-date evidence',()=>ok(refreshed.value.available.advance&&refreshed.value.sourceStatus.advance.completeness==='PARTIAL'&&refreshed.value.sourceStatus.advance.partial.missing_due_on===2))
      check('unimplemented intake/lead unavailable while actual hearing owner is available',()=>ok(!refreshed.value.available.intake&&!refreshed.value.available.lead&&refreshed.value.available.hearing))
      const listed=await call('/api/juscite-butler/notifications')
      check('normal notification route uses exact pagination shape and hides signature',()=>ok(listed.status===200&&listed.value.items.length===5&&listed.value.items.every(row=>!Object.hasOwn(row,'signature'))))
      const read=await call('/api/juscite-butler/notifications/read',{all_active:true})
      const businessBefore=task.value
      const taskAfter=await call('/api/juscite-butler/tasks?limit=100')
      check('read operation leaves actual source task unchanged',()=>{ok(read.status===200);assert.deepEqual(taskAfter.value.tasks.find(row=>row.id===businessBefore.id),businessBefore)})
      const again=await call('/api/juscite-butler/notifications/refresh',{})
      check('repeat actual aggregation preserves all read counts',()=>ok(again.value.unread===0))
      const bad=await call('/api/juscite-butler/notifications/mail',{sourceId:'unverified-mail'})
      const good=await call('/api/juscite-butler/notifications/mail',{sourceId:'registered-mail'})
      check('mail record requires identity from its owning source',()=>ok(bad.status===404&&good.status===200&&good.value.id==='mail:registered-mail'))
      casesAvailable=false
      const absent=await call('/api/juscite-butler/notifications/refresh',{})
      check('unavailable mail owner preserves existing mail facts without pretending complete',()=>ok(!absent.value.available.mail&&absent.value.items.some(row=>row.kind==='mail')))
      redirect=true
      const rejected=await call('/api/juscite-butler/notifications/refresh',{})
      check('redirect never receives session cookie; source status remains unavailable',()=>ok(traps===0&&!rejected.value.available.mail&&rejected.value.sourceStatus.mail.state==='unavailable'))
      const unauth=await call('/api/juscite-butler/notifications/refresh',{},'')
      check('no cookie means protected remote owners unavailable; own task remains valid',()=>ok(unauth.value.available.todo&&!unauth.value.available.deadline&&unauth.value.sourceStatus.deadline.state==='authorization_required'))
      const invalid=await call('/api/juscite-butler/notifications?kind=eighth&limit=20')
      check('legacy limit query does not bypass closed-kind validation',()=>ok(invalid.status===400))
      ok(before.byteLength>0)
    } finally {
      await (host.disposeAllAsync?host.disposeAllAsync():host.disposeAll());await auth.close();await new Promise(done=>server.close(done));await new Promise(done=>trap.close(done))
      for(const[key,value]of Object.entries(oldEnv))if(value===undefined)delete process.env[key];else process.env[key]=value
    }
  })
} finally {
  for(const db of databases)db.close()
  if(dirname(resolve(root))!==resolve(tmpdir())||!basename(root).startsWith('juscite-163-synthetic-'))throw new Error('probe_root_invalid')
  rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:50})
}
console.log(`probe-163-notifications: ${passed} PASS; ${failed} FAILED groups; customer UI and real case/calc source integration NOT_RUN`)
process.exit(failed?1:0)
