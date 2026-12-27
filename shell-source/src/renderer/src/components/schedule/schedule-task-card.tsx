import type { ReactElement } from 'react'
import { ChevronDown, ChevronUp, MessageSquare, PencilLine, Play, Trash2 } from 'lucide-react'
import type { ScheduledTaskV1 } from '@shared/app-settings'
import { AstryxBadge } from '../astryx/AstryxBadge'
import { AstryxIconButton } from '../astryx/AstryxIconButton'
import { AstryxToggle } from '../astryx/AstryxToggle'

const RESULT_PREVIEW_CHAR_THRESHOLD = 360
const RESULT_PREVIEW_LINE_THRESHOLD = 5

export function scheduleTaskSummary(task: ScheduledTaskV1, t: (k: string, v?: Record<string, unknown>) => string): string {
  if (task.schedule.kind === 'at') return t('scheduleAt', { datetime: task.schedule.atTime ? new Date(task.schedule.atTime).toLocaleString() : '-' })
  if (task.schedule.kind === 'interval') return t('scheduleEvery', { minutes: task.schedule.everyMinutes })
  if (task.schedule.kind === 'daily') return t('scheduleDailyAt', { time: task.schedule.timeOfDay })
  return t('scheduleManual')
}

export function scheduledTaskLastThreadId(task: Pick<ScheduledTaskV1, 'lastThreadId'>): string {
  return task.lastThreadId.trim()
}

export function scheduledTaskResultIsExpandable(message: string): boolean {
  const trimmed = message.trim()
  return Boolean(trimmed) && (trimmed.length > RESULT_PREVIEW_CHAR_THRESHOLD || trimmed.split(/\r?\n/u).length > RESULT_PREVIEW_LINE_THRESHOLD)
}

function formatDateTime(value: string, fallback: string): string {
  if (!value.trim()) return fallback
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : fallback
}

function statusVariant(status: ScheduledTaskV1['lastStatus']): 'default' | 'warning' | 'success' | 'error' {
  return status === 'running' ? 'warning' : status === 'success' ? 'success' : status === 'error' ? 'error' : 'default'
}

export function ScheduleTaskCard({ task, running, expanded, onOpenThread, onRun, onEdit, onDelete, onToggleEnabled, onToggleResult, t }: {
  task: ScheduledTaskV1; running: boolean; expanded: boolean; onOpenThread?: (id: string) => void
  onRun: () => void; onEdit: () => void; onDelete: () => void; onToggleEnabled: (v: boolean) => void
  onToggleResult: () => void; t: (k: string, v?: Record<string, unknown>) => string
}): ReactElement {
  const lastThreadId = scheduledTaskLastThreadId(task)
  return (
    <div className="rounded-xl border border-ds-border bg-ds-card px-4 py-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-[15px] font-semibold text-ds-ink">{task.title || t('scheduleUntitled')}</h2>
            <AstryxBadge variant={statusVariant(task.lastStatus)}>{running ? t('scheduleStatus_running') : t(`scheduleStatus_${task.lastStatus}`)}</AstryxBadge>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-ds-faint">
            <span>{scheduleTaskSummary(task, t)}</span>
            <span>{t('scheduleNextRun')}: {formatDateTime(task.nextRunAt, t('scheduleNotScheduled'))}</span>
            <span>{t('scheduleLastRun')}: {formatDateTime(task.lastRunAt, t('scheduleNeverRun'))}</span>
            <span>{task.model} · {t(`scheduleReasoning_${task.reasoningEffort}`)}</span>
          </div>
        </div>
        <div data-control-hover-root className="flex shrink-0 items-center gap-1">
          {lastThreadId ? <AstryxIconButton onClick={() => onOpenThread?.(lastThreadId)} title={t('scheduleOpenLastThread')} aria-label={t('scheduleOpenLastThread')}><MessageSquare className="h-4 w-4" strokeWidth={1.8} /></AstryxIconButton> : null}
          <AstryxIconButton onClick={onRun} disabled={running} title={t('scheduleRunNow')} aria-label={t('scheduleRunNow')}><Play className="h-4 w-4" strokeWidth={1.8} /></AstryxIconButton>
          <AstryxIconButton onClick={onEdit} title={t('scheduleEditTask')} aria-label={t('scheduleEditTask')}><PencilLine className="h-4 w-4" strokeWidth={1.8} /></AstryxIconButton>
          <AstryxIconButton onClick={onDelete} data-control-hover-preserve className="hover:bg-red-500/10 hover:text-red-600" title={t('scheduleDeleteTask')} aria-label={t('scheduleDeleteTask')}><Trash2 className="h-4 w-4" strokeWidth={1.8} /></AstryxIconButton>
          <AstryxToggle checked={task.enabled} onChange={onToggleEnabled} aria-label={t('scheduleTaskEnabled')} />
        </div>
      </div>
      {task.lastMessage ? (
        <div className="mt-3 rounded-lg border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_45%,transparent)] px-3 py-2.5">
          <div className="mb-1.5 flex min-w-0 items-center justify-between gap-2">
            <span className="min-w-0 truncate text-[12px] font-semibold text-ds-faint">
              {task.lastStatus === 'error' ? t('scheduleLastError') : task.lastStatus === 'running' ? t('scheduleCurrentStatus') : t('scheduleLastResult')}
            </span>
            {scheduledTaskResultIsExpandable(task.lastMessage) ? (
              <button type="button" onClick={onToggleResult} className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink" aria-expanded={expanded}>
                {expanded ? <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.8} /> : <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.8} />}
                {expanded ? t('scheduleCollapseResult') : t('scheduleExpandResult')}
              </button>
            ) : null}
          </div>
          <div className={`whitespace-pre-wrap break-words font-mono text-[12px] leading-5 text-ds-muted ${expanded ? 'max-h-80 overflow-y-auto pr-1' : 'line-clamp-5 overflow-hidden'}`}>
            {task.lastMessage}
          </div>
        </div>
      ) : null}
    </div>
  )
}
