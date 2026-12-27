/**
 * Internal investigations（P02-W14；A0332 内部调查族）。
 *
 * 方法资产 = legal-work-methods employment-legal/skills/internal-investigation/SKILL.md
 * 复制件（Apache-2.0，仓锚 4a6c651889c9），落
 * packaging/assets-src/skills/contract-domain-labor/references/internal-investigation.md；
 * 来源与适配见该目录 SOURCE.md 与 plugins/dsh-engine/PROVENANCE.md。
 */
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { invalid } from './lib/shared.js'
import { checkRevision, createBufferedRoute, jsonArrayField, notFound, pickTexts, runImmediate } from './lib/contracts/http.js'

/** 文档处置闭集：failed=无法读（不计已审）；surfaced/reviewed-no-significance=已读有结论。 */
const DOC_STATES = ['unread', 'readable', 'failed', 'surfaced', 'reviewed-no-significance']
const ENTRY_TYPES = ['interview', 'document', 'attorney-note', 'gap']
const SOURCE_TYPES = ['complainant', 'respondent', 'witness', 'document', 'attorney-note']
const SIGNIFICANCE = ['high', 'medium', 'background']
const AUDIENCES = ['hr', 'leadership', 'outside-counsel']

const getInvestigation = (db, id) => {
  const row = db.prepare('SELECT * FROM investigations WHERE id=?').get(String(id ?? ''))
  if (!row) throw notFound('调查事项不存在')
  return row
}
const entriesOf = (db, id) => db.prepare('SELECT * FROM investigation_entries WHERE investigation_id=? ORDER BY created_at,id').all(id)
  .map((entry) => ({ ...entry, issues: JSON.parse(entry.issues_json) }))
const classificationOf = (entry) => entry.entry_type === 'document' ? 'evidence'
  : (entry.source_type === 'complainant' || entry.source_type === 'respondent' || entry.source_type === 'witness') ? 'statement'
    : entry.entry_type === 'attorney-note' ? 'attorney-analysis' : 'statement'

function getCoverage(db, input) {
  const parent = getInvestigation(db, input?.investigationId)
  const docs = db.prepare('SELECT * FROM investigation_documents WHERE investigation_id=?').all(parent.id)
  const entries = entriesOf(db, parent.id)
  const gaps = db.prepare('SELECT * FROM investigation_gaps WHERE investigation_id=? ORDER BY created_at,id').all(parent.id)
  const count = (state) => docs.filter((doc) => doc.state === state).length
  return {
    investigationId: parent.id,
    documents: {
      total: docs.length, failed: count('failed'), unread: count('unread'), readable: count('readable'),
      surfaced: count('surfaced'), reviewedNoSignificance: count('reviewed-no-significance'),
      reviewedTotal: docs.filter((doc) => doc.state !== 'failed' && doc.state !== 'unread').length,
      rows: docs.map((doc) => ({ id: doc.id, name: doc.name, sourceId: doc.source_id, state: doc.state, note: doc.note, revision: doc.revision })),
    },
    entries: entries.map((entry) => ({ ...entry, issues: JSON.parse(entry.issues_json) })),
    gaps: gaps.map((row) => ({ ...row })),
    note: '已读分母=readable+surfaced+reviewed-no-significance；failed 不计已审；每条命中/未命中有 ID，不宣称无遗漏事实。',
  }
}

const presentInvestigation = (db, id) => ({
  investigation: getInvestigation(db, id),
  coverage: getCoverage(db, { investigationId: id }).documents,
  entries: entriesOf(db, id),
  gaps: db.prepare('SELECT * FROM investigation_gaps WHERE investigation_id=?').all(id),
})

function addMatter(db, cases, input) {
  return runImmediate(db, () => {
    const value = pickTexts(input, ['matterName', 'allegation', 'complainant', 'respondent', 'conductTimeframe', 'investigationType', 'attorneyDirected', 'jurisdiction'], 'matter')
    if (!value.matterName || !value.allegation) throw invalid('请填写调查事项名称与指控（plain terms）')
    const caseId = String(input?.caseId ?? '').trim()
    if (caseId && !cases.get(caseId)) throw invalid('关联案件不存在')
    if (value.attorneyDirected && !['yes', 'no', 'unknown'].includes(value.attorneyDirected)) throw invalid('attorneyDirected 只能是 yes/no/unknown（记录事实；privilege 法律地位一律待核）')
    const now = Date.now(), id = `inv_${randomUUID()}`
    db.prepare(`INSERT INTO investigations(id,case_id,matter_name,allegation,complainant,respondent,conduct_timeframe,
      investigation_type,attorney_directed,privilege_status,jurisdiction,status,revision,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,'pending_review',?,'open',1,?,?)`)
      .run(id, caseId, value.matterName, value.allegation, value.complainant, value.respondent, value.conductTimeframe,
        value.investigationType, value.attorneyDirected || 'unknown', value.jurisdiction, now, now)
    cases.appendAudit('investigation.create', id, { caseId, jurisdiction: value.jurisdiction })
    return presentInvestigation(db, id)
  })
}

function addEntry(db, cases, input) {
  return runImmediate(db, () => {
    const parent = getInvestigation(db, input?.investigationId)
    const value = pickTexts(input, ['dateOfEvent', 'source', 'sourceType', 'sourceId', 'sourceRevision', 'summary', 'quote', 'contradictsEntry', 'corroboratesEntry', 'credibilityNote', 'pullCriterion'], 'entry')
    const entryType = String(input?.entryType ?? '')
    if (!ENTRY_TYPES.includes(entryType)) throw invalid('entry_type 闭集：' + ENTRY_TYPES.join('/'))
    if (value.sourceType && !SOURCE_TYPES.includes(value.sourceType)) throw invalid('source_type 闭集：' + SOURCE_TYPES.join('/'))
    if (!value.summary) throw invalid('请填写本条对案卷的增量（summary，2–5 句）')
    const significance = String(input?.significance ?? 'background')
    if (!SIGNIFICANCE.includes(significance)) throw invalid('significance 闭集：' + SIGNIFICANCE.join('/'))
    const issues = jsonArrayField(input?.issues, 'issues').map((row) => String(row))
    if (entryType === 'document' && !value.sourceId) throw invalid('文档类 entry 必须挂稳定材料 ID（sourceId）')
    const now = Date.now(), id = `ent_${randomUUID()}`
    db.prepare(`INSERT INTO investigation_entries(id,investigation_id,entry_type,date_of_event,source,source_type,
      source_id,source_revision,issues_json,significance,summary,quote,contradicts_entry,corroborates_entry,
      credibility_note,pull_criterion,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`)
      .run(id, parent.id, entryType, value.dateOfEvent, value.source, value.sourceType, value.sourceId, value.sourceRevision,
        JSON.stringify(issues), significance, value.summary, value.quote, value.contradictsEntry, value.corroboratesEntry, value.credibilityNote, value.pullCriterion, now, now)
    cases.appendAudit('investigation.entry', id, { investigationId: parent.id, entryType, significance })
    return presentInvestigation(db, parent.id)
  })
}

function updateEntry(db, cases, input) {
  return runImmediate(db, () => {
    const row = db.prepare('SELECT * FROM investigation_entries WHERE id=?').get(String(input?.id ?? ''))
    if (!row) throw notFound('日志条目不存在（更新须按稳定 ID）')
    checkRevision(row, input?.expectedRevision, '修改须携带 expectedRevision 版本号', '日志条目已被另一窗口修改，请刷新核对')
    const patch = pickTexts(input, ['summary', 'quote', 'credibilityNote'], 'entry')
    if (patch.credibilityNote !== undefined) patch.credibility_note = patch.credibilityNote
    if (input?.significance !== undefined) {
      if (!SIGNIFICANCE.includes(input.significance)) throw invalid('significance 闭集不符')
      patch.significance = input.significance
    }
    if (input?.issues !== undefined) patch.issues_json = JSON.stringify(jsonArrayField(input.issues, 'issues').map(String))
    const keys = Object.keys(patch).filter((k) => k !== 'credibilityNote')
    if (keys.length) db.prepare(`UPDATE investigation_entries SET ${keys.map((k) => k + '=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...keys.map((k) => patch[k]), Date.now(), row.id)
    cases.appendAudit('investigation.entry.update', row.id, { investigationId: row.investigation_id, patch: keys })
    return presentInvestigation(db, row.investigation_id)
  })
}

function batchDocuments(db, cases, input) {
  return runImmediate(db, () => {
    const parent = getInvestigation(db, input?.investigationId)
    const documents = jsonArrayField(input?.documents, 'documents')
    if (!documents.length) throw invalid('documents 须为非空数组（每批逐件登记）')
    const results = documents.map((doc, index) => {
      if (!doc || typeof doc !== 'object' || !String(doc.name ?? '').trim()) throw invalid(`documents[${index}] 须带 name`)
      const state = String(doc.state ?? 'unread')
      if (!DOC_STATES.includes(state)) throw invalid(`documents[${index}].state 闭集：` + DOC_STATES.join('/'))
      const body = typeof doc.text === 'string' ? doc.text : ''
      if (state !== 'failed' && state !== 'unread' && !body && !String(doc.sourceId ?? '').trim() && !String(doc.note ?? '').trim()) {
        throw invalid(`documents[${index}] 标 ${state} 须带登记文本或稳定材料 ID；无法读请标 failed（不计已审）`)
      }
      const now = Date.now(), id = `indoc_${randomUUID()}`
      db.prepare('INSERT INTO investigation_documents(id,investigation_id,name,source_id,state,text,note,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,1,?,?)')
        .run(id, parent.id, String(doc.name).trim(), String(doc.sourceId ?? '').trim(), state, body, String(doc.note ?? '').trim(), now, now)
      return { id, name: String(doc.name).trim(), state }
    })
    cases.appendAudit('investigation.batch', parent.id, { count: results.length, failed: results.filter((r) => r.state === 'failed').length })
    return { ...presentInvestigation(db, parent.id), batch: results }
  })
}

function updateDocumentState(db, cases, input) {
  return runImmediate(db, () => {
    const row = db.prepare('SELECT * FROM investigation_documents WHERE id=?').get(String(input?.id ?? ''))
    if (!row) throw notFound('文档行不存在')
    checkRevision(row, input?.expectedRevision, '修改须携带 expectedRevision 版本号', '文档行已被另一窗口修改')
    const state = String(input?.state ?? '')
    if (!DOC_STATES.includes(state)) throw invalid('state 闭集：' + DOC_STATES.join('/'))
    if (['surfaced', 'reviewed-no-significance'].includes(state) && row.state === 'failed') throw invalid('无法读的文档不能改判已读状态；先取得可读副本再重新登记')
    db.prepare('UPDATE investigation_documents SET state=?,note=?,revision=revision+1,updated_at=? WHERE id=?').run(state, String(input?.note ?? row.note ?? '').trim(), Date.now(), row.id)
    cases.appendAudit('investigation.document.state', row.id, { investigationId: row.investigation_id, state })
    return presentInvestigation(db, row.investigation_id)
  })
}

function scanKeywords(db, input) {
  const parent = getInvestigation(db, input?.investigationId)
  const keywords = jsonArrayField(input?.keywords, 'keywords').map((r) => String(r).trim()).filter(Boolean)
  if (!keywords.length) throw invalid('keywords 须为非空数组；关键词仅候选，完整覆盖由律师判断')
  const docs = db.prepare('SELECT * FROM investigation_documents WHERE investigation_id=?').all(parent.id), hits = []
  for (const doc of docs) {
    if (!doc.text) continue
    const matched = keywords.filter((kw) => doc.text.includes(kw))
    if (matched.length) hits.push({ documentId: doc.id, name: doc.name, state: doc.state, matched, sourceId: doc.source_id })
  }
  return {
    investigationId: parent.id, keywords, hits,
    missed: docs.filter((d) => d.state !== 'failed' && d.state !== 'unread' && !hits.some((h) => h.documentId === d.id)).map((d) => ({ documentId: d.id, name: d.name, state: d.state })),
    note: '候选仅为候选；未命中≠无遗漏事实。surfaced 状态由律师/登记流程确认。',
  }
}

function generateMemo(db, input) {
  const parent = getInvestigation(db, input?.investigationId), data = getCoverage(db, { investigationId: parent.id }), entries = data.entries
  const byRevision = entries.filter((e) => !input?.basedOnRevision || e.revision > Number(input.basedOnRevision))
  const issues = [...new Set(entries.flatMap((e) => e.issues))]
  const sections = (issues.length ? issues : ['（日志尚无 issue 标注；先在 entry 上登记 issues）']).map((issue) => ({
    issue,
    evidence: entries.filter((e) => e.issues.includes(issue) && classificationOf(e) === 'evidence').map((e) => ({ entryId: e.id, summary: e.summary, quote: e.quote, sourceId: e.source_id, revision: e.revision })),
    statements: entries.filter((e) => e.issues.includes(issue) && classificationOf(e) === 'statement').map((e) => ({ entryId: e.id, source: e.source, summary: e.summary, revision: e.revision })),
    judicialFindings: entries.filter((e) => e.issues.includes(issue) && /认定|finding|held/i.test(e.summary)).map((e) => ({ entryId: e.id, summary: e.summary })),
    attorneyAnalysis: entries.filter((e) => e.issues.includes(issue) && classificationOf(e) === 'attorney-analysis').map((e) => ({ entryId: e.id, summary: e.summary })),
    conflicts: entries.filter((e) => e.issues.includes(issue) && e.contradicts_entry).map((e) => ({
      entryId: e.id, contradicts: e.contradicts_entry, sideA: e.summary,
      sideB: entries.find((o) => o.id === e.contradicts_entry)?.summary ?? '（被指条目不存在或未登记）',
      note: '矛盾并列呈现，不抹平；以何为准由律师核对原始材料后判断',
    })),
  }))
  const memo = {
    investigationId: parent.id, matterName: parent.matter_name, allegation: parent.allegation, jurisdiction: parent.jurisdiction, privilegeStatus: parent.privilege_status,
    methodology: { documentsReviewed: data.documents, interviews: entries.filter((e) => e.entry_type === 'interview').map((e) => ({ entryId: e.id, source: e.source, dateOfEvent: e.date_of_event })), limitations: data.gaps.map((g) => g.description) },
    sections,
    conclusions: { standard: '证明标准待律师具名（本方法不固定 preponderance；按适用法域程序法确定）', findings: '结论由律师作出；本 memo 只归纳，不闭合结论' },
    chronology: entries.slice().sort((a, b) => (a.date_of_event || '').localeCompare(b.date_of_event || '')).map((e) => ({ date: e.date_of_event, summary: e.summary, entryId: e.id })),
    basedOnRevision: entries.reduce((max, e) => Math.max(max, e.revision), 0),
    caveat: parent.jurisdiction && !/US|美国|United States/i.test(parent.jurisdiction)
      ? `法域=${parent.jurisdiction}：不自动生成美国特权已成立/固定证明标准结论；Upjohn/Weingarten/Garrity 仅美国法域问题，本事项不适用`
      : '特权状态待核（标记不创造特权）；证明标准待具名',
  }
  return {
    memo,
    changedSections: byRevision.length
      ? { newOrRevisedEntries: byRevision.map((e) => ({ entryId: e.id, revision: e.revision, dateOfEvent: e.date_of_event, summary: e.summary })), affectedSections: [...new Set(byRevision.flatMap((e) => e.issues))], note: '同日修正按 entry revision 更新受影响部分，不只按日期' }
      : { newOrRevisedEntries: [], affectedSections: [] },
  }
}

function buildAudienceVersion(db, input) {
  const parent = getInvestigation(db, input?.investigationId), audience = String(input?.audience ?? '')
  if (!AUDIENCES.includes(audience)) throw invalid('audience 闭集：' + AUDIENCES.join('/'))
  const data = getCoverage(db, { investigationId: parent.id }), entries = data.entries, manifest = []
  let seq = 0
  const displayOf = (entryId) => {
    if (audience === 'outside-counsel') return entryId
    const displayId = `${audience.toUpperCase()}-${String(++seq).padStart(3, '0')}`
    manifest.push({ displayId, entryId })
    return displayId
  }
  if (audience === 'hr') {
    return {
      audience, investigationId: parent.id, header: 'Confidential — HR Use Only — Do Not Distribute',
      body: { factualSummary: entries.map((e) => ({ displayId: displayOf(e.id), summary: e.summary })), findingsByIssue: '各指控的 Sustained/Not Sustained/Inconclusive 结论由律师给出后填入；本模板不代结论', recommendedAction: input?.recommendedAction ?? '' },
      excluded: '本摘要不含：privilege 分析、credibility 方法论、法律风险评估、律师内心印象（法律印象不进 HR 版）', manifest, entryIdsHidden: true,
    }
  }
  if (audience === 'leadership') {
    return {
      audience, investigationId: parent.id, header: 'Confidential — Board/Leadership Use Only',
      body: { allegationAndScope: parent.allegation, keyFindings: '律师结论填入处；本摘要不代结论', businessImpact: input?.businessImpact ?? '', companyResponse: input?.companyResponse ?? '' },
      excluded: '不含具体法律分析；entry ID 已隐藏', manifest, entryIdsHidden: true,
    }
  }
  return {
    audience, investigationId: parent.id, header: 'Privileged & Confidential — Attorney Work Product（特权状态待核）',
    body: {
      fullContext: entries.map((e) => ({ entryId: e.id, type: e.entry_type, source: e.source, summary: e.summary, quote: e.quote, contradicts: e.contradicts_entry, issues: e.issues })),
      openThreads: data.gaps.map((g) => ({ gapId: g.id, description: g.description, priority: g.priority })),
      contestedCredibility: entries.filter((e) => e.contradicts_entry).map((e) => ({ entryId: e.id, contradicts: e.contradicts_entry })),
      litigationCriticalDocuments: data.documents.rows.filter((d) => d.state === 'surfaced').map((d) => ({ documentId: d.id, name: d.name, sourceId: d.source_id })),
    },
    manifest: [], entryIdsHidden: false,
  }
}

function addGap(db, cases, input) {
  return runImmediate(db, () => {
    const parent = getInvestigation(db, input?.investigationId)
    const value = pickTexts(input, ['description', 'identifiedFrom', 'sourceToObtain', 'priority'], 'gap')
    if (!value.description) throw invalid('请填写缺口描述（应有而未取得的文档/来源）')
    const now = Date.now(), id = `gap_${randomUUID()}`
    db.prepare(`INSERT INTO investigation_gaps(id,investigation_id,description,identified_from,source_to_obtain,priority,status,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,'open',1,?,?)`)
      .run(id, parent.id, value.description, value.identifiedFrom, value.sourceToObtain, value.priority || 'medium', now, now)
    cases.appendAudit('investigation.gap', id, { investigationId: parent.id })
    return presentInvestigation(db, parent.id)
  })
}

/**
 * 调查服务：落现 cases registry 同一 node:sqlite 物理库。
 * @param {{ cases: { db: import('node:sqlite').DatabaseSync, get: (id: string) => unknown, appendAudit: (kind: string, subject: string, payload?: unknown) => unknown } }} deps - registry 装配段传入的 cases 服务。
 */
export function createInvestigationsService({ cases }) {
  const db = cases.db
  db.exec(`CREATE TABLE IF NOT EXISTS investigations(
    id TEXT PRIMARY KEY,case_id TEXT NOT NULL DEFAULT '',matter_name TEXT NOT NULL,
    allegation TEXT NOT NULL DEFAULT '',complainant TEXT NOT NULL DEFAULT '',respondent TEXT NOT NULL DEFAULT '',
    conduct_timeframe TEXT NOT NULL DEFAULT '',investigation_type TEXT NOT NULL DEFAULT '',
    attorney_directed TEXT NOT NULL DEFAULT '',privilege_status TEXT NOT NULL DEFAULT 'pending_review',
    jurisdiction TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'open',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS investigation_entries(
    id TEXT PRIMARY KEY,investigation_id TEXT NOT NULL,entry_type TEXT NOT NULL,
    date_of_event TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',source_type TEXT NOT NULL DEFAULT '',
    source_id TEXT NOT NULL DEFAULT '',source_revision TEXT NOT NULL DEFAULT '',
    issues_json TEXT NOT NULL DEFAULT '[]',significance TEXT NOT NULL DEFAULT 'background',
    summary TEXT NOT NULL DEFAULT '',quote TEXT NOT NULL DEFAULT '',
    contradicts_entry TEXT NOT NULL DEFAULT '',corroborates_entry TEXT NOT NULL DEFAULT '',
    credibility_note TEXT NOT NULL DEFAULT '',pull_criterion TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_inv_entries ON investigation_entries(investigation_id,created_at);
    CREATE TABLE IF NOT EXISTS investigation_documents(
    id TEXT PRIMARY KEY,investigation_id TEXT NOT NULL,name TEXT NOT NULL,
    source_id TEXT NOT NULL DEFAULT '',state TEXT NOT NULL DEFAULT 'unread',
    text TEXT NOT NULL DEFAULT '',note TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_inv_docs ON investigation_documents(investigation_id,state);
    CREATE TABLE IF NOT EXISTS investigation_gaps(
    id TEXT PRIMARY KEY,investigation_id TEXT NOT NULL,description TEXT NOT NULL,
    identified_from TEXT NOT NULL DEFAULT '',source_to_obtain TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'medium',status TEXT NOT NULL DEFAULT 'open',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)`)
  return {
    db,
    matterAdd: (input) => addMatter(db, cases, input),
    entryAdd: (input) => addEntry(db, cases, input),
    entryUpdate: (input) => updateEntry(db, cases, input),
    coverageUpdate: (input) => batchDocuments(db, cases, input),
    documentState: (input) => updateDocumentState(db, cases, input),
    keywordScan: (input) => scanKeywords(db, input),
    coverage: (input) => getCoverage(db, input),
    memoGenerate: (input) => generateMemo(db, input),
    audienceVersion: (input) => buildAudienceVersion(db, input),
    gapAdd: (input) => addGap(db, cases, input),
    present: (id) => presentInvestigation(db, id),
  }
}

/**
 * 挂载调查面：/api/juscite-cases/investigations* + investigation_entry_add 工具。
 * 正式答复只起草不自动送出（外发沿现 cases/mail 人工确认流）。
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 */
export function mountInvestigations(ctx, service) {
  const route = createBufferedRoute(ctx, '/api/juscite-cases/investigations')
  route('', ['GET', 'HEAD', 'POST'], (req, input) => (req.method === 'POST' ? service.matterAdd(input) : { note: '调查列表走 /item 或 /coverage 面' }))
  route('/item', ['GET', 'HEAD'], (req) => service.present(new URL(req.url).searchParams.get('id')))
  route('/entries', ['POST'], (_req, input) => service.entryAdd(input))
  route('/entries/update', ['POST'], (_req, input) => service.entryUpdate(input))
  route('/documents/batch', ['POST'], (_req, input) => service.coverageUpdate(input))
  route('/documents/state', ['POST'], (_req, input) => service.documentState(input))
  route('/keywords/scan', ['POST'], (_req, input) => service.keywordScan(input))
  route('/coverage', ['GET', 'HEAD'], (req) => service.coverage({ investigationId: new URL(req.url).searchParams.get('id') ?? '' }))
  route('/memo', ['POST'], (_req, input) => service.memoGenerate(input))
  route('/gaps', ['POST'], (_req, input) => service.gapAdd(input))
  route('/audience', ['POST'], (_req, input) => service.audienceVersion(input))
  ctx.tools.register(defineTool({
    name: 'investigation_entry_add',
    description: '内部调查日志追加（A0332）：访谈/材料/律师判断按 entry_type 分开落账，文档类必须挂稳定材料 ID；矛盾用 contradicts_entry 并列登记。不自动认定特权，不代结论，不外发。',
    parameters: {
      investigationId: { type: 'string', required: true, description: '调查事项 id.' },
      entryType: { type: 'string', required: true, description: 'interview / document / attorney-note / gap.' },
      summary: { type: 'string', required: true, description: '本条对案卷的增量（2–5 句）.' },
      sourceId: { type: 'string', required: false, description: '稳定材料 ID（文档类必填）.' },
      sourceRevision: { type: 'string', required: false, description: '材料版本（source_id+revision 溯源）.' },
      issues: { type: 'array', required: false, description: '关联的问题清单.' },
      contradictsEntry: { type: 'string', required: false, description: '与之矛盾的既有 entry ID.' },
      corroboratesEntry: { type: 'string', required: false, description: '与之佐证的既有 entry ID.' },
      pullCriterion: { type: 'string', required: false, description: '文档命中哪条 pull criterion.' },
    },
    async execute(args) { return service.entryAdd(args) },
    presentCall: () => ({ card: 'generic', title: '调查日志追加', kind: 'write' }),
  }))
}
