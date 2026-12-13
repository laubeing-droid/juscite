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
 *    foreground denied/expired outcomes persist a kind:'approval' item.
 *    Background approval items survive a renderer reconnect and update in place.
 *
 * Expiry paths (original had the domain function but no proven runtime
 * trigger - arch note in docs/audit/named-caliber-1.md §A6):
 *  - TTL: each pending approval carries a timer (JUSCITE_APPROVAL_TIMEOUT_MS,
 *    default 120s) - expiry answers the kernel 'reject' (fail-closed) so the
 *    turn converges instead of hanging until the 150s silence guardrail;
 *  - turn end: the delegate expires all still-pending approvals of its turn
 *    (interrupt / guardrail trip / completion) via expireTurn().
 *
 * P03-W50（A0969，2026-12-11）薄补：scoped session/always grant（授权键=实际工具名
 * actualToolId，不跨工具身份；显式会话授权不跨线程；永久授权可撤销且撤销状态持久
 * 于 <JUSCITE_DATA_DIR>/approval-grants.json，撤销后下一次按现 policy 询问）与幂等
 * 裁决（幂等表按 approvalId 唯一：重复同决定只回原终态，换决定/超时后复裁 409，
 * 均不得二次执行）；带 changePreview 的调用永不豁免（预览必须本次决定）。不改现
 * policy 闭集与 park 面其余行为。
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { EventBus } from './events.js';
import type { Store } from '../store/db.js';
import type { TurnItem } from '../contract/types.js';
import { RuntimeApiError } from '../contract/types.js';
// 技能域搬迁（2026-11-25）：preview 助手随过渡件出册——PIT #49 containment
// 口径迁本缝件 server/install-preview.ts（approval-gate 大木作同文件内消费）。
import { manifestEntryPathForPreview } from './install-preview.js';

export type ApprovalOutcome = 'allow' | 'deny' | 'expired' | 'cancelled';
export type ApprovalStatus = 'pending' | 'allowed' | 'denied' | 'expired' | 'cancelled';
export const BACKGROUND_APPROVAL_TTL_MS = 7_200_000;

const riskLevels = ['low', 'medium', 'high', 'critical'] as const;
type ApprovalRiskLevel = typeof riskLevels[number];
type ImpactKind = 'count' | 'amount' | 'deadline' | 'status';
export interface ApprovalRisk {
  level: ApprovalRiskLevel;
  impact: { kind: ImpactKind; path: string; value: string | number }[];
}
type SensitiveRiskPath = { path: string; kind: ImpactKind; level?: ApprovalRiskLevel };
type RiskDeclaration = { toolId?: string; level?: ApprovalRiskLevel; sensitive?: SensitiveRiskPath[] };

function fields(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** Severity is display metadata. Execution always follows the registered policy. */
export function classifyRisk(toolId: string, schema: unknown, annotations: unknown, args: Record<string, unknown>): ApprovalRisk {
  const annotation = fields(annotations);
  const metadata = fields(annotation?.['x-juscite-risk'] ?? fields(schema)?.['x-juscite-risk']) as RiskDeclaration | undefined;
  const declaration = metadata?.toolId === undefined || metadata.toolId === toolId ? metadata : undefined;
  let severity = Math.max(0, riskLevels.indexOf(declaration?.level ?? (
    annotation?.readOnlyHint !== true && annotation?.destructiveHint === true ? 'high' : 'low'
  )));
  const impact: ApprovalRisk['impact'] = [];
  const paths = Array.isArray(declaration?.sensitive) ? declaration.sensitive : [];
  for (const path of paths) {
    if (!path || typeof path.path !== 'string' || !['count', 'amount', 'deadline', 'status'].includes(path.kind)) continue;
    let shape = fields(schema);
    let values: unknown[] = [args];
    for (const segment of path.path.split('.')) {
      const array = segment.endsWith('[]');
      const key = array ? segment.slice(0, -2) : segment;
      const properties = fields(shape?.properties);
      shape = properties && Object.hasOwn(properties, key) ? fields(properties[key]) : undefined;
      if (array) shape = fields(shape?.items);
      if (!shape) { values = []; break; }
      values = values.flatMap((value) => {
        const object = fields(value);
        if (!object || !Object.hasOwn(object, key)) return [];
        const current = object[key];
        return array ? Array.isArray(current) ? current : [] : [current];
      });
    }
    for (const value of values) {
      if (typeof value !== 'number' && typeof value !== 'string') continue;
      severity = Math.max(severity, riskLevels.indexOf(path.level ?? 'low'));
      if (impact.length < 16) impact.push({ kind: path.kind, path: path.path, value: typeof value === 'string' ? value.slice(0, 160) : value });
    }
  }
  return { level: riskLevels[severity]!, impact };
}

/** P03-W50（A0969）：scoped grant——授权键含实际工具名（actualToolId，askToolApproval
 * 的 input.tool 原名精确匹配，不跨工具身份）；session 授权绑定单线程（不跨线程），
 * 进程内态；always 授权可撤销且撤销状态持久（落 <JUSCITE_DATA_DIR>/approval-grants.json，
 * serve-entry 启动即设该 env；env 缺席的纯单元测试只保留进程内态）。permanent 默认
 * 关闭——grant 只由显式裁决面创建，模型 action 不能自动创建；不复制来源仓库的
 * Electron 消息/授权表。 */
export interface ApprovalGrant {
  scope: 'session' | 'always';
  toolName: string;
  threadId?: string;
  grantedAt: string;
}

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
  background?: boolean;
  expiresAt?: number;
  callId?: string;
  risk?: ApprovalRisk;
}

interface PendingRecord {
  entry: ApprovalEntry;
  resolve: (outcome: ApprovalOutcome) => void;
  timer?: NodeJS.Timeout;
}

export class ApprovalGate {
  private entries = new Map<string, PendingRecord>();
  private resolvedOrder: string[] = [];
  private readonly waiting = new Map<string, { count: number; onChange?: (pending: boolean) => void }>();
  private readonly calls = new Map<string, Map<string, { toolId: string; args: Record<string, unknown>; result: Promise<unknown>; replay: 'result' | 'unknown' }>>();

  watchTurnWait(turnId: string, onChange: (pending: boolean) => void): () => void {
    const state = this.waiting.get(turnId) ?? { count: 0 };
    state.onChange = onChange;
    this.waiting.set(turnId, state);
    if (state.count > 0) onChange(true);
    return () => {
      state.onChange = undefined;
      if (!state.count) this.waiting.delete(turnId);
    };
  }

  pendingEntriesOfTurn(turnId: string): ApprovalEntry[] {
    return [...this.entries.values()].map(({ entry }) => entry).filter((entry) => entry.turnId === turnId && entry.status === 'pending');
  }

  private changeWait(turnId: string, delta: 1 | -1): void {
    const state = this.waiting.get(turnId) ?? { count: 0 };
    const wasPending = state.count > 0;
    state.count += delta;
    const pending = state.count > 0;
    if (pending || state.onChange) this.waiting.set(turnId, state);
    else this.waiting.delete(turnId);
    if (wasPending !== pending) state.onChange?.(pending);
  }

  executeOnce<T>(turnId: string, callId: string, toolId: string, args: Record<string, unknown>, run: () => Promise<T>, replay: 'result' | 'unknown' = 'result'): Promise<T> {
    const calls = this.calls.get(turnId) ?? new Map();
    const prior = calls.get(callId);
    if (prior) {
      if (prior.toolId !== toolId || !isDeepStrictEqual(prior.args, args)) {
        throw new RuntimeApiError('conflict', 'tool call identity already has different tool or arguments', 409);
      }
      if (replay === 'unknown' || prior.replay === 'unknown') {
        throw new RuntimeApiError('conflict', 'tool_result_unknown: execution permission belongs to the original request', 409);
      }
      return prior.result as Promise<T>;
    }
    const snapshot = structuredClone(args);
    const result = Promise.resolve().then(run);
    calls.set(callId, { toolId, args: snapshot, result, replay });
    this.calls.set(turnId, calls);
    return result;
  }
  // P03-W50（A0969）：幂等裁决表——按 approvalId 唯一记录终态；重复 approve/deny
  // 只回原终态（不二次执行），换决定/超时后 approve 撞终态给 409 面（decide=false）。
  private adjudicated = new Map<string, { outcome: ApprovalOutcome; status: ApprovalStatus; decidedAt: string }>();
  // P03-W50（A0969）：scoped grants。always 持久化文件只记 always 面与撤销后状态
  // （文件在 = 撤销不会复活旧授权）；session 授权不跨线程、不落盘（会话语义）。
  private sessionGrants = new Map<string, string>(); // key = `${threadId}\u0000${tool}`
  private alwaysGrants = new Map<string, string>(); // key = tool
  private readonly grantsPath?: string;

  constructor(
    store: Store,
    bus: EventBus,
    opts: { timeoutMs: number },
  ) {
    this.deps = { store, bus };
    this.opts = opts;
    const dataDir = process.env.JUSCITE_DATA_DIR;
    this.grantsPath = dataDir ? join(dataDir, 'approval-grants.json') : undefined;
    this.loadAlwaysGrants();
  }

  private opts: { timeoutMs: number };

  private deps: { store: Store; bus: EventBus };

  // ---- P03-W50（A0969）scoped grants --------------------------------------

  private loadAlwaysGrants(): void {
    if (!this.grantsPath) return;
    try {
      const raw = readFileSync(this.grantsPath, 'utf8');
      const parsed = JSON.parse(raw) as { always?: Record<string, string> };
      for (const [toolName, grantedAt] of Object.entries(parsed?.always ?? {})) {
        if (typeof grantedAt === 'string') this.alwaysGrants.set(toolName, grantedAt);
      }
    } catch {
      // 缺文件/坏文件 = 空表起步（fail-closed：不会因此恢复任何授权），不阻断装配。
    }
  }

  private saveAlwaysGrants(): void {
    if (!this.grantsPath) return;
    try {
      mkdirSync(dirname(this.grantsPath), { recursive: true });
      const always: Record<string, string> = {};
      for (const [toolName, grantedAt] of this.alwaysGrants) always[toolName] = grantedAt;
      const staged = `${this.grantsPath}.${process.pid}.staging`;
      writeFileSync(staged, JSON.stringify({ always }, null, 2), 'utf8');
      renameSync(staged, this.grantsPath);
    } catch (error) {
      console.error(`[approval-gate] failed to persist always grants to ${this.grantsPath}: ${String((error as Error)?.message ?? error)}`);
    }
  }

  /** 显式授予 scoped grant（scope='session' 必须带 threadId——显式会话授权不跨线程）。 */
  grantScope(toolName: string, scope: 'session' | 'always', threadId?: string): ApprovalGrant {
    const grantedAt = new Date().toISOString();
    if (scope === 'session') {
      if (!threadId) throw new Error('session grant needs a threadId (session grants never cross threads)');
      this.sessionGrants.set(`${threadId}\u0000${toolName}`, grantedAt);
    } else {
      this.alwaysGrants.set(toolName, grantedAt);
      this.saveAlwaysGrants();
    }
    return { scope, toolName, ...(scope === 'session' ? { threadId } : {}), grantedAt };
  }

  /** 撤销 grant；撤销后下一次按现 policy 询问（豁免面消失）。返回是否确有该授权。 */
  revokeGrant(toolName: string, scope: 'session' | 'always', threadId?: string): boolean {
    if (scope === 'session') {
      const key = threadId ? `${threadId}\u0000${toolName}` : undefined;
      if (!key) throw new Error('revoking a session grant needs a threadId');
      const existed = this.sessionGrants.delete(key);
      return existed;
    }
    const existed = this.alwaysGrants.delete(toolName);
    if (existed) this.saveAlwaysGrants();
    return existed;
  }

  /** 豁免查询：实际工具名精确匹配；'always' | 'session' | undefined。 */
  hasGrant(toolName: string, threadId?: string): 'session' | 'always' | undefined {
    if (this.alwaysGrants.has(toolName)) return 'always';
    if (threadId && this.sessionGrants.has(`${threadId}\u0000${toolName}`)) return 'session';
    return undefined;
  }

  // ---- 幂等裁决 ------------------------------------------------------------

  /** Park a pending approval. Resolves when decided or expired. */
  request(entry: ApprovalEntry): Promise<ApprovalOutcome> {
    return new Promise<ApprovalOutcome>((resolve) => {
      const record: PendingRecord = { entry, resolve };
      // TTL expiry converges the turn fail-closed: the parked kernel tool call
      // gets its 'reject' answer, the card resolves 'expired'
      const timeoutMs = entry.background ? BACKGROUND_APPROVAL_TTL_MS : this.opts.timeoutMs;
      entry.expiresAt = Date.now() + timeoutMs;
      record.timer = setTimeout(() => this.finalize(entry.id, 'expired'), timeoutMs);
      record.timer.unref?.();
      this.entries.set(entry.id, record);
      this.changeWait(entry.turnId, 1);
    });
  }

  get(approvalId: string): ApprovalEntry | undefined {
    return this.entries.get(approvalId)?.entry;
  }

  /** HTTP adjudication: false = unknown id OR a conflicting re-adjudication (409 face).
   * P03-W50（A0969）幂等裁决：重复同一决定只回原终态（true，不二次执行——parked
   * promise 已被首次裁决收敛）；换决定、超时(expired)后 approve/deny 撞终态 → false
   * （HTTP 409），绝不二次执行。幂等表按 approvalId 唯一（其他线程的 approvalId
   * 复裁同走本表，不得二次执行）。 */
  decide(approvalId: string, decision: 'allow' | 'deny', reason?: string): boolean {
    const record = this.entries.get(approvalId);
    if (record && record.entry.status === 'pending') {
      if (record.entry.expiresAt !== undefined && Date.now() >= record.entry.expiresAt) {
        this.finalize(approvalId, 'expired');
        return false;
      }
      record.entry.reason = reason;
      this.finalize(approvalId, decision);
      return true;
    }
    const settled = this.adjudicated.get(approvalId);
    if (!settled) return false;
    return settled.status === (decision === 'allow' ? 'allowed' : 'denied');
  }

  cancelRequest(approvalId: string): void {
    this.finalize(approvalId, 'cancelled');
  }

  /** Expire every still-pending approval of a turn (turn end / interrupt). */
  expireTurn(turnId: string, outcome: 'expired' | 'cancelled' = 'expired'): void {
    this.calls.delete(turnId);
    for (const entry of this.pendingEntriesOfTurn(turnId)) this.finalize(entry.id, outcome);
  }

  private finalize(approvalId: string, outcome: ApprovalOutcome): void {
    const record = this.entries.get(approvalId);
    if (!record || record.entry.status !== 'pending') return;
    clearTimeout(record.timer);
    const entry = record.entry;
    entry.status = outcome === 'allow' ? 'allowed' : outcome === 'deny' ? 'denied' : outcome;
    entry.decidedAt = new Date().toISOString();
    this.changeWait(entry.turnId, -1);
    // P03-W50（A0969）：终态入幂等表（按 approvalId 唯一；表与 FIFO 分开，entries
    // 的 256 条驻留淘汰不影响复裁判定）。
    this.adjudicated.set(approvalId, { outcome, status: entry.status, decidedAt: entry.decidedAt });
    while (this.adjudicated.size > 1024) {
      const oldest = this.adjudicated.keys().next().value;
      if (oldest === undefined) break;
      this.adjudicated.delete(oldest);
    }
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
        expiresAt: entry.expiresAt,
        callId: entry.callId,
        risk: entry.risk,
        background: entry.background,
      }, { turnId: entry.turnId });
    } catch (error) {
      console.error(
        `[approval-gate] approval ${approvalId} finalized '${entry.status}' but its notification/persistence side effects failed (parked promise still converges): ${String((error as Error)?.message ?? error)}`
      );
    }
    // Foreground keeps the original refusal ledger; background updates the
    // durable pending item even when the approval allows the call.
    if (entry.background || outcome !== 'allow') {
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
          ...(entry.risk ? { risk: entry.risk } : {}),
          ...(entry.expiresAt ? { expiresAt: entry.expiresAt } : {}),
        };
        if (entry.background && this.deps.store.getItem(item.id)) {
          this.deps.store.updateItem(item.id, item);
          this.deps.bus.emit(entry.threadId, 'item_updated', { item }, { turnId: entry.turnId, itemId: item.id });
        } else {
          this.deps.store.createItem(item);
          this.deps.bus.emit(entry.threadId, 'item_created', { item }, { turnId: entry.turnId, itemId: item.id });
        }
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

/**
 * P03-W50（A0969）：changePreview 携带判定——工具入参任意层（对象/数组递归）含
 * `changePreview` 键即视为带预览的批量修改。带预览的调用不走任何 scoped grant
 * 豁免，必须本次具体决定（A0969：changePreview 仍需本次确认，不允许历史 grant
 * 跳过原件预览）。本缝只认通用键名，不放业务 schema 或文书字节。
 */
function carriesChangePreview(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((entry) => carriesChangePreview(entry));
  const record = value as Record<string, unknown>;
  if ('changePreview' in record) return true;
  return Object.values(record).some((entry) => carriesChangePreview(entry));
}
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
 * Execution requires a registered tool policy and an owning running turn.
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
export const PER_CALL_TOOLS: ReadonlySet<string> = new Set(['local_run','viz_run','browser_act']);

export interface ToolApprovalInput {
  threadId: string;
  tool: string;
  toolId?: string;
  args?: Record<string, unknown>;
  toolPolicy?: McpToolPolicy;
  turnId?: string;
  callId?: string;
  schema?: unknown;
  annotations?: unknown;
  readOnly?: boolean;
}

export function assertToolApprovalOwner(store: Store, policy: string, input: ToolApprovalInput, terminalUnknown = false) {
  const { toolPolicy } = input;
  if (!input.tool?.trim() || !['auto', 'on-request', 'never'].includes(toolPolicy ?? '')
    || (!ASKING_APPROVAL_POLICIES.has(policy) && policy !== 'auto' && policy !== 'never')) {
    throw new RuntimeApiError('forbidden', 'tool approval requires a registered tool and valid policy', 403);
  }
  if (toolPolicy === 'never') {
    throw new RuntimeApiError('forbidden', `tool ${input.tool} is policy=never and cannot run`, 403);
  }
  // B2-1/A4 (2026-11-15): the running-turn attribution check runs BEFORE the
  // policy early-exit - under a non-asking policy (auto) a GUI tool call with
  // no owning running turn used to slip straight through ({required:false} with
  // zero thread-affinity validation) and todo_write/goal could land on an
  // unrelated thread. Orphaned = refused for EVERY policy now.
  const turn = input.turnId ? store.getTurn(input.turnId) : store.runningTurnOfThread(input.threadId);
  if (terminalUnknown && input.turnId && input.callId?.trim() && turn?.thread_id === input.threadId
    && (turn.status === 'completed' || turn.status === 'failed' || turn.status === 'aborted')) {
    throw new RuntimeApiError('conflict', 'tool_result_unknown: the owning turn is terminal and no replay receipt is retained', 409);
  }
  if (
    !turn ||
    turn.thread_id !== input.threadId ||
    turn.status !== 'running'
  ) {
    // a tool call with no owning running turn is orphaned - fail closed
    throw new RuntimeApiError('turn_not_running', `no running turn on thread ${input.threadId} to approve ${input.tool}`, 409);
  }
  return turn;
}

export async function runToolWithApproval<T>(
  gate: ApprovalGate, store: Store, bus: EventBus, policy: string, input: ToolApprovalInput,
  run: (approval: Awaited<ReturnType<typeof askToolApproval>>) => Promise<T>, options: { replay?: 'result' | 'unknown'; signal?: AbortSignal } = {},
): Promise<T> {
  const turn = assertToolApprovalOwner(store, policy, input, true);
  if (options.signal?.aborted) throw new RuntimeApiError('aborted', 'tool call was cancelled before approval', 499);
  const callId = input.callId?.trim();
  if ((!callId || !input.turnId) && input.readOnly !== true) {
    throw new RuntimeApiError('forbidden', 'tool approval requires an exact turnId and callId', 403);
  }
  const bound = { ...input, turnId: turn.id };
  const invoke = async () => {
    const approval = await askToolApproval(gate, store, bus, policy, bound);
    if (approval.required && approval.decision !== 'allow') {
      throw new RuntimeApiError('forbidden', 'tool ' + input.tool + ' not approved (' + approval.decision + ') - approval ' + approval.approvalId, 403);
    }
    if (options.signal?.aborted) throw new RuntimeApiError('aborted', 'tool call was cancelled before execution', 499);
    assertToolApprovalOwner(store, policy, bound);
    return run(approval);
  };
  return input.turnId && callId
    ? gate.executeOnce(turn.id, callId, input.toolId ?? input.tool, input.args ?? {}, invoke, options.replay)
    : invoke();
}

export async function askToolApproval(
  gate: ApprovalGate, store: Store, bus: EventBus, policy: string, input: ToolApprovalInput,
): Promise<{ required: false } | { required: true; approvalId: string; decision: ApprovalOutcome }> {
  const turn = assertToolApprovalOwner(store, policy, input);
  const { toolPolicy } = input;
  const perCall = PER_CALL_TOOLS.has(input.tool);
  if (perCall && policy==='never') throw new RuntimeApiError('forbidden','explicit approval unavailable',403);
  if (!perCall && !ASKING_APPROVAL_POLICIES.has(policy)) return { required: false };
  // auto tools skip the human park under on-request/suggest (original policy
  // semantics); untrusted keeps asking them (no session allow-list here)
  if (!perCall && toolPolicy === 'auto' && policy !== 'untrusted') return { required: false };
  // P03-W50（A0969）：scoped session/always grant 豁免——键=实际工具名（actualToolId，
  // 不跨工具身份）；session 授权按 (threadId, tool) 不跨线程；撤销后此查询落空回到
  // 现 policy 询问。带 changePreview 的调用永不豁免：预览必须本次具体决定，历史
  // grant 不允许跳过原件预览（policy 闭集与 park 面其余行为零改动）。
  if (!perCall && !carriesChangePreview(input.args) && gate.hasGrant(input.toolId ?? input.tool, turn.thread_id)) return { required: false };
  const args = input.args ?? {};
  const summary = `Run ${input.tool}(${Object.entries(args).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')})${
    input.tool === 'install_skill' ? installSkillInstructionsPreview(args) : ''
  }`;
  // unique per call: the model may retry or call the same tool twice in one
  // turn (live forensics 2026-11-15: kernel-side MCP timeout + retry made the
  // (turn,tool) key collide) - a fresh seq keeps every ask its own approval
  const approvalId = `appr_mcp_${turn.id}_${input.tool}_${++askToolApprovalSeq}`;
  const risk = classifyRisk(input.toolId ?? input.tool, input.schema, input.annotations, args);
  const expiration = gate.request({
    id: approvalId,
    threadId: input.threadId,
    turnId: turn.id,
    toolName: input.tool,
    summary,
    sessionId: store.getThreadSession(input.threadId) ?? '',
    permissionId: approvalId, // no kernel ask behind an MCP-originated approval
    status: 'pending',
    createdAt: new Date().toISOString(),
    background: store.listItemsOfTurn(turn.id).some((item) => item.kind === 'user_message' && item.background === true),
    callId: input.callId,
    risk,
  });
  try {
    const entry = gate.get(approvalId)!;
    if (entry.background) {
      store.createItem({
        id: 'item_' + approvalId,
        turnId: entry.turnId,
        threadId: entry.threadId,
        role: 'tool',
        kind: 'approval',
        status: 'pending',
        createdAt: entry.createdAt,
        approvalId,
        toolName: entry.toolName,
        summary,
        expiresAt: entry.expiresAt,
        risk,
      });
    }
    bus.emit(input.threadId, 'approval_requested', {
      approvalId, toolName: input.tool, status: 'pending', summary,
      expiresAt: entry.expiresAt, callId: input.callId, risk,
      background: entry.background,
    }, { turnId: turn.id });
  } catch (error) {
    gate.cancelRequest(approvalId);
    throw error;
  }
  return { required: true, approvalId, decision: await expiration };
}
