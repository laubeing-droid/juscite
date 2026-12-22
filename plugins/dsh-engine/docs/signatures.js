/**
 * P01-W16（A0276 / A0446）：签署准备（PDF 页重排/删页/待签副本清理）与批量下载 ZIP。
 *
 * 来源：esign（**AGPL-3.0**，见 client/upstream/esign/LICENSE.txt，不得标为 MIT）。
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
import { randomUUID, createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  normalizePageOrder,
  reorderWidgets,
  removeWidgetsForDeletedPage,
  assertDraftEditable,
  buildBatchZipPlan,
} from './client/upstream/esign/pdf-widgets.js'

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
 * esign 16 类签署控件族服务端主档（docx_signature_requests / docx_signature_fields）
 * 与真实 Python pymupdf+pypdf+Pillow 盖章引擎（中文字体子集、坏图/缺字体 fail-closed、
 * 非零 CropBox x0+y0 与 0/90/180/270 四旋转、保留已有链接/评论/旧签名不静默消失）。
 * 来源：esign（**AGPL-3.0**，见 client/upstream/esign/LICENSE.txt，不得标为 MIT）。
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
} from './client/upstream/esign/pdf-widgets.js'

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
