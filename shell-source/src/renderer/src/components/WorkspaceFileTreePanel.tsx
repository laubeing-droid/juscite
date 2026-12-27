import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { ChevronDown, ChevronRight, Folder, FolderOpen, ListTree, PanelRightClose } from 'lucide-react'
import type { WorkspaceEntry } from '@shared/workspace-file'
import { FileTypeIcon } from '../lib/file-type-icon'
import type { ConversationFile } from '../lib/conversation-files'

const WINDOW_SIZE = 200, WINDOW_OVERSCAN = 40, ROW_HEIGHT = 30
type Props = { workspaceRoot: string; className?: string; conversationFiles: ConversationFile[]; onOpenWorkspaceFile: (path: string) => void; onOpenConversationFile: (file: ConversationFile) => void; onClose?: () => void }
interface TreeRow { key: string; depth: number; entry: WorkspaceEntry; expanded: boolean }

function flattenTree(expandedDirs: ReadonlySet<string>, childrenByDir: ReadonlyMap<string, WorkspaceEntry[]>, root: string): TreeRow[] {
  const rows: TreeRow[] = []
  const visit = (dir: string, depth: number): void => {
    for (const entry of childrenByDir.get(dir) ?? []) {
      const expanded = entry.type === 'directory' && expandedDirs.has(entry.path)
      rows.push({ key: entry.path, depth, entry, expanded })
      if (expanded) visit(entry.path, depth + 1)
    }
  }
  visit(root, 0); return rows
}

function useLazyDirectoryTree(workspaceRoot: string) {
  const [childrenByDir, setChildrenByDir] = useState<Map<string, WorkspaceEntry[]>>(new Map())
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { setChildrenByDir(new Map()); setExpandedDirs(new Set([workspaceRoot])); setError(null) }, [workspaceRoot])

  useEffect(() => {
    let cancelled = false
    for (const dir of [...expandedDirs].filter((d) => !childrenByDir.has(d))) {
      void window.dsGui.listWorkspaceDirectory({ path: dir === workspaceRoot ? undefined : dir, workspaceRoot })
        .then((res) => {
          if (cancelled) return
          if (!res.ok) { setError(res.userMessage ?? res.message); return }
          const sorted = [...res.entries].sort((a, b) => (a.type !== b.type ? (a.type === 'directory' ? -1 : 1) : a.name.localeCompare(b.name, 'zh-Hans-CN')))
          setChildrenByDir((cur) => new Map(cur).set(dir, sorted))
        })
        .catch((e: unknown) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)) })
    }
    return () => { cancelled = true }
  }, [childrenByDir, expandedDirs, workspaceRoot])

  const toggleDir = (path: string): void => setExpandedDirs((cur) => { const n = new Set(cur); if (n.has(path)) n.delete(path); else n.add(path); return n })
  return { childrenByDir, expandedDirs, error, toggleDir }
}

function TreeRowButton({ row, onToggleDir, onOpenFile }: { row: TreeRow; onToggleDir: (p: string) => void; onOpenFile: (p: string) => void }): ReactElement {
  const isDir = row.entry.type === 'directory'
  return (
    <button type="button" onClick={() => (isDir ? onToggleDir(row.entry.path) : onOpenFile(row.entry.path))} title={row.entry.path} className="flex h-[30px] w-full items-center gap-1 rounded-md px-1 text-left text-[12.5px] text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink" style={{ paddingLeft: 4 + row.depth * 14 }} aria-expanded={isDir ? row.expanded : undefined}>
      {isDir ? (
        <>
          {row.expanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.8} /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.8} />}
          {row.expanded ? <FolderOpen className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.7} /> : <Folder className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.7} />}
        </>
      ) : (
        <><span className="w-3.5 shrink-0" /><FileTypeIcon name={row.entry.name} className="h-3.5 w-3.5 shrink-0" /></>
      )}
      <span className="min-w-0 flex-1 truncate">{row.entry.name}</span>
    </button>
  )
}

export function WorkspaceFileTreePanel({ workspaceRoot, className, conversationFiles, onOpenWorkspaceFile, onOpenConversationFile, onClose }: Props): ReactElement {
  const { childrenByDir, expandedDirs, error, toggleDir } = useLazyDirectoryTree(workspaceRoot)
  const [scrollTop, setScrollTop] = useState(0), scrollRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => { setScrollTop(0) }, [workspaceRoot])

  const rows = useMemo(() => flattenTree(expandedDirs, childrenByDir, workspaceRoot), [childrenByDir, expandedDirs, workspaceRoot])
  const firstIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - WINDOW_OVERSCAN)
  const windowRows = rows.slice(firstIndex, Math.min(rows.length, firstIndex + WINDOW_SIZE + WINDOW_OVERSCAN * 2))
  const orderedConvFiles = useMemo(() => [...conversationFiles.filter((f) => f.origin === 'user'), ...conversationFiles.filter((f) => f.origin === 'agent')], [conversationFiles])

  return (
    <aside className={`ds-no-drag flex min-h-0 flex-col overflow-hidden bg-ds-sidebar ${className ?? ''}`} data-u4-file-tree="true">
      <div className="flex h-[50px] shrink-0 items-center gap-2 border-b border-ds-border-muted px-3">
        <ListTree className="h-[18px] w-[18px] text-ds-muted" strokeWidth={1.75} />
        <div className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ds-ink" title={workspaceRoot}>文件</div>
        {onClose ? <button type="button" onClick={onClose} className="ds-code-sidebar-icon-button" aria-label="关闭文件面板" title="关闭"><PanelRightClose className="h-4 w-4" strokeWidth={1.8} /></button> : null}
      </div>
      {error ? <div className="mx-3 mt-2 rounded-lg border border-ds-border-muted bg-ds-subtle px-2.5 py-2 text-[12px] leading-5 text-ds-muted">目录读取失败：{error}</div> : null}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto py-1" onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        {!rows.length ? (!error ? <div className="px-4 py-8 text-center text-[12px] text-ds-faint">{childrenByDir.has(workspaceRoot) ? '文件夹为空' : '正在读取目录…'}</div> : null) : (
          <div style={{ height: rows.length * ROW_HEIGHT, position: 'relative' }}>
            <div style={{ transform: `translateY(${firstIndex * ROW_HEIGHT}px)` }}>
              {windowRows.map((row) => <TreeRowButton key={row.key} row={row} onToggleDir={toggleDir} onOpenFile={onOpenWorkspaceFile} />)}
            </div>
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-ds-border-muted px-3 py-2">
        {orderedConvFiles.length ? (
          <>
            <div className="mb-1 text-[11px] font-semibold text-ds-faint">对话文件</div>
            <div className="max-h-40 space-y-0.5 overflow-auto">
              {orderedConvFiles.map((f) => (
                <button key={f.id} type="button" onClick={() => onOpenConversationFile(f)} className="flex h-[28px] w-full items-center gap-2 rounded-md px-1.5 text-left text-[12px] text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink" title={f.kind === 'workspace' ? f.path : f.name}>
                  <FileTypeIcon name={f.name} className="h-3.5 w-3.5 shrink-0" /><span className="min-w-0 flex-1 truncate">{f.name}</span><span className="shrink-0 text-[10px] text-ds-faint">{f.origin === 'user' ? '上传' : '产出'}</span>
                </button>
              ))}
            </div>
          </>
        ) : null}
      </div>
    </aside>
  )
}
