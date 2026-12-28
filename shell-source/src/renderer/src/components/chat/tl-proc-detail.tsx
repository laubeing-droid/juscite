import type { MouseEvent as ReactMouseEvent, ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertTriangle, Brain, CheckSquare, FileEdit, MessageSquareReply, Minimize2, ShieldCheck, Terminal, Wrench
} from 'lucide-react'
import type { ChatBlock } from '../../agent/types'
import { openWorkspacePathInEditor } from '../../lib/open-workspace-path'
import { previewWorkspaceFile } from '../../lib/workspace-file-preview'
import { useChatStore } from '../../store/chat-store'
import { DiffView } from '../DiffView'
import { AssistantMarkdown } from './AssistantMarkdown'
import { MessageBubble } from './message-timeline-bubbles'
import { orbStateForBlock } from './orb-state'
import { ThinkingOrbStatus } from './ThinkingOrbStatus'
import { readMetaSources, readMetaStringArray, toolFilePath, type ProcessDetail, type TranslateFn } from './tl-proc-tool'

const META_CHIP_CLASS =
  'inline-flex max-w-full items-center gap-1 rounded-md border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_75%,transparent)] px-1.5 py-0.5 text-[11px] font-medium text-ds-faint'

export function ProcessBlockIcon({ block, active, error }: { block: ChatBlock; active: boolean; error: boolean }): ReactElement | null {
  const iconClass = `mt-1 h-3.5 w-3.5 shrink-0 ${
    error ? 'text-red-500 dark:text-red-300' : active ? 'text-accent' : 'text-ds-faint'
  }`
  if (active && !error) {
    const orbState = orbStateForBlock(block)
    if (orbState) return <ThinkingOrbStatus state={orbState} size={20} className="mt-0.5 shrink-0" />
  }
  if (block.kind === 'reasoning') return <Brain className={iconClass} strokeWidth={1.85} />
  if (block.kind === 'system') return <AlertTriangle className={iconClass} strokeWidth={1.85} />
  if (block.kind === 'approval') return <ShieldCheck className={iconClass} strokeWidth={1.85} />
  if (block.kind === 'user_input') return <MessageSquareReply className={iconClass} strokeWidth={1.85} />
  if (block.kind === 'compaction') return <Minimize2 className={iconClass} strokeWidth={1.85} />
  if (block.kind === 'tool') {
    if (block.toolKind === 'file_change') return <FileEdit className={iconClass} strokeWidth={1.85} />
    if (block.toolKind === 'command_execution') return <Terminal className={iconClass} strokeWidth={1.85} />
    return <Wrench className={iconClass} strokeWidth={1.85} />
  }
  if (block.kind === 'assistant') return <CheckSquare className={iconClass} strokeWidth={1.85} />
  return null
}

function ProcessFileReference({ path, children }: { path: string; children: string }): ReactElement {
  const { t } = useTranslation('common')
  const workspaceRoot = useChatStore((s) => s.workspaceRoot)
  const stopRowToggle = (event: ReactMouseEvent<HTMLElement>): void => event.stopPropagation()
  const preview = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    previewWorkspaceFile({ path, workspaceRoot })
  }
  const openInEditor = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    void openWorkspacePathInEditor({ path }, workspaceRoot).then((result) => {
      if (!result.ok) {
        void window.dsGui?.logError?.('editor-open', 'Failed to open process file reference', {
          message: result.message,
          target: { path, workspaceRoot }
        })?.catch(() => undefined)
      }
    })
  }
  return (
    <button
      type="button" className="ds-process-file-reference" title={t('processFileReferenceHint')}
      onClick={preview} onDoubleClick={openInEditor} onMouseDown={stopRowToggle}
    >
      {children}
    </button>
  )
}

export function ProcessSummaryText({ block, summary }: { block: ChatBlock; summary: string }): ReactElement {
  if (block.kind !== 'tool') return <>{summary}</>
  const path = toolFilePath(block)
  if (!path) return <>{summary}</>
  const index = summary.indexOf(path)
  if (index < 0) return <>{summary}</>
  return (
    <>
      {summary.slice(0, index)}
      <ProcessFileReference path={path}>{path}</ProcessFileReference>
      {summary.slice(index + path.length)}
    </>
  )
}

function readChildLabel(meta: Record<string, unknown>): string {
  const child = meta.child && typeof meta.child === 'object' ? (meta.child as Record<string, unknown>) : null
  if (typeof child?.childLabel === 'string' && child.childLabel.trim()) return child.childLabel.trim()
  return typeof child?.childId === 'string' ? child.childId : ''
}

function RuntimeMetaSources({ sources, t }: { sources: Array<{ title?: string; url?: string }>; t: TranslateFn }): ReactElement {
  return (
    <>
      {sources.slice(0, 4).map((source, index) =>
        source.url ? (
          <a key={`${source.url}-${index}`} href={source.url} target="_blank" rel="noreferrer" className={META_CHIP_CLASS} title={source.url}>
            {t('toolSources')} {index + 1}
            <span className="max-w-32 truncate text-ds-muted">{source.title || source.url}</span>
          </a>
        ) : (
          <span key={`${source.title}-${index}`} className={META_CHIP_CLASS} title={source.title}>
            {t('toolSources')} {index + 1}
          </span>
        )
      )}
    </>
  )
}

export function RuntimeMetaBadges({ block, t }: { block: ChatBlock; t: TranslateFn }): ReactElement | null {
  const meta = block.kind === 'tool' || block.kind === 'approval' || block.kind === 'user' ? block.meta : undefined
  if (!meta) return null
  const sources = readMetaSources(meta)
  const counts: Array<[string, string[]]> = [
    ['toolActiveSkills', readMetaStringArray(meta, 'activeSkillIds')],
    ['toolInjectedMemories', readMetaStringArray(meta, 'injectedMemoryIds')],
    ['toolAttachments', readMetaStringArray(meta, 'attachmentIds')]
  ]
  const childLabel = readChildLabel(meta)
  if (sources.length === 0 && !childLabel && counts.every(([, ids]) => ids.length === 0)) return null
  return (
    <div className="ml-7 mt-1 flex min-w-0 flex-wrap gap-1.5">
      {childLabel ? (
        <span className={META_CHIP_CLASS} title={childLabel}>
          <span>{t('toolChildAgent')}</span>
          <span className="max-w-28 truncate font-mono text-ds-muted">{childLabel}</span>
        </span>
      ) : null}
      {counts.map(([key, ids]) =>
        ids.length > 0 ? (
          <span key={key} className={META_CHIP_CLASS} title={ids.join(', ')}>
            {t(key)} {ids.length}
          </span>
        ) : null
      )}
      <RuntimeMetaSources sources={sources} t={t} />
    </div>
  )
}

function ToolEntryDetail({ detail }: { detail: Extract<ProcessDetail, { kind: 'tool' }> }): ReactElement {
  if (detail.isPatch) return <DiffView patch={detail.text} filePath={detail.filePath} />
  if (detail.isError) {
    return (
      <div className="overflow-hidden rounded-[10px] border border-red-200/80 bg-red-50/80 dark:border-red-800/40 dark:bg-red-500/10">
        {detail.filePath ? (
          <div className="border-b border-red-200/70 bg-red-100/50 px-3 py-1.5 font-mono text-[12px] text-red-700 dark:border-red-800/40 dark:bg-red-500/15 dark:text-red-300">
            {detail.filePath}
          </div>
        ) : null}
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words px-3 py-2.5 font-mono text-[12px] leading-6 text-red-800 dark:text-red-200">
          {detail.text}
        </pre>
      </div>
    )
  }
  return (
    <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-6 text-ds-ink">
      {detail.text}
    </pre>
  )
}

export function ProcessEntryDetail({ block, detail, processing }: { block: ChatBlock; detail: ProcessDetail; processing: boolean }): ReactElement | null {
  if (detail.kind === 'reasoning') {
    return (
      <div className="ds-markdown text-[13.5px] leading-6 text-ds-muted">
        <AssistantMarkdown text={detail.text} streaming={block.id === 'live-reasoning' && processing} />
      </div>
    )
  }
  if (detail.kind === 'assistant') {
    return (
      <div className="ds-markdown ds-chat-answer min-w-0 max-w-full text-ds-ink">
        <AssistantMarkdown text={detail.text} streaming={processing && block.kind === 'assistant' && block.id === 'live-assistant'} />
      </div>
    )
  }
  if (detail.kind === 'tool') return <ToolEntryDetail detail={detail} />
  if (detail.kind === 'text') {
    return <p className="whitespace-pre-wrap text-[13.5px] leading-6 text-ds-muted">{detail.text}</p>
  }
  if ((detail.kind === 'approval' && block.kind === 'approval') || (detail.kind === 'user_input' && block.kind === 'user_input')) {
    return <MessageBubble block={block} nested />
  }
  return null
}
