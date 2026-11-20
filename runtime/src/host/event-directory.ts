/**
 * 架-2 事件面目录治理（批2-01；不变量 I-2 收紧不放宽）。
 *
 * DSH 侧对照（docs/internal/research/2026-11-19-DSH-compat-and-absorb/
 * notes-plugin-spec.md §6）：DSH 用 gen-cordis-catalog 生成事件目录，事件声明
 * 带 `@mode` 标签，派发五模式（emit/waterfall/parallel/serial/bail）是事件公共
 * 合同，目录对声明与派发点做机检。Juscite 的对应物：32 个既有 kind（contract/
 * types.ts EventKind 联合，类型层白名单不变）升级为**目录式登记**——每个 kind
 * 一条目录项（@mode 标签 + 派发模式 + 生产者 + 说明），运行时可枚举、可机检。
 *
 * 插件可订阅不可私造（本票范围句）：
 *   - 订阅/发射的 kind 必须在目录内——目录外即具名失败（fail closed），
 *     契约层不提供「声明新 kind」的 API（连内部口子都不留，module-contract §5）；
 *   - 类型层 EventKind 联合仍是第一道白名单（I-2 原样），目录是运行时第二道
 *     （DSH shim 的 ctx.on / ctx.emit 走这里机检）。
 *
 * 派发模式：DSH 有五模式；本仓 EventBus 只有 emit（单写者、逐线程 seq、SSE
 * 重放）。目录如实登记 dispatch:'emit'——waterfall/serial 等模式是 DSH shim
 * 局部机制（见 host/dsh/），不是 bus 面，不入目录（不虚报）。
 */
import type { EventKind } from '../contract/types.js';

export interface EventDirectoryEntry {
  kind: EventKind;
  /** @mode 合同标签。本仓全部 kind 经 EventBus.emit 派发 → '@emit'。 */
  mode: '@emit';
  /** 派发模式（DSH 五模式口径的如实登记；本仓只有 emit 一种）。 */
  dispatch: 'emit';
  /** 生产者（发射子系统，目录可读性用）。 */
  producers: string;
  description: string;
}

/** 32 kind 目录（EventKind 联合逐一登记；新增 kind 必须先改 contract/types.ts
 * 联合再补目录项——两处不一致由 probe-b2-dsh-plugin-host 断言兜底）。 */
export const EVENT_DIRECTORY: readonly EventDirectoryEntry[] = [
  // P0（contract/types.ts:107-123 顺序）
  { kind: 'turn_started', mode: '@emit', dispatch: 'emit', producers: 'TurnManager/delegate', description: '回合开始' },
  { kind: 'turn_completed', mode: '@emit', dispatch: 'emit', producers: 'TurnManager/delegate', description: '回合完成' },
  { kind: 'turn_failed', mode: '@emit', dispatch: 'emit', producers: 'TurnManager/delegate', description: '回合失败' },
  { kind: 'turn_aborted', mode: '@emit', dispatch: 'emit', producers: 'TurnManager/serve-entry recovery', description: '回合中止（含中断与崩溃恢复收敛）' },
  { kind: 'turn_steered', mode: '@emit', dispatch: 'emit', producers: 'TurnManager', description: '回合被转向' },
  { kind: 'item_created', mode: '@emit', dispatch: 'emit', producers: 'store 写路径（turn items）', description: '回合条目创建' },
  { kind: 'item_updated', mode: '@emit', dispatch: 'emit', producers: 'store 写路径', description: '回合条目更新' },
  { kind: 'item_completed', mode: '@emit', dispatch: 'emit', producers: 'store 写路径', description: '回合条目完成' },
  { kind: 'assistant_text_delta', mode: '@emit', dispatch: 'emit', producers: 'delegate 流式', description: '助手文本增量' },
  { kind: 'assistant_reasoning_delta', mode: '@emit', dispatch: 'emit', producers: 'delegate 流式', description: '助手推理增量' },
  { kind: 'tool_call_started', mode: '@emit', dispatch: 'emit', producers: 'delegate/tool-stream', description: '工具调用开始' },
  { kind: 'tool_call_finished', mode: '@emit', dispatch: 'emit', producers: 'delegate/tool-stream', description: '工具调用结束' },
  { kind: 'approval_requested', mode: '@emit', dispatch: 'emit', producers: 'ApprovalGate/askToolApproval', description: '审批挂起（I-3 parking 卡片）' },
  { kind: 'approval_resolved', mode: '@emit', dispatch: 'emit', producers: 'ApprovalGate.finalize', description: '审批裁决/过期（SSE 重放真相）' },
  { kind: 'usage', mode: '@emit', dispatch: 'emit', producers: 'delegate', description: '用量帧' },
  { kind: 'error', mode: '@emit', dispatch: 'emit', producers: 'TurnManager/delegate', description: '错误帧' },
  { kind: 'heartbeat', mode: '@emit', dispatch: 'emit', producers: 'EventBus.heartbeatFrame', description: '心跳帧（watermark 保位）' },
  // P1（contract/types.ts:125-139 顺序）
  { kind: 'thread_created', mode: '@emit', dispatch: 'emit', producers: 'store/routes', description: '线程创建' },
  { kind: 'thread_updated', mode: '@emit', dispatch: 'emit', producers: 'store/routes', description: '线程更新' },
  { kind: 'user_input_requested', mode: '@emit', dispatch: 'emit', producers: 'user-input-gate.askUserInput', description: 'A7 追问挂起' },
  { kind: 'user_input_resolved', mode: '@emit', dispatch: 'emit', producers: 'user-input-gate', description: 'A7 追问裁决' },
  { kind: 'tool_call_ready', mode: '@emit', dispatch: 'emit', producers: 'delegate/tool-stream', description: '工具调用就绪' },
  { kind: 'compaction_started', mode: '@emit', dispatch: 'emit', producers: 'thread-ops/delegate', description: '压缩开始' },
  { kind: 'compaction_completed', mode: '@emit', dispatch: 'emit', producers: 'thread-ops/delegate', description: '压缩完成' },
  { kind: 'goal_updated', mode: '@emit', dispatch: 'emit', producers: 'gui-tools/GoalToolContext', description: '目标更新' },
  { kind: 'goal_cleared', mode: '@emit', dispatch: 'emit', producers: 'gui-tools/GoalToolContext', description: '目标清除' },
  { kind: 'todos_updated', mode: '@emit', dispatch: 'emit', producers: 'gui-tools/TodoToolContext', description: '待办更新' },
  { kind: 'todos_cleared', mode: '@emit', dispatch: 'emit', producers: 'gui-tools/TodoToolContext', description: '待办清除' },
  { kind: 'tool_catalog_changed', mode: '@emit', dispatch: 'emit', producers: 'ToolCatalogMonitor', description: '工具目录指纹变更' },
  { kind: 'tool_storm_suppressed', mode: '@emit', dispatch: 'emit', producers: 'guardrails', description: '工具风暴抑制' },
  { kind: 'tool_result_upload_wait', mode: '@emit', dispatch: 'emit', producers: 'tool-stream', description: '工具结果上传等待' },
  { kind: 'pipeline_stage', mode: '@emit', dispatch: 'emit', producers: '长任务模块（redaction 等）', description: '流水线阶段进度' },
];

/** 目录 kind 集合（运行时白名单；与 EventKind 联合一致）。 */
export const EVENT_DIRECTORY_KINDS: ReadonlySet<string> = new Set(EVENT_DIRECTORY.map((e) => e.kind));

/** 目录快照（探针/观测面用）。 */
export function eventDirectorySnapshot(): EventDirectoryEntry[] {
  return EVENT_DIRECTORY.map((e) => ({ ...e }));
}

/** 目录外 kind 具名失败（fail closed；调用方 = DSH shim ctx.on 与负向探针）。 */
export function assertDirectoryKind(kind: string, action: 'subscribe' | 'emit'): void {
  if (typeof kind !== 'string' || !EVENT_DIRECTORY_KINDS.has(kind)) {
    throw new Error(
      `[bridge_unsupported_event] cannot ${action} event ${JSON.stringify(kind)} - not in the 32-kind event directory (I-2: plugins may subscribe to directory kinds only, never invent kinds)`,
    );
  }
}
