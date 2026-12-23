/**
 * Internal investigations（P02-W14；A0332 内部调查族）。
 *
 * 方法资产 = legal-work-methods employment-legal/skills/internal-investigation/SKILL.md
 * 复制件（Apache-2.0，仓锚 4a6c651889c9），落
 * packaging/assets-src/skills/contract-domain-labor/references/internal-investigation.md；
 * 来源与适配见该目录 SOURCE.md 与 plugins/dsh-engine/PROVENANCE.md。
 *
 * 本模块只保存结构化状态（原 5 模式=建档/追加/查询/备忘/摘要的状态面）：
 *   - 调查业务行落现 cases registry 同一 node:sqlite 物理库；材料行可挂现证据库
 *     稳定 ID（source_id+revision），也可直接带登记文本（合成/一次性批次）——
 *     不另造材料库、不复制案件核。
 *   - 每批文档逐件 readable/failed/surfaced/reviewed-no-significance：无法读
 *     （failed）不计入已读分母；已读分母 = readable+surfaced+reviewed-no-significance。
 *   - 关键词扫描只产候选（每条带文档 ID），完整覆盖与来源缺口可见；
 *     清单是否充分由律师决定（不自动闭合）。
 *   - memo 按问题（issue）归纳证据/陈述/司法认定/律师分析（材料、陈述、认定、
 *     判断分开，SD02）；矛盾（contradicts_entry）并列呈现不抹平；新增/同日修正
 *     按 entry revision 更新受影响部分（不只比日期）；证明标准具名待核，
 *     不固定 preponderance；demeanor 无亲见留空。
 *   - HR/管理层/外部律师三档信息范围不同；外发版隐藏内部 entry ID 但保存
 *     可逆 manifest（displayId→entryId 映射随产物返回，内部溯源不丢）。
 *   - Upjohn/Weingarten/Garrity 仅美国法域研究问题；法域非美国时方法资产标签
 *     保留、不自动生成美国特权已成立/固定证明标准结论。
 *   - 正式答复只起草不自动送出（外发沿现 cases/mail 人工确认流）。
 */
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { NamedApiError } from './index.js'

const invalid = (message) => new NamedApiError('invalid_request', message, 400)

/** 文档处置闭集：failed=无法读（不计已审）；surfaced/reviewed-no-significance=已读有结论。 */
const DOC_STATES = ['unread', 'readable', 'failed', 'surfaced', 'reviewed-no-significance']
const ENTRY_TYPES = ['interview', 'document', 'attorney-note', 'gap']
const SOURCE_TYPES = ['complainant', 'respondent', 'witness', 'document', 'attorney-note']
const SIGNIFICANCE = ['high', 'medium', 'background']
const AUDIENCES = ['hr', 'leadership', 'outside-counsel']

const text = (input, keys, where) => Object.fromEntries(keys.map((key) => {
  const value = input?.[key]
  if (value !== undefined && value !== null && value !== '' && typeof value !== 'string') throw invalid(`${where}.${key} 须为文本`)
  return [key, (value ?? '').toString().trim()]
}))
const jsonField = (value, where) => {
  if (value === undefined || value === null || value === '') return []
  if (!Array.isArray(value)) throw invalid(`${where} 须为数组`)
  return value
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

  const transaction = (write) => {
    db.exec('BEGIN IMMEDIATE')
    try { const value = write(); db.exec('COMMIT'); return value } catch (error) { db.exec('ROLLBACK'); throw error }
  }

  const investigation = (id) => {
    const row = db.prepare('SELECT * FROM investigations WHERE id=?').get(String(id ?? ''))
    if (!row) throw new NamedApiError('not_found', '调查事项不存在', 404)
    return row
  }

  const matterAdd = (input) => transaction(() => {
    const value = text(input, ['matterName', 'allegation', 'complainant', 'respondent', 'conductTimeframe',
      'investigationType', 'attorneyDirected', 'jurisdiction'], 'matter')
    if (!value.matterName || !value.allegation) throw invalid('请填写调查事项名称与指控（plain terms）')
    const caseId = String(input?.caseId ?? '').trim()
    if (caseId && !cases.get(caseId)) throw invalid('关联案件不存在')
    if (value.attorneyDirected && !['yes', 'no', 'unknown'].includes(value.attorneyDirected)) {
      throw invalid('attorneyDirected 只能是 yes/no/unknown（记录事实；privilege 法律地位一律待核）')
    }
    const now = Date.now(), id = `inv_${randomUUID()}`
    db.prepare(`INSERT INTO investigations(id,case_id,matter_name,allegation,complainant,respondent,conduct_timeframe,
      investigation_type,attorney_directed,privilege_status,jurisdiction,status,revision,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,'pending_review',?,'open',1,?,?)`)
      .run(id, caseId, value.matterName, value.allegation, value.complainant, value.respondent, value.conductTimeframe,
        value.investigationType, value.attorneyDirected || 'unknown', value.jurisdiction, now, now)
    cases.appendAudit('investigation.create', id, { caseId, jurisdiction: value.jurisdiction })
    return present(id)
  })

  const entryAdd = (input) => transaction(() => {
    const parent = investigation(input?.investigationId)
    const value = text(input, ['dateOfEvent', 'source', 'sourceType', 'sourceId', 'sourceRevision', 'summary',
      'quote', 'contradictsEntry', 'corroboratesEntry', 'credibilityNote', 'pullCriterion'], 'entry')
    const entryType = String(input?.entryType ?? '')
    if (!ENTRY_TYPES.includes(entryType)) throw invalid('entry_type 闭集：' + ENTRY_TYPES.join('/'))
    if (value.sourceType && !SOURCE_TYPES.includes(value.sourceType)) throw invalid('source_type 闭集：' + SOURCE_TYPES.join('/'))
    if (!value.summary) throw invalid('请填写本条对案卷的增量（summary，2–5 句）')
    const significance = String(input?.significance ?? 'background')
    if (!SIGNIFICANCE.includes(significance)) throw invalid('significance 闭集：' + SIGNIFICANCE.join('/'))
    const issues = jsonField(input?.issues, 'issues').map((row) => String(row))
    if (entryType === 'document' && !value.sourceId) throw invalid('文档类 entry 必须挂稳定材料 ID（sourceId）')
    const now = Date.now(), id = `ent_${randomUUID()}`
    db.prepare(`INSERT INTO investigation_entries(id,investigation_id,entry_type,date_of_event,source,source_type,
      source_id,source_revision,issues_json,significance,summary,quote,contradicts_entry,corroborates_entry,
      credibility_note,pull_criterion,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`)
      .run(id, parent.id, entryType, value.dateOfEvent, value.source, value.sourceType, value.sourceId,
        value.sourceRevision, JSON.stringify(issues), significance, value.summary, value.quote,
        value.contradictsEntry, value.corroboratesEntry, value.credibilityNote, value.pullCriterion, now, now)
    cases.appendAudit('investigation.entry', id, { investigationId: parent.id, entryType, significance })
    return present(parent.id)
  })

  /** 同日修正走 entry 更新（revision 递增）——memo 增量按 revision 而非只按日期。 */
  const entryUpdate = (input) => transaction(() => {
    const row = db.prepare('SELECT * FROM investigation_entries WHERE id=?').get(String(input?.id ?? ''))
    if (!row) throw new NamedApiError('not_found', '日志条目不存在（更新须按稳定 ID）', 404)
    if (!Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision < 1) throw invalid('修改须携带 expectedRevision 版本号')
    if (row.revision !== input.expectedRevision) throw new NamedApiError('revision_conflict', '日志条目已被另一窗口修改，请刷新核对', 409)
    const patch = text(input, ['summary', 'quote', 'credibilityNote'], 'entry')
    if (patch.credibilityNote !== undefined) patch.credibility_note = patch.credibilityNote
    if (input?.significance !== undefined) {
      if (!SIGNIFICANCE.includes(input.significance)) throw invalid('significance 闭集不符')
      patch.significance = input.significance
    }
    if (input?.issues !== undefined) patch.issues_json = JSON.stringify(jsonField(input.issues, 'issues').map(String))
    const keys = Object.keys(patch).filter((k) => k !== 'credibilityNote')
    if (keys.length) {
      db.prepare(`UPDATE investigation_entries SET ${keys.map((k) => k + '=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`)
        .run(...keys.map((k) => patch[k]), Date.now(), row.id)
    }
    cases.appendAudit('investigation.entry.update', row.id, { investigationId: row.investigation_id, patch: keys })
    return present(row.investigation_id)
  })

  /**
   * 批次登记：每批文档逐件 readable/failed/surfaced/reviewed-no-significance。
   * failed=无法读（不计已审）；surfaced/reviewed-no-significance 也可后续经
   * /documents/state 确认（关键词候选只是候选）。
   */
  const coverageUpdate = (input) => transaction(() => {
    const parent = investigation(input?.investigationId)
    const documents = jsonField(input?.documents, 'documents')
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
      db.prepare(`INSERT INTO investigation_documents(id,investigation_id,name,source_id,state,text,note,revision,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,1,?,?)`)
        .run(id, parent.id, String(doc.name).trim(), String(doc.sourceId ?? '').trim(), state, body,
          String(doc.note ?? '').trim(), now, now)
      return { id, name: String(doc.name).trim(), state }
    })
    cases.appendAudit('investigation.batch', parent.id, { count: results.length,
      failed: results.filter((row) => row.state === 'failed').length })
    return { ...present(parent.id), batch: results }
  })

  const documentState = (input) => transaction(() => {
    const row = db.prepare('SELECT * FROM investigation_documents WHERE id=?').get(String(input?.id ?? ''))
    if (!row) throw new NamedApiError('not_found', '文档行不存在', 404)
    if (!Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision < 1) throw invalid('修改须携带 expectedRevision 版本号')
    if (row.revision !== input.expectedRevision) throw new NamedApiError('revision_conflict', '文档行已被另一窗口修改', 409)
    const state = String(input?.state ?? '')
    if (!DOC_STATES.includes(state)) throw invalid('state 闭集：' + DOC_STATES.join('/'))
    if (['surfaced', 'reviewed-no-significance'].includes(state) && row.state === 'failed') {
      throw invalid('无法读的文档不能改判已读状态；先取得可读副本再重新登记')
    }
    db.prepare('UPDATE investigation_documents SET state=?,note=?,revision=revision+1,updated_at=? WHERE id=?')
      .run(state, String(input?.note ?? row.note ?? '').trim(), Date.now(), row.id)
    cases.appendAudit('investigation.document.state', row.id, { investigationId: row.investigation_id, state })
    return present(row.investigation_id)
  })

  /** 关键词扫描：只产候选（每条带文档 ID 与触发词）；不自动改判 surfaced。 */
  const keywordScan = (input) => {
    const parent = investigation(input?.investigationId)
    const keywords = jsonField(input?.keywords, 'keywords').map((row) => String(row).trim()).filter(Boolean)
    if (!keywords.length) throw invalid('keywords 须为非空数组；关键词仅候选，完整覆盖由律师判断')
    const docs = db.prepare('SELECT * FROM investigation_documents WHERE investigation_id=?').all(parent.id)
    const hits = []
    for (const doc of docs) {
      if (!doc.text) continue
      const matched = keywords.filter((keyword) => doc.text.includes(keyword))
      if (matched.length) hits.push({ documentId: doc.id, name: doc.name, state: doc.state, matched, sourceId: doc.source_id })
    }
    return { investigationId: parent.id, keywords, hits, missed: docs.filter((doc) => doc.state !== 'failed' && doc.state !== 'unread' && !hits.some((hit) => hit.documentId === doc.id)).map((doc) => ({ documentId: doc.id, name: doc.name, state: doc.state })),
      note: '候选仅为候选；未命中≠无遗漏事实。surfaced 状态由律师/登记流程确认。' }
  }

  /** 覆盖清单：真实分母（无法读不计已审）+ 来源缺口。 */
  const entriesOf = (id) => db.prepare('SELECT * FROM investigation_entries WHERE investigation_id=? ORDER BY created_at,id').all(id)
    .map((entry) => ({ ...entry, issues: JSON.parse(entry.issues_json) }))
  const coverage = (input) => {
    const parent = investigation(input?.investigationId)
    const docs = db.prepare('SELECT * FROM investigation_documents WHERE investigation_id=?').all(parent.id)
    const entries = entriesOf(parent.id)
    const gaps = db.prepare('SELECT * FROM investigation_gaps WHERE investigation_id=? ORDER BY created_at,id').all(parent.id)
    const count = (state) => docs.filter((doc) => doc.state === state).length
    return {
      investigationId: parent.id,
      documents: { total: docs.length, failed: count('failed'), unread: count('unread'), readable: count('readable'),
        surfaced: count('surfaced'), reviewedNoSignificance: count('reviewed-no-significance'),
        reviewedTotal: docs.filter((doc) => doc.state !== 'failed' && doc.state !== 'unread').length,
        rows: docs.map((doc) => ({ id: doc.id, name: doc.name, sourceId: doc.source_id, state: doc.state, note: doc.note, revision: doc.revision })) },
      entries: entries.map((entry) => ({ ...entry, issues: JSON.parse(entry.issues_json) })),
      gaps: gaps.map((row) => ({ ...row })),
      note: '已读分母=readable+surfaced+reviewed-no-significance；failed 不计已审；每条命中/未命中有 ID，不宣称无遗漏事实。',
    }
  }

  /** 证据分型（SD02 材料/陈述/认定/判断分开）：memo 按问题归纳用。 */
  const classificationOf = (entry) => {
    if (entry.entry_type === 'document') return 'evidence'
    if (entry.source_type === 'complainant' || entry.source_type === 'respondent' || entry.source_type === 'witness') return 'statement'
    if (entry.entry_type === 'attorney-note') return 'attorney-analysis'
    return 'statement'
  }

  /**
   * memo 增量生成：按问题归纳证据/陈述/司法认定/律师分析；矛盾并列；
   * 新增或同日修正（entry revision 高于 basedOnRevision 的条目）→ affectedSections。
   * 证明标准具名待核（不固定 preponderance）；demeanor 无亲见留空。
   */
  const memoGenerate = (input) => {
    const parent = investigation(input?.investigationId)
    const data = coverage({ investigationId: parent.id })
    const entries = data.entries
    const byRevision = entries.filter((entry) => !input?.basedOnRevision || entry.revision > Number(input.basedOnRevision))
    const issues = [...new Set(entries.flatMap((entry) => entry.issues))]
    const sections = (issues.length ? issues : ['（日志尚无 issue 标注；先在 entry 上登记 issues）']).map((issue) => ({
      issue,
      evidence: entries.filter((entry) => entry.issues.includes(issue) && classificationOf(entry) === 'evidence')
        .map((entry) => ({ entryId: entry.id, summary: entry.summary, quote: entry.quote, sourceId: entry.source_id, revision: entry.revision })),
      statements: entries.filter((entry) => entry.issues.includes(issue) && classificationOf(entry) === 'statement')
        .map((entry) => ({ entryId: entry.id, source: entry.source, summary: entry.summary, revision: entry.revision })),
      judicialFindings: entries.filter((entry) => entry.issues.includes(issue) && /认定|finding|held/i.test(entry.summary))
        .map((entry) => ({ entryId: entry.id, summary: entry.summary })),
      attorneyAnalysis: entries.filter((entry) => entry.issues.includes(issue) && classificationOf(entry) === 'attorney-analysis')
        .map((entry) => ({ entryId: entry.id, summary: entry.summary })),
      conflicts: entries.filter((entry) => entry.issues.includes(issue) && entry.contradicts_entry)
        .map((entry) => ({ entryId: entry.id, contradicts: entry.contradicts_entry,
          sideA: entry.summary, sideB: entries.find((other) => other.id === entry.contradicts_entry)?.summary ?? '（被指条目不存在或未登记）',
          note: '矛盾并列呈现，不抹平；以何为准由律师核对原始材料后判断' })),
    }))
    const memo = {
      investigationId: parent.id, matterName: parent.matter_name, allegation: parent.allegation,
      jurisdiction: parent.jurisdiction,
      privilegeStatus: parent.privilege_status,
      methodology: { documentsReviewed: data.documents, interviews: entries.filter((entry) => entry.entry_type === 'interview').map((entry) => ({ entryId: entry.id, source: entry.source, dateOfEvent: entry.date_of_event })),
        limitations: data.gaps.map((gap) => gap.description) },
      sections,
      conclusions: { standard: '证明标准待律师具名（本方法不固定 preponderance；按适用法域程序法确定）',
        findings: '结论由律师作出；本 memo 只归纳，不闭合结论' },
      chronology: entries.slice().sort((a, b) => (a.date_of_event || '').localeCompare(b.date_of_event || ''))
        .map((entry) => ({ date: entry.date_of_event, summary: entry.summary, entryId: entry.id })),
      basedOnRevision: entries.reduce((max, entry) => Math.max(max, entry.revision), 0),
      caveat: parent.jurisdiction && !/US|美国|United States/i.test(parent.jurisdiction)
        ? `法域=${parent.jurisdiction}：不自动生成美国特权已成立/固定证明标准结论；Upjohn/Weingarten/Garrity 仅美国法域问题，本事项不适用`
        : '特权状态待核（标记不创造特权）；证明标准待具名',
    }
    return { memo,
      changedSections: byRevision.length ? { newOrRevisedEntries: byRevision.map((entry) => ({ entryId: entry.id, revision: entry.revision, dateOfEvent: entry.date_of_event, summary: entry.summary })),
        affectedSections: [...new Set(byRevision.flatMap((entry) => entry.issues))], note: '同日修正按 entry revision 更新受影响部分，不只按日期' } : { newOrRevisedEntries: [], affectedSections: [] } }
  }

  /**
   * 三档受众摘要（信息范围沿源方法）：HR=无内部法律印象/无 entry ID；
   * 管理层=高层治理决策视角；外部律师=完整源链。外发版（HR/管理层）隐藏内部
   * entry ID 但 manifest 保存可逆映射（displayId→内部 entryId），内部溯源不丢。
   */
  const audienceVersion = (input) => {
    const parent = investigation(input?.investigationId)
    const audience = String(input?.audience ?? '')
    if (!AUDIENCES.includes(audience)) throw invalid('audience 闭集：' + AUDIENCES.join('/'))
    const data = coverage({ investigationId: parent.id })
    const entries = data.entries
    let seq = 0
    const manifest = []
    const displayOf = (entryId) => {
      if (audience === 'outside-counsel') return entryId
      seq += 1
      const displayId = `${audience.toUpperCase()}-${String(seq).padStart(3, '0')}`
      manifest.push({ displayId, entryId })
      return displayId
    }
    if (audience === 'hr') {
      return {
        audience, investigationId: parent.id,
        header: 'Confidential — HR Use Only — Do Not Distribute',
        body: { factualSummary: entries.map((entry) => ({ displayId: displayOf(entry.id), summary: entry.summary })),
          findingsByIssue: '各指控的 Sustained/Not Sustained/Inconclusive 结论由律师给出后填入；本模板不代结论',
          recommendedAction: input?.recommendedAction ?? '' },
        excluded: '本摘要不含：privilege 分析、credibility 方法论、法律风险评估、律师内心印象（法律印象不进 HR 版）',
        manifest,
        entryIdsHidden: true,
      }
    }
    if (audience === 'leadership') {
      return {
        audience, investigationId: parent.id,
        header: 'Confidential — Board/Leadership Use Only',
        body: { allegationAndScope: parent.allegation, keyFindings: '律师结论填入处；本摘要不代结论',
          businessImpact: input?.businessImpact ?? '', companyResponse: input?.companyResponse ?? '' },
        excluded: '不含具体法律分析；entry ID 已隐藏',
        manifest, entryIdsHidden: true,
      }
    }
    return {
      audience, investigationId: parent.id,
      header: 'Privileged & Confidential — Attorney Work Product（特权状态待核）',
      body: { fullContext: entries.map((entry) => ({ entryId: entry.id, type: entry.entry_type, source: entry.source,
          summary: entry.summary, quote: entry.quote, contradicts: entry.contradicts_entry, issues: entry.issues })),
        openThreads: data.gaps.map((gap) => ({ gapId: gap.id, description: gap.description, priority: gap.priority })),
        contestedCredibility: entries.filter((entry) => entry.contradicts_entry).map((entry) => ({ entryId: entry.id, contradicts: entry.contradicts_entry })),
        litigationCriticalDocuments: data.documents.rows.filter((doc) => doc.state === 'surfaced').map((doc) => ({ documentId: doc.id, name: doc.name, sourceId: doc.source_id })) },
      manifest: [], entryIdsHidden: false,
    }
  }

  const present = (id) => {
    const row = investigation(id)
    return { investigation: row, coverage: coverage({ investigationId: id }).documents, entries: entriesOf(id),
      gaps: db.prepare('SELECT * FROM investigation_gaps WHERE investigation_id=?').all(id) }
  }

  const gapAdd = (input) => transaction(() => {
    const parent = investigation(input?.investigationId)
    const value = text(input, ['description', 'identifiedFrom', 'sourceToObtain', 'priority'], 'gap')
    if (!value.description) throw invalid('请填写缺口描述（应有而未取得的文档/来源）')
    const now = Date.now(), id = `gap_${randomUUID()}`
    db.prepare(`INSERT INTO investigation_gaps(id,investigation_id,description,identified_from,source_to_obtain,priority,status,revision,created_at,updated_at)
      VALUES(?,?,?,?,?,?,'open',1,?,?)`)
      .run(id, parent.id, value.description, value.identifiedFrom, value.sourceToObtain, value.priority || 'medium', now, now)
    cases.appendAudit('investigation.gap', id, { investigationId: parent.id })
    return present(parent.id)
  })

  return { db, matterAdd, entryAdd, entryUpdate, coverageUpdate, documentState, keywordScan, coverage,
    memoGenerate, audienceVersion, gapAdd, present }
}

/**
 * 挂载调查面：/api/juscite-cases/investigations* + investigation_entry_add 工具。
 * 正式答复只起草不自动送出（外发沿现 cases/mail 人工确认流）。
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 */
export function mountInvestigations(ctx, service) {
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/investigations${path}`, methods, requestBody: 'buffered',
    async fetch(request) {
      try {
        let input
        if (request.method === 'POST') {
          try { input = await request.json() } catch (error) { if (error instanceof SyntaxError) throw invalid('JSON请求格式错误'); throw error }
          if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('请提供资料对象')
        }
        return Response.json({ ok: true, ...await handler(request, input) }, { headers: { 'cache-control': 'no-store' } })
      } catch (error) {
        return Response.json({ ok: false, code: error.code || 'internal_error', message: error.message }, { status: error.status || 500 })
      }
    },
  }), `juscite-cases: /api/juscite-cases/investigations${path}`)

  route('', ['GET', 'HEAD', 'POST'], (request, input) => {
    if (request.method === 'POST') return service.matterAdd(input)
    return { note: '调查列表走 /item 或 /coverage 面' }
  })
  route('/item', ['GET', 'HEAD'], (request) => service.present(new URL(request.url).searchParams.get('id')))
  route('/entries', ['POST'], (_request, input) => service.entryAdd(input))
  route('/entries/update', ['POST'], (_request, input) => service.entryUpdate(input))
  route('/documents/batch', ['POST'], (_request, input) => service.coverageUpdate(input))
  route('/documents/state', ['POST'], (_request, input) => service.documentState(input))
  route('/keywords/scan', ['POST'], (_request, input) => service.keywordScan(input))
  route('/coverage', ['GET', 'HEAD'], (request) => service.coverage({ investigationId: new URL(request.url).searchParams.get('id') ?? '' }))
  route('/memo', ['POST'], (_request, input) => service.memoGenerate(input))
  route('/gaps', ['POST'], (_request, input) => service.gapAdd(input))
  route('/audience', ['POST'], (_request, input) => service.audienceVersion(input))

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
