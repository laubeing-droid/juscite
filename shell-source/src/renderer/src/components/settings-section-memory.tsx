import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Database, Loader2, Plus, RefreshCw, Search } from 'lucide-react'
import type { CoreMemoryRecordJson } from '../agent/juscite-contract'
import { getProvider } from '../agent/registry'
import { MEMORY_CATEGORIES, MEMORY_SCOPES } from '../lib/ui-constants'
import { AstryxButton } from './astryx/AstryxButton'
import { AstryxInput } from './astryx/AstryxInput'
import { AstryxSelect } from './astryx/AstryxSelect'
import { InlineNoticeView, SettingsCard } from './settings-controls'
import {
  DraftPreferences,
  MemoryDraftDialog,
  MemoryPurgeDialog,
  MemoryRecordCard,
  readableMemoryError,
  runtimeErrorCode,
  type MemoryDraft,
  type MemoryTab
} from './settings-memory-parts'

const EMPTY_DRAFT: MemoryDraft = { content: '', scope: 'workspace', category: 'preference', recallPolicy: 'always', tags: '', confidence: '1' }

/** P15-W02（C011）：学习观察开关状态键（默认关；与单条静默分开口径）。 */
const MEMORY_OBSERVE_KEY = 'juscite.memory.observeEnabled'

async function submitMemoryDraft(draft: MemoryDraft, workspace: string, t: (k: string) => string): Promise<void> {
  const provider = getProvider()
  const confidence = Number(draft.confidence)
  const payload = {
    content: draft.content.trim(),
    scope: draft.scope,
    category: draft.category,
    recallPolicy: draft.recallPolicy,
    tags: draft.tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean),
    confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 1,
    ...(draft.scope === 'user' ? {} : { workspace: workspace || undefined, project: draft.scope === 'project' ? workspace || undefined : undefined })
  }
  if (draft.id) {
    if (!provider.updateMemory) throw new Error(t('memoryUnavailable'))
    await provider.updateMemory(draft.id, { ...payload, expectedRevision: Number(draft.revision ?? 0) })
  } else {
    if (!provider.createMemory) throw new Error(t('memoryUnavailable'))
    await provider.createMemory(payload)
  }
}

function useMemoryData(workspace: string, t: (k: string) => string) {
  const [records, setRecords] = useState<CoreMemoryRecordJson[]>([])
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'info'; message: string } | null>(null)
  const [draft, setDraft] = useState<MemoryDraft | null>(null)
  const [conflictHint, setConflictHint] = useState<{ id: string; message: string } | null>(null)
  const [rereadTarget, setRereadTarget] = useState<CoreMemoryRecordJson | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    const provider = getProvider()
    if (!provider.listMemories) { setNotice({ tone: 'error', message: t('memoryUnavailable') }); return }
    setLoading(true); setNotice(null)
    try { setRecords(await provider.listMemories({ workspace: workspace || undefined, includeDeleted: true })) }
    catch (error) { setNotice({ tone: 'error', message: readableMemoryError(error, t('memoryLoadFailed')) }) }
    finally { setLoading(false) }
  }, [t, workspace])

  useEffect(() => { void refresh() }, [refresh])

  const mutate = async (memoryId: string, action: () => Promise<unknown>, successMessage: string): Promise<void> => {
    setBusyId(memoryId); setNotice(null)
    try { await action(); await refresh(); setNotice({ tone: 'success', message: successMessage }) }
    catch (error) { setNotice({ tone: 'error', message: readableMemoryError(error, t('memorySaveFailed')) }) }
    finally { setBusyId(null) }
  }
  const saveDraft = async (): Promise<void> => {
    if (!draft?.content.trim()) { setNotice({ tone: 'error', message: t('memoryContentRequired') }); return }
    setBusyId(draft.id ?? 'new'); setNotice(null)
    try {
      await submitMemoryDraft(draft, workspace, t)
      setDraft(null); setConflictHint(null); setRereadTarget(null); await refresh()
      setNotice({ tone: 'success', message: t(draft.id ? 'memoryUpdated' : 'memoryCreated') })
    } catch (error) {
      if (runtimeErrorCode(error) === 'memory_revision_conflict') { setConflictHint({ id: draft.id ?? '', message: readableMemoryError(error, t('memorySaveFailed')) }); setRereadTarget(null); setNotice(null) }
      else setNotice({ tone: 'error', message: readableMemoryError(error, t('memorySaveFailed')) })
    } finally { setBusyId(null) }
  }
  const rereadForConflict = async (): Promise<void> => {
    const provider = getProvider()
    if (!provider.listMemories) { setNotice({ tone: 'error', message: t('memoryUnavailable') }); return }
    setLoading(true)
    try {
      const fresh = await provider.listMemories({ workspace: workspace || undefined, includeDeleted: true })
      setRecords(fresh)
      const target = conflictHint ? fresh.find((r) => r.id === conflictHint.id) ?? null : null
      if (!target) setNotice({ tone: 'error', message: t('memoryNoResults') })
      else setRereadTarget(target)
    } catch (error) { setNotice({ tone: 'error', message: readableMemoryError(error, t('memoryLoadFailed')) }) }
    finally { setLoading(false) }
  }
  const editRecord = (r: CoreMemoryRecordJson): void => {
    setDraft({ id: r.id, content: r.content, scope: r.scope, category: r.category, recallPolicy: r.recallPolicy, tags: (r.tags ?? []).join(', '), confidence: String(r.confidence ?? 1), revision: Number(r.revision ?? 0) })
    setConflictHint(null); setRereadTarget(null)
  }
  return { records, loading, busyId, notice, draft, setDraft, conflictHint, rereadTarget, setRereadTarget, refresh, mutate, saveDraft, rereadForConflict, editRecord }
}

function MemoryOverviewCard({ tab, setTab, counts, observeEnabled, onToggleObserve, t }: {
  tab: MemoryTab; setTab: (tab: MemoryTab) => void; counts: Record<MemoryTab, number>; observeEnabled: boolean; onToggleObserve: (next: boolean) => void; t: (k: string) => string
}): ReactElement {
  return (
    <SettingsCard title={t('memoryCenter')}>
      <div className="grid gap-3 px-3 py-4 sm:grid-cols-3">
        {(['active', 'disabled', 'deleted'] as const).map((state) => (
          <button key={state} type="button" onClick={() => setTab(state)} className={`min-h-20 rounded-xl border px-4 py-3 text-left transition ${tab === state ? 'border-[color-mix(in_srgb,var(--ds-accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--ds-accent)_10%,transparent)]' : 'border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_40%,transparent)] hover:bg-ds-hover'}`}>
            <div className="text-[12px] font-medium text-ds-muted">{t(`memoryState_${state}`)}</div>
            <div className="mt-1 text-[24px] font-semibold text-ds-ink">{counts[state]}</div>
          </button>
        ))}
        <label className="flex min-h-10 items-center gap-2 text-[12.5px] text-ds-muted sm:col-span-3" data-memory-observe-toggle>
          <input type="checkbox" checked={observeEnabled} onChange={(e) => onToggleObserve(e.target.checked)} />
          <span>学习观察（默认关）：开启后允许把可观察候选列为待确认建议；下方单条「已禁用」是逐条静默，与本开关互不影响，禁用条目仍可管理但不再注入。</span>
        </label>
      </div>
    </SettingsCard>
  )
}

function MemoryConflictNotice({
  conflictHint, rereadTarget, loading, language, onReread, onAdopt, onKeepDraft
}: {
  conflictHint: { id: string; message: string }
  rereadTarget: CoreMemoryRecordJson | null
  loading: boolean
  language: string
  onReread: () => void
  onAdopt: (target: CoreMemoryRecordJson) => void
  onKeepDraft: () => void
}): ReactElement {
  return (
    <div className="space-y-2" data-memory-conflict-notice>
      <InlineNoticeView notice={{ tone: 'error', message: `已有新版本：${conflictHint.message}` }} />
      <div className="flex items-center gap-2">
        <AstryxButton variant="secondary" size="sm" onClick={onReread} disabled={loading}><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.75} />重读复核</AstryxButton>
        <span className="text-[12px] text-ds-muted">你的草稿已原样保留；确认覆盖前不会提交。</span>
      </div>
      {rereadTarget ? (
        <div className="rounded-xl border border-ds-border px-3 py-2" data-memory-reread-target>
          <p className="text-[12px] font-medium text-ds-ink">新版本（v{rereadTarget.revision ?? 0}，{new Date(rereadTarget.updatedAt).toLocaleString(language)}）：</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-6 text-ds-ink">{rereadTarget.content}</p>
          <div className="mt-2 flex items-center gap-2">
            <AstryxButton size="sm" onClick={() => onAdopt(rereadTarget)}>采用新版本覆盖草稿</AstryxButton>
            <AstryxButton variant="ghost" size="sm" onClick={onKeepDraft}>保留我的草稿</AstryxButton>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export function MemorySettingsSection({ workspace }: { workspace: string }): ReactElement {
  const { t, i18n } = useTranslation('settings')
  const [tab, setTab] = useState<MemoryTab>('active')
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<'all' | CoreMemoryRecordJson['scope']>('all')
  const [category, setCategory] = useState<'all' | CoreMemoryRecordJson['category']>('all')
  const [purgeTarget, setPurgeTarget] = useState<CoreMemoryRecordJson | null>(null)
  const [observeEnabled, setObserveEnabled] = useState<boolean>(() => {
    try { return window.localStorage.getItem(MEMORY_OBSERVE_KEY) === '1' } catch { return false }
  })
  const data = useMemoryData(workspace, t)
  const counts = useMemo(() => ({
    active: data.records.filter((r) => !r.deletedAt && !r.disabledAt).length,
    disabled: data.records.filter((r) => !r.deletedAt && Boolean(r.disabledAt)).length,
    deleted: data.records.filter((r) => Boolean(r.deletedAt)).length
  }), [data.records])
  const visibleRecords = useMemo(() => filterMemoryRecords(data.records, { tab, query, scope, category }), [category, query, data.records, scope, tab])

  return (
    <div className="space-y-6">
      <DraftPreferences />
      <MemoryOverviewCard tab={tab} setTab={setTab} counts={counts} observeEnabled={observeEnabled} onToggleObserve={(next) => { setObserveEnabled(next); try { window.localStorage.setItem(MEMORY_OBSERVE_KEY, next ? '1' : '0') } catch { /* ignore */ } }} t={t} />
      <SettingsCard title={t('memoryManage')}>
        <div className="space-y-3 px-3 py-4">
          <div className="flex flex-col gap-2 lg:flex-row">
            <AstryxInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('memorySearchPlaceholder')} icon={<Search className="h-4 w-4" strokeWidth={1.75} />} clearable onClear={() => setQuery('')} className="min-w-0 flex-1" />
            <AstryxSelect value={scope} onChange={(e) => setScope(e.target.value as typeof scope)} aria-label={t('memoryScope')} className="w-full lg:w-40" options={[{ value: 'all', label: t('memoryAllScopes') }, ...MEMORY_SCOPES.map((v) => ({ value: v, label: t(`memoryScope_${v}`) }))]} />
            <AstryxSelect value={category} onChange={(e) => setCategory(e.target.value as typeof category)} aria-label={t('memoryCategory')} className="w-full lg:w-44" options={[{ value: 'all', label: t('memoryAllCategories') }, ...MEMORY_CATEGORIES.map((v) => ({ value: v, label: t(`memoryCategory_${v}`) }))]} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-[12.5px] text-ds-muted">{t('memoryVisibleCount', { count: visibleRecords.length })}</p>
            <div className="flex items-center gap-2">
              <AstryxButton variant="secondary" size="sm" onClick={() => void data.refresh()} disabled={data.loading}><RefreshCw className={`h-3.5 w-3.5 ${data.loading ? 'animate-spin' : ''}`} strokeWidth={1.75} />{t('memoryRefresh')}</AstryxButton>
              <AstryxButton size="sm" onClick={() => data.setDraft({ ...EMPTY_DRAFT, scope: workspace ? 'workspace' : 'user' })}><Plus className="h-3.5 w-3.5" strokeWidth={1.9} />{t('memoryCreate')}</AstryxButton>
            </div>
          </div>
          {data.notice ? <InlineNoticeView notice={data.notice} /> : null}
          {data.conflictHint ? <MemoryConflictNotice conflictHint={data.conflictHint} rereadTarget={data.rereadTarget} loading={data.loading} language={i18n.language} onReread={() => void data.rereadForConflict()} onAdopt={data.editRecord} onKeepDraft={() => data.setRereadTarget(null)} /> : null}
        </div>
        <div className="space-y-2 px-3 py-4">
          {data.loading && data.records.length === 0 ? <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-ds-muted"><Loader2 className="h-4 w-4 animate-spin" />{t('memoryLoading')}</div>
            : visibleRecords.length === 0 ? <div className="rounded-xl border border-dashed border-ds-border px-4 py-10 text-center"><Database className="mx-auto h-6 w-6 text-ds-faint" strokeWidth={1.5} /><p className="mt-2 text-[13px] text-ds-muted">{t('memoryNoResults')}</p></div>
              : visibleRecords.map((record) => <MemoryRecordCard key={record.id} record={record} tab={tab} busy={data.busyId === record.id} language={i18n.language} t={t} onMutate={(id, fn, msg) => void data.mutate(id, fn, msg)} onEdit={data.editRecord} onPurge={setPurgeTarget} />)}
        </div>
      </SettingsCard>
      <MemoryDraftDialog draft={data.draft} workspace={workspace} busyId={data.busyId} t={t} onChange={data.setDraft} onClose={() => data.setDraft(null)} onSave={() => void data.saveDraft()} />
      <MemoryPurgeDialog target={purgeTarget} busyId={data.busyId} t={t} onClose={() => setPurgeTarget(null)} onConfirm={(target) => {
        setPurgeTarget(null)
        void data.mutate(target.id, async () => { const p = getProvider(); if (!p.purgeMemory) throw new Error(t('memoryUnavailable')); await p.purgeMemory(target.id, { expectedRevision: Number(target.revision ?? 0) }) }, t('memoryDeletedPermanent'))
      }} />
    </div>
  )
}

export function memoryTab(record: CoreMemoryRecordJson): MemoryTab {
  return record.deletedAt ? 'deleted' : record.disabledAt ? 'disabled' : 'active'
}

export function filterMemoryRecords(
  records: CoreMemoryRecordJson[],
  filters: { tab: MemoryTab; query: string; scope: 'all' | CoreMemoryRecordJson['scope']; category: 'all' | CoreMemoryRecordJson['category'] }
): CoreMemoryRecordJson[] {
  const normalizedQuery = filters.query.normalize('NFKC').toLocaleLowerCase().trim()
  return records.filter((record) => {
    if (memoryTab(record) !== filters.tab) return false
    if (filters.scope !== 'all' && record.scope !== filters.scope) return false
    if (filters.category !== 'all' && record.category !== filters.category) return false
    if (!normalizedQuery) return true
    return `${record.content} ${(record.tags ?? []).join(' ')}`.normalize('NFKC').toLocaleLowerCase().includes(normalizedQuery)
  })
}
