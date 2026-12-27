/**
 * Shared helpers for contracts/nonlit/compliance domain modules:
 * IMMEDIATE transactions, revision checks, input parsers, and buffered JSON routes.
 */
import { NamedApiError, invalid } from '../shared.js'

export const revConflict = (message) => new NamedApiError('revision_conflict', message, 409)
export const notFound = (message) => new NamedApiError('not_found', message, 404)

export function runImmediate(db, write) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = write()
    db.exec('COMMIT')
    return value
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function checkRevision(
  row,
  expected,
  missingMsg = '修改须携带 expectedRevision 版本号',
  conflictMsg = '记录已被另一窗口修改，请刷新核对',
) {
  if (!Number.isSafeInteger(expected) || expected < 1) throw invalid(missingMsg)
  if (row.revision !== expected) throw revConflict(conflictMsg)
}

export const pickTexts = (input, keys, where) => Object.fromEntries(keys.map((key) => {
  const value = input?.[key]
  if (value !== undefined && value !== null && value !== '' && typeof value !== 'string') throw invalid(`${where}.${key} 须为文本`)
  return [key, (value ?? '').toString().trim()]
}))

export const patchTexts = (input, keys, where) => Object.fromEntries(keys.filter((key) => input?.[key] !== undefined).map((key) => {
  const value = input[key]
  if (value !== null && value !== '' && typeof value !== 'string') throw invalid(`${where}.${key} 须为文本`)
  return [key, (value ?? '').toString().trim()]
}))

export const jsonArrayField = (value, where) => {
  if (value === undefined || value === null || value === '') return []
  if (!Array.isArray(value)) throw invalid(`${where} 须为数组`)
  return value
}

export function createBufferedRoute(ctx, basePath, opts = {}) {
  const {
    jsonError = 'JSON请求格式错误',
    objectError = '请提供资料对象',
    abortMessage = null,
    isClosing = null,
    closingCode = 'service_closing',
    closingMessage = '服务正在退出',
    trackRequests = null,
    passHeaders = false,
    includeExtra = false,
    effectLabel = true,
    onError = null,
  } = opts
  return (path, methods, handler) => {
    const fullPath = `${basePath}${path}`
    const reg = () => ctx.connection.fetch.register({
      path: fullPath,
      methods: Array.isArray(methods) ? methods : [methods],
      requestBody: 'buffered',
      fetch(request) {
        const action = (async () => {
          try {
            if (isClosing?.()) throw new NamedApiError(closingCode, closingMessage, 503)
            if (abortMessage && request.signal?.aborted) throw invalid(abortMessage)
            let input
            if (request.method === 'POST') {
              try { input = await request.json() } catch (e) { if (e instanceof SyntaxError) throw invalid(jsonError); throw e }
              if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid(objectError)
            }
            const headers = passHeaders ? { ...(ctx.connection.requestHeaders?.() ?? {}) } : undefined
            const result = await handler(request, input, headers)
            if (result instanceof Response) return result
            return Response.json({ ok: true, ...result }, { headers: { 'cache-control': 'no-store' } })
          } catch (error) {
            if (onError) return onError(error)
            const extra = includeExtra ? (error.extra || {}) : {}
            return Response.json(
              { ok: false, code: error.code || 'internal_error', message: error.message, ...extra },
              { status: error.status || 500 },
            )
          }
        })()
        if (trackRequests) { trackRequests.add(action); action.finally(() => trackRequests.delete(action)) }
        return action
      },
    })
    return effectLabel ? ctx.effect(reg, `juscite-cases: ${fullPath}`) : ctx.effect(reg)
  }
}

export function createRawRoute(ctx, basePath, { queryOnGet = false } = {}) {
  return (path, methods, handler) => {
    const fullPath = `${basePath}${path}`
    return ctx.effect(() => ctx.connection.fetch.register({
      path: fullPath, methods: Array.isArray(methods) ? methods : [methods], requestBody: 'buffered',
      async fetch(request) {
        try {
          let input = {}
          if (request.method === 'POST') {
            try { input = await request.json() } catch (e) { if (e instanceof SyntaxError) throw invalid('JSON请求格式错误'); throw e }
            if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('请提供资料对象')
          } else if (queryOnGet) {
            input = Object.fromEntries(new URL(request.url).searchParams)
          }
          const result = await handler(request, input)
          return Response.json(result, { headers: { 'cache-control': 'no-store' } })
        } catch (error) {
          if (error instanceof NamedApiError) {
            return Response.json({ code: error.code || 'invalid_request', message: error.message, ...(error.extra ?? {}) }, { status: error.status || 400 })
          }
          return Response.json({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, { status: 500 })
        }
      },
    }), `juscite-cases: ${fullPath}`)
  }
}
