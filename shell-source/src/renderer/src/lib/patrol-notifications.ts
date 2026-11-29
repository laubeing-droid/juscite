/**
 * #129 巡检通知（与 U9 同批）：butler 巡检结果的应用内呈现 + Windows 桌面
 * 双端回执的呈现层。分级规则 30／14／7／0 天（合成期限验证）：
 *   ≥30 天 → info（远期）
 *   ≥14 天 → notice（关注）
 *   ≥7 天  → urgent（临期，窗口内）
 *   ≥0 天  → today（今日到期）
 *   <0 天  → overdue（已过期未销）
 * 分级只作用于呈现（排序/着色/文案），不改变 butler 原链的触发语义。
 */

export type PatrolGrade = 'overdue' | 'today' | 'urgent' | 'notice' | 'info'

export interface PatrolNotificationRow {
  id: string
  kind: string
  title: string
  body?: string
  createdAt?: string
  /** deadline 类通知的天数（butler findings daysUntil/daysOverdue 透传）。 */
  daysUntil?: number
}

/** 由 daysUntil 分级（0=今日；负=过期）。无天数（evidence/law 类）→ null。 */
export function gradeDeadlineDays(daysUntil: number | null | undefined): PatrolGrade | null {
  if (typeof daysUntil !== 'number' || !Number.isFinite(daysUntil)) return null
  if (daysUntil < 0) return 'overdue'
  if (daysUntil === 0) return 'today'
  if (daysUntil <= 7) return 'urgent'
  if (daysUntil <= 14) return 'notice'
  return 'info'
}

/** 从 butler 通知行抽取天数（body 形态：`YYYY-MM-DD（N 天后…）` / `…已过期 N 天` / `今日`）。 */
export function extractDaysUntil(row: Pick<PatrolNotificationRow, 'title' | 'body'>): number | null {
  const text = `${row.title ?? ''} ${row.body ?? ''}`
  const overdue = text.match(/已过期\s*(\d+)\s*天/)
  if (overdue) return -Number(overdue[1])
  const future = text.match(/(\d+)\s*天后/)
  if (future) return Number(future[1])
  if (/今日/.test(text)) return 0
  return null
}

export function gradeRow(row: PatrolNotificationRow): PatrolGrade | null {
  const days = typeof row.daysUntil === 'number' ? row.daysUntil : extractDaysUntil(row)
  return gradeDeadlineDays(days)
}

const GRADE_ORDER: Record<PatrolGrade, number> = {
  overdue: 0,
  today: 1,
  urgent: 2,
  notice: 3,
  info: 4
}

/** 待办优先排序：overdue → today → urgent → notice → info → 无分级。 */
export function sortPatrolRows(rows: PatrolNotificationRow[]): PatrolNotificationRow[] {
  return rows
    .map((row) => ({ row, grade: gradeRow(row) }))
    .sort((a, b) => {
      const ga = a.grade === null ? 5 : GRADE_ORDER[a.grade]
      const gb = b.grade === null ? 5 : GRADE_ORDER[b.grade]
      if (ga !== gb) return ga - gb
      return Date.parse(b.row.createdAt ?? '') - Date.parse(a.row.createdAt ?? '')
    })
    .map((item) => item.row)
}

export const PATROL_GRADE_LABELS: Record<PatrolGrade, string> = {
  overdue: '已过期',
  today: '今日到期',
  urgent: '临期（7 天内）',
  notice: '关注（14 天内）',
  info: '远期（30 天内）'
}

/** 桌面通知标题分级前缀（Windows 端同一文案）。 */
export function patrolDesktopTitle(row: PatrolNotificationRow): string {
  const grade = gradeRow(row)
  const prefix = grade === null ? '' : `【${PATROL_GRADE_LABELS[grade]}】`
  return `巡检提醒${prefix ? ` · ${prefix}` : ''}`
}
