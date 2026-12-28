import type { ReactElement } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { ImageIcon } from 'lucide-react'
import type { AttachmentReference, RuntimeDisclosureMetadata } from '../../agent/types'
import { FileTypeIcon } from '../../lib/file-type-icon'
import { useChatStore } from '../../store/chat-store'
import { getProvider } from '../../agent/registry'
import {
  attachmentTypeLabel,
  isImageAttachment,
  metaAttachmentReferences,
  metaStringArray
} from './tl-bubble-shared'

function useMissingAttachmentMetadata(sourceAttachments: AttachmentReference[]): Record<string, AttachmentReference> {
  const [resolved, setResolved] = useState<Record<string, AttachmentReference>>({})
  const [failed, setFailed] = useState<Record<string, true>>({})
  const missingKey = sourceAttachments
    .filter((a) => (!a.name || !a.mimeType) && !resolved[a.id] && !failed[a.id])
    .map((a) => a.id)
    .join('\n')

  useEffect(() => {
    if (!missingKey) return
    const provider = getProvider()
    const getMetadata = provider.getAttachmentMetadata?.bind(provider)
    if (!getMetadata) return
    let cancelled = false
    const missingIds = missingKey.split('\n').filter(Boolean)
    void Promise.all(
      missingIds.map(async (id) => {
        try {
          const meta = await getMetadata(id)
          return meta
            ? { id, attachment: { id: meta.id, name: meta.name, mimeType: meta.mimeType, width: meta.width, height: meta.height } satisfies AttachmentReference }
            : { id, failed: true as const }
        } catch {
          return { id, failed: true as const }
        }
      })
    ).then((results) => {
      if (cancelled) return
      setResolved((cur) => {
        const next = { ...cur }
        for (const r of results) if ('attachment' in r && r.attachment) next[r.id] = r.attachment
        return next
      })
      setFailed((cur) => {
        const next = { ...cur }
        for (const r of results) if ('failed' in r) next[r.id] = true
        return next
      })
    })
    return () => { cancelled = true }
  }, [missingKey])

  return resolved
}

function useMissingAttachmentPreviews(
  attachments: AttachmentReference[],
  activeThreadId: string | null,
  workspaceRoot: string
): Record<string, string> {
  const [resolved, setResolved] = useState<Record<string, string>>({})
  const [failed, setFailed] = useState<Record<string, true>>({})
  const missingKey = attachments
    .filter((a) => isImageAttachment(a) && !a.previewUrl && !resolved[a.id] && !failed[a.id])
    .map((a) => a.id)
    .join('\n')

  useEffect(() => {
    if (!missingKey) return
    const provider = getProvider()
    if (typeof provider.getAttachmentContent !== 'function') return
    let cancelled = false
    const missingIds = missingKey.split('\n').filter(Boolean)
    void Promise.all(
      missingIds.map(async (id) => {
        try {
          const content = await provider.getAttachmentContent?.(id, {
            ...(activeThreadId ? { threadId: activeThreadId } : {}),
            ...(workspaceRoot ? { workspace: workspaceRoot } : {})
          })
          if (!content || !content.attachment.mimeType.toLowerCase().startsWith('image/')) {
            return { id, failed: true as const }
          }
          return { id, previewUrl: `data:${content.attachment.mimeType};base64,${content.dataBase64}` }
        } catch {
          return { id, failed: true as const }
        }
      })
    ).then((results) => {
      if (cancelled) return
      setResolved((cur) => {
        const next = { ...cur }
        for (const r of results) if ('previewUrl' in r && typeof r.previewUrl === 'string') next[r.id] = r.previewUrl
        return next
      })
      setFailed((cur) => {
        const next = { ...cur }
        for (const r of results) if ('failed' in r) next[r.id] = true
        return next
      })
    })
    return () => { cancelled = true }
  }, [activeThreadId, missingKey, workspaceRoot])

  return resolved
}

function AttachmentTile({ attachment, previewUrl }: { attachment: AttachmentReference; previewUrl?: string }): ReactElement {
  const title = attachment.name || attachment.id
  const showImage = isImageAttachment(attachment) && previewUrl
  return (
    <span
      className={`${showImage ? 'block h-28 w-36 overflow-hidden' : 'inline-flex h-8 max-w-72 items-center gap-1.5 px-2.5'} rounded-[14px] border border-ds-border-muted bg-ds-card text-[12px] font-medium text-ds-muted shadow-sm`}
      title={title}
    >
      {showImage ? (
        <span className="relative block h-full w-full">
          <img src={previewUrl} alt={title} className="h-full w-full object-cover" loading="lazy" />
          <span className="absolute bottom-1 right-1 shrink-0 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white/90 backdrop-blur-sm">
            {attachmentTypeLabel(attachment)}
          </span>
        </span>
      ) : !isImageAttachment(attachment) ? (
        <>
          <FileTypeIcon name={title} className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{title}</span>
          <span className="shrink-0 rounded bg-ds-subtle px-1.5 py-0.5 text-[10px] font-semibold leading-none text-ds-faint">
            {attachmentTypeLabel(attachment)}
          </span>
        </>
      ) : (
        <span className="flex h-full w-full items-center justify-center text-ds-faint">
          <ImageIcon className="h-7 w-7" strokeWidth={1.6} />
        </span>
      )}
    </span>
  )
}

export function UserAttachmentPreviews({ meta }: { meta?: RuntimeDisclosureMetadata }): ReactElement | null {
  const activeThreadId = useChatStore((s) => s.activeThreadId)
  const workspaceRoot = useChatStore((s) => s.workspaceRoot)
  const sourceAttachments = useMemo(() => {
    const byId = new Map<string, AttachmentReference>()
    for (const attachment of metaAttachmentReferences(meta)) byId.set(attachment.id, attachment)
    for (const id of metaStringArray(meta, 'attachmentIds')) if (!byId.has(id)) byId.set(id, { id })
    return [...byId.values()]
  }, [meta])
  const resolvedMetadata = useMissingAttachmentMetadata(sourceAttachments)
  const attachments = useMemo(
    () => sourceAttachments.map((a) => ({ ...(resolvedMetadata[a.id] ?? {}), ...a })),
    [resolvedMetadata, sourceAttachments]
  )
  const resolvedPreviews = useMissingAttachmentPreviews(attachments, activeThreadId, workspaceRoot)
  if (attachments.length === 0) return null
  return (
    <div className="mb-2 flex min-w-0 justify-end">
      <div className="flex max-w-[80%] flex-wrap justify-end gap-2">
        {attachments.map((attachment) => (
          <AttachmentTile
            key={attachment.id}
            attachment={attachment}
            previewUrl={attachment.previewUrl ?? resolvedPreviews[attachment.id]}
          />
        ))}
      </div>
    </div>
  )
}
