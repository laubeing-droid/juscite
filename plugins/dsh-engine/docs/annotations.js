/**
 * P01-W13 材料标注：用户注/结构注分储 + 标注区域图像服务。
 *
 * 来源（MIT，20261206_克隆）：OpenContracts opencontractserver/annotations/models.py
 * （class Annotation 的 page/bbox/annotation_type 分层与 StructuralAnnotationSet 的
 * 「不可变解析版本共享」设计）+ llms/tools/image_tools.py / core_tools/page_images.py
 * （授权入口与按页取图形态）。适配：不搬原 content_hash/UUID 假 hash、is_public
 * 共享即公开、duplicate 全克隆与 Django/PG 层；跨事项只共享不可变解析行
 * （attachment+revision+parser_version 引用），访问沿当前文书授权核验。
 *
 * doc_annotations 表（docs 同库追加）：
 *   用户注 kind='user' —— 独立 sidecar 行，永不写结构层；
 *   结构注 kind='structure' —— 解析登记写入，唯一约束
 *   (document_id, revision, parser_version, annotation_id)；同 attachment+parser_version
 *   的行跨事项只读投影共享。
 *
 * HTTP（/api/juscite-docs/annotations/*，均先过本包授权核验再动库/动 worker）：
 *   GET  /annotations/list?documentId&revision[&page]  → { ok, items, structural }
 *   POST /annotations/create                           → { ok, annotation | created }
 *   GET  /annotations/region-image?documentId&revision&annotationId[&page&bbox&dpi]
 *                                                      → { ok, image_base64, source | images: [] }
 * 工具 annotation_region_image 走同一授权入口与 worker 链。
 *
 * @module @juscite/dsh-docs/annotations
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'

const workerPath = fileURLToPath(new URL('./annotations-worker.py', import.meta.url))

/** 具名失败：code/reasonCode 进响应体（400 经 reason_code 具名透传；403/409 code 原样），docsStatus 决定 HTTP 状态。 */
const annotationError = (code, message, status = 400) =>
  Object.assign(new Error(message), { name: code, code, reasonCode: code, docsStatus: status })

const str = (value) => (typeof value === 'string' ? value.trim() : '')

/** K0518 候选实体组白名单（与 workspace 隐私敏感类型同表；不引第二 PII 模型/正则）。 */
export const CANDIDATE_ENTITY_GROUPS = Object.freeze([
  'person_name', 'organization', 'case_number', 'id_card', 'mobile', 'landline',
  'bank_card', 'email', 'address', 'passport', 'credit_code', 'vehicle_plate',
  'secret', 'face', 'seal',
])

/** 随包资产定位（与 ocr-pipeline.js 同款惯例：打包资源面 → 源码检出树）。 */
function assetsRoot() {
  for (let dir = dirname(workerPath); ; dir = dirname(dir)) {
    const packaged = join(dir, 'ocr_agent.py')
    if (existsSync(packaged)) return dir
    const dev = join(dir, 'packaging', 'assets-src')
    if (existsSync(join(dev, 'ocr_agent.py'))) return dev
    if (dir === dirname(dir)) return undefined
  }
}

/** 随包 Office Python（同 workspace/intake-document.js officeRuntime() 优先级）。 */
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

const pythonPrefix = (command) => (command.toLowerCase().endsWith('py') ? ['-3'] : [])

/** 选区归一：{left,top,right,bottom} 或 [l,t,r,b] → [l,t,r,b]，非数字具名拒绝。 */
const normalizeBbox = (value) => {
  const raw = Array.isArray(value) ? value : [value?.left, value?.top, value?.right, value?.bottom]
  const box = raw.map(Number)
  if (box.length !== 4 || box.some((n) => !Number.isFinite(n))) {
    throw annotationError('region_out_of_range', '选区坐标无效：bbox 需为 [left, top, right, bottom] 四个数字')
  }
  return box
}

/**
 * Mount the annotation face: doc_annotations table, three routes and the
 * annotation_region_image tool — all behind the docs 现授权核验.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ db: import('node:sqlite').DatabaseSync, apiRoute: Function, json: Function,
 *           defineTool?: Function, docs: object }} args
 */
export function mountAnnotations(ctx, { db, apiRoute, json, defineTool: define = defineTool, docs }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_annotations (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      annotation_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('user','structure')),
      page INTEGER NOT NULL,
      bbox_json TEXT NOT NULL DEFAULT 'null',
      parser_version TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_annotations_doc
      ON doc_annotations(document_id, revision, kind);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_annotations_structure
      ON doc_annotations(document_id, revision, parser_version, annotation_id)
      WHERE kind = 'structure';
  `)
  const columns = new Set(db.prepare('PRAGMA table_info(doc_annotations)').all().map(row => row.name))
  for (const [key,type] of [['analysis_id','TEXT'],['manifest_id','TEXT'],['source_revision','INTEGER']]) {
    if (!columns.has(key)) db.exec('ALTER TABLE doc_annotations ADD COLUMN '+key+' '+type)
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_analysis ON doc_annotations
    (analysis_id,manifest_id,document_id,source_revision,page,bbox_json,payload_json) WHERE analysis_id IS NOT NULL`)

  const toAnnotation = (row) => ({
    id: row.id,
    document_id: row.document_id,
    revision: Number(row.revision),
    annotation_id: row.annotation_id,
    kind: row.kind,
    page: Number(row.page),
    bbox: JSON.parse(row.bbox_json || 'null'),
    parser_version: row.parser_version ?? '',
    payload: JSON.parse(row.payload_json || '{}'),
    created_at: row.created_at,
  })

  /**
   * 授权核验（复用 docs 现授权）：文书行存在且未进回收站才可读；
   * 不存在/撤权一律 403 不出字节（与 OpenContracts IDOR 同形：不泄露存在性）。
   * revision 缺省取当前；给定则必须是当前版本或 doc_versions 里的历史版本。
   */
  const readable = (documentId, revision) => {
    let document
    try {
      document = docs.getDocument(str(documentId))
    } catch {
      throw annotationError('annotation_forbidden', '当前用户对该文书无读取授权', 403)
    }
    const revisionNumber = revision === undefined || revision === null || revision === ''
      ? Number(document.revision) : Number(revision)
    if (!Number.isSafeInteger(revisionNumber) || revisionNumber < 1) {
      throw annotationError('annotation_revision_not_found', '文书版本号无效', 404)
    }
    if (revisionNumber !== Number(document.revision)) {
      const version = db.prepare('SELECT revision FROM doc_versions WHERE document_id = ? AND revision = ?')
        .get(document.id, revisionNumber)
      if (!version) throw annotationError('annotation_revision_not_found', `该文书不存在版本 r${revisionNumber}`, 404)
    }
    return { document, revision: revisionNumber }
  }

  const insertAnnotation = (kind, document, revision, item) => {
    const annotationId = str(item.annotationId ?? item.annotation_id) || `ann-${randomUUID()}`
    const page = Number(item.page)
    if (!Number.isSafeInteger(page) || page < 1) {
      throw annotationError('annotation_page_invalid', `标注 ${annotationId} 的页码无效：page 需为 1 起整数`, 400)
    }
    const bbox = item.bbox === undefined || item.bbox === null ? null : normalizeBbox(item.bbox)
    const parserVersion = str(item.parserVersion ?? item.parser_version)
    if (kind === 'structure') {
      // 结构层不被普通标签覆盖：同 id 的用户注写不进结构位（先查结构行）。
      const clash = db.prepare(
        "SELECT id FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND kind = 'structure'",
      ).get(document.id, revision, annotationId)
      if (clash) {
        throw annotationError('annotation_structure_conflict', `结构层已存在标注 ${annotationId}，结构层不可被普通手工标签覆盖`, 409)
      }
      db.prepare(`INSERT INTO doc_annotations
        (id, document_id, revision, annotation_id, kind, page, bbox_json, parser_version, payload_json, created_at)
        VALUES (?, ?, ?, ?, 'structure', ?, ?, ?, ?, ?)`).run(
        `da-${randomUUID()}`, document.id, revision, annotationId, page,
        JSON.stringify(bbox), parserVersion,
        JSON.stringify({ attachment: str(item.attachment ?? document.attachment_path), ...(item.payload ?? {}) }),
        new Date().toISOString(),
      )
      return annotationId
    }
    // 用户注：独立 sidecar 行；显式与结构层同 id 时拒绝（不覆盖结构层）。
    const clash = db.prepare(
      "SELECT id FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND kind = 'structure'",
    ).get(document.id, revision, annotationId)
    if (clash) {
      throw annotationError('annotation_structure_conflict', `标注 ${annotationId} 属于结构层，普通手工标签不可覆盖`, 409)
    }
    const duplicate = db.prepare(
      "SELECT id FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND kind = 'user' AND analysis_id IS NULL",
    ).get(document.id, revision, annotationId)
    if (duplicate) {
      throw annotationError('annotation_duplicate', `同一版本已存在同 id 用户注 ${annotationId}`, 409)
    }
    db.prepare(`INSERT INTO doc_annotations
      (id, document_id, revision, annotation_id, kind, page, bbox_json, parser_version, payload_json, created_at)
      VALUES (?, ?, ?, ?, 'user', ?, ?, '', ?, ?)`).run(
      `da-${randomUUID()}`, document.id, revision, annotationId, page,
      JSON.stringify(bbox), JSON.stringify(item.payload ?? {}), new Date().toISOString(),
    )
    return annotationId
  }

  /** 登记入参核验后的结构层登记（幂等：同解析版本已登记则不重复建层）。 */
  const registerStructure = (body, document, revision) => {
    const parserVersion = str(body.parserVersion ?? body.parser_version)
    if (parserVersion === '') {
      throw annotationError('annotation_parser_version_required', '结构层登记需要 parser_version（现解析器版本）', 400)
    }
    const items = Array.isArray(body.items) ? body.items : []
    if (items.length === 0) {
      throw annotationError('annotation_items_empty', '结构层登记需要非空 items（解析 pages/blocks 坐标集）', 400)
    }
    const existing = db.prepare(
      "SELECT COUNT(*) AS n FROM doc_annotations WHERE document_id = ? AND revision = ? AND parser_version = ? AND kind = 'structure'",
    ).get(document.id, revision, parserVersion).n
    if (existing > 0) {
      // 只在解析版本变更时新增层：同 (document, revision, parser_version) 已登记 → 幂等返回。
      return { ok: true, created: 0, parser_version: parserVersion, already_registered: true }
    }
    let created = 0
    for (const item of items) {
      try {
        insertAnnotation('structure', document, revision, { ...item, parserVersion })
        created += 1
      } catch (error) {
        if (error?.name === 'annotation_structure_conflict') continue // UNIQUE 层内重复 → 幂等跳过
        throw error
      }
    }
    return { ok: true, created, parser_version: parserVersion, already_registered: false }
  }

  const listAnnotations = (documentId, revision) => {
    const { document, revision: revisionNumber } = readable(documentId, revision)
    const users = db.prepare(
      "SELECT * FROM doc_annotations WHERE document_id = ? AND revision = ? AND kind = 'user' AND analysis_id IS NULL ORDER BY created_at, id",
    ).all(document.id, revisionNumber)
    const structuralRows = db.prepare(
      "SELECT * FROM doc_annotations WHERE document_id = ? AND revision = ? AND kind = 'structure' ORDER BY parser_version, created_at, id",
    ).all(document.id, revisionNumber)
    // 跨事项共享投影：同 attachment+parser_version 的其他文书结构行（只读，
    // 撤权文书行不影响——共享的是不可变解析行，访问已按本文书授权核验）。
    const attachment = document.attachment_path
    const sharedRows = attachment === '' ? [] : db.prepare(
      `SELECT * FROM doc_annotations WHERE kind = 'structure' AND document_id <> ?
       AND json_extract(payload_json, '$.attachment') = ?
       ORDER BY parser_version, created_at, id`,
    ).all(document.id, attachment)
    const ownKeys = new Set(structuralRows.map((row) => `${row.parser_version}\u0000${row.annotation_id}`))
    const shared = sharedRows.filter((row) => !ownKeys.has(`${row.parser_version}\u0000${row.annotation_id}`))
    return { document, revision: revisionNumber, users, structural: structuralRows, shared }
  }

  const runRegionWorker = (payload) => new Promise((resolve) => {
    const assets = assetsRoot()
    if (!assets) {
      resolve({ ok: false, code: 'render_failed', message: '随包渲染资产缺失，请修复 Juscite 安装' })
      return
    }
    const command = officePython(assets)
    const child = spawn(command, [...pythonPrefix(command), '-I', '-B', '-X', 'utf8', workerPath],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill(), 60_000)
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.stdin.on('error', () => { /* EPIPE 时以 close 分态收尾 */ })
    child.on('error', () => {
      clearTimeout(timer)
      resolve({ ok: false, code: 'render_failed', message: '随包本机渲染引擎无法启动' })
    })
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

  /**
   * 区域图主链：授权核验 → 定位注行（本档或共享投影）→ 交 worker 裁图。
   * 注无 bbox / 请求无选区 → { images: [] }（无关联图，区别于渲染失败）。
   */
  const regionImage = async (input = {}) => {
    const { document, revision: revisionNumber } = readable(input.documentId ?? input.document_id, input.revision)
    // 渲染源按请求 revision 定原件：历史版本取 doc_versions 快照的 attachment
    // （与 docx.js readBytes 同款惯例），旧版批注才真正定位旧原件。
    let sourceAttachment = document.attachment_path
    if (revisionNumber !== Number(document.revision)) {
      const version = db.prepare('SELECT attachment_path FROM doc_versions WHERE document_id = ? AND revision = ? ORDER BY created_at DESC LIMIT 1')
        .get(document.id, revisionNumber)
      if (version && version.attachment_path !== '') sourceAttachment = version.attachment_path
    }
    const annotationId = str(input.annotationId ?? input.annotation_id)
    let row = null
    if (annotationId !== '') {
      row = db.prepare('SELECT * FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND analysis_id IS NULL')
        .get(document.id, revisionNumber, annotationId)
      if (!row && document.attachment_path !== '') {
        // 共享投影：同解析字节（attachment+parser_version）下其他文书登记的结构行。
        row = db.prepare(
          `SELECT * FROM doc_annotations WHERE kind = 'structure' AND annotation_id = ?
           AND json_extract(payload_json, '$.attachment') = ?`,
        ).get(annotationId, document.attachment_path) ?? null
      }
      if (!row) throw annotationError('annotation_not_found', `该文书版本没有标注 ${annotationId}`, 404)
    }
    const bbox = input.bbox !== undefined && input.bbox !== null
      ? normalizeBbox(input.bbox)
      : (row ? JSON.parse(row.bbox_json || 'null') : null)
    const page = Number(input.page ?? row?.page)
    if (!bbox) {
      if (row) {
        // 无关联图（注没有选区）：空列表 200，与 render_failed 具名分态区分。
        return { ok: true, images: [], annotation: toAnnotation(row) }
      }
      // 无注无选区但给了页码 → 整页渲染（客户端框选底图/agent 整页取图）。
      if (!Number.isSafeInteger(page) || page < 1) {
        throw annotationError('region_out_of_range', '页码无效：page 需为 1 起整数', 400)
      }
    } else if (!Number.isSafeInteger(page) || page < 1) {
      throw annotationError('region_out_of_range', '页码无效：page 需为 1 起整数', 400)
    }
    const result = await runRegionWorker({
      source: sourceAttachment, page, bbox: bbox ?? null,
      bbox_dpi: input.bboxDpi ?? input.bbox_dpi ?? undefined, dpi: input.dpi ?? undefined,
    })
    if (!result.ok) {
      if (result.code === 'region_out_of_range') throw annotationError('region_out_of_range', result.message, 400)
      throw annotationError('render_failed', result.message, 502)
    }
    return {
      ok: true,
      format: result.format,
      image_base64: result.image_base64,
      width: result.width,
      height: result.height,
      source: {
        document_id: document.id,
        revision: revisionNumber,
        annotation_id: annotationId,
        page,
        bbox,
        attachment: sourceAttachment,
        parser_version: row?.parser_version ?? '',
        page_width: result.source.page_width,
        page_height: result.source.page_height,
        rotation: result.source.rotation,
        dpi: result.source.dpi,
      },
    }
  }

  const respond = (work) => async (request) => {
    try {
      return json(await work(request))
    } catch (error) {
      // 具名分态放 reason（400 经 runtime projectApiError 投影后 code 统一为
      // 契约码 validation_error，403/404/409/502 保留 code）；原因细节进 message。
      const name = error?.name || 'annotation_failed'
      return json({ ok: false, code: name, reason: name, error: error.message },
        Number(error?.docsStatus) || 400)
    }
  }

  apiRoute('/annotations/list', ['GET', 'HEAD'], respond(async (request) => {
    const url = new URL(request.url)
    const { document, revision: revisionNumber, users, structural, shared } = listAnnotations(
      url.searchParams.get('documentId') ?? url.searchParams.get('id') ?? '',
      url.searchParams.get('revision') ?? undefined,
    )
    const pageParam = url.searchParams.get('page')
    const page = pageParam === null ? null : Number(pageParam)
    const filterByPage = (row) => (page === null || !Number.isSafeInteger(page) ? true : Number(row.page) === page)
    const userItems = users.filter(filterByPage).map(toAnnotation)
    const groups = new Map()
    const pushGroup = (row, sharedFlag) => {
      const key = row.parser_version || ''
      if (!groups.has(key)) groups.set(key, { parser_version: key, shared: sharedFlag, items: [] })
      groups.get(key).items.push(toAnnotation(row))
    }
    for (const row of structural.filter(filterByPage)) pushGroup(row, false)
    for (const row of shared.filter(filterByPage)) pushGroup(row, true)
    return {
      ok: true,
      document_id: document.id,
      revision: revisionNumber,
      items: userItems,
      structural: { groups: [...groups.values()] },
    }
  }))

  apiRoute('/annotations/create', ['POST'], respond(async (request) => {
    const body = (await request.json()) ?? {}
    const kind = body.kind === 'structure' ? 'structure' : 'user'
    const { document, revision: revisionNumber } = readable(body.documentId ?? body.document_id, body.revision)
    if (kind === 'structure') return registerStructure(body, document, revisionNumber)
    if (revisionNumber !== Number(document.revision)) {
      // 用户注写当前工作版本；历史版本不可改写（结构层才按版本分层）。
      throw annotationError('annotation_revision_readonly', '用户注登记在当前版本；历史版本只读', 409)
    }
    const annotationId = insertAnnotation('user', document, revisionNumber, body)
    const row = db.prepare("SELECT * FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND kind = 'user' AND analysis_id IS NULL")
      .get(document.id, revisionNumber, annotationId)
    return { ok: true, annotation: toAnnotation(row) }
  }))

  // P10-W02（K0518）：确认后的模型/派生 PII 候选标注登记（dryRun=预览不落笔）。
  const candidateWriter = createCandidateAnnotations({ db, docs })
  apiRoute('/annotations/candidates', ['POST'], respond(async (request) => {
    const body = (await request.json()) ?? {}
    return candidateWriter.addCandidateAnnotations(body)
  }))

  apiRoute('/annotations/region-image', ['GET', 'HEAD'], respond(async (request) => {
    const url = new URL(request.url)
    const bboxParam = url.searchParams.get('bbox')
    return regionImage({
      documentId: url.searchParams.get('documentId') ?? url.searchParams.get('id') ?? '',
      revision: url.searchParams.get('revision') ?? undefined,
      annotationId: url.searchParams.get('annotationId') ?? undefined,
      page: url.searchParams.get('page') === null ? undefined : Number(url.searchParams.get('page')),
      bbox: bboxParam === null ? undefined : JSON.parse(bboxParam),
      dpi: url.searchParams.get('dpi') === null ? undefined : Number(url.searchParams.get('dpi')),
    })
  }))

  ctx.tools.register(define({
    name: 'annotation_region_image',
    description:
      '按 docID/revision/annotationID 取文书标注区域图（服务端按页渲染并按选区裁剪，页旋转/页尺寸/坐标换算已处理）。'
      + '同授权入口：无权文书只返回具名失败不出字节。注无选区时返回空 images 列表。',
    parameters: {
      document_id: { type: 'string', required: true, description: '文书 id.' },
      revision: { type: 'integer', description: '来源版本号；缺省当前版本.' },
      annotation_id: { type: 'string', description: '标注 id；缺省时需给 page+bbox.' },
      page: { type: 'integer', description: '页码（1 起）；annotation_id 缺省时必填.' },
      bbox: {
        type: 'object', additionalProperties: true,
        description: '选区 {left,top,right,bottom}（pt，bbox_dpi 给定时为该 dpi 像素）；缺省用注登记的 bbox.',
      },
      bbox_dpi: { type: 'integer', description: 'bbox 坐标的参考渲染分辨率；缺省表示 bbox 单位为 pt.' },
      dpi: { type: 'integer', description: '渲染分辨率（默认 150）.' },
    },
    execute(args) {
      return regionImage({
        documentId: args?.document_id,
        revision: args?.revision,
        annotationId: args?.annotation_id,
        page: args?.page,
        bbox: args?.bbox,
        bboxDpi: args?.bbox_dpi,
        dpi: args?.dpi,
      })
    },
    presentCall: () => ({ card: 'generic', title: '标注区域图', kind: 'read' }),
  }))
}

/**
 * P03-W13 版本树标注跨版继承（A0156）：转接 OpenContracts
 * AnnotationVersionReviewService.carry_version/human_annotations/propose 语义
 * （MIT，来源与适配细节登记 plugins/dsh-engine/PROVENANCE.md 本包节）。
 *
 * doc_annotation_carry 决策表（docs 同库追加）：唯一约束
 * (document_id, annotation_id, target_revision)；decision 闭集：
 *   auto      唯一文本匹配自动提议（=原 AUTO；自动重映射不等于人工接受，仍属待决）
 *   stale     移位/删除句、0 或多于一处匹配 → 待人工（=原 STALE）
 *   reapproved/corrected 人工批准（无/有重新落位）；dropped 人工丢弃
 * 连续换版（三版快速连续上传）：同注至多一条待决（auto/stale），随 carry 重定向到
 * 当前目标版本（target_revision 推进），不重复携带、不丢旧注、不指历史目标。
 * 权限按同 doc 检查（本模型注只属于一个 document_id，继承不跨文书读源注）。
 *
 * @param {{ db: import('node:sqlite').DatabaseSync, docs: object }} args
 */
export function createAnnotationsService({ db, docs }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_annotation_carry (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      annotation_id TEXT NOT NULL,
      from_revision INTEGER NOT NULL,
      target_revision INTEGER NOT NULL,
      decision TEXT NOT NULL CHECK (decision IN ('auto','stale','reapproved','corrected','dropped')),
      successor_id TEXT,
      reviewer TEXT NOT NULL DEFAULT '',
      reviewed_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_carry_unique
      ON doc_annotation_carry(document_id, annotation_id, target_revision);
    CREATE INDEX IF NOT EXISTS idx_doc_carry_doc
      ON doc_annotation_carry(document_id, decision);
  `)

  const carryError = (code, message, status = 400) =>
    Object.assign(new Error(message), { name: code, docsStatus: status })

  /** 注行→对外形状（与 mountAnnotations.toAnnotation 同款字段；本闭包内独立定义）。 */
  const toAnnotation = (row) => ({
    id: row.id,
    document_id: row.document_id,
    revision: Number(row.revision),
    annotation_id: row.annotation_id,
    kind: row.kind,
    page: Number(row.page),
    bbox: JSON.parse(row.bbox_json || 'null'),
    parser_version: row.parser_version ?? '',
    payload: JSON.parse(row.payload_json || '{}'),
    created_at: row.created_at,
  })

  /** 同 doc 权限核验（与 mountAnnotations.readable 同一 docs.getDocument 出线；
   * 未经同 doc 权限不得借继承读源注）。 */
  const readable = documentId => {
    let document
    try {
      document = docs.getDocument(str(documentId))
    } catch {
      throw carryError('annotation_forbidden', '当前用户对该文书无读取授权', 403)
    }
    return document
  }

  const currentText = document => String(document.content ?? '')

  /** propose（原 propose 转写）：唯一文本匹配→提议；0 或多处匹配→null（待人工）。 */
  const proposeMatch = (needle, text) => {
    const raw = String(needle ?? '').trim()
    if (raw === '') return null
    const start = text.indexOf(raw)
    if (start < 0 || text.indexOf(raw, start + 1) >= 0) return null
    return { start, end: start + raw.length, raw: text.slice(start, start + raw.length) }
  }

  const annotationText = row => {
    let payload = {}
    try { payload = JSON.parse(row.payload_json || '{}') } catch { payload = {} }
    return String(payload?.text ?? payload?.rawText ?? payload?.raw_text ?? '')
  }

  /** 确保目标版本上的 successor 用户注行存在（同注同版不重复建；返回行 id）。 */
  const ensureSuccessor = (document, targetRevision, sourceRow, proposal) => {
    const existing = db.prepare(
      "SELECT id FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND kind = 'user' AND analysis_id IS NULL",
    ).get(document.id, targetRevision, sourceRow.annotation_id)
    if (existing) return existing.id
    let payload = {}
    try { payload = JSON.parse(sourceRow.payload_json || '{}') } catch { payload = {} }
    const id = `da-${randomUUID()}`
    db.prepare(`INSERT INTO doc_annotations
      (id, document_id, revision, annotation_id, kind, page, bbox_json, parser_version, payload_json, created_at)
      VALUES (?, ?, ?, ?, 'user', ?, 'null', '', ?, ?)`).run(
      id, document.id, targetRevision, sourceRow.annotation_id, 1,
      JSON.stringify({ ...payload, carried: { from_revision: Number(sourceRow.revision), target_revision: targetRevision, proposed_at: new Date().toISOString() } }),
      new Date().toISOString(),
    )
    return id
  }

  const removeSuccessor = successorId => {
    if (!successorId) return
    db.prepare('DELETE FROM doc_annotations WHERE id = ? AND analysis_id IS NULL').run(successorId)
  }

  /**
   * carryVersion：把早前版本的人工注携带到目标版本（缺省当前版本）。
   * 幂等：重复 carry 同一目标不重复建待决；连续换版时待决重定向到当前目标。
   */
  const carryVersion = input => {
    const document = readable(input?.documentId ?? input?.document_id)
    const targetRevision = input?.revision === undefined || input?.revision === null || input?.revision === ''
      ? Number(document.revision) : Number(input.revision)
    if (!Number.isSafeInteger(targetRevision) || targetRevision < 1) {
      throw carryError('annotation_revision_not_found', '目标版本号无效', 404)
    }
    if (targetRevision !== Number(document.revision)) {
      const version = db.prepare('SELECT revision FROM doc_versions WHERE document_id = ? AND revision = ?')
        .get(document.id, targetRevision)
      if (!version) throw carryError('annotation_revision_not_found', `该文书不存在版本 r${targetRevision}`, 404)
    }
    const text = currentText(document)
    // 源注：目标版本之前的人工注，按 annotation_id 取最新 revision 行
    const sourceRows = db.prepare(`
      SELECT d.* FROM doc_annotations d
      JOIN (SELECT annotation_id, MAX(revision) AS max_rev FROM doc_annotations
            WHERE document_id = ? AND kind = 'user' AND analysis_id IS NULL AND revision < ?
            GROUP BY annotation_id) m
        ON d.document_id = ? AND d.annotation_id = m.annotation_id AND d.revision = m.max_rev AND d.kind = 'user' AND d.analysis_id IS NULL
      ORDER BY d.annotation_id`).all(document.id, targetRevision, document.id)
    let proposed = 0, stale = 0
    const decisions = []
    for (const row of sourceRows) {
      const pending = db.prepare(`
        SELECT * FROM doc_annotation_carry
        WHERE document_id = ? AND annotation_id = ? AND decision IN ('auto','stale')
        ORDER BY created_at DESC LIMIT 1`).get(document.id, row.annotation_id)
      // 待决只指当前目标：旧目标待决重定向（target_revision 推进），不重复携带
      let decisionRow = pending
      if (pending && Number(pending.target_revision) !== targetRevision) {
        db.prepare('UPDATE doc_annotation_carry SET from_revision=?, target_revision=? WHERE id=?')
          .run(Number(row.revision), targetRevision, pending.id)
        decisionRow = db.prepare('SELECT * FROM doc_annotation_carry WHERE id=?').get(pending.id)
      } else if (pending && Number(pending.from_revision) !== Number(row.revision)) {
        db.prepare('UPDATE doc_annotation_carry SET from_revision=? WHERE id=?').run(Number(row.revision), pending.id)
        decisionRow = db.prepare('SELECT * FROM doc_annotation_carry WHERE id=?').get(pending.id)
      }
      if (!decisionRow) {
        const id = `dac-${randomUUID()}`
        db.prepare(`INSERT INTO doc_annotation_carry (id, document_id, annotation_id, from_revision, target_revision, decision, created_at)
          VALUES (?,?,?,?,?, 'stale', ?)`).run(id, document.id, row.annotation_id, Number(row.revision), targetRevision, new Date().toISOString())
        decisionRow = db.prepare('SELECT * FROM doc_annotation_carry WHERE id=?').get(id)
      }
      const proposal = proposeMatch(annotationText(row), text)
      if (proposal) {
        const successorId = ensureSuccessor(document, targetRevision, row, proposal)
        db.prepare('UPDATE doc_annotation_carry SET decision=?, successor_id=? WHERE id=?')
          .run('auto', successorId, decisionRow.id)
        proposed += 1
        decisions.push({ annotation_id: row.annotation_id, decision: 'auto', successor_id: successorId })
      } else {
        const current = db.prepare('SELECT successor_id, decision FROM doc_annotation_carry WHERE id=?').get(decisionRow.id)
        if (current?.successor_id && current.decision === 'auto') removeSuccessor(current.successor_id)
        db.prepare("UPDATE doc_annotation_carry SET decision='stale', successor_id=NULL WHERE id=?").run(decisionRow.id)
        stale += 1
        decisions.push({ annotation_id: row.annotation_id, decision: 'stale', successor_id: null })
      }
    }
    return { ok: true, document_id: document.id, revision: targetRevision, carried: sourceRows.length, proposed, stale, decisions }
  }

  /**
   * propose：人工审决一条待决（approve=批准/可重落位；drop=丢弃并撤 successor）。
   * 只对「当前版本上的待决」可审（原 _lock_review：not awaiting review → 具名拒绝）。
   */
  const propose = input => {
    const document = readable(input?.documentId ?? input?.document_id)
    const annotationId = str(input?.annotationId ?? input?.annotation_id)
    if (annotationId === '') throw carryError('annotation_not_found', '缺少标注 id（annotationId）', 400)
    const action = input?.action === 'drop' ? 'drop' : input?.action === 'approve' ? 'approve' : ''
    if (action === '') throw carryError('validation_error', 'propose 需要 action=approve/drop')
    const documentRevision = Number(document.revision)
    const decision = db.prepare(`
      SELECT * FROM doc_annotation_carry
      WHERE document_id = ? AND annotation_id = ? AND target_revision = ? AND decision IN ('auto','stale')
      ORDER BY created_at DESC LIMIT 1`).get(document.id, annotationId, documentRevision)
    if (!decision) {
      throw carryError('carry_not_pending', '该标注在当前版本没有待决继承记录', 409)
    }
    const reviewer = str(input?.reviewer ?? input?.by) || '用户'
    const timestamp = new Date().toISOString()
    if (action === 'drop') {
      removeSuccessor(decision.successor_id)
      db.prepare("UPDATE doc_annotation_carry SET decision='dropped', successor_id=NULL, reviewer=?, reviewed_at=? WHERE id=?")
        .run(reviewer, timestamp, decision.id)
      return { ok: true, document_id: document.id, annotation_id: annotationId, decision: 'dropped' }
    }
    // approve：有重新落位（page/bbox）= corrected，否则 reapproved（自动提议不等于已接受）
    const outcome = (input?.page !== undefined || input?.bbox !== undefined) ? 'corrected' : 'reapproved'
    let successorId = decision.successor_id
    if (!successorId) {
      const row = db.prepare(`
        SELECT * FROM doc_annotations WHERE document_id = ? AND annotation_id = ? AND kind = 'user' AND analysis_id IS NULL
        ORDER BY revision DESC LIMIT 1`).get(document.id, annotationId)
      if (!row) throw carryError('annotation_not_found', '源标注不存在，无法批准', 404)
      successorId = ensureSuccessor(document, documentRevision, row, null)
    }
    const successor = db.prepare("SELECT * FROM doc_annotations WHERE id=? AND analysis_id IS NULL").get(successorId)
    if (successor && Number(successor.revision) !== documentRevision) {
      db.prepare('UPDATE doc_annotations SET revision=? WHERE id=? AND analysis_id IS NULL').run(documentRevision, successorId)
    }
    if (input?.page !== undefined && successor) {
      db.prepare('UPDATE doc_annotations SET page=? WHERE id=? AND analysis_id IS NULL').run(Number(input.page), successorId)
    }
    if (input?.bbox !== undefined && successor) {
      db.prepare('UPDATE doc_annotations SET bbox_json=? WHERE id=? AND analysis_id IS NULL').run(JSON.stringify(normalizeBbox(input.bbox)), successorId)
    }
    db.prepare('UPDATE doc_annotation_carry SET decision=?, successor_id=?, reviewer=?, reviewed_at=? WHERE id=?')
      .run(outcome, successorId, reviewer, timestamp, decision.id)
    return { ok: true, document_id: document.id, annotation_id: annotationId, decision: outcome, successor_id: successorId }
  }

  /**
   * humanAnnotations：人工注清单+各自继承审决状态（原 human_annotations 过滤人工行；
   * 结构注/共享投影不在本面）。
   */
  const humanAnnotations = input => {
    const document = readable(input?.documentId ?? input?.document_id)
    const revision = input?.revision === undefined || input?.revision === null || input?.revision === ''
      ? Number(document.revision) : Number(input.revision)
    const users = db.prepare(`
      SELECT * FROM doc_annotations WHERE document_id = ? AND revision = ? AND kind = 'user' AND analysis_id IS NULL ORDER BY created_at, id`).all(document.id, revision)
    const stateByAnnotation = new Map()
    for (const row of db.prepare('SELECT * FROM doc_annotation_carry WHERE document_id = ? ORDER BY created_at, id').all(document.id)) {
      stateByAnnotation.set(row.annotation_id, row)
    }
    const pendingCount = [...stateByAnnotation.values()]
      .filter(row => ['auto', 'stale'].includes(row.decision) && Number(row.target_revision) === Number(document.revision)).length
    const carryView = row => ({ decision: row.decision, from_revision: Number(row.from_revision),
      target_revision: Number(row.target_revision), reviewer: row.reviewer, reviewed_at: row.reviewed_at })
    const items = users.map(row => {
      const state = stateByAnnotation.get(row.annotation_id)
      return { ...toAnnotation(row), carry: state ? carryView(state) : null }
    })
    // 待人工且尚未落位的继承项（stale：移位/删除句）没有当前版本注行——按其源注
    // 形状补进清单，否则待人工事项在列表里不可见（无法人工落位/丢弃）。
    const atTarget = new Set(users.map(row => row.annotation_id))
    for (const row of db.prepare("SELECT * FROM doc_annotation_carry WHERE document_id = ? AND target_revision = ? AND decision IN ('auto','stale')")
      .all(document.id, Number(document.revision))) {
      if (atTarget.has(row.annotation_id)) continue
      const source = db.prepare("SELECT * FROM doc_annotations WHERE document_id = ? AND annotation_id = ? AND kind = 'user' AND analysis_id IS NULL ORDER BY revision DESC LIMIT 1")
        .get(document.id, row.annotation_id)
      items.push({ ...(source ? toAnnotation(source) : { id: `carry-${row.id}`, document_id: document.id, revision: source ? Number(source.revision) : row.from_revision,
        annotation_id: row.annotation_id, kind: 'user', page: 1, bbox: null, parser_version: '', payload: {}, created_at: row.created_at }),
        carried_from_source_revision: source ? Number(source.revision) : undefined, carry: carryView(row) })
    }
    return {
      ok: true,
      document_id: document.id,
      revision,
      pending_count: pendingCount,
      items,
    }
  }

  // Caller holds one savepoint for committed rows and the run receipt.
  const importFromAnalysis = (rows, manifest) => {
    const insert = db.prepare(`INSERT INTO doc_annotations
      (id,document_id,revision,annotation_id,kind,page,bbox_json,payload_json,created_at,analysis_id,manifest_id,source_revision)
      VALUES(?,?,?,?,'user',?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`)
    let inserted = 0
    for (const row of rows) {
      if (row.error) continue
      const document = readable(row.documentId)
      if (!manifest.documents.some(doc => doc.id === document.id && doc.revision === row.revision) ||
        document.revision !== row.revision || document.case_id !== manifest.libraryId) throw carryError('scope_changed','文书已变化',409)
      const id = 'analysis-'+randomUUID()
      inserted += insert.run(id, document.id, row.revision, id, row.page, JSON.stringify(row.bbox),
        JSON.stringify({label:row.label,text:row.text}), new Date().toISOString(),
        manifest.analysisId, manifest.manifestId, row.revision).changes
    }
    return inserted
  }
  const analysisAnnotations = (manifest, visible) => manifest.documents.flatMap(doc =>
    visible.get(doc.id) !== doc.revision ? [] : db.prepare(`SELECT * FROM doc_annotations
      WHERE analysis_id=? AND manifest_id=? AND source_revision=? AND document_id=? AND revision=? ORDER BY page,id`)
      .all(manifest.analysisId,manifest.manifestId,doc.revision,doc.id,doc.revision).map(toAnnotation))
  const candidateWriter = createCandidateAnnotations({ db, docs })
  return { carryVersion, propose, humanAnnotations, importFromAnalysis, analysisAnnotations, addCandidateAnnotations: candidateWriter.addCandidateAnnotations }
}

/**
 * P10-W02（K0518 / G041）：模型/派生敏感候选标注登记（用户确认后落盘）。
 * - 按 docId/revision/offset 写入当前版本 doc_annotations 用户注候选行；
 * - 未知 entity 组具名报错（annotation_entity_group_unknown），不静默跳过；
 * - start/end 须为当前版本正文范围内整数且 start < end，无效 span 跳过并记 skipped；
 * - dryRun 只校验不落笔（written:0）；同 (document,revision,annotation_id) 重复跳过；
 * - 模型候选一律不自动确认（payload.status='pending-human-review', autoConfirmed:false）；
 * - 返回 { ok, docId, revision, dryRun, written, wouldWrite, skipped }，written=实际落盘行数。
 */
export function createCandidateAnnotations({ db, docs }) {
  const readable = (documentId) => {
    let document
    try { document = docs.getDocument(str(documentId)) } catch {
      throw annotationError('annotation_forbidden', '当前用户对该文书无读取授权', 403)
    }
    return document
  }
  const addCandidateAnnotations = (input = {}) => {
    const document = readable(input?.docId ?? input?.document_id)
    const revision = input?.revision === undefined || input?.revision === null || input?.revision === ''
      ? Number(document.revision) : Number(input.revision)
    if (!Number.isSafeInteger(revision) || revision < 1) {
      throw annotationError('annotation_revision_not_found', '文书版本号无效', 404)
    }
    if (revision !== Number(document.revision)) {
      throw annotationError('annotation_revision_readonly', '候选标注只登记在文书当前版本；历史版本只读', 409)
    }
    if (!Array.isArray(input?.candidates)) {
      throw annotationError('annotation_candidates_invalid', 'candidates 须为数组', 400)
    }
    if (input.candidates.length > 5000) {
      throw annotationError('annotation_candidates_invalid', 'candidates 超过单次上限', 400)
    }
    const text = String(document.content ?? '')
    const dryRun = input?.dryRun === true
    const skipped = [], accepted = [], seen = new Set()
    input.candidates.forEach((candidate, index) => {
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
        skipped.push({ index, reason: 'invalid_candidate' }); return
      }
      const group = str(candidate.type ?? candidate.entity_group ?? candidate.entityType ?? candidate.entity)
      if (!CANDIDATE_ENTITY_GROUPS.includes(group)) {
        throw annotationError('annotation_entity_group_unknown', '第 ' + (index + 1) + ' 条候选的 entity 组未知：' + (group || '(空)'), 400)
      }
      const start = candidate.start ?? candidate.offset?.[0]
      const end = candidate.end ?? candidate.offset?.[1]
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > text.length) {
        skipped.push({ index, reason: 'span_out_of_range', type: group, start, end }); return
      }
      const quote = candidate.quote ?? candidate.text
      if (quote !== undefined && String(quote) !== text.slice(start, end)) {
        skipped.push({ index, reason: 'quote_mismatch', type: group }); return
      }
      if (candidate.pendingOnly === false || candidate.autoConfirm === true) {
        skipped.push({ index, reason: 'auto_confirm_forbidden', type: group }); return
      }
      const key = group + '|' + start + '|' + end
      if (seen.has(key)) { skipped.push({ index, reason: 'duplicate_candidate', type: group }); return }
      seen.add(key)
      accepted.push({ index, type: group, start, end, annotationId: str(candidate.annotationId ?? candidate.annotation_id) || ('cand-' + group + '-' + start + '-' + end) })
    })
    let written = 0
    if (!dryRun) {
      const insert = db.prepare(`INSERT INTO doc_annotations
        (id, document_id, revision, annotation_id, kind, page, bbox_json, parser_version, payload_json, created_at)
        VALUES (?, ?, ?, ?, 'user', ?, 'null', '', ?, ?)`)
      const existing = db.prepare("SELECT 1 FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND kind = 'user' AND analysis_id IS NULL")
      for (const item of accepted) {
        if (existing.get(document.id, revision, item.annotationId)) {
          skipped.push({ index: item.index, reason: 'duplicate_annotation', type: item.type }); continue
        }
        const payload = {
          type: item.type, label: item.type, start: item.start, end: item.end,
          text: text.slice(item.start, item.end), status: 'pending-human-review', autoConfirmed: false, candidate: true,
        }
        try {
          insert.run('da-' + randomUUID(), document.id, revision, item.annotationId, 1, JSON.stringify(payload), new Date().toISOString())
          written += 1
        } catch (error) {
          if (String(error?.message || '').includes('UNIQUE')) {
            skipped.push({ index: item.index, reason: 'duplicate_annotation', type: item.type }); continue
          }
          throw error
        }
      }
    }
    return { ok: true, docId: document.id, document_id: document.id, revision, dryRun, written, wouldWrite: accepted.length, skipped }
  }
  return { addCandidateAnnotations }
}

/**
 * P09-W06（A0367 关系标注）：标注间有向关系边（annotation_relations）挂 docs 同库。
 * 来源：OpenContracts opencontractserver/annotations/models.py:221 Relationship
 * （source/target 集合、label、可见范围）；适配：不复制标注正文，只存标注 ID 与
 * 文档/版本范围；多端原样保留 sources/targets 数组；同 endpoints+label 重复建边
 * 具名 409；私有可见范围默认不列；无权文档端点不进入图/计数不泄标题；删端点或换版
 * 未匹配时边标 pending（不丢端不连错）。
 * @param {{ db: import('node:sqlite').DatabaseSync, docs: object, apiRoute: Function, json: Function }} args
 */
export function annotationRelations({ db, docs, apiRoute, json }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS annotation_relations (
      id TEXT PRIMARY KEY,
      source_annotation TEXT NOT NULL,
      target_annotation TEXT NOT NULL,
      sources_json TEXT NOT NULL,
      targets_json TEXT NOT NULL,
      pair_key TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      visibility TEXT NOT NULL DEFAULT 'workspace' CHECK (visibility IN ('private','case','workspace')),
      document_id TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1,
      target_document_id TEXT NOT NULL DEFAULT '',
      target_revision INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_annotation_relations_doc
      ON annotation_relations(document_id, revision, deleted_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_annotation_relations_pair
      ON annotation_relations(pair_key) WHERE deleted_at = '';
  `)

  const VISIBILITIES = ['private', 'case', 'workspace']
  const listOf = (value) => {
    const raw = Array.isArray(value) ? value : value === undefined || value === null || value === '' ? [] : [value]
    const out = []
    for (const item of raw) {
      const id = str(item)
      if (id === '') throw annotationError('annotation_endpoint_missing', '标注关系端点 ID 不能为空', 400)
      if (id.length > 200) throw annotationError('annotation_endpoint_invalid', '标注关系端点 ID 过长', 400)
      if (!out.includes(id)) out.push(id)
    }
    return out
  }
  const readableDocument = (documentId) => {
    try { return docs.getDocument(str(documentId)) } catch {
      throw annotationError('annotation_forbidden', '当前用户对该文书无读取授权', 403)
    }
  }
  const documentReadable = (documentId) => {
    try { docs.getDocument(str(documentId)); return true } catch { return false }
  }
  const endpointRow = (annotationId, documentId, revision) => {
    if (documentId) {
      if (revision !== undefined && revision !== null) {
        const exact = db.prepare("SELECT id, document_id, revision, annotation_id, kind, page, bbox_json, created_at FROM doc_annotations WHERE annotation_id = ? AND document_id = ? AND revision = ? AND kind = 'user' AND analysis_id IS NULL ORDER BY created_at DESC, id LIMIT 1")
          .get(annotationId, documentId, Number(revision))
        if (exact) return exact
      }
      return db.prepare("SELECT id, document_id, revision, annotation_id, kind, page, bbox_json, created_at FROM doc_annotations WHERE annotation_id = ? AND document_id = ? AND kind = 'user' AND analysis_id IS NULL ORDER BY revision DESC, created_at DESC, id LIMIT 1")
        .get(annotationId, documentId)
    }
    return db.prepare("SELECT id, document_id, revision, annotation_id, kind, page, bbox_json, created_at FROM doc_annotations WHERE annotation_id = ? AND kind = 'user' AND analysis_id IS NULL ORDER BY created_at DESC, id LIMIT 1")
      .get(annotationId)
  }
  const resolveEndpoints = (ids, documentId, revision) => {
    const endpoints = []
    for (const annotationId of ids) {
      const row = endpointRow(annotationId, documentId, revision)
      if (!row) {
        endpoints.push({ annotation_id: annotationId, document_id: documentId || '', revision: revision ?? null, found: false })
        continue
      }
      endpoints.push({ annotation_id: annotationId, document_id: row.document_id, revision: Number(row.revision),
        page: Number(row.page), bbox: JSON.parse(row.bbox_json || 'null'), found: true })
    }
    return endpoints
  }
  const pairKey = (sources, targets, label) => JSON.stringify([
    [...sources].sort(), [...targets].sort(), label,
  ])
  const rowView = (row, { includeEndpoints = true } = {}) => {
    const sources = JSON.parse(row.sources_json || '[]')
    const targets = JSON.parse(row.targets_json || '[]')
    const base = {
      id: row.id, source_annotation: row.source_annotation, target_annotation: row.target_annotation,
      sources, targets, label: row.label, visibility: row.visibility, status: row.status,
      document_id: row.document_id, revision: Number(row.revision),
      target_document_id: row.target_document_id || row.document_id, target_revision: Number(row.target_revision),
      created_at: row.created_at, updated_at: row.updated_at,
    }
    if (includeEndpoints) {
      const sourceEndpoints = resolveEndpoints(sources, row.document_id, Number(row.revision))
      const targetEndpoints = resolveEndpoints(targets, row.target_document_id || row.document_id, Number(row.target_revision))
      base.sources_detail = sourceEndpoints
      base.targets_detail = targetEndpoints
      const missing = [...sourceEndpoints, ...targetEndpoints].some((item) => !item.found)
      if (missing && row.status === 'active') base.status = 'pending'
    }
    return base
  }
  const canSee = (row, options = {}) => {
    if (row.visibility === 'private' && options.includePrivate !== true) return false
    const docIds = new Set([row.document_id, row.target_document_id || row.document_id])
    for (const docId of docIds) if (docId && !documentReadable(docId)) return false
    return true
  }

  const create = (input = {}, options = {}) => {
    const documentId = str(input.documentId ?? input.document_id)
    if (documentId === '') throw annotationError('annotation_document_required', '标注关系需要 documentId', 400)
    const document = readableDocument(documentId)
    const revision = input.revision === undefined || input.revision === null || input.revision === ''
      ? Number(document.revision) : Number(input.revision)
    if (!Number.isSafeInteger(revision) || revision < 1) throw annotationError('annotation_revision_not_found', '标注关系版本号无效', 404)
    const sources = listOf(input.sources ?? input.sourceAnnotations ?? input.source_annotation)
    const targets = listOf(input.targets ?? input.targetAnnotations ?? input.target_annotation)
    if (sources.length === 0 || targets.length === 0) {
      throw annotationError('annotation_endpoint_missing', '标注关系需要 source 与 target 标注 ID', 400)
    }
    const label = str(input.label)
    if (label.length > 120) throw annotationError('annotation_relation_invalid', '标注关系 label 过长', 400)
    const visibility = input.visibility === undefined || input.visibility === '' ? 'workspace' : input.visibility
    if (!VISIBILITIES.includes(visibility)) throw annotationError('annotation_relation_invalid', '可见范围须为 private/case/workspace', 400)
    if (sources.length === 1 && targets.length === 1 && sources[0] === targets[0]) {
      throw annotationError('annotation_relation_self_loop', '标注关系不允许自环（source 与 target 相同）', 400)
    }
    // 端点必须真实存在于当前授权可读的用户注中；缺失 404，越权 403（不泄露标题）。
    const sourceRows = resolveEndpoints(sources, documentId, revision)
    const targetRows = resolveEndpoints(targets, documentId, revision)
    for (const endpoint of [...sourceRows, ...targetRows]) {
      if (!endpoint.found) throw annotationError('annotation_endpoint_missing', `找不到标注端点：${endpoint.annotation_id}`, 404)
      if (!documentReadable(endpoint.document_id)) throw annotationError('annotation_forbidden', '标注端点所在文书无读取授权', 403)
      if (endpoint.document_id !== documentId) {
        throw annotationError('annotation_endpoint_scope', '标注关系端点须位于同一文书（跨文书请在迁移后建边）', 400)
      }
    }
    const key = pairKey(sources, targets, label)
    const existing = db.prepare("SELECT id FROM annotation_relations WHERE pair_key = ? AND deleted_at = ''").get(key)
    if (existing) throw annotationError('annotation_relation_conflict', '同一标注关系已存在（重复创建）', 409)
    const id = `arel-${randomUUID()}`
    const timestamp = new Date().toISOString()
    db.prepare(`INSERT INTO annotation_relations
      (id, source_annotation, target_annotation, sources_json, targets_json, pair_key, label, visibility,
       document_id, revision, target_document_id, target_revision, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`).run(
      id, sources[0], targets[0], JSON.stringify(sources), JSON.stringify(targets), key, label, visibility,
      documentId, revision, documentId, revision, timestamp, timestamp,
    )
    return rowView(db.prepare('SELECT * FROM annotation_relations WHERE id = ?').get(id))
  }

  const list = (input = {}, options = {}) => {
    const documentId = str(input.documentId ?? input.document_id)
    const annotationId = str(input.annotationId ?? input.annotation_id)
    const targetAnnotation = str(input.targetAnnotation ?? input.target_annotation ?? input.targetAnnotationId)
    const includePrivate = options.includePrivate === true || input.includePrivate === true
    const clauses = ["deleted_at = ''"]
    const params = []
    if (documentId !== '') {
      clauses.push('(document_id = ? OR target_document_id = ?)')
      params.push(documentId, documentId)
    }
    const rows = db.prepare(`SELECT * FROM annotation_relations WHERE ${clauses.join(' AND ')} ORDER BY created_at, id`).all(...params)
    const relations = []
    for (const row of rows) {
      if (!canSee(row, { includePrivate })) continue
      if (annotationId !== '') {
        const sources = JSON.parse(row.sources_json || '[]'), targets = JSON.parse(row.targets_json || '[]')
        if (!sources.includes(annotationId) && !targets.includes(annotationId)) continue
      }
      if (targetAnnotation !== '') {
        const targets = JSON.parse(row.targets_json || '[]')
        if (!targets.includes(targetAnnotation)) continue
      }
      const view = rowView(row)
      if (view.status === 'pending' && !documentReadable(row.document_id)) continue
      relations.push(view)
    }
    const counts = { total: relations.length, active: relations.filter((row) => row.status === 'active').length, pending: relations.filter((row) => row.status === 'pending').length }
    return { relations, counts }
  }

  const setVisibility = (id, visibility, options = {}) => {
    const row = db.prepare("SELECT * FROM annotation_relations WHERE id = ? AND deleted_at = ''").get(str(id))
    if (!row) throw annotationError('annotation_relation_missing', '标注关系不存在', 404)
    if (!canSee(row, { includePrivate: true })) throw annotationError('annotation_forbidden', '无权修改该标注关系', 403)
    if (!VISIBILITIES.includes(visibility)) throw annotationError('annotation_relation_invalid', '可见范围须为 private/case/workspace', 400)
    db.prepare('UPDATE annotation_relations SET visibility = ?, updated_at = ? WHERE id = ?').run(visibility, new Date().toISOString(), row.id)
    return rowView(db.prepare('SELECT * FROM annotation_relations WHERE id = ?').get(row.id))
  }

  const remove = (id) => {
    const row = db.prepare("SELECT * FROM annotation_relations WHERE id = ? AND deleted_at = ''").get(str(id))
    if (!row) throw annotationError('annotation_relation_missing', '标注关系不存在', 404)
    if (!canSee(row, { includePrivate: true })) throw annotationError('annotation_forbidden', '无权删除该标注关系', 403)
    db.prepare("UPDATE annotation_relations SET deleted_at = ?, updated_at = ? WHERE id = ?").run(new Date().toISOString(), new Date().toISOString(), row.id)
    return { ok: true, id: row.id, deleted: true }
  }

  /** 跨版本迁移：目标版本上全部端点均存在 successor 才迁移并保持 active；
   * 任一未匹配则边转 pending（不丢端、不连错），旧版本关系保留历史。 */
  const migrateRevision = (input = {}) => {
    const documentId = str(input.documentId ?? input.document_id)
    const document = readableDocument(documentId)
    const targetRevision = input.targetRevision === undefined || input.targetRevision === null || input.targetRevision === ''
      ? Number(document.revision) : Number(input.targetRevision)
    if (!Number.isSafeInteger(targetRevision) || targetRevision < 1) throw annotationError('annotation_revision_not_found', '目标版本号无效', 404)
    if (targetRevision !== Number(document.revision)) {
      const version = db.prepare('SELECT revision FROM doc_versions WHERE document_id = ? AND revision = ?').get(document.id, targetRevision)
      if (!version) throw annotationError('annotation_revision_not_found', `该文书不存在版本 r${targetRevision}`, 404)
    }
    const rows = db.prepare("SELECT * FROM annotation_relations WHERE deleted_at = '' AND (document_id = ? OR target_document_id = ?) ORDER BY created_at, id").all(document.id, document.id)
    const migrated = [], pending = []
    for (const row of rows) {
      const sources = JSON.parse(row.sources_json || '[]')
      const targets = JSON.parse(row.targets_json || '[]')
      const sourceReady = sources.every((id) => Boolean(db.prepare("SELECT 1 FROM doc_annotations WHERE annotation_id = ? AND document_id = ? AND revision = ? AND kind = 'user' AND analysis_id IS NULL").get(id, row.document_id, targetRevision)))
      const targetReady = targets.every((id) => Boolean(db.prepare("SELECT 1 FROM doc_annotations WHERE annotation_id = ? AND document_id = ? AND revision = ? AND kind = 'user' AND analysis_id IS NULL").get(id, row.target_document_id || row.document_id, targetRevision)))
      if (sourceReady && targetReady) {
        db.prepare("UPDATE annotation_relations SET revision = ?, target_revision = ?, status = 'active', updated_at = ? WHERE id = ?")
          .run(targetRevision, targetRevision, new Date().toISOString(), row.id)
        migrated.push(row.id)
      } else {
        db.prepare("UPDATE annotation_relations SET status = 'pending', updated_at = ? WHERE id = ?").run(new Date().toISOString(), row.id)
        pending.push({ id: row.id, source_ready: sourceReady, target_ready: targetReady })
      }
    }
    return { ok: true, document_id: document.id, target_revision: targetRevision, migrated, pending }
  }

  const service = { create, list, setVisibility, remove, migrateRevision }

  const respond = (work) => async (request) => {
    try { return json({ ok: true, ...await work(request) }) } catch (error) {
      return json({ ok: false, code: error?.name || 'annotation_relation_failed', error: error.message },
        Number(error?.docsStatus) || 400)
    }
  }
  apiRoute('/annotation-relations/list', ['GET', 'HEAD'], respond(async (request) => {
    const query = new URL(request.url).searchParams
    const input = {
      documentId: query.get('documentId') ?? query.get('document_id') ?? '',
      annotationId: query.get('annotationId') ?? query.get('annotation_id') ?? '',
      targetAnnotation: query.get('targetAnnotation') ?? query.get('target_annotation') ?? '',
      includePrivate: query.get('includePrivate') === 'true',
    }
    if (input.documentId !== '') readableDocument(input.documentId)
    return list(input, { includePrivate: input.includePrivate })
  }))
  apiRoute('/annotation-relations/create', ['POST'], respond(async (request) => {
    const body = (await request.json()) ?? {}
    return { relation: create(body) }
  }))
  apiRoute('/annotation-relations/visibility', ['POST'], respond(async (request) => {
    const body = (await request.json()) ?? {}
    return { relation: setVisibility(body.id, body.visibility) }
  }))
  apiRoute('/annotation-relations/delete', ['POST'], respond(async (request) => {
    const body = (await request.json()) ?? {}
    return remove(body.id)
  }))
  apiRoute('/annotation-relations/migrate', ['POST'], respond(async (request) => migrateRevision((await request.json()) ?? {})))
  return service
}

/**
 * P10-W08（A1255/A0367）：PDF 大纲摄取结果登记——按同库 doc_annotations 版本/坐标
 * 格式写入 structure 行（parser_version='pdf-outline-v1'），供后续手工矩形预选；
 * 未匹配（unresolved）条目 bbox 保持 null 且 status='unresolved'（不造坐标）。
 * 无跨包私有 import；页码按 1 起（0 仅作无页码哨兵）。
 */
export function createOutlineIngest({ db, docs }) {
  const fail = (code, message, status = 400) => Object.assign(new Error(message), { name: code, docsStatus: status })
  const readable = (documentId) => {
    let document
    try { document = docs.getDocument(String(documentId || '')) }
    catch { throw fail('outline_ingest_forbidden', '当前用户对该文书无读取授权', 403) }
    return document
  }
  const ensureTable = () => {
    db.exec(`CREATE TABLE IF NOT EXISTS doc_annotations (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, revision INTEGER NOT NULL,
      annotation_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('user','structure')),
      page INTEGER NOT NULL, bbox_json TEXT NOT NULL DEFAULT 'null', parser_version TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_annotations_structure
        ON doc_annotations(document_id, revision, parser_version, annotation_id) WHERE kind = 'structure';`)
  }
  return {
    recordOutlineIngest(input = {}) {
      ensureTable()
      const documentId = String(input.docId ?? input.document_id ?? input.documentId ?? '').trim()
      if (!documentId) throw fail('outline_ingest_document_required', '缺少文书 id', 400)
      const document = readable(documentId)
      const revision = input.revision === undefined || input.revision === null || input.revision === ''
        ? Number(document.revision) : Number(input.revision)
      if (!Number.isSafeInteger(revision) || revision < 1) throw fail('outline_ingest_revision_invalid', '版本号无效', 400)
      if (revision !== Number(document.revision)) {
        const version = db.prepare('SELECT revision FROM doc_versions WHERE document_id = ? AND revision = ?').get(document.id, revision)
        if (!version) throw fail('annotation_revision_not_found', `该文书不存在版本 r${revision}`, 404)
      }
      const attachment = String(document.attachment_path || '').toLowerCase()
      if (attachment && !attachment.endsWith('.pdf')) throw fail('outline_ingest_not_pdf', '大纲摄取只适用于 PDF 文书', 415)
      const rawOutline = Array.isArray(input.outline) ? input.outline : []
      const entries = []
      for (const row of rawOutline) {
        const id = String(row?.id ?? row?.temp_id ?? '').trim()
        const title = String(row?.title ?? row?.rawText ?? '').trim()
        if (!id || !title) continue
        const rawPage = row.page === undefined || row.page === null ? null : Number(row.page)
        const page = Number.isSafeInteger(rawPage) && rawPage >= 1 ? rawPage : 0
        const matched = row.status === 'matched' && row.bounds && typeof row.bounds === 'object'
          && [row.bounds.left, row.bounds.top, row.bounds.right, row.bounds.bottom].every((n) => Number.isFinite(Number(n)))
        const bbox = matched
          ? { left: Number(row.bounds.left), top: Number(row.bounds.top), right: Number(row.bounds.right), bottom: Number(row.bounds.bottom) }
          : null
        const payload = {
          rawText: title,
          title,
          parentId: row.parentId ?? null,
          outlineParentId: row.outlineParentId ?? null,
          level: Number.isInteger(Number(row.level)) ? Number(row.level) : 0,
          confidence: matched ? Number(row.confidence ?? 0) : 0,
          tokens: Array.isArray(row.tokens) ? row.tokens : [],
          status: matched ? 'matched' : 'unresolved',
          reason: matched ? '' : String(row.reason || 'title_not_matched'),
          source: 'pdf_outline',
        }
        entries.push({ id, page, bbox, payload })
      }
      const now = new Date().toISOString()
      const upsert = db.prepare(`INSERT INTO doc_annotations
        (id, document_id, revision, annotation_id, kind, page, bbox_json, parser_version, payload_json, created_at)
        VALUES (?, ?, ?, ?, 'structure', ?, ?, 'pdf-outline-v1', ?, ?)
        ON CONFLICT(document_id, revision, parser_version, annotation_id) WHERE kind = 'structure'
        DO UPDATE SET page = excluded.page, bbox_json = excluded.bbox_json, payload_json = excluded.payload_json, created_at = excluded.created_at`)
      let unresolved = 0
      for (const entry of entries) {
        if (entry.payload.status === 'unresolved') unresolved += 1
        upsert.run(`da-${randomUUID()}`, document.id, revision, entry.id, entry.page,
          JSON.stringify(entry.bbox), JSON.stringify(entry.payload), now)
      }
      return {
        ok: true, documentId: document.id, revision, parserVersion: 'pdf-outline-v1',
        ingested: entries.length, unresolved, matched: entries.length - unresolved,
        items: entries.map((entry) => ({
          annotationId: entry.id, page: entry.page, bbox: entry.bbox,
          status: entry.payload.status, title: entry.payload.title,
          parentId: entry.payload.parentId, level: entry.payload.level,
          confidence: entry.payload.confidence, tokens: entry.payload.tokens,
        })),
      }
    },
  }
}

/* =====================================================================
 * P07-W14（A0385/A0372/A0391）：token-span 多页标注、链接校验与版本审决。
 * 来源（MIT）：OpenContracts opencontractserver/annotations/models.py（Annotation
 * 字段/分层与 OC_URL 校验边界）+ annotations/services/version_review（approve/
 * correct/drop）。登记见 plugins/dsh-engine/PROVENANCE.md P07-W14 节。
 * doc_annotation_spans 以 (document_id, revision, parse_version) 为键，存
 * pages/token_indices/bounds/raw_text/link_url/parent/type/data/modalities/source/
 * creator；屏幕像素只在前端渲染时换算，不落库。
 * ===================================================================== */

const LINK_SPACE = /[\s\u0000-\u001f\u007f]+/g
const LINK_DENY_SCHEMES = new Set(['javascript', 'data', 'file', 'vbscript'])
const REVIEW_DECISIONS = { accept: 'accept', approve: 'accept', correct: 'correct', reposition: 'correct', drop: 'drop', reject: 'drop' }

/**
 * 写入边界链接校验（A0372，OpenContracts OC_URL 允许表）：空白前缀 scheme、
 * javascript:/data:/file:/vbscript: 与协议相对（// 开头）一律具名拒绝；
 * http/https 外链按规范化 URL 记录（外链交宿主 openExternal allowlist 再核）；
 * 站内目标转现 slot 页/实体 ID 深链 juscite://docs/slot?documentId=…&page=…&entityId=…
 */
export function validateLinkUrl(raw, context = {}) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw annotationError('annotation_link_invalid', '链接地址不能为空', 400)
  }
  const trimmed = raw.trim()
  const probe = trimmed.replace(LINK_SPACE, '')
  if (probe.startsWith('//') || probe.startsWith('\\\\') || probe.startsWith('/\\') || probe.startsWith('\\/')) {
    throw annotationError('annotation_link_protocol_relative', '不允许协议相对链接（// 开头）', 400)
  }
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(probe)
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase()
    if (LINK_DENY_SCHEMES.has(scheme)) {
      throw annotationError('annotation_link_scheme_forbidden', `不允许 ${scheme}: 链接`, 400)
    }
    if (scheme !== 'http' && scheme !== 'https') {
      // 站内深链 scheme（doc:/document:/slot:/page:）放行给站内解析；其余 scheme 具名拒绝。
      if (!/^(?:doc|document|slot|page)$/i.test(scheme)) {
        throw annotationError('annotation_link_scheme_forbidden', `链接协议 ${scheme}: 不在允许表内（仅 http/https 与站内深链）`, 400)
      }
    } else {
      let parsed
      try { parsed = new URL(trimmed) } catch { throw annotationError('annotation_link_invalid', '链接地址格式无效', 400) }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw annotationError('annotation_link_scheme_forbidden', '链接协议不在允许表内', 400)
      }
      return { ok: true, kind: 'external', href: parsed.href, raw: trimmed }
    }
  }
  // 站内目标：doc:<id> / document:<id> / slot:<page> / /documents/<id>[#page=&entityId=]
  let documentId = str(context.documentId ?? context.document_id)
  let page = context.page === undefined || context.page === null ? 1 : Number(context.page)
  let entityId = str(context.entityId ?? context.entity_id ?? context.entity)
  const applyQuery = (query) => {
    for (const pair of String(query ?? '').split('&')) {
      if (!pair) continue
      const [rawKey, rawValue = ''] = pair.split('=')
      let key, value
      try { key = decodeURIComponent(rawKey).toLowerCase(); value = decodeURIComponent(rawValue) } catch { continue }
      if (key === 'page') page = Number(value)
      else if (key === 'entityid' || key === 'entity_id' || key === 'entity') entityId = value
    }
  }
  const internal = /^(?:doc|document):([^?#]+)(?:\?(.*))?$/i.exec(probe)
  if (internal) {
    documentId = decodeURIComponent(internal[1])
    applyQuery(internal[2] ?? '')
  } else if (/^(?:slot|page):/i.test(probe)) {
    const rest = probe.replace(/^(?:slot|page):/i, '')
    const [pagePart, queryPart] = rest.split('?')
    page = Number(pagePart.replace(/^page=/i, ''))
    applyQuery(queryPart ?? '')
  } else if (probe.startsWith('/documents/')) {
    const hashIndex = probe.indexOf('#')
    const beforeHash = hashIndex >= 0 ? probe.slice(0, hashIndex) : probe
    const afterHash = hashIndex >= 0 ? probe.slice(hashIndex + 1) : ''
    const queryIndex = beforeHash.indexOf('?')
    const pathPart = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash
    const queryPart = [queryIndex >= 0 ? beforeHash.slice(queryIndex + 1) : '', afterHash].filter(Boolean).join('&')
    const id = pathPart.slice('/documents/'.length).replace(/\/+$/, '')
    if (id) documentId = decodeURIComponent(id)
    applyQuery(queryPart)
  } else if (/^[#?]/.test(probe)) {
    applyQuery(probe.slice(1))
  } else {
    throw annotationError('annotation_link_invalid', '链接地址不在允许表内（仅 http/https 与站内深链）', 400)
  }
  if (!documentId) throw annotationError('annotation_link_invalid', '站内深链缺少 documentId', 400)
  if (!Number.isSafeInteger(page) || page < 1) throw annotationError('annotation_link_invalid', '站内深链页码无效：page 需为 1 起整数', 400)
  let href = 'juscite://docs/slot?documentId=' + encodeURIComponent(documentId) + '&page=' + page
    + (entityId ? '&entityId=' + encodeURIComponent(entityId) : '')
  let target = { documentId, page, ...(entityId ? { entityId } : {}) }
  if (context.resolveInternal === false) { /* 调用方只做校验，保留归一结果 */ }
  return { ok: true, kind: 'internal', href, raw: trimmed, target }
}

/** token 范围/页面边界校验：pages 为正整数数组；tokenIndices 为整数或 {page,start,end}。 */
function validSpanRange(pages, tokenIndices) {
  for (const page of pages) if (!Number.isSafeInteger(page) || page < 1) return false
  for (const token of tokenIndices) {
    if (Number.isSafeInteger(token)) { if (token < 0) return false; continue }
    if (!token || typeof token !== 'object') return false
    if (!Number.isSafeInteger(token.page) || token.page < 1) return false
    if (token.start !== undefined && (!Number.isSafeInteger(token.start) || token.start < 0)) return false
    if (token.end !== undefined && (!Number.isSafeInteger(token.end) || token.end < 0)) return false
    if (token.start !== undefined && token.end !== undefined && token.end < token.start) return false
  }
  return true
}

/**
 * A0385/A0372/A0391 服务：多页 token-span 标注读写、链接写入边界校验与版本审决。
 * @param {{ db: import('node:sqlite').DatabaseSync, docs: object }} args
 */
export function createAnnotationSpans({ db, docs }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_annotation_spans (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      parse_version TEXT NOT NULL DEFAULT 'default',
      annotation_id TEXT NOT NULL,
      pages_json TEXT NOT NULL DEFAULT '[]',
      token_indices_json TEXT NOT NULL DEFAULT '[]',
      bounds_json TEXT NOT NULL DEFAULT '[]',
      raw_text TEXT NOT NULL DEFAULT '',
      link_url TEXT NOT NULL DEFAULT '',
      link_kind TEXT NOT NULL DEFAULT '',
      parent_id TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'annotation',
      data_json TEXT NOT NULL DEFAULT '{}',
      modalities_json TEXT NOT NULL DEFAULT '["text"]',
      source TEXT NOT NULL DEFAULT 'human',
      creator TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_annotation_spans_key
      ON doc_annotation_spans(document_id, revision, parse_version, annotation_id);
    CREATE INDEX IF NOT EXISTS idx_doc_annotation_spans_doc
      ON doc_annotation_spans(document_id, revision);
    CREATE TABLE IF NOT EXISTS doc_annotation_reviews (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      expected_revision INTEGER NOT NULL,
      decision TEXT NOT NULL CHECK (decision IN ('accept','correct','drop')),
      actor TEXT NOT NULL,
      decided_at TEXT NOT NULL,
      corrected_json TEXT NOT NULL DEFAULT 'null',
      successor_id TEXT NOT NULL DEFAULT ''
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_annotation_reviews_once
      ON doc_annotation_reviews(document_id, target_id, expected_revision);
  `)

  const readable = (documentId) => {
    let document
    try { document = docs.getDocument(str(documentId)) } catch {
      throw annotationError('annotation_forbidden', '当前用户对该文书无读取授权', 403)
    }
    return document
  }
  const revisionOf = (document, value) => {
    const revision = value === undefined || value === null || value === '' ? Number(document.revision) : Number(value)
    if (!Number.isSafeInteger(revision) || revision < 1) throw annotationError('annotation_revision_not_found', '文书版本号无效', 404)
    if (revision !== Number(document.revision)) {
      const version = db.prepare('SELECT revision FROM doc_versions WHERE document_id = ? AND revision = ?').get(document.id, revision)
      if (!version) throw annotationError('annotation_revision_not_found', `该文书不存在版本 r${revision}`, 404)
    }
    return revision
  }
  const reviewOf = (documentId, annotationId, revision) => {
    const row = db.prepare(`SELECT * FROM doc_annotation_reviews
      WHERE document_id = ? AND target_id = ? AND expected_revision = ? ORDER BY decided_at DESC, id LIMIT 1`)
      .get(documentId, annotationId, revision)
    return row ? { decision: row.decision, actor: row.actor, decided_at: row.decided_at, corrected: JSON.parse(row.corrected_json || 'null') } : null
  }
  const rowView = (row) => ({
    id: row.id, documentId: row.document_id, revision: Number(row.revision), parseVersion: row.parse_version,
    annotationId: row.annotation_id, pages: JSON.parse(row.pages_json || '[]'),
    tokenIndices: JSON.parse(row.token_indices_json || '[]'), bounds: JSON.parse(row.bounds_json || '[]'),
    rawText: row.raw_text, linkURL: row.link_url || '', linkKind: row.link_kind || '',
    parentId: row.parent_id || '', type: row.type, data: JSON.parse(row.data_json || '{}'),
    modalities: JSON.parse(row.modalities_json || '["text"]'), source: row.source, creator: row.creator || '',
    createdAt: row.created_at, updatedAt: row.updated_at,
    review: reviewOf(row.document_id, row.annotation_id, Number(row.revision)),
  })

  const listAnnotations = (input = {}) => {
    const document = readable(input.documentId ?? input.document_id)
    const revision = revisionOf(document, input.revision)
    const parseVersion = str(input.parseVersion ?? input.parse_version)
    const rows = parseVersion === ''
      ? db.prepare('SELECT * FROM doc_annotation_spans WHERE document_id = ? AND revision = ? ORDER BY created_at, id').all(document.id, revision)
      : db.prepare('SELECT * FROM doc_annotation_spans WHERE document_id = ? AND revision = ? AND parse_version = ? ORDER BY created_at, id').all(document.id, revision, parseVersion)
    return { ok: true, document_id: document.id, revision, items: rows.map(rowView) }
  }

  const createAnnotation = (input = {}) => {
    const document = readable(input.documentId ?? input.document_id)
    const revision = revisionOf(document, input.revision)
    if (revision !== Number(document.revision)) {
      throw annotationError('annotation_revision_readonly', '新标注只登记在文书当前版本；历史版本只读', 409)
    }
    const annotationId = str(input.annotationId ?? input.annotation_id) || `span-${randomUUID()}`
    const parseVersion = str(input.parseVersion ?? input.parse_version) || 'default'
    const rawText = typeof (input.rawText ?? input.raw_text) === 'string' ? (input.rawText ?? input.raw_text) : ''
    const boundsRaw = input.bounds ?? input.bboxes ?? (input.bbox !== undefined ? [input.bbox] : [])
    const bounds = Array.isArray(boundsRaw) ? boundsRaw : [boundsRaw]
    for (const bound of bounds) {
      if (bound === null || bound === undefined) continue
      const numbers = Array.isArray(bound) ? bound.map(Number) : (typeof bound === 'object' ? [bound.left ?? bound.x0, bound.top ?? bound.y0, bound.right ?? bound.x1, bound.bottom ?? bound.y1].map(Number) : [Number(bound)])
      if (numbers.some((n) => !Number.isFinite(n))) {
        throw annotationError('annotation_bounds_invalid', `标注 ${annotationId} 的 bounds 含非数字坐标（不落像素，仅存页坐标）`, 400)
      }
    }
    let pagesRaw = input.pages
    if (pagesRaw === undefined) {
      const fromBounds = bounds.map((b) => (b && typeof b === 'object' && !Array.isArray(b) ? Number(b.page) : NaN)).filter(Number.isSafeInteger)
      pagesRaw = fromBounds.length ? fromBounds : (input.page !== undefined ? [Number(input.page)] : [])
    }
    const pages = Array.isArray(pagesRaw) ? pagesRaw.map(Number) : [Number(pagesRaw)]
    const tokenRaw = input.tokenIndices ?? input.token_indices ?? []
    if (!validSpanRange(pages, Array.isArray(tokenRaw) ? tokenRaw : [])) {
      throw annotationError('annotation_range_invalid', `标注 ${annotationId} 的页面/token 范围无效（pages 为 1 起整数，token 索引非负）`, 400)
    }
    const tokenIndices = Array.isArray(tokenRaw) ? tokenRaw : []
    const linkInput = input.linkURL ?? input.link_url ?? input.linkUrl
    let linkURL = '', linkKind = '', link = null
    if (typeof linkInput === 'string' && linkInput.trim() !== '') {
      link = validateLinkUrl(linkInput, {
        documentId: document.id,
        page: pages.length ? pages[0] : (input.page ?? 1),
        entityId: input.entityId ?? input.entity_id,
      })
      linkURL = link.href
      linkKind = link.kind
    }
    const parentId = str(input.parentId ?? input.parent_id ?? input.parent)
    if (parentId !== '' && parentId === annotationId) {
      throw annotationError('annotation_parent_invalid', '标注不能以自身为父级', 400)
    }
    const now = new Date().toISOString()
    const data = input.data && typeof input.data === 'object' && !Array.isArray(input.data) ? { ...input.data } : {}
    if (link) data.link = { kind: link.kind, href: link.href, raw: link.raw, ...(link.target ? { target: link.target } : {}) }
    try {
      db.prepare(`INSERT INTO doc_annotation_spans
        (id, document_id, revision, parse_version, annotation_id, pages_json, token_indices_json, bounds_json,
         raw_text, link_url, link_kind, parent_id, type, data_json, modalities_json, source, creator, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        `dsp-${randomUUID()}`, document.id, revision, parseVersion, annotationId,
        JSON.stringify(pages), JSON.stringify(tokenIndices), JSON.stringify(bounds),
        rawText, linkURL, linkKind, parentId,
        str(input.type ?? input.annotationType) || 'annotation',
        JSON.stringify(data),
        JSON.stringify(Array.isArray(input.modalities) ? input.modalities : ['text']),
        str(input.source) || 'human', str(input.creator ?? input.actor), now, now,
      )
    } catch (error) {
      if (String(error?.message || '').includes('UNIQUE')) {
        throw annotationError('annotation_duplicate', `同版本同解析批次已存在标注 ${annotationId}`, 409)
      }
      throw error
    }
    const row = db.prepare('SELECT * FROM doc_annotation_spans WHERE document_id = ? AND revision = ? AND parse_version = ? AND annotation_id = ?')
      .get(document.id, revision, parseVersion, annotationId)
    return { ok: true, annotation: rowView(row) }
  }

  const reviewDecision = (input = {}) => {
    const document = readable(input.documentId ?? input.document_id)
    const actor = str(input.actor ?? input.reviewer)
    if (actor === '') throw annotationError('annotation_actor_required', '审决需要有权 actor', 400)
    const decision = REVIEW_DECISIONS[str(input.decision).toLowerCase()]
    if (!decision) throw annotationError('annotation_decision_invalid', '审决动作须为 accept/correct/drop', 400)
    const expectedRevision = Number(input.expectedRevision ?? input.expected_revision)
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw annotationError('annotation_revision_not_found', '预期版本号无效', 400)
    const currentRevision = Number(document.revision)
    if (expectedRevision !== currentRevision) {
      throw annotationError('annotation_review_conflict', `旧窗口审决冲突：预期 r${expectedRevision}，当前 r${currentRevision}；未写入，本地草稿保留`, 409)
    }
    const sourceId = str(input.sourceId ?? input.source_id)
    const targetId = str(input.targetId ?? input.target_id)
    if (sourceId === '' || targetId === '') throw annotationError('annotation_review_invalid', '审决需要 sourceId 与 targetId', 400)
    const existing = db.prepare('SELECT id FROM doc_annotation_reviews WHERE document_id = ? AND target_id = ? AND expected_revision = ?')
      .get(document.id, targetId, expectedRevision)
    if (existing) {
      throw annotationError('annotation_review_conflict', `该标的本版本 r${expectedRevision} 已审决，重复/并发审决冲突；未覆盖既有结果`, 409)
    }
    const target = db.prepare('SELECT * FROM doc_annotation_spans WHERE document_id = ? AND revision = ? AND annotation_id = ? ORDER BY created_at, id LIMIT 1')
      .get(document.id, expectedRevision, targetId)
    let corrected = null
    if (decision !== 'drop') {
      if (!target) throw annotationError('annotation_review_target_missing', `当前版本没有审决目标标注 ${targetId}（缺失提议只能丢弃）`, 404)
    }
    if (decision === 'correct') {
      const page = input.page === undefined ? Number(target.pages_json ? JSON.parse(target.pages_json)[0] : 1) : Number(input.page)
      const tokenIndices = input.tokenIndices ?? input.token_indices
      const bounds = input.bounds ?? (input.bbox !== undefined ? [input.bbox] : undefined)
      const currentTokens = JSON.parse(target.token_indices_json || '[]')
      const currentBounds = JSON.parse(target.bounds_json || '[]')
      const currentPages = JSON.parse(target.pages_json || '[]')
      const nextTokens = tokenIndices === undefined ? currentTokens : tokenIndices
      const nextPages = input.page === undefined ? currentPages : [page]
      if (!Number.isSafeInteger(page) || page < 1 || !Array.isArray(nextTokens)
        || !validSpanRange(nextPages.length ? nextPages : [page], nextTokens)) {
        throw annotationError('annotation_range_invalid', '人工改位须给出有效页面/token 范围', 400)
      }
      let nextBounds = bounds === undefined ? currentBounds : bounds
      if (bounds !== undefined) {
        const list = Array.isArray(nextBounds) ? nextBounds : [nextBounds]
        const check = list.flatMap((bound) => Array.isArray(bound) ? bound.map(Number) : [Number(bound.left), Number(bound.top), Number(bound.right), Number(bound.bottom)])
        if (check.some((n) => !Number.isFinite(n))) throw annotationError('annotation_range_invalid', '人工改位 bounds 须为有限数字坐标', 400)
        nextBounds = list
      }
      corrected = { page, tokenIndices: nextTokens, bounds: nextBounds }
    }
    const reviewId = `dar-${randomUUID()}`
    const decidedAt = new Date().toISOString()
    let successorId = target ? target.id : ''
    db.exec('SAVEPOINT annotation_review')
    try {
      if (decision === 'correct') {
        const currentPages = JSON.parse(target.pages_json || '[]')
        const nextPages = input.page === undefined ? currentPages : [Number(input.page)]
        db.prepare('UPDATE doc_annotation_spans SET pages_json = ?, token_indices_json = ?, bounds_json = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(nextPages), JSON.stringify(corrected.tokenIndices), JSON.stringify(corrected.bounds), decidedAt, target.id)
      }
      if (decision === 'drop' && target) {
        // 拒绝只影响新版后继：移除当前版本的后继行；旧版本注原样保留。
        db.prepare('DELETE FROM doc_annotation_spans WHERE id = ?').run(target.id)
        successorId = ''
      }
      db.prepare(`INSERT INTO doc_annotation_reviews
        (id, document_id, source_id, target_id, expected_revision, decision, actor, decided_at, corrected_json, successor_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        reviewId, document.id, sourceId, targetId, expectedRevision, decision, actor, decidedAt,
        JSON.stringify(corrected), successorId,
      )
      db.exec('RELEASE annotation_review')
    } catch (error) {
      try { db.exec('ROLLBACK TO annotation_review') } catch { /* 幂等 */ }
      try { db.exec('RELEASE annotation_review') } catch { /* 幂等 */ }
      if (String(error?.message || '').includes('UNIQUE')) {
        throw annotationError('annotation_review_conflict', '并发审决冲突：该标的本版本已被审决；未覆盖既有结果', 409)
      }
      throw error
    }
    const row = db.prepare('SELECT * FROM doc_annotation_reviews WHERE id = ?').get(reviewId)
    const refreshed = successorId
      ? db.prepare('SELECT * FROM doc_annotation_spans WHERE id = ?').get(successorId) : null
    return {
      ok: true, review: {
        id: row.id, documentId: row.document_id, sourceId: row.source_id, targetId: row.target_id,
        expectedRevision: Number(row.expected_revision), decision: row.decision, actor: row.actor,
        decidedAt: row.decided_at, corrected: JSON.parse(row.corrected_json || 'null'), successorId: row.successor_id || null,
      },
      annotation: refreshed ? rowView(refreshed) : null,
    }
  }

  /** 处理日志回看（按文书/目标过滤，最新在前）。 */
  const reviewLog = (input = {}) => {
    const document = readable(input.documentId ?? input.document_id)
    const targetId = str(input.targetId ?? input.target_id)
    const rows = targetId === ''
      ? db.prepare('SELECT * FROM doc_annotation_reviews WHERE document_id = ? ORDER BY decided_at DESC, id').all(document.id)
      : db.prepare('SELECT * FROM doc_annotation_reviews WHERE document_id = ? AND target_id = ? ORDER BY decided_at DESC, id').all(document.id, targetId)
    return {
      ok: true, document_id: document.id,
      items: rows.map((row) => ({
        id: row.id, sourceId: row.source_id, targetId: row.target_id, expectedRevision: Number(row.expected_revision),
        decision: row.decision, actor: row.actor, decidedAt: row.decided_at,
        corrected: JSON.parse(row.corrected_json || 'null'), successorId: row.successor_id || null,
      })),
    }
  }

  return { listAnnotations, createAnnotation, reviewDecision, reviewLog }
}

// ---------------------------------------------------------------------------
// P12-W21（A0386 / A0373 / A0913）：四类型标签词表、LabelSet 唯一默认集、
// smart search-or-create（先候选后显式点击创建）、文档目录索引树锚定写入。
// 来源语义：OpenContracts annotations/models.py, smart_label_mutations.py,
// document_indexing.py（MIT，许可全文见 upstream/opencontracts/LICENSE.txt）。
// ---------------------------------------------------------------------------
export const ANNOTATION_LABEL_TYPES = Object.freeze([
  'document-label',
  'token-label',
  'annotation-relation',
  'document-relation',
])

const VALID_LABEL_TYPES = new Set(ANNOTATION_LABEL_TYPES)
const RELATION_LABEL_TYPES = new Set(['annotation-relation', 'document-relation'])

function vocabError(code, message, status = 400) {
  const err = new Error(message)
  err.code = code
  err.status = status
  return err
}

export function ensureLabelVocabularySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS annotation_label (
      id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN('document-label','token-label','annotation-relation','document-relation')),
      color TEXT NOT NULL DEFAULT '#3b82f6',
      readonly INTEGER NOT NULL DEFAULT 0,
      disabled INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      UNIQUE(text, type)
    );
    CREATE TABLE IF NOT EXISTS annotation_labelset (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      is_default INTEGER NOT NULL DEFAULT 0,
      readonly INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_annotation_labelset_default
      ON annotation_labelset(is_default) WHERE is_default = 1;
    CREATE TABLE IF NOT EXISTS annotation_labelset_item (
      set_id TEXT NOT NULL REFERENCES annotation_labelset(id) ON DELETE CASCADE,
      label_id TEXT NOT NULL REFERENCES annotation_label(id) ON DELETE CASCADE,
      PRIMARY KEY (set_id, label_id)
    );
    CREATE TABLE IF NOT EXISTS document_label (
      id TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL,
      label_id TEXT NOT NULL REFERENCES annotation_label(id),
      set_id TEXT NOT NULL DEFAULT '',
      target_kind TEXT NOT NULL DEFAULT 'document',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_document_label_doc ON document_label(doc_id, label_id);
    CREATE TABLE IF NOT EXISTS index_item (
      id TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      parent_id TEXT,
      title TEXT NOT NULL,
      exact_string TEXT NOT NULL,
      occurrence INTEGER NOT NULL DEFAULT 1,
      page_token TEXT NOT NULL DEFAULT '',
      span_start INTEGER,
      span_end INTEGER,
      level INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_index_item_doc ON index_item(doc_id, revision);
  `)
}

export function createLabelVocabularyService({ db, authorize }) {
  ensureLabelVocabularySchema(db)
  const checkPerm = (action) => {
    if (typeof authorize === 'function' && !authorize(action)) {
      throw vocabError('no_permission', `缺少标注词表权限: ${action}`, 403)
    }
  }

  const labelDto = (r) => r ? ({
    id: r.id,
    text: r.text,
    type: r.type,
    color: r.color,
    readonly: Boolean(r.readonly),
    disabled: Boolean(r.disabled),
    createdAt: Number(r.created_at),
  }) : null

  const labelsetDto = (r) => r ? ({
    id: r.id,
    name: r.name,
    isDefault: Boolean(r.is_default),
    readonly: Boolean(r.readonly),
    createdAt: Number(r.created_at),
  }) : null

  function listLabels({ type = '', includeDisabled = true } = {}) {
    checkPerm('view')
    const clauses = []
    const params = []
    if (type) { clauses.push('type = ?'); params.push(type) }
    if (!includeDisabled) clauses.push('disabled = 0')
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    return { labels: db.prepare(`SELECT * FROM annotation_label ${where} ORDER BY type, text`).all(...params).map(labelDto) }
  }

  function createLabel({ text, type, color = '#3b82f6', readonly = false, setId = '' }) {
    checkPerm('edit')
    const cleanText = String(text ?? '').trim()
    if (!cleanText) throw vocabError('label_text_empty', '标签文本不能为空', 400)
    if (!VALID_LABEL_TYPES.has(type)) throw vocabError('label_type_invalid', `非法标签类型: ${type}`, 400)
    if (setId) {
      const ls = db.prepare('SELECT * FROM annotation_labelset WHERE id = ?').get(setId)
      if (!ls) throw vocabError('labelset_not_found', `词表不存在: ${setId}`, 404)
      if (ls.readonly) throw vocabError('labelset_readonly', '只读词表禁止新增标签', 403)
    }
    const id = `lbl_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
    try {
      db.prepare('INSERT INTO annotation_label (id, text, type, color, readonly, disabled, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
        .run(id, cleanText, type, String(color || '#3b82f6'), readonly ? 1 : 0, Date.now())
    } catch (err) {
      if (/UNIQUE/i.test(String(err?.message || ''))) {
        const existing = db.prepare('SELECT * FROM annotation_label WHERE lower(text) = lower(?) AND type = ?').get(cleanText, type)
        if (existing) return { label: labelDto(existing), created: false }
      }
      throw err
    }
    if (setId) {
      db.prepare('INSERT OR IGNORE INTO annotation_labelset_item (set_id, label_id) VALUES (?, ?)').run(setId, id)
    }
    return { label: labelDto(db.prepare('SELECT * FROM annotation_label WHERE id = ?').get(id)), created: true }
  }

  function updateLabel(id, { text, color }) {
    checkPerm('edit')
    const row = db.prepare('SELECT * FROM annotation_label WHERE id = ?').get(String(id))
    if (!row) throw vocabError('label_not_found', `标签不存在: ${id}`, 404)
    if (row.readonly) throw vocabError('label_readonly', '内置只读标签禁止修改', 403)
    const nextText = text !== undefined ? String(text).trim() : row.text
    if (!nextText) throw vocabError('label_text_empty', '标签文本不能为空', 400)
    db.prepare('UPDATE annotation_label SET text = ?, color = ? WHERE id = ?')
      .run(nextText, color !== undefined ? String(color) : row.color, row.id)
    return { label: labelDto(db.prepare('SELECT * FROM annotation_label WHERE id = ?').get(row.id)) }
  }

  /** 删除被用标签转为停用（disabled=1），保留全部历史标注。 */
  function deleteOrDisableLabel(id) {
    checkPerm('edit')
    const row = db.prepare('SELECT * FROM annotation_label WHERE id = ?').get(String(id))
    if (!row) throw vocabError('label_not_found', `标签不存在: ${id}`, 404)
    if (row.readonly) throw vocabError('label_readonly', '内置只读标签禁止删除', 403)
    const used = Number(db.prepare('SELECT COUNT(*) AS n FROM document_label WHERE label_id = ?').get(row.id).n)
    if (used > 0) {
      db.prepare('UPDATE annotation_label SET disabled = 1 WHERE id = ?').run(row.id)
      return { disabled: true, deleted: false, usedCount: used, label: labelDto(db.prepare('SELECT * FROM annotation_label WHERE id = ?').get(row.id)) }
    }
    db.prepare('DELETE FROM annotation_label WHERE id = ?').run(row.id)
    return { disabled: false, deleted: true, usedCount: 0 }
  }

  function listLabelsets() {
    checkPerm('view')
    return { labelsets: db.prepare('SELECT * FROM annotation_labelset ORDER BY is_default DESC, name').all().map(labelsetDto) }
  }

  function createLabelset({ name, isDefault = false, readonly = false }) {
    checkPerm('edit')
    const clean = String(name ?? '').trim()
    if (!clean) throw vocabError('labelset_name_empty', '词表名称不能为空', 400)
    const id = `ls_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
    db.exec('BEGIN IMMEDIATE')
    try {
      if (isDefault) db.prepare('UPDATE annotation_labelset SET is_default = 0 WHERE is_default = 1').run()
      db.prepare('INSERT INTO annotation_labelset (id, name, is_default, readonly, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, clean, isDefault ? 1 : 0, readonly ? 1 : 0, Date.now())
      db.exec('COMMIT')
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw err
    }
    return { labelset: labelsetDto(db.prepare('SELECT * FROM annotation_labelset WHERE id = ?').get(id)) }
  }

  function setDefaultLabelset(setId) {
    checkPerm('edit')
    const target = db.prepare('SELECT * FROM annotation_labelset WHERE id = ?').get(String(setId))
    if (!target) throw vocabError('labelset_not_found', `词表不存在: ${setId}`, 404)
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('UPDATE annotation_labelset SET is_default = 0 WHERE is_default = 1').run()
      db.prepare('UPDATE annotation_labelset SET is_default = 1 WHERE id = ?').run(target.id)
      db.exec('COMMIT')
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw err
    }
    return { labelset: labelsetDto(db.prepare('SELECT * FROM annotation_labelset WHERE id = ?').get(target.id)) }
  }

  /**
   * SmartLabelSearchOrCreate（A0373）：
   * - 空串/空白直接 400；
   * - 大小写不敏感子串查询返回候选（不宣称语义同义词命中）；
   * - 仅当 createIfNotFound === true 时在事务内创建；并发同名回读同一 ID；
   * - 零模型调用。
   */
  function searchOrCreateLabel({ text, type = 'document-label', setId = '', createIfNotFound = false, color = '#3b82f6' } = {}) {
    const clean = String(text ?? '').trim()
    if (!clean) throw vocabError('label_text_empty', '标签查询词不能为空', 400)
    if (!VALID_LABEL_TYPES.has(type)) throw vocabError('label_type_invalid', `非法标签类型: ${type}`, 400)
    checkPerm(createIfNotFound ? 'edit' : 'view')

    const lower = clean.toLowerCase()
    const rows = db.prepare('SELECT * FROM annotation_label WHERE type = ? AND disabled = 0 ORDER BY text').all(type)
    const candidates = rows
      .filter((r) => String(r.text).toLowerCase().includes(lower))
      .map((r) => ({ id: r.id, text: r.text, type: r.type, exact: String(r.text).toLowerCase() === lower }))

    const exact = candidates.find((c) => c.exact)
    if (exact || !createIfNotFound) {
      return {
        ok: true,
        candidates,
        selected: exact || null,
        created: false,
        modelCalled: false,
      }
    }

    const createdRes = createLabel({ text: clean, type, color, setId })
    return {
      ok: true,
      candidates: [{ id: createdRes.label.id, text: createdRes.label.text, type: createdRes.label.type, exact: true }],
      selected: createdRes.label,
      created: createdRes.created,
      modelCalled: false,
    }
  }

  function bindDocumentLabel({ docId, labelId, setId = '', targetKind = 'document' }) {
    checkPerm('edit')
    const lbl = db.prepare('SELECT * FROM annotation_label WHERE id = ?').get(String(labelId))
    if (!lbl) throw vocabError('label_not_found', `标签不存在: ${labelId}`, 404)
    if (targetKind === 'span' && RELATION_LABEL_TYPES.has(lbl.type)) {
      throw vocabError('label_type_mismatch', `关系标签（${lbl.type}）不能绑定为 span 标签`, 400)
    }
    const id = `dl_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
    db.prepare('INSERT INTO document_label (id, doc_id, label_id, set_id, target_kind, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, String(docId), lbl.id, String(setId || ''), String(targetKind || 'document'), Date.now())
    return { bindingId: id, docId: String(docId), labelId: lbl.id, setId: String(setId || ''), targetKind }
  }

  function listDocumentLabels(docId) {
    return db.prepare(`
      SELECT dl.id AS binding_id, dl.doc_id, dl.label_id, dl.set_id, dl.target_kind, dl.created_at,
             l.text, l.type, l.color, l.disabled
      FROM document_label dl JOIN annotation_label l ON l.id = dl.label_id
      WHERE dl.doc_id = ? ORDER BY dl.created_at ASC
    `).all(String(docId)).map((r) => ({
      bindingId: r.binding_id,
      docId: r.doc_id,
      labelId: r.label_id,
      setId: r.set_id,
      targetKind: r.target_kind,
      text: r.text,
      type: r.type,
      color: r.color,
      disabled: Boolean(r.disabled),
    }))
  }

  /**
   * 文档目录索引写入（A0913，机械移植自 OpenContracts document_indexing.py:create_document_index）：
   * - 校验父下标范围、自环、环（任一非法零部分落库）；
   * - exact_string 命中多处且未给 occurrence/pageToken 时返回 ambiguous 候选列表（绝不默认锚第一处）；
   * - 同事务写入 index_item 表。
   */
  function createDocumentIndex(docId, entries = [], { revision = 1, text = '' } = {}) {
    checkPerm('edit')
    if (!Array.isArray(entries) || entries.length === 0) {
      throw vocabError('index_entries_empty', '索引条目不能为空', 400)
    }

    // 1. 父下标范围、自环与循环检查
    for (let i = 0; i < entries.length; i += 1) {
      const p = entries[i].parentIndex ?? entries[i].parent_index
      if (p === undefined || p === null || p === -1) continue
      if (!Number.isInteger(p) || p < 0 || p >= entries.length) {
        return { ok: false, code: 'index_parent_out_of_range', error: `第 ${i} 项 parentIndex 越界: ${p}` }
      }
      if (p === i) {
        return { ok: false, code: 'index_parent_self_loop', error: `第 ${i} 项 parentIndex 指向自身` }
      }
    }
    const levels = new Array(entries.length).fill(0)
    for (let i = 0; i < entries.length; i += 1) {
      const visited = new Set([i])
      let cur = entries[i].parentIndex ?? entries[i].parent_index
      let depth = 0
      while (cur !== undefined && cur !== null && cur !== -1) {
        if (visited.has(cur)) {
          return { ok: false, code: 'index_parent_cycle', error: `检测到目录树循环引用（节点 ${i}）` }
        }
        visited.add(cur)
        depth += 1
        cur = entries[cur].parentIndex ?? entries[cur].parent_index
      }
      levels[i] = depth
    }

    // 2. exact_string 锚定检查（重复文本必须给 occurrence 或 pageToken）
    const anchored = []
    const srcText = String(text || '')
    for (let i = 0; i < entries.length; i += 1) {
      const e = entries[i]
      const needle = String(e.exactString ?? e.exact_string ?? '')
      let spanStart = e.spanStart ?? null
      let spanEnd = e.spanEnd ?? null
      const occ = e.occurrence !== undefined && e.occurrence !== null ? Number(e.occurrence) : null
      const pageToken = String(e.pageToken ?? e.page_token ?? '')

      if (needle && srcText) {
        const hits = []
        let pos = 0
        while (pos <= srcText.length - needle.length) {
          const at = srcText.indexOf(needle, pos)
          if (at < 0) break
          hits.push({ occurrence: hits.length + 1, start: at, end: at + needle.length })
          pos = at + Math.max(needle.length, 1)
        }
        if (hits.length > 1 && occ === null && !pageToken) {
          return {
            ok: false,
            code: 'index_anchor_ambiguous',
            error: `文本「${needle}」出现 ${hits.length} 次，请指定 occurrence 或 pageToken`,
            entryIndex: i,
            candidates: hits,
          }
        }
        if (hits.length >= 1) {
          const chosen = occ !== null ? hits[occ - 1] : hits[0]
          if (!chosen) {
            return { ok: false, code: 'index_occurrence_out_of_range', error: `occurrence=${occ} 超出命中数 ${hits.length}` }
          }
          spanStart = chosen.start
          spanEnd = chosen.end
        }
      }
      anchored.push({
        id: `idx_${Math.random().toString(36).slice(2, 10)}${i}`,
        title: String(e.title || needle || `条目${i + 1}`),
        exactString: needle,
        occurrence: occ ?? 1,
        pageToken,
        spanStart,
        spanEnd,
        level: levels[i],
        parentIndex: e.parentIndex ?? e.parent_index ?? null,
      })
    }

    // 3. 同事务写入 index_item
    const now = Date.now()
    db.exec('BEGIN IMMEDIATE')
    try {
      const ins = db.prepare(`
        INSERT INTO index_item (id, doc_id, revision, parent_id, title, exact_string, occurrence, page_token, span_start, span_end, level, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      for (const item of anchored) {
        const parentId = item.parentIndex !== null && item.parentIndex !== -1 ? anchored[item.parentIndex].id : null
        ins.run(item.id, String(docId), Number(revision), parentId, item.title, item.exactString, item.occurrence, item.pageToken, item.spanStart, item.spanEnd, item.level, now)
      }
      db.exec('COMMIT')
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw err
    }
    return {
      ok: true,
      docId: String(docId),
      revision: Number(revision),
      items: anchored.map((a) => ({
        id: a.id,
        title: a.title,
        level: a.level,
        pageToken: a.pageToken,
        occurrence: a.occurrence,
        spanStart: a.spanStart,
        spanEnd: a.spanEnd,
        parentId: a.parentIndex !== null && a.parentIndex !== -1 ? anchored[a.parentIndex].id : null,
      })),
    }
  }

  return {
    ANNOTATION_LABEL_TYPES,
    listLabels,
    createLabel,
    updateLabel,
    deleteOrDisableLabel,
    listLabelsets,
    createLabelset,
    setDefaultLabelset,
    searchOrCreateLabel,
    bindDocumentLabel,
    listDocumentLabels,
    createDocumentIndex,
  }
}
