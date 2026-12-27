import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { FilePenLine, FileText, Loader2, Scale, ScrollText, Trash2, Upload, User } from 'lucide-react'
import type { LegalTemplate, TemplateCategory } from './legal-templates'
import { AstryxSegmentedControl } from '../astryx/AstryxSegmentedControl'

type Props = {
  templates: LegalTemplate[]; activeCategory: TemplateCategory | 'all'; activeTemplateId: string | null
  searchQuery: string; onSelectTemplate: (template: LegalTemplate) => void; onCategoryChange: (c: TemplateCategory | 'all') => void
  onSearchQueryChange: (query: string) => void; onUploadTemplate?: () => void
  onDeleteUserTemplate?: (templateId: string) => void; deletingTemplateId?: string | null; loadingUserTemplates?: boolean
}

const categoryIcons: Record<string, ReactElement> = {
  litigation: <Scale className="h-4 w-4" strokeWidth={1.75} />,
  'non-litigation': <ScrollText className="h-4 w-4" strokeWidth={1.75} />,
  custom: <FilePenLine className="h-4 w-4" strokeWidth={1.75} />
}

function TemplateCard({ tmpl, active, deleting, onSelect, onDelete, deleteLabel }: {
  tmpl: LegalTemplate; active: boolean; deleting: boolean; onSelect: () => void; onDelete?: () => void; deleteLabel: string
}): ReactElement {
  const isCustom = tmpl.category === 'custom' || '_isCustom' in tmpl
  return (
    <div className="group relative min-w-0">
      <button
        type="button" data-control-active={active ? 'true' : undefined} onClick={onSelect} title={tmpl.name}
        className={`ds-no-drag flex min-h-[84px] w-full flex-col items-start justify-between rounded-[14px] px-3 py-3 text-left transition duration-150 ${
          active
            ? 'bg-[var(--ds-sidebar-field-focus)] shadow-[0_8px_22px_rgba(65,83,112,0.08),inset_0_0_0_1px_color-mix(in_srgb,var(--ds-accent)_24%,var(--ds-sidebar-row-ring)),inset_0_1px_0_rgba(255,255,255,0.82)] dark:bg-white/[0.09] dark:shadow-[0_10px_24px_rgba(0,0,0,0.16),inset_0_0_0_1px_rgba(10,132,255,0.22)]'
            : 'bg-[color-mix(in_srgb,var(--ds-sidebar-field-bg)_60%,transparent)] shadow-[inset_0_0_0_1px_var(--ds-sidebar-row-ring)] hover:-translate-y-0.5 hover:bg-[var(--ds-sidebar-field-focus)] hover:shadow-[0_8px_20px_rgba(65,83,112,0.07),inset_0_0_0_1px_var(--ds-sidebar-row-ring)] dark:hover:bg-white/[0.07]'
        }`}
      >
        <span className={`flex h-8 w-8 items-center justify-center rounded-[10px] ${active ? 'bg-[var(--ds-accent-soft)] text-[var(--ds-accent)]' : 'bg-[var(--ds-sidebar-field-focus)] text-[var(--ds-muted)]'}`}>
          {categoryIcons[tmpl.category] ?? <FileText className="h-4 w-4" strokeWidth={1.75} />}
        </span>
        <span className="mt-2 line-clamp-2 text-[12.5px] font-medium leading-[1.35] text-[var(--ds-ink)]">{tmpl.name}</span>
        {isCustom ? <span className="mt-1 inline-flex items-center gap-1 text-[9.5px] text-[var(--ds-accent)]"><User className="h-2.5 w-2.5" strokeWidth={2.2} />自定义</span> : null}
      </button>
      {isCustom && onDelete ? (
        <button
          type="button" data-control-hover-preserve onClick={(e) => { e.stopPropagation(); onDelete() }} disabled={deleting}
          className="absolute right-2 top-2 rounded-[7px] p-1 text-[var(--ds-faint)] opacity-0 transition hover:bg-red-50 hover:text-red-500 group-hover:opacity-100 focus:opacity-100 dark:hover:bg-red-900/20"
          aria-label={deleteLabel} title={deleteLabel}
        >
          {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
        </button>
      ) : null}
    </div>
  )
}

function TemplateSearchBar({ searchQuery, onSearchQueryChange, onUploadTemplate, placeholder, uploadLabel }: {
  searchQuery: string; onSearchQueryChange: (q: string) => void; onUploadTemplate?: () => void; placeholder: string; uploadLabel: string
}): ReactElement {
  return (
    <div className="ds-no-drag shrink-0 px-4 pb-1.5 pt-1">
      <div className="flex min-w-0 items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <input type="text" value={searchQuery} onChange={(e) => onSearchQueryChange(e.target.value)} placeholder={placeholder} className="h-8 w-full rounded-[8px] border border-[var(--ds-sidebar-row-ring)] bg-[var(--ds-sidebar-field-bg)] px-3 pl-8 text-[12.5px] text-[var(--ds-ink)] placeholder-[var(--ds-faint)] outline-none transition focus:border-[var(--ds-accent)] focus:ring-1 focus:ring-[var(--ds-accent)]" />
          <FileText className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ds-faint)]" strokeWidth={1.75} />
          {searchQuery ? (
            <button type="button" onClick={() => onSearchQueryChange('')} aria-label="清除搜索" title="清除搜索" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-[4px] p-0.5 text-[var(--ds-faint)] hover:text-[var(--ds-ink)]">
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M18 6L6 18M6 6l12 12" /></svg>
            </button>
          ) : null}
        </div>
        {onUploadTemplate ? (
          <button type="button" onClick={onUploadTemplate} aria-label={uploadLabel} title={uploadLabel} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--ds-sidebar-row-ring)] bg-[var(--ds-sidebar-field-bg)] text-[var(--ds-muted)] transition hover:bg-[var(--ds-sidebar-field-focus)] hover:text-[var(--ds-ink)]">
            <Upload className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
        ) : null}
      </div>
    </div>
  )
}

export function DocumentTemplateLibrary({
  templates, activeCategory, activeTemplateId, searchQuery, onSelectTemplate, onCategoryChange,
  onSearchQueryChange, onUploadTemplate, onDeleteUserTemplate, deletingTemplateId, loadingUserTemplates
}: Props): ReactElement {
  const { t } = useTranslation('common')
  const filteredTemplates = templates.filter((tmpl) => (activeCategory === 'all' || tmpl.category === activeCategory) && (!searchQuery || tmpl.name.toLowerCase().includes(searchQuery.toLowerCase())))

  return (
    <div className="flex h-full flex-col">
      <TemplateSearchBar searchQuery={searchQuery} onSearchQueryChange={onSearchQueryChange} onUploadTemplate={onUploadTemplate} placeholder={t('documentWritingSearchPlaceholder')} uploadLabel={t('documentWritingUploadTemplate')} />
      <div className="ds-no-drag shrink-0 px-4 pb-1.5">
        <AstryxSegmentedControl
          value={activeCategory} onChange={onCategoryChange} ariaLabel={t('documentWritingTemplateLibrary')}
          items={[
            { value: 'all', label: t('documentWritingAll') },
            { value: 'litigation', label: t('documentWritingLitigationTab') },
            { value: 'non-litigation', label: t('documentWritingNonLitigationTab') },
            { value: 'custom', label: t('documentWritingMyTemplatesTab') }
          ]}
          className="grid grid-cols-4 gap-0.5 rounded-[8px] border border-[var(--ds-sidebar-row-ring)] bg-[color-mix(in_srgb,var(--ds-sidebar-field-bg)_84%,transparent)] p-0.5"
          buttonClassName="group inline-flex h-6 w-full items-center justify-center whitespace-nowrap rounded-[6px] px-1 text-[11px] font-medium"
          indicatorClassName="rounded-[6px] bg-[var(--ds-sidebar-field-focus)] shadow-[inset_0_0_0_1px_var(--ds-sidebar-row-ring)]"
          activeClassName="text-[#182230] dark:text-white" inactiveClassName="text-[#5c6675] hover:text-[#1f2733] dark:text-white/58 dark:hover:text-white/88"
        />
      </div>
      <div className="flex-1 overflow-y-auto px-4 pb-4">
        {loadingUserTemplates && activeCategory === 'custom' ? (
          <div className="mt-8 flex flex-col items-center gap-2 text-center"><Loader2 className="h-6 w-6 animate-spin text-[var(--ds-faint)]" /><p className="text-[13px] text-[var(--ds-faint)]">加载中...</p></div>
        ) : filteredTemplates.length === 0 ? (
          <div className="mt-8 flex flex-col items-center gap-2 text-center"><FileText className="h-8 w-8 text-[var(--ds-faint)]" strokeWidth={1.5} /><p className="text-[13px] text-[var(--ds-faint)]">{searchQuery ? t('documentWritingNoSearchResults') : activeCategory === 'custom' ? t('documentWritingMyTemplatesEmpty') : t('documentWritingNoTemplates')}</p></div>
        ) : (
          <div data-control-hover-root className="grid grid-cols-2 gap-2">
            {filteredTemplates.map((tmpl) => (
              <TemplateCard key={tmpl.id} tmpl={tmpl} active={activeTemplateId === tmpl.id} deleting={deletingTemplateId === tmpl.id} onSelect={() => onSelectTemplate(tmpl)} onDelete={onDeleteUserTemplate ? () => onDeleteUserTemplate(tmpl.id) : undefined} deleteLabel={t('documentWritingDeleteTemplate')} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
