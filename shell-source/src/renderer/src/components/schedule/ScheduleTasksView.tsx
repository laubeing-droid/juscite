import type { ReactElement } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Clock3, MoreHorizontal, Plus } from 'lucide-react'
import {
  DEFAULT_SCHEDULE_MODEL, DEFAULT_SCHEDULE_REASONING_EFFORT, mergeScheduleSettings,
  normalizeScheduleSettings, type AppSettingsV1, type ScheduleRuntimeStatus, type ScheduledTaskV1
} from '@shared/app-settings'
import { rendererRuntimeClient } from '../../agent/runtime-client'
import { formatWorkspacePickerError } from '../../lib/format-workspace-picker-error'
import { AstryxButton } from '../astryx/AstryxButton'
import { AstryxSelect } from '../astryx/AstryxSelect'
import { AstryxToggle } from '../astryx/AstryxToggle'
import { SidebarTitlebarToggleButton } from '../sidebar/SidebarPrimitives'
import { ScheduleDefaultsDialog } from './ScheduleDefaultsDialog'
import { PatrolNotificationsPanel } from './PatrolNotificationsPanel'
import {
  ScheduleTaskCard, scheduleTaskSummary, scheduledTaskLastThreadId, scheduledTaskResultIsExpandable
} from './schedule-task-card'
import {
  ScheduleTaskDialog, dateTimeLocalValueFromIso, isoFromDateTimeLocalValue, type TaskDialogState
} from './schedule-task-dialog'

export { dateTimeLocalValueFromIso, isoFromDateTimeLocalValue, scheduleTaskSummary, scheduledTaskLastThreadId, scheduledTaskResultIsExpandable }

type Props = { leftSidebarCollapsed: boolean; onToggleLeftSidebar: () => void; onOpenThread?: (threadId: string) => void }
type TaskFilter = 'all' | 'enabled' | 'running' | 'done'

const SCHEDULE_FILTERS: TaskFilter[] = ['all', 'enabled', 'running', 'done']
const EMPTY_SCHEDULE_TASKS: ScheduledTaskV1[] = []
const nowIso = (): string => new Date().toISOString()

export function newScheduledTask(workspaceRoot: string, defaults?: Partial<ScheduledTaskV1>): ScheduledTaskV1 {
  const now = nowIso()
  return {
    id: globalThis.crypto?.randomUUID?.() ?? `schedule-${Date.now()}`, title: '', enabled: true, prompt: '', workspaceRoot,
    model: DEFAULT_SCHEDULE_MODEL, reasoningEffort: DEFAULT_SCHEDULE_REASONING_EFFORT,
    schedule: { kind: 'daily', everyMinutes: 60, timeOfDay: '09:00', atTime: '' },
    createdAt: now, updatedAt: now, lastRunAt: '', nextRunAt: '', lastStatus: 'idle', lastMessage: '', lastThreadId: '', ...defaults, mode: 'agent'
  }
}

export function validateScheduledTaskDraft(task: ScheduledTaskV1, t: (k: string, v?: Record<string, unknown>) => string, now = new Date()): string | null {
  if (!task.title.trim()) return t('scheduleTaskNameRequired')
  if (task.title.trim().length > 50) return t('scheduleTaskNameTooLong')
  if (!task.prompt.trim()) return t('scheduleTaskPromptRequired')
  if (task.prompt.length > 8_000) return t('scheduleTaskPromptTooLong')
  if (task.schedule.kind === 'interval' && (!Number.isFinite(task.schedule.everyMinutes) || task.schedule.everyMinutes < 1)) return t('scheduleIntervalInvalid')
  if (task.schedule.kind === 'daily' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(task.schedule.timeOfDay)) return t('scheduleDailyTimeInvalid')
  if (task.schedule.kind === 'at') {
    const runAt = Date.parse(task.schedule.atTime)
    if (!Number.isFinite(runAt)) return t('scheduleAtTimeInvalid')
    if (task.enabled && runAt <= now.getTime()) return t('scheduleAtTimePast')
  }
  return null
}

export function filterScheduledTasks(tasks: ScheduledTaskV1[], filter: TaskFilter): ScheduledTaskV1[] {
  return [...tasks.filter((task) => filter === 'enabled' ? task.enabled : filter === 'running' ? task.lastStatus === 'running' : filter === 'done' ? task.lastStatus === 'success' || task.lastStatus === 'error' : true)]
    .sort((a, b) => {
      const an = Date.parse(a.nextRunAt), bn = Date.parse(b.nextRunAt)
      if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn
      if (Number.isFinite(an)) return -1
      if (Number.isFinite(bn)) return 1
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    })
}

function useScheduleData() {
  const [settings, setSettings] = useState<AppSettingsV1 | null>(null)
  const [status, setStatus] = useState<ScheduleRuntimeStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      const [s, st] = await Promise.all([
        rendererRuntimeClient.getSettings({ forceRefresh: true }),
        typeof window.dsGui?.getScheduleStatus === 'function' ? window.dsGui.getScheduleStatus() : Promise.resolve(null)
      ])
      setSettings(s); setStatus(st); setError(null)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setLoading(false) }
  }, [])

  useEffect(() => {
    void load()
    const id = window.setInterval(() => void load(), 5_000)
    return () => window.clearInterval(id)
  }, [load])

  const persistSchedule = async (patch: Parameters<typeof mergeScheduleSettings>[1]): Promise<void> => {
    if (!settings) return
    const next = mergeScheduleSettings(settings.schedule, patch)
    setSettings({ ...settings, schedule: next })
    setSettings(await rendererRuntimeClient.setSettings({ schedule: next }))
    if (typeof window.dsGui?.getScheduleStatus === 'function') setStatus(await window.dsGui.getScheduleStatus())
  }

  return { settings, status, loading, error, setError, load, persistSchedule, schedule: settings ? normalizeScheduleSettings(settings.schedule) : null }
}

function useScheduleDialogActions(data: ReturnType<typeof useScheduleData>, t: (k: string, v?: Record<string, unknown>) => string) {
  const [dialog, setDialog] = useState<TaskDialogState | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const resolveWs = useCallback((ws?: string): string => ws?.trim() || data.schedule?.defaultWorkspaceRoot.trim() || data.settings?.workspaceRoot.trim() || '', [data.schedule?.defaultWorkspaceRoot, data.settings?.workspaceRoot])
  const openCreate = (): void => { setDialog({ mode: 'create', draft: newScheduledTask(resolveWs(), { model: data.schedule?.model || DEFAULT_SCHEDULE_MODEL }) }); setDialogError(null) }
  const openEdit = (task: ScheduledTaskV1): void => { setDialog({ mode: 'edit', taskId: task.id, draft: { ...task, workspaceRoot: resolveWs(task.workspaceRoot), schedule: { ...task.schedule } } }); setDialogError(null) }

  const pickWorkspace = async (): Promise<void> => {
    if (!dialog) return
    try {
      if (typeof window.dsGui?.pickWorkspaceDirectory !== 'function') throw new Error(t('workspacePickerUnavailable'))
      const picked = await window.dsGui.pickWorkspaceDirectory(resolveWs(dialog.draft.workspaceRoot) || undefined)
      if (!picked.canceled && picked.path) { const nextPath = picked.path; setDialog((c) => c ? { ...c, draft: { ...c.draft, workspaceRoot: nextPath } } : c); setDialogError(null) }
    } catch (e) { setDialogError(formatWorkspacePickerError(e)) }
  }

  const saveDialog = async (): Promise<void> => {
    if (!dialog || !data.schedule) return
    const validation = validateScheduledTaskDraft(dialog.draft, t)
    if (validation) { setDialogError(validation); return }
    const now = nowIso()
    const task = { ...dialog.draft, title: dialog.draft.title.trim(), workspaceRoot: resolveWs(dialog.draft.workspaceRoot), mode: 'agent' as const, updatedAt: now, nextRunAt: '' }
    await data.persistSchedule(dialog.mode === 'create'
      ? { enabled: true, tasks: [...data.schedule.tasks, { ...task, createdAt: now }] }
      : { tasks: data.schedule.tasks.map((item) => item.id === dialog.taskId ? task : item) })
    setDialog(null); setDialogError(null)
  }

  return { dialog, setDialog, dialogError, openCreate, openEdit, pickWorkspace, saveDialog }
}

function ScheduleTasksHeader({ collapsed, onToggle, title, expandLabel }: { collapsed: boolean; onToggle: () => void; title: string; expandLabel: string }): ReactElement {
  return (
    <div className="ds-stage-inset shrink-0">
      <header className="ds-topbar-surface relative z-10 mt-3 flex min-h-[46px] w-full items-stretch overflow-visible rounded-[24px]">
        <div className="grid w-full min-w-0 items-center gap-2.5 px-3 py-2 sm:px-4 md:pl-5 md:pr-2">
          <div className={`flex min-w-0 items-center gap-2.5 ${collapsed ? 'ds-window-controls-safe-inset' : ''}`}>
            {collapsed ? <SidebarTitlebarToggleButton onClick={onToggle} title={expandLabel} ariaLabel={expandLabel} /> : null}
            <h1 className="min-w-0 flex-1 truncate text-[15px] font-medium text-ds-muted">{title}</h1>
          </div>
        </div>
      </header>
    </div>
  )
}

export function ScheduleTasksView({ leftSidebarCollapsed, onToggleLeftSidebar, onOpenThread }: Props): ReactElement {
  const { t } = useTranslation('common')
  const data = useScheduleData()
  const dlg = useScheduleDialogActions(data, t)
  const [filter, setFilter] = useState<TaskFilter>('all')
  const [settingsDialogOpen, setSettingsDialogOpen] = useState(false)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set())
  const tasks = data.schedule?.tasks ?? EMPTY_SCHEDULE_TASKS
  const runningTaskIds = useMemo(() => new Set(data.status?.runningTaskIds ?? []), [data.status])
  const visibleTasks = useMemo(() => filterScheduledTasks(tasks, filter), [filter, tasks])

  const updateTask = async (id: string, patch: Partial<ScheduledTaskV1>): Promise<void> => {
    if (!data.schedule) return
    await data.persistSchedule({ tasks: data.schedule.tasks.map((x) => x.id === id ? { ...x, ...patch, ...(patch.schedule ? { schedule: { ...x.schedule, ...patch.schedule } } : {}), nextRunAt: patch.enabled !== undefined || patch.schedule ? '' : x.nextRunAt, updatedAt: nowIso() } : x) })
  }
  const deleteTask = async (id: string): Promise<void> => { if (data.schedule && window.confirm(t('scheduleDeleteConfirm'))) await data.persistSchedule({ tasks: data.schedule.tasks.filter((x) => x.id !== id) }) }
  const runTask = async (id: string): Promise<void> => {
    if (typeof window.dsGui?.runScheduleTask !== 'function') return
    const res = await window.dsGui.runScheduleTask(id)
    if (!res.ok) data.setError(res.message); else await data.load()
  }
  const toggleResult = (id: string): void => setExpandedIds((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n })

  return (
    <div className="ds-drag flex h-full min-h-0 flex-col bg-ds-main">
      <ScheduleTasksHeader collapsed={leftSidebarCollapsed} onToggle={onToggleLeftSidebar} title={t('schedule')} expandLabel={t('sidebarExpand')} />
      <main className="ds-no-drag min-h-0 flex-1 overflow-y-auto px-6 pb-8 pt-8">
        <div className="mx-auto flex w-full max-w-[880px] flex-col gap-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[14px] leading-6 text-ds-faint">{t('scheduleSubtitle')}</p>
            <div data-control-hover-root className="flex items-center gap-2">
              <AstryxSelect value={filter} onChange={(e) => setFilter(e.target.value as TaskFilter)} options={SCHEDULE_FILTERS.map((v) => ({ value: v, label: t(`scheduleFilter_${v}`) }))} className="w-auto" />
              <AstryxButton variant="secondary" size="icon" onClick={() => setSettingsDialogOpen(true)} title={t('scheduleDefaultsTitle')} aria-label={t('scheduleDefaultsTitle')}><MoreHorizontal className="h-4 w-4" strokeWidth={1.8} /></AstryxButton>
              <AstryxButton variant="default" size="md" onClick={dlg.openCreate}><Plus className="h-4 w-4" strokeWidth={2} />{t('scheduleNewTask')}</AstryxButton>
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-ds-border bg-ds-card px-4 py-3">
            <div className="flex min-w-0 items-center gap-3"><Clock3 className="h-4 w-4 shrink-0 text-ds-muted" strokeWidth={1.75} /><span className="min-w-0 text-[14px] text-ds-ink">{t('scheduleAwakeNotice')}</span></div>
            <AstryxToggle checked={Boolean(data.schedule?.keepAwake)} onChange={(v) => void data.persistSchedule({ keepAwake: v })} label={t('scheduleKeepAwake')} />
          </div>
          <div className="rounded-xl border border-ds-border-muted bg-ds-subtle px-4 py-3 text-[12.5px] leading-6 text-ds-muted" data-u9-missed-run-boundary="true">{t('scheduleMissedRunBoundary')}</div>
          <PatrolNotificationsPanel />
          {data.loading ? <div className="py-20 text-center text-[14px] text-ds-faint">{t('loading')}</div>
            : data.error ? <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">{data.error}</div>
            : visibleTasks.length === 0 ? <div className="flex min-h-[340px] items-center justify-center text-[13px] text-ds-faint">{tasks.length === 0 ? t('scheduleEmpty') : t('scheduleFilterEmpty')}</div>
            : <div className="flex flex-col gap-3">{visibleTasks.map((task) => <ScheduleTaskCard key={task.id} task={task} running={runningTaskIds.has(task.id) || task.lastStatus === 'running'} expanded={expandedIds.has(task.id)} onOpenThread={onOpenThread} onRun={() => void runTask(task.id)} onEdit={() => dlg.openEdit(task)} onDelete={() => void deleteTask(task.id)} onToggleEnabled={(enabled) => void updateTask(task.id, { enabled })} onToggleResult={() => toggleResult(task.id)} t={t} />)}</div>}
        </div>
      </main>
      {dlg.dialog ? <ScheduleTaskDialog dialog={dlg.dialog} error={dlg.dialogError} onClose={() => dlg.setDialog(null)} onDraftChange={(draft) => dlg.setDialog((c) => c ? { ...c, draft } : c)} onPickWorkspace={() => void dlg.pickWorkspace()} onSubmit={() => void dlg.saveDialog()} onOpenSettings={() => setSettingsDialogOpen(true)} t={t} /> : null}
      {settingsDialogOpen && data.schedule ? <ScheduleDefaultsDialog schedule={data.schedule} onClose={() => setSettingsDialogOpen(false)} onSave={async (p) => { await data.persistSchedule(p); setSettingsDialogOpen(false) }} t={t} /> : null}
    </div>
  )
}
