/**
 * C3 续批 · M06 脱敏——legal-cn-anonymizer 公开入口适配（port-plan §5.3 M06 +
 * §5.7 **强适配**：检测/替换引擎不重写）。
 *
 * 公开入口（2026-11-18 本机实测）：
 *   legal-cn-anonymizer工作区/legal-cn-anonymizer（vault-engine，Apache-2.0，
 *   stdlib-only，Python ≥3.9）
 *   └─ CLI：`py -3 -m legal_anonymizer scrub INFILE [-o OUT] [--map MAP]
 *      [--report R] [--policy balanced|max|light] [--locale zh|en] [--no-llm]
 *      [--no-critic]`（stdin='-'、stdout='-o -'；exit 0 ok / 1 error /
 *      3 degraded / 6 n/a；README 口径「反向映射本地保存，切勿出云/入库」）。
 *   本模块经 runPythonCli（server/python-subprocess.ts）只调该 CLI 公开面，
 *   零 import 该仓实现、零算法复刻。
 *
 * 【边界（任务书红线逐条落地）】
 *   - 原文不落本仓：POST /jobs 的 text 只经内存→子进程 stdin，不进 DB、不落盘；
 *   - 身份映射不出 anonymizer 侧：map 由 anonymizer 进程写入 vault 目录，
 *     本仓代码零读取零拷贝（API 不回返、不进 DB、不进日志），本仓只存句柄
 *     （文件名）；vault 目录 = anonymizer 侧存储，路径之外无内容过本仓；
 *   - 本仓只存调用凭据句柄与结果引用：DB 记 job 状态 + map/report 句柄 +
 *     脱敏产物（sanitized text——anonymizer 文档明定唯一可出域物
 *     「only Result.text is meant to leave」）。
 *
 * Config：policy/locale/useLlm/critic 改变 CLI 旗标（可观测行为：检测层集）；
 * packageRoot 缺省 → capability unavailable + 面 503 fail-closed（不猜路径）。
 * useLlm 缺省 false（本机无本地模型；useLlm=true 且模型层未运行 → exit 3 →
 * job status='degraded' 具名，不静默）。
 *
 * 【范围注记】v2 §5.3 M06 的 17 通道全量（页面复核/缩略图/派生导出/
 * redaction-ocr.exe 进程治理）属 B5 重资产批；本批 = 引擎适配核心
 * （deidentify 公开入口 + 任务台账），页面/OCR 域不接（裁定 C-4 边界）。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.redaction.anonymizer/。
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import { runPythonCli } from '../server/python-subprocess.js';

export const REDACTION_MODULE_NAME = 'juscite.redaction.anonymizer';

export const REDACTION_POLICIES = ['balanced', 'max', 'light'] as const;
export const REDACTION_LOCALES = ['zh', 'en'] as const;

/** 单次脱敏入文上限（字符；防失控载荷，外边界防御）。 */
export const REDACTION_MAX_TEXT_CHARS = 2_000_000;

export type RedactionJobStatus = 'done' | 'degraded' | 'failed';

export interface RedactionJobRow {
  id: string;
  status: RedactionJobStatus;
  policy: string;
  locale: string;
  useLlm: boolean;
  /** 身份映射句柄（vault 目录内文件名；内容永不出 anonymizer 侧）。 */
  mapHandle: string;
  /** 风险报告句柄（vault 目录内文件名）。 */
  reportHandle: string;
  /** 脱敏产物（anonymizer 唯一可出域物）。 */
  sanitizedText: string | null;
  exitCode: number;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

interface JobDbRow {
  id: string;
  status: string;
  policy: string;
  locale: string;
  use_llm: number;
  map_handle: string;
  report_handle: string;
  sanitized_text: string | null;
  exit_code: number;
  error: string | null;
  created_at: number;
  updated_at: number;
}

export class RedactionJobStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS redaction_job (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        policy TEXT NOT NULL,
        locale TEXT NOT NULL,
        use_llm INTEGER NOT NULL,
        map_handle TEXT NOT NULL,
        report_handle TEXT NOT NULL,
        sanitized_text TEXT,
        exit_code INTEGER NOT NULL,
        error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  put(row: RedactionJobRow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO redaction_job
         (id, status, policy, locale, use_llm, map_handle, report_handle, sanitized_text, exit_code, error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.status, row.policy, row.locale, row.useLlm ? 1 : 0, row.mapHandle, row.reportHandle, row.sanitizedText, row.exitCode, row.error, row.createdAt, row.updatedAt);
  }

  get(id: string): RedactionJobRow | undefined {
    const r = this.db.prepare('SELECT * FROM redaction_job WHERE id = ?').get(id) as JobDbRow | undefined;
    return r ? rowToJob(r) : undefined;
  }

  list(limit = 100): RedactionJobRow[] {
    const rows = this.db
      .prepare('SELECT * FROM redaction_job ORDER BY created_at DESC, id LIMIT ?')
      .all(clampLimit(limit)) as JobDbRow[];
    return rows.map(rowToJob);
  }

  count(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM redaction_job').get() as { n: number }).n);
  }

  close(): void {
    this.db.close();
  }
}

function clampLimit(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 100;
  return Math.min(Math.floor(n), 500);
}

function rowToJob(r: JobDbRow): RedactionJobRow {
  return {
    id: r.id,
    status: (r.status === 'done' ? 'done' : r.status === 'degraded' ? 'degraded' : 'failed') as RedactionJobStatus,
    policy: r.policy,
    locale: r.locale,
    useLlm: r.use_llm === 1,
    mapHandle: r.map_handle,
    reportHandle: r.report_handle,
    sanitizedText: r.sanitized_text,
    exitCode: r.exit_code,
    error: r.error,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** 脱敏引擎公开入口句柄（spawn 参数装配；仅公开 CLI 面，无实现知识）。 */
export class AnonymizerEngine {
  constructor(
    private readonly deps: { packageRoot?: string; pythonLauncher: string; vaultDir: string; timeoutMs: number },
  ) {}

  get configured(): boolean {
    const root = this.deps.packageRoot;
    return !!root && existsSync(join(root, 'src', 'legal_anonymizer', '__init__.py'));
  }

  get vaultDir(): string {
    return this.deps.vaultDir;
  }

  /** CLI scrub 一次（公开入口）：原文走 stdin、脱敏产物走 stdout、map/report
   * 由 anonymizer 进程直写 vault 目录。jobId 由调用方一次签发（DB 行主键 =
   * map/report 句柄名，三者同源，保证句柄与盘上文件一致）。 */
  async scrub(input: { jobId: string; policy: string; locale: string; useLlm: boolean; critic: boolean; text: string }): Promise<{
    status: RedactionJobStatus;
    mapHandle: string;
    reportHandle: string;
    sanitizedText: string | null;
    exitCode: number;
    error: string | null;
  }> {
    const jobId = input.jobId;
    const mapHandle = `${jobId}.map.json`;
    const reportHandle = `${jobId}.report.md`;
    const args = [
      '-m', 'legal_anonymizer', 'scrub', '-',
      '--map', join(this.deps.vaultDir, mapHandle),
      '--report', join(this.deps.vaultDir, reportHandle),
      '-o', '-',
      '--policy', input.policy,
      '--locale', input.locale,
      ...(input.useLlm ? [] : ['--no-llm']),
      ...(input.critic ? [] : ['--no-critic']),
    ];
    const r = await runPythonCli({
      launcher: this.deps.pythonLauncher,
      args,
      env: { PYTHONPATH: join(this.deps.packageRoot!, 'src') },
      cwd: this.deps.vaultDir,
      stdin: input.text,
      timeoutMs: this.deps.timeoutMs,
    });
    if (r.timedOut) {
      return { status: 'failed', mapHandle, reportHandle, sanitizedText: null, exitCode: r.code, error: `anonymizer scrub timed out after ${this.deps.timeoutMs}ms` };
    }
    // 公开文档退出码：0 ok / 3 degraded（请求的保护层未全跑）/ 其余 error
    if (r.code === 0) return { status: 'done', mapHandle, reportHandle, sanitizedText: r.stdout, exitCode: r.code, error: null };
    if (r.code === 3) return { status: 'degraded', mapHandle, reportHandle, sanitizedText: r.stdout || null, exitCode: r.code, error: r.stderrTail || 'degraded: a requested protection layer did not run' };
    return { status: 'failed', mapHandle, reportHandle, sanitizedText: null, exitCode: r.code, error: r.stderrTail || `anonymizer scrub exited ${r.code}` };
  }
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface RedactionModuleHandle {
  module: RuntimeModule;
  store: RedactionJobStore;
  engine: AnonymizerEngine;
}

/** 工厂：deps.vaultDir = anonymizer 侧映射/报告目录（与 M07 共享同一目录，
 * 由宿主装配层传入同一绝对路径）。 */
export function createRedactionAnonymizerModule(deps: {
  dbPath: string;
  vaultDir: string;
  packageRoot?: string;
  pythonLauncher?: string;
}): RedactionModuleHandle {
  const store = new RedactionJobStore(deps.dbPath);
  let engine = new AnonymizerEngine({
    packageRoot: deps.packageRoot,
    pythonLauncher: deps.pythonLauncher ?? 'py -3',
    vaultDir: deps.vaultDir,
    timeoutMs: 120_000,
  });

  const module: RuntimeModule<{
    packageRoot?: string;
    pythonLauncher?: string;
    policy?: string;
    locale?: string;
    useLlm?: boolean;
    critic?: boolean;
    timeoutMs?: number;
  }> = {
    name: REDACTION_MODULE_NAME,
    Config: {
      type: 'object',
      properties: {
        packageRoot: { type: 'string', description: 'legal-cn-anonymizer 仓根（含 src/legal_anonymizer）；缺省 = capability unavailable、面 503 fail-closed' },
        pythonLauncher: { type: 'string', description: 'Python 启动器命令行（空格分段，如 "py -3"）；改变 scrub 子进程的拉起方式' },
        policy: { enum: [...REDACTION_POLICIES], default: 'balanced', description: '脱敏力度（anonymizer POLICIES）；改变 CLI --policy 旗标 = 检测/替换行为' },
        locale: { enum: [...REDACTION_LOCALES], default: 'zh', description: '正则集/prompt 语言；改变 CLI --locale 旗标 = 检测行为' },
        useLlm: { type: 'boolean', default: false, description: '是否请求模型检测层；true 且模型未运行 → job degraded 具名（fail-closed 不静默）' },
        critic: { type: 'boolean', default: false, description: '是否请求残留风险复审层；改变 CLI --no-critic 旗标' },
        timeoutMs: { type: 'number', minimum: 5000, maximum: 600000, default: 120000, description: '单次 scrub 子进程超时；超时 → job failed 具名' },
      },
    },
    inject: [],
    apply(ctx: ModuleContext, config: {
      packageRoot?: string;
      pythonLauncher?: string;
      policy?: string;
      locale?: string;
      useLlm?: boolean;
      critic?: boolean;
      timeoutMs?: number;
    }): void {
      if (config.packageRoot !== undefined) {
        if (typeof config.packageRoot !== 'string' || !config.packageRoot.trim()) {
          throw new ModuleHostError('module_config_invalid', `${REDACTION_MODULE_NAME}: packageRoot must be a non-empty string when present`);
        }
        deps.packageRoot = config.packageRoot;
      }
      engine = new AnonymizerEngine({
        packageRoot: deps.packageRoot,
        pythonLauncher: config.pythonLauncher ?? deps.pythonLauncher ?? 'py -3',
        vaultDir: deps.vaultDir,
        timeoutMs: config.timeoutMs ?? 120_000,
      });
      // anonymizer 侧存储目录（map/report 落点）；引擎进程以它为 cwd
      mkdirSync(deps.vaultDir, { recursive: true });
      const defaults = {
        policy: typeof config.policy === 'string' ? config.policy : 'balanced',
        locale: typeof config.locale === 'string' ? config.locale : 'zh',
        useLlm: config.useLlm ?? false,
        critic: config.critic ?? false,
      };

      ctx.capabilities.register({
        id: 'juscite.redaction.anonymizer.engine',
        title: 'Redaction engine (legal-cn-anonymizer public CLI)',
        executor: 'runtime',
        scope: 'turn',
        policy: 'on-request',
        state: engine.configured
          ? { status: 'available', enabled: true }
          : { status: 'unavailable', enabled: false },
      });

      const requireEngine = (): void => {
        if (!engine.configured) {
          throw new RuntimeApiError('capability_unavailable', 'redaction engine is not configured (set Config.packageRoot to the legal-cn-anonymizer repo root)', 503);
        }
      };

      // POST /jobs —— 一次 scrub（原文只过内存/stdin，不落本仓）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.redaction.anonymizer/jobs',
        handler: async (_req, _match, body) => {
          requireEngine();
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.text !== 'string' || !b.text) {
            throw new RuntimeApiError('validation_error', 'redaction job needs a non-empty string text', 400);
          }
          if (b.text.length > REDACTION_MAX_TEXT_CHARS) {
            throw new RuntimeApiError('validation_error', `redaction text exceeds ${REDACTION_MAX_TEXT_CHARS} chars`, 400);
          }
          const policy = b.policy === undefined ? defaults.policy : b.policy;
          const locale = b.locale === undefined ? defaults.locale : b.locale;
          if (typeof policy !== 'string' || !(REDACTION_POLICIES as readonly string[]).includes(policy)) {
            throw new RuntimeApiError('validation_error', `policy must be one of ${REDACTION_POLICIES.join('|')}`, 400);
          }
          if (typeof locale !== 'string' || !(REDACTION_LOCALES as readonly string[]).includes(locale)) {
            throw new RuntimeApiError('validation_error', `locale must be one of ${REDACTION_LOCALES.join('|')}`, 400);
          }
          const jobId = `job_${randomUUID()}`;
          const out = await engine.scrub({
            jobId,
            policy,
            locale,
            useLlm: b.useLlm === undefined ? defaults.useLlm : b.useLlm === true,
            critic: b.critic === undefined ? defaults.critic : b.critic === true,
            text: b.text,
          });
          const now = Date.now();
          const row: RedactionJobRow = {
            id: jobId,
            status: out.status,
            policy,
            locale,
            useLlm: b.useLlm === undefined ? defaults.useLlm : b.useLlm === true,
            mapHandle: out.mapHandle,
            reportHandle: out.reportHandle,
            sanitizedText: out.sanitizedText,
            exitCode: out.exitCode,
            error: out.error,
            createdAt: now,
            updatedAt: now,
          };
          store.put(row);
          return summarizeJob(row);
        },
      });
      // GET /jobs —— 台账（句柄与状态，无文本）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.redaction.anonymizer/jobs',
        handler: (_req, match) => {
          const jobs = store.list(match.query.get('limit') !== null ? Number(match.query.get('limit')) : 100);
          return { jobs: jobs.map(summarizeJob), count: jobs.length };
        },
      });
      // GET /jobs/:id —— 含脱敏产物与句柄（映射内容永不出 vault）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.redaction.anonymizer/jobs/:id',
        handler: (_req, match) => {
          const job = store.get(match.params.id ?? '');
          if (!job) throw new RuntimeApiError('not_found', `redaction job not found: ${match.params.id}`, 404);
          return { ...summarizeJob(job), sanitizedText: job.sanitizedText, error: job.error };
        },
      });
    },
  };

  return { module: module as RuntimeModule, store, engine };
}

function summarizeJob(j: RedactionJobRow): {
  id: string;
  status: RedactionJobStatus;
  policy: string;
  locale: string;
  useLlm: boolean;
  mapHandle: string;
  reportHandle: string;
  exitCode: number;
  createdAt: number;
} {
  return {
    id: j.id,
    status: j.status,
    policy: j.policy,
    locale: j.locale,
    useLlm: j.useLlm,
    mapHandle: j.mapHandle,
    reportHandle: j.reportHandle,
    exitCode: j.exitCode,
    createdAt: j.createdAt,
  };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：C3 首批 + schedule 之后调用（I-1 追加）。失败即抛。 */
export function mountRedactionAnonymizerModule(
  router: Router,
  deps: { dbPath: string; vaultDir: string; packageRoot?: string; pythonLauncher?: string },
): { host: ModuleHost; store: RedactionJobStore } {
  const services = new ServiceRegistry();
  const handle = createRedactionAnonymizerModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `redaction anonymizer module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, store: handle.store };
}
