import type { ReactElement } from 'react'
import { BookOpen, Clock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AstryxSegmentedControl } from '../astryx/AstryxSegmentedControl'
import { DocumentHistorySidebar } from './DocumentHistorySidebar'
import { DocumentTemplateLibrary } from './DocumentTemplateLibrary'
import { DocumentTemplateUploader } from './DocumentTemplateUploader'
import { useDocumentWriting } from './DocumentWritingContext'

export function DocumentWritingSidebarContent(): ReactElement {
  const { t } = useTranslation('common')
  const dw = useDocumentWriting()
  // #210：min-h 地板保证「全部应用」披露展开挤压侧栏时，模板库 tab+首行模板卡仍完整可点
  return (
    <div className="ds-no-drag flex min-h-[220px] flex-1 flex-col pt-0">
      <div className="flex items-center gap-2 px-1 pb-1">
        <AstryxSegmentedControl
          value={dw.leftTab} onChange={dw.setLeftTab}
          ariaLabel={`${t('documentWritingTemplateLibrary')} / ${t('documentWritingHistory')}`}
          items={[
            { value: 'templates', label: t('documentWritingTemplateLibrary'), icon: <BookOpen className="h-3.5 w-3.5" strokeWidth={1.75} /> },
            { value: 'history', label: t('documentWritingHistory'), icon: <Clock className="h-3.5 w-3.5" strokeWidth={1.75} /> }
          ]}
          className="flex min-w-0 flex-1 rounded-[8px] bg-[var(--ds-sidebar-field-bg)] p-1"
          buttonClassName="flex h-7 flex-1 items-center justify-center gap-1.5 rounded-[7px] text-[12px] font-medium"
          indicatorClassName="rounded-[7px] bg-ds-card shadow-sm"
          activeClassName="text-[var(--ds-ink)]" inactiveClassName="text-[var(--ds-muted)] hover:text-[var(--ds-ink)]"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        {dw.leftTab === 'templates' ? (
          <div className="flex h-full flex-col">
            <DocumentTemplateLibrary
              templates={dw.allTemplates} activeCategory={dw.activeCategory} activeTemplateId={dw.activeTemplateId}
              searchQuery={dw.searchQuery} onSelectTemplate={dw.handleSelectTemplate} onCategoryChange={dw.handleCategoryChange}
              onSearchQueryChange={dw.setSearchQuery} onUploadTemplate={() => dw.setUploaderOpen(true)}
              onDeleteUserTemplate={(id) => void dw.handleDeleteUserTemplate(id)}
              deletingTemplateId={dw.deletingTemplateId} loadingUserTemplates={dw.loadingTemplates}
            />
          </div>
        ) : (
          <DocumentHistorySidebar onRestore={dw.handleRestoreHistory} onRefreshSignal={dw.historyRefreshSignal} />
        )}
      </div>
      <DocumentTemplateUploader open={dw.uploaderOpen} onClose={() => dw.setUploaderOpen(false)} onUpload={dw.handleUpload} />
    </div>
  )
}
