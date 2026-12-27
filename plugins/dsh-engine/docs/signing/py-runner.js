import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export function signingError(code, message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { code, docsStatus: status, ...extra })
}

export const sha256Buffer = (buf) => createHash('sha256').update(buf).digest('hex')
export const sha256File = (filePath) => sha256Buffer(readFileSync(filePath))

function pythonBin() {
  const shipped = join(dirname(process.execPath), 'resources', 'office-runtime', 'python', 'python.exe')
  if (existsSync(shipped)) return { cmd: shipped, args: [] }
  return process.platform === 'win32' ? { cmd: 'py', args: ['-X', 'utf8'] } : { cmd: 'python3', args: [] }
}

export function runPythonJson(script, args = []) {
  const py = pythonBin()
  const res = spawnSync(py.cmd, [...py.args, '-c', script, ...args], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  })
  const lines = String(res.stdout || '').trim().split(/\r?\n/).filter(Boolean)
  let payload = null
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try { payload = JSON.parse(lines[i]); break } catch {}
  }
  if (res.status !== 0 && !payload) {
    throw signingError('python_worker_failed', String(res.stderr || res.stdout || 'Python worker 执行失败').slice(0, 500), 500)
  }
  return payload
}

/** 嵌入两个或更多手写签名图至指定 AcroForm /Sig 域，不影响普通文本域；校验坏图与缺字体。 */
export const PY_FILL_SIG_FIELDS = `
import base64, io, json, os, sys
import pymupdf
from pypdf import PdfReader
from PIL import Image

src, dst, cfg_json = sys.argv[1], sys.argv[2], sys.argv[3]
cfg = json.loads(cfg_json)
font_path = cfg.get('fontPath') or ''
if font_path and not os.path.exists(font_path):
    print(json.dumps({'ok': False, 'code': 'font_missing', 'error': f'缺少指定字体：{font_path}'}))
    raise SystemExit(0)

r = PdfReader(src)
if r.is_encrypted:
    print(json.dumps({'ok': False, 'code': 'pdf_encrypted', 'error': '加密 PDF 不支持嵌入签名'}))
    raise SystemExit(0)

fields_input = cfg.get('fields') or {}
sig_images = cfg.get('sigImages') or {}

validated_imgs = {}
for k, raw in sig_images.items():
    if not raw:
        continue
    try:
        b64 = raw.split(',', 1)[1] if ',' in raw else raw
        data = base64.b64decode(b64, validate=True)
        im = Image.open(io.BytesIO(data))
        im.verify()
        im2 = Image.open(io.BytesIO(data)).convert('RGBA')
        buf = io.BytesIO()
        im2.save(buf, format='PNG')
        validated_imgs[k] = buf.getvalue()
    except Exception as e:
        print(json.dumps({'ok': False, 'code': 'invalid_signature_image', 'error': f'签名图片损坏或无法解码（{k}）：{e}'}))
        raise SystemExit(0)

sig_meta, text_meta, page_map = {}, {}, {}
for idx, p in enumerate(r.pages):
    if getattr(p, 'indirect_reference', None) is not None:
        page_map[p.indirect_reference.idnum] = idx

def walk(arr, prefix='', inh_ft=None, inh_ff=0, depth=0):
    if not arr or depth > 16:
        return
    for it in arr:
        obj = it.get_object()
        t = str(obj.get('/T')) if '/T' in obj else ''
        name = f"{prefix}.{t}" if (prefix and t) else (t or prefix)
        ft = str(obj.get('/FT')) if '/FT' in obj else inh_ft
        ff = int(obj.get('/Ff') or inh_ff or 0)
        kids = obj.get('/Kids')
        if kids:
            walk(kids, name, ft, ff, depth + 1)
        if '/Rect' in obj or not kids:
            p_ref = obj.get('/P')
            pidx = page_map.get(getattr(p_ref, 'idnum', None), 0)
            rect = [float(v) for v in obj['/Rect']] if '/Rect' in obj else [50, 50, 200, 100]
            info = {'name': name, 'pageIndex': pidx, 'rect': rect, 'required': bool(ff & 2)}
            if ft == '/Sig':
                sig_meta[name] = info
            elif ft == '/Tx':
                text_meta[name] = info

root = r.trailer.get('/Root')
if root is not None and root.get_object().get('/AcroForm') is not None:
    walk(root.get_object()['/AcroForm'].get_object().get('/Fields'))

required_missing = [
    name for name, meta in sig_meta.items()
    if (meta['required'] or bool((fields_input.get(name) or {}).get('required'))) and not validated_imgs.get(name)
]
if required_missing:
    print(json.dumps({'ok': False, 'code': 'required_field_unsigned', 'error': f'存在必填签名域未签署：{", ".join(required_missing)}', 'missingFields': required_missing}))
    raise SystemExit(0)

doc = pymupdf.open(src)
placements = []
for name, meta in sig_meta.items():
    img_bytes = validated_imgs.get(name)
    if not img_bytes:
        continue
    page = doc[meta['pageIndex']]
    crop = page.cropbox
    rot = int(page.rotation or 0) % 360
    mh = page.mediabox.height
    rx0, ry0, rx1, ry1 = meta['rect']
    unrot = pymupdf.Rect(min(rx0, rx1) - crop.x0, mh - max(ry0, ry1) - crop.y0, max(rx0, rx1) - crop.x0, mh - min(ry0, ry1) - crop.y0) & page.rect
    if unrot.is_empty or unrot.width <= 1 or unrot.height <= 1:
        unrot = pymupdf.Rect(40, 40, min(200, page.rect.width - 10), min(100, page.rect.height - 10))
    page.insert_image(unrot, stream=img_bytes, keep_proportion=True, overlay=True)
    placements.append({'field': name, 'pageNumber': meta['pageIndex'] + 1, 'rotation': rot, 'cropBox': [crop.x0, crop.y0, crop.x1, crop.y1], 'pdfRect': meta['rect'], 'drawRect': [unrot.x0, unrot.y0, unrot.x1, unrot.y1], 'bytesLen': len(img_bytes)})

doc.save(dst, garbage=2, deflate=True)
doc.close()

r2 = PdfReader(dst)
found = r2.get_fields() or {}
text_fields_after = {tname: str(found[tname].get('/V') or '') for tname in text_meta if tname in found}
print(json.dumps({'ok': True, 'placements': placements, 'sigFieldCount': len(sig_meta), 'textFieldsAfter': text_fields_after, 'identityVerified': False, 'p12Verified': False, 'statusLabel': '视觉签名嵌入（未进行 P12/身份验证）'}))
`
