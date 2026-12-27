import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { str, parseJson, parseJsonObject } from '../shared/utils.js'

const workerPath = fileURLToPath(new URL('../annotations-worker.py', import.meta.url))

/** 具名失败：code/reasonCode 进响应体，docsStatus 决定 HTTP 状态。 */
export const annotationError = (code, message, status = 400) =>
  Object.assign(new Error(message), { name: code, code, reasonCode: code, docsStatus: status })

/** K0518 候选实体组白名单（与 workspace 隐私敏感类型同表；不引第二 PII 模型/正则）。 */
export const CANDIDATE_ENTITY_GROUPS = Object.freeze([
  'person_name', 'organization', 'case_number', 'id_card', 'mobile', 'landline',
  'bank_card', 'email', 'address', 'passport', 'credit_code', 'vehicle_plate',
  'secret', 'face', 'seal',
])

export function ensureDocAnnotationsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_annotations (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, revision INTEGER NOT NULL,
      annotation_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('user','structure')),
      page INTEGER NOT NULL, bbox_json TEXT NOT NULL DEFAULT 'null',
      parser_version TEXT NOT NULL DEFAULT '', payload_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_annotations_doc ON doc_annotations(document_id, revision, kind);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_annotations_structure
      ON doc_annotations(document_id, revision, parser_version, annotation_id) WHERE kind = 'structure';`)
  const columns = new Set(db.prepare('PRAGMA table_info(doc_annotations)').all().map(row => row.name))
  for (const [key, type] of [['analysis_id', 'TEXT'], ['manifest_id', 'TEXT'], ['source_revision', 'INTEGER']]) {
    if (!columns.has(key)) db.exec('ALTER TABLE doc_annotations ADD COLUMN ' + key + ' ' + type)
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_analysis ON doc_annotations
    (analysis_id,manifest_id,document_id,source_revision,page,bbox_json,payload_json) WHERE analysis_id IS NOT NULL`)
}

export const toAnnotation = (row) => ({
  id: row.id, document_id: row.document_id, revision: Number(row.revision),
  annotation_id: row.annotation_id, kind: row.kind, page: Number(row.page),
  bbox: parseJson(row.bbox_json, null), parser_version: row.parser_version ?? '',
  payload: parseJsonObject(row.payload_json), created_at: row.created_at,
})

export function readableDoc(docs, documentId, errCode = 'annotation_forbidden') {
  try { return docs.getDocument(str(documentId)) }
  catch { throw annotationError(errCode, '当前用户对该文书无读取授权', 403) }
}

export function resolveRevision(db, document, rawRevision, invalidCode = 'annotation_revision_not_found', invalidStatus = 404, invalidMsg = '文书版本号无效') {
  const rev = rawRevision === undefined || rawRevision === null || rawRevision === '' ? Number(document.revision) : Number(rawRevision)
  if (!Number.isSafeInteger(rev) || rev < 1) throw annotationError(invalidCode, invalidMsg, invalidStatus)
  if (rev !== Number(document.revision)) {
    const version = db.prepare('SELECT revision FROM doc_versions WHERE document_id = ? AND revision = ?').get(document.id, rev)
    if (!version) throw annotationError('annotation_revision_not_found', `该文书不存在版本 r${rev}`, 404)
  }
  return rev
}

export function normalizeBbox(value) {
  const raw = Array.isArray(value) ? value : [value?.left, value?.top, value?.right, value?.bottom]
  const box = raw.map(Number)
  if (box.length !== 4 || box.some((n) => !Number.isFinite(n))) {
    throw annotationError('region_out_of_range', '选区坐标无效：bbox 需为 [left, top, right, bottom] 四个数字')
  }
  return box
}

export function withTx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try { const out = fn(); db.exec('COMMIT'); return out }
  catch (err) { if (db.isTransaction) db.exec('ROLLBACK'); throw err }
}

function assetsRoot() {
  for (let dir = dirname(workerPath); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'ocr_agent.py'))) return dir
    const dev = join(dir, 'packaging', 'assets-src')
    if (existsSync(join(dev, 'ocr_agent.py'))) return dev
    if (dir === dirname(dir)) return undefined
  }
}

function officePython(assets) {
  const supplied = process.env.JUSCITE_OFFICE_PYTHON
  if (supplied && existsSync(supplied)) return supplied
  if (assets) {
    const win = join(assets, 'office-runtime', 'python', 'python.exe')
    if (existsSync(win)) return win
    const posix = join(assets, 'office-runtime', 'python', 'bin', 'python3')
    if (existsSync(posix)) return posix
  }
  return process.platform === 'win32' ? 'py' : 'python3'
}

export function runRegionWorker(payload) {
  return new Promise((resolve) => {
    const assets = assetsRoot()
    if (!assets) { resolve({ ok: false, code: 'render_failed', message: '随包渲染资产缺失，请修复 Juscite 安装' }); return }
    const command = officePython(assets)
    const prefix = command.toLowerCase().endsWith('py') ? ['-3'] : []
    const child = spawn(command, [...prefix, '-I', '-B', '-X', 'utf8', workerPath], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = '', stderr = ''
    const timer = setTimeout(() => child.kill(), 60_000)
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.stdin.on('error', () => {})
    child.on('error', () => { clearTimeout(timer); resolve({ ok: false, code: 'render_failed', message: '随包本机渲染引擎无法启动' }) })
    child.on('close', () => {
      clearTimeout(timer)
      try {
        const value = JSON.parse(stdout)
        resolve(value && typeof value === 'object' ? value : { ok: false, code: 'render_failed', message: 'worker 无有效输出' })
      } catch {
        resolve({ ok: false, code: 'render_failed', message: '区域图 worker 未正常完成：' + stderr.slice(-200) })
      }
    })
    child.stdin.end(JSON.stringify(payload))
  })
}
