import type { ReactElement } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Clock, FileText, Loader2, Search, Trash2 } from 'lucide-react'
import type { DocumentHistoryRecord, DocumentHistorySummary } from '../../../../shared/document-history'

type Props = { onRestore: (record: DocumentHistoryRecord) => void; onRefreshSignal?: number }

const CAT_KEYS: Record<string, string> = {
  litigation: 'documentWritingLitigation',
  'non-litigation': 'documentWritingNonLitigation',
  custom: 'documentWritingMyTemplates'
}

function formatTime(iso: string): string {
  try {
    const d = new Date(iso)
    const p = (n: number): string => String(n).padStart(2, '0')
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  } catch { return iso.slice(0, 16) }
}

function useDocumentHistory(onRestore: (r: DocumentHistoryRecord) => void, onRefreshSignal?: number) {
  const { t } = useTranslation('common')
  const [summaries, setSummaries] = useState<DocumentHistorySummary[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadingRecordId, setLoadingRecordId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const loadList = useCallback(async () => {
    setLoading(true); setError(null)
    try { setSummaries(await window.dsGui.listDocumentHistory()) }
    catch { setError(t('documentWritingHistoryLoadError')) } finally { setLoading(false) }
  }, [t])

  useEffect(() => { void loadList() }, [loadList, onRefreshSignal])

  const handleRestore = useCallback(async (summary: DocumentHistorySummary) => {
    setLoadingRecordId(summary.id)
    try {
      const record = await window.dsGui.getDocumentHistoryRecord(summary.id)
      if (record) onRestore(record); else setError(t('documentWritingHistoryRecordNotFound'))
    } catch { setError(t('documentWritingHistoryLoadError')) } finally { setLoadingRecordId(null) }
  }, [onRestore, t])

  const handleDelete = useCallback(async (id: string, e: React.MouseEvent) => {
    e.stopPropagation(); setDeletingId(id)
    try { await window.dsGui.deleteDocumentHistoryRecord(id); setSummaries((prev) => prev.filter((s) => s.id !== id)) }
    catch { setError(t('documentWritingHistoryDeleteError')) } finally { setDeletingId(null) }
  }, [t])

  return { t, summaries, loading, error, loadingRecordId, deletingId, handleRestore, handleDelete }
}

function HistoryRow({ s, loadingRecordId, deletingId, onRestore, onDelete, t }: {
  s: DocumentHistorySummary; loadingRecordId: string | null; deletingId: string | null
  onRestore: () => void; onDelete: (e: React.MouseEvent) => void; t: (k: string, opts?: Record<string, unknown>) => string
}): ReactElement {
  return (
    <button
      type="button" data-sidebar-hover-target onClick={onRestore} disabled={loadingRecordId === s.id || deletingId === s.id}
      className="group relative flex w-full items-start gap-3 rounded-[12px] px-3 py-2.5 text-left transition hover:bg-[color-mix(in_srgb,var(--ds-sidebar-field-focus)_56%,transparent)] disabled:opacity-60 dark:hover:bg-white/[0.055]"
    >
      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ds-accent)]" strokeWidth={1.75} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium text-[var(--ds-ink)]">{s.templateName}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ds-faint)]">
          <span>{CAT_KEYS[s.templateCategory] ? t(CAT_KEYS[s.templateCategory]) : s.templateCategory}</span>
          {s.materialCount > 0 ? <span>{t('documentWritingHistoryMaterialCount', { count: s.materialCount })}</span> : null}
          {s.hasInstructions ? <span>{t('documentWritingHistoryHasInstructions')}</span> : null}
          <span className="ml-auto">{formatTime(s.createdAt)}</span>
        </div>
      </div>
      {loadingRecordId === s.id ? (
        <Loader2 className="mt-0.5 h-3.5 w-3.5 animate-spin text-[var(--ds-faint)]" />
      ) : (
        <button
          type="button" onClick={onDelete} disabled={deletingId === s.id}
          aria-label={t('delete', { defaultValue: '删除历史记录' })} title={t('delete', { defaultValue: '删除历史记录' })}
          className="absolute right-1.5 top-2 rounded-[4px] p-0.5 text-[var(--ds-faint)] opacity-0 hover:text-red-500 group-hover:opacity-100 focus:opacity-100"
        >
          {deletingId === s.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
        </button>
      )}
    </button>
  )
}

export function DocumentHistorySidebar({ onRestore, onRefreshSignal }: Props): ReactElement {
  const { t, summaries, loading, error, loadingRecordId, deletingId, handleRestore, handleDelete } = useDocumentHistory(onRestore, onRefreshSignal)
  const [searchQuery, setSearchQuery] = useState('')
  const filtered = searchQuery ? summaries.filter((s) => s.templateName.toLowerCase().includes(searchQuery.toLowerCase())) : summaries

  return (
    <div className="flex h-full flex-col">
      <div className="ds-no-drag shrink-0 px-4 pb-3 pt-4">
        <div className="flex items-center gap-2">
          <Clock className="h-5 w-5 text-[var(--ds-accent)]" strokeWidth={1.75} />
          <h2 className="text-[15px] font-semibold text-[var(--ds-ink)]">{t('documentWritingHistory')}</h2>
          {!loading ? <span className="ml-auto text-[12px] text-[var(--ds-faint)]">{t('documentWritingHistoryCount', { count: summaries.length })}</span> : null}
        </div>
      </div>
      <div className="ds-no-drag shrink-0 px-4 pb-3">
        <div className="relative">
          <input type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder={t('documentWritingHistorySearchPlaceholder')} className="w-full rounded-[8px] border border-[var(--ds-sidebar-row-ring)] bg-[var(--ds-sidebar-field-bg)] px-3 py-1.5 pl-9 text-[13px] text-[var(--ds-ink)] placeholder-[var(--ds-faint)] outline-none transition focus:border-[var(--ds-accent)] focus:ring-1 focus:ring-[var(--ds-accent)]" />
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ds-faint)]" />
          {searchQuery ? (
            <button type="button" onClick={() => setSearchQuery('')} aria-label="清除搜索" title="清除搜索" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-[4px] p-0.5 text-[var(--ds-faint)] hover:text-[var(--ds-ink)]">
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M18 6L6 18M6 6l12 12" /></svg>
            </button>
          ) : null}
        </div>
      </div>
      {error ? <div role="alert" className="mx-4 mb-2 flex items-start gap-2 rounded-[6px] border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-600 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>{error}</span></div> : null}
      <div className="flex-1 overflow-y-auto px-4 pb-4">
        {loading ? (
          <div className="mt-8 flex flex-col items-center gap-2 text-center"><Loader2 className="h-6 w-6 animate-spin text-[var(--ds-faint)]" /><p className="text-[13px] text-[var(--ds-faint)]">{t('loading')}</p></div>
        ) : filtered.length === 0 ? (
          <div className="mt-8 flex flex-col items-center gap-2 text-center"><FileText className="h-8 w-8 text-[var(--ds-faint)]" strokeWidth={1.5} /><p className="text-[13px] text-[var(--ds-faint)]">{searchQuery ? t('documentWritingHistoryNoSearchResults') : t('documentWritingHistoryEmpty')}</p></div>
        ) : (
          <div className="space-y-1">
            {filtered.map((s) => <HistoryRow key={s.id} s={s} loadingRecordId={loadingRecordId} deletingId={deletingId} onRestore={() => void handleRestore(s)} onDelete={(e) => void handleDelete(s.id, e)} t={t} />)}
          </div>
        )}
      </div>
    </div>
  )
}
