/* P07-W01 笔记空间客户端入口（export default 笔记根组件；由 cases-client-source.js
 * import，纳入同一次 client 构建，不新增 loader）。
 *
 * 来源：juscite-UpstreamDoc-261205-v1.3.7 renderer/src（NotesPage / NoteRichEditor /
 * useNoteRichAutosave / noteEditor.shared）。改法（施工单 P07-W01）：
 * - JSX 改 React.createElement；React 沿宿主同实例（external，不打第二份）；
 * - Tiptap 沿源 3.29.2 依赖（插件 package.json dependencies；esbuild 内联打包）；
 * - API 端口换 /v1/dsh/plugin-api/api/juscite-cases/notes*（宿主 runtimeRequest 桥）；
 * - 乐观锁 baseUpdatedAt 换 baseRevision（服务端 content_revision CAS，409
 *   revision_conflict 即冲突，GP 文案保留）；
 * - 响应式断点按本插件容器宽度（ResizeObserver，不再读 window.innerWidth）；
 * - CSS 从 UpstreamDoc 编译产物 out/renderer/assets/index-tFEOOHh5.css 取 b3-/nre-
 *   所需规则原样挂本容器，前置一段 --surface/--text token 到产品 --ds-* 的映射
 *   （UpstreamDoc 语义 token 产品壳不提供）；
 * - 不复制原全局 App、登录/路由 store（zustand store 换组件本地 state）。
 */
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

const API = '/v1/dsh/plugin-api/api/juscite-cases/notes'

async function notesApi(path, body) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  let result
  try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
  if (!response.ok) {
    const error = new Error(typeof result.error === 'string' ? result.error : result.message || '操作未完成')
    error.payload = result
    error.code = result.code
    error.status = response.status
    throw error
  }
  return result
}

/* ---------------- noteEditor.shared 纯函数（UpstreamDoc 原实现取用，乐观锁换 revision） ---------------- */
const NOTE_TITLE_MAX = 100
const NOTE_PROJECTION_MAX_CHARS = 200_000
const NOTE_CONTENT_JSON_MAX_CHARS = 400_000
const NOTE_AUTO_SAVE_DELAY_MS = 800
const NOTE_CONFLICT_TITLE = '这篇笔记刚在别处改过。'
const NOTE_CONFLICT_BODY = '为避免互相覆盖，这次改动先留在本机，笔记里已有的内容没有被改掉。'
const NOTE_CONFLICT_OVERWRITE = '用我的改动覆盖'
const NOTE_CONFLICT_LOAD = '载入最新内容'
const NOTE_CONFLICT_LOAD_CONFIRM = '载入最新内容会丢掉这次没保存的改动，确定吗？'
const NOTE_EDITOR_BODY_PLACEHOLDER = '笔记正文…'
const NOTE_EDITOR_READING_EMPTY = '还没有内容，点一下开始写'
const NOTE_EDITOR_LINK_ERROR = '请输入 http:// 或 https:// 开头的链接'
const NOTE_GUARD_TITLE = '有未保存的改动'
const NOTE_GUARD_SAVE = '保存并继续'
const NOTE_GUARD_DISCARD = '放弃修改'
const NOTE_GUARD_CANCEL = '取消'

const RICH_DOC_ALLOWED_NODES = ['doc', 'paragraph', 'blockquote', 'codeBlock', 'horizontalRule', 'bulletList', 'orderedList', 'listItem', 'text', 'hardBreak']
const RICH_DOC_ALLOWED_MARKS = ['bold', 'italic', 'strike', 'link']
const RICH_DOC_MAX_DEPTH = 48
const ALLOWED_NODE_SET = new Set(RICH_DOC_ALLOWED_NODES)
const ALLOWED_MARK_SET = new Set(RICH_DOC_ALLOWED_MARKS)
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function validateInlineNode(node, inCode) {
  if (!isRecord(node) || typeof node.type !== 'string') return 'invalid'
  if (node.type === 'hardBreak') return null
  if (node.type !== 'text') return 'invalid'
  if (typeof node.text !== 'string') return 'invalid'
  if (node.marks !== undefined) {
    if (!Array.isArray(node.marks)) return 'invalid'
    for (const mark of node.marks) {
      if (!isRecord(mark) || typeof mark.type !== 'string') return 'invalid'
      if (!ALLOWED_MARK_SET.has(mark.type)) return 'invalid'
      if (inCode) return 'invalid'
      if (mark.type === 'link') {
        const href = isRecord(mark.attrs) ? mark.attrs.href : undefined
        if (typeof href !== 'string' || !/^https?:\/\//.test(href)) return 'invalid'
      }
    }
  }
  return null
}
function validateBlockNode(node, depth, listContext) {
  if (!isRecord(node) || typeof node.type !== 'string') return 'invalid'
  if (!ALLOWED_NODE_SET.has(node.type)) return 'invalid'
  if (depth > RICH_DOC_MAX_DEPTH) return 'invalid'
  switch (node.type) {
    case 'horizontalRule': return null
    case 'paragraph': {
      if (node.content === undefined) return null
      if (!Array.isArray(node.content)) return 'invalid'
      for (const inline of node.content) if (validateInlineNode(inline, false) !== null) return 'invalid'
      return null
    }
    case 'codeBlock': {
      if (node.content === undefined) return null
      if (!Array.isArray(node.content)) return 'invalid'
      for (const inline of node.content) {
        if (!isRecord(inline) || inline.type !== 'text' || typeof inline.text !== 'string') return 'invalid'
        if (validateInlineNode(inline, true) !== null) return 'invalid'
      }
      return null
    }
    case 'blockquote': {
      if (!Array.isArray(node.content) || node.content.length === 0) return 'invalid'
      for (const child of node.content) if (validateBlockNode(child, depth + 1, false) !== null) return 'invalid'
      return null
    }
    case 'bulletList':
    case 'orderedList': {
      if (!Array.isArray(node.content) || node.content.length === 0) return 'invalid'
      for (const item of node.content) {
        if (!isRecord(item) || item.type !== 'listItem') return 'invalid'
        if (validateBlockNode(item, depth + 1, true) !== null) return 'invalid'
      }
      return null
    }
    case 'listItem': {
      if (!listContext) return 'invalid'
      if (!Array.isArray(node.content) || node.content.length === 0) return 'invalid'
      for (const child of node.content) if (validateBlockNode(child, depth + 1, listContext) !== null) return 'invalid'
      return null
    }
    default: return 'invalid'
  }
}
const DOC_CHILD_ALLOWED_TYPES = new Set(['paragraph', 'blockquote', 'codeBlock', 'horizontalRule', 'bulletList', 'orderedList'])
export function validateRichDocJson(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return { ok: false, error: 'invalid' }
  if (raw.length > NOTE_CONTENT_JSON_MAX_CHARS) return { ok: false, error: 'tooLong' }
  let parsed
  try { parsed = JSON.parse(raw) } catch { return { ok: false, error: 'invalid' } }
  if (!isRecord(parsed) || parsed.type !== 'doc') return { ok: false, error: 'invalid' }
  if (!Array.isArray(parsed.content) || parsed.content.length === 0) return { ok: false, error: 'invalid' }
  for (const block of parsed.content) {
    if (!isRecord(block) || typeof block.type !== 'string' || !DOC_CHILD_ALLOWED_TYPES.has(block.type)) return { ok: false, error: 'invalid' }
    if (validateBlockNode(block, 1, false) !== null) return { ok: false, error: 'invalid' }
  }
  return { ok: true, doc: parsed }
}
function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue)
  if (isRecord(value)) {
    const keys = Object.keys(value).sort()
    const out = {}
    for (const key of keys) out[key] = stableValue(value[key])
    return out
  }
  return value
}
function stableStringifyRichDoc(doc) {
  return JSON.stringify(stableValue(doc))
}
function paragraphOf(lines) {
  const content = []
  lines.forEach((line, index) => {
    if (index > 0) content.push({ type: 'hardBreak' })
    if (line.length > 0) content.push({ type: 'text', text: line })
  })
  return content.length > 0 ? { type: 'paragraph', content } : { type: 'paragraph' }
}
function legacyToRichDoc(content) {
  const normalized = content.replace(/\r\n?/g, '\n')
  const chunks = normalized.split(/\n{2,}/)
  const blocks = chunks
    .map((chunk) => chunk.replace(/\n$/, ''))
    .filter((chunk, index) => chunk.length > 0 || (index === 0 && chunks.length === 1))
  const paragraphs = (blocks.length > 0 ? blocks : ['']).map((chunk) => paragraphOf(chunk.split('\n')))
  return { type: 'doc', content: paragraphs }
}
function baselineRichDraftOf(note) {
  if (note.contentJson !== null && note.contentJson !== undefined) {
    const parsed = validateRichDocJson(note.contentJson)
    if (parsed.ok) return { title: note.title, contentJson: stableStringifyRichDoc(parsed.doc) }
  }
  return { title: note.title, contentJson: stableStringifyRichDoc(legacyToRichDoc(note.content ?? '')) }
}
function isRichDraftDirty(note, draft) {
  const base = baselineRichDraftOf(note)
  if (base.title !== draft.title) return true
  const parsedDraft = validateRichDocJson(draft.contentJson)
  if (!parsedDraft.ok) return draft.contentJson !== base.contentJson
  return stableStringifyRichDoc(parsedDraft.doc) !== base.contentJson
}
function shouldFlushOnLeaveRich(args) {
  if (args.skipFlush || !args.note || !args.draft) return false
  return isRichDraftDirty(args.note, args.draft)
}
/** 服务端 CAS 冲突（409 revision_conflict）即原 PRECONDITION_FAILED 同位判定。 */
function isRevisionConflict(error) {
  return error?.payload?.code === 'revision_conflict' || error?.code === 'revision_conflict'
}
function isAutoSavePausedByConflict(conflict, openNoteId) {
  return (conflict !== null && !conflict.dismissed && openNoteId !== null && conflict.noteId === openNoteId)
}
/** 串行保存链目标解析（锁身份不锁版本：执行时取同篇最新行基准）。 */
function planSaveTarget(enqueued, live) {
  if (live !== null && live.id === enqueued.id) return { id: enqueued.id, baseRevision: live.revision }
  return enqueued
}
function transformPastedHtmlToRich(html) {
  return html.replace(/<h([1-6])(?:\s[^>]*)?>/gi, '<p>').replace(/<\/h([1-6])\s*>/gi, '</p>')
}
function normalizeExternalHref(input) {
  const trimmed = input.trim()
  if (!trimmed) return null
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
  if (hasScheme && !/^https?:\/\//i.test(trimmed)) return null
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  return /^https?:\/\/[^\s]+$/i.test(withProtocol) ? withProtocol : null
}

/* ---------------- useNoteRichAutosave（UpstreamDoc 原编排，baseUpdatedAt→baseRevision） ---------------- */
export function useNoteRichAutosave({ port, note, onNoteUpdated }) {
  const [draftBox, setDraftBox] = useState(null)
  const [saveStatus, setSaveStatus] = useState('idle')
  const [saveError, setSaveError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [pendingRun, setPendingRun] = useState(null)
  const [autoSaveHeld, setAutoSaveHeld] = useState(false)
  const [conflict, setConflict] = useState(null)
  const [conflictConfirmOpen, setConflictConfirmOpen] = useState(false)
  const noteRef = useRef(note)
  const skipFlushRef = useRef(false)
  const saveChainRef = useRef(Promise.resolve(true))
  const baseline = useMemo(() => (note ? baselineRichDraftOf(note) : null), [note])
  const draft = note === null ? null : draftBox && draftBox.noteId === note.id ? draftBox.draft : baseline
  const runSave = useCallback((snapshot) => {
    const current = noteRef.current
    if (!current) return Promise.resolve(true)
    const enqueued = { id: current.id, baseRevision: current.revision }
    const exec = saveChainRef.current.then(async () => {
      const target = planSaveTarget(enqueued, noteRef.current)
      setSaveStatus('saving')
      setSaveError(null)
      setBusy(true)
      try {
        const dto = await port.update({
          id: target.id,
          title: snapshot.title,
          contentJson: snapshot.contentJson,
          baseRevision: target.baseRevision,
        })
        onNoteUpdated?.(dto)
        setSaveStatus('saved')
        return true
      } catch (error) {
        if (isRevisionConflict(error)) {
          setConflict({ noteId: target.id, dismissed: false })
          setConflictConfirmOpen(false)
          setAutoSaveHeld(true)
          setSaveStatus('idle')
          setSaveError(null)
          return false
        }
        setSaveStatus('error')
        setSaveError(error.message || '保存笔记失败')
        return false
      } finally {
        setBusy(false)
      }
    })
    saveChainRef.current = exec.catch(() => false)
    return exec
  }, [port, onNoteUpdated])
  const dirty = note !== null && draft !== null && isRichDraftDirty(note, draft)
  useEffect(() => {
    if (!note || !draft || !dirty || pendingRun || autoSaveHeld) return
    if (isAutoSavePausedByConflict(conflict, note.id)) return
    const snapshot = draft
    const timer = setTimeout(() => {
      void runSave(snapshot)
    }, NOTE_AUTO_SAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [note, draft, dirty, pendingRun, autoSaveHeld, conflict, runSave])
  const latestRef = useRef({ note: null, draft: null, save: () => Promise.resolve(true) })
  useEffect(() => {
    noteRef.current = note
    latestRef.current = { note, draft, save: runSave }
  }, [note, draft, runSave])
  useEffect(() => {
    const flush = () => {
      const latest = latestRef.current
      if (shouldFlushOnLeaveRich({ skipFlush: skipFlushRef.current, note: latest.note, draft: latest.draft }) && latest.note && latest.draft) {
        void latest.save(latest.draft)
      }
    }
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [])
  const handleDraftChange = useCallback((patch) => {
    if (!note || !draft) return
    skipFlushRef.current = false
    setAutoSaveHeld(false)
    setDraftBox({ noteId: note.id, draft: { ...draft, ...patch } })
  }, [note, draft])
  const saveNow = useCallback(() => {
    if (draft) void runSave(draft)
  }, [draft, runSave])
  /** 「用我的改动覆盖」：显式锁定冲突行，先取该行服务端最新 revision 再带新 baseRevision 保存。 */
  const conflictOverwrite = useCallback(() => {
    if (!conflict || !draftBox) return
    const targetId = conflict.noteId
    if (draftBox.noteId !== targetId) return
    const snapshot = draftBox.draft
    const exec = saveChainRef.current.then(async () => {
      setSaveStatus('saving')
      setSaveError(null)
      setBusy(true)
      try {
        const latest = await port.get({ id: targetId })
        const dto = await port.update({
          id: targetId,
          title: snapshot.title,
          contentJson: snapshot.contentJson,
          baseRevision: latest.revision,
        })
        onNoteUpdated?.(dto)
        setConflict(null)
        setConflictConfirmOpen(false)
        setAutoSaveHeld(false)
        setSaveStatus('saved')
        return true
      } catch (error) {
        if (isRevisionConflict(error)) {
          // 覆盖过程中再次冲突：横幅重新出现（同口径），草稿继续保留
          setConflict({ noteId: targetId, dismissed: false })
          setAutoSaveHeld(true)
          setSaveStatus('idle')
        } else {
          setSaveStatus('error')
          setSaveError(error.message || '保存笔记失败')
        }
        return false
      } finally {
        setBusy(false)
      }
    })
    saveChainRef.current = exec.catch(() => false)
  }, [conflict, draftBox, port, onNoteUpdated])
  const conflictLoadRequest = useCallback(() => setConflictConfirmOpen(true), [])
  const conflictLoadCancel = useCallback(() => setConflictConfirmOpen(false), [])
  /** 「载入最新内容」：取该行最新版本替换基线，丢弃本机未保存改动（二次确认后）。 */
  const conflictLoadConfirm = useCallback(() => {
    if (!conflict) return
    const targetId = conflict.noteId
    setConflictConfirmOpen(false)
    void port
      .get({ id: targetId })
      .then((latest) => {
        onNoteUpdated?.(latest)
        if (draftBox && draftBox.noteId === targetId) setDraftBox(null)
        setConflict(null)
        setAutoSaveHeld(false)
        setSaveStatus('idle')
        setSaveError(null)
      })
      .catch((error) => {
        setSaveStatus('error')
        setSaveError(error.message || '载入最新内容失败')
      })
  }, [conflict, draftBox, port, onNoteUpdated])
  const conflictDismiss = useCallback(() => {
    setConflict((current) => (current ? { ...current, dismissed: true } : current))
    setConflictConfirmOpen(false)
  }, [])
  const conflictProps = conflict === null || (note !== null && conflict.noteId !== note.id)
    ? undefined
    : {
        open: !conflict.dismissed,
        confirmOpen: conflictConfirmOpen,
        onOverwrite: conflictOverwrite,
        onLoadRequest: conflictLoadRequest,
        onLoadConfirm: conflictLoadConfirm,
        onLoadCancel: conflictLoadCancel,
        onDismiss: conflictDismiss,
      }
  const requestRun = useCallback((run) => {
    if (dirty) setPendingRun({ run })
    else run()
  }, [dirty])
  const guardSaveAndContinue = useCallback(() => {
    if (!pendingRun || !draft) return
    const action = pendingRun
    void runSave(draft).then((ok) => {
      if (!ok) return
      setPendingRun(null)
      action.run()
    })
  }, [pendingRun, draft, runSave])
  const guardDiscard = useCallback(() => {
    if (!pendingRun) return
    const action = pendingRun
    const target = noteRef.current
    skipFlushRef.current = true
    if (target && baseline) latestRef.current = { note: target, draft: baseline, save: runSave }
    setDraftBox(null)
    setConflict(null)
    setConflictConfirmOpen(false)
    setSaveStatus('idle')
    setSaveError(null)
    setPendingRun(null)
    action.run()
  }, [pendingRun, baseline, runSave])
  const guardCancel = useCallback(() => {
    setPendingRun(null)
    setAutoSaveHeld(true)
  }, [])
  return {
    draft, dirty, busy, saveStatus, saveError, pendingRun, conflict: conflictProps,
    handleDraftChange, saveNow, requestRun, guardSaveAndContinue, guardDiscard, guardCancel,
  }
}

/* ---------------- NoteRichEditor（UpstreamDoc 原组件，createElement 化） ---------------- */
const RICH_EXTENSIONS = [
  Document, Paragraph, Text, HardBreak, Bold, Italic, Strike, Blockquote, CodeBlock, HorizontalRule,
  BulletList, OrderedList, ListItem, ListKeymap,
  Link.configure({ openOnClick: false, autolink: false }),
  Placeholder.configure({ placeholder: NOTE_EDITOR_BODY_PLACEHOLDER }),
  UndoRedo,
]
export function richDraftToEditorInput(contentJson) {
  const parsed = validateRichDocJson(contentJson)
  if (parsed.ok) return parsed.doc
  return { type: 'doc', content: [{ type: 'paragraph' }] }
}
export function NoteRichEditor({ noteId, draft, editable, busy = false, onChange, onRequestEdit }) {
  const [editor, setEditor] = useState(null)
  const [editorTick, setEditorTick] = useState(0)
  const containerRef = useRef(null)
  const onChangeRef = useRef(onChange)
  const draftRef = useRef(draft)
  const editableRef = useRef(editable)
  const loadedForRef = useRef(null)
  const pendingPointRef = useRef(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkHref, setLinkHref] = useState('')
  const [linkError, setLinkError] = useState(null)
  const linkTriggerRef = useRef(null)
  const linkPopoverRef = useRef(null)
  useEffect(() => {
    onChangeRef.current = onChange
    draftRef.current = draft
    editableRef.current = editable
  })
  useEffect(() => {
    if (!containerRef.current) return
    const instance = new Editor({
      element: containerRef.current,
      content: richDraftToEditorInput(draftRef.current.contentJson),
      editable: editableRef.current,
      extensions: RICH_EXTENSIONS,
      editorProps: {
        attributes: { class: 'nre-surface', 'aria-label': '笔记正文' },
        transformPastedHTML: (html) => transformPastedHtmlToRich(html),
      },
      onUpdate: ({ editor: ed }) => {
        onChangeRef.current({ contentJson: JSON.stringify(ed.getJSON()) })
      },
    })
    loadedForRef.current = noteId
    setEditor(instance)
    return () => {
      instance.destroy()
      setEditor(null)
      loadedForRef.current = null
    }
  }, [])
  useEffect(() => {
    if (!editor || editor.isEditable === editable) return
    editor.setEditable(editable)
    if (!editable) setLinkOpen(false)
  }, [editor, editable])
  useEffect(() => {
    if (!editor || !editable) return
    const point = pendingPointRef.current
    if (!point) return
    pendingPointRef.current = null
    const pos = editor.view.posAtCoords({ left: point.x, top: point.y })
    if (pos) editor.chain().focus().setTextSelection(pos.pos).run()
    else editor.commands.focus('end')
  }, [editor, editable])
  useEffect(() => {
    if (!editor) return
    const refresh = () => setEditorTick((tick) => tick + 1)
    editor.on('transaction', refresh)
    return () => {
      editor.off('transaction', refresh)
    }
  }, [editor])
  useEffect(() => {
    if (!editor || loadedForRef.current === noteId) return
    loadedForRef.current = noteId
    editor.commands.setContent(richDraftToEditorInput(draftRef.current.contentJson), { emitUpdate: false })
  }, [editor, noteId])
  const probe = editor
    ? {
        bold: editor.isActive('bold'), italic: editor.isActive('italic'), strike: editor.isActive('strike'),
        bulletList: editor.isActive('bulletList'), orderedList: editor.isActive('orderedList'),
        blockquote: editor.isActive('blockquote'), codeBlock: editor.isActive('codeBlock'),
        link: editor.isActive('link'), undo: editor.can().undo(), redo: editor.can().redo(),
      }
    : null
  void editorTick // 事务后重算工具栏激活态
  const toolbarItems = [
    ['bold', '加粗', 'B'], ['italic', '斜体', 'I'], ['strike', '删除线', 'S'],
    ['bulletList', '无序列表', '•'], ['orderedList', '有序列表', '1.'],
    ['blockquote', '引用', '❝'], ['codeBlock', '代码块', '{}'], ['horizontalRule', '分割线', '—'],
    ['link', '链接', '🔗'], ['undo', '撤销', '↶'], ['redo', '重做', '↷'],
  ].map(([id, label, glyph]) => ({
    id, label, glyph,
    active: probe ? probe[id] === true : false,
    disabled: probe ? (id === 'undo' || id === 'redo' ? probe[id] !== true : false) : true,
  }))
  const toolbarItemById = new Map(toolbarItems.map((item) => [item.id, item]))
  const showReadingEmptyHint = !editable && (editor ? editor.isEmpty : null) === true
  const closeLinkPopover = useCallback(() => {
    setLinkOpen(false)
    linkTriggerRef.current?.focus()
  }, [])
  useEffect(() => {
    if (!linkOpen) return
    const onPointerDown = (event) => {
      const target = event.target
      if (linkPopoverRef.current && target && linkPopoverRef.current.contains(target)) return
      closeLinkPopover()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [linkOpen, closeLinkPopover])
  const runTool = (id) => {
    if (!editor) return
    const chain = editor.chain().focus()
    switch (id) {
      case 'bold': chain.toggleBold().run(); break
      case 'italic': chain.toggleItalic().run(); break
      case 'strike': chain.toggleStrike().run(); break
      case 'bulletList': chain.toggleBulletList().run(); break
      case 'orderedList': chain.toggleOrderedList().run(); break
      case 'blockquote': chain.toggleBlockquote().run(); break
      case 'codeBlock': chain.toggleCodeBlock().run(); break
      case 'horizontalRule': chain.setHorizontalRule().run(); break
      case 'link':
        setLinkHref(editor.getAttributes('link').href ?? '')
        setLinkError(null)
        setLinkOpen(true)
        return
      case 'undo': chain.undo().run(); break
      case 'redo': chain.redo().run(); break
    }
  }
  const applyLink = () => {
    if (!editor) return
    if (!linkHref.trim()) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
      closeLinkPopover()
      return
    }
    const href = normalizeExternalHref(linkHref)
    if (!href) {
      setLinkError(NOTE_EDITOR_LINK_ERROR)
      return
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run()
    closeLinkPopover()
  }
  return h('div', {
    className: `nre-editor${editable ? ' nre-editor--editing' : ' nre-editor--reading'}`,
    'data-testid': 'b3n-editor',
    'data-autosave-delay': String(NOTE_AUTO_SAVE_DELAY_MS),
    'data-editable': editable ? 'true' : 'false',
    onClick: editable ? undefined : (event) => {
      pendingPointRef.current = { x: event.clientX, y: event.clientY }
      onRequestEdit(event.clientX, event.clientY)
    },
  },
    editable ? h(React.Fragment, null,
      h('div', { className: 'nre-toolbar', role: 'toolbar', 'aria-label': '格式工具栏' },
        toolbarItems.map((item) => h('button', {
          key: item.id,
          type: 'button',
          ref: item.id === 'link' ? linkTriggerRef : undefined,
          className: `nre-tool${item.active ? ' nre-tool-active' : ''}`,
          'data-testid': `nre-tool-${item.id}`,
          'aria-label': item.label,
          title: item.label,
          'aria-pressed': item.active,
          disabled: item.disabled || busy,
          onClick: () => runTool(item.id),
        }, item.glyph))),
      linkOpen ? h('div', { className: 'nre-link-pop', ref: linkPopoverRef, role: 'group', 'aria-label': '添加链接', 'data-testid': 'b3n-link-pop' },
        h('input', { type: 'url', className: 'nre-link-input', value: linkHref, placeholder: 'https://example.com/合同范本', onChange: (event) => setLinkHref(event.target.value), onKeyDown: (event) => { if (event.key === 'Enter') applyLink() } }),
        h('button', { type: 'button', className: 'nre-tool', onClick: applyLink }, '应用'),
        h('button', { type: 'button', className: 'nre-tool', onClick: closeLinkPopover }, '取消'),
        linkError ? h('p', { className: 'nre-link-error', role: 'alert' }, linkError) : null) : null) : null,
    h('div', { className: 'nre-content', ref: containerRef }),
    showReadingEmptyHint ? h('p', { className: 'nre-read-empty', 'data-testid': 'nre-read-empty' }, NOTE_EDITOR_READING_EMPTY) : null)
}

/* ---------------- token 映射 + UpstreamDoc b3-/nre- 所需规则（提取自编译产物） ---------------- */
const NOTES_CSS = `/* UpstreamDoc 语义 token → 产品壳 --ds-* 映射（b3-/nre- 规则原样消费 token，产品壳无 UpstreamDoc token） */
.b3-page {
  --surface-app: var(--ds-background);
  --surface-panel: var(--ds-panel);
  --surface-panel-soft: var(--ds-panel);
  --surface-panel-raised: var(--ds-card, var(--ds-panel));
  --surface-field: var(--ds-card, var(--ds-panel));
  --text-primary: var(--ds-text);
  --text-secondary: var(--ds-text);
  --text-tertiary: var(--ds-text-muted);
  --text-quaternary: var(--ds-text-muted);
  --text-danger: var(--ds-danger);
  --border-default: var(--ds-border);
  --border-subtle: var(--ds-border);
  --border-strong: var(--ds-border);
  --border-accent: var(--ds-accent, var(--ds-border));
  --border-focus: var(--ds-accent, var(--ds-border));
  --accent-primary: var(--ds-accent, var(--ds-text));
  --accent-primary-soft: var(--ds-accent-soft, transparent);
  --danger: var(--ds-danger);
  --overlay-hover: var(--ds-accent-soft, transparent);
  --overlay-subtle: var(--ds-accent-soft, transparent);
  --radius-sm: 6px;
  --radius-md: 8px;
  --text-xs: 12px;
  --text-md: 14px;
  --leading-relaxed: 1.75;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
}
.b3-page * { box-sizing: border-box; }
.b3-page button { font: inherit; color: inherit; background: var(--ds-panel); border: 1px solid var(--ds-border); border-radius: 6px; padding: 5px 10px; cursor: pointer; }
.b3-page button:disabled { opacity: .5; cursor: default; }
.b3-page input, .b3-page select { font: inherit; color: var(--ds-text); background: var(--ds-panel); border: 1px solid var(--ds-border); border-radius: 6px; padding: 6px 8px; }
/* ---- UpstreamDoc 编译产物 index-tFEOOHh5.css 提取：b3-/nre- 全部规则（原样） ---- */
/* v0.3 笔记富文本编辑器（T3）—— 复用平台 token，不新造色值 */

.nre-editor {
  display: flex;
  flex-direction: column;
  gap: var(--space-3, 12px);
  min-height: 0;
}

.nre-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nre-field-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.nre-input {
  padding: 8px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-field);
  color: var(--text-primary);
  font: inherit;
}

.nre-input:focus-visible {
  outline: none;
  border-color: var(--border-focus);
  box-shadow: var(--glow-accent);
}

.nre-field-error {
  margin: 0;
  font-size: 12px;
  color: var(--danger, #c0392b);
}

/* v0.3.2 适配改造：工具条＝图标按钮组，正文＝无框纸页（仍只消费平台 token，不新造色值） */

.nre-toolbar {
  display: inline-flex;
  align-self: flex-start;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: var(--radius-md);
  background: var(--surface-panel-soft);
}

.nre-toolbar-group {
  display: flex;
  align-items: center;
  gap: 2px;
}

/* 分组分隔：只做细线，不加边框盒子，避免又回到「一排胶囊」 */
.nre-toolbar-group + .nre-toolbar-group {
  margin-left: 4px;
  padding-left: 6px;
  border-left: 1px solid var(--border-subtle);
}

.nre-toolbar .nre-tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  min-width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.nre-toolbar .nre-tool:hover:not(:disabled) {
  color: var(--text-primary);
  background: var(--overlay-hover);
}

.nre-toolbar .nre-tool:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: 1px;
}

.nre-toolbar .nre-tool:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.nre-toolbar .nre-tool-active {
  color: var(--text-primary);
  background: var(--accent-primary-soft);
}

.nre-tool-icon {
  width: 15px;
  height: 15px;
}

/* ---------- 阅读态：正文直接排在页面上（框是「可写」的信号，读的时候不该出现） ---------- */

.nre-editor--reading .nre-content {
  min-height: 0;
}

.nre-editor--reading .nre-surface {
  min-height: 0;
  padding: 2px 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  /* 正文字号/行高读写同源（--text-md / --leading-relaxed）：16px·1.9 偏大偏松，
     且与编辑态不一致导致进出编辑时字号跳变 */
  font-size: var(--text-md);
  line-height: var(--leading-relaxed);
  cursor: text;
  transition: background-color 0.12s ease;
}

/* 可点信号：整块只在 hover 时透出一点底，不画框、不抢正文 */
.nre-editor--reading .nre-surface:hover {
  background: var(--overlay-subtle);
  border-radius: var(--radius-sm);
}

.nre-editor--reading .nre-surface p {
  margin: 0 0 1em;
}

/* 阅读态空篇提示：中性陈述，不用编辑态占位符口吻 */
.nre-read-empty {
  margin: 0;
  font-size: var(--text-md);
  line-height: var(--leading-relaxed);
  color: var(--text-quaternary);
}

.nre-link-pop {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-panel-raised);
  box-shadow: var(--shadow-sm);
}

.nre-link-input {
  flex: 1 1 auto;
  padding: 6px 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-field);
  color: var(--text-primary);
  font: inherit;
}

.nre-link-input:focus-visible {
  outline: none;
  border-color: var(--border-focus);
  box-shadow: var(--glow-accent);
}

.nre-link-error {
  margin: 0;
  font-size: 12px;
  color: var(--danger, #c0392b);
}

.nre-content {
  flex: 1 1 auto;
  display: flex;
  min-height: 220px;
}

/* 写作区：有边界的纸面（无框会让正文在页面上“飘”）＋ 文档化排版 */
.nre-surface {
  flex: 1 1 auto;
  min-height: 100%;
  padding: 12px 14px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-panel-soft);
  color: var(--text-primary);
  outline: none;
  font-size: var(--text-md);
  line-height: var(--leading-relaxed);
  transition: border-color 0.15s ease;
}

/* 聚焦只亮边框，不再画大环或左侧标尺 */
.nre-surface:focus-visible {
  outline: none;
  border-color: var(--border-focus);
}

.nre-surface .is-empty::before {
  content: attr(data-placeholder);
  float: left;
  height: 0;
  pointer-events: none;
  color: var(--text-tertiary);
}

.nre-surface p {
  margin: 0 0 0.72em;
}

.nre-surface p:last-child {
  margin-bottom: 0;
}

.nre-surface blockquote {
  margin: 0 0 0.72em;
  padding-left: 12px;
  border-left: 3px solid var(--border-accent);
  color: var(--text-secondary);
}

.nre-surface pre {
  margin: 0 0 0.72em;
  padding: 10px 12px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-field);
  overflow-x: auto;
  font-size: 13px;
  font-family: var(--font-mono, ui-monospace, monospace);
}

.nre-surface ul,
.nre-surface ol {
  margin: 0 0 0.72em;
  padding-left: 22px;
}

.nre-surface a {
  color: var(--accent-primary);
  text-decoration: underline;
}

.nre-surface hr {
  border: none;
  border-top: 1px solid var(--border-subtle);
  margin: 10px 0;
}

.nre-save-status {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
}

.nre-save-status-error {
  color: var(--danger, #c0392b);
}

.nre-actions {
  display: flex;
  gap: 8px;
}

/* ---- 乐观锁冲突横幅（GU §6.5：非模态、无遮罩、不抢焦点；警示感靠边框与位序，不靠红色） ---- */

.nre-conflict {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3, 12px);
  width: 100%;
  padding: var(--space-3, 12px) var(--space-4, 16px);
  border: 1px solid var(--border-strong, #6b7280);
  border-radius: var(--radius-md, 10px);
  background: var(--surface-panel-raised, rgba(255, 255, 255, 0.06));
}

.nre-conflict-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.nre-conflict-title {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.nre-conflict-body {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.nre-conflict-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 8px;
}

.nre-confirm-desc {
  margin: 0;
  font-size: 13px;
  color: var(--text-primary);
}
/* ============================================================
   v0.3 笔记空间（T2）— 三栏笔记页样式
   仅消费 globals.css 语义 token；类名统一 b3- 前缀。
   宽度定稿（GX seq=894，唯一一套）：
   - 1280 档：笔记本 240 | 笔记列表 320 | 编辑器自适应
   - 1100 档：208 | 280 | 612（编辑器 min 560）
   - ≤1040（两栏，由 store.layoutMode 驱动）：列表 280 | 阅读自适应
   - 正文列不再是固定的 548 窄密度（宽屏两侧会留出一大片空白），改按
     --b3-doc-width 封顶的自适应列（默认 1000），列表/标题/正文/关联区共用同一口径。
   ============================================================ */

.b3-page {
  --b3-nav-width: 240px;
  --b3-list-width: 320px;
  /* 正文列宽度上限：只此一处，列表/标题/正文/关联区共用 */
  --b3-doc-width: 1000px;
  position: relative;
  display: grid;
  grid-template-columns: var(--b3-nav-width) var(--b3-list-width) minmax(560px, 1fr);
  gap: 0;
  height: 100%;
  min-height: 0;
  background: var(--surface-app);
  color: var(--text-primary);
}
  .b3-page {
    --b3-nav-width: 208px;
    --b3-list-width: 280px;
  }

/* 两栏降级：笔记本列由列表头「笔记本：X ▾」下拉接管 */
.b3-page[data-layout='two-pane'] {
  grid-template-columns: minmax(280px, 340px) minmax(0, 1fr);
}

.b3-page[data-layout='two-pane'] .b3-nav {
  display: none;
}

/* ---------- 笔记本列 ---------- */

.b3-nav {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-height: 0;
  padding: var(--space-3);
  border-right: 1px solid var(--border-default);
  background: var(--surface-panel);
  overflow-y: auto;
}

.b3-nav-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.b3-nav-title {
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--text-tertiary);
}

.b3-nav-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-4) 0;
  font-size: var(--text-xs);
  color: var(--text-tertiary);
}

.b3-nav-error {
  color: var(--text-danger);
  font-size: var(--text-xs);
  text-align: center;
}

.b3-nav-list,
.b3-nav-sublist {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.b3-nav-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: var(--space-2);
}

.b3-nav-group-label {
  padding: 0 var(--space-2);
  font-size: var(--text-2xs);
  font-weight: 600;
  letter-spacing: 0.1em;
  color: var(--text-quaternary);
}

.b3-nav-item {
  position: relative;
  display: flex;
  align-items: center;
}

.b3-nav-row {
  justify-content: space-between;
  gap: var(--space-2);
  padding: 6px var(--space-2);
}

.b3-nav-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-sm);
  text-align: left;
  color: var(--text-primary);
}

.b3-nav-count {
  flex-shrink: 0;
  font-size: var(--text-2xs);
  color: var(--text-quaternary);
}

/* 选中态：左标尺承载「选中在哪」的主信号，底色只做轻衬。
   不再叠 1px accent 描边 + 文件名转 accent 色（三重信号在浅色主题下
   连成一片黄，用户反馈「选中色很丑」），标尺 + 加粗已足够可辨。 */
.b3-nav-list .b3-nav-row[aria-current='true'] {
  background: var(--accent-primary-faint);
  box-shadow: inset 3px 0 0 var(--accent-primary);
}

.b3-nav-list .b3-nav-row[aria-current='true']:hover {
  background: var(--accent-primary-faint);
}

.b3-nav-list .b3-nav-row[aria-current='true'] .b3-nav-name {
  font-weight: 600;
}

.b3-nav-list .b3-nav-row[aria-current='true'] .b3-nav-count {
  color: var(--text-secondary);
}

/* 右键菜单（导航列文件夹行 / 列表列笔记行共用，壳在 NoteContextMenuOverlay）：
   与 b3-scope-panel 同一浮层口径（raised 面板 + shadow-md），
   fixed 定位 + 透明遮罩捕获点击空白关闭（z 层级也与 scope 浮层一致） */
.b3-ctx-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9;
}

.b3-ctx-menu {
  position: fixed;
  z-index: 10;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 148px;
  padding: var(--space-1);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-panel-raised);
  box-shadow: var(--shadow-md);
}

.b3-ctx-item {
  justify-content: flex-start;
}

.b3-ctx-item--danger:hover:not(:disabled) {
  border-color: var(--border-danger);
  background: var(--state-danger-soft);
  color: var(--text-danger);
}

/* 导航主 CTA（图标态）与「我的文件夹」分组头（GU §4.1） */
.b3-nav-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0 0 var(--space-2);
  min-height: 24px;
}

.b3-nav-group-head .b3-nav-group-label {
  padding: 0;
}

/* ---------- 笔记列表列 ---------- */

.b3-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-height: 0;
  padding: var(--space-3);
  border-right: 1px solid var(--border-default);
  background: var(--surface-shell);
}

.b3-list-head {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.b3-list-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1);
  min-height: 28px;
}

.b3-search {
  position: relative;
  flex: 1;
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-field);
  padding: 0 var(--space-1) 0 var(--space-2);
}

.b3-search:focus-within {
  border-color: var(--border-accent);
  box-shadow: var(--glow-accent);
}

/* 搜索框内的前置放大镜：尺寸走 .ui-icon，这里只调间距与安静态颜色 */
.b3-search-glyph {
  margin-right: 3px;
  color: var(--text-quaternary);
}

.b3-search:focus-within .b3-search-glyph {
  color: var(--text-tertiary);
}

.b3-search-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-size: var(--text-sm);
  padding: 6px 0;
  outline: none;
}

/* 清除动作由自有的 ✕ 图标按钮承载，隐藏 Chromium 原生的搜索框清除钮（避免两个 ✕） */
.b3-search-input::-webkit-search-cancel-button {
  appearance: none;
  -webkit-appearance: none;
}

.b3-list-count {
  margin: 0;
  font-size: var(--text-2xs);
  color: var(--text-tertiary);
}

.b3-list-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-4) 0;
  font-size: var(--text-xs);
  color: var(--text-tertiary);
}

.b3-list-error {
  color: var(--text-danger);
  font-size: var(--text-xs);
  text-align: center;
}

.b3-list-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  overscroll-behavior: contain;
}

.b3-day-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.b3-day-label {
  margin: 0;
  padding: var(--space-1) var(--space-1) 2px;
  font-size: var(--text-2xs);
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--text-quaternary);
}

.b3-items {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.b3-item-btn {
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: var(--space-2);
  border-radius: var(--radius-md);
  text-align: left;
}

.b3-item-btn--active {
  background: var(--accent-primary-faint);
  box-shadow: inset 3px 0 0 var(--accent-primary);
}

.b3-item-btn--active:hover:not(:disabled) {
  background: var(--accent-primary-faint);
}

.b3-item-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  width: 100%;
}

.b3-item-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
}

.b3-item-time {
  flex-shrink: 0;
  font-size: var(--text-2xs);
  color: var(--text-quaternary);
}

.b3-item-snippet {
  width: 100%;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--text-tertiary);
}

.b3-list-foot {
  display: flex;
  justify-content: center;
  padding-top: var(--space-1);
}

/* ---------- 两栏「笔记本：X ▾」下拉 ---------- */

.b3-scope {
  position: relative;
}

.b3-scope-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9;
}

.b3-scope-panel {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 10;
  min-width: 220px;
  max-width: 320px;
  padding: var(--space-1);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-panel-raised);
  box-shadow: var(--shadow-md);
}

.b3-scope-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.b3-scope-row {
  position: relative;
  display: flex;
  align-items: center;
}

.b3-scope-item {
  justify-content: flex-start;
  gap: var(--space-1);
  padding: 6px var(--space-2);
}

.b3-scope-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
  font-size: var(--text-sm);
  color: var(--text-primary);
}

.b3-scope-foot {
  margin-top: var(--space-1);
  padding-top: var(--space-1);
  border-top: 1px solid var(--border-subtle);
}

.b3-scope-create {
  justify-content: flex-start;
  font-size: var(--text-sm);
}

/* ---------- 阅读列（v0.3.1 文档化） ---------- */

.b3-reader {
  display: flex;
  flex-direction: column;
  gap: 0;
  min-width: 0;
  min-height: 0;
  padding: var(--space-4) var(--space-5) 0;
  overflow: hidden;
  background: var(--surface-panel);
}

.b3-reader-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-8) 0;
  font-size: var(--text-xs);
  color: var(--text-tertiary);
}

.b3-reader-error {
  color: var(--text-danger);
  font-size: var(--text-xs);
}

/* 列头：面包屑（静态文本）+ 导入回显 + ⋯ */
.b3-doc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  width: 100%;
  max-width: var(--b3-doc-width);
  margin: 0 auto;
  padding-bottom: var(--space-2);
}

.b3-doc-crumb {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  font-size: var(--text-2xs);
  color: var(--text-quaternary);
  white-space: nowrap;
  overflow: hidden;
}

.b3-doc-crumb-sep {
  flex-shrink: 0;
  color: var(--text-quaternary);
}

.b3-doc-crumb-folder {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text-tertiary);
}

.b3-doc-head-tools {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  flex-shrink: 0;
}

/* 正文滚动区：文档流唯一滚动容器 */
.b3-doc-scroll {
  flex: 1;
  min-height: 0;
  width: 100%;
  max-width: var(--b3-doc-width);
  margin: 0 auto;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding-bottom: var(--space-8);
  overscroll-behavior: contain;
}

/* 标题：22px 无框、无表单感；阅读态点击进编辑 */
.b3-doc-title-wrap {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.b3-doc-title {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-family: inherit;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -0.01em;
  padding: 0;
  outline: none;
  cursor: text;
}

.b3-doc-title[readonly] {
  cursor: text;
}

.b3-doc-title:focus-visible {
  outline: 2px solid var(--border-accent);
  outline-offset: 2px;
  border-radius: var(--radius-sm);
}

.b3-doc-title::placeholder {
  color: var(--text-quaternary);
}

.b3-doc-title-error {
  margin: 0;
  font-size: var(--text-2xs);
  color: var(--text-danger);
}

.b3-doc-meta {
  margin: 0;
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--text-2xs);
  color: var(--text-quaternary);
}

.b3-doc-meta-sep {
  color: var(--text-quaternary);
}

.b3-doc-meta-link,
.b3-doc-meta-error {
  font-size: var(--text-2xs);
  font-weight: 400;
  padding: 0;
}

.b3-doc-meta-error {
  color: var(--text-danger);
}

.b3-doc-body {
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* ---------- 阅读位：排版预览（手动开关，默认仍走编辑器原文） ---------- */

/* 开关：与「已导入」同一安静档位；没有按下态——文案本身已说清下一步是什么 */
.b3-preview-toggle {
  font-size: var(--text-2xs);
  color: var(--text-tertiary);
  padding: 0 var(--space-1);
}

/* 预览正文：沿用阅读正文档位（--text-md / 1.7），与编辑器原文同档，切换不跳字号 */
.b3-preview .markdown-content {
  font-size: var(--text-md);
  line-height: var(--leading-relaxed);
}

/* 标题降一档：22px 文档标题已在上面，正文里的 h1/h2 不能跟它抢层级；去下划线。
   尺寸用 em 跟正文同比例，日后改正文档位时层级不会走形 */
.b3-preview .markdown-content h1 {
  font-size: 1.4em;
}

.b3-preview .markdown-content h2 {
  font-size: 1.28em;
}

.b3-preview .markdown-content h1,
.b3-preview .markdown-content h2 {
  border-bottom: 0;
  padding-bottom: 0;
}

.b3-preview .markdown-content h3 {
  font-size: 1.12em;
}

.b3-preview .markdown-content h4,
.b3-preview .markdown-content h5,
.b3-preview .markdown-content h6 {
  font-size: 1em;
}

/* 首块不留上边距：标题前面不该多一段空白（streamdown 可能多包一层 div） */
.b3-preview .markdown-content > :first-child,
.b3-preview .markdown-content > div > :first-child {
  margin-top: 0;
}

/* 关联区：折叠条 + 两组（本篇引用 / 引用了本篇） */
.b3-related {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin-top: var(--space-3);
  padding-top: var(--space-2);
  border-top: 1px solid var(--border-subtle);
}

.b3-related-toggle {
  align-self: flex-start;
  font-size: var(--text-xs);
  color: var(--text-tertiary);
  padding: 0 var(--space-1);
}

.b3-related-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-1) var(--space-1) var(--space-2);
}

.b3-broken-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  font-size: var(--text-xs);
}

.b3-broken-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-danger);
}

.b3-guard-desc {
  margin: 0 0 var(--space-3);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.b3-guard-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}

.b3-reader-section-title {
  margin: 0 0 var(--space-1);
  font-size: var(--text-2xs);
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--text-quaternary);
}

.b3-reader-links {
  width: 100%;
  max-width: var(--b3-doc-width);
  margin: 0 auto;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-panel-soft);
}

.b3-reader-hint {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--text-quaternary);
}

.b3-link-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.b3-broken-item {
  font-size: var(--text-xs);
  color: var(--text-danger);
}

.b3-move-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

/* 移动弹窗：无文件夹固定第一 +「我的文件夹」分组（GU §4.9） */
.b3-move-row {
  justify-content: space-between;
  gap: var(--space-2);
  padding: 6px var(--space-2);
}

.b3-move-row.is-selected {
  background: var(--accent-primary-soft);
}

.b3-move-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
  font-size: var(--text-sm);
  color: var(--text-primary);
}

.b3-move-current {
  flex-shrink: 0;
  font-size: var(--text-2xs);
  color: var(--text-quaternary);
}

.b3-move-group {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: var(--space-2);
}

.b3-move-group-label {
  padding: 0 var(--space-2);
  font-size: var(--text-2xs);
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--text-quaternary);
}

.b3-move-sublist {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

/* ---------- 弹窗表单 ---------- */

.b3-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.b3-field-label {
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.b3-field-input {
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-field);
  color: var(--text-primary);
  font-size: var(--text-sm);
  padding: 8px var(--space-2);
  outline: none;
}

.b3-field-input:focus {
  border-color: var(--border-accent);
  box-shadow: var(--glow-accent);
  background: var(--surface-field-focus);
}

.b3-field-error {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--text-danger);
}

.b3-confirm-question {
  margin: 0;
  font-size: var(--text-md);
  font-weight: 600;
  color: var(--text-primary);
}

.b3-confirm-sentence {
  margin: var(--space-2) 0 0;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--text-secondary);
}

/* ---------- 页内轻提示 ---------- */

.b3-notice {
  position: absolute;
  left: 50%;
  bottom: var(--space-4);
  transform: translateX(-50%);
  z-index: 20;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  max-width: 480px;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-accent);
  border-radius: var(--radius-pill);
  background: var(--surface-panel-raised);
  box-shadow: var(--shadow-md);
  font-size: var(--text-xs);
  color: var(--text-primary);
}

.b3-notice-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

/* 删除入口的危险色文字（Ghost 按钮内的视觉提示，不加新色值） */
.b3-danger-text {
  color: var(--text-danger);
}

/* 导入知识库弹窗（副本状态行） */
.b3-import-loading {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-4) 0;
  font-size: var(--text-xs);
  color: var(--text-tertiary);
}

.b3-import-empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-2) 0 var(--space-4);
}

.b3-import-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  max-height: 320px;
  overflow-y: auto;
}

.b3-import-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
}

.b3-import-row-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.b3-import-library {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.b3-import-state {
  font-size: var(--text-2xs);
  color: var(--text-tertiary);
}

.b3-import-row-actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-shrink: 0;
}

.b3-import-notice {
  margin: var(--space-3) 0 0;
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

/* ---------- v0.3.1：列表行上下文（文件夹名仅「全部笔记」视图） ---------- */

.b3-item-meta {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  margin-top: 2px;
  font-size: var(--text-2xs);
  color: var(--text-quaternary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---------- v0.3.1：⋯ 动作菜单（GU §3/§4.3；阅读位） ---------- */

.b3-actions-menu {
  position: relative;
  display: inline-flex;
}

.b3-actions-panel {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 30;
  width: 168px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: var(--space-1);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-panel-raised);
  box-shadow: var(--shadow-md);
}

.b3-actions-item {
  justify-content: flex-start;
  font-size: var(--text-xs);
  padding: 6px var(--space-2);
  border-radius: var(--radius-sm);
}

.b3-actions-item.is-active,
.b3-actions-item:hover {
  background: var(--overlay-hover);
}

/* ---------- v0.3.1：导入回显 chip + popover（GU §4.6） ---------- */

.b3-imports-anchor {
  position: relative;
  display: inline-flex;
}

.b3-imports-chip {
  font-size: var(--text-2xs);
  color: var(--text-tertiary);
  padding: 0 var(--space-1);
}

.b3-imports-popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 30;
  width: 240px;
  padding: var(--space-2);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-panel-raised);
  box-shadow: var(--shadow-md);
}

.b3-imports-popover-title {
  margin: 0 0 var(--space-1);
  font-size: var(--text-2xs);
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--text-quaternary);
}

.b3-imports-popover-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.b3-imports-popover-row {
  display: grid;
  grid-template-columns: 1fr auto;
  grid-template-areas:
    'name actions'
    'state actions';
  gap: 2px var(--space-2);
  align-items: center;
  padding: var(--space-1) 0;
}

.b3-imports-popover-name {
  grid-area: name;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-primary);
}

.b3-imports-popover-state {
  grid-area: state;
  font-size: var(--text-2xs);
  color: var(--text-tertiary);
}

.b3-imports-popover-actions {
  grid-area: actions;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  flex-shrink: 0;
  font-size: var(--text-2xs);
}

.b3-imports-popover-latest {
  font-size: var(--text-2xs);
  color: var(--text-quaternary);
}

.b3-imports-popover-notice {
  margin: var(--space-2) 0 0;
  font-size: var(--text-2xs);
  color: var(--text-secondary);
}

/* ---------- v0.3.1：撤销 toast（与常规 notice 叠放，位于其上方） ---------- */

.b3-undo-toast {
  bottom: calc(var(--space-4) + 44px);
}

.b3-notice-link {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--accent-primary);
  padding: 0;
}
  .b3-doc-crumb {
    max-width: 160px;
  }

  .b3-doc-crumb-folder {
    max-width: 110px;
  }

  .b3-list-tools {
    flex-wrap: nowrap;
  }

  .b3-doc-head {
    gap: var(--space-2);
  }
`

/* ---------------- 笔记根组件（三本 + 列表 + 阅读编辑 + KB 台账） ---------------- */
export function NotesRoot({ initialNotebookId }) {
  const [notebooks, setNotebooks] = useState([])
  const [totalNoteCount, setTotalNoteCount] = useState(0)
  const [activeNotebookId, setActiveNotebookId] = useState(initialNotebookId ?? '')
  const [notes, setNotes] = useState([])
  const [selected, setSelected] = useState(null)
  const [detailError, setDetailError] = useState('')
  const [listError, setListError] = useState('')
  const [notice, setNotice] = useState('')
  const [mode, setMode] = useState('read')
  const [layoutMode, setLayoutMode] = useState('three-pane')
  const [dialog, setDialog] = useState(null)
  const [dialogError, setDialogError] = useState('')
  const [importsVersion, setImportsVersion] = useState(0)
  const [imports, setImports] = useState([])
  const containerRef = useRef(null)
  const titleRef = useRef(null)
  const [nowIso] = useState(() => new Date().toISOString())
  const refreshNotebooks = useCallback(async () => {
    const value = await notesApi('/notebooks')
    setNotebooks(value.items)
    setTotalNoteCount(value.totalNoteCount)
    setActiveNotebookId((current) => current || value.items[0]?.id || '')
    return value.items
  }, [])
  const refreshNotes = useCallback(async (notebookId) => {
    if (!notebookId) { setNotes([]); return }
    try {
      const value = await notesApi('/list?notebookId=' + encodeURIComponent(notebookId))
      setNotes(value.items)
      setListError('')
    } catch (error) { setListError(error.message) }
  }, [])
  useEffect(() => { void refreshNotebooks().catch((error) => setListError(error.message)) }, [refreshNotebooks])
  useEffect(() => { void refreshNotes(activeNotebookId) }, [activeNotebookId, refreshNotes])
  // 响应式断点按本插件容器宽度（原 store.layoutMode 按 window.innerWidth，本包改容器观测）
  useEffect(() => {
    const element = containerRef.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width ?? 0
      setLayoutMode(width <= 640 ? 'two-pane' : 'three-pane')
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [notice])
  const openNote = useCallback(async (id) => {
    setMode('read')
    try {
      const value = await notesApi('/get?id=' + encodeURIComponent(id))
      setSelected(value)
      setDetailError('')
      setImportsVersion((version) => version + 1)
    } catch (error) { setDetailError(error.message) }
  }, [])
  useEffect(() => {
    if (!selected) return
    let active = true
    notesApi('/kb/imports?noteId=' + encodeURIComponent(selected.id)).then((value) => { if (active) setImports(value.items || []) }).catch(() => { if (active) setImports([]) })
    return () => { active = false }
  }, [selected, importsVersion])
  const note = selected
  const port = useMemo(() => ({
    get: (input) => notesApi('/get?id=' + encodeURIComponent(input.id)),
    update: (input) => notesApi('/update', input),
  }), [])
  const onNoteUpdated = useCallback((saved) => {
    setSelected(saved)
    void refreshNotes(activeNotebookId)
    void refreshNotebooks().catch(() => {})
  }, [refreshNotes, refreshNotebooks, activeNotebookId])
  const autosave = useNoteRichAutosave({ port, note, onNoteUpdated })
  const guard = autosave.requestRun
  useEffect(() => { setMode('read') }, [note?.id])
  const dirtyRef = useRef(autosave.dirty)
  const saveNowRef = useRef(autosave.saveNow)
  useEffect(() => {
    dirtyRef.current = autosave.dirty
    saveNowRef.current = autosave.saveNow
  })
  const exitEdit = useCallback(() => {
    setMode('read')
    if (dirtyRef.current) saveNowRef.current()
  }, [])
  useEffect(() => {
    if (mode !== 'edit') return
    const onPointerDown = (event) => {
      const target = event.target
      if (!target) return
      if (target.closest('[data-testid="b3-reader"]')) return
      if (target.closest('[role="dialog"]')) return
      exitEdit()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [mode, exitEdit])
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Escape' || mode !== 'edit') return
      exitEdit()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [mode, exitEdit])
  const createNote = useCallback(() => {
    guard(() => {
      void (async () => {
        const notebookId = activeNotebookId
        if (!notebookId) return
        const created = await notesApi('/create', { notebookId, title: '', contentJson: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }) })
        await refreshNotes(notebookId)
        await refreshNotebooks().catch(() => {})
        setSelected(created)
        setMode('edit')
        window.requestAnimationFrame(() => titleRef.current?.focus())
      })()
    })
  }, [guard, activeNotebookId, refreshNotes, refreshNotebooks])
  const pickNotebook = (id) => {
    if (id === activeNotebookId) return
    setMode('read')
    guard(() => { setActiveNotebookId(id); setSelected(null) })
  }
  const runDialog = async (task) => {
    setDialogError('')
    try { await task(); setDialog(null) } catch (error) { setDialogError(error.message) }
  }
  const moveNote = (notebookId) => {
    if (!note) return
    guard(() => {
      void notesApi('/move', { id: note.id, notebookId }).then(async (result) => {
        setSelected(result.note)
        await refreshNotes(notebookId)
        await refreshNotebooks().catch(() => {})
        setNotice(result.brokenIncomingLinks > 0 ? `已移动；原位置 ${result.brokenIncomingLinks} 条入链转为断链留痕。` : '已移动。')
      })
    })
  }
  const deleteNote = () => {
    if (!note) return
    guard(() => {
      void notesApi('/delete', { id: note.id }).then(async () => {
        setSelected(null)
        await refreshNotes(activeNotebookId)
        await refreshNotebooks().catch(() => {})
        setNotice('笔记已删除；知识库中的副本保留（台账留痕）。')
      })
    })
  }
  const exportNote = async (format) => {
    if (!note) return
    try {
      const value = await notesApi(`/export/${format}?noteId=` + encodeURIComponent(note.id))
      const blob = new Blob([value.content], { type: value.contentType })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = value.filename
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setNotice(`已导出 ${value.filename}。`)
    } catch (error) { setNotice('导出失败：' + error.message) }
  }
  const copyToKnowledgeBase = async () => {
    if (!note) return
    try {
      const receipt = await notesApi('/kb/import', { noteId: note.id })
      setImportsVersion((version) => version + 1)
      setNotice(`已复制到知识库：笔记 r${receipt.noteRevision} → ${receipt.wikiId}（${receipt.importDocId}${receipt.created ? '，新建副本' : '，已有副本不重复'}）。`)
    } catch (error) { setNotice('复制未完成：' + error.message + '；笔记未受影响，可重试。') }
  }
  const activeNotebook = notebooks.find((item) => item.id === activeNotebookId) ?? null
  const editorReady = note !== null && autosave.draft !== null
  const conflict = autosave.conflict
  return h('section', { ref: containerRef, className: 'b3-page', 'data-layout': layoutMode, 'data-testid': 'b3-notes-page', 'data-notes-application': true },
    h('style', null, NOTES_CSS),
    // 笔记本列
    h('nav', { className: 'b3-nav', 'aria-label': '笔记本' },
      h('div', { className: 'b3-nav-head' }, h('span', { className: 'b3-nav-title' }, '笔记本'),
        h('button', { type: 'button', 'aria-label': '新建笔记本', 'data-testid': 'b3-new-notebook', onClick: () => { setDialogError(''); setDialog({ kind: 'create', name: '' }) } }, '＋')),
      h('button', { type: 'button', className: 'b3-nav-item', onClick: () => pickNotebook(notebooks[0]?.id || '') }, `全部笔记 ${totalNoteCount}`),
      notebooks.map((item) => h('div', { key: item.id, className: 'b3-nav-item-wrap' },
        h('button', { type: 'button', className: 'b3-nav-item' + (item.id === activeNotebookId ? ' b3-nav-item--active' : ''), onClick: () => pickNotebook(item.id) },
          `${item.kind === 'case' ? '案' : item.kind === 'inbox' ? '收' : '本'} · ${item.name} ${item.noteCount}`),
        item.kind === 'custom' ? h('span', { className: 'b3-nav-item-actions' },
          h('button', { type: 'button', 'aria-label': '重命名笔记本 ' + item.name, onClick: () => { setDialogError(''); setDialog({ kind: 'rename', id: item.id, name: item.name }) } }, '改'),
          h('button', { type: 'button', 'aria-label': '删除笔记本 ' + item.name, onClick: () => { setDialogError(''); setDialog({ kind: 'delete', id: item.id, name: item.name, moveToNotebookId: '' }) } }, '删')) : null)),
      listError ? h('p', { className: 'b3-nav-error', role: 'alert' }, listError) : null),
    // 笔记列表
    h('div', { className: 'b3-list', 'aria-label': '笔记列表' },
      h('div', { className: 'b3-list-head' },
        h('span', null, activeNotebook?.name ?? '全部笔记'),
        h('button', { type: 'button', 'data-testid': 'b3-new-note', 'aria-label': '新建笔记', onClick: createNote }, '＋ 新建笔记')),
      notes.length === 0 ? h('p', { className: 'b3-list-empty' }, '本笔记本还没有笔记。') : null,
      notes.map((row) => h('button', { key: row.id, type: 'button', className: 'b3-list-item' + (row.id === note?.id ? ' b3-list-item--active' : ''), 'data-note-id': row.id, onClick: () => { if (row.id !== note?.id) { setMode('read'); guard(() => { void openNote(row.id) }) } } },
        h('strong', null, row.title || '（未命名）'),
        h('span', { className: 'b3-list-item-meta' }, `r${row.revision} · ${new Date(row.updatedAt).toLocaleString()}`),
        h('span', { className: 'b3-list-item-snippet' }, row.snippet)))),
    // 阅读位
    h('article', { className: 'b3-reader', 'data-testid': 'b3-reader', 'aria-label': '笔记阅读' },
      detailError ? h('p', { role: 'alert' }, detailError) : null,
      !note ? h('p', { className: 'b3-reader-empty' }, '从左侧选择一篇笔记，或新建一篇。') : h(React.Fragment, null,
        h('header', { className: 'b3-reader-head' },
          h('input', {
            ref: titleRef, className: 'b3-title-input', value: autosave.draft?.title ?? note.title ?? '', 'aria-label': '标题',
            readOnly: mode !== 'edit', placeholder: '填写标题后，其他笔记才能引用它',
            onChange: (event) => autosave.handleDraftChange({ title: event.target.value.slice(0, NOTE_TITLE_MAX) }),
          }),
          h('div', { className: 'b3-reader-actions' },
            mode === 'read' ? h('button', { type: 'button', 'data-testid': 'b3-edit', onClick: (event) => { setMode('edit'); void event } }, '编辑') : h('button', { type: 'button', onClick: exitEdit }, '完成'),
            h('button', { type: 'button', onClick: () => exportNote('md') }, '导出 Markdown'),
            h('button', { type: 'button', onClick: () => exportNote('html') }, '导出 HTML'),
            h('button', { type: 'button', 'data-testid': 'b3-kb-copy', onClick: () => { void copyToKnowledgeBase() } }, '复制到知识库'),
            h('button', { type: 'button', 'aria-label': '移动笔记', onClick: () => setDialog({ kind: 'move', id: note.id, moveToNotebookId: '' }) }, '移动到…'),
            h('button', { type: 'button', 'aria-label': '删除笔记', onClick: deleteNote }, '删除'))),
        h('p', { className: 'nre-save-status' + (autosave.saveStatus === 'error' ? ' nre-save-status-error' : '') },
          autosave.saveStatus === 'saving' ? '保存中…' : autosave.saveStatus === 'saved' ? '已保存' : autosave.saveError ?? `版本 r${note.revision}`),
        note.sourceRef ? h('p', { className: 'b3-source-ref' }, `原材料定位：${note.sourceRef.materialId}${note.sourceRef.page !== undefined && note.sourceRef.page !== '' ? ' · 第 ' + note.sourceRef.page + ' 页' : ''}${note.sourceRef.revision !== undefined ? ' · 版本 r' + note.sourceRef.revision : ''}`) : null,
        conflict?.open ? h('div', { className: 'nre-conflict', role: 'alertgroup', 'data-testid': 'b3-conflict' },
          h('div', { className: 'nre-conflict-text' },
            h('p', { className: 'nre-conflict-title' }, NOTE_CONFLICT_TITLE),
            h('p', { className: 'nre-conflict-body' }, NOTE_CONFLICT_BODY),
            conflict.confirmOpen ? h('p', { className: 'nre-confirm-desc' }, NOTE_CONFLICT_LOAD_CONFIRM) : null),
          h('div', { className: 'nre-conflict-actions' },
            conflict.confirmOpen
              ? h(React.Fragment, null,
                  h('button', { type: 'button', onClick: conflict.onLoadCancel }, '取消'),
                  h('button', { type: 'button', onClick: conflict.onLoadConfirm }, NOTE_CONFLICT_LOAD))
              : h(React.Fragment, null,
                  h('button', { type: 'button', 'aria-label': '关闭提示', onClick: conflict.onDismiss }, '✕'),
                  h('button', { type: 'button', onClick: conflict.onLoadRequest }, NOTE_CONFLICT_LOAD),
                  h('button', { type: 'button', 'data-testid': 'b3-conflict-overwrite', disabled: autosave.busy, onClick: conflict.onOverwrite }, autosave.busy ? '保存中…' : NOTE_CONFLICT_OVERWRITE)))) : null,
        editorReady ? h(NoteRichEditor, {
          noteId: note.id,
          draft: autosave.draft,
          editable: mode === 'edit',
          busy: autosave.busy,
          onChange: autosave.handleDraftChange,
          onRequestEdit: () => setMode('edit'),
        }) : null,
        imports.length > 0 ? h('details', { className: 'b3-imports' },
          h('summary', null, `知识库副本（${imports.length}）`),
          imports.map((row) => h('p', { key: row.wikiId, 'data-kb-import': row.importDocId },
            `${row.wikiId} · ${row.importDocId} · 副本 r${row.noteRevision}${row.stale ? ' · 版本落后（笔记已是其他版本，更新副本前不覆盖）' : ' · 与笔记一致'} · 导入于 ${new Date(row.importedAt).toLocaleString()}`))) : null)),
    // 笔记本对话框
    dialog ? h('div', { role: 'dialog', 'aria-label': '笔记本操作', className: 'b3-dialog' },
      h('h3', null, { create: '新建笔记本', rename: '重命名笔记本', delete: '删除笔记本', move: '移动笔记' }[dialog.kind]),
      dialogError ? h('p', { role: 'alert' }, dialogError) : null,
      dialog.kind !== 'move' ? h('label', null, '名称', h('input', { value: dialog.name ?? '', 'aria-label': '笔记本名称', onChange: (event) => setDialog({ ...dialog, name: event.target.value }) })) : null,
      dialog.kind === 'delete' ? h('label', null, '笔记去向（本子里有笔记时必选）',
        h('select', { value: dialog.moveToNotebookId, 'aria-label': '迁移目标', onChange: (event) => setDialog({ ...dialog, moveToNotebookId: event.target.value }) },
          h('option', { value: '' }, '选择去向'),
          notebooks.filter((item) => item.id !== dialog.id).map((item) => h('option', { key: item.id, value: item.id }, item.name)))) : null,
      dialog.kind === 'move' ? h('label', null, '目标笔记本',
        h('select', { value: dialog.moveToNotebookId, 'aria-label': '移动目标', onChange: (event) => setDialog({ ...dialog, moveToNotebookId: event.target.value }) },
          h('option', { value: '' }, '选择目标'),
          notebooks.filter((item) => item.kind !== 'case' || item.caseId === note?.caseId).map((item) => h('option', { key: item.id, value: item.id }, item.name)))) : null,
      h('div', { className: 'b3-dialog-actions' },
        h('button', { type: 'button', onClick: () => setDialog(null) }, '取消'),
        dialog.kind === 'create' ? h('button', { type: 'button', onClick: () => runDialog(async () => { await notesApi('/notebooks/create', { name: dialog.name }); await refreshNotebooks().catch(() => {}) }) }, '创建') : null,
        dialog.kind === 'rename' ? h('button', { type: 'button', onClick: () => runDialog(async () => { await notesApi('/notebooks/rename', { id: dialog.id, name: dialog.name }); await refreshNotebooks().catch(() => {}) }) }, '保存') : null,
        dialog.kind === 'delete' ? h('button', { type: 'button', onClick: () => runDialog(async () => {
          const body = { id: dialog.id }
          if (dialog.moveToNotebookId) body.moveToNotebookId = dialog.moveToNotebookId
          const result = await notesApi('/notebooks/delete', body)
          if (dialog.id === activeNotebookId) { setActiveNotebookId(notebooks[0]?.id || ''); setSelected(null) }
          await refreshNotebooks().catch(() => {})
          setNotice(result.movedNotes > 0 ? `已删除；${result.movedNotes} 篇笔记转移并重算双链。` : '已删除笔记本。')
        }) }, '删除') : null,
        dialog.kind === 'move' ? h('button', { type: 'button', disabled: !dialog.moveToNotebookId, onClick: () => { setDialog(null); moveNote(dialog.moveToNotebookId) } }, '移动') : null)) : null,
    // 脏守卫对话框
    autosave.pendingRun ? h('div', { role: 'dialog', 'aria-label': NOTE_GUARD_TITLE, className: 'b3-dialog', 'data-testid': 'b3-guard' },
      h('h3', null, NOTE_GUARD_TITLE),
      h('p', null, '切换前先处理未保存的改动。'),
      h('div', { className: 'b3-dialog-actions' },
        h('button', { type: 'button', onClick: autosave.guardCancel }, NOTE_GUARD_CANCEL),
        h('button', { type: 'button', onClick: autosave.guardDiscard }, NOTE_GUARD_DISCARD),
        h('button', { type: 'button', disabled: autosave.busy, onClick: autosave.guardSaveAndContinue }, autosave.busy ? '保存中…' : NOTE_GUARD_SAVE))) : null,
    notice ? h('div', { className: 'b3-notice', role: 'status', 'data-testid': 'b3-notice' }, notice) : null)
}

export default NotesRoot
