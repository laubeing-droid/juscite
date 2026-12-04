#!/usr/bin/env node
/** #144/D7 packaged private Node -> normal CLI default mirror -> calc backlink.
 * Read-only app-dir; every writable home/database is synthetic and temporary.
 * No mirror override, plugin-manifest override, source CLI or fake laws endpoint.
 * IPC keychain is an empty, process-local synthetic double (not DPAPI evidence).
 */
// @cat: 守卫
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { makeChecks } from './rig.mjs'
const repo = fileURLToPath(new URL('..', import.meta.url)), appDir = resolve(process.argv[2] ?? '')
assert.ok(process.argv[2], 'usage: node probes/probe-144-default-law-runtime.mjs <packaged-app-dir>')
const resources = join(appDir, 'resources'), node = join(resources, 'node-runtime/node.exe'), entry = join(resources, 'app.asar.unpacked/juscite/dist/cli/serve-entry.js'), mirror = join(resources, 'law-data-subset')
const packages = join(resources, 'app.asar.unpacked/juscite/plugins/dsh-engine')
mkdirSync(join(repo, 'probes/out'), { recursive: true }); const root = mkdtempSync(join(repo, 'probes/out/p144-default-law-'))
console.log('ARTIFACTS=' + root)
const { check, finish } = makeChecks()
check('packaged-inputs', 'actual candidate has private Node, unpacked CLI and the five distributed mirror files', [node, entry, ...['legal_documents.csv', 'legal_contents.csv', 'legal_relations.csv', 'legal_sources.csv', 'SHA256SUMS'].map(name => join(mirror, name))].every(existsSync))
if (!existsSync(node) || !existsSync(entry) || !existsSync(join(mirror, 'legal_documents.csv'))) process.exit(finish('PROBE-144-DEFAULT-LAW-RUNTIME'))
const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]))
Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), DSH_HOME: join(root, 'dsh'), JUSCITE_DATA_DIR: join(root, 'data'), JUSCITE_SKIP_LOCAL_ENV: '1', JUSCITE_DELEGATE: 'stub', JUSCITE_RUNTIME_TOKEN: 'synthetic-d7-transport-token' })
check('no-overrides', 'child has no law-root/provider credentials or plugin-manifest override', !Object.keys(env).some(key => /MIRROR|API_KEY|PLUGINS_MANIFEST|PROVIDER/.test(key)))
// Metadata only, before the startup timer; this pre-read is not a cold-cache claim.
// Do not follow links outside the resource tree or hash/read package contents.
function packageSnapshot(path, name = '.') {
  const stat = lstatSync(path), type = stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'directory' : 'file'
  return [{ name, type, size: stat.size, mtimeMs: stat.mtimeMs }, ...(type === 'directory' ? readdirSync(path).sort().flatMap(child => packageSnapshot(join(path, child), name === '.' ? child : name + '/' + child)) : [])]
}
const before = packageSnapshot(packages)
writeFileSync(join(root, 'packages.before.json'), JSON.stringify(before, null, 2))
console.log('RESOURCE_METADATA_PREREAD=' + before.length + ' entries; outside startup timer')
// Parent-only arrival timing: no child hooks, content, credentials or changed budgets.
const startupEvents = [], startupClock = performance.now()
const startupMark = (type, detail = {}) => startupEvents.push({ type, elapsedMs: performance.now() - startupClock, wallMs: Date.now(), ...detail })
let stdout = '', stderr = '', ready, ended = false
startupMark('spawn-call')
const child = spawn(node, [entry, '--host', '127.0.0.1', '--port', '0', '--data-dir', env.JUSCITE_DATA_DIR], { cwd: dirname(entry), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
startupMark('spawn-return', { pid: child.pid })
child.once('spawn', () => startupMark('spawn-event'))
const syntheticSecrets = new Map()
child.on('message', message => {
  if (message?.jusciteKeychain !== 1) return
  if (message.op === 'set') syntheticSecrets.set(message.name, message.value)
  if (message.op === 'delete') syntheticSecrets.delete(message.name)
  child.send({ jusciteKeychain: 1, id: message.id, ok: true, ...(message.op === 'get' ? { value: syntheticSecrets.get(message.name) ?? null } : {}) })
})
child.stdout.on('data', chunk => { startupMark('stdout-chunk', { bytes: chunk.length }); stdout += chunk; const line = stdout.split('\n').find(line => line.startsWith('JUSCITE_READY ')); if (line) { const first = !ready; ready = JSON.parse(line.slice('JUSCITE_READY '.length)); if (first) startupMark('ready-parsed') } })
child.stderr.on('data', chunk => { startupMark('stderr-chunk', { bytes: chunk.length }); stderr += chunk }); child.once('exit', (code, signal) => { ended = true; startupMark('exit', { code, signal }) })
const closed = once(child, 'close').then(([code, signal]) => startupMark('close', { code, signal })), pause = ms => new Promise(done => setTimeout(done, ms))
try {
  const start = Date.now(), startMonotonic = performance.now(); startupMark('ready-window-start'); while (!ready && !ended && Date.now() - start < 10000) await pause(50)
  startupMark('ready-window-verdict', { pass: Boolean(ready), elapsedWallMs: Date.now() - start, elapsedMonotonicMs: performance.now() - startMonotonic })
  check('normal-ready', 'actual packaged CLI becomes ready within the unchanged ten-second window', Boolean(ready), 'elapsedMs=' + (Date.now() - start))
  assert.ok(ready, stderr)
  const base = 'http://127.0.0.1:' + ready.port
  const health = await fetch(base + '/health', { redirect: 'error', signal: AbortSignal.timeout(2000) })
  assert.equal(health.status, 200); await health.arrayBuffer(); startupMark('health200')
  await new Promise((resolve, reject) => child.send({ type: 'juscite-runtime-started' }, error => error ? reject(error) : resolve()))
  startupMark('started-ack-sent')
  const api = async (path, body) => { const response = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: 'Bearer ' + env.JUSCITE_RUNTIME_TOKEN, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'error', signal: AbortSignal.timeout(20000) }); const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value }
  const snapshot = await api('/v1/juscite.law.library/mirror')
  check('real-default-path', 'default assembly selects this candidate resources/law-data-subset', resolve(snapshot.root).toLowerCase() === resolve(mirror).toLowerCase() && snapshot.complete === true)
  const title = '诉讼费用交纳办法', id = '1.2.156.3005.6-0400000000300020061219048100000', doc = await api('/v1/juscite.law.library/documents/' + encodeURIComponent(title))
  check('default-law', 'default real mirror locates the actual statute and its effective date', doc.WJBS === id && doc.SXRQ === '20070401')
  let bundles; const startedMount = Date.now(); startupMark('mount-window-start'); do { bundles = await api('/v1/dsh/client-bundles'); if (bundles.phase === 'final') break; await pause(100) } while (Date.now() - startedMount < 20000)
  startupMark('mount-window-verdict', { phase: bundles.phase, elapsedWallMs: Date.now() - startedMount })
  check('real-calc-plugin', 'normal bundled manifest mounts the existing calculator client', bundles.phase === 'final' && bundles.bundles.some(row => row.plugin === '@juscite/dsh-calc' && typeof row.code === 'string'), 'elapsedMs=' + (Date.now() - startedMount))
  const knowledge = await api('/v1/dsh/plugin-api/api/juscite-knowledge/status', {})
  writeFileSync(join(root, 'knowledge-status.json'), JSON.stringify(knowledge, null, 2))
  check('real-knowledge-health', 'same normal CLI probes its real knowledge worker health, PID and port', knowledge.ok === true && knowledge.ks?.ok === true && Number.isInteger(knowledge.ks.pid) && knowledge.ks.pid > 0 && Number.isInteger(knowledge.ks.port) && knowledge.ks.port > 0 && knowledge.ks.dead === null)
  const calculate = (method, params) => api('/v1/dsh/plugin-api/api/juscite-calc/calculate', { method, params })
  const fee = await calculate('court_fee.court_fee', { amount_yuan: '100000.00' }), article13 = await api(fee.result.law_references[0].local_path)
  check('real-fee-backlink', 'packaged 2300-yuan calculation reads all 23 article-13 paragraphs including the last tier', fee.result.total_yuan === '2300.00' && article13.WJBS === id && article13.articles.length === 23 && !article13.capped && article13.articles.some(row => row.text.includes('超过2000万元的部分')))
  const preservation = await calculate('court_fee.preservation', { amount_yuan: '1000000.00' }), article14 = await api(preservation.result.law_references[0].local_path)
  check('real-application-backlink', 'packaged application-fee citation reaches the real 5000-yuan ceiling and payment-order clause', !article14.capped && article14.articles.some(row => row.text.includes('最多不超过5000元')) && article14.articles.some(row => row.text.includes('标准的1/3交纳')))
} finally {
  if (!ended && child.connected) { startupMark('shutdown-send'); child.send({ type: 'juscite-runtime-shutdown' }) }
  let timer; try { await Promise.race([closed, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('packaged runtime did not dispose within ten seconds')), 10000) })]) } catch (error) { startupMark('owned-kill'); child.kill(); await closed; throw error } finally { clearTimeout(timer); writeFileSync(join(root, 'runtime.stdout.log'), stdout); writeFileSync(join(root, 'runtime.stderr.log'), stderr); writeFileSync(join(root, 'startup-events.json'), JSON.stringify({ childPid: child.pid, events: startupEvents }, null, 2)) }
  const reports = [...stderr.matchAll(/dsh plugins: (\d+) started, (\d+) failed, (\d+) skipped/g)]
  check('normal-plugin-counts', 'complete stderr after close records all 13 plugins started with zero failures or skips', reports.length === 1 && reports[0][1] === '13' && reports[0][2] === '0' && reports[0][3] === '0', reports.map(row => row[0]).join('; '))
  const after = packageSnapshot(packages)
  writeFileSync(join(root, 'packages.after.json'), JSON.stringify(after, null, 2))
  check('packaged-resources-unchanged', 'whole P resource tree names, types, sizes and mtimes survive normal startup and async disposal unchanged', JSON.stringify(before) === JSON.stringify(after), 'before=' + before.length + ', after=' + after.length)
}
check('disposed', 'actual packaged runtime exits successfully after its normal async disposer', ended && child.exitCode === 0)
process.exitCode = finish('PROBE-144-DEFAULT-LAW-RUNTIME')
