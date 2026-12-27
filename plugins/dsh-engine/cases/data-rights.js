/**
 * Data subject requests（P02-W14；A0337 DSAR 两封信响应）。
 *
 * 方法资产 = legal-work-methods privacy-legal/skills/dsar-response/SKILL.md 复制件
 * （Apache-2.0，仓锚 4a6c651889c9），落
 * packaging/assets-src/skills/compliance_review/references/dsar-response.md；
 * 来源与适配见该目录 SOURCE.md 与 plugins/dsh-engine/PROVENANCE.md。
 *
 * 本模块只保存结构化状态：
 *   - request stable ID / receivedAt / rights 组合 / 主体授权与核验状态 / 法域 /
 *     法定时限规则（律师具名登记法源，本仓不设默认 US 期限）及 internal SLA；
 *     主体姓名不进任何导出文件名（title/subject_ref 用引用号）。
 *   - 时钟自收到起算；身份核验不默认停钟（identity_verified_at 只记事实，
 *     不改 received_at 起算基点；例外须律师给明确法源与起算事实）。
 *   - 逐系统登记待查/已查/未接通/有无数据与真实回执（receipt_state：
 *     confirmed/bounced/unknown——只有真实 SMTP 接纳/退回/未知才改状态）；
 *     豁免 proposed→律师 decided（逐项依据，历史保留不静默收窄）。
 *   - 三成品（及时确认信/实质答复信/内部豁免分析）letterDraft 只产数据、
 *     零网络；草稿由客户端复用现 cases mail /drafts/save 保存，实际发送走
 *     现邮件确认流（用户授权才 send）。生成信 ≠ responded；系统 A 已查/
 *     B 未接通/C 无数据时实质答复不宣称全部已查/已删除；身份未确认不附主体数据。
 */
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { invalid } from './lib/shared.js'
import { checkRevision, createBufferedRoute, jsonArrayField, notFound, pickTexts, runImmediate } from './lib/contracts/http.js'

/** 权利闭集（原方法分类）；组合请求 = 多权利并行（linked subtasks）。 */
const RIGHTS = ['access', 'deletion', 'portability', 'correction', 'objection', 'restriction', 'opt-out']
/** 逐系统核查状态：pending=待查；unreachable=未接通；no-data=已查无数据；queried=已查有数据。 */
const CHECK_STATES = ['pending', 'queried', 'unreachable', 'no-data']
/** 真实回执状态：只有 SMTP 层事实才可写。 */
const RECEIPT_STATES = ['unknown', 'confirmed', 'bounced']
const LETTERS = ['acknowledgment', 'substantive', 'exemption-analysis']
/** 主体授权核验方法：logged-in/email-match 只是线索，不当然证明身份/授权。 */
const IDENTITY_METHODS = ['logged-in', 'email-match', 'additional', 'unverified']

const isoDate = (value, label) => {
  const day = String(value ?? '').trim()
  if (day === '') return ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw invalid(`${label} 须为 YYYY-MM-DD`)
  return day
}

const getDataRequest = (db, id) => {
  const row = db.prepare('SELECT * FROM data_requests WHERE id=?').get(String(id ?? ''))
  if (!row) throw notFound('请求不存在（按稳定 ID 定位）')
  return row
}

function presentDataRequest(db, id) {
  const raw = getDataRequest(db, id)
  return {
    request: { ...raw, rights: JSON.parse(raw.rights_json) },
    systems: db.prepare('SELECT * FROM data_request_systems WHERE request_id=? ORDER BY created_at,id').all(id),
    exemptions: db.prepare('SELECT * FROM data_request_exemptions WHERE request_id=? ORDER BY created_at,id').all(id),
    counts: {
      systems: db.prepare('SELECT COUNT(*) AS n FROM data_request_systems WHERE request_id=?').get(id).n,
      pending: db.prepare("SELECT COUNT(*) AS n FROM data_request_systems WHERE request_id=? AND check_state='pending'").get(id).n,
      unreachable: db.prepare("SELECT COUNT(*) AS n FROM data_request_systems WHERE request_id=? AND check_state='unreachable'").get(id).n,
      proposedExemptions: db.prepare("SELECT COUNT(*) AS n FROM data_request_exemptions WHERE request_id=? AND state='proposed'").get(id).n,
      decidedExemptions: db.prepare("SELECT COUNT(*) AS n FROM data_request_exemptions WHERE request_id=? AND state='decided'").get(id).n,
    },
  }
}

function addDataRequest(db, cases, input) {
  return runImmediate(db, () => {
    const value = pickTexts(input, ['title', 'subjectRef', 'identityStatus', 'identityMethod', 'jurisdiction',
      'legalDeadlineRule', 'legalDeadline', 'internalSla', 'notes'], 'request')
    const receivedAt = isoDate(input?.receivedAt, 'receivedAt')
    if (!receivedAt) throw invalid('receivedAt 必填：响应时钟自收到起算（不因身份核验默认顺延）')
    const rights = jsonArrayField(input?.rights, 'rights').map((row) => String(row))
    if (!rights.length) throw invalid('rights 须为非空数组（请求的权利组合）')
    const unknown = rights.filter((row) => !RIGHTS.includes(row))
    if (unknown.length) throw invalid('rights 闭集：' + RIGHTS.join('/') + `；未知项：${unknown.join('/')}`)
    if (value.identityStatus && !['pending', 'authorized', 'verified', 'refused'].includes(value.identityStatus)) throw invalid('identityStatus 闭集：pending/authorized/verified/refused')
    if (value.identityMethod && !IDENTITY_METHODS.includes(value.identityMethod)) throw invalid('identityMethod 闭集：' + IDENTITY_METHODS.join('/') + '；logged-in/email-match 不当然证明身份/授权')
    if (value.identityStatus === 'verified' && !value.identityMethod) throw invalid('标 verified 须登记核验方法（logged-in/email-match 只是线索；高价值或删除请求用 additional）')
    if (!value.legalDeadlineRule) throw invalid('legalDeadlineRule 必填：法定时限规则须具名（法源引用），本仓不设默认期限')
    if (!value.title) throw invalid('请填写请求标题（主体姓名不进标题/文件名，用引用号）')
    const identityVerifiedAt = isoDate(input?.identityVerifiedAt, 'identityVerifiedAt')
    if (identityVerifiedAt && (value.identityStatus || 'pending') === 'pending') throw invalid('身份未核验不得填核验日期')
    const caseId = String(input?.caseId ?? '').trim()
    if (caseId && !cases.get(caseId)) throw invalid('关联案件不存在')
    const copyRights = rights.filter((r) => r === 'access' || r === 'portability'), deletionRights = rights.filter((r) => r === 'deletion')
    const subtasks = [...copyRights, ...deletionRights, ...rights.filter((r) => !copyRights.includes(r) && !deletionRights.includes(r))]
      .map((right, index) => ({ id: `sub_${index + 1}`, right, sequence: index + 1, note: right === 'deletion' && copyRights.length ? '组合请求：先提供副本，再执行删除（两个 linked subtask）' : '' }))
    const now = Date.now(), id = `dsr_${randomUUID()}`
    db.prepare(`INSERT INTO data_requests(id,case_id,title,subject_ref,received_at,rights_json,identity_status,
      identity_method,identity_verified_at,jurisdiction,legal_deadline_rule,legal_deadline,internal_sla,notes,
      revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`)
      .run(id, caseId, value.title, value.subjectRef, receivedAt, JSON.stringify(rights), value.identityStatus || 'pending',
        value.identityMethod, identityVerifiedAt, value.jurisdiction, value.legalDeadlineRule, value.legalDeadline, value.internalSla, value.notes, now, now)
    cases.appendAudit('data-request.create', id, { caseId, rights })
    return { ...presentDataRequest(db, id), subtasks }
  })
}

function updateDataRequest(db, cases, input) {
  return runImmediate(db, () => {
    const raw = getDataRequest(db, input?.id)
    checkRevision(raw, input?.expectedRevision, '修改须携带 expectedRevision 版本号', '请求已被另一窗口修改，请刷新核对')
    const patch = pickTexts(input, ['title', 'subjectRef', 'jurisdiction', 'legalDeadlineRule', 'legalDeadline', 'internalSla', 'notes', 'responseStatus'], 'request')
    for (const [k, col] of [['subjectRef', 'subject_ref'], ['legalDeadlineRule', 'legal_deadline_rule'], ['legalDeadline', 'legal_deadline'], ['internalSla', 'internal_sla'], ['responseStatus', 'response_status']]) {
      if (patch[k] !== undefined) patch[col] = patch[k]
    }
    if (input?.identityStatus !== undefined) {
      if (!['pending', 'authorized', 'verified', 'refused'].includes(input.identityStatus)) throw invalid('identityStatus 闭集不符')
      patch.identity_status = input.identityStatus
    }
    if (input?.identityMethod !== undefined) patch.identity_method = String(input.identityMethod).trim()
    if (input?.identityVerifiedAt !== undefined) patch.identity_verified_at = isoDate(input.identityVerifiedAt, 'identityVerifiedAt')
    if (input?.receivedAt !== undefined) patch.received_at = isoDate(input.receivedAt, 'receivedAt')
    if (patch.response_status && !['open', 'acknowledged', 'responded'].includes(patch.response_status)) {
      throw invalid('response_status 只能是 open/acknowledged/responded；生成信≠responded，真实发送回执由人工/邮件流登记')
    }
    if (patch.identity_verified_at && (patch.identity_status ?? raw.identity_status) === 'pending') throw invalid('身份未核验不得填核验日期')
    const keys = Object.keys(patch).filter((k) => !['subjectRef', 'legalDeadlineRule', 'legalDeadline', 'internalSla', 'responseStatus'].includes(k))
    if (keys.length) {
      db.prepare(`UPDATE data_requests SET ${keys.map((k) => k + '=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...keys.map((k) => patch[k]), Date.now(), raw.id)
    }
    cases.appendAudit('data-request.update', raw.id, { patch: keys })
    return presentDataRequest(db, raw.id)
  })
}

function recordSystemCheck(db, cases, input) {
  return runImmediate(db, () => {
    const parent = getDataRequest(db, input?.requestId)
    const value = pickTexts(input, ['systemName', 'dataFound', 'action', 'receipt'], 'system')
    if (!value.systemName) throw invalid('请填写系统名（来自系统的 systems list；列表空/过期须先补——否则无法完整 DSAR）')
    const checkState = String(input?.checkState ?? 'pending')
    if (!CHECK_STATES.includes(checkState)) throw invalid('checkState 闭集：' + CHECK_STATES.join('/'))
    const receiptState = String(input?.receiptState ?? 'unknown')
    if (!RECEIPT_STATES.includes(receiptState)) throw invalid('receiptState 闭集：confirmed/bounced/unknown——只有真实 SMTP 接纳/退回/未知才改状态；合成探针未知保 unknown')
    const now = Date.now(), id = `dsys_${randomUUID()}`
    db.prepare('INSERT INTO data_request_systems(id,request_id,system_name,check_state,data_found,action,receipt,receipt_state,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,1,?,?)')
      .run(id, parent.id, value.systemName, checkState, value.dataFound, value.action, value.receipt, receiptState, now, now)
    cases.appendAudit('data-request.system', id, { requestId: parent.id, system: value.systemName, checkState, receiptState })
    return presentDataRequest(db, parent.id)
  })
}

function decideExemption(db, cases, input) {
  return runImmediate(db, () => {
    const parent = getDataRequest(db, input?.requestId)
    const value = pickTexts(input, ['item', 'basis', 'decidedBy', 'decisionNote'], 'exemption')
    if (input?.exemptionId) {
      const row = db.prepare('SELECT * FROM data_request_exemptions WHERE id=? AND request_id=?').get(String(input.exemptionId), parent.id)
      if (!row) throw notFound('豁免行不存在')
      checkRevision(row, input.expectedRevision, '修改须携带 expectedRevision 版本号', '豁免行已被另一窗口修改')
      const state = String(input?.state ?? row.state)
      if (!['proposed', 'decided'].includes(state)) throw invalid('exemption state 闭集：proposed→decided（律师决定；不自动收窄）')
      if (state === 'decided' && !(value.decidedBy ?? row.decided_by)) throw invalid('decided 须登记决定人（律师）')
      db.prepare('UPDATE data_request_exemptions SET basis=?,state=?,decided_by=?,decided_at=?,decision_note=?,revision=revision+1,updated_at=? WHERE id=?')
        .run(value.basis || row.basis, state, value.decidedBy || row.decided_by, state === 'decided' ? new Date().toISOString() : row.decided_at, value.decisionNote || row.decision_note, Date.now(), row.id)
      cases.appendAudit('data-request.exemption', row.id, { requestId: parent.id, state })
      return presentDataRequest(db, parent.id)
    }
    if (!value.item) throw invalid('请填写豁免对象（记录/类别）')
    if (!value.basis) throw invalid('proposed 豁免须带依据线索（律师收窄前每条豁免都挂依据；决定须引用）')
    const now = Date.now(), id = `dex_${randomUUID()}`
    db.prepare('INSERT INTO data_request_exemptions(id,request_id,item,basis,state,decided_by,decided_at,decision_note,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,1,?,?)')
      .run(id, parent.id, value.item, value.basis, 'proposed', '', '', value.decisionNote, now, now)
    cases.appendAudit('data-request.exemption', id, { requestId: parent.id, state: 'proposed' })
    return presentDataRequest(db, parent.id)
  })
}

function draftAckLetter(parent, rights, targetDate) {
  if (!targetDate) throw invalid('法定时限与 internal SLA 均未登记；先按法域规则具名登记后再出确认信（本仓不设默认期限）')
  const identityOutstanding = ['pending', 'refused'].includes(parent.identity_status)
  return {
    requestId: parent.id, letter: 'acknowledgment', audience: 'external', draftSaved: false,
    to: '', subject: `We received your privacy request — ${parent.subject_ref || parent.title} — ${parent.received_at}`,
    text: [
      `We received your ${rights.join(' + ')} request on ${parent.received_at}.`,
      `Our target date for the substantive response is ${targetDate} (no later than the regime's statutory deadline; internal SLA applied if tighter).`,
      identityOutstanding ? 'We need identity-verification material before we can proceed — see below. This does not pause our deadline; we continue to work in parallel.' : '',
      rights.length > 1 ? 'Your request is handled as multiple linked subtasks (copy/provide first where deletion follows a copy).' : '',
    ].filter(Boolean).join('\n'),
    identityOutstanding, clockStart: `自收到日 ${parent.received_at} 起算；身份核验不默认停钟（identity_verified_at=${parent.identity_verified_at || '未核验'} 只记事实）`,
    caveat: '草稿须律师审阅后经现邮件确认流发送；保存草稿不发送',
  }
}

function draftSubstantiveLetter(parent, rights, systems, exemptions) {
  const pendingOrUnreachable = systems.filter((r) => r.check_state === 'pending' || r.check_state === 'unreachable')
  const identityUnconfirmed = ['pending', 'refused'].includes(parent.identity_status)
  const decidedExemptions = exemptions.filter((r) => r.state === 'decided')
  const dataRows = systems.filter((r) => r.check_state === 'queried'), noDataRows = systems.filter((r) => r.check_state === 'no-data')
  const lines = [`We received your ${rights.join(' + ')} request on ${parent.received_at}.`]
  if (identityUnconfirmed) {
    lines.push('We have not completed identity verification, so we cannot enclose your personal data with this letter. The reason we cannot complete the request yet: identity verification outstanding. We will continue the request in parallel.')
    if (systems.length) {
      lines.push('Current system coverage status (no claim of completeness is made):')
      for (const row of systems) lines.push(`- ${row.system_name}: ${row.check_state === 'queried' ? 'queried — data held' : row.check_state === 'no-data' ? 'queried — no personal data found' : row.check_state === 'unreachable' ? 'unreachable (not yet queried)' : 'query pending'}`)
    }
  } else {
    lines.push('What we found:')
    for (const row of dataRows) lines.push(`- ${row.system_name}: data held (${row.data_found || 'categories registered'}); action: ${row.action || 'n/a'}; receipt: ${row.receipt_state}`)
    for (const row of noDataRows) lines.push(`- ${row.system_name}: queried — no personal data found`)
    if (decidedExemptions.length) {
      lines.push('Data we did not include (attorney-decided exemptions only):')
      for (const row of decidedExemptions) lines.push(`- ${row.item} — ${row.basis}${row.decision_note ? ` (${row.decision_note})` : ''}`)
    }
    if (pendingOrUnreachable.length) {
      lines.push('Systems not fully reported in this response:')
      for (const row of pendingOrUnreachable) lines.push(`- ${row.system_name}: ${row.check_state === 'unreachable' ? 'unreachable (not yet queried — no claim of completeness is made for this system)' : 'query pending'}`)
      lines.push('This letter does not state that all systems have been queried or that all data has been deleted where registers show pending/unreachable systems.')
    }
    if (!systems.length) lines.push('Systems list not yet registered — no completeness claim is possible; register systems first.')
  }
  return {
    requestId: parent.id, letter: 'substantive', audience: 'external', draftSaved: false,
    to: '', subject: `Your ${rights.join(' / ')} request — ${parent.subject_ref || parent.title} — ${parent.received_at}`, text: lines.join('\n'),
    aggregates: { queried: dataRows.length, noData: noDataRows.length, pendingOrUnreachable: pendingOrUnreachable.length, decidedExemptions: decidedExemptions.length, proposedExemptions: exemptions.length - decidedExemptions.length, identityUnconfirmed, systemsRegistered: systems.length },
    caveat: '未接通/待查系统在信中如实列明；proposed 豁免不出外发信；发送走现邮件确认流（用户授权才 send）',
  }
}

function draftExemptionAnalysis(parent, rights, systems, exemptions) {
  return {
    requestId: parent.id, letter: 'exemption-analysis', audience: 'internal', draftSaved: false,
    subject: `[INTERNAL] DSAR exemption analysis — ${parent.subject_ref || parent.title}`,
    text: [
      `Request ${parent.id} (${rights.join(' + ')}), received ${parent.received_at}; identity: ${parent.identity_status} (${parent.identity_method || 'method unregistered'}).`,
      'Exemption analysis (proposed — requires attorney review before asserting; regulators scrutinize blanket claims):',
      ...exemptions.map((row) => `- ${row.item} | state=${row.state} | basis=${row.basis}${row.decided_by ? ` | decided by ${row.decided_by}` : ''}${row.decision_note ? ` | ${row.decision_note}` : ''}`),
      'System coverage:', ...systems.map((row) => `- ${row.system_name}: ${row.check_state} | found=${row.data_found || '-'} | action=${row.action || '-'} | receipt=${row.receipt_state}`),
      'Reviewer note: cites from registered rules only; claimed exemptions and deadlines are fabrication-prone — verify against the controlling statute before asserting anything to the data subject or a regulator.',
      `Clock: start=${parent.received_at}（receipt 默认起算；identity 默认不停钟；例外须法源+起算事实）; legal=${parent.legal_deadline || '待登记'}; internal SLA=${parent.internal_sla || '未设'}.`,
    ].join('\n'),
    exemptions: exemptions.map((row) => ({ ...row })), systems,
    caveat: '内部豁免分析不外发；外发信不含内部风险/模型核对注',
  }
}

function draftDataLetter(db, input) {
  const parent = getDataRequest(db, input?.requestId), kind = String(input?.letter ?? '')
  if (!LETTERS.includes(kind)) throw invalid('letter 闭集：' + LETTERS.join('/'))
  const systems = db.prepare('SELECT * FROM data_request_systems WHERE request_id=? ORDER BY created_at,id').all(parent.id).map((r) => ({ ...r }))
  const exemptions = db.prepare('SELECT * FROM data_request_exemptions WHERE request_id=? ORDER BY created_at,id').all(parent.id)
  const rights = JSON.parse(parent.rights_json)
  if (kind === 'acknowledgment') return draftAckLetter(parent, rights, [parent.legal_deadline, parent.internal_sla].filter(Boolean).sort()[0] ?? '')
  if (kind === 'substantive') return draftSubstantiveLetter(parent, rights, systems, exemptions)
  return draftExemptionAnalysis(parent, rights, systems, exemptions)
}

/**
 * 数据主体请求服务：落现 cases registry 同一 node:sqlite 物理库。
 * @param {{ cases: { db: import('node:sqlite').DatabaseSync, get: (id: string) => unknown, appendAudit: (kind: string, subject: string, payload?: unknown) => unknown } }} deps - registry 装配段传入的 cases 服务。
 */
export function createDataRightsService({ cases }) {
  const db = cases.db
  db.exec(`CREATE TABLE IF NOT EXISTS data_requests(
    id TEXT PRIMARY KEY,case_id TEXT NOT NULL DEFAULT '',title TEXT NOT NULL DEFAULT '',subject_ref TEXT NOT NULL DEFAULT '',
    received_at TEXT NOT NULL,rights_json TEXT NOT NULL DEFAULT '[]',
    identity_status TEXT NOT NULL DEFAULT 'pending',identity_method TEXT NOT NULL DEFAULT '',
    identity_verified_at TEXT NOT NULL DEFAULT '',
    jurisdiction TEXT NOT NULL DEFAULT '',legal_deadline_rule TEXT NOT NULL DEFAULT '',
    legal_deadline TEXT NOT NULL DEFAULT '',internal_sla TEXT NOT NULL DEFAULT '',
    draft_saved TEXT NOT NULL DEFAULT '',response_status TEXT NOT NULL DEFAULT 'open',
    notes TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS data_request_systems(
    id TEXT PRIMARY KEY,request_id TEXT NOT NULL,system_name TEXT NOT NULL,
    check_state TEXT NOT NULL DEFAULT 'pending',data_found TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL DEFAULT '',receipt TEXT NOT NULL DEFAULT '',receipt_state TEXT NOT NULL DEFAULT 'unknown',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_drs_request ON data_request_systems(request_id,system_name);
    CREATE TABLE IF NOT EXISTS data_request_exemptions(
    id TEXT PRIMARY KEY,request_id TEXT NOT NULL,item TEXT NOT NULL,basis TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT 'proposed',decided_by TEXT NOT NULL DEFAULT '',decided_at TEXT NOT NULL DEFAULT '',
    decision_note TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)`)
  return {
    db,
    requestAdd: (input) => addDataRequest(db, cases, input),
    requestUpdate: (input) => updateDataRequest(db, cases, input),
    systemCheckRecord: (input) => recordSystemCheck(db, cases, input),
    exemptionDecide: (input) => decideExemption(db, cases, input),
    letterDraft: (input) => draftDataLetter(db, input),
    present: (id) => presentDataRequest(db, id),
  }
}

/**
 * 挂载请求面：/api/juscite-cases/data-requests* + data_request_letter_draft 工具。
 * 三成品只产数据；草稿由客户端复用现 mail /drafts/save；发送走现邮件确认流。
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 */
export function mountDataRights(ctx, service) {
  const route = createBufferedRoute(ctx, '/api/juscite-cases/data-requests')
  route('', ['GET', 'HEAD', 'POST'], (request, input) => (request.method === 'POST' ? service.requestAdd(input) : { note: '请求列表走 /item 面' }))
  route('/item', ['GET', 'HEAD'], (request) => service.present(new URL(request.url).searchParams.get('id')))
  route('/update', ['POST'], (_req, input) => service.requestUpdate(input))
  route('/systems', ['POST'], (_req, input) => service.systemCheckRecord(input))
  route('/exemptions', ['POST'], (_req, input) => service.exemptionDecide(input))
  route('/letters/draft', ['POST'], (_req, input) => service.letterDraft(input))
  ctx.tools.register(defineTool({
    name: 'data_request_letter_draft',
    description: 'DSAR 三成品起草（A0337）：及时确认信/实质答复信/内部豁免分析，只产数据零网络。实质答复按逐系统登记聚合，不宣称全部已查/已删除；身份未确认不附主体数据；发送须人工经现邮件确认流。',
    parameters: {
      requestId: { type: 'string', required: true, description: '请求稳定 id.' },
      letter: { type: 'string', required: true, description: 'acknowledgment / substantive / exemption-analysis.' },
    },
    async execute(args) { return service.letterDraft(args) },
    presentCall: () => ({ card: 'generic', title: 'DSAR 信函草稿', kind: 'read' }),
  }))
}
