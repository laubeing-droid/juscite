import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { Markdown } from 'tiptap-markdown'
import { Link } from '@tiptap/extension-link'
import { Mention, type MentionOptions } from '@tiptap/extension-mention'
import { Extension, mergeAttributes, type Extensions } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import {
  formatComposerEntityHref,
  parseComposerEntityHref,
  type ComposerFileReference,
  type ComposerMentionKind
} from '../../lib/composer-file-references'
import { buildMentionPopup, type RichMentionItem } from './rmc-mention-popup'

function composerEntityHref(kind: string, id: string, revision?: string | null): string {
  return formatComposerEntityHref({ kind: kind as ComposerMentionKind, id, revision: revision ?? undefined })
}

function createEntityMentionExtension() {
  return Mention.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        kind: {
          default: 'file' as ComposerMentionKind,
          parseHTML: (el: HTMLElement) => el.getAttribute('data-mention-kind') as ComposerMentionKind | null,
          renderHTML: (attrs: Record<string, unknown>) => (attrs.kind ? { 'data-mention-kind': attrs.kind } : {})
        },
        revision: {
          default: null,
          parseHTML: (el: HTMLElement) => el.getAttribute('data-mention-revision'),
          renderHTML: (attrs: Record<string, unknown>) => (attrs.revision ? { 'data-mention-revision': attrs.revision } : {})
        }
      }
    },
    parseHTML() {
      return [
        ...(this.parent?.() ?? []),
        {
          tag: 'a[href^="entity://"]',
          priority: 1001,
          getAttrs: (rawElement) => {
            const el = rawElement as HTMLAnchorElement
            const parsed = parseComposerEntityHref(el.getAttribute('href') ?? '')
            if (!parsed) return false
            return { id: parsed.id, label: el.textContent || parsed.id, kind: parsed.kind, revision: parsed.revision ?? null }
          }
        }
      ]
    },
    renderHTML({ node, HTMLAttributes }) {
      return ['span', mergeAttributes(HTMLAttributes, { 'data-type': 'mention' }), String(node.attrs.label ?? node.attrs.id ?? '')]
    },
    addStorage() {
      return {
        markdown: {
          serialize: (state: { write: (value: string) => void }, node: { attrs: Record<string, unknown> }) => {
            const label = String(node.attrs.label ?? node.attrs.id ?? '').replaceAll(']', '\\]')
            const href = composerEntityHref(String(node.attrs.kind ?? 'file'), String(node.attrs.id ?? ''), node.attrs.revision as string | null | undefined)
            state.write(`[${label}](${href})`)
          }
        }
      }
    }
  })
}

function createComposerLinkExtension() {
  return Link.extend({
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
}

function createKeyGuardExtension(
  suggestionPluginKey: PluginKey,
  onRichKeyDown?: (event: KeyboardEvent) => boolean,
  onRichSubmit?: () => void
) {
  return Extension.create({
    name: 'richComposerKeyGuard',
    priority: 150,
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            handleKeyDown: (view, event) => {
              if (Boolean(suggestionPluginKey.getState(view.state)?.active)) return false
              if (onRichKeyDown?.(event)) return true
              if (
                event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey &&
                !event.isComposing && event.keyCode !== 229
              ) {
                event.preventDefault()
                onRichSubmit?.()
                return true
              }
              return false
            }
          }
        })
      ]
    }
  })
}

export function buildRichComposerExtensions(options: {
  placeholder?: string
  resolveMentionItems?: (query: string) => RichMentionItem[]
  onMentionFile?: (reference: ComposerFileReference) => void
  onRichKeyDown?: (event: KeyboardEvent) => boolean
  onRichSubmit?: () => void
} = {}): Extensions {
  const suggestionPluginKey = new PluginKey('richComposerMentionSuggestion')
  const mentionExtension = createEntityMentionExtension().configure({
    HTMLAttributes: { class: 'composer-mention rounded bg-ds-hover px-1 py-0.5 text-[13px] font-medium text-accent' },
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
              attrs: { id: item.id, label: item.label, kind: item.kind, ...(item.revision ? { revision: item.revision } : {}) }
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
    createComposerLinkExtension().configure({
      openOnClick: false,
      autolink: true,
      HTMLAttributes: { class: 'composer-mention-link underline' }
    }),
    Placeholder.configure({ placeholder: options.placeholder ?? '' }),
    mentionExtension,
    createKeyGuardExtension(suggestionPluginKey, options.onRichKeyDown, options.onRichSubmit)
  ]
}
