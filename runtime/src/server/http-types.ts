/**
 * Shared types for the HTTP server, runtime context, and DSH plugin API face.
 */
import type { IncomingMessage } from 'node:http';
import type { Store } from '../store/db.js';
import type { EventBus } from './events.js';
import type { CompactionSummarizer } from './thread-ops.js';
import type { GuiToolContext } from './gui-tools.js';
import type { McpFaceMonitor } from './mcp-face.js';
import type { McpToolProvider } from '../mcp/provider.js';
import type { ApprovalGate } from './approval-gate.js';
import type { HostCallGate } from './host-call-gate.js';
import type { UserInputGate } from './user-input-gate.js';
import type { OfficeFallbackRegistry } from './office-fallback.js';
import type { DelegationRuntime } from '../delegation/delegation-runtime.js';
import type { ToolCatalogMonitor } from './tool-catalog.js';
import type { ModelCatalog } from './model-face.js';
import type { FileMemoryStore } from './memory.js';
import type { FileAttachmentStore } from './attachments.js';

export interface ServerConfig {
  host: string;
  port: number;
  dataDir: string;
  lawMirrorRoot?: string;
  lawOpsBase?: string;
  lawLcccReleaseBase?: string;
  anonymizerRoot?: string;
  jcRoot?: string;
  pythonLauncher?: string;
  model?: string;
  approvalPolicy?: string;
  sandboxMode?: string;
  tokenEconomyMode?: boolean;
  insecure: boolean;
  token: string;
  startedAt: Date;
}

export interface RuntimeContext {
  bindPersonalisation?: (read: () => import('../modules/mike-personalisation/preferences.js').Personalisation) => void;
  modelConcurrencyProbe?: (count: number, signal: AbortSignal) => Promise<import('../delegate/model-probe.js').ModelProbeResult>;
  authorizeRequest?: (
    request: IncomingMessage,
    bindIdentity?: (identity: { principalId?: string; identityRequired?: boolean }) => void,
  ) => Promise<Response | undefined>;
  shareDelegate?: (request: IncomingMessage, url: URL) => Promise<Response | undefined>;
  teamDelegate?: (request: IncomingMessage, url: URL) => Promise<Response>;
  config: ServerConfig;
  servedModel: string;
  store: Store;
  bus: EventBus;
  turns: import('../delegate/turn-manager.js').TurnManager;
  compaction?: { summarizer?: CompactionSummarizer; schedule(threadId: string, intent: { keepRecent: number; mode: string }): void };
  guiTools?: GuiToolContext;
  gate: ApprovalGate;
  hostCallGate?: HostCallGate;
  userInputGate: UserInputGate;
  mcpFace?: McpFaceMonitor;
  mcpProvider?: McpToolProvider;
  officeFallback?: OfficeFallbackRegistry;
  memoryStore?: FileMemoryStore;
  attachmentStore?: FileAttachmentStore;
  modelCatalog?: ModelCatalog;
  modelsProviders?: () => Promise<unknown>;
  setPiOutboundGate?: (gate: (domain: string) => void, airplane?: { signal(): AbortSignal | undefined }) => void;
  delegation?: DelegationRuntime;
  toolCatalog?: ToolCatalogMonitor;
  modelAuth?: import('../credentials/auth-interaction-service.js').AuthInteractionService;
  hostKeychain?: import('./keychain-bridge.js').HostKeychainFace;
  dshClientBundles?: () => DshClientBundleEntry[];
  dshClientBundlesPhase?: () => 'mounting' | 'final';
  dshPluginApi?: DshPluginApiFace;
  webAppDir?: string;
}

export interface DshPluginApiFace {
  setToolAudit?(append: (event: { kind: string; threadId: string; subject: string; payload: { tool: string; phase: 'returned' | 'threw'; actor?: string } }) => void): void;
  auditResponse?(pluginId: string, outcome: 'ok' | 'error'): void;
  connectionResolve(pathname: string):
    | { pluginId: string; path: string; methods: string[]; requestBody: 'buffered' | 'streaming'; fetch: (request: unknown) => Promise<unknown> }
    | undefined;
  requestRejection(headers: unknown): 403 | 401 | undefined;
  webServerResolve(method: string, pathname: string):
    | { kind: 'match'; route: { pluginId: string; kind: 'exact' | 'prefix'; path: string; handler?: (req: unknown, res: unknown) => void | Promise<void>; resource?: (request: unknown, peer?: unknown) => Promise<unknown> } }
    | { kind: 'method-not-allowed'; allow: 'GET, HEAD' }
    | undefined;
  toolCatalogRecords(): Array<{ module: string; name: string; description: string; inputSchema: Record<string, unknown>; policy: 'auto' | 'on-request' | 'never' }>;
  runTool(toolName: string, args: Record<string, unknown>, jctx: { threadId: string; mode: string; turnId?: string; callId?: string; workspace?: string; signal?: AbortSignal; assertAdmission?: () => void }): Promise<{ module: string; result: Record<string, unknown> }>;
}

export interface DshClientBundleEntry {
  plugin: string;
  file: string;
  platform?: string;
}
