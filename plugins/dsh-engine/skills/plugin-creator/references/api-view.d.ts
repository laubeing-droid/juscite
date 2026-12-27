import type {
  Disposable,
  EventSnapshot,
  EventSubscriber,
  ExtensionContext,
  HitRegion,
  Json,
  LocalResourceApi,
  NetworkApi,
  ReadonlyJson,
  Rect,
  Resource,
  WorkerApi,
} from './api-core'
import type { ThemeApi } from './api-theme'

export type WorkbenchRegion
  = | 'window'
    | 'app.sidebar'
    | 'workbench.sidebar'
    | 'workbench.workspace'
    | 'workbench.pane'
    | 'task.history'
    | 'composer.input'
export interface AnchorGeometry {
  readonly kind: WorkbenchRegion
  readonly visible: boolean
  readonly width: number
  readonly height: number
}
export interface ControlSnapshot {
  readonly revision: string
  readonly value: string | null
  readonly options: readonly { readonly value: string, readonly label: string }[]
  readonly disabled: boolean
}
export type MountTarget = 'workbench' | 'app.sidebar' | 'workbench.sidebar' | 'workbench.pane'
export type MountLength = number | `${number}%` | null
export interface ViewPresentation {
  target?: MountTarget
  position?: 'static' | 'absolute'
  order?: number
  zIndex?: number
  width?: MountLength
  height?: MountLength
  top?: MountLength
  right?: MountLength
  bottom?: MountLength
  left?: MountLength
}
export interface MountGeometry {
  readonly instanceId?: string
  readonly target: MountTarget
  readonly visible: boolean
  readonly width: number
  readonly height: number
  readonly rect: { readonly x: number, readonly y: number, readonly width: number, readonly height: number }
}
export type WorkbenchContextValues = Readonly<Record<string, string | number | boolean>>
export type WorkbenchCondition = Record<string, string | number | boolean | (string | number | boolean)[]>
export interface WorkbenchContextSnapshot {
  readonly values: WorkbenchContextValues
  readonly pages: readonly { readonly id: string, readonly title: string }[]
}
export interface ReferenceLocator {
  readonly version: number
  readonly data: ReadonlyJson
}
export type ReferenceChoice = { kind: 'view', id: string } | { kind: 'new-task' | 'clipboard' }
export interface ReferenceCapture {
  readonly id: string
  readonly targets: readonly { readonly id: string, readonly label: string }[]
  readonly defaultId: string | null
  readonly clipboard: boolean
}
export interface ReferenceReveal {
  readonly referenceId: string
  readonly text: string
  readonly locator: ReferenceLocator | null
}
export type ReferenceInput
  = | { kind: 'content', title: string, text: string, locator?: ReferenceLocator, source?: 'view' }
    | { kind: 'resource', resource: { id: string } }
/** Format-independent editable content; it may exist before a file is saved. */
export interface EditableDocument {
  readonly id: string
  readonly name: string
  readonly location: string
  readonly version: string | null
  readonly revision: string
  readonly size: number
  readonly writable: boolean
  readonly kind: 'file' | 'draft'
  readonly recovery: boolean
  readonly openedAt: number
}
export interface DocumentBytes { data: Blob | ArrayBuffer | Uint8Array, signal?: AbortSignal }
export interface DocumentApi {
  pick: (options?: { filters?: { name: string, extensions: string[] }[] }) => Promise<EditableDocument | null>
  open: (resource: Resource) => Promise<EditableDocument | null>
  resume: (document: Pick<EditableDocument, 'id'>) => Promise<EditableDocument>
  list: () => Promise<EditableDocument[]>
  read: (document: Pick<EditableDocument, 'id'>, options?: { recovery?: boolean, signal?: AbortSignal }) => Promise<Uint8Array>
  create: (options: DocumentBytes & { name: string }) => Promise<EditableDocument>
  save: (document: EditableDocument, options: DocumentBytes) => Promise<EditableDocument>
  saveAs: (options: DocumentBytes & { name: string }) => Promise<EditableDocument | null>
  backup: (document: EditableDocument, options: DocumentBytes) => Promise<EditableDocument>
  status: (document: Pick<EditableDocument, 'id'>) => Promise<{ changed: boolean }>
  discardRecovery: (document: Pick<EditableDocument, 'id'>) => Promise<void>
  close: (document: Pick<EditableDocument, 'id'>) => Promise<void>
  forget: (document: Pick<EditableDocument, 'id'>) => Promise<void>
  reveal: (document: Pick<EditableDocument, 'id'>) => Promise<void>
}

export type ExtensionDataSource = 'task.metrics' | 'context.usage'
export interface ExtensionDataQuery<Source extends ExtensionDataSource = ExtensionDataSource> {
  readonly source: Source
  readonly scope: 'bound'
}
export interface ExtensionDataValues {
  'task.metrics': {
    taskId: string
    branchId: string
    turns: number
    steps: number
    tokens: { inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number }
    throughput: { samples: number, tokensPerSecond: number | null }
  }
  'context.usage': {
    taskId: string
    branchId: string
    actorId: string
    runId: string | null
    tokens: number
    window: number
    percent: number
  }
}
export type ExtensionDataSnapshot<Source extends ExtensionDataSource = ExtensionDataSource> = {
  [Key in Source]: {
    readonly source: Key
    readonly status: 'ready'
    readonly value: EventSnapshot<ExtensionDataValues[Key]>
  } | {
    readonly source: Key
    readonly status: 'denied' | 'no_target' | 'unavailable'
    readonly value: null
  }
}[Source]
export interface ExtensionDataApi {
  read: <Source extends ExtensionDataSource>(query: ExtensionDataQuery<Source>) => Promise<ExtensionDataSnapshot<Source>>
  observe: <Source extends ExtensionDataSource>(query: ExtensionDataQuery<Source>, listener: (snapshot: ExtensionDataSnapshot<Source>) => unknown) => Disposable
}

export interface LegacyTaskCleanupPreview {
  /** Eligible legacy-removed tasks found by Core's complete, frozen scan. */
  readonly total: number
  /** Legacy-removed tasks Core found but cannot currently delete; excluded from total. */
  readonly skipped: number
}
export interface LegacyTaskCleanupProgress {
  readonly phase: 'scanning' | 'confirming' | 'running' | 'completed' | 'cancelled' | 'failed'
  /** @description 完整扫描前为 null；不包含 skipped。 */
  readonly total: number | null
  readonly processed: number
  readonly deleted: number
  /** @description 已受理但尚未完成，不代表已删除。 */
  readonly pending: number
  readonly failed: number
  readonly skipped: number
  readonly errorCode: string | null
}
export interface LegacyTaskCleanupCommandApi {
  /** Single-use maintenance capability. The Core owns the target list and accepts deletion only when confirm returns true. */
  run: (options: {
    confirm: (preview: LegacyTaskCleanupPreview, signal: AbortSignal) => boolean | Promise<boolean>
    onProgress?: (progress: LegacyTaskCleanupProgress) => void
  }) => Promise<{
    /** @description completed 表示调用结束；成功与否以 summary.phase 为准。进入批次前的授权或不可用错误仍 reject。 */
    status: 'cancelled' | 'completed'
    results: { conversationId: string, expectedRevision: number, status: 'deleted' | 'pending' | 'failed', errorCode?: string }[]
    /** @description 最终快照，包含失败或中断前的真实部分计数；应覆盖进度回调的状态。 */
    summary: LegacyTaskCleanupProgress
  }>
}
export interface ViewContext {
  readonly documents: DocumentApi
  readonly clipboard: {
    read: () => Promise<{ text?: string, html?: string }>
    write: (data: { text?: string, html?: string }) => Promise<void>
  }
  setDocumentInfo: (info: { title: string, dirty: boolean }) => Promise<void>
  onBeforeClose: (handler: (signal: AbortSignal) => boolean | Promise<boolean>) => Disposable
  readonly workers: WorkerApi
  readonly themes: ThemeApi
  readonly events: EventSubscriber<ViewEvents>
  readonly interaction: {
    readonly id: string
    setRegions: (regions: readonly HitRegion[]) => Promise<void>
    onActivate: (listener: (event: { readonly id: string, readonly x: number, readonly y: number }) => void) => Disposable
  } | null
  onMessage: (listener: (message: Json) => void) => Disposable
  readonly instanceId: string | null
  readonly data: ExtensionDataApi
  readonly workbench: WorkbenchContextSnapshot
  onWorkbenchChange: (listener: (snapshot: WorkbenchContextSnapshot) => void) => Disposable
  readonly visible: boolean
  onVisibilityChange: (listener: (visible: boolean) => void) => Disposable
  readonly mount: MountGeometry | null
  onMountChange: (listener: (mount: MountGeometry) => void) => Disposable
  readonly anchor: AnchorGeometry | null
  onAnchorChange: (listener: (anchor: AnchorGeometry) => void) => Disposable
  readonly control: {
    readonly snapshot: ControlSnapshot
    onChange: (listener: (snapshot: ControlSnapshot) => void) => Disposable
    propose: (value: string, revision?: string) => Promise<void>
  } | null
  readonly environment: ViewEnvironment
  onEnvironmentChange: (listener: (environment: ViewContext['environment']) => void) => Disposable
  readonly apiVersion: 1 | 2 | 3 | 4
  readonly resource: Resource | null
  readonly state: Json
  readonly stateVersion: number
  readonly expectedStateVersion: number
  readonly signal: AbortSignal
  onActivity: (listener: (event: { readonly type: 'composer-input', readonly caret?: { readonly x: number, readonly y: number, readonly width: number, readonly height: number } | null }) => void) => Disposable
  openExternal: (url: string) => Promise<void>
  readonly references: {
    add: (input: ReferenceInput) => Promise<boolean>
    capture: (input: ReferenceInput) => Promise<ReferenceCapture | null>
    commit: (id: string, choice: ReferenceChoice) => Promise<boolean>
    release: (id: string) => Promise<boolean>
    onReveal: (handler: (input: ReferenceReveal, signal: AbortSignal) => boolean | Promise<boolean>) => Disposable
  }
  readonly resources: LocalResourceApi
  readonly network: NetworkApi
  readonly commands: { execute: (command: string, args?: Json) => Promise<Json> }
  readonly composer: {
    /**
     * Generic form: kind (^[a-z][a-z0-9-]{0,31}$) and location (bounded JSON, at most 4096 bytes UTF-8, depth 4, 32 keys) are plugin-defined;
     * the host adds the plugin ID. The indexes/cells forms are retained for DOCX/PPTX/XLSX. See document-processor.md.
     */
    captureQuote: (resource: Resource, selection: { text: string, kind: string, location: Json } | { text: string, indexes: number[], from: number, to: number } | { text: string, cells: { sheetIndex: number, sheet: string, range: string } }) => Promise<{ id: string, defaultId: string | null, targets: { id: string, label: string }[] }>
    addQuote: (id: string, targetId: string) => Promise<'added' | 'duplicate' | 'limit' | 'unavailable'>
  }
  setPresentation: (presentation: ViewPresentation) => Promise<void>
  setState: (state: Json) => Promise<void>
  setActive: (active: boolean) => Promise<void>
}
export interface ViewEnvironment {
  readonly language: string
  readonly colorScheme: 'light' | 'dark'
  readonly themeRevision?: number
  readonly colors: Readonly<Record<string, string>>
}
export interface ExtensionDataEvents {
  'data:changed': { readonly id: string, readonly snapshot: ExtensionDataSnapshot | null }
}
export interface ViewStateEvents {
  'view:visibility:changed': { readonly visible: boolean }
  'view:environment:changed': { readonly environment: ViewEnvironment }
}
export interface ViewGeometryEvents {
  'view:mount:changed': { readonly mount: MountGeometry }
  'view:anchor:changed': { readonly anchor: AnchorGeometry }
}
export interface ViewMessageEvents {
  'view:message:received': { readonly message: ReadonlyJson }
}
export interface WorkbenchContextEvents {
  'workbench:context:changed': { readonly context: WorkbenchContextSnapshot }
}
export interface ControlEvents {
  'control:changed': { readonly control: ControlSnapshot }
}
export interface InteractionEvents {
  'interaction:activated': { readonly regionId: string, readonly x: number, readonly y: number }
}
export interface ComposerEvents {
  'composer:input:received': { readonly caret?: Rect | null }
}
export interface ViewEvents extends ExtensionDataEvents, ViewStateEvents, ViewGeometryEvents, ViewMessageEvents, WorkbenchContextEvents, ControlEvents, InteractionEvents, ComposerEvents {}
export interface ExtensionModule {
  activate: (context: ExtensionContext) => void | Promise<void>
  deactivate?: () => void | Promise<void>
  migrate?: (previous: Json, from: number, to: number) => Json | Promise<Json>
}
export interface ViewModule { render: (context: ViewContext, container: HTMLElement) => void | Promise<void> }
