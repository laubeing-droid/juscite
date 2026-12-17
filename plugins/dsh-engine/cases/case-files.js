/**
 * Juscite cases — 当庭呈示文件面（P10-W54，A0190）。
 *
 * 来源（来源卡 A0190 逐件保留）：juscite-agentor-ref-261206-v3.0.6
 * source/dist/electron-main.mjs:1250-1321 的 CASE_EVIDENCE_PARTIES / isParty /
 * partyDir / CASE_EVIDENCE_PUBLIC_DIR（公开/证据）/ uniqueDest / presentCaseEvidence。
 * 无许可文件（未授予复制权）；业主 2026-12-08 授权综合优化取材，登记见
 * plugins/dsh-engine/PROVENANCE.md 本包节。
 *
 * 复制后适配（来源卡 A0190 的修正项；原版静态缺陷不照搬）：
 *  - 原版验收要求"拒绝绝对路径"但实现未拒——本面入口先拒绝对路径与含 .. 段；
 *  - 原版只做 lexical relative 检查，未处理 symlink/junction 越界——本面
 *    realpath 后必须仍在选定根（案件材料根）内；
 *  - 原版 uniqueDest 用 existsSync 探测 + copyFileSync 后写，同名并发呈示会
 *    互相覆盖——本面用独占创建（open 'wx'）占名，序号唯一化沿原 `stem (n)ext`
 *    规则；
 *  - 原版只返回副本路径不登记——本面登记 presentedMaterialId→sourceMaterialId/
 *    sourceRevision/party/time/sessionNode（同 registry DB），重复呈示不复制
 *    第二份，retract 只改本次可见性不删来源历史。
 *
 * 材料定位：材料登记与副本沿现 evidence 板（EvidenceStore id→fileName/sha256，
 * 副本落 `证据板根/cases/<caseId>/evidence/`，与 cases/index.js resolveEvidencePaths
 * 同一定位链）。呈示以 materialId 为稳定锚：归属经现 cases.access.ownerCaseOf
 * ('evidence', id) 共享真源校验（不另开第二份数据面），relativePath 必须指向该案
 * 登记材料区（evidence/）内文件，realpath 后仍须在根内；客户端随带登记行的
 * sha256 时做内容绑定核验（内容不符=不是登记的那一件，具名拒绝）。公开副本只进
 * 案件目录/公开/证据（原 CASE_EVIDENCE_PUBLIC_DIR）；A0189/P12-W07 的 caseId→根
 * 与公开目录子集对接留集成验收核对。
 *
 * @module juscite-case-files
 */
import { copyFileSync, createReadStream, existsSync, mkdirSync, openSync, closeSync, statSync, realpathSync, unlinkSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { NamedApiError } from './index.js'

/** 原 CASE_EVIDENCE_PARTIES 原样保留（partyDir isParty 校验）。 */
export const CASE_EVIDENCE_PARTIES = ['原告', '被告', '法官']

/** 原 CASE_EVIDENCE_PUBLIC_DIR 原样保留：公开副本只进 案件目录/公开/证据。 */
export const CASE_EVIDENCE_PUBLIC_DIR = join('公开', '证据')

const invalid = (message, extra) => new NamedApiError('case_files_invalid_request', message, 400, extra)
const rejectedPath = (message) => new NamedApiError('case_files_path_rejected', message, 400)

/** 流式摘要（与 cases/index.js copyEvidenceFile 同口径：64KiB 分块，不整件进内存）。 */
const sha256File = async (path) => {
  const hash = createHash('sha256')
  const stream = createReadStream(path, { highWaterMark: 64 * 1024 })
  for await (const chunk of stream) hash.update(chunk)
  return hash.digest('hex')
}

/** 原 isParty 校验原样（白名单外 party 不解析路径）。 */
export function isParty(value) {
  return typeof value === 'string' && CASE_EVIDENCE_PARTIES.includes(value)
}

/**
 * 唯一化占名（原 uniqueDest 序号规则 + 独占创建）：
 * 先试原名，被占则沿原规则 `stem (2)ext`、`stem (3)ext`… 逐个试；每一步都用
 * open 'wx' 独占创建（原版 existsSync 探测与后续写之间的同名并发竞态在这里被
 * 消除），占住的空文件由调用方立即填入副本字节、失败负责清理——同名并发两份
 * 各得各名、完整字节互不覆盖。
 * @param {string} dir - 目标目录（调用方保证已存在）。
 * @param {string} name - 期望文件名（保留原名不改写）。
 * @returns {string} 独占占位的绝对目标路径。
 */
export function uniqueDest(dir, name) {
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  let candidate = join(dir, name)
  for (let n = 2; ; n++) {
    let fd
    try {
      fd = openSync(candidate, 'wx')
      closeSync(fd)
      return candidate
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      candidate = join(dir, `${stem} (${n})${ext}`)
    }
  }
}

/**
 * 当庭呈示文件面：独占公开副本 + 呈示登记 + 撤回（只改可见性）。
 * @param {{ cases: object }} deps -
 *   cases=registry.cases（db/caseRoot/get/appendAudit/access 共享真源）。
 */
export function createCaseFiles({ cases }) {
  const db = cases.db
  db.exec(`
    CREATE TABLE IF NOT EXISTS case_evidence_presentations (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      source_material_id TEXT NOT NULL,
      source_revision TEXT NOT NULL DEFAULT '',
      party TEXT NOT NULL,
      source_rel_path TEXT NOT NULL,
      public_name TEXT NOT NULL,
      public_rel_path TEXT NOT NULL,
      session_node TEXT NOT NULL DEFAULT '',
      presented_by TEXT NOT NULL DEFAULT '',
      presented_at INTEGER NOT NULL,
      retracted_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_case_evidence_presentations_case
      ON case_evidence_presentations(case_id, presented_at);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_case_evidence_presentations_open
      ON case_evidence_presentations(case_id, source_material_id, source_revision, party)
      WHERE retracted_at IS NULL;
  `)

  const audit = (kind, subject, payload) => cases.appendAudit?.(kind, subject, payload)

  // 案件闸：仅团队模式有 actor 会话语义（access.must 须在 asActor 内调用）；
  // 本地单用户模式直接放行（与本插件其他路由同口径）。
  const gate = async (caseId, action) => {
    if (cases.access?.team) await cases.access.must(caseId, action)
  }

  // 证据板根定位链：与 cases/index.js resolveEvidencePaths 保持同链（config 侧
  // dataDir 由 apply 传入；本面从 workbench 侧拿不到该闭包，按同一 env/派生次序
  // 解析，改链时两处同步改）。全链无着落 = 具名不可用，不另开第二份数据面。
  const evidenceRootOf = () => {
    const envDb = (process.env.JUSCITE_EVIDENCE_DB ?? '').trim()
    const envRoot = (process.env.JUSCITE_EVIDENCE_ROOT ?? '').trim()
    if (envDb !== '') return resolve(envRoot !== '' ? envRoot : join(dirname(envDb), 'juscite.evidence.board'))
    if (envRoot !== '') return resolve(envRoot)
    const base = (process.env.JUSCITE_DATA_DIR ?? '').trim()
    if (base === '') {
      throw new NamedApiError('case_files_storage_unresolved', '证据板存储未定位，呈示面不可用（fail-closed，不另开数据面）', 500)
    }
    return resolve(join(base, 'modules', 'juscite.evidence.board'))
  }

  /** 选定根=证据板根：呈示源相对路径含 cases/<caseId>/…，realpath 包含校验
   *  以本根为准；公开副本落案目录（cases/<caseId>/公开/证据）。 */
  const selectedRootOf = () => evidenceRootOf()
  const caseDirOf = (caseId) => join(evidenceRootOf(), 'cases', caseId)

  const rowToDto = (row) => ({
    presentedMaterialId: row.id,
    caseId: row.case_id,
    sourceMaterialId: row.source_material_id,
    sourceRevision: row.source_revision,
    party: row.party,
    sourceRelPath: row.source_rel_path,
    publicName: row.public_name,
    publicRelPath: row.public_rel_path,
    sessionNode: row.session_node,
    presentedBy: row.presented_by,
    presentedAt: row.presented_at,
    retractedAt: row.retracted_at,
    publicAvailable: existsSync(join(caseDirOf(row.case_id), row.public_rel_path)),
  })

  /**
   * 呈示：独占复制公开副本（原件不移动）并登记。
   * @param {{caseId:string, materialId:string, relativePath:string,
   *   party:string, sessionNode?:string, actor?:string}} input
   * @returns 呈示登记 DTO（重复呈示同一件同一版本时返回既有记录，不复制第二份）。
   */
  async function presentCaseEvidence({ caseId, materialId, relativePath, party, sourceSha256 = '', sessionNode = '', actor = '' }) {
    if (typeof caseId !== 'string' || !caseId.trim()) throw invalid('请指定案件')
    if (!cases.get(caseId)) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
    if (!isParty(party)) throw invalid('呈示方只能是 原告/被告/法官（partyDir 白名单）', { party })
    // 呈示改案件公开面：走现 access 闸（本地模式恒过、团队模式按案校验）。
    await gate(caseId, 'edit')
    if (typeof materialId !== 'string' || !materialId.trim()) throw invalid('请指定要呈示的材料 ID')
    // 材料归属走现共享真源（access 闭包内 evidenceStore），不另开第二份数据面。
    if (await cases.access?.ownerCaseOf?.('evidence', materialId) !== caseId) {
      throw new NamedApiError('not_found', `材料不存在或不属于本案: ${materialId}`, 404)
    }
    // ── (1) 路径入口：绝对路径与 .. 一律拒（原版漏项修正；无公开副本产生）。──
    const cleaned = typeof relativePath === 'string' ? relativePath.trim().replaceAll('\\', '/') : ''
    if (!cleaned) throw rejectedPath('呈示须携带材料相对路径')
    if (isAbsolute(cleaned) || /^[A-Za-z]:[\\/]/.test(relativePath.trim()) || cleaned.includes('\0') || cleaned.includes(':')) {
      throw rejectedPath('呈示路径必须是案内相对路径：拒绝绝对路径')
    }
    const segments = cleaned.split('/').filter((part) => part !== '')
    if (segments.some((part) => part === '..' || part === '.')) throw rejectedPath('呈示路径不得包含 .. 或 . 段')
    // ── (2) 选定根：证据板根；realpath 后必须仍在根内（symlink/junction 越界拒）。──
    const root = realpathSync(selectedRootOf())
    const src = resolve(root, ...segments)
    let canonical
    try {
      canonical = realpathSync(src)
    } catch {
      throw new NamedApiError('not_found', '材料副本缺失，未呈示成功（缺文件不写已呈示记录）', 404)
    }
    const rel = relative(root, canonical)
    if (!rel || isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) {
      throw rejectedPath('解析后路径越出选定根（软链接/联接越界拒绝）')
    }
    const relNorm = rel.replaceAll('\\', '/')
    if (!statSync(canonical).isFile()) throw rejectedPath('呈示对象必须是文件')
    // materialId ↔ 实际副本绑定：只能呈示该案登记材料区（evidence/）下的副本文件，
    // 防把根内其他文件冒充已登记材料呈示。
    const registeredRel = join('cases', caseId, 'evidence').replaceAll('\\', '/')
    if (!relNorm.startsWith(registeredRel + '/')) {
      throw rejectedPath('呈示路径未指向本案登记材料副本（材料 ID 与路径不一致，拒绝）')
    }
    const sourceRevision = await sha256File(canonical)
    // 内容绑定（客户端随带登记行 sha256 时强校验：内容不符=不是登记的那一件）。
    if (typeof sourceSha256 === 'string' && sourceSha256.trim() && sourceSha256.trim().toLowerCase() !== sourceRevision) {
      throw new NamedApiError('case_files_material_mismatch', '呈示文件内容与登记材料版本不符（sha256 不一致），拒绝', 409)
    }
    // ── 重复呈示不复制第二份：同件·同版本·同 party 且公开副本仍在盘上 →
    //    直接返回既有登记（恢复或目录改名后 publicAvailable 供追溯）。────────
    const prior = db.prepare(
      `SELECT * FROM case_evidence_presentations
       WHERE case_id = ? AND source_material_id = ? AND source_revision = ? AND party = ? AND retracted_at IS NULL`,
    ).get(caseId, materialId, sourceRevision, party)
    if (prior && existsSync(join(caseDirOf(caseId), prior.public_rel_path))) return rowToDto(prior)

    const publicDir = join(caseDirOf(caseId), CASE_EVIDENCE_PUBLIC_DIR)
    mkdirSync(publicDir, { recursive: true })
    let dest
    try {
      // ── (3) 独占复制公开副本：uniqueDest 'wx' 占名 + copyFileSync 填充。────
      dest = uniqueDest(publicDir, basename(canonical))
      copyFileSync(canonical, dest)
      if (statSync(dest).size !== statSync(canonical).size) throw new Error('copy size mismatch')
    } catch (error) {
      // 失败不留半份公开副本、不写已呈示成功（验收：缺文件/失败不写已呈示成功）。
      try { if (dest) unlinkSync(dest) } catch { /* 占位文件未产出 */ }
      throw new NamedApiError('case_files_copy_failed', '公开副本创建失败，未登记呈示：' + (error?.message ?? '未知错误'), 500)
    }
    // ── (4) 登记 {presentedMaterialId→sourceMaterialId/sourceRevision/party/time/sessionNode}。
    //    public_rel_path 相对案目录（cases/<caseId>/公开/证据/<名>）。并发同件同版本
    //    呈示由部分唯一索引兜底：另一请求先落账时，本请求删掉刚独占占名的副本、
    //    返回既有登记（重复呈示不复制第二份在并发下同样成立）。──
    const id = 'pres_' + randomUUID()
    const publicRelPath = relative(caseDirOf(caseId), dest).replaceAll('\\', '/')
    try {
      db.prepare(
        `INSERT INTO case_evidence_presentations
         (id, case_id, source_material_id, source_revision, party, source_rel_path,
          public_name, public_rel_path, session_node, presented_by, presented_at, retracted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      ).run(id, caseId, materialId, sourceRevision, party, relNorm, basename(dest), publicRelPath,
        typeof sessionNode === 'string' ? sessionNode.slice(0, 200) : '', String(actor ?? '').slice(0, 200), Date.now())
    } catch (error) {
      if (error?.code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE constraint/i.test(String(error?.message ?? ''))) {
        try { unlinkSync(dest) } catch { /* 副本已被并发请求清理 */ }
        const priorRow = db.prepare(
          `SELECT * FROM case_evidence_presentations
           WHERE case_id = ? AND source_material_id = ? AND source_revision = ? AND party = ? AND retracted_at IS NULL`,
        ).get(caseId, materialId, sourceRevision, party)
        if (priorRow) return rowToDto(priorRow)
      }
      throw error
    }
    audit('case.evidence.presented', caseId, {
      presentedMaterialId: id, sourceMaterialId: materialId, sourceRevision, party,
      publicName: basename(dest), sessionNode,
    })
    return rowToDto(db.prepare('SELECT * FROM case_evidence_presentations WHERE id = ?').get(id))
  }

  /** 撤回：只改本次可见性（retracted_at），不删公开副本、不删来源历史（可追溯）。 */
  async function retract(id, { caseId, actor = '' } = {}) {
    const row = db.prepare('SELECT * FROM case_evidence_presentations WHERE id = ?').get(String(id ?? ''))
    if (!row) throw new NamedApiError('not_found', `呈示记录不存在: ${id}`, 404)
    if (caseId && row.case_id !== caseId) throw invalid('呈示记录不属于当前案件')
    await gate(row.case_id, 'edit')
    if (row.retracted_at === null) {
      db.prepare('UPDATE case_evidence_presentations SET retracted_at = ? WHERE id = ?').run(Date.now(), row.id)
      audit('case.evidence.retracted', row.case_id, { presentedMaterialId: row.id, actor })
    }
    return rowToDto(db.prepare('SELECT * FROM case_evidence_presentations WHERE id = ?').get(row.id))
  }

  /** 呈示列表：公开副本面（对方视角只读本列表与公开副本，不含私有材料行）。 */
  function list(caseId, { includeRettracted = true } = {}) {
    if (typeof caseId !== 'string' || !caseId.trim()) throw invalid('请指定案件')
    const rows = db.prepare(
      'SELECT * FROM case_evidence_presentations WHERE case_id = ? ORDER BY presented_at DESC, id',
    ).all(caseId).filter((row) => includeRettracted || row.retracted_at === null)
    return { caseId, presentations: rows.map(rowToDto), count: rows.length,
      visible: rows.filter((row) => row.retracted_at === null).map(rowToDto) }
  }

  return { presentCaseEvidence, retract, list, uniqueDest, isParty }
}
