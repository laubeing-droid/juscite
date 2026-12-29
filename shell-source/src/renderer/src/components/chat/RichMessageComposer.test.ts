// @vitest-environment jsdom
// P12-W23 (A0511/A0722) 富文本编辑器与实体提及：合成材料断言序列化往返、
// stable ids、IME 守卫、失败保草稿与候选注入面。真 Editor（jsdom）不经过 React。
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Editor } from '@tiptap/core'
import {
  buildRichComposerExtensions,
  RichMessageComposer,
  resolveRichMentionItems,
  type RichMentionItem
} from './RichMessageComposer'
import { FloatingComposer } from './FloatingComposer'
import { useChatStore } from '../../store/chat-store'
import {
  formatComposerEntityHref,
  parseComposerEntityHref,
  splitComposerMentionQuery,
  type ComposerFileReference,
  type ComposerMentionSource
} from '../../lib/composer-file-references'

const syntheticFiles: ComposerFileReference[] = [
  { path: '/repo/docs/plan draft.md', relativePath: 'docs/plan draft.md', name: 'plan draft.md' },
  { path: '/repo/卷宗/"证据清单".md', relativePath: '卷宗/"证据清单".md', name: '"证据清单".md' }
]

const syntheticEntities: ComposerMentionSource[] = [
  { kind: 'agent', id: 'agent-lit', label: '诉讼助理甲', context: '全局' },
  { kind: 'library', id: 'lib-fa', label: '法规库甲', context: '本地库' },
  { kind: 'document', id: 'doc-1', label: '合同审查意见', revision: '7', context: '库甲 · 合同卷' },
  { kind: 'document', id: 'doc-2', label: '合同审查意见', revision: '3', context: '库乙 · 劳动卷' },
  { kind: 'annotation', id: 'ann-9', label: '第12条批注', context: '合同审查意见' },
  { kind: 'user', id: 'user-lawyer', label: '承办律师' }
]

function makeEditor(markdown = '', options: Parameters<typeof buildRichComposerExtensions>[0] = {}): Editor {
  return new Editor({
    extensions: buildRichComposerExtensions({ placeholder: '写信', ...options }),
    content: markdown
  })
}

function editorMarkdown(editor: Editor): string {
  const storage = editor.storage as { markdown?: { getMarkdown: () => string } }
  return storage.markdown?.getMarkdown() ?? ''
}

describe('RichMessageComposer markdown round-trip (P12-W23)', () => {
  it('round-trips bold/italic/lists/links with mention stable ids (type+id+revision)', () => {
    const editor = makeEditor()
    const source = [
      '开头 **加粗** 和 *斜体* 与 [法条链接](https://example.com/falv)',
      '',
      '- 列表项甲',
      '- 列表项乙',
      '',
      '提及 [甲文档](entity://document/doc-1?rev=7) 与 [乙文档](entity://document/doc-2)',
      '',
      '文件 [plan draft.md](entity://file/docs%2Fplan%20draft.md)'
    ].join('\n')
    editor.commands.setContent(source)
    const first = editorMarkdown(editor)
    // 再经 setContent 往返一次：内容与 stable ids 稳定。
    editor.commands.setContent(first)
    expect(editorMarkdown(editor)).toBe(first)

    const mentions: Array<Record<string, unknown>> = []
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'mention') mentions.push({ ...node.attrs })
      return true
    })
    expect(mentions).toHaveLength(3)
    expect(mentions[0]).toMatchObject({ id: 'doc-1', kind: 'document', revision: '7', label: '甲文档' })
    expect(mentions[1]).toMatchObject({ id: 'doc-2', kind: 'document' })
    expect(mentions[2]).toMatchObject({ id: 'docs/plan draft.md', kind: 'file' })
    // chip 数据属性保 {type, id, revision}。
    const html = editor.getHTML()
    expect(html).toContain('data-type="mention"')
    expect(html).toContain('data-mention-revision="7"')
    editor.destroy()
  })

  it('keeps entity hrefs stable across encode/decode including parens and CJK', () => {
    const href = formatComposerEntityHref({ kind: 'document', id: '甲(乙)卷 doc', revision: '2026.1' })
    expect(href).not.toContain('(')
    const parsed = parseComposerEntityHref(href)
    expect(parsed).toEqual({ kind: 'document', id: '甲(乙)卷 doc', revision: '2026.1' })
    expect(parseComposerEntityHref('https://example.com/normal')).toBeNull()
    expect(splitComposerMentionQuery('document#合同')).toEqual({ category: 'document', text: '合同' })
    expect(splitComposerMentionQuery('合同')).toEqual({ text: '合同' })
  })

  it('guards IME composition from submit and keeps draft on failure (no clear by editor)', () => {
    let submitted = 0
    const editor = makeEditor('发送失败时草稿必须保留', { onRichSubmit: () => { submitted += 1 } })
    const dom = editor.view.dom
    // IME 组合期 Enter：不提交（真 compose 事件走 keyCode 229/isComposing）。
    dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }))
    dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true }))
    expect(submitted).toBe(0)
    expect(editor.getText()).toContain('草稿必须保留')
    // Ctrl+Enter 与现守卫一致不发送。
    dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
    expect(submitted).toBe(0)
    // 非 IME Enter 提交：走同一 onSend 契约，编辑器不自行清空（清空由宿主成功路径驱动）。
    dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(submitted).toBe(1)
    expect(editor.getText()).toContain('草稿必须保留')
    // 宿主成功路径 setInput('') → 受控 value='' → 编辑器清空；value 不变则不动（光标不跳动）。
    editor.commands.setContent('', { emitUpdate: false })
    expect(editor.isEmpty).toBe(true)
    editor.destroy()
  })

  it('lists file-only candidates without entities and six-kind candidates when injected', () => {
    // 无 suggestEntities：@ 只列文件。
    const fileOnly = resolveRichMentionItems('', syntheticFiles, [])
    expect(fileOnly.length).toBeGreaterThan(0)
    expect(fileOnly.every((item: RichMentionItem) => item.kind === 'file')).toBe(true)
    // 注入后六类实体按类目出现；类目限定只出该类目。
    const all = resolveRichMentionItems('', syntheticFiles, syntheticEntities)
    const kinds = new Set(all.map((item) => item.kind))
    for (const kind of ['file', 'agent', 'library', 'document', 'annotation', 'user'] as const) {
      expect(kinds.has(kind)).toBe(true)
    }
    const documents = resolveRichMentionItems('document#合同', syntheticFiles, syntheticEntities)
    expect(documents.length).toBeGreaterThanOrEqual(2)
    expect(documents.every((item) => item.kind === 'document')).toBe(true)
    // 跨库同标题显示上下文（重名两文档分别可引用）。
    const contexts = documents.map((item) => item.context ?? '')
    expect(contexts.some((context) => context.includes('库甲'))).toBe(true)
    expect(contexts.some((context) => context.includes('库乙'))).toBe(true)
    // 无权实体不出现在候选（候选集由宿主有权读面过滤，未注入即不存在）。
    const names = all.map((item) => item.label)
    expect(names).not.toContain('未授权实体')
    // 含引号/空格文件名的近名筛选。
    const quoted = resolveRichMentionItems('证据', syntheticFiles, [])
    expect(quoted.some((item) => item.id === '卷宗/"证据清单".md')).toBe(true)
  })
})

describe('RichMessageComposer controlled value (P12-W23)', () => {
  it('clears only when host value is cleared; same value never resets content', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    const container = document.createElement('div')
    document.body.appendChild(container)
    let current = '保留 **草稿** 不动'
    const root = createRoot(container)
    await act(async () => {
      root.render(createElement(RichMessageComposer, {
        value: current,
        onChange: () => undefined,
        onSubmit: () => undefined,
        placeholder: '合成输入'
      }))
    })
    const prosemirror = container.querySelector('.ProseMirror')
    expect(prosemirror).not.toBeNull()
    expect(container.textContent).toContain('保留')
    const boldCount = container.querySelectorAll('strong').length
    expect(boldCount).toBeGreaterThanOrEqual(1)
    // 同一 value 重渲染（宿主失败路径不改草稿）：编辑器内容原样保留。
    await act(async () => {
      root.render(createElement(RichMessageComposer, {
        value: current,
        onChange: () => undefined,
        onSubmit: () => undefined,
        placeholder: '合成输入'
      }))
    })
    expect(container.textContent).toContain('保留')
    expect(container.querySelectorAll('strong').length).toBe(boldCount)
    // 成功发送：宿主 value='' → 编辑器清空。
    current = ''
    await act(async () => {
      root.render(createElement(RichMessageComposer, {
        value: current,
        onChange: () => undefined,
        onSubmit: () => undefined,
        placeholder: '合成输入'
      }))
    })
    expect(container.querySelector('.ProseMirror')?.textContent ?? '').toBe('')
    await act(async () => { root.unmount() })
    container.remove()
  })

  it('renders toolbar after mount; FloatingComposer rich mode replaces textarea', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () => {
      root.render(createElement(RichMessageComposer, {
        value: '',
        onChange: () => undefined,
        onSubmit: () => undefined,
        placeholder: ''
      }))
    })
    expect(container.querySelector('[aria-label="加粗"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="斜体"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="无序列表"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="有序列表"]')).not.toBeNull()
    await act(async () => { root.unmount() })
    container.remove()

    useChatStore.setState({
      activeThreadId: 'thr_rich',
      activeThreadGoal: null,
      route: 'chat',
      workspaceRoot: '/repo',
      activeClawChannelId: '',
      clawChannels: []
    })
    const baseProps = {
      input: '正文',
      setInput: () => undefined,
      mode: 'agent' as const,
      setMode: () => undefined,
      busy: false,
      runtimeReady: true,
      hasActiveThread: true,
      composerModel: 'auto',
      composerPickList: ['auto'],
      onComposerModelChange: () => undefined,
      queuedMessages: [],
      onRemoveQueuedMessage: () => undefined,
      onSend: () => undefined,
      onInterrupt: () => undefined,
      attachmentUploadEnabled: false,
      webAccessAvailable: false
    }
    const richHtml = renderToStaticMarkup(createElement(FloatingComposer, { ...baseProps, rich: true }))
    expect(richHtml).toContain('data-rich-composer')
    expect(richHtml).not.toContain('<textarea')
    const plainHtml = renderToStaticMarkup(createElement(FloatingComposer, baseProps))
    expect(plainHtml).toContain('<textarea')
  })
})
