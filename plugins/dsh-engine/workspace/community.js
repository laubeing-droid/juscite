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

const COMMUNITY_TIMEOUT_MS = 12000
const IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp'])
const IMAGE_MAX_BYTES = 5 * 1024 * 1024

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
