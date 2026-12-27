import { useCallback, useEffect, useState, type ReactElement } from 'react'
import { Ban, Edit3, Loader2, Pin, RotateCcw, Trash2 } from 'lucide-react'
import type { CoreMemoryRecordJson } from '../agent/juscite-contract'
import { getProvider } from '../agent/registry'
import { MEMORY_CATEGORIES, MEMORY_SCOPES } from '../lib/ui-constants'
import { AstryxButton } from './astryx/AstryxButton'
import { AstryxDialog } from './astryx/AstryxDialog'
import { AstryxInput } from './astryx/AstryxInput'
import { AstryxSelect } from './astryx/AstryxSelect'
import { AstryxTextarea } from './astryx/AstryxTextarea'
import { SettingsCard } from './settings-controls'

export type MemoryTab = 'active' | 'disabled' | 'deleted'
export type MemoryTranslate = (key: string, options?: Record<string, unknown>) => string
export type MemoryDraft = {
  id?: string
  content: string
  scope: CoreMemoryRecordJson['scope']
  category: CoreMemoryRecordJson['category']
  recallPolicy: CoreMemoryRecordJson['recallPolicy']
  tags: string
  confidence: string
  revision?: number
}

export function runtimeErrorCode(error: unknown): string {
  if (!(error instanceof Error)) return ''
  try {
    const parsed = JSON.parse(error.message) as { code?: unknown }
    return typeof parsed?.code === 'string' ? parsed.code : ''
  } catch {
    return ''
  }
}

export function readableMemoryError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback
}

function MemoryBadge({ children }: { children: string }): ReactElement {
  return (
    <span className="inline-flex items-center rounded-full border border-ds-border-muted bg-ds-card px-2 py-0.5 font-medium text-ds-muted">
      {children}
    </span>
  )
}

type MemoryRecordCardProps = {
  record: CoreMemoryRecordJson
  tab: MemoryTab
  busy: boolean
  language: string
  t: MemoryTranslate
  onMutate: (id: string, action: () => Promise<unknown>, successMessage: string) => void
  onEdit: (record: CoreMemoryRecordJson) => void
  onPurge: (record: CoreMemoryRecordJson) => void
}

function MemoryRecordActions({ record, tab, busy, t, onMutate, onEdit, onPurge }: Omit<MemoryRecordCardProps, 'language'>): ReactElement {
  const rev = Number(record.revision ?? 0)
  const runUpdate = (patch: Parameters<NonNullable<ReturnType<typeof getProvider>['updateMemory']>>[1], msg: string): void => {
    onMutate(record.id, async () => {
      const provider = getProvider()
      if (!provider.updateMemory) throw new Error(t('memoryUnavailable'))
      await provider.updateMemory(record.id, { ...patch, expectedRevision: rev })
    }, msg)
  }
  if (tab === 'deleted') {
    return (
      <>
        <AstryxButton variant="ghost" size="icon" className="h-8 w-8" title={t('memoryRestore')} aria-label={t('memoryRestore')} disabled={busy} onClick={() => runUpdate({ restore: true, disabled: false }, t('memoryRestored'))}><RotateCcw className="h-4 w-4" strokeWidth={1.75} /></AstryxButton>
        <AstryxButton variant="ghost" size="icon" className="h-8 w-8 text-red-600" title={t('memoryDeletePermanent')} aria-label={t('memoryDeletePermanent')} onClick={() => onPurge(record)}><Trash2 className="h-4 w-4" strokeWidth={1.75} /></AstryxButton>
      </>
    )
  }
  return (
    <>
      <AstryxButton variant="ghost" size="icon" className="h-8 w-8" title={t('memoryEdit')} aria-label={t('memoryEdit')} onClick={() => onEdit(record)}><Edit3 className="h-4 w-4" strokeWidth={1.75} /></AstryxButton>
      <AstryxButton variant="ghost" size="icon" className="h-8 w-8" title={record.disabledAt ? t('memoryEnable') : t('memoryDisable')} aria-label={record.disabledAt ? t('memoryEnable') : t('memoryDisable')} disabled={busy} onClick={() => runUpdate({ disabled: !record.disabledAt }, t(record.disabledAt ? 'memoryEnabled' : 'memoryDisabled'))}>
        {record.disabledAt ? <RotateCcw className="h-4 w-4" strokeWidth={1.75} /> : <Ban className="h-4 w-4" strokeWidth={1.75} />}
      </AstryxButton>
      <AstryxButton variant="ghost" size="icon" className="h-8 w-8" title={record.recallPolicy === 'always' ? t('memoryRecallRelevant') : t('memoryRecallAlways')} aria-label={record.recallPolicy === 'always' ? t('memoryRecallRelevant') : t('memoryRecallAlways')} disabled={busy} onClick={() => runUpdate({ recallPolicy: record.recallPolicy === 'always' ? 'relevant' : 'always' }, t('memoryUpdated'))}><Pin className="h-4 w-4" strokeWidth={1.75} /></AstryxButton>
      <AstryxButton variant="ghost" size="icon" className="h-8 w-8 text-red-600" title={t('memoryMoveToTrash')} aria-label={t('memoryMoveToTrash')} disabled={busy} onClick={() => onMutate(record.id, async () => {
        const provider = getProvider()
        if (!provider.deleteMemory) throw new Error(t('memoryUnavailable'))
        await provider.deleteMemory(record.id, { expectedRevision: rev })
      }, t('memoryMovedToTrash'))}><Trash2 className="h-4 w-4" strokeWidth={1.75} /></AstryxButton>
    </>
  )
}

export function MemoryRecordCard(props: MemoryRecordCardProps): ReactElement {
  const { record, language, t } = props
  return (
    <article className="rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_40%,transparent)] px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="whitespace-pre-wrap break-words text-[13.5px] leading-6 text-ds-ink">{record.content}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-ds-faint">
            <MemoryBadge>{t(`memoryCategory_${record.category}`)}</MemoryBadge>
            <MemoryBadge>{t(`memoryScope_${record.scope}`)}</MemoryBadge>
            <MemoryBadge>{record.recallPolicy === 'always' ? t('memoryRecallAlways') : t('memoryRecallRelevant')}</MemoryBadge>
            <span>{t(`memorySource_${record.captureSource}`)}</span>
            <span className="font-mono" data-memory-revision>v{record.revision ?? 0}</span>
            <span>{Math.round((record.confidence ?? 1) * 100)}%</span>
            <span>{new Date(record.updatedAt).toLocaleString(language)}</span>
            {record.sourceThreadId ? <span className="font-mono">{record.sourceThreadId}</span> : null}
          </div>
          {record.tags?.length ? (
            <div className="mt-2 flex flex-wrap gap-1">
              {record.tags.map((tag) => <span key={tag} className="rounded-full bg-ds-subtle px-2 py-0.5 text-[10.5px] text-ds-muted">{tag}</span>)}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1"><MemoryRecordActions {...props} /></div>
      </div>
    </article>
  )
}

export function MemoryDraftDialog({
  draft,
  workspace,
  busyId,
  t,
  onChange,
  onClose,
  onSave
}: {
  draft: MemoryDraft | null
  workspace: string
  busyId: string | null
  t: MemoryTranslate
  onChange: (draft: MemoryDraft) => void
  onClose: () => void
  onSave: () => void
}): ReactElement {
  return (
    <AstryxDialog
      open={Boolean(draft)}
      onClose={onClose}
      title={t(draft?.id ? 'memoryEditTitle' : 'memoryCreateTitle')}
      description={t('memoryFormDesc')}
      footer={
        <>
          <AstryxButton variant="ghost" onClick={onClose}>{t('cancel')}</AstryxButton>
          <AstryxButton onClick={onSave} disabled={busyId !== null}>
            {busyId ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{t('save')}
          </AstryxButton>
        </>
      }
    >
      {draft ? (
        <div className="grid gap-4">
          <AstryxTextarea label={t('memoryContent')} value={draft.content} onChange={(e) => onChange({ ...draft, content: e.target.value })} required maxLength={10_000} />
          <div className="grid gap-3 sm:grid-cols-2">
            <AstryxSelect label={t('memoryCategory')} value={draft.category} onChange={(e) => onChange({ ...draft, category: e.target.value as MemoryDraft['category'] })} options={MEMORY_CATEGORIES.map((value) => ({ value, label: t(`memoryCategory_${value}`) }))} />
            <AstryxSelect label={t('memoryScope')} value={draft.scope} onChange={(e) => onChange({ ...draft, scope: e.target.value as MemoryDraft['scope'] })} options={MEMORY_SCOPES.map((value) => ({ value, label: t(`memoryScope_${value}`), disabled: value !== 'user' && !workspace }))} />
            <AstryxSelect label={t('memoryRecallPolicy')} value={draft.recallPolicy} onChange={(e) => onChange({ ...draft, recallPolicy: e.target.value as MemoryDraft['recallPolicy'] })} options={[{ value: 'always', label: t('memoryRecallAlways') }, { value: 'relevant', label: t('memoryRecallRelevant') }]} />
            <AstryxInput label={t('memoryConfidence')} type="number" min={0} max={1} step={0.05} value={draft.confidence} onChange={(e) => onChange({ ...draft, confidence: e.target.value })} />
          </div>
          <AstryxInput label={t('memoryTags')} value={draft.tags} onChange={(e) => onChange({ ...draft, tags: e.target.value })} placeholder={t('memoryTagsPlaceholder')} />
          <p className="text-[12px] leading-5 text-ds-muted">{t('memorySecretWarning')}</p>
        </div>
      ) : null}
    </AstryxDialog>
  )
}

export function MemoryPurgeDialog({
  target,
  busyId,
  t,
  onClose,
  onConfirm
}: {
  target: CoreMemoryRecordJson | null
  busyId: string | null
  t: MemoryTranslate
  onClose: () => void
  onConfirm: (target: CoreMemoryRecordJson) => void
}): ReactElement {
  return (
    <AstryxDialog
      open={Boolean(target)}
      onClose={onClose}
      title={t('memoryDeletePermanentTitle')}
      description={t('memoryDeletePermanentDesc')}
      className="max-w-[520px]"
      footer={
        <>
          <AstryxButton variant="ghost" onClick={onClose}>{t('cancel')}</AstryxButton>
          <AstryxButton variant="danger" disabled={busyId !== null} onClick={() => { if (target) onConfirm(target) }}>{t('memoryDeletePermanent')}</AstryxButton>
        </>
      }
    >
      <p className="whitespace-pre-wrap break-words rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_50%,transparent)] px-3 py-2 text-[13px] leading-5 text-ds-ink">
        {target?.content}
      </p>
    </AstryxDialog>
  )
}

function DraftPreferenceEditor({ project, draft, remember }: { project: string; draft?: string; remember(value?: string): void }): ReactElement {
  const [record, setRecord] = useState<CoreMemoryRecordJson>()
  const [content, setContent] = useState(draft ?? '')
  const [busy, setBusy] = useState(true)
  const [ready, setReady] = useState(false)
  const [notice, setNotice] = useState('')
  const load = useCallback(async (keepDraft: boolean) => {
    setBusy(true)
    try {
      const provider = getProvider()
      if (!provider.listDraftPreferences) throw new Error('起草偏好暂不可用')
      const [current] = await provider.listDraftPreferences(project)
      setRecord(current); setReady(true)
      if (!keepDraft) setContent(current?.content ?? '')
      setNotice(keepDraft ? '已重读，草稿保留。请对照最新版本再确认。' : '')
    } catch (error) {
      setReady(false); setNotice(readableMemoryError(error, '起草偏好读取失败'))
    } finally { setBusy(false) }
  }, [project])
  const [retained] = useState(draft !== undefined)
  useEffect(() => { void load(retained) }, [load, retained])

  const save = async (action: 'save' | 'toggle' | 'delete'): Promise<void> => {
    const provider = getProvider()
    const expectedRevision = record?.revision ?? 0
    setBusy(true)
    try {
      if (!provider.createMemory || !provider.updateMemory || !provider.deleteMemory) throw new Error('起草偏好暂不可用')
      const saved = !record
        ? await provider.createMemory({ taskType: 'documentGenerate', confirmed: true, expectedRevision, content, scope: project ? 'project' : 'user', project: project || undefined, category: 'preference', recallPolicy: 'relevant' })
        : action === 'delete'
          ? await provider.deleteMemory(record.id, { expectedRevision })
          : await provider.updateMemory(record.id, { taskType: 'documentGenerate', expectedRevision, ...(action === 'toggle' ? { disabled: !record.disabledAt } : { content, confirmed: true as const, disabled: false }) })
      setRecord(saved)
      if (action !== 'toggle') { setContent(saved.content); remember() }
      setNotice('已更新本机起草偏好')
    } catch (error) {
      if (runtimeErrorCode(error) === 'memory_revision_conflict') { setReady(false); setNotice('起草偏好版本冲突，草稿已保留。请重读后核对。') }
      else setNotice(readableMemoryError(error, '起草偏好保存失败'))
    } finally { setBusy(false) }
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-ds-muted">{record ? '版本 ' + record.revision + (record.deletedAt ? ' · 已删除' : record.disabledAt ? ' · 已停用' : ' · 使用中') : '无已保存约定'}</p>
      {record?.content && content !== record.content && <p className="whitespace-pre-wrap text-sm">已保存的内容　{record.content}</p>}
      <AstryxTextarea label="起草格式与风格" value={content} maxLength={1000} disabled={busy} onChange={(e) => { setContent(e.target.value); remember(e.target.value) }} placeholder="例如，使用中文小标题，分条列明履行期限。" />
      {notice && <p role="status">{notice}</p>}
      <div className="flex flex-wrap gap-2">
        <AstryxButton disabled={busy || !ready || !content.trim()} onClick={() => void save('save')}>确认保存并启用</AstryxButton>
        <AstryxButton disabled={busy} onClick={() => void load(true)}>重读并保留草稿</AstryxButton>
        {record && !record.deletedAt ? <>
          <AstryxButton disabled={busy || !ready} onClick={() => void save('toggle')}>{record.disabledAt ? '启用' : '停用'}</AstryxButton>
          <AstryxButton disabled={busy || !ready} onClick={() => void save('delete')}>删除起草偏好</AstryxButton>
        </> : null}
      </div>
    </div>
  )
}

export function DraftPreferences(): ReactElement {
  const [project, setProject] = useState('')
  const [drafts, setDrafts] = useState(() => new Map<string, string>())
  const [cases, setCases] = useState<{ id: string; title: string }[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    const provider = getProvider()
    if (provider.listDraftCases) void provider.listDraftCases().then(setCases, (e) => setError(readableMemoryError(e, '案件列表暂不可用')))
  }, [])
  return (
    <SettingsCard title="任务偏好">
      <div className="space-y-3 px-3 py-4">
        <p className="text-sm">仅「按偏好起草」使用。案件约定优先于个人约定，不影响普通聊天。</p>
        <AstryxSelect label="适用范围" value={project} onChange={(e) => setProject(e.target.value)} options={[{ value: '', label: '个人 · 所有案件' }, ...cases.map((row) => ({ value: row.id, label: row.title + ' · ' + row.id }))]} />
        {error && <p role="alert">{error}</p>}
        <DraftPreferenceEditor key={project} project={project} draft={drafts.get(project)} remember={(value) => setDrafts((prev) => { const next = new Map(prev); if (value === undefined) next.delete(project); else next.set(project, value); return next })} />
      </div>
    </SettingsCard>
  )
}
