/**
 * C2 宿主调用门（ROADMAP 线C C2，v2 port-plan §5.2.3 路径 A）——审批门 parking
 * 范式的第三实例（A6 approval-gate.ts / A7 user-input-gate.ts 同构）。
 *
 * 六能力（host.tray / host.notification / host.print-pdf / host.keychain /
 * host.updater / host.file-dialog）executor:'host'：执行体在壳进程（Electron
 * 原语，落点 shell-source/），runtime 只做「park 一次宿主调用 → 下行信号 →
 * 壳裁决 → 唤醒」的往返，不重造执行逻辑。
 *
 * 与审批门逐项同构（v2 §5.2.3「parking 不新增机制」的证据链）：
 *   - park：ask() 挂起一个 promise + TTL 定时器（超时 = 具名错误收敛
 *     fail-closed，不挂死调用方，也不静默假成功——v2「超时/拒绝语义照抄审批门」）；
 *   - 下行信号：**复用既有 P1 事件 `tool_call_ready`**（v2 钦定，不新增 SSE
 *     kind，不变量 I-2/R1）。fields 贴 ToolCallReadyEvent wire 形状
 *     {toolName, callId, readyCount}——渲染层按形取帧（toolReadyFromEvent 读
 *     callId/toolName），payload 分歧的帧会被壳丢弃（contract types.ts Wire
 *     contract 注记），故不添加额外字段；readyCount = 本线程累计 ready 的宿主
 *     调用数（门自持计数，真实口径，不伪造 turn 工具表数据）。
 *   - 裁决：decide() 唤醒被 park 的调用。裁决结果经 HTTP 响应直达裁决方，
 *     门内**不再 emit 第二个 kind**、不造伪 item——turn 侧结果收敛走既有
 *     tool_result 面（item_created / tool_call_finished / tool-updates），
 *     归 B1 工具接线批，本批不触碰（I-3：审批门 parking 范式不动，本门只是
 *     同范式实例，不是第二套裁决路由）。
 *   - 退役收敛：expireTurn() 照审批门（turn 结束/中断时把仍 pending 的宿主
 *     调用收敛为 expired）。B1 工具接线时由 turn 生命周期调用，本批提供 API。
 *
 * 已裁决条目保留（重裁决命中 409 conflict 而非新 404，审批门同款语义），
 * 有界 FIFO（256）防生命周期增长。
 */
import type { EventKind } from '../contract/types.js';
import { RuntimeApiError } from '../contract/types.js';

export type HostCallStatus = 'pending' | 'ok' | 'error' | 'expired';

export interface HostCallEntry {
  /** Wire id：`host_call_{seq}`（每调用全新，防 (turn, capability) 重试碰撞）。 */
  id: string;
  threadId: string;
  /** turn 触发面携带；ui 触发面（壳本地路径）可缺省。 */
  turnId?: string;
  /** 六能力 id，如 host.print-pdf（登记表 v2 §5.2.2）。 */
  capabilityId: string;
  /** executor:'host' 时的 Electron 原语名（审计与策略用）。 */
  primitive?: string;
  summary: string;
  payload?: unknown;
  status: HostCallStatus;
  output?: unknown;
  isError?: boolean;
  createdAt: string;
  decidedAt?: string;
}

/** 被 park 的 ask 的收敛结果：放行 = {ok:true, output}；拒绝/超时 = 具名
 * {ok:false, isError:true, status:'error'|'expired'}（fail-closed，不挂死）。 */
export interface HostCallOutcome {
  ok: boolean;
  status: HostCallStatus;
  output?: unknown;
  isError?: boolean;
}

interface PendingRecord {
  entry: HostCallEntry;
  resolve: (outcome: HostCallOutcome) => void;
  timer?: NodeJS.Timeout;
}

/** 下行信号发射面（模块注入的窄 events 服务 / 探针 stub 同形）。kind 固定
 * 'tool_call_ready'——I-2：32 kind 零新增，门没有声明其他 kind 的口子。 */
export type HostCallEmit = (
  threadId: string,
  kind: 'tool_call_ready',
  fields: Record<string, unknown>,
  opts?: { turnId?: string; itemId?: string },
) => unknown;

export class HostCallGate {
  private entries = new Map<string, PendingRecord>();
  private resolvedOrder: string[] = [];
  private readyCountByThread = new Map<string, number>();

  constructor(
    private emitFn: HostCallEmit,
    private opts: { timeoutMs: number },
  ) {}

  /** Park a pending host call. Resolves when the shell adjudicates or the TTL expires. */
  ask(entry: HostCallEntry): Promise<HostCallOutcome> {
    return new Promise<HostCallOutcome>((resolve) => {
      const record: PendingRecord = { entry, resolve };
      record.timer = setTimeout(() => this.finalize(entry.id, { ok: false, status: 'expired', isError: true }), this.opts.timeoutMs);
      record.timer.unref?.();
      this.entries.set(entry.id, record);
      // 下行信号：壳经 SSE 收到 tool_call_ready 即执行原语并回 POST 裁决面。
      const readyCount = (this.readyCountByThread.get(entry.threadId) ?? 0) + 1;
      this.readyCountByThread.set(entry.threadId, readyCount);
      this.emitFn(entry.threadId, 'tool_call_ready', {
        toolName: entry.capabilityId,
        callId: entry.id,
        readyCount,
      }, entry.turnId ? { turnId: entry.turnId } : {});
    });
  }

  get(callId: string): HostCallEntry | undefined {
    return this.entries.get(callId)?.entry;
  }

  /** HTTP adjudication (POST /v1/juscite.host.capabilities/calls/:callId):
   * false = unknown id OR not pending anymore（裁决面映射 404 / 409，审批门同款）。 */
  decide(callId: string, result: { ok: boolean; output?: unknown; isError?: boolean }): boolean {
    const record = this.entries.get(callId);
    if (!record || record.entry.status !== 'pending') return false;
    this.finalize(callId, {
      ok: result.ok === true,
      status: result.ok === true ? 'ok' : 'error',
      ...(result.output !== undefined ? { output: result.output } : {}),
      ...(result.ok !== true && result.isError !== false ? { isError: true } : {}),
    });
    return true;
  }

  /** Expire every still-pending host call of a turn（B1 工具接线时挂 turn 生命周期）。 */
  expireTurn(turnId: string): void {
    for (const { entry } of this.entries.values()) {
      if (entry.turnId === turnId && entry.status === 'pending') {
        this.finalize(entry.id, { ok: false, status: 'expired', isError: true });
      }
    }
  }

  private finalize(callId: string, outcome: HostCallOutcome): void {
    const record = this.entries.get(callId);
    if (!record || record.entry.status !== 'pending') return;
    clearTimeout(record.timer);
    const entry = record.entry;
    entry.status = outcome.status;
    entry.decidedAt = new Date().toISOString();
    if (outcome.output !== undefined) entry.output = outcome.output;
    if (outcome.isError) entry.isError = true;
    // resolved entries STAY（409 face，审批门同款）+ bounded FIFO
    this.resolvedOrder.push(callId);
    while (this.resolvedOrder.length > 256) {
      const oldest = this.resolvedOrder.shift()!;
      const oldestRecord = this.entries.get(oldest);
      if (oldestRecord && oldestRecord.entry.status !== 'pending') this.entries.delete(oldest);
    }
    record.resolve(outcome);
  }
}

let askHostCapabilitySeq = 0;

/**
 * C2 触发入口（v2 §5.2.3 路径 A「向 runtime park 一次宿主调用」的 runtime 侧
 * 落点；B1 executor:'host' 工具接线与探针共用）。归属校验照审批门范式
 * （askToolApproval 先验 running turn；宿主调用允许 ui 触发面无 turn，故只
 * 验 thread 存在——orphan thread 一样 fail closed）。
 */
export async function askHostCapability(
  gate: HostCallGate,
  store: { getThread(id: string): unknown },
  input: { threadId: string; capabilityId: string; payload?: unknown; primitive?: string; summary?: string },
): Promise<HostCallOutcome> {
  if (!store.getThread(input.threadId)) {
    throw new RuntimeApiError('not_found', `thread ${input.threadId} not found - host calls require an existing thread`, 404);
  }
  const callId = `host_call_${++askHostCapabilitySeq}`;
  return gate.ask({
    id: callId,
    threadId: input.threadId,
    capabilityId: input.capabilityId,
    ...(input.primitive !== undefined ? { primitive: input.primitive } : {}),
    summary: input.summary ?? `Host call ${input.capabilityId}`,
    ...(input.payload !== undefined ? { payload: input.payload } : {}),
    status: 'pending',
    createdAt: new Date().toISOString(),
  });
}

/** 审批门 TTL 默认对齐（JUSCITE_APPROVAL_TIMEOUT_MS 缺省 120s）；六能力模块
 * Config.hostCalls.timeoutMs 可覆盖（契约 §1.3：可变量走 Config，不写死）。 */
export const HOST_CALL_DEFAULT_TIMEOUT_MS = 120_000;
