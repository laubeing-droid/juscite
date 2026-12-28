/**
 * Usage ledger grouping helpers, compaction intent parser, and shared route utilities.
 */
import type { RuntimeEvent } from '../contract/types.js';
import { RuntimeApiError } from '../contract/types.js';
import type { Store } from '../store/db.js';
import { rollupUsageCosts } from './model-pricing.js';

export function stub501(what: string): () => never {
  return () => {
    throw { code: 'not_implemented', message: `${what}: implemented in a later build (named stub, spec §2/decision #9)` } as any;
  };
}

export function genericThreadOf(store: Store, id: string) {
  const thread = store.getThread(id);
  if (thread && thread.scope === 'document') {
    throw new RuntimeApiError('forbidden', 'document_thread_isolated: 文书专属会话只经文书文档入口访问，通用会话 HTTP 面不读取也不写入', 403);
  }
  return thread;
}

export function costRollup(events: readonly RuntimeEvent[]) {
  return rollupUsageCosts(events as unknown as Parameters<typeof rollupUsageCosts>[0]);
}

export function splitUsage(rows: RuntimeEvent[], key: (event: RuntimeEvent) => string) {
  const groups = new Map<string, RuntimeEvent[]>();
  for (const row of rows) {
    const group = key(row);
    const bucket = groups.get(group);
    if (bucket) bucket.push(row);
    else groups.set(group, [row]);
  }
  return groups;
}

export function usageBucket(rows: RuntimeEvent[], threadId: string) {
  let input = 0, output = 0, reasoning = 0, cached = 0, uncached = 0;
  for (const row of rows) {
    const t = (row as RuntimeEvent & { tokens?: {
      input?: number | null; output?: number | null; reasoning?: number | null;
      cache?: { read?: number | null; write?: number | null };
    } }).tokens;
    input += t?.input ?? 0;
    output += t?.output ?? 0;
    reasoning += t?.reasoning ?? 0;
    cached += t?.cache?.read ?? 0;
    uncached += t?.cache?.write ?? 0;
  }
  const cost = costRollup(rows);
  const cny = cost.costs.find((row) => row.currency === 'CNY');
  return {
    thread_id: threadId,
    input_tokens: input,
    output_tokens: output,
    reasoning_tokens: reasoning,
    cached_tokens: cached,
    cache_miss_tokens: uncached,
    total_tokens: input + output + cached + uncached,
    cost_usd: cost.cost,
    cost_cny: cny ? Number(cny.amount) : null,
    cache_savings_usd: 0,
    cache_savings_cny: null,
    token_economy_savings_tokens: 0,
    token_economy_savings_usd: 0,
    token_economy_savings_cny: null,
    turns: new Set(rows.map((row) => row.turnId ?? `${row.threadId}:${row.seq}`)).size,
    modelCalls: rows.length,
    thread_count: new Set(rows.map((row) => row.threadId)).size,
    cache_hit_rate: cached + uncached > 0 ? cached / (cached + uncached) : null,
    ...cost,
  };
}

export function buildDefaultUsage(ledger: RuntimeEvent[]) {
  const sum = (rows: RuntimeEvent[]) => {
    const bucket = usageBucket(rows, '');
    return {
      inputTokens: bucket.input_tokens,
      outputTokens: bucket.output_tokens,
      reasoningTokens: bucket.reasoning_tokens,
      cacheReadTokens: bucket.cached_tokens,
      cacheWriteTokens: bucket.cache_miss_tokens,
      turns: bucket.turns,
      modelCalls: bucket.modelCalls,
      ...costRollup(rows),
    };
  };
  const byThread = splitUsage(ledger, (row) => row.threadId);
  return {
    threads: [...byThread].map(([rowThreadId, rows]) => ({ threadId: rowThreadId, ...sum(rows) })),
    total: sum(ledger),
  };
}

function parseUsageDate(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new RuntimeApiError('validation_error', 'usage dates must be YYYY-MM-DD', 400);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new RuntimeApiError('validation_error', 'invalid usage date', 400);
  }
  return date.getTime();
}

export function buildDatedUsageGrouping(rows: RuntimeEvent[], kind: 'day' | 'model', query: URLSearchParams) {
  const from = query.get('from') ?? '';
  const to = query.get('to') ?? '';
  const timezone = query.get('timezone') ?? 'UTC';
  const days = from && to ? (parseUsageDate(to) - parseUsageDate(from)) / 86_400_000 + 1 : 0;
  if (days < 0 || (from && to && from > to)) throw new RuntimeApiError('validation_error', 'usage date range is reversed', 400);
  if (from && !to) parseUsageDate(from);
  if (to && !from) parseUsageDate(to);
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch {
    throw new RuntimeApiError('validation_error', 'unsupported usage timezone', 400);
  }
  const dateOf = (row: RuntimeEvent) => {
    const date = new Date(row.timestamp);
    return Number.isFinite(date.getTime()) ? formatter.format(date) : '';
  };
  const filtered = rows.filter((row) => {
    const date = dateOf(row);
    return date && (!from || date >= from) && (!to || date <= to);
  });
  const byDay = splitUsage(filtered, dateOf);
  const dates = days > 0 && days <= 366
    ? Array.from({ length: days }, (_, index) => new Date(parseUsageDate(from) + index * 86_400_000).toISOString().slice(0, 10))
    : [...byDay.keys()].sort();
  const dayBuckets = dates.map((date) => ({ date, ...usageBucket(byDay.get(date) ?? [], '') }));
  const totals = { ...usageBucket(filtered, ''), days: days || dayBuckets.length, active_days: byDay.size };
  const range = { from: from || dayBuckets[0]?.date || '', to: to || dayBuckets.at(-1)?.date || '', timezone };
  if (kind === 'day') return { group_by: kind, ...range, buckets: dayBuckets, totals };
  const buckets = [...splitUsage(filtered, (row) => (row as RuntimeEvent & { model?: string }).model ?? 'unknown')]
    .map(([model, events]) => ({ model, ...usageBucket(events, '') }));
  const slots = [...splitUsage(filtered, (row) => String((row as RuntimeEvent & { slotIndex?: number | null }).slotIndex ?? 'unknown'))]
    .map(([slot, events]) => ({ slotIndex: slot === 'unknown' ? null : Number(slot), ...usageBucket(events, '') }))
    .sort((left, right) => (left.slotIndex ?? Infinity) - (right.slotIndex ?? Infinity));
  return { group_by: kind, ...range, buckets, slots, days: dayBuckets, totals };
}

export function compactionIntent(body: { mode?: unknown; keep_recent?: unknown; keepRecent?: unknown } | undefined) {
  const mode = body?.mode === undefined ? 'normal' : body.mode;
  if (mode !== 'normal' && mode !== 'aggressive' && mode !== 'force') {
    throw new RuntimeApiError('validation_error', 'unsupported compaction mode', 400);
  }
  const raw = body?.keep_recent !== undefined ? body.keep_recent : body?.keepRecent;
  if (raw !== undefined && (typeof raw !== 'number' || !Number.isFinite(raw))) {
    throw new RuntimeApiError('validation_error', 'keep_recent must be a finite number', 400);
  }
  const keepRecent = raw === undefined
    ? mode === 'force' ? 1 : mode === 'aggressive' ? 2 : 4
    : Math.max(1, Math.min(20, Math.floor(raw)));
  return { keepRecent, mode };
}
