/**
 * Juscite schedule links — Host half (案件↔自动化任务关联、案件提醒、定时 LLM 任务、M09 日程板).
 * @module @juscite/dsh-schedule-links
 */
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { mountBoardFace } from './board.js'
import { createScheduledJobsService } from './scheduled-jobs.js'
import { createCaseScheduleMetaService, createScheduleLinksService } from './lib/links-service.js'
import { registerScheduleLinksRoutes } from './lib/links-routes.js'
import { registerScheduleLinksTools } from './lib/links-tools.js'
import { scheduleLinksError } from './lib/shared.js'

export { createScheduleLinksService, createCaseScheduleMetaService }
export const name = 'juscite-schedule-links'
export const inject = ['tools', 'connection', 'keychain', 'modelText']

function resolveDbPath(config) {
  if (typeof config?.dbPath === 'string' && config.dbPath.trim() !== '') return config.dbPath
  if (typeof process.env.JUSCITE_SCHEDULE_LINKS_DB === 'string' && process.env.JUSCITE_SCHEDULE_LINKS_DB !== '') return process.env.JUSCITE_SCHEDULE_LINKS_DB
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'data', 'juscite-schedule', 'links.db')
}

export function openScheduleLinksDatabase(dbPath) {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS case_schedule_links (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, schedule_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, UNIQUE (case_id, schedule_id)
    );
    CREATE INDEX IF NOT EXISTS idx_case_schedule_links_case ON case_schedule_links(case_id);
    CREATE INDEX IF NOT EXISTS idx_case_schedule_links_schedule ON case_schedule_links(schedule_id);
    CREATE TABLE IF NOT EXISTS case_reminders (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, title TEXT NOT NULL, due_at TEXT NOT NULL DEFAULT '',
      remind_minutes INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
      legacy_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, case_meta_json TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 0, origin_key TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_case_reminders_case ON case_reminders(case_id, done);
    CREATE INDEX IF NOT EXISTS idx_case_reminders_due ON case_reminders(due_at);
    CREATE TABLE IF NOT EXISTS scheduled_jobs(
      id TEXT PRIMARY KEY,title TEXT NOT NULL,prompt TEXT NOT NULL,workspace_root TEXT NOT NULL,
      model_id TEXT NOT NULL,mode TEXT NOT NULL DEFAULT 'chat',schedule_json TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,revision INTEGER NOT NULL DEFAULT 1,next_run_at TEXT,
      last_status TEXT NOT NULL DEFAULT 'idle',last_message TEXT NOT NULL DEFAULT '',
      last_thread_id TEXT,last_turn_id TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,deleted_at TEXT);
    CREATE INDEX IF NOT EXISTS scheduled_jobs_due ON scheduled_jobs(enabled,deleted_at,next_run_at);
    CREATE TABLE IF NOT EXISTS scheduled_job_runs(
      id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES scheduled_jobs(id),occurrence_key TEXT NOT NULL,
      trigger_kind TEXT NOT NULL,scheduled_at TEXT,job_revision INTEGER NOT NULL,config_json TEXT NOT NULL,
      status TEXT NOT NULL,thread_id TEXT,turn_id TEXT,client_request_id TEXT NOT NULL,
      started_at TEXT NOT NULL,finished_at TEXT,result_summary TEXT NOT NULL DEFAULT '',error_code TEXT,error_message TEXT,
      UNIQUE(job_id,occurrence_key));
    CREATE INDEX IF NOT EXISTS scheduled_job_runs_status ON scheduled_job_runs(status,job_id);
    CREATE TABLE IF NOT EXISTS case_schedule_meta(
      case_id TEXT PRIMARY KEY, meta_json TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 0, origin TEXT, UNIQUE(case_id,origin)
    );`)
  const cols = new Set(db.prepare('PRAGMA table_info(case_reminders)').all().map((row) => String(row.name)))
  const additions = { case_meta_json: "TEXT NOT NULL DEFAULT ''", revision: 'INTEGER NOT NULL DEFAULT 0', origin_key: 'TEXT', category: "TEXT NOT NULL DEFAULT '其他'", origin_json: 'TEXT', meta_json: 'TEXT' }
  for (const [col, type] of Object.entries(additions)) if (!cols.has(col)) db.exec(`ALTER TABLE case_reminders ADD COLUMN ${col} ${type}`)
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_case_reminders_origin ON case_reminders(origin_key) WHERE origin_key IS NOT NULL')
  return db
}

async function loopbackTransport({ path, method = 'GET', body, signal, headers = null }) {
  if (!process.env.JUSCITE_RUNTIME_URL) throw scheduleLinksError('本机业务接口未接通', 503)
  const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw scheduleLinksError('业务请求仅允许本机127.0.0.1', 503)
  const requestHeaders = { 'content-type': 'application/json' }
  if (headers?.cookie) requestHeaders.cookie = headers.cookie
  if (headers?.authorization) requestHeaders.authorization = headers.authorization
  else if (process.env.JUSCITE_RUNTIME_TOKEN) requestHeaders.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  const response = await fetch(url, { method, headers: requestHeaders, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal, redirect: 'error' })
  return { ok: response.ok, status: response.status, json: await response.json().catch(() => null) }
}

export function apply(ctx, config) {
  const boardDb = mountBoardFace(ctx, config).db
  const db = openScheduleLinksDatabase(resolveDbPath(config))
  const scheduler = createScheduledJobsService({ db, clock: Date.now, transport: loopbackTransport })
  const resolveSchedule = () => ({
    list: (input = {}) => {
      const page = scheduler.list(input)
      return { items: page.items.map((j) => ({ id: j.id, title: j.title, prompt: j.prompt, status: j.enabled ? 'active' : 'paused' })), total: page.total }
    },
  })
  const links = createScheduleLinksService(db, resolveSchedule)
  const expireDateReminders = (caseId, changedDates) => {
    if (!Array.isArray(changedDates) || changedDates.length === 0) return 0
    const ph = changedDates.map(() => '?').join(',')
    return Number(boardDb.prepare(`DELETE FROM reminder_delivery WHERE status = 'queued' AND event_id IN (SELECT id FROM schedule_event WHERE case_id = ? AND (substr(start,1,10) IN (${ph}) OR due_date IN (${ph})))`).run(caseId, ...changedDates, ...changedDates).changes)
  }
  const caseSchedule = createCaseScheduleMetaService(db, expireDateReminders)
  ctx.effect(() => () => { scheduler.close(); try { db.close() } catch {} })
  registerScheduleLinksTools(ctx, { links, scheduler })
  registerScheduleLinksRoutes(ctx, { db, boardDb, links, scheduler, caseSchedule })
}
