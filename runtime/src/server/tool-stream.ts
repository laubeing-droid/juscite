/**
 * B6 工具结果流式 - runtime face for MCP-executor streaming updates
 * (feature-checklist §B6: onUpdate → tool_result 部分输出实时渲染).
 *
 * Original semantics (juscite-Kun版, translated to the MCP architecture):
 *  - the tool host handed every tool an onUpdate callback; partial updates
 *    were persisted as tool_result items with status:'running' on the SAME
 *    call (local-tool-host.js:113-126 builds makeToolResultItem({status:
 *    'running'}) and the agent loop updates the ledger per frame,
 *    agent-loop.js:3843-3850);
 *  - update payloads are ACCUMULATED SNAPSHOTS of the output so far marked
 *    partial, throttled tool-side (bash emitted one every ≥100ms,
 *    builtin-bash-tool.js:43-56,101-118) - the final tool result then
 *    converged the item;
 *  - the renderer reads item frames as `event.item` and upserts tool blocks
 *    by callId (tool_${item.callId}, AppShell toolBlockId), so a running
 *    stream of item_updated frames grows one block in real time.
 *
 * Architecture translation: the executor (tools/mcp-server.ts process) has no
 * in-process turn context, so onUpdate posts here (POST /v1/runtime/tool-updates,
 * the same internal-face discipline as approvals/ask and user-inputs/ask).
 * Correlation is EXACT: the delegate records the kernel tool part id (callId)
 * on part sighting (gui-tools.ts record/resolve), the executor passes it back,
 * and this face persists/updates ONE streaming tool_result item keyed
 * `item_stream_${callId}` and emits `item_updated` per frame on the owning
 * thread's bus (SSE live + replay in one path).
 *
 * Guards (fail closed):
 *  - the owning turn must still be running (interrupt/guardrail convergence
 *    refuses late frames - same exit as the TurnManager emit guard, FIX-03);
 *  - the frame's callId must be a tool_call item of THAT turn and its bare
 *    tool name must match the executor's (no cross-call/cross-tool
 *    attribution);
 *  - EVERY frame's output rides the §11 output-guard bound (boundToolOutput)
 *    - the final frame included (工单 ②：截断作用于最终帧);
 *  - per-call frame count is capped (rate_limited) so a runaway onUpdate
 *    loop cannot flood the events ledger (SPEC §11 event-storm discipline;
 *    the cap far exceeds any legit cadence: 100ms throttling on the
 *    executor side ≈ 10 frames/s).
 */
import { EventBus } from './events.js';
import type { Store } from '../store/db.js';
import type { TurnItem } from '../contract/types.js';
import { RuntimeApiError } from '../contract/types.js';
import { bareToolName } from './tool-allowlist.js';
import { boundToolOutput } from '../tools/output-guard.js';

export interface ToolStreamUpdate {
  threadId: string;
  turnId: string;
  /** Kernel tool part id (gui-tool-context callId) - the exact correlation key. */
  callId: string;
  /** The executor's tool name (bare, e.g. data_compliance). */
  tool: string;
  /** Accumulated snapshot of the tool output so far (final frame = full output). */
  output: unknown;
  isError?: boolean;
  /** 'partial' (default) keeps the item running; 'final' converges it completed. */
  phase?: 'partial' | 'final';
}

/** A runaway onUpdate loop must not flood the ledger (§11 breaker scale). */
const MAX_FRAMES_PER_CALL = 2_000;
const frameCounts = new Map<string, number>();

function streamItemId(callId: string): string {
  return `item_stream_${callId}`;
}

/**
 * Handle one executor streaming frame. Emits `item_updated` with the bounded
 * tool_result item; creates the stream item on the first frame. Returns the
 * emitted item for the response body.
 */
export function toolUpdateFace(store: Store, bus: EventBus, body: ToolStreamUpdate): { item: TurnItem } {
  const threadId = String(body?.threadId ?? '');
  const turnId = String(body?.turnId ?? '');
  const callId = String(body?.callId ?? '');
  const tool = String(body?.tool ?? '');
  const phase = body?.phase === 'final' ? 'final' : 'partial';
  if (!threadId || !turnId || !callId || !tool) {
    throw new RuntimeApiError('validation_error', 'tool update requires threadId, turnId, callId, tool', 400);
  }
  if (body?.output === undefined) {
    throw new RuntimeApiError('validation_error', 'tool update requires output', 400);
  }
  const thread = store.getThread(threadId);
  if (!thread) throw new RuntimeApiError('not_found', `thread ${threadId} not found`, 404);
  const turn = store.getTurn(turnId);
  if (!turn || turn.thread_id !== threadId) throw new RuntimeApiError('not_found', `turn ${turnId} not found on thread ${threadId}`, 404);
  // same exit as the TurnManager emit guard: after interrupt/guardrail
  // convergence (or turn completion) no further frame may enter the ledger
  if (turn.status !== 'running') {
    throw new RuntimeApiError('turn_not_running', `turn ${turnId} is not running (${turn.status}) - streaming refused`, 409);
  }
  // exact correlation: the callId must be THIS turn's tool_call item, and the
  // executor's tool name must be that call's tool (bare-name match)
  const callItem = store.listItemsOfTurn(turnId).find((item) => item.kind === 'tool_call' && item.callId === callId);
  if (!callItem) {
    throw new RuntimeApiError('not_found', `tool call ${callId} not found on turn ${turnId} - streaming refused`, 404);
  }
  if (bareToolName(String(callItem.toolName ?? '')) !== bareToolName(tool)) {
    throw new RuntimeApiError('not_found', `tool call ${callId} belongs to ${String(callItem.toolName ?? '')}, not ${tool} - streaming refused`, 404);
  }
  // per-call flood cap (final frames never consume the cap - they close it)
  if (phase !== 'final') {
    const count = (frameCounts.get(callId) ?? 0) + 1;
    if (count > MAX_FRAMES_PER_CALL) {
      throw new RuntimeApiError('rate_limited', `tool stream frame cap exceeded (${MAX_FRAMES_PER_CALL}) for ${callId}`, 429);
    }
    frameCounts.set(callId, count);
  } else {
    frameCounts.delete(callId);
  }
  // §11 output-guard bound on EVERY frame - partial snapshots and the final
  // frame alike (工单 ②): the ledger/SSE/UI copy stays bounded, the executor's
  // own wire text to the kernel keeps its existing boundToolPayloadText path
  const output = boundToolOutput(body.output);
  const isError = body.isError === true;
  const id = streamItemId(callId);
  const now = new Date().toISOString();
  let item = store.getItem(id);
  if (!item) {
    item = {
      id,
      turnId,
      threadId,
      role: 'tool',
      status: phase === 'final' ? 'completed' : 'running',
      createdAt: now,
      ...(phase === 'final' ? { finishedAt: now } : {}),
      kind: 'tool_result',
      toolName: tool,
      callId,
      toolKind: 'tool_call',
      output,
      isError,
    };
    store.createItem(item);
  } else {
    item = {
      ...item,
      status: phase === 'final' ? 'completed' : 'running',
      ...(phase === 'final' ? { finishedAt: now } : {}),
      output,
      isError,
    };
    store.updateItem(id, item);
  }
  bus.emit(threadId, 'item_updated', { item }, { turnId, itemId: id });
  return { item };
}
