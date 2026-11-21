/**
 * Juscite cases — Host half.
 *
 * Owns the durable legal-case domain for the Juscite × DSH workbench:
 *
 *   cases               one row per 案件 (title, docket no., client, type, stage, status, digest)
 *   clients             one row per 客户 (the party a case belongs to)
 *   case_session_links  the case a DSH session is currently bound to (one row per session)
 *   case_parties        one row per 案件当事人 (name, role, optional client link)
 *   case_stage_events   the case timeline (name, event_date, pending|done)
 *   case_notes          case notes (topic, content, author)
 *   case_tasks          case to-dos (title, due, done, source)
 *   conflict_checks     conflict-check hits (party ↔ matched client, unresolved|resolved)
 *
 * Four consumers share the same store:
 *
 *   1. model-facing tools — `case_list`, `case_get`, `case_create`, `case_bind`,
 *      `case_update`, `case_delete`, `client_list`, `client_create`,
 *      `client_update`, `client_delete`, `case_detail`, `party_add`,
 *      `stage_add`, `note_add`, `task_add`, `conflict_check` (registered on
 *      `ctx.tools`; `case_bind` binds the calling agent's session);
 *   2. the Client half (`@juscite/dsh-client-cases`) — sidebar 案件 panel and the
 *      composer 案件 chip, over the same-origin JSON HTTP prefix below;
 *   3. the ACP/Web surface — nothing to do; the tools and the HTTP prefix are
 *      enough for both;
 *   4. the phase-B case-detail sub-tabs (概览/当事人/阶段/笔记/任务/冲突), fed by
 *      `GET /cases/detail`.
 *
 * Storage is `node:sqlite` (bundled with Node 22+, no native module to rebuild),
 * one database file under `$DSH_HOME/data/juscite-cases/cases.db`. WAL keeps
 * the panel's reads from blocking the agent's writes. Phase A+ aligns the schema
 * with the legacy Juscite store: `openCaseDatabase` reads `PRAGMA table_info`
 * and adds missing columns in place (`ALTER TABLE ADD COLUMN`), so every
 * existing database upgrades itself idempotently on the next plugin load.
 *
 * HTTP API (same-origin, mounted on the DSH web server):
 *
 *   GET  /api/juscite-cases/health                    → { ok, cases, clients, links, dataDir }
 *   GET  /api/juscite-cases/state                     → { ok, cases(+legacy fields), clients(+case_count, +aliases/adverse_parties/phone/since), stats(+byStatus) }
 *   GET  /api/juscite-cases/session?sessionId=…       → { ok, link, case }
 *   POST /api/juscite-cases/cases                     → { ok, case }
 *   POST /api/juscite-cases/cases/update              → { ok, case }
 *   POST /api/juscite-cases/cases/delete              → { ok, id, title, unlinked }
 *   POST /api/juscite-cases/clients                   → { ok, client }
 *   POST /api/juscite-cases/clients/create            → { ok, client }
 *   POST /api/juscite-cases/clients/update            → { ok, client }
 *   POST /api/juscite-cases/clients/delete            → { ok, id, name }
 *   GET  /api/juscite-cases/cases/detail?id=…         → { ok, detail }
 *   POST /api/juscite-cases/parties/add               → { ok, party }
 *   POST /api/juscite-cases/parties/delete            → { ok, id }
 *   POST /api/juscite-cases/stages/add                → { ok, stage }
 *   POST /api/juscite-cases/stages/toggle             → { ok, stage }
 *   POST /api/juscite-cases/notes/add                 → { ok, note }
 *   POST /api/juscite-cases/tasks/add                 → { ok, task }
 *   POST /api/juscite-cases/tasks/toggle              → { ok, task }
 *   POST /api/juscite-cases/conflicts/check           → { ok, hits, created, unresolved }
 *   POST /api/juscite-cases/conflicts/resolve         → { ok, conflict }
 *   POST /api/juscite-cases/bind                      → { ok, link, case }
 *   POST /api/juscite-cases/unbind                    → { ok }
 *
 * @module @juscite/dsh-cases
 */

import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-cases'

/** The tool registry and the authenticated API channel are the two services this row needs. */
export const inject = ['tools', 'connection']

const CASE_STATUSES = ['立案中', '进行中', '待开庭', '已结案', '已归档']

/** Case types the panel and the tools agree on. */
const CASE_TYPES = ['民事', '刑事', '行政', '仲裁', '非诉']

const CASE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable case id, prefixed `case-`.' },
    title: { type: 'string', required: true, description: '案件名称.' },
    case_no: { type: 'string', required: true, description: '案号; empty when unknown.' },
    client_id: { type: 'string', required: true, description: '客户 id; empty when unset.' },
    client_name: { type: 'string', required: true, description: '客户名称; empty when unset.' },
    case_type: { type: 'string', required: true, description: '案件类型 (民事/刑事/行政/仲裁/非诉).' },
    stage: { type: 'string', required: true, description: '当前阶段 (一审/二审/执行/…).' },
    status: { type: 'string', required: true, description: `状态 (${CASE_STATUSES.join('/')}).` },
    summary: { type: 'string', required: true, description: '案件摘要; empty when unset.' },
    subtitle: { type: 'string', required: true, description: '案件副标题/描述 (旧 subtitle).' },
    party: { type: 'string', required: true, description: '委托人/当事人文案 (旧 party).' },
    owner: { type: 'string', required: true, description: '承办律师 (旧 owner).' },
    next_node: { type: 'string', required: true, description: '下一重要节点名称 (旧 next_node).' },
    next_node_sub: { type: 'string', required: true, description: '下一节点补充说明 (旧 next_node_sub).' },
    amount: { type: 'string', required: true, description: '标的额原文，可为「12.5万」等文本 (旧 amount).' },
    workspace_path: { type: 'string', required: true, description: '旧案卷目录绝对路径 (旧 workspace_path).' },
    suggest_next: { type: 'string', required: true, description: 'AI/人工下一步建议 (旧 suggest_next).' },
    legacy_meta_json: {
      type: 'object',
      required: true,
      additionalProperties: true,
      description: '迁移元数据对象（旧 type/status 原文、来源 profile 等）; 非迁移数据为空对象.',
    },
    legacy_id: { type: 'string', required: true, description: '旧库 id（如 AJ-…）; 空串表示非迁移数据.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
    updated_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}

const CLIENT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable client id, prefixed `client-`.' },
    name: { type: 'string', required: true, description: '客户名称.' },
    kind: { type: 'string', required: true, description: '客户类型 (个人/公司/企业/其他).' },
    contact: { type: 'string', required: true, description: '联系方式; empty when unset.' },
    aliases: {
      type: 'array',
      required: true,
      items: { type: 'string' },
      description: '客户别名列表（冲突检查/检索用）; 旧库 JSON 列.',
    },
    adverse_parties: {
      type: 'array',
      required: true,
      items: { type: 'string' },
      description: '对方当事人/关联公司列表（B 阶段冲突检查核心字段）; 旧库 JSON 列.',
    },
    phone: { type: 'string', required: true, description: '客户手机号/电话; empty when unset.' },
    since: { type: 'string', required: true, description: '委托起始时间原文 (旧 since); empty when unset.' },
    legacy_id: { type: 'string', required: true, description: '旧库 id（如 CL-…）; 空串表示非迁移数据.' },
    case_count: { type: 'integer', required: true, description: '该客户关联的案件数.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
    updated_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}

/** Result of deleting one case: the row is gone and its session links were released. */
const CASE_DELETE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', required: true },
    id: { type: 'string', required: true },
    title: { type: 'string', required: true, description: '被删除案件的名称.' },
    unlinked: { type: 'integer', required: true, description: '解除绑定的会话数.' },
  },
}

/** Result of deleting one client; refused while cases still reference it. */
const CLIENT_DELETE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', required: true },
    id: { type: 'string', required: true },
    name: { type: 'string', required: true, description: '被删除客户的名称.' },
  },
}

/** A case party (当事人), optionally linked to a client. */
const PARTY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable party id, prefixed `party-`.' },
    case_id: { type: 'string', required: true },
    name: { type: 'string', required: true, description: '当事人姓名/名称.' },
    role: { type: 'string', required: true, description: '角色 (委托人/对方当事人/第三人/代理人/当事人).' },
    client_id: { type: 'string', required: true, description: '关联客户 id; empty when unset.' },
    client_name: { type: 'string', required: true, description: '关联客户名称; empty when unset.' },
    legacy_id: { type: 'string', required: true, description: '旧库 id; empty when not migrated.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}

/** One case timeline node (阶段事件). */
const STAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable stage id, prefixed `stage-`.' },
    case_id: { type: 'string', required: true },
    name: { type: 'string', required: true, description: '阶段名称 (立案/开庭/宣判/…).' },
    event_date: { type: 'string', required: true, description: '日期文本 YYYY-MM-DD; empty when unset.' },
    status: { type: 'string', required: true, description: '状态: pending(未完成) / done(已完成).' },
    legacy_id: { type: 'string', required: true, description: '旧库 id; empty when not migrated.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}

/** One case note (笔记). */
const NOTE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable note id, prefixed `note-`.' },
    case_id: { type: 'string', required: true },
    topic: { type: 'string', required: true, description: '笔记主题.' },
    content: { type: 'string', required: true, description: '笔记正文; empty when unset.' },
    author: { type: 'string', required: true, description: '记录人; empty when unset.' },
    legacy_id: { type: 'string', required: true, description: '旧库 id; empty when not migrated.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}

/** One case task (任务/待办); `done` is the legacy 0|1 integer. */
const TASK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable task id, prefixed `task-`.' },
    case_id: { type: 'string', required: true },
    title: { type: 'string', required: true, description: '任务标题.' },
    due: { type: 'string', required: true, description: '截止日期文本 YYYY-MM-DD; empty when unset.' },
    done: { type: 'integer', required: true, description: '0 = 未完成, 1 = 已完成 (旧库 0/1 口径).' },
    source: { type: 'string', required: true, description: '来源: manual / ai.' },
    legacy_id: { type: 'string', required: true, description: '旧库 id; empty when not migrated.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}

/** One conflict-check hit (当事人 ↔ 客户匹配). */
const CONFLICT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable conflict id, prefixed `conflict-`.' },
    case_id: { type: 'string', required: true },
    party_id: { type: 'string', required: true, description: '命中的对方当事人 id.' },
    party_name: { type: 'string', required: true, description: '命中的对方当事人姓名（派生）.' },
    matched_client_id: { type: 'string', required: true, description: '命中的客户 id.' },
    matched_name: { type: 'string', required: true, description: '命中的客户名称（派生）.' },
    queried_name: { type: 'string', required: true, description: '检查时使用的当事人姓名.' },
    matched_as: { type: 'string', required: true, description: '命中字段: name / aliases / adverse_parties.' },
    status: { type: 'string', required: true, description: 'unresolved(待核查) / resolved(已核查).' },
    note: { type: 'string', required: true, description: '核查备注; empty when unset.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
    resolved_at: { type: 'string', required: true, description: 'ISO timestamp; empty while unresolved.' },
  },
}

/** One 证据目录 entry (G-②). */
const EVIDENCE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable evidence id, prefixed `evidence-`.' },
    case_id: { type: 'string', required: true },
    ordinal: { type: 'integer', required: true, description: '组内顺序（从 1 递增）.' },
    no: { type: 'string', required: true, description: '证据编号，如「证据一」或 1-1。' },
    title: { type: 'string', required: true, description: '证据名称.' },
    purpose: { type: 'string', required: true, description: '证明目的.' },
    source: { type: 'string', required: true, description: '来源/出处.' },
    pages: { type: 'string', required: true, description: '页数或页码范围.' },
    tags: { type: 'array', required: true, items: { type: 'string' }, description: '标签.' },
    file_path: { type: 'string', required: true, description: '案卷目录内相对路径; empty when unset.' },
    note: { type: 'string', required: true, description: '备注.' },
    created_at: { type: 'string', required: true },
    updated_at: { type: 'string', required: true },
  },
}

/** Risk picture of one case (G-⑧). */
const CASE_RISK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    case_id: { type: 'string', required: true },
    score: { type: 'integer', required: true, description: '0–100 风险分.' },
    level: { type: 'string', required: true, description: 'low / medium / high.' },
    findings: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          code: { type: 'string', required: true, description: '规则代号.' },
          label: { type: 'string', required: true, description: '中文标题.' },
          weight: { type: 'integer', required: true, description: '该条权重.' },
          detail: { type: 'string', required: true, description: '补充说明.' },
        },
      },
    },
    suggestions: { type: 'array', required: true, items: { type: 'string' }, description: '下一步建议.' },
  },
}

/** Aggregate returned by `caseDetail` / `case_detail` / `GET /cases/detail`. */
const CASE_DETAIL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    case: CASE_SCHEMA,
    parties: { type: 'array', required: true, items: PARTY_SCHEMA },
    stages: { type: 'array', required: true, items: STAGE_SCHEMA },
    notes: { type: 'array', required: true, items: NOTE_SCHEMA },
    tasks: { type: 'array', required: true, items: TASK_SCHEMA },
    conflicts: { type: 'array', required: true, items: CONFLICT_SCHEMA },
    evidence: { type: 'array', required: true, items: EVIDENCE_SCHEMA },
    risk: CASE_RISK_SCHEMA,
  },
}

/** Render a case row as one model-facing line that keeps the id visible. */
function caseLine(caseRow) {
  const no = caseRow.case_no ? ` · ${caseRow.case_no}` : ''
  const client = caseRow.client_name ? ` · 客户 ${caseRow.client_name}` : ''
  return `- ${caseRow.title}${no}${client} · ${caseRow.status} · id=${caseRow.id}`
}

/** Render a client row as one model-facing line that keeps the id visible. */
function clientLine(clientRow) {
  const kind = clientRow.kind ? ` · ${clientRow.kind}` : ''
  const contact = clientRow.contact ? ` · ${clientRow.contact}` : ''
  return `- ${clientRow.name}${kind}${contact} · 案件 ${clientRow.case_count} · id=${clientRow.id}`
}

function nowIso() {
  return new Date().toISOString()
}

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function str(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback
}

/** Parse a JSON-array text column into an array of non-empty strings. */
function parseJsonArray(value) {
  const entries = Array.isArray(value)
    ? value
    : (() => {
      const text = typeof value === 'string' ? value.trim() : ''
      if (text === '') return []
      try {
        const parsed = JSON.parse(text)
        return Array.isArray(parsed) ? parsed : []
      } catch {
        return []
      }
    })()
  return entries.map((entry) => str(entry)).filter((entry) => entry !== '')
}

/** Parse a JSON-object text column into a plain object (never null). */
function parseJsonObject(value) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return {}
  try {
    const parsed = JSON.parse(text)
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch {}
  return {}
}

/**
 * Serialise an aliases-like value for its JSON text column. Accepts an array,
 * a JSON-array string (what the HTTP payloads carry after migration), or a
 * plain comma/newline separated string; broken input becomes `[]`.
 */
function toJsonArrayText(value) {
  if (Array.isArray(value)) {
    return JSON.stringify(value.map((entry) => str(entry)).filter((entry) => entry !== ''))
  }
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return '[]'
  try {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) {
      return JSON.stringify(parsed.map((entry) => str(entry)).filter((entry) => entry !== ''))
    }
  } catch {}
  const parts = text.split(/[,，\n]/).map((entry) => entry.trim()).filter((entry) => entry !== '')
  return JSON.stringify(parts)
}

/** Serialise a legacy-metadata object (or its JSON string form) for storage. */
function toJsonObjectText(value) {
  if (value === undefined || value === null) return '{}'
  if (typeof value === 'object' && !Array.isArray(value)) return JSON.stringify(value)
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return '{}'
  try {
    const parsed = JSON.parse(text)
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return JSON.stringify(parsed)
    }
  } catch {}
  throw new Error('legacy_meta_json 必须是 JSON 对象')
}

/** Empty legacy ids mean "not migrated" and live in the column as NULL. */
function normalizeLegacyId(value) {
  const legacyId = str(value)
  return legacyId === '' ? null : legacyId
}

/**
 * Refuse a `legacy_id` already claimed by another row of the same table.
 * @param {DatabaseSync} db - open database handle.
 * @param {'cases' | 'clients'} table - target table (internal constant).
 * @param {string} legacyId - non-empty legacy id to claim.
 * @param {string} label - Chinese noun used in the error message.
 * @param {string} [selfId] - row being updated, excluded from the check.
 */
function assertLegacyIdFree(db, table, legacyId, label, selfId = '') {
  const row = selfId === ''
    ? db.prepare(`SELECT id FROM ${table} WHERE legacy_id = ?`).get(legacyId)
    : db.prepare(`SELECT id FROM ${table} WHERE legacy_id = ? AND id <> ?`).get(legacyId, selfId)
  if (row !== undefined) {
    throw new Error(`${label} legacy_id 已被占用: ${legacyId}（现有 id=${row.id}）`)
  }
}

/** Roles the party panel/tools offer; the store itself stays free-text. */
const PARTY_ROLES = ['委托人', '当事人', '对方当事人', '第三人', '代理人']

/** Child tables removed together with their case (phase-B delete cascade). */
const CASE_CHILD_TABLES = ['conflict_checks', 'evidence', 'case_tasks', 'case_notes', 'case_stage_events', 'case_parties']

/** Normalise one conflict-check term: case-insensitive and whitespace-insensitive. */
function matchKey(value) {
  return str(value).toLowerCase().replace(/\s+/g, '')
}

/**
 * Conflict name comparison (legacy `checkConflict` semantics): equal after
 * normalisation, or — when the party name has at least two characters —
 * containment in either direction.
 * @param {string} partyKey - normalised 对方当事人 name.
 * @param {string} candidateKey - normalised client name / alias / adverse party.
 */
function matchKeyHit(partyKey, candidateKey) {
  if (partyKey === '' || candidateKey === '') return false
  if (partyKey === candidateKey) return true
  if (partyKey.length < 2) return false
  return candidateKey.includes(partyKey) || partyKey.includes(candidateKey)
}

/** Resolve the database directory, honouring an explicit config or the DSH home. */
function resolveDataDir(config) {
  if (typeof config?.dataDir === 'string' && config.dataDir.trim() !== '') return config.dataDir
  if (typeof process.env.JUSCITE_CASES_DIR === 'string' && process.env.JUSCITE_CASES_DIR !== '') {
    return process.env.JUSCITE_CASES_DIR
  }
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'data', 'juscite-cases')
}

/**
 * Columns added after the P1/A schemas were first shipped. They align the new
 * store with the legacy Juscite `case` / `client` tables (see
 * `docs/FULL-PORT-LEGACY.md` §4.5) so the phase-F migration can land rows
 * without a second schema round-trip.
 */
const CASE_LEGACY_COLUMNS = [
  ['subtitle', "TEXT NOT NULL DEFAULT ''"],
  ['party', "TEXT NOT NULL DEFAULT ''"],
  ['owner', "TEXT NOT NULL DEFAULT ''"],
  ['next_node', "TEXT NOT NULL DEFAULT ''"],
  ['next_node_sub', "TEXT NOT NULL DEFAULT ''"],
  ['amount', "TEXT NOT NULL DEFAULT ''"],
  ['workspace_path', "TEXT NOT NULL DEFAULT ''"],
  ['suggest_next', "TEXT NOT NULL DEFAULT ''"],
  ['legacy_meta_json', "TEXT NOT NULL DEFAULT '{}'"],
  ['legacy_id', 'TEXT'],
]

const CLIENT_LEGACY_COLUMNS = [
  ['aliases', "TEXT NOT NULL DEFAULT '[]'"],
  ['adverse_parties', "TEXT NOT NULL DEFAULT '[]'"],
  ['phone', "TEXT NOT NULL DEFAULT ''"],
  ['since', "TEXT NOT NULL DEFAULT ''"],
  ['legacy_id', 'TEXT'],
]

/**
 * Upgrade an existing database in place: add every missing phase-A+ column and
 * (re)create the partial unique indexes over `legacy_id`. Idempotent, so it runs
 * on every open; a fresh database already has all columns and only pays the
 * `PRAGMA table_info` probes.
 * @param {DatabaseSync} db - open database handle.
 */
export function migrateCaseDatabase(db) {
  const addMissing = (table, columns) => {
    const present = new Set(
      db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map((row) => row.name),
    )
    for (const [column, definition] of columns) {
      if (present.has(column)) continue
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
    }
  }
  addMissing('cases', CASE_LEGACY_COLUMNS)
  addMissing('clients', CLIENT_LEGACY_COLUMNS)
  // Empty legacy ids are stored as NULL, so plain unique partial indexes are
  // enough to keep migrated rows addressable across repeated import batches.
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cases_legacy_id
      ON cases(legacy_id) WHERE legacy_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_legacy_id
      ON clients(legacy_id) WHERE legacy_id IS NOT NULL;
  `)
}

/**
 * Open (or create) the case database, its schema, and the phase-A+ migration.
 * @param {string} dir - Directory holding `cases.db`.
 * @returns {DatabaseSync} the open database handle.
 */
export function openCaseDatabase(dir) {
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, 'cases.db'))
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(`
    CREATE TABLE IF NOT EXISTS clients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      aliases TEXT NOT NULL DEFAULT '[]',
      adverse_parties TEXT NOT NULL DEFAULT '[]',
      phone TEXT NOT NULL DEFAULT '',
      since TEXT NOT NULL DEFAULT '',
      legacy_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cases (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      case_no TEXT NOT NULL DEFAULT '',
      client_id TEXT NOT NULL DEFAULT '',
      case_type TEXT NOT NULL DEFAULT '',
      stage TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '进行中',
      summary TEXT NOT NULL DEFAULT '',
      subtitle TEXT NOT NULL DEFAULT '',
      party TEXT NOT NULL DEFAULT '',
      owner TEXT NOT NULL DEFAULT '',
      next_node TEXT NOT NULL DEFAULT '',
      next_node_sub TEXT NOT NULL DEFAULT '',
      amount TEXT NOT NULL DEFAULT '',
      workspace_path TEXT NOT NULL DEFAULT '',
      suggest_next TEXT NOT NULL DEFAULT '',
      legacy_meta_json TEXT NOT NULL DEFAULT '{}',
      legacy_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS case_session_links (
      session_id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS case_parties (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT '',
      client_id TEXT NOT NULL DEFAULT '',
      legacy_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS case_stage_events (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      name TEXT NOT NULL,
      event_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      legacy_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS case_notes (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      topic TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT '',
      legacy_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS case_tasks (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      title TEXT NOT NULL,
      due TEXT NOT NULL DEFAULT '',
      done INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual',
      legacy_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conflict_checks (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      party_id TEXT NOT NULL DEFAULT '',
      matched_client_id TEXT NOT NULL,
      queried_name TEXT NOT NULL,
      matched_as TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'unresolved',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      resolved_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS evidence (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL DEFAULT 0,
      no TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      pages TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      file_path TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      legacy_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cases_client ON cases(client_id);
    CREATE INDEX IF NOT EXISTS idx_links_case ON case_session_links(case_id);
    CREATE INDEX IF NOT EXISTS idx_case_parties_case ON case_parties(case_id);
    CREATE INDEX IF NOT EXISTS idx_case_stage_events_case ON case_stage_events(case_id);
    CREATE INDEX IF NOT EXISTS idx_case_notes_case ON case_notes(case_id);
    CREATE INDEX IF NOT EXISTS idx_case_tasks_case ON case_tasks(case_id);
    CREATE INDEX IF NOT EXISTS idx_evidence_case ON evidence(case_id, ordinal);
    CREATE INDEX IF NOT EXISTS idx_conflict_checks_case ON conflict_checks(case_id);
    CREATE INDEX IF NOT EXISTS idx_conflict_checks_party ON conflict_checks(party_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_case_parties_legacy_id
      ON case_parties(legacy_id) WHERE legacy_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_case_stage_events_legacy_id
      ON case_stage_events(legacy_id) WHERE legacy_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_case_notes_legacy_id
      ON case_notes(legacy_id) WHERE legacy_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_case_tasks_legacy_id
      ON case_tasks(legacy_id) WHERE legacy_id IS NOT NULL;
  `)
  migrateCaseDatabase(db)
  return db
}

/**
 * Build the case service over one open database.
 * @param {DatabaseSync} db - database handle from {@link openCaseDatabase}.
 */
export function createCaseService(db) {
  const caseSelect = `
    SELECT c.id, c.title, c.case_no, c.client_id, c.case_type, c.stage, c.status,
           c.summary, c.subtitle, c.party, c.owner, c.next_node, c.next_node_sub,
           c.amount, c.workspace_path, c.suggest_next, c.legacy_meta_json, c.legacy_id,
           c.created_at, c.updated_at,
           COALESCE(cl.name, '') AS client_name
      FROM cases c
      LEFT JOIN clients cl ON cl.id = c.client_id
  `
  const clientSelect = `
    SELECT cl.id, cl.name, cl.kind, cl.contact, cl.aliases, cl.adverse_parties,
           cl.phone, cl.since, cl.legacy_id, cl.created_at, cl.updated_at,
           (SELECT COUNT(*) FROM cases c WHERE c.client_id = cl.id) AS case_count
      FROM clients cl
  `
  const toCase = (row) => row === undefined ? undefined : {
    id: row.id,
    title: row.title,
    case_no: row.case_no ?? '',
    client_id: row.client_id ?? '',
    client_name: row.client_name ?? '',
    case_type: row.case_type ?? '',
    stage: row.stage ?? '',
    status: row.status ?? '',
    summary: row.summary ?? '',
    subtitle: row.subtitle ?? '',
    party: row.party ?? '',
    owner: row.owner ?? '',
    next_node: row.next_node ?? '',
    next_node_sub: row.next_node_sub ?? '',
    amount: row.amount ?? '',
    workspace_path: row.workspace_path ?? '',
    suggest_next: row.suggest_next ?? '',
    legacy_meta_json: parseJsonObject(row.legacy_meta_json),
    legacy_id: row.legacy_id ?? '',
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
  const toClient = (row) => row === undefined ? undefined : {
    id: row.id,
    name: row.name,
    kind: row.kind ?? '',
    contact: row.contact ?? '',
    aliases: parseJsonArray(row.aliases),
    adverse_parties: parseJsonArray(row.adverse_parties),
    phone: row.phone ?? '',
    since: row.since ?? '',
    legacy_id: row.legacy_id ?? '',
    case_count: Number(row.case_count ?? 0),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }

  const partySelect = `
    SELECT p.id, p.case_id, p.name, p.role, p.client_id,
           COALESCE(cl.name, '') AS client_name, p.legacy_id, p.created_at
      FROM case_parties p
      LEFT JOIN clients cl ON cl.id = p.client_id
  `
  const stageSelect = `
    SELECT id, case_id, name, event_date, status, legacy_id, created_at
      FROM case_stage_events
  `
  const noteSelect = `
    SELECT id, case_id, topic, content, author, legacy_id, created_at
      FROM case_notes
  `
  const taskSelect = `
    SELECT id, case_id, title, due, done, source, legacy_id, created_at
      FROM case_tasks
  `
  const conflictSelect = `
    SELECT k.id, k.case_id, k.party_id, COALESCE(p.name, '') AS party_name,
           k.matched_client_id, COALESCE(cl.name, '') AS matched_name,
           k.queried_name, k.matched_as, k.status, k.note, k.created_at, k.resolved_at
      FROM conflict_checks k
      LEFT JOIN case_parties p ON p.id = k.party_id
      LEFT JOIN clients cl ON cl.id = k.matched_client_id
  `
  const toParty = (row) => row === undefined ? undefined : {
    id: row.id,
    case_id: row.case_id,
    name: row.name,
    role: row.role ?? '',
    client_id: row.client_id ?? '',
    client_name: row.client_name ?? '',
    legacy_id: row.legacy_id ?? '',
    created_at: row.created_at,
  }
  const toStage = (row) => row === undefined ? undefined : {
    id: row.id,
    case_id: row.case_id,
    name: row.name,
    event_date: row.event_date ?? '',
    status: row.status ?? 'pending',
    legacy_id: row.legacy_id ?? '',
    created_at: row.created_at,
  }
  const toNote = (row) => row === undefined ? undefined : {
    id: row.id,
    case_id: row.case_id,
    topic: row.topic,
    content: row.content ?? '',
    author: row.author ?? '',
    legacy_id: row.legacy_id ?? '',
    created_at: row.created_at,
  }
  const evidenceSelect = `
    SELECT id, case_id, ordinal, no, title, purpose, source, pages, tags, file_path, note,
           created_at, updated_at
      FROM evidence
  `
  const toEvidence = (row) => row === undefined ? undefined : {
    id: row.id,
    case_id: row.case_id,
    ordinal: Number(row.ordinal ?? 0),
    no: row.no ?? '',
    title: row.title,
    purpose: row.purpose ?? '',
    source: row.source ?? '',
    pages: row.pages ?? '',
    tags: parseJsonArray(row.tags),
    file_path: row.file_path ?? '',
    note: row.note ?? '',
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
  const toTask = (row) => row === undefined ? undefined : {
    id: row.id,
    case_id: row.case_id,
    title: row.title,
    due: row.due ?? '',
    done: Number(row.done ?? 0),
    source: row.source ?? 'manual',
    legacy_id: row.legacy_id ?? '',
    created_at: row.created_at,
  }
  const toConflict = (row) => row === undefined ? undefined : {
    id: row.id,
    case_id: row.case_id,
    party_id: row.party_id,
    party_name: row.party_name ?? '',
    matched_client_id: row.matched_client_id,
    matched_name: row.matched_name ?? '',
    queried_name: row.queried_name,
    matched_as: row.matched_as,
    status: row.status ?? 'unresolved',
    note: row.note ?? '',
    created_at: row.created_at,
    resolved_at: row.resolved_at ?? '',
  }

  /** Read the case or throw the shared Chinese "案件不存在" error. */
  const requireCase = (id) => {
    const caseId = str(id)
    if (caseId === '') throw new Error('缺少案件 id')
    const caseRow = toCase(db.prepare(`${caseSelect} WHERE c.id = ?`).get(caseId))
    if (caseRow === undefined) throw new Error(`案件不存在: ${caseId}`)
    return caseRow
  }
  const getPartyRow = (id) => toParty(db.prepare(`${partySelect} WHERE p.id = ?`).get(str(id)))
  const getStageRow = (id) => toStage(db.prepare(`${stageSelect} WHERE id = ?`).get(str(id)))
  const getNoteRow = (id) => toNote(db.prepare(`${noteSelect} WHERE id = ?`).get(str(id)))
  const getTaskRow = (id) => toTask(db.prepare(`${taskSelect} WHERE id = ?`).get(str(id)))
  const getEvidenceRow = (id) => toEvidence(db.prepare(`${evidenceSelect} WHERE id = ?`).get(str(id)))
  const getConflictRow = (id) => toConflict(db.prepare(`${conflictSelect} WHERE k.id = ?`).get(str(id)))

  return {
    /**
     * List cases, newest first.
     * @param {{ query?: string, status?: string, limit?: number }} [input]
     * @returns {Array<object>} matching cases.
     */
    listCases(input = {}) {
      const limit = Math.min(Math.max(Number(input.limit) || 50, 1), 200)
      const clauses = []
      const params = []
      const query = str(input.query)
      if (query !== '') {
        clauses.push('(c.title LIKE ? OR c.case_no LIKE ? OR cl.name LIKE ?)')
        const like = `%${query}%`
        params.push(like, like, like)
      }
      if (str(input.status) !== '') {
        clauses.push('c.status = ?')
        params.push(str(input.status))
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
      const rows = db.prepare(`${caseSelect} ${where} ORDER BY c.updated_at DESC LIMIT ?`).all(...params, limit)
      return rows.map(toCase)
    },

    /**
     * Read one case by id.
     * @param {string} id - case id.
     */
    getCase(id) {
      return toCase(db.prepare(`${caseSelect} WHERE c.id = ?`).get(str(id)))
    },

    /**
     * List clients, newest first, each with its `case_count`.
     * @param {{ query?: string, limit?: number }} [input] - optional fuzzy filter and cap.
     * @returns {Array<object>} matching clients.
     */
    listClients(input = {}) {
      const clauses = []
      const params = []
      const query = str(input.query)
      if (query !== '') {
        clauses.push('(cl.name LIKE ? OR cl.contact LIKE ?)')
        const like = `%${query}%`
        params.push(like, like)
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
      const limit = Number(input.limit)
      const capped = Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 500) : null
      const rows = capped === null
        ? db.prepare(`${clientSelect} ${where} ORDER BY cl.updated_at DESC`).all(...params)
        : db.prepare(`${clientSelect} ${where} ORDER BY cl.updated_at DESC LIMIT ?`).all(...params, capped)
      return rows.map(toClient)
    },

    /**
     * Read one client by id, with its `case_count`.
     * @param {string} id - client id.
     */
    getClient(id) {
      return toClient(db.prepare(`${clientSelect} WHERE cl.id = ?`).get(str(id)))
    },

    /**
     * Create a client, or reuse the existing client with the same name.
     * @param {{ name: string, kind?: string, contact?: string,
     *   aliases?: string[] | string, adverse_parties?: string[] | string,
     *   phone?: string, since?: string, legacy_id?: string }} input
     */
    createClient(input) {
      const clientName = str(input?.name)
      if (clientName === '') throw new Error('客户名称不能为空')
      const existing = db.prepare('SELECT id FROM clients WHERE name = ?').get(clientName)
      if (existing !== undefined) return this.getClient(existing.id)
      const legacyId = normalizeLegacyId(input?.legacy_id)
      if (legacyId !== null) assertLegacyIdFree(db, 'clients', legacyId, '客户')
      const timestamp = nowIso()
      const id = newId('client')
      db.prepare(`INSERT INTO clients
        (id, name, kind, contact, aliases, adverse_parties, phone, since, legacy_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        id, clientName, str(input?.kind), str(input?.contact),
        toJsonArrayText(input?.aliases), toJsonArrayText(input?.adverse_parties),
        str(input?.phone), str(input?.since), legacyId, timestamp, timestamp,
      )
      return this.getClient(id)
    },

    /** P1 compatibility alias for {@link createCaseService}'s `createClient`. */
    ensureClient(input) {
      return this.createClient(input)
    },

    /**
     * Update one client; only `name` / `kind` / `contact` / `aliases` /
     * `adverse_parties` / `phone` / `since` / `legacy_id` are writable.
     * @param {string} id - client id.
     * @param {{ name?: string, kind?: string, contact?: string,
     *   aliases?: string[] | string, adverse_parties?: string[] | string,
     *   phone?: string, since?: string, legacy_id?: string }} [patch]
     */
    updateClient(id, patchIn = {}) {
      const clientId = str(id)
      if (clientId === '') throw new Error('缺少客户 id')
      const patch = patchIn ?? {}
      if (db.prepare('SELECT id FROM clients WHERE id = ?').get(clientId) === undefined) {
        throw new Error(`客户不存在: ${clientId}`)
      }
      const fields = []
      const params = []
      if (patch.name !== undefined) {
        const clientName = str(patch.name)
        if (clientName === '') throw new Error('客户名称不能为空')
        const duplicate = db.prepare('SELECT id FROM clients WHERE name = ? AND id <> ?').get(clientName, clientId)
        if (duplicate !== undefined) throw new Error(`客户名称已存在: ${clientName}`)
        fields.push('name = ?')
        params.push(clientName)
      }
      if (patch.kind !== undefined) {
        fields.push('kind = ?')
        params.push(str(patch.kind))
      }
      if (patch.contact !== undefined) {
        fields.push('contact = ?')
        params.push(str(patch.contact))
      }
      if (patch.aliases !== undefined) {
        fields.push('aliases = ?')
        params.push(toJsonArrayText(patch.aliases))
      }
      if (patch.adverse_parties !== undefined) {
        fields.push('adverse_parties = ?')
        params.push(toJsonArrayText(patch.adverse_parties))
      }
      if (patch.phone !== undefined) {
        fields.push('phone = ?')
        params.push(str(patch.phone))
      }
      if (patch.since !== undefined) {
        fields.push('since = ?')
        params.push(str(patch.since))
      }
      if (patch.legacy_id !== undefined) {
        const legacyId = normalizeLegacyId(patch.legacy_id)
        if (legacyId !== null) assertLegacyIdFree(db, 'clients', legacyId, '客户', clientId)
        fields.push('legacy_id = ?')
        params.push(legacyId)
      }
      if (fields.length === 0) return this.getClient(clientId)
      fields.push('updated_at = ?')
      params.push(nowIso(), clientId)
      db.prepare(`UPDATE clients SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      return this.getClient(clientId)
    },

    /**
     * Delete one client. Refused while any case still references it.
     * @param {string} id - client id.
     */
    deleteClient(id) {
      const clientId = str(id)
      if (clientId === '') throw new Error('缺少客户 id')
      const existing = db.prepare('SELECT id, name FROM clients WHERE id = ?').get(clientId)
      if (existing === undefined) throw new Error(`客户不存在: ${clientId}`)
      const used = db.prepare('SELECT COUNT(*) AS n FROM cases WHERE client_id = ?').get(clientId).n
      if (used > 0) throw new Error(`客户「${existing.name}」被 ${used} 个案件引用，无法删除`)
      db.prepare('DELETE FROM clients WHERE id = ?').run(clientId)
      return { ok: true, id: clientId, name: existing.name }
    },

    /**
     * Create a case.
     * @param {{ title: string, case_no?: string, case_type?: string, stage?: string,
     *   status?: string, summary?: string, client_id?: string, client_name?: string,
     *   subtitle?: string, party?: string, owner?: string, next_node?: string,
     *   next_node_sub?: string, amount?: string, workspace_path?: string,
     *   suggest_next?: string, legacy_meta_json?: object | string,
     *   legacy_id?: string }} input
     */
    createCase(input) {
      const title = str(input?.title)
      if (title === '') throw new Error('案件名称不能为空')
      let clientId = str(input.client_id)
      if (clientId === '' && str(input.client_name) !== '') {
        clientId = this.ensureClient({ name: input.client_name }).id
      }
      const legacyId = normalizeLegacyId(input.legacy_id)
      if (legacyId !== null) assertLegacyIdFree(db, 'cases', legacyId, '案件')
      const timestamp = nowIso()
      const caseRow = {
        id: newId('case'),
        title,
        case_no: str(input.case_no),
        client_id: clientId,
        case_type: str(input.case_type) || CASE_TYPES[0],
        stage: str(input.stage) || '一审',
        status: str(input.status) || '进行中',
        summary: str(input.summary),
        subtitle: str(input.subtitle),
        party: str(input.party),
        owner: str(input.owner),
        next_node: str(input.next_node),
        next_node_sub: str(input.next_node_sub),
        amount: str(input.amount),
        workspace_path: str(input.workspace_path),
        suggest_next: str(input.suggest_next),
        legacy_meta_json: toJsonObjectText(input.legacy_meta_json),
        legacy_id: legacyId,
        created_at: timestamp,
        updated_at: timestamp,
      }
      db.prepare(`INSERT INTO cases
        (id, title, case_no, client_id, case_type, stage, status, summary,
         subtitle, party, owner, next_node, next_node_sub, amount, workspace_path,
         suggest_next, legacy_meta_json, legacy_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        caseRow.id, caseRow.title, caseRow.case_no, caseRow.client_id, caseRow.case_type,
        caseRow.stage, caseRow.status, caseRow.summary, caseRow.subtitle, caseRow.party,
        caseRow.owner, caseRow.next_node, caseRow.next_node_sub, caseRow.amount,
        caseRow.workspace_path, caseRow.suggest_next, caseRow.legacy_meta_json,
        caseRow.legacy_id, caseRow.created_at, caseRow.updated_at,
      )
      return this.getCase(caseRow.id)
    },

    /**
     * Update one case. Writable: `title` / `case_no` / `client_id` / `case_type`
     * / `stage` / `status` / `summary` plus the phase-A+ legacy-alignment fields
     * (`subtitle` / `party` / `owner` / `next_node` / `next_node_sub` / `amount`
     * / `workspace_path` / `suggest_next` / `legacy_meta_json` / `legacy_id`).
     * `updated_at` refreshes itself.
     * @param {string} id - case id.
     * @param {object} [patchIn] - partial case fields.
     */
    updateCase(id, patchIn = {}) {
      const caseId = str(id)
      if (caseId === '') throw new Error('缺少案件 id')
      const patch = patchIn ?? {}
      if (this.getCase(caseId) === undefined) throw new Error(`案件不存在: ${caseId}`)
      const fields = []
      const params = []
      if (patch.title !== undefined) {
        const title = str(patch.title)
        if (title === '') throw new Error('案件名称不能为空')
        fields.push('title = ?')
        params.push(title)
      }
      if (patch.case_no !== undefined) {
        fields.push('case_no = ?')
        params.push(str(patch.case_no))
      }
      if (patch.client_id !== undefined) {
        const clientId = str(patch.client_id)
        if (clientId !== '' && db.prepare('SELECT id FROM clients WHERE id = ?').get(clientId) === undefined) {
          throw new Error(`客户不存在: ${clientId}`)
        }
        fields.push('client_id = ?')
        params.push(clientId)
      }
      for (const column of [
        'case_type', 'stage', 'status', 'summary',
        'subtitle', 'party', 'owner', 'next_node', 'next_node_sub',
        'amount', 'workspace_path', 'suggest_next',
      ]) {
        if (patch[column] !== undefined) {
          fields.push(`${column} = ?`)
          params.push(str(patch[column]))
        }
      }
      if (patch.legacy_meta_json !== undefined) {
        fields.push('legacy_meta_json = ?')
        params.push(toJsonObjectText(patch.legacy_meta_json))
      }
      if (patch.legacy_id !== undefined) {
        const legacyId = normalizeLegacyId(patch.legacy_id)
        if (legacyId !== null) assertLegacyIdFree(db, 'cases', legacyId, '案件', caseId)
        fields.push('legacy_id = ?')
        params.push(legacyId)
      }
      if (fields.length === 0) return this.getCase(caseId)
      fields.push('updated_at = ?')
      params.push(nowIso(), caseId)
      db.prepare(`UPDATE cases SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      return this.getCase(caseId)
    },

    /**
     * Delete one case and cascade-delete every child row: session links, parties,
     * stage events, notes, tasks and conflict checks (single transaction).
     * @param {string} id - case id.
     */
    deleteCase(id) {
      const caseId = str(id)
      if (caseId === '') throw new Error('缺少案件 id')
      const existing = this.getCase(caseId)
      if (existing === undefined) throw new Error(`案件不存在: ${caseId}`)
      db.exec('BEGIN')
      let unlinked = 0
      try {
        unlinked = Number(db.prepare('DELETE FROM case_session_links WHERE case_id = ?').run(caseId).changes ?? 0)
        for (const table of CASE_CHILD_TABLES) {
          db.prepare(`DELETE FROM ${table} WHERE case_id = ?`).run(caseId)
        }
        db.prepare('DELETE FROM cases WHERE id = ?').run(caseId)
        db.exec('COMMIT')
      } catch (error) {
        try { db.exec('ROLLBACK') } catch {}
        throw error
      }
      return { ok: true, id: caseId, title: existing.title, unlinked }
    },

    /* --------------------------------------------------------- B: 当事人 ---- */

    /**
     * List the parties (当事人) of one case, oldest first; each row carries the
     * linked client name when `client_id` is set.
     * @param {string} caseId - case id.
     */
    listParties(caseId) {
      return db.prepare(`${partySelect} WHERE p.case_id = ? ORDER BY p.created_at ASC`)
        .all(str(caseId)).map(toParty)
    },

    /**
     * Add one party (当事人) to a case.
     * @param {string} caseId - case id.
     * @param {{ name: string, role?: string, clientId?: string, client_id?: string,
     *   legacy_id?: string }} input
     */
    addParty(caseId, input = {}) {
      const caseRow = requireCase(caseId)
      const name = str(input?.name)
      if (name === '') throw new Error('当事人姓名不能为空')
      const clientId = str(input?.clientId ?? input?.client_id)
      if (clientId !== '' && db.prepare('SELECT id FROM clients WHERE id = ?').get(clientId) === undefined) {
        throw new Error(`客户不存在: ${clientId}`)
      }
      const legacyId = normalizeLegacyId(input?.legacy_id)
      if (legacyId !== null) assertLegacyIdFree(db, 'case_parties', legacyId, '当事人')
      const id = newId('party')
      db.prepare(`INSERT INTO case_parties (id, case_id, name, role, client_id, legacy_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
        id, caseRow.id, name, str(input?.role) || '当事人', clientId, legacyId, nowIso(),
      )
      return getPartyRow(id)
    },

    /**
     * Delete one party; its conflict-check rows are removed with it.
     * @param {string} id - party id.
     */
    deleteParty(id) {
      const partyId = str(id)
      if (partyId === '') throw new Error('缺少当事人 id')
      if (db.prepare('SELECT id FROM case_parties WHERE id = ?').get(partyId) === undefined) {
        throw new Error(`当事人不存在: ${partyId}`)
      }
      db.exec('BEGIN')
      try {
        db.prepare('DELETE FROM conflict_checks WHERE party_id = ?').run(partyId)
        db.prepare('DELETE FROM case_parties WHERE id = ?').run(partyId)
        db.exec('COMMIT')
      } catch (error) {
        try { db.exec('ROLLBACK') } catch {}
        throw error
      }
      return { ok: true, id: partyId }
    },

    /* ----------------------------------------------------------- B: 阶段 ---- */

    /**
     * List the stage events (阶段) of one case as a timeline, oldest first.
     * @param {string} caseId - case id.
     */
    listStages(caseId) {
      return db.prepare(`${stageSelect} WHERE case_id = ? ORDER BY event_date ASC, created_at ASC`)
        .all(str(caseId)).map(toStage)
    },

    /**
     * Append one stage event; `eventDate` is the camelCase HTTP/tool spelling and
     * `event_date` is accepted for the model-facing tool parameters.
     * @param {string} caseId - case id.
     * @param {{ name: string, eventDate?: string, event_date?: string, legacy_id?: string }} input
     */
    addStage(caseId, input = {}) {
      const caseRow = requireCase(caseId)
      const name = str(input?.name)
      if (name === '') throw new Error('阶段名称不能为空')
      const legacyId = normalizeLegacyId(input?.legacy_id)
      if (legacyId !== null) assertLegacyIdFree(db, 'case_stage_events', legacyId, '阶段')
      const id = newId('stage')
      db.prepare(`INSERT INTO case_stage_events
        (id, case_id, name, event_date, status, legacy_id, created_at)
        VALUES (?, ?, ?, ?, 'pending', ?, ?)`).run(
        id, caseRow.id, name, str(input?.eventDate ?? input?.event_date), legacyId, nowIso(),
      )
      return getStageRow(id)
    },

    /**
     * Flip one stage between `pending` and `done`.
     * @param {string} id - stage id.
     */
    toggleStage(id) {
      const stageId = str(id)
      if (stageId === '') throw new Error('缺少阶段 id')
      const existing = getStageRow(stageId)
      if (existing === undefined) throw new Error(`阶段不存在: ${stageId}`)
      db.prepare('UPDATE case_stage_events SET status = ? WHERE id = ?')
        .run(existing.status === 'done' ? 'pending' : 'done', stageId)
      return getStageRow(stageId)
    },

    /* ----------------------------------------------------------- B: 笔记 ---- */

    /**
     * List the notes (笔记) of one case, newest first.
     * @param {string} caseId - case id.
     */
    listNotes(caseId) {
      return db.prepare(`${noteSelect} WHERE case_id = ? ORDER BY created_at DESC`)
        .all(str(caseId)).map(toNote)
    },

    /**
     * Add one note to a case.
     * @param {string} caseId - case id.
     * @param {{ topic: string, content?: string, author?: string, legacy_id?: string }} input
     */
    addNote(caseId, input = {}) {
      const caseRow = requireCase(caseId)
      const topic = str(input?.topic)
      if (topic === '') throw new Error('笔记主题不能为空')
      const legacyId = normalizeLegacyId(input?.legacy_id)
      if (legacyId !== null) assertLegacyIdFree(db, 'case_notes', legacyId, '笔记')
      const id = newId('note')
      db.prepare(`INSERT INTO case_notes (id, case_id, topic, content, author, legacy_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
        id, caseRow.id, topic, str(input?.content), str(input?.author), legacyId, nowIso(),
      )
      return getNoteRow(id)
    },

    /* ----------------------------------------------------------- B: 任务 ---- */

    /**
     * List the tasks (任务) of one case: unfinished first, then by creation.
     * @param {string} caseId - case id.
     */
    listTasks(caseId) {
      return db.prepare(`${taskSelect} WHERE case_id = ? ORDER BY done ASC, created_at ASC`)
        .all(str(caseId)).map(toTask)
    },

    /**
     * Add one task to a case; `done` starts at the legacy integer 0.
     * @param {string} caseId - case id.
     * @param {{ title: string, due?: string, source?: string, legacy_id?: string }} input
     */
    addTask(caseId, input = {}) {
      const caseRow = requireCase(caseId)
      const title = str(input?.title)
      if (title === '') throw new Error('任务标题不能为空')
      const legacyId = normalizeLegacyId(input?.legacy_id)
      if (legacyId !== null) assertLegacyIdFree(db, 'case_tasks', legacyId, '任务')
      const id = newId('task')
      db.prepare(`INSERT INTO case_tasks (id, case_id, title, due, done, source, legacy_id, created_at)
        VALUES (?, ?, ?, ?, 0, ?, ?, ?)`).run(
        id, caseRow.id, title, str(input?.due), str(input?.source) || 'manual', legacyId, nowIso(),
      )
      return getTaskRow(id)
    },

    /**
     * Flip one task between the legacy `done` integers 0 and 1.
     * @param {string} id - task id.
     */
    toggleTask(id) {
      const taskId = str(id)
      if (taskId === '') throw new Error('缺少任务 id')
      const existing = getTaskRow(taskId)
      if (existing === undefined) throw new Error(`任务不存在: ${taskId}`)
      db.prepare('UPDATE case_tasks SET done = ? WHERE id = ?').run(existing.done === 1 ? 0 : 1, taskId)
      return getTaskRow(taskId)
    },

    /* ------------------------------------------------------- B: 冲突检查 ---- */

    /**
     * List every conflict-check hit of one case (all statuses), oldest first.
     * @param {string} caseId - case id.
     */
    listConflicts(caseId) {
      return db.prepare(`${conflictSelect} WHERE k.case_id = ? ORDER BY k.created_at ASC`)
        .all(str(caseId)).map(toConflict)
    },

    /**
     * Run the conflict check for one case: for every 对方当事人, compare its name
     * against each client's `name` / `aliases` / `adverse_parties`
     * (case-insensitive, whitespace-insensitive). New hits are persisted; an
     * existing 同一 case+party+client row is never duplicated.
     * @param {string} caseId - case id.
     * @returns {{ hits: Array<object>, created: number, unresolved: number }}
     */
    checkConflicts(caseId) {
      const caseRow = requireCase(caseId)
      const parties = db.prepare(
        "SELECT id, name FROM case_parties WHERE case_id = ? AND role = '对方当事人'",
      ).all(caseRow.id)
      const clients = db.prepare(
        'SELECT id, name, aliases, adverse_parties FROM clients ORDER BY id ASC',
      ).all()
      const clientTerms = clients.map((client) => ({
        id: client.id,
        terms: [
          ['name', str(client.name)],
          ...parseJsonArray(client.aliases).map((term) => ['aliases', term]),
          ...parseJsonArray(client.adverse_parties).map((term) => ['adverse_parties', term]),
        ].map(([field, term]) => [field, matchKey(term)]).filter(([, key]) => key !== ''),
      }))
      const findDuplicate = db.prepare(`SELECT id FROM conflict_checks
        WHERE case_id = ? AND party_id = ? AND matched_client_id = ?`)
      const insertHit = db.prepare(`INSERT INTO conflict_checks
        (id, case_id, party_id, matched_client_id, queried_name, matched_as, status, note, created_at, resolved_at)
        VALUES (?, ?, ?, ?, ?, ?, 'unresolved', '', ?, '')`)
      let created = 0
      for (const party of parties) {
        const partyKey = matchKey(party.name)
        if (partyKey === '') continue
        for (const client of clientTerms) {
          const match = client.terms.find(([, candidateKey]) => matchKeyHit(partyKey, candidateKey))
          if (match === undefined) continue
          if (findDuplicate.get(caseRow.id, party.id, client.id) !== undefined) continue
          insertHit.run(newId('conflict'), caseRow.id, party.id, client.id, str(party.name), match[0], nowIso())
          created += 1
        }
      }
      const hits = this.listConflicts(caseRow.id)
      return { hits, created, unresolved: hits.filter((row) => row.status === 'unresolved').length }
    },

    /**
     * Mark one conflict hit as 已核查 (resolved).
     * @param {string} id - conflict id.
     * @param {string} [note] - optional review note.
     */
    resolveConflict(id, note = '') {
      const conflictId = str(id)
      if (conflictId === '') throw new Error('缺少冲突记录 id')
      const existing = getConflictRow(conflictId)
      if (existing === undefined) throw new Error(`冲突记录不存在: ${conflictId}`)
      db.prepare('UPDATE conflict_checks SET status = ?, note = ?, resolved_at = ? WHERE id = ?')
        .run('resolved', str(note) || existing.note, nowIso(), conflictId)
      return getConflictRow(conflictId)
    },

    /* ---------------------------------------------------------- evidence (G-②) -- */

    /**
     * List one case's 证据目录, by ordinal.
     * @param {string} caseId - case id.
     */
    listEvidence(caseId) {
      return db.prepare(`${evidenceSelect} WHERE case_id = ? ORDER BY ordinal ASC, created_at ASC`)
        .all(str(caseId)).map(toEvidence)
    },

    /**
     * Add one evidence entry; `ordinal` auto-increments per case.
     * @param {string} caseId - case id.
     * @param {{ title: string, no?: string, purpose?: string, source?: string,
     *   pages?: string, tags?: string[], file_path?: string, note?: string }} input
     */
    addEvidence(caseId, input = {}) {
      const caseRow = requireCase(caseId)
      const title = str(input?.title)
      if (title === '') throw new Error('证据名称不能为空')
      const next = Number(db.prepare('SELECT COALESCE(MAX(ordinal), 0) AS n FROM evidence WHERE case_id = ?')
        .get(caseRow.id).n) + 1
      const id = newId('evidence')
      const timestamp = nowIso()
      db.prepare(`INSERT INTO evidence
        (id, case_id, ordinal, no, title, purpose, source, pages, tags, file_path, note, legacy_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        id, caseRow.id, next, str(input?.no) || `证据${next}`, title,
        str(input?.purpose), str(input?.source), str(input?.pages),
        JSON.stringify(parseJsonArray(input?.tags)),
        str(input?.file_path ?? input?.filePath), str(input?.note), null, timestamp, timestamp,
      )
      return getEvidenceRow(id)
    },

    /**
     * Update one evidence entry; only the supplied fields change.
     * @param {string} id - evidence id.
     * @param {object} [patch]
     */
    updateEvidence(id, patchIn = {}) {
      const evidenceId = str(id)
      if (evidenceId === '') throw new Error('缺少证据 id')
      const existing = getEvidenceRow(evidenceId)
      if (existing === undefined) throw new Error(`证据不存在: ${evidenceId}`)
      const patch = patchIn ?? {}
      const fields = []
      const params = []
      if (patch.no !== undefined) {
        fields.push('no = ?')
        params.push(str(patch.no))
      }
      if (patch.title !== undefined) {
        const title = str(patch.title)
        if (title === '') throw new Error('证据名称不能为空')
        fields.push('title = ?')
        params.push(title)
      }
      for (const key of ['purpose', 'source', 'pages', 'note']) {
        if (patch[key] !== undefined) {
          fields.push(`${key} = ?`)
          params.push(str(patch[key]))
        }
      }
      if (patch.file_path !== undefined || patch.filePath !== undefined) {
        fields.push('file_path = ?')
        params.push(str(patch.file_path ?? patch.filePath))
      }
      if (patch.tags !== undefined) {
        fields.push('tags = ?')
        params.push(JSON.stringify(parseJsonArray(patch.tags)))
      }
      if (fields.length === 0) return existing
      fields.push('updated_at = ?')
      params.push(nowIso(), evidenceId)
      db.prepare(`UPDATE evidence SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      return getEvidenceRow(evidenceId)
    },

    /**
     * Delete one evidence entry.
     * @param {string} id - evidence id.
     */
    deleteEvidence(id) {
      const evidenceId = str(id)
      if (evidenceId === '') throw new Error('缺少证据 id')
      if (getEvidenceRow(evidenceId) === undefined) throw new Error(`证据不存在: ${evidenceId}`)
      db.prepare('DELETE FROM evidence WHERE id = ?').run(evidenceId)
      return { ok: true, id: evidenceId }
    },

    /**
     * Rule-based risk picture of one case (G-⑧): score 0–100, findings and
     * next-step suggestions. No model call — deterministic and explainable.
     * @param {string} caseId - case id.
     */
    caseRisk(caseId) {
      const caseRow = this.getCase(caseId)
      if (caseRow === undefined) throw new Error(`案件不存在: ${String(caseId)}`)
      const parties = this.listParties(caseRow.id)
      const stages = this.listStages(caseRow.id)
      const tasks = this.listTasks(caseRow.id)
      const conflicts = this.listConflicts(caseRow.id)
      const today = new Date().toISOString().slice(0, 10)
      const findings = []
      const add = (code, label, weight, detail) => findings.push({ code, label, weight, detail })

      if (str(caseRow.case_no) === '') add('no_case_no', '缺少案号', 10, '立案前可先留空；已立案应补案号')
      if (str(caseRow.party) === '') add('no_party', '未填当事人', 10, '当事人栏为空')
      if (str(caseRow.owner) === '') add('no_owner', '未指定承办人', 5, '承办律师为空')
      const workspace = str(caseRow.workspace_path)
      if (workspace === '') add('no_workspace', '没有案卷目录', 10, 'workspace_path 为空')
      else if (!existsSync(workspace)) add('workspace_missing', '案卷目录不存在', 20, workspace)
      if (parties.length === 0) add('no_parties', '没有当事人记录', 10, '当事人子表为空')
      if (stages.length === 0) add('no_stages', '没有阶段记录', 5, '时间线为空')
      if (tasks.length === 0) add('no_tasks', '没有待办任务', 5, '任务子表为空')
      const overdue = tasks.filter((task) => task.done === 0 && str(task.due) !== '' && String(task.due).slice(0, 10) < today)
      if (overdue.length > 0) {
        add('overdue_tasks', `${overdue.length} 个任务已逾期`, 15, overdue.map((task) => task.title).join('、'))
      }
      const unresolved = conflicts.filter((row) => row.status === 'unresolved')
      if (unresolved.length > 0) {
        add('unresolved_conflicts', `${unresolved.length} 条冲突未核查`, 25, unresolved.map((row) => row.queried_name).join('、'))
      }
      const updated = Date.parse(String(caseRow.updated_at ?? ''))
      if (Number.isFinite(updated) && Date.now() - updated > 30 * 24 * 3600 * 1000) {
        add('stale', '超过 30 天未更新', 10, String(caseRow.updated_at).slice(0, 10))
      }
      const score = Math.min(100, findings.reduce((sum, finding) => sum + finding.weight, 0))
      const level = score >= 50 ? 'high' : score >= 20 ? 'medium' : 'low'
      const suggestions = findings.map((finding) => finding.detail === ''
        ? finding.label
        : `${finding.label}：${finding.detail}`)
      return { case_id: caseRow.id, score, level, findings, suggestions }
    },

    /**
     * Aggregate one case with all of its phase-B children (what the detail
     * sub-tabs and the `case_detail` tool read).
     * @param {string} caseId - case id.
     */
    caseDetail(caseId) {
      const caseRow = requireCase(caseId)
      return {
        case: caseRow,
        parties: this.listParties(caseRow.id),
        stages: this.listStages(caseRow.id),
        notes: this.listNotes(caseRow.id),
        tasks: this.listTasks(caseRow.id),
        conflicts: this.listConflicts(caseRow.id),
        evidence: this.listEvidence(caseRow.id),
        risk: this.caseRisk(caseRow.id),
      }
    },

    /**
     * Bind one DSH session to a case (upsert).
     * @param {string} sessionId - DSH session id.
     * @param {string} caseId - case id.
     */
    bindSession(sessionId, caseId) {
      const session = str(sessionId)
      const target = str(caseId)
      if (session === '') throw new Error('sessionId 不能为空')
      const caseRow = this.getCase(target)
      if (caseRow === undefined) throw new Error(`案件不存在: ${target}`)
      const timestamp = nowIso()
      db.prepare(`INSERT INTO case_session_links (session_id, case_id, created_at, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET case_id = excluded.case_id, updated_at = excluded.updated_at`)
        .run(session, target, timestamp, timestamp)
      return this.getSessionLink(session)
    },

    /** Remove the case binding of one session, if any. */
    unbindSession(sessionId) {
      db.prepare('DELETE FROM case_session_links WHERE session_id = ?').run(str(sessionId))
      return { ok: true }
    },

    /**
     * Read the case bound to one session.
     * @param {string} sessionId - DSH session id.
     */
    getSessionLink(sessionId) {
      const link = db.prepare('SELECT * FROM case_session_links WHERE session_id = ?').get(str(sessionId))
      if (link === undefined) return { link: null, case: null }
      return {
        link: { session_id: link.session_id, case_id: link.case_id, updated_at: link.updated_at },
        case: this.getCase(link.case_id) ?? null,
      }
    },

    /** Counts used by `/health` and the panel footer, including per-status case counts. */
    stats() {
      const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n
      const byStatus = {}
      for (const status of CASE_STATUSES) byStatus[status] = 0
      for (const row of db.prepare('SELECT status, COUNT(*) AS n FROM cases GROUP BY status').all()) {
        if (row.status !== '') byStatus[row.status] = row.n
      }
      return { cases: count('cases'), clients: count('clients'), links: count('case_session_links'), byStatus }
    },
  }
}

/**
 * Register the case plugin: the tools and the HTTP API.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ dataDir?: string }} [config] - optional deployment configuration.
 */
export function apply(ctx, config) {
  const dataDir = resolveDataDir(config)
  const db = openCaseDatabase(dataDir)
  const cases = createCaseService(db)

  // Engine-owned resources are released with this plugin fiber.
  ctx.effect(() => () => { try { db.close() } catch {} })

  ctx.tools.register(defineTool({
    name: 'case_list',
    description:
      'List the lawyer\'s cases (案件) stored in Juscite. Call this first whenever the user mentions a case, '
      + 'a docket number (案号), a client (客户/当事人), or says "我的案件/这个案子". Each row returns a stable '
      + '`id`; pass it to case_get for full detail and to case_bind to bind the current conversation.',
    parameters: {
      query: { type: 'string', description: 'Optional fuzzy match over 案件名称 / 案号 / 客户名称.' },
      status: { type: 'string', description: `Optional exact status filter (${CASE_STATUSES.join('/')}).` },
      limit: { type: 'number', description: 'Maximum rows, default 50, max 200.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          cases: { type: 'array', required: true, items: CASE_SCHEMA },
          count: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.count === 0
          ? '案件库里没有匹配的案件。'
          : `找到 ${value.count} 个案件：\n${value.cases.map(caseLine).join('\n')}`,
      }],
    },
    execute(args) {
      const rows = cases.listCases(args ?? {})
      return Promise.resolve({ cases: rows, count: rows.length })
    },
    presentCall: () => ({ card: 'generic', title: '查询案件', kind: 'search' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_get',
    description:
      'Read one Juscite case (案件) by the id returned from case_list: title, 案号, 客户, 类型, 阶段, 状态, '
      + '摘要 and timestamps. Use it before answering questions about a specific case.',
    parameters: {
      id: { type: 'string', required: true, description: 'Case id, e.g. `case-…` from case_list.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { case: CASE_SCHEMA } },
      render: (_args, value) => [{
        type: 'text',
        text: [
          `案件：${value.case.title}`,
          `id：${value.case.id}`,
          `案号：${value.case.case_no || '未登记'}`,
          `客户：${value.case.client_name || '未关联'}`,
          value.case.subtitle ? `副标题：${value.case.subtitle}` : '',
          `承办律师：${value.case.owner || '未设置'} · 委托人/当事人：${value.case.party || '未设置'} · 标的额：${value.case.amount || '未设置'}`,
          `类型：${value.case.case_type || '未设置'} · 阶段：${value.case.stage || '未设置'} · 状态：${value.case.status || '未设置'}`,
          value.case.next_node
            ? `下一节点：${value.case.next_node}${value.case.next_node_sub ? `（${value.case.next_node_sub}）` : ''}`
            : '',
          value.case.workspace_path ? `案卷目录：${value.case.workspace_path}` : '',
          `更新：${value.case.updated_at}`,
          value.case.summary ? `摘要：${value.case.summary}` : '摘要：无',
        ].filter((line) => line !== '').join('\n'),
      }],
    },
    execute(args) {
      const id = str(args?.id)
      if (id === '') throw new Error('缺少案件 id')
      const caseRow = cases.getCase(id)
      if (caseRow === undefined) throw new Error(`案件不存在: ${id}`)
      return Promise.resolve({ case: caseRow })
    },
    presentCall: () => ({ card: 'generic', title: '读取案件', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_create',
    description:
      'Create a new Juscite case (案件). Only `title` is required; when the user names a 客户 the case is '
      + 'linked to that client automatically. Optional legacy-alignment fields carry the full case file '
      + '(subtitle / party / owner / next_node / amount / workspace_path …). After creating, call case_bind '
      + 'to bind it to this conversation.',
    parameters: {
      title: { type: 'string', required: true, description: '案件名称.' },
      case_no: { type: 'string', description: '案号.' },
      case_type: { type: 'string', description: '案件类型: 民事/刑事/行政/仲裁/非诉.' },
      stage: { type: 'string', description: '当前阶段，例如 一审/二审/执行.' },
      status: { type: 'string', description: `状态: ${CASE_STATUSES.join('/')}, default 进行中.` },
      client_name: { type: 'string', description: '客户/委托人名称; created and linked when new.' },
      summary: { type: 'string', description: '案件摘要.' },
      subtitle: { type: 'string', description: '案件副标题/描述（旧 subtitle）.' },
      party: { type: 'string', description: '委托人/当事人文案（旧 party）.' },
      owner: { type: 'string', description: '承办律师（旧 owner）.' },
      next_node: { type: 'string', description: '下一重要节点（旧 next_node）.' },
      next_node_sub: { type: 'string', description: '下一节点补充说明（旧 next_node_sub）.' },
      amount: { type: 'string', description: '标的额原文，可为「12.5万」等文本（旧 amount）.' },
      workspace_path: { type: 'string', description: '案卷目录绝对路径（旧 workspace_path）.' },
      suggest_next: { type: 'string', description: '下一步建议（旧 suggest_next）.' },
      legacy_meta_json: {
        type: 'object',
        additionalProperties: true,
        description: '迁移元数据 JSON 对象（旧 type/status 原文）；一般不要手填.',
      },
      legacy_id: { type: 'string', description: '旧库案件 id（如 AJ-…）；迁移脚本使用，一般不要手填.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { case: CASE_SCHEMA } },
      render: (_args, value) => [{
        type: 'text',
        text: `已创建案件：${value.case.title}（id=${value.case.id}${value.case.case_no ? `，案号 ${value.case.case_no}` : ''}）`,
      }],
    },
    execute(args) {
      const caseRow = cases.createCase(args ?? {})
      return Promise.resolve({ case: caseRow })
    },
    presentCall: (args) => ({ card: 'generic', title: '新建案件', kind: 'other', rawInput: args }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_bind',
    description:
      'Bind one Juscite case (案件) to the current conversation, so the case panel and later turns know which '
      + 'case this conversation is about. Get the id from case_list or case_create first.',
    parameters: {
      case_id: { type: 'string', required: true, description: 'Case id from case_list / case_create.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          case: CASE_SCHEMA,
          session_id: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已把会话绑定到案件：${value.case.title}（id=${value.case.id}，session=${value.session_id}）`,
      }],
    },
    execute(args, exec) {
      const sessionId = exec?.agent?.session?.id
      if (typeof sessionId !== 'string' || sessionId === '') {
        throw new Error('case_bind 需要在有会话的 Agent 调用中使用')
      }
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      const bound = cases.bindSession(sessionId, caseId)
      return Promise.resolve({ case: bound.case, session_id: sessionId })
    },
    presentCall: () => ({ card: 'generic', title: '绑定案件', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_update',
    description:
      '更新 Juscite 案件（案件）：只改传入的字段，其余保持不变，返回更新后的完整案件。用户说「把案件改名」'
      + '「案号改成…」「这个案子结案了/到二审了」「关联到客户…」时使用；也可更新档案字段'
      + '（subtitle/party/owner/next_node/amount/workspace_path 等）。先用 case_list / case_get 拿到 id。',
    parameters: {
      id: { type: 'string', required: true, description: '案件 id，来自 case_list / case_get.' },
      title: { type: 'string', description: '新的案件名称，不能为空.' },
      case_no: { type: 'string', description: '新的案号；空字符串表示清空.' },
      client_id: { type: 'string', description: '关联客户的 id；空字符串表示解除客户关联.' },
      client_name: { type: 'string', description: '客户名称；与 client_id 二选一，同名客户自动建/复用.' },
      case_type: { type: 'string', description: '案件类型: 民事/刑事/行政/仲裁/非诉.' },
      stage: { type: 'string', description: '当前阶段，例如 一审/二审/执行.' },
      status: { type: 'string', description: `状态: ${CASE_STATUSES.join('/')}.` },
      summary: { type: 'string', description: '案件摘要；空字符串表示清空.' },
      subtitle: { type: 'string', description: '案件副标题/描述（旧 subtitle）；空字符串表示清空.' },
      party: { type: 'string', description: '委托人/当事人文案（旧 party）；空字符串表示清空.' },
      owner: { type: 'string', description: '承办律师（旧 owner）；空字符串表示清空.' },
      next_node: { type: 'string', description: '下一重要节点（旧 next_node）；空字符串表示清空.' },
      next_node_sub: { type: 'string', description: '下一节点补充说明（旧 next_node_sub）.' },
      amount: { type: 'string', description: '标的额原文（旧 amount）.' },
      workspace_path: { type: 'string', description: '案卷目录绝对路径（旧 workspace_path）.' },
      suggest_next: { type: 'string', description: '下一步建议（旧 suggest_next）.' },
      legacy_meta_json: {
        type: 'object',
        additionalProperties: true,
        description: '迁移元数据 JSON 对象；一般不要手填.',
      },
      legacy_id: { type: 'string', description: '旧库案件 id；迁移脚本使用，一般不要手填.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { case: CASE_SCHEMA } },
      render: (_args, value) => [{
        type: 'text',
        text: `已更新案件：${value.case.title}（id=${value.case.id}`
          + `${value.case.case_no ? `，案号 ${value.case.case_no}` : ''}，状态 ${value.case.status || '未设置'}）`,
      }],
    },
    execute(args) {
      const id = str(args?.id)
      if (id === '') throw new Error('缺少案件 id')
      const patch = { ...(args ?? {}) }
      delete patch.id
      if (patch.client_name !== undefined) {
        const clientName = str(patch.client_name)
        patch.client_id = clientName === '' ? '' : cases.ensureClient({ name: clientName }).id
        delete patch.client_name
      }
      return Promise.resolve({ case: cases.updateCase(id, patch) })
    },
    presentCall: () => ({ card: 'generic', title: '更新案件', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_delete',
    description:
      '删除一个 Juscite 案件（案件），同时解除所有会话对它的绑定，不可恢复。仅在用户明确要求删除案件时调用。',
    parameters: {
      id: { type: 'string', required: true, description: '要删除的案件 id，来自 case_list / case_get.' },
    },
    output: {
      schema: CASE_DELETE_SCHEMA,
      render: (_args, value) => [{
        type: 'text',
        text: `已删除案件：${value.title}（id=${value.id}，同时解除 ${value.unlinked} 个会话绑定）`,
      }],
    },
    execute(args) {
      const id = str(args?.id)
      if (id === '') throw new Error('缺少案件 id')
      return Promise.resolve(cases.deleteCase(id))
    },
    presentCall: () => ({ card: 'generic', title: '删除案件', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'client_list',
    description:
      '列出 Juscite 客户（客户）及其关联案件数（case_count）。用户问「有哪些客户」「某客户有几个案子」时先调用；'
      + '返回稳定 id，供 client_update / client_delete / case_update 使用。',
    parameters: {
      query: { type: 'string', description: '可选：按客户名称 / 联系方式模糊匹配.' },
      limit: { type: 'number', description: '最多返回条数，默认 50，最大 200.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          clients: { type: 'array', required: true, items: CLIENT_SCHEMA },
          count: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.count === 0
          ? '客户库里没有匹配的客户。'
          : `找到 ${value.count} 个客户：\n${value.clients.map(clientLine).join('\n')}`,
      }],
    },
    execute(args) {
      const limit = Math.min(Math.max(Number(args?.limit) || 50, 1), 200)
      const rows = cases.listClients({ query: args?.query, limit })
      return Promise.resolve({ clients: rows, count: rows.length })
    },
    presentCall: () => ({ card: 'generic', title: '查询客户', kind: 'search' }),
  }))

  ctx.tools.register(defineTool({
    name: 'client_create',
    description:
      '创建或复用 Juscite 客户（客户）：同名客户已存在时直接返回原客户，kind / contact / aliases / '
      + 'adverse_parties / phone / since 只对新客户生效。返回的 id 可传给 case_update 的 client_id 关联案件；'
      + 'case_create 直接传 client_name 即可。',
    parameters: {
      name: { type: 'string', required: true, description: '客户名称.' },
      kind: { type: 'string', description: '客户类型: 个人/公司/企业/其他.' },
      contact: { type: 'string', description: '联系方式.' },
      aliases: {
        type: 'array',
        items: { type: 'string' },
        description: '客户别名列表（同名/关联名称，B 阶段冲突检查用）.',
      },
      adverse_parties: {
        type: 'array',
        items: { type: 'string' },
        description: '对方当事人/关联公司列表（B 阶段冲突检查核心字段）.',
      },
      phone: { type: 'string', description: '手机号/电话，用于区分同名自然人.' },
      since: { type: 'string', description: '委托起始时间原文.' },
      legacy_id: { type: 'string', description: '旧库客户 id（如 CL-…）；迁移脚本使用，一般不要手填.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { client: CLIENT_SCHEMA } },
      render: (_args, value) => [{
        type: 'text',
        text: `客户已就绪：${value.client.name}（id=${value.client.id}，关联案件 ${value.client.case_count} 个）`,
      }],
    },
    execute(args) {
      return Promise.resolve({ client: cases.createClient(args ?? {}) })
    },
    presentCall: (args) => ({ card: 'generic', title: '新建客户', kind: 'other', rawInput: args }),
  }))

  ctx.tools.register(defineTool({
    name: 'client_update',
    description:
      '更新 Juscite 客户（客户）的名称 / 类型 / 联系方式 / 别名 / 对方当事人 / 手机号 / 委托起始时间，'
      + '只改传入的字段。客户名称不能为空，且不能与其他客户重名。',
    parameters: {
      id: { type: 'string', required: true, description: '客户 id，来自 client_list / client_create.' },
      name: { type: 'string', description: '新的客户名称.' },
      kind: { type: 'string', description: '客户类型: 个人/公司/企业/其他.' },
      contact: { type: 'string', description: '联系方式；空字符串表示清空.' },
      aliases: {
        type: 'array',
        items: { type: 'string' },
        description: '新的客户别名列表；传 [] 表示清空.',
      },
      adverse_parties: {
        type: 'array',
        items: { type: 'string' },
        description: '新的对方当事人/关联公司列表；传 [] 表示清空.',
      },
      phone: { type: 'string', description: '手机号/电话；空字符串表示清空.' },
      since: { type: 'string', description: '委托起始时间原文；空字符串表示清空.' },
      legacy_id: { type: 'string', description: '旧库客户 id；迁移脚本使用，一般不要手填.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { client: CLIENT_SCHEMA } },
      render: (_args, value) => [{
        type: 'text',
        text: `已更新客户：${value.client.name}（id=${value.client.id}，关联案件 ${value.client.case_count} 个）`,
      }],
    },
    execute(args) {
      const id = str(args?.id)
      if (id === '') throw new Error('缺少客户 id')
      const patch = { ...(args ?? {}) }
      delete patch.id
      return Promise.resolve({ client: cases.updateClient(id, patch) })
    },
    presentCall: () => ({ card: 'generic', title: '更新客户', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'client_delete',
    description:
      '删除一个 Juscite 客户（客户）。若仍有案件引用该客户会被拒绝并报出占用案件数；此时先改绑或删除相关案件。',
    parameters: {
      id: { type: 'string', required: true, description: '要删除的客户 id，来自 client_list / client_create.' },
    },
    output: {
      schema: CLIENT_DELETE_SCHEMA,
      render: (_args, value) => [{
        type: 'text',
        text: `已删除客户：${value.name}（id=${value.id}）`,
      }],
    },
    execute(args) {
      const id = str(args?.id)
      if (id === '') throw new Error('缺少客户 id')
      return Promise.resolve(cases.deleteClient(id))
    },
    presentCall: () => ({ card: 'generic', title: '删除客户', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_detail',
    description:
      '读取一个 Juscite 案件（案件）的完整详情：基本信息 + 当事人（当事人）+ 阶段时间线（阶段）+ '
      + '笔记（笔记）+ 任务（任务）+ 冲突检查记录（冲突）。回答「这个案子有哪些当事人/进展到哪/还有什么待办」'
      + '时优先用它；先用 case_list / case_get 拿到 id。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id，来自 case_list / case_get.' },
    },
    output: {
      schema: CASE_DETAIL_SCHEMA,
      render: (_args, value) => {
        const lines = [
          `案件：${value.case.title}（id=${value.case.id}，状态 ${value.case.status || '未设置'}）`,
          value.case.client_name ? `客户：${value.case.client_name}` : '客户：未关联',
          `当事人 ${value.parties.length} 位${value.parties.length === 0 ? '（暂无）' : '：'}`,
        ]
        for (const party of value.parties) {
          const client = party.client_name ? ` · 客户 ${party.client_name}` : ''
          lines.push(`- ${party.name} · ${party.role}${client} · id=${party.id}`)
        }
        lines.push(`阶段 ${value.stages.length} 个${value.stages.length === 0 ? '（暂无）' : '：'}`)
        for (const stage of value.stages) {
          const date = stage.event_date ? ` · ${stage.event_date}` : ''
          lines.push(`- ${stage.name}${date} · ${stage.status} · id=${stage.id}`)
        }
        lines.push(`笔记 ${value.notes.length} 条${value.notes.length === 0 ? '（暂无）' : '：'}`)
        for (const note of value.notes) {
          lines.push(`- ${note.topic}${note.content ? `：${note.content.slice(0, 80)}` : ''} · id=${note.id}`)
        }
        lines.push(`任务 ${value.tasks.length} 个${value.tasks.length === 0 ? '（暂无）' : '：'}`)
        for (const task of value.tasks) {
          const due = task.due ? ` · 截止 ${task.due}` : ''
          lines.push(`- ${task.title}${due} · ${task.done === 1 ? '已完成' : '未完成'} · id=${task.id}`)
        }
        lines.push(`冲突记录 ${value.conflicts.length} 条${value.conflicts.length === 0 ? '（暂无）' : '：'}`)
        for (const conflict of value.conflicts) {
          lines.push(`- 当事人「${conflict.party_name}」↔ 客户「${conflict.matched_name}」`
            + ` · 命中 ${conflict.matched_as} · ${conflict.status} · id=${conflict.id}`)
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      return Promise.resolve(cases.caseDetail(caseId))
    },
    presentCall: () => ({ card: 'generic', title: '读取案件详情', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'party_add',
    description:
      '给 Juscite 案件（案件）添加一位当事人（当事人）：委托人 / 对方当事人 / 第三人 / 代理人。'
      + '用户说「这个案子的对方是XX」「加一个当事人」时使用；类型关联客户可传 client_id。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      name: { type: 'string', required: true, description: '当事人姓名/名称，不能为空.' },
      role: { type: 'string', description: `角色: ${PARTY_ROLES.join('/')}; 默认 当事人.` },
      client_id: { type: 'string', description: '关联客户 id（来自 client_list）; 可空.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { party: PARTY_SCHEMA } },
      render: (_args, value) => [{
        type: 'text',
        text: `已添加当事人：${value.party.name}（角色 ${value.party.role}`
          + `${value.party.client_name ? `，关联客户 ${value.party.client_name}` : ''}，id=${value.party.id}）`,
      }],
    },
    execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      return Promise.resolve({ party: cases.addParty(caseId, args ?? {}) })
    },
    presentCall: () => ({ card: 'generic', title: '添加当事人', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'stage_add',
    description:
      '给 Juscite 案件（案件）添加一个时间线节点（阶段事件）：立案 / 开庭 / 宣判 等，并可选填日期。'
      + '用户说「记一下开庭时间」「添加一个阶段」时使用；完成后可用界面勾选或 case_detail 查看。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      name: { type: 'string', required: true, description: '阶段名称，不能为空.' },
      event_date: { type: 'string', description: '日期文本，建议 YYYY-MM-DD; 可空.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { stage: STAGE_SCHEMA } },
      render: (_args, value) => [{
        type: 'text',
        text: `已添加阶段：${value.stage.name}${value.stage.event_date ? `（${value.stage.event_date}）` : ''}`
          + `，状态 ${value.stage.status}，id=${value.stage.id}`,
      }],
    },
    execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      return Promise.resolve({ stage: cases.addStage(caseId, args ?? {}) })
    },
    presentCall: () => ({ card: 'generic', title: '添加阶段', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'note_add',
    description:
      '给 Juscite 案件（案件）记一条笔记（笔记）：主题 + 正文，可注明记录人。用户说「记一下这个案子的情况」'
      + '「客户说…」时使用。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      topic: { type: 'string', required: true, description: '笔记主题，不能为空.' },
      content: { type: 'string', description: '笔记正文; 可空.' },
      author: { type: 'string', description: '记录人; 可空.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { note: NOTE_SCHEMA } },
      render: (_args, value) => [{
        type: 'text',
        text: `已添加笔记：${value.note.topic}（id=${value.note.id}）`,
      }],
    },
    execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      return Promise.resolve({ note: cases.addNote(caseId, args ?? {}) })
    },
    presentCall: () => ({ card: 'generic', title: '添加笔记', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'task_add',
    description:
      '给 Juscite 案件（案件）添加一个待办任务（任务）：标题 + 可选截止日期。用户说「提醒我下周整理证据」'
      + '「加个待办」时使用；完成后可在界面勾选（本工具只新增）。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      title: { type: 'string', required: true, description: '任务标题，不能为空.' },
      due: { type: 'string', description: '截止日期文本，建议 YYYY-MM-DD; 可空.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { task: TASK_SCHEMA } },
      render: (_args, value) => [{
        type: 'text',
        text: `已添加任务：${value.task.title}${value.task.due ? `（截止 ${value.task.due}）` : ''}`
          + `，id=${value.task.id}`,
      }],
    },
    execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      return Promise.resolve({ task: cases.addTask(caseId, args ?? {}) })
    },
    presentCall: () => ({ card: 'generic', title: '添加任务', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'conflict_check',
    description:
      '对 Juscite 案件（案件）做利益冲突检查：把每个「对方当事人」的姓名与所有客户的名称 / 别名 / '
      + '对方当事人/关联主体比对（大小写与空白不敏感），命中写入冲突记录，同一当事人+客户不重复。'
      + '用户问「有没有利益冲突」「查一下冲突」时使用。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          hits: { type: 'array', required: true, items: CONFLICT_SCHEMA },
          created: { type: 'integer', required: true, description: '本次新写入的冲突记录数.' },
          unresolved: { type: 'integer', required: true, description: '待核查的冲突记录数.' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.hits.length === 0
          ? '冲突检查完成：未命中任何客户（当事人与客户的名称/别名/关联主体均无匹配）。'
          : `冲突检查完成：命中 ${value.hits.length} 条（本次新写入 ${value.created} 条，待核查 ${value.unresolved} 条）：\n`
            + value.hits.map((hit) => `- 当事人「${hit.party_name}」↔ 客户「${hit.matched_name}」`
              + ` · 命中 ${hit.matched_as} · ${hit.status} · id=${hit.id}`).join('\n'),
      }],
    },
    execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      return Promise.resolve(cases.checkConflicts(caseId))
    },
    presentCall: () => ({ card: 'generic', title: '冲突检查', kind: 'search' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_evidence_list',
    description:
      '列出某个案件的证据目录（证据编号 / 名称 / 证明目的 / 来源 / 页数 / 标签 / 文件路径）。'
      + '用户问「这个案子的证据目录」「有哪些证据」时使用。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          case_id: { type: 'string', required: true },
          count: { type: 'integer', required: true, description: '证据条数.' },
          evidence: { type: 'array', required: true, items: EVIDENCE_SCHEMA },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.count === 0
          ? '该案件还没有证据目录。'
          : value.evidence.map((entry) => `${entry.no} ${entry.title}`
            + `${entry.purpose === '' ? '' : ` · 证明：${entry.purpose}`}`
            + `${entry.source === '' ? '' : ` · 来源：${entry.source}`}`
            + `${entry.pages === '' ? '' : ` · ${entry.pages}`}`
            + `${entry.tags.length === 0 ? '' : ` · ${entry.tags.join('/')}`}`
            + `（id=${entry.id}）`).join('\n'),
      }],
    },
    execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      const evidence = cases.listEvidence(caseId)
      return Promise.resolve({ case_id: caseId, count: evidence.length, evidence })
    },
    presentCall: () => ({ card: 'generic', title: '证据目录', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_evidence_add',
    description:
      '往案件的证据目录里加一条证据：名称必填，可带编号、证明目的、来源、页数、标签、案卷内文件路径。'
      + '用户说「把这份合同列为证据」「补充一份证据」时使用；文件路径要相对案卷目录。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      title: { type: 'string', required: true, description: '证据名称.' },
      no: { type: 'string', description: '证据编号，缺省自动「证据N」.' },
      purpose: { type: 'string', description: '证明目的.' },
      source: { type: 'string', description: '来源/出处.' },
      pages: { type: 'string', description: '页数或页码范围.' },
      tags: { type: 'array', items: { type: 'string' }, description: '标签.' },
      file_path: { type: 'string', description: '案卷目录内相对路径.' },
      note: { type: 'string', description: '备注.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { evidence: EVIDENCE_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已加入证据目录：${value.evidence.no} ${value.evidence.title}（id=${value.evidence.id}）`,
      }],
    },
    execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      return Promise.resolve({ evidence: cases.addEvidence(caseId, args) })
    },
    presentCall: () => ({ card: 'generic', title: '新增证据', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_evidence_update',
    description: '修改一条证据的编号/名称/证明目的/来源/页数/标签/文件路径/备注（只改传入字段）。',
    parameters: {
      evidence_id: { type: 'string', required: true, description: '证据 id.' },
      title: { type: 'string', description: '证据名称.' },
      no: { type: 'string', description: '证据编号.' },
      purpose: { type: 'string', description: '证明目的.' },
      source: { type: 'string', description: '来源.' },
      pages: { type: 'string', description: '页数.' },
      tags: { type: 'array', items: { type: 'string' }, description: '标签.' },
      file_path: { type: 'string', description: '案卷内相对路径.' },
      note: { type: 'string', description: '备注.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { evidence: EVIDENCE_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已更新证据：${value.evidence.no} ${value.evidence.title}`,
      }],
    },
    execute(args) {
      const evidenceId = str(args?.evidence_id)
      if (evidenceId === '') throw new Error('缺少证据 id')
      const { evidence_id: _ignored, ...patch } = args ?? {}
      return Promise.resolve({ evidence: cases.updateEvidence(evidenceId, patch) })
    },
    presentCall: () => ({ card: 'generic', title: '修改证据', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_evidence_delete',
    description: '从证据目录删除一条证据（不删文件本身）。删除前应向用户确认。',
    parameters: {
      evidence_id: { type: 'string', required: true, description: '证据 id.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          id: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `已删除证据 ${value.id}` }],
    },
    execute(args) {
      const evidenceId = str(args?.evidence_id)
      if (evidenceId === '') throw new Error('缺少证据 id')
      return Promise.resolve(cases.deleteEvidence(evidenceId))
    },
    presentCall: () => ({ card: 'generic', title: '删除证据', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_risk',
    description:
      '给某个案件做风险体检：返回 0–100 分、等级（low/medium/high）、问题清单（缺案号/缺当事人/目录缺失/'
      + '任务逾期/冲突未核查/长期未更新…）与下一步建议。规则判定、可解释；用户问「这个案子有什么风险」'
      + '「下一步该做什么」时使用。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { risk: CASE_RISK_SCHEMA } },
      render: (_args, value) => [{
        type: 'text',
        text: `风险 ${value.risk.score}/100（${value.risk.level}）\n`
          + (value.risk.findings.length === 0
            ? '没有发现问题。'
            : value.risk.findings.map((finding) => `- ${finding.label}（+${finding.weight}）`
              + `${finding.detail === '' ? '' : `：${finding.detail}`}`).join('\n')),
      }],
    },
    execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      return Promise.resolve({ risk: cases.caseRisk(caseId) })
    },
    presentCall: () => ({ card: 'generic', title: '案件风险', kind: 'read' }),
  }))

  /* ------------------------------------------------------------------ HTTP ---- */
  //
  // Exact Fetch routes under `/api`: the shared Connection channel authenticates
  // every request (host/origin fence + owner peer) before dispatch, so the case
  // store is never reachable from another local process or an arbitrary page.
  // `webServer` routes would carry no authentication at all, which is why this
  // plugin does not register any.

  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

  async function readState() {
    return {
      ok: true,
      cases: cases.listCases({ limit: 200 }),
      clients: cases.listClients(),
      stats: cases.stats(),
      dataDir,
      statuses: CASE_STATUSES,
      types: CASE_TYPES,
    }
  }

  /**
   * Register one authenticated JSON route on the shared API channel.
   * @param {string} path - suffix below `/api/juscite-cases`.
   * @param {ReadonlyArray<'GET' | 'HEAD' | 'POST'>} methods - owned methods.
   * @param {(request: Request) => Promise<Response>} handler - route body.
   */
  const apiRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return await handler(request)
      } catch (error) {
        return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  }), `juscite-cases: /api/juscite-cases${path}`)

  apiRoute('/state', ['GET', 'HEAD'], async () => json(await readState()))
  apiRoute('/health', ['GET', 'HEAD'], async () => {
    const state = await readState()
    return json({ ok: true, dataDir: state.dataDir, stats: state.stats, statuses: state.statuses, types: state.types })
  })
  apiRoute('/session', ['GET', 'HEAD'], async (request) => {
    const sessionId = new URL(request.url).searchParams.get('sessionId') ?? ''
    if (sessionId === '') return json({ ok: false, error: '缺少 sessionId' }, 400)
    return json({ ok: true, ...cases.getSessionLink(sessionId) })
  })
  apiRoute('/cases', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, case: cases.createCase(body) })
  })
  apiRoute('/clients', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, client: cases.ensureClient(body) })
  })
  apiRoute('/cases/update', ['POST'], async (request) => {
    const { id, ...patch } = (await request.json()) ?? {}
    return json({ ok: true, case: cases.updateCase(id, patch) })
  })
  apiRoute('/cases/delete', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(cases.deleteCase(body.id))
  })
  apiRoute('/clients/create', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, client: cases.createClient(body) })
  })
  apiRoute('/clients/update', ['POST'], async (request) => {
    const { id, ...patch } = (await request.json()) ?? {}
    return json({ ok: true, client: cases.updateClient(id, patch) })
  })
  apiRoute('/clients/delete', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(cases.deleteClient(body.id))
  })
  apiRoute('/cases/risk', ['GET', 'HEAD'], async (request) => {
    const caseId = new URL(request.url).searchParams.get('id') ?? ''
    if (caseId === '') return json({ ok: false, error: '缺少案件 id' }, 400)
    if (cases.getCase(caseId) === undefined) return json({ ok: false, error: `案件不存在: ${caseId}` }, 404)
    return json({ ok: true, risk: cases.caseRisk(caseId) })
  })
  apiRoute('/cases/detail', ['GET', 'HEAD'], async (request) => {
    const caseId = new URL(request.url).searchParams.get('id') ?? ''
    if (caseId === '') return json({ ok: false, error: '缺少案件 id' }, 400)
    return json({ ok: true, detail: cases.caseDetail(caseId) })
  })
  apiRoute('/parties/add', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, party: cases.addParty(body.caseId, body) })
  })
  apiRoute('/parties/delete', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(cases.deleteParty(body.id))
  })
  apiRoute('/stages/add', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, stage: cases.addStage(body.caseId, body) })
  })
  apiRoute('/stages/toggle', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, stage: cases.toggleStage(body.id) })
  })
  apiRoute('/notes/add', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, note: cases.addNote(body.caseId, body) })
  })
  apiRoute('/tasks/add', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, task: cases.addTask(body.caseId, body) })
  })
  apiRoute('/tasks/toggle', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, task: cases.toggleTask(body.id) })
  })
  apiRoute('/evidence', ['GET', 'HEAD'], async (request) => {
    const caseId = new URL(request.url).searchParams.get('caseId')
      ?? new URL(request.url).searchParams.get('case_id') ?? ''
    if (caseId.trim() === '') return json({ ok: false, error: '缺少案件 id' }, 400)
    const evidence = cases.listEvidence(caseId)
    return json({ ok: true, caseId, count: evidence.length, evidence })
  })
  apiRoute('/evidence/add', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, evidence: cases.addEvidence(body.caseId ?? body.case_id, body) })
  })
  apiRoute('/evidence/update', ['POST'], async (request) => {
    const { id, ...patch } = (await request.json()) ?? {}
    return json({ ok: true, evidence: cases.updateEvidence(id, patch) })
  })
  apiRoute('/evidence/delete', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(cases.deleteEvidence(body.id))
  })
  apiRoute('/conflicts/check', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, ...cases.checkConflicts(body.caseId) })
  })
  apiRoute('/conflicts/resolve', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, conflict: cases.resolveConflict(body.id, body.note) })
  })
  apiRoute('/bind', ['POST'], async (request) => {
    const body = await request.json()
    const bound = cases.bindSession(str(body?.sessionId), str(body?.caseId))
    return json({ ok: true, ...bound })
  })
  apiRoute('/unbind', ['POST'], async (request) => {
    const body = await request.json()
    cases.unbindSession(str(body?.sessionId))
    return json({ ok: true })
  })
}
