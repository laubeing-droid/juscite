/**
 * Turn executor boundary. The only seam where a turn executor plugs in.
 * Implementations must be call-compatible with docs/spec-shim-runtime.md §4-§6.
 *
 * Current implementations (#165 S2 单核换核): PiDelegate (production, Pi Agent
 * Core 1.7.0 - delegate/pi-delegate.ts) and StubDelegate (honest placeholder -
 * emits a marked notice so probes can detect it; explicit probe seam only,
 * JUSCITE_DELEGATE=stub). The retired OpenCodeDelegate/codex pair was removed
 * with the legacy kernel (#165 S2, §6.1 行1-2 清退).
 */
import type { DocumentTurnContext, TurnClassification, TurnItem, TurnRecord, TurnRequestMetadata } from '../contract/types.js';
import type { GuiPlanContext } from '../shared/gui-plan.js';
import type { QuotedRef } from '../shared/quoted-ref.js';
import type { TurnAttachmentsResolution } from '../attachments/attachment-turn.js';

export interface TurnBudget {
  maxModelSteps?: number;
  maxReasoningTokens?: number;
  maxSameArguments?: number;
  maxToolCalls?: number;
}

import type { StructuredCall } from './structured-output.js';
export interface DelegateTurnInput extends StructuredCall {
  /** Host-only, never taken from an HTTP body or a serialized turn. */
  delegated?: { parentTurnId: string; context(signal: AbortSignal): Promise<string> };
  budget?: TurnBudget;
  threadId: string;
  turnId: string;
  prompt: string;
  model?: string;
  /** A9 计划模式: the turn's effective mode ('agent' | 'plan'). */
  mode?: string;
  /** P05-W16: 'none' 之外新增 allow 白名单形态——allow 为本回合可用的真实
   * toolId 白名单（委托侧与现权限上限/Skill 范围求交后只保留 allow 成员）。 */
  toolPolicy?: 'none' | { allow: string[] };
  /** P10-W04（A1050）：闭集仅 'none'——本回合跳过记忆召回（C1 注入通道
   * 唯一跳过点），其余回合原行为不变。 */
  memoryPolicy?: 'none';
  /** P06-W05（A1177）：可选原生 Decision 分类请求（纯 JSON；缺省=普通回合零改动）。 */
  classification?: TurnClassification;
  /** P01-W05（A0592）：通用请求关联元数据沿队列透传（同 A1176 字段风格——
   * 随 user_message 持久化，排队重放/重启恢复仍随回合；仅 correlationId/ownerRef）。
   * 委托侧只用于 request_summary 元数据发布，不进模型提示词。 */
  requestMetadata?: TurnRequestMetadata;
  /** P03-W06：文书专属回合的当轮快照（宿主注入、仅本轮模型提示使用；
   * 不写侧栏历史/正文库；同时强制无工具、无搜索、无记忆）。 */
  documentContext?: DocumentTurnContext;
  /** A9: the renderer-advertised reserved plan context (turn gui_plan row) -
   * with it, create_plan writes only the reserved path; its presence also
   * activates the plan-mode instruction like the original guiPlan context. */
  guiPlan?: GuiPlanContext;
  /** #101 会话引用批注: the door-validated quote blocks - the delegates
   * inject them into the kernel-facing prompt at session assembly; absent =
   * byte-identical prompt (the injection family rule). */
  quoted?: QuotedRef[];
  approvalPolicy: string;
  workspace?: string;
  /** C4 (ROADMAP B6): resolved turn attachments (scope-checked content,
   * image parts / textFallbacks / documentMap + OCR). Present only when the
   * thread's effective attachment ids are non-empty; absent = zero prompt
   * change for attachment-less turns. */
  attachments?: TurnAttachmentsResolution;
  /** Emit runtime events for this turn (item/delta/approval/...). */
  emit: (kind: any, fields: Record<string, unknown>, itemId?: string) => void;
  /** Persist a contract item through the store-backed helper. */
  createItem: (item: TurnItem) => TurnItem;
  /** abort signal wired to the turn's Interrupt call. */
  signal: AbortSignal;
}

export interface TurnDelegate {
  readonly name: string;
  /** Run the turn to completion. Resolves when the turn finishes (success or failure). */
  execute(input: DelegateTurnInput): Promise<void>;
  /** Best-effort abort of the running turn. */
  abort(turn: TurnRecord): Promise<void>;
  /**
   * Inject steering content into the running turn (SPEC §4: 入队注入).
   * Optional: the stub has no injection point; PiDelegate hands the payload to
   * the running Pi Agent (consumed at the next safe model-step boundary). The
   * retired opencode delegate queued a kernel session message (message.queue,
   * 1.19.5 - removed with the legacy kernel, #165 S2).
   */
  steer?(turn: TurnRecord, payload: Record<string, unknown>, mode: import('./turn-manager.js').TurnControlMode):
    Promise<void | { cleared?: number }>;
}

/** #165 S4.2/§6.1 行3 清退注记：原 ThreadSessions（线程↔旧 kernel session
 * 读写缝，getThreadSession/setThreadSession）随旧核退役移除——会话连续性
 * 正本 = Juscite 持久历史（PiDelegate 直持 Store 做投影恢复；旧 session 的
 * 具名只读映射面留在 store/db.ts getThreadSession/findThreadBySession）。 */

/**
 * Test seam for the deterministic non-zero usage tier (probe-bug-bh11): an
 * EXPLICIT env fixture "input,output,costUsd" makes the stub report synthetic
 * numbers. Absent/malformed -> null -> the stub keeps its honest zeros
 * (consumed nothing). Never set in production paths.
 */
export function stubUsageFixture(): { input: number; output: number; costUsd: number } | null {
  const raw = process.env.JUSCITE_STUB_USAGE_FIXTURE ?? '';
  if (!raw) return null;
  const parts = raw.split(',').map((s) => Number(s.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return { input: parts[0]!, output: parts[1]!, costUsd: parts[2]! };
}

/** Visible placeholder so probes/shell can detect delegation is not wired. */
export class StubDelegate implements TurnDelegate {
  readonly name = 'stub';
  private controllers = new Map<string, AbortController>();

  async execute(input: DelegateTurnInput): Promise<void> {
    if (input.responseSchema) throw new Error('structured_output_unavailable');
    const ac = new AbortController();
    this.controllers.set(input.turnId, ac);
    const notice =
      '[juscite runtime] delegate = stub; production core is Pi (delegate/pi-delegate.ts) - stub is the explicit probe seam only (JUSCITE_DELEGATE=stub; docs/spec-shim-runtime.md §5).';
    // P1 pipeline_stage on the stub path too (labels = original
    // PIPELINE_STAGE_LABELS, agent-loop.js:126-140): setup -> input_received
    // -> pre_send -> post_send -> (deterministic stream) -> response_received.
    // The stub runs no tools, so tool_call_ready / tool_result_upload_wait /
    // tool_storm_suppressed honestly never fire here. C4: turns carrying
    // resolved attachments record the original attachmentRequestPipelineDetails
    // on pre_send (agent-loop.js:3044-3054) - the probe-assertable surface
    // that the resolution actually reached the delegate input.
    input.emit('pipeline_stage', { stage: 'setup', label: 'Setup' });
    input.emit('pipeline_stage', { stage: 'input_received', label: 'Input Received', details: { stepIndex: 0 } });
    const attachmentDetails = input.attachments?.pipelineDetails ?? {};
    input.emit('pipeline_stage', {
      stage: 'pre_send',
      label: 'Pre-Send',
      ...(Object.keys(attachmentDetails).length > 0 ? { details: attachmentDetails } : {}),
    });
    input.emit('pipeline_stage', { stage: 'post_send', label: 'Post-Send' });
    const item: TurnItem = {
      id: `item_${input.turnId}_text`,
      turnId: input.turnId,
      threadId: input.threadId,
      role: 'assistant',
      status: 'running',
      createdAt: new Date().toISOString(),
      kind: 'assistant_text',
      text: '',
    };
    // stream the notice as deltas so shell streaming UI is exercised (contract
    // shape: each delta's item.text is the INCREMENT - consumers append; the
    // closing item_completed carries the full accumulated item) - BH-02/FIX-02
    for (const chunk of notice.match(/.{1,24}/g) ?? []) {
      if (ac.signal.aborted) {
        // interrupted mid-stream: converge without completing/persisting the
        // item - a late createItem would resurrect items discard just removed
        this.controllers.delete(input.turnId);
        return;
      }
      item.text += chunk;
      input.emit('assistant_text_delta', { item: { ...item, text: chunk } }, item.id);
      await new Promise((r) => setTimeout(r, 20));
    }
    item.status = 'completed';
    item.finishedAt = new Date().toISOString();
    input.emit('pipeline_stage', {
      stage: 'response_received',
      label: 'Response Received',
      details: { stopReason: 'stop', toolCallCount: 0 },
    });
    input.emit('item_completed', { item }, item.id);
    input.createItem(item);
    // SPEC §11 usage 必发: the stub consumes nothing - report honest zeros so
    // the P0 kind set stays complete on the stub path too (fixture env override
    // = probe-bh11 non-zero tier only; shape identical either way)
    const fixture = stubUsageFixture();
    const inTok = fixture?.input ?? 0;
    const outTok = fixture?.output ?? 0;
    const costUsd = fixture?.costUsd ?? 0;
    input.emit('usage', {
      model: 'stub',
      // BH-11 (FIX-11): nested UsageSnapshot (renderer reads event.usage);
      // the stub consumed nothing - honest zeros, cacheHitRate null (no cache
      // traffic to report, not a guessed 0)
      usage: {
        promptTokens: inTok,
        completionTokens: outTok,
        reasoningTokens: 0,
        totalTokens: inTok + outTok,
        cachedTokens: 0,
        cacheHitTokens: 0,
        cacheMissTokens: 0,
        cacheHitRate: null,
        turns: 1,
        costUsd,
      },
      // flat mirror kept for the /v1/usage aggregate + probe read points
      tokens: { input: inTok, output: outTok, reasoning: 0, cache: { read: 0, write: 0 } },
      cost: costUsd,
    });
    this.controllers.delete(input.turnId);
  }

  async abort(turn: TurnRecord): Promise<void> {
    this.controllers.get(turn.id)?.abort();
    this.controllers.delete(turn.id);
  }
}
