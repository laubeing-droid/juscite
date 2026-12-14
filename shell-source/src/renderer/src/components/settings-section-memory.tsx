/**
 * Shell 记忆设置面板（本文件是 P15-W02 插件页 memory-client.tsx 的复制源）。
 * P15-W02 改动（A0982/C011/K0126）：编辑/删除/恢复请求带 expectedRevision（记录 revision，
 * 旧记录缺省 0）；409 memory_revision_conflict 保住草稿并给「重读复核」（确认才覆盖）；
 * 页签区加「学习观察」开关（默认关，与单条静默分开）；列表行显示 revision 与 captureSource。
 */
import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Ban,
  Database,
  Edit3,
  Loader2,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2
} from 'lucide-react'
import type { CoreMemoryRecordJson } from '../agent/juscite-contract'
import { getProvider } from '../agent/registry'
import { AstryxButton } from './astryx/AstryxButton'
import { AstryxDialog } from './astryx/AstryxDialog'
import { AstryxInput } from './astryx/AstryxInput'
import { AstryxSelect } from './astryx/AstryxSelect'
import { AstryxTextarea } from './astryx/AstryxTextarea'
import { InlineNoticeView, SettingsCard } from './settings-controls'

type MemoryTab = 'active' | 'disabled' | 'deleted'
type MemoryDraft = {
  id?: string
  content: string
  scope: CoreMemoryRecordJson['scope']
  category: CoreMemoryRecordJson['category']
  recallPolicy: CoreMemoryRecordJson['recallPolicy']
  tags: string
  confidence: string
  /** P15-W02（C011）：编辑基线版本（旧记录无该字段视为 0），随请求作 expectedRevision。 */
  revision?: number
}

const EMPTY_DRAFT: MemoryDraft = {
  content: '',
  scope: 'workspace',
  category: 'preference',
  recallPolicy: 'always',
  tags: '',
  confidence: '1'
}

const MEMORY_CATEGORIES: CoreMemoryRecordJson['category'][] = [
  'profile',
  'preference',
  'workflow',
  'project',
  'interest',
  'matter',
  'other'
]

const MEMORY_SCOPES: CoreMemoryRecordJson['scope'][] = ['user', 'workspace', 'project']

/** P15-W02（C011）：学习观察开关状态键（默认关；观察候选行为由 P15-W03 接线，本开关只存状态）。 */
const MEMORY_OBSERVE_KEY = 'juscite.memory.observeEnabled'

/** P15-W02：从错误对象读 runtime 具名错误码（runtimeErrorToError 的 JSON envelope）。 */
function runtimeErrorCode(error: unknown): string {
  if (!(error instanceof Error)) return ''
  try {
    const parsed = JSON.parse(error.message) as { code?: unknown }
    return typeof parsed?.code === 'string' ? parsed.code : ''
  } catch {
    return ''
  }
}

export function MemorySettingsSection({ workspace }: { workspace: string }): ReactElement {
  const { t, i18n } = useTranslation('settings')
  const [records, setRecords] = useState<CoreMemoryRecordJson[]>([])
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'info'; message: string } | null>(null)
  const [tab, setTab] = useState<MemoryTab>('active')
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<'all' | CoreMemoryRecordJson['scope']>('all')
  const [category, setCategory] = useState<'all' | CoreMemoryRecordJson['category']>('all')
  const [draft, setDraft] = useState<MemoryDraft | null>(null)
  const [purgeTarget, setPurgeTarget] = useState<CoreMemoryRecordJson | null>(null)
  // P15-W02（C011）：版本冲突保草稿——冲突提示与「重读复核」读回的新版本记录。
  const [conflictHint, setConflictHint] = useState<{ id: string; message: string } | null>(null)
  const [rereadTarget, setRereadTarget] = useState<CoreMemoryRecordJson | null>(null)
  // P15-W02：学习观察开关（默认关；与单条静默分开展示）。
  const [observeEnabled, setObserveEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(MEMORY_OBSERVE_KEY) === '1'
    } catch {
      return false
    }
  })

  const refresh = useCallback(async (): Promise<void> => {
    const provider = getProvider()
    if (!provider.listMemories) {
      setNotice({ tone: 'error', message: t('memoryUnavailable') })
      return
    }
    setLoading(true)
    setNotice(null)
    try {
      setRecords(await provider.listMemories({ workspace: workspace || undefined, includeDeleted: true }))
    } catch (error) {
      setNotice({ tone: 'error', message: readableError(error, t('memoryLoadFailed')) })
    } finally {
      setLoading(false)
    }
  }, [t, workspace])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const counts = useMemo(() => ({
    active: records.filter((record) => !record.deletedAt && !record.disabledAt).length,
    disabled: records.filter((record) => !record.deletedAt && Boolean(record.disabledAt)).length,
    deleted: records.filter((record) => Boolean(record.deletedAt)).length
  }), [records])

  const visibleRecords = useMemo(() => {
    return filterMemoryRecords(records, { tab, query, scope, category })
  }, [category, query, records, scope, tab])

  const mutate = async (
    memoryId: string,
    action: () => Promise<unknown>,
    successMessage: string
  ): Promise<void> => {
    setBusyId(memoryId)
    setNotice(null)
    try {
      await action()
      await refresh()
      setNotice({ tone: 'success', message: successMessage })
    } catch (error) {
      setNotice({ tone: 'error', message: readableError(error, t('memorySaveFailed')) })
    } finally {
      setBusyId(null)
    }
  }

  const saveDraft = async (): Promise<void> => {
    if (!draft?.content.trim()) {
      setNotice({ tone: 'error', message: t('memoryContentRequired') })
      return
    }
    const provider = getProvider()
    const confidence = Number(draft.confidence)
    const tags = draft.tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean)
    const context = draft.scope === 'user'
      ? {}
      : {
          workspace: workspace || undefined,
          project: draft.scope === 'project' ? workspace || undefined : undefined
        }
    setBusyId(draft.id ?? 'new')
    setNotice(null)
    try {
      if (draft.id) {
        if (!provider.updateMemory) throw new Error(t('memoryUnavailable'))
        await provider.updateMemory(draft.id, {
          content: draft.content.trim(),
          scope: draft.scope,
          category: draft.category,
          recallPolicy: draft.recallPolicy,
          tags,
          confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 1,
          // P15-W02（C011）：带编辑基线版本提交；409 时保住下方 draft 现值不清表单。
          expectedRevision: Number(draft.revision ?? 0),
          ...context
        })
      } else {
        if (!provider.createMemory) throw new Error(t('memoryUnavailable'))
        await provider.createMemory({
          content: draft.content.trim(),
          scope: draft.scope,
          category: draft.category,
          recallPolicy: draft.recallPolicy,
          tags,
          confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 1,
          ...context
        })
      }
      setDraft(null)
      setConflictHint(null)
      setRereadTarget(null)
      await refresh()
      setNotice({ tone: 'success', message: t(draft.id ? 'memoryUpdated' : 'memoryCreated') })
    } catch (error) {
      if (runtimeErrorCode(error) === 'memory_revision_conflict') {
        // 冲突：不清表单（draft 现值保留），提示已有新版本并给「重读复核」。
        setConflictHint({ id: draft.id ?? '', message: readableError(error, t('memorySaveFailed')) })
        setRereadTarget(null)
        setNotice(null)
      } else {
        setNotice({ tone: 'error', message: readableError(error, t('memorySaveFailed')) })
      }
    } finally {
      setBusyId(null)
    }
  }

  /** P15-W02（C011）：重读复核——重新拉取后让用户对照新版本，确认才覆盖草稿，不自动提交。 */
  const rereadForConflict = async (): Promise<void> => {
    const provider = getProvider()
    if (!provider.listMemories) {
      setNotice({ tone: 'error', message: t('memoryUnavailable') })
      return
    }
    setLoading(true)
    try {
      const fresh = await provider.listMemories({ workspace: workspace || undefined, includeDeleted: true })
      setRecords(fresh)
      const target = conflictHint ? fresh.find((record) => record.id === conflictHint.id) ?? null : null
      if (!target) {
        setNotice({ tone: 'error', message: t('memoryNoResults') })
        return
      }
      setRereadTarget(target)
    } catch (error) {
      setNotice({ tone: 'error', message: readableError(error, t('memoryLoadFailed')) })
    } finally {
      setLoading(false)
    }
  }

  const editRecord = (record: CoreMemoryRecordJson): void => {
    setDraft({
      id: record.id,
      content: record.content,
      scope: record.scope,
      category: record.category,
      recallPolicy: record.recallPolicy,
      tags: (record.tags ?? []).join(', '),
      confidence: String(record.confidence ?? 1),
      revision: Number(record.revision ?? 0)
    })
    setConflictHint(null)
    setRereadTarget(null)
  }

  return (
    <div className="space-y-6">
      <DraftPreferences />
      <SettingsCard title={t('memoryCenter')}>
        <div className="grid gap-3 px-3 py-4 sm:grid-cols-3">
          {(['active', 'disabled', 'deleted'] as const).map((state) => (
            <button
              key={state}
              type="button"
              onClick={() => setTab(state)}
              className={`min-h-20 rounded-xl border px-4 py-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)] ${
                tab === state
                  ? 'border-[color-mix(in_srgb,var(--ds-accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--ds-accent)_10%,transparent)]'
                  : 'border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_40%,transparent)] hover:bg-ds-hover'
              }`}
            >
              <div className="text-[12px] font-medium text-ds-muted">{t(`memoryState_${state}`)}</div>
              <div className="mt-1 text-[24px] font-semibold text-ds-ink">{counts[state]}</div>
            </button>
          ))}
          {/* P15-W02（C011）：学习观察开关独立成行（默认关；与上方三条状态页签及单条
              静默分开——本开关管后续版本的观察候选，不改变任何单条的禁用状态）。 */}
          <label className="flex min-h-10 items-center gap-2 sm:col-span-3 text-[12.5px] text-ds-muted" data-memory-observe-toggle>
            <input
              type="checkbox"
              checked={observeEnabled}
              onChange={(event) => {
                const next = event.target.checked
                setObserveEnabled(next)
                try {
                  window.localStorage.setItem(MEMORY_OBSERVE_KEY, next ? '1' : '0')
                } catch {
                  /* 存不进时开关仍在本页生效（刷新回到默认关） */
                }
              }}
            />
            <span>
              学习观察（默认关）：开启后允许把可观察候选列为待确认建议；下方单条「已禁用」是逐条静默，与本开关互不影响，禁用条目仍可管理但不再注入。
            </span>
          </label>
        </div>
      </SettingsCard>

      <SettingsCard title={t('memoryManage')}>
        <div className="space-y-3 px-3 py-4">
          <div className="flex flex-col gap-2 lg:flex-row">
            <AstryxInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('memorySearchPlaceholder')}
              icon={<Search className="h-4 w-4" strokeWidth={1.75} />}
              clearable
              onClear={() => setQuery('')}
              className="min-w-0 flex-1"
            />
            <AstryxSelect
              value={scope}
              onChange={(event) => setScope(event.target.value as typeof scope)}
              aria-label={t('memoryScope')}
              className="w-full lg:w-40"
              options={[
                { value: 'all', label: t('memoryAllScopes') },
                ...MEMORY_SCOPES.map((value) => ({ value, label: t(`memoryScope_${value}`) }))
              ]}
            />
            <AstryxSelect
              value={category}
              onChange={(event) => setCategory(event.target.value as typeof category)}
              aria-label={t('memoryCategory')}
              className="w-full lg:w-44"
              options={[
                { value: 'all', label: t('memoryAllCategories') },
                ...MEMORY_CATEGORIES.map((value) => ({ value, label: t(`memoryCategory_${value}`) }))
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12.5px] text-ds-muted">
              {t('memoryVisibleCount', { count: visibleRecords.length })}
            </p>
            <div className="flex items-center gap-2">
              <AstryxButton variant="secondary" size="sm" onClick={() => void refresh()} disabled={loading}>
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.75} />
                {t('memoryRefresh')}
              </AstryxButton>
              <AstryxButton
                size="sm"
                onClick={() => setDraft({
                  ...EMPTY_DRAFT,
                  scope: workspace ? 'workspace' : 'user'
                })}
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.9} />
                {t('memoryCreate')}
              </AstryxButton>
            </div>
          </div>
          {notice ? <InlineNoticeView notice={notice} /> : null}
          {conflictHint ? (
            <div className="space-y-2" data-memory-conflict-notice>
              <InlineNoticeView notice={{ tone: 'error', message: `已有新版本：${conflictHint.message}` }} />
              <div className="flex items-center gap-2">
                <AstryxButton variant="secondary" size="sm" onClick={() => void rereadForConflict()} disabled={loading}>
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.75} />
                  重读复核
                </AstryxButton>
                <span className="text-[12px] text-ds-muted">你的草稿已原样保留；确认覆盖前不会提交。</span>
              </div>
              {rereadTarget ? (
                <div className="rounded-xl border border-ds-border px-3 py-2" data-memory-reread-target>
                  <p className="text-[12px] font-medium text-ds-ink">
                    新版本（v{rereadTarget.revision ?? 0}，{new Date(rereadTarget.updatedAt).toLocaleString(i18n.language)}）：
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-6 text-ds-ink">{rereadTarget.content}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <AstryxButton
                      size="sm"
                      onClick={() => {
                        if (!rereadTarget) return
                        editRecord(rereadTarget)
                      }}
                    >
                      采用新版本覆盖草稿
                    </AstryxButton>
                    <AstryxButton variant="ghost" size="sm" onClick={() => setRereadTarget(null)}>
                      保留我的草稿
                    </AstryxButton>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="space-y-2 px-3 py-4">
          {loading && records.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-ds-muted">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('memoryLoading')}
            </div>
          ) : visibleRecords.length === 0 ? (
            <div className="rounded-xl border border-dashed border-ds-border px-4 py-10 text-center">
              <Database className="mx-auto h-6 w-6 text-ds-faint" strokeWidth={1.5} />
              <p className="mt-2 text-[13px] text-ds-muted">{t('memoryNoResults')}</p>
            </div>
          ) : visibleRecords.map((record) => (
            <article
              key={record.id}
              className="rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_40%,transparent)] px-4 py-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="whitespace-pre-wrap break-words text-[13.5px] leading-6 text-ds-ink">
                    {record.content}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-ds-faint">
                    <MemoryBadge>{t(`memoryCategory_${record.category}`)}</MemoryBadge>
                    <MemoryBadge>{t(`memoryScope_${record.scope}`)}</MemoryBadge>
                    <MemoryBadge>
                      {record.recallPolicy === 'always' ? t('memoryRecallAlways') : t('memoryRecallRelevant')}
                    </MemoryBadge>
                    {/* P15-W02：来源与版本随行展示（captureSource 原文案；revision 旧记录缺省按 0）。 */}
                    <span>{t(`memorySource_${record.captureSource}`)}</span>
                    <span className="font-mono" data-memory-revision>v{record.revision ?? 0}</span>
                    <span>{Math.round((record.confidence ?? 1) * 100)}%</span>
                    <span>{new Date(record.updatedAt).toLocaleString(i18n.language)}</span>
                    {record.sourceThreadId ? <span className="font-mono">{record.sourceThreadId}</span> : null}
                  </div>
                  {record.tags?.length ? (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {record.tags.map((tag) => (
                        <span key={tag} className="rounded-full bg-ds-subtle px-2 py-0.5 text-[10.5px] text-ds-muted">
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                  {tab === 'deleted' ? (
                    <>
                      <AstryxButton
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        title={t('memoryRestore')}
                        aria-label={t('memoryRestore')}
                        disabled={busyId === record.id}
                        onClick={() => void mutate(
                          record.id,
                          async () => {
                            const provider = getProvider()
                            if (!provider.updateMemory) throw new Error(t('memoryUnavailable'))
                            await provider.updateMemory(record.id, { restore: true, disabled: false, expectedRevision: Number(record.revision ?? 0) })
                          },
                          t('memoryRestored')
                        )}
                      >
                        <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
                      </AstryxButton>
                      <AstryxButton
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-red-600"
                        title={t('memoryDeletePermanent')}
                        aria-label={t('memoryDeletePermanent')}
                        onClick={() => setPurgeTarget(record)}
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                      </AstryxButton>
                    </>
                  ) : (
                    <>
                      <AstryxButton
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        title={t('memoryEdit')}
                        aria-label={t('memoryEdit')}
                        onClick={() => editRecord(record)}
                      >
                        <Edit3 className="h-4 w-4" strokeWidth={1.75} />
                      </AstryxButton>
                      <AstryxButton
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        title={record.disabledAt ? t('memoryEnable') : t('memoryDisable')}
                        aria-label={record.disabledAt ? t('memoryEnable') : t('memoryDisable')}
                        disabled={busyId === record.id}
                        onClick={() => void mutate(
                          record.id,
                          async () => {
                            const provider = getProvider()
                            if (!provider.updateMemory) throw new Error(t('memoryUnavailable'))
                            await provider.updateMemory(record.id, { disabled: !record.disabledAt, expectedRevision: Number(record.revision ?? 0) })
                          },
                          t(record.disabledAt ? 'memoryEnabled' : 'memoryDisabled')
                        )}
                      >
                        {record.disabledAt
                          ? <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
                          : <Ban className="h-4 w-4" strokeWidth={1.75} />}
                      </AstryxButton>
                      <AstryxButton
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        title={record.recallPolicy === 'always' ? t('memoryRecallRelevant') : t('memoryRecallAlways')}
                        aria-label={record.recallPolicy === 'always' ? t('memoryRecallRelevant') : t('memoryRecallAlways')}
                        disabled={busyId === record.id}
                        onClick={() => void mutate(
                          record.id,
                          async () => {
                            const provider = getProvider()
                            if (!provider.updateMemory) throw new Error(t('memoryUnavailable'))
                            await provider.updateMemory(record.id, {
                              recallPolicy: record.recallPolicy === 'always' ? 'relevant' : 'always',
                              expectedRevision: Number(record.revision ?? 0)
                            })
                          },
                          t('memoryUpdated')
                        )}
                      >
                        <Pin className="h-4 w-4" strokeWidth={1.75} />
                      </AstryxButton>
                      <AstryxButton
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-red-600"
                        title={t('memoryMoveToTrash')}
                        aria-label={t('memoryMoveToTrash')}
                        disabled={busyId === record.id}
                        onClick={() => void mutate(
                          record.id,
                          async () => {
                            const provider = getProvider()
                            if (!provider.deleteMemory) throw new Error(t('memoryUnavailable'))
                            await provider.deleteMemory(record.id, { expectedRevision: Number(record.revision ?? 0) })
                          },
                          t('memoryMovedToTrash')
                        )}
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                      </AstryxButton>
                    </>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      </SettingsCard>

      <AstryxDialog
        open={Boolean(draft)}
        onClose={() => setDraft(null)}
        title={t(draft?.id ? 'memoryEditTitle' : 'memoryCreateTitle')}
        description={t('memoryFormDesc')}
        footer={
          <>
            <AstryxButton variant="ghost" onClick={() => setDraft(null)}>{t('cancel')}</AstryxButton>
            <AstryxButton onClick={() => void saveDraft()} disabled={busyId !== null}>
              {busyId ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {t('save')}
            </AstryxButton>
          </>
        }
      >
        {draft ? (
          <div className="grid gap-4">
            <AstryxTextarea
              label={t('memoryContent')}
              value={draft.content}
              onChange={(event) => setDraft({ ...draft, content: event.target.value })}
              required
              maxLength={10_000}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <AstryxSelect
                label={t('memoryCategory')}
                value={draft.category}
                onChange={(event) => setDraft({
                  ...draft,
                  category: event.target.value as MemoryDraft['category']
                })}
                options={MEMORY_CATEGORIES.map((value) => ({
                  value,
                  label: t(`memoryCategory_${value}`)
                }))}
              />
              <AstryxSelect
                label={t('memoryScope')}
                value={draft.scope}
                onChange={(event) => setDraft({
                  ...draft,
                  scope: event.target.value as MemoryDraft['scope']
                })}
                options={MEMORY_SCOPES.map((value) => ({
                  value,
                  label: t(`memoryScope_${value}`),
                  disabled: value !== 'user' && !workspace
                }))}
              />
              <AstryxSelect
                label={t('memoryRecallPolicy')}
                value={draft.recallPolicy}
                onChange={(event) => setDraft({
                  ...draft,
                  recallPolicy: event.target.value as MemoryDraft['recallPolicy']
                })}
                options={[
                  { value: 'always', label: t('memoryRecallAlways') },
                  { value: 'relevant', label: t('memoryRecallRelevant') }
                ]}
              />
              <AstryxInput
                label={t('memoryConfidence')}
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={draft.confidence}
                onChange={(event) => setDraft({ ...draft, confidence: event.target.value })}
              />
            </div>
            <AstryxInput
              label={t('memoryTags')}
              value={draft.tags}
              onChange={(event) => setDraft({ ...draft, tags: event.target.value })}
              placeholder={t('memoryTagsPlaceholder')}
            />
            <p className="text-[12px] leading-5 text-ds-muted">{t('memorySecretWarning')}</p>
          </div>
        ) : null}
      </AstryxDialog>

      <AstryxDialog
        open={Boolean(purgeTarget)}
        onClose={() => setPurgeTarget(null)}
        title={t('memoryDeletePermanentTitle')}
        description={t('memoryDeletePermanentDesc')}
        className="max-w-[520px]"
        footer={
          <>
            <AstryxButton variant="ghost" onClick={() => setPurgeTarget(null)}>{t('cancel')}</AstryxButton>
            <AstryxButton
              variant="danger"
              disabled={busyId !== null}
              onClick={() => {
                if (!purgeTarget) return
                const target = purgeTarget
                setPurgeTarget(null)
                void mutate(
                  target.id,
                  async () => {
                    const provider = getProvider()
                    if (!provider.purgeMemory) throw new Error(t('memoryUnavailable'))
                    await provider.purgeMemory(target.id, { expectedRevision: Number(target.revision ?? 0) })
                  },
                  t('memoryDeletedPermanent')
                )
              }}
            >
              {t('memoryDeletePermanent')}
            </AstryxButton>
          </>
        }
      >
        <p className="whitespace-pre-wrap break-words rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_50%,transparent)] px-3 py-2 text-[13px] leading-5 text-ds-ink">
          {purgeTarget?.content}
        </p>
      </AstryxDialog>
    </div>
  )
}

function DraftPreferences(): ReactElement {
  const [project, setProject] = useState('')
  const [drafts, setDrafts] = useState(() => new Map<string, string>())
  const [cases, setCases] = useState<{id: string; title: string}[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    const provider = getProvider()
    if (provider.listDraftCases) void provider.listDraftCases().then(setCases, e => setError(readableError(e, '案件列表暂不可用')))
  }, [])
  return (
    <SettingsCard title="任务偏好">
      <div className="space-y-3 px-3 py-4">
        <p className="text-sm">仅「按偏好起草」使用。案件约定优先于个人约定，不影响普通聊天。</p>
        <AstryxSelect label="适用范围" value={project} onChange={event => setProject(event.target.value)}
          options={[{ value: '', label: '个人 · 所有案件' }, ...cases.map(row => ({ value: row.id, label: row.title + ' · ' + row.id }))]} />
        {error && <p role="alert">{error}</p>}
        <DraftPreferenceEditor key={project} project={project} draft={drafts.get(project)}
          remember={value => setDrafts(prev => {
            const next = new Map(prev)
            if (value === undefined) next.delete(project)
            else next.set(project, value)
            return next
          })} />
      </div>
    </SettingsCard>
  )
}

function DraftPreferenceEditor({ project, draft, remember }: {
  project: string
  draft?: string
  remember(value?: string): void
}): ReactElement {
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
      setRecord(current)
      setReady(true)
      if (!keepDraft) setContent(current?.content ?? '')
      setNotice(keepDraft ? '已重读，草稿保留。请对照最新版本再确认。' : '')
    } catch (error) {
      setReady(false)
      setNotice(readableError(error, '起草偏好读取失败'))
    } finally {
      setBusy(false)
    }
  }, [project])
  const [retained] = useState(draft !== undefined)
  useEffect(() => { void load(retained) }, [load, retained])
  const save = async (action: 'save' | 'toggle' | 'delete'): Promise<void> => {
    const provider = getProvider()
    const expectedRevision = record?.revision ?? 0
    setBusy(true)
    try {
      if (!provider.createMemory || !provider.updateMemory || !provider.deleteMemory) throw new Error('起草偏好暂不可用')
      let saved: CoreMemoryRecordJson
      if (!record) {
        saved = await provider.createMemory({ taskType: 'documentGenerate', confirmed: true, expectedRevision, content,
          scope: project ? 'project' : 'user', project: project || undefined, category: 'preference', recallPolicy: 'relevant' })
      } else if (action === 'delete') {
        saved = await provider.deleteMemory(record.id, {expectedRevision})
      } else {
        saved = await provider.updateMemory(record.id, { taskType: 'documentGenerate', expectedRevision,
          ...(action === 'toggle' ? {disabled: !record.disabledAt} : {content, confirmed: true as const, disabled: false}) })
      }
      setRecord(saved)
      if (action !== 'toggle') {
        setContent(saved.content)
        remember()
      }
      setNotice('已更新本机起草偏好')
    } catch (error) {
      if (runtimeErrorCode(error) === 'memory_revision_conflict') {
        setReady(false)
        setNotice('起草偏好版本冲突，草稿已保留。请重读后核对。')
      } else {
        setNotice(readableError(error, '起草偏好保存失败'))
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2">
      <p className="text-xs text-ds-muted">{record ? '版本 ' + record.revision + (record.deletedAt ? ' · 已删除' : record.disabledAt ? ' · 已停用' : ' · 使用中') : '无已保存约定'}</p>
      {record?.content && content !== record.content && <p className="whitespace-pre-wrap text-sm">已保存的内容　{record.content}</p>}
      <AstryxTextarea label="起草格式与风格" value={content} maxLength={1000} disabled={busy}
        onChange={event => { setContent(event.target.value); remember(event.target.value) }} placeholder="例如，使用中文小标题，分条列明履行期限。" />
      {notice && <p role="status">{notice}</p>}
      <div className="flex flex-wrap gap-2">
        <AstryxButton disabled={busy || !ready || !content.trim()} onClick={() => void save('save')}>确认保存并启用</AstryxButton>
        <AstryxButton disabled={busy} onClick={() => void load(true)}>重读并保留草稿</AstryxButton>
        {record && !record.deletedAt && <>
          <AstryxButton disabled={busy || !ready} onClick={() => void save('toggle')}>{record.disabledAt ? '启用' : '停用'}</AstryxButton>
          <AstryxButton disabled={busy || !ready} onClick={() => void save('delete')}>删除起草偏好</AstryxButton>
        </>}
      </div>
    </div>
  )
}

function MemoryBadge({ children }: { children: string }): ReactElement {
  return (
    <span className="inline-flex items-center rounded-full border border-ds-border-muted bg-ds-card px-2 py-0.5 font-medium text-ds-muted">
      {children}
    </span>
  )
}

export function memoryTab(record: CoreMemoryRecordJson): MemoryTab {
  if (record.deletedAt) return 'deleted'
  if (record.disabledAt) return 'disabled'
  return 'active'
}

export function filterMemoryRecords(
  records: CoreMemoryRecordJson[],
  filters: {
    tab: MemoryTab
    query: string
    scope: 'all' | CoreMemoryRecordJson['scope']
    category: 'all' | CoreMemoryRecordJson['category']
  }
): CoreMemoryRecordJson[] {
  const normalizedQuery = filters.query.normalize('NFKC').toLocaleLowerCase().trim()
  return records.filter((record) => {
    if (memoryTab(record) !== filters.tab) return false
    if (filters.scope !== 'all' && record.scope !== filters.scope) return false
    if (filters.category !== 'all' && record.category !== filters.category) return false
    if (!normalizedQuery) return true
    return `${record.content} ${(record.tags ?? []).join(' ')}`
      .normalize('NFKC')
      .toLocaleLowerCase()
      .includes(normalizedQuery)
  })
}

function readableError(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message
  return fallback
}
