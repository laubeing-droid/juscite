/**
 * 合同分析方法论框架校验器（P12-W51 / U0279）。
 *
 * 来源：upstream-reasoning `backend/app/services/legal_reasoning/validator.py:50` `validate_contract_reasoning`
 * 许可：无许可文件（未授予复制权，如实登记于 `PROVENANCE.md`，对外发布前待法务核查）。
 * 约束：只拦 `framework: 'legal_reasoning'` 自身产物，不拦人工手写文稿；int ID 改稳定 FID 字符串；禁止未核法条正则引用。
 */
const STATUTORY_REF_RE = /第[一二三四五六七八九十百千万零〇两0-9]+条|\b(?:article|art\.)\s*\d+/i
const REQUIRED_KINDS = Object.freeze(['fact', 'claim', 'evidence'])

export function validateReasoningGraph(graph = {}) {
  const items = Array.isArray(graph?.items) ? graph.items : []
  const edges = Array.isArray(graph?.edges) ? graph.edges : []
  const errors = []
  const missing = []
  const byId = new Map()
  const kindsPresent = new Set()

  for (const item of items) {
    if (!item || !item.id || typeof item.id !== 'string') {
      errors.push({ code: 'invalid_item_id', message: '节点缺少稳定 FID 字符串' })
      continue
    }
    byId.set(item.id, item)
    if (item.kind) kindsPresent.add(item.kind)
    if (item.text && STATUTORY_REF_RE.test(String(item.text))) {
      errors.push({ code: 'unverified_statutory_reference', fid: item.id, message: '方法论框架候选禁止内嵌未核法条引用' })
    }
  }
  for (const k of REQUIRED_KINDS) {
    if (!kindsPresent.has(k)) missing.push(k)
  }
  if (missing.length > 0) {
    errors.push({ code: 'missing_required_kind', missing, message: `缺少框架必要要件: ${missing.join(', ')}` })
  }

  // 检查外部 FID 引用与构建邻接表
  const adj = new Map()
  for (const edge of edges) {
    if (!Array.isArray(edge) || edge.length !== 2) continue
    const [from, to] = edge
    if (!byId.has(from) || !byId.has(to)) {
      errors.push({ code: 'unknown_fid', edge, message: `边引用了不存在的 FID: ${from} -> ${to}` })
      continue
    }
    if (!adj.has(from)) adj.set(from, [])
    adj.get(from).push(to)
  }

  // DFS 环检测
  const state = new Map() // 0=unvisited, 1=visiting, 2=done
  let hasCycle = false
  const dfs = (u) => {
    state.set(u, 1)
    for (const v of (adj.get(u) || [])) {
      const s = state.get(v) || 0
      if (s === 1) { hasCycle = true; return }
      if (s === 0) dfs(v)
      if (hasCycle) return
    }
    state.set(u, 2)
  }
  for (const id of byId.keys()) {
    if ((state.get(id) || 0) === 0) dfs(id)
    if (hasCycle) break
  }
  if (hasCycle) {
    errors.push({ code: 'cycle', message: '方法论推理图存在环路' })
  }

  return {
    ok: errors.length === 0,
    valid: errors.length === 0,
    missing,
    errors,
  }
}

export function mountReasoning(ctx, _registry) {
  const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-cases/case-analysis/validate',
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(req) {
      const b = await req.json().catch(() => ({}))
      if (b?.framework !== 'legal_reasoning') {
        return json({ ok: false, code: 'framework_required', error: '仅校验 framework="legal_reasoning" 产物；人工手写文稿不受本校验拦截' }, 400)
      }
      const res = validateReasoningGraph(b.graph || {})
      return json(res, res.ok ? 200 : 422)
    },
  }), 'juscite-cases: case-analysis/validate')
}
