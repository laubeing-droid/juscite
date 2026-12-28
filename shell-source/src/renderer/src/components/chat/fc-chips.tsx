import type { ReactElement } from 'react'
import type { TFunction } from 'i18next'
import { FileText, MessageSquareQuote, Sparkles, X } from 'lucide-react'
import type { AttachmentReference } from '../../agent/types'
import type { ComposerFileReference } from '../../lib/composer-file-references'
import type { ComposerQuotedRef } from '../../lib/quoted-refs'
import { FileTypeIcon, fileTypeBadgeClass, fileTypeLabel } from '../../lib/file-type-icon'
import type { ComposerSkillSelection } from './composer-skill-selection'
import type { RoutingCandidate } from './fc-types'

export function FcSelectedSkillChip({
  selectedSkill, onRemove, t
}: {
  selectedSkill: ComposerSkillSelection; onRemove?: () => void; t: TFunction
}): ReactElement {
  return (
    <div className="ds-no-drag flex items-center px-1 pb-1">
      <div
        role="status"
        className="inline-flex min-w-0 max-w-full items-center gap-2 rounded-[12px] border border-ds-skill bg-ds-skill-soft px-2.5 py-1.5 text-ds-skill shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
        title={`/skill:${selectedSkill.id}${selectedSkill.description ? ` · ${selectedSkill.description}` : ''}`}
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] bg-ds-skill text-white shadow-sm">
          <Sparkles className="h-3.5 w-3.5" strokeWidth={2} />
        </span>
        <span className="min-w-0">
          <span className="block text-[9.5px] font-bold uppercase leading-3 tracking-[0.04em] opacity-75">
            {t('composerSkillSelectedLabel')}
          </span>
          <span className="block max-w-64 truncate text-[12.5px] font-semibold leading-4">{selectedSkill.name}</span>
        </span>
        {onRemove ? (
          <button
            type="button" onClick={onRemove}
            className="ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ds-skill opacity-75 transition hover:bg-ds-skill-soft hover:opacity-100"
            aria-label={t('composerRemoveSelectedSkill', { name: selectedSkill.name })}
            title={t('composerRemoveSelectedSkill', { name: selectedSkill.name })}
          >
            <X className="h-3.5 w-3.5" strokeWidth={2} />
          </button>
        ) : null}
      </div>
    </div>
  )
}

export function FcRoutingPanel({
  fixedCaseId, candidates, routingSessionKey, onConfirm, onReject
}: {
  fixedCaseId: string; candidates: RoutingCandidate[]; routingSessionKey?: string
  onConfirm: (caseId: string) => void; onReject: (caseId: string) => void
}): ReactElement | null {
  if (!fixedCaseId && candidates.length === 0) return null
  const decide = (caseId: string, decision: 'confirmed' | 'rejected', done: () => void): void => {
    void fetch('/v1/dsh/plugin-api/api/juscite-cases/routing/decide', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionKey: routingSessionKey, caseId, decision })
    }).finally(done)
  }
  return (
    <>
      {fixedCaseId ? (
        <div data-p12-w51-routing-fixed="1" className="mb-1.5 rounded-md border border-ds-border-muted px-2 py-1 text-[11.5px] text-ds-faint">
          本会话已绑定案件：{fixedCaseId}
        </div>
      ) : null}
      {candidates.length > 0 ? (
        <div data-p12-w51-routing-card="1" role="region" aria-label="案件路由确认" className="mb-2 rounded-md border border-ds-border bg-ds-surface p-2 text-[12px]">
          <div className="mb-1 font-medium text-ds-ink">请确认是否绑定候选案件（确认前不注入候选案材料）：</div>
          <ul className="space-y-1">
            {candidates.slice(0, 5).map((c) => (
              <li key={c.caseId} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-ds-faint">{c.caseNo || c.caseId} · {c.party || '—'} · 分数 {c.score}</span>
                <span className="flex gap-1.5">
                  <button type="button" className="rounded border border-ds-border px-2 py-0.5 text-[11px]" onClick={() => decide(c.caseId, 'confirmed', () => onConfirm(c.caseId))}>确认</button>
                  <button type="button" className="rounded border border-ds-border-muted px-2 py-0.5 text-[11px] text-ds-faint" onClick={() => decide(c.caseId, 'rejected', () => onReject(c.caseId))}>拒绝</button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  )
}

export function FcQuotedRefsList({
  quotedRefs, onRemove, t
}: {
  quotedRefs: ComposerQuotedRef[]; onRemove?: (index: number) => void; t: TFunction
}): ReactElement | null {
  if (quotedRefs.length === 0) return null
  return (
    <div className="flex flex-col gap-1.5 px-1">
      {quotedRefs.map((ref, index) => (
        <span
          key={`${ref.sourceThread}-${ref.sourceSeq}-${index}`}
          data-101-quote-chip
          className="ds-no-drag flex max-w-full items-start gap-2 rounded-[12px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_80%,transparent)] px-2.5 py-1.5 text-left"
        >
          <MessageSquareQuote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.8} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="max-w-44 truncate text-[12px] font-semibold text-ds-muted">{ref.sourceTitle?.trim() || t('quoteSourceFallback')}</span>
              <span className="shrink-0 rounded-md border border-ds-border-muted px-1.5 py-0 text-[10.5px] font-semibold text-ds-faint">{t('quoteSeqBadge', { seq: ref.sourceSeq })}</span>
            </span>
            <span className="mt-0.5 block line-clamp-2 text-[12px] leading-4 text-ds-muted">{ref.text}</span>
            {ref.comment?.trim() ? (
              <span className="mt-0.5 block truncate text-[11.5px] leading-4 text-accent">{t('quoteCommentPrefix')}{ref.comment}</span>
            ) : null}
          </span>
          {onRemove ? (
            <button type="button" onClick={() => onRemove(index)} className="mt-0.5 rounded-full p-0.5 text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink" aria-label={t('quoteRemoveChip')} title={t('quoteRemoveChip')}>
              <X className="h-3 w-3" strokeWidth={2} />
            </button>
          ) : null}
        </span>
      ))}
    </div>
  )
}

export function FcFileRefChips({
  fileReferences, onRemove, hasRemoveHandler, t
}: {
  fileReferences: ComposerFileReference[]; onRemove: (relativePath: string) => void; hasRemoveHandler: boolean; t: TFunction
}): ReactElement | null {
  if (fileReferences.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2 px-1">
      {fileReferences.map((reference) => (
        <span
          key={reference.relativePath}
          className="ds-no-drag inline-flex h-7 max-w-full items-center gap-1.5 rounded-lg border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_80%,transparent)] px-2 text-[12px] font-medium text-ds-muted"
          title={reference.relativePath}
        >
          <FileText className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.8} />
          <span className="max-w-52 truncate">{reference.relativePath}</span>
          {hasRemoveHandler ? (
            <button type="button" onClick={() => onRemove(reference.relativePath)} className="rounded-full p-0.5 text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink" aria-label={t('composerRemoveFileReference')} title={t('composerRemoveFileReference')}>
              <X className="h-3 w-3" strokeWidth={2} />
            </button>
          ) : null}
        </span>
      ))}
    </div>
  )
}

export function FcAttachmentChips({
  attachments, error, onRemove, t
}: {
  attachments: AttachmentReference[]; error?: string | null; onRemove?: (id: string) => void; t: TFunction
}): ReactElement | null {
  if (attachments.length === 0 && !error) return null
  return (
    <div className="flex flex-wrap items-center gap-2 px-1">
      {attachments.map((attachment) => {
        const label = attachment.name || attachment.id
        const isImage = attachment.mimeType?.toLowerCase().startsWith('image/') === true || Boolean(attachment.previewUrl)
        if (isImage && attachment.previewUrl) {
          return (
            <span key={attachment.id} className="ds-no-drag relative block h-20 w-20 overflow-hidden rounded-lg border border-ds-border-muted bg-ds-card shadow-sm" title={label}>
              <img src={attachment.previewUrl} alt={label} className="h-full w-full object-cover" />
              {onRemove ? (
                <button type="button" onClick={() => onRemove(attachment.id)} className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-zinc-950 text-white shadow-sm transition hover:bg-zinc-800" aria-label={t('composerRemoveAttachment')} title={t('composerRemoveAttachment')}>
                  <X className="h-3 w-3" strokeWidth={2.2} />
                </button>
              ) : null}
            </span>
          )
        }
        const badge = fileTypeLabel(label)
        return (
          <span key={attachment.id} className="ds-no-drag inline-flex h-8 max-w-full items-center gap-2 rounded-lg border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_80%,transparent)] px-2 text-[12px] font-medium text-ds-muted" title={label}>
            <FileTypeIcon name={label} className="h-4 w-4 shrink-0" />
            <span className="max-w-40 truncate">{label}</span>
            <span className={`inline-flex items-center rounded-[4px] border px-1.5 py-0 text-[10px] font-semibold ${fileTypeBadgeClass(badge)}`}>{badge}</span>
            {onRemove ? (
              <button type="button" onClick={() => onRemove(attachment.id)} className="rounded-full p-0.5 text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink" aria-label={t('composerRemoveAttachment')} title={t('composerRemoveAttachment')}>
                <X className="h-3 w-3" strokeWidth={2} />
              </button>
            ) : null}
          </span>
        )
      })}
      {error ? <span className="min-w-0 break-words text-[12px] font-medium text-red-600 dark:text-red-300">{error}</span> : null}
    </div>
  )
}
