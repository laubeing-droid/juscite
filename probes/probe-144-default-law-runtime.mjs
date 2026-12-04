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
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeChecks } from './rig.mjs'
const repo = fileURLToPath(new URL('..', import.meta.url)), appDir = resolve(process.argv[2] ?? '')
assert.ok(process.argv[2], 'usage: node probes/probe-144-default-law-runtime.mjs <packaged-app-dir>')
const resources = join(appDir, 'resources'), node = join(resources, 'node-runtime/node.exe'), entry = join(resources, 'app.asar.unpacked/juscite/dist/cli/serve-entry.js'), mirror = join(resources, 'law-data-subset')
mkdirSync(join(repo, 'probes/out'), { recursive: true }); const root = mkdtempSync(join(repo, 'probes/out/p144-default-law-'))
console.log('ARTIFACTS=' + root)
const { check, finish } = makeChecks()
check('packaged-inputs', 'actual candidate has private Node, unpacked CLI and the five distributed mirror files', [node, entry, ...['legal_documents.csv', 'legal_contents.csv', 'legal_relations.csv', 'legal_sources.csv', 'SHA256SUMS'].map(name => join(mirror, name))].every(existsSync))
if (!existsSync(node) || !existsSync(entry) || !existsSync(join(mirror, 'legal_documents.csv'))) process.exit(finish('PROBE-144-DEFAULT-LAW-RUNTIME'))
const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]))
Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), DSH_HOME: join(root, 'dsh'), JUSCITE_DATA_DIR: join(root, 'data'), JUSCITE_SKIP_LOCAL_ENV: '1', JUSCITE_DELEGATE: 'stub', JUSCITE_RUNTIME_TOKEN: 'synthetic-d7-transport-token' })
check('no-overrides', 'child has no law-root/provider credentials or plugin-manifest override', !Object.keys(env).some(key => /MIRROR|API_KEY|PLUGINS_MANIFEST|PROVIDER/.test(key)))
let stdout = '', stderr = '', ready, ended = false
const child = spawn(node, [entry, '--host', '127.0.0.1', '--port', '0', '--data-dir', env.JUSCITE_DATA_DIR], { cwd: dirname(entry), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
const syntheticSecrets = new Map()
child.on('message', message => {
  if (message?.jusciteKeychain !== 1) return
  if (message.op === 'set') syntheticSecrets.set(message.name, message.value)
  if (message.op === 'delete') syntheticSecrets.delete(message.name)
  child.send({ jusciteKeychain: 1, id: message.id, ok: true, ...(message.op === 'get' ? { value: syntheticSecrets.get(message.name) ?? null } : {}) })
})
child.stdout.on('data', chunk => { stdout += chunk; const line = stdout.split('\n').find(line => line.startsWith('JUSCITE_READY ')); if (line) ready = JSON.parse(line.slice('JUSCITE_READY '.length)) })
child.stderr.on('data', chunk => { stderr += chunk }); child.once('exit', () => { ended = true })
const closed = once(child, 'close'), pause = ms => new Promise(done => setTimeout(done, ms))
try {
  const start = Date.now(); while (!ready && !ended && Date.now() - start < 10000) await pause(50)
  check('normal-ready', 'actual packaged CLI becomes ready within the unchanged ten-second window', Boolean(ready), 'elapsedMs=' + (Date.now() - start))
  assert.ok(ready, stderr)
  const base = 'http://127.0.0.1:' + ready.port
  const api = async (path, body) => { const response = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: 'Bearer ' + env.JUSCITE_RUNTIME_TOKEN, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'error', signal: AbortSignal.timeout(20000) }); const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value }
  const snapshot = await api('/v1/juscite.law.library/mirror')
  check('real-default-path', 'default assembly selects this candidate resources/law-data-subset', resolve(snapshot.root).toLowerCase() === resolve(mirror).toLowerCase() && snapshot.complete === true)
  const title = '诉讼费用交纳办法', id = '1.2.156.3005.6-0400000000300020061219048100000', doc = await api('/v1/juscite.law.library/documents/' + encodeURIComponent(title))
  check('default-law', 'default real mirror locates the actual statute and its effective date', doc.WJBS === id && doc.SXRQ === '20070401')
  let bundles; const startedMount = Date.now(); do { bundles = await api('/v1/dsh/client-bundles'); if (bundles.phase === 'final') break; await pause(100) } while (Date.now() - startedMount < 20000)
  check('real-calc-plugin', 'normal bundled manifest mounts the existing calculator client', bundles.phase === 'final' && bundles.bundles.some(row => row.plugin === '@juscite/dsh-calc' && typeof row.code === 'string'))
  const calculate = (method, params) => api('/v1/dsh/plugin-api/api/juscite-calc/calculate', { method, params })
  const fee = await calculate('court_fee.court_fee', { amount_yuan: '100000.00' }), article13 = await api(fee.result.law_references[0].local_path)
  check('real-fee-backlink', 'packaged 2300-yuan calculation reads all 23 article-13 paragraphs including the last tier', fee.result.total_yuan === '2300.00' && article13.WJBS === id && article13.articles.length === 23 && !article13.capped && article13.articles.some(row => row.text.includes('超过2000万元的部分')))
  const preservation = await calculate('court_fee.preservation', { amount_yuan: '1000000.00' }), article14 = await api(preservation.result.law_references[0].local_path)
  check('real-application-backlink', 'packaged application-fee citation reaches the real 5000-yuan ceiling and payment-order clause', !article14.capped && article14.articles.some(row => row.text.includes('最多不超过5000元')) && article14.articles.some(row => row.text.includes('标准的1/3交纳')))
} finally {
  if (!ended && child.connected) child.send({ type: 'juscite-runtime-shutdown' })
  let timer; try { await Promise.race([closed, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('packaged runtime did not dispose within ten seconds')), 10000) })]) } catch (error) { child.kill(); await closed; throw error } finally { clearTimeout(timer); writeFileSync(join(root, 'runtime.stdout.log'), stdout); writeFileSync(join(root, 'runtime.stderr.log'), stderr) }
}
check('disposed', 'actual packaged runtime exits after its normal async disposer', ended)
process.exitCode = finish('PROBE-144-DEFAULT-LAW-RUNTIME')
