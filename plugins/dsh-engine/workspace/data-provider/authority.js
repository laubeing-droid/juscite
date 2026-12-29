import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import dns from 'node:dns'
import { existsSync, createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import https from 'node:https'
import { BlockList, isIPv4 } from 'node:net'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { throwFail as fail } from '../lib/shared.js'

const worker = fileURLToPath(new URL('./authority-worker.py', import.meta.url))
const reason = (error) => (/^authority_[a-z_]+$/.test(error?.code) ? error.code : 'authority_unavailable')
const api = '/v1/dsh/plugin-api/api/juscite-'
const official = new Set(['uscode.house.gov', 'www.ecfr.gov', 'www.federalregister.gov'])
const ALLOWED_INPUT_KEYS = ['caseId', 'items', 'budget', 'key', 'release_point', 'snapshot_date', 'knowledge', 'locate']
const ALLOWED_ITEM_KEYS = ['key', 'release_point', 'snapshot_date']
const FATAL_RAW_CODES = new Set([
  'authority_budget_exhausted', 'authority_byte_limit', 'authority_redirect_rejected',
  'authority_owner_unavailable', 'authority_evidence_mismatch',
])
const FATAL_ITEM_CODES = new Set([
  'authority_budget_exhausted', 'authority_byte_limit', 'authority_redirect_rejected',
  'authority_xml_invalid', 'authority_xml_unsafe',
])
const blocked = new BlockList()
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blocked.addSubnet(address, bits)

function python() {
  if (process.env.JUSCITE_OFFICE_PYTHON) return process.env.JUSCITE_OFFICE_PYTHON
  for (const first of [dirname(worker), process.env.JUSCITE_DATA_DIR]) {
    for (let dir = first; dir && dir !== dirname(dir); dir = dirname(dir)) {
      for (const base of [dir, join(dir, 'packaging', 'assets-src')]) {
        const path = join(base, 'office-runtime', 'python', 'python.exe')
        if (existsSync(path)) return path
      }
    }
  }
  fail('authority_python_missing')
}

async function parse(cwd, request, signal) {
  signal.throwIfAborted()
  const command = python()
  const response = await new Promise((resolve) => {
    const env = { TEMP: cwd, TMP: cwd, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR }
    const child = spawn(command, ['-I', '-B', '-X', 'utf8', worker], { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    let stdout = '', failure
    const stop = (code) => { failure ??= code; child.kill() }
    const cancel = () => stop('authority_cancelled')
    signal.addEventListener('abort', cancel, { once: true })
    const timer = setTimeout(() => stop('authority_worker_timeout'), 20000)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      if (stdout.length + chunk.length > 8 * 1024 * 1024) stop('authority_output_limit')
      else stdout += chunk
    })
    child.on('error', () => { failure = 'authority_worker_failed' })
    child.stdin.on('error', () => stop('authority_worker_failed'))
    child.on('close', (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      if (failure || code !== 0) return resolve({ reason: failure || 'authority_worker_failed' })
      try { resolve(JSON.parse(stdout)) } catch { resolve({ reason: 'authority_worker_invalid' }) }
    })
    child.stdin.end(JSON.stringify(request))
  })
  if (!response.ok) fail(response.reason)
  return response
}

function checkedURL(url) {
  const target = new URL(url)
  if (target.protocol !== 'https:' || !official.has(target.hostname) || target.port || target.username || target.password || target.hash)
    fail('authority_destination_blocked')
  return target
}

async function officialGet(ctx, url, signal) {
  const target = checkedURL(url)
  signal.throwIfAborted()
  try { ctx.connection.assertOutbound(target.hostname) } catch { fail('authority_outbound_denied') }
  const resolver = new dns.promises.Resolver({ timeout: 4000, tries: 1 })
  const cancel = () => resolver.cancel()
  signal.addEventListener('abort', cancel, { once: true })
  const addresses = await resolver.resolve4(target.hostname).finally(() => signal.removeEventListener('abort', cancel))
  if (!addresses.length || addresses.some((ip) => !isIPv4(ip) || blocked.check(ip))) fail('authority_private_blocked')
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    https.get({
      host: addresses[0], port: 443, servername: target.hostname, path: target.pathname + target.search,
      headers: { host: target.hostname, 'user-agent': 'Juscite authority-source/1', 'accept-encoding': 'identity' },
      signal, agent: false,
    }, resolve).once('error', reject)
  })
}

async function locateCandidate(call, plan, exec, charge) {
  if (!exec?.turnId || !exec.threadId) fail('authority_turn_required')
  const invoke = async (name, args) => {
    charge()
    const toolId = 'juscite-dsh/' + name
    const reply = await call('/v1/runtime/mcp/call', { toolId, arguments: args, threadId: exec.threadId, turnId: exec.turnId, callId: randomUUID() })
    if (reply.toolId !== toolId || reply.isError || !reply.result?.event) fail('authority_locator_unavailable')
    return reply.result
  }
  const query = plan.citation + ' (jurisdiction: United States)'
  const search = await invoke('web_research', { query })
  if (search.event.type !== 'web_search' || search.event.query !== query) fail('authority_locator_unavailable')
  const candidate = search.event.results?.find(({ url }) => {
    try { return checkedURL(url).hostname === new URL(plan.fetchURL).hostname } catch { return false }
  })
  if (!candidate) fail('authority_candidate_missing')
  const page = await invoke('read_webpage', { url: candidate.url })
  const body = String(page.content || '').split('\n').slice(1).join('\n').replace(/^Title:.*\n/, '').trim()
  if (page.event.type !== 'web_read' || page.event.url !== candidate.url || page.event.error ||
      !page.content?.startsWith('Web page (untrusted public web content;') || body.length < 40 ||
      !body.includes(plan.extra.section || plan.extra.page)) fail('authority_page_missing')
  return { status: 'candidate', verified: false, url: candidate.url, excerpt: body.slice(0, 1200) }
}

function loopback(base, headers, signal) {
  const origin = new URL(base)
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || origin.username || origin.password)
    fail('authority_loopback_required')
  const cookie = new Headers(headers).get('cookie')
  const token = process.env.JUSCITE_RUNTIME_TOKEN
  return async (path, body) => {
    const response = await fetch(new URL(path, origin), {
      signal, redirect: 'error', method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: body && JSON.stringify(body),
    })
    if (!response.ok) fail('authority_owner_unavailable')
    return response.json()
  }
}

function validateAuthorityInput(input) {
  const { caseId, items = [input], budget = 10 } = input
  if (typeof caseId !== 'string' || !caseId || !Array.isArray(items) || !items.length ||
      items.length > 6 || !Number.isInteger(budget) || budget < 1 || budget > 12) fail('authority_budget_invalid')
  if (Object.keys(input).some((k) => !ALLOWED_INPUT_KEYS.includes(k)) ||
      items.some((item) => !item || typeof item.key !== 'string' || (input.items && Object.keys(item).some((k) => !ALLOWED_ITEM_KEYS.includes(k)))))
    fail('authority_request_invalid')
  return { caseId, items, budget }
}

async function downloadAuthorityFile(ctx, state, cwd, item, url, file, redirect = false) {
  state.charge()
  const response = await officialGet(ctx, url, state.signal)
  if (redirect && response.statusCode === 302) { response.destroy(); return response.headers.location || '' }
  if (response.statusCode !== 200 || redirect) {
    response.destroy()
    fail(redirect || (response.statusCode >= 300 && response.statusCode < 400) ? 'authority_redirect_rejected' : 'authority_http_failed')
  }
  const path = join(cwd, file)
  let size = 0
  await pipeline(response, async function* (source) {
    for await (const chunk of source) {
      state.bytes -= chunk.length
      size += chunk.length
      if (state.bytes < 0 || size > (file === 'usc.zip' ? 64 : 8) * 1024 * 1024) fail('authority_byte_limit')
      yield chunk
    }
  }, createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal: state.signal })
  if (!size) fail('authority_empty')
  const name = item.versionedKey.replaceAll(/[:/]/g, '_') + '-' + file
  const tag = 'authority:' + item.versionedKey
  const row = await state.call(api + 'cases/evidence', { caseId: state.caseId, name, tag, fromPath: path })
  if (row.caseId !== state.caseId || !/^ev_[0-9a-f-]{36}$/.test(row.id) || row.name !== name || row.tag !== tag)
    fail('authority_evidence_mismatch')
  item.originals.push({ id: row.id, url, name, bytes: size })
  item.originalId = row.id
}

async function fetchAuthorityItem(ctx, state, spec, item) {
  const cwd = await mkdtemp(join(process.env.JUSCITE_DATA_DIR, 'authority-'))
  const step = async (stage, more = {}) => {
    const { ok, ...result } = await parse(cwd, { ...spec, stage, ...more }, state.signal)
    Object.assign(item, result)
  }
  const download = (url, file, redirect = false) => downloadAuthorityFile(ctx, state, cwd, item, url, file, redirect)
  try {
    await step('plan')
    if (item.provider === 'fedreg') {
      const location = await download(item.fetchURL, null, true)
      await step('redirect', { location })
      await download(item.metadataURL, 'fr.json')
      await step('metadata', { location })
      if (item.rawURL) {
        let rawError
        try { await download(item.rawURL, 'fr.txt') }
        catch (error) {
          if (state.signal.aborted || FATAL_RAW_CODES.has(error.code)) throw error
          rawError = reason(error)
        }
        await step('parse', { location, rawError })
      }
    } else {
      await download(item.fetchURL, item.provider === 'usc' ? 'usc.zip' : 'cfr.xml')
      await step('parse')
    }
  } catch (error) {
    if (state.signal.aborted) throw error
    item.reason = reason(error)
    if (FATAL_ITEM_CODES.has(item.reason)) throw error
  } finally { await rm(cwd, { force: true, recursive: true, maxRetries: 8, retryDelay: 150 }).catch(() => {}) }
}

async function runAuthorityBatch(ctx, base, inflight, input, headers, upstream, exec) {
  const { caseId, items, budget } = validateAuthorityInput(input)
  const controller = new AbortController()
  const deadline = AbortSignal.timeout(52000)
  const signal = AbortSignal.any([controller.signal, deadline, ...(upstream ? [upstream] : [])])
  const call = loopback(base(), headers, signal)
  inflight.add(controller)
  const state = {
    caseId, signal, call, remaining: budget, bytes: 96 * 1024 * 1024,
    charge() { signal.throwIfAborted(); if (!state.remaining) fail('authority_budget_exhausted'); state.remaining-- },
  }
  const results = []
  try {
    const owned = await call(api + 'cases/cases/get?id=' + encodeURIComponent(caseId))
    if (owned.id !== caseId) fail('authority_case_mismatch')
    for (const { key, release_point, snapshot_date } of items) {
      signal.throwIfAborted()
      if (!state.remaining) fail('authority_budget_exhausted')
      const item = { requestedKey: key, status: 'unknown', verified: false, originals: [] }
      results.push(item)
      await fetchAuthorityItem(ctx, state, { key, release_point, snapshot_date }, item)
      if (input.knowledge === true && item.originals.length) {
        try { item.knowledge = await call(api + 'knowledge/authority-source', { caseId, ids: item.originals.map((o) => o.id) }) }
        catch (error) { item.knowledge = { ok: false, reason: reason(error) } }
      }
      if (input.locate === true && item.status !== 'parsed' && item.citation) {
        try { item.locator = await locateCandidate(call, item, exec, state.charge) }
        catch (error) {
          if (error.code === 'authority_budget_exhausted') throw error
          item.locator = { status: 'unknown', reason: reason(error) }
        }
      }
    }
    signal.throwIfAborted()
    return { ok: true, results, remaining: state.remaining }
  } catch (error) {
    const code = deadline.aborted ? 'authority_timeout' : signal.aborted ? 'authority_cancelled' : reason(error)
    return { ok: false, code, results, remaining: state.remaining }
  } finally { inflight.delete(controller) }
}

export function mountAuthority(ctx, defineTool, base) {
  const inflight = new Set()
  ctx.effect(() => () => { for (const controller of inflight) controller.abort() })
  const run = (input, headers, upstream, exec) => runAuthorityBatch(ctx, base, inflight, input, headers, upstream, exec)
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-data/authority/fetch', methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      try {
        const result = await run(await request.json(), request.headers, request.signal)
        return Response.json(result, { status: result.ok ? 200 : result.code === 'authority_cancelled' ? 499 : 422 })
      } catch (error) { return Response.json({ ok: false, code: reason(error), error: reason(error) }, { status: 400 }) }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'authority_fetch', policy: 'on-request',
    description: '经用户同意按规范引文抓取美国公开法源，保存到指定案件。旧快照、摘要、搜索候选均不证明现行有效。禁止提交案情。',
    parameters: {
      caseId: { type: 'string', required: true, description: '用户明确指定的案件 ID' },
      key: { type: 'string', required: true, description: 'usc-15:78j、cfr-40:261.4 或 fedreg:88.1722' },
      release_point: { type: 'string', description: 'USC 发布点，例如 119/95' },
      snapshot_date: { type: 'string', description: 'CFR 历史快照日期 YYYY-MM-DD' },
      knowledge: { type: 'boolean', description: '明确要求时仅登记原件引用，不自动摄取' },
      locate: { type: 'boolean', description: '抓取缺失时允许用公开引文检索官方页面候选' },
    },
    execute: (args, exec) => run(args, ctx.connection.requestHeaders?.(), exec?.signal, exec),
  }))
}
