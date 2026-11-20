/**
 * C3 剩余·乙批 · M04 文书与证据目录（port-plan §5.3 M04：21 通道 = ◐18/❌13，
 * 净 ◐；本模块落 20 条路由，2 条导出通道具名不落）。
 *
 * 通道映射（§3.2 M04 #32-52）：
 *   docs:list            → GET  /documents?caseId=
 *   docs:search          → GET  /documents/search?q=（标题 LIKE + 正文 FTS 合并）
 *   docs:create          → POST /documents（+ 正文镜像 .md）
 *   docs:rename          → PATCH /documents/:id（标题改名；镜像按 docId 不动）
 *   docs:getContent      → GET  /documents/:id（含 content）
 *   docs:updateContent   → POST /documents/:id/content（+ 镜像同步；净化面
 *                        sanitizeHtml 属壳既有调用链，runtime 侧存原文不重写净化）
 *   docs:delete          → DELETE /documents/:id（软删 trash，镜像保留）
 *   docs:trash:list      → GET  /documents/trash
 *   docs:restore         → POST /documents/:id/restore
 *   docs:purge           → POST /documents/:id/purge（版本 + AI 轮次 + 镜像一并删）
 *   docs:versions:*      → GET/POST /documents/:id/versions +
 *                        POST /documents/:id/versions/:versionId/rollback
 *   docs:ai:*            → GET/POST /documents/:id/ai-turns +
 *                        POST /documents/:id/ai-turns/:turnId/apply +
 *                        DELETE /documents/:id/ai-turns/:turnId
 *   evidenceCatalog:*    → GET/POST /evidence-catalogs + GET /evidence-catalogs/:id
 *                        （save = 版本化追加，catalog 版本号自增）
 *   （docs:export / evidenceCatalog:export 具名不落 runtime：两者在 port-plan
 *   四态为 ✅/壳原语——docs:export 已等价存在于壳（dialog.showSaveDialog +
 *   validateExportOutPath），导出原语归 host.file-dialog capability（B2 落点）；
 *   runtime 侧重复建设即导出双写，违反 R3。）
 *
 * 数据边界（§5.3 M04）：模块自有 DB
 * <dataDir>/modules/juscite.documents.shelf.db（document/document_version/
 * doc_ai_turn/evidence_catalog + document_fts）；正文镜像
 * <dataDir>/modules/juscite.documents.shelf/documents/<docId>.md——DB 是唯一
 * 真源，镜像为消费侧落盘（rename/delete/purge 同步，缺失按幂等处理）。
 * redaction_source(stale) 联动具名不落：M06 引擎适配为 anonymizer 句柄制，
 * 无源台账表（见 evidence-board.ts 同款注记）；跨模块失效通知属 B7 收口面。
 *
 * 审计：create/updateContent/delete/restore/purge/rollback/ai apply 经宿主装配
 * auditAppend 回调落 M19 哈希链（模块不 import 模块，§5.4.2）。
 *
 * 批5-02（issue #9，2026-11-21）W7 文书交付深检：POST /delivery-check（模块
 * 段尾追加 1 条）——docx 交付前对实际文件七项真检（正文/表格/页眉脚/文本框
 * 逐 part 扫描、批注/修订/隐藏残留/占位符/禁值），经 server/python-subprocess
 * 通道跑本仓自持 CLI runtime/scripts/docx_deep_check.py（口径移植自 legal-
 * harness word_template.py final_document_check，只抄口径零 import）；改名前
 * 后各检一次（staging 检 → rename → delivered 再检，两检 sha256 比对，harness
 * commit_formal 同款——检查 A 交付 B 在此链上不可能）；交付字节落 CAS 存证
 * （批5-02 W2 runtime/store/cas.ts 首个消费方）。检查对象限受管交付根
 * （resolveUnderRoot containment，harness _safe_source 同款；越界 400）。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.documents.shelf/。
 */
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import { defaultPythonLauncher, runPythonCli } from '../server/python-subprocess.js';
import { resolveUnderRoot } from '../server/path-guard.js';
import { CasStore } from '../store/cas.js';

export const DOCUMENTS_MODULE_NAME = 'juscite.documents.shelf';

/** 单篇正文上限（字符；防失控载荷，外边界防御）。 */
export const DOCUMENTS_MAX_CONTENT_CHARS = 5_000_000;

export interface DocumentRow {
  id: string;
  caseId: string | null;
  title: string;
  content: string;
  deletedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface DocumentVersionRow {
  id: string;
  documentId: string;
  version: number;
  title: string;
  content: string;
  createdAt: number;
}

export interface DocAiTurnRow {
  id: string;
  documentId: string;
  output: string;
  appliedAt: number | null;
  createdAt: number;
}

export interface EvidenceCatalogRow {
  id: string;
  caseId: string;
  version: number;
  items: unknown;
  createdAt: number;
}

interface DocumentDbRow {
  id: string;
  case_id: string | null;
  title: string;
  content: string;
  deleted_at: number | null;
  created_at: number;
  updated_at: number;
}

export type DocumentsAuditAppend = (input: { threadId?: string; kind: string; subject?: string; payload?: unknown }) => unknown;

export class DocumentsStore {
  private readonly db: Database.Database;
  /** 正文镜像根（<root>/documents/<docId>.md）。 */
  readonly mirrorRoot: string;

  constructor(dbPath: string, mirrorRoot: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS document (
        id TEXT PRIMARY KEY,
        case_id TEXT,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        deleted_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_document_case ON document(case_id, updated_at);
      CREATE TABLE IF NOT EXISTS document_version (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_document_version_doc ON document_version(document_id, version);
      CREATE TABLE IF NOT EXISTS doc_ai_turn (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE,
        output TEXT NOT NULL,
        applied_at INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_doc_ai_turn_doc ON doc_ai_turn(document_id, created_at);
      CREATE TABLE IF NOT EXISTS evidence_catalog (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        items TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_evidence_catalog_case ON evidence_catalog(case_id, version);
    `);
    this.mirrorRoot = mirrorRoot;
    mkdirSync(mirrorRoot, { recursive: true });
  }

  // ---- document ----

  create(input: { caseId?: string | null; title: string; content?: string }): DocumentRow {
    const now = Date.now();
    const id = `doc_${randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO document (id, case_id, title, content, deleted_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?)`,
      )
      .run(id, input.caseId ?? null, input.title, input.content ?? '', now, now);
    const row = this.get(id)!;
    this.writeMirror(row);
    return row;
  }

  get(id: string, opts: { includeTrashed?: boolean } = {}): DocumentRow | undefined {
    const r = this.db.prepare('SELECT * FROM document WHERE id = ?').get(id) as DocumentDbRow | undefined;
    if (!r) return undefined;
    const row = rowToDocument(r);
    if (row.deletedAt !== null && !opts.includeTrashed) return undefined;
    return row;
  }

  list(opts: { caseId?: string; trashedOnly?: boolean; limit?: number } = {}): DocumentRow[] {
    const limit = clampLimit(opts.limit ?? 200);
    const rows = opts.trashedOnly
      ? (this.db
          .prepare('SELECT * FROM document WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id LIMIT ?')
          .all(limit) as DocumentDbRow[])
      : opts.caseId
        ? (this.db
            .prepare('SELECT * FROM document WHERE deleted_at IS NULL AND case_id = ? ORDER BY updated_at DESC, id LIMIT ?')
            .all(opts.caseId, limit) as DocumentDbRow[])
        : (this.db
            .prepare('SELECT * FROM document WHERE deleted_at IS NULL ORDER BY updated_at DESC, id LIMIT ?')
            .all(limit) as DocumentDbRow[]);
    return rows.map(rowToDocument);
  }

  /** docs:search：标题 LIKE + 正文 LIKE 合并去重（标题命中排前）。FTS5 unicode61
   * 不切 CJK 词，中文正文检索走确定性 LIKE（量级 ≤500 行全扫无压力）。 */
  search(query: string, limit = 50): DocumentRow[] {
    const q = query.trim();
    if (!q) return [];
    const like = `%${escapeLike(q)}%`;
    const out = new Map<string, DocumentRow>();
    for (const r of this.db
      .prepare(`SELECT * FROM document WHERE deleted_at IS NULL AND title LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT ?`)
      .all(like, clampLimit(limit)) as DocumentDbRow[]) {
      const row = rowToDocument(r);
      out.set(row.id, row);
    }
    for (const r of this.db
      .prepare(`SELECT * FROM document WHERE deleted_at IS NULL AND content LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT ?`)
      .all(like, clampLimit(limit)) as DocumentDbRow[]) {
      if (!out.has(r.id)) out.set(r.id, rowToDocument(r));
    }
    return [...out.values()].slice(0, clampLimit(limit));
  }

  rename(id: string, title: string): DocumentRow | undefined {
    const cur = this.get(id);
    if (!cur) return undefined;
    this.db.prepare('UPDATE document SET title = ?, updated_at = ? WHERE id = ?').run(title, Date.now(), id);
    return this.get(id, { includeTrashed: true });
  }

  updateContent(id: string, content: string): DocumentRow | undefined {
    const cur = this.get(id, { includeTrashed: true });
    if (!cur) return undefined;
    this.db.prepare('UPDATE document SET content = ?, updated_at = ? WHERE id = ?').run(content, Date.now(), id);
    const row = this.get(id, { includeTrashed: true })!;
    this.writeMirror(row);
    return row;
  }

  trash(id: string): DocumentRow | undefined {
    const cur = this.get(id);
    if (!cur) return undefined;
    this.db.prepare('UPDATE document SET deleted_at = ?, updated_at = ? WHERE id = ?').run(Date.now(), Date.now(), id);
    return this.get(id, { includeTrashed: true });
  }

  restore(id: string): DocumentRow | undefined {
    const cur = this.get(id, { includeTrashed: true });
    if (!cur || cur.deletedAt === null) return undefined;
    this.db.prepare('UPDATE document SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(Date.now(), id);
    const row = this.get(id, { includeTrashed: true })!;
    this.writeMirror(row);
    return row;
  }

  purge(id: string): { document: DocumentRow; versions: number; aiTurns: number } | undefined {
    const cur = this.get(id, { includeTrashed: true });
    if (!cur) return undefined;
    const versions = Number(
      (this.db.prepare('SELECT COUNT(*) AS n FROM document_version WHERE document_id = ?').get(id) as { n: number }).n,
    );
    const aiTurns = Number(
      (this.db.prepare('SELECT COUNT(*) AS n FROM doc_ai_turn WHERE document_id = ?').get(id) as { n: number }).n,
    );
    this.db.prepare('DELETE FROM document_version WHERE document_id = ?').run(id);
    this.db.prepare('DELETE FROM doc_ai_turn WHERE document_id = ?').run(id);
    this.db.prepare('DELETE FROM document WHERE id = ?').run(id);
    this.removeMirror(id);
    return { document: cur, versions, aiTurns };
  }

  // ---- versions ----

  saveVersion(documentId: string): DocumentVersionRow | undefined {
    const cur = this.get(documentId, { includeTrashed: true });
    if (!cur) return undefined;
    const nextVersion =
      Number(
        (
          this.db
            .prepare('SELECT MAX(version) AS v FROM document_version WHERE document_id = ?')
            .get(documentId) as { v: number | null }
        ).v ?? 0,
      ) + 1;
    const row: DocumentVersionRow = {
      id: `docver_${randomUUID()}`,
      documentId,
      version: nextVersion,
      title: cur.title,
      content: cur.content,
      createdAt: Date.now(),
    };
    this.db
      .prepare('INSERT INTO document_version (id, document_id, version, title, content, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(row.id, row.documentId, row.version, row.title, row.content, row.createdAt);
    return row;
  }

  listVersions(documentId: string): DocumentVersionRow[] {
    const rows = this.db
      .prepare('SELECT * FROM document_version WHERE document_id = ? ORDER BY version DESC, created_at DESC')
      .all(documentId) as {
      id: string;
      document_id: string;
      version: number;
      title: string;
      content: string;
      created_at: number;
    }[];
    return rows.map((r) => ({
      id: r.id,
      documentId: r.document_id,
      version: r.version,
      title: r.title,
      content: r.content,
      createdAt: r.created_at,
    }));
  }

  /** rollback：把指定版本内容写回正文（不删版本链；回滚本身也是一次可版本化状态）。 */
  rollbackVersion(documentId: string, versionRowId: string): DocumentRow | undefined {
    const target = this.db
      .prepare('SELECT * FROM document_version WHERE id = ? AND document_id = ?')
      .get(versionRowId, documentId) as { id: string; content: string } | undefined;
    if (!target) return undefined;
    return this.updateContent(documentId, target.content);
  }

  // ---- doc_ai_turn ----

  putAiTurn(documentId: string, output: string): DocAiTurnRow | undefined {
    const cur = this.get(documentId, { includeTrashed: true });
    if (!cur) return undefined;
    const row: DocAiTurnRow = {
      id: `docai_${randomUUID()}`,
      documentId,
      output,
      appliedAt: null,
      createdAt: Date.now(),
    };
    this.db
      .prepare('INSERT INTO doc_ai_turn (id, document_id, output, applied_at, created_at) VALUES (?, ?, ?, NULL, ?)')
      .run(row.id, row.documentId, row.output, row.createdAt);
    return row;
  }

  listAiTurns(documentId: string): DocAiTurnRow[] {
    const rows = this.db
      .prepare('SELECT * FROM doc_ai_turn WHERE document_id = ? ORDER BY created_at DESC, id')
      .all(documentId) as { id: string; document_id: string; output: string; applied_at: number | null; created_at: number }[];
    return rows.map((r) => ({
      id: r.id,
      documentId: r.document_id,
      output: r.output,
      appliedAt: r.applied_at,
      createdAt: r.created_at,
    }));
  }

  /** apply：AI 产出并入正文（append 语义，原版 docs:ai:apply 同款「插入文档」）。 */
  applyAiTurn(documentId: string, turnId: string): { document: DocumentRow; turn: DocAiTurnRow } | undefined {
    const turn = this.db
      .prepare('SELECT * FROM doc_ai_turn WHERE id = ? AND document_id = ?')
      .get(turnId, documentId) as { id: string; output: string; applied_at: number | null } | undefined;
    if (!turn) return undefined;
    const cur = this.get(documentId, { includeTrashed: true });
    if (!cur) return undefined;
    const merged = cur.content ? `${cur.content}\n\n${turn.output}` : turn.output;
    const updated = this.updateContent(documentId, merged)!;
    this.db.prepare('UPDATE doc_ai_turn SET applied_at = ? WHERE id = ?').run(Date.now(), turnId);
    return {
      document: updated,
      turn: { id: turn.id, documentId, output: turn.output, appliedAt: Date.now(), createdAt: 0 },
    };
  }

  clearAiTurn(documentId: string, turnId: string): boolean {
    const info = this.db.prepare('DELETE FROM doc_ai_turn WHERE id = ? AND document_id = ?').run(turnId, documentId);
    return Number(info.changes) > 0;
  }

  // ---- evidence_catalog ----

  saveCatalog(caseId: string, items: unknown): EvidenceCatalogRow {
    const prevVersion =
      Number(
        (
          this.db
            .prepare('SELECT MAX(version) AS v FROM evidence_catalog WHERE case_id = ?')
            .get(caseId) as { v: number | null }
        ).v ?? 0,
      ) + 1;
    const row: EvidenceCatalogRow = {
      id: `evcat_${randomUUID()}`,
      caseId,
      version: prevVersion,
      items,
      createdAt: Date.now(),
    };
    this.db
      .prepare('INSERT INTO evidence_catalog (id, case_id, version, items, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(row.id, row.caseId, row.version, JSON.stringify(row.items ?? []), row.createdAt);
    return row;
  }

  listCatalogs(caseId: string): EvidenceCatalogRow[] {
    const rows = this.db
      .prepare('SELECT * FROM evidence_catalog WHERE case_id = ? ORDER BY version DESC, created_at DESC')
      .all(caseId) as { id: string; case_id: string; version: number; items: string; created_at: number }[];
    return rows.map((r) => ({ id: r.id, caseId: r.case_id, version: r.version, items: JSON.parse(r.items), createdAt: r.created_at }));
  }

  getCatalog(id: string): EvidenceCatalogRow | undefined {
    const r = this.db.prepare('SELECT * FROM evidence_catalog WHERE id = ?').get(id) as
      | { id: string; case_id: string; version: number; items: string; created_at: number }
      | undefined;
    return r ? { id: r.id, caseId: r.case_id, version: r.version, items: JSON.parse(r.items), createdAt: r.created_at } : undefined;
  }

  count(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM document').get() as { n: number }).n);
  }

  // ---- mirror（消费侧落盘；DB 是唯一真源，镜像缺失不阻塞读） ----

  writeMirror(row: DocumentRow): void {
    try {
      writeFileSync(join(this.mirrorRoot, `${row.id}.md`), row.content, 'utf8');
    } catch {
      /* 镜像写失败不阻塞 DB 真源（只读降级场景） */
    }
  }

  removeMirror(docId: string): void {
    try {
      rmSync(join(this.mirrorRoot, `${docId}.md`), { force: true });
    } catch {
      /* 幂等 */
    }
  }

  close(): void {
    this.db.close();
  }
}

/** LIKE 通配转义（% _ \），配 ESCAPE '\' 子句防查询串注入通配符。 */
function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function clampLimit(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 200;
  return Math.min(Math.floor(n), 500);
}

function rowToDocument(r: DocumentDbRow): DocumentRow {
  return {
    id: r.id,
    caseId: r.case_id,
    title: r.title,
    content: r.content,
    deletedAt: r.deleted_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** 列表面摘要：正文不出面（getContent 单独取），只回长度。 */
function summarizeDocument(d: DocumentRow): Omit<DocumentRow, 'content'> & { contentChars: number } {
  const { content, ...rest } = d;
  return { ...rest, contentChars: content.length };
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface DocumentsModuleHandle {
  module: RuntimeModule;
  store: DocumentsStore;
  setAuditAppend(fn: DocumentsAuditAppend): void;
}

export interface DocumentsShelfDeps {
  dbPath: string;
  mirrorRoot: string;
  /** 批5-02 W7：docx 深检通道（缺省 = 平台缺省启动器，装配层可覆盖）。 */
  pythonLauncher?: string;
  /** 深检 CLI 路径（缺省 = 本模块编译产物相对 runtime/scripts/ 推导——
   * dist/modules/documents-shelf.js → ../../scripts/docx_deep_check.py；
   * 探针临时构建树同构推导亦落真源）。 */
  deepCheckScript?: string;
  /** CAS 存证根（缺省 = <mirrorRoot>/../cas）。 */
  casRoot?: string;
  /** 受管交付根（深检对象 containment 根；缺省 = <mirrorRoot>/../deliveries）。 */
  deliveryRoot?: string;
}

export function createDocumentsShelfModule(deps: DocumentsShelfDeps): DocumentsModuleHandle {
  const store = new DocumentsStore(deps.dbPath, deps.mirrorRoot);
  let auditAppend: DocumentsAuditAppend | null = null;

  // 批5-02 W7 深检装配（缺省推导：脚本随模块源树；交付根/CAS 根挂模块域内）。
  const pythonLauncher = deps.pythonLauncher ?? defaultPythonLauncher();
  const deepCheckScript =
    deps.deepCheckScript ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'docx_deep_check.py');
  const deliveryRoot = deps.deliveryRoot ?? join(deps.mirrorRoot, '..', 'deliveries');
  const casStore = new CasStore(deps.casRoot ?? join(deps.mirrorRoot, '..', 'cas'));

  const module: RuntimeModule = {
    name: DOCUMENTS_MODULE_NAME,
    inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({
        id: 'juscite.documents.shelf.library',
        title: 'Document library (documents, versions, ai-turns, evidence catalogs)',
        executor: 'runtime',
        scope: 'turn',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });

      const requireDoc = (id: string): DocumentRow => {
        const cur = store.get(id);
        if (!cur) throw new RuntimeApiError('not_found', `document not found: ${id}`, 404);
        return cur;
      };

      // POST /documents —— docs:create
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.documents.shelf/documents',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) {
            throw new RuntimeApiError('validation_error', 'document needs a non-empty string title', 400);
          }
          if (b.content !== undefined && typeof b.content !== 'string') {
            throw new RuntimeApiError('validation_error', 'document content must be a string', 400);
          }
          if (typeof b.content === 'string' && b.content.length > DOCUMENTS_MAX_CONTENT_CHARS) {
            throw new RuntimeApiError('validation_error', `document content exceeds ${DOCUMENTS_MAX_CONTENT_CHARS} chars`, 400);
          }
          const row = store.create({
            caseId: typeof b.caseId === 'string' && b.caseId.trim() ? b.caseId.trim() : null,
            title: b.title.trim(),
            ...(typeof b.content === 'string' ? { content: b.content } : {}),
          });
          auditAppend?.({ kind: 'document_created', subject: row.id, payload: { caseId: row.caseId, title: row.title } });
          return row;
        },
      });

      // GET /documents?caseId= —— docs:list（列表不出正文）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.documents.shelf/documents',
        handler: (_req, match) => {
          const caseId = match.query.get('caseId') ?? undefined;
          const rows = store.list({ ...(caseId && caseId.trim() ? { caseId: caseId.trim() } : {}) });
          return { documents: rows.map(summarizeDocument), count: rows.length };
        },
      });

      // GET /documents/search?q= —— docs:search
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.documents.shelf/documents/search',
        handler: (_req, match) => {
          const q = match.query.get('q') ?? '';
          const rows = store.search(q);
          return { query: q, documents: rows.map(summarizeDocument), count: rows.length };
        },
      });

      // GET /documents/trash —— docs:trash:list（静态段在 :id 之前注册，first-match 不被吞）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.documents.shelf/documents/trash',
        handler: (_req, _match) => {
          const rows = store.list({ trashedOnly: true });
          return { documents: rows.map(summarizeDocument), count: rows.length };
        },
      });

      // GET /documents/:id —— docs:getContent（含正文）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.documents.shelf/documents/:id',
        handler: (_req, match) => requireDoc(match.params.id ?? ''),
      });

      // PATCH /documents/:id —— docs:rename（title 子集）
      ctx.routes.register({
        method: 'PATCH',
        path: '/v1/juscite.documents.shelf/documents/:id',
        handler: (_req, match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          if (typeof b.title !== 'string' || !b.title.trim()) {
            throw new RuntimeApiError('validation_error', 'rename needs a non-empty string title', 400);
          }
          const updated = store.rename(match.params.id ?? '', b.title.trim());
          if (!updated) throw new RuntimeApiError('not_found', `document not found: ${match.params.id}`, 404);
          auditAppend?.({ kind: 'document_renamed', subject: updated.id, payload: { title: updated.title } });
          return updated;
        },
      });

      // POST /documents/:id/content —— docs:updateContent（+镜像同步）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.documents.shelf/documents/:id/content',
        handler: (_req, match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b.content !== 'string') {
            throw new RuntimeApiError('validation_error', 'updateContent needs a string content', 400);
          }
          if (b.content.length > DOCUMENTS_MAX_CONTENT_CHARS) {
            throw new RuntimeApiError('validation_error', `document content exceeds ${DOCUMENTS_MAX_CONTENT_CHARS} chars`, 400);
          }
          const updated = store.updateContent(match.params.id ?? '', b.content);
          if (!updated) throw new RuntimeApiError('not_found', `document not found: ${match.params.id}`, 404);
          auditAppend?.({ kind: 'document_content_updated', subject: updated.id, payload: { chars: b.content.length } });
          return updated;
        },
      });

      // DELETE /documents/:id —— docs:delete（软删）
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.documents.shelf/documents/:id',
        handler: (_req, match) => {
          const trashed = store.trash(match.params.id ?? '');
          if (!trashed) throw new RuntimeApiError('not_found', `document not found: ${match.params.id}`, 404);
          auditAppend?.({ kind: 'document_trashed', subject: trashed.id, payload: { title: trashed.title } });
          return { trashed: true, id: trashed.id, deletedAt: trashed.deletedAt };
        },
      });

      // POST /documents/:id/restore —— docs:restore
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.documents.shelf/documents/:id/restore',
        handler: (_req, match) => {
          const restored = store.restore(match.params.id ?? '');
          if (!restored) throw new RuntimeApiError('not_found', `trashed document not found: ${match.params.id}`, 404);
          auditAppend?.({ kind: 'document_restored', subject: restored.id, payload: {} });
          return restored;
        },
      });

      // POST /documents/:id/purge —— docs:purge（版本 + AI 轮次 + 镜像一并删）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.documents.shelf/documents/:id/purge',
        handler: (_req, match) => {
          const out = store.purge(match.params.id ?? '');
          if (!out) throw new RuntimeApiError('not_found', `document not found: ${match.params.id}`, 404);
          auditAppend?.({
            kind: 'document_purged',
            subject: out.document.id,
            payload: { versionsRemoved: out.versions, aiTurnsRemoved: out.aiTurns },
          });
          return { purged: true, id: out.document.id, versionsRemoved: out.versions, aiTurnsRemoved: out.aiTurns };
        },
      });

      // GET /documents/:id/versions —— docs:versions:list
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.documents.shelf/documents/:id/versions',
        handler: (_req, match) => {
          requireDoc(match.params.id ?? '');
          const rows = store.listVersions(match.params.id ?? '');
          return { versions: rows, count: rows.length };
        },
      });

      // POST /documents/:id/versions —— docs:versions:save（当前正文快照）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.documents.shelf/documents/:id/versions',
        handler: (_req, match) => {
          const row = store.saveVersion(match.params.id ?? '');
          if (!row) throw new RuntimeApiError('not_found', `document not found: ${match.params.id}`, 404);
          return row;
        },
      });

      // POST /documents/:id/versions/:versionId/rollback —— docs:versions:rollback
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.documents.shelf/documents/:id/versions/:versionId/rollback',
        handler: (_req, match) => {
          const updated = store.rollbackVersion(match.params.id ?? '', match.params.versionId ?? '');
          if (!updated) throw new RuntimeApiError('not_found', `version not found for document: ${match.params.id}/${match.params.versionId}`, 404);
          auditAppend?.({ kind: 'document_version_rolled_back', subject: updated.id, payload: { versionId: match.params.versionId } });
          return updated;
        },
      });

      // GET /documents/:id/ai-turns —— docs:ai:list
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.documents.shelf/documents/:id/ai-turns',
        handler: (_req, match) => {
          requireDoc(match.params.id ?? '');
          const rows = store.listAiTurns(match.params.id ?? '');
          return { aiTurns: rows, count: rows.length };
        },
      });

      // POST /documents/:id/ai-turns —— docs:ai:put
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.documents.shelf/documents/:id/ai-turns',
        handler: (_req, match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b.output !== 'string' || !b.output) {
            throw new RuntimeApiError('validation_error', 'doc ai turn needs a non-empty string output', 400);
          }
          const row = store.putAiTurn(match.params.id ?? '', b.output);
          if (!row) throw new RuntimeApiError('not_found', `document not found: ${match.params.id}`, 404);
          return row;
        },
      });

      // POST /documents/:id/ai-turns/:turnId/apply —— docs:ai:apply（并入正文 + 标记）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.documents.shelf/documents/:id/ai-turns/:turnId/apply',
        handler: (_req, match) => {
          const out = store.applyAiTurn(match.params.id ?? '', match.params.turnId ?? '');
          if (!out) throw new RuntimeApiError('not_found', `doc ai turn not found: ${match.params.turnId}`, 404);
          auditAppend?.({ kind: 'document_ai_applied', subject: out.turn.id, payload: { documentId: out.document.id } });
          return out;
        },
      });

      // DELETE /documents/:id/ai-turns/:turnId —— docs:ai:clear
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.documents.shelf/documents/:id/ai-turns/:turnId',
        handler: (_req, match) => {
          const ok = store.clearAiTurn(match.params.id ?? '', match.params.turnId ?? '');
          if (!ok) throw new RuntimeApiError('not_found', `doc ai turn not found: ${match.params.turnId}`, 404);
          return { cleared: true, id: match.params.turnId };
        },
      });

      // POST /evidence-catalogs —— evidenceCatalog:save（版本化追加）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.documents.shelf/evidence-catalogs',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b.caseId !== 'string' || !b.caseId.trim()) {
            throw new RuntimeApiError('validation_error', 'evidence catalog needs a non-empty string caseId', 400);
          }
          if (b.items !== undefined && !Array.isArray(b.items)) {
            throw new RuntimeApiError('validation_error', 'evidence catalog items must be an array', 400);
          }
          const row = store.saveCatalog(b.caseId.trim(), b.items ?? []);
          auditAppend?.({ kind: 'evidence_catalog_saved', subject: row.id, payload: { caseId: row.caseId, version: row.version } });
          return row;
        },
      });

      // GET /evidence-catalogs?caseId= —— evidenceCatalog:list
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.documents.shelf/evidence-catalogs',
        handler: (_req, match) => {
          const caseId = match.query.get('caseId') ?? '';
          if (!caseId.trim()) {
            throw new RuntimeApiError('validation_error', 'evidence catalogs list needs ?caseId=', 400);
          }
          const rows = store.listCatalogs(caseId.trim());
          return { catalogs: rows, count: rows.length };
        },
      });

      // GET /evidence-catalogs/:id —— 单份目录（含 items）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.documents.shelf/evidence-catalogs/:id',
        handler: (_req, match) => {
          const row = store.getCatalog(match.params.id ?? '');
          if (!row) throw new RuntimeApiError('not_found', `evidence catalog not found: ${match.params.id}`, 404);
          return row;
        },
      });

      // ---- 批5-02（issue #9）W7 文书交付深检（模块段尾追加 1 条） ----

      // POST /delivery-check —— docx 交付七项真检（正文/表格/页眉脚/文本框
      // 全 part 扫描 + 批注/修订/隐藏残留/占位符/禁值），改名前后各检一次，
      // 交付字节落 CAS 存证。见本文件头注「批5-02 W7」节。
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.documents.shelf/delivery-check',
        handler: async (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || Array.isArray(b)) {
            throw new RuntimeApiError('validation_error', 'delivery-check needs a JSON object body', 400);
          }
          const ALLOWED = ['allowComments', 'allowRevisions', 'forbiddenValues', 'path', 'targetName'];
          for (const key of Object.keys(b).sort()) {
            if (!ALLOWED.includes(key)) {
              throw new RuntimeApiError('validation_error', `delivery-check fields not closed (unexpected key: ${key})`, 400);
            }
          }
          if (typeof b.path !== 'string' || !b.path.trim()) {
            throw new RuntimeApiError('validation_error', 'delivery-check needs a non-empty string path (relative to the managed delivery root)', 400);
          }
          if (b.targetName !== undefined && (typeof b.targetName !== 'string' || !b.targetName.trim())) {
            throw new RuntimeApiError('validation_error', 'delivery-check targetName must be a non-empty string', 400);
          }
          if (b.forbiddenValues !== undefined && (!Array.isArray(b.forbiddenValues) || b.forbiddenValues.some((v) => typeof v !== 'string' || !v.trim()))) {
            throw new RuntimeApiError('validation_error', 'delivery-check forbiddenValues must be an array of non-empty strings', 400);
          }
          if (b.allowComments !== undefined && typeof b.allowComments !== 'boolean') {
            throw new RuntimeApiError('validation_error', 'delivery-check allowComments must be a boolean', 400);
          }
          if (b.allowRevisions !== undefined && typeof b.allowRevisions !== 'boolean') {
            throw new RuntimeApiError('validation_error', 'delivery-check allowRevisions must be a boolean', 400);
          }
          // 受管根 containment（harness _safe_source 口径）：源与交付目标都锁
          // 在 deliveryRoot 内，词法规范化 + relative 判逃逸，越界具名 400。
          const srcGuard = resolveUnderRoot(deliveryRoot, b.path);
          if (!srcGuard.ok) {
            throw new RuntimeApiError('validation_error', `delivery-check path rejected: ${srcGuard.reason}`, 400);
          }
          const srcPath = srcGuard.abs;
          if (!/\.docx$/i.test(srcPath)) {
            throw new RuntimeApiError('validation_error', 'delivery-check deep scan supports .docx only (txt/pdf faces are named not-built)', 400);
          }
          try {
            if (!statSync(srcPath).isFile()) throw new Error('not a regular file');
          } catch {
            throw new RuntimeApiError('not_found', `delivery-check source not found: ${b.path}`, 404);
          }
          const targetName = typeof b.targetName === 'string' ? b.targetName.trim() : null;
          if (targetName !== null && (/[\\/]/.test(targetName) || targetName === '..' || targetName.startsWith('.') || targetName.includes('\0'))) {
            throw new RuntimeApiError('validation_error', 'delivery-check targetName must be a bare file name (no separators/dotfiles)', 400);
          }

          // 深检一跳：python-subprocess 通道跑自持 CLI（stdin JSON 进/stdout
          // JSON 出）；非 PASS → 422 具名 findings，引擎坏 → 502 具名。
          const runDeepCheck = async (checkPath: string): Promise<Record<string, unknown>> => {
            const result = await runPythonCli({
              launcher: pythonLauncher,
              args: [deepCheckScript],
              stdin: JSON.stringify({
                path: checkPath,
                forbidden_values: Array.isArray(b.forbiddenValues) ? b.forbiddenValues : [],
                allow_comments: b.allowComments === true,
                allow_revisions: b.allowRevisions === true,
              }),
              timeoutMs: 60_000,
            });
            if (result.timedOut || result.aborted) {
              throw new RuntimeApiError('provider_unavailable', 'delivery_check/engine_error: docx deep check timed out or aborted', 503);
            }
            let parsed: Record<string, unknown>;
            try {
              parsed = JSON.parse(result.stdout) as Record<string, unknown>;
            } catch {
              throw new RuntimeApiError('provider_unavailable', `delivery_check/engine_error: deep check CLI returned non-JSON (exit ${result.code}; stderr: ${result.stderrTail.slice(0, 200)})`, 503);
            }
            if (parsed.status !== 'PASS') {
              // 深检失败 = 交付内容不合规（占位符/禁值/批注/修订/隐藏残留等
              // 具名 findings 进 details；错误闭集纪律：validation_error 族）。
              throw new RuntimeApiError('validation_error', `delivery_check/failed: ${String(parsed.error ?? 'unknown deep check failure')}`, 400, { findings: parsed.findings ?? [] });
            }
            return parsed;
          };

          // 交付链（harness commit_formal 映射）：copy → staging → 深检#1 →
          // rename → 深检#2 → 双检 sha256 与 CAS 地址一致才发回执——改名前后
          // 各检一次，检查的就是各自当下那份实际文件。
          const stagingPath = targetName ? join(deliveryRoot, `.${targetName}.${process.pid}.${Date.now()}.staging`) : null;
          try {
            mkdirSync(deliveryRoot, { recursive: true });
            if (stagingPath) copyFileSync(srcPath, stagingPath);
            const firstCheck = await runDeepCheck(stagingPath ?? srcPath);
            if (!stagingPath) {
              // 单检模式：不交付，只对源文件深检一次（CAS 存证照落）。
              const put = casStore.putBytes(readFileSync(srcPath));
              return { status: 'PASS', mode: 'check-only', casRef: put.ref, outputSha256: put.sha256, check: firstCheck };
            }
            const targetPath = join(deliveryRoot, targetName!);
            try {
              statSync(targetPath);
              throw new RuntimeApiError('conflict', `delivery target already exists: ${targetName}`, 409);
            } catch (err) {
              if (err instanceof RuntimeApiError) throw err;
            }
            renameSync(stagingPath, targetPath);
            const deliveredCheck = await runDeepCheck(targetPath);
            const sha1 = String(firstCheck.output_sha256);
            const sha2 = String(deliveredCheck.output_sha256);
            if (sha1 !== sha2) {
              // 保留现场不清理：已交付文件就是事实，具名暴露由调用方处置
              // （harness final_output_hash_changed 同款口径）。
              throw new RuntimeApiError('internal_error', `delivery_check/final_output_hash_changed: staging sha ${sha1} != delivered sha ${sha2} — file mutated mid-delivery`, 500);
            }
            // 交付字节（改名后的 delivered 文件本体）入 CAS 存证。
            const put = casStore.putBytes(readFileSync(targetPath));
            auditAppend?.({
              kind: 'document_delivery_checked',
              subject: targetName!,
              payload: { casRef: put.ref, outputSha256: put.sha256, scannedParts: deliveredCheck.scanned_parts },
            });
            return {
              status: 'PASS',
              mode: 'deliver',
              casRef: put.ref,
              outputSha256: put.sha256,
              firstCheck,
              deliveredCheck,
              deliveredPath: targetPath,
            };
          } finally {
            if (stagingPath) {
              try {
                unlinkSync(stagingPath);
              } catch {
                // staging 已 rename 走 = 正常
              }
            }
          }
        },
      });
    },
  };

  return {
    module,
    store,
    setAuditAppend(fn: DocumentsAuditAppend): void {
      auditAppend = fn;
    },
  };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：追加序由 http-server 装配段决定（I-1 追加）。失败即抛。 */
export function mountDocumentsShelfModule(
  router: Router,
  deps: DocumentsShelfDeps,
): { host: ModuleHost; store: DocumentsStore; setAuditAppend(fn: DocumentsAuditAppend): void } {
  const services = new ServiceRegistry();
  const handle = createDocumentsShelfModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `documents shelf module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, store: handle.store, setAuditAppend: handle.setAuditAppend };
}
