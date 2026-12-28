import { useEffect, useMemo, useRef, type ReactElement } from 'react'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import { Bold, Italic, List, ListOrdered, type LucideIcon } from 'lucide-react'
import type { ComposerFileReference, ComposerMentionSource } from '../../lib/composer-file-references'
import { buildRichComposerExtensions } from './rmc-extensions'
import { resolveRichMentionItems, type RichMentionItem } from './rmc-mention-popup'

export { buildRichComposerExtensions } from './rmc-extensions'
export { resolveRichMentionItems, type RichMentionItem } from './rmc-mention-popup'

export type RichMessageComposerProps = {
  value: string
  onChange: (markdown: string) => void
  onSubmit: () => void
  disabled?: boolean
  placeholder?: string
  autoFocus?: boolean
  files?: ComposerFileReference[]
  entities?: ComposerMentionSource[]
  onAddFileReference?: (reference: ComposerFileReference) => void
  onKeyDown?: (event: KeyboardEvent) => boolean
}

const toolbarButtonClass =
  'flex h-7 w-7 items-center justify-center rounded-md text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink'

type ToolbarAction = {
  mark: string
  label: string
  title: string
  Icon: LucideIcon
  run: (editor: Editor) => void
}

const TOOLBAR_ACTIONS: ToolbarAction[] = [
  { mark: 'bold', label: '加粗', title: '加粗 (Ctrl+B)', Icon: Bold, run: (ed) => ed.chain().focus().toggleBold().run() },
  { mark: 'italic', label: '斜体', title: '斜体 (Ctrl+I)', Icon: Italic, run: (ed) => ed.chain().focus().toggleItalic().run() },
  { mark: 'bulletList', label: '无序列表', title: '无序列表', Icon: List, run: (ed) => ed.chain().focus().toggleBulletList().run() },
  { mark: 'orderedList', label: '有序列表', title: '有序列表', Icon: ListOrdered, run: (ed) => ed.chain().focus().toggleOrderedList().run() }
]

function RichComposerToolbar({ editor, disabled }: { editor: Editor; disabled: boolean }): ReactElement {
  return (
    <div className="flex items-center gap-1 px-1 pb-1">
      {TOOLBAR_ACTIONS.map(({ mark, label, title, Icon, run }) => (
        <button
          key={mark}
          type="button"
          aria-label={label}
          title={title}
          className={`${toolbarButtonClass} ${editor.isActive(mark) ? 'bg-ds-hover text-ds-ink' : ''}`}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(editor)}
        >
          <Icon className="h-3.5 w-3.5" strokeWidth={1.9} />
        </button>
      ))}
      <span className="text-[11px] text-ds-faint">@ 提及文件或实体</span>
    </div>
  )
}

export function RichMessageComposer(props: RichMessageComposerProps): ReactElement {
  const { value, onChange, onSubmit, disabled = false, placeholder = '', autoFocus = false, files = [], entities = [], onAddFileReference, onKeyDown } = props
  const propsRef = useRef({ value, files, entities, onChange, onSubmit, onAddFileReference, onKeyDown, placeholder })
  propsRef.current = { value, files, entities, onChange, onSubmit, onAddFileReference, onKeyDown, placeholder }

  const extensions = useMemo(
    () =>
      buildRichComposerExtensions({
        placeholder: propsRef.current.placeholder,
        resolveMentionItems: (query) => resolveRichMentionItems(query, propsRef.current.files, propsRef.current.entities),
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
      <RichComposerToolbar editor={editor} disabled={disabled} />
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
