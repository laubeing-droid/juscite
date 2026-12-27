import type { ReactElement } from 'react'
import { useEffect, useState } from 'react'
import { Code2, Eye, FilePenLine, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AstryxSegmentedControl } from './astryx/AstryxSegmentedControl'
import { WriteMarkdownEditor } from './write/WriteMarkdownEditor'

export type MarkdownEditorDialogProps = {
  initialMarkdown: string
  keyPrefix: 'documentWritingEdit' | 'legalResearchEdit'
  titleId: string
  roundedVariant?: 'compact' | 'pill'
  onClose: () => void
  onSave: (markdown: string) => void
}

function EditorDialogHeader({ titleId, title, hint, closeLabel, btnRadius, onClose }: {
  titleId: string; title: string; hint: string; closeLabel: string; btnRadius: string; onClose: () => void
}): ReactElement {
  return (
    <header className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--ds-border)] px-6 py-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <FilePenLine className="h-4 w-4 shrink-0 text-[var(--ds-accent)]" strokeWidth={1.85} />
        <div className="min-w-0">
          <h2 id={titleId} className="text-[16px] font-semibold text-[var(--ds-ink)]">{title}</h2>
          <p className="mt-0.5 truncate text-[11px] text-[var(--ds-faint)]">{hint}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label={closeLabel}
        title={closeLabel}
        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center ${btnRadius} text-[var(--ds-faint)] transition-colors hover:bg-[var(--ds-sidebar-row-hover)] hover:text-[var(--ds-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-accent)]`}
      >
        <X className="h-4 w-4" strokeWidth={1.8} />
      </button>
    </header>
  )
}

function EditorDialogModeBar({ appearance, onChange, keyPrefix, pill }: {
  appearance: 'live' | 'source'; onChange: (v: 'live' | 'source') => void
  keyPrefix: MarkdownEditorDialogProps['keyPrefix']; pill: boolean
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <div className={`flex shrink-0 items-center justify-between gap-4 ${pill ? 'rounded-t-[16px]' : 'rounded-t-[12px]'} border border-b-0 border-[var(--ds-border)] bg-[var(--ds-sidebar)] px-3 py-2`}>
      <AstryxSegmentedControl
        value={appearance}
        items={[
          { value: 'live', label: t(`${keyPrefix}VisualMode`), icon: <Eye className="h-3.5 w-3.5" strokeWidth={1.75} /> },
          { value: 'source', label: t(`${keyPrefix}SourceMode`), icon: <Code2 className="h-3.5 w-3.5" strokeWidth={1.75} /> }
        ]}
        onChange={onChange}
        ariaLabel={t(`${keyPrefix}Mode`)}
        className={pill ? 'flex items-center rounded-[16px] border border-[var(--ds-border)] bg-[var(--ds-main)] p-1' : 'flex items-center rounded-[7px] border border-[var(--ds-border)] bg-[var(--ds-main)] p-0.5'}
        buttonClassName={pill ? 'inline-flex items-center gap-1.5 rounded-[12px] px-2.5 py-1 text-[11px] font-medium' : 'inline-flex items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-[11px] font-medium'}
        indicatorClassName={pill ? 'rounded-[12px] bg-[var(--ds-card-strong)] shadow-sm' : 'rounded-[5px] bg-[var(--ds-card-strong)] shadow-sm'}
        activeClassName="text-[var(--ds-ink)]"
        inactiveClassName="text-[var(--ds-faint)] hover:text-[var(--ds-ink)]"
      />
      <p className="min-w-0 truncate text-[11px] text-[var(--ds-faint)]">
        {appearance === 'live' ? t(`${keyPrefix}VisualHint`) : t(`${keyPrefix}SourceHint`)}
      </p>
    </div>
  )
}

export function MarkdownEditorDialog({
  initialMarkdown, keyPrefix, titleId, roundedVariant = 'compact', onClose, onSave
}: MarkdownEditorDialogProps): ReactElement {
  const { t } = useTranslation('common')
  const [draft, setDraft] = useState(initialMarkdown)
  const [appearance, setAppearance] = useState<'live' | 'source'>('live')
  const pill = roundedVariant === 'pill'
  const btnRadius = pill ? 'rounded-[12px]' : 'rounded-[8px]'

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-6 backdrop-blur-[2px]">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`${pill ? 'ds-subfeature-controls ' : ''}flex h-[min(82vh,820px)] w-full max-w-5xl flex-col overflow-hidden rounded-[22px] border border-[var(--ds-border)] bg-[var(--ds-card-strong)] shadow-[0_28px_90px_rgba(0,0,0,0.42)]`}
      >
        <EditorDialogHeader
          titleId={titleId} title={t(`${keyPrefix}Title`)} hint={t(`${keyPrefix}Hint`)}
          closeLabel={t(`${keyPrefix}Close`)} btnRadius={btnRadius} onClose={onClose}
        />
        <div className="flex min-h-0 flex-1 flex-col p-5">
          <EditorDialogModeBar appearance={appearance} onChange={setAppearance} keyPrefix={keyPrefix} pill={pill} />
          <div className={`min-h-0 flex-1 overflow-hidden ${pill ? 'rounded-b-[16px]' : 'rounded-b-[12px]'} border border-[var(--ds-border)] bg-[var(--ds-main)]`} aria-label={t(`${keyPrefix}MarkdownLabel`)}>
            <WriteMarkdownEditor value={draft} appearance={appearance} onChange={setDraft} />
          </div>
        </div>
        <footer className="flex shrink-0 items-center justify-between gap-4 border-t border-[var(--ds-border)] px-6 py-4">
          <p className="text-[11px] text-[var(--ds-faint)]">{t(`${keyPrefix}CloseHint`)}</p>
          <button type="button" onClick={() => onSave(draft)} className={`inline-flex shrink-0 items-center justify-center ${btnRadius} bg-[var(--ds-accent)] px-4 py-2 text-[12px] font-medium text-white shadow-sm transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--ds-card-strong)] active:scale-[0.985]`}>
            {t(`${keyPrefix}Save`)}
          </button>
        </footer>
      </section>
    </div>
  )
}
