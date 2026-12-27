/**
 * Due diligence core routes & electronic classification for nonlit.js.
 */
import { createHash, randomUUID } from 'node:crypto'
import { NamedApiError, invalid } from '../shared.js'
import { revConflict } from './http.js'
import { businessRequest } from '../../leads.js'
import { requireCalendarDate } from '../../workbench.js'
import { handleDdBatch, handleDdExport, handleDdFollow, handleDdImport, handleDdReport, handleDdRound } from './nonlit-dd-ops.js'

const closingActions = ['consent', 'shareholder_resolution', 'board_resolution', 'regulatory', 'release', 'payoff', 'escrow']
const issueRules = [
  ['控制权变更', /控制权变更|change[- ]of[- ]control/i, 'consent'],
  ['所有权', /所有权|权属|ownership/i],
  ['转让限制', /限制转让|不得转让|assignment restriction/i, 'consent'],
  ['排他与定价', /排他|独家|竞业|最惠|exclusivity|non-compete|most favored/i],
  ['终止与赔偿', /终止权|解除权|赔偿|termination|indemni/i],
  ['股权和组织', /股权结构|期权|优先购买权|cap table|warrants|ROFR/i],
  ['董事决议', /董事会决议|board (approval|consent)/i, 'board_resolution'],
  ['股东决议', /股东会?决议|shareholder approval/i, 'shareholder_resolution'],
  ['许可风险', /未获许可|无证经营|许可已过期/, 'regulatory'],
  ['监管', /监管|审批|牌照|regulatory/i, 'regulatory'],
  ['解除担保', /解除担保|解押|release of lien/i, 'release'],
  ['清偿', /清偿|payoff/i, 'payoff'],
  ['托管', /托管|escrow/i, 'escrow'],
  ['知识产权', /专利|许可协议|开源|商标|patent|open source|trademark/i],
  ['劳动用工', /用工|劳动争议|employment|classification risk/i],
  ['争议与合规', /诉讼|仲裁|调查|litigation|arbitration/i],
]
const day = (value, label) => (value === '' || value === undefined ? '' : requireCalendarDate(value, label))
const text = (input, keys) => Object.fromEntries(keys.map((key) => {
  if (input[key] !== undefined && typeof input[key] !== 'string') throw invalid(`${key}须为文本`)
  return [key, (input[key] ?? '').trim()]
}))
const requiredText = (value) => { if (typeof value !== 'string' || !value.trim()) throw invalid('必填文字不能为空'); return value.trim() }
const keyOf = (fields) => createHash('sha256').update(JSON.stringify(fields)).digest('hex')

const rowsOf = (row, o) => o.get('workspace/electronic/rows?' + new URLSearchParams({
  caseId: o.caseId, sourceId: requiredText(row.sourceId), table: requiredText(row.table), offset: row.offset, limit: row.limit, revision: row.expectedRevision,
}))

async function readElectronicRow(row, o) {
  if (!Number.isSafeInteger(row.expectedRevision) || !Number.isSafeInteger(row.originalRowNumber)) throw invalid('缺少源版本或行号')
  const profile = await o.get('workspace/electronic/profile?' + new URLSearchParams({ caseId: o.caseId, sourceId: row.sourceId }))
  const offset = row.originalRowNumber - (profile.kind === 'sqlite' ? 1 : 2)
  if (profile.source.caseId !== o.caseId || offset < 0) throw invalid('源或行号不属于当前案件')
  if (profile.revision !== row.expectedRevision) throw revConflict('来源已换版')
  const page = await rowsOf({ ...row, offset, limit: 1 }, o), original = page.rows[0]
  if (!original || original.sourceId !== row.sourceId || original.revision !== row.expectedRevision || original.table !== row.table || original.originalRowNumber !== row.originalRowNumber) throw invalid('原始行不可定位')
  return { ...original, expectedRevision: original.revision, columns: page.columns, fingerprint: profile.source.fingerprint }
}

const listClasses = (db, evidenceStore, o) => db.prepare('SELECT * FROM dd_classifications WHERE project_id=? AND case_id=? ORDER BY rowid')
  .all(o.projectId, o.caseId).map((r) => ({ ...JSON.parse(r.entry), id: r.id, status: r.status, evidenceId: evidenceStore.get('ev_' + r.id)?.id }))

async function verifyList(db, evidenceStore, input, o) {
  if (!Array.isArray(input.ids) || !input.ids.length) throw invalid('请明确选择候选项')
  const all = new Map(listClasses(db, evidenceStore, o).map((item) => [item.id, item])), seen = new Set(), checks = []
  for (const id of input.ids) {
    const row = all.get(id)
    let st = 'matched'
    if (!row || row.status !== 'candidate') st = 'missing'
    else if (seen.has(id)) st = 'duplicate'
    else if (!row.purpose?.trim()) st = 'empty_purpose'
    else {
      try {
        const source = await readElectronicRow(row, o)
        if (source.fingerprint !== row.fingerprint || JSON.stringify(source.values) !== JSON.stringify(row.values)) st = 'stale'
      } catch (error) { o.signal.throwIfAborted(); st = error.status === 409 ? 'stale' : 'unverified' }
    }
    seen.add(id); checks.push({ id, state: st, authenticity: 'UNKNOWN' })
  }
  return { checks, notice: '仅核对来源、版本和行内容。真实性、合法性与关联性待核。' }
}

const receiptsOf = (db, id) => db.prepare("SELECT * FROM dd_receipts WHERE request_id=? AND read_status!='superseded' ORDER BY rowid").all(id).map((r) => ({ ...r, attributes: JSON.parse(r.attributes) }))

function ddState(db, id) {
  const rows = receiptsOf(db, id)
  const issues = db.prepare("SELECT i.* FROM dd_issues i JOIN dd_receipts r ON r.id=i.receipt_id WHERE r.request_id=? AND r.read_status!='superseded' ORDER BY i.rowid")
    .all(id).map((i) => ({ ...JSON.parse(i.issue_json), id: i.id, severity: i.severity, materiality: JSON.parse(i.materiality_json) }))
  const batches = db.prepare('SELECT * FROM dd_batches WHERE request_id=? ORDER BY rowid DESC').all(id).map((batch) => {
    const manifest = JSON.parse(batch.manifest), results = JSON.parse(batch.results), samples = JSON.parse(batch.qa_sample_json)
    const missing = manifest.rows.filter((r) => !results.some((item) => item.row === r.row))
    const reviewed = new Set(samples.flatMap((s) => s.entries.map((i) => i.row)))
    return {
      id: batch.id, revision: batch.revision, manifest, results, samples, total: manifest.rows.length,
      returned: results.length, notReturned: missing.length, missing, unchecked: results.filter((r) => !reviewed.has(r.row)).length,
      stale: manifest.rows.some((r) => !rows.some((x) => x.id === r.receiptId)),
    }
  })
  const cursors = db.prepare('SELECT source,version,updated_at FROM dd_vdr_cursors WHERE request_id=?').all(id)
  const report = Object.create(null), links = Object.create(null), closing = []
  for (const issue of issues) {
    ;(report[issue.category] ??= []).push(issue.id)
    for (const key of [issue.clauseId, issue.cpRef, issue.compensationRef, issue.reportRef]) if (key) (links[key] ??= []).push(issue.id)
    for (const action of issue.actions) closing.push({ issueId: issue.id, action })
  }
  const history = db.prepare('SELECT entry FROM dd_rounds WHERE request_id=? ORDER BY rowid').all(id).map((r) => JSON.parse(r.entry))
  const coverage = [...new Map(history.map((e) => [e.id, { ...e }])).values()]
  for (const item of coverage) if (item.sources.some((s) => !rows.some((r) => r.id === s.id))) { item.coverage = '换版待核'; item.check = '待核' }
  const reports = db.prepare("SELECT revision,json_extract(snapshot,'$.stage') AS stage FROM dd_reports WHERE request_id=? ORDER BY revision DESC").all(id)
  return {
    history, coverage, reports, receipts: rows, issues, batches, cursors, report, links, closing,
    total: rows.length, reviewed: rows.filter((r) => r.read_status === 'reviewed').length, unreadable: rows.filter((r) => r.read_status === 'unreadable').length,
  }
}

async function readDdDocument(o, id, revision) {
  const doc = (await o.get('docs/documents/get?' + new URLSearchParams({ id: requiredText(id) }))).document
  if (!doc || doc.id !== id || doc.case_id !== o.caseId || doc.deleted_at || !Number.isSafeInteger(doc.revision)) throw invalid('材料不属于当前案件或已删除')
  if (revision !== undefined && doc.revision !== revision) throw revConflict('材料已换版，请重新登记收件')
  return doc
}

function receiveDdDoc(db, o, doc, attributes) {
  const old = db.prepare('SELECT id,read_status,material_revision FROM dd_receipts WHERE request_id=? AND material_id=? ORDER BY material_revision DESC LIMIT 1').get(o.dd.id, doc.id)
  if (old?.material_revision === doc.revision) return
  if (old?.material_revision > doc.revision) throw revConflict('不能退回旧材料版本')
  if (old) db.prepare("UPDATE dd_receipts SET read_status='superseded' WHERE id=?").run(old.id)
  db.prepare("INSERT INTO dd_receipts VALUES(?,?,?,?,?,'not_read','pending',?)").run(randomUUID(), o.dd.id, doc.id, doc.revision, doc.title, JSON.stringify(attributes))
}

function scanDocFindings(doc, row, scope) {
  const hits = [], { amount, exception } = row.attributes, threshold = scope.threshold
  const basis = { amount, threshold, structure: scope.structure, exception, monetary: amount == null || threshold == null ? 'UNKNOWN' : amount >= threshold ? 'above' : 'below' }
  const add = (category, match, actions = []) => {
    const start = match.index, end = start + match[0].length
    hits.push({
      id: keyOf([row.id, category, start]), category, source: { id: doc.id, revision: doc.revision, start, end },
      material: doc.content.slice(start, end), management: '', verification: '待核', judgment: '', actions, materiality: { ...basis, nonMonetary: category !== '金额门槛' },
    })
  }
  for (const [category, pattern, action] of issueRules) { const match = pattern.exec(doc.content); if (match) add(category, match, action ? [action] : []) }
  if (exception || basis.monetary === 'above') add(exception ? '律师例外' : '金额门槛', { index: 0, 0: doc.content.slice(0, 120) })
  return hits
}

async function handleDdIssues(db, transaction, input, o) {
  const all = receiptsOf(db, o.dd.id)
  if (input.issueId) {
    const item = ddState(db, o.dd.id).issues.find((i) => i.id === input.issueId)
    if (!item) throw invalid('问题不属于当前请求')
    const doc = await readDdDocument(o, item.source.id, item.source.revision)
    if (doc.content.slice(item.source.start, item.source.end) !== item.material) throw revConflict('引语不符')
    const update = text(input, ['management', 'verification', 'judgment', 'clauseId', 'cpRef', 'reportRef', 'compensationRef', 'severity', 'cpVersion', 'compensationVersion', 'impact', 'recommendation', 'limits', 'risk', 'urgency', 'control', 'probability', 'handling', 'basis', 'proposal', 'decision'])
    if (update.clauseId && !db.prepare('SELECT c.id FROM case_contract_clauses c JOIN deal_contracts t ON c.contract_id=t.id JOIN contract_deals d ON t.deal_id=d.id WHERE c.id=? AND d.case_id=?').get(update.clauseId, o.caseId)) throw invalid('条款不属于本案')
    if (!Array.isArray(input.actions) || input.actions.some((a) => !closingActions.includes(a))) throw invalid('交割动作无效')
    if (!['pending', 'red', 'yellow', 'green'].includes(update.severity)) throw invalid('风险分级无效')
    if (input.approved === true && (!update.basis || !update.judgment || update.severity === 'pending')) throw invalid('人审定级请填判断、等级及依据')
    update.approved = input.approved === true; update.revision = (item.revision ?? 0) + 1
    if (input.expectedRevision !== undefined && input.expectedRevision !== update.revision - 1) throw revConflict('问题已变更')
    db.prepare('UPDATE dd_issues SET issue_json=?,severity=? WHERE id=?').run(JSON.stringify({ ...item, ...update, actions: [...new Set(input.actions)], operator: o.actor }), update.severity, item.id)
    return ddState(db, o.dd.id)
  }
  const scope = JSON.parse(o.dd.scope_json)
  for (const row of all) {
    if (row.read_status === 'reviewed' || (input.receiptId && row.id !== input.receiptId)) continue
    const doc = await readDdDocument(o, row.material_id, row.material_revision)
    const readable = typeof doc.content === 'string' && doc.content.trim(), hits = readable ? scanDocFindings(doc, row, scope) : []
    transaction(() => {
      if (!db.prepare("UPDATE dd_receipts SET read_status=? WHERE id=? AND read_status NOT IN ('reviewed','superseded')").run(readable ? 'reviewed' : 'unreadable', row.id).changes) return
      for (const item of hits) db.prepare("INSERT INTO dd_issues VALUES(?,?,?,'pending',?)").run(item.id, row.id, JSON.stringify(item), JSON.stringify(item.materiality))
    })
  }
  return ddState(db, o.dd.id)
}

function makeDdRegister({ db, project, route, cases, access }) {
  return (name, handler) => route('/dd/' + name, ['POST'], async (request, input, headers) => {
    const matter = project(input.projectId), caseId = matter.case_id
    if (!caseId || !cases.get(caseId) || (input.caseId && input.caseId !== caseId)) throw invalid('请先关联有效案件')
    const run = async (actor) => {
      const action = ['requests', 'verify', 'sources', 'rows', 'clauses', 'documents'].includes(name) ? 'view' : ['adopt', 'export'].includes(name) ? 'export' : 'edit'
      if (access) await access.must(caseId, action)
      const ensure = () => { request.signal.throwIfAborted(); if (project(matter.id).case_id !== caseId || !cases.get(caseId)) throw revConflict('关联案件已变更') }
      const get = async (path, body) => { const res = await businessRequest('/v1/dsh/plugin-api/api/juscite-' + path, body, headers, request.signal); ensure(); return res }
      const owner = { caseId, projectId: matter.id, actor: actor.principalId, get, ensure, signal: request.signal, headers }
      if (!['classify', 'generate', 'verify', 'adopt', 'sources', 'rows', 'requests', 'save', 'documents', 'clauses'].includes(name)) {
        owner.dd = db.prepare('SELECT * FROM dd_requests WHERE id=? AND project_id=? AND case_id=?').get(requiredText(input.requestId), matter.id, caseId)
        if (!owner.dd) throw invalid('尽调请求不属于当前项目')
      }
      ensure()
      return handler(input, owner)
    }
    if (access) return access.asActor(request.signal, run)
    if (process.env.JUSCITE_TEAM_MODE === '1') throw new NamedApiError('forbidden', '团队权限服务不可用', 403)
    return run({ principalId: 'local' })
  })
}

function mountDdElectronicRoutes(register, { db, transaction, evidenceStore, saveRows }) {
  register('sources', async (_, o) => {
    const { sources } = await o.get('workspace/electronic/sources?' + new URLSearchParams({ caseId: o.caseId }))
    return { sources: sources.filter((s) => s.caseId === o.caseId).map(({ id, fileName, revision, kind }) => ({ id, fileName, revision, kind })) }
  })
  register('rows', async (input, o) => {
    const profile = await o.get('workspace/electronic/profile?' + new URLSearchParams({ caseId: o.caseId, sourceId: input.sourceId }))
    if (profile.source.caseId !== o.caseId || !profile.supported) throw invalid('来源不可用')
    const table = input.table || profile.tables[0]?.name, page = await rowsOf({ ...input, table, offset: input.offset ?? 0, limit: 50 }, o)
    return { tables: profile.tables, table, rows: page.rows, total: page.total, nextOffset: page.nextOffset, offset: page.offset }
  })
  register('classify', async ({ rows }, o) => {
    if (!Array.isArray(rows) || !rows.length) throw invalid('请选择来源行')
    const items = []
    for (const row of rows) {
      const source = await readElectronicRow(row, o), category = requiredText(row.category), reason = requiredText(row.reason), purpose = requiredText(row.purpose)
      const id = keyOf([o.caseId, o.projectId, source.sourceId, source.revision, source.table, source.originalRowNumber, category, purpose])
      if (items.some((i) => i.id === id)) throw invalid('重复引用同一来源行和目的')
      items.push({ id, entry: JSON.stringify({ ...source, category, reason, purpose, actor: o.actor }) })
    }
    return transaction(() => {
      for (const { id, entry } of items) db.prepare("INSERT OR IGNORE INTO dd_classifications VALUES(?,?,?,?,'classified')").run(id, o.projectId, o.caseId, entry)
      return { items: listClasses(db, evidenceStore, o) }
    })
  })
  register('generate', (_, o) => {
    db.prepare("UPDATE dd_classifications SET status='candidate' WHERE project_id=? AND case_id=? AND status='classified'").run(o.projectId, o.caseId)
    return { items: listClasses(db, evidenceStore, o) }
  })
  register('verify', (input, o) => verifyList(db, evidenceStore, input, o))
  register('adopt', async (input, o) => {
    if (input.confirm !== true) throw invalid('须律师确认采纳')
    const result = await verifyList(db, evidenceStore, input, o)
    if (result.checks.some((c) => c.state !== 'matched')) throw revConflict('存在失效、重复或不可核验的候选行')
    const rows = listClasses(db, evidenceStore, o).filter((item) => input.ids.includes(item.id))
    o.ensure()
    saveRows(o.caseId, rows.map(({ evidenceId, ...row }) => ({ id: 'ev_' + row.id, name: row.category + ' · ' + row.table + ' 第' + row.originalRowNumber + '行', content: JSON.stringify({ ...row, caseId: o.caseId, adoptedBy: o.actor, notice: result.notice }, null, 2) })))
    return { ...result, items: listClasses(db, evidenceStore, o) }
  })
}

function mountDdCoreRoutes(register, { db, transaction, evidenceStore }) {
  register('requests', (input, o) => {
    const requests = db.prepare('SELECT * FROM dd_requests WHERE project_id=? AND case_id=? ORDER BY rowid DESC').all(o.projectId, o.caseId)
    const selected = input.requestId ? requests.find((r) => r.id === input.requestId) : requests[0]
    return { requests, selected, items: listClasses(db, evidenceStore, o), ...(selected ? ddState(db, selected.id) : {}) }
  })
  register('save', (input, o) => {
    const id = randomUUID(), threshold = input.threshold ?? null
    if (threshold !== null && (!Number.isFinite(threshold) || threshold < 0)) throw invalid('交易金额门槛无效')
    const scope = { threshold, ...text(input, ['structure', 'exceptions', 'jurisdiction', 'objective', 'scope', 'method', 'owner', 'deadline', 'papers', 'limitations', 'policy']), asOf: day(input.asOf, '调查基准日') || null, version: 1 }
    if (input.copyFrom) {
      const src = db.prepare('SELECT scope_json FROM dd_requests WHERE id=? AND project_id=? AND case_id=?').get(input.copyFrom, o.projectId, o.caseId)
      if (!src) throw invalid('计划来源不属于当前项目')
      scope.copyFrom = input.copyFrom; scope.version = JSON.parse(src.scope_json).version + 1
    }
    db.prepare("INSERT INTO dd_requests VALUES(?,?,?,?,?,'open',?)").run(id, o.projectId, o.caseId, requiredText(input.title), JSON.stringify(scope), Date.now())
    return { requestId: id }
  })
  register('receipt', async (input, o) => {
    if (!Array.isArray(input.materials) || !input.materials.length) throw invalid('请提供材料 ID')
    const received = []
    for (const item of input.materials) {
      const doc = await readDdDocument(o, item.id, item.revision)
      if (item.amount != null && (!Number.isFinite(item.amount) || item.amount < 0)) throw invalid('金额必须为非负数或留空')
      received.push([doc, { amount: item.amount ?? null, exception: item.exception || '', operator: o.actor }])
    }
    transaction(() => { for (const [doc, attrs] of received) receiveDdDoc(db, o, doc, attrs) })
    return ddState(db, o.dd.id)
  })
  register('documents', async (_, o) => {
    const { documents } = await o.get('docs/documents?' + new URLSearchParams({ caseId: o.caseId, limit: '200' }))
    return { documents: documents.filter((d) => d.case_id === o.caseId && !d.deleted_at).map(({ id, revision, title }) => ({ id, revision, title })), truncated: documents.length === 200 }
  })
  register('vdr', async (_, o) => {
    const source = 'docs:' + o.caseId, cursor = db.prepare('SELECT * FROM dd_vdr_cursors WHERE request_id=? AND source=?').get(o.dd.id, source)
    const { documents } = await o.get('docs/documents?' + new URLSearchParams({ caseId: o.caseId, limit: '200' }))
    if (!Array.isArray(documents) || documents.length >= 200) throw revConflict('清单不完整，未推进游标。请按材料编号分批核对')
    const prior = cursor ? new Map(JSON.parse(cursor.cursor_json)) : new Map(receiptsOf(db, o.dd.id).map((r) => [r.material_id, r.material_revision])), changes = []
    for (const doc of documents) {
      if (!doc?.id || doc.case_id !== o.caseId || doc.deleted_at || !Number.isSafeInteger(doc.revision)) throw invalid('清单归属或版本不明')
      if (prior.get(doc.id) !== doc.revision) changes.push(doc)
    }
    transaction(() => {
      if ((db.prepare('SELECT version FROM dd_vdr_cursors WHERE request_id=? AND source=?').get(o.dd.id, source)?.version ?? 0) !== (cursor?.version ?? 0)) throw revConflict('游标已更新')
      for (const doc of changes) receiveDdDoc(db, o, doc, { amount: null, operator: o.actor })
      db.prepare('INSERT OR REPLACE INTO dd_vdr_cursors VALUES(?,?,?,?,?)').run(o.dd.id, source, JSON.stringify(documents.map((d) => [d.id, d.revision])), (cursor?.version ?? 0) + 1, Date.now())
    })
    return { ...ddState(db, o.dd.id), changes: changes.map((d) => ({ id: d.id, revision: d.revision, status: 'not_read' })) }
  })
}

export function mountDiligence(deps) {
  const { db, transaction } = deps
  db.exec([
    'CREATE TABLE IF NOT EXISTS dd_classifications(id TEXT PRIMARY KEY,project_id TEXT,case_id TEXT,entry TEXT,status TEXT)',
    'CREATE TABLE IF NOT EXISTS dd_rounds(request_id TEXT,item_id TEXT,revision INTEGER,entry TEXT,PRIMARY KEY(request_id,item_id,revision))',
    'CREATE TABLE IF NOT EXISTS dd_reports(request_id TEXT,revision INTEGER,snapshot TEXT,PRIMARY KEY(request_id,revision))',
    'CREATE TABLE IF NOT EXISTS dd_requests(id TEXT PRIMARY KEY,project_id TEXT,case_id TEXT,title TEXT,scope_json TEXT,status TEXT,created_at INTEGER)',
    'CREATE TABLE IF NOT EXISTS dd_receipts(id TEXT PRIMARY KEY,request_id TEXT,material_id TEXT,material_revision INTEGER,title TEXT,read_status TEXT,verified_status TEXT,attributes TEXT,UNIQUE(request_id,material_id,material_revision))',
    'CREATE TABLE IF NOT EXISTS dd_issues(id TEXT PRIMARY KEY,receipt_id TEXT,issue_json TEXT,severity TEXT,materiality_json TEXT)',
    'CREATE TABLE IF NOT EXISTS dd_batches(id TEXT PRIMARY KEY,request_id TEXT,manifest TEXT,results TEXT,qa_sample_json TEXT,revision INTEGER)',
    'CREATE TABLE IF NOT EXISTS dd_vdr_cursors(request_id TEXT,source TEXT,cursor_json TEXT,version INTEGER,updated_at INTEGER,PRIMARY KEY(request_id,source))',
  ].join(';'))
  const register = makeDdRegister(deps)
  const opsCtx = { db, receipts: (id) => receiptsOf(db, id), state: (id) => ddState(db, id), document: readDdDocument, issueRules }
  mountDdElectronicRoutes(register, deps)
  mountDdCoreRoutes(register, deps)
  register('issues', (input, o) => handleDdIssues(db, transaction, input, o))
  register('clauses', (_, o) => ({ clauses: db.prepare('SELECT c.id,c.clause_key,t.name FROM case_contract_clauses c JOIN deal_contracts t ON t.id=c.contract_id JOIN contract_deals d ON d.id=t.deal_id WHERE d.case_id=?').all(o.caseId) }))
  register('review', async (input, o) => {
    const row = receiptsOf(db, o.dd.id).find((r) => r.id === input.receiptId)
    if (!row || row.read_status !== 'reviewed' || input.confirm !== true) throw invalid('请先核读材料')
    const doc = await readDdDocument(o, row.material_id, row.material_revision), basis = requiredText(input.basis)
    if (!doc.content.includes(basis)) throw invalid('核对引语在原件中不存在')
    db.prepare("UPDATE dd_receipts SET verified_status='confirmed',attributes=? WHERE id=? AND read_status='reviewed'").run(JSON.stringify({ ...row.attributes, verification: { basis, operator: o.actor, at: Date.now() } }), row.id)
    return ddState(db, o.dd.id)
  })
  register('round', (input, o) => handleDdRound(opsCtx, input, o))
  register('follow', (input, o) => handleDdFollow(opsCtx, input, o))
  register('report', (input, o) => handleDdReport(opsCtx, input, o))
  register('export', (input, o) => handleDdExport(opsCtx, input, o))
  register('batch', (input, o) => handleDdBatch(opsCtx, input, o))
  register('import', (input, o) => handleDdImport(opsCtx, input, o))
}
