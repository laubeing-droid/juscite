/** Workspace file four-state judgment and local/remote manifest aggregation for sync.js. */
import { lstat, readdir } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { SKIP_DIRS, clamp } from '../../lib/shared.js'
import { guardedFetch } from '../../web-network.mjs'
import { resolveInRoot, realpathGuard } from '../../files.js'

const DEFAULT_LIMIT = 500
const DEFAULT_DEPTH = 5

const stateRow = (state, path, local, remote, held, extra = {}) => ({
  state, path, local, remote, held, conflict: false, conflictReason: null, overwriteAllowed: false, ...extra,
})

function detectConflictReason(local, remote) {
  const localHash = local.sha256 || local.etag || null
  const remoteHash = remote.sha256 || remote.etag || null
  if (localHash && remoteHash) return localHash !== remoteHash ? 'digest_mismatch' : null
  if (local.size !== undefined && remote.size !== undefined && Number(local.size) !== Number(remote.size)) {
    return 'size_mismatch'
  }
  if (local.mtimeMs !== undefined && remote.mtimeMs !== undefined && Math.abs(Number(local.mtimeMs) - Number(remote.mtimeMs)) > 1000) {
    return 'mtime_diverged'
  }
  return null
}

/** 判定单个文件在本地与远端间的四态：local-only / cloud-only / both / conflict。 */
export function judgeFileState(local, remote) {
  const hasLocal = Boolean(local && typeof local === 'object')
  const hasRemote = Boolean(remote && typeof remote === 'object')
  if (hasLocal && !hasRemote) return stateRow('local-only', local.path, local, null, Boolean(local.held))
  if (!hasLocal && hasRemote) return stateRow('cloud-only', remote.path, null, remote, Boolean(remote.held))
  if (!hasLocal && !hasRemote) return stateRow('local-only', null, null, null, false)
  const held = Boolean(local.held || remote.held)
  const path = local.path || remote.path
  const reason = detectConflictReason(local, remote)
  if (reason) {
    return stateRow('conflict', path, local, remote, held, {
      conflict: true,
      conflictReason: reason,
      action: held ? 'hold_local_pending' : 'manual_choose_version',
    })
  }
  return stateRow('both', path, local, remote, held)
}

async function scanLocalEntries(root, options = {}) {
  const limit = clamp(Number(options.limit) || DEFAULT_LIMIT, 1, 5000, DEFAULT_LIMIT)
  const maxDepth = clamp(Number(options.depth) || DEFAULT_DEPTH, 1, 20, DEFAULT_DEPTH)
  const collected = []
  const queue = [{ dir: root, depth: 0 }]
  let truncated = false
  while (queue.length > 0) {
    if (collected.length >= limit) { truncated = true; break }
    const { dir, depth } = queue.shift()
    const safeDir = resolveInRoot(root, relative(root, dir))
    if (!safeDir || !realpathGuard(root, safeDir)) continue
    let children
    try { children = await readdir(safeDir, { withFileTypes: true }) } catch { continue }
    for (const child of children) {
      if (child.name.startsWith('.') || SKIP_DIRS.has(child.name)) continue
      const full = join(safeDir, child.name)
      let info
      try { info = await lstat(full) } catch { continue }
      if (info.isSymbolicLink()) continue
      if (info.isDirectory()) {
        if (depth + 1 < maxDepth) queue.push({ dir: full, depth: depth + 1 })
        continue
      }
      if (!info.isFile()) continue
      if (collected.length >= limit) { truncated = true; break }
      const rel = relative(root, full).split(sep).join('/')
      collected.push({
        path: rel, name: child.name, size: info.size, mtimeMs: info.mtimeMs,
        modified_at: info.mtime.toISOString(), held: Boolean(options.heldPaths?.[rel]),
      })
    }
  }
  collected.sort((a, b) => a.path.localeCompare(b.path))
  return { entries: collected, truncated }
}

async function fetchRemoteList(options) {
  if (typeof options.endpoint !== 'string' || !options.endpoint.trim()) return { remoteList: null, remoteCursor: null }
  const fetchFn = typeof options.fetchImpl === 'function' ? options.fetchImpl : guardedFetch
  const url = new URL(options.endpoint)
  if (options.cursor !== undefined && options.cursor !== null && options.cursor !== '') {
    url.searchParams.set('cursor', String(options.cursor))
  }
  const resp = await fetchFn(url.toString(), {
    method: 'GET', redirect: 'error', signal: options.signal, headers: options.headers || undefined,
  })
  if (!resp || !resp.ok) {
    const status = resp ? resp.status : 0
    throw Object.assign(new Error(`远端文件清单拉取失败（HTTP ${status}）`), { code: 'remote_list_failed', workspaceStatus: status || 502 })
  }
  const payload = await resp.json()
  return { remoteList: Array.isArray(payload?.files) ? payload.files : [], remoteCursor: payload?.cursor ?? payload?.next_cursor ?? null }
}

function buildRemoteMap(remoteList, heldPaths) {
  const map = new Map()
  if (!Array.isArray(remoteList)) return map
  for (const row of remoteList) {
    if (!row || typeof row.path !== 'string' || !row.path.trim()) continue
    const normPath = row.path.replace(/\\/g, '/').replace(/^\.\//, '')
    map.set(normPath, { ...row, path: normPath, held: Boolean(row.held || heldPaths?.[normPath]) })
  }
  return map
}

function summarizeJudged(judged, returned) {
  const summary = { total: judged.length, returned, 'local-only': 0, 'cloud-only': 0, both: 0, conflict: 0, held: 0 }
  for (const row of judged) {
    summary[row.state] = (summary[row.state] || 0) + 1
    if (row.held) summary.held += 1
  }
  return summary
}

/** 汇总本地与可选远端文件清单（四态 + cursor/next_cursor/held/truncated）。 */
export async function fetchFiles(root, options = {}) {
  const limit = clamp(Number(options.limit) || DEFAULT_LIMIT, 1, 5000, DEFAULT_LIMIT)
  const cursorOffset = Number.isFinite(Number(options.cursor)) && Number(options.cursor) >= 0 ? Math.floor(Number(options.cursor)) : 0
  const heldPaths = options.held && typeof options.held === 'object' ? options.held : null
  const localScan = await scanLocalEntries(root, {
    limit: options.endpoint ? 5000 : Math.max(limit + cursorOffset + 1, DEFAULT_LIMIT),
    depth: options.depth,
    heldPaths,
  })
  const { remoteList, remoteCursor } = await fetchRemoteList(options)
  const localMap = new Map(localScan.entries.map(e => [e.path, e]))
  const remoteMap = buildRemoteMap(remoteList, heldPaths)
  const allPaths = [...new Set([...localMap.keys(), ...remoteMap.keys()])].sort((a, b) => a.localeCompare(b))
  const judged = allPaths.map(p => judgeFileState(localMap.get(p) ?? null, remoteMap.get(p) ?? null))
  const paged = options.endpoint ? judged.slice(0, limit) : judged.slice(cursorOffset, cursorOffset + limit)
  const hasMore = options.endpoint ? Boolean(remoteCursor) || judged.length > limit : cursorOffset + limit < judged.length
  const nextCursor = hasMore ? (options.endpoint ? (remoteCursor ?? String(limit)) : String(cursorOffset + limit)) : null
  return {
    ok: true,
    mode: remoteList === null ? 'local-only' : 'synced',
    cursor: options.cursor ?? null,
    next_cursor: nextCursor,
    truncated: Boolean(localScan.truncated || hasMore),
    held: paged.filter(r => r.held).map(r => r.path),
    entries: paged,
    summary: summarizeJudged(judged, paged.length),
  }
}
