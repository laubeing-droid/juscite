/**
 * B3 skill tools catalog - discovery / search / load / refresh / install for
 * the four model-facing skill tools (search_skills / load_skill /
 * refresh_skills / install_skill).
 *
 * Semantics ported (logic rewritten; no reference file copied) from the
 * original runtime: juscite-Kun版 dist/skills/skill-runtime.js and
 * dist/adapters/tool/builtin-skill-tools.js (read 2026-11-15 for
 * docs/audit/named-caliber-1.md §B1 per-tool shape table):
 *  - roots: the packaged `resources/skills` tree (the "原版 93 技能" tree; its
 *    nested case libraries are discovered at depth 5 exactly like the
 *    original) is a READ-ONLY native root; `~/.juscite/skills` is the
 *    supplemental user root (written only by install_skill);
 *  - discovery reads `skill.json` (strict manifest) or legacy `SKILL.md`
 *    (frontmatter + optional supplemental manifest fields);
 *  - search scoring: explicit mention > command trigger > promptPattern >
 *    keyword overlap; native ranks before supplemental; limit default 20,
 *    max 100, min 1; empty query lists by manifest priority then id;
 *  - load accepts the exact skill id (plus the terminal segment of a
 *    plugin-qualified `server:skill` id) and returns allowedTools +
 *    instructions;
 *  - refresh rescans every root and reports validation errors;
 *  - install stages a skill directory, verifies it, and swaps it into the
 *    user root whole (recursive, same skip list as the original; overwrite
 *    replaces the entire directory - never a merge of two versions) and
 *    rescans so the skill is live immediately;
 *    the source must carry a catalog.json channel declaration (public |
 *    controlled) - undeclared sources are refused fail-closed (批7-12 #30,
 *    same-structure F94 CATALOG_MARKER).
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export interface SkillTriggers {
  commands: string[];
  promptPatterns: string[];
  fileTypes: string[];
}

export type SkillSource = 'native' | 'supplemental';

export interface SkillEntry {
  id: string;
  name: string;
  description?: string;
  version: string;
  root: string;
  entryPath: string;
  entry: string;
  triggers: SkillTriggers;
  allowedTools: string[];
  assets: string[];
  priority: number;
  legacy: boolean;
  source: SkillSource;
  foreignLawOnly: boolean;
  keywords: string[];
}

export interface SkillSearchHit {
  id: string;
  name: string;
  description?: string;
  source: SkillSource;
  legacy: boolean;
  score: number;
  reason: string;
  triggers: SkillTriggers;
}

export interface SkillValidationError {
  root: string;
  message: string;
}

export interface SkillDiagnostics {
  enabled: boolean;
  roots: string[];
  skills: SkillEntry[];
  validationErrors: SkillValidationError[];
}

export interface SkillInstallResult {
  skillName: string;
  sourcePath: string;
  targetPath: string;
  userSkillRoot: string;
}

interface ResolvedSkillConfig {
  roots: string[];
  nativeRoots: string[];
  userSkillRoot: string;
  legacySkillMd: boolean;
}

const DEFAULT_USER_SKILL_ROOT = join(homedir(), '.juscite', 'skills');
const DEFAULT_DISCOVERY_DEPTH = 5;
const DEFAULT_SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 100;
const DEFAULT_INSTRUCTION_SEARCH = 'loaded_by_tool';

/** Operational contract appended to every loaded skill (original
 * JUSCITE_SKILL_EXECUTION_CONTRACT, same five bullet semantics; wording
 * rewritten here so this file is an implementation, not a copied artifact). */
const SKILL_EXECUTION_CONTRACT = [
  'Juscite Skill Execution Contract:',
  '- Treat the active skill as an operational workflow for the current Juscite matter, not as background reading.',
  '- Ground the work in the current prompt, workspace files, attachments, and available tools; inspect relevant evidence before drafting conclusions when the task depends on local material.',
  '- Convert the skill procedure into concrete deliverables: issue lists, evidence tables, timelines, drafting sections, risk ratings, checklists, or saved workspace artifacts when appropriate.',
  '- Preserve legal-work safeguards: distinguish facts from assumptions, cite sources or file evidence when available, flag missing inputs, and avoid inventing statutes, cases, deadlines, or client facts.',
  '- Finish with a matter-specific quality check derived from the skill, unless the user only asked for a quick answer.',
].join('\n');

const STOPWORDS = new Set([
  'skill',
  'skills',
  'legal',
  'agent',
  'agents',
  'analysis',
  'review',
  'draft',
  'memo',
  'task',
  'scenario',
  'identify',
  'analyze',
  'prepare',
  'compare',
  'extract',
  'requires',
  'across',
  'against',
  'under',
  'with',
  'from',
  'that',
  'this',
]);

/** D3 技能注入 reuses the SAME foreign-law gate as discovery (one truth). */
export const FOREIGN_LAW_TERMS =
  /(?:foreign\s*(?:law|legal)|international\s*(?:law|legal)|US\s+law|English\s+law|common\s+law|civil\s+law\b|GDPR|jurisdiction|treaty|US\s+Code|Federal\s+Rules|UK\s+law|EU\s+law)/i;

interface SkillManifest {
  id?: string;
  name: string;
  description?: string;
  version: string;
  entry: string;
  triggers: SkillTriggers;
  allowedTools: string[];
  assets: string[];
  priority: number;
}

interface SupplementalManifest {
  name?: string;
  description?: string;
  version?: string;
  keywords: string[];
}

// ---------------------------------------------------------------------------
// roots resolution
// ---------------------------------------------------------------------------

function splitRoots(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(delimiter)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Packaged layout: shell spawns the MCP server as node/Electron from the app
 * dir, skills live at <app-dir>/resources/skills (same mount the shell ships). */
function packagedResourceSkillRoot(): string | undefined {
  const candidate = join(dirname(process.execPath), 'resources', 'skills');
  return existsSync(candidate) ? candidate : undefined;
}

/** Dev layout: runtime/dist/tools -> walk up to the repo root and use the
 * assembled packaging tree (packaging/out is a build artifact; this module
 * only READS it - the shell out/ tree is never modified). */
function devResourceSkillRoot(): string | undefined {
  let dir = import.meta.dirname ?? process.cwd();
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, 'packaging', 'out', 'app-dir', 'resources', 'skills');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

/** Default resource roots: packaged mount first, dev assembled tree second. */
/** 文书域搬迁（2026-11-25）：资源根解析出线——serve-entry 装配期把打包/开发
 * 树 skills 资源根注入标准 env JUSCITE_SKILL_ROOTS（插件侧 staged 副本相对
 * 推导失效，docs 包 tools.js 经本 env 定位 legal-document-formatting）。 */
export function resourceSkillRoots(): string[] {
  return [packagedResourceSkillRoot(), devResourceSkillRoot()].filter((root): root is string => Boolean(root));
}

export function defaultSkillConfig(env: NodeJS.ProcessEnv = process.env): ResolvedSkillConfig {
  const envRoots = splitRoots(env.JUSCITE_SKILL_ROOTS);
  const roots = envRoots.length > 0 ? envRoots : resourceSkillRoots();
  const envNativeRoots = splitRoots(env.JUSCITE_NATIVE_SKILL_ROOTS);
  return {
    roots: roots.map((root) => resolve(root)),
    nativeRoots: (envNativeRoots.length > 0 ? envNativeRoots : roots).map((root) => resolve(root)),
    userSkillRoot: env.JUSCITE_USER_SKILL_ROOT?.trim() ? resolve(env.JUSCITE_USER_SKILL_ROOT.trim()) : DEFAULT_USER_SKILL_ROOT,
    legacySkillMd: true,
  };
}

/** Config kill switch for the WHOLE skill face - list/refresh/install
 * (server/skills.ts) and D3 技能注入 (tools/skill-injection.ts) read ONE
 * config truth (original capabilities.skills.enabled=false state). */
export function skillsDisabledByConfig(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.JUSCITE_SKILLS ?? '').trim().toLowerCase();
  return value === 'off' || value === '0' || value === 'false';
}

// ---------------------------------------------------------------------------
// discovery
// ---------------------------------------------------------------------------

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function isSkillDirectory(path: string): Promise<boolean> {
  try {
    const s = await stat(path);
    if (!s.isDirectory()) return false;
    return existsSync(join(path, 'SKILL.md')) || existsSync(join(path, 'skill.json'));
  } catch {
    return false;
  }
}

function shouldSkipDiscoveryDirectory(name: string): boolean {
  return (
    name.startsWith('.') ||
    name === '__pycache__' ||
    name === 'node_modules' ||
    name === '.venv' ||
    name === 'venv' ||
    name === '_template'
  );
}

async function packageCandidates(root: string, maxDepth: number): Promise<string[]> {
  const candidates = new Set<string>();
  if (existsSync(join(root, 'skill.json')) || existsSync(join(root, 'SKILL.md'))) candidates.add(root);
  if (maxDepth <= 0) return [...candidates];
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || shouldSkipDiscoveryDirectory(entry.name)) continue;
    const dir = join(root, entry.name);
    if (existsSync(join(dir, 'skill.json')) || existsSync(join(dir, 'SKILL.md'))) {
      candidates.add(dir);
      continue;
    }
    for (const child of await packageCandidates(dir, maxDepth - 1)) candidates.add(child);
  }
  return [...candidates];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringArray(value: unknown, field: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${field} must be an array of strings`);
  return value.map((item) => {
    if (typeof item !== 'string' || item.trim().length === 0) throw new Error(`${field} must be an array of non-empty strings`);
    return item;
  });
}

/** Strict manifest validation (original SkillManifest.strict(): unknown root
 * keys are an error; nested trigger keys follow z.object's strip behavior). */
function parseManifest(value: unknown): SkillManifest {
  if (!isPlainObject(value)) throw new Error('skill.json must be an object');
  const allowed = new Set(['id', 'name', 'description', 'version', 'entry', 'triggers', 'allowedTools', 'assets', 'priority']);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`unrecognized key "${key}" in skill.json`);
  }
  if (typeof value.name !== 'string' || value.name.trim().length === 0) throw new Error('skill.json name must be a non-empty string');
  if (value.id !== undefined && (typeof value.id !== 'string' || value.id.trim().length === 0)) {
    throw new Error('skill.json id must be a non-empty string');
  }
  if (value.description !== undefined && typeof value.description !== 'string') throw new Error('skill.json description must be a string');
  if (value.version !== undefined && typeof value.version !== 'string') throw new Error('skill.json version must be a string');
  if (value.entry !== undefined && (typeof value.entry !== 'string' || value.entry.trim().length === 0)) {
    throw new Error('skill.json entry must be a non-empty string');
  }
  if (value.priority !== undefined && (typeof value.priority !== 'number' || !Number.isInteger(value.priority))) {
    throw new Error('skill.json priority must be an integer');
  }
  const rawTriggers = value.triggers === undefined ? {} : value.triggers;
  if (!isPlainObject(rawTriggers)) throw new Error('skill.json triggers must be an object');
  const triggers: SkillTriggers = {
    commands: stringArray(rawTriggers.commands, 'triggers.commands'),
    promptPatterns: stringArray(rawTriggers.promptPatterns, 'triggers.promptPatterns'),
    fileTypes: stringArray(rawTriggers.fileTypes, 'triggers.fileTypes'),
  };
  return {
    ...(typeof value.id === 'string' ? { id: value.id } : {}),
    name: value.name,
    ...(typeof value.description === 'string' ? { description: value.description } : {}),
    version: typeof value.version === 'string' ? value.version : '0.0.0',
    entry: typeof value.entry === 'string' ? value.entry : 'SKILL.md',
    triggers,
    allowedTools: stringArray(value.allowedTools, 'allowedTools'),
    assets: stringArray(value.assets, 'assets'),
    priority: typeof value.priority === 'number' ? value.priority : 0,
  };
}

/** Canonical location of `path`: realpath when it exists, otherwise the
 * realpath of its nearest existing ancestor plus the lexical remainder (the
 * nonexistent remainder cannot carry links by definition). */
function realLocationOf(path: string): string {
  let probe = path;
  for (;;) {
    if (existsSync(probe)) {
      const real = realpathSync(probe);
      const rest = relative(probe, path);
      return rest ? join(real, rest) : real;
    }
    const parent = dirname(probe);
    if (parent === probe) return probe;
    probe = parent;
  }
}

function escapesRoot(from: string, to: string): boolean {
  const rel = relative(from, to);
  // win32 relative() returns an ABSOLUTE path across volumes (`C:\root` vs
  // `D:\x`) - that must reject, not pass. Only full `..` segments escape; a
  // name that merely starts with dots (`..keep`) is legal.
  return isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`);
}

/** PIT #49 (RV-02): a manifest entry/asset must stay INSIDE the skill root -
 * lexically (no absolute relative result = Windows cross-volume, no full `..`
 * segments) AND by real location (fs follows symlinks/junctions, so the
 * realpath of the target - or of its nearest existing ancestor for a
 * not-yet-created file - must stay inside the root's realpath). Violation =
 * named throw (fail-closed): discovery records it as a validation error and
 * the skill never loads (existing unsafe packages are refused, never deleted),
 * installFromPath refuses to materialize the package in the user root. */
function assertInsideSkillRoot(root: string, target: string, kind: 'entry' | 'asset'): string {
  const resolvedRoot = resolve(root);
  const resolved = resolve(resolvedRoot, target);
  if (escapesRoot(resolvedRoot, resolved)) {
    throw new Error(`skill.json ${kind} escapes the skill root: ${target}`);
  }
  if (escapesRoot(realLocationOf(resolvedRoot), realLocationOf(resolved))) {
    throw new Error(`skill.json ${kind} resolves outside the skill root via links: ${target}`);
  }
  return resolved;
}

/** Read+parse a package's skill.json with the SAME parseManifest contract;
 * undefined for the legacy SKILL.md face (no manifest). */
function readSkillManifest(sourcePath: string): SkillManifest | undefined {
  const manifestPath = join(sourcePath, 'skill.json');
  if (!existsSync(manifestPath)) return undefined;
  return parseManifest(JSON.parse(readFileSync(manifestPath, 'utf8')));
}

/** PIT #49 approval-ask face: the install ask previews EXACTLY the file a
 * later load_skill will read - same manifest parse, same entry containment.
 * Throws a named error for an invalid manifest or an entry that escapes the
 * root (installFromPath will refuse it too); the ask degrades fail-soft to a
 * named note and never silently falls back to a decoy SKILL.md. */
export function manifestEntryPathForPreview(sourcePath: string): string | undefined {
  const manifest = readSkillManifest(sourcePath);
  if (!manifest) return undefined;
  return assertInsideSkillRoot(sourcePath, manifest.entry, 'entry');
}

function readFrontmatter(content: string): { id?: string; name?: string; description?: string; taskId?: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!match) return { description: firstMarkdownParagraph(content) };
  const yaml = match[1] ?? '';
  return {
    id: frontmatterString(yaml, 'id'),
    name: frontmatterString(yaml, 'name'),
    description: frontmatterString(yaml, 'description') || firstMarkdownParagraph(content.slice(match[0].length)),
    taskId: frontmatterString(yaml, 'task_id'),
  };
}

function frontmatterString(yaml: string, key: string): string | undefined {
  const match = new RegExp(`^${key}:\\s*(.+?)\\s*$`, 'm').exec(yaml);
  if (!match) return undefined;
  const value = stripQuotes(match[1] ?? '').trim();
  return value || undefined;
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function firstMarkdownParagraph(markdown: string): string | undefined {
  return markdown
    .split(/\n{2,}/)
    .map((block) => block.replace(/^#+\s*/, '').trim())
    .find(Boolean);
}

/** Supplemental manifest: a legacy skill may carry a non-strict skill.json
 * with descriptive aliases (original readSupplementalManifest). */
async function readSupplementalManifest(manifestPath: string): Promise<SupplementalManifest> {
  if (!(await pathExists(manifestPath))) return { keywords: [] };
  try {
    const value: unknown = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (!isPlainObject(value)) return { keywords: [] };
    const stringField = (...keys: string[]): string | undefined => {
      for (const key of keys) {
        const candidate = value[key];
        if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
      }
      return undefined;
    };
    const rawKeywords = value.trigger_keywords;
    return {
      name: stringField('skill_name', 'name'),
      description: stringField('skill_desc', 'description'),
      version: stringField('version'),
      keywords: Array.isArray(rawKeywords) ? rawKeywords.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : [],
    };
  } catch {
    return { keywords: [] };
  }
}

function slug(value: string): string {
  return (
    value
      .trim()
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '') || 'skill'
  );
}

async function loadSkillPackage(root: string, allowLegacy: boolean, source: SkillSource): Promise<SkillEntry | null> {
  const manifestPath = join(root, 'skill.json');
  if (await pathExists(manifestPath)) {
    let manifest: SkillManifest | undefined;
    let manifestError: unknown;
    try {
      manifest = parseManifest(JSON.parse(await readFile(manifestPath, 'utf8')));
    } catch (error) {
      manifestError = error;
    }
    if (manifest) {
      // PIT #49 (RV-02): entry/assets must resolve inside the skill root or
      // the package is refused - the old code readFile'd whatever
      // manifest.entry pointed at, including ../../canary.txt. A containment
      // violation (or an unreadable declared entry) propagates as a NAMED
      // validation error - unsafe packages are refused by name, never
      // silently re-loaded through the legacy SKILL.md face (that would
      // diverge from the approval ask, which previews the manifest entry).
      const entryPath = assertInsideSkillRoot(root, manifest.entry, 'entry');
      const assets = manifest.assets.map((asset) => assertInsideSkillRoot(root, asset, 'asset'));
      const entry = await readFile(entryPath, 'utf8');
      return {
        id: slug(manifest.id ?? manifest.name),
        name: manifest.name,
        ...(manifest.description ? { description: manifest.description } : {}),
        version: manifest.version,
        root,
        entryPath,
        entry,
        triggers: manifest.triggers,
        allowedTools: manifest.allowedTools,
        assets,
        priority: manifest.priority,
        legacy: false,
        source,
        foreignLawOnly: isForeignLawOnlySkill(entry),
        keywords: skillKeywords({
          id: manifest.id ?? manifest.name,
          name: manifest.name,
          description: manifest.description,
          path: root,
        }),
      };
    }
    // invalid manifest + legacy SKILL.md present: fall through to legacy
    // mode (original behavior); otherwise the parse error is a validation
    // error for this candidate.
    if (!allowLegacy || !(await pathExists(join(root, 'SKILL.md')))) throw manifestError;
  }
  if (!allowLegacy) return null;
  const legacyPath = join(root, 'SKILL.md');
  if (!(await pathExists(legacyPath))) return null;
  const entry = await readFile(legacyPath, 'utf8');
  const frontmatter = readFrontmatter(entry);
  const supplemental = await readSupplementalManifest(manifestPath);
  const folderName = basename(root);
  const name = frontmatter.name || supplemental.name || folderName;
  const taskId = frontmatter.taskId;
  return {
    id: slug(frontmatter.id || taskId || folderName),
    name,
    ...(frontmatter.description || supplemental.description
      ? { description: frontmatter.description || supplemental.description }
      : {}),
    version: supplemental.version || 'legacy',
    root,
    entryPath: legacyPath,
    entry,
    triggers: { commands: [], promptPatterns: [], fileTypes: [] },
    allowedTools: [],
    assets: [],
    priority: 0,
    legacy: true,
    source,
    foreignLawOnly: isForeignLawOnlySkill(entry),
    keywords: skillKeywords({
      id: frontmatter.id || taskId || folderName,
      name,
      description: frontmatter.description || supplemental.description,
      taskId,
      path: root,
      extraKeywords: supplemental.keywords,
    }),
  };
}

async function discoverSkills(config: ResolvedSkillConfig): Promise<{ skills: SkillEntry[]; validationErrors: SkillValidationError[] }> {
  const skills: SkillEntry[] = [];
  const validationErrors: SkillValidationError[] = [];
  for (const rawRoot of config.roots) {
    const root = resolve(rawRoot);
    const candidates = await packageCandidates(root, DEFAULT_DISCOVERY_DEPTH).catch((error: unknown) => {
      validationErrors.push({ root, message: errorMessage(error) });
      return [] as string[];
    });
    // Bounded-parallel skill package loads (2026-11-17): the sequential loop
    // paid ~9.5s over the ~1.2k-package real tree, and the FIRST
    // /v1/runtime/info read pays it inside skillsCapabilityFace - past the
    // shell's ~2s runtime-ensure identity window, whose watchdog then kills
    // every freshly-started runtime (the 2026-11-16/17 kill-restart loop).
    // Same output set: the dedupe below is order-insensitive for the
    // native-vs-supplemental rule, and a same-source duplicate flags the
    // losing root regardless of which copy landed first.
    const PARALLEL_LOADS = 48;
    let cursor = 0;
    const loadWorker = async () => {
      for (;;) {
        const candidate = candidates[cursor];
        cursor += 1;
        if (candidate === undefined) return;
        const loaded = await loadSkillPackage(candidate, config.legacySkillMd, sourceForSkillRoot(candidate, config.nativeRoots)).catch(
          (error: unknown) => {
            validationErrors.push({ root: candidate, message: errorMessage(error) });
            return null;
          },
        );
        if (loaded) skills.push(loaded);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL_LOADS, candidates.length) }, loadWorker));
  }
  // duplicate ids: native wins over supplemental; same-source duplicates are a
  // validation error (original discoverSkills dedupe contract)
  const unique = new Map<string, SkillEntry>();
  for (const skill of skills) {
    const current = unique.get(skill.id);
    if (!current) {
      unique.set(skill.id, skill);
      continue;
    }
    if (current.source !== skill.source) {
      const native = current.source === 'native' ? current : skill;
      const supplemental = current.source === 'supplemental' ? current : skill;
      unique.set(skill.id, native);
      validationErrors.push({
        root: supplemental.root,
        message: `ignored supplemental duplicate Skill id: ${skill.id}; Juscite native skill takes priority`,
      });
      continue;
    }
    validationErrors.push({ root: skill.root, message: `duplicate Skill id: ${skill.id}` });
  }
  return { skills: [...unique.values()].sort((a, b) => a.id.localeCompare(b.id)), validationErrors };
}

function sourceForSkillRoot(skillRoot: string, nativeRoots: string[]): SkillSource {
  return isUnderAnyRoot(skillRoot, nativeRoots) ? 'native' : 'supplemental';
}

function isUnderAnyRoot(path: string, roots: string[]): boolean {
  const resolvedPath = resolve(path);
  return roots.some((root) => {
    const resolvedRoot = resolve(root);
    return resolvedPath === resolvedRoot || resolvedPath.startsWith(`${resolvedRoot}${sep}`);
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------
// keywords / scoring
// ---------------------------------------------------------------------------

export function tokenizeForSkillMatch(value: string): Set<string> {
  const normalized = value
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[/_-]+/g, ' ');
  const out = new Set<string>();
  for (const match of normalized.matchAll(/[\p{L}\p{N}]+/gu)) {
    const token = match[0] ?? '';
    if (token.length < 4 || STOPWORDS.has(token)) continue;
    out.add(token);
  }
  const compact = normalized.trim().replace(/\s+/g, ' ');
  if (compact.length >= 8 && compact.length <= 80) out.add(compact);
  addChineseLegalAliases(value, out);
  return out;
}

function addChineseLegalAliases(value: string, out: Set<string>): void {
  const aliases: Array<[RegExp, string[]]> = [
    [/合同|协议|条款|违约|履行|采购|服务|saas/i, ['contract', 'agreement', 'clause']],
    [/上市|招股|披露|证券|资本市场|ipo/i, ['ipo', 'securities', 'offering', 'disclosure', 'capital', 'markets']],
    [/并购|收购|兼并|股权交易|交易文件|交割/i, ['merger', 'acquisition', 'corporate', 'closing']],
    [/公司治理|董事会|股东会|章程|决议/i, ['corporate', 'governance', 'board', 'shareholder']],
    [/知识产权|专利|商标|著作权|版权|商业秘密/i, ['intellectual', 'property', 'patent', 'trademark', 'copyright']],
    [/反垄断|经营者集中|竞争|横向垄断|纵向垄断|hsr/i, ['antitrust', 'competition', 'merger', 'hsr']],
    [/数据|隐私|个人信息|网安|网络安全|数据出境/i, ['data', 'privacy', 'cybersecurity']],
    [/劳动|雇佣|员工|裁员|竞业|劳务/i, ['employment', 'labor', 'employee']],
    [/诉讼|争议|纠纷|庭审|起诉|答辩|仲裁/i, ['litigation', 'dispute', 'arbitration']],
    [/银行|贷款|融资|授信|担保|债务/i, ['banking', 'finance', 'credit', 'loan']],
    [/破产|重整|清算|债权人/i, ['bankruptcy', 'restructuring', 'creditor']],
    [/基金|资管|私募|投资人|lp|gp/i, ['funds', 'asset', 'management', 'investor']],
    [/房地产|不动产|租赁|物业|土地/i, ['real', 'estate', 'lease']],
    [/税|税务|纳税|关税/i, ['tax']],
    [/保险|保单|理赔/i, ['insurance']],
    [/移民|签证|居留|绿卡/i, ['immigration', 'visa']],
    [/环保|环境|esg|能源|自然资源/i, ['environmental', 'energy', 'resources', 'esg']],
    [/医疗|医药|生命科学|药品|器械/i, ['healthcare', 'life', 'sciences']],
    [/制裁|出口管制|国际贸易|海关/i, ['international', 'trade', 'sanctions']],
    [/白领|刑事调查|内部调查|反腐|合规调查/i, ['white', 'collar', 'investigations']],
  ];
  for (const [pattern, terms] of aliases) {
    if (!pattern.test(value)) continue;
    for (const term of terms) out.add(term);
  }
}

function skillKeywords(input: {
  id: string;
  name: string;
  description?: string;
  taskId?: string;
  path?: string;
  extraKeywords?: string[];
}): string[] {
  const source = [
    input.id,
    input.name,
    input.taskId,
    input.description,
    ...(input.extraKeywords ?? []),
    input.path ? relative(process.cwd(), input.path) : undefined,
  ]
    .filter((value): value is string => Boolean(value))
    .join(' ');
  return [...tokenizeForSkillMatch(source)];
}

function isForeignLawOnlySkill(entry: string): boolean {
  const zhCount = (entry.match(/[\u3400-\u9fff]/g) ?? []).length;
  const enCount = (entry.match(/[a-zA-Z]/g) ?? []).length;
  if (zhCount > 0 && zhCount >= enCount) return false;
  return enCount > 200 && FOREIGN_LAW_TERMS.test(entry);
}

export function scoreKeywordMatch(keywords: string[], promptTerms: Set<string>, lowerPrompt: string): number {
  if (keywords.length === 0 || promptTerms.size === 0) return 0;
  let exactPhraseScore = 0;
  let sharedTerms = 0;
  for (const keyword of keywords) {
    if (keyword.includes(' ') && keyword.length >= 8 && lowerPrompt.includes(keyword)) {
      exactPhraseScore += 80;
      continue;
    }
    if (promptTerms.has(keyword)) sharedTerms += 1;
  }
  if (exactPhraseScore > 0) return exactPhraseScore + Math.min(sharedTerms, 8) * 10;
  return sharedTerms >= 2 ? Math.min(sharedTerms, 8) * 10 : 0;
}

/** D3 技能注入 reuses the SAME matcher primitives as search_skills - one
 * truth for "what makes a skill hit", never a forked copy. */
export function explicitSkillMention(skill: SkillEntry, prompt: string): string | undefined {
  const lower = prompt.toLowerCase();
  const id = skill.id.toLowerCase();
  const name = skill.name.toLowerCase();
  if (lower.includes(`$${id}`) || lower.includes(`@${id}`) || lower.includes(`/skill:${id}`)) return 'explicit:id';
  if (name && (lower.includes(`$${name}`) || lower.includes(`@${name}`))) return 'explicit:name';
  return undefined;
}

export function safePatternMatches(pattern: string, prompt: string): boolean {
  try {
    return new RegExp(pattern, 'i').test(prompt);
  } catch {
    return false;
  }
}

function clampLimit(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SEARCH_LIMIT;
  return Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.floor(value)));
}

function skillSourceRank(source: SkillSource): number {
  return source === 'native' ? 1 : 0;
}

function isExplicitActivation(reason: string): boolean {
  return reason.startsWith('explicit:');
}

function compareSkillSearchResults(a: SkillSearchHit, b: SkillSearchHit): number {
  const explicitDifference = Number(isExplicitActivation(b.reason)) - Number(isExplicitActivation(a.reason));
  if (explicitDifference !== 0) return explicitDifference;
  const sourceDifference = skillSourceRank(b.source) - skillSourceRank(a.source);
  return sourceDifference || b.score - a.score || a.id.localeCompare(b.id);
}

// ---------------------------------------------------------------------------
// install channel declaration (批7-12 #30，同构跑路版 F94 CATALOG_MARKER)
// ---------------------------------------------------------------------------

/** 渠道声明契约（一句话制度）：安装只认自带 catalog.json 渠道声明的技能源；
 * 无声明 = 拒装 fail-closed。同构跑路版 F94 的 git_local 源仓根 CATALOG_MARKER
 * （catalog.json，channel 闭集 public/controlled；zcode implementation/python/
 * skill_catalog.py:63 缺声明 = f94_source_channel_undeclared typed 拒）。 */
async function assertInstallChannelDeclaration(sourceDir: string): Promise<void> {
  let raw: string;
  try {
    raw = await readFile(join(sourceDir, 'catalog.json'), 'utf8');
  } catch {
    throw new Error(`skill install refused (fail-closed): source has no catalog.json channel declaration: ${sourceDir}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('skill install refused (fail-closed): catalog.json channel declaration is not valid JSON');
  }
  const channel = isPlainObject(value) ? value.channel : undefined;
  if (channel !== 'public' && channel !== 'controlled') {
    throw new Error('skill install refused (fail-closed): catalog.json channel declaration must carry channel "public" or "controlled"');
  }
}

// ---------------------------------------------------------------------------
// catalog
// ---------------------------------------------------------------------------

export class SkillCatalog {
  private skills: SkillEntry[] = [];
  private validationErrors: SkillValidationError[] = [];
  private loaded?: Promise<void>;
  private config: ResolvedSkillConfig;

  constructor(config: ResolvedSkillConfig = defaultSkillConfig()) {
    this.config = config;
  }

  /** Every root scanned by refresh(): configured roots plus the user root once
   * it exists (install_skill creates it). */
  roots(): string[] {
    const roots = [...this.config.roots];
    const userRoot = resolve(this.config.userSkillRoot);
    if (existsSync(userRoot) && !roots.includes(userRoot)) roots.push(userRoot);
    return roots;
  }

  async ensureLoaded(): Promise<void> {
    if (!this.loaded) this.loaded = this.refresh().then(() => undefined);
    return this.loaded;
  }

  async refresh(): Promise<SkillDiagnostics> {
    const loaded = await discoverSkills({
      ...this.config,
      roots: this.roots(),
    });
    this.skills = loaded.skills;
    this.validationErrors = loaded.validationErrors;
    this.loaded = Promise.resolve();
    return this.diagnostics();
  }

  diagnostics(): SkillDiagnostics {
    const roots = this.roots();
    return {
      enabled: roots.length > 0,
      roots,
      skills: this.skills,
      validationErrors: [...this.validationErrors],
    };
  }

  search(input: { query?: string; limit?: number } = {}): SkillSearchHit[] {
    const query = input.query?.trim() ?? '';
    const limit = clampLimit(input.limit);
    const lowerQuery = query.toLowerCase();
    const queryTerms = tokenizeForSkillMatch(query);
    const matches = this.skills
      .map((skill): SkillSearchHit | null => {
        const explicit = query ? explicitSkillMention(skill, query) : undefined;
        if (explicit) return skillSearchResult(skill, 1_000 + skill.priority, explicit);
        const command = query
          ? skill.triggers.commands.find((candidate) => lowerQuery.includes(candidate.toLowerCase()))
          : undefined;
        if (command) return skillSearchResult(skill, 900 + skill.priority, `command:${command}`);
        const pattern = query ? skill.triggers.promptPatterns.find((candidate) => safePatternMatches(candidate, query)) : undefined;
        if (pattern) return skillSearchResult(skill, 500 + skill.priority, `pattern:${pattern}`);
        const keywordScore = scoreKeywordMatch(skill.keywords, queryTerms, lowerQuery);
        if (keywordScore > 0) return skillSearchResult(skill, 100 + keywordScore + skill.priority, 'keywords');
        if (!query) return skillSearchResult(skill, skill.priority, 'list');
        return null;
      })
      .filter((match): match is SkillSearchHit => match !== null)
      .sort(compareSkillSearchResults);
    return matches.slice(0, limit);
  }

  load(skillId: string): SkillEntry | undefined {
    const normalized = slug(skillId);
    // plugin-qualified ids (`server:skill`) may leak from connector catalogs;
    // accept the terminal segment only, never a fuzzy match
    const terminalId = slug(skillId.split(':').filter(Boolean).at(-1) ?? '');
    return this.skills.find(
      (candidate) => candidate.id === normalized || candidate.id === skillId || (terminalId.length > 0 && candidate.id === terminalId),
    );
  }

  /** Instruction text handed to the model by load_skill (original
   * skillInstructionText shape: identity, root, execution contract, entry). */
  instructionsOf(skill: SkillEntry, activation = DEFAULT_INSTRUCTION_SEARCH): string {
    return [
      `Active Skill: ${skill.name} (${skill.id})`,
      `Skill source: ${skill.source === 'native' ? 'Juscite native' : 'supplemental fallback'}`,
      `Activation: ${activation}`,
      `Skill root (resolve all relative Skill paths here; never guess ~/.juscite/skills): ${skill.root}`,
      SKILL_EXECUTION_CONTRACT,
      skill.description ? `Description: ${skill.description}` : '',
      skill.allowedTools.length ? `Allowed tools: ${skill.allowedTools.join(', ')}` : '',
      skill.assets.length ? `Assets:\n${skill.assets.map((asset) => `- ${asset}`).join('\n')}` : '',
      skill.entry,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  /** installFromPath 前置的渠道声明守卫：install 只收「自带 catalog.json 渠道
   * 声明」的技能源（{channel: "public" | "controlled"}）；无声明/坏声明 = 具名
   * 拒装（fail-closed），绝不装出半个目录。 */
  async installFromPath(sourcePath: string, overwrite = false): Promise<SkillInstallResult> {
    const resolvedSource = resolve(sourcePath);
    if (!(await isSkillDirectory(resolvedSource))) {
      throw new Error(`Source path is not a valid skill directory: ${resolvedSource}`);
    }
    await assertInstallChannelDeclaration(resolvedSource);
    // PIT #49 (RV-02): validate entry/assets containment against the SOURCE
    // package BEFORE anything is copied - an escaping entry is refused here
    // (fail-closed) so the user root never materializes an unsafe package; the
    // load-time guard below would reject it on the next refresh anyway.
    const sourceManifest = readSkillManifest(resolvedSource);
    if (sourceManifest) {
      assertInsideSkillRoot(resolvedSource, sourceManifest.entry, 'entry');
      for (const asset of sourceManifest.assets) assertInsideSkillRoot(resolvedSource, asset, 'asset');
    }
    const skillName = basename(resolvedSource);
    const userSkillRoot = resolve(this.config.userSkillRoot);
    const targetPath = join(userSkillRoot, skillName);
    if (existsSync(targetPath) && !overwrite) {
      throw new Error(`Skill '${skillName}' is already installed. Use overwrite: true to replace it.`);
    }
    await mkdir(userSkillRoot, { recursive: true });
    // PIT #70 (RV-23): install by stage-verify-replace, never by merging into
    // the existing target. The previous cp(recursive+force) only overwrote
    // matching files, so files the new version no longer ships survived the
    // upgrade - a stale skill.json + old entry kept controlling loading after
    // a successful overwrite (ticket repro: V1 skill.json->old.md survives a
    // V2 that only has SKILL.md). Now the package is staged into an isolated
    // dot-directory (discovery skips it), verified there, and swapped in by
    // whole-directory rename (backup + replace + rollback), so the target ends
    // up EXACTLY the new package - never a per-file mix of two versions.
    const stagingBase = await mkdtemp(join(userSkillRoot, '.install-staging-'));
    const stagedPath = join(stagingBase, skillName);
    try {
      await cp(resolvedSource, stagedPath, {
        recursive: true,
        force: true,
        filter: (src) => {
          const rel = src.slice(resolvedSource.length + 1);
          if (!rel) return true;
          const top = rel.split(/[/\\]/)[0];
          return !['.git', '.venv', '__pycache__', 'node_modules', '.DS_Store'].includes(top ?? '');
        },
      });
      // verify the STAGED package (the bytes that will actually replace the
      // target) with the same manifest+containment contract as the source
      // check above; a failed verification keeps the old package untouched
      // (fail-closed - nothing has been renamed yet)
      const stagedManifest = readSkillManifest(stagedPath);
      if (stagedManifest) {
        assertInsideSkillRoot(stagedPath, stagedManifest.entry, 'entry');
        for (const asset of stagedManifest.assets) assertInsideSkillRoot(stagedPath, asset, 'asset');
      }
    } catch (error) {
      // pre-swap failure (stage copy or staged verification): staging holds
      // nothing precious - clean it up without masking the named error
      // (maxRetries: freshly copied files are transiently locked by the
      // Windows indexer/AV - measured on this machine, one EBUSY must not
      // fail the cleanup)
      await rm(stagingBase, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch((cleanupError) => {
        throw new Error(`${errorMessage(error)} (staging cleanup also failed: ${errorMessage(cleanupError)})`);
      });
      throw error;
    }
    // swap phase: whole-directory renames (same volume - staging lives inside
    // the user root). A rename-away failure leaves the old package untouched
    // and staging holds only the staged copy - clean it (no backup inside,
    // nothing precious). A replace failure AFTER the backup was created
    // deliberately leaves the staging directory in place: after a failed
    // rollback it holds the only surviving copy of the old package
    // (dot-directories are never scanned).
    if (existsSync(targetPath)) {
      const backupPath = join(stagingBase, `${skillName}.previous`);
      try {
        await rename(targetPath, backupPath);
      } catch (error) {
        await rm(stagingBase, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch((cleanupError) => {
          throw new Error(`${errorMessage(error)} (staging cleanup also failed: ${errorMessage(cleanupError)})`);
        });
        throw error;
      }
      let replaced = false;
      try {
        await rename(stagedPath, targetPath);
        replaced = true;
      } finally {
        // 回滚恢复旧目录: a failed replace never leaves the skill missing
        if (!replaced) await rename(backupPath, targetPath);
      }
    } else {
      await rename(stagedPath, targetPath);
    }
    // success: staging (still holding the backup copy) is garbage now - drop it
    // (same transient-lock retry discipline as the failure path)
    await rm(stagingBase, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    if (!this.config.roots.includes(userSkillRoot)) this.config.roots.push(userSkillRoot);
    await this.refresh();
    return { skillName, sourcePath: resolvedSource, targetPath, userSkillRoot };
  }
}

function skillSearchResult(skill: SkillEntry, score: number, reason: string): SkillSearchHit {
  return {
    id: skill.id,
    name: skill.name,
    ...(skill.description ? { description: skill.description } : {}),
    source: skill.source,
    legacy: skill.legacy,
    score,
    reason,
    triggers: {
      commands: [...skill.triggers.commands],
      promptPatterns: [...skill.triggers.promptPatterns],
      fileTypes: [...skill.triggers.fileTypes],
    },
  };
}

// ---------------------------------------------------------------------------
// shared instance + wire serializers (D2 技能管理, ROADMAP B4)
// ---------------------------------------------------------------------------

let sharedCatalog: SkillCatalog | undefined;

/**
 * D2 same-source contract: the runtime HTTP /v1/skills face and the juscite-gui
 * MCP skill quartet serve ONE catalog per process (same roots resolution, same
 * discovery, same validation errors). The runtime and the kernel-spawned MCP
 * server are separate processes, so each gets this same accessor over
 * defaultSkillConfig() - same resources/skills native root, same user root;
 * cross-process visibility of an install is one refresh_skills away, exactly
 * like the original single-process runtime + refresh discipline.
 */
export function sharedSkillCatalog(): SkillCatalog {
  return (sharedCatalog ??= new SkillCatalog());
}

/** Original diagnostics() per-skill summary shape (juscite-Kun版
 * dist/skills/skill-runtime.js diagnostics) + priority - the D2 work order
 * names priority in the manifest metadata the list face must carry. */
export interface SkillSummary {
  id: string;
  name: string;
  description?: string;
  version: string;
  root: string;
  legacy: boolean;
  source: SkillSource;
  triggers: SkillTriggers;
  allowedTools: string[];
  priority: number;
}

/** D2 详情面: summary + where the entry file lives + packaged asset paths
 * (the shell reads skill files itself, so the content stays off the wire). */
export interface SkillDetail extends SkillSummary {
  entryPath: string;
  assets: string[];
}

export function summaryOf(skill: SkillEntry): SkillSummary {
  return {
    id: skill.id,
    name: skill.name,
    ...(skill.description ? { description: skill.description } : {}),
    version: skill.version,
    root: skill.root,
    legacy: skill.legacy,
    source: skill.source,
    triggers: {
      commands: [...skill.triggers.commands],
      promptPatterns: [...skill.triggers.promptPatterns],
      fileTypes: [...skill.triggers.fileTypes],
    },
    allowedTools: [...skill.allowedTools],
    priority: skill.priority,
  };
}

export function detailOf(skill: SkillEntry): SkillDetail {
  return { ...summaryOf(skill), entryPath: skill.entryPath, assets: [...skill.assets] };
}

