export function createCloudRouteRegistrar(ctx, basePath, authorize, formatError) {
  const actorFrom = async (request, write) => {
    const scope = await authorize(request, write)
    return { scope, principalId: request.headers.get('x-juscite-principal') || 'local' }
  }
  return (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `${basePath}/${path}`,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      const headers = { 'cache-control': 'no-store' }
      try {
        const url = new URL(request.url)
        if (request.headers.get('sec-fetch-site') === 'cross-site' ||
          (request.headers.has('origin') && request.headers.get('origin') !== url.origin)) {
          return Response.json({ error: 'origin_rejected' }, { status: 403, headers })
        }
        const write = request.method === 'POST'
        const actor = await actorFrom(request, write)
        const input = write ? await request.json() : Object.fromEntries(url.searchParams)
        return Response.json({ ok: true, data: await handler(input, actor, request.signal) }, { headers })
      } catch (error) {
        const { status, body } = formatError(error)
        return Response.json(body, { status, headers })
      }
    },
  }))
}
