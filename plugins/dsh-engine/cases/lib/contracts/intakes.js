/**
 * P04-W03 (A0021) contract request intake triage routes (/api/juscite-cases/contracts/{save,item,list}).
 */
import { randomUUID } from 'node:crypto'
import { invalid } from '../shared.js'
import { createBufferedRoute, notFound } from './http.js'

const INTAKE_SOURCES = ['policy', 'request', 'contract']
const INTAKE_TIERS = ['full', 'targeted', 'selfserve']
const MONETARY_KEY = /金额|价款|费用|amount|price|fee|value/i
const numericOf = (value) => {
  const match = /(\d[\d,，]*(?:\.\d+)?)/.exec(String(value ?? ''))
  return match ? Number(match[1].replace(/[,\s，]/g, '')) : null
}

const presentIntake = (row) => {
  const facts = JSON.parse(row.deal_facts_json || '[]')
  return { ...row, dealFacts: Array.isArray(facts) ? facts : [], conflicts: JSON.parse(row.conflicts_json || '[]'), tiers: JSON.parse(row.tiers_json || '{}'), route: JSON.parse(row.route_json || '{}') }
}

const getIntakeDetail = (db, id) => {
  const row = db.prepare('SELECT * FROM contract_intakes WHERE id=?').get(String(id ?? ''))
  if (!row) throw notFound('合同请求分诊记录不存在')
  return presentIntake(row)
}

function saveContractIntake(db, workspace, input) {
  return workspace.transaction(() => {
    const parent = workspace.project(input.project_id), title = String(input.title ?? '').trim()
    if (!title) throw invalid('请填写合同请求标题')
    const facts = Array.isArray(input.dealFacts) ? input.dealFacts : []
    for (const [index, fact] of facts.entries()) {
      if (!fact || typeof fact !== 'object') throw invalid(`dealFacts[${index}] 须为对象`)
      if (typeof fact.key !== 'string' || !fact.key.trim()) throw invalid(`dealFacts[${index}].key 须为非空文本`)
      if (typeof fact.value !== 'string') throw invalid(`dealFacts[${index}].value 须为文本；未知如实留空，不猜`)
      if (!INTAKE_SOURCES.includes(fact.source)) throw invalid(`dealFacts[${index}].source 闭集：${INTAKE_SOURCES.join('/')}`)
    }
    const byKey = new Map()
    for (const fact of facts) {
      const clean = { key: fact.key.trim(), value: fact.value, source: fact.source }
      byKey.set(clean.key, [...(byKey.get(clean.key) ?? []), clean])
    }
    const conflicts = []
    for (const [key, items] of byKey) {
      if (items.length < 2 || new Set(items.map((i) => i.value)).size < 2) continue
      let resolution = 'conservative', conservativeValue = null
      if (MONETARY_KEY.test(key)) {
        const numbers = items.map((i) => numericOf(i.value))
        if (numbers.every((n) => n !== null)) conservativeValue = Math.min(...numbers)
        else resolution = 'pending'
      }
      conflicts.push({ key, values: items.map(({ value, source }) => ({ value, source })), resolution, ...(conservativeValue !== null ? { conservativeValue } : {}) })
    }
    const tier = input.tier === undefined || input.tier === null || input.tier === '' ? 'full' : input.tier
    if (!INTAKE_TIERS.includes(tier)) throw invalid('tier 闭集：' + INTAKE_TIERS.join('/') + '；不套默认金额阈值，分档只由分诊显式给出')
    const tiers = { tier, reason: typeof input.tierReason === 'string' ? input.tierReason.trim() : '' }
    let routeDecision = {}
    if (input.route !== undefined && input.route !== null) {
      if (typeof input.route !== 'object' || Array.isArray(input.route)) throw invalid('route 须为对象（审查路由与理由）')
      routeDecision = input.route
    }
    const status = input.status === undefined || input.status === null || input.status === '' ? 'open' : String(input.status).trim()
    const now = Date.now(), id = `intake_${randomUUID()}`
    db.prepare('INSERT INTO contract_intakes(id,project_id,title,deal_facts_json,conflicts_json,tiers_json,route_json,status,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,1,?,?)')
      .run(id, parent.id, title, JSON.stringify([...byKey.values()].flat()), JSON.stringify(conflicts), JSON.stringify(tiers), JSON.stringify(routeDecision), status, now, now)
    return getIntakeDetail(db, id)
  })
}

export function p04w03MountContractIntakes(ctx, workspace) {
  const db = workspace.db
  db.exec(`CREATE TABLE IF NOT EXISTS contract_intakes(
    id TEXT PRIMARY KEY,project_id TEXT NOT NULL,title TEXT NOT NULL,
    deal_facts_json TEXT NOT NULL DEFAULT '{}',conflicts_json TEXT NOT NULL DEFAULT '[]',
    tiers_json TEXT NOT NULL DEFAULT '{}',route_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'open',revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_contract_intakes_project ON contract_intakes(project_id,created_at)`)
  const route = createBufferedRoute(ctx, '/api/juscite-cases/contracts')
  route('/save', ['POST'], (_req, input) => saveContractIntake(db, workspace, input))
  route('/item', ['GET', 'HEAD'], (req) => getIntakeDetail(db, new URL(req.url).searchParams.get('id')))
  route('/list', ['GET', 'HEAD'], (req) => {
    const projectId = new URL(req.url).searchParams.get('project_id')
    workspace.project(projectId)
    const rows = db.prepare('SELECT * FROM contract_intakes WHERE project_id=? ORDER BY created_at DESC,id').all(projectId).map(presentIntake)
    return { intakes: rows, count: rows.length }
  })
}
