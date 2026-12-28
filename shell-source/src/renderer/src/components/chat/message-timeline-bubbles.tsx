import type { ReactElement } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useTranslation } from 'react-i18next'
import type { ChatBlock } from '../../agent/types'
import { stripModelProtocolContent } from '../../lib/model-protocol-content'
import { CopyFeedbackButton, formatMessageDateTime, MarkdownBlock, metaString } from './tl-bubble-shared'
import { UserMessageBubble } from './tl-bubble-user'
import { UserInputBubble } from './tl-bubble-user-input'
import { ApprovalBubble } from './tl-bubble-approval'
import { CitationAnswer, TextCardEntry, ToolEntry } from './tl-bubble-tool'

export { ApprovalBubble } from './tl-bubble-approval'

function AssistantMessageBubble({ block }: { block: Extract<ChatBlock, { kind: 'assistant' }> }): ReactElement {
  const { i18n } = useTranslation('common')
  const streaming = block.id === 'live-assistant'
  const displayText = stripModelProtocolContent(block.text)
  const createdAtLabel = block.createdAt ? formatMessageDateTime(block.createdAt, i18n.language) : null
  return (
    <div data-message-anchor={streaming ? undefined : block.id} className="group/message flex min-w-0 max-w-full flex-col">
      <div className="ds-markdown ds-chat-answer min-w-0 max-w-full text-ds-ink">
        <CitationAnswer block={block} text={displayText} streaming={streaming} />
      </div>
      {!streaming ? (
        <div className="mt-1 flex min-h-5 min-w-0 items-center justify-between gap-3 text-[11.5px] text-ds-faint opacity-0 transition duration-150 group-hover/message:opacity-100">
          <span className="min-w-0 truncate">{createdAtLabel ?? ''}</span>
          <CopyFeedbackButton text={displayText} />
        </div>
      ) : null}
    </div>
  )
}

function SystemMessageBubble({ block }: { block: Extract<ChatBlock, { kind: 'system' }> }): ReactElement {
  const tone = block.severity === 'error'
    ? 'border-red-300/80 bg-red-500/10 text-red-800 dark:border-red-800/60 dark:bg-red-950/35 dark:text-red-200'
    : block.severity === 'warning'
      ? 'border-amber-300/80 bg-amber-500/10 text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-100'
      : 'border-ds-border bg-ds-subtle text-ds-muted'
  return (
    <div className={`rounded-[18px] border px-3 py-2 text-[13.5px] leading-6 ${tone}`}>
      <MarkdownBlock text={block.text} />
      {block.code ? <p className="mt-1 font-mono text-[11px] opacity-70">{block.code}</p> : null}
    </div>
  )
}

export function MessageBubble({ block, nested = false }: { block: ChatBlock; nested?: boolean }): ReactElement {
  if (block.kind === 'user') return <UserMessageBubble block={block} />
  if (block.kind === 'assistant') return <AssistantMessageBubble block={block} />
  if (block.kind === 'reasoning') {
    return (
      <div className="ds-card-soft rounded-[20px] px-4 py-3 text-[13.5px] leading-6 text-ds-muted">
        <div className="ds-markdown">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{block.text}</ReactMarkdown>
        </div>
      </div>
    )
  }
  if (block.kind === 'tool') {
    return metaString(block.meta, 'toolName') === 'create_text_card'
      ? <TextCardEntry block={block} />
      : <ToolEntry block={block} nested={nested} />
  }
  if (block.kind === 'user_input') return <UserInputBubble block={block} />
  if (block.kind === 'approval') return <ApprovalBubble block={block} />
  if (block.kind === 'compaction') {
    return (
      <div className="ds-card-soft rounded-[18px] px-3 py-2 text-[13.5px] text-ds-muted">
        <MarkdownBlock text={block.detail || block.summary} />
      </div>
    )
  }
  if (block.kind === 'review') {
    return (
      <div className="ds-card-soft rounded-[18px] px-3 py-2 text-[13.5px] text-ds-muted">
        <MarkdownBlock text={block.reviewText || block.title} />
      </div>
    )
  }
  if (block.kind === 'system') return <SystemMessageBubble block={block} />
  return <></>
}
