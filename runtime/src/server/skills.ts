/**
 * D2 技能管理 (ROADMAP B4): the runtime HTTP face over the SAME SkillCatalog
 * the juscite-gui MCP skill quartet serves (tools/skill-catalog.ts shared
 * instance; see sharedSkillCatalog for the cross-process same-source
 * discipline - the packaged resources/skills tree as the read-only native
 * root, ~/.juscite/skills as the install target).
 *
 * Wire shapes are the original ones (juscite-Kun版 dist/server/routes/skills.js,
 * read 2026-11-16 for .tmp-bughunt/audit/named-caliber-2.md §4 D2):
 *   GET  /v1/skills          -> {enabled, roots, skills[], validationErrors[]}
 *                               (face disabled -> the original degraded empty
 *                               shape incl. lastActivations: [])
 *   POST /v1/skills/refresh  -> rescan then the same list shape; disabled
 *                               face -> 503 {error:'Skill refresh is not
 *                               available'}
 *   POST /v1/skills/install  -> {source_path, overwrite?} -> install + list
 *                               shape; disabled face -> 503 {error:'Skill
 *                               installation is not available'}; bad body /
 *                               missing source_path / refused install -> 400
 *                               {error}
 *   GET  /v1/skills/:id      -> full manifest entry (D2 详情面) or 404 not_found
 *
 * `skills[]` entries carry the manifest metadata the audit pins:
 * id/name/description?/version/root/legacy/source/triggers/allowedTools plus
 * priority (D2 work order). capabilities.skills follows the original
 * contracts/capabilities.js skillsCapabilityState (+ configuredRoots /
 * discoveredSkills).
 *
 * The "unavailable face" condition maps the original routes' method-presence
 * check (a runtime built without the skill module): here the face exists
 * unless config disables it - JUSCITE_SKILLS=off|0|false is the disabled
 * state, the observable contract of the original capabilities.skills.enabled
 * =false branch.
 */
import type { ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { RuntimeApiError } from '../contract/types.js';
import { detailOf, sharedSkillCatalog, skillsDisabledByConfig, summaryOf, type SkillDiagnostics } from '../tools/skill-catalog.js';
import { sharedSkillInjector, type SkillActivationRecord, type SkillInjectionSummary } from '../tools/skill-injection.js';
import type { ToolCatalogMonitor } from './tool-catalog.js';

function catalog(): SkillDiagnostics {
  return sharedSkillCatalog().diagnostics();
}

/** List body over a loaded catalog (original listSkills success shape). */
function listBody(diag: SkillDiagnostics) {
  return {
    enabled: diag.enabled,
    roots: diag.roots,
    skills: diag.skills.map(summaryOf),
    validationErrors: diag.validationErrors,
  };
}

/** Degraded shape (original listSkills fallback when the runtime has no skill
 * face - lastActivations stays part of the contract). */
const DEGRADED_LIST = {
  enabled: false,
  roots: [] as string[],
  skills: [] as never[],
  validationErrors: [] as never[],
  lastActivations: [] as never[],
};

function json(res: ServerResponse, status: number, body: unknown): void {
  const buf = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buf.length });
  res.end(buf);
}

export async function skillsListFace(): Promise<unknown> {
  if (skillsDisabledByConfig()) return { ...DEGRADED_LIST };
  await sharedSkillCatalog().ensureLoaded();
  return listBody(catalog());
}

export async function skillDetailFace(id: string): Promise<unknown> {
  if (skillsDisabledByConfig()) throw new RuntimeApiError('not_found', `skill ${id} not found`, 404);
  await sharedSkillCatalog().ensureLoaded();
  const skill = sharedSkillCatalog().load(id);
  if (!skill) throw new RuntimeApiError('not_found', `skill ${id} not found`, 404);
  return detailOf(skill);
}

export async function skillsRefreshFace(res: ServerResponse, toolCatalog?: ToolCatalogMonitor): Promise<undefined> {
  if (skillsDisabledByConfig()) {
    json(res, 503, { error: 'Skill refresh is not available' });
    return undefined;
  }
  await sharedSkillCatalog().refresh();
  // B7 工具目录变更: the skill set just changed - sync the fingerprint monitor
  // (unchanged trees stay silent inside sync; the event rides the monitor)
  await toolCatalog?.sync('refresh_skills');
  json(res, 200, listBody(catalog()));
  return undefined;
}

export async function skillsInstallFace(body: unknown, res: ServerResponse, toolCatalog?: ToolCatalogMonitor): Promise<undefined> {
  if (skillsDisabledByConfig()) {
    json(res, 503, { error: 'Skill installation is not available' });
    return undefined;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    json(res, 400, { error: 'Invalid JSON body' });
    return undefined;
  }
  const sourcePath = typeof (body as Record<string, unknown>).source_path === 'string'
    ? ((body as Record<string, unknown>).source_path as string).trim()
    : '';
  if (!sourcePath) {
    json(res, 400, { error: 'source_path is required' });
    return undefined;
  }
  const overwrite = (body as Record<string, unknown>).overwrite === true;
  try {
    await sharedSkillCatalog().installFromPath(resolve(sourcePath), overwrite);
  } catch (err) {
    // original runtime.installSkillRoot refusals (bad source, duplicate
    // without overwrite) are caller errors: 400 {error}, never a 500
    json(res, 400, { error: String((err as Error)?.message ?? err) });
    return undefined;
  }
  // B7 工具目录变更: an install grew the skill set - sync the monitor
  await toolCatalog?.sync('install_skill');
  // installFromPath rescans; answer with the fresh list (original returns
  // listSkills(runtime) after the install)
  json(res, 200, listBody(catalog()));
  return undefined;
}

/** GET /v1/runtime/info capabilities.skills block (original
 * contracts/capabilities.js skillsCapabilityState + counters).
 * Non-blocking by design (2026-11-17): the catalog load is kicked at module
 * init below, and this face NEVER awaits it - the shell's runtime-ensure
 * identity window on /v1/runtime/info is ~2s, and a cold first read that
 * waits for the real-tree scan (~1.7s measured, more under a just-installed
 * cold FS cache) made the watchdog kill freshly-started runtimes. Explicit
 * surfaces (GET /v1/skills etc.) keep the awaited ensureLoaded. */
export async function skillsCapabilityFace(): Promise<{
  status: 'available' | 'unavailable' | 'disabled';
  enabled: boolean;
  available: boolean;
  reason?: string;
  configuredRoots: number;
  discoveredSkills: number;
}> {
  if (skillsDisabledByConfig()) {
    return { status: 'disabled', enabled: false, available: false, reason: 'Skills are disabled by config', configuredRoots: 0, discoveredSkills: 0 };
  }
  const diag = catalog();
  const configuredRoots = diag.roots.length;
  const discoveredSkills = diag.skills.length;
  if (configuredRoots === 0) {
    return { status: 'disabled', enabled: false, available: false, reason: 'Skills are disabled by config', configuredRoots, discoveredSkills };
  }
  if (discoveredSkills > 0) {
    return { status: 'available', enabled: true, available: true, configuredRoots, discoveredSkills };
  }
  return { status: 'unavailable', enabled: true, available: false, reason: 'skill catalog still loading', configuredRoots, discoveredSkills };
}

// Module-init prewarm (fire-and-forget): the capability face above reads the
// shared catalog without awaiting, so the load must start as early as
// possible - this module is imported by the HTTP server at construction,
// before listen/ready, giving the scan a head start on the identity window.
void sharedSkillCatalog().ensureLoaded().catch(() => {});

/** D3 技能注入 diagnostics face for GET /v1/runtime/tools - the original
 * toolDiagnostics().skills block (runtime-factory.js: `skills:
 * skillRuntime.diagnostics()`), carrying the audit-pinned observability:
 * lastActivations[{skillId,reason,score}] + lastInjection
 * {activeSkillIds,injectedBytes,budgetBytes(24KB),blockedToolNames}. The
 * disabled face mirrors the original's no-skill-runtime fallback (lastInjection
 * absent until the first injection resolves). */
export interface SkillsToolDiagnostics {
  enabled: boolean;
  roots: string[];
  skills: ReturnType<typeof summaryOf>[];
  validationErrors: SkillDiagnostics['validationErrors'];
  lastActivations: SkillActivationRecord[];
  lastInjection?: SkillInjectionSummary;
}

export async function skillsToolDiagnosticsFace(): Promise<SkillsToolDiagnostics> {
  if (skillsDisabledByConfig()) {
    return { enabled: false, roots: [], skills: [], validationErrors: [], lastActivations: [] };
  }
  await sharedSkillCatalog().ensureLoaded();
  const diag = catalog();
  const injector = sharedSkillInjector().diagnostics();
  return {
    enabled: diag.enabled,
    roots: diag.roots,
    skills: diag.skills.map(summaryOf),
    validationErrors: diag.validationErrors,
    lastActivations: injector.lastActivations,
    ...(injector.lastInjection ? { lastInjection: injector.lastInjection } : {}),
  };
}
