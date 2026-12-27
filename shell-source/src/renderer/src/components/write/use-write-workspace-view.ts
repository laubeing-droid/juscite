import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WriteExportFormat } from '@shared/write-export'
import { useChatStore } from '../../store/chat-store'
import { formatWorkspacePickerError } from '../../lib/format-workspace-picker-error'
import { useWriteWorkspaceStore, writeJoinPath } from '../../write/write-workspace-store'
import { getWriteRenderSafety } from '../../write/write-render-safety'
import { applyWriteInlineEditReplacement, buildWriteInlineEditCompletionRequest, buildWriteInlineEditDraft } from '../../write/inline-edit'
import { createWriteRecentEdit } from '../../write/recent-edits'
import { renderWriteRichText } from '../../write/rich-text'
import { startWriteWorkspaceFileWatch } from '../../write/write-file-watch'
import {
  INLINE_EDIT_RECENT_CONTEXT_CHARS, WRITE_AUTOSAVE_MS, WRITE_EXPORT_NOTICE_MS,
  WRITE_RICH_CLIPBOARD_ACTION, exportFormatLabel, isMarkdownFile, type WriteNotice
} from './write-workspace-view-utils'

async function runWriteInlineEdit(params: {
  prompt: string; workspaceRoot: string; activeFilePath: string; fileContent: string; readOnly: boolean
  selection: ReturnType<typeof useWriteWorkspaceStore.getState>['selection']; model: string
  recentEdits: ReturnType<typeof useWriteWorkspaceStore.getState>['recentEdits']
  setFileContent: (c: string) => void; recordRecentEdits: (e: NonNullable<ReturnType<typeof createWriteRecentEdit>>[]) => void
  setSelection: (s: { text: string; ranges: []; charCount: number }) => void; setFileError: (e: string | null) => void
  onSuccess: () => void; t: (k: string, opts?: Record<string, unknown>) => string
}): Promise<void> {
  const { prompt, workspaceRoot, activeFilePath, fileContent, readOnly, selection, model, recentEdits, setFileContent, recordRecentEdits, setSelection, setFileError, onSuccess, t } = params
  if (readOnly) { setFileError(t('writeReadOnlySaveDisabled')); return }
  if (selection.ranges.length !== 1) { setFileError(t(selection.ranges.length > 1 ? 'writeInlineEditMultiSelection' : 'writeInlineEditNoSelection')); return }
  if (typeof window.dsGui?.requestWriteInlineCompletion !== 'function') { setFileError(t('writeInlineEditUnavailable')); return }
  const draft = buildWriteInlineEditDraft(fileContent, selection.ranges[0], prompt, { workspaceRoot, currentFilePath: activeFilePath, model, language: 'markdown', recentEdits })
  const result = await window.dsGui.requestWriteInlineCompletion(buildWriteInlineEditCompletionRequest(draft.request))
  if (!result.ok) { setFileError(t('writeInlineEditFailed', { message: result.message })); return }
  const replacement = result.action?.kind === 'edit' ? result.action.replacement : result.completion
  const latest = useWriteWorkspaceStore.getState()
  if (latest.activeFilePath !== activeFilePath || latest.activeFileKind !== 'text' || latest.fileContent.slice(draft.scope.from, draft.scope.to) !== draft.scope.text) {
    setFileError(t('writeInlineEditChanged')); return
  }
  const nextContent = applyWriteInlineEditReplacement(latest.fileContent, draft.scope, replacement)
  const rec = createWriteRecentEdit({
    source: 'inline-edit', filePath: activeFilePath, from: draft.scope.from, to: draft.scope.to, deletedText: draft.scope.text, insertedText: replacement,
    beforeContext: latest.fileContent.slice(Math.max(0, draft.scope.from - INLINE_EDIT_RECENT_CONTEXT_CHARS), draft.scope.from),
    afterContext: nextContent.slice(draft.scope.from + replacement.length, Math.min(nextContent.length, draft.scope.from + replacement.length + INLINE_EDIT_RECENT_CONTEXT_CHARS)),
    instruction: prompt, scopeKind: draft.scope.kind
  })
  setFileContent(nextContent); if (rec) recordRecentEdits([rec])
  setSelection({ text: '', ranges: [], charCount: 0 }); setFileError(null); onSuccess()
}

function useWriteWorkspaceEffects(params: {
  store: ReturnType<typeof useWriteWorkspaceStore>; workspaceReady: boolean; activeFileIsText: boolean; activeFileIsImage: boolean
  readOnly: boolean; exportMenuOpen: boolean; modeMenuOpen: boolean; exportNotice: WriteNotice | null
  exportMenuRef: React.RefObject<HTMLDivElement | null>; modeMenuRef: React.RefObject<HTMLDivElement | null>
  saveTimerRef: React.MutableRefObject<number | null>; exportNoticeTimerRef: React.MutableRefObject<number | null>
  setExportMenuOpen: (v: boolean) => void; setModeMenuOpen: (v: boolean) => void; setExportNotice: (v: WriteNotice | null) => void
}): void {
  const { store, workspaceReady, activeFileIsText, activeFileIsImage, readOnly, exportMenuOpen, modeMenuOpen, exportNotice, exportMenuRef, modeMenuRef, saveTimerRef, exportNoticeTimerRef, setExportMenuOpen, setModeMenuOpen, setExportNotice } = params
  useEffect(() => { void store.loadWriteSettings() }, [store.loadWriteSettings])
  useEffect(() => { setExportMenuOpen(false) }, [store.activeFilePath, setExportMenuOpen])
  useEffect(() => { setModeMenuOpen(false) }, [store.activeFilePath, store.previewMode, setModeMenuOpen])
  useEffect(() => {
    if (!exportMenuOpen && !modeMenuOpen) return
    const onPointerDown = (e: PointerEvent): void => {
      if (exportMenuRef.current && e.target instanceof Node && !exportMenuRef.current.contains(e.target)) setExportMenuOpen(false)
      if (modeMenuRef.current && e.target instanceof Node && !modeMenuRef.current.contains(e.target)) setModeMenuOpen(false)
    }
    const onKeyDown = (e: globalThis.KeyboardEvent): void => { if (e.key === 'Escape') { setExportMenuOpen(false); setModeMenuOpen(false) } }
    window.addEventListener('pointerdown', onPointerDown); window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('pointerdown', onPointerDown); window.removeEventListener('keydown', onKeyDown) }
  }, [exportMenuOpen, exportMenuRef, modeMenuOpen, modeMenuRef, setExportMenuOpen, setModeMenuOpen])
  useEffect(() => {
    if (exportNoticeTimerRef.current) { window.clearTimeout(exportNoticeTimerRef.current); exportNoticeTimerRef.current = null }
    if (!exportNotice) return
    exportNoticeTimerRef.current = window.setTimeout(() => { exportNoticeTimerRef.current = null; setExportNotice(null) }, WRITE_EXPORT_NOTICE_MS)
    return () => { if (exportNoticeTimerRef.current) { window.clearTimeout(exportNoticeTimerRef.current); exportNoticeTimerRef.current = null } }
  }, [exportNotice, exportNoticeTimerRef, setExportNotice])
  useEffect(() => {
    if (saveTimerRef.current) { window.clearTimeout(saveTimerRef.current); saveTimerRef.current = null }
    if (store.saveStatus !== 'dirty' || !workspaceReady || !activeFileIsText || readOnly) return
    saveTimerRef.current = window.setTimeout(() => { saveTimerRef.current = null; void store.flushSave(store.workspaceRoot) }, WRITE_AUTOSAVE_MS)
    return () => { if (saveTimerRef.current) { window.clearTimeout(saveTimerRef.current); saveTimerRef.current = null } }
  }, [store.flushSave, store.saveStatus, workspaceReady, store.workspaceRoot, store.fileContent, activeFileIsText, readOnly, saveTimerRef])
  useEffect(() => () => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    if (exportNoticeTimerRef.current) { window.clearTimeout(exportNoticeTimerRef.current); exportNoticeTimerRef.current = null }
    void useWriteWorkspaceStore.getState().flushSave(store.workspaceRoot)
  }, [exportNoticeTimerRef, saveTimerRef, store.workspaceRoot])
  useEffect(() => {
    if (!store.activeFilePath || !store.workspaceRoot.trim() || (!activeFileIsText && !activeFileIsImage)) return
    if (typeof window.dsGui?.watchWorkspaceFile !== 'function' || typeof window.dsGui?.unwatchWorkspaceFile !== 'function' || typeof window.dsGui?.onWorkspaceFileChanged !== 'function') return
    return startWriteWorkspaceFileWatch({
      api: window.dsGui, workspaceRoot: store.workspaceRoot, path: store.activeFilePath, kind: activeFileIsImage ? 'image' : 'text',
      onTextSnapshot: (s) => { void store.syncActiveFileFromDisk(store.workspaceRoot, s) },
      onImageChanged: (p) => { void store.syncActiveImageFromDisk(store.workspaceRoot, p) },
      onError: store.setFileError
    })
  }, [store.activeFilePath, activeFileIsImage, activeFileIsText, store.setFileError, store.workspaceRoot, store.syncActiveFileFromDisk, store.syncActiveImageFromDisk])
}

function useWriteExportActions(store: ReturnType<typeof useWriteWorkspaceStore>, activeFileIsText: boolean, setExportMenuOpen: (v: boolean) => void, setExportingFormat: (v: WriteExportFormat | typeof WRITE_RICH_CLIPBOARD_ACTION | null) => void, setExportNotice: (n: WriteNotice | null) => void, t: (k: string, opts?: Record<string, unknown>) => string) {
  const exportCurrentFile = async (format: WriteExportFormat): Promise<void> => {
    if (!store.activeFilePath || !activeFileIsText) return
    if (typeof window.dsGui?.exportWriteDocument !== 'function') { setExportNotice({ tone: 'error', message: t('writeExportUnavailable') }); return }
    setExportMenuOpen(false); setExportingFormat(format)
    try {
      const res = await window.dsGui.exportWriteDocument({ path: store.activeFilePath, workspaceRoot: store.workspaceRoot, format, content: store.fileContent })
      if (!res.ok) { if (!res.canceled) setExportNotice({ tone: 'error', message: t('writeExportFailed', { format: exportFormatLabel(format, t), message: res.message }) }); return }
      setExportNotice({ tone: 'success', message: t('writeExportSuccess', { format: exportFormatLabel(format, t) }) })
    } catch (e) { setExportNotice({ tone: 'error', message: t('writeExportFailed', { format: exportFormatLabel(format, t), message: e instanceof Error ? e.message : String(e) }) }) }
    finally { setExportingFormat(null) }
  }
  const copyCurrentFileAsRichText = async (): Promise<void> => {
    if (!store.activeFilePath || !activeFileIsText) return
    if (typeof window.dsGui?.copyWriteDocumentAsRichText !== 'function') { setExportNotice({ tone: 'error', message: t('writeCopyRichTextUnavailable') }); return }
    setExportMenuOpen(false); setExportingFormat(WRITE_RICH_CLIPBOARD_ACTION)
    try {
      const res = await window.dsGui.copyWriteDocumentAsRichText({ path: store.activeFilePath, workspaceRoot: store.workspaceRoot, ...renderWriteRichText(store.fileContent) })
      setExportNotice(res.ok ? { tone: 'success', message: t('writeCopyRichTextSuccess') } : { tone: 'error', message: t('writeCopyRichTextFailed', { message: res.message }) })
    } catch (e) { setExportNotice({ tone: 'error', message: t('writeCopyRichTextFailed', { message: e instanceof Error ? e.message : String(e) }) }) }
    finally { setExportingFormat(null) }
  }
  return { exportCurrentFile, copyCurrentFileAsRichText }
}

export function useWriteWorkspaceController(input: string, setInput: (v: string) => void, onSubmitPrompt?: (v: string) => void) {
  const { t } = useTranslation('common')
  const ensureWriteThread = useChatStore((s) => s.ensureWriteThreadForWorkspace), runtimeConnection = useChatStore((s) => s.runtimeConnection)
  const store = useWriteWorkspaceStore()
  const saveTimerRef = useRef<number | null>(null), exportMenuRef = useRef<HTMLDivElement | null>(null), modeMenuRef = useRef<HTMLDivElement | null>(null), editorPaneRef = useRef<HTMLDivElement | null>(null), previewPaneRef = useRef<HTMLDivElement | null>(null), exportNoticeTimerRef = useRef<number | null>(null), inlineAgentTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  const [inlineAgentValue, setInlineAgentValue] = useState(''), [inlineAgentOpen, setInlineAgentOpen] = useState(false), [inlineEditInFlight, setInlineEditInFlight] = useState(false), [modeMenuOpen, setModeMenuOpen] = useState(false), [exportMenuOpen, setExportMenuOpen] = useState(false)
  const [exportingFormat, setExportingFormat] = useState<WriteExportFormat | typeof WRITE_RICH_CLIPBOARD_ACTION | null>(null), [exportNotice, setExportNotice] = useState<WriteNotice | null>(null)

  const workspaceReady = store.workspaceRoot.trim().length > 0, activeFileIsImage = store.activeFileKind === 'image', activeFileIsText = store.activeFileKind === 'text'
  const isMarkdown = store.activeFilePath && activeFileIsText ? isMarkdownFile(store.activeFilePath) : true
  const renderSafety = getWriteRenderSafety({ isMarkdown, contentLength: store.fileContent.length, fileSize: store.fileSize, truncated: store.fileTruncated })
  useWriteWorkspaceEffects({ store, workspaceReady, activeFileIsText, activeFileIsImage, readOnly: renderSafety.readOnly, exportMenuOpen, modeMenuOpen, exportNotice, exportMenuRef, modeMenuRef, saveTimerRef, exportNoticeTimerRef, setExportMenuOpen, setModeMenuOpen, setExportNotice })
  const exp = useWriteExportActions(store, activeFileIsText, setExportMenuOpen, setExportingFormat, setExportNotice, t)

  const pickWriteWorkspace = async (): Promise<void> => {
    try {
      store.setFileError(null)
      if (typeof window.dsGui?.pickWorkspaceDirectory !== 'function') throw new Error('workspace:pick-directory unavailable')
      const picked = await window.dsGui.pickWorkspaceDirectory(store.workspaceRoot || undefined)
      if (!picked.canceled && picked.path) { await store.addWriteWorkspace(picked.path); if (runtimeConnection === 'ready') void ensureWriteThread(picked.path) }
    } catch (e) { store.setFileError(formatWorkspacePickerError(e)) }
  }
  const createDraftFile = async (): Promise<void> => {
    if (!workspaceReady) { await pickWriteWorkspace(); return }
    const path = writeJoinPath(store.rootDirectory || store.workspaceRoot, `draft-${new Date().toISOString().replace(/[:.]/g, '-')}.md`)
    await store.createFile(store.workspaceRoot, path, `# ${t('writeUntitledDraft')}\n\n`)
  }
  const submitInlineAgent = (prompt: string): void => {
    const trimmed = prompt.trim(); if (!trimmed || !workspaceReady || !store.activeFilePath) return
    store.quoteCurrentSelection(store.workspaceRoot); store.setAssistantOpen(true); setInlineAgentValue(''); setInlineAgentOpen(false)
    if (onSubmitPrompt) { onSubmitPrompt(trimmed); return }
    setInput(input.trim() ? `${input.trim()}\n\n${trimmed}` : trimmed)
  }
  const submitInlineEdit = async (prompt: string): Promise<void> => {
    const trimmed = prompt.trim(); if (!trimmed || !workspaceReady || !store.activeFilePath || inlineEditInFlight) return
    setInlineEditInFlight(true)
    try {
      await runWriteInlineEdit({
        prompt: trimmed, workspaceRoot: store.workspaceRoot, activeFilePath: store.activeFilePath, fileContent: store.fileContent,
        readOnly: renderSafety.readOnly, selection: store.selection, model: store.inlineCompletion.model, recentEdits: store.recentEdits,
        setFileContent: store.setFileContent, recordRecentEdits: store.recordRecentEdits, setSelection: store.setSelection, setFileError: store.setFileError,
        onSuccess: () => { setInlineAgentValue(''); setInlineAgentOpen(false); setExportNotice({ tone: 'success', message: t('writeInlineEditApplied') }) }, t
      })
    } catch (e) { store.setFileError(t('writeInlineEditFailed', { message: e instanceof Error ? e.message : String(e) })) }
    finally { setInlineEditInFlight(false) }
  }

  return {
    t, store, saveTimerRef, exportMenuRef, modeMenuRef, editorPaneRef, previewPaneRef, inlineAgentTextareaRef,
    inlineAgentValue, setInlineAgentValue, inlineAgentOpen, setInlineAgentOpen, inlineEditInFlight,
    modeMenuOpen, setModeMenuOpen, exportMenuOpen, setExportMenuOpen, exportInFlight: exportingFormat !== null, exportNotice,
    workspaceReady, activeFileIsImage, activeFileIsText, isMarkdown, renderSafety,
    pickWriteWorkspace, createDraftFile, submitInlineAgent, submitInlineEdit, ...exp,
    setAssistantPrompt: (p: string) => { store.setAssistantOpen(true); setInput(input.trim() ? `${input.trim()}\n\n${p}` : p) }
  }
}
