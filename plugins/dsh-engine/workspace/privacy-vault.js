/** #175: Juscite-owned cipher/storage moved from the retired R privacy module.
 * Existing LVRD1/LVRULE1/AAD and SQL tables are retained. No independent engine source is copied.
 * Rules in this database are historical; new rules are owned by the public CLI.
 */
import {createCipheriv,createDecipheriv,createHmac,randomBytes,randomUUID,scryptSync} from 'node:crypto'
import {mkdirSync,existsSync} from 'node:fs'
import {dirname,join,isAbsolute} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
class RuntimeApiError extends Error {
 constructor(code,message,status=400){super(message);this.code=code;this.status=status}
}
export const PRIVACY_HIGH_RISK_TYPES = ['id_card', 'bank_card', 'passport', 'credit_code', 'face', 'seal', 'secret'];
const PRIVACY_RULE_TREATMENTS = ['mask', 'partial', 'pseudonym'];
const PRIVACY_RULE_KINDS = ['blacklist', 'whitelist'];
const PRIVACY_RULE_SCOPES = ['global', 'context'];
const PRIVACY_PENDING_SCOPES = ['chat', 'document'];
/** 脱敏策略版本（技术储备原型 REDACTION_POLICY_VERSION 同值；resume 校验口径）。 */
export const PRIVACY_POLICY_VERSION = 'document-redaction-v1';
/** preflight grant TTL（技术储备原型 PREFLIGHT_TTL_MS = 15min）。 */
export const PRIVACY_PREFLIGHT_TTL_MS = 15 * 60 * 1000;
/** pending_ai_request 保留期（技术储备原型 list 面 -30 days 清账口径）。 */
export const PRIVACY_PENDING_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** pending prompt 上限（技术储备原型 1e5）。 */
export const PRIVACY_PENDING_PROMPT_MAX = 100_000;
/** 单次 preflight/pending 附件上限（技术储备原型 30）。 */
export const PRIVACY_MAX_SOURCES = 30;
/** 数据密钥名（技术储备原型 RedactionCrypto KEY_NAME 同名——与技术储备原型 vault 数据兼容）。 */
export const PRIVACY_DATA_KEY_NAME = 'redaction.dataKey.v1';
const PRIVACY_DATA_MAGIC = Buffer.from('LVRD1', 'ascii');
/** .lvrules 加密规则包 framing（技术储备原型 strategyCodec 同口径）。 */
const RULE_PACKAGE_MAGIC = Buffer.from('LVRULE1', 'ascii');
const RULE_PACKAGE_AAD = Buffer.from('juscite-rule-package-v1', 'utf8');
// ---------------------------------------------------------------------------
// 密文盒（技术储备原型 RedactionCrypto 同 framing：LVRD1|iv12|tag16|ct AES-256-GCM；
// digest = HMAC-SHA256(dataKey, namespace + \0 + value)）
// ---------------------------------------------------------------------------
export class PrivacyVaultCipher {
    keychain;
    keyPromise = null;
    constructor(keychain, hasCiphertext = () => false) {
        this.hasCiphertext = hasCiphertext;
        this.keychain = keychain;
    }
    /** keychain 两段式注入后复位（首次失败/换 keychain 都可重取）。 */
    reset() {
        this.keyPromise = null;
    }
    dataKey() {
        if (!this.keyPromise) {
            this.keyPromise = (async () => {
                const kc = this.keychain();
                if (!kc)
                    throw new RuntimeApiError('capability_unavailable', 'host.keychain is not reachable from this runtime process (shell safeStorage owns the ciphertext via the host.keychain capability face, B0-R3); privacy ciphertext stays fail-closed instead of storing plaintext', 503);
                let stored;
                try { stored = await kc.get(PRIVACY_DATA_KEY_NAME); }
                catch (error) {
                    if (error.message === 'privacy_data_key_conflict') throw new RuntimeApiError('privacy_data_key_conflict', '旧新隐私密钥不一致，未覆盖任何密钥', 409);
                    throw error;
                }
                if (stored) {
                    const decoded = Buffer.from(stored, 'base64');
                    if (decoded.length !== 32)
                        throw new RuntimeApiError('conflict', '隐私数据密钥无效（keychain 存量密钥长度非 32 字节）', 409);
                    return decoded;
                }
                if (this.hasCiphertext()) throw new RuntimeApiError('privacy_data_key_missing', '既有隐私密文的密钥不可用，未创建替代密钥', 503);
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
    async encrypt(plain, aad) {
        const key = await this.dataKey();
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, iv);
        cipher.setAAD(Buffer.from(aad, 'utf8'));
        const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
        return Buffer.concat([PRIVACY_DATA_MAGIC, iv, cipher.getAuthTag(), ciphertext]);
    }
    async decrypt(payload, aad) {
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
    async digest(value, namespace) {
        const key = await this.dataKey();
        return createHmac('sha256', key).update(namespace).update('\0').update(value).digest('hex');
    }
}
/** .lvrules 规则包加密（技术储备原型 encryptRulePackage 同 framing：LVRULE1|salt16|iv12|tag16|ct；
 * scryptSync(password, salt, 32) + AES-256-GCM，AAD=juscite-rule-package-v1）。 */
export function encryptRulePackage(value, password) {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = scryptSync(password, salt, 32);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(RULE_PACKAGE_AAD);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Buffer.concat([RULE_PACKAGE_MAGIC, salt, iv, cipher.getAuthTag(), ciphertext]);
}
/** .lvrules 规则包解密（技术储备原型 decryptRulePackage 同口径：magic 不对/解密失败具名
 * 分歧文案）。 */
export function decryptRulePackage(value, password) {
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
    }
    catch {
        throw new Error('规则包密码不正确或文件已损坏');
    }
}
export class PrivacyVaultStore {
    db;
    constructor(dbPath) {
        mkdirSync(dirname(dbPath), { recursive: true });
        this.db = new DatabaseSync(dbPath);
        this.db.exec('PRAGMA journal_mode=WAL');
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
    /** 幂等 upsert（技术储备原型 createPrivacyContext ON CONFLICT DO UPDATE 同语义）。 */
    ensureContext(input) {
        const now = Date.now();
        this.db
            .prepare(`INSERT INTO privacy_context (id, kind, case_id, name, rule_version, mapping_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`)
            .run(input.id, input.kind, input.caseId, input.name, now, now);
    }
    getContext(id) {
        const r = this.db.prepare('SELECT * FROM privacy_context WHERE id = ?').get(id);
        return r ? { id: r.id, kind: r.kind, caseId: r.case_id, name: r.name, ruleVersion: r.rule_version, mappingVersion: r.mapping_version } : undefined;
    }
    // ---- rule ----
    /** 新建（唯一索引冲突原样抛——create 面 409 具名）。 */
    insertRule(row) {
        const now = Date.now();
        this.db
            .prepare(`INSERT INTO privacy_rule (id, context_id, scope, kind, entity_type, value_hash, value_cipher, note, treatment, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(row.id, row.contextId, row.scope, row.kind, row.entityType, row.valueHash, row.valueCipher, row.note, row.treatment, row.enabled, now, now);
    }
    /** 导入去重插（技术储备原型 INSERT OR IGNORE 同语义；返回 changes）。 */
    insertRuleIgnore(row) {
        const now = Date.now();
        const info = this.db
            .prepare(`INSERT OR IGNORE INTO privacy_rule (id, context_id, scope, kind, entity_type, value_hash, value_cipher, note, treatment, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(row.id, row.contextId, row.scope, row.kind, row.entityType, row.valueHash, row.valueCipher, row.note, row.treatment, row.enabled, now, now);
        return Number(info.changes);
    }
    /** M06 review:decision 回接专用插（批1-04 #12；幂等 OR IGNORE + source_id
     * 落列——scope='source' 行走 privacy_rule.source_id，既有 create/import 面
     * 不涉及该列，单开方法不触两套既有 SQL）。返回 changes（0 = 幂等命中）+
     * 实际行 id（幂等命中 = 回查既有行 id，调用方不拿幻影 uuid）。 */
    insertReviewRule(row) {
        const now = Date.now();
        const info = this.db
            .prepare(`INSERT OR IGNORE INTO privacy_rule (id, context_id, source_id, scope, kind, entity_type, value_hash, value_cipher, note, treatment, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(row.id, row.contextId, row.sourceId, row.scope, row.kind, row.entityType, row.valueHash, row.valueCipher, row.note, row.treatment, row.enabled, now, now);
        const changes = Number(info.changes);
        if (changes > 0)
            return { changes, id: row.id };
        const existing = this.db
            .prepare(`SELECT id FROM privacy_rule
         WHERE context_id IS ? AND source_id IS ? AND scope = ? AND kind = ? AND entity_type = ? AND value_hash = ?`)
            .get(row.contextId, row.sourceId, row.scope, row.kind, row.entityType, row.valueHash);
        return { changes, id: existing?.id ?? row.id };
    }
    getRule(id) {
        const r = this.db.prepare('SELECT * FROM privacy_rule WHERE id = ?').get(id);
        return r ? ruleToRow(r) : undefined;
    }
    toggleRule(id, enabled) {
        this.db
            .prepare(`UPDATE privacy_rule SET enabled = ?, version = version + 1, updated_at = ? WHERE id = ?`)
            .run(enabled ? 1 : 0, Date.now(), id);
    }
    deleteRule(id) {
        this.db.prepare('DELETE FROM privacy_rule WHERE id = ?').run(id);
    }
    /** #87 台账（含 context_name 投影 + 同哈希反类冲突检测，技术储备原型 SQL 同构）。 */
    listRuleRows() {
        return this.db
            .prepare(`SELECT r.*, c.name AS context_name,
          EXISTS(SELECT 1 FROM privacy_rule other
            WHERE other.id<>r.id AND other.enabled=1 AND r.enabled=1
              AND COALESCE(other.context_id,'')=COALESCE(r.context_id,'')
              AND other.scope=r.scope AND other.entity_type=r.entity_type
              AND other.value_hash=r.value_hash AND other.kind<>r.kind) AS conflict
        FROM privacy_rule r LEFT JOIN privacy_context c ON c.id=r.context_id
        WHERE r.scope IN ('global','context')
        ORDER BY r.updated_at DESC`)
            .all();
    }
    /** #91 按 ids 导出序（updated_at ASC，技术储备原型同口径；ids 已去重截 5000）。 */
    listRulesByIds(ids) {
        if (ids.length === 0)
            return [];
        const placeholders = ids.map(() => '?').join(',');
        return this.db
            .prepare(`SELECT * FROM privacy_rule WHERE scope IN ('global','context') AND id IN (${placeholders}) ORDER BY updated_at`)
            .all(...ids);
    }
    listAllRuleRows() {
        return this.db
            .prepare(`SELECT * FROM privacy_rule WHERE scope IN ('global','context') ORDER BY updated_at`)
            .all();
    }
    /** 规则变更 → rule_version bump（contextId=null = 全量；技术储备原型联动 stale
     * redaction_source 属 M06 域，不跨模块写，具名适配）。 */
    bumpRuleVersion(contextId) {
        const now = Date.now();
        if (contextId) {
            this.db.prepare(`UPDATE privacy_context SET rule_version = rule_version + 1, updated_at = ? WHERE id = ?`).run(now, contextId);
        }
        else {
            this.db.prepare(`UPDATE privacy_context SET rule_version = rule_version + 1, updated_at = ?`).run(now);
        }
    }
    ruleCount() {
        return Number(this.db.prepare('SELECT COUNT(*) AS n FROM privacy_rule').get().n);
    }
    /** 导入事务（同步 SQL；密文预处理在调用方完成）。ignored = OR IGNORE 去重
     * 未插行数（技术储备原型 else skipped++ 同构，由调用方并入 skipped）。 */
    importPrepared(rows) {
        let imported = 0;
        let ignored = 0;
        const affected = new Set();
        this.db.exec('BEGIN IMMEDIATE');
        try {
            for (const row of rows) {
                if (this.insertRuleIgnore(row) > 0) {
                    imported += 1;
                    affected.add(row.contextId);
                }
                else {
                    ignored += 1;
                }
            }
        this.db.exec('COMMIT');
        } catch (error) {this.db.exec('ROLLBACK');throw error;}
        return { imported, ignored, affected: [...affected] };
    }
    // ---- pending ----
    insertPending(row) {
        this.db
            .prepare(`INSERT INTO pending_ai_request (id, scope, session_id, model_id, prompt_cipher, selections_json, policy_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(row.id, row.scope, row.sessionId, row.modelId, row.promptCipher, row.selectionsJson, row.policyVersion, row.createdAt, row.updatedAt);
    }
    getPending(id) {
        const r = this.db.prepare('SELECT * FROM pending_ai_request WHERE id = ?').get(id);
        return r ? pendingToRow(r) : undefined;
    }
    listPending(scope) {
        const rows = (scope
            ? this.db.prepare('SELECT * FROM pending_ai_request WHERE scope = ? ORDER BY created_at DESC').all(scope)
            : this.db.prepare('SELECT * FROM pending_ai_request ORDER BY created_at DESC').all());
        return rows.map(pendingToRow);
    }
    /** 超 30 天清账（技术储备原型 list 面 DELETE WHERE created_at < datetime('now','-30 days') 同口径）。 */
    purgeExpiredPending(cutoffMs) {
        this.db.prepare('DELETE FROM pending_ai_request WHERE created_at < ?').run(cutoffMs);
    }
    deletePending(id) {
        return Number(this.db.prepare('DELETE FROM pending_ai_request WHERE id = ?').run(id).changes) > 0;
    }
    pendingCount() {
        return Number(this.db.prepare('SELECT COUNT(*) AS n FROM pending_ai_request').get().n);
    }
    close() {
        this.db.close();
    }
}
function ruleToRow(r) {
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
function pendingToRow(r) {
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

/** No raw key, original prompt or encrypted value is returned by the compatibility DTOs. */
export function createPrivacyVaultCompatibility({dataDir,keychain}) {
 if(!isAbsolute(dataDir||''))throw new RuntimeApiError('privacy_storage_unavailable','未取得本机资料根',503)
 const path=join(dataDir,'modules','juscite.privacy.vault.db'),present=existsSync(path),store=new PrivacyVaultStore(path)
 const cipher=new PrivacyVaultCipher(()=>keychain,()=>store.ruleCount()>0||store.pendingCount()>0)
 const audit=(kind,subject,payload={})=>store.db.prepare('INSERT INTO audit_events(id,kind,subject,payload_json,created_at)VALUES(?,?,?,?,?)').run(randomUUID(),kind,subject,JSON.stringify(payload),Date.now())
 store.db.exec('CREATE TABLE IF NOT EXISTS audit_events(id TEXT PRIMARY KEY,kind TEXT NOT NULL,subject TEXT,payload_json TEXT,created_at INTEGER NOT NULL)')
 return{
  store,cipher,
  state:()=>({legacyPresent:present,ruleCount:store.ruleCount(),pendingCount:store.pendingCount(),legacyReadOnly:true,newRuleOwner:'independent-public-cli',keychainConfigured:!!keychain}),
  async legacyRules(){
   const result=[]
   for(const row of store.listRuleRows().filter(row=>!row.kind.startsWith('public-'))){
    const migration=store.db.prepare('PRAGMA table_info(privacy_rule)').all().some(column=>column.name==='migration_source_id')?store.db.prepare('SELECT id FROM privacy_rule WHERE migration_source_id=?').get(row.id):null
    const metadata={id:row.id,scope:row.scope,contextId:row.context_id,contextName:row.context_name,sourceId:row.source_id,kind:row.kind,entityType:row.entity_type,treatment:row.treatment,enabled:row.enabled===1,version:row.version,legacy:true,readonly:true,engineApplied:false,migratedTo:migration?.id||null}
    try{const value=(await cipher.decrypt(Buffer.from(String(row.value_cipher||''),'base64'),'privacy-rule:'+row.id)).toString('utf8');result.push({...metadata,valueAvailable:true,valueChars:[...value].length,valuePreview:'已保存的加密匹配值（'+[...value].length+'字）'})}
    catch(error){result.push({...metadata,valueAvailable:false,valuePreview:'旧密文暂不可读取',code:error.code||'privacy_cipher_unavailable'})}
   }
   return{rules:result,count:result.length}
  },
  legacyPending(){return{items:store.listPending().map(row=>({id:row.id,scope:row.scope,sessionId:row.sessionId,modelId:row.modelId,policyVersion:row.policyVersion,createdAt:row.createdAt,updatedAt:row.updatedAt,legacy:true,deliveryAvailable:false,requiresCurrentReview:true})),count:store.pendingCount()}},
  async startLegacyPendingReview(id,startReview){
   const row=store.getPending(id);if(!row)throw new RuntimeApiError('not_found','旧待发送记录不存在',404)
   let payload;try{payload=JSON.parse((await cipher.decrypt(Buffer.from(row.promptCipher,'base64'),'pending-ai:'+row.id)).toString('utf8'))}catch(error){throw new RuntimeApiError(error.code||'privacy_cipher_unavailable','旧待发送密文不可读取，未交付任何原文',503)}
   if(typeof payload.prompt!=='string'||!Array.isArray(payload.attachments))throw new RuntimeApiError('privacy_cipher_invalid','旧待发送资料格式不可读取',409)
   const receipt=await startReview({text:payload.prompt,attachments:payload.attachments})
   audit('privacy.legacy.pending.review',id,{attachmentCount:payload.attachments.length})
   return{legacyId:id,requiresAttachmentReview:payload.attachments.length>0,...receipt}
  },
  async exportLegacyRules(ids,password){
   if(typeof password!=='string'||password.length<8||password.length>128)throw new RuntimeApiError('validation_error','规则包密码需为8至128个字符')
   const selected=ids?.length?store.listRulesByIds(ids):store.listAllRuleRows();if(ids?.length&&selected.some(row=>row.kind.startsWith('public-')))throw new RuntimeApiError('privacy_legacy_export_kind_invalid','此入口只导出旧格式规则');const rows=selected.filter(row=>!row.kind.startsWith('public-')),rules=[]
   for(const row of rows){const value=(await cipher.decrypt(Buffer.from(row.value_cipher,'base64'),'privacy-rule:'+row.id)).toString('utf8');rules.push({scope:row.scope,kind:row.kind,entityType:row.entity_type,value,note:row.note||'',treatment:row.treatment,enabled:row.enabled===1})}
   const contentBase64=encryptRulePackage({version:1,createdAt:new Date().toISOString(),rules},password).toString('base64');audit('privacy.legacy.rule.export','encrypted-package',{count:rules.length})
   return{format:'lvrules',contentBase64,count:rules.length}
  },
  audit,
  close:()=>store.close(),
 }
}
