// P02-W58（A0816）案件报告单文件 HTML 导出（离线单文件，零外部字体/图片请求，统一转义）。
import { createElement, type ComponentProps, type ReactElement } from 'react'
import { escapeHtml } from '../../shared/utils.js'
import { REPORT_CSS } from './report-styles'

export { escapeHtml }

declare const require: (id: string) => any
let _reportMdDeps: { ReactMarkdown: any; remarkGfm: any; renderToStaticMarkup: (el: ReactElement) => string } | null = null
function getReportMarkdownDeps() {
  if (!_reportMdDeps) {
    const hadDoc = typeof (globalThis as any).document !== 'undefined'
    const hadMC = typeof (globalThis as any).MessageChannel !== 'undefined'
    if (!hadDoc) (globalThis as any).document = { createElement: () => ({ innerHTML: '', textContent: '' }) }
    if (!hadMC) (globalThis as any).MessageChannel = class { port1 = { onmessage: null as any }; port2 = { postMessage: () => {} } }
    try {
      const rm = require('react-markdown'), gfm = require('remark-gfm'), serverBrowser = require('react-dom/server.browser')
      _reportMdDeps = { ReactMarkdown: rm?.default ?? rm, remarkGfm: gfm?.default ?? gfm, renderToStaticMarkup: serverBrowser.renderToStaticMarkup }
    } finally {
      if (!hadDoc) delete (globalThis as any).document
      if (!hadMC) delete (globalThis as any).MessageChannel
    }
  }
  return _reportMdDeps
}

export type ReportHtmlMeta = Record<string, unknown> | Array<{ label: string; value: unknown }>
export interface ReportHtmlOptions {
  title?: string; meta?: ReportHtmlMeta; summary?: string; generatedAt?: string
  coverageNote?: string; pendingNote?: string; recordId?: string; reportRevision?: number | string; recordStatus?: string
}
interface TocItem { id: string; title: string }

function formatGeneratedAt(value?: string): string {
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  const now = new Date(), pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

function deriveTitle(markdown: string, title?: string): string {
  const given = typeof title === 'string' ? title.trim() : ''
  if (given !== '') return given
  for (const line of String(markdown || '').split(/\r?\n/)) {
    const trimmed = line.trim(), heading = trimmed.replace(/^#+\s*/, '').trim()
    if (heading !== '' && (!/^#/.test(trimmed) || /^#\s+/.test(trimmed))) return heading.slice(0, 120)
  }
  return '法律调研报告'
}

function normalizeMeta(meta: ReportHtmlMeta | undefined, options: ReportHtmlOptions): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = []
  if (meta && !Array.isArray(meta) && typeof meta === 'object') {
    for (const [label, value] of Object.entries(meta)) if (value !== undefined && value !== null && String(value).trim() !== '') rows.push({ label, value: String(value) })
  } else if (Array.isArray(meta)) {
    for (const row of meta) {
      if (!row || typeof row !== 'object') continue
      const label = String((row as { label?: unknown }).label ?? '').trim(), value = (row as { value?: unknown }).value
      if (label !== '' && value !== undefined && value !== null && String(value).trim() !== '') rows.push({ label, value: String(value) })
    }
  }
  if (rows.length === 0) {
    if (options.recordId) rows.push({ label: '记录编号', value: String(options.recordId) })
    if (options.reportRevision !== undefined && options.reportRevision !== null && String(options.reportRevision) !== '') rows.push({ label: '正文版本', value: String(options.reportRevision) })
    if (options.recordStatus) rows.push({ label: '记录状态', value: String(options.recordStatus) })
  }
  return rows
}

function renderImage(props: ComponentProps<'img'>): ReactElement {
  const source = typeof props.src === 'string' ? props.src : '', alt = typeof props.alt === 'string' ? props.alt : ''
  if (/^data:image\//i.test(source)) return createElement('img', { src: source, alt, className: 'report-inline-image' })
  return createElement('span', { className: 'report-offline-image', 'data-offline-image': '1' }, `［外链图片已离线化：${alt.trim() || '图片'}${source ? `（来源：${source}）` : ''}］`)
}

function safeHref(href: string | undefined): string {
  const raw = String(href ?? '').trim()
  return raw !== '' && /^(https?:|mailto:|tel:|#|\/|\.{1,2}\/|[^:]+$)/i.test(raw) ? raw : ''
}

function renderLink(props: ComponentProps<'a'>): ReactElement {
  const href = safeHref(props.href)
  return createElement('a', { href, ...(href ? { rel: 'noopener noreferrer' } : {}) }, props.children)
}

function extractBodyAndToc(markdown: string): { bodyHtml: string; toc: TocItem[] } {
  const { ReactMarkdown, remarkGfm, renderToStaticMarkup } = getReportMarkdownDeps()
  const rawBody = renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], components: { img: renderImage, a: renderLink } }, markdown))
  const ParserCtor = (globalThis as { DOMParser?: new () => DOMParser }).DOMParser
  if (typeof ParserCtor !== 'function') throw new Error('buildReportHtml 需要浏览器原生 DOMParser（离线单文件 HTML 的 H2 锚/目录解析）')
  const parsedDoc = new ParserCtor().parseFromString(`<article class="report-body">${rawBody}</article>`, 'text/html')
  const toc: TocItem[] = []
  Array.from(parsedDoc.querySelectorAll('article.report-body h2')).forEach((heading, i) => {
    const id = `sec-${i + 1}`
    heading.setAttribute('id', id)
    toc.push({ id, title: String(heading.textContent ?? '').trim() || `第 ${i + 1} 节` })
  })
  const article = parsedDoc.querySelector('article')
  return { bodyHtml: article ? article.innerHTML : rawBody, toc }
}

/** 生成离线单文件 HTML 报告（封面 + 可选元信息 + 可选摘要 + H2 目录 + 正文 + A4 打印排版）。 */
export function buildReportHtml(markdown: string, options: ReportHtmlOptions = {}): string {
  const source = typeof markdown === 'string' ? markdown : ''
  const title = deriveTitle(source, options.title), generatedAt = formatGeneratedAt(options.generatedAt)
  const { bodyHtml, toc } = extractBodyAndToc(source)
  const coverMeta = normalizeMeta(options.meta, options).map((r) => `<div class="cover-meta-row"><strong>${escapeHtml(r.label)}</strong><span>${escapeHtml(r.value)}</span></div>`).join('')
  const summaryText = typeof options.summary === 'string' ? options.summary.trim() : ''
  const summaryBlock = summaryText !== '' ? `<section class="cover-summary"><span class="cover-summary-label">摘要</span><p>${escapeHtml(summaryText)}</p></section>` : ''
  const tocBlock = toc.length >= 2
    ? `<section class="toc">\n  <h2 class="toc-h">目录</h2>\n  ${toc.map((item, i) => `<a class="toc-item" href="#${escapeHtml(item.id)}"><span class="toc-num">${String(i + 1).padStart(2, '0')}</span><span class="toc-title">${escapeHtml(item.title)}</span></a>`).join('\n  ')}\n</section>`
    : ''
  const coverageNote = typeof options.coverageNote === 'string' && options.coverageNote.trim() !== '' ? options.coverageNote.trim() : '本报告由本次捕获的完整终稿导出；未声称已通读全部案卷材料，UNKNOWN/待核/相反依据原样保留。'
  const pendingNote = typeof options.pendingNote === 'string' && options.pendingNote.trim() !== '' ? options.pendingNote.trim() : '待核事项与材料来源以正文标注为准，不因导出而视为已核。'
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>${escapeHtml(title)} · 法律调研报告</title>
<meta name="generator" content="Juscite / P02-W58 report-html">
<style>
${REPORT_CSS}
</style>
</head>
<body>
  <section class="cover">
    <div class="cover-eyebrow">法律调研 · JUSCITE</div>
    <h1 class="cover-title">${escapeHtml(title)}</h1>
    <div class="cover-sub">法律调研报告</div>
    <div class="cover-meta">${coverMeta}</div>
    ${summaryBlock}
    <div class="cover-foot">报告生成于 ${escapeHtml(generatedAt)}</div>
  </section>
  ${tocBlock}
  <article class="report-body">
    ${bodyHtml}
  </article>
  <footer class="report-footer">
    <span>报告由 Juscite 导出 · ${escapeHtml(generatedAt)}</span>
    <span class="footer-note">${escapeHtml(coverageNote)}</span>
    <span class="footer-note">${escapeHtml(pendingNote)}</span>
  </footer>
</body>
</html>`
}

export default buildReportHtml
