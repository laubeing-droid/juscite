import { Decimal } from 'decimal.js';

/**
 * Model input pricing for compress_context savings reporting
 * (B3-1 pinned translation plan §6: 节省额 = 被折叠 head 的 estimateItems ×
 * 服务的模型输入单价；无价目表则诚实 0 + message 注明，不编造).
 *
 * Only official DeepSeek list prices are encoded (same numbers the original
 * juscite-Kun版 adapters/model/deepseek-pricing.js used). Any other served
 * model (e.g. the zhipu coding-plan default) has NO price table here and the
 * caller must report 0 - never a guessed number.
 */
const TOKENS_PER_MILLION = 1_000_000;

const DEEPSEEK_INPUT_PRICE_PER_MILLION = {
  flash: { usd: 0.14, cny: 1 },
  pro: { usd: 0.435, cny: 3 },
} as const;

export type PricingTier = keyof typeof DEEPSEEK_INPUT_PRICE_PER_MILLION;

export function deepseekPricingTier(model: string): PricingTier | null {
  const normalized = (model ?? '').trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === 'deepseek-v4-pro' || normalized.endsWith('/deepseek-v4-pro')) return 'pro';
  if (
    normalized === 'deepseek-v4-flash' ||
    normalized === 'deepseek-v4-flash-vision-exp' ||
    normalized === 'deepseek-flash' ||
    normalized === 'deepseek-chat' ||
    normalized === 'deepseek-reasoner' ||
    normalized.endsWith('/deepseek-v4-flash') ||
    normalized.endsWith('/deepseek-v4-flash-vision-exp') ||
    normalized.endsWith('/deepseek-flash') ||
    normalized.endsWith('/deepseek-chat') ||
    normalized.endsWith('/deepseek-reasoner')
  ) {
    return 'flash';
  }
  return null;
}

export interface InputTokenCost {
  costUsd: number;
  costCny: number;
}

/** Cost of `inputTokens` at the model's list input (cache-miss) price.
 * Returns null when the served model has no price table (honest 0 upstream). */
export function estimateInputTokenCost(model: string, inputTokens: number): InputTokenCost | null {
  const tier = deepseekPricingTier(model);
  if (!tier || !Number.isFinite(inputTokens) || inputTokens <= 0) return null;
  const prices = DEEPSEEK_INPUT_PRICE_PER_MILLION[tier];
  return {
    costUsd: (inputTokens / TOKENS_PER_MILLION) * prices.usd,
    costCny: (inputTokens / TOKENS_PER_MILLION) * prices.cny,
  };
}

export interface PricingSnapshot {
  modelId: string;
  baseUrlKey: string;
  currency: string;
  inputPerMillion: string;
  outputPerMillion: string;
  cacheReadPerMillion?: string;
  unitTokens: number;
  source: string;
  version: string;
  effectiveAt: string;
}

const decimalRate = /^\d+(?:\.\d+)?$/;
const money = Decimal.clone({ precision: 48, rounding: Decimal.ROUND_HALF_UP });

function isPricingSnapshot(value: unknown): value is PricingSnapshot {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<PricingSnapshot>;
  try {
    const url = new URL(row.baseUrlKey ?? '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return false;
  } catch {
    return false;
  }
  return [row.modelId, row.baseUrlKey, row.source, row.version, row.effectiveAt].every(
    (field) => typeof field === 'string' && field.trim().length > 0,
  ) && typeof row.currency === 'string' && /^[A-Z]{3}$/.test(row.currency)
    && typeof row.unitTokens === 'number' && Number.isSafeInteger(row.unitTokens) && row.unitTokens > 0
    && [row.inputPerMillion, row.outputPerMillion].every((rate) => typeof rate === 'string' && decimalRate.test(rate))
    && (row.cacheReadPerMillion === undefined || (typeof row.cacheReadPerMillion === 'string' && decimalRate.test(row.cacheReadPerMillion)));
}

export function parsePricingSnapshot(raw: string | undefined): PricingSnapshot[] {
  if (!raw) return [];
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return []; }
  return (Array.isArray(value) ? value : [value]).filter(isPricingSnapshot).map(({
    modelId, baseUrlKey, currency, inputPerMillion, outputPerMillion, cacheReadPerMillion,
    unitTokens, source, version, effectiveAt,
  }) => ({
    modelId, baseUrlKey: baseUrlKey.trim().replace(/\/+$/, ''), currency, inputPerMillion, outputPerMillion,
    ...(cacheReadPerMillion !== undefined ? { cacheReadPerMillion } : {}),
    unitTokens, source, version, effectiveAt,
  }));
}

export function priceFor(modelId: string, baseUrl: string, prices: readonly PricingSnapshot[]): PricingSnapshot | undefined {
  const baseUrlKey = baseUrl.trim().replace(/\/+$/, '');
  const matches = prices.filter((row) => row.modelId === modelId && row.baseUrlKey === baseUrlKey);
  return matches.length === 1 ? matches[0] : undefined;
}

export type BillableTokens = { input: number; output: number; cacheRead: number; cacheWrite: number };

export function callCost(tokens: BillableTokens, price: PricingSnapshot): string | null {
  if ([tokens.input, tokens.output, tokens.cacheRead, tokens.cacheWrite].some((value) => !Number.isSafeInteger(value) || value < 0)
    || tokens.cacheWrite > 0 || (tokens.cacheRead > 0 && price.cacheReadPerMillion === undefined)) return null;
  return new money(tokens.input).mul(price.inputPerMillion)
    .plus(new money(tokens.output).mul(price.outputPerMillion))
    .plus(new money(tokens.cacheRead).mul(price.cacheReadPerMillion ?? 0))
    .div(price.unitTokens).toFixed(8);
}

type CostEvent = {
  usageKnown?: boolean;
  usagePartial?: boolean;
  cost?: number | null;
  estimatedCost?: { currency: string; amount: string } | null;
  pricingSnapshot?: PricingSnapshot | null;
  providerCostUsd?: number | null;
  usage?: { costUsd?: number | null };
};

export function rollupUsageCosts(events: readonly CostEvent[]) {
  const amountByCurrency = new Map<string, Decimal>();
  const sources = new Map<string, { currency: string; source: string; version: string }>();
  let knownCount = 0;
  let unknownCount = 0;
  let partialCount = 0;
  let unreportedCount = 0;
  let legacyReportedCount = 0;
  let legacyReportedUsd = new money(0);
  let providerReportedCount = 0;
  let providerReportedUsd = new money(0);
  for (const row of events) {
    if (row.usageKnown === false) unreportedCount += 1;
    if (row.usagePartial === true) partialCount += 1;
    const cost = row.estimatedCost;
    if (row.usageKnown === true && row.usagePartial !== true && cost
      && /^[A-Z]{3}$/.test(cost.currency) && decimalRate.test(cost.amount)) {
      amountByCurrency.set(cost.currency, (amountByCurrency.get(cost.currency) ?? new money(0)).plus(cost.amount));
      knownCount += 1;
      if (row.pricingSnapshot) {
        const { currency, source, version } = row.pricingSnapshot;
        sources.set(JSON.stringify([currency, source, version]), { currency, source, version });
      }
    } else {
      unknownCount += 1;
    }
    if (typeof row.providerCostUsd === 'number' && Number.isFinite(row.providerCostUsd) && row.providerCostUsd >= 0) {
      providerReportedUsd = providerReportedUsd.plus(row.providerCostUsd);
      providerReportedCount += 1;
    }
    if (row.usageKnown === undefined && row.estimatedCost === undefined) {
      const legacyNumbers = [row.cost, row.usage?.costUsd].filter((value) => value != null);
      const legacy = legacyNumbers[0];
      if (typeof legacy === 'number' && Number.isFinite(legacy) && legacy > 0 && legacyNumbers.every((value) => value === legacy)) {
        legacyReportedUsd = legacyReportedUsd.plus(legacy);
        legacyReportedCount += 1;
      }
    }
  }
  const costs = [...amountByCurrency].sort(([left], [right]) => left.localeCompare(right))
    .map(([currency, amount]) => ({ currency, amount: amount.toFixed(8) }));
  return {
    knownCount,
    unknownCount,
    partialCount,
    unreportedCount,
    costs,
    cost: amountByCurrency.get('USD')?.toNumber() ?? null,
    priceSource: [...sources.values()],
    legacyReportedCount,
    legacyReportedUsd: legacyReportedCount ? legacyReportedUsd.toFixed(8) : null,
    providerReportedCount,
    providerReportedUsd: providerReportedCount ? providerReportedUsd.toFixed(8) : null,
  };
}
