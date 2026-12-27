import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { BellRing, Loader2, Radar, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { rendererRuntimeClient } from '../../agent/runtime-client'
import { PATROL_GRADE_LABELS, gradeRow, patrolDesktopTitle, sortPatrolRows, type PatrolGrade, type PatrolNotificationRow } from '../../lib/patrol-notifications'

const BUTLER_NOTIFICATIONS_PATH = '/v1/dsh/plugin-api/api/juscite-butler/notifications?limit=20'
const GRADE_PILL_CLASS: Record<PatrolGrade, string> = {
  overdue: 'bg-[color-mix(in_srgb,var(--ds-danger)_14%,transparent)] text-[color-mix(in_srgb,var(--ds-danger)_80%,var(--ds-text))]',
  today: 'bg-[color-mix(in_srgb,var(--ds-danger)_10%,transparent)] text-[color-mix(in_srgb,var(--ds-danger)_70%,var(--ds-text))]',
  urgent: 'bg-[color-mix(in_srgb,var(--ds-warning)_16%,transparent)] text-[color-mix(in_srgb,var(--ds-warning)_80%,var(--ds-text))]',
  notice: 'bg-[color-mix(in_srgb,var(--ds-warning)_10%,transparent)] text-[color-mix(in_srgb,var(--ds-warning)_65%,var(--ds-text))]',
  info: 'bg-ds-subtle text-ds-muted'
}

type ButlerNotificationsResponse = { ok?: boolean; notifications?: Array<Record<string, unknown>> }

function toRow(raw: Record<string, unknown>, index: number): PatrolNotificationRow {
  return {
    id: String(raw['id'] ?? `patrol-${index}`), kind: String(raw['kind'] ?? ''), title: String(raw['title'] ?? ''),
    ...(typeof raw['body'] === 'string' ? { body: raw['body'] } : {}),
    ...(typeof raw['created_at'] === 'string' ? { createdAt: raw['created_at'] } : {})
  }
}

function notifyNewDeadlines(seen: Set<string> | null, rows: PatrolNotificationRow[]): void {
  if (!seen || typeof window.dsGui?.showTurnCompleteNotification !== 'function') return
  for (const row of rows) {
    if (seen.has(row.id) || (row.kind !== 'deadline' && row.kind !== 'deadline_overdue')) continue
    void window.dsGui.showTurnCompleteNotification({ title: patrolDesktopTitle(row), body: row.body || row.title }).catch(() => undefined)
  }
}

function usePatrolNotifications() {
  const [rows, setRows] = useState<PatrolNotificationRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const seenIdsRef = useRef<Set<string> | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      const res = await rendererRuntimeClient.runtimeRequest(BUTLER_NOTIFICATIONS_PATH)
      if (!res.ok) { setUnavailable(true); setError(res.body || `HTTP ${res.status}`); return }
      const parsed = JSON.parse(res.body || '{}') as ButlerNotificationsResponse
      if (parsed.ok !== true || !Array.isArray(parsed.notifications)) { setUnavailable(true); setError('butler 响应形状不符'); return }
      const nextRows = parsed.notifications.map(toRow)
      setRows(sortPatrolRows(nextRows)); setUnavailable(false); setError(null)
      notifyNewDeadlines(seenIdsRef.current, nextRows)
      seenIdsRef.current = new Set(nextRows.map((r) => r.id))
    } catch (e) { setUnavailable(true); setError(e instanceof Error ? e.message : String(e)) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => {
    void load()
    const id = window.setInterval(() => void load(), 15_000)
    return () => window.clearInterval(id)
  }, [load])

  return { rows, loading, error, unavailable, load }
}

export function PatrolNotificationsPanel(): ReactElement {
  const { t } = useTranslation('common')
  const { rows, loading, error, unavailable, load } = usePatrolNotifications()
  const gradedCount = useMemo(() => rows.filter((r) => gradeRow(r) !== null).length, [rows])

  return (
    <section className="rounded-xl border border-ds-border bg-ds-card px-4 py-3" data-u9-patrol-panel="true">
      <div className="flex items-center gap-2">
        <Radar className="h-4 w-4 shrink-0 text-ds-muted" strokeWidth={1.75} />
        <h2 className="min-w-0 flex-1 text-[14px] font-medium text-ds-ink">{t('patrolPanelTitle')}</h2>
        {gradedCount > 0 ? <span className="shrink-0 rounded-full bg-ds-subtle px-2 py-0.5 text-[10px] font-semibold text-ds-muted">{gradedCount}</span> : null}
        <button type="button" onClick={() => void load()} aria-label={t('patrolPanelRefresh')} title={t('patrolPanelRefresh')} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink">
          <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.8} />
        </button>
      </div>
      <p className="mt-1 text-[12px] leading-5 text-ds-faint">{t('patrolPanelBoundary')}</p>
      <div className="mt-2">
        {loading ? <div className="flex items-center gap-2 py-4 text-[12px] text-ds-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.9} />{t('patrolPanelLoading')}</div>
          : unavailable ? <div className="rounded-lg border border-ds-border-muted bg-ds-subtle px-3 py-2.5 text-[12px] leading-5 text-ds-muted">{t('patrolPanelUnavailable')}{error ? <div className="mt-1 truncate text-[11px] text-ds-faint" title={error}>{error}</div> : null}</div>
          : rows.length === 0 ? <div className="py-4 text-center text-[12px] text-ds-faint">{t('patrolPanelEmpty')}</div>
          : <ul className="divide-y divide-ds-border-muted">{rows.map((row) => {
              const grade = gradeRow(row)
              return (
                <li key={row.id} className="flex items-start gap-2.5 py-2" data-patrol-grade={grade ?? 'none'}>
                  <BellRing className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.7} />
                  <div className="min-w-0 flex-1"><div className="truncate text-[13px] text-ds-ink" title={row.title}>{row.title}</div>{row.body ? <div className="mt-0.5 text-[12px] leading-5 text-ds-muted">{row.body}</div> : null}</div>
                  {grade ? <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${GRADE_PILL_CLASS[grade]}`}>{PATROL_GRADE_LABELS[grade]}</span> : null}
                </li>
              )
            })}</ul>}
      </div>
    </section>
  )
}
