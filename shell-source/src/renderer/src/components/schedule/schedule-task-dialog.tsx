import type { ReactElement, ReactNode } from 'react'
import { Brain, CalendarClock, Folder, FolderOpen, MoreHorizontal, Power, Timer, X } from 'lucide-react'
import { SCHEDULE_MODEL_IDS, type ScheduleKind, type ScheduleReasoningEffort, type ScheduledTaskV1 } from '@shared/app-settings'
import { AstryxButton } from '../astryx/AstryxButton'
import { AstryxInput } from '../astryx/AstryxInput'
import { AstryxSelect } from '../astryx/AstryxSelect'
import { AstryxSegmentButton, AstryxSegmentGroup } from '../astryx/AstryxSegmentButton'
import { AstryxTextarea } from '../astryx/AstryxTextarea'
import { AstryxToggle } from '../astryx/AstryxToggle'

export type TaskDialogState =
  | { mode: 'create'; draft: ScheduledTaskV1 }
  | { mode: 'edit'; taskId: string; draft: ScheduledTaskV1 }

const SCHEDULE_KIND_OPTIONS: ScheduleKind[] = ['daily', 'at', 'interval', 'manual']
const SCHEDULE_REASONING_OPTIONS: ScheduleReasoningEffort[] = ['off', 'low', 'medium', 'high', 'max']
const TIME_HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
const TIME_MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'))

export function dateTimeLocalValueFromIso(value: string): string {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function isoFromDateTimeLocalValue(value: string): string {
  if (!value.trim()) return ''
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : ''
}

function ScheduleDialogSection({ icon, title, children }: { icon: ReactElement; title: string; children: ReactNode }): ReactElement {
  return (
    <section className="grid gap-3 border-t border-ds-border-muted pt-4 first:border-t-0 first:pt-0">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-ds-ink">
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-ds-subtle text-ds-muted">{icon}</span>
        <span>{title}</span>
      </div>
      {children}
    </section>
  )
}

function FieldLabel({ children, required = false }: { children: ReactNode; required?: boolean }): ReactElement {
  return (
    <span className="flex min-h-5 items-center gap-1 text-[13px] font-medium text-ds-ink">
      <span className="min-w-0 truncate">{children}</span>
      {required ? <span className="text-red-500">*</span> : null}
    </span>
  )
}

function ScheduleTimePicker({ value, onChange, t }: { value: string; onChange: (v: string) => void; t: (k: string) => string }): ReactElement {
  const match = /^(?<hour>[01]\d|2[0-3]):(?<minute>[0-5]\d)$/u.exec(value)
  const hour = match?.groups?.hour ?? '09', minute = match?.groups?.minute ?? '00'
  return (
    <div className="grid grid-cols-2 gap-2">
      <AstryxSelect value={hour} onChange={(e) => onChange(`${e.target.value}:${minute}`)} options={TIME_HOURS.map((v) => ({ value: v, label: v }))} aria-label={t('scheduleTimeHour')} />
      <AstryxSelect value={minute} onChange={(e) => onChange(`${hour}:${e.target.value}`)} options={TIME_MINUTES.map((v) => ({ value: v, label: v }))} aria-label={t('scheduleTimeMinute')} />
    </div>
  )
}

function DialogTimingSection({ draft, updateSchedule, t }: {
  draft: ScheduledTaskV1; updateSchedule: (p: Partial<ScheduledTaskV1['schedule']>) => void; t: (k: string) => string
}): ReactElement {
  return (
    <ScheduleDialogSection icon={<CalendarClock className="h-4 w-4" strokeWidth={1.8} />} title={t('scheduleTaskSectionTiming')}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="grid gap-2">
          <FieldLabel required>{t('scheduleRunAt')}</FieldLabel>
          <AstryxSegmentGroup className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {SCHEDULE_KIND_OPTIONS.map((kind) => (
              <AstryxSegmentButton key={kind} selected={draft.schedule.kind === kind} onClick={() => updateSchedule({ kind })}>{t(`scheduleKind_${kind}`)}</AstryxSegmentButton>
            ))}
          </AstryxSegmentGroup>
        </div>
        {draft.schedule.kind === 'daily' ? (
          <div className="grid gap-2"><FieldLabel>{t('scheduleDailyTime')}</FieldLabel><ScheduleTimePicker value={draft.schedule.timeOfDay} onChange={(timeOfDay) => updateSchedule({ timeOfDay })} t={t} /></div>
        ) : draft.schedule.kind === 'at' ? (
          <label className="grid gap-2"><FieldLabel>{t('scheduleAtTime')}</FieldLabel><AstryxInput type="datetime-local" value={dateTimeLocalValueFromIso(draft.schedule.atTime)} onChange={(e) => updateSchedule({ atTime: isoFromDateTimeLocalValue(e.target.value) })} /></label>
        ) : draft.schedule.kind === 'interval' ? (
          <label className="grid gap-2"><FieldLabel>{t('scheduleEveryMinutes')}</FieldLabel><AstryxInput type="number" min={1} max={10080} value={draft.schedule.everyMinutes} onChange={(e) => updateSchedule({ everyMinutes: Number(e.target.value) })} /></label>
        ) : <div className="flex min-h-10 items-center rounded-xl bg-ds-subtle px-3 text-[13px] text-ds-muted">{t('scheduleManualHint')}</div>}
      </div>
    </ScheduleDialogSection>
  )
}

function DialogEnvSection({ draft, updateDraft, onPickWorkspace, t }: {
  draft: ScheduledTaskV1; updateDraft: (p: Partial<ScheduledTaskV1>) => void; onPickWorkspace: () => void; t: (k: string) => string
}): ReactElement {
  return (
    <ScheduleDialogSection icon={<Folder className="h-4 w-4" strokeWidth={1.8} />} title={t('scheduleTaskSectionEnvironment')}>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_180px]">
        <label className="grid gap-2">
          <FieldLabel>{t('scheduleWorkspace')}</FieldLabel>
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_138px]">
            <AstryxInput value={draft.workspaceRoot} onChange={(e) => updateDraft({ workspaceRoot: e.target.value })} placeholder={t('scheduleWorkspacePlaceholder')} />
            <AstryxButton variant="secondary" size="md" onClick={onPickWorkspace} className="h-10">
              <FolderOpen className="h-4 w-4" strokeWidth={1.75} />{draft.workspaceRoot.trim() ? t('changeWorkspace') : t('selectWorkspace')}
            </AstryxButton>
          </div>
        </label>
        <div className="grid gap-2">
          <FieldLabel>{t('scheduleTaskEnabled')}</FieldLabel>
          <div role="switch" aria-checked={draft.enabled} tabIndex={0} onClick={() => updateDraft({ enabled: !draft.enabled })} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); updateDraft({ enabled: !draft.enabled }) } }} className="flex h-10 cursor-pointer items-center justify-between gap-3 rounded-xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-bg-main)_55%,transparent)] px-3 text-[13px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink">
            <span className="inline-flex min-w-0 items-center gap-2"><Power className="h-4 w-4 shrink-0" strokeWidth={1.8} /><span className="truncate">{t('scheduleTaskEnabled')}</span></span>
            <AstryxToggle checked={draft.enabled} onChange={(enabled) => updateDraft({ enabled })} onClick={(e) => e.stopPropagation()} aria-label={t('scheduleTaskEnabled')} />
          </div>
        </div>
      </div>
    </ScheduleDialogSection>
  )
}

export function ScheduleTaskDialog({ dialog, error, onClose, onDraftChange, onPickWorkspace, onSubmit, onOpenSettings, t }: {
  dialog: TaskDialogState; error: string | null; onClose: () => void; onDraftChange: (d: ScheduledTaskV1) => void
  onPickWorkspace: () => void; onSubmit: () => void; onOpenSettings: () => void; t: (k: string, v?: Record<string, unknown>) => string
}): ReactElement {
  const { draft } = dialog
  const updateDraft = (patch: Partial<ScheduledTaskV1>): void => onDraftChange({ ...draft, ...patch })
  const updateSchedule = (patch: Partial<ScheduledTaskV1['schedule']>): void => onDraftChange({ ...draft, schedule: { ...draft.schedule, ...patch } })
  return (
    <div className="ds-no-drag fixed inset-0 z-[90] flex items-center justify-center bg-black/58 px-4 py-2" onMouseDown={onClose}>
      <form role="dialog" aria-modal="true" aria-labelledby="schedule-task-dialog-title" onSubmit={(e) => { e.preventDefault(); onSubmit() }} onMouseDown={(e) => e.stopPropagation()} className="flex max-h-[calc(100vh-1rem)] w-full max-w-[760px] flex-col overflow-hidden rounded-[22px] border border-white/55 bg-ds-card shadow-[0_30px_90px_rgba(15,23,42,0.28)] dark:border-white/10">
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-ds-border-muted px-6 py-3">
          <h2 id="schedule-task-dialog-title" className="min-w-0 truncate text-[17px] font-semibold text-ds-ink">{dialog.mode === 'create' ? t('scheduleCreateTask') : t('scheduleEditTask')}</h2>
          <button type="button" onClick={onClose} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink" aria-label={t('close')} title={t('close')}><X className="h-4 w-4" strokeWidth={1.7} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          <div className="grid gap-4">
            <ScheduleDialogSection icon={<Timer className="h-4 w-4" strokeWidth={1.8} />} title={t('scheduleTaskSectionContent')}>
              <label className="grid gap-2">
                <FieldLabel required>{t('scheduleTaskName')}</FieldLabel>
                <div className="relative"><AstryxInput value={draft.title} maxLength={50} onChange={(e) => updateDraft({ title: e.target.value })} placeholder={t('scheduleTaskNamePlaceholder')} className="w-full" /><span className="pointer-events-none absolute right-3 top-[34px] text-[12px] text-ds-faint">{draft.title.length}/50</span></div>
              </label>
              <label className="grid gap-2">
                <FieldLabel required>{t('scheduleTaskPrompt')}</FieldLabel>
                <div className="relative"><AstryxTextarea value={draft.prompt} maxLength={8_000} onChange={(e) => updateDraft({ prompt: e.target.value })} placeholder={t('scheduleTaskPromptPlaceholder')} className="w-full" /><span className="pointer-events-none absolute bottom-3 right-3 text-[12px] text-ds-faint">{draft.prompt.length}/8000</span></div>
              </label>
            </ScheduleDialogSection>
            <ScheduleDialogSection icon={<Brain className="h-4 w-4" strokeWidth={1.8} />} title={t('scheduleTaskSectionModel')}>
              <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <label className="grid gap-2"><FieldLabel required>{t('scheduleModel')}</FieldLabel><AstryxSelect value={draft.model} onChange={(e) => updateDraft({ model: e.target.value })} options={SCHEDULE_MODEL_IDS.map((m) => ({ value: m, label: m }))} /></label>
                <div className="grid gap-2">
                  <FieldLabel>{t('scheduleReasoning')}</FieldLabel>
                  <AstryxSegmentGroup className="grid grid-cols-3 sm:grid-cols-6">
                    {SCHEDULE_REASONING_OPTIONS.map((effort) => <AstryxSegmentButton key={effort} selected={draft.reasoningEffort === effort} onClick={() => updateDraft({ reasoningEffort: effort })}>{t(`scheduleReasoning_${effort}`)}</AstryxSegmentButton>)}
                  </AstryxSegmentGroup>
                </div>
              </div>
            </ScheduleDialogSection>
            <DialogTimingSection draft={draft} updateSchedule={updateSchedule} t={t} />
            <DialogEnvSection draft={draft} updateDraft={updateDraft} onPickWorkspace={onPickWorkspace} t={t} />
          </div>
          {error ? <div className="mt-5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">{error}</div> : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-ds-border-muted bg-ds-card px-6 py-3">
          <AstryxButton variant="ghost" size="sm" onClick={onOpenSettings}><MoreHorizontal className="h-4 w-4" strokeWidth={1.8} />{t('scheduleAdvancedSettings')}</AstryxButton>
          <div data-control-hover-root className="flex items-center gap-2">
            <AstryxButton variant="secondary" size="sm" onClick={onClose}>{t('cancel')}</AstryxButton>
            <AstryxButton variant="default" size="sm" type="submit">{t('confirm')}</AstryxButton>
          </div>
        </div>
      </form>
    </div>
  )
}
