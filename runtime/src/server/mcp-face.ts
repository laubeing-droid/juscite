/**
 * B3 MCP foundation: the REAL capabilities.mcp face + the GET
 * /v1/runtime/tools diagnostics source (work order B3 MCP 地基 ②③; audit
 * named-caliber-1.md §B1 ②-5/③ and §B5 ①/③).
 *
 * Architecture note (kernel-managed MCP): in the original runtime
 * (juscite-Kun版) the runtime itself owned MCP clients and the registry, so
 * it KNEW connection state. Here the opencode kernel spawns the servers from
 * the opencode.json `mcp` section (writeConfig) - the runtime's observable
 * truth is the kernel's own tool enumeration (tool.ids()): every enumerated
 * id carrying `<server>_<tool>` shape proves that server is up and its tools
 * are visible to the model. This monitor therefore derives the face from a
 * LIVE kernel probe instead of mirroring config and hoping:
 *   configuredServers = server ids we wrote into the mcp section;
 *   connectedServers  = configured ids with at least one enumerated tool;
 *   toolCount         = enumerated ids of MCP shape (kernel built-ins
 *                       excluded), allowed or not - honest observation;
 *   lastError         = enumeration failure / kernel-not-up reason.
 *
 * Laziness is honest: the sidecar boots on the first turn (ensureReady), so
 * right after runtime start the kernel is NOT up and the face reports
 * unavailable + reason. This monitor never spawns the kernel by itself - a
 * diagnostics read must not burn a sidecar boot.
 *
 * Capability wire shape mirrors the original contracts/capabilities.js
 * mcpCapabilityState + mcp block (audit §B5 ③, shell consumer authoritative):
 *   {status, enabled, available?, reason?, configuredServers, connectedServers,
 *    toolCount, lastError?, search{enabled,mode,active,indexedToolCount,
 *    advertisedToolCount}}. This build has no BM25 tool search
 * (mcp-tool-search), so search.enabled is honestly false and indexed/
 * advertised fall back to toolCount (the original's own default).
 */
import { describeKernelTool, externalToolNames, OFFICECLI_TOOL_IDS, type ToolPolicyFace } from './tool-allowlist.js';
import { CODEX_AUTH_TOOL_NAMES, FIRST_PARTY_TOOL_NAMES, KNOWLEDGE_TOOL_NAMES, LEARNING_TOOL_NAMES, MEMORY_TOOL_NAMES } from './gui-tools.js';
import { MCP_PROXY_TOOL_NAMES } from '../mcp/tool-search.js';
import type { McpProviderSnapshot } from '../mcp/provider.js';

export interface McpCapabilityFace {
  status: 'available' | 'unavailable' | 'disabled';
  enabled: boolean;
  available?: boolean;
  reason?: string;
  configuredServers: number;
  connectedServers: number;
  toolCount: number;
  lastError?: string;
  search: {
    enabled: boolean;
    mode: string;
    active: boolean;
    indexedToolCount: number;
    advertisedToolCount: number;
  };
}

export interface KernelToolDiagnostics {
  id: string;
  name: string;
  source: string;
  allowed: boolean;
  policy: ToolPolicyFace;
}

export interface McpToolsDiagnostics {
  delegate: 'opencode';
  approvalPolicy: string;
  enumerated: boolean;
  mcp: McpCapabilityFace;
  servers: { id: string; configured: boolean; connected: boolean; toolCount: number }[];
  allowList: { kind: 'named-exact'; legal: string[]; gui: string[]; proxy: string[]; external: string[]; knowledge: string[]; memory: string[]; learning: string[]; codexAuth?: string[]; firstParty?: string[]; officecli?: string[] };
  tools: KernelToolDiagnostics[];
}

/** B5 external provider face (McpToolProvider implements this shape via
 * snapshot()); typed structurally to keep mcp-face free of provider internals. */
export interface ExternalMcpFaceSource {
  snapshot(): McpProviderSnapshot;
}

/** The stub-delegate runtime has no kernel and no MCP section at all - the
 * honest face is unavailable+disabled (probe-approvals guards exactly this). */
export function stubMcpFace(): McpCapabilityFace {
  return {
    status: 'unavailable',
    enabled: false,
    available: false,
    reason: 'no MCP server configured (stub delegate - no opencode kernel)',
    configuredServers: 0,
    connectedServers: 0,
    toolCount: 0,
    search: { enabled: false, mode: 'auto', active: false, indexedToolCount: 0, advertisedToolCount: 0 },
  };
}

/** Snapshot freshness window: repeated /v1/runtime/info or diagnostics reads
 * share one kernel enumeration (2s) instead of hammering tool.ids(). */
const SNAPSHOT_TTL_MS = 2_000;

export class McpFaceMonitor {
  private cache?: { at: number; ids: string[]; error?: string };
  private inflight?: Promise<void>;
  constructor(
    private deps: {
      client: { toolIds(): Promise<string[]> };
      configuredServerIds: readonly string[];
      approvalPolicy: string;
      legalToolNames: readonly string[];
      guiToolNames: readonly string[];
      /** B5: runtime-side external MCP provider (pkulaw etc.) - merged into
       * the face; absent/disabled leaves the pre-B5 kernel-only face. */
      external?: ExternalMcpFaceSource;
    },
  ) {}

  /** Live kernel enumeration (cached SNAPSHOT_TTL_MS; pass true to force). */
  private async enumerate(force = false): Promise<{ ids: string[]; error?: string }> {
    if (!force && this.cache && Date.now() - this.cache.at < SNAPSHOT_TTL_MS) return this.cache;
    try {
      const ids = await this.deps.client.toolIds();
      this.cache = { at: Date.now(), ids };
    } catch (err) {
      // honest failure face: e.g. "opencode sidecar not ready" before the
      // first turn warms the kernel - never fake a connected state
      const error = String((err as Error)?.message ?? err);
      this.cache = { at: Date.now(), ids: [], error };
    }
    return this.cache!;
  }

  /** Cold-enumeration budget for the face path: a warming sidecar may take
   * 5-15s to accept the first tool.ids() probe; the face must never hold the
   * HTTP response that long (live evidence: the shell's runtime-ensure
   * identity window on /v1/runtime/info is ~2s - a cold enumeration past it
   * made the watchdog kill every freshly-started runtime, 2026-11-16).
   * 400ms keeps the whole cold info response (module-prewarmed skill face +
   * this race + local faces) safely inside the window even when every face
   * pays its worst case on the same cold read. */
  private static readonly FACE_ENUMERATE_BUDGET_MS = 400;

  /**
   * Face source for /v1/runtime/info: fresh cache is served as-is; a stale or
   * cold read kicks a single-flight background refresh and returns known state
   * at once. Only a truly cold read waits - and even then bounded, degrading
   * to the honest "sidecar warming" face instead of hanging the response.
   * Diagnostics (toolsDiagnostics) keeps the forced live enumeration.
   */
  private async enumerateForFace(): Promise<{ ids: string[]; error?: string }> {
    if (this.cache && Date.now() - this.cache.at < SNAPSHOT_TTL_MS) return this.cache;
    if (!this.inflight) {
      this.inflight = this.deps.client.toolIds()
        .then((ids) => { this.cache = { at: Date.now(), ids }; })
        .catch((err) => {
          const error = String((err as Error)?.message ?? err);
          this.cache = { at: Date.now(), ids: [], error };
        })
        .finally(() => { this.inflight = undefined; });
    }
    if (this.cache) return this.cache; // stale-but-known beats waiting on a warming sidecar
    const settled = await Promise.race([
      this.inflight!.then(() => true as const),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), McpFaceMonitor.FACE_ENUMERATE_BUDGET_MS)),
    ]);
    return settled && this.cache
      ? this.cache
      : { ids: [], error: 'kernel tool enumeration in progress (opencode sidecar warming)' };
  }

  private isMcpToolId(id: string): boolean {
    // only OUR mcp-origin ids count (own-namespace server tools + allowed bare
    // forwards); kernel built-ins and unknown foreign-shaped ids do not
    return describeKernelTool(id, this.deps.approvalPolicy).source.startsWith('mcp:');
  }

  async capability(): Promise<McpCapabilityFace> {
    const { ids, error } = await this.enumerateForFace();
    const external = this.deps.external?.snapshot();
    const configured = this.deps.configuredServerIds;
    const connected = configured.filter((server) => ids.some((id) => id.startsWith(`${server}_`)));
    const kernelMcpCount = ids.filter((id) => this.isMcpToolId(id)).length;
    // Proxied external tools show up as `juscite-gui_mcp_...` kernel ids; count
    // each catalog tool once (kernel sighting wins, catalog fills cold/new ones).
    const externalIsRegistered = new Set(externalToolNames());
    const proxiedVisible = ids.filter((id) => externalIsRegistered.has(describeKernelTool(id, this.deps.approvalPolicy).name)).length;
    const externalToolCount = external?.enabled ? external.toolCount : 0;
    const toolCount = kernelMcpCount + Math.max(0, externalToolCount - proxiedVisible);
    const externalConnected = external?.enabled ? external.connectedServers : 0;
    const totalConnected = connected.length + externalConnected;
    const extraConfigured = external?.enabled ? external.configuredServers : 0;
    // state derivation mirrors the original mcpCapabilityState (Kun
    // contracts/capabilities.js:349-361): connected => available; else
    // unavailable with the lastError reason (MCP is enabled - writeConfig
    // registers the juscite-gui server for every opencode-delegate runtime)
    const state =
      totalConnected > 0
        ? { status: 'available' as const, enabled: true, available: true }
        : {
            status: 'unavailable' as const,
            enabled: true,
            available: false,
            reason: error ?? external?.lastError ?? 'no MCP servers connected',
          };
    const search = external?.enabled
      ? external.search
      : { enabled: false, mode: 'auto', active: false, indexedToolCount: toolCount, advertisedToolCount: toolCount };
    return {
      ...state,
      configuredServers: configured.length + extraConfigured,
      connectedServers: totalConnected,
      toolCount,
      ...((error ?? external?.lastError) ? { lastError: error ?? external?.lastError } : {}),
      search: {
        enabled: search.enabled,
        mode: search.mode,
        active: search.active,
        indexedToolCount: search.indexedToolCount,
        advertisedToolCount: search.advertisedToolCount,
      },
    };
  }

  /** GET /v1/runtime/tools body: registered tool names / source / policy. */
  async toolsDiagnostics(): Promise<McpToolsDiagnostics> {
    const { ids, error } = await this.enumerate(true);
    const external = this.deps.external?.snapshot();
    const configured = this.deps.configuredServerIds;
    const servers: McpToolsDiagnostics['servers'] = configured.map((id) => {
      const own = ids.filter((tool) => tool.startsWith(`${id}_`));
      return { id, configured: true, connected: own.length > 0, toolCount: own.length };
    });
    if (external?.enabled) {
      for (const server of external.servers) {
        if (!servers.some((entry) => entry.id === server.id)) {
          servers.push({
            id: server.id,
            configured: true,
            connected: server.status === 'connected',
            toolCount: server.toolCount,
          });
        }
      }
    }
    return {
      delegate: 'opencode',
      approvalPolicy: this.deps.approvalPolicy,
      enumerated: !error,
      mcp: await this.capability(),
      servers,
      allowList: {
        kind: 'named-exact',
        legal: [...this.deps.legalToolNames],
        gui: [...this.deps.guiToolNames],
        proxy: [...MCP_PROXY_TOOL_NAMES],
        external: externalToolNames(),
        knowledge: [...KNOWLEDGE_TOOL_NAMES],
        memory: [...MEMORY_TOOL_NAMES],
        learning: [...LEARNING_TOOL_NAMES],
        codexAuth: [...CODEX_AUTH_TOOL_NAMES],
        firstParty: [...FIRST_PARTY_TOOL_NAMES],
        officecli: [...OFFICECLI_TOOL_IDS],
      },
      tools: ids.map((id) => describeKernelTool(id, this.deps.approvalPolicy)),
    };
  }
}
