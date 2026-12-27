import { businessRequest } from '../playbooks.js'
import { nowIso } from '../shared/utils.js'

export const API_BASE = '/v1/dsh/plugin-api/api/juscite-'
export const fail = (code, status = 400) => { throw Object.assign(Error(code), { code, docsStatus: status }) }
export const required = value => (typeof value === 'string' && value.trim()) || fail('required_field')
export const team = () => process.env.JUSCITE_TEAM_MODE === '1'
export const parse = row => JSON.parse(row.data)
export const active = item => ['queued', 'running', 'cancelling'].includes(item.status)
export const now = () => nowIso()
export const aggregate = items => items.some(active) ? 'running'
  : items.every(i => i.status === items[0].status) ? items[0].status : 'partial'

export function initActionsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_actions(id TEXT PRIMARY KEY, owner TEXT, library TEXT, data TEXT);
    CREATE TABLE IF NOT EXISTS doc_action_batches(id TEXT PRIMARY KEY, owner TEXT, library TEXT,
      event_key TEXT UNIQUE, status TEXT, data TEXT);
    CREATE TABLE IF NOT EXISTS doc_analyses(id TEXT PRIMARY KEY, owner TEXT, library TEXT, data TEXT);`)
}

async function authorizeScope(libraryId, headers, permission = 'edit') {
  if (typeof libraryId !== 'string') fail('library_required')
  let owner = 'local'
  if (team()) {
    if (!libraryId || !new Headers(headers).get('cookie')) fail('login_required', 403)
    const actor = await businessRequest(API_BASE + 'workspace/team/prefs', undefined, headers)
    if (!actor.ok || !actor.principalId || !actor.organizationId) fail('login_required', 403)
    owner = JSON.stringify([actor.organizationId, actor.principalId])
  }
  if (libraryId) {
    const check = await businessRequest(API_BASE + 'cases/access/check', { resourceType: 'case', resourceId: libraryId, action: permission }, headers)
    if (check.allowed !== true || check.caseId !== libraryId) fail('library_forbidden', 403)
  }
  return { libraryId, owner, headers }
}

export function createActionsContext({ db, docs, annotations, researchRunner, assertOutbound }) {
  initActionsSchema(db)
  const state = { closed: false, live: new Map(), controllers: new Map(), previews: new Map() }
  const transaction = fn => {
    db.exec('SAVEPOINT actions_write')
    try { const value = fn(); db.exec('RELEASE actions_write'); return value }
    catch (error) { db.exec('ROLLBACK TO actions_write; RELEASE actions_write'); throw error }
  }
  const authorize = authorizeScope
  const recheck = async (scope, permission) => {
    const fresh = await authorize(scope.libraryId, scope.headers, permission)
    if (fresh.owner !== scope.owner || state.closed) fail('access_changed', 403)
  }
  const visible = (scope, id) => !!db.prepare("SELECT 1 FROM documents WHERE id=? AND deleted_at='' AND case_id=?").get(id, scope.libraryId)
  const current = (scope, id) => { if (!visible(scope, id)) fail('document_unavailable', 404); return docs.getDocument(id) }
  const select = (scope, input) => {
    const ids = input.wholeLibrary === true
      ? db.prepare("SELECT id FROM documents WHERE case_id=? AND deleted_at='' ORDER BY id").all(scope.libraryId).map(r => r.id)
      : input.documentIds
    if (!Array.isArray(ids) || !ids.length || !ids.every(id => typeof id === 'string')) fail('select_documents')
    return [...new Set(ids)].map(id => current(scope, id))
  }
  const list = (table, scope) => db.prepare('SELECT data FROM ' + table + ' WHERE owner=? AND library=? ORDER BY rowid DESC').all(scope.owner, scope.libraryId).map(parse)
  const byId = (table, scope, id) => {
    const row = db.prepare('SELECT data FROM ' + table + ' WHERE owner=? AND library=? AND id=?').get(scope.owner, scope.libraryId, required(id))
    if (!row) fail('not_found', 404)
    return parse(row)
  }
  const getAction = (scope, id) => byId('doc_actions', scope, id)
  const listActions = scope => list('doc_actions', scope)
  const saveConfig = (scope, config, input) => {
    if (input.id !== undefined) required(input.id)
    const prior = input.id && getAction(scope, input.id)
    if (prior && (prior.version !== input.version || prior.kind !== config.kind)) fail('action_version_conflict', 409)
    const value = { ...config, name: required(input.name), libraryId: scope.libraryId, version: (prior?.version || 0) + 1 }
    db.prepare('INSERT INTO doc_actions VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(value.id, scope.owner, scope.libraryId, JSON.stringify(value))
    return value
  }
  const material = (scope, item) => {
    const doc = current(scope, item.documentId)
    if (doc.revision === item.sourceRevision) return doc
    return db.prepare('SELECT title,content,revision FROM doc_versions WHERE document_id=? AND revision=?').get(doc.id, item.sourceRevision) || fail('source_revision_missing')
  }
  const persist = (batch) => {
    if (state.closed) return
    batch.status = aggregate(batch.items)
    db.prepare('UPDATE doc_action_batches SET status=?,data=? WHERE id=?').run(batch.status, JSON.stringify(batch), batch.id)
  }
  return {
    db, docs, annotations, researchRunner, assertOutbound, state, transaction, authorize, recheck,
    visible, current, select, list, byId, getAction, listActions, saveConfig, material, persist,
  }
}

export async function threadMessages(scope, id) {
  const thread = await businessRequest('/v1/threads/' + encodeURIComponent(required(id)), undefined, scope.headers)
  if (!scope.libraryId || thread.id !== id || thread.caseId !== scope.libraryId) fail('thread_unbound', 403)
  return thread.turns.filter(turn => turn.threadId === id && !turn.background && turn.status === 'completed')
    .flatMap(turn => turn.items.filter(i => i.id && i.kind === 'user_message' && !i.background && i.text))
}

export async function runnerReady(c, headers) {
  if (!c.researchRunner) return false
  try {
    const result = await businessRequest(API_BASE + 'workspace/diagnostics/health', undefined, headers, AbortSignal.timeout(5000))
    return result.status === 'ok'
  } catch (error) {
    if (!error?.message) throw error
    return false
  }
}
