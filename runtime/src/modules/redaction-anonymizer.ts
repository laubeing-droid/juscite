/**
 * M06 脱敏——legal-cn-anonymizer 公开入口适配（port-plan §5.3 M06 +
 * §5.7 **强适配**：检测/替换引擎不重写）。
 * C3 续批落引擎适配核心（deidentify=CLI scrub + 任务台账）；
 * B5 批4（2026-11-19）落重资产 14 通道：源台账（#62/#63）→ 任务生命周期
 * （#66/#67/#68/#69/#70/#76）→ 文本评审面（#71/#72/#73/#74/#75）→
 * 派生导出（#78）+ 进程治理面（超时/取消/完整性/临时件清理）。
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
 *   - 原文不落本仓 DB：POST /jobs 的 text 只经内存→子进程 stdin，不进 DB；
 *     文件/文书源的原件落模块受控目录 <controlledRoot>/sources/（本地受控，
 *     与原版 userData/redaction/sources 同构），DB 只存元数据与 sha256；
 *   - 身份映射不出 anonymizer 侧：map 由 anonymizer 进程写入 vault 目录，
 *     本仓代码零读取零拷贝（API 不回返、不进 DB、不进日志），本仓只存句柄
 *     （文件名）；vault 目录 = anonymizer 侧存储；
 *   - 风险报告（report.md）同口径只存句柄不读内容——其 critic 残留段含原文
 *     引文（该仓 report.py to_markdown 实证），派生行的 residual_check 按
 *     「只存句柄不读内容」落账（evaluated:false + reportHandle，具名不冒充）；
 *   - 本仓只存调用凭据句柄与结果引用：DB 记 job 状态 + map/report 句柄 +
 *     脱敏产物（sanitized text——anonymizer 文档明定唯一可出域物）。
 *
 * 【评审介质（文本引擎形态）】anonymizer 产物是假名 token 化文本（公开 token
 *   词表 P-n\d+|ORG_\d+|LOC_\d+|ROLE_\d+|PROJ_\d+|DATE_\d+|ID_\d+|X_\d+|
 *   EMAIL_\d+|URL_\d+|HANDLE_\d+|PHONE_\d+|CONTACT_\d+|R_\d+，mapping.py
 *   _TOKEN_LIKE 口径）。复核候选 = 产物中 distinct token 出现面（非检测算法
 *   复刻——检测发生在 anonymizer 进程内）；「页」= 产物按 40 行定长分页的评审
 *   介质。原版的 PDF 页图/视觉候选/geometry 属 redaction-ocr.exe 二进制本体
 *   页面域，具名顺延（见下）。
 *
 * 【具名顺延（不冒充）】
 *   - redaction-ocr.exe 二进制本体 §9.3 裁定不接（anonymizer CLI 已承载引擎）：
 *     PDF/图片源 pick 即具名 unsupported 拒收；视觉页图渲染/nativeImage 缩略/
 *     像素烧录属页面域，随二进制本体批；
 *   - review:thumbnail 在 runtime 无 nativeImage 原语 → 文本评审介质缩略
 *     （首 160 字符 + 总字符数），具名非视觉缩略；
 *   - review:decision 的 ruleScope=source|context|global 经 setReviewRuleSink
 *     两段式注入面回接 privacy_rule（M07 privacy_rule 域，双写红线；批1-04
 *     #12 收口——宿主装配注入 juscite.privacy.vault appendReviewRule，模块不
 *     import 模块 §5.4.2；sink 未接线 = 具名 503 fail-closed）。词表换算经
 *     contract/redaction-vocabulary 双向映射（15 类 ↔ token 前缀；无对应 =
 *     具名 400 不硬凑）；value = 候选假名 token 字面（原值不出 anonymizer 侧
 *     红线不变）；误报沉淀 = kind=whitelist，高风险七类沿用 #88 同款禁入校验。
 *     ruleScope=occurrence（不落 privacy_rule）全功能；
 *   - 密文域（value_cipher / prompt_cipher 的 host.keychain 数据密钥）已随
 *     B5 批4b 落位（privacy-vault：两段式 setKeychain 注入，缺省 fail-closed）。
 *
 * 【进程治理面（原版 main.js:191722-191724 完整性 + cancel/timeout 同构）】
 *   - 启动任务前引擎入口存在性预检（缺 → engine_unavailable 具名拒绝，不静默）；
 *   - 来源快照 sha256 逐任务复核（不一致 → source_changed 具名拒绝）；
 *   - 超时 Config.timeoutMs 可注入短值（超时 → scrub_timeout 具名 failed）；
 *   - 取消 AbortSignal → 子进程 kill → job cancelled 收敛 + 临时件清理；
 *   - 派生导出后 sha256 复核（不一致 → 删除导出件 + export_integrity_failed）。
 *
 * Config：policy/locale/useLlm/critic 改变 CLI 旗标（可观测行为：检测层集）；
 * packageRoot 缺省 → capability unavailable + 任务面 503 fail-closed（不猜路径）。
 * useLlm 缺省 false（本机无本地模型；useLlm=true 且模型层未运行 → exit 3 →
 * job degraded 具名，不静默）。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.redaction.anonymizer/，B5 批4 的 14 条追加在本模块段尾
 * （jobs 3 条之后、privacy 4 条之前；probe-host-route-table 表注逐位钉住）。
 */
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { TOKEN_PREFIX_TO_RULE_TYPE } from '../contract/redaction-vocabulary.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import { runPythonCli } from '../server/python-subprocess.js';

export const REDACTION_MODULE_NAME = 'juscite.redaction.anonymizer';

export const REDACTION_POLICIES = ['balanced', 'max', 'light'] as const;
export const REDACTION_LOCALES = ['zh', 'en'] as const;

/** 单次脱敏入文上限（字符；防失控载荷，外边界防御）。 */
export const REDACTION_MAX_TEXT_CHARS = 2_000_000;

/** 文件源快照字节上限（原版目录导入同量级；超出 → input_too_large 具名拒绝）。 */
export const REDACTION_SOURCE_MAX_BYTES = 20 * 1024 * 1024;

/** 文本评审介质分页行数（40 行/页；原版页图为 OCR 二进制域，具名顺延）。 */
export const REDACTION_PAGE_LINES = 40;

/** 文本源扩展白名单（文本引擎面；PDF/图片 = 页面域，具名 unsupported）。 */
export const REDACTION_TEXT_EXTENSIONS = ['.txt', '.md', '.markdown', '.csv'] as const;

/** 评审候选 token 词表（anonymizer mapping.py _TOKEN_LIKE 公开口径镜像——
 * 只用于从脱敏产物提取复核候选，非检测算法复刻）。 */
const TOKEN_PATTERN = /(?<![A-Za-z0-9_-])(?:P-n?\d+|ORG_\d+|LOC_\d+|ROLE_\d+|PROJ_\d+|DATE_\d+|ID_\d+|X_\d+|EMAIL_\d+|URL_\d+|HANDLE_\d+|PHONE_\d+|CONTACT_\d+|R_\d+)(?![A-Za-z0-9_-])/g;

const TOKEN_PREFIX_TYPE: Record<string, string> = {
  P: 'person', ORG: 'org', LOC: 'location', ROLE: 'role', PROJ: 'project',
  DATE: 'date', EMAIL: 'contact', URL: 'contact', HANDLE: 'contact',
  PHONE: 'contact', CONTACT: 'contact', ID: 'id', X: 'other', R: 'opaque',
};

const REVIEW_REASONS = ['not_sensitive', 'wrong_type', 'duplicate', 'bad_geometry'] as const;
const RULE_SCOPES = ['occurrence', 'source', 'context', 'global'] as const;
const TREATMENTS = ['pseudonym', 'blockmask'] as const;

export type RedactionJobStatus =
  | 'done' | 'degraded' | 'failed' // POST /jobs 文本 scrub（C3 面）
  | 'queued' | 'processing' | 'needs_review' | 'ready' | 'cancelled'; // B5 批4 生命周期

export interface RedactionJobRow {
  id: string;
  status: RedactionJobStatus;
  phase: string;
  policy: string;
  locale: string;
  useLlm: boolean;
  critic: boolean;
  treatment: string;
  /** 来源任务才有；POST /jobs 文本 scrub 任务为 null。 */
  sourceId: string | null;
  threadId: string | null;
  progressCurrent: number;
  progressTotal: number;
  message: string;
  /** 身份映射句柄（vault 目录内文件名；内容永不出 anonymizer 侧）。 */
  mapHandle: string;
  /** 风险报告句柄（vault 目录内文件名；内容零读取）。 */
  reportHandle: string;
  /** 脱敏产物（anonymizer 唯一可出域物）。 */
  sanitizedText: string | null;
  degraded: boolean;
  cancelRequested: boolean;
  cancelledAt: number | null;
  exitCode: number;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

interface JobDbRow {
  id: string;
  status: string;
  phase: string | null;
  policy: string;
  locale: string;
  use_llm: number;
  critic: number;
  treatment: string | null;
  source_id: string | null;
  thread_id: string | null;
  progress_current: number;
  progress_total: number;
  message: string | null;
  map_handle: string;
  report_handle: string;
  sanitized_text: string | null;
  degraded: number;
  cancel_requested: number;
  cancelled_at: number | null;
  exit_code: number;
  error: string | null;
  created_at: number;
  updated_at: number;
}

export interface RedactionSourceRow {
  id: string;
  origin: 'upload' | 'document';
  caseId: string | null;
  documentId: string | null;
  displayName: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
  status: string;
  latestJobId: string | null;
  latestDerivativeId: string | null;
  createdAt: number;
  updatedAt: number;
}

interface SourceDbRow {
  id: string;
  origin: string;
  case_id: string | null;
  document_id: string | null;
  display_name: string;
  mime: string;
  size_bytes: number;
  source_sha256: string;
  status: string;
  latest_job_id: string | null;
  latest_derivative_id: string | null;
  created_at: number;
  updated_at: number;
}

export interface RedactionDerivativeRow {
  id: string;
  sourceId: string;
  jobId: string;
  purpose: string;
  path: string;
  mime: string;
  sha256: string;
  sourceSha256: string;
  status: 'preview' | 'final' | 'discarded';
  residualJson: string;
  createdAt: number;
}

interface DerivativeDbRow {
  id: string;
  source_id: string;
  job_id: string;
  purpose: string;
  path: string;
  mime: string;
  sha256: string;
  source_sha256: string;
  status: string;
  residual_json: string;
  created_at: number;
}

export interface RedactionReviewActionRow {
  id: string;
  jobId: string;
  page: number | null;
  action: string;
  entityType: string | null;
  reasonCode: string | null;
  payloadJson: string;
  createdAt: number;
}

interface ReviewActionDbRow {
  id: string;
  job_id: string;
  page: number | null;
  action: string;
  entity_type: string | null;
  reason_code: string | null;
  payload_json: string;
  created_at: number;
}

/** 复核候选（脱敏产物 token 面；非原文）。 */
export interface ReviewCandidate {
  id: string;
  type: string;
  occurrences: number;
  firstLine: number;
  enabled: boolean;
  replacement: string | null;
}

interface DraftPayload {
  version: number;
  pages: number;
  treatment: string;
  candidates: ReviewCandidate[];
}

// ---------------------------------------------------------------------------
// Store：模块自有 DB 唯一写者（C3 redaction_job 表保持 + B5 批4 增量迁移）
// ---------------------------------------------------------------------------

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
      CREATE TABLE IF NOT EXISTS redaction_source (
        id TEXT PRIMARY KEY,
        origin TEXT NOT NULL,
        case_id TEXT,
        document_id TEXT,
        display_name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        source_sha256 TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'none',
        latest_job_id TEXT,
        latest_derivative_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS redaction_derivative (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        purpose TEXT NOT NULL,
        path TEXT NOT NULL,
        mime TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        source_sha256 TEXT NOT NULL,
        status TEXT NOT NULL,
        residual_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS redaction_job_artifact (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        path TEXT NOT NULL,
        sha256 TEXT,
        temporary INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS redaction_review_action (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        page INTEGER,
        action TEXT NOT NULL,
        entity_type TEXT,
        reason_code TEXT,
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
    `);
    this.migrateJobTable();
  }

  /** B5 批4 增量列（C3 表保持；逐列检查后 ALTER ADD）。 */
  private migrateJobTable(): void {
    const cols = (this.db.prepare('PRAGMA table_info(redaction_job)').all() as { name: string }[]).map((c) => c.name);
    const add = (name: string, ddl: string): void => {
      if (!cols.includes(name)) this.db.exec(`ALTER TABLE redaction_job ADD COLUMN ${name} ${ddl}`);
    };
    add('phase', `TEXT`);
    add('critic', `INTEGER NOT NULL DEFAULT 0`);
    add('treatment', `TEXT`);
    add('source_id', `TEXT`);
    add('thread_id', `TEXT`);
    add('progress_current', `INTEGER NOT NULL DEFAULT 0`);
    add('progress_total', `INTEGER NOT NULL DEFAULT 0`);
    add('message', `TEXT NOT NULL DEFAULT ''`);
    add('degraded', `INTEGER NOT NULL DEFAULT 0`);
    add('cancel_requested', `INTEGER NOT NULL DEFAULT 0`);
    add('cancelled_at', `INTEGER`);
  }

  // ---- job ----

  put(row: RedactionJobRow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO redaction_job
         (id, status, phase, policy, locale, use_llm, critic, treatment, source_id, thread_id,
          progress_current, progress_total, message, map_handle, report_handle, sanitized_text,
          degraded, cancel_requested, cancelled_at, exit_code, error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id, row.status, row.phase, row.policy, row.locale, row.useLlm ? 1 : 0, row.critic ? 1 : 0,
        row.treatment, row.sourceId, row.threadId, row.progressCurrent, row.progressTotal, row.message,
        row.mapHandle, row.reportHandle, row.sanitizedText, row.degraded ? 1 : 0,
        row.cancelRequested ? 1 : 0, row.cancelledAt, row.exitCode, row.error, row.createdAt, row.updatedAt,
      );
  }

  patch(id: string, fields: Partial<Pick<RedactionJobRow,
    'status' | 'phase' | 'progressCurrent' | 'progressTotal' | 'message' | 'sanitizedText' |
    'degraded' | 'cancelRequested' | 'cancelledAt' | 'exitCode' | 'error'>>): void {
    const cur = this.get(id);
    if (!cur) throw new Error(`redaction job row missing: ${id}`);
    this.put({ ...cur, ...fields, updatedAt: Date.now() });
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

  // ---- source ----

  putSource(row: RedactionSourceRow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO redaction_source
         (id, origin, case_id, document_id, display_name, mime, size_bytes, source_sha256,
          status, latest_job_id, latest_derivative_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.origin, row.caseId, row.documentId, row.displayName, row.mime, row.sizeBytes,
        row.sha256, row.status, row.latestJobId, row.latestDerivativeId, row.createdAt, row.updatedAt);
  }

  getSource(id: string): RedactionSourceRow | undefined {
    const r = this.db.prepare('SELECT * FROM redaction_source WHERE id = ?').get(id) as SourceDbRow | undefined;
    return r ? sourceToRow(r) : undefined;
  }

  findDocumentSource(documentId: string, sha256: string): RedactionSourceRow | undefined {
    const r = this.db
      .prepare(`SELECT * FROM redaction_source WHERE origin='document' AND document_id=? AND source_sha256=? ORDER BY created_at DESC LIMIT 1`)
      .get(documentId, sha256) as SourceDbRow | undefined;
    return r ? sourceToRow(r) : undefined;
  }

  /** 同文书旧源标记 stale（原版 redaction:document:start 同款语义）。 */
  staleDocumentSources(documentId: string, keepId: string): void {
    this.db
      .prepare(`UPDATE redaction_source SET status='stale', latest_job_id=NULL, updated_at=? WHERE document_id=? AND id<>? AND origin='document'`)
      .run(Date.now(), documentId, keepId);
  }

  listSources(limit = 100): RedactionSourceRow[] {
    const rows = this.db
      .prepare('SELECT * FROM redaction_source ORDER BY created_at DESC, id LIMIT ?')
      .all(clampLimit(limit)) as SourceDbRow[];
    return rows.map(sourceToRow);
  }

  // ---- derivative ----

  putDerivative(row: RedactionDerivativeRow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO redaction_derivative
         (id, source_id, job_id, purpose, path, mime, sha256, source_sha256, status, residual_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.sourceId, row.jobId, row.purpose, row.path, row.mime, row.sha256,
        row.sourceSha256, row.status, row.residualJson, row.createdAt);
  }

  getDerivative(id: string): RedactionDerivativeRow | undefined {
    const r = this.db.prepare('SELECT * FROM redaction_derivative WHERE id = ?').get(id) as DerivativeDbRow | undefined;
    return r ? derivativeToRow(r) : undefined;
  }

  latestPreviewDerivativeOfJob(jobId: string): RedactionDerivativeRow | undefined {
    const r = this.db
      .prepare(`SELECT * FROM redaction_derivative WHERE job_id=? AND status='preview' ORDER BY created_at DESC LIMIT 1`)
      .get(jobId) as DerivativeDbRow | undefined;
    return r ? derivativeToRow(r) : undefined;
  }

  patchDerivativeStatus(id: string, status: RedactionDerivativeRow['status']): void {
    this.db.prepare('UPDATE redaction_derivative SET status=? WHERE id=?').run(status, id);
  }

  // ---- artifact ----

  addArtifact(input: { jobId: string; kind: string; path: string; sha256?: string; temporary?: boolean }): void {
    this.db
      .prepare('INSERT INTO redaction_job_artifact (id, job_id, kind, path, sha256, temporary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(`art_${randomUUID()}`, input.jobId, input.kind, input.path, input.sha256 ?? null, input.temporary === false ? 0 : 1, Date.now());
  }

  listArtifacts(jobId: string): { id: string; jobId: string; kind: string; path: string; sha256: string | null; temporary: boolean }[] {
    const rows = this.db
      .prepare('SELECT * FROM redaction_job_artifact WHERE job_id=? ORDER BY created_at, id')
      .all(jobId) as { id: string; job_id: string; kind: string; path: string; sha256: string | null; temporary: number }[];
    return rows.map((r) => ({ id: r.id, jobId: r.job_id, kind: r.kind, path: r.path, sha256: r.sha256, temporary: r.temporary === 1 }));
  }

  deleteArtifacts(jobId: string): void {
    this.db.prepare('DELETE FROM redaction_job_artifact WHERE job_id=?').run(jobId);
  }

  // ---- review action ----

  addReviewAction(input: { jobId: string; page?: number | null; action: string; entityType?: string | null; reasonCode?: string | null; payload?: unknown }): void {
    this.db
      .prepare('INSERT INTO redaction_review_action (id, job_id, page, action, entity_type, reason_code, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(`act_${randomUUID()}`, input.jobId, input.page ?? null, input.action, input.entityType ?? null, input.reasonCode ?? null,
        JSON.stringify(input.payload ?? {}), Date.now());
  }

  listReviewActions(jobId: string): RedactionReviewActionRow[] {
    const rows = this.db
      .prepare('SELECT * FROM redaction_review_action WHERE job_id=? ORDER BY created_at, id')
      .all(jobId) as ReviewActionDbRow[];
    return rows.map((r) => ({
      id: r.id, jobId: r.job_id, page: r.page, action: r.action, entityType: r.entity_type,
      reasonCode: r.reason_code, payloadJson: r.payload_json, createdAt: r.created_at,
    }));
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

const JOB_STATUS_VALID: RedactionJobStatus[] = ['done', 'degraded', 'failed', 'queued', 'processing', 'needs_review', 'ready', 'cancelled'];

function rowToJob(r: JobDbRow): RedactionJobRow {
  const status = (JOB_STATUS_VALID as string[]).includes(r.status) ? (r.status as RedactionJobStatus) : 'failed';
  return {
    id: r.id,
    status,
    phase: r.phase ?? status,
    policy: r.policy,
    locale: r.locale,
    useLlm: r.use_llm === 1,
    critic: r.critic === 1,
    treatment: r.treatment ?? 'pseudonym',
    sourceId: r.source_id ?? null,
    threadId: r.thread_id ?? null,
    progressCurrent: r.progress_current,
    progressTotal: r.progress_total,
    message: r.message ?? '',
    mapHandle: r.map_handle,
    reportHandle: r.report_handle,
    sanitizedText: r.sanitized_text,
    degraded: r.degraded === 1,
    cancelRequested: r.cancel_requested === 1,
    cancelledAt: r.cancelled_at ?? null,
    exitCode: r.exit_code,
    error: r.error,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function sourceToRow(r: SourceDbRow): RedactionSourceRow {
  return {
    id: r.id,
    origin: r.origin === 'document' ? 'document' : 'upload',
    caseId: r.case_id ?? null,
    documentId: r.document_id ?? null,
    displayName: r.display_name,
    mime: r.mime,
    sizeBytes: r.size_bytes,
    sha256: r.source_sha256,
    status: r.status,
    latestJobId: r.latest_job_id ?? null,
    latestDerivativeId: r.latest_derivative_id ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function derivativeToRow(r: DerivativeDbRow): RedactionDerivativeRow {
  return {
    id: r.id,
    sourceId: r.source_id,
    jobId: r.job_id,
    purpose: r.purpose,
    path: r.path,
    mime: r.mime,
    sha256: r.sha256,
    sourceSha256: r.source_sha256,
    status: (r.status === 'final' || r.status === 'discarded' ? r.status : 'preview') as RedactionDerivativeRow['status'],
    residualJson: r.residual_json,
    createdAt: r.created_at,
  };
}

function summarizeJob(j: RedactionJobRow): {
  id: string;
  status: RedactionJobStatus;
  phase: string;
  policy: string;
  locale: string;
  useLlm: boolean;
  sourceId: string | null;
  progressCurrent: number;
  progressTotal: number;
  message: string;
  degraded: boolean;
  mapHandle: string;
  reportHandle: string;
  exitCode: number;
  createdAt: number;
} {
  return {
    id: j.id,
    status: j.status,
    phase: j.phase,
    policy: j.policy,
    locale: j.locale,
    useLlm: j.useLlm,
    sourceId: j.sourceId,
    progressCurrent: j.progressCurrent,
    progressTotal: j.progressTotal,
    message: j.message,
    degraded: j.degraded,
    mapHandle: j.mapHandle,
    reportHandle: j.reportHandle,
    exitCode: j.exitCode,
    createdAt: j.createdAt,
  };
}

function summarizeSource(s: RedactionSourceRow): Record<string, unknown> {
  return {
    id: s.id,
    origin: s.origin,
    caseId: s.caseId,
    documentId: s.documentId,
    displayName: s.displayName,
    mime: s.mime,
    sizeBytes: s.sizeBytes,
    sha256: s.sha256,
    status: s.status,
    latestJobId: s.latestJobId,
    latestDerivativeId: s.latestDerivativeId,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// 进程治理 helper（sha256 / 分页 / 候选提取 / final 文本装配）
// ---------------------------------------------------------------------------

function sha256Buffer(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function sha256File(path: string): string {
  return sha256Buffer(readFileSync(path));
}

/** 评审分页：40 行/页定长切分（评审介质；原版页图为 OCR 域具名顺延）。 */
function splitPages(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const pages: string[] = [];
  for (let i = 0; i < lines.length; i += REDACTION_PAGE_LINES) {
    pages.push(lines.slice(i, i + REDACTION_PAGE_LINES).join('\n'));
  }
  return pages.length > 0 ? pages : [''];
}

function tokenType(token: string): string {
  return TOKEN_PREFIX_TYPE[tokenPrefix(token)] ?? 'other';
}

/** 复核候选提取：脱敏产物中 distinct token 出现面（公开词表口径）。 */
function extractCandidates(sanitized: string, pages: number, treatment: string): DraftPayload {
  const byToken = new Map<string, ReviewCandidate>();
  const lines = sanitized.split(/\r?\n/);
  for (let li = 0; li < lines.length; li++) {
    const re = new RegExp(TOKEN_PATTERN.source, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(lines[li])) !== null) {
      const token = m[0];
      const cur = byToken.get(token);
      if (cur) cur.occurrences += 1;
      else byToken.set(token, { id: token, type: tokenType(token), occurrences: 1, firstLine: li, enabled: true, replacement: null });
    }
  }
  const candidates = [...byToken.values()].sort((a, b) => a.firstLine - b.firstLine || a.id.localeCompare(b.id));
  return { version: 1, pages, treatment, candidates };
}

/** final 文本装配：enabled 候选按 treatment 烧录（blockmask=定宽掩模）或替换
 * 标签；disabled 候选保留假名 token（可经 M07 rehydrate 面回填，映射不出仓）。 */
function assembleFinalText(sanitized: string, draft: DraftPayload): string {
  let out = sanitized;
  for (const c of draft.candidates) {
    if (!c.enabled) continue;
    const replacement = typeof c.replacement === 'string' && c.replacement.length > 0
      ? c.replacement
      : (draft.treatment === 'blockmask' ? '█'.repeat(Math.max(4, c.id.length)) : c.id);
    if (replacement === c.id) continue;
    out = out.split(c.id).join(replacement);
  }
  return out;
}

function safeFileLeaf(name: string): string {
  const leaf = basename(name).replace(/[^\w.\-\u4e00-\u9fff]+/g, '_').replace(/^\.+/, '_');
  return leaf.length > 0 ? leaf.slice(0, 120) : 'source';
}

function mimeForExt(ext: string): string {
  if (ext === '.md' || ext === '.markdown') return 'text/markdown';
  if (ext === '.csv') return 'text/csv';
  return 'text/plain';
}

// ---------------------------------------------------------------------------
// 脱敏引擎公开入口句柄（spawn 参数装配；仅公开 CLI 面，无实现知识）
// ---------------------------------------------------------------------------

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
   * map/report 句柄名，三者同源，保证句柄与盘上文件一致）。signal = 进程治理
   * 取消通道（B5 批4：abort → 子进程 kill → job cancelled 收敛）。 */
  async scrub(input: { jobId: string; policy: string; locale: string; useLlm: boolean; critic: boolean; text: string; signal?: AbortSignal }): Promise<{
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
      signal: input.signal,
    });
    if (r.aborted) {
      return { status: 'cancelled', mapHandle, reportHandle, sanitizedText: null, exitCode: r.code, error: 'redaction job cancelled' };
    }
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
  /** 两段式软引用（clients.setCaseRefsLookup 同款）：documents-shelf 后挂时回接
   * 文书内容读取钩子（模块不 import 模块，§5.4.2）。 */
  setDocumentContent(fn: (documentId: string) => { title: string; content: string; caseId: string | null } | null): void;
  /** M06 review:decision 规则沉淀回接（批1-04 #12）：privacy-vault 后挂时由
   * 宿主装配注入写入器（结构化 typing 对齐 juscite.privacy.vault
   * appendReviewRule；模块互不 import，§5.4.2）。缺省 null = decision 面
   * scope≠occurrence 具名 503 fail-closed。 */
  setReviewRuleSink(fn: ReviewRuleSink | null): void;
}

/** 规则沉淀写入器形状（宿主装配闭包对齐 privacy-vault appendReviewRule；
 * value = 候选假名 token 字面——原值不出 anonymizer 侧红线不变）。 */
export type ReviewRuleSink = (input: {
  scope: 'source' | 'context' | 'global';
  sourceId: string | null;
  entityType: string;
  value: string;
  note: string;
}) => Promise<{ id: string; deduped: boolean }>;

/** token → 词表前缀（tokenType 同口径提取：P-n 归 P，其余取连续大写段）。 */
function tokenPrefix(token: string): string {
  return token.startsWith('P-n') ? 'P' : (token.match(/^[A-Z]+/)?.[0] ?? 'X');
}

/** 进程治理事件面（http-server 绑真实 bus；探针传记录器）。 */
export type RedactionStageEmitter = (input: {
  threadId: string | null;
  jobId: string;
  stage: string;
  status: string;
  current: number;
  total: number;
  message: string;
}) => void;

export type RedactionAuditAppend = (input: { kind: string; subject?: string; threadId?: string; payload?: unknown }) => unknown;

/** 工厂：deps.vaultDir = anonymizer 侧映射/报告目录（与 M07 共享同一目录，
 * 由宿主装配层传入同一绝对路径）。deps.controlledRoot = 模块受控工作区
 * （sources/jobs/derivatives 落点；缺省 = DB 同名目录）。 */
export function createRedactionAnonymizerModule(deps: {
  dbPath: string;
  vaultDir: string;
  packageRoot?: string;
  pythonLauncher?: string;
  controlledRoot?: string;
  timeoutMs?: number;
  auditAppend?: RedactionAuditAppend;
  emitPipelineStage?: RedactionStageEmitter;
}): RedactionModuleHandle {
  const store = new RedactionJobStore(deps.dbPath);
  const controlledRoot = deps.controlledRoot
    ?? join(dirname(deps.dbPath), basename(deps.dbPath).replace(/\.db$/, ''));
  const sourcesRoot = join(controlledRoot, 'sources');
  const jobsRoot = join(controlledRoot, 'jobs');
  const derivativesRoot = join(controlledRoot, 'derivatives');
  for (const dir of [sourcesRoot, jobsRoot, derivativesRoot]) mkdirSync(dir, { recursive: true });

  let documentContent: ((documentId: string) => { title: string; content: string; caseId: string | null } | null) | null = null;
  let reviewRuleSink: ReviewRuleSink | null = null;
  let engine = new AnonymizerEngine({
    packageRoot: deps.packageRoot,
    pythonLauncher: deps.pythonLauncher ?? 'py -3',
    vaultDir: deps.vaultDir,
    timeoutMs: deps.timeoutMs ?? 120_000,
  });

  /** 活动任务表（进程治理：取消 → AbortController → 子进程 kill）。 */
  const active = new Map<string, AbortController>();

  const audit = (kind: string, subject: string | undefined, payload: unknown, threadId?: string): void => {
    try {
      deps.auditAppend?.({ kind, subject, payload, ...(threadId ? { threadId } : {}) });
    } catch {
      // 审计通道故障不吞任务语义（fail-open 观测面；链校验由 M19 verify 具名）
    }
  };

  const publish = (row: RedactionJobRow, fields: Partial<RedactionJobRow>, message?: string): RedactionJobRow => {
    store.patch(row.id, message !== undefined ? { ...fields, message } : fields);
    const fresh = store.get(row.id)!;
    if (fresh.threadId) {
      deps.emitPipelineStage?.({
        threadId: fresh.threadId,
        jobId: fresh.id,
        stage: fresh.phase,
        status: fresh.status,
        current: fresh.progressCurrent,
        total: fresh.progressTotal,
        message: fresh.message,
      });
    }
    return fresh;
  };

  const emitStageDirect = (row: RedactionJobRow, stage: string, status: string, message: string): void => {
    if (!row.threadId) return;
    deps.emitPipelineStage?.({
      threadId: row.threadId, jobId: row.id, stage, status,
      current: row.progressCurrent, total: row.progressTotal, message,
    });
  };

  const requireEngine = (): void => {
    if (!engine.configured) {
      throw new RuntimeApiError('capability_unavailable', 'redaction engine is not configured (set Config.packageRoot to the legal-cn-anonymizer repo root)', 503);
    }
  };

  /** 来源状态随任务收敛（原版 sourceStatus 同构：needs_review/ready/failed/
   * cancelled→有派生即 ready 否则 none）。 */
  const syncSourceStatus = (sourceId: string, jobStatus: RedactionJobStatus): void => {
    const src = store.getSource(sourceId);
    if (!src) return;
    let status = src.status;
    if (jobStatus === 'processing') status = 'processing';
    else if (jobStatus === 'needs_review') status = 'needs_review';
    else if (jobStatus === 'ready') status = 'ready';
    else if (jobStatus === 'failed') status = 'failed';
    else if (jobStatus === 'cancelled') status = src.latestDerivativeId ? 'ready' : 'none';
    store.putSource({ ...src, status, updatedAt: Date.now() });
  };

  /** 临时件清理（原版 cleanTemporaryArtifacts 同构：temporary=1 逐个删盘+清账）。 */
  const cleanTemporaryArtifacts = (jobId: string): void => {
    for (const artifact of store.listArtifacts(jobId)) {
      if (!artifact.temporary) continue;
      try {
        rmSync(artifact.path, { force: true });
      } catch {
        // 盘面缺失不阻断收敛（账面以 deleteArtifacts 收口）
      }
    }
    store.deleteArtifacts(jobId);
  };

  const removeControlledDir = (dir: string): void => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // 同上：清理失败不阻断状态收敛
    }
  };

  /** 生命周期任务执行体（queued → processing → needs_review/failed/cancelled）。 */
  const runJob = async (jobId: string): Promise<void> => {
    const controller = new AbortController();
    active.set(jobId, controller);
    try {
      let row = store.get(jobId);
      if (!row || (row.status !== 'queued' && row.status !== 'processing')) return;
      const src = row.sourceId ? store.getSource(row.sourceId) : undefined;
      if (!src) {
        publish(row, { status: 'failed', phase: 'source_missing', error: '来源记录不存在', exitCode: -1 });
        audit('redaction.job.failed', undefined, { jobId, errorCode: 'source_missing' }, row.threadId ?? undefined);
        return;
      }
      // —— verify_source：引擎入口 + 快照完整性（具名拒绝，不静默）——
      row = publish(row, { status: 'processing', phase: 'verify_source', progressCurrent: 0, progressTotal: 0 }, '正在校验来源快照');
      if (controller.signal.aborted) { convergeCancelled(row); return; }
      if (!engine.configured) {
        failJob(row, 'engine_unavailable', '脱敏引擎入口缺失（完整性预检失败，具名拒绝启动任务）');
        audit('redaction.job.failed', src.id, { jobId, errorCode: 'engine_unavailable' }, row.threadId ?? undefined);
        return;
      }
      const snapshotPath = findSnapshotPath(src.id);
      if (!snapshotPath || !existsSync(snapshotPath)) {
        failJob(row, 'source_unavailable', '来源快照不可用');
        return;
      }
      let snapshotBuf: Buffer;
      try {
        snapshotBuf = readFileSync(snapshotPath);
      } catch {
        failJob(row, 'source_unavailable', '来源快照不可用');
        return;
      }
      const actualSha = sha256Buffer(snapshotBuf);
      if (actualSha !== src.sha256) {
        failJob(row, 'source_changed', '来源快照哈希不一致（完整性校验失败，拒绝启动任务）');
        audit('redaction.job.failed', src.id, { jobId, errorCode: 'source_changed' }, row.threadId ?? undefined);
        return;
      }
      if (controller.signal.aborted) { convergeCancelled(row); return; }
      const text = snapshotBuf.toString('utf8').replace(/^\uFEFF/, '');
      if (text.length > REDACTION_MAX_TEXT_CHARS) {
        failJob(row, 'input_too_large', `来源文本超出 ${REDACTION_MAX_TEXT_CHARS} 字符上限`);
        return;
      }
      // input_snapshot 临时件（原版同构）
      const jobDir = join(jobsRoot, jobId);
      const inputDir = join(jobDir, 'input');
      mkdirSync(inputDir, { recursive: true });
      const snapshotCopy = join(inputDir, `source${snapshotPath.slice(snapshotPath.lastIndexOf('.')) || '.txt'}`);
      copyFileSync(snapshotPath, snapshotCopy);
      store.addArtifact({ jobId, kind: 'input_snapshot', path: snapshotCopy, sha256: src.sha256, temporary: true });
      // —— scrub：anonymizer 公开 CLI（原文只过 stdin，不落 DB）——
      row = publish(row, { status: 'processing', phase: 'scrub', progressCurrent: 0, progressTotal: 0 }, '正在调用脱敏引擎（anonymizer 公开 CLI）');
      const out = await engine.scrub({
        jobId, policy: row.policy, locale: row.locale, useLlm: row.useLlm, critic: row.critic,
        text, signal: controller.signal,
      });
      if (controller.signal.aborted || out.status === 'cancelled') { convergeCancelled(row); return; }
      if (out.status === 'failed') {
        failJob(row, 'scrub_failed', out.error ?? `anonymizer scrub exited ${out.exitCode}`, out.exitCode);
        audit('redaction.job.failed', src.id, { jobId, errorCode: 'scrub_failed', exitCode: out.exitCode }, row.threadId ?? undefined);
        return;
      }
      // —— 评审介质落盘（页文本 + 候选草案；脱敏产物域，无原文）——
      const degraded = out.status === 'degraded';
      const sanitized = out.sanitizedText ?? '';
      const pages = splitPages(sanitized);
      const pagesDir = join(jobDir, 'pages');
      mkdirSync(pagesDir, { recursive: true });
      for (let i = 0; i < pages.length; i++) {
        const p = join(pagesDir, `page-${String(i + 1).padStart(4, '0')}.txt`);
        writeFileSync(p, pages[i]!, 'utf8');
        store.addArtifact({ jobId, kind: 'page_text', path: p, sha256: sha256Buffer(Buffer.from(pages[i]!, 'utf8')), temporary: true });
      }
      const draft = extractCandidates(sanitized, pages.length, row.treatment);
      const draftPath = join(jobDir, 'candidates.json');
      writeFileSync(draftPath, JSON.stringify(draft), 'utf8');
      store.addArtifact({ jobId, kind: 'candidates', path: draftPath, sha256: sha256Buffer(Buffer.from(JSON.stringify(draft), 'utf8')), temporary: true });
      row = publish(
        store.get(jobId)!,
        {
          status: 'needs_review',
          phase: 'review_required',
          progressCurrent: pages.length,
          progressTotal: pages.length,
          sanitizedText: sanitized,
          degraded,
          exitCode: out.exitCode,
          error: degraded ? out.error : null,
        },
        `已脱敏并标出 ${draft.candidates.length} 个假名实体（${pages.length} 页评审介质）${degraded ? '；含降级告警，请人工复核' : ''}`,
      );
      syncSourceStatus(src.id, 'needs_review');
      audit('redaction.job.review_required', src.id, { jobId, pages: pages.length, candidates: draft.candidates.length, degraded }, row.threadId ?? undefined);
    } catch (err) {
      const current = store.get(jobId);
      if (!current || current.status === 'cancelled' || current.status === 'failed' || controller.signal.aborted) return;
      failJob(current, 'processing_failed', err instanceof Error ? err.message : String(err));
      audit('redaction.job.failed', current.sourceId ?? undefined, { jobId, errorCode: 'processing_failed' }, current.threadId ?? undefined);
    } finally {
      active.delete(jobId);
    }
  };

  const failJob = (row: RedactionJobRow, phase: string, message: string, exitCode = -1): void => {
    if (row.status === 'cancelled') return;
    publish(row, { status: 'failed', phase, error: message, exitCode }, message);
    if (row.sourceId) syncSourceStatus(row.sourceId, 'failed');
    cleanTemporaryArtifacts(row.id);
    removeControlledDir(join(jobsRoot, row.id));
  };

  const convergeCancelled = (row: RedactionJobRow): RedactionJobRow => {
    const fresh = publish(row, { status: 'cancelled', phase: 'cancelled', cancelledAt: Date.now(), cancelRequested: true }, '任务已取消；临时件已清理');
    if (fresh.sourceId) syncSourceStatus(fresh.sourceId, 'cancelled');
    cleanTemporaryArtifacts(fresh.id);
    removeControlledDir(join(jobsRoot, fresh.id));
    audit('redaction.job.cancel', fresh.sourceId ?? undefined, { jobId: fresh.id }, fresh.threadId ?? undefined);
    return fresh;
  };

  const findSnapshotPath = (sourceId: string): string | null => {
    const dir = join(sourcesRoot, sourceId);
    if (!existsSync(dir)) return null;
    try {
      for (const name of readdirSync(dir)) return join(dir, name);
    } catch {
      return null;
    }
    return null;
  };

  const loadDraft = (jobId: string): { draft: DraftPayload; path: string } => {
    const artifact = store.listArtifacts(jobId).find((a) => a.kind === 'candidates');
    if (!artifact || !existsSync(artifact.path)) {
      throw new RuntimeApiError('conflict', '复核候选不存在，请重新执行脱敏', 409);
    }
    const draft = JSON.parse(readFileSync(artifact.path, 'utf8')) as DraftPayload;
    if (!draft || !Array.isArray(draft.candidates)) {
      throw new RuntimeApiError('conflict', '复核候选损坏，请重新执行脱敏', 409);
    }
    return { draft, path: artifact.path };
  };

  const writeDraftAtomic = (path: string, draft: DraftPayload): void => {
    const tmp = `${path}.tmp-${randomUUID()}`;
    writeFileSync(tmp, JSON.stringify(draft), { encoding: 'utf8', flag: 'wx' });
    renameSync(tmp, path);
  };

  const requireReviewable = (jobId: string): RedactionJobRow => {
    const job = store.get(jobId);
    if (!job) throw new RuntimeApiError('not_found', `redaction job not found: ${jobId}`, 404);
    if (job.status !== 'needs_review') {
      throw new RuntimeApiError('conflict', '任务当前不可复核（仅 needs_review 状态可评审）', 409);
    }
    return job;
  };

  const resolveJobOr404 = (jobId: string): RedactionJobRow => {
    const job = store.get(jobId);
    if (!job) throw new RuntimeApiError('not_found', `redaction job not found: ${jobId}`, 404);
    return job;
  };

  const startLifecycleJob = (input: {
    sourceId: string;
    threadId?: string | null;
    policy?: unknown;
    locale?: unknown;
    useLlm?: unknown;
    critic?: unknown;
    treatment?: unknown;
  }): RedactionJobRow => {
    requireEngine();
    const defaults = moduleDefaults;
    const policy = input.policy === undefined ? defaults.policy : input.policy;
    const locale = input.locale === undefined ? defaults.locale : input.locale;
    if (typeof policy !== 'string' || !(REDACTION_POLICIES as readonly string[]).includes(policy)) {
      throw new RuntimeApiError('validation_error', `policy must be one of ${REDACTION_POLICIES.join('|')}`, 400);
    }
    if (typeof locale !== 'string' || !(REDACTION_LOCALES as readonly string[]).includes(locale)) {
      throw new RuntimeApiError('validation_error', `locale must be one of ${REDACTION_LOCALES.join('|')}`, 400);
    }
    const treatment = input.treatment === undefined ? 'pseudonym' : input.treatment;
    if (typeof treatment !== 'string' || !(TREATMENTS as readonly string[]).includes(treatment)) {
      throw new RuntimeApiError('validation_error', `treatment must be one of ${TREATMENTS.join('|')}`, 400);
    }
    const useLlm = input.useLlm === undefined ? defaults.useLlm : input.useLlm === true;
    const critic = input.critic === undefined ? defaults.critic : input.critic === true;
    const threadId = typeof input.threadId === 'string' && input.threadId ? input.threadId : null;
    const jobId = `job_${randomUUID()}`;
    const now = Date.now();
    const row: RedactionJobRow = {
      id: jobId,
      status: 'queued',
      phase: 'queued',
      policy,
      locale,
      useLlm,
      critic,
      treatment,
      sourceId: input.sourceId,
      threadId,
      progressCurrent: 0,
      progressTotal: 0,
      message: '已入队',
      mapHandle: `${jobId}.map.json`,
      reportHandle: `${jobId}.report.md`,
      sanitizedText: null,
      degraded: false,
      cancelRequested: false,
      cancelledAt: null,
      exitCode: -1,
      error: null,
      createdAt: now,
      updatedAt: now,
    };
    store.put(row);
    const src = store.getSource(input.sourceId);
    if (src) store.putSource({ ...src, latestJobId: jobId, status: 'processing', updatedAt: now });
    emitStageDirect(row, 'queued', 'queued', '已入队');
    void runJob(jobId);
    return row;
  };

  let moduleDefaults = { policy: 'balanced', locale: 'zh', useLlm: false, critic: false };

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
        packageRoot: { type: 'string', description: 'legal-cn-anonymizer 仓根（含 src/legal_anonymizer）；缺省 = capability unavailable、任务面 503 fail-closed' },
        pythonLauncher: { type: 'string', description: 'Python 启动器命令行（空格分段，如 "py -3"）；改变 scrub 子进程的拉起方式' },
        policy: { enum: [...REDACTION_POLICIES], default: 'balanced', description: '脱敏力度（anonymizer POLICIES）；改变 CLI --policy 旗标 = 检测/替换行为' },
        locale: { enum: [...REDACTION_LOCALES], default: 'zh', description: '正则集/prompt 语言；改变 CLI --locale 旗标 = 检测行为' },
        useLlm: { type: 'boolean', default: false, description: '是否请求模型检测层；true 且模型未运行 → job degraded 具名（fail-closed 不静默）' },
        critic: { type: 'boolean', default: false, description: '是否请求残留风险复审层；改变 CLI --no-critic 旗标' },
        timeoutMs: { type: 'number', minimum: 5000, maximum: 600000, default: 120000, description: '单次 scrub 子进程超时；超时 → job failed 具名；可注入短值测试' },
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
        // 装配层 timeoutMs（deps）优先于 schema default 回填值（validateModuleConfig
        // 会把 default 120000 填进 config——宿主显式注入的短值必须可测，§验收探针
        // 「超时可注入短值」；生产装配不传 deps.timeoutMs → schema default 生效）
        timeoutMs: deps.timeoutMs ?? config.timeoutMs ?? 120_000,
      });
      moduleDefaults = {
        policy: typeof config.policy === 'string' ? config.policy : 'balanced',
        locale: typeof config.locale === 'string' ? config.locale : 'zh',
        useLlm: config.useLlm ?? false,
        critic: config.critic ?? false,
      };
      // anonymizer 侧存储目录（map/report 落点）；引擎进程以它为 cwd
      mkdirSync(deps.vaultDir, { recursive: true });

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
      ctx.capabilities.register({
        id: 'juscite.redaction.anonymizer.review',
        title: 'Redaction review pipeline (sources/jobs/review/derivatives)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });

      // ---- C3 面（三条既有路由，位次不变）----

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
          const policy = b.policy === undefined ? moduleDefaults.policy : b.policy;
          const locale = b.locale === undefined ? moduleDefaults.locale : b.locale;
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
            useLlm: b.useLlm === undefined ? moduleDefaults.useLlm : b.useLlm === true,
            critic: b.critic === undefined ? moduleDefaults.critic : b.critic === true,
            text: b.text,
          });
          const now = Date.now();
          const row: RedactionJobRow = {
            id: jobId,
            status: out.status === 'cancelled' ? 'failed' : out.status,
            phase: out.status,
            policy,
            locale,
            useLlm: b.useLlm === undefined ? moduleDefaults.useLlm : b.useLlm === true,
            critic: b.critic === undefined ? moduleDefaults.critic : b.critic === true,
            treatment: 'pseudonym',
            sourceId: null,
            threadId: null,
            progressCurrent: 0,
            progressTotal: 0,
            message: out.status === 'done' ? '文本 scrub 完成' : (out.error ?? ''),
            mapHandle: out.mapHandle,
            reportHandle: out.reportHandle,
            sanitizedText: out.sanitizedText,
            degraded: out.status === 'degraded',
            cancelRequested: false,
            cancelledAt: null,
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
          const job = resolveJobOr404(match.params.id ?? '');
          return { ...summarizeJob(job), sanitizedText: job.sanitizedText, error: job.error, cancelRequested: job.cancelRequested, cancelledAt: job.cancelledAt };
        },
      });

      // ---- B5 批4 14 条（#62/#63/#66/#67/#68/#69/#70/#76/#71/#72/#73/#74/#75/#78；
      // 依链序追加在本模块段尾，probe-host-route-table [121..134] 逐位钉住）----

      // #62 POST /sources —— pick（显式路径检查登记；dialog 属壳侧 host 能力，
      // runtime 面 = shell 选定后的路径检查 + 受控快照登记。页面域扩展名具名
      // unsupported 拒收——redaction-ocr.exe 二进制本体裁定不接）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.redaction.anonymizer/sources',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          const paths = Array.isArray(b?.paths) ? b.paths : null;
          if (!paths || paths.length === 0 || paths.length > 50 || !paths.every((p) => typeof p === 'string' && p.length > 0)) {
            throw new RuntimeApiError('validation_error', 'sources pick needs 1..50 non-empty string paths', 400);
          }
          const registered: RedactionSourceRow[] = [];
          const skipped: { path: string; state: string; reason: string }[] = [];
          for (const raw of paths as string[]) {
            if (!isAbsolute(raw) || !existsSync(raw)) {
              skipped.push({ path: raw, state: 'blocked', reason: '路径不存在或非绝对路径' });
              continue;
            }
            const st = statSync(raw);
            if (!st.isFile()) {
              skipped.push({ path: raw, state: 'blocked', reason: '仅支持单文件源' });
              continue;
            }
            const dot = raw.lastIndexOf('.');
            const ext = dot > 0 ? raw.slice(dot).toLowerCase() : '';
            if (!(REDACTION_TEXT_EXTENSIONS as readonly string[]).includes(ext)) {
              skipped.push({ path: raw, state: 'unsupported', reason: `页面域源（${ext || '(无扩展名)'}）需 OCR 引擎（redaction-ocr.exe，具名未接线）；本面仅收文本类源：${REDACTION_TEXT_EXTENSIONS.join('/')}` });
              continue;
            }
            if (st.size > REDACTION_SOURCE_MAX_BYTES) {
              skipped.push({ path: raw, state: 'blocked', reason: `文件超出 ${REDACTION_SOURCE_MAX_BYTES} 字节上限` });
              continue;
            }
            const buf = readFileSync(raw);
            const sha = sha256Buffer(buf);
            // 同哈希已登记源直接复用（原版 findRedactionSource 同构）
            const existing = store.listSources(500).find((s) => s.sha256 === sha);
            if (existing) {
              registered.push(existing);
              continue;
            }
            const id = `src_${randomUUID()}`;
            const dir = join(sourcesRoot, id);
            mkdirSync(dir, { recursive: false });
            const snapshotPath = join(dir, safeFileLeaf(raw));
            copyFileSync(raw, snapshotPath);
            const now = Date.now();
            const row: RedactionSourceRow = {
              id,
              origin: 'upload',
              caseId: null,
              documentId: null,
              displayName: basename(raw),
              mime: mimeForExt(ext),
              sizeBytes: st.size,
              sha256: sha,
              status: 'none',
              latestJobId: null,
              latestDerivativeId: null,
              createdAt: now,
              updatedAt: now,
            };
            store.putSource(row);
            registered.push(row);
          }
          return { sources: registered.map(summarizeSource), skipped, count: registered.length };
        },
      });
      // #63 GET /sources —— 源台账（元数据，无内容无路径）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.redaction.anonymizer/sources',
        handler: (_req, match) => {
          const sources = store.listSources(match.query.get('limit') !== null ? Number(match.query.get('limit')) : 100);
          return { sources: sources.map(summarizeSource), count: sources.length };
        },
      });
      // #66 POST /sources/:id/jobs —— startSource（原版 startExistingSource 同构）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.redaction.anonymizer/sources/:id/jobs',
        handler: (_req, match, body) => {
          const src = store.getSource(match.params.id ?? '');
          if (!src) throw new RuntimeApiError('not_found', '脱敏来源不存在，请重新执行发送前检查', 404);
          const b = (body ?? {}) as Record<string, unknown>;
          const job = startLifecycleJob({
            sourceId: src.id,
            policy: b.policy,
            locale: b.locale,
            useLlm: b.useLlm,
            critic: b.critic,
            treatment: b.treatment,
            threadId: typeof b.threadId === 'string' ? b.threadId : null,
          });
          return { source: summarizeSource(store.getSource(src.id)!), job: summarizeJob(job) };
        },
      });
      // #67 POST /documents/:id/jobs —— document:start（文书 → 文本源快照；
      // 原版 HTML→PDF 打印面属壳 host.print-pdf，runtime 文本引擎面取文书正文）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.redaction.anonymizer/documents/:id/jobs',
        handler: (_req, match, body) => {
          const documentId = match.params.id ?? '';
          if (!documentContent) {
            throw new RuntimeApiError('capability_unavailable', 'documents hook not wired (host assembly missing)', 503);
          }
          const doc = documentContent(documentId);
          if (!doc || !doc.content || !doc.content.trim()) {
            throw new RuntimeApiError('not_found', '文书不存在、已在回收站或正文为空', 404);
          }
          requireEngine();
          const b = (body ?? {}) as Record<string, unknown>;
          const sha = sha256Buffer(Buffer.from(doc.content, 'utf8'));
          const existing = store.findDocumentSource(documentId, sha);
          if (existing) return { source: summarizeSource(existing), job: summarizeJob(startLifecycleJob({ sourceId: existing.id, policy: b.policy, locale: b.locale, useLlm: b.useLlm, critic: b.critic, treatment: b.treatment, threadId: typeof b.threadId === 'string' ? b.threadId : null })) };
          const id = `src_${randomUUID()}`;
          const dir = join(sourcesRoot, id);
          mkdirSync(dir, { recursive: false });
          const snapshotPath = join(dir, `${safeFileLeaf(`${doc.title}.txt`)}`);
          writeFileSync(snapshotPath, doc.content, 'utf8');
          const now = Date.now();
          const row: RedactionSourceRow = {
            id,
            origin: 'document',
            caseId: doc.caseId,
            documentId,
            displayName: `${doc.title}.txt`,
            mime: 'text/plain',
            sizeBytes: Buffer.byteLength(doc.content, 'utf8'),
            sha256: sha,
            status: 'none',
            latestJobId: null,
            latestDerivativeId: null,
            createdAt: now,
            updatedAt: now,
          };
          store.putSource(row);
          store.staleDocumentSources(documentId, id);
          const job = startLifecycleJob({ sourceId: id, policy: b.policy, locale: b.locale, useLlm: b.useLlm, critic: b.critic, treatment: b.treatment, threadId: typeof b.threadId === 'string' ? b.threadId : null });
          return { source: summarizeSource(store.getSource(id)!), job: summarizeJob(job) };
        },
      });
      // #68 POST /jobs/:id/cancel —— 取消（AbortSignal → 子进程 kill → 收敛）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.redaction.anonymizer/jobs/:id/cancel',
        handler: (_req, match) => {
          const job = resolveJobOr404(match.params.id ?? '');
          if (job.status !== 'queued' && job.status !== 'processing') {
            throw new RuntimeApiError('conflict', `任务不在可取消状态（当前 ${job.status}）`, 409);
          }
          const ctl = active.get(job.id);
          if (!ctl) {
            // runJob 未挂活动表（排队竞态兜底）：直接收敛
            store.patch(job.id, { cancelRequested: true });
            convergeCancelled(job);
          } else {
            ctl.abort(); // 收敛由 runJob 的 aborted 分支完成（探测面轮询可见）
          }
          return summarizeJob(store.get(job.id)!);
        },
      });
      // #69 POST /jobs/:id/finalize —— 最终预览（脱敏产物域装配 + 派生落盘）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.redaction.anonymizer/jobs/:id/finalize',
        handler: (_req, match) => {
          const job = resolveJobOr404(match.params.id ?? '');
          if (active.has(job.id)) throw new RuntimeApiError('conflict', '脱敏任务仍在处理中', 409);
          if (job.status !== 'needs_review' || !(job.phase === 'review_required' || job.phase === 'finalize_failed')) {
            throw new RuntimeApiError('conflict', '任务尚未进入可编辑状态（需 needs_review + review_required）', 409);
          }
          const src = job.sourceId ? store.getSource(job.sourceId) : undefined;
          if (!src) throw new RuntimeApiError('not_found', '脱敏来源不存在', 404);
          const { draft } = loadDraft(job.id);
          if (typeof job.sanitizedText !== 'string') {
            throw new RuntimeApiError('conflict', '脱敏编辑制品不完整，请重新执行脱敏', 409);
          }
          try {
            const finalText = assembleFinalText(job.sanitizedText, draft);
            const pages = splitPages(finalText);
            const finalPagesDir = join(jobsRoot, job.id, 'redacted-pages');
            mkdirSync(finalPagesDir, { recursive: true });
            for (let i = 0; i < pages.length; i++) {
              const p = join(finalPagesDir, `page-${String(i + 1).padStart(4, '0')}.txt`);
              writeFileSync(p, pages[i]!, 'utf8');
              store.addArtifact({ jobId: job.id, kind: 'final_page', path: p, sha256: sha256Buffer(Buffer.from(pages[i]!, 'utf8')), temporary: true });
            }
            const derivativeId = `der_${randomUUID()}`;
            const derivativeDir = join(derivativesRoot, derivativeId);
            mkdirSync(derivativeDir, { recursive: false });
            const derivativePath = join(derivativeDir, 'sanitized.txt');
            writeFileSync(derivativePath, finalText, 'utf8');
            const derivativeSha = sha256File(derivativePath);
            store.putDerivative({
              id: derivativeId,
              sourceId: src.id,
              jobId: job.id,
              purpose: 'ai_safe_copy',
              path: derivativePath,
              mime: 'text/plain',
              sha256: derivativeSha,
              sourceSha256: src.sha256,
              status: 'preview',
              // critic 残留面由 anonymizer report 承载；红线只存句柄不读内容
              residualJson: JSON.stringify({ evaluated: false, reportHandle: job.reportHandle, note: 'critic 残留面随 report 句柄承载，本仓按红线不读内容（批4b M07 可选接）' }),
              createdAt: Date.now(),
            });
            const cur = store.getSource(src.id)!;
            store.putSource({ ...cur, latestDerivativeId: derivativeId, status: 'needs_review', updatedAt: Date.now() });
            const fresh = publish(
              job,
              { status: 'needs_review', phase: 'final_preview', progressCurrent: pages.length, progressTotal: pages.length },
              '安全副本已生成并通过句柄级残留说明，请确认最终预览',
            );
            audit('redaction.derivative.preview', src.id, { jobId: job.id, derivativeId, sha256: derivativeSha }, fresh.threadId ?? undefined);
            return { ...summarizeJob(store.get(job.id)!), derivativeId, derivativeSha256: derivativeSha };
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            publish(job, { status: 'needs_review', phase: 'finalize_failed', error: message }, `生成安全副本失败：${message}`);
            audit('redaction.finalize.failed', src.id, { jobId: job.id }, job.threadId ?? undefined);
            removeControlledDir(join(jobsRoot, job.id, 'redacted-pages'));
            throw err;
          }
        },
      });
      // #70 POST /jobs/:id/confirm —— 确认最终预览（派生 preview → final）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.redaction.anonymizer/jobs/:id/confirm',
        handler: (_req, match) => {
          const job = resolveJobOr404(match.params.id ?? '');
          if (job.status !== 'needs_review' || job.phase !== 'final_preview') {
            throw new RuntimeApiError('conflict', '最终预览尚未生成', 409);
          }
          const src = job.sourceId ? store.getSource(job.sourceId) : undefined;
          if (!src?.latestDerivativeId) throw new RuntimeApiError('conflict', '最终预览副本不存在', 409);
          const derivative = store.getDerivative(src.latestDerivativeId);
          if (!derivative || derivative.jobId !== job.id || derivative.status !== 'preview') {
            throw new RuntimeApiError('conflict', '最终预览副本状态无效', 409);
          }
          if (!existsSync(derivative.path) || sha256File(derivative.path) !== derivative.sha256) {
            throw new RuntimeApiError('conflict', '最终预览副本校验失败（完整性具名拒绝）', 409);
          }
          store.patchDerivativeStatus(derivative.id, 'final');
          const cur = store.getSource(src.id)!;
          store.putSource({ ...cur, status: 'ready', updatedAt: Date.now() });
          const fresh = publish(job, { status: 'ready', phase: 'ready' }, '已确认最终预览，脱敏副本可用');
          cleanTemporaryArtifacts(job.id);
          removeControlledDir(join(jobsRoot, job.id, 'pages'));
          removeControlledDir(join(jobsRoot, job.id, 'redacted-pages'));
          audit('redaction.derivative.confirm', src.id, { jobId: job.id, derivativeId: derivative.id, sha256: derivative.sha256 }, fresh.threadId ?? undefined);
          return summarizeJob(store.get(job.id)!);
        },
      });
      // #76 POST /jobs/:id/return-to-review —— 退回复核（弃置 preview 派生）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.redaction.anonymizer/jobs/:id/return-to-review',
        handler: (_req, match) => {
          const job = resolveJobOr404(match.params.id ?? '');
          if (job.status !== 'needs_review' || job.phase !== 'final_preview') {
            throw new RuntimeApiError('conflict', '任务当前不在最终预览阶段', 409);
          }
          const derivative = store.latestPreviewDerivativeOfJob(job.id);
          store.addReviewAction({ jobId: job.id, action: 'return_to_review', reasonCode: 'user_edit' });
          if (derivative) {
            store.patchDerivativeStatus(derivative.id, 'discarded');
            removeControlledDir(dirname(derivative.path));
          }
          if (job.sourceId) {
            const cur = store.getSource(job.sourceId);
            if (cur && (!derivative || cur.latestDerivativeId === derivative.id)) {
              store.putSource({ ...cur, latestDerivativeId: null, status: 'needs_review', updatedAt: Date.now() });
            }
          }
          const fresh = publish(job, { status: 'needs_review', phase: 'review_required' }, '已返回脱敏编辑；请重新生成最终预览');
          removeControlledDir(join(jobsRoot, job.id, 'redacted-pages'));
          audit('redaction.review.return', fresh.sourceId ?? undefined, { jobId: job.id }, fresh.threadId ?? undefined);
          return summarizeJob(store.get(job.id)!);
        },
      });
      // #71 GET /jobs/:id/review —— 复核态（任务 + 页数 + 候选草案 + 残留说明）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.redaction.anonymizer/jobs/:id/review',
        handler: (_req, match) => {
          const job = requireReviewable(match.params.id ?? '');
          const { draft } = loadDraft(job.id);
          let residual: unknown = null;
          const derivative = job.sourceId ? store.getSource(job.sourceId)?.latestDerivativeId : undefined;
          if (derivative) {
            const d = store.getDerivative(derivative);
            if (d) {
              try {
                residual = JSON.parse(d.residualJson);
              } catch {
                residual = null;
              }
            }
          }
          return { job: summarizeJob(job), pages: draft.pages, treatment: draft.treatment, candidates: draft.candidates, residual };
        },
      });
      // #72 GET /jobs/:id/review/page —— 页面评审介质（result=1 取最终预览页）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.redaction.anonymizer/jobs/:id/review/page',
        handler: (_req, match) => {
          const job = requireReviewable(match.params.id ?? '');
          const page = Number(match.query.get('page'));
          if (!Number.isInteger(page) || page < 1) {
            throw new RuntimeApiError('validation_error', '复核页参数无效（page ≥ 1）', 400);
          }
          const isFinal = match.query.get('result') === '1' || match.query.get('result') === 'true';
          const { draft } = loadDraft(job.id);
          if (page > draft.pages) throw new RuntimeApiError('validation_error', `页码超出范围（共 ${draft.pages} 页）`, 400);
          if (isFinal) {
            const p = join(jobsRoot, job.id, 'redacted-pages', `page-${String(page).padStart(4, '0')}.txt`);
            if (!existsSync(p)) throw new RuntimeApiError('conflict', '最终预览页不存在，请先执行 finalize', 409);
            return { page, total: draft.pages, medium: 'text', stage: 'final', content: readFileSync(p, 'utf8') };
          }
          const p = join(jobsRoot, job.id, 'pages', `page-${String(page).padStart(4, '0')}.txt`);
          if (!existsSync(p)) throw new RuntimeApiError('conflict', '页面预览不存在，请重新执行脱敏', 409);
          return { page, total: draft.pages, medium: 'text', stage: 'draft', content: readFileSync(p, 'utf8') };
        },
      });
      // #73 GET /jobs/:id/review/thumbnail —— 评审缩略（runtime 无 nativeImage
      // 原语：文本介质缩略 = 首 160 字符 + 总字符数，具名非视觉缩略）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.redaction.anonymizer/jobs/:id/review/thumbnail',
        handler: (_req, match) => {
          const job = requireReviewable(match.params.id ?? '');
          const page = Number(match.query.get('page'));
          if (!Number.isInteger(page) || page < 1) {
            throw new RuntimeApiError('validation_error', '复核缩略参数无效（page ≥ 1）', 400);
          }
          const isFinal = match.query.get('result') === '1' || match.query.get('result') === 'true';
          const { draft } = loadDraft(job.id);
          if (page > draft.pages) throw new RuntimeApiError('validation_error', `页码超出范围（共 ${draft.pages} 页）`, 400);
          const p = isFinal
            ? join(jobsRoot, job.id, 'redacted-pages', `page-${String(page).padStart(4, '0')}.txt`)
            : join(jobsRoot, job.id, 'pages', `page-${String(page).padStart(4, '0')}.txt`);
          if (!existsSync(p)) throw new RuntimeApiError('conflict', isFinal ? '最终预览缩略不存在，请先执行 finalize' : '页面缩略不存在，请重新执行脱敏', 409);
          const content = readFileSync(p, 'utf8');
          return {
            page,
            total: draft.pages,
            medium: 'text-thumbnail',
            note: 'runtime 无壳 nativeImage 原语；视觉缩略属页面域具名顺延，本面为文本介质缩略',
            contentChars: content.length,
            preview: content.slice(0, 160),
          };
        },
      });
      // #74 POST /jobs/:id/review/save —— 复核草案保存（启用/禁用 + 替换标签）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.redaction.anonymizer/jobs/:id/review/save',
        handler: (_req, match, body) => {
          const job = requireReviewable(match.params.id ?? '');
          const b = body as Record<string, unknown> | undefined;
          const candidates = Array.isArray(b?.candidates) ? b.candidates : null;
          if (!candidates || candidates.length > 20_000) {
            throw new RuntimeApiError('validation_error', '复核数据无效（candidates 需为 ≤20000 的数组）', 400);
          }
          const { draft, path } = loadDraft(job.id);
          const byId = new Map(draft.candidates.map((c) => [c.id, c]));
          const submittedIds = new Set<string>();
          const submitted: ReviewCandidate[] = [];
          for (const raw of candidates as unknown[]) {
            if (!raw || typeof raw !== 'object') {
              throw new RuntimeApiError('validation_error', '复核项无效', 400);
            }
            const item = raw as Record<string, unknown>;
            const id = typeof item.id === 'string' ? item.id : '';
            const cur = byId.get(id);
            if (!cur) throw new RuntimeApiError('validation_error', `复核项不存在：${id || '(空 id)'}`, 400);
            if (submittedIds.has(id)) throw new RuntimeApiError('validation_error', '复核项 ID 重复', 400);
            submittedIds.add(id);
            const enabled = item.enabled === undefined ? cur.enabled : item.enabled !== false;
            let replacement = cur.replacement;
            if (item.replacement !== undefined) {
              if (typeof item.replacement !== 'string' || item.replacement.length > 80 || /[\r\n]/.test(item.replacement)) {
                throw new RuntimeApiError('validation_error', `复核项 ${id} 替换标签无效（≤80 字符且不含换行）`, 400);
              }
              replacement = item.replacement.length > 0 ? item.replacement : null;
            }
            submitted.push({ ...cur, enabled, replacement });
          }
          // 原版语义：提交清单 = 全量替换；此前 enabled 而未提交的既有候选 →
          // 置 disabled 并记 delete_false_positive（原版 newlyDisabled 同构）
          const updated: ReviewCandidate[] = [...submitted];
          const newlyDisabled: ReviewCandidate[] = [];
          for (const cur of draft.candidates) {
            if (submittedIds.has(cur.id)) continue;
            if (cur.enabled) newlyDisabled.push(cur);
            updated.push({ ...cur, enabled: false });
          }
          updated.sort((a, b) => a.firstLine - b.firstLine || a.id.localeCompare(b.id));
          const nextDraft: DraftPayload = { ...draft, candidates: updated };
          writeDraftAtomic(path, nextDraft);
          for (const d of newlyDisabled) {
            store.addReviewAction({ jobId: job.id, page: Math.floor(d.firstLine / REDACTION_PAGE_LINES) + 1, action: 'delete_false_positive', entityType: d.type, reasonCode: 'user_removed', payload: { candidateId: d.id } });
          }
          store.addReviewAction({ jobId: job.id, action: 'save_draft', reasonCode: 'user_review', payload: { candidates: updated.length, disabled: updated.filter((c) => !c.enabled).length } });
          audit('redaction.review.save', job.sourceId ?? undefined, { jobId: job.id, candidates: updated.length, excluded: newlyDisabled.length }, job.threadId ?? undefined);
          return { ok: true, candidates: updated.length, disabled: newlyDisabled.length };
        },
      });
      // #75 POST /jobs/:id/review/decision —— 误报决定（occurrence 全功能；
      // scope=source|context|global 经 reviewRuleSink 回接 privacy_rule，
      // 批1-04 #12 收口：sink 未接线 = 具名 503，词表无对应 = 具名 400）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.redaction.anonymizer/jobs/:id/review/decision',
        handler: async (_req, match, body) => {
          const job = requireReviewable(match.params.id ?? '');
          if (job.phase === 'final_preview') {
            throw new RuntimeApiError('conflict', '任务当前不可编辑（处于最终预览阶段；先 return-to-review）', 409);
          }
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b.candidateId !== 'string' || !b.candidateId || b.action !== 'delete_false_positive') {
            throw new RuntimeApiError('validation_error', '复核决定无效（需 candidateId + action=delete_false_positive）', 400);
          }
          if (typeof b.reason !== 'string' || !(REVIEW_REASONS as readonly string[]).includes(b.reason)) {
            throw new RuntimeApiError('validation_error', `请选择误报原因（${REVIEW_REASONS.join('|')}）`, 400);
          }
          const ruleScope = b.ruleScope === undefined ? 'occurrence' : b.ruleScope;
          if (typeof ruleScope !== 'string' || !(RULE_SCOPES as readonly string[]).includes(ruleScope)) {
            throw new RuntimeApiError('validation_error', `规则作用域无效（${RULE_SCOPES.join('|')}）`, 400);
          }
          if (b.geometry !== undefined && !Array.isArray(b.geometry)) {
            throw new RuntimeApiError('validation_error', '复核坐标无效（geometry 需为数组；文本介质面可省略）', 400);
          }
          const { draft } = loadDraft(job.id);
          const candidate = draft.candidates.find((c) => c.id === b.candidateId);
          if (!candidate) throw new RuntimeApiError('not_found', `复核候选不存在：${b.candidateId}`, 404);
          if (b.entityType !== undefined && b.entityType !== candidate.type) {
            throw new RuntimeApiError('validation_error', `复核类型无效（候选类型为 ${candidate.type}）`, 400);
          }
          // 规则沉淀回接（批1-04 #12）：scope≠occurrence → privacy_rule。
          // 词表换算取 candidate token 前缀（比粗类型更细：EMAIL/PHONE/ID 可分）；
          // 值 = 假名 token 字面（可出域物；原值不出 anonymizer 侧红线不变）。
          let sunk: { id: string; deduped: boolean } | null = null;
          if (ruleScope !== 'occurrence') {
            if (!reviewRuleSink) {
              throw new RuntimeApiError(
                'capability_unavailable',
                'privacy rule sink not wired (host assembly missing); scope=source|context|global 的规则沉淀回接需宿主装配注入 juscite.privacy.vault appendReviewRule（fail-closed，不静默丢弃）',
                503,
              );
            }
            const entityType = TOKEN_PREFIX_TO_RULE_TYPE[tokenPrefix(candidate.id) as keyof typeof TOKEN_PREFIX_TO_RULE_TYPE] ?? null;
            if (!entityType) {
              throw new RuntimeApiError(
                'validation_error',
                `候选词表（${tokenPrefix(candidate.id)}）在 M07 privacy_rule 15 类无对应（具名不硬凑，contract/redaction-vocabulary）；该候选仅可用 ruleScope=occurrence`,
                400,
              );
            }
            sunk = await reviewRuleSink({
              scope: ruleScope as 'source' | 'context' | 'global',
              sourceId: job.sourceId,
              entityType,
              value: candidate.id,
              note: `M06 review:decision 沉淀（批1-04；job=${job.id} candidate=${candidate.id} reason=${b.reason}；值=假名 token，原值不出 anonymizer 侧）`,
            });
          }
          const page = Math.floor(candidate.firstLine / REDACTION_PAGE_LINES) + 1;
          store.addReviewAction({
            jobId: job.id,
            page,
            action: 'delete_false_positive',
            entityType: candidate.type,
            reasonCode: typeof b.reason === 'string' ? b.reason : null,
            payload: { candidateId: candidate.id, ruleScope, ...(sunk ? { privacyRuleId: sunk.id, deduped: sunk.deduped } : {}) },
          });
          audit('redaction.review.false_positive', job.sourceId ?? undefined, {
            jobId: job.id, candidateId: candidate.id, page, entityType: candidate.type, reason: b.reason, ruleScope,
            ...(sunk ? { privacyRuleId: sunk.id, deduped: sunk.deduped } : {}),
          }, job.threadId ?? undefined);
          return sunk ? { ok: true, privacyRuleId: sunk.id, deduped: sunk.deduped } : { ok: true };
        },
      });
      // #78 POST /derivatives/:id/export —— 派生导出（显式绝对路径 + 逐字节
      // sha256 复核 + 审计；dialog.showSaveDialog 属壳侧，runtime 面 = 指定路径）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.redaction.anonymizer/derivatives/:id/export',
        handler: (_req, match, body) => {
          const derivative = store.getDerivative(match.params.id ?? '');
          if (!derivative) throw new RuntimeApiError('not_found', '脱敏派生不存在', 404);
          if (derivative.status !== 'preview' && derivative.status !== 'final') {
            throw new RuntimeApiError('conflict', `派生状态不可导出（当前 ${derivative.status}）`, 409);
          }
          const b = body as Record<string, unknown> | undefined;
          const outputPath = typeof b?.outputPath === 'string' ? b.outputPath : '';
          if (!outputPath || !isAbsolute(outputPath)) {
            throw new RuntimeApiError('validation_error', '导出需绝对路径 outputPath（文件框 dialog 属壳侧 host 能力）', 400);
          }
          const parent = dirname(outputPath);
          if (!existsSync(parent)) {
            throw new RuntimeApiError('validation_error', '导出目标目录不存在', 400);
          }
          if (!existsSync(derivative.path) || sha256File(derivative.path) !== derivative.sha256) {
            throw new RuntimeApiError('conflict', '脱敏副本校验失败（完整性具名拒绝）', 409);
          }
          const finalPath = outputPath.toLowerCase().endsWith('.txt') ? outputPath : `${outputPath}.txt`;
          copyFileSync(derivative.path, finalPath);
          if (sha256File(finalPath) !== derivative.sha256) {
            rmSync(finalPath, { force: true });
            throw new RuntimeApiError('conflict', '导出文件校验失败，请重试', 409);
          }
          audit('redaction.derivative.export', derivative.sourceId, {
            derivativeId: derivative.id, sha256: derivative.sha256, sourceSha256: derivative.sourceSha256, outputPath: finalPath,
          });
          return { ok: true, outputPath: finalPath, sha256: derivative.sha256 };
        },
      });
    },
  };

  return {
    module: module as RuntimeModule,
    store,
    engine,
    setDocumentContent(fn) {
      documentContent = fn;
    },
    setReviewRuleSink(fn) {
      reviewRuleSink = fn;
    },
  };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：C3 首批 + schedule 之后调用（I-1 追加）。失败即抛。 */
export function mountRedactionAnonymizerModule(
  router: Router,
  deps: {
    dbPath: string;
    vaultDir: string;
    packageRoot?: string;
    pythonLauncher?: string;
    controlledRoot?: string;
    timeoutMs?: number;
    auditAppend?: RedactionAuditAppend;
    emitPipelineStage?: RedactionStageEmitter;
  },
): { host: ModuleHost; store: RedactionJobStore; setDocumentContent: RedactionModuleHandle['setDocumentContent']; setReviewRuleSink: RedactionModuleHandle['setReviewRuleSink'] } {
  const services = new ServiceRegistry();
  const handle = createRedactionAnonymizerModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `redaction anonymizer module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, store: handle.store, setDocumentContent: handle.setDocumentContent, setReviewRuleSink: handle.setReviewRuleSink };
}
