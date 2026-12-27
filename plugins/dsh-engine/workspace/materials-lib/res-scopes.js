import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { ensureDirSync, err, fail, isLocalHost } from './mat-common.js'

const RESOURCE_SCOPES_FILE = 'resource-scopes.json'
const RESOURCE_SCOPES_MAX_ROOTS = 1

const scopeFail = (code, message, status = 400, extra = {}) => { throw Object.assign(fail(code, status, message), extra) }

function resourceScopeDirKey(dir, platform, resolvePath) {
  if (!dir) return ''
  const p = resolvePath(String(dir))
  return platform === 'win32' ? p.toLowerCase() : p
}

/** planRoots 单选语义：授权清单只可能是 0 或 1 根；目录被删/移走即失效。 */
export function planResourceRoots(roots, opts = {}) {
  const exists = typeof opts.exists === 'function' ? opts.exists : () => true
  const resolvePath = typeof opts.resolvePath === 'function' ? opts.resolvePath : p => p
  const platform = typeof opts.platform === 'string' ? opts.platform : process.platform
  const list = Array.isArray(roots) ? roots : []
  const dir = typeof list[0] === 'string' ? list[0].trim() : ''
  if (!dir || !resourceScopeDirKey(dir, platform, resolvePath) || !exists(dir)) return []
  return [{ path: resolvePath(dir) }]
}

async function runtimeBusyQuery(threadId) {
  const base = typeof process.env.JUSCITE_RUNTIME_URL === 'string' ? process.env.JUSCITE_RUNTIME_URL.trim().replace(/\/+$/, '') : ''
  if (!base) return null
  let url
  try { url = new URL(`/v1/threads/${encodeURIComponent(threadId)}`, base) } catch { return null }
  if (url.protocol !== 'http:' || !isLocalHost(url.hostname)) return null
  const token = typeof process.env.JUSCITE_RUNTIME_TOKEN === 'string' ? process.env.JUSCITE_RUNTIME_TOKEN.trim() : ''
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json', ...(token === '' ? {} : { authorization: `Bearer ${token}` }) },
      redirect: 'error', signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) return null
    const body = await response.json().catch(() => null)
    return body && typeof body === 'object' ? body : null
  } catch { return null }
}

function readScopeState(file) {
  let raw
  try { raw = readFileSync(file, 'utf8') } catch (error) {
    if (error && error.code === 'ENOENT') return { threads: {} }
    err('resource_scopes_unreadable', `授权范围文件不可读：${error instanceof Error ? error.message : String(error)}`, 500)
  }
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.threads !== 'object' || parsed.threads === null || Array.isArray(parsed.threads)) {
      err('resource_scopes_corrupt', '授权范围文件结构非法（需 {threads:{}}），拒绝启动以免旧绑定被静默清空', 500)
    }
    return parsed
  } catch (error) {
    if (error && error.code) throw error
    err('resource_scopes_corrupt', '授权范围文件损坏（JSON 解析失败），拒绝启动以免旧绑定被静默清空', 500)
  }
}

function writeScopeState(file, next) {
  const temporary = join(dirname(file), `.${basename(file)}.${process.pid}-${randomBytes(6).toString('hex')}.tmp`)
  writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 })
  try { renameSync(temporary, file) } catch (error) {
    try { rmSync(temporary, { force: true }) } catch { /* ignore */ }
    throw error
  }
}

function entryOf(state, threadId) {
  const entry = state.threads[threadId]
  if (!entry || typeof entry !== 'object') return null
  const revision = Number(entry.bindingRevision)
  const roots = Array.isArray(entry.roots) ? entry.roots.filter(r => typeof r === 'string') : []
  return { roots, bindingRevision: Number.isFinite(revision) && revision > 0 ? revision : 1 }
}

function scopeDto(ctx, threadId) {
  const entry = entryOf(ctx.state, threadId)
  if (!entry) {
    const defaults = typeof ctx.defaultRoots === 'function' ? ctx.defaultRoots(threadId) : []
    return { threadId, bound: false, default: true, roots: planResourceRoots(defaults), bindingRevision: 0 }
  }
  return { threadId, bound: true, default: false, roots: planResourceRoots(entry.roots, { exists: existsSync }), bindingRevision: entry.bindingRevision }
}

async function busyCheckScope(ctx, threadId) {
  if (typeof threadId !== 'string' || !threadId) err('resource_scope_invalid', '缺少 threadId')
  const query = typeof ctx.busyQuery === 'function' ? ctx.busyQuery : runtimeBusyQuery
  const fact = await query(threadId)
  if (!fact || typeof fact !== 'object' || typeof fact.busy !== 'boolean') {
    return { busy: true, running: 0, queued: 0, authoritative: false, reason: 'thread_busy_unknown' }
  }
  return { busy: fact.busy === true, running: Number(fact.running) || 0, queued: Number(fact.queued) || 0, authoritative: true }
}

function requireScopeRoots(roots) {
  if (!Array.isArray(roots)) err('resource_scope_invalid', 'roots 必须是数组')
  if (roots.length > RESOURCE_SCOPES_MAX_ROOTS) err('resource_scope_invalid', `授权范围单选：至多 ${RESOURCE_SCOPES_MAX_ROOTS} 个根（换=换范围，不并集）`)
  const cleaned = roots.map(r => String(r ?? '').trim()).filter(Boolean)
  for (const root of cleaned) if (!existsSync(root)) err('resource_scope_path_missing', `绑定的根不存在：${root}`, 422)
  return cleaned
}

async function changeScope(ctx, threadId, nextRoots, expectedRevision, options = {}) {
  if (typeof threadId !== 'string' || !threadId) err('resource_scope_invalid', '缺少 threadId')
  if (!['picker', 'settings', 'hint'].includes(options.via)) {
    err('workspace_scope_expansion_denied', '授权范围变更只接受用户明确动作（picker/settings/hint），模型参数请求一律拒绝', 403)
  }
  const fact = await busyCheckScope(ctx, threadId)
  if (fact.busy) scopeFail('turn_in_progress', `该会话正在运行中（running=${fact.running} queued=${fact.queued}），授权范围变更已拒绝；请先停止当前回复`, 409, { busy: fact })
  const next = nextRoots === null ? [] : requireScopeRoots(nextRoots)
  const currentRevision = entryOf(ctx.state, threadId)?.bindingRevision ?? 0
  if (expectedRevision !== undefined && expectedRevision !== null && Number(expectedRevision) !== currentRevision) {
    scopeFail('resource_scope_revision_conflict', '授权范围已被他人更新，请刷新后重试', 409, { bindingRevision: currentRevision })
  }
  if (next.length === 0) delete ctx.state.threads[threadId]
  else ctx.state.threads[threadId] = { roots: next, bindingRevision: currentRevision + 1 }
  writeScopeState(ctx.file, ctx.state)
  return scopeDto(ctx, threadId)
}

/** 线程授权单选单元（A0576）。 */
export function createResourceScopes({ dataDir, busyQuery, defaultRoots } = {}) {
  if (typeof dataDir !== 'string' || !dataDir) err('resource_scopes_storage_unavailable', '资源目录尚未配置', 503)
  const file = join(dataDir, RESOURCE_SCOPES_FILE)
  ensureDirSync(dirname(file))
  const ctx = { file, busyQuery, defaultRoots, state: readScopeState(file) }
  return {
    busyCheck: threadId => busyCheckScope(ctx, threadId),
    bindThreadScope: (threadId, roots, expectedRevision, options = {}) => changeScope(ctx, threadId, roots, expectedRevision, options),
    unbindThreadScope: (threadId, expectedRevision, options = {}) => changeScope(ctx, threadId, null, expectedRevision, options),
    resolve(threadId) {
      if (typeof threadId !== 'string' || !threadId) err('resource_scope_invalid', '缺少 threadId')
      return scopeDto(ctx, threadId)
    },
  }
}

/** 把线程授权单选路由挂到 workspace apiRoute 上（P11-W51 四条同源路由）。 */
export function mountResourceScopeRoutes({ apiRoute, json, scopes }) {
  const respond = fn => async request => {
    try { return json(await fn(request)) } catch (error) {
      return json({
        ok: false, code: error.code || 'resource_scope_error', error: error.message,
        ...(error.busy ? { busy: error.busy } : {}),
        ...(error.bindingRevision !== undefined ? { bindingRevision: error.bindingRevision } : {}),
      }, Number(error.status) || 400)
    }
  }
  const threadIdOf = request => new URL(request.url).searchParams.get('threadId') ?? ''
  apiRoute('/resource-scopes', ['GET', 'HEAD'], respond(async req => {
    const threadId = threadIdOf(req)
    if (!threadId) err('resource_scope_invalid', '缺少 threadId')
    return { ok: true, scope: scopes.resolve(threadId), busy: await scopes.busyCheck(threadId) }
  }))
  apiRoute('/resource-scopes/bind', ['POST'], respond(async req => {
    const body = await req.json() ?? {}
    return { ok: true, scope: await scopes.bindThreadScope(body.threadId, body.roots, body.expectedRevision, { via: body.via }) }
  }))
  apiRoute('/resource-scopes/unbind', ['POST'], respond(async req => {
    const body = await req.json() ?? {}
    return { ok: true, scope: await scopes.unbindThreadScope(body.threadId, body.expectedRevision, { via: body.via }) }
  }))
  apiRoute('/resource-scopes/busy', ['GET', 'HEAD'], respond(async req => {
    const threadId = threadIdOf(req)
    if (!threadId) err('resource_scope_invalid', '缺少 threadId')
    return { ok: true, threadId, ...(await scopes.busyCheck(threadId)) }
  }))
}
