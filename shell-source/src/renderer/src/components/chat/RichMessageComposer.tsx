/**
 * P12-W23 (A0511) 富文本提及编辑器。
 *
 * 复制自 OpenContracts frontend/src/components/threads/MessageComposer.tsx
 * （20261206_克隆，MIT），按施工单做四处适配：
 *  (1) 删除 Apollo 数据查询耦合（gql/useQuery/useMutation/useMe），数据改 props 受控
 *      （value/onChange/onSubmit/disabled/files/entities）。
 *  (2) 编辑器实例用 @tiptap/react useEditor，StarterKit+Link+Placeholder+Mention
 *      四扩展（^3.35.0，与原 frontend/package.json 同版本线）。
 *  (3) Markdown 序列化沿用原 serializer/deserializer（tiptap-markdown ^0.9.0），
 *      对外 value 始终 Markdown 字符串；只在内容差异时 setContent，不每键重置（保光标/IME）。
 *  (4) 文件/实体提及 chip 用 @tiptap/extension-mention 渲染，chip 数据属性保
 *      {type, id, revision}；Markdown 统一序列化为 [label](entity://kind/id)。
 * 原件的 styled-components/@floating-ui 样式与弹层定位按现壳 tailwind/fixed 定位
 * 口径改写；useChatMentionPicker 的键盘/高亮语义并入 mention 建议列表。
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { Markdown } from 'tiptap-markdown'
import { Bold, Italic, List, ListOrdered } from 'lucide-react'
import { Link } from '@tiptap/extension-link'
import { Mention, type MentionOptions } from '@tiptap/extension-mention'
import { Extension, mergeAttributes, type Extensions } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import {
  filterComposerMentionSources,
  formatComposerEntityHref,
  parseComposerEntityHref,
  splitComposerMentionQuery,
  type ComposerFileReference,
  type ComposerMentionKind,
  type ComposerMentionSource
} from '../../lib/composer-file-references'

/** @ 候选统一形态：文件与六类实体各一条；kind==='file' 时携带文件引用。 */
export type RichMentionItem = ComposerMentionSource & {
  file?: ComposerFileReference
}

export type RichMessageComposerProps = {
  /** 受控 Markdown 草稿；宿主成功发送后清空，失败保留。 */
  value: string
  /** Markdown 内容变更（每键同步）。 */
  onChange: (markdown: string) => void
  /** 兜底提交动作（外部键盘守卫未消费的 Enter）；宿主走同一 onSend 契约。 */
  onSubmit: () => void
  disabled?: boolean
  placeholder?: string
  autoFocus?: boolean
  /** @ 文件候选（现文件提及算法的索引面）。 */
  files?: ComposerFileReference[]
  /** @ 六类实体候选（suggestEntities 注入；未注入时纯文件行为）。 */
  entities?: ComposerMentionSource[]
  /** 选中文件候选后回填宿主引用列表（onAddFileReference 契约）。 */
  onAddFileReference?: (reference: ComposerFileReference) => void
  /** 接回宿主快捷键守卫（Escape/slash 菜单/Enter 发送/IME 不误提交）；返回 true=已处理。 */
  onKeyDown?: (event: KeyboardEvent) => boolean
}

/** 实体展示链接：entity://kind/id?rev=…（stable id 往返载体）。 */
function composerEntityHref(kind: string, id: string, revision?: string | null): string {
  return formatComposerEntityHref({ kind: kind as ComposerMentionKind, id, revision: revision ?? undefined })
}

/**
 * 扩展闭包（StarterKit+Markdown+Link+Placeholder+EntityMention+键守卫）。
 * 独立导出供测试/探针与组件同源复用（序列化往返断言不经过 React）。
 */
export function buildRichComposerExtensions(options: {
  placeholder?: string
  resolveMentionItems?: (query: string) => RichMentionItem[]
  onMentionFile?: (reference: ComposerFileReference) => void
  onRichKeyDown?: (event: KeyboardEvent) => boolean
  onRichSubmit?: () => void
} = {}): Extensions {
  const EntityMention = Mention.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        kind: {
          default: 'file' as ComposerMentionKind,
          // 无 data-mention-kind 时返回 null：由 parse 规则 getAttrs（entity:// 链接）或 default 兜底。
          // 不能 ?? 'file'——tiptap 会用非 null 的 attribute 解析结果覆盖规则 getAttrs。
          parseHTML: (element: HTMLElement) => element.getAttribute('data-mention-kind') as ComposerMentionKind | null,
          renderHTML: (attributes: Record<string, unknown>) =>
            attributes.kind ? { 'data-mention-kind': attributes.kind } : {}
        },
        revision: {
          default: null,
          parseHTML: (element: HTMLElement) => element.getAttribute('data-mention-revision'),
          renderHTML: (attributes: Record<string, unknown>) =>
            attributes.revision ? { 'data-mention-revision': attributes.revision } : {}
        }
      }
    },
    // 实体展示链接由 mention chip 消费；默认 span 规则保留。
    parseHTML() {
      return [
        ...(this.parent?.() ?? []),
        {
          tag: 'a[href^="entity://"]',
          priority: 1001,
          getAttrs: (rawElement) => {
            const element = rawElement as HTMLAnchorElement
            const parsed = parseComposerEntityHref(element.getAttribute('href') ?? '')
            if (!parsed) return false
            return {
              id: parsed.id,
              label: element.textContent || parsed.id,
              kind: parsed.kind,
              revision: parsed.revision ?? null
            }
          }
        }
      ]
    },
    renderHTML({ node, HTMLAttributes }) {
      // chip 数据属性保 {type, id, revision}（type=data-type=mention，id=data-id）。
      return [
        'span',
        mergeAttributes(HTMLAttributes, { 'data-type': 'mention' }),
        String(node.attrs.label ?? node.attrs.id ?? '')
      ]
    },
    addStorage() {
      return {
        markdown: {
          serialize: (state: { write: (value: string) => void }, node: { attrs: Record<string, unknown> }) => {
            const label = String(node.attrs.label ?? node.attrs.id ?? '').replaceAll(']', '\\]')
            state.write(`[${label}](${composerEntityHref(String(node.attrs.kind ?? 'file'), String(node.attrs.id ?? ''), node.attrs.revision as string | null | undefined)})`)
          }
        }
      }
    }
  })

  // 实体链接不落 link mark（避免 <a href="entity://…"> 再叠一层普通链接 mark）。
  const ComposerLink = Link.extend({
    parseHTML() {
      return [
        {
          tag: 'a[href]',
          getAttrs: (rawElement) => {
            const href = (rawElement as HTMLAnchorElement).getAttribute('href') ?? ''
            return href.startsWith('entity://') ? false : {}
          }
        }
      ]
    }
  })

  // 宿主守卫 priority 150 排在 Mention(101)/Commands keymap(100) 之前：不带此优先级
  // 时 StarterKit 的 keymap（Enter→splitBlock）会先吃掉 Enter，宿主守卫与兜底提交
  // 永远收不到（真机同样复现）。suggestion 打开时经注入的 pluginKey 探测 active，
  // 让位给 suggestion（方向键/回车先选候选）。
  const suggestionPluginKey = new PluginKey('richComposerMentionSuggestion')
  const keyGuard = Extension.create({
    name: 'richComposerKeyGuard',
    priority: 150,
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            handleKeyDown: (view, event) => {
              const suggestionActive = Boolean(suggestionPluginKey.getState(view.state)?.active)
              if (!suggestionActive) {
                if (options.onRichKeyDown?.(event)) return true
                // 兜底提交：Enter（非 Shift、非 IME、无修饰键）；Ctrl/Cmd+Enter 与现守卫一致不发送。
                if (
                  event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey &&
                  !event.isComposing && event.keyCode !== 229
                ) {
                  event.preventDefault()
                  options.onRichSubmit?.()
                  return true
                }
              }
              return false
            }
          }
        })
      ]
    }
  })

  const mentionExtension = EntityMention.configure({
    HTMLAttributes: {
      class: 'composer-mention rounded bg-ds-hover px-1 py-0.5 text-[13px] font-medium text-accent'
    },
    suggestion: {
      char: '@',
      pluginKey: suggestionPluginKey,
      items: ({ query }) => options.resolveMentionItems?.(query) ?? [],
      command: ({ editor, range, props }) => {
        const item = props as RichMentionItem
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent([
            {
              type: 'mention',
              attrs: {
                id: item.id,
                label: item.label,
                kind: item.kind,
                ...(item.revision ? { revision: item.revision } : {})
              }
            },
            { type: 'text', text: ' ' }
          ])
          .run()
        if (item.file) options.onMentionFile?.(item.file)
      },
      ...buildMentionPopup()
    } as Partial<MentionOptions['suggestion']>
  })

  return [
    StarterKit.configure({ codeBlock: false, blockquote: false, link: false }),
    Markdown.configure({ html: false, linkify: false, breaks: true }),
    ComposerLink.configure({
      openOnClick: false,
      autolink: true,
      HTMLAttributes: { class: 'composer-mention-link underline' }
    }),
    Placeholder.configure({ placeholder: options.placeholder ?? '' }),
    mentionExtension,
    keyGuard
  ]
}

/** @ 实体查询：'#类目' 限定（'@file' 只出文件），文本近名过滤；无实体时纯文件行为。 */
export function resolveRichMentionItems(
  query: string,
  files: ComposerFileReference[],
  entities: ComposerMentionSource[]
): RichMentionItem[] {
  const { category } = splitComposerMentionQuery(query)
  const fileItems: RichMentionItem[] = filterComposerMentionSources(
    files.map((file) => ({
      kind: 'file' as const,
      id: file.relativePath,
      label: file.name,
      context: file.relativePath,
      file
    })),
    query
  )
  const entityItems: RichMentionItem[] = entities.length > 0
    ? filterComposerMentionSources(
        entities.filter((entity) => entity.kind !== 'file'),
        query
      )
    : []
  // 类目限定时只出该类目；混合时文件在前、实体在后。
  return (category === 'file' ? fileItems : [...fileItems, ...entityItems]).slice(0, 20)
}

/** mention 建议弹层（键盘/高亮语义并入 useChatMentionPicker：上下移动、回车选择、Esc 吞掉不误提交）。 */
type MentionPopupHandlers = {
  onStart?: (props: MentionPopupProps) => void
  onUpdate?: (props: MentionPopupProps) => void
  onKeyDown?: (props: { event: KeyboardEvent }) => boolean
  onExit?: () => void
}

function buildMentionPopup(): { render: () => MentionPopupHandlers } {
  return {
    render: (): MentionPopupHandlers => {
      const host = document.createElement('div')
      host.setAttribute('data-rich-mention-popup', '')
      host.style.position = 'absolute'
      host.style.zIndex = '60'
      document.body.appendChild(host)
      let list: MentionListHandle | null = null
      return {
        onStart: (props: MentionPopupProps) => {
          list = createMentionList(props.items, (item) => props.command(item))
          host.appendChild(list.element)
          positionPopup(host, props.clientRect)
        },
        onUpdate: (props: MentionPopupProps) => {
          list?.update(props.items)
          positionPopup(host, props.clientRect)
        },
        onKeyDown: ({ event }: { event: KeyboardEvent }) => {
          if (event.key === 'Escape') return true
          return list?.onKeyDown(event) ?? false
        },
        onExit: () => {
          list?.destroy()
          list = null
          host.remove()
        }
      }
    }
  }
}

type MentionPopupProps = {
  clientRect?: (() => DOMRect | null) | null
  items: RichMentionItem[]
  command: (item: RichMentionItem) => void
}

function positionPopup(host: HTMLElement, clientRect: MentionPopupProps['clientRect']): void {
  const rect = clientRect?.()
  if (!rect) return
  host.style.left = `${rect.left}px`
  host.style.top = `${rect.bottom + 8}px`
}

type MentionListHandle = {
  element: HTMLElement
  update: (items: RichMentionItem[]) => void
  destroy: () => void
  onKeyDown: (event: KeyboardEvent) => boolean
}

/** 简单高亮列表：上下键移动、回车/点击选择；语义并入 useChatMentionPicker。 */
function createMentionList(initialItems: RichMentionItem[], select: (item: RichMentionItem) => void): MentionListHandle {
  let items = initialItems
  let index = 0
  const element = document.createElement('div')
  element.setAttribute('data-rich-mention-list', '')
  element.className = 'ds-card-strong max-h-72 w-80 overflow-y-auto rounded-xl p-1.5 text-[13px] shadow-lg'
  const render = (): void => {
    while (element.firstChild) element.removeChild(element.firstChild)
    if (items.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'px-3 py-2 text-ds-faint'
      empty.textContent = '无匹配候选'
      element.appendChild(empty)
      return
    }
    items.forEach((item, itemIndex) => {
      const row = document.createElement('button')
      row.type = 'button'
      row.setAttribute('data-rich-mention-item', item.kind)
      row.className = itemIndex === index
        ? 'flex w-full flex-col items-start rounded-lg px-2.5 py-2 text-left text-ds-ink bg-ds-hover'
        : 'flex w-full flex-col items-start rounded-lg px-2.5 py-2 text-left text-ds-muted hover:text-ds-ink'
      const title = document.createElement('span')
      title.className = 'w-full truncate font-semibold'
      title.textContent = item.label
      const subtitle = document.createElement('span')
      subtitle.className = 'w-full truncate text-[12px] text-ds-faint'
      subtitle.textContent = item.kind === 'file'
        ? (item.file?.relativePath ?? item.context ?? item.id)
        : `${item.kind}${item.context ? ` · ${item.context}` : ''}`
      row.append(title, subtitle)
      row.addEventListener('mousedown', (event) => event.preventDefault())
      row.addEventListener('click', () => select(item))
      element.appendChild(row)
    })
  }
  render()
  return {
    element,
    update: (next) => {
      items = next
      index = 0
      render()
    },
    destroy: () => {
      while (element.firstChild) element.removeChild(element.firstChild)
    },
    onKeyDown: (event) => {
      if (event.key === 'ArrowDown' && items.length > 0) {
        index = (index + 1) % items.length
        render()
        return true
      }
      if (event.key === 'ArrowUp' && items.length > 0) {
        index = index === 0 ? items.length - 1 : index - 1
        render()
        return true
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && items[index]) {
        select(items[index])
        return true
      }
      return false
    }
  }
}

const toolbarButtonClass =
  'flex h-7 w-7 items-center justify-center rounded-md text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink'

export function RichMessageComposer({
  value,
  onChange,
  onSubmit,
  disabled = false,
  placeholder = '',
  autoFocus = false,
  files = [],
  entities = [],
  onAddFileReference,
  onKeyDown
}: RichMessageComposerProps): ReactElement {
  // 回调/候选经 ref 读取最新值：扩展闭包只在挂载时创建一次，编辑器实例与草稿不随重渲染重建。
  const propsRef = useRef({ value, files, entities, onChange, onSubmit, onAddFileReference, onKeyDown, placeholder })
  propsRef.current = { value, files, entities, onChange, onSubmit, onAddFileReference, onKeyDown, placeholder }

  const extensions = useMemo(
    () =>
      buildRichComposerExtensions({
        placeholder: propsRef.current.placeholder,
        resolveMentionItems: (query) =>
          resolveRichMentionItems(query, propsRef.current.files, propsRef.current.entities),
        onMentionFile: (reference) => propsRef.current.onAddFileReference?.(reference),
        onRichKeyDown: (event) => Boolean(propsRef.current.onKeyDown?.(event)),
        onRichSubmit: () => propsRef.current.onSubmit()
      }),
    []
  )

  const editor = useEditor({
    extensions,
    autofocus: autoFocus,
    editable: !disabled,
    content: value,
    onUpdate: ({ editor: instance }) => {
      const markdown = getEditorMarkdown(instance)
      if (markdown !== null) propsRef.current.onChange(markdown)
    }
  })

  // 受控 value 同步：仅在宿主值与编辑器序列化结果不同时 setContent
  // （不每键重置，保光标/IME；发送失败草稿保留、成功清空都由宿主 value 驱动）。
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const current = getEditorMarkdown(editor)
    if (current !== null && current !== value) editor.commands.setContent(value, { emitUpdate: false })
  }, [editor, value])

  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.setEditable(!disabled)
  }, [editor, disabled])

  if (!editor) {
    return <div className="min-h-[40px] px-1 py-0.5 text-[14.5px] text-ds-faint" data-rich-composer-loading />
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col" data-rich-composer>
      <div className="flex items-center gap-1 px-1 pb-1">
        <button
          type="button"
          aria-label="加粗"
          title="加粗 (Ctrl+B)"
          className={`${toolbarButtonClass} ${editor.isActive('bold') ? 'bg-ds-hover text-ds-ink' : ''}`}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => editor.chain().focus().toggleBold().run()}
        >
          <Bold className="h-3.5 w-3.5" strokeWidth={1.9} />
        </button>
        <button
          type="button"
          aria-label="斜体"
          title="斜体 (Ctrl+I)"
          className={`${toolbarButtonClass} ${editor.isActive('italic') ? 'bg-ds-hover text-ds-ink' : ''}`}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        >
          <Italic className="h-3.5 w-3.5" strokeWidth={1.9} />
        </button>
        <button
          type="button"
          aria-label="无序列表"
          title="无序列表"
          className={`${toolbarButtonClass} ${editor.isActive('bulletList') ? 'bg-ds-hover text-ds-ink' : ''}`}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
        >
          <List className="h-3.5 w-3.5" strokeWidth={1.9} />
        </button>
        <button
          type="button"
          aria-label="有序列表"
          title="有序列表"
          className={`${toolbarButtonClass} ${editor.isActive('orderedList') ? 'bg-ds-hover text-ds-ink' : ''}`}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered className="h-3.5 w-3.5" strokeWidth={1.9} />
        </button>
        <span className="text-[11px] text-ds-faint">@ 提及文件或实体</span>
      </div>
      <EditorContent
        editor={editor}
        className="min-h-[40px] max-h-44 overflow-y-auto px-1 py-0.5 text-[14.5px] leading-[1.45] text-ds-ink"
      />
    </div>
  )
}

function getEditorMarkdown(editor: Editor): string | null {
  try {
    const storage = editor.storage as { markdown?: { getMarkdown?: () => string } }
    return storage.markdown?.getMarkdown?.() ?? null
  } catch {
    return null
  }
}
