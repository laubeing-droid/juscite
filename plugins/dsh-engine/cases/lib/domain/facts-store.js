/**
 * 事实底稿共享常量、表/事务存取、受控案卷读面、casefile 导入与快照导出。
 */
import { NamedApiError, invalid } from '../shared.js'
import { businessRequest } from '../../leads.js'
import { factContentHash } from './facts-digests.js'

export const FACT_STATUSES = ['material', 'statement', 'finding', 'counsel', 'ai_candidate']
export const RELATIONS = ['support', 'supplement', 'conflict']
export const MAX_FACTS = 20000

// ── P09-W51（A0798/A0794）：判断三标常量与视觉分档（只作视觉标记，不证事实） ──
export const CLAIM_STANCES = ['claim', 'defend', 'neutral', 'unknown']
export const CONFIDENCE_TIERS = ['critical', 'normal', 'context', 'unknown']
export const CLAIM_DIRECTIONS = ['请求方有利', '抗辩方有利', '中立', 'unknown']
export const CONFIDENCE_LEVELS = ['高', '中', '低', 'unknown']
export const DECISIVE_LIMIT = 2
export const TIER_VISUAL = Object.freeze({
  critical: Object.freeze({ color: '#991B1B', sourceCardType: 'emphasis', provesFact: false }),
  normal: Object.freeze({ color: '#F3F4F6', sourceCardType: 'side_card', provesFact: false }),
  context: Object.freeze({ color: '#E9ECEF', sourceCardType: 'center_card', provesFact: false }),
  unknown: Object.freeze({ color: '#6B7280', sourceCardType: 'unknown', provesFact: false }),
})
export const claimStr = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
export const claimBool = (value) => value === true || value === '是' || value === 'true'

// ── P07-W04（A0797/A1159/A0941/A0942）：庭审攻防分析封闭常量 ──
export const ISSUE_LEVELS = ['core', 'secondary', 'background']
export const ISSUE_KINDS = ['fact', 'legal', 'mixed']
export const ISSUE_STATUSES = ['open', 'pending_review', 'confirmed']
export const COUNTERATTACK_KINDS = ['反诉', '抵销', '违约金酌减', '另案主张']
export const TRIAL_MATURITY = ['L0', 'L1', 'L2', 'L3']

export const now = () => Date.now()

export function ensureFactsTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS case_fact_sheets (
    case_id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL DEFAULT 1,
    payload_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL)`)
}

export function runImmediate(db, write) {
  db.exec('BEGIN IMMEDIATE')
  let result
  try {
    result = write()
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  db.exec('COMMIT')
  return result
}

export function assertExpectedRevision(sheet, expectedRevision, message = '底稿已被另一窗口修改，请刷新后核对再保存。') {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw invalid('需要 expectedRevision（底稿版本号）')
  if (expectedRevision !== sheet.revision) {
    throw new NamedApiError('revision_conflict', message, 409, {
      conflict: { current: sheet.revision, submitted: expectedRevision },
    })
  }
}

export function emptyPayload() {
  return { facts: [], next_fid: 1, used: [], deleted: [], sources: [], pair_traces: [], digests: null, digest_input: null, digest_context: null, trial_analysis: null, issues: [] }
}

export function loadSheet(db, caseId) {
  const row = db.prepare('SELECT * FROM case_fact_sheets WHERE case_id = ?').get(caseId)
  if (!row) return { caseId, revision: 1, payload: emptyPayload(), updatedAt: 0 }
  return { caseId, revision: row.revision, payload: JSON.parse(row.payload_json), updatedAt: row.updated_at }
}

export function writeSheet(db, caseId, expectedRevision, payload) {
  if (expectedRevision !== undefined) {
    const current = db.prepare('SELECT revision FROM case_fact_sheets WHERE case_id = ?').get(caseId)
    if (current && current.revision !== expectedRevision)
      throw new NamedApiError('revision_conflict', '底稿已被另一窗口修改，请刷新后核对再保存。', 409, {
        conflict: { current: current.revision, submitted: expectedRevision },
      })
  }
  const nextRevision = (db.prepare('SELECT revision FROM case_fact_sheets WHERE case_id = ?').get(caseId)?.revision ?? 0) + 1
  payload.revision = nextRevision
  db.prepare(
    `INSERT INTO case_fact_sheets (case_id, revision, payload_json, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(case_id) DO UPDATE SET revision = excluded.revision, payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
  ).run(caseId, nextRevision, JSON.stringify(payload), now())
  return nextRevision
}

/** FID 分配：next_fid 递增（F001…；>999 自然进位 F1000），永不回收。 */
export function allocateFid(payload) {
  const fid = `F${String(payload.next_fid).padStart(3, '0')}`
  payload.next_fid += 1
  return fid
}

/** 受控案卷公开面（EvidenceStore/registry 公开读面）。经本插件既有 evidence 路由回环读取。 */
export function createCaseMaterialsFace(registry) {
  void registry
  const materials = async (caseId, headers, signal) => {
    const result = await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/evidence?caseId=' + encodeURIComponent(caseId), undefined, headers, signal)
    return Array.isArray(result?.evidence) ? result.evidence : []
  }
  const text = async (evidenceId, headers, signal) => {
    const result = await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/evidence/text?evidenceId=' + encodeURIComponent(evidenceId), undefined, headers, signal)
    return typeof result?.text === 'string' ? result.text : ''
  }
  return { materials, text }
}

/** 旧 casefile.json 导入：占用导入内全部 FID，>999 不被 ^F\d{3}$ 锁死。 */
export function importCasefile(payload, casefile) {
  if (!casefile || casefile.schema !== 'juscite-viz-casefile/1' || !Array.isArray(casefile.facts))
    throw invalid('导入的 casefile 必须是 juscite-viz-casefile/1（含 facts 数组）')
  let maxNo = payload.next_fid - 1
  const imported = []
  for (const fact of casefile.facts) {
    const no = /^F(\d+)$/.exec(String(fact.fid ?? ''))?.[1]
    if (!no) throw invalid(`导入事实 FID 形状不符：${JSON.stringify(fact.fid)}`)
    if (payload.used.includes(fact.fid) || payload.deleted.includes(fact.fid) || imported.some((row) => row.fid === fact.fid))
      throw invalid(`导入事实编号重复或与既有底稿冲突：${fact.fid}`)
    maxNo = Math.max(maxNo, Number(no))
    imported.push({
      fid: fact.fid, text: fact.content ?? '', item: fact.item ?? '', date: fact.date ?? '',
      dateCertainty: fact.date_certainty ?? 'exact', parties: fact.parties ?? [], issue: '',
      displayOrder: imported.length + 1, deleted: false, factStatus: 'material', sources: [],
      pairTraces: [], factVersion: 1, contentHash: factContentHash(fact.content ?? ''),
      updatedAt: now(), importedFrom: 'casefile',
    })
  }
  payload.next_fid = maxNo + 1
  for (const fact of imported) {
    payload.facts.push(fact)
    if (!payload.used.includes(fact.fid)) payload.used.push(fact.fid)
  }
  return imported.length
}

/** GET sheet：{caseId, revision, payload}。 */
export function getFactSheet(db, caseId) {
  const sheet = loadSheet(db, caseId)
  const p = sheet.payload
  return {
    caseId, revision: sheet.revision,
    payload: {
      facts: p.facts, nextFid: p.next_fid, used: p.used, deleted: p.deleted,
      sources: p.sources, pairTraces: p.pair_traces, digests: p.digests,
      digestInput: p.digest_input, trialAnalysis: p.trial_analysis ?? null,
      issues: p.issues ?? [], updatedAt: sheet.updatedAt,
    },
  }
}

function buildExportFact(fact, midBySourceId) {
  const first = fact.sources[0]
  return {
    fid: fact.fid, date: fact.date, date_certainty: fact.dateCertainty, item: fact.item,
    content: fact.text, parties: fact.parties,
    mid: first ? midBySourceId.get(first.sourceId) ?? first.sourceId : '',
    locator: first ? [first.page, first.paragraph].filter((v) => v !== null).join('-') || '待补定位' : '待补定位',
    evidence_no: first?.sourceId ?? null, iid: null, relations: [],
    evidence_status: fact.sources.length ? '有书证' : '仅当事人陈述',
    new_evidence: false,
    medium: fact.sources.some((source) => source.factStatus === 'material') ? 'text' : undefined,
    note: fact.issue || '',
    quotes: fact.sources.filter((source) => source.quote).map((source) => source.quote),
    factStatus: fact.factStatus, factVersion: fact.factVersion, contentHash: fact.contentHash, anchors: fact.sources,
  }
}

/** 导出快照：当前已存底稿 → juscite-viz-casefile/1 投影。 */
export async function exportSnapshot(db, registry, deps, caseId, expectedRevision, headers, signal) {
  const sheet = loadSheet(db, caseId)
  if (Number.isSafeInteger(expectedRevision) && expectedRevision !== sheet.revision)
    throw new NamedApiError('revision_conflict', '底稿已变化，刷新快照后重试。', 409, {
      conflict: { current: sheet.revision, submitted: expectedRevision },
    })
  const payload = sheet.payload
  const materialRows = await deps.materials(caseId, headers, signal)
  const caseRow = registry.cases.get(caseId)
  const facts = payload.facts.filter((fact) => !fact.deleted).sort((a, b) => a.displayOrder - b.displayOrder)
  const caseMaterials = materialRows.map((row, index) => ({
    mid: `M${String(index + 1).padStart(2, '0')}`, name: row.name, medium: 'text', pages: 1,
    submitted_by: null, evidence_prefix: null, sourceId: row.id, version: row.sha256 ?? row.revision ?? '', materialId: row.id,
  }))
  const midBySourceId = new Map(caseMaterials.map((row) => [row.sourceId, row.mid]))
  return {
    schema: 'juscite-viz-casefile/1',
    case: { cid: caseId, title: caseRow?.title ?? caseId, program: caseRow?.stage ?? '', generated_by: 'juscite-cases facts', generated_at: new Date().toISOString() },
    materials: caseMaterials,
    reconcile: {
      pages_declared: caseMaterials.length,
      pages_read: materialRows.filter((row) => row.hasText).length,
      unreadable: materialRows.filter((row) => !row.hasText).length,
      external_anchor: `cases.case_fact_sheets:${caseId}:r${sheet.revision}`,
    },
    parties: (caseRow?.parties ?? []).map((party, index) => ({
      pid: `P${index + 1}`, name: party.name ?? String(party ?? ''), roles_verbatim: [party.role ?? ''].filter(Boolean), source: [],
    })),
    facts: facts.map((fact) => buildExportFact(fact, midBySourceId)),
    uncertainties: payload.facts
      .filter((fact) => !fact.deleted && fact.sources.length === 0)
      .map((fact) => ({ fid: fact.fid, what: '未见登记来源锚', why: '该事实尚无已登记来源锚，出处待补' })),
    arithmetic_notes: [],
    snapshot: { revision: sheet.revision, nextFid: payload.next_fid, deleted: payload.deleted, pairTraces: payload.pair_traces.length, digests: payload.digests },
  }
}
