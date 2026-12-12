/**
 * Juscite legal — 检索载荷白名单与出站隐私审查绑定（P05-W07 / A0890）。
 *
 * 来源登记（主审集中令 2026-12-10：集中 plugins/dsh-engine/PROVENANCE.md 本包节）：
 * - 11 字段出站白名单语义取 legal-reasoning backend legal_research/privacy.py
 *   ALLOWED_SENT_FIELDS（jurisdiction/case_type/issue_title/abstract_facts/
 *   legal_relationships/key_dates/necessary_amounts/confirmed_terms/
 *   document_types/effective_at/max_results）。
 * - 改了什么：guarded_payload 的 sentinel/正则终检**不复制**（不造第二 regex
 *   脱敏库）——内容级脱敏/否决一律交给注入的 reviewer（现 workspace 隐私审查
 *   回调，P10-W04 接线；未就绪时出站具名 blocked 不绕行）。本模块只做：白名单
 *   构造（非白名单字段丢弃并计数、未授权案件文本不混入）、逐字段用户可见说明、
 *   审核结论与本次实际载荷的 revision 绑定（字段变更 → 旧审核失效）。
 */

import { createHash } from 'node:crypto'

/** 出站 11 字段白名单（同 legal-reasoning ALLOWED_SENT_FIELDS；逐项用户可见说明）。 */
export const SEARCH_PAYLOAD_FIELDS = [
  { key: 'jurisdiction', label: '法域', description: '法域代码（如 CN_MAINLAND），不含案件身份信息' },
  { key: 'case_type', label: '案件类型', description: '概括的案件类型（如 劳动争议），逐项外发前可见' },
  { key: 'issue_title', label: '争点标题', description: '概括后的法律争点标题；外发前经隐私审查' },
  { key: 'abstract_facts', label: '摘要事实', description: '脱敏后的摘要事实条目；外发前经隐私审查，逐条可见' },
  { key: 'legal_relationships', label: '法律关系', description: '争点涉及的法律关系词' },
  { key: 'key_dates', label: '关键日期', description: '与争点相关的日期（不含姓名/证件号）' },
  { key: 'necessary_amounts', label: '必要金额', description: '争点必要的金额项' },
  { key: 'confirmed_terms', label: '确认检索术语', description: '律师确认过的检索词' },
  { key: 'document_types', label: '文种', description: '要检索的规范性文件类型' },
  { key: 'effective_at', label: '效力时点', description: '效力判定时点（ISO 日期）' },
  { key: 'max_results', label: '返回条数', description: '本次检索返回条数上限' },
]
const FIELD_KEYS = new Set(SEARCH_PAYLOAD_FIELDS.map((field) => field.key))

/** 稳定序列化（键排序递归）→ sha256，作载荷指纹（审核绑定）。 */
export function payloadRevisionOf(payload) {
  const stable = (value) => {
    if (Array.isArray(value)) return value.map(stable)
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, item]) => [key, stable(item)]))
    }
    return value
  }
  return createHash('sha256').update(JSON.stringify(stable(payload))).digest('hex').slice(0, 32)
}

/**
 * 按同 11 字段白名单构造本次出站载荷。
 * @param {object} caseContext 待发材料：白名单键直取；summaries=[{caseId,text}]
 *   只合并 authorizedCases 内的案件摘要；白名单外的键一律丢弃并计数。
 * @param {string[]} [fields] 想带出的白名单子集；缺省=白名单内 context 里存在
 *   的全部字段。
 * @returns {{payload, dropped: Array<{key,reason}>, droppedCount, carriers}}
 *   carriers=每个实际外发字段的用户可见说明（处理结果显露面）。
 */
export function buildSearchPayload(caseContext, fields) {
  const context = caseContext && typeof caseContext === 'object' ? caseContext : {}
  const wanted = Array.isArray(fields) && fields.length ? fields : SEARCH_PAYLOAD_FIELDS.map((field) => field.key)
  const dropped = []
  const payload = {}

  for (const key of wanted) {
    if (!FIELD_KEYS.has(key)) {
      dropped.push({ key, reason: 'not_in_whitelist' })
      continue
    }
    const value = context[key]
    if (value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0)) payload[key] = value
  }
  // 白名单之外想带的键（附件全文/图片 OCR/工具结果等）一律丢弃并计数——不静默。
  for (const key of Object.keys(context)) {
    if (!FIELD_KEYS.has(key)) dropped.push({ key, reason: 'not_in_whitelist' })
  }
  // 案件摘要：仅合并已授权案件的摘要进 abstract_facts；未授权案件文本不混入
  //（具名丢弃，不做内容级改写）。
  const authorized = Array.isArray(context.authorizedCases) ? context.authorizedCases.map(String) : null
  if (Array.isArray(context.summaries)) {
    const merged = new Set(Array.isArray(payload.abstract_facts) ? payload.abstract_facts.map(String) : [])
    for (const summary of context.summaries) {
      const text = typeof summary?.text === 'string' ? summary.text : ''
      if (!text) continue
      const caseId = String(summary?.caseId ?? '')
      if (authorized && !authorized.includes(caseId)) {
        dropped.push({ key: `summaries[${caseId || '?'}]`, reason: 'case_not_authorized' })
        continue
      }
      merged.add(text)
    }
    if (merged.size) payload.abstract_facts = [...merged]
  }
  // 未选原案全文不顺带发送：任何形如 fullText/attachments/caseFiles 的整卷载体
  // 不在白名单，已被上面的丢弃规则覆盖；这里把显式点名再拦一次（计数去重由键名保证）。
  for (const forbidden of ['fullText', 'attachments', 'caseFiles', 'imageOcrText', 'toolResults']) {
    if (context[forbidden] !== undefined) dropped.push({ key: forbidden, reason: 'not_in_whitelist' })
  }
  const carriers = SEARCH_PAYLOAD_FIELDS
    .filter((field) => payload[field.key] !== undefined)
    .map((field) => ({ field: field.key, label: field.label, description: field.description, value: payload[field.key] }))
  return { payload, dropped, droppedCount: dropped.length, carriers }
}

/**
 * 出站前审查本次实际载荷并绑定审核 revision。
 * @param {object} payload buildSearchPayload 产物（白名单内载荷）
 * @param {{reviewer?: Function, revision?: string}} options
 *   reviewer=现 workspace 隐私审查回调（index.js 注入；异步 (payload) => verdict）。
 *   未注入/未就绪 → 具名 blocked，不绕行（P10-W04 就绪后接真回调）。
 * @returns {Promise<{status:'allowed'|'blocked', payload?, reviewRevision?, reviewedAt?,
 *   carriers?, code?, findings?, note?}>}
 */
export async function reviewOutboundPayload(payload, { reviewer, revision } = {}) {
  const effectiveReviewer = typeof reviewer === 'function' ? reviewer : registeredReviewer
  if (typeof effectiveReviewer !== 'function') {
    return {
      status: 'blocked',
      code: 'search_privacy_reviewer_unavailable',
      findings: ['隐私审查回调未就绪：本次检索出站具名 blocked，不绕行'],
      note: 'fail-closed：无 reviewer 不外发（P10-W04 接线后走真审查链）',
    }
  }
  const verdict = await effectiveReviewer(payload)
  if (verdict?.ok !== true) {
    return {
      status: 'blocked',
      code: String(verdict?.code ?? 'search_privacy_blocked'),
      findings: Array.isArray(verdict?.findings) ? verdict.findings.map(String) : [],
      note: verdict?.note ?? '隐私审查否决：本次载荷不外发',
    }
  }
  return {
    status: 'allowed',
    payload,
    reviewRevision: String(verdict.revision ?? revision ?? payloadRevisionOf(payload)),
    payloadRevision: payloadRevisionOf(payload),
    reviewedAt: new Date().toISOString(),
    carriers: Array.isArray(verdict.carriers) ? verdict.carriers : [],
    note: verdict.note ?? '本次实际载荷已过隐私审查并绑定审核 revision',
  }
}

/** 审核是否仍对得上本次载荷：字段变更 → 旧审核不生效（须重新审核）。 */
export function isReviewCurrent(payload, review) {
  if (!review || typeof review !== 'object') return false
  if (review.status !== 'allowed') return false
  return review.payloadRevision === payloadRevisionOf(payload)
}

/** 模块级 reviewer 登记缝：现 workspace 隐私审查链就绪后由接线方（P10-W04）
 * registerPrivacyReviewer 注册回调；未注册时 reviewOutboundPayload 具名 blocked
 * 不绕行。同进程只允许一个 reviewer（后注册覆盖前者，返回被替换者）。 */
let registeredReviewer = null
export function registerPrivacyReviewer(reviewer) {
  const previous = registeredReviewer
  registeredReviewer = typeof reviewer === 'function' ? reviewer : null
  return previous
}
export function currentPrivacyReviewer() {
  return registeredReviewer
}
