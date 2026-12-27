import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { invalid } from './lib/shared.js'
import { notFound, revConflict, runImmediate } from './lib/contracts/http.js'
import { requireCalendarDate } from './workbench.js'

const keys = ['clientId', 'jurisdiction', 'entityType', 'filingType', 'period']
const today = () => new Date().toLocaleDateString('sv-SE')
const csvCell = (value) => {
  const text = String(value ?? '')
  return '"' + (/^[\s\uFEFF]*[=+@\-\t\r\n＝＋－＠]/u.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'
}

export function healthCheck(row, asOf, { dormantYears = 5, certificateMonths = 12 } = {}) {
  const days = row.dueDate ? (Date.parse(row.dueDate) - Date.parse(asOf)) / 86400000 : null
  const status = row.entityType === 'unknown' ? 'unknown' : row.lastFiledOn && row.lastFiledOn <= asOf && row.evidenceRef ? 'filed'
    : days === null ? 'unknown' : days < 0 ? 'overdue_unverified' : 'pending'
  const flags = []
  if (row.lastActive && Date.parse(asOf) >= Date.parse(row.lastActive.replace(/^\d{4}/, (y) => String(Number(y) + dormantYears)))) flags.push('沉睡待核')
  if (row.certificateDate) {
    const d = new Date(row.certificateDate)
    d.setUTCMonth(d.getUTCMonth() + certificateMonths)
    if (d.getTime() <= Date.parse(asOf)) flags.push('证书日期待核')
  }
  if (status === 'overdue_unverified') flags.push('待核是否已报')
  return { ...row, status, flags, days, window: status === 'pending' ? [30, 60, 90].find((n) => days <= n) ?? null : null }
}

export async function importAgentReport(q, signal) {
  const kind = q.filename?.split('.').pop().toLowerCase()
  if (!['csv', 'xlsx', 'pdf'].includes(kind) || typeof q.base64 !== 'string' || q.base64.length > 16 * 1024 * 1024) throw invalid('请选择有效 CSV、XLSX 或文字表格 PDF')
  const data = Buffer.from(q.base64, 'base64')
  if (!data.length || data.toString('base64') !== q.base64) throw invalid('文件内容无效')
  const python = process.env.JUSCITE_OFFICE_PYTHON || (process.platform === 'win32' ? 'py' : 'python3')
  return new Promise((resolve, reject) => {
    const child = execFile(python, ['-X', 'utf8', fileURLToPath(new URL('./entity-report.py', import.meta.url)), kind],
      { windowsHide: true, signal, timeout: 30000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) return reject(invalid('报告读取失败，请检查文书环境及表头。' + stderr?.split('\n').at(-2)))
        try { resolve(JSON.parse(stdout)) } catch { reject(invalid('报告解析器返回无效内容')) }
      })
    child.stdin.on('error', reject)
    child.stdin.end(data)
  })
}

function entitySubjects(db, clients, caseId) {
  return db.prepare("SELECT client_id FROM case_parties WHERE case_id=? AND client_id<>'' UNION SELECT client_id FROM nonlit_projects WHERE case_id=? AND client_id<>''")
    .all(caseId, caseId).map((r) => clients.get(r.client_id)).filter(Boolean).map((c) => ({ id: c.id, name: c.name, registrationNo: c.profile.creditCode || c.profile.idNumber || '' }))
}

const pendingReports = (db, caseId) =>
  db.prepare('SELECT snapshot FROM entity_report_rows WHERE case_id=? AND accepted_id IS NULL').all(caseId).map((r) => JSON.parse(r.snapshot))

function listEntityFilings(db, clients, q) {
  const people = entitySubjects(db, clients, q.caseId)
  const asOf = requireCalendarDate(q.asOf || today(), '检查日')
  const thresholds = { dormantYears: Number(q.dormantYears || 5), certificateMonths: Number(q.certificateMonths || 12) }
  if (Object.values(thresholds).some((n) => !Number.isSafeInteger(n) || n < 1 || n > 120)) throw invalid('检查阈值需为 1 至 120 的整数')
  const items = db.prepare('SELECT snapshot FROM entity_filings WHERE case_id=? ORDER BY client_id,period').all(q.caseId)
    .map((r) => JSON.parse(r.snapshot)).filter((r) => people.some((p) => p.id === r.clientId)).map((row) => healthCheck(row, asOf, thresholds))
  return { subjects: people, asOf, items, thresholds, candidates: pendingReports(db, q.caseId) }
}

async function importEntityReportRows(db, clients, q, { signal, check }) {
  const rows = await importAgentReport(q, signal)
  await check()
  const people = entitySubjects(db, clients, q.caseId)
  const candidates = rows.map((row) => {
    const hasKey = !!(row.clientId || row.registrationNo)
    const matches = hasKey ? people.filter((p) => (!row.clientId || row.clientId === p.id) && (!row.registrationNo || row.registrationNo === p.registrationNo)) : []
    return { id: randomUUID(), source: q.filename, row, matchedId: matches.length === 1 ? matches[0].id : null, needsReview: true }
  })
  return runImmediate(db, () => {
    const insert = db.prepare('INSERT INTO entity_report_rows VALUES(?,?,?,NULL)')
    for (const row of candidates) insert.run(row.id, q.caseId, JSON.stringify(row))
    return { candidates }
  })
}

function saveEntityFiling(db, clients, q, { actor }) {
  const subject = entitySubjects(db, clients, q.caseId).find((p) => p.id === q.clientId)
  if (!subject || !keys.every((k) => typeof q[k] === 'string' && q[k].trim() === q[k] && q[k])) throw invalid('请核实本案主体、管辖、类型、申报事项和期间')
  const candidate = q.candidateId && pendingReports(db, q.caseId).find((c) => c.id === q.candidateId)
  if (q.candidateId && (!candidate || q.confirm !== true || (candidate.matchedId && candidate.matchedId !== q.clientId))) throw revConflict('请重新核对报告主体和候选')
  const fields = Object.fromEntries(keys.map((k) => [k, q[k]]))
  for (const key of ['dueDate', 'lastFiledOn', 'verifiedOn', 'lastActive', 'certificateDate']) fields[key] = q[key] ? requireCalendarDate(q[key], key) : ''
  for (const key of ['feeSource', 'basis', 'evidenceRef']) fields[key] = String(q[key] || '').trim()
  if ((fields.lastFiledOn || fields.evidenceRef || q.status === 'filed') && (!fields.lastFiledOn || fields.lastFiledOn > today() || !fields.evidenceRef || q.confirm !== true)) {
    throw invalid('已报须确认实际日期与回执依据')
  }
  if (fields.verifiedOn > today()) throw invalid('核实日期不能晚于今天')
  if (fields.dueDate && !fields.basis) throw invalid('请填写本类型的期限依据')
  return runImmediate(db, () => {
    const old = db.prepare('SELECT * FROM entity_filings WHERE client_id=? AND jurisdiction=? AND entity_type=? AND filing_type=? AND period=?').get(...keys.map((k) => q[k]))
    if ((old && old.case_id !== q.caseId) || (q.id && q.id !== old?.id) || q.expectedRevision !== (old?.revision ?? 0)) throw revConflict('该主体申报记录冲突，请核对所属案件和版本')
    if (old?.status === 'filed' && !fields.lastFiledOn) throw revConflict('不得清除已登记回执')
    const id = old?.id || randomUUID(), revision = q.expectedRevision + 1, now = Date.now()
    const item = { ...fields, id, revision, name: subject.name, candidateId: q.candidateId || null }
    const snapshot = JSON.stringify(item), result = healthCheck(item, today())
    db.prepare('INSERT INTO entity_filings VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot,status=excluded.status,revision=excluded.revision,updated_at=excluded.updated_at')
      .run(id, q.caseId, ...keys.map((k) => q[k]), snapshot, result.status, revision, now, now)
    db.prepare('INSERT INTO entity_history VALUES(?,?,?,?)').run(id, revision, actor.principalId, snapshot)
    if (candidate) db.prepare('UPDATE entity_report_rows SET accepted_id=? WHERE id=?').run(id, candidate.id)
    return { item: result }
  })
}

export function mountCaseEntityCompliance({ cases: { db }, clients }, route) {
  db.exec("CREATE TABLE IF NOT EXISTS entity_filings(id TEXT PRIMARY KEY,case_id TEXT,client_id TEXT,jurisdiction TEXT,entity_type TEXT,filing_type TEXT,period TEXT,snapshot TEXT,status TEXT CHECK(status IN ('filed','unknown','pending','overdue_unverified')),revision INTEGER,created_at INTEGER,updated_at INTEGER,UNIQUE(client_id,jurisdiction,entity_type,filing_type,period));" +
    'CREATE TABLE IF NOT EXISTS entity_report_rows(id TEXT PRIMARY KEY,case_id TEXT,snapshot TEXT,accepted_id TEXT);' +
    'CREATE TABLE IF NOT EXISTS entity_history(id TEXT,revision INTEGER,actor TEXT,snapshot TEXT,PRIMARY KEY(id,revision))')
  const base = '/entity-compliance', list = (q) => listEntityFilings(db, clients, q)
  route(base, 'view', list)
  route(base + '/health', 'view', list)
  route(base + '/item', 'view', (q) => {
    const item = list(q).items.find((v) => v.id === q.id)
    if (!item) throw notFound('记录不存在')
    return { item, history: db.prepare('SELECT * FROM entity_history WHERE id=? ORDER BY revision').all(item.id).map((r) => ({ ...r, snapshot: JSON.parse(r.snapshot) })) }
  })
  route(base + '/import', 'edit', (q, extra) => importEntityReportRows(db, clients, q, extra))
  route(base + '/filings/save', 'edit', (q, extra) => saveEntityFiling(db, clients, q, extra))
  route(base + '/export', 'export', (q) => {
    const { items, asOf, thresholds } = list(q)
    const columns = [...keys, 'name', 'revision', 'dueDate', 'basis', 'feeSource', 'lastFiledOn', 'evidenceRef', 'verifiedOn', 'status', 'asOf', 'days', 'window', 'lastActive', 'certificateDate', 'dormantYears', 'certificateMonths', 'flags']
    return { csv: [columns, ...items.map((row) => columns.map((key) => ({ ...row, ...thresholds, asOf })[key]))].map((row) => row.map(csvCell).join(',')).join('\r\n') }
  })
}
