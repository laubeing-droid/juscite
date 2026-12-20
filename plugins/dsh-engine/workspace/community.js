/** P01-W05（A0589）社区页（P 帮助叶子）。
 *
 * 来源：juscite-channel-261205-v0.4.2 source/dist-electron/main.js community:get（第
 * 163503 登记口径；12 秒取消/图片 MIME 白名单/5MB 上限/同 origin 取图流程）。
 * 来源无许可文件（未授予复制权，按业主 2026-12-08 照搬决定；不标宽许可）。
 *
 * 适配（照施工单）：绝不复制 OPS_BASE/竞品群二维码——URL 只读现 P 配置
 * community.url，无配置返回 {enabled:false} 且 0 远程请求；取图走注入的
 * authorizeExternal/fetchExternal（registerVideo 注入款；出站闸+guardedFetch），
 * redirect:'error'（重定向不得跨配置 origin），流式读累计超 5MB 立即中止；
 * 只注册 GET /community，不加 R IPC。
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const COMMUNITY_TIMEOUT_MS = 12000
const IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp'])
const IMAGE_MAX_BYTES = 5 * 1024 * 1024
// P13-W113（K0294/C055）：按需帮助内容上限（≤2MiB、content-type 限 application/json）。
const CONTENT_MAX_BYTES = 2 * 1024 * 1024
const CONTENT_TIMEOUT_MS = 12000

const communityFail = (code, status = 502) => {
  const error = Error(code)
  error.code = code
  error.workspaceStatus = status
  return error
}

export function createCommunityService({ config, authorizeExternal, fetchExternal } = {}) {
  const shutdown = new AbortController()
  const configuredUrl = typeof config?.community?.url === 'string' ? config.community.url.trim() : ''
  let origin = null
  if (configuredUrl) {
    try {
      const target = new URL(configuredUrl)
      if (!['http:', 'https:'].includes(target.protocol)) throw Error()
      origin = target.origin
    } catch {
      throw communityFail('community_url_invalid', 400)
    }
  }
  return {
    /** GET /community：无配置 {enabled:false} 且不发任何远程请求。 */
    async get(request) {
      if (!origin) return { enabled: false }
      const timeout = AbortSignal.any([shutdown.signal, AbortSignal.timeout(COMMUNITY_TIMEOUT_MS), ...(request?.signal ? [request.signal] : [])])
      authorizeExternal(new URL(origin).hostname)
      const configResponse = await fetchExternal(origin + '/community', { headers: { accept: 'application/json' }, signal: timeout, redirect: 'error' })
      if (!configResponse.ok) throw communityFail(`community_config_http_${configResponse.status}`)
      const community = await configResponse.json()
      if (!community?.enabled || !community.image_url) return { enabled: false }
      // 同 origin 取图：配置/服务端给的图片地址不得跨配置 origin（redirect:'error' 同口径）。
      let imageUrl
      try { imageUrl = new URL(String(community.image_url), origin + '/') } catch { throw communityFail('community_image_url_invalid') }
      if (imageUrl.origin !== origin) throw communityFail('community_image_origin_rejected', 400)
      authorizeExternal(imageUrl.hostname)
      const imageResponse = await fetchExternal(imageUrl.toString(), {
        headers: { accept: 'image/png,image/jpeg,image/webp' }, signal: timeout, redirect: 'error',
      })
      if (!imageResponse.ok) throw communityFail(`community_image_http_${imageResponse.status}`)
      const mimeType = (imageResponse.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase()
      if (!IMAGE_MIME.has(mimeType)) throw communityFail('community_image_mime_rejected', 400)
      // 流式读累计超 5MB 立即中止（原 arrayBuffer 后查大小改薄限流）。
      const chunks = []
      let bytes = 0
      if (imageResponse.body) {
        for await (const chunk of imageResponse.body) {
          bytes += chunk.length
          if (bytes > IMAGE_MAX_BYTES) {
            try { await imageResponse.body.cancel() } catch { /* 已中止 */ }
            throw communityFail('community_image_size_limit', 400)
          }
          chunks.push(chunk)
        }
      }
      const image = Buffer.concat(chunks)
      if (image.length === 0) throw communityFail('community_image_empty')
      return {
        enabled: true,
        title: String(community.title ?? '').trim() || '产品社区',
        imageDataUrl: `data:${mimeType};base64,${image.toString('base64')}`,
      }
    },
    /** 释放：关闭进行中的社区请求（宿主 ctx.effect 挂载）。 */
    close() {
      shutdown.abort()
    },
  }
}

// ── P13-W113（K0294 主项 / C055 并入）帮助入口：按需拉取（无市场面）──
// 读 dataDir/community.json（{enabled, contentUrl?}，缺文件即 enabled=false）；
// enabled=false 或未配置 contentUrl 直接回 {enabled:false}（零远程请求）。
// 启用时经注入的 guardedFetch（redirect:'error' 一切重定向不跟随＝跨源拒绝；
// ≤2MiB；content-type 限 application/json）拉取配置内容并透传；错误具名
// community_fetch_failed / community_content_invalid，失败不缓存为空内容
//（每次请求现读现拉，无成功态缓存）。出发前先过现出站闸（ctx.connection
// .assertOutbound），离线/未授权域名具名拒绝。路由与 P01-W05 的
// GET /api/juscite-workspace/community 同路径同方法同错误封套——connection
// fetch 表 exact 重复注册即 bridge_bad_decl（插件装载失败），故本函数是该
// 路径的唯一登记者；未走 community.json 分支时回退 options.community 注入的
// createCommunityService（P01-W05 config 面，行为保持）。

async function readCommunityConfig(dataDir) {
  if (!dataDir) return { enabled: false, contentUrl: '' }
  let raw
  try {
    raw = await readFile(join(dataDir, 'community.json'), 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { enabled: false, contentUrl: '' }
    throw communityFail('community_content_invalid', 400)
  }
  let config
  try { config = JSON.parse(raw) } catch { throw communityFail('community_content_invalid', 400) }
  return {
    enabled: config?.enabled === true,
    contentUrl: typeof config?.contentUrl === 'string' ? config.contentUrl.trim() : '',
  }
}

async function fetchCommunityContent(contentUrl, { guardedFetch, assertOutbound, signal }) {
  let target
  try { target = new URL(contentUrl) } catch { throw communityFail('community_content_invalid', 400) }
  assertOutbound(target.hostname)
  let response
  try {
    response = await guardedFetch(target.href, {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.any([AbortSignal.timeout(CONTENT_TIMEOUT_MS), ...(signal ? [signal] : [])]),
    })
  } catch (error) {
    // 出站闸/guardedFetch 的具名拒绝（outbound_*、web_*）原样透传；其余运输
    // 失败（含 redirect:'error' 的重定向拒绝）归 community_fetch_failed。
    throw error?.code ? error : communityFail('community_fetch_failed')
  }
  if (!response.ok) throw communityFail('community_fetch_failed')
  const mimeType = (response.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase()
  if (mimeType !== 'application/json') throw communityFail('community_content_invalid', 400)
  const body = await response.arrayBuffer()
  if (body.byteLength > CONTENT_MAX_BYTES) throw communityFail('community_content_invalid', 400)
  try { return JSON.parse(new TextDecoder().decode(body)) } catch { throw communityFail('community_content_invalid', 400) }
}

export function mountCommunityRoutes(ctx, { dataDir, guardedFetch, community } = {}) {
  if (typeof guardedFetch !== 'function') throw Error('mountCommunityRoutes needs guardedFetch (P13-W10 face)')
  // 错误封套与 index.js apiRoute 同形：workspaceStatus→status，{ok:false,error,code}。
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace/community',
    methods: ['GET', 'HEAD'],
    async fetch(request) {
      try {
        const local = await readCommunityConfig(dataDir)
        if (local.enabled && local.contentUrl) {
          const content = await fetchCommunityContent(local.contentUrl, {
            guardedFetch,
            assertOutbound: hostname => ctx.connection.assertOutbound(hostname),
            signal: request?.signal,
          })
          // 透传：内容字段原样平铺到响应顶层（旧面消费者照常读到 title/imageDataUrl），
          // enabled 标记由本面持有（内容不能翻转为 false）。
          return json(typeof content === 'object' && content !== null && !Array.isArray(content)
            ? { ...content, enabled: true }
            : { enabled: true, content })
        }
        // 未启用/未配置 contentUrl：回 P01-W05 config 面（未配置时同样 {enabled:false}
        // 且零远程请求），保持既有行为。
        return json(await community.get(request))
      } catch (error) {
        const status = Number(error?.workspaceStatus) || 400
        return json({ ok: false, error: error instanceof Error ? error.message : String(error),
          ...(error?.code ? { code: error.code } : {}) }, status)
      }
    },
  }), 'juscite-workspace: /api/juscite-workspace/community')
}
