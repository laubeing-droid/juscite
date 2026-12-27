/**
 * P04-W10 A0089：AI 文档洞察→注意项自动登记（文档快览）。
 * 本模块不写库之外的状态；表建在 docs 同库（docs.db）。
 */
import { str, nowIso, fail as sharedFail, parseJsonArray } from './shared/utils.js'
import { newId } from './shared/server-utils.js'

const fail = (message, status = 400, code = 'insights_error') => sharedFail(message, status, code)

/** 快览全文上限（记录卡：15k）。 */
export const QUICK_SIGHT_MAX_CHARS = 15000
/** 注意项条数上限/下限（记录卡：2–5 条；模型产出超出取前 5、不足 2 条如实落库并注记）。 */
export const INSIGHT_MIN_ITEMS = 2
export const INSIGHT_MAX_ITEMS = 5
const LEVELS = ['high', 'medium', 'low']

/**
 * parseRisks(text)：模型输出文本→风险数组。容忍 ```json 围栏与前后散文；逐条
 * 校验 level∈{high,medium,low}（severity/risk 别名同映射）、summary 非空；非法
 * 条目逐条记入 dropped；整体不可解析 → 具名 invalid-response。
 */
export function parseRisks(text) {
  const body = typeof text === 'string' ? text : ''
  if (body.trim() === '') fail('模型回合无正文——意见 JSON 非法时不产出假成功', 502, 'invalid-response')
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(body)
  const candidate = (fenced ? fenced[1] : body).trim()
  const start = candidate.search(/[[{]/)
  if (start < 0) fail('模型输出不含 JSON 结构——意见 JSON 非法时不产出假成功', 502, 'invalid-response')
  const end = Math.max(candidate.lastIndexOf(']'), candidate.lastIndexOf('}'))
  let parsed
  try { parsed = JSON.parse(candidate.slice(start, end + 1)) } catch (error) {
    fail(`意见 JSON 解析失败（${error instanceof Error ? error.message : String(error)}）——不产出假成功`, 502, 'invalid-response')
  }
  const rawItems = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.risks) ? parsed.risks : Array.isArray(parsed?.issues) ? parsed.issues : null
  if (!rawItems) fail('意见 JSON 顶层须为数组或 {risks:[…]}——不产出假成功', 502, 'invalid-response')
  const risks = [], dropped = []
  for (const [index, item] of rawItems.entries()) {
    if (!item || typeof item !== 'object') { dropped.push({ index, reason: '条目非对象' }); continue }
    const levelRaw = str(item.level ?? item.severity ?? item.risk).toLowerCase()
    const level = LEVELS.includes(levelRaw) ? levelRaw : ''
    const summary = str(item.summary ?? item.description ?? item.observation)
    if (level === '') { dropped.push({ index, reason: `level 非法：${levelRaw || '（空）'}` }); continue }
    if (summary === '') { dropped.push({ index, reason: 'summary 为空' }); continue }
    risks.push({
      level,
      category: str(item.category ?? item.title) || '未分类',
      location: str(item.location ?? item.clause ?? item.position),
      summary,
    })
  }
  if (risks.length === 0) fail(`意见 JSON 无合法风险条目（dropped ${dropped.length} 条）——不产出假成功`, 502, 'invalid-response')
  return { risks, dropped, parseNote: `解析 ${rawItems.length} 条，合法 ${risks.length} 条，丢弃 ${dropped.length} 条` }
}

const itemKeyOf = (documentId, revision, risk) => `${documentId}@${revision}|${risk.level}|${risk.location}|${risk.summary}`

const toInsight = row => (row === undefined ? undefined : {
  id: row.id, documentId: row.document_id, revision: Number(row.revision), roundId: row.round_id,
  seq: Number(row.seq), level: row.level, category: row.category, location: row.location,
  summary: row.summary, sourceTextChars: Number(row.source_text_chars), analyzed: row.analyzed,
  note: row.note, confirmed: Number(row.confirmed) === 1, linkedTaskId: row.linked_task_id || undefined,
  contextIds: parseJsonArray(row.context_ids),
  createdAt: row.created_at, updatedAt: row.updated_at,
})

const quickSightMeta = (truncated, totalChars) =>
  (truncated ? { truncated: true, range: `0-${QUICK_SIGHT_MAX_CHARS} 字符`, totalChars } : { truncated: false, totalChars })

async function readInsightMaterial(readContext, id, revision, signal) {
  try {
    const material = await readContext({ documentId: id, revision, signal })
    return material === null
      ? { id, skipped: '无权限或不存在——未读取', text: '', title: '' }
      : { id, skipped: '', text: String(material.text ?? ''), title: str(material.title) }
  } catch (error) {
    if (signal?.aborted) throw error
    return { id, skipped: `读取失败：${error instanceof Error ? error.message : String(error)}`, text: '', title: '' }
  }
}

function buildQuickSightPrompt({ documentId, revision, quickSightText, truncated, totalChars, contexts }) {
  const contextBlock = contexts
    .filter(row => row.text !== '')
    .map((row, index) => `【上下文${index + 1}·${row.id}】${row.text.slice(0, 4000)}`)
    .join('\n')
  return [
    '你是合同快览助手。对下面这份材料做快速阅读，输出 2–5 条「注意项」（不要全文审查，全文审查另行走合同审查流水线）。',
    '只输出 JSON 数组，每条形如 {"level":"high|medium|low","category":"类别","location":"条款/位置","summary":"一句话注意点"}。',
    '高风险(high)=可能造成资金/责任/权利丧失；中(medium)=需人工确认；低(low)=提示性。',
    truncated ? `【注意】材料超过 ${QUICK_SIGHT_MAX_CHARS} 字符，以下仅为其前 ${QUICK_SIGHT_MAX_CHARS} 字符（quick-sight 截取范围 0-${QUICK_SIGHT_MAX_CHARS}，共 ${totalChars} 字符），截取范围之外未读。` : '',
    `【主材料·${documentId}@r${revision}】\n${quickSightText}`,
    contextBlock ? `\n${contextBlock}` : '',
  ].filter(Boolean).join('\n')
}

function persistInsights(db, { documentId, revision, roundId, kept, notes, totalChars, contextIds }) {
  const timestamp = nowIso()
  const noteText = notes.join('；')
  const saved = []
  for (const [index, risk] of kept.entries()) {
    const itemKey = itemKeyOf(documentId, revision, risk)
    const existing = db.prepare('SELECT * FROM doc_insights WHERE item_key = ?').get(itemKey)
    if (existing) {
      db.prepare('UPDATE doc_insights SET level=?, category=?, location=?, summary=?, analyzed=?, note=?, updated_at=? WHERE id=?')
        .run(risk.level, risk.category, risk.location, risk.summary, 'yes', noteText, timestamp, existing.id)
      saved.push(toInsight(db.prepare('SELECT * FROM doc_insights WHERE id = ?').get(existing.id)))
      continue
    }
    const id = newId('insight')
    db.prepare(`INSERT INTO doc_insights (id, document_id, revision, round_id, item_key, seq, level, category, location, summary,
      source_text_chars, analyzed, note, confirmed, linked_task_id, context_ids, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0,'',?,?,?)`)
      .run(id, documentId, revision, roundId, itemKey, index + 1, risk.level, risk.category, risk.location, risk.summary,
        totalChars, 'yes', noteText, JSON.stringify(contextIds), timestamp, timestamp)
    saved.push(toInsight(db.prepare('SELECT * FROM doc_insights WHERE id = ?').get(id)))
  }
  return saved
}

async function generateInsightsOp({ db, completeTurn, readContext }, input = {}, exec = {}) {
  const signal = exec?.signal ?? input?.signal
  signal?.throwIfAborted?.()
  const documentId = str(input.documentId ?? input.document_id)
  const revision = Number(input.revision)
  if (documentId === '' || !Number.isSafeInteger(revision) || revision < 1) fail('快览需要 documentId 与有效 revision')
  if (typeof readContext !== 'function') fail('快览读取面未接线（readContext）', 500)
  const contextIds = (Array.isArray(input.contextIds) ? input.contextIds : []).map(v => str(v)).filter(Boolean)
  const roundId = newId('insight-round')
  const main = await readInsightMaterial(readContext, documentId, revision, signal)
  const contexts = []
  for (const id of contextIds) contexts.push(await readInsightMaterial(readContext, id, undefined, signal))
  if (main.skipped !== '' && main.text === '') {
    return { ok: true, roundId, documentId, revision, analyzed: 'failed', risks: [], contexts, note: `主材料未读取（${main.skipped}）——标未分析而非「无风险」` }
  }
  const totalChars = main.text.length
  const truncated = totalChars > QUICK_SIGHT_MAX_CHARS
  const quickSight = quickSightMeta(truncated, totalChars)
  if (typeof completeTurn !== 'function') {
    return { ok: true, roundId, documentId, revision, analyzed: 'no_model', risks: [], contexts, quickSight, note: '缺模型（completeTurn 未接线）——标未分析而非「无风险」' }
  }
  signal?.throwIfAborted?.()
  const prompt = buildQuickSightPrompt({ documentId, revision, quickSightText: truncated ? main.text.slice(0, QUICK_SIGHT_MAX_CHARS) : main.text, truncated, totalChars, contexts })
  let text
  try {
    const completed = await completeTurn(prompt, `文档快览：${main.title || documentId}`, signal)
    text = completed?.text ?? ''
  } catch (error) {
    if (signal?.aborted) throw error
    return { ok: true, roundId, documentId, revision, analyzed: 'failed', risks: [], contexts, quickSight, note: `模型回合失败：${error instanceof Error ? error.message : String(error)}——标未分析而非「无风险」` }
  }
  const { risks, dropped, parseNote } = parseRisks(text)
  const kept = risks.slice(0, INSIGHT_MAX_ITEMS)
  const notes = [
    risks.length > INSIGHT_MAX_ITEMS ? `模型产出 ${risks.length} 条，超出上限取前 ${INSIGHT_MAX_ITEMS} 条` : '',
    risks.length < INSIGHT_MIN_ITEMS ? `模型仅产出 ${risks.length} 条（低于 2 条下限，如实落库不凑数）` : '',
    dropped.length ? `非法条目丢弃 ${dropped.length} 条` : '',
  ].filter(Boolean)
  const saved = persistInsights(db, { documentId, revision, roundId, kept, notes, totalChars, contextIds })
  return {
    ok: true, roundId, documentId, revision, analyzed: 'yes', risks: saved, dropped, parseNote, notes, quickSight,
    contexts: contexts.map(row => ({ id: row.id, skipped: row.skipped })),
  }
}

/**
 * 文档快览服务（建表 + 生成 + 读取 + 确认回写）。
 */
export function createInsightsService({ db, completeTurn, readContext } = {}) {
  if (!db || typeof db.prepare !== 'function') fail('insights 需要 docs 同库注入', 500)
  db.exec(`CREATE TABLE IF NOT EXISTS doc_insights (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, revision INTEGER NOT NULL,
    round_id TEXT NOT NULL, item_key TEXT NOT NULL, seq INTEGER NOT NULL,
    level TEXT NOT NULL, category TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '', source_text_chars INTEGER NOT NULL DEFAULT 0,
    analyzed TEXT NOT NULL DEFAULT 'yes', note TEXT NOT NULL DEFAULT '',
    confirmed INTEGER NOT NULL DEFAULT 0, linked_task_id TEXT NOT NULL DEFAULT '',
    context_ids TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_doc_insights_doc ON doc_insights(document_id, revision, round_id)`)
  const rowById = id => db.prepare('SELECT * FROM doc_insights WHERE id = ?').get(str(id))
  const deps = { db, completeTurn, readContext }
  return {
    generateInsights: (input = {}, exec = {}) => generateInsightsOp(deps, input, exec),
    listInsights(input = {}) {
      const documentId = str(input.documentId ?? input.document_id)
      const rows = documentId !== ''
        ? db.prepare('SELECT * FROM doc_insights WHERE document_id = ? ORDER BY created_at DESC, seq ASC LIMIT 200').all(documentId)
        : db.prepare('SELECT * FROM doc_insights ORDER BY created_at DESC LIMIT 200').all()
      return { ok: true, items: rows.map(toInsight) }
    },
    getInsightItem(input = {}) {
      const row = rowById(str(input.id ?? input.insightId))
      if (row === undefined) return { ok: false, error: 'not_found' }
      const item = toInsight(row)
      return {
        ok: true,
        source: {
          id: item.id, level: item.level, location: item.location, summary: item.summary,
          category: item.category, documentId: item.documentId, revision: item.revision,
          confirmed: item.confirmed, linkedTaskId: item.linkedTaskId ?? null, analyzed: item.analyzed,
        },
      }
    },
    confirmInsight(input = {}) {
      const row = rowById(str(input.id ?? input.insightId))
      if (row === undefined) fail(`洞察条目不存在: ${str(input.id)}`, 404)
      const linkedTaskId = str(input.linkedTaskId ?? input.taskId)
      if (Number(row.confirmed) === 1) return { ok: true, already: true, insight: toInsight(row) }
      db.prepare('UPDATE doc_insights SET confirmed = 1, linked_task_id = ?, updated_at = ? WHERE id = ?').run(linkedTaskId, nowIso(), row.id)
      return { ok: true, already: false, insight: toInsight(rowById(row.id)) }
    },
  }
}
