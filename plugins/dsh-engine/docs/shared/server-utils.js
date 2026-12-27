// Shared Node server helpers for plugins/dsh-engine/docs.
import { randomUUID } from 'node:crypto'
import { DOCS_API_PREFIX } from './constants.js'
import { errorResp, jsonResp } from './utils.js'

export const newId = (prefix) => (prefix ? `${prefix}-${randomUUID()}` : randomUUID())

export function registerRoute(ctx, path, methods, handler, opts = {}) {
  const fullPath = path.startsWith('/') ? `${DOCS_API_PREFIX}${path}` : path
  return ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: fullPath,
        methods,
        ...(opts.requestBody ? { requestBody: opts.requestBody } : {}),
        async fetch(request, meta) {
          try {
            const res = await handler(request, meta)
            return res instanceof Response ? res : jsonResp(res)
          } catch (err) {
            return errorResp(err, opts.fallbackStatus ?? 400)
          }
        },
      }),
    `juscite-docs: ${fullPath}`,
  )
}

export function registerRouteTable(ctx, routes) {
  for (const [path, methods, handler, opts] of routes) {
    registerRoute(ctx, path, methods, handler, opts)
  }
}
