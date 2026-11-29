/**
 * A6 审批交互 - in-memory approval gate + adjudication side effects.
 *
 * Semantics ported from the original runtime (juscite-Kun版
 * dist/adapters/in-memory-approval-gate.js + dist/domain/approval.js +
 * dist/server/routes/approvals.js):
 *  - request() parks a promise; decide() resolves it ('allow' | 'deny');
 *  - HTTP adjudication (POST /v1/approvals/{id}) maps 404 unknown /
 *    409 already-decided exactly like the original ERRORS.* codes;
 *  - every finalization (allowed / denied / expired) emits `approval_resolved`
 *    on the owning thread so SSE replay reconstructs the card state, and
 *    denied/expired outcomes persist a kind:'approval' item (the original
 *    produces the item on decision≠allow; allow lets the tool execute).
 *
 * Expiry paths (original had the domain function but no proven runtime
 * trigger - arch note in docs/audit/named-caliber-1.md §A6):
 *  - TTL: each pending approval carries a timer (JUSCITE_APPROVAL_TIMEOUT_MS,
 *    default 120s) - expiry answers the kernel 'reject' (fail-closed) so the
 *    turn converges instead of hanging until the 150s silence guardrail;
 *  - turn end: the delegate expires all still-pending approvals of its turn
 *    (interrupt / guardrail trip / completion) via expireTurn().
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { EventBus } from './events.js';
import type { Store } from '../store/db.js';
import type { TurnItem } from '../contract/types.js';
import { RuntimeApiError } from '../contract/types.js';
// 技能域搬迁（2026-11-25）：preview 助手随过渡件出册——PIT #49 containment
// 口径迁本缝件 server/install-preview.ts（approval-gate 大木作同文件内消费）。
import { manifestEntryPathForPreview } from './install-preview.js';

export type ApprovalOutcome = 'allow' | 'deny' | 'expired';
export type ApprovalStatus = 'pending' | 'allowed' | 'denied' | 'expired';

export interface ApprovalEntry {
  /** Wire id: `appr_{callId}` (original format; falls back to the kernel permission id). */
  id: string;
  threadId: string;
  turnId: string;
  toolName: string;
  summary: string;
  /** Kernel-facing refs the delegate uses to answer the suspended permission. */
  sessionId: string;
  permissionId: string;
  status: ApprovalStatus;
  reason?: string;
  createdAt: string;
  decidedAt?: string;
}

interface PendingRecord {
  entry: ApprovalEntry;
  resolve: (outcome: ApprovalOutcome) => void;
  timer?: NodeJS.Timeout;
}

export class ApprovalGate {
  private entries = new Map<string, PendingRecord>();
  private resolvedOrder: string[] = [];

  constructor(
    store: Store,
    bus: EventBus,
    private opts: { timeoutMs: number },
  ) {
    this.deps = { store, bus };
  }

  private deps: { store: Store; bus: EventBus };

  /** Park a pending approval. Resolves when decided or expired. */
  request(entry: ApprovalEntry): Promise<ApprovalOutcome> {
    return new Promise<ApprovalOutcome>((resolve) => {
      const record: PendingRecord = { entry, resolve };
      // TTL expiry converges the turn fail-closed: the parked kernel tool call
      // gets its 'reject' answer, the card resolves 'expired'
      record.timer = setTimeout(() => this.finalize(entry.id, 'expired'), this.opts.timeoutMs);
      record.timer.unref?.();
      this.entries.set(entry.id, record);
    });
  }

  get(approvalId: string): ApprovalEntry | undefined {
    return this.entries.get(approvalId)?.entry;
  }

  /** HTTP adjudication: false = unknown id OR not pending anymore (409 face). */
  decide(approvalId: string, decision: 'allow' | 'deny', reason?: string): boolean {
    const record = this.entries.get(approvalId);
    if (!record || record.entry.status !== 'pending') return false;
    record.entry.reason = reason;
    this.finalize(approvalId, decision);
    return true;
  }

  /** Expire every still-pending approval of a turn (turn end / interrupt). */
  expireTurn(turnId: string): void {
    for (const { entry } of this.entries.values()) {
      if (entry.turnId === turnId && entry.status === 'pending') this.finalize(entry.id, 'expired');
    }
  }

  private finalize(approvalId: string, outcome: ApprovalOutcome): void {
    const record = this.entries.get(approvalId);
    if (!record || record.entry.status !== 'pending') return;
    clearTimeout(record.timer);
    const entry = record.entry;
    entry.status = outcome === 'allow' ? 'allowed' : outcome === 'deny' ? 'denied' : 'expired';
    entry.decidedAt = new Date().toISOString();
    // resolved entries STAY (original gate semantics: a re-adjudication must
    // hit the 409 "already decided" face, never a fresh 404); a bounded FIFO
    // keeps the residency list from growing unbounded over process life
    this.resolvedOrder.push(approvalId);
    while (this.resolvedOrder.length > 256) {
      const oldest = this.resolvedOrder.shift()!;
      const oldestRecord = this.entries.get(oldest);
      if (oldestRecord && oldestRecord.entry.status !== 'pending') this.entries.delete(oldest);
    }
    // PIT #52 (RV-05): the entry is terminal from here on - decide() and
    // expireTurn() only accept pending, the timer is already cleared, so an
    // exception in the side effects below used to strand the parked promise
    // forever (resolve unreachable; the awaiting askToolApproval hung the
    // turn). Side effects are isolated SEPARATELY - a notification fan-out
    // fault must not also suppress the required approval-item persistence -
    // each fault is named, and the ADJUDICATED outcome still converges the
    // parked promise: deny/expired stay closed, an allow stays the human's
    // explicit decision (never a blanket finally-allow).
    try {
      // SSE replay truth: every resolution is a persisted approval_resolved frame
      this.deps.bus.emit(entry.threadId, 'approval_resolved', {
        approvalId: entry.id,
        toolName: entry.toolName,
        status: entry.status,
        summary: entry.summary,
      }, { turnId: entry.turnId });
    } catch (error) {
      console.error(
        `[approval-gate] approval ${approvalId} finalized '${entry.status}' but its notification/persistence side effects failed (parked promise still converges): ${String((error as Error)?.message ?? error)}`
      );
    }
    // decision≠allow -> approval item on the ledger (original makeApprovalItem
    // semantics; allow lets the kernel execute, its own tool items speak then)
    if (outcome !== 'allow') {
      try {
        const item: TurnItem = {
          id: `item_${entry.id}`,
          turnId: entry.turnId,
          threadId: entry.threadId,
          role: 'tool',
          status: entry.status,
          createdAt: entry.createdAt,
          finishedAt: entry.decidedAt,
          kind: 'approval',
          approvalId: entry.id,
          toolName: entry.toolName,
          summary: entry.summary,
        };
        this.deps.store.createItem(item);
        this.deps.bus.emit(entry.threadId, 'item_created', { item }, { turnId: entry.turnId, itemId: item.id });
      } catch (error) {
        console.error(
          `[approval-gate] approval ${approvalId} finalized '${entry.status}' but its notification/persistence side effects failed (parked promise still converges): ${String((error as Error)?.message ?? error)}`
        );
      }
    }
    record.resolve(outcome);
  }
}

/** Policies that arm the interactive approval gate (contracts/policy.js
 * five-value space; auto/never = unconfigured approval -> the SPEC §6
 * whitelist fallback face, no asks). */
export const ASKING_APPROVAL_POLICIES = new Set(['on-request', 'suggest', 'untrusted']);

/** Per-tool policy carried by MCP tool definitions (original
 * local-tool-host.js defineTool policy space). */
export type McpToolPolicy = 'auto' | 'on-request' | 'never';

let askToolApprovalSeq = 0;

/**
 * S4/A12 (issue #13 件5, 2026-11-20): install_skill asks carry a bounded
 * SKILL.md instructions excerpt so the human gate sees WHAT the skill
 * instructs, not just the source path (prompt-injection → malicious-skill
 * chain mitigation, ROUTE-AND-RISKS-20261120 S4). Fail-soft by contract: an
 * unreadable source degrades to a named note and the ask itself never
 * crashes; the preview is read-only and size-capped before parsing.
 *
 * PIT #49 (RV-02): the ask now previews the SAME file a later load_skill
 * reads - the actual skill.json manifest parse decides which entry is shown
 * (a manifest whose entry escapes the skill root surfaces as a named note;
 * installFromPath refuses it too). The old code always showed SKILL.md even
 * when manifest.entry pointed elsewhere - approval summary and loaded body
 * diverged.
 */
const INSTALL_PREVIEW_CHARS = 400;
const INSTALL_PREVIEW_READ_CAP = 65_536;
export function installSkillInstructionsPreview(args: Record<string, unknown>): string {
  const sourcePath = typeof args.source_path === 'string' ? args.source_path.trim() : '';
  if (!sourcePath) return '';
  let body = '';
  try {
    const root = resolve(sourcePath);
    const entryPath = manifestEntryPathForPreview(root);
    const raw = readFileSync(entryPath ?? join(root, 'SKILL.md'), 'utf8');
    body = raw.length > INSTALL_PREVIEW_READ_CAP ? raw.slice(0, INSTALL_PREVIEW_READ_CAP) : raw;
  } catch (error) {
    return `\n[instructions 摘要不可读：${String((error as Error)?.message ?? error).slice(0, 120)}]`;
  }
  const stripped = body.replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, '').trim();
  const preview = stripped.replace(/\s+/g, ' ').slice(0, INSTALL_PREVIEW_CHARS);
  return `\n[instructions 摘要] ${preview}${stripped.length > INSTALL_PREVIEW_CHARS ? '…' : ''}`;
}

/**
 * A6 MCP-executor interception: the juscite-gui local MCP server asks here
 * BEFORE executing a tool call (the kernel gives MCP calls no permission
 * gate, and the 1.19.5 serve binary fires no permission.asked for its own
 * built-ins either - live forensics 2026-11-15, bash executed straight
 * through `permission:{bash:'ask'}`; this executor-side gate is therefore
 * the working interception point on this kernel).
 *
 * Per-tool policy (original LocalToolHost.shouldAskApproval semantics):
 *   never      -> named refusal, the tool never runs;
 *   auto       -> no park under on-request/suggest; untrusted still parks
 *                 (conservative: this build has no per-session "always
 *                 allow" list to exempt it);
 *   on-request -> parks under every asking policy.
 * A missing toolPolicy keeps the pre-B3 behavior (on-request) for callers
 * that do not carry a definition policy.
 *
 * Long-polls until adjudication (the shell card / POST /v1/approvals/{id}
 * resolves it; TTL expiry converges it fail-closed). Returns
 * {required:false} when the runtime policy does not ask.
 *
 * #165 S3（方案 §3.3 入口归属/§2 缺口表「审批…基于当前活跃回合的查询」）：
 * `input.turnId` 在场时归属走**显式绑定回合**——执行臂（Pi 进程内面）在回合
 * 执行时已知精确 (threadId, turnId)，不再按「该线程当前活跃回合」反查（同
 * 线程单活跃回合约束下等价，但排队/收尾竞态窗内旧反查可能把审批 park 到错
 * 的回合行）；turn 不存在/不属于该线程/非 running = 具名拒绝（fail-closed
 * 同旧口径）。缺席时保持旧反查（stdio 回环面既有调用者零变化）。
 */
export async function askToolApproval(
  gate: ApprovalGate,
  store: Store,
  bus: EventBus,
  policy: string,
  input: { threadId: string; tool: string; args?: Record<string, unknown>; toolPolicy?: McpToolPolicy; turnId?: string },
): Promise<{ required: false } | { required: true; approvalId: string; decision: ApprovalOutcome }> {
  const toolPolicy = input.toolPolicy ?? 'on-request';
  if (toolPolicy === 'never') {
    throw new RuntimeApiError('forbidden', `tool ${input.tool} is policy=never and cannot run`, 403);
  }
  // B2-1/A4 (2026-11-15): the running-turn attribution check runs BEFORE the
  // policy early-exit - under a non-asking policy (auto) a GUI tool call with
  // no owning running turn used to slip straight through ({required:false} with
  // zero thread-affinity validation) and todo_write/goal could land on an
  // unrelated thread. Orphaned = refused for EVERY policy now.
  const turn = input.turnId ? store.getTurn(input.turnId) : store.runningTurnOfThread(input.threadId);
  if (
    !turn ||
    turn.thread_id !== input.threadId ||
    (input.turnId !== undefined && turn.status !== 'running')
  ) {
    // a tool call with no owning running turn is orphaned - fail closed
    throw new RuntimeApiError('turn_not_running', `no running turn on thread ${input.threadId} to approve ${input.tool}`, 409);
  }
  if (!ASKING_APPROVAL_POLICIES.has(policy)) return { required: false };
  // auto tools skip the human park under on-request/suggest (original policy
  // semantics); untrusted keeps asking them (no session allow-list here)
  if (toolPolicy === 'auto' && policy !== 'untrusted') return { required: false };
  const args = input.args ?? {};
  const summary = `Run ${input.tool}(${Object.entries(args).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')})${
    input.tool === 'install_skill' ? installSkillInstructionsPreview(args) : ''
  }`;
  // unique per call: the model may retry or call the same tool twice in one
  // turn (live forensics 2026-11-15: kernel-side MCP timeout + retry made the
  // (turn,tool) key collide) - a fresh seq keeps every ask its own approval
  const approvalId = `appr_mcp_${turn.id}_${input.tool}_${++askToolApprovalSeq}`;
  bus.emit(input.threadId, 'approval_requested', { approvalId, toolName: input.tool, status: 'pending', summary }, { turnId: turn.id });
  const decision = await gate.request({
    id: approvalId,
    threadId: input.threadId,
    turnId: turn.id,
    toolName: input.tool,
    summary,
    sessionId: store.getThreadSession(input.threadId) ?? '',
    permissionId: approvalId, // no kernel ask behind an MCP-originated approval
    status: 'pending',
    createdAt: new Date().toISOString(),
  });
  return { required: true, approvalId, decision };
}
