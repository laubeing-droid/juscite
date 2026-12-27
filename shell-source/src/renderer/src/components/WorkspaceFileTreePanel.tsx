import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { ChevronDown, ChevronRight, Folder, FolderOpen, ListTree, PanelRightClose } from 'lucide-react'
import type { WorkspaceEntry } from '@shared/workspace-file'
import { FileTypeIcon } from '../lib/file-type-icon'
import type { ConversationFile } from '../lib/conversation-files'

/**
 * #153 U4 文件面板：右栏目录树（懒加载逐层 listWorkspaceDirectory）+ 对话
 * 文件组。渲染窗口化（虚拟化）：一次最多挂载 WINDOW_SIZE 行，滚动窗按
 * overscan 平移——目录极大时不整树渲染。窄栏（<24rem）在树与对话文件列表
 * 间切换由外层 dock 控制（v3：文件面板小于 24rem 进入紧凑浏览）。
 */

const WINDOW_SIZE = 200
const WINDOW_OVERSCAN = 40
const ROW_HEIGHT = 30

type Props = {
  workspaceRoot: string
  className?: string
  conversationFiles: ConversationFile[]
  onOpenWorkspaceFile: (path: string) => void
  onOpenConversationFile: (file: ConversationFile) => void
  onClose?: () => void
}

interface TreeRow {
  key: string
  depth: number
  entry: WorkspaceEntry
  expanded: boolean
}

function flattenTree(
  expandedDirs: ReadonlySet<string>,
  childrenByDir: ReadonlyMap<string, WorkspaceEntry[]>,
  root: string
): TreeRow[] {
  const rows: TreeRow[] = []
  const visit = (dir: string, depth: number): void => {
    const children = childrenByDir.get(dir) ?? []
    for (const entry of children) {
      const isDir = entry.type === 'directory'
      const expanded = isDir && expandedDirs.has(entry.path)
      rows.push({ key: entry.path, depth, entry, expanded })
      if (expanded) visit(entry.path, depth + 1)
    }
  }
  visit(root, 0)
  return rows
}

export function WorkspaceFileTreePanel({
  workspaceRoot,
  className,
  conversationFiles,
  onOpenWorkspaceFile,
  onOpenConversationFile,
  onClose
}: Props): ReactElement {
  const [childrenByDir, setChildrenByDir] = useState<Map<string, WorkspaceEntry[]>>(new Map())
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  // 工作区切换即重置树状态（跨项目不串树）。
  useEffect(() => {
    setChildrenByDir(new Map())
    setExpandedDirs(new Set([workspaceRoot]))
    setError(null)
    setScrollTop(0)
  }, [workspaceRoot])

  // 懒加载：展开的目录逐层取目录项（缺缓存才发请求）。
  useEffect(() => {
    let cancelled = false
    const missing = [...expandedDirs].filter((dir) => !childrenByDir.has(dir))
    for (const dir of missing) {
      void window.dsGui
        .listWorkspaceDirectory({ path: dir === workspaceRoot ? undefined : dir, workspaceRoot })
        .then((result) => {
          if (cancelled) return
          if (!result.ok) {
            // #205: 目录读取失败面取用户语言文案（无内部路径），开发者串仅回退。
            setError(result.userMessage ?? result.message)
            return
          }
          const entries = [...result.entries].sort((a, b) => {
            if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
            return a.name.localeCompare(b.name, 'zh-Hans-CN')
          })
          setChildrenByDir((current) => {
            const next = new Map(current)
            next.set(dir, entries)
            return next
          })
        })
        .catch((listError: unknown) => {
          if (!cancelled) setError(listError instanceof Error ? listError.message : String(listError))
        })
    }
    return () => {
      cancelled = true
    }
  }, [childrenByDir, expandedDirs, workspaceRoot])

  const rows = useMemo(() => flattenTree(expandedDirs, childrenByDir, workspaceRoot), [childrenByDir, expandedDirs, workspaceRoot])

  // 虚拟化窗口：scrollTop → 首行索引，overscan 缓冲。
  const firstIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - WINDOW_OVERSCAN)
  const lastIndex = Math.min(rows.length, firstIndex + WINDOW_SIZE + WINDOW_OVERSCAN * 2)
  const windowRows = rows.slice(firstIndex, lastIndex)
  const uploadedFiles = useMemo(() => conversationFiles.filter((file) => file.origin === 'user'), [conversationFiles])
  const producedFiles = useMemo(() => conversationFiles.filter((file) => file.origin === 'agent'), [conversationFiles])

  const toggleDir = (path: string): void => {
    setExpandedDirs((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  return (
    <aside className={`ds-no-drag flex min-h-0 flex-col overflow-hidden bg-ds-sidebar ${className ?? ''}`} data-u4-file-tree="true">
      <div className="flex h-[50px] shrink-0 items-center gap-2 border-b border-ds-border-muted px-3">
        <ListTree className="h-[18px] w-[18px] text-ds-muted" strokeWidth={1.75} />
        <div className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ds-ink" title={workspaceRoot}>
          文件
        </div>
        {onClose ? (
          <button type="button" onClick={onClose} className="ds-code-sidebar-icon-button" aria-label="关闭文件面板" title="关闭">
            <PanelRightClose className="h-4 w-4" strokeWidth={1.8} />
          </button>
        ) : null}
      </div>
      {error ? (
        <div className="mx-3 mt-2 rounded-lg border border-ds-border-muted bg-ds-subtle px-2.5 py-2 text-[12px] leading-5 text-ds-muted">
          目录读取失败：{error}
        </div>
      ) : null}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-auto py-1"
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        {rows.length === 0 ? (
          error ? null : (
            <div className="px-4 py-8 text-center text-[12px] text-ds-faint">
              {childrenByDir.has(workspaceRoot) ? '文件夹为空' : '正在读取目录…'}
            </div>
          )
        ) : (
          <div style={{ height: rows.length * ROW_HEIGHT, position: 'relative' }}>
            <div style={{ transform: `translateY(${firstIndex * ROW_HEIGHT}px)` }}>
              {windowRows.map((row) => {
                const isDir = row.entry.type === 'directory'
                return (
                  <button
                    key={row.key}
                    type="button"
                    onClick={() => (isDir ? toggleDir(row.entry.path) : onOpenWorkspaceFile(row.entry.path))}
                    title={row.entry.path}
                    className="flex h-[30px] w-full items-center gap-1 rounded-md px-1 text-left text-[12.5px] text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink"
                    style={{ paddingLeft: 4 + row.depth * 14 }}
                    aria-expanded={isDir ? row.expanded : undefined}
                  >
                    {isDir ? (
                      <>
                        {row.expanded ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.8} />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.8} />
                        )}
                        {row.expanded ? (
                          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.7} />
                        ) : (
                          <Folder className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.7} />
                        )}
                        <span className="min-w-0 flex-1 truncate">{row.entry.name}</span>
                      </>
                    ) : (
                      <>
                        <span className="w-3.5 shrink-0" />
                        <FileTypeIcon name={row.entry.name} className="h-3.5 w-3.5 shrink-0" />
                        <span className="min-w-0 flex-1 truncate">{row.entry.name}</span>
                      </>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-ds-border-muted px-3 py-2">
        {uploadedFiles.length > 0 || producedFiles.length > 0 ? (
          <>
            <div className="mb-1 text-[11px] font-semibold text-ds-faint">对话文件</div>
            <div className="max-h-40 space-y-0.5 overflow-auto">
              {[...uploadedFiles, ...producedFiles].map((file) => (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => onOpenConversationFile(file)}
                  className="flex h-[28px] w-full items-center gap-2 rounded-md px-1.5 text-left text-[12px] text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink"
                  title={file.kind === 'workspace' ? file.path : file.name}
                >
                  <FileTypeIcon name={file.name} className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{file.name}</span>
                  <span className="shrink-0 text-[10px] text-ds-faint">{file.origin === 'user' ? '上传' : '产出'}</span>
                </button>
              ))}
            </div>
          </>
        ) : null}
      </div>
    </aside>
  )
}
