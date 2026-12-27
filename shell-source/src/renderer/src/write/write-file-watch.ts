import type { WorkspaceFileChangePayload, WorkspaceFileWatchPayload, WorkspaceFileWatchResult } from '@shared/workspace-file'

type WriteFileWatchApi = {
  watchWorkspaceFile: (payload: WorkspaceFileWatchPayload) => Promise<WorkspaceFileWatchResult>
  unwatchWorkspaceFile: (watchId: string) => Promise<boolean>
  onWorkspaceFileChanged: (handler: (payload: WorkspaceFileChangePayload) => void) => () => void
}
type TextSnapshot = { path: string; content?: string; size?: number; truncated?: boolean; message?: string; animate: boolean }
type StartWriteFileWatchOptions = {
  api: WriteFileWatchApi; workspaceRoot: string; path: string; kind: 'text' | 'image'
  onTextSnapshot: (snapshot: TextSnapshot) => void; onImageChanged: (path: string) => void; onError: (message: string) => void
}

export function startWriteWorkspaceFileWatch(options: StartWriteFileWatchOptions): () => void {
  let cancelled = false, watchId = ''
  const unwatch = (id: string): void => { void options.api.unwatchWorkspaceFile(id).catch(() => undefined) }
  const emitText = (snap: Omit<TextSnapshot, 'animate'> & { animate?: boolean }): void => options.onTextSnapshot({ ...snap, animate: snap.animate ?? true })

  const offChanged = options.api.onWorkspaceFileChanged((payload) => {
    if (!watchId || payload.watchId !== watchId) return
    if (options.kind === 'image') { options.onImageChanged(payload.path); return }
    emitText(payload.ok
      ? { path: payload.path, content: payload.content, size: payload.size, truncated: payload.truncated, animate: true }
      : { path: payload.path, message: payload.message, animate: false })
  })

  void options.api.watchWorkspaceFile({ path: options.path, workspaceRoot: options.workspaceRoot }).then((res) => {
    if (cancelled) { if (res.ok) unwatch(res.watchId); return }
    if (!res.ok) { options.onError(res.message); return }
    watchId = res.watchId
    if (options.kind === 'image') { options.onImageChanged(res.path); return }
    emitText({ path: res.path, content: res.content, size: res.size, truncated: res.truncated, animate: false })
  }).catch((e) => { if (!cancelled) options.onError(e instanceof Error ? e.message : String(e)) })

  return () => { cancelled = true; offChanged(); if (watchId) unwatch(watchId) }
}
