import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

/**
 * G6 rich-text clipboard conversion (#15 批6-01).
 *
 * 渲染管线与文书预览同源（ReactMarkdown + remark-gfm），输出纯语义 HTML：
 * 标题层级/段落/编号列表/粗体/表格，零 class、零内联 style（尤其字体）——
 * 粘贴进 Word/WPS 时由目标文档模板接管样式（律所模板口径）。
 * text/plain 兜底由同一 HTML 确定性地剥标签生成（本仓自产 HTML，非任意输入）。
 */

const BLOCK_CLOSE_NEWLINE = /<\/(p|h[1-6]|li|ul|ol|blockquote|table|tr|pre|div)>/g
const CELL_CLOSE_TAB = /<\/(td|th)>/g
const BR_NEWLINE = /<br\s*\/?>/g
const REMAINING_TAG = /<[^>]*>/g

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

export function richHtmlToPlainText(html: string): string {
  const withBreaks = html
    .replace(BR_NEWLINE, '\n')
    .replace(BLOCK_CLOSE_NEWLINE, '\n')
    .replace(CELL_CLOSE_TAB, '\t')
    .replace(REMAINING_TAG, '')
  return decodeEntities(withBreaks)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export type WriteRichTextParts = { html: string; text: string }

export function renderWriteRichText(markdown: string): WriteRichTextParts {
  const html = renderToStaticMarkup(
    createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, markdown)
  )
  return { html, text: richHtmlToPlainText(html) }
}
