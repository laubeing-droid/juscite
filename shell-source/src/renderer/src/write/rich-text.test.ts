import { describe, expect, it } from 'vitest'
import {
  extractSelectedMarkdownFragment,
  renderWriteRichText,
  splitMarkdownBlocks
} from './rich-text'

// 批9-01（issue #91）选区感知复制：块切分/选区→markdown 片段提取的单测。
// renderedTexts 以「同管线逐块渲染纯文本」为对齐基准（与组件传 preview 顶层
// textContent 等价的已对齐场景）；错位场景单独构造 align-failed。

const THREE_SECTIONS = [
  '# 民事起诉状',
  '',
  '**原告：** 张三。',
  '',
  '## 诉讼请求',
  '',
  '1. 判令支付货款 **125,000 元**；',
  '2. 承担诉讼费。',
  '',
  '## 事实与理由',
  '',
  '被告拖欠货款。',
  '',
  '## 证据清单',
  '',
  '| 序号 | 证据 |',
  '| --- | --- |',
  '| 1 | 《购销合同》 |'
].join('\n')

/** 与预览 DOM 等价的已对齐场景：逐块同管线渲染纯文本 */
function alignedTexts(markdown: string): string[] {
  return splitMarkdownBlocks(markdown).map((block) => renderWriteRichText(block).text)
}

describe('splitMarkdownBlocks', () => {
  it('按空行切块', () => {
    expect(splitMarkdownBlocks('# 标题\n\n段落一\n\n段落二')).toEqual([
      '# 标题',
      '段落一',
      '段落二'
    ])
  })

  it('围栏代码块内空行不切块', () => {
    expect(splitMarkdownBlocks('段落\n\n```js\nconst a = 1\n\nconst b = 2\n```\n\n尾段')).toEqual([
      '段落',
      '```js\nconst a = 1\n\nconst b = 2\n```',
      '尾段'
    ])
  })

  it('未闭合围栏整块收纳', () => {
    expect(splitMarkdownBlocks('前段\n\n```text\n无闭合')).toEqual(['前段', '```text\n无闭合'])
  })

  it('空输入得空数组', () => {
    expect(splitMarkdownBlocks('')).toEqual([])
    expect(splitMarkdownBlocks('\n\n  \n\n')).toEqual([])
  })
})

describe('extractSelectedMarkdownFragment', () => {
  const texts = alignedTexts(THREE_SECTIONS)
  // 三节样张 = 8 个块/元素：h1 / 原告段 / 诉讼请求 h2 / 编号 ol / 事实 h2 / 段落 / 证据 h2 / 表格
  it('选中中间一节只返回该节 markdown 原文（块粒度保结构）', () => {
    const result = extractSelectedMarkdownFragment({
      markdown: THREE_SECTIONS,
      renderedTexts: texts,
      selectedRenderedIndexes: [2, 3]
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.wholeDocument).toBe(false)
      expect(result.fragment).toContain('## 诉讼请求')
      expect(result.fragment).toContain('**125,000 元**')
      expect(result.fragment).not.toContain('# 民事起诉状')
      expect(result.fragment).not.toContain('## 事实与理由')
      expect(result.fragment).not.toContain('| 1 | 《购销合同》 |')
    }
  })

  it('选中首尾跨多节返回对应块序拼接', () => {
    const result = extractSelectedMarkdownFragment({
      markdown: THREE_SECTIONS,
      renderedTexts: texts,
      selectedRenderedIndexes: [0, 7]
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.fragment).toContain('# 民事起诉状')
      expect(result.fragment).toContain('| 1 | 《购销合同》 |')
      expect(result.fragment).not.toContain('## 诉讼请求')
    }
  })

  it('全选返回整篇原文（wholeDocument=true，输入逐字节同源）', () => {
    const result = extractSelectedMarkdownFragment({
      markdown: THREE_SECTIONS,
      renderedTexts: texts,
      selectedRenderedIndexes: [0, 1, 2, 3, 4, 5, 6, 7]
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.wholeDocument).toBe(true)
      expect(result.fragment).toBe(THREE_SECTIONS)
    }
  })

  it('无选区 fail-closed（no-selection）', () => {
    const result = extractSelectedMarkdownFragment({
      markdown: THREE_SECTIONS,
      renderedTexts: texts,
      selectedRenderedIndexes: []
    })
    expect(result).toEqual({ ok: false, reason: 'no-selection' })
  })

  it('元素文本与渲染对不齐 fail-closed（align-failed，不猜）', () => {
    const result = extractSelectedMarkdownFragment({
      markdown: THREE_SECTIONS,
      renderedTexts: ['不相关元素'],
      selectedRenderedIndexes: [0]
    })
    expect(result).toEqual({ ok: false, reason: 'align-failed' })
  })

  it('零渲染块（hr）与空文本元素配对对齐', () => {
    const markdown = '---\n\n## 诉讼请求\n\n被告拖欠货款。'
    const result = extractSelectedMarkdownFragment({
      markdown,
      renderedTexts: alignedTexts(markdown),
      selectedRenderedIndexes: [0]
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.wholeDocument).toBe(false)
      expect(result.fragment).toBe('---')
    }
  })

  it('真实 DOM textContent 形态（表格单元格零分隔空白）仍对齐', () => {
    // DOM textContent 直接拼接文本节点：单元格间无分隔、块级元素间无分隔——
    // 与管线纯文本（含 \t/\n）不同形，对齐比对必须去全部空白。
    const domTexts = [
      '民事起诉状',
      '原告： 张三。',
      '诉讼请求',
      '\n判令支付货款 125,000 元；\n承担诉讼费。',
      '事实与理由',
      '被告拖欠货款。',
      '证据清单',
      '序号证据1《购销合同》'
    ]
    const result = extractSelectedMarkdownFragment({
      markdown: THREE_SECTIONS,
      renderedTexts: domTexts,
      selectedRenderedIndexes: [2, 3]
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.wholeDocument).toBe(false)
      expect(result.fragment).toContain('## 诉讼请求')
      expect(result.fragment).not.toContain('# 民事起诉状')
    }
  })
})
