/**
 * C3 首批 · M08 法规库（ROADMAP 线C 第三批；port-plan-modular-20261117.md
 * §5.3 M08 + §5.7：**强适配 lccc（唯一镜像入口）**——Markdown 正文 + 4 组
 * CSV（legal_documents/legal_contents/legal_relations/legal_sources）+
 * SHA256SUMS；**不自建抽取器、不导 opencode 版 legal.db、不复制数据面**。
 *
 * 公开入口（本机实测 2026-11-18）：
 *   legal-cn-core-codices工作区/legal-cn-core-codices/
 *     ├─ legal_documents.csv   471,725,076 B（UTF-8 BOM；表头 WJBS,BT,…GB/T 数据元）
 *     ├─ legal_contents.csv    535,424,610 B
 *     ├─ legal_relations.csv / legal_sources.csv
 *     ├─ SHA256SUMS            40,872 条
 *     └─ 01_宪法 … 09_其他规范性文件 等分类目录（Markdown 正文树）
 * → 500 MB 级 CSV 一律流式限量读（readline 逐行 + 状态机 CSV 解析，确定性
 * 解析符合工作区红线「严禁大模型模糊猜测」）；本模块 DB 只落「镜像锚点快照」
 * （§5.4.2 第三层：<dataDir>/modules/juscite.law.library.db），正文与元数据
 * 永远以 lccc 镜像为唯一事实源。
 *
 * fail-closed：Config.mirrorRoot 缺省或镜像不完整 → capability unavailable +
 * 各 face 具名 503（不猜、不落第二份数据）。mirrorRoot 的 env 聚合在
 * serve-entry（JUSCITE_LAW_MIRROR_ROOT → config.lawMirrorRoot → 模块 Config
 * 初值，契约 §1.3：模块内禁读 process.env）。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.law.library/。
 */
import { createReadStream } from 'node:fs';
import { existsSync, mkdirSync, openSync, readSync, closeSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const LAW_MODULE_NAME = 'juscite.law.library';

/** lccc 唯一镜像入口的构成锚（§5.7 强适配行字面）。 */
const MIRROR_CSVS = ['legal_documents.csv', 'legal_contents.csv', 'legal_relations.csv', 'legal_sources.csv'] as const;
const MIRROR_SHA = 'SHA256SUMS';
const DOCS_CSV = 'legal_documents.csv';

export interface MirrorSnapshot {
  root: string;
  complete: boolean;
  files: { name: string; bytes: number | null; present: boolean }[];
  shaEntries: number | null;
  shaSelf256: string | null;
  docsHeaderFields: string[];
  capturedAt: number;
}

// ---------------------------------------------------------------------------
// 镜像锚点快照（模块自有 DB；唯一事实源仍是 lccc 镜像，DB 只记快照）
// ---------------------------------------------------------------------------

export class MirrorAnchorStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS mirror_snapshot (
        id INTEGER PRIMARY KEY,
        root TEXT NOT NULL,
        complete INTEGER NOT NULL,
        files_json TEXT NOT NULL,
        sha_entries INTEGER,
        sha_self256 TEXT,
        docs_header_json TEXT NOT NULL,
        captured_at INTEGER NOT NULL
      );
    `);
  }

  put(s: MirrorSnapshot): void {
    this.db
      .prepare(
        `INSERT INTO mirror_snapshot (root, complete, files_json, sha_entries, sha_self256, docs_header_json, captured_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(s.root, s.complete ? 1 : 0, JSON.stringify(s.files), s.shaEntries, s.shaSelf256, JSON.stringify(s.docsHeaderFields), s.capturedAt);
  }

  latest(): (MirrorSnapshot & { id: number }) | undefined {
    const r = this.db.prepare('SELECT * FROM mirror_snapshot ORDER BY id DESC LIMIT 1').get() as
      | { id: number; root: string; complete: number; files_json: string; sha_entries: number | null; sha_self256: string | null; docs_header_json: string; captured_at: number }
      | undefined;
    if (!r) return undefined;
    return {
      id: r.id,
      root: r.root,
      complete: r.complete === 1,
      files: JSON.parse(r.files_json) as MirrorSnapshot['files'],
      shaEntries: r.sha_entries,
      shaSelf256: r.sha_self256,
      docsHeaderFields: JSON.parse(r.docs_header_json) as string[],
      capturedAt: r.captured_at,
    };
  }

  close(): void {
    this.db.close();
  }
}

// ---------------------------------------------------------------------------
// 流式镜像读取（500 MB 级 CSV 一律限量流式；绝不整读进内存）
// ---------------------------------------------------------------------------

/** 状态机 CSV 行解析（引号包裹 + "" 转义 + 引号内逗号；确定性解析）。 */
export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}

/** 跨物理行的 CSV 逻辑行累积器：引号包裹的字段可含换行（lccc 的 BT/TZ 正文
 * 字段实测如此），物理行 ≠ 逻辑行。lineChunk 物理行进，logicalLine 逻辑行出；
 * 返回「引号是否仍打开」。 */
class CsvLineAssembler {
  private buf = '';

  push(line: string): { logical: string | null } {
    this.buf = this.buf === '' ? line : this.buf + '\n' + line;
    if (countOpenQuotes(this.buf) % 2 === 0) {
      const logical = this.buf;
      this.buf = '';
      return { logical };
    }
    return { logical: null };
  }

  /** 流结束后若仍有未闭合缓冲（截断行），按残行放出（fail loud 由调用方定）。 */
  drain(): string | null {
    const rest = this.buf;
    this.buf = '';
    return rest === '' ? null : rest;
  }
}

/** 引号计数（"" 是转义不是闭合：把 "" 折叠掉再数）。 */
function countOpenQuotes(s: string): number {
  return s.replace(/""/g, '').split('"').length - 1;
}

/** 流式读 CSV 前 maxRows 数据行（首行为表头；BOM 剥离；跨物理行逻辑行）。
 * 返回 {header, rows}——rows 为 header zip 后的对象。找不到 maxRows 就给实际数。 */
export function readCsvHead(root: string, file: string, maxRows: number): Promise<{ header: string[]; rows: Record<string, string>[] }> {
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input: createReadStream(join(root, file), { encoding: 'utf8' }), crlfDelay: Infinity });
    const asm = new CsvLineAssembler();
    let header: string[] | null = null;
    let first = true;
    let done = false;
    const rows: Record<string, string>[] = [];
    rl.on('line', (line) => {
      // rl.close() 后同 tick 内已排队的 'line' 事件仍会涌入——done 标志截断
      if (done) return;
      const { logical } = asm.push(first ? line.replace(/^\uFEFF/, '') : line);
      if (logical === null) return;
      if (first) {
        first = false;
        header = parseCsvLine(logical);
        return;
      }
      const cells = parseCsvLine(logical);
      const row: Record<string, string> = {};
      for (let i = 0; i < header!.length; i++) row[header![i]!] = cells[i] ?? '';
      rows.push(row);
      if (rows.length >= maxRows) {
        done = true;
        rl.close();
        rl.emit('close');
      }
    });
    rl.on('close', () => {
      if (!done) done = true;
      resolve({ header: header ?? [], rows });
    });
    rl.on('error', reject);
  });
}

/** 流式扫描 documents CSV 定位 WJBS == id 的单行（找到即停；跨物理行）。 */
export function findDocumentById(root: string, file: string, id: string): Promise<Record<string, string> | undefined> {
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input: createReadStream(join(root, file), { encoding: 'utf8' }), crlfDelay: Infinity });
    const asm = new CsvLineAssembler();
    let header: string[] | null = null;
    let first = true;
    let done = false;
    let found: Record<string, string> | undefined;
    rl.on('line', (line) => {
      if (done) return;
      const { logical } = asm.push(first ? line.replace(/^\uFEFF/, '') : line);
      if (logical === null) return;
      if (first) {
        first = false;
        header = parseCsvLine(logical);
        return;
      }
      // WJBS 是首列（GB/T 编码主键）：先裸比较首段，未引号包裹的行免全解析
      const comma = logical.indexOf(',');
      const headCell = logical.startsWith('"') ? parseCsvLine(logical)[0] ?? '' : logical.slice(0, comma > 0 ? comma : logical.length);
      if (headCell !== id) return;
      const cells = parseCsvLine(logical);
      const row: Record<string, string> = {};
      for (let i = 0; i < header!.length; i++) row[header![i]!] = cells[i] ?? '';
      found = row;
      done = true;
      rl.close();
      rl.emit('close');
    });
    rl.on('close', () => {
      if (!done) done = true;
      resolve(found);
    });
    rl.on('error', reject);
  });
}

/** SHA256SUMS 流式条目计数 + 对该文件自身求 sha256（锚点指纹，流式分块）。 */
function shaSumsStats(root: string): Promise<{ entries: number; self256: string }> {
  return new Promise((resolve, reject) => {
    let entries = 0;
    const rl = createInterface({ input: createReadStream(join(root, MIRROR_SHA), { encoding: 'utf8' }), crlfDelay: Infinity });
    rl.on('line', () => {
      entries++;
    });
    rl.on('close', () => {
      const h = createHash('sha256');
      const fd = openSync(join(root, MIRROR_SHA), 'r');
      const buf = Buffer.alloc(1 << 20);
      try {
        for (;;) {
          const n = readSync(fd, buf, 0, buf.length, null);
          if (n === 0) break;
          h.update(n === buf.length ? buf : buf.subarray(0, n));
        }
      } finally {
        closeSync(fd);
      }
      resolve({ entries, self256: h.digest('hex') });
    });
    rl.on('error', reject);
  });
}

/** 表头读取（首行 ≤ 64 KB；BOM 剥离）。 */
function csvHeaderFields(root: string, file: string): string[] {
  const fd = openSync(join(root, file), 'r');
  try {
    const buf = Buffer.alloc(65536);
    const n = readSync(fd, buf, 0, buf.length, null);
    const head = buf.toString('utf8', 0, n).replace(/^\uFEFF/, '');
    const nl = head.indexOf('\n');
    return parseCsvLine(nl >= 0 ? head.slice(0, nl).replace(/\r$/, '') : head);
  } finally {
    closeSync(fd);
  }
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface LawLibraryModuleHandle {
  module: RuntimeModule;
  anchors: MirrorAnchorStore;
  mirrorRoot(): string | undefined;
}

/** 工厂：deps.dbPath = 模块自有 DB；deps.mirrorRoot = lccc 镜像根（Config
 * 初值，缺省 = 模块起但面 fail-closed unavailable）。 */
export function createLawLibraryModule(deps: { dbPath: string; mirrorRoot?: string }): LawLibraryModuleHandle {
  const anchors = new MirrorAnchorStore(deps.dbPath);
  let mirrorRoot = deps.mirrorRoot;

  /** 镜像完整性核验（强适配锚点 4 CSV + SHA256SUMS 存在性 + 字节数）。 */
  async function snapshot(): Promise<MirrorSnapshot> {
    const root = mirrorRoot!;
    const files: MirrorSnapshot['files'] = MIRROR_CSVS.map((name) => {
      const p = join(root, name);
      const present = existsSync(p);
      return { name, present, bytes: present ? statSync(p).size : null };
    });
    const shaPresent = existsSync(join(root, MIRROR_SHA));
    files.push({ name: MIRROR_SHA, present: shaPresent, bytes: shaPresent ? statSync(join(root, MIRROR_SHA)).size : null });
    const complete = files.every((f) => f.present);
    const sha = shaPresent ? await shaSumsStats(root) : { entries: 0, self256: '' };
    const docsHeader = existsSync(join(root, DOCS_CSV)) ? csvHeaderFields(root, DOCS_CSV) : [];
    return {
      root,
      complete,
      files,
      shaEntries: shaPresent ? sha.entries : null,
      shaSelf256: shaPresent ? sha.self256 : null,
      docsHeaderFields: docsHeader,
      capturedAt: Date.now(),
    };
  }

  function requireMirror(): string {
    if (!mirrorRoot || !existsSync(join(mirrorRoot, DOCS_CSV))) {
      throw new RuntimeApiError('capability_unavailable', 'law library mirror is not configured or incomplete (lccc is the sole mirror entry; set Config.mirrorRoot)', 503);
    }
    return mirrorRoot;
  }

  const module: RuntimeModule<{ mirrorRoot?: string }> = {
    name: LAW_MODULE_NAME,
    Config: {
      type: 'object',
      properties: {
        mirrorRoot: {
          type: 'string',
          description: 'lccc 镜像根（唯一镜像入口）；缺省时模块 capability unavailable、各面 503 fail-closed',
        },
      },
    },
    inject: [],
    apply(ctx: ModuleContext, config: { mirrorRoot?: string }): void {
      if (config.mirrorRoot !== undefined) {
        if (typeof config.mirrorRoot !== 'string' || !config.mirrorRoot.trim()) {
          throw new ModuleHostError('module_config_invalid', `${LAW_MODULE_NAME}: mirrorRoot must be a non-empty string when present`);
        }
        mirrorRoot = config.mirrorRoot;
      }
      ctx.capabilities.register({
        id: 'juscite.law.library.mirror',
        title: 'Law library (lccc mirror)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: mirrorRoot ? { status: 'available', enabled: true } : { status: 'unavailable', enabled: false },
      });
      // GET /mirror —— 镜像锚点快照（落模块 DB；重复调用追加新快照行，漂移可对账）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.law.library/mirror',
        handler: async () => {
          requireMirror();
          const snap = await snapshot();
          anchors.put(snap);
          return snap;
        },
      });
      // GET /documents?limit= —— documents CSV 限量流式（默认 20，max 100）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.law.library/documents',
        handler: async (_req, match) => {
          const root = requireMirror();
          const limitRaw = Number(match.query.get('limit') ?? 20);
          const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 100) : 20;
          const { header, rows } = await readCsvHead(root, DOCS_CSV, limit);
          return { header, documents: rows, count: rows.length };
        },
      });
      // GET /documents/:id —— 按 WJBS（GB/T 编码主键）流式定位单行
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.law.library/documents/:id',
        handler: async (_req, match) => {
          const root = requireMirror();
          const id = match.params.id ?? '';
          if (!id.trim()) throw new RuntimeApiError('validation_error', 'document id must be non-empty', 400);
          const doc = await findDocumentById(root, DOCS_CSV, id);
          if (!doc) throw new RuntimeApiError('not_found', `document not found in lccc mirror: ${id}`, 404);
          return doc;
        },
      });
    },
  };

  return { module: module as RuntimeModule, anchors, mirrorRoot: () => mirrorRoot };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：C2 路由已挂之后调用（I-1 追加）。失败即抛（§2.2 fail loud）。 */
export function mountLawLibraryModule(
  router: Router,
  deps: { dbPath: string; mirrorRoot?: string },
): { host: ModuleHost; anchors: MirrorAnchorStore } {
  const services = new ServiceRegistry();
  const handle = createLawLibraryModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `law library module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, anchors: handle.anchors };
}
