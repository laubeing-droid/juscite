import {
  useCallback, useEffect, useRef, useState,
  type ChangeEvent, type ClipboardEvent as ReactClipboardEvent, type DragEvent as ReactDragEvent, type ReactElement
} from 'react'
import { File as FileIcon, Folder, ListTodo, Plus, Target } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { LocalPathHintCandidate, LocalPathHintResult } from '@shared/ds-gui-api'
import { SlotOutlet } from '../../slots/SlotOutlet'
import { useChatStore } from '../../store/chat-store'
import { relativeWorkspacePath } from '../../lib/composer-file-references'
import { RichMessageComposer } from './RichMessageComposer'
import { threadUsageRefreshKey, useThreadUsageState } from '../../hooks/use-thread-usage'
import { FloatingComposerQueuedMessages } from './FloatingComposerQueuedMessages'
import { useComposerDraft } from './use-composer-draft'
import type { ComposerTransferItem, FloatingComposerProps } from './fc-types'
import {
  useComposerDerived, useComposerRefs, useComposerSideEffects, useComposerStoreSlice,
  useFileMentionState, useGoalElapsedSeconds, useSlashState
} from './fc-hooks'
import { useComposerInputHandlers, useComposerSubmitActions } from './fc-interactions'
import { FcOverlays } from './fc-menus'
import { FcAttachmentChips, FcFileRefChips, FcQuotedRefsList, FcRoutingPanel, FcSelectedSkillChip } from './fc-chips'
import { FcFooter, FcToolbarEnd } from './fc-toolbar-footer'

export type { DraftBridge } from './fc-types'
export { parseBtwCommand, parseCompactCommand, parseGoalCommand } from './floating-composer-commands'
export type { ComposerFileReference } from '../../lib/composer-file-references'

export type ComposerImageTransferSource = {
  files?: ArrayLike<File> | null
  items?: ArrayLike<ComposerTransferItem> | null
}
export type ComposerClipboardImageSource = ComposerImageTransferSource & {
  getData?: (format: string) => string
}

const IMAGE_EXT_MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.bmp': 'image/bmp', '.avif': 'image/avif', '.heic': 'image/heic', '.heif': 'image/heif'
}

function arrayLikeValues<T>(value: ArrayLike<T> | null | undefined): T[] {
  if (!value) return []
  const out: T[] = []
  for (let i = 0; i < value.length; i += 1) { if (value[i]) out.push(value[i]) }
  return out
}

function isImageMimeType(value: string | undefined): boolean {
  return value?.toLowerCase().startsWith('image/') === true
}

function normalizedImageFile(file: File, mimeTypeHint?: string): File | null {
  const lower = file.name?.toLowerCase() ?? ''
  const extKey = Object.keys(IMAGE_EXT_MIME).find((ext) => lower.endsWith(ext))
  const mimeType = isImageMimeType(file.type) ? file.type : isImageMimeType(mimeTypeHint) ? mimeTypeHint : (extKey ? IMAGE_EXT_MIME[extKey] : undefined)
  if (!mimeType) return null
  return file.type === mimeType ? file : new File([file], file.name || 'image', { type: mimeType, lastModified: file.lastModified })
}

function filesFromTransfer(source: ComposerImageTransferSource | null | undefined): File[] {
  if (!source) return []
  const files: File[] = []
  const seen = new Set<File>()
  for (const item of arrayLikeValues(source.items)) {
    if (item.kind && item.kind !== 'file') continue
    const file = item.getAsFile?.()
    if (file && !seen.has(file)) { seen.add(file); files.push(normalizedImageFile(file, item.type) ?? file) }
  }
  for (const file of arrayLikeValues(source.files)) {
    if (file && !seen.has(file)) { seen.add(file); files.push(normalizedImageFile(file) ?? file) }
  }
  return files
}

export function attachmentFilesFromTransfer(source: ComposerImageTransferSource | null | undefined): File[] {
  return filesFromTransfer(source)
}

function transferHasFiles(source: ComposerImageTransferSource | null | undefined): boolean {
  if (!source) return false
  if (arrayLikeValues(source.files).length > 0) return true
  return arrayLikeValues(source.items).some((item) => (!item.kind || item.kind === 'file') && item.getAsFile?.() !== null)
}

export function fileTransferHasFiles(source: ComposerImageTransferSource | null | undefined): boolean {
  return transferHasFiles(source)
}

export function imageFilesFromTransfer(source: ComposerImageTransferSource | null | undefined): File[] {
  return filesFromTransfer(source).filter((file) => normalizedImageFile(file) !== null)
}

export function imageTransferHasImages(source: ComposerImageTransferSource | null | undefined): boolean {
  if (!source) return false
  if (arrayLikeValues(source.files).some((file) => normalizedImageFile(file) !== null)) return true
  return arrayLikeValues(source.items).some((item) => (!item.kind || item.kind === 'file') && isImageMimeType(item.type))
}

const COMPOSER_PASTE_TEXT_ATTACHMENT_MIN_CHARS = 200

export function handleComposerAttachmentPaste({
  canPickAttachment, clipboardData, preventDefault, onPickAttachments, onPasteClipboardImage,
  onPasteLongText, textAttachmentMinChars = COMPOSER_PASTE_TEXT_ATTACHMENT_MIN_CHARS
}: {
  canPickAttachment: boolean; clipboardData: ComposerClipboardImageSource; preventDefault: () => void
  onPickAttachments?: (files: File[]) => void
  onPasteClipboardImage?: (options?: { silentNoImage?: boolean }) => void | Promise<void>
  onPasteLongText?: (text: string) => void | Promise<void>; textAttachmentMinChars?: number
}): boolean {
  if (!canPickAttachment || (!onPickAttachments && !onPasteClipboardImage && !onPasteLongText)) return false
  const files = filesFromTransfer(clipboardData)
  const rawText = clipboardData.getData?.('text/plain') ?? ''
  const plainText = rawText.trim()
  if (onPasteLongText && plainText.length >= textAttachmentMinChars) {
    preventDefault(); void onPasteLongText(plainText); return true
  }
  if (files.length > 0) { preventDefault(); onPickAttachments?.(files); return true }
  if (!onPasteClipboardImage) return false
  const shouldPreventDefault = rawText.length === 0 || imageTransferHasImages(clipboardData)
  if (shouldPreventDefault) preventDefault()
  void onPasteClipboardImage({ silentNoImage: !shouldPreventDefault })
  return shouldPreventDefault
}

export const handleComposerImagePaste = handleComposerAttachmentPaste

export function formatGoalElapsedSeconds(seconds: number): string {
  const value = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  if (value < 60) return `${value}s`
  const mins = Math.floor(value / 60)
  const remSec = value % 60
  if (value < 3600) return remSec === 0 ? `${mins}m` : `${mins}m ${remSec}s`
  const hrs = Math.floor(value / 3600)
  const remMin = Math.floor((value % 3600) / 60)
  return remMin === 0 ? `${hrs}h` : `${hrs}h ${remMin}m`
}

export function FloatingComposer(props: FloatingComposerProps): ReactElement {
  const { t, i18n } = useTranslation('common')
  const store = useComposerStoreSlice()
  const [composerMenuOpen, setComposerMenuOpen] = useState(false)
  const [goalPanelOpen, setGoalPanelOpen] = useState(false)
  const [composerCursor, setComposerCursor] = useState(() => props.input.length)
  const [interruptChoice, setInterruptChoice] = useState<'queue' | 'guide'>('queue')
  const refs = useComposerRefs()
  const derived = useComposerDerived(props, store, goalPanelOpen, t)
  const draft = useComposerDraft({ input: props.input, canCompose: derived.canCompose })
  const pathHint = useLocalPathHint(props.input, derived.canCompose)
  const slash = useSlashState(props, derived, store, t)
  const mention = useFileMentionState(props, derived, slash.slashQuery, composerCursor, composerMenuOpen, goalPanelOpen)
  const submit = useComposerSubmitActions({ props, derived, store, draft, slash, goalPanelOpen, setGoalPanelOpen })
  const handlers = useComposerInputHandlers({ props, derived, draft, slash, mention, setComposerCursor, pathHint, handlePrimaryAction: submit.handlePrimaryAction })
  const voice = useComposerVoiceBridge(store.activeThreadId, props.input, props.setInput, draft.textareaRef)
  const goalElapsed = formatGoalElapsedSeconds(useGoalElapsedSeconds(props.busy, store.activeThreadGoal))
  const usageState = useThreadUsageState(store.activeThreadId, derived.showThreadUsageFooter, threadUsageRefreshKey(props.busy, store.usageRefreshKey))
  const closeOverlays = useCallback(() => { setComposerMenuOpen(false); setGoalPanelOpen(false) }, [])

  useComposerSideEffects(props, derived, draft.focusComposer, draft.textareaRef, slash, mention, goalPanelOpen, composerMenuOpen, setComposerMenuOpen, setInterruptChoice, refs, closeOverlays)

  const primaryActionLabel = slash.highlighted ? t('slashCommandApply') : submit.canSetGoalPanelDraft ? t('goalSetCurrentInput') : props.busy ? t('queueMessage') : t('send')
  const primaryActionDisabled = slash.highlighted ? slash.highlighted.disabled === true : submit.canSetGoalPanelDraft ? false : !derived.canSend

  return (
    <div data-voice-active={voice.voiceActivity || undefined} className={derived.compact ? 'ds-floating-composer pointer-events-auto w-full pb-0 pt-0' : 'ds-floating-composer ds-chat-column-inset pointer-events-auto w-full max-w-4xl pb-3 pt-0'}>
      <FloatingComposerQueuedMessages messages={props.queuedMessages} onRemove={props.onRemoveQueuedMessage} onGuide={props.onGuideQueuedMessage ?? (() => undefined)} />
      <div className="relative">
        <FcOverlays
          props={props} derived={derived} store={store} draft={draft} slash={slash} mention={mention} submit={submit}
          handlers={handlers} goalElapsed={goalElapsed} goalPanelOpen={goalPanelOpen} setGoalPanelOpen={setGoalPanelOpen}
          composerMenuOpen={composerMenuOpen} setComposerMenuOpen={setComposerMenuOpen} refs={refs} t={t}
        />
        <FcComposerSurface
          props={props} derived={derived} store={store} draft={draft} mention={mention} submit={submit}
          handlers={handlers} voice={voice} pathHint={pathHint} refs={refs}
          composerMenuOpen={composerMenuOpen} setComposerMenuOpen={setComposerMenuOpen} setGoalPanelOpen={setGoalPanelOpen}
          setComposerCursor={setComposerCursor} interruptChoice={interruptChoice} setInterruptChoice={setInterruptChoice}
          primaryActionDisabled={primaryActionDisabled} primaryActionLabel={primaryActionLabel} t={t}
        />
      </div>
      {derived.compact ? null : (
        <FcFooter
          threads={props.threads ?? []} workspaceRoot={derived.effectiveWorkspaceRoot} workspaceRoots={props.workspaceRoots ?? []}
          runtimeReady={props.runtimeReady} onSelectWorkspace={props.onSelectWorkspace} onPickWorkspace={props.onPickWorkspace}
          onClearWorkspace={props.onClearWorkspace} showThreadUsageFooter={derived.showThreadUsageFooter}
          threadUsageState={usageState} language={i18n.language} billingNote="估算以服务商实际账单为准" footerHint={derived.footerHint} t={t}
        />
      )}
    </div>
  )
}

function useComposerVoiceBridge(
  activeThreadId: string | null, input: string, setInput: (v: string) => void,
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
) {
  const captureVoiceInsertion = useCallback(() => {
    const textarea = textareaRef.current
    return { threadId: activeThreadId ?? '', text: input, selectionStart: textarea?.selectionStart ?? input.length, selectionEnd: textarea?.selectionEnd ?? input.length }
  }, [activeThreadId, input, textareaRef])

  const insertVoiceText = useCallback((text: string, span: unknown): boolean => {
    const snapshot = span as { threadId?: string; text?: string; selectionStart?: number; selectionEnd?: number } | null
    if (!text || !snapshot) return false
    if ((snapshot.threadId ?? '') !== (activeThreadId ?? '')) return false
    if (snapshot.text !== input) return false
    const start = Math.min(Math.max(snapshot.selectionStart ?? input.length, 0), input.length)
    const end = Math.min(Math.max(snapshot.selectionEnd ?? start, start), input.length)
    setInput(input.slice(0, start) + text + input.slice(end))
    const caret = start + text.length
    requestAnimationFrame(() => { const el = textareaRef.current; if (el) { el.focus(); el.setSelectionRange(caret, caret) } })
    return true
  }, [activeThreadId, input, setInput, textareaRef])

  const currentInput = useRef({ input, activeThreadId })
  currentInput.current = { input, activeThreadId }
  const replaceIfUnchanged = (before: string, after: string): boolean => {
    const el = textareaRef.current
    if (!el || el.value !== before || currentInput.current.input !== before ||
      currentInput.current.activeThreadId !== activeThreadId || useChatStore.getState().activeThreadId !== activeThreadId) return false
    setInput(after)
    return true
  }
  const [voiceActivity, setVoiceActivity] = useState(false)
  return { captureVoiceInsertion, insertVoiceText, replaceIfUnchanged, voiceActivity, setVoiceActivity }
}

function useLocalPathHint(input: string, canCompose: boolean): LocalPathHintResult | null {
  const [pathHint, setPathHint] = useState<LocalPathHintResult | null>(null)
  const reqRef = useRef(0)
  useEffect(() => {
    const text = input.trim()
    if (!text || !canCompose || typeof window.dsGui?.localPathHint !== 'function') { reqRef.current += 1; setPathHint(null); return }
    const id = ++reqRef.current
    const timer = window.setTimeout(() => {
      void window.dsGui.localPathHint(text.slice(0, 8192))
        .then((res) => { if (reqRef.current === id) setPathHint(res) })
        .catch(() => { if (reqRef.current === id) setPathHint(null) })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [input, canCompose])
  return pathHint
}

function FcPathHintStrip({
  pathHint, effectiveWorkspaceRoot, onApplyCandidate, onPickRoot, t
}: {
  pathHint: LocalPathHintResult | null; effectiveWorkspaceRoot: string
  onApplyCandidate: (c: LocalPathHintCandidate) => void; onPickRoot: () => void; t: ReturnType<typeof useTranslation>['t']
}): ReactElement | null {
  if (!pathHint || (pathHint.candidates.length === 0 && !(pathHint.detected && pathHint.suggestionOnly))) return null
  return (
    <div className="flex flex-col gap-1 px-1" data-path-hint>
      {pathHint.candidates.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {pathHint.candidates.map((c) => (
            <button
              key={`${c.kind}:${c.path}`} type="button" onClick={() => onApplyCandidate(c)} title={c.path}
              className="ds-no-drag inline-flex max-w-full items-center gap-1.5 rounded-[10px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_80%,transparent)] px-2 py-1 text-[12px] text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink"
            >
              {c.kind === 'dir' ? <Folder className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.8} /> : <FileIcon className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.8} />}
              <span className="min-w-0 truncate">{relativeWorkspacePath(c.path, effectiveWorkspaceRoot) || c.path}</span>
            </button>
          ))}
        </div>
      ) : null}
      {pathHint.detected && pathHint.suggestionOnly ? (
        <span className="flex flex-wrap items-center gap-1.5 text-[11.5px] leading-4 text-ds-faint">
          <span>{t('pathHintSuggestion')}</span>
          <button type="button" onClick={onPickRoot} className="ds-no-drag rounded-[8px] border border-ds-border-muted px-1.5 py-0.5 text-[11px] font-semibold text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink">
            {t('pathHintPickRoot')}
          </button>
        </span>
      ) : null}
    </div>
  )
}

function FcToolbarStart({
  props, derived, store, draft, voice, attachments, menuBtnRef, composerMenuOpen, setComposerMenuOpen, setGoalPanelOpen, t
}: any): ReactElement {
  const { setVoiceActivity } = voice
  return (
    <div className="flex min-h-[36px] min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overflow-y-hidden">
      <button
        ref={menuBtnRef} type="button" disabled={!derived.canOpenComposerMenu} aria-label={t('composerMenuTitle')} title={t('composerMenuTitle')}
        aria-haspopup="menu" aria-expanded={composerMenuOpen}
        onClick={() => { if (!derived.canOpenComposerMenu) return; setGoalPanelOpen(false); setComposerMenuOpen((o: boolean) => !o); draft.focusComposer() }}
        className={`ds-no-drag flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink disabled:cursor-not-allowed disabled:opacity-45 ${composerMenuOpen ? 'bg-ds-hover text-ds-ink' : ''}`}
      >
        <Plus className="h-5 w-5" strokeWidth={1.8} />
      </button>
      {props.mode === 'plan' ? <span className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-ds-hover px-2.5 text-[13px] font-medium text-ds-muted" title={t('slashCommandPlanTitle')}><ListTodo className="h-3.5 w-3.5" strokeWidth={1.9} /><span>{t('slashCommandPlanTitle')}</span></span> : null}
      {store.activeThreadGoal?.status === 'active' ? <span className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-ds-hover px-2.5 text-[13px] font-medium text-ds-muted" title={t('slashCommandGoalTitle')}><Target className="h-3.5 w-3.5" strokeWidth={1.9} /><span>{t('slashCommandGoalTitle')}</span></span> : null}
      <div className="inline-flex min-h-[32px] shrink-0 items-center gap-1" data-stable-slot-tray="composer-activity">
        <SlotOutlet slot="conversation.input.activity" ownerProps={{
          mode: props.mode, threadId: store.activeThreadId ?? '', locked: props.busy, composerModel: props.composerModel,
          providerId: props.composerProviderId, input: props.input, getText: () => draft.textareaRef.current?.value ?? '',
          replaceIfUnchanged: voice.replaceIfUnchanged, draftBridge: props.draftBridge, draftKey: props.draftKey,
          restoreDraftResources: props.restoreDraftResources, resourceIds: attachments.map((item: { id: string }) => item.id),
          inputActions: { captureInsertion: voice.captureVoiceInsertion, insertText: voice.insertVoiceText },
          onActiveChange: setVoiceActivity
        }} />
      </div>
    </div>
  )
}

function makeSurfaceHandlers(props: any, derived: any, draft: any) {
  return {
    onPaste: (e: ReactClipboardEvent<HTMLElement>): void => {
      handleComposerImagePaste({ canPickAttachment: derived.canPickAttachment, clipboardData: e.clipboardData, preventDefault: () => e.preventDefault(), onPickAttachments: props.onPickAttachments, onPasteClipboardImage: props.onPasteClipboardImage, onPasteLongText: props.onPasteLongText })
    },
    onDragOver: (e: ReactDragEvent<HTMLDivElement>): void => {
      if (derived.canPickAttachment && transferHasFiles(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' }
    },
    onDrop: (e: ReactDragEvent<HTMLDivElement>): void => {
      if (!derived.canPickAttachment || !props.onPickAttachments) return
      const files = filesFromTransfer(e.dataTransfer)
      if (files.length > 0) { e.preventDefault(); props.onPickAttachments(files); draft.focusComposer() }
    },
    onFileInput: (e: ChangeEvent<HTMLInputElement>): void => {
      const files = Array.from(e.target.files ?? []); e.target.value = ''
      if (files.length > 0 && props.onPickAttachments) props.onPickAttachments(files)
    }
  }
}

function FcComposerSurface({
  props, derived, store, draft, mention, submit, handlers, voice, pathHint, refs,
  composerMenuOpen, setComposerMenuOpen, setGoalPanelOpen, setComposerCursor,
  interruptChoice, setInterruptChoice, primaryActionDisabled, primaryActionLabel, t
}: any): ReactElement {
  const attachments = props.attachments ?? []
  const fileReferences = props.fileReferences ?? []
  const { onPaste, onDragOver, onDrop, onFileInput } = makeSurfaceHandlers(props, derived, draft)
  return (
    <div
      data-liquid-surface="composer" data-liquid-reactive onPaste={onPaste} onDragOver={onDragOver} onDrop={onDrop}
      className={`ds-composer-shell ds-chat-composer ds-frosted flex flex-col gap-1 px-3 pb-2 pt-2 transition ${draft.focused ? 'ds-chat-composer-focus' : ''} ${derived.compact ? 'rounded-[24px] px-3 py-2 shadow-none' : ''}`}
    >
      {props.selectedSkill ? <FcSelectedSkillChip selectedSkill={props.selectedSkill} onRemove={props.onRemoveSelectedSkill} t={t} /> : null}
      <FcPathHintStrip pathHint={pathHint} effectiveWorkspaceRoot={derived.effectiveWorkspaceRoot} onApplyCandidate={handlers.applyPathHintCandidate} onPickRoot={handlers.pickHintRoot} t={t} />
      <FcRoutingPanel
        fixedCaseId={submit.routingFixedCaseId} candidates={submit.routingCandidates} routingSessionKey={props.routingSessionKey}
        onConfirm={(id) => { submit.setRoutingCandidates([]); submit.setRoutingDecided(true); props.onRouteConfirmed?.(id); props.onSend() }}
        onReject={(id) => { submit.setRoutingCandidates((p: any[]) => p.filter((x) => x.caseId !== id)); submit.setRoutingDecided(true); props.onSend() }}
      />
      {props.rich ? (
        <RichMessageComposer value={props.input} onChange={props.setInput} onSubmit={submit.handlePrimaryAction} disabled={!derived.canCompose} placeholder={derived.placeholder} files={props.fileReferenceEnabled ? fileReferences : []} entities={mention.mentionEntities} onAddFileReference={props.onAddFileReference} onKeyDown={handlers.handleRichComposerKeyDown} />
      ) : (
        <textarea
          ref={draft.textareaRef} rows={1} placeholder={derived.placeholder} value={props.input} disabled={!derived.canCompose}
          className={`ds-no-drag block min-w-0 resize-none break-words bg-transparent px-1 py-0.5 text-[14.5px] leading-[1.45] text-ds-ink placeholder:text-ds-faint focus:outline-none [overflow-wrap:anywhere] ${derived.canCompose ? '' : 'opacity-80'} ${derived.compact ? 'text-[14px]' : 'min-h-[40px]'}`}
          onChange={(e) => { props.setInput(e.target.value); setComposerCursor(e.target.selectionStart ?? e.target.value.length); mention.setDismissedKey(null) }}
          onSelect={(e) => handlers.syncComposerCursor(e.currentTarget)} onFocus={draft.onFocus} onBlur={draft.onBlur}
          onCompositionStart={draft.onCompositionStart} onCompositionEnd={draft.onCompositionEnd} onKeyDown={handlers.handleComposerKeyDown}
        />
      )}
      <FcQuotedRefsList quotedRefs={props.quotedRefs ?? []} onRemove={props.onRemoveQuotedRef} t={t} />
      <FcFileRefChips fileReferences={fileReferences} onRemove={handlers.removeFileReference} hasRemoveHandler={Boolean(props.onRemoveFileReference)} t={t} />
      <FcAttachmentChips attachments={attachments} error={props.attachmentUploadError} onRemove={props.onRemoveAttachment} t={t} />
      {props.attachmentUploadEnabled ? <input ref={refs.fileInputRef} type="file" accept="*/*" multiple className="hidden" onChange={onFileInput} /> : null}
      <div className={`ds-composer-toolbar flex min-h-9 items-center gap-2 ${derived.showComposerMenuButton ? 'justify-between' : 'justify-end'}`}>
        {derived.showComposerMenuButton ? (
          <FcToolbarStart props={props} derived={derived} store={store} draft={draft} voice={voice} attachments={attachments} menuBtnRef={refs.menuBtnRef} composerMenuOpen={composerMenuOpen} setComposerMenuOpen={setComposerMenuOpen} setGoalPanelOpen={setGoalPanelOpen} t={t} />
        ) : null}
        <FcToolbarEnd
          compact={derived.compact} hideModelPicker={Boolean(props.hideModelPicker)} modelPickerMode={props.modelPickerMode ?? 'select'}
          composerModel={props.composerModel} composerProviderId={props.composerProviderId} composerPickList={props.composerPickList}
          composerModelGroups={props.composerModelGroups ?? []} composerReasoningEffort={props.composerReasoningEffort}
          canChangeModel={derived.canChangeModel} stretchModelPicker={derived.stretchModelPicker}
          onComposerModelChange={props.onComposerModelChange} onModelMenuOpen={props.onModelMenuOpen}
          onComposerReasoningEffortChange={props.onComposerReasoningEffortChange} busy={props.busy} hasActiveWork={props.hasActiveWork}
          hasInput={Boolean(props.input.trim())} interruptChoice={interruptChoice} setInterruptChoice={setInterruptChoice}
          primaryActionDisabled={primaryActionDisabled} primaryActionLabel={primaryActionLabel}
          onInterrupt={props.onInterrupt} onSend={props.onSend} onInterruptAndSend={props.onInterruptAndSend} onPrimaryAction={submit.handlePrimaryAction} t={t}
        />
      </div>
    </div>
  )
}
