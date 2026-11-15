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
 * Architecture translation (single provider, kernel-configured catalog):
 *  - the catalog is the set of models this runtime serves; writeConfig
 *    declares EVERY entry under the provider (opencode.json models 多条目) so
 *    the kernel can actually run each of them;
 *  - the auto route maps to the original's own deterministic fallback tier
 *    (autoModelHeuristic ported verbatim). The router-model-call tier of the
 *    original ran a separate model API request; this runtime's conversation
 *    contract is kernel-only (M4 红线: 会话经 opencode 而非直连模型 API), so
 *    the deterministic tier IS the auto resolution here - per turn, over the
 *    turn prompt, exactly where the original applied its fallback.
 *
 * Default catalog ids are grounded in the upstream coding-plan /models list
 * (live-fetched 2026-11-16: glm-5.3 and glm-5.3-flash both served); override
 * with JUSCITE_MODEL_PRO / JUSCITE_MODEL_FLASH (see serve-entry).
 */

/** The model catalog this runtime serves (primary + pro + flash entries). */
export interface ModelCatalog {
  /** The resolved primary served model (existing servedModel env chain). */
  primary: string;
  /** /model pro target (default glm-5.3 - upstream verified 2026-11-16). */
  pro: string;
  /** /model flash target (default glm-5.3-flash - SPEC §10 default). */
  flash: string;
  /** Deduped entries writeConfig declares under the provider (opencode.json
   * models 多条目). Order-stable: primary first. */
  entries: string[];
}

/** Build the catalog from the resolved primary + optional env overrides.
 * `env` defaults to process.env (serve-entry passes the same process.env it
 * already resolved the primary from). */
export function resolveModelCatalog(primary: string, env: Record<string, string | undefined> = process.env): ModelCatalog {
  const pro = env.JUSCITE_MODEL_PRO?.trim() || 'glm-5.3';
  const flash = env.JUSCITE_MODEL_FLASH?.trim() || 'glm-5.3-flash';
  return { primary, pro, flash, entries: [...new Set([primary, pro, flash])] };
}

/** Kernel-facing model reference (session.prompt_async body.model shape,
 * SDK 1.19.5 SessionPromptAsyncData). providerID = the opencode.json provider
 * id (we own it - writeConfig providerName); modelID = a catalog entry. */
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
 * Unknown ids (shell preset ids like glm-4.5/kimi-k2 the provider does not
 * serve) clamp to the primary - the kernel never receives an unconfigured id
 * (FIX-15/BH-15 caliber: shell preset ids never reach the wire).
 */
export function resolveSelectionModel(token: string | undefined, catalog: ModelCatalog): KernelModelRef['modelID'] {
  const value = token?.trim() ?? '';
  if (!value) return catalog.primary;
  const lower = value.toLowerCase();
  if (lower === 'pro' || lower === 'deepseek-v4-pro') return catalog.pro;
  if (lower === 'flash' || lower === 'deepseek-flash' || lower === 'deepseek-v4-flash') return catalog.flash;
  if (lower === 'auto') return routeAutoModel('', catalog);
  const entry = catalog.entries.find((m) => m.toLowerCase() === lower);
  return entry ?? catalog.primary;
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
