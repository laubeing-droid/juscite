import i18n from '../i18n'
import { isWriteImageFilePath, isWriteWorkspaceFilePath } from '@shared/write-text-file'
import { writePathToFileUrl } from '@shared/write-markdown-resource'
import type { WriteWorkspaceGet, WriteWorkspaceSet, WriteWorkspaceState } from './write-workspace-store-types'
import {
  emptySelection, filterWriteEntries, formatWriteImageLoadError, imageMimeTypeFromPath,
  initialState, isMissingImageIpc, normalizePath, readRememberedActiveFile, rememberActiveFile, writeDirnameFromPath
} from './write-workspace-store-helpers'

type WriteFileActions = Pick<WriteWorkspaceState, 'initializeWorkspace' | 'loadDirectory' | 'toggleDirectory' | 'refreshWorkspace' | 'openFile' | 'createFile' | 'createDirectory' | 'renameEntry' | 'deleteEntry'>
type Ctx = { set: WriteWorkspaceSet; get: WriteWorkspaceGet; cancelExternalSyncAnimation: () => void; setLastSavedContent: (content: string) => void }

const formatErr = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const clearedFileFields = () => ({ fileContent: '', imageDataUrl: '', imageMimeType: '', fileSize: 0, fileTruncated: false, fileLoading: false, fileError: null, saveStatus: 'saved' as const, selection: emptySelection(), quotedSelections: [] })

function withoutLoadingDirs(loadingDirs: Record<string, boolean>, keys: Array<string | undefined>): Record<string, boolean> {
  const next = { ...loadingDirs }
  for (const k of keys) if (k) delete next[k]
  return next
}

async function loadDirectoryImpl(ctx: Ctx, workspaceRoot: string, path?: string): Promise<string | null> {
  const requestedRoot = normalizePath(path || workspaceRoot), targetKey = path ? requestedRoot : '__root__'
  ctx.set((s) => ({ loadingDirs: { ...s.loadingDirs, [targetKey]: true } }))
  let result: Awaited<ReturnType<typeof window.dsGui.listWorkspaceDirectory>>
  try { result = await window.dsGui.listWorkspaceDirectory({ workspaceRoot, path }) }
  catch (e) { ctx.set((s) => ({ loadingDirs: withoutLoadingDirs(s.loadingDirs, [targetKey, requestedRoot]), treeError: formatErr(e) })); return null }
  ctx.set((s) => ({ loadingDirs: withoutLoadingDirs(s.loadingDirs, [targetKey, requestedRoot, result.ok ? result.root : undefined]) }))
  if (!result.ok) { ctx.set({ treeError: result.message }); return null }
  const visible = filterWriteEntries(result.entries)
  ctx.set((s) => {
    const entriesByDir = { ...s.entriesByDir, [result.root]: visible }
    if (requestedRoot && requestedRoot !== result.root) entriesByDir[requestedRoot] = visible
    const expandedDirs = new Set(s.expandedDirs)
    if (!path) expandedDirs.add(result.root)
    return { treeError: null, rootDirectory: !path && !s.rootDirectory ? result.root : s.rootDirectory, expandedDirs, entriesByDir }
  })
  return result.root
}

async function openFileImpl(ctx: Ctx, workspaceRoot: string, path: string): Promise<void> {
  ctx.cancelExternalSyncAnimation()
  if (!(await ctx.get().flushSave(workspaceRoot))) return
  if (!isWriteWorkspaceFilePath(path)) { ctx.set({ fileLoading: false, fileError: i18n.t('common:writeUnsupportedFileType') }); return }
  ctx.set({ fileLoading: true, fileError: null })
  const isImage = isWriteImageFilePath(path)
  try {
    if (isImage) {
      const res = await window.dsGui.readWorkspaceImage({ path, workspaceRoot })
      if (!res.ok) { ctx.set({ fileLoading: false, fileError: res.message }); return }
      ctx.setLastSavedContent(''); rememberActiveFile(workspaceRoot, res.path)
      ctx.set({ ...clearedFileFields(), activeFilePath: res.path, activeFileKind: 'image', imageDataUrl: res.dataUrl, imageMimeType: res.mimeType, fileSize: res.size })
      return
    }
    const res = await window.dsGui.readWorkspaceFile({ path, workspaceRoot })
    if (!res.ok) { ctx.set({ fileLoading: false, fileError: res.message }); return }
    ctx.setLastSavedContent(res.content); rememberActiveFile(workspaceRoot, res.path)
    ctx.set({ ...clearedFileFields(), activeFilePath: res.path, activeFileKind: 'text', fileContent: res.content, fileSize: res.size, fileTruncated: res.truncated })
  } catch (e) {
    if (isImage && isMissingImageIpc(e)) {
      ctx.setLastSavedContent(''); rememberActiveFile(workspaceRoot, path)
      ctx.set({ ...clearedFileFields(), activeFilePath: path, activeFileKind: 'image', imageDataUrl: writePathToFileUrl(path), imageMimeType: imageMimeTypeFromPath(path) })
      return
    }
    ctx.set({ fileLoading: false, fileError: isImage ? formatWriteImageLoadError(e) : formatErr(e) })
  }
}

async function renameEntryImpl(ctx: Ctx, workspaceRoot: string, path: string, newName: string): Promise<string | null> {
  ctx.cancelExternalSyncAnimation()
  let res: Awaited<ReturnType<typeof window.dsGui.renameWorkspaceEntry>>
  try { res = await window.dsGui.renameWorkspaceEntry({ workspaceRoot, path, newName }) }
  catch (e) { ctx.set({ fileError: formatErr(e) }); return null }
  if (!res.ok) { ctx.set({ fileError: res.message }); return null }
  const prevPrefix = `${normalizePath(res.previousPath)}/`
  ctx.set((s) => {
    const nextPath = s.activeFilePath === res.previousPath ? res.path : s.activeFilePath?.startsWith(prevPrefix) ? `${res.path}/${s.activeFilePath.slice(prevPrefix.length)}` : s.activeFilePath
    const keep = nextPath ? isWriteWorkspaceFilePath(nextPath) : false
    const kind = keep && nextPath ? (isWriteImageFilePath(nextPath) ? 'image' : 'text') : null
    const expandedDirs = new Set([...s.expandedDirs].map((d) => d === res.previousPath ? res.path : d.startsWith(prevPrefix) ? `${res.path}/${d.slice(prevPrefix.length)}` : d))
    return {
      activeFilePath: keep ? nextPath ?? null : null, activeFileKind: kind,
      fileContent: kind === 'text' ? s.fileContent : '', imageDataUrl: kind === 'image' ? s.imageDataUrl : '', imageMimeType: kind === 'image' ? s.imageMimeType : '',
      fileSize: keep ? s.fileSize : 0, fileTruncated: keep ? s.fileTruncated : false, saveStatus: keep ? s.saveStatus : 'saved',
      selection: kind === 'text' ? s.selection : emptySelection(), quotedSelections: kind === 'text' ? s.quotedSelections : [],
      expandedDirs, entriesByDir: {}, fileError: null
    }
  })
  rememberActiveFile(workspaceRoot, ctx.get().activeFilePath ?? null)
  await ctx.get().refreshWorkspace(workspaceRoot)
  return res.path
}

async function deleteEntryImpl(ctx: Ctx, workspaceRoot: string, path: string): Promise<boolean> {
  ctx.cancelExternalSyncAnimation()
  let res: Awaited<ReturnType<typeof window.dsGui.deleteWorkspaceEntry>>
  try { res = await window.dsGui.deleteWorkspaceEntry({ workspaceRoot, path }) }
  catch (e) { ctx.set({ fileError: formatErr(e) }); return false }
  if (!res.ok) { ctx.set({ fileError: res.message }); return false }
  const deleted = normalizePath(res.path), active = ctx.get().activeFilePath ? normalizePath(ctx.get().activeFilePath!) : ''
  if (active === deleted || active.startsWith(`${deleted}/`)) {
    ctx.setLastSavedContent(''); rememberActiveFile(workspaceRoot, null)
    ctx.set({ ...clearedFileFields(), activeFilePath: null, activeFileKind: null })
  }
  ctx.set((s) => ({ expandedDirs: new Set([...s.expandedDirs].filter((d) => { const nd = normalizePath(d); return nd !== deleted && !nd.startsWith(`${deleted}/`) })) }))
  await ctx.get().refreshWorkspace(workspaceRoot)
  return true
}

export function createWriteFileActions(ctx: Ctx): WriteFileActions {
  return {
    initializeWorkspace: async (ws) => {
      const norm = normalizePath(ws.trim())
      if (!norm) { ctx.cancelExternalSyncAnimation(); ctx.setLastSavedContent(''); ctx.set(initialState()); return }
      if (ctx.get().workspaceRoot === norm && ctx.get().rootDirectory) return
      ctx.setLastSavedContent(''); ctx.cancelExternalSyncAnimation(); ctx.set({ ...initialState(), workspaceRoot: norm })
      const root = await ctx.get().loadDirectory(norm)
      if (!root) return
      ctx.set((s) => ({ rootDirectory: root, expandedDirs: new Set([...s.expandedDirs, root]) }))
      const rem = readRememberedActiveFile(norm)
      if (rem.trim() && isWriteWorkspaceFilePath(rem)) await ctx.get().openFile(norm, rem)
      else if (rem.trim()) rememberActiveFile(norm, null)
    },
    loadDirectory: (ws, path) => loadDirectoryImpl(ctx, ws, path),
    toggleDirectory: async (ws, path) => {
      if (!ctx.get().expandedDirs.has(path) && !ctx.get().entriesByDir[path]) await ctx.get().loadDirectory(ws, path)
      ctx.set((s) => { const next = new Set(s.expandedDirs); if (next.has(path)) next.delete(path); else next.add(path); return { expandedDirs: next } })
    },
    refreshWorkspace: async (ws) => {
      const root = ctx.get().rootDirectory || await ctx.get().loadDirectory(ws)
      if (!root) return
      if (!ctx.get().rootDirectory) ctx.set((s) => ({ rootDirectory: root, expandedDirs: new Set([...s.expandedDirs, root]) }))
      await Promise.all([...new Set([root, ...ctx.get().expandedDirs])].map((d) => ctx.get().loadDirectory(ws, d)))
    },
    openFile: (ws, path) => openFileImpl(ctx, ws, path),
    createFile: async (ws, path, content = '') => {
      try {
        const res = await window.dsGui.createWorkspaceFile({ workspaceRoot: ws, path, content })
        if (!res.ok) { ctx.set({ fileError: res.message }); return null }
        await ctx.get().refreshWorkspace(ws); await ctx.get().openFile(ws, res.path); return res.path
      } catch (e) { ctx.set({ fileError: formatErr(e) }); return null }
    },
    createDirectory: async (ws, path) => {
      try {
        const res = await window.dsGui.createWorkspaceDirectory({ workspaceRoot: ws, path })
        if (!res.ok) { ctx.set({ fileError: res.message }); return null }
        ctx.set((s) => ({ expandedDirs: new Set([...s.expandedDirs, writeDirnameFromPath(res.path)]) }))
        await ctx.get().refreshWorkspace(ws); return res.path
      } catch (e) { ctx.set({ fileError: formatErr(e) }); return null }
    },
    renameEntry: (ws, path, name) => renameEntryImpl(ctx, ws, path, name),
    deleteEntry: (ws, path) => deleteEntryImpl(ctx, ws, path)
  }
}
