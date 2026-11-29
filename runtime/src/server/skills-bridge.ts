/**
 * skills DSH 插件承接面桥（技能域搬迁 2026-11-25，主-5 小木作搬迁·登记单规则 4）。
 *
 * 原 runtime 过渡件 tools/skill-catalog.ts + tools/skill-injection.ts +
 * server/skills.ts 随技能域搬迁退役（承接=skills DSH 插件
 * /api/juscite-skills-catalog/* G2 exact 路由）。runtime 侧四个残余消费点经本
 * 桥重锚（#124 cases-bridge-read / 文书域 documents-bridge-read 只读缝同款
 * 姿态；本缝无磁盘数据面可直读——插件技能目录是内存态，故走 G2 柜台记录的
 * in-process fetch 投影，与 http-server 分派行同一调用式，零 TCP 回环、零新
 * 注册面）：
 *   1. capabilities.skills 块（/v1/runtime/info）→ GET /state（插件侧非阻塞，
 *      本桥不等待首载——原 skillsCapabilityFace 非阻塞姿态保持）；
 *   2. /v1/runtime/tools skills 块 → GET /diagnostics（插件侧 await 首载）；
 *   3. 委托 SkillResolver（PiDelegate opts.skills，D3 注入；#165 S2 起唯一执行核，
 *      旧 OpenCodeDelegate/CodexDelegate 消费面随旧核退役）
 *      → POST /resolve-turn（解析本身变异步=memory resolver 同款；失败=委托
 *      既有 fail-open：一条具名 stderr，注入跳过不破回合）；
 *   4. 工具目录指纹 skills 段（server/tool-catalog.ts）→ GET /list（挂载前/
 *      失败 = 空 skills 段，指纹少记不假发）。
 *
 * 插件未挂载（早期启动/挂载失败 fail-closed）= 缝不可用——各消费点具名降级，
 * 不冒充数据（capability 面 unavailable 'skills plugin face not mounted yet'）。
 *
 * SkillResolver/SkillResolution 结构类型随迁本文件（原 tools/skill-injection.ts
 * 导出面；「kept structural so probes can pass a stub」纪律不变——resolveTurn
 * 由同步改异步=memory resolver 既有形状，委托调用点 await 化同批）。
 *
 * @module server/skills-bridge
 */
import { RuntimeApiError } from '../contract/types.js';

// ---------------------------------------------------------------------------
// D3 注入结构类型（tools/skill-injection.ts 原导出面随迁；字段逐一同形）
// ---------------------------------------------------------------------------

export interface SkillActivationRecord {
  skillId: string;
  reason: string;
  score: number;
}

export interface SkippedSkill {
  skillId: string;
  /** 'active-limit' = matched but beyond the top-3 cut; 'budget' = instruction
   * text would push the block past the 24KB budget. */
  reason: 'active-limit' | 'budget';
  score: number;
}

/** 原 lastInjection 形状——审计点名的 D3 可观测字段。 */
export interface SkillInjectionSummary {
  activeSkillIds: string[];
  injectedBytes: number;
  budgetBytes: number;
  blockedToolNames: string[];
}

export interface SkillResolution {
  activeSkillIds: string[];
  activations: SkillActivationRecord[];
  instructions: string[];
  /** The exact text appended to the kernel prompt (instructions joined +
   * truncation annotation). Present only when something was injected. */
  injectionText?: string;
  /** Union of the injected skills' allowedTools (original allowedToolNames). */
  allowedToolNames?: string[];
  /** Catalog-wide allowedTools the injection did NOT open (original
   * blockedToolsFor) - diagnostics only, never a kernel deny decision. */
  blockedToolNames: string[];
  injectedBytes: number;
  budgetBytes: number;
  skipped: SkippedSkill[];
}

/** The seam PiDelegate consumes (opts.skills; #165 S2 起唯一执行核——旧
 * OpenCodeDelegate/CodexDelegate 消费面随旧核退役). Kept
 * structural so probes can pass a stub without importing the bridge class;
 * resolveTurn is async (plugin-face projection; memory resolver precedent). */
export interface SkillResolver {
  /** Catalog discovery is async (deep FS scan) - resolve once before matching. */
  ready(): Promise<void>;
  resolveTurn(input: { prompt: string; filePaths?: string[] }): Promise<SkillResolution>;
}

export const EMPTY_RESOLUTION: SkillResolution = {
  activeSkillIds: [],
  activations: [],
  instructions: [],
  blockedToolNames: [],
  injectedBytes: 0,
  budgetBytes: 24_000,
  skipped: [],
};

// ---------------------------------------------------------------------------
// G2 柜台 in-process 投影
// ---------------------------------------------------------------------------

/** G2 connection 柜台 exact Fetch 记录的结构投影（server↔host 只认结构，
 * DshPluginApiFace 既有姿态；本桥只消费 connectionResolve 一键）。 */
export interface DshSkillsRouteFace {
  connectionResolve(pathname: string):
    | { pluginId: string; path: string; methods: string[]; requestBody: 'buffered' | 'streaming'; fetch: (request: unknown) => Promise<unknown> }
    | undefined;
}

export type DshSkillsFaceSource = () => DshSkillsRouteFace | undefined;

/** in-process G2 调用（分派行同式）：Request 进/Response 出。未挂载 = 具名
 * skill_face_unmounted（调用方各自决定降级形状）。 */
async function callPluginRoute(
  source: DshSkillsFaceSource,
  pathname: string,
  init: { method: 'GET' | 'POST'; body?: unknown },
): Promise<{ status: number; body: any }> {
  const api = source();
  // G2 柜台 exact 表按 path（无 query）精确匹配——query 只进 Request URL
  const barePath = pathname.split('?')[0] ?? pathname;
  const g2 = api?.connectionResolve(barePath);
  if (!g2) {
    throw new RuntimeApiError('capability_unavailable', `skills plugin route ${barePath} not mounted (dsh plugins manifest absent or plugin failed)`, 503);
  }
  const response = (await g2.fetch(new Request(`http://juscite.invalid${pathname}`, {
    method: init.method,
    headers: init.body !== undefined ? { 'content-type': 'application/json' } : {},
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  }))) as Response;
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  return { status: response.status, body };
}

/** capabilities.skills 块（原 skillsCapabilityFace 形状逐字段；插件侧 /state
 * 非阻塞同姿态——本面永不等待首载，冷读显 unavailable）。 */
export async function skillsCapabilityFace(
  source: DshSkillsFaceSource,
): Promise<{
  status: 'available' | 'unavailable' | 'disabled';
  enabled: boolean;
  available: boolean;
  reason?: string;
  configuredRoots: number;
  discoveredSkills: number;
}> {
  try {
    const { body } = await callPluginRoute(source, '/api/juscite-skills-catalog/state', { method: 'GET' });
    return body;
  } catch (err) {
    return {
      status: 'unavailable',
      enabled: true,
      available: false,
      reason: `skills plugin face not mounted yet (${String((err as Error)?.message ?? err)})`,
      configuredRoots: 0,
      discoveredSkills: 0,
    };
  }
}

export interface SkillsToolDiagnostics {
  enabled: boolean;
  roots: string[];
  skills: Array<{
    id: string;
    name: string;
    description?: string;
    version: string;
    root: string;
    legacy: boolean;
    source: string;
    triggers: unknown;
    allowedTools: string[];
    priority: number;
  }>;
  validationErrors: unknown[];
  lastActivations: SkillActivationRecord[];
  lastInjection?: SkillInjectionSummary;
}

/** /v1/runtime/tools 的 skills 块（原 skillsToolDiagnosticsFace 形状逐字段；
 * 插件侧 await 首载；缝不可用 = 诚实空形状，不冒充加载完成）。 */
export async function skillsToolDiagnosticsFace(source: DshSkillsFaceSource): Promise<SkillsToolDiagnostics> {
  try {
    const { body } = await callPluginRoute(source, '/api/juscite-skills-catalog/diagnostics', { method: 'GET' });
    return body;
  } catch {
    return { enabled: false, roots: [], skills: [], validationErrors: [], lastActivations: [] };
  }
}

/** 工具目录指纹 skills 段（原 computeCatalogEntries 的 sharedSkillCatalog 段
 * 重锚）：挂载后读插件 /list；挂载前/失败 = 空（指纹少记不假发；挂载完成后的
 * 下一触发点自然补齐）。 */
export async function skillsCatalogRecords(
  source: DshSkillsFaceSource,
): Promise<Array<{ name: string; kind: 'skill'; source: string; description?: string; version: string }>> {
  try {
    const { body } = await callPluginRoute(source, '/api/juscite-skills-catalog/list', { method: 'GET' });
    return (Array.isArray(body?.skills) ? body.skills : []).map((skill: any) => ({
      name: String(skill.id),
      kind: 'skill' as const,
      source: `skill:${skill.source}`,
      ...(typeof skill.description === 'string' ? { description: skill.description } : {}),
      version: String(skill.version ?? ''),
    }));
  } catch {
    return [];
  }
}

/** 目录重扫缝（B7 changed-face 消费；原 sharedSkillCatalog().refresh() 同语义
 * 重锚）：refresh_skills/install_skill 触发时让插件目录单例重扫盘上真值（外部
 * 变更者写盘后经 /v1/runtime/tool-catalog/changed 通知——目录真源在插件，重扫
 * 必须也在插件）；插件未挂载/缝不可用 = 跳过重扫（指纹读现态不假发），返回
 * false 供调用侧具名记账。 */
export async function skillsCatalogRescan(source: DshSkillsFaceSource): Promise<boolean> {
  try {
    // ?notify=0：重扫不再回环通知（调用方=changed-face 本身——通知↔重扫不互递归）
    await callPluginRoute(source, '/api/juscite-skills-catalog/refresh?notify=0', { method: 'POST' });
    return true;
  } catch {
    return false;
  }
}

/** D3 注入缝（原 sharedSkillInjector 的委托侧重锚）：SkillResolver 结构面
 * 逐字段保持（resolveTurn 同步改异步 = memory resolver 既有形状）；ready() 走
 * /diagnostics（await 首载），resolveTurn() 走 /resolve-turn。 */
export function pluginSkillResolver(source: DshSkillsFaceSource): SkillResolver {
  return {
    async ready(): Promise<void> {
      // 首载等待（原 injector.ready() 语义）；挂载失败 = 抛——委托 fail-open
      // 跳过本回合注入（具名 stderr，原姿态）。
      await callPluginRoute(source, '/api/juscite-skills-catalog/diagnostics', { method: 'GET' });
    },
    async resolveTurn(input: { prompt: string; filePaths?: string[] }): Promise<SkillResolution> {
      const { body } = await callPluginRoute(source, '/api/juscite-skills-catalog/resolve-turn', {
        method: 'POST',
        body: { prompt: input.prompt, ...(input.filePaths ? { filePaths: input.filePaths } : {}) },
      });
      return body;
    },
  };
}
