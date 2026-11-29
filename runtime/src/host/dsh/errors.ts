/**
 * DSH 插件桥错误族（批2-01 架-1/3；docs/module-contract-20261117.md §3.2 口径）。
 *
 * 静默丢弃会让插件「挂上了但功能静默缺失」，比加载失败危险得多（§3.2 原文
 * 理由）——所以桥上一切不支持面都**具名失败**（fail closed），不做近似。
 */

export type DshBridgeErrorCode =
  | 'bridge_bad_manifest'
  // 渠道声明契约（TICKET-DSH-WIRE-GAPS-20261128 缺口①；bridge_bad_manifest 同族
  // 具名拒装码：缺失/空=bridge_channel_missing、非注册渠道=bridge_channel_unknown）
  | 'bridge_channel_missing'
  | 'bridge_channel_unknown'
  | 'bridge_unsupported_patch'
  | 'bridge_unsupported_service'
  | 'bridge_unsupported_service_class'
  | 'bridge_unsupported_config'
  | 'bridge_unsupported_event'
  | 'bridge_bad_decl'
  // #165 S3 异步隔离：派生异步回调在调用结算/取消后仍可经 ALS 读到旧作用域
  // ——迟到的审批/提问/写入/进度入口核对存活调用失败时的具名拒绝码。
  | 'bridge_call_scope_closed'
  | 'bridge_plugin_failed';

export class DshBridgeError extends Error {
  constructor(
    readonly code: DshBridgeErrorCode,
    message: string,
  ) {
    super(`[${code}] ${message}`);
    this.name = 'DshBridgeError';
  }
}

/** 判错辅助（apply 抛错归因；非桥错误也归 bridge_plugin_failed）。 */
export function bridgeCodeOf(err: unknown): DshBridgeErrorCode | undefined {
  return err instanceof DshBridgeError ? err.code : undefined;
}
