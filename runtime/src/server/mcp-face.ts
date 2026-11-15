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
import { describeKernelTool, type ToolPolicyFace } from './tool-allowlist.js';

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
  allowList: { kind: 'named-exact'; legal: string[]; gui: string[] };
  tools: KernelToolDiagnostics[];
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
  constructor(
    private deps: {
      client: { toolIds(): Promise<string[]> };
      configuredServerIds: readonly string[];
      approvalPolicy: string;
      legalToolNames: readonly string[];
      guiToolNames: readonly string[];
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
    return this.cache;
  }

  private isMcpToolId(id: string): boolean {
    // only OUR mcp-origin ids count (own-namespace server tools + allowed bare
    // forwards); kernel built-ins and unknown foreign-shaped ids do not
    return describeKernelTool(id, this.deps.approvalPolicy).source.startsWith('mcp:');
  }

  async capability(): Promise<McpCapabilityFace> {
    const { ids, error } = await this.enumerate();
    const configured = this.deps.configuredServerIds;
    const connected = configured.filter((server) => ids.some((id) => id.startsWith(`${server}_`)));
    const toolCount = ids.filter((id) => this.isMcpToolId(id)).length;
    // state derivation mirrors the original mcpCapabilityState (Kun
    // contracts/capabilities.js:349-361): connected => available; else
    // unavailable with the lastError reason (MCP is enabled - writeConfig
    // registers the juscite-gui server for every opencode-delegate runtime)
    const state =
      connected.length > 0
        ? { status: 'available' as const, enabled: true, available: true }
        : { status: 'unavailable' as const, enabled: true, available: false, reason: error ?? 'no MCP servers connected' };
    return {
      ...state,
      configuredServers: configured.length,
      connectedServers: connected.length,
      toolCount,
      ...(error ? { lastError: error } : {}),
      search: { enabled: false, mode: 'auto', active: false, indexedToolCount: toolCount, advertisedToolCount: toolCount },
    };
  }

  /** GET /v1/runtime/tools body: registered tool names / source / policy. */
  async toolsDiagnostics(): Promise<McpToolsDiagnostics> {
    const { ids, error } = await this.enumerate(true);
    const configured = this.deps.configuredServerIds;
    const servers = configured.map((id) => {
      const own = ids.filter((tool) => tool.startsWith(`${id}_`));
      return { id, configured: true, connected: own.length > 0, toolCount: own.length };
    });
    return {
      delegate: 'opencode',
      approvalPolicy: this.deps.approvalPolicy,
      enumerated: !error,
      mcp: await this.capability(),
      servers,
      allowList: { kind: 'named-exact', legal: [...this.deps.legalToolNames], gui: [...this.deps.guiToolNames] },
      tools: ids.map((id) => describeKernelTool(id, this.deps.approvalPolicy)),
    };
  }
}
