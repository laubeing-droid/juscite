/**
 * B7「B4 工具目录变更」(ROADMAP B7 行: tool_catalog_changed + toolCatalogFingerprint;
 * DoD ROADMAP.md:59 「工具目录变更事件+指纹」; audit named-caliber-1.md §B1 ②-6
 * 「B4（tool_catalog_changed+指纹）随动」+ §B1『全量目标深度』).
 *
 * 指纹算法 = 技术储备原型 cache/tool-catalog-fingerprint.js（只读审读 2026-11-16）：
 * 每条目录目 - 归一为 {name,description,inputSchema} 再 canonicalize JSON 键序，
 * 按 name 排序，sha256(JSON) 取前 16 位 hex。此处目录面扩为 runtime 可观测
 * 真值的并集（逻辑改写，非复制）：
 *   - 具名放行表静态工具名（tool-allowlist.ts ALLOWED_TOOL_NAMES - B2-1 起注册
 *     进 juscite-gui MCP server 的工具面；名字集合运行期不变，名字即真值）；
 *   - 外部 MCP catalog 记录（McpToolProvider.recordsSnapshot：name/description/
 *     inputSchema/policy - policy 字段接 B2 审批门（EXTERNAL_TOOL_POLICIES）的
 *     同一真值，policy 翻转 = 目录变化）；
 *   - 技能目录（sharedSkillCatalog：id/name/version/source - refresh_skills/
 *     install_skill 改变技能集 = 目录变化）。
 *
 * 发射语义 = 工具集变化 → 指纹变化 → tool_catalog_changed 事件。三个触发点
 * （工单口径，全部在触发点当场 sync，非技术储备原型的逐 turn 漂移检测 - kernel 管
 * MCP 后 runtime 的事实来源是 provider 记录 + 共享技能目录）：
 *   1. refresh_skills / install_skill：HTTP /v1/skills/* 面直发（server/skills.ts）；
 *      juscite-gui MCP 工具执行器（另一进程）经 POST /v1/runtime/tool-catalog/
 *      changed 内部面回传（带线程归属）；
 *   2. MCP server 连接变化：McpToolProvider onCatalogChanged 钩子（逐 server
 *      settle / refreshCatalog 漂移 / reconnect 重列；未变的重列不钩 =
 *      指纹不变→不发射）。
 *
 * 事件线材 = 技术储备原型 ToolCatalogEvent（juscite-Kun版 dist/contracts/events.js:138-145
 * 只读审读）：{fingerprint(min1), toolCount(int>=0), changeKind?:'additive'|
 * 'breaking', toolNames?(<=50), message?} + `trigger`（我方具名来源）。壳消费端
 * （AppShell runtimeStatusFromEvent）实读 fingerprint/changeKind/message。
 * changeKind 判定 = 技术储备原型 isAdditiveToolCatalogChange（新增且既有条目哈希全不变
 * = additive，否则 breaking）；message = 技术储备原型 buildToolCatalogDriftMessage 同构
 * （含 12 名样本 + additive/breaking 政策句）。首测无前像 = 只立基线不发射
 * （技术储备原型 `!previous → 'none'` 同语义）；serve-entry 启动即立基线。
 *
 * 线程归属（events 表 PK(thread_id,seq) 强制线程作用域；技术储备原型
 * recordToolCatalogDrift 同样按 threadId 落账）：显式 threadId（触发点归属）>
 * 最新 updated_at 线程（壳 runtime status 挂在用户当前线程视图）；无线程则只
 * 推进基线不发射（目录真值已推进，绝不假发）。
 */
import { createHash } from 'node:crypto';
import type { EventBus } from './events.js';
import type { Store } from '../store/db.js';
import type { McpToolProvider } from '../mcp/provider.js';
import { ALLOWED_TOOL_NAMES } from './tool-allowlist.js';
import { skillsCatalogRecords, type DshSkillsFaceSource } from './skills-bridge.js';

/** 技能域搬迁（2026-11-25）：全技能面关的总开关随过渡件出册——3 行 env 判定
 * 原地随迁（原 tools/skill-catalog.ts skillsDisabledByConfig 同式同义；唯一
 * 残余消费点=本文件指纹 skills 段；runtime 其余技能消费改走 skills-bridge
 * 插件投影，插件侧同名同义 env 判定为单一真源）。 */
function skillsDisabledByConfig(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.JUSCITE_SKILLS ?? '').trim().toLowerCase();
  return value === 'off' || value === '0' || value === 'false';
}

/** One catalog entry: a model-callable tool OR a loadable skill (both change
 * what the model can reach; skill ids join tool names in the fingerprint). */
export interface ToolCatalogEntry {
  name: string;
  kind: 'tool' | 'skill';
  /** provenance: 'runtime' (static allow-list face) | `mcp:<serverId>` | `skill:<native|supplemental>` */
  source: string;
  description?: string;
  inputSchema?: unknown;
  /** the B2 approval-gate policy carried by the definition (tools only). */
  policy?: 'auto' | 'on-request' | 'never';
  /** skills only. */
  version?: string;
}

export interface ToolCatalogFingerprint {
  fingerprint: string;
  toolCount: number;
  toolNames: string[];
  /** per-entry hash keyed `kind:name` (isAdditiveToolCatalogChange input). */
  toolHashes: Record<string, string>;
}

/** Triggers named by the work order; 'startup' is the serve-entry baseline
 * sync (first measurement, never emits - no previous). */
export type ToolCatalogTrigger = 'refresh_skills' | 'install_skill' | 'mcp_server' | 'startup';

/** The set the internal changed-face accepts (startup is process-internal). */
export const TOOL_CATALOG_TRIGGERS: readonly ToolCatalogTrigger[] = ['refresh_skills', 'install_skill', 'mcp_server'];

export interface ToolCatalogChangeContext {
  threadId?: string;
  turnId?: string;
  /** MCP hook provenance (recorded on the sync result, not the wire event). */
  serverId?: string;
  reason?: string;
}

export interface ToolCatalogSyncResult {
  changed: boolean;
  fingerprint: string;
  toolCount: number;
  changeKind?: 'additive' | 'breaking';
  /** thread the event landed on (undefined = no thread to attach to / unchanged). */
  emittedThreadId?: string;
  eventSeq?: number;
}

// ---------------------------------------------------------------------------
// fingerprint primitives (original cache/tool-catalog-fingerprint.js semantics)
// ---------------------------------------------------------------------------

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    out[key] = canonicalize((value as Record<string, unknown>)[key]);
  }
  return out;
}

function hashObject(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}

/** Non-object schemas normalize to {} exactly like the original
 * canonicalizeSchema (zod-optional descriptors must not break the hash). */
function normalizeEntry(entry: ToolCatalogEntry): Record<string, unknown> {
  const schema = canonicalize(entry.inputSchema ?? {});
  return {
    name: entry.name,
    kind: entry.kind,
    description: typeof entry.description === 'string' ? entry.description : '',
    inputSchema: schema && typeof schema === 'object' && !Array.isArray(schema) ? schema : {},
    policy: entry.policy ?? '',
    source: entry.source,
    version: entry.version ?? '',
  };
}

export function buildToolCatalogFingerprint(entries: readonly ToolCatalogEntry[]): ToolCatalogFingerprint {
  const normalized = [...entries]
    .map((entry) => ({ entry, spec: normalizeEntry(entry) }))
    .sort((a, b) => a.entry.name.localeCompare(b.entry.name) || a.entry.kind.localeCompare(b.entry.kind))
    .map(({ entry, spec }) => ({ entry, spec, hash: hashObject(spec) }));
  return {
    fingerprint: hashObject(normalized.map(({ spec }) => spec)),
    toolCount: normalized.length,
    toolNames: normalized.map(({ entry }) => entry.name),
    toolHashes: Object.fromEntries(normalized.map(({ entry, hash }) => [`${entry.kind}:${entry.name}`, hash])),
  };
}

/** Original isAdditiveToolCatalogChange (agent-loop.js:4902-4914): something
 * was added AND every previous entry kept its exact hash. Removals/modifications
 * are breaking. */
export function isAdditiveToolCatalogChange(previous: Record<string, string>, current: Record<string, string>): boolean {
  let added = false;
  for (const key of Object.keys(current)) {
    if (!previous[key]) added = true;
  }
  if (!added) return false;
  for (const [key, previousHash] of Object.entries(previous)) {
    const currentHash = current[key];
    if (!previousHash || !currentHash || previousHash !== currentHash) return false;
  }
  return true;
}

/** Original buildToolCatalogDriftMessage shape (agent-loop.js:4916-4930). */
function driftMessage(catalog: ToolCatalogFingerprint, changeKind: 'additive' | 'breaking'): string {
  const sample = catalog.toolNames.slice(0, 12).join(', ');
  const suffix = catalog.toolNames.length > 12 ? `, +${catalog.toolNames.length - 12} more` : '';
  const policy = changeKind === 'additive'
    ? 'Only additive tool changes are allowed in-place; Juscite will continue with the refreshed tool list.'
    : 'Non-additive tool changes can invalidate prompt-cache assumptions; Juscite recorded the change and will continue with the refreshed tool list.';
  return [
    `Tool catalog changed for this thread (${catalog.toolCount} tools, fingerprint ${catalog.fingerprint}).`,
    policy,
    sample ? `Current tools: ${sample}${suffix}.` : '',
  ].filter(Boolean).join(' ');
}

// ---------------------------------------------------------------------------
// monitor
// ---------------------------------------------------------------------------

export interface ToolCatalogMonitorDeps {
  bus: EventBus;
  store: Store;
  /** The external MCP provider joins lazily (constructed during runtime boot,
   * after this monitor; 旧「opencode 分支构造」措辞随 #165 S2 清退退役);
   * absent = a skills+statics-only catalog (stub rigs). */
  getProvider?: () => McpToolProvider | undefined;
  /** 技能域搬迁（2026-11-25）：skills 段真值面改 skills DSH 插件承接（原
   * sharedSkillCatalog 随过渡件退役）——经 skills-bridge in-process 投影惰性
   * 供段；缺省/挂载前 = 空 skills 段（指纹少记不假发）。 */
  getSkillRecords?: () => Promise<Array<{ name: string; kind: 'skill'; source: string; description?: string; version: string }>>;
  nowIso?: () => string;
}

export interface ToolCatalogFace {
  fingerprint: string;
  toolCount: number;
  toolNames: string[];
  entries: Array<Pick<ToolCatalogEntry, 'name' | 'kind' | 'source' | 'policy' | 'version'>>;
  /** last trigger-point sync (baseline establishment or emission). */
  updatedAt?: string;
  lastTrigger?: ToolCatalogTrigger;
  baselineFingerprint?: string;
}

export class ToolCatalogMonitor {
  private last?: ToolCatalogFingerprint;
  private updatedAt?: string;
  private lastTrigger?: ToolCatalogTrigger;
  /** serialization chain (result discarded - callers get their own promise). */
  private syncing: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: ToolCatalogMonitorDeps) {}

  /** The observable catalog union (statics + provider records + skills). */
  async entries(): Promise<ToolCatalogEntry[]> {
    return computeCatalogEntries(this.deps.getProvider, this.deps.getSkillRecords);
  }

  /** Live fingerprint + the last sync's bookkeeping (diagnostics face; pure read). */
  async face(): Promise<ToolCatalogFace> {
    const entries = await this.entries();
    const catalog = buildToolCatalogFingerprint(entries);
    return {
      fingerprint: catalog.fingerprint,
      toolCount: catalog.toolCount,
      toolNames: catalog.toolNames,
      entries: entries.map(({ name, kind, source, policy, version }) => ({
        name,
        kind,
        source,
        ...(policy ? { policy } : {}),
        ...(version ? { version } : {}),
      })),
      ...(this.updatedAt ? { updatedAt: this.updatedAt } : {}),
      ...(this.lastTrigger ? { lastTrigger: this.lastTrigger } : {}),
      ...(this.last ? { baselineFingerprint: this.last.fingerprint } : {}),
    };
  }

  /** Trigger-point sync: recompute; fingerprint unchanged -> baseline stays,
   * no event; changed -> emit tool_catalog_changed (first measurement only
   * establishes the baseline). Concurrent syncs serialize in arrival order. */
  sync(trigger: ToolCatalogTrigger, ctx: ToolCatalogChangeContext = {}): Promise<ToolCatalogSyncResult> {
    const run = this.syncing.then(() => this.syncNow(trigger, ctx));
    // a failed sync must not poison the chain (the next trigger still syncs)
    this.syncing = run.then(() => undefined, () => undefined);
    return run;
  }

  private async syncNow(trigger: ToolCatalogTrigger, ctx: ToolCatalogChangeContext): Promise<ToolCatalogSyncResult> {
    const catalog = buildToolCatalogFingerprint(await this.entries());
    const previous = this.last;
    this.last = catalog;
    this.updatedAt = this.deps.nowIso?.() ?? new Date().toISOString();
    this.lastTrigger = trigger;
    if (!previous) {
      return { changed: false, fingerprint: catalog.fingerprint, toolCount: catalog.toolCount };
    }
    if (previous.fingerprint === catalog.fingerprint) {
      return { changed: false, fingerprint: catalog.fingerprint, toolCount: catalog.toolCount };
    }
    const changeKind = isAdditiveToolCatalogChange(previous.toolHashes, catalog.toolHashes) ? 'additive' : 'breaking';
    const message = driftMessage(catalog, changeKind);
    const threadId = this.targetThread(ctx);
    if (!threadId) {
      // no thread to attach to (events PK is thread-scoped): the baseline has
      // advanced, the emission waits for the next change - never a fake frame
      return { changed: true, fingerprint: catalog.fingerprint, toolCount: catalog.toolCount, changeKind };
    }
    const ev = this.deps.bus.emit(
      threadId,
      'tool_catalog_changed',
      {
        fingerprint: catalog.fingerprint,
        toolCount: catalog.toolCount,
        changeKind,
        toolNames: catalog.toolNames.slice(0, 50),
        message,
        trigger,
      },
      { ...(ctx.turnId ? { turnId: ctx.turnId } : {}) },
    );
    return { changed: true, fingerprint: catalog.fingerprint, toolCount: catalog.toolCount, changeKind, emittedThreadId: threadId, eventSeq: ev.seq };
  }

  /** Explicit trigger attribution wins; otherwise the thread the shell is
   * currently showing (latest updated_at). */
  private targetThread(ctx: ToolCatalogChangeContext): string | undefined {
    if (ctx.threadId && this.deps.store.getThread(ctx.threadId)) return ctx.threadId;
    const latest = this.deps.store.listThreads()[0];
    return latest?.id;
  }
}

/** One-shot face for rigs without a wired monitor (pre-B7 in-process probes):
 * same computation, no baseline, no emission. */
export async function oneShotToolCatalogFace(
  getProvider?: () => McpToolProvider | undefined,
  getSkillRecords?: () => Promise<Array<{ name: string; kind: 'skill'; source: string; description?: string; version: string }>>,
): Promise<ToolCatalogFace> {
  const entries = await computeCatalogEntries(getProvider, getSkillRecords);
  const catalog = buildToolCatalogFingerprint(entries);
  return {
    fingerprint: catalog.fingerprint,
    toolCount: catalog.toolCount,
    toolNames: catalog.toolNames,
    entries: entries.map(({ name, kind, source, policy, version }) => ({
      name,
      kind,
      source,
      ...(policy ? { policy } : {}),
      ...(version ? { version } : {}),
    })),
  };
}

/** The observable catalog union (static allow-list face + provider records +
 * skills) - shared by the monitor and the one-shot face.
 * 技能域搬迁（2026-11-25）：skills 段经 getSkillRecords（skills-bridge 插件
 * 投影）惰性供段——JUSCITE_SKILLS=off 时插件 /list 面答降级空形状=本段为空，
 * 与原 disabled 早退同净效。 */
async function computeCatalogEntries(
  getProvider?: () => McpToolProvider | undefined,
  getSkillRecords?: () => Promise<Array<{ name: string; kind: 'skill'; source: string; description?: string; version: string }>>,
): Promise<ToolCatalogEntry[]> {
  const out: ToolCatalogEntry[] = [];
  for (const name of ALLOWED_TOOL_NAMES) out.push({ name, kind: 'tool', source: 'runtime' });
  const provider = getProvider?.();
  for (const record of provider?.recordsSnapshot() ?? []) {
    out.push({
      name: record.normalizedName,
      kind: 'tool',
      source: `mcp:${record.serverId}`,
      description: record.description,
      inputSchema: record.inputSchema,
      policy: record.policy,
    });
  }
  if (!skillsDisabledByConfig() && getSkillRecords) {
    for (const skill of await getSkillRecords()) {
      out.push({
        name: skill.name,
        kind: 'skill',
        source: skill.source,
        ...(skill.description ? { description: skill.description } : {}),
        version: skill.version,
      });
    }
  }
  return out;
}
