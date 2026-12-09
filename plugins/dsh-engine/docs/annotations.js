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

/** 具名失败：code 进响应体 code 字段，docsStatus 决定 HTTP 状态。 */
const annotationError = (code, message, status = 400) =>
  Object.assign(new Error(message), { name: code, docsStatus: status })

const str = (value) => (typeof value === 'string' ? value.trim() : '')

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
      "SELECT id FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND kind = 'user'",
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
      "SELECT * FROM doc_annotations WHERE document_id = ? AND revision = ? AND kind = 'user' ORDER BY created_at, id",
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
      row = db.prepare('SELECT * FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ?')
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
    const row = db.prepare("SELECT * FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND kind = 'user'")
      .get(document.id, revisionNumber, annotationId)
    return { ok: true, annotation: toAnnotation(row) }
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
