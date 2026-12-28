import type { ReactElement, RefObject } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, FileEdit } from 'lucide-react'
import type { ToolBlock } from '../../agent/types'
import { useDeferredRender } from '../../hooks/use-deferred-render'
import { countDiffStats, sumDiffStats } from '../../lib/diff-stats'
import { DiffView } from '../DiffView'

type ChangeRowProps = { change: ToolBlock; open: boolean; fallbackTitle: string; onToggle: () => void }

function TurnChangeItemRow({ change, open, fallbackTitle, onToggle }: ChangeRowProps): ReactElement {
  const stats = countDiffStats(change.detail)
  const primary = change.filePath ?? fallbackTitle

  return (
    <div className="border-b border-[color-mix(in_srgb,var(--ds-border-muted)_60%,transparent)] last:border-b-0">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={`flex w-full items-start gap-3 px-5 py-3 text-left transition ${
          open
            ? 'bg-[color-mix(in_srgb,var(--ds-surface-hover)_45%,transparent)]'
            : 'hover:bg-[color-mix(in_srgb,var(--ds-surface-hover)_35%,transparent)]'
        }`}
      >
        <span className="min-w-0 flex-1">
          <span className="block break-all text-[14px] font-medium text-ds-ink">{primary}</span>
        </span>
        {stats ? (
          <span className="shrink-0 font-mono text-[12px] tabular-nums">
            <span className="text-ds-diff-added">+{stats.added}</span>
            <span className="ml-1.5 text-ds-diff-removed">-{stats.removed}</span>
          </span>
        ) : null}
        {open ? (
          <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.8} />
        ) : (
          <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.8} />
        )}
      </button>
      {open && change.detail ? (
        <div className="bg-[color-mix(in_srgb,var(--ds-surface-card)_45%,transparent)] px-4 pb-4 pt-1">
          <DiffView
            patch={change.detail}
            filePath={change.filePath}
            maxHeight={440}
            className="border border-[color-mix(in_srgb,var(--ds-border-muted)_70%,transparent)]"
          />
        </div>
      ) : null}
    </div>
  )
}

type HeaderProps = {
  title: string
  totals: { added: number; removed: number } | null
  expanded: boolean
  onToggle: () => void
}

function TurnChangeHeader({ title, totals, expanded, onToggle }: HeaderProps): ReactElement {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      className="flex w-full items-center gap-4 px-5 py-4 text-left transition hover:bg-[color-mix(in_srgb,var(--ds-surface-hover)_40%,transparent)]"
    >
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px] bg-ds-card-muted text-ds-muted">
        <FileEdit className="h-5 w-5" strokeWidth={1.85} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[18px] font-semibold tracking-[-0.02em] text-ds-ink">{title}</span>
        {totals ? (
          <span className="mt-1 block font-mono text-[12px]">
            <span className="text-ds-diff-added">+{totals.added}</span>
            <span className="mx-1.5 text-ds-faint">·</span>
            <span className="text-ds-diff-removed">-{totals.removed}</span>
          </span>
        ) : null}
      </span>
      {expanded ? (
        <ChevronDown className="h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.8} />
      ) : (
        <ChevronRight className="h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.8} />
      )}
    </button>
  )
}

export function TurnChangeSummary({ changes, viewportRef }: { changes: ToolBlock[]; viewportRef: RefObject<HTMLDivElement | null> }): ReactElement {
  const { t } = useTranslation('common')
  const [expanded, setExpanded] = useState(false)
  const [activeId, setActiveId] = useState<string | null>(
    () => changes.find((change) => change.detail?.trim())?.id ?? changes[0]?.id ?? null
  )

  useEffect(() => {
    if (changes.length === 0) {
      setActiveId(null)
      return
    }
    setActiveId((current) => {
      if (current && changes.some((change) => change.id === current)) return current
      return changes.find((change) => change.detail?.trim())?.id ?? changes[0]?.id ?? null
    })
  }, [changes])

  const totals = useMemo(() => sumDiffStats(changes.map((change) => change.detail)), [changes])
  const title = useMemo(
    () => (changes.length === 1 ? t('turnChangeFilesOne') : t('turnChangeFilesMany', { count: changes.length })),
    [changes.length, t]
  )
  const { ref: deferredBodyRef, shouldRender } = useDeferredRender<HTMLDivElement>({ enabled: expanded, root: viewportRef })

  return (
    <section className="ds-card-strong overflow-hidden rounded-[24px] border border-ds-border shadow-[0_16px_40px_rgba(86,103,136,0.08)]">
      <TurnChangeHeader title={title} totals={totals} expanded={expanded} onToggle={() => setExpanded((v) => !v)} />
      {expanded ? (
        <div
          ref={deferredBodyRef}
          className="border-t border-[color-mix(in_srgb,var(--ds-border-muted)_70%,transparent)]"
          style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 280px' }}
        >
          {shouldRender
            ? changes.map((change) => (
                <TurnChangeItemRow
                  key={change.id} change={change} open={activeId === change.id}
                  fallbackTitle={t('toolActionFile')} onToggle={() => setActiveId(activeId === change.id ? null : change.id)}
                />
              ))
            : null}
        </div>
      ) : null}
    </section>
  )
}
