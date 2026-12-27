/**
 * A0200 证据结构化建议（关键词矩阵确定性兜底 + 可选现 Pi 结构输出）。
 *
 * 来源（集中令登记：plugins/dsh-engine/PROVENANCE.md 本包节）：
 * upstream-reasoning backend/app/agents/evidence_agent.py（无许可文件，未授予复制权；
 * 业主 2026-12-08 授权照搬后适配）的 EVIDENCE_SKILL_VERSION='evidence-matrix.v1'
 * 规则表与补件说明文案。改了什么（修源三错法 + 现案件侧接线）：
 *  1. 不拼 merged text：逐材料、逐页/段落匹配，每条候选带各自 sourceRefs
 *     [{sourceId,revision,page,quote}]（quote 为原文逐字片段）；
 *  2. 不固定首份 filename：候选只锚定实际命中的材料，不用 documents[0]；
 *  3. 规则条件显式化：『未解除劳动合同』不再触发『未签书面劳动合同』规则；
 *  4. 输出的是待收集/补强建议候选（suggested/received/verified 状态分开），
 *     不自动登记为证据、不进入已收证据目录；LLM 支路经 analysis.js 现 Pi
 *     结构输出，4000 字/20 项截断显式给出未覆盖范围。
 */
import { randomUUID } from 'node:crypto'
import { runAnalysisModelJson, parseJsonText } from './analysis.js'
import { jsonResponse, parseJsonSafe } from './lib/shared.js'

export const EVIDENCE_SKILL_VERSION = 'evidence-matrix.v1'

/** 关键词矩阵（逐条等价承接 upstream-reasoning evidence_agent.py 的五组规则；未签合同条件显式化）。 */
export const EVIDENCE_RULES = [
  { id: 'salary_flow', pattern: /工资|银行/, name: '工资流水', category: '劳动关系',
    factToProve: '证明双方存在持续用工和工资支付关系', strength: 'high', notes: '建议补充银行流水原件或电子回单。' },
  { id: 'chat_record', pattern: /微信|聊天/, name: '微信/工作群聊天记录', category: '用工管理',
    factToProve: '证明工作安排、解除通知或公司管理事实', strength: 'medium', notes: '需保留原始载体并导出完整上下文。' },
  { id: 'unsigned_contract',
    // 显式条件：未签/未订立/没有签 + 劳动合同；『未解除劳动合同』不命中。
    pattern: /(?:未签(?:订|定|署)?|未订立|没有签(?:订|定|署)?|无书面)(?:书面)?劳动合同/,
    name: '未签书面劳动合同事实说明', category: '合同订立',
    factToProve: '证明超过法定期限未签书面劳动合同', strength: 'medium', notes: '可与入职通知、工资流水共同使用。' },
  { id: 'termination_notice', pattern: /解除|不用来上班/, name: '解除通知截图', category: '解除争议',
    factToProve: '证明用人单位作出解除劳动关系的意思表示', strength: 'high', notes: '需要标明发送人身份和发送日期。' },
  { id: 'onboarding', pattern: /入职/, name: '入职通知或邮件', category: '入职时间',
    factToProve: '证明入职日期、岗位与薪资约定', strength: 'high', notes: '用于计算二倍工资和赔偿金期间。' },
]
const FALLBACK_RULE = {
  id: 'fallback', name: '案件材料摘要', category: '基础事实',
  factToProve: '初步证明案件事实，需要继续补强原始材料', strength: 'low',
  notes: '当前材料较少，建议上传工资、考勤、聊天记录。',
}
const PAGE_SEP = /[。\n；;！？!?]/
const MAX_LLM_CHARS = 4000
const MAX_LLM_ITEMS = 20

function pagesOf(store, file) {
  const { db } = store
  const rows = db.prepare(`SELECT page_no AS page,text,revision FROM page_text_revisions
    WHERE evidence_id=? AND (page_no,revision) IN (SELECT page_no,MAX(revision) FROM page_text_revisions WHERE evidence_id=? GROUP BY page_no)
    ORDER BY page_no`).all(file.id, file.id)
  if (rows.length) return rows
  const raw = db.prepare('SELECT text,updated_at AS revision FROM evidence_text WHERE evidence_id=?').get(file.id)
  return raw?.text ? raw.text.split('\f').map((text, index) => ({ page: index + 1, text, revision: raw.revision })) : []
}

function quoteAround(text, match) {
  const idx = match.index ?? 0, endIdx = idx + (match[0]?.length ?? 0)
  let start = idx, end = endIdx
  while (start > 0 && !PAGE_SEP.test(text[start - 1]) && idx - start < 60) start--
  while (end < text.length && !PAGE_SEP.test(text[end]) && end - endIdx < 60) end++
  const quote = text.slice(start, end).trim()
  return quote && text.includes(quote) ? quote : (text.slice(idx, end).trim() || match[0] || '').trim()
}

function recordStatusMap(env, caseId) {
  const map = new Map()
  const rows = env.db.prepare('SELECT * FROM evidence_records WHERE case_id=? AND deleted_at IS NULL ORDER BY created_at,rowid').all(caseId)
  for (const row of rows) {
    const detail = parseJsonSafe(row.detail, {}) || {}
    const prior = map.get(row.fid)
    const status = detail.approvalStatus === 'approved' ? 'verified' : 'received'
    if (!prior || prior.status !== 'verified') map.set(row.fid, { status, recordId: row.id, revision: row.revision })
  }
  return map
}

function selectCaseFiles(env, caseId, materialIds) {
  const files = env.evidenceStore.listByCase(caseId).slice().sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id))
  const wanted = Array.isArray(materialIds) && materialIds.length ? new Set(materialIds) : null
  const selected = wanted ? files.filter((file) => wanted.has(file.id)) : files
  const missing = wanted ? [...wanted].filter((id) => !files.some((file) => file.id === id)) : []
  return { files, selected, missing }
}

function buildSuggestionItem(file, rule, page, quote, registered) {
  return {
    id: randomUUID(), name: rule.name, category: rule.category, factToProve: rule.factToProve,
    strength: rule.strength, notes: rule.notes, ruleId: rule.id,
    materialId: file.id, materialName: file.name, sourceId: file.id, revision: file.sha256 ?? null,
    sourceRefs: [{ sourceId: file.id, revision: file.sha256 ?? null, page, quote }],
    status: registered?.status ?? 'suggested', registered: Boolean(registered),
    recordId: registered?.recordId ?? null, candidate: true, skillVersion: EVIDENCE_SKILL_VERSION,
  }
}

function matchFileRules(pages) {
  const hits = []
  for (const rule of EVIDENCE_RULES) {
    for (const page of pages) {
      const pageText = String(page.text ?? '')
      if (!pageText) continue
      // 同一规则在同一材料合并最早命中（按页序），引文来自实际命中页。
      const match = rule.pattern.exec(pageText)
      if (!match) continue
      hits.push({ rule, page, quote: quoteAround(pageText, match) })
      break
    }
  }
  return hits
}

function keywordSuggestions(env, caseId, { materialIds } = {}) {
  const { selected, missing } = selectCaseFiles(env, caseId, materialIds)
  const statusMap = recordStatusMap(env, caseId)
  const items = [], uncovered = []
  let anyRuleHit = false
  for (const file of selected) {
    const pages = pagesOf(env, file)
    if (!pages.map((p) => p.text || '').join('\n').trim()) {
      uncovered.push({ materialId: file.id, name: file.name, reason: 'unparsed' })
      continue
    }
    const hits = matchFileRules(pages)
    if (hits.length) {
      anyRuleHit = true
      for (const { rule, page, quote } of hits) items.push(buildSuggestionItem(file, rule, page.page, quote, statusMap.get(file.id)))
    }
  }
  if (!anyRuleHit) {
    for (const file of selected) {
      if (uncovered.some((row) => row.materialId === file.id)) continue
      const first = pagesOf(env, file).find((page) => String(page.text ?? '').trim())
      if (first) items.push(buildSuggestionItem(file, FALLBACK_RULE, first.page, String(first.text).trim().slice(0, 60), statusMap.get(file.id)))
    }
  }
  for (const id of missing) uncovered.push({ materialId: id, name: '', reason: 'not_found' })
  return { items, uncovered, materialIds: selected.map((file) => file.id) }
}

function llmSchema(ids) {
  const strength = { type: 'string', enum: ['high', 'medium', 'low'] }
  return {
    name: 'evidence_suggestions', strict: true,
    schema: {
      type: 'object', additionalProperties: false, required: ['suggestions'],
      properties: {
        suggestions: {
          type: 'array', maxItems: MAX_LLM_ITEMS,
          items: {
            type: 'object', additionalProperties: false,
            required: ['materialId', 'name', 'category', 'factToProve', 'notes'],
            properties: {
              materialId: { type: 'string', enum: ids }, name: { type: 'string' }, category: { type: 'string' },
              factToProve: { type: 'string' }, strength, notes: { type: 'string' }, quote: { type: 'string' },
            },
          },
        },
      },
    },
  }
}

function collectLlmPromptBlocks(env, selected) {
  const blocks = [], ids = [], materialsOmitted = [], materialsTextOmitted = []
  let charsSent = 0, charsOmitted = 0
  for (const file of selected) {
    const text = pagesOf(env, file).map((page) => page.text || '').join('\n')
    if (!text.trim()) continue
    ids.push(file.id)
    const remaining = MAX_LLM_CHARS - charsSent
    if (remaining <= 0) { materialsOmitted.push(file.id); charsOmitted += text.length; continue }
    if (text.length > remaining) {
      charsOmitted += text.length - remaining
      materialsTextOmitted.push({ materialId: file.id, omittedChars: text.length - remaining })
    }
    const sent = text.slice(0, remaining)
    charsSent += sent.length
    blocks.push(`<material id="${file.id}" name="${file.name}">\n${sent}\n</material>`)
  }
  return { blocks, ids, truncation: { charLimit: MAX_LLM_CHARS, charsSent, charsOmitted, materialsOmitted, materialsTextOmitted } }
}

function parseLlmSuggestions(raw, ids, files, statusMap) {
  const accepted = []
  for (const row of raw.slice(0, MAX_LLM_ITEMS)) {
    if (!row || !ids.includes(row.materialId)) continue
    if (typeof row.name !== 'string' || !row.name.trim() || typeof row.factToProve !== 'string' || !row.factToProve.trim()) continue
    const file = files.find((item) => item.id === row.materialId) || { id: row.materialId, name: '', sha256: null }
    const rule = {
      id: 'llm', name: row.name.trim().slice(0, 200),
      category: String(row.category || '').trim().slice(0, 100) || '基础事实',
      factToProve: row.factToProve.trim().slice(0, 1000),
      strength: ['high', 'medium', 'low'].includes(row.strength) ? row.strength : 'medium',
      notes: String(row.notes || '').trim().slice(0, 1000),
    }
    accepted.push(buildSuggestionItem(file, rule, 1, typeof row.quote === 'string' ? row.quote : '', statusMap.get(row.materialId)))
  }
  return accepted
}

export function suggestFromMaterials(env, caseId, options = {}) {
  return suggestFromMaterialsAsync(env, caseId, options)
}

export async function suggestFromMaterialsAsync(env, caseId, { materialIds, useLlm = false, actor, signal } = {}) {
  const base = keywordSuggestions(env, caseId, { materialIds, actor })
  if (!useLlm) {
    return {
      mode: 'keyword', llm: { used: false, reason: 'not_requested' }, skillVersion: EVIDENCE_SKILL_VERSION,
      candidate: true, items: base.items, uncovered: base.uncovered, materialIds: base.materialIds,
      note: '关键词矩阵确定性建议候选；不自动登记为证据，不进入已收证据目录。',
    }
  }
  // LLM 支路：4000 字/20 项截断显式记录未覆盖范围；失败/无模型降级回关键词矩阵并显式无 LLM。
  const { files, selected } = selectCaseFiles(env, caseId, materialIds)
  const { blocks, ids, truncation } = collectLlmPromptBlocks(env, selected)
  if (!ids.length) {
    return { mode: 'keyword', llm: { used: false, reason: 'no_text_materials' }, skillVersion: EVIDENCE_SKILL_VERSION, candidate: true, items: base.items, uncovered: base.uncovered, materialIds: base.materialIds }
  }
  const prompt = [
    '你是诉讼律师的证据整理助手。按材料逐条给出可能待补充的证据建议（仅候选，不代表已取得证据）。',
    `只输出 JSON：{"suggestions":[{"materialId","name","category","factToProve","strength","notes","quote"}]}，最多 ${MAX_LLM_ITEMS} 项；materialId 必须来自给定集合；quote 必须逐字来自材料。`,
    blocks.join('\n'),
  ].join('\n')
  try {
    const text = await runAnalysisModelJson(env, { title: '证据结构化建议', displayText: '关键词与模型补强建议', prompt, schema: llmSchema(ids), signal })
    if (text.error) throw Object.assign(new Error(text.error.message || text.error.code), { code: text.error.code })
    const parsed = parseJsonText(text.text)
    if (parsed.error) throw Object.assign(new Error('模型输出不是可解析 JSON'), { code: 'schema_validation_failed' })
    const raw = Array.isArray(parsed.value?.suggestions) ? parsed.value.suggestions : []
    const accepted = parseLlmSuggestions(raw, ids, files, recordStatusMap(env, caseId))
    if (!accepted.length) throw Object.assign(new Error('模型未返回可采用的建议条目'), { code: 'schema_validation_failed' })
    return {
      mode: 'llm', llm: { used: true, modelOutputCount: raw.length, truncation, itemsLimit: MAX_LLM_ITEMS, itemsOmitted: Math.max(0, raw.length - MAX_LLM_ITEMS) },
      skillVersion: EVIDENCE_SKILL_VERSION, candidate: true, items: accepted, uncovered: base.uncovered,
      materialIds: ids, note: '模型建议候选；未取得原文或未采纳前不进入已收证据目录。',
    }
  } catch (error) {
    return {
      mode: 'keyword', llm: { used: false, reason: error?.code || 'model_unavailable', message: error?.message || String(error) },
      skillVersion: EVIDENCE_SKILL_VERSION, candidate: true, items: base.items, uncovered: base.uncovered,
      materialIds: base.materialIds, note: '无模型或模型失败，已降级为关键词矩阵确定性建议（显式无 LLM）。',
    }
  }
}

export function mountEvidenceSuggestions(ctx, registry, evidenceStore) {
  const env = { access: registry.access, evidenceStore, db: evidenceStore.db, evidenceStoreEnv: true }
  const routePath = '/api/juscite-cases/evidence-suggestions/run'
  ctx.effect(() => ctx.connection.fetch.register({
    path: routePath, methods: ['POST'], requestBody: 'buffered',
    fetch: async (request) => {
      try {
        if (request.headers.get('sec-fetch-site') === 'cross-site' || (request.headers.has('origin') && request.headers.get('origin') !== new URL(request.url).origin)) {
          return jsonResponse({ ok: false, code: 'forbidden', message: '请求来源无效' }, 403)
        }
        if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) {
          return jsonResponse({ ok: false, code: 'invalid_body', message: '需要 JSON 请求' }, 415)
        }
        let body
        try { body = await request.json() } catch { return jsonResponse({ ok: false, code: 'invalid_body', message: '请求体不是合法 JSON' }, 400) }
        const caseId = typeof body?.caseId === 'string' ? body.caseId : ''
        if (!caseId.trim()) return jsonResponse({ ok: false, code: 'invalid_request', message: '请指定案件' }, 400)
        return await registry.access.asActor(request.signal, async (actor) => {
          await registry.access.must(caseId, 'view')
          const result = await suggestFromMaterialsAsync(env, caseId, { materialIds: body.materialIds, useLlm: body.useLlm === true, actor, signal: request.signal })
          return jsonResponse({ ok: true, caseId, ...result })
        })
      } catch (error) {
        if (error && Number.isInteger(error.status) && typeof error.code === 'string') {
          return jsonResponse({ ok: false, code: error.code, message: error.message }, error.status)
        }
        return jsonResponse({ ok: false, code: 'evidence_suggestions_failed', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-cases: ${routePath}`)
  return { suggestFromMaterials: (caseId, options) => suggestFromMaterialsAsync(env, caseId, options) }
}
