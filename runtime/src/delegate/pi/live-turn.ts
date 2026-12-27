/**
 * PiDelegate 活回合工具/预算钩子、上下文注入与控制队列辅助。
 */
import type { Agent, AgentMessage, AgentTool } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, MutableModels } from '@earendil-works/pi-ai';
import type { FileAttachmentStore } from '../../attachments/attachment-store.js';
import { RuntimeApiError, type TurnItem, type TurnThinkingLevel } from '../../contract/types.js';
import type { McpToolProvider } from '../../mcp/provider.js';
import type { MemoryTurnResolution, MemoryTurnResolver } from '../../memory/memory-injector.js';
import type { Personalisation } from '../../modules/mike-personalisation/preferences.js';
import type { ApprovalGate } from '../../server/approval-gate.js';
import type { GuiToolContext } from '../../server/gui-tools.js';
import { resolveProviderSelection, routeAutoModel, type ModelCatalog } from '../../server/model-face.js';
import type { PricingSnapshot } from '../../server/model-pricing.js';
import type { SkillResolution, SkillResolver } from '../../server/skills-bridge.js';
import { isAllowedToolId, type ToolDiscoveryScope } from '../../server/tool-allowlist.js';
import type { UserInputGate } from '../../server/user-input-gate.js';
import type { Store } from '../../store/db.js';
import { errorMessage } from '../../shared/runtime-utils.js';
import { createToolStormGuard, toolArgumentKey } from '../tool-storm.js';
import type { TurnControlMode } from '../turn-manager.js';
import type { DelegateTurnInput } from '../types.js';
import type { ModelUsageMessage } from './models.js';
import { committedThreadItemsOf, restoreToolImagesImpl } from './projection-text.js';
import { PIPELINE_STAGE_LABELS, type DecisionProfile, type PiModelSettings } from './settings-prompts.js';
import { filterAllowedToolDecls, wrapDeclarationImpl, type PiCompactionHooks, type PiToolDeclaration } from './tool-wrapper.js';

export const controlMode = Symbol('controlMode');
export type ControlMessage = AgentMessage & { [controlMode]: 'steer' | 'follow_up' };

export interface LiveTurn {
  preferences: string; input: DelegateTurnInput; agent: Agent; off: () => void;
  textItems: Map<number, TurnItem>; reasoningItems: Map<number, TurnItem>;
  toolItems: Map<string, { callItemId: string; callItem: TurnItem; resultEmitted: boolean }>;
  usageEmitted: Set<AssistantMessage>;
  pricedStep?: { reported?: ModelUsageMessage; startedAt: number; firstTextAt?: number; baseUrl: string; modelId: string; prices: PricingSnapshot[]; admitted: boolean; accounted: boolean };
  stepNo: number; reasoningTokens: number; responseStageStep: number; finalAssistant?: AssistantMessage;
  finished: boolean; routed: Record<'steer' | 'follow_up', number>;
}

export interface PiDelegateOpts {
  unconfiguredReason?: string; settings?: PiModelSettings; modelCatalog?: ModelCatalog;
  guiTools?: GuiToolContext; approvalGate?: ApprovalGate; userInputGate?: UserInputGate;
  mcp?: McpToolProvider; skills?: SkillResolver; memory?: MemoryTurnResolver;
  delegation?: { childOfCall(callId: string, parentTurnId?: string): object | undefined };
  tools?: PiToolDeclaration[]; attachmentStore?: () => FileAttachmentStore | undefined;
  toolDirectory?: (turn: { threadId: string; turnId: string; workspace?: string; mode: string; guiPlan?: import('../../shared/gui-plan.js').GuiPlanContext; signal: AbortSignal; discovery?: ToolDiscoveryScope }) => Promise<PiToolDeclaration[]>;
  officeFallback?: import('../../server/office-fallback.js').OfficeFallbackRegistry;
  compaction?: PiCompactionHooks; systemGuidance?: string[]; personalisation?: () => Personalisation | undefined;
  decisionProfile?: DecisionProfile; decisionFetch?: typeof fetch; assertIdentity?: () => Promise<string | undefined>;
}

export async function resolveContextInjectionsImpl(opts: PiDelegateOpts, input: DelegateTurnInput, documentMode: boolean, aborted: () => boolean) {
  let skillResolution: SkillResolution | null = null, memoryResolution: MemoryTurnResolution | null = null;
  if (!input.delegated && !documentMode && opts.skills) {
    try {
      await opts.skills.ready();
      if (!aborted()) {
        skillResolution = await opts.skills.resolveTurn({ prompt: input.prompt });
        if (skillResolution.instructions.length) {
          input.emit('pipeline_stage', { stage: 'input_remembered', label: PIPELINE_STAGE_LABELS.input_remembered, details: { activeSkillIds: skillResolution.activeSkillIds, activations: skillResolution.activations, injectedBytes: skillResolution.injectedBytes, budgetBytes: skillResolution.budgetBytes, skippedSkills: skillResolution.skipped, blockedToolNames: skillResolution.blockedToolNames, instructions: skillResolution.instructions } });
        }
      }
    } catch (err) { process.stderr.write(`[juscite runtime] skill injection skipped: ${errorMessage(err)}\n`); }
    if (aborted()) return null;
  }
  if (!input.delegated && !documentMode && opts.memory && input.memoryPolicy !== 'none') {
    try {
      if (!aborted()) {
        memoryResolution = await opts.memory.resolveTurn({ prompt: input.prompt, threadId: input.threadId, turnId: input.turnId, workspace: input.workspace, signal: input.signal });
        if (memoryResolution.instructions.length) {
          input.emit('pipeline_stage', { stage: 'input_remembered', label: PIPELINE_STAGE_LABELS.input_remembered, details: { memoryIds: memoryResolution.memoryIds, omittedIds: memoryResolution.omittedIds ?? [] } });
        }
      }
    } catch (err) { process.stderr.write(`[juscite runtime] memory injection skipped: ${errorMessage(err)}\n`); }
    if (aborted()) return null;
  }
  if (!input.delegated && !documentMode && opts.mcp) void opts.mcp.prepareForPrompt(input.prompt).catch(() => {});
  return { skillResolution, memoryResolution };
}

export function selectTurnModelImpl(providerId: string, catalog: ModelCatalog, store: Store | undefined, models: MutableModels, input: DelegateTurnInput, agent: Agent): string {
  if (input.responseSchema && input.model && input.model.toLowerCase() !== 'auto' && !catalog.entries.includes(input.model)) throw new Error('model_unavailable');
  const reqThinking = (input as DelegateTurnInput & { thinkingLevel?: TurnThinkingLevel }).thinkingLevel ?? 'off';
  if (!['off', 'low', 'high', 'max'].includes(reqThinking)) throw new RuntimeApiError('validation_error', 'invalid thinkingLevel', 400);
  const sel = input.model?.trim().toLowerCase() === 'auto'
    ? { providerID: providerId, modelID: routeAutoModel(input.delegated ? store?.listItemsOfTurn(input.delegated.parentTurnId).find((i) => i.kind === 'user_message')?.text ?? '' : input.prompt, catalog) }
    : resolveProviderSelection(input.model, catalog);
  const model = models.getModel(sel.providerID, sel.modelID) ?? models.getModel(providerId, sel.modelID);
  if (!model) throw new Error('model_selection_unavailable');
  agent.state.thinkingLevel = 'off';
  if (reqThinking !== 'off') {
    const map = model.thinkingLevelMap;
    if (!(model.reasoning === true && (reqThinking === 'max' ? map?.max !== undefined && map?.max !== null : map?.[reqThinking] !== null))) {
      throw new RuntimeApiError('validation_error', 'thinking_unsupported', 400);
    }
    agent.state.thinkingLevel = reqThinking;
  }
  agent.state.model = model;
  return sel.modelID;
}

function createTurnDiscoveryScope(
  opts: PiDelegateOpts, store: Store | undefined, input: DelegateTurnInput,
  skillNarrow: Set<string> | undefined, getGuardErr: () => Error | undefined,
  admit: () => boolean, admitSig: (k: string) => boolean,
  budgetStop: (field: keyof NonNullable<DelegateTurnInput['budget']>) => { block: boolean; reason: string; terminate: boolean },
): ToolDiscoveryScope | undefined {
  if (input.toolPolicy !== undefined || skillNarrow || !opts.toolDirectory) return undefined;
  const loadedOwners = new Set<string>();
  for (const item of committedThreadItemsOf(store, input.threadId, input.turnId)) {
    if (item.kind !== 'tool_result' || item.toolName !== 'load_tools' || item.isError || typeof item.output !== 'string') continue;
    try { const r = JSON.parse(item.output); if (typeof r?.loadedOwner === 'string') loadedOwners.add(r.loadedOwner); } catch {}
  }
  return {
    loadedOwners,
    allows: isAllowedToolId,
    admitInnerCall: (n, a) => (!input.signal.aborted && !getGuardErr()) && (!admitSig(toolArgumentKey(n, a)) ? (budgetStop('maxSameArguments'), false) : admit() ? true : (budgetStop('maxToolCalls'), false)),
  };
}

export function configureTurnHooksImpl(
  opts: PiDelegateOpts, store: Store | undefined, toolDecls: PiToolDeclaration[],
  projectMessages: (tid: string, ex?: string) => AgentMessage[],
  live: LiveTurn, input: DelegateTurnInput, modelId: string, documentMode: boolean,
  skillNarrow: Set<string> | undefined, getGuardErr: () => Error | undefined, setGuardErr: (e: Error) => void,
) {
  const storm = createToolStormGuard(), budget = input.budget, sigCounts = new Map<string, number>();
  let toolCalls = 0;
  const budgetStop = (field: keyof NonNullable<typeof budget>) => {
    const err = getGuardErr() ?? new Error(`budget-exhausted (${field}); turn incomplete: remaining work and pending tool requests require a new turn`);
    setGuardErr(err);
    return { block: true, reason: err.message, terminate: true };
  };
  const admit = () => (budget?.maxToolCalls !== undefined && toolCalls >= budget.maxToolCalls ? false : (toolCalls += 1, true));
  const admitSig = (k: string) => {
    if (budget?.maxSameArguments === undefined) return true;
    const c = (sigCounts.get(k) ?? 0) + 1;
    if (c > budget.maxSameArguments) return false;
    sigCounts.set(k, c); return true;
  };
  const discovery = createTurnDiscoveryScope(opts, store, input, skillNarrow, getGuardErr, admit, admitSig, budgetStop);
  const narrowedTools = async (): Promise<AgentTool[]> => {
    const decls = opts.toolDirectory ? await opts.toolDirectory({ threadId: input.threadId, turnId: input.turnId, workspace: input.workspace, mode: input.mode ?? 'agent', ...(input.guiPlan ? { guiPlan: input.guiPlan } : {}), signal: input.signal, discovery }) : toolDecls;
    return filterAllowedToolDecls(decls, input, documentMode, skillNarrow, !!discovery).map((d) => wrapDeclarationImpl(d, storm, input, modelId, () => opts.attachmentStore?.(), opts.assertIdentity));
  };
  live.agent.prepareNextTurnWithContext = async (context) => {
    if (live.finished) return undefined;
    if (budget?.maxModelSteps !== undefined && live.stepNo >= budget.maxModelSteps) budgetStop('maxModelSteps');
    if (budget?.maxReasoningTokens !== undefined && live.reasoningTokens >= budget.maxReasoningTokens) budgetStop('maxReasoningTokens');
    if (getGuardErr()) throw getGuardErr();
    const refreshed = await narrowedTools(), current = context.context.tools ?? [];
    let nextCtx = context.context, changed = false;
    if (refreshed.length || current.length) { nextCtx = { ...nextCtx, tools: refreshed as typeof nextCtx.tools }; changed = true; }
    if (!input.delegated && opts.compaction?.pendingIntent(input.threadId) && await opts.compaction.runPending(input.threadId).catch(() => false)) {
      const msgs = projectMessages(input.threadId, input.turnId);
      await restoreToolImagesImpl(opts.attachmentStore?.(), msgs, input.threadId, modelId);
      nextCtx = { ...nextCtx, messages: msgs }; changed = true;
    }
    return changed ? ({ context: nextCtx } as typeof context) : undefined;
  };
  live.agent.beforeToolCall = async ({ toolCall, args, context }) => {
    if (input.delegated) { const e = new Error('delegation_tool_denied'); setGuardErr(e); return { block: true, reason: e.message, terminate: true }; }
    if (getGuardErr()) return { block: true, reason: getGuardErr()!.message, terminate: true };
    const key = toolArgumentKey(toolCall.name, args);
    if (budget?.maxModelSteps !== undefined && live.stepNo >= budget.maxModelSteps) return budgetStop('maxModelSteps');
    if (budget?.maxReasoningTokens !== undefined && live.reasoningTokens >= budget.maxReasoningTokens) return budgetStop('maxReasoningTokens');
    if (!admitSig(key)) return budgetStop('maxSameArguments');
    const parallel = context.tools?.find((c) => c.name === toolCall.name)?.executionMode === 'parallel';
    const ok = parallel && toolCall.name !== 'docx_read' ? storm.gate(key, toolCall.id, admit) : admit();
    if (!ok) return budgetStop('maxToolCalls');
    if (!parallel) storm.clear();
    return undefined;
  };
  live.agent.afterToolCall = async ({ toolCall, result, isError }) => { storm.settle(toolCall.id, result, isError); return undefined; };
  live.agent.finishTurn = async () => (getGuardErr() ? { action: 'end' } : undefined);
  return { storm, narrowedTools };
}

export async function steerAgentImpl(
  turnId: string, live: LiveTurn | undefined, getLive: () => LiveTurn | undefined,
  steerBuffer: Map<string, ControlMessage[]>, skills: SkillResolver | undefined,
  payload: Record<string, unknown>, mode: TurnControlMode,
) {
  if (mode === 'clear_queue') {
    const buffered = steerBuffer.get(turnId)?.length ?? 0;
    steerBuffer.delete(turnId);
    if (!live) return { cleared: buffered };
    const { agent } = live, sm = agent.steeringMode, fm = agent.followUpMode;
    agent.steeringMode = agent.followUpMode = 'all';
    try {
      const first = agent.peekQueuedMessages() as ControlMessage[];
      if (first[0]?.[controlMode] !== 'steer') { agent.clearAllQueues(); return { cleared: buffered + first.length }; }
      agent.clearSteeringQueue(); const followUps = agent.peekQueuedMessages().length; agent.clearFollowUpQueue();
      return { cleared: buffered + first.length + followUps };
    } finally { agent.steeringMode = sm; agent.followUpMode = fm; }
  }
  let text = [payload.text, payload.message, payload.prompt].find((v): v is string => typeof v === 'string' && v.length > 0) ?? JSON.stringify(payload);
  const skillId = /^\s*\/skill:([\w-]+)/i.exec(text)?.[1]?.toLowerCase();
  if (skillId && skills) {
    await skills.ready();
    const resolved = await skills.resolveTurn({ prompt: `/skill:${skillId}` });
    const inst = resolved.instructions[resolved.activeSkillIds.indexOf(skillId)];
    if (inst) text += `\n\n${inst}`;
  }
  const active = getLive(), message: ControlMessage = { role: 'user', content: text, timestamp: Date.now(), [controlMode]: mode };
  if (!active) steerBuffer.set(turnId, [...(steerBuffer.get(turnId) ?? []), message]);
  else if (mode === 'follow_up') active.agent.followUp(message); else active.agent.steer(message);
}
