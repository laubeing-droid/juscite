/**
 * Pi tool catalog and in-process execution arm: combines static GUI/firstparty tools,
 * DSH plugin tools, and external MCP declarations with EXACT-NAME conflict refusal.
 */
import type { Store } from '../store/db.js';
import type { EventBus } from '../server/events.js';
import type { ApprovalGate } from '../server/approval-gate.js';
import { runToolWithApproval } from '../server/approval-gate.js';
import type { UserInputGate } from '../server/user-input-gate.js';
import { askUserInput } from '../server/user-input-gate.js';
import { USER_INPUT_TOOL_NAMES } from '../server/gui-tools.js';
import type { OfficeFallbackRegistry } from '../server/office-fallback.js';
import type { McpToolProvider } from '../mcp/provider.js';
import type { ToolDiscoveryScope } from '../server/tool-allowlist.js';
import { createScriptTool } from './script-tool.js';
import { formatLoadToolsDescription, selectDefaultProgressiveTools } from './scenario-tool-profiles.js';
import { boundToolPayloadText, truncateToolText } from './output-guard.js';
import { createToolStream, finalizeToolStream, JUSCITE_GUI_TOOL_DEFS, type ToolDef } from './juscite-gui-tools.js';
import { ToolResultIsError } from './tool-result.js';
import type { DshCatalogToolRecord } from '../host/dsh/host.js';
import type { PiToolDeclaration } from '../delegate/pi-delegate.js';
import type { GuiPlanContext } from '../shared/gui-plan.js';
import { buildExternalMcpDeclaration, buildProxyQuartetDeclarations } from './pi-tool-catalog-mcp.js';

function toolContent(value: unknown): Awaited<ReturnType<PiToolDeclaration['execute']>>['content'] {
  const blocks = (value as { content?: unknown })?.content;
  if (!Array.isArray(blocks) || !blocks.some(block => block?.type === 'image')) return boundToolPayloadText(value);
  const result: Exclude<ReturnType<typeof toolContent>, string> = [];
  for (const block of blocks) {
    if (block?.type === 'image' && typeof block.data === 'string' && typeof block.mimeType === 'string') {
      result.push({ type: 'image', data: block.data, mimeType: block.mimeType });
    } else {
      result.push({
        type: 'text',
        text: block?.type === 'text' && typeof block.text === 'string' ? truncateToolText(block.text) : '[unsupported_tool_content]',
      });
    }
  }
  return result;
}

export interface ToolPresentationMeta {
  toolKind?: 'tool_call' | 'command_execution' | 'file_change';
  filePath?: string;
  bytesChanged?: number;
  diffRef?: string;
  unknownWrite?: boolean;
}

export function extractToolPresentation(value: unknown): ToolPresentationMeta | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const src = (value as Record<string, unknown>).presentation;
  if (!src || typeof src !== 'object' || Array.isArray(src)) return undefined;
  const rec = src as Record<string, unknown>;
  const out: ToolPresentationMeta = {};
  if (rec.toolKind === 'tool_call' || rec.toolKind === 'command_execution' || rec.toolKind === 'file_change') {
    out.toolKind = rec.toolKind;
  }
  if (typeof rec.filePath === 'string' && rec.filePath.trim()) out.filePath = rec.filePath.trim();
  if (typeof rec.bytesChanged === 'number' && Number.isFinite(rec.bytesChanged)) out.bytesChanged = rec.bytesChanged;
  if (typeof rec.diffRef === 'string' && rec.diffRef.trim()) out.diffRef = rec.diffRef.trim();
  if (rec.unknownWrite === true) out.unknownWrite = true;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function formatRichToolResult(result: unknown): Awaited<ReturnType<PiToolDeclaration['execute']>> {
  const isError = Boolean(result && typeof result === 'object' && (result as Record<string, unknown>).isError === true);
  const presentation = extractToolPresentation(result);
  const details = result && typeof result === 'object' && 'details' in (result as Record<string, unknown>)
    ? (result as Record<string, unknown>).details : undefined;
  return {
    content: toolContent(result),
    ...(details !== undefined ? { details } : {}),
    ...(presentation ? { presentation } : {}),
    ...(isError ? { isError: true } : {}),
  };
}

export interface PiTurnToolContext {
  threadId: string;
  turnId: string;
  workspace?: string;
  mode: string;
  guiPlan?: GuiPlanContext;
  signal: AbortSignal;
  discovery?: ToolDiscoveryScope;
}

export interface PiToolCatalogDeps {
  sandboxMode?: string;
  dataDir?: string;
  store: Store;
  bus: EventBus;
  approvalPolicy: string;
  gate: ApprovalGate;
  userInputGate: UserInputGate;
  officeFallback: OfficeFallbackRegistry;
  dshToolCatalogRecords: () => DshCatalogToolRecord[];
  dshRunTool: (toolName: string, args: Record<string, unknown>, jctx: {
    threadId: string; mode: string; turnId?: string; callId?: string; workspace?: string; signal?: AbortSignal;
    assertAdmission?: () => void;
  }) => Promise<{ module: string; result: Record<string, unknown> }>;
  mcp?: McpToolProvider;
}

const OFFICE_FALLBACK_TOOL = 'request_office_fallback';
const PARALLEL_STATIC_READS = new Set(['attachment_get', 'attachment_read_content', 'knowledge_writing_style']);

function conflictNote(kind: string, name: string, winner: string): void {
  process.stderr.write(
    `[juscite runtime] pi tool catalog: name conflict on '${name}' - the ${winner} source keeps the declaration, the ${kind} duplicate is refused (named, EXACT-NAME discipline)\n`,
  );
}

export function cancelledResult(tool: string, callId: string): { content: string; isError: true } {
  return {
    content: boundToolPayloadText({ error: `tool ${tool} call ${callId} was cancelled before execution (turn aborted; nothing was started)` }),
    isError: true,
  };
}

export class PiToolCatalog {
  constructor(private readonly deps: PiToolCatalogDeps) {}

  async liveDirectory(turn: PiTurnToolContext): Promise<PiToolDeclaration[]> {
    const { out, seen, dsh } = this.collectBaseDeclarations(turn);
    const discovery = turn.discovery;
    if (!discovery) return out;
    const allowed = out.filter(decl => discovery.allows(decl.name) && dsh.get(decl)?.policy !== 'never');
    const currentCase = () => this.deps.store.getThread(turn.threadId)?.case_id ?? undefined;
    const caseId = currentCase();
    const { owners, progressive, shown } = this.applyProgressiveExposure(allowed, dsh, turn, discovery, Boolean(caseId));
    if (caseId && !seen.has('run_script')) {
      const script = await this.buildScriptTool(caseId, currentCase, discovery, shown, dsh, turn);
      if (script) shown.push(script);
    }
    if (progressive && !seen.has('load_tools')) {
      shown.push(this.loadToolsDeclaration(owners, shown, turn, discovery));
    }
    return shown;
  }

  private collectBaseDeclarations(turn: PiTurnToolContext): {
    out: PiToolDeclaration[];
    seen: Set<string>;
    dsh: Map<PiToolDeclaration, DshCatalogToolRecord>;
  } {
    const seen = new Set<string>();
    const out: PiToolDeclaration[] = [];
    const push = (kind: string, decl: PiToolDeclaration): void => {
      if (seen.has(decl.name)) { conflictNote(kind, decl.name, 'earlier'); return; }
      seen.add(decl.name);
      out.push(decl);
    };

    const officeEligible = this.deps.officeFallback.isEligible(turn.threadId, turn.turnId);
    for (const def of JUSCITE_GUI_TOOL_DEFS) {
      if (def.name === OFFICE_FALLBACK_TOOL && !officeEligible) continue;
      push('static', this.staticDeclaration(def, turn));
    }

    const dsh = new Map<PiToolDeclaration, DshCatalogToolRecord>();
    for (const record of this.deps.dshToolCatalogRecords()) {
      const decl = this.dshDeclaration(record, turn);
      if (!seen.has(record.name)) dsh.set(decl, record);
      push('DSH plugin', decl);
    }

    const mcp = this.deps.mcp;
    if (mcp && mcp.getConfig().enabled) {
      const search = mcp.searchActive();
      if (search) {
        for (const decl of buildProxyQuartetDeclarations(this.deps, turn)) push('proxy meta', decl);
      }
      for (const record of mcp.catalogSnapshot().tools) {
        if (record.exposure === 'direct' || (!search && !record.exposure))
          push('external MCP', buildExternalMcpDeclaration(this.deps, record, turn));
      }
    }
    return { out, seen, dsh };
  }

  private buildScriptTool(
    caseId: string,
    currentCase: () => string | undefined,
    discovery: ToolDiscoveryScope,
    shown: readonly PiToolDeclaration[],
    dsh: ReadonlyMap<PiToolDeclaration, DshCatalogToolRecord>,
    turn: PiTurnToolContext,
  ): Promise<PiToolDeclaration | undefined> {
    return createScriptTool({
      caseId,
      currentCase,
      admit: discovery.admitInnerCall,
      activeTools: () => {
        const current = this.deps.dshToolCatalogRecords();
        return shown.flatMap(decl => {
          const record = dsh.get(decl);
          if (record?.module !== 'juscite.bridge.juscite-workspace' || !discovery.allows(decl.name)) return [];
          const records = current.filter(entry => entry.name === decl.name);
          return records.length === 1 && records[0].module === record.module && records[0].policy !== 'never'
            ? [this.dshDeclaration(records[0], turn)] : [];
        });
      },
    });
  }

  private applyProgressiveExposure(
    allowed: PiToolDeclaration[],
    dsh: ReadonlyMap<PiToolDeclaration, DshCatalogToolRecord>,
    turn: PiTurnToolContext,
    discovery: ToolDiscoveryScope,
    hasCaseId: boolean,
  ): { owners: Map<string, string[]>; progressive: boolean; shown: PiToolDeclaration[] } {
    const owners = new Map<string, string[]>();
    const allowedDshRecords: DshCatalogToolRecord[] = [];
    for (const decl of allowed) {
      const record = dsh.get(decl);
      if (!record) continue;
      allowedDshRecords.push(record);
      const names = owners.get(record.module) ?? [];
      names.push(decl.name);
      owners.set(record.module, names);
    }
    const ownedCount = allowedDshRecords.length;
    const progressive = ownedCount > 0 && (ownedCount > 60 || process.env.JUSCITE_PROGRESSIVE_TOOLS === 'on');
    if (!progressive) return { owners, progressive, shown: allowed };
    const scenarioDefaults = selectDefaultProgressiveTools(allowedDshRecords, {
      mode: turn.mode, hasCaseId, isPlanMode: turn.mode === 'plan' || Boolean(turn.guiPlan),
    });
    const shown = allowed.filter(decl => {
      const record = dsh.get(decl);
      if (!record || discovery.loadedOwners.has(record.module)) return true;
      return record.policy === 'auto' && scenarioDefaults.has(record.name);
    });
    return { owners, progressive, shown };
  }

  private loadToolsDeclaration(
    owners: ReadonlyMap<string, string[]>,
    shown: readonly PiToolDeclaration[],
    turn: PiTurnToolContext,
    discovery: ToolDiscoveryScope,
  ): PiToolDeclaration {
    const shownNames = new Set(shown.map(decl => decl.name));
    return {
      name: 'load_tools',
      requestLocal: true,
      description: formatLoadToolsDescription(owners, shownNames, discovery.loadedOwners),
      parameters: { type: 'object', additionalProperties: false, required: ['group'], properties: { group: { type: 'string' } } },
      execute: async (callId, args, signal) => {
        if (signal?.aborted || turn.signal.aborted) return cancelledResult('load_tools', callId);
        const group = typeof args.group === 'string' ? args.group : '';
        if (!owners.has(group) || !this.deps.dshToolCatalogRecords().some(record =>
          record.module === group && owners.get(group)!.includes(record.name) &&
          discovery.allows(record.name) && record.policy !== 'never')) {
          return { content: JSON.stringify({ error: 'unknown_tool_group', group }), isError: true };
        }
        discovery.loadedOwners.add(group);
        return { content: JSON.stringify({ loadedOwner: group }) };
      },
    };
  }

  private staticDeclaration(def: ToolDef, turn: PiTurnToolContext): PiToolDeclaration {
    return {
      name: def.name,
      ...(PARALLEL_STATIC_READS.has(def.name) ? { readonlyParallel: true as const } : {}),
      description: def.description,
      parameters: def.inputSchema,
      execute: (toolCallId, args, signal) => this.executeStaticTool(def, turn, toolCallId, args, signal),
    };
  }

  private async executeStaticTool(
    def: ToolDef,
    turn: PiTurnToolContext,
    toolCallId: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): ReturnType<PiToolDeclaration['execute']> {
    if (signal?.aborted || turn.signal.aborted) return cancelledResult(def.name, toolCallId);
    const callSignal = signal ? AbortSignal.any([signal, turn.signal]) : turn.signal;
    const ctx = {
      sandboxMode: this.deps.sandboxMode, dataDir: this.deps.dataDir, signal: callSignal,
      threadId: turn.threadId, turnId: turn.turnId, workspace: turn.workspace, mode: turn.mode,
      callId: toolCallId, ...(turn.guiPlan ? { guiPlan: turn.guiPlan } : {}),
    };
    try {
      const output = (USER_INPUT_TOOL_NAMES as readonly string[]).includes(def.name)
        ? await this.runUserInputGateTool(turn, args)
        : await runToolWithApproval(this.deps.gate, this.deps.store, this.deps.bus, this.deps.approvalPolicy, {
            threadId: turn.threadId, turnId: turn.turnId, callId: toolCallId,
            tool: def.name, args, toolPolicy: def.policy, schema: def.inputSchema,
          }, async () => {
            const result = await def.run(args, ctx, createToolStream(def.name, ctx));
            if (def.name === 'local_run') ctx.signal.throwIfAborted();
            await finalizeToolStream(def.name, ctx, result instanceof ToolResultIsError ? result.output : result, result instanceof ToolResultIsError);
            return result;
          }, { signal: callSignal });
      return formatStaticOutput(output);
    } catch (err) {
      return { content: boundToolPayloadText({ error: err instanceof Error ? err.message : String(err) }), isError: true };
    }
  }

  private async runUserInputGateTool(
    turn: PiTurnToolContext,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown> | ToolResultIsError> {
    const resolution = await askUserInput(this.deps.userInputGate, this.deps.store, this.deps.bus, {
      threadId: turn.threadId, turnId: turn.turnId,
      ...(args.prompt !== undefined ? { prompt: args.prompt } : {}),
      ...(args.question !== undefined ? { question: args.question } : {}),
      ...(args.message !== undefined ? { message: args.message } : {}),
      ...(args.questions !== undefined ? { questions: args.questions } : {}),
    });
    return resolution.status === 'cancelled'
      ? new ToolResultIsError({ inputId: resolution.inputId, status: 'cancelled' })
      : { inputId: resolution.inputId, status: resolution.status, answers: resolution.answers };
  }

  private dshDeclaration(record: DshCatalogToolRecord, turn: PiTurnToolContext): PiToolDeclaration {
    return {
      name: record.name,
      ...(record.module === 'juscite.bridge.juscite-docs' && record.name === 'docx_read' ? { readonlyParallel: true as const } : {}),
      description: record.description,
      parameters: record.inputSchema,
      execute: async (toolCallId, args, signal, assertAdmission) => {
        if (signal?.aborted || turn.signal.aborted) return cancelledResult(record.name, toolCallId);
        try {
          const { result } = await this.deps.dshRunTool(record.name, args, {
            threadId: turn.threadId, mode: 'mcp-proxy', turnId: turn.turnId, callId: toolCallId,
            workspace: turn.workspace, signal: signal ? AbortSignal.any([signal, turn.signal]) : turn.signal,
            assertAdmission,
          });
          return formatRichToolResult(result);
        } catch (err) {
          return { content: boundToolPayloadText({ error: err instanceof Error ? err.message : String(err), tool: record.name }), isError: true };
        }
      },
    };
  }
}

function formatStaticOutput(output: Record<string, unknown> | ToolResultIsError): Awaited<ReturnType<PiToolDeclaration['execute']>> {
  const unwrapped = output instanceof ToolResultIsError ? output.output : output;
  const presentation = extractToolPresentation(unwrapped);
  const details = unwrapped && typeof unwrapped === 'object' && 'details' in (unwrapped as Record<string, unknown>)
    ? (unwrapped as Record<string, unknown>).details : undefined;
  return {
    content: boundToolPayloadText(unwrapped),
    ...(output instanceof ToolResultIsError ? { isError: true } : {}),
    ...(details !== undefined ? { details } : {}),
    ...(presentation ? { presentation } : {}),
  };
}

export function createPiToolCatalog(deps: PiToolCatalogDeps): PiToolCatalog {
  return new PiToolCatalog(deps);
}
