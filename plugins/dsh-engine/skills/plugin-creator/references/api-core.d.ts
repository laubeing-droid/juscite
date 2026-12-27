import type { LegacyTaskCleanupCommandApi, ReferenceLocator, WorkbenchCondition } from './api-view'
import type { ThemeApi } from './api-theme'

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type ReadonlyJson = string | number | boolean | null | ReadonlyJsonArray | ReadonlyJsonObject
export interface ReadonlyJsonArray extends ReadonlyArray<ReadonlyJson> {}
export interface ReadonlyJsonObject { readonly [key: string]: ReadonlyJson }
export interface Disposable { dispose: () => void | Promise<void> }
export interface EventSubscription { dispose: () => void }
export interface EventSubscriptionOptions { signal?: AbortSignal, once?: boolean }
export type EventName<Events> = Extract<keyof Events, string>
type NamespacePattern<Name extends string> = Name extends `${infer Head}:${infer Tail}` ? `${Head}:*` | `${Head}:**` | `${Head}:${NamespacePattern<Tail>}` : never
export type EventPattern<Events> = EventName<Events> | '*' | '**' | NamespacePattern<EventName<Events>>
type EventMatches<Name extends string, Pattern extends string> = Pattern extends '**' ? true
  : Pattern extends `${infer Prefix}:**` ? Name extends Prefix | `${Prefix}:${string}` ? true : false
    : Pattern extends `${infer Prefix}:*` ? Name extends `${Prefix}:${infer Tail}` ? Tail extends `${string}:${string}` ? false : true : false
      : Pattern extends '*' ? Name extends `${string}:${string}` ? false : true : Name extends Pattern ? true : false
export type EventMessage<Events, Pattern extends string = '**'> = Pattern extends unknown ? {
  [Name in EventName<Events>]: EventMatches<Name, Pattern> extends true ? Readonly<{ type: Name, data: Events[Name] }> : never
}[EventName<Events>] : never
export interface EventSubscriber<Events> {
  on: <const Pattern extends EventPattern<Events>>(patterns: Pattern | readonly Pattern[], listener: (event: EventMessage<Events, Pattern>) => unknown, options?: EventSubscriptionOptions) => EventSubscription
}
export type EventSnapshot<Value> = Value extends object ? { readonly [Key in keyof Value]: EventSnapshot<Value[Key]> } : Value
export type FileOpeningLocation = 'inline' | 'standalone'
export type FileViewResource = 'selected-file' | 'optional-file' | 'none'
export interface FileHandlerView {
  view: string
  /** Preselect this mode in the installation dialog. Defaults to true. */
  requestDefault?: boolean
}
export interface FileHandlerContribution {
  id: string
  title: string
  extensions: string[]
  preview?: FileHandlerView
  open?: FileHandlerView
}
/** Legacy declaration. New plugins should use FileHandlerContribution. */
export interface FileOpenerContribution {
  id: string
  title: string
  view: string
  extensions: string[]
  locations: FileOpeningLocation[]
  requestDefault?: boolean
}
export interface LauncherContribution { id: string, title: string, view: string }
export interface NavigationContribution {
  title: string
  view: string
  /** Show the host title bar on this navigation page. Defaults to true; does not affect resource tabs or the app frame. */
  showHeader?: boolean
  when?: WorkbenchCondition
}
/** API 4: contributes.skills; path points to a packaged Skill directory's SKILL.md. */
export interface SkillContribution { id: string, path: string }
/**
 * API 4: contributes.mcpConnectors; adds one MCP connector record when the package is installed. The record is created
 * disabled and without credentials, nothing is downloaded or run, and the user enables it (after entering a token when
 * `credential` asks for one) in settings. `id` is the connector ID, not prefixed with the plugin ID.
 */
export interface McpConnectorContribution {
  id: string
  name: string
  transport: 'streamable-http'
  /** HTTPS address without embedded credentials. */
  url: string
  /** Defaults to true: tools are discovered on demand instead of being offered to the model directly. */
  deferred?: boolean
  /** Defaults to 'none'. Credentials never travel with the package. */
  credential?: 'none' | 'bearer' | 'oauth'
}
/**
 * API 4: contributes.subagents; adds one NPC sub-agent when the package is installed and lists it for delegation by the
 * default companion. Only `kind: 'npc'` is accepted. Selected tool IDs are JSON `[source, group, name]` strings; an
 * `mcp` source must name a connector declared in the same package's `mcpConnectors`.
 */
export interface SubagentContribution {
  id: string
  kind: 'npc'
  name: string
  description?: string
  instructions: string
  tools: { mode: 'all' | 'none' } | { mode: 'selected', ids: string[] }
  /** Defaults to 'read_only'. */
  fileAccess?: 'inherit' | 'read_only'
}
export interface Resource { readonly id: string, readonly name: string, readonly sourceId?: string }
export interface ResourceTransferOptions { name?: string, signal?: AbortSignal }
export interface ResourceApi {
  readText: (resource: Resource) => Promise<string>
  listFiles: () => Promise<LocalFile[]>
  getUrl: (resource: Pick<LocalFile, 'id'> | { packagePath: string }) => Promise<string>
  readBytes: (resource: Pick<LocalFile, 'id'>, options?: { offset?: number, length?: number }) => Promise<{ data: Uint8Array, size: number, eof: boolean }>
  importFile: (resource: Resource, options?: ResourceTransferOptions) => Promise<LocalFile>
  createFile: (options: { name: string, data: Blob | ArrayBuffer | Uint8Array, mimeType?: string, signal?: AbortSignal }) => Promise<LocalFile>
  release: (resource: Pick<LocalFile, 'id'>) => Promise<void>
}
export interface LocalFile extends Resource { readonly mimeType: string, readonly size: number, readonly relativePath?: string }
export interface LocalDirectory extends Resource {}
export interface LocalResourceApi extends ResourceApi {
  pickFiles: (options?: { filters?: { name: string, extensions: string[] }[], multiple?: boolean }) => Promise<LocalFile[]>
  revokeFile: (resource: Pick<LocalFile, 'id'>) => Promise<void>
  pickDirectory: () => Promise<LocalDirectory | null>
  listDirectories: () => Promise<LocalDirectory[]>
  scanDirectory: (directory: Pick<LocalDirectory, 'id'>, options?: { extensions?: string[], recursive?: boolean }) => Promise<LocalFile[]>
  revokeDirectory: (directory: Pick<LocalDirectory, 'id'>) => Promise<void>
  saveFile: (options: { name: string, data: Blob | ArrayBuffer | Uint8Array, resource?: Resource }) => Promise<boolean>
}
export interface NetworkApi {
  get: (url: string) => Promise<{ status: number, text: string }>
  download: (url: string, options?: ResourceTransferOptions) => Promise<LocalFile>
}
export interface ScheduleInput { id: string, command: string, enabled: boolean, intervalMinutes: number }
export interface Schedule extends ScheduleInput { nextRunAt: number | null }
export interface ScheduleApi {
  get: (id: string) => Promise<Schedule | null>
  set: (schedule: ScheduleInput) => Promise<Schedule>
  remove: (id: string) => Promise<void>
}
export interface CommandInvocation {
  readonly target: 'extension.actions' | 'composer.actions' | 'task.actions' | 'resource.actions' | 'message.actions' | 'view' | 'slash'
  readonly instanceId: string | null
  readonly content?: string
}
export interface Rect { readonly x: number, readonly y: number, readonly width: number, readonly height: number }
export interface PaneSnapshot { readonly id: string, readonly active: boolean, readonly visible: boolean, readonly rect: Rect }
export interface Interaction { readonly id: string, readonly signal: AbortSignal, end: () => Promise<void> }
export interface PlacementOptions { instanceId?: string, interactionId?: string }
export interface HitRegion { id: string, label: string, rect: Rect }
export interface ModelSelection { providerId: string, modelId: string }
export type SettingValue = boolean | string | number | ModelSelection | null
export interface ConfigurationEvents {
  'configuration:changed': { readonly configuration: EventSnapshot<Record<string, SettingValue>>, readonly changedKeys: readonly string[] }
}
export interface WorkbenchPaneEvents {
  'workbench:panes:changed': { readonly panes: readonly PaneSnapshot[] }
}
export interface ExtensionEvents extends ConfigurationEvents, WorkbenchPaneEvents {}
export interface TaskTitle {
  id: string
  title: string | null
  titleSource: 'legacy' | 'manual' | 'fallback' | 'generated'
}
export interface AgentReferenceSummary { referenceId: string, sourceMessageId: string, title: string, excerpt: string }
export interface AgentReference {
  referenceId: string
  sourceMessageId: string
  title: string
  text: string
  textLength: number
  textDigest: string
  offset: number
  nextOffset: number | null
  locator: ReferenceLocator | null
  scope: { taskId: string, branchId: string }
}
export interface AgentPublishedArtifact { id: string, name: string, mimeType: string, size: number }
export interface AgentToolContext {
  readonly scope: Readonly<{ taskId: string, branchId: string, runId: string }>
  readonly artifacts: {
    /** Publish a private file to this task. Requires a write tool. Creates an independent workspace copy and a task output card. */
    publish: (input: { resource: Pick<LocalFile, 'id'>, name?: string }) => Promise<AgentPublishedArtifact>
  }
  readonly results: {
    /** Add a private PNG/JPEG/WebP to this tool's native model image result. Await before returning the JSON result. */
    addImage: (input: { resource: Pick<LocalFile, 'id'> }) => Promise<void>
  }
  readonly references: {
    list: () => Promise<{ items: AgentReferenceSummary[], truncated: boolean }>
    resolve: (referenceId: string, options?: { sourceMessageId?: string, offset?: number, limit?: number }) => Promise<AgentReference>
  }
  readonly signal: AbortSignal
  readonly task: {
    get: () => Promise<TaskTitle>
    messages: () => Promise<{ role: 'user' | 'assistant', text: string }[]>
    rename: (input: { title: string }) => Promise<{ applied: boolean }>
  }
  readonly models: {
    generateText: (input: { prompt: string, system?: string, model?: ModelSelection | null, maxTokens?: number }, preferences?: { reasoning: 'off' }) => Promise<{ text: string, model: ModelSelection }>
  }
}
export interface TaskActionEvents {
  'task:created': { readonly conversationId: string, readonly branchId: string, readonly runId: string, readonly messageId: string, readonly commitId: string }
  'task:run:before': { readonly conversationId: string, readonly branchId: string, readonly runId: string, readonly messageId: string }
  'task:reply:started': { readonly conversationId: string, readonly branchId: string, readonly runId: string, readonly messageId: string }
  'task:input:committed': { readonly conversationId: string, readonly branchId: string, readonly runId: string, readonly messageId: string, readonly commitId: string }
  'task:turn:completed': { readonly conversationId: string, readonly branchId: string, readonly runId: string, readonly triggeringMessageId: string, readonly completedAt: string }
}
export interface AgentActionContext extends Omit<AgentToolContext, 'references' | 'scope' | 'artifacts' | 'results'> {
  readonly cause: EventMessage<TaskActionEvents> | Readonly<{ type: 'user' }>
}
export interface AgentActionResult { status: 'completed' | 'skipped', message?: string }
export type ConditionInput = 'configuration' | 'runtime.models' | 'runtime.task' | 'workbench' | 'form'
export interface ConditionReference { condition: string, params?: ReadonlyJsonObject }
export interface ConditionResult { value: boolean, reason?: string }
export type ConfigurationScope = { kind: 'global' } | { kind: 'space', spaceId: string } | { kind: 'task', taskId: string }
export type ConditionInvocationScope = { kind: 'settings', moduleId: string, groupId: string } | { kind: 'task', taskId: string, runId: string | null }
export type ConditionData<T> = EventSnapshot<{ status: 'available', revision: string } & T> | Readonly<{ status: 'not_requested' | 'no_context' | 'denied' | 'unsupported' | 'loading' | 'invalid' }>
export interface ConditionContext {
  readonly version: 1
  readonly signal: AbortSignal
  readonly scope: EventSnapshot<{ key: string, configuration: ConfigurationScope, invocation: ConditionInvocationScope }>
  readonly target: Readonly<{ kind: 'setting' | 'agent' | 'action', id: string }>
  readonly configuration: ConditionData<{ values: Record<string, SettingValue>, sources: Record<string, ConfigurationScope> }>
  readonly runtime: Readonly<{
    models: ConditionData<{ selection: ModelSelection | null, models: { providerId: string, modelId: string, name: string, available: boolean, capabilities: string[] }[] }>
    task: ConditionData<{ id: string, spaceId: string | null, branchId: string, title: string | null, titleSource: 'fallback' | 'generated' | 'manual' | 'legacy', activity: 'idle' | 'running' | 'awaiting_approval', modelSelection: ModelSelection | null }>
  }>
  readonly workbench: ConditionData<{ panes: { id: string, active: boolean, visible: boolean }[] }>
  readonly form: ConditionData<{ values: Record<string, SettingValue>, dirtyKeys: string[] }>
}
export interface ConditionApi {
  register: (id: string, evaluate: (context: ConditionContext, params: ReadonlyJsonObject) => boolean | ConditionResult | Promise<boolean | ConditionResult>) => Disposable
  invalidate: (input?: { condition?: string, scopeKey?: string }) => Promise<void>
}
export type ShellCandidateId = 'bash' | 'git-bash' | 'zsh' | 'sh' | 'powershell7' | 'powershell51' | 'cmd'
export interface ShellCandidate {
  id: ShellCandidateId
  label: string
  dialect: 'bash' | 'zsh' | 'sh' | 'powershell' | 'cmd'
  executable: string
  version: string
  available: boolean
  reason?: string
}

export interface WorkerOptions {
  type?: 'classic' | 'module'
  name?: string
  signal?: AbortSignal
}
export interface WorkerApi {
  create: (entry: string | URL, options?: WorkerOptions) => Promise<Worker>
}

export interface ExtensionContext {
  readonly signal: AbortSignal
  readonly workers: WorkerApi
  readonly themes: ThemeApi
  readonly extension: { readonly id: string, readonly version: string, readonly apiVersion: 1 | 2 | 3 | 4 }
  readonly events: EventSubscriber<ExtensionEvents>
  readonly configuration: {
    get: () => Promise<Record<string, SettingValue>>
    onChange: (listener: (configuration: Readonly<Record<string, SettingValue>>) => void | Promise<void>) => Disposable
  }
  readonly conditions: ConditionApi
  readonly shells: { detect: () => Promise<ShellCandidate[]> }
  readonly agent: {
    registerTool: (id: string, execute: (input: Record<string, Json>, context: AgentToolContext) => Json | void | Promise<Json | void>) => Disposable
    registerAction: (id: string, execute: (context: AgentActionContext) => AgentActionResult | Promise<AgentActionResult>) => Disposable
  }
  readonly subscriptions: { add: <T extends Disposable>(disposable: T) => T }
  readonly commands: {
    register: (id: string, execute: (context: {
      resource: Resource | null
      arguments: Json
      invocation: CommandInvocation | null
      /** Available only for this plugin's trusted user extension.actions invocation with legacyTaskCleanup permission. */
      taskCleanup?: LegacyTaskCleanupCommandApi
    }) => Json | void | Promise<Json | void>) => Disposable
  }
  readonly placements: { show: (id: string, options?: string | PlacementOptions) => Promise<string>, hide: (id: string, options?: string | PlacementOptions) => Promise<string | null> }
  readonly window: { readonly styles: { set: (id: string, css: string) => Promise<void>, remove: (id: string) => Promise<void> } }
  readonly workbench: { readonly panes: readonly PaneSnapshot[], onPanesChange: (listener: (panes: readonly PaneSnapshot[]) => void) => Disposable }
  readonly interactions: { start: (title: string) => Promise<Interaction> }
  readonly views: { broadcast: (message: Json) => Promise<void>, open: (type: string, options?: { resource?: Resource | null, state?: Json }) => Promise<string> }
  readonly resources: ResourceApi
  readonly network: NetworkApi
  readonly storage: { get: () => Promise<Json>, set: (value: Json) => Promise<void> }
  readonly notifications: { show: (notification: { title: string, body: string }) => Promise<boolean> }
  readonly schedules: ScheduleApi
}
