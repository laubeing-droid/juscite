/**
 * A9 计划模式 - the shared GUI plan contract (logic rewrite of the original
 * juscite-Kun版 dist/shared/gui-plan.js; the renderer remains the canonical
 * owner of the public surface - the packaged shell's PlanPanel/isPlanOutput
 * read exactly these values).
 *
 * Consumers in this runtime:
 *  - turn-manager.ts: validates the renderer-advertised guiPlan turn context
 *    (original GuiPlanContextSchema, contracts/turns.js:24-36) before the turn
 *    row persists it;
 *  - gui-tools.ts: resolves the owning turn's reserved plan context for the
 *    MCP executor (gui-tool-context face);
 *  - tools/mcp-server.ts create_plan: reserved-context parity resolution
 *    (original resolveReservedTarget) + free-form allocation.
 */

export const GUI_PLAN_RELATIVE_DIR = '.juscitesdd/plan';
export const GUI_PLAN_LEGACY_RELATIVE_DIR = '.deepseekgui/plan';
export const GUI_PLAN_ACCEPTED_RELATIVE_DIRS = [GUI_PLAN_RELATIVE_DIR, GUI_PLAN_LEGACY_RELATIVE_DIR] as const;

export const CREATE_PLAN_TOOL_NAME = 'create_plan';

export type GuiPlanOperation = 'draft' | 'refine';

/** The renderer-advertised plan context riding StartTurnRequest.guiPlan
 * (original GuiPlanContextSchema). Persisted on the turn row as gui_plan JSON
 * and echoed by the turn wire face (toContractTurn). */
export interface GuiPlanContext {
  operation: GuiPlanOperation;
  workspaceRoot: string;
  relativePath: string;
  planId: string;
  sourceRequest?: string;
  title?: string;
}

const normalizeSlashes = (value: string) => value.replaceAll('\\', '/').replace(/\/+/g, '/').replace(/^\.\//, '');

export function isGuiPlanRelativePath(value: string): boolean {
  const normalized = normalizeSlashes(value).toLowerCase();
  if (!normalized.endsWith('.md')) return false;
  const matchedDir = GUI_PLAN_ACCEPTED_RELATIVE_DIRS.find((dir) => normalized.startsWith(`${dir}/`));
  if (!matchedDir) return false;
  const rest = normalized.slice(matchedDir.length + 1);
  if (!rest || rest.includes('/')) return false;
  return !rest.split('/').some((part) => part === '..');
}

export function isGuiPlanCurrentRelativePath(value: string): boolean {
  const normalized = normalizeSlashes(value).toLowerCase();
  if (!normalized.endsWith('.md')) return false;
  if (!normalized.startsWith(`${GUI_PLAN_RELATIVE_DIR}/`)) return false;
  const rest = normalized.slice(GUI_PLAN_RELATIVE_DIR.length + 1);
  if (!rest || rest.includes('/')) return false;
  return !rest.split('/').some((part) => part === '..');
}

export function toGuiPlanRelativePath(raw: string): string {
  return normalizeSlashes(raw).replace(/\/+$/, '');
}

export function buildGuiPlanId(workspaceRoot: string, relativePath: string): string {
  return `${workspaceRoot.replaceAll('\\', '/').replace(/\/+$/, '')}:${normalizeSlashes(relativePath).toLowerCase()}`;
}

export function guiPlanWorkspaceMatches(actual: string | undefined, expected: string): boolean {
  if (typeof actual !== 'string') return false;
  return actual.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase() === expected.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
}

export function buildPlanRelativePath(featureName: string, suffix?: number): string {
  const safeSuffix = typeof suffix === 'number' && suffix > 1 ? `-${Math.floor(suffix)}` : '';
  return `${GUI_PLAN_RELATIVE_DIR}/${featureName}${safeSuffix}.md`;
}

export function nextAvailablePlanRelativePath(featureName: string, existingRelativePaths: Iterable<string>, maxAttempts = 50): string {
  const existing = new Set([...existingRelativePaths]);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const candidate = buildPlanRelativePath(featureName, attempt);
    if (!existing.has(candidate)) return candidate;
  }
  return buildPlanRelativePath(`${featureName}-${Date.now()}`);
}

/**
 * Validate the wire guiPlan context (original GuiPlanContextSchema semantics).
 * Returns the normalized context or the list of issues (caller maps them to
 * a 400 validation_error).
 */
export function validateGuiPlanContext(input: unknown): { ok: true; context: GuiPlanContext } | { ok: false; issues: string[] } {
  const issues: string[] = [];
  const raw = (input ?? {}) as Record<string, unknown>;
  const operation = raw.operation;
  if (operation !== 'draft' && operation !== 'refine') issues.push('operation must be "draft" or "refine"');
  const workspaceRoot = typeof raw.workspaceRoot === 'string' ? raw.workspaceRoot.trim() : '';
  if (!workspaceRoot) issues.push('workspaceRoot is required');
  const relativePath = typeof raw.relativePath === 'string' ? raw.relativePath.trim() : '';
  if (!relativePath || !isGuiPlanRelativePath(relativePath)) {
    issues.push('relativePath must be a direct Markdown file under .juscitesdd/plan');
  }
  const planId = typeof raw.planId === 'string' ? raw.planId.trim() : '';
  if (!planId) issues.push('planId is required');
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    context: {
      operation: operation as GuiPlanOperation,
      workspaceRoot,
      relativePath: toGuiPlanRelativePath(relativePath),
      planId,
      ...(typeof raw.sourceRequest === 'string' && raw.sourceRequest ? { sourceRequest: raw.sourceRequest } : {}),
      ...(typeof raw.title === 'string' && raw.title ? { title: raw.title } : {}),
    },
  };
}
