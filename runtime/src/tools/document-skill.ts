/**
 * document_skill_execute - the local Word/PDF/Excel Skill executor (B3-3
 * 文书四工具).
 *
 * Semantics ported from the original juscite-Kun版
 * dist/adapters/tool/builtin-document-skill-tool.js (read 2026-11-15 for
 * .tmp-bughunt/audit/named-caliber-1.md §B1 per-tool table):
 *
 *   kind×operation matrix (invalid pairs are named errors):
 *     docx      inspect | normalize | page | replace | from-markdown | template-fill
 *     pdf       from-docx
 *     xlsx      inspect | from-json | replace
 *     pptx      inspect | replace            (new PPT creation is unsupported)
 *     reference inspect | apply
 *     profile   profiles | apply
 *     legacy    convert
 *
 *   content = the COMPLETE final Markdown for docx/from-markdown, plus
 *   outputPath (.docx). Previews / ellipses / cache-hygiene markers /
 *   omitted-truncated notes / placeholders are rejected by name.
 *
 * Execution: the packaged legal-document-formatting Skill's
 * scripts/skill_runner.py drives the bundled Office Python runtime
 * (resources/office-runtime, python-docx / python-pptx / openpyxl / reportlab)
 * - never bash, never an Office MCP, never user-installed Office software.
 * PDF output is accepted only with the bundled-reportlab verification
 * evidence (songti_embedded / font_program_embedded / external_office_used
 * === false), matching deterministicPdfPayloadError in the original.
 *
 * A worker result marked JUSCITE_DOCUMENT_UNSUPPORTED with genuine structural
 * evidence (tracked changes / macros / run-spanning replacements / unresolved
 * keys / local legacy-format conversion) marks this turn eligible for
 * request_office_fallback via the runtime registry. Every other failure is an
 * ordinary tool error and never unlocks Office.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { hasStructuralOfficeFallbackEvidence } from '../server/office-fallback.js';
import { markOfficeFallbackEligible } from './office-fallback-client.js';
import { SkillCatalog } from './skill-catalog.js';

export const DOCUMENT_SKILL_EXECUTE_TOOL_NAME = 'document_skill_execute';
export const LEGAL_DOCUMENT_FORMATTING_SKILL_ID = 'legal-document-formatting';
export const DOCUMENT_UNSUPPORTED_MARKER = 'JUSCITE_DOCUMENT_UNSUPPORTED';

const MAX_OUTPUT_CHARS = 16_000;
const MAX_ARG_COUNT = 80;
const MAX_ARG_CHARS = 4_096;
const MAX_INLINE_CONTENT_CHARS = 200_000;
const MAX_PATH_CHARS = 4_096;
const WORKER_TIMEOUT_MS = 5 * 60 * 1000;
const HISTORY_PLACEHOLDER_RE = /\[(?:cache hygiene|history-only compression|historical (?:argument|context)(?: note)?)[^\]]*(?:omitted|abbreviated|placeholder|preview)[^\]]*\]/i;
const DOCUMENT_PROFILES = new Set(['legal-default', 'academic', 'litigation']);
const PATH_ARGUMENTS = new Set(['--input', '--output', '--reference', '--spec', '--structure-spec', '--values']);

const OPERATIONS: Record<string, ReadonlySet<string>> = {
  docx: new Set(['inspect', 'normalize', 'page', 'replace', 'from-markdown', 'template-fill']),
  pdf: new Set(['from-docx']),
  xlsx: new Set(['inspect', 'from-json', 'replace']),
  pptx: new Set(['inspect', 'replace']),
  reference: new Set(['inspect', 'apply']),
  profile: new Set(['profiles', 'apply']),
  legacy: new Set(['convert']),
};

export interface DocumentToolContext {
  threadId: string;
  turnId?: string;
  workspace?: string;
  mode: string;
}

export interface ToolOutcome {
  output: Record<string, unknown>;
  isError?: boolean;
}

const errorOutcome = (error: string, extra: Record<string, unknown> = {}): ToolOutcome => ({
  output: { status: 'error', error, ...extra },
  isError: true,
});

function stringArg(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function optionalStringArg(value: unknown): string | undefined {
  return value === undefined ? undefined : typeof value === 'string' ? value : undefined;
}

/** null = not a bounded string array. */
function stringArrayArg(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ARG_COUNT) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.length > MAX_ARG_CHARS) return null;
    out.push(item);
  }
  return out;
}

function hasArg(args: string[], name: string): boolean {
  const index = args.indexOf(name);
  return index >= 0 && Boolean(args[index + 1]);
}

/** Required worker args per kind/operation (original missingDocumentWorkerArgs;
 * mirrors the argparse required=True flags so the model gets a named error). */
function missingDocumentWorkerArgs(kind: string, operation: string, args: string[]): string[] {
  const required: string[] = [];
  if (kind === 'docx' && operation === 'inspect') required.push('--input');
  if (kind === 'docx' && (operation === 'normalize' || operation === 'page')) required.push('--input', '--output');
  if (kind === 'docx' && operation === 'replace') required.push('--input', '--output', '--old', '--new');
  if (kind === 'docx' && operation === 'template-fill') required.push('--input', '--output', '--values');
  if (kind === 'xlsx' && operation === 'inspect') required.push('--input');
  if (kind === 'xlsx' && operation === 'from-json') required.push('--spec', '--output');
  if (kind === 'xlsx' && operation === 'replace') required.push('--input', '--output', '--find', '--replace');
  return required.filter((flag) => !hasArg(args, flag));
}

function resolveWorkspacePath(value: string, workspace: string | undefined): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  if (trimmed === '~') return homedir();
  if (trimmed.startsWith('~/')) return resolve(homedir(), trimmed.slice(2));
  if (isAbsolute(trimmed)) return trimmed;
  return resolve(workspace?.trim() || process.cwd(), trimmed);
}

function resolveInlineOutputPath(value: string, workspace: string | undefined): string {
  const trimmed = value.trim();
  if (isAbsolute(trimmed) || trimmed === '~' || trimmed.startsWith('~/')) return resolveWorkspacePath(trimmed, workspace);
  const root = resolve(workspace?.trim() || process.cwd());
  const absolute = resolve(root, trimmed);
  if (absolute !== root && !absolute.startsWith(`${root}${sep}`)) {
    throw new Error('relative outputPath must stay inside the thread workspace');
  }
  return absolute;
}

function resolveWorkerPathArgs(args: string[], workspace: string | undefined): string[] {
  const out = [...args];
  for (let index = 0; index < out.length - 1; index += 1) {
    const flag = out[index];
    if (!flag || !PATH_ARGUMENTS.has(flag)) continue;
    const value = out[index + 1];
    if (!value || value.startsWith('-')) continue;
    out[index + 1] = resolveWorkspacePath(value, workspace);
    index += 1;
  }
  return out;
}

async function prepareDocumentWorkerArgs(input: {
  args: string[];
  content: string | undefined;
  outputPath: string | undefined;
  profile: string | undefined;
  workspace: string | undefined;
}): Promise<{ workerArgs: string[]; cleanup: () => Promise<void> }> {
  if (input.content === undefined || !input.outputPath) {
    return { workerArgs: resolveWorkerPathArgs(input.args, input.workspace), cleanup: async () => undefined };
  }
  const resolvedOutputPath = resolveInlineOutputPath(input.outputPath, input.workspace);
  const temporaryRoot = await mkdtemp(join(tmpdir(), 'juscite-document-source-'));
  const sourcePath = join(temporaryRoot, 'source.md');
  try {
    await writeFile(sourcePath, input.content, 'utf8');
  } catch (error) {
    await rm(temporaryRoot, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
  const workerArgs = ['--input', sourcePath, '--output', resolvedOutputPath, '--profile', input.profile || 'legal-default'];
  return { workerArgs, cleanup: () => rm(temporaryRoot, { recursive: true, force: true }).catch(() => undefined) };
}

let skillRootCache: string | null | undefined;

async function documentSkillRoot(): Promise<string | undefined> {
  if (skillRootCache !== undefined) return skillRootCache ?? undefined;
  const catalog = new SkillCatalog();
  await catalog.ensureLoaded();
  const skill = catalog.load(LEGAL_DOCUMENT_FORMATTING_SKILL_ID);
  skillRootCache = skill?.root ?? null;
  return skillRootCache ?? undefined;
}

function bundledOfficePython(skillRoot: string): string | undefined {
  const resourcesRoot = join(skillRoot, '..', '..');
  const candidate =
    process.platform === 'win32'
      ? join(resourcesRoot, 'office-runtime', 'python', 'python.exe')
      : join(resourcesRoot, 'office-runtime', 'python', 'bin', 'python3');
  return existsSync(candidate) ? candidate : undefined;
}

/** Packaged install (app.asar / app.asar.unpacked beside resources/): the
 * original never falls back to system Python there - end-user runtime setup is
 * disabled, a missing bundled runtime is a named reinstall error. */
function isPackagedSkillRoot(skillRoot: string): boolean {
  const resourcesRoot = join(skillRoot, '..', '..');
  return existsSync(join(resourcesRoot, 'app.asar')) || existsSync(join(resourcesRoot, 'app.asar.unpacked'));
}

interface PythonLauncher {
  command: string;
  prefix: string[];
  /** Bundled python-build-standalone needs PYTHONHOME re-anchoring. */
  env?: Record<string, string>;
}

function pythonCandidates(skillRoot: string): PythonLauncher[] {
  const bundled = bundledOfficePython(skillRoot);
  if (bundled) {
    return [
      {
        command: bundled,
        prefix: [],
        env: { PYTHONHOME: join(skillRoot, '..', '..', 'office-runtime', 'python') },
      },
    ];
  }
  if (isPackagedSkillRoot(skillRoot)) return [];
  const seen = new Set<string>();
  const out: PythonLauncher[] = [];
  const add = (command: string | undefined, prefix: string[] = []) => {
    const value = command?.trim();
    if (!value) return;
    const id = `${value}\u0000${prefix.join('\u0000')}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ command: value, prefix });
  };
  add(process.env.JUSCITE_OFFICE_PYTHON);
  add(process.env.JUSCITE_SKILL_PYTHON);
  add(process.env.JUSCITE_PYTHON);
  add(process.env.JUSCITE_OCR_PYTHON);
  add('python3');
  add('python');
  if (process.platform === 'win32') add('py', ['-3']);
  return out;
}

async function runProcess(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  extraEnv: Record<string, string> = {},
): Promise<{ stdout: string; stderr: string; exitCode: number | null; error?: string }> {
  return new Promise((resolveResult) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let child;
    try {
      child = spawn(command, args, {
        cwd,
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...extraEnv },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      resolveResult({ stdout, stderr, exitCode: null, error: errorMessage(error) });
      return;
    }
    const append = (current: string, chunk: Buffer | string): string => {
      const next = current + (Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk);
      return next.length <= MAX_OUTPUT_CHARS ? next : next.slice(-MAX_OUTPUT_CHARS);
    };
    child.stdout?.on('data', (chunk) => {
      stdout = append(stdout, chunk);
    });
    child.stderr?.on('data', (chunk) => {
      stderr = append(stderr, chunk);
    });
    const finish = (result: { exitCode: number | null; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveResult({ stdout, stderr, ...result });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.on('error', (error) => finish({ exitCode: null, error: errorMessage(error) }));
    child.on('close', (code) => {
      finish({
        exitCode: code,
        ...(timedOut ? { error: `document Skill execution timed out after ${timeoutMs}ms` } : {}),
      });
    });
  });
}

async function findPython(skillRoot: string): Promise<PythonLauncher | undefined> {
  for (const candidate of pythonCandidates(skillRoot)) {
    // explicit/bundled launchers are filesystem paths; PATH commands
    // (python3/python/py) are resolved by the OS at spawn time
    const looksLikePath = isAbsolute(candidate.command) || candidate.command.includes('/') || candidate.command.includes('\\');
    if (looksLikePath && !existsSync(candidate.command)) continue;
    const result = await runProcess(
      candidate.command,
      [...candidate.prefix, '-c', 'import sys; raise SystemExit(0 if sys.version_info[:2] >= (3,10) else 1)'],
      process.cwd(),
      8_000,
      candidate.env,
    );
    if (!result.error && result.exitCode === 0) return candidate;
  }
  return undefined;
}

function parseWorkerJson(stdout: string): Record<string, unknown> | undefined {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(lines[index] ?? '') as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // keep scanning older lines in case a library wrote noise after the JSON
    }
  }
  return undefined;
}

/** Original deterministicPdfPayloadError. */
function deterministicPdfPayloadError(payload: Record<string, unknown>): string | undefined {
  if (payload.status !== 'ok') return undefined;
  const verification =
    payload.verification && typeof payload.verification === 'object' && !Array.isArray(payload.verification)
      ? (payload.verification as Record<string, unknown>)
      : {};
  if (payload.converter !== 'juscite-reportlab-bundled') {
    return 'PDF worker used an untrusted external converter instead of Juscite bundled rendering.';
  }
  if (
    verification.songti_embedded !== true ||
    verification.font_program_embedded !== true ||
    verification.external_office_used !== false
  ) {
    return 'PDF worker did not prove that the bundled Chinese font was embedded without external Office/PDF software.';
  }
  return undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Full document_skill_execute implementation. */
export async function documentSkillExecute(args: Record<string, unknown>, ctx: DocumentToolContext): Promise<ToolOutcome> {
  const kind = stringArg(args.kind);
  const operation = stringArg(args.operation);
  const workerArgs = stringArrayArg(args.args);
  const content = optionalStringArg(args.content);
  const outputPath = optionalStringArg(args.outputPath);
  const profile = optionalStringArg(args.profile);

  if (args.content !== undefined && content === undefined) return errorOutcome('content must be a string');
  if (args.outputPath !== undefined && outputPath === undefined) return errorOutcome('outputPath must be a string');
  if (args.profile !== undefined && profile === undefined) return errorOutcome('profile must be a string');
  if (!kind || !OPERATIONS[kind]) return errorOutcome(`unsupported document worker kind: ${kind || '(empty)'}`);
  if (!operation || !OPERATIONS[kind]?.has(operation)) {
    return errorOutcome(
      `unsupported ${kind} operation: ${operation || '(empty)'}; supported operations: ${[...(OPERATIONS[kind] ?? [])].join(', ')}`,
    );
  }
  if (!workerArgs) return errorOutcome('args must be a bounded string array');
  if (content !== undefined && content.length > MAX_INLINE_CONTENT_CHARS) {
    return errorOutcome(`content exceeds ${MAX_INLINE_CONTENT_CHARS} characters`);
  }
  if (content !== undefined && !content.trim()) return errorOutcome('content must not be empty for inline document creation');
  if (content !== undefined && HISTORY_PLACEHOLDER_RE.test(content)) {
    return errorOutcome(
      'content contains a history/cache-hygiene placeholder. Send the complete final Markdown正文 verbatim in this call; do not send a preview, omitted/truncated marker, or meta-comment.',
    );
  }
  const supportsInlineContent = kind === 'docx' && operation === 'from-markdown';
  if (content !== undefined && !supportsInlineContent) {
    return errorOutcome('inline content is supported only for docx/from-markdown; use open-kimi-ppt for presentation creation');
  }
  if (content !== undefined && !outputPath) return errorOutcome('outputPath is required for inline docx/from-markdown content');
  if (outputPath !== undefined && content === undefined) {
    return errorOutcome('outputPath is a top-level option only for inline docx/from-markdown; use args otherwise');
  }
  if (outputPath && (outputPath.length > MAX_PATH_CHARS || !outputPath.toLowerCase().endsWith('.docx'))) {
    return errorOutcome('outputPath must be a bounded .docx path');
  }
  if (content !== undefined && workerArgs.length > 0) {
    return errorOutcome('args cannot be combined with inline content; use content, outputPath, and profile only');
  }
  if (profile && !DOCUMENT_PROFILES.has(profile)) return errorOutcome(`unsupported document profile: ${profile}`);
  if (profile && (content === undefined || kind !== 'docx')) {
    return errorOutcome('profile is a top-level option only for inline docx/from-markdown; use args for other operations');
  }
  if (kind === 'docx' && operation === 'from-markdown' && content === undefined && (!hasArg(workerArgs, '--input') || !hasArg(workerArgs, '--output'))) {
    return errorOutcome('docx/from-markdown requires inline content + outputPath, or args containing --input and --output');
  }
  if (kind === 'pdf' && operation === 'from-docx' && (!hasArg(workerArgs, '--input') || !hasArg(workerArgs, '--output'))) {
    return errorOutcome('pdf/from-docx requires args containing --input and --output');
  }
  const missing = missingDocumentWorkerArgs(kind, operation, workerArgs);
  if (missing.length > 0) {
    return errorOutcome(`${kind}/${operation} requires args containing: ${missing.join(', ')}`);
  }

  const skillRoot = await documentSkillRoot();
  if (!skillRoot) return errorOutcome('legal-document-formatting Skill is unavailable');
  const runner = join(skillRoot, 'scripts', 'skill_runner.py');
  try {
    const runnerStat = await stat(runner);
    if (!runnerStat.isFile()) throw new Error('managed document Skill runner is missing');
  } catch (error) {
    return errorOutcome(errorMessage(error));
  }
  const python = await findPython(skillRoot);
  if (!python) {
    return {
      output: {
        status: 'error',
        stage: 'runtime',
        error: 'Bundled Office Python runtime is missing or cannot start. Reinstall Juscite; end-user runtime setup is disabled.',
        office_fallback_allowed: false,
      },
      isError: true,
    };
  }

  let prepared: { workerArgs: string[]; cleanup: () => Promise<void> };
  try {
    prepared = await prepareDocumentWorkerArgs({ args: workerArgs, content, outputPath, profile, workspace: ctx.workspace });
  } catch (error) {
    return errorOutcome(errorMessage(error));
  }
  const result = await runProcess(
    python.command,
    [...python.prefix, runner, kind, operation, ...prepared.workerArgs],
    skillRoot,
    WORKER_TIMEOUT_MS,
    python.env,
  ).finally(prepared.cleanup);
  if (result.error) {
    return {
      output: { status: 'error', stage: 'runtime', error: result.error, office_fallback_allowed: false },
      isError: true,
    };
  }
  const payload = parseWorkerJson(result.stdout);
  if (!payload) {
    return {
      output: {
        status: 'error',
        stage: 'worker',
        error: (result.stderr || result.stdout || 'document worker returned no JSON').slice(-2_400),
        office_fallback_allowed: false,
      },
      isError: true,
    };
  }
  if (kind === 'pdf' && operation === 'from-docx') {
    const verificationError = deterministicPdfPayloadError(payload);
    if (verificationError) {
      return {
        output: { status: 'error', stage: 'verification', error: verificationError, office_fallback_allowed: false },
        isError: true,
      };
    }
  }
  // Compatibility cleanup for older worker builds. Fallback authorization
  // itself is runtime-memory based; model-created files cannot unlock it.
  const fallbackTicket = typeof payload.fallback_ticket === 'string' ? payload.fallback_ticket : '';
  if (fallbackTicket) await unlink(fallbackTicket).catch(() => undefined);
  delete payload.fallback_ticket;
  delete payload.fallback;
  let fallbackAvailable = false;
  if (payload.status === 'unsupported' && payload.marker === DOCUMENT_UNSUPPORTED_MARKER && hasStructuralOfficeFallbackEvidence(payload.detail)) {
    const reason = stringArg(payload.reason);
    if (reason && ctx.turnId) {
      fallbackAvailable = await markOfficeFallbackEligible(ctx.threadId, ctx.turnId, {
        reason,
        operation: stringArg(payload.operation) || operation,
      }).catch(() => false);
    }
  }
  const output = {
    ...payload,
    kind,
    ...(fallbackAvailable ? { fallback_available: true } : { office_fallback_allowed: false }),
  };
  return { output, isError: result.exitCode !== 0 || payload.status === 'error' };
}
