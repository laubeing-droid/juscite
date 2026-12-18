/**
 * P13-W21：意图路由模型适配（按主审改口改用真实 ctx.modelText.complete）。
 *
 * 实核 runtime/src/delegate/pi-delegate.ts completeText：只接受具体模型标识、消息
 * 及生成选项；纯文本无工具、不读 ThreadStore/记忆、不建临时 thread。因此这里不传
 * toolPolicy / memoryPolicy 等虚构策略字段，仅传真实接口字段：
 *   { model, messages, signal, timeoutMs }
 * 10 分钟上限（600000 ms）与请求取消由调用方传入 signal / 超时参数控制；飞行闸由
 * 调用方在调用前经 ctx.connection.assertOutbound('pi-model-provider') 优先检查。
 * 来源：P13-W21 独立实现（见 PROVENANCE.md），未复制外部源码。
 */
export const INTENT_MODEL_TIMEOUT_MS = 600_000;
export const INTENT_MODEL_SYSTEM_PROMPT = '你是法律任务意图分类器，只输出严格 JSON。';

/**
 * @param {{
 *   modelText?: { complete?: (input: Record<string, unknown>) => Promise<{ text?: string } | string> },
 *   assertOutbound?: (domain: string) => void | Promise<void>,
 *   model?: string,
 *   requestHeaders?: Record<string, string>,
 *   signal?: AbortSignal,
 *   timeoutMs?: number,
 *   systemPrompt?: string
 * }} [options]
 * @returns {{ complete(prompt: string): Promise<string> }}
 */
export function createPiLlmClient({
  modelText,
  assertOutbound,
  model,
  requestHeaders, // 兼容原接口形状；modelText 直连不发送回环请求，保留供调用方对表。
  signal,
  timeoutMs = INTENT_MODEL_TIMEOUT_MS,
  systemPrompt,
} = {}) {
  return {
    async complete(prompt) {
      if (typeof model !== 'string' || model.trim() === '') throw new Error('未指定具体模型，保持自由对话');
      if (!modelText || typeof modelText.complete !== 'function') throw new Error('model_unavailable');
      if (typeof assertOutbound === 'function') await assertOutbound('pi-model-provider');
      signal?.throwIfAborted?.();
      const messages = [
        { role: 'system', content: systemPrompt || INTENT_MODEL_SYSTEM_PROMPT },
        { role: 'user', content: String(prompt ?? '') },
      ];
      const result = await modelText.complete({ model: model.trim(), messages, signal, timeoutMs });
      signal?.throwIfAborted?.();
      if (typeof result === 'string') return result;
      if (typeof result?.text === 'string') return result.text;
      return '';
    },
  };
}
