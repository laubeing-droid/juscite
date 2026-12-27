/** Advisory matters and service facts belong to the existing case registry. */
import { randomUUID } from 'node:crypto'
import { invalid } from './lib/shared.js'
import { checkRevision, createBufferedRoute, notFound, runImmediate } from './lib/contracts/http.js'
import { requireCalendarDate, normalizeMatterContext } from './workbench.js'
import { getExpansionDetail, mountNonlitMatters } from './lib/contracts/nonlit-matters.js'
import { mountNonlitWorkspace } from './lib/contracts/nonlit-workspace.js'
import { mountDiligence } from './lib/contracts/nonlit-dd.js'

const PROJECT_KINDS = ['advisory', 'nonlit', 'research', 'transaction']
const day = (value, label) => (value === '' || value === undefined ? '' : requireCalendarDate(value, label))
const text = (input, keys) => Object.fromEntries(keys.map((key) => {
  if (input[key] !== undefined && typeof input[key] !== 'string') throw invalid(`${key}须为文本`)
  return [key, (input[key] ?? '').trim()]
}))
const parseArray = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }
const nonlitRev = (row, expected) => checkRevision(row, expected, '修改须携带expectedRevision版本号', '记录已被另一窗口修改，请刷新核对')

function initNonlitTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS nonlit_projects(
    id TEXT PRIMARY KEY,title TEXT NOT NULL,kind TEXT NOT NULL,party_name TEXT NOT NULL,client_id TEXT NOT NULL,case_id TEXT NOT NULL,
    owner TEXT NOT NULL,scope TEXT NOT NULL,notes TEXT NOT NULL,started_on TEXT NOT NULL,ended_on TEXT NOT NULL,status TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS nonlit_services(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,
    service_on TEXT NOT NULL,minutes INTEGER,status TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS nonlit_services_project ON nonlit_services(project_id,created_at)`)
  if (!db.prepare('PRAGMA table_info(nonlit_services)').all().some((c) => c.name === 'deliverables_json')) {
    db.exec("ALTER TABLE nonlit_services ADD COLUMN deliverables_json TEXT NOT NULL DEFAULT '[]'")
  }
  const cols = new Set(db.prepare('PRAGMA table_info(nonlit_projects)').all().map((c) => c.name))
  for (const [column, ddl] of [
    ['settlement_offers_json', "TEXT NOT NULL DEFAULT '[]'"], ['settlement_acceptances_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['stale_flag', 'INTEGER NOT NULL DEFAULT 0'], ['stale_since', "TEXT NOT NULL DEFAULT ''"],
    ['last_update_reason', "TEXT NOT NULL DEFAULT ''"], ['matter_history_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['favorite', 'INTEGER NOT NULL DEFAULT 0'], ['last_opened_at', 'INTEGER'],
    ['context_json', "TEXT NOT NULL DEFAULT '{}'"], ['archive_status', "TEXT NOT NULL DEFAULT 'active'"],
  ]) if (!cols.has(column)) db.exec(`ALTER TABLE nonlit_projects ADD COLUMN ${column} ${ddl}`)
  db.exec(`CREATE TABLE IF NOT EXISTS project_folders(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,parent_id TEXT,title TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_project_folders_project ON project_folders(project_id, parent_id);
    CREATE TABLE IF NOT EXISTS project_documents(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,folder_id TEXT,document_id TEXT NOT NULL,document_revision INTEGER NOT NULL DEFAULT 1,link_kind TEXT NOT NULL CHECK(link_kind IN ('linked','copied')),source_document_id TEXT,created_at INTEGER NOT NULL,UNIQUE(project_id, document_id));
    CREATE INDEX IF NOT EXISTS idx_project_documents_project ON project_documents(project_id, folder_id);
    CREATE TABLE IF NOT EXISTS project_threads(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,thread_id TEXT NOT NULL,selected_refs_json TEXT NOT NULL DEFAULT '[]',UNIQUE(project_id, thread_id));
    CREATE INDEX IF NOT EXISTS idx_project_threads_project ON project_threads(project_id);
    CREATE TABLE IF NOT EXISTS workspace_links(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,resource_kind TEXT NOT NULL CHECK(resource_kind IN ('material','deliverable','thread')),resource_id TEXT NOT NULL,added_at INTEGER NOT NULL,UNIQUE(project_id, resource_kind, resource_id));
    CREATE INDEX IF NOT EXISTS idx_workspace_links_project ON workspace_links(project_id, resource_kind)`)
}

const getProject = (db, id) => {
  const row = db.prepare('SELECT * FROM nonlit_projects WHERE id=?').get(String(id ?? ''))
  if (!row) throw notFound('非诉项目不存在')
  return row
}

function projectCounts(db, id) {
  const parent = getProject(db, id)
  let mailThreads
  try { mailThreads = { available: true, total: db.prepare('SELECT COUNT(*) AS n FROM case_mail_threads WHERE case_id=?').get(parent.case_id).n } }
  catch { mailThreads = { available: false, reason: '邮件面未挂载' } }
  return {
    mailThreads,
    documents: { available: true, total: db.prepare('SELECT COUNT(*) AS n FROM project_documents WHERE project_id=?').get(id).n, folders: db.prepare('SELECT COUNT(*) AS n FROM project_folders WHERE project_id=?').get(id).n },
    threads: { available: true, total: db.prepare('SELECT COUNT(*) AS n FROM project_threads WHERE project_id=?').get(id).n },
    matrices: { available: false, reason: '矩阵计数由矩阵拥有者读面接入' },
  }
}

function projectDetail(db, id) {
  const row = getProject(db, id)
  const settlement_offers = parseArray(row.settlement_offers_json), settlement_acceptances = parseArray(row.settlement_acceptances_json), matter_history = parseArray(row.matter_history_json)
  let workpacks = []
  try { workpacks = db.prepare('SELECT * FROM nonlit_workpacks WHERE owner_type=? AND owner_id=? ORDER BY updated_at DESC, id').all('project', id) } catch { workpacks = [] }
  return {
    project: { ...row, stale_flag: Boolean(row.stale_flag), settlement_offers, settlement_acceptances, matter_history },
    services: db.prepare('SELECT * FROM nonlit_services WHERE project_id=? ORDER BY created_at DESC,id').all(id),
    workpacks,
    links: {
      documents: db.prepare('SELECT * FROM project_documents WHERE project_id=? ORDER BY created_at ASC, id ASC').all(id),
      threads: db.prepare('SELECT * FROM project_threads WHERE project_id=? ORDER BY id ASC').all(id),
    },
    nav: { sections: [{ key: 'workpacks', label: '工作包' }, { key: 'services', label: '服务事项' }, { key: 'reviews', label: '合同审查' }, { key: 'documents', label: '文档' }, { key: 'threads', label: '讨论' }] },
    counts: projectCounts(db, id),
    settlement: { offers: settlement_offers, acceptances: settlement_acceptances },
    stale: { flag: Boolean(row.stale_flag), since: row.stale_since || '', lastUpdateReason: row.last_update_reason || '' },
    history: matter_history,
  }
}

function saveProject(db, cases, clients, input) {
  return runImmediate(db, () => {
    const value = text(input, ['title', 'party_name', 'client_id', 'case_id', 'owner', 'scope', 'notes'])
    if (!PROJECT_KINDS.includes(input.kind) || !['active', 'closed', 'archived'].includes(input.status)) throw invalid('项目类别或状态无效')
    const partyOptional = input.kind === 'research' || input.kind === 'transaction'
    if (!value.title || (!partyOptional && !value.party_name)) throw invalid('请填写项目名称和服务对象')
    if (value.case_id && !cases.get(value.case_id)) throw invalid('关联案件不存在')
    if (value.client_id && !clients.get(value.client_id)) throw invalid('关联当事人不存在')
    Object.assign(value, { kind: input.kind, status: input.status, started_on: day(input.started_on, '服务开始日'), ended_on: day(input.ended_on, '服务结束日') })
    if (value.started_on && value.ended_on && value.ended_on < value.started_on) throw invalid('服务结束日早于开始日')
    const row = input.id ? getProject(db, input.id) : null, id = row?.id || `nonlit_${randomUUID()}`, now = Date.now()
    if (input.context !== undefined) {
      let prevCtx = {}; try { prevCtx = JSON.parse(row?.context_json || '{}') } catch {}
      value.context_json = JSON.stringify({ ...prevCtx, ...normalizeMatterContext(input.context, clients) })
    }
    if (row) {
      nonlitRev(row, input.expectedRevision)
      db.prepare(`UPDATE nonlit_projects SET ${Object.keys(value).map((k) => k + '=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(value), now, id)
    } else {
      db.prepare(`INSERT INTO nonlit_projects(id,${Object.keys(value).join(',')},created_at,updated_at) VALUES(${Array(Object.keys(value).length + 3).fill('?').join(',')})`).run(id, ...Object.values(value), now, now)
    }
    cases.appendAudit(row ? 'nonlit.update' : 'nonlit.create', id, { caseId: value.case_id, kind: value.kind, status: value.status })
    return projectDetail(db, id)
  })
}

function saveService(db, cases, input) {
  return runImmediate(db, () => {
    const parent = getProject(db, input.project_id), value = text(input, ['title', 'body'])
    if (!value.title || !value.body) throw invalid('请填写服务事项和服务记录')
    if (!['open', 'done', 'cancelled'].includes(input.status)) throw invalid('服务状态无效')
    const minutes = input.minutes === '' || input.minutes === null || input.minutes === undefined ? null : input.minutes
    if (minutes !== null && (!Number.isSafeInteger(minutes) || minutes < 0)) throw invalid('时长须为非负整数分钟；未登记可留空')
    const deliverables = Array.isArray(input.deliverables) ? input.deliverables.map((row, idx) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw invalid(`交付物第 ${idx + 1} 项须为对象`)
      const label = typeof row.label === 'string' ? row.label.trim() : ''
      if (!label) throw invalid(`交付物第 ${idx + 1} 项须带 label`)
      const path = typeof row.path === 'string' ? row.path.trim() : '', documentId = typeof row.documentId === 'string' ? row.documentId.trim() : ''
      if (!path && !documentId) throw invalid(`交付物「${label}」须带 path 或 documentId 之一`)
      const kind = row.kind ?? 'report'
      if (!['report', 'checklist'].includes(kind)) throw invalid(`交付物「${label}」kind 闭集 report/checklist`)
      return { label, path, documentId, kind }
    }) : []
    Object.assign(value, { service_on: day(input.service_on, '实际服务日'), minutes, status: input.status, deliverables_json: JSON.stringify(deliverables) })
    let row
    if (input.id) {
      row = db.prepare('SELECT * FROM nonlit_services WHERE id=?').get(input.id)
      if (!row) throw notFound('服务记录不存在')
      if (row.project_id !== parent.id) throw invalid('服务记录不属于该项目')
      nonlitRev(row, input.expectedRevision)
    }
    const id = row?.id || `service_${randomUUID()}`, now = Date.now()
    if (row) db.prepare(`UPDATE nonlit_services SET ${Object.keys(value).map((k) => k + '=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(value), now, id)
    else db.prepare(`INSERT INTO nonlit_services(id,project_id,${Object.keys(value).join(',')},created_at,updated_at) VALUES(${Array(Object.keys(value).length + 4).fill('?').join(',')})`).run(id, parent.id, ...Object.values(value), now, now)
    cases.appendAudit(row ? 'nonlit.service.update' : 'nonlit.service.create', id, { projectId: parent.id, caseId: parent.case_id, status: value.status })
    return projectDetail(db, parent.id)
  })
}

export function mountNonlit(ctx, { cases, clients, access }, evidence = {}) {
  const db = cases.db
  initNonlitTables(db)
  const project = (id) => getProject(db, id), detail = (id) => projectDetail(db, id), transaction = (write) => runImmediate(db, write)
  const route = createBufferedRoute(ctx, '/api/juscite-cases/nonlit', {
    abortMessage: '操作已取消，未保存', passHeaders: true, effectLabel: false,
    onError: (e) => Response.json({ ok: false, code: e.code || 'internal_error', ...(e.code ? { reasonCode: e.code } : {}), message: e.message }, { status: e.status || 500 }),
  })
  route('', ['GET', 'HEAD'], (req) => {
    const q = new URL(req.url).searchParams, query = (q.get('q') || '').toLocaleLowerCase(), kind = q.get('kind') || '', status = q.get('status') || '', caseId = q.get('case_id'), order = q.get('order') || ''
    if ((kind && !PROJECT_KINDS.includes(kind)) || (status && !['active', 'closed', 'archived'].includes(status))) throw invalid('项目筛选条件无效')
    const sqlOrder = order === 'lastOpened' ? 'COALESCE(last_opened_at, updated_at) DESC, id' : 'updated_at DESC, id'
    return { records: db.prepare(`SELECT * FROM nonlit_projects ORDER BY ${sqlOrder}`).all().filter((r) => (!kind || r.kind === kind) && (!status || r.status === status) && (caseId === null || r.case_id === caseId) && (!query || [r.title, r.party_name, r.owner, r.scope].some((v) => v.toLocaleLowerCase().includes(query)))) }
  })
  route('/item', ['GET', 'HEAD'], (req) => detail(new URL(req.url).searchParams.get('id')))
  route('/save', ['POST'], (_, input) => saveProject(db, cases, clients, input))
  route('/services/save', ['POST'], (_, input) => saveService(db, cases, input))
  route('/counts', ['GET', 'HEAD'], (req) => projectCounts(db, new URL(req.url).searchParams.get('id')))
  const state = { db, project, detail, route, revision: nonlitRev, transaction, cases, clients, evidence }
  mountNonlitMatters(state)
  mountNonlitWorkspace(state)
  mountDiligence({ db, project, route, transaction, cases, access, ...evidence })
  return { db, project, detail, route, revision: nonlitRev, transaction, expansionDetail: (id) => getExpansionDetail(db, id), access }
}
