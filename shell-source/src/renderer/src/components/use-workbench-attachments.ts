import { useEffect, useRef, useState } from 'react'
import type { AttachmentReference, NormalizedThread, RuntimeConnectionStatus } from '../agent/types'
import type { CoreRuntimeInfoJson, CoreRuntimeSkillJson } from '../agent/juscite-contract'
import type { AppRoute } from '../store/chat-store-types'
import { getProvider } from '../agent/registry'
import { isChatAttachmentUploadEnabled, resolveChatAttachmentCapabilities } from '../lib/attachment-upload-availability'
import { isImageFile, resolveAttachmentMimeType, resolveAttachmentUploadName, uploadAttachmentWithMemoryFallback } from '../lib/image-attachment-upload'
import { mergeComposerFileReferences } from '../lib/composer-file-references'
import type { ComposerFileReference } from './chat/FloatingComposer'
import type { ComposerQuotedRef } from '../lib/quoted-refs'
import { clipboardImageToFile, mergeSkillCommands, useComposerItems } from './workbench-helpers'

function useRuntimeInfoAndSkills(runtimeConnection: RuntimeConnectionStatus, activeSkillWorkspace: string) {
  const [runtimeInfo, setRuntimeInfo] = useState<CoreRuntimeInfoJson | null>(null)
  const [runtimeSkills, setRuntimeSkills] = useState<CoreRuntimeSkillJson[]>([])

  useEffect(() => {
    let cancelled = false
    const ready = runtimeConnection === 'ready'
    if (!ready) setRuntimeInfo(null)
    const provider = getProvider()
    const localTask = typeof window !== 'undefined' && typeof window.dsGui?.listSkills === 'function'
      ? window.dsGui.listSkills(activeSkillWorkspace || undefined)
      : Promise.resolve({ ok: true as const, skills: [], validationErrors: [] })
    void Promise.allSettled([ready && provider.getRuntimeInfo ? provider.getRuntimeInfo() : Promise.resolve(null), ready && provider.listSkills ? provider.listSkills() : Promise.resolve([]), localTask])
      .then(([rt, sk, loc]) => {
        if (cancelled) return
        setRuntimeInfo(rt.status === 'fulfilled' ? rt.value : null)
        setRuntimeSkills(mergeSkillCommands(sk.status === 'fulfilled' ? sk.value : [], loc.status === 'fulfilled' && loc.value.ok ? loc.value.skills : []))
      })
      .catch(() => { if (!cancelled) { if (!ready) setRuntimeInfo(null); setRuntimeSkills([]) } })
    return () => { cancelled = true }
  }, [activeSkillWorkspace, runtimeConnection])

  useEffect(() => {
    if (runtimeConnection !== 'ready' || runtimeInfo) return
    const provider = getProvider(); if (!provider.getRuntimeInfo) return
    let cancelled = false, timer: ReturnType<typeof setTimeout> | undefined, attempt = 0
    const refresh = async (): Promise<void> => {
      try { const info = await provider.getRuntimeInfo?.(); if (!cancelled && info) setRuntimeInfo(info) }
      catch { attempt += 1; if (!cancelled && attempt < 4) timer = setTimeout(() => void refresh(), 500 * (2 ** (attempt - 1))) }
    }
    timer = setTimeout(() => void refresh(), 500)
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [runtimeConnection, runtimeInfo])

  return { runtimeInfo, setRuntimeInfo, runtimeSkills }
}

async function uploadFilesBatch(
  files: File[], capabilities: NonNullable<Awaited<ReturnType<typeof resolveChatAttachmentCapabilities>>>['capabilities'],
  provider: ReturnType<typeof getProvider>, activeThreadId: string | null, workspace: string | undefined
): Promise<AttachmentReference[]> {
  const uploaded: AttachmentReference[] = []
  for (const file of files) {
    const scope = { ...(activeThreadId ? { threadId: activeThreadId } : {}), ...(workspace ? { workspace } : {}) }
    const { attachment, prepared } = await uploadAttachmentWithMemoryFallback(file, capabilities, provider, { name: resolveAttachmentUploadName(file), mimeType: resolveAttachmentMimeType(file), ...scope })
    uploaded.push({
      id: attachment.id, name: attachment.name, mimeType: attachment.mimeType, width: attachment.width, height: attachment.height,
      ...(prepared?.previewUrl ? { previewUrl: prepared.previewUrl } : {}),
      ...(!prepared && isImageFile(file) ? { previewUrl: URL.createObjectURL(file) } : {})
    })
  }
  return uploaded
}

export function useWorkbenchAttachments(params: {
  inputKey: string; activeThreadId: string | null; threads: NormalizedThread[]; workspaceRoot: string
  activeSkillWorkspace: string; runtimeConnection: RuntimeConnectionStatus; route: AppRoute; mode: 'plan' | 'agent'
  t: (k: string) => string
}) {
  const { inputKey, activeThreadId, threads, workspaceRoot, activeSkillWorkspace, runtimeConnection, route, mode, t } = params
  const { runtimeInfo, setRuntimeInfo, runtimeSkills } = useRuntimeInfoAndSkills(runtimeConnection, activeSkillWorkspace)
  const [composerAttachments, setComposerAttachments] = useComposerItems<AttachmentReference>(inputKey)
  const [composerFileReferences, setComposerFileReferences] = useComposerItems<ComposerFileReference>(inputKey)
  const [composerQuotedRefs, setComposerQuotedRefs] = useComposerItems<ComposerQuotedRef>(inputKey)
  const [attachmentUploadBusy, setAttachmentUploadBusy] = useState(false)
  const [attachmentUploadError, setAttachmentUploadError] = useState<string | null>(null)
  const attachmentsRef = useRef<AttachmentReference[]>([])
  attachmentsRef.current = composerAttachments

  useEffect(() => () => { for (const a of attachmentsRef.current) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl) }, [])
  useEffect(() => { if (route !== 'chat') setComposerFileReferences([]) }, [route, setComposerFileReferences])

  const attachmentUploadEnabled = isChatAttachmentUploadEnabled({ runtimeConnection, route, mode, attachmentStoreAvailable: runtimeInfo?.capabilities.attachments.available })
  const webAccessAvailable = runtimeInfo?.capabilities.web.fetch.available === true || runtimeInfo?.capabilities.web.search.available === true

  const handlePickAttachments = async (files: File[], currentThread?: () => boolean): Promise<boolean | void> => {
    if (!files.length || !attachmentUploadEnabled) return
    const provider = getProvider()
    if (typeof provider.uploadAttachment !== 'function' && typeof provider.uploadAttachmentFile !== 'function') { setAttachmentUploadError(t('composerAttachmentUnavailable')); return }
    setAttachmentUploadBusy(true); setAttachmentUploadError(null)
    try {
      const resolved = await resolveChatAttachmentCapabilities({ cached: runtimeInfo?.capabilities.attachments, loadRuntimeInfo: provider.getRuntimeInfo ? () => provider.getRuntimeInfo!() : undefined })
      if (!resolved) { setAttachmentUploadError(t('composerAttachmentUnavailable')); return }
      if (resolved.runtimeInfo) setRuntimeInfo(resolved.runtimeInfo)
      if (currentThread && !currentThread()) return false
      const ws = threads.find((th) => th.id === activeThreadId)?.workspace || workspaceRoot || undefined
      const uploaded = await uploadFilesBatch(files, resolved.capabilities, provider, activeThreadId, ws)
      if (!uploaded.length) return
      if (currentThread && !currentThread()) return false
      setComposerAttachments((cur) => { const m = new Map(cur.map((a) => [a.id, a])); for (const a of uploaded) m.set(a.id, a); return [...m.values()] })
      return true
    } catch (e) { setAttachmentUploadError(e instanceof Error ? e.message : String(e)) }
    finally { setAttachmentUploadBusy(false) }
  }

  return {
    runtimeInfo, runtimeSkills, composerAttachments, setComposerAttachments, composerFileReferences, setComposerFileReferences,
    composerQuotedRefs, setComposerQuotedRefs, attachmentUploadEnabled, attachmentUploadBusy, attachmentUploadError, webAccessAvailable,
    handlePickAttachments,
    clearComposerAttachments: () => setComposerAttachments((c) => { for (const a of c) if (a.previewUrl) { URL.revokeObjectURL(a.previewUrl); a.previewUrl = undefined } return [] }),
    removeComposerAttachment: (id: string) => setComposerAttachments((c) => { const rem = c.find((a) => a.id === id); if (rem?.previewUrl) { URL.revokeObjectURL(rem.previewUrl); rem.previewUrl = undefined } return c.filter((a) => a.id !== id) }),
    clearComposerFileReferences: () => setComposerFileReferences([]),
    addComposerFileReference: (ref: ComposerFileReference) => setComposerFileReferences((c) => mergeComposerFileReferences(c, ref)),
    removeComposerFileReference: (rel: string) => { const k = rel.trim().replaceAll('\\', '/').replace(/\/+/g, '/').toLowerCase(); setComposerFileReferences((c) => c.filter((r) => r.relativePath.trim().replaceAll('\\', '/').replace(/\/+/g, '/').toLowerCase() !== k)) },
    handlePasteClipboardImage: async (opts: { silentNoImage?: boolean } = {}) => {
      if (!attachmentUploadEnabled) return
      if (typeof window.dsGui?.readClipboardImage !== 'function') { setAttachmentUploadError(t('composerAttachmentUnavailable')); return }
      const img = await window.dsGui.readClipboardImage()
      if (!img.ok) { if (!opts.silentNoImage) setAttachmentUploadError(img.message); return }
      await handlePickAttachments([clipboardImageToFile(img)])
    },
    handlePasteLongText: async (text: string) => { if (attachmentUploadEnabled && text.trim()) await handlePickAttachments([new File([text.trim()], '粘贴文本.txt', { type: 'text/plain' })]) }
  }
}
