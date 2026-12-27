/** Rich-text doc validator, autosave hook, and Tiptap editor for client/notes. */
const React = require('react')
const h = React.createElement
const { useState, useEffect, useMemo, useRef, useCallback } = React
const { Editor } = require('@tiptap/core')
const Document = require('@tiptap/extension-document')
const Paragraph = require('@tiptap/extension-paragraph')
const Text = require('@tiptap/extension-text')
const HardBreak = require('@tiptap/extension-hard-break')
const Bold = require('@tiptap/extension-bold')
const Italic = require('@tiptap/extension-italic')
const Strike = require('@tiptap/extension-strike')
const Blockquote = require('@tiptap/extension-blockquote')
const CodeBlock = require('@tiptap/extension-code-block')
const HorizontalRule = require('@tiptap/extension-horizontal-rule')
const { BulletList, ListItem, ListKeymap, OrderedList } = require('@tiptap/extension-list')
const { Link } = require('@tiptap/extension-link')
const { Placeholder, UndoRedo } = require('@tiptap/extensions')

export const NOTE_TITLE_MAX = 100
export const NOTE_AUTO_SAVE_DELAY_MS = 800
export const NOTE_CONFLICT_TITLE = '这篇笔记刚在别处改过。'
export const NOTE_CONFLICT_BODY = '为避免互相覆盖，这次改动先留在本机，笔记里已有的内容没有被改掉。'
export const NOTE_CONFLICT_OVERWRITE = '用我的改动覆盖'
export const NOTE_CONFLICT_LOAD = '载入最新内容'
export const NOTE_CONFLICT_LOAD_CONFIRM = '载入最新内容会丢掉这次没保存的改动，确定吗？'
export const NOTE_GUARD_TITLE = '有未保存的改动'
export const NOTE_GUARD_SAVE = '保存并继续'
export const NOTE_GUARD_DISCARD = '放弃修改'
export const NOTE_GUARD_CANCEL = '取消'
const NOTE_CONTENT_JSON_MAX_CHARS = 400_000
const NOTE_EDITOR_BODY_PLACEHOLDER = '笔记正文…'
const NOTE_EDITOR_READING_EMPTY = '还没有内容，点一下开始写'
const NOTE_EDITOR_LINK_ERROR = '请输入 http:// 或 https:// 开头的链接'

const ALLOWED_NODE_SET = new Set(['doc', 'paragraph', 'blockquote', 'codeBlock', 'horizontalRule', 'bulletList', 'orderedList', 'listItem', 'text', 'hardBreak'])
const ALLOWED_MARK_SET = new Set(['bold', 'italic', 'strike', 'link'])
const DOC_CHILD_ALLOWED_TYPES = new Set(['paragraph', 'blockquote', 'codeBlock', 'horizontalRule', 'bulletList', 'orderedList'])
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

function validateInlineNode(node, inCode) {
  if (!isRecord(node) || typeof node.type !== 'string') return 'invalid'
  if (node.type === 'hardBreak') return null
  if (node.type !== 'text' || typeof node.text !== 'string') return 'invalid'
  if (node.marks !== undefined) {
    if (!Array.isArray(node.marks)) return 'invalid'
    for (const mark of node.marks) {
      if (!isRecord(mark) || typeof mark.type !== 'string' || !ALLOWED_MARK_SET.has(mark.type) || inCode) return 'invalid'
      if (mark.type === 'link') {
        const href = isRecord(mark.attrs) ? mark.attrs.href : undefined
        if (typeof href !== 'string' || !/^https?:\/\//.test(href)) return 'invalid'
      }
    }
  }
  return null
}

function validateBlockNode(node, depth, listContext) {
  if (!isRecord(node) || typeof node.type !== 'string' || !ALLOWED_NODE_SET.has(node.type) || depth > 48) return 'invalid'
  if (node.type === 'horizontalRule') return null
  if (node.type === 'paragraph' || node.type === 'codeBlock') {
    if (node.content === undefined) return null
    if (!Array.isArray(node.content)) return 'invalid'
    for (const inline of node.content) {
      if (node.type === 'codeBlock' && (!isRecord(inline) || inline.type !== 'text' || typeof inline.text !== 'string')) return 'invalid'
      if (validateInlineNode(inline, node.type === 'codeBlock') !== null) return 'invalid'
    }
    return null
  }
  if (!Array.isArray(node.content) || node.content.length === 0) return 'invalid'
  if (node.type === 'blockquote') return node.content.some((c) => validateBlockNode(c, depth + 1, false) !== null) ? 'invalid' : null
  if (node.type === 'bulletList' || node.type === 'orderedList') {
    return node.content.some((it) => !isRecord(it) || it.type !== 'listItem' || validateBlockNode(it, depth + 1, true) !== null) ? 'invalid' : null
  }
  if (node.type === 'listItem') return (!listContext || node.content.some((c) => validateBlockNode(c, depth + 1, true) !== null)) ? 'invalid' : null
  return 'invalid'
}

export function validateRichDocJson(raw) {
  if (typeof raw !== 'string' || !raw.length) return { ok: false, error: 'invalid' }
  if (raw.length > NOTE_CONTENT_JSON_MAX_CHARS) return { ok: false, error: 'tooLong' }
  let parsed
  try { parsed = JSON.parse(raw) } catch { return { ok: false, error: 'invalid' } }
  if (!isRecord(parsed) || parsed.type !== 'doc' || !Array.isArray(parsed.content) || !parsed.content.length) return { ok: false, error: 'invalid' }
  for (const block of parsed.content) {
    if (!isRecord(block) || typeof block.type !== 'string' || !DOC_CHILD_ALLOWED_TYPES.has(block.type) || validateBlockNode(block, 1, false) !== null) return { ok: false, error: 'invalid' }
  }
  return { ok: true, doc: parsed }
}

const stableValue = (v) => (Array.isArray(v) ? v.map(stableValue) : isRecord(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stableValue(v[k])])) : v)
const stableStringifyRichDoc = (doc) => JSON.stringify(stableValue(doc))
function legacyToRichDoc(content) {
  const chunks = content.replace(/\r\n?/g, '\n').split(/\n{2,}/)
  const blocks = chunks.map((c) => c.replace(/\n$/, '')).filter((c, i) => c.length > 0 || (i === 0 && chunks.length === 1))
  return {
    type: 'doc',
    content: (blocks.length ? blocks : ['']).map((chunk) => {
      const nodes = []
      chunk.split('\n').forEach((line, i) => { if (i > 0) nodes.push({ type: 'hardBreak' }); if (line.length) nodes.push({ type: 'text', text: line }) })
      return nodes.length ? { type: 'paragraph', content: nodes } : { type: 'paragraph' }
    }),
  }
}

function baselineRichDraftOf(note) {
  if (note.contentJson != null) {
    const parsed = validateRichDocJson(note.contentJson)
    if (parsed.ok) return { title: note.title, contentJson: stableStringifyRichDoc(parsed.doc) }
  }
  return { title: note.title, contentJson: stableStringifyRichDoc(legacyToRichDoc(note.content ?? '')) }
}

function isRichDraftDirty(note, draft) {
  const base = baselineRichDraftOf(note)
  if (base.title !== draft.title) return true
  const parsed = validateRichDocJson(draft.contentJson)
  return parsed.ok ? stableStringifyRichDoc(parsed.doc) !== base.contentJson : draft.contentJson !== base.contentJson
}

const isRevisionConflict = (err) => err?.payload?.code === 'revision_conflict' || err?.code === 'revision_conflict'
const planSaveTarget = (enq, live) => (live !== null && live.id === enq.id ? { id: enq.id, baseRevision: live.revision } : enq)
const transformPastedHtmlToRich = (html) => html.replace(/<h([1-6])(?:\s[^>]*)?>/gi, '<p>').replace(/<\/h([1-6])\s*>/gi, '</p>')
function normalizeExternalHref(input) {
  const t = input.trim()
  if (!t) return null
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(t) && !/^https?:\/\//i.test(t)) return null
  const withProto = /^https?:\/\//i.test(t) ? t : `https://${t}`
  return /^https?:\/\/[^\s]+$/i.test(withProto) ? withProto : null
}

function useConflictHandlers({ conflict, draftBox, port, onNoteUpdated, saveChainRef, setSaveStatus, setSaveError, setBusy, setConflict, setConflictConfirmOpen, setAutoSaveHeld, setDraftBox }) {
  const conflictOverwrite = useCallback(() => {
    if (!conflict || !draftBox || draftBox.noteId !== conflict.noteId) return
    const targetId = conflict.noteId, snapshot = draftBox.draft
    const exec = saveChainRef.current.then(async () => {
      setSaveStatus('saving'); setSaveError(null); setBusy(true)
      try {
        const latest = await port.get({ id: targetId })
        const dto = await port.update({ id: targetId, title: snapshot.title, contentJson: snapshot.contentJson, baseRevision: latest.revision })
        onNoteUpdated?.(dto); setConflict(null); setConflictConfirmOpen(false); setAutoSaveHeld(false); setSaveStatus('saved'); return true
      } catch (err) {
        if (isRevisionConflict(err)) { setConflict({ noteId: targetId, dismissed: false }); setAutoSaveHeld(true); setSaveStatus('idle') }
        else { setSaveStatus('error'); setSaveError(err.message || '保存笔记失败') }
        return false
      } finally { setBusy(false) }
    })
    saveChainRef.current = exec.catch(() => false)
  }, [conflict, draftBox, port, onNoteUpdated])
  const conflictLoadConfirm = useCallback(() => {
    if (!conflict) return
    const targetId = conflict.noteId; setConflictConfirmOpen(false)
    void port.get({ id: targetId }).then((latest) => {
      onNoteUpdated?.(latest); if (draftBox?.noteId === targetId) setDraftBox(null)
      setConflict(null); setAutoSaveHeld(false); setSaveStatus('idle'); setSaveError(null)
    }).catch((err) => { setSaveStatus('error'); setSaveError(err.message || '载入最新内容失败') })
  }, [conflict, draftBox, port, onNoteUpdated])
  return {
    conflictOverwrite,
    conflictLoadRequest: useCallback(() => setConflictConfirmOpen(true), []),
    conflictLoadCancel: useCallback(() => setConflictConfirmOpen(false), []),
    conflictLoadConfirm,
    conflictDismiss: useCallback(() => { setConflict((c) => (c ? { ...c, dismissed: true } : c)); setConflictConfirmOpen(false) }, []),
  }
}

export function useNoteRichAutosave({ port, note, onNoteUpdated }) {
  const [draftBox, setDraftBox] = useState(null), [saveStatus, setSaveStatus] = useState('idle'), [saveError, setSaveError] = useState(null)
  const [busy, setBusy] = useState(false), [pendingRun, setPendingRun] = useState(null), [autoSaveHeld, setAutoSaveHeld] = useState(false)
  const [conflict, setConflict] = useState(null), [conflictConfirmOpen, setConflictConfirmOpen] = useState(false)
  const noteRef = useRef(note), skipFlushRef = useRef(false), saveChainRef = useRef(Promise.resolve(true))
  const baseline = useMemo(() => (note ? baselineRichDraftOf(note) : null), [note])
  const draft = note === null ? null : draftBox?.noteId === note.id ? draftBox.draft : baseline
  const runSave = useCallback((snapshot) => {
    const cur = noteRef.current
    if (!cur) return Promise.resolve(true)
    const enq = { id: cur.id, baseRevision: cur.revision }
    const exec = saveChainRef.current.then(async () => {
      const target = planSaveTarget(enq, noteRef.current)
      setSaveStatus('saving'); setSaveError(null); setBusy(true)
      try {
        const dto = await port.update({ id: target.id, title: snapshot.title, contentJson: snapshot.contentJson, baseRevision: target.baseRevision })
        onNoteUpdated?.(dto); setSaveStatus('saved'); return true
      } catch (err) {
        if (isRevisionConflict(err)) { setConflict({ noteId: target.id, dismissed: false }); setConflictConfirmOpen(false); setAutoSaveHeld(true); setSaveStatus('idle'); setSaveError(null); return false }
        setSaveStatus('error'); setSaveError(err.message || '保存笔记失败'); return false
      } finally { setBusy(false) }
    })
    saveChainRef.current = exec.catch(() => false); return exec
  }, [port, onNoteUpdated])
  const dirty = note !== null && draft !== null && isRichDraftDirty(note, draft)
  useEffect(() => {
    if (!note || !draft || !dirty || pendingRun || autoSaveHeld || (conflict && !conflict.dismissed && conflict.noteId === note.id)) return
    const timer = setTimeout(() => { void runSave(draft) }, NOTE_AUTO_SAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [note, draft, dirty, pendingRun, autoSaveHeld, conflict, runSave])
  const latestRef = useRef({ note: null, draft: null, save: () => Promise.resolve(true) })
  useEffect(() => { noteRef.current = note; latestRef.current = { note, draft, save: runSave } }, [note, draft, runSave])
  useEffect(() => {
    const flush = () => { const l = latestRef.current; if (!skipFlushRef.current && l.note && l.draft && isRichDraftDirty(l.note, l.draft)) void l.save(l.draft) }
    window.addEventListener('beforeunload', flush); return () => { window.removeEventListener('beforeunload', flush); flush() }
  }, [])
  const ch = useConflictHandlers({ conflict, draftBox, port, onNoteUpdated, saveChainRef, setSaveStatus, setSaveError, setBusy, setConflict, setConflictConfirmOpen, setAutoSaveHeld, setDraftBox })
  const conflictProps = conflict === null || (note !== null && conflict.noteId !== note.id) ? undefined : { open: !conflict.dismissed, confirmOpen: conflictConfirmOpen, onOverwrite: ch.conflictOverwrite, onLoadRequest: ch.conflictLoadRequest, onLoadConfirm: ch.conflictLoadConfirm, onLoadCancel: ch.conflictLoadCancel, onDismiss: ch.conflictDismiss }
  return {
    draft, dirty, busy, saveStatus, saveError, pendingRun, conflict: conflictProps,
    handleDraftChange: useCallback((patch) => { if (!note || !draft) return; skipFlushRef.current = false; setAutoSaveHeld(false); setDraftBox({ noteId: note.id, draft: { ...draft, ...patch } }) }, [note, draft]),
    saveNow: useCallback(() => { if (draft) void runSave(draft) }, [draft, runSave]),
    requestRun: useCallback((run) => { if (dirty) setPendingRun({ run }); else run() }, [dirty]),
    guardSaveAndContinue: useCallback(() => { if (!pendingRun || !draft) return; const act = pendingRun; void runSave(draft).then((ok) => { if (ok) { setPendingRun(null); act.run() } }) }, [pendingRun, draft, runSave]),
    guardDiscard: useCallback(() => { if (!pendingRun) return; const act = pendingRun; skipFlushRef.current = true; if (noteRef.current && baseline) latestRef.current = { note: noteRef.current, draft: baseline, save: runSave }; setDraftBox(null); setConflict(null); setConflictConfirmOpen(false); setSaveStatus('idle'); setSaveError(null); setPendingRun(null); act.run() }, [pendingRun, baseline, runSave]),
    guardCancel: useCallback(() => { setPendingRun(null); setAutoSaveHeld(true) }, []),
  }
}

const RICH_EXTENSIONS = [
  Document, Paragraph, Text, HardBreak, Bold, Italic, Strike, Blockquote, CodeBlock, HorizontalRule,
  BulletList, OrderedList, ListItem, ListKeymap, Link.configure({ openOnClick: false, autolink: false }),
  Placeholder.configure({ placeholder: NOTE_EDITOR_BODY_PLACEHOLDER }), UndoRedo,
]
const TOOLBAR_SPECS = [
  ['bold', '加粗', 'B'], ['italic', '斜体', 'I'], ['strike', '删除线', 'S'], ['bulletList', '无序列表', '•'],
  ['orderedList', '有序列表', '1.'], ['blockquote', '引用', '❝'], ['codeBlock', '代码块', '{}'],
  ['horizontalRule', '分割线', '—'], ['link', '链接', '🔗'], ['undo', '撤销', '↶'], ['redo', '重做', '↷'],
]

export function richDraftToEditorInput(contentJson) {
  const parsed = validateRichDocJson(contentJson)
  return parsed.ok ? parsed.doc : { type: 'doc', content: [{ type: 'paragraph' }] }
}

function runEditorTool(editor, id, openLink) {
  if (!editor) return
  const chain = editor.chain().focus()
  const ops = { bold: () => chain.toggleBold().run(), italic: () => chain.toggleItalic().run(), strike: () => chain.toggleStrike().run(), bulletList: () => chain.toggleBulletList().run(), orderedList: () => chain.toggleOrderedList().run(), blockquote: () => chain.toggleBlockquote().run(), codeBlock: () => chain.toggleCodeBlock().run(), horizontalRule: () => chain.setHorizontalRule().run(), link: () => openLink(editor.getAttributes('link').href ?? ''), undo: () => chain.undo().run(), redo: () => chain.redo().run() }
  ops[id]?.()
}

function EditorToolbar({ editor, busy, linkOpen, linkHref, linkError, linkTriggerRef, linkPopoverRef, setLinkHref, runTool, applyLink, closeLinkPopover }) {
  const probe = editor ? { bold: editor.isActive('bold'), italic: editor.isActive('italic'), strike: editor.isActive('strike'), bulletList: editor.isActive('bulletList'), orderedList: editor.isActive('orderedList'), blockquote: editor.isActive('blockquote'), codeBlock: editor.isActive('codeBlock'), link: editor.isActive('link'), undo: editor.can().undo(), redo: editor.can().redo() } : null
  return h(React.Fragment, null,
    h('div', { className: 'nre-toolbar', role: 'toolbar', 'aria-label': '格式工具栏' },
      TOOLBAR_SPECS.map(([id, label, glyph]) => {
        const active = probe ? probe[id] === true : false
        const disabled = probe ? (id === 'undo' || id === 'redo' ? probe[id] !== true : false) : true
        return h('button', { key: id, type: 'button', ref: id === 'link' ? linkTriggerRef : undefined, className: `nre-tool${active ? ' nre-tool-active' : ''}`, 'data-testid': `nre-tool-${id}`, 'aria-label': label, title: label, 'aria-pressed': active, disabled: disabled || busy, onClick: () => runTool(id) }, glyph)
      })),
    linkOpen ? h('div', { className: 'nre-link-pop', ref: linkPopoverRef, role: 'group', 'aria-label': '添加链接', 'data-testid': 'b3n-link-pop' },
      h('input', { type: 'url', className: 'nre-link-input', value: linkHref, placeholder: 'https://example.com/合同范本', onChange: (e) => setLinkHref(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') applyLink() } }),
      h('button', { type: 'button', className: 'nre-tool', onClick: applyLink }, '应用'),
      h('button', { type: 'button', className: 'nre-tool', onClick: closeLinkPopover }, '取消'),
      linkError ? h('p', { className: 'nre-link-error', role: 'alert' }, linkError) : null) : null)
}

export function NoteRichEditor({ noteId, draft, editable, busy = false, onChange, onRequestEdit }) {
  const [editor, setEditor] = useState(null), [editorTick, setEditorTick] = useState(0)
  const containerRef = useRef(null), onChangeRef = useRef(onChange), draftRef = useRef(draft), editableRef = useRef(editable)
  const loadedForRef = useRef(null), pendingPointRef = useRef(null), linkTriggerRef = useRef(null), linkPopoverRef = useRef(null)
  const [linkOpen, setLinkOpen] = useState(false), [linkHref, setLinkHref] = useState(''), [linkError, setLinkError] = useState(null)
  useEffect(() => { onChangeRef.current = onChange; draftRef.current = draft; editableRef.current = editable })
  useEffect(() => {
    if (!containerRef.current) return
    const instance = new Editor({
      element: containerRef.current, content: richDraftToEditorInput(draftRef.current.contentJson), editable: editableRef.current, extensions: RICH_EXTENSIONS,
      editorProps: { attributes: { class: 'nre-surface', 'aria-label': '笔记正文' }, transformPastedHTML: transformPastedHtmlToRich },
      onUpdate: ({ editor: ed }) => onChangeRef.current({ contentJson: JSON.stringify(ed.getJSON()) }),
    })
    loadedForRef.current = noteId; setEditor(instance)
    return () => { instance.destroy(); setEditor(null); loadedForRef.current = null }
  }, [])
  useEffect(() => { if (editor && editor.isEditable !== editable) { editor.setEditable(editable); if (!editable) setLinkOpen(false) } }, [editor, editable])
  useEffect(() => {
    if (!editor || !editable || !pendingPointRef.current) return
    const pt = pendingPointRef.current; pendingPointRef.current = null
    const pos = editor.view.posAtCoords({ left: pt.x, top: pt.y })
    if (pos) editor.chain().focus().setTextSelection(pos.pos).run(); else editor.commands.focus('end')
  }, [editor, editable])
  useEffect(() => { if (!editor) return; const r = () => setEditorTick((t) => t + 1); editor.on('transaction', r); return () => editor.off('transaction', r) }, [editor])
  useEffect(() => { if (editor && loadedForRef.current !== noteId) { loadedForRef.current = noteId; editor.commands.setContent(richDraftToEditorInput(draftRef.current.contentJson), { emitUpdate: false }) } }, [editor, noteId])
  void editorTick
  const closeLinkPopover = useCallback(() => { setLinkOpen(false); linkTriggerRef.current?.focus() }, [])
  useEffect(() => {
    if (!linkOpen) return
    const onDown = (e) => { if (!linkPopoverRef.current?.contains(e.target)) closeLinkPopover() }
    document.addEventListener('pointerdown', onDown, true); return () => document.removeEventListener('pointerdown', onDown, true)
  }, [linkOpen, closeLinkPopover])
  const applyLink = () => {
    if (!editor) return
    if (!linkHref.trim()) { editor.chain().focus().extendMarkRange('link').unsetLink().run(); closeLinkPopover(); return }
    const href = normalizeExternalHref(linkHref)
    if (!href) { setLinkError(NOTE_EDITOR_LINK_ERROR); return }
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run(); closeLinkPopover()
  }
  return h('div', {
    className: `nre-editor${editable ? ' nre-editor--editing' : ' nre-editor--reading'}`, 'data-testid': 'b3n-editor', 'data-autosave-delay': String(NOTE_AUTO_SAVE_DELAY_MS), 'data-editable': editable ? 'true' : 'false',
    onClick: editable ? undefined : (e) => { pendingPointRef.current = { x: e.clientX, y: e.clientY }; onRequestEdit(e.clientX, e.clientY) },
  },
    editable ? h(EditorToolbar, { editor, busy, linkOpen, linkHref, linkError, linkTriggerRef, linkPopoverRef, setLinkHref, runTool: (id) => runEditorTool(editor, id, (href) => { setLinkHref(href); setLinkError(null); setLinkOpen(true) }), applyLink, closeLinkPopover }) : null,
    h('div', { className: 'nre-content', ref: containerRef }),
    !editable && editor?.isEmpty === true ? h('p', { className: 'nre-read-empty', 'data-testid': 'nre-read-empty' }, NOTE_EDITOR_READING_EMPTY) : null)
}
