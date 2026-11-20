/**
 * C3 续批 + B5 批4b · M07 隐私规则与实体映射——legal-cn-anonymizer 公开入口适配
 * （port-plan §5.3 M07 + §5.7 **强适配**：可逆假名算法不重造）。
 *
 * 公开入口（2026-11-18 本机实测）：
 *   `py -3 -m legal_anonymizer rehydrate INFILE --map MAP [-o OUT]`
 *   （stdin='-'、stdout='-o -'；exit 0 ok / 4 映射缺失 / 6 部分回填-
 *   假名仍残留；README 口径「反向映射本地保存，切勿出云/入库」）。
 *   ↔ privacy:restoreText 的正解；Vault ↔ privacy_entity 假名映射；
 *   profiles/ ↔ 规则文件兼容口径（GET /profiles 只列文件名引用）。
 *
 * 【边界（任务书红线逐条落地，与 M06 同款）】
 *   - 身份映射永不出 anonymizer 侧：map 文件由 M06 的 scrub（anonymizer 进程）
 *     写入共享 vault 目录；本模块只把**句柄**转成 vault 内绝对路径交给
 *     anonymizer rehydrate 进程，本仓代码零读取零拷贝零出口；
 *   - 回填产物（真实身份文本）只在 HTTP 响应内存中出现，不落 DB、不落盘；
 *   - GET /maps /maps/:id 只回元数据（句柄/字节/时间），永不回映射内容。
 *
 * 【B5 批4b（2026-11-19）12 通道 = 规则 CRUD/导出加密包/pending 密文投递】
 *   #87 rule:list / #88 rule:create / #89 rule:toggle / #90 rule:delete /
 *   #91 rule:export / #92 rule:import（.lvrules 加密包：scrypt+AES-256-GCM，
 *   原版 framing 逐字节兼容）/ #79 preflight / #80 preflight:unlock /
 *   #81 pending:create / #82 pending:list / #83 pending:resume /
 *   #84 pending:discard（pending_ai_request 密文投递）。12 条路由依链序
 *   追加在本模块段尾（I-1；probe-host-route-table [139..150] 逐位钉住）。
 *
 * 【密文域（红线：host.keychain 既有 capability 注册面，不新开协议）】
 *   - value_cipher（privacy_rule）与 prompt_cipher（pending_ai_request）的
 *     数据密钥（KEY_NAME='redaction.dataKey.v1'，原版 RedactionCrypto 同名
 *     同 framing：LVRD1|iv12|tag16|ct AES-256-GCM）只经 host.keychain 取得
 *     （juscite.host.capabilities 六能力之 keychain；宿主装配经 setKeychain
 *     两段式注入——settings-book 同款——生产实现即 park 一次 host.keychain
 *     宿主调用，无第二套裁决路由、零新增 SSE kind）；
 *   - keychain 不可达（缺省）→ 密文写面（rule create/export/list、pending
 *     create/resume）503 capability_unavailable fail-closed，**不留明文退路**；
 *     「读 DB 无明文」= probes/probe-b4b-privacy-vault.mjs 字节级负向断言；
 *   - 规则值只以 valuePreview（首字符+•*min(6,len-2)+尾字符）出面，明文只在
 *     export 包内（AES 密文域）与 resume 响应内存中出现；审计 payload 只带
 *     valueHash（HMAC-SHA256），不带明文。
 *
 * 【运行时形态适配（原版语义逐条对账，具名不冒充）】
 *   - preflight 入参 = M06 已登记的 redaction_source ids（原版附件 ref 解析
 *     属壳工作区域；runtime 源登记面 = M06 pick/document:start），逐项做
 *     来源状态投影 + ready 派生完整性复核（sha256 逐字节）；
 *   - #80 unlock：PDF 密码解锁域属 redaction-ocr.exe 二进制本体（§9.3 裁定
 *     不接）→ password 参数具名 501；文本引擎形态 = granted 项的逐项复核
 *     （重新校验状态与派生完整性）；
 *   - ready 派生完整性失守 → 项状态投影 'stale'，**不代写** redaction_source
 *     （M06 域唯一写者，模块不互写 §5.4.2；stale 标记由 M06 自有完整性面收敛）；
 *   - bumpRuleVersion 只 bump privacy_context.rule_version（原版联动 stale
 *     redaction_source 属 M06 域，不跨模块写）；
 *   - rule entity_type 沿用原版 15 类白名单（OCR 时代契约，port-plan §3 台账
 *     数据口径）；高风险七类禁入白名单；anonymizer token 词表映射属后续接线；
 *   - grant 归属校验：原版绑 event.sender.id（IPC 面特有），HTTP 面以
 *     preflightId 随机 grant 令牌为凭（单租户 runtime）。
 *
 * Config：packageRoot 缺省 → capability unavailable + 面 503 fail-closed
 * （restore/maps/profiles 面；规则/投递面不依赖 anonymizer 仓根）。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.privacy.vault/。
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, type Stats } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import { runPythonCli } from '../server/python-subprocess.js';

export const PRIVACY_MODULE_NAME = 'juscite.privacy.vault';

/** map 句柄白名单形状：vault 目录内的 *.map.json 文件名（路径穿越面拒绝）。 */
const MAP_HANDLE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*\.map\.json$/;

// ---------------------------------------------------------------------------
// B5 批4b 常量（原版 electron/redaction 域口径逐项对账）
// ---------------------------------------------------------------------------

/** 规则 entity_type 白名单（原版 DEFAULT_REDACTION_STRATEGY.enabledTypes 15 类）。
 * 单一定义源在 contract/redaction-vocabulary.ts（批1-04 #12 词表双向映射；
 * 此处 re-export 保持既有公开面不变）。 */
export { PRIVACY_RULE_TYPES } from '../contract/redaction-vocabulary.js';
import { PRIVACY_RULE_TYPES } from '../contract/redaction-vocabulary.js';

/** 高风险七类禁入白名单（原版 highRiskWhitelist 同口径）。 */
export const PRIVACY_HIGH_RISK_TYPES = ['id_card', 'bank_card', 'passport', 'credit_code', 'face', 'seal', 'secret'] as const;

const PRIVACY_RULE_TREATMENTS = ['mask', 'partial', 'pseudonym'] as const;
const PRIVACY_RULE_KINDS = ['blacklist', 'whitelist'] as const;
const PRIVACY_RULE_SCOPES = ['global', 'context'] as const;
const PRIVACY_PENDING_SCOPES = ['chat', 'document'] as const;

/** 脱敏策略版本（原版 REDACTION_POLICY_VERSION 同值；resume 校验口径）。 */
export const PRIVACY_POLICY_VERSION = 'document-redaction-v1';

/** preflight grant TTL（原版 PREFLIGHT_TTL_MS = 15min）。 */
export const PRIVACY_PREFLIGHT_TTL_MS = 15 * 60 * 1000;

/** pending_ai_request 保留期（原版 list 面 -30 days 清账口径）。 */
export const PRIVACY_PENDING_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** pending prompt 上限（原版 1e5）。 */
export const PRIVACY_PENDING_PROMPT_MAX = 100_000;

/** 单次 preflight/pending 附件上限（原版 30）。 */
export const PRIVACY_MAX_SOURCES = 30;

/** 数据密钥名（原版 RedactionCrypto KEY_NAME 同名——与原版 vault 数据兼容）。 */
export const PRIVACY_DATA_KEY_NAME = 'redaction.dataKey.v1';
const PRIVACY_DATA_MAGIC = Buffer.from('LVRD1', 'ascii');

/** .lvrules 加密规则包 framing（原版 strategyCodec 同口径）。 */
const RULE_PACKAGE_MAGIC = Buffer.from('LVRULE1', 'ascii');
const RULE_PACKAGE_AAD = Buffer.from('juscite-rule-package-v1', 'utf8');

// ---------------------------------------------------------------------------
// keychain 注入面（host.keychain 既有 capability 注册面的两段式装配）
// ---------------------------------------------------------------------------

/** host.keychain 达席形状（宿主装配注入；生产实现 = park 一次 host.keychain
 * 宿主调用经既有 park/裁决面往返，零新协议）。get/set = 原版 secrets
 * has/get/set 键值语义的最小面（数据密钥存取）。 */
export type PrivacyKeychain = {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
};

/** M06 台账只读投影（setRedactionLookup 两段式回接；模块不 import 模块 §5.4.2）。 */
export interface RedactionSourceView {
  id: string;
  displayName: string;
  status: string;
  caseId: string | null;
  documentId: string | null;
  sourceSha256: string;
  latestDerivativeId: string | null;
  derivative: { status: string; sourceSha256: string; sha256: string; path: string } | null;
}

export type RedactionLookup = (sourceId: string) => RedactionSourceView | null;

/** M06 review:decision 规则沉淀回接入参（批1-04 #12；宿主装配把本面注入
 * redaction 的 setReviewRuleSink——跨模块只走 host 装配注入，模块互不 import）。
 * value = 候选假名 token 字面（脱敏产物可出域物；原值不出 anonymizer 侧红线，
 * redaction-anonymizer 头注同口径）。 */
export interface ReviewRuleSinkInput {
  scope: 'source' | 'context' | 'global';
  sourceId: string | null;
  entityType: string;
  value: string;
  note: string;
}

export interface ReviewRuleSinkResult {
  id: string;
  deduped: boolean;
}

/** 审计联动形状（http-server 绑 M19 auditMounted.store.append；探针传记录器）。 */
export type PrivacyAuditAppend = (input: { kind: string; subject?: string; payload?: unknown }) => unknown;

// ---------------------------------------------------------------------------
// 密文盒（原版 RedactionCrypto 同 framing：LVRD1|iv12|tag16|ct AES-256-GCM；
// digest = HMAC-SHA256(dataKey, namespace + \0 + value)）
// ---------------------------------------------------------------------------

export class PrivacyVaultCipher {
  private keyPromise: Promise<Buffer> | null = null;

  constructor(private readonly keychain: () => PrivacyKeychain | null) {}

  /** keychain 两段式注入后复位（首次失败/换 keychain 都可重取）。 */
  reset(): void {
    this.keyPromise = null;
  }

  private dataKey(): Promise<Buffer> {
    if (!this.keyPromise) {
      this.keyPromise = (async () => {
        const kc = this.keychain();
        if (!kc) throw new RuntimeApiError('capability_unavailable', 'host.keychain is not reachable from this runtime process (shell safeStorage owns the ciphertext via the host.keychain capability face, B0-R3); privacy ciphertext stays fail-closed instead of storing plaintext', 503);
        const stored = await kc.get(PRIVACY_DATA_KEY_NAME);
        if (stored) {
          const decoded = Buffer.from(stored, 'base64');
          if (decoded.length !== 32) throw new RuntimeApiError('conflict', '隐私数据密钥无效（keychain 存量密钥长度非 32 字节）', 409);
          return decoded;
        }
        const created = randomBytes(32);
        await kc.set(PRIVACY_DATA_KEY_NAME, created.toString('base64'));
        return created;
      })().catch((err) => {
        this.keyPromise = null;
        throw err;
      });
    }
    return this.keyPromise;
  }

  async encrypt(plain: Buffer, aad: string): Promise<Buffer> {
    const key = await this.dataKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([PRIVACY_DATA_MAGIC, iv, cipher.getAuthTag(), ciphertext]);
  }

  async decrypt(payload: Buffer, aad: string): Promise<Buffer> {
    if (payload.length < PRIVACY_DATA_MAGIC.length + 12 + 16 || !payload.subarray(0, PRIVACY_DATA_MAGIC.length).equals(PRIVACY_DATA_MAGIC)) {
      throw new RuntimeApiError('conflict', '隐私密文格式无效（LVRD1 framing 校验失败）', 409);
    }
    const ivStart = PRIVACY_DATA_MAGIC.length;
    const tagStart = ivStart + 12;
    const dataStart = tagStart + 16;
    const key = await this.dataKey();
    const decipher = createDecipheriv('aes-256-gcm', key, payload.subarray(ivStart, tagStart));
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(payload.subarray(tagStart, dataStart));
    return Buffer.concat([decipher.update(payload.subarray(dataStart)), decipher.final()]);
  }

  async digest(value: string, namespace: string): Promise<string> {
    const key = await this.dataKey();
    return createHmac('sha256', key).update(namespace).update('\0').update(value).digest('hex');
  }
}

/** .lvrules 规则包加密（原版 encryptRulePackage 同 framing：LVRULE1|salt16|iv12|tag16|ct；
 * scryptSync(password, salt, 32) + AES-256-GCM，AAD=juscite-rule-package-v1）。 */
export function encryptRulePackage(value: unknown, password: string): Buffer {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(password, salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(RULE_PACKAGE_AAD);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([RULE_PACKAGE_MAGIC, salt, iv, cipher.getAuthTag(), ciphertext]);
}

/** .lvrules 规则包解密（原版 decryptRulePackage 同口径：magic 不对/解密失败具名
 * 分歧文案）。 */
export function decryptRulePackage(value: Buffer, password: string): unknown {
  const minimum = RULE_PACKAGE_MAGIC.length + 16 + 12 + 16;
  if (value.length < minimum || !value.subarray(0, RULE_PACKAGE_MAGIC.length).equals(RULE_PACKAGE_MAGIC)) {
    throw new Error('不是有效的 Juscite 加密规则包');
  }
  const saltStart = RULE_PACKAGE_MAGIC.length;
  const ivStart = saltStart + 16;
  const tagStart = ivStart + 12;
  const dataStart = tagStart + 16;
  try {
    const key = scryptSync(password, value.subarray(saltStart, ivStart), 32);
    const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(ivStart, tagStart));
    decipher.setAAD(RULE_PACKAGE_AAD);
    decipher.setAuthTag(value.subarray(tagStart, dataStart));
    return JSON.parse(Buffer.concat([decipher.update(value.subarray(dataStart)), decipher.final()]).toString('utf8'));
  } catch {
    throw new Error('规则包密码不正确或文件已损坏');
  }
}

// ---------------------------------------------------------------------------
// Store：模块自有 DB 唯一写者（privacy_context / privacy_rule / pending_ai_request）
// ---------------------------------------------------------------------------

export interface PrivacyRuleRow {
  id: string;
  contextId: string | null;
  scope: string;
  kind: string;
  entityType: string;
  valueHash: string;
  valueCipher: string;
  note: string;
  treatment: string;
  enabled: boolean;
  version: number;
  updatedAt: number;
}

interface RuleDbRow {
  id: string;
  context_id: string | null;
  scope: string;
  kind: string;
  entity_type: string;
  value_hash: string;
  value_cipher: string;
  note: string | null;
  treatment: string;
  enabled: number;
  version: number;
  updated_at: number;
  context_name?: string | null;
  conflict?: number;
}

interface RuleInsert {
  id: string;
  contextId: string | null;
  scope: string;
  kind: string;
  entityType: string;
  valueHash: string;
  valueCipher: string;
  note: string;
  treatment: string;
  enabled: number;
}

export interface PrivacyContextRow {
  id: string;
  kind: string;
  caseId: string | null;
  name: string;
  ruleVersion: number;
  mappingVersion: number;
}

export interface PendingRequestRow {
  id: string;
  scope: string;
  sessionId: string | null;
  modelId: string | null;
  promptCipher: string;
  selectionsJson: string;
  policyVersion: string;
  createdAt: number;
  updatedAt: number;
}

interface PendingDbRow {
  id: string;
  scope: string;
  session_id: string | null;
  model_id: string | null;
  prompt_cipher: string;
  selections_json: string;
  policy_version: string;
  created_at: number;
  updated_at: number;
}

export class PrivacyVaultStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS privacy_context (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        case_id TEXT,
        name TEXT NOT NULL,
        rule_version INTEGER NOT NULL DEFAULT 1,
        mapping_version INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS privacy_rule (
        id TEXT PRIMARY KEY,
        context_id TEXT,
        source_id TEXT,
        scope TEXT NOT NULL,
        kind TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        value_hash TEXT,
        value_cipher TEXT,
        note TEXT,
        treatment TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        version INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_privacy_rule_identity
        ON privacy_rule(COALESCE(context_id,''),COALESCE(source_id,''),scope,kind,entity_type,value_hash)
        WHERE value_hash IS NOT NULL;
      CREATE TABLE IF NOT EXISTS pending_ai_request (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        session_id TEXT,
        model_id TEXT,
        prompt_cipher TEXT NOT NULL,
        selections_json TEXT NOT NULL,
        policy_version TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  // ---- context ----

  /** 幂等 upsert（原版 createPrivacyContext ON CONFLICT DO UPDATE 同语义）。 */
  ensureContext(input: { id: string; kind: string; caseId: string | null; name: string }): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO privacy_context (id, kind, case_id, name, rule_version, mapping_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
      )
      .run(input.id, input.kind, input.caseId, input.name, now, now);
  }

  getContext(id: string): PrivacyContextRow | undefined {
    const r = this.db.prepare('SELECT * FROM privacy_context WHERE id = ?').get(id) as
      | { id: string; kind: string; case_id: string | null; name: string; rule_version: number; mapping_version: number }
      | undefined;
    return r ? { id: r.id, kind: r.kind, caseId: r.case_id, name: r.name, ruleVersion: r.rule_version, mappingVersion: r.mapping_version } : undefined;
  }

  // ---- rule ----

  /** 新建（唯一索引冲突原样抛——create 面 409 具名）。 */
  insertRule(row: RuleInsert): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO privacy_rule (id, context_id, scope, kind, entity_type, value_hash, value_cipher, note, treatment, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.contextId, row.scope, row.kind, row.entityType, row.valueHash, row.valueCipher, row.note, row.treatment, row.enabled, now, now);
  }

  /** 导入去重插（原版 INSERT OR IGNORE 同语义；返回 changes）。 */
  insertRuleIgnore(row: RuleInsert): number {
    const now = Date.now();
    const info = this.db
      .prepare(
        `INSERT OR IGNORE INTO privacy_rule (id, context_id, scope, kind, entity_type, value_hash, value_cipher, note, treatment, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.contextId, row.scope, row.kind, row.entityType, row.valueHash, row.valueCipher, row.note, row.treatment, row.enabled, now, now);
    return Number(info.changes);
  }

  /** M06 review:decision 回接专用插（批1-04 #12；幂等 OR IGNORE + source_id
   * 落列——scope='source' 行走 privacy_rule.source_id，既有 create/import 面
   * 不涉及该列，单开方法不触两套既有 SQL）。返回 changes（0 = 幂等命中）+
   * 实际行 id（幂等命中 = 回查既有行 id，调用方不拿幻影 uuid）。 */
  insertReviewRule(row: RuleInsert & { sourceId: string | null }): { changes: number; id: string } {
    const now = Date.now();
    const info = this.db
      .prepare(
        `INSERT OR IGNORE INTO privacy_rule (id, context_id, source_id, scope, kind, entity_type, value_hash, value_cipher, note, treatment, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.contextId, row.sourceId, row.scope, row.kind, row.entityType, row.valueHash, row.valueCipher, row.note, row.treatment, row.enabled, now, now);
    const changes = Number(info.changes);
    if (changes > 0) return { changes, id: row.id };
    const existing = this.db
      .prepare(
        `SELECT id FROM privacy_rule
         WHERE context_id IS ? AND source_id IS ? AND scope = ? AND kind = ? AND entity_type = ? AND value_hash = ?`,
      )
      .get(row.contextId, row.sourceId, row.scope, row.kind, row.entityType, row.valueHash) as { id: string } | undefined;
    return { changes, id: existing?.id ?? row.id };
  }

  getRule(id: string): PrivacyRuleRow | undefined {
    const r = this.db.prepare('SELECT * FROM privacy_rule WHERE id = ?').get(id) as RuleDbRow | undefined;
    return r ? ruleToRow(r) : undefined;
  }

  toggleRule(id: string, enabled: boolean): void {
    this.db
      .prepare(`UPDATE privacy_rule SET enabled = ?, version = version + 1, updated_at = ? WHERE id = ?`)
      .run(enabled ? 1 : 0, Date.now(), id);
  }

  deleteRule(id: string): void {
    this.db.prepare('DELETE FROM privacy_rule WHERE id = ?').run(id);
  }

  /** #87 台账（含 context_name 投影 + 同哈希反类冲突检测，原版 SQL 同构）。 */
  listRuleRows(): RuleDbRow[] {
    return this.db
      .prepare(
        `SELECT r.*, c.name AS context_name,
          EXISTS(SELECT 1 FROM privacy_rule other
            WHERE other.id<>r.id AND other.enabled=1 AND r.enabled=1
              AND COALESCE(other.context_id,'')=COALESCE(r.context_id,'')
              AND other.scope=r.scope AND other.entity_type=r.entity_type
              AND other.value_hash=r.value_hash AND other.kind<>r.kind) AS conflict
        FROM privacy_rule r LEFT JOIN privacy_context c ON c.id=r.context_id
        WHERE r.scope IN ('global','context')
        ORDER BY r.updated_at DESC`,
      )
      .all() as RuleDbRow[];
  }

  /** #91 按 ids 导出序（updated_at ASC，原版同口径；ids 已去重截 5000）。 */
  listRulesByIds(ids: string[]): RuleDbRow[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    return this.db
      .prepare(`SELECT * FROM privacy_rule WHERE scope IN ('global','context') AND id IN (${placeholders}) ORDER BY updated_at`)
      .all(...ids) as RuleDbRow[];
  }

  listAllRuleRows(): RuleDbRow[] {
    return this.db
      .prepare(`SELECT * FROM privacy_rule WHERE scope IN ('global','context') ORDER BY updated_at`)
      .all() as RuleDbRow[];
  }

  /** 规则变更 → rule_version bump（contextId=null = 全量；原版联动 stale
   * redaction_source 属 M06 域，不跨模块写，具名适配）。 */
  bumpRuleVersion(contextId: string | null): void {
    const now = Date.now();
    if (contextId) {
      this.db.prepare(`UPDATE privacy_context SET rule_version = rule_version + 1, updated_at = ? WHERE id = ?`).run(now, contextId);
    } else {
      this.db.prepare(`UPDATE privacy_context SET rule_version = rule_version + 1, updated_at = ?`).run(now);
    }
  }

  ruleCount(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM privacy_rule').get() as { n: number }).n);
  }

  /** 导入事务（同步 SQL；密文预处理在调用方完成）。ignored = OR IGNORE 去重
   * 未插行数（原版 else skipped++ 同构，由调用方并入 skipped）。 */
  importPrepared(rows: RuleInsert[]): { imported: number; ignored: number; affected: (string | null)[] } {
    let imported = 0;
    let ignored = 0;
    const affected = new Set<string | null>();
    const tx = this.db.transaction(() => {
      for (const row of rows) {
        if (this.insertRuleIgnore(row) > 0) {
          imported += 1;
          affected.add(row.contextId);
        } else {
          ignored += 1;
        }
      }
    });
    tx();
    return { imported, ignored, affected: [...affected] };
  }

  // ---- pending ----

  insertPending(row: PendingRequestRow): void {
    this.db
      .prepare(
        `INSERT INTO pending_ai_request (id, scope, session_id, model_id, prompt_cipher, selections_json, policy_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.scope, row.sessionId, row.modelId, row.promptCipher, row.selectionsJson, row.policyVersion, row.createdAt, row.updatedAt);
  }

  getPending(id: string): PendingRequestRow | undefined {
    const r = this.db.prepare('SELECT * FROM pending_ai_request WHERE id = ?').get(id) as PendingDbRow | undefined;
    return r ? pendingToRow(r) : undefined;
  }

  listPending(scope?: string): PendingRequestRow[] {
    const rows = (
      scope
        ? this.db.prepare('SELECT * FROM pending_ai_request WHERE scope = ? ORDER BY created_at DESC').all(scope)
        : this.db.prepare('SELECT * FROM pending_ai_request ORDER BY created_at DESC').all()
    ) as PendingDbRow[];
    return rows.map(pendingToRow);
  }

  /** 超 30 天清账（原版 list 面 DELETE WHERE created_at < datetime('now','-30 days') 同口径）。 */
  purgeExpiredPending(cutoffMs: number): void {
    this.db.prepare('DELETE FROM pending_ai_request WHERE created_at < ?').run(cutoffMs);
  }

  deletePending(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM pending_ai_request WHERE id = ?').run(id).changes) > 0;
  }

  pendingCount(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM pending_ai_request').get() as { n: number }).n);
  }

  close(): void {
    this.db.close();
  }
}

function ruleToRow(r: RuleDbRow): PrivacyRuleRow {
  return {
    id: r.id,
    contextId: r.context_id ?? null,
    scope: r.scope,
    kind: r.kind,
    entityType: r.entity_type,
    valueHash: r.value_hash ?? '',
    valueCipher: r.value_cipher ?? '',
    note: r.note ?? '',
    treatment: r.treatment,
    enabled: r.enabled === 1,
    version: r.version,
    updatedAt: r.updated_at,
  };
}

function pendingToRow(r: PendingDbRow): PendingRequestRow {
  return {
    id: r.id,
    scope: r.scope,
    sessionId: r.session_id,
    modelId: r.model_id,
    promptCipher: r.prompt_cipher,
    selectionsJson: r.selections_json,
    policyVersion: r.policy_version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// ---------------------------------------------------------------------------
// C3 面（rehydrate / maps / profiles——零改动保留）
// ---------------------------------------------------------------------------

export interface VaultMapRef {
  handle: string;
  bytes: number;
  modifiedAt: number;
}

export interface RestoreOutcome {
  status: 'restored' | 'partial';
  restored: string;
  unmatchedAliases: boolean;
}

/** 回填一次（公开入口 rehydrate）：文本走 stdin、结果走 stdout，不落本仓。 */
export async function rehydrateViaPublicCli(deps: {
  packageRoot?: string;
  pythonLauncher: string;
  vaultDir: string;
  timeoutMs: number;
}, input: { text: string; mapHandle: string }): Promise<RestoreOutcome> {
  if (!deps.packageRoot || !existsSync(join(deps.packageRoot, 'src', 'legal_anonymizer', '__init__.py'))) {
    throw new RuntimeApiError('capability_unavailable', 'privacy vault engine is not configured (set Config.packageRoot to the legal-cn-anonymizer repo root)', 503);
  }
  if (typeof input.mapHandle !== 'string' || !MAP_HANDLE_PATTERN.test(input.mapHandle)) {
    throw new RuntimeApiError('validation_error', `mapHandle must be a vault-local file name matching ${MAP_HANDLE_PATTERN.source}`, 400);
  }
  const mapPath = join(deps.vaultDir, input.mapHandle);
  if (!existsSync(mapPath)) {
    throw new RuntimeApiError('not_found', `vault map not found: ${input.mapHandle}`, 404);
  }
  const r = await runPythonCli({
    launcher: deps.pythonLauncher,
    args: ['-m', 'legal_anonymizer', 'rehydrate', '-', '--map', mapPath, '-o', '-'],
    env: { PYTHONPATH: join(deps.packageRoot, 'src') },
    cwd: deps.vaultDir,
    stdin: input.text,
    timeoutMs: deps.timeoutMs,
  });
  if (r.timedOut) {
    throw new RuntimeApiError('provider_unavailable', `anonymizer rehydrate timed out after ${deps.timeoutMs}ms`, 503);
  }
  // 公开文档退出码：0 ok / 6 部分回填（unmatched aliases）/ 其余 error
  if (r.code === 0) return { status: 'restored', restored: r.stdout, unmatchedAliases: false };
  if (r.code === 6) return { status: 'partial', restored: r.stdout, unmatchedAliases: true };
  throw new RuntimeApiError('provider_unavailable', `anonymizer rehydrate exited ${r.code}: ${r.stderrTail.slice(-300)}`, 503);
}

/** vault 目录句柄清单（只回元数据；内容零读取）。 */
export function listVaultMaps(vaultDir: string): VaultMapRef[] {
  if (!existsSync(vaultDir)) return [];
  const out: VaultMapRef[] = [];
  for (const name of readdirSync(vaultDir)) {
    if (!MAP_HANDLE_PATTERN.test(name)) continue;
    const st = statSync(join(vaultDir, name));
    if (!st.isFile()) continue;
    out.push({ handle: name, bytes: st.size, modifiedAt: st.mtimeMs });
  }
  return out.sort((a, b) => a.handle.localeCompare(b.handle));
}

/** profiles/ 规则文件引用清单（兼容其 profiles/ 口径；只列相对路径与字节数）。 */
export function listAnonymizerProfiles(packageRoot: string | undefined): { root: string; files: { path: string; bytes: number }[] } {
  if (!packageRoot || !existsSync(join(packageRoot, 'profiles'))) {
    throw new RuntimeApiError('capability_unavailable', 'anonymizer profiles are not available (set Config.packageRoot to the legal-cn-anonymizer repo root)', 503);
  }
  const files: { path: string; bytes: number }[] = [];
  const walk = (dir: string, rel: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const r = rel ? `${rel}/${name}` : name;
      const st = statSync(p);
      if (st.isDirectory()) walk(p, r);
      else if (st.isFile()) files.push({ path: r, bytes: st.size });
    }
  };
  walk(join(packageRoot, 'profiles'), '');
  return { root: join(packageRoot, 'profiles'), files };
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface PrivacyModuleHandle {
  module: RuntimeModule;
  vaultDir(): string;
  packageRoot(): string | undefined;
  store: PrivacyVaultStore;
  /** host.keychain 达席（宿主装配注入；缺省 null = 密文写面 503 fail-closed）。 */
  setKeychain(fn: PrivacyKeychain | null): void;
  /** M06 台账只读投影回接（redaction 后挂时由宿主装配回接；探针同型注入）。 */
  setRedactionLookup(fn: RedactionLookup | null): void;
  /** M06 review:decision 规则沉淀回接（批1-04 #12；误报→kind=whitelist 幂等
   * 落 privacy_rule，source/context/global 三作用域）。 */
  appendReviewRule(input: ReviewRuleSinkInput): Promise<ReviewRuleSinkResult>;
}

/** 工厂：deps.vaultDir = 与 M06 共享的 anonymizer 侧 vault 目录（宿主装配层
 * 传同一绝对路径）。deps.dbPath 缺省 = <vaultDir 同目录>/juscite.privacy.vault.db。 */
export function createPrivacyVaultModule(deps: {
  vaultDir: string;
  dbPath?: string;
  packageRoot?: string;
  pythonLauncher?: string;
  auditAppend?: PrivacyAuditAppend;
}): PrivacyModuleHandle {
  let packageRoot = deps.packageRoot;
  const dbPath = deps.dbPath ?? join(dirname(deps.vaultDir), `${PRIVACY_MODULE_NAME}.db`);
  const store = new PrivacyVaultStore(dbPath);

  let keychain: PrivacyKeychain | null = null;
  let redactionLookup: RedactionLookup | null = null;
  const cipher = new PrivacyVaultCipher(() => keychain);

  /** preflight grant（原版内存 grants 同构：TTL 15min；HTTP 面以随机 grant
   * 令牌为凭——原版绑 event.sender.id 属 IPC 面特有，具名适配）。 */
  interface PreflightGrant {
    sourceIds: string[];
    expiresAt: number;
  }
  const grants = new Map<string, PreflightGrant>();
  const purgeExpiredGrants = (): void => {
    const now = Date.now();
    for (const [id, grant] of grants) if (grant.expiresAt <= now) grants.delete(id);
  };

  const audit = (kind: string, subject: string | undefined, payload: unknown): void => {
    try {
      deps.auditAppend?.({ kind, subject, payload });
    } catch {
      // 审计通道故障不吞业务语义（fail-open 观测面；链校验由 M19 verify 具名）
    }
  };

  const requireKeychain = (): PrivacyKeychain => {
    if (!keychain) {
      throw new RuntimeApiError('capability_unavailable', 'host.keychain is not reachable from this runtime process (shell safeStorage owns the ciphertext via the host.keychain capability face, B0-R3); privacy ciphertext stays fail-closed instead of storing plaintext', 503);
    }
    return keychain;
  };

  const requireRedactionLookup = (): RedactionLookup => {
    if (!redactionLookup) {
      throw new RuntimeApiError('capability_unavailable', 'redaction lookup not wired (host assembly missing); preflight/delivery faces need the M06 source ledger', 503);
    }
    return redactionLookup;
  };

  const sha256File = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

  /** ready 项的派生完整性复核（原版 validatedPreflightStatus 同构；失守 →
   * 投影 'stale'，不代写 redaction_source——M06 域唯一写者）。 */
  const validatedStatus = (view: RedactionSourceView): string => {
    if (view.status !== 'ready') return view.status;
    try {
      const d = view.derivative;
      if (!view.latestDerivativeId || !d) throw new Error('missing derivative');
      if (d.status !== 'final' || d.sourceSha256 !== view.sourceSha256) throw new Error('invalid derivative record');
      if (!existsSync(d.path) || sha256File(d.path) !== d.sha256) throw new Error('derivative checksum mismatch');
      return 'ready';
    } catch {
      return 'stale';
    }
  };

  const contextIdFor = (view: RedactionSourceView): { id: string; kind: string; name: string } => {
    if (view.caseId) return { id: `privacy-case-${view.caseId}`, kind: 'case', name: '案件脱敏上下文' };
    if (view.documentId) return { id: `privacy-document-${view.documentId}`, kind: 'standalone', name: view.displayName };
    return { id: `privacy-standalone-${view.id}`, kind: 'standalone', name: view.displayName };
  };

  interface PreflightItem {
    key: string;
    name: string;
    sourceId: string | null;
    status: string;
    selected: boolean;
    canRedact: boolean;
    blockedReason?: string;
  }

  const preflightItem = (lookup: RedactionLookup, sourceId: string): PreflightItem => {
    const view = lookup(sourceId);
    if (!view) {
      return { key: sourceId, name: sourceId, sourceId: null, status: 'failed', selected: false, canRedact: false, blockedReason: '待发送附件来源不存在，请重新执行发送前检查' };
    }
    // privacy_context 幂等联动（原版 ensureSource 同构；case/document/standalone 三型）
    const ctxRef = contextIdFor(view);
    store.ensureContext({ id: ctxRef.id, kind: ctxRef.kind, caseId: view.caseId, name: ctxRef.name });
    const status = validatedStatus(view);
    return { key: sourceId, name: view.displayName, sourceId, status, selected: status === 'ready', canRedact: status !== 'processing' };
  };

  const pendingSourceIds = (row: PendingRequestRow): string[] => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.selectionsJson);
    } catch {
      throw new RuntimeApiError('conflict', '待发送请求的附件记录无效', 409);
    }
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > PRIVACY_MAX_SOURCES || !parsed.every((x) => typeof x === 'string')) {
      throw new RuntimeApiError('conflict', '待发送请求的附件记录无效', 409);
    }
    return [...new Set(parsed as string[])];
  };

  const pendingStatus = (lookup: RedactionLookup, sourceIds: string[]): { status: string; readyCount: number; reviewSourceId: string | null } => {
    const states = sourceIds.map((id) => lookup(id)?.status);
    const readyCount = states.filter((s) => s === 'ready').length;
    const reviewIndex = states.findIndex((s) => s === 'needs_review');
    const reviewSourceId = reviewIndex >= 0 ? sourceIds[reviewIndex]! : null;
    if (sourceIds.length > 0 && readyCount === sourceIds.length) return { status: 'ready', readyCount, reviewSourceId: null };
    if (reviewSourceId) return { status: 'needs_review', readyCount, reviewSourceId };
    if (states.some((s) => s === 'processing')) return { status: 'processing', readyCount, reviewSourceId: null };
    return { status: 'blocked', readyCount, reviewSourceId: null };
  };

  const pendingView = (lookup: RedactionLookup, row: PendingRequestRow): Record<string, unknown> => {
    const sourceIds = pendingSourceIds(row);
    const state = pendingStatus(lookup, sourceIds);
    return {
      id: row.id,
      scope: row.scope,
      sessionId: row.sessionId,
      modelId: row.modelId,
      status: state.status,
      reviewSourceId: state.reviewSourceId,
      fileCount: sourceIds.length,
      readyCount: state.readyCount,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  };

  /** 值投影（原版 rulePreview 同构：≤2 字符全掩，否则首字符+•*min(6,len-2)+尾字符）。 */
  const rulePreview = (value: string): string =>
    value.length <= 2 ? '••' : `${value.slice(0, 1)}${'•'.repeat(Math.min(6, value.length - 2))}${value.slice(-1)}`;

  const module: RuntimeModule<{
    packageRoot?: string;
    pythonLauncher?: string;
    timeoutMs?: number;
  }> = {
    name: PRIVACY_MODULE_NAME,
    Config: {
      type: 'object',
      properties: {
        packageRoot: { type: 'string', description: 'legal-cn-anonymizer 仓根（含 src/legal_anonymizer 与 profiles/）；缺省 = capability unavailable、restore 面 503 fail-closed' },
        pythonLauncher: { type: 'string', description: 'Python 启动器命令行（空格分段，如 "py -3"）；改变 rehydrate 子进程的拉起方式' },
        timeoutMs: { type: 'number', minimum: 5000, maximum: 600000, default: 60000, description: '单次 rehydrate 子进程超时；超时 → 503 具名' },
      },
    },
    inject: [],
    apply(ctx: ModuleContext, config: { packageRoot?: string; pythonLauncher?: string; timeoutMs?: number }): void {
      if (config.packageRoot !== undefined) {
        if (typeof config.packageRoot !== 'string' || !config.packageRoot.trim()) {
          throw new ModuleHostError('module_config_invalid', `${PRIVACY_MODULE_NAME}: packageRoot must be a non-empty string when present`);
        }
        packageRoot = config.packageRoot;
      }
      const launcher = config.pythonLauncher ?? deps.pythonLauncher ?? 'py -3';
      const timeoutMs = config.timeoutMs ?? 60_000;
      mkdirSync(deps.vaultDir, { recursive: true });

      const engineFace = (): { packageRoot: string; pythonLauncher: string; vaultDir: string; timeoutMs: number } => {
        if (!packageRoot || !existsSync(join(packageRoot, 'src', 'legal_anonymizer', '__init__.py'))) {
          throw new RuntimeApiError('capability_unavailable', 'privacy vault engine is not configured (set Config.packageRoot to the legal-cn-anonymizer repo root)', 503);
        }
        return { packageRoot, pythonLauncher: launcher, vaultDir: deps.vaultDir, timeoutMs };
      };

      ctx.capabilities.register({
        id: 'juscite.privacy.vault.restore',
        title: 'Privacy vault (rehydrate via legal-cn-anonymizer public CLI)',
        executor: 'runtime',
        scope: 'turn',
        policy: 'on-request',
        state: packageRoot && existsSync(join(packageRoot, 'src', 'legal_anonymizer', '__init__.py'))
          ? { status: 'available', enabled: true }
          : { status: 'unavailable', enabled: false },
      });
      ctx.capabilities.register({
        id: 'juscite.privacy.vault.rules',
        title: 'Privacy rules (CRUD + .lvrules encrypted package; value_cipher via host.keychain data key)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });
      ctx.capabilities.register({
        id: 'juscite.privacy.vault.delivery',
        title: 'Pending AI ciphertext delivery (preflight/pending; prompt_cipher via host.keychain)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });

      // ---- C3 面（四条既有路由，位次不变）----

      // POST /restore-text —— 回填（产物只在响应内存中，不落本仓）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.privacy.vault/restore-text',
        handler: async (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.text !== 'string' || !b.text) {
            throw new RuntimeApiError('validation_error', 'restore-text needs a non-empty string text', 400);
          }
          if (typeof b.mapHandle !== 'string' || !b.mapHandle) {
            throw new RuntimeApiError('validation_error', 'restore-text needs a string mapHandle (vault-local *.map.json name)', 400);
          }
          const out = await rehydrateViaPublicCli(engineFace(), { text: b.text, mapHandle: b.mapHandle });
          return out;
        },
      });
      // GET /maps —— vault 句柄清单（只元数据）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.privacy.vault/maps',
        handler: () => {
          engineFace();
          const maps = listVaultMaps(deps.vaultDir);
          return { maps, count: maps.length };
        },
      });
      // GET /maps/:id —— 单句柄元数据（内容零读取）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.privacy.vault/maps/:id',
        handler: (_req, match) => {
          engineFace();
          const handle = match.params.id ?? '';
          if (!MAP_HANDLE_PATTERN.test(handle)) {
            throw new RuntimeApiError('validation_error', `mapHandle must match ${MAP_HANDLE_PATTERN.source}`, 400);
          }
          const ref = listVaultMaps(deps.vaultDir).find((m) => m.handle === handle);
          if (!ref) throw new RuntimeApiError('not_found', `vault map not found: ${handle}`, 404);
          return ref;
        },
      });
      // GET /profiles —— anonymizer profiles/ 规则文件引用面（兼容口径锚点）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.privacy.vault/profiles',
        handler: () => listAnonymizerProfiles(packageRoot),
      });

      // ---- B5 批4b 12 条（#79/#80/#81/#82/#83/#84/#87/#88/#89/#90/#91/#92；
      // 依链序追加在本模块段尾，probe-host-route-table [139..150] 逐位钉住）----

      // #79 POST /preflight —— 发送前检查（源状态投影 + ready 派生完整性复核；
      // 附件 ref 解析属壳工作区域，runtime 入参 = M06 已登记源 ids，具名适配）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.privacy.vault/preflight',
        handler: (_req, _match, body) => {
          const lookup = requireRedactionLookup();
          const b = body as Record<string, unknown> | undefined;
          const sourceIds = Array.isArray(b?.sourceIds)
            ? [...new Set((b.sourceIds as unknown[]).filter((x): x is string => typeof x === 'string' && x.length > 0))]
            : null;
          if (!sourceIds || sourceIds.length === 0 || sourceIds.length > PRIVACY_MAX_SOURCES) {
            throw new RuntimeApiError('validation_error', `preflight needs 1..${PRIVACY_MAX_SOURCES} redaction sourceIds（附件清单无效或数量过多）`, 400);
          }
          purgeExpiredGrants();
          const items = sourceIds.map((sourceId) => preflightItem(lookup, sourceId));
          const preflightId = randomUUID();
          const expiresAt = Date.now() + PRIVACY_PREFLIGHT_TTL_MS;
          grants.set(preflightId, {
            sourceIds: items.flatMap((item) => (item.sourceId ? [item.sourceId] : [])),
            expiresAt,
          });
          return { preflightId, expiresAt: new Date(expiresAt).toISOString(), items };
        },
      });
      // #80 POST /preflight/unlock —— granted 项逐项复核；PDF 密码域具名 501
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.privacy.vault/preflight/unlock',
        handler: (_req, _match, body) => {
          const lookup = requireRedactionLookup();
          const b = body as Record<string, unknown> | undefined;
          purgeExpiredGrants();
          const grant = typeof b?.preflightId === 'string' ? grants.get(b.preflightId) : undefined;
          if (!grant) throw new RuntimeApiError('validation_error', '发送前检查已失效，请重新检查', 400);
          const key = typeof b?.key === 'string' ? b.key : '';
          if (!key || !grant.sourceIds.includes(key)) {
            throw new RuntimeApiError('not_found', `加密附件不属于本次发送前检查：${key || '(空 key)'}`, 404);
          }
          if (b?.password !== undefined) {
            throw new RuntimeApiError('not_implemented', 'PDF 密码解锁域属 redaction-ocr.exe 二进制本体（§9.3 裁定不接，页面域具名顺延）；本面为文本引擎形态的逐项复核', 501);
          }
          return preflightItem(lookup, key);
        },
      });
      // #81 POST /pending —— pending:create（prompt 密文投递，grant 一次性消费）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.privacy.vault/pending',
        handler: async (_req, _match, body) => {
          const lookup = requireRedactionLookup();
          requireKeychain();
          const b = body as Record<string, unknown> | undefined;
          const prompt = typeof b?.prompt === 'string' ? b.prompt.trim() : '';
          if (!prompt || prompt.length > PRIVACY_PENDING_PROMPT_MAX) {
            throw new RuntimeApiError('validation_error', `待发送问题为空或过长（≤${PRIVACY_PENDING_PROMPT_MAX} 字符）`, 400);
          }
          if (!b || !(PRIVACY_PENDING_SCOPES as readonly string[]).includes(String(b.scope))) {
            throw new RuntimeApiError('validation_error', '待发送请求范围无效（chat|document）', 400);
          }
          const scope = String(b.scope);
          purgeExpiredGrants();
          store.purgeExpiredPending(Date.now() - PRIVACY_PENDING_RETENTION_MS);
          const grant = typeof b?.preflightId === 'string' ? grants.get(b.preflightId) : undefined;
          if (!grant) throw new RuntimeApiError('validation_error', '发送前检查已失效，请重新检查', 400);
          const sourceIds = grant.sourceIds;
          if (sourceIds.length === 0) throw new RuntimeApiError('validation_error', '没有可等待脱敏的附件', 400);
          const safeAttachments = sourceIds.map((sourceId) => {
            const view = lookup(sourceId);
            if (!view) throw new RuntimeApiError('conflict', '待发送附件来源不存在', 409);
            return view.documentId
              ? { sourceId, name: view.displayName, documentId: view.documentId }
              : { sourceId, name: view.displayName };
          });
          const state = pendingStatus(lookup, sourceIds);
          if (state.status === 'ready') throw new RuntimeApiError('conflict', '附件已全部就绪，可直接确认发送', 409);
          const id = randomUUID();
          const encrypted = (
            await cipher.encrypt(Buffer.from(JSON.stringify({ prompt, attachments: safeAttachments }), 'utf8'), `pending-ai:${id}`)
          ).toString('base64');
          const now = Date.now();
          store.insertPending({
            id,
            scope,
            sessionId: typeof b?.sessionId === 'string' ? b.sessionId : null,
            modelId: typeof b?.modelId === 'string' ? b.modelId : null,
            promptCipher: encrypted,
            selectionsJson: JSON.stringify(sourceIds),
            policyVersion: PRIVACY_POLICY_VERSION,
            createdAt: now,
            updatedAt: now,
          });
          if (typeof b.preflightId === 'string') grants.delete(b.preflightId); // grant 一次性消费（原版同构）
          audit('redaction.ai.defer', id, { scope, fileCount: sourceIds.length });
          return pendingView(lookup, store.getPending(id)!);
        },
      });
      // #82 GET /pending —— pending:list（>30 天清账；坏行跳过不冒充）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.privacy.vault/pending',
        handler: (_req, match) => {
          const lookup = requireRedactionLookup();
          const scopeParam = match.query.get('scope');
          if (scopeParam !== null && !(PRIVACY_PENDING_SCOPES as readonly string[]).includes(scopeParam)) {
            throw new RuntimeApiError('validation_error', '待发送请求范围无效（chat|document）', 400);
          }
          store.purgeExpiredPending(Date.now() - PRIVACY_PENDING_RETENTION_MS);
          const rows = store.listPending(scopeParam ?? undefined);
          const items: Record<string, unknown>[] = [];
          for (const row of rows) {
            try {
              items.push(pendingView(lookup, row));
            } catch {
              // 台账坏行（selections 损坏）跳过——原版 flatMap try/catch 同构
            }
          }
          return { items, count: items.length, keychain: keychain ? 'available' : 'unavailable', policyVersion: PRIVACY_POLICY_VERSION };
        },
      });
      // #83 POST /pending/:id/resume —— 就绪后取回（密文解密只在响应内存）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.privacy.vault/pending/:id/resume',
        handler: async (_req, match) => {
          const lookup = requireRedactionLookup();
          requireKeychain();
          const id = match.params.id ?? '';
          if (!/^[0-9a-f-]{36}$/i.test(id)) throw new RuntimeApiError('validation_error', '待发送请求标识无效', 400);
          const row = store.getPending(id);
          if (!row) throw new RuntimeApiError('not_found', '待发送请求不存在或已处理', 404);
          const sourceIds = pendingSourceIds(row);
          if (pendingStatus(lookup, sourceIds).status !== 'ready') {
            throw new RuntimeApiError('conflict', '附件尚未全部完成脱敏与复核', 409);
          }
          if (row.policyVersion !== PRIVACY_POLICY_VERSION) {
            throw new RuntimeApiError('conflict', '脱敏策略已升级，请重新创建请求', 409);
          }
          let payload: { prompt?: unknown; attachments?: unknown };
          try {
            payload = JSON.parse((await cipher.decrypt(Buffer.from(row.promptCipher, 'base64'), `pending-ai:${row.id}`)).toString('utf8'));
          } catch {
            throw new RuntimeApiError('conflict', '待发送请求密文内容无效（解密失败）', 409);
          }
          if (!payload.prompt || !Array.isArray(payload.attachments)) {
            throw new RuntimeApiError('conflict', '待发送请求密文内容无效', 409);
          }
          audit('redaction.ai.resume', row.id, { scope: row.scope, fileCount: sourceIds.length });
          return { id: row.id, scope: row.scope, sessionId: row.sessionId, modelId: row.modelId, prompt: payload.prompt, attachments: payload.attachments };
        },
      });
      // #84 DELETE /pending/:id —— pending:discard
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.privacy.vault/pending/:id',
        handler: (_req, match) => {
          const id = match.params.id ?? '';
          if (!/^[0-9a-f-]{36}$/i.test(id)) throw new RuntimeApiError('validation_error', '待发送请求标识无效', 400);
          const changed = store.deletePending(id);
          if (changed) audit('redaction.ai.discard', id, {});
          return { ok: true };
        },
      });
      // #87 GET /rules —— rule:list（值只出 valuePreview 掩面；keychain 不可达/
      // 密文损坏逐行投影「映射不可用」，不冒充——原版逐行 try/catch 同构）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.privacy.vault/rules',
        handler: async () => {
          const rules: Record<string, unknown>[] = [];
          for (const row of store.listRuleRows()) {
            let value = '';
            try {
              value = (await cipher.decrypt(Buffer.from(String(row.value_cipher ?? ''), 'base64'), `privacy-rule:${row.id}`)).toString('utf8');
            } catch {
              // 密钥不可达/密文损坏 → 掩面投影「映射不可用」（原版同构，不抛）
            }
            rules.push({
              id: row.id,
              contextId: row.context_id ?? null,
              contextName: row.context_name ?? null,
              scope: row.scope,
              kind: row.kind,
              entityType: row.entity_type,
              valuePreview: value ? rulePreview(value) : '映射不可用',
              treatment: row.treatment,
              note: row.note ?? '',
              enabled: row.enabled === 1,
              version: row.version,
              conflict: row.conflict === 1,
              updatedAt: row.updated_at,
            });
          }
          return { rules, count: rules.length };
        },
      });
      // #88 POST /rules —— rule:create（value_cipher 落库；审计只带 valueHash）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.privacy.vault/rules',
        handler: async (_req, _match, body) => {
          requireKeychain();
          const b = body as Record<string, unknown> | undefined;
          const value = typeof b?.value === 'string' ? b.value.trim() : '';
          const scope = b?.scope;
          const kind = b?.kind;
          const type = b?.entityType;
          const contextId = scope === 'context' && typeof b?.contextId === 'string' ? b.contextId : null;
          if (!scope || !(PRIVACY_RULE_SCOPES as readonly string[]).includes(String(scope)) || !kind || !(PRIVACY_RULE_KINDS as readonly string[]).includes(String(kind))) {
            throw new RuntimeApiError('validation_error', '规则类型或作用域无效', 400);
          }
          if (!type || !(PRIVACY_RULE_TYPES as readonly string[]).includes(String(type))) {
            throw new RuntimeApiError('validation_error', '敏感类型无效', 400);
          }
          if (value.length < 2 || value.length > 200) {
            throw new RuntimeApiError('validation_error', '规则值长度需为 2—200 个字符', 400);
          }
          if (scope === 'context' && (!contextId || !store.getContext(contextId))) {
            throw new RuntimeApiError('validation_error', '请选择有效项目（privacy_context 不存在）', 400);
          }
          if (kind === 'whitelist' && (PRIVACY_HIGH_RISK_TYPES as readonly string[]).includes(String(type))) {
            throw new RuntimeApiError('validation_error', '该高风险类型不能加入白名单', 400);
          }
          const treatment = (PRIVACY_RULE_TREATMENTS as readonly string[]).includes(String(b?.treatment ?? '')) ? (b!.treatment as string) : 'pseudonym';
          const id = randomUUID();
          const valueHash = await cipher.digest(value, `privacy-rule:${scope}:${contextId ?? 'global'}:${type}`);
          const valueCipher = (await cipher.encrypt(Buffer.from(value, 'utf8'), `privacy-rule:${id}`)).toString('base64');
          try {
            store.insertRule({
              id,
              contextId,
              scope: String(scope),
              kind: String(kind),
              entityType: String(type),
              valueHash,
              valueCipher,
              note: (typeof b?.note === 'string' ? b.note : '').trim().slice(0, 200),
              treatment,
              enabled: 1,
            });
          } catch (err) {
            if (/UNIQUE/i.test(String((err as Error)?.message ?? err))) {
              throw new RuntimeApiError('conflict', '相同作用域中已存在这条规则', 409);
            }
            throw err;
          }
          store.bumpRuleVersion(contextId);
          audit('privacy.rule.create', id, { scope, contextId, kind, entityType: type, valueHash });
          return { ok: true, id };
        },
      });
      // #89 POST /rules/:id/toggle —— rule:toggle（version+1 + rule_version bump）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.privacy.vault/rules/:id/toggle',
        handler: (_req, match, body) => {
          const id = match.params.id ?? '';
          const row = store.getRule(id);
          if (!row) throw new RuntimeApiError('not_found', `规则不存在：${id || '(空 id)'}`, 404);
          const enabled = (body as Record<string, unknown> | undefined)?.enabled;
          if (typeof enabled !== 'boolean') {
            throw new RuntimeApiError('validation_error', '规则状态无效（enabled 需为布尔）', 400);
          }
          store.toggleRule(id, enabled);
          store.bumpRuleVersion(row.contextId);
          audit('privacy.rule.toggle', id, { enabled });
          return { ok: true };
        },
      });
      // #90 DELETE /rules/:id —— rule:delete（审计只带 valueHash，不带明文）
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.privacy.vault/rules/:id',
        handler: (_req, match) => {
          const id = match.params.id ?? '';
          const row = store.getRule(id);
          if (!row) throw new RuntimeApiError('not_found', `规则不存在：${id || '(空 id)'}`, 404);
          store.deleteRule(id);
          store.bumpRuleVersion(row.contextId);
          audit('privacy.rule.delete', id, { valueHash: row.valueHash });
          return { ok: true };
        },
      });
      // #91 POST /rules/export —— 加密规则包落盘（.lvrules，mode 0600；dialog
      // 属壳侧 host.file-dialog 能力，runtime 面 = 绝对路径，M06 export 同款）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.privacy.vault/rules/export',
        handler: async (_req, _match, body) => {
          requireKeychain();
          const b = body as Record<string, unknown> | undefined;
          const password = typeof b?.password === 'string' ? b.password : '';
          if (password.length < 8 || password.length > 128) {
            throw new RuntimeApiError('validation_error', '规则包密码需为 8—128 个字符', 400);
          }
          const ids = Array.isArray(b?.ids)
            ? [...new Set((b.ids as unknown[]).filter((x): x is string => typeof x === 'string'))].slice(0, 5000)
            : [];
          const dbRows = ids.length > 0 ? store.listRulesByIds(ids) : store.listAllRuleRows();
          if (dbRows.length === 0) throw new RuntimeApiError('validation_error', '没有可导出的规则', 400);
          const rules: Record<string, unknown>[] = [];
          for (const row of dbRows) {
            let value: Buffer;
            try {
              value = await cipher.decrypt(Buffer.from(String(row.value_cipher ?? ''), 'base64'), `privacy-rule:${row.id}`);
            } catch {
              throw new RuntimeApiError('conflict', '存在无法解密的规则，请先处理本地数据异常', 409);
            }
            rules.push({
              scope: row.scope,
              contextId: row.context_id ?? null,
              kind: row.kind,
              entityType: row.entity_type,
              value: value.toString('utf8'),
              note: row.note ?? '',
              treatment: row.treatment,
              enabled: row.enabled === 1,
            });
          }
          const outputPathRaw = typeof b?.outputPath === 'string' ? b.outputPath : '';
          if (!outputPathRaw || !isAbsolute(outputPathRaw)) {
            throw new RuntimeApiError('validation_error', '导出需绝对路径 outputPath（文件框 dialog 属壳侧 host.file-dialog 能力）', 400);
          }
          const parent = dirname(outputPathRaw);
          if (!existsSync(parent)) throw new RuntimeApiError('validation_error', '导出目标目录不存在', 400);
          const finalPath = outputPathRaw.toLowerCase().endsWith('.lvrules') ? outputPathRaw : `${outputPathRaw}.lvrules`;
          writeFileSync(finalPath, encryptRulePackage({ version: 1, createdAt: new Date().toISOString(), rules }, password), { mode: 0o600 });
          audit('privacy.rule.export', 'encrypted-package', { count: rules.length, outputPath: finalPath });
          return { ok: true, count: rules.length, outputPath: finalPath };
        },
      });
      // #92 POST /rules/import —— 加密规则包导入（5MB 上限 + 逐条校验 skip +
      // INSERT OR IGNORE 去重 + affected contexts rule_version bump）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.privacy.vault/rules/import',
        handler: async (_req, _match, body) => {
          requireKeychain();
          const b = body as Record<string, unknown> | undefined;
          const password = typeof b?.password === 'string' ? b.password : '';
          if (password.length < 8 || password.length > 128) {
            throw new RuntimeApiError('validation_error', '规则包密码需为 8—128 个字符', 400);
          }
          const filePath = typeof b?.filePath === 'string' ? b.filePath : '';
          if (!filePath || !isAbsolute(filePath)) {
            throw new RuntimeApiError('validation_error', '导入需绝对路径 filePath（文件框 dialog 属壳侧 host.file-dialog 能力）', 400);
          }
          let stat: Stats;
          try {
            stat = statSync(filePath);
          } catch {
            throw new RuntimeApiError('validation_error', '规则包不存在', 400);
          }
          if (!stat.isFile() || stat.size > 5 * 1024 * 1024) {
            throw new RuntimeApiError('validation_error', '规则包不存在或超过 5 MB', 400);
          }
          let decoded: unknown;
          try {
            decoded = decryptRulePackage(readFileSync(filePath), password);
          } catch (err) {
            throw new RuntimeApiError('validation_error', String((err as Error).message), 400);
          }
          const d = decoded as { version?: unknown; rules?: unknown } | null;
          if (d?.version !== 1 || !Array.isArray(d.rules) || d.rules.length > 5000) {
            throw new RuntimeApiError('validation_error', '规则包版本或内容无效', 400);
          }
          const highRisk = new Set<string>(PRIVACY_HIGH_RISK_TYPES);
          let skipped = 0;
          const prepared: { row: RuleInsert; contextId: string | null }[] = [];
          for (const raw of d.rules as unknown[]) {
            if (!raw || typeof raw !== 'object') {
              skipped += 1;
              continue;
            }
            const item = raw as Record<string, unknown>;
            const scope = item.scope;
            const kind = item.kind;
            const entityType = item.entityType;
            const value = typeof item.value === 'string' ? item.value.trim() : '';
            const treatment = (PRIVACY_RULE_TREATMENTS as readonly string[]).includes(String(item.treatment ?? ''))
              ? (item.treatment as string)
              : 'pseudonym';
            let contextId = scope === 'context' && typeof item.contextId === 'string' ? item.contextId : null;
            if (
              !(PRIVACY_RULE_SCOPES as readonly string[]).includes(String(scope))
              || !(PRIVACY_RULE_KINDS as readonly string[]).includes(String(kind))
              || typeof entityType !== 'string'
              || !(PRIVACY_RULE_TYPES as readonly string[]).includes(entityType)
              || value.length < 2
              || value.length > 200
              || (kind === 'whitelist' && highRisk.has(String(entityType)))
            ) {
              skipped += 1;
              continue;
            }
            if (scope === 'context' && (!contextId || !store.getContext(contextId))) {
              skipped += 1;
              continue;
            }
            if (scope === 'global') contextId = null;
            const id = randomUUID();
            const valueHash = await cipher.digest(value, `privacy-rule:${scope}:${contextId ?? 'global'}:${entityType}`);
            const valueCipher = (await cipher.encrypt(Buffer.from(value, 'utf8'), `privacy-rule:${id}`)).toString('base64');
            prepared.push({
              row: {
                id,
                contextId,
                scope: String(scope),
                kind: String(kind),
                entityType,
                valueHash,
                valueCipher,
                note: typeof item.note === 'string' ? item.note.trim().slice(0, 200) : '',
                treatment,
                enabled: item.enabled === false ? 0 : 1,
              },
              contextId,
            });
          }
          const { imported, ignored, affected } = store.importPrepared(prepared.map((p) => p.row));
          const skippedTotal = skipped + ignored;
          for (const contextId of affected) store.bumpRuleVersion(contextId);
          audit('privacy.rule.import', 'encrypted-package', { imported, skipped: skippedTotal });
          return { ok: true, imported, skipped: skippedTotal };
        },
      });
    },
  };

  return {
    module: module as RuntimeModule,
    vaultDir: () => deps.vaultDir,
    packageRoot: () => packageRoot,
    store,
    setKeychain(fn: PrivacyKeychain | null): void {
      keychain = fn;
      cipher.reset();
    },
    setRedactionLookup(fn: RedactionLookup | null): void {
      redactionLookup = fn;
    },
    async appendReviewRule(input: ReviewRuleSinkInput): Promise<ReviewRuleSinkResult> {
      const scope = input?.scope;
      if (scope !== 'source' && scope !== 'context' && scope !== 'global') {
        throw new RuntimeApiError('validation_error', `回接作用域无效（需 source|context|global，得 ${String(scope)}）`, 400);
      }
      const entityType = String(input?.entityType ?? '');
      if (!(PRIVACY_RULE_TYPES as readonly string[]).includes(entityType)) {
        throw new RuntimeApiError('validation_error', '敏感类型无效', 400);
      }
      const value = typeof input?.value === 'string' ? input.value.trim() : '';
      if (value.length < 2 || value.length > 200) {
        throw new RuntimeApiError('validation_error', '规则值长度需为 2—200 个字符', 400);
      }
      // 误报沉淀 = 白名单豁免（kind 固定 whitelist）；高风险七类禁入白名单与
      // #88 create / #92 import 同口径（fail-closed：该类候选请用 occurrence）
      if ((PRIVACY_HIGH_RISK_TYPES as readonly string[]).includes(entityType)) {
        throw new RuntimeApiError('validation_error', '该高风险类型不能加入白名单（该候选请用 occurrence 作用域）', 400);
      }
      let contextId: string | null = null;
      let sourceId: string | null = null;
      if (scope !== 'global') {
        if (!input.sourceId) {
          throw new RuntimeApiError('validation_error', 'source/context 作用域回接需任务来源（job 无源，不可定位作用域）', 400);
        }
        const view = requireRedactionLookup()(input.sourceId);
        if (!view) {
          throw new RuntimeApiError('validation_error', `脱敏来源不存在，无法定位回接作用域：${input.sourceId}`, 400);
        }
        if (scope === 'source') {
          sourceId = view.id;
        } else {
          const ctxRef = contextIdFor(view);
          contextId = ctxRef.id;
          store.ensureContext({ id: ctxRef.id, kind: ctxRef.kind, caseId: view.caseId, name: ctxRef.name });
        }
      }
      const id = randomUUID();
      const valueHash = await cipher.digest(value, `privacy-rule:${scope}:${contextId ?? 'global'}:${entityType}`);
      const valueCipher = (await cipher.encrypt(Buffer.from(value, 'utf8'), `privacy-rule:${id}`)).toString('base64');
      const { changes, id: rowId } = store.insertReviewRule({
        id,
        contextId,
        sourceId,
        scope,
        kind: 'whitelist',
        entityType,
        valueHash,
        valueCipher,
        note: (typeof input?.note === 'string' ? input.note : '').trim().slice(0, 200),
        treatment: 'pseudonym',
        enabled: 1,
      });
      const deduped = changes === 0;
      if (!deduped) store.bumpRuleVersion(contextId);
      audit('privacy.rule.review_sink', rowId, { scope, sourceId, entityType, valueHash, deduped });
      return { id: rowId, deduped };
    },
  };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：redaction 之后调用（I-1 追加）。失败即抛。 */
export function mountPrivacyVaultModule(
  router: Router,
  deps: { vaultDir: string; dbPath?: string; packageRoot?: string; pythonLauncher?: string; auditAppend?: PrivacyAuditAppend },
): { host: ModuleHost; store: PrivacyVaultStore; setKeychain(fn: PrivacyKeychain | null): void; setRedactionLookup(fn: RedactionLookup | null): void; appendReviewRule(input: ReviewRuleSinkInput): Promise<ReviewRuleSinkResult> } {
  const services = new ServiceRegistry();
  const handle = createPrivacyVaultModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `privacy vault module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return {
    host,
    store: handle.store,
    setKeychain: handle.setKeychain,
    setRedactionLookup: handle.setRedactionLookup,
    appendReviewRule: (input) => handle.appendReviewRule(input),
  };
}
