/**
 * P13-W11 案卷文件四态清单与 AI 取件适配（K0005）。
 *
 * 复用 upstream/workspace-sync/sync.js 的 WorkspaceSync 执行器与 held 语义；本模块补
 * 纯函数四态判定（local-only / cloud-only / both / conflict）与 fetchFiles(root, options)。
 * 远端端点仅在 options.endpoint 显式配置时才发请求（经 guardedFetch，redirect:'error'），
 * 未配置时远端恒为 null，全部条目按 local-only 单态返回，不阻本机功能。
 *
 * 来源：juscite-workspace-syncAI-261206-v1.2.3（UNLICENSED，不得标为 MIT）。
 */
import { lstat, readdir } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { guardedFetch } from './web-network.mjs'
import { resolveInRoot, realpathGuard } from './files.js'

const DEFAULT_SKIP = new Set(['.git', 'node_modules', '.svn', '__pycache__', '.idea', '.vscode', '.DS_Store'])
const DEFAULT_LIMIT = 500
const DEFAULT_DEPTH = 5

/**
 * 判定单个文件在本地与远端间的四态：
 * - local-only: 仅本地存在
 * - cloud-only: 仅远端存在
 * - both: 两端均存在且一致（mtime/size/etag/sha256 未冲突）
 * - conflict: 两端均存在但版本/大小/指纹不一致（不自动覆盖；held 时保留本地暂存）
 */
export function judgeFileState(local, remote) {
  const hasLocal = Boolean(local && typeof local === 'object')
  const hasRemote = Boolean(remote && typeof remote === 'object')
  if (hasLocal && !hasRemote) {
    return {
      state: 'local-only',
      path: local.path,
      local,
      remote: null,
      held: Boolean(local.held),
      conflict: false,
      conflictReason: null,
      overwriteAllowed: false,
    }
  }
  if (!hasLocal && hasRemote) {
    return {
      state: 'cloud-only',
      path: remote.path,
      local: null,
      remote,
      held: Boolean(remote.held),
      conflict: false,
      conflictReason: null,
      overwriteAllowed: false,
    }
  }
  if (!hasLocal && !hasRemote) {
    return {
      state: 'local-only',
      path: null,
      local: null,
      remote: null,
      held: false,
      conflict: false,
      conflictReason: null,
      overwriteAllowed: false,
    }
  }

  const held = Boolean(local.held || remote.held)
  const localHash = local.sha256 || local.etag || null
  const remoteHash = remote.sha256 || remote.etag || null
  let conflictReason = null

  if (localHash && remoteHash) {
    if (localHash !== remoteHash) conflictReason = 'digest_mismatch'
  } else if (
    local.size !== undefined &&
    remote.size !== undefined &&
    Number(local.size) !== Number(remote.size)
  ) {
    conflictReason = 'size_mismatch'
  } else if (
    local.mtimeMs !== undefined &&
    remote.mtimeMs !== undefined &&
    Math.abs(Number(local.mtimeMs) - Number(remote.mtimeMs)) > 1000
  ) {
    conflictReason = 'mtime_diverged'
  }

  if (conflictReason) {
    return {
      state: 'conflict',
      path: local.path || remote.path,
      local,
      remote,
      held,
      conflict: true,
      conflictReason,
      overwriteAllowed: false,
      action: held ? 'hold_local_pending' : 'manual_choose_version',
    }
  }

  return {
    state: 'both',
    path: local.path || remote.path,
    local,
    remote,
    held,
    conflict: false,
    conflictReason: null,
    overwriteAllowed: false,
  }
}

async function scanLocalEntries(root, options = {}) {
  const limit = Math.min(Math.max(Number(options.limit) || DEFAULT_LIMIT, 1), 5000)
  const maxDepth = Math.min(Math.max(Number(options.depth) || DEFAULT_DEPTH, 1), 20)
  const collected = []
  const queue = [{ dir: root, depth: 0 }]
  let truncated = false

  while (queue.length > 0) {
    if (collected.length >= limit) {
      truncated = true
      break
    }
    const { dir, depth } = queue.shift()
    const safeDir = resolveInRoot(root, relative(root, dir))
    if (!safeDir || !realpathGuard(root, safeDir)) continue
    let children
    try {
      children = await readdir(safeDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const child of children) {
      if (child.name.startsWith('.') || DEFAULT_SKIP.has(child.name)) continue
      const full = join(safeDir, child.name)
      let info
      try {
        info = await lstat(full)
      } catch {
        continue
      }
      if (info.isSymbolicLink()) continue
      const rel = relative(root, full).split(sep).join('/')
      if (info.isDirectory()) {
        if (depth + 1 < maxDepth) queue.push({ dir: full, depth: depth + 1 })
        continue
      }
      if (!info.isFile()) continue
      if (collected.length >= limit) {
        truncated = true
        break
      }
      collected.push({
        path: rel,
        name: child.name,
        size: info.size,
        mtimeMs: info.mtimeMs,
        modified_at: info.mtime.toISOString(),
        held: options.heldPaths ? Boolean(options.heldPaths[rel]) : false,
      })
    }
  }
  collected.sort((a, b) => a.path.localeCompare(b.path))
  return { entries: collected, truncated }
}

/**
 * 汇总本地与可选远端文件清单（四态 + cursor/next_cursor/held/truncated）。
 * 未显式配置 options.endpoint 时，remote 恒为 null，全部本地文件返回 local-only。
 */
export async function fetchFiles(root, options = {}) {
  const limit = Math.min(Math.max(Number(options.limit) || DEFAULT_LIMIT, 1), 5000)
  const cursorOffset = Number.isFinite(Number(options.cursor)) && Number(options.cursor) >= 0
    ? Math.floor(Number(options.cursor))
    : 0
  const heldPaths = options.held && typeof options.held === 'object' ? options.held : null
  const localScan = await scanLocalEntries(root, {
    limit: options.endpoint ? 5000 : Math.max(limit + cursorOffset + 1, DEFAULT_LIMIT),
    depth: options.depth,
    heldPaths,
  })

  let remoteList = null
  let remoteCursor = null
  if (typeof options.endpoint === 'string' && options.endpoint.trim()) {
    const fetchFn = typeof options.fetchImpl === 'function' ? options.fetchImpl : guardedFetch
    const url = new URL(options.endpoint)
    if (options.cursor !== undefined && options.cursor !== null && options.cursor !== '') {
      url.searchParams.set('cursor', String(options.cursor))
    }
    const resp = await fetchFn(url.toString(), {
      method: 'GET',
      redirect: 'error',
      signal: options.signal,
      headers: options.headers || undefined,
    })
    if (!resp || !resp.ok) {
      const status = resp ? resp.status : 0
      throw Object.assign(new Error(`远端文件清单拉取失败（HTTP ${status}）`), {
        code: 'remote_list_failed',
        workspaceStatus: status || 502,
      })
    }
    const payload = await resp.json()
    remoteList = Array.isArray(payload?.files) ? payload.files : []
    remoteCursor = payload?.cursor ?? payload?.next_cursor ?? null
  }

  const localMap = new Map(localScan.entries.map((entry) => [entry.path, entry]))
  const remoteMap = new Map()
  if (Array.isArray(remoteList)) {
    for (const row of remoteList) {
      if (!row || typeof row.path !== 'string' || !row.path.trim()) continue
      const normPath = row.path.replace(/\\/g, '/').replace(/^\.\//, '')
      remoteMap.set(normPath, {
        ...row,
        path: normPath,
        held: Boolean(row.held || (heldPaths && heldPaths[normPath])),
      })
    }
  }

  const allPaths = [...new Set([...localMap.keys(), ...remoteMap.keys()])].sort((a, b) => a.localeCompare(b))
  const judged = allPaths.map((p) => judgeFileState(localMap.get(p) ?? null, remoteMap.get(p) ?? null))

  const paged = options.endpoint
    ? judged.slice(0, limit)
    : judged.slice(cursorOffset, cursorOffset + limit)
  const hasMore = options.endpoint
    ? Boolean(remoteCursor) || judged.length > limit
    : cursorOffset + limit < judged.length
  const nextCursor = hasMore
    ? (options.endpoint ? (remoteCursor ?? String(limit)) : String(cursorOffset + limit))
    : null

  const summary = {
    total: judged.length,
    returned: paged.length,
    'local-only': 0,
    'cloud-only': 0,
    both: 0,
    conflict: 0,
    held: 0,
  }
  for (const row of judged) {
    summary[row.state] = (summary[row.state] || 0) + 1
    if (row.held) summary.held += 1
  }

  return {
    ok: true,
    mode: remoteList === null ? 'local-only' : 'synced',
    cursor: options.cursor ?? null,
    next_cursor: nextCursor,
    truncated: Boolean(localScan.truncated || hasMore),
    held: paged.filter((row) => row.held).map((row) => row.path),
    entries: paged,
    summary,
  }
}
