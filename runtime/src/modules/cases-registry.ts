/**
 * C3 剩余·甲批 · M01 案件主档 + M02 当事人/阶段/笔记/冲突（ROADMAP 线C 第三批；
 * port-plan-modular-20261117.md §5.3 M01/M02 + §5.7：⚠ **无整仓适配**——
 * legal-cn-cases 是裁判文书案例检索仓、不是律所案件管理（§5.7 尾假适配反例），
 * 判定规则「适配前比对数据对象身份，不是比对名称」。金额/费用口径借
 * lcr/fees.py·money.py 属业主红线仓（2026-11-18），本批零 import、零复刻，
 * 具名待业主圈定后由后续批次评估。
 *
 * M02 形态（port-plan §5.3 M02 原文）：**不单开模块**——是 cases 的子资源
 * 路由（parties/stages/notes/conflicts 全在本模块前缀下），四表联动同库事务。
 *
 * 数据面（§5.4.2 第三层）：模块自有 DB <dataDir>/modules/juscite.cases.registry.db
 * 五表（cases/case_parties/case_stage_events/case_notes/conflict_checks）+
 * 模块文件区 <dataDir>/modules/juscite.cases.registry/cases/<caseId>/（四子目录，
 * 建/删案件时同步建删；路径守卫 assertSafeCaseId 对齐原版
 * pathGuard.assertSafeSegment 语义：拒绝 ..、路径分隔符、保留名）。禁写核心库。
 *
 * 客户软引用（§5.3 M03）：case.party 与 case_parties.client_name 存客户名
 * 快照；名册源 = 宿主装配注入 clientNames 回调（juscite.clients.book），
 * 冲突核查（conflicts POST）对「本库 case_party + 名册」做名称比对，命中写
 * conflict_checks。删除保护反向回接见 clients-book.ts 头注。
 *
 * 聚合域（detail，port-plan M01 验收草案「11 域聚合」）：本库 5 域具名返回；
 * tasks/schedule 域经宿主装配注入回调（tasks-board/schedule-board 现无
 * caseId 维度，未注入 = 空 + pending 标注）；evidence/aiArtifacts/redaction
 * 三域属未搬模块（M04/M05/M06 的案例域），固定 [] 并在响应 pendingModules
 * 具名——不冒充已聚合（诚实形态）。
 *
 * 本批不做（具名顺延）：内核依赖通道 cases:autoFill/analyzeImportFolder/
 * recognizeContract（需 M12 桥接评估）与目录导入四通道 importFromFolder/
 * createFromFolder/scanImportFolder/defaultFolder（H 组文件工作区迁移未施工）
 * ——落 B4 后续批次。
 *
 * 契约四件套：name / Config / inject / apply。无行为变体 → 无 Config。
 * 路由 I-1 前缀 /v1/juscite.cases.registry/；GET /cases/search 注册在
 * GET /cases/:id 之前（first-match-wins 字面量优先，probe-host-route-table
 * 遮蔽对扫描同款纪律）。
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const CASES_MODULE_NAME = 'juscite.cases.registry';

const CASE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export interface CaseRow {
  id: string;
  title: string;
  caseNo: string | null;
  party: string | null;
  owner: string | null;
  stage: string;
  summary: string | null;
  strategies: string | null;
  risk: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CasePartyRow {
  id: string;
  caseId: string;
  name: string;
  role: string;
  clientName: string | null;
  createdAt: number;
}

export interface CaseStageRow {
  id: string;
  caseId: string;
  name: string;
  status: 'open' | 'done';
  dueDate: string | null;
  completedAt: number | null;
  createdAt: number;
}

export interface CaseNoteRow {
  id: string;
  caseId: string;
  body: string;
  createdAt: number;
}

export interface ConflictCheckRow {
  id: string;
  queryName: string;
  hitParty: string | null;
  hitCaseId: string | null;
  hitSource: string | null;
  status: 'open' | 'resolved';
  createdAt: number;
  resolvedAt: number | null;
}

export interface CaseDetail {
  case: CaseRow;
  parties: CasePartyRow[];
  stages: CaseStageRow[];
  notes: CaseNoteRow[];
  conflicts: ConflictCheckRow[];
  client: unknown | null;
  tasks: unknown[];
  schedule: unknown[];
  evidence: unknown[];
  aiArtifacts: unknown[];
  redactionSources: unknown[];
  pendingModules: string[];
}

interface CaseDbRow {
  id: string;
  title: string;
  case_no: string | null;
  party: string | null;
  owner: string | null;
  stage: string;
  summary: string | null;
  strategies: string | null;
  risk: string | null;
  created_at: number;
  updated_at: number;
}

/** 路径守卫（原版 pathGuard.assertSafeSegment 语义对齐）：案件 id 用于磁盘目录
 * 名，必须先过此闸才允许任何 join/fs 动作。 */
export function assertSafeCaseId(id: unknown): string {
  if (typeof id !== 'string' || !CASE_ID_RE.test(id)) {
    throw new RuntimeApiError('validation_error', `case id must match ${String(CASE_ID_RE)} (path-guard; got ${JSON.stringify(id)})`, 400);
  }
  return id;
}

/** 案件主档（模块自有 DB 与文件区的唯一写者）。 */
export class CasesRegistryStore {
  private readonly db: Database.Database;
  readonly caseRoot: string | null;

  constructor(dbPath: string, caseRoot?: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS cases (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        case_no TEXT,
        party TEXT,
        owner TEXT,
        stage TEXT NOT NULL DEFAULT 'intake',
        summary TEXT,
        strategies TEXT,
        risk TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS case_parties (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        client_name TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS case_stage_events (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        due_date TEXT,
        completed_at INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS case_notes (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS conflict_checks (
        id TEXT PRIMARY KEY,
        query_name TEXT NOT NULL,
        hit_party TEXT,
        hit_case_id TEXT,
        hit_source TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        created_at INTEGER NOT NULL,
        resolved_at INTEGER
      );
    `);
    this.caseRoot = caseRoot ?? null;
  }

  // ---- 案件 CRUD（cases:list/get/create/update/delete） ----

  create(input: { id?: string; title: string; caseNo?: string; party?: string; owner?: string; stage?: string }): CaseRow {
    const now = Date.now();
    const id = input.id ?? `case_${randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO cases (id, title, case_no, party, owner, stage, summary, strategies, risk, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
      )
      .run(id, input.title, input.caseNo ?? null, input.party ?? null, input.owner ?? null, input.stage ?? 'intake', now, now);
    this.ensureCaseDir(id);
    return this.get(id)!;
  }

  get(id: string): CaseRow | undefined {
    const r = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id) as CaseDbRow | undefined;
    return r ? rowToCase(r) : undefined;
  }

  list(opts: { limit?: number } = {}): CaseRow[] {
    const limit = clampLimit(opts.limit, 200);
    const rows = this.db.prepare('SELECT * FROM cases ORDER BY created_at DESC, id LIMIT ?').all(limit) as CaseDbRow[];
    return rows.map(rowToCase);
  }

  /** cases:search：title/case_no/party 子串匹配（LIKE 转义 % _）。 */
  search(query: string, opts: { limit?: number } = {}): CaseRow[] {
    const limit = clampLimit(opts.limit, 200);
    const like = `%${query.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const rows = this.db
      .prepare(
        `SELECT * FROM cases
         WHERE title LIKE ? ESCAPE '\\' OR case_no LIKE ? ESCAPE '\\' OR party LIKE ? ESCAPE '\\'
         ORDER BY updated_at DESC, id LIMIT ?`,
      )
      .all(like, like, like, limit) as CaseDbRow[];
    return rows.map(rowToCase);
  }

  update(id: string, patch: { title?: string; caseNo?: string | null; party?: string | null; owner?: string | null; stage?: string }): CaseRow | undefined {
    const cur = this.get(id);
    if (!cur) return undefined;
    this.db
      .prepare('UPDATE cases SET title = ?, case_no = ?, party = ?, owner = ?, stage = ?, updated_at = ? WHERE id = ?')
      .run(
        patch.title ?? cur.title,
        patch.caseNo !== undefined ? patch.caseNo : cur.caseNo,
        patch.party !== undefined ? patch.party : cur.party,
        patch.owner !== undefined ? patch.owner : cur.owner,
        patch.stage ?? cur.stage,
        Date.now(),
        id,
      );
    return this.get(id);
  }

  /** 删除案件 + 联动删子表 + 删案件文件区（路径守卫先行）。 */
  remove(id: string): boolean {
    const cur = this.get(id);
    if (!cur) return false;
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM cases WHERE id = ?').run(id);
      this.db.prepare('DELETE FROM case_parties WHERE case_id = ?').run(id);
      this.db.prepare('DELETE FROM case_stage_events WHERE case_id = ?').run(id);
      this.db.prepare('DELETE FROM case_notes WHERE case_id = ?').run(id);
      this.db.prepare('DELETE FROM conflict_checks WHERE hit_case_id = ?').run(id);
    });
    tx();
    this.removeCaseDir(id);
    return true;
  }

  /** cases:setSummary / setStrategies / setRisk（PATCH summary/strategies/risk）。 */
  setField(id: string, field: 'summary' | 'strategies' | 'risk', value: string): CaseRow | undefined {
    const cur = this.get(id);
    if (!cur) return undefined;
    this.db.prepare(`UPDATE cases SET ${field} = ?, updated_at = ? WHERE id = ?`).run(value, Date.now(), id);
    return this.get(id);
  }

  count(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM cases').get() as { n: number }).n);
  }

  /** 客户名软引用：party 或任一 case_party.client_name 命中该名的案件 id。 */
  caseRefsByClientName(clientName: string): string[] {
    const rows = this.db
      .prepare(`SELECT DISTINCT c.id FROM cases c
                LEFT JOIN case_parties p ON p.case_id = c.id
                WHERE c.party = ? OR p.client_name = ?`)
      .all(clientName, clientName) as { id: string }[];
    return rows.map((r) => r.id);
  }

  // ---- M02 当事人（parties:add/remove/list；add 联动 conflict 记录） ----

  addParty(input: { caseId: string; name: string; role: string; clientName?: string }): CasePartyRow {
    const now = Date.now();
    const id = `party_${randomUUID()}`;
    this.db
      .prepare('INSERT INTO case_parties (id, case_id, name, role, client_name, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, input.caseId, input.name, input.role, input.clientName ?? null, now);
    return this.getParty(id)!;
  }

  getParty(id: string): CasePartyRow | undefined {
    const r = this.db.prepare('SELECT * FROM case_parties WHERE id = ?').get(id) as PartyDbRow | undefined;
    return r ? rowToParty(r) : undefined;
  }

  listParties(caseId: string): CasePartyRow[] {
    const rows = this.db.prepare('SELECT * FROM case_parties WHERE case_id = ? ORDER BY created_at ASC, id').all(caseId) as PartyDbRow[];
    return rows.map(rowToParty);
  }

  removeParty(caseId: string, partyId: string): boolean {
    const cur = this.getParty(partyId);
    if (!cur || cur.caseId !== caseId) return false;
    this.db.prepare('DELETE FROM case_parties WHERE id = ?').run(partyId);
    return true;
  }

  // ---- M02 阶段（stage:add/complete/setDate） ----

  addStage(input: { caseId: string; name: string; dueDate?: string }): CaseStageRow {
    const now = Date.now();
    const id = `stage_${randomUUID()}`;
    this.db
      .prepare('INSERT INTO case_stage_events (id, case_id, name, status, due_date, completed_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)')
      .run(id, input.caseId, input.name, 'open', input.dueDate ?? null, now);
    return this.getStage(id)!;
  }

  getStage(id: string): CaseStageRow | undefined {
    const r = this.db.prepare('SELECT * FROM case_stage_events WHERE id = ?').get(id) as StageDbRow | undefined;
    return r ? rowToStage(r) : undefined;
  }

  listStages(caseId: string): CaseStageRow[] {
    const rows = this.db.prepare('SELECT * FROM case_stage_events WHERE case_id = ? ORDER BY created_at ASC, id').all(caseId) as StageDbRow[];
    return rows.map(rowToStage);
  }

  /** stage:complete：单向 open → done（借 harness 单向推进口径，同 tasks-board）。 */
  completeStage(id: string): { stage: CaseStageRow } | { conflict: true } | { notFound: true } {
    const cur = this.getStage(id);
    if (!cur) return { notFound: true };
    if (cur.status === 'done') return { conflict: true };
    this.db.prepare("UPDATE case_stage_events SET status = 'done', completed_at = ? WHERE id = ?").run(Date.now(), id);
    return { stage: this.getStage(id)! };
  }

  setStageDate(id: string, dueDate: string): CaseStageRow | undefined {
    const cur = this.getStage(id);
    if (!cur) return undefined;
    this.db.prepare('UPDATE case_stage_events SET due_date = ? WHERE id = ?').run(dueDate, id);
    return this.getStage(id);
  }

  // ---- M02 笔记（notes:add） ----

  addNote(input: { caseId: string; body: string }): CaseNoteRow {
    const now = Date.now();
    const id = `note_${randomUUID()}`;
    this.db.prepare('INSERT INTO case_notes (id, case_id, body, created_at) VALUES (?, ?, ?, ?)').run(id, input.caseId, input.body, now);
    return { id, caseId: input.caseId, body: input.body, createdAt: now };
  }

  listNotes(caseId: string): CaseNoteRow[] {
    const rows = this.db.prepare('SELECT * FROM case_notes WHERE case_id = ? ORDER BY created_at ASC, id').all(caseId) as { id: string; case_id: string; body: string; created_at: number }[];
    return rows.map((r) => ({ id: r.id, caseId: r.case_id, body: r.body, createdAt: r.created_at }));
  }

  // ---- M02 冲突（conflict:check/resolve；名册源经宿主注入 clientNames） ----

  /** 名称比对：本库 case_party + 宿主注入名册（clientNames）。命中写 conflict_checks。 */
  checkConflict(queryName: string, rosterNames: readonly string[]): ConflictCheckRow {
    const hitParty = this.db
      .prepare('SELECT name, case_id FROM case_parties WHERE name = ? ORDER BY created_at ASC LIMIT 1')
      .get(queryName) as { name: string; case_id: string } | undefined;
    const rosterHit = rosterNames.find((n) => n === queryName) ?? null;
    const id = `conflict_${randomUUID()}`;
    const now = Date.now();
    this.db
      .prepare('INSERT INTO conflict_checks (id, query_name, hit_party, hit_case_id, hit_source, status, created_at, resolved_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)')
      .run(
        id,
        queryName,
        hitParty?.name ?? null,
        hitParty?.case_id ?? null,
        hitParty ? 'case_party' : rosterHit ? 'client_roster' : null,
        'open',
        now,
      );
    return this.getConflict(id)!;
  }

  getConflict(id: string): ConflictCheckRow | undefined {
    const r = this.db.prepare('SELECT * FROM conflict_checks WHERE id = ?').get(id) as ConflictDbRow | undefined;
    return r ? rowToConflict(r) : undefined;
  }

  listConflicts(opts: { status?: string; limit?: number } = {}): ConflictCheckRow[] {
    const limit = clampLimit(opts.limit, 200);
    const rows = (
      opts.status
        ? this.db.prepare('SELECT * FROM conflict_checks WHERE status = ? ORDER BY created_at DESC, id LIMIT ?').all(opts.status, limit)
        : this.db.prepare('SELECT * FROM conflict_checks ORDER BY created_at DESC, id LIMIT ?').all(limit)
    ) as ConflictDbRow[];
    return rows.map(rowToConflict);
  }

  resolveConflict(id: string, status: 'dismissed' | 'confirmed'): ConflictCheckRow | undefined {
    const cur = this.getConflict(id);
    if (!cur) return undefined;
    // resolved 值收敛为 open（未决）/ resolved（已裁决）；裁决理由进 status 原文？
    // 不——status 只承载 open|resolved 两态（借 harness 单向推进口径），
    // dismissed/confirmed 落 resolved_at 语义由审计/调用方记录。
    this.db.prepare("UPDATE conflict_checks SET status = 'resolved', resolved_at = ? WHERE id = ?").run(Date.now(), id);
    return this.getConflict(id);
  }

  listConflictRowsRaw(caseId: string): ConflictCheckRow[] {
    const rows = this.db.prepare('SELECT * FROM conflict_checks WHERE hit_case_id = ? ORDER BY created_at ASC, id').all(caseId) as ConflictDbRow[];
    return rows.map(rowToConflict);
  }

  // ---- detail 聚合（M01 cases:detail） ----

  detail(id: string, hooks: { clientNames?: () => string[]; clientOfCase?: (caseId: string) => unknown; tasksByCase?: (caseId: string) => unknown[]; scheduleByCase?: (caseId: string) => unknown[] }): CaseDetail {
    const c = this.get(id);
    if (!c) throw new RuntimeApiError('not_found', `case not found: ${id}`, 404);
    return {
      case: c,
      parties: this.listParties(id),
      stages: this.listStages(id),
      notes: this.listNotes(id),
      conflicts: this.listConflictRowsRaw(id),
      client: hooks.clientOfCase?.(id) ?? null,
      tasks: hooks.tasksByCase?.(id) ?? [],
      schedule: hooks.scheduleByCase?.(id) ?? [],
      evidence: [],
      aiArtifacts: [],
      redactionSources: [],
      pendingModules: ['juscite.documents(M04)', 'juscite.evidence(M05)', 'tasks/schedule caseId 维度', 'ai_artifacts', 'redaction_source'],
    };
  }

  // ---- 案件文件区（§5.1.3 模块文件区口径；路径守卫先行） ----

  private caseDir(id: string): string | null {
    if (!this.caseRoot) return null;
    return join(this.caseRoot, id);
  }

  private ensureCaseDir(id: string): void {
    const dir = this.caseDir(id);
    if (!dir) return;
    for (const sub of ['documents', 'evidence', 'notes', 'outputs']) {
      mkdirSync(join(dir, sub), { recursive: true });
    }
  }

  private removeCaseDir(id: string): void {
    const dir = this.caseDir(id);
    if (!dir || !existsSync(dir)) return;
    rmSync(dir, { recursive: true, force: true });
  }

  close(): void {
    this.db.close();
  }
}

interface PartyDbRow {
  id: string;
  case_id: string;
  name: string;
  role: string;
  client_name: string | null;
  created_at: number;
}
interface StageDbRow {
  id: string;
  case_id: string;
  name: string;
  status: string;
  due_date: string | null;
  completed_at: number | null;
  created_at: number;
}
interface ConflictDbRow {
  id: string;
  query_name: string;
  hit_party: string | null;
  hit_case_id: string | null;
  hit_source: string | null;
  status: string;
  created_at: number;
  resolved_at: number | null;
}

function clampLimit(raw: unknown, dflt: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return dflt;
  return Math.min(Math.floor(n), 500);
}

function rowToCase(r: CaseDbRow): CaseRow {
  return {
    id: r.id,
    title: r.title,
    caseNo: r.case_no,
    party: r.party,
    owner: r.owner,
    stage: r.stage,
    summary: r.summary,
    strategies: r.strategies,
    risk: r.risk,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToParty(r: PartyDbRow): CasePartyRow {
  return { id: r.id, caseId: r.case_id, name: r.name, role: r.role, clientName: r.client_name, createdAt: r.created_at };
}

function rowToStage(r: StageDbRow): CaseStageRow {
  return {
    id: r.id,
    caseId: r.case_id,
    name: r.name,
    status: r.status === 'done' ? 'done' : 'open',
    dueDate: r.due_date,
    completedAt: r.completed_at,
    createdAt: r.created_at,
  };
}

function rowToConflict(r: ConflictDbRow): ConflictCheckRow {
  return {
    id: r.id,
    queryName: r.query_name,
    hitParty: r.hit_party,
    hitCaseId: r.hit_case_id,
    hitSource: r.hit_source,
    status: r.status === 'resolved' ? 'resolved' : 'open',
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
  };
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

/** 宿主装配注入的跨模块软引用回调（全部可选；缺省 = 该域 fail-closed 空）。 */
export interface CasesHooks {
  /** 客户名册源（juscite.clients.book store.list）——conflict check 用。 */
  clientNames?: () => string[];
  /** 案件关联客户（cases:detail client 域）。 */
  clientOfCase?: (caseId: string) => unknown;
  /** 案件关联待办（cases:detail tasks 域）。 */
  tasksByCase?: (caseId: string) => unknown[];
  /** 案件关联日程（cases:detail schedule 域）。 */
  scheduleByCase?: (caseId: string) => unknown[];
}

export interface CasesRegistryModuleHandle {
  module: RuntimeModule;
  store: CasesRegistryStore;
}

/** 工厂：deps.dbPath = 模块自有 DB；deps.caseRoot = 案件文件区根（缺省 =
 * dbPath 同目录下 cases/——§5.1.3 模块文件区 <dataDir>/modules/<id>/）。 */
export function createCasesRegistryModule(deps: { dbPath: string; caseRoot?: string; hooks?: CasesHooks }): CasesRegistryModuleHandle {
  const store = new CasesRegistryStore(deps.dbPath, deps.caseRoot);
  const hooks: CasesHooks = deps.hooks ?? {};

  const module: RuntimeModule = {
    name: CASES_MODULE_NAME,
    inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({
        id: 'juscite.cases.registry.main',
        title: 'Case registry (law-firm case files)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });

      // ---- M01 核心 CRUD ----

      // POST /cases —— 建案（title 必填；显式 id 过路径守卫；隐式 id 模块签发）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/cases',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) {
            throw new RuntimeApiError('validation_error', 'case needs a non-empty string title', 400);
          }
          if (b.id !== undefined && b.id !== null) assertSafeCaseId(b.id);
          for (const key of ['caseNo', 'party', 'owner', 'stage'] as const) {
            if (b[key] !== undefined && b[key] !== null && typeof b[key] !== 'string') {
              throw new RuntimeApiError('validation_error', `case ${key} must be a string`, 400);
            }
          }
          return store.create({
            ...(typeof b.id === 'string' ? { id: b.id } : {}),
            title: b.title,
            ...(typeof b.caseNo === 'string' ? { caseNo: b.caseNo } : {}),
            ...(typeof b.party === 'string' ? { party: b.party } : {}),
            ...(typeof b.owner === 'string' ? { owner: b.owner } : {}),
            ...(typeof b.stage === 'string' ? { stage: b.stage } : {}),
          });
        },
      });
      // GET /cases?limit= —— 列表（cases:list）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.cases.registry/cases',
        handler: (_req, match) => {
          const cases = store.list({
            ...(match.query.get('limit') !== null ? { limit: Number(match.query.get('limit')) } : {}),
          });
          return { cases, count: cases.length };
        },
      });
      // GET /cases/search?q= —— 搜索（cases:search）。字面量段路由，必须注册
      // 在 /cases/:id 之前（first-match-wins；probe-host-route-table 遮蔽纪律）。
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.cases.registry/cases/search',
        handler: (_req, match) => {
          const q = match.query.get('q') ?? '';
          if (!q.trim()) throw new RuntimeApiError('validation_error', 'cases search needs a non-empty q', 400);
          const cases = store.search(q, {
            ...(match.query.get('limit') !== null ? { limit: Number(match.query.get('limit')) } : {}),
          });
          return { cases, count: cases.length, q };
        },
      });
      // GET /cases/:id —— 单案（cases:get）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.cases.registry/cases/:id',
        handler: (_req, match) => {
          const c = store.get(assertSafeCaseId(match.params.id));
          if (!c) throw new RuntimeApiError('not_found', `case not found: ${match.params.id}`, 404);
          return c;
        },
      });
      // PATCH /cases/:id —— 改主档（cases:update）
      ctx.routes.register({
        method: 'PATCH',
        path: '/v1/juscite.cases.registry/cases/:id',
        handler: (_req, match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          if (b.title !== undefined && (typeof b.title !== 'string' || !b.title.trim())) {
            throw new RuntimeApiError('validation_error', 'case title must be a non-empty string', 400);
          }
          for (const key of ['caseNo', 'party', 'owner', 'stage'] as const) {
            if (b[key] !== undefined && b[key] !== null && typeof b[key] !== 'string') {
              throw new RuntimeApiError('validation_error', `case ${key} must be a string`, 400);
            }
          }
          const updated = store.update(assertSafeCaseId(match.params.id), {
            ...(typeof b.title === 'string' ? { title: b.title } : {}),
            ...(b.caseNo !== undefined ? { caseNo: b.caseNo === null ? null : String(b.caseNo) } : {}),
            ...(b.party !== undefined ? { party: b.party === null ? null : String(b.party) } : {}),
            ...(b.owner !== undefined ? { owner: b.owner === null ? null : String(b.owner) } : {}),
            ...(typeof b.stage === 'string' ? { stage: b.stage } : {}),
          });
          if (!updated) throw new RuntimeApiError('not_found', `case not found: ${match.params.id}`, 404);
          return updated;
        },
      });
      // DELETE /cases/:id —— 删案 + 子表联动 + 文件区删除（cases:delete）
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.cases.registry/cases/:id',
        handler: (_req, match) => {
          const id = assertSafeCaseId(match.params.id);
          if (!store.remove(id)) throw new RuntimeApiError('not_found', `case not found: ${id}`, 404);
          return { deleted: true, id };
        },
      });
      // GET /cases/:id/detail —— 11 域聚合（cases:detail；未搬域具名 pending）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.cases.registry/cases/:id/detail',
        handler: (_req, match) => store.detail(assertSafeCaseId(match.params.id), hooks),
      });
      // PATCH /cases/:id/summary —— cases:setSummary
      ctx.routes.register({
        method: 'PATCH',
        path: '/v1/juscite.cases.registry/cases/:id/summary',
        handler: (_req, match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b.summary !== 'string') {
            throw new RuntimeApiError('validation_error', 'case summary needs a string summary', 400);
          }
          const updated = store.setField(assertSafeCaseId(match.params.id), 'summary', b.summary);
          if (!updated) throw new RuntimeApiError('not_found', `case not found: ${match.params.id}`, 404);
          return updated;
        },
      });
      // PATCH /cases/:id/strategies —— cases:setStrategies
      ctx.routes.register({
        method: 'PATCH',
        path: '/v1/juscite.cases.registry/cases/:id/strategies',
        handler: (_req, match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b.strategies !== 'string') {
            throw new RuntimeApiError('validation_error', 'case strategies needs a string strategies', 400);
          }
          const updated = store.setField(assertSafeCaseId(match.params.id), 'strategies', b.strategies);
          if (!updated) throw new RuntimeApiError('not_found', `case not found: ${match.params.id}`, 404);
          return updated;
        },
      });
      // PATCH /cases/:id/risk —— cases:setRisk
      ctx.routes.register({
        method: 'PATCH',
        path: '/v1/juscite.cases.registry/cases/:id/risk',
        handler: (_req, match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b.risk !== 'string') {
            throw new RuntimeApiError('validation_error', 'case risk needs a string risk', 400);
          }
          const updated = store.setField(assertSafeCaseId(match.params.id), 'risk', b.risk);
          if (!updated) throw new RuntimeApiError('not_found', `case not found: ${match.params.id}`, 404);
          return updated;
        },
      });

      // ---- M02 当事人 / 阶段 / 笔记 ----

      // POST /cases/:id/parties —— 加当事人（cases:parties:add；四表联动之一）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/cases/:id/parties',
        handler: (_req, match, body) => {
          const caseId = assertSafeCaseId(match.params.id);
          if (!store.get(caseId)) throw new RuntimeApiError('not_found', `case not found: ${caseId}`, 404);
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.name !== 'string' || !b.name.trim()) {
            throw new RuntimeApiError('validation_error', 'party needs a non-empty string name', 400);
          }
          if (b.role !== undefined && (typeof b.role !== 'string' || !b.role.trim())) {
            throw new RuntimeApiError('validation_error', 'party role must be a non-empty string', 400);
          }
          if (b.clientName !== undefined && b.clientName !== null && typeof b.clientName !== 'string') {
            throw new RuntimeApiError('validation_error', 'party clientName must be a string', 400);
          }
          const role = typeof b.role === 'string' && b.role.trim() ? b.role : 'party';
          // M02 验收草案「加当事人自动触发冲突记录」：同名当事人已存在即落
          // conflict_checks（open）——自动冲突记录的模块内最小形态。
          const dup = store.listParties(caseId).find((p) => p.name === b.name);
          const added = store.addParty({
            caseId,
            name: b.name,
            role,
            ...(typeof b.clientName === 'string' ? { clientName: b.clientName } : {}),
          });
          if (dup) store.checkConflict(b.name, hooks.clientNames?.() ?? []);
          return { party: added, duplicateConflictRecorded: Boolean(dup) };
        },
      });
      // GET /cases/:id/parties
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.cases.registry/cases/:id/parties',
        handler: (_req, match) => {
          const caseId = assertSafeCaseId(match.params.id);
          if (!store.get(caseId)) throw new RuntimeApiError('not_found', `case not found: ${caseId}`, 404);
          const parties = store.listParties(caseId);
          return { parties, count: parties.length };
        },
      });
      // DELETE /cases/:id/parties/:partyId —— 移除当事人
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.cases.registry/cases/:id/parties/:partyId',
        handler: (_req, match) => {
          const caseId = assertSafeCaseId(match.params.id);
          if (!store.removeParty(caseId, String(match.params.partyId))) {
            throw new RuntimeApiError('not_found', `party not found in case: ${match.params.partyId}`, 404);
          }
          return { removed: true, id: match.params.partyId, caseId };
        },
      });
      // POST /cases/:id/stages —— 加阶段（cases:stage:add；dueDate 联动日程经
      // 宿主注入 hooks.scheduleByCase 同源的 onStageDue 由装配段接线——本批
      // schedule-board 无 caseId 维度，联动回调缺省不建日程，具名 pending）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/cases/:id/stages',
        handler: (_req, match, body) => {
          const caseId = assertSafeCaseId(match.params.id);
          if (!store.get(caseId)) throw new RuntimeApiError('not_found', `case not found: ${caseId}`, 404);
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.name !== 'string' || !b.name.trim()) {
            throw new RuntimeApiError('validation_error', 'stage needs a non-empty string name', 400);
          }
          if (b.dueDate !== undefined && b.dueDate !== null && typeof b.dueDate !== 'string') {
            throw new RuntimeApiError('validation_error', 'stage dueDate must be a string (ISO date)', 400);
          }
          const stage = store.addStage({
            caseId,
            name: b.name,
            ...(typeof b.dueDate === 'string' ? { dueDate: b.dueDate } : {}),
          });
          return { stage };
        },
      });
      // POST /cases/:id/stages/:stageId/complete —— 阶段完成（单向推进）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/cases/:id/stages/:stageId/complete',
        handler: (_req, match) => {
          const res = store.completeStage(String(match.params.stageId));
          if ('notFound' in res) throw new RuntimeApiError('not_found', `stage not found: ${match.params.stageId}`, 404);
          if ('conflict' in res) throw new RuntimeApiError('conflict', `stage already done: ${match.params.stageId}`, 409);
          return res.stage;
        },
      });
      // PATCH /cases/:id/stages/:stageId/date —— 改阶段期限（cases:stage:setDate）
      ctx.routes.register({
        method: 'PATCH',
        path: '/v1/juscite.cases.registry/cases/:id/stages/:stageId/date',
        handler: (_req, match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b.dueDate !== 'string') {
            throw new RuntimeApiError('validation_error', 'stage date needs a string dueDate', 400);
          }
          const stage = store.setStageDate(String(match.params.stageId), b.dueDate);
          if (!stage) throw new RuntimeApiError('not_found', `stage not found: ${match.params.stageId}`, 404);
          return stage;
        },
      });
      // POST /cases/:id/notes —— 工作笔记（cases:notes:add；不进 evidence 表）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/cases/:id/notes',
        handler: (_req, match, body) => {
          const caseId = assertSafeCaseId(match.params.id);
          if (!store.get(caseId)) throw new RuntimeApiError('not_found', `case not found: ${caseId}`, 404);
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.body !== 'string' || !b.body.trim()) {
            throw new RuntimeApiError('validation_error', 'note needs a non-empty string body', 400);
          }
          return store.addNote({ caseId, body: b.body });
        },
      });

      // ---- M02 冲突 ----

      // POST /conflicts —— 冲突核查（cases:conflict:check）：名称对「本库
      // case_party + 宿主注入客户名册」比对，命中与否都落 conflict_checks 台账
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/conflicts',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.queryName !== 'string' || !b.queryName.trim()) {
            throw new RuntimeApiError('validation_error', 'conflict check needs a non-empty string queryName', 400);
          }
          const row = store.checkConflict(b.queryName, hooks.clientNames?.() ?? []);
          return { check: row, hit: row.hitParty !== null || row.hitSource !== null };
        },
      });
      // GET /conflicts?status=&limit= —— 冲突台账
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.cases.registry/conflicts',
        handler: (_req, match) => {
          const status = match.query.get('status') ?? undefined;
          if (status && status !== 'open' && status !== 'resolved') {
            throw new RuntimeApiError('validation_error', "conflict status filter must be 'open' | 'resolved'", 400);
          }
          const checks = store.listConflicts({
            ...(status ? { status } : {}),
            ...(match.query.get('limit') !== null ? { limit: Number(match.query.get('limit')) } : {}),
          });
          return { checks, count: checks.length };
        },
      });
      // POST /conflicts/:id/resolve —— 裁决（cases:conflict:resolve；单向推进）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/conflicts/:id/resolve',
        handler: (_req, match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          if (b.outcome !== undefined && b.outcome !== 'dismissed' && b.outcome !== 'confirmed') {
            throw new RuntimeApiError('validation_error', "conflict resolve outcome must be 'dismissed' | 'confirmed'", 400);
          }
          const row = store.resolveConflict(String(match.params.id), typeof b.outcome === 'string' ? (b.outcome as 'dismissed' | 'confirmed') : 'confirmed');
          if (!row) throw new RuntimeApiError('not_found', `conflict check not found: ${match.params.id}`, 404);
          return row;
        },
      });
    },
  };

  return { module, store };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：clients 之后调用（I-1 追加）。失败即抛。 */
export function mountCasesRegistryModule(
  router: Router,
  deps: { dbPath: string; caseRoot?: string; hooks?: CasesHooks },
): { host: ModuleHost; store: CasesRegistryStore } {
  const services = new ServiceRegistry();
  const handle = createCasesRegistryModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `cases registry module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, store: handle.store };
}
