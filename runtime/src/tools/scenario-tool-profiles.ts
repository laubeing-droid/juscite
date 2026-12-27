/**
 * Scenario-based minimal progressive tool exposure (Stage 1 / S2-T1).
 *
 * Pure, table-driven selection of high-frequency read-only DSH plugin tools
 * exposed by default on turn 1 when `PiToolCatalog.liveDirectory()` activates
 * progressive discovery (`ownedCount > 60` or `JUSCITE_PROGRESSIVE_TOOLS=on`).
 *
 * Hard invariants:
 * - Zero deletions from the registered 363-tool catalog or allow-list.
 * - Zero approval loosening: only records whose live `policy === 'auto'` are
 *   eligible; `on-request` and `never` tools NEVER enter default exposure.
 * - EXACT-NAME discipline: explicit name tables only, no prefix guessing.
 */
import type { DshCatalogToolRecord } from '../host/dsh/host.js';

export type ToolExposureScenario = 'general' | 'case_bound' | 'plan_general' | 'plan_case';

export interface ScenarioExposureContext {
  mode: string;
  hasCaseId: boolean;
  isPlanMode?: boolean;
}

export type ScenarioToolRecord = Pick<DshCatalogToolRecord, 'name' | 'module' | 'policy'>;

export interface ToolExposureMetrics {
  toolCount: number;
  schemaBytes: number;
  estimatedTokens: number;
}

export interface ToolSchemaLike {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
  inputSchema?: Record<string, unknown>;
}

/** Lean read-only core needed even in planning mode (statute/citation/template/skills). */
const PLAN_GENERAL_READONLY: readonly string[] = [
  'statute_lookup',
  'citation_verify',
  'jurisdiction_list',
  'readonly_search_statutes',
  'readonly_verify',
  'resolve_legal_document_template',
  'knowledge_materials_search',
  'search_skills',
  'load_skill',
];

/** Additional read-only tools for general agent turns (doc read, research status/report). */
const GENERAL_EXTRA_READONLY: readonly string[] = [
  'jurisdiction_get',
  'pkulaw_status',
  'legal_research_status',
  'legal_research_report',
  'readonly_search',
  'readonly_outline',
  'docx_read',
  'pdf_outline',
];

/** Case-bound read-only overview/material tools needed in plan mode on a bound case. */
const PLAN_CASE_EXTRA_READONLY: readonly string[] = [
  'case_documents_list',
  'case_documents_read',
  'readonly_case_overview',
  'readonly_documents',
  'readonly_evidence',
  'workspace_list',
  'agent_current_case_retrieval',
];

/** Additional case-bound read-only tools for full case agent turns. */
const CASE_EXTRA_READONLY: readonly string[] = [
  'case_document_find',
  'workspace_read',
];

export const SCENARIO_TOOL_PROFILES: Readonly<Record<ToolExposureScenario, ReadonlySet<string>>> = {
  plan_general: new Set(PLAN_GENERAL_READONLY),
  general: new Set([...PLAN_GENERAL_READONLY, ...GENERAL_EXTRA_READONLY]),
  plan_case: new Set([...PLAN_GENERAL_READONLY, ...PLAN_CASE_EXTRA_READONLY]),
  case_bound: new Set([
    ...PLAN_GENERAL_READONLY,
    ...GENERAL_EXTRA_READONLY,
    ...PLAN_CASE_EXTRA_READONLY,
    ...CASE_EXTRA_READONLY,
  ]),
};

/** Deterministically map turn context to one of the four exposure scenarios. */
export function resolveToolExposureScenario(context: ScenarioExposureContext): ToolExposureScenario {
  const plan = context.isPlanMode === true || context.mode === 'plan';
  if (plan) return context.hasCaseId ? 'plan_case' : 'plan_general';
  return context.hasCaseId ? 'case_bound' : 'general';
}

/**
 * Select the turn-1 default progressive DSH tool names for the current scenario.
 * Enforces `record.policy === 'auto'` in code so write/on-request/never tools
 * can never leak into default exposure even if a plugin tightens policy later.
 */
export function selectDefaultProgressiveTools(
  records: readonly ScenarioToolRecord[],
  context: ScenarioExposureContext,
): ReadonlySet<string> {
  const scenario = resolveToolExposureScenario(context);
  const allowlist = SCENARIO_TOOL_PROFILES[scenario];
  const selected = new Set<string>();
  for (const record of records) {
    if (record.policy !== 'auto') continue;
    if (allowlist.has(record.name)) selected.add(record.name);
  }
  return selected;
}

/** Format `load_tools` description showing remaining unloaded tools per owner. */
export function formatLoadToolsDescription(
  owners: ReadonlyMap<string, readonly string[]>,
  shownNames: ReadonlySet<string>,
  loadedOwners: ReadonlySet<string>,
): string {
  const parts: string[] = [];
  for (const [owner, names] of owners) {
    if (loadedOwners.has(owner)) {
      parts.push(`${owner} (loaded, ${names.length} tools)`);
      continue;
    }
    const hidden = names.reduce((acc, name) => acc + (shownNames.has(name) ? 0 : 1), 0);
    if (hidden === names.length) {
      parts.push(`${owner} (${names.length} tools)`);
    } else if (hidden === 0) {
      parts.push(`${owner} (all ${names.length} tools visible)`);
    } else {
      parts.push(`${owner} (${hidden} more of ${names.length} tools)`);
    }
  }
  return 'Show a group of existing tools on the next request. ' + parts.join(', ');
}

/** Measure exact tool count and UTF-8 JSON schema bytes for before/after telemetry. */
export function measureToolExposure(decls: readonly ToolSchemaLike[]): ToolExposureMetrics {
  let schemaBytes = 0;
  for (const decl of decls) {
    const payload = JSON.stringify({
      name: decl.name,
      description: decl.description,
      parameters: decl.parameters ?? decl.inputSchema ?? { type: 'object' },
    });
    schemaBytes += Buffer.byteLength(payload, 'utf8');
  }
  return {
    toolCount: decls.length,
    schemaBytes,
    estimatedTokens: Math.ceil(schemaBytes / 4),
  };
}
