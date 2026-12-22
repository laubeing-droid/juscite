/**
 * 品牌上下文与白标署名纯函数（P14-W54 / A0506）。
 *
 * 来源：esign `apps/esignServer/utils/brandContext.js`
 * 许可：AGPL-3.0（全文见同目录 `LICENSE.txt`，不得改标为 MIT）。
 * 改动：
 *   1) 移除全部 esign 营销默认 logo/投诉邮箱/远程字体 CDN 常量；
 *   2) 移除直接读取 `process.env` 的行为（`resolveDeploymentBrand` 仅接受调用方传入的 `env`）；
 *   3) `resolveBrandContext` 输入适配为 `{ orgProfile: { letterhead, logoAssetId, accentColor, emailSignature } }`；
 *   4) 保留 `escapeHtml` 与 `colorToPdfRgb` 原算法逐行语义；无任何网络请求。
 */

const DEFAULT_PRODUCT_NAME = 'Juscite'
const DEFAULT_ACCENT = '#334155'
const DEFAULT_CERT_PRIMARY = '#003366'

export const cleanText = (value, fallback = '', maxLength = 160) => {
  if (typeof value !== 'string') return fallback
  const normalized = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  return normalized ? normalized.slice(0, maxLength) : fallback
}

const parseLocalAssetRef = (value) => {
  const s = cleanText(value, '', 200)
  if (!s) return ''
  // 禁止远程 HTTP/HTTPS/协议相对 CDN 默认；仅允许本地 asset ID 或相对路径引用
  if (/^(https?:)?\/\//i.test(s) || /^javascript:/i.test(s)) return ''
  return s
}

export const parseColor = (value, fallback = DEFAULT_ACCENT) => {
  const color = cleanText(value)
  return /^#[\da-f]{6}$/i.test(color) ? color.toLowerCase() : fallback
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/**
 * 解析部署级默认品牌（绝不直接读取 `process.env`，绝不注入 esign CDN / 营销默认）。
 */
export function resolveDeploymentBrand(env = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const productName = cleanText(safeEnv.APP_NAME, DEFAULT_PRODUCT_NAME, 80)
  const emailAccent = parseColor(safeEnv.APP_EMAIL_ACCENT_COLOR, DEFAULT_ACCENT)
  const certificatePrimary = parseColor(safeEnv.APP_CERTIFICATE_PRIMARY_COLOR, DEFAULT_CERT_PRIMARY)
  return Object.freeze({
    brandKey: cleanText(safeEnv.APP_BRAND_KEY, 'juscite', 80).toLowerCase(),
    productName,
    senderName: cleanText(safeEnv.APP_EMAIL_SENDER_NAME, productName, 120),
    assets: Object.freeze({
      emailLogoAssetId: parseLocalAssetRef(safeEnv.APP_EMAIL_LOGO_ASSET_ID),
      certificateLogoAssetId: parseLocalAssetRef(safeEnv.APP_CERTIFICATE_LOGO_ASSET_ID),
      fontFamily: 'NotoCJK',
    }),
    colors: Object.freeze({
      emailAccent,
      certificatePrimary,
    }),
    accentFallbackUsed: Boolean(safeEnv.APP_EMAIL_ACCENT_COLOR && !/^#[\da-f]{6}$/i.test(cleanText(safeEnv.APP_EMAIL_ACCENT_COLOR))),
    offlineOnly: true,
  })
}

/**
 * 按组织署名快照 `{ orgProfile: { letterhead, logoAssetId, accentColor, emailSignature } }` 解析品牌上下文。
 * 可选携带 `snapshotAt` 供旧 artifact 固化快照；不触发任何远程请求。
 */
export function resolveBrandContext({ orgProfile, deployment, env = {}, organizationId = '', snapshotAt = null } = {}) {
  const base = deployment || resolveDeploymentBrand(env)
  const profile = orgProfile && typeof orgProfile === 'object' ? orgProfile : {}
  const letterhead = cleanText(profile.letterhead, '', 160)
  const logoAssetId = parseLocalAssetRef(profile.logoAssetId)
  const rawAccent = cleanText(profile.accentColor, '', 32)
  const accentValid = rawAccent ? /^#[\da-f]{6}$/i.test(rawAccent) : true
  const emailAccent = parseColor(rawAccent, base.colors.emailAccent)
  const emailSignature = typeof profile.emailSignature === 'string'
    ? profile.emailSignature.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 2000)
    : ''
  const hasOrgOverride = Boolean(letterhead || logoAssetId || rawAccent || emailSignature)
  return Object.freeze({
    ...base,
    organizationId: cleanText(organizationId || profile.organizationId || '', '', 80),
    letterhead,
    productName: base.productName,
    senderName: letterhead || base.senderName,
    emailSignature,
    emailSignatureHtml: escapeHtml(emailSignature).replaceAll('\n', '<br/>'),
    assets: Object.freeze({
      ...base.assets,
      emailLogoAssetId: logoAssetId || base.assets.emailLogoAssetId,
      certificateLogoAssetId: logoAssetId || base.assets.certificateLogoAssetId,
    }),
    colors: Object.freeze({
      emailAccent,
      certificatePrimary: parseColor(rawAccent, base.colors.certificatePrimary),
    }),
    accentFallbackUsed: !accentValid,
    logoFallbackUsed: Boolean(profile.logoAssetId && !logoAssetId),
    orgOverride: hasOrgOverride,
    source: hasOrgOverride ? 'organization' : 'deployment',
    snapshotAt: snapshotAt || new Date().toISOString(),
  })
}

export function renderEmailLogo(context, { padding = false } = {}) {
  const assetId = parseLocalAssetRef(context?.assets?.emailLogoAssetId)
  if (!assetId) return ''
  const style = padding ? " style='padding:20px'" : ''
  return `<img data-local-asset='${escapeHtml(assetId)}' alt='${escapeHtml(context?.letterhead || context?.productName || DEFAULT_PRODUCT_NAME)}' height='50'${style}/>`
}

export function renderEmailHeading(context, heading) {
  const accent = parseColor(context?.colors?.emailAccent, DEFAULT_ACCENT)
  return `<div style='padding:2px;font-family:system-ui;background-color:${accent}'><p style='font-size:20px;font-weight:400;color:white;padding-left:20px'>${escapeHtml(heading)}</p></div>`
}

export function colorToPdfRgb(value, fallback = DEFAULT_CERT_PRIMARY) {
  const color = parseColor(value, fallback).slice(1)
  return [0, 2, 4].map((index) => parseInt(color.slice(index, index + 2), 16) / 255)
}
