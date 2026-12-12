/** 内置脱敏引擎的文本通道：三条路由与产品 privacy.js 已在用的契约一致（state / scrub / rehydrate）。 */
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { ENGINE_DIR, ensureDir, runBridge, textWork } from './vendor/packages/engine/lib/vault.mjs'
export const inject = ['connection']
const PREFIX = '/api/legal-cn-anonymizer/'
const JOB = /^job_[A-Za-z0-9_-]{1,80}$/
const jobs = new Map()
const reply = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
const ok = value => reply({ ok: true, ...value })
const fail = (code, status = 503) => reply({ ok: false, code, ...(status === 400 ? { reason: code } : {}) }, status)
async function bodyOf(request) { try { return await request.json() } catch { return null } }
function collect(vaultDir, jobId) {
  const work = textWork(vaultDir, jobId), text = readFileSync(join(work, 'sanitized.txt'), 'utf8')
  return { status: 'done', jobId, sanitizedText: text, mapHandle: jobId + '.map.json', reportHandle: jobId + '.report.md', exitCode: 0 }
}
async function startReview(jobId, text, { vaultDir, rulesFile }) {
  const work = textWork(vaultDir, jobId)
  ensureDir(work)
  writeFileSync(join(work, 'original.txt'), text, { mode: 0o600 })
  const child = spawn(process.execPath, [join(ENGINE_DIR, 'dist', 'cli', 'lca.js'), 'review', '--matter', jobId, '--in', join(work, 'original.txt'), '--out', join(work, 'sanitized.txt'), '--mode', 'alias', '--rules', rulesFile, '--auto-when-empty'],
    { env: { ...process.env, LCA_VAULT_ROOT: vaultDir }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const job = { work, url: '', done: false, code: null }
  jobs.set(jobId, job)
  let pending = ''
  child.stdout.on('data', chunk => { pending = (pending + chunk.toString('utf8')).slice(-4096); const match = /(?:^|\n)review panel: (http:\/\/127\.0\.0\.1:\d+\/[^\s]*)/.exec(pending); if (match) job.url = match[1] })
  job.closed = new Promise(resolve => child.once('close', code => { job.code = code; job.done = true; resolve() }))
  for (let tick = 0; tick < 1200 && !job.url && !job.done; tick++) await new Promise(resolve => setTimeout(resolve, 50))
  return job
}
async function serveRestored(file) {
  const token = randomUUID()
  if (!existsSync(file)) return null
  const server = createServer((request, response) => {
    if (request.url !== '/' + token) { response.writeHead(404).end(); return }
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
    response.end(readFileSync(file))
    server.close()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  setTimeout(() => server.close(), 10 * 60 * 1000).unref()
  return 'http://127.0.0.1:' + server.address().port + '/' + token
}
export function apply(ctx, config = {}) {
  const vaultDir = config.vaultDir, rulesFile = config.rulesFile || join(vaultDir || '', 'rules.json')
  const route = (path, methods, handle) => ctx.effect(() => ctx.connection.fetch.register({ path: PREFIX + path, methods, requestBody: 'buffered', fetch: request => handle(request) }))
  route('state', ['GET', 'HEAD'], () => ok({ configured: true, engine: 'local' }))
  route('scrub', ['POST'], async request => {
    const input = await bodyOf(request)
    if (!input || typeof input !== 'object' || Array.isArray(input)) return fail('privacy_request_invalid', 400)
    if (input.jobId !== undefined) {
      const job = jobs.get(input.jobId)
      if (!JOB.test(String(input.jobId)) || !job || !job.done) return fail('privacy_review_contract_invalid')
      if (job.code !== 0 || !existsSync(join(job.work, 'sanitized.txt'))) return fail('anonymizer_operation_failed')
      return ok(collect(vaultDir, input.jobId))
    }
    if (typeof input.text !== 'string' || !input.text) return fail('text_required', 400)
    const jobId = 'job_' + randomUUID(), job = await startReview(jobId, input.text, { vaultDir, rulesFile })
    if (job.done) return job.code === 0 && existsSync(join(job.work, 'sanitized.txt')) ? ok(collect(vaultDir, jobId)) : fail('anonymizer_operation_failed')
    return job.url ? ok({ status: 'review_required', jobId, reviewUrl: job.url, deliveryAvailable: false }) : fail('anonymizer_operation_failed')
  })
  route('rehydrate', ['POST'], async request => {
    const input = await bodyOf(request)
    const jobId = typeof input?.mapHandle === 'string' ? input.mapHandle.slice(0, -'.map.json'.length) : ''
    if (!JOB.test(jobId) || typeof input?.text !== 'string' || !input.text) return fail('map_handle_invalid', 400)
    const work = textWork(vaultDir, jobId), response = join(work, 'response-' + randomUUID() + '.txt')
    writeFileSync(response, input.text, { mode: 0o600 })
    const restored = join(work, 'restored-' + randomUUID() + '.txt')
    const r = await runBridge(['text-restore', '--in', response, '--out', restored, '--work', work], { env: { ...process.env, LCA_VAULT_ROOT: vaultDir } })
    const receipt = r.err.split('\n').filter(line => line.includes('restore-receipt-v0')).map(line => { try { return JSON.parse(line) } catch { return {} } }).pop()
    if (r.code !== 0 || !receipt) return fail('privacy_restore_contract_invalid')
    const restoreUrl = await serveRestored(restored)
    if (!restoreUrl) return fail('privacy_restore_contract_invalid')
    const leftoverCount = Array.isArray(receipt.leftover) ? receipt.leftover.length : 0
    return ok({ status: leftoverCount ? 'partial' : 'done', exitCode: leftoverCount ? 6 : 0, restoreUrl, restoredChars: receipt.restored || 0, leftoverCount })
  })
}
