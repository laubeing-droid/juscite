/**
 * A3+K1 模型面 (ROADMAP B7, 2026-11-16): the model catalog, the shell
 * selection-token mapping (/model auto|pro|flash) and the two read-face
 * helpers that keep thread list/detail consistent (FIX-15 caliber).
 *
 * Original semantics (read-only forensics, logic ported not copied):
 *  - the shell IM command maps pro→"deepseek-v4-pro", flash→"deepseek-flash",
 *    auto→"auto" and forwards ANY other token verbatim
 *    (packaged shell out/main/index.cjs parseClawCommand :7410-7433);
 *  - the composer/turn bodies carry the selection on POST /v1/threads
 *    (body.model) and POST /v1/threads/:id/turns (body.model,
 *    out/main/index.cjs runPrompt :9941-:9960, AppShell sendUserMessage :4762);
 *  - the agent loop resolved the turn model PER TURN: a fixed selection rides
 *    as-is, "auto" routes each turn via a best-effort classifier with a
 *    deterministic keyword heuristic as its production fallback
 *    (juscite-Kun版/juscite/dist/loop/agent-loop.js resolveTurnModel :4473-4506,
 *    auto-model-router.js autoModelHeuristic :60-84).
 *
 * Architecture translation (catalog; #165 S2 起由 Pi 供应商按设置快照实跑):
 *  - the catalog is the set of models this runtime serves (Pi resolves each
 *    turn's provider stream from the settings snapshot; 旧核 writeConfig 把
 *    多条目写进 opencode.json models 的面已随 #165 S2 清退退役);
 *  - the auto route maps to the original's own deterministic fallback tier
 *    (autoModelHeuristic ported verbatim). The router-model-call tier of the
 *    original ran a separate model API request; 旧核 conversation 契约
 *    （M4 红线「会话经内核而非直连模型 API」）随 #165 S2 退役——现契约=
 *    runtime 内 Pi Agent 经 pi-ai 官方流直连配置供应商, so
 *    the deterministic tier IS the auto resolution here - per turn, over the
 *    turn prompt, exactly where the original applied its fallback.
 *
 * Default catalog ids are grounded in the upstream coding-plan /models list
 * (live-fetched 2026-11-16: glm-5.3 and glm-5.3-flash both served); override
 * with JUSCITE_MODEL_PRO / JUSCITE_MODEL_FLASH (see serve-entry).
 */

import { RuntimeApiError, type TurnThinkingLevel } from '../contract/types.js';

/** P13-W06（A1122/A0920）：模型能力声明（未声明=不可用，不靠名称自报）。 */
export interface ModelCapabilities {
  vision?: boolean;
  structured?: boolean;
  thinking?: TurnThinkingLevel[];
}

/** 多服务商模型目录条目（model-face 扩展：真实 (providerID, modelID) 身份）。 */
export interface CatalogProviderModel {
  modelID: string;
  enabled?: boolean;
  capabilities?: ModelCapabilities;
}

export interface CatalogProvider {
  providerID: string;
  label?: string;
  baseUrl?: string;
  /** 独立凭据的环境变量名（凭据值永不入目录/日志）。 */
  apiKeyEnv?: string;
  endpointFormat?: string;
  enabled?: boolean;
  models: CatalogProviderModel[];
}

/** The model catalog this runtime serves (primary + pro + flash entries). */
export interface ModelCatalog {
  /** The resolved primary served model (existing servedModel env chain). */
  primary: string;
  profileId?: string;
  /** /model pro target (default glm-5.3 - upstream verified 2026-11-16). */
  pro: string;
  /** /model flash target (default glm-5.3-flash - SPEC §10 default). */
  flash: string;
  /** Deduped catalog entries (旧核 writeConfig→opencode.json models 多条目
   * 写入面随 #165 S2 退役；现=服务目录去重集). Order-stable: primary first. */
  entries: string[];
  /** P13-W06（A1122）：多服务商分组目录（缺省=单 provider 旧语义）。 */
  providers?: CatalogProvider[];
}

const THINKING_LEVELS: readonly TurnThinkingLevel[] = ['off', 'low', 'high', 'max'];

function normalizeCapabilities(raw: unknown): ModelCapabilities | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const value = raw as Record<string, unknown>;
  const result: ModelCapabilities = {};
  if (value.vision === true) result.vision = true;
  if (value.structured === true) result.structured = true;
  if (Array.isArray(value.thinking)) {
    const levels = [...new Set(value.thinking.filter((item): item is TurnThinkingLevel =>
      typeof item === 'string' && (THINKING_LEVELS as readonly string[]).includes(item)))];
    result.thinking = levels;
  }
  return result;
}

function parseCatalogProviders(env: Record<string, string | undefined>): CatalogProvider[] | undefined {
  const raw = env.JUSCITE_MODEL_PROVIDERS?.trim();
  if (!raw) return undefined;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return undefined; }
  const list = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { providers?: unknown }).providers) ? (parsed as { providers: unknown[] }).providers : undefined);
  if (!list) return undefined;
  const providers: CatalogProvider[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const providerID = typeof row.providerID === 'string' ? row.providerID.trim() : typeof row.id === 'string' ? row.id.trim() : '';
    if (!providerID) continue;
    const models: CatalogProviderModel[] = [];
    for (const item of Array.isArray(row.models) ? row.models : []) {
      if (!item || typeof item !== 'object') continue;
      const modelRow = item as Record<string, unknown>;
      const modelID = typeof modelRow.modelID === 'string' ? modelRow.modelID.trim() : typeof modelRow.id === 'string' ? modelRow.id.trim() : '';
      if (!modelID) continue;
      const capabilities = normalizeCapabilities(modelRow.capabilities);
      models.push({
        modelID,
        ...(modelRow.enabled === false ? { enabled: false } : {}),
        ...(capabilities ? { capabilities } : {}),
      });
    }
    providers.push({
      providerID,
      ...(typeof row.label === 'string' && row.label.trim() ? { label: row.label.trim() } : {}),
      ...(typeof row.baseUrl === 'string' && row.baseUrl.trim() ? { baseUrl: row.baseUrl.trim() } : {}),
      ...(typeof row.apiKeyEnv === 'string' && row.apiKeyEnv.trim() ? { apiKeyEnv: row.apiKeyEnv.trim() } : {}),
      ...(typeof row.endpointFormat === 'string' && row.endpointFormat.trim() ? { endpointFormat: row.endpointFormat.trim() } : {}),
      ...(row.enabled === false ? { enabled: false } : {}),
      models,
    });
  }
  return providers.length ? providers : undefined;
}

/** P13-W06（A1122）：能力声明查询；未声明的能力一律按不可用返回（不启图像/结构化）。 */
export function capabilitiesForModel(catalog: ModelCatalog, providerID: string | undefined, modelID: string): Required<Pick<ModelCapabilities, 'vision' | 'structured'>> & { thinking: TurnThinkingLevel[] } {
  const provider = catalog.providers?.find((row) => row.providerID === (providerID ?? 'juscite-pi') && row.enabled !== false);
  const model = provider?.models.find((row) => row.modelID === modelID && row.enabled !== false);
  const caps = model?.capabilities;
  return {
    vision: caps?.vision === true,
    structured: caps?.structured === true,
    thinking: Array.isArray(caps?.thinking) ? [...caps.thinking] : [],
  };
}

/** P13-W06（A1122/A0920）：选择 token → (providerID, modelID)；旧 auto/pro/flash
 * 与 profile::model 语义不变（默认 provider），providerID::modelID 选择具名 provider。 */
export function resolveProviderSelection(token: string | undefined, catalog: ModelCatalog): { providerID: string; modelID: string } {
  const value = token?.trim() ?? '';
  const separator = value.indexOf('::');
  if (separator > 0 && catalog.providers?.length) {
    const prefix = value.slice(0, separator);
    const rest = value.slice(separator + 2);
    const provider = catalog.providers.find((row) => row.providerID === prefix && row.enabled !== false
      && row.models.some((model) => model.modelID === rest && model.enabled !== false));
    if (provider) return { providerID: provider.providerID, modelID: rest };
  }
  const modelID = resolveSelectionModel(token, catalog);
  const provider = catalog.providers?.find((row) => row.enabled !== false && row.models.some((model) => model.modelID === modelID && model.enabled !== false));
  return { providerID: provider?.providerID ?? 'juscite-pi', modelID };
}

/** Build the catalog from the resolved primary + optional env overrides.
 * `env` defaults to process.env (serve-entry passes the same process.env it
 * already resolved the primary from). */
export function resolveModelCatalog(primary: string, env: Record<string, string | undefined> = process.env): ModelCatalog {
  const profileId = env.JUSCITE_MODEL_PROFILE_ID?.trim();
  const models = env.JUSCITE_MODEL_PROFILE_MODELS;
  const google = env.JUSCITE_ENDPOINT_FORMAT?.trim().toLowerCase() === 'google';
  if (google && !primary) return { primary, pro: '', flash: '', entries: [] };
  const scoped = models !== undefined || google;
  const saved = models?.split('\n').map(model => model.trim()).filter(Boolean) ?? [];
  const pro = env.JUSCITE_MODEL_PRO?.trim() || (scoped ? primary : 'glm-5.3');
  const flash = env.JUSCITE_MODEL_FLASH?.trim() || (scoped ? primary : 'glm-5.3-flash');
  const providers = parseCatalogProviders(env);
  return { primary, pro, flash, ...(profileId ? { profileId } : {}), entries: [...new Set([primary, pro, flash, ...saved])], ...(providers ? { providers } : {}) };
}

/**
 * A1 (2026-11-17, ISSUES-04/05/06 root): the shell passes its settings-page
 * 默认模型 residue straight through JUSCITE_MODEL (live evidence: the slot
 * held "gpt-5-6-sol" — an id no provider serves — and every default-model
 * turn died on zhipu 400 1211 模型不存在). The provider identity is decided
 * by the BASE URL the runtime actually calls, not by the settings-page
 * attribution label, so the clamp keys off the same host table:
 *   - a known provider (host match): JUSCITE_MODEL must be in that
 *     provider's CURRENT served set, else it is a residue value → clamped to
 *     the provider's verified default, with a named stderr note upstream
 *     (serve-entry). JUSCITE_MODEL_PRO/FLASH stay the explicit override path.
 *   - an unknown provider (self-hosted/one-api gateways): today's trust
 *     behavior unchanged — we cannot know their served set.
 * Current sets are grounded in the upstream coding-plan /models list
 * (live-fetched 2026-11-16: glm-5.3 + glm-5.3-flash served) and may be
 * extended as the plan ships new tiers.
 */
export interface ProviderIdentity {
  /** baseURL host this identity keys on ("open.bigmodel.cn"). */
  host: string;
  /** Human-facing provider name (logs / info face). */
  name: string;
  /** The provider's CURRENT served model ids (exact-match, lowercase set). */
  currentModels: string[];
  /** Clamp target when the configured model is not in currentModels. */
  defaultModel: string;
}

const PROVIDER_IDENTITIES: ProviderIdentity[] = [
  {
    host: 'open.bigmodel.cn',
    name: 'zhipu-coding-plan',
    currentModels: ['glm-5.3-flash', 'glm-5.3'],
    defaultModel: 'glm-5.3-flash',
  },
  // #165 S2（#132 设置/实发一致）：DeepSeek 端点同样在钳制表内——壳 deepseek
  // 预设（shared/model-providers.ts currentModels 面 + 历史别名 deepseek-chat/
  // deepseek-reasoner 已被壳归一收敛为 deepseek-flash）之外的残留 id 收敛到
  // deepseek-flash；JUSCITE_MODEL_PRO/FLASH 仍是显式覆盖路径。
  {
    host: 'api.deepseek.com',
    name: 'deepseek',
    currentModels: ['deepseek-flash', 'deepseek-v4-pro'],
    defaultModel: 'deepseek-flash',
  },
];

/** Resolve the provider identity from the base URL host (undefined = unknown
 * provider - no clamp table applies). */
export function providerIdentityForBaseUrl(baseUrl: string): ProviderIdentity | undefined {
  let host = '';
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  return PROVIDER_IDENTITIES.find((p) => p.host === host);
}

/**
 * Clamp the shell-provided model against the provider's current served set.
 * Returns the model to actually serve plus whether a clamp happened (the
 * caller emits the named stderr note - this function stays pure). Unknown
 * provider or a current member passes through untouched.
 */
export function clampProviderModel(model: string, identity: ProviderIdentity | undefined): { model: string; clamped: boolean } {
  const value = model.trim();
  if (!identity) return { model: value, clamped: false };
  if (identity.currentModels.includes(value.toLowerCase())) return { model: value, clamped: false };
  return { model: identity.defaultModel, clamped: true };
}

/** Kernel-facing model reference (历史形状锚：旧核 session.prompt_async body.model /
 * SDK 1.19.5 SessionPromptAsyncData，随 #165 S2 退役；Pi 路径模型引用由
 * pi-delegate 按设置快照解析). providerID = 旧核 opencode.json provider id；
 * modelID = a catalog entry. */
export interface KernelModelRef {
  providerID: string;
  modelID: string;
}

/**
 * Resolve a turn's model reference from the shell selection token.
 * Accepts BOTH the raw IM command tokens (auto|pro|flash, the parseClawCommand
 * surface before its deepseek aliasing) and the aliased composer ids
 * (deepseek-v4-pro / deepseek-flash / deepseek-v4-flash). "auto" must be
 * routed over a prompt - use routeAutoModel for that leg; passing "auto" here
 * (e.g. a thread row that persisted the selection) resolves to the
 * deterministic flash tier, which is the original heuristic's base case.
 * An explicit selection resolves only within the active configured model set.
 */
export function resolveSelectionModel(token: string | undefined, catalog: ModelCatalog): KernelModelRef['modelID'] {
  let value = token?.trim() ?? '';
  if (!value) return catalog.primary;
  const separator = value.indexOf('::');
  if (separator > 0) {
    if (value.slice(0, separator) !== catalog.profileId || !catalog.entries.includes(value.slice(separator + 2))) {
      throw new RuntimeApiError('conflict', 'model_selection_unavailable', 409);
    }
    return value.slice(separator + 2);
  }
  if (catalog.entries.includes(value)) return value;
  const lower = value.toLowerCase();
  if (lower === 'pro' || lower === 'deepseek-v4-pro') return catalog.pro;
  if (lower === 'flash' || lower === 'deepseek-flash' || lower === 'deepseek-v4-flash') return catalog.flash;
  if (lower === 'auto') return routeAutoModel('', catalog);
  const entry = catalog.entries.find((m) => m.toLowerCase() === lower);
  if (!entry) throw new RuntimeApiError('conflict', 'model_selection_unavailable', 409);
  return entry;
}

/**
 * Per-turn auto route - the original resolveTurnModel's "auto" leg, resolved
 * over THIS turn's prompt (agent-loop.js resolveTurnModel runs inside the
 * per-turn loop). Ported autoModelHeuristic (auto-model-router.js:60-84):
 * default flash; pro only for a strong complex-engineering signal AND a long
 * input ("pro costs ~3x and is only worth it for clearly complex,
 * engineering-heavy tasks" - original comment). Legal Q&A can be long without
 * being pro-worthy - the keyword+length conjunction keeps that property.
 */
export function routeAutoModel(prompt: string, catalog: ModelCatalog): string {
  const lower = prompt.toLowerCase();
  const strongComplexKeywords = [
    'refactor',
    'architecture',
    'debug',
    'migrate',
    'optimize',
    'rewrite',
    'implement',
    'large codebase',
    '整个项目',
    '重构',
    '架构设计',
  ];
  const hasStrongSignal = strongComplexKeywords.some((keyword) => lower.includes(keyword));
  return hasStrongSignal && [...prompt].length > 800 ? catalog.pro : catalog.flash;
}

/**
 * The thread-row model face shared by GET /v1/threads (list) and
 * GET /v1/threads/:id (detail) - the FIX-15 invariant upgraded to the
 * catalog: a row carrying a catalog member reports THAT member (both faces
 * identically); a legacy/pre-pin preset row ("glm-4.5"/"glm-4-air"), the
 * "auto" selection or an empty row all report the primary. Two faces call
 * this same function, so they can never drift again.
 */
export function threadModelFace(rowModel: string | undefined | null, catalog: ModelCatalog): string {
  const value = rowModel?.trim() ?? '';
  if (!value) return catalog.primary;
  return catalog.entries.find((m) => m.toLowerCase() === value.toLowerCase()) ?? catalog.primary;
}
