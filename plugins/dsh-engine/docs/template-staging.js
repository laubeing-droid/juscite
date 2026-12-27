/** Template staging admission channel — 模板 stage 准入通道（P01-W11）。 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { MAX_BYTES, WORKER_TIMEOUT_MS } from './shared/constants.js'
import { fail, nowIso } from './shared/utils.js'
import { newId } from './shared/server-utils.js'
import { createLibreOfficeStatusFetcher } from './templates-mod/staging-office.js'
import {
  cancelElementStaging, confirmStagedFields, ensureElementStagingSchema,
  getElementStaging, listElementStaging, stageElementFields,
} from './templates-mod/staging-elements.js'

export {
  ensureElementStagingSchema, stageElementFields, getElementStaging,
  listElementStaging, cancelElementStaging, confirmStagedFields,
}
export const STAGING_WORKER_TIMEOUT_MS = WORKER_TIMEOUT_MS

const STAGE_LIMITS = '仅接受 .docx 原件（≤64MiB）；需含「标签：值」字段行，采纳时才学成正式模板'

function stagingRootOf(docs) {
  const dir = join(dirname(docs.exportRoot()), 'template-staging')
  mkdirSync(dir, { recursive: true })
  return dir
}

const toClient = (row) => ({
  id: row.id, session_id: row.session_id, generation: row.generation,
  material_revision: row.material_revision, status: row.status, error_code: row.error_code || '',
  file_name: row.file_name, limits: STAGE_LIMITS, created_at: row.created_at, updated_at: row.updated_at,
})

function dbWrite(work) {
  try { return work() } catch (error) { fail(`模板暂存数据库写入失败: ${error.message}`, 500) }
}

async function runParse(db, extractDocxParagraphs, row) {
  try {
    const bytes = readFileSync(row.file_path)
    if (bytes.length > MAX_BYTES) throw new Error('文件超过 64MiB 上限')
    await extractDocxParagraphs(bytes)
    dbWrite(() => db.prepare("UPDATE template_stagings SET status='ready', error_code='', updated_at=? WHERE id=? AND generation=? AND status='staged'").run(nowIso(), row.id, row.generation))
  } catch (error) {
    dbWrite(() => db.prepare("UPDATE template_stagings SET status='error', error_code=?, updated_at=? WHERE id=? AND generation=? AND status='staged'").run(`PARSE_FAILED: ${error.message}`, nowIso(), row.id, row.generation))
  }
}

function startParse(s, row) {
  const task = (async () => {
    await new Promise((resolve) => setImmediate(resolve))
    const current = s.rowOf(row.id)
    if (!current || current.generation !== row.generation || current.status !== 'staged') return
    await runParse(s.db, s.extractDocxParagraphs, current)
  })()
  s.processing.set(row.id, task)
  void task.finally(() => { if (s.processing.get(row.id) === task) s.processing.delete(row.id) })
  return task
}

function stageUpload(s, input) {
  const rawBase64 = String(input?.contentBase64 ?? '')
  if (rawBase64 === '') fail('缺少文件内容（contentBase64）')
  if (rawBase64.length > Math.ceil(MAX_BYTES / 3) * 4) fail('请选择不超过64MiB的模板文件', 413)
  const bytes = Buffer.from(rawBase64, 'base64')
  if (!bytes.length || bytes.length > MAX_BYTES || bytes.toString('base64') !== rawBase64) fail('模板文件数据无效')
  const fileName = basename(String(input?.filename ?? input?.file_name ?? '')).trim()
  if (!/\.docx$/i.test(fileName)) fail('请选择 .docx 模板文件')
  const sessionId = String(input?.session_id ?? input?.sessionId ?? '').trim() || 'docs-panel'
  const reqRev = Number(input?.material_revision)
  const materialRevision = Number.isSafeInteger(reqRev) && reqRev > 0 ? reqRev : null
  const id = newId('stage'), dir = join(stagingRootOf(s.docs), id)
  mkdirSync(dir, { recursive: true })
  const target = join(dir, fileName)
  writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 })
  let row
  try {
    row = dbWrite(() => {
      s.db.exec('BEGIN IMMEDIATE')
      try {
        const stamp = nowIso()
        const prev = s.db.prepare("SELECT id, file_path FROM template_stagings WHERE session_id=? AND status IN ('staged','error','ready')").all(sessionId)
        const gen = Number(s.db.prepare('SELECT COALESCE(MAX(generation),0) AS g FROM template_stagings WHERE session_id=?').get(sessionId).g) + 1
        s.db.prepare("UPDATE template_stagings SET status='discarded', error_code='REPLACED', updated_at=? WHERE session_id=? AND status IN ('staged','error','ready')").run(stamp, sessionId)
        s.db.prepare(`INSERT INTO template_stagings (id, session_id, material_revision, generation, status, error_code, file_path, file_name, created_at, updated_at) VALUES (?, ?, ?, ?, 'staged', '', ?, ?, ?, ?)`)
          .run(id, sessionId, materialRevision ?? gen, gen, target, fileName, stamp, stamp)
        s.db.exec('COMMIT')
        for (const old of prev) if (old.file_path) rmSync(dirname(old.file_path), { recursive: true, force: true })
        return s.rowOf(id)
      } catch (err) { try { s.db.exec('ROLLBACK') } catch {} throw err }
    })
  } catch (err) { rmSync(dir, { recursive: true, force: true }); throw err }
  startParse(s, row)
  return { ok: true, staged: toClient(row) }
}

function retryStaging(s, id) {
  const row = s.rowOf(id)
  if (!row) fail('暂存记录不存在', 404)
  if (row.status !== 'error') fail('仅解析失败的暂存模板可重试', 409)
  if (s.processing.has(row.id)) fail('上一次解析仍在进行，请稍候', 409)
  dbWrite(() => s.db.prepare("UPDATE template_stagings SET generation=?, status='staged', error_code='', updated_at=? WHERE id=?").run(row.generation + 1, nowIso(), row.id))
  const updated = s.rowOf(row.id)
  startParse(s, updated)
  return { ok: true, staged: toClient(updated) }
}

function removeStaging(s, id) {
  const row = s.rowOf(id)
  if (!row) fail('暂存记录不存在', 404)
  if (row.status === 'committed') fail('已采纳的模板请在正式模板列表管理', 409)
  dbWrite(() => s.db.prepare('DELETE FROM template_stagings WHERE id=?').run(row.id))
  if (row.file_path) rmSync(dirname(row.file_path), { recursive: true, force: true })
  return { ok: true, id: row.id }
}

async function commitStaging(s, id, input = {}) {
  let row = s.rowOf(id)
  if (!row) fail('暂存记录不存在', 404)
  if (row.status === 'committed') fail('该模板已采纳', 409)
  if (row.status === 'discarded') fail('该暂存已被新上传替换，不能采纳', 409)
  const inflight = s.processing.get(row.id)
  if (inflight) await inflight
  row = s.rowOf(row.id)
  if (row.status === 'staged') { await runParse(s.db, s.extractDocxParagraphs, row); row = s.rowOf(row.id) }
  if (row.status !== 'ready') fail(`模板解析未就绪（${row.status}${row.error_code ? `：${row.error_code}` : ''}），请先重试`, 409)
  const name = String(input?.name ?? '').trim() || row.file_name.replace(/\.docx$/i, '') || '未命名模板'
  let learned
  try {
    learned = s.docs.learnFromDocx(row.file_path, { name, kind: String(input?.kind ?? '').trim() || '其他' })
  } catch (error) {
    dbWrite(() => s.db.prepare("UPDATE template_stagings SET status='error', error_code=?, updated_at=? WHERE id=? AND status='ready'").run(`COMMIT_FAILED: ${error.message}`, nowIso(), row.id))
    fail(`模板采纳失败: ${error.message}`)
  }
  dbWrite(() => s.db.prepare("UPDATE template_stagings SET status='committed', file_path='', error_code='', updated_at=? WHERE id=?").run(nowIso(), row.id))
  if (row.file_path) rmSync(dirname(row.file_path), { recursive: true, force: true })
  return { ok: true, template: learned.template, source_revision: row.material_revision, generation: row.generation }
}

function listStagings(s, query) {
  for (const row of s.db.prepare("SELECT id FROM template_stagings WHERE status='staged'").all()) {
    if (!s.processing.has(row.id)) {
      dbWrite(() => s.db.prepare("UPDATE template_stagings SET status='error', error_code='PARSE_INTERRUPTED: 上次解析未完成（进程重启），可重试', updated_at=? WHERE id=? AND status='staged'").run(nowIso(), row.id))
    }
  }
  const sid = String(query?.session_id ?? query?.sessionId ?? '').trim()
  const rows = sid
    ? s.db.prepare('SELECT * FROM template_stagings WHERE session_id=? ORDER BY generation DESC').all(sid)
    : s.db.prepare('SELECT * FROM template_stagings ORDER BY session_id ASC, generation DESC').all()
  return { ok: true, items: rows.map(toClient) }
}

export function mountTemplateStaging(ctx, { db, apiRoute, json, docs, extractDocxParagraphs }) {
  db.exec(`CREATE TABLE IF NOT EXISTS template_stagings (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL, material_revision INTEGER NOT NULL DEFAULT 0,
    generation INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'staged',
    error_code TEXT NOT NULL DEFAULT '', file_path TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`)
  const s = { db, docs, extractDocxParagraphs, processing: new Map(), rowOf: (id) => db.prepare('SELECT * FROM template_stagings WHERE id = ?').get(String(id || '')) }
  const libreOfficeStatus = createLibreOfficeStatusFetcher()
  apiRoute('/templates/stage', ['GET', 'POST'], async (req) => json(
    req.method === 'GET' ? listStagings(s, Object.fromEntries(new URL(req.url).searchParams)) : stageUpload(s, await req.json()),
  ))
  apiRoute('/templates/stage/retry', ['POST'], async (req) => json(retryStaging(s, (await req.json()).id)))
  apiRoute('/templates/stage/remove', ['POST'], async (req) => json(removeStaging(s, (await req.json()).id)))
  apiRoute('/templates/stage/commit', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json(await commitStaging(s, b.id, b)) })
  apiRoute('/templates/libreoffice', ['GET'], async () => json(await libreOfficeStatus()))
  return {
    elementStaging: {
      stageElementFields: (tf, cp, opts) => stageElementFields(db, tf, cp, opts),
      confirmStagedFields: (id, input) => confirmStagedFields(db, id, input),
      getStaging: (id) => getElementStaging(db, id),
      listStaging: (query) => listElementStaging(db, query),
      cancelStaging: (id) => cancelElementStaging(db, id),
    },
  }
}
