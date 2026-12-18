import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mountDelivery } from './research-delivery.mjs'
import { createCaseMapService, fetchCaseMapUpdates, listCaseMap, openCaseMap, mapError, caseKey, verifyMapEntry } from './case-map.js'
import { compareCases, editMatrix, getMatrix, matrixMarkdown } from './case-comparison.js'

async function businessRequest(path, body, headers, signal) {
  const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw mapError('matrix_runtime_unavailable', '仅能通过本机业务接口', 503)
  const requestHeaders = { 'content-type': 'application/json' }
  const cookie = new Headers(headers).get('cookie')
  if (cookie) requestHeaders.cookie = cookie
  if (process.env.JUSCITE_RUNTIME_TOKEN) requestHeaders.authorization = 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN
  const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body), signal, redirect: 'error' })
  const result = await response.json()
  if (!response.ok) throw mapError(result.code || 'matrix_dependency_failed', result.message || result.error || '本机业务接口失败', response.status)
  return result
}

export function mountCaseMap(ctx, defineTool, { getTurnToolResults, configuredCaseSources } = {}) {
  const store = openCaseMap(process.env.JUSCITE_DATA_DIR)
  ctx.effect(() => () => store.close())
  const list = input => listCaseMap(store.read(), input)
  const configured = () => {
    let sources
    try { sources = JSON.parse(process.env.JUSCITE_CASE_MAP_SOURCES ?? '[]') } catch {
      throw mapError('case_map_configuration_invalid', '案例地图资料源配置不是合法 JSON', 503)
    }
    if (!Array.isArray(sources) || sources.some(source => typeof source?.id !== 'string' ||
      !/^[A-Za-z0-9._-]+$/.test(source.id) || ['__proto__', 'constructor', 'prototype'].includes(source.id) ||
      typeof source.url !== 'string') || new Set(sources.map(source => source.id)).size !== sources.length) {
      throw mapError('case_map_configuration_invalid', '案例地图资料源须配置不同的 id 和 URL', 503)
    }
    return sources
  }
  let network
  async function webNetwork() {
    if (network) return network
    try {
      network = await import('../workspace/web-network.mjs')
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error
      const staged = join(process.env.JUSCITE_DATA_DIR, 'dsh-plugins', 'staged')
      const workspace = readdirSync(staged).find(name => name.startsWith('juscite-dsh-workspace-'))
      if (!workspace) throw mapError('case_map_network_unavailable', '资料源需要工作区的受控网络出口', 503)
      network = await import(pathToFileURL(join(staged, workspace, 'web-network.mjs')).href)
    }
    return network
  }
  const refresh = (signal) => fetchCaseMapUpdates(store, { sources: configured(), signal, async load(source, cursor, signal) {
    const url = new URL(source.url)
    const runtimeOrigin = process.env.JUSCITE_RUNTIME_URL && new URL(process.env.JUSCITE_RUNTIME_URL).origin
    if (url.username || url.password || (url.protocol !== 'https:' && url.origin !== runtimeOrigin)) {
      throw mapError('case_map_source_invalid', '资料源须使用 HTTPS 或获授权本机回环', 403)
    }
    ctx.connection.assertOutbound(url.hostname)
    if (cursor != null) url.searchParams.set('after', String(cursor))
    const timeout = AbortSignal.timeout(15_000)
    const { guardedFetch } = await webNetwork()
    const response = await guardedFetch(url, { headers: { accept: 'application/json' }, redirect: 'error',
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout })
    if (!response.ok) throw mapError('case_map_source_http', `资料源 HTTP ${response.status}`, 502)
    return response.json()
  } })
  const readCase = async (id, headers, signal) => {
    const value = await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?' +
      new URLSearchParams({ id }), undefined, headers, signal)
    if (value.case?.id !== id) throw mapError('matrix_case_forbidden', '案卷权限校验未通过', 403)
  }
  const compare = async (input, headers, signal) => {
    if (typeof input.caseId !== 'string' || !input.caseId) throw mapError('matrix_input_invalid', '须提供案卷 id')
    await readCase(input.caseId, headers, signal)
    return compareCases(store, input, { modelText: ctx.modelText, signal,
      readFact: (anchor, signal) => businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/materials/source-page', anchor, headers, signal) })
  }
  const route = (path, method, fn) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-legal/case-map/' + path, methods: [method], requestBody: 'buffered',
    async fetch(request) {
      try {
        if ((path.startsWith('delivery/') || ['confirm','check-link'].includes(path)) && request.headers.get('origin')
            && request.headers.get('origin') !== new URL(request.url).origin)
          throw mapError('delivery_origin', '当前来源无权操作', 403)
        const input = method === 'GET' ? Object.fromEntries(new URL(request.url).searchParams) : await request.json()
        return Response.json(await fn(input, request))
      } catch (error) {
        return Response.json({ error: error.code ?? (error.name === 'AbortError' ? 'aborted' : 'case_map_failed'), message: error.message },
          { status: error.status ?? (error.name === 'AbortError' ? 499 : 500) })
      }
    },
  }))
  const savedMatrix = async (input, request) => {
    const matrix = getMatrix(store.read(), input.id, input.version == null ? undefined : Number(input.version))
    await readCase(matrix.caseId, request.headers, request.signal)
    if (matrix.status === 'matrix_stale') return matrix
    try {
      await Promise.all(matrix.factRefs.map(anchor => businessRequest(
        '/v1/dsh/plugin-api/api/juscite-workspace/materials/source-page',
        { ...anchor, caseId: matrix.caseId }, request.headers, request.signal)))
      return matrix
    } catch (error) {
      if (error.status !== 404 && error.status !== 409) throw error
      return { ...matrix, status: 'matrix_stale', staleReason: 'fact_source_changed' }
    }
  }
  const offline = async request => {
    try {
      const state = await businessRequest('/v1/juscite.airplane.gate/state', undefined, request.headers, request.signal)
      return state.enabled !== false
    } catch (error) {
      request.signal.throwIfAborted()
      return true
    }
  }
  const catalog = createCaseMapService({ db: store, async head(url, signal) {
    const { guardedFetch } = await webNetwork()
    ctx.connection.assertOutbound(url.hostname)
    try {
      const response = await guardedFetch(url, { method: 'HEAD', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) })
      return response.ok
    } catch (error) {
      signal.throwIfAborted()
      if (error.code === 'web_url_blocked') throw error
      return false
    }
  } })
  route('catalog', 'GET', input => catalog.list(input))
  route('confirm', 'POST', input => {
    if (input.confirm !== true) throw mapError('case_catalog_confirmation_required', '请明确确认本地核验')
    return catalog.confirm(input.id)
  })
  route('check-link', 'POST', async (input, request) => {
    if (input.confirm !== true || await offline(request)) throw mapError('case_catalog_offline', '离线或未授权，未请求外部链接', 403)
    return catalog.checkLink(input.id, request.signal)
  })
  ctx.effect(() => mountDelivery({ db: store, route, businessRequest, readCase, offline }))
  route('list', 'GET', list)
  route('refresh', 'POST', (_, request) => refresh(request.signal))
  route('compare', 'POST', (input, request) => compare(input, request.headers, request.signal))
  route('matrix', 'GET', savedMatrix)
  route('edit', 'POST', async (input, request) => {
    const checked = await savedMatrix(input, request)
    request.signal.throwIfAborted()
    const edited = editMatrix(store, input)
    return checked.staleReason ? { ...edited, status: 'matrix_stale', staleReason: checked.staleReason } : edited
  })
  route('export', 'POST', async (input, request) => {
    if (!Number.isSafeInteger(input.version)) throw mapError('matrix_version_required', '导出须指定已存矩阵版本')
    const matrix = await savedMatrix(input, request)
    const result = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/write/export', {
      content: matrixMarkdown(matrix), format: 'docx', revision: matrix.version,
    }, request.headers, request.signal)
    if (result.format !== 'docx' || !result.contentBase64 || result.source?.revision !== matrix.version) {
      throw mapError('matrix_export_failed', '文书导出未返回所选矩阵版本', 502)
    }
    return { ...result, matrixId: matrix.id, version: matrix.version, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
  })
  const tool = (name, description, parameters, execute, policy = 'on-request') =>
    ctx.tools.register(defineTool({ name, description, parameters, policy, execute }))
  tool('case_map_list', '浏览案例目录。境外资料仅供研究。', {
    region: { type: 'string' }, topic: { type: 'string' }, cursor: { type: 'number' },
  }, list, 'auto')
  tool('case_map_refresh', '手动刷新已授权的案例资料源，并保留每个来源最近的成功目录。', {}, (_, exec) => refresh(exec?.signal))
  tool('case_comparison_run', '按已选案例和案卷材料页生成比较矩阵。须确认同一载荷外发。', {
    caseId: { type: 'string', required: true }, model: { type: 'string', required: true },
    caseIds: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { sourceId: { type: 'string' }, itemId: { type: 'string' } } } },
    factRefs: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { document: { type: 'string' }, revision: { type: 'string' }, page: { type: 'integer' } } } },
    outboundApproved: { type: 'boolean', required: true },
    matrixId: { type: 'string' }, version: { type: 'integer' },
  }, () => { throw mapError('matrix_user_confirmation_required', '请在法律页确认本次材料范围和模型后发起比较', 403) })

  if (!getTurnToolResults || !configuredCaseSources) return
  tool('case_map_verify', '以本回合已授权案例详情工具的实际返回核对同源案号。', {
    sourceId: { type: 'string', required: true }, itemId: { type: 'string', required: true },
    callId: { type: 'string', required: true }, version: { type: 'integer', required: true },
  }, async (args, exec) => {
    const source = configured().find(source => source.id === args.sourceId)
    const results = await getTurnToolResults(exec?.threadId, exec?.turnId)
    const detail = results.find(result => result.callId === args.callId && result.toolName === 'yuandian_rh_case_details')
    const origin = detail && (await configuredCaseSources()).find(tool =>
      tool.toolId === detail.toolId && tool.toolName === detail.toolName && source?.detailServerId === tool.serverId)
    if (!origin) throw mapError('case_map_verification_unavailable', '当前回合缺少该来源的授权案例详情返回')
    return verifyMapEntry(store, caseKey(args.sourceId, args.itemId), args.version, detail.text,
      { connectorSlug: 'yuandian-case', toolName: origin.toolName, label: origin.label })
  })
}
