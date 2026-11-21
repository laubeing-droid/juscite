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
 * tasks 域经宿主装配 tasksByCase 回调注入（批6 M10 caseId 维度落地后接线，
 * juscite.tasks.board store.listByCase）；schedule 域仍无 caseId 维度（未注
 * 入 = 空 + pending 标注）；evidence/aiArtifacts/redaction
 * 三域属未搬模块（M04/M05/M06 的案例域），固定 [] 并在响应 pendingModules
 * 具名——不冒充已聚合（诚实形态）。
 *
 * B4 后续（2026-11-19 本批落位 7 通道，port-plan §9.3 B4 后续行消账；
 * 台账编号 = port-plan §3.2 M01 #11-#17）：
 *
 * 批5-02（issue #9，2026-11-21）W5 案件准入 manifest：cases 子资源两条
 *   POST/GET /cases/:id/manifest（模块段尾追加）+ 阶段完成准入门——
 *   complete 请求体可选 materialsManifestRef，声明引用才校验（缺省放行，
 *   harness matter_store.py verify_material_manifest_ref 同款口径；在案+
 *   绑定本案+hash 自密封三态，fail-closed 400 具名）。manifest 逐份申报
 *   {name, sha256, pages, mediaType}，manifest_hash 对 canonical 形态自密封
 *   （事后手改行内 JSON 在读回重算时具名败露）；页记录解析面属 M05 域，
 *   本表只登记申报值不冒充已解析（coverage_complete 判定不做）。口径移植
 *   自 legal-harness providers.py MaterialManifestBuilder.build +
 *   matter_store.py verify_material_manifest_ref（只抄口径零 import）。
 *   对照结论（铁律 5）：主仓既有 import 通道有文件台账但无「准入后绑定」
 *   形态（absorb-harness.md §四 W5 行），DSH 生态/MCP 无现成 manifest 准入
 *   件 → 净新子资源，落 cases-registry 既有模块域（不新立模块）。
 *
 * 目录导入 4 通道（local，原版 electron/docparse/importCase.ts 语义对齐）：
 *   #13 defaultFolder   GET  /import/default-folder —— 原版返回
 *       <documents>/Juscite案件（app.getPath 壳原语，➖ 不属 runtime），
 *       runtime 语义 = 模块案件文件区根 caseRoot（§5.1.3）。
 *   #14 scanImportFolder POST /import/scan —— 只读扫描：PARSEABLE_EXTS 六类
 *       （pdf/doc/docx/xls/xlsx/txt）、20MB/文件、100 文件上限、深度 2、
 *       点文件跳过、重名 _N 展开、不可读目录具名 warning——原版同款口径。
 *   #11 importFromFolder POST /import —— 目录→新案（title=目录名、
 *       stage='导入'）+ 材料复制进案件文件区 evidence/（原版 move=false 同款
 *       复制语义）；空目录 → validation_error(400)（原版 importCaseFromFolder
 *       同款抛错）。
 *   #16 createFromFolder POST /import/create —— 目录→新案（title=目录名、
 *       owner 可选）+ 扫描 skipDirs=四子目录（重进工作区目录不回吞脚手架）+
 *       空目录 → import:null 不抛（原版 importFolderMaterials 空返 void 0 同款
 *       ——与 #11 的空目录行为差异系原版两通道既有差异，照搬不抹平）；落盘
 *       目录固定为模块文件区（原版 resolveNewCaseDir 的 picked 自定义目录属壳
 *       工作区面，随 H 组）。两通道材料导入 = 复制进文件区 + 台账返回，解析
 *       执行面（pdf/docx/xls 抽文）属 M05/M04 文档解析域，import.files
 *       parseStatus 一律 'deferred' 具名不冒充；M05 evidence 表登记不越界
 *       （§5.4.2 模块不 import 模块，登记接线随 M05 装配回调，行内 pending）。
 *   路径闸：resolveImportSource（trim/绝对路径/非盘符根/存在且目录）+
 *   assertSafeCaseId 照旧。
 *
 * 内核 3 通道（kernel，本批 = 数据面 + 路由壳；执行面具名 501 fail-closed
 * not_implemented，不冒充已接桥）：
 *   #12 autoFill            POST /cases/:id/autofill
 *   #15 analyzeImportFolder POST /import/analyze
 *   #17 recognizeContract   POST /recognize-contract（文件框 dialog 属壳侧
 *       host.file-dialog，runtime 走 from-path 语义）
 *   数据面：case_ai_requests 请求台账表（kind/case_id/target_path）+
 *   状态机 pending → bridge_missing（well-formed 请求先持久化再具名失败，
 *   GET /ai-requests 通道可列出 + 台账可查）。执行面具名顺延：原版执行链 =
 *   createCaseRedactionSession 脱敏会话 + extractCaseInfo 内核抽取 + M19/隐私
 *   双审计——脱敏会话属 B5 M07（未脱敏材料不进任何出域通道是工作区安全边界，
 *   非「仅桥未定」），离线闸校验属执行面首步。
 *
 *   **批6 M12 桥接评估（2026-11-19，评估已决：不桥接，具名顺延）**——评估
 *   对象 = 原版内核 `ai-continuations` 面（AiContinuationStore，pristine
 *   main.js:158xxx/ipc.js:162540 附近的磁盘快照库 <userData>/ai-continuations）
 *   与本模块内核 3 通道的桥接。结论与依据：
 *   ① 原版 3 通道执行链（ipc.js cases:autoFill/analyzeImportFolder/
 *      recognizeContract → extractCaseInfo）= 一次性内核抽取
 *      `client.chat(null, …)`，全程不经过 AiContinuationStore——原版本就无
 *      此桥；ai-continuations 只服务 agent:chat/agent:chat:recover 的**会话
 *      形**AI 轮次恢复（chat_message/doc_ai_turn 镜像 + resume 快照）。
 *      「桥接」不是移植而是新架构，无正本可对账。
 *   ② 本仓 M4/M11 已裁定：会话语义唯一落点 = 内核 threads/turns/items
 *      （chats.bridge 拒绝面 + 零 chat_message 新表机检）；runtime 侧再落
 *      ai-continuations 磁盘库 = 会话态第二事实源，R3 双写红线，具名拒绝。
 *   ③ 3 通道执行面真前置 = 脱敏会话回接（M06 句柄制形态 ↔ createCaseRedactionSession
 *      跨模块回接未排批）+ 内核一次性抽取面（OpencodeClient 面向 turn 管线，
 *      sessionless 一次性 chat 属内核接线域 B6）+ 离线闸 + M19/隐私双审计 +
 *      applyCaseAutoFill 回写——五项跨模块链，非低风险，不在残余批半径内。
 *   → 处置：执行面维持 501 not_implemented fail-closed（不半截冒充）；
 *   'running'/'done'/'error' 状态机延伸与 result 列保持已落位未启用；批次
 *   未排，随业主圈定（工具域 B6 / 内核配置域同圈）。
 *
 * 审计联动（原版 case.create/case.importFolder 审计迁移语义）：目录导入两通道
 * 经宿主装配注入 auditAppend 回调落 M19 哈希链（同 airplane-gate 形态；注入
 * 缺省 = 不落链，装配段保证注入）。
 *
 * 契约四件套：name / Config / inject / apply。无行为变体 → 无 Config。
 * 路由 I-1 前缀 /v1/juscite.cases.registry/；GET /cases/search 注册在
 * GET /cases/:id 之前（first-match-wins 字面量优先，probe-host-route-table
 * 遮蔽对扫描同款纪律）；B4 后续 8 条追加在本模块既有 20 条之后（I-1 追加，
 * 路由形状 import/*、recognize-contract、ai-requests 与 /cases/:id 单参段
 * 字面量不同位，无遮蔽对）。
 */
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, rmSync, existsSync, statSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import { basename, dirname, isAbsolute, join, parse as parsePath, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import {
  type ConflictSeverity,
  type NameMatchLevel,
  type PartyRole,
  ROLES,
  SEVERITY_RANK,
  nameMatchLevel,
  reasonOfHit,
  severityOfNameHit,
} from './cases-conflict-model.js';

export const CASES_MODULE_NAME = 'juscite.cases.registry';

const CASE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

// ---- B4 后续：目录导入 4 通道常量（原版 docparse/importCase.ts 口径） ----

/** 案件文件区四子目录（ensureCaseDir 与 createFromFolder 扫描 skipDirs 共用）。 */
const CASE_DIR_SUBDIRS = ['documents', 'evidence', 'notes', 'outputs'] as const;

/** 原版 PARSEABLE_EXTS：可解析文档扩展名白名单。 */
const PARSEABLE_EXTS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'txt'] as const;

/** 原版 MAX_FILES / MAX_FILE_BYTES：扫描上限（超出具名 warning 不抛）。 */
const IMPORT_MAX_FILES = 100;
const IMPORT_MAX_FILE_BYTES = 20 * 1024 * 1024;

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

/** 批7-06 判定核升级：单条命中明细（判定核产出，落 hit_detail JSON）。
 * 旧简版行（hit_detail NULL）如实带 hitDetail:null——不伪造判定明细。 */
export interface ConflictHitDetail {
  /** 命中腿：本库案件当事人 / 宿主注入客户名册（zcode HIT_TYPES 双腿的主仓形态，见该文件头注）。 */
  source: 'case_party' | 'client_roster';
  /** case_party 腿的案件 id；名册腿恒 null（名册行无案件绑定）。 */
  caseId: string | null;
  /** 存档侧命中名。 */
  name: string;
  matchLevel: NameMatchLevel;
  matchedRatio: number;
  severity: ConflictSeverity;
  reason: string;
  /** 存档登记身份：名册恒 CLIENT（客户名册=委托方）；case_party 行 role 落七值闭集内用原值，越域兜底 OTHER。 */
  storedRole: PartyRole;
  /** role 越出闭集时的原文（审计用；闭集内= null）。 */
  roleRaw: string | null;
  /** case_party 行 client_name 快照（如有）。 */
  clientName: string | null;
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
  /** 批7-06 判定核升级：检索角色 + 命中明细列表（按严重度降序，同分保持插入序）；旧简版行 = null。 */
  hitDetail: { queryRole: PartyRole; hits: ConflictHitDetail[] } | null;
}

/** 目录导入单文件回执：parseStatus 恒 'deferred'（解析执行面属 M05/M04 文档
 * 解析域，本模块具名不冒充——见头注）。 */
export interface ImportedFileRow {
  name: string;
  kind: string;
  bytes: number;
  parseStatus: 'deferred';
}

/** 批5-02 W5：准入 manifest 单份材料申报行（闭集四键）。 */
export interface MaterialManifestSource {
  /** 材料名（原文件名；非路径——落盘位置由案件文件区决定）。 */
  name: string;
  /** 材料内容 sha256（64 位小写 hex；内容寻址对账与 CAS 面共用同一形态）。 */
  sha256: string;
  /** 申报页数（正整数；解析面属 M05 域，本表不冒充已解析）。 */
  pages: number;
  /** 媒体类型（如 application/pdf；非空 string）。 */
  mediaType: string;
}

/** 在案 manifest 行（manifest_hash 自密封）。 */
export interface CaseMaterialManifest {
  manifestId: string;
  caseId: string;
  schemaVersion: string;
  sources: MaterialManifestSource[];
  manifestHash: string;
  createdAt: number;
}

const SHA256_RE = /^[0-9a-f]{64}$/;

/** manifest sources 闭字段校验（harness material_input_fields_not_closed /
 * material_source_fields_not_closed 口径映射）：恰四键、逐键类型守卫，越界
 * 400 具名。返回深拷贝（防调用方后续原地改对象污染已入账行）。 */
function validateManifestSources(sources: unknown): MaterialManifestSource[] {
  if (!Array.isArray(sources) || sources.length === 0) {
    throw new RuntimeApiError('validation_error', 'manifest needs a non-empty sources array', 400);
  }
  const out: MaterialManifestSource[] = [];
  for (const raw of sources) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new RuntimeApiError('validation_error', 'manifest source must be an object', 400);
    }
    const keys = Object.keys(raw as Record<string, unknown>).sort();
    if (keys.join(',') !== 'mediaType,name,pages,sha256') {
      throw new RuntimeApiError('validation_error', `manifest source fields not closed (need exactly {name, sha256, pages, mediaType}; got ${keys.join(', ')})`, 400);
    }
    const s = raw as Record<string, unknown>;
    if (typeof s.name !== 'string' || !s.name.trim()) {
      throw new RuntimeApiError('validation_error', 'manifest source name must be a non-empty string', 400);
    }
    if (typeof s.sha256 !== 'string' || !SHA256_RE.test(s.sha256)) {
      throw new RuntimeApiError('validation_error', 'manifest source sha256 must be 64 lowercase hex chars', 400);
    }
    if (typeof s.pages !== 'number' || !Number.isInteger(s.pages) || s.pages <= 0) {
      throw new RuntimeApiError('validation_error', 'manifest source pages must be a positive integer', 400);
    }
    if (typeof s.mediaType !== 'string' || !s.mediaType.trim()) {
      throw new RuntimeApiError('validation_error', 'manifest source mediaType must be a non-empty string', 400);
    }
    out.push({ name: s.name, sha256: s.sha256, pages: s.pages, mediaType: s.mediaType });
  }
  return out;
}

/** canonical JSON（harness command_tx.canonical 口径：键排序、无空白——
 * manifest_hash 自密封的可重算序列化形态）。 */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

/** 内核 3 通道请求台账行（数据面）：执行面接线前 status 只会出现
 * 'pending' → 'bridge_missing'；'running'/'done'/'error' 三态与 result 列为
 * 批6a M12 接桥后的状态机延伸（列与转移已落位，执行面未接 = 永不出现）。 */
export type AiRequestKind = 'autoFill' | 'analyzeImportFolder' | 'recognizeContract';

export interface AiRequestRow {
  id: string;
  kind: AiRequestKind;
  caseId: string | null;
  targetPath: string | null;
  status: 'pending' | 'bridge_missing' | 'running' | 'done' | 'error';
  errorCode: string | null;
  result: unknown;
  createdAt: number;
  updatedAt: number;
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
        resolved_at INTEGER,
        hit_detail TEXT
      );
      CREATE TABLE IF NOT EXISTS case_ai_requests (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        case_id TEXT,
        target_path TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        error_code TEXT,
        result TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS case_material_manifests (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL UNIQUE,
        manifest_json TEXT NOT NULL,
        manifest_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
    // 批7-06 判定核升级：存量库补 hit_detail 列（tasks-board.ts ALTER 守卫先例）；
    // 升级前落账的旧简版行 hit_detail 保持 NULL（读侧如实 hitDetail:null）。
    {
      const cols = this.db.prepare('PRAGMA table_info(conflict_checks)').all() as { name: string }[];
      if (!cols.some((c) => c.name === 'hit_detail')) {
        this.db.exec('ALTER TABLE conflict_checks ADD COLUMN hit_detail TEXT');
      }
    }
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
      this.db.prepare('DELETE FROM case_material_manifests WHERE case_id = ?').run(id);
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

  // ---- 批5-02（issue #9）W5 案件准入 manifest（materials manifest 子资源） ----
  //
  // 口径移植自 legal-harness providers.py MaterialManifestBuilder.build（闭字
  // 段校验+manifest_id = 'materials-'+hash 前缀+manifest_hash 自密封）与
  // matter_store.py verify_material_manifest_ref（引用校验四态具名拒）。只抄
  // 口径零 import。页记录（页码/文本/提取方式/置信度）属 M05 解析域——本表
  // 只登记申报值（pages = 调用方申报页数），解析面缺省 = coverage_complete
  // 判定不做、具名不冒充（absorb-harness W5 落点行同款诚实边界）。

  /** 建立在案 manifest（同案重建 = 原子替换，UNIQUE(case_id) 幂等覆盖）。
   * sources 闭字段校验：{name, sha256, pages, mediaType} 恰四键；sha256 必须
   * 64 位小写 hex；pages 正整数；name/mediaType 非空。manifest_hash 对
   * canonical(manifest 无 hash 形态) 自密封——任何事后手改行内 JSON 都会在
   * getManifest/verifyManifestRef 重算比对时具名败露。 */
  setManifest(caseId: string, sources: MaterialManifestSource[]): CaseMaterialManifest {
    const validated = validateManifestSources(sources);
    const seed = {
      schemaVersion: '1.0' as const,
      caseId,
      sources: [...validated].sort(
        (a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : a.name < b.name ? -1 : 1),
      ),
    };
    const manifestId = `materials-${createHash('sha256').update(canonicalJson(seed), 'utf8').digest('hex').slice(0, 24)}`;
    const withoutHash = { manifestId, ...seed };
    const manifestHash = createHash('sha256').update(canonicalJson(withoutHash), 'utf8').digest('hex');
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO case_material_manifests (id, case_id, manifest_json, manifest_hash, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(case_id) DO UPDATE SET
           id = excluded.id, manifest_json = excluded.manifest_json,
           manifest_hash = excluded.manifest_hash, created_at = excluded.created_at`,
      )
      .run(manifestId, caseId, canonicalJson(withoutHash), manifestHash, now);
    return { ...withoutHash, sources: seed.sources, manifestHash, createdAt: now };
  }

  /** 取当前在案 manifest（hash 自密封重算校验；不符 = 500 具名——库行被手
   * 改即拒，fail-closed 保留现场）。无在案 → undefined（路由层 404）。 */
  getManifest(caseId: string): CaseMaterialManifest {
    const row = this.db
      .prepare('SELECT * FROM case_material_manifests WHERE case_id = ?')
      .get(caseId) as { id: string; case_id: string; manifest_json: string; manifest_hash: string; created_at: number } | undefined;
    if (!row) {
      throw new RuntimeApiError('not_found', `material manifest not on file for case: ${caseId}`, 404);
    }
    const parsed = JSON.parse(row.manifest_json) as { manifestId: string; schemaVersion: string; caseId: string; sources: MaterialManifestSource[] };
    const recomputed = createHash('sha256')
      .update(canonicalJson({
        manifestId: parsed.manifestId,
        schemaVersion: parsed.schemaVersion,
        caseId: parsed.caseId,
        sources: [...parsed.sources].sort(
          (a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : a.name < b.name ? -1 : 1),
        ),
      }), 'utf8')
      .digest('hex');
    if (recomputed !== row.manifest_hash || parsed.manifestId !== row.id) {
      throw new RuntimeApiError('internal_error', `delivery_check/manifest_hash_mismatch: material manifest self-seal broken for case ${caseId} (row tampered?)`, 500);
    }
    return {
      manifestId: parsed.manifestId,
      caseId: parsed.caseId,
      schemaVersion: parsed.schemaVersion,
      sources: parsed.sources,
      manifestHash: row.manifest_hash,
      createdAt: row.created_at,
    };
  }

  /** 准入门引用校验（harness verify_material_manifest_ref 口径映射）。ref
   * 缺省（undefined/null）→ 放行——「请求声明引用才校验」，不是「没 manifest
   * 就拒推进」（harness matter_store.py:2968 同款；存量调用零破坏）。带 ref →
   * 在案+绑定本案+hash 自密封三态全过才放行，任一失守 400 具名拒。 */
  verifyManifestRef(caseId: string, ref: unknown): void {
    if (ref === undefined || ref === null) return;
    if (typeof ref !== 'string' || !ref.trim()) {
      throw new RuntimeApiError('validation_error', 'materialsManifestRef must be a non-empty string (manifest id)', 400);
    }
    const row = this.db
      .prepare('SELECT * FROM case_material_manifests WHERE id = ?')
      .get(ref) as { case_id: string } | undefined;
    if (!row) {
      throw new RuntimeApiError('validation_error', `materialsManifestRef not on file: ${ref}`, 400);
    }
    if (row.case_id !== caseId) {
      throw new RuntimeApiError('validation_error', `materialsManifestRef ${ref} belongs to case ${row.case_id}, not ${caseId}`, 400);
    }
    this.getManifest(caseId); // hash 自密封重算（失守 → 500 manifest_hash_mismatch）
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
  //
  // 批7-06 判定核升级（issue #24；zcode conflictModel 语义移植，判定核 =
  // cases-conflict-model.ts 单源，旧「SQL name=? 精确 + 名册 ===」简版退役）：
  //   - 查询角色 = OPPOSING_PARTY 缺省（zcode 预检 B3 同款；本面入参只有名称）；
  //   - 两腿候选（本库 case_party 全行 + 宿主注入名册）逐行过判定核四级双向
  //     匹配（EXACT＞NORMALIZED_EQUAL＞CONTAINS＞NORMALIZED_CONTAINS）；
  //   - 严重度按矩阵（EXACT）/归一降 1（NORMALIZED_EQUAL）/互含恒 LOW，reason
  //     句式走判定核 reasonOfHit 单源；
  //   - 兼容面：hit_party/hit_case_id/hit_source 沿旧语义（case_party 腿优先，
  //     精确命中值与旧简版逐位同——probe-c3-cases 冲突断言零改动过验）；
  //     判定明细（含命中列表/严重度/reason）落 hit_detail JSON 新列。
  // 主仓形态裁剪：case_parties/client 表无证件列、role 为自由串（闭集外兜底
  // OTHER 兜 MEDIUM + roleRaw 留审计原文）、无收案实体（详见判定核头注）。

  /** 检索角色缺省：zcode 预检 B3「缺省=对方」。 */
  static readonly CONFLICT_QUERY_ROLE: PartyRole = 'OPPOSING_PARTY';

  /** 存档 role → 判定核七值闭集：闭集内原值；越域兜底 OTHER（矩阵落 MEDIUM 兜底格）并留原文。 */
  private static toStoredPartyRole(role: string): { storedRole: PartyRole; roleRaw: string | null } {
    return (ROLES as readonly string[]).includes(role)
      ? { storedRole: role as PartyRole, roleRaw: null }
      : { storedRole: 'OTHER', roleRaw: role };
  }

  /** 名称比对（判定核四级匹配）：本库 case_party + 宿主注入名册（clientNames）。命中与否都写 conflict_checks。 */
  checkConflict(queryName: string, rosterNames: readonly string[]): ConflictCheckRow {
    const queryRole = CasesRegistryStore.CONFLICT_QUERY_ROLE;
    const hits: ConflictHitDetail[] = [];
    // 腿①：本库 case_party 全行（旧简版只取精确命中首行；升级=全行过判定核）
    const partyRows = this.db
      .prepare('SELECT name, case_id, role, client_name FROM case_parties ORDER BY created_at ASC, id')
      .all() as { name: string; case_id: string; role: string; client_name: string | null }[];
    for (const row of partyRows) {
      const m = nameMatchLevel(queryName, row.name);
      if (!m) continue;
      const { storedRole, roleRaw } = CasesRegistryStore.toStoredPartyRole(row.role);
      hits.push({
        source: 'case_party',
        caseId: row.case_id,
        name: row.name,
        matchLevel: m.level,
        matchedRatio: m.ratio,
        severity: severityOfNameHit(m.level, queryRole, storedRole),
        reason: reasonOfHit({ matchedField: 'name', matchLevel: m.level, matchedRatio: m.ratio, storedRole }),
        storedRole,
        roleRaw,
        clientName: row.client_name,
      });
    }
    // 腿②：客户名册（存档身份恒 CLIENT——对手×委托客户 = 矩阵 BLOCKING 格，D2 同款）
    for (const raw of rosterNames) {
      const name = String(raw ?? '').trim();
      if (!name) continue;
      const m = nameMatchLevel(queryName, name);
      if (!m) continue;
      hits.push({
        source: 'client_roster',
        caseId: null,
        name,
        matchLevel: m.level,
        matchedRatio: m.ratio,
        severity: severityOfNameHit(m.level, queryRole, 'CLIENT'),
        reason: reasonOfHit({ matchedField: 'name', matchLevel: m.level, matchedRatio: m.ratio, storedRole: 'CLIENT' }),
        storedRole: 'CLIENT',
        roleRaw: null,
        clientName: null,
      });
    }
    // 同源同名去重留最高严重度（键 = source+caseId+name），按严重度降序（稳定，同分保持插入序）
    const byKey = new Map<string, ConflictHitDetail>();
    for (const h of hits) {
      const key = `${h.source}\u0000${h.caseId ?? ''}\u0000${h.name}`;
      const prev = byKey.get(key);
      if (!prev || SEVERITY_RANK[h.severity] > SEVERITY_RANK[prev.severity]) byKey.set(key, h);
    }
    const ranked = [...byKey.values()].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
    // 兼容列沿旧语义：case_party 腿优先（精确命中时取值与旧简版逐位同；名册腿不写 hit_party）
    const partyHits = ranked.filter((h) => h.source === 'case_party');
    const rosterHits = ranked.filter((h) => h.source === 'client_roster');
    const hitParty = partyHits[0]?.name ?? null;
    const hitCaseId = partyHits[0]?.caseId ?? null;
    const hitSource = partyHits.length ? 'case_party' : rosterHits.length ? 'client_roster' : null;
    const hitDetailJson = JSON.stringify({ queryRole, hits: ranked });
    const id = `conflict_${randomUUID()}`;
    const now = Date.now();
    this.db
      .prepare('INSERT INTO conflict_checks (id, query_name, hit_party, hit_case_id, hit_source, status, created_at, resolved_at, hit_detail) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)')
      .run(id, queryName, hitParty, hitCaseId, hitSource, 'open', now, hitDetailJson);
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

  // ---- B4 后续·目录导入 4 通道（#11/#13/#14/#16；原版 importCase.ts 语义） ----

  /** #14 scanImportFolder：只读扫描，不落库不动源目录。 */
  scanFolder(folderPath: unknown): { ok: true; folderPath: string; count: number; names: string[]; warnings: string[] } {
    const sourceDir = resolveImportSource(folderPath);
    const warnings: string[] = [];
    const files = scanImportFolder(sourceDir, warnings);
    return { ok: true, folderPath: sourceDir, count: files.length, names: files.map((f) => f.name), warnings };
  }

  /** #11 importFromFolder（原版 importCaseFromFolder）：目录→新案（stage
   * '导入'）+ 材料复制进案件文件区 evidence/；空目录 → 400（原版同款抛错）。 */
  importFromFolder(folderPath: unknown, auditAppend?: CasesAuditAppend): { caseId: string; case: CaseRow; files: ImportedFileRow[]; warnings: string[] } {
    const sourceDir = resolveImportSource(folderPath);
    const warnings: string[] = [];
    const scanned = scanImportFolder(sourceDir, warnings);
    if (scanned.length === 0) {
      throw new RuntimeApiError('validation_error', '文件夹中未找到可解析的文档（支持 pdf/doc/docx/xls/xlsx/txt）', 400);
    }
    const title = basename(sourceDir) || '导入案件';
    const created = this.create({ title, stage: '导入' });
    const imported = this.importMaterials(created.id, scanned, warnings);
    auditAppend?.({ kind: 'case.importFolder', subject: created.id, payload: { title, sourceDir, files: imported.files.length } });
    return { caseId: created.id, case: created, files: imported.files, warnings: imported.warnings };
  }

  /** #16 createFromFolder（原版同名通道）：title=目录名、owner 可选；扫描
   * skipDirs=四子目录（重进工作区目录不回吞脚手架）；空目录 → import:null
   * 不抛（原版 importFolderMaterials 空返 void 0 同款，与 #11 的差异照搬）。 */
  createFromFolder(folderPath: unknown, opts: { owner?: string } = {}, auditAppend?: CasesAuditAppend): { ok: true; case: CaseRow; import: { files: ImportedFileRow[]; warnings: string[] } | null } {
    const sourceDir = resolveImportSource(folderPath);
    const warnings: string[] = [];
    const scanned = scanImportFolder(sourceDir, warnings, { skipDirs: CASE_DIR_SUBDIRS });
    const title = basename(sourceDir) || '导入案件';
    const created = this.create({
      title,
      ...(typeof opts.owner === 'string' && opts.owner.trim() ? { owner: opts.owner.trim() } : {}),
    });
    const imported = scanned.length > 0 ? this.importMaterials(created.id, scanned, warnings) : null;
    auditAppend?.({
      kind: 'case.create',
      subject: created.id,
      payload: { title, sourceDir, files: imported?.files.length ?? 0, via: 'createFromFolder' },
    });
    return { ok: true, case: created, import: imported };
  }

  /** 材料落位：复制（原版 move=false 同款）进案件文件区 evidence/，重名对
   * 既有目录条目 _N 展开；parseStatus 恒 'deferred'（解析执行面属 M05/M04，
   * 头注具名）。 */
  private importMaterials(caseId: string, scanned: ScannedFile[], warnings: string[]): { files: ImportedFileRow[]; warnings: string[] } {
    const caseDir = this.caseDir(caseId);
    if (!caseDir) throw new RuntimeApiError('internal_error', '案件文件区未配置（caseRoot 缺省）', 500);
    const destDir = join(caseDir, 'evidence');
    mkdirSync(destDir, { recursive: true });
    const used = new Set<string>(existsSync(destDir) ? readdirSync(destDir) : []);
    const files: ImportedFileRow[] = [];
    for (const f of scanned) {
      let name = f.name;
      for (let n = 2; used.has(name); n++) name = f.name.replace(/(\.[^.]+)?$/, `_${n}$1`);
      used.add(name);
      const dest = join(destDir, name);
      copyFileSync(f.src, dest);
      files.push({ name, kind: importKindFor(name), bytes: statSync(dest).size, parseStatus: 'deferred' });
    }
    return { files, warnings };
  }

  // ---- B4 后续·内核 3 通道数据面（#12/#15/#17；执行面具名 501，见头注） ----

  /** 请求持久化：well-formed 请求先落 case_ai_requests（status='pending'）。 */
  createAiRequest(kind: AiRequestKind, input: { caseId?: string; targetPath?: string } = {}): AiRequestRow {
    const now = Date.now();
    const id = `aireq_${randomUUID()}`;
    this.db
      .prepare('INSERT INTO case_ai_requests (id, kind, case_id, target_path, status, error_code, result, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)')
      .run(id, kind, input.caseId ?? null, input.targetPath ?? null, 'pending', now, now);
    return this.getAiRequest(id)!;
  }

  /** 状态机：pending → bridge_missing（执行面未接线的具名终态；error_code
   * 机器可读）。批6a M12 接桥后延伸 running → done|error 并写 result 列。 */
  markAiRequestBridgeMissing(id: string): AiRequestRow {
    this.db
      .prepare("UPDATE case_ai_requests SET status = 'bridge_missing', error_code = 'ai_bridge_not_wired', updated_at = ? WHERE id = ?")
      .run(Date.now(), id);
    return this.getAiRequest(id)!;
  }

  getAiRequest(id: string): AiRequestRow | undefined {
    const r = this.db.prepare('SELECT * FROM case_ai_requests WHERE id = ?').get(id) as AiRequestDbRow | undefined;
    return r ? rowToAiRequest(r) : undefined;
  }

  listAiRequests(opts: { kind?: string; caseId?: string; limit?: number } = {}): AiRequestRow[] {
    const limit = clampLimit(opts.limit, 200);
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts.kind) {
      where.push('kind = ?');
      params.push(opts.kind);
    }
    if (opts.caseId) {
      where.push('case_id = ?');
      params.push(opts.caseId);
    }
    const sql = `SELECT * FROM case_ai_requests ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id LIMIT ?`;
    const rows = this.db.prepare(sql).all(...params, limit) as AiRequestDbRow[];
    return rows.map(rowToAiRequest);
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
      pendingModules: ['juscite.documents(M04)', 'juscite.evidence(M05)', 'schedule caseId 维度', 'ai_artifacts', 'redaction_source'],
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
    for (const sub of CASE_DIR_SUBDIRS) {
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
  hit_detail: string | null;
}

interface AiRequestDbRow {
  id: string;
  kind: string;
  case_id: string | null;
  target_path: string | null;
  status: string;
  error_code: string | null;
  result: string | null;
  created_at: number;
  updated_at: number;
}

/** 目录扫描单条：src = 源绝对路径，name = 去重后的导入名（原版同款结构）。 */
interface ScannedFile {
  src: string;
  name: string;
}

function rowToAiRequest(r: AiRequestDbRow): AiRequestRow {
  return {
    id: r.id,
    kind: (r.kind === 'autoFill' || r.kind === 'analyzeImportFolder' || r.kind === 'recognizeContract' ? r.kind : 'autoFill') as AiRequestKind,
    caseId: r.case_id,
    targetPath: r.target_path,
    status: r.status === 'bridge_missing' || r.status === 'running' || r.status === 'done' || r.status === 'error' ? r.status : 'pending',
    errorCode: r.error_code,
    result: r.result ? JSON.parse(r.result) : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** 原版 importKindFor：扩展名 → 证据 kind。 */
function importKindFor(name: string): string {
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  if (ext === 'pdf') return 'pdf';
  if (ext === 'doc' || ext === 'docx') return 'doc';
  if (ext === 'xls' || ext === 'xlsx') return 'xls';
  return 'plain';
}

/** 原版 resolveImportSource 语义对齐：trim → 必须绝对路径 → 非盘符根 →
 * 存在且为目录；违者 validation_error(400)。 */
function resolveImportSource(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) throw new RuntimeApiError('validation_error', '缺少文件夹路径（folderPath 必填）', 400);
  if (!isAbsolute(value)) throw new RuntimeApiError('validation_error', '材料来源必须是绝对路径', 400);
  const resolved = resolve(value);
  if (resolved === parsePath(resolved).root) throw new RuntimeApiError('validation_error', '材料来源不能选择盘符根目录', 400);
  let isDir = false;
  try {
    isDir = statSync(resolved).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw new RuntimeApiError('validation_error', `材料来源文件夹不存在: ${resolved}`, 400);
  return resolved;
}

/** 原版 resolveContractSource 语义对齐（#17 from-path 闸）：绝对路径、存在
 * 且为文件、扩展名白名单、≤20MB。 */
function resolveContractSource(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) throw new RuntimeApiError('validation_error', '未选择委托合同（filePath 必填；文件框原语属壳侧 host.file-dialog）', 400);
  if (!isAbsolute(value)) throw new RuntimeApiError('validation_error', '委托合同路径必须是绝对路径', 400);
  const resolved = resolve(value);
  let size = -1;
  let isFile = false;
  try {
    const st = statSync(resolved);
    isFile = st.isFile();
    size = st.size;
  } catch {
    isFile = false;
  }
  if (!isFile) throw new RuntimeApiError('validation_error', '委托合同文件不存在', 400);
  const ext = (resolved.split('.').pop() ?? '').toLowerCase();
  if (!(PARSEABLE_EXTS as readonly string[]).includes(ext)) {
    throw new RuntimeApiError('validation_error', '暂不支持该合同格式，请选择 PDF、Word、Excel 或 TXT 文件', 400);
  }
  if (size > IMPORT_MAX_FILE_BYTES) throw new RuntimeApiError('validation_error', '委托合同不能超过 20MB', 400);
  return resolved;
}

/** 原版 scanImportFolder 字节级同款：深度 2（根 + 一层子目录）、点文件跳过、
 * skipDirs 按名跳目录、扩展名白名单、20MB 上限（具名 warning）、100 文件上限
 * （截断具名 warning）、重名 _N 展开。 */
function scanImportFolder(root: string, warnings: string[], opts: { skipDirs?: readonly string[] } = {}): ScannedFile[] {
  const skip = new Set(opts.skipDirs ?? []);
  const used = new Set<string>();
  let truncated = false;
  const walk = (dir: string, depth: number): ScannedFile[] => {
    const out: ScannedFile[] = [];
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      warnings.push(`目录无法读取，已跳过: ${basename(dir)}`);
      return out;
    }
    for (const ent of entries) {
      if (used.size >= IMPORT_MAX_FILES) {
        truncated = true;
        break;
      }
      if (ent.name.startsWith('.')) continue;
      if (ent.isDirectory() && skip.has(ent.name)) continue;
      const fp = join(dir, ent.name);
      if (ent.isDirectory()) {
        if (depth < 2) out.push(...walk(fp, depth + 1));
        continue;
      }
      const ext = (ent.name.split('.').pop() ?? '').toLowerCase();
      if (!(PARSEABLE_EXTS as readonly string[]).includes(ext)) continue;
      let size = 0;
      try {
        size = statSync(fp).size;
      } catch {
        continue;
      }
      if (size > IMPORT_MAX_FILE_BYTES) {
        warnings.push(`「${ent.name}」超过 20MB，已跳过`);
        continue;
      }
      let name = ent.name;
      for (let n = 2; used.has(name); n++) name = ent.name.replace(/(\.[^.]+)?$/, `_${n}$1`);
      used.add(name);
      out.push({ src: fp, name });
    }
    return out;
  };
  const all = walk(root, 1);
  if (truncated) warnings.push(`文件数超过 ${IMPORT_MAX_FILES} 个，仅导入前 ${IMPORT_MAX_FILES} 个`);
  return all;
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
  // hit_detail 由本模块 checkConflict 写入（合法 JSON）；空值=旧简版行（升级前落账）。
  const hitDetail = r.hit_detail
    ? (JSON.parse(r.hit_detail) as ConflictCheckRow['hitDetail'])
    : null;
  return {
    id: r.id,
    queryName: r.query_name,
    hitParty: r.hit_party,
    hitCaseId: r.hit_case_id,
    hitSource: r.hit_source,
    status: r.status === 'resolved' ? 'resolved' : 'open',
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
    hitDetail,
  };
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

/** 审计链注入回调形状（同 airplane-gate；落 M19 juscite.audit.ledger）。 */
export type CasesAuditAppend = (input: { kind: string; subject?: string; payload?: unknown }) => unknown;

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
  /** 审计链（M19；B4 后续目录导入两通道 case.importFolder/case.create 用；
   * 缺省 = 不落链，装配段保证注入）。 */
  auditAppend?: CasesAuditAppend;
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
      // POST /cases/:id/stages/:stageId/complete —— 阶段完成（单向推进）。
      // 批5-02 W5 准入门：请求体可选 materialsManifestRef（harness
      // verify_material_manifest_ref 口径——缺省放行，声明引用才校验：在案+
      // 绑定本案+hash 自密封，任一失守 400 具名拒；存量调用零破坏）。
      // 其余语义照原版（stageId 查找/404/409 不动，不顺手收紧）。
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/cases/:id/stages/:stageId/complete',
        handler: (_req, match, body) => {
          const caseId = assertSafeCaseId(match.params.id);
          if (!store.get(caseId)) throw new RuntimeApiError('not_found', `case not found: ${caseId}`, 404);
          if (body !== undefined && body !== null && (typeof body !== 'object' || Array.isArray(body))) {
            throw new RuntimeApiError('validation_error', 'complete body must be a JSON object', 400);
          }
          const b = (body ?? {}) as Record<string, unknown>;
          if (b.materialsManifestRef !== undefined) store.verifyManifestRef(caseId, b.materialsManifestRef);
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

      // ---- B4 后续 8 条（I-1 追加；台账编号 = port-plan §3.2 M01 #11-#17） ----

      // POST /import/scan —— #14 cases:scanImportFolder（只读扫描，零落库）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/import/scan',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          return store.scanFolder(b?.folderPath);
        },
      });
      // GET /import/default-folder —— #13 cases:defaultFolder（runtime 语义 =
      // 模块案件文件区根；壳侧 app.getPath 原语不属 runtime，见头注）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.cases.registry/import/default-folder',
        handler: () => ({ base: store.caseRoot }),
      });
      // POST /import —— #11 cases:importFromFolder（目录→新案 + 材料复制）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/import',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          return store.importFromFolder(b?.folderPath, hooks.auditAppend);
        },
      });
      // POST /import/create —— #16 cases:createFromFolder（目录→新案，owner
      // 可选，skipDirs=四子目录，空目录 import:null）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/import/create',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          return store.createFromFolder(b?.folderPath, { owner: typeof b?.owner === 'string' ? b.owner : undefined }, hooks.auditAppend);
        },
      });
      // POST /cases/:id/autofill —— #12 cases:autoFill。数据面：case 校验 →
      // 请求落 case_ai_requests → 状态机 pending→bridge_missing → 具名 501
      // not_implemented（执行面 = B5 M07 脱敏会话 + 批6a M12 内核抽取桥，
      // 见头注；不冒充已接桥）。
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/cases/:id/autofill',
        handler: (_req, match) => {
          const caseId = assertSafeCaseId(match.params.id);
          if (!store.get(caseId)) throw new RuntimeApiError('not_found', `case not found: ${caseId}`, 404);
          const request = store.markAiRequestBridgeMissing(store.createAiRequest('autoFill', { caseId }).id);
          throw new RuntimeApiError(
            'not_implemented',
            `autoFill 执行面未接线（请求已落台账 ${request.id}，status=${request.status}）：批6 M12 评估已决不桥接 ai-continuations（见本文件头注），执行面待业主圈定批次`,
            501,
            { requestId: request.id, status: request.status, errorCode: request.errorCode },
          );
        },
      });
      // POST /import/analyze —— #15 cases:analyzeImportFolder（同上数据面形态）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/import/analyze',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          const sourceDir = resolveImportSource(b?.folderPath);
          const request = store.markAiRequestBridgeMissing(store.createAiRequest('analyzeImportFolder', { targetPath: sourceDir }).id);
          throw new RuntimeApiError(
            'not_implemented',
            `analyzeImportFolder 执行面未接线（请求已落台账 ${request.id}，status=${request.status}）：批6 M12 评估已决不桥接 ai-continuations（见本文件头注），执行面待业主圈定批次`,
            501,
            { requestId: request.id, status: request.status, errorCode: request.errorCode },
          );
        },
      });
      // POST /recognize-contract —— #17 cases:recognizeContract（from-path 语义；
      // 文件框 dialog 属壳侧 host.file-dialog，见头注）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/recognize-contract',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          const filePath = resolveContractSource(b?.filePath);
          const request = store.markAiRequestBridgeMissing(store.createAiRequest('recognizeContract', { targetPath: filePath }).id);
          throw new RuntimeApiError(
            'not_implemented',
            `recognizeContract 执行面未接线（请求已落台账 ${request.id}，status=${request.status}）：批6 M12 评估已决不桥接 ai-continuations（见本文件头注），执行面待业主圈定批次`,
            501,
            { requestId: request.id, status: request.status, errorCode: request.errorCode },
          );
        },
      });
      // GET /ai-requests —— 内核通道数据面台账（kind 过滤可选）+ 通道可列出
      // （kinds 元数据：通道 → 路由 → 桥接态）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.cases.registry/ai-requests',
        handler: (_req, match) => {
          const kind = match.query.get('kind') ?? undefined;
          if (kind && !['autoFill', 'analyzeImportFolder', 'recognizeContract'].includes(kind)) {
            throw new RuntimeApiError('validation_error', "ai-requests kind filter must be 'autoFill' | 'analyzeImportFolder' | 'recognizeContract'", 400);
          }
          const requests = store.listAiRequests({
            ...(kind ? { kind } : {}),
            ...(match.query.get('limit') !== null ? { limit: Number(match.query.get('limit')) } : {}),
          });
          return {
            kinds: [
              { kind: 'autoFill', channel: '#12 cases:autoFill', route: 'POST /cases/:id/autofill', bridgeWired: false },
              { kind: 'analyzeImportFolder', channel: '#15 cases:analyzeImportFolder', route: 'POST /import/analyze', bridgeWired: false },
              { kind: 'recognizeContract', channel: '#17 cases:recognizeContract', route: 'POST /recognize-contract', bridgeWired: false },
            ],
            bridgePending: '执行面 = B5 M07 脱敏会话 + 批6 M12 评估已决不桥接 ai-continuations（头注），待业主圈定批次',
            requests,
            count: requests.length,
          };
        },
      });

      // ---- 批5-02（issue #9）W5 案件准入 manifest 子资源（模块段尾追加） ----

      // POST /cases/:id/manifest —— 建立在案 manifest（闭字段校验 + manifest_
      // hash 自密封；同案重建 = 原子替换）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.cases.registry/cases/:id/manifest',
        handler: (_req, match, body) => {
          const caseId = assertSafeCaseId(match.params.id);
          if (!store.get(caseId)) throw new RuntimeApiError('not_found', `case not found: ${caseId}`, 404);
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || Array.isArray(b)) {
            throw new RuntimeApiError('validation_error', 'manifest needs a JSON object body', 400);
          }
          const keys = Object.keys(b).sort();
          if (keys.join(',') !== 'sources') {
            throw new RuntimeApiError('validation_error', `manifest body fields not closed (need exactly {sources}; got ${keys.join(', ')})`, 400);
          }
          const manifest = store.setManifest(caseId, b.sources as MaterialManifestSource[]);
          hooks.auditAppend?.({ kind: 'case.manifest.set', subject: caseId, payload: { manifestId: manifest.manifestId, sources: manifest.sources.length } });
          return { manifest };
        },
      });
      // GET /cases/:id/manifest —— 取在案 manifest（hash 自密封重算校验；
      // 无在案 404 manifest not on file）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.cases.registry/cases/:id/manifest',
        handler: (_req, match) => {
          const caseId = assertSafeCaseId(match.params.id);
          if (!store.get(caseId)) throw new RuntimeApiError('not_found', `case not found: ${caseId}`, 404);
          return { manifest: store.getManifest(caseId) };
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
