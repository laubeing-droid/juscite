import type { KeyboardEvent as ReactKeyboardEvent, ReactElement } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { ChatBlock } from '../../agent/types'
import { ProcessBlockIcon, ProcessEntryDetail, ProcessSummaryText, RuntimeMetaBadges } from './tl-proc-detail'
import {
  processBlockHasError,
  processBlockIsActive,
  processBlockIsAutoOpenPending,
  processBlockIsRunningTool
} from './tl-proc-section'
import { describeProcessBlock, getProcessDetail, splitVerb, type ProcessDetail, type TranslateFn } from './tl-proc-tool'

function handleToggleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>, canToggle: boolean, onToggle: () => void): void {
  if (!canToggle || (event.key !== 'Enter' && event.key !== ' ')) return
  event.preventDefault()
  onToggle()
}

type DetailContainerProps = { block: ChatBlock; detail: ProcessDetail; processing: boolean; indented?: boolean }

function ProcessDetailContainer({ block, detail, processing, indented }: DetailContainerProps): ReactElement {
  const className =
    detail.kind === 'assistant'
      ? indented ? 'ml-1 mt-1' : 'mt-1'
      : indented ? 'ds-work-timeline-detail ml-1' : 'ds-work-timeline-detail'
  return (
    <div className={className}>
      <ProcessEntryDetail block={block} detail={detail} processing={processing} />
    </div>
  )
}

type StackItemProps = {
  block: ChatBlock
  processing: boolean
  openBlockId: string | null
  onToggleBlock: (blockId: string) => void
  t: TranslateFn
}

function ProcessStackRowItem({ block, processing, openBlockId, onToggleBlock, t }: StackItemProps): ReactElement {
  const summary = describeProcessBlock(block, t)
  const detail = getProcessDetail(block, summary)
  const canExpand = detail.kind !== 'none'
  const rowActive = processBlockIsActive(block, processing)
  const open = canExpand && (rowActive || openBlockId === block.id)
  const isError = processBlockHasError(block)
  const canToggle = canExpand && !rowActive
  const handleToggle = (): void => {
    if (canToggle) onToggleBlock(block.id)
  }

  return (
    <div className="min-w-0">
      <div
        role={canToggle ? 'button' : undefined}
        tabIndex={canToggle ? 0 : undefined}
        onClick={handleToggle}
        onKeyDown={(event) => handleToggleKeyDown(event, canToggle, handleToggle)}
        className={`group flex w-full min-w-0 items-start gap-2 rounded-md px-1.5 py-1 text-left text-[13.5px] leading-6 transition ${
          isError ? 'text-red-600 dark:text-red-300' : 'text-ds-faint hover:text-ds-muted'
        } ${canToggle ? 'cursor-pointer hover:bg-[color-mix(in_srgb,var(--ds-surface-hover)_45%,transparent)]' : 'cursor-default'}`}
      >
        <ProcessBlockIcon block={block} active={rowActive} error={isError} />
        <span className={`min-w-0 flex-1 truncate ${rowActive && !isError ? 'ds-shiny-text' : ''}`}>
          <ProcessSummaryText block={block} summary={summary} />
        </span>
        {canExpand ? (
          open ? (
            <ChevronDown className="h-3 w-3 shrink-0 opacity-35" strokeWidth={2} />
          ) : (
            <ChevronRight className="h-3 w-3 shrink-0 opacity-0 transition group-hover:opacity-35" strokeWidth={2} />
          )
        ) : null}
      </div>
      {open ? <ProcessDetailContainer block={block} detail={detail} processing={processing} indented /> : null}
    </div>
  )
}

export function ProcessStackRows({ blocks, processing }: { blocks: ChatBlock[]; processing: boolean }): ReactElement {
  const { t } = useTranslation('common')
  const [openBlockId, setOpenBlockId] = useState<string | null>(null)
  useEffect(() => {
    if (processing) setOpenBlockId(null)
  }, [processing])
  const toggleBlock = (blockId: string): void => setOpenBlockId((id) => (id === blockId ? null : blockId))

  return (
    <div className="ds-work-stack">
      {blocks.map((block) => (
        <ProcessStackRowItem
          key={block.id}
          block={block}
          processing={processing}
          openBlockId={openBlockId}
          onToggleBlock={toggleBlock}
          t={t}
        />
      ))}
    </div>
  )
}

type EntryLabelProps = { block: ChatBlock; summary: string; wrapSummary: boolean; rowActive: boolean; isError: boolean }

function ProcessEntryHeaderLabel({ block, summary, wrapSummary, rowActive, isError }: EntryLabelProps): ReactElement {
  const { verb, rest } = splitVerb(summary)
  return (
    <span
      className={`min-w-0 flex-1 ${wrapSummary ? 'whitespace-pre-wrap break-words' : 'truncate'} ${
        rowActive && !isError ? 'ds-shiny-text' : ''
      }`}
    >
      <span className={`font-medium ${isError ? '' : rowActive ? '' : 'text-ds-muted'}`}>{verb}</span>
      {rest ? (
        <span className="ml-1.5 font-mono text-[13px]">
          <ProcessSummaryText block={block} summary={rest} />
        </span>
      ) : null}
    </span>
  )
}

export function ProcessEntryRow({ block, processing }: { block: ChatBlock; processing: boolean }): ReactElement {
  const { t } = useTranslation('common')
  const [userOpen, setUserOpen] = useState(false)
  const summary = describeProcessBlock(block, t)
  const detail = getProcessDetail(block, summary)
  const canExpand = detail.kind !== 'none'
  const isAssistantText = block.kind === 'assistant'
  const rowActive =
    processBlockIsRunningTool(block, processing) ||
    processBlockIsAutoOpenPending(block, processing) ||
    (processing && block.kind === 'assistant' && block.id === 'live-assistant')
  const isError = processBlockHasError(block)
  const open = canExpand && (rowActive || isAssistantText || userOpen)
  const canToggle = canExpand && !rowActive && !isAssistantText

  useEffect(() => {
    if (rowActive) setUserOpen(false)
  }, [rowActive])

  const handleToggle = (): void => {
    if (canToggle) setUserOpen((v) => !v)
  }

  return (
    <div className="flex flex-col">
      <div
        role={canToggle ? 'button' : undefined}
        aria-expanded={canToggle ? open : undefined}
        tabIndex={canToggle ? 0 : undefined}
        onClick={handleToggle}
        onKeyDown={(event) => handleToggleKeyDown(event, canToggle, handleToggle)}
        className={`group flex w-full items-start gap-2 rounded-md px-2 py-1 text-left text-[13.5px] leading-[1.55] transition ${
          isError ? 'text-red-600 dark:text-red-300' : 'text-ds-faint hover:text-ds-ink'
        } ${canToggle ? 'cursor-pointer hover:bg-[color-mix(in_srgb,var(--ds-surface-hover)_70%,transparent)]' : 'cursor-default'}`}
      >
        <ProcessBlockIcon block={block} active={rowActive} error={isError} />
        <ProcessEntryHeaderLabel
          block={block} summary={summary} wrapSummary={(block.kind === 'system' && !canExpand) || isAssistantText}
          rowActive={rowActive} isError={isError}
        />
        {canExpand ? (
          open ? (
            <ChevronDown className="mt-1 h-3 w-3 shrink-0 opacity-40" strokeWidth={2} />
          ) : (
            <ChevronRight className="mt-1 h-3 w-3 shrink-0 opacity-0 transition group-hover:opacity-45" strokeWidth={2} />
          )
        ) : null}
      </div>
      <RuntimeMetaBadges block={block} t={t} />
      {canExpand && open ? <ProcessDetailContainer block={block} detail={detail} processing={processing} /> : null}
    </div>
  )
}
