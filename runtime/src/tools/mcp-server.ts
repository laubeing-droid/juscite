/**
 * juscite-gui MCP stdio 协议面（JSON-RPC 框架 + 受限本机启动 + 审批回环 + B5 动态代理）。
 */
import { createInterface } from 'node:readline';
import { BACKGROUND_APPROVAL_TTL_MS } from '../server/approval-gate.js';
import { errorMessage } from '../shared/runtime-utils.js';
import { JUSCITE_GUI_TOOL_DEFS, boundToolPayloadText, createToolStream, finalizeToolStream, type ToolDef } from './juscite-gui-tools.js';
import { buildDynamicTools, fetchMcpCatalog, runDynamicMcpTool, type DynamicTool } from './mcp-dynamic-proxy.js';
import { officeFallbackEligible } from './office-fallback-client.js';
import { runtimeFetch, runtimeToken, runtimeUrl } from './runtime-face.js';
import { ToolError, ToolResultIsError } from './tool-result.js';

const APPROVAL_ASK_TIMEOUT_MS = (Number(process.env.JUSCITE_APPROVAL_TIMEOUT_MS) || 120_000) + 15_000;
const USER_INPUT_TOOL_NAMES = new Set(['user_input', 'request_user_input']);

if (!runtimeUrl()) process.stderr.write('[juscite-gui] JUSCITE_RUNTIME_URL not set - tools will fail until the runtime config carries it\n');

function parseRestrictedLaunch(argv: readonly string[], env: NodeJS.ProcessEnv = process.env) {
  let boundThreadId: string | undefined, allowToolIds: string[] | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const take = () => (arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i]);
    if (arg === '--bound-thread-id' || arg.startsWith('--bound-thread-id=')) { const v = take(); if (typeof v === 'string' && v.trim()) boundThreadId = v.trim(); }
    else if (arg === '--allow-tool-ids' || arg.startsWith('--allow-tool-ids=')) { const v = take(); if (typeof v === 'string') allowToolIds = v.split(',').map((id) => id.trim()).filter(Boolean); }
  }
  if (boundThreadId === undefined && env.JUSCITE_MCP_BOUND_THREAD_ID?.trim()) boundThreadId = env.JUSCITE_MCP_BOUND_THREAD_ID.trim();
  if (allowToolIds === undefined && typeof env.JUSCITE_MCP_ALLOW_TOOL_IDS === 'string' && env.JUSCITE_MCP_ALLOW_TOOL_IDS.trim()) {
    allowToolIds = env.JUSCITE_MCP_ALLOW_TOOL_IDS.split(',').map((id) => id.trim()).filter(Boolean);
  }
  return { active: boundThreadId !== undefined || allowToolIds !== undefined, boundThreadId, allowToolIds: new Set(allowToolIds ?? []) };
}

const RESTRICTED_LAUNCH = parseRestrictedLaunch(process.argv.slice(2));
const ALLOW_TOOL_IDS = RESTRICTED_LAUNCH.allowToolIds;
if (RESTRICTED_LAUNCH.active && (!RESTRICTED_LAUNCH.boundThreadId || !ALLOW_TOOL_IDS.size)) {
  process.stderr.write(`[juscite-gui] restricted_launch_refused: restricted launch requires both --bound-thread-id <threadId> and --allow-tool-ids <comma-separated exact catalog ids> (boundThreadId=${RESTRICTED_LAUNCH.boundThreadId ? 'set' : 'missing'}, allowToolIds=${ALLOW_TOOL_IDS.size} entries)\n`);
  process.exit(2);
}

const restrictDynamicTools = (tools: DynamicTool[]) => tools.filter((t) => t.kind === 'external' && t.toolId !== undefined && ALLOW_TOOL_IDS.has(t.toolId));

async function resolveThreadContext(tool: string): Promise<{ threadId: string; turnId?: string; workspace?: string; mode: string; callId?: string; background?: boolean; guiPlan?: import('../shared/gui-plan.js').GuiPlanContext }> {
  if (RESTRICTED_LAUNCH.active) return { threadId: RESTRICTED_LAUNCH.boundThreadId!, mode: 'agent' };
  const r = await runtimeFetch(`/v1/runtime/gui-tool-context?tool=${encodeURIComponent(tool)}`);
  if (r.status !== 200 || !r.body?.threadId) throw new ToolError(`no active thread context for ${tool} (start a turn first)`);
  return r.body;
}

async function approvalAsk(ctx: { threadId: string; turnId?: string; callId?: string; background?: boolean }, tool: string, args: Record<string, unknown>, toolPolicy: 'auto' | 'on-request' | 'never') {
  const res = await fetch(`${runtimeUrl()}/v1/runtime/approvals/ask`, {
    method: 'POST',
    headers: { ...(runtimeToken() ? { authorization: `Bearer ${runtimeToken()}` } : {}), 'content-type': 'application/json' },
    body: JSON.stringify({ threadId: ctx.threadId, turnId: ctx.turnId, callId: ctx.callId, tool, args, policy: toolPolicy }),
    signal: AbortSignal.timeout(ctx.background ? BACKGROUND_APPROVAL_TTL_MS + 15_000 : APPROVAL_ASK_TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => null)) as { required?: boolean; approvalId?: string; decision?: string; message?: string } | null;
  if (res.status === 200) {
    if (body?.required === false) return null;
    if (body?.required !== true || !body.approvalId || !body.decision) throw new ToolError(`malformed approval response for ${tool}`);
    return { approvalId: String(body.approvalId), decision: String(body.decision) };
  }
  throw new ToolError(`approval gate refused ${tool} (${res.status}: ${body?.message ?? 'no message'})`);
}

const send = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const sendToolResult = (id: unknown, output: unknown, isError = false) =>
  send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: boundToolPayloadText(output) }], ...(isError ? { isError: true } : {}) } });

async function handleToolsList(id: unknown): Promise<void> {
  const advertiseFallback = await officeFallbackEligible();
  const advertised = JUSCITE_GUI_TOOL_DEFS.filter((t) => t.name !== 'request_office_fallback' || advertiseFallback);
  const staticVisible = RESTRICTED_LAUNCH.active ? advertised.filter((t) => ALLOW_TOOL_IDS.has(t.name)) : advertised;
  const dynamicCandidates = buildDynamicTools(await fetchMcpCatalog()).filter((t) => !staticVisible.some((s) => s.name === t.name));
  const dynamic = RESTRICTED_LAUNCH.active ? restrictDynamicTools(dynamicCandidates) : dynamicCandidates;
  send({ jsonrpc: '2.0', id, result: { tools: [...staticVisible, ...dynamic].map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
}

async function handleStaticToolCall(id: unknown, tool: ToolDef, args: Record<string, unknown>): Promise<void> {
  try {
    const ctx = await resolveThreadContext(tool.name);
    const approval = USER_INPUT_TOOL_NAMES.has(tool.name) ? null : await approvalAsk(ctx, tool.name, args, tool.policy);
    if (approval !== null && approval.decision !== 'allow') throw new ToolError(`tool ${tool.name} not approved (${approval.decision}) - approval ${approval.approvalId}`);
    const output = await tool.run(args, ctx, createToolStream(tool.name, ctx));
    await finalizeToolStream(tool.name, ctx, output instanceof ToolResultIsError ? output.output : output, output instanceof ToolResultIsError);
    if (output instanceof ToolResultIsError) sendToolResult(id, output.output, true);
    else sendToolResult(id, output);
  } catch (err) {
    sendToolResult(id, { error: errorMessage(err) }, true);
  }
}

async function handleToolsCall(id: unknown, params: any): Promise<void> {
  const name = String(params?.name ?? ''), args = (params?.arguments ?? {}) as Record<string, unknown>;
  const tool = JUSCITE_GUI_TOOL_DEFS.find((t) => t.name === name);
  if (RESTRICTED_LAUNCH.active && tool && !ALLOW_TOOL_IDS.has(tool.name)) {
    sendToolResult(id, { error: `tool_not_allowed: ${name} is not in the restricted allow-tool-ids set` }, true);
    return;
  }
  if (tool) return handleStaticToolCall(id, tool, args);
  const pool = buildDynamicTools(await fetchMcpCatalog());
  const dynamic = (RESTRICTED_LAUNCH.active ? restrictDynamicTools(pool) : pool).find((e) => e.name === name);
  if (!dynamic) {
    if (RESTRICTED_LAUNCH.active) sendToolResult(id, { error: `unknown tool: ${name}` }, true);
    else send({ jsonrpc: '2.0', id, error: { code: -32602, message: `unknown tool: ${name}` } });
    return;
  }
  try {
    const out = await runDynamicMcpTool(dynamic, args, resolveThreadContext);
    if (out instanceof ToolResultIsError) sendToolResult(id, out.output, true); else sendToolResult(id, out);
  } catch (err) { sendToolResult(id, { error: errorMessage(err) }, true); }
}

async function handleRpc(msg: any): Promise<void> {
  if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') return;
  const isNotification = msg.id === undefined || msg.id === null;
  try {
    if (msg.method === 'initialize') { send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'juscite-gui', version: '0.3.0' } } }); return; }
    if (msg.method === 'ping') { send({ jsonrpc: '2.0', id: msg.id, result: {} }); return; }
    if (msg.method === 'tools/list') return await handleToolsList(msg.id);
    if (msg.method === 'tools/call') return await handleToolsCall(msg.id, msg.params);
    if (!isNotification) send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `method not found: ${msg.method}` } });
  } catch (err) {
    if (!isNotification) send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: errorMessage(err) } });
  }
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try { void handleRpc(JSON.parse(trimmed)); }
  catch { process.stderr.write('[juscite-gui] unparseable stdin line skipped\n'); }
});
rl.on('close', () => process.exit(0));
process.stderr.write('[juscite-gui] mcp server up (stdio)\n');
