import { spawnSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { IMAGE_WIDGET_TYPES, validateSignatureImageData } from '../client/upstream/esign-canvas/pdf-widgets.js'
import { sigError, pythonBin } from './common.js'

const DEFAULT_CJK_FONTS = [
  'C:\\Windows\\Fonts\\simhei.ttf',
  'C:\\Windows\\Fonts\\simsun.ttc',
  'C:\\Windows\\Fonts\\simkai.ttf',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
]

const PY_INSPECT_PDF = `
import json, sys
p = sys.argv[1]
try:
    from pypdf import PdfReader
    r = PdfReader(p)
    fields = r.get_fields() or {}
    sigs, other = [], []
    for name, f in fields.items():
        if str(f.get('/FT') or '') == '/Sig' or 'Sig' in str(name):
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

const PY_TRANSFORM_PDF = `
import json, sys
src, dst, order_json, strip_flag = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == '1'
order = json.loads(order_json) if order_json else None
try:
    from pypdf import PdfReader, PdfWriter
    reader = PdfReader(src)
    writer = PdfWriter()
    for idx in ([i - 1 for i in order] if order else list(range(len(reader.pages)))):
        writer.add_page(reader.pages[idx])
    if strip_flag:
        root = writer._root_object
        for k in ('/AcroForm', '/Perms'):
            if k in root:
                del root[k]
        for page in writer.pages:
            if '/Annots' in page:
                kept = [a for a in page['/Annots'] if str(a.get_object().get('/Subtype')) != '/Widget']
                if kept:
                    page['/Annots'] = kept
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

const PY_STAMP_WIDGETS = `
import base64, io, json, sys
import pymupdf
from PIL import Image

payload = json.load(open(sys.argv[1], 'r', encoding='utf-8'))
src, dst, font_path, entries = payload['srcPath'], payload['dstPath'], payload['fontPath'], payload['entries']
doc = pymupdf.open(src)
color_map = {'blue': (0.05, 0.25, 0.75), 'red': (0.78, 0.12, 0.12), 'black': (0.08, 0.08, 0.08)}
stamped, page_boxes = [], []
for pno in range(len(doc)):
    pg = doc[pno]
    cb = pg.cropbox
    page_boxes.append({'pageNumber': pno + 1, 'cropX': float(cb.x0), 'cropY': float(cb.y0), 'width': float(cb.width), 'height': float(cb.height), 'rotation': int(pg.rotation)})

for item in entries:
    idx = int(item['pageNumber']) - 1
    if idx < 0 or idx >= len(doc):
        raise ValueError(f"page_out_of_range:{item['pageNumber']}")
    page = doc[idx]
    x, y, w, h = float(item['xPosition']), float(item['yPosition']), float(item['Width']), float(item['Height'])
    cb = page.cropbox
    vis_rect = pymupdf.Rect(x, y, x + w, y + h)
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

doc.save(dst, garbage=3, deflate=True)
doc.close()
print(json.dumps({'ok': True, 'stamped': stamped, 'pageBoxes': page_boxes, 'engine': 'pymupdf'}))
`

const PY_VERIFY_STAMPED = `
import json, sys
import pymupdf
doc = pymupdf.open(sys.argv[1])
texts, annots, links, widgets = [], 0, 0, []
for i, pg in enumerate(doc):
    texts.append(pg.get_text('text'))
    links += len(pg.get_links())
    annots += sum(1 for _ in (pg.annots() or []))
    for wd in (pg.widgets() or []):
        widgets.append({'page': i + 1, 'name': wd.field_name, 'type': wd.field_type_string})
doc.close()
print(json.dumps({'ok': True, 'pageCount': len(texts), 'fullText': '\\n'.join(texts), 'pages': texts, 'annotCount': annots, 'linkCount': links, 'widgets': widgets}))
`

export function inspectPdf(pdfPath) {
  const py = pythonBin()
  const res = spawnSync(py.cmd, [...py.args, '-c', PY_INSPECT_PDF, pdfPath], { encoding: 'utf8' })
  if (res.status !== 0) throw sigError('pdf_inspect_failed', '无法解析 PDF 文件', 400)
  return JSON.parse(res.stdout.trim().split(/\r?\n/).at(-1))
}

export function transformPdf({ srcPath, dstPath, order = null, stripAcroForm = false }) {
  const py = pythonBin()
  const res = spawnSync(py.cmd, [...py.args, '-c', PY_TRANSFORM_PDF, srcPath, dstPath, order ? JSON.stringify(order) : '', stripAcroForm ? '1' : '0'], { encoding: 'utf8' })
  if (res.status !== 0 || !existsSync(dstPath)) throw sigError('pdf_transform_failed', 'PDF 派生操作失败，原件字节已保留', 500)
  return JSON.parse(res.stdout.trim().split(/\r?\n/).at(-1))
}

function resolveCjkFontPath(explicitPath) {
  if (explicitPath !== undefined && explicitPath !== null && String(explicitPath).trim() !== '') {
    const p = String(explicitPath).trim()
    if (!existsSync(p)) throw sigError('font_missing', `指定的字体文件不存在：${p}`, 400)
    return p
  }
  for (const c of DEFAULT_CJK_FONTS) if (existsSync(c)) return c
  throw sigError('font_missing', '未找到可用的本地中文字体，拒绝输出缺字 PDF', 400)
}

export function stampPdfWithWidgets({ srcPath, dstPath, widgets = [], responses = {}, fontPath = '' }) {
  if (!existsSync(srcPath)) throw sigError('pdf_missing', `源 PDF 不存在：${srcPath}`, 400)
  const resolvedFont = resolveCjkFontPath(fontPath)
  const tmpPayload = `${dstPath}.stamp-input.json`, entries = []
  for (const w of widgets) {
    const raw = Object.prototype.hasOwnProperty.call(responses, w.key) ? responses[w.key] : (w.options?.response !== undefined ? w.options.response : w.options?.defaultValue)
    if (raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0)) continue
    let imageB64 = ''
    if (IMAGE_WIDGET_TYPES.has(String(w.type))) {
      const check = validateSignatureImageData(String(raw))
      if (!check.ok) throw sigError('invalid_image', `控件 ${w.key} 图片无效：${check.error}`, 400)
      imageB64 = check.bytes.toString('base64')
    }
    entries.push({
      key: String(w.key), type: String(w.type), pageNumber: Number(w.pageNumber || 1),
      xPosition: Number(w.xPosition ?? 0), yPosition: Number(w.yPosition ?? 0),
      Width: Number(w.Width ?? w.width ?? 150), Height: Number(w.Height ?? w.height ?? 28),
      fontSize: Number(w.options?.fontSize ?? 12), fontColor: String(w.options?.fontColor ?? 'black'),
      value: imageB64 ? '' : raw, imageB64,
    })
  }
  writeFileSync(tmpPayload, JSON.stringify({ srcPath, dstPath, fontPath: resolvedFont, entries }), 'utf8')
  const py = pythonBin()
  const res = spawnSync(py.cmd, [...py.args, '-c', PY_STAMP_WIDGETS, tmpPayload], { encoding: 'utf8' })
  if (res.status !== 0 || !existsSync(dstPath)) throw sigError('stamp_failed', `PDF 盖章失败：${(res.stderr || res.stdout || '').trim().slice(-400) || '未知错误'}`, 422)
  return JSON.parse(res.stdout.trim().split(/\r?\n/).at(-1))
}

export function verifyStampedPdf(pdfPath) {
  const py = pythonBin()
  const res = spawnSync(py.cmd, [...py.args, '-c', PY_VERIFY_STAMPED, pdfPath], { encoding: 'utf8' })
  if (res.status !== 0) throw sigError('pdf_verify_failed', '无法校验盖章后 PDF', 500)
  return JSON.parse(res.stdout.trim().split(/\r?\n/).at(-1))
}
