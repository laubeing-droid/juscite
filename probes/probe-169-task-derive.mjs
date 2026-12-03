#!/usr/bin/env node
/** Same-store origin dedup with actual G2 routes and protected 127-only source fixtures. */
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname, resolve, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
const REPO = fileURLToPath(new URL('..', import.meta.url)), SELF = fileURLToPath(import.meta.url)
if (process.argv[2] === '--derive-race') {
  const { openTasksBoardDatabase, createTasksBoardService } = await import('../plugins/dsh-engine/butler/tasks.js')
  const db = openTasksBoardDatabase(process.argv[3]), svc = createTasksBoardService(db)
  const value = svc.derive({ title: 'synthetic-race', caseId: 'case-a', origin: { kind: 'lead-action', id: 'race-lead', action: 'retainer' } })
  console.log(JSON.stringify({ id: value.task.id, created: value.created })); db.close(); process.exit()
}
if (process.argv[2] !== '--worker') {
  const root = mkdtempSync(join(tmpdir(), 'juscite-169-derive-'))
  let status = 1
  try {
    const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(k => process.env[k]).map(k => [k, process.env[k]]))
    Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), JUSCITE_SKIP_LOCAL_ENV: '1' })
    const child = spawnSync(process.execPath, [SELF, '--worker', root], { env, stdio: 'inherit', windowsHide: true, timeout: 240000 })
    status = child.status ?? 1
  } finally {
    if (dirname(resolve(root)) !== resolve(tmpdir()) || !basename(root).startsWith('juscite-169-derive-')) throw Error('probe_root_invalid')
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
  process.exit(status)
}
const root = process.argv[3]
let passed = 0, failed = 0
const check = (name, ok) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); ok ? passed++ : failed++ }
const build = join(REPO, 'runtime', '.probe-build-169-' + process.pid)
const compiled = spawnSync(process.execPath, [join(REPO, 'runtime/node_modules/typescript/bin/tsc'), '-p', join(REPO, 'runtime/tsconfig.json'), '--outDir', build], { encoding: 'utf8', windowsHide: true, timeout: 180000 })
check('fresh-runtime-compile', compiled.status === 0)
if (compiled.status !== 0) { console.error(compiled.stdout?.slice(0, 2000)); process.exit(1) }
const imp = path => import(pathToFileURL(join(build, path + '.js')).href)
const { openStore } = await imp('store/db'), { EventBus } = await imp('server/events')
const { ApprovalGate } = await imp('server/approval-gate'), { UserInputGate } = await imp('server/user-input-gate')
const { DshPluginHost } = await imp('host/dsh/host')
const { openTasksBoardDatabase, createTasksBoardService } = await import('../plugins/dsh-engine/butler/tasks.js')
const { createNotificationService, notificationToday } = await import('../plugins/dsh-engine/butler/notifications.js')
const { DatabaseSync } = await import('node:sqlite')
const cookie = 'juscite_access=synthetic-task-owner', dbPath = join(root, 'tasks.db')
let leadStatus = 'converted', nodeStatus = 'open', caseStatus = 'active', sourceMode = 'normal', sourceCalls = 0, unauthorized = 0, redirectSink = 0
const server = createServer(async (req, res) => {
  sourceCalls++
  const url = new URL(req.url, 'http://127.0.0.1')
  if (url.pathname === '/redirect-sink') { redirectSink++; res.end('{}'); return }
  res.setHeader('content-type', 'application/json')
  if (req.headers.cookie !== cookie) { unauthorized++; res.writeHead(401); res.end(JSON.stringify({ error: 'access_login_required' })); return }
  if (sourceMode === 'redirect') { res.writeHead(302, { location: origin + '/redirect-sink' }); res.end(); return }
  if (sourceMode === 'missing') { res.writeHead(404); res.end('{}'); return }
  if (sourceMode === 'unavailable') { res.writeHead(503); res.end('{}'); return }
  if (url.pathname.endsWith('/leads/item')) res.end(JSON.stringify({ ok: true, lead: { id: url.searchParams.get('id'), title: 'synthetic-lead', status: leadStatus, case_id: 'case-a' } }))
  else if (url.pathname.endsWith('/workbench/case')) res.end(JSON.stringify({ ok: true, case: { id: url.searchParams.get('id'), case_status: caseStatus }, nodes: ['node-a','node-c'].map(id => ({ id, caseId: 'case-a', name: 'synthetic-node', status: nodeStatus })) }))
  else if (url.pathname.endsWith('/cases') && ['case-a', 'case-b'].includes(url.searchParams.get('id'))) res.end(JSON.stringify({ case: { id: url.searchParams.get('id'), title: 'synthetic-case' } }))
  else { res.writeHead(404); res.end('{}') }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = 'http://127.0.0.1:' + server.address().port
process.env.JUSCITE_RUNTIME_URL = origin; process.env.JUSCITE_RUNTIME_TOKEN = 'synthetic-token'
const legacy = new DatabaseSync(dbPath)
legacy.exec("CREATE TABLE tasks(id TEXT PRIMARY KEY,title TEXT NOT NULL,status TEXT DEFAULT 'queued',due TEXT,thread_id TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);INSERT INTO tasks VALUES('legacy-task','legacy-kept','queued',NULL,NULL,1,1)")
legacy.close()
const store = openStore(join(root, 'host-data')), bus = new EventBus(store)
const host = new DshPluginHost({ dataDir: join(root, 'host-data'), store, bus, gate: new ApprovalGate(store, bus, { timeoutMs: 1000 }), userInputGate: new UserInputGate(), approvalPolicy: 'auto' })
const fixture = join(root, 'task-wrapper'); mkdirSync(fixture)
writeFileSync(join(fixture, 'package.json'), JSON.stringify({ name: '@juscite/task-derive-probe', version: '0.1.0', type: 'module', main: 'index.js', dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }))
writeFileSync(join(fixture, 'cordis.patch.yml'), '- insert:\n    - id: task-derive-probe\n      name: "@juscite/task-derive-probe"\n')
writeFileSync(join(fixture, 'index.js'), `import{mountTasksFace}from${JSON.stringify(pathToFileURL(join(REPO, 'plugins/dsh-engine/butler/tasks.js')).href)};export const name='task-derive-probe';export const inject=['connection'];export function apply(ctx,config){mountTasksFace(ctx,config)}`)
const api = async (path, body, headers = {}) => {
  const route = host.connectionFetchResolve('/api/juscite-butler' + path.split('?')[0])
  const reply = await route.fetch(new Request(origin + '/api/juscite-butler' + path, { method: body === undefined ? 'GET' : 'POST', headers: { cookie, ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))
  return { status: reply.status, data: await reply.json() }
}
const lead = { origin: { kind: 'lead-action', id: 'lead-a', action: 'retainer' }, title: 'synthetic-retainer', priority: 'high' }
let db
try {
  const reports = await host.mountPackage(fixture, { config: { tasksDbPath: dbPath, baseUrl: origin } })
  check('actual-G2-owner-mount', reports[0]?.status === 'started')
  check('derive-exact-route-registered', host.connectionFetchRoutesList().some(row => row.path === '/api/juscite-butler/tasks/derive'))
  check('original-six-exact-routes-retain-prefix-order', host.connectionFetchRoutesList().length === 14 && host.connectionFetchRoutesList().at(-1).path.endsWith('/tasks/dashboard') && host.connectionFetchRoutesList().slice(0, 6).map(row => row.path.split('/').slice(3).join('/')).join(',') === 'tasks,tasks/complete,tasks/update,tasks/due,tasks/delete,tasks/audit-events')
  db = openTasksBoardDatabase(dbPath)
  const svc = createTasksBoardService(db)
  check('old-table-row-and-priority-migrate-without-copy', svc.get('legacy-task').title === 'legacy-kept' && svc.get('legacy-task').priority === 'normal' && svc.get('legacy-task').origin === null)
  let result = await api('/tasks/derive', lead), id = result.data.task?.id
  check('lead-retainer-real-row-case-priority-origin', result.status === 200 && result.data.created && result.data.task.caseId === 'case-a' && result.data.task.priority === 'high' && result.data.task.origin.id === 'lead-a')
  check('unknown-date-not-inferred', result.data.task.due === null)
  check('original-request-cookie-used', sourceCalls >= 2 && unauthorized === 0)
  result = await api('/tasks/derive', { ...lead, title: 'retry-must-not-win', due: '2030-02-01' })
  check('retry-same-id-no-row-write', !result.data.created && result.data.task.id === id && result.data.task.title === 'synthetic-retainer' && result.data.task.due === null)
  check('derive-audit-once', svc.listAudit({ kind: 'task.derive' }).filter(row => row.subject === id).length === 1)
  await api('/tasks/update', { id, title: 'human-changed', due: '2031-01-01', caseId: 'case-a' })
  await api('/tasks/complete', { id })
  result = await api('/tasks/derive', lead)
  check('retry-preserves-human-title-due-completion', result.data.task.title === 'human-changed' && result.data.task.due === '2031-01-01' && result.data.task.status === 'done')
  check('derived-task-cannot-relink-other-case', (await api('/tasks/update', { id, title: 'wrong', due: null, caseId: 'case-b' })).status === 400)
  await api('/tasks/delete', { id })
  result = await api('/tasks/derive', lead)
  check('deleted-derived-tombstone-prevents-retry-revival', !result.data.created && result.data.task.id === id && result.data.task.status === 'cancelled')
  check('cancelled-derived-hidden-from-active-list', !(await api('/tasks')).data.tasks.some(row => row.id === id))
  check('cross-case-origin-refused', (await api('/tasks/derive', { ...lead, caseId: 'case-b' })).status === 400)
  leadStatus = 'lead'
  check('unconverted-lead-refused', (await api('/tasks/derive', { ...lead, origin: { ...lead.origin, id: 'unconverted' } })).status === 409)
  leadStatus = 'converted'
  check('unknown-consultation-action-not-invented', (await api('/tasks/derive', { origin: { kind: 'consultation-action', id: 'c', action: 'follow-up' } })).status === 409)
  check('invalid-Gregorian-due-refused', (await api('/tasks/derive', { ...lead, due: '2030-02-30' })).status === 400)
  check('invalid-priority-refused', (await api('/tasks/derive', { ...lead, priority: 'urgent-invented' })).status === 400)
  check('no-cookie-even-bearer-refused', (await api('/tasks/derive', lead, { cookie: '' })).status === 401 && unauthorized === 1)
  const node = { origin: { kind: 'case-node', id: 'node-a', action: 'execute' }, caseId: 'case-a' }
  result = await api('/tasks/derive', node)
  const nodeId = result.data.task?.id
  check('same-case-real-node-accepted-without-guessed-due', result.data.created && result.data.task.title === '完成节点：synthetic-node' && result.data.task.due === null)
  check('other-case-node-id-refused', (await api('/tasks/derive', { ...node, caseId: 'case-b' })).status === 404)
  check('node-needs-parent-case', (await api('/tasks/derive', { origin: node.origin })).status === 400)
  check('source-state-cannot-be-invented-by-caller', (await api('/tasks/derive-state', { ...node, status: 'done' })).status === 409)
  nodeStatus = 'done'
  result = await api('/tasks/derive-state', { ...node, status: 'done' })
  check('real-source-node-done-propagates', result.data.applied && result.data.task.status === 'done' && result.data.task.originStateManaged)
  nodeStatus = 'open'
  result = await api('/tasks/derive-state', { ...node, status: 'queued' })
  check('real-source-node-reopen-restores-managed-task', result.data.applied && result.data.task.status === 'queued')
  await api('/tasks/due', { id: nodeId, due: notificationToday() })
  const notices = createNotificationService(db)
  notices.refreshTodos()
  check('queued-task-enters-same-notification-facts', notices.list({ kind: 'todo' }).items.some(item => item.target.sourceId === nodeId))
  await api('/tasks/complete', { id: nodeId })
  notices.refreshTodos()
  check('manual-completion-removes-reminder-without-new-ledger', !notices.list({ kind: 'todo' }).items.some(item => item.target.sourceId === nodeId))
  result = await api('/tasks/derive-state', { ...node, status: 'queued' })
  check('source-retry-preserves-manual-state', result.data.applied === false && result.data.reason === 'manual_state_preserved' && result.data.task.status === 'done')
  result = await api('/tasks/restore', { id: nodeId })
  notices.refreshTodos()
  check('manual-restore-visible-to-board-and-reminders', result.data.task.status === 'queued' && notices.list({ kind: 'todo' }).items.some(item => item.target.sourceId === nodeId))
  nodeStatus = 'done'
  result = await api('/tasks/derive-state', { ...node, status: 'done' })
  check('source-does-not-overwrite-explicit-manual-restore', result.data.applied === false && result.data.task.status === 'queued')
  nodeStatus = 'open'
  const cancellation = { ...node, origin: { ...node.origin, id: 'node-c' } }
  await api('/tasks/derive', cancellation)
  check('no-source-cancellation-guessed', (await api('/tasks/derive-state', { ...cancellation, status: 'cancelled' })).status === 409)
  caseStatus = 'closed'
  result = await api('/tasks/derive-state', { ...cancellation, status: 'cancelled' })
  check('closed-source-case-can-cancel-managed-node-task', result.data.applied && result.data.task.status === 'cancelled')
  caseStatus = 'active'
  check('retainer-has-no-invented-source-completion', (await api('/tasks/derive-state', { ...lead, status: 'done' })).status === 409)
  let manual = (await api('/tasks', { title: 'manual-priority', due: notificationToday(), priority: 'high', caseId: 'case-b' })).data
  check('manual-priority-and-remaining-days', manual.priority === 'high' && manual.remainingDays === 0 && manual.origin === null)
  check('manual-invalid-date-refused', (await api('/tasks', { title: 'bad', due: '2030-02-30' })).status === 400)
  check('detail-case-boundary', (await api('/tasks/item?id=' + manual.id + '&caseId=case-a')).status === 404)
  result = await api('/tasks/board?caseId=case-a&status=all')
  check('board-case-filter-includes-no-other-case', result.data.tasks.every(task => task.caseId === 'case-a'))
  result = await api('/tasks/board?caseId=case-b&priority=high&due=today')
  check('board-priority-today-and-count-denominator', result.data.total === 1 && result.data.tasks[0].id === manual.id && result.data.counts.queued === 1 && result.data.counts.today === 1)
  await api('/tasks/update', { id: manual.id, title: 'manual-priority', due: notificationToday(), caseId: 'case-b', priority: 'low' })
  check('priority-update-persists', (await api('/tasks/item?id=' + manual.id)).data.task.priority === 'low')
  result = await api('/tasks/cancel', { id: manual.id })
  check('manual-cancel-is-persistent-and-explicit', result.data.task.status === 'cancelled' && result.data.applied)
  check('cancelled-cannot-complete-without-restore', (await api('/tasks/complete', { id: manual.id })).status === 409)
  await api('/tasks/restore', { id: manual.id })
  check('cancelled-manual-task-restores', (await api('/tasks/item?id=' + manual.id)).data.task.status === 'queued')
  for (let i = 0; i < 3; i++) await api('/tasks', { title: 'pager-' + i })
  result = await api('/tasks/board?q=pager-&pageSize=2&page=2')
  check('server-paging-denominator-stable', result.data.total === 3 && result.data.pageSize === 2 && result.data.tasks.length === 1)
  check('invalid-board-filter-refused', (await api('/tasks/board?status=invented')).status === 400 && (await api('/tasks/board?page=Infinity')).status === 400)
  for (const mode of ['missing', 'unavailable', 'redirect']) {
    sourceMode = mode
    check('owner-' + mode + '-refuses-write', (await api('/tasks/derive', { ...lead, origin: { ...lead.origin, id: mode } })).status === (mode === 'missing' ? 404 : 503))
  }
  sourceMode = 'normal'
  check('source-redirect-never-followed', redirectSink === 0)
  const before = svc.count(), broken = createTasksBoardService(db, { auditAppend: () => { throw Error('synthetic-audit-fault') } })
  let rolledBack = false
  try { broken.derive({ title: 'synthetic', caseId: 'case-a', origin: { kind: 'lead-action', id: 'audit-fault', action: 'retainer' } }) } catch { rolledBack = true }
  check('derive-audit-failure-rolls-back-business-row', rolledBack && svc.count() === before)
  let stateRollback = false
  try { broken.changeStatus(manual.id, 'done') } catch { stateRollback = true }
  check('state-audit-failure-rolls-back-task', stateRollback && svc.get(manual.id).status === 'queued')
  const race = () => new Promise(resolve => {
    const child = spawn(process.execPath, [SELF, '--derive-race', dbPath], { env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''; child.stdout.on('data', data => { out += data }); child.stderr.resume()
    child.once('close', code => { resolve({ code, result: out.trim() ? JSON.parse(out.trim().split('\n').pop()) : null }) })
  })
  const raced = await Promise.all([race(), race()])
  check('two-real-processes-one-origin-one-created', raced.every(row => row.code === 0) && raced.filter(row => row.result.created).length === 1 && raced[0].result.id === raced[1].result.id)
  check('race-audit-exactly-once', svc.listAudit({ kind: 'task.derive' }).filter(row => row.payload.origin.id === 'race-lead').length === 1)
  const reopen = openTasksBoardDatabase(dbPath), reread = createTasksBoardService(reopen)
  check('reopen-keeps-human-and-tombstone-state', reread.get(id).title === 'human-changed' && reread.get(id).status === 'cancelled')
  reopen.close()
} catch (error) { check('completed-without-unexpected-error', false); console.log('exception_name=' + error.name) }
finally {
  if (typeof host.disposeAllAsync === 'function') await host.disposeAllAsync(); else await host.disposeAll()
  if (db) db.close()
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve))
  if (dirname(resolve(build)) !== resolve(join(REPO, 'runtime')) || !basename(build).startsWith('.probe-build-169-')) throw Error('build_root_invalid')
  rmSync(build, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
console.log('NOT_RUN real cases conversion caller/native candidate UI; source HTTP owners here are explicit synthetic fixtures')
console.log(`RESULT ${passed}/${passed + failed} PASS; ${failed} FAIL`)
process.exitCode = failed ? 1 : 0
