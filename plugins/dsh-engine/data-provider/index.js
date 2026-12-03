/**
 * Juscite data provider — Host half (#122 步6，验收⑤).
 *
 * 案件/日程读面的**提供方插件**：把 runtime 既有读路由聚合为标准同源 HTTP 读面，
 * 消费方经标准接口调用（/v1/dsh/plugin-api/api/juscite-data-provider/* 分派行，
 * 步3 已接线；任何带凭据的 HTTP 客户端同一面）。
 *
 * 数据源 = **回环读既有读路由**（不开 runtime 数据后门的正面实现）：
 *   【#124 案件域搬迁批1b（2026-11-25）：cases 四读路由上游改 cases DSH 插件
 *   承接面（/api/juscite-cases/* 经 plugin-api 分派行）——原 runtime
 *   /v1/juscite.cases.registry/* 行随搬迁退役；响应形状零变。】
 *
 *   GET /v1/dsh/plugin-api/api/juscite-cases/cases            案件列表 {cases, count}
 *   GET /v1/dsh/plugin-api/api/juscite-cases/cases/search?q=  案件搜索 {cases, count, q}
 *   GET /v1/dsh/plugin-api/api/juscite-cases/cases/get?id=    单案
 *   GET /v1/dsh/plugin-api/api/juscite-cases/manifest?caseId= 准入 manifest（#114 追加读面）
 *   GET /v1/dsh/plugin-api/api/juscite-schedule-links/events?limit=  日程事件 {events, count}
 *     【日程待办域搬迁（2026-11-25）：schedule 上游改 schedule-links DSH 插件
 *     承接面（board.js /events 双面，经 plugin-api 分派行）——原 runtime
 *     /v1/juscite.schedule.board/events 行随搬迁退役；响应形状零变。】
 *   GET /v1/juscite.law.library/effectivity                   效力判定（#114 追加读面）
 *
 * 回环 = 本进程 127.0.0.1 HTTP（airplane-gate.ts「loopback 127.0.0.1 本机自进程，
 * 不出网，不过闸」既有归类；tools/runtime-face.ts 的 RUNTIME_URL 同款先例）。
 * 地址/凭据经 serve-entry 注入的进程环境取（#122 步6 具名接线）：
 *
 *   JUSCITE_RUNTIME_URL    http://127.0.0.1:<port>（serve-entry 挂载前注入）
 *   JUSCITE_RUNTIME_TOKEN  Bearer 凭据（spawn 环境在场即用；--insecure 态不设不需）
 *
 * 两者皆缺 = 具名 503（不冒充空数据）。鉴权语义与 runtime /v1 面一致：
 * insecure 态免凭据，token 态 Bearer（http-server.ts isAuthorized）。
 *
 * 提供方 HTTP API（G2 connection exact 表，只读 GET/HEAD）：
 *
 *   GET /api/juscite-data-provider/state     → { ok, runtime, providers }
 *   GET /api/juscite-data-provider/cases     → { ok, source, cases, count }
 *       ?limit=N 列表 / ?q=搜索 / ?id=单案（三者互斥，id 优先）
 *   GET /api/juscite-data-provider/schedule  → { ok, source, events, count }
 *       ?limit=N 列表 / ?date=YYYY-MM-DD 按 start 日期过滤（本地过滤）
 *   GET /api/juscite-data-provider/manifest  → { ok, source, manifest }
 *       ?caseId= 案件准入 manifest（#114 本票追加读面；无在案 manifest=上游
 *       404 原样透传，不冒充空 manifest）
 *   GET /api/juscite-data-provider/law       → { ok, source, effectivity }
 *       ?wjbs=&as_of=YYYYMMDD 效力判定（#114 本票追加读面；fail-closed 语义
 *       在上游：镜像未命中=found:false 具名缺口）
 *
 * 维度注记（诚实形态）：runtime 日程事件无案件关联字段（cases-registry 模块
 * 头注「schedule 域仍无 caseId 维度」），本读面不冒充 caseId 过滤——案件↔日程
 * 的关联域 = @juscite/dsh-schedule-links（links/reminders 自有库），聚合不在
 * 本件范围。
 *
 * 只读纪律：本包零存储、零写路由；上游读路由的写面（POST/PATCH/DELETE）不桥接。
 *
 * @module @juscite/dsh-data-provider
 */

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-data-provider'

/** The authenticated API channel (G2). No model tools: the catalog stays at the
 * 步4 baseline (41 juscite-dsh records) - the read face is for plugin/IPC
 * consumers, not the model. */
export const inject = ['connection']

// #124 案件域搬迁批1b：cases 上游=插件承接面（经 plugin-api 分派行；形状零变）。
const CASES_SOURCE = '/v1/dsh/plugin-api/api/juscite-cases'
// 日程待办域搬迁（2026-11-25）：schedule 上游=schedule-links 插件承接面 board.js
// /events 双面（经 plugin-api 分派行；形状零变；原 runtime 读路由已退役）。
const SCHEDULE_SOURCE = '/v1/dsh/plugin-api/api/juscite-schedule-links'
// #114 本票追加读面（butler 消费方巡检三规则所需；同 loopbackRead 既有模式）。
const MANIFEST_SOURCE = '/v1/dsh/plugin-api/api/juscite-cases/manifest?caseId='
const LAW_SOURCE = '/v1/juscite.law.library/effectivity'
const PATENTS_SOURCE = '/v1/dsh/plugin-api/api/juscite-patent/search'

/** Build an Error carrying the HTTP status the route wrapper should answer with. */
function providerError(message, status = 400) {
  const error = new Error(message)
  error.dataProviderStatus = status
  return error
}

function str(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback
}

/** Resolve the runtime loopback base URL (config > env); '' when unconfigured.
 * Resolved per request: serve-entry injects JUSCITE_RUNTIME_URL in the listen
 * callback (actual bound port), which completes AFTER plugin mount — the
 * existing assembly order — so apply-time caching would latch ''. */
function resolveRuntimeBase(config) {
  if (typeof config?.baseUrl === 'string' && config.baseUrl.trim() !== '') {
    return config.baseUrl.trim().replace(/\/+$/, '')
  }
  const fromEnv = str(process.env.JUSCITE_RUNTIME_URL)
  return fromEnv === '' ? '' : fromEnv.replace(/\/+$/, '')
}

/**
 * One loopback read of a runtime /v1 route. Throws a named providerError with
 * the upstream status on non-2xx; returns the parsed JSON body.
 * @param {string} base - runtime base URL ('' = unconfigured → 503).
 * @param {string} path - route path with query string.
 * @returns {Promise<unknown>}
 */
async function loopbackRead(base, path, requestHeaders = {}) {
  if (base === '') {
    throw providerError('runtime 回环地址不可用：JUSCITE_RUNTIME_URL 未设置（serve-entry 注入面缺失）', 503)
  }
  const target = new URL(base + path)
  if (target.protocol !== 'http:' || target.username || target.password || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) {
    throw providerError('runtime 回环只允许本机 HTTP，未发送账户凭据', 403)
  }
  const token = str(process.env.JUSCITE_RUNTIME_TOKEN)
  let res
  try {
    res = await fetch(target, {
      headers: {
        accept: 'application/json',
        ...(requestHeaders.cookie ? { cookie: requestHeaders.cookie } : {}),
        ...(token === '' ? {} : { authorization: `Bearer ${token}` }),
      },
      signal: AbortSignal.timeout(20_000),
      redirect: 'error',
    })
  } catch (error) {
    throw providerError(`runtime 回环读失败 ${path}: ${error instanceof Error ? error.message : String(error)}`, 502)
  }
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    const message = body && typeof body === 'object' && typeof body.message === 'string'
      ? body.message
      : ''
    throw providerError(`runtime 读路由 ${path} -> HTTP ${res.status}${message === '' ? '' : `: ${message}`}`, res.status)
  }
  return body
}

/** GET/HEAD-only JSON responder. */
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

/** Positive bounded integer from a query value; undefined when absent. */
function limitParam(url) {
  const raw = url.searchParams.get('limit')
  if (raw === null || raw.trim() === '') return undefined
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 1) throw providerError('limit 必须是正整数', 400)
  return Math.min(Math.floor(n), 1000)
}

/** Events whose start falls on `date` (YYYY-MM-DD, local prefix match on ISO). */
function filterEventsByDate(events, date) {
  return events.filter((event) => str(event?.start).slice(0, 10) === date)
}

/** Home is a read model of the existing owners, never a statistics snapshot ledger. */
export async function dashboardProjection(readOwner,now=new Date()) {
  const asOf=now.toLocaleDateString('sv-SE'),fromMonth=new Date(Date.UTC(now.getFullYear(),now.getMonth()-5,1)).toISOString().slice(0,7)
  const paths={caseMeta:'/v1/dsh/plugin-api/api/juscite-cases/workbench/meta',cases:'/v1/dsh/plugin-api/api/juscite-cases/dashboard-summary?'+new URLSearchParams({asOf,fromMonth}),tasks:'/v1/dsh/plugin-api/api/juscite-butler/tasks/dashboard',schedule:'/v1/dsh/plugin-api/api/juscite-schedule-links/dashboard',finance:'/v1/dsh/plugin-api/api/juscite-calc/revenue',rates:'/v1/dsh/plugin-api/api/juscite-calc/rates',profile:'/v1/dsh/plugin-api/api/juscite-workspace/profile'}
  const results=await Promise.allSettled(Object.entries(paths).map(async([key,path])=>[key,await readOwner(path)])),sources={}
  for(let index=0;index<results.length;index++){
    const outcome=results[index],key=Object.keys(paths)[index]
    if(outcome.status==='fulfilled'&&outcome.value[1]?.ok!==false&&outcome.value[1]&&typeof outcome.value[1]==='object'){
      const value=outcome.value[1]
      sources[key]={state:'available',path:paths[key],data:key==='profile'?{name:value.profile?.name??'',firm:value.profile?.firm??''}:key==='rates'?{latest:value.latest??null,checked_on:value.checked_on,last_checked_on:value.last_checked_on,issuer_verification:value.issuer_verification}:value}
    }else{
      const status=outcome.status==='rejected'?outcome.reason?.dataProviderStatus:503
      sources[key]={state:status===401||status===403?'authorization_required':'unavailable',path:paths[key],data:null,reason:status===401||status===403?'请登录后刷新此来源':'此业务来源暂不可读取；未用零值替代'}
    }
  }
  return{ok:true,asOf,fromMonth,calculation:'live-owning-sources',sources,complete:Object.values(sources).every(row=>row.state==='available')}
}

/**
 * Register the data-provider plugin: the read-only provider HTTP API.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ baseUrl?: string }} [config] - optional runtime base URL override.
 */
export function apply(ctx, config) {
  /** Base is resolved lazily per request (see resolveRuntimeBase comment). */
  const base = () => resolveRuntimeBase(config)

  /**
   * Register one read-only JSON route on the shared API channel. The G2
   * dispatch path (步3 http-server 分派行) already applies the connection
   * requestRejection Host barrier before resolving this table - same posture
   * as the other pool packages.
   * @param {string} path - suffix below `/api/juscite-data-provider`.
   * @param {(request: Request) => Promise<Response>} handler - route body.
   */
  const apiRoute = (path, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-data-provider${path}`,
    methods: ['GET', 'HEAD'],
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return await handler(request)
      } catch (error) {
        const status = Number(error?.dataProviderStatus) || 400
        return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, status)
      }
    },
  }), `juscite-data-provider: /api/juscite-data-provider${path}`)

  apiRoute('/state', async () => {
    const runtimeBase = base()
    return json({
      ok: true,
      runtime: runtimeBase === '' ? 'missing' : 'configured',
      providers: { cases: CASES_SOURCE, schedule: SCHEDULE_SOURCE, manifest: MANIFEST_SOURCE, law: LAW_SOURCE, patents: PATENTS_SOURCE },
    })
  })

  apiRoute('/cases', async (request) => {
    const url = new URL(request.url)
    const id = str(url.searchParams.get('id'))
    const q = str(url.searchParams.get('q'))
    const limit = limitParam(url)
    if (id !== '') {
      const single = await loopbackRead(base(), `${CASES_SOURCE}/cases/get?id=${encodeURIComponent(id)}`, ctx.connection.requestHeaders?.() ?? {})
      return json({ ok: true, source: `${CASES_SOURCE}/cases/get?id=`, case: single })
    }
    if (q !== '') {
      const search = await loopbackRead(base(), `${CASES_SOURCE}/cases/search?q=${encodeURIComponent(q)}`, ctx.connection.requestHeaders?.() ?? {})
      return json({ ok: true, source: `${CASES_SOURCE}/cases/search`, ...search })
    }
    const query = limit === undefined ? '' : `?limit=${limit}`
    const list = await loopbackRead(base(), `${CASES_SOURCE}/cases${query}`, ctx.connection.requestHeaders?.() ?? {})
    return json({ ok: true, source: `${CASES_SOURCE}/cases`, ...list })
  })

  apiRoute('/schedule', async (request) => {
    const url = new URL(request.url)
    const limit = limitParam(url)
    const date = str(url.searchParams.get('date'))
    const query = limit === undefined ? '' : `?limit=${limit}`
    const list = await loopbackRead(base(), `${SCHEDULE_SOURCE}/events${query}`, ctx.connection.requestHeaders?.() ?? {})
    const events = Array.isArray(list?.events) ? list.events : []
    const filtered = date === '' ? events : filterEventsByDate(events, date)
    return json({
      ok: true,
      source: `${SCHEDULE_SOURCE}/events`,
      events: filtered,
      count: filtered.length,
      ...(date === '' ? {} : { date }),
    })
  })

  // #114 本票追加：案件准入 manifest 读面（无在案 manifest=上游 404 原样透传）。
  apiRoute('/manifest', async (request) => {
    const caseId = str(new URL(request.url).searchParams.get('caseId'))
    if (caseId === '') throw providerError('manifest 需要 caseId', 400)
    const manifest = await loopbackRead(base(), `${CASES_SOURCE}/manifest?caseId=${encodeURIComponent(caseId)}`, ctx.connection.requestHeaders?.() ?? {})
    return json({ ok: true, source: `${CASES_SOURCE}/manifest?caseId=`, manifest })
  })

  // #114 本票追加：法规效力判定读面（as_of 闭式校验在上游 requireAsOf；
  // 镜像未命中=上游 found:false 具名缺口，本面原样透传不加工）。
  apiRoute('/law', async (request) => {
    const url = new URL(request.url)
    const wjbs = str(url.searchParams.get('wjbs'))
    const asOf = str(url.searchParams.get('as_of'))
    if (wjbs === '' || asOf === '') throw providerError('law 需要 wjbs 与 as_of（YYYYMMDD）', 400)
    const effectivity = await loopbackRead(base(), `${LAW_SOURCE}?wjbs=${encodeURIComponent(wjbs)}&as_of=${encodeURIComponent(asOf)}`, ctx.connection.requestHeaders?.() ?? {})
    return json({ ok: true, source: LAW_SOURCE, effectivity })
  })
  apiRoute('/dashboard',async request=>{
    const requestHeaders={...(ctx.connection.requestHeaders?.()??{}),...(request.headers.get('cookie')?{cookie:request.headers.get('cookie')}:{})}
    return json(await dashboardProjection(path=>loopbackRead(base(),path,requestHeaders)))
  })
  apiRoute('/patents', async request => {
    const query = new URL(request.url).searchParams;
    const forwarded = new URLSearchParams();
    for (const key of ['q', 'field', 'page', 'pageSize']) if (query.has(key)) forwarded.set(key, query.get(key));
    const headers = { ...(ctx.connection.requestHeaders?.() ?? {}), ...(request.headers.get('cookie') ? { cookie: request.headers.get('cookie') } : {}) };
    return json(await loopbackRead(base(), PATENTS_SOURCE + '?' + forwarded.toString(), headers));
  })
}
