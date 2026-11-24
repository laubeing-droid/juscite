/**
 * C3 首批 · M19 审计链（ROADMAP 线C 第三批；port-plan-modular-20261117.md
 * §6 B3「M19 审计链（必须最先）」+ §5.7 自有仓适配总表：M19 = 无自有仓覆盖，
 * 新写（横切，必须先于一切写数据的模块）。
 *
 * 数据面（§5.4.2 第三层）：模块自有 DB <dataDir>/modules/juscite.audit.ledger.db，
 * 禁写核心库（store.db）——本模块不 import store，只 own 自己的表。
 *
 * 哈希链（B3 放行门「审计链篡改检测」的最小机检形态）：
 *   hash_n = sha256(prev_hash | kind | subject | created_at | payload_json)
 * 首条 prev_hash = '0'.repeat(64)；GET verify 全链重算，任一环断裂 →
 * {ok:false, brokenAt:<id>} 具名到行。外边界（HTTP 路由）具名 400/404，
 * 内部互信契约（Fail-Fast）。
 *
 * 批5-02（issue #9）纪律补强（W1，吸收 legal-harness state/audit_chain.py
 * W25 同事务纪律——只抄口径不搬文件、零 import）：
 *   ①append 取尾+INSERT 包进 better-sqlite3 显式事务（同事务形态成文——
 *     harness `conn.in_transaction` 否则 raise `audit_requires_business_
 *     transaction` 的主仓映射：审计写入必须原子，绝不半条）；
 *   ②消费方 fail-fast：tasks-board 装配注入 auditAppend，落链失败即上抛
 *     （该写请求 500 具名 audit_record_failed，绝不静默吞——跨库诚实边界：
 *     audit db 与业务 db 分库，SQLite 无跨连接事务，无法与 harness 字面同库
 *     同事务；fail-fast 保证审计失败必报，业务侧审计缺失面经 GET /verify +
 *     GET /export 全链对账暴露，不冒充原子）；
 *   ③GET /export：verify 全链重算通过后导出 markdown 可验证镜像（逐环
 *     id/prevHash/hash/payload），响应带 head 供外部锚定；断裂 → 503 具名
 *     拒导出（fail-closed，harness export_mirror verify_rows raise 同款）。
 *   边界声明（harness W25 头注同款如实写明）：哈希链检测「留档头部之后」
 *   的篡改；不抗拥有本机全量写权限、整链重写+全部锚点同换的攻击者。
 *   篡改发现时保留现场具名到行（verify brokenAt / export 拒导出），绝不
 *   静默覆盖成「已修复」。
 *
 * PIT #50（RV-03，2026-11-25）：v1 链编码（管道拼接 prev|kind|subject|ts|payload）
 * 非单射——kind="task|created"/subject="case-1" 与 kind="task"/subject=
 * "created|case-1" 哈希输入逐字节相同，改字段不改 hash 仍 verify ok。v2 起
 * 改用 JSON 数组封装再哈希（JSON.stringify 天然单射，含 subject null/'' 之分），
 * 版本随行存 audit_events.hash_version（旧行 NULL=v1 原编码，**永不重写**；
 * verify/exportMirror 逐行按版本复算——旧链保持可核验，新格式迁移起点=第一条
 * v2 行，其 prev_hash 锚在末条 v1 行上=链无缝续写）。链覆盖字段（v1/v2 一致）：
 * prev_hash + kind + subject + created_at + payload_json；thread_id 不入链
 * （原口径不变，非本票范围）。
 *
 * 契约四件套（docs/module-contract-20261117.md §1）：name / Config / inject /
 * apply。无行为变体 → 无 Config（§1.3 缺省 = 无配置）。模块路由 I-1 前缀
 * /v1/juscite.audit.ledger/，追加在 core（99）+ C2（2）之后。
 */
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { Router } from '../server/router.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';

export const AUDIT_MODULE_NAME = 'juscite.audit.ledger';

const GENESIS = '0'.repeat(64);

/** PIT #50：链哈希编码版本。NULL/0 = v1 管道拼接（旧行，只读不复写）；
 * 2 = v2 JSON 数组单射编码（本票起新增行的唯一形态）。 */
const AUDIT_HASH_VERSION_V2 = 2;
/** v2 前像域标签：防不同链/不同版本的 JSON 数组前像跨域同串。 */
const V2_PREIMAGE_TAG = 'juscite.audit-ledger.v2';

/** 链断裂（export 前置 verify 命中）：具名到行，路由层 503 fail-closed。 */
export class AuditChainBrokenError extends Error {
  readonly brokenAt: number;
  readonly count: number;
  constructor(brokenAt: number, count: number) {
    super(`audit_chain_broken at id ${brokenAt} of ${count}`);
    this.name = 'AuditChainBrokenError';
    this.brokenAt = brokenAt;
    this.count = count;
  }
}

export interface AuditAppendResult {
  id: number;
  kind: string;
  subject: string | null;
  threadId: string | null;
  hash: string;
  prevHash: string;
  createdAt: number;
}

export interface AuditEntryRow extends AuditAppendResult {
  payload: unknown;
}

interface AuditDbRow {
  id: number;
  thread_id: string | null;
  kind: string;
  subject: string | null;
  payload: string;
  prev_hash: string;
  hash: string;
  created_at: number;
  hash_version: number | null;
}

/** 审计链账本（模块自有 DB 的唯一写者；I-3/I-4 不涉——本模块无审批、无壳能力）。 */
export class AuditLedgerStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS audit_events (
        id INTEGER PRIMARY KEY,
        thread_id TEXT,
        kind TEXT NOT NULL,
        subject TEXT,
        payload TEXT NOT NULL DEFAULT '{}',
        prev_hash TEXT NOT NULL,
        hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        hash_version INTEGER
      );
    `);
    // PIT #50 迁移：既有库无 hash_version 列 → ALTER 补列（旧行保持 NULL=v1
    // 编码语义，绝不重写旧行；新列只对新行生效）。
    const cols = this.db.pragma('table_info(audit_events)') as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'hash_version')) {
      this.db.exec('ALTER TABLE audit_events ADD COLUMN hash_version INTEGER');
    }
  }

  /** 追加一条审计事件并落在链上（显式单事务：取尾哈希 + INSERT——批5-02 W1
   * 同事务纪律成文；better-sqlite3 transaction 同步执行，绝不半条落链）。 */
  append(input: { threadId?: string; kind: string; subject?: string; payload?: unknown }): AuditAppendResult {
    const kind = input.kind;
    const subject = input.subject ?? null;
    const threadId = input.threadId ?? null;
    const payloadJson = JSON.stringify(input.payload ?? {});
    const createdAt = Date.now();
    const tx = this.db.transaction((): AuditAppendResult => {
      const tail = this.db.prepare('SELECT hash FROM audit_events ORDER BY id DESC LIMIT 1').get() as
        | { hash: string }
        | undefined;
      const prevHash = tail?.hash ?? GENESIS;
      // PIT #50：新增行一律 v2 单射编码（迁移起点=第一条 v2 行，prev_hash 锚
      // 在末条既有行上=链无缝续写；旧行永不重写）。
      const hash = chainHashV2(prevHash, kind, subject, createdAt, payloadJson);
      const info = this.db
        .prepare(
          `INSERT INTO audit_events (thread_id, kind, subject, payload, prev_hash, hash, created_at, hash_version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(threadId, kind, subject, payloadJson, prevHash, hash, createdAt, AUDIT_HASH_VERSION_V2);
      return {
        id: Number(info.lastInsertRowid),
        kind,
        subject,
        threadId,
        hash,
        prevHash,
        createdAt,
      };
    });
    return tx();
  }

  list(opts: { threadId?: string; limit?: number } = {}): AuditEntryRow[] {
    const limit = clampLimit(opts.limit);
    const rows = (
      opts.threadId
        ? this.db
            .prepare('SELECT * FROM audit_events WHERE thread_id = ? ORDER BY id DESC LIMIT ?')
            .all(opts.threadId, limit)
        : this.db.prepare('SELECT * FROM audit_events ORDER BY id DESC LIMIT ?').all(limit)
    ) as AuditDbRow[];
    return rows.map(rowToEntry);
  }

  /** PIT #73（RV-26）：只要行数的消费面（诊断包 tableCounts 计数回调）走独立
   * COUNT(*) 查询（与 tasks/clients/cases 各 store count() 同形），不再为取
   * 行数物化整链+逐行重算哈希；verify() 全链重算语义原样保留——显式核验面
   * （GET /verify、exportMirror 先行核验）不削弱。 */
  count(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM audit_events').get() as { n: number }).n);
  }

  /** 全链重算（B3 放行门：审计链篡改检测）。链完好 → {ok:true,count}；
   * 第 n 条 hash 或 prev_hash 断裂 → {ok:false,count,brokenAt:n}（具名到行）。
   * PIT #50：逐行按 hash_version 复算（NULL=v1 管道拼接、2=v2 JSON 数组）——
   * 旧链保持可核验，新旧编码混存一条链（v2 行 prev_hash 锚 v1 行尾）。 */
  verify(): { ok: boolean; count: number; brokenAt?: number } {
    const rows = this.db.prepare('SELECT * FROM audit_events ORDER BY id').all() as AuditDbRow[];
    let prev = GENESIS;
    for (const r of rows) {
      const expect = chainHashFor(r, prev);
      if (r.prev_hash !== prev || r.hash !== expect) {
        return { ok: false, count: rows.length, brokenAt: r.id };
      }
      prev = r.hash;
    }
    return { ok: true, count: rows.length };
  }

  /** 批5-02 W1：markdown 可验证镜像导出（harness export_mirror/verify_rows
   * 口径映射）。verify 先行，断裂 → 抛 AuditChainBrokenError（路由层 503
   * fail-closed 拒导出）；完好 → 逐环渲染 hash 全部输入成分（id/kind/subject/
   * createdAt/payload/prevHash/hash/hashEncoding——镜像必须可独立复算链，
   * PIT #50 起新旧编码混存，逐环标注编码版本）；返回
   * {count, head, markdown}——head 即末环 hash，供调用方外部锚定。镜像只是
   * 可验证副本，永不成为第二真源（harness W25 头注同款）。 */
  exportMirror(): { count: number; head: string; markdown: string } {
    const rows = this.db.prepare('SELECT * FROM audit_events ORDER BY id').all() as AuditDbRow[];
    let prev = GENESIS;
    const lines: string[] = ['# Juscite 审计镜像\n'];
    for (const r of rows) {
      const expect = chainHashFor(r, prev);
      if (r.prev_hash !== prev || r.hash !== expect) {
        throw new AuditChainBrokenError(r.id, rows.length);
      }
      prev = r.hash;
      lines.push(
        `\n## ${r.id}\n`,
        `\nkind: \`${r.kind}\` · subject: \`${r.subject ?? ''}\` · createdAt: \`${r.created_at}\` · hashEncoding: ${r.hash_version === AUDIT_HASH_VERSION_V2 ? 'v2(json-array)' : 'v1(pipe-join)'}\n`,
        `\nprevious: \`${r.prev_hash}\`\n`,
        `\nsha256: \`${r.hash}\`\n`,
        `\n\`\`\`json\n${r.payload}\n\`\`\`\n`,
      );
    }
    return { count: rows.length, head: prev, markdown: lines.join('') };
  }

  close(): void {
    this.db.close();
  }
}

/** v1 链哈希（旧行专用，只读复算；管道拼接对含 `|` 的 kind/subject 非单射
 * =PIT #50 缺陷本体，新写入已停用，编码保留仅为旧链可核验）。 */
function chainHash(prevHash: string, kind: string, subject: string | null, createdAt: number, payloadJson: string): string {
  return createHash('sha256').update(`${prevHash}|${kind}|${subject ?? ''}|${createdAt}|${payloadJson}`, 'utf8').digest('hex');
}

/** v2 链哈希（PIT #50）：JSON 数组封装前像——JSON.stringify 对任意字符串
 * 内容单射（分隔符歧义消失，subject null 与 '' 亦可分），域标签防跨链/跨版
 * 本前像同串。 */
function chainHashV2(prevHash: string, kind: string, subject: string | null, createdAt: number, payloadJson: string): string {
  return createHash('sha256')
    .update(JSON.stringify([V2_PREIMAGE_TAG, prevHash, kind, subject, createdAt, payloadJson]), 'utf8')
    .digest('hex');
}

/** 逐行版本分派（verify/exportMirror 专用）：NULL/非 2 = v1（旧行只读复算），
 * 2 = v2。 */
function chainHashFor(row: AuditDbRow, prevHash: string): string {
  return row.hash_version === AUDIT_HASH_VERSION_V2
    ? chainHashV2(prevHash, row.kind, row.subject, row.created_at, row.payload)
    : chainHash(prevHash, row.kind, row.subject, row.created_at, row.payload);
}

function clampLimit(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 50;
  return Math.min(Math.floor(n), 500);
}

function rowToEntry(r: AuditDbRow): AuditEntryRow {
  let payload: unknown = {};
  try {
    payload = JSON.parse(r.payload);
  } catch {
    payload = { _unparseable: r.payload };
  }
  return {
    id: r.id,
    kind: r.kind,
    subject: r.subject,
    threadId: r.thread_id,
    payload,
    prevHash: r.prev_hash,
    hash: r.hash,
    createdAt: r.created_at,
  };
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface AuditLedgerModuleHandle {
  module: RuntimeModule;
  store: AuditLedgerStore;
}

/** 工厂：宿主装配路径（dataDir 属宿主知识，§5.4.2——模块代码不出现 dataDir
 * 以外的路径常量）。每次装配新建 store（createHttpServer 每实例独立）。 */
export function createAuditLedgerModule(deps: { dbPath: string }): AuditLedgerModuleHandle {
  const store = new AuditLedgerStore(deps.dbPath);

  const module: RuntimeModule = {
    name: AUDIT_MODULE_NAME,
    inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({
        id: 'juscite.audit.ledger.chain',
        title: 'Audit chain (hash-linked ledger)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });
      // POST /entries —— 追加审计事件（外边界防御：kind 必填非空 string）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.audit.ledger/entries',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.kind !== 'string' || !b.kind.trim()) {
            throw new RuntimeApiError('validation_error', 'audit entry needs a non-empty string kind', 400);
          }
          if (b.threadId !== undefined && typeof b.threadId !== 'string') {
            throw new RuntimeApiError('validation_error', 'audit entry threadId must be a string', 400);
          }
          if (b.subject !== undefined && b.subject !== null && typeof b.subject !== 'string') {
            throw new RuntimeApiError('validation_error', 'audit entry subject must be a string', 400);
          }
          return store.append({
            kind: b.kind,
            ...(typeof b.threadId === 'string' ? { threadId: b.threadId } : {}),
            ...(typeof b.subject === 'string' ? { subject: b.subject } : {}),
            ...(b.payload !== undefined ? { payload: b.payload } : {}),
          });
        },
      });
      // GET /entries?threadId=&limit= —— 倒序查询（最新在前）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.audit.ledger/entries',
        handler: (_req, match) => {
          const threadId = match.query.get('threadId') ?? undefined;
          const entries = store.list({
            ...(threadId ? { threadId } : {}),
            ...(match.query.get('limit') !== null ? { limit: Number(match.query.get('limit')) } : {}),
          });
          return { entries, count: entries.length };
        },
      });
      // GET /verify —— 哈希链全量核验（篡改 → {ok:false, brokenAt}）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.audit.ledger/verify',
        handler: () => store.verify(),
      });
      // GET /export —— markdown 可验证镜像 + head 外部锚定（批5-02 W1；
      // verify 断裂 → 503 具名拒导出，篡改保留现场不静默）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.audit.ledger/export',
        handler: () => {
          try {
            const mirror = store.exportMirror();
            return { ok: true, count: mirror.count, head: mirror.head, markdown: mirror.markdown };
          } catch (err) {
            if (err instanceof AuditChainBrokenError) {
              throw new RuntimeApiError('internal_error', `audit_chain_broken at id ${err.brokenAt} of ${err.count} — export refused (preserve the scene, never silently overwrite)`, 503);
            }
            throw err;
          }
        },
      });
    },
  };

  return { module, store };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）：provide（无 inject）→ register → startSync
// ---------------------------------------------------------------------------

/** 宿主装配：core + C2 路由已挂之后调用（I-1 追加）。startSync 失败即抛
 * ModuleHostError——启动失败语义（§2.2 fail loud）。 */
export function mountAuditLedgerModule(
  router: Router,
  deps: { dbPath: string },
): { host: ModuleHost; store: AuditLedgerStore } {
  const services = new ServiceRegistry();
  const handle = createAuditLedgerModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `audit ledger module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, store: handle.store };
}
