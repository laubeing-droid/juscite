/**
 * Turn executor boundary: PiDelegate (production) and StubDelegate (probe seam).
 */
import type { DocumentTurnContext, TurnClassification, TurnItem, TurnRecord, TurnRequestMetadata } from '../contract/types.js';
import type { GuiPlanContext } from '../shared/gui-plan.js';
import type { QuotedRef } from '../shared/quoted-ref.js';
import type { TurnAttachmentsResolution } from '../attachments/attachment-turn.js';
import type { StructuredCall } from './structured-output.js';
import { isoNow } from '../shared/runtime-utils.js';

export interface TurnBudget {
  maxModelSteps?: number; maxReasoningTokens?: number; maxSameArguments?: number; maxToolCalls?: number;
}

export interface DelegateTurnInput extends StructuredCall {
  delegated?: { parentTurnId: string; context(signal: AbortSignal): Promise<string> };
  budget?: TurnBudget;
  threadId: string; turnId: string; prompt: string; model?: string; mode?: string;
  toolPolicy?: 'none' | { allow: string[] };
  memoryPolicy?: 'none';
  classification?: TurnClassification;
  requestMetadata?: TurnRequestMetadata;
  documentContext?: DocumentTurnContext;
  guiPlan?: GuiPlanContext;
  quoted?: QuotedRef[];
  approvalPolicy: string;
  workspace?: string;
  attachments?: TurnAttachmentsResolution;
  emit: (kind: any, fields: Record<string, unknown>, itemId?: string) => void;
  createItem: (item: TurnItem) => TurnItem;
  signal: AbortSignal;
}

export interface TurnDelegate {
  readonly name: string;
  execute(input: DelegateTurnInput): Promise<void>;
  abort(turn: TurnRecord): Promise<void>;
  steer?(turn: TurnRecord, payload: Record<string, unknown>, mode: import('./turn-manager.js').TurnControlMode): Promise<void | { cleared?: number }>;
}

export function stubUsageFixture(): { input: number; output: number; costUsd: number } | null {
  const raw = process.env.JUSCITE_STUB_USAGE_FIXTURE ?? '';
  if (!raw) return null;
  const parts = raw.split(',').map((s) => Number(s.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return { input: parts[0]!, output: parts[1]!, costUsd: parts[2]! };
}

function emitStubUsage(input: DelegateTurnInput): void {
  const fixture = stubUsageFixture();
  const inTok = fixture?.input ?? 0, outTok = fixture?.output ?? 0, costUsd = fixture?.costUsd ?? 0;
  input.emit('usage', {
    model: 'stub',
    usage: { promptTokens: inTok, completionTokens: outTok, reasoningTokens: 0, totalTokens: inTok + outTok, cachedTokens: 0, cacheHitTokens: 0, cacheMissTokens: 0, cacheHitRate: null, turns: 1, costUsd },
    tokens: { input: inTok, output: outTok, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: costUsd,
  });
}

const STUB_NOTICE = '[juscite runtime] delegate = stub; production core is Pi (delegate/pi-delegate.ts) - stub is the explicit probe seam only (JUSCITE_DELEGATE=stub; docs/spec-shim-runtime.md §5).';

export class StubDelegate implements TurnDelegate {
  readonly name = 'stub';
  private controllers = new Map<string, AbortController>();

  async execute(input: DelegateTurnInput): Promise<void> {
    if (input.responseSchema) throw new Error('structured_output_unavailable');
    const ac = new AbortController();
    this.controllers.set(input.turnId, ac);
    input.emit('pipeline_stage', { stage: 'setup', label: 'Setup' });
    input.emit('pipeline_stage', { stage: 'input_received', label: 'Input Received', details: { stepIndex: 0 } });
    const attachmentDetails = input.attachments?.pipelineDetails ?? {};
    input.emit('pipeline_stage', { stage: 'pre_send', label: 'Pre-Send', ...(Object.keys(attachmentDetails).length > 0 ? { details: attachmentDetails } : {}) });
    input.emit('pipeline_stage', { stage: 'post_send', label: 'Post-Send' });
    const item: TurnItem = { id: `item_${input.turnId}_text`, turnId: input.turnId, threadId: input.threadId, role: 'assistant', status: 'running', createdAt: isoNow(), kind: 'assistant_text', text: '' };
    for (const chunk of STUB_NOTICE.match(/.{1,24}/g) ?? []) {
      if (ac.signal.aborted) { this.controllers.delete(input.turnId); return; }
      item.text += chunk;
      input.emit('assistant_text_delta', { item: { ...item, text: chunk } }, item.id);
      await new Promise((r) => setTimeout(r, 20));
    }
    item.status = 'completed';
    item.finishedAt = isoNow();
    input.emit('pipeline_stage', { stage: 'response_received', label: 'Response Received', details: { stopReason: 'stop', toolCallCount: 0 } });
    input.emit('item_completed', { item }, item.id);
    input.createItem(item);
    emitStubUsage(input);
    this.controllers.delete(input.turnId);
  }

  async abort(turn: TurnRecord): Promise<void> {
    this.controllers.get(turn.id)?.abort();
    this.controllers.delete(turn.id);
  }
}
