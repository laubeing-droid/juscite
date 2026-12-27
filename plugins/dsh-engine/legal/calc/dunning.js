import { randomUUID } from 'node:crypto'
import { addDays, parseDateStrict, calcError, centsToYuanString } from './arithmetic.js'

export function deriveStatus(events, stages, at) {
  parseDateStrict(at, '复算日期')
  const sentStages = events.filter(e => e.sentDate <= at).sort((l, r) => l.sentDate.localeCompare(r.sentDate))
  const lastStage = sentStages.at(-1) || null
  const highest = sentStages.reduce((max, e) => Math.max(max, e.sequence), 0)
  const nextStage = stages.filter(s => s.enabled && s.sequence > highest).sort((a, b) => a.sequence - b.sequence)[0] || null
  return { at, sentStages, lastStage, nextStage, lastStageOverdue: !!lastStage && at > lastStage.dueDate, proposedInterestFrom: sentStages.find(e => e.triggersDefault)?.sentDate || null, legalDefault: 'UNKNOWN', periodBasis: 'UNKNOWN', claimBalance: 'UNKNOWN' }
}

export const planEvent = (stage, sentDate) => ({ ...stage, sentDate, dueDate: addDays(sentDate, stage.period) })
export const planCharge = (event) => BigInt(event.charge_cents) > 0n ? { amount_cents: event.charge_cents, source: event.operationId, label: '催告费用建议 · ' + event.name, legalBasis: 'UNKNOWN', booked: false } : null

async function registerDunningEvent({ db, transaction, stages, fee, draftFor, eventFor }, q, a) {
  const record = fee(q), draft = draftFor(q, a)
  if (!draft || !q.operationId || q.confirm !== true || q.revision !== draft.revision || !['paper', 'mail'].includes(q.channel)) throw calcError('请核对本案文书版本、发出方式和操作号后确认')
  const checkOp = () => {
    const existing = db.prepare('SELECT * FROM dunning_operations WHERE org=? AND id=?').get(a.org, q.operationId)
    if (db.prepare('SELECT 1 FROM dunning_operations WHERE draft_id=? AND id<>?').get(draft.id, q.operationId) || existing && (existing.draft_id !== draft.id || existing.channel !== q.channel || existing.actor !== a.id || q.channel === 'mail' && existing.job_id !== q.jobId && existing.state !== 'failed')) throw calcError('文稿或操作已登记，请核对原操作及发信任务', 409)
    return existing
  }
  if (checkOp()?.state === 'sent') return { event: JSON.parse(eventFor(a.org, q.operationId).snapshot), created: false }
  if (record.revision !== draft.fee_revision) throw calcError('来源费用已变化，请重新生成草稿', 409)
  const stage = JSON.parse(draft.stage)
  if (!stages(a).some(s => s.id === stage.id && s.revision === stage.revision && s.enabled)) throw calcError('阶段已修改，请复核新版本', 409)
  const doc = (await a.call('docs/documents/get?' + new URLSearchParams({ id: draft.document_id, caseId: q.caseId, revision: q.revision }))).document
  if (doc?.case_id !== q.caseId || doc.revision !== q.revision) throw calcError('文书版本不符', 409)
  let sentDate = q.sentDate
  if (q.channel === 'mail') {
    if (!q.jobId) throw calcError('请提供同一任务的回执，未知结果不得重发', 409)
    const { job } = await a.call('cases/mail/jobs?id=' + encodeURIComponent(q.jobId))
    if (!job || job.operation !== 'send') throw calcError('缺少发信任务')
    const { message } = await a.call('cases/mail/message?id=' + encodeURIComponent(job.message_id))
    if (message.caseId !== q.caseId || !message.draft?.attachments?.some(f => f.id === draft.document_id && f.revision === q.revision)) throw calcError('发件附件与指定催告版本不符', 409)
    const state = ['sent', 'provider_accepted'].includes(message.status) && job.status === 'completed' ? 'sent' : message.status === 'failed' ? 'failed' : job.status === 'running' ? 'pending' : 'unknown'
    if (state !== 'sent') {
      await a.check(q.caseId, 'edit')
      if (checkOp()?.state === 'sent') return { state: 'sent', created: false }
      db.prepare("INSERT INTO dunning_operations VALUES(?,?,?,?,?,?,?) ON CONFLICT(org,id) DO UPDATE SET state=excluded.state,job_id=excluded.job_id WHERE state<>'sent' AND draft_id=excluded.draft_id AND actor=excluded.actor").run(q.operationId, a.org, draft.id, state, q.channel, q.jobId, a.id)
      return { state, created: false }
    }
    if (!(message.server_accepted_at > 0)) throw calcError('缺少发件确认时间', 409)
    sentDate = new Date(message.server_accepted_at).toLocaleDateString('sv-SE')
  }
  parseDateStrict(sentDate, '发出日期'); await a.check(q.caseId, 'edit')
  return transaction(() => {
    checkOp()
    const old = eventFor(a.org, q.operationId)
    if (old && old.draft_id === draft.id) return { event: JSON.parse(old.snapshot), created: false }
    if (old || db.prepare('SELECT 1 FROM dunning_events WHERE draft_id=?').get(draft.id)) throw calcError('该文稿已登记发出', 409)
    if (fee(q).revision !== record.revision) throw calcError('来源版本已变更', 409)
    const event = { ...planEvent(stage, sentDate), stageId: stage.id, operationId: q.operationId, channel: q.channel, actor: a.id, documentId: draft.document_id, documentRevision: draft.revision, ledgerId: q.ledgerId, feeRevision: record.revision }
    event.charge = planCharge(event)
    db.prepare('INSERT OR REPLACE INTO dunning_operations VALUES(?,?,?,?,?,?,?)').run(q.operationId, a.org, draft.id, 'sent', q.channel, q.channel === 'mail' ? q.jobId : '', a.id)
    db.prepare('INSERT INTO dunning_events VALUES(?,?,?,?,?,?,?)').run(randomUUID(), a.org, q.caseId, q.ledgerId, q.operationId, draft.id, JSON.stringify(event))
    return { event, created: true }
  })
}

async function createDunningDraft(db, stages, fee, q, a) {
  const record = fee(q), stage = stages(a).find(s => s.id === q.stageId && s.enabled)
  if (!stage || stage.revision !== q.stageRevision) throw calcError('阶段已停用或版本已变更', 409)
  const vars = { name: record.name, amount: centsToYuanString(BigInt(record.amount_cents)), period: String(stage.period), stage: stage.name }
  let content
  if (stage.templateId) {
    const rendered = await a.call('docs/render', { templateId: stage.templateId, caseId: q.caseId, vars })
    if (rendered.missing?.length) throw calcError('模板缺字段：' + rendered.missing.join('、'))
    content = rendered.content
  } else content = stage.template.replace(/\{\{(name|amount|period|stage)\}\}/g, (_, name) => vars[name])
  const title = '催告草稿 · ' + stage.name
  content = '# ' + title + '\n\n' + content + '\n\n来源费用记录 ' + record.id + '，账面金额 ' + vars.amount + ' 元。债权余额、期间及法律依据均待核（UNKNOWN）。'
  const output = await a.call('docs/write/export', { content, format: 'docx' })
  if (!output.contentBase64) throw calcError('催告 DOCX 生成失败', 502)
  await a.check(q.caseId, 'edit')
  const doc = await a.call('docs/docx/import', { filename: title + '.docx', caseId: q.caseId, contentBase64: output.contentBase64 })
  if (!doc.document?.id || doc.document.case_id !== q.caseId || !doc.revision) throw calcError('文稿未登记到本案', 502)
  const id = randomUUID()
  db.prepare('INSERT INTO dunning_drafts VALUES(?,?,?,?,?,?,?,?,?,?)').run(id, a.org, q.caseId, q.ledgerId, record.revision, JSON.stringify(stage), doc.document.id, doc.revision, a.id, new Date().toISOString())
  return { draft: { id, document_id: doc.document.id, revision: doc.revision, content, state: 'draft' } }
}

export function createDunningService(db, { transaction, today }) {
  db.exec('CREATE TABLE IF NOT EXISTS dunning_stages(id TEXT,org TEXT,revision INTEGER,sequence INTEGER,enabled INTEGER,snapshot TEXT,PRIMARY KEY(id,revision));CREATE TABLE IF NOT EXISTS dunning_drafts(id TEXT PRIMARY KEY,org TEXT,case_id TEXT,ledger_id TEXT,fee_revision INTEGER,stage TEXT,document_id TEXT,revision INTEGER,created_by TEXT,created_at TEXT);CREATE TABLE IF NOT EXISTS dunning_operations(id TEXT,org TEXT,draft_id TEXT UNIQUE,state TEXT,channel TEXT,job_id TEXT,actor TEXT,PRIMARY KEY(org,id));CREATE TABLE IF NOT EXISTS dunning_events(id TEXT PRIMARY KEY,org TEXT,case_id TEXT,ledger_id TEXT,operation_id TEXT,draft_id TEXT UNIQUE,snapshot TEXT,UNIQUE(org,operation_id));CREATE TABLE IF NOT EXISTS dunning_reviews(event_id TEXT,kind TEXT,actor TEXT,basis TEXT,recorded_on TEXT,PRIMARY KEY(event_id,kind))')
  const stages = a => db.prepare('SELECT snapshot FROM dunning_stages s WHERE org=? AND revision=(SELECT max(revision) FROM dunning_stages WHERE id=s.id) ORDER BY sequence').all(a.org).map(row => JSON.parse(row.snapshot))
  const fee = q => { const r = db.prepare("SELECT * FROM fees WHERE id=? AND case_id=? AND deleted_on='' AND source_type IS NOT 'finance'").get(q.ledgerId || '', q.caseId || ''); if (!r) throw calcError('案件和来源费用记录不匹配', 404); return r }
  const draftFor = (q, a) => db.prepare('SELECT * FROM dunning_drafts WHERE id=? AND org=? AND case_id=? AND ledger_id=?').get(q.draftId || '', a.org, q.caseId, q.ledgerId)
  const eventFor = (org, id) => db.prepare('SELECT * FROM dunning_events WHERE org=? AND operation_id=?').get(org, id)
  const stageConfigSave = (q, a) => {
    if (!a.manager) throw calcError('阶段配置需要管理员升阶验证', 403)
    return transaction(() => {
      const all = stages(a), old = all.find(s => s.id === q.id)
      if (q.id && (!old || old.revision !== q.expectedRevision)) throw calcError('阶段版本已变更', 409)
      const item = { id: q.id || randomUUID(), revision: (old?.revision || 0) + 1, enabled: q.enabled !== false, name: String(q.name || '').trim(), sequence: q.sequence, period: q.period, templateId: q.templateId || '', template: q.template || '请就《{{name}}》相关事项与经办人联系。', charge_cents: String(q.charge_cents ?? 0), triggersDefault: q.triggersDefault === true }
      if (!item.name || !Number.isSafeInteger(item.sequence) || item.sequence < 1 || !Number.isSafeInteger(item.period) || item.period < 0 || item.period > 36500 || !/^\d{1,25}$/.test(item.charge_cents) || typeof q.charge_cents === 'number' && !Number.isSafeInteger(q.charge_cents)) throw calcError('请核对阶段名称、正整数序号、非负天数与费用分值')
      if (item.enabled && all.some(s => s.enabled && s.sequence === item.sequence && s.id !== item.id)) throw calcError('启用中的阶段序号不能重复', 409)
      db.prepare('INSERT INTO dunning_stages VALUES(?,?,?,?,?,?)').run(item.id, a.org, item.revision, item.sequence, +item.enabled, JSON.stringify(item))
      return { stage: item }
    })
  }
  const getStatusAt = (q, a) => {
    const record = fee(q), at = q.at || today()
    const history = db.prepare('SELECT * FROM dunning_events WHERE org=? AND case_id=? AND ledger_id=? ORDER BY rowid').all(a.org, q.caseId, q.ledgerId).map(r => ({ ...JSON.parse(r.snapshot), id: r.id, reviews: db.prepare('SELECT * FROM dunning_reviews WHERE event_id=? AND recorded_on<=?').all(r.id, at) }))
    const drafts = db.prepare('SELECT id,stage,document_id,revision,created_at FROM dunning_drafts WHERE org=? AND case_id=? AND ledger_id=? ORDER BY rowid DESC').all(a.org, q.caseId, q.ledgerId).map(row => ({ ...row, stage: JSON.parse(row.stage), operations: db.prepare('SELECT id,state,channel,job_id FROM dunning_operations WHERE draft_id=?').all(row.id) }))
    return { status: deriveStatus(history, stages(a), at), drafts, feeRevision: record.revision }
  }
  const original = async (q, a) => {
    const row = draftFor(q, a); if (!row) throw calcError('该案未登记此版本', 404)
    const file = await a.call('docs/docx/open?' + new URLSearchParams({ documentId: row.document_id, revision: row.revision }))
    if (!file.contentBase64) throw calcError('该版本无法读取', 409)
    return { contentBase64: file.contentBase64 }
  }
  const review = (q, a) => {
    const row = eventFor(a.org, q.operationId || '')
    if (!row || row.case_id !== q.caseId || row.ledger_id !== q.ledgerId) throw calcError('来源事件不可见', 404)
    const event = JSON.parse(row.snapshot)
    if (!['receipt', 'charge', 'interest'].includes(q.kind) || !q.basis?.trim() || q.confirm !== true || q.kind === 'charge' && !event.charge || q.kind === 'interest' && !event.triggersDefault) throw calcError('需核对建议及依据后确认')
    parseDateStrict(q.date, '登记日期')
    if (q.date < event.sentDate || q.date > today()) throw calcError('登记日期不能早于发出或晚于今天')
    if (!db.prepare('INSERT OR IGNORE INTO dunning_reviews VALUES(?,?,?,?,?)').run(row.id, q.kind, a.id, q.basis, q.date).changes) throw calcError('该项已经登记', 409)
    return { recorded: true, legalEffect: 'UNKNOWN' }
  }
  return { stages, stageConfigSave, getStatusAt, original, review, draft: (q, a) => createDunningDraft(db, stages, fee, q, a), register: (q, a) => registerDunningEvent({ db, transaction, stages, fee, draftFor, eventFor }, q, a) }
}
