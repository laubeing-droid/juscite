import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { officeRuntime, runOcrWorker } from './intake-document.js'
import { guardedFetch } from './web-network.mjs'
import { loopback } from './research.js'
import { sha256Hex } from './lib/shared.js'

const fail = (code, status = 400) => { throw Object.assign(Error(code), { code, workspaceStatus: status }) }
const tokenName = 'media.image.apiKey'
const max = 5 * 1024 * 1024
const response = (data, bytes) => ({
  content: [{ type: 'text', text: JSON.stringify(data) }, ...(bytes ? [{ type: 'image', mimeType: 'image/png', data: bytes.toString('base64') }] : [])],
})

export async function transformImage(bytes, { color, tolerance = 0 }, signal, python = officeRuntime().python) {
  if (color !== undefined && (!/^#[\da-f]{6}$/i.test(color) || !Number.isInteger(tolerance) || tolerance < 0 || tolerance > 255)) fail('image_color_invalid')
  if (!bytes.length || bytes.length > 12 * 1024 * 1024) fail('image_size_invalid')
  signal.throwIfAborted()
  const cancel = AbortSignal.any([AbortSignal.timeout(60000), signal])
  const cwd = await mkdtemp(join(tmpdir(), 'juscite-image-'))
  try {
    cancel.throwIfAborted()
    return await new Promise((resolve, reject) => {
      const child = spawn(python, ['-I', '-B', fileURLToPath(new URL('./image-worker.py', import.meta.url)), ...(color ? ['key', color, String(tolerance)] : ['view'])],
        { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { TEMP: cwd, TMP: cwd, SystemRoot: process.env.SystemRoot || '' } })
      const output = []
      let length = 0, issue
      const stop = () => child.kill()
      cancel.addEventListener('abort', stop, { once: true })
      child.on('error', () => { issue = 'image_transform_not_installed' })
      child.stdin.on('error', error => { if (error.code !== 'EPIPE') issue = 'image_input_failed' })
      child.stdout.on('data', chunk => {
        length += chunk.length
        if (length > max) { issue = 'image_output_limit'; stop() } else output.push(chunk)
      })
      child.on('close', code => {
        cancel.removeEventListener('abort', stop)
        if (cancel.aborted) return reject(cancel.reason)
        if (issue || code !== 0 || !length) return reject(Error(issue || (code === 42 ? 'image_transform_not_installed' : 'image_decode_failed')))
        const png = Buffer.concat(output)
        if (png.readUInt32BE(16) > 4096 || png.readUInt32BE(20) > 4096) return reject(Error('image_output_limit'))
        resolve(png)
      })
      child.stdin.end(bytes)
    })
  } finally { await rm(cwd, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }).catch(() => {}) }
}

function receipt(row) {
  const bytes = row.image && Buffer.from(row.image)
  return response({ requestId: row.request_id, outcome: row.outcome, retainedOutputs: bytes ? [row.request_id] : [], automaticRetry: false }, bytes)
}

async function updateImageSettings(state, input, actor) {
  if (state.changing) fail('image_settings_busy')
  if (input) {
    const revision = ++state.generation
    state.grant = null
    if (input.action === 'authorize') {
      const profile = state.get()
      if (!await state.keychain.has(tokenName) || revision !== state.generation || state.changing || state.closed) fail('image_credentials_missing')
      if (!profile || profile.endpoint !== input.endpoint || profile.model !== input.model || !input.prompt?.trim() || input.prompt.length > 4000 || !input.caseId || !input.threadId) fail('image_review_required')
      state.grant = { actor, hash: sha256Hex(input.prompt), threadId: input.threadId, caseId: input.caseId, expires: Date.now() + 120000 }
    } else if (input.action === 'save' || input.action === 'clear') {
      state.changing = true
      try {
        if (input.action === 'clear') { state.db.exec('DELETE FROM provider'); await state.keychain.delete(tokenName) }
        else {
          if (typeof input.endpoint !== 'string' || typeof input.model !== 'string' || typeof input.token !== 'string') fail('image_configuration_invalid')
          let url
          try { url = new URL(input.endpoint) } catch { fail('image_configuration_invalid') }
          if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search || !url.pathname.endsWith('/images/generations') || !input.model?.trim() || !input.token?.trim()) fail('image_configuration_invalid')
          state.db.exec('DELETE FROM provider')
          await state.keychain.set(tokenName, input.token.trim())
          state.db.prepare('INSERT INTO provider VALUES (1,?,?)').run(url.href, input.model.trim())
        }
      } finally { state.changing = false }
    } else if (input.action !== 'revoke') fail('image_action_invalid')
  }
  return { ...state.get(), configured: !!state.get() && await state.keychain.has(tokenName), approved: !!state.grant && state.grant.expires > Date.now() }
}

async function generateImageJob(state, scope, args, signal, authorize) {
  const { key, actor, caseId, threadId } = scope
  const { requestId, prompt } = args
  if (typeof requestId !== 'string' || !/^[\w-]{1,128}$/.test(requestId)) fail('image_request_id_required')
  const previous = state.db.prepare('SELECT * FROM outputs WHERE scope=? AND request_id=?').get(key, requestId)
  if (previous) {
    signal.throwIfAborted()
    if (prompt && sha256Hex(prompt) !== previous.prompt_hash) fail('image_request_conflict')
    return receipt(previous)
  }
  const token = state.grant, profile = state.get()
  if (!profile || !token || !prompt || token.hash !== sha256Hex(prompt) || token.actor !== actor || token.caseId !== caseId || token.threadId !== threadId || token.expires <= Date.now()) fail('image_review_required', 403)
  if (state.changing) fail('image_settings_busy')
  const apiKey = await state.keychain.get(tokenName)
  if (!apiKey) fail('image_credentials_missing')
  await authorize()
  await state.assertOutbound(new URL(profile.endpoint).hostname)
  signal.throwIfAborted()
  if (state.closed || token !== state.grant || token.expires <= Date.now()) fail('image_review_expired', 403)
  state.grant = null
  state.db.prepare("INSERT INTO outputs VALUES (?,?,?,'sending',NULL)").run(key, requestId, token.hash)
  const deadline = AbortSignal.timeout(state.timeoutMs), stop = new AbortController()
  state.controllers.add(stop)
  const combined = AbortSignal.any([deadline, signal, stop.signal])
  let outcome = 'unknown', bytes = null, reason
  try {
    const res = await state.send(profile.endpoint, {
      method: 'POST', signal: combined, redirect: 'error',
      headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json', 'x-client-request-id': requestId },
      body: JSON.stringify({ model: profile.model, prompt, n: 1 }),
    })
    if (res.ok) {
      const data = (await res.json()).data?.[0]?.b64_json
      if (typeof data === 'string') {
        const result = await transformImage(Buffer.from(data, 'base64'), {}, combined)
        await authorize(); combined.throwIfAborted()
        bytes = result; outcome = 'completed'
      }
    } else if (res.status >= 400 && res.status < 500 && res.status !== 408) outcome = 'failed'
  } catch {
    reason = deadline.aborted ? 'image_generation_timeout' : combined.aborted ? 'image_generation_cancelled' : 'image_generation_result_unknown'
  } finally {
    state.controllers.delete(stop)
    state.db.prepare('UPDATE outputs SET outcome=?,image=? WHERE scope=? AND request_id=?').run(outcome, bytes, key, requestId)
    if (state.closed && !state.controllers.size) state.db.close()
  }
  return response({ requestId, outcome, reason, automaticRetry: false, retainedOutputs: bytes ? [requestId] : [] }, bytes)
}

export function createImageJobs({ dataDir, keychain, assertOutbound, send = guardedFetch, timeoutMs = 90000 }) {
  const db = new DatabaseSync(join(dataDir, 'image-jobs.sqlite'))
  db.exec("CREATE TABLE IF NOT EXISTS outputs (scope TEXT,request_id TEXT,prompt_hash TEXT,outcome TEXT,image BLOB,PRIMARY KEY(scope,request_id));UPDATE outputs SET outcome='unknown' WHERE outcome='sending';CREATE TABLE IF NOT EXISTS provider (id INTEGER PRIMARY KEY, endpoint TEXT, model TEXT)")
  const state = {
    db, keychain, assertOutbound, send, timeoutMs,
    get: () => db.prepare('SELECT endpoint,model FROM provider WHERE id=1').get(),
    grant: null, changing: false, generation: 0, controllers: new Set(), closed: false,
  }
  return {
    settings: (input, actor) => updateImageSettings(state, input, actor),
    list: key => db.prepare('SELECT request_id AS requestId,outcome FROM outputs WHERE scope=?').all(key),
    generate: (scope, args, signal, authorize) => generateImageJob(state, scope, args, signal, authorize),
    close() { state.closed = true; state.grant = null; for (const stop of state.controllers) stop.abort(); if (!state.controllers.size) db.close() },
  }
}

async function runImageToolAction({ ctx, jobs, materials, media }, action, args, exec) {
  const headers = new Headers(ctx.connection.requestHeaders()), signal = exec.signal
  const identify = async () => {
    if (!exec.turnId) fail('image_turn_required')
    const actor = await media.owner(new Request('http://127.0.0.1/', { headers })) || 'local-owner'
    const scope = await materials.scope(exec.threadId, headers, signal, exec.turnId)
    return { ...scope, actor, key: JSON.stringify([actor, scope.caseId, exec.threadId]) }
  }
  const s = await identify()
  const authorize = async () => {
    if ((await identify()).key !== s.key) fail('image_scope_changed', 403)
    const result = await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check', { method: 'POST', signal, requestHeaders: headers, body: { caseId: s.caseId, resourceId: s.caseId, resourceType: 'case', action: 'export' } })
    if (!result.allowed || result.caseId !== s.caseId) fail('image_export_denied', 403)
  }
  if (action === 'generate') return jobs.generate(s, args, signal, authorize)
  const images = materials.list(s).selections.filter(i => i.kind === 'file' && /\.(png|jpg|jpeg|webp)$/i.test(i.sourceId))
  if (action === 'list') return response({ images: images.map(({ selectionId, sourceId, revision }) => ({ selectionId, sourceId, revision })), jobs: jobs.list(s.key) })
  if (!images.some(i => i.selectionId === args.selectionId)) fail('image_not_selected', 403)
  const file = await materials.resolveLocator(s, args.selectionId)
  if (!file.selection?.selected || file.state !== 'available' || !file.bytes) fail('image_source_changed', 409)
  const bytes = Buffer.from(file.bytes, 'base64')
  const verifyImage = async () => {
    const current = await identify()
    if (current.key !== s.key || !materials.list(current).selections.some(i => i.selectionId === args.selectionId)) fail('image_not_selected', 403)
    if ((await materials.resolveLocator(current, args.selectionId)).state !== 'available') fail('image_source_changed', 409)
  }
  const anchor = { selectionId: args.selectionId, revision: file.revision }
  if (action === 'chroma_key') {
    if (!args.color) fail('image_color_invalid')
    const result = await transformImage(bytes, args, signal)
    await verifyImage()
    return response({ ...anchor, mode: 'chroma_key' }, result)
  }
  const mode = args.mode || 'extract'
  if (mode === 'understand') {
    const result = await transformImage(bytes, {}, signal)
    await verifyImage()
    return response({ ...anchor, mode, state: 'visual_input', judgment: 'unverified' }, result)
  }
  if (!['extract', 'document'].includes(mode)) fail('image_mode_invalid')
  const dir = await mkdtemp(join(tmpdir(), 'juscite-read-'))
  try {
    const source = join(dir, 'source' + file.selection.sourceId.match(/\.[^.]+$/)[0])
    await writeFile(source, bytes)
    const { text = '' } = await runOcrWorker({ source }, { signal })
    await verifyImage()
    const offset = args.offset ?? 0
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length) fail('image_range')
    let end = Math.min(text.length, offset + 8000)
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--
    return response({ ...anchor, mode, state: text ? 'ocr_only' : 'unread', text: text.slice(offset, end), total: text.length, next: end < text.length ? end : null, colorAndSelection: 'unknown', warning: '仅文字层，不能判断颜色及选中状态。' })
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }).catch(() => {}) }
}

export function registerImageTools(ctx, { defineTool, dataDir, materials, apiRoute, json, media }) {
  const jobs = createImageJobs({ dataDir, keychain: ctx.keychain, assertOutbound: host => ctx.connection.assertOutbound(host) })
  ctx.effect(() => () => jobs.close())
  apiRoute('/images/settings', ['GET', 'POST'], async request => {
    const actor = await media.owner(request) || 'local-owner'
    const input = request.method === 'POST' ? await request.json() : null
    if (input?.action === 'authorize') {
      const s = await materials.scope(input.threadId, request.headers, request.signal)
      if (s.caseId !== input.caseId) fail('image_scope_denied', 403)
    }
    return json(await jobs.settings(input, actor))
  })
  const str = { type: 'string' }, id = { ...str, required: true }
  const deps = { ctx, jobs, materials, media }
  for (const [action, description, parameters] of [
    ['list', '列出当前案件会话已选图片及生成请求的回执。', {}],
    ['read', '按 selectionId 读取所选图片。document/extract 仅分页转文字，不判断颜色或选择状态。understand 返回图片，须经支持图像的模型核对。', { selectionId: id, mode: str, offset: { type: 'number' } }],
    ['chroma_key', '按 #RRGGBB 和 0-255 容差抠色，保留既有透明度，返回 PNG 副本。', { selectionId: id, color: id, tolerance: { type: 'number' } }],
    ['generate', '须在我的资料中核准本案本线程的完整提示词。requestId 固定；结果未知时只用原编号查询，禁止重发。', { requestId: id, prompt: str }],
  ]) ctx.tools.register(defineTool({ name: 'workspace_image_' + action, parameters, description, policy: 'on-request', execute: (args, exec) => runImageToolAction(deps, action, args, exec) }))
}
