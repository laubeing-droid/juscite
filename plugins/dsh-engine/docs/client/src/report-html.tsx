// P02-W58（A0816）案件报告单文件 HTML 导出：ElementCatalog export.rs 的
// render_report_html/build_html_template/REPORT_CSS 成品算法转写为浏览器 JS
// （原 Rust 字符串→JS 为宿主必要适配）。来源仓库 case-board，许可
// PolyForm-Noncommercial-1.0.0；来源登记见 plugins/dsh-engine/PROVENANCE.md
// 「P02-W58」节；按集中令，改过的原文件不加文件头来源声明。
//
// 对原件的四处修正（施工单 A0816 点名）：
// 1. 删除两个 jsdelivr CDN @font-face（离线打开零网络），保留本机衬线 fallback；
// 2. 默认不渲染 raw HTML（react-markdown 默认把 <script> 等输出为安全文本，不启
//    rehype-raw）；外链/相对图片一律转 alt+来源文字，不产生任何网络请求；
// 3. 标题/元数据/摘要统一 escapeHtml（原 <title>{b.name} 未转义）；
// 4. 删除固定「经 LLM 通读分析整理」页脚，改本次真实 coverage/待核说明；
//    print 明确封面/目录换页（原 @media print 把 .cover/.toc 设为 avoid 会压掉分页）。
//
// Markdown 仅复用现 react-markdown + remark-gfm 与 react-dom/server.browser；
// H2 锚/目录用浏览器原生 DOMParser + querySelectorAll/textContent 完成原扫描语义，
// 不另写 HTML 解析器；标题文本取 DOM textContent，避免原 & 实体双转义。

import { createElement, type ComponentProps, type ReactElement } from 'react'

declare const require: (id: string) => any
let _reportMdDeps: { ReactMarkdown: any; remarkGfm: any; renderToStaticMarkup: (el: ReactElement) => string } | null = null
function getReportMarkdownDeps() {
  if (!_reportMdDeps) {
    const hadDoc = typeof (globalThis as any).document !== 'undefined'
    const hadMC = typeof (globalThis as any).MessageChannel !== 'undefined'
    if (!hadDoc) {
      ;(globalThis as any).document = { createElement: () => ({ innerHTML: '', textContent: '' }) }
    }
    if (!hadMC) {
      ;(globalThis as any).MessageChannel = class { port1 = { onmessage: null as any }; port2 = { postMessage: () => {} } }
    }
    try {
      const rm = require('react-markdown')
      const gfm = require('remark-gfm')
      const serverBrowser = require('react-dom/server.browser')
      _reportMdDeps = {
        ReactMarkdown: rm?.default ?? rm,
        remarkGfm: gfm?.default ?? gfm,
        renderToStaticMarkup: serverBrowser.renderToStaticMarkup,
      }
    } finally {
      if (!hadDoc) delete (globalThis as any).document
      if (!hadMC) delete (globalThis as any).MessageChannel
    }
  }
  return _reportMdDeps
}

export type ReportHtmlMeta = Record<string, unknown> | Array<{ label: string; value: unknown }>

export interface ReportHtmlOptions {
  title?: string
  meta?: ReportHtmlMeta
  summary?: string
  generatedAt?: string
  coverageNote?: string
  pendingNote?: string
  recordId?: string
  reportRevision?: number | string
  recordStatus?: string
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatGeneratedAt(value?: string): string {
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

function deriveTitle(markdown: string, title?: string): string {
  const given = typeof title === 'string' ? title.trim() : ''
  if (given !== '') return given
  for (const line of String(markdown || '').split(/\r?\n/)) {
    const heading = line.trim().replace(/^#+\s*/, '').trim()
    if (heading !== '' && !/^#/.test(line.trim())) return heading.slice(0, 120)
    if (/^#\s+/.test(line.trim())) return heading.slice(0, 120)
  }
  return '法律调研报告'
}

function normalizeMeta(meta: ReportHtmlMeta | undefined, options: ReportHtmlOptions): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = []
  if (meta && !Array.isArray(meta) && typeof meta === 'object') {
    for (const [label, value] of Object.entries(meta)) {
      if (value === undefined || value === null || String(value).trim() === '') continue
      rows.push({ label, value: String(value) })
    }
  } else if (Array.isArray(meta)) {
    for (const row of meta) {
      if (!row || typeof row !== 'object') continue
      const label = String((row as { label?: unknown }).label ?? '').trim()
      const value = (row as { value?: unknown }).value
      if (label === '' || value === undefined || value === null || String(value).trim() === '') continue
      rows.push({ label, value: String(value) })
    }
  }
  if (rows.length === 0) {
    if (options.recordId) rows.push({ label: '记录编号', value: String(options.recordId) })
    if (options.reportRevision !== undefined && options.reportRevision !== null && String(options.reportRevision) !== '') {
      rows.push({ label: '正文版本', value: String(options.reportRevision) })
    }
    if (options.recordStatus) rows.push({ label: '记录状态', value: String(options.recordStatus) })
  }
  return rows
}

/** 仅放行 data:image 内联图；其余图片一律转 alt/来源文字（离线不偷联网）。 */
function renderImage(props: ComponentProps<'img'>): ReactElement {
  const source = typeof props.src === 'string' ? props.src : ''
  const alt = typeof props.alt === 'string' ? props.alt : ''
  if (/^data:image\//i.test(source)) {
    return createElement('img', { src: source, alt, className: 'report-inline-image' })
  }
  const label = alt.trim() || '图片'
  return createElement(
    'span',
    { className: 'report-offline-image', 'data-offline-image': '1' },
    `［外链图片已离线化：${label}${source ? `（来源：${source}）` : ''}］`,
  )
}

/** 链接保留原字符串（相对/锚点/http(s)/mailto）；javascript: 等危险协议由
 * react-markdown 默认 urlTransform 置空，这里再刀口兜底。 */
function safeHref(href: string | undefined): string {
  const raw = String(href ?? '').trim()
  if (raw === '') return ''
  if (/^(https?:|mailto:|tel:|#|\/|\.{1,2}\/|[^:]+$)/i.test(raw)) return raw
  return ''
}

function renderLink(props: ComponentProps<'a'>): ReactElement {
  const href = safeHref(props.href)
  return createElement(
    'a',
    { href, ...(href ? { rel: 'noopener noreferrer' } : {}) },
    props.children,
  )
}

function renderBodyHtml(markdown: string): string {
  const { ReactMarkdown, remarkGfm, renderToStaticMarkup } = getReportMarkdownDeps()
  return renderToStaticMarkup(
    createElement(ReactMarkdown, {
      remarkPlugins: [remarkGfm],
      components: { img: renderImage, a: renderLink },
    }, markdown),
  )
}

const REPORT_CSS = `
/* P02-W58 A0816：parchment/ink-blue 版式取自 ElementCatalog export.rs REPORT_CSS；
   字体改本机衬线 fallback 栈（离线单文件零外部请求）。 */
* { box-sizing: border-box; margin: 0; padding: 0; }

:root {
  --parchment: #f5f4ed;
  --ivory:     #faf9f5;
  --sand:      #e8e6dc;
  --border:    #e8e6dc;
  --border-soft:#e5e3d8;
  --brand:        #1B365D;
  --brand-tint:   #EEF2F7;
  --brand-tint-2: #E4ECF5;
  --near-black: #141413;
  --dark-warm:  #3d3d3a;
  --charcoal:   #4d4c48;
  --olive:      #504e49;
  --stone:      #6b6a64;
  --serif: "Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", "STSong", "SimSun", Georgia, serif;
  --sans:  var(--serif);
  --shadow-soft: 0 8px 32px rgba(20, 20, 19, 0.06);
}

@page {
  size: A4;
  margin: 20mm 22mm 22mm 22mm;
  background: var(--parchment);
}
@page:first {
  margin: 0;
}
html, body {
  background: var(--parchment);
  color: var(--near-black);
  font-family: var(--serif);
  font-size: 10.5pt;
  line-height: 1.65;
  letter-spacing: 0.3pt;
  -webkit-font-smoothing: antialiased;
  widows: 3;
  orphans: 3;
}

@media screen {
  body {
    max-width: 210mm;
    margin: 0 auto;
    padding: 16mm 22mm 22mm 22mm;
    background: var(--ivory);
    box-shadow: var(--shadow-soft);
    min-height: 100vh;
  }
}

.cover {
  min-height: 250mm;
  padding: 36mm 0 0 0;
  display: flex;
  flex-direction: column;
  break-after: page;
}
.cover-eyebrow {
  font-size: 10pt;
  color: var(--brand);
  letter-spacing: 1.5pt;
  font-weight: 500;
  margin-bottom: 18pt;
}
.cover-title {
  font-family: var(--serif);
  font-size: 32pt;
  font-weight: 500;
  color: var(--near-black);
  line-height: 1.18;
  letter-spacing: 0.3pt;
  margin-bottom: 12pt;
}
.cover-sub {
  font-size: 13pt;
  color: var(--olive);
  margin-bottom: 28pt;
}
.cover-meta {
  font-size: 10.5pt;
  color: var(--stone);
  line-height: 1.9;
  margin-bottom: 24pt;
}
.cover-meta-row {
  display: flex;
  gap: 14pt;
  align-items: baseline;
}
.cover-meta-row strong {
  display: inline-block;
  min-width: 60pt;
  color: var(--dark-warm);
  font-weight: 500;
  letter-spacing: 0.5pt;
}
.cover-meta-row span {
  color: var(--charcoal);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.cover-summary {
  margin-top: 12pt;
  padding: 14pt 18pt;
  background: var(--brand-tint);
  border-left: 2.5pt solid var(--brand);
  border-radius: 0 2pt 2pt 0;
  max-width: 90%;
}
.cover-summary-label {
  display: block;
  font-size: 9.5pt;
  letter-spacing: 1.2pt;
  color: var(--brand);
  font-weight: 500;
  margin-bottom: 6pt;
}
.cover-summary p {
  font-size: 11pt;
  color: var(--near-black);
  line-height: 1.7;
  white-space: pre-wrap;
}
.cover-foot {
  margin-top: auto;
  padding-top: 24pt;
  font-size: 9pt;
  color: var(--stone);
  letter-spacing: 0.6pt;
}

.toc {
  break-after: page;
  padding-top: 8mm;
}
.toc-h {
  font-size: 22pt;
  font-weight: 500;
  margin-bottom: 16pt;
  border-left: 2.5pt solid var(--brand);
  padding-left: 8pt;
  color: var(--near-black);
}
.toc-item {
  display: flex;
  align-items: baseline;
  gap: 12pt;
  padding: 7pt 0;
  border-bottom: 0.3pt dotted var(--border);
  font-size: 11pt;
  text-decoration: none;
  color: var(--near-black);
}
.toc-item:last-of-type { border-bottom: none; }
.toc-num {
  color: var(--brand);
  font-weight: 500;
  min-width: 30pt;
  font-variant-numeric: tabular-nums;
}
.toc-title {
  flex: 1;
  color: var(--near-black);
}
.toc-item:hover {
  background: var(--brand-tint);
}

.report-body h2 {
  font-family: var(--serif);
  font-size: 16pt;
  font-weight: 500;
  line-height: 1.25;
  margin: 22pt 0 8pt;
  color: var(--near-black);
  border-left: 2.5pt solid var(--brand);
  border-radius: 1.5pt;
  padding-left: 8pt;
  break-after: avoid;
}
.report-body h2:first-child { margin-top: 0; }

.report-body h3 {
  font-size: 12pt;
  font-weight: 500;
  color: var(--near-black);
  margin: 14pt 0 6pt;
  break-after: avoid;
}

.report-body p {
  margin: 6pt 0;
  color: var(--dark-warm);
  line-height: 1.7;
  text-align: justify;
}
.report-body strong {
  color: var(--near-black);
  font-weight: 500;
}
.report-body ul, .report-body ol {
  margin: 8pt 0 8pt 18pt;
  color: var(--dark-warm);
}
.report-body li {
  margin: 4pt 0;
  line-height: 1.7;
}
.report-body li::marker {
  color: var(--brand);
}
.report-body blockquote {
  margin: 12pt 0;
  padding: 10pt 16pt;
  border-left: 2.5pt solid var(--brand);
  background: var(--brand-tint);
  border-radius: 0 2pt 2pt 0;
  color: var(--near-black);
  font-style: normal;
}
.report-body code {
  background: var(--sand);
  padding: 1pt 6pt;
  border-radius: 2pt;
  font-family: "SF Mono", "JetBrains Mono", Consolas, monospace;
  font-size: 9.5pt;
  color: var(--brand);
}
.report-body pre {
  background: var(--near-black);
  color: var(--sand);
  padding: 12pt 16pt;
  border-radius: 4pt;
  overflow-x: auto;
  margin: 12pt 0;
  font-family: "SF Mono", "JetBrains Mono", Consolas, monospace;
  font-size: 9pt;
  line-height: 1.5;
}
.report-body pre code {
  background: transparent;
  border: 0;
  color: inherit;
  padding: 0;
}
.report-body table {
  border-collapse: collapse;
  width: 100%;
  margin: 12pt 0;
  font-size: 10pt;
}
.report-body th, .report-body td {
  border: 0.5pt solid var(--border);
  padding: 7pt 10pt;
  text-align: left;
  vertical-align: top;
}
.report-body th {
  background: var(--brand-tint);
  font-weight: 500;
  color: var(--near-black);
  font-size: 9.5pt;
  letter-spacing: 0.3pt;
  border-bottom: 1pt solid var(--brand);
}
.report-body hr {
  margin: 20pt 0;
  border: 0;
  height: 0.5pt;
  background: var(--border);
}
.report-body a {
  color: var(--brand);
  text-decoration: none;
  border-bottom: 0.5pt solid var(--brand-tint-2);
}
.report-body a:hover { border-bottom-color: var(--brand); }
.report-offline-image {
  display: inline-block;
  padding: 1pt 6pt;
  border: 0.5pt dashed var(--border);
  border-radius: 2pt;
  color: var(--stone);
  font-size: 9.5pt;
}
.report-inline-image { max-width: 100%; }

.report-footer {
  margin-top: 36pt;
  padding-top: 12pt;
  border-top: 0.5pt solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 4pt;
  font-size: 9pt;
  color: var(--stone);
  letter-spacing: 0.3pt;
}
.footer-note {
  font-style: italic;
}

@media print {
  body { background: white; padding: 0; max-width: 100%; box-shadow: none; }
  .cover, .toc { break-after: page; page-break-after: always; }
  .report-body h2, .report-body h3 { break-after: avoid; page-break-after: avoid; }
  .toc-item { page-break-inside: avoid; }
  .report-body table { page-break-inside: auto; }
  .report-body blockquote, .report-body pre { page-break-inside: avoid; }
}
`

interface TocItem { id: string; title: string }

/**
 * 生成离线单文件 HTML 报告（封面 + 可选元信息 + 可选摘要 + H2 目录 + 正文 + A4 打印排版）。
 * @param markdown 完整终稿 Markdown（editedSummary ?? summary 原文，不做展示预处理）
 * @param options 标题/元信息/摘要/生成时间/coverage 与待核说明
 */
export function buildReportHtml(markdown: string, options: ReportHtmlOptions = {}): string {
  const source = typeof markdown === 'string' ? markdown : ''
  const title = deriveTitle(source, options.title)
  const generatedAt = formatGeneratedAt(options.generatedAt)
  const rawBody = renderBodyHtml(source)
  // 用浏览器原生 DOMParser 给每个 H2 加 id="sec-N" 并提取目录（textContent 已解实体，不重写 HTML 解析器）。
  const ParserCtor = (globalThis as { DOMParser?: new () => DOMParser }).DOMParser
  if (typeof ParserCtor !== 'function') {
    throw new Error('buildReportHtml 需要浏览器原生 DOMParser（离线单文件 HTML 的 H2 锚/目录解析）')
  }
  const parsedDoc = new ParserCtor().parseFromString(`<article class="report-body">${rawBody}</article>`, 'text/html')
  const headings = Array.from(parsedDoc.querySelectorAll('article.report-body h2'))
  const toc: TocItem[] = []
  let index = 0
  for (const heading of headings) {
    index += 1
    const id = `sec-${index}`
    heading.setAttribute('id', id)
    toc.push({ id, title: String(heading.textContent ?? '').trim() || `第 ${index} 节` })
  }
  const article = parsedDoc.querySelector('article')
  const bodyHtml = article ? article.innerHTML : rawBody

  const metaRows = normalizeMeta(options.meta, options)
  const coverMeta = metaRows
    .map((row) => `<div class="cover-meta-row"><strong>${escapeHtml(row.label)}</strong><span>${escapeHtml(row.value)}</span></div>`)
    .join('')
  const summaryText = typeof options.summary === 'string' ? options.summary.trim() : ''
  const summaryBlock = summaryText !== ''
    ? `<section class="cover-summary"><span class="cover-summary-label">摘要</span><p>${escapeHtml(summaryText)}</p></section>`
    : ''
  const tocBlock = toc.length >= 2
    ? `<section class="toc">\n  <h2 class="toc-h">目录</h2>\n  ${toc.map((item, i) =>
      `<a class="toc-item" href="#${escapeHtml(item.id)}"><span class="toc-num">${String(i + 1).padStart(2, '0')}</span><span class="toc-title">${escapeHtml(item.title)}</span></a>`).join('\n  ')}\n</section>`
    : ''
  const coverageNote = typeof options.coverageNote === 'string' && options.coverageNote.trim() !== ''
    ? options.coverageNote.trim()
    : '本报告由本次捕获的完整终稿导出；未声称已通读全部案卷材料，UNKNOWN/待核/相反依据原样保留。'
  const pendingNote = typeof options.pendingNote === 'string' && options.pendingNote.trim() !== ''
    ? options.pendingNote.trim()
    : '待核事项与材料来源以正文标注为准，不因导出而视为已核。'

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
