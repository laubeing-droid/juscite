/* P07-W01 笔记空间客户端入口（export default 笔记根组件；由 cases-client-source.js import）。 */
import { NOTES_CSS } from './notes-styles.js'
import {
  NOTE_CONFLICT_BODY, NOTE_CONFLICT_LOAD, NOTE_CONFLICT_LOAD_CONFIRM, NOTE_CONFLICT_OVERWRITE, NOTE_CONFLICT_TITLE,
  NOTE_GUARD_CANCEL, NOTE_GUARD_DISCARD, NOTE_GUARD_SAVE, NOTE_GUARD_TITLE, NOTE_TITLE_MAX,
  NoteRichEditor, richDraftToEditorInput, useNoteRichAutosave, validateRichDocJson,
} from './notes-editor.js'

export { NoteRichEditor, richDraftToEditorInput, useNoteRichAutosave, validateRichDocJson }

const React = require('react')
const h = React.createElement
const { useState, useEffect, useMemo, useRef, useCallback } = React
const API = '/v1/dsh/plugin-api/api/juscite-cases/notes'

async function notesApi(path, body) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  let result
  try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
  if (!response.ok) {
    const error = new Error(typeof result.error === 'string' ? result.error : result.message || '操作未完成')
    error.payload = result; error.code = result.code; error.status = response.status
    throw error
  }
  return result
}

function NotesSidebar({ notebooks, totalNoteCount, activeNotebookId, listError, notes, note, activeNotebook, pickNotebook, setDialog, setDialogError, createNote, onSelectNote }) {
  return h(React.Fragment, null,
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
    h('div', { className: 'b3-list', 'aria-label': '笔记列表' },
      h('div', { className: 'b3-list-head' }, h('span', null, activeNotebook?.name ?? '全部笔记'),
        h('button', { type: 'button', 'data-testid': 'b3-new-note', 'aria-label': '新建笔记', onClick: createNote }, '＋ 新建笔记')),
      notes.length === 0 ? h('p', { className: 'b3-list-empty' }, '本笔记本还没有笔记。') : null,
      notes.map((row) => h('button', { key: row.id, type: 'button', className: 'b3-list-item' + (row.id === note?.id ? ' b3-list-item--active' : ''), 'data-note-id': row.id, onClick: () => onSelectNote(row.id) },
        h('strong', null, row.title || '（未命名）'),
        h('span', { className: 'b3-list-item-meta' }, `r${row.revision} · ${new Date(row.updatedAt).toLocaleString()}`),
        h('span', { className: 'b3-list-item-snippet' }, row.snippet)))))
}

function NotesReader({ note, detailError, titleRef, autosave, mode, setMode, exitEdit, exportNote, copyToKnowledgeBase, setDialog, deleteNote, imports }) {
  const editorReady = note !== null && autosave.draft !== null, conflict = autosave.conflict
  return h('article', { className: 'b3-reader', 'data-testid': 'b3-reader', 'aria-label': '笔记阅读' },
    detailError ? h('p', { role: 'alert' }, detailError) : null,
    !note ? h('p', { className: 'b3-reader-empty' }, '从左侧选择一篇笔记，或新建一篇。') : h(React.Fragment, null,
      h('header', { className: 'b3-reader-head' },
        h('input', { ref: titleRef, className: 'b3-title-input', value: autosave.draft?.title ?? note.title ?? '', 'aria-label': '标题', readOnly: mode !== 'edit', placeholder: '填写标题后，其他笔记才能引用它', onChange: (e) => autosave.handleDraftChange({ title: e.target.value.slice(0, NOTE_TITLE_MAX) }) }),
        h('div', { className: 'b3-reader-actions' },
          mode === 'read' ? h('button', { type: 'button', 'data-testid': 'b3-edit', onClick: () => setMode('edit') }, '编辑') : h('button', { type: 'button', onClick: exitEdit }, '完成'),
          h('button', { type: 'button', onClick: () => exportNote('md') }, '导出 Markdown'),
          h('button', { type: 'button', onClick: () => exportNote('html') }, '导出 HTML'),
          h('button', { type: 'button', 'data-testid': 'b3-kb-copy', onClick: () => { void copyToKnowledgeBase() } }, '复制到知识库'),
          h('button', { type: 'button', 'aria-label': '移动笔记', onClick: () => setDialog({ kind: 'move', id: note.id, moveToNotebookId: '' }) }, '移动到…'),
          h('button', { type: 'button', 'aria-label': '删除笔记', onClick: deleteNote }, '删除'))),
      h('p', { className: 'nre-save-status' + (autosave.saveStatus === 'error' ? ' nre-save-status-error' : '') },
        autosave.saveStatus === 'saving' ? '保存中…' : autosave.saveStatus === 'saved' ? '已保存' : autosave.saveError ?? `版本 r${note.revision}`),
      note.sourceRef ? h('p', { className: 'b3-source-ref' }, `原材料定位：${note.sourceRef.materialId}${note.sourceRef.page !== undefined && note.sourceRef.page !== '' ? ' · 第 ' + note.sourceRef.page + ' 页' : ''}${note.sourceRef.revision !== undefined ? ' · 版本 r' + note.sourceRef.revision : ''}`) : null,
      conflict?.open ? h('div', { className: 'nre-conflict', role: 'alertgroup', 'data-testid': 'b3-conflict' },
        h('div', { className: 'nre-conflict-text' }, h('p', { className: 'nre-conflict-title' }, NOTE_CONFLICT_TITLE), h('p', { className: 'nre-conflict-body' }, NOTE_CONFLICT_BODY), conflict.confirmOpen ? h('p', { className: 'nre-confirm-desc' }, NOTE_CONFLICT_LOAD_CONFIRM) : null),
        h('div', { className: 'nre-conflict-actions' }, conflict.confirmOpen
          ? h(React.Fragment, null, h('button', { type: 'button', onClick: conflict.onLoadCancel }, '取消'), h('button', { type: 'button', onClick: conflict.onLoadConfirm }, NOTE_CONFLICT_LOAD))
          : h(React.Fragment, null, h('button', { type: 'button', 'aria-label': '关闭提示', onClick: conflict.onDismiss }, '✕'), h('button', { type: 'button', onClick: conflict.onLoadRequest }, NOTE_CONFLICT_LOAD), h('button', { type: 'button', 'data-testid': 'b3-conflict-overwrite', disabled: autosave.busy, onClick: conflict.onOverwrite }, autosave.busy ? '保存中…' : NOTE_CONFLICT_OVERWRITE)))) : null,
      editorReady ? h(NoteRichEditor, { noteId: note.id, draft: autosave.draft, editable: mode === 'edit', busy: autosave.busy, onChange: autosave.handleDraftChange, onRequestEdit: () => setMode('edit') }) : null,
      imports.length > 0 ? h('details', { className: 'b3-imports' }, h('summary', null, `知识库副本（${imports.length}）`),
        imports.map((row) => h('p', { key: row.wikiId, 'data-kb-import': row.importDocId }, `${row.wikiId} · ${row.importDocId} · 副本 r${row.noteRevision}${row.stale ? ' · 版本落后（笔记已是其他版本，更新副本前不覆盖）' : ' · 与笔记一致'} · 导入于 ${new Date(row.importedAt).toLocaleString()}`))) : null))
}

function NotesDialogs({ dialog, dialogError, setDialog, notebooks, note, activeNotebookId, setActiveNotebookId, setSelected, refreshNotebooks, setNotice, runDialog, moveNote, autosave }) {
  return h(React.Fragment, null,
    dialog ? h('div', { role: 'dialog', 'aria-label': '笔记本操作', className: 'b3-dialog' },
      h('h3', null, { create: '新建笔记本', rename: '重命名笔记本', delete: '删除笔记本', move: '移动笔记' }[dialog.kind]),
      dialogError ? h('p', { role: 'alert' }, dialogError) : null,
      dialog.kind !== 'move' ? h('label', null, '名称', h('input', { value: dialog.name ?? '', 'aria-label': '笔记本名称', onChange: (e) => setDialog({ ...dialog, name: e.target.value }) })) : null,
      dialog.kind === 'delete' ? h('label', null, '笔记去向（本子里有笔记时必选）', h('select', { value: dialog.moveToNotebookId, 'aria-label': '迁移目标', onChange: (e) => setDialog({ ...dialog, moveToNotebookId: e.target.value }) }, h('option', { value: '' }, '选择去向'), notebooks.filter((it) => it.id !== dialog.id).map((it) => h('option', { key: it.id, value: it.id }, it.name)))) : null,
      dialog.kind === 'move' ? h('label', null, '目标笔记本', h('select', { value: dialog.moveToNotebookId, 'aria-label': '移动目标', onChange: (e) => setDialog({ ...dialog, moveToNotebookId: e.target.value }) }, h('option', { value: '' }, '选择目标'), notebooks.filter((it) => it.kind !== 'case' || it.caseId === note?.caseId).map((it) => h('option', { key: it.id, value: it.id }, it.name)))) : null,
      h('div', { className: 'b3-dialog-actions' },
        h('button', { type: 'button', onClick: () => setDialog(null) }, '取消'),
        dialog.kind === 'create' ? h('button', { type: 'button', onClick: () => runDialog(async () => { await notesApi('/notebooks/create', { name: dialog.name }); await refreshNotebooks().catch(() => {}) }) }, '创建') : null,
        dialog.kind === 'rename' ? h('button', { type: 'button', onClick: () => runDialog(async () => { await notesApi('/notebooks/rename', { id: dialog.id, name: dialog.name }); await refreshNotebooks().catch(() => {}) }) }, '保存') : null,
        dialog.kind === 'delete' ? h('button', { type: 'button', onClick: () => runDialog(async () => {
          const body = { id: dialog.id, ...(dialog.moveToNotebookId ? { moveToNotebookId: dialog.moveToNotebookId } : {}) }
          const result = await notesApi('/notebooks/delete', body)
          if (dialog.id === activeNotebookId) { setActiveNotebookId(notebooks[0]?.id || ''); setSelected(null) }
          await refreshNotebooks().catch(() => {})
          setNotice(result.movedNotes > 0 ? `已删除；${result.movedNotes} 篇笔记转移并重算双链。` : '已删除笔记本。')
        }) }, '删除') : null,
        dialog.kind === 'move' ? h('button', { type: 'button', disabled: !dialog.moveToNotebookId, onClick: () => { setDialog(null); moveNote(dialog.moveToNotebookId) } }, '移动') : null)) : null,
    autosave.pendingRun ? h('div', { role: 'dialog', 'aria-label': NOTE_GUARD_TITLE, className: 'b3-dialog', 'data-testid': 'b3-guard' },
      h('h3', null, NOTE_GUARD_TITLE), h('p', null, '切换前先处理未保存的改动。'),
      h('div', { className: 'b3-dialog-actions' },
        h('button', { type: 'button', onClick: autosave.guardCancel }, NOTE_GUARD_CANCEL),
        h('button', { type: 'button', onClick: autosave.guardDiscard }, NOTE_GUARD_DISCARD),
        h('button', { type: 'button', disabled: autosave.busy, onClick: autosave.guardSaveAndContinue }, autosave.busy ? '保存中…' : NOTE_GUARD_SAVE))) : null)
}

function useNotesEditDismiss(mode, exitEdit) {
  useEffect(() => {
    if (mode !== 'edit') return
    const onDown = (e) => { if (e.target && !e.target.closest('[data-testid="b3-reader"]') && !e.target.closest('[role="dialog"]')) exitEdit() }
    const onKey = (e) => { if (e.key === 'Escape') exitEdit() }
    document.addEventListener('pointerdown', onDown, true); document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey) }
  }, [mode, exitEdit])
}

export function NotesRoot({ initialNotebookId }) {
  const [notebooks, setNotebooks] = useState([]), [totalNoteCount, setTotalNoteCount] = useState(0), [activeNotebookId, setActiveNotebookId] = useState(initialNotebookId ?? '')
  const [notes, setNotes] = useState([]), [selected, setSelected] = useState(null), [detailError, setDetailError] = useState(''), [listError, setListError] = useState('')
  const [notice, setNotice] = useState(''), [mode, setMode] = useState('read'), [layoutMode, setLayoutMode] = useState('three-pane')
  const [dialog, setDialog] = useState(null), [dialogError, setDialogError] = useState(''), [importsVersion, setImportsVersion] = useState(0), [imports, setImports] = useState([])
  const containerRef = useRef(null), titleRef = useRef(null)
  const refreshNotebooks = useCallback(async () => { const v = await notesApi('/notebooks'); setNotebooks(v.items); setTotalNoteCount(v.totalNoteCount); setActiveNotebookId((c) => c || v.items[0]?.id || ''); return v.items }, [])
  const refreshNotes = useCallback(async (id) => { if (!id) { setNotes([]); return } try { const v = await notesApi('/list?notebookId=' + encodeURIComponent(id)); setNotes(v.items); setListError('') } catch (e) { setListError(e.message) } }, [])
  useEffect(() => { void refreshNotebooks().catch((e) => setListError(e.message)) }, [refreshNotebooks])
  useEffect(() => { void refreshNotes(activeNotebookId) }, [activeNotebookId, refreshNotes])
  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const obs = new ResizeObserver((es) => setLayoutMode((es[0]?.contentRect?.width ?? 0) <= 640 ? 'two-pane' : 'three-pane'))
    obs.observe(el); return () => obs.disconnect()
  }, [])
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(''), 4000); return () => clearTimeout(t) }, [notice])
  const openNote = useCallback(async (id) => { setMode('read'); try { setSelected(await notesApi('/get?id=' + encodeURIComponent(id))); setDetailError(''); setImportsVersion((v) => v + 1) } catch (e) { setDetailError(e.message) } }, [])
  useEffect(() => { if (!selected) return; let active = true; notesApi('/kb/imports?noteId=' + encodeURIComponent(selected.id)).then((v) => { if (active) setImports(v.items || []) }).catch(() => { if (active) setImports([]) }); return () => { active = false } }, [selected, importsVersion])
  const port = useMemo(() => ({ get: (i) => notesApi('/get?id=' + encodeURIComponent(i.id)), update: (i) => notesApi('/update', i) }), [])
  const onNoteUpdated = useCallback((saved) => { setSelected(saved); void refreshNotes(activeNotebookId); void refreshNotebooks().catch(() => {}) }, [refreshNotes, refreshNotebooks, activeNotebookId])
  const autosave = useNoteRichAutosave({ port, note: selected, onNoteUpdated }), guard = autosave.requestRun
  useEffect(() => { setMode('read') }, [selected?.id])
  const dirtyRef = useRef(autosave.dirty), saveNowRef = useRef(autosave.saveNow)
  useEffect(() => { dirtyRef.current = autosave.dirty; saveNowRef.current = autosave.saveNow })
  const exitEdit = useCallback(() => { setMode('read'); if (dirtyRef.current) saveNowRef.current() }, [])
  useNotesEditDismiss(mode, exitEdit)
  const createNote = useCallback(() => guard(() => { void (async () => { if (!activeNotebookId) return; const c = await notesApi('/create', { notebookId: activeNotebookId, title: '', contentJson: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }) }); await refreshNotes(activeNotebookId); await refreshNotebooks().catch(() => {}); setSelected(c); setMode('edit'); window.requestAnimationFrame(() => titleRef.current?.focus()) })() }), [guard, activeNotebookId, refreshNotes, refreshNotebooks])
  const pickNotebook = (id) => { if (id !== activeNotebookId) { setMode('read'); guard(() => { setActiveNotebookId(id); setSelected(null) }) } }
  const runDialog = async (task) => { setDialogError(''); try { await task(); setDialog(null) } catch (e) { setDialogError(e.message) } }
  const moveNote = (nbId) => selected && guard(() => { void notesApi('/move', { id: selected.id, notebookId: nbId }).then(async (r) => { setSelected(r.note); await refreshNotes(nbId); await refreshNotebooks().catch(() => {}); setNotice(r.brokenIncomingLinks > 0 ? `已移动；原位置 ${r.brokenIncomingLinks} 条入链转为断链留痕。` : '已移动。') }) })
  const deleteNote = () => selected && guard(() => { void notesApi('/delete', { id: selected.id }).then(async () => { setSelected(null); await refreshNotes(activeNotebookId); await refreshNotebooks().catch(() => {}); setNotice('笔记已删除；知识库中的副本保留（台账留痕）。') }) })
  const exportNote = async (fmt) => { if (!selected) return; try { const v = await notesApi(`/export/${fmt}?noteId=` + encodeURIComponent(selected.id)), url = URL.createObjectURL(new Blob([v.content], { type: v.contentType })), a = document.createElement('a'); a.href = url; a.download = v.filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); setNotice(`已导出 ${v.filename}。`) } catch (e) { setNotice('导出失败：' + e.message) } }
  const copyToKnowledgeBase = async () => { if (!selected) return; try { const r = await notesApi('/kb/import', { noteId: selected.id }); setImportsVersion((v) => v + 1); setNotice(`已复制到知识库：笔记 r${r.noteRevision} → ${r.wikiId}（${r.importDocId}${r.created ? '，新建副本' : '，已有副本不重复'}）。`) } catch (e) { setNotice('复制未完成：' + e.message + '；笔记未受影响，可重试。') } }
  const activeNotebook = notebooks.find((it) => it.id === activeNotebookId) ?? null
  return h('section', { ref: containerRef, className: 'b3-page', 'data-layout': layoutMode, 'data-testid': 'b3-notes-page', 'data-notes-application': true },
    h('style', null, NOTES_CSS),
    h(NotesSidebar, { notebooks, totalNoteCount, activeNotebookId, listError, notes, note: selected, activeNotebook, pickNotebook, setDialog, setDialogError, createNote, onSelectNote: (id) => { if (id !== selected?.id) { setMode('read'); guard(() => { void openNote(id) }) } } }),
    h(NotesReader, { note: selected, detailError, titleRef, autosave, mode, setMode, exitEdit, exportNote, copyToKnowledgeBase, setDialog, deleteNote, imports }),
    h(NotesDialogs, { dialog, dialogError, setDialog, notebooks, note: selected, activeNotebookId, setActiveNotebookId, setSelected, refreshNotebooks, setNotice, runDialog, moveNote, autosave }),
    notice ? h('div', { className: 'b3-notice', role: 'status', 'data-testid': 'b3-notice' }, notice) : null)
}

export default NotesRoot
