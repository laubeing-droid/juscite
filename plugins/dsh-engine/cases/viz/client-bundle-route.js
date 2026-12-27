import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const VIZ_CLIENT_BUNDLE_PATH = fileURLToPath(new URL('./client.js', import.meta.url))
let cachedVizClientBundle = null

/**
 * Registers the lazy G2 route GET /api/juscite-viz/client-bundle so the 8.14 MB
 * standalone viz client bundle stays out of cases-client.js and loads on demand.
 * @param {(suffix: string, methods: string[], handle: (req: Request) => Promise<unknown> | unknown) => void} route
 */
export function registerVizClientBundleRoute(route) {
  route('client-bundle', ['GET', 'HEAD'], async (request) => {
    if (cachedVizClientBundle === null) {
      if (!existsSync(VIZ_CLIENT_BUNDLE_PATH)) {
        return Response.json(
          { ok: false, message: '可视化客户端按需包缺失，请先构建后再打开案件可视化。' },
          { status: 503, headers: { 'cache-control': 'no-store' } },
        )
      }
      cachedVizClientBundle = await readFile(VIZ_CLIENT_BUNDLE_PATH, 'utf8')
    }
    return new Response(request.method === 'HEAD' ? null : cachedVizClientBundle, {
      status: 200,
      headers: {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'no-store',
      },
    })
  })
}
