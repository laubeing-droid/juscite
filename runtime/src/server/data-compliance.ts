/**
 * I1 合规任务 - the /data-compliance/* route family backend.
 *
 * Semantics ported (logic rewritten; no reference file copied) from the
 * original juscite-Kun版:
 *   server/routes/data-compliance.js        (9 endpoints, JSON+multipart)
 *   services/data-compliance-task-service.js (task state, worker lifecycle,
 *                                             result/download mapping)
 *   adapters/tool/builtin-data-compliance-tool.js (input/output shape)
 * Audit: docs/audit/named-caliber-2.md §5-I1 (9-endpoint evidence,
 * accepted target depth).
 *
 * Architecture translation ("service 依赖接现状资源树"):
 *  - the compliance web tree is NOT copied into runtime/src. It is located at
 *    the current resource tree: JUSCITE_COMPLIANCE_WEB_ROOT first, then the
 *    packaged app.asar.unpacked/vendor path next to the runtime binary;
 *  - Python resolves COMPLIANCEAI_PYTHON/PYTHON/PYTHON3, then the bundled
 *    office-runtime CPython (3.11), then PATH; a project venv under
 *    {dataDir}/data-compliance/python-venv is created and requirements are
 *    installed exactly like the original. JUSCITE_BUNDLED_COMPLIANCE_RUNTIME=1
 *    marks a pre-provisioned interpreter (the original skip flag);
 *  - tasks live under {dataDir}/data-compliance/tasks/<10-hex>/task_state.json
 *    and the worker is `compliance_worker.py <mode> --payload ... --output`.
 *
 * All endpoints are REAL implementations: no 501/stub fallback. When the
 * Python toolchain is genuinely absent, /environment answers the original
 * 503 {ok:false,error,fix[,installing]} contract (fail-closed, never a crash)
 * and task creation answers 400 with the same reason.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { Readable as ReadableStream } from 'node:stream';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { resolveUnderAnyRoot, resolveUnderRoot } from './path-guard.js';
import { requestCredentials } from './request-context.js';

const BUNDLE_RELATIVE = join('vendor', 'data-compliance-review-codex', 'data-compliance-web');
const VENV_DIR_NAME = 'python-venv';
const CORE_DEPENDENCY_MARKER = '.juscite-core-deps-installed';
const HEAVY_DEPENDENCY_MARKER = '.juscite-heavy-deps-installed';
/** Heavy OCR deps are installed BEST-EFFORT after the core marker exists (B0-R6). */
const HEAVY_PIP_PACKAGES = ['paddlepaddle', 'paddleocr'] as const;
const HEAVY_INSTALL_BUDGET_MS_DEFAULT = 45 * 60_000;
const MIN_PYTHON = { major: 3, minor: 11 } as const;
const MAX_PYTHON = { major: 3, minor: 12 } as const;
const PYTHON_COMMANDS = process.platform === 'win32' ? ['python', 'python3', 'py'] : ['python3', 'python'];
const POLL_INTERVAL_MS = 1_000;
const MAX_POLL_MINUTES = 30;

// ---------------------------------------------------------------------------
// B0-R6 (ISSUES-01) pip index strategy: the 0.2.0 shell chain hard-coded two
// mirrors in ONE all-or-nothing install of the FULL requirements (incl.
// ~700MB paddlepaddle), so any single slow/broken mirror made the whole
// redaction page unusable. Strategy here, in order:
//   1. OFFLINE FIRST — a staged wheel dir (`pip download` prebundle shipped as
//      a product resource, `JUSCITE_PIP_WHEEL_DIR` overridable) installs the
//      core set with --no-index; a fully offline machine converges;
//   2. mirror chain — JUSCITE_PIP_INDEX_URL override first (trusted-host),
//      then the user's own pip configuration, then known CN mirrors +
//      upstream pypi, each PROBED for reachability before it is tried;
//   3. every failure is named (labels actually attempted + the override hint).
// ---------------------------------------------------------------------------
const PIP_INDEX_MIRRORS = [
  'https://pypi.tuna.tsinghua.edu.cn/simple',
  'https://mirrors.aliyun.com/pypi/simple',
  'https://pypi.org/simple',
];
const PIP_DEFAULT_CONFIG_LABEL = 'pip 自身配置';
const PIP_INDEX_PROBE_TIMEOUT_MS = 5_000;

export interface PipIndexCandidate {
  indexUrl: string | null;
  label: string;
  trustedHost: boolean;
}

function hasUserPipConfiguration(env: NodeJS.ProcessEnv): boolean {
  return Boolean((env.PIP_INDEX_URL ?? '').trim() || (env.PIP_EXTRA_INDEX_URL ?? '').trim() || (env.PIP_CONFIG_FILE ?? '').trim());
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

export function resolvePipIndexCandidates(env: NodeJS.ProcessEnv = process.env): PipIndexCandidate[] {
  const override = (env.JUSCITE_PIP_INDEX_URL ?? '').trim();
  const candidates: PipIndexCandidate[] = [];
  const seen = new Set<string>();
  const pushUrl = (url: string, trustedHost: boolean): void => {
    const hostname = hostnameOf(url);
    if (!hostname) return;
    const key = url.replace(/\/+$/, '');
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ indexUrl: url, label: hostname, trustedHost });
  };
  if (override) pushUrl(override, true);
  const pipConfigCandidate: PipIndexCandidate = { indexUrl: null, label: PIP_DEFAULT_CONFIG_LABEL, trustedHost: false };
  const userConfig = hasUserPipConfiguration(env);
  if (userConfig) candidates.push(pipConfigCandidate);
  for (const mirror of PIP_INDEX_MIRRORS) pushUrl(mirror, false);
  if (!userConfig) candidates.push(pipConfigCandidate);
  return candidates;
}

export function pipIndexArgs(candidate: PipIndexCandidate): string[] {
  if (!candidate.indexUrl) return [];
  const args = ['-i', candidate.indexUrl];
  if (candidate.trustedHost) {
    const hostname = hostnameOf(candidate.indexUrl);
    if (hostname) args.push('--trusted-host', hostname);
  }
  return args;
}

async function probePipIndex(indexUrl: string, timeoutMs = PIP_INDEX_PROBE_TIMEOUT_MS): Promise<boolean> {
  const doFetch = globalThis.fetch;
  if (!doFetch) return true;
  const probeUrl = `${indexUrl.replace(/\/+$/, '')}/pip/`;
  try {
    const response = await doFetch(probeUrl, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
    try {
      await response.body?.cancel();
    } catch {
      /* body drain is best effort */
    }
    return response.ok || response.status === 403;
  } catch {
    return false;
  }
}

/** Probe candidates in parallel; when NOTHING is reachable keep them all so the
 * attempts still run and name their failure (parity with the shell chain). */
async function selectReachablePipIndexes(candidates: PipIndexCandidate[]): Promise<PipIndexCandidate[]> {
  const reachability = await Promise.all(
    candidates.map(async (candidate) => (candidate.indexUrl ? probePipIndex(candidate.indexUrl) : true))
  );
  const reachable = candidates.filter((_, index) => reachability[index]);
  if (reachable.some((candidate) => candidate.indexUrl)) return reachable;
  return [
    ...candidates.filter((candidate) => !candidate.indexUrl),
    ...candidates.filter((candidate) => candidate.indexUrl),
  ];
}

function describePipIndexes(candidates: PipIndexCandidate[]): string {
  return candidates.map((candidate) => candidate.label).join('、');
}

/** Split requirements.txt into core (page-usable) and heavy (best-effort OCR)
 * halves. Comment/blank lines are preserved out; heavy lines are matched by
 * normalized top-level package name. Exported for the B0-R6 probe. */
export function splitRequirements(requirementsPath: string, outDir: string): { corePath: string; heavyPath: string; heavyCount: number } {
  const lines = readFileSync(requirementsPath, 'utf8').split(/\r?\n/);
  const isHeavy = (line: string): boolean => {
    const name = line.trim().toLowerCase().split(/[\s>=<;!#\[]/, 1)[0]?.trim() ?? '';
    return (HEAVY_PIP_PACKAGES as readonly string[]).includes(name);
  };
  const core: string[] = [];
  const heavy: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    (isHeavy(trimmed) ? heavy : core).push(trimmed);
  }
  mkdirSync(outDir, { recursive: true });
  const corePath = join(outDir, 'requirements-core.txt');
  const heavyPath = join(outDir, 'requirements-heavy.txt');
  writeFileSync(corePath, `${core.join('\n')}\n`, 'utf8');
  writeFileSync(heavyPath, `${heavy.join('\n')}\n`, 'utf8');
  return { corePath, heavyPath, heavyCount: heavy.length };
}

/** Staged offline wheel dir: env override, then `pip-wheels` next to the
 * requirements tree (the packaged product resource location). */
export function resolvePipWheelDir(webRoot: string | undefined): string | undefined {
  const env = process.env.JUSCITE_PIP_WHEEL_DIR?.trim();
  const candidates = [env, webRoot ? join(webRoot, 'pip-wheels') : undefined];
  for (const candidate of candidates) {
    if (candidate && readdirSyncSafe(candidate).length > 0) return candidate;
  }
  return undefined;
}

function readdirSyncSafe(dir: string): string[] {
  try {
    return readdirSync(dir).filter((name) => name.endsWith('.whl'));
  } catch {
    return [];
  }
}
const REVIEW_FILE_KEYS = ['report', 'report_md', 'remediation', 'evidence', 'sdk_pack', 'cross_border_pack', 'privacy_pack', 'code_suggestions'] as const;
const DESENSITIZE_FILE_KEYS = ['desensitized_output', 'desensitization_report', 'desensitization_report_md', 'retention_note', 'subject_mapping_md', 'subject_mapping_json'] as const;
const REVIEW_DOWNLOAD_EXT: Record<string, string> = {
  report: '.json',
  report_md: '.md',
  remediation: '.json',
  evidence: '.json',
  sdk_pack: '.json',
  cross_border_pack: '.json',
  privacy_pack: '.json',
  code_suggestions: '.md',
};
const DESENSITIZE_DOWNLOAD_EXT: Record<string, string> = {
  desensitized_output: '',
  desensitization_report: '.json',
  desensitization_report_md: '.md',
  retention_note: '.txt',
  subject_mapping_md: '.md',
  subject_mapping_json: '.json',
};

export interface DataComplianceUpload {
  name?: string;
  type?: string;
  dataBase64?: string;
  filePath?: string;
}

export interface DataComplianceTaskInput {
  mode: 'review' | 'desensitize';
  documentName?: string;
  inputText?: string;
  reviewType?: 'document' | 'code';
  outputDir?: string;
  outputFormat?: 'md' | 'docx' | 'pdf' | 'txt';
  redactionMode?: 'standard' | 'agent_enhanced';
  file?: DataComplianceUpload;
  files?: DataComplianceUpload[];
  /** B10 安全审计: the caller's managed workspace (the model channel passes
   * its thread workspace). file.filePath / outputDir must resolve under
   * workspace ∪ dataDir (shared path guard) - absolute paths elsewhere are
   * a named 400 refusal, never an arbitrary copy-in/write-out. */
  workspace?: string;
}

export interface DataComplianceTaskState {
  id: string;
  document_name: string;
  product_type: 'review' | 'desensitize';
  review_type?: 'document' | 'code';
  input_type?: 'text' | 'file' | 'batch';
  input_path?: string;
  input_manifest_path?: string;
  input_files?: Array<Record<string, unknown>>;
  original_filename?: string;
  stored_filename?: string;
  output_dir?: string;
  output_format?: string;
  redaction_mode?: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  created_at: string;
  completed_at?: string;
  progress?: { step: number; total_steps: number; message: string; status: string; percent?: number };
  result?: Record<string, string>;
  error?: string;
}

export interface DataComplianceEnvironmentCheck {
  ok: boolean;
  python?: string;
  reason?: string;
  fix?: string;
  installing?: boolean;
}

// ---------------------------------------------------------------------------
// resource tree / Python resolution
// ---------------------------------------------------------------------------

/** Locate the compliance web tree in the CURRENT resource layout. */
export function resolveComplianceWebRoot(appRoot = dirname(process.execPath)): string | undefined {
  const envRoot = process.env.JUSCITE_COMPLIANCE_WEB_ROOT?.trim();
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates = [
    envRoot,
    join(appRoot, BUNDLE_RELATIVE),
    join(appRoot, 'resources', 'app.asar.unpacked', BUNDLE_RELATIVE),
    join(appRoot, '..', 'resources', 'app.asar.unpacked', BUNDLE_RELATIVE),
    resourcesPath ? join(resourcesPath, 'app.asar.unpacked', BUNDLE_RELATIVE) : undefined,
    join(process.cwd(), BUNDLE_RELATIVE),
    join(process.cwd(), '..', BUNDLE_RELATIVE),
  ].filter((candidate): candidate is string => Boolean(candidate));
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'compliance_worker.py'))) return candidate;
  }
  return undefined;
}

function bundledOfficePythonCandidates(webRoot: string | undefined): string[] {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates: string[] = [];
  if (webRoot) {
    // .../resources/app.asar.unpacked/vendor/data-compliance-review-codex/data-compliance-web
    const resourcesRoot = resolve(webRoot, '..', '..', '..', '..');
    candidates.push(join(resourcesRoot, 'office-runtime', 'python', 'python.exe'));
    candidates.push(join(resourcesRoot, 'office-runtime', 'python', 'bin', 'python3'));
  }
  if (resourcesPath) {
    candidates.push(join(resourcesPath, 'office-runtime', 'python', 'python.exe'));
    candidates.push(join(resourcesPath, 'office-runtime', 'python', 'bin', 'python3'));
  }
  const appRoot = dirname(process.execPath);
  candidates.push(join(appRoot, 'resources', 'office-runtime', 'python', 'python.exe'));
  candidates.push(join(process.cwd(), 'packaging', 'out', 'app-dir', 'resources', 'office-runtime', 'python', 'python.exe'));
  return candidates;
}

function parsePythonVersion(output: string): { major: number; minor: number } | null {
  const match = /Python\s+(\d+)\.(\d+)/.exec(output.trim());
  return match ? { major: Number(match[1]), minor: Number(match[2]) } : null;
}

function isSupportedPython(output: string): boolean {
  const version = parsePythonVersion(output);
  if (!version) return false;
  return version.major === MIN_PYTHON.major && version.minor >= MIN_PYTHON.minor && version.minor <= MAX_PYTHON.minor;
}

function nowIso(): string {
  return new Date().toISOString();
}

function shortId(): string {
  return createHash('sha256').update(`${Date.now()}-${Math.random()}`).digest('hex').slice(0, 10);
}

function isValidTaskId(taskId: string): boolean {
  return /^[a-f0-9]{10}$/.test(taskId);
}

function safeFilename(name: string): string {
  const base = (name ?? '').trim() || 'upload';
  const stem = base.replace(/\.[^.]+$/, '');
  const suffix = base.slice(stem.length);
  const safeStem = stem.replace(/[^\w\u4e00-\u9fa5.-]+/g, '_').replace(/^[._]+|[._]+$/g, '') || 'upload';
  return `${safeStem}${suffix.toLowerCase() || '.txt'}`;
}

function uniqueSafeFilename(name: string, used: Set<string>): string {
  const safe = safeFilename(name);
  const dotIndex = safe.lastIndexOf('.');
  const stem = dotIndex > 0 ? safe.slice(0, dotIndex) : safe;
  const suffix = dotIndex > 0 ? safe.slice(dotIndex) : '';
  let candidate = safe;
  let counter = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${stem}_${counter}${suffix}`;
    counter += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

/** B10 安全审计: containment 判定统一走共享守卫 server/path-guard.ts（normalize
 * + relative，win32 盘符切换/UNC/`..` 链/大小写不敏感同一口径），本文件不再
 * 各写一份 startsWith 前缀判定。 */
function isInsideDir(candidate: string, rootDir: string): boolean {
  return resolveUnderRoot(rootDir, candidate).ok;
}

function contentTypeOf(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.json') return 'application/json';
  if (ext === '.md') return 'text/markdown';
  if (ext === '.txt') return 'text/plain';
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  return 'application/octet-stream';
}

// ---------------------------------------------------------------------------
// service
// ---------------------------------------------------------------------------

export interface DataComplianceServiceOptions {
  dataDir: string;
  webRoot?: string;
  logDir?: string;
}

export class DataComplianceTaskService {
  readonly dataDir: string;
  readonly tasksDir: string;
  readonly venvDir: string;
  readonly webRoot?: string;
  readonly logDir: string;
  pythonBin: string | null = null;
  private envInstallPromise: Promise<void> | null = null;
  private envInstallError = '';
  private readonly runningChildren = new Map<string, ChildProcess>();

  constructor(options: DataComplianceServiceOptions) {
    this.dataDir = options.dataDir;
    this.tasksDir = join(options.dataDir, 'data-compliance', 'tasks');
    this.venvDir = join(options.dataDir, 'data-compliance', VENV_DIR_NAME);
    this.webRoot = options.webRoot && existsSync(join(options.webRoot, 'compliance_worker.py')) ? options.webRoot : resolveComplianceWebRoot();
    this.logDir = options.logDir ?? join(options.dataDir, 'logs');
    this.pythonBin = this.resolvePythonExecutable();
    mkdirSync(this.tasksDir, { recursive: true });
    this.markInterruptedTasks();
  }

  private venvPythonPath(): string {
    return process.platform === 'win32' ? join(this.venvDir, 'Scripts', 'python.exe') : join(this.venvDir, 'bin', 'python');
  }

  private canRunPython(command: string): boolean {
    try {
      const result = spawnSync(command, ['--version'], {
        env: this.pythonEnvironment(command),
        shell: false,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 8_000,
        windowsHide: true,
      });
      return result.status === 0 && isSupportedPython(`${result.stdout ?? ''}\n${result.stderr ?? ''}`);
    } catch {
      return false;
    }
  }

  private tryResolvePython(candidate: string | undefined): string | null {
    const value = candidate?.trim();
    if (!value) return null;
    if (isAbsolute(value) && !existsSync(value)) return null;
    return this.canRunPython(value) ? value : null;
  }

  resolvePythonExecutable(): string | null {
    const venv = this.venvPythonPath();
    if (this.canRunPython(venv)) return venv;
    const explicit = this.tryResolvePython(process.env.COMPLIANCEAI_PYTHON);
    if (explicit) return explicit;
    for (const bundled of bundledOfficePythonCandidates(this.webRoot)) {
      if (existsSync(bundled)) {
        const resolved = this.tryResolvePython(bundled);
        if (resolved) return resolved;
      }
    }
    for (const candidate of [process.env.PYTHON, process.env.PYTHON3, ...PYTHON_COMMANDS]) {
      const resolved = this.tryResolvePython(candidate);
      if (resolved) return resolved;
    }
    return null;
  }

  private pythonEnvironment(python: string): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (process.env.JUSCITE_BUNDLED_COMPLIANCE_PYTHONHOME) env.PYTHONHOME = process.env.JUSCITE_BUNDLED_COMPLIANCE_PYTHONHOME;
    if (python === this.venvPythonPath()) {
      // venv interpreters are self-contained
      delete env.PYTHONHOME;
    }
    return env;
  }

  private bundledRuntimeInterpreter(): boolean {
    if (process.env.JUSCITE_BUNDLED_COMPLIANCE_RUNTIME !== '1') return false;
    const configured = process.env.COMPLIANCEAI_PYTHON?.trim();
    if (!configured || !this.pythonBin) return false;
    if (configured === this.pythonBin) return true;
    return isAbsolute(configured) && isAbsolute(this.pythonBin) && resolve(configured) === resolve(this.pythonBin);
  }

  private dependencyMarkerPath(): string {
    return join(this.venvDir, CORE_DEPENDENCY_MARKER);
  }

  private environmentReady(): boolean {
    if (this.bundledRuntimeInterpreter()) return true;
    const venvPython = this.venvPythonPath();
    if (!this.canRunPython(venvPython)) return false;
    const requirements = this.webRoot ? join(this.webRoot, 'requirements.txt') : undefined;
    if (!requirements || !existsSync(requirements)) return true;
    return existsSync(this.dependencyMarkerPath());
  }

  /** 503 face of GET /data-compliance/environment (original checkEnvironment).
   * A missing interpreter is an honest 503; a first-run dependency install is
   * reported as installing:true while it runs in the background (never a
   * request that hangs for minutes). */
  async checkEnvironment(): Promise<DataComplianceEnvironmentCheck> {
    this.pythonBin = this.resolvePythonExecutable();
    if (!this.webRoot) {
      return {
        ok: false,
        reason: '未找到数据合规 Web 资源树（vendor/data-compliance-review-codex/data-compliance-web/compliance_worker.py）',
        fix: '请确认安装包完整，或设置 JUSCITE_COMPLIANCE_WEB_ROOT 指向 data-compliance-web 目录。',
      };
    }
    if (!this.pythonBin) {
      return {
        ok: false,
        reason: '未找到 Python 3.11-3.12 解释器',
        fix: '请点击“重试”让 juscite 自动安装内置 Python 3.11。',
      };
    }
    if (this.environmentReady()) return { ok: true, python: this.pythonBin };
    if (this.envInstallError) {
      return {
        ok: false,
        reason: `Python 环境准备失败: ${this.envInstallError}`,
        fix: '请点击“重试”让 juscite 自动重建数据合规 Python 环境，并检查网络是否允许下载依赖。',
      };
    }
    if (!this.envInstallPromise) {
      this.envInstallPromise = this.ensurePythonEnvironment()
        .catch((err) => {
          this.envInstallError = String((err as Error)?.message ?? err);
          throw err;
        })
        .finally(() => {
          this.envInstallPromise = null;
        });
      // the background promise needs a rejection sink; the recorded error is
      // surfaced by the next status call
      void this.envInstallPromise.catch(() => undefined);
    }
    return {
      ok: false,
      installing: true,
      reason: '正在准备数据合规 Python 环境（首次使用需要安装依赖，请稍候重试）。',
    };
  }

  private async ensurePythonEnvironment(): Promise<void> {
    if (this.bundledRuntimeInterpreter()) return;
    const requirementsPath = this.webRoot ? join(this.webRoot, 'requirements.txt') : '';
    const venvPython = this.venvPythonPath();
    if (!this.canRunPython(venvPython)) {
      const basePython = this.pythonBin;
      if (!basePython) throw new Error('未找到可用的 Python 解释器来创建 venv');
      const created = await this.runCommand(basePython, ['-m', 'venv', this.venvDir], 10 * 60_000);
      if (created.exitCode !== 0) throw new Error(`创建 venv 失败: ${created.stderr || created.stdout}`);
    }
    this.pythonBin = venvPython;
    if (!requirementsPath || !existsSync(requirementsPath)) return;
    if (existsSync(this.dependencyMarkerPath())) return;
    const split = splitRequirements(requirementsPath, this.venvDir);
    const wheelDir = resolvePipWheelDir(this.webRoot);
    const candidates = await selectReachablePipIndexes(resolvePipIndexCandidates());
    const installed = await this.runPipInstallWithFallback(venvPython, split.corePath, { wheelDir, candidates });
    if (!installed.ok) {
      throw new Error(
        `安装 Python 依赖失败：已依次尝试 ${describePipIndexes(installed.attempted)} 均未成功。` +
        `请检查网络后重试，或设置 JUSCITE_PIP_INDEX_URL 指定可用的镜像源。` +
        ` ${(installed.last?.stderr || installed.last?.stdout || '').trim().slice(0, 400)}`
      );
    }
    this.envLog(`core dependencies installed via ${installed.successWith}; heavy(best-effort) lines=${split.heavyCount}`);
    mkdirSync(this.venvDir, { recursive: true });
    writeFileSync(
      this.dependencyMarkerPath(),
      JSON.stringify({ checked_at: nowIso(), requirements: requirementsPath, strategy: 'b0r6-core-first' }),
      'utf8',
    );
    // Heavy OCR deps (paddle) are best-effort AFTER the core marker exists:
    // a slow/broken paddle download must never keep the redaction page down.
    if (split.heavyCount > 0 && !existsSync(join(this.venvDir, HEAVY_DEPENDENCY_MARKER))) {
      void this.installHeavyDependencies(venvPython, split.heavyPath, { wheelDir, candidates }).catch(() => undefined);
    }
  }

  /** Offline-first, then the probed mirror chain. Every attempt is named. */
  private async runPipInstallWithFallback(
    venvPython: string,
    requirementsPath: string,
    options: { wheelDir?: string; candidates: PipIndexCandidate[] }
  ): Promise<{ ok: boolean; successWith: string | null; attempted: PipIndexCandidate[]; last?: { exitCode: number; stdout: string; stderr: string } }> {
    const attempts: Array<{ candidate: PipIndexCandidate; args: string[] }> = [];
    if (options.wheelDir) {
      attempts.push({
        candidate: { indexUrl: null, label: '离线 wheel 包', trustedHost: false },
        args: ['--no-index', '--find-links', options.wheelDir],
      });
    }
    for (const candidate of options.candidates) {
      attempts.push({ candidate, args: pipIndexArgs(candidate) });
    }
    const attempted: PipIndexCandidate[] = [];
    let last: { exitCode: number; stdout: string; stderr: string } | undefined;
    for (const attempt of attempts) {
      attempted.push(attempt.candidate);
      this.envLog(`pip attempt: ${attempt.candidate.label} -> ${requirementsPath}`);
      const result = await this.runCommand(
        venvPython,
        ['-m', 'pip', 'install', '--disable-pip-version-check', ...attempt.args, '-r', requirementsPath],
        15 * 60_000,
      );
      last = result;
      if (result.exitCode === 0) {
        return { ok: true, successWith: attempt.candidate.label, attempted, last };
      }
      this.envLog(`pip attempt failed via ${attempt.candidate.label}: ${(result.stderr || result.stdout).trim().slice(0, 300)}`);
    }
    return { ok: false, successWith: null, attempted, last };
  }

  /** Best-effort heavy install: own marker, own budget, NEVER fatal. */
  private async installHeavyDependencies(
    venvPython: string,
    heavyRequirementsPath: string,
    options: { wheelDir?: string; candidates: PipIndexCandidate[] }
  ): Promise<void> {
    const budgetMs = Number(process.env.JUSCITE_PIP_HEAVY_BUDGET_MS) > 0
      ? Number(process.env.JUSCITE_PIP_HEAVY_BUDGET_MS)
      : HEAVY_INSTALL_BUDGET_MS_DEFAULT;
    const attempts: string[][] = [];
    if (options.wheelDir) attempts.push(['--no-index', '--find-links', options.wheelDir]);
    for (const candidate of options.candidates) attempts.push(pipIndexArgs(candidate));
    this.envLog(`heavy(best-effort) install starting; budgetMs=${budgetMs}`);
    for (const args of attempts) {
      const result = await this.runCommand(
        venvPython,
        ['-m', 'pip', 'install', '--disable-pip-version-check', ...args, '-r', heavyRequirementsPath],
        budgetMs,
      );
      if (result.exitCode === 0) {
        writeFileSync(
          join(this.venvDir, HEAVY_DEPENDENCY_MARKER),
          JSON.stringify({ checked_at: nowIso() }),
          'utf8',
        );
        this.envLog('heavy(best-effort) install ok');
        return;
      }
      this.envLog(`heavy(best-effort) attempt failed: ${(result.stderr || result.stdout).trim().slice(0, 300)}`);
    }
    // NAMED degradation: the page stays usable (core marker is what counts);
    // OCR-heavy paths degrade to the worker's local-text fallback at runtime.
    this.envLog('heavy(best-effort) install FAILED; core features remain available (OCR fallback active)');
  }

  /** Append-only install log next to the service logs (diagnosis surface). */
  private envLog(message: string): void {
    try {
      mkdirSync(this.logDir, { recursive: true });
      appendFileSync(join(this.logDir, 'data-compliance-env.log'), `${new Date().toISOString()} ${message}\n`, 'utf8');
    } catch {
      /* logging must never break the install chain */
    }
  }

  private runCommand(command: string, args: string[], timeoutMs: number): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return new Promise((resolvePromise, reject) => {
      const child = spawn(command, args, { env: this.pythonEnvironment(command), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (value: { exitCode: number; stdout: string; stderr: string }) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolvePromise(value);
      };
      child.stdout?.on('data', (d) => {
        stdout += String(d);
      });
      child.stderr?.on('data', (d) => {
        stderr += String(d);
      });
      timer = setTimeout(() => {
        try {
          child.kill('SIGTERM');
        } catch {
          /* already gone */
        }
        finish({ exitCode: 1, stdout, stderr: `${stderr}\ncommand timed out after ${timeoutMs}ms` });
      }, timeoutMs);
      timer.unref?.();
      child.on('exit', (code) => finish({ exitCode: code ?? 1, stdout, stderr }));
      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        reject(err);
      });
    });
  }

  // -------------------------------------------------------------------------
  // state
  // -------------------------------------------------------------------------

  private taskDir(taskId: string): string {
    return join(this.tasksDir, taskId);
  }

  private taskStatePath(taskId: string): string {
    return join(this.taskDir(taskId), 'task_state.json');
  }

  private readTaskStateSync(taskId: string): DataComplianceTaskState | null {
    try {
      return JSON.parse(readFileSync(this.taskStatePath(taskId), 'utf8')) as DataComplianceTaskState;
    } catch {
      return null;
    }
  }

  private async readTaskState(taskId: string): Promise<DataComplianceTaskState | null> {
    try {
      return JSON.parse(await readFile(this.taskStatePath(taskId), 'utf8')) as DataComplianceTaskState;
    } catch {
      return null;
    }
  }

  private writeTaskState(task: DataComplianceTaskState): void {
    const path = this.taskStatePath(task.id);
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify(task, null, 2), 'utf8');
    try {
      renameSync(tmp, path);
    } catch {
      writeFileSync(path, JSON.stringify(task, null, 2), 'utf8');
    }
  }

  private markInterruptedTasks(): void {
    let entries: Array<{ name: string; isDirectory(): boolean }>;
    try {
      entries = readdirSync(this.tasksDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const task = this.readTaskStateSync(entry.name);
      if (!task || (task.status !== 'pending' && task.status !== 'running')) continue;
      task.status = 'failed';
      task.error = '任务已中断，请重新提交。';
      task.completed_at = nowIso();
      task.progress = {
        step: task.progress?.step ?? 0,
        total_steps: task.progress?.total_steps ?? (task.product_type === 'desensitize' ? 4 : 11),
        message: '任务已中断，请重新提交。',
        status: 'error',
      };
      this.writeTaskState(task);
    }
  }

  // -------------------------------------------------------------------------
  // task lifecycle
  // -------------------------------------------------------------------------

  async createTask(input: DataComplianceTaskInput): Promise<{ taskId: string }> {
    // B10 安全审计（SPEC §11 guardrail ⑦）：file.filePath / outputDir 是调用方
    // （模型通道 / 本机 HTTP）提供的读写路径——必须落在受管根（工作区 ∪ 运行时
    // 数据目录）内，经共享守卫 resolveUnderAnyRoot 收口；越界一律具名 400 拒绝
    // （路由面把 createTask 的错误统一映射为 400 {error}），绝不静默放行成
    // 任意文件拷入/写出原语。路径判定先于环境检查（fail-fast，与 Python 环境
    // 无关的可复现拒绝）。
    const workspace = input.workspace?.trim() || undefined;
    const managedRoots = [this.dataDir, ...(workspace ? [workspace] : [])];
    const guardInputPath = (kind: string, rawPath: string): string => {
      const guarded = resolveUnderAnyRoot(managedRoots, rawPath);
      if (!guarded.ok) {
        throw new Error(`${kind}路径越界：仅允许工作区或运行时数据目录内的文件（${guarded.reason}）`);
      }
      return rawPath;
    };
    const payloads = [...(input.files ?? []), ...(input.file ? [input.file] : [])].filter((file) => Boolean(file.filePath || file.dataBase64));
    for (const file of payloads) {
      if (file.filePath) guardInputPath('输入文件', file.filePath);
    }
    const outputDir = input.outputDir?.trim() || undefined;
    if (outputDir) guardInputPath('输出目录', outputDir);
    const env = await this.checkEnvironment();
    if (!env.ok) throw new Error(`${env.reason ?? '数据合规环境不可用'}${env.fix ? `（${env.fix}）` : ''}`);
    const taskId = shortId();
    const taskDir = this.taskDir(taskId);
    await mkdir(taskDir, { recursive: true });
    const mode = input.mode;
    const reviewType = input.reviewType ?? 'document';
    const documentName = input.documentName?.trim() || '未命名任务';
    let inputPath: string | undefined;
    let inputType: 'text' | 'file' | 'batch' | undefined;
    let inputManifestPath: string | undefined;
    let inputFiles: Array<Record<string, unknown>> | undefined;
    let originalFilename: string | undefined;
    let storedFilename: string | undefined;
    if (payloads.length > 1) {
      const filesDir = join(taskDir, 'input_files');
      await mkdir(filesDir, { recursive: true });
      const used = new Set<string>();
      inputFiles = [];
      for (const [index, file] of payloads.entries()) {
        const stored = uniqueSafeFilename(file.name || `upload_${index + 1}`, used);
        const targetPath = join(filesDir, stored);
        if (file.filePath) await cp(file.filePath, targetPath);
        else await writeFile(targetPath, Buffer.from(file.dataBase64 ?? '', 'base64'));
        inputFiles.push({ name: file.name || stored, type: file.type, path: targetPath, stored_filename: stored });
      }
      inputManifestPath = join(taskDir, 'input_manifest.json');
      await writeFile(inputManifestPath, JSON.stringify({ files: inputFiles }, null, 2), 'utf8');
      inputPath = inputManifestPath;
      inputType = 'batch';
      originalFilename = `${inputFiles.length} files`;
      storedFilename = 'input_manifest.json';
    } else if (payloads.length === 1) {
      const file = payloads[0]!;
      const name = safeFilename(file.name || 'upload');
      storedFilename = `${taskId}_${name}`;
      originalFilename = file.name || name;
      inputPath = join(taskDir, storedFilename);
      if (file.filePath) await cp(file.filePath, inputPath);
      else await writeFile(inputPath, Buffer.from(file.dataBase64 ?? '', 'base64'));
      inputType = 'file';
    } else if (input.inputText?.trim()) {
      const suffix = mode === 'review' && reviewType === 'code' ? 'code.txt' : 'txt';
      inputPath = join(taskDir, `${taskId}.${suffix}`);
      await writeFile(inputPath, input.inputText.trim(), 'utf8');
      inputType = 'text';
    } else {
      throw new Error('请上传文件或输入文本');
    }
    const task: DataComplianceTaskState = {
      id: taskId,
      document_name: documentName,
      product_type: mode,
      review_type: mode === 'review' ? reviewType : undefined,
      input_type: inputType,
      input_path: inputPath,
      input_manifest_path: inputManifestPath,
      input_files: inputFiles,
      original_filename: originalFilename,
      stored_filename: storedFilename,
      output_dir: outputDir,
      output_format: input.outputFormat,
      redaction_mode: input.redactionMode ?? 'standard',
      status: 'pending',
      created_at: nowIso(),
      progress: {
        step: 0,
        total_steps: mode === 'desensitize' ? 4 : 11,
        message: '任务已创建，正在启动 worker',
        status: 'running',
        percent: 5,
      },
    };
    this.writeTaskState(task);
    void this.runWorker(taskId, mode).catch(error => this.failTask(taskId, error instanceof Error ? error.message : '合规处理未完成'));
    return { taskId };
  }

  private async runWorker(taskId: string, mode: 'review' | 'desensitize'): Promise<void> {
    const task = await this.readTaskState(taskId);
    if (!task) return;
    task.status = 'running';
    task.progress = {
      step: 0,
      total_steps: task.progress?.total_steps ?? (mode === 'desensitize' ? 4 : 11),
      message: 'worker 已启动，正在准备处理任务',
      status: 'running',
      percent: 8,
    };
    this.writeTaskState(task);
    const payload = {
      task_id: taskId,
      document_name: task.document_name,
      input_path: task.input_path,
      input_manifest_path: task.input_manifest_path,
      input_files: task.input_files ?? [],
      input_type: task.input_type,
      review_type: task.review_type ?? 'document',
      output_dir: task.output_dir,
      output_format: task.output_format,
      redaction_mode: task.redaction_mode ?? 'standard',
    };
    const payloadPath = join(this.taskDir(taskId), 'worker_input.json');
    await writeFile(payloadPath, JSON.stringify(payload, null, 2), 'utf8');
    const python = this.pythonBin;
    if (!python) {
      await this.failTask(taskId, 'Python 解释器不可用');
      return;
    }
    const workerScript = this.webRoot ? join(this.webRoot, 'compliance_worker.py') : '';
    if (!this.webRoot || !existsSync(workerScript)) {
      await this.failTask(taskId, `worker 脚本不存在: ${workerScript}`);
      return;
    }
    const logPath = join(this.logDir, 'data-compliance-worker.log');
    await mkdir(dirname(logPath), { recursive: true });
    const logOut = createWriteStream(logPath, { flags: 'a' });
    const logErr = createWriteStream(logPath, { flags: 'a' });
    const workerEnv = this.pythonEnvironment(python);
    for (const key of ['JUSCITE_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) delete workerEnv[key];
    const child = spawn(python, [workerScript, mode, '--payload', payloadPath, '--output', this.taskDir(taskId)], {
      cwd: this.webRoot,
      env: {
        ...workerEnv,
        COMPLIANCEAI_PYTHON: python,
        COMPLIANCEAI_LOG_PATH: logPath,
        JUSCITE_RUNTIME_BASE_URL: process.env.JUSCITE_RUNTIME_URL ?? '',
        JUSCITE_RUNTIME_COOKIE: requestCredentials.getStore()?.cookie ?? '',
        JUSCITE_MODEL: process.env.JUSCITE_MODEL ?? '',
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.pipe(logOut, { end: false });
    child.stderr?.pipe(logErr, { end: false });
    this.runningChildren.set(taskId, child);
    let polls = 0;
    const maxPolls = (MAX_POLL_MINUTES * 60 * 1000) / POLL_INTERVAL_MS;
    let failed = false;
    const markFailed = async (message: string) => {
      if (failed) return;
      failed = true;
      await this.failTask(taskId, message);
    };
    const pollInterval = setInterval(() => {
      void (async () => {
        polls += 1;
        const latest = await this.readTaskState(taskId);
        if (latest && latest.status !== 'pending' && latest.status !== 'running') {
          clearInterval(pollInterval);
          return;
        }
        if (latest && polls >= 5 && (latest.progress?.step ?? 0) === 0) {
          latest.progress = {
            step: 0,
            total_steps: latest.progress?.total_steps ?? (mode === 'desensitize' ? 4 : 11),
            message: '本地处理引擎正在加载依赖并读取输入，请稍候',
            status: 'running',
            percent: Math.min(18, 8 + polls),
          };
          this.writeTaskState(latest);
        }
        if (polls >= maxPolls) {
          clearInterval(pollInterval);
          child.kill('SIGTERM');
          await markFailed('Worker 运行超过 30 分钟，已强制终止');
        }
      })();
    }, POLL_INTERVAL_MS);
    await new Promise<void>((resolvePromise) => {
      const cleanup = () => {
        clearInterval(pollInterval);
        this.runningChildren.delete(taskId);
        logOut.end();
        logErr.end();
      };
      child.on('exit', (code) => {
        void (async () => {
          cleanup();
          if (code !== 0) {
            let message = `worker 退出码 ${code ?? 'unknown'}`;
            try {
              const parsed = JSON.parse(await readFile(join(this.taskDir(taskId), 'worker_error.json'), 'utf8')) as { error?: string };
              if (parsed.error) message = parsed.error;
            } catch {
              /* no structured error */
            }
            await markFailed(message);
          } else {
            await this.finalizeTask(taskId);
          }
          resolvePromise();
        })();
      });
      child.on('error', (err) => {
        void (async () => {
          cleanup();
          await markFailed(err.message);
          resolvePromise();
        })();
      });
    });
  }

  private async failTask(taskId: string, message: string): Promise<void> {
    const task = await this.readTaskState(taskId);
    if (!task) return;
    task.status = 'failed';
    task.error = message;
    task.completed_at = nowIso();
    task.progress = {
      step: task.progress?.step ?? 0,
      total_steps: task.progress?.total_steps ?? 1,
      message: `出错了: ${message}`,
      status: 'error',
    };
    this.writeTaskState(task);
  }

  private async finalizeTask(taskId: string): Promise<void> {
    const task = await this.readTaskState(taskId);
    if (!task || task.status === 'failed' || task.status === 'completed') return;
    task.status = 'completed';
    task.completed_at = nowIso();
    task.progress = {
      step: task.progress?.total_steps ?? 1,
      total_steps: task.progress?.total_steps ?? 1,
      message: task.product_type === 'desensitize' ? '脱敏完成' : '审查完成',
      status: 'completed',
    };
    this.writeTaskState(task);
  }

  async getTask(taskId: string): Promise<DataComplianceTaskState | null> {
    if (!isValidTaskId(taskId)) return null;
    return this.readTaskState(taskId);
  }

  async listTasks(limit = 200): Promise<DataComplianceTaskState[]> {
    let entries: Array<{ name: string; isDirectory(): boolean }>;
    try {
      entries = readdirSync(this.tasksDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const tasks: DataComplianceTaskState[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const task = await this.readTaskState(entry.name);
      if (task) tasks.push(task);
    }
    tasks.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    return tasks.slice(0, limit);
  }

  async deleteTask(taskId: string): Promise<boolean> {
    if (!isValidTaskId(taskId)) return false;
    const taskDir = this.taskDir(taskId);
    if (!isInsideDir(taskDir, this.tasksDir)) return false;
    const child = this.runningChildren.get(taskId);
    if (child) {
      child.kill('SIGTERM');
      this.runningChildren.delete(taskId);
    }
    try {
      await rm(taskDir, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    }
  }

  // -------------------------------------------------------------------------
  // response / download / progress
  // -------------------------------------------------------------------------

  private loadResultJson(task: DataComplianceTaskState, resultKey: string): unknown {
    const filePath = task.result?.[resultKey];
    if (!filePath) return undefined;
    const absolute = resolve(this.taskDir(task.id), filePath);
    if (!isInsideDir(absolute, this.taskDir(task.id))) return undefined;
    try {
      return JSON.parse(readFileSync(absolute, 'utf8'));
    } catch {
      return undefined;
    }
  }

  createResultResponse(task: DataComplianceTaskState): Record<string, unknown> {
    if (task.product_type === 'desensitize') {
      return {
        task_id: task.id,
        status: task.status,
        product_type: 'desensitize',
        document_name: task.document_name,
        output_dir: task.output_dir,
        report: this.loadResultJson(task, 'desensitization_report'),
        progress: task.progress,
        error: task.error,
      };
    }
    return {
      task_id: task.id,
      status: task.status,
      document_name: task.document_name,
      report: this.loadResultJson(task, 'report'),
      remediation: this.loadResultJson(task, 'remediation'),
      evidence: this.loadResultJson(task, 'evidence'),
      sdk_pack: this.loadResultJson(task, 'sdk_pack'),
      cross_border_pack: this.loadResultJson(task, 'cross_border_pack'),
      privacy_pack: this.loadResultJson(task, 'privacy_pack'),
      progress: task.progress,
      error: task.error,
    };
  }

  private fileMapping(task: DataComplianceTaskState, fileKey: string): { relativePath: string; downloadName: string } | null {
    const result = task.result ?? {};
    const table = task.product_type === 'desensitize' ? DESENSITIZE_DOWNLOAD_EXT : REVIEW_DOWNLOAD_EXT;
    if (!(fileKey in table)) return null;
    const filePath = result[fileKey];
    if (!filePath) return null;
    const absolute = resolve(this.taskDir(task.id), filePath);
    const ext = table[fileKey] || extname(absolute);
    return {
      relativePath: relative(this.taskDir(task.id), absolute),
      downloadName: `${safeFilename(task.document_name)}_${fileKey}${ext}`,
    };
  }

  resolveFilePath(taskId: string, fileKey: string): { path: string; filename: string } | null {
    if (!isValidTaskId(taskId)) return null;
    const task = this.readTaskStateSync(taskId);
    if (!task) return null;
    const mapping = this.fileMapping(task, fileKey);
    if (!mapping) return null;
    const absolutePath = resolve(this.taskDir(task.id), mapping.relativePath);
    if (!isInsideDir(absolutePath, this.taskDir(task.id))) return null;
    if (!existsSync(absolutePath)) return null;
    return { path: absolutePath, filename: mapping.downloadName };
  }

  streamProgress(taskId: string): import('node:stream').Readable {
    const stream = new ReadableStream({ read() {} }) as import('node:stream').Readable;
    const send = (data: unknown) => {
      stream.push(`data: ${JSON.stringify(data)}\n\n`);
    };
    let stopped = false;
    let lastStatus = '';
    let lastProgress = '';
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearInterval(interval);
      stream.push(null);
    };
    const interval = setInterval(() => {
      void (async () => {
        if (stopped) return;
        const task = await this.readTaskState(taskId);
        if (!task) {
          send({ error: '任务不存在' });
          stop();
          return;
        }
        const progressKey = JSON.stringify(task.progress ?? {});
        if (task.status !== lastStatus || progressKey !== lastProgress || task.status === 'running') {
          lastStatus = task.status;
          lastProgress = progressKey;
          send({ status: task.status, progress: task.progress });
        }
        if (task.status === 'completed' || task.status === 'failed') stop();
      })();
    }, 500);
    interval.unref?.();
    stream.on('close', stop);
    return stream;
  }

  getInputFileReadStream(taskId: string): { stream: import('node:fs').ReadStream; filename: string; contentType: string } | null {
    if (!isValidTaskId(taskId)) return null;
    const task = this.readTaskStateSync(taskId);
    if (!task?.input_path || !existsSync(task.input_path)) return null;
    return {
      stream: createReadStream(task.input_path),
      filename: task.original_filename || task.stored_filename || 'input',
      contentType: contentTypeOf(task.input_path),
    };
  }
}

// ---------------------------------------------------------------------------
// HTTP request decoding (JSON + multipart, original dual protocol)
// ---------------------------------------------------------------------------

function stringField(fields: Record<string, unknown>, ...names: string[]): string | undefined {
  for (const name of names) {
    const value = fields[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function normalizeUpload(raw: unknown): DataComplianceUpload | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const upload: DataComplianceUpload = {
    ...(typeof record.name === 'string' ? { name: record.name } : {}),
    ...(typeof record.type === 'string' ? { type: record.type } : {}),
    ...(typeof record.dataBase64 === 'string' ? { dataBase64: record.dataBase64 } : {}),
    ...(typeof record.filePath === 'string' ? { filePath: record.filePath } : {}),
  };
  return upload.dataBase64 || upload.filePath ? upload : undefined;
}

function normalizeOutputFormat(value: unknown): DataComplianceTaskInput['outputFormat'] {
  return value === 'md' || value === 'docx' || value === 'pdf' || value === 'txt' ? value : undefined;
}

function normalizeJsonTaskInput(body: unknown): DataComplianceTaskInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid JSON body');
  const fields = body as Record<string, unknown>;
  const mode = fields.mode === 'desensitize' ? 'desensitize' : 'review';
  const rawFiles = Array.isArray(fields.files) ? fields.files.map(normalizeUpload).filter((item): item is DataComplianceUpload => Boolean(item)) : undefined;
  return {
    mode,
    documentName: stringField(fields, 'documentName', 'document_name'),
    inputText: stringField(fields, 'inputText', 'input_text'),
    reviewType: fields.reviewType === 'code' || fields.review_type === 'code' ? 'code' : 'document',
    outputDir: stringField(fields, 'outputDir', 'output_dir'),
    outputFormat: normalizeOutputFormat(fields.outputFormat ?? fields.output_format),
    redactionMode: fields.redactionMode === 'agent_enhanced' || fields.redaction_mode === 'agent_enhanced' ? 'agent_enhanced' : 'standard',
    file: normalizeUpload(fields.file),
    files: rawFiles,
    // B10: the model channel declares its thread workspace so the path guard
    // can scope file.filePath / output_dir to it
    workspace: stringField(fields, 'workspace'),
  };
}

async function readMultipartTaskInput(buffer: Buffer, contentType: string): Promise<DataComplianceTaskInput> {
  const request = new Request('http://127.0.0.1/data-compliance/tasks', {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: buffer as unknown as BodyInit,
  });
  const form = await request.formData();
  const fields: Record<string, string> = {};
  const uploads: DataComplianceUpload[] = [];
  const entries: Array<[string, FormDataEntryValue]> = [];
  form.forEach((value, key) => entries.push([key, value]));
  for (const [key, value] of entries) {
    if (typeof value === 'string') {
      fields[key] = value;
      continue;
    }
    const file = value as unknown as { name?: string; type?: string; arrayBuffer(): Promise<ArrayBuffer> };
    const arrayBuffer = await file.arrayBuffer();
    uploads.push({
      name: file.name || 'upload',
      type: file.type || 'application/octet-stream',
      dataBase64: Buffer.from(arrayBuffer).toString('base64'),
    });
  }
  const mode = fields.mode === 'desensitize' ? 'desensitize' : 'review';
  return {
    mode,
    documentName: fields.document_name,
    inputText: fields.input_text,
    reviewType: fields.review_type === 'code' ? 'code' : 'document',
    outputDir: fields.output_dir,
    outputFormat: normalizeOutputFormat(fields.output_format),
    redactionMode: fields.redaction_mode === 'agent_enhanced' ? 'agent_enhanced' : 'standard',
    file: uploads[0],
    files: uploads.length > 1 ? uploads.slice(1) : undefined,
    // B10: same managed-workspace scoping as the JSON protocol
    workspace: stringField(fields, 'workspace'),
  };
}

/** Decode POST /data-compliance/tasks from either JSON or multipart. */
export async function parseCreateTaskRequest(body: unknown, contentType: string): Promise<DataComplianceTaskInput> {
  if (/^multipart\/form-data/i.test(contentType)) {
    if (!Buffer.isBuffer(body)) throw new Error('invalid multipart body');
    return readMultipartTaskInput(body, contentType);
  }
  return normalizeJsonTaskInput(body);
}

/** Display fields of one task for the model-facing data_compliance tool. */
export function formatDataComplianceTask(task: DataComplianceTaskState | null | undefined): Record<string, unknown> {
  if (!task) return { error: '任务不存在' };
  const base: Record<string, unknown> = {
    task_id: task.id,
    status: task.status,
    document_name: task.document_name,
    product_type: task.product_type,
    review_type: task.review_type,
    progress: task.progress,
    error: task.error,
  };
  if (task.status === 'completed') {
    const outputDir = task.output_dir?.trim();
    const result = task.result ?? {};
    const desensitized = outputDir && result.desensitized_output ? join(outputDir, basename(result.desensitized_output)) : result.desensitized_output;
    const subjectMapMd = outputDir ? join(outputDir, 'subject_mapping.md') : result.subject_mapping_md;
    return {
      ...base,
      message:
        task.product_type === 'desensitize'
          ? '脱敏完成。可下载脱敏文件、脱敏报告和主体映射表。'
          : '审查完成。可下载报告、整改包和证据清单。',
      downloadable_file_keys: task.product_type === 'desensitize' ? [...DESENSITIZE_FILE_KEYS] : [...REVIEW_FILE_KEYS],
      ...(desensitized ? { desensitized_output: desensitized } : {}),
      ...(subjectMapMd ? { subject_mapping_md: subjectMapMd } : {}),
    };
  }
  if (task.status === 'failed') return { ...base, message: `任务失败: ${task.error || '未知错误'}` };
  return { ...base, message: '任务仍在处理中，可使用 action=poll 查询最新状态。' };
}

/** Content-type for a downloaded result file (original 4-format mapping). */
export function complianceDownloadContentType(filePath: string): string {
  return contentTypeOf(filePath);
}
