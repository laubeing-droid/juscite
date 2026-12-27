/**
 * B6 工具结果流式：MCP 执行器 onUpdate 帧写回 runtime，按 callId 绑定单个
 * tool_result item（item_stream_<callId>）并在线程 bus 发 item_updated。
 */
import { EventBus } from './events.js';
import type { Store } from '../store/db.js';
import type { TurnItem } from '../contract/types.js';
import { RuntimeApiError } from '../contract/types.js';
import { bareToolName } from './tool-allowlist.js';
import { boundToolOutput } from '../tools/output-guard.js';
import { isoNow } from '../shared/runtime-utils.js';

export interface ToolStreamUpdate {
  threadId: string; turnId: string; callId: string; tool: string;
  output: unknown; isError?: boolean; phase?: 'partial' | 'final';
}

const MAX_FRAMES_PER_CALL = 2_000;
const frameCounts = new Map<string, number>();

function validateStreamTarget(store: Store, body: ToolStreamUpdate) {
  const threadId = String(body?.threadId ?? ''), turnId = String(body?.turnId ?? '');
  const callId = String(body?.callId ?? ''), tool = String(body?.tool ?? '');
  const phase: 'partial' | 'final' = body?.phase === 'final' ? 'final' : 'partial';
  if (!threadId || !turnId || !callId || !tool) throw new RuntimeApiError('validation_error', 'tool update requires threadId, turnId, callId, tool', 400);
  if (body?.output === undefined) throw new RuntimeApiError('validation_error', 'tool update requires output', 400);
  if (!store.getThread(threadId)) throw new RuntimeApiError('not_found', `thread ${threadId} not found`, 404);
  const turn = store.getTurn(turnId);
  if (!turn || turn.thread_id !== threadId) throw new RuntimeApiError('not_found', `turn ${turnId} not found on thread ${threadId}`, 404);
  if (turn.status !== 'running') throw new RuntimeApiError('turn_not_running', `turn ${turnId} is not running (${turn.status}) - streaming refused`, 409);
  const callItem = store.listItemsOfTurn(turnId).find((item) => item.kind === 'tool_call' && item.callId === callId);
  if (!callItem) throw new RuntimeApiError('not_found', `tool call ${callId} not found on turn ${turnId} - streaming refused`, 404);
  if (bareToolName(String(callItem.toolName ?? '')) !== bareToolName(tool)) {
    throw new RuntimeApiError('not_found', `tool call ${callId} belongs to ${String(callItem.toolName ?? '')}, not ${tool} - streaming refused`, 404);
  }
  return { threadId, turnId, callId, tool, phase };
}

export function toolUpdateFace(store: Store, bus: EventBus, body: ToolStreamUpdate): { item: TurnItem } {
  const { threadId, turnId, callId, tool, phase } = validateStreamTarget(store, body);
  if (phase !== 'final') {
    const count = (frameCounts.get(callId) ?? 0) + 1;
    if (count > MAX_FRAMES_PER_CALL) throw new RuntimeApiError('rate_limited', `tool stream frame cap exceeded (${MAX_FRAMES_PER_CALL}) for ${callId}`, 429);
    frameCounts.set(callId, count);
  } else {
    frameCounts.delete(callId);
  }
  const output = boundToolOutput(body.output);
  const isError = body.isError === true;
  const id = `item_stream_${callId}`;
  const now = isoNow();
  const status = phase === 'final' ? 'completed' : 'running';
  const existing = store.getItem(id);
  const item: TurnItem = existing
    ? { ...existing, status, ...(phase === 'final' ? { finishedAt: now } : {}), output, isError }
    : { id, turnId, threadId, role: 'tool', status, createdAt: now, ...(phase === 'final' ? { finishedAt: now } : {}), kind: 'tool_result', toolName: tool, callId, toolKind: 'tool_call', output, isError };
  if (existing) store.updateItem(id, item); else store.createItem(item);
  bus.emit(threadId, 'item_updated', { item }, { turnId, itemId: id });
  return { item };
}
