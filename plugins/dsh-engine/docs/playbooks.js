// P04-W11：Playbook 编译导入 / 编辑共享 / 审查运行服务。
import { fail, nowIso, parseJson } from './shared/utils.js'
import { newId } from './shared/server-utils.js'
import { playbookContentSchema, editablePlaybookSchema, stableIds } from './upstream/playbooks.schemas.js'
import { businessRequest, completeViaPi } from './playbooks/pi-client.js'
import {
  INTERRUPTED_IMPORT_ERROR, PLAYBOOK_BEING_REPLACED_ERROR, PLAYBOOK_EDITED_DURING_REPLACEMENT_ERROR,
  MAX_PLAYBOOK_IMPORT_BYTES, playbookImportFileType, PLAYBOOK_IMPORT_GENERIC_FAILURE,
  playbookImportFailureMessage, compileImportOp,
} from './playbooks/import.js'
import {
  INTERRUPTED_RUN_ERROR, SOURCE_TEXT_PAGE_CHARS, runFailureMessage,
  normalizeFindings, playbookFindingEdits, beginReviewOp, executeReviewOp, resumeRunOp, cancelRunOp,
} from './playbooks/review.js'

export {
  businessRequest, completeViaPi,
  INTERRUPTED_RUN_ERROR, INTERRUPTED_IMPORT_ERROR, PLAYBOOK_BEING_REPLACED_ERROR, PLAYBOOK_EDITED_DURING_REPLACEMENT_ERROR,
  runFailureMessage, MAX_PLAYBOOK_IMPORT_BYTES, playbookImportFileType, PLAYBOOK_IMPORT_GENERIC_FAILURE,
  playbookImportFailureMessage, SOURCE_TEXT_PAGE_CHARS, normalizeFindings, playbookFindingEdits,
}

const PLAYBOOK_HEARTBEAT_MS = 30_000
const PLAYBOOK_SILENT_MS = 2 * 60_000
const PLAYBOOK_MAX_ATTENDED_MS = 60 * 60_000
const RANK = { viewer: 1, editor: 2, owner: 3 }
const UNREADABLE_CONTENT = { name: '', description: '', representedParty: '', documentTypes: [], jurisdictions: [], rules: [], topics: [] }

export function playbookWorkAttended(row, now = Date.now()) {
  const lastSeen = Date.parse(String(row.updated_at ?? row.started_at))
  const started = Date.parse(String(row.started_at ?? row.updated_at))
  return Number.isFinite(lastSeen) && now - lastSeen <= PLAYBOOK_SILENT_MS && !(Number.isFinite(started) && now - started > PLAYBOOK_MAX_ATTENDED_MS)
}

export function hasPlaybookRole(role, required) { return !!role && RANK[role] >= RANK[required] }

export function resolveRole(input) {
  if (input.orgId) {
    if (!input.orgRole) return null
    if (input.isCreator) return 'owner'
    if (input.isOrgOwner && input.visibility === 'organization') return 'owner'
    if (input.override === 'deny') return null
    if (input.override) return input.override
    return input.visibility === 'organization' ? 'viewer' : null
  }
  return input.isCreator ? 'owner' : input.directShare
}

function initPlaybookTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS playbooks (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    content_json TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'guide',
    visibility TEXT NOT NULL DEFAULT 'private', revision INTEGER NOT NULL DEFAULT 1,
    columns_json TEXT, source TEXT NOT NULL DEFAULT '',
    source_document_id TEXT, source_revision INTEGER, import_model TEXT,
    created_by TEXT NOT NULL DEFAULT 'local',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS playbook_imports (
    id TEXT PRIMARY KEY, playbook_id TEXT, status TEXT NOT NULL, stage TEXT NOT NULL,
    error TEXT NOT NULL DEFAULT '', billing_status TEXT NOT NULL DEFAULT '',
    filename TEXT NOT NULL, requested_name TEXT, document_id TEXT NOT NULL,
    document_revision INTEGER NOT NULL, target_revision INTEGER,
    model TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 1,
    started_at TEXT NOT NULL, completed_at TEXT, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS playbook_runs (
    id TEXT PRIMARY KEY, playbook_id TEXT NOT NULL, playbook_revision INTEGER NOT NULL,
    content_json TEXT NOT NULL, columns_json TEXT, model TEXT NOT NULL DEFAULT '',
    review_mode TEXT NOT NULL DEFAULT 'strict', review_scope TEXT NOT NULL DEFAULT 'full',
    status TEXT NOT NULL DEFAULT 'running', summary TEXT, findings_json TEXT NOT NULL DEFAULT '[]',
    error TEXT NOT NULL DEFAULT '', document_id TEXT NOT NULL, document_revision INTEGER NOT NULL,
    document_text TEXT NOT NULL DEFAULT '',
    sources_json TEXT NOT NULL DEFAULT '[]', thread_id TEXT NOT NULL DEFAULT '',
    turn_id TEXT NOT NULL DEFAULT '', claim_token TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 1, edited_revision INTEGER,
    started_at TEXT NOT NULL, completed_at TEXT, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_playbook_runs_playbook ON playbook_runs(playbook_id, started_at);
    CREATE TABLE IF NOT EXISTS playbook_rules_version (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, playbook_id TEXT NOT NULL, revision INTEGER NOT NULL,
    content_json TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', source_ref TEXT NOT NULL DEFAULT '',
    published_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_playbook_rules_version ON playbook_rules_version(playbook_id, seq);
    CREATE TABLE IF NOT EXISTS playbook_shares (
    id TEXT PRIMARY KEY, playbook_id TEXT NOT NULL, principal TEXT NOT NULL,
    role TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(playbook_id, principal))`)
}

const interruptedWork = rows => new Set(rows.filter(row => row.status === 'running' && !playbookWorkAttended(row)).map(row => String(row.id)))

function roleOfRow(db, row, principal) {
  return resolveRole({
    orgId: null, isCreator: (row.created_by || 'local') === principal,
    orgRole: null, visibility: row.visibility, override: null,
    directShare: db.prepare('SELECT role FROM playbook_shares WHERE playbook_id=? AND principal=?').get(row.id, principal)?.role || null,
  })
}

function toPublicPlaybookRow(db, row, principal) {
  const parsed = editablePlaybookSchema.safeParse(parseJson(row.content_json))
  const content = parsed.success ? stableIds(parsed.data) : { ...UNREADABLE_CONTENT, name: String(row.name ?? '') }
  const role = roleOfRow(db, row, principal), canManageAccess = role === 'owner'
  return {
    id: String(row.id), name: String(row.name), description: String(row.description ?? ''),
    kind: String(row.kind || 'guide'), visibility: String(row.visibility),
    revision: Number(row.revision), role, isCreator: (row.created_by || 'local') === principal,
    canEdit: hasPlaybookRole(role, 'editor'), canManageAccess,
    sharedWith: canManageAccess ? db.prepare('SELECT principal, role FROM playbook_shares WHERE playbook_id=?').all(row.id) : [],
    content, columns: parseJson(row.columns_json) || null, source: String(row.source || ''),
    sourceDocumentId: row.source_document_id ? String(row.source_document_id) : null,
    sourceRevision: row.source_revision ?? null,
    importModel: row.import_model ? String(row.import_model) : null,
    createdAt: String(row.created_at), updatedAt: String(row.updated_at),
  }
}

function publicImportRow(row, interrupted) {
  const stopped = interrupted.has(String(row.id)), status = stopped ? 'failed' : String(row.status)
  return {
    id: String(row.id), status: status === 'completed' || status === 'failed' ? status : 'running',
    stage: String(row.stage), error: stopped ? INTERRUPTED_IMPORT_ERROR : row.error ? String(row.error) : null,
    billingStatus: String(row.billing_status || ''), filename: String(row.filename),
    name: row.requested_name ? String(row.requested_name) : null,
    documentId: String(row.document_id), documentRevision: Number(row.document_revision),
    playbookId: row.playbook_id ? String(row.playbook_id) : null,
    startedAt: String(row.started_at), completedAt: row.completed_at ? String(row.completed_at) : null,
  }
}

function publicRunRow(row) {
  const stopped = interruptedWork([row]).has(String(row.id))
  return {
    id: String(row.id), playbookId: String(row.playbook_id), playbookRevision: Number(row.playbook_revision),
    model: String(row.model || ''), reviewMode: row.review_mode === 'permissive' ? 'permissive' : 'strict',
    reviewScope: row.review_scope === 'issues' ? 'issues' : 'full',
    documentId: String(row.document_id), documentRevision: Number(row.document_revision),
    threadId: row.thread_id ? String(row.thread_id) : null, turnId: row.turn_id ? String(row.turn_id) : null,
    attempts: Number(row.attempts), claimToken: String(row.claim_token || ''),
    status: stopped ? 'interrupted' : String(row.status),
    error: stopped ? INTERRUPTED_RUN_ERROR : row.error ? String(row.error) : null,
    summary: row.summary ? String(row.summary) : null, findings: JSON.parse(row.findings_json || '[]'),
    editedRevision: row.edited_revision ?? null,
    startedAt: String(row.started_at), completedAt: row.completed_at ? String(row.completed_at) : null,
  }
}

function createPlaybookStore({ db, docs, docx }) {
  const getRow = id => db.prepare('SELECT * FROM playbooks WHERE id=?').get(String(id || ''))
  const assertRole = (row, principal, required) => {
    const role = roleOfRow(db, row, principal)
    if (!hasPlaybookRole(role, required)) fail(required === 'owner' ? '只有该规则库的 owner 可以执行此操作' : '可以查看该规则库，但无权修改', 403)
    return role
  }
  const keepWorkAttended = (table, id) => {
    let reported = false
    const heartbeat = setInterval(() => {
      try { db.prepare(`UPDATE ${table} SET updated_at=? WHERE id=? AND status='running'`).run(nowIso(), id) }
      catch (error) { if (!reported) { reported = true; console.warn('[playbooks] heartbeat failed', table, id, error.message) } }
    }, PLAYBOOK_HEARTBEAT_MS)
    heartbeat.unref?.()
    return () => clearInterval(heartbeat)
  }
  const updateImportAttempt = (id, values) =>
    db.prepare(`UPDATE playbook_imports SET ${Object.keys(values).map(k => `${k}=?`).join(',')}, updated_at=? WHERE id=? AND status='running'`)
      .run(...Object.values(values), nowIso(), id).changes > 0
  const finishRun = (id, claimToken, values) => {
    const assignments = { ...values, updated_at: nowIso() }
    return db.prepare(`UPDATE playbook_runs SET ${Object.keys(assignments).map(k => `${k}=?`).join(',')} WHERE id=? AND status='running' AND claim_token=?`)
      .run(...Object.values(assignments), id, claimToken).changes > 0
  }
  return {
    db, docs, docx, getRow, assertRole, keepWorkAttended, updateImportAttempt, finishRun, playbookWorkAttended,
    importRowOf: id => db.prepare('SELECT * FROM playbook_imports WHERE id=?').get(String(id || '')),
    runRowOf: id => db.prepare('SELECT * FROM playbook_runs WHERE id=?').get(String(id || '')),
    roleOf: (row, principal) => roleOfRow(db, row, principal),
    toPublicPlaybook: (row, principal) => toPublicPlaybookRow(db, row, principal),
    publicImport: publicImportRow,
    publicRun: publicRunRow,
  }
}

function savePlaybookOp(store, input) {
  const principal = String(input.principal || 'local'), row = store.getRow(input.id)
  if (!row) fail('规则库不存在', 404)
  store.assertRole(row, principal, 'editor')
  if (!Number.isSafeInteger(Number(input.expectedRevision))) fail('保存需要读取时的规则库版本 expectedRevision')
  const parsed = editablePlaybookSchema.safeParse(input.content)
  if (!parsed.success) fail('规则库包含越界字段或超出字段上限')
  const content = stableIds(parsed.data)
  const updated = store.db.prepare('UPDATE playbooks SET name=?, description=?, content_json=?, revision=revision+1, updated_at=? WHERE id=? AND revision=?')
    .run(content.name.trim() || 'Untitled playbook', content.description, JSON.stringify(content), nowIso(), row.id, Number(input.expectedRevision))
  if (!updated.changes) fail('规则库已有新版本；当前编辑已保留，请重新读取后再保存', 409)
  if (input.visibility !== undefined && ['private', 'organization'].includes(input.visibility)) {
    if (store.roleOf(row, principal) !== 'owner') fail('只有该规则库的 owner 可以修改可见性', 403)
    store.db.prepare('UPDATE playbooks SET visibility=? WHERE id=?').run(input.visibility, row.id)
  }
  return store.toPublicPlaybook(store.getRow(row.id), principal)
}

function sharePlaybookOp(store, input) {
  const principal = String(input.principal || 'local'), row = store.getRow(input.id)
  if (!row) fail('规则库不存在', 404)
  store.assertRole(row, principal, 'owner')
  const targets = (Array.isArray(input.principals) ? input.principals : [input.principal]).map(v => String(v || '').trim()).filter(Boolean)
  if (!targets.length || targets.length > 50) fail('请提供 1–50 个被授权人')
  if (targets.includes(principal)) fail('不能把规则库共享给自己')
  if (!['owner', 'editor', 'viewer', 'deny'].includes(input.role)) fail('角色限 owner/editor/viewer/deny')
  const timestamp = nowIso()
  for (const target of targets) {
    store.db.prepare('INSERT INTO playbook_shares (id, playbook_id, principal, role, created_at) VALUES (?,?,?,?,?) ON CONFLICT(playbook_id, principal) DO UPDATE SET role=excluded.role')
      .run(newId(), row.id, target, input.role, timestamp)
  }
  return store.toPublicPlaybook(store.getRow(row.id), principal)
}

function publishRulebookOp(store, input) {
  const principal = String(input.principal || 'local'), stable = stableIds(playbookContentSchema.parse(input.content))
  const id = input.playbookId || newId(), now = nowIso(), existing = store.getRow(id)
  if (existing) {
    store.assertRole(existing, principal, 'editor')
    store.db.prepare('UPDATE playbooks SET name=?, description=?, content_json=?, columns_json=?, kind=?, revision=revision+1, updated_at=? WHERE id=? AND revision=?')
      .run(stable.name, stable.description, JSON.stringify(stable), input.columns_json ? JSON.stringify(input.columns_json) : existing.columns_json,
        'rulebook', now, id, Number(input.expectedRevision ?? existing.revision))
    const updated = store.db.prepare('SELECT revision FROM playbooks WHERE id=?').get(id)
    store.db.prepare('INSERT INTO playbook_rules_version (playbook_id, revision, content_json, source, source_ref, published_at) VALUES (?,?,?,?,?,?)')
      .run(id, updated.revision, JSON.stringify(stable), 'llm', String(input.sourceRef || ''), now)
    return store.toPublicPlaybook(store.getRow(id), principal)
  }
  store.db.prepare(`INSERT INTO playbooks (id, name, description, content_json, kind, visibility, revision, columns_json, source, source_document_id, source_revision, created_by, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, stable.name, stable.description, JSON.stringify(stable), 'rulebook', 'private', 1,
      input.columns_json ? JSON.stringify(input.columns_json) : null, 'llm',
      input.sampleDocumentId || null, input.sampleRevision ?? null, principal, now, now)
  store.db.prepare('INSERT INTO playbook_rules_version (playbook_id, revision, content_json, source, source_ref, published_at) VALUES (?,?,?,?,?,?)')
    .run(id, 1, JSON.stringify(stable), 'llm', String(input.sourceRef || ''), now)
  return store.toPublicPlaybook(store.getRow(id), principal)
}

export function createPlaybooksService({ db, docs, docx }) {
  initPlaybookTables(db)
  const store = createPlaybookStore({ db, docs, docx })
  const runPlaybookReview = async (input, exec = {}) => executeReviewOp(store, (await beginReviewOp(store, input)).runRow, exec)
  return {
    compileImport: (input, exec = {}) => compileImportOp(store, input, exec),
    run: runPlaybookReview, runPlaybookReview,
    resumeRun: (input, exec = {}) => resumeRunOp(store, input, exec),
    cancelRun: input => cancelRunOp(store, input),
    save: input => savePlaybookOp(store, input),
    share: input => sharePlaybookOp(store, input),
    revokeShare(input) {
      const principal = String(input.principal || 'local'), row = store.getRow(input.id)
      if (!row) fail('规则库不存在', 404)
      store.assertRole(row, principal, 'owner')
      if (!db.prepare('DELETE FROM playbook_shares WHERE playbook_id=? AND principal=?').run(row.id, String(input.target || '')).changes) fail('该授权不存在', 404)
      return store.toPublicPlaybook(store.getRow(row.id), principal)
    },
    get(input) {
      const principal = String(input.principal || 'local'), row = store.getRow(input.id)
      if (!row || !store.roleOf(row, principal)) fail('规则库不存在', 404)
      return store.toPublicPlaybook(row, principal)
    },
    list: () => db.prepare('SELECT * FROM playbooks ORDER BY updated_at DESC').all().map(r => store.toPublicPlaybook(r, 'local')),
    imports() {
      const rows = db.prepare('SELECT * FROM playbook_imports ORDER BY started_at DESC LIMIT 20').all()
      const interrupted = interruptedWork(rows)
      return rows.map(r => publicImportRow(r, interrupted))
    },
    getImport(input) {
      const row = store.importRowOf(input.id)
      if (!row) fail('导入不存在', 404)
      return publicImportRow(row, interruptedWork([row]))
    },
    getRun(input) {
      const row = store.runRowOf(input.id)
      if (!row) fail('审查运行不存在', 404)
      return publicRunRow(row)
    },
    runs: input => db.prepare('SELECT * FROM playbook_runs WHERE playbook_id=? ORDER BY started_at DESC LIMIT 50').all(String(input.playbookId || '')).map(publicRunRow),
    versions: input => db.prepare('SELECT * FROM playbook_rules_version WHERE playbook_id=? ORDER BY seq DESC LIMIT 100').all(String(input.playbookId || '')).map(r => ({
      seq: r.seq, playbookId: r.playbook_id, revision: r.revision, content: parseJson(r.content_json), source: r.source, sourceRef: r.source_ref, publishedAt: r.published_at,
    })),
    publishRulebook: input => publishRulebookOp(store, input),
    loadRuleSnapshot(playbookId) {
      const row = store.getRow(playbookId)
      if (!row) return null
      const parsed = playbookContentSchema.safeParse(parseJson(row.content_json))
      if (!parsed.success) return null
      return { id: row.id, name: row.name, revision: Number(row.revision), content: stableIds(parsed.data), columns: parseJson(row.columns_json) || null, kind: String(row.kind || 'guide') }
    },
    resolveRole, hasPlaybookRole,
  }
}
