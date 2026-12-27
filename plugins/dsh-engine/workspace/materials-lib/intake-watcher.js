import { randomUUID } from 'node:crypto'
import { watch as fsWatch, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { nowIso, sha256Hex } from '../lib/shared.js'
import { intakeFail } from './intake-offline.js'
import { isPathUnder, normRootPath, pathCmp, scanRootFiles } from './intake-relocate.js'

const WATCH_DEBOUNCE_MS = 2000

const watchDirPath = (dataDir) => join(typeof dataDir === 'string' && dataDir ? dataDir : join(process.env.DSH_HOME || '.', 'data'), 'workspace-watch')
const watchStatePath = (dataDir, root) => join(watchDirPath(dataDir), sha256Hex(pathCmp(normRootPath(root))).slice(0, 16) + '.json')
const watchFidOf = (absPath) => 'mat-' + sha256Hex(process.platform === 'win32' ? absPath.toLowerCase() : absPath).slice(0, 12)
const watchFileRevision = (info) => `${info.size}:${info.mtimeMs}`

function readWatchStateFile(path) {
  try { const v = JSON.parse(readFileSync(path, 'utf8')); if (v && typeof v === 'object') return v } catch { /* ignore */ }
  return null
}

function writeWatchStateFile(path, state) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = path + '.tmp-' + process.pid + '-' + randomUUID().slice(0, 8)
  writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 })
  renameSync(tmp, path)
}

export function watchStatesForRoot(dataDir, root) {
  const file = watchStatePath(dataDir, root)
  if (!existsSync(file)) return []
  const state = readWatchStateFile(file)
  return state ? [{ ...state, root: normRootPath(state.root ?? root) }] : []
}

function allWatchStateFiles(dataDir) {
  const dir = watchDirPath(dataDir)
  if (!existsSync(dir)) return []
  try { return readdirSync(dir).filter((n) => n.endsWith('.json')).map((n) => join(dir, n)) } catch { return [] }
}

function snapshotDirectory(root) {
  const snapshot = {}
  for (const rel of scanRootFiles(root)) {
    try {
      const abs = resolve(root, rel), info = statSync(abs)
      if (info.isFile()) snapshot[rel] = { fid: watchFidOf(abs), revision: watchFileRevision(info), size: info.size, mtimeMs: info.mtimeMs }
    } catch { /* skip unreadable */ }
  }
  return snapshot
}

function pushWatchEvent(state, { fid, path, change, fileRevision, size, mtimeMs }) {
  state.lastRevision = state.lastRevision ?? {}
  const revision = Number(state.lastRevision[fid] ?? 0) + 1
  state.lastRevision[fid] = revision
  state.nextSeq = (Number(state.nextSeq) || 0) + 1
  const event = { seq: state.nextSeq, fid, path, change, revision, fileRevision: fileRevision ?? '', size: size ?? 0, mtimeMs: mtimeMs ?? 0, at: nowIso(), acked: false }
  state.events = Array.isArray(state.events) ? state.events : []
  state.events.push(event)
  if (state.events.length > 500) state.events = state.events.slice(-500)
  return event
}

function reconcileWithDisk(state, root, markStale) {
  const current = snapshotDirectory(root), previous = state.snapshot ?? {}, counts = { new: 0, changed: 0, missing: 0 }, emitted = []
  for (const [rel, info] of Object.entries(current)) {
    const prior = previous[rel]
    if (!prior) { emitted.push(pushWatchEvent(state, { fid: info.fid, path: rel, change: 'new', fileRevision: info.revision, size: info.size, mtimeMs: info.mtimeMs })); counts.new += 1 }
    else if (prior.revision !== info.revision) {
      if (prior.fid !== info.fid) state.lastRevision = { ...state.lastRevision, [info.fid]: 0 }
      emitted.push(pushWatchEvent(state, { fid: info.fid, path: rel, change: 'changed', fileRevision: info.revision, size: info.size, mtimeMs: info.mtimeMs })); counts.changed += 1
      try { markStale?.(info.fid, info.revision) } catch { /* ignore */ }
    }
  }
  for (const [rel, prior] of Object.entries(previous)) {
    if (!current[rel]) { emitted.push(pushWatchEvent(state, { fid: prior.fid, path: rel, change: 'missing', fileRevision: prior.revision, size: prior.size, mtimeMs: prior.mtimeMs })); counts.missing += 1 }
  }
  state.snapshot = current
  return { counts, emitted }
}

async function flushWatchEntry(entry, markStale) {
  if (entry.closed) return
  const paths = [...entry.pending]
  entry.pending.clear()
  if (!paths.length) return
  const state = entry.state
  state.snapshot = state.snapshot ?? {}
  state.lastRevision = state.lastRevision ?? {}
  const changed = [], removed = [], added = []
  for (const raw of paths) {
    if (entry.closed) return
    const rel = String(raw).replace(/\\/g, '/')
    if (!rel || rel.startsWith('../') || isAbsolute(rel)) continue
    const abs = resolve(entry.root, rel)
    if (!isPathUnder(abs, entry.root)) continue
    let info = null
    try { info = statSync(abs); if (!info.isFile()) info = null } catch { /* missing */ }
    const prior = state.snapshot[rel]
    if (info === null) {
      if (!prior) continue
      pushWatchEvent(state, { fid: prior.fid, path: rel, change: 'missing', fileRevision: prior.revision, size: prior.size, mtimeMs: prior.mtimeMs })
      delete state.snapshot[rel]; removed.push(rel); continue
    }
    const fid = watchFidOf(abs), fileRevision = watchFileRevision(info)
    if (!prior) {
      pushWatchEvent(state, { fid, path: rel, change: 'new', fileRevision, size: info.size, mtimeMs: info.mtimeMs })
      state.snapshot[rel] = { fid, revision: fileRevision, size: info.size, mtimeMs: info.mtimeMs }; added.push(rel)
    } else if (prior.revision !== fileRevision || prior.fid !== fid) {
      pushWatchEvent(state, { fid, path: rel, change: 'changed', fileRevision, size: info.size, mtimeMs: info.mtimeMs })
      state.snapshot[rel] = { fid, revision: fileRevision, size: info.size, mtimeMs: info.mtimeMs }; changed.push(rel)
      try { markStale?.(fid, fileRevision) } catch { /* ignore */ }
    }
  }
  if (entry.closed) return
  state.updatedAt = nowIso()
  writeWatchStateFile(entry.statePath, state)
  entry.onFlush?.({ root: entry.root, added, changed, removed, events: state.events.slice(-(added.length + changed.length + removed.length)) })
}

function attachFsWatcher(entry, schedule) {
  const onEvent = (_t, filename) => {
    if (entry.closed || !filename) return
    const name = String(filename).replace(/\\/g, '/')
    if (name.endsWith('.tmp') || name.endsWith('.tmp-' + process.pid)) return
    entry.pending.add(name); schedule(entry)
  }
  try {
    entry.watcher = fsWatch(entry.root, { recursive: true }, onEvent)
    entry.watcher.on('error', () => { /* watcher error observable via state */ })
  } catch (error) {
    try { entry.watcher = fsWatch(entry.root, (_t, fn) => { if (!entry.closed && fn) { entry.pending.add(String(fn).replace(/\\/g, '/')); schedule(entry) } }) }
    catch (inner) { entry.closed = true; throw intakeFail('watch_unavailable', '无法启动文件夹监视：' + (inner?.message ?? error?.message ?? 'watch failed'), 503) }
  }
}

async function startWatchImpl(wctx, rootPath, { caseId = '' } = {}) {
  const raw = typeof rootPath === 'string' ? rootPath.trim() : ''
  if (!raw || !isAbsolute(raw)) throw intakeFail('watch_root_invalid', '监视须指定存在的本机绝对目录', 400)
  let root
  try { root = realpathSync(resolve(raw)) }
  catch (err) {
    const code = err?.code || 'ENOENT', deny = code === 'EACCES' || code === 'EPERM'
    throw intakeFail(deny ? 'watch_root_unreadable' : 'watch_root_missing', code === 'ENOENT' ? '监视目录不存在' : `监视目录不可访问（${code}）`, deny ? 403 : 404)
  }
  if (!statSync(root).isDirectory()) throw intakeFail('watch_root_invalid', '监视目标不是目录', 400)
  const key = pathCmp(normRootPath(root)), existing = wctx.watchers.get(key)
  const activeRoots = () => [...wctx.watchers.values()].filter((r) => !r.closed).map((r) => r.root)
  if (existing && !existing.closed) return { ok: true, root: existing.root, caseId: existing.caseId, reused: true, snapshotSize: Object.keys(existing.state.snapshot ?? {}).length, watchers: activeRoots() }
  const statePath = watchStatePath(wctx.dataDir, root)
  let state = readWatchStateFile(statePath)
  if (!state || typeof state !== 'object') state = { root, initialized: false, nextSeq: 0, snapshot: {}, events: [], lastRevision: {}, createdAt: nowIso() }
  state.root = root; state.events = Array.isArray(state.events) ? state.events : []; state.lastRevision = state.lastRevision ?? {}
  let reconciled = { counts: { new: 0, changed: 0, missing: 0 }, emitted: [] }
  if (!state.initialized) { state.snapshot = snapshotDirectory(root); state.initialized = true }
  else reconciled = reconcileWithDisk(state, root, wctx.markStale)
  state.updatedAt = nowIso()
  writeWatchStateFile(statePath, state)
  const entry = { root, caseId, state, statePath, pending: new Set(), timer: null, closed: false, debounceMs: wctx.debounceMs, watcher: null }
  attachFsWatcher(entry, wctx.schedule)
  wctx.watchers.set(key, entry)
  return { ok: true, root, caseId, reused: false, snapshotSize: Object.keys(state.snapshot).length, reconciled: reconciled.counts, events: reconciled.emitted, watchers: activeRoots() }
}

function loadWatchStates(wctx, rootPath) {
  if (rootPath) {
    const entry = wctx.watchers.get(pathCmp(normRootPath(rootPath)))
    if (entry) return [{ state: entry.state, root: entry.root, running: !entry.closed }]
    const state = readWatchStateFile(watchStatePath(wctx.dataDir, rootPath))
    return state ? [{ state, root: normRootPath(state.root ?? rootPath), running: false }] : []
  }
  const states = [...wctx.watchers.values()].filter((e) => !e.closed).map((e) => ({ state: e.state, root: e.root, running: true }))
  const seen = new Set(states.map((r) => pathCmp(r.root)))
  for (const file of allWatchStateFiles(wctx.dataDir)) {
    const st = readWatchStateFile(file)
    if (st?.root && !seen.has(pathCmp(st.root))) states.push({ state: st, root: normRootPath(st.root), running: false })
  }
  return states
}

function eventsWatchImpl(wctx, { root = undefined, since = 0 } = {}) {
  const sinceNum = Number.isFinite(Number(since)) ? Number(since) : 0, eventsOut = []
  let maxSeq = 0
  for (const { state } of loadWatchStates(wctx, root)) {
    for (const ev of state.events ?? []) { if (ev.seq > maxSeq) maxSeq = ev.seq; if (ev.seq > sinceNum) eventsOut.push(ev) }
  }
  eventsOut.sort((a, b) => a.seq - b.seq)
  return { ok: true, revision: maxSeq, since: sinceNum, events: eventsOut, unacked: eventsOut.filter((e) => !e.acked), watchers: [...wctx.watchers.values()].filter((r) => !r.closed).map((r) => ({ root: r.root, caseId: r.caseId })) }
}

function ackWatchImpl(wctx, { root = undefined, items = [] } = {}) {
  if (!Array.isArray(items)) throw intakeFail('watch_ack_invalid', 'ACK 须提供 items:[{fid,revision}]', 400)
  const targets = new Map()
  for (const [idx, item] of items.entries()) {
    const fid = typeof item?.fid === 'string' ? item.fid : '', rev = Number(item?.revision)
    if (!fid || !Number.isInteger(rev) || rev < 1) throw intakeFail('watch_ack_invalid', `ACK 项的 fid/revision 无效（第 ${idx + 1} 项）`, 400)
    targets.set(`${fid}|${rev}`, { fid, revision: rev })
  }
  let acked = 0
  const stamp = nowIso()
  for (const { state, root: sRoot } of loadWatchStates(wctx, root)) {
    let changed = false
    for (const ev of state.events ?? []) {
      if (ev.acked) continue
      for (const t of targets.values()) if (t.fid === ev.fid && ev.revision <= t.revision) { ev.acked = true; ev.ackedAt = stamp; acked += 1; changed = true; break }
    }
    if (changed) { state.updatedAt = stamp; writeWatchStateFile(watchStatePath(wctx.dataDir, sRoot), state) }
  }
  const after = eventsWatchImpl(wctx, { root, since: 0 })
  return { ok: true, acked, items: items.length, unacked: after.unacked.length, events: after.events }
}

export function createFolderWatcher({ dataDir = process.env.JUSCITE_DATA_DIR, markStale, debounceMs = WATCH_DEBOUNCE_MS } = {}) {
  const watchers = new Map()
  const schedule = (entry) => {
    if (entry.closed) return
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => { entry.timer = null; void flushWatchEntry(entry, markStale).catch(() => {}) }, entry.debounceMs)
    entry.timer.unref?.()
  }
  const wctx = { dataDir, markStale, debounceMs, watchers, schedule }
  const stopAll = async () => {
    const roots = [...watchers.keys()]
    for (const key of roots) {
      const e = watchers.get(key)
      if (!e) continue
      e.closed = true; if (e.timer) { clearTimeout(e.timer); e.timer = null }
      try { e.watcher?.close() } catch { /* ignore */ }
      watchers.delete(key)
    }
    return { ok: true, stopped: roots.length, roots }
  }
  return {
    start: (rootPath, opts) => startWatchImpl(wctx, rootPath, opts),
    async stop(rootPath) {
      const key = pathCmp(normRootPath(rootPath)), e = watchers.get(key)
      if (!e) return { ok: true, root: normRootPath(rootPath), stopped: false }
      e.closed = true; if (e.timer) { clearTimeout(e.timer); e.timer = null }
      e.pending.clear(); try { e.watcher?.close() } catch { /* ignore */ }
      e.watcher = null; watchers.delete(key)
      return { ok: true, root: e.root, stopped: true }
    },
    stopAll,
    events: (opts) => eventsWatchImpl(wctx, opts),
    ack: (opts) => ackWatchImpl(wctx, opts),
    close: async () => { await stopAll() },
    isWatching: (rootPath) => { const e = watchers.get(pathCmp(normRootPath(rootPath))); return Boolean(e && !e.closed) },
  }
}
