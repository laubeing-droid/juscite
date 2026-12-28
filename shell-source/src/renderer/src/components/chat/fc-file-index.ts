import type { WorkspaceEntry } from '@shared/workspace-file'
import { relativeWorkspacePath, type ComposerFileReference } from '../../lib/composer-file-references'
import type { WorkspaceFileIndexRecord } from './fc-types'

const FILE_MENTION_MAX_DEPTH = 6
const FILE_MENTION_MAX_DIRECTORIES = 140
const FILE_MENTION_MAX_FILES = 1200
const FILE_MENTION_CACHE_TTL_MS = 30_000
const FILE_MENTION_IGNORED_DIRS = new Set([
  '.git', '.hg', '.svn', '.next', '.turbo', 'build', 'coverage', 'dist', 'node_modules', 'out'
])
const FILE_MENTION_TEXT_EXTENSIONS = new Set([
  '.astro', '.bash', '.c', '.cc', '.cjs', '.cpp', '.cs', '.css', '.csv', '.dart', '.env',
  '.fish', '.go', '.h', '.hpp', '.html', '.ini', '.java', '.js', '.json', '.jsx', '.kt',
  '.less', '.lock', '.log', '.md', '.mdx', '.mjs', '.php', '.py', '.rb', '.rs', '.sass',
  '.scss', '.sh', '.sql', '.svelte', '.swift', '.toml', '.ts', '.tsx', '.txt', '.vue',
  '.xml', '.yaml', '.yml', '.zsh'
])
const FILE_MENTION_TEXT_NAMES = new Set([
  '.env', '.gitignore', 'dockerfile', 'makefile', 'package-lock.json', 'pnpm-lock.yaml', 'readme'
])
const workspaceFileIndexCache = new Map<string, WorkspaceFileIndexRecord | Promise<WorkspaceFileIndexRecord>>()

function comparablePath(path: string | undefined): string {
  return (path ?? '').replace(/\\/g, '/').replace(/\/+$/g, '').toLowerCase()
}

export function isProjectSkill(
  skill: { root?: string; scope?: 'project' | 'global' | 'builtin' },
  workspaceRoot: string
): boolean {
  if (skill.scope === 'project') return true
  if (skill.scope === 'global') return false
  const root = comparablePath(skill.root)
  const workspace = comparablePath(workspaceRoot)
  return Boolean(root && workspace && (root === workspace || root.startsWith(`${workspace}/`)))
}

export function positionComposerSuggestionIndicator(
  root: HTMLDivElement | null,
  target: HTMLButtonElement | undefined
): void {
  if (!root || !target) return
  const indicator = root.querySelector<HTMLElement>('[data-composer-suggestion-indicator]')
  if (!indicator) return
  const targetTop = target.offsetTop
  const targetBottom = targetTop + target.offsetHeight
  if (targetTop < root.scrollTop) root.scrollTop = Math.max(0, targetTop - 2)
  else if (targetBottom > root.scrollTop + root.clientHeight) root.scrollTop = targetBottom - root.clientHeight + 2
  const rootRect = root.getBoundingClientRect()
  const targetRect = target.getBoundingClientRect()
  const scaleX = root.offsetWidth > 0 ? rootRect.width / root.offsetWidth : 1
  const scaleY = root.offsetHeight > 0 ? rootRect.height / root.offsetHeight : 1
  indicator.style.setProperty('--composer-suggestion-x', `${(targetRect.left - rootRect.left) / scaleX + root.scrollLeft}px`)
  indicator.style.setProperty('--composer-suggestion-y', `${(targetRect.top - rootRect.top) / scaleY + root.scrollTop}px`)
  indicator.style.setProperty('--composer-suggestion-width', `${targetRect.width / scaleX}px`)
  indicator.style.setProperty('--composer-suggestion-height', `${targetRect.height / scaleY}px`)
  root.setAttribute('data-composer-suggestion-active', 'true')
}

function isMentionableWorkspaceFile(entry: WorkspaceEntry): boolean {
  if (entry.type !== 'file') return false
  if (FILE_MENTION_TEXT_NAMES.has(entry.name.toLowerCase())) return true
  return Boolean(entry.ext && FILE_MENTION_TEXT_EXTENSIONS.has(entry.ext.toLowerCase()))
}

async function scanWorkspaceFiles(root: string): Promise<WorkspaceFileIndexRecord> {
  const files: ComposerFileReference[] = []
  const queue: Array<{ path: string; depth: number }> = [{ path: root, depth: 0 }]
  let visited = 0
  while (queue.length > 0 && visited < FILE_MENTION_MAX_DIRECTORIES && files.length < FILE_MENTION_MAX_FILES) {
    const current = queue.shift()
    if (!current) break
    visited += 1
    const result = await window.dsGui.listWorkspaceDirectory({ workspaceRoot: root, path: current.path })
    if (!result.ok) continue
    for (const entry of result.entries) {
      if (entry.type === 'directory') {
        if (current.depth < FILE_MENTION_MAX_DEPTH && !FILE_MENTION_IGNORED_DIRS.has(entry.name.toLowerCase())) {
          queue.push({ path: entry.path, depth: current.depth + 1 })
        }
      } else if (isMentionableWorkspaceFile(entry)) {
        files.push({ path: entry.path, relativePath: relativeWorkspacePath(entry.path, root), name: entry.name })
        if (files.length >= FILE_MENTION_MAX_FILES) break
      }
    }
  }
  return { files, loadedAt: Date.now() }
}

export async function loadWorkspaceFileIndex(workspaceRoot: string): Promise<WorkspaceFileIndexRecord> {
  const root = workspaceRoot.trim()
  const cached = workspaceFileIndexCache.get(root)
  if (cached && !(cached instanceof Promise) && Date.now() - cached.loadedAt < FILE_MENTION_CACHE_TTL_MS) {
    return cached
  }
  if (cached instanceof Promise) return cached
  const task = scanWorkspaceFiles(root)
  workspaceFileIndexCache.set(root, task)
  try {
    const result = await task
    workspaceFileIndexCache.set(root, result)
    return result
  } catch (error) {
    workspaceFileIndexCache.delete(root)
    throw error
  }
}
