import type { ChangeEvent, ReactElement, RefObject } from 'react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { AlertCircle, Check, ChevronDown, CircleCheck, Copy, FilePenLine, FileText, FileUp, Loader2, Plus, WandSparkles, X } from 'lucide-react'
import { DOCUMENT_SUBJECT_FIELD_ID } from '../../../../shared/user-templates'
import { ThinkingOrbStatus } from '../chat/ThinkingOrbStatus'
import type { LegalTemplate, LegalTemplateField } from './legal-templates'
import type { UploadedMaterial } from './document-writing-runner'

export const MATERIAL_DOCUMENT_SUBJECT_FIELD: LegalTemplateField = {
  id: DOCUMENT_SUBJECT_FIELD_ID, label: '文书涉及主体（我方/委托方）', type: 'text',
  placeholder: '请输入本次代表的当事人，例如：被告某某公司', required: true
}

export function FieldInput({ field, value, onChange }: { field: LegalTemplateField; value: string; onChange: (v: string) => void }): ReactElement {
  const cls = `document-writing-control ${value.trim() ? 'document-writing-control-filled' : 'document-writing-control-preset'} w-full border-0 bg-transparent px-3.5 text-[13px] outline-none`
  if (field.type === 'textarea') {
    return <div className="document-writing-control-shell min-h-[88px]"><textarea value={value} onChange={(e: ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)} placeholder={field.placeholder} rows={3} className={`${cls} min-h-[86px] resize-none py-3`} /></div>
  }
  if (field.type === 'select' && field.options) {
    return (
      <div className="document-writing-control-shell">
        <select value={value} onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange(e.target.value)} className={`${cls} h-11 appearance-none pr-10`}>
          <option value="">{field.placeholder || ''}</option>
          {field.options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
        </select>
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ds-faint)]" strokeWidth={1.8} />
      </div>
    )
  }
  return (
    <div className="document-writing-control-shell">
      <input type={field.type === 'date' ? 'date' : 'text'} value={value} onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)} placeholder={field.type === 'date' ? undefined : field.placeholder} className={`${cls} h-11`} />
    </div>
  )
}

export function DocumentPreviewView({
  generatedContent, previewRef, richCopying, richCopyNotice, onCopyRichText, onEditDocument, onResetFields
}: {
  generatedContent: string; previewRef: RefObject<HTMLDivElement | null>; richCopying: boolean
  richCopyNotice: { tone: 'success' | 'error' | 'info'; message: string } | null
  onCopyRichText: () => void; onEditDocument: () => void; onResetFields: () => void
}): ReactElement {
  const { t } = useTranslation('common')
  const noticeCls = richCopyNotice?.tone === 'error'
    ? 'bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-400'
    : richCopyNotice?.tone === 'info' ? 'bg-sky-50 text-sky-700 dark:bg-sky-900/20 dark:text-sky-300'
      : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300'
  return (
    <div className="mx-auto grid w-full max-w-[1280px] grid-cols-[minmax(0,1fr)_280px] gap-5 p-6 max-[980px]:grid-cols-1">
      <section className="document-writing-card min-w-0 px-7 py-6">
        <div className="mb-3 flex items-center gap-2">
          <CircleCheck className="h-[18px] w-[18px] text-[var(--ds-success)]" strokeWidth={1.9} />
          <h3 className="text-[14px] font-semibold text-[var(--ds-ink)]">文书预览</h3>
          <button
            type="button" data-g6-rich-copy="true" disabled={richCopying} onMouseDown={(e) => e.preventDefault()} onClick={onCopyRichText}
            title={t('writeCopyRichText')} aria-label={t('writeCopyRichText')}
            className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-[8px] border border-[var(--ds-border)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--ds-faint)] transition hover:bg-[var(--ds-sidebar-field-bg)] hover:text-[var(--ds-ink)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {richCopying ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.9} /> : richCopyNotice?.tone === 'success' ? <Check className="h-3.5 w-3.5 text-[var(--ds-success)]" strokeWidth={2} /> : <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />}
            <span>{t('writeCopyRichText')}</span>
          </button>
        </div>
        {richCopyNotice ? <div className={`mb-4 rounded-[10px] px-3 py-2 text-[11px] leading-[1.5] ${noticeCls}`}>{richCopyNotice.message}</div> : null}
        <div ref={previewRef} className="legal-document-preview ds-markdown ds-chat-answer max-w-none text-[13px] text-[var(--ds-ink)]">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{generatedContent}</ReactMarkdown>
        </div>
        <div className="mt-6 flex items-start gap-2 rounded-[12px] bg-[var(--ds-sidebar-field-bg)] px-4 py-3 text-[12px] leading-5 text-[var(--ds-faint)]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
          以上由 AI 生成，请仔细核对后使用。建议经执业律师审核并修改后正式提交。
        </div>
      </section>
      <aside className="min-w-0">
        <div data-control-hover-root className="document-writing-card document-writing-assistant-card sticky top-6 p-4">
          <div className="mb-4 flex items-center gap-3 px-1">
            <span className="document-writing-ai-icon"><WandSparkles className="h-[18px] w-[18px]" strokeWidth={1.9} /></span>
            <div><h3 className="text-[14px] font-semibold text-[var(--ds-ink)]">AI 文书助手</h3><p className="mt-0.5 text-[11.5px] text-[var(--ds-faint)]">已完成本次生成</p></div>
          </div>
          <button type="button" onClick={onEditDocument} className="document-writing-secondary-button mb-2 w-full justify-center"><FilePenLine className="h-4 w-4" strokeWidth={1.9} />{t('documentWritingEditDocument')}</button>
          <button type="button" onClick={onResetFields} className="document-writing-secondary-button w-full justify-center">{t('documentWritingEditFields')}</button>
        </div>
      </aside>
    </div>
  )
}

export function DocumentMaterialsSection({ uploadedMaterials, instruction, onAddMaterial, onRemoveMaterial, onUpdateInstruction }: {
  uploadedMaterials: UploadedMaterial[]; instruction: string
  onAddMaterial: (file: File) => void; onRemoveMaterial?: (idx: number) => void; onUpdateInstruction?: (text: string) => void
}): ReactElement {
  const fileInputRef = useRef<HTMLInputElement>(null)
  return (
    <section className="document-writing-card document-writing-material-card p-5">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-[var(--ds-accent-soft)] text-[var(--ds-accent)]"><FileUp className="h-[18px] w-[18px]" strokeWidth={1.8} /></span>
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--ds-ink)]">上传材料 / 粘贴案情</h3>
            <p className="mt-0.5 text-[11.5px] leading-4 text-[var(--ds-faint)]">二选一即可，也可并用；AI 会从这些内容中自动提取事实并撰写文书</p>
          </div>
        </div>
        {uploadedMaterials.length > 0 ? <span className="document-writing-status-pill"><Check className="h-3 w-3" strokeWidth={2.2} />{uploadedMaterials.length} 份已添加</span> : null}
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {uploadedMaterials.map((mat, idx) => (
          <div key={mat.id} className="document-writing-material-item">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-[var(--ds-sidebar-field-bg)] text-[var(--ds-accent)]"><FileText className="h-4 w-4" strokeWidth={1.7} /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] font-medium text-[var(--ds-ink)]">{mat.name}</span>
              <span className={`mt-0.5 block text-[10.5px] ${mat.error ? 'text-red-500' : mat.loaded ? 'text-[var(--ds-success)]' : 'text-[var(--ds-faint)]'}`}>
                {mat.error ? '读取失败' : mat.loaded ? '已读取，可用于生成' : '正在读取'}
              </span>
            </span>
            {!mat.loaded && !mat.error ? <ThinkingOrbStatus state="searching" size={20} /> : null}
            {onRemoveMaterial ? <button type="button" aria-label={`移除 ${mat.name}`} onClick={() => onRemoveMaterial(idx)} className="rounded-[7px] p-1 text-[var(--ds-faint)] transition hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-900/20"><X className="h-3.5 w-3.5" strokeWidth={1.8} /></button> : null}
          </div>
        ))}
        <button type="button" onClick={() => fileInputRef.current?.click()} className={`document-writing-upload-button ${uploadedMaterials.length === 0 ? 'sm:col-span-2' : ''}`}>
          <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[var(--ds-accent-soft)] text-[var(--ds-accent)]"><Plus className="h-4 w-4" strokeWidth={2} /></span>
          <span className="text-left"><span className="block text-[12.5px] font-medium text-[var(--ds-ink)]">添加参考文件</span><span className="mt-0.5 block text-[10.5px] text-[var(--ds-faint)]">PDF、Word 或文本文件</span></span>
        </button>
        <input ref={fileInputRef} type="file" accept=".docx,.pdf,.txt,.md,.markdown" onChange={(e) => { const f = e.target.files?.[0]; if (f) onAddMaterial(f); e.target.value = '' }} className="hidden" />
      </div>
      {onUpdateInstruction ? (
        <div className="mt-4">
          <label className="mb-1.5 block text-[12px] font-medium text-[var(--ds-ink)]">粘贴/输入案情文字<span className="ml-1 font-normal text-[var(--ds-faint)]">（可选）</span></label>
          <div className="document-writing-control-shell min-h-[96px]">
            <textarea value={instruction} onChange={(e) => onUpdateInstruction(e.target.value)} placeholder="可直接粘贴案情描述、争议焦点或需要 AI 参考的文字……" rows={3} maxLength={5000} className="document-writing-control min-h-[94px] w-full resize-none border-0 bg-transparent px-3.5 py-3 text-[13px] text-[var(--ds-ink)] placeholder-[var(--ds-faint)] outline-none" />
          </div>
          <p className="mt-1.5 text-[10.5px] leading-4 text-[var(--ds-faint)]">与上传材料择一即可，也可并用；AI 会从这些内容中提取事实并撰写文书。</p>
        </div>
      ) : null}
    </section>
  )
}

export function DocumentFieldsSection({ visibleFields, hiddenFieldCount, showAllFields, onShowAll, fieldValues, completedFieldCount, displayedFieldCount, onFieldChange }: {
  visibleFields: LegalTemplate['fields']; hiddenFieldCount: number; showAllFields: boolean; onShowAll: () => void
  fieldValues: Record<string, string>; completedFieldCount: number; displayedFieldCount: number; onFieldChange: (id: string, value: string) => void
}): ReactElement {
  return (
    <section className="document-writing-card overflow-hidden">
      <div className="flex items-center justify-between gap-4 px-5 pb-3 pt-5">
        <div><h3 className="text-[14px] font-semibold text-[var(--ds-ink)]">文书信息</h3><p className="mt-0.5 text-[11.5px] text-[var(--ds-faint)]">填写关键信息，AI 会结合材料完成文书</p></div>
        <span className="text-[11.5px] tabular-nums text-[var(--ds-faint)]">已填写 {completedFieldCount}/{displayedFieldCount}</span>
      </div>
      <div className="document-writing-progress mx-5 mb-5" aria-hidden="true">
        <span style={{ width: `${displayedFieldCount > 0 ? (completedFieldCount / displayedFieldCount) * 100 : 0}%` }} />
      </div>
      <div className="document-writing-fields px-5 pb-5">
        <div className="document-writing-field-wide">
          <label className="mb-1.5 block text-[12px] font-medium text-[var(--ds-ink)]">{MATERIAL_DOCUMENT_SUBJECT_FIELD.label}</label>
          <FieldInput field={MATERIAL_DOCUMENT_SUBJECT_FIELD} value={fieldValues[DOCUMENT_SUBJECT_FIELD_ID] ?? ''} onChange={(v) => onFieldChange(DOCUMENT_SUBJECT_FIELD_ID, v)} />
          <p className="mt-1.5 text-[10.5px] leading-4 text-[var(--ds-faint)]">可留空；AI 会从材料或粘贴文字中识别我方立场。</p>
        </div>
        {visibleFields.map((field) => (
          <div key={field.id} className={field.type === 'textarea' ? 'document-writing-field-wide' : undefined}>
            <label className="mb-1.5 block text-[12px] font-medium text-[var(--ds-ink)]">{field.label}</label>
            <FieldInput field={field} value={fieldValues[field.id] ?? ''} onChange={(v) => onFieldChange(field.id, v)} />
          </div>
        ))}
      </div>
      {hiddenFieldCount > 0 && !showAllFields ? (
        <button type="button" onClick={onShowAll} className="flex w-full items-center justify-center gap-1.5 border-t border-[var(--ds-sidebar-divider)] px-4 py-3 text-[12px] font-medium text-[var(--ds-accent)] transition hover:bg-[var(--ds-sidebar-field-bg)]">
          展开其余 {hiddenFieldCount} 项<ChevronDown className="h-3.5 w-3.5" strokeWidth={1.9} />
        </button>
      ) : null}
    </section>
  )
}

export function DocumentAssistantAside({ uploadedCount, completedFieldCount, displayedFieldCount, canGenerate, hasMaterialsOrText, generating, onGenerate }: {
  uploadedCount: number; completedFieldCount: number; displayedFieldCount: number; canGenerate: boolean
  hasMaterialsOrText: boolean; generating: boolean; onGenerate: () => void
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <aside className="min-w-0">
      <div className="document-writing-card document-writing-assistant-card sticky top-0 p-4">
        <div className="mb-4 flex items-center gap-3 px-1">
          <span className="document-writing-ai-icon"><WandSparkles className="h-[18px] w-[18px]" strokeWidth={1.9} /></span>
          <div><h3 className="text-[14px] font-semibold text-[var(--ds-ink)]">AI 文书助手</h3><p className="mt-0.5 text-[11.5px] text-[var(--ds-faint)]">先理解材料、调研法律依据，再撰写文书</p></div>
        </div>
        <div className="mb-4 space-y-1.5 rounded-[12px] bg-[var(--ds-sidebar-field-bg)] p-3">
          <div className="flex items-center justify-between text-[11.5px]"><span className="text-[var(--ds-faint)]">参考材料</span><span className="font-medium text-[var(--ds-ink)]">{uploadedCount} 份</span></div>
          <div className="flex items-center justify-between text-[11.5px]"><span className="text-[var(--ds-faint)]">已填信息</span><span className="font-medium text-[var(--ds-ink)]">{completedFieldCount}/{displayedFieldCount}</span></div>
          <div className="flex items-center justify-between text-[11.5px]"><span className="text-[var(--ds-faint)]">生成状态</span><span className={canGenerate ? 'font-medium text-[var(--ds-success)]' : 'font-medium text-amber-600 dark:text-amber-400'}>{canGenerate ? '可以生成' : '需要补充'}</span></div>
        </div>
        <button type="button" onClick={onGenerate} disabled={generating} className="document-writing-primary-button w-full">
          {generating ? <ThinkingOrbStatus state="composing" size={20} /> : <WandSparkles className="h-4 w-4" strokeWidth={1.9} />}
          <span>{generating ? t('documentWritingGenerating') : t('documentWritingGenerate')}</span>
        </button>
        {canGenerate ? (
          <div className="mt-3 flex items-center gap-2 px-1 text-[11px] text-[var(--ds-success)]"><CircleCheck className="h-3.5 w-3.5" strokeWidth={1.9} />{hasMaterialsOrText ? '已就绪，AI 会从材料/文字中提取并撰写' : '关键信息已就绪'}</div>
        ) : (
          <div className="mt-3 flex items-start gap-2 px-1 text-[11px] leading-[1.55] text-[var(--ds-faint)]"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.8} /><span>请上传材料、粘贴案情文字，或填写必要的文书信息后再生成。</span></div>
        )}
      </div>
    </aside>
  )
}
