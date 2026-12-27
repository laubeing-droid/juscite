import type { ChangeEvent, ReactElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Loader2, Upload, X } from 'lucide-react'

type Props = { open: boolean; onClose: () => void; onUpload: (file: File) => Promise<void> }

const ALLOWED_EXTENSIONS = ['.docx', '.doc', '.pdf', '.txt', '.md']
const OCR_LIKE_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff'])

function getFileExt(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot).toLowerCase() : ''
}

function useTemplateUploader(open: boolean, onClose: () => void, onUpload: (file: File) => Promise<void>) {
  const { t } = useTranslation('common')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadingHint, setUploadingHint] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) { setError(null); setUploading(false); if (fileInputRef.current) fileInputRef.current.value = '' }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !uploading) onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, open, uploading])

  const handleFile = useCallback(async (file: File) => {
    const ext = getFileExt(file.name)
    if (!ALLOWED_EXTENSIONS.includes(ext)) { setError(t('documentWritingUploadInvalidType')); return }
    setError(null); setUploading(true)
    setUploadingHint(OCR_LIKE_EXTENSIONS.has(ext) ? t('documentWritingUploadOcrHint') : null)
    try { await onUpload(file); onClose() }
    catch (e) { setError(e instanceof Error ? e.message : t('documentWritingUploadError')) }
    finally { setUploading(false); setUploadingHint(null) }
  }, [onUpload, onClose, t])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setDragging(false)
    const file = e.dataTransfer.files[0]; if (file) void handleFile(file)
  }, [handleFile])

  const handleInputChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (file) void handleFile(file); e.target.value = ''
  }, [handleFile])

  return { t, fileInputRef, dragging, setDragging, uploading, uploadingHint, error, handleDrop, handleInputChange }
}

export function DocumentTemplateUploader({ open, onClose, onUpload }: Props): ReactElement {
  const s = useTemplateUploader(open, onClose, onUpload)
  if (!open) return <></>
  const portalRoot = document.querySelector<HTMLElement>('.ds-workbench-shell') ?? document.body

  return createPortal(
    <div className="ds-no-drag fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-5 backdrop-blur-sm" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !s.uploading) onClose() }}>
      <div role="dialog" aria-modal="true" aria-labelledby="document-template-upload-title" className="isolate flex max-h-[85vh] w-full max-w-lg flex-col rounded-[18px] border border-[var(--ds-border)] bg-[var(--surface-3)] p-6 shadow-[0_28px_90px_rgba(0,0,0,0.42)]" style={{ backgroundColor: 'var(--surface-3)' }}>
        <div className="mb-4 flex items-center justify-between">
          <h3 id="document-template-upload-title" className="text-[15px] font-semibold text-[var(--ds-ink)]">{s.t('documentWritingUploadTitle')}</h3>
          <button type="button" onClick={onClose} disabled={s.uploading} aria-label="关闭" title="关闭" className="rounded-[6px] p-1 text-[var(--ds-faint)] transition hover:bg-[color-mix(in_srgb,var(--ds-sidebar-field-focus)_56%,transparent)] hover:text-[var(--ds-ink)]">
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
        <div onDrop={s.handleDrop} onDragOver={(e) => { e.preventDefault(); s.setDragging(true) }} onDragLeave={() => s.setDragging(false)} onClick={() => !s.uploading && s.fileInputRef.current?.click()} className={`mb-4 flex cursor-pointer flex-col items-center gap-3 rounded-[8px] border-2 border-dashed p-10 transition ${s.dragging ? 'border-[var(--ds-accent)] bg-[var(--ds-accent)]/5' : 'border-[var(--ds-sidebar-row-ring)] hover:border-[var(--ds-accent)]/50'}`}>
          {s.uploading ? <Loader2 className="h-8 w-8 animate-spin text-[var(--ds-accent)]" strokeWidth={1.5} /> : <Upload className={`h-8 w-8 ${s.dragging ? 'text-[var(--ds-accent)]' : 'text-[var(--ds-faint)]'}`} strokeWidth={1.5} />}
          <p role="status" aria-live="polite" className="text-[13px] text-[var(--ds-ink)]">{s.uploading ? s.t('documentWritingUploading') : s.t('documentWritingUploadDragHint')}</p>
          {!s.uploading ? <button type="button" onClick={(e) => { e.stopPropagation(); s.fileInputRef.current?.click() }} className="rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface-card)] px-3 py-1.5 text-[12px] font-medium text-[var(--ds-ink)] transition hover:bg-[var(--ds-surface-hover)]">选择模板文件</button> : null}
          {s.uploadingHint ? <p role="status" className="text-[12px] text-[var(--ds-accent)]">{s.uploadingHint}</p> : <p className="text-[12px] text-[var(--ds-faint)]">{s.t('documentWritingUploadFormats')}</p>}
          <input ref={s.fileInputRef} type="file" accept={ALLOWED_EXTENSIONS.join(',')} onChange={s.handleInputChange} className="hidden" disabled={s.uploading} />
        </div>
        {s.error ? <div role="alert" className="flex items-start gap-2 rounded-[6px] border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-600 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>{s.error}</span></div> : null}
      </div>
    </div>,
    portalRoot
  )
}
