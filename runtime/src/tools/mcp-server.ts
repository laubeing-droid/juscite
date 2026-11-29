/**
 * juscite-gui MCP stdio 协议面（A4/B3 minimal seed）。
 *
 * #165 S3 注记（方案 §3.3「将既有工具处理函数从会立即读 stdin/退出进程的入口
 * 提取」+「旧路由由拥有者和现有调用者复核，仍可供原来的非引擎访问使用」）：
 * 工具处理函数层（goal/todo/create_plan/user_input/合规上下文三件/knowledge
 * 对/记忆四件/附件三件/request_office_fallback/delegate_task + 一方 24）整体
 * 提炼到 tools/juscite-gui-tools.ts（纯执行层，runtime 进程内 Pi 工具目录与
 * 本 stdio 面共同消费）；本文件收敛为 stdio 协议面——JSON-RPC 框架 + 旧归属
 * 查找（resolveThreadContext，gui-tool-context 旧梯子）+ 执行器侧审批回环
 * （approvalAsk）+ B5 动态目录代理分支。协议面（tools/list、tools/call 的
 * 请求/响应形状、isError 约定、§11 boundToolPayloadText 收口）零变化。
 *
 * The kernel (opencode 1.19.5) historically spawned this from the opencode.json
 * `mcp` section. Under the Pi core (#165) nothing spawns it in production -
 * the face stays for probe fixtures and non-engine access (旧路由保留面).
 *
 * Architecture translation: an MCP server has no session identity, so each
 * static call first resolves the owning thread through the runtime HTTP face
 * (GET /v1/runtime/gui-tool-context - server/gui-tools.ts resolution ladder).
 * The in-process Pi path does NOT use this ladder: thread/turn identity is
 * bound at turn execution (方案 §3.3「Pi 路径绕开按工具名求归属的旧查找」).
 */
import { createInterface } from 'node:readline';
import { runtimeFetch, runtimeToken, runtimeUrl } from './runtime-face.js';
import { officeFallbackEligible } from './office-fallback-client.js';
import { JUSCITE_GUI_TOOL_DEFS, boundToolPayloadText, createToolStream, finalizeToolStream, type ToolDef, type ToolUpdateFn } from './juscite-gui-tools.js';
import { ToolError, ToolResultIsError } from './tool-result.js';
import { DEFAULT_MCP_SEARCH, type McpSearchConfig } from '../mcp/config.js';
import {
  MCP_CALL_TOOL_NAME,
  MCP_DESCRIBE_TOOL_NAME,
  MCP_REFRESH_CATALOG_TOOL_NAME,
  MCP_SEARCH_TOOL_NAME,
  clampTopK,
  describeCatalogRecord,
  searchMcpTools,
  validateMcpArguments,
  validateSearchArguments,
  type McpCatalogRecord,
} from '../mcp/tool-search.js';

// A9: the reserved plan dir comes from the shared contract (shared/gui-plan.ts
// - the same value the renderer and the original runtime pin).

/** A6: how long the approval long-poll may hang (mirrors the runtime gate's
 * TTL, JUSCITE_APPROVAL_TIMEOUT_MS / default 120s; +15s client margin). */
const APPROVAL_ASK_TIMEOUT_MS = (Number(process.env.JUSCITE_APPROVAL_TIMEOUT_MS) || 120_000) + 15_000;
/** A7: the interactive GUI gate tool pair (original local-tool-host.js:291-292
 * built the same implementation under both names). They intentionally suspend
 * the turn awaiting the user and never enter the approval gate. */
const USER_INPUT_TOOL_NAMES = new Set(['user_input', 'request_user_input']);

if (!runtimeUrl()) {
  process.stderr.write('[juscite-gui] JUSCITE_RUNTIME_URL not set - tools will fail until the runtime config carries it\n');
}

// ---------------------------------------------------------------------------
// runtime HTTP face
// ---------------------------------------------------------------------------

/** Resolve the thread this tool call operates on (see server/gui-tools.ts).
 * `callId` = the kernel tool part id recorded at part sighting - the exact
 * correlation key for the B6 streaming channel (tool-stream.ts).
 * A9: the resolved context also carries the turn's effective mode and its
 * reserved plan context (gui_plan row) for create_plan. */
async function resolveThreadContext(tool: string): Promise<{ threadId: string; turnId?: string; workspace?: string; mode: string; callId?: string; guiPlan?: import('../shared/gui-plan.js').GuiPlanContext }> {
  const r = await runtimeFetch(`/v1/runtime/gui-tool-context?tool=${encodeURIComponent(tool)}`);
  if (r.status !== 200 || !r.body?.threadId) {
    throw new ToolError(`no active thread context for ${tool} (start a turn first)`);
  }
  return r.body;
}

// ---------------------------------------------------------------------------
// A6 approval interception (the executor-side gate; stdio 面专用回环长轮询——
// runtime 进程内 Pi 面直驱 askToolApproval 绑定回合，不经此回环)
// ---------------------------------------------------------------------------

/**
 * Ask the runtime whether this tool call may run BEFORE executing it.
 * Under an asking runtime approval policy the call parks an approval
 * (approval_requested -> shell card) and long-polls the adjudication:
 *   allow                -> null-ish pass-through, the tool runs
 *   deny / expired (TTL) -> ToolError (named isError refusal, tool never runs)
 * Non-asking policies answer {required:false} immediately (whitelist
 * fallback mode - SPEC §6: 未配置审批时的兜底).
 */
async function approvalAsk(
  threadId: string,
  tool: string,
  args: Record<string, unknown>,
  toolPolicy: 'auto' | 'on-request' | 'never',
): Promise<{ approvalId: string; decision: string } | null> {
  const res = await fetch(`${runtimeUrl()}/v1/runtime/approvals/ask`, {
    method: 'POST',
    headers: {
      ...(runtimeToken() ? { authorization: `Bearer ${runtimeToken()}` } : {}),
      'content-type': 'application/json',
    },
    body: JSON.stringify({ threadId, tool, args, policy: toolPolicy }),
    signal: AbortSignal.timeout(APPROVAL_ASK_TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => null)) as { required?: boolean; approvalId?: string; decision?: string; message?: string } | null;
  if (res.status === 200) {
    if (body?.required !== true) return null; // gate not armed (policy not asking)
    return { approvalId: String(body.approvalId ?? ''), decision: String(body.decision ?? '') };
  }
  // 409 no running turn / double-park, 5xx runtime trouble: fail closed
  throw new ToolError(`approval gate refused ${tool} (${res.status}: ${body?.message ?? 'no message'})`);
}

// ---------------------------------------------------------------------------
// B5 external MCP catalog (runtime holds the SDK clients; this process is a
// thin protocol face). Direct mode below the auto threshold exposes every
// catalog tool as `mcp_<server>_<tool>`; at/above 24 tools (or mode=search)
// only the BM25 discovery quartet is advertised, exactly like the original.
// ---------------------------------------------------------------------------

interface McpCatalogSnapshot {
  enabled: boolean;
  initialized: boolean;
  primaryLegalSource: string | null;
  search: {
    enabled: boolean;
    mode: string;
    active: boolean;
    indexedToolCount: number;
    advertisedToolCount: number;
    topKDefault: number;
    topKMax: number;
    minScore: number;
  };
  servers: Array<Record<string, unknown>>;
  tools: McpCatalogRecord[];
}

const EMPTY_CATALOG: McpCatalogSnapshot = {
  enabled: false,
  initialized: true,
  primaryLegalSource: null,
  search: {
    enabled: false,
    mode: 'auto',
    active: false,
    indexedToolCount: 0,
    advertisedToolCount: 0,
    topKDefault: DEFAULT_MCP_SEARCH.topKDefault,
    topKMax: DEFAULT_MCP_SEARCH.topKMax,
    minScore: DEFAULT_MCP_SEARCH.minScore,
  },
  servers: [],
  tools: [],
};

let catalogCache: { at: number; value: McpCatalogSnapshot } | undefined;
const CATALOG_TTL_MS = 1_500;

/** Fetch the sanitized catalog from the runtime face. Failure is honest: an
 * empty catalog (static tools keep working), never a fabricated entry. */
async function fetchCatalog(force = false): Promise<McpCatalogSnapshot> {
  if (!force && catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.value;
  try {
    const res = await runtimeFetch('/v1/runtime/mcp/catalog', { timeoutMs: 5_000 });
    const value = res.status === 200 && res.body && typeof res.body === 'object'
      ? (res.body as McpCatalogSnapshot)
      : EMPTY_CATALOG;
    catalogCache = { at: Date.now(), value };
    return value;
  } catch {
    catalogCache = { at: Date.now(), value: EMPTY_CATALOG };
    return EMPTY_CATALOG;
  }
}

function searchConfigOf(catalog: McpCatalogSnapshot): McpSearchConfig {
  return {
    ...DEFAULT_MCP_SEARCH,
    enabled: true,
    mode: catalog.search.mode as McpSearchConfig['mode'],
    autoThresholdToolCount: DEFAULT_MCP_SEARCH.autoThresholdToolCount,
    topKDefault: catalog.search.topKDefault,
    topKMax: catalog.search.topKMax,
    minScore: catalog.search.minScore,
  };
}

interface DynamicTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  policy: 'auto' | 'on-request' | 'never';
  kind: 'search' | 'describe' | 'call' | 'refresh' | 'external';
  toolId?: string;
}

function dynamicTools(catalog: McpCatalogSnapshot): DynamicTool[] {
  if (!catalog.enabled || catalog.tools.length === 0) return [];
  if (catalog.search.active) {
    return [
      {
        name: MCP_SEARCH_TOOL_NAME,
        description: 'Search connected MCP tools by natural-language intent, server, action, and parameter names.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'The user intent or task to find MCP tools for.' },
            topK: { type: 'number', description: 'Maximum number of matching tools to return.' },
            serverId: { type: 'string', description: 'Optional MCP server id to search within.' },
          },
          required: ['query'],
        },
        policy: 'auto',
        kind: 'search',
      },
      {
        name: MCP_DESCRIBE_TOOL_NAME,
        description: 'Return the full schema and metadata for a connected MCP tool found by mcp_search.',
        inputSchema: {
          type: 'object',
          properties: { toolId: { type: 'string', description: 'Canonical MCP tool id in the form serverId/toolName.' } },
          required: ['toolId'],
        },
        policy: 'auto',
        kind: 'describe',
      },
      {
        name: MCP_CALL_TOOL_NAME,
        description: 'Call a connected MCP tool by canonical tool id with JSON arguments.',
        inputSchema: {
          type: 'object',
          properties: {
            toolId: { type: 'string', description: 'Canonical MCP tool id in the form serverId/toolName.' },
            arguments: { type: 'object', description: 'Arguments matching the MCP tool input schema.' },
          },
          required: ['toolId', 'arguments'],
        },
        policy: 'on-request',
        kind: 'call',
      },
      {
        name: MCP_REFRESH_CATALOG_TOOL_NAME,
        description: 'Refresh the MCP tool catalog and rebuild the local search index.',
        inputSchema: { type: 'object', properties: {} },
        policy: 'auto',
        kind: 'refresh',
      },
    ];
  }
  return catalog.tools.map((record) => ({
    name: record.normalizedName,
    description: record.description || `MCP tool ${record.toolName} from ${record.serverId}`,
    inputSchema: (record.inputSchema as Record<string, unknown>) ?? { type: 'object' },
    policy: record.policy,
    kind: 'external' as const,
    toolId: record.toolId,
  }));
}

function hasHardArgumentIssues(issues: string[]): string[] {
  return issues.filter((issue) => !issue.startsWith('[soft]'));
}

/** Proxy one external MCP call through the runtime (approval gate + SDK client
 * live there; this process never holds a token). */
async function proxyExternalCall(
  toolId: string,
  args: Record<string, unknown>,
  ctx: { threadId: string; turnId?: string; workspace?: string; callId?: string },
): Promise<Record<string, unknown> | ToolResultIsError> {
  // 文书域搬迁（2026-11-25）：turnId/workspace/callId 随体透传（gui-tool-context
  // 解析的完整上下文不再在代理面截断；runtime dsh 分支转 exec——线程 scoped
  // 插件工具必需面）。
  const res = await runtimeFetch('/v1/runtime/mcp/call', {
    method: 'POST',
    body: {
      toolId,
      arguments: args,
      threadId: ctx.threadId,
      ...(ctx.turnId !== undefined ? { turnId: ctx.turnId } : {}),
      ...(ctx.workspace !== undefined ? { workspace: ctx.workspace } : {}),
      ...(ctx.callId !== undefined ? { callId: ctx.callId } : {}),
    },
    timeoutMs: 180_000,
  });
  if (res.status !== 200 || !res.body || typeof res.body !== 'object') {
    throw new ToolError(`MCP tool ${toolId} failed (${res.status}: ${res.body?.message ?? 'no message'})`);
  }
  return res.body.isError === true ? new ToolResultIsError(res.body) : (res.body as Record<string, unknown>);
}

async function runDynamicTool(tool: DynamicTool, args: Record<string, unknown>): Promise<Record<string, unknown> | ToolResultIsError> {
  const catalog = await fetchCatalog(tool.kind === 'refresh');
  if (tool.kind === 'search') {
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    if (!query) return new ToolResultIsError({ error: 'query is required' });
    const serverId = typeof args.serverId === 'string' ? args.serverId.trim() : '';
    const config = searchConfigOf(catalog);
    const records = serverId ? catalog.tools.filter((record) => record.serverId === serverId) : catalog.tools;
    const results = searchMcpTools(records, query, clampTopK(args.topK, config), config);
    return {
      query,
      totalIndexed: catalog.tools.length,
      searchedTools: records.length,
      results,
    };
  }
  if (tool.kind === 'describe') {
    const toolId = typeof args.toolId === 'string' ? args.toolId.trim() : '';
    const record = catalog.tools.find((entry) => entry.toolId === toolId);
    if (!record) return new ToolResultIsError({ error: `unknown MCP tool: ${toolId || '(missing toolId)'}` });
    return describeCatalogRecord(record);
  }
  if (tool.kind === 'refresh') {
    const res = await runtimeFetch('/v1/runtime/mcp/refresh', { method: 'POST', body: {}, timeoutMs: 120_000 });
    if (res.status !== 200 || !res.body) {
      throw new ToolError(`MCP catalog refresh failed (${res.status}: ${res.body?.message ?? 'no message'})`);
    }
    return res.body as Record<string, unknown>;
  }
  // direct external tool or mcp_call: resolve the owning turn first (the
  // runtime approval gate attributes the park to that thread), then proxy.
  const ctx = await resolveThreadContext(tool.kind === 'call' ? MCP_CALL_TOOL_NAME : tool.name);
  const toolId = tool.kind === 'call'
    ? (typeof args.toolId === 'string' ? args.toolId.trim() : '')
    : (tool.toolId ?? '');
  const callArgs = tool.kind === 'call'
    ? (args.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments)
        ? (args.arguments as Record<string, unknown>)
        : {})
    : args;
  const record = catalog.tools.find((entry) => entry.toolId === toolId);
  if (!record) return new ToolResultIsError({ error: `unknown MCP tool: ${toolId || '(missing toolId)'}` });
  const issues = [
    ...validateMcpArguments(callArgs, record.inputSchema),
    ...validateSearchArguments(record.toolName, callArgs),
  ];
  const hardIssues = hasHardArgumentIssues(issues);
  if (hardIssues.length > 0) {
    return new ToolResultIsError({
      error: `MCP arguments do not match the schema for ${toolId}`,
      code: 'mcp_argument_validation_failed',
      issues: hardIssues,
      inputSchema: record.inputSchema ?? { type: 'object' },
    });
  }
  return proxyExternalCall(toolId, callArgs, ctx);
}

const send = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);

const TOOLS: ToolDef[] = JUSCITE_GUI_TOOL_DEFS;

async function handleRpc(msg: any): Promise<void> {
  if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') return; // not a request/notification we know
  const isNotification = msg.id === undefined || msg.id === null;
  try {
    switch (msg.method) {
      case 'initialize':
        send({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'juscite-gui', version: '0.3.0' },
          },
        });
        return;
      case 'ping':
        send({ jsonrpc: '2.0', id: msg.id, result: {} });
        return;
      case 'tools/list': {
        // B3-3: original shouldAdvertise(context) for request_office_fallback -
        // visible only while a document_skill_execute structural limitation is
        // still eligible. The status call fails closed to "not advertised".
        // Each listing re-reads the runtime registry (cheap local call), so a
        // kernel that refreshes tools per turn sees the tool appear right after
        // the structural result; kernel cache cadence itself is kernel-side.
        const advertiseOfficeFallback = await officeFallbackEligible();
        const staticVisible = TOOLS.filter((tool) => tool.name !== 'request_office_fallback' || advertiseOfficeFallback);
        const catalog = await fetchCatalog();
        const dynamic = dynamicTools(catalog).filter(
          (tool) => !staticVisible.some((staticTool) => staticTool.name === tool.name),
        );
        const visible = [
          ...staticVisible.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
          ...dynamic.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
        ];
        send({
          jsonrpc: '2.0',
          id: msg.id,
          result: { tools: visible },
        });
        return;
      }
      case 'tools/call': {
        const name = String(msg.params?.name ?? '');
        const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
        const tool = TOOLS.find((t) => t.name === name);
        if (!tool) {
          // B5: external catalog tools (direct mode) and the BM25 discovery
          // quartet. The runtime endpoint owns the approval gate for calls.
          const catalog = await fetchCatalog();
          const dynamic = dynamicTools(catalog).find((entry) => entry.name === name);
          if (!dynamic) {
            send({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `unknown tool: ${name}` } });
            return;
          }
          try {
            const output = await runDynamicTool(dynamic, args);
            if (output instanceof ToolResultIsError) {
              send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: boundToolPayloadText(output.output) }], isError: true } });
            } else {
              send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: boundToolPayloadText(output) }] } });
            }
          } catch (err) {
            const message = err instanceof ToolError ? err.message : String((err as Error)?.message ?? err);
            send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: boundToolPayloadText({ error: message }) }], isError: true } });
          }
          return;
        }
        try {
          const ctx = await resolveThreadContext(tool.name);
          // A6: park the call for adjudication first - allow runs the tool,
          // anything else refuses without executing. A7: the interactive
          // user-input pair is a GUI gate tool - it never enters the approval
          // gate (original policy auto + isInteractiveGuiGateTool exemption,
          // local-tool-host.js:190-196)
          const approval = USER_INPUT_TOOL_NAMES.has(tool.name) ? null : await approvalAsk(ctx.threadId, tool.name, args, tool.policy);
          if (approval !== null && approval.decision !== 'allow') {
            throw new ToolError(`tool ${tool.name} not approved (${approval.decision}) - approval ${approval.approvalId}`);
          }
          // B6: per-call streaming callback - partial snapshots post to the
          // runtime face (tool-stream.ts) while the tool runs; the final frame
          // converges the stream BEFORE the kernel result returns, so the
          // ledger order is partials -> final -> the kernel completion frame.
          const onUpdate: ToolUpdateFn | undefined = createToolStream(tool.name, ctx);
          const output = await tool.run(args, ctx, onUpdate);
          await finalizeToolStream(
            tool.name,
            ctx,
            output instanceof ToolResultIsError ? output.output : output,
            output instanceof ToolResultIsError,
          );
          // §11 工具输出截断（guardrail ①）：模型读到的线材文本必经收口
          // ——清单 >100KB 先降级计数摘要，序列化 >8000 字符再截为
          // 头 4000+尾 1000+省略标注（1.7MB 灌爆上下文的防线，output-guard.ts）
          if (output instanceof ToolResultIsError) {
            // tool-level failure with a structured payload (cancelled user
            // input): MCP convention = result.isError, output stays readable
            send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: boundToolPayloadText(output.output) }], isError: true } });
          } else {
            send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: boundToolPayloadText(output) }] } });
          }
        } catch (err) {
          const message = err instanceof ToolError ? err.message : String((err as Error)?.message ?? err);
          // tool-level failure: MCP convention = result.isError, not a protocol error
          send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: boundToolPayloadText({ error: message }) }], isError: true } });
        }
        return;
      }
      default:
        if (!isNotification) {
          send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `method not found: ${msg.method}` } });
        }
        return; // notifications (initialized/cancelled/...) need no reply
    }
  } catch (err) {
    if (!isNotification) {
      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: String((err as Error)?.message ?? err) } });
    }
  }
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg: unknown;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    process.stderr.write('[juscite-gui] unparseable stdin line skipped\n');
    return;
  }
  void handleRpc(msg);
});
rl.on('close', () => process.exit(0));
process.stderr.write('[juscite-gui] mcp server up (stdio)\n');
