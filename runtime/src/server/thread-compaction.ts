/**
 * Thread compaction primitive and CJK-aware token estimation (split from server/thread-ops.ts).
 */
import { createHash, randomUUID } from 'node:crypto';
import type { EventBus } from './events.js';
import type { Store } from '../store/db.js';
import { RuntimeApiError, type CompactResponse, type TurnItem } from '../contract/types.js';

export type CompactionSummarizer = (
  head: TurnItem[],
  signal?: AbortSignal,
) => Promise<{ summary: string; usage?: { input: number; output: number } }>;

const COMPACT_KEEP_RECENT = 4;
const PINNED_CONSTRAINTS = ['user: preserve recent turns'];
const nowIso = () => new Date().toISOString();
const notFound = (what: string) => new RuntimeApiError('not_found', `${what} not found`, 404);
const bad = (message: string) => new RuntimeApiError('validation_error', message, 400);

interface CompactOptions {
  reason?: string;
  budgetTokens?: number;
  explicitKeepRecent?: number;
}

function parseCompactOptions(request: { reason?: unknown; budgetTokens?: unknown; keepRecent?: unknown }): CompactOptions {
  let reason: string | undefined;
  if (request.reason !== undefined) {
    if (typeof request.reason !== 'string') throw bad('compact reason must be a string');
    reason = request.reason.trim() || undefined;
  }
  let budgetTokens: number | undefined;
  if (request.budgetTokens !== undefined) {
    if (typeof request.budgetTokens !== 'number' || !Number.isInteger(request.budgetTokens) || request.budgetTokens <= 0) {
      throw bad('compact budgetTokens must be a positive integer');
    }
    budgetTokens = request.budgetTokens;
  }
  let explicitKeepRecent: number | undefined;
  if (request.keepRecent !== undefined) {
    if (typeof request.keepRecent !== 'number' || !Number.isInteger(request.keepRecent) || request.keepRecent < 1 || request.keepRecent > 20) {
      throw bad('compact keepRecent must be an integer between 1 and 20');
    }
    explicitKeepRecent = request.keepRecent;
  }
  return { reason, budgetTokens, explicitKeepRecent };
}

function selectCompactWindow(store: Store, threadId: string, explicitKeepRecent?: number) {
  const committedTurns = store.listTurnsOfThread(threadId).filter((t) => t.status !== 'queued' && t.status !== 'running');
  const turnId = committedTurns.at(-1)?.id ?? `turn_${randomUUID()}`;
  const committedItemsAll: TurnItem[] = [];
  for (const t of committedTurns) committedItemsAll.push(...store.listItemsOfTurn(t.id));
  let lastCompaction: TurnItem | undefined;
  for (let i = committedItemsAll.length - 1; i >= 0; i -= 1) {
    if (committedItemsAll[i]!.kind === 'compaction') { lastCompaction = committedItemsAll[i]!; break; }
  }
  const alreadyCovered = new Set<string>(
    lastCompaction ? (((lastCompaction as unknown as Record<string, unknown>).sourceItemIds as string[] | undefined) ?? []) : [],
  );
  const committedTurnIds = new Set(committedTurns.map((t) => t.id));
  const history = store
    .listItemsOfThread(threadId)
    .filter((item) => item.kind !== 'compaction' && item.kind !== 'error' && committedTurnIds.has(item.turnId) && !alreadyCovered.has(item.id));
  const keepRecent = explicitKeepRecent !== undefined
    ? Math.min(explicitKeepRecent, history.length)
    : history.length <= 1 ? history.length : Math.min(COMPACT_KEEP_RECENT, history.length - 1);
  if (history.length === 0 || history.length - keepRecent <= 0) return { committedTurns, turnId, history, head: [] as TurnItem[], tail: [] as TurnItem[] };
  const headByItems = keepRecent === 0 ? history : history.slice(0, history.length - keepRecent);
  const boundaryTurnIds = new Set((keepRecent === 0 ? history : history.slice(history.length - keepRecent)).map((i) => i.turnId));
  return {
    committedTurns,
    turnId,
    history,
    head: headByItems.filter((item) => !boundaryTurnIds.has(item.turnId)),
    tail: history.filter((item) => boundaryTurnIds.has(item.turnId)),
  };
}

async function resolveCompactSummary(
  input: { history: TurnItem[]; head: TurnItem[]; tail: TurnItem[]; reason?: string; budgetTokens?: number },
  summarizer?: CompactionSummarizer,
  signal?: AbortSignal,
): Promise<{ summaryBase: string; summarySource: CompactResponse['summarySource'] }> {
  if (!summarizer) return { summaryBase: buildCompactionSummary(input), summarySource: 'local-digest' };
  try {
    const summarized = await summarizer(input.head, signal);
    if (summarized?.summary?.trim()) return { summaryBase: summarized.summary.trim(), summarySource: 'pi-stream' };
    process.stderr.write('[juscite] thread-ops: compaction summarizer returned empty summary (local digest fallback)\n');
  } catch (err) {
    process.stderr.write(`[juscite] thread-ops: compaction summarizer failed (local digest fallback; last valid view kept): ${String((err as Error)?.message ?? err)}\n`);
  }
  return { summaryBase: buildCompactionSummary(input), summarySource: 'local-digest' };
}

export async function compactThread(
  store: Store,
  bus: EventBus,
  threadId: string,
  request: { reason?: unknown; budgetTokens?: unknown; keepRecent?: unknown; summarizer?: CompactionSummarizer; signal?: AbortSignal },
): Promise<CompactResponse> {
  if (!store.getThread(threadId)) throw notFound(`thread ${threadId}`);
  const { reason, budgetTokens, explicitKeepRecent } = parseCompactOptions(request);
  const { committedTurns, turnId, history, head, tail } = selectCompactWindow(store, threadId, explicitKeepRecent);
  if (head.length === 0) {
    const noop: CompactResponse = { threadId, replacedTokens: 0, summary: 'no compaction needed', pinnedConstraints: PINNED_CONSTRAINTS, summarySource: 'local-digest' };
    bus.emit(threadId, 'compaction_completed', { ...noop });
    return noop;
  }
  bus.emit(threadId, 'compaction_started', {});
  const replacedTokens = estimateItems(head);
  const sourceDigest = computeShortHash(stableStringify(head.map(compactionDigestShape)));
  const digestMarker = `<juscite:tool_digest sha256="${sourceDigest.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`;
  const { summaryBase, summarySource } = await resolveCompactSummary({ history, head, tail, reason, budgetTokens }, request.summarizer, request.signal);
  const summary = `${summaryBase.trim()}\n\nCompaction digest marker: ${digestMarker}`;
  const sourceItemIds = head.map((i) => i.id);
  const item: TurnItem & Record<string, unknown> = {
    id: `compaction_${turnId}_${Date.now()}`, turnId, threadId, role: 'system', status: 'completed',
    createdAt: nowIso(), finishedAt: nowIso(), kind: 'compaction', summary, replacedTokens,
    pinnedConstraints: PINNED_CONSTRAINTS, sourceDigest, digestMarker, sourceItemIds,
    coveredTurnIds: [...new Set(head.map((i) => i.turnId))], summarySource,
  };
  if (committedTurns.length > 0) {
    store.createItem(item as TurnItem);
    bus.emit(threadId, 'item_created', { item }, { itemId: item.id });
  }
  const response: CompactResponse = { threadId, replacedTokens, summary, pinnedConstraints: PINNED_CONSTRAINTS, sourceDigest, digestMarker, sourceItemIds, summarySource };
  bus.emit(threadId, 'compaction_completed', { ...response });
  return response;
}

export function estimateTextTokens(text: string, charsPerToken = 4): number {
  if (!text) return 0;
  let cjk = 0, other = 0;
  for (const cp of text) {
    if (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u.test(cp)) cjk += 1;
    else other += cp.length;
  }
  return cjk + Math.ceil(other / charsPerToken);
}

export function itemText(item: TurnItem): string {
  switch (item.kind) {
    case 'user_message':
    case 'assistant_text':
    case 'assistant_reasoning':
      return item.text ?? '';
    case 'tool_call':
      return `${item.toolName ?? ''} ${JSON.stringify(item.arguments ?? {})}`;
    case 'tool_result':
      return typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? '');
    case 'compaction':
      return item.summary ?? '';
    default:
      return item.message ?? item.summary ?? '';
  }
}

export function estimateItems(items: TurnItem[]): number {
  return items.reduce((sum, item) => sum + Math.max(1, estimateTextTokens(itemText(item))), 0);
}

function computeShortHash(content: string, length = 16): string {
  return createHash('sha256').update(content).digest('hex').slice(0, Math.max(1, length));
}

function compactionDigestShape(item: TurnItem): Record<string, unknown> {
  switch (item.kind) {
    case 'user_message':
    case 'assistant_text':
    case 'assistant_reasoning':
      return { kind: item.kind, text: item.text };
    case 'tool_call':
      return { kind: item.kind, callId: item.callId, toolName: item.toolName, arguments: stableShape(item.arguments), summary: item.summary };
    case 'tool_result':
      return { kind: item.kind, callId: item.callId, toolName: item.toolName, output: stableShape(item.output), isError: item.isError };
    default:
      return { kind: item.kind, id: item.id, status: item.status };
  }
}

function stableShape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableShape);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) out[key] = stableShape((value as Record<string, unknown>)[key]);
  return out;
}

const stableStringify = (value: unknown): string => JSON.stringify(stableShape(value));

function clipText(text: string, max = 360): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  return compact.length <= max ? compact : `${compact.slice(0, Math.max(0, max - 3)).trim()}...`;
}

function summarizeLine(item: TurnItem): string {
  switch (item.kind) {
    case 'user_message': return `- User: ${clipText(item.text ?? '')}`;
    case 'assistant_text': return `- Assistant: ${clipText(item.text ?? '')}`;
    case 'assistant_reasoning': return '';
    case 'tool_call': return `- Tool call ${item.toolName ?? ''}: ${clipText(item.summary || JSON.stringify(item.arguments ?? {}))}`;
    case 'tool_result': return `- Tool result ${item.toolName ?? ''}${item.isError ? ' error' : ''}: ${clipText(typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? ''))}`;
    default: return '';
  }
}

function buildCompactionSummary(input: { history: TurnItem[]; head: TurnItem[]; tail: TurnItem[]; reason?: string; budgetTokens?: number }): string {
  const lines: string[] = [];
  if (input.reason) lines.push(`Reason: ${input.reason}`);
  if (input.budgetTokens !== undefined) lines.push(`Budget: ${input.budgetTokens} tokens`);
  lines.push('Pinned constraints (preserved across compaction):', ...PINNED_CONSTRAINTS.map((p) => `- ${p}`));
  const durableUserRequests = input.head.filter((item) => item.kind === 'user_message' && (item.text ?? '').trim());
  if (durableUserRequests.length > 0) {
    lines.push('Durable user requests (newest first; preserve as authoritative):', ...[...durableUserRequests].reverse().map((i) => `- ${clipText(i.text ?? '', 6_000)}`), '');
  }
  lines.push('', `Summarized ${input.history.length} item(s); ${input.tail.length} recent item(s) are also kept verbatim for the current request.`, 'Conversation and work summary:');
  const summaryLines = input.history.map(summarizeLine).filter((line) => line.length > 0);
  lines.push(...(summaryLines.length === 0 ? ['- No user-visible content before compaction.'] : summaryLines));
  return lines.join('\n');
}
