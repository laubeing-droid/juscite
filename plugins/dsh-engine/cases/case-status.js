/**
 * 案件 11 档工作流状态推断纯函数（P12-W12 / A0437）。
 *
 * 来源：CaseWorkspace `src/modules/litigation/lib/inferStatus.ts`
 * 许可：PolyForm-Noncommercial-1.0.0（全文见 `upstream/case-status-model/LICENSE.txt`，不得标为 MIT）。
 * 改动：转写为无依赖 ESM JS；补逐条触发来源 `{documentId, revision, category, keyDate}`；
 *       `appeal_window` 仅输出「判决线索待确认」，绝不自动计算 15 天剩余或判定终局。
 */

/** @type {Readonly<Record<string, { id: string, label: string, color: string, order: number, description: string, dedupe: string }>>} */
export const STATUS_DEFS = Object.freeze({
  intake: Object.freeze({
    id: 'intake',
    label: '接案',
    color: 'bg-slate-100 text-slate-700',
    order: 1,
    description: '收案接洽或已签委托合同',
    dedupe: 'intake',
  }),
  filing: Object.freeze({
    id: 'filing',
    label: '立案中',
    color: 'bg-blue-100 text-blue-800',
    order: 2,
    description: '已准备起诉状或申请立案/保全',
    dedupe: 'filing',
  }),
  arbitration: Object.freeze({
    id: 'arbitration',
    label: '仲裁中',
    color: 'bg-cyan-100 text-cyan-800',
    order: 2,
    description: '劳动或商事仲裁前置程序',
    dedupe: 'arbitration',
  }),
  awaiting_hearing: Object.freeze({
    id: 'awaiting_hearing',
    label: '待开庭',
    color: 'bg-amber-100 text-amber-800',
    order: 3,
    description: '已受理/收到传票或存在未来开庭日',
    dedupe: 'awaiting_hearing',
  }),
  trial: Object.freeze({
    id: 'trial',
    label: '审理中',
    color: 'bg-amber-100 text-amber-800',
    order: 4,
    description: '已开庭（日历日≤当日）或存在庭审笔录',
    dedupe: 'trial',
  }),
  mediated: Object.freeze({
    id: 'mediated',
    label: '已调解',
    color: 'bg-teal-100 text-teal-800',
    order: 5,
    description: '已出调解书（优先于判决书）',
    dedupe: 'mediated',
  }),
  appeal_window: Object.freeze({
    id: 'appeal_window',
    label: '上诉期',
    color: 'bg-violet-100 text-violet-800',
    order: 5,
    description: '判决线索待确认（不凭文件日期自动计算期限或判定终局）',
    dedupe: 'appeal_window',
  }),
  appeal: Object.freeze({
    id: 'appeal',
    label: '二审中',
    color: 'bg-violet-100 text-violet-800',
    order: 6,
    description: '已进入上诉或二审程序',
    dedupe: 'appeal',
  }),
  retrial: Object.freeze({
    id: 'retrial',
    label: '再审中',
    color: 'bg-fuchsia-100 text-fuchsia-800',
    order: 6,
    description: '已进入再审程序',
    dedupe: 'retrial',
  }),
  execution: Object.freeze({
    id: 'execution',
    label: '执行中',
    color: 'bg-emerald-100 text-emerald-800',
    order: 7,
    description: '已进入强制执行阶段',
    dedupe: 'execution',
  }),
  closed: Object.freeze({
    id: 'closed',
    label: '已结案',
    color: 'bg-muted text-muted-foreground',
    order: 99,
    description: '仅人工标记结案；自动推断永不归入 closed',
    dedupe: 'closed',
  }),
})

export const STATUS_LIST = Object.freeze(
  Object.values(STATUS_DEFS).sort((a, b) => a.order - b.order),
)

function todayIsoLocal() {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function readAggKeyDates(raw) {
  if (!raw) return []
  if (Array.isArray(raw)) return raw
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((d) => ({
        event_type: typeof d?.event_type === 'string' ? d.event_type : (typeof d?.event === 'string' ? d.event : ''),
        date: typeof d?.date === 'string' ? d.date : null,
      }))
      .filter((d) => d.event_type)
  } catch {
    return []
  }
}

function findDocTriggers(documents, cats) {
  const out = []
  for (const d of documents || []) {
    if (!d || d.deleted_at) continue
    const cat = String(d.category || '')
    const name = String(d.name || d.title || '')
    const matched = cats.find((c) => cat === c || (cat === '' && name.includes(c)))
    if (matched) {
      out.push({
        documentId: d.id ?? null,
        revision: d.revision ?? d.sha256 ?? null,
        category: cat || matched,
        keyDate: null,
      })
    }
  }
  return out
}

function findDateTriggers(keyDates, types, predicate = null) {
  const out = []
  for (const k of keyDates || []) {
    if (!k) continue
    const et = String(k.event_type || k.event || '')
    if (!types.includes(et)) continue
    if (predicate && !predicate(k)) continue
    out.push({
      documentId: k.documentId ?? null,
      revision: k.revision ?? null,
      category: et,
      keyDate: k.date ?? null,
    })
  }
  return out
}

/**
 * 按 CaseWorkspace `inferStatus.ts:130` 优先级逐条推断工作流状态与触发来源。
 * 永不返回 `closed`；`appeal_window` 仅带线索说明，绝不含剩余天数或终局结论。
 */
export function inferCaseStatus(_caseData, documents = [], keyDates = [], options = {}) {
  const today = options.today || todayIsoLocal()
  const docs = Array.isArray(documents) ? documents : []
  const dates = Array.isArray(keyDates) && keyDates.length > 0
    ? keyDates
    : readAggKeyDates(_caseData?.agg_key_dates)

  const match = (stage, docCats, dateTypes = [], datePred = null) => {
    const dt = findDocTriggers(docs, docCats)
    const kt = findDateTriggers(dates, dateTypes, datePred)
    const triggers = [...dt, ...kt]
    if (!triggers.length) return null
    const def = STATUS_DEFS[stage]
    const extra = stage === 'appeal_window'
      ? { clue: '判决线索待确认', hint: '判决线索待确认；不凭文书日期推定上诉期或终局，如需期限请走 schedule 计算并经律师确认。' }
      : {}
    return {
      stage,
      id: stage,
      label: def.label,
      color: def.color,
      order: def.order,
      description: def.description,
      triggers,
      ...extra,
    }
  }

  return (
    match('execution', ['执行申请', '限制消费令', '失信被执行人', '终本裁定', '执行通知'], ['执行立案'])
    || match('retrial', ['再审申请书', '再审决定书', '再审判决书'], ['再审', '再审开庭', '再审判决'])
    || match('appeal', ['上诉状'], ['上诉', '二审开庭', '二审判决'])
    || match('mediated', ['调解书'], ['调解'])
    || match('appeal_window', ['判决书', '民事判决书'], ['判决'])
    || match('trial', ['庭审笔录'], ['开庭'], (k) => Boolean(k.date && k.date <= today))
    || match('awaiting_hearing', ['受理通知', '应诉通知', '传票', '开庭通知'], ['正式立案', '开庭'])
    || match('filing', ['起诉状', '民事起诉状', '财产保全', '财产保全申请'], ['申请立案', '保全'])
    || match('arbitration', ['仲裁申请书', '仲裁裁决书', '仲裁受理通知', '仲裁开庭通知', '仲裁答辩状'], ['仲裁立案', '仲裁开庭', '仲裁裁决'])
    || match('intake', ['委托合同', '代理合同', '律师代理合同'], ['接案'])
    || {
      stage: 'intake',
      id: 'intake',
      label: STATUS_DEFS.intake.label,
      color: STATUS_DEFS.intake.color,
      order: STATUS_DEFS.intake.order,
      description: STATUS_DEFS.intake.description,
      triggers: [],
    }
  )
}

/**
 * 解析最终展示状态：人工锁定优先于自动推断；解锁或无锁时按新材料推断。
 * 兼容 `workflow_stage`/`workflow_status` 与 `workflow_stage_locked`/`workflow_status_locked`。
 */
export function resolveCaseStatus(caseData, documents = [], keyDates = [], options = {}) {
  const manual = String(caseData?.workflow_stage ?? caseData?.workflow_status ?? '').trim()
  const locked = Number(caseData?.workflow_stage_locked ?? caseData?.workflow_status_locked ?? 0) === 1
  const inferred = inferCaseStatus(caseData, documents, keyDates, options)

  if (locked && manual && Object.hasOwn(STATUS_DEFS, manual)) {
    const def = STATUS_DEFS[manual]
    return {
      stage: manual,
      id: manual,
      label: def.label,
      color: def.color,
      order: def.order,
      locked: true,
      manual,
      source: 'manual_locked',
      inferred,
      triggers: inferred.triggers,
      ...(manual === 'appeal_window' ? { clue: '判决线索待确认' } : {}),
    }
  }

  if (inferred.stage === 'intake' && manual && Object.hasOwn(STATUS_DEFS, manual)) {
    const def = STATUS_DEFS[manual]
    return {
      stage: manual,
      id: manual,
      label: def.label,
      color: def.color,
      order: def.order,
      locked: false,
      manual,
      source: 'manual_fallback',
      inferred,
      triggers: inferred.triggers,
      ...(manual === 'appeal_window' ? { clue: '判决线索待确认' } : {}),
    }
  }

  return {
    stage: inferred.stage,
    id: inferred.stage,
    label: inferred.label,
    color: inferred.color,
    order: inferred.order,
    locked: false,
    manual: manual || null,
    source: 'inferred',
    inferred,
    triggers: inferred.triggers,
    ...(inferred.clue ? { clue: inferred.clue, hint: inferred.hint } : {}),
  }
}

function statusBucket(s) {
  if (s === 'closed') return 2
  if (s === 'mediated') return 1
  return 0
}

export function compareCasesByStatusThenTime(aStatus, aUpdated, bStatus, bUpdated) {
  const aBucket = statusBucket(aStatus)
  const bBucket = statusBucket(bStatus)
  if (aBucket !== bBucket) return aBucket - bBucket
  return String(bUpdated || '').localeCompare(String(aUpdated || ''))
}
