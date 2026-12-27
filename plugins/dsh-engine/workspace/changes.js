import { DatabaseSync } from 'node:sqlite'
import { join, relative, isAbsolute, resolve, dirname } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { openSync, fstatSync, readSync, closeSync, lstatSync, realpathSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { nowIso } from './lib/shared.js'

const sensitive = /(^|[\\/])\.|credential|secret|password|api[_-]?(key|token)|密钥|密码|令牌|\.pem$|\.key$/i
const ALLOWED_LOCAL_AUTOMATION_RE = /^(prepare|remind|local_prepare|local_remind|draft_prep|checklist_prep)$/i
const FORBIDDEN_AUTOMATION_RE = /filing|online_filing|send|email|submit|court|立案|外发|发送/i

function observe(root, path) {
  if (!path || sensitive.test(path)) return { state: 'redacted' }
  let fd
  try {
    const absolute = resolve(root, path)
    let cursor = root
    for (const part of path.split('/')) {
      cursor = join(cursor, part)
      if (lstatSync(cursor).isSymbolicLink()) return { state: 'unsafe' }
    }
    if (realpathSync.native(absolute) !== absolute) return { state: 'unsafe' }
    fd = openSync(absolute, 'r')
    const info = fstatSync(fd)
    if (!info.isFile() || info.nlink !== 1 || info.size > 262144) return { state: 'metadata_only' }
    const data = Buffer.alloc(info.size)
    if (readSync(fd, data) !== info.size || lstatSync(absolute).ino !== info.ino || info.mtimeMs !== fstatSync(fd).mtimeMs) return { state: 'conflict' }
    if (data.includes(0) || /\.docx$/i.test(path)) return { state: 'binary' }
    let text
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(data) } catch { return { state: 'binary' } }
    if (/(?:token|password|secret|api[_-]?key|密码|私钥)\s*["']?\s*[:=]|authorization\s*:|BEGIN .*PRIVATE KEY|bearer\s+\S+/i.test(text)) return { state: 'redacted' }
    return { state: 'text', text, version: createHash('sha256').update(data).digest('hex') }
  } catch (error) { return { state: error.code === 'ENOENT' ? 'missing' : 'unavailable' } }
  finally { if (fd !== undefined) closeSync(fd) }
}

function patch(before, after) {
  const a = before.split('\n'), b = after.split('\n')
  let first = 0, end = 0
  while (first < a.length && a[first] === b[first]) first++
  while (end < Math.min(a.length, b.length) - first && a.at(-end - 1) === b.at(-end - 1)) end++
  return ['@@ ' + (first + 1) + ' @@', ...a.slice(first, a.length - end).map(t => '- ' + t), ...b.slice(first, b.length - end).map(t => '+ ' + t)].join('\n')
}

function initChangeDb(dataDir) {
  const db = new DatabaseSync(join(dataDir, 'file-changes.sqlite'))
  db.exec(`CREATE TABLE IF NOT EXISTS file_changes (id TEXT PRIMARY KEY,case_id TEXT,thread_id TEXT,turn_id TEXT,call_id TEXT,path TEXT,kind TEXT,before_ref TEXT,after_ref TEXT,settlement TEXT,status TEXT,captured_at TEXT);
    CREATE INDEX IF NOT EXISTS change_scope ON file_changes(case_id,thread_id,captured_at);
    CREATE TABLE IF NOT EXISTS change_runs (
      run_id TEXT PRIMARY KEY, case_id TEXT NOT NULL, thread_id TEXT NOT NULL,
      occurrence_state TEXT NOT NULL, occurrence_action TEXT NOT NULL, occurrence_at TEXT NOT NULL,
      known_paths_json TEXT NOT NULL DEFAULT '[]', input_reference_json TEXT NOT NULL DEFAULT '{}',
      unknown_write INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS change_file_versions (
      file_id TEXT PRIMARY KEY, path TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
      sha256 TEXT NOT NULL, is_binary INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
    );`)
  return db
}

function guardPath(root, path) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || path.split(/[\\/]/).some(p => !p || p === '..' || p === '.') || /[:\0]/.test(path)) throw Error('change_path_invalid')
  const absolute = resolve(root, path)
  const key = relative(root, absolute).replaceAll('\\', '/')
  if (!key || isAbsolute(key) || key.startsWith('../')) throw Error('change_path_invalid')
  return { absolute, key }
}

function getRun(db, runId) {
  const row = db.prepare('SELECT * FROM change_runs WHERE run_id=?').get(String(runId ?? ''))
  if (!row) return null
  return {
    runId: row.run_id, caseId: row.case_id, threadId: row.thread_id,
    occurrence: { state: row.occurrence_state, action: row.occurrence_action, at: row.occurrence_at },
    knownPaths: JSON.parse(row.known_paths_json || '[]'), inputReference: JSON.parse(row.input_reference_json || '{}'),
    unknownWrite: Boolean(row.unknown_write), unknownLabel: row.unknown_write ? '未知写入' : '',
    status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

function createRun(db, { runId, caseId = '', threadId = '', knownPaths = [], action = 'local_prepare', inputReference = null, unknownWrite = false } = {}) {
  if (!runId || typeof runId !== 'string') throw Error('change_run_id_required')
  const act = String(action || '').trim()
  if (!act || FORBIDDEN_AUTOMATION_RE.test(act) || !ALLOWED_LOCAL_AUTOMATION_RE.test(act)) {
    throw Object.assign(Error('automation_action_forbidden: 仅允许律师明确选定的本机准备/提醒动作，禁止外包立案或外发'), { code: 'automation_action_forbidden' })
  }
  const frozenRef = inputReference && typeof inputReference === 'object' ? { fileId: String(inputReference.fileId || ''), revision: inputReference.revision ?? 1 } : {}
  const cleanPaths = Array.isArray(knownPaths) ? [...new Set(knownPaths.map(String).filter(Boolean))] : []
  const at = nowIso()
  db.prepare('INSERT OR REPLACE INTO change_runs(run_id,case_id,thread_id,occurrence_state,occurrence_action,occurrence_at,known_paths_json,input_reference_json,unknown_write,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(runId, caseId, threadId, 'armed', act, at, JSON.stringify(cleanPaths), JSON.stringify(frozenRef), unknownWrite ? 1 : 0, 'armed', at, at)
  return getRun(db, runId)
}

function transitionRun(db, runId, nextState, { signal, unknownWrite } = {}) {
  if (!['armed', 'fired', 'cancelled', 'completed'].includes(nextState)) throw Error('invalid_occurrence_state')
  const cur = getRun(db, runId)
  if (!cur) throw Error('change_run_not_found')
  const effective = signal?.aborted ? 'cancelled' : nextState
  // 取消后队列不得续跑
  if (cur.occurrence.state === 'cancelled' && effective !== 'cancelled') {
    throw Object.assign(Error('change_run_cancelled: 已取消的运行不得续跑'), { code: 'change_run_cancelled' })
  }
  const at = nowIso()
  const nextUnknown = unknownWrite === undefined ? (cur.unknownWrite ? 1 : 0) : (unknownWrite ? 1 : 0)
  db.prepare('UPDATE change_runs SET occurrence_state=?,occurrence_at=?,unknown_write=?,status=?,updated_at=? WHERE run_id=?')
    .run(effective, at, nextUnknown, effective, at, runId)
  return getRun(db, runId)
}

function writeFileVersioned(db, { root, path, fileId, expectedRevision = null, content, isBinary = false }) {
  const { absolute, key } = guardPath(root, path)
  const buf = content instanceof Uint8Array ? Buffer.from(content) : isBinary ? Buffer.from(content) : Buffer.from(String(content), 'utf8')
  const existing = db.prepare('SELECT * FROM change_file_versions WHERE file_id=?').get(String(fileId ?? ''))
  if (existing) {
    if (expectedRevision !== null && Number(expectedRevision) !== Number(existing.revision)) {
      throw Object.assign(Error(`file_revision_conflict: 预期版本 r${expectedRevision} 与当前版本 r${existing.revision} 冲突，拒绝覆盖`), { code: 'file_revision_conflict', currentRevision: existing.revision })
    }
  } else if (expectedRevision !== null && Number(expectedRevision) !== 0) {
    throw Object.assign(Error(`file_revision_conflict: 文件尚不存在（预期版本 r${expectedRevision}）`), { code: 'file_revision_conflict' })
  }
  mkdirSync(dirname(absolute), { recursive: true })
  writeFileSync(absolute, buf)
  const hash = createHash('sha256').update(buf).digest('hex')
  const nextRev = existing ? Number(existing.revision) + 1 : 1
  db.prepare('INSERT INTO change_file_versions(file_id,path,revision,sha256,is_binary,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(file_id) DO UPDATE SET path=excluded.path,revision=excluded.revision,sha256=excluded.sha256,is_binary=excluded.is_binary,updated_at=excluded.updated_at')
    .run(String(fileId), key, nextRev, hash, isBinary || content instanceof Uint8Array ? 1 : 0, nowIso())
  return { fileId: String(fileId), path: key, revision: nextRev, sha256: hash, bytes: buf.length, isBinary: Boolean(isBinary || content instanceof Uint8Array) }
}

function beginInvocation(active, { exec, caseId, root, cwd, paths = [], knownPaths = null }) {
  if (!exec.threadId || !exec.turnId || !exec.callId) throw Error('change_source_missing')
  if (!Array.isArray(paths) || paths.length > 16) throw Error('change_path_invalid')
  const whitelist = Array.isArray(knownPaths) ? new Set(knownPaths.map(p => String(p).replaceAll('\\', '/'))) : null
  const rows = [...new Set(paths)].map(path => {
    if (typeof path !== 'string' || !path || isAbsolute(path) || path.split(/[\\/]/).some(p => !p || p === '..' || p === '.') || /[:\0]/.test(path)) throw Error('change_path_invalid')
    const key = relative(root, resolve(cwd, path)).replaceAll('\\', '/')
    if (!key || isAbsolute(key) || key.startsWith('../')) throw Error('change_path_invalid')
    if (whitelist && !whitelist.has(key)) throw Object.assign(Error(`change_path_outside_whitelist: ${key} 不在受信 knownPaths 白名单内`), { code: 'change_path_outside_whitelist' })
    return { path: key, before: observe(root, key) }
  })
  const handle = { exec, caseId, root, rows }
  for (const other of active) {
    if (other.caseId !== caseId) continue
    for (const row of rows) for (const prior of other.rows) {
      if (row.path.toLowerCase() === prior.path.toLowerCase()) row.conflict = prior.conflict = true
    }
  }
  active.add(handle)
  return handle
}

function finishInvocation(active, insert, handle, status) {
  active.delete(handle)
  const { exec, caseId, root, rows } = handle
  const at = nowIso()
  // A shell can touch undeclared files. Never infer exclusive authorship from timestamps.
  for (const { path, before, conflict } of rows.length ? rows : [{ path: '', before: { state: 'unknown' } }]) {
    const after = path ? observe(root, path) : { state: 'unknown' }
    const kind = conflict || after.state === 'conflict' || before.state === 'conflict' ? 'conflict' : path ? 'observed' : 'untracked'
    if (before.state === 'redacted' || after.state === 'redacted') {
      delete before.text; delete after.text; delete before.version; delete after.version
    }
    insert.run(randomUUID(), caseId, exec.threadId, exec.turnId, exec.callId, sensitive.test(path) ? '[敏感路径]' : path, kind,
      JSON.stringify(before), JSON.stringify(after), 'partial', status, at)
  }
}

function queryChangeRows(db, scope, id) {
  const all = db.prepare('SELECT * FROM file_changes WHERE case_id=? AND thread_id=? AND (? IS NULL OR id=?) ORDER BY captured_at DESC')
    .all(scope.caseId, scope.threadId, id ?? null, id ?? null)
  return all.filter(row => scope.thread.turns.some(t => t.id === row.turn_id && !t.background &&
    t.items.some(i => i.callId === row.call_id && i.toolName === 'workspace_shell' && i.kind === 'tool_call'))).map(row => {
    const { before_ref, after_ref, ...data } = row
    if (!id) return data
    const before = JSON.parse(before_ref), after = JSON.parse(after_ref)
    const diff = before.state === 'text' && after.state === 'text' ? patch(before.text, after.text) : undefined
    return { ...data, before, after, diff }
  })
}

export function createChangeCapture({ dataDir }) {
  const db = initChangeDb(dataDir)
  const active = new Set()
  const insert = db.prepare('INSERT INTO file_changes VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
  const begin = inv => beginInvocation(active, inv)
  const finish = (handle, status) => finishInvocation(active, insert, handle, status)
  const listRuns = (caseId = null) => (caseId
    ? db.prepare('SELECT run_id FROM change_runs WHERE case_id=? ORDER BY updated_at DESC').all(caseId)
    : db.prepare('SELECT run_id FROM change_runs ORDER BY updated_at DESC').all()).map(r => getRun(db, r.run_id))
  async function record(inv, run) {
    const handle = begin(inv)
    let status = 'failed'
    try {
      const result = await run()
      status = result.status ?? (result.exitCode === 0 ? 'completed' : 'failed')
      return result
    } finally { finish(handle, inv.exec.signal?.aborted ? 'cancelled' : status) }
  }
  return {
    record, rows: (scope, id) => queryChangeRows(db, scope, id),
    beginInvocation: begin, finishInvocation: finish,
    createRun: opts => createRun(db, opts), getRun: id => getRun(db, id), listRuns,
    transitionRun: (id, next, opts) => transitionRun(db, id, next, opts),
    guardPath, writeFileVersioned: opts => writeFileVersioned(db, opts),
    readFileBytes: ({ root, path }) => { const { absolute, key } = guardPath(root, path); return { path: key, bytes: readFileSync(absolute) } },
    close: () => db.close(),
  }
}

export async function docxChanges(scope) {
  const changes = []
  for (const turn of scope.thread.turns) {
    if (turn.background) continue
    for (const item of turn.items) {
      if (item.kind !== 'tool_call' || item.toolName !== 'docx_edit') continue
      let args = item.arguments
      if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = null } }
      const documentId = args?.document_id
      if (!item.callId || !documentId) { changes.push({ kind: 'docx', turn_id: turn.id, status: '无法归因', settlement: 'partial' }); continue }
      const get = path => scope.get('/v1/dsh/plugin-api/api/juscite-docs/' + path)
      const { document } = await get('documents/get?' + new URLSearchParams({ id: documentId, caseId: scope.caseId }))
      if (document?.id !== documentId || document.case_id !== scope.caseId) continue
      let after = 0
      for (;;) {
        const page = await get('docx/changes?' + new URLSearchParams({ documentId, after }))
        for (const row of page.items) {
          if (row.document_id === documentId && row.callId === item.callId && row.turnId === turn.id)
            changes.push({ kind: 'docx', path: document.title, documentId, turn_id: turn.id, call_id: row.callId,
              base: row.base_revision, revision: row.revision, status: row.status, settlement: 'version' })
        }
        if (page.items.length < 200 || page.cursor <= after) break
        after = page.cursor
      }
    }
  }
  return changes
}

export function registerChangeRoutes({ apiRoute, json, materials, changes }) {
  for (const action of ['list', 'detail']) apiRoute('/changes/' + action, ['POST'], async request => {
    const { threadId, caseId, id } = await request.json()
    const scope = await materials.scope(threadId, request.headers, request.signal)
    if (caseId !== scope.caseId) return json({ error: 'change_scope_denied' }, 403)
    if (action === 'detail') {
      if (!id || typeof id !== 'string') return json({ error: 'change_id_required' }, 400)
      const [row] = changes.rows(scope, id)
      return row ? json({ row }) : json({ error: 'change_not_found' }, 404)
    }
    const docs = await docxChanges(scope)
    const fresh = await materials.scope(threadId, request.headers, request.signal)
    if (fresh.caseId !== caseId) return json({ error: 'change_scope_denied' }, 403)
    return json({ rows: [...changes.rows(fresh), ...docs] })
  })
  apiRoute('/changes/runs', ['GET', 'HEAD'], async request => json({ ok: true, runs: changes.listRuns(new URL(request.url).searchParams.get('caseId') || null) }))
  apiRoute('/changes/run/cancel', ['POST'], async request => json({ ok: true, run: changes.transitionRun((await request.json()).runId, 'cancelled') }))
}
