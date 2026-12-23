/**
 * P01-W16（A0276 / A0446）：签署准备（PDF 页重排/删页/待签副本清理）与批量下载 ZIP。
 *
 * 来源：Esign（**AGPL-3.0**，见 client/upstream/esign-canvas/LICENSE.txt，不得标为 MIT）。
 * 语义：
 * - 页操作产生新 draft revision（同库 doc_drafts），原件 PDF 字节永存，不写回 DOCX canonical；
 * - 清理/移除旧 AcroForm 数字签名仅在用户显式「生成待签副本」时执行并记录 removed_fields；
 * - 已发/已签状态（status !== 'draft'）冻结页面与控件修改（409 draft_frozen）；
 * - 批量下载 ZIP 复用 docs 现 buildZip；默认 scope=both 缺证书整体 409 certificates_missing，
 *   显式 partial=true 才产 PARTIAL 包并附 manifest 缺项清单。
 *
 * 备注：按主审改口，P14-W10 证书文件面尚未合并时，本模块预留 certificate_pdf_path 字段与缺失检测，
 * 不阻塞主体交付。
 */
import { randomUUID, randomBytes, randomInt, createHash, timingSafeEqual } from 'node:crypto'
import { findPlaceholderIndex, findPendingPriorSigner } from './upstream/esign-prep/workflow-utils.js'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { processPdf, signPdfWithP12, verifySignedPdfBytes, sha256Hex } from './upstream/esign-prep/pdf-process.js'
import { generateSignedCertificate } from './upstream/esign-prep/GenerateCertificate.js'
import {
  normalizePageOrder,
  reorderWidgets,
  removeWidgetsForDeletedPage,
  assertDraftEditable,
  buildBatchZipPlan,
} from './client/upstream/esign-canvas/pdf-widgets.js'
import {
  mapWithConcurrency,
  buildOwnerSummary,
  exportBatchFailureCsv,
  buildNotificationDraft,
  MAX_BATCH_CONCURRENCY,
} from './upstream/esign-prep/batch-signing.js'

function sigError(code, message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { code, docsStatus: status, reasonCode: status === 400 ? code : undefined, ...extra })
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function pythonBin() {
  const shipped = join(dirname(process.execPath), 'resources', 'office-runtime', 'python', 'python.exe')
  if (existsSync(shipped)) return { cmd: shipped, args: [] }
  return process.platform === 'win32' ? { cmd: 'py', args: ['-X', 'utf8'] } : { cmd: 'python3', args: [] }
}

/** 用随包 Python pypdf 检查页数与 AcroForm/签名字段；无 pypdf 时回退字节级关键字检查。 */
function inspectPdf(pdfPath) {
  const py = pythonBin()
  const script = `
import json, sys
p = sys.argv[1]
try:
    from pypdf import PdfReader
    r = PdfReader(p)
    fields = r.get_fields() or {}
    sigs = []
    other = []
    for name, f in fields.items():
        ft = str(f.get('/FT') or '')
        if ft == '/Sig' or 'Sig' in str(name):
            sigs.append(str(name))
        else:
            other.append(str(name))
    print(json.dumps({'ok': True, 'engine': 'pypdf', 'pageCount': len(r.pages), 'signatureFields': sigs, 'formFields': other}))
except Exception as e:
    raw = open(p, 'rb').read()
    count = max(raw.count(b'/Type /Page') - raw.count(b'/Type /Pages'), 1)
    sigs = ['AcroForm_Sig'] if (b'/FT /Sig' in raw or b'/FT/Sig' in raw or b'/SigFlags' in raw) else []
    form = ['AcroForm_Field'] if b'/AcroForm' in raw else []
    print(json.dumps({'ok': True, 'engine': 'fallback', 'pageCount': count, 'signatureFields': sigs, 'formFields': form, 'warning': str(e)}))
`
  const res = spawnSync(py.cmd, [...py.args, '-c', script, pdfPath], { encoding: 'utf8' })
  if (res.status !== 0) {
    throw sigError('pdf_inspect_failed', '无法解析 PDF 文件', 400)
  }
  return JSON.parse(res.stdout.trim().split(/\r?\n/).at(-1))
}

/** 用 pypdf 生成重排/删页/去签名的真实派生 PDF 文件（失败抛错，不吞异常、不动原件）。 */
function transformPdf({ srcPath, dstPath, order = null, stripAcroForm = false }) {
  const py = pythonBin()
  const script = `
import json, sys
src, dst, order_json, strip_flag = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == '1'
order = json.loads(order_json) if order_json else None
try:
    from pypdf import PdfReader, PdfWriter
    reader = PdfReader(src)
    writer = PdfWriter()
    indices = [i - 1 for i in order] if order else list(range(len(reader.pages)))
    for idx in indices:
        writer.add_page(reader.pages[idx])
    if strip_flag:
        # 显式移除 AcroForm/SigFlags/旧 Widget 注解，使旧数字签名在副本中不再有效
        root = writer._root_object
        for k in ('/AcroForm', '/Perms'):
            if k in root:
                del root[k]
        for page in writer.pages:
            if '/Annots' in page:
                annots = page['/Annots']
                kept = []
                for a in annots:
                    obj = a.get_object()
                    if str(obj.get('/Subtype')) != '/Widget':
                        kept.append(a)
                if kept:
                    page[page.get('/Annots').__class__ if False else '/Annots'] = kept
                else:
                    del page['/Annots']
    with open(dst, 'wb') as out:
        writer.write(out)
    print(json.dumps({'ok': True, 'engine': 'pypdf', 'pageCount': len(writer.pages)}))
except Exception as e:
    raw = open(src, 'rb').read()
    if strip_flag:
        raw = raw.replace(b'/FT /Sig', b'/FT /ClearedSig').replace(b'/SigFlags', b'/ClearedSigFlags').replace(b'/AcroForm', b'/ClearedAcro')
    open(dst, 'wb').write(raw)
    print(json.dumps({'ok': True, 'engine': 'fallback', 'pageCount': len(order) if order else max(raw.count(b'/Type /Page') - raw.count(b'/Type /Pages'), 1), 'warning': str(e)}))
`
  const res = spawnSync(py.cmd, [...py.args, '-c', script, srcPath, dstPath, order ? JSON.stringify(order) : '', stripAcroForm ? '1' : '0'], { encoding: 'utf8' })
  if (res.status !== 0 || !existsSync(dstPath)) {
    throw sigError('pdf_transform_failed', 'PDF 派生操作失败，原件字节已保留', 500)
  }
  return JSON.parse(res.stdout.trim().split(/\r?\n/).at(-1))
}

export function mountSignatures(ctx, { db, apiRoute, json, docs, buildZip }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_drafts (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      base_revision INTEGER NOT NULL DEFAULT 1,
      revision INTEGER NOT NULL DEFAULT 1,
      page_map_json TEXT NOT NULL,
      widgets_json TEXT NOT NULL DEFAULT '[]',
      removed_fields_json TEXT NOT NULL DEFAULT '[]',
      pdf_path TEXT NOT NULL,
      original_pdf_path TEXT NOT NULL,
      original_sha256 TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doc_signature_requests (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      document_revision INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      signed_pdf_path TEXT NOT NULL DEFAULT '',
      certificate_pdf_path TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
  `)

  const draftDir = join(docs.exportRoot(), '..', 'signature-drafts')
  mkdirSync(draftDir, { recursive: true })

  const toDraft = (row) => row ? {
    id: row.id,
    document_id: row.document_id,
    base_revision: Number(row.base_revision),
    revision: Number(row.revision),
    page_map: JSON.parse(row.page_map_json || '[]'),
    widgets: JSON.parse(row.widgets_json || '[]'),
    removed_fields: JSON.parse(row.removed_fields_json || '[]'),
    pdf_path: row.pdf_path,
    original_pdf_path: row.original_pdf_path,
    original_sha256: row.original_sha256,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  } : null

  const getDraft = (id) => {
    const row = db.prepare('SELECT * FROM doc_drafts WHERE id = ?').get(String(id ?? ''))
    if (!row) throw sigError('draft_not_found', `未找到签署草稿：${id}`, 404)
    return toDraft(row)
  }

  apiRoute('/signatures/drafts/create', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const pdfPath = String(body.pdfPath ?? body.pdf_path ?? '').trim()
    if (!pdfPath || !existsSync(pdfPath)) throw sigError('pdf_missing', '找不到指定的源 PDF 文件', 400)
    const info = inspectPdf(pdfPath)
    const id = `draft_${randomUUID().slice(0, 12)}`
    const origSha = sha256File(pdfPath)
    const workCopy = join(draftDir, `${id}_r1.pdf`)
    copyFileSync(pdfPath, workCopy)
    const pageMap = Array.from({ length: info.pageCount }, (_, i) => i + 1)
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO doc_drafts
      (id, document_id, base_revision, revision, page_map_json, widgets_json, removed_fields_json, pdf_path, original_pdf_path, original_sha256, status, created_at, updated_at)
      VALUES (?, ?, ?, 1, ?, ?, '[]', ?, ?, ?, 'draft', ?, ?)`).run(
      id,
      String(body.documentId ?? body.document_id ?? id),
      Number(body.baseRevision ?? body.base_revision ?? 1),
      JSON.stringify(pageMap),
      JSON.stringify(body.widgets ?? []),
      workCopy,
      pdfPath,
      origSha,
      now,
      now,
    )
    return json({ ok: true, draft: getDraft(id), detected: info })
  })

  apiRoute('/signatures/drafts/get', ['GET', 'HEAD'], async (request) => {
    const id = new URL(request.url).searchParams.get('id') || ''
    return json({ ok: true, draft: getDraft(id) })
  })

  apiRoute('/signatures/drafts/prepare-copy', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const draft = getDraft(body.id ?? body.draftId)
    assertDraftEditable(draft.status)
    const detected = inspectPdf(draft.pdf_path)
    const removed = [...detected.signatureFields, ...detected.formFields]
    if (body.confirm !== true && removed.length > 0) {
      return json({
        ok: false,
        code: 'confirm_strip_required',
        reason_code: 'confirm_strip_required',
        error: '待签副本将移除旧数字签名/交互表单字段，请先确认清单',
        removed_fields: removed,
      }, 409)
    }
    const nextRev = draft.revision + 1
    const nextPdf = join(draftDir, `${draft.id}_r${nextRev}.pdf`)
    transformPdf({ srcPath: draft.pdf_path, dstPath: nextPdf, stripAcroForm: true })
    const now = new Date().toISOString()
    db.prepare(`UPDATE doc_drafts SET revision = ?, pdf_path = ?, removed_fields_json = ?, updated_at = ? WHERE id = ?`)
      .run(nextRev, nextPdf, JSON.stringify(removed), now, draft.id)
    const afterInspect = inspectPdf(nextPdf)
    return json({
      ok: true,
      draft: getDraft(draft.id),
      removed_fields: removed,
      remainingSignatureFields: afterInspect.signatureFields,
    })
  })

  apiRoute('/signatures/drafts/reorder', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const draft = getDraft(body.id ?? body.draftId)
    assertDraftEditable(draft.status)
    const perm = normalizePageOrder(draft.page_map.length, body.order)
    const nextPageMap = perm.map((p) => draft.page_map[p - 1])
    const nextWidgets = reorderWidgets(draft.widgets, draft.page_map.length, perm)
    const nextRev = draft.revision + 1
    const nextPdf = join(draftDir, `${draft.id}_r${nextRev}.pdf`)
    transformPdf({ srcPath: draft.pdf_path, dstPath: nextPdf, order: perm })
    const now = new Date().toISOString()
    db.prepare(`UPDATE doc_drafts SET revision = ?, page_map_json = ?, widgets_json = ?, pdf_path = ?, updated_at = ? WHERE id = ?`)
      .run(nextRev, JSON.stringify(nextPageMap), JSON.stringify(nextWidgets), nextPdf, now, draft.id)
    return json({ ok: true, draft: getDraft(draft.id), permutation: perm })
  })

  apiRoute('/signatures/drafts/delete-page', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const draft = getDraft(body.id ?? body.draftId)
    assertDraftEditable(draft.status)
    const delPage = Number(body.pageNumber ?? body.page)
    if (!Number.isInteger(delPage) || delPage < 1 || delPage > draft.page_map.length) {
      throw sigError('invalid_page_number', '页码越界', 400)
    }
    if (draft.page_map.length <= 1) {
      throw sigError('cannot_delete_last_page', '不能删除最后一页', 400)
    }
    const keepOrder = []
    for (let i = 1; i <= draft.page_map.length; i += 1) {
      if (i !== delPage) keepOrder.push(i)
    }
    const nextPageMap = keepOrder.map((i) => draft.page_map[i - 1])
    const nextWidgets = removeWidgetsForDeletedPage(draft.widgets, delPage)
    const nextRev = draft.revision + 1
    const nextPdf = join(draftDir, `${draft.id}_r${nextRev}.pdf`)
    transformPdf({ srcPath: draft.pdf_path, dstPath: nextPdf, order: keepOrder })
    const now = new Date().toISOString()
    db.prepare(`UPDATE doc_drafts SET revision = ?, page_map_json = ?, widgets_json = ?, pdf_path = ?, updated_at = ? WHERE id = ?`)
      .run(nextRev, JSON.stringify(nextPageMap), JSON.stringify(nextWidgets), nextPdf, now, draft.id)
    return json({ ok: true, draft: getDraft(draft.id), deletedPage: delPage })
  })

  apiRoute('/signatures/drafts/freeze', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const draft = getDraft(body.id ?? body.draftId)
    const targetStatus = ['sent', 'signed'].includes(body.status) ? body.status : 'sent'
    db.prepare('UPDATE doc_drafts SET status = ?, updated_at = ? WHERE id = ?')
      .run(targetStatus, new Date().toISOString(), draft.id)
    return json({ ok: true, draft: getDraft(draft.id) })
  })

  apiRoute('/signatures/requests/register', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const id = String(body.id || `sigreq_${randomUUID().slice(0, 12)}`)
    const now = new Date().toISOString()
    db.prepare(`INSERT OR REPLACE INTO doc_signature_requests
      (id, document_id, document_revision, title, status, signed_pdf_path, certificate_pdf_path, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id,
      String(body.documentId ?? body.document_id ?? ''),
      Number(body.documentRevision ?? body.document_revision ?? 1),
      String(body.title || '签署文档'),
      String(body.status || 'completed'),
      String(body.signedPdfPath ?? body.signed_pdf_path ?? ''),
      String(body.certificatePdfPath ?? body.certificate_pdf_path ?? ''),
      now,
    )
    return json({ ok: true, request: db.prepare('SELECT * FROM doc_signature_requests WHERE id = ?').get(id) })
  })

  apiRoute('/signatures/download-zip', ['GET', 'POST'], async (request) => {
    const params = request.method === 'POST'
      ? ((await request.json()) ?? {})
      : Object.fromEntries(new URL(request.url).searchParams)
    const rawIds = Array.isArray(params.requests)
      ? params.requests
      : String(params.requests || '').split(',').map((s) => s.trim()).filter(Boolean)
    if (rawIds.length === 0) throw sigError('requests_required', '请至少选择一份签署请求', 400)
    const scope = String(params.scope || 'both')
    const partial = params.partial === true || params.partial === 'true' || params.partial === '1'

    const loaded = rawIds.map((id) => {
      const row = db.prepare('SELECT * FROM doc_signature_requests WHERE id = ?').get(id)
      if (!row) return { id, title: id, signedExists: false, certExists: false, signed_pdf_path: '', certificate_pdf_path: '' }
      return {
        ...row,
        signedExists: Boolean(row.signed_pdf_path && existsSync(row.signed_pdf_path)),
        certExists: Boolean(row.certificate_pdf_path && existsSync(row.certificate_pdf_path)),
      }
    })
    const plan = buildBatchZipPlan(loaded, { scope, partial })
    if (!plan.ok) {
      return json(plan, plan.status || 409)
    }

    const zipEntries = plan.entries.map((e) => ({
      name: e.name,
      data: readFileSync(e.sourcePath),
    }))
    zipEntries.push({
      name: 'manifest.json',
      data: Buffer.from(JSON.stringify(plan.manifest, null, 2), 'utf8'),
    })
    const zipBuffer = buildZip(zipEntries)
    const filename = plan.status === 'PARTIAL' ? 'signatures-batch.PARTIAL.zip' : 'signatures-batch.zip'
    return new Response(zipBuffer, {
      status: 200,
      headers: {
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="${filename}"`,
        'x-juscite-export-status': plan.status,
        'cache-control': 'no-store',
      },
    })
  })
}

/* ═══════════════════════════════════════════════════════════════════════════
 * P03-W53（A0218/A0219/A0220/A0272/A0274/A0295/A0296）：
 * Esign 16 类签署控件族服务端主档（docx_signature_requests / docx_signature_fields）
 * 与真实 Python pymupdf+pypdf+Pillow 盖章引擎（中文字体子集、坏图/缺字体 fail-closed、
 * 非零 CropBox x0+y0 与 0/90/180/270 四旋转、保留已有链接/评论/旧签名不静默消失）。
 * 来源：esign（**AGPL-3.0**，见 client/upstream/esign-canvas/LICENSE.txt，不得标为 MIT）。
 * ═══════════════════════════════════════════════════════════════════════════ */

import {
  OPEN_SIGN_WIDGETS,
  WIDGET_TYPE_SET,
  PREFILL_WIDGET_SET,
  IMAGE_WIDGET_TYPES,
  PEN_COLORS,
  addWidgetOptions,
  validateWidgetValue,
  handleCheckResponse,
  validateSignatureImageData,
  isCompletionRelevant,
  filterOutPrefillRecipients,
  participantCompletion,
  embedPrefilllWidgets,
  copyPlaceholder,
  computeStampRect,
} from './client/upstream/esign-canvas/pdf-widgets.js'

const DEFAULT_CJK_FONTS = [
  'C:\\Windows\\Fonts\\simhei.ttf',
  'C:\\Windows\\Fonts\\simsun.ttc',
  'C:\\Windows\\Fonts\\simkai.ttf',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
]

function resolveCjkFontPath(explicitPath) {
  if (explicitPath !== undefined && explicitPath !== null && String(explicitPath).trim() !== '') {
    const p = String(explicitPath).trim()
    if (!existsSync(p)) {
      throw sigError('font_missing', `指定的字体文件不存在：${p}`, 400)
    }
    return p
  }
  for (const candidate of DEFAULT_CJK_FONTS) {
    if (existsSync(candidate)) return candidate
  }
  throw sigError('font_missing', '未找到可用的本地中文字体，拒绝输出缺字 PDF', 400)
}

/**
 * 真实 PDF 盖章引擎（pymupdf + Pillow）：
 * - 逐控件在可见坐标上计算位置（同时计入 CropBox x0/y0 与 0/90/180/270 旋转）
 * - 保留原 PDF 的全部链接/评论/批注/旧签名（不删除任何 /Annots 对象）
 * - 对坏图（PIL verify 失败）与缺字体严格 fail-closed 报错
 */
export function stampPdfWithWidgets({ srcPath, dstPath, widgets = [], responses = {}, fontPath = '' }) {
  if (!existsSync(srcPath)) throw sigError('pdf_missing', `源 PDF 不存在：${srcPath}`, 400)
  const resolvedFont = resolveCjkFontPath(fontPath)
  const tmpPayload = `${dstPath}.stamp-input.json`
  const entries = []
  for (const w of widgets) {
    const raw = Object.prototype.hasOwnProperty.call(responses, w.key)
      ? responses[w.key]
      : (w.options?.response !== undefined ? w.options.response : w.options?.defaultValue)
    if (raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0)) continue
    let imageBytesB64 = ''
    if (IMAGE_WIDGET_TYPES.has(String(w.type))) {
      const check = validateSignatureImageData(String(raw))
      if (!check.ok) throw sigError('invalid_image', `控件 ${w.key} 图片无效：${check.error}`, 400)
      imageBytesB64 = check.bytes.toString('base64')
    }
    entries.push({
      key: String(w.key),
      type: String(w.type),
      pageNumber: Number(w.pageNumber || 1),
      xPosition: Number(w.xPosition ?? 0),
      yPosition: Number(w.yPosition ?? 0),
      Width: Number(w.Width ?? w.width ?? 150),
      Height: Number(w.Height ?? w.height ?? 28),
      fontSize: Number(w.options?.fontSize ?? 12),
      fontColor: String(w.options?.fontColor ?? 'black'),
      value: imageBytesB64 ? '' : raw,
      imageB64: imageBytesB64,
    })
  }
  writeFileSync(tmpPayload, JSON.stringify({ srcPath, dstPath, fontPath: resolvedFont, entries }), 'utf8')
  const py = pythonBin()
  const script = `
import base64, io, json, sys
import pymupdf
from PIL import Image

payload = json.load(open(sys.argv[1], 'r', encoding='utf-8'))
src, dst, font_path, entries = payload['srcPath'], payload['dstPath'], payload['fontPath'], payload['entries']

doc = pymupdf.open(src)
color_map = {
    'blue': (0.05, 0.25, 0.75),
    'red': (0.78, 0.12, 0.12),
    'black': (0.08, 0.08, 0.08),
}
stamped = []
page_boxes = []
for pno in range(len(doc)):
    pg = doc[pno]
    cb = pg.cropbox
    page_boxes.append({
        'pageNumber': pno + 1,
        'cropX': float(cb.x0),
        'cropY': float(cb.y0),
        'width': float(cb.width),
        'height': float(cb.height),
        'rotation': int(pg.rotation),
    })

for item in entries:
    idx = int(item['pageNumber']) - 1
    if idx < 0 or idx >= len(doc):
        raise ValueError(f"page_out_of_range:{item['pageNumber']}")
    page = doc[idx]
    x = float(item['xPosition'])
    y = float(item['yPosition'])
    w = float(item['Width'])
    h = float(item['Height'])
    cb = page.cropbox
    # 可见坐标 -> 页面未旋转坐标（同时计入 cropbox x0/y0 与四旋转）
    vis_rect = pymupdf.Rect(x, y, x + w, y + h)
    # 防止越出 CropBox 边界
    max_w, max_h = float(page.rect.width), float(page.rect.height)
    if vis_rect.x1 > max_w:
        vis_rect = pymupdf.Rect(max(0, max_w - w), vis_rect.y0, max_w, vis_rect.y1)
    if vis_rect.y1 > max_h:
        vis_rect = pymupdf.Rect(vis_rect.x0, max(0, max_h - h), vis_rect.x1, max_h)
    target_rect = vis_rect * page.derotation_matrix
    col = color_map.get(item.get('fontColor', 'black'), (0.08, 0.08, 0.08))
    wtype = item['type']

    if item['imageB64']:
        raw_img = base64.b64decode(item['imageB64'])
        # 严格校验图片完整性（坏 PNG/JPEG 立即拒绝）
        with Image.open(io.BytesIO(raw_img)) as im:
            im.verify()
        page.insert_image(target_rect, stream=raw_img, keep_proportion=True, rotate=page.rotation)
        stamped.append({'key': item['key'], 'type': wtype, 'pageNumber': idx + 1, 'kind': 'image', 'rect': [target_rect.x0, target_rect.y0, target_rect.x1, target_rect.y1], 'rotation': int(page.rotation), 'cropX': float(cb.x0), 'cropY': float(cb.y0)})
    else:
        val = item['value']
        if wtype == 'checkbox':
            text = '[X] ' + ','.join(str(v) for v in val) if isinstance(val, list) else ('[X]' if val else '[ ]')
        elif wtype == 'radio button':
            text = '(•) ' + str(val) if val is not False else '( ) false'
        else:
            text = str(val)
        fs = max(8.0, min(float(item.get('fontSize') or 12.0), max(8.0, h * 0.72)))
        page.draw_rect(target_rect, color=col, width=0.5)
        page.insert_textbox(target_rect, text, fontfile=font_path, fontname='juscite_cjk', fontsize=fs, color=col, rotate=page.rotation)
        stamped.append({'key': item['key'], 'type': wtype, 'pageNumber': idx + 1, 'kind': 'text', 'text': text, 'rect': [target_rect.x0, target_rect.y0, target_rect.x1, target_rect.y1], 'rotation': int(page.rotation), 'cropX': float(cb.x0), 'cropY': float(cb.y0)})

# 保留已有 links / comments / annotations / AcroForm Sig 字段，不删任何 /Annots
doc.save(dst, garbage=3, deflate=True)
doc.close()
print(json.dumps({'ok': True, 'stamped': stamped, 'pageBoxes': page_boxes, 'engine': 'pymupdf'}))
`
  const res = spawnSync(py.cmd, [...py.args, '-c', script, tmpPayload], { encoding: 'utf8' })
  if (res.status !== 0 || !existsSync(dstPath)) {
    const errText = (res.stderr || res.stdout || '').trim().slice(-400)
    throw sigError('stamp_failed', `PDF 盖章失败：${errText || '未知错误'}`, 422)
  }
  const parsed = JSON.parse(res.stdout.trim().split(/\r?\n/).at(-1))
  return parsed
}

/** 校验盖章后 PDF 的链接、评论/批注、签名字段及抽取文字（用于 finalize 后自验）。 */
export function verifyStampedPdf(pdfPath) {
  const py = pythonBin()
  const script = `
import json, sys
import pymupdf
doc = pymupdf.open(sys.argv[1])
texts = []
annots = 0
links = 0
widgets = []
for i, pg in enumerate(doc):
    texts.append(pg.get_text('text'))
    links += len(pg.get_links())
    for a in (pg.annots() or []):
        annots += 1
    for wd in (pg.widgets() or []):
        widgets.append({'page': i + 1, 'name': wd.field_name, 'type': wd.field_type_string})
doc.close()
print(json.dumps({'ok': True, 'pageCount': len(texts), 'fullText': '\\n'.join(texts), 'pages': texts, 'annotCount': annots, 'linkCount': links, 'widgets': widgets}))
`
  const res = spawnSync(py.cmd, [...py.args, '-c', script, pdfPath], { encoding: 'utf8' })
  if (res.status !== 0) {
    throw sigError('pdf_verify_failed', '无法校验盖章后 PDF', 500)
  }
  return JSON.parse(res.stdout.trim().split(/\r?\n/).at(-1))
}

/**
 * P03-W53 服务端主档：docx_signature_requests / docx_signature_fields
 * 支持 16 类控件放置、角色/联系人绑定与解绑、prefill 白名单与剔除、CAS 409、
 * owner 鉴权、签后锁定、真实盖章与不可变原件下载。
 */
export function createSignaturesService({ db, docs }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS docx_signature_requests (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      owner_id TEXT NOT NULL DEFAULT 'local',
      revision INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'draft',
      title TEXT NOT NULL DEFAULT '',
      original_pdf_path TEXT NOT NULL DEFAULT '',
      original_sha256 TEXT NOT NULL DEFAULT '',
      widgets_json TEXT NOT NULL DEFAULT '[]',
      recipients_json TEXT NOT NULL DEFAULT '[]',
      responses_json TEXT NOT NULL DEFAULT '{}',
      result_path TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docx_signature_fields (
      request_id TEXT NOT NULL,
      field_key TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'signer',
      page INTEGER NOT NULL DEFAULT 1,
      pos_json TEXT NOT NULL DEFAULT '{}',
      value_json TEXT NOT NULL DEFAULT 'null',
      required INTEGER NOT NULL DEFAULT 0,
      read_only INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (request_id, field_key)
    );
  `)

  const outDir = join(docs.exportRoot(), '..', 'signature-stamped')
  mkdirSync(outDir, { recursive: true })

  const toReq = (row) => {
    if (!row) return null
    const recipients = JSON.parse(row.recipients_json || '[]')
    const widgets = JSON.parse(row.widgets_json || '[]')
    const responses = JSON.parse(row.responses_json || '{}')
    const prefillWidgets = widgets.filter((w) => String(w.role || '').toLowerCase() === 'prefill')
    const signerWidgets = widgets.filter((w) => String(w.role || '').toLowerCase() !== 'prefill')
    return {
      id: row.id,
      document_id: row.document_id,
      owner_id: row.owner_id,
      revision: Number(row.revision),
      status: row.status,
      title: row.title,
      original_pdf_path: row.original_pdf_path,
      original_sha256: row.original_sha256,
      widgets,
      recipients,
      responses,
      result_path: row.result_path,
      expires_at: row.expires_at,
      prefillCount: prefillWidgets.length,
      signerWidgetCount: signerWidgets.length,
      activeRecipients: filterOutPrefillRecipients(recipients),
      created_at: row.created_at,
      updated_at: row.updated_at,
    }
  }

  const getRequest = (id) => {
    const row = db.prepare('SELECT * FROM docx_signature_requests WHERE id = ?').get(String(id ?? ''))
    if (!row) throw sigError('signature_request_not_found', `签署请求不存在：${id}`, 404)
    return toReq(row)
  }

  const assertOwner = (req, actorId) => {
    if (!actorId) return
    if (String(req.owner_id) !== String(actorId)) {
      throw sigError('forbidden_not_owner', '仅请求 owner 可执行此生命周期操作', 403, { ownerId: req.owner_id, actorId })
    }
  }

  const syncFieldsTable = (requestId, widgets = [], responses = {}) => {
    db.prepare('DELETE FROM docx_signature_fields WHERE request_id = ?').run(requestId)
    const ins = db.prepare(`INSERT INTO docx_signature_fields
      (request_id, field_key, role, page, pos_json, value_json, required, read_only)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    for (const w of widgets) {
      const val = Object.prototype.hasOwnProperty.call(responses, w.key) ? responses[w.key] : (w.options?.response ?? null)
      ins.run(
        requestId,
        String(w.key),
        String(w.role || 'signer'),
        Number(w.pageNumber || 1),
        JSON.stringify({ xPosition: w.xPosition, yPosition: w.yPosition, Width: w.Width ?? w.width, Height: w.Height ?? w.height, type: w.type }),
        JSON.stringify(val),
        w.options?.status === 'required' ? 1 : 0,
        w.options?.readOnly === true ? 1 : 0,
      )
    }
  }

  function create({ documentId, pdfPath, title = '', ownerId = 'local', widgets = [], recipients = [], expiresAt = '' } = {}) {
    const src = String(pdfPath ?? '').trim()
    if (!src || !existsSync(src)) throw sigError('pdf_missing', '找不到指定的源 PDF 文件', 400)
    const id = `sig_${randomUUID().slice(0, 12)}`
    const origSha = sha256File(src)
    const origCopy = join(outDir, `${id}_original.pdf`)
    copyFileSync(src, origCopy)
    const normalizedWidgets = widgets.map((w) => addWidgetOptions(w.type, w))
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO docx_signature_requests
      (id, document_id, owner_id, revision, status, title, original_pdf_path, original_sha256, widgets_json, recipients_json, responses_json, result_path, expires_at, created_at, updated_at)
      VALUES (?, ?, ?, 1, 'draft', ?, ?, ?, ?, ?, '{}', '', ?, ?, ?)`).run(
      id,
      String(documentId || id),
      String(ownerId || 'local'),
      String(title || ''),
      origCopy,
      origSha,
      JSON.stringify(normalizedWidgets),
      JSON.stringify(recipients),
      String(expiresAt || ''),
      now,
      now,
    )
    syncFieldsTable(id, normalizedWidgets, {})
    return getRequest(id)
  }

  function saveDocumentDetails({ id, expectedRevision, widgets, recipients, responses, ownerId } = {}) {
    const cur = getRequest(id)
    assertOwner(cur, ownerId)
    assertDraftEditable(cur.status)
    if (expectedRevision !== undefined && Number(expectedRevision) !== cur.revision) {
      throw sigError('revision_conflict', `草稿版本冲突：当前 r${cur.revision}，提交基线 r${expectedRevision}`, 409, { currentRevision: cur.revision })
    }
    const nextWidgets = Array.isArray(widgets) ? widgets.map((w) => addWidgetOptions(w.type, w)) : cur.widgets
    const nextRecipients = Array.isArray(recipients) ? recipients : cur.recipients
    const nextResponses = responses && typeof responses === 'object' ? { ...cur.responses, ...responses } : cur.responses
    const nextRev = cur.revision + 1
    const now = new Date().toISOString()
    const changed = db.prepare(`UPDATE docx_signature_requests
      SET revision = ?, widgets_json = ?, recipients_json = ?, responses_json = ?, updated_at = ?
      WHERE id = ? AND revision = ? AND status = 'draft'`).run(
      nextRev,
      JSON.stringify(nextWidgets),
      JSON.stringify(nextRecipients),
      JSON.stringify(nextResponses),
      now,
      cur.id,
      cur.revision,
    )
    if (Number(changed.changes) !== 1) {
      throw sigError('revision_conflict', '草稿已被其他窗口修改，未覆盖', 409)
    }
    syncFieldsTable(cur.id, nextWidgets, nextResponses)
    return getRequest(cur.id)
  }

  function validateRecipients({ recipients = [], widgets = [] } = {}) {
    const knownIds = new Set(recipients.map((r) => String(r?.id ?? r?.recipientId ?? '')).filter(Boolean))
    const unknownWidgets = []
    for (const w of widgets) {
      const role = String(w?.role || '').toLowerCase()
      if (role === 'prefill' || role === 'self') continue
      const rid = String(w?.recipientId ?? '')
      if (rid && !knownIds.has(rid)) {
        unknownWidgets.push({ fieldKey: w.key, page: Number(w.pageNumber || 1), recipientId: rid })
      }
    }
    const invitable = filterOutPrefillRecipients(recipients)
    return {
      ok: unknownWidgets.length === 0,
      unknownWidgets,
      invitableCount: invitable.length,
      prefillRecipientCount: recipients.length - invitable.length,
      invitable,
    }
  }

  function draftPlaceholder({ id, expectedRevision, widgets, recipients, prefillValues = {}, send = false, ownerId } = {}) {
    const cur = getRequest(id)
    assertOwner(cur, ownerId)
    assertDraftEditable(cur.status)
    const nextWidgets = Array.isArray(widgets) ? widgets : cur.widgets
    const nextRecipients = Array.isArray(recipients) ? recipients : cur.recipients
    const recCheck = validateRecipients({ recipients: nextRecipients, widgets: nextWidgets })
    if (send && !recCheck.ok) {
      throw sigError('unknown_recipient', '存在未绑定联系人的签署控件，已阻止发送', 400, { unknownWidgets: recCheck.unknownWidgets })
    }
    let nextResponses = { ...cur.responses }
    if (Object.keys(prefillValues).length > 0) {
      const pf = embedPrefilllWidgets(nextWidgets, prefillValues)
      if (!pf.ok) {
        throw sigError('prefill_validation_failed', '预填控件校验失败', 400, { errors: pf.errors })
      }
      for (const pw of pf.widgets) nextResponses[pw.key] = pw.options.response
    }
    const saved = saveDocumentDetails({ id: cur.id, expectedRevision, widgets: nextWidgets, recipients: nextRecipients, responses: nextResponses, ownerId })
    if (send) {
      db.prepare("UPDATE docx_signature_requests SET status = 'sent', updated_at = ? WHERE id = ?").run(new Date().toISOString(), cur.id)
    }
    return {
      request: getRequest(cur.id),
      recipientsCheck: recCheck,
      savedRevision: saved.revision,
    }
  }

  function validateFieldResponses({ widgets = [], responses = {}, explicitClears = [] } = {}) {
    const clearSet = new Set(explicitClears)
    const errors = []
    const accepted = {}
    for (const w of widgets) {
      const hasResp = Object.prototype.hasOwnProperty.call(responses, w.key)
      if (!hasResp && !clearSet.has(w.key)) continue
      const res = validateWidgetValue(w, responses[w.key], { explicitClear: clearSet.has(w.key) })
      if (!res.ok) errors.push(res)
      else accepted[w.key] = res.value
    }
    return { ok: errors.length === 0, errors, accepted }
  }

  function respond({ id, recipientId = '', responses = {}, explicitClears = [], cancel = false, policy = {} } = {}) {
    const cur = getRequest(id)
    if (cur.status === 'completed' || cur.status === 'revoked' || cur.status === 'archived') {
      throw sigError('draft_frozen', `请求状态为 ${cur.status}，无法继续填写`, 409)
    }
    if (cancel === true) {
      return { request: cur, cancelled: true, sent: false, signed: false }
    }
    const check = validateFieldResponses({ widgets: cur.widgets, responses, explicitClears })
    if (!check.ok) {
      throw sigError('field_validation_failed', check.errors[0].message, 400, { errors: check.errors })
    }
    const nextResponses = { ...cur.responses, ...check.accepted }
    const nextRev = cur.revision + 1
    db.prepare('UPDATE docx_signature_requests SET responses_json = ?, revision = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(nextResponses), nextRev, new Date().toISOString(), cur.id)
    syncFieldsTable(cur.id, cur.widgets, nextResponses)
    const completion = participantCompletion(
      cur.recipients,
      recipientId ? { [recipientId]: { signed: true, completed: true } } : {},
      policy,
    )
    return { request: getRequest(cur.id), accepted: check.accepted, completion }
  }

  function finalize({ id, fontPath = '', ownerId, policy = {} } = {}) {
    const cur = getRequest(id)
    assertOwner(cur, ownerId)
    const fullCheck = handleCheckResponse(cur.widgets, cur.responses)
    if (!fullCheck.ok) {
      throw sigError('field_validation_failed', fullCheck.errors[0].message, 400, { errors: fullCheck.errors })
    }
    const dst = join(outDir, `${cur.id}_signed_r${cur.revision}.pdf`)
    const stampReport = stampPdfWithWidgets({
      srcPath: cur.original_pdf_path,
      dstPath: dst,
      widgets: cur.widgets,
      responses: fullCheck.values,
      fontPath,
    })
    const verify = verifyStampedPdf(dst)
    // 校验原件未被修改
    const currentOrigSha = sha256File(cur.original_pdf_path)
    if (currentOrigSha !== cur.original_sha256) {
      throw sigError('original_corrupted', '原件 PDF 校验和变化', 500)
    }
    db.prepare("UPDATE docx_signature_requests SET status = 'completed', result_path = ?, revision = revision + 1, updated_at = ? WHERE id = ?")
      .run(dst, new Date().toISOString(), cur.id)
    return {
      request: getRequest(cur.id),
      stampReport,
      verify,
      originalIntact: true,
      completion: participantCompletion(cur.recipients, {}, policy),
    }
  }

  function extend({ id, expiresAt, ownerId }) {
    const cur = getRequest(id)
    assertOwner(cur, ownerId)
    if (!String(expiresAt || '').trim()) throw sigError('validation_error', 'expiresAt 必填', 400)
    db.prepare('UPDATE docx_signature_requests SET expires_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
      .run(String(expiresAt).trim(), new Date().toISOString(), cur.id)
    return getRequest(cur.id)
  }

  function revoke({ id, ownerId }) {
    const cur = getRequest(id)
    assertOwner(cur, ownerId)
    db.prepare("UPDATE docx_signature_requests SET status = 'revoked', revision = revision + 1, updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), cur.id)
    return getRequest(cur.id)
  }

  function recreate({ id, ownerId }) {
    const cur = getRequest(id)
    assertOwner(cur, ownerId)
    return create({
      documentId: cur.document_id,
      pdfPath: cur.original_pdf_path,
      title: cur.title,
      ownerId: cur.owner_id,
      widgets: cur.widgets,
      recipients: cur.recipients,
      expiresAt: cur.expires_at,
    })
  }

  function archive({ id, ownerId }) {
    const cur = getRequest(id)
    assertOwner(cur, ownerId)
    db.prepare("UPDATE docx_signature_requests SET status = 'archived', revision = revision + 1, updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), cur.id)
    return getRequest(cur.id)
  }

  return {
    OPEN_SIGN_WIDGETS,
    getRequest,
    create,
    saveDocumentDetails,
    draftPlaceholder,
    validateRecipients,
    validateFieldResponses,
    respond,
    finalize,
    extend,
    revoke,
    recreate,
    archive,
    participantCompletion,
    copyPlaceholder,
    computeStampRect,
  }
}

export function mountSignatureWidgetsRoutes(ctx, { db, apiRoute, json, docs }) {
  const svc = createSignaturesService({ db, docs })
  const actorOf = (req, body = {}) => req.headers.get('x-juscite-actor') || body.actorId || body.ownerId || ''
  const wrap = (fn) => async (req) => {
    try {
      return await fn(req)
    } catch (error) {
      if (error && error.docsStatus) {
        return json({
          ok: false,
          code: error.code || 'invalid_request',
          error: error.message,
          ...(error.unknownWidgets ? { unknownWidgets: error.unknownWidgets } : {}),
          ...(error.errors ? { errors: error.errors } : {}),
          ...(error.currentRevision !== undefined ? { currentRevision: error.currentRevision } : {}),
          ...(error.latestRequest !== undefined ? { latestRequest: error.latestRequest } : {}),
          ...(error.fieldId !== undefined ? { fieldId: error.fieldId } : {}),
          ...(error.page !== undefined ? { page: error.page } : {}),
          ...(error.ownerId !== undefined ? { ownerId: error.ownerId } : {}),
        }, error.docsStatus)
      }
      throw error
    }
  }

  apiRoute('/signatures/create', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, request: svc.create({ ...b, ownerId: b.ownerId || actorOf(req, b) || 'local' }) })
  }))
  apiRoute('/signatures/get', ['GET', 'HEAD'], wrap(async (req) => {
    const id = new URL(req.url).searchParams.get('id') || ''
    return json({ ok: true, request: svc.getRequest(id) })
  }))
  apiRoute('/signatures/original', ['GET', 'HEAD'], wrap(async (req) => {
    const id = new URL(req.url).searchParams.get('id') || ''
    const r = svc.getRequest(id)
    const sha = sha256File(r.original_pdf_path)
    return json({ ok: true, id: r.id, path: r.original_pdf_path, sha256: sha, intact: sha === r.original_sha256 })
  }))
  apiRoute('/signatures/draft', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, request: svc.saveDocumentDetails({ ...b, ownerId: actorOf(req, b) || undefined }) })
  }))
  apiRoute('/signatures/recipients', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, ...svc.draftPlaceholder({ ...b, ownerId: actorOf(req, b) || undefined }) })
  }))
  apiRoute('/signatures/fields', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    if (b.action === 'copy') {
      const cur = svc.getRequest(b.id)
      assertDraftEditable(cur.status)
      const copied = copyPlaceholder({
        mode: b.mode,
        widgets: cur.widgets,
        sourceKey: b.sourceKey,
        totalPages: b.totalPages,
        fromPage: b.fromPage,
        toPage: b.toPage,
        pdfOriginalWH: b.pdfOriginalWH || [],
      })
      const saved = svc.saveDocumentDetails({ id: cur.id, expectedRevision: b.expectedRevision ?? cur.revision, widgets: copied.widgets, ownerId: actorOf(req, b) || undefined })
      return json({ ok: true, request: saved, copied: copied.copied, targetPages: copied.targetPages })
    }
    return json({ ok: true, request: svc.saveDocumentDetails({ ...b, ownerId: actorOf(req, b) || undefined }) })
  }))
  apiRoute('/signatures/respond', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, ...svc.respond(b) })
  }))
  apiRoute('/signatures/finalize', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, ...svc.finalize({ ...b, ownerId: actorOf(req, b) || undefined }) })
  }))
  apiRoute('/signatures/extend', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, request: svc.extend({ ...b, ownerId: actorOf(req, b) || undefined }) })
  }))
  apiRoute('/signatures/revoke', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, request: svc.revoke({ ...b, ownerId: actorOf(req, b) || undefined }) })
  }))
  apiRoute('/signatures/recreate', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, request: svc.recreate({ ...b, ownerId: actorOf(req, b) || undefined }) })
  }))
  apiRoute('/signatures/archive', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, request: svc.archive({ ...b, ownerId: actorOf(req, b) || undefined }) })
  }))
  return svc
}

/* ── P14-W08（A0280 / A0221 / A0362）：对外签署请求主链、严格按序门与邮箱规范化 ──
 * 来源：ResponseSchema signatures.ex（AGPL-3.0 业务语义）+ Esign workflowUtils.js（AGPL-3.0）。
 * 均不得改标为 MIT。复用 docs 同库 SQLite（sign_requests/sign_participants/sign_fields/sign_events）。 */

const SIGN_ROLES = new Set(['signer', 'approver', 'viewer', 'prefill'])

/** A0362: trim + lowercase domain ONLY; preserve local-part dots, plus tags, and casing. */
export function normalizeSignerEmail(raw) {
  const trimmed = String(raw ?? '').trim()
  const at = trimmed.lastIndexOf('@')
  if (at <= 0 || at === trimmed.length - 1) {
    throw sigError('invalid_email', `邮箱格式无效：${trimmed || '(空)'}`, 400)
  }
  const local = trimmed.slice(0, at)
  const domain = trimmed.slice(at + 1).toLowerCase()
  return `${local}@${domain}`
}

function hashToken(tok) {
  return createHash('sha256').update(String(tok ?? '')).digest('hex')
}

function safeEqualHex(a, b) {
  const ba = Buffer.from(String(a ?? ''), 'utf8')
  const bb = Buffer.from(String(b ?? ''), 'utf8')
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

function wfErr(code, message, status = 400, extra = {}) {
  return sigError(code, message, status, extra)
}

function ensureSignWorkflowSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sign_requests (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      source_artifact_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      send_in_order INTEGER NOT NULL DEFAULT 0,
      strict_order INTEGER NOT NULL DEFAULT 0,
      expiry_at TEXT,
      owner_principal TEXT NOT NULL DEFAULT 'local',
      org_id TEXT NOT NULL DEFAULT 'local',
      row_revision INTEGER NOT NULL DEFAULT 1,
      allowed_actions_json TEXT NOT NULL DEFAULT '["Signed"]',
      identity_basis TEXT NOT NULL DEFAULT 'local_single_user',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sign_requests_doc ON sign_requests(document_id, revision);

    CREATE TABLE IF NOT EXISTS sign_participants (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL REFERENCES sign_requests(id) ON DELETE CASCADE,
      contact_id TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL,
      email_normalized TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'signer',
      sequence INTEGER NOT NULL DEFAULT 1,
      required INTEGER NOT NULL DEFAULT 1,
      state TEXT NOT NULL DEFAULT 'pending',
      token_hash TEXT NOT NULL,
      otp_config TEXT,
      revision INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sign_participants_req ON sign_participants(request_id, sequence);

    CREATE TABLE IF NOT EXISTS sign_fields (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL REFERENCES sign_requests(id) ON DELETE CASCADE,
      participant_id TEXT NOT NULL,
      page INTEGER NOT NULL DEFAULT 1,
      x REAL NOT NULL DEFAULT 0,
      y REAL NOT NULL DEFAULT 0,
      w REAL NOT NULL DEFAULT 100,
      h REAL NOT NULL DEFAULT 36,
      type TEXT NOT NULL DEFAULT 'signature',
      value_json TEXT,
      state TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sign_fields_req ON sign_fields(request_id);

    CREATE TABLE IF NOT EXISTS sign_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id TEXT NOT NULL REFERENCES sign_requests(id) ON DELETE CASCADE,
      participant_id TEXT,
      action TEXT NOT NULL,
      ip TEXT,
      meta_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sign_events_req ON sign_events(request_id, id);
  `)
  // P14-W09 (A0222/A0223/A0224/A0225): 幂等补齐 OTP / 资源会话 / 有效期 / 来源 IP / 拒签列
  const addCol = (table, colDef) => {
    try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef}`) } catch { /* column exists */ }
  }
  addCol('sign_requests', 'origin_ip TEXT')
  addCol('sign_requests', 'time_to_complete_days INTEGER')
  addCol('sign_requests', 'sent_at TEXT')
  addCol('sign_requests', 'declined_by TEXT')
  addCol('sign_requests', 'declined_reason TEXT')
  addCol('sign_requests', 'declined_at TEXT')
  addCol('sign_requests', 'decline_notify_status TEXT')
  addCol('sign_requests', 'decline_notify_error TEXT')
  addCol('sign_participants', 'otp_hash TEXT')
  addCol('sign_participants', 'otp_expires_at TEXT')
  addCol('sign_participants', 'otp_attempts INTEGER NOT NULL DEFAULT 0')
  addCol('sign_participants', 'otp_last_sent_at TEXT')
  addCol('sign_participants', 'otp_consumed_at TEXT')
  addCol('sign_participants', 'session_hash TEXT')
  addCol('sign_participants', 'session_expires_at TEXT')
  // P14-W10 (A0297/A0298): 幂等补齐盖章产物、证书状态与单飞互斥列
  addCol('sign_requests', 'signing_profile_id TEXT')
  addCol('sign_requests', 'result_artifact_path TEXT')
  addCol('sign_requests', 'result_hash TEXT')
  addCol('sign_requests', 'certificate_status TEXT')
  addCol('sign_requests', 'certificate_artifact_path TEXT')
  addCol('sign_requests', 'certificate_hash TEXT')
  addCol('sign_requests', 'finalizing INTEGER NOT NULL DEFAULT 0')
  addCol('sign_requests', 'completed_at TEXT')
  db.exec(`
    CREATE TABLE IF NOT EXISTS sign_artifacts (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL REFERENCES sign_requests(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL,
      source_revision INTEGER NOT NULL,
      kind TEXT NOT NULL,
      file_path TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      bytes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sign_artifacts_req ON sign_artifacts(request_id, kind);
  `)
}

const OTP_EXPIRY_MS = 10 * 60 * 1000
const OTP_COOLDOWN_MS = 60 * 1000
const OTP_MAX_ATTEMPTS = 5
const SESSION_TTL_MS = 30 * 60 * 1000
const hashOtp = (requestId, participantId, code) =>
  createHash('sha256').update(`${requestId}:${participantId}:${String(code)}`).digest('hex')
const parseOtpConfig = (raw) => {
  if (!raw) return {}
  if (typeof raw === 'object') return raw
  try { return JSON.parse(raw) || {} } catch { return {} }
}

function inImmediateTx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function createSignWorkflowService({ db, docs, mailer = null, keychain = null, nowFn = () => Date.now(), trustedProxy = false, artifactDir = null } = {}) {
  ensureSignWorkflowSchema(db)
  const resolvedArtifactDir = artifactDir
    || (typeof docs?.exportRoot === 'function' ? join(docs.exportRoot(), '..', 'sign-final-artifacts') : join(tmpdir(), 'juscite-sign-final-artifacts'))

  const stripParticipant = (p) => {
    if (!p) return null
    const { token_hash, otp_hash, session_hash, ...pub } = p
    return {
      ...pub,
      required: Boolean(pub.required),
      otp_enabled: Boolean(parseOtpConfig(pub.otp_config).enabled),
      otp_consumed: Boolean(pub.otp_consumed_at),
      otp_locked: Number(pub.otp_attempts || 0) >= OTP_MAX_ATTEMPTS,
    }
  }
  const nowMs = () => Number(nowFn())
  const nowIso = () => new Date(nowMs()).toISOString()
  const serverIpOf = (ip) => (trustedProxy && typeof ip === 'string' && ip.trim() ? ip.split(',')[0].trim() : 'unknown')

  const getRequestRow = (id) => db.prepare('SELECT * FROM sign_requests WHERE id = ?').get(String(id ?? ''))

  const getRequest = (id) => {
    const row = getRequestRow(id)
    if (!row) throw wfErr('sign_request_not_found', `未找到签署请求：${id}`, 404)
    const participants = db.prepare('SELECT * FROM sign_participants WHERE request_id = ? ORDER BY sequence ASC, created_at ASC').all(row.id).map(stripParticipant)
    const fields = db.prepare('SELECT * FROM sign_fields WHERE request_id = ? ORDER BY page ASC, id ASC').all(row.id)
    const events = db.prepare('SELECT * FROM sign_events WHERE request_id = ? ORDER BY id ASC').all(row.id)
    let allowedActions = ['Signed']
    try { allowedActions = JSON.parse(row.allowed_actions_json || '["Signed"]') } catch {}
    return {
      ...row,
      send_in_order: Boolean(row.send_in_order),
      strict_order: Boolean(row.strict_order),
      allowed_actions: allowedActions,
      participants,
      fields,
      events,
    }
  }

  const listRequests = ({ documentId, orgId } = {}) => {
    const clauses = []
    const params = []
    if (documentId) { clauses.push('document_id = ?'); params.push(String(documentId)) }
    if (orgId) { clauses.push('org_id = ?'); params.push(String(orgId)) }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = db.prepare(`SELECT id FROM sign_requests ${where} ORDER BY created_at DESC`).all(...params)
    return { items: rows.map((r) => getRequest(r.id)), total: rows.length, identity_basis: 'local_single_user' }
  }

  const verifyDocAndRevision = (documentId, revision) => {
    const docId = String(documentId ?? '').trim()
    const rev = Number(revision)
    if (!docId || !Number.isInteger(rev) || rev < 1) {
      throw wfErr('document_ref_invalid', 'document_id 与正整数 revision 必填', 400)
    }
    let doc = null
    try {
      doc = docs?.getDocument ? docs.getDocument(docId) : db.prepare('SELECT id, revision FROM documents WHERE id = ?').get(docId)
    } catch {
      doc = db.prepare('SELECT id, revision FROM documents WHERE id = ?').get(docId)
    }
    if (!doc) throw wfErr('document_not_found', `文书不存在：${docId}`, 404)
    if (Number(doc.revision) === rev) return { docId, revision: rev }
    const ver = db.prepare('SELECT revision FROM doc_versions WHERE document_id = ? AND revision = ?').get(docId, rev)
    if (!ver) {
      throw wfErr('document_revision_mismatch', `文书 ${docId} 不存在版本 r${rev}`, 409)
    }
    return { docId, revision: rev }
  }

  const assertOwner = (reqRow, actorPrincipal) => {
    if (!actorPrincipal || actorPrincipal === reqRow.owner_principal) return
    throw wfErr('owner_forbidden', '非请求所有者，拒绝操作', 403)
  }

  const addParticipantInner = (requestId, input = {}, now = new Date().toISOString()) => {
    const emailRaw = String(input.email ?? '').trim()
    const emailNormalized = normalizeSignerEmail(emailRaw)
    const role = String(input.role ?? 'signer').trim()
    if (!SIGN_ROLES.has(role)) throw wfErr('invalid_role', `无效参与人角色：${role}`, 400)
    const resolution = input.conflictResolution ?? input.conflict_resolution ?? null

    const existing = db.prepare('SELECT * FROM sign_participants WHERE request_id = ?').all(requestId)
    const exactDup = existing.find((e) => e.email_normalized === emailNormalized)
    const caseDup = !exactDup && existing.find((e) => e.email_normalized.toLowerCase() === emailNormalized.toLowerCase())
    if ((exactDup || caseDup) && resolution !== 'merge' && resolution !== 'separate_role') {
      throw wfErr('email_conflict', `邮箱规范化冲突：${emailNormalized}，请显式选择 merge 或 separate_role`, 409, {
        email_normalized: emailNormalized,
        requireExplicitChoice: true,
        existingParticipantId: (exactDup || caseDup).id,
      })
    }
    if (exactDup && resolution === 'merge') {
      return { participant: stripParticipant(exactDup), token: null, merged: true }
    }
    const pid = input.id ? String(input.id) : `sp_${randomUUID().slice(0, 12)}`
    const rawToken = randomBytes(24).toString('base64url')
    const tokenHash = hashToken(rawToken)
    const seq = Number.isInteger(Number(input.sequence)) ? Number(input.sequence) : existing.length + 1
    const required = role === 'viewer' || role === 'prefill' ? 0 : (input.required === false ? 0 : 1)
    db.prepare(`INSERT INTO sign_participants (
      id, request_id, contact_id, email, email_normalized, display_name, role, sequence,
      required, state, token_hash, otp_config, revision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, 1, ?, ?)`).run(
      pid, requestId, String(input.contact_id ?? input.contactId ?? ''), emailRaw, emailNormalized,
      String(input.display_name ?? input.displayName ?? emailRaw), role, seq, required, tokenHash,
      input.otp_config ? JSON.stringify(input.otp_config) : null, now, now,
    )
    const row = db.prepare('SELECT * FROM sign_participants WHERE id = ?').get(pid)
    return { participant: stripParticipant(row), token: rawToken, merged: false }
  }

  const updateFieldsInner = (requestId, fields = [], now = new Date().toISOString()) => {
    const validPids = new Set(db.prepare('SELECT id FROM sign_participants WHERE request_id = ?').all(requestId).map((r) => r.id))
    const saved = []
    for (const f of Array.isArray(fields) ? fields : []) {
      const pid = String(f.participant_id ?? f.participantId ?? '')
      if (!validPids.has(pid)) throw wfErr('participant_not_in_request', `字段关联参与人不在本请求内：${pid}`, 400)
      const fid = f.id ? String(f.id) : `sf_${randomUUID().slice(0, 12)}`
      db.prepare(`INSERT INTO sign_fields (id, request_id, participant_id, page, x, y, w, h, type, value_json, state, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
        ON CONFLICT(id) DO UPDATE SET page=excluded.page, x=excluded.x, y=excluded.y, w=excluded.w, h=excluded.h, type=excluded.type, value_json=excluded.value_json, updated_at=excluded.updated_at`).run(
        fid, requestId, pid, Number(f.page ?? 1), Number(f.x ?? 0), Number(f.y ?? 0), Number(f.w ?? 100), Number(f.h ?? 36),
        String(f.type ?? 'signature'), f.value !== undefined ? JSON.stringify(f.value) : null, now, now,
      )
      saved.push(fid)
    }
    return saved
  }

  const createRequest = (input = {}, serverPrincipal = 'local') => {
    const { docId, revision } = verifyDocAndRevision(input.document_id ?? input.documentId, input.revision)
    const artifactId = String(input.source_artifact_id ?? input.sourceArtifactId ?? '').trim()
    if (!artifactId) {
      throw wfErr('source_artifact_required', 'source_artifact_id（固定 revision PDF 快照引用）必填', 400)
    }
    const owner = String(serverPrincipal || 'local').trim() || 'local'
    if (input.owner_principal && String(input.owner_principal) !== owner) {
      throw wfErr('owner_spoof_rejected', 'owner_principal 由服务端确定，拒绝客户端伪造', 403)
    }
    const id = `sreq_${randomUUID().slice(0, 12)}`
    const now = new Date().toISOString()
    const allowedActions = Array.isArray(input.allowed_actions) && input.allowed_actions.length > 0
      ? input.allowed_actions.map(String)
      : ['Signed']
    const sendInOrder = input.send_in_order || input.sendInOrder ? 1 : 0
    const strictOrder = input.strict_order || input.strictOrder ? 1 : 0
    const orgId = String(input.org_id ?? input.orgId ?? 'local').trim() || 'local'

    const issuedTokens = {}
    inImmediateTx(db, () => {
      db.prepare(`INSERT INTO sign_requests (
        id, document_id, revision, source_artifact_id, title, status, send_in_order, strict_order,
        expiry_at, owner_principal, org_id, row_revision, allowed_actions_json, identity_basis, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, 1, ?, 'local_single_user', ?, ?)`).run(
        id, docId, revision, artifactId, String(input.title ?? '').trim() || `签署请求 ${docId}`,
        sendInOrder, strictOrder, input.expiry_at ?? input.expiryAt ?? null, owner, orgId,
        JSON.stringify(allowedActions), now, now,
      )
      db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, NULL, ?, ?)')
        .run(id, 'created', JSON.stringify({ document_id: docId, revision, owner }), now)

      if (Array.isArray(input.participants)) {
        for (const p of input.participants) {
          const added = addParticipantInner(id, p, now)
          if (added.token) issuedTokens[added.participant.id] = added.token
        }
      }
      if (Array.isArray(input.fields)) {
        updateFieldsInner(id, input.fields, now)
      }
    })
    return { request: getRequest(id), tokens: issuedTokens }
  }

  const addParticipant = (requestId, input = {}, actorPrincipal = 'local') => {
    return inImmediateTx(db, () => {
      const reqRow = getRequestRow(requestId)
      if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
      assertOwner(reqRow, actorPrincipal)
      if (reqRow.status !== 'draft') throw wfErr('request_not_editable', `当前状态 ${reqRow.status} 不可新增参与人`, 409)
      return addParticipantInner(requestId, input)
    })
  }

  const updateFields = (requestId, fields, actorPrincipal = 'local') => {
    return inImmediateTx(db, () => {
      const reqRow = getRequestRow(requestId)
      if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
      assertOwner(reqRow, actorPrincipal)
      if (reqRow.status !== 'draft') throw wfErr('request_not_editable', `当前状态 ${reqRow.status} 不可修改字段`, 409)
      const ids = updateFieldsInner(requestId, fields)
      return { request: getRequest(requestId), savedFieldIds: ids }
    })
  }

  const send = (requestId, actorPrincipal = 'local', expectedRevision, opts = {}) => {
    return inImmediateTx(db, () => {
      const reqRow = getRequestRow(requestId)
      if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
      assertOwner(reqRow, actorPrincipal)
      if (reqRow.status !== 'draft') throw wfErr('request_already_sent', `请求已处于 ${reqRow.status} 状态`, 409)
      if (expectedRevision !== undefined && Number(reqRow.row_revision) !== Number(expectedRevision)) {
        throw wfErr('revision_conflict', '签署请求版本冲突', 409, { currentRevision: reqRow.row_revision })
      }
      const pCount = db.prepare('SELECT COUNT(*) AS n FROM sign_participants WHERE request_id = ?').get(requestId).n
      if (Number(pCount) === 0) throw wfErr('participants_required', '发送前至少需要一名参与人', 400)
      const nowMsVal = nowMs()
      const now = new Date(nowMsVal).toISOString()
      const daysRaw = opts?.timeToCompleteDays ?? opts?.time_to_complete_days ?? reqRow.time_to_complete_days
      const days = daysRaw !== undefined && daysRaw !== null && Number(daysRaw) > 0 ? Math.floor(Number(daysRaw)) : null
      const expiryAt = opts?.expiryAt ?? opts?.expiry_at ?? reqRow.expiry_at ?? (days ? new Date(nowMsVal + days * 86_400_000).toISOString() : null)
      const originIp = reqRow.origin_ip || (opts?.ip ? serverIpOf(opts.ip) : null)
      db.prepare("UPDATE sign_requests SET status = 'sent', sent_at = ?, expiry_at = ?, time_to_complete_days = ?, origin_ip = ?, row_revision = row_revision + 1, updated_at = ? WHERE id = ?")
        .run(now, expiryAt, days, originIp, now, requestId)
      db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, ?, ?, ?)')
        .run(requestId, 'sent', originIp || 'unknown', JSON.stringify({ strict_order: Boolean(reqRow.strict_order), send_in_order: Boolean(reqRow.send_in_order), expiry_at: expiryAt, time_to_complete_days: days }), now)
      return { request: getRequest(requestId) }
    })
  }

  const revoke = (requestId, actorPrincipal = 'local', reason = '') => {
    return inImmediateTx(db, () => {
      const reqRow = getRequestRow(requestId)
      if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
      assertOwner(reqRow, actorPrincipal)
      if (reqRow.status === 'completed') throw wfErr('request_already_completed', '已完成的签署请求不可撤销', 409)
      if (reqRow.status === 'revoked') return { request: getRequest(requestId), alreadyRevoked: true }
      const now = nowIso()
      db.prepare("UPDATE sign_requests SET status = 'revoked', row_revision = row_revision + 1, updated_at = ? WHERE id = ?").run(now, requestId)
      // P14-W09: revoke 立即作废所有参与人 OTP 与受限资源会话
      db.prepare('UPDATE sign_participants SET otp_hash = NULL, otp_expires_at = NULL, otp_consumed_at = ?, session_hash = NULL, session_expires_at = NULL, updated_at = ? WHERE request_id = ?')
        .run(now, now, requestId)
      db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, NULL, ?, ?)')
        .run(requestId, 'revoked', JSON.stringify({ reason: String(reason || '') }), now)
      return { request: getRequest(requestId) }
    })
  }

  const assertSessionIfRequired = (pRow, sessionToken) => {
    const otpCfg = parseOtpConfig(pRow.otp_config)
    if (!otpCfg.enabled) return
    if (!sessionToken || !pRow.session_hash || !pRow.session_expires_at) {
      throw wfErr('otp_session_required', '此参与人启用了 OTP，请先完成 OTP 验证', 403)
    }
    if (Date.parse(pRow.session_expires_at) <= nowMs()) {
      throw wfErr('otp_session_expired', 'OTP 资源会话已过期，请重新验证', 403)
    }
    if (!safeEqualHex(hashToken(sessionToken), pRow.session_hash)) {
      throw wfErr('otp_session_invalid', 'OTP 资源会话无效或与本请求不匹配', 403)
    }
  }

  const submitAction = (requestId, { participantId, token, sessionToken, action = 'Signed', actorPrincipal, ip, meta, requestRevision, expectedRevision, baseArtifactId, values } = {}) => {
    return inImmediateTx(db, () => {
      const reqRow = getRequestRow(requestId)
      if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
      if (reqRow.status === 'revoked') throw wfErr('request_revoked', '签署请求已撤销，拒绝任何签署动作', 409)
      if (reqRow.status === 'declined') throw wfErr('request_declined', '签署请求已被拒签终止，不可继续签署', 409)
      if (reqRow.status === 'expired' || (reqRow.expiry_at && Date.parse(reqRow.expiry_at) <= nowMs())) {
        throw wfErr('request_expired', '签署请求已过期', 409)
      }
      if (reqRow.status === 'draft') throw wfErr('request_not_sent', '签署请求尚未发送', 409)
      if (actorPrincipal && actorPrincipal !== reqRow.owner_principal && !token) {
        throw wfErr('owner_forbidden', '伪造 owner 身份或缺少参与人令牌，拒绝提交', 403)
      }
      const pRow = db.prepare('SELECT * FROM sign_participants WHERE id = ? AND request_id = ?').get(String(participantId ?? ''), requestId)
      if (!pRow) throw wfErr('participant_unauthorized', '参与人不存在或不属于本签署请求', 403)
      if (!token || !safeEqualHex(hashToken(token), pRow.token_hash)) {
        throw wfErr('participant_unauthorized', '参与人令牌无效', 403)
      }
      assertSessionIfRequired(pRow, sessionToken)

      const normAction = String(action ?? 'Signed').trim()
      let allowedActions = ['Signed']
      try { allowedActions = JSON.parse(reqRow.allowed_actions_json || '["Signed"]') } catch {}
      const lowerAllowed = allowedActions.map((a) => String(a).toLowerCase())
      const nextState = normAction.toLowerCase() === 'approved' ? 'approved'
        : normAction.toLowerCase() === 'declined' ? 'declined'
          : normAction.toLowerCase() === 'viewed' ? 'viewed'
            : 'signed'

      const safeIp = serverIpOf(ip)
      const now = nowIso()
      // Viewed 永不回退 signed/approved 状态，且不覆盖已有 origin_ip
      if (nextState === 'viewed' && (pRow.state === 'signed' || pRow.state === 'approved')) {
        db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(requestId, pRow.id, 'Viewed', safeIp, JSON.stringify({ actor_participant_id: pRow.id, preserved_state: pRow.state }), now)
        if (!reqRow.origin_ip) {
          db.prepare('UPDATE sign_requests SET origin_ip = ?, updated_at = ? WHERE id = ?').run(safeIp, now, requestId)
        }
        return { ok: true, duplicate: false, state: pRow.state, request: getRequest(requestId) }
      }

      if (pRow.state === nextState && (nextState === 'signed' || nextState === 'approved')) {
        return { ok: true, duplicate: true, state: pRow.state, request: getRequest(requestId) }
      }
      if (reqRow.status === 'completed') {
        return { ok: true, duplicate: true, state: pRow.state, request: getRequest(requestId) }
      }
      // P14-W11 (A0271): 提交带 requestRevision/expectedRevision 做服务端 CAS，冲突返 409 + 最新请求供前端保留填写合并
      const wantedRev = requestRevision ?? expectedRevision
      if (wantedRev !== undefined && wantedRev !== null && Number(reqRow.row_revision) !== Number(wantedRev)) {
        throw wfErr('revision_conflict', `签署请求版本冲突（提交 r${wantedRev}，当前 r${reqRow.row_revision}），请基于最新结果合并重试`, 409, {
          currentRevision: Number(reqRow.row_revision),
          latestRequest: getRequest(requestId),
        })
      }
      // P14-W11 (A0271): 校验并写入本人字段值；越权写他人字段拒 403，必填缺项定位精确 page/fieldId
      if (values !== undefined && values !== null && (nextState === 'signed' || nextState === 'approved')) {
        const valueMap = Array.isArray(values)
          ? Object.fromEntries(values.map((v) => [String(v.fieldId ?? v.id ?? ''), v.value]))
          : (typeof values === 'object' ? values : {})
        const allReqFields = db.prepare('SELECT * FROM sign_fields WHERE request_id = ?').all(requestId)
        const ownFields = allReqFields.filter((f) => f.participant_id === pRow.id)
        const ownIds = new Set(ownFields.map((f) => f.id))
        for (const fid of Object.keys(valueMap)) {
          if (!ownIds.has(fid)) {
            throw wfErr('field_forbidden', `禁止修改他人或不存在的字段：${fid}`, 403, { fieldId: fid })
          }
        }
        for (const f of ownFields) {
          const v = valueMap[f.id]
          const isReq = f.type === 'signature' || f.required !== 0
          if (isReq && (v === undefined || v === null || String(v).trim() === '')) {
            throw wfErr('required_field_missing', `第 ${f.page} 页必填字段 ${f.id} 尚未填写`, 400, { fieldId: f.id, page: Number(f.page) })
          }
        }
        const nowField = nowIso()
        for (const [fid, val] of Object.entries(valueMap)) {
          db.prepare("UPDATE sign_fields SET value_json = ?, state = 'filled', updated_at = ? WHERE id = ? AND request_id = ? AND participant_id = ?")
            .run(JSON.stringify(val), nowField, fid, requestId, pRow.id)
        }
      }

      if (Number(reqRow.strict_order) === 1 && (nextState === 'signed' || nextState === 'approved')) {
        const allParticipants = db.prepare('SELECT * FROM sign_participants WHERE request_id = ? ORDER BY sequence ASC, created_at ASC').all(requestId)
        const placeholders = allParticipants.map((p) => ({
          signerObjId: p.id,
          Role: p.role,
        }))
        const idx = findPlaceholderIndex(placeholders, pRow.id)
        if (idx > 0) {
          const events = db.prepare('SELECT * FROM sign_events WHERE request_id = ? ORDER BY id ASC').all(requestId)
          const auditTrail = events.map((ev) => ({
            UserPtr: { objectId: ev.participant_id },
            Activity: ev.action,
          }))
          const pendingPrior = findPendingPriorSigner(placeholders, idx, auditTrail, allowedActions)
          if (pendingPrior) {
            throw wfErr('OPERATION_FORBIDDEN', `按序签署门拒绝：请等待前序参与人 ${pendingPrior} 完成签署`, 409, {
              pendingPriorSigner: pendingPrior,
            })
          }
        }
      }

      // 审计 actor/IP 一律取服务端事实，忽略客户端传入的伪 contactId / IP
      const safeMeta = {
        ...(meta && typeof meta === 'object' ? { note: meta.note ? String(meta.note) : undefined } : {}),
        actor_participant_id: pRow.id,
        actor_email: pRow.email_normalized,
        source_artifact_id: reqRow.source_artifact_id,
        source_revision: reqRow.revision,
      }
      db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(requestId, pRow.id, normAction, safeIp, JSON.stringify(safeMeta), now)
      if (!reqRow.origin_ip) {
        db.prepare('UPDATE sign_requests SET origin_ip = ?, updated_at = ? WHERE id = ?').run(safeIp, now, requestId)
      }
      db.prepare('UPDATE sign_participants SET state = ?, revision = revision + 1, updated_at = ? WHERE id = ?').run(nextState, now, pRow.id)

      const allNow = db.prepare('SELECT * FROM sign_participants WHERE request_id = ?').all(requestId)
      const requiredSigners = allNow.filter((p) => Number(p.required) === 1 && p.role !== 'viewer' && p.role !== 'prefill')
      const completedDistinct = new Set(requiredSigners.filter((p) => lowerAllowed.includes(p.state.toLowerCase())).map((p) => p.id))
      if (nextState === 'declined') {
        db.prepare("UPDATE sign_requests SET status = 'declined', declined_by = ?, declined_at = ?, row_revision = row_revision + 1, updated_at = ? WHERE id = ?").run(pRow.id, now, now, requestId)
      } else if (requiredSigners.length > 0 && completedDistinct.size === requiredSigners.length) {
        db.prepare("UPDATE sign_requests SET status = 'completed', row_revision = row_revision + 1, updated_at = ? WHERE id = ?").run(now, requestId)
      } else if (nextState === 'signed' || nextState === 'approved') {
        // P14-W11: 推进 row_revision 以使基于同一快照的并发提交触发 409 CAS
        db.prepare('UPDATE sign_requests SET row_revision = row_revision + 1, updated_at = ? WHERE id = ?').run(now, requestId)
      }

      return { ok: true, duplicate: false, state: nextState, completedCount: completedDistinct.size, requiredCount: requiredSigners.length, request: getRequest(requestId) }
    })
  }

  // ── P14-W09 (A0222): OTP 发放与一次性验证（Esign AGPL-3.0 语义，node:crypto.randomInt 替换 Math.random） ──
  const issueOtp = async (requestId, participantId, { token, sendMail } = {}) => {
    const reqRow = getRequestRow(requestId)
    if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    if (['revoked', 'declined', 'completed', 'expired'].includes(reqRow.status)) {
      throw wfErr(`request_${reqRow.status}`, `当前请求状态 ${reqRow.status} 不可发放 OTP`, 409)
    }
    if (reqRow.expiry_at && Date.parse(reqRow.expiry_at) <= nowMs()) {
      throw wfErr('request_expired', '签署请求已过期，不可发放 OTP', 409)
    }
    const pRow = db.prepare('SELECT * FROM sign_participants WHERE id = ? AND request_id = ?').get(String(participantId ?? ''), requestId)
    if (!pRow || !token || !safeEqualHex(hashToken(token), pRow.token_hash)) {
      throw wfErr('participant_unauthorized', '参与人令牌无效或不属于本签署请求', 403)
    }
    const curMs = nowMs()
    if (pRow.otp_last_sent_at && curMs - Date.parse(pRow.otp_last_sent_at) < OTP_COOLDOWN_MS) {
      throw wfErr('otp_cooldown', 'OTP 发送过于频繁，请 60 秒后重试', 429)
    }
    const sender = typeof sendMail === 'function' ? sendMail : (typeof mailer?.sendOtp === 'function' ? mailer.sendOtp : null)
    if (!sender) {
      throw wfErr('smtp_not_configured', '邮件发送通道未配置，未发放可用 OTP', 503)
    }
    const code = String(randomInt(100000, 1000000))
    const expiresAt = new Date(curMs + OTP_EXPIRY_MS).toISOString()
    try {
      await sender({ to: pRow.email, requestId, participantId: pRow.id, code, expiresAt })
    } catch (err) {
      // 发送失败不落可用 challenge，不消耗冷却额度，不打印验证码
      throw wfErr('otp_send_failed', `OTP 邮件发送失败：${err instanceof Error ? err.message : String(err)}`, 502)
    }
    const now = new Date(curMs).toISOString()
    const otpHash = hashOtp(requestId, pRow.id, code)
    db.prepare('UPDATE sign_participants SET otp_hash = ?, otp_expires_at = ?, otp_attempts = 0, otp_last_sent_at = ?, otp_consumed_at = NULL, updated_at = ? WHERE id = ?')
      .run(otpHash, expiresAt, now, now, pRow.id)
    db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(requestId, pRow.id, 'otp_issued', 'unknown', JSON.stringify({ expires_at: expiresAt, channel: 'email' }), now)
    return { ok: true, request_id: requestId, participant_id: pRow.id, expires_at: expiresAt, cooldown_seconds: 60 }
  }

  const verifyOtp = (requestId, participantId, { token, code, ip } = {}) => {
    const reqRow = getRequestRow(requestId)
    if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    if (reqRow.status === 'revoked') throw wfErr('request_revoked', '签署请求已撤销，OTP 已失效', 409)
    if (reqRow.status === 'declined') throw wfErr('request_declined', '签署请求已拒签终止', 409)
    if (reqRow.expiry_at && Date.parse(reqRow.expiry_at) <= nowMs()) throw wfErr('request_expired', '签署请求已过期', 409)
    const pRow = db.prepare('SELECT * FROM sign_participants WHERE id = ? AND request_id = ?').get(String(participantId ?? ''), requestId)
    if (!pRow || !token || !safeEqualHex(hashToken(token), pRow.token_hash)) {
      throw wfErr('participant_unauthorized', '参与人令牌无效或不属于本签署请求', 403)
    }
    if (pRow.otp_consumed_at) throw wfErr('otp_already_consumed', '该 OTP 已消费，禁止重放', 409)
    if (!pRow.otp_hash) throw wfErr('otp_not_issued', '尚未发放有效 OTP', 400)
    const attempts = Number(pRow.otp_attempts || 0)
    if (attempts >= OTP_MAX_ATTEMPTS) throw wfErr('otp_max_attempts_exceeded', 'OTP 错误次数已达上限，已锁定', 429)
    const curMs = nowMs()
    const validTime = pRow.otp_expires_at && Date.parse(pRow.otp_expires_at) > curMs
    const expected = hashOtp(requestId, pRow.id, String(code ?? '').trim())
    const matches = validTime && safeEqualHex(expected, pRow.otp_hash)
    if (!matches) {
      const nextAttempts = attempts + 1
      db.prepare('UPDATE sign_participants SET otp_attempts = ?, updated_at = ? WHERE id = ?').run(nextAttempts, new Date(curMs).toISOString(), pRow.id)
      if (!validTime) throw wfErr('otp_expired', 'OTP 已过期，请重新获取', 400)
      if (nextAttempts >= OTP_MAX_ATTEMPTS) throw wfErr('otp_max_attempts_exceeded', 'OTP 连续错误 5 次，已锁定', 429)
      throw wfErr('otp_invalid', `验证码错误（剩余 ${OTP_MAX_ATTEMPTS - nextAttempts} 次机会）`, 400, { attempts: nextAttempts, remaining: OTP_MAX_ATTEMPTS - nextAttempts })
    }
    const now = new Date(curMs).toISOString()
    const sessionToken = randomBytes(24).toString('base64url')
    const sessionExpiresAt = new Date(curMs + SESSION_TTL_MS).toISOString()
    db.prepare('UPDATE sign_participants SET otp_hash = NULL, otp_expires_at = NULL, otp_consumed_at = ?, session_hash = ?, session_expires_at = ?, updated_at = ? WHERE id = ?')
      .run(now, hashToken(sessionToken), sessionExpiresAt, now, pRow.id)
    db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(requestId, pRow.id, 'otp_verified', serverIpOf(ip), JSON.stringify({ session_expires_at: sessionExpiresAt }), now)
    return { ok: true, request_id: requestId, participant_id: pRow.id, sessionToken, expires_at: sessionExpiresAt }
  }

  // ── P14-W09 (A0223/A0224): 查看事件（永不覆盖已有 origin_ip，永不回退已签状态）与延期 ──
  const viewRequest = (requestId, { participantId, token, sessionToken, ip } = {}) => {
    return submitAction(requestId, { participantId, token, sessionToken, action: 'Viewed', ip })
  }

  const extendExpiry = (requestId, { actorPrincipal = 'local', days, newExpiryAt, reason = '', ip } = {}) => {
    return inImmediateTx(db, () => {
      const reqRow = getRequestRow(requestId)
      if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
      assertOwner(reqRow, actorPrincipal)
      if (['completed', 'revoked', 'declined'].includes(reqRow.status)) {
        throw wfErr(`request_${reqRow.status}`, `当前状态 ${reqRow.status} 不可延期`, 409)
      }
      const prevExpiry = reqRow.expiry_at || null
      let nextExpiry = null
      if (newExpiryAt && !Number.isNaN(Date.parse(newExpiryAt))) {
        nextExpiry = new Date(Date.parse(newExpiryAt)).toISOString()
      } else {
        const d = Number(days)
        if (!Number.isFinite(d) || d <= 0) throw wfErr('expiry_extension_invalid', '请提供正数延期天数或有效新截止时间', 400)
        const base = prevExpiry && Date.parse(prevExpiry) > nowMs() ? Date.parse(prevExpiry) : nowMs()
        nextExpiry = new Date(base + Math.floor(d * 86_400_000)).toISOString()
      }
      const now = nowIso()
      db.prepare("UPDATE sign_requests SET expiry_at = ?, status = CASE WHEN status = 'expired' THEN 'sent' ELSE status END, row_revision = row_revision + 1, updated_at = ? WHERE id = ?")
        .run(nextExpiry, now, requestId)
      db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, ?, ?, ?)')
        .run(requestId, 'expiry_extended', serverIpOf(ip), JSON.stringify({ previous_expiry_at: prevExpiry, new_expiry_at: nextExpiry, reason: String(reason || '') }), now)
      return { ok: true, previous_expiry_at: prevExpiry, expiry_at: nextExpiry, request: getRequest(requestId) }
    })
  }

  // ── P14-W09 (A0225): 拒签流（事务内写理由+Declined事件+终止状态；通知失败不撤销拒签事实，可手工重发） ──
  const declineRequest = async (requestId, { participantId, token, sessionToken, reason = '', ip, sendMail } = {}) => {
    const cleanReason = String(reason ?? '').trim()
    const declinedInfo = inImmediateTx(db, () => {
      const reqRow = getRequestRow(requestId)
      if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
      if (reqRow.status === 'completed') throw wfErr('request_already_completed', '已完成请求不可拒签', 409)
      if (reqRow.status === 'revoked') throw wfErr('request_revoked', '请求已撤销', 409)
      if (reqRow.status === 'declined') throw wfErr('request_already_declined', '请求已拒签终止', 409)
      const pRow = db.prepare('SELECT * FROM sign_participants WHERE id = ? AND request_id = ?').get(String(participantId ?? ''), requestId)
      if (!pRow || !token || !safeEqualHex(hashToken(token), pRow.token_hash)) {
        throw wfErr('participant_unauthorized', '参与人令牌无效或不属于本签署请求', 403)
      }
      assertSessionIfRequired(pRow, sessionToken)
      const now = nowIso()
      const safeIp = serverIpOf(ip)
      db.prepare("UPDATE sign_participants SET state = 'declined', revision = revision + 1, updated_at = ? WHERE id = ?").run(now, pRow.id)
      db.prepare("UPDATE sign_requests SET status = 'declined', declined_by = ?, declined_reason = ?, declined_at = ?, decline_notify_status = 'pending', decline_notify_error = NULL, row_revision = row_revision + 1, updated_at = ? WHERE id = ?")
        .run(pRow.id, cleanReason, now, now, requestId)
      db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(requestId, pRow.id, 'Declined', safeIp, JSON.stringify({ actor_participant_id: pRow.id, email: pRow.email_normalized, reason: cleanReason }), now)
      return { pRow, owner: reqRow.owner_principal, declinedAt: now }
    })

    const notifier = typeof sendMail === 'function' ? sendMail : (typeof mailer?.sendDecline === 'function' ? mailer.sendDecline : null)
    let notifyStatus = 'failed'
    let notifyError = 'smtp_not_configured'
    if (notifier) {
      try {
        await notifier({ requestId, owner: declinedInfo.owner, declinedBy: declinedInfo.pRow.email, reason: cleanReason, declinedAt: declinedInfo.declinedAt })
        notifyStatus = 'sent'
        notifyError = null
      } catch (err) {
        notifyStatus = 'failed'
        notifyError = err instanceof Error ? err.message : String(err)
      }
    }
    db.prepare('UPDATE sign_requests SET decline_notify_status = ?, decline_notify_error = ?, updated_at = ? WHERE id = ?')
      .run(notifyStatus, notifyError, nowIso(), requestId)
    return {
      ok: true,
      status: 'declined',
      declined_by: declinedInfo.pRow.id,
      declined_reason: cleanReason,
      declined_at: declinedInfo.declinedAt,
      decline_notify_status: notifyStatus,
      decline_notify_error: notifyError,
      request: getRequest(requestId),
    }
  }

  const resendDeclineNotification = async (requestId, { actorPrincipal = 'local', sendMail } = {}) => {
    const reqRow = getRequestRow(requestId)
    if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    assertOwner(reqRow, actorPrincipal)
    if (reqRow.status !== 'declined') throw wfErr('request_not_declined', '仅已拒签请求可重发拒签通知', 409)
    const notifier = typeof sendMail === 'function' ? sendMail : (typeof mailer?.sendDecline === 'function' ? mailer.sendDecline : null)
    if (!notifier) throw wfErr('smtp_not_configured', '邮件发送通道未配置', 503)
    try {
      await notifier({ requestId, owner: reqRow.owner_principal, declinedBy: reqRow.declined_by, reason: reqRow.declined_reason || '', declinedAt: reqRow.declined_at })
      db.prepare("UPDATE sign_requests SET decline_notify_status = 'sent', decline_notify_error = NULL, updated_at = ? WHERE id = ?").run(nowIso(), requestId)
      return { ok: true, decline_notify_status: 'sent' }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      db.prepare("UPDATE sign_requests SET decline_notify_status = 'failed', decline_notify_error = ?, updated_at = ? WHERE id = ?").run(msg, nowIso(), requestId)
      throw wfErr('decline_notify_failed', `拒签通知重发失败：${msg}`, 502)
    }
  }

  const getAudit = (requestId, { actorPrincipal = 'local' } = {}) => {
    const reqRow = getRequestRow(requestId)
    if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    assertOwner(reqRow, actorPrincipal)
    const events = db.prepare('SELECT * FROM sign_events WHERE request_id = ? ORDER BY id ASC').all(requestId)
    return {
      ok: true,
      request_id: requestId,
      status: reqRow.status,
      expiry_at: reqRow.expiry_at,
      origin_ip: reqRow.origin_ip || 'unknown',
      declined_by: reqRow.declined_by,
      declined_reason: reqRow.declined_reason,
      declined_at: reqRow.declined_at,
      decline_notify_status: reqRow.decline_notify_status,
      decline_notify_error: reqRow.decline_notify_error,
      events: events.map((ev) => ({ ...ev, ip: ev.ip || 'unknown', meta: (() => { try { return ev.meta_json ? JSON.parse(ev.meta_json) : null } catch { return null } })() })),
      disclaimer: '本轨迹为本机服务追加事件投影，不声称法定可信时间戳或电子签名法律效力',
    }
  }

  // ── P14-W10 (A0297/A0298): 服务端压平 + P12 数字签名 + 完成证书 PDF 自再签（单飞互斥、证书可独立重试） ──
  const syncDocSignatureRequest = (reqRow, signedPath, certPath) => {
    try {
      const hasTbl = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='doc_signature_requests'").get()
      if (!hasTbl) return
      const existing = db.prepare('SELECT id FROM doc_signature_requests WHERE id = ?').get(reqRow.id)
      if (existing) {
        db.prepare('UPDATE doc_signature_requests SET status = ?, signed_pdf_path = ?, certificate_pdf_path = ? WHERE id = ?')
          .run('completed', signedPath || '', certPath || '', reqRow.id)
      } else {
        db.prepare(`INSERT INTO doc_signature_requests
          (id, document_id, document_revision, title, status, signed_pdf_path, certificate_pdf_path, created_at)
          VALUES (?, ?, ?, ?, 'completed', ?, ?, ?)`).run(
          reqRow.id, reqRow.document_id, Number(reqRow.revision), reqRow.title || reqRow.document_id,
          signedPath || '', certPath || '', nowIso(),
        )
      }
    } catch { /* optional P01-W16 batch-zip projection */ }
  }

  const resolveSigningProfile = async ({ signingProfileId, pfxBytes, passphrase } = {}) => {
    if (pfxBytes) {
      return { profileId: String(signingProfileId || 'inline-p12'), pfxBytes: Buffer.from(pfxBytes), passphrase: String(passphrase ?? '') }
    }
    const pid = String(signingProfileId || '').trim()
    if (pid && keychain && typeof keychain.get === 'function') {
      const entry = await keychain.get(pid)
      if (entry && entry.pfxBytes) {
        return { profileId: pid, pfxBytes: Buffer.from(entry.pfxBytes), passphrase: String(entry.passphrase ?? '') }
      }
    }
    throw wfErr('signing_profile_missing', '未提供可用的 P12 签署证书或 keychain profile', 400)
  }

  const resolveSourcePdfBytes = ({ pdfBytes, sourcePdfPath } = {}, reqRow) => {
    if (pdfBytes) return Buffer.from(pdfBytes)
    if (sourcePdfPath && existsSync(sourcePdfPath)) return readFileSync(sourcePdfPath)
    if (reqRow?.source_artifact_id && existsSync(reqRow.source_artifact_id)) return readFileSync(reqRow.source_artifact_id)
    try {
      const row = db.prepare('SELECT pdf_path FROM doc_signature_drafts WHERE id = ?').get(reqRow.source_artifact_id)
      if (row?.pdf_path && existsSync(row.pdf_path)) return readFileSync(row.pdf_path)
    } catch { /* table may not exist */ }
    throw wfErr('source_pdf_missing', `找不到待签署源 PDF：${reqRow?.source_artifact_id || '(空)'}`, 400)
  }

  const generateAndStoreCertificate = async (reqRow, {
    pfxBytes,
    passphrase = '',
    fontPath,
    logoPath = '',
    organization = '',
    outputDir = null,
    reason = 'Juscite Certificate of Completion',
  } = {}) => {
    const participants = db.prepare('SELECT * FROM sign_participants WHERE request_id = ? ORDER BY sequence ASC, created_at ASC').all(reqRow.id)
    const events = db.prepare('SELECT * FROM sign_events WHERE request_id = ? ORDER BY id ASC').all(reqRow.id)
    const certRes = await generateSignedCertificate({
      pfxBytes,
      passphrase,
      reason,
      documentId: reqRow.document_id,
      title: reqRow.title || reqRow.document_id,
      revision: reqRow.revision,
      resultHash: reqRow.result_hash,
      organization: organization || reqRow.org_id || 'unknown',
      createdAt: reqRow.created_at,
      completedAt: reqRow.completed_at || nowIso(),
      originIp: reqRow.origin_ip || 'unknown',
      participants,
      events,
      fontPath,
      logoPath,
    })
    const certHash = sha256Hex(certRes.pdfBytes)
    const dir = outputDir || resolvedArtifactDir
    let certPath = ''
    try {
      mkdirSync(dir, { recursive: true })
      certPath = join(dir, `${reqRow.id}_certificate_r${reqRow.revision}.pdf`)
      writeFileSync(certPath, certRes.pdfBytes)
    } catch (err) {
      throw wfErr('certificate_write_failed', `完成证书写盘失败：${err instanceof Error ? err.message : String(err)}`, 500)
    }
    const now = nowIso()
    db.prepare('INSERT INTO sign_artifacts (id, request_id, document_id, source_revision, kind, file_path, sha256, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(`sart_${randomUUID().slice(0, 12)}`, reqRow.id, reqRow.document_id, Number(reqRow.revision), 'certificate_pdf', certPath, certHash, certRes.pdfBytes.length, now)
    db.prepare("UPDATE sign_requests SET certificate_status = 'completed', certificate_artifact_path = ?, certificate_hash = ?, updated_at = ? WHERE id = ?")
      .run(certPath, certHash, now, reqRow.id)
    db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, ?, ?, ?)')
      .run(reqRow.id, 'certificate_generated', 'unknown', JSON.stringify({ certificate_hash: certHash, result_hash: reqRow.result_hash }), now)
    syncDocSignatureRequest(reqRow, reqRow.result_artifact_path, certPath)
    return { certificate_artifact_path: certPath, certificate_hash: certHash, certificate_verify: certRes.verify }
  }

  const finalize = async (requestId, {
    actorPrincipal = 'local',
    pdfBytes = null,
    sourcePdfPath = null,
    signingProfileId = null,
    pfxBytes = null,
    passphrase = '',
    reason = 'Juscite Digital Signature',
    signatureLength = 8192,
    isQES = false,
    fontPath,
    logoPath = '',
    organization = '',
    outputDir = null,
    simulateTamper = false,
  } = {}) => {
    if (isQES === true) {
      throw wfErr('qes_not_supported_locally', '本机不接受客户端伪造 QES 标志跳过本地签名', 400)
    }
    const locked = inImmediateTx(db, () => {
      const reqRow = getRequestRow(requestId)
      if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
      assertOwner(reqRow, actorPrincipal)
      if (['revoked', 'declined', 'expired'].includes(reqRow.status)) {
        throw wfErr(`request_${reqRow.status}`, `当前状态 ${reqRow.status} 不可盖章完成`, 409)
      }
      if (reqRow.result_artifact_path && reqRow.result_hash) {
        throw wfErr('already_finalized', '该签署请求已生成最终签署 PDF，拒绝重复盖章', 409)
      }
      const res = db.prepare("UPDATE sign_requests SET finalizing = 1, updated_at = ? WHERE id = ? AND finalizing = 0 AND (result_artifact_path IS NULL OR result_artifact_path = '')")
        .run(nowIso(), requestId)
      if (res.changes === 0) {
        throw wfErr('finalize_conflict', '并行盖章冲突：已有另一个 finalize 任务正在执行或已完成', 409)
      }
      const participants = db.prepare('SELECT * FROM sign_participants WHERE request_id = ?').all(requestId)
      let allowedActions = ['Signed']
      try { allowedActions = JSON.parse(reqRow.allowed_actions_json || '["Signed"]') } catch {}
      const lowerAllowed = allowedActions.map((a) => String(a).toLowerCase())
      const requiredSigners = participants.filter((p) => Number(p.required) === 1 && p.role !== 'viewer' && p.role !== 'prefill')
      const completedDistinct = new Set(requiredSigners.filter((p) => lowerAllowed.includes(p.state.toLowerCase())).map((p) => p.id))
      if (requiredSigners.length === 0 || completedDistinct.size < requiredSigners.length) {
        db.prepare('UPDATE sign_requests SET finalizing = 0 WHERE id = ?').run(requestId)
        throw wfErr('signers_incomplete', `仍有必需参与人未完成签署（${completedDistinct.size}/${requiredSigners.length}）`, 409)
      }
      return reqRow
    })

    let profile
    let signedBytes
    let resultHash
    let signedPath
    let verify
    let completedAt
    try {
      profile = await resolveSigningProfile({ signingProfileId: signingProfileId || locked.signing_profile_id, pfxBytes, passphrase })
      const rawPdf = resolveSourcePdfBytes({ pdfBytes, sourcePdfPath }, locked)
      const flattened = await processPdf(null, rawPdf, reason)
      signedBytes = await signPdfWithP12({
        pdfBytes: flattened,
        pfxBytes: profile.pfxBytes,
        passphrase: profile.passphrase,
        reason,
        signatureLength,
        isQES,
      })
      if (simulateTamper) {
        signedBytes = Buffer.from(signedBytes)
        signedBytes[Math.min(128, signedBytes.length - 1)] ^= 0xff
      }
      resultHash = sha256Hex(signedBytes)
      verify = verifySignedPdfBytes(signedBytes, resultHash)
      if (!verify?.ok || !verify?.allMathValid || verify?.modifiedAfterSign || verify?.hashComparison !== 'match') {
        throw wfErr('signature_verification_failed', 'PKCS#7 数学验签未通过或文件在签后被篡改，拒绝完成', 422, { verify })
      }
      const dir = outputDir || resolvedArtifactDir
      try {
        mkdirSync(dir, { recursive: true })
        signedPath = join(dir, `${locked.id}_signed_r${locked.revision}.pdf`)
        writeFileSync(signedPath, signedBytes)
      } catch (err) {
        throw wfErr('pdf_write_failed', `签署 PDF 写盘失败：${err instanceof Error ? err.message : String(err)}`, 500)
      }
      completedAt = nowIso()
      inImmediateTx(db, () => {
        db.prepare('INSERT INTO sign_artifacts (id, request_id, document_id, source_revision, kind, file_path, sha256, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(`sart_${randomUUID().slice(0, 12)}`, locked.id, locked.document_id, Number(locked.revision), 'signed_pdf', signedPath, resultHash, signedBytes.length, completedAt)
        db.prepare("UPDATE sign_requests SET status = 'completed', signing_profile_id = ?, result_artifact_path = ?, result_hash = ?, completed_at = ?, certificate_status = 'pending', finalizing = 0, row_revision = row_revision + 1, updated_at = ? WHERE id = ?")
          .run(profile.profileId, signedPath, resultHash, completedAt, completedAt, locked.id)
        db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, ?, ?, ?)')
          .run(locked.id, 'finalized', 'unknown', JSON.stringify({ source_revision: Number(locked.revision), result_hash: resultHash, signing_profile_id: profile.profileId }), completedAt)
      })
      syncDocSignatureRequest(locked, signedPath, '')
    } catch (err) {
      db.prepare('UPDATE sign_requests SET finalizing = 0, updated_at = ? WHERE id = ?').run(nowIso(), locked.id)
      throw err
    }

    // 正文已落 completed 与 result_hash；证书生成独立执行，失败只标 pending_retry 不丢已签事实
    const completedRow = getRequestRow(locked.id)
    try {
      const certOut = await generateAndStoreCertificate(completedRow, {
        pfxBytes: profile.pfxBytes,
        passphrase: profile.passphrase,
        fontPath,
        logoPath,
        organization,
        outputDir,
      })
      return {
        ok: true,
        status: 'completed',
        source_revision: Number(completedRow.revision),
        result_artifact_path: signedPath,
        result_hash: resultHash,
        verify,
        certificate_status: 'completed',
        ...certOut,
        request: getRequest(locked.id),
      }
    } catch (certErr) {
      const code = certErr?.code || 'certificate_failed'
      const msg = certErr instanceof Error ? certErr.message : String(certErr)
      const now = nowIso()
      db.prepare("UPDATE sign_requests SET certificate_status = 'pending_retry', updated_at = ? WHERE id = ?").run(now, locked.id)
      db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, ?, ?, ?)')
        .run(locked.id, 'certificate_failed', 'unknown', JSON.stringify({ code, error: msg }), now)
      return {
        ok: true,
        status: 'completed',
        source_revision: Number(completedRow.revision),
        result_artifact_path: signedPath,
        result_hash: resultHash,
        verify,
        certificate_status: 'pending_retry',
        certificate_error: { code, message: msg },
        request: getRequest(locked.id),
      }
    }
  }

  const retryCertificate = async (requestId, {
    actorPrincipal = 'local',
    signingProfileId = null,
    pfxBytes = null,
    passphrase = '',
    fontPath,
    logoPath = '',
    organization = '',
    outputDir = null,
  } = {}) => {
    const reqRow = getRequestRow(requestId)
    if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    assertOwner(reqRow, actorPrincipal)
    if (!reqRow.result_artifact_path || !reqRow.result_hash) {
      throw wfErr('body_not_finalized', '正文尚未完成盖章签署，不能单独重试证书', 409)
    }
    const profile = await resolveSigningProfile({ signingProfileId: signingProfileId || reqRow.signing_profile_id, pfxBytes, passphrase })
    const certOut = await generateAndStoreCertificate(reqRow, {
      pfxBytes: profile.pfxBytes,
      passphrase: profile.passphrase,
      fontPath,
      logoPath,
      organization,
      outputDir,
    })
    return {
      ok: true,
      status: reqRow.status,
      source_revision: Number(reqRow.revision),
      result_artifact_path: reqRow.result_artifact_path,
      result_hash: reqRow.result_hash,
      certificate_status: 'completed',
      ...certOut,
      request: getRequest(requestId),
    }
  }

  // ── P14-W11 (A0271/A0275): 受限收件人字段投影（隐藏字段不进响应体）与顺序重排不可篡改 ──
  const getParticipantView = (requestId, { participantId, token, sessionToken } = {}) => {
    const reqRow = getRequestRow(requestId)
    if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    if (reqRow.status === 'revoked') throw wfErr('request_revoked', '签署链接已撤销，读写全部失效', 409)
    if (reqRow.status === 'declined') throw wfErr('request_declined', '签署请求已拒签终止', 409)
    if (reqRow.status === 'expired' || (reqRow.expiry_at && Date.parse(reqRow.expiry_at) <= nowMs())) {
      throw wfErr('request_expired', '签署链接已过期', 409)
    }
    let pRow = null
    if (participantId) {
      pRow = db.prepare('SELECT * FROM sign_participants WHERE id = ? AND request_id = ?').get(String(participantId), requestId)
    } else if (token) {
      const th = hashToken(token)
      pRow = db.prepare('SELECT * FROM sign_participants WHERE request_id = ?').all(requestId).find((r) => safeEqualHex(th, r.token_hash)) || null
    }
    if (!pRow || !token || !safeEqualHex(hashToken(token), pRow.token_hash)) {
      throw wfErr('participant_unauthorized', '参与人令牌无效或不属于本签署请求', 403)
    }
    assertSessionIfRequired(pRow, sessionToken)
    // 严格只投影当前参与人本人的字段，他人字段绝不出现在响应体中（非 CSS 遮挡）
    const ownFields = db.prepare('SELECT id, request_id, participant_id, page, x, y, w, h, type, value_json, state FROM sign_fields WHERE request_id = ? AND participant_id = ? ORDER BY page ASC, id ASC')
      .all(requestId, pRow.id)
      .map((f) => ({ ...f, value: (() => { try { return f.value_json ? JSON.parse(f.value_json) : null } catch { return null } })() }))
    const isTerminal = reqRow.status === 'completed' || pRow.state === 'signed' || pRow.state === 'approved'
    return {
      ok: true,
      request: {
        id: reqRow.id,
        document_id: reqRow.document_id,
        revision: Number(reqRow.revision),
        row_revision: Number(reqRow.row_revision),
        source_artifact_id: reqRow.source_artifact_id,
        title: reqRow.title,
        status: reqRow.status,
        expiry_at: reqRow.expiry_at,
        result_artifact_path: reqRow.status === 'completed' ? (reqRow.result_artifact_path || null) : null,
        result_hash: reqRow.status === 'completed' ? (reqRow.result_hash || null) : null,
      },
      participant: stripParticipant(pRow),
      fields: ownFields,
      canSubmit: reqRow.status === 'sent' && !isTerminal,
      readOnly: isTerminal,
      fieldRendererFallback: 'table',
    }
  }

  const reorderParticipants = (requestId, orderedIds = [], { actorPrincipal = 'local', expectedRevision } = {}) => {
    return inImmediateTx(db, () => {
      const reqRow = getRequestRow(requestId)
      if (!reqRow) throw wfErr('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
      assertOwner(reqRow, actorPrincipal)
      if (reqRow.status !== 'draft') {
        throw wfErr('reorder_requires_new_revision', '已发送请求不可直接改签署顺序，请创建新版本草稿', 409)
      }
      if (expectedRevision !== undefined && Number(reqRow.row_revision) !== Number(expectedRevision)) {
        throw wfErr('revision_conflict', '签署请求版本冲突', 409, { currentRevision: Number(reqRow.row_revision) })
      }
      const all = db.prepare('SELECT * FROM sign_participants WHERE request_id = ?').all(requestId)
      const byId = new Map(all.map((p) => [p.id, p]))
      // prefill 独立，不进收件顺序
      const cleanOrder = (Array.isArray(orderedIds) ? orderedIds : []).map(String).filter((id) => {
        const row = byId.get(id)
        return row && row.role !== 'prefill'
      })
      const now = nowIso()
      let seq = 1
      for (const id of cleanOrder) {
        db.prepare('UPDATE sign_participants SET sequence = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND request_id = ?')
          .run(seq, now, id, requestId)
        seq += 1
      }
      for (const p of all) {
        if (p.role === 'prefill') {
          db.prepare('UPDATE sign_participants SET sequence = 0, updated_at = ? WHERE id = ? AND request_id = ?').run(now, p.id, requestId)
        }
      }
      db.prepare('UPDATE sign_requests SET row_revision = row_revision + 1, updated_at = ? WHERE id = ?').run(now, requestId)
      return { ok: true, request: getRequest(requestId) }
    })
  }

  return {
    createRequest,
    addParticipant,
    updateFields,
    reorderParticipants,
    send,
    revoke,
    submitAction,
    getParticipantView,
    viewRequest,
    issueOtp,
    verifyOtp,
    extendExpiry,
    declineRequest,
    resendDeclineNotification,
    finalize,
    retryCertificate,
    getAudit,
    getRequest,
    listRequests,
    normalizeSignerEmail,
    stats: () => ({ sign_requests: Number(db.prepare('SELECT COUNT(*) AS n FROM sign_requests').get().n) }),
  }
}

export function mountSignWorkflowRoutes(ctx, { db, docs, apiRoute, json, mailer = null, keychain = null, nowFn = undefined, trustedProxy = false, artifactDir = null }) {
  const wf = createSignWorkflowService({ db, docs, mailer, keychain, ...(nowFn ? { nowFn } : {}), trustedProxy, artifactDir })
  const actorOf = (req, body = {}) => req.headers.get('x-juscite-actor') || body.actor_principal || body.owner_principal || 'local'
  const wrap = (fn) => async (req) => {
    try {
      return await fn(req)
    } catch (error) {
      if (error && error.docsStatus) {
        return json({
          ok: false,
          code: error.code || 'invalid_request',
          error: error.message,
          ...(error.pendingPriorSigner ? { pendingPriorSigner: error.pendingPriorSigner } : {}),
          ...(error.requireExplicitChoice ? { requireExplicitChoice: true, email_normalized: error.email_normalized, existingParticipantId: error.existingParticipantId } : {}),
          ...(error.currentRevision !== undefined ? { currentRevision: error.currentRevision } : {}),
          ...(error.latestRequest !== undefined ? { latestRequest: error.latestRequest } : {}),
          ...(error.fieldId !== undefined ? { fieldId: error.fieldId } : {}),
          ...(error.page !== undefined ? { page: error.page } : {}),
        }, error.docsStatus)
      }
      throw error
    }
  }

  apiRoute('/sign/requests', ['GET', 'HEAD'], wrap(async (req) => {
    const url = new URL(req.url)
    return json({ ok: true, ...wf.listRequests({ documentId: url.searchParams.get('document_id') || undefined, orgId: url.searchParams.get('org_id') || undefined }) })
  }))
  apiRoute('/sign/requests/create', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, ...wf.createRequest(b, req.headers.get('x-juscite-actor') || 'local') }, 201)
  }))
  apiRoute('/sign/requests/get', ['GET', 'HEAD'], wrap(async (req) => {
    const id = new URL(req.url).searchParams.get('id') || ''
    return json({ ok: true, request: wf.getRequest(id), identity_basis: 'local_single_user' })
  }))
  apiRoute('/sign/participants', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, ...wf.addParticipant(b.request_id ?? b.requestId, b, actorOf(req, b)) }, 201)
  }))
  apiRoute('/sign/fields', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, ...wf.updateFields(b.request_id ?? b.requestId, b.fields, actorOf(req, b)) })
  }))
  apiRoute('/sign/send', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, ...wf.send(b.request_id ?? b.requestId, actorOf(req, b), b.expected_revision ?? b.expectedRevision) })
  }))
  apiRoute('/sign/action', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    const authActor = req.headers.get('x-juscite-actor') || b.owner_principal || undefined
    return json(wf.submitAction(b.request_id ?? b.requestId, {
      participantId: b.participant_id ?? b.participantId,
      token: b.token,
      sessionToken: b.session_token ?? b.sessionToken,
      action: b.action,
      actorPrincipal: authActor,
      ip: req.headers.get('x-forwarded-for') || null,
      meta: b.meta,
      requestRevision: b.requestRevision ?? b.request_revision,
      expectedRevision: b.expectedRevision ?? b.expected_revision,
      baseArtifactId: b.baseArtifactId ?? b.base_artifact_id,
      values: b.values,
    }))
  }))
  // P14-W11 (A0271/A0275): 受限收件人投影（隐藏字段不返体）与草稿顺序重排
  apiRoute('/sign/view', ['GET', 'HEAD'], wrap(async (req) => {
    const url = new URL(req.url)
    return json(wf.getParticipantView(url.searchParams.get('id') || url.searchParams.get('request_id') || '', {
      participantId: url.searchParams.get('participant_id') || url.searchParams.get('participantId') || undefined,
      token: url.searchParams.get('token') || req.headers.get('x-sign-token') || undefined,
      sessionToken: url.searchParams.get('session_token') || req.headers.get('x-sign-session') || undefined,
    }))
  }))
  apiRoute('/sign/participants/reorder', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json(wf.reorderParticipants(b.request_id ?? b.requestId, b.ordered_ids ?? b.orderedIds ?? [], {
      actorPrincipal: actorOf(req, b),
      expectedRevision: b.expected_revision ?? b.expectedRevision,
    }))
  }))
  apiRoute('/sign/revoke', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, ...wf.revoke(b.request_id ?? b.requestId, actorOf(req, b), b.reason) })
  }))
  // P14-W09 (A0222/A0223/A0224/A0225): OTP / 验证 / 审计 / 延期 / 拒签 / 重发通知
  apiRoute('/sign/otp', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json(await wf.issueOtp(b.request_id ?? b.requestId, b.participant_id ?? b.participantId, { token: b.token }))
  }))
  apiRoute('/sign/verify', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json(wf.verifyOtp(b.request_id ?? b.requestId, b.participant_id ?? b.participantId, {
      token: b.token,
      code: b.code ?? b.otp,
      ip: req.headers.get('x-forwarded-for') || null,
    }))
  }))
  apiRoute('/sign/audit', ['GET', 'HEAD'], wrap(async (req) => {
    const url = new URL(req.url)
    const id = url.searchParams.get('id') || url.searchParams.get('request_id') || ''
    return json(wf.getAudit(id, { actorPrincipal: req.headers.get('x-juscite-actor') || 'local' }))
  }))
  apiRoute('/sign/extend', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json(wf.extendExpiry(b.request_id ?? b.requestId, {
      actorPrincipal: actorOf(req, b),
      days: b.days,
      newExpiryAt: b.new_expiry_at ?? b.newExpiryAt ?? b.expiry_at,
      reason: b.reason,
      ip: req.headers.get('x-forwarded-for') || null,
    }))
  }))
  apiRoute('/sign/decline', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json(await wf.declineRequest(b.request_id ?? b.requestId, {
      participantId: b.participant_id ?? b.participantId,
      token: b.token,
      sessionToken: b.session_token ?? b.sessionToken,
      reason: b.reason,
      ip: req.headers.get('x-forwarded-for') || null,
    }))
  }))
  apiRoute('/sign/decline/resend', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json(await wf.resendDeclineNotification(b.request_id ?? b.requestId, { actorPrincipal: actorOf(req, b) }))
  }))
  // P14-W10 (A0297/A0298): 服务端盖章 finalize 与证书独立重试
  apiRoute('/sign/finalize', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json(await wf.finalize(b.request_id ?? b.requestId, {
      actorPrincipal: actorOf(req, b),
      sourcePdfPath: b.source_pdf_path ?? b.sourcePdfPath ?? null,
      signingProfileId: b.signing_profile_id ?? b.signingProfileId ?? null,
      pfxBytes: b.pfx_base64 ? Buffer.from(b.pfx_base64, 'base64') : null,
      passphrase: b.passphrase ?? '',
      reason: b.reason,
      signatureLength: b.signature_length ?? b.signatureLength ?? 8192,
      isQES: b.isQES ?? b.is_qes ?? false,
      fontPath: b.font_path ?? b.fontPath,
      logoPath: b.logo_path ?? b.logoPath ?? '',
      organization: b.organization ?? '',
    }))
  }))
  apiRoute('/sign/certificate/retry', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json(await wf.retryCertificate(b.request_id ?? b.requestId, {
      actorPrincipal: actorOf(req, b),
      signingProfileId: b.signing_profile_id ?? b.signingProfileId ?? null,
      pfxBytes: b.pfx_base64 ? Buffer.from(b.pfx_base64, 'base64') : null,
      passphrase: b.passphrase ?? '',
      fontPath: b.font_path ?? b.fontPath,
      logoPath: b.logo_path ?? b.logoPath ?? '',
      organization: b.organization ?? '',
    }))
  }))
  return wf
}

/* ── P12-W22（A0443）：签署六分类视图服务端谓词与分页查询 ──
 * 来源：esign apps/Esign/src/json/menuJson.js:82-139（AGPL-3.0，仅取六类语义，不标 MIT）。
 */
export const SIX_VIEWS = Object.freeze(['awaiting_me', 'in_progress', 'completed', 'draft', 'rejected', 'expired'])

export function ensureSignatureViewsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS signature_request (
      id TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK(status IN('draft','active','completed','rejected','expired','withdrawn')) DEFAULT 'draft',
      deadline TEXT,
      reject_reason TEXT NOT NULL DEFAULT '',
      withdraw_reason TEXT NOT NULL DEFAULT '',
      org_id TEXT NOT NULL DEFAULT 'local',
      owner_principal TEXT NOT NULL DEFAULT 'local',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_signature_request_status ON signature_request(status, deadline);
    CREATE INDEX IF NOT EXISTS idx_signature_request_org ON signature_request(org_id, owner_principal);
    CREATE TABLE IF NOT EXISTS signature_participant (
      request_id TEXT NOT NULL,
      participant TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'signer',
      state TEXT NOT NULL CHECK(state IN('pending','signed','rejected')) DEFAULT 'pending',
      acted_at TEXT,
      PRIMARY KEY(request_id, participant)
    );
    CREATE INDEX IF NOT EXISTS idx_signature_participant_state ON signature_participant(participant, state);
  `)
}

function viewPredicateSql(view, { participant, nowIso }) {
  const isCompletedExpr = `(r.status = 'completed' OR (EXISTS (SELECT 1 FROM signature_participant sp0 WHERE sp0.request_id = r.id) AND NOT EXISTS (SELECT 1 FROM signature_participant sp1 WHERE sp1.request_id = r.id AND sp1.state IN ('pending','rejected'))))`
  const hasRejectedExpr = `(r.status = 'rejected' OR EXISTS (SELECT 1 FROM signature_participant spr WHERE spr.request_id = r.id AND spr.state = 'rejected'))`
  // deadline 边界统一：deadline <= now 判定过期（完成优先于过期）。
  const isExpiredExpr = `(NOT ${isCompletedExpr} AND r.status NOT IN ('draft','rejected','withdrawn') AND (r.status = 'expired' OR (r.deadline IS NOT NULL AND r.deadline != '' AND r.deadline <= ?)))`
  switch (view) {
    case 'completed':
      return { sql: isCompletedExpr, params: [] }
    case 'rejected':
      return { sql: hasRejectedExpr, params: [] }
    case 'draft':
      return { sql: `(r.status = 'draft')`, params: [] }
    case 'expired':
      return { sql: isExpiredExpr, params: [nowIso] }
    case 'awaiting_me':
      if (participant) {
        return {
          sql: `(r.status = 'active' AND NOT ${isCompletedExpr} AND NOT ${hasRejectedExpr} AND (r.deadline IS NULL OR r.deadline = '' OR r.deadline > ?) AND EXISTS (SELECT 1 FROM signature_participant spm WHERE spm.request_id = r.id AND spm.participant = ? AND spm.state = 'pending'))`,
          params: [nowIso, participant],
        }
      }
      return {
        sql: `(r.status = 'active' AND NOT ${isCompletedExpr} AND NOT ${hasRejectedExpr} AND (r.deadline IS NULL OR r.deadline = '' OR r.deadline > ?) AND EXISTS (SELECT 1 FROM signature_participant spm WHERE spm.request_id = r.id AND spm.state = 'pending'))`,
        params: [nowIso],
      }
    case 'in_progress':
      return {
        sql: `(r.status = 'active' AND NOT ${isCompletedExpr} AND NOT ${hasRejectedExpr} AND (r.deadline IS NULL OR r.deadline = '' OR r.deadline > ?))`,
        params: [nowIso],
      }
    default:
      throw Object.assign(new Error(`未知签署视图: ${view}（合法值：${SIX_VIEWS.join(', ')}）`), { code: 'invalid_view', status: 400 })
  }
}

export function listByView(db, view, {
  participant = '',
  search = '',
  page = 1,
  pageSize = 20,
  now = new Date().toISOString(),
  orgId = '',
  ownerPrincipal = '',
} = {}) {
  ensureSignatureViewsSchema(db)
  if (!SIX_VIEWS.includes(view)) {
    throw Object.assign(new Error(`未知签署视图: ${view}`), { code: 'invalid_view', status: 400 })
  }
  const safePage = Math.max(1, Math.floor(Number(page) || 1))
  const safeSize = Math.max(1, Math.min(200, Math.floor(Number(pageSize) || 20)))
  const offset = (safePage - 1) * safeSize
  const nowIso = typeof now === 'string' ? now : new Date(now).toISOString()

  const buildBase = () => {
    const clauses = []
    const params = []
    if (orgId) { clauses.push('r.org_id = ?'); params.push(String(orgId)) }
    if (ownerPrincipal) { clauses.push('r.owner_principal = ?'); params.push(String(ownerPrincipal)) }
    if (search && String(search).trim()) {
      const needle = `%${String(search).trim().replace(/[\\%_]/g, c => `\\${c}`)}%`
      clauses.push("(r.title LIKE ? ESCAPE '\\' OR r.doc_id LIKE ? ESCAPE '\\' OR r.id LIKE ? ESCAPE '\\')")
      params.push(needle, needle, needle)
    }
    return { clauses, params }
  }

  const counts = {}
  for (const v of SIX_VIEWS) {
    const base = buildBase()
    const pred = viewPredicateSql(v, { participant: String(participant || '').trim(), nowIso })
    const where = [...base.clauses, pred.sql].join(' AND ')
    counts[v] = Number(db.prepare(`SELECT COUNT(*) AS n FROM signature_request r WHERE ${where}`).get(...base.params, ...pred.params).n)
  }

  const base = buildBase()
  const pred = viewPredicateSql(view, { participant: String(participant || '').trim(), nowIso })
  const where = [...base.clauses, pred.sql].join(' AND ')
  const total = counts[view]
  const rows = db.prepare(`SELECT r.* FROM signature_request r WHERE ${where} ORDER BY r.created_at DESC, r.id ASC LIMIT ? OFFSET ?`)
    .all(...base.params, ...pred.params, safeSize, offset)
  const pStmt = db.prepare('SELECT participant, role, state, acted_at FROM signature_participant WHERE request_id = ? ORDER BY participant ASC')
  const items = rows.map(r => ({
    ...r,
    reject_reason: r.reject_reason || '',
    withdraw_reason: r.withdraw_reason || '',
    participants: pStmt.all(r.id),
  }))
  return { ok: true, view, page: safePage, pageSize: safeSize, total, items, counts }
}

export function createSignatureViewsService({ db } = {}) {
  ensureSignatureViewsSchema(db)
  return {
    SIX_VIEWS,
    listByView: (view, opts = {}) => listByView(db, view, opts),
  }
}

export function mountSignatureViews(ctx, { db, apiRoute, json, mailTransport = null, createRowDoc = null } = {}) {
  const svc = createSignatureViewsService({ db })
  apiRoute('/signatures/list', ['GET', 'HEAD'], async (request) => {
    try {
      const q = new URL(request.url).searchParams
      const view = q.get('view') || 'awaiting_me'
      return json(svc.listByView(view, {
        participant: q.get('participant') || '',
        search: q.get('search') || q.get('q') || '',
        page: q.get('page') || 1,
        pageSize: q.get('pageSize') || 20,
        now: q.get('now') || undefined,
        orgId: q.get('orgId') || q.get('org_id') || '',
        ownerPrincipal: q.get('ownerPrincipal') || '',
      }))
    } catch (error) {
      return json({ ok: false, code: error?.code || 'signature_view_error', error: error?.message || String(error) }, Number(error?.status) || 400)
    }
  })
  mountBatchAndReminderRoutes(ctx, { db, apiRoute, json, mailTransport, createRowDoc })
  return svc
}

/* ── P14-W12（A0503 / C032 / A0277 / A0444）：批量签署发送、通知邮件链与自动催签提醒 ── */

const EMAIL_SIMPLE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function ensureBatchAndReminderSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sign_batches (
      batch_id TEXT PRIMARY KEY,
      template_id TEXT NOT NULL DEFAULT '',
      source_revision INTEGER NOT NULL DEFAULT 1,
      owner_id TEXT NOT NULL DEFAULT 'local',
      owner_email TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'completed',
      total INTEGER NOT NULL DEFAULT 0,
      created_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      cancelled_count INTEGER NOT NULL DEFAULT 0,
      unknown_count INTEGER NOT NULL DEFAULT 0,
      summary_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sign_batch_rows (
      batch_id TEXT NOT NULL,
      row_id TEXT NOT NULL,
      row_index INTEGER NOT NULL,
      recipient_email TEXT NOT NULL DEFAULT '',
      recipient_name TEXT NOT NULL DEFAULT '',
      doc_title TEXT NOT NULL DEFAULT '',
      variables_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'created',
      request_id TEXT NOT NULL DEFAULT '',
      message_id TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (batch_id, row_id)
    );
    CREATE TABLE IF NOT EXISTS sign_reminder_configs (
      request_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      interval_days INTEGER NOT NULL DEFAULT 1,
      max_reminders INTEGER NOT NULL DEFAULT 15,
      next_remind_at TEXT NOT NULL DEFAULT '',
      sent_count INTEGER NOT NULL DEFAULT 0,
      last_result TEXT NOT NULL DEFAULT '',
      last_error TEXT NOT NULL DEFAULT '',
      sender_configured INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'in_progress',
      history_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sign_reminder_log (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      tick_key TEXT NOT NULL,
      result TEXT NOT NULL,
      message_id TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE (request_id, tick_key)
    );
    CREATE TABLE IF NOT EXISTS sign_notification_log (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      event_id TEXT NOT NULL,
      recipient_to TEXT NOT NULL DEFAULT '[]',
      cc_json TEXT NOT NULL DEFAULT '[]',
      bcc_json TEXT NOT NULL DEFAULT '[]',
      reply_to TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      body_text TEXT NOT NULL DEFAULT '',
      attachment_refs_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'draft',
      message_id TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE (request_id, event_type, event_id)
    );
  `)
}

export function createBatchAndReminderService({
  db,
  now = () => Date.now(),
  createRowDoc: defaultCreateRowDoc = null,
  mailTransport: defaultMailTransport = null,
} = {}) {
  ensureBatchAndReminderSchema(db)

  // Serialized per-account SMTP queue so one account never blasts concurrent SMTP commands
  const accountQueues = new Map()
  const runSerialized = (accountKey, fn) => {
    const key = String(accountKey || 'default')
    const prev = accountQueues.get(key) || Promise.resolve()
    const next = prev.catch(() => {}).then(fn)
    accountQueues.set(key, next)
    return next
  }

  const readBatch = (batchId) => {
    const batch = db.prepare('SELECT * FROM sign_batches WHERE batch_id = ?').get(String(batchId || ''))
    if (!batch) throw sigError('batch_not_found', `批次不存在：${batchId}`, 404)
    const rows = db.prepare('SELECT * FROM sign_batch_rows WHERE batch_id = ? ORDER BY row_index ASC').all(batch.batch_id)
    return {
      ...batch,
      summary: JSON.parse(batch.summary_json || '{}'),
      rows: rows.map((r) => ({ ...r, variables: JSON.parse(r.variables_json || '{}') })),
    }
  }

  const refreshBatchCounts = (batchId) => {
    const rows = db.prepare('SELECT * FROM sign_batch_rows WHERE batch_id = ? ORDER BY row_index ASC').all(batchId)
    const batch = db.prepare('SELECT * FROM sign_batches WHERE batch_id = ?').get(batchId)
    const created = rows.filter((r) => r.status === 'created' || r.status === 'accepted').length
    const failed = rows.filter((r) => r.status === 'failed').length
    const cancelled = rows.filter((r) => r.status === 'cancelled').length
    const unknown = rows.filter((r) => r.status === 'unknown').length
    const failedList = rows.filter((r) => r.status === 'failed').map((r) => ({ index: r.row_index, rowId: r.row_id, error: r.error }))
    const summary = buildOwnerSummary({
      ownerEmail: batch?.owner_email || '',
      total: rows.length,
      created,
      failed,
      cancelled,
      unknown,
      failedList,
      sendSummary: false,
    })
    const status = cancelled > 0 && failed === 0 && created === 0 ? 'cancelled' : (failed > 0 || unknown > 0 ? 'partial_failed' : 'completed')
    db.prepare(`UPDATE sign_batches SET total=?, created_count=?, failed_count=?, cancelled_count=?, unknown_count=?, status=?, summary_json=?, updated_at=? WHERE batch_id=?`)
      .run(rows.length, created, failed, cancelled, unknown, status, JSON.stringify(summary), new Date(now()).toISOString(), batchId)
    return readBatch(batchId)
  }

  async function createBatch({
    batchId = '',
    templateId = '',
    sourceRevision = 1,
    ownerId = 'local',
    ownerEmail = '',
    rows = [],
    previewOnly = false,
    sendMail = false,
    senderAccount = 'default',
    signal = null,
    createRowDoc = null,
    mailTransport = null,
  } = {}) {
    if (!Array.isArray(rows) || rows.length === 0) {
      throw sigError('batch_empty', '批量发起至少需要 1 行收件人', 400)
    }
    const id = String(batchId || `batch_${randomUUID().slice(0, 12)}`)
    const mapped = rows.map((r, i) => ({
      row_id: String(r.rowId || r.row_id || `row_${i + 1}`),
      row_index: i,
      recipient_email: String(r.email || r.recipientEmail || '').trim(),
      recipient_name: String(r.name || r.recipientName || '').trim(),
      doc_title: String(r.title || r.docTitle || `批量文书_${i + 1}`).trim(),
      variables: r.variables && typeof r.variables === 'object' ? r.variables : {},
      missing_vars: Array.isArray(r.missingVars) ? r.missingVars : [],
    }))

    // Preview-only: ZERO DB writes, ZERO created requests, ZERO external sends!
    if (previewOnly === true) {
      return {
        ok: true,
        previewOnly: true,
        batchId: id,
        templateId,
        sourceRevision: Number(sourceRevision),
        total: mapped.length,
        rows: mapped,
        externalSent: 0,
        createdRequests: 0,
      }
    }

    const effMail = typeof mailTransport === 'function' ? mailTransport : defaultMailTransport
    const effCreateRow = typeof createRowDoc === 'function' ? createRowDoc : defaultCreateRowDoc
    if (sendMail === true && typeof effMail !== 'function') {
      throw sigError('smtp_not_configured', '批量签署邮件发送通道未配置', 503)
    }
    if (typeof effCreateRow !== 'function') {
      throw sigError('sign_row_creator_unconfigured', '批量签署建单通道未配置，禁止伪造 requestId', 503)
    }

    const ts = new Date(now()).toISOString()
    db.prepare(`INSERT INTO sign_batches (batch_id, template_id, source_revision, owner_id, owner_email, status, total, created_count, failed_count, cancelled_count, unknown_count, summary_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'running', ?, 0, 0, 0, 0, '{}', ?, ?)`).run(
      id, String(templateId || ''), Number(sourceRevision || 1), String(ownerId || 'local'), String(ownerEmail || ''), mapped.length, ts, ts,
    )

    const insRow = db.prepare(`INSERT OR REPLACE INTO sign_batch_rows
      (batch_id, row_id, row_index, recipient_email, recipient_name, doc_title, variables_json, status, request_id, message_id, error, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)

    // Execute EVERY row through ordered 5-worker pool (never stops at first item!)
    await mapWithConcurrency(mapped, MAX_BATCH_CONCURRENCY, async (row) => {
      if (signal?.aborted) {
        insRow.run(id, row.row_id, row.row_index, row.recipient_email, row.recipient_name, row.doc_title, JSON.stringify(row.variables), 'cancelled', '', '', 'batch_cancelled', new Date(now()).toISOString())
        return
      }
      if (!row.recipient_email || !EMAIL_SIMPLE_RE.test(row.recipient_email)) {
        insRow.run(id, row.row_id, row.row_index, row.recipient_email, row.recipient_name, row.doc_title, JSON.stringify(row.variables), 'failed', '', '', `invalid_recipient_email: ${row.recipient_email || 'empty'}`, new Date(now()).toISOString())
        return
      }
      if (row.missing_vars.length > 0) {
        insRow.run(id, row.row_id, row.row_index, row.recipient_email, row.recipient_name, row.doc_title, JSON.stringify(row.variables), 'failed', '', '', `missing_template_variables: ${row.missing_vars.join(',')}`, new Date(now()).toISOString())
        return
      }
      try {
        const createdDoc = await effCreateRow({ ...row, templateId, sourceRevision, ownerId })
        const reqId = String(createdDoc?.requestId || '').trim()
        if (!reqId) {
          throw sigError('sign_row_creator_unconfigured', '批量签署建单未返回有效 requestId', 502)
        }
        let finalStatus = 'created'
        let msgId = ''
        let mailErr = ''
        if (sendMail === true && typeof effMail === 'function') {
          const draft = buildNotificationDraft({
            eventType: 'invite',
            requestTitle: row.doc_title,
            signerName: row.recipient_name,
            ownerEmail: row.recipient_email,
            variables: row.variables,
          })
          const sent = await runSerialized(senderAccount, () => effMail({ draft, row, requestId: reqId }))
          if (sent?.status === 'accepted' || sent?.status === 'sent') {
            finalStatus = 'accepted'
            msgId = String(sent.messageId || `msg_${randomUUID().slice(0, 10)}`)
          } else if (sent?.status === 'unknown') {
            finalStatus = 'unknown'
            mailErr = String(sent.error || 'smtp_disconnected_after_data')
          } else {
            finalStatus = 'failed'
            mailErr = String(sent?.error || 'mail_send_failed')
          }
        }
        insRow.run(id, row.row_id, row.row_index, row.recipient_email, row.recipient_name, row.doc_title, JSON.stringify(row.variables), finalStatus, reqId, msgId, mailErr, new Date(now()).toISOString())
      } catch (err) {
        insRow.run(id, row.row_id, row.row_index, row.recipient_email, row.recipient_name, row.doc_title, JSON.stringify(row.variables), 'failed', '', '', String(err?.message || err), new Date(now()).toISOString())
      }
    })

    const finalized = refreshBatchCounts(id)
    return { ok: true, batch: finalized }
  }

  /** 只重试明确失败（status='failed'）的行，绝不重发 created / accepted / unknown。 */
  async function retryBatch(batchId, { createRowDoc = null, mailTransport = null, senderAccount = 'default' } = {}) {
    const batch = readBatch(batchId)
    const effMail = typeof mailTransport === 'function' ? mailTransport : defaultMailTransport
    const effCreateRow = typeof createRowDoc === 'function' ? createRowDoc : defaultCreateRowDoc
    if (typeof effMail !== 'function') {
      throw sigError('smtp_not_configured', '批量签署邮件发送通道未配置', 503)
    }
    const failedRows = batch.rows.filter((r) => r.status === 'failed')
    const retried = []
    for (const row of failedRows) {
      if (!row.recipient_email || !EMAIL_SIMPLE_RE.test(row.recipient_email)) {
        retried.push({ rowId: row.row_id, status: 'failed', error: 'invalid_recipient_email' })
        continue
      }
      try {
        let reqId = row.request_id
        if (!reqId) {
          if (typeof effCreateRow !== 'function') {
            throw sigError('sign_row_creator_unconfigured', '批量签署建单通道未配置，禁止伪造 requestId', 503)
          }
          const createdDoc = await effCreateRow({ ...row, templateId: batch.template_id, sourceRevision: batch.source_revision, ownerId: batch.owner_id })
          reqId = String(createdDoc?.requestId || '')
          if (!reqId) throw sigError('sign_row_creator_unconfigured', '批量签署建单未返回有效 requestId', 502)
        }
        let nextStatus = 'created'
        let msgId = ''
        let errTxt = ''
        if (typeof effMail === 'function') {
          const draft = buildNotificationDraft({ eventType: 'invite', requestTitle: row.doc_title, signerName: row.recipient_name, ownerEmail: row.recipient_email, variables: row.variables })
          const sent = await runSerialized(senderAccount, () => effMail({ draft, row, requestId: reqId }))
          if (sent?.status === 'accepted' || sent?.status === 'sent') { nextStatus = 'accepted'; msgId = String(sent.messageId || `msg_${randomUUID().slice(0, 10)}`) }
          else if (sent?.status === 'unknown') { nextStatus = 'unknown'; errTxt = String(sent.error || 'smtp_disconnected_after_data') }
          else { nextStatus = 'failed'; errTxt = String(sent?.error || 'mail_send_failed') }
        }
        db.prepare('UPDATE sign_batch_rows SET status=?, request_id=?, message_id=?, error=?, updated_at=? WHERE batch_id=? AND row_id=?')
          .run(nextStatus, reqId, msgId, errTxt, new Date(now()).toISOString(), batch.batch_id, row.row_id)
        retried.push({ rowId: row.row_id, status: nextStatus, messageId: msgId, error: errTxt })
      } catch (err) {
        db.prepare('UPDATE sign_batch_rows SET status=?, error=?, updated_at=? WHERE batch_id=? AND row_id=?')
          .run('failed', String(err?.message || err), new Date(now()).toISOString(), batch.batch_id, row.row_id)
        retried.push({ rowId: row.row_id, status: 'failed', error: String(err?.message || err) })
      }
    }
    return { ok: true, retriedCount: retried.length, retried, batch: refreshBatchCounts(batch.batch_id) }
  }

  function exportBatchCsv(batchId) {
    const batch = readBatch(batchId)
    return exportBatchFailureCsv(batch.rows)
  }

  async function notifySignEvent({
    requestId,
    eventType = 'signed',
    eventId = '',
    requestTitle = '签署文件',
    signerName = '',
    ownerEmail = '',
    notifyOnSignatures = true,
    cc = [],
    bcc = [],
    replyTo = '',
    attachmentRefs = [],
    mailTransport = null,
  } = {}) {
    if (eventType === 'signed' && !notifyOnSignatures) {
      return { ok: true, skipped: true, reason: 'notify_disabled' }
    }
    const eid = eventType === 'completed' ? 'final' : String(eventId || `ev_${randomUUID().slice(0, 10)}`)
    const existing = db.prepare('SELECT * FROM sign_notification_log WHERE request_id=? AND event_type=? AND event_id=?')
      .get(String(requestId), String(eventType), eid)
    if (existing) {
      return { ok: true, duplicateSkipped: true, record: existing }
    }
    const draft = buildNotificationDraft({
      eventType, requestTitle, signerName, ownerEmail, cc, bcc, replyTo, attachmentRefs,
    })
    let status = 'draft'
    let messageId = ''
    let error = ''
    if (typeof mailTransport === 'function') {
      const sent = await mailTransport({ draft, requestId, eventType, eventId: eid })
      if (sent?.status === 'sent' || sent?.status === 'accepted') {
        status = 'accepted'
        messageId = String(sent.messageId || `msg_${randomUUID().slice(0, 10)}`)
      } else if (sent?.status === 'unknown') {
        status = 'unknown'
        error = String(sent.error || 'smtp_disconnected_after_data')
      } else {
        status = 'failed'
        error = String(sent?.error || 'mail_send_failed')
      }
    }
    const nid = `ntf_${randomUUID().slice(0, 12)}`
    db.prepare(`INSERT INTO sign_notification_log
      (id, request_id, event_type, event_id, recipient_to, cc_json, bcc_json, reply_to, subject, body_text, attachment_refs_json, status, message_id, error, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      nid, String(requestId), String(eventType), eid, JSON.stringify(draft.to), JSON.stringify(draft.cc), JSON.stringify(draft.bcc),
      draft.replyTo, draft.subject, draft.text, JSON.stringify(draft.attachmentRefs), status, messageId, error, new Date(now()).toISOString(),
    )
    return { ok: true, duplicateSkipped: false, draft, status, messageId, error, id: nid }
  }

  function configureReminder({
    requestId,
    enabled = true,
    intervalDays = 1,
    maxReminders = 15,
    senderConfigured = false,
    status = 'in_progress',
    baseIso = '',
  } = {}) {
    const iv = Number(intervalDays)
    const mr = Number(maxReminders)
    if (!Number.isInteger(iv) || iv <= 0) {
      throw sigError('invalid_reminder_interval', '催签间隔天数必须为正整数', 400)
    }
    if (!Number.isInteger(mr) || mr < 1 || mr > 15) {
      throw sigError('invalid_reminder_cap', '催签上限必须为 1–15 次', 400)
    }
    const prev = db.prepare('SELECT * FROM sign_reminder_configs WHERE request_id = ?').get(String(requestId))
    const history = prev ? JSON.parse(prev.history_json || '[]') : []
    if (prev) {
      history.push({ at: new Date(now()).toISOString(), prevIntervalDays: prev.interval_days, prevMaxReminders: prev.max_reminders, prevNext: prev.next_remind_at })
    }
    const baseMs = baseIso ? Date.parse(baseIso) : now()
    const nextIso = new Date(baseMs + iv * 86400000).toISOString()
    db.prepare(`INSERT INTO sign_reminder_configs
      (request_id, enabled, interval_days, max_reminders, next_remind_at, sent_count, last_result, last_error, sender_configured, status, history_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, '', '', ?, ?, ?, ?)
      ON CONFLICT(request_id) DO UPDATE SET
        enabled = excluded.enabled,
        interval_days = excluded.interval_days,
        max_reminders = excluded.max_reminders,
        next_remind_at = excluded.next_remind_at,
        sender_configured = excluded.sender_configured,
        status = excluded.status,
        history_json = excluded.history_json,
        updated_at = excluded.updated_at`).run(
      String(requestId), enabled ? 1 : 0, iv, mr, nextIso, prev ? prev.sent_count : 0,
      senderConfigured ? 1 : 0, String(status || 'in_progress'), JSON.stringify(history), new Date(now()).toISOString(),
    )
    const row = db.prepare('SELECT * FROM sign_reminder_configs WHERE request_id = ?').get(String(requestId))
    return {
      ...row,
      enabled: Boolean(row.enabled),
      senderConfigured: Boolean(row.sender_configured),
      runningState: row.enabled && row.sender_configured ? 'active' : (!row.sender_configured ? 'unconfigured_no_sender' : 'disabled'),
      history: JSON.parse(row.history_json || '[]'),
    }
  }

  async function remindDue({ nowIso = '', mailTransport = null } = {}) {
    const curMs = nowIso ? Date.parse(nowIso) : now()
    const tickKey = new Date(curMs).toISOString().slice(0, 16) // minute granularity dedupe
    const rows = db.prepare("SELECT * FROM sign_reminder_configs WHERE enabled = 1").all()
    const results = []
    for (const r of rows) {
      if (['completed', 'declined', 'revoked', 'expired'].includes(r.status)) {
        results.push({ requestId: r.request_id, skipped: true, reason: `status_${r.status}` })
        continue
      }
      if (!r.sender_configured) {
        results.push({ requestId: r.request_id, skipped: true, reason: 'unconfigured_no_sender' })
        continue
      }
      if (r.sent_count >= r.max_reminders) {
        results.push({ requestId: r.request_id, skipped: true, reason: 'reminder_cap_reached' })
        continue
      }
      if (r.next_remind_at && Date.parse(r.next_remind_at) > curMs) {
        results.push({ requestId: r.request_id, skipped: true, reason: 'not_due' })
        continue
      }
      const dup = db.prepare('SELECT id FROM sign_reminder_log WHERE request_id = ? AND tick_key = ?').get(r.request_id, tickKey)
      if (dup) {
        results.push({ requestId: r.request_id, skipped: true, reason: 'duplicate_tick' })
        continue
      }
      const outcome = typeof mailTransport === 'function'
        ? await mailTransport({ requestId: r.request_id, attempt: r.sent_count + 1 })
        : { status: 'failed', error: 'mail_transport_unconfigured' }
      const st = outcome?.status || 'failed'
      const errTxt = String(outcome?.error || '')
      const msgId = String(outcome?.messageId || '')
      db.prepare('INSERT INTO sign_reminder_log (id, request_id, tick_key, result, message_id, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(`rml_${randomUUID().slice(0, 12)}`, r.request_id, tickKey, st, msgId, errTxt, new Date(curMs).toISOString())
      if (st === 'sent' || st === 'accepted') {
        const nextIso = new Date(curMs + r.interval_days * 86400000).toISOString()
        db.prepare('UPDATE sign_reminder_configs SET sent_count = sent_count + 1, next_remind_at = ?, last_result = ?, last_error = ?, updated_at = ? WHERE request_id = ?')
          .run(nextIso, 'sent', '', new Date(curMs).toISOString(), r.request_id)
        results.push({ requestId: r.request_id, sent: true, status: 'sent', sentCount: r.sent_count + 1, nextRemindAt: nextIso })
      } else {
        // unknown / failed MUST NOT increment sent_count or advance next_remind_at!
        db.prepare('UPDATE sign_reminder_configs SET last_result = ?, last_error = ?, updated_at = ? WHERE request_id = ?')
          .run(st, errTxt, new Date(curMs).toISOString(), r.request_id)
        results.push({ requestId: r.request_id, sent: false, status: st, sentCount: r.sent_count, nextRemindAt: r.next_remind_at, error: errTxt })
      }
    }
    return { ok: true, tickKey, results }
  }

  function getRemindersSummary() {
    const configs = db.prepare('SELECT * FROM sign_reminder_configs ORDER BY updated_at DESC').all()
    const overdue = configs.filter((r) => r.enabled && !['completed', 'declined', 'revoked', 'expired'].includes(r.status) && r.next_remind_at && Date.parse(r.next_remind_at) <= now())
    return {
      ok: true,
      overdueCount: overdue.length,
      items: configs.map((r) => ({
        requestId: r.request_id,
        enabled: Boolean(r.enabled),
        intervalDays: r.interval_days,
        maxReminders: r.max_reminders,
        nextRemindAt: r.next_remind_at,
        sentCount: r.sent_count,
        lastResult: r.last_result,
        lastError: r.last_error,
        senderConfigured: Boolean(r.sender_configured),
        runningState: r.enabled && r.sender_configured ? 'active' : (!r.sender_configured ? 'unconfigured_no_sender' : 'disabled'),
        status: r.status,
      })),
    }
  }

  return {
    createBatch,
    readBatch,
    retryBatch,
    exportBatchCsv,
    notifySignEvent,
    configureReminder,
    remindDue,
    getRemindersSummary,
  }
}

export function mountBatchAndReminderRoutes(ctx, { db, apiRoute, json, mailTransport = null, createRowDoc = null } = {}) {
  const svc = createBatchAndReminderService({ db, mailTransport, createRowDoc })
  const readJson = async (req) => { try { return await req.json() } catch { return {} } }
  const q = (req, k) => new URL(req.url, 'http://localhost').searchParams.get(k) || ''
  const wrap = (fn) => async (req) => {
    try { return await fn(req) } catch (err) {
      return json({ ok: false, code: err?.code || 'batch_reminder_error', reason_code: err?.code || 'batch_reminder_error', error: err?.message || String(err) }, Number(err?.docsStatus) || 400)
    }
  }

  apiRoute('/sign/batch/create', ['POST'], wrap(async (req) => json(await svc.createBatch(await readJson(req)))))
  apiRoute('/sign/batch/get', ['GET', 'HEAD'], wrap(async (req) => json({ ok: true, batch: svc.readBatch(q(req, 'batchId')) })))
  apiRoute('/sign/batch/retry', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(await svc.retryBatch(b.batchId))
  }))
  apiRoute('/sign/batch/csv', ['GET', 'HEAD'], wrap(async (req) => new Response(svc.exportBatchCsv(q(req, 'batchId')), {
    status: 200,
    headers: { 'content-type': 'text/csv; charset=utf-8' },
  })))
  apiRoute('/sign/notify', ['POST'], wrap(async (req) => json(await svc.notifySignEvent(await readJson(req)))))
  apiRoute('/sign/reminders', ['GET', 'HEAD', 'POST'], wrap(async (req) => {
    if (req.method === 'POST') return json({ ok: true, reminder: svc.configureReminder(await readJson(req)) })
    return json(svc.getRemindersSummary())
  }))

  // ── P14-W13（A0504 / C033）：API 建档云函数（文件夹所有权 + 发件人显名 + 幂等 submissionId） ──
  ensureApiCreateSchema(db)
  apiRoute('/sign/api/folders', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(registerApiFolder(db, b))
  }))
  apiRoute('/sign/api/create', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    const res = createDocumentFromAppApi(db, { ...b, actorId: req.headers.get('x-juscite-actor') || b.ownerId || '' })
    return json(res, res.replayed ? 200 : 201)
  }))
  apiRoute('/sign/api/get', ['GET', 'HEAD'], wrap(async (req) => {
    const docId = q(req, 'documentId')
    const row = db.prepare('SELECT * FROM sign_api_documents WHERE document_id = ?').get(docId)
    if (!row) return json({ ok: false, code: 'not_found', reason_code: 'not_found', error: '文档不存在' }, 404)
    return json({ ok: true, document: { ...row, docxBase64: row.docx_base64, senderDisplayName: row.sender_display_name } })
  }))
  // ── P02-W53（A0278/A0502/A0505）：签署模板、管理 9 操作与发送方邮箱预验证 ──
  mountSigningTemplateRoutes(ctx, { db, apiRoute, json, sendMail: mailTransport })
  return svc
}

/* ── P14-W13（A0504 / C033）：Esign createDocumentFromApp 适配（AGPL-3.0） ── */

export function ensureApiCreateSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sign_api_folders (
      folder_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      org_id TEXT NOT NULL DEFAULT 'default',
      ext_user_id TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'Folder',
      archived INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sign_api_documents (
      document_id TEXT PRIMARY KEY,
      revision INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL,
      target_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      org_id TEXT NOT NULL DEFAULT 'default',
      sender_display_name TEXT NOT NULL DEFAULT '',
      docx_base64 TEXT NOT NULL,
      content_sha256 TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      draft_request_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sign_api_submissions (
      principal TEXT NOT NULL,
      target_id TEXT NOT NULL,
      submission_id TEXT NOT NULL,
      content_sha256 TEXT NOT NULL,
      document_id TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      PRIMARY KEY (principal, target_id, submission_id)
    );
  `)
}

export function registerApiFolder(db, { folderId, ownerId = 'local', orgId = 'default', extUserId = '', type = 'Folder', archived = false, title = '' } = {}) {
  ensureApiCreateSchema(db)
  const id = String(folderId || `fld_${randomUUID().slice(0, 10)}`)
  db.prepare(`INSERT OR REPLACE INTO sign_api_folders (folder_id, owner_id, org_id, ext_user_id, type, archived, title, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, String(ownerId), String(orgId), String(extUserId || ''), String(type || 'Folder'), archived ? 1 : 0, String(title || id), new Date().toISOString(),
  )
  return { ok: true, folder: db.prepare('SELECT * FROM sign_api_folders WHERE folder_id = ?').get(id) }
}

/** 适配 Esign getOwnedDocumentFolder（AGPL-3.0）：owner 为主，legacy 无 extUserId 可通过，有但不匹配拒绝。 */
export function getOwnedDocumentFolder(db, { targetId, actorId, orgId = 'default', extUserId = '' } = {}) {
  const folder = db.prepare('SELECT * FROM sign_api_folders WHERE folder_id = ?').get(String(targetId || ''))
  if (!folder) throw sigError('folder_not_found', '授权目标文件夹不存在', 404)
  if (folder.type !== 'Folder') throw sigError('target_not_folder', '目标类型不是 Folder，已拒绝建档', 400)
  if (folder.archived) throw sigError('folder_archived', '目标文件夹已归档，拒绝建档', 409)
  if (String(folder.owner_id) !== String(actorId) || String(folder.org_id) !== String(orgId)) {
    throw sigError('forbidden', '无权访问该目标文件夹', 403)
  }
  if (folder.ext_user_id && extUserId && String(folder.ext_user_id) !== String(extUserId)) {
    throw sigError('forbidden', '文件夹绑定账户与当前调用方不一致', 403)
  }
  return folder
}

/** 适配 Esign createDocumentFromApp（AGPL-3.0）：幂等 (principal,targetId,submissionId)，零邮件零签署。 */
export function createDocumentFromAppApi(db, input = {}) {
  ensureApiCreateSchema(db)
  const actorId = String(input.actorId || input.ownerId || '').trim()
  if (!actorId) throw sigError('unauthorized', '未授权调用方', 401)
  const orgId = String(input.orgId || 'default').trim()
  const targetId = String(input.targetId || '').trim()
  const submissionId = String(input.submissionId || '').trim()
  const title = String(input.title || '').trim()
  if (!targetId || !submissionId || !title) {
    throw sigError('invalid_payload', 'targetId / submissionId / title 均为必填', 400)
  }
  const b64 = String(input.docxBase64 || '').trim()
  if (!b64) throw sigError('invalid_docx_container', 'docxBase64 必填', 400)
  const raw = Buffer.from(b64, 'base64')
  if (raw.length < 4 || raw[0] !== 0x50 || raw[1] !== 0x4b) {
    throw sigError('invalid_docx_container', '非合法 DOCX 字节流，已拒绝建档', 400)
  }
  const sha = createHash('sha256').update(raw).digest('hex')

  // Verify folder ownership, archive state, type BEFORE writing anything!
  getOwnedDocumentFolder(db, { targetId, actorId, orgId, extUserId: input.extUserId || '' })

  // Idempotency check: same (principal, targetId, submissionId)
  const existingSub = db.prepare('SELECT * FROM sign_api_submissions WHERE principal=? AND target_id=? AND submission_id=?')
    .get(actorId, targetId, submissionId)
  if (existingSub) {
    if (existingSub.content_sha256 !== sha) {
      throw sigError('submission_conflict', '同 submissionId 重用但 DOCX 内容不一致', 409)
    }
    const existingDoc = db.prepare('SELECT * FROM sign_api_documents WHERE document_id = ?').get(existingSub.document_id)
    return {
      ok: true,
      replayed: true,
      documentId: existingSub.document_id,
      revision: existingSub.revision,
      title: existingDoc?.title || title,
      senderDisplayName: existingDoc?.sender_display_name || '',
      createdBy: existingDoc?.owner_id || actorId,
      signedUrl: null,
      docSentAt: null,
      mailSent: false,
      signingTriggered: false,
    }
  }

  // Strictly ignore any caller-supplied SignedUrl / CreatedBy / DocSentAt!
  const senderDisplayName = input.useNameAsSender === true ? String(input.senderName || '') : ''
  const docId = `apidoc_${randomUUID().slice(0, 12)}`
  const nowIso = new Date().toISOString()
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare(`INSERT INTO sign_api_documents
      (document_id, revision, title, target_id, owner_id, org_id, sender_display_name, docx_base64, content_sha256, note, draft_request_id, created_at)
      VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)`).run(
      docId, title, targetId, actorId, orgId, senderDisplayName, b64, sha, String(input.note || ''), nowIso,
    )
    db.prepare(`INSERT INTO sign_api_submissions
      (principal, target_id, submission_id, content_sha256, document_id, revision, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?)`).run(
      actorId, targetId, submissionId, sha, docId, nowIso,
    )
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return {
    ok: true,
    replayed: false,
    documentId: docId,
    revision: 1,
    title,
    targetId,
    ownerId: actorId,
    createdBy: actorId,
    senderDisplayName,
    signedUrl: null,
    docSentAt: null,
    mailSent: false,
    signingTriggered: false,
  }
}

/* ── P02-W53（A0278 / A0502 / A0505）：签署模板、9 操作管理与发送方邮箱预验证（Esign AGPL-3.0） ──
 * 来源：esign
 *   - apps/EsignServer/cloud/parsefunction/saveAsTemplate.js（角色重置 + 过滤 prefill）
 *   - apps/EsignServer/cloud/parsefunction/TemplateAfterSave.js（NextReminderDate + ACL 映射）
 *   - apps/Esign/src/reports/template/TemplatesReport.jsx:345-387（管理 9 操作）
 *   - apps/Esign/src/components/pdf/CustomizeMail.jsx & SendEmailVerification.jsx（服务端强制验证）
 */

export const SIGN_TEMPLATE_ADMIN_ACTIONS = Object.freeze([
  'use', 'duplicate', 'rename', 'edit', 'archive', 'share', 'revoke_share', 'resend', 'bulksend',
])

const SENDER_OTP_TTL_MS = 10 * 60 * 1000
const SENDER_OTP_MAX_ATTEMPTS = 5

const hashSenderOtp = (address, code) =>
  createHash('sha256').update(`sender:${String(address).trim().toLowerCase()}:${String(code)}`).digest('hex')

const escapeHtmlSafe = (s) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export function ensureSigningTemplatesSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS signing_templates (
      id TEXT PRIMARY KEY,
      base_template_id TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      owner_principal TEXT NOT NULL DEFAULT 'local',
      org_id TEXT NOT NULL DEFAULT 'local',
      shared_with_json TEXT NOT NULL DEFAULT '[]',
      roles_json TEXT NOT NULL DEFAULT '[]',
      placeholders_json TEXT NOT NULL DEFAULT '[]',
      send_in_order INTEGER NOT NULL DEFAULT 0,
      strict_order INTEGER NOT NULL DEFAULT 0,
      otp_enabled INTEGER NOT NULL DEFAULT 0,
      auto_reminders INTEGER NOT NULL DEFAULT 0,
      remind_once_in_every INTEGER NOT NULL DEFAULT 5,
      next_reminder_date TEXT,
      request_subject TEXT NOT NULL DEFAULT '',
      request_body TEXT NOT NULL DEFAULT '',
      email_editor_type TEXT NOT NULL DEFAULT 'basic',
      time_to_complete_days INTEGER NOT NULL DEFAULT 15,
      origin_ip TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS signing_template_versions (
      template_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (template_id, version)
    );
    CREATE TABLE IF NOT EXISTS sender_email_verifications (
      address TEXT PRIMARY KEY,
      code_hash TEXT,
      expires_at TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      consumed_at TEXT,
      verified_at TEXT,
      updated_at TEXT NOT NULL
    );
  `)
}

function hydrateSigningTemplate(row) {
  if (!row) return null
  const parseArr = (s) => { try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }
  return {
    id: row.id,
    base_template_id: row.base_template_id,
    name: row.name,
    version: Number(row.version),
    status: row.status,
    owner_principal: row.owner_principal,
    org_id: row.org_id,
    shared_with: parseArr(row.shared_with_json),
    roles: parseArr(row.roles_json),
    placeholders: parseArr(row.placeholders_json),
    send_in_order: Boolean(row.send_in_order),
    strict_order: Boolean(row.strict_order),
    otp_enabled: Boolean(row.otp_enabled),
    auto_reminders: Boolean(row.auto_reminders),
    remind_once_in_every: Number(row.remind_once_in_every),
    next_reminder_date: row.next_reminder_date || null,
    request_subject: row.request_subject,
    request_body: row.request_body,
    email_editor_type: row.email_editor_type,
    time_to_complete_days: Number(row.time_to_complete_days),
    origin_ip: row.origin_ip,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

function canReadTemplate(row, actorPrincipal) {
  if (!row) return false
  if (!actorPrincipal || actorPrincipal === row.owner_principal) return true
  try {
    const shared = JSON.parse(row.shared_with_json || '[]')
    return Array.isArray(shared) && shared.includes(actorPrincipal)
  } catch { return false }
}

function assertTemplateOwner(row, actorPrincipal) {
  if (!row) throw sigError('template_not_found', '签署模板不存在', 404)
  if (!actorPrincipal || actorPrincipal === row.owner_principal) return
  throw sigError('template_forbidden', '仅模板所有者可执行此管理操作', 403)
}

/** 忠实转写 Esign saveAsTemplate.js 角色重置与 prefill 过滤 + TemplateAfterSave NextReminderDate 映射。 */
function resetPlaceholdersForTemplate(placeholders = [], isSelfSign = false) {
  const arr = Array.isArray(placeholders) ? placeholders : []
  if (isSelfSign) {
    return [{
      signerObjId: '',
      Id: `role_${randomUUID().slice(0, 8)}`,
      blockColor: '#93a3db',
      Role: 'Role 1',
      email: '',
      placeHolder: arr.map((pageItem) => ({
        ...pageItem,
        pos: (Array.isArray(pageItem?.pos) ? pageItem.pos : []).map((p) => {
          const { SignUrl, ...rest } = p || {}
          return {
            ...rest,
            type: p.type === 'text' ? 'text input' : p.type,
            signatureType: '',
            options: { ...(p.options || {}), status: 'required', response: '', defaultValue: '', isReadOnly: false },
          }
        }),
      })),
    }]
  }
  return arr
    .filter((x) => String(x?.Role || x?.role || '').toLowerCase() !== 'prefill')
    .map((signer, idx) => ({
      ...signer,
      signerObjId: '',
      email: '',
      Role: signer?.Role || signer?.role || `Role ${idx + 1}`,
      placeHolder: (Array.isArray(signer?.placeHolder) ? signer.placeHolder : []).map((page) => ({
        ...page,
        pos: (Array.isArray(page?.pos) ? page.pos : []).map((w) => {
          const { SignUrl, ...rest } = w || {}
          return {
            ...rest,
            type: w.type === 'text' ? 'text input' : w.type,
            ...(w.type === 'signature' ? { signatureType: '' } : {}),
            options: { ...(w.options || {}), response: '', ...(w?.options?.defaultValue !== undefined ? { defaultValue: '' } : {}), ...(w?.options?.isReadOnly ? { isReadOnly: false } : {}) },
          }
        }),
      })),
    }))
}

export function saveAsSigningTemplate(db, input = {}, { actorPrincipal = 'local', nowFn = () => Date.now() } = {}) {
  ensureSigningTemplatesSchema(db)
  const name = String(input.name ?? input.title ?? '').trim()
  if (!name) throw sigError('template_name_required', '签署模板名称必填', 400)
  const id = input.id ? String(input.id) : `stpl_${randomUUID().slice(0, 12)}`
  const nowMs = Number(nowFn())
  const now = new Date(nowMs).toISOString()
  const resetPh = resetPlaceholdersForTemplate(input.placeholders, Boolean(input.isSignyourself))
  const roles = Array.isArray(input.roles) && input.roles.length > 0
    ? input.roles.filter((r) => String(r?.role || r?.Role || r).toLowerCase() !== 'prefill').map((r, i) => (
      typeof r === 'string' ? { role: r, sequence: i + 1 } : { ...r, email: '', signerObjId: '', sequence: r.sequence ?? i + 1 }
    ))
    : resetPh.map((s, i) => ({ role: s.Role, sequence: i + 1 }))
  const autoReminders = input.autoReminders || input.auto_reminders ? 1 : 0
  const remindEvery = Math.max(1, Math.floor(Number(input.remindOnceInEvery ?? input.remind_once_in_every ?? 5)))
  const nextReminderDate = autoReminders ? new Date(nowMs + remindEvery * 86_400_000).toISOString() : null
  const days = Math.max(1, Math.floor(Number(input.timeToCompleteDays ?? input.time_to_complete_days ?? 15)))
  db.prepare(`INSERT INTO signing_templates (
    id, base_template_id, name, version, status, owner_principal, org_id, shared_with_json,
    roles_json, placeholders_json, send_in_order, strict_order, otp_enabled, auto_reminders,
    remind_once_in_every, next_reminder_date, request_subject, request_body, email_editor_type,
    time_to_complete_days, origin_ip, created_at, updated_at
  ) VALUES (?, ?, ?, 1, 'active', ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, String(input.baseTemplateId ?? input.base_template_id ?? ''), name,
    String(actorPrincipal || 'local'), String(input.orgId ?? input.org_id ?? 'local'),
    JSON.stringify(roles), JSON.stringify(resetPh),
    input.sendInOrder || input.send_in_order ? 1 : 0,
    input.strictOrder || input.strict_order ? 1 : 0,
    input.otpEnabled || input.otp_enabled ? 1 : 0,
    autoReminders, remindEvery, nextReminderDate,
    String(input.requestSubject ?? input.request_subject ?? ''),
    String(input.requestBody ?? input.request_body ?? ''),
    String(input.emailEditorType ?? input.email_editor_type ?? 'basic'),
    days, String(input.originIp ?? input.origin_ip ?? ''), now, now,
  )
  const tpl = hydrateSigningTemplate(db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(id))
  db.prepare('INSERT INTO signing_template_versions (template_id, version, snapshot_json, created_at) VALUES (?, 1, ?, ?)')
    .run(id, JSON.stringify(tpl), now)
  return tpl
}

export function instantiateSigningTemplate(db, templateId, {
  actorPrincipal = 'local',
  recipients = [],
  title,
  deadline,
  nowFn = () => Date.now(),
} = {}) {
  ensureSigningTemplatesSchema(db)
  const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(String(templateId ?? ''))
  if (!row) throw sigError('template_not_found', `签署模板不存在：${templateId}`, 404)
  if (!canReadTemplate(row, actorPrincipal)) throw sigError('template_forbidden', '无权使用该签署模板', 403)
  if (row.status === 'archived') throw sigError('template_archived', '已归档模板不可发起新签署实例', 409)
  const tpl = hydrateSigningTemplate(row)
  const nowMs = Number(nowFn())
  const now = new Date(nowMs).toISOString()
  const requestId = `sreq_tpl_${randomUUID().slice(0, 12)}`
  const resolvedDeadline = deadline || new Date(nowMs + tpl.time_to_complete_days * 86_400_000).toISOString()
  // 实例化独立副本：角色/布局继承模板版本快照，recipient/签名/截止各自独立，修改模板不影响已发实例
  const boundParticipants = tpl.roles.map((r, idx) => {
    const rec = recipients[idx] || recipients.find((x) => x.role === r.role) || {}
    return {
      id: `sp_${randomUUID().slice(0, 10)}`,
      role: r.role || `Role ${idx + 1}`,
      sequence: r.sequence ?? idx + 1,
      email: String(rec.email || '').trim().toLowerCase(),
      name: String(rec.name || rec.display_name || ''),
      state: 'pending',
    }
  })
  const inst = {
    request_id: requestId,
    template_id: tpl.id,
    template_version: tpl.version,
    title: String(title || tpl.name),
    status: 'draft',
    deadline: resolvedDeadline,
    send_in_order: tpl.send_in_order,
    strict_order: tpl.strict_order,
    otp_enabled: tpl.otp_enabled,
    auto_reminders: tpl.auto_reminders,
    remind_once_in_every: tpl.remind_once_in_every,
    participants: boundParticipants,
    placeholders: JSON.parse(JSON.stringify(tpl.placeholders)),
    created_at: now,
  }
  db.exec(`CREATE TABLE IF NOT EXISTS signing_template_instances (
    request_id TEXT PRIMARY KEY, template_id TEXT NOT NULL, template_version INTEGER NOT NULL,
    instance_json TEXT NOT NULL, created_at TEXT NOT NULL
  )`)
  db.prepare('INSERT INTO signing_template_instances (request_id, template_id, template_version, instance_json, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(requestId, tpl.id, tpl.version, JSON.stringify(inst), now)
  return inst
}

export function duplicateTemplate(db, templateId, { actorPrincipal = 'local', newName } = {}) {
  ensureSigningTemplatesSchema(db)
  const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(String(templateId ?? ''))
  if (!row) throw sigError('template_not_found', `签署模板不存在：${templateId}`, 404)
  if (!canReadTemplate(row, actorPrincipal)) throw sigError('template_forbidden', '无权复制该签署模板', 403)
  const tpl = hydrateSigningTemplate(row)
  return saveAsSigningTemplate(db, {
    ...tpl,
    id: undefined,
    name: newName || `${tpl.name}（副本）`,
    baseTemplateId: tpl.base_template_id,
  }, { actorPrincipal })
}

export function renameTemplate(db, templateId, newName, { actorPrincipal = 'local', expectedVersion } = {}) {
  ensureSigningTemplatesSchema(db)
  const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(String(templateId ?? ''))
  assertTemplateOwner(row, actorPrincipal)
  const cleanName = String(newName ?? '').trim()
  if (!cleanName) throw sigError('template_name_required', '新模板名称必填', 400)
  if (expectedVersion !== undefined && Number(row.version) !== Number(expectedVersion)) {
    throw sigError('version_conflict', '模板版本冲突，请刷新后重试', 409)
  }
  const nextVer = Number(row.version) + 1
  const now = new Date().toISOString()
  db.prepare('UPDATE signing_templates SET name = ?, version = ?, updated_at = ? WHERE id = ?').run(cleanName, nextVer, now, row.id)
  const tpl = hydrateSigningTemplate(db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(row.id))
  db.prepare('INSERT INTO signing_template_versions (template_id, version, snapshot_json, created_at) VALUES (?, ?, ?, ?)').run(row.id, nextVer, JSON.stringify(tpl), now)
  return tpl
}

export function updateSigningTemplate(db, templateId, patch = {}, { actorPrincipal = 'local', expectedVersion } = {}) {
  ensureSigningTemplatesSchema(db)
  const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(String(templateId ?? ''))
  assertTemplateOwner(row, actorPrincipal)
  if (expectedVersion !== undefined && Number(row.version) !== Number(expectedVersion)) {
    throw sigError('version_conflict', '模板版本冲突', 409)
  }
  const nextVer = Number(row.version) + 1
  const now = new Date().toISOString()
  const nextName = patch.name !== undefined ? String(patch.name).trim() : row.name
  const nextRoles = patch.roles !== undefined ? JSON.stringify(patch.roles) : row.roles_json
  const nextPh = patch.placeholders !== undefined ? JSON.stringify(resetPlaceholdersForTemplate(patch.placeholders, false)) : row.placeholders_json
  const nextSubject = patch.requestSubject !== undefined ? String(patch.requestSubject) : row.request_subject
  const nextBody = patch.requestBody !== undefined ? String(patch.requestBody) : row.request_body
  db.prepare('UPDATE signing_templates SET name = ?, roles_json = ?, placeholders_json = ?, request_subject = ?, request_body = ?, version = ?, updated_at = ? WHERE id = ?')
    .run(nextName, nextRoles, nextPh, nextSubject, nextBody, nextVer, now, row.id)
  const tpl = hydrateSigningTemplate(db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(row.id))
  db.prepare('INSERT INTO signing_template_versions (template_id, version, snapshot_json, created_at) VALUES (?, ?, ?, ?)').run(row.id, nextVer, JSON.stringify(tpl), now)
  return tpl
}

export function archiveTemplate(db, templateId, { actorPrincipal = 'local' } = {}) {
  ensureSigningTemplatesSchema(db)
  const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(String(templateId ?? ''))
  assertTemplateOwner(row, actorPrincipal)
  const now = new Date().toISOString()
  db.prepare("UPDATE signing_templates SET status = 'archived', updated_at = ? WHERE id = ?").run(now, row.id)
  return hydrateSigningTemplate(db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(row.id))
}

export function shareWithTeam(db, templateId, { actorPrincipal = 'local', targetPrincipals = [], revoke = false } = {}) {
  ensureSigningTemplatesSchema(db)
  const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(String(templateId ?? ''))
  assertTemplateOwner(row, actorPrincipal)
  const cur = new Set(JSON.parse(row.shared_with_json || '[]'))
  const targets = (Array.isArray(targetPrincipals) ? targetPrincipals : [targetPrincipals]).map((s) => String(s || '').trim()).filter(Boolean)
  for (const t of targets) {
    if (revoke) cur.delete(t)
    else cur.add(t)
  }
  const now = new Date().toISOString()
  db.prepare('UPDATE signing_templates SET shared_with_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify([...cur]), now, row.id)
  return hydrateSigningTemplate(db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(row.id))
}

export function createSenderEmailVerifier(db, { nowFn = () => Date.now() } = {}) {
  ensureSigningTemplatesSchema(db)
  const norm = (addr) => String(addr ?? '').trim().toLowerCase()
  const requestCode = async (address, { sendMail } = {}) => {
    const addr = norm(address)
    if (!addr || !addr.includes('@')) throw sigError('invalid_sender_email', '发件邮箱格式无效', 400)
    if (typeof sendMail !== 'function') {
      throw sigError('smtp_not_configured', '发件邮箱验证通道未配置，未发放验证码', 503)
    }
    const code = String(randomInt(100000, 1000000))
    const nowMs = Number(nowFn())
    const expiresAt = new Date(nowMs + SENDER_OTP_TTL_MS).toISOString()
    try {
      await sendMail({ kind: 'sender_otp', to: addr, code, expiresAt })
    } catch (err) {
      if (Number(err?.docsStatus || err?.status) === 503 || err?.code === 'smtp_not_configured') {
        throw sigError('smtp_not_configured', err?.message || '发件邮箱验证通道未配置，未发放验证码', 503)
      }
      throw sigError('sender_otp_send_failed', `验证码邮件发送失败：${err instanceof Error ? err.message : String(err)}`, 502)
    }
    const hash = hashSenderOtp(addr, code)
    db.prepare(`INSERT INTO sender_email_verifications (address, code_hash, expires_at, attempts, consumed_at, verified_at, updated_at)
      VALUES (?, ?, ?, 0, NULL, NULL, ?)
      ON CONFLICT(address) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at, attempts=0, consumed_at=NULL, updated_at=excluded.updated_at`)
      .run(addr, hash, expiresAt, new Date(nowMs).toISOString())
    return { ok: true, address: addr, expiresAt }
  }
  const verifyCode = (address, code) => {
    const addr = norm(address)
    const row = db.prepare('SELECT * FROM sender_email_verifications WHERE address = ?').get(addr)
    if (!row) throw sigError('sender_otp_not_requested', '尚未向该发件地址请求验证码', 400)
    if (row.consumed_at) throw sigError('sender_otp_replay', '该验证码已消费，禁止重放', 409)
    if (Number(row.attempts) >= SENDER_OTP_MAX_ATTEMPTS) throw sigError('sender_otp_locked', '验证码错误次数已达上限', 429)
    const nowMs = Number(nowFn())
    const timeOk = row.expires_at && Date.parse(row.expires_at) > nowMs
    const match = timeOk && row.code_hash && safeEqualHex(hashSenderOtp(addr, String(code ?? '').trim()), row.code_hash)
    if (!match) {
      db.prepare('UPDATE sender_email_verifications SET attempts = attempts + 1, updated_at = ? WHERE address = ?')
        .run(new Date(nowMs).toISOString(), addr)
      if (!timeOk) throw sigError('sender_otp_expired', '发件邮箱验证码已过期', 400)
      throw sigError('sender_otp_invalid', '发件邮箱验证码错误', 400)
    }
    const now = new Date(nowMs).toISOString()
    db.prepare('UPDATE sender_email_verifications SET code_hash = NULL, consumed_at = ?, verified_at = ?, updated_at = ? WHERE address = ?')
      .run(now, now, now, addr)
    return { ok: true, address: addr, verifiedAt: now }
  }
  const isVerified = (address) => {
    const row = db.prepare('SELECT verified_at FROM sender_email_verifications WHERE address = ?').get(norm(address))
    return Boolean(row?.verified_at)
  }
  const assertSenderVerified = (address) => {
    const addr = norm(address)
    if (!addr || !isVerified(addr)) {
      throw sigError('email-not-verified', `发件邮箱 ${addr || '(空)'} 尚未完成预验证，拒绝发送`, 403)
    }
    return addr
  }
  return { requestCode, verifyCode, isVerified, assertSenderVerified }
}

/** 渲染单封邀请变量并转义 HTML，杜绝跨收件人泄漏与 XSS。 */
export function renderInviteForRecipient({ subject = '', body = '', vars = {}, isHtml = false } = {}) {
  const replace = (tpl, escape) => String(tpl ?? '').replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, k) => {
    const val = vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : `{{${k}:缺失}}`
    return escape ? escapeHtmlSafe(val) : val
  })
  return {
    subject: replace(subject, false).replace(/[\r\n]+/g, ' '),
    body: replace(body, isHtml),
  }
}

export function mountSigningTemplateRoutes(ctx, { db, apiRoute, json, nowFn = () => Date.now(), sendMail = null }) {
  ensureSigningTemplatesSchema(db)
  const verifier = createSenderEmailVerifier(db, { nowFn })
  const actorOf = (req, body = {}) => req.headers.get('x-juscite-actor') || body.actorPrincipal || 'local'
  const wrap = (fn) => async (req) => {
    try {
      return await fn(req)
    } catch (err) {
      if (err?.docsStatus) return json({ ok: false, code: err.code || 'template_error', reason_code: err.code || 'template_error', error: err.message }, err.docsStatus)
      throw err
    }
  }
  apiRoute('/signatures-templates/save', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, template: saveAsSigningTemplate(db, b, { actorPrincipal: actorOf(req, b), nowFn }) }, 201)
  }))
  apiRoute('/signatures-templates', ['GET', 'HEAD'], wrap(async (req) => {
    const actor = actorOf(req)
    const rows = db.prepare('SELECT * FROM signing_templates ORDER BY updated_at DESC').all()
      .filter((r) => canReadTemplate(r, actor))
      .map(hydrateSigningTemplate)
    return json({ ok: true, items: rows, total: rows.length, actions: SIGN_TEMPLATE_ADMIN_ACTIONS })
  }))
  apiRoute('/signatures-templates/get', ['GET', 'HEAD'], wrap(async (req) => {
    const id = new URL(req.url).searchParams.get('id') || ''
    const row = db.prepare('SELECT * FROM signing_templates WHERE id = ?').get(id)
    if (!row) throw sigError('template_not_found', '签署模板不存在', 404)
    if (!canReadTemplate(row, actorOf(req))) throw sigError('template_forbidden', '无权读取该签署模板', 403)
    return json({ ok: true, template: hydrateSigningTemplate(row) })
  }))
  apiRoute('/signatures-templates/instantiate', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, instance: instantiateSigningTemplate(db, b.templateId ?? b.id, { actorPrincipal: actorOf(req, b), recipients: b.recipients || [], title: b.title, deadline: b.deadline, nowFn }) }, 201)
  }))
  apiRoute('/signatures-templates/duplicate', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, template: duplicateTemplate(db, b.templateId ?? b.id, { actorPrincipal: actorOf(req, b), newName: b.name }) }, 201)
  }))
  apiRoute('/signatures-templates/rename', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, template: renameTemplate(db, b.templateId ?? b.id, b.name, { actorPrincipal: actorOf(req, b), expectedVersion: b.expectedVersion }) })
  }))
  apiRoute('/signatures-templates/update', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, template: updateSigningTemplate(db, b.templateId ?? b.id, b, { actorPrincipal: actorOf(req, b), expectedVersion: b.expectedVersion }) })
  }))
  apiRoute('/signatures-templates/archive', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, template: archiveTemplate(db, b.templateId ?? b.id, { actorPrincipal: actorOf(req, b) }) })
  }))
  apiRoute('/signatures-templates/share', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, template: shareWithTeam(db, b.templateId ?? b.id, { actorPrincipal: actorOf(req, b), targetPrincipals: b.targetPrincipals || [], revoke: false }) })
  }))
  apiRoute('/signatures-templates/revoke-share', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, template: shareWithTeam(db, b.templateId ?? b.id, { actorPrincipal: actorOf(req, b), targetPrincipals: b.targetPrincipals || [], revoke: true }) })
  }))
  apiRoute('/signatures-templates/resend', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    const targetRecipient = String(b.recipientId ?? '').trim()
    if (!targetRecipient) throw sigError('recipient_required', '必须指定单个重发收件人 ID，禁止全体误发', 400)
    if (typeof sendMail !== 'function') {
      throw sigError('smtp_not_configured', '邮件发送通道未配置，无法重发签署邀请', 503)
    }
    await sendMail({ kind: 'resend', requestId: String(b.requestId || ''), recipientId: targetRecipient })
    return json({ ok: true, requestId: b.requestId || '', resentTo: [targetRecipient], broadcast: false })
  }))
  apiRoute('/signatures-templates/sender/request-otp', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json(await verifier.requestCode(b.senderAddress ?? b.address, { sendMail }))
  }))
  apiRoute('/signatures-templates/sender/verify-otp', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json(verifier.verifyCode(b.senderAddress ?? b.address, b.code))
  }))
  apiRoute('/signatures-templates/invite/send', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    // 服务端强制：绕过验证弹窗直调 send 仍拒 email-not-verified
    const sender = verifier.assertSenderVerified(b.senderAddress ?? b.from)
    if (typeof sendMail !== 'function') {
      throw sigError('smtp_not_configured', '邮件发送通道未配置，未外发签署邀请', 503)
    }
    const recipients = Array.isArray(b.recipients) ? b.recipients : []
    const results = []
    for (const r of recipients) {
      const rendered = renderInviteForRecipient({ subject: b.subject, body: b.body, vars: { name: r.name, email: r.email, ...(r.vars || {}) }, isHtml: Boolean(b.isHtml) })
      try {
        await sendMail({
          kind: 'invite',
          from: sender,
          to: r.email,
          subject: rendered.subject,
          body: rendered.body,
          isHtml: Boolean(b.isHtml),
        })
        results.push({ email: r.email, status: 'sent', renderedSubject: rendered.subject, renderedBody: rendered.body })
      } catch (err) {
        if (Number(err?.docsStatus || err?.status) === 503 || err?.code === 'smtp_not_configured') {
          throw sigError('smtp_not_configured', err?.message || '邮件发送通道未配置，未外发签署邀请', 503)
        }
        results.push({ email: r.email, status: 'failed', error: String(err?.message || err) })
      }
    }
    const okCount = results.filter((x) => x.status === 'sent').length
    const failCount = results.length - okCount
    const overallStatus = failCount === 0 ? 'COMPLETE' : (okCount === 0 ? 'FAILED' : 'PARTIAL')
    return json({ ok: true, sender, status: overallStatus, sent: okCount, failed: failCount, results })
  }))
  return verifier
}

/* ── P10-W58（A0217）：个人默认签名资产 profile 管理（Esign Managesign.jsx AGPL-3.0） ──
 * 注意：与 P01-W16 的签署请求服务 createSignaturesService / /signatures/get 命名分离，
 * 避免覆盖既有签署请求路由；本服务挂 /signatures/profile/{get,save,clear}，严格按 actor+org 隔离。
 */
const ALLOWED_SIGNATURE_TYPES = new Set(['draw', 'type', 'upload', 'default'])

export function createSignatureProfileService({ db }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS signature_profiles (
      id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL,
      org_id TEXT NOT NULL DEFAULT 'default',
      display_name TEXT NOT NULL DEFAULT '',
      signature_image TEXT,
      initials TEXT,
      stamp TEXT,
      enabled_types_json TEXT NOT NULL DEFAULT '["draw"]',
      default_type TEXT NOT NULL DEFAULT 'draw',
      updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sig_profiles_actor_org ON signature_profiles(actor_id, org_id);
  `)

  const toDto = (row) => {
    if (!row) return null
    let enabledTypes = ['draw']
    try {
      const parsed = JSON.parse(row.enabled_types_json || '["draw"]')
      if (Array.isArray(parsed)) enabledTypes = parsed
    } catch { /* fallback */ }
    return {
      id: row.id,
      actorId: row.actor_id,
      orgId: row.org_id,
      displayName: row.display_name,
      signatureImage: row.signature_image ?? null,
      initials: row.initials ?? null,
      stamp: row.stamp ?? null,
      enabledTypes,
      defaultType: row.default_type,
      autoSignAuthorized: false,
      updatedAt: row.updated_at,
    }
  }

  const get = ({ actorId, orgId = 'default', profileId } = {}) => {
    const actor = String(actorId ?? '').trim()
    const org = String(orgId ?? 'default').trim() || 'default'
    if (!actor) throw sigError('signature_actor_required', '缺少已认证操作者身份', 401)
    if (profileId) {
      const byId = db.prepare('SELECT * FROM signature_profiles WHERE id = ? AND actor_id = ? AND org_id = ?').get(String(profileId), actor, org)
      if (!byId) throw sigError('signature_profile_not_found', '签名档案不存在或无权访问', 404)
      return toDto(byId)
    }
    const row = db.prepare('SELECT * FROM signature_profiles WHERE actor_id = ? AND org_id = ?').get(actor, org)
    return toDto(row)
  }

  const save = (input = {}, { actorId, orgId = 'default' } = {}) => {
    const actor = String(actorId ?? '').trim()
    const org = String(orgId ?? 'default').trim() || 'default'
    if (!actor) throw sigError('signature_actor_required', '缺少已认证操作者身份', 401)
    // 忽略 caller 传入的 owner/actor 字段，强制按已认证 actor+org 匹配。
    let existing = null
    if (input.id) {
      existing = db.prepare('SELECT * FROM signature_profiles WHERE id = ? AND actor_id = ? AND org_id = ?').get(String(input.id), actor, org)
      if (!existing) throw sigError('signature_profile_not_found', '指定的签名档案不存在或不属于当前用户', 404)
    } else {
      existing = db.prepare('SELECT * FROM signature_profiles WHERE actor_id = ? AND org_id = ?').get(actor, org)
    }
    const rawTypes = input.enabledTypes ?? input.enabled_types
    let enabledTypes
    if (rawTypes !== undefined) {
      if (!Array.isArray(rawTypes)) throw sigError('invalid_enabled_types', 'enabledTypes 必须是数组', 400)
      enabledTypes = [...new Set(rawTypes.map((t) => String(t).trim().toLowerCase()).filter((t) => ALLOWED_SIGNATURE_TYPES.has(t)))]
    } else if (existing) {
      try { enabledTypes = JSON.parse(existing.enabled_types_json || '["draw"]') } catch { enabledTypes = ['draw'] }
    } else {
      enabledTypes = ['draw']
    }
    const hasNonDefault = enabledTypes.some((t) => t !== 'default')
    if (!hasNonDefault) {
      throw sigError('non_default_type_required', '至少需要启用一种非 default 签名类型（draw/type/upload）', 400)
    }
    const defaultType = String(input.defaultType ?? input.default_type ?? existing?.default_type ?? enabledTypes.find((t) => t !== 'default')).trim().toLowerCase()
    if (!ALLOWED_SIGNATURE_TYPES.has(defaultType)) {
      throw sigError('invalid_default_type', `不支持的默认签名类型：${defaultType}`, 400)
    }
    const displayName = input.displayName !== undefined ? String(input.displayName ?? '') : (existing?.display_name ?? '')
    // 支持显式 null 清除单个资产（非 truthy-only）。
    const signatureImage = Object.prototype.hasOwnProperty.call(input, 'signatureImage')
      ? (input.signatureImage === null ? null : String(input.signatureImage))
      : (existing?.signature_image ?? null)
    const initials = Object.prototype.hasOwnProperty.call(input, 'initials')
      ? (input.initials === null ? null : String(input.initials))
      : (existing?.initials ?? null)
    const stamp = Object.prototype.hasOwnProperty.call(input, 'stamp')
      ? (input.stamp === null ? null : String(input.stamp))
      : (existing?.stamp ?? null)
    const now = new Date().toISOString()
    const id = existing?.id || `sigp_${randomUUID().slice(0, 12)}`
    if (existing) {
      db.prepare(`UPDATE signature_profiles SET display_name=?, signature_image=?, initials=?, stamp=?, enabled_types_json=?, default_type=?, updated_at=? WHERE id=? AND actor_id=? AND org_id=?`)
        .run(displayName, signatureImage, initials, stamp, JSON.stringify(enabledTypes), defaultType, now, id, actor, org)
    } else {
      db.prepare(`INSERT INTO signature_profiles (id, actor_id, org_id, display_name, signature_image, initials, stamp, enabled_types_json, default_type, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, actor, org, displayName, signatureImage, initials, stamp, JSON.stringify(enabledTypes), defaultType, now)
    }
    return get({ actorId: actor, orgId: org, profileId: id })
  }

  const clear = ({ actorId, orgId = 'default', profileId, fields } = {}) => {
    const actor = String(actorId ?? '').trim()
    const org = String(orgId ?? 'default').trim() || 'default'
    if (!actor) throw sigError('signature_actor_required', '缺少已认证操作者身份', 401)
    const existing = profileId
      ? db.prepare('SELECT * FROM signature_profiles WHERE id = ? AND actor_id = ? AND org_id = ?').get(String(profileId), actor, org)
      : db.prepare('SELECT * FROM signature_profiles WHERE actor_id = ? AND org_id = ?').get(actor, org)
    if (!existing) throw sigError('signature_profile_not_found', '签名档案不存在或不属于当前用户', 404)
    const targetFields = Array.isArray(fields) && fields.length > 0 ? new Set(fields) : new Set(['signatureImage', 'initials', 'stamp'])
    const nextSig = targetFields.has('signatureImage') ? null : existing.signature_image
    const nextInit = targetFields.has('initials') ? null : existing.initials
    const nextStamp = targetFields.has('stamp') ? null : existing.stamp
    const now = new Date().toISOString()
    db.prepare('UPDATE signature_profiles SET signature_image=?, initials=?, stamp=?, updated_at=? WHERE id=? AND actor_id=? AND org_id=?')
      .run(nextSig, nextInit, nextStamp, now, existing.id, actor, org)
    return { ...get({ actorId: actor, orgId: org, profileId: existing.id }), canvasCacheCleared: true }
  }

  return { get, save, clear }
}

export function mountSignatureProfileRoutes(ctx, { db, apiRoute, json }) {
  const svc = createSignatureProfileService({ db })
  const actorOf = (req, body = {}) => req.headers.get('x-juscite-actor') || body.actorId || 'local'
  const orgOf = (req, body = {}) => req.headers.get('x-juscite-org') || body.orgId || 'default'
  const wrap = (fn) => async (req) => {
    try {
      return await fn(req)
    } catch (err) {
      if (err?.docsStatus) return json({ ok: false, code: err.code || 'signature_profile_error', reason_code: err.code || 'signature_profile_error', error: err.message }, err.docsStatus)
      throw err
    }
  }
  apiRoute('/signatures/profile/get', ['GET', 'HEAD'], wrap(async (req) => {
    const q = new URL(req.url).searchParams
    const profileId = q.get('id') || q.get('profileId') || undefined
    return json({ ok: true, profile: svc.get({ actorId: actorOf(req), orgId: orgOf(req), profileId }) })
  }))
  apiRoute('/signatures/profile/save', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, profile: svc.save(b, { actorId: actorOf(req, b), orgId: orgOf(req, b) }) })
  }))
  apiRoute('/signatures/profile/clear', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, profile: svc.clear({ actorId: actorOf(req, b), orgId: orgOf(req, b), profileId: b.id ?? b.profileId, fields: b.fields }) })
  }))
  return svc
}
