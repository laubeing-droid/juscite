/**
 * Agent 项目路由评分与确认（P12-W51 / A0595）。
 *
 * 来源：doc-heuristics `out/main/index.js` `matchProjectRoute` / `projectRouteScore`
 * 许可：无许可文件（未授予复制权，如实登记于 `PROVENANCE.md`，对外发布前待法务核查）。
 * 规则：
 *   - 案号精确命中 +1000、当事人含查询 +300、标题含 +100、案由泛词 +50；
 *   - 低于阈值 400 或仅命中案由泛词时 `autoBind: false`，须用户显式确认；
 *   - 拒绝本候选本轮记住（`session_key`），`fixed` 固定案不可暗换。
 */
import { randomUUID } from 'node:crypto'

export const AUTO_BIND_THRESHOLD = 400

export function projectRouteScore(query, caseRow = {}) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return { score: 0, matchedFields: [] }
  let score = 0
  const matchedFields = []
  const caseNo = String(caseRow.case_no || caseRow.caseNo || '').trim().toLowerCase()
  const party = String(caseRow.party || caseRow.client || '').trim().toLowerCase()
  const title = String(caseRow.title || '').trim().toLowerCase()
  const cause = String(caseRow.cause || caseRow.case_type || '').trim().toLowerCase()
  if (caseNo && (q === caseNo || q.includes(caseNo))) {
    score += 1000
    matchedFields.push('case_no')
  }
  if (party && (q.includes(party) || party.includes(q))) {
    score += 300
    matchedFields.push('party')
  }
  if (title && (q.includes(title) || title.includes(q))) {
    score += 100
    matchedFields.push('title')
  }
  if (cause && (q.includes(cause) || cause.includes(q))) {
    score += 50
    matchedFields.push('cause')
  }
  return { score, matchedFields }
}

export function matchProjectRoute(query, rows = [], { rejectedIds = new Set() } = {}) {
  const scored = []
  for (const row of rows || []) {
    if (!row || rejectedIds.has(row.id)) continue
    const { score, matchedFields } = projectRouteScore(query, row)
    if (score > 0) {
      scored.push({
        caseId: row.id,
        caseNo: row.case_no || row.caseNo || '',
        party: row.party || row.client || '',
        title: row.title || '',
        score,
        matchedFields,
        updatedAt: row.updated_at || row.updatedAt || '',
      })
    }
  }
  scored.sort((a, b) => b.score - a.score || String(b.updatedAt).localeCompare(String(a.updatedAt)))
  const candidates = scored.slice(0, 5)
  const top = candidates[0] || null
  // 保守确认：默认须用户确认；高分（>=400）也返回 needsProjectConfirm，绝不静默注入另案材料
  const autoBind = false
  return {
    candidates,
    scored,
    autoBind,
    needsProjectConfirm: Boolean(top && top.score >= AUTO_BIND_THRESHOLD),
    needsProjectChoice: candidates.length > 1,
  }
}

export function ensureProjectRoutingSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_route_decisions (
      id TEXT PRIMARY KEY,
      session_key TEXT NOT NULL,
      case_id TEXT NOT NULL,
      decision TEXT NOT NULL CHECK(decision IN('confirmed','rejected','fixed')),
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_route_decisions_session ON project_route_decisions(session_key);
  `)
}

export function mountProjectRouting(ctx, registry) {
  const db = registry.cases.db
  ensureProjectRoutingSchema(db)
  const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
  const route = (sub, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/routing${sub}`,
    methods,
    requestBody: 'buffered',
    async fetch(req) {
      try { return json(await handler(req)) } catch (e) {
        return json({ ok: false, code: e?.code || 'routing_error', error: e?.message || String(e) }, Number(e?.status) || 400)
      }
    },
  }), `juscite-cases: routing${sub}`)

  route('/match', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    const sessionKey = String(b.sessionKey || b.session_key || '').trim()
    const query = String(b.query || '').trim()
    const fixedRow = sessionKey
      ? db.prepare("SELECT case_id FROM project_route_decisions WHERE session_key = ? AND decision = 'fixed' ORDER BY created_at DESC LIMIT 1").get(sessionKey)
      : null
    if (fixedRow) {
      return { ok: true, fixed: true, boundCaseId: fixedRow.case_id, candidates: [], autoBind: false, needsProjectConfirm: false }
    }
    const rejectedRows = sessionKey
      ? db.prepare("SELECT case_id FROM project_route_decisions WHERE session_key = ? AND decision = 'rejected'").all(sessionKey)
      : []
    const rejectedIds = new Set(rejectedRows.map((r) => r.case_id))
    let rows = []
    try {
      rows = typeof registry.cases.list === 'function' ? registry.cases.list({ limit: 500 }) : db.prepare('SELECT * FROM cases LIMIT 500').all()
    } catch {
      try { rows = db.prepare('SELECT * FROM cases LIMIT 500').all() } catch { rows = [] }
    }
    const result = matchProjectRoute(query, Array.isArray(rows) ? rows : (rows?.items || []), { rejectedIds })
    return { ok: true, fixed: false, sessionKey, ...result }
  })

  route('/decide', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    const sessionKey = String(b.sessionKey || b.session_key || '').trim()
    const caseId = String(b.caseId || b.case_id || '').trim()
    const decision = String(b.decision || '').trim()
    if (!sessionKey || !caseId || !['confirmed', 'rejected', 'fixed'].includes(decision)) {
      throw Object.assign(new Error('路由决定需要 sessionKey/caseId 及合法 decision'), { code: 'invalid_route_decision', status: 400 })
    }
    const existingFixed = db.prepare("SELECT case_id FROM project_route_decisions WHERE session_key = ? AND decision = 'fixed' ORDER BY created_at DESC LIMIT 1").get(sessionKey)
    if (existingFixed && existingFixed.case_id !== caseId) {
      throw Object.assign(new Error(`本会话已固定绑定案件 ${existingFixed.case_id}，不可暗换`), { code: 'route_fixed_locked', status: 409 })
    }
    const id = `rd_${randomUUID().slice(0, 12)}`
    db.prepare('INSERT INTO project_route_decisions (id, session_key, case_id, decision, created_at) VALUES (?,?,?,?,?)')
      .run(id, sessionKey, caseId, decision, Date.now())
    return { ok: true, id, sessionKey, caseId, decision, fixed: decision === 'fixed' }
  })
}
