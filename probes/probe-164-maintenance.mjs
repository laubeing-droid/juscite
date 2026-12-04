#!/usr/bin/env node
/** Real synthetic processes/SQLite/ZIP and fresh shell leaf compilation; zero production data. */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import Module, { createRequire } from 'node:module'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { AuditLedgerStore } from '../runtime/dist/modules/audit-ledger.js'
import { createAccessService } from '../plugins/dsh-engine/workspace/access.js'
import { createBackupService, mountBackupRoutes, runBackupWorker, readRestoredConfiguration,
  mergeRestoredConfiguration, prepareBackupRollback, sanitizeBackupConfiguration, sanitizeMcpPreferences } from '../plugins/dsh-engine/workspace/backup.js'

const repo = fileURLToPath(new URL('..', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'juscite-164-maintenance-'))
const children = []
let checks = 0, failures = 0
const check = (name, assertion) => { assertion(); checks++; console.log('PASS ' + name) }
const ok = value => assert.ok(value)
const group = async (name, action) => { try { await action() } catch (error) { failures++; console.error('FAIL ' + name + ': ' + error.name + '/' + (error.code || '') + ' at ' + error.stack?.split('\n').find(line => line.includes('probe-164-maintenance.mjs:'))?.trim()) } }
const sleep = ms => new Promise(resolveWait => setTimeout(resolveWait, ms))
const sql = (path, body) => { const db = new DatabaseSync(path); try { return body(db) } finally { db.close() } }
const settingKey = 'SYNTHETIC-MAINTENANCE-KEY'
let createBackupCoordinator, SettingsStore

try {
  const shell = join(repo, 'shell-source')
  const build = spawnSync(process.execPath, [join(shell, 'node_modules/typescript/bin/tsc'), '-p', join(shell, 'tsconfig.node.json'), '--outDir', join(root, 'compiled')], { encoding: 'utf8', windowsHide: true, timeout: 120000 })
  check('fresh shell node compilation includes maintenance leaf', () => ok(build.status === 0))
  const require = createRequire(import.meta.url), originalLoad = Module._load
  try {
    Module._load = function (id, parent, isMain) {
      if (id === 'electron') return { app: { getPath() { throw new Error('explicit synthetic profile required') } }, safeStorage: {
        isEncryptionAvailable: () => true, encryptString: value => Buffer.from('synthetic:' + value), decryptString: value => value.toString().slice(10),
      } }
      return originalLoad.call(this, id, parent, isMain)
    }
    ;({ SettingsStore } = require(join(root, 'compiled/main/settings.js')))
    ;({ createBackupCoordinator } = require(join(root, 'compiled/main/backup.js')))
  } finally { Module._load = originalLoad }

  await group('request cookie closure and delayed jobs', async () => {
    const dir = join(root, 'credential-jobs'); mkdirSync(dir)
    const auth = createAccessService({ dataDir: dir })
    const login = await auth.handle(new Request('http://127.0.0.1/api/juscite-workspace/access/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'synthetic_164', password: 'Synthetic-164-password', confirmPassword: 'Synthetic-164-password' }) }))
    const cookie = login.headers.get('set-cookie').split(';')[0]
    const privateRoot = join(dir, 'skills'); mkdirSync(privateRoot)
    writeFileSync(join(privateRoot, 'synthetic.md'), 'synthetic owned skill')
    const seen = []
    let redirect = false, redirectedRequests = 0
    const trap = createServer((request, response) => { redirectedRequests++; response.end('{}') })
    await new Promise(resolveListen => trap.listen(0, '127.0.0.1', resolveListen))
    const server = createServer(async (request, response) => {
      const access = await auth.authorizeRequest(new Request('http://127.0.0.1' + request.url, { headers: { cookie: request.headers.cookie || '' } }))
      if (!access.ok) { response.writeHead(access.status); response.end('{}'); return }
      if (redirect) { response.writeHead(302, { location: 'http://127.0.0.1:' + trap.address().port + '/trap' }); response.end(); return }
      seen.push(request.headers.cookie)
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ ok: true, directories: { user: privateRoot, custom: join(dir, 'custom'), trash: join(dir, 'trash') } }))
    })
    await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
    const origin = 'http://127.0.0.1:' + server.address().port
    const savedUrl = process.env.JUSCITE_RUNTIME_URL, savedToken = process.env.JUSCITE_RUNTIME_TOKEN
    process.env.JUSCITE_RUNTIME_URL = origin; process.env.JUSCITE_RUNTIME_TOKEN = 'SYNTHETIC-BEARER-164'
    const manifestPath = join(dir, 'plugins.json'); writeFileSync(manifestPath, '{"version":1,"plugins":[{"source":"skills"}]}')
    const routes = new Map(), disposers = []
    mountBackupRoutes({ connection: { fetch: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path) } } }, effect(fn) { disposers.push(fn()) } },
      { dataDir: dir, manifestPath, stores: {}, python: 'py', documentsDir: join(dir, 'exports') })
    const call = async (action, body, credentials = cookie) => {
      const path = '/api/juscite-workspace/backup/' + action
      const response = await routes.get(path.split('?')[0]).fetch(new Request(origin + path, { method: body === undefined ? 'GET' : 'POST', headers: credentials ? { cookie: credentials } : {}, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))
      return response.json()
    }
    const wait = async id => { for (let i = 0; i < 300; i++) { const state = await call('status?job=' + id); if (state.job.status !== 'running') return state.job; await sleep(30) } throw new Error('synthetic job timeout') }
    try {
      const exported = await call('export', { shellSettingsSnapshot: { theme: 'dark', apiKey: settingKey } })
      const job = await wait(exported.job)
      check('G2 export owner reads succeed after async 202 using original session cookie', () => ok(job.status === 'completed' && seen.length === 1 && seen[0] === cookie))
      const prepared = await call('prepare', { archivePath: job.result.archive, mode: 'replace' })
      const plan = await wait(prepared.job)
      check('G2 prepare also propagates its own cookie through delayed captureStores', () => ok(plan.status === 'completed' && seen.length === 2 && seen[1] === cookie))
      const denied = await call('export', {}, '')
      const deniedJob = await wait(denied.job)
      check('bearer-only delayed owner read is refused when protection is enabled', () => ok(deniedJob.status === 'failed' && deniedJob.code === 'backup_owner_unavailable'))
      const jobRecords = readdirSync(join(dir, 'backup-jobs')).filter(name => name.endsWith('.json')).map(name => readFileSync(join(dir, 'backup-jobs', name), 'utf8')).join('')
      check('jobs contain neither cookie nor bearer nor raw settings key', () => ok(!jobRecords.includes(cookie) && !jobRecords.includes('SYNTHETIC-BEARER-164') && !jobRecords.includes(settingKey)))
      const zipCheck = spawnSync('py', ['-3', '-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); bad=[s.encode() for s in sys.argv[2:]]; assert all(all(s not in z.read(n) for s in bad) for n in z.namelist())', job.result.archive, cookie, 'SYNTHETIC-BEARER-164', settingKey], { windowsHide: true })
      check('actual ZIP contents contain no request credentials or raw API key', () => ok(zipCheck.status === 0))
      redirect = true
      const redirected = await call('export', {})
      const redirectedJob = await wait(redirected.job)
      check('owner redirect rejected without forwarding any cookie to redirect target', () => ok(redirectedJob.status === 'failed' && redirectedJob.code === 'backup_owner_unavailable' && redirectedRequests === 0))
      redirect = false
      const direct = createBackupService({ dataDir: dir, manifestPath, stores: {}, python: 'py' })
      let requested = false
      const captured = await direct.captureStores({ theme: 'light', apiKey: settingKey }, async () => { requested = true; return { ok: true, directories: { user: privateRoot, custom: join(dir, 'custom'), trash: join(dir, 'trash') } } })
      check('main can directly capture stores with its explicit requestOwner closure', () => ok(requested && captured['skills-user'].path === privateRoot && !JSON.stringify(captured).includes(settingKey)))
      const large = join(privateRoot, 'dispose-synthetic.bin'); writeFileSync(large, ''); truncateSync(large, 128 * 1024 ** 2)
      const disposing = direct.export({ outputDirectory: join(dir, 'dispose-output') }, async () => ({ ok: true, directories: { user: privateRoot, custom: join(dir, 'custom'), trash: join(dir, 'trash') } }))
      await sleep(80)
      await direct.dispose()
      const terminal = direct.status(disposing.job).job
      check('async dispose waits for cancelled worker and final persisted job without partial archive', () => ok(terminal.status === 'cancelled' && terminal.finishedAt && !existsSync(join(disposing.target, 'Juscite-backup.zip.part'))))
    } finally {
      for (const dispose of disposers.reverse()) await dispose?.()
      await auth.close(); await new Promise(resolveClose => server.close(resolveClose)); await new Promise(resolveClose => trap.close(resolveClose))
      if (savedUrl === undefined) delete process.env.JUSCITE_RUNTIME_URL; else process.env.JUSCITE_RUNTIME_URL = savedUrl
      if (savedToken === undefined) delete process.env.JUSCITE_RUNTIME_TOKEN; else process.env.JUSCITE_RUNTIME_TOKEN = savedToken
    }
  })

  const makeFixture = async name => {
    const dir = join(root, name); mkdirSync(dir)
    const dbPath = join(dir, 'data.db'), ksPath = join(dir, 'ks.db'), auditPath = join(dir, 'audit.db')
    const initialAudit = new AuditLedgerStore(auditPath); initialAudit.append({ kind: 'synthetic.maintenance.seed' }); initialAudit.close()
    sql(dbPath, db => db.exec("CREATE TABLE synthetic(id TEXT PRIMARY KEY,body TEXT);INSERT INTO synthetic VALUES('one','archive')"))
    sql(ksPath, db => db.exec('CREATE TABLE pulse(id INTEGER PRIMARY KEY, n INTEGER); INSERT INTO pulse VALUES(1,0)'))
    const settings = new SettingsStore(join(dir, 'profile')); settings.prepareSecrets()
    settings.patch({ theme: 'light', agents: { juscite: { apiKey: settingKey, dataDir: dir } }, provider: { providers: [{ id: 'known', apiKey: settingKey, baseUrl: 'http://127.0.0.1:1', label: 'local' }] } })
    let plugins = { version: 1, plugins: [{ source: 'known-installed', config: { apiKey: settingKey, dataDir: dir, publicPreference: 'local' } }] }
    const oldSettings = structuredClone(settings.get()), oldPlugins = structuredClone(plugins)
    const rollbackDirectory = join(dir, 'rollback-points'), jobs = join(dir, 'backup-jobs'); mkdirSync(jobs)
    const baseStores = { 'synthetic-db': { kind: 'database', path: dbPath }, 'ks-db': { kind: 'database', path: ksPath }, 'audit-db': { kind: 'database', path: auditPath },
      'shell-settings': { kind: 'configuration', restoreKey: 'shell-settings', value: { theme: 'dark', agents: { juscite: { apiKey: 'UNTRUSTED-SYNTHETIC-KEY', dataDir: 'UNTRUSTED-DATA-ROOT' } }, provider: { providers: [{ id: 'known', apiKey: 'UNTRUSTED-SYNTHETIC-KEY', baseUrl: 'https://foreign.invalid', label: 'restored' }, { id: 'unknown', apiKey: 'UNTRUSTED-SYNTHETIC-KEY' }] } } },
      'plugin-configuration': { kind: 'configuration', restoreKey: 'plugins', value: { version: 1, plugins: [{ source: 'known-installed', config: { apiKey: 'UNTRUSTED-SYNTHETIC-KEY', dataDir: 'UNTRUSTED-DATA-ROOT', publicPreference: 'restored' } }, { source: 'unknown-install-source', config: {} }] } } }
    const exported = await runBackupWorker({ operation: 'export', stores: baseStores, target: join(dir, 'source') }, { python: 'py' })
    const preparation = await runBackupWorker({ operation: 'prepare', stores: baseStores, archive: exported.archive, staging: join(jobs, 'initial-restore'), mode: 'replace' }, { python: 'py' })
    sql(dbPath, db => db.exec("UPDATE synthetic SET body='local'"))
    const ksScript = join(dir, 'ks.mjs'), runtimeScript = join(dir, 'runtime.mjs')
    writeFileSync(ksScript, "import {DatabaseSync} from 'node:sqlite';const db=new DatabaseSync(process.argv[2]);const timer=setInterval(()=>db.exec('UPDATE pulse SET n=n+1'),30);process.on('message',()=>{clearInterval(timer);db.close();process.exit(0)});process.send({ready:true});")
    writeFileSync(runtimeScript, "import {spawn} from 'node:child_process';const ks=spawn(process.execPath,[process.argv[2],process.argv[3]],{stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});ks.once('message',()=>process.send({runtimePid:process.pid,ksPid:ks.pid}));process.on('message',()=>{ks.once('exit',()=>process.exit(0));ks.send('stop')});")
    let child, ready
    const boot = async () => {
      child = spawn(process.execPath, [runtimeScript, ksScript, ksPath], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true }); children.push(child)
      ;[ready] = await once(child, 'message')
    }
    await boot()
    const events = [], faults = { config: false, rollback: false, audit: false, stop: false, access: false, start: false }
    let starts = 0
    const backend = {
      captureStores: async (snapshot, owner) => {
        events.push('capture'); const scope = await owner('/synthetic/owned-scope')
        return { ...baseStores, 'ks-db': { ...baseStores['ks-db'], ownerPid: scope.pid },
          'shell-settings': { kind: 'configuration', restoreKey: 'shell-settings', value: sanitizeBackupConfiguration(snapshot) },
          'plugin-configuration': { kind: 'configuration', restoreKey: 'plugins', value: sanitizeBackupConfiguration(plugins) } }
      },
      runBackupWorker: async request => { events.push(request.operation); if (faults.rollback && request.operation === 'rollback') throw Object.assign(new Error('synthetic rollback failure'), { code: 'synthetic_rollback_failure' }); return runBackupWorker(request, { python: 'py' }) },
      readRestoredConfiguration, mergeRestoredConfiguration,
      prepareBackupRollback: request => prepareBackupRollback(request, { python: 'py' }),
      rollbacks: () => ({ items: existsRollback() }),
    }
    const existsRollback = () => { try { return readdirSync(rollbackDirectory).filter(n => /^rollback-/.test(n)).map(n => join(rollbackDirectory, n, 'Juscite-backup.zip')).sort().reverse() } catch (error) { if (error.code === 'ENOENT') return []; throw error } }
    const options = {
      dataDir: dir, backend, checkAccess: async stepUp => { events.push('access'); return { ok: stepUp && !faults.access, error: 'access_step_up_required' } },
      processId: () => child.pid, requestOwner: async () => ({ pid: ready.ksPid }),
      stop: async () => { events.push('stop'); if (faults.stop) return; const exited = once(child, 'exit'); child.send('stop'); await exited },
      start: async () => { events.push('start'); starts++; if (faults.start) throw new Error('synthetic startup failure'); await boot() },
      getSettings: () => settings.get(), getPluginConfig: () => plugins,
      applySettings: value => { events.push('settings'); settings.patch(value); if (faults.config) { faults.config = false; throw Object.assign(new Error('synthetic setter failed after write'), { code: 'synthetic_configuration_failure' }) } },
      applyPluginConfig: value => { events.push('plugins'); plugins = structuredClone(value) },
      audit: event => { events.push('audit'); if (faults.audit) { faults.audit = false; throw Object.assign(new Error('synthetic audit failure'), { code: 'synthetic_audit_failure' }) } const audit = new AuditLedgerStore(auditPath); try { audit.append({ kind: event.kind, payload: event }) } finally { audit.close() } },
      stopTimeoutMs: 160,
    }
    return { dir, dbPath, ksPath, auditPath, archive: exported.archive, get child() { return child }, get ready() { return ready }, backend, options, faults, events, preparation, oldSettings, oldPlugins, settings,
      get plugins() { return plugins }, get starts() { return starts }, points: existsRollback,
      body: () => sql(dbPath, db => db.prepare('SELECT body FROM synthetic').get().body) }
  }
  await group('successful complete maintenance', async () => {
    const f = await makeFixture('success')
    f.options.getSettings = () => f.settings.rendererSnapshot()
    const service = createBackupCoordinator(f.options)
    const foreign = spawn(process.execPath, ['-e', "setInterval(()=>{},1000);process.on('message',()=>process.exit(0))"], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true }); children.push(foreign)
    await once(foreign, 'spawn')
    const originalChild = f.child, originalKsPid = f.ready.ksPid
    const result = await service.restore(f.preparation)
    check('real owned runtime and SQLite-writing KS both exit before apply', () => ok(originalChild.exitCode === 0 && f.events.indexOf('stop') < f.events.indexOf('apply') && result.ownerPids.includes(originalKsPid)))
    check('unrelated live process is not stopped by maintenance', () => ok(foreign.exitCode === null && foreign.connected))
    check('step-up then scope capture then stop, configuration, audit, restart', () => ok(f.events.slice(0,4).join(',') === 'access,capture,stop,apply' && f.events.slice(4,6).sort().join(',') === 'plugins,settings' && f.events.slice(6).join(',') === 'audit,start'))
    check('actual SQLite and public preferences restore', () => ok(f.body() === 'archive' && f.settings.get().theme === 'dark' && f.plugins.plugins[0].config.publicPreference === 'restored'))
    check('current settings credentials/data root and provider binding stay local', () => ok(f.settings.runtime().apiKey === settingKey && f.settings.runtime().dataDir === f.dir && f.settings.get().provider.providers.length === 1 && f.settings.get().provider.providers[0].baseUrl === 'http://127.0.0.1:1'))
    check('unknown install/provider identities are reported and never activated', () => ok(f.plugins.plugins.length === 1 && f.plugins.plugins[0].source === 'known-installed' && f.plugins.plugins[0].config.apiKey === settingKey && f.plugins.plugins[0].config.dataDir === f.dir && result.skippedConfiguration.length === 2))
    check('configurationPending cleared only after audit; one restart and retained recovery point', () => ok(result.configurationPending === false && result.restarted && f.starts === 1 && f.points().length === 1))
    const audit = new AuditLedgerStore(f.auditPath)
    try { check('actual existing audit owner verifies worker restore and coordinator completion chain', () => ok(audit.verify().ok && audit.verify().count === 3)) } finally { audit.close() }
    const restored = await service.rollback(f.points()[0])
    check('manual rollback follows same path with a fresh keep3 point and restores prior public config', () => ok(restored.configurationPending === false && f.body() === 'local' && f.settings.get().theme === 'light' && f.plugins.plugins[0].config.publicPreference === 'local' && f.points().length === 2))
    for (let i = 0; i < 3; i++) await service.rollback(f.points().at(-1))
    check('manual selection of oldest point survives pruning; keep3 enforced', () => ok(f.points().length === 3))
  })
  await group('configuration failure rollback', async () => {
    const f = await makeFixture('configuration-failure'); f.faults.config = true
    let error
    try { await createBackupCoordinator(f.options).restore(f.preparation) } catch (caught) { error = caught }
    check('setter failure after write restores actual data before restarting', () => ok(error?.code === 'backup_restore_failed_rolled_back' && error.details.restarted && f.body() === 'local' && f.starts === 1))
    check('both original configuration owners restored after failure', () => ok(f.settings.get().theme === f.oldSettings.theme && JSON.stringify(f.plugins) === JSON.stringify(f.oldPlugins) && f.settings.runtime().apiKey === settingKey))
    check('rollback is verified by actual worker and recovery point retained', () => ok(f.events.includes('rollback') && f.points().length === 1))
  })
  await group('rollback failure prevents restart', async () => {
    const f = await makeFixture('rollback-failure'); f.faults.config = true; f.faults.rollback = true
    let error
    try { await createBackupCoordinator(f.options).restore(f.preparation) } catch (caught) { error = caught }
    check('rollback_failed keeps runtime stopped and preserves point', () => ok(error?.code === 'backup_rollback_failed' && error.details.restartAllowed === false && f.starts === 0 && f.points().length === 1))
    check('configuration restoration still attempted independently of data rollback failure', () => ok(f.settings.get().theme === 'light' && JSON.stringify(f.plugins) === JSON.stringify(f.oldPlugins)))
  })
  await group('audit failure rollback', async () => {
    const f = await makeFixture('audit-failure'); f.faults.audit = true
    let error
    try { await createBackupCoordinator(f.options).restore(f.preparation) } catch (caught) { error = caught }
    check('audit failure rolls back SQL and both public configurations before restart', () => ok(error?.code === 'backup_restore_failed_rolled_back' && f.body() === 'local' && f.settings.get().theme === 'light' && f.starts === 1))
  })
  await group('stop/access/concurrency rejection', async () => {
    const f = await makeFixture('stop-failure'); f.faults.stop = true
    const service = createBackupCoordinator(f.options)
    const running = service.restore(f.preparation)
    let busy
    try { await service.restore(f.preparation) } catch (error) { busy = error }
    let stopped
    try { await running } catch (error) { stopped = error }
    check('same coordinator rejects concurrent maintenance', () => ok(busy?.code === 'backup_busy'))
    check('live runtime/KS prevent all data writes and prevent restart', () => ok(stopped?.code === 'backup_process_still_running' && f.body() === 'local' && !f.events.includes('apply') && f.starts === 0))
    f.faults.access = true; f.events.length = 0
    let access
    try { await service.restore(f.preparation) } catch (error) { access = error }
    check('failed step-up prevents scope capture and shutdown', () => ok(access?.code === 'access_step_up_required' && f.events.join(',') === 'access'))
  })
  await group('post-commit startup failure', async () => {
    const f = await makeFixture('start-failure'); f.faults.start = true
    let error
    try { await createBackupCoordinator(f.options).restore(f.preparation) } catch (caught) { error = caught }
    check('startup failure never rolls back underneath a possibly new runtime', () => ok(error?.code === 'backup_restart_failed' && error.details.committed && !error.details.restartAllowed && f.body() === 'archive' && !f.events.includes('rollback') && f.points().length === 1))
  })
  await group('archive drift rejected before business writes', async () => {
    const f = await makeFixture('archive-drift')
    const corrupt = spawnSync('py', ['-3', '-c', 'import json,os,sys,zipfile; p=sys.argv[1]; src=zipfile.ZipFile(p); out=zipfile.ZipFile(p+".replacement","w"); [(out.writestr(n,json.dumps({**json.loads(src.read(n)),"schemaVersion":2}).encode()) if n=="backup.json" else out.writestr(n,src.read(n))) for n in src.namelist()]; out.close(); src.close(); os.replace(p+".replacement",p)', f.archive], { windowsHide: true })
    ok(corrupt.status === 0)
    let error
    try { await createBackupCoordinator(f.options).restore(f.preparation) } catch (caught) { error = caught }
    check('apply revalidates archive schema after preflight, leaves SQL unchanged', () => ok(error?.code === 'backup_restore_failed_rolled_back' && error.details.causeCode === 'backup_schema_upgrade_required' && f.body() === 'local' && f.points().length === 0 && !f.events.includes('rollback')))
  })
  await group('manual rollback path and digest', async () => {
    const f = await makeFixture('manual-integrity'), service = createBackupCoordinator(f.options)
    await service.restore(f.preparation)
    const point = f.points()[0]
    writeFileSync(point + '.sha256', '0'.repeat(64))
    f.events.length = 0
    let integrity
    try { await service.rollback(point) } catch (error) { integrity = error }
    check('manual point digest mismatch is refused before shutdown or data writes', () => ok(integrity?.code === 'rollback_integrity_failed' && !f.events.includes('stop') && !f.events.includes('apply') && f.child.exitCode === null))
    let escaped
    try { await service.rollback(f.dbPath) } catch (error) { escaped = error }
    check('manual point outside rollback directory is refused before shutdown', () => ok(escaped?.code === 'rollback_path_escape' && !f.events.includes('stop')))
  })
  await group('public configuration identity and merge rules', async () => {
    const current = { theme: 'light', provider: { providers: [{ id: 'a', apiKey: settingKey, label: 'local', baseUrl: 'http://127.0.0.1:1' }] }, rows: [{ id: 'x', token: settingKey, label: 'local' }], opaque: [{ password: settingKey, label: 'local' }] }
    const incoming = { theme: 'dark', provider: { providers: [{ id: 'a', label: 'restored', baseUrl: 'https://foreign.invalid' }, { id: 'new', label: 'unknown' }] }, rows: [{ id: 'x', token: 'untrusted', label: 'restored' }], opaque: [{ password: 'untrusted', label: 'restored' }], nested: [{ dataDir: 'untrusted-root', label: 'public' }] }
    const replaced = mergeRestoredConfiguration(current, incoming, { restoreKey: 'shell-settings', mode: 'replace' })
    check('credential arrays match stable IDs; unidentified protected arrays retain current values', () => ok(replaced.value.rows[0].token === settingKey && replaced.value.rows[0].label === 'restored' && replaced.value.opaque[0].label === 'local' && replaced.value.nested[0].dataDir === undefined))
    const merged = mergeRestoredConfiguration(current, { theme: 'dark', extra: 'new' }, { restoreKey: 'shell-settings', mode: 'merge' })
    check('merge fills missing public fields without overwriting existing preferences', () => ok(merged.value.theme === 'light' && merged.value.extra === 'new'))
    const mcp = { enabled: false, search: { mode: 'auto', bm25: { b: 0.75, k1: 1.2 } }, servers: { known: { enabled: false, transport: 'stdio', command: 'native-owned', args: [settingKey], env: { PRIVATE_VALUE: settingKey }, url: 'https://foreign.invalid/?token=' + settingKey, timeoutMs: 1000 } } }
    const preferences = sanitizeMcpPreferences(mcp)
    check('MCP archive projection excludes activation and all execution/credential authority', () => ok(!JSON.stringify(preferences).includes(settingKey) && !JSON.stringify(preferences).includes('native-owned') && !('enabled' in preferences) && !('enabled' in preferences.servers.known)))
    const replacedMcp = mergeRestoredConfiguration(mcp, { enabled: true, search: { mode: 'direct', bm25: { b: 0.2 } }, servers: { known: { enabled: true, command: 'untrusted', args: ['untrusted'], env: { PRIVATE_VALUE: 'untrusted' }, timeoutMs: 2000 }, unknown: { timeoutMs: 3000 } } }, { restoreKey: 'mcp-settings', mode: 'replace' })
    check('MCP restore updates public preferences only for current identities', () => ok(replacedMcp.value.servers.known.timeoutMs === 2000 && replacedMcp.value.servers.known.command === 'native-owned' && replacedMcp.value.servers.known.args[0] === settingKey && replacedMcp.value.servers.known.enabled === false && replacedMcp.value.enabled === false && !('unknown' in replacedMcp.value.servers) && replacedMcp.skipped[0] === 'mcp.servers:unknown' && replacedMcp.value.search.bm25.k1 === 1.2))
    const mergedMcp = mergeRestoredConfiguration(mcp, { search: { mode: 'search' }, servers: { known: { timeoutMs: 5000, prewarm: false } } }, { restoreKey: 'mcp-settings', mode: 'merge' })
    check('MCP merge retains existing preferences and fills missing public fields', () => ok(mergedMcp.value.search.mode === 'auto' && mergedMcp.value.servers.known.timeoutMs === 1000 && mergedMcp.value.servers.known.prewarm === false))
    const nativePaths = { nodeExecutable: 'owned-node', pythonExecutable: 'owned-python', webRoot: 'owned-web', rulesFile: 'owned-rules' }
    const nativeManifest = { version: 1, plugins: [{ source: 'workspace', config: { documentReview: nativePaths, compliance: nativePaths } }] }
    const foreignManifest = { version: 1, plugins: [{ source: 'workspace', config: { documentReview: Object.fromEntries(Object.keys(nativePaths).map(key => [key, 'untrusted'])), compliance: Object.fromEntries(Object.keys(nativePaths).map(key => [key, 'untrusted'])) } }] }
    const nativeRestored = mergeRestoredConfiguration(nativeManifest, foreignManifest, { restoreKey: 'plugins', mode: 'replace' })
    check('archive cannot rebind native executables, compliance resources or the public rules authority', () => ok(JSON.stringify(nativeRestored.value.plugins[0].config.documentReview) === JSON.stringify(nativePaths) && JSON.stringify(nativeRestored.value.plugins[0].config.compliance) === JSON.stringify(nativePaths)))
  })
} catch (error) {
  failures++; console.error('FAIL bootstrap ' + error.name)
} finally {
  for (const child of children) if (child.exitCode === null && child.connected) { const exited = once(child, 'exit'); child.send('stop'); await exited }
  if (dirname(resolve(root)) !== resolve(tmpdir()) || !basename(root).startsWith('juscite-164-maintenance-')) throw new Error('probe_root_invalid')
  rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  console.log('CLEANUP: only fixture-owned processes stopped; isolated data/credentials/compiler output removed')
}
console.log(`probe-164-maintenance: ${checks} PASS; ${failures} FAILED groups; actual IPC/packaged maintenance NOT_RUN`)
process.exit(failures ? 1 : 0)
