import type { ModelProviderModelGroup } from '@shared/ds-gui-api'
import type { AttachmentReference, NormalizedThread } from '../../agent/types'
import type { ComposerQuotedRef } from '../../lib/quoted-refs'
import type { ComposerFileReference, ComposerMentionSource } from '../../lib/composer-file-references'
import type { ComposerReasoningEffort } from './FloatingComposerModelPicker'
import type { QueuedComposerMessage } from './FloatingComposerQueuedMessages'
import type { ComposerSkillSelection } from './composer-skill-selection'

export type DraftBridge = (threadId: string, input: string, attachmentIds: string[]) =>
  Promise<(receipt: { threadId: string; turnId: string; messageId: string }) => Promise<void>>

export type SkillCommandItem = {
  id: string
  name: string
  description?: string
  root?: string
  scope?: 'project' | 'global' | 'builtin'
  legacy?: boolean
  triggers?: {
    commands?: string[]
    fileTypes?: string[]
    promptPatterns?: string[]
  }
}

export type RoutingCandidate = {
  caseId: string
  caseNo?: string
  party?: string
  title?: string
  score: number
  matchedFields?: string[]
}

export type ComposerTransferItem = {
  kind?: string
  type?: string
  getAsFile?: () => File | null
}

export type WorkspaceFileIndexRecord = {
  files: ComposerFileReference[]
  loadedAt: number
}

export type FloatingComposerProps = {
  variant?: 'default' | 'compact'
  workspaceRootOverride?: string
  input: string
  setInput: (v: string) => void
  mode: 'plan' | 'agent'
  setMode: (m: 'plan' | 'agent') => void
  busy: boolean
  hasActiveWork?: boolean
  runtimeReady: boolean
  hasActiveThread: boolean
  composerModel: string
  composerProviderId?: string
  composerPickList: string[]
  composerModelGroups?: ModelProviderModelGroup[]
  composerReasoningEffort?: string
  onComposerModelChange: (modelId: string, providerId?: string) => void
  onModelMenuOpen?: () => void
  onComposerReasoningEffortChange?: (effort: ComposerReasoningEffort) => void
  hideModelPicker?: boolean
  modelPickerMode?: 'select' | 'combobox'
  queuedMessages: QueuedComposerMessage[]
  onRemoveQueuedMessage: (id: string) => void
  onGuideQueuedMessage?: (id: string) => void
  attachments?: AttachmentReference[]
  attachmentUploadEnabled?: boolean
  attachmentUploadBusy?: boolean
  attachmentUploadError?: string | null
  fileReferenceEnabled?: boolean
  fileReferences?: ComposerFileReference[]
  rich?: boolean
  suggestEntities?: (query: { category?: string; text: string }) => ComposerMentionSource[]
  onAttachEntityMentions?: (textarea: HTMLTextAreaElement) => (() => void) | void
  webAccessAvailable?: boolean
  skillCommands?: SkillCommandItem[]
  selectedSkill?: ComposerSkillSelection | null
  onSelectSkill?: (skill: ComposerSkillSelection) => void
  onRemoveSelectedSkill?: () => void
  onPickAttachments?: (files: File[]) => void
  onPasteClipboardImage?: (options?: { silentNoImage?: boolean }) => void | Promise<void>
  onPasteLongText?: (text: string) => void | Promise<void>
  onRemoveAttachment?: (id: string) => void
  onAddFileReference?: (reference: ComposerFileReference) => void
  onRemoveFileReference?: (relativePath: string) => void
  quotedRefs?: ComposerQuotedRef[]
  onOpenQuotePicker?: () => void
  onRemoveQuotedRef?: (index: number) => void
  draftKey?: string
  restoreDraftResources?: (ids: string[]) => void
  draftBridge?: { current: DraftBridge | null }
  onSend: () => void
  onInterrupt: (options?: { discard?: boolean }) => void
  onInterruptAndSend?: () => void
  onPlanCommand?: () => void
  onBtwCommand?: (seedText?: string) => void
  hideBtwCommand?: boolean
  threads?: NormalizedThread[]
  workspaceRoots?: string[]
  onSelectWorkspace?: (workspaceRoot: string) => void
  onPickWorkspace?: () => void
  onClearWorkspace?: () => void
  boundCaseId?: string
  routingSessionKey?: string
  onRouteConfirmed?: (caseId: string) => void
}
