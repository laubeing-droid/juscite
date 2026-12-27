/**
 * Juscite cases — 当庭呈示文件面（P10-W54，A0190）与案件档案骨架/日志/结案案卷（P12-W07）。
 *
 * 来源（来源卡 A0190 逐件保留）：juscite-UpstreamAgent-261206-v3.0.6
 * source/dist/electron-main.mjs:1250-1321 的 CASE_EVIDENCE_PARTIES / isParty /
 * partyDir / CASE_EVIDENCE_PUBLIC_DIR（公开/证据）/ uniqueDest / presentCaseEvidence。
 * 无许可文件（未授予复制权）；业主 2026-12-08 授权综合优化取材，登记见
 * plugins/dsh-engine/PROVENANCE.md 本包节。
 *
 * @module juscite-case-files
 */
import { copyFileSync, createReadStream, existsSync, mkdirSync, openSync, closeSync, statSync, realpathSync, unlinkSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { NamedApiError } from './lib/shared.js'

export {
  CASE_DIR_TEMPLATE,
  FACT_SHEET_FILE,
  FACT_SHEET_TEMPLATE,
  caseStorageDir,
  ensureCaseSkeleton,
  seedCaseDirSkeleton,
  appendCaseLogEntry,
  yamlSafe,
  buildCaseYamlText,
  exportCaseYaml,
  buildCloseCaseArchive,
  mountCaseFiles,
} from './lib/materials/case-files-archive.js'

/** 原 CASE_EVIDENCE_PARTIES 原样保留（partyDir isParty 校验）。 */
export const CASE_EVIDENCE_PARTIES = ['原告', '被告', '法官']

/** 原 CASE_EVIDENCE_PUBLIC_DIR 原样保留：公开副本只进 案件目录/公开/证据。 */
export const CASE_EVIDENCE_PUBLIC_DIR = join('公开', '证据')

const invalid = (message, extra) => new NamedApiError('case_files_invalid_request', message, 400, extra)
const rejectedPath = (message) => new NamedApiError('case_files_path_rejected', message, 400)

const PRESENTATIONS_SCHEMA_SQL = `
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
`

/** 流式摘要（与 cases/index.js copyEvidenceFile 同口径：64KiB 分块，不整件进内存）。 */
const sha256File = async (path) => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { highWaterMark: 64 * 1024 })) hash.update(chunk)
  return hash.digest('hex')
}

/** 原 isParty 校验原样（白名单外 party 不解析路径）。 */
export function isParty(value) {
  return typeof value === 'string' && CASE_EVIDENCE_PARTIES.includes(value)
}

/** 唯一化占名（原 uniqueDest 序号规则 + open 'wx' 独占创建）。 */
export function uniqueDest(dir, name) {
  const ext = extname(name), stem = name.slice(0, name.length - ext.length)
  let candidate = join(dir, name)
  for (let n = 2; ; n++) {
    try {
      closeSync(openSync(candidate, 'wx'))
      return candidate
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      candidate = join(dir, `${stem} (${n})${ext}`)
    }
  }
}

function evidenceRootOf() {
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

const caseDirOf = (caseId) => join(evidenceRootOf(), 'cases', caseId)

const rowToDto = (row) => ({
  presentedMaterialId: row.id, caseId: row.case_id, sourceMaterialId: row.source_material_id,
  sourceRevision: row.source_revision, party: row.party, sourceRelPath: row.source_rel_path,
  publicName: row.public_name, publicRelPath: row.public_rel_path, sessionNode: row.session_node,
  presentedBy: row.presented_by, presentedAt: row.presented_at, retractedAt: row.retracted_at,
  publicAvailable: existsSync(join(caseDirOf(row.case_id), row.public_rel_path)),
})

function resolvePresentationSource(caseId, relativePath) {
  const cleaned = typeof relativePath === 'string' ? relativePath.trim().replaceAll('\\', '/') : ''
  if (!cleaned) throw rejectedPath('呈示须携带材料相对路径')
  if (isAbsolute(cleaned) || /^[A-Za-z]:[\\/]/.test(relativePath.trim()) || cleaned.includes('\0') || cleaned.includes(':')) {
    throw rejectedPath('呈示路径必须是案内相对路径：拒绝绝对路径')
  }
  const segments = cleaned.split('/').filter((part) => part !== '')
  if (segments.some((part) => part === '..' || part === '.')) throw rejectedPath('呈示路径不得包含 .. 或 . 段')
  const root = realpathSync(evidenceRootOf())
  let canonical
  try { canonical = realpathSync(resolve(root, ...segments)) } catch {
    throw new NamedApiError('not_found', '材料副本缺失，未呈示成功（缺文件不写已呈示记录）', 404)
  }
  const rel = relative(root, canonical)
  if (!rel || isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) {
    throw rejectedPath('解析后路径越出选定根（软链接/联接越界拒绝）')
  }
  const relNorm = rel.replaceAll('\\', '/')
  if (!statSync(canonical).isFile()) throw rejectedPath('呈示对象必须是文件')
  const registeredRel = join('cases', caseId, 'evidence').replaceAll('\\', '/')
  if (!relNorm.startsWith(registeredRel + '/')) {
    throw rejectedPath('呈示路径未指向本案登记材料副本（材料 ID 与路径不一致，拒绝）')
  }
  return { canonical, relNorm }
}

async function presentCaseEvidenceOp(cases, db, { caseId, materialId, relativePath, party, sourceSha256 = '', sessionNode = '', actor = '' }) {
  if (typeof caseId !== 'string' || !caseId.trim()) throw invalid('请指定案件')
  if (!cases.get(caseId)) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
  if (!isParty(party)) throw invalid('呈示方只能是 原告/被告/法官（partyDir 白名单）', { party })
  if (cases.access?.team) await cases.access.must(caseId, 'edit')
  if (typeof materialId !== 'string' || !materialId.trim()) throw invalid('请指定要呈示的材料 ID')
  if (await cases.access?.ownerCaseOf?.('evidence', materialId) !== caseId) {
    throw new NamedApiError('not_found', `材料不存在或不属于本案: ${materialId}`, 404)
  }
  const { canonical, relNorm } = resolvePresentationSource(caseId, relativePath)
  const sourceRevision = await sha256File(canonical)
  if (typeof sourceSha256 === 'string' && sourceSha256.trim() && sourceSha256.trim().toLowerCase() !== sourceRevision) {
    throw new NamedApiError('case_files_material_mismatch', '呈示文件内容与登记材料版本不符（sha256 不一致），拒绝', 409)
  }
  const findPrior = () => db.prepare(
    'SELECT * FROM case_evidence_presentations WHERE case_id = ? AND source_material_id = ? AND source_revision = ? AND party = ? AND retracted_at IS NULL',
  ).get(caseId, materialId, sourceRevision, party)
  const prior = findPrior()
  if (prior && existsSync(join(caseDirOf(caseId), prior.public_rel_path))) return rowToDto(prior)
  const publicDir = join(caseDirOf(caseId), CASE_EVIDENCE_PUBLIC_DIR)
  mkdirSync(publicDir, { recursive: true })
  let dest
  try {
    dest = uniqueDest(publicDir, basename(canonical))
    copyFileSync(canonical, dest)
    if (statSync(dest).size !== statSync(canonical).size) throw new Error('copy size mismatch')
  } catch (error) {
    try { if (dest) unlinkSync(dest) } catch {}
    throw new NamedApiError('case_files_copy_failed', '公开副本创建失败，未登记呈示：' + (error?.message ?? '未知错误'), 500)
  }
  const id = 'pres_' + randomUUID(), publicRelPath = relative(caseDirOf(caseId), dest).replaceAll('\\', '/')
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
      try { unlinkSync(dest) } catch {}
      const priorRow = findPrior()
      if (priorRow) return rowToDto(priorRow)
    }
    throw error
  }
  cases.appendAudit?.('case.evidence.presented', caseId, {
    presentedMaterialId: id, sourceMaterialId: materialId, sourceRevision, party, publicName: basename(dest), sessionNode,
  })
  return rowToDto(db.prepare('SELECT * FROM case_evidence_presentations WHERE id = ?').get(id))
}

/** 当庭呈示文件面：独占公开副本 + 呈示登记 + 撤回（只改可见性）。 */
export function createCaseFiles({ cases }) {
  const db = cases.db
  db.exec(PRESENTATIONS_SCHEMA_SQL)
  return {
    presentCaseEvidence: (input) => presentCaseEvidenceOp(cases, db, input),
    async retract(id, { caseId, actor = '' } = {}) {
      const row = db.prepare('SELECT * FROM case_evidence_presentations WHERE id = ?').get(String(id ?? ''))
      if (!row) throw new NamedApiError('not_found', `呈示记录不存在: ${id}`, 404)
      if (caseId && row.case_id !== caseId) throw invalid('呈示记录不属于当前案件')
      if (cases.access?.team) await cases.access.must(row.case_id, 'edit')
      if (row.retracted_at === null) {
        db.prepare('UPDATE case_evidence_presentations SET retracted_at = ? WHERE id = ?').run(Date.now(), row.id)
        cases.appendAudit?.('case.evidence.retracted', row.case_id, { presentedMaterialId: row.id, actor })
      }
      return rowToDto(db.prepare('SELECT * FROM case_evidence_presentations WHERE id = ?').get(row.id))
    },
    list(caseId, { includeRettracted = true } = {}) {
      if (typeof caseId !== 'string' || !caseId.trim()) throw invalid('请指定案件')
      const rows = db.prepare('SELECT * FROM case_evidence_presentations WHERE case_id = ? ORDER BY presented_at DESC, id')
        .all(caseId).filter((row) => includeRettracted || row.retracted_at === null)
      return { caseId, presentations: rows.map(rowToDto), count: rows.length, visible: rows.filter((row) => row.retracted_at === null).map(rowToDto) }
    },
    uniqueDest,
    isParty,
  }
}
