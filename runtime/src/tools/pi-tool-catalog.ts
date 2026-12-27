/**
 * Pi 工具目录与进程内执行臂（#165 S3；方案 §3.3 ①②⑦）。
 *
 * 入口归属（§3.3 ①）：从三个现有真源生成 Pi 工具声明——
 *   1. 静态族（tools/juscite-gui-tools.ts JUSCITE_GUI_TOOL_DEFS：一方 24 +
 *      GUI 面 + 合规上下文 + knowledge 对 + 记忆四件 + 附件三件 +
 *      request_office_fallback + delegate_task）；
 *   2. DSH 插件工具（dshToolCatalogRecords()，挂载期动态登记）；
 *   3. 外部 MCP（McpToolProvider：直连模式=目录全条目，search 模式=BM25 四件
 *      mcp_search/mcp_describe/mcp_call/mcp_refresh_catalog）。
 * 按精确名/白名单/工具策略/现有 JSON schema 暴露（EXACT-NAME 名册即声明集；
 * 白名单与技能窄面收窄仍由 pi-delegate 逐请求执行）。工具名冲突（静态/DSH/
 * 外部归一名互撞）具名拒绝：首个真源保留、后续撞名者不声明并打具名 stderr
 * 行（不静默合并、不静默丢弃）。
 *
 * 工具运行（§3.3 ②）：DSH 走 runPluginTool()=shimExecPipeline 全管线
 * （waterfall→I-3 审批 park→guard→execute；审批只由该链执行一次——本层零前
 * 置审批=防双停 U-d 惯例）；静态与外部工具走应用内执行入口（提炼层
 * juscite-gui-tools 的处理函数原样复用；出站闸/参数范围/结果截断现行规则），
 * 审批直驱 askToolApproval 现有链**一次**（显式回合归属）。回调绑定服务端的
 * threadId/turnId/案件/工作区/信号——Pi 路径不再走按工具名求归属的
 * gui-tool-context 旧查找；实际案件由消费面从经授权且与该回合一致的
 * threads.case_id 取（store.getThread(threadId).caseId——运行时不接受模型或
 * 客户端传来的身份覆盖，本模块不读任何模型/客户端身份入参）。
 *
 * 请求级目录（§3.3 ⑦）：livePiToolDirectory 每次（回合开始 + Pi
 * prepareNextTurn 逐请求刷新）用**真实当前权限**重建——DSH/外部目录动态面、
 * request_office_fallback 按（本线程,本回合）资格广告（另案不可见）、MCP
 * 连接结算动态可见。模型可见目录（声明集）、实际执行入口（本模块闭包）、
 * 诊断面（GET /v1/runtime/tools / mcp/catalog）同读一份真源。
 *
 * 取消贯通（§3.3 ④）：turn.signal 绑定进每次调用——审批前核对、provider
 * .callTool 透传 signal（PIT #61 非幂等写失败即 MCP_WRITE_RESULT_UNKNOWN 具
 * 名）、DSH 管线 exec.signal 合并（host.ts）。已提交写操作以业务回执记账：
 * 工具已执行完成时结果照常落账（Pi 侧收敛 aborted 终态），不虚构回滚。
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
import type { McpCatalogRecord } from '../mcp/tool-search.js';
import type { ToolDiscoveryScope } from '../server/tool-allowlist.js';
import { createScriptTool } from './script-tool.js';
import { formatLoadToolsDescription, selectDefaultProgressiveTools } from './scenario-tool-profiles.js';
import { boundToolPayloadText, truncateToolText } from './output-guard.js';
import { createToolStream, finalizeToolStream, JUSCITE_GUI_TOOL_DEFS, type ToolDef } from './juscite-gui-tools.js';
import { ToolResultIsError } from './tool-result.js';
import {
  MCP_CALL_TOOL_NAME,
  MCP_DESCRIBE_TOOL_NAME,
  MCP_REFRESH_CATALOG_TOOL_NAME,
  MCP_SEARCH_TOOL_NAME,
  describeCatalogRecord,
  validateMcpArguments,
  validateSearchArguments,
} from '../mcp/tool-search.js';
import type { DshCatalogToolRecord } from '../host/dsh/host.js';
import type { PiToolDeclaration } from '../delegate/pi-delegate.js';
import type { GuiPlanContext } from '../shared/gui-plan.js';

/** 进程内执行臂的回合绑定上下文（pi-delegate 每 execute() 构造一次）。 */
// Keep the established JSON contract for ordinary tools. Image bytes must
// never pass through the JSON text truncator or the transcript.
function toolContent(value: unknown): Awaited<ReturnType<PiToolDeclaration['execute']>>['content'] {
  const blocks = (value as { content?: unknown })?.content;
  if (!Array.isArray(blocks) || !blocks.some(block => block?.type === 'image')) return boundToolPayloadText(value);
  const result: Exclude<ReturnType<typeof toolContent>, string> = [];
  for (const block of blocks) {
    if (block?.type === 'image' && typeof block.data === 'string' && typeof block.mimeType === 'string') {
      result.push({ type: 'image', data: block.data, mimeType: block.mimeType });
    } else {
      result.push({ type: 'text', text: block?.type === 'text' && typeof block.text === 'string'
        ? truncateToolText(block.text) : '[unsupported_tool_content]' });
    }
  }
  return result;
}

// P12-W88（U0198）：提取工具结果通用 presentation 元数据（有则透传，无则不包裹普通工具）。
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

export interface PiTurnToolContext {
  threadId: string;
  turnId: string;
  workspace?: string;
  mode: string;
  guiPlan?: GuiPlanContext;
  /** 回合信号（TurnManager abort 链；合并进每次调用的准入核对与出站）。 */
  signal: AbortSignal;
  discovery?: ToolDiscoveryScope;
}

export interface PiToolCatalogDeps {
  sandboxMode?: string;
  /** external-sandbox（ADR 0001）可写白名单之一：运行时数据根。 */
  dataDir?: string;
  store: Store;
  bus: EventBus;
  approvalPolicy: string;
  gate: ApprovalGate;
  userInputGate: UserInputGate;
  /** request_office_fallback 的（线程,回合）资格真源（结构化错误触发标记）。 */
  officeFallback: OfficeFallbackRegistry;
  /** DSH 插件工具目录真源（dshHost.dshToolCatalogRecords）。 */
  dshToolCatalogRecords: () => DshCatalogToolRecord[];
  /** DSH 插件执行臂（dshHost.runPluginTool=shimExecPipeline 全管线）。 */
  dshRunTool: (toolName: string, args: Record<string, unknown>, jctx: {
    threadId: string; mode: string; turnId?: string; callId?: string; workspace?: string; signal?: AbortSignal;
    assertAdmission?: () => void;
  }) => Promise<{ module: string; result: Record<string, unknown> }>;
  /** 外部 MCP provider（undefined=未配置面）。 */
  mcp?: McpToolProvider;
}

const OFFICE_FALLBACK_TOOL = 'request_office_fallback';
const PARALLEL_STATIC_READS = new Set([
  'attachment_get',
  'attachment_read_content',
  'knowledge_writing_style',
]);

/** 具名冲突 stderr（不静默合并）。 */
function conflictNote(kind: string, name: string, winner: string): void {
  process.stderr.write(
    `[juscite runtime] pi tool catalog: name conflict on '${name}' - the ${winner} source keeps the declaration, the ${kind} duplicate is refused (named, EXACT-NAME discipline)\n`,
  );
}

export class PiToolCatalog {
  constructor(private readonly deps: PiToolCatalogDeps) {}

  /**
   * 请求级真实权限目录（async：office fallback 资格/外部目录快照为请求期
   * 读取）。冲突=具名拒绝（stderr + 撞名者不声明）。
   */
  async liveDirectory(turn: PiTurnToolContext): Promise<PiToolDeclaration[]> {
    const seen = new Set<string>();
    const out: PiToolDeclaration[] = [];
    const push = (kind: string, decl: PiToolDeclaration): void => {
      if (seen.has(decl.name)) {
        // 具名拒绝：首个真源保留声明，撞名者不声明（B3 纪律：注册与声明永不
        // 靠前缀猜测合并）。
        conflictNote(kind, decl.name, 'earlier');
        return;
      }
      seen.add(decl.name);
      out.push(decl);
    };

    // ---- 静态族（request_office_fallback 按（本线程,本回合）资格广告） ----
    const officeEligible = this.deps.officeFallback.isEligible(turn.threadId, turn.turnId);
    for (const def of JUSCITE_GUI_TOOL_DEFS) {
      if (def.name === OFFICE_FALLBACK_TOOL && !officeEligible) continue;
      push('static', this.staticDeclaration(def, turn));
    }

    // ---- DSH 插件工具（挂载期 EXACT-NAME 登记面；全管线执行） ----
    const dsh = new Map<PiToolDeclaration, DshCatalogToolRecord>();
    for (const record of this.deps.dshToolCatalogRecords()) {
      const decl = this.dshDeclaration(record, turn);
      if (!seen.has(record.name)) dsh.set(decl, record);
      push('DSH plugin', decl);
    }

    // ---- 外部 MCP（直连=目录条目；search 模式=BM25 四件） ----
    const mcp = this.deps.mcp;
    if (mcp && mcp.getConfig().enabled) {
      const search = mcp.searchActive();
      if (search) {
        for (const decl of this.proxyQuartetDeclarations(turn)) push('proxy meta', decl);
      }
      for (const record of mcp.catalogSnapshot().tools) {
        if (record.exposure === 'direct' || (!search && !record.exposure))
          push('external MCP', this.externalDeclaration(record, turn));
      }
    }
    const discovery = turn.discovery;
    if (!discovery) return out;
    const allowed = out.filter(decl => discovery.allows(decl.name) && dsh.get(decl)?.policy !== 'never');
    const currentCase = () => this.deps.store.getThread(turn.threadId)?.case_id ?? undefined;
    const caseId = currentCase();
    const { owners, progressive, shown } = this.applyProgressiveExposure(allowed, dsh, turn, discovery, Boolean(caseId));
    if (caseId && !seen.has('run_script')) {
      const script = await createScriptTool({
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
              ? [this.dshDeclaration(records[0], turn)]
              : [];
          });
        },
      });
      if (script) shown.push(script);
    }
    if (progressive && !seen.has('load_tools')) {
      shown.push(this.loadToolsDeclaration(owners, shown, turn, discovery));
    }
    return shown;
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
      mode: turn.mode,
      hasCaseId,
      isPlanMode: turn.mode === 'plan' || Boolean(turn.guiPlan),
    });
    const shown = allowed.filter(decl => {
      const record = dsh.get(decl);
      if (!record) return true;
      if (discovery.loadedOwners.has(record.module)) return true;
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
      parameters: {
        type: 'object', additionalProperties: false, required: ['group'],
        properties: { group: { type: 'string' } },
      },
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

  // ------------------------------------------------------------------
  // 静态族：提炼层处理函数原样复用（应用内执行入口）
  // ------------------------------------------------------------------

  private staticDeclaration(def: ToolDef, turn: PiTurnToolContext): PiToolDeclaration {
    return {
      name: def.name,
      ...(PARALLEL_STATIC_READS.has(def.name) ? { readonlyParallel: true as const } : {}),
      description: def.description,
      parameters: def.inputSchema,
      execute: async (toolCallId, args, signal) => {
        // 准入前核对（取消贯通）
        if (signal?.aborted || turn.signal.aborted) return cancelledResult(def.name, toolCallId);
        const ctx = {
          sandboxMode:this.deps.sandboxMode,
          dataDir:this.deps.dataDir,
          signal: signal ? AbortSignal.any([signal,turn.signal]) : turn.signal,
          threadId: turn.threadId,
          turnId: turn.turnId,
          workspace: turn.workspace,
          mode: turn.mode,
          callId: toolCallId,
          ...(turn.guiPlan ? { guiPlan: turn.guiPlan } : {}),
        };
        try {
          let output: Record<string, unknown> | ToolResultIsError;
          if ((USER_INPUT_TOOL_NAMES as readonly string[]).includes(def.name)) {
            // A7：交互门工具不经审批门（原 isInteractiveGuiGateTool 豁免）——
            // 直驱 UserInputGate 同一裁决面（显式回合归属；cancelled=isError 同
            // stdio 面语义）；不走 def.run（其 run=userInputAsk 回环通道，是
            // stdio 旧面的执行体）。
            const resolution = await askUserInput(this.deps.userInputGate, this.deps.store, this.deps.bus, {
              threadId: turn.threadId,
              turnId: turn.turnId,
              ...(args.prompt !== undefined ? { prompt: args.prompt } : {}),
              ...(args.question !== undefined ? { question: args.question } : {}),
              ...(args.message !== undefined ? { message: args.message } : {}),
              ...(args.questions !== undefined ? { questions: args.questions } : {}),
            });
            output = resolution.status === 'cancelled'
              ? new ToolResultIsError({ inputId: resolution.inputId, status: 'cancelled' })
              : { inputId: resolution.inputId, status: resolution.status, answers: resolution.answers };
          } else {
            output = await runToolWithApproval(this.deps.gate, this.deps.store, this.deps.bus, this.deps.approvalPolicy, {
              threadId: turn.threadId,
              turnId: turn.turnId,
              callId: toolCallId,
              tool: def.name,
              args,
              toolPolicy: def.policy,
              schema: def.inputSchema,
            }, async () => {
              const onUpdate = createToolStream(def.name, ctx);
              const result = await def.run(args, ctx, onUpdate);
              if(def.name==='local_run')ctx.signal.throwIfAborted();
              await finalizeToolStream(
                def.name,
                ctx,
                result instanceof ToolResultIsError ? result.output : result,
                result instanceof ToolResultIsError,
              );
              return result;
            }, { signal: signal ? AbortSignal.any([signal, turn.signal]) : turn.signal });
          }
          // 已提交写操作以业务回执记账：执行已完成时结果照常返回（取消不虚构
          // 回滚；Pi 侧按 aborted 终态收敛，账面保留真实业务回执）。
          const unwrapped = output instanceof ToolResultIsError ? output.output : output;
          const presentation = extractToolPresentation(unwrapped);
          const details = unwrapped && typeof unwrapped === 'object' && 'details' in (unwrapped as Record<string, unknown>)
            ? (unwrapped as Record<string, unknown>).details
            : undefined;
          return output instanceof ToolResultIsError
            ? { content: boundToolPayloadText(output.output), isError: true, ...(details !== undefined ? { details } : {}), ...(presentation ? { presentation } : {}) }
            : { content: boundToolPayloadText(output), ...(details !== undefined ? { details } : {}), ...(presentation ? { presentation } : {}) };
        } catch (err) {
          // 工具级失败=具名 isError 结构化回流（模型与卡片同读；回合级失败
          // 由 pi-delegate 结算面处理）。
          const message = err instanceof Error ? err.message : String(err);
          return { content: boundToolPayloadText({ error: message }), isError: true };
        }
      },
    };
  }

  // ------------------------------------------------------------------
  // DSH 插件：runPluginTool 全管线（审批只由该链执行一次）
  // ------------------------------------------------------------------

  private dshDeclaration(record: DshCatalogToolRecord, turn: PiTurnToolContext): PiToolDeclaration {
    return {
      name: record.name,
      ...(record.module === 'juscite.bridge.juscite-docs' && record.name === 'docx_read' ? { readonlyParallel: true as const } : {}),
      description: record.description,
      parameters: record.inputSchema,
      execute: async (toolCallId, args, signal, assertAdmission) => {
        if (signal?.aborted || turn.signal.aborted) return cancelledResult(record.name, toolCallId);
        try {
          const { module, result } = await this.deps.dshRunTool(record.name, args, {
            threadId: turn.threadId,
            mode: 'mcp-proxy',
            turnId: turn.turnId,
            callId: toolCallId,
            workspace: turn.workspace,
            signal: signal ? AbortSignal.any([signal,turn.signal]) : turn.signal,
            assertAdmission,
          });
          void module;
          const isError = Boolean(result && typeof result === 'object' && (result as Record<string, unknown>).isError === true);
          const presentation = extractToolPresentation(result);
          const details = result && typeof result === 'object' && 'details' in (result as Record<string, unknown>)
            ? (result as Record<string, unknown>).details
            : undefined;
          return {
            content: toolContent(result),
            ...(details !== undefined ? { details } : {}),
            ...(presentation ? { presentation } : {}),
            ...(isError ? { isError: true } : {}),
          };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          return { content: boundToolPayloadText({ error: message, tool: record.name }), isError: true };
        }
      },
    };
  }

  // ------------------------------------------------------------------
  // 外部 MCP：直连目录条目（出站闸/signal/脱敏/PIT #61 全在 provider）
  // ------------------------------------------------------------------

  private externalDeclaration(record: McpCatalogRecord, turn: PiTurnToolContext): PiToolDeclaration {
    return {
      name: record.normalizedName,
      description: record.description || `MCP tool ${record.toolName} from ${record.serverId}`,
      parameters: (record.inputSchema as Record<string, unknown>) ?? { type: 'object' },
      execute: async (toolCallId, args, signal) => {
        if (signal?.aborted || turn.signal.aborted) return cancelledResult(record.normalizedName, toolCallId);
        // 参数范围（schema 校验先于审批——stdio 面同序）
        const issues = [
          ...validateMcpArguments(args, record.inputSchema),
          ...validateSearchArguments(record.toolName, args),
        ].filter((issue) => !issue.startsWith('[soft]'));
        if (issues.length > 0) {
          return {
            content: boundToolPayloadText({
              error: `MCP arguments do not match the schema for ${record.toolId}`,
              code: 'mcp_argument_validation_failed',
              issues,
            }),
            isError: true,
          };
        }
        try {
          this.deps.mcp!.assertToolOutbound(record);
          const callSignal = signal ? AbortSignal.any([signal, turn.signal]) : turn.signal;
          const result = await runToolWithApproval(this.deps.gate, this.deps.store, this.deps.bus, this.deps.approvalPolicy, {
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
          }, () => this.deps.mcp!.callTool(record.toolId, args, { signal: callSignal }), { signal: callSignal });
          const isError = Boolean(result && typeof result === 'object' && (result as Record<string, unknown>).isError === true);
          const presentation = extractToolPresentation(result);
          const details = result && typeof result === 'object' && 'details' in (result as Record<string, unknown>)
            ? (result as Record<string, unknown>).details
            : undefined;
          return {
            content: toolContent(result),
            ...(details !== undefined ? { details } : {}),
            ...(presentation ? { presentation } : {}),
            ...(isError ? { isError: true } : {}),
          };
        } catch (err) {
          // provider 错误已脱敏；MCP_WRITE_RESULT_UNKNOWN 具名消息原样回流
          // （模型与卡片可辨「已提交但结果未知」口径）。
          const message = err instanceof Error ? err.message : String(err);
          return { content: boundToolPayloadText({ error: message, toolId: record.toolId }), isError: true };
        }
      },
    };
  }

  // ------------------------------------------------------------------
  // BM25 代理四件（search 模式广告面；执行=provider 同一权威进程内直驱）
  // ------------------------------------------------------------------

  private proxyQuartetDeclarations(turn: PiTurnToolContext): PiToolDeclaration[] {
    const mcp = this.deps.mcp!;
    const search = (name: string, description: string, parameters: Record<string, unknown>, run: (args: Record<string, unknown>, toolCallId: string, signal: AbortSignal | undefined) => ReturnType<PiToolDeclaration['execute']>): PiToolDeclaration => ({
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
    });
    const hardIssues = (args: Record<string, unknown>, schema: unknown): string[] =>
      [...validateMcpArguments(args, schema), ...[]].filter((issue) => !issue.startsWith('[soft]'));
    return [
      search(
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
          const result = mcp.search(query, typeof args.topK === 'number' ? args.topK : undefined, serverId || undefined);
          return { content: boundToolPayloadText(result) };
        },
      ),
      search(
        MCP_DESCRIBE_TOOL_NAME,
        'Return the full schema and metadata for a connected MCP tool found by mcp_search.',
        {
          type: 'object',
          properties: { toolId: { type: 'string', description: 'Canonical MCP tool id in the form serverId/toolName.' } },
          required: ['toolId'],
        },
        async (args) => {
          const toolId = typeof args.toolId === 'string' ? args.toolId.trim() : '';
          const record = mcp.catalogSnapshot().tools.find(entry => entry.toolId === toolId);
          if (!record) return { content: boundToolPayloadText({ error: `unknown MCP tool: ${toolId || '(missing toolId)'}` }), isError: true };
          return { content: boundToolPayloadText(describeCatalogRecord(record)) };
        },
      ),
      search(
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
        async (args, _toolCallId, signal) => {
          const toolId = typeof args.toolId === 'string' ? args.toolId.trim() : '';
          const callArgs = args.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments)
            ? (args.arguments as Record<string, unknown>)
            : {};
          // mcp_call 对真实目标再次校验**本轮可见权限**（目标必须在本请求的
          // 当前目录里——另案/未登记目标具名拒绝）与**参数**（schema 硬校验）。
          const visible = mcp.catalogSnapshot().tools.find((entry) => entry.toolId === toolId);
          if (!visible || (turn.discovery && !turn.discovery.allows(visible.normalizedName))) {
            return { content: boundToolPayloadText({ error: `unknown MCP tool: ${toolId || '(missing toolId)'}` }), isError: true };
          }
          const issues = hardIssues(callArgs, visible.inputSchema);
          if (issues.length > 0) {
            return {
              content: boundToolPayloadText({
                error: `MCP arguments do not match the schema for ${toolId}`,
                code: 'mcp_argument_validation_failed',
                issues,
              }),
              isError: true,
            };
          }
          // 目标执行复用直连声明（审批按目标 policy 在其 execute 内一次执行）。
          const target = this.externalDeclaration(visible, turn);
          return target.execute(_toolCallId, callArgs, signal);
        },
      ),
      search(
        MCP_REFRESH_CATALOG_TOOL_NAME,
        'Refresh the MCP tool catalog and rebuild the local search index.',
        { type: 'object', properties: {} },
        async () => ({ content: boundToolPayloadText(await mcp.refreshCatalog()) }),
      ),
    ];
  }
}

/** 取消收敛结果（具名；未开始的工具保持未执行）。 */
function cancelledResult(tool: string, callId: string): { content: string; isError: true } {
  return {
    content: boundToolPayloadText({ error: `tool ${tool} call ${callId} was cancelled before execution (turn aborted; nothing was started)` }),
    isError: true,
  };
}

/** 进程内执行臂装配缝（serve-entry 消费）。 */
export function createPiToolCatalog(deps: PiToolCatalogDeps): PiToolCatalog {
  return new PiToolCatalog(deps);
}
