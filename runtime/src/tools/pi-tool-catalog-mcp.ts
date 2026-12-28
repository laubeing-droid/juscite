/**
 * External MCP tool declarations and BM25 proxy quartet for PiToolCatalog.
 */
import { runToolWithApproval } from '../server/approval-gate.js';
import type { McpCatalogRecord } from '../mcp/tool-search.js';
import {
  MCP_CALL_TOOL_NAME,
  MCP_DESCRIBE_TOOL_NAME,
  MCP_REFRESH_CATALOG_TOOL_NAME,
  MCP_SEARCH_TOOL_NAME,
  describeCatalogRecord,
  validateMcpArguments,
  validateSearchArguments,
} from '../mcp/tool-search.js';
import type { PiToolDeclaration } from '../delegate/pi-delegate.js';
import { boundToolPayloadText } from './output-guard.js';
import type { PiToolCatalogDeps, PiTurnToolContext } from './pi-tool-catalog.js';
import { cancelledResult, formatRichToolResult } from './pi-tool-catalog.js';

function schemaValidationFailure(toolId: string, issues: string[]) {
  return {
    content: boundToolPayloadText({
      error: `MCP arguments do not match the schema for ${toolId}`,
      code: 'mcp_argument_validation_failed',
      issues,
    }),
    isError: true as const,
  };
}

export function buildExternalMcpDeclaration(
  deps: PiToolCatalogDeps,
  record: McpCatalogRecord,
  turn: PiTurnToolContext,
): PiToolDeclaration {
  return {
    name: record.normalizedName,
    description: record.description || `MCP tool ${record.toolName} from ${record.serverId}`,
    parameters: (record.inputSchema as Record<string, unknown>) ?? { type: 'object' },
    execute: async (toolCallId, args, signal) => {
      if (signal?.aborted || turn.signal.aborted) return cancelledResult(record.normalizedName, toolCallId);
      const issues = [
        ...validateMcpArguments(args, record.inputSchema),
        ...validateSearchArguments(record.toolName, args),
      ].filter((issue) => !issue.startsWith('[soft]'));
      if (issues.length > 0) return schemaValidationFailure(record.toolId, issues);
      try {
        deps.mcp!.assertToolOutbound(record);
        const callSignal = signal ? AbortSignal.any([signal, turn.signal]) : turn.signal;
        const result = await runToolWithApproval(deps.gate, deps.store, deps.bus, deps.approvalPolicy, {
          threadId: turn.threadId,
          turnId: turn.turnId,
          callId: toolCallId,
          tool: record.normalizedName,
          toolId: record.toolId,
          args,
          toolPolicy: record.policy,
          schema: record.inputSchema,
          annotations: record.annotations,
          readOnly: record.annotations?.readOnlyHint === true,
        }, () => deps.mcp!.callTool(record.toolId, args, { signal: callSignal }), { signal: callSignal });
        return formatRichToolResult(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { content: boundToolPayloadText({ error: message, toolId: record.toolId }), isError: true };
      }
    },
  };
}

type ProxyRunner = (
  args: Record<string, unknown>,
  toolCallId: string,
  signal: AbortSignal | undefined,
) => ReturnType<PiToolDeclaration['execute']>;

function wrapProxyTool(
  turn: PiTurnToolContext,
  name: string,
  description: string,
  parameters: Record<string, unknown>,
  run: ProxyRunner,
): PiToolDeclaration {
  return {
    name,
    description,
    parameters,
    execute: async (toolCallId, args, signal) => {
      if (signal?.aborted || turn.signal.aborted) return cancelledResult(name, toolCallId);
      try {
        return await run(args, toolCallId, signal);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { content: boundToolPayloadText({ error: message, tool: name }), isError: true };
      }
    },
  };
}

function buildMcpSearchDecl(deps: PiToolCatalogDeps, turn: PiTurnToolContext): PiToolDeclaration {
  const mcp = deps.mcp!;
  return wrapProxyTool(
    turn,
    MCP_SEARCH_TOOL_NAME,
    'Search connected MCP tools by natural-language intent, server, action, and parameter names.',
    {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The user intent or task to find MCP tools for.' },
        topK: { type: 'number', description: 'Maximum number of matching tools to return.' },
        serverId: { type: 'string', description: 'Optional MCP server id to search within.' },
      },
      required: ['query'],
    },
    async (args) => {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query) return { content: boundToolPayloadText({ error: 'query is required' }), isError: true };
      const serverId = typeof args.serverId === 'string' ? args.serverId.trim() : '';
      return { content: boundToolPayloadText(mcp.search(query, typeof args.topK === 'number' ? args.topK : undefined, serverId || undefined)) };
    },
  );
}

function buildMcpDescribeDecl(deps: PiToolCatalogDeps, turn: PiTurnToolContext): PiToolDeclaration {
  const mcp = deps.mcp!;
  return wrapProxyTool(
    turn,
    MCP_DESCRIBE_TOOL_NAME,
    'Return the full schema and metadata for a connected MCP tool found by mcp_search.',
    {
      type: 'object',
      properties: { toolId: { type: 'string', description: 'Canonical MCP tool id in the form serverId/toolName.' } },
      required: ['toolId'],
    },
    async (args) => {
      const toolId = typeof args.toolId === 'string' ? args.toolId.trim() : '';
      const record = mcp.catalogSnapshot().tools.find((entry) => entry.toolId === toolId);
      if (!record) return { content: boundToolPayloadText({ error: `unknown MCP tool: ${toolId || '(missing toolId)'}` }), isError: true };
      return { content: boundToolPayloadText(describeCatalogRecord(record)) };
    },
  );
}

function buildMcpCallDecl(deps: PiToolCatalogDeps, turn: PiTurnToolContext): PiToolDeclaration {
  const mcp = deps.mcp!;
  return wrapProxyTool(
    turn,
    MCP_CALL_TOOL_NAME,
    'Call a connected MCP tool by canonical tool id with JSON arguments.',
    {
      type: 'object',
      properties: {
        toolId: { type: 'string', description: 'Canonical MCP tool id in the form serverId/toolName.' },
        arguments: { type: 'object', description: 'Arguments matching the MCP tool input schema.' },
      },
      required: ['toolId', 'arguments'],
    },
    async (args, toolCallId, signal) => {
      const toolId = typeof args.toolId === 'string' ? args.toolId.trim() : '';
      const callArgs = args.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments)
        ? (args.arguments as Record<string, unknown>) : {};
      const visible = mcp.catalogSnapshot().tools.find((entry) => entry.toolId === toolId);
      if (!visible || (turn.discovery && !turn.discovery.allows(visible.normalizedName))) {
        return { content: boundToolPayloadText({ error: `unknown MCP tool: ${toolId || '(missing toolId)'}` }), isError: true };
      }
      const issues = validateMcpArguments(callArgs, visible.inputSchema).filter((issue) => !issue.startsWith('[soft]'));
      if (issues.length > 0) return schemaValidationFailure(toolId, issues);
      return buildExternalMcpDeclaration(deps, visible, turn).execute(toolCallId, callArgs, signal);
    },
  );
}

export function buildProxyQuartetDeclarations(
  deps: PiToolCatalogDeps,
  turn: PiTurnToolContext,
): PiToolDeclaration[] {
  const mcp = deps.mcp!;
  return [
    buildMcpSearchDecl(deps, turn),
    buildMcpDescribeDecl(deps, turn),
    buildMcpCallDecl(deps, turn),
    wrapProxyTool(
      turn,
      MCP_REFRESH_CATALOG_TOOL_NAME,
      'Refresh the MCP tool catalog and rebuild the local search index.',
      { type: 'object', properties: {} },
      async () => ({ content: boundToolPayloadText(await mcp.refreshCatalog()) }),
    ),
  ];
}
