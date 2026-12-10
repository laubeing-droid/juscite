/**
 * Juscite docs 客户端 — HTML 导入/粘贴净化器（P02-W10 / A0585）。
 *
 * 来源登记（来源义务）：
 *   1. 白名单配置：channel（juscite-channel-261205-v0.4.2，dist-electron/sanitizeHtml.js，
 *      无许可文件·业主自有授权口径照搬）——ALLOWED_TAGS（sanitizeHtml.js:28-64 原样
 *      取出）、DOC_LAYOUT_CLASSES 四种版式 class（:65 原样）、safeStyle 拦截式
 *      （:71-74 原样）。配置原样取，实现不照搬其正则标签机。
 *   2. 净化内核：DOMPurify-3.5.1-64db5871 原发行模块（Apache-2.0，LICENSE 同目录
 *      保留）——vendor/dompurify/purify.es.mjs 原样复制，固定版本不改底层解析器。
 *
 * 与 channel 原件的差异（验收口径）：
 *   - a[href]/img[src] 只放 https 与 data:image/（原正则允许 http 的缺陷被白名单
 *     覆盖；离线导入不发请求）；
 *   - style 额外拦 url( （CSS url 属活动内容，不入最终 DOM，防渲染期偷发请求）；
 *   - on* 属性、script/iframe/svg/math/style/object/embed/noscript 等活动元素由
 *     DOMPurify 白名单（ALLOWED_TAGS 之外全剥，FORBID_CONTENTS 带内容剥除）承接；
 *   - 通过的 img 打 data-import-origin 标记（local-data / remote-https），供
 *     importHtmlToSession 区别显示「本地图片 data」与「显式允许 https 来源」。
 *
 * HTML 进口归 docs 客户端：导入/粘贴只进同一文档会话/侧栏预览（见 docs-client.js
 * importHtmlToSession）；不替换现 Markdown 预览 rehype-harden。
 */

import DOMPurify from './vendor/dompurify/purify.es.mjs'

// channel sanitizeHtml.js:28-64 白名单原样取出（顺序与集合成员逐字一致）。
export const ALLOWED_TAGS = [
  'p', 'div', 'span', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup',
  'blockquote', 'pre', 'code', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
  'caption', 'a', 'img',
]
// channel sanitizeHtml.js:65 四种版式 class 原样取出。
export const DOC_LAYOUT_CLASSES = ['doc-title', 'art-head', 'sub-head', 'para']
// channel safeStyle（:71-74）拦截式原样 + url(（本包口径：CSS url 不入最终 DOM）。
const UNSAFE_STYLE = /expression\s*\(|javascript:|@import|url\s*\(/i
const IMPORT_ORIGIN_ATTR = 'data-import-origin'
const ALLOWED_ATTRS = ['class', 'style', 'href', 'src', 'colspan', 'rowspan', 'start', IMPORT_ORIGIN_ATTR]

/** 属性白名单钩子（channel sanitizeAttrs 的标签/值规则 → DOMPurify attribute hook）。 */
function enforceAttributeWhitelist(node, data) {
  const tag = node.nodeName.toLowerCase()
  const name = String(data.attrName || '').toLowerCase()
  const value = String(data.attrValue ?? '')
  data.keepAttr = false
  if (name.startsWith('on')) return
  if (name === 'class') {
    const keep = value.split(/\s+/).filter(c => DOC_LAYOUT_CLASSES.includes(c))
    if (keep.length) { data.attrValue = keep.join(' '); data.keepAttr = true }
    return
  }
  if (name === 'style') {
    if (!UNSAFE_STYLE.test(value) && value.trim() !== '') { data.attrValue = value; data.keepAttr = true }
    return
  }
  if (name === 'href' && tag === 'a') {
    if (/^https:\/\//i.test(value)) { data.attrValue = value; data.keepAttr = true }
    return
  }
  if (name === 'src' && tag === 'img') {
    if (/^data:image\//i.test(value)) { data.attrValue = value; data.keepAttr = true; node.setAttribute(IMPORT_ORIGIN_ATTR, 'local-data') }
    else if (/^https:\/\//i.test(value)) { data.attrValue = value; data.keepAttr = true; node.setAttribute(IMPORT_ORIGIN_ATTR, 'remote-https') }
    return
  }
  if ((tag === 'td' || tag === 'th') && (name === 'colspan' || name === 'rowspan') && /^\d+$/.test(value)) { data.attrValue = value; data.keepAttr = true; return }
  if (tag === 'ol' && name === 'start' && /^\d{1,6}$/.test(value)) { data.attrValue = value; data.keepAttr = true }
}

const instances = new WeakMap()
function purifyFor(root) {
  const cached = instances.get(root)
  if (cached) return cached
  const purify = root ? DOMPurify(root) : DOMPurify
  purify.addHook('uponSanitizeAttribute', enforceAttributeWhitelist)
  instances.set(root, purify)
  return purify
}

/**
 * 净化导入/粘贴的 HTML（白名单；活动内容与非白名单属性不入结果）。
 * @param {string} html - 原始 HTML 片段。
 * @param {{ window?: object }} [options] - Node 探针传 jsdom window；浏览器默认当前 window。
 * @returns {string} 净化后的 HTML。
 */
export function sanitizeImportedHtml(html, options = {}) {
  if (typeof html !== 'string') return ''
  const root = options.window ?? globalThis.window
  if (!root) throw new Error('HTML_IMPORT_NO_DOM: 需要浏览器 window 或 jsdom window（净化在本地 DOM 完成，不发网络请求）')
  // channel sanitizeHtml.js:110 注释剥离原样；其余交 DOMPurify 白名单。
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '')
  const purify = purifyFor(root)
  return purify.sanitize(withoutComments, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ALLOWED_ATTRS,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    KEEP_CONTENT: true,
  })
}
