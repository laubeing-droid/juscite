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

/**
 * 选区感知复制（批9-01 issue #91）：有选区只复制选区对应内容，无选区不默认复制整篇。
 *
 * 确定性映射：markdown 按空行切块（围栏代码块内空行不切）→ 每块经同一
 * renderWriteRichText 管线渲染出纯文本 → 与预览顶层元素 textContent 顺序对齐 →
 * 选区覆盖的元素换算回对应 markdown 块。块粒度切片保证结构不被切碎
 * （标题层级/段落/编号/粗体/表格整块搬运）；对不齐即报错（fail-closed，不猜）。
 */

const MARKDOWN_FENCE_OPEN = /^\s{0,3}(`{3,}|~{3,})/
const MARKDOWN_FENCE_CLOSE = /^\s{0,3}(`{3,}|~{3,})\s*$/

export function splitMarkdownBlocks(markdown: string): string[] {
  const blocks: string[] = []
  let current: string[] = []
  let fence: string | null = null
  for (const line of markdown.split('\n')) {
    if (fence === null) {
      const open = line.match(MARKDOWN_FENCE_OPEN)
      if (open) {
        if (current.length > 0) {
          blocks.push(current.join('\n'))
          current = []
        }
        fence = open[1]
        current.push(line)
        continue
      }
      if (line.trim() === '') {
        if (current.length > 0) {
          blocks.push(current.join('\n'))
          current = []
        }
        continue
      }
      current.push(line)
    } else {
      current.push(line)
      const close = line.match(MARKDOWN_FENCE_CLOSE)
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) {
        fence = null
      }
    }
  }
  if (current.length > 0) blocks.push(current.join('\n'))
  return blocks
}

function normalizeFragmentText(text: string): string {
  // 去除全部空白再比对：DOM textContent 不含块间/表格单元格分隔空白（如
  // "序号证据名称证明内容"），管线纯文本则含 \t/\n，两侧必须同一正则形。
  return text.replace(/\s+/g, '')
}

/** 顺序对齐：返回每个预览顶层元素对应的 markdown 块序号；对不齐返回 null。 */
function alignBlocksToRenderedTexts(blocks: string[], renderedTexts: string[]): number[] | null {
  const blockTexts = blocks.map((block) => normalizeFragmentText(renderWriteRichText(block).text))
  const map = new Array<number>(renderedTexts.length).fill(-1)
  let cursor = 0
  for (let i = 0; i < blockTexts.length; i++) {
    const target = blockTexts[i]
    if (target === '') {
      // 零渲染块（如 <hr>/链接引用定义）：与下一个空文本元素配对消费，否则跳过
      if (cursor < renderedTexts.length && normalizeFragmentText(renderedTexts[cursor]) === '') {
        map[cursor] = i
        cursor += 1
      }
      continue
    }
    let matched = false
    for (let take = 1; cursor + take - 1 < renderedTexts.length; take++) {
      const candidate = normalizeFragmentText(
        renderedTexts.slice(cursor, cursor + take).join('\n\n')
      )
      if (candidate === target) {
        for (let e = cursor; e < cursor + take; e++) map[e] = i
        cursor += take
        matched = true
        break
      }
    }
    if (!matched) return null
  }
  if (cursor !== renderedTexts.length) return null
  return map
}

export type SelectedFragmentResult =
  | { ok: true; fragment: string; wholeDocument: boolean }
  | { ok: false; reason: 'no-selection' | 'align-failed' }

export function extractSelectedMarkdownFragment(options: {
  markdown: string
  /** 预览顶层元素 textContent，依文档序 */
  renderedTexts: string[]
  /** 与 DOM 选区相交的预览顶层元素序号 */
  selectedRenderedIndexes: number[]
}): SelectedFragmentResult {
  const { markdown, renderedTexts, selectedRenderedIndexes } = options
  const blocks = splitMarkdownBlocks(markdown)
  if (blocks.length === 0 || selectedRenderedIndexes.length === 0) {
    return { ok: false, reason: 'no-selection' }
  }
  const map = alignBlocksToRenderedTexts(blocks, renderedTexts)
  if (map === null) return { ok: false, reason: 'align-failed' }
  const selectedBlocks = [
    ...new Set(selectedRenderedIndexes.map((index) => map[index]).filter((block) => block >= 0))
  ].sort((a, b) => a - b)
  if (selectedBlocks.length === 0) return { ok: false, reason: 'no-selection' }
  if (selectedBlocks.length === blocks.length) {
    // 全选 = 整篇原文，与既有整篇管线输入逐字节同源
    return { ok: true, fragment: markdown, wholeDocument: true }
  }
  return {
    ok: true,
    fragment: selectedBlocks.map((block) => blocks[block]).join('\n\n'),
    wholeDocument: false
  }
}
