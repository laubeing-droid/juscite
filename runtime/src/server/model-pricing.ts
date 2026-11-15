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
