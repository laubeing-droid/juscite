/**
 * C3 剩余·乙批 · M05 证据与文件工作区（port-plan §5.3 M05：9 通道 = ◐7/❌2/➖1；
 * 数据落点 evidence.db 两表 + 工作区副本目录）。
 *
 * 通道映射（§3.2 M05 #53-61 → 本模块 7 条路由）：
 *   files:list        → GET  /evidence?caseId=
 *   files:upload      → POST /evidence（dialog/BrowserWindow 原语具名不实现——
 *                      runtime 侧取 from-path 语义：给定源路径复制原件副本；
 *                      文件框属 host.file-dialog capability，B2 落点）
 *   files:delete      → DELETE /evidence/:id（记录 + 副本磁盘删除）
 *   files:extract     → POST /evidence/:id/extract（.txt/.md 直读；其余扩展具名
 *                      not_implemented——解析引擎属 G1–G3 Python 流水线，裁定
 *                      C-4 保留不替换，本模块不重写解析）
 *   files:text        → POST /evidence/:id/text（全文登记 + sidecar 语义 =
 *                      evidence_text 表 + FTS）
 *   files:searchText  → GET  /evidence/search?q=（evidence_text_fts）
 *   evidence:tag      → POST /evidence/:id/tag
 *   （files:open / files:imageData ➖ 桌面原语，port-plan 四态即 ➖，不落 runtime）
 *
 * 数据边界（§5.3 M05）：模块自有 DB <dataDir>/modules/juscite.evidence.board.db
 * （evidence + evidence_text + FTS 虚表）；原件副本只落
 * <dataDir>/modules/juscite.evidence.board/cases/<caseId>/evidence/，
 * 绝不跨出该根（caseId/文件名走 safe-segment 校验，原版
 * pathGuard.assertSafeSegment 同语义）。redaction_source 不在本模块
 * （opencode 版 31 表 schema 不整体移植；M06 引擎侧句柄制无源台账，stale
 * 联动不适用，具名记录于 port-plan 回写）。
 *
 * 审计：登记/删除/标记经宿主装配 auditAppend 回调落 M19 哈希链（跨模块审计
 * 只走 host 装配注入，模块不 import 模块，§5.4.2）。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.evidence.board/。
 */
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const EVIDENCE_MODULE_NAME = 'juscite.evidence.board';

/** extract 直读扩展（utf8 文本族）；其余扩展 = 解析引擎域（G1–G3），具名不重写。 */
export const EVIDENCE_TEXT_EXTENSIONS = ['.txt', '.md', '.markdown'] as const;

/** 单条全文上限（字符；防失控载荷，外边界防御）。 */
export const EVIDENCE_MAX_TEXT_CHARS = 5_000_000;

export interface EvidenceRow {
  id: string;
  caseId: string;
  name: string;
  /** 工作区副本文件名（safe segment；盘上路径 = caseRoot/cases/<caseId>/evidence/<file>）。 */
  fileName: string;
  /** 登记时的源路径（凭据性记录，不参与运行时读取）。 */
  sourcePath: string | null;
  tag: string | null;
  size: number;
  hasText: boolean;
  createdAt: number;
  updatedAt: number;
}

interface EvidenceDbRow {
  id: string;
  case_id: string;
  name: string;
  file_name: string;
  source_path: string | null;
  tag: string | null;
  size: number;
  created_at: number;
  updated_at: number;
}

/** 审计回调（M19 哈希链；宿主装配注入，缺省 = 不落审计的独立运行态）。 */
export type EvidenceAuditAppend = (input: { threadId?: string; kind: string; subject?: string; payload?: unknown }) => unknown;

/** safe segment：原版 pathGuard.assertSafeSegment 同语义——拒绝空/点/路径分隔符
 * 与控制字符；副本路径永不跨出 caseRoot（目录逃逸拒绝是 M05 验收草案断言）。 */
export function assertSafeSegment(raw: string, what: string): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new RuntimeApiError('validation_error', `${what} must be a non-empty string`, 400);
  }
  if (raw.length > 120 || !/^[A-Za-z0-9\u4e00-\u9fff._-]+$/.test(raw) || raw.startsWith('.') || raw.includes('..')) {
    throw new RuntimeApiError('validation_error', `${what} is not a safe path segment: ${JSON.stringify(raw.slice(0, 40))}`, 400);
  }
  return raw;
}

export class EvidenceStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS evidence (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        name TEXT NOT NULL,
        file_name TEXT NOT NULL,
        source_path TEXT,
        tag TEXT,
        size INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_evidence_case ON evidence(case_id, created_at);
      CREATE TABLE IF NOT EXISTS evidence_text (
        evidence_id TEXT PRIMARY KEY REFERENCES evidence(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  insert(row: EvidenceRow): void {
    this.db
      .prepare(
        `INSERT INTO evidence (id, case_id, name, file_name, source_path, tag, size, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.caseId, row.name, row.fileName, row.sourcePath, row.tag, row.size, row.createdAt, row.updatedAt);
  }

  get(id: string): EvidenceRow | undefined {
    const r = this.db.prepare('SELECT * FROM evidence WHERE id = ?').get(id) as EvidenceDbRow | undefined;
    return r ? this.enrich(rowToEvidence(r)) : undefined;
  }

  listByCase(caseId: string): EvidenceRow[] {
    const rows = this.db
      .prepare('SELECT * FROM evidence WHERE case_id = ? ORDER BY created_at DESC, id')
      .all(caseId) as EvidenceDbRow[];
    return rows.map((r) => this.enrich(rowToEvidence(r)));
  }

  listAll(limit = 200): EvidenceRow[] {
    const rows = this.db
      .prepare('SELECT * FROM evidence ORDER BY created_at DESC, id LIMIT ?')
      .all(clampLimit(limit)) as EvidenceDbRow[];
    return rows.map((r) => this.enrich(rowToEvidence(r)));
  }

  /** 出口统一补 hasText（全文是否已登记）——对外形状单一真源。 */
  private enrich(row: EvidenceRow): EvidenceRow {
    return { ...row, hasText: this.hasText(row.id) };
  }

  setTag(id: string, tag: string | null): EvidenceRow | undefined {
    const cur = this.get(id);
    if (!cur) return undefined;
    this.db.prepare('UPDATE evidence SET tag = ?, updated_at = ? WHERE id = ?').run(tag, Date.now(), id);
    return this.get(id);
  }

  putText(evidenceId: string, text: string): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO evidence_text (evidence_id, text, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(evidence_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`,
      )
      .run(evidenceId, text, now);
    this.db.prepare('UPDATE evidence SET updated_at = ? WHERE id = ?').run(now, evidenceId);
  }

  getText(evidenceId: string): string | undefined {
    const r = this.db.prepare('SELECT text FROM evidence_text WHERE evidence_id = ?').get(evidenceId) as
      | { text: string }
      | undefined;
    return r?.text;
  }

  hasText(evidenceId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM evidence_text WHERE evidence_id = ?').get(evidenceId);
  }

  /** 全文检索（files:searchText）：LIKE 子串匹配（确定性、跨 CJK 可靠——
   * FTS5 unicode61 不切 CJK 词，中文两字词 MATCH 恒空命中，故不建 FTS 表；
   * 证据全文量级 ≤500 行全扫无压力）。命中返回证据行 + 片段。 */
  search(query: string, limit = 50): { evidence: EvidenceRow; snippet: string }[] {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const rows = this.db
      .prepare(`SELECT evidence_id, text FROM evidence_text WHERE text LIKE ? ESCAPE '\\' LIMIT ?`)
      .all(`%${escapeLike(trimmed)}%`, clampLimit(limit)) as { evidence_id: string; text: string }[];
    const out: { evidence: EvidenceRow; snippet: string }[] = [];
    for (const tr of rows) {
      const ev = this.get(tr.evidence_id);
      if (ev) out.push({ evidence: ev, snippet: snippetOf(tr.text, trimmed) });
    }
    return out;
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM evidence_text WHERE evidence_id = ?').run(id);
    this.db.prepare('DELETE FROM evidence WHERE id = ?').run(id);
  }

  count(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM evidence').get() as { n: number }).n);
  }

  close(): void {
    this.db.close();
  }
}

/** LIKE 通配转义（% _ \），配 ESCAPE '\' 子句防查询串注入通配符。 */
function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function snippetOf(text: string, query: string): string {
  const first = query.split(/\s+/).filter(Boolean)[0] ?? '';
  const at = first ? text.indexOf(first) : -1;
  const start = at < 0 ? 0 : Math.max(0, at - 30);
  return `${start > 0 ? '…' : ''}${text.slice(start, start + 100)}${text.length > start + 100 ? '…' : ''}`;
}

function clampLimit(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 200;
  return Math.min(Math.floor(n), 500);
}

function rowToEvidence(r: EvidenceDbRow): EvidenceRow {
  return {
    id: r.id,
    caseId: r.case_id,
    name: r.name,
    fileName: r.file_name,
    sourcePath: r.source_path,
    tag: r.tag,
    size: Number(r.size),
    hasText: false, // enrich() 统一补齐
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface EvidenceModuleHandle {
  module: RuntimeModule;
  store: EvidenceStore;
  /** 工作区根（副本落点 <root>/cases/<caseId>/evidence/）。 */
  caseRoot: string;
  setAuditAppend(fn: EvidenceAuditAppend): void;
}

export function createEvidenceBoardModule(deps: { dbPath: string; caseRoot: string }): EvidenceModuleHandle {
  const store = new EvidenceStore(deps.dbPath);
  let auditAppend: EvidenceAuditAppend | null = null;

  const evidenceDirOf = (caseId: string): string => {
    assertSafeSegment(caseId, 'caseId');
    return join(deps.caseRoot, 'cases', caseId, 'evidence');
  };

  const module: RuntimeModule = {
    name: EVIDENCE_MODULE_NAME,
    inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({
        id: 'juscite.evidence.board.workspace',
        title: 'Evidence workspace (per-case original copies + fulltext)',
        executor: 'runtime',
        scope: 'turn',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });

      // POST /evidence —— 登记证据 + from-path 复制原件副本（files:upload 的
      // runtime 语义；文件框原语具名不实现，host.file-dialog B2 落点）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.evidence.board/evidence',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object') throw new RuntimeApiError('validation_error', 'body must be an object', 400);
          const caseId = assertSafeSegment(String(b.caseId ?? ''), 'caseId');
          const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim() : '';
          if (!name) throw new RuntimeApiError('validation_error', 'evidence needs a non-empty string name', 400);
          if (typeof b.fromPath !== 'string' || !b.fromPath.trim()) {
            throw new RuntimeApiError('validation_error', 'evidence needs a non-empty string fromPath (dialog pick is a shell primitive; runtime takes from-path semantics)', 400);
          }
          const dir = evidenceDirOf(caseId);
          mkdirSync(dir, { recursive: true });
          const src = b.fromPath;
          if (!existsSync(src) || !statSync(src).isFile()) {
            throw new RuntimeApiError('validation_error', `fromPath is not an existing file: ${JSON.stringify(src.slice(-60))}`, 400);
          }
          const ext = extname(name) || extname(src);
          const row: EvidenceRow = {
            id: `ev_${randomUUID()}`,
            caseId,
            name,
            fileName: `${randomUUID()}${ext}`,
            sourcePath: src,
            tag: typeof b.tag === 'string' && b.tag.trim() ? b.tag.trim() : null,
            size: statSync(src).size,
            hasText: false,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          copyFileSync(src, join(dir, row.fileName));
          store.insert(row);
          auditAppend?.({ kind: 'evidence_registered', subject: row.id, payload: { caseId, name: row.name, size: row.size } });
          return row;
        },
      });

      // GET /evidence?caseId= —— 列表（files:list）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.evidence.board/evidence',
        handler: (_req, match) => {
          const caseId = match.query.get('caseId');
          const rows = caseId && caseId.trim() ? store.listByCase(caseId.trim()) : store.listAll();
          return { evidence: rows, count: rows.length };
        },
      });

      // POST /evidence/:id/text —— 全文登记（files:text；evidence_text + FTS）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.evidence.board/evidence/:id/text',
        handler: (_req, match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b.text !== 'string' || !b.text) {
            throw new RuntimeApiError('validation_error', 'evidence text needs a non-empty string text', 400);
          }
          if (b.text.length > EVIDENCE_MAX_TEXT_CHARS) {
            throw new RuntimeApiError('validation_error', `evidence text exceeds ${EVIDENCE_MAX_TEXT_CHARS} chars`, 400);
          }
          const cur = store.get(match.params.id ?? '');
          if (!cur) throw new RuntimeApiError('not_found', `evidence not found: ${match.params.id}`, 404);
          store.putText(cur.id, b.text);
          // sidecar 语义：全文与副本并置落工作区（原版 evidence_text sidecar 同型）
          try {
            writeFileSync(join(evidenceDirOf(cur.caseId), `${cur.fileName}.txt`), b.text, 'utf8');
          } catch {
            /* sidecar 写失败不阻塞全文登记（DB 是真源）；副本目录只读降级场景 */
          }
          return { evidenceId: cur.id, chars: b.text.length, indexed: true };
        },
      });

      // POST /evidence/:id/extract —— 从副本提取文本（files:extract）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.evidence.board/evidence/:id/extract',
        handler: (_req, match) => {
          const cur = store.get(match.params.id ?? '');
          if (!cur) throw new RuntimeApiError('not_found', `evidence not found: ${match.params.id}`, 404);
          const copy = join(evidenceDirOf(cur.caseId), cur.fileName);
          if (!existsSync(copy)) {
            throw new RuntimeApiError('not_found', `evidence copy missing on disk: ${cur.fileName}`, 404);
          }
          const ext = extname(cur.fileName).toLowerCase();
          if (!(EVIDENCE_TEXT_EXTENSIONS as readonly string[]).includes(ext)) {
            // 解析引擎属 G1–G3 Python 流水线（裁定 C-4 保留）；本模块不重写解析
            throw new RuntimeApiError(
              'not_implemented',
              `extraction for ${ext || '(no extension)'} belongs to the G1-G3 python pipeline (kept by ruling C-4); this module only reads plain-text copies (${EVIDENCE_TEXT_EXTENSIONS.join('/')})`,
              501,
            );
          }
          const text = readFileSync(copy, 'utf8');
          store.putText(cur.id, text);
          return { evidenceId: cur.id, chars: text.length, source: 'copy' };
        },
      });

      // GET /evidence/search?q= —— FTS 全文检索（files:searchText）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.evidence.board/evidence/search',
        handler: (_req, match) => {
          const q = match.query.get('q') ?? '';
          const hits = store.search(q);
          return { query: q, hits, count: hits.length };
        },
      });

      // POST /evidence/:id/tag —— 标记（evidence:tag）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.evidence.board/evidence/:id/tag',
        handler: (_req, match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          if (b.tag !== undefined && b.tag !== null && typeof b.tag !== 'string') {
            throw new RuntimeApiError('validation_error', 'tag must be a string', 400);
          }
          const updated = store.setTag(match.params.id ?? '', typeof b.tag === 'string' && b.tag.trim() ? b.tag.trim() : null);
          if (!updated) throw new RuntimeApiError('not_found', `evidence not found: ${match.params.id}`, 404);
          auditAppend?.({ kind: 'evidence_tagged', subject: updated.id, payload: { tag: updated.tag } });
          return updated;
        },
      });

      // DELETE /evidence/:id —— 删记录 + 副本磁盘删除（files:delete）
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.evidence.board/evidence/:id',
        handler: (_req, match) => {
          const cur = store.get(match.params.id ?? '');
          if (!cur) throw new RuntimeApiError('not_found', `evidence not found: ${match.params.id}`, 404);
          store.delete(cur.id);
          const dir = evidenceDirOf(cur.caseId);
          for (const f of [cur.fileName, `${cur.fileName}.txt`]) {
            try {
              rmSync(join(dir, f), { force: true });
            } catch {
              /* 副本缺失按幂等删除处理（DB 是台账真源） */
            }
          }
          auditAppend?.({ kind: 'evidence_deleted', subject: cur.id, payload: { caseId: cur.caseId, name: cur.name } });
          return { deleted: true, id: cur.id };
        },
      });

      // GET /evidence/:id/text —— 全文读取（批3-01 #3① read_case_material 工具
      // 的执行面补件：原 face 只有全文写面（POST /text），读面缺口 = 工具激活
      // 的最后一块；store.getText 既有真源直出，未登记全文 = 具名 404）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.evidence.board/evidence/:id/text',
        handler: (_req, match) => {
          const cur = store.get(match.params.id ?? '');
          if (!cur) throw new RuntimeApiError('not_found', `evidence not found: ${match.params.id}`, 404);
          const text = store.getText(cur.id);
          if (text === undefined) {
            throw new RuntimeApiError('not_found', `evidence has no registered fulltext (POST /text or /extract first): ${cur.id}`, 404);
          }
          return { evidenceId: cur.id, name: cur.name, text };
        },
      });
    },
  };

  return {
    module,
    store,
    caseRoot: deps.caseRoot,
    setAuditAppend(fn: EvidenceAuditAppend): void {
      auditAppend = fn;
    },
  };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：追加序由 http-server 装配段决定（I-1 追加）。失败即抛。 */
export function mountEvidenceBoardModule(
  router: Router,
  deps: { dbPath: string; caseRoot: string },
): { host: ModuleHost; store: EvidenceStore; setAuditAppend(fn: EvidenceAuditAppend): void } {
  const services = new ServiceRegistry();
  const handle = createEvidenceBoardModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `evidence board module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host: host, store: handle.store, setAuditAppend: handle.setAuditAppend };
}
