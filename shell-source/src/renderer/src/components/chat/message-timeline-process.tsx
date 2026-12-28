import type { ReactElement, RefObject } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { ChatBlock } from '../../agent/types'
import { useDeferredRender } from '../../hooks/use-deferred-render'
import { AssistantMarkdown } from './AssistantMarkdown'
import { ProcessEntryDetail } from './tl-proc-detail'
import { ProcessEntryRow, ProcessStackRows } from './tl-proc-rows'
import {
  describeProcessSection,
  getReasoningSectionText,
  groupProcessSections,
  isProcessSectionActive,
  sectionHasDetails,
  sectionHasError,
  sectionNeedsImmediateAction,
  type ProcessSection
} from './tl-proc-section'
import { getProcessDetail, summarizeToolBlock } from './tl-proc-tool'

export { groupProcessSections, summarizeToolBlock, type ProcessSection }

type HeaderProps = {
  title: string
  active: boolean
  hasError: boolean
  canToggle: boolean
  expanded: boolean
  onToggle: () => void
}

function ProcessSectionHeader(p: HeaderProps): ReactElement {
  const toneClass = p.hasError ? 'text-red-600 dark:text-red-300' : 'text-ds-muted'
  const content = (
    <>
      {p.active && p.hasError ? (
        <span className="ds-work-logo-slot ds-work-logo-slot-sm mr-0.5">
          <span className="h-2 w-2 rounded-full bg-red-500 dark:bg-red-300" />
        </span>
      ) : null}
      <span className={p.active && !p.hasError ? 'ds-shiny-text' : ''}>{p.title}</span>
    </>
  )
  if (!p.canToggle) {
    return (
      <div className={`flex w-fit max-w-full items-center gap-1.5 py-0.5 text-[14px] font-medium ${toneClass}`}>
        {content}
      </div>
    )
  }
  return (
    <button
      type="button"
      onClick={p.onToggle}
      aria-expanded={p.expanded}
      className={`group flex w-fit max-w-full items-center gap-1.5 rounded-md py-0.5 text-left text-[14px] font-medium transition hover:opacity-85 ${toneClass}`}
    >
      {content}
      {p.expanded ? (
        <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-45" strokeWidth={1.8} />
      ) : (
        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-0 transition group-hover:opacity-55" strokeWidth={1.8} />
      )}
    </button>
  )
}

function ProcessOutputSection({ blocks, processing }: { blocks: ChatBlock[]; processing: boolean }): ReactElement {
  const assistantBlocks = blocks.filter(
    (block): block is Extract<ChatBlock, { kind: 'assistant' }> => block.kind === 'assistant'
  )
  return (
    <div className="min-w-0">
      <div className="flex flex-col gap-2">
        {assistantBlocks.map((block) => (
          <ProcessEntryDetail key={block.id} block={block} detail={getProcessDetail(block)} processing={processing} />
        ))}
      </div>
    </div>
  )
}

type SectionRowProps = {
  section: ProcessSection
  processing: boolean
  reasoningDurationMs?: number
  singleReasoningSection: boolean
  viewportRef: RefObject<HTMLDivElement | null>
}

export function ProcessSectionRow(p: SectionRowProps): ReactElement {
  const { section, processing, reasoningDurationMs, singleReasoningSection, viewportRef } = p
  const { t } = useTranslation('common')
  const [userExpanded, setUserExpanded] = useState(false)
  const hasDetails = sectionHasDetails(section, t)
  const active = isProcessSectionActive(section, processing)
  const autoExpanded = active || sectionNeedsImmediateAction(section)
  const expanded = hasDetails && (autoExpanded || userExpanded)
  const { ref: deferredDetailRef, shouldRender } = useDeferredRender<HTMLDivElement>({
    enabled: expanded,
    immediate: active || section.kind === 'execution',
    root: viewportRef
  })

  useEffect(() => {
    if (autoExpanded) setUserExpanded(false)
  }, [autoExpanded])

  if (section.kind === 'execution' && section.blocks.length === 1 && section.blocks[0]) {
    return <ProcessEntryRow block={section.blocks[0]} processing={processing} />
  }
  if (section.kind === 'output') {
    return hasDetails ? <ProcessOutputSection blocks={section.blocks} processing={processing} /> : <></>
  }

  return (
    <div className="flex flex-col">
      <ProcessSectionHeader
        title={describeProcessSection(section, t, { processing, reasoningDurationMs, singleReasoningSection })}
        active={active}
        hasError={sectionHasError(section)}
        canToggle={hasDetails && !autoExpanded}
        expanded={expanded}
        onToggle={() => setUserExpanded((value) => !value)}
      />
      {expanded ? (
        <div
          ref={deferredDetailRef}
          className="mt-1 border-l-2 border-[color-mix(in_srgb,var(--ds-border-muted)_35%,transparent)] pl-3"
          style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 220px' }}
        >
          {shouldRender ? (
            section.kind === 'reasoning' ? (
              <div className="ds-markdown text-[13.5px] leading-6 text-ds-muted">
                <AssistantMarkdown text={getReasoningSectionText(section)} streaming={active && processing} />
              </div>
            ) : (
              <ProcessStackRows blocks={section.blocks} processing={processing} />
            )
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
