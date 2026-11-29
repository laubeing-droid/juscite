/**
 * compress_context - model-facing executor (B3-4, follows the B3-1 pinned
 * translation plan §1-§7, docs/improvement-log.md「B3 方案先行」).
 *
 *   keep_recent (default 4, clamp 1..20) / mode (normal|aggressive|force,
 *   mode->keep_recent 4/2/1, explicit keep_recent wins) -> POST
 *   /v1/runtime/compress-context (internal; the renderer never calls it).
 *
 * #165 S4.2 ⑪：运行时路由共用同一应用压缩原语（compactThread：完整已提交回
 * 合边界切前缀 + compaction item + started/completed 事件 + 同一 Pi 供应商流
 * 真实摘要请求；忙时只记意图立即回 scheduled——本回合不等待自身 idle）。旧
 * kernel session.summarize / kernel_folded 随旧核清退（§6.1 行3）。
 *
 * Output keeps the original Kun snake_case shape field by field:
 *   {replaced_tokens, estimated_cost_savings_usd, estimated_cost_savings_cny,
 *    mode_used, items_compacted, message}（忙时另带 scheduled:true）。
 */
import { runtimeFetch } from './runtime-face.js';
import { ToolError } from './tool-result.js';

export const COMPRESS_CONTEXT_TOOL_NAME = 'compress_context';

export const COMPRESS_MODE_KEEP_RECENT: Record<'normal' | 'aggressive' | 'force', number> = {
  normal: 4,
  aggressive: 2,
  force: 1,
};

export function resolveCompressKeepRecent(raw: unknown): number {
  const numeric = typeof raw === 'number' ? raw : Number.NaN;
  const value = Number.isFinite(numeric) ? Math.floor(numeric) : 4;
  return Math.max(1, Math.min(20, value));
}

export function normalizeCompressMode(raw: unknown): 'normal' | 'aggressive' | 'force' {
  return raw === 'aggressive' || raw === 'force' || raw === 'normal' ? raw : 'normal';
}

/** Keep_recent precedence: explicit argument > mode mapping (plan §2). */
export function effectiveKeepRecent(args: Record<string, unknown>): { mode: 'normal' | 'aggressive' | 'force'; keepRecent: number } {
  const mode = normalizeCompressMode(args.mode);
  const explicit = typeof args.keep_recent === 'number' && Number.isFinite(args.keep_recent) ? resolveCompressKeepRecent(args.keep_recent) : undefined;
  return { mode, keepRecent: explicit ?? COMPRESS_MODE_KEEP_RECENT[mode] };
}

export async function compressContextTool(
  args: Record<string, unknown>,
  ctx: { threadId: string },
): Promise<Record<string, unknown>> {
  const { mode, keepRecent } = effectiveKeepRecent(args);
  const res = await runtimeFetch('/v1/runtime/compress-context', {
    method: 'POST',
    body: { threadId: ctx.threadId, keep_recent: keepRecent, mode },
    timeoutMs: 180_000,
  });
  if (res.status !== 200 || !res.body || typeof res.body.replaced_tokens !== 'number') {
    throw new ToolError(`compress_context failed (${res.status}: ${res.body?.message ?? res.body?.error ?? 'no message'})`);
  }
  return res.body as Record<string, unknown>;
}
