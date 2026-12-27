import { useEffect, useRef, type ReactElement } from 'react'
import { Compartment, EditorSelection, EditorState } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { bracketMatching, indentOnInput } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { drawSelection, EditorView, highlightActiveLine, keymap } from '@codemirror/view'
import { writeMarkdownLivePreviewExtensions } from '../../write/markdown-live-preview'
import {
  buildEditorTheme, buildInteractionExtensions, buildWriteInlineCompletionExt,
  expandWriteTemplateShortcut, externalValueSyncAnnotation, handleWriteEditorPaste,
  handleWriteEditorUpdate, selectionState,
  type WriteEditorSelectionState, type WriteMarkdownEditorProps, type WriteSelectionAnchorRect, type WriteSelectionRange
} from './write-markdown-editor-ext'

export type { WriteEditorSelectionState, WriteSelectionAnchorRect, WriteSelectionRange }

function createMarkdownEditorState(
  propsRef: React.MutableRefObject<WriteMarkdownEditorProps>,
  compartments: { theme: Compartment; live: Compartment; editable: Compartment }
): EditorState {
  const init = propsRef.current, app = init.appearance ?? 'live', liveOn = init.livePreviewEnabled ?? app === 'live'
  return EditorState.create({
    doc: init.value,
    extensions: [
      compartments.theme.of(buildEditorTheme(app)),
      compartments.live.of(app === 'live' && liveOn ? writeMarkdownLivePreviewExtensions(init.filePath ?? '') : []),
      compartments.editable.of(buildInteractionExtensions(Boolean(init.readOnly), app)),
      markdown({ base: markdownLanguage, codeLanguages: languages }),
      history(), drawSelection(), highlightActiveLine(), indentOnInput(), bracketMatching(), EditorView.lineWrapping,
      keymap.of([
        ...defaultKeymap, ...historyKeymap,
        { key: 'Tab', run: (v) => (propsRef.current.readOnly ? false : expandWriteTemplateShortcut(v)) },
        indentWithTab,
        { key: 'Mod-s', run: () => { propsRef.current.onSaveShortcut?.(); return true } }
      ]),
      EditorView.domEventHandlers({ paste: (ev, v) => handleWriteEditorPaste(ev, v, propsRef) }),
      new Compartment().of(buildWriteInlineCompletionExt(propsRef)),
      EditorView.updateListener.of((u) => handleWriteEditorUpdate(u, propsRef))
    ]
  })
}

export function WriteMarkdownEditor(props: WriteMarkdownEditorProps): ReactElement {
  const { value, filePath, appearance = 'live', livePreviewEnabled = appearance === 'live', readOnly = false } = props
  const hostRef = useRef<HTMLDivElement | null>(null), viewRef = useRef<EditorView | null>(null)
  const compartmentsRef = useRef<{ theme: Compartment; live: Compartment; editable: Compartment } | null>(null)
  const propsRef = useRef<WriteMarkdownEditorProps>(props)
  propsRef.current = props

  useEffect(() => {
    if (!hostRef.current) return
    const compartments = { theme: new Compartment(), live: new Compartment(), editable: new Compartment() }
    compartmentsRef.current = compartments
    const view = new EditorView({ state: createMarkdownEditorState(propsRef, compartments), parent: hostRef.current })
    viewRef.current = view
    propsRef.current.onSelectionChange?.(selectionState(view))
    return () => { view.destroy(); viewRef.current = null; compartmentsRef.current = null }
  }, [])

  useEffect(() => {
    const view = viewRef.current, c = compartmentsRef.current
    if (!view || !c) return
    view.dispatch({
      effects: [
        c.theme.reconfigure(buildEditorTheme(appearance)),
        c.live.reconfigure(appearance === 'live' && livePreviewEnabled ? writeMarkdownLivePreviewExtensions(filePath) : []),
        c.editable.reconfigure(buildInteractionExtensions(readOnly, appearance))
      ]
    })
  }, [appearance, filePath, livePreviewEnabled, readOnly])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const cur = view.state.doc.toString()
    if (cur === value) return
    const { anchor, head } = view.state.selection.main
    view.dispatch({
      changes: { from: 0, to: cur.length, insert: value }, annotations: externalValueSyncAnnotation.of(true),
      selection: EditorSelection.single(Math.min(anchor, value.length), Math.min(head, value.length))
    })
  }, [value])

  return <div ref={hostRef} className="write-codemirror-host flex h-full min-h-0 w-full min-w-0" />
}
