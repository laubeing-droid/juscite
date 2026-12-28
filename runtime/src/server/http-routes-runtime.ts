/**
 * Runtime diagnostics, models, MCP catalog/call/refresh, tool-catalog, delegation,
 * compress-context, and readiness routes.
 */
import type { IncomingMessage } from 'node:http';
import { RuntimeApiError } from '../contract/types.js';
import { ATTACHMENT_TOOL_NAMES, FIRST_PARTY_TOOL_NAMES, GUI_TOOL_NAMES, KNOWLEDGE_TOOL_NAMES, MEMORY_TOOL_NAMES } from './gui-tools.js';
import { LEGAL_TOOL_NAMES, OFFICECLI_TOOL_IDS, externalToolNames } from './tool-allowlist.js';
import { stubMcpFace } from './mcp-face.js';
import { MCP_PROXY_TOOL_NAMES, validateMcpArguments, validateSearchArguments } from '../mcp/tool-search.js';
import { loadMcpConfig } from '../mcp/config.js';
import { runToolWithApproval } from './approval-gate.js';
import { compactThread } from './thread-ops.js';
import { skillsCatalogRecords, skillsCatalogRescan, skillsToolDiagnosticsFace } from './skills-bridge.js';
import { oneShotToolCatalogFace, TOOL_CATALOG_TRIGGERS, type ToolCatalogTrigger } from './tool-catalog.js';
import { estimateInputTokenCost } from './model-pricing.js';
import { modelImageInput } from '../attachments/attachment-turn.js';
import type { Router } from './router.js';
import type { RuntimeContext } from './http-types.js';
import { sendJson } from './http-security.js';
import { compactionIntent } from './http-usage.js';

function buildMcpCatalogResponse(ctx: RuntimeContext) {
  const dshTools = (ctx.dshPluginApi?.toolCatalogRecords() ?? []).map((record) => ({
    toolId: `juscite-dsh/${record.name}`,
    serverId: 'juscite-dsh',
    toolName: record.name,
    normalizedName: record.name,
    description: record.description,
    inputSchema: record.inputSchema,
    policy: record.policy,
    transport: 'plugin',
    trustScope: 'juscite-plugin',
  }));
  if (!ctx.mcpProvider) {
    const count = dshTools.length;
    return {
      enabled: count > 0,
      initialized: true,
      primaryLegalSource: null,
      search: {
        enabled: false,
        mode: 'auto',
        active: false,
        indexedToolCount: count,
        advertisedToolCount: count,
        topKDefault: 5,
        topKMax: 10,
        minScore: 0.15,
      },
      servers: [],
      tools: dshTools,
    };
  }
  const snap = ctx.mcpProvider.catalogSnapshot();
  return dshTools.length > 0 ? { ...snap, enabled: true, tools: [...snap.tools, ...dshTools] } : snap;
}

async function callDshPluginTool(
  ctx: RuntimeContext,
  req: IncomingMessage,
  body: any,
  toolId: string,
  threadId: string,
  args: Record<string, unknown>,
) {
  const dshApi = ctx.dshPluginApi;
  if (!dshApi) throw new RuntimeApiError('not_found', `unknown MCP tool: ${toolId}`, 404);
  const owningThread = ctx.store.getThread(threadId);
  if (!owningThread) throw new RuntimeApiError('not_found', `thread ${threadId} not found`, 404);
  const toolName = toolId.slice('juscite-dsh/'.length);
  const bodyTurnId = typeof body?.turnId === 'string' && body.turnId.trim() ? body.turnId.trim() : undefined;
  const bodyWorkspace = typeof owningThread.workspace === 'string' && owningThread.workspace.trim() ? owningThread.workspace.trim() : undefined;
  const bodyCallId = typeof body?.callId === 'string' && body.callId.trim() ? body.callId.trim() : undefined;
  const { module: dshModule, result } = await dshApi.runTool(toolName, args, {
    threadId,
    mode: 'mcp-proxy',
    signal: ctx.turns.signalOfRun(bodyTurnId),
    assertAdmission: () => {
      if (req.socket.destroyed) throw new RuntimeApiError('aborted', 'DSH executor disconnected', 499);
    },
    ...(bodyTurnId !== undefined ? { turnId: bodyTurnId } : {}),
    ...(bodyWorkspace !== undefined ? { workspace: bodyWorkspace } : {}),
    ...(bodyCallId !== undefined ? { callId: bodyCallId } : {}),
  });
  return {
    serverId: 'juscite-dsh',
    toolName,
    toolId,
    module: dshModule,
    result,
    isError: Boolean(result && typeof result === 'object' && (result as any).isError === true),
  };
}

async function dispatchExternalProviderTool(
  ctx: RuntimeContext,
  req: IncomingMessage,
  body: any,
  record: { serverId: string; toolName: string },
  threadId: string,
  toolId: string,
  args: Record<string, unknown>,
  signal: AbortSignal | undefined,
) {
  if (req.socket.destroyed) throw new RuntimeApiError('aborted', 'MCP executor disconnected before dispatch', 499);
  if (record.serverId === 'ima-knowledge-base') {
    const route = ctx.dshPluginApi?.connectionResolve('/api/juscite-knowledge/ima/research');
    if (!route || typeof body.imaTicket !== 'string') throw new RuntimeApiError('forbidden', 'ima_consent_required', 403);
    const grant = await route.fetch(new Request('http://127.0.0.1' + route.path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'redeem', ticket: body.imaTicket, threadId, toolId, args }),
      signal,
    })) as Response;
    if (!grant.ok) throw new RuntimeApiError('forbidden', 'ima_consent_required', 403);
    const { generation, deadlineAt } = await grant.json();
    const timeoutMs = deadlineAt - Date.now();
    if (req.socket.destroyed || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 210000) {
      throw new RuntimeApiError('aborted', 'ima_deadline', 499);
    }
    return ctx.mcpProvider!.callTool(toolId, args, { signal, imaGeneration: generation, timeoutMs });
  }
  return ctx.mcpProvider!.callTool(toolId, args, { signal });
}

async function handleMcpCall(ctx: RuntimeContext, req: IncomingMessage, body: any) {
  const toolId = typeof body?.toolId === 'string' ? body.toolId.trim() : '';
  const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : '';
  if (body?.arguments !== undefined && (!body.arguments || typeof body.arguments !== 'object' || Array.isArray(body.arguments))) {
    throw new RuntimeApiError('validation_error', 'MCP arguments must be an object', 400);
  }
  const args = (body?.arguments ?? {}) as Record<string, unknown>;
  if (!toolId) throw new RuntimeApiError('validation_error', 'mcp/call requires toolId', 400);
  if (!threadId) throw new RuntimeApiError('validation_error', 'mcp/call requires threadId', 400);
  if (toolId.startsWith('juscite-dsh/')) return callDshPluginTool(ctx, req, body, toolId, threadId, args);
  const provider = ctx.mcpProvider;
  if (!provider) throw new RuntimeApiError('validation_error', 'MCP is not configured', 400);
  const record = await provider.ensureToolRecord(toolId);
  if (!record) throw new RuntimeApiError('not_found', `unknown MCP tool: ${toolId}`, 404);
  if (!ctx.store.getThread(threadId)) throw new RuntimeApiError('not_found', 'thread ' + threadId + ' not found', 404);
  try {
    provider.assertToolOutbound(record);
  } catch (err) {
    throw new RuntimeApiError('provider_unavailable', String((err as Error)?.message ?? err), 503);
  }
  const issues = [...validateMcpArguments(args, record.inputSchema), ...validateSearchArguments(record.toolName, args)]
    .filter((issue) => !issue.startsWith('[soft]'));
  if (issues.length) throw new RuntimeApiError('validation_error', 'MCP arguments do not match the tool schema', 400, issues);
  const turnId = typeof body?.turnId === 'string' ? body.turnId : undefined;
  const signal = ctx.turns.signalOfRun(turnId);
  let result: unknown;
  try {
    result = await runToolWithApproval(ctx.gate, ctx.store, ctx.bus, ctx.config.approvalPolicy ?? 'auto', {
      threadId,
      turnId,
      callId: typeof body?.callId === 'string' ? body.callId : undefined,
      tool: record.normalizedName,
      toolId: record.toolId,
      args,
      toolPolicy: record.policy,
      schema: record.inputSchema,
      annotations: record.annotations,
      readOnly: record.annotations?.readOnlyHint === true,
    }, () => dispatchExternalProviderTool(ctx, req, body, record, threadId, toolId, args, signal), { signal });
  } catch (err) {
    if (err instanceof RuntimeApiError) throw err;
    throw new RuntimeApiError('provider_unavailable', String((err as Error)?.message ?? err), 503);
  }
  return {
    serverId: record.serverId,
    toolName: record.toolName,
    toolId,
    result,
    isError: Boolean(result && typeof result === 'object' && (result as any).isError === true),
  };
}

function registerToolsAndModelsRoutes(router: Router, ctx: RuntimeContext): void {
  router.get('/v1/runtime/tools', async () => {
    const skills = await skillsToolDiagnosticsFace(() => ctx.dshPluginApi);
    return ctx.mcpFace
      ? { ...(await ctx.mcpFace.toolsDiagnostics()), skills }
      : {
          delegate: 'stub' as const,
          approvalPolicy: ctx.config.approvalPolicy,
          enumerated: false,
          mcp: stubMcpFace(),
          servers: [],
          allowList: {
            kind: 'named-exact' as const,
            legal: [...LEGAL_TOOL_NAMES],
            gui: [...GUI_TOOL_NAMES],
            proxy: [...MCP_PROXY_TOOL_NAMES],
            external: externalToolNames(),
            knowledge: [...KNOWLEDGE_TOOL_NAMES],
            memory: [...MEMORY_TOOL_NAMES],
            attachments: [...ATTACHMENT_TOOL_NAMES],
            firstParty: [...FIRST_PARTY_TOOL_NAMES],
            officecli: [...OFFICECLI_TOOL_IDS],
          },
          tools: [],
          skills,
        };
  });

  router.get('/v1/runtime/models', async () => {
    const catalog = ctx.modelCatalog!;
    const base = {
      servedModel: ctx.servedModel,
      imageInput: modelImageInput(ctx.servedModel),
      catalog: { primary: catalog.primary, pro: catalog.pro, flash: catalog.flash, entries: catalog.entries },
      selection: { auto: 'per-turn route', pro: catalog.pro, flash: catalog.flash },
    };
    if (!ctx.modelsProviders) {
      return { ...base, configured: false, delegate: 'stub' as const, source: 'unavailable' as const, providers: [] };
    }
    try {
      const body = (await ctx.modelsProviders()) as { configured?: boolean; providers?: Array<Record<string, any>> };
      const providers = Array.isArray(body?.providers)
        ? body.providers.map((p) => ({
            id: String(p?.id ?? ''),
            name: String(p?.name ?? ''),
            models: Array.isArray(p?.models) ? p.models.map((m: unknown) => String(m)) : Object.keys(p?.models ?? {}),
          }))
        : [];
      return { ...base, configured: body?.configured === true, delegate: 'pi' as const, source: 'pi-models' as const, providers };
    } catch (err: any) {
      return { ...base, configured: false, delegate: 'pi' as const, source: 'unavailable' as const, providers: [], lastError: String(err?.message ?? err).slice(0, 300) };
    }
  });
}

function registerMcpRoutes(router: Router, ctx: RuntimeContext): void {
  router.get('/v1/runtime/mcp/catalog', async () => buildMcpCatalogResponse(ctx));
  router.post('/v1/runtime/mcp/call', async (req, _m, body: any) => handleMcpCall(ctx, req, body));
  router.post('/v1/runtime/mcp/refresh', async (_req, _match, body: any) => {
    if (body?.action === 'workspace-impact') {
      const tools = (ctx.dshPluginApi?.toolCatalogRecords() ?? [])
        .filter((t) => t.module === 'juscite.bridge.juscite-workspace')
        .map(({ name, module, policy }) => ({ name, module, policy }));
      return { tools };
    }
    if (!ctx.mcpProvider) throw new RuntimeApiError('validation_error', 'MCP is not configured', 400);
    if (body?.action === 'stop-disabled') {
      const id = body.serverId;
      const saved = loadMcpConfig({ dataDir: ctx.config.dataDir });
      if (typeof id !== 'string' || saved.error || saved.config.servers[id]?.enabled !== false) {
        throw new RuntimeApiError('forbidden', 'mcp_disable_not_confirmed', 403);
      }
      await ctx.mcpProvider.stopDisabledServer(id);
      return { stopped: id };
    }
    if (body?.action === 'exposure' || body?.action === 'set-exposure') {
      if (body.action === 'set-exposure' && !ctx.mcpProvider.setExposure(body.serverId, body.toolName, body.exposure)) {
        throw new RuntimeApiError('validation_error', 'invalid_mcp_exposure', 400);
      }
      return { tools: ctx.mcpProvider.exposureSettings() };
    }
    return ctx.mcpProvider.refreshCatalog();
  });
}

async function handleDelegationChildRun(ctx: RuntimeContext, body: any) {
  const delegation = ctx.delegation;
  if (!delegation) throw new RuntimeApiError('capability_unavailable', 'delegation runtime not wired', 503);
  const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : '';
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  if (!threadId || !prompt) throw new RuntimeApiError('validation_error', 'child-run requires threadId and prompt', 400);
  if (!ctx.store.getThread(threadId)) throw new RuntimeApiError('not_found', `thread ${threadId} not found`, 404);
  const running = ctx.store.runningTurnOfThread(threadId);
  const turnId = typeof body?.turnId === 'string' && body.turnId.trim() ? body.turnId.trim() : running?.id;
  if (!turnId) throw new RuntimeApiError('turn_not_running', `no running turn on thread ${threadId} to run a child agent for`, 409);
  if (!running || running.id !== turnId) {
    throw new RuntimeApiError('turn_not_running', `turn ${turnId} is not the running turn of thread ${threadId}`, 409);
  }
  for (const key of ['workspace', 'model', 'continueChildId']) {
    if (body[key] !== undefined && (typeof body[key] !== 'string' || !body[key].trim())) {
      throw new RuntimeApiError('validation_error', 'invalid delegation ' + key, 400);
    }
  }
  const record = await delegation.runChild({
    documentIds: body.documentIds,
    continueChildId: body.continueChildId,
    parentThreadId: threadId,
    parentTurnId: turnId,
    ...(typeof body?.callId === 'string' && body.callId.trim() ? { callId: body.callId } : {}),
    ...(typeof body?.label === 'string' && body.label.trim() ? { label: body.label } : {}),
    prompt,
    ...(typeof body?.workspace === 'string' && body.workspace.trim() ? { workspace: body.workspace } : {}),
    ...(typeof body?.model === 'string' && body.model.trim() ? { model: body.model } : {}),
  });
  return { ...record, childId: record.id };
}

export function registerRuntimeToolRoutes(router: Router, ctx: RuntimeContext): void {
  registerToolsAndModelsRoutes(router, ctx);
  registerMcpRoutes(router, ctx);

  router.get('/v1/runtime/tool-catalog', async () => {
    if (ctx.toolCatalog) return ctx.toolCatalog.face();
    return oneShotToolCatalogFace(() => ctx.mcpProvider, () => skillsCatalogRecords(() => ctx.dshPluginApi));
  });
  router.post('/v1/runtime/tool-catalog/changed', async (_req, _m, body: any) => {
    const monitor = ctx.toolCatalog;
    if (!monitor) throw new RuntimeApiError('capability_unavailable', 'tool catalog monitor not wired', 503);
    const trigger = typeof body?.trigger === 'string' ? body.trigger.trim() : '';
    if (!(TOOL_CATALOG_TRIGGERS as readonly string[]).includes(trigger)) {
      throw new RuntimeApiError('validation_error', `changed requires trigger in ${TOOL_CATALOG_TRIGGERS.join('|')}`, 400);
    }
    const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : '';
    const turnId = typeof body?.turnId === 'string' ? body.turnId.trim() : '';
    if (threadId && !ctx.store.getThread(threadId)) throw new RuntimeApiError('not_found', `thread ${threadId} not found`, 404);
    if (trigger === 'refresh_skills' || trigger === 'install_skill') {
      const rescanned = await skillsCatalogRescan(() => ctx.dshPluginApi);
      if (!rescanned) process.stderr.write('[juscite runtime] tool-catalog changed: skills plugin rescan unavailable (face not mounted; fingerprint reads current state)\n');
    }
    return monitor.sync(trigger as ToolCatalogTrigger, { ...(threadId ? { threadId } : {}), ...(turnId ? { turnId } : {}) });
  });

  router.post('/v1/runtime/delegation/child-run', async (_req, _m, body: any) => handleDelegationChildRun(ctx, body));
  router.get('/v1/runtime/delegation/diagnostics', async (_req, m) => {
    if (!ctx.delegation) throw new RuntimeApiError('capability_unavailable', 'delegation runtime not wired', 503);
    const threadId = m.query.get('threadId') ?? undefined;
    return ctx.delegation.diagnostics(threadId && threadId.trim() ? threadId.trim() : undefined);
  });
}

async function handleCompressContext(ctx: RuntimeContext, body: any) {
  const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : '';
  if (!threadId) throw new RuntimeApiError('validation_error', 'compress-context requires threadId', 400);
  if (!ctx.store.getThread(threadId)) throw new RuntimeApiError('not_found', `thread ${threadId} not found`, 404);
  const { keepRecent, mode } = compactionIntent(body);
  if (ctx.store.runningTurnOfThread(threadId)) {
    ctx.compaction?.schedule(threadId, { keepRecent, mode });
    return {
      replaced_tokens: 0,
      estimated_cost_savings_usd: 0,
      estimated_cost_savings_cny: 0,
      mode_used: mode,
      items_compacted: 0,
      message: '本回合仍在进行：压缩意图已接纳，将在下一模型请求安全边界用已提交前缀执行（当前零已实现节省）。',
      scheduled: true,
    };
  }
  const compacted = await compactThread(ctx.store, ctx.bus, threadId, {
    reason: `compress_context tool invoked by agent (mode=${mode}, keepRecent=${keepRecent})`,
    keepRecent,
    ...(ctx.compaction?.summarizer ? { summarizer: ctx.compaction.summarizer } : {}),
  });
  const itemsCompacted = compacted.sourceItemIds?.length ?? 0;
  if (compacted.replacedTokens <= 0) {
    return {
      replaced_tokens: 0,
      estimated_cost_savings_usd: 0,
      estimated_cost_savings_cny: 0,
      mode_used: mode,
      items_compacted: 0,
      message: '上下文较短，无需压缩。',
    };
  }
  const cost = estimateInputTokenCost(ctx.servedModel, compacted.replacedTokens);
  return {
    replaced_tokens: compacted.replacedTokens,
    estimated_cost_savings_usd: cost?.costUsd ?? 0,
    estimated_cost_savings_cny: cost?.costCny ?? 0,
    mode_used: mode,
    items_compacted: itemsCompacted,
    message:
      `已完成压缩：${itemsCompacted} 条对话记录被替换为摘要，节省约 ${compacted.replacedTokens} 个输入 token，` +
      `预估节省 $${(cost?.costUsd ?? 0).toFixed(6)} USD / ¥${(cost?.costCny ?? 0).toFixed(4)} CNY。` +
      (cost ? '' : '（未配置该模型的价目表，成本节省按 0 计）'),
  };
}

export function registerRuntimePostModelRoutes(router: Router, ctx: RuntimeContext): void {
  router.post('/v1/runtime/compress-context', async (_req, _m, body: any) => handleCompressContext(ctx, body));
  for (const method of ['GET', 'HEAD']) {
    router.add(method, '/v1/runtime/ready', (_req, _match, _body, res) => {
      try {
        ctx.store.listThreads(1);
      } catch {
        sendJson(res, 503, { status: 'not_ready', database: 'down', redis: 'not_used', code: 'primary_db_unavailable' });
        return;
      }
      sendJson(res, 200, { status: 'ready', database: 'ok', redis: 'not_used' });
    });
  }
}
