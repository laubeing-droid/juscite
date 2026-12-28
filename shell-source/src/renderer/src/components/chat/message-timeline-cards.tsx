import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, FileEdit, Hammer, ListTodo, MessageSquareQuote } from 'lucide-react'
import { brandForModel } from '../../lib/model-brand'
import type { WritePromptDisplay, WritePromptDisplayQuote } from '../../write/quoted-selection'
import { formatDuration } from './message-timeline-tools'
import { ModelBrandIcon } from './ModelBrandIcon'

export { ReviewSummaryCard } from './tl-cards-review'
export { TurnChangeSummary } from './tl-cards-changes'

type ReviewPlanProps = { title: string; relativePath: string; busy: boolean; onOpen?: () => void; onBuild?: () => void }

/** Inline "Review Plan" card rendered under a turn whose `create_plan` call succeeded. */
export function ReviewPlanCard({ title, relativePath, busy, onOpen, onBuild }: ReviewPlanProps): ReactElement {
  const { t } = useTranslation('common')
  return (
    <div
      title={relativePath}
      className="flex min-h-[64px] w-full items-center gap-3 rounded-[18px] border border-ds-border-muted bg-white/[0.78] px-4 py-3 shadow-[0_12px_34px_rgba(15,23,42,0.07)] backdrop-blur-xl dark:border-white/[0.09] dark:bg-white/[0.045]"
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[color-mix(in_srgb,var(--ds-accent)_20%,transparent)] bg-[color-mix(in_srgb,var(--ds-accent)_10%,transparent)] text-accent">
        <ListTodo className="h-5 w-5" strokeWidth={1.9} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14.5px] font-semibold text-ds-ink">{title}</div>
        <div className="mt-0.5 truncate text-[12.5px] text-ds-muted">{t('reviewPlanCardHint')}</div>
      </div>
      {onOpen ? (
        <button
          type="button" onClick={onOpen}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-ds-border bg-ds-card px-3 text-[13px] font-medium text-ds-ink transition hover:bg-ds-hover"
        >
          <FileEdit className="h-3.5 w-3.5" strokeWidth={1.9} />
          {t('reviewPlanOpen')}
        </button>
      ) : null}
      {onBuild ? (
        <button
          type="button" onClick={onBuild} disabled={busy}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-accent px-4 text-[13px] font-semibold text-white shadow-[0_10px_24px_rgba(0,122,255,0.22)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Hammer className="h-3.5 w-3.5" strokeWidth={1.9} />
          {t('planBuild')}
        </button>
      ) : null}
    </div>
  )
}

type WorkMetaProps = {
  processing: boolean
  stepCount: number
  summary?: string
  durationMs?: number
  reasoningDurationMs?: number
  expanded: boolean
  onToggle: () => void
}

/** Turn-level work-process summary. */
export function WorkMetaRow(p: WorkMetaProps): ReactElement {
  const { t } = useTranslation('common')
  const durationLabel =
    typeof p.durationMs === 'number'
      ? p.processing
        ? t('workingFor', { duration: formatDuration(p.durationMs) })
        : t('workedFor', { duration: formatDuration(p.durationMs) })
      : ''
  const mainLabel = p.processing
    ? [t('processing'), p.summary, durationLabel].filter(Boolean).join(' · ')
    : [p.summary || t('processSteps', { count: p.stepCount }), durationLabel].filter(Boolean).join(' · ')
  const showThoughtSuffix = !p.processing && typeof p.reasoningDurationMs === 'number' && p.reasoningDurationMs >= 1000

  return (
    <button
      type="button"
      onClick={p.onToggle}
      aria-expanded={p.expanded}
      className="group flex w-fit max-w-full items-center gap-1.5 rounded-md py-1 text-left text-[15px] font-medium text-ds-muted transition hover:opacity-85"
    >
      <span className={`tabular-nums ${p.processing ? 'ds-shiny-text' : ''}`}>{mainLabel}</span>
      {showThoughtSuffix ? (
        <span className="text-ds-faint">· {t('thoughtFor', { duration: formatDuration(p.reasoningDurationMs!) })}</span>
      ) : null}
      {p.expanded ? (
        <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-45" strokeWidth={1.8} />
      ) : (
        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-40 transition group-hover:opacity-65" strokeWidth={1.8} />
      )}
    </button>
  )
}

/** Subtle monospaced model tag rendered above the user message body. */
export function ModelMetaTag({ label, className = '' }: { label?: string; className?: string }): ReactElement | null {
  const { t } = useTranslation('common')
  if (!label) return null
  const brand = brandForModel(label)
  return (
    <div className={`flex min-w-0 items-center gap-1.5 text-right ${className}`.trim()} title={t('turnModelBadgeTitle', { model: label })}>
      <ModelBrandIcon brand={brand} className={`ds-model-brand-dot ds-model-brand-${brand}`} />
      <span className="truncate font-mono text-[12px] tracking-tight text-[color-mix(in_srgb,var(--ds-text-faint)_85%,transparent)]">
        {label}
      </span>
    </div>
  )
}

function writePromptMetaSummary(display: WritePromptDisplay, t: (k: string, o?: Record<string, unknown>) => string): string {
  const parts: string[] = []
  if (display.quotes.length > 0) parts.push(t('writePromptReferencesCount', { count: display.quotes.length }))
  if (display.context) parts.push(t('writePromptContextShort'))
  return parts.join(' · ')
}

function WritePromptContextBox({ context }: { context: NonNullable<WritePromptDisplay['context']> }): ReactElement {
  const { t } = useTranslation('common')
  return (
    <div className="rounded-xl border border-black/5 bg-white/55 px-3 py-2 text-[12px] font-normal leading-5 text-ds-muted shadow-sm dark:border-white/10 dark:bg-white/6">
      <div className="font-medium text-ds-ink">{t('writePromptContextLabel')}</div>
      {context.activeFile ? (
        <div className="mt-1 truncate">
          <span className="text-ds-faint">{t('writePromptActiveFile')} </span>
          <span className="font-mono text-ds-muted">{context.activeFile}</span>
        </div>
      ) : null}
      {context.workspaceRoot ? (
        <div className="mt-0.5 truncate" title={context.workspaceRoot}>
          <span className="text-ds-faint">{t('writePromptWorkspace')} </span>
          <span className="font-mono text-ds-muted">{context.workspaceRoot}</span>
        </div>
      ) : null}
    </div>
  )
}

export function WritePromptMetaDisclosure(p: { display: WritePromptDisplay; expanded: boolean; onToggle: () => void }): ReactElement | null {
  const { t } = useTranslation('common')
  const summary = writePromptMetaSummary(p.display, t)
  if (!summary) return null

  return (
    <div className="mt-2 border-t border-black/5 pt-2 dark:border-white/10">
      <button
        type="button" onClick={p.onToggle} aria-expanded={p.expanded}
        className="group flex w-full min-w-0 items-center gap-1.5 rounded-lg py-0.5 text-left text-[12px] font-medium text-ds-muted transition hover:text-ds-ink"
      >
        <MessageSquareQuote className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.85} />
        <span className="min-w-0 flex-1 truncate">{summary}</span>
        {p.expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-55" strokeWidth={1.85} />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-45 transition group-hover:opacity-70" strokeWidth={1.85} />
        )}
      </button>
      {p.expanded ? (
        <div className="mt-2 flex flex-col gap-2">
          {p.display.context ? <WritePromptContextBox context={p.display.context} /> : null}
          {p.display.quotes.map((quote, index) => <WritePromptQuoteCard key={`${quote.sourceTitle}-${index}`} quote={quote} />)}
        </div>
      ) : null}
    </div>
  )
}

function WritePromptQuoteCard({ quote }: { quote: WritePromptDisplayQuote }): ReactElement {
  const { t } = useTranslation('common')
  const lineLabel =
    quote.lineStart != null && quote.lineEnd != null
      ? t('writePromptReferenceLines', { start: quote.lineStart, end: quote.lineEnd })
      : null

  return (
    <figure className="rounded-xl border border-[color-mix(in_srgb,var(--ds-accent)_15%,transparent)] bg-accent/[0.055] px-3 py-2.5 text-left shadow-sm">
      <figcaption className="flex min-w-0 items-center gap-2 text-[12px] leading-5">
        <MessageSquareQuote className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.9} />
        <span className="min-w-0 flex-1 truncate font-medium text-ds-ink">{quote.sourceTitle || t('writePromptReference')}</span>
        {lineLabel ? (
          <span className="shrink-0 rounded-full bg-white/65 px-2 py-0.5 font-mono text-[11px] text-ds-faint dark:bg-white/8">{lineLabel}</span>
        ) : null}
      </figcaption>
      <blockquote className="mt-2 max-h-36 overflow-auto border-l-2 border-[color-mix(in_srgb,var(--ds-accent)_35%,transparent)] pl-3 text-[12.5px] font-normal leading-6 text-ds-muted">
        <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{quote.text}</div>
      </blockquote>
      {quote.sourceFilePath ? (
        <div className="mt-2 truncate font-mono text-[11px] font-normal text-ds-faint" title={quote.sourceFilePath}>{quote.sourceFilePath}</div>
      ) : null}
    </figure>
  )
}
