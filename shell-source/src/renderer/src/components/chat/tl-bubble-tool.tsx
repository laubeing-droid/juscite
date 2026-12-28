import type { ReactElement } from 'react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, FileEdit, Terminal, Wrench } from 'lucide-react'
import type { ChatBlock, DocumentCitationSource, ToolBlock } from '../../agent/types'
import { extractUnifiedDiffText } from '../../lib/diff-stats'
import { SlotOutlet } from '../../slots/SlotOutlet'
import { DiffView } from '../DiffView'
import { AssistantMarkdown } from './AssistantMarkdown'
import { readNumber, formatDuration } from './message-timeline-tools'
import { CITATION_TYPES, CopyFeedbackButton, metaString, RuntimeMetaChips } from './tl-bubble-shared'

const CitationPdf = lazy(() => import('../knowledge-base/PdfJsPreview').then((m) => ({ default: m.PdfJsPreview })))
type CitationPreview = DocumentCitationSource & { pdfBase64?: string; preview?: { cell?: string; text: string }[] }

const CITATION_REASONS: Record<string, string> = {
  citation_read_failed: '提取失败',
  citation_extraction_failed: '提取失败',
  citation_needs_ocr: '缺文字层，定位不可用',
  citation_not_found: '指定位置未找到引文',
  citation_ambiguous: '引文多处重复，需人工选择',
  historical_revision_unavailable: '该版本已不可读，未按新版替换',
  citation_width_candidate: '仅宽窄字符近似',
  citation_noncontiguous: '两页命中不连续，未按逐字引文确认',
  citation_case_denied: '材料不可用',
  citation_cell_invalid: '格址无效',
  citation_sheet_missing: '工作表不存在'
}

function CitationGroupDetails({
  refs,
  onOpen
}: {
  refs: DocumentCitationSource[]
  onOpen: (refItem: DocumentCitationSource) => void
}): ReactElement {
  return (
    <>
      {Object.entries(CITATION_TYPES).map(([kind, label]) => {
        const group = refs.filter((r) => r.kind === kind)
        return group.length ? (
          <details open key={kind}>
            <summary>{label} · {group.length}</summary>
            {group.map((r, i) => (
              <div key={JSON.stringify([r.sourceId, r.revision, r.ref, i])} className="my-2 border-l pl-3">
                <button type="button" className="underline" onClick={() => onOpen(r)}>
                  [{r.ref}] {r.title || r.sourceId || '未绑定'} · {r.revision ?? '版本未知'}
                  {r.locator.page ? ' · 顺序页 ' + r.locator.page + (r.locator.printPage ? '（印刷页 ' + r.locator.printPage + '）' : '') : ''}
                  {r.locator.sheet ? ' · ' + r.locator.sheet + '!' + (r.locator.mergedRange || r.locator.cell) : ''}
                </button>
                <p>{r.quote}</p>
                <p>来源 {r.sourceRead ? '已读取' : 'UNKNOWN'} · 逐字 {r.verifyStatus === 'verified' ? '命中' : 'UNKNOWN'} · 法源效力 {r.legalEffect} · 法律结论 UNKNOWN</p>
                {r.reason && <p>{CITATION_REASONS[r.reason] ?? r.reason}</p>}
              </div>
            ))}
          </details>
        ) : null
      })}
    </>
  )
}

function downloadMarkdownReply(text: string): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
  a.download = '答复.md'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function CitationPreviewPanel({ selected }: { selected: CitationPreview }): ReactElement {
  return (
    <div>
      {selected.preview?.map((p, i) => <pre key={i} className="whitespace-pre-wrap">{p.cell} {p.text}</pre>)}
      {selected.pdfBase64 && (
        <Suspense fallback="载入原页…">
          <CitationPdf
            key={JSON.stringify([selected.sourceId, selected.revision])}
            sourceId={selected.sourceId}
            revision={selected.revision}
            fileName={selected.sourceId}
            base64Content={selected.pdfBase64}
            initialPage={selected.locator.page}
            endPage={selected.locator.endPage}
            initialQuote={selected.quote}
          />
        </Suspense>
      )}
    </div>
  )
}

export function CitationAnswer({
  block,
  text,
  streaming
}: {
  block: Extract<ChatBlock, { kind: 'assistant' }>
  text: string
  streaming: boolean
}): ReactElement {
  const [selected, setSelected] = useState<CitationPreview>()
  const [notice, setNotice] = useState('')
  const request = useRef(0)
  const refs = block.refs ?? []
  const payload = (r: DocumentCitationSource) => ({ ...r, sourceID: r.sourceId })
  const open = async (r: DocumentCitationSource) => {
    const sequence = ++request.current
    setSelected(undefined)
    if (!r.sourceId || !r.revision) { setNotice('未绑定材料版本，不能定位'); return }
    setNotice('正在回读指定版本…')
    try {
      const response = await window.dsGui.runtimeRequest(
        '/v1/dsh/plugin-api/api/juscite-docs/citations/verify',
        'POST',
        JSON.stringify({ caseId: r.caseId, refs: [payload(r)], preview: true })
      )
      if (sequence !== request.current) return
      const row = JSON.parse(response.body).refs?.[0]
      if (!response.ok || !row?.sourceRead) throw new Error(CITATION_REASONS[row?.reason] ?? '材料版本不可用')
      setSelected({ ...r, ...row })
      setNotice(row.reason ? CITATION_REASONS[row.reason] ?? row.reason : '已读取该版本，法律结论未核')
    } catch (error) {
      if (sequence === request.current) setNotice(error instanceof Error ? error.message : '读取失败')
    }
  }
  return (
    <>
      <AssistantMarkdown text={text} streaming={streaming} refs={refs} onCitation={open} />
      {refs.length > 0 && (
        <section aria-label="引文核对" className="mt-3 text-sm">
          <CitationGroupDetails refs={refs} onOpen={(r) => void open(r)} />
          <p role="status">{notice}</p>
          {selected && <CitationPreviewPanel selected={selected} />}
          {!streaming && (
            <>
              <button type="button" onClick={() => downloadMarkdownReply(text)}>导出正文</button>
              <CopyFeedbackButton text={JSON.stringify({ caseId: refs[0]?.caseId, refs: refs.map(payload) })} />
              <span>复制引用到文书引证面板</span>
            </>
          )}
        </section>
      )}
    </>
  )
}

function ToolEntryTechBadges({ meta }: { meta?: Record<string, unknown> }): ReactElement {
  const { t } = useTranslation('common')
  const exitCode = readNumber(meta, 'exit_code')
  const durationMs = readNumber(meta, 'duration_ms')
  const sessionId = metaString(meta, 'session_id')
  const sessionStatus = metaString(meta, 'status')
  return (
    <>
      {typeof exitCode === 'number' ? (
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-mono ${exitCode === 0 ? 'bg-ds-success-soft text-ds-success' : 'bg-ds-danger-soft text-ds-danger'}`}>
          exit {exitCode}
        </span>
      ) : null}
      {sessionId ? (
        <span className="rounded-full bg-ds-card px-2 py-0.5 text-[11px] font-mono text-ds-muted" title={sessionId}>
          {sessionStatus === 'running' ? t('inspectorStatusRunning') : sessionStatus || 'session'} {sessionId.slice(0, 12)}
        </span>
      ) : null}
      {typeof durationMs === 'number' ? (
        <span className="rounded-full bg-ds-card px-2 py-0.5 text-[11px] font-mono text-ds-muted">
          {formatDuration(durationMs)}
        </span>
      ) : null}
    </>
  )
}

export function ToolEntry({ block }: { block: ToolBlock; nested?: boolean }): ReactElement {
  const { t } = useTranslation('common')
  const [open, setOpen] = useState(false)
  useEffect(() => { setOpen(block.status === 'running') }, [block.status, block.id])
  const effectiveOpen = block.status === 'running' ? true : open
  const tone = block.status === 'running'
    ? 'border-amber-300/80 bg-amber-500/10 text-amber-950 dark:border-amber-800/50 dark:bg-amber-950/30 dark:text-amber-100'
    : 'border-ds-border bg-ds-subtle text-ds-ink'
  const Icon = block.toolKind === 'file_change' ? FileEdit : block.toolKind === 'command_execution' ? Terminal : Wrench
  const kindLabel = block.toolKind === 'file_change' ? t('toolKindFile') : block.toolKind === 'command_execution' ? t('toolKindCommand') : t('toolKindTool')
  const hasDetail = !!(block.detail && block.detail.trim().length > 0)
  const patchText = block.toolKind === 'file_change' ? extractUnifiedDiffText(block.detail) : undefined
  const canExpand = hasDetail || block.status === 'running'
  const toolName = metaString(block.meta, 'toolName')

  return (
    <div className={`rounded-[22px] border shadow-[0_12px_30px_rgba(86,103,136,0.04)] ${tone}`}>
      <button
        type="button"
        onClick={() => { if (canExpand && block.status !== 'running') setOpen((v) => !v) }}
        className={`flex w-full items-start gap-2 px-4 py-3 text-left text-[13.5px] leading-6 ${canExpand && block.status !== 'running' ? 'cursor-pointer' : 'cursor-default'}`}
      >
        <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-80" strokeWidth={1.75} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-semibold uppercase tracking-[0.12em] text-[11px] opacity-75">{kindLabel}</span>
            {block.status === 'running' ? (
              <span className="rounded-full bg-amber-200/40 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-700/30 dark:text-amber-100">
                {t('inspectorStatusRunning')}
              </span>
            ) : null}
            {effectiveOpen ? <ToolEntryTechBadges meta={block.meta} /> : null}
          </div>
          <div className="mt-0.5 break-words">
            {block.filePath ? <span className="font-mono text-[12px] opacity-90">{block.filePath} — </span> : null}
            <span>{block.summary}</span>
          </div>
          <RuntimeMetaChips meta={block.meta} />
        </div>
        {canExpand ? (
          effectiveOpen ? <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-70" strokeWidth={1.75} />
            : <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-70" strokeWidth={1.75} />
        ) : null}
      </button>
      {effectiveOpen && hasDetail ? (
        <div className="ds-panel-strip min-w-0 border-t border-[color-mix(in_srgb,var(--ds-border-muted)_60%,transparent)] px-4 py-3">
          {patchText !== undefined ? <DiffView patch={patchText} filePath={block.filePath} />
            : <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-6 text-ds-ink">{block.detail}</pre>}
        </div>
      ) : null}
      <SlotOutlet
        slot="tool.call.toolview"
        keyedValue={toolName || undefined}
        ownerProps={{ toolName: toolName || null, status: block.status, toolKind: block.toolKind ?? null, summary: block.summary, filePath: block.filePath ?? null, meta: block.meta ?? null }}
      />
    </div>
  )
}

export function TextCardEntry({ block }: { block: ToolBlock }): ReactElement {
  const { t } = useTranslation('common')
  const raw = block.meta?.textCard
  const card = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { cardId?: string; title?: string; text: string }) : undefined
  const text = card && typeof card.text === 'string' && card.text ? card.text : (block.detail ?? '')
  return (
    <div data-card-id={card?.cardId ?? metaString(block.meta, 'callId') ?? block.id} className="rounded-[22px] border border-ds-border bg-ds-card px-4 py-3 shadow-[0_12px_30px_rgba(86,103,136,0.04)]">
      {card?.title ? <div className="text-[13px] font-semibold text-ds-ink">{card.title}</div> : null}
      <div className="mt-1 max-h-96 overflow-auto whitespace-pre-wrap break-words text-[13px] leading-6 text-ds-ink">{text}</div>
      <div className="mt-2 flex items-center justify-end"><CopyFeedbackButton text={text} /></div>
      {block.status === 'error' ? <p className="mt-1 text-[12px] text-ds-muted">{t('userInputFailed')}</p> : null}
    </div>
  )
}
