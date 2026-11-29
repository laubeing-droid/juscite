import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { BellRing, Loader2, Radar, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { rendererRuntimeClient } from '../../agent/runtime-client'
import {
  PATROL_GRADE_LABELS,
  gradeRow,
  patrolDesktopTitle,
  sortPatrolRows,
  type PatrolGrade,
  type PatrolNotificationRow
} from '../../lib/patrol-notifications'

/**
 * #158 U9 + #129 巡检通知（同批联验）：正式工作页（自动化主区视图）内嵌的
 * butler 巡检结果面——读既有 butler 插件 GET /api/juscite-butler/notifications
 * （应用内通知 outbox，只读），按 30／14／7／0 天合成期限分级呈现；新到的
 * deadline 通知经既有 Windows 桌面通知出口（showTurnCompleteNotification，
 * #129 边界：不建通用通知中心——#135/#163 归各自票）推送双端回执。
 */

const BUTLER_NOTIFICATIONS_PATH = '/v1/dsh/plugin-api/api/juscite-butler/notifications?limit=20'

const GRADE_PILL_CLASS: Record<PatrolGrade, string> = {
  overdue: 'bg-[color-mix(in_srgb,var(--ds-danger)_14%,transparent)] text-[color-mix(in_srgb,var(--ds-danger)_80%,var(--ds-text))]',
  today: 'bg-[color-mix(in_srgb,var(--ds-danger)_10%,transparent)] text-[color-mix(in_srgb,var(--ds-danger)_70%,var(--ds-text))]',
  urgent: 'bg-[color-mix(in_srgb,var(--ds-warning)_16%,transparent)] text-[color-mix(in_srgb,var(--ds-warning)_80%,var(--ds-text))]',
  notice: 'bg-[color-mix(in_srgb,var(--ds-warning)_10%,transparent)] text-[color-mix(in_srgb,var(--ds-warning)_65%,var(--ds-text))]',
  info: 'bg-ds-subtle text-ds-muted'
}

type ButlerNotificationsResponse = {
  ok?: boolean
  notifications?: Array<Record<string, unknown>>
  count?: number
  total?: number
}

function toRow(raw: Record<string, unknown>, index: number): PatrolNotificationRow {
  return {
    id: String(raw['id'] ?? `patrol-${index}`),
    kind: String(raw['kind'] ?? ''),
    title: String(raw['title'] ?? ''),
    ...(typeof raw['body'] === 'string' ? { body: raw['body'] } : {}),
    ...(typeof raw['created_at'] === 'string' ? { createdAt: raw['created_at'] } : {})
  }
}

export function PatrolNotificationsPanel(): ReactElement {
  const { t } = useTranslation('common')
  const [rows, setRows] = useState<PatrolNotificationRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const seenIdsRef = useRef<Set<string> | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      const result = await rendererRuntimeClient.runtimeRequest(BUTLER_NOTIFICATIONS_PATH)
      if (!result.ok) {
        // butler 未挂载/不可达：面板如实显示不可用，不冒充空态（fail-closed）。
        setUnavailable(true)
        setError(result.body || `HTTP ${result.status}`)
        return
      }
      const parsed = JSON.parse(result.body || '{}') as ButlerNotificationsResponse
      if (parsed.ok !== true || !Array.isArray(parsed.notifications)) {
        setUnavailable(true)
        setError('butler 响应形状不符')
        return
      }
      const nextRows = parsed.notifications.map(toRow)
      setRows(sortPatrolRows(nextRows))
      setUnavailable(false)
      setError(null)
      // 新到 deadline 类通知 → Windows 桌面回执（复用现有出口；仅面板存活期间）。
      const seen = seenIdsRef.current
      if (seen) {
        for (const row of nextRows) {
          if (seen.has(row.id)) continue
          if (row.kind !== 'deadline' && row.kind !== 'deadline_overdue') continue
          if (typeof window.dsGui?.showTurnCompleteNotification !== 'function') continue
          void window.dsGui.showTurnCompleteNotification({
            title: patrolDesktopTitle(row),
            body: row.body || row.title
          }).catch(() => undefined)
        }
      }
      seenIdsRef.current = new Set(nextRows.map((row) => row.id))
    } catch (loadError) {
      setUnavailable(true)
      setError(loadError instanceof Error ? loadError.message : String(loadError))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const id = window.setInterval(() => void load(), 15_000)
    return () => window.clearInterval(id)
  }, [load])

  const gradedCount = useMemo(
    () => rows.filter((row) => gradeRow(row) !== null).length,
    [rows]
  )

  return (
    <section className="rounded-xl border border-ds-border bg-ds-card px-4 py-3" data-u9-patrol-panel="true">
      <div className="flex items-center gap-2">
        <Radar className="h-4 w-4 shrink-0 text-ds-muted" strokeWidth={1.75} />
        <h2 className="min-w-0 flex-1 text-[14px] font-medium text-ds-ink">{t('patrolPanelTitle')}</h2>
        {gradedCount > 0 ? (
          <span className="shrink-0 rounded-full bg-ds-subtle px-2 py-0.5 text-[10px] font-semibold text-ds-muted">
            {gradedCount}
          </span>
        ) : null}
        <button
          type="button"
          onClick={() => void load()}
          aria-label={t('patrolPanelRefresh')}
          title={t('patrolPanelRefresh')}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink"
        >
          <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.8} />
        </button>
      </div>
      <p className="mt-1 text-[12px] leading-5 text-ds-faint">{t('patrolPanelBoundary')}</p>
      <div className="mt-2">
        {loading ? (
          <div className="flex items-center gap-2 py-4 text-[12px] text-ds-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.9} />
            {t('patrolPanelLoading')}
          </div>
        ) : unavailable ? (
          <div className="rounded-lg border border-ds-border-muted bg-ds-subtle px-3 py-2.5 text-[12px] leading-5 text-ds-muted">
            {t('patrolPanelUnavailable')}
            {error ? <div className="mt-1 truncate text-[11px] text-ds-faint" title={error}>{error}</div> : null}
          </div>
        ) : rows.length === 0 ? (
          <div className="py-4 text-center text-[12px] text-ds-faint">{t('patrolPanelEmpty')}</div>
        ) : (
          <ul className="divide-y divide-ds-border-muted">
            {rows.map((row) => {
              const grade = gradeRow(row)
              return (
                <li key={row.id} className="flex items-start gap-2.5 py-2" data-patrol-grade={grade ?? 'none'}>
                  <BellRing className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.7} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] text-ds-ink" title={row.title}>{row.title}</div>
                    {row.body ? (
                      <div className="mt-0.5 text-[12px] leading-5 text-ds-muted">{row.body}</div>
                    ) : null}
                  </div>
                  {grade ? (
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${GRADE_PILL_CLASS[grade]}`}>
                      {PATROL_GRADE_LABELS[grade]}
                    </span>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}
