import { NamedApiError, jsonResponse } from '../shared.js'

export function runImmediate(db, fn) {
  if (db.isTransaction) return fn()
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    try { if (db.isTransaction) db.exec('ROLLBACK') } catch {}
    throw error
  }
}

export async function readJsonOrEmpty(req) {
  const raw = await req.text()
  return raw.trim() ? JSON.parse(raw) : {}
}

export async function readOptionalJsonBody(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined
  const text = await req.text()
  if (text === '') return undefined
  try { return JSON.parse(text) } catch { throw new NamedApiError('validation_error', 'request body must be valid JSON', 400) }
}

export function makeBufferedRouter(ctx, prefix) {
  return (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `${prefix}${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return jsonResponse(await handler(request))
      } catch (error) {
        if (error instanceof NamedApiError) return jsonResponse({ code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
        if (error instanceof SyntaxError) return jsonResponse({ code: 'invalid_json', message: error.message }, 400)
        return jsonResponse({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-cases: ${prefix}${path}`)
}

export function makeAccessRouter(ctx, registry, prefix = '/api/juscite-cases') {
  return (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `${prefix}${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        const result = registry.access?.route ? await registry.access.route(path, request, () => handler(request)) : await handler(request)
        return jsonResponse(result)
      } catch (error) {
        if (error instanceof NamedApiError) return jsonResponse({ code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
        return jsonResponse({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-cases: ${prefix}${path}`)
}
