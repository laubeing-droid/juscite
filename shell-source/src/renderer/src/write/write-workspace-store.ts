import { create } from 'zustand'
import {
  DEFAULT_WRITE_INLINE_COMPLETION_DEBOUNCE_MS, DEFAULT_WRITE_INLINE_COMPLETION_MAX_TOKENS,
  DEFAULT_WRITE_INLINE_COMPLETION_MIN_ACCEPT_SCORE, DEFAULT_WRITE_INLINE_COMPLETION_MODEL,
  DEFAULT_WRITE_INLINE_LONG_COMPLETION_DEBOUNCE_MS, DEFAULT_WRITE_INLINE_LONG_COMPLETION_MAX_TOKENS,
  DEFAULT_WRITE_INLINE_LONG_COMPLETION_MIN_ACCEPT_SCORE
} from '@shared/app-settings'
import { quotedSelectionFromEditor } from './quoted-selection'
import { trimWriteRecentEdits } from './recent-edits'
import type { WriteWorkspaceGet, WriteWorkspaceSet, WriteWorkspaceState } from './write-workspace-store-types'
import { createWriteSettingsActions } from './write-workspace-settings-actions'
import { createWriteFileActions } from './write-workspace-file-actions'
import { writeBrowserStorageItem } from '../lib/browser-storage'
import {
  WRITE_ASSISTANT_MODEL_KEY, WRITE_ASSISTANT_OPEN_KEY, WRITE_PREVIEW_MODE_KEY,
  commonPrefixLength, emptySelection, formatWriteImageLoadError, initialState,
  isMissingImageIpc, pathsEqual, readStoredAssistantModel, readStoredAssistantOpen, readStoredPreviewMode
} from './write-workspace-store-helpers'

export type { WriteActiveFileKind, WritePreviewMode, WriteSaveStatus, WriteWorkspaceState } from './write-workspace-store-types'
export { writeBasenameFromPath, writeDirnameFromPath, writeJoinPath, writeRelativeToWorkspace } from './write-workspace-store-helpers'

const MAX_ANIMATED_EXTERNAL_SYNC_CHARS = 120_000
let lastSavedContent = ''
let externalSyncTimer: number | null = null
let externalSyncAnimationToken = 0

function cancelExternalSyncAnimation(): void {
  externalSyncAnimationToken += 1
  if (externalSyncTimer !== null) { window.clearTimeout(externalSyncTimer); externalSyncTimer = null }
}

function animateSyncedContent(set: WriteWorkspaceSet, prevContent: string, content: string, fileSize: number, fileTruncated: boolean): void {
  const token = externalSyncAnimationToken
  let cursor = commonPrefixLength(prevContent, content)
  set({ fileContent: content.slice(0, cursor), fileSize, fileTruncated, saveStatus: 'saved', fileError: null, fileLoading: false })
  const step = (): void => {
    if (token !== externalSyncAnimationToken) return
    cursor = Math.min(content.length, cursor + Math.max(24, Math.ceil((content.length - cursor) * 0.1)))
    set({ fileContent: content.slice(0, cursor), fileSize, fileTruncated, saveStatus: 'saved', fileError: null, fileLoading: false })
    externalSyncTimer = cursor < content.length ? window.setTimeout(step, 16) : null
  }
  externalSyncTimer = window.setTimeout(step, 16)
}

async function syncActiveFileImpl(set: WriteWorkspaceSet, get: WriteWorkspaceGet, workspaceRoot: string, options: Parameters<WriteWorkspaceState['syncActiveFileFromDisk']>[1] = {}): Promise<boolean> {
  const snap = get(), force = options.force === true
  if (!snap.activeFilePath || snap.activeFileKind !== 'text') return false
  if (!force && (snap.saveStatus === 'dirty' || snap.saveStatus === 'saving')) return false
  if (options.path && !pathsEqual(options.path, snap.activeFilePath)) return false
  if (options.message) { set({ fileError: options.message, saveStatus: 'error' }); return false }

  let { content, size, truncated } = options, resolvedPath = options.path ?? snap.activeFilePath
  if (typeof content !== 'string') {
    try {
      const res = await window.dsGui.readWorkspaceFile({ path: snap.activeFilePath, workspaceRoot })
      if (!res.ok) { if (pathsEqual(get().activeFilePath ?? '', snap.activeFilePath)) set({ fileError: res.message, saveStatus: 'error' }); return false }
      content = res.content; resolvedPath = res.path; size = res.size; truncated = res.truncated
    } catch (e) {
      if (pathsEqual(get().activeFilePath ?? '', snap.activeFilePath)) set({ fileError: e instanceof Error ? e.message : String(e), saveStatus: 'error' })
      return false
    }
  }
  const nextSize = typeof size === 'number' && Number.isFinite(size) ? Math.max(0, Math.floor(size)) : content.length
  const nextTrunc = truncated === true, latest = get()
  if (!latest.activeFilePath || !pathsEqual(latest.activeFilePath, resolvedPath)) return false
  if (!force && (latest.saveStatus === 'dirty' || latest.saveStatus === 'saving')) return false
  if (latest.fileContent === content && lastSavedContent === content && latest.fileSize === nextSize && latest.fileTruncated === nextTrunc) {
    set({ saveStatus: 'saved', fileError: null, fileLoading: false, fileSize: nextSize, fileTruncated: nextTrunc }); return true
  }
  cancelExternalSyncAnimation(); lastSavedContent = content
  if (options.animate !== false && !nextTrunc && content.length <= MAX_ANIMATED_EXTERNAL_SYNC_CHARS && content.length > latest.fileContent.length) {
    animateSyncedContent(set, latest.fileContent, content, nextSize, nextTrunc); return true
  }
  set({ fileContent: content, fileSize: nextSize, fileTruncated: nextTrunc, saveStatus: 'saved', fileError: null, fileLoading: false })
  return true
}

async function syncActiveImageImpl(set: WriteWorkspaceSet, get: WriteWorkspaceGet, workspaceRoot: string, path?: string): Promise<boolean> {
  const snap = get()
  if (!snap.activeFilePath || snap.activeFileKind !== 'image' || (path && !pathsEqual(path, snap.activeFilePath))) return false
  try {
    const res = await window.dsGui.readWorkspaceImage({ path: snap.activeFilePath, workspaceRoot })
    if (!res.ok) { if (pathsEqual(get().activeFilePath ?? '', snap.activeFilePath)) set({ fileError: res.message }); return false }
    const latest = get()
    if (!latest.activeFilePath || latest.activeFileKind !== 'image' || !pathsEqual(latest.activeFilePath, res.path)) return false
    set({ imageDataUrl: res.dataUrl, imageMimeType: res.mimeType, fileSize: res.size, fileError: null, fileLoading: false, saveStatus: 'saved' })
    return true
  } catch (e) {
    if (!isMissingImageIpc(e) && pathsEqual(get().activeFilePath ?? '', snap.activeFilePath)) set({ fileError: formatWriteImageLoadError(e) })
    return false
  }
}

async function flushSaveImpl(set: WriteWorkspaceSet, get: WriteWorkspaceGet, workspaceRoot: string): Promise<boolean> {
  const s = get()
  if (!s.activeFilePath || s.activeFileKind !== 'text') return true
  if (s.fileTruncated) return false
  if (externalSyncTimer !== null) { cancelExternalSyncAnimation(); set({ fileContent: lastSavedContent, saveStatus: 'saved', fileError: null }); return true }
  cancelExternalSyncAnimation()
  if (s.fileContent === lastSavedContent) { set({ saveStatus: 'saved' }); return true }
  set({ saveStatus: 'saving' })
  try {
    const res = await window.dsGui.writeWorkspaceFile({ path: s.activeFilePath, workspaceRoot, content: s.fileContent })
    if (!res.ok) { set({ saveStatus: 'error', fileError: res.message }); return false }
    lastSavedContent = s.fileContent; set({ saveStatus: 'saved', fileError: null }); return true
  } catch (e) { set({ saveStatus: 'error', fileError: e instanceof Error ? e.message : String(e) }); return false }
}

const DEFAULT_INLINE_COMPLETION = {
  enabled: true, retrievalEnabled: true, longCompletionEnabled: true, apiKey: '', baseUrl: '', inheritModel: true,
  model: DEFAULT_WRITE_INLINE_COMPLETION_MODEL, debounceMs: DEFAULT_WRITE_INLINE_COMPLETION_DEBOUNCE_MS,
  longDebounceMs: DEFAULT_WRITE_INLINE_LONG_COMPLETION_DEBOUNCE_MS, minAcceptScore: DEFAULT_WRITE_INLINE_COMPLETION_MIN_ACCEPT_SCORE,
  longMinAcceptScore: DEFAULT_WRITE_INLINE_LONG_COMPLETION_MIN_ACCEPT_SCORE, maxTokens: DEFAULT_WRITE_INLINE_COMPLETION_MAX_TOKENS,
  longMaxTokens: DEFAULT_WRITE_INLINE_LONG_COMPLETION_MAX_TOKENS
}

export const useWriteWorkspaceStore = create<WriteWorkspaceState>((set, get) => ({
  defaultWorkspaceRoot: '', workspaceRoots: [], inlineCompletion: { ...DEFAULT_INLINE_COMPLETION },
  inlineCompletionApiReady: false, settingsLoading: false, settingsError: null, ...initialState(),
  previewMode: readStoredPreviewMode(), assistantOpen: readStoredAssistantOpen(), assistantModel: readStoredAssistantModel(),
  ...createWriteSettingsActions({ set, get }),
  ...createWriteFileActions({ set, get, cancelExternalSyncAnimation, setLastSavedContent: (c) => { lastSavedContent = c } }),
  setFileContent: (content) => { cancelExternalSyncAnimation(); set((s) => ({ fileContent: content, saveStatus: s.activeFileKind === 'text' && s.activeFilePath && content !== lastSavedContent ? 'dirty' : 'saved' })) },
  syncActiveFileFromDisk: (ws, opts) => syncActiveFileImpl(set, get, ws, opts),
  syncActiveImageFromDisk: (ws, p) => syncActiveImageImpl(set, get, ws, p),
  flushSave: (ws) => flushSaveImpl(set, get, ws),
  setFileError: (fileError) => set({ fileError }),
  setPreviewMode: (previewMode) => { writeBrowserStorageItem(WRITE_PREVIEW_MODE_KEY, previewMode); set({ previewMode }) },
  setAssistantOpen: (assistantOpen) => { writeBrowserStorageItem(WRITE_ASSISTANT_OPEN_KEY, assistantOpen ? '1' : '0'); set({ assistantOpen }) },
  setAssistantModel: (m) => { const assistantModel = m.trim(); writeBrowserStorageItem(WRITE_ASSISTANT_MODEL_KEY, assistantModel); set({ assistantModel }) },
  setSelection: (selection) => set({ selection }),
  recordRecentEdits: (edits) => { if (edits.length) set((s) => ({ recentEdits: trimWriteRecentEdits([...s.recentEdits, ...edits]) })) },
  quoteCurrentSelection: (ws) => {
    const s = get(), q = s.activeFilePath ? quotedSelectionFromEditor(s.selection, s.activeFilePath, ws) : null
    if (q) set((c) => ({ assistantOpen: true, quotedSelections: [...c.quotedSelections, q], selection: emptySelection() }))
  },
  removeQuotedSelection: (id) => set((s) => ({ quotedSelections: s.quotedSelections.filter((x) => x.id !== id) })),
  clearQuotedSelections: () => set({ quotedSelections: [] }),
  resetWorkspace: () => { cancelExternalSyncAnimation(); lastSavedContent = ''; set(initialState()) }
}))
