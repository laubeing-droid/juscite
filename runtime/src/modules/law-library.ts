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
 * 批6（2026-11-19，port-plan §9.3「M08 残余」行消账 + §9.4 ER-C4-d 检索面
 * 补齐；台账编号 = §3.2 M08 #94/#95/#97/#98）：
 *   #94 facets    GET /facets —— documents CSV 全量流式单遍聚合（制定机关
 *                 ZDJGMC top20 / 公布年份 GBRQ / FLFGDZWJFLDM·SXX 原码直方图
 *                 ——列义仅取表头自明字段，GB/T 数据元语义不猜测；lccc 无逐件
 *                 效力状态列 → 技术储备原型 legal_document.status 分面具名缺省）。
 *                 聚合缓存落模块 DB（facets_cache，键=镜像指纹 docsBytes:sha 条
 *                 数，可随时重建的派生面，镜像仍是唯一事实源）。
 *   #95 search    GET /search —— documents CSV 全量流式确定性子串检索（标题
 *                 BT/文号 FWZH/机关 ZDJGMC/编码 WJBS 四字段加权排序，matched
 *                 全量计数 + top-limit 限量出面）；scope=articles 增 contents
 *                 CSV 流式条文命中（行序限量采集 ≤100 后排序，snippet 窗口），
 *                 文档元数据经既有 GET /documents/:id 按 WJBS 组合（不做第二
 *                 次全库 join）。**具名分歧（ER-C4-d 消解注记）**：FTS5 为原
 *                 版 legal.db 四表形态；lccc 唯一镜像形态下检索面=流式确定性
 *                 匹配（不建倒排副本、不落第二份数据），技术储备原型 queryTerms 概念
 *                 提升链与 bm25 排序属该形态不搬。
 *   #97/#98       POST /update/check + POST /update/install + GET /update（状
 *                 态面）——技术储备原型 legalData.js 远端更新链全量移植：签名清单
 *                 Ed25519 验签（schemaVersion=1 字段校验 EXACT；验签公钥缺省
 *                 = 技术储备原型 LICENSE_PUBLIC_KEY 同值，Config.manifestVerifyKeyHex
 *                 可注入测试键）、版本比较、204=current、磁盘空间闸、Range
 *                 断点续传下载（meta 记账 + 字节/SHA256 双校验）、gunzip 落
 *                 staged、integrity_check + legal_meta 版本 + legal_document
 *                 计数三重库校验、.bak 回滚原子换库。**桩测形态（任务书红线）**
 *                 ：opsBase 缺省 = 面 503 fail-closed（远端更新链属可选增强，
 *                 lccc 唯一镜像不依赖它）；换库落点 = 模块自有 bundle 目录
 *                 <dbPath 同目录>/bundle/legal.db（随包/离线库面），镜像本体
 *                 永为 lccc 只读、远端更新链零写入；出站过 M21 离线闸（装配
 *                 setIsOffline 注入，缺省不拦）；**具名不搬**：delta 增量分支
 *                 （legal-block-delta-v1 格式标记）不搬——lccc 形态无 4GB 级库面，全量
 *                 包路径已承载 install 语义（清单 delta 字段仍参与 EXACT 校验，
 *                 有 delta 的清单按全量包安装）。
 *
 * 批5-01（2026-11-21，issue #8）：效力判定 face 2 条（I-1 追加在本模块段尾；
 * absorb-lccc.md §五第三期 7 行钦定路径 + triage-zcode.md A3「架构-7 合并于此」
 * D4 去重）——GET /effectivity + GET /citation-gate，补本模块头注「M08 #94 具名
 * 缺省」的逐件效力状态缺口为 as_of 推导语义。吸收来源（照抄逻辑不搬文件）：
 *   - statute_validity.py（juscite-zcode@f532448，371 行）F69 引证闸决策树；
 *   - lccc_consumer.py 冻结面（codices-repo .local/worktrees/w2a-u12-e22）
 *     resolve_effectivity 判定骨架 + EFFECT_CODES 标签映射常量照抄
 *     （不引 Python 入仓；数据面=本模块既有 lccc 镜像流式读）。
 * 语义（fail-closed 全套照抄）：SXX/DE_01018 为 5 值闭集 01-05（01=有效/02=
 * 尚未施行/03=已修改/04=已废止/05=已失效）；状态标签仅 SXX==DE_01018 一致时
 * 采信；施行窗口 SXRQ<=as_of<SHXRQ（施行日当天生效、失效日当天已失效）；
 * 缺日期/缺编码/SXX 冲突→unknown 不签现行；引证闸 decision∈{ALLOWED,BLOCKED,
 * UNKNOWN}，被废止/修改/失效检索到也恒不许引，缺 as_of→UNKNOWN；
 * replacement 恒 unknown（legal_relations 空表，不编造替代链）。
 * **具名不搬**：F64 付费/web 降级链（codices_import_path/付费 token 面）不搬
 * ——主仓形态=lccc 唯一镜像本地段，无付费/web 段；text_permission 渠道分类
 * 面（依赖 markdown verification_status 索引）不搬，具名缺省 unknown。
 *
 * #95（功能票池，2026-11-24）：法规包装完自动切镜像——installUpdateLccc 原子
 *   换目录后对安装位重推指纹（SHA256SUMS 自哈希 ↔ check 锚
 *   source_sha256sums_sha256 + 4 CSV+SHA256SUMS 在位 + documents 字节数 ↔ 清单
 *   raw_size），**指纹验证过才切**：mirrorRoot → law-mirror 并写
 *   .lccc-install.json 标记（含 sums 锚；serve-entry 重启同序锚定=切换持久面）；
 *   **失败保旧镜像**：不过闸=恢复 .bak/清除未验证树，mirrorRoot 不动，
 *   phase=error 具名。状态面 LawUpdateState 增 mirror 台账字段（root/fingerprint/
 *   documentCount/switchedAt）。lccc 唯一镜像语义不变：law-mirror 只是镜像的
 *   本机承载位被提升为活动读源，快照/facets 派生面键=镜像指纹照旧可重建。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.law.library/；批6 五条追加在本模块既有 3 条之后（I-1 模块段尾，
 * probe-host-route-table B6_LAW_APPEND_TAIL 逐位钉住）。技术储备原型 BrowserWindow
 * 广播语义（laws:changed 类）runtime 无窗域、零新增 SSE kind 铁律 → 不搬，
 * UI 面经 HTTP 轮询语义（头注具名）。
 */
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  closeSync,
  statSync,
  statfsSync,
  renameSync,
  rmSync,
  createWriteStream,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createHash, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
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
      CREATE TABLE IF NOT EXISTS facets_cache (
        fingerprint TEXT PRIMARY KEY,
        facets_json TEXT NOT NULL,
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

  /** 批6 #94：分面聚合缓存（键=镜像指纹；命中免 500MB 级全量重扫）。 */
  getFacets(fingerprint: string): { facets: MirrorFacets; capturedAt: number } | undefined {
    const r = this.db.prepare('SELECT * FROM facets_cache WHERE fingerprint = ?').get(fingerprint) as
      | { fingerprint: string; facets_json: string; captured_at: number }
      | undefined;
    if (!r) return undefined;
    return { facets: JSON.parse(r.facets_json) as MirrorFacets, capturedAt: r.captured_at };
  }

  putFacets(f: MirrorFacets): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO facets_cache (fingerprint, facets_json, captured_at) VALUES (?, ?, ?)`,
      )
      .run(f.fingerprint, JSON.stringify(f), f.scannedAt);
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
    // #64：保留输入流引用——早停路径 rl.close() 只暂停不销毁，createReadStream
    // 的 fd 会跨请求滞留（句柄数 0→12→24 锚）；提前结束/错误路径显式 destroy，
    // 正常 EOF 仍由流自行关闭。
    const input = createReadStream(join(root, file), { encoding: 'utf8' });
    const rl = createInterface({ input, crlfDelay: Infinity });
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
        input.destroy();
      }
    });
    rl.on('close', () => {
      if (!done) done = true;
      resolve({ header: header ?? [], rows });
    });
    rl.on('error', (err) => {
      input.destroy();
      reject(err);
    });
  });
}

/** 流式扫描 documents CSV 定位 WJBS == id 的单行（找到即停；跨物理行）。 */
export function findDocumentById(root: string, file: string, id: string): Promise<Record<string, string> | undefined> {
  return new Promise((resolve, reject) => {
    const input = createReadStream(join(root, file), { encoding: 'utf8' }); // #64：早停路径显式 destroy（引用保留）
    const rl = createInterface({ input, crlfDelay: Infinity });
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
      input.destroy();
    });
    rl.on('close', () => {
      if (!done) done = true;
      resolve(found);
    });
    rl.on('error', (err) => {
      input.destroy();
      reject(err);
    });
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
// 批6 · #94 facets：documents CSV 全量流式单遍聚合（列义只取表头自明字段）
// ---------------------------------------------------------------------------

export interface FacetBucket {
  key: string;
  count: number;
}

export interface MirrorFacets {
  /** 数据行总数（不含表头）。 */
  documents: number;
  /** 制定机关 ZDJGMC top20（count desc → key 升序逐位定序）。 */
  byAuthority: FacetBucket[];
  /** 公布年份（GBRQ 前 4 位数字；年份降序）。 */
  byYear: FacetBucket[];
  /** 原码直方图（FLFGDZWJFLDM / SXX；只计数不给列义标签——GB/T 数据元语义不猜测）。 */
  byFieldCode: { field: string; counts: FacetBucket[] }[];
  /** 镜像指纹 = <legal_documents.csv 字节数>:<SHA256SUMS 条目数>。 */
  fingerprint: string;
  scannedAt: number;
}

/** 分面取值列（表头自明：ZDJGMC=制定机构名称、GBRQ=公布日期；SXX/
 * FLFGDZWJFLDM 仅原码直方图不赋义）。 */
const FACET_COLUMNS = ['ZDJGMC', 'GBRQ', 'FLFGDZWJFLDM', 'SXX'] as const;
const FACET_AUTHORITY_TOP = 20;

function bucketSortDescThenKey(map: Map<string, number>): FacetBucket[] {
  return [...map.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** 流式扫描 CSV 全部逻辑行（visit 返回 false 提前终止；BOM 剥离；跨物理行）。 */
function scanCsvRows(
  root: string,
  file: string,
  visit: (header: string[], cells: string[]) => boolean | void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const input = createReadStream(join(root, file), { encoding: 'utf8' }); // #64：早停路径显式 destroy（引用保留）
    const rl = createInterface({ input, crlfDelay: Infinity });
    const asm = new CsvLineAssembler();
    let header: string[] | null = null;
    let first = true;
    let stopped = false;
    rl.on('line', (line) => {
      if (stopped) return;
      const { logical } = asm.push(first ? line.replace(/^\uFEFF/, '') : line);
      if (logical === null) return;
      if (first) {
        first = false;
        header = parseCsvLine(logical);
        return;
      }
      if (visit(header!, parseCsvLine(logical)) === false) {
        stopped = true;
        rl.close();
        rl.emit('close');
        input.destroy();
      }
    });
    rl.on('close', () => {
      if (!stopped) stopped = true;
      resolve();
    });
    rl.on('error', (err) => {
      input.destroy();
      reject(err);
    });
  });
}

/** 镜像指纹（documents 字节数 + SHA256SUMS 条目数；两值都是既有快照面的构成）。 */
async function mirrorFingerprint(root: string): Promise<string> {
  const docsBytes = statSync(join(root, DOCS_CSV)).size;
  const { entries } = await shaSumsStats(root);
  return `${docsBytes}:${entries}`;
}

export async function scanMirrorFacets(root: string): Promise<MirrorFacets> {
  const fingerprint = await mirrorFingerprint(root);
  const documents = { n: 0 };
  const byAuthority = new Map<string, number>();
  const byYear = new Map<string, number>();
  const byCode = new Map<string, Map<string, number>>();
  await scanCsvRows(root, DOCS_CSV, (header, cells) => {
    documents.n++;
    const col = (name: string): string => {
      const i = header.indexOf(name);
      return i >= 0 ? (cells[i] ?? '').trim() : '';
    };
    const authority = col('ZDJGMC');
    if (authority) byAuthority.set(authority, (byAuthority.get(authority) ?? 0) + 1);
    const gbrq = col('GBRQ');
    if (/^\d{4}/.test(gbrq)) byYear.set(gbrq.slice(0, 4), (byYear.get(gbrq.slice(0, 4)) ?? 0) + 1);
    for (const field of ['FLFGDZWJFLDM', 'SXX'] as const) {
      const v = col(field);
      if (!v) continue;
      const m = byCode.get(field) ?? new Map<string, number>();
      m.set(v, (m.get(v) ?? 0) + 1);
      byCode.set(field, m);
    }
  });
  const byAuthorityTop = bucketSortDescThenKey(byAuthority).slice(0, FACET_AUTHORITY_TOP);
  const byYearDesc = [...byYear.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
  return {
    documents: documents.n,
    byAuthority: byAuthorityTop,
    byYear: byYearDesc,
    byFieldCode: [...byCode.entries()].map(([field, m]) => ({ field, counts: bucketSortDescThenKey(m) })),
    fingerprint,
    scannedAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// 批6 · #95 search：流式确定性检索（具名分歧见头注——FTS5 属技术储备原型 legal.db 形态）
// ---------------------------------------------------------------------------

export interface MirrorSearchHit {
  WJBS: string;
  BT: string;
  FWZH: string | null;
  ZDJGMC: string | null;
  GBRQ: string | null;
  SXRQ: string | null;
  score: number;
  /** 命中字段名（title/documentNumber/authority/id）。 */
  matchedIn: string[];
}

export interface MirrorArticleHit {
  wjbs: string;
  contentCode: string;
  snippet: string;
}

export interface MirrorSearchResult {
  q: string;
  scope: 'documents' | 'articles';
  limit: number;
  /** 元数据命中总行数（全量计数，top-limit 出面）。 */
  matched: number;
  items: MirrorSearchHit[];
  /** scope=articles 时：条文命中（行序限量采集 ≤100 后确定性排序）。 */
  articles?: MirrorArticleHit[];
  articlesCollected?: number;
  articlesCapped?: boolean;
  note: string;
}

/** 确定性分词：分隔符切分 + 去非字母数字 + 去重 + 上限 8（技术储备原型 queryTerms 的
 * 概念提升链属 FTS 形态不搬，头注具名）。 */
export function splitSearchTerms(q: string): string[] {
  const terms = q
    .trim()
    .split(/[\s,，。；;、/|（）()【】\[\]《》“”"']+/u)
    .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((t) => Array.from(t).length >= 2);
  return [...new Set(terms)].slice(0, 8);
}

const SEARCH_FIELDS = { title: 4, documentNumber: 3, authority: 2, id: 1 } as const;

/** 命中比较：score 降序 → GBRQ 降序 → WJBS 升序（全确定性，无并列歧义）。 */
function cmpHit(a: MirrorSearchHit, b: MirrorSearchHit): number {
  if (a.score !== b.score) return b.score - a.score;
  const da = a.GBRQ ?? '';
  const db = b.GBRQ ?? '';
  if (da !== db) return db.localeCompare(da);
  return a.WJBS < b.WJBS ? -1 : a.WJBS > b.WJBS ? 1 : 0;
}

function hitOf(header: string[], cells: string[], terms: string[]): MirrorSearchHit | null {
  const col = (name: string): string => {
    const i = header.indexOf(name);
    return i >= 0 ? (cells[i] ?? '').trim() : '';
  };
  const wjbs = col('WJBS');
  const bt = col('BT');
  const fwzh = col('FWZH');
  const zdjgmc = col('ZDJGMC');
  const gbrq = col('GBRQ');
  const sxrq = col('SXRQ');
  const fields: { name: string; text: string; weight: number }[] = [
    { name: 'title', text: bt, weight: SEARCH_FIELDS.title },
    { name: 'documentNumber', text: fwzh, weight: SEARCH_FIELDS.documentNumber },
    { name: 'authority', text: zdjgmc, weight: SEARCH_FIELDS.authority },
    { name: 'id', text: wjbs, weight: SEARCH_FIELDS.id },
  ];
  let score = 0;
  const matchedIn: string[] = [];
  for (const f of fields) {
    const hits = terms.filter((t) => f.text.includes(t)).length;
    if (hits > 0) {
      score += hits * f.weight;
      matchedIn.push(f.name);
    }
  }
  if (score === 0) return null;
  return {
    WJBS: wjbs,
    BT: bt,
    FWZH: fwzh || null,
    ZDJGMC: zdjgmc || null,
    GBRQ: gbrq || null,
    SXRQ: sxrq || null,
    score,
    matchedIn,
  };
}

/** documents CSV 全量流式检索：全量计数 + top-limit 有界保留（不整库进内存）。 */
export async function searchMirrorDocuments(
  root: string,
  terms: string[],
  limit: number,
): Promise<{ matched: number; items: MirrorSearchHit[] }> {
  let matched = 0;
  const top: MirrorSearchHit[] = [];
  await scanCsvRows(root, DOCS_CSV, (header, cells) => {
    const hit = hitOf(header, cells, terms);
    if (!hit) return;
    matched++;
    if (top.length < limit) {
      top.push(hit);
      top.sort(cmpHit);
    } else if (cmpHit(hit, top[top.length - 1]!) < 0) {
      top[top.length - 1] = hit;
      top.sort(cmpHit);
    }
  });
  return { matched, items: top };
}

const ARTICLES_COLLECT_CAP = 100;
const SNIPPET_WINDOW = 160;
const CONTENTS_CSV = 'legal_contents.csv';

function snippetOf(text: string, terms: string[]): string {
  let at = -1;
  for (const t of terms) {
    const i = text.indexOf(t);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) at = 0;
  const start = Math.max(0, at - 40);
  const value = text.slice(start, start + SNIPPET_WINDOW);
  return `${start > 0 ? '…' : ''}${value}${start + SNIPPET_WINDOW < text.length ? '…' : ''}`;
}

/** 条文命中排序：命中词条数降序 → 行序（采集序）升序。 */
function cmpArticle(a: (MirrorArticleHit & { ord: number; hits: number }), b: (MirrorArticleHit & { ord: number; hits: number })): number {
  if (a.hits !== b.hits) return b.hits - a.hits;
  return a.ord - b.ord;
}

/** contents CSV 流式条文检索：按镜像行序限量采集（≤100，确定性）后排序。 */
export async function searchMirrorArticles(
  root: string,
  terms: string[],
  limit: number,
): Promise<{ collected: number; capped: boolean; items: MirrorArticleHit[] }> {
  const collected: (MirrorArticleHit & { ord: number; hits: number })[] = [];
  let ord = 0;
  await scanCsvRows(root, CONTENTS_CSV, (header, cells) => {
    // PIT #74（RV-27）：凑满 cap 即停止读取（visit 返回 false → scanCsvRows
    // 早停+#64 流销毁）——镜像行序前 100 之后的行既不改变 items/collected，
    // 也不改变 capped，继续解码/解析只是纯浪费；结果与全库扫描逐字相同。
    if (collected.length >= ARTICLES_COLLECT_CAP) return false;
    const wjbsCol = header.indexOf('DE_01001');
    const codeCol = header.indexOf('DE_02001');
    const textCol = header.indexOf('DE_02002');
    if (wjbsCol < 0 || textCol < 0) return;
    const text = (cells[textCol] ?? '').trim();
    if (!text) return;
    const hits = terms.filter((t) => text.includes(t)).length;
    if (hits === 0) return;
    if (collected.length >= ARTICLES_COLLECT_CAP) return;
    collected.push({
      wjbs: (cells[wjbsCol] ?? '').trim(),
      contentCode: codeCol >= 0 ? (cells[codeCol] ?? '').trim() : '',
      snippet: snippetOf(text, terms),
      ord: ord++,
      hits,
    });
  });
  const capped = collected.length >= ARTICLES_COLLECT_CAP;
  const items = collected.sort(cmpArticle).slice(0, limit).map(({ wjbs, contentCode, snippet }) => ({ wjbs, contentCode, snippet }));
  return { collected: collected.length, capped, items };
}

// ---------------------------------------------------------------------------
// 批6 · #97/#98 远端更新链（legalData.js 全量移植，桩测形态见头注）
// ---------------------------------------------------------------------------

/** 技术储备原型 license.ts LICENSE_PUBLIC_KEY 同值（Ed25519 SPKI DER hex；清单验签
 * 公钥缺省与技术储备原型字节一致，Config.manifestVerifyKeyHex 可注入测试键）。 */
const DEFAULT_MANIFEST_VERIFY_KEY_HEX =
  '302a300506032b6570032100e401e6b42039e1e4590be666aa7115400576ca2e4043b99aa1efb6c0142d3f7f';
// 品牌中性措辞（legal-block-delta-v1）：本标记为本仓内部格式闸（正本参照源与 lccc 镜像
// 均无此串——2026-11-19 收口轮归零扫描换词，闸语义不变：带 delta 字段的清单 format
// 不匹配即具名拒绝），旧品牌 token 不上车（brand-scan 九词黑名单口径）。
const LEGAL_DELTA_FORMAT = 'legal-block-delta-v1';
const MAX_LEGAL_PACKAGE_BYTES = 3 * 1024 * 1024 * 1024;
const MAX_LEGAL_DATABASE_BYTES = 8 * 1024 * 1024 * 1024;
const LEGAL_UPDATE_FREE_SPACE_MARGIN_BYTES = 512 * 1024 * 1024;
const MIN_LEGAL_DOWNLOAD_TIMEOUT_MS = 15 * 60_000;
const MAX_LEGAL_DOWNLOAD_TIMEOUT_MS = 2 * 60 * 60_000;
const MIN_EXPECTED_DOWNLOAD_BYTES_PER_SECOND = 512 * 1024;

export type LawUpdatePhase = 'idle' | 'checking' | 'available' | 'current' | 'downloading' | 'installing' | 'error';

export interface LawUpdateState {
  phase: LawUpdatePhase;
  dataVersion: string | null;
  latestVersion?: string;
  updateBytes?: number;
  updateDownloadedBytes?: number;
  checkedAt?: string;
  error?: string;
  bundle: { dataVersion: string; documentCount: number; installedAt: string } | null;
  /** #95：镜像切换台账（lccc 路径装完且指纹验证过才切；null=尚无切换，
   * 失败保旧镜像时保留上一次成功切换的台账不动）。 */
  mirror: { root: string; fingerprint: string; documentCount: number; switchedAt: string } | null;
}

export interface SignedLegalManifest {
  schemaVersion: number;
  dataVersion: string;
  documentCount: number;
  packageBytes: number;
  packageUrl: string;
  packageSha256: string;
  databaseBytes?: number;
  databaseSha256: string;
  delta?: {
    format: string;
    baseVersion: string;
    baseSha256: string;
    packageSha256: string;
    packageBytes: number;
    packageUrl: string;
  };
}

// ---------------------------------------------------------------------------
// 批5-03（issue #10 Part B）：lccc 公库 dataset-latest Release 更新链
// （opsBase=技术储备原型 legal-data 服务形态之外的第二个远端形态；四层哈希链核对——
// 公库无签名服务，验签语义具名降级，模块头注消解注记）
// ---------------------------------------------------------------------------

/** lccc dataset-manifest.json 的消费字段面（发布器 schema 子集；禁猜其余语义）。 */
interface LcccDatasetManifest {
  dataset?: { tree_sha256?: string; source_sha256sums_sha256?: string; schema_version?: string };
  release?: { commit_sha?: string; tag?: string; run_id?: string };
  files?: {
    asset_name: string;
    asset_sha256: string;
    asset_size: number;
    raw_sha256?: string;
    raw_size?: number;
    row_count?: number;
    compression?: string;
    source_name?: string;
  }[];
}

/** check 阶段锚定的安装计划（install 消费；url 相对 base 拼）。 */
interface LcccPlan {
  base: string;
  treeSha256: string;
  commitSha: string;
  /** dataset-manifest.dataset.source_sha256sums_sha256（第二层锚；install 落地深核）。 */
  sourceSumsSha256: string;
  /** 待落盘资产（下载→哈希核对→解包/落位）。 */
  assets: { url: string; sha256: string; bytes: number; name: string }[];
  /** 解包核对面（zip 成员 raw_sha256 来自 dataset-manifest 第四层）。 */
  unzip: { zipName: string; rawSha256: string; rawBytes: number | undefined; outName: string }[];
  documentCount: number;
  totalBytes: number;
}

const LCCC_ASSET_NAMES = ['legal_documents.csv.zip', 'legal_contents.csv.zip', 'legal_relations.csv', 'legal_sources.csv', 'SHA256SUMS'] as const;
/** 安装标记（#95 起=指纹过闸后才写，含 source_sha256sums_sha256 锚；serve-entry
 * 重启锚定同值消费——导出防双处字面量漂移）。 */
export const LCCC_MARKER = '.lccc-install.json';

function compareDataVersions(left: string, right: string): number {
  const a = left.split('.').map((part) => Number(part) || 0);
  const b = right.split('.').map((part) => Number(part) || 0);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) < (b[index] || 0) ? -1 : 1;
  }
  return 0;
}

function decodeBase64Url(value: string): Buffer {
  return Buffer.from(value.replaceAll('-', '+').replaceAll('_', '/'), 'base64');
}

/** 签名清单验签（legalData.js verifyLegalManifest EXACT 移植；错误消息原文
 * 保留——技术储备原型 IPC throw 语义 → HTTP 具名 400）。 */
export function verifyLegalManifest(token: string, verifyKeyHex = DEFAULT_MANIFEST_VERIFY_KEY_HEX): SignedLegalManifest {
  const fail = (message: string): RuntimeApiError => new RuntimeApiError('validation_error', message, 400);
  const parts = token.split('.');
  const [payloadPart, signaturePart, extra] = parts;
  if (!payloadPart || !signaturePart || extra) throw fail('法规更新清单格式无效');
  const payload = decodeBase64Url(payloadPart);
  const signature = decodeBase64Url(signaturePart);
  const publicKey = createPublicKey({ key: Buffer.from(verifyKeyHex, 'hex'), format: 'der', type: 'spki' });
  if (!cryptoVerify(null, payload, publicKey, signature)) throw fail('法规更新清单签名无效');
  const manifest = JSON.parse(payload.toString('utf8')) as SignedLegalManifest;
  if (
    manifest.schemaVersion !== 1 ||
    !/^\d{8}\.\d+$/.test(manifest.dataVersion) ||
    !Number.isSafeInteger(manifest.documentCount) ||
    manifest.documentCount < 1 ||
    !Number.isSafeInteger(manifest.packageBytes) ||
    manifest.packageBytes < 1 ||
    manifest.packageBytes > MAX_LEGAL_PACKAGE_BYTES ||
    (!(/^https:\/\//.test(manifest.packageUrl) || /^\/[A-Za-z0-9/_\-.]+$/.test(manifest.packageUrl))) ||
    !/^[a-f0-9]{64}$/.test(manifest.packageSha256) ||
    (manifest.databaseBytes !== undefined &&
      (!Number.isSafeInteger(manifest.databaseBytes) || manifest.databaseBytes < 1 || manifest.databaseBytes > MAX_LEGAL_DATABASE_BYTES)) ||
    !/^[a-f0-9]{64}$/.test(manifest.databaseSha256)
  ) {
    throw fail('法规更新清单字段无效');
  }
  const delta = manifest.delta;
  if (
    delta &&
    (delta.format !== LEGAL_DELTA_FORMAT ||
      !/^\d{8}\.\d+$/.test(delta.baseVersion) ||
      compareDataVersions(delta.baseVersion, manifest.dataVersion) >= 0 ||
      !/^[a-f0-9]{64}$/.test(delta.baseSha256) ||
      !/^[a-f0-9]{64}$/.test(delta.packageSha256) ||
      !Number.isSafeInteger(delta.packageBytes) ||
      delta.packageBytes < 1 ||
      delta.packageBytes > MAX_LEGAL_PACKAGE_BYTES ||
      !manifest.databaseBytes ||
      !(typeof delta.packageUrl === 'string' && (/^https:\/\//.test(delta.packageUrl) || /^\/[A-Za-z0-9/_\-.]+$/.test(delta.packageUrl))))
  ) {
    throw fail('法规增量更新清单字段无效');
  }
  return manifest;
}

function legalDataDownloadTimeoutMs(packageBytes: number): number {
  const estimated = Math.ceil(packageBytes / MIN_EXPECTED_DOWNLOAD_BYTES_PER_SECOND) * 1000;
  return Math.min(MAX_LEGAL_DOWNLOAD_TIMEOUT_MS, Math.max(MIN_LEGAL_DOWNLOAD_TIMEOUT_MS, estimated));
}

function legalDataRequiredFreeBytes(packageBytes: number, databaseBytes: number): number {
  return packageBytes + databaseBytes + LEGAL_UPDATE_FREE_SPACE_MARGIN_BYTES;
}

interface HashMeterResult {
  bytes: number;
  sha256: string;
}

/** legalData.js hashMeter EXACT 移植（边流边哈希 + 安全上限）。 */
function hashMeter(maxBytes = Number.POSITIVE_INFINITY, onProgress?: (bytes: number) => void): {
  stream: Transform;
  result: () => HashMeterResult;
} {
  const hash = createHash('sha256');
  let bytes = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        callback(new Error(`法规数据超过安全上限：${maxBytes} 字节`));
        return;
      }
      hash.update(chunk);
      onProgress?.(bytes);
      callback(null, chunk);
    },
  });
  return { stream, result: () => ({ bytes, sha256: hash.digest('hex') }) };
}

/** 库校验（legalData.js validateDatabase EXACT 移植：integrity + 版本 + 计数）。 */
function validateBundleDatabase(filePath: string, expectedVersion?: string, expectedDocumentCount?: number): void {
  const fail = (message: string): RuntimeApiError => new RuntimeApiError('validation_error', message, 400);
  const db = new Database(filePath, { readonly: true, fileMustExist: true });
  try {
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw fail('法规数据库完整性校验失败');
    const schema = Number(db.prepare("SELECT value FROM legal_meta WHERE key = 'schema_version'").pluck().get());
    const version = String(db.prepare("SELECT value FROM legal_meta WHERE key = 'data_version'").pluck().get() || '');
    if (schema !== 1 || (expectedVersion && version !== expectedVersion)) throw fail('法规数据库版本不匹配');
    const documentCount = Number(db.prepare('SELECT COUNT(*) FROM legal_document').pluck().get());
    if (expectedDocumentCount !== undefined && documentCount !== expectedDocumentCount) {
      throw fail(`法规数据库文档数量与更新清单不一致：清单 ${expectedDocumentCount}，实际 ${documentCount}`);
    }
  } finally {
    db.close();
  }
}

type FetchError = Error & { retryable?: boolean; status?: number };

// ---------------------------------------------------------------------------
// 批3-01 · #3④ 法规/研究域 8 工具执行面（EXACT-NAME 工具族的 runtime 侧载体）
// search_laws 族接既有镜像检索面（#95）；条文全文/沿革/研究记录三面为本批
// 新建（I-1 模块段尾追加）。工具执行器在 tools/firstparty-tools.ts（juscite-gui
// MCP server 进程），经本模块 HTTP 面调用——检索真源仍是 lccc 镜像，零第二份
// 数据。
// ---------------------------------------------------------------------------

/** contents CSV 单行投影（DE_01001=WJBS / DE_02001=条号 / DE_02002=正文，
 * 列义与 searchMirrorArticles 同源）。 */
export interface LawArticleRow {
  wjbs: string;
  contentCode: string;
  text: string;
}

/** documents CSV :id 解析：WJBS（首列主键）与标题 BT 精确等值双匹配（一次流式
 * 扫描内同时比较，先 WJBS 命中先停；两值都未命中 = undefined，不猜）。
 * WJBS 双形匹配（issue #10 同款）：调用方给前缀形或裸 31 位码都能命中——
 * 真镜像 documents.WJBS=「1.2.156.3005.6-<31位>」前缀形、contents.DE_01001/
 * search articles 命中面=裸码形，跨面组合（articles 命中 → :id 回查元数据）
 * 需要双形互认；全部是确定性字节比对，零语义赋值。 */
export function findDocumentByKey(root: string, key: string): Promise<Record<string, string> | undefined> {
  return new Promise((resolve, reject) => {
    const input = createReadStream(join(root, DOCS_CSV), { encoding: 'utf8' }); // #64：早停路径显式 destroy（引用保留）
    const rl = createInterface({ input, crlfDelay: Infinity });
    const asm = new CsvLineAssembler();
    let header: string[] | null = null;
    let first = true;
    let done = false;
    let found: Record<string, string> | undefined;
    const keyBody = key.startsWith(WJBS_PREFIX) ? key.slice(WJBS_PREFIX.length) : key;
    const keyPrefixed = key.startsWith(WJBS_PREFIX) ? key : WJBS_PREFIX + key;
    rl.on('line', (line) => {
      if (done) return;
      const { logical } = asm.push(first ? line.replace(/^\uFEFF/, '') : line);
      if (logical === null) return;
      if (first) {
        first = false;
        header = parseCsvLine(logical);
        return;
      }
      if (!logical.includes(key) && !logical.includes(keyBody)) return; // 粗筛：子串都不含必不精确等值
      const cells = parseCsvLine(logical);
      const wjbs = (cells[0] ?? '').trim();
      const btCol = header!.indexOf('BT');
      const bt = btCol >= 0 ? (cells[btCol] ?? '').trim() : '';
      if (wjbs === key || wjbs === keyBody || wjbs === keyPrefixed || (bt !== '' && bt === key)) {
        const row: Record<string, string> = {};
        for (let i = 0; i < header!.length; i++) row[header![i]!] = cells[i] ?? '';
        found = row;
        done = true;
        rl.close();
        rl.emit('close');
        input.destroy();
      }
    });
    rl.on('close', () => {
      if (!done) done = true;
      resolve(found);
    });
    rl.on('error', (err) => {
      input.destroy();
      reject(err);
    });
  });
}

/** 条文全文读取：contents CSV 流式按 WJBS 过滤（可选条号集合二次过滤）。
 * codes 在场时单遍全扫以给出 missing（找不到即缺，如实报告不编造——engine
 * laws 包 corpus_articles 同款纪律）；缺省时按行序限量出面。
 * WJBS 双形匹配（issue #10：真实镜像 contents.DE_01001=裸 31 位码，而 documents
 * .WJBS=「1.2.156.3005.6-<31位>」前缀形——单形比对在真镜像上恒不命中，probe-c3-
 * law-library 随包子集段实证后修复；合成夹具自洽前缀形仍兼容）。 */
export function readMirrorArticles(
  root: string,
  wjbs: string,
  options: { codes?: readonly string[]; limit?: number } = {},
): Promise<{ articles: LawArticleRow[]; missing: string[]; total: number; capped: boolean }> {
  const codes = (options.codes ?? []).filter((c) => c.trim());
  const codeSet = new Set(codes);
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 10), 1), 50);
  const wjbsBody = wjbs.startsWith(WJBS_PREFIX) ? wjbs.slice(WJBS_PREFIX.length) : '';
  return new Promise((resolve, reject) => {
    const rows: LawArticleRow[] = [];
    const found = new Set<string>();
    let total = 0;
    scanCsvRows(root, CONTENTS_CSV, (header, cells) => {
      const wjbsCol = header.indexOf('DE_01001');
      const codeCol = header.indexOf('DE_02001');
      const textCol = header.indexOf('DE_02002');
      if (wjbsCol < 0 || textCol < 0) return false; // 表头无主键列 = 镜像形态缺失，空面
      const cell = (cells[wjbsCol] ?? '').trim();
      if (cell !== wjbs && cell !== wjbsBody) return;
      const contentCode = codeCol >= 0 ? (cells[codeCol] ?? '').trim() : '';
      const text = (cells[textCol] ?? '').trim();
      if (!text) return;
      if (codeSet.size > 0 && !codeSet.has(contentCode)) return;
      total += 1;
      found.add(contentCode);
      if (rows.length < limit) rows.push({ wjbs, contentCode, text });
      // 继续扫描（visit 返回 false 才停）：total/missing 必须全量口径，批量
      // 条号要逐行对齐 codeSet——提前停会漏报 found/total（首跑实证）。
    })
      .then(() => {
        resolve({
          articles: rows,
          missing: codes.filter((c) => !found.has(c)),
          total,
          capped: total > rows.length,
        });
      })
      .catch(reject);
  });
}

/** relations CSV 沿革读取：lccc legal_relations.csv 现形态=表头 DE_03001..DE_03004
 * 零数据行（2026-11-20 本机实测）；GB/T 数据元语义不猜测（facets 同款纪律），
 * 匹配口径=行内任意单元格含 WJBS 子串（前缀/裸码双形，issue #10 同款；
 * 确定性、零语义赋值），≤50 行限量。 */
export function readMirrorRelations(
  root: string,
  wjbs: string,
): Promise<{ header: string[]; relations: Record<string, string>[]; capped: boolean }> {
  const RELATIONS_CAP = 50;
  const wjbsBody = wjbs.startsWith(WJBS_PREFIX) ? wjbs.slice(WJBS_PREFIX.length) : '';
  return new Promise((resolve, reject) => {
    const rows: Record<string, string>[] = [];
    let header: string[] = [];
    let capped = false;
    scanCsvRows(root, 'legal_relations.csv', (h, cells) => {
      header = h;
      if (capped) return;
      if (!cells.some((c) => c.includes(wjbs) || (wjbsBody !== '' && c.includes(wjbsBody)))) return;
      if (rows.length >= RELATIONS_CAP) {
        capped = true;
        return;
      }
      const row: Record<string, string> = {};
      for (let i = 0; i < h.length; i++) row[h[i]!] = cells[i] ?? '';
      rows.push(row);
    })
      .then(() => resolve({ header, relations: rows, capped }))
      .catch(reject);
  });
}

// ---------------------------------------------------------------------------
// 批5-01 · 效力判定核心（statute_validity.py + lccc_consumer 冻结面逻辑转写；
// 数据源=documents CSV 行投影，纯函数导出供探针直测）
// ---------------------------------------------------------------------------

/** SXX/DE_01018 效力状态码闭集（lccc_consumer.py:47-53 冻结面 EFFECT_CODES
 * 常量照抄：5 值 01-05；GB/T 数据元语义以冻结面为准，不自行赋义）。 */
export const EFFECT_CODES: Record<string, string> = {
  '01': '有效',
  '02': '尚未施行',
  '03': '已修改',
  '04': '已废止',
  '05': '已失效',
};
/** 已被替代/不再现行的状态码（lccc_consumer.py:55 冻结面照抄：时点窗口无
 * SHXRQ 时不可定窗口）。 */
const SUPERSEDED_CODES = new Set(['03', '04', '05']);
/** 替代链具名缺省（legal_relations 现为空表；E22 冻结面 v1.0 原样）。 */
export const REPLACEMENT_UNKNOWN_REASON =
  'legal_relations 空表（lccc 唯一镜像现形态：替代链数据缺，恒 unknown 不编造）';

const WJBS_PREFIX = '1.2.156.3005.6-';
const WJBS_BODY_RE = /^\d{31}$/;
const DATE8_RE = /^\d{8}$/;

export interface EffectivityCheck { name: string; result: 'pass' | 'fail'; detail: string }

export interface EffectivityResult {
  identifier: string;
  found: boolean;
  title: string | null;
  status_code: string | null;
  status_label: string;
  in_force_window: 'yes' | 'no' | 'unknown';
  signs_current: boolean;
  replacement: 'unknown';
  replacement_reason: string;
  text_permission: 'unknown';
  checks: EffectivityCheck[];
  reasons: string[];
  timepoint_positioned: boolean;
  /** 具名不搬注记：F64 付费/web 降级链与 text_permission 渠道分类不在主仓形态。 */
  note: string;
}

/** documents 行 → 效力核对（lccc_consumer.resolve_effectivity :260-391 判定
 * 骨架逐条转写；as_of=null 时窗口恒 unknown，SXX=01 仅基线状态不签任意时点现行）。 */
export function resolveEffectivityFromRow(doc: Record<string, string>, asOf: string | null): EffectivityResult {
  const wjbs = (doc.WJBS ?? '').trim();
  const result: EffectivityResult = {
    identifier: wjbs,
    found: true, // 调用方已经 findDocumentByKey 命中本行才进入本函数
    title: doc.BT ?? null,
    status_code: null,
    status_label: 'unknown',
    in_force_window: 'unknown',
    signs_current: false,
    replacement: 'unknown',
    replacement_reason: REPLACEMENT_UNKNOWN_REASON,
    text_permission: 'unknown',
    checks: [],
    reasons: [],
    timepoint_positioned: asOf !== null,
    note: '主仓形态=lccc 唯一镜像本地段：F64 付费/web 降级链与 text_permission 渠道分类具名不搬；效力判定骨架=lccc_consumer 冻结面 resolve_effectivity 转写',
  };
  const checks = result.checks;
  const reasons = result.reasons;
  const check = (name: string, ok: boolean, detail = ''): boolean => {
    checks.push({ name, result: ok ? 'pass' : 'fail', detail });
    return ok;
  };

  const body = wjbs.startsWith(WJBS_PREFIX) ? wjbs.slice(WJBS_PREFIX.length) : '';
  if (!check('identifier_format', WJBS_BODY_RE.test(body), wjbs)) {
    reasons.push('INVALID_WJBS_FORMAT');
    return result;
  }
  const gbrq = (doc.GBRQ ?? '').trim();
  const sxx = (doc.SXX ?? '').trim();
  const de01018 = (doc.DE_01018 ?? '').trim();
  const sxrq = (doc.SXRQ ?? '').trim();
  const shxrq = (doc.SHXRQ ?? '').trim();

  const hasCode = !!body;
  check('has_gb_file_code', hasCode, hasCode ? body : 'DE_01001 empty');
  const codeOk = hasCode && body === (doc.DE_01001 ?? '').trim();
  if (hasCode) check('wjbs_body_matches_de01001', codeOk);
  if (hasCode && codeOk) check('code_promulgation_date_matches_gbrq', body.slice(14, 22) === gbrq, `${body.slice(14, 22)} vs ${gbrq}`);
  const statusAgree = sxx === de01018 && sxx in EFFECT_CODES;
  check('sxx_matches_de01018', sxx === de01018, `${sxx} vs ${de01018}`);
  check('sxx_in_effect_codes', sxx in EFFECT_CODES, sxx);
  const datesOk = [gbrq, sxrq, shxrq].every((v) => !v || DATE8_RE.test(v));
  check('date_fields_wellformed', datesOk, `GBRQ=${gbrq} SXRQ=${sxrq} SHXRQ=${shxrq}`);

  const structural = hasCode && codeOk && body.slice(14, 22) === gbrq && statusAgree && datesOk;
  // 状态标签仅在 SXX/DE_01018 一致时采信；冲突时标签也不可信
  if (statusAgree) {
    result.status_code = sxx;
    result.status_label = EFFECT_CODES[sxx]!;
  }

  if (!structural) {
    if (!hasCode) reasons.push('NO_GB_FILE_CODE_SCOPE_GAP');
    else if (!codeOk) reasons.push('WJBS_BODY_MISMATCH');
    else if (body.slice(14, 22) !== gbrq) reasons.push('CODE_DATE_VS_GBRQ_CONFLICT');
    else if (!statusAgree) reasons.push('SXX_VS_DE01018_CONFLICT');
    else reasons.push('DATE_FIELD_MALFORMED');
    return result; // status_label 仍返回，但窗口/现行一律 unknown
  }

  if (asOf !== null) {
    if (!DATE8_RE.test(asOf)) {
      reasons.push('AS_OF_MALFORMED');
      return result;
    }
    if (!sxrq) {
      reasons.push('NO_EFFECTIVE_DATE_WINDOW_UNKNOWN');
      return result;
    }
    let window: 'yes' | 'no' = sxrq <= asOf ? 'yes' : 'no';
    if (window === 'yes') {
      if (shxrq && asOf >= shxrq) {
        window = 'no';
      } else if (sxx === '02') {
        // 尚未施行但按自身日期已到施行日：数据滞后冲突→unknown
        reasons.push('STATUS_WINDOW_CONFLICT_NOT_YET_IN_FORCE');
        result.in_force_window = 'unknown';
        return result;
      } else if (SUPERSEDED_CODES.has(sxx) && !shxrq) {
        // 已修改/废止/失效但行内无失效日期：被替代时点不可定
        reasons.push('SUPERSEDED_WITHOUT_EXPIRY_DATE_WINDOW_UNKNOWN');
        result.in_force_window = 'unknown';
        return result;
      }
    }
    result.in_force_window = window;
    result.signs_current = sxx === '01' && window === 'yes';
    if (sxx === '01' && window === 'no') reasons.push('BEFORE_EFFECTIVE_DATE_AT_AS_OF');
  } else {
    // 未问时点：SXX=01 只说明基线状态，不单独签「现行于任意时点」
    result.signs_current = sxx === '01';
  }
  return result;
}

export type CitationDecision = 'ALLOWED' | 'BLOCKED' | 'UNKNOWN';

export interface CitationGateResult {
  identifier: string;
  decision: CitationDecision;
  code: string;
  status_label: string | null;
  in_force_window: 'yes' | 'no' | 'unknown' | null;
  signs_current: boolean;
  replacement: 'unknown';
  replacement_reason: string;
  reasons: string[];
}

/** F69 引证闸（statute_validity.py citation_gate :198-278 决策树逐条转写）：
 * ALLOWED 仅当定位成功+结构核对全过+状态=有效+as_of 窗口内；BLOCKED 已废止/
 * 已修改/已失效（恒不许引）或窗口明确未到；UNKNOWN 缺 as_of/缺编码/冲突/
 * 窗口不可定——fail-closed 不签现行。 */
export function citationGateFromRow(doc: Record<string, string>, asOf: string | null): CitationGateResult {
  const gate = (basis: EffectivityResult, decision: CitationDecision, code: string, reasons: string[]): CitationGateResult => ({
    identifier: basis.identifier,
    decision,
    code,
    status_label: basis.status_label,
    in_force_window: basis.in_force_window,
    signs_current: basis.signs_current === true && decision === 'ALLOWED',
    replacement: basis.replacement,
    replacement_reason: basis.replacement_reason,
    reasons,
  });
  if (asOf === null) {
    // 缺适用时点：不签现行（fail-closed）。仍回读基线定位供上下文。
    const basis = resolveEffectivityFromRow(doc, null);
    return gate(basis, 'UNKNOWN', 'AS_OF_REQUIRED_FAIL_CLOSED', ['缺适用时点（as_of）：时点定位不可做，不签现行']);
  }
  const basis = resolveEffectivityFromRow(doc, asOf);
  const reasons = [...basis.reasons];
  const status = basis.status_label;
  const window = basis.in_force_window;
  const structuralOk = basis.checks.every((c) => c.result === 'pass');

  if (!basis.found) {
    return gate(basis, 'UNKNOWN', `NOT_FOUND_UNKNOWN:${reasons[0] ?? 'LOCAL_FACE_NOT_FOUND'}`, reasons);
  }
  if (!structuralOk) {
    // 缺编码/码体冲突/日期字段畸形等结构缺口 → unknown 不签现行
    return gate(basis, 'UNKNOWN', `FACE_STRUCTURAL_GAP_FAIL_CLOSED:${reasons[0] ?? 'STRUCTURAL'}`, reasons);
  }
  if (reasons.includes('AS_OF_MALFORMED')) {
    return gate(basis, 'UNKNOWN', 'AS_OF_MALFORMED_FAIL_CLOSED', reasons);
  }
  if (status === '已废止') {
    return gate(basis, 'BLOCKED', 'ABOLISHED_NOT_CITABLE', [...reasons, '被废除检索到也不许引（F69 引证闸原样）']);
  }
  if (status === '已修改' || status === '已失效') {
    return gate(basis, 'BLOCKED', 'SUPERSEDED_NOT_CITABLE', [...reasons, '已被替代版本提示=unknown；被替代检索到也不许引']);
  }
  if (status === 'unknown') {
    return gate(basis, 'UNKNOWN', 'STATUS_UNKNOWN_FAIL_CLOSED', reasons);
  }
  if (status === '尚未施行') {
    if (window === 'unknown') {
      return gate(basis, 'UNKNOWN', 'STATUS_WINDOW_CONFLICT_FAIL_CLOSED', reasons);
    }
    return gate(basis, 'BLOCKED', 'NOT_YET_IN_FORCE_AT_AS_OF', reasons);
  }
  // status == '有效'（SXX=01 且 SXX==DE_01018 一致）
  if (window === 'unknown') {
    return gate(basis, 'UNKNOWN', 'WINDOW_UNKNOWN_FAIL_CLOSED', reasons);
  }
  if (window === 'no') {
    const extra = reasons.includes('BEFORE_EFFECTIVE_DATE_AT_AS_OF') ? [] : ['BEFORE_EFFECTIVE_DATE_AT_AS_OF'];
    return gate(basis, 'BLOCKED', 'NOT_YET_IN_FORCE_AT_AS_OF', [...reasons, ...extra]);
  }
  // window == yes 且状态有效 → 时点现行可引
  return gate(basis, 'ALLOWED', 'CURRENT_IN_FORCE_CITABLE', reasons);
}

// ---- 研究记录存储（文件式 JSON，<dataDir>/modules/juscite.law.library/research-records/）----

/** 研究记录（juscite-statute-research 工作流载体：事实/争点/计划/发现/候选池/
 * 已存正文/待核问题/下一步；原始问题 question 建后不可改写）。 */
export interface ResearchRecord {
  id: string;
  title: string | null;
  question: string | null;
  createdAt: string;
  updatedAt: string;
  facts: { known: string[]; unknown: string[] };
  issues: string[];
  plan: string[];
  notes: { at: string; text: string }[];
  candidates: { lawId: string; title?: string; articleNo?: string; query?: string; status: 'unread' | 'read' | 'inapplicable'; savedAt: string }[];
  passages: Record<string, { title?: string; articles: { code: string; text: string }[]; savedAt: string }>;
  questions: string[];
  nextSteps: string[];
}

const RECORD_ID_RE = /^rr_[A-Za-z0-9-]{6,64}$/;

/** 研究记录读写存储（每记录一个 JSON 文件；写 = 原子 tmp+rename）。 */
export class ResearchRecordStore {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  private pathOf(id: string): string {
    if (!RECORD_ID_RE.test(id)) throw new RuntimeApiError('validation_error', `research record id must match ${RECORD_ID_RE.source}`, 400);
    return join(this.dir, `${id}.json`);
  }

  create(input: { title?: unknown; question?: unknown } = {}): ResearchRecord {
    const now = new Date().toISOString();
    const record: ResearchRecord = {
      id: `rr_${randomUUID()}`,
      title: typeof input.title === 'string' && input.title.trim() ? input.title.trim() : null,
      question: typeof input.question === 'string' && input.question.trim() ? input.question.trim() : null,
      createdAt: now,
      updatedAt: now,
      facts: { known: [], unknown: [] },
      issues: [],
      plan: [],
      notes: [],
      candidates: [],
      passages: {},
      questions: [],
      nextSteps: [],
    };
    this.write(record);
    return record;
  }

  get(id: string): ResearchRecord {
    const raw = readFileSync(this.pathOf(id), 'utf8');
    try {
      return JSON.parse(raw) as ResearchRecord;
    } catch {
      throw new RuntimeApiError('internal_error', `research record file is not valid JSON: ${id}`, 500);
    }
  }

  patch(id: string, patch: Record<string, unknown>): ResearchRecord {
    const record = this.get(id);
    if (patch.question !== undefined && patch.question !== record.question) {
      throw new RuntimeApiError('validation_error', 'research record question is immutable (原始问题不可改写)', 400);
    }
    if (patch.id !== undefined && patch.id !== id) {
      throw new RuntimeApiError('validation_error', 'research record id is immutable', 400);
    }
    const next: ResearchRecord = { ...record };
    const writable = next as unknown as Record<string, unknown>;
    for (const key of ['title', 'facts', 'issues', 'plan', 'notes', 'candidates', 'passages', 'questions', 'nextSteps'] as const) {
      if (patch[key] !== undefined) writable[key] = patch[key];
    }
    next.updatedAt = new Date().toISOString();
    this.write(next);
    return next;
  }

  /** 已存正文分页读（juscite-statute-research 口径：law_ids 过滤 + max_chars
   * 预算 + offset 续页；nextOffset 非空 = 非全文）。 */
  readArticles(id: string, options: { lawIds?: readonly string[]; maxChars?: number; offset?: number } = {}): {
    lawIds: string[];
    content: string;
    nextOffset: number | null;
    totalChars: number;
  } {
    const record = this.get(id);
    const wanted = (options.lawIds ?? []).filter((s) => s.trim());
    const keys = Object.keys(record.passages).filter((k) => wanted.length === 0 || wanted.includes(k));
    const maxChars = Math.min(Math.max(Math.floor(options.maxChars ?? 40_000), 200), 200_000);
    const offset = Math.max(Math.floor(options.offset ?? 0), 0);
    const chunks: string[] = [];
    for (const key of keys) {
      const passage = record.passages[key]!;
      chunks.push(`《${passage.title ?? key}》[${key}]`);
      for (const article of passage.articles) chunks.push(`${article.code || '（无条号）'}\n${article.text}`);
    }
    const full = chunks.join('\n\n');
    const content = full.slice(offset, offset + maxChars);
    const nextOffset = offset + maxChars < full.length ? offset + maxChars : null;
    return { lawIds: keys, content, nextOffset, totalChars: full.length };
  }

  /** 结果池内二次检索重排（juscite-statute-research 红线：只在已保存的结果池
   * 内，不回全库）。确定性评分 = 查询词在标题(×2)/已存正文(×1)/候选 query
   * (×1) 的命中计数，稳定同分保持池序。 */
  refine(id: string, queries: readonly string[], topK = 10): {
    queries: string[];
    poolSize: number;
    ranked: { lawId: string; title?: string; score: number; hits: string[]; status: string }[];
  } {
    const record = this.get(id);
    const terms: string[] = [];
    for (const query of queries.slice(0, 5)) {
      for (const term of splitSearchTerms(String(query))) {
        if (!terms.includes(term)) terms.push(term);
      }
    }
    if (terms.length === 0) {
      throw new RuntimeApiError('validation_error', 'refine needs at least one usable query term', 400);
    }
    const pool = new Map<string, { title?: string; query?: string; status: string }>();
    for (const c of record.candidates) {
      pool.set(c.lawId, { title: c.title, query: c.query, status: c.status });
    }
    for (const [lawId, passage] of Object.entries(record.passages)) {
      if (!pool.has(lawId)) pool.set(lawId, { title: passage.title, status: 'read' });
    }
    const lowerText = (lawId: string): string => {
      const p = record.passages[lawId];
      return p ? p.articles.map((a) => a.text).join('\n').toLowerCase() : '';
    };
    const ranked = [...pool.entries()].map(([lawId, entry], ord) => {
      const hits: string[] = [];
      let score = 0;
      const title = entry.title ?? '';
      const text = lowerText(lawId);
      const query = entry.query ?? '';
      for (const term of terms) {
        const lt = term.toLowerCase();
        if (title.toLowerCase().includes(lt)) {
          score += 2;
          if (!hits.includes(term)) hits.push(term);
        }
        if (text.includes(lt)) {
          score += 1;
          if (!hits.includes(term)) hits.push(term);
        }
        if (query.toLowerCase().includes(lt)) {
          score += 1;
          if (!hits.includes(term)) hits.push(term);
        }
      }
      return { lawId, title, score, hits, status: entry.status, ord };
    });
    const k = Math.min(Math.max(Math.floor(topK), 1), 20);
    return {
      queries: terms,
      poolSize: pool.size,
      ranked: ranked
        .sort((a, b) => b.score - a.score || a.ord - b.ord)
        .slice(0, k)
        .map(({ lawId, title, score, hits, status }) => ({ lawId, title, score, hits, status })),
    };
  }

  /** 把条文原文存进记录（工具原文由程序自动保存的落点；get_law_article(s)
   * 带 recordId 调用时由执行器回写）。 */
  savePassages(id: string, lawId: string, title: string | undefined, articles: readonly { contentCode: string; text: string }[]): void {
    const record = this.get(id);
    record.passages = {
      ...record.passages,
      [lawId]: {
        ...(title ? { title } : {}),
        articles: articles.map((a) => ({ code: a.contentCode, text: a.text })),
        savedAt: new Date().toISOString(),
      },
    };
    const autoNote = { at: new Date().toISOString(), text: `saved ${articles.length} article(s) of 《${title ?? lawId}》[${lawId}]` };
    record.notes = [...record.notes, autoNote];
    record.updatedAt = autoNote.at;
    this.write(record);
  }

  private write(record: ResearchRecord): void {
    mkdirSync(this.dir, { recursive: true });
    const tmp = join(this.dir, `.${record.id}.${process.pid}.tmp`);
    writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8');
    renameSync(tmp, this.pathOf(record.id));
  }
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface LawLibraryModuleHandle {
  module: RuntimeModule;
  anchors: MirrorAnchorStore;
  mirrorRoot(): string | undefined;
  /** 批6：远端更新链出站的 M21 离线闸注入（装配段在 airplane 之后回接）。 */
  setIsOffline(fn: (() => boolean) | undefined): void;
  /** 批6：更新状态面快照（探针直读用）。 */
  updateState(): LawUpdateState;
}

/** 工厂：deps.dbPath = 模块自有 DB；deps.mirrorRoot = lccc 镜像根（Config
 * 初值，缺省 = 模块起但面 fail-closed unavailable）；deps.opsBase = 远端更新
 * 链出口（缺省 = update 三面 503 fail-closed）；deps.manifestVerifyKeyHex =
 * 清单验签公钥（缺省 = 技术储备原型 LICENSE_PUBLIC_KEY 同值）。 */
export function createLawLibraryModule(deps: {
  dbPath: string;
  mirrorRoot?: string;
  opsBase?: string;
  manifestVerifyKeyHex?: string;
  /** 批5-03（issue #10 Part B）：lccc 公库 dataset-latest Release 基址（env
   * 聚合于 serve-entry；设置后 update 面 check/install 走公库发布件路径）。 */
  lcccReleaseBase?: string;
}): LawLibraryModuleHandle {
  const anchors = new MirrorAnchorStore(deps.dbPath);
  let mirrorRoot = deps.mirrorRoot;
  let opsBase = deps.opsBase;
  let lcccReleaseBase: string | undefined = deps.lcccReleaseBase?.trim().replace(/\/+$/, '') || undefined;
  let verifyKeyHex = deps.manifestVerifyKeyHex ?? DEFAULT_MANIFEST_VERIFY_KEY_HEX;
  let isOffline: (() => boolean) | undefined;
  const bundleRoot = join(dirname(deps.dbPath), 'bundle');
  /** lccc 全量更新链落点（issue #10 Part B：镜像布局=4 CSV+SHA256SUMS+清单，
   * 落 <dataDir>/modules/law-mirror/——lccc 唯一镜像仍为事实源，本目录只是
   * 镜像的「本机承载位」；install 语义=原子换目录（.bak 回滚）。 */
  const lcccMirrorDir = join(dirname(deps.dbPath), 'law-mirror');

  // ---- #97/#98 更新状态机（技术储备原型 snap 内存语义同款：不落库） ----
  let pendingManifest: SignedLegalManifest | null = null;
  /** lccc 发布件计划（issue #10：check 阶段锚定，install 阶段消费；形状见 LcccPlan）。 */
  let pendingLcccPlan: LcccPlan | null = null;
  let updatePhase: LawUpdatePhase = 'idle';
  let updateError: string | undefined;
  let latestVersion: string | undefined;
  let checkedAt: string | undefined;
  let updateBytes: number | undefined;
  let updateDownloadedBytes: number | undefined;
  let dataVersion: string | null = null;
  let bundle: LawUpdateState['bundle'] = null;
  let mirrorLedger: LawUpdateState['mirror'] = null;

  function updateState(): LawUpdateState {
    return {
      phase: updatePhase,
      dataVersion,
      ...(latestVersion !== undefined ? { latestVersion } : {}),
      ...(updateBytes !== undefined ? { updateBytes } : {}),
      ...(updateDownloadedBytes !== undefined ? { updateDownloadedBytes } : {}),
      ...(checkedAt !== undefined ? { checkedAt } : {}),
      ...(updateError !== undefined ? { error: updateError } : {}),
      bundle,
      mirror: mirrorLedger,
    };
  }

  function setUpdateState(patch: Partial<LawUpdateState>): LawUpdateState {
    updatePhase = patch.phase ?? updatePhase;
    updateError = 'error' in patch ? patch.error : updateError;
    latestVersion = 'latestVersion' in patch ? patch.latestVersion : latestVersion;
    checkedAt = 'checkedAt' in patch ? patch.checkedAt : checkedAt;
    updateBytes = 'updateBytes' in patch ? patch.updateBytes : updateBytes;
    updateDownloadedBytes = 'updateDownloadedBytes' in patch ? patch.updateDownloadedBytes : updateDownloadedBytes;
    if ('dataVersion' in patch && patch.dataVersion !== undefined) dataVersion = patch.dataVersion;
    if ('bundle' in patch) bundle = patch.bundle ?? bundle;
    if ('mirror' in patch) mirrorLedger = patch.mirror ?? mirrorLedger;
    return updateState();
  }

  const requireUpdateChain = (): string => {
    if (!opsBase) {
      throw new RuntimeApiError(
        'capability_unavailable',
        'law library remote update chain is not configured (lccc is the sole mirror entry; set Config.opsBase to enable laws:update:check/install)',
        503,
      );
    }
    return opsBase;
  };

  const requireOutbound = (): void => {
    if (isOffline?.()) {
      throw new RuntimeApiError('policy_blocked', 'airplane mode: law library update outbound blocked', 403);
    }
  };

  /** #97 checkForUpdate（legalData.js 语义移植：下载/安装态幂等返回；其余错
   * 误收敛为 phase=error 状态面而非 throw——技术储备原型 IPC 状态机同款）。
   * lccc 分支（issue #10 Part B）：lcccReleaseBase 在场时走公库 dataset-latest
   * Release——release-SHA256SUMS → dataset-manifest.json 第一/二层核对；
   * SHA256SUMS→文件 两层在 install 阶段逐条核对。版本语义=tree_sha256
   * （内容派生；与技术储备原型 semver 比较不同形，同值=current）。 */
  async function checkForUpdate(): Promise<LawUpdateState> {
    if (updatePhase === 'downloading' || updatePhase === 'installing') return updateState();
    if (lcccReleaseBase) return checkForUpdateLccc();
    const base = requireUpdateChain();
    requireOutbound();
    setUpdateState({ phase: 'checking', error: undefined, updateBytes: undefined, updateDownloadedBytes: undefined });
    try {
      const response = await fetch(`${base}/legal-data/latest?current=${encodeURIComponent(dataVersion ?? '')}&schema=1`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 204) {
        return setUpdateState({ phase: 'current', checkedAt: new Date().toISOString() });
      }
      if (!response.ok) throw new Error(`法规更新服务返回 HTTP ${response.status}`);
      const body = (await response.json()) as { updateAvailable?: boolean; signedManifest?: string };
      if (!body.updateAvailable || !body.signedManifest) {
        return setUpdateState({ phase: 'current', checkedAt: new Date().toISOString() });
      }
      const manifest = verifyLegalManifest(body.signedManifest, verifyKeyHex);
      if (dataVersion && compareDataVersions(manifest.dataVersion, dataVersion) <= 0) {
        return setUpdateState({ phase: 'current', checkedAt: new Date().toISOString() });
      }
      pendingManifest = manifest;
      // 具名不搬（头注）：delta 增量分支不搬，updateBytes 恒取全量包。
      return setUpdateState({
        phase: 'available',
        latestVersion: manifest.dataVersion,
        updateBytes: manifest.packageBytes,
        checkedAt: new Date().toISOString(),
      });
    } catch (error) {
      return setUpdateState({
        phase: 'error',
        error: error instanceof Error ? error.message : String(error),
        checkedAt: new Date().toISOString(),
      });
    }
  }

  /** 已安装 lccc 树标记（本机承载位 .lccc-install.json；缺文件 = 未装）。 */
  function readLcccMarker(): { tree_sha256: string; commit_sha: string; installed_at: string } | null {
    try {
      return JSON.parse(readFileSync(join(lcccMirrorDir, LCCC_MARKER), 'utf8'));
    } catch {
      return null;
    }
  }

  /** lccc check 分支：四层链前两层核对 + 计划锚定（状态机语义与技术储备原型一致）。
   * 具名降级注记：公库无 Ed25519 签名服务，本路径完整性=哈希链核对（防损坏
   * 不防伪造上游），不冒充技术储备原型签名安全级。 */
  async function checkForUpdateLccc(): Promise<LawUpdateState> {
    const base = lcccReleaseBase!;
    requireOutbound();
    setUpdateState({ phase: 'checking', error: undefined, updateBytes: undefined, updateDownloadedBytes: undefined });
    try {
      const releaseSumsRes = await fetch(`${base}/release-SHA256SUMS`, { signal: AbortSignal.timeout(30_000) });
      if (!releaseSumsRes.ok) throw new Error(`lccc release-SHA256SUMS 拉取失败：HTTP ${releaseSumsRes.status}`);
      const releaseSums = await releaseSumsRes.text();
      const releaseEntries = new Map<string, string>();
      for (const line of releaseSums.split(/\r?\n/)) {
        const m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(line.trim());
        if (m) releaseEntries.set(m[2]!.replace(/^\.\//, ''), m[1]!);
      }
      const manifestRes = await fetch(`${base}/dataset-manifest.json`, { signal: AbortSignal.timeout(30_000) });
      if (!manifestRes.ok) throw new Error(`lccc dataset-manifest.json 拉取失败：HTTP ${manifestRes.status}`);
      const manifestText = await manifestRes.text();
      const manifestHash = createHash('sha256').update(manifestText, 'utf8').digest('hex');
      // 第一层：manifest 字节 ↔ release-SHA256SUMS 条目
      if (releaseEntries.get('dataset-manifest.json') !== manifestHash) {
        throw new Error('lccc 清单核对失败：dataset-manifest.json 与 release-SHA256SUMS 不一致（哈希链第一层）');
      }
      const manifest = JSON.parse(manifestText) as LcccDatasetManifest;
      // 第二层：manifest.source_sha256sums_sha256 ↔ release-SHA256SUMS 的 SHA256SUMS 条目
      if (manifest.dataset?.source_sha256sums_sha256 !== releaseEntries.get('SHA256SUMS')) {
        throw new Error('lccc 清单核对失败：source_sha256sums_sha256 与 release-SHA256SUMS 不一致（哈希链第二层）');
      }
      const treeSha256 = manifest.dataset?.tree_sha256 ?? '';
      if (!/^[0-9a-f]{64}$/.test(manifest.dataset?.source_sha256sums_sha256 ?? '')) throw new Error('lccc 清单缺 source_sha256sums_sha256（fail-closed 不装）');
      const commitSha = manifest.release?.commit_sha ?? '';
      if (!/^[0-9a-f]{64}$/.test(treeSha256)) throw new Error('lccc 清单缺 tree_sha256（fail-closed 不装）');
      const byName = new Map((manifest.files ?? []).map((f) => [f.asset_name, f]));
      const assets: LcccPlan['assets'] = [];
      const unzip: LcccPlan['unzip'] = [];
      let totalBytes = 0;
      let documentCount = 0;
      for (const name of LCCC_ASSET_NAMES) {
        const f = byName.get(name);
        if (!f) throw new Error(`lccc 清单缺资产条目：${name}（fail-closed 不装）`);
        assets.push({ name, url: `${base}/${name}`, sha256: f.asset_sha256, bytes: f.asset_size });
        totalBytes += f.asset_size;
        if (name === 'legal_documents.csv.zip') {
          documentCount = f.row_count ?? 0;
          unzip.push({ zipName: name, rawSha256: f.raw_sha256 ?? '', rawBytes: f.raw_size, outName: 'legal_documents.csv' });
        }
        if (name === 'legal_contents.csv.zip') {
          unzip.push({ zipName: name, rawSha256: f.raw_sha256 ?? '', rawBytes: f.raw_size, outName: 'legal_contents.csv' });
        }
      }
      // SHA256SUMS=平文件（非 zip 成员）：install 落地时按 source_sha256sums_sha256
      // 逐字节核对（第二层深核），条目核对属第三层（installUpdateLccc）。
      const marker = readLcccMarker();
      if (marker && marker.tree_sha256 === treeSha256) {
        pendingLcccPlan = null;
        return setUpdateState({ phase: 'current', dataVersion: treeSha256, checkedAt: new Date().toISOString() });
      }
      pendingLcccPlan = { base, treeSha256, commitSha, sourceSumsSha256: manifest.dataset?.source_sha256sums_sha256 ?? '', assets, unzip, documentCount, totalBytes };
      return setUpdateState({
        phase: 'available',
        latestVersion: `${treeSha256.slice(0, 12)}@${commitSha.slice(0, 12) || 'unknown'}`,
        updateBytes: totalBytes,
        checkedAt: new Date().toISOString(),
        ...(dataVersion ? {} : { dataVersion: treeSha256 }),
      });
    } catch (error) {
      return setUpdateState({
        phase: 'error',
        error: error instanceof Error ? error.message : String(error),
        checkedAt: new Date().toISOString(),
      });
    }
  }

  /** #95 切换闸：安装位指纹验证（原子换目录后对最终位重推指纹，锚=check 时点
   * source_sha256sums_sha256 第二层深核同值 + 4 CSV+SHA256SUMS 在位 + documents
   * 字节数 ↔ 清单 raw_size）。过闸=返回指纹 <docsBytes>:<shaEntries>（facets
   * 缓存键同构）；不过闸=null（调用方保旧镜像不切）。 */
  async function verifyMirrorFingerprintAtSwitch(dir: string, plan: LcccPlan): Promise<string | null> {
    if (!MIRROR_CSVS.every((n) => existsSync(join(dir, n))) || !existsSync(join(dir, MIRROR_SHA))) return null;
    const stats = await shaSumsStats(dir);
    if (stats.self256 !== plan.sourceSumsSha256) return null;
    const docsEntry = plan.unzip.find((u) => u.outName === DOCS_CSV);
    const docsBytes = statSync(join(dir, DOCS_CSV)).size;
    if (docsEntry?.rawBytes !== undefined && docsEntry.rawBytes !== docsBytes) return null;
    return `${docsBytes}:${stats.entries}`;
  }

  /** lccc install 分支：逐资产断点续传下载（复用既有骨架）→ 第三/四层哈希
   * 核对（SHA256SUMS 逐条 + zip 成员 raw_sha256）→ staged 全量核对后原子换
   * 目录（.bak 回滚）→ #95 指纹验证过才切镜像（mirrorRoot → law-mirror；
   * 失败保旧镜像：恢复 .bak/清除未验证树，mirrorRoot 不动）。落盘布局 =
   * lccc 镜像布局（4 CSV+SHA256SUMS+清单+标记）。
   * P05-W50（K0058 主审改口）：异常路径不再无条件清 staged——可重试的下载中
   * 断保留元数据匹配的未完成下载（.meta.json 在场 → 重试按 Range 断点续传）；
   * 验签/摘要/解压等不可复用失败仍整树清除，坏数据不复用。 */
  async function installUpdateLccc(plan: LcccPlan): Promise<LawUpdateState> {
    requireOutbound();
    setUpdateState({ phase: 'installing', error: undefined });
    mkdirSync(lcccMirrorDir, { recursive: true });
    const staged = `${lcccMirrorDir}.staged-${process.pid}`;
    const backup = `${lcccMirrorDir}.bak`;
    let keepStagedForResume = false;
    try {
      const disk = statfsSync(lcccMirrorDir);
      const freeBytes = Number(disk.bavail) * Number(disk.bsize);
      // 下载面 + 解压面（两份 CSV 约 1.0GB）+ 512MB 既有余量口径
      const required = plan.totalBytes + 2 * 1024 ** 3 + LEGAL_UPDATE_FREE_SPACE_MARGIN_BYTES;
      if (!Number.isFinite(freeBytes) || freeBytes < required) {
        throw new Error(`磁盘空间不足：lccc 全量更新至少需要 ${Math.ceil(required / 1024 ** 3)} GB 可用空间`);
      }
      let downloaded = 0;
      for (const asset of plan.assets) {
        setUpdateState({ phase: 'downloading', updateBytes: plan.totalBytes, updateDownloadedBytes: downloaded });
        const target = join(staged, asset.name);
        mkdirSync(dirname(target), { recursive: true });
        // 复用既有断点续传骨架（Range+hashMeter+字节/SHA256 双校验；结构子集注入）
        try {
          await downloadPackageWithResume({
            schemaVersion: 1,
            dataVersion: plan.treeSha256,
            documentCount: plan.documentCount,
            packageBytes: asset.bytes,
            packageUrl: asset.url,
            packageSha256: asset.sha256,
            databaseBytes: 0,
            databaseSha256: asset.sha256,
          } as SignedLegalManifest, target, `${target}.meta.json`);
        } catch (error) {
          // 可重试的下载中断（超时/5xx/限流/断流）→ staged 连同 .meta.json 保
          // 留，重试续传；不可重试（大小/哈希不符）→ downloadPackage 已自清
          // 该资产面，staged 仍清（不残留半截候选）。
          if ((error as FetchError).retryable !== false) keepStagedForResume = true;
          throw error;
        }
        downloaded += asset.bytes;
      }
      setUpdateState({ phase: 'installing', updateBytes: plan.totalBytes, updateDownloadedBytes: plan.totalBytes });
      // 第二层深核：下载落地的 SHA256SUMS 字节 ↔ check 锚定的 source_sha256sums_sha256
      const sumsActual = createHash('sha256').update(readFileSync(join(staged, 'SHA256SUMS'))).digest('hex');
      if (sumsActual !== plan.sourceSumsSha256) {
        throw new Error('lccc SHA256SUMS 字节核对失败（哈希链第二层深核）');
      }
      // 第四层：zip 成员解压 + raw_sha256 核对（zlib inflateRaw=RFC1951）
      for (const entry of plan.unzip) {
        if (!entry.rawSha256) throw new Error(`lccc 清单缺 raw_sha256：${entry.zipName}（fail-closed 不装）`);
        const raw = await inflateZipMember(join(staged, entry.zipName));
        const actual = createHash('sha256').update(raw).digest('hex');
        if (actual !== entry.rawSha256) throw new Error(`lccc 解压面核对失败：${entry.zipName} raw_sha256 不一致（哈希链第四层）`);
        writeFileSync(join(staged, entry.outName), raw);
        rmSync(join(staged, entry.zipName), { force: true });
      }
      // 第三层：SHA256SUMS 对落盘面逐条核对（镜像布局只含 4 CSV+SHA256SUMS；
      // 全量 SHA256SUMS 的 md 树条目不在本布局内，不核对——具名边界）
      const sumsText = readFileSync(join(staged, 'SHA256SUMS'), 'utf8');
      const wanted = new Set(['legal_documents.csv', 'legal_contents.csv', 'legal_relations.csv', 'legal_sources.csv']);
      let checked = 0;
      for (const line of sumsText.split(/\r?\n/)) {
        const m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(line.trim());
        if (!m) continue;
        const name = m[2]!;
        if (!wanted.has(name)) continue;
        const actual = createHash('sha256').update(readFileSync(join(staged, name))).digest('hex');
        if (actual !== m[1]) throw new Error(`lccc SHA256SUMS 核对失败：${name}（哈希链第三层）`);
        checked += 1;
      }
      if (checked !== wanted.size) throw new Error(`lccc SHA256SUMS 核对不全：${checked}/${wanted.size}（fail-closed 不装）`);
      writeFileSync(join(staged, 'dataset-manifest.json'), JSON.stringify({ tree_sha256: plan.treeSha256, commit_sha: plan.commitSha, installed_layout: 'law-mirror (4 CSV + SHA256SUMS)' }, null, 2) + '\n');
      // 原子换目录（.bak 回滚复用既有语义）
      rmSync(backup, { force: true, recursive: true });
      if (existsSync(lcccMirrorDir)) renameSync(lcccMirrorDir, backup);
      try {
        renameSync(staged, lcccMirrorDir);
      } catch (error) {
        rmSync(lcccMirrorDir, { force: true, recursive: true });
        if (existsSync(backup)) renameSync(backup, lcccMirrorDir);
        throw error;
      }
      // #95 自动切镜像：指纹验证过才切，失败保旧镜像——对换目录后的最终位重推
      // 指纹；不过闸=清除未验证树并恢复上一轮【过闸】安装面（.bak 含其旧标记，
      // 重启后 serve-entry 同序可再锚定；首装空壳残留一并清除），mirrorRoot 不动，
      // phase=error 具名。
      const fingerprint = await verifyMirrorFingerprintAtSwitch(lcccMirrorDir, plan);
      if (fingerprint === null) {
        rmSync(lcccMirrorDir, { force: true, recursive: true });
        if (existsSync(join(backup, LCCC_MARKER))) {
          renameSync(backup, lcccMirrorDir);
        } else {
          rmSync(backup, { force: true, recursive: true });
        }
        return setUpdateState({
          phase: 'error',
          error: '法规镜像指纹验证失败：安装位 SHA256SUMS/资产与 check 锚不一致，已保留旧镜像（mirrorRoot 未切换）',
        });
      }
      rmSync(backup, { force: true, recursive: true });
      writeFileSync(join(lcccMirrorDir, LCCC_MARKER), JSON.stringify({
        tree_sha256: plan.treeSha256,
        commit_sha: plan.commitSha,
        installed_at: new Date().toISOString(),
        source_sha256sums_sha256: plan.sourceSumsSha256,
      }) + '\n');
      // 装完自动切镜像：活动镜像根 → law-mirror（读面下一拍即走新镜像；
      // 标记=指纹过闸后才写，serve-entry 重启锚定以此为准）。
      mirrorRoot = lcccMirrorDir;
      pendingLcccPlan = null;
      return setUpdateState({
        phase: 'current',
        latestVersion: `${plan.treeSha256.slice(0, 12)}@${plan.commitSha.slice(0, 12) || 'unknown'}`,
        dataVersion: plan.treeSha256,
        updateBytes: undefined,
        updateDownloadedBytes: undefined,
        error: undefined,
        bundle: { dataVersion: plan.treeSha256, documentCount: plan.documentCount, installedAt: new Date().toISOString() },
        mirror: { root: lcccMirrorDir, fingerprint, documentCount: plan.documentCount, switchedAt: new Date().toISOString() },
      });
    } catch (error) {
      // K0058 改口：可重试下载中断保留 staged（.meta.json 匹配的未完成下载
      // 断点续传）；验签/摘要/解压失败等不可复用场景整树清除，坏数据不复用。
      if (!keepStagedForResume) rmSync(staged, { force: true, recursive: true });
      const suffix = keepStagedForResume ? '（已下载部分将保留，重试时断点续传）' : '';
      return setUpdateState({ phase: 'error', error: (error instanceof Error ? error.message : String(error)) + suffix });
    }
  }

  /** zip 首成员 raw 解压（lccc 发布件=单成员 zip；store/deflate 两法）。
   * 极简 local-header 读取——只信自家发布件形态，非通用 unzip。 */
  async function inflateZipMember(path: string): Promise<Buffer> {
    const buf = readFileSync(path);
    if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error(`zip 本地头签名不符：${basename(path)}`);
    const method = buf.readUInt16LE(8);
    const compressedSize = buf.readUInt32LE(18);
    const nameLen = buf.readUInt16LE(26);
    const extraLen = buf.readUInt16LE(28);
    const start = 30 + nameLen + extraLen;
    const slice = buf.subarray(start, start + compressedSize);
    if (method === 0) return Buffer.from(slice);
    const { createInflateRaw } = await import('node:zlib');
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      const inf = createInflateRaw();
      inf.on('data', (d: Buffer) => chunks.push(d));
      inf.on('error', reject);
      inf.on('end', () => resolve());
      inf.end(slice);
    });
    return Buffer.concat(chunks);
  }

  /** 断点续传下载（legalData.js downloadPackageWithResume EXACT 移植；错误
   * 带 retryable/status 供错误路径决定是否保留断点）。 */
  async function downloadPackageWithResume(pkg: SignedLegalManifest, target: string, metaPath: string): Promise<void> {
    const fail = (message: string, retryable: boolean, status?: number): FetchError => {
      const err = new Error(message) as FetchError;
      err.retryable = retryable;
      if (status !== undefined) err.status = status;
      throw err;
    };
    let resumeOffset = 0;
    type DownloadMeta = { packageSha256: string; packageBytes: number; packageUrl: string };
    let meta: DownloadMeta | null = null;
    try {
      meta = JSON.parse(readFileSync(metaPath, 'utf8')) as DownloadMeta;
    } catch {
      meta = null;
    }
    if (meta && meta.packageSha256 === pkg.packageSha256 && meta.packageBytes === pkg.packageBytes) {
      const size = existsSync(target) ? statSync(target).size : -1;
      if (size > 0 && size < pkg.packageBytes) resumeOffset = size;
    }
    if (resumeOffset === 0) {
      rmSync(target, { force: true });
      rmSync(metaPath, { force: true }); // 元数据不匹配/缺件：旧元数据不复用（否则 wx 写入撞 EEXIST）
      writeFileSync(metaPath, JSON.stringify({ packageSha256: pkg.packageSha256, packageBytes: pkg.packageBytes, packageUrl: pkg.packageUrl }) + '\n', {
        flag: 'wx',
      });
    }
    const packageUrl = pkg.packageUrl.startsWith('http') ? pkg.packageUrl : `${opsBase}${pkg.packageUrl}`;
    const remainingBytes = pkg.packageBytes - resumeOffset;
    const response = await fetch(packageUrl, {
      headers: resumeOffset > 0 ? { Range: `bytes=${resumeOffset}-` } : undefined,
      signal: AbortSignal.timeout(legalDataDownloadTimeoutMs(remainingBytes)),
    });
    if (response.status === 403 || response.status === 410) {
      fail(`法规数据包下载被拒绝：HTTP ${response.status}（下载链接已过期，正在换新链接）`, true, response.status);
    }
    if (response.status === 429) {
      fail('法规数据包下载被限流：HTTP 429，请稍后重试', true, response.status);
    }
    if (response.status >= 500) {
      fail(`法规数据包下载失败：HTTP ${response.status}`, true, response.status);
    }
    if (!response.ok) {
      fail(`法规数据包下载失败：HTTP ${response.status}`, false, response.status);
    }
    if (!response.body) fail('法规数据包下载响应为空', false);
    const partialAccepted = response.status === 206;
    if (resumeOffset > 0 && !partialAccepted) {
      resumeOffset = 0;
      rmSync(target, { force: true });
    }
    const baseBytes = resumeOffset;
    const packageMeter = hashMeter(pkg.packageBytes, (bytes) => {
      const total = baseBytes + bytes;
      setUpdateState({ phase: 'downloading', updateDownloadedBytes: total, updateBytes: pkg.packageBytes });
    });
    await pipeline(
      Readable.fromWeb(response.body as import('node:stream/web').ReadableStream),
      packageMeter.stream,
      createWriteStream(target, baseBytes > 0 ? { flags: 'r+', start: baseBytes } : { flags: 'wx' }),
    );
    const sizeNow = statSync(target).size;
    if (sizeNow !== pkg.packageBytes) {
      rmSync(target, { force: true });
      rmSync(metaPath, { force: true });
      fail(`法规数据包大小与清单不一致：${sizeNow} / ${pkg.packageBytes}`, false);
    }
    const sha256 = baseBytes > 0
      ? await new Promise<string>((resolve, reject) => {
          const h = createHash('sha256');
          const stream = createReadStream(target);
          stream.on('data', (chunk: string | Buffer) => h.update(chunk));
          stream.on('end', () => resolve(h.digest('hex')));
          stream.on('error', reject);
        })
      : packageMeter.result().sha256;
    if (sha256 !== pkg.packageSha256) {
      rmSync(target, { force: true });
      rmSync(metaPath, { force: true });
      fail('法规数据包完整性校验失败', false);
    }
    rmSync(metaPath, { force: true });
  }

  /** #98 installUpdate（legalData.js 全量包路径 EXACT 移植；delta 分支具名不
   * 搬见头注；换库落点 = 模块自有 bundle 目录）。lccc 分支（issue #10）：
   * pendingLcccPlan 在场走公库发布件路径（落 law-mirror 原子换目录）。 */
  async function installUpdate(): Promise<LawUpdateState> {
    if (pendingLcccPlan) {
      if (updatePhase !== 'available') return updateState();
      return installUpdateLccc(pendingLcccPlan);
    }
    if (!pendingManifest || updatePhase !== 'available') return updateState();
    requireUpdateChain();
    requireOutbound();
    const manifest = pendingManifest;
    setUpdateState({ phase: 'installing', error: undefined });
    mkdirSync(bundleRoot, { recursive: true });
    const compressedPath = join(bundleRoot, 'legal.db.gz.part');
    const compressedMetaPath = `${compressedPath}.meta.json`;
    const staged = join(bundleRoot, 'legal.db.part');
    const finalPath = join(bundleRoot, 'legal.db');
    let keepPartialForResume = false;
    try {
      const disk = statfsSync(bundleRoot);
      const freeBytes = Number(disk.bavail) * Number(disk.bsize);
      const expectedDatabaseBytes = manifest.databaseBytes ?? 4 * 1024 * 1024 * 1024;
      const requiredFreeBytes = legalDataRequiredFreeBytes(manifest.packageBytes, expectedDatabaseBytes);
      if (!Number.isFinite(freeBytes) || freeBytes < requiredFreeBytes) {
        throw new Error(`磁盘空间不足：法规更新至少需要 ${Math.ceil(requiredFreeBytes / 1024 ** 3)} GB 可用空间`);
      }
      setUpdateState({ phase: 'downloading', error: undefined, updateBytes: manifest.packageBytes, updateDownloadedBytes: 0 });
      try {
        await downloadPackageWithResume(manifest, compressedPath, compressedMetaPath);
      } catch (error) {
        keepPartialForResume = (error as FetchError).retryable !== false;
        throw error;
      }
      setUpdateState({ phase: 'installing', updateDownloadedBytes: manifest.packageBytes });
      const databaseMeter = hashMeter(MAX_LEGAL_DATABASE_BYTES);
      await pipeline(
        createReadStream(compressedPath),
        createGunzip(),
        databaseMeter.stream,
        createWriteStream(staged, { flags: 'wx' }),
      );
      const databaseResult = databaseMeter.result();
      if ((manifest.databaseBytes !== undefined && databaseResult.bytes !== manifest.databaseBytes) || databaseResult.sha256 !== manifest.databaseSha256) {
        throw new Error('法规数据库完整性校验失败');
      }
      const backup = `${finalPath}.bak`;
      validateBundleDatabase(staged, manifest.dataVersion, manifest.documentCount);
      rmSync(backup, { force: true });
      if (existsSync(finalPath)) renameSync(finalPath, backup);
      try {
        renameSync(staged, finalPath);
      } catch (error) {
        rmSync(finalPath, { force: true });
        if (existsSync(backup)) renameSync(backup, finalPath);
        throw error;
      }
      pendingManifest = null;
      return setUpdateState({
        phase: 'current',
        latestVersion: manifest.dataVersion,
        dataVersion: manifest.dataVersion,
        updateBytes: undefined,
        error: undefined,
        bundle: { dataVersion: manifest.dataVersion, documentCount: manifest.documentCount, installedAt: new Date().toISOString() },
      });
    } catch (error) {
      rmSync(staged, { force: true });
      if (!keepPartialForResume) {
        rmSync(compressedPath, { force: true });
        rmSync(compressedMetaPath, { force: true });
      }
      const suffix = keepPartialForResume ? '（已下载部分将保留，重试时断点续传）' : '';
      return setUpdateState({ phase: 'error', error: (error instanceof Error ? error.message : String(error)) + suffix });
    } finally {
      if (!keepPartialForResume) rmSync(compressedPath, { force: true });
    }
  }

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

  const module: RuntimeModule<{ mirrorRoot?: string; opsBase?: string; manifestVerifyKeyHex?: string }> = {
    name: LAW_MODULE_NAME,
    Config: {
      type: 'object',
      properties: {
        mirrorRoot: {
          type: 'string',
          description: 'lccc 镜像根（唯一镜像入口）；缺省时模块 capability unavailable、各面 503 fail-closed',
        },
        opsBase: {
          type: 'string',
          description: '远端法规更新链出口（#97/#98）；缺省 = update 三面 503 fail-closed（lccc 唯一镜像不依赖远端链）',
        },
        manifestVerifyKeyHex: {
          type: 'string',
          description: '签名清单 Ed25519 验签公钥（SPKI DER hex）；缺省 = 技术储备原型 LICENSE_PUBLIC_KEY 同值',
        },
        lcccReleaseBase: {
          type: 'string',
          description: 'lccc 公库 dataset-latest Release 基址（issue #10 Part B：全量更新链；release-SHA256SUMS→dataset-manifest.json→SHA256SUMS→文件 四层哈希链核对——公库无签名服务，验签语义=哈希链核对具名降级，不冒充签名安全级）；设置后 update/check+install 走 lccc 发布件路径（opsBase 技术储备原型 legal-data 服务形态不受影响）',
        },
      },
    },
    inject: [],
    apply(ctx: ModuleContext, config: { mirrorRoot?: string; opsBase?: string; manifestVerifyKeyHex?: string; lcccReleaseBase?: string }): void {
      if (config.mirrorRoot !== undefined) {
        if (typeof config.mirrorRoot !== 'string' || !config.mirrorRoot.trim()) {
          throw new ModuleHostError('module_config_invalid', `${LAW_MODULE_NAME}: mirrorRoot must be a non-empty string when present`);
        }
        mirrorRoot = config.mirrorRoot;
      }
      if (config.opsBase !== undefined) {
        if (typeof config.opsBase !== 'string' || !config.opsBase.trim()) {
          throw new ModuleHostError('module_config_invalid', `${LAW_MODULE_NAME}: opsBase must be a non-empty string when present`);
        }
        opsBase = config.opsBase;
      }
      if (config.manifestVerifyKeyHex !== undefined) {
        if (typeof config.manifestVerifyKeyHex !== 'string' || !/^[0-9a-f]+$/i.test(config.manifestVerifyKeyHex) || config.manifestVerifyKeyHex.length % 2 !== 0) {
          throw new ModuleHostError('module_config_invalid', `${LAW_MODULE_NAME}: manifestVerifyKeyHex must be an even-length hex string when present`);
        }
        verifyKeyHex = config.manifestVerifyKeyHex;
      }
      if (config.lcccReleaseBase !== undefined) {
        if (typeof config.lcccReleaseBase !== 'string' || !config.lcccReleaseBase.trim()) {
          throw new ModuleHostError('module_config_invalid', `${LAW_MODULE_NAME}: lcccReleaseBase must be a non-empty string when present`);
        }
        lcccReleaseBase = config.lcccReleaseBase.trim().replace(/\/+$/, '');
      }
      // 批3-01：研究记录存储（模块自有数据目录 <modules>/juscite.law.library/
      // research-records/；不依赖镜像——研究记录是工作流载体，镜像检索面独立）
      const researchRecords = new ResearchRecordStore(join(dirname(deps.dbPath), LAW_MODULE_NAME, 'research-records'));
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
      // GET /documents/:id —— 按 WJBS（GB/T 编码主键）流式定位单行；批3-01
      // 起接受法规全名精确等值（get_law 工具面的标题定位口径；findDocumentByKey
      // 单次扫描内 WJBS 首列与 BT 双匹配，WJBS 命中优先即停，原 WJBS 行为零变化）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.law.library/documents/:id',
        handler: async (_req, match) => {
          const root = requireMirror();
          const id = match.params.id ?? '';
          if (!id.trim()) throw new RuntimeApiError('validation_error', 'document id must be non-empty', 400);
          const doc = await findDocumentByKey(root, id);
          if (!doc) throw new RuntimeApiError('not_found', `document not found in lccc mirror: ${id}`, 404);
          return doc;
        },
      });
      // ---- 批6 五条（I-1 模块段尾；台账编号 #94/#95/#97/#98） ----
      // GET /facets —— #94 分面聚合（缓存键=镜像指纹；镜像漂移即重扫）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.law.library/facets',
        handler: async () => {
          const root = requireMirror();
          const fingerprint = await mirrorFingerprint(root);
          const cached = anchors.getFacets(fingerprint);
          if (cached) return { ...cached.facets, cached: true, statusNote: FACETS_STATUS_NOTE };
          const facets = await scanMirrorFacets(root);
          anchors.putFacets(facets);
          return { ...facets, cached: false, statusNote: FACETS_STATUS_NOTE };
        },
      });
      // GET /search?q=&limit=&scope= —— #95 流式确定性检索
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.law.library/search',
        handler: async (_req, match) => {
          const root = requireMirror();
          const q = (match.query.get('q') ?? '').trim();
          if (!q) throw new RuntimeApiError('validation_error', 'search needs a non-empty query (q)', 400);
          const limitRaw = Number(match.query.get('limit') ?? 20);
          const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 100) : 20;
          const scopeRaw = match.query.get('scope') ?? 'documents';
          if (scopeRaw !== 'documents' && scopeRaw !== 'articles') {
            throw new RuntimeApiError('validation_error', "search scope must be 'documents' | 'articles'", 400);
          }
          const terms = splitSearchTerms(q);
          if (terms.length === 0) {
            throw new RuntimeApiError('validation_error', 'query has no usable search terms (need letter/number runs of length >= 2)', 400);
          }
          if (scopeRaw === 'documents') {
            const { matched, items } = await searchMirrorDocuments(root, terms, limit);
            const result: MirrorSearchResult = { q, scope: 'documents', limit, matched, items, note: SEARCH_NOTE };
            return result;
          }
          const [docs, articles] = await Promise.all([
            searchMirrorDocuments(root, terms, limit),
            searchMirrorArticles(root, terms, limit),
          ]);
          const result: MirrorSearchResult = {
            q,
            scope: 'articles',
            limit,
            matched: docs.matched,
            items: docs.items,
            articles: articles.items,
            articlesCollected: articles.collected,
            articlesCapped: articles.capped,
            note: SEARCH_NOTE,
          };
          return result;
        },
      });
      // GET /update —— #97/#98 状态面（phase/bundle 桩测形态见头注）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.law.library/update',
        handler: async () => updateState(),
      });
      // POST /update/check —— #97 远端签名清单检查（技术储备原型状态机语义：fetch 类
      // 错误收敛 phase=error 而非 throw；未配置/离线 = 具名 throw fail-closed）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.law.library/update/check',
        handler: async () => checkForUpdate(),
      });
      // POST /update/install —— #98 下载→校验→原子换库（模块自有 bundle 面）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.law.library/update/install',
        handler: async () => installUpdate(),
      });

      // ---- 批3-01 · #3④ 法规/研究域执行面 6 条（I-1 追加在本模块段尾；
      //      probe-host-route-table B3_LAW_TOOLS_APPEND_TAIL 逐位钉住） ----
      // GET /documents/:id/articles —— 条文全文（:id = WJBS 或标题精确等值，
      // findDocumentByKey 一次扫描双匹配；codes 逗号分隔 ≤50；limit 1..50 缺省 10）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.law.library/documents/:id/articles',
        handler: async (_req, match) => {
          const root = requireMirror();
          const key = decodeURIComponent(match.params.id ?? '');
          if (!key.trim()) throw new RuntimeApiError('validation_error', 'document key must be non-empty', 400);
          const doc = await findDocumentByKey(root, key);
          if (!doc) throw new RuntimeApiError('not_found', `law not found in lccc mirror (WJBS/title exact match): ${key.slice(-60)}`, 404);
          const wjbs = (doc.WJBS ?? '').trim();
          const codesRaw = match.query.get('codes') ?? '';
          const codes = codesRaw.split(/[,，、]/).map((c) => c.trim()).filter(Boolean);
          if (codes.length > 50) throw new RuntimeApiError('validation_error', 'at most 50 article codes per call', 400);
          const limitRaw = Number(match.query.get('limit') ?? 10);
          const result = await readMirrorArticles(root, wjbs, {
            ...(codes.length > 0 ? { codes } : {}),
            ...(Number.isFinite(limitRaw) ? { limit: limitRaw } : {}),
          });
          if (codes.length === 0 && result.articles.length === 0) {
            throw new RuntimeApiError('not_found', `no contents rows for law: ${wjbs}`, 404);
          }
          return {
            WJBS: wjbs,
            BT: doc.BT ?? null,
            articles: result.articles,
            ...(codes.length > 0 ? { missing: result.missing } : {}),
            total: result.total,
            capped: result.capped,
          };
        },
      });
      // GET /documents/:id/history —— 沿革（relations CSV 行内任意单元格含
      // WJBS 子串即命中；GB/T 数据元语义不猜测，note 具名；当前镜像零数据行
      // = 具名空面，lccc 灌数后同链路直接出正数据）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.law.library/documents/:id/history',
        handler: async (_req, match) => {
          const root = requireMirror();
          const key = decodeURIComponent(match.params.id ?? '');
          if (!key.trim()) throw new RuntimeApiError('validation_error', 'document key must be non-empty', 400);
          const doc = await findDocumentByKey(root, key);
          if (!doc) throw new RuntimeApiError('not_found', `law not found in lccc mirror (WJBS/title exact match): ${key.slice(-60)}`, 404);
          const wjbs = (doc.WJBS ?? '').trim();
          const relations = await readMirrorRelations(root, wjbs);
          return {
            WJBS: wjbs,
            BT: doc.BT ?? null,
            header: relations.header,
            relations: relations.relations,
            count: relations.relations.length,
            capped: relations.capped,
            note: 'legal_relations.csv 现形态零数据行或未命中；GB/T 数据元语义不猜测（facets 同款纪律），匹配口径=行内任意单元格含 WJBS 子串',
          };
        },
      });
      // POST /research-records —— 建研究记录（question 原始问题建后不可改写）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.law.library/research-records',
        handler: (_req, _match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          if (b.question !== undefined && (typeof b.question !== 'string' || !b.question.trim())) {
            throw new RuntimeApiError('validation_error', 'research record question must be a non-empty string when present', 400);
          }
          return researchRecords.create(b);
        },
      });
      // GET /research-records/:id —— 记录读（passages 不出面，走 law_ids/
      // max_chars/offset 分页 content；nextOffset 非空 = 非全文）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.law.library/research-records/:id',
        handler: (_req, match) => {
          const id = match.params.id ?? '';
          const record = researchRecords.get(id);
          const lawIdsRaw = match.query.get('law_ids') ?? match.query.get('lawIds') ?? '';
          const lawIds = lawIdsRaw.split(/[,，、]/).map((s) => s.trim()).filter(Boolean);
          const maxCharsRaw = Number(match.query.get('max_chars') ?? 40000);
          const offsetRaw = Number(match.query.get('offset') ?? 0);
          const page = researchRecords.readArticles(id, {
            ...(lawIds.length > 0 ? { lawIds } : {}),
            ...(Number.isFinite(maxCharsRaw) ? { maxChars: maxCharsRaw } : {}),
            ...(Number.isFinite(offsetRaw) ? { offset: offsetRaw } : {}),
          });
          const { passages: _passages, ...summary } = record;
          return { record: summary, ...page };
        },
      });
      // PATCH /research-records/:id —— 记录更新（question/id 不可改写具名拒绝；
      // passagesPatch = get_law_article(s) 带 recordId 时的程序自动保存通道，
      // 直译 savePassages，绝不静默丢弃）
      ctx.routes.register({
        method: 'PATCH',
        path: '/v1/juscite.law.library/research-records/:id',
        handler: (_req, match, body) => {
          if (!body || typeof body !== 'object') throw new RuntimeApiError('validation_error', 'body must be an object', 400);
          const patch = body as Record<string, unknown>;
          const passagePatch = patch.passagesPatch as { lawId?: unknown; title?: unknown; articles?: unknown } | undefined;
          if (passagePatch !== undefined) {
            if (
              !passagePatch || typeof passagePatch.lawId !== 'string' || !passagePatch.lawId.trim()
              || !Array.isArray(passagePatch.articles)
            ) {
              throw new RuntimeApiError('validation_error', 'passagesPatch must be {lawId: string, articles: [{contentCode,text}]}', 400);
            }
            researchRecords.savePassages(
              match.params.id ?? '',
              passagePatch.lawId,
              typeof passagePatch.title === 'string' ? passagePatch.title : undefined,
              (passagePatch.articles as { contentCode: unknown; text: unknown }[]).map((a) => ({
                contentCode: typeof a?.contentCode === 'string' ? a.contentCode : '',
                text: typeof a?.text === 'string' ? a.text : '',
              })),
            );
            const rest = { ...patch };
            delete rest.passagesPatch;
            if (Object.keys(rest).length === 0) return researchRecords.get(match.params.id ?? '');
            return researchRecords.patch(match.params.id ?? '', rest);
          }
          return researchRecords.patch(match.params.id ?? '', patch);
        },
      });
      // POST /research-records/:id/refine —— 已存结果池内二次检索重排
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.law.library/research-records/:id/refine',
        handler: (_req, match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          const queries = Array.isArray(b.queries) ? b.queries.map(String) : [];
          if (queries.length === 0) throw new RuntimeApiError('validation_error', 'refine needs a non-empty queries array', 400);
          const topK = typeof b.topK === 'number' && Number.isFinite(b.topK) ? b.topK : 10;
          return researchRecords.refine(match.params.id ?? '', queries, topK);
        },
      });

      // ---- 批5-01 · 效力判定 face 2 条（I-1 追加在本模块段尾；M08 #94 具名
      //      缺省补位。判定语义见头注批5-01 段与 resolveEffectivityFromRow/
      //      citationGateFromRow；探针 probe-b5a-legal-integration C 段钉住） ----
      const requireAsOf = (raw: string | null): string | null => {
        if (raw === null || !raw.trim()) return null;
        const v = raw.trim();
        if (!/^\d{8}$/.test(v)) {
          throw new RuntimeApiError('validation_error', `as_of must be YYYYMMDD (got: ${v.slice(0, 16)})`, 400);
        }
        return v;
      };
      // GET /effectivity?wjbs=&as_of= —— 时点效力核对（resolve_effectivity 转写；
      // as_of 缺省=基线定位，窗口/现行恒 unknown 不签任意时点现行）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.law.library/effectivity',
        handler: async (_req, match) => {
          const root = requireMirror();
          const wjbs = (match.query.get('wjbs') ?? '').trim();
          if (!wjbs) throw new RuntimeApiError('validation_error', 'effectivity needs wjbs (GB 编码)', 400);
          const asOf = requireAsOf(match.query.get('as_of'));
          const doc = await findDocumentById(root, DOCS_CSV, wjbs);
          if (!doc) {
            return {
              identifier: wjbs, found: false, title: null, status_code: null, status_label: 'unknown',
              in_force_window: 'unknown', signs_current: false, replacement: 'unknown',
              replacement_reason: REPLACEMENT_UNKNOWN_REASON, text_permission: 'unknown',
              checks: [], reasons: ['NOT_FOUND_IN_LEGAL_DOCUMENTS'],
              timepoint_positioned: asOf !== null, note: 'lccc 镜像未命中=具名缺口不编造',
            };
          }
          return resolveEffectivityFromRow(doc, asOf);
        },
      });
      // GET /citation-gate?wjbs=&as_of= —— F69 引证闸（decision∈ALLOWED/BLOCKED/
      // UNKNOWN；被废止/修改/失效检索到也恒不许引；缺 as_of→UNKNOWN fail-closed）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.law.library/citation-gate',
        handler: async (_req, match) => {
          const root = requireMirror();
          const wjbs = (match.query.get('wjbs') ?? '').trim();
          if (!wjbs) throw new RuntimeApiError('validation_error', 'citation-gate needs wjbs (GB 编码)', 400);
          const asOfRaw = match.query.get('as_of');
          const asOf = asOfRaw !== null && asOfRaw.trim() ? requireAsOf(asOfRaw) : null;
          const doc = await findDocumentById(root, DOCS_CSV, wjbs);
          if (!doc) {
            return {
              identifier: wjbs, decision: 'UNKNOWN' as const,
              code: `NOT_FOUND_UNKNOWN:LOCAL_FACE_NOT_FOUND`,
              status_label: null, in_force_window: 'unknown', signs_current: false,
              replacement: 'unknown' as const, replacement_reason: REPLACEMENT_UNKNOWN_REASON,
              reasons: ['NOT_FOUND_IN_LEGAL_DOCUMENTS'],
            };
          }
          return citationGateFromRow(doc, asOf);
        },
      });
    },
  };

  return {
    module: module as RuntimeModule,
    anchors,
    mirrorRoot: () => mirrorRoot,
    setIsOffline(fn: (() => boolean) | undefined): void {
      isOffline = fn;
    },
    updateState,
  };
}

/** #94 分面缺省注记（lccc 无逐件效力状态列；技术储备原型 statuses 分面具名缺省）。 */
const FACETS_STATUS_NOTE =
  'lccc 镜像 documents CSV 无逐件效力状态列——技术储备原型 legal_document.status 分面在该形态具名缺省（GB/T 数据元语义不猜测）；SXX/FLFGDZWJFLDM 仅原码直方图不赋义';

/** #95 检索形态注记（ER-C4-d 消解注记，头注同款）。 */
const SEARCH_NOTE =
  'lccc 唯一镜像形态：流式确定性子串检索（不建倒排副本）；scope=articles 为行序限量采集 ≤100 后确定性排序，文档元数据经 GET /documents/:id 组合';

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：C2 路由已挂之后调用（I-1 追加）。失败即抛（§2.2 fail loud）。
 * 离线闸在 airplane 之后经 handle.setIsOffline 回接（settings 同款两段式）。 */
export function mountLawLibraryModule(
  router: Router,
  deps: { dbPath: string; mirrorRoot?: string; opsBase?: string; manifestVerifyKeyHex?: string; lcccReleaseBase?: string },
): { host: ModuleHost; anchors: MirrorAnchorStore; handle: LawLibraryModuleHandle } {
  const services = new ServiceRegistry();
  const handle = createLawLibraryModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `law library module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, anchors: handle.anchors, handle };
}
