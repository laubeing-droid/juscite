import type { ReactElement } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, ChevronDown, ChevronRight, SearchCode, TriangleAlert } from 'lucide-react'
import type { ReviewBlock } from '../../agent/types'

type ReviewFinding = NonNullable<ReviewBlock['output']>['findings'][number]

function ReviewFindingCard({ finding }: { finding: ReviewFinding }): ReactElement {
  return (
    <article className="rounded-[12px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_45%,transparent)] px-3.5 py-3">
      <div className="flex min-w-0 items-start gap-2">
        <span className="mt-0.5 shrink-0 rounded-md bg-ds-card px-1.5 py-0.5 font-mono text-[11px] text-ds-muted">
          P{finding.priority}
        </span>
        <div className="min-w-0 flex-1">
          <div className="break-words text-[14px] font-semibold text-ds-ink">
            {finding.title.replace(/^\[P[0-3]\]\s*/i, '')}
          </div>
          <div className="mt-1 break-all font-mono text-[11.5px] text-ds-faint">
            {finding.codeLocation.absoluteFilePath}:{finding.codeLocation.lineRange.start}
            -{finding.codeLocation.lineRange.end}
          </div>
        </div>
      </div>
      {finding.body.trim() ? (
        <p className="mt-2 whitespace-pre-wrap text-[13.5px] leading-6 text-ds-muted">{finding.body}</p>
      ) : null}
    </article>
  )
}

function ReviewSummaryBody({
  review,
  findings,
  statusText
}: {
  review: ReviewBlock
  findings: ReviewFinding[]
  statusText: string
}): ReactElement {
  const explanation = review.output?.overallExplanation?.trim()
    ? review.output.overallExplanation
    : review.reviewText?.trim()
      ? review.reviewText
      : null

  return (
    <div className="border-t border-[color-mix(in_srgb,var(--ds-border-muted)_70%,transparent)] px-5 py-4">
      {explanation ? (
        <p className="whitespace-pre-wrap text-[14px] leading-6 text-ds-muted">{explanation}</p>
      ) : (
        <p className="text-[14px] leading-6 text-ds-muted">{statusText}</p>
      )}
      {findings.length > 0 ? (
        <div className="mt-4 flex flex-col gap-3">
          {findings.map((finding, index) => (
            <ReviewFindingCard key={`${finding.title}-${index}`} finding={finding} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function ReviewSummaryCard({ review }: { review: ReviewBlock }): ReactElement {
  const { t } = useTranslation('common')
  const [expanded, setExpanded] = useState(review.status !== 'success')
  const findings = review.output?.findings ?? []
  const incorrect = review.output?.overallCorrectness === 'patch is incorrect'
  const running = review.status === 'running'
  const failed = review.status === 'error'
  const icon = running ? (
    <SearchCode className="h-5 w-5" strokeWidth={1.9} />
  ) : failed || incorrect ? (
    <TriangleAlert className="h-5 w-5" strokeWidth={1.9} />
  ) : (
    <CheckCircle2 className="h-5 w-5" strokeWidth={1.9} />
  )
  const statusText = running
    ? t('reviewCardRunning')
    : failed
      ? t('reviewCardFailed')
      : findings.length === 0
        ? t('reviewCardNoFindings')
        : t('reviewCardFindings', { count: findings.length })
  const badgeClass =
    failed || incorrect
      ? 'bg-red-500/10 text-red-600 dark:text-red-300'
      : running
        ? 'bg-[color-mix(in_srgb,var(--ds-accent)_10%,transparent)] text-accent'
        : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'

  return (
    <section className="overflow-hidden rounded-[20px] border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_80%,transparent)] shadow-[0_16px_40px_rgba(86,103,136,0.08)] backdrop-blur-xl">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-3 px-5 py-4 text-left transition hover:bg-[color-mix(in_srgb,var(--ds-surface-hover)_40%,transparent)]"
      >
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] ${badgeClass}`}>
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-ds-ink">{review.title}</span>
          <span className="mt-0.5 block truncate text-[12.5px] text-ds-muted">{statusText}</span>
        </span>
        {expanded ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.8} />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.8} />
        )}
      </button>
      {expanded ? <ReviewSummaryBody review={review} findings={findings} statusText={statusText} /> : null}
    </section>
  )
}
