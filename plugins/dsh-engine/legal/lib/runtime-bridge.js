/** Shared runtime HTTP/MCP transport, legal search endpoint SSOT, and route helpers for legal mounts. */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { JSON_HEADERS, codedError } from './shared.js'

export const PKULAW_LAW_ENDPOINTS = Object.freeze(['pkulaw', 'pkulaw-law-agg', 'pkulaw-law-search', 'pkulaw-law-item-keyword'])

export function resolvePkulawEndpoints(env = process.env) {
  return typeof env.JUSCITE_PKULAW_ENDPOINTS === 'string' && env.JUSCITE_PKULAW_ENDPOINTS.trim() !== ''
    ? env.JUSCITE_PKULAW_ENDPOINTS.split(/[,，]/).map((id) => id.trim()).filter(Boolean)
    : [...PKULAW_LAW_ENDPOINTS]
}

const pythonLauncherCache = new Map()
export function resolveOfficePythonLauncher(baseDir, { checkModule } = {}) {
  const key = `${baseDir}|${checkModule ?? ''}`
  if (pythonLauncherCache.has(key)) return pythonLauncherCache.get(key)
  const candidates = [], supplied = process.env.JUSCITE_OFFICE_PYTHON
  if (supplied && existsSync(supplied)) candidates.push({ command: supplied, prefix: supplied.toLowerCase().endsWith('py') ? ['-3'] : [] })
  for (let dir = baseDir, level = 0; level < 9; level++) {
    const managed = join(dir, 'packaging', 'assets-src', 'office-runtime', 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
    if (existsSync(managed)) candidates.push({ command: managed, prefix: [] })
    if (dirname(dir) === dir) break
    dir = dirname(dir)
  }
  candidates.push(process.platform === 'win32' ? { command: 'py', prefix: ['-3'] } : { command: 'python3', prefix: [] })
  let chosen = candidates[0]
  if (checkModule) {
    for (const c of candidates) {
      try { if (spawnSync(c.command, [...c.prefix, '-c', `import ${checkModule}`], { windowsHide: true, encoding: 'utf8', timeout: 20_000 }).status === 0) { chosen = c; break } } catch { /* next */ }
    }
  }
  pythonLauncherCache.set(key, chosen)
  return chosen
}

export const lawError = (code, message, status = 400) => codedError(message, code, status)

export const requestHeadersSafe = (ctx) => {
  try { return ctx.connection.requestHeaders?.() ?? {} } catch { return {} }
}

export async function mirrorRequest(path, requestHeaders, { body, signal } = {}) {
  if (!process.env.JUSCITE_RUNTIME_URL) throw lawError('law_runtime_unreachable', '本机法规接口未接通', 503)
  const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw lawError('law_runtime_unreachable', '法规请求仅允许本机127.0.0.1', 503)
  const headers = {}, cookie = new Headers(requestHeaders).get('cookie')
  if (cookie) headers.cookie = cookie
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal, redirect: 'error' })
  const result = await response.json()
  if (!response.ok) {
    throw lawError(result.code || (body !== undefined && typeof result.error === 'string' ? result.error : 'law_runtime_unreachable'), result.message || (typeof result.error === 'string' ? result.error : result.error?.message) || `法规接口 HTTP ${response.status}`, response.status)
  }
  return result
}

export async function resolveMirror(requestHeaders, signal) {
  const snap = await mirrorRequest('/v1/juscite.law.library/mirror', requestHeaders, { signal })
  if (!snap?.root || !snap.complete) throw lawError('law_mirror_unavailable', '法规镜像未安装或不完整（lccc 唯一镜像入口；请在法律页检查安装状态）', 503)
  return snap
}

export async function listCatalogTools(requestHeaders) {
  const catalog = await mirrorRequest('/v1/runtime/mcp/catalog', requestHeaders)
  return Array.isArray(catalog?.tools) ? catalog.tools : []
}

export async function listEndpointTools(endpointId, requestHeaders) {
  return (await listCatalogTools(requestHeaders)).filter((t) => t.serverId === endpointId && t.transport !== 'plugin').map((t) => ({ name: t.toolName, toolId: t.toolId }))
}

export async function mcpCall(toolId, args, { threadId, turnId, requestHeaders, signal, unauthorizedAsCode = false } = {}) {
  if (!process.env.JUSCITE_RUNTIME_URL) throw lawError('law_external_unavailable', '外部法源运输未接通（本机 runtime 接口未配置）', 503)
  if (!threadId) throw lawError('law_external_unavailable', '外部法源调用缺线程上下文（threadId），具名拒绝', 503)
  const url = new URL('/v1/runtime/mcp/call', process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw lawError('law_external_unavailable', '外部法源请求仅允许本机127.0.0.1', 503)
  const headers = { 'content-type': 'application/json' }, cookie = new Headers(requestHeaders).get('cookie')
  if (cookie) headers.cookie = cookie
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  const payload = turnId !== undefined ? { toolId, threadId, turnId, arguments: args ?? {} } : { toolId, threadId, arguments: args ?? {} }
  const response = await fetch(url, { method: 'POST', headers, signal: signal ?? undefined, redirect: 'error', body: JSON.stringify(payload) })
  if (unauthorizedAsCode && (response.status === 401 || response.status === 403)) throw lawError('MCP_UNAUTHORIZED', '授权已失效，需要重新授权', response.status)
  const result = await response.json()
  if (!response.ok) throw lawError(result.code || 'law_external_unavailable', typeof result.error === 'string' ? result.error : result.error?.message || result.message || `外部法源 HTTP ${response.status}`, response.status)
  return result
}

export async function resolveWorkspaceModule(dataDir, filename, errCode, errMsg) {
  try { return await import(`../../workspace/${filename}`) } catch { /* staged fallback */ }
  const stagedRoot = join(dataDir, 'dsh-plugins', 'staged')
  let entries = []
  try { entries = readdirSync(stagedRoot) } catch { /* no staged dir */ }
  for (const name of entries.filter((n) => n.startsWith('juscite-dsh-workspace-') && existsSync(join(stagedRoot, n, filename))).sort()) {
    try { return await import(pathToFileURL(join(stagedRoot, name, filename)).href) } catch { /* try next */ }
  }
  throw lawError(errCode, errMsg, 503)
}

export function loadJsonArray(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(parsed)) throw new Error('not-array')
    return parsed
  } catch { return [] }
}

export function saveJsonArray(file, rows) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(rows), 'utf8')
}

export function registerJsonRoute(ctx, path, methods, handler, fallbackCode) {
  ctx.effect(() => ctx.connection.fetch.register({
    path, methods, requestBody: 'buffered',
    fetch: async request => {
      let status = 200, value
      try { value = { ok: true, ...(await handler(request)) } }
      catch (error) { status = error.status || 500; value = { ok: false, error: error.code || fallbackCode, message: error.message } }
      return new Response(request.method === 'HEAD' ? null : JSON.stringify(value), { status, headers: JSON_HEADERS })
    },
  }), `juscite-legal: ${path}`)
}

export function registerReadRoute(ctx, path, read, fallbackCode) {
  ctx.effect(() => ctx.connection.fetch.register({
    path, methods: ['GET', 'HEAD'], requestBody: 'buffered',
    fetch: async request => {
      let status = 200, value
      try { value = read(new URL(request.url).searchParams) }
      catch (error) { status = error.status || 500; value = { ok: false, error: error.code || fallbackCode, message: error.message } }
      return new Response(request.method === 'HEAD' ? null : JSON.stringify(value), { status, headers: JSON_HEADERS })
    },
  }), `juscite-legal: ${path}`)
}
