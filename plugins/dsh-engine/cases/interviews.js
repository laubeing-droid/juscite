/**
 * Juscite cases — 问卷会话文件面（P01-W52，DAFile 三形态宿主接线）。
 *
 * 来源与裁定：docassemble interview/views.py 的 checkin TTL60s 是 presence 不是
 * 强编辑租约（U0331）；本面用 SQLite 原子 lease+revision，server 验证会话/actor，
 * 不信 client read_only 字段授权——写路径一律要求本会话租约持有者本人 +
 * expectedRevision 相符，旁观者伪造 read_only=false 在 server 侧拒。
 * DAFile/DAFileCollection/DAFileList 三形态原类驻留
 * `upstream/docassemble/base/util.py`（docassemble MIT 1.10.18，登记见
 * upstream/docassemble/SOURCE.md 与 PROVENANCE.md），由 interview-worker.py
 * 按本作业 session file map 装载并提供本机投影（SavedFile 仅
 * 路径/metadata/commit/delete，无 S3/Redis）；旧 do_action/javascript 命令不
 * 原样执行，本面只消费当前题生成的 action token / 结构化 refresh。
 *
 * 表（cases registry 同库，db 注入；列名=施工单清单 + A1264 权限/持久性元数据）：
 *   interview_files(session_id, number, case_id, owner, material_or_doc_id, revision,
 *     filename, mime, size, created_at, UNIQUE(session_id,number)) + private/
 *     persistent/variant/access_json/meta_json（编号/权限/持久性元数据与授权名单）；
 *   interview_leases(session_id PK, actor, lease_until, revision)——单写者强租约；
 *   interview_answers(session_id, revision, answers_json, actor, created_at,
 *     PK(session_id,revision))——答案逐版本快照（U0340 ①改上游答案后旧派生值
 *     失效、回退可恢复原快照的验收所需；施工单两表之外新增，头注记账）。
 *
 * 路由（exact 动词路由，G2 闭集；NamedApiError → {code,message,...}+status，
 * 同 intake.js 具名错误惯例）：
 *   GET/POST /api/juscite-cases/interviews/files            登记/总表
 *   POST     /api/juscite-cases/interviews/files/download   授权下载（no-store）
 *   POST     /api/juscite-cases/interviews/files/access     授权名单（收回即 URL 失效）
 *   GET/POST /api/juscite-cases/interviews/leases           租约/原子提交/快照读/页探针
 *
 * worker：interview-worker.py 单作业进程（JSON stdin/stdout，office-runtime
 * python 惯例同 docs/annotations.js），注册/打开/逐页探针/派生；作业输出
 * manifest 由 Node 在同一 expectedRevision 快照事务中提交，失败不冒成功
 * （U0331「后台失败不变空成功」），具名 interview_worker_failed。
 *
 * @module juscite-interviews
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { NamedApiError } from './index.js'
import {mountCollaboration} from './interview-collaboration.js'
import {mountGuest} from './interview-guest.js'
import {businessRequest} from './leads.js'
import {createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID} from 'node:crypto'

const workerPath = fileURLToPath(new URL('./interview-worker.py', import.meta.url))

/** 大原件不内联 base64 的阈值（U0331：大型原件沿已有本机路径）。 */
const LARGE_INLINE_BYTES = 20 * 1024 * 1024

/** 强编辑租约默认时长（原 checkin TTL60s=presence；本面强租约取 300s，可覆写）。 */
const LEASE_TTL_MS_DEFAULT = 5 * 60 * 1000

/** 页探针作业超时（worker 每页原子落 partial 快照，取消保已成页）。 */
const WORKER_TIMEOUT_MS = 90_000

/** 原 webapp SavedFile 目录式样：`{0:012x}` 四段拆分。 */
const hexDirOf = (sessionDir, number) => {
  const hexs = Number(number).toString(16).padStart(12, '0')
  return join(sessionDir, 'files', hexs.slice(0, 3), hexs.slice(3, 6), hexs.slice(6, 9), hexs.slice(9, 12))
}

/** 候选 Python 链：env 显式 > 随包 office-runtime > 系统 py/python3。 */
function pythonCandidates() {
  const list = []
  const supplied = process.env.JUSCITE_OFFICE_PYTHON
  if (supplied && existsSync(supplied)) list.push(supplied)
  for (let dir = dirname(workerPath); ; dir = dirname(dir)) {
    const win = join(dir, 'packaging', 'assets-src', 'office-runtime', 'python', 'python.exe')
    const posix = join(dir, 'packaging', 'assets-src', 'office-runtime', 'python', 'bin', 'python3')
    if (existsSync(win)) list.push(win)
    if (existsSync(posix)) list.push(posix)
    if (dir === dirname(dir)) break
  }
  list.push(process.platform === 'win32' ? 'py' : 'python3')
  return list
}

const pythonPrefix = (command) => (command.toLowerCase().endsWith('py') ? ['-3'] : [])

/** 页探针按原 webapp add_info_about_file 同库 pikepdf；候选逐个探测导入
 * （一次缓存），全不可用回退末位候选（页数按口径退 unknown，具名不冒 1）。 */
const canImportPikepdf = (command) => new Promise((resolve) => {
  let out = ''
  const child = spawn(command, [...pythonPrefix(command), '-I', '-B', '-X', 'utf8', '-c', 'import pikepdf, sys; print(sys.executable)'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', (chunk) => { out += chunk })
  child.on('error', () => resolve(null))
  child.on('close', (code) => {
    const exe = out.trim().split(/\r?\n/).pop()?.trim()
    resolve(code === 0 ? (exe && existsSync(exe) ? exe : command) : null)
  })
})

const killWorkerChild = (child) => {
  if (!child) return
  try { child.stdin?.destroy() } catch { /* 已关闭 */ }
  try { child.stdout?.destroy() } catch { /* 已关闭 */ }
  try { child.stderr?.destroy() } catch { /* 已关闭 */ }
  try { child.kill() } catch { /* 已退出 */ }
}

let workerPythonPromise = null
const resolveWorkerPython = () => {
  if (!workerPythonPromise) {
    workerPythonPromise = (async () => {
      const candidates = pythonCandidates()
      for (const command of candidates) {
        const resolved = await canImportPikepdf(command)
        if (resolved) return resolved
      }
      return candidates[candidates.length - 1]
    })()
  }
  return workerPythonPromise
}

import {mountQuestionnaires} from './questionnaire.js'

// ═══ P10-W54（A0279）：问卷内容加密与密钥轮换 ═══
// 信封 = {v:1,key_id,iv,tag,ct}（base64）；AES-256-GCM（node:crypto）；内容
// dataKey 只进宿主 keychain（per-plugin 命名空间），不落盘、不进审计/通知/异常。
// 接线面=本文件拥有的 interview_answers.answers_json 读写点（保存/快照读/回邮
// 草稿合并），已登录读写点透明编解码；协作面（interview-collaboration.js，非本
// 包点名文件）与文件面的会话/聊天/媒体写入点未接编解码——本引擎对其表只盘点、
// 不冒「全量加密」：无密钥覆盖的明文不属轮换清单，status 如实标 not_wired。

const INTERVIEW_KEY_PREFIX = 'interview-content-key-'

/** 信封识别（非信封文本一律按旧明文行处理，enable 迁移时原位加密）。 */
const interviewEnvelope = (text) => {
  if (typeof text !== 'string' || !text) return null
  try {
    const value = JSON.parse(text)
    return value && value.v === 1 && typeof value.key_id === 'string' && value.key_id
      && typeof value.iv === 'string' && typeof value.tag === 'string' && typeof value.ct === 'string' ? value : null
  } catch { return null }
}

/** 同步编解码器（key material 由调用方缓存，事务内纯同步使用）。 */
const interviewCodec = (material) => {
  const keyBytes = Buffer.from(material, 'base64')
  return {
    encrypt: (text, keyId) => {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', keyBytes, iv)
      const ct = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
      return JSON.stringify({ v: 1, key_id: keyId, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ct: ct.toString('base64') })
    },
    decrypt: (env) => {
      const decipher = createDecipheriv('aes-256-gcm', keyBytes, Buffer.from(env.iv, 'base64'))
      decipher.setAuthTag(Buffer.from(env.tag, 'base64'))
      return Buffer.concat([decipher.update(Buffer.from(env.ct, 'base64')), decipher.final()]).toString('utf8')
    },
  }
}

/**
 * 问卷内容加密引擎（owner 全局启用 + 内容密钥轮换）。
 * @param {{ keychain: object|undefined, db: import('node:sqlite').DatabaseSync, audit?: Function }} deps -
 *   keychain=宿主 per-plugin face（has/get/set/delete，异步）；db=cases registry 同库；
 *   audit=(kind,subject,payload) 审计落点（payload 只带计数与 keyId，不带内容）。
 */
export function createInterviewCrypto({ keychain, db, audit }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS interview_crypto_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled INTEGER NOT NULL DEFAULT 0,
      active_key_id TEXT NOT NULL DEFAULT '',
      rotating INTEGER NOT NULL DEFAULT 0,
      rotation_key_id TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS interview_crypto_keys (
      key_id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      retired_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS interview_crypto_progress (
      group_name TEXT PRIMARY KEY,
      done INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
  `)
  if (!db.prepare('SELECT 1 FROM interview_crypto_state WHERE id = 1').get()) {
    db.prepare("INSERT INTO interview_crypto_state (id, enabled, active_key_id, rotating, rotation_key_id) VALUES (1, 0, '', 0, '')").run()
  }

  const transaction = (fn) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  const stateRow = () => db.prepare('SELECT * FROM interview_crypto_state WHERE id = 1').get()
  const kc = (op, name, value) => {
    if (!keychain || typeof keychain[op] !== 'function') {
      throw new NamedApiError('interview_keychain_unavailable',
        '密钥链不可用：内容密钥只存宿主 keychain，无 keychain 不启用加密、不解密（fail-closed）', 503)
    }
    return Promise.resolve(keychain[op](name, ...(value === undefined ? [] : [value]))).catch((error) => {
      throw new NamedApiError('interview_keychain_unavailable', '密钥链操作未完成：' + (error?.message ?? '未知错误'), 503)
    })
  }
  const keyName = (keyId) => INTERVIEW_KEY_PREFIX + keyId
  const mintKey = async () => {
    const keyId = 'k_' + randomUUID()
    await kc('set', keyName(keyId), randomBytes(32).toString('base64'))
    db.prepare('INSERT INTO interview_crypto_keys (key_id, created_at, retired_at) VALUES (?, ?, NULL) ON CONFLICT(key_id) DO NOTHING')
      .run(keyId, Date.now())
    return keyId
  }

  // 组清单（轮换枚举次序与写相位）：answers=已接线（本文件读写点）；history/chat/
  // files=协作面/文件面存储（写入点不在本包点名文件内）——明文不属加密清单，
  // 只盘点、如实标 not_wired，不冒「全量加密」。
  const GROUPS = [
    {
      name: 'answers', wired: true, table: 'interview_answers', key: 'session_id, revision',
      columns: ['answers_json'],
      rows: () => db.prepare('SELECT session_id, revision, answers_json FROM interview_answers ORDER BY session_id, revision').all(),
    },
    {
      name: 'history', wired: false, table: 'interview_sessions', key: 'id',
      columns: ['answers_json', 'answers_history_json', 'snapshot'],
      rows: () => db.prepare('SELECT id, answers_json, answers_history_json, snapshot FROM interview_sessions').all(),
    },
    {
      name: 'chat', wired: false, table: 'interview_chat', key: 'message_id',
      columns: ['body'],
      rows: () => db.prepare('SELECT message_id, body FROM interview_chat').all(),
    },
    {
      name: 'files', wired: false, table: 'interview_files', key: 'session_id, number',
      columns: [],
      rows: () => db.prepare('SELECT session_id, number, filename FROM interview_files').all(),
    },
  ]
  const saveProgress = (group, done, total) => {
    db.prepare(
      `INSERT INTO interview_crypto_progress (group_name, done, total, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(group_name) DO UPDATE SET done = excluded.done, total = excluded.total, updated_at = excluded.updated_at`,
    ).run(group, done, total, Date.now())
  }

  const enabled = () => !!stateRow().enabled

  /** 透明编码（启用后落盘前套信封；未启用原样，旧会话保持明文直到 enable 迁移）。
   *  写面现行信封钥：轮换进行中即落目标钥（rotation_key_id）——否则轮换扫描之后、
   *  旧钥删除之前新落的行带旧 key_id，旧钥一清即成不可读孤儿密文。
   *  encodeWithKey 连同实际使用的 key_id 一起返回，供落账事务做漂移复核。 */
  const encodeWithKey = async (text) => {
    const state = stateRow()
    if (!state.enabled) return { text, keyId: null }
    const keyId = state.rotating && state.rotation_key_id ? state.rotation_key_id : state.active_key_id
    if (!keyId) return { text, keyId: null }
    const material = await kc('get', keyName(keyId))
    if (!material) throw new NamedApiError('interview_crypto_key_missing', '现行内容密钥不可读：拒写密文（不自动换钥）', 503)
    return { text: interviewCodec(material).encrypt(text, keyId), keyId }
  }
  const encodeText = async (text) => (await encodeWithKey(text)).text
  /** 写面现行信封钥 id（与 encodeWithKey 同口径；轮换中=目标钥，未启用=null）——
   *  供落账事务做漂移复核。 */
  const writeKeyIdOf = () => {
    const state = stateRow()
    if (!state.enabled) return null
    return state.rotating && state.rotation_key_id ? state.rotation_key_id : state.active_key_id
  }

  /** 透明解码：信封→解密（缺钥/篡改具名拒读，不返回空内容）；旧明文行原样。 */
  const decodeText = async (text) => {
    const env = interviewEnvelope(text)
    if (!env) return text
    const material = await kc('get', keyName(env.key_id))
    if (material === null || material === undefined) {
      throw new NamedApiError('interview_crypto_key_missing',
        '内容密钥不可读（keychain 丢失或未解锁）：按 key_id 拒读，不返回空内容', 503)
    }
    try {
      return interviewCodec(material).decrypt(env)
    } catch {
      throw new NamedApiError('interview_crypto_tampered', '密文校验失败（被篡改或密钥不符）：拒读，不返回空内容', 422)
    }
  }

  /** 明文原位迁移（单轮事务）：逐条套现行钥信封、写后回读核验，任一失配整轮回滚。
   *  返回本轮迁移条数；0 条=已收敛（无明文可迁）。 */
  const migratePlaintextRound = (material, activeKey) => {
    const codec = interviewCodec(material)
    return transaction(() => {
      const rows = GROUPS[0].rows().filter((row) => !interviewEnvelope(row.answers_json))
      saveProgress(GROUPS[0].name, 0, rows.length)
      let done = 0
      for (const row of rows) {
        db.prepare('UPDATE interview_answers SET answers_json = ? WHERE session_id = ? AND revision = ?')
          .run(codec.encrypt(row.answers_json, activeKey), row.session_id, row.revision)
        const back = db.prepare('SELECT answers_json FROM interview_answers WHERE session_id = ? AND revision = ?')
          .get(row.session_id, row.revision)
        const env = interviewEnvelope(back?.answers_json)
        if (!env || codec.decrypt(env) !== row.answers_json) {
          throw new NamedApiError('interview_crypto_migration_failed', '明文原位迁移核验失败：该轮已回滚', 500)
        }
        done++
      }
      saveProgress(GROUPS[0].name, done, rows.length)
      return done
    })
  }

  /** 启用（owner）：备妥现行 key 后**先翻开关再迁移**——翻转后并发写入即走信封，
   *  存量明文集合单调收敛，迁移循环至 0 收敛；杜绝「迁移提交与开关翻转之间并发
   *  保存落明文」的窗口。迁移中断（已启用但仍有明文）时重调 enable 只补迁移
   *  （幂等）；key 失配/丢失一律不自动换钥（fail-closed）。 */
  const enable = async ({ actor = '' } = {}) => {
    const state = stateRow()
    let activeKey = state.active_key_id
    if (state.enabled) {
      // 已启用：仅当已接线组仍有明文（上轮迁移中断）时补迁移；否则真重复。
      const material = await kc('get', keyName(activeKey))
      if (!material) throw new NamedApiError('interview_crypto_key_missing',
        '现行内容密钥不可读（keychain 丢失或未解锁）：不自动生成新 key 覆盖，请先恢复 keychain', 503)
      const migrated = await migratePlaintextRound(material, activeKey)
      if (migrated === 0) throw new NamedApiError('interview_crypto_already_enabled', '内容加密已启用（无待迁移明文）', 409)
      audit?.('interview.crypto.enabled', null, { actor, keyId: activeKey, migrated, resumed: true })
      return status()
    }
    if (activeKey) {
      const material = await kc('get', keyName(activeKey))
      const hasCipher = db.prepare("SELECT 1 FROM interview_answers WHERE answers_json LIKE '{\"v\":1,\"key_id\":%' LIMIT 1").get()
      if (!material && hasCipher) {
        throw new NamedApiError('interview_crypto_key_missing',
          '现行内容密钥不可读（keychain 丢失或未解锁）且已有密文对象：不自动生成新 key 覆盖，请先恢复 keychain', 503)
      }
      if (!material) activeKey = '' // 无任何密文对象：丢钥不构成覆盖风险，重备现行 key
    }
    if (!activeKey) {
      activeKey = await mintKey()
      db.prepare('UPDATE interview_crypto_state SET active_key_id = ? WHERE id = 1').run(activeKey)
    }
    const material = await kc('get', keyName(activeKey))
    if (!material) throw new NamedApiError('interview_crypto_key_missing', '现行内容密钥不可读：不自动生成新 key 覆盖', 503)
    db.prepare('UPDATE interview_crypto_state SET enabled = 1 WHERE id = 1').run()
    let migrated = 0
    for (;;) {
      const round = await migratePlaintextRound(material, activeKey)
      migrated += round
      if (round === 0) break
    }
    audit?.('interview.crypto.enabled', null, { actor, keyId: activeKey, migrated })
    return status()
  }

  /** 轮换（owner）：新 key 先进 keychain，按组事务推进重加密并保存进度；
   *  任一失败保旧 key 并报待处理对象；全部成功才清旧 key。断点可续。 */
  const rotate = async ({ actor = '' } = {}) => {
    const state = stateRow()
    if (!state.enabled) throw new NamedApiError('interview_crypto_not_enabled', '尚未启用内容加密，无需轮换', 409)
    const oldKey = state.active_key_id
    if (!oldKey) throw new NamedApiError('interview_crypto_key_missing', '无现行内容密钥：轮换不可能安全推进', 503)
    let targetKey = state.rotation_key_id
    if (!state.rotating || !targetKey) {
      targetKey = await mintKey()
      db.prepare('UPDATE interview_crypto_state SET rotating = 1, rotation_key_id = ? WHERE id = 1').run(targetKey)
    } else if (!db.prepare('SELECT 1 FROM interview_crypto_keys WHERE key_id = ?').get(targetKey)) {
      throw new NamedApiError('interview_crypto_key_missing', '轮换目标密钥记录缺失：不另起钥覆盖，请核实 keychain 后重试', 503)
    }
    const oldMaterial = await kc('get', keyName(oldKey))
    if (!oldMaterial) {
      throw new NamedApiError('interview_crypto_key_missing', '旧内容密钥不可读：旧密文无法解出，轮换中止并保留旧 key', 503)
    }
    const targetMaterial = await kc('get', keyName(targetKey))
    if (!targetMaterial) throw new NamedApiError('interview_crypto_key_missing', '轮换目标密钥不可读：中止并保留旧 key（断点已存）', 503)
    const oldCodec = interviewCodec(oldMaterial), targetCodec = interviewCodec(targetMaterial)
    const pending = []
    for (const group of GROUPS) {
      const writes = []
      let done = 0, total = 0
      for (const row of group.rows()) {
        for (const column of group.columns) {
          const env = interviewEnvelope(row[column])
          if (!env) continue // 明文：非密钥覆盖对象（未接线面如实盘点在 status，不冒迁移）
          total++
          if (env.key_id === targetKey) { done++; continue }
          if (env.key_id !== oldKey) {
            pending.push({ group: group.name, column, reason: 'foreign_key_id', keyId: env.key_id })
            continue
          }
          let plain
          try {
            plain = oldCodec.decrypt(env)
          } catch {
            pending.push({ group: group.name, column, reason: 'decrypt_failed', keyId: env.key_id })
            continue
          }
          writes.push({ row, column, envelopeText: targetCodec.encrypt(plain, targetKey) })
        }
      }
      transaction(() => {
        for (const write of writes) {
          const keyArgs = group.key.split(', ').map((part) => write.row[part])
          db.prepare(`UPDATE ${group.table} SET ${write.column} = ? WHERE ${group.key.split(', ').map((part) => `${part} = ?`).join(' AND ')}`)
            .run(write.envelopeText, ...keyArgs)
        }
      })
      done += writes.length
      saveProgress(group.name, done, total)
    }
    if (pending.length) {
      audit?.('interview.crypto.rotate_pending', null, { actor, targetKey, pendingCount: pending.length })
      return { ok: false, pending, activeKeyId: oldKey, targetKey,
        message: '轮换未完成：待处理对象已列出，旧 key 保留（全部成功才清旧 key）。' }
    }
    // 全部成功才清旧 key：先删 keychain 旧料，再翻 state（中断可安全续跑）。
    await kc('delete', keyName(oldKey))
    db.prepare('UPDATE interview_crypto_keys SET retired_at = ? WHERE key_id = ?').run(Date.now(), oldKey)
    db.prepare("UPDATE interview_crypto_state SET active_key_id = ?, rotating = 0, rotation_key_id = '' WHERE id = 1").run(targetKey)
    db.exec('DELETE FROM interview_crypto_progress')
    audit?.('interview.crypto.rotated', null, { actor, oldKeyId: oldKey, newKeyId: targetKey })
    return { ok: true, activeKeyId: targetKey, retiredKeyId: oldKey }
  }

  /** 状态盘点：各组总数/密文/明文；未接线组如实标 not_wired（不冒全量加密）。 */
  const status = () => {
    const state = stateRow()
    const groups = GROUPS.map((group) => {
      const rows = group.rows()
      let encrypted = 0, plaintext = 0
      for (const row of rows) {
        for (const column of group.columns) {
          if (interviewEnvelope(row[column])) encrypted++
          else if (row[column]) plaintext++
        }
      }
      return { group: group.name, wired: group.wired, rows: rows.length, encrypted, plaintext,
        ...(group.wired ? {} : { note: 'not_wired：写入点不在本包点名文件内，明文不属加密清单，不冒全量加密' }) }
    })
    return { enabled: enabled(), activeKeyId: state.active_key_id, rotating: !!state.rotating,
      rotationKeyId: state.rotation_key_id, groups }
  }

  return { encodeText, encodeWithKey, writeKeyIdOf, decodeText, enable, rotate, rotateContentKey: rotate, status, enabled }
}


/**
 * 挂载问卷会话文件面：两（+快照）表、原子租约、授权下载、AJAX token 幂等。
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ db: import('node:sqlite').DatabaseSync, apiRoute: Function, json: Function, cases: object }} deps -
 *   db=cases registry 同库句柄；apiRoute/json=cases/index.js apply() 现惯例；
 *   cases=registry store（caseRoot 定位会话文件区、get 校验案件、appendAudit 审计）。
 */
export function mountInterviews(ctx, { db, apiRoute, json, cases, comms, defineTool }) {
  if(comms&&defineTool)mountQuestionnaires(ctx,comms,defineTool)
  db.exec(`
    CREATE TABLE IF NOT EXISTS interview_files (
      session_id TEXT NOT NULL,
      number INTEGER NOT NULL,
      case_id TEXT NOT NULL DEFAULT '',
      owner TEXT NOT NULL DEFAULT '',
      material_or_doc_id TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1,
      filename TEXT NOT NULL,
      mime TEXT NOT NULL DEFAULT 'application/octet-stream',
      size INTEGER NOT NULL DEFAULT 0,
      private INTEGER NOT NULL DEFAULT 1,
      persistent INTEGER NOT NULL DEFAULT 0,
      variant TEXT NOT NULL DEFAULT '',
      access_json TEXT NOT NULL DEFAULT '[]',
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      UNIQUE(session_id, number)
    );
    CREATE INDEX IF NOT EXISTS idx_interview_files_session ON interview_files(session_id, number);
    CREATE TABLE IF NOT EXISTS interview_leases (
      session_id TEXT PRIMARY KEY,
      actor TEXT NOT NULL,
      lease_until INTEGER NOT NULL,
      revision INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS interview_answers (
      session_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      answers_json TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      PRIMARY KEY(session_id, revision)
    );
  `)

  const sessionDirOf = (session) => {
    const root = cases?.caseRoot
    if (typeof root !== 'string' || root.trim() === '') {
      throw new NamedApiError('interview_storage_unresolved', '案件文件区未定位，问卷会话文件面不可用（fail-closed，不静默开第二份数据面）', 500)
    }
    return join(root, 'interviews', session)
  }

  const transaction = (fn) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  // ── P10-W54（A0279）：内容加密引擎 + 已登录读写点透明编解码。落盘前套信封、
  //    读取时解信封；明文只在本函数内存态存在，不进审计/通知/异常。 ──
  const contentCrypto = createInterviewCrypto({
    keychain: ctx.keychain, db,
    audit: (kind, subject, payload) => cases?.appendAudit?.(kind, subject ?? 'interview-content', payload),
  })
  /** 写面信封钥漂移哨兵：轮换在编码与落账之间完成时由 commitSnapshot 事务内抛出、
   *  事务外捕获后用现行钥重编码重试。 */
  const KEY_DRIFT = Symbol('interview_crypto_key_drift')
  /** 读回解码：信封解密/旧明文原样；缺钥与篡改具名拒读（不返回空答案）。 */
  const answersIn = (text) => contentCrypto.decodeText(text)

  const leaseRow = (session) => db.prepare('SELECT * FROM interview_leases WHERE session_id = ?').get(session) ?? null

  /** 会话成员（server 侧真源）：文件 owner ∪ 租约持有者 ∪ 答案提交者。 */
  const sessionActors = (session) => {
    const actors = new Set()
    for (const row of db.prepare("SELECT DISTINCT owner FROM interview_files WHERE session_id = ? AND owner <> ''").all(session)) {
      actors.add(row.owner)
    }
    for (const row of db.prepare("SELECT DISTINCT actor FROM interview_answers WHERE session_id = ? AND actor <> ''").all(session)) {
      actors.add(row.actor)
    }
    const lease = leaseRow(session)
    if (lease) actors.add(lease.actor)
    return actors
  }

  const leaseConflict = (extra) => new NamedApiError(
    'interview_lease_conflict',
    '会话已被另一窗口占用或提交版本已过期；草稿已保留，请刷新核对后再提交。',
    409,
    extra,
  )

  /** 租约闸判定（须在事务内调用）：他人有效租约/expectedRevision 不符 → 具名冲突。
   * 返回当前 revision；不写行（写入由调用方在同一事务完成）。 */
  const leaseGate = (session, actor, expectedRevision) => {
    const row = leaseRow(session)
    const now = Date.now()
    if (row && row.lease_until > now && row.actor !== actor) {
      throw leaseConflict({ holder: row.actor, leaseUntil: row.lease_until })
    }
    const revision = row?.revision ?? 1
    if (expectedRevision !== undefined && Number(expectedRevision) !== revision) {
      throw leaseConflict({ current: revision, submitted: Number(expectedRevision) })
    }
    return revision
  }

  const renewLease = (session, actor, ttlMs, revision) => {
    db.prepare(
      `INSERT INTO interview_leases (session_id, actor, lease_until, revision) VALUES (?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET actor = excluded.actor, lease_until = excluded.lease_until, revision = excluded.revision`,
    ).run(session, actor, Date.now() + ttlMs, revision)
  }

  /** 纯租约面：presence/续租/接管（原子，revision 不动）。 */
  const acquireLease = (session, actor, expectedRevision, ttlMs = LEASE_TTL_MS_DEFAULT) => transaction(() => {
    const revision = leaseGate(session, actor, expectedRevision)
    renewLease(session, actor, ttlMs, revision)
    return revision
  })

  /** 原子提交（答案快照/重置）：租约闸 + 快照落账 + revision+1 同一事务；
   * 冲突即整体回滚 = 草稿保留。 */
  /** 原子提交（答案快照/重置）：编码（启用后套信封）+ 租约/revision 校验 + 快照落账
   *  + revision+1 同一事务。事务内复核「落账信封钥=现行写面钥」：轮换在编码与落账
   *  之间完成会清旧钥，落账行带已删钥即永久不可读——漂移即整轮回滚、用现行钥重编
   *  码重试（至多 3 轮）；租约/版本冲突仍按原样具名抛出（草稿保留）。 */
  const commitSnapshot = async (session, actor, expectedRevision, ttlMs, plainJson) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { text: answersJson, keyId: usedKey } = await contentCrypto.encodeWithKey(plainJson)
      try {
        return transaction(() => {
          if (contentCrypto.writeKeyIdOf() !== usedKey) throw KEY_DRIFT
          const revision = leaseGate(session, actor, expectedRevision)
          const nextRevision = revision + 1
          renewLease(session, actor, ttlMs, nextRevision)
          db.prepare('INSERT INTO interview_answers (session_id, revision, answers_json, actor, created_at) VALUES (?, ?, ?, ?, ?)')
            .run(session, nextRevision, answersJson, actor, Date.now())
          return nextRevision
        })
      } catch (error) {
        if (error === KEY_DRIFT) continue
        throw error
      }
    }
    throw new NamedApiError('interview_crypto_key_drift', '内容密钥切换与本次保存竞争：请重试保存', 409)
  }

  /** 请求者身份：body/query actor 或 x-juscite-actor 头；缺 = 未认证具名 401
   * （private=false 仍需认证的 server 侧闸）。 */
  const actorOf = (request, body) => {
    const headerActor = typeof request.headers?.get === 'function' ? (request.headers.get('x-juscite-actor') ?? '') : ''
    const queryActor = new URL(request.url).searchParams.get('actor') ?? ''
    const bodyActor = body && typeof body.actor === 'string' && body.actor.trim() ? body.actor.trim() : ''
    const actor = bodyActor || queryActor.trim() || headerActor.trim()
    if (!actor) throw new NamedApiError('interview_authentication_required', '请求未携带 actor 身份，请先认证。', 401)
    return actor
  }

  const strField = (value, what) => {
    if (typeof value !== 'string' || !value.trim()) {
      throw new NamedApiError('validation_error', `${what} 须为非空文本`)
    }
    return value.trim()
  }

  const filesOf = (session) => db.prepare('SELECT * FROM interview_files WHERE session_id = ? ORDER BY number ASC').all(session)

  const fileMeta = (row) => {
    let meta = {}
    let access = []
    try { meta = JSON.parse(row.meta_json || '{}') } catch { meta = {} }
    try { access = JSON.parse(row.access_json || '[]') } catch { access = [] }
    return { meta, access }
  }

  const rowToDto = (row) => {
    const { meta, access } = fileMeta(row)
    return {
      session: row.session_id,
      number: row.number,
      caseId: row.case_id,
      owner: row.owner,
      materialOrDocId: row.material_or_doc_id,
      revision: row.revision,
      filename: row.filename,
      mime: row.mime,
      size: row.size,
      private: !!row.private,
      persistent: !!row.persistent,
      variant: row.variant,
      access,
      meta,
      createdAt: row.created_at,
    }
  }

  // ── worker 链 ──
  const spawnWorker = async () => {
    const command = await resolveWorkerPython()
    return spawn(command, [...pythonPrefix(command), '-I', '-B', '-X', 'utf8', workerPath],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  }

  const runWorker = (payload, timeoutMs = WORKER_TIMEOUT_MS) => new Promise(async (resolve) => {
    const child = await spawnWorker()
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => killWorkerChild(child), timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.stdin.on('error', () => { /* EPIPE 时以 close 分态收尾 */ })
    child.on('error', () => {
      clearTimeout(timer)
      resolve({ ok: false, code: 'interview_worker_failed', message: '问卷作业环境无法启动' })
    })
    child.on('close', () => {
      clearTimeout(timer)
      try {
        const value = JSON.parse(stdout)
        resolve(value && typeof value === 'object' ? value : { ok: false, code: 'interview_worker_failed', message: 'worker 无有效输出' })
      } catch {
        resolve({ ok: false, code: 'interview_worker_failed', message: '问卷作业未正常完成：' + stderr.slice(-200) })
      }
    })
    child.stdin.end(JSON.stringify(payload))
  })

  const fileRowsPayload = (session) => filesOf(session).map((row) => {
    const { meta, access } = fileMeta(row)
    const extension = (row.filename.split('.').pop() ?? '').toLowerCase()
    return {
      number: row.number,
      filename: row.filename,
      extension,
      mime: row.mime,
      size: row.size,
      private: !!row.private,
      persistent: !!row.persistent,
      access,
      meta,
    }
  })

  // ── AJAX action token 幂等账（server 侧；同 token 重放返回已记录结果，不重复执行业务动作）──
  const tokens = new Map()
  /** 运行中的页探针作业（取消/中止用）：token → {child, session, number, partialPath, revision}。 */
  const jobs = new Map()

  const readJsonFile = (path) => {
    try {
      return JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      return null
    }
  }

  /** 页探针收尾：完成 → 逐页结果；被杀 → partial 快照保已成页，缺口=总页数-已探测页。 */
  const pageProbeDone = (token, job, killed) => {
    const tokenKey = job.session + '\u0000pages\u0000' + token
    const record = { ok: true, action: 'pages', token, revision: job.revision, number: job.number }
    if (!killed) {
      const result = readJsonBuffer(job.stdout)
      if (result && result.ok) {
        record.status = 'done'
        record.pages = result.pages
        record.total = result.total
        record.okCount = result.okCount
        record.gapPages = result.gapPages
        record.gap = result.gapPages.length ? { pages: result.gapPages, reason: 'page_fault' } : null
      } else {
        record.status = 'failed'
        record.error = result?.message ?? '页探针作业失败'
        record.gap = { pages: [], reason: 'worker_failed' }
      }
    } else {
      const partial = readJsonFile(job.partialPath)
      const pages = Array.isArray(partial?.pages) ? partial.pages : []
      const donePages = pages.map((item) => item.page)
      record.status = 'cancelled'
      record.pages = pages
      record.okCount = pages.filter((item) => item.ok).length
      const row = db.prepare('SELECT meta_json FROM interview_files WHERE session_id = ? AND number = ?').get(job.session, job.number)
      const total = readJsonBuffer(row?.meta_json || '{}')?.pages ?? null
      record.gapPages = total !== null
        ? Array.from({ length: total }, (_, index) => index + 1).filter((page) => !donePages.includes(page))
        : []
      record.gap = { pages: record.gapPages, reason: 'cancelled' }
    }
    tokens.set(tokenKey, record)
    jobs.delete(token)
  }

  const readJsonBuffer = (text) => {
    try {
      const value = JSON.parse(text)
      return value && typeof value === 'object' ? value : null
    } catch {
      return null
    }
  }

  /** 成功统一 Response（json 自带 no-store）；NamedApiError → code/message/status，
   * 与 evRoute/intake 同惯例。 */
  const route = (path, methods, handler) => apiRoute(path, methods, async (request) => {
    try {
      if (comms && path.startsWith('/interviews/')) {
        const session = request.method==='POST' ? (await request.clone().json())?.session : new URL(request.url).searchParams.get('session')
        if (typeof session==='string' && db.prepare('SELECT 1 FROM interview_sessions WHERE id=?').get(session.trim()))
          throw new NamedApiError('interview_forbidden','协作问卷须使用本人角色凭据',403)
      }
      const value = await handler(request)
      return value instanceof Response ? value : json(value)
    } catch (error) {
      if (error instanceof NamedApiError) {
        return json({ ok: false, code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
      }
      throw error
    }
  })

  const readBody = async (request) => {
    const text = await request.text()
    if (text === '') return undefined
    try {
      return JSON.parse(text)
    } catch {
      throw new NamedApiError('validation_error', 'request body must be valid JSON')
    }
  }

  // ── GET/POST /interviews/leases：租约 / 原子提交 / 快照读 / 页探针 / 取消 ──
  route('/interviews/leases', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const query = new URL(request.url).searchParams
      const session = query.get('session') ?? ''
      if (!session.trim()) throw new NamedApiError('validation_error', 'leases 读面须携带 session')
      const revisionParam = query.get('revision')
      const lease = leaseRow(session)
      const current = lease?.revision ?? null
      if (revisionParam !== null) {
        // 快照读（回退可恢复原快照）：旧 revision 快照自带 stale 标记（旧派生值失效）；
        // 加密会话在此透明解码，缺钥/篡改具名拒读（不返回空答案）。
        const snapshot = db.prepare('SELECT * FROM interview_answers WHERE session_id = ? AND revision = ?').get(session, Number(revisionParam))
        if (!snapshot) throw new NamedApiError('not_found', `该版本不存在快照: ${revisionParam}`, 404)
        const answers = readJsonBuffer(await answersIn(snapshot.answers_json)) ?? {}
        return {
          ok: true,
          session,
          revision: snapshot.revision,
          actor: snapshot.actor,
          answers,
          current,
          stale: current !== null && snapshot.revision !== current,
          createdAt: snapshot.created_at,
        }
      }
      return {
        ok: true,
        session,
        lease: lease ? { actor: lease.actor, leaseUntil: lease.lease_until, revision: lease.revision } : null,
      }
    }
    const body = await readBody(request)
    if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const session = strField(body.session, 'session')
    const actor = actorOf(request, body)
    const ttlMs = Number.isFinite(Number(body.ttlSeconds)) && Number(body.ttlSeconds) > 0
      ? Math.floor(Number(body.ttlSeconds) * 1000)
      : LEASE_TTL_MS_DEFAULT
    const action = body.action
    if (action !== undefined && action !== null) {
      if (!action || typeof action !== 'object' || typeof action.kind !== 'string') {
        throw new NamedApiError('validation_error', 'action 须为带 kind 的对象')
      }
      if (action.kind === 'answers') {
        // 原子提交：租约+revision 校验、token 幂等、快照落账、revision+1 同一事务。
        if (typeof action.token !== 'string' || !action.token.trim()) {
          throw new NamedApiError('validation_error', '提交须携带 action token（AJAX 同 token 幂等）')
        }
        if (!action.answers || typeof action.answers !== 'object' || Array.isArray(action.answers)) {
          throw new NamedApiError('validation_error', 'answers 须为对象')
        }
        const tokenKey = session + '\u0000answers\u0000' + action.token
        if (tokens.has(tokenKey)) return tokens.get(tokenKey)
        const nextRevision = await commitSnapshot(session, actor, body.expectedRevision, ttlMs,
          JSON.stringify(action.answers))
        const response = {
          ok: true,
          action: 'answers',
          token: action.token,
          revision: nextRevision,
          answers: action.answers,
          savedAt: Date.now(),
        }
        tokens.set(tokenKey, response)
        cases?.appendAudit?.('interview.answers', session, { actor, revision: nextRevision, token: action.token })
        return response
      }
      if (action.kind === 'reinitialize') {
        // 重置答案=新 revision 空答案快照；原材料与旧 docs 版本/快照一律不删。
        const nextRevision = await commitSnapshot(session, actor, body.expectedRevision, ttlMs, '{}')
        cases?.appendAudit?.('interview.reinitialize', session, { actor, revision: nextRevision })
        return { ok: true, action: 'reinitialize', revision: nextRevision, reinitialized: true, filesKept: filesOf(session).length }
      }
      if (action.kind === 'derive') {
        // 派生产物带 revision 戳：版本推进后旧派生值按 stamp 判失效（不重算不冒新）。
        const revision = acquireLease(session, actor, body.expectedRevision, ttlMs)
        const result = await runWorker({
          op: 'derive',
          session,
          sessionDir: sessionDirOf(session),
          answers: action.answers ?? {},
          numbers: action.numbers ?? [],
        })
        if (!result.ok) {
          throw new NamedApiError(result.code === 'backend_unavailable' ? 'interview_backend_unavailable' : 'interview_worker_failed', result.message ?? '派生作业失败', 502)
        }
        return { ok: true, action: 'derive', derived: { text: result.text, attached: result.attached ?? [], stamp: revision }, stale: false }
      }
      if (action.kind === 'pages') {
        // 混合材料逐页探针（可取消）：token 幂等；取消保已成页、缺口如实上报。
        if (typeof action.token !== 'string' || !action.token.trim()) {
          throw new NamedApiError('validation_error', '页探针须携带 action token')
        }
        const tokenKey = session + '\u0000pages\u0000' + action.token
        if (tokens.has(tokenKey)) return tokens.get(tokenKey)
        const number = Number(action.number)
        if (!Number.isSafeInteger(number)) throw new NamedApiError('validation_error', '页探针须携带 number')
        const row = db.prepare('SELECT * FROM interview_files WHERE session_id = ? AND number = ?').get(session, number)
        if (!row) throw new NamedApiError('not_found', `该会话不存在文件号 ${number}`, 404)
        const revision = acquireLease(session, actor, body.expectedRevision, ttlMs)
        const sessionDir = sessionDirOf(session)
        mkdirSync(join(sessionDir, 'jobs'), { recursive: true })
        const partialPath = join(sessionDir, 'jobs', `partial-${action.token}.json`)
        const child = await spawnWorker()
        let stdout = ''
        child.stdout.setEncoding('utf8')
        child.stdout.on('data', (chunk) => { stdout += chunk })
        const job = { child, session, number, partialPath, revision }
        tokens.set(tokenKey, { ok: true, action: 'pages', status: 'running', token: action.token, revision, number })
        jobs.set(action.token, job)
        child.on('close', () => {
          if (jobs.has(action.token)) pageProbeDone(action.token, { ...job, stdout }, false)
        })
        child.on('error', () => {
          if (jobs.has(action.token)) pageProbeDone(action.token, { ...job, stdout: '' }, true)
        })
        child.stdin.end(JSON.stringify({ op: 'pages', session, sessionDir, number, files: fileRowsPayload(session), partialPath }))
        return { ok: true, action: 'pages', status: 'running', token: action.token, revision, number }
      }
      if (action.kind === 'cancel') {
        const job = jobs.get(action.token)
        if (!job) throw new NamedApiError('not_found', '没有正在运行的该 token 作业', 404)
        killWorkerChild(job.child)
        pageProbeDone(action.token, job, true)
        const record = tokens.get(session + '\u0000pages\u0000' + action.token)
        return { ok: true, action: 'cancel', ...record }
      }
      throw new NamedApiError('validation_error', `未知 action kind: ${action.kind}`)
    }
    // 纯租约面：presence/续租/接管（强编辑租约，非原 checkin TTL60s presence）。
    const revision = acquireLease(session, actor, body.expectedRevision, ttlMs)
    const lease = leaseRow(session)
    cases?.appendAudit?.('interview.lease', session, { actor, revision, until: lease.lease_until })
    return { ok: true, lease: { actor: lease.actor, leaseUntil: lease.lease_until, revision: lease.revision } }
  })

  // ── GET/POST /interviews/crypto：内容加密状态 / owner 启用 / owner 轮换 ──
  // 启用与轮换是 owner 动作：body.ownerConfirm=true 显式确认（归属核验沿 actorOf
  // 认证身份；强 owner 绑定待 access 面集成，审计带 actor/keyId/计数，不带内容）。
  route('/interviews/crypto', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') return contentCrypto.status()
    const body = await readBody(request)
    if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const actor = actorOf(request, body)
    if (body.ownerConfirm !== true) {
      throw new NamedApiError('interview_crypto_owner_required', '内容加密/轮换是 owner 动作：请显式携带 ownerConfirm=true 确认后执行', 403)
    }
    if (body.action === 'enable') return contentCrypto.enable({ actor })
    if (body.action === 'rotate') return contentCrypto.rotate({ actor })
    throw new NamedApiError('validation_error', 'action 只允许 enable/rotate')
  })

  route('/interviews/ocr-result', ['GET'], async request=>{
    const query=new URL(request.url).searchParams
    const session=strField(query.get('session'),'session'), actor=actorOf(request,null)
    const id=strField(query.get('id'),'id'), revision=Number(query.get('revision'))
    const row=filesOf(session).find(file=>file.number===Number(query.get('number')))
    if(!row||row.owner!==actor||!row.case_id)throw new NamedApiError('not_found','未找到可用的会话原件',404)
    leaseGate(session,actor,revision)
    const params=new URLSearchParams({caseId:row.case_id,id})
    const {job}=await businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/materials/job?'+params,undefined,request.headers,request.signal)
    if(job.id!==id||job.caseId!==row.case_id||job.path!==row.material_or_doc_id)
      throw new NamedApiError('interview_ocr_mismatch','不是同一份材料',409)
    const receipt={id,status:job.status,revision:job.revision,total:job.total,options:job.options,
      missing:job.missing,pages:job.pages,error:job.error}
    if(!['partial','completed'].includes(job.status)||!job.pages.some(page=>page.text))return {ok:true,updated:false,receipt}
    const opened=await runWorker({op:'open',session,sessionDir:sessionDirOf(session),number:row.number,files:fileRowsPayload(session)})
    if(!opened.ok||!opened.dataBase64||createHash('sha256').update(Buffer.from(opened.dataBase64,'base64')).digest('hex').slice(0,16)!==job.revision)
      throw new NamedApiError('interview_ocr_mismatch','原件版本已改变',409)
    request.signal.throwIfAborted()
    transaction(()=>{
      leaseGate(session,actor,revision)
      const current=filesOf(session).find(file=>file.number===row.number)
      if(!current||current.owner!==actor||current.revision!==row.revision||current.material_or_doc_id!==row.material_or_doc_id)
        throw new NamedApiError('interview_ocr_mismatch','文件映射已改变',409)
      const meta={...fileMeta(current).meta,ocr:receipt}
      db.prepare('UPDATE interview_files SET meta_json=? WHERE session_id=? AND number=? AND revision=?')
        .run(JSON.stringify(meta),session,row.number,row.revision)
    })
    return {ok:true,updated:true,receipt}
  })

  // ── GET/POST /interviews/files：登记 / 总表 ──
  route('/interviews/files', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const query = new URL(request.url).searchParams
      const session = query.get('session') ?? ''
      if (!session.trim()) throw new NamedApiError('validation_error', 'files 读面须携带 session')
      actorOf(request, null)
      const files = filesOf(session).map(rowToDto)
      const failed = files.filter((file) => file.meta?.pagesError
        || (Array.isArray(file.meta?.perPage) && file.meta.perPage.some((item) => !item.ok))).length
      return { ok: true, session, files, count: files.length, failed }
    }
    const body = await readBody(request)
    if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const session = strField(body.session, 'session')
    const actor = actorOf(request, body)
    if (!Array.isArray(body.files) || body.files.length === 0) {
      throw new NamedApiError('validation_error', 'files 须为非空数组')
    }
    const caseId = typeof body.caseId === 'string' && body.caseId.trim() ? body.caseId.trim() : ''
    if (caseId && cases?.get?.(caseId) === undefined) {
      throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
    }
    const uploads = body.files.map((item, index) => {
      if (!item || typeof item !== 'object') throw new NamedApiError('validation_error', `files[${index}] 须为对象`)
      const name = typeof item.name === 'string' ? item.name : ''
      if (!name.trim()) throw new NamedApiError('validation_error', `files[${index}] 须携带非空文件名（中文保真，不改写）`)
      if (!(typeof item.dataBase64 === 'string' && item.dataBase64) && !(typeof item.fromPath === 'string' && item.fromPath.trim())) {
        throw new NamedApiError('validation_error', `files[${index}] 须携带 dataBase64 或 fromPath`)
      }
      return {
        name,
        mime: typeof item.mime === 'string' ? item.mime : '',
        dataBase64: item.dataBase64,
        fromPath: typeof item.fromPath === 'string' ? item.fromPath.trim() : '',
        private: item.private === undefined ? true : !!item.private,
        persistent: !!item.persistent,
        variant: typeof item.variant === 'string' ? item.variant : '',
        materialOrDocId: typeof item.materialOrDocId === 'string' ? item.materialOrDocId : '',
        perPage: !!item.perPage,
      }
    })
    const sessionDir = sessionDirOf(session)
    // 先过租约/revision 闸（原子续租，不动版本）；同 session counter 分配连号。
    const expectedRevision = body.expectedRevision
    acquireLease(session, actor, expectedRevision, ttlOf(body))
    const startNumber = transaction(() => {
      const row = db.prepare('SELECT COALESCE(MAX(number), 0) AS n FROM interview_files WHERE session_id = ?').get(session)
      return Number(row.n) + 1
    })
    const numbered = uploads.map((item, index) => ({ ...item, number: startNumber + index }))
    const result = await runWorker({
      op: 'register',
      session,
      sessionDir,
      startNumber,
      uploads: numbered,
      ...(body.shapes && typeof body.shapes === 'object' && !Array.isArray(body.shapes) ? { shapes: body.shapes } : {}),
    })
    if (!result.ok || !Array.isArray(result.files)) {
      throw new NamedApiError('interview_worker_failed', result.message ?? '登记作业未产出 manifest', 502)
    }
    // manifest 在同一 expectedRevision 快照事务中提交（A1264）；期间版本被他人
    // 推进 → 冲突具名并清理已落盘文件（不占号）。
    let committed
    try {
      committed = transaction(() => {
        const revision = leaseGate(session, actor, expectedRevision)
        const nextRevision = revision + 1
        const inserted = []
        for (const manifest of result.files) {
          const upload = numbered.find((item) => item.number === manifest.number)
          db.prepare(
            `INSERT INTO interview_files (session_id, number, case_id, owner, material_or_doc_id, revision,
              filename, mime, size, private, persistent, variant, access_json, meta_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            session, manifest.number, caseId, actor, upload?.materialOrDocId ?? '', nextRevision,
            manifest.filename, manifest.mimetype || upload?.mime || 'application/octet-stream', Number(manifest.size) || 0,
            upload?.private === false ? 0 : 1, upload?.persistent ? 1 : 0, upload?.variant ?? '',
            '[]', JSON.stringify(manifest.meta ?? {}), Date.now(),
          )
          inserted.push(manifest.number)
        }
        renewLease(session, actor, ttlOf(body), nextRevision)
        return { nextRevision, inserted }
      })
    } catch (error) {
      for (const manifest of result.files) {
        rmSync(hexDirOf(sessionDir, manifest.number), { force: true, recursive: true })
      }
      throw error
    }
    cases?.appendAudit?.('interview.files.register', session, {
      actor, caseId, count: result.files.length, revision: committed.nextRevision,
      persistent: numbered.filter((item) => item.persistent).length,
    })
    const rows = committed.inserted.map((number) => db.prepare('SELECT * FROM interview_files WHERE session_id = ? AND number = ?').get(session, number))
    return {
      ok: true,
      session,
      revision: committed.nextRevision,
      files: rows.map(rowToDto),
      ...(result.list ? { list: result.list } : {}),
      ...(result.collection ? { collection: result.collection } : {}),
    }
  })

  const ttlOf = (body) => (Number.isFinite(Number(body?.ttlSeconds)) && Number(body?.ttlSeconds) > 0
    ? Math.floor(Number(body.ttlSeconds) * 1000)
    : LEASE_TTL_MS_DEFAULT)

  // ── POST /interviews/files/download：case/session/revision 授权下载（no-store）──
  route('/interviews/files/download', ['POST'], async (request) => {
    const body = await readBody(request)
    if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const session = strField(body.session, 'session')
    const actor = actorOf(request, body)
    const number = Number(body.number)
    if (!Number.isSafeInteger(number)) throw new NamedApiError('validation_error', 'number 须为整数')
    const row = db.prepare('SELECT * FROM interview_files WHERE session_id = ? AND number = ?').get(session, number)
    // 别案/换 session 的 file number 在本会话不存在 → 拒（404 不泄露他会话内容）。
    if (!row) throw new NamedApiError('not_found', `该会话不存在文件号 ${number}`, 404)
    const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : ''
    if (row.case_id !== '' && caseId !== '' && caseId !== row.case_id) {
      throw new NamedApiError('interview_case_mismatch', `文件号 ${number} 属于案件 ${row.case_id}，不是 ${caseId}`, 403)
    }
    const { access } = fileMeta(row)
    if (row.private) {
      // 授权=会话成员或文件授权名单；名单收回（access 面）后原 URL 即失效。
      const allowed = sessionActors(session).has(actor) || access.includes(actor) || row.owner === actor
      if (!allowed) throw new NamedApiError('interview_forbidden', '当前身份无权读取该附件。', 403)
    }
    if (body.revision !== undefined && Number(body.revision) !== row.revision) {
      // 旧版附件 ID/过期 revision 不再可读（U0331：换 session 或旧版附件 ID 不能读取）。
      throw new NamedApiError('interview_revision_gone', `文件号 ${number} 的版本 ${Number(body.revision)} 已失效（当前 ${row.revision}）。`, 410)
    }
    const result = await runWorker({ op: 'open', session, sessionDir: sessionDirOf(session), number, files: fileRowsPayload(session) })
    if (!result.ok) throw new NamedApiError('interview_worker_failed', result.message ?? '打开作业失败', 502)
    const base = { ok: true, session, number, filename: result.filename, mime: result.mimetype, size: result.size }
    if (Number(result.size) > LARGE_INLINE_BYTES) {
      const extension = (result.filename.split('.').pop() ?? '').toLowerCase()
      return { ...base, localPath: join(hexDirOf(sessionDirOf(session), number), 'file' + (extension ? '.' + extension : '')) }
    }
    return { ...base, dataBase64: result.dataBase64 }
  })

  // ── POST /interviews/files/access：授权名单管理（收回 → 后续下载即失效）──
  route('/interviews/files/access', ['POST'], async (request) => {
    const body = await readBody(request)
    if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const session = strField(body.session, 'session')
    const actor = actorOf(request, body)
    const number = Number(body.number)
    if (!Number.isSafeInteger(number)) throw new NamedApiError('validation_error', 'number 须为整数')
    const row = db.prepare('SELECT * FROM interview_files WHERE session_id = ? AND number = ?').get(session, number)
    if (!row) throw new NamedApiError('not_found', `该会话不存在文件号 ${number}`, 404)
    const lease = leaseRow(session)
    if (row.owner !== actor && (!lease || lease.actor !== actor)) {
      throw new NamedApiError('interview_forbidden', '只有文件 owner 或会话租约持有者可管理授权名单。', 403)
    }
    const { access } = fileMeta(row)
    let next
    if (body.disallowAll === true) {
      next = []
    } else {
      const grants = Array.isArray(body.allow) ? body.allow.filter((item) => typeof item === 'string' && item.trim()) : []
      const revokes = Array.isArray(body.disallow) ? body.disallow.filter((item) => typeof item === 'string' && item.trim()) : []
      next = access.filter((item) => !revokes.includes(item))
      for (const item of grants) if (!next.includes(item)) next.push(item)
    }
    db.prepare('UPDATE interview_files SET access_json = ? WHERE session_id = ? AND number = ?')
      .run(JSON.stringify(next), session, number)
    cases?.appendAudit?.('interview.files.access', session, { actor, number, access: next })
    return { ok: true, session, number, access: next }
  })

  // ── P01-W53 incoming_mail 事件消费：mail.js 入库路由落 case_mail_incoming(pending)，
  // 本面提供待核草稿列表与确认/驳回——律师/已验证参与人（会话成员）确认后才把待核草稿
  // 写入问卷答案 revision（过同一租约闸），驳回不改答案；未确认草稿单独列表展示
  // （含原始邮件链接与附件）。事件表/短码表由 mail.js 建，此处只消费同库行。 ──
  const incomingRow = (id) => {
    const row = db.prepare('SELECT * FROM case_mail_incoming WHERE id = ?').get(String(id ?? ''))
    if (!row) throw new NamedApiError('not_found', '待核邮件草稿不存在', 404)
    return row
  }

  const incomingDto = (row) => {
    const mailRow = db.prepare('SELECT id, thread_id, subject, sender, content_json FROM case_mail_messages WHERE id = ?').get(row.mail_id)
    const content = mailRow ? JSON.parse(mailRow.content_json) : {}
    return {
      id: row.id,
      session: row.session_id,
      alias: row.alias,
      declaredFrom: row.declared_from,
      identityBasis: 'declared_sender_unverified',
      status: row.status,
      revisionApplied: row.revision_applied,
      createdAt: row.created_at,
      decidedAt: row.decided_at,
      decidedBy: row.decided_by,
      mail: mailRow ? {
        id: mailRow.id,
        threadId: mailRow.thread_id,
        subject: mailRow.subject,
        sender: mailRow.sender,
        text: content.text ?? '',
        attachments: (content.attachments ?? []).map((item, index) => ({ ...item, download: '/api/juscite-cases/mail/attachment?id=' + encodeURIComponent(mailRow.id) + '&index=' + index })),
        signatureIntegrity: content.signatureIntegrity ?? null,
        certificateTrust: content.certificateTrust ?? null,
        parseError: content.parse_error ?? null,
        rawDownload: '/api/juscite-cases/mail/export?id=' + encodeURIComponent(mailRow.id),
      } : null,
    }
  }

  /** 会话成员闸：律师/已验证参与人=会话成员（文件 owner ∪ 答案提交者 ∪ 租约持有者）。 */
  const requireSessionMember = (session, actor) => {
    if (!sessionActors(session).has(actor)) {
      throw new NamedApiError('interview_forbidden', '只有本会话成员（律师/已验证参与人）可处理待核邮件草稿。', 403)
    }
  }

  route('/mail/inbox', ['GET', 'HEAD'], async (request) => {
    const session = new URL(request.url).searchParams.get('session') ?? ''
    if (!session.trim()) throw new NamedApiError('validation_error', 'inbox 读面须携带 session')
    const rows = db.prepare('SELECT * FROM case_mail_incoming WHERE session_id = ? ORDER BY created_at ASC, id ASC').all(session)
    const items = rows.map(incomingDto)
    return {
      ok: true,
      session,
      items,
      pending: items.filter((item) => item.status === 'pending'),
      decided: items.filter((item) => item.status !== 'pending'),
    }
  })

  route('/mail/inbox/confirm', ['POST'], async (request) => {
    const body = await readBody(request)
    if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const id = strField(body.id, 'id')
    const actor = actorOf(request, body)
    const row = incomingRow(id)
    if (row.status !== 'pending') throw new NamedApiError('incoming_already_decided', `该待核草稿已${row.status === 'confirmed' ? '确认' : '驳回'}，不重复处理`, 409)
    requireSessionMember(row.session_id, actor)
    const mailRow = db.prepare('SELECT id, subject, content_json FROM case_mail_messages WHERE id = ?').get(row.mail_id)
    if (!mailRow) throw new NamedApiError('not_found', '原始邮件已不存在，无法确认', 404)
    const content = JSON.parse(mailRow.content_json)
    const draftKey = 'incoming_mail:' + row.mail_id
    const current = db.prepare('SELECT * FROM interview_answers WHERE session_id = ? ORDER BY revision DESC LIMIT 1').get(row.session_id)
    const answers = current ? (readJsonBuffer(await answersIn(current.answers_json)) ?? {}) : {}
    // 确认=待核草稿写入问卷答案新 revision（合并既有答案，不动原材料）；驳回路径不改 revision。
    const merged = { ...answers, [draftKey]: { mailId: row.mail_id, subject: mailRow.subject, text: content.text ?? '', attachments: (content.attachments ?? []).map((item) => item.name), alias: row.alias, declaredFrom: row.declared_from, signatureIntegrity: content.signatureIntegrity ?? null, certificateTrust: content.certificateTrust ?? null } }
    const nextRevision = await commitSnapshot(row.session_id, actor, body.expectedRevision, LEASE_TTL_MS_DEFAULT,
      JSON.stringify(merged))
    db.prepare("UPDATE case_mail_incoming SET status = 'confirmed', revision_applied = ?, decided_at = ?, decided_by = ? WHERE id = ?")
      .run(nextRevision, Date.now(), actor, row.id)
    cases?.appendAudit?.('interview.incoming.confirm', row.session_id, { actor, id: row.id, mailId: row.mail_id, revision: nextRevision })
    return { ok: true, id: row.id, status: 'confirmed', revision: nextRevision, draftKey }
  })

  route('/mail/inbox/reject', ['POST'], async (request) => {
    const body = await readBody(request)
    if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const id = strField(body.id, 'id')
    const actor = actorOf(request, body)
    const row = incomingRow(id)
    if (row.status !== 'pending') throw new NamedApiError('incoming_already_decided', `该待核草稿已${row.status === 'confirmed' ? '确认' : '驳回'}，不重复处理`, 409)
    requireSessionMember(row.session_id, actor)
    db.prepare("UPDATE case_mail_incoming SET status = 'rejected', decided_at = ?, decided_by = ? WHERE id = ?")
      .run(Date.now(), actor, row.id)
    cases?.appendAudit?.('interview.incoming.reject', row.session_id, { actor, id: row.id, mailId: row.mail_id })
    return { ok: true, id: row.id, status: 'rejected', revision: leaseRow(row.session_id)?.revision ?? null }
  })

  const supplement = createInterviewSupplementService({
    db,
    keychain: ctx.keychain,
    assertOutbound: ctx.connection?.assertOutbound,
    now: Date.now,
  })
  const service=comms && mountCollaboration(comms)
  if(service)mountGuest(apiRoute,service)
  ctx.effect(() => () => {
    for (const job of jobs.values()) {
      killWorkerChild(job.child)
    }
    supplement.shutdown()
  })
  if (service) Object.assign(service, supplement)
  return service ?? supplement
}


/* ── P03-W14（A0455）：协作问卷独占编辑租约（checkin/checkout 语义；不代替 CAS）──
 * 来源登记（集中令：plugins/dsh-engine/PROVENANCE.md 本包节；改过的原文件不加文件头行）：
 * docassemble（MIT 1.10.18；LICENSE 见 upstream/docassemble/LICENSE.txt）
 * docassemble_webapp/docassemble/webapp/interview/views.py:183,192 的
 * checkin/checkout 在线提示与 lock.py 的释放语义仅作参照——本实现不引 Redis，
 * 按现 interview_sessions/interview_forms 表以 SQLite 原子条件 UPDATE 抢租约：
 * 仅开启 exclusive 的问卷启用；editor_principal/lease_until 两列 PRAGMA 探测后
 * ALTER；保存仍以现有 revision 为最终写条件（无有效租约或旧 revision 拒绝）；
 * 心跳失效/退出/崩溃到期由下次 claim 自然接管；伪 checkout 不能释放他人租约；
 * 只读旁观（observer）无写 API；非独占表单保持原 CAS 协作。 ── */

const INTERVIEW_LEASE_TTL_MS = 5 * 60 * 1000

export function createInterviewLeaseService({ db, now = Date.now, leaseTtlMs = INTERVIEW_LEASE_TTL_MS } = {}) {
  if (!db || typeof db.prepare !== 'function') throw new Error('createInterviewLeaseService 需要 db')
  const hasTable = name => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
  let migrated = false
  function ensureSchema() {
    if (migrated && hasTable('interview_sessions') && hasTable('interview_forms')) return
    if (hasTable('interview_sessions')) {
      const cols = new Set(db.prepare('PRAGMA table_info(interview_sessions)').all().map(col => col.name))
      if (!cols.has('editor_principal')) db.exec('ALTER TABLE interview_sessions ADD COLUMN editor_principal TEXT')
      if (!cols.has('lease_until')) db.exec('ALTER TABLE interview_sessions ADD COLUMN lease_until INTEGER NOT NULL DEFAULT 0')
    }
    if (hasTable('interview_forms')) {
      const cols = new Set(db.prepare('PRAGMA table_info(interview_forms)').all().map(col => col.name))
      if (!cols.has('exclusive')) db.exec('ALTER TABLE interview_forms ADD COLUMN exclusive INTEGER NOT NULL DEFAULT 0')
    }
    migrated = hasTable('interview_sessions') && hasTable('interview_forms')
  }
  function requireSchema() {
    ensureSchema()
    if (!hasTable('interview_sessions') || !hasTable('interview_forms'))
      throw new NamedApiError('interview_schema_missing', '问卷协作表尚未建立，独占编辑不可用', 503)
  }
  const clock = () => Number(now())
  function tx(work) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = work()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function sessionOf(sessionId) {
    const id = typeof sessionId === 'string' ? sessionId.trim() : ''
    if (!id) throw new NamedApiError('validation_error', '需要 sessionId', 400)
    const row = db.prepare(`SELECT s.*, f.exclusive AS exclusive_flag, f.id AS form_id, f.owner AS form_owner, f.scope AS form_scope
      FROM interview_sessions s JOIN interview_forms f ON f.id = s.form_id WHERE s.id = ?`).get(id)
    if (!row) throw new NamedApiError('not_found', '问卷会话不存在或表单缺失', 404)
    return row
  }
  function participantOf(sessionId, principal, { write = true } = {}) {
    const id = typeof principal === 'string' ? principal.trim() : ''
    if (!id) throw new NamedApiError('validation_error', '需要 principal', 400)
    const row = db.prepare('SELECT * FROM interview_participants WHERE session_id = ? AND principal = ? AND left_at IS NULL').get(sessionId, id)
    if (!row) throw new NamedApiError('forbidden', '非本问卷参与人', 403)
    if (row.role === 'observer') {
      if (write) throw new NamedApiError('interview_observer_readonly', '只读旁观者没有编辑或写权限', 403)
    }
    return row
  }
  const leaseView = row => ({
    sessionId: row.id,
    exclusive: Boolean(row.exclusive_flag),
    editorPrincipal: row.editor_principal ?? null,
    leaseUntil: Number(row.lease_until ?? 0),
    leaseActive: Boolean(row.editor_principal && Number(row.lease_until ?? 0) > clock()),
    revision: row.revision,
    state: row.state,
  })
  function ttlOf(input) {
    const raw = Number(input?.ttlMs ?? input?.ttl_ms)
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : leaseTtlMs
  }

  function leaseStatus(input = {}) {
    requireSchema()
    return leaseView(sessionOf(input.sessionId ?? input.session_id))
  }

  function configureForm(input = {}) {
    requireSchema()
    const exclusive = input.exclusive === true || input.exclusive === 1
    let formId = typeof input.formId === 'string' ? input.formId.trim() : ''
    if (!formId && input.sessionId) formId = sessionOf(input.sessionId).form_id
    if (!formId) throw new NamedApiError('validation_error', '需要 formId 或 sessionId', 400)
    const form = db.prepare('SELECT * FROM interview_forms WHERE id = ?').get(formId)
    if (!form) throw new NamedApiError('not_found', '问卷表单不存在', 404)
    db.prepare('UPDATE interview_forms SET exclusive = ? WHERE id = ?').run(exclusive ? 1 : 0, formId)
    return { formId, exclusive }
  }
  function claimEditor(input = {}) {
    requireSchema()
    const sessionId = input.sessionId ?? input.session_id
    const row0 = sessionOf(sessionId)
    const principal = String(input.principal ?? input.actor ?? '').trim()
    if (!principal) throw new NamedApiError('validation_error', '需要 principal', 400)
    const ttl = ttlOf(input)
    return tx(() => {
      const row = sessionOf(sessionId)
      participantOf(row.id, principal)
      if (row.state !== 'active') throw new NamedApiError('interview_not_active', '问卷不在活动状态，不能取得编辑租约', 409)
      if (input.exclusive === true) {
        db.prepare('UPDATE interview_forms SET exclusive = 1 WHERE id = ?').run(row.form_id)
        row.exclusive_flag = 1
      }
      if (!row.exclusive_flag) {
        return { ok: true, exclusive: false, leased: false, lease: null, sessionId: row.id, revision: row.revision }
      }
      const time = clock()
      const until = time + ttl
      const saved = db.prepare(`UPDATE interview_sessions SET editor_principal = ?, lease_until = ?
        WHERE id = ? AND state = 'active'
          AND (editor_principal IS NULL OR editor_principal = ? OR lease_until IS NULL OR lease_until <= ?)`)
        .run(principal, until, row.id, principal, time)
      if (saved.changes !== 1) {
        const current = sessionOf(sessionId)
        if (current.state !== 'active') throw new NamedApiError('interview_not_active', '问卷不在活动状态，不能取得编辑租约', 409)
        throw new NamedApiError('interview_editor_lease_conflict', '该问卷正由他人编辑，租约未到期，请等待或待其退出/到期后接管', 409, {
          holder: current.editor_principal, leaseUntil: current.lease_until, revision: current.revision,
        })
      }
      const refreshed = sessionOf(sessionId)
      return {
        ok: true, exclusive: true, leased: true, sessionId: row.id, revision: refreshed.revision,
        lease: { principal: refreshed.editor_principal, leaseUntil: refreshed.lease_until, revision: refreshed.revision },
      }
    })
  }
  function heartbeat(input = {}) {
    requireSchema()
    const sessionId = input.sessionId ?? input.session_id
    const principal = String(input.principal ?? input.actor ?? '').trim()
    if (!principal) throw new NamedApiError('validation_error', '需要 principal', 400)
    const ttl = ttlOf(input)
    return tx(() => {
      const row = sessionOf(sessionId)
      participantOf(row.id, principal)
      if (!row.exclusive_flag) return { ok: true, exclusive: false, renewed: false, lease: null, sessionId: row.id, revision: row.revision }
      const time = clock()
      if (row.editor_principal !== principal) {
        throw new NamedApiError('interview_editor_lease_not_holder', '只有当前编辑者可以续约', 409, {
          holder: row.editor_principal ?? null, leaseUntil: row.lease_until ?? 0,
        })
      }
      if (!(Number(row.lease_until ?? 0) > time)) {
        throw new NamedApiError('interview_editor_lease_expired', '编辑租约已到期，请重新取得或由他人接管', 409, { revision: row.revision })
      }
      const until = time + ttl
      const saved = db.prepare('UPDATE interview_sessions SET lease_until = ? WHERE id = ? AND editor_principal = ? AND lease_until > ?')
        .run(until, row.id, principal, time)
      if (saved.changes !== 1) throw new NamedApiError('interview_editor_lease_expired', '编辑租约已到期，请重新取得或由他人接管', 409)
      return {
        ok: true, exclusive: true, renewed: true, sessionId: row.id, revision: row.revision,
        lease: { principal, leaseUntil: until, revision: row.revision },
      }
    })
  }

  function checkout(input = {}) {
    requireSchema()
    const sessionId = input.sessionId ?? input.session_id
    const principal = String(input.principal ?? input.actor ?? '').trim()
    if (!principal) throw new NamedApiError('validation_error', '需要 principal', 400)
    return tx(() => {
      const row = sessionOf(sessionId)
      participantOf(row.id, principal)
      if (!row.exclusive_flag) return { ok: true, exclusive: false, released: false, sessionId: row.id, revision: row.revision }
      if (row.editor_principal === null || row.editor_principal === undefined) {
        return { ok: true, exclusive: true, released: false, sessionId: row.id, revision: row.revision }
      }
      if (row.editor_principal !== principal) {
        throw new NamedApiError('interview_editor_lease_not_holder', '只能释放自己的编辑租约，不能释放他人租约', 403, {
          holder: row.editor_principal, leaseUntil: row.lease_until,
        })
      }
      const saved = db.prepare('UPDATE interview_sessions SET editor_principal = NULL, lease_until = 0 WHERE id = ? AND editor_principal = ?')
        .run(row.id, principal)
      if (saved.changes !== 1) throw new NamedApiError('interview_editor_lease_conflict', '租约状态已变化，请刷新后重试', 409)
      return { ok: true, exclusive: true, released: true, sessionId: row.id, revision: row.revision }
    })
  }
  function saveAnswer(input = {}) {
    requireSchema()
    const sessionId = input.sessionId ?? input.session_id
    const principal = String(input.principal ?? input.actor ?? '').trim()
    if (!principal) throw new NamedApiError('validation_error', '需要 principal', 400)
    const expectedRevision = Number(input.expectedRevision ?? input.expected_revision)
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)
      throw new NamedApiError('validation_error', '保存须携带 expectedRevision 版本号', 400)
    const hasAnswers = input.answers && typeof input.answers === 'object' && !Array.isArray(input.answers)
    const hasPatch = input.patch && typeof input.patch === 'object' && !Array.isArray(input.patch)
    if (!hasAnswers && !hasPatch) throw new NamedApiError('validation_error', 'saveAnswer 需要 answers 或 patch 对象', 400)
    const ttl = ttlOf(input)
    return tx(() => {
      const row = sessionOf(sessionId)
      participantOf(row.id, principal)
      if (row.state !== 'active') throw new NamedApiError('interview_not_active', '问卷不在活动状态，不能保存', 409)
      if (Number(row.revision) !== expectedRevision) {
        throw new NamedApiError('interview_revision_conflict', '问卷版本冲突：旧窗口内容未覆盖，请刷新核对后再提交', 409, {
          current: row.revision, submitted: expectedRevision,
        })
      }
      const time = clock()
      if (row.exclusive_flag) {
        if (row.editor_principal !== principal || !(Number(row.lease_until ?? 0) > time)) {
          throw new NamedApiError('interview_editor_lease_required', '独占问卷须持有有效编辑租约才能保存；无租约、过期或他人持有均拒绝', 409, {
            holder: row.editor_principal ?? null, leaseUntil: Number(row.lease_until ?? 0), revision: row.revision,
          })
        }
      }
      const current = JSON.parse(row.answers_json || '{}') || {}
      const nextAnswers = hasAnswers ? { ...input.answers } : { ...current, ...input.patch }
      const history = Array.isArray(JSON.parse(row.answers_history_json || '[]')) ? JSON.parse(row.answers_history_json || '[]') : []
      const changedKeys = []
      for (const key of Object.keys(nextAnswers)) {
        if (JSON.stringify(current[key]) !== JSON.stringify(nextAnswers[key])) changedKeys.push(key)
      }
      for (const key of Object.keys(current)) {
        if (!Object.hasOwn(nextAnswers, key)) changedKeys.push(key)
      }
      if (!changedKeys.length) {
        return {
          ok: true, saved: true, changed: false, exclusive: Boolean(row.exclusive_flag), sessionId: row.id,
          revision: row.revision, answers: nextAnswers, lease: null,
        }
      }
      for (const key of changedKeys) {
        history.push({ id: key, by: principal, at: time, value: Object.hasOwn(nextAnswers, key) ? nextAnswers[key] : null })
      }
      const stamp = time
      const sqlBase = 'UPDATE interview_sessions SET answers_json = ?, answers_history_json = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?'
      const params = [JSON.stringify(nextAnswers), JSON.stringify(history), stamp, row.id, expectedRevision]
      let saved
      if (row.exclusive_flag) {
        saved = db.prepare(sqlBase + ' AND editor_principal = ? AND lease_until > ?').run(...params, principal, time)
      } else {
        saved = db.prepare(sqlBase).run(...params)
      }
      if (saved.changes !== 1) {
        const latest = sessionOf(sessionId)
        if (Number(latest.revision) !== expectedRevision) {
          throw new NamedApiError('interview_revision_conflict', '问卷版本冲突：旧窗口内容未覆盖，请刷新核对后再提交', 409, {
            current: latest.revision, submitted: expectedRevision,
          })
        }
        throw new NamedApiError('interview_editor_lease_required', '独占问卷须持有有效编辑租约才能保存', 409, {
          holder: latest.editor_principal ?? null, leaseUntil: Number(latest.lease_until ?? 0),
        })
      }
      const nextRevision = expectedRevision + 1
      let lease = null
      if (row.exclusive_flag) {
        const until = time + ttl
        db.prepare('UPDATE interview_sessions SET lease_until = ? WHERE id = ? AND editor_principal = ?').run(until, row.id, principal)
        lease = { principal, leaseUntil: until, revision: nextRevision }
      }
      return {
        ok: true, saved: true, changed: true, exclusive: Boolean(row.exclusive_flag), sessionId: row.id,
        revision: nextRevision, answers: nextAnswers, lease,
      }
    })
  }

  return { claimEditor, heartbeat, checkout, saveAnswer, leaseStatus, configureForm }
}


/* ── P13-W130（A0916/A1275/U0334/U0335/A1269）：问卷域薄补服务 ──
 * 来源义务登记见 plugins/dsh-engine/PROVENANCE.md 本包节（docassemble MIT
 * 1.10.18 行为参照；全部为独立 Node 实现，未复制第三方程序/素材）。
 * 四张表与 cases 既有 registry 同库：interview_kv（四作用域 KV，可加密）、
 * interview_jobs（BackgroundAction 状态机 only_running/ready/failed）、
 * interview_chat_messages（先存后投影、clientMessageId 幂等）、
 * interview_tts_cache（questionRevision 绑定音频）。
 * 身份/作用域一律服务端解析：actor=现认证 access.asActor；session=已鉴权会话；
 * device=本机安装级持久标识；global=固定 'plugin'；不收客户端 scopeId。 ── */

const INTERVIEW_KV_SCOPES = new Set(['user', 'session', 'device', 'global'])
const INTERVIEW_KV_KEYCHAIN_PREFIX = 'interviews.kv.'
const INTERVIEW_TTS_KEY_NAME = 'interviews.tts.voicerss.key'
const INTERVIEW_TTS_ENDPOINT = 'https://api.voicerss.org/'
const INTERVIEW_TTS_TIMEOUT_MS = 20_000
const INTERVIEW_DEBUG_BUILTINS = new Set(['facts', 'parties', 'declaration', 'financial'])

export function createInterviewSupplementService({ db, keychain, assertOutbound, fetchImpl, now = Date.now, ttsTimeoutMs = INTERVIEW_TTS_TIMEOUT_MS } = {}) {
  if (!db || typeof db.prepare !== 'function') throw new Error('createInterviewSupplementService 需要 db')
  const clock = () => Number(now())
  const isPlain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  const tx = (fn) => {
    if (db.isTransaction) return fn()
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  const hasTable = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
  db.exec(`
    CREATE TABLE IF NOT EXISTS interview_kv (
      scope TEXT NOT NULL,
      scope_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value_json TEXT,
      ciphertext BLOB,
      encrypted INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL,
      UNIQUE(scope, scope_id, key)
    );
    CREATE TABLE IF NOT EXISTS interview_jobs (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      action_id TEXT NOT NULL,
      params_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'only_running',
      result_json TEXT,
      expected_revision INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_interview_jobs_running ON interview_jobs(session_id, action_id, status);
    CREATE TABLE IF NOT EXISTS interview_chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      actor TEXT NOT NULL,
      role TEXT NOT NULL,
      body TEXT NOT NULL,
      client_message_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(session_id, client_message_id)
    );
    CREATE INDEX IF NOT EXISTS idx_interview_chat_session ON interview_chat_messages(session_id, created_at, id);
    CREATE TABLE IF NOT EXISTS interview_tts_cache (
      question_revision TEXT PRIMARY KEY,
      audio BLOB NOT NULL,
      voice TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS interview_install_identity (
      kind TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `)

  // ── 会话解析与授权（P02-W11 case_questionnaires / P14-W57 interview_sessions / P01-W52 leases）──
  const sessionInfo = (sessionId) => {
    if (!sessionId || typeof sessionId !== 'string') return null
    if (hasTable('case_questionnaires')) {
      const row = db.prepare('SELECT id, case_id, actor, definition, engine, revision FROM case_questionnaires WHERE id = ?').get(sessionId)
      if (row) {
        let owner = null
        try { owner = JSON.parse(row.actor || '[]') } catch { owner = null }
        return { kind: 'questionnaire', sessionId, caseId: row.case_id, revision: Number(row.revision) || 1, owner, definition: row.definition, engine: row.engine }
      }
    }
    if (hasTable('interview_sessions')) {
      const row = db.prepare('SELECT id, state, revision FROM interview_sessions WHERE id = ?').get(sessionId)
      if (row) return { kind: 'collaboration', sessionId, revision: Number(row.revision) || 1, state: row.state }
    }
    if (hasTable('interview_leases')) {
      const row = db.prepare('SELECT session_id, actor, revision FROM interview_leases WHERE session_id = ?').get(sessionId)
      if (row) return { kind: 'lease', sessionId, revision: Number(row.revision) || 1, owner: row.actor }
    }
    return null
  }

  const authorizeSession = (actor, rawSessionId) => {
    const sessionId = typeof rawSessionId === 'string' ? rawSessionId.trim() : ''
    if (!sessionId) throw new NamedApiError('validation_error', '需要 sessionId', 400)
    const info = sessionInfo(sessionId)
    if (!info) throw new NamedApiError('interview_forbidden', '问卷会话不存在或无权访问', 403)
    const principal = typeof actor?.principalId === 'string' ? actor.principalId : ''
    if (!principal) throw new NamedApiError('interview_authentication_required', '需要已认证身份', 401)
    if (info.kind === 'questionnaire') {
      const org = typeof actor?.organizationId === 'string' ? actor.organizationId : ''
      const owner = Array.isArray(info.owner) && info.owner.length >= 2 ? info.owner : null
      if (!owner || String(owner[0]) !== org || String(owner[1]) !== principal)
        throw new NamedApiError('interview_forbidden', '问卷会话不存在或无权访问', 403)
      return { ...info, role: 'owner', principal }
    }
    if (info.kind === 'collaboration') {
      const participant = db.prepare('SELECT principal, role FROM interview_participants WHERE session_id = ? AND left_at IS NULL AND (account = ? OR principal = ?)').get(sessionId, principal, principal)
      if (!participant) throw new NamedApiError('interview_forbidden', '问卷会话不存在或无权访问', 403)
      return { ...info, role: participant.role, principal: participant.principal, accountPrincipal: principal }
    }
    if (info.kind === 'lease') {
      if (String(info.owner ?? '') !== principal)
        throw new NamedApiError('interview_forbidden', '问卷会话不存在或无权访问', 403)
      return { ...info, role: 'owner', principal }
    }
    throw new NamedApiError('interview_forbidden', '问卷会话不存在或无权访问', 403)
  }

  // ── A0916：四作用域 KV（可加密，CAS）──
  const ensureDeviceId = () => tx(() => {
    const row = db.prepare("SELECT value FROM interview_install_identity WHERE kind = 'device'").get()
    if (row) return row.value
    const value = 'device:' + randomUUID()
    db.prepare("INSERT INTO interview_install_identity (kind, value, created_at) VALUES ('device', ?, ?)").run(value, clock())
    return value
  })

  const resolveScope = (actor, input, scope) => {
    if (typeof scope !== 'string' || !INTERVIEW_KV_SCOPES.has(scope))
      throw new NamedApiError('invalid_scope', 'scope 仅允许 user/session/device/global', 400)
    if (scope === 'global') return 'plugin'
    if (scope === 'device') return ensureDeviceId()
    if (scope === 'user') {
      const principal = typeof actor?.principalId === 'string' ? actor.principalId : ''
      if (!principal) throw new NamedApiError('interview_authentication_required', '需要已认证用户', 401)
      return principal
    }
    const access = authorizeSession(actor, input?.sessionId ?? input?.session)
    return access.sessionId
  }

  const kvKey = (value) => {
    if (typeof value !== 'string' || !value || value.length > 256)
      throw new NamedApiError('validation_error', 'key 须为非空文本（≤256）', 400)
    return value
  }
  const kvEncryptedKeyName = (scope, key) => {
    if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(key) || key.includes('..') || key.length > 100)
      throw new NamedApiError('validation_error', '加密项 key 仅支持字母数字与 ._-', 400)
    const name = INTERVIEW_KV_KEYCHAIN_PREFIX + scope + '.' + key
    if (name.length > 120) throw new NamedApiError('validation_error', '加密项 key 过长', 400)
    return name
  }
  const keychainGetQuiet = async (name) => {
    if (!keychain || typeof keychain.get !== 'function') return null
    try { return await keychain.get(name) } catch { return null }
  }
  const keychainSetStrict = async (name, value) => {
    if (!keychain || typeof keychain.set !== 'function') {
      throw new NamedApiError('interview_keychain_unavailable', '密钥链不可用：加密值未写入，原值保持不变', 503, { preserved: true })
    }
    try {
      await keychain.set(name, value)
    } catch (error) {
      throw new NamedApiError('interview_keychain_unavailable', '密钥链写入失败：加密值未写入，原值保持不变', 503, { preserved: true })
    }
  }
  const keyLocks = new Map()
  async function withKeyLock(name, task) {
    const previous = keyLocks.get(name) ?? Promise.resolve()
    let release
    const held = new Promise((resolve) => { release = resolve })
    const chained = previous.then(() => held)
    keyLocks.set(name, chained)
    await previous
    try {
      return await task()
    } finally {
      release()
      if (keyLocks.get(name) === chained) keyLocks.delete(name)
    }
  }

  async function kvSet(input = {}) {
    const scope = input.scope
    if (typeof scope !== 'string' || !INTERVIEW_KV_SCOPES.has(scope))
      throw new NamedApiError('invalid_scope', 'scope 仅允许 user/session/device/global', 400)
    const scopeId = resolveScope(input.actor, input, scope)
    const key = kvKey(input.key)
    if (!Object.hasOwn(input, 'value')) throw new NamedApiError('validation_error', 'value 必填', 400)
    const encrypt = input.encrypt === true || input.encrypt === 1 || input.encrypt === 'true'
    let plain
    try { plain = JSON.stringify(input.value) } catch { plain = undefined }
    if (plain === undefined) throw new NamedApiError('validation_error', 'value 须为可序列化 JSON 值', 400)
    if (plain.length > 1_000_000) throw new NamedApiError('validation_error', 'value 过大', 400)
    let expected = null
    if (input.expectedRevision !== undefined && input.expectedRevision !== null && input.expectedRevision !== '') {
      expected = Number(input.expectedRevision)
      if (!Number.isSafeInteger(expected) || expected < 0)
        throw new NamedApiError('validation_error', 'expectedRevision 须为非负整数', 400)
    }
    const keyName = encrypt ? kvEncryptedKeyName(scope, key) : null
    const apply = async () => {
      const existing = db.prepare('SELECT revision FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ?').get(scope, scopeId, key)
      if (existing) {
        if (expected === null || expected !== existing.revision)
          throw new NamedApiError('interview_kv_conflict', '版本冲突：expectedRevision 与当前版本不符', 409, { current: existing.revision })
      } else if (expected !== null && expected !== 0) {
        throw new NamedApiError('interview_kv_conflict', '版本冲突：键尚不存在，expectedRevision 应为 0', 409, { current: 0 })
      }
      let valueJson = null
      let ciphertext = null
      if (encrypt) {
        await keychainSetStrict(keyName, plain)
        ciphertext = Buffer.from(keyName, 'utf8')
      } else {
        valueJson = plain
      }
      const time = clock()
      return tx(() => {
        if (existing) {
          const result = db.prepare(`UPDATE interview_kv SET value_json = ?, ciphertext = ?, encrypted = ?, revision = revision + 1, updated_at = ?
            WHERE scope = ? AND scope_id = ? AND key = ? AND revision = ?`)
            .run(valueJson, ciphertext, encrypt ? 1 : 0, time, scope, scopeId, key, expected)
          if (result.changes !== 1) {
            const nowRow = db.prepare('SELECT revision FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ?').get(scope, scopeId, key)
            throw new NamedApiError('interview_kv_conflict', '版本冲突：并发写入已更新该键', 409, { current: nowRow?.revision ?? 0 })
          }
          return { scope, key, revision: expected + 1, encrypted: encrypt, updatedAt: time }
        }
        try {
          db.prepare(`INSERT INTO interview_kv (scope, scope_id, key, value_json, ciphertext, encrypted, revision, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 1, ?)`).run(scope, scopeId, key, valueJson, ciphertext, encrypt ? 1 : 0, time)
        } catch (error) {
          const nowRow = db.prepare('SELECT revision FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ?').get(scope, scopeId, key)
          if (nowRow) throw new NamedApiError('interview_kv_conflict', '版本冲突：并发写入已创建该键', 409, { current: nowRow.revision })
          throw error
        }
        return { scope, key, revision: 1, encrypted: encrypt, updatedAt: time }
      })
    }
    if (encrypt) return withKeyLock(scope + '|' + scopeId + '|' + key, apply)
    return apply()
  }

  async function kvGet(input = {}) {
    const scope = input.scope
    if (typeof scope !== 'string' || !INTERVIEW_KV_SCOPES.has(scope))
      throw new NamedApiError('invalid_scope', 'scope 仅允许 user/session/device/global', 400)
    const scopeId = resolveScope(input.actor, input, scope)
    const key = kvKey(input.key)
    const row = db.prepare('SELECT * FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ?').get(scope, scopeId, key)
    if (!row) return { scope, key, defined: false }
    let value
    if (row.encrypted) {
      const keyName = Buffer.from(row.ciphertext || []).toString('utf8')
      const raw = await keychainGetQuiet(keyName)
      if (raw === null || raw === undefined)
        throw new NamedApiError('interview_kv_keychain_unavailable', '加密值无法读取：密钥链不可用或密钥缺失（保原值，不降级为明文）', 503)
      try { value = JSON.parse(raw) } catch {
        throw new NamedApiError('interview_kv_corrupt', '加密值损坏或与密钥不匹配（保原值）', 500)
      }
    } else {
      try { value = row.value_json === null ? null : JSON.parse(row.value_json) } catch {
        throw new NamedApiError('interview_kv_corrupt', '存储值损坏', 500)
      }
    }
    return { scope, key, defined: true, value, revision: row.revision, encrypted: !!row.encrypted, updatedAt: row.updated_at }
  }

  async function kvDelete(input = {}) {
    const scope = input.scope
    if (typeof scope !== 'string' || !INTERVIEW_KV_SCOPES.has(scope))
      throw new NamedApiError('invalid_scope', 'scope 仅允许 user/session/device/global', 400)
    const scopeId = resolveScope(input.actor, input, scope)
    if (!Object.hasOwn(input, 'key') || input.key === undefined || input.key === null || input.key === '') {
      if (scope !== 'session') throw new NamedApiError('validation_error', '仅 session 支持整域清空', 400)
      const result = db.prepare("DELETE FROM interview_kv WHERE scope = 'session' AND scope_id = ?").run(scopeId)
      return { scope: 'session', cleared: Number(result.changes) }
    }
    const key = kvKey(input.key)
    const row = db.prepare('SELECT revision, encrypted, ciphertext FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ?').get(scope, scopeId, key)
    if (!row) return { scope, key, deleted: false }
    if (input.expectedRevision !== undefined && input.expectedRevision !== null && input.expectedRevision !== '') {
      const expected = Number(input.expectedRevision)
      if (!Number.isSafeInteger(expected) || expected !== row.revision)
        throw new NamedApiError('interview_kv_conflict', '版本冲突：expectedRevision 与当前版本不符', 409, { current: row.revision })
    }
    const removed = db.prepare('DELETE FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ? AND revision = ?').run(scope, scopeId, key, row.revision)
    if (removed.changes === 1 && row.encrypted && keychain && typeof keychain.delete === 'function') {
      try { await keychain.delete(Buffer.from(row.ciphertext || []).toString('utf8')) } catch { /* 密钥清理失败不回滚已删值 */ }
    }
    return { scope, key, deleted: removed.changes === 1 }
  }

  async function kvKeys(input = {}) {
    const scope = input.scope
    if (typeof scope !== 'string' || !INTERVIEW_KV_SCOPES.has(scope))
      throw new NamedApiError('invalid_scope', 'scope 仅允许 user/session/device/global', 400)
    const scopeId = resolveScope(input.actor, input, scope)
    const rows = db.prepare('SELECT key FROM interview_kv WHERE scope = ? AND scope_id = ? ORDER BY key ASC').all(scope, scopeId)
    return { scope, keys: rows.map((row) => row.key), count: rows.length }
  }

  async function kvDefined(input = {}) {
    const scope = input.scope
    if (typeof scope !== 'string' || !INTERVIEW_KV_SCOPES.has(scope))
      throw new NamedApiError('invalid_scope', 'scope 仅允许 user/session/device/global', 400)
    const scopeId = resolveScope(input.actor, input, scope)
    const key = kvKey(input.key)
    const row = db.prepare('SELECT 1 AS ok FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ?').get(scope, scopeId, key)
    return { scope, key, defined: Boolean(row) }
  }

  // ── A1275：会话级后台动作（BackgroundAction 语义：only_running/ready/failed/waitscreen）──
  const actions = new Map()
  function registerAction(actionId, fn) {
    if (typeof actionId !== 'string' || !actionId.trim() || actionId.length > 120)
      throw new NamedApiError('validation_error', 'actionId 须为非空文本', 400)
    if (fn === null || fn === undefined) {
      actions.delete(actionId)
      return { actionId, registered: false }
    }
    if (typeof fn !== 'function') throw new NamedApiError('validation_error', 'action 处理器须为函数', 400)
    actions.set(actionId, fn)
    return { actionId, registered: true }
  }
  registerAction('interview.notify-prepare', (params, meta) => {
    if (!isPlain(params)) throw new TypeError('params 须为对象')
    const note = typeof params.note === 'string' ? params.note.trim().slice(0, 200) : ''
    return { ready: true, result: {
      action: 'interview.notify-prepare', sessionId: meta.sessionId, revision: meta.revision, prepared: true,
      notice: note ? '准备通知：' + note + '（合成动作，不对外发送）' : '准备通知（合成动作，不对外发送）',
    } }
  })
  registerAction('interview.export-draft', (params, meta) => {
    if (!isPlain(params)) throw new TypeError('params 须为对象')
    const fields = isPlain(params.fields) ? params.fields : {}
    const keys = Object.keys(fields).slice(0, 100)
    const lines = keys.map((key) => String(key).slice(0, 120) + '：' + (fields[key] == null ? '' : (typeof fields[key] === 'object' ? JSON.stringify(fields[key]) : String(fields[key]))))
    return { ready: true, result: {
      action: 'interview.export-draft', sessionId: meta.sessionId, revision: meta.revision,
      title: typeof params.title === 'string' ? params.title.slice(0, 200) : '问卷草稿',
      lines, text: lines.join('\n'), count: keys.length,
    } }
  })
  registerAction('interview.validate-answers', (params, meta) => {
    if (!isPlain(params)) throw new TypeError('params 须为对象')
    const answers = isPlain(params.answers) ? params.answers : {}
    const keys = Object.keys(answers)
    const invalid = keys.filter((key) => !key || key.length > 200 || typeof answers[key] === 'function' || typeof answers[key] === 'symbol')
    if (invalid.length) throw new Error('答案键无效：' + invalid.slice(0, 5).join('、'))
    return { ready: true, result: {
      action: 'interview.validate-answers', sessionId: meta.sessionId, revision: meta.revision,
      valid: true, count: keys.length, keys: keys.slice(0, 100),
    } }
  })
  const finishJob = (id, status, resultJson) => {
    try {
      tx(() => {
        db.prepare("UPDATE interview_jobs SET status = ?, result_json = ?, updated_at = ? WHERE id = ? AND status = 'only_running'")
          .run(status, resultJson, clock(), id)
      })
    } catch { /* 服务关闭后不再回填 */ }
  }
  function shutdown() {
    try {
      db.prepare("UPDATE interview_jobs SET status = 'failed', result_json = ?, updated_at = ? WHERE status = 'only_running'")
        .run(JSON.stringify({ error: '应用退出，动作未完成' }), clock())
    } catch { /* 数据库已关闭 */ }
  }
  async function actionStart(input = {}) {
    const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
    if (!sessionId) throw new NamedApiError('validation_error', '需要 sessionId', 400)
    const actionId = typeof input.actionId === 'string' ? input.actionId : ''
    if (!actionId.trim()) throw new NamedApiError('validation_error', '需要 actionId', 400)
    const fn = actions.get(actionId)
    if (typeof fn !== 'function') throw new NamedApiError('interview_action_unregistered', '未登记动作', 400)
    const access = authorizeSession(input.actor, sessionId)
    const params = input.params === undefined || input.params === null ? {} : input.params
    if (!isPlain(params)) throw new NamedApiError('validation_error', 'params 须为对象', 400)
    const currentRevision = access.revision
    if (input.expectedRevision !== undefined && input.expectedRevision !== null && input.expectedRevision !== '') {
      const expected = Number(input.expectedRevision)
      if (!Number.isSafeInteger(expected) || expected !== currentRevision)
        throw new NamedApiError('interview_revision_conflict', '问卷版本已变化，请刷新后重试', 409, { current: currentRevision, submitted: expected })
    }
    const running = db.prepare("SELECT id FROM interview_jobs WHERE session_id = ? AND action_id = ? AND status = 'only_running' LIMIT 1").get(sessionId, actionId)
    if (running) throw new NamedApiError('interview_action_running', '同一会话已有相同后台动作在运行', 409, { jobId: running.id })
    const id = randomUUID()
    const time = clock()
    tx(() => {
      db.prepare(`INSERT INTO interview_jobs (id, session_id, action_id, params_json, status, result_json, expected_revision, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'only_running', NULL, ?, ?, ?)`)
        .run(id, sessionId, actionId, JSON.stringify(params), currentRevision, time, time)
    })
    setImmediate(() => {
      let settled
      try {
        settled = Promise.resolve(fn(params, { sessionId, revision: currentRevision, actor: input.actor?.principalId ?? '' }))
      } catch (error) {
        settled = Promise.reject(error)
      }
      settled.then((outcome) => {
        if (isPlain(outcome) && outcome.ready === true && Object.hasOwn(outcome, 'result')) {
          finishJob(id, 'ready', JSON.stringify(outcome.result ?? null))
        } else {
          finishJob(id, 'ready', JSON.stringify(outcome ?? null))
        }
      }, (error) => {
        finishJob(id, 'failed', JSON.stringify({ error: String(error?.message ?? error ?? '动作失败').slice(0, 500) }))
      })
    })
    return {
      id, sessionId, actionId, status: 'only_running', waitscreen: true, expectedRevision: currentRevision,
      sessionRevision: currentRevision, stale: false, createdAt: time, updatedAt: time,
    }
  }
  async function actionGet(input = {}) {
    const id = typeof input.id === 'string' ? input.id.trim() : ''
    if (!id) throw new NamedApiError('validation_error', '需要动作 id', 400)
    const row = db.prepare('SELECT * FROM interview_jobs WHERE id = ?').get(id)
    if (!row) throw new NamedApiError('not_found', '后台动作不存在', 404)
    const access = authorizeSession(input.actor, row.session_id)
    let parsed = null
    if (row.result_json !== null && row.result_json !== undefined) {
      try { parsed = JSON.parse(row.result_json) } catch { parsed = null }
    }
    let error
    if (row.status === 'failed') error = typeof parsed?.error === 'string' ? parsed.error : '动作失败'
    const currentRevision = access.revision
    return {
      id: row.id, sessionId: row.session_id, actionId: row.action_id, status: row.status,
      waitscreen: row.status === 'only_running',
      ...(row.status === 'ready' ? { result: parsed ?? null } : {}),
      ...(row.status === 'failed' ? { error } : {}),
      expectedRevision: row.expected_revision, sessionRevision: currentRevision,
      stale: currentRevision !== row.expected_revision,
      createdAt: row.created_at, updatedAt: row.updated_at,
    }
  }

  // ── U0334：协作消息（先 INSERT 成功再返回；短轮询按 created_at+':'+id 游标）──
  const chatDto = (row) => ({
    id: row.id, sessionId: row.session_id, actor: row.actor, role: row.role, body: row.body,
    clientMessageId: row.client_message_id, createdAt: row.created_at,
  })
  async function chatPost(input = {}) {
    const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
    if (!sessionId) throw new NamedApiError('validation_error', '需要 sessionId', 400)
    const access = authorizeSession(input.actor, sessionId)
    if (input.role !== undefined && input.role !== null && input.role !== '' && input.role !== access.role)
      throw new NamedApiError('interview_role_mismatch', '角色与服务器会话角色不符', 403)
    if (access.role === 'observer')
      throw new NamedApiError('interview_observer_readonly', '只读观察者不能发送消息', 403)
    const clientMessageId = typeof input.clientMessageId === 'string' ? input.clientMessageId.trim() : ''
    if (!clientMessageId || clientMessageId.length > 128)
      throw new NamedApiError('validation_error', 'clientMessageId 须为非空文本（≤128）', 400)
    const body = typeof input.body === 'string' ? input.body : ''
    if (!body.trim() || body.length > 10000)
      throw new NamedApiError('validation_error', '消息内容须非空且不超过 10000 字', 400)
    const actorId = typeof input.actor?.principalId === 'string' ? input.actor.principalId : ''
    if (!actorId) throw new NamedApiError('interview_authentication_required', '需要已认证身份', 401)
    const time = clock()
    const outcome = tx(() => {
      const existing = db.prepare('SELECT * FROM interview_chat_messages WHERE session_id = ? AND client_message_id = ?').get(sessionId, clientMessageId)
      if (existing) return { row: existing, deduplicated: true }
      const id = randomUUID()
      try {
        db.prepare(`INSERT INTO interview_chat_messages (id, session_id, actor, role, body, client_message_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, sessionId, actorId, access.role, body, clientMessageId, time)
      } catch (error) {
        const again = db.prepare('SELECT * FROM interview_chat_messages WHERE session_id = ? AND client_message_id = ?').get(sessionId, clientMessageId)
        if (again) return { row: again, deduplicated: true }
        throw error
      }
      return { row: db.prepare('SELECT * FROM interview_chat_messages WHERE id = ?').get(id), deduplicated: false }
    })
    return { ...chatDto(outcome.row), created: !outcome.deduplicated, deduplicated: outcome.deduplicated }
  }
  async function chatList(input = {}) {
    const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
    if (!sessionId) throw new NamedApiError('validation_error', '需要 sessionId', 400)
    const access = authorizeSession(input.actor, sessionId)
    const after = typeof input.after === 'string' && input.after !== '' ? input.after : ''
    let rows
    if (after) {
      const sep = after.indexOf(':')
      const at = Number(after.slice(0, sep))
      const id = after.slice(sep + 1)
      if (sep <= 0 || !Number.isSafeInteger(at) || at < 0 || !id)
        throw new NamedApiError('validation_error', 'after 游标无效', 400)
      rows = db.prepare('SELECT * FROM interview_chat_messages WHERE session_id = ? AND (created_at > ? OR (created_at = ? AND id > ?)) ORDER BY created_at ASC, id ASC LIMIT 100')
        .all(sessionId, at, at, id)
    } else {
      rows = db.prepare('SELECT * FROM interview_chat_messages WHERE session_id = ? ORDER BY created_at ASC, id ASC LIMIT 100').all(sessionId)
    }
    const last = rows.at(-1)
    return {
      sessionId, role: access.role, items: rows.map(chatDto),
      after: last ? `${last.created_at}:${last.id}` : after, hasMore: rows.length === 100,
    }
  }

  // ── U0335：显式朗读（题版本缓存；无凭据 available:false；出站闸 + 可中止）──
  async function speakQuestion(input = {}) {
    const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
    if (!sessionId) throw new NamedApiError('validation_error', '需要 sessionId', 400)
    authorizeSession(input.actor, sessionId)
    const questionRevision = input.questionRevision === undefined || input.questionRevision === null ? '' : String(input.questionRevision).trim()
    if (!questionRevision || questionRevision.length > 200)
      throw new NamedApiError('validation_error', 'questionRevision 须为非空文本', 400)
    const phrase = typeof input.phrase === 'string' ? input.phrase.trim() : ''
    if (!phrase || phrase.length > 5000)
      throw new NamedApiError('validation_error', 'phrase 须为非空文本（≤5000）', 400)
    const language = input.language === undefined || input.language === null || input.language === '' ? 'zh-cn' : String(input.language)
    if (!/^[A-Za-z]{2,3}(-[A-Za-z]{2,4})?$/.test(language))
      throw new NamedApiError('validation_error', 'language 无效', 400)
    const voice = input.voice === undefined || input.voice === null ? '' : String(input.voice)
    if (voice.length > 40 || (voice && !/^[A-Za-z0-9_-]+$/.test(voice)))
      throw new NamedApiError('validation_error', 'voice 无效', 400)
    const cacheKey = sessionId + ':' + questionRevision
    const cached = db.prepare('SELECT audio, voice FROM interview_tts_cache WHERE question_revision = ?').get(cacheKey)
    if (cached) {
      return {
        available: true, cached: true, questionRevision, contentType: 'audio/mpeg', voice: cached.voice,
        audioBase64: Buffer.from(cached.audio).toString('base64'),
      }
    }
    const credential = await keychainGetQuiet(INTERVIEW_TTS_KEY_NAME)
    if (!credential) return { available: false, cached: false, questionRevision, reason: '未配置朗读服务' }
    try {
      if (typeof assertOutbound !== 'function') throw new Error('outbound_policy_unavailable')
      assertOutbound('api.voicerss.org')
    } catch {
      throw new NamedApiError('interview_tts_outbound_denied', '朗读服务出站许可未批准', 403)
    }
    const body = new URLSearchParams({ key: credential, src: phrase, hl: language, v: voice, f: 'mp3,16khz' })
    const timeout = AbortSignal.timeout(ttsTimeoutMs)
    const combined = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout
    const doFetch = fetchImpl || globalThis.fetch
    let response
    try {
      response = await doFetch(INTERVIEW_TTS_ENDPOINT, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: combined,
      })
    } catch (error) {
      if (input.signal?.aborted) throw new NamedApiError('interview_tts_cancelled', '朗读请求已取消', 499)
      throw new NamedApiError('interview_tts_failed', timeout.aborted ? '朗读服务请求超时' : '朗读服务请求失败', 504)
    }
    if (response.status !== 200) throw new NamedApiError('interview_tts_failed', '朗读服务返回错误状态 ' + response.status, 502)
    let audio
    try {
      const buffer = Buffer.from(await response.arrayBuffer())
      if (input.signal?.aborted) throw new NamedApiError('interview_tts_cancelled', '朗读请求已取消', 499)
      const contentType = typeof response.headers?.get === 'function' ? String(response.headers.get('content-type') || '') : ''
      if (buffer.length === 0 || /^ERROR/i.test(buffer.subarray(0, 16).toString('utf8')) || /text\/plain/i.test(contentType) || /text\/html/i.test(contentType))
        throw new NamedApiError('interview_tts_failed', '朗读服务返回错误内容', 502)
      audio = buffer
    } catch (error) {
      if (error instanceof NamedApiError) throw error
      if (input.signal?.aborted) throw new NamedApiError('interview_tts_cancelled', '朗读请求已取消', 499)
      throw new NamedApiError('interview_tts_failed', '朗读音频读取失败', 502)
    }
    const time = clock()
    try {
      db.prepare('INSERT INTO interview_tts_cache (question_revision, audio, voice, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(question_revision) DO NOTHING')
        .run(cacheKey, audio, voice, time)
    } catch {
      throw new NamedApiError('interview_tts_cache_failed', '朗读缓存写入失败', 500)
    }
    return { available: true, cached: false, questionRevision, contentType: 'audio/mpeg', voice, audioBase64: audio.toString('base64') }
  }

  // ── A1269/U0330：运行详情（只读会话快照 → JSONL debug 桥；不改 revision、零对外动作）──
  const interviewPython = () => {
    const root = process.env.JUSCITE_INTERVIEW_RUNTIME || ''
    if (root) {
      for (const rel of ['python.exe', 'bin/python3']) {
        const candidate = join(root, ...rel.split('/'))
        if (existsSync(candidate)) return candidate
      }
    }
    const office = process.env.JUSCITE_OFFICE_PYTHON
    if (office) {
      try {
        const candidate = join(dirname(dirname(dirname(office))), 'interview-runtime', 'python.exe')
        if (existsSync(candidate)) return candidate
      } catch { /* 忽略解析失败 */ }
    }
    return ''
  }
  const runDebugBridge = (payload, signal) => new Promise((resolve, reject) => {
    const python = interviewPython()
    if (!python) { reject(new NamedApiError('interview_debug_unavailable', '问卷运行时不可用', 503)); return }
    const child = spawn(python, ['-I', '-B', '-X', 'utf8', workerPath, '--debug-bridge'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let done = false
    const finish = (fn, value) => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', onAbort)
      fn(value)
    }
    const onAbort = () => {
      try { child.kill() } catch { /* 已退出 */ }
      finish(reject, new NamedApiError('cancelled', '运行详情查询已取消', 409))
    }
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* 已退出 */ }
      finish(reject, new NamedApiError('interview_debug_timeout', '运行详情查询超时', 504))
    }, 20_000)
    if (signal) {
      if (signal.aborted) { onAbort(); return }
      signal.addEventListener?.('abort', onAbort, { once: true })
    }
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', () => finish(reject, new NamedApiError('interview_debug_unavailable', '问卷作业环境无法启动', 503)))
    child.on('close', () => {
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean)
      let reply
      try { reply = JSON.parse(lines.at(-1) || '') } catch {
        finish(reject, new NamedApiError('interview_debug_failed', '运行详情作业无有效输出', 502)); return
      }
      if (!reply || reply.ok !== true) {
        const detail = reply?.error && typeof reply.error === 'object' ? reply.error : { message: String(reply?.error || '运行详情失败') }
        finish(reject, new NamedApiError('interview_debug_failed', String(detail.message || '运行详情失败'), 400, detail.source ? { source: detail.source } : undefined))
        return
      }
      finish(resolve, reply.result)
    })
    child.stdin.on('error', () => { /* EPIPE 以 close 收尾 */ })
    child.stdin.end(JSON.stringify({ id: 'debug-' + randomUUID(), op: 'debug_variables', payload }) + '\n')
  })

  async function debugVariables(input = {}) {
    const rawSession = input.sessionId ?? input.session
    const sessionId = typeof rawSession === 'string' ? rawSession.trim() : ''
    if (!sessionId) throw new NamedApiError('validation_error', '需要 sessionId', 400)
    const access = authorizeSession(input.actor, sessionId)
    let revision = access.revision
    if (input.revision !== undefined && input.revision !== null && input.revision !== '') {
      revision = Number(input.revision)
      if (!Number.isSafeInteger(revision) || revision < 1)
        throw new NamedApiError('validation_error', 'revision 须为正整数', 400)
    }
    if (!hasTable('case_question_revisions')) throw new NamedApiError('interview_debug_unavailable', '该会话不支持运行详情', 400)
    const snapshotRow = db.prepare('SELECT definition, snapshot FROM case_question_revisions WHERE session = ? AND revision = ?').get(sessionId, revision)
    if (!snapshotRow) throw new NamedApiError('not_found', `该会话不存在版本 ${revision} 的快照`, 404)
    let snapshot, def
    try {
      snapshot = JSON.parse(snapshotRow.snapshot || '{}')
      def = JSON.parse(snapshotRow.definition || '{}')
    } catch {
      throw new NamedApiError('interview_debug_failed', '会话快照不可读', 500)
    }
    const answers = isPlain(snapshot?.answers) ? snapshot.answers : {}
    let definitionPayload
    if (typeof def?.yaml === 'string' && def.yaml.length <= 200_000) {
      definitionPayload = { yaml: def.yaml, file: typeof def.id === 'string' ? def.id + '.yml' : 'questionnaire-snapshot.yml' }
    } else if (typeof def?.id === 'string' && INTERVIEW_DEBUG_BUILTINS.has(def.id)) {
      definitionPayload = { name: def.id }
    } else if (typeof access.definition === 'string' && INTERVIEW_DEBUG_BUILTINS.has(access.definition)) {
      definitionPayload = { name: access.definition }
    } else {
      throw new NamedApiError('interview_debug_unavailable', '该问卷定义不支持运行详情（仅受控 docassemble 快照）', 400)
    }
    const includeInternal = input.includeInternal === true || input.includeInternal === 'true' || input.includeInternal === '1'
    const path = typeof input.path === 'string' && input.path !== '' ? input.path : undefined
    const payload = { session: sessionId, include_internal: includeInternal, ...(path ? { path } : {}), definition: definitionPayload, answers }
    const result = await runDebugBridge(payload, input.signal)
    return { session: sessionId, revision, ...result }
  }

  return {
    registerAction, shutdown,
    kvSet, kvGet, kvDelete, kvKeys, kvDefined,
    actionStart, actionGet,
    chatPost, chatList,
    speakQuestion, debugVariables,
  }
}


/* ── P11-W56（A0454）问卷题目朗读面：独立 mountInterviewTts（题目制，与 P13-W130
 * 的 phrase 制 speakQuestion 并存、互不覆盖）。来源义务：docassemble tts/views.py
 * 的「按文本+语言缓存音频」流程参照登记 plugins/dsh-engine/PROVENANCE.md 本包节；
 * 合成走现 VoiceRSS 协议（密钥沿本包 keychain 名 'tts.voicerss.key'），OGG 由随包
 * FFmpeg 转。行为合同（施工单第三节 A0454）：
 *  - POST /api/juscite-cases/interviews/speak {sessionId, questionId, lang, voice, revision}：
 *    题干取自已保存题目（该 revision 的 definition 字段 label）；答案值一律不混入
 *    题干（敏感答案默认不混入＝从不混入，语音只读题干）；
 *  - 缓存键绑定问卷会话 grant（sessionId 进键），换会话读不到他会话缓存；
 *  - 未配置密钥报 provider_unavailable 且零外发；首次启用返回外发说明文案；
 *  - 核 content-type 与解码（错误串/≤100 字节不冒音频）才写缓存；
 *  - format='ogg' 经随包 FFmpeg 转（非零退出/缺 ffmpeg 具名失败，不冒成功）。 ── */

const SPEAK_TTS_KEY_NAME = 'tts.voicerss.key'
const SPEAK_TTS_ENDPOINT = 'https://api.voicerss.org/'
const SPEAK_TTS_TIMEOUT_MS = 20_000
const SPEAK_TTS_OUTBOUND_NOTICE = '启用朗读后，题目题干文本（不含答案）会发送到第三方语音合成服务 api.voicerss.org（VoiceRSS）以生成音频。'
const SPEAK_MIN_AUDIO_BYTES = 100

export function mountInterviewTts(ctx, { cases, keychain, ffmpegPath, apiRoute, json, access }) {
  const cacheKeyOf = (sessionId, revision, questionId, lang, voice, format) =>
    ['speak', sessionId, revision, questionId, lang, voice || 'default', format].join(':')

  /** 问卷会话 grant 校验：case_questionnaires owner（[org, principal]）、
   *  interview_sessions 在册参与人（P14-W57 协作问卷）或 interview_leases owner
   *  与当前 actor 一致；不认识会话 → 403（不跨 grant 读题干与音频）。 */
  const authorizeSessionOwner = (actor, sessionId) => {
    if (!sessionId || typeof sessionId !== 'string') throw new NamedApiError('validation_error', '需要 sessionId', 400)
    const principal = typeof actor?.principalId === 'string' ? actor.principalId : ''
    if (!principal) throw new NamedApiError('interview_authentication_required', '需要已认证身份', 401)
    const questionnaire = cases.db.prepare('SELECT id, case_id, actor, definition, engine, revision FROM case_questionnaires WHERE id = ?').get(sessionId)
    if (questionnaire) {
      let owner = null
      try { owner = JSON.parse(questionnaire.actor || '[]') } catch { owner = null }
      const org = typeof actor?.organizationId === 'string' ? actor.organizationId : ''
      if (!Array.isArray(owner) || owner.length < 2 || String(owner[0]) !== org || String(owner[1]) !== principal)
        throw new NamedApiError('interview_forbidden', '问卷会话不存在或无权访问', 403)
      return { sessionId, kind: 'questionnaire', revision: Number(questionnaire.revision) || 1 }
    }
    const collaboration = cases.db.prepare('SELECT id, revision FROM interview_sessions WHERE id = ?').get(sessionId)
    if (collaboration) {
      const participant = cases.db.prepare('SELECT principal, role, account FROM interview_participants WHERE session_id = ? AND left_at IS NULL AND (principal = ? OR account = ?)').get(sessionId, principal, principal)
      if (!participant) throw new NamedApiError('interview_forbidden', '问卷会话不存在或无权访问', 403)
      return { sessionId, kind: 'collaboration', revision: Number(collaboration.revision) || 1, role: participant.role }
    }
    const lease = cases.db.prepare('SELECT session_id, actor, revision FROM interview_leases WHERE session_id = ?').get(sessionId)
    if (lease && String(lease.actor ?? '') === principal) return { sessionId, kind: 'lease', revision: Number(lease.revision) || 1 }
    throw new NamedApiError('interview_forbidden', '问卷会话不存在或无权访问', 403)
  }

  /** 题干真源：已保存题目定义的字段 label（questionnaire=该 revision 的
   *  case_question_revisions；collaboration=interview_forms 定义+补充题，可见性按
   *  interview-collaboration readable 同源规则）。answers 永不进入朗读文本。 */
  const questionStem = (session, questionId) => {
    const { sessionId, kind, revision, role } = session
    const byLabel = item => typeof item?.label === 'string' ? item.label.trim() : ''
    if (kind === 'questionnaire') {
      const row = revision
        ? cases.db.prepare('SELECT definition FROM case_question_revisions WHERE session = ? AND revision = ?').get(sessionId, revision)
        : cases.db.prepare('SELECT definition FROM case_question_revisions WHERE session = ? ORDER BY revision DESC LIMIT 1').get(sessionId)
      if (!row) throw new NamedApiError('interview_revision_missing', '该问卷版本不存在，未伪造题目文本', 404)
      let def = null
      try { def = JSON.parse(row.definition) } catch { def = null }
      const field = def?.fields?.find(item => item?.key === questionId)
      if (!field || !byLabel(field))
        throw new NamedApiError('interview_question_unsupported', '该题目不支持朗读（未找到可读题干）', 400)
      return { text: byLabel(field), engine: String(def.engine ?? ''), revision: row.revision }
    }
    if (kind === 'collaboration') {
      const formRow = cases.db.prepare('SELECT definition_json FROM interview_forms WHERE id = (SELECT form_id FROM interview_sessions WHERE id = ?)').get(sessionId)
      if (!formRow) throw new NamedApiError('interview_revision_missing', '问卷定义不存在，未伪造题目文本', 404)
      let questions = []
      try { questions = JSON.parse(formRow.definition_json) } catch { questions = [] }
      for (const row of cases.db.prepare('SELECT question FROM interview_supplements WHERE session_id = ? ORDER BY rowid').all(sessionId)) {
        try { questions = questions.concat(JSON.parse(row.question)) } catch { /* 损坏补充题不阻塞其余题 */ }
      }
      const question = questions.find(item => item?.id === questionId)
      const isOwner = role === 'owner', lawyer = role === 'owner' || role === 'lawyer'
      const readable = isOwner || (question && !question.hidden && !question.sensitive && !question.role && !question.principal)
        || (!isOwner && role !== 'observer' && question && (question.role ? question.role === role : lawyer))
      if (!question || !byLabel(question) || !readable)
        throw new NamedApiError('interview_question_unsupported', '该题目不支持朗读（不存在、无题干或对本身份不可见）', 400)
      return { text: byLabel(question), engine: 'collaboration', revision }
    }
    throw new NamedApiError('interview_question_unsupported', '该会话类型没有可读题干，不支持朗读', 400)
  }

  const convertToOgg = (mp3, signal) => new Promise((resolve, reject) => {
    if (!ffmpegPath || !existsSync(ffmpegPath)) {
      reject(new NamedApiError('interview_tts_ffmpeg_unavailable', 'OGG 转换需要随包 FFmpeg，当前不可用（未冒充音频）', 503)); return
    }
    let dir
    try { dir = mkdtempSync(join(tmpdir(), 'juscite-speak-')) } catch (error) {
      reject(new NamedApiError('interview_tts_ffmpeg_failed', 'OGG 转换临时目录创建失败：' + error.message, 500)); return
    }
    const input = join(dir, 'in.mp3'), output = join(dir, 'out.ogg')
    let settled = false
    const finish = (fn, value) => { if (settled) return; settled = true; try { rmSync(dir, { recursive: true, force: true }) } catch { /* 清理幂等 */ } fn(value) }
    try { writeFileSync(input, mp3, { mode: 0o600 }) } catch (error) { finish(reject, new NamedApiError('interview_tts_ffmpeg_failed', 'OGG 转换输入写入失败：' + error.message, 500)); return }
    const child = spawn(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-i', input, '-vn', '-c:a', 'libvorbis', output],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', chunk => { stderr += chunk })
    const timer = setTimeout(() => { try { child.kill() } catch { /* 已退出 */ } }, 60_000)
    const onAbort = () => { try { child.kill() } catch { /* 已退出 */ } }
    signal?.addEventListener?.('abort', onAbort, { once: true })
    child.on('error', error => { clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); finish(reject, new NamedApiError('interview_tts_ffmpeg_failed', 'OGG 转换启动失败：' + error.message, 503)) })
    child.on('close', code => {
      clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort)
      if (signal?.aborted) { finish(reject, new NamedApiError('interview_tts_cancelled', '朗读请求已取消', 499)); return }
      if (code !== 0) { finish(reject, new NamedApiError('interview_tts_ffmpeg_failed', 'FFmpeg 转换失败（退出码 ' + code + '）' + (stderr.trim() ? '：' + stderr.trim().slice(0, 300) : ''), 502)); return }
      try { finish(resolve, readFileSync(output)) } catch (error) { finish(reject, new NamedApiError('interview_tts_ffmpeg_failed', 'OGG 输出读取失败：' + error.message, 500)) }
    })
  })

  /** 显式启用/换钥面：首次启用返回外发说明文案（A0454），key 只入 keychain。 */
  const configure = async input => {
    if (!keychain || typeof keychain.set !== 'function')
      throw new NamedApiError('keychain_unavailable', '系统密钥链不可用，朗读凭据未保存', 503)
    const value = typeof input?.key === 'string' ? input.key.trim() : ''
    if (!value || value.length > 200) throw new NamedApiError('validation_error', '需要有效的 VoiceRSS key', 400)
    const existing = await Promise.resolve(keychain.get(SPEAK_TTS_KEY_NAME)).catch(() => null)
    await Promise.resolve(keychain.set(SPEAK_TTS_KEY_NAME, value)).catch(() => {
      throw new NamedApiError('keychain_unavailable', '密钥链写入失败，朗读凭据未保存', 503)
    })
    return { configured: true, firstEnabled: !existing, outboundNotice: SPEAK_TTS_OUTBOUND_NOTICE }
  }

  const speak = async (request, input) => {
    const actor = await access.asActor(request.signal, actor => actor)
    const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
    const session = authorizeSessionOwner(actor, sessionId)
    const questionId = typeof input.questionId === 'string' ? input.questionId.trim() : ''
    if (!questionId || questionId.length > 200) throw new NamedApiError('validation_error', 'questionId 须为非空文本', 400)
    const format = input.format === undefined || input.format === '' ? 'mp3' : String(input.format)
    if (!['mp3', 'ogg'].includes(format)) throw new NamedApiError('validation_error', 'format 仅支持 mp3 或 ogg', 400)
    const language = input.lang === undefined || input.lang === null || input.lang === '' ? 'zh-cn' : String(input.lang)
    if (!/^[A-Za-z]{2,3}(-[A-Za-z]{2,4})?$/.test(language)) throw new NamedApiError('validation_error', 'lang 无效', 400)
    const voice = input.voice === undefined || input.voice === null ? '' : String(input.voice)
    if (voice.length > 40 || (voice && !/^[A-Za-z0-9_-]+$/.test(voice))) throw new NamedApiError('validation_error', 'voice 无效', 400)
    const requestedRevision = input.revision === undefined || input.revision === null || input.revision === '' ? session.revision : Number(input.revision)
    if (!Number.isSafeInteger(requestedRevision) || requestedRevision < 1) throw new NamedApiError('validation_error', 'revision 须为正整数', 400)
    const stem = questionStem(session, questionId)
    const cacheKey = cacheKeyOf(sessionId, requestedRevision, questionId, language, voice, format)
    const cached = cases.db.prepare('SELECT audio, voice FROM interview_tts_cache WHERE question_revision = ?').get(cacheKey)
    if (cached) {
      return { available: true, cached: true, sessionId, questionId, revision: requestedRevision, format, contentType: format === 'ogg' ? 'audio/ogg' : 'audio/mpeg', voice: cached.voice, audioBase64: Buffer.from(cached.audio).toString('base64'), disclosure: SPEAK_TTS_OUTBOUND_NOTICE }
    }
    const credential = await Promise.resolve(keychain?.get?.(SPEAK_TTS_KEY_NAME)).catch(() => null)
    if (!credential) throw new NamedApiError('provider_unavailable', '未配置朗读服务（VoiceRSS key），本次零请求；可在朗读设置里启用并查看外发说明', 503, { outboundNotice: SPEAK_TTS_OUTBOUND_NOTICE })
    if (typeof ctx.connection?.assertOutbound !== 'function')
      throw new NamedApiError('interview_tts_outbound_denied', '出站闸不可用，为不静默外发拒绝合成', 503)
    ctx.connection.assertOutbound(new URL(SPEAK_TTS_ENDPOINT).hostname)
    const body = new URLSearchParams({ key: credential, src: stem.text, hl: language, v: voice, f: 'mp3,16khz' })
    const timeout = AbortSignal.timeout(SPEAK_TTS_TIMEOUT_MS)
    const combined = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout
    let response
    try {
      response = await globalThis.fetch(SPEAK_TTS_ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: combined })
    } catch (error) {
      if (request.signal?.aborted) throw new NamedApiError('interview_tts_cancelled', '朗读请求已取消', 499)
      throw new NamedApiError('interview_tts_failed', timeout.aborted ? '朗读服务请求超时' : '朗读服务请求失败：' + (error instanceof Error ? error.message : String(error)), 504)
    }
    if (response.status !== 200) throw new NamedApiError('interview_tts_failed', '朗读服务返回错误状态 ' + response.status, 502, { httpStatus: response.status })
    let audio
    try {
      const buffer = Buffer.from(await response.arrayBuffer())
      if (request.signal?.aborted) throw new NamedApiError('interview_tts_cancelled', '朗读请求已取消', 499)
      const contentType = typeof response.headers?.get === 'function' ? String(response.headers.get('content-type') || '') : ''
      if (/text\/plain|text\/html/i.test(contentType) || /^ERROR/i.test(buffer.subarray(0, 16).toString('utf8')))
        throw new NamedApiError('interview_tts_failed', '朗读服务返回错误内容：' + buffer.subarray(0, 120).toString('utf8').trim(), 502)
      if (buffer.length === 0 || buffer.length <= SPEAK_MIN_AUDIO_BYTES)
        throw new NamedApiError('interview_tts_failed', '朗读服务返回内容过短（≤' + SPEAK_MIN_AUDIO_BYTES + ' 字节），不冒充音频', 502)
      if (contentType !== '' && !/^audio\//i.test(contentType))
        throw new NamedApiError('interview_tts_failed', '朗读服务返回了非音频 content-type（' + contentType + '），不冒充音频', 502)
      audio = buffer
    } catch (error) {
      if (error instanceof NamedApiError) throw error
      if (request.signal?.aborted) throw new NamedApiError('interview_tts_cancelled', '朗读请求已取消', 499)
      throw new NamedApiError('interview_tts_failed', '朗读音频读取失败', 502)
    }
    let audioOut = audio, contentType = 'audio/mpeg'
    if (format === 'ogg') {
      audioOut = await convertToOgg(audio, request.signal)
      contentType = 'audio/ogg'
    }
    try {
      cases.db.prepare('INSERT INTO interview_tts_cache (question_revision, audio, voice, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(question_revision) DO NOTHING')
        .run(cacheKey, audioOut, voice, Date.now())
    } catch {
      throw new NamedApiError('interview_tts_cache_failed', '朗读缓存写入失败', 500)
    }
    return { available: true, cached: false, sessionId, questionId, revision: requestedRevision, format, contentType, voice, audioBase64: audioOut.toString('base64'), disclosure: SPEAK_TTS_OUTBOUND_NOTICE }
  }

  apiRoute('/interviews/tts/configure', ['POST'], async request => {
    try {
      const input = await request.json()
      return json({ ok: true, ...await configure(input) })
    } catch (error) {
      if (error instanceof NamedApiError) return json({ ok: false, code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status || 400)
      return json({ ok: false, code: 'interview_tts_failed', message: error instanceof Error ? error.message : String(error) }, 500)
    }
  })
  apiRoute('/interviews/speak', ['POST'], async request => {
    let input
    try {
      if (request.headers.get('sec-fetch-site') === 'cross-site'
        || (request.headers.has('origin') && request.headers.get('origin') !== new URL(request.url).origin))
        throw new NamedApiError('forbidden', '请求来源无效', 403)
      if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) throw new NamedApiError('invalid_body', '需要 JSON', 415)
      input = await request.json()
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new NamedApiError('validation_error', '需要 JSON 对象', 400)
    } catch (error) {
      if (error instanceof NamedApiError) return json({ ok: false, code: error.code, message: error.message }, error.status || 400)
      return json({ ok: false, code: 'invalid_body', message: 'JSON 格式错误' }, 400)
    }
    try {
      const result = await speak(request, input)
      return json({ ok: true, ...result })
    } catch (error) {
      if (error instanceof NamedApiError) return json({ ok: false, code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status || 400)
      return json({ ok: false, code: 'interview_tts_failed', message: error instanceof Error ? error.message : String(error) }, 500)
    }
  })
  return { speak, configure }
}
