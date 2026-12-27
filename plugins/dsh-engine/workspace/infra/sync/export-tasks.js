/** SQLite-backed export task ledger, split parts, relocation, and failed-item retry for transfers.js. */
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { ensureDirSync } from '../../lib/shared.js'
import { openSqlite } from '../common.js'
import {
  EXPORT_BATCH_MAX_ITEMS, EXPORT_PART_DEFAULT_SIZE, EXPORT_PART_MAX_COUNT,
  computeBatchStatus, computeIntentKey, executeSingleItem, fencedPublish,
  fileIdentity, publishFile, relocateCheckpoint,
} from './export-publish.js'

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS transfer_tasks (
    id TEXT PRIMARY KEY, intent_key TEXT NOT NULL DEFAULT '', scope_id TEXT NOT NULL DEFAULT 'local',
    kind TEXT NOT NULL DEFAULT 'save', parent_id TEXT, part_index INTEGER, total_parts INTEGER,
    parts_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'queued', dir TEXT NOT NULL DEFAULT '',
    items_json TEXT NOT NULL DEFAULT '[]', checkpoint_path TEXT NOT NULL DEFAULT '', error_code TEXT NOT NULL DEFAULT '',
    holder TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_transfer_intent ON transfer_tasks(intent_key, status);
  CREATE INDEX IF NOT EXISTS idx_transfer_parent ON transfer_tasks(parent_id);
`

function rowToTask(db, row) {
  if (!row) return null
  const items = JSON.parse(row.items_json || '[]')
  const children = row.kind === 'parent'
    ? db.prepare('SELECT * FROM transfer_tasks WHERE parent_id = ? ORDER BY part_index ASC, created_at ASC').all(row.id).map(r => rowToTask(db, r))
    : []
  const completedItems = items.filter(i => i.status === 'completed').length
  const failedItems = items.filter(i => i.status === 'failed' || i.status === 'blocked').length
  return {
    id: row.id, taskId: row.id, intentKey: row.intent_key, scopeId: row.scope_id, kind: row.kind,
    parentId: row.parent_id || null, partIndex: row.part_index ?? null, totalParts: row.total_parts ?? null,
    parts: JSON.parse(row.parts_json || '[]'), status: row.status, dir: row.dir, items,
    completedItems, failedItems, totalItems: items.length,
    checkpointPath: row.checkpoint_path || '', errorCode: row.error_code || '', holder: row.holder || '',
    children, createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  }
}

function saveRow(db, row) {
  db.prepare(`INSERT OR REPLACE INTO transfer_tasks
    (id, intent_key, scope_id, kind, parent_id, part_index, total_parts, parts_json, status, dir, items_json, checkpoint_path, error_code, holder, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    row.id, row.intent_key, row.scope_id, row.kind, row.parent_id ?? null, row.part_index ?? null, row.total_parts ?? null,
    row.parts_json || '[]', row.status, row.dir, row.items_json || '[]', row.checkpoint_path || '', row.error_code || '', row.holder || '',
    row.created_at, row.updated_at,
  )
}

function summarizeParent(db, parentId) {
  const children = db.prepare('SELECT * FROM transfer_tasks WHERE parent_id = ? ORDER BY part_index ASC').all(parentId)
  if (!children.length) return
  const allItems = children.flatMap(c => JSON.parse(c.items_json || '[]'))
  const doneCount = children.filter(c => c.status === 'completed').length
  const failCount = children.filter(c => c.status === 'failed' || c.status === 'partial' || c.status === 'blocked').length
  const cancelCount = children.filter(c => c.status === 'cancelled').length
  let status = 'completed'
  if (cancelCount === children.length) status = 'cancelled'
  else if (failCount > 0 && doneCount > 0) status = 'partial'
  else if (failCount === children.length) status = 'failed'
  else if (failCount > 0 || cancelCount > 0) status = 'partial'
  else if (doneCount < children.length) status = 'running'
  db.prepare('UPDATE transfer_tasks SET status = ?, items_json = ?, updated_at = ? WHERE id = ?')
    .run(status, JSON.stringify(allItems), Date.now(), parentId)
}

async function runSplitExport(st, { taskId, intentKey, targetDir, now }, items, partSize, input) {
  const partGroups = []
  for (let i = 0; i < items.length; i += partSize) partGroups.push(items.slice(i, i + partSize))
  if (partGroups.length > EXPORT_PART_MAX_COUNT) {
    throw Object.assign(new Error('分包数量超出 10000 上限'), { code: 'DOWNLOAD_PART_LIMIT', status: 400 })
  }
  const childIds = partGroups.map((_, idx) => `${taskId}_p${idx + 1}`)
  saveRow(st.db, {
    id: taskId, intent_key: intentKey, scope_id: st.currentScope, kind: 'parent', parent_id: null, part_index: null, total_parts: partGroups.length,
    parts_json: JSON.stringify(childIds), status: 'running', dir: targetDir, items_json: '[]', created_at: now, updated_at: now,
  })
  const ctrl = new AbortController()
  st.inFlight.set(taskId, ctrl)
  try {
    for (let idx = 0; idx < partGroups.length; idx += 1) {
      const cid = childIds[idx]
      saveRow(st.db, {
        id: cid, intent_key: `${intentKey}:p${idx + 1}`, scope_id: st.currentScope, kind: 'exportPart', parent_id: taskId, part_index: idx + 1,
        total_parts: partGroups.length, parts_json: '[]', status: 'running', dir: targetDir, items_json: JSON.stringify(partGroups[idx]), created_at: now, updated_at: now,
      })
      const results = []
      for (const item of partGroups[idx]) {
        if (input.cancelAfter >= 0 && results.length >= input.cancelAfter) {
          ctrl.abort(Object.assign(new Error('用户取消导出'), { code: 'USER_CANCELLED' }))
        }
        results.push(await executeSingleItem(st, item, targetDir, { signal: ctrl.signal, timeoutMs: input.timeoutMs, customFetch: input.fetchImpl, beforePublishHook: input.beforePublishHook }))
      }
      const cFail = results.some(r => r.status === 'failed' || r.status === 'blocked')
      const cStatus = results.every(r => r.status === 'cancelled') ? 'cancelled' : (cFail ? (results.some(r => r.status === 'completed') ? 'partial' : 'failed') : 'completed')
      st.db.prepare('UPDATE transfer_tasks SET status = ?, items_json = ?, updated_at = ? WHERE id = ?').run(cStatus, JSON.stringify(results), Date.now(), cid)
    }
    summarizeParent(st.db, taskId)
    return { merged: false, task: st.getTask(taskId) }
  } finally { st.inFlight.delete(taskId) }
}

async function runSingleExport(st, { taskId, intentKey, targetDir, partIndex, now }, items, input) {
  saveRow(st.db, {
    id: taskId, intent_key: intentKey, scope_id: st.currentScope, kind: input.exportPart ? 'exportPart' : 'save',
    parent_id: input.parentId || null, part_index: partIndex, total_parts: input.totalParts ?? null,
    parts_json: '[]', status: 'running', dir: targetDir, items_json: JSON.stringify(items), created_at: now, updated_at: now,
  })
  const ctrl = new AbortController()
  st.inFlight.set(taskId, ctrl)
  try {
    const results = []
    let ckpt = '', holder = '', errCode = ''
    for (let i = 0; i < items.length; i += 1) {
      if (input.cancelAfter >= 0 && i >= input.cancelAfter) ctrl.abort(Object.assign(new Error('用户取消导出'), { code: 'USER_CANCELLED' }))
      const r = await executeSingleItem(st, items[i], targetDir, { signal: ctrl.signal, timeoutMs: input.timeoutMs, customFetch: input.fetchImpl, beforePublishHook: input.beforePublishHook })
      if (r.checkpointPath) ckpt = r.checkpointPath
      if (r.holder) holder = r.holder
      if (r.code && !errCode) errCode = r.code
      results.push(r)
    }
    st.db.prepare('UPDATE transfer_tasks SET status = ?, items_json = ?, checkpoint_path = ?, error_code = ?, holder = ?, updated_at = ? WHERE id = ?')
      .run(computeBatchStatus(results), JSON.stringify(results), ckpt, errCode, holder, Date.now(), taskId)
    return { merged: false, task: st.getTask(taskId) }
  } finally { st.inFlight.delete(taskId) }
}

async function saveExportTask(st, input = {}) {
  const items = Array.isArray(input.items) ? input.items : []
  if (!items.length) throw Object.assign(new Error('导出 items 不能为空'), { code: 'VALIDATION_ERROR', status: 400 })
  if (items.length > EXPORT_BATCH_MAX_ITEMS && !input.exportPart) {
    throw Object.assign(new Error(`单批最多 ${EXPORT_BATCH_MAX_ITEMS} 项，请启用分包导出`), { code: 'DOWNLOAD_BATCH_LIMIT', status: 400 })
  }
  if (input.intentPersistFail === true) {
    throw Object.assign(new Error('意图持久化失败，已阻止发起导出任务'), { code: 'INTENT_PERSIST_FAILED', status: 500 })
  }
  const intentKey = input.intentKey || computeIntentKey({
    caseId: input.caseId, sourceIds: input.sourceIds || items.map(i => i.source || i.fileName),
    revisions: input.revisions || {}, target: input.dir || st.defaultOutDir, operationId: input.operationId || '',
  })
  const existing = st.db.prepare("SELECT * FROM transfer_tasks WHERE intent_key = ? AND parent_id IS NULL AND status IN ('queued','running','downloading','completed','partial') ORDER BY created_at DESC LIMIT 1").get(intentKey)
  if (existing && !input.forceNew) return { merged: true, task: rowToTask(st.db, existing) }
  const partIndex = input.partIndex !== undefined ? Number(input.partIndex) : null
  if (partIndex !== null && (!Number.isInteger(partIndex) || partIndex < 1 || partIndex > EXPORT_PART_MAX_COUNT)) {
    throw Object.assign(new Error('partIndex 必须为 1..10000 整数'), { code: 'DOWNLOAD_SOURCE_CHANGED', status: 400 })
  }
  if (input.taskId && input.expectedPartIndex !== undefined && Number(input.expectedPartIndex) !== partIndex) {
    throw Object.assign(new Error('分包 partIndex 变更，禁止续写旧包'), { code: 'DOWNLOAD_SOURCE_CHANGED', status: 409 })
  }
  const targetDir = ensureDirSync(input.dir ? resolve(String(input.dir)) : st.defaultOutDir)
  const meta = { taskId: String(input.taskId || `tx_${randomUUID().slice(0, 12)}`), intentKey, targetDir, partIndex, now: Date.now() }
  const partSize = Math.max(1, Math.min(EXPORT_PART_DEFAULT_SIZE, Number(input.partSize || EXPORT_PART_DEFAULT_SIZE)))
  return items.length > partSize && input.noSplit !== true
    ? runSplitExport(st, meta, items, partSize, input)
    : runSingleExport(st, meta, items, input)
}

function moveFileVerified(src, dstDir, verifyLen) {
  const dst = join(dstDir, basename(src))
  copyFileSync(src, dst)
  if (verifyLen && readFileSync(src).length !== readFileSync(dst).length) {
    throw Object.assign(new Error('迁移校验失败'), { code: 'DOWNLOAD_CHECKPOINT_INVALID', status: 500 })
  }
  rmSync(src, { force: true })
  return dst
}

async function relocateTaskFiles(st, id, newDir, { simulateFail = false } = {}) {
  const row = st.getTask(id)
  if (!row) throw Object.assign(new Error(`任务不存在：${id}`), { code: 'TRANSFER_NOT_FOUND', status: 404 })
  const dstDir = resolve(String(newDir || ''))
  if (!dstDir) throw Object.assign(new Error('newDir 必填'), { code: 'VALIDATION_ERROR', status: 400 })
  ensureDirSync(dstDir)
  if (simulateFail) throw Object.assign(new Error('模拟迁移中断，原记录保留'), { code: 'DOWNLOAD_RELOCATION_FAILED', status: 500 })
  const nextItems = row.items.map(item => {
    if (item.path && existsSync(item.path)) return { ...item, path: moveFileVerified(item.path, dstDir, true) }
    if (item.checkpointPath && existsSync(item.checkpointPath)) return { ...item, checkpointPath: moveFileVerified(item.checkpointPath, dstDir, false) }
    return item
  })
  const nextCkpt = row.checkpointPath && existsSync(row.checkpointPath) ? moveFileVerified(row.checkpointPath, dstDir, false) : row.checkpointPath
  st.db.prepare('UPDATE transfer_tasks SET dir = ?, items_json = ?, checkpoint_path = ?, updated_at = ? WHERE id = ?')
    .run(dstDir, JSON.stringify(nextItems), nextCkpt, Date.now(), id)
  return { ok: true, task: st.getTask(id), relocatedTo: dstDir }
}

async function retryFailedItems(st, id, { itemIndex = null, source = null, fetchImpl: customFetch = null, fileName = null } = {}) {
  const row = st.getTask(id)
  if (!row) throw Object.assign(new Error(`任务不存在：${id}`), { code: 'TRANSFER_NOT_FOUND', status: 404 })
  const nextItems = []
  for (let i = 0; i < row.items.length; i += 1) {
    const item = row.items[i]
    const matchTarget = (itemIndex === null && !source) || Number(itemIndex) === i || (source && item.source === source)
    if (item.status === 'completed' || !matchTarget) { nextItems.push(item); continue }
    nextItems.push(await executeSingleItem(st, { ...item, simulateErrorCode: undefined, ...(fileName ? { fileName } : {}) }, row.dir, { customFetch }))
  }
  const done = nextItems.filter(r => r.status === 'completed').length
  const failed = nextItems.filter(r => r.status === 'failed' || r.status === 'blocked').length
  const status = failed === 0 && done === nextItems.length ? 'completed' : (done > 0 ? 'partial' : 'failed')
  st.db.prepare('UPDATE transfer_tasks SET status = ?, items_json = ?, updated_at = ? WHERE id = ?').run(status, JSON.stringify(nextItems), Date.now(), id)
  if (row.parentId) summarizeParent(st.db, row.parentId)
  return { ok: true, task: st.getTask(id) }
}

export function createExportTasksService({
  dataDir, authorize = null, fetchImpl = null, secureStore = null, resolveDir = null, defaultTimeoutMs = 10_000,
} = {}) {
  const baseDir = dataDir || process.env.JUSCITE_DATA_DIR || '.'
  const db = openSqlite(join(baseDir, 'transfers', 'transfers.db'), { wal: true, foreignKeys: false, busyTimeout: 0 })
  db.exec(SCHEMA_SQL)
  const defaultOutDir = ensureDirSync(resolveDir ? resolveDir('exports') : join(baseDir, 'exports'))
  const getTask = id => rowToTask(db, db.prepare('SELECT * FROM transfer_tasks WHERE id = ?').get(String(id ?? '')))
  const st = { db, authorize, fetchImpl, secureStore, defaultTimeoutMs, defaultOutDir, inFlight: new Map(), currentScope: 'local', getTask }
  return {
    db, getTask, computeIntentKey, fencedPublish, relocateCheckpoint, fileIdentity, publishFile,
    listTasks: () => db.prepare('SELECT * FROM transfer_tasks WHERE parent_id IS NULL ORDER BY created_at DESC LIMIT 200').all().map(r => rowToTask(db, r)),
    save: input => saveExportTask(st, input),
    cancelTask(id) {
      st.inFlight.get(id)?.abort(Object.assign(new Error('用户取消导出'), { code: 'USER_CANCELLED' }))
      const row = getTask(id)
      if (!row) return { ok: false, code: 'TRANSFER_NOT_FOUND', status: 404 }
      if (row.status === 'completed') return { ok: true, task: row }
      db.prepare("UPDATE transfer_tasks SET status = 'cancelled', updated_at = ? WHERE id = ?").run(Date.now(), id)
      if (row.kind === 'parent') db.prepare("UPDATE transfer_tasks SET status = 'cancelled', updated_at = ? WHERE parent_id = ? AND status IN ('queued','running','downloading')").run(Date.now(), id)
      return { ok: true, task: getTask(id) }
    },
    relocateTask: (id, newDir, opts) => relocateTaskFiles(st, id, newDir, opts),
    retryTask: (id, opts) => retryFailedItems(st, id, opts),
    setActiveScope(scopeId) {
      const next = String(scopeId || 'local')
      if (next !== st.currentScope) {
        for (const [tid, ctrl] of st.inFlight.entries()) {
          if (getTask(tid)?.scopeId === st.currentScope) ctrl.abort(Object.assign(new Error('会话身份已切换'), { code: 'DOWNLOAD_SESSION_REQUIRED' }))
        }
        db.prepare("UPDATE transfer_tasks SET status = 'cancelled', error_code = 'DOWNLOAD_SESSION_REQUIRED', updated_at = ? WHERE scope_id = ? AND status IN ('queued','running','downloading')").run(Date.now(), st.currentScope)
        st.currentScope = next
      }
      return { scopeId: st.currentScope }
    },
    close() {
      for (const ctrl of st.inFlight.values()) ctrl.abort(Object.assign(new Error('服务关闭'), { code: 'USER_CANCELLED' }))
      st.inFlight.clear()
      try { db.close() } catch {}
    },
  }
}
