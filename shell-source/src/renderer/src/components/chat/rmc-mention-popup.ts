import {
  filterComposerMentionSources,
  splitComposerMentionQuery,
  type ComposerFileReference,
  type ComposerMentionSource
} from '../../lib/composer-file-references'

export type RichMentionItem = ComposerMentionSource & {
  file?: ComposerFileReference
}

type MentionPopupProps = {
  clientRect?: (() => DOMRect | null) | null
  items: RichMentionItem[]
  command: (item: RichMentionItem) => void
}

type MentionPopupHandlers = {
  onStart?: (props: MentionPopupProps) => void
  onUpdate?: (props: MentionPopupProps) => void
  onKeyDown?: (props: { event: KeyboardEvent }) => boolean
  onExit?: () => void
}

type MentionListHandle = {
  element: HTMLElement
  update: (items: RichMentionItem[]) => void
  destroy: () => void
  onKeyDown: (event: KeyboardEvent) => boolean
}

export function resolveRichMentionItems(
  query: string,
  files: ComposerFileReference[],
  entities: ComposerMentionSource[]
): RichMentionItem[] {
  const { category } = splitComposerMentionQuery(query)
  const fileItems: RichMentionItem[] = filterComposerMentionSources(
    files.map((file) => ({ kind: 'file' as const, id: file.relativePath, label: file.name, context: file.relativePath, file })),
    query
  )
  const entityItems: RichMentionItem[] = entities.length > 0
    ? filterComposerMentionSources(entities.filter((entity) => entity.kind !== 'file'), query)
    : []
  return (category === 'file' ? fileItems : [...fileItems, ...entityItems]).slice(0, 20)
}

export function buildMentionPopup(): { render: () => MentionPopupHandlers } {
  return {
    render: (): MentionPopupHandlers => {
      const host = document.createElement('div')
      host.setAttribute('data-rich-mention-popup', '')
      host.style.position = 'absolute'
      host.style.zIndex = '60'
      document.body.appendChild(host)
      let list: MentionListHandle | null = null
      return {
        onStart: (props) => {
          list = createMentionList(props.items, (item) => props.command(item))
          host.appendChild(list.element)
          positionPopup(host, props.clientRect)
        },
        onUpdate: (props) => {
          list?.update(props.items)
          positionPopup(host, props.clientRect)
        },
        onKeyDown: ({ event }) => (event.key === 'Escape' ? true : list?.onKeyDown(event) ?? false),
        onExit: () => {
          list?.destroy()
          list = null
          host.remove()
        }
      }
    }
  }
}

function positionPopup(host: HTMLElement, clientRect: MentionPopupProps['clientRect']): void {
  const rect = clientRect?.()
  if (!rect) return
  host.style.left = `${rect.left}px`
  host.style.top = `${rect.bottom + 8}px`
}

function renderMentionListItems(
  element: HTMLElement,
  items: RichMentionItem[],
  activeIndex: number,
  select: (item: RichMentionItem) => void
): void {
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
    row.className = itemIndex === activeIndex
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

function createMentionList(initialItems: RichMentionItem[], select: (item: RichMentionItem) => void): MentionListHandle {
  let items = initialItems
  let index = 0
  const element = document.createElement('div')
  element.setAttribute('data-rich-mention-list', '')
  element.className = 'ds-card-strong max-h-72 w-80 overflow-y-auto rounded-xl p-1.5 text-[13px] shadow-lg'
  const render = (): void => renderMentionListItems(element, items, index, select)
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
