/**
 * B3 MCP foundation: the REAL capabilities.mcp face + the GET
 * /v1/runtime/tools diagnostics source (work order B3 MCP 地基 ②③; audit
 * named-caliber-1.md §B1 ②-5/③ and §B5 ①/③).
 *
 * #165 S2 换核注记（Pi 单核换核）：真值面从「旧内核 tool.ids() 枚举投影」
 * 切到「当前真实登记工具」（§6.1 行2「mcp-face.ts 旧核投影全部清除」）：
 *   registeredToolIds = EXACT-NAME 注册面（DSH 插件挂载期 registerToolNames
 *   → registerExternalToolNames 动态并表 + 外部 MCP provider publishCatalog
 *   Names）∪ 静态族名册（gui/legal/knowledge/memory/attachment/delegation/
 *   first-party/proxy/officecli——ALLOWED_TOOL_NAMES 具名清单）。工具执行在
 *   runtime 进程内（S3 串案步接执行臂），不存在「内核未启动=面不可用」——
 *   枚举恒可用、零内核预热（旧 ensureReady 预热路径随 sidecar 退役）。
 *
 * Capability wire shape mirrors the original contracts/capabilities.js
 * mcpCapabilityState + mcp block (audit §B5 ③, shell consumer authoritative):
 *   {status, enabled, available?, reason?, configuredServers, connectedServers,
 *    toolCount, lastError?, search{...}}.
 */
import { describeKernelTool, externalToolNames, OFFICECLI_TOOL_IDS, type ToolPolicyFace } from './tool-allowlist.js';
import { FIRST_PARTY_TOOL_NAMES, KNOWLEDGE_TOOL_NAMES, MEMORY_TOOL_NAMES } from './gui-tools.js';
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
  /** #165 S2：执行核心名（pi=生产唯一核心；stub=显式探针缝）。 */
  delegate: 'pi' | 'stub';
  approvalPolicy: string;
  enumerated: boolean;
  mcp: McpCapabilityFace;
  servers: { id: string; configured: boolean; connected: boolean; toolCount: number }[];
  allowList: { kind: 'named-exact'; legal: string[]; gui: string[]; proxy: string[]; external: string[]; knowledge: string[]; memory: string[]; firstParty?: string[]; officecli?: string[] };
  tools: KernelToolDiagnostics[];
}

/** B5 external provider face (McpToolProvider implements this shape via
 * snapshot()); typed structurally to keep mcp-face free of provider internals. */
export interface ExternalMcpFaceSource {
  snapshot(): McpProviderSnapshot;
}

/** The stub-delegate runtime has no model runtime at all - the honest face is
 * unavailable+disabled (probe-approvals guards exactly this). */
export function stubMcpFace(): McpCapabilityFace {
  return {
    status: 'unavailable',
    enabled: false,
    available: false,
    reason: 'no tool face (stub delegate - JUSCITE_DELEGATE=stub explicit probe seam)',
    configuredServers: 0,
    connectedServers: 0,
    toolCount: 0,
    search: { enabled: false, mode: 'auto', active: false, indexedToolCount: 0, advertisedToolCount: 0 },
  };
}

export class McpFaceMonitor {
  constructor(
    private deps: {
      /** #165 S2：当前真实登记工具名（EXACT-NAME 注册面 ∪ 静态族名册）。 */
      registeredToolIds: () => string[];
      configuredServerIds: readonly string[];
      approvalPolicy: string;
      legalToolNames: readonly string[];
      guiToolNames: readonly string[];
      /** B5: runtime-side external MCP provider (pkulaw etc.) - merged into
       * the face; absent/disabled leaves the registry-only face. */
      external?: ExternalMcpFaceSource;
      /** 执行核心名（诊断 face 字面域）。 */
      delegateKind: 'pi' | 'stub';
    },
  ) {}

  /** 登记面枚举（进程内注册表，恒可用；保留 async 调用形状=路由零改）。 */
  private async enumerate(_force = false): Promise<{ ids: string[]; error?: string }> {
    return { ids: this.deps.registeredToolIds() };
  }

  private isMcpToolId(id: string): boolean {
    // only OUR mcp-origin ids count (own-namespace server tools + allowed bare
    // forwards); kernel built-ins and unknown foreign-shaped ids do not
    return describeKernelTool(id, this.deps.approvalPolicy).source.startsWith('mcp:');
  }

  async capability(): Promise<McpCapabilityFace> {
    const { ids } = await this.enumerateForFace();
    const external = this.deps.external?.snapshot();
    const configured = this.deps.configuredServerIds;
    // S2 换核：本 runtime 自有工具面（juscite-gui 族）= 进程内注册表，登记
    // 名册非空即已连接（不再以 `<server>_` 前缀形状判连接——裸名是登记常态）。
    const connected = configured.filter((server) =>
      ids.some((id) => id === server || id.startsWith(`${server}_`) || id.startsWith(`${server}/`)),
    );
    const mcpToolCount = ids.filter((id) => this.isMcpToolId(id)).length;
    // Proxied external tools are registered names in the registry truth; count
    // each catalog tool once (registry sighting wins, catalog fills cold ones).
    const externalIsRegistered = new Set(externalToolNames());
    const proxiedVisible = ids.filter((id) => externalIsRegistered.has(describeKernelTool(id, this.deps.approvalPolicy).name)).length;
    const externalToolCount = external?.enabled ? external.toolCount : 0;
    const toolCount = mcpToolCount + Math.max(0, externalToolCount - proxiedVisible);
    const externalConnected = external?.enabled ? external.connectedServers : 0;
    const totalConnected = connected.length + externalConnected;
    const extraConfigured = external?.enabled ? external.configuredServers : 0;
    const state =
      totalConnected > 0
        ? { status: 'available' as const, enabled: true, available: true }
        : {
            status: 'unavailable' as const,
            enabled: true,
            available: false,
            reason: external?.lastError ?? 'no MCP servers connected',
          };
    const search = external?.enabled
      ? external.search
      : { enabled: false, mode: 'auto', active: false, indexedToolCount: toolCount, advertisedToolCount: toolCount };
    return {
      ...state,
      configuredServers: configured.length + extraConfigured,
      connectedServers: totalConnected,
      toolCount,
      ...(external?.lastError ? { lastError: external.lastError } : {}),
      search: {
        enabled: search.enabled,
        mode: search.mode,
        active: search.active,
        indexedToolCount: search.indexedToolCount,
        advertisedToolCount: search.advertisedToolCount,
      },
    };
  }

  /** 登记面恒可用（保留缓存形状调位点，语义=直读）。 */
  private async enumerateForFace(): Promise<{ ids: string[]; error?: string }> {
    return this.enumerate(false);
  }

  /** GET /v1/runtime/tools body: registered tool names / source / policy. */
  async toolsDiagnostics(): Promise<McpToolsDiagnostics> {
    const { ids } = await this.enumerate(true);
    const external = this.deps.external?.snapshot();
    const configured = this.deps.configuredServerIds;
    const servers: McpToolsDiagnostics['servers'] = configured.map((id) => {
      const own = ids.filter((tool) => tool === id || tool.startsWith(`${id}_`) || tool.startsWith(`${id}/`));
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
      delegate: this.deps.delegateKind,
      approvalPolicy: this.deps.approvalPolicy,
      enumerated: true,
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
        firstParty: [...FIRST_PARTY_TOOL_NAMES],
        officecli: [...OFFICECLI_TOOL_IDS],
      },
      tools: ids.map((id) => describeKernelTool(id, this.deps.approvalPolicy)),
    };
  }
}
