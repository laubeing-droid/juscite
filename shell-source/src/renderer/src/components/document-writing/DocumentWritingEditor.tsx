import type { ReactElement } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, FilePenLine, Plus } from 'lucide-react'
import { DOCUMENT_SUBJECT_FIELD_ID } from '../../../../shared/user-templates'
import { COPY_RESET_MS } from '../../lib/ui-constants'
import { extractSelectedMarkdownFragment, renderWriteRichText } from '../../write/rich-text'
import type { LegalTemplate } from './legal-templates'
import { MarkdownEditorDialog } from '../MarkdownEditorDialog'
import type { UploadedMaterial } from './document-writing-runner'
import { DocumentAssistantAside, DocumentFieldsSection, DocumentMaterialsSection, DocumentPreviewView } from './document-writing-editor-sections'
import '../../styles/document-writing.css'

type Props = {
  template: LegalTemplate | null; fieldValues: Record<string, string>; generatedContent: string | null; generating: boolean; error: string | null
  onFieldChange: (fieldId: string, value: string) => void; onGeneratedContentChange: (content: string) => void
  onGenerate: () => void; onNewDocument: () => void; uploadedMaterials?: UploadedMaterial[]
  onAddMaterial?: (file: File) => void; onRemoveMaterial?: (index: number) => void; onUpdateInstruction?: (text: string) => void; instruction?: string
}

const MAX_FIELDS_VISIBLE = 15

export function canGenerateDocument(options: { hasMaterial: boolean; hasPastedText: boolean; hasAnyFieldFilled: boolean }): boolean {
  return options.hasMaterial || options.hasPastedText || options.hasAnyFieldFilled
}

function collectSelectedPreviewIndexes(preview: HTMLDivElement, selection: Selection): number[] {
  if (selection.rangeCount === 0 || selection.isCollapsed) return []
  const ranges = Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i))
  return Array.from(preview.children).map((el, idx) => (ranges.some((r) => r.intersectsNode(el)) ? idx : -1)).filter((i) => i >= 0)
}

function useRichCopySelection(generatedContent: string | null, previewRef: React.RefObject<HTMLDivElement | null>) {
  const { t } = useTranslation('common')
  const [richCopying, setRichCopying] = useState(false)
  const [richCopyNotice, setRichCopyNotice] = useState<{ tone: 'success' | 'error' | 'info'; message: string } | null>(null)
  const resetRef = useRef<number | null>(null)

  const showNotice = useCallback((notice: { tone: 'success' | 'error' | 'info'; message: string }): void => {
    if (resetRef.current !== null) window.clearTimeout(resetRef.current)
    setRichCopyNotice(notice)
    const duration = notice.tone === 'error' ? 6000 : notice.tone === 'info' ? 5000 : COPY_RESET_MS
    resetRef.current = window.setTimeout(() => { resetRef.current = null; setRichCopyNotice(null) }, duration)
  }, [])

  useEffect(() => () => { if (resetRef.current !== null) window.clearTimeout(resetRef.current) }, [])

  const handleCopyRichText = useCallback(async (): Promise<void> => {
    if (!generatedContent || richCopying) return
    if (typeof window.dsGui?.copyWriteDocumentAsRichText !== 'function') { showNotice({ tone: 'error', message: t('writeCopyRichTextUnavailable') }); return }
    const preview = previewRef.current, selection = window.getSelection()
    if (!preview || !selection) return
    const selectedIndexes = collectSelectedPreviewIndexes(preview, selection)
    if (selectedIndexes.length === 0) { showNotice({ tone: 'info', message: t('writeCopyRichTextSelectFirst') }); return }
    const extracted = extractSelectedMarkdownFragment({ markdown: generatedContent, renderedTexts: Array.from(preview.children).map((el) => el.textContent ?? ''), selectedRenderedIndexes: selectedIndexes })
    if (!extracted.ok) { showNotice({ tone: 'error', message: extracted.reason === 'align-failed' ? t('writeCopyRichTextSelectionMismatch') : t('writeCopyRichTextSelectFirst') }); return }
    setRichCopying(true)
    try {
      const result = await window.dsGui.copyWriteDocumentAsRichText(renderWriteRichText(extracted.fragment))
      if (!result.ok) throw new Error(result.message)
      showNotice({ tone: 'success', message: t('writeCopyRichTextSuccess') })
    } catch (e) {
      showNotice({ tone: 'error', message: t('writeCopyRichTextFailed', { message: e instanceof Error ? e.message : String(e) }) })
    } finally { setRichCopying(false) }
  }, [generatedContent, previewRef, richCopying, showNotice, t])

  return { richCopying, richCopyNotice, handleCopyRichText }
}

function DocumentWritingEmptyState(): ReactElement {
  const { t } = useTranslation('common')
  return (
    <div className="document-writing-canvas flex h-full items-center justify-center px-8">
      <div className="document-writing-empty max-w-md text-center">
        <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-[18px] bg-[var(--ds-accent-soft)] text-[var(--ds-accent)]"><FilePenLine className="h-6 w-6" strokeWidth={1.65} /></span>
        <p className="text-[16px] font-semibold text-[var(--ds-ink)]">{t('documentWritingSelectTemplate')}</p>
        <p className="mt-1.5 text-[13px] leading-5 text-[var(--ds-faint)]">{t('documentWritingSelectTemplateHint')}</p>
      </div>
    </div>
  )
}

export function DocumentWritingEditor({
  template, fieldValues, generatedContent, generating, error, onFieldChange, onGeneratedContentChange,
  onGenerate, onNewDocument, uploadedMaterials = [], onAddMaterial, onRemoveMaterial, onUpdateInstruction, instruction = ''
}: Props): ReactElement {
  const { t } = useTranslation('common')
  const previewRef = useRef<HTMLDivElement>(null)
  const [showAllFields, setShowAllFields] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const richCopy = useRichCopySelection(generatedContent, previewRef)
  const hasLoadedMaterials = useMemo(() => uploadedMaterials.some((m) => m.loaded && m.content.trim()), [uploadedMaterials])
  const hasPastedText = instruction.trim().length > 0
  const visibleFields = useMemo(() => (!template ? [] : showAllFields || template.fields.length <= MAX_FIELDS_VISIBLE ? template.fields : template.fields.slice(0, MAX_FIELDS_VISIBLE)), [template, showAllFields])
  const completedFieldCount = useMemo(() => (template?.fields.filter((f) => fieldValues[f.id]?.trim()).length ?? 0) + (fieldValues[DOCUMENT_SUBJECT_FIELD_ID]?.trim() ? 1 : 0), [fieldValues, template])
  const displayedFieldCount = (template?.fields.length ?? 0) + 1
  const canGenerate = canGenerateDocument({ hasMaterial: hasLoadedMaterials, hasPastedText, hasAnyFieldFilled: completedFieldCount > 0 })

  if (!template) return <DocumentWritingEmptyState />

  return (
    <div className="document-writing-canvas flex h-full flex-col">
      <header className="document-writing-header ds-no-drag shrink-0 px-7 py-4">
        <div className="flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-[var(--ds-accent-soft)] text-[var(--ds-accent)]"><FilePenLine className="h-[19px] w-[19px]" strokeWidth={1.75} /></span>
            <div className="min-w-0">
              <h2 className="truncate text-[17px] font-semibold tracking-[-0.01em] text-[var(--ds-ink)]">{template.name}</h2>
              <div className="mt-1 flex items-center gap-2 text-[11.5px] text-[var(--ds-faint)]">
                <span>{template.fields.length} 项信息</span><span aria-hidden="true">·</span>
                <span>{uploadedMaterials.length > 0 ? `${uploadedMaterials.length} 份材料` : '尚未添加材料'}</span>
              </div>
            </div>
          </div>
          <button type="button" onClick={onNewDocument} className="document-writing-secondary-button ml-4 shrink-0"><Plus className="h-3.5 w-3.5" strokeWidth={2} />{t('documentWritingNew')}</button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {generatedContent ? (
          <DocumentPreviewView
            generatedContent={generatedContent} previewRef={previewRef} richCopying={richCopy.richCopying} richCopyNotice={richCopy.richCopyNotice}
            onCopyRichText={() => void richCopy.handleCopyRichText()} onEditDocument={() => setEditorOpen(true)} onResetFields={() => onFieldChange('__reset__', '')}
          />
        ) : (
          <div className="document-writing-layout mx-auto w-full max-w-[1280px] p-6">
            <main className="min-w-0 space-y-5">
              {error ? <div className="flex items-start gap-2 rounded-[14px] border border-red-200/80 bg-red-50/90 px-4 py-3 text-[13px] text-red-700 shadow-sm dark:border-red-800 dark:bg-red-900/20 dark:text-red-400"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.9} /><span>{error}</span></div> : null}
              {onAddMaterial ? <DocumentMaterialsSection uploadedMaterials={uploadedMaterials} instruction={instruction} onAddMaterial={onAddMaterial} onRemoveMaterial={onRemoveMaterial} onUpdateInstruction={onUpdateInstruction} /> : null}
              <DocumentFieldsSection visibleFields={visibleFields} hiddenFieldCount={template.fields.length - visibleFields.length} showAllFields={showAllFields} onShowAll={() => setShowAllFields(true)} fieldValues={fieldValues} completedFieldCount={completedFieldCount} displayedFieldCount={displayedFieldCount} onFieldChange={onFieldChange} />
            </main>
            <DocumentAssistantAside uploadedCount={uploadedMaterials.length} completedFieldCount={completedFieldCount} displayedFieldCount={displayedFieldCount} canGenerate={canGenerate} hasMaterialsOrText={hasLoadedMaterials || hasPastedText} generating={generating} onGenerate={onGenerate} />
          </div>
        )}
      </div>
      {editorOpen && generatedContent ? (
        <MarkdownEditorDialog initialMarkdown={generatedContent} keyPrefix="documentWritingEdit" titleId="document-writing-editor-title" onClose={() => setEditorOpen(false)} onSave={(md) => { onGeneratedContentChange(md); setEditorOpen(false) }} />
      ) : null}
    </div>
  )
}
