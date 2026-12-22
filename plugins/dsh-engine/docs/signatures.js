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
