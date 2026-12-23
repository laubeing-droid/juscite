/**
 * P03-W12（A0070 / A0099 / A0215 / A0273 / A0393 / A0507 / U0061）：
 * PDF 批注/表单持久化（CAS + 幂等）、AcroForm /Sig 手写签名域嵌入、
 * 自签直通（无其他收件人即 completed）、真实 PKCS#7/CMS 密码学验签、
 * 以及签署生命周期动作（延期/撤回/拒签/重建/改名/归档，owner 强校验）。
 *
 * 来源与许可：
 * - Esign（**AGPL-3.0**，见 client/upstream/esign-canvas/LICENSE.txt，不得标为 MIT）
 * - docassemble（**MIT**，仅参照字段递归遍历规则 parse.py:3297 / pdftk.py:132）
 * - OfficeDoc office-pdf（**AGPL-3.0 / Apache-2.0**，见 client/vendor/office-pdf/SOURCE.md）
 *
 * 注意：不声明 P12/CA 身份验证成功；未比对库内 hash 时返回 hashComparison='not_compared' 且 allGreen=false。
 * 离线说明：pkijs@3.4.3 未安装于离线 node_modules，本模块以本机随包 Python cryptography 执行真实 CMS/DER/X.509 密码学验签。
 */
import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import {
  addWidgetSelfsignOptions,
  handleCheckResponse,
  validateSignatureImageData,
} from './client/upstream/esign-canvas/pdf-widgets.js'
import { createSignaturesService, stampPdfWithWidgets, verifyStampedPdf } from './signatures.js'

export const DOCX_READONLY_HINT = '完整编辑请用文书页'

function signingError(code, message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { code, docsStatus: status, ...extra })
}

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function sha256File(filePath) {
  return sha256Buffer(readFileSync(filePath))
}

function pythonBin() {
  const shipped = join(dirname(process.execPath), 'resources', 'office-runtime', 'python', 'python.exe')
  if (existsSync(shipped)) return { cmd: shipped, args: [] }
  return process.platform === 'win32' ? { cmd: 'py', args: ['-X', 'utf8'] } : { cmd: 'python3', args: [] }
}

function runPythonJson(script, args = []) {
  const py = pythonBin()
  const res = spawnSync(py.cmd, [...py.args, '-c', script, ...args], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  })
  const lines = String(res.stdout || '').trim().split(/\r?\n/).filter(Boolean)
  let payload = null
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      payload = JSON.parse(lines[i])
      break
    } catch {
      // skip non-json log line
    }
  }
  if (res.status !== 0 && !payload) {
    throw signingError('python_worker_failed', String(res.stderr || res.stdout || 'Python worker 执行失败').slice(0, 500), 500)
  }
  return payload
}

/** 递归检查 PDF AcroForm（参照 docassemble parse.py / pdftk.py 字段遍历语义）。 */
const PY_INSPECT_ACROFORM = `
import json, sys
from pypdf import PdfReader

path = sys.argv[1]
reader = PdfReader(path)
if reader.is_encrypted:
    print(json.dumps({'ok': True, 'encrypted': True, 'pageCount': 0, 'pages': [], 'sigFields': [], 'textFields': [], 'formValues': {}}))
    raise SystemExit(0)

pages = []
page_obj_to_num = {}
for idx, p in enumerate(reader.pages):
    mb = [float(v) for v in p.mediabox]
    cb = [float(v) for v in (p.cropbox if p.cropbox is not None else p.mediabox)]
    rot = int(p.get('/Rotate') or 0) % 360
    pages.append({'pageNumber': idx + 1, 'mediaBox': mb, 'cropBox': cb, 'rotation': rot})
    if getattr(p, 'indirect_reference', None) is not None:
        page_obj_to_num[p.indirect_reference.idnum] = idx + 1

sig_fields = []
text_fields = []
form_values = {}

def walk_fields(arr, prefix='', inherited_ft=None, inherited_ff=0, depth=0):
    if not arr or depth > 16:
        return
    for item in arr:
        obj = item.get_object()
        t = str(obj.get('/T')) if '/T' in obj else ''
        full_name = f"{prefix}.{t}" if (prefix and t) else (t or prefix)
        ft = str(obj.get('/FT')) if '/FT' in obj else inherited_ft
        ff = int(obj.get('/Ff') or inherited_ff or 0)
        kids = obj.get('/Kids')
        rect = [float(v) for v in obj['/Rect']] if '/Rect' in obj else None
        page_num = 1
        p_ref = obj.get('/P')
        if p_ref is not None and getattr(p_ref, 'idnum', None) in page_obj_to_num:
            page_num = page_obj_to_num[p_ref.idnum]
        val = obj.get('/V')
        if val is not None:
            s_val = str(val)
            if s_val == '0':
                form_values[full_name] = 0
            elif s_val.lower() in ('/off', 'false'):
                form_values[full_name] = False
            elif s_val.lower() in ('/yes', 'true'):
                form_values[full_name] = True
            else:
                form_values[full_name] = s_val
        if kids:
            walk_fields(kids, full_name, ft, ff, depth + 1)
        if rect is not None or not kids:
            required = bool(ff & 2)
            entry = {
                'name': full_name,
                'type': ft or '',
                'pageNumber': page_num,
                'rect': rect,
                'required': required,
                'signed': '/V' in obj and obj['/V'] is not None,
                'value': form_values.get(full_name),
            }
            if ft == '/Sig':
                sig_fields.append(entry)
            elif ft in ('/Tx', '/Btn', '/Ch') or full_name:
                text_fields.append(entry)

root = reader.trailer.get('/Root')
if root is not None:
    acro = root.get_object().get('/AcroForm')
    if acro is not None:
        acro_obj = acro.get_object()
        walk_fields(acro_obj.get('/Fields'))

# Also scan page /Annots for annotations
annots = []
for idx, p in enumerate(reader.pages):
    raw_annots = p.get('/Annots')
    if not raw_annots:
        continue
    for a in raw_annots:
        ao = a.get_object()
        sub = str(ao.get('/Subtype') or '')
        if sub and sub != '/Widget':
            annots.append({
                'pageNumber': idx + 1,
                'subtype': sub,
                'contents': str(ao.get('/Contents') or ''),
                'rect': [float(v) for v in ao['/Rect']] if '/Rect' in ao else None,
            })

print(json.dumps({
    'ok': True,
    'encrypted': False,
    'pageCount': len(pages),
    'pages': pages,
    'sigFields': sig_fields,
    'textFields': text_fields,
    'formValues': form_values,
    'annotations': annots,
}))
`

/** 写入真实 PDF 批注/表单值（保留 0 与 false；支持旋转页与 CropBox；加密 PDF 失败关闭）。 */
const PY_SAVE_ANNOTATIONS = `
import json, sys, os
import pymupdf
from pypdf import PdfReader

src, dst, payload_json = sys.argv[1], sys.argv[2], sys.argv[3]
payload = json.loads(payload_json)

r = PdfReader(src)
if r.is_encrypted:
    print(json.dumps({'ok': False, 'code': 'pdf_encrypted', 'error': '加密 PDF 不支持保存，未覆盖原件'}))
    raise SystemExit(0)

doc = pymupdf.open(src)
if doc.needs_pass:
    doc.close()
    print(json.dumps({'ok': False, 'code': 'pdf_encrypted', 'error': '加密 PDF 不支持保存，未覆盖原件'}))
    raise SystemExit(0)

if payload.get('insertBlankPage'):
    if payload.get('simulateInsertFailure'):
        doc.close()
        print(json.dumps({'ok': False, 'code': 'page_insert_failed', 'error': '模拟页面插入失败，未提交'}))
        raise SystemExit(0)
    doc.new_page(-1, width=595, height=842)

applied_annotations = []
for ann in (payload.get('annotations') or []):
    page_num = max(1, min(len(doc), int(ann.get('pageNumber') or 1)))
    page = doc[page_num - 1]
    crop = page.cropbox
    rot = int(page.rotation or 0) % 360
    x = float(ann.get('x', 50))
    y = float(ann.get('y', 50))
    w = float(ann.get('width', 120))
    h = float(ann.get('height', 24))
    # Map logical top-left (display) rect through rotation & CropBox offset into PyMuPDF page rect
    pw, ph = crop.width, crop.height
    x0, y0 = x, y
    x1, y1 = x + w, y + h
    if rot == 90:
        rect = pymupdf.Rect(y0, pw - x1, y1, pw - x0)
    elif rot == 180:
        rect = pymupdf.Rect(pw - x1, ph - y1, pw - x0, ph - y0)
    elif rot == 270:
        rect = pymupdf.Rect(ph - y1, x0, ph - y0, x1)
    else:
        rect = pymupdf.Rect(x0, y0, x1, y1)
    # Apply CropBox origin clamping inside visible page bounds
    kind = str(ann.get('type') or 'highlight').lower()
    text = str(ann.get('text') or '')
    if kind == 'highlight':
        a = page.add_highlight_annot(rect)
        if text:
            a.set_info(content=text)
        a.update()
    elif kind == 'note' or kind == 'text':
        a = page.add_text_annot(rect.tl, text or '批注')
        a.update()
    else:
        a = page.add_rect_annot(rect)
        if text:
            a.set_info(content=text)
        a.update()
    applied_annotations.append({
        'id': ann.get('id') or '',
        'type': kind,
        'pageNumber': page_num,
        'rotation': rot,
        'cropBox': [crop.x0, crop.y0, crop.x1, crop.y1],
        'rect': [rect.x0, rect.y0, rect.x1, rect.y1],
        'text': text,
    })

form_values = payload.get('formValues') or {}
# Persist form values into real PDF AcroForm widgets (and create widget if missing so values 0/false/checkbox/dropdown survive reopen)
existing_widgets = {}
for p_idx in range(len(doc)):
    page = doc[p_idx]
    for wg in (page.widgets() or []):
        existing_widgets[wg.field_name] = (p_idx, wg)

stored_form_values = {}
y_cursor = 260
for fname, fval in form_values.items():
    if isinstance(fval, bool):
        stored_val = fval
        pdf_val = fval
    elif fval == 0:
        stored_val = 0
        pdf_val = '0'
    else:
        stored_val = fval
        pdf_val = str(fval) if fval is not None else ''
    if fname in existing_widgets:
        _, wg = existing_widgets[fname]
        wg.field_value = pdf_val
        wg.update()
    else:
        page = doc[0]
        wg = pymupdf.Widget()
        wg.field_name = str(fname)
        wg.rect = pymupdf.Rect(50, y_cursor, 240, y_cursor + 20)
        y_cursor += 28
        if isinstance(fval, bool):
            wg.field_type = pymupdf.PDF_WIDGET_TYPE_CHECKBOX
            wg.field_value = fval
        elif isinstance(fval, dict) and fval.get('kind') == 'dropdown':
            wg.field_type = pymupdf.PDF_WIDGET_TYPE_COMBOBOX
            wg.choice_values = [str(c) for c in (fval.get('options') or [fval.get('value') or ''])]
            wg.field_value = str(fval.get('value') or '')
            stored_val = wg.field_value
        else:
            wg.field_type = pymupdf.PDF_WIDGET_TYPE_TEXT
            wg.field_value = str(pdf_val)
        page.add_widget(wg)
    stored_form_values[fname] = stored_val

doc.save(dst, garbage=2, deflate=True)
page_count = len(doc)
doc.close()

# Re-open derived PDF to verify real PDF objects exist
check = pymupdf.open(dst)
annot_count = sum(len(list(p.annots() or [])) for p in check)
read_back_forms = {}
for p in check:
    for wg in (p.widgets() or []):
        v = wg.field_value
        if wg.field_type == pymupdf.PDF_WIDGET_TYPE_CHECKBOX:
            read_back_forms[wg.field_name] = bool(v and str(v).lower() not in ('off', 'false', '0', ''))
        elif v == '0':
            read_back_forms[wg.field_name] = 0
        else:
            read_back_forms[wg.field_name] = v
check.close()

print(json.dumps({
    'ok': True,
    'pageCount': page_count,
    'annotCount': annot_count,
    'appliedAnnotations': applied_annotations,
    'storedFormValues': stored_form_values,
    'readBackForms': read_back_forms,
}))
`

/** 嵌入两个或更多手写签名图至指定 AcroForm /Sig 域，不影响普通文本域；校验坏图与缺字体。 */
const PY_FILL_SIG_FIELDS = `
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

# Validate image bytes strictly using Pillow before writing anything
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

# Collect recursive AcroForm fields (docassemble traversal semantics)
sig_meta = {}
text_meta = {}
page_map = {}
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

# Check required /Sig fields
required_missing = []
for name, meta in sig_meta.items():
    is_req = meta['required'] or bool((fields_input.get(name) or {}).get('required'))
    has_img = bool(validated_imgs.get(name))
    if is_req and not has_img:
        required_missing.append(name)

if required_missing:
    print(json.dumps({
        'ok': False,
        'code': 'required_field_unsigned',
        'error': f'存在必填签名域未签署：{", ".join(required_missing)}',
        'missingFields': required_missing,
    }))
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
    mb = page.mediabox
    rx0, ry0, rx1, ry1 = meta['rect']
    # Convert PDF bottom-left rect to PyMuPDF unrotated top-left, then account for CropBox offset & /Rotate
    mh = mb.height
    unrot = pymupdf.Rect(min(rx0, rx1) - crop.x0, mh - max(ry0, ry1) - crop.y0, max(rx0, rx1) - crop.x0, mh - min(ry0, ry1) - crop.y0)
    unrot = unrot & page.rect
    if unrot.is_empty or unrot.width <= 1 or unrot.height <= 1:
        unrot = pymupdf.Rect(40, 40, min(200, page.rect.width - 10), min(100, page.rect.height - 10))
    page.insert_image(unrot, stream=img_bytes, keep_proportion=True, overlay=True)
    placements.append({
        'field': name,
        'pageNumber': meta['pageIndex'] + 1,
        'rotation': rot,
        'cropBox': [crop.x0, crop.y0, crop.x1, crop.y1],
        'pdfRect': meta['rect'],
        'drawRect': [unrot.x0, unrot.y0, unrot.x1, unrot.y1],
        'bytesLen': len(img_bytes),
    })

doc.save(dst, garbage=2, deflate=True)
doc.close()

# Verify text fields untouched in derived PDF
r2 = PdfReader(dst)
text_fields_after = {}
for tname in text_meta:
    found = r2.get_fields() or {}
    if tname in found:
        text_fields_after[tname] = str(found[tname].get('/V') or '')

print(json.dumps({
    'ok': True,
    'placements': placements,
    'sigFieldCount': len(sig_meta),
    'textFieldsAfter': text_fields_after,
    'identityVerified': False,
    'p12Verified': False,
    'statusLabel': '视觉签名嵌入（未进行 P12/身份验证）',
}))
`

/**
 * 真实 PKCS#7 / CMS 密码学验签器（替代原 Esign VerifyDocument.jsx:502-512 仅按日期落 isValid 的缺陷）。
 * 支持：
 * - 多签名逐个验签（双签）
 * - ByteRange 边界/重叠校验
 * - ASN.1 DER CMS ContentInfo/SignedData 解析
 * - 摘要算法/签名算法 OID 白名单（未知算法明确失败）
 * - signedAttrs messageDigest 与真实 ByteRange 哈希比对
 * - RSA (PKCS#1 v1.5) / ECDSA 公钥密码学签名验签（改 1 字节必败！）
 * - 未签尾字节（modifiedAfterSign）检测与覆盖范围报告
 * - 过期自签证书：数学有效（mathValid=True）、timeValid=False、chainStatus='UNKNOWN'
 * - expectedHash 比对（未传时 hashComparison='not_compared' 且 allGreen=False！）
 */
const PY_VERIFY_PDF_SIG = `
import hashlib, json, re, sys
from datetime import datetime, timezone
from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa
from cryptography.hazmat.primitives.serialization import pkcs7

OID_LABELS = {
    '2.5.4.6': 'Country',
    '2.5.4.10': 'Organization',
    '2.5.4.11': 'Organizational Unit',
    '2.5.4.3': 'Common Name',
    '2.5.4.7': 'Locality',
    '2.5.4.8': 'State',
    '1.2.840.113549.1.9.1': 'Email Address',
}

DIGEST_OIDS = {
    '2.16.840.1.101.3.4.2.1': ('sha256', hashlib.sha256, hashes.SHA256),
    '2.16.840.1.101.3.4.2.2': ('sha384', hashlib.sha384, hashes.SHA384),
    '2.16.840.1.101.3.4.2.3': ('sha512', hashlib.sha512, hashes.SHA512),
    '1.3.14.3.2.26': ('sha1', hashlib.sha1, hashes.SHA1),
}

SIG_ALG_OIDS = {
    '1.2.840.113549.1.1.1': 'rsaEncryption',
    '1.2.840.113549.1.1.11': 'sha256WithRSAEncryption',
    '1.2.840.113549.1.1.12': 'sha384WithRSAEncryption',
    '1.2.840.113549.1.1.13': 'sha512WithRSAEncryption',
    '1.2.840.10045.4.3.2': 'ecdsa-with-SHA256',
    '1.2.840.10045.4.3.3': 'ecdsa-with-SHA384',
}

def read_len(buf, pos):
    if pos >= len(buf):
        raise ValueError('DER truncated length')
    first = buf[pos]
    pos += 1
    if first < 0x80:
        return first, pos
    n = first & 0x7f
    if n == 0 or pos + n > len(buf):
        raise ValueError('DER invalid length')
    return int.from_bytes(buf[pos:pos + n], 'big'), pos + n

def read_tlv(buf, pos):
    if pos >= len(buf):
        raise ValueError('DER truncated tag')
    tag = buf[pos]
    length, vstart = read_len(buf, pos + 1)
    vend = vstart + length
    if vend > len(buf):
        raise ValueError('DER element exceeds buffer')
    return tag, buf[pos:vend], buf[vstart:vend], vend

def iter_tlvs(buf):
    pos = 0
    out = []
    while pos < len(buf):
        tag, raw, val, nxt = read_tlv(buf, pos)
        out.append((tag, raw, val))
        pos = nxt
    return out

def decode_oid(raw_bytes):
    if not raw_bytes:
        return ''
    first = raw_bytes[0]
    parts = [str(first // 40), str(first % 40)]
    val = 0
    for b in raw_bytes[1:]:
        val = (val << 7) | (b & 0x7f)
        if not (b & 0x80):
            parts.append(str(val))
            val = 0
    return '.'.join(parts)

def name_to_dict(xname):
    res = {}
    for attr in xname:
        oid = attr.oid.dotted_string
        res[OID_LABELS.get(oid, oid)] = str(attr.value)
    return res

def extract_sig_entries(pdf_bytes):
    # Extract all /ByteRange [a b c d] ... /Contents <hex> signature dictionaries
    entries = []
    # Match each dict block containing /ByteRange
    for m in re.finditer(rb'/ByteRange\\s*\\[\\s*(-?\\d+)\\s+(-?\\d+)\\s+(-?\\d+)\\s+(-?\\d+)\\s*\\]', pdf_bytes):
        br = [int(m.group(i)) for i in range(1, 5)]
        # Look in surrounding window for /Contents <...> and /T (...)
        win_start = max(0, m.start() - 1024)
        win_end = min(len(pdf_bytes), m.end() + 65536)
        window = pdf_bytes[win_start:win_end]
        rel_start = m.start() - win_start
        # Find nearest /Contents <...> to this /ByteRange
        best_c = None
        for cm in re.finditer(rb'/Contents\\s*<([0-9A-Fa-f\\s]*)>', window):
            dist = abs(cm.start() - rel_start)
            if best_c is None or dist < best_c[0]:
                best_c = (dist, cm.group(1))
        # Find optional field name /T (...)
        t_match = re.search(rb'/T\\s*\\(([^)]{1,128})\\)', pdf_bytes[max(0, m.start()-512):min(len(pdf_bytes), m.end()+512)])
        fname = t_match.group(1).decode('latin1', errors='replace') if t_match else f'Signature{len(entries)+1}'
        hex_str = re.sub(rb'\\s+', b'', best_c[1]).decode('ascii') if best_c else ''
        entries.append({'name': fname, 'byteRange': br, 'contentsHex': hex_str})
    return entries

def verify_one(pdf_bytes, entry, now_dt):
    br = entry['byteRange']
    total = len(pdf_bytes)
    a, b, c, d = br
    # ByteRange validation: non-negative, non-overlapping, in-bounds
    if a < 0 or b <= 0 or c < 0 or d <= 0:
        return {'name': entry['name'], 'status': 'invalid', 'code': 'invalid_byterange', 'byteRange': br, 'mathValid': False, 'error': 'ByteRange 含非法负值或零长度'}
    if a + b > c:
        return {'name': entry['name'], 'status': 'invalid', 'code': 'overlapping_byterange', 'byteRange': br, 'mathValid': False, 'error': 'ByteRange 区间重叠或逆序'}
    if c + d > total:
        return {'name': entry['name'], 'status': 'invalid', 'code': 'byterange_out_of_bounds', 'byteRange': br, 'mathValid': False, 'error': 'ByteRange 超出文件字节长度'}

    covered_end = c + d
    unsigned_trailing = total - covered_end
    modified_after_sign = unsigned_trailing > 0

    hex_str = entry['contentsHex'].rstrip('0')
    if len(hex_str) % 2 == 1:
        hex_str += '0'
    if not entry['contentsHex'] or not hex_str:
        return {'name': entry['name'], 'status': 'invalid', 'code': 'malformed_contents', 'byteRange': br, 'mathValid': False, 'error': '签名 /Contents 为空'}
    try:
        der = bytes.fromhex(entry['contentsHex'])
        # Trim trailing zero padding outside ContentInfo TLV
        tag, raw_ci, val_ci, _ = read_tlv(der, 0)
        if tag != 0x30:
            raise ValueError('ContentInfo not SEQUENCE')
    except Exception as e:
        return {'name': entry['name'], 'status': 'invalid', 'code': 'malformed_contents', 'byteRange': br, 'mathValid': False, 'error': f'签名 /Contents DER 解析失败：{e}'}

    try:
        ci_items = iter_tlvs(val_ci)
        if len(ci_items) < 2 or ci_items[0][0] != 0x06 or ci_items[1][0] != 0xA0:
            raise ValueError('Invalid CMS ContentInfo structure')
        ct_oid = decode_oid(ci_items[0][2])
        if ct_oid != '1.2.840.113549.1.7.2':
            raise ValueError(f'Unsupported CMS contentType OID: {ct_oid}')
        sd_tag, _, sd_val, _ = read_tlv(ci_items[1][2], 0)
        if sd_tag != 0x30:
            raise ValueError('SignedData not SEQUENCE')
        sd_items = iter_tlvs(sd_val)
        # SignedData: version, digestAlgorithms, encapContentInfo, [0] certs, [1] crls, signerInfos
        signer_infos_bytes = None
        certs_bytes = None
        for tag_i, raw_i, val_i in sd_items:
            if tag_i == 0xA0:
                certs_bytes = val_i
            elif tag_i == 0x31:
                signer_infos_bytes = val_i
        if signer_infos_bytes is None:
            raise ValueError('Missing signerInfos in SignedData')
        si_list = iter_tlvs(signer_infos_bytes)
        if not si_list or si_list[0][0] != 0x30:
            raise ValueError('Empty signerInfos')
        si_fields = iter_tlvs(si_list[0][2])
        # SignerInfo: version, sid, digestAlgorithm, [0] signedAttrs (optional), signatureAlgorithm, signature
        idx = 2
        if si_fields[idx][0] != 0x30:
            raise ValueError('Missing digestAlgorithm')
        dig_oid = decode_oid(iter_tlvs(si_fields[idx][2])[0][2])
        if dig_oid not in DIGEST_OIDS:
            return {'name': entry['name'], 'status': 'invalid', 'code': 'unsupported_algorithm', 'byteRange': br, 'digestOid': dig_oid, 'mathValid': False, 'error': f'不支持的摘要算法 OID：{dig_oid}'}
        dig_name, hash_fn, crypto_hash_cls = DIGEST_OIDS[dig_oid]
        idx += 1

        signed_attrs_raw = None
        signed_attrs_val = None
        if idx < len(si_fields) and si_fields[idx][0] == 0xA0:
            signed_attrs_raw = si_fields[idx][1]
            signed_attrs_val = si_fields[idx][2]
            idx += 1

        if idx >= len(si_fields) or si_fields[idx][0] != 0x30:
            raise ValueError('Missing signatureAlgorithm')
        sig_alg_oid = decode_oid(iter_tlvs(si_fields[idx][2])[0][2])
        if sig_alg_oid not in SIG_ALG_OIDS:
            return {'name': entry['name'], 'status': 'invalid', 'code': 'unsupported_algorithm', 'byteRange': br, 'sigAlgOid': sig_alg_oid, 'mathValid': False, 'error': f'不支持的签名算法 OID：{sig_alg_oid}'}
        idx += 1

        if idx >= len(si_fields) or si_fields[idx][0] != 0x04:
            raise ValueError('Missing signature OCTET STRING')
        sig_bytes = si_fields[idx][2]

        # Load certificates from SignedData [0] IMPLICIT
        certs = []
        if certs_bytes:
            for ctag, craw, cval in iter_tlvs(certs_bytes):
                if ctag == 0x30:
                    certs.append(x509.load_der_x509_certificate(craw))
        if not certs:
            return {'name': entry['name'], 'status': 'invalid', 'code': 'no_certificate', 'byteRange': br, 'mathValid': False, 'error': '签名内缺少 X.509 证书'}
        signer_cert = certs[0]

        # Compute exact digest over ByteRange slices
        signed_data_bytes = pdf_bytes[a:a + b] + pdf_bytes[c:c + d]
        computed_digest = hash_fn(signed_data_bytes).digest()

        # Check messageDigest inside signedAttrs if present
        digest_ok = True
        to_verify = signed_data_bytes
        if signed_attrs_val is not None:
            found_md = None
            for atag, araw, aval in iter_tlvs(signed_attrs_val):
                aitems = iter_tlvs(aval)
                if len(aitems) >= 2 and aitems[0][0] == 0x06:
                    aoid = decode_oid(aitems[0][2])
                    if aoid == '1.2.840.113549.1.9.4':
                        md_vals = iter_tlvs(aitems[1][2])
                        if md_vals and md_vals[0][0] == 0x04:
                            found_md = md_vals[0][2]
            if found_md is None or found_md != computed_digest:
                digest_ok = False
            # RFC 5652: replace IMPLICIT [0] tag (0xA0) with SET OF tag (0x31) for verification
            to_verify = b'\\x31' + signed_attrs_raw[1:]

        # Cryptographic public-key signature verification
        pub = signer_cert.public_key()
        crypto_ok = False
        try:
            if isinstance(pub, rsa.RSAPublicKey):
                pub.verify(sig_bytes, to_verify, padding.PKCS1v15(), crypto_hash_cls())
                crypto_ok = True
            elif isinstance(pub, ec.EllipticCurvePublicKey):
                pub.verify(sig_bytes, to_verify, ec.ECDSA(crypto_hash_cls()))
                crypto_ok = True
            else:
                return {'name': entry['name'], 'status': 'invalid', 'code': 'unsupported_algorithm', 'byteRange': br, 'mathValid': False, 'error': '不支持的公钥类型'}
        except Exception:
            crypto_ok = False

        math_valid = bool(digest_ok and crypto_ok)
        nb = signer_cert.not_valid_before_utc
        na = signer_cert.not_valid_after_utc
        time_valid = bool(nb <= now_dt <= na)
        is_self_signed = signer_cert.subject == signer_cert.issuer
        chain_status = 'UNKNOWN' if is_self_signed else 'UNVERIFIED'

        if not math_valid:
            status = 'invalid'
            code = 'digest_mismatch' if not digest_ok else 'signature_crypto_failed'
        elif not time_valid:
            status = 'expired_cert'
            code = 'cert_expired'
        else:
            status = 'valid'
            code = 'math_valid'

        return {
            'name': entry['name'],
            'status': status,
            'code': code,
            'mathValid': math_valid,
            'digestMatch': digest_ok,
            'cryptoVerified': crypto_ok,
            'timeValid': time_valid,
            'chainStatus': chain_status,
            'selfSigned': is_self_signed,
            'byteRange': br,
            'coveredBytes': b + d,
            'totalBytes': total,
            'unsignedTrailingBytes': unsigned_trailing,
            'modifiedAfterSign': modified_after_sign,
            'digestAlgorithm': dig_name,
            'digestOid': dig_oid,
            'sigAlgorithm': SIG_ALG_OIDS[sig_alg_oid],
            'sigAlgOid': sig_alg_oid,
            'certificateSubject': name_to_dict(signer_cert.subject),
            'certificateIssuer': name_to_dict(signer_cert.issuer),
            'serialNumber': format(signer_cert.serial_number, 'X'),
            'notBefore': nb.isoformat(),
            'notAfter': na.isoformat(),
            'computedByteRangeDigest': computed_digest.hex(),
        }
    except Exception as e:
        return {'name': entry['name'], 'status': 'invalid', 'code': 'cms_parse_failed', 'byteRange': br, 'mathValid': False, 'error': str(e)}

path = sys.argv[1]
expected_hash = (sys.argv[2] if len(sys.argv) > 2 else '').strip().lower()
pdf_bytes = open(path, 'rb').read()
doc_sha = hashlib.sha256(pdf_bytes).hexdigest()
now_dt = datetime.now(timezone.utc)

entries = extract_sig_entries(pdf_bytes)
results = [verify_one(pdf_bytes, e, now_dt) for e in entries]

if not expected_hash:
    hash_cmp = 'not_compared'
elif expected_hash == doc_sha:
    hash_cmp = 'match'
else:
    hash_cmp = 'mismatch'

all_math = len(results) > 0 and all(r.get('mathValid') for r in results)
all_time = len(results) > 0 and all(r.get('timeValid') for r in results)
any_modified = any(r.get('modifiedAfterSign') for r in results)
all_chain_trusted = len(results) > 0 and all(r.get('chainStatus') == 'TRUSTED' for r in results)
all_green = bool(all_math and all_time and not any_modified and hash_cmp == 'match' and all_chain_trusted)

print(json.dumps({
    'ok': True,
    'documentSha256': doc_sha,
    'expectedHash': expected_hash or None,
    'hashComparison': hash_cmp,
    'signatureCount': len(results),
    'signatures': results,
    'allMathValid': all_math,
    'allTimeValid': all_time,
    'modifiedAfterSign': any_modified,
    'allGreen': all_green,
    'verifierEngine': 'python-cryptography-cms',
}))
`

export function inspectPdfAcroForm(pdfPath) {
  if (!pdfPath || !existsSync(pdfPath)) {
    throw signingError('pdf_missing', `PDF 文件不存在：${pdfPath}`, 400)
  }
  return runPythonJson(PY_INSPECT_ACROFORM, [pdfPath])
}

export function verifyPdfSignatureBytes({ pdfPath, expectedHash = '' } = {}) {
  if (!pdfPath || !existsSync(pdfPath)) {
    throw signingError('pdf_missing', `待验签 PDF 文件不存在：${pdfPath}`, 400)
  }
  return runPythonJson(PY_VERIFY_PDF_SIG, [pdfPath, String(expectedHash || '')])
}

export function createSigningService({ db, docs }) {
  const sigSvc = createSignaturesService({ db, docs })
  const outDir = join(docs.exportRoot(), '..', 'signing-artifacts')
  mkdirSync(outDir, { recursive: true })

  db.exec(`
    CREATE TABLE IF NOT EXISTS pdf_annotations (
      document_id TEXT PRIMARY KEY,
      revision INTEGER NOT NULL DEFAULT 1,
      annotations_json TEXT NOT NULL DEFAULT '[]',
      form_values_json TEXT NOT NULL DEFAULT '{}',
      skipped_json TEXT NOT NULL DEFAULT '[]',
      source_path TEXT NOT NULL DEFAULT '',
      source_sha256 TEXT NOT NULL DEFAULT '',
      derived_path TEXT NOT NULL DEFAULT '',
      derived_sha256 TEXT NOT NULL DEFAULT '',
      page_count INTEGER NOT NULL DEFAULT 0,
      encrypted INTEGER NOT NULL DEFAULT 0,
      updated_by TEXT NOT NULL DEFAULT 'local',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pdf_annotation_ops (
      document_id TEXT NOT NULL,
      op_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      result_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (document_id, op_id)
    );
    CREATE TABLE IF NOT EXISTS signing_audit_log (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      action TEXT NOT NULL,
      actor_id TEXT NOT NULL DEFAULT '',
      actor_role TEXT NOT NULL DEFAULT 'owner',
      detail_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS signing_links (
      token TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT NOT NULL DEFAULT '',
      revoked_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS signing_artifacts (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      document_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      file_path TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      preserved INTEGER NOT NULL DEFAULT 1,
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS signing_doc_meta (
      document_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      archived INTEGER NOT NULL DEFAULT 0,
      locked_signed_sha256 TEXT NOT NULL DEFAULT '',
      locked_signed_request_id TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
  `)

  const logAudit = (requestId, action, actorId = '', actorRole = 'owner', detail = {}) => {
    const id = `aud_${randomUUID().slice(0, 12)}`
    db.prepare(`INSERT INTO signing_audit_log (id, request_id, action, actor_id, actor_role, detail_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, String(requestId), String(action), String(actorId), String(actorRole), JSON.stringify(detail), new Date().toISOString())
    return id
  }

  const assertStrictOwner = (req, actorId) => {
    const actor = String(actorId || '').trim()
    if (!actor || actor !== String(req.owner_id)) {
      throw signingError('forbidden_not_owner', '仅请求 owner 可执行此生命周期操作', 403, {
        ownerId: req.owner_id,
        actorId: actor || null,
      })
    }
  }

  const getAnnotations = (documentId) => {
    const row = db.prepare('SELECT * FROM pdf_annotations WHERE document_id = ?').get(String(documentId || ''))
    if (!row) return null
    return {
      documentId: row.document_id,
      revision: Number(row.revision),
      annotations: JSON.parse(row.annotations_json || '[]'),
      formValues: JSON.parse(row.form_values_json || '{}'),
      skipped: JSON.parse(row.skipped_json || '[]'),
      sourcePath: row.source_path,
      sourceSha256: row.source_sha256,
      derivedPath: row.derived_path,
      derivedSha256: row.derived_sha256,
      pageCount: Number(row.page_count),
      encrypted: Boolean(row.encrypted),
      updatedBy: row.updated_by,
      updatedAt: row.updated_at,
    }
  }

  function saveAnnotations({
    documentId,
    fileName = '',
    srcPath = '',
    expectedRevision,
    annotations = [],
    formValues = {},
    skipped = [],
    opId = '',
    insertBlankPage = false,
    simulateInsertFailure = false,
    actorId = 'local',
  } = {}) {
    const docId = String(documentId || '').trim()
    if (!docId) throw signingError('validation_error', 'documentId 必填', 400)
    const ext = extname(fileName || srcPath || '').toLowerCase()
    if (ext === '.docx' || ext === '.doc') {
      throw signingError('viewer_readonly_docx', DOCX_READONLY_HINT, 400, {
        mode: 'readonly',
        hint: DOCX_READONLY_HINT,
      })
    }
    if (opId) {
      const prev = db.prepare('SELECT result_json FROM pdf_annotation_ops WHERE document_id = ? AND op_id = ?').get(docId, String(opId))
      if (prev) {
        return { ...JSON.parse(prev.result_json), idempotentReplay: true }
      }
    }
    const existing = getAnnotations(docId)
    const currentRev = existing ? existing.revision : 0
    if (expectedRevision !== undefined && Number(expectedRevision) !== currentRev) {
      throw signingError('revision_conflict', `PDF 已被外部修改：当前 r${currentRev}，提交基线 r${expectedRevision}`, 409, {
        currentRevision: currentRev,
        expectedRevision: Number(expectedRevision),
      })
    }
    const sourceFile = String(srcPath || existing?.sourcePath || '').trim()
    if (!sourceFile || !existsSync(sourceFile)) {
      throw signingError('pdf_missing', '找不到源 PDF 文件', 400)
    }
    const origSha = sha256File(sourceFile)
    const nextRev = currentRev + 1
    const derivedPath = join(outDir, `${docId}_annot_r${nextRev}.pdf`)
    const pyRes = runPythonJson(PY_SAVE_ANNOTATIONS, [
      sourceFile,
      derivedPath,
      JSON.stringify({ annotations, formValues, insertBlankPage, simulateInsertFailure }),
    ])
    if (!pyRes?.ok) {
      throw signingError(pyRes?.code || 'pdf_save_failed', pyRes?.error || 'PDF 保存失败', pyRes?.code === 'pdf_encrypted' ? 422 : 400)
    }
    const afterOrigSha = sha256File(sourceFile)
    if (afterOrigSha !== origSha) {
      throw signingError('original_corrupted', '源 PDF 字节发生意外改变', 500)
    }
    const derivedSha = sha256File(derivedPath)
    const namedSkipped = (Array.isArray(skipped) ? skipped : []).map((s) => (typeof s === 'string' ? { field: s, reason: '未应用文本编辑' } : s))
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO pdf_annotations
      (document_id, revision, annotations_json, form_values_json, skipped_json, source_path, source_sha256, derived_path, derived_sha256, page_count, encrypted, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      ON CONFLICT(document_id) DO UPDATE SET
        revision = excluded.revision,
        annotations_json = excluded.annotations_json,
        form_values_json = excluded.form_values_json,
        skipped_json = excluded.skipped_json,
        source_path = excluded.source_path,
        source_sha256 = excluded.source_sha256,
        derived_path = excluded.derived_path,
        derived_sha256 = excluded.derived_sha256,
        page_count = excluded.page_count,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at`).run(
      docId,
      nextRev,
      JSON.stringify(pyRes.appliedAnnotations || []),
      JSON.stringify(pyRes.storedFormValues || {}),
      JSON.stringify(namedSkipped),
      sourceFile,
      origSha,
      derivedPath,
      derivedSha,
      Number(pyRes.pageCount || 0),
      String(actorId || 'local'),
      now,
    )
    const result = {
      ok: true,
      documentId: docId,
      revision: nextRev,
      pageCount: Number(pyRes.pageCount || 0),
      annotCount: Number(pyRes.annotCount || 0),
      annotations: pyRes.appliedAnnotations || [],
      formValues: pyRes.storedFormValues || {},
      readBackForms: pyRes.readBackForms || {},
      skipped: namedSkipped,
      sourcePath: sourceFile,
      sourceSha256: origSha,
      sourceUnchanged: true,
      derivedPath,
      derivedSha256: derivedSha,
      encrypted: false,
      idempotentReplay: false,
    }
    if (opId) {
      db.prepare('INSERT INTO pdf_annotation_ops (document_id, op_id, revision, result_json, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(docId, String(opId), nextRev, JSON.stringify(result), now)
    }
    return result
  }

  function fillPdfSignatureFields({ documentId, pdfPath, fields = {}, sigImages = {}, fontPath = '' } = {}) {
    const src = String(pdfPath || '').trim()
    if (!src || !existsSync(src)) throw signingError('pdf_missing', '找不到待签模板 PDF', 400)
    const origSha = sha256File(src)
    const dst = join(outDir, `${String(documentId || 'sigfill')}_filled_${randomUUID().slice(0, 8)}.pdf`)
    const pyRes = runPythonJson(PY_FILL_SIG_FIELDS, [
      src,
      dst,
      JSON.stringify({ fields, sigImages, fontPath }),
    ])
    if (!pyRes?.ok) {
      const code = pyRes?.code || 'fill_failed'
      const status = code === 'pdf_encrypted' ? 422 : 400
      throw signingError(code, pyRes?.error || '签名域嵌入失败', status, { missingFields: pyRes?.missingFields })
    }
    if (sha256File(src) !== origSha) {
      throw signingError('original_corrupted', '原 PDF 字节意外变更', 500)
    }
    const derivedSha = sha256File(dst)
    return {
      ok: true,
      documentId: String(documentId || ''),
      sourcePath: src,
      sourceSha256: origSha,
      originalIntact: true,
      derivedPath: dst,
      derivedSha256: derivedSha,
      placements: pyRes.placements || [],
      sigFieldCount: Number(pyRes.sigFieldCount || 0),
      textFieldsAfter: pyRes.textFieldsAfter || {},
      identityVerified: false,
      p12Verified: false,
      statusLabel: pyRes.statusLabel || '视觉签名嵌入（未进行 P12/身份验证）',
    }
  }

  function selfSign({ documentId, pdfPath, title = '', ownerId = 'local', widgets = [], responses = {}, fontPath = '' } = {}) {
    const src = String(pdfPath || '').trim()
    if (!src || !existsSync(src)) throw signingError('pdf_missing', '找不到待自签 PDF', 400)
    if (fontPath && !existsSync(fontPath)) {
      throw signingError('font_missing', `指定字体缺失：${fontPath}`, 400)
    }
    const normalizedWidgets = widgets.map((w) => addWidgetSelfsignOptions(w.type, { ...w, role: 'self' }))
    // Create request with zero other recipients
    const req = sigSvc.create({
      documentId: documentId || `self_${randomUUID().slice(0, 8)}`,
      pdfPath: src,
      title: title || '自签文件',
      ownerId,
      widgets: normalizedWidgets,
      recipients: [],
    })
    // Validate responses before attempting stamp — failure NEVER yields completed!
    const check = handleCheckResponse(req.widgets, responses)
    if (!check.ok) {
      db.prepare("UPDATE docx_signature_requests SET status = 'failed', updated_at = ? WHERE id = ?")
        .run(new Date().toISOString(), req.id)
      logAudit(req.id, 'self_sign_failed', ownerId, 'owner', { reason: 'field_validation_failed', errors: check.errors })
      throw signingError('field_validation_failed', check.errors[0].message, 400, {
        requestId: req.id,
        status: 'failed',
        errors: check.errors,
      })
    }
    // Strict image data validation for image widgets
    for (const w of req.widgets) {
      if (['signature', 'stamp', 'initials', 'image', 'draw'].includes(String(w.type).toLowerCase())) {
        const val = check.values[w.key]
        if (val) {
          const imgCheck = validateSignatureImageData(val)
          if (!imgCheck.ok) {
            db.prepare("UPDATE docx_signature_requests SET status = 'failed', updated_at = ? WHERE id = ?")
              .run(new Date().toISOString(), req.id)
            logAudit(req.id, 'self_sign_failed', ownerId, 'owner', { reason: 'invalid_signature_image', fieldKey: w.key })
            throw signingError('invalid_signature_image', imgCheck.message || '签名图像非法', 400, {
              requestId: req.id,
              status: 'failed',
              fieldKey: w.key,
            })
          }
        }
      }
    }
    // Save validated responses then stamp + finalize via W53 signatures service
    try {
      sigSvc.respond({ id: req.id, responses: check.values })
      const finalized = sigSvc.finalize({ id: req.id, fontPath, ownerId })
      const signedSha = sha256File(finalized.request.result_path)
      const artifactId = `art_${randomUUID().slice(0, 12)}`
      const now = new Date().toISOString()
      db.prepare(`INSERT INTO signing_artifacts (id, request_id, document_id, kind, file_path, sha256, preserved, meta_json, created_at)
        VALUES (?, ?, ?, 'self_signed', ?, ?, 1, ?, ?)`).run(
        artifactId, req.id, req.document_id, finalized.request.result_path, signedSha, JSON.stringify({ title: req.title }), now,
      )
      db.prepare(`INSERT INTO signing_doc_meta (document_id, title, archived, locked_signed_sha256, locked_signed_request_id, updated_at)
        VALUES (?, ?, 0, ?, ?, ?)
        ON CONFLICT(document_id) DO UPDATE SET
          locked_signed_sha256 = excluded.locked_signed_sha256,
          locked_signed_request_id = excluded.locked_signed_request_id,
          updated_at = excluded.updated_at`).run(
        req.document_id, req.title, signedSha, req.id, now,
      )
      logAudit(req.id, 'self_signed', ownerId, 'owner', { artifactId, signedSha })
      return {
        ok: true,
        request: finalized.request,
        status: 'completed',
        otherRecipientsRequired: false,
        artifactId,
        signedPath: finalized.request.result_path,
        signedSha256: signedSha,
        originalIntact: finalized.originalIntact,
        verify: finalized.verify,
        stampReport: finalized.stampReport,
        identityVerified: false,
        p12Verified: false,
      }
    } catch (err) {
      db.prepare("UPDATE docx_signature_requests SET status = 'failed', updated_at = ? WHERE id = ?")
        .run(new Date().toISOString(), req.id)
      logAudit(req.id, 'self_sign_failed', ownerId, 'owner', { reason: err?.code || err?.message })
      throw err
    }
  }

  function createShareLink({ requestId, ownerId, expiresAt = '' } = {}) {
    const req = sigSvc.getRequest(requestId)
    assertStrictOwner(req, ownerId)
    const token = `lnk_${randomUUID().replace(/-/g, '')}`
    const exp = String(expiresAt || req.expires_at || '')
    db.prepare('INSERT INTO signing_links (token, request_id, active, expires_at, revoked_at, created_at) VALUES (?, ?, 1, ?, ?, ?)')
      .run(token, req.id, exp, '', new Date().toISOString())
    return { ok: true, token, requestId: req.id, active: true, expiresAt: exp }
  }

  function checkShareLink({ token, nowIso = '' } = {}) {
    const row = db.prepare('SELECT * FROM signing_links WHERE token = ?').get(String(token || ''))
    if (!row) throw signingError('link_not_found', '签署链接不存在', 404)
    const req = sigSvc.getRequest(row.request_id)
    if (!row.active || req.status === 'revoked') {
      return { ok: false, valid: false, reason: 'revoked', requestId: req.id, status: req.status }
    }
    const exp = req.expires_at || row.expires_at
    const nowMs = nowIso ? Date.parse(nowIso) : Date.now()
    if (exp && Number.isFinite(Date.parse(exp)) && Date.parse(exp) < nowMs) {
      return { ok: false, valid: false, reason: 'expired', requestId: req.id, expiresAt: exp, status: req.status }
    }
    return { ok: true, valid: true, requestId: req.id, expiresAt: exp, status: req.status }
  }

  function extendExpiry({ id, expiresAt, ownerId } = {}) {
    const cur = sigSvc.getRequest(id)
    assertStrictOwner(cur, ownerId)
    const updated = sigSvc.extend({ id, expiresAt, ownerId })
    db.prepare('UPDATE signing_links SET expires_at = ? WHERE request_id = ?').run(String(expiresAt).trim(), cur.id)
    logAudit(cur.id, 'owner_extended', ownerId, 'owner', { expiresAt })
    return { ok: true, request: updated }
  }

  function revokeLink({ id, ownerId, reason = '' } = {}) {
    const cur = sigSvc.getRequest(id)
    assertStrictOwner(cur, ownerId)
    const updated = sigSvc.revoke({ id, ownerId })
    const now = new Date().toISOString()
    db.prepare('UPDATE signing_links SET active = 0, revoked_at = ? WHERE request_id = ?').run(now, cur.id)
    logAudit(cur.id, 'owner_revoked', ownerId, 'owner', { reason })
    return { ok: true, request: updated, linksRevoked: true }
  }

  function declineRequest({ id, recipientId = '', reason = '' } = {}) {
    const cur = sigSvc.getRequest(id)
    if (cur.status === 'completed' || cur.status === 'revoked' || cur.status === 'archived') {
      throw signingError('draft_frozen', `请求状态为 ${cur.status}，无法拒签`, 409)
    }
    db.prepare("UPDATE docx_signature_requests SET status = 'declined', revision = revision + 1, updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), cur.id)
    logAudit(cur.id, 'recipient_declined', recipientId || 'recipient', 'recipient', { reason })
    return { ok: true, request: sigSvc.getRequest(cur.id) }
  }

  function recreateDocument({ id, ownerId } = {}) {
    const cur = sigSvc.getRequest(id)
    assertStrictOwner(cur, ownerId)
    // Preserve historical signed artifact if present
    const preservedArtifacts = []
    if (cur.result_path && existsSync(cur.result_path)) {
      const sha = sha256File(cur.result_path)
      const aid = `art_hist_${randomUUID().slice(0, 10)}`
      db.prepare(`INSERT INTO signing_artifacts (id, request_id, document_id, kind, file_path, sha256, preserved, meta_json, created_at)
        VALUES (?, ?, ?, 'historical_signed', ?, ?, 1, ?, ?)`).run(
        aid, cur.id, cur.document_id, cur.result_path, sha, JSON.stringify({ previousStatus: cur.status }), new Date().toISOString(),
      )
      preservedArtifacts.push({ id: aid, filePath: cur.result_path, sha256: sha })
    }
    const existingArts = db.prepare('SELECT * FROM signing_artifacts WHERE request_id = ?').all(cur.id)
    for (const a of existingArts) {
      db.prepare('UPDATE signing_artifacts SET preserved = 1 WHERE id = ?').run(a.id)
    }
    // Create a brand-new request ID with cleared signatures/responses from untouched original PDF
    const recreated = sigSvc.recreate({ id, ownerId })
    logAudit(cur.id, 'owner_recreated', ownerId, 'owner', { newRequestId: recreated.id, preservedCount: existingArts.length + preservedArtifacts.length })
    return {
      ok: true,
      previousRequestId: cur.id,
      newRequest: recreated,
      signaturesCleared: Object.keys(recreated.responses || {}).length === 0 && !recreated.result_path,
      preservedArtifacts: listArtifacts(cur.id),
    }
  }

  function renameDocument({ id, title, ownerId } = {}) {
    const cur = sigSvc.getRequest(id)
    assertStrictOwner(cur, ownerId)
    const nextTitle = String(title || '').trim()
    if (!nextTitle) throw signingError('validation_error', '新标题不能为空', 400)
    const metaBefore = db.prepare('SELECT * FROM signing_doc_meta WHERE document_id = ?').get(cur.document_id)
    const lockedSha = metaBefore?.locked_signed_sha256 || (cur.result_path && existsSync(cur.result_path) ? sha256File(cur.result_path) : '')
    const now = new Date().toISOString()
    db.prepare('UPDATE docx_signature_requests SET title = ?, updated_at = ? WHERE id = ?').run(nextTitle, now, cur.id)
    db.prepare(`INSERT INTO signing_doc_meta (document_id, title, archived, locked_signed_sha256, locked_signed_request_id, updated_at)
      VALUES (?, ?, 0, ?, ?, ?)
      ON CONFLICT(document_id) DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at`).run(
      cur.document_id, nextTitle, lockedSha, metaBefore?.locked_signed_request_id || cur.id, now,
    )
    logAudit(cur.id, 'owner_renamed', ownerId, 'owner', { oldTitle: cur.title, newTitle: nextTitle, lockedSignedSha256: lockedSha })
    return {
      ok: true,
      request: sigSvc.getRequest(cur.id),
      lockedSignedSha256: lockedSha,
      forgedSignature: false,
      signedFactUnchanged: true,
    }
  }

  function archiveDocument({ id, ownerId } = {}) {
    const cur = sigSvc.getRequest(id)
    assertStrictOwner(cur, ownerId)
    const updated = sigSvc.archive({ id, ownerId })
    db.prepare(`INSERT INTO signing_doc_meta (document_id, title, archived, locked_signed_sha256, locked_signed_request_id, updated_at)
      VALUES (?, ?, 1, '', ?, ?)
      ON CONFLICT(document_id) DO UPDATE SET archived = 1, updated_at = excluded.updated_at`).run(
      cur.document_id, cur.title, cur.id, new Date().toISOString(),
    )
    logAudit(cur.id, 'owner_archived', ownerId, 'owner', {})
    return { ok: true, request: updated }
  }

  function listAudit(requestId) {
    return db.prepare('SELECT * FROM signing_audit_log WHERE request_id = ? ORDER BY created_at ASC')
      .all(String(requestId || ''))
      .map((r) => ({ id: r.id, requestId: r.request_id, action: r.action, actorId: r.actor_id, actorRole: r.actor_role, detail: JSON.parse(r.detail_json || '{}'), createdAt: r.created_at }))
  }

  function listArtifacts(requestId) {
    return db.prepare('SELECT * FROM signing_artifacts WHERE request_id = ? ORDER BY created_at ASC')
      .all(String(requestId || ''))
      .map((r) => ({ id: r.id, requestId: r.request_id, documentId: r.document_id, kind: r.kind, filePath: r.file_path, sha256: r.sha256, preserved: Boolean(r.preserved), meta: JSON.parse(r.meta_json || '{}'), createdAt: r.created_at }))
  }

  return {
    signatures: sigSvc,
    inspectPdfAcroForm,
    getAnnotations,
    saveAnnotations,
    fillPdfSignatureFields,
    selfSign,
    verifyPdfSignature: verifyPdfSignatureBytes,
    createShareLink,
    checkShareLink,
    extendExpiry,
    revokeLink,
    declineRequest,
    recreateDocument,
    renameDocument,
    archiveDocument,
    listAudit,
    listArtifacts,
  }
}

export function mountSigningRoutes(ctx, { db, apiRoute, json, docs }) {
  const svc = createSigningService({ db, docs })
  const actorOf = (req, body = {}) => req.headers.get('x-juscite-actor') || body.actorId || body.ownerId || ''
  const wrap = (fn) => async (req) => {
    try {
      return await fn(req)
    } catch (err) {
      const status = Number(err?.docsStatus) || 500
      return json({
        ok: false,
        code: err?.code || 'signing_error',
        reason_code: err?.code || 'signing_error',
        error: err?.message || '签署服务错误',
        ...(err?.currentRevision !== undefined ? { currentRevision: err.currentRevision } : {}),
        ...(err?.expectedRevision !== undefined ? { expectedRevision: err.expectedRevision } : {}),
        ...(err?.missingFields ? { missingFields: err.missingFields } : {}),
        ...(err?.errors ? { errors: err.errors } : {}),
        ...(err?.hint ? { hint: err.hint } : {}),
        ...(err?.ownerId !== undefined ? { ownerId: err.ownerId } : {}),
        ...(err?.requestId ? { requestId: err.requestId } : {}),
        ...(err?.status ? { status: err.status } : {}),
      }, status)
    }
  }
  const readJson = async (req) => {
    try { return await req.json() } catch { return {} }
  }
  const q = (req, name) => new URL(req.url, 'http://localhost').searchParams.get(name) || ''

  apiRoute('/signing/inspect', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(svc.inspectPdfAcroForm(b.pdfPath))
  }))
  apiRoute('/signing/annotations/save', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(svc.saveAnnotations({ ...b, actorId: actorOf(req, b) || 'local' }))
  }))
  apiRoute('/signing/annotations/get', ['GET', 'HEAD'], wrap(async (req) => {
    const data = svc.getAnnotations(q(req, 'documentId'))
    return json({ ok: true, state: data })
  }))
  apiRoute('/signing/fill', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(svc.fillPdfSignatureFields(b))
  }))
  apiRoute('/signing/self-sign', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(svc.selfSign({ ...b, ownerId: actorOf(req, b) || 'local' }))
  }))
  apiRoute('/signing/verify', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(svc.verifyPdfSignature({ pdfPath: b.pdfPath, expectedHash: b.expectedHash }))
  }))
  apiRoute('/signing/link/create', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(svc.createShareLink({ requestId: b.requestId, ownerId: actorOf(req, b), expiresAt: b.expiresAt }))
  }))
  apiRoute('/signing/link/check', ['GET', 'HEAD'], wrap(async (req) => {
    const res = svc.checkShareLink({ token: q(req, 'token'), nowIso: q(req, 'nowIso') })
    return json(res, res.ok ? 200 : 409)
  }))
  apiRoute('/signing/extend', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(svc.extendExpiry({ id: b.id, expiresAt: b.expiresAt, ownerId: actorOf(req, b) }))
  }))
  apiRoute('/signing/revoke', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(svc.revokeLink({ id: b.id, ownerId: actorOf(req, b), reason: b.reason }))
  }))
  apiRoute('/signing/decline', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(svc.declineRequest({ id: b.id, recipientId: b.recipientId, reason: b.reason }))
  }))
  apiRoute('/signing/recreate', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(svc.recreateDocument({ id: b.id, ownerId: actorOf(req, b) }))
  }))
  apiRoute('/signing/rename', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(svc.renameDocument({ id: b.id, title: b.title, ownerId: actorOf(req, b) }))
  }))
  apiRoute('/signing/archive', ['POST'], wrap(async (req) => {
    const b = await readJson(req)
    return json(svc.archiveDocument({ id: b.id, ownerId: actorOf(req, b) }))
  }))
  apiRoute('/signing/audit', ['GET', 'HEAD'], wrap(async (req) => {
    return json({ ok: true, items: svc.listAudit(q(req, 'requestId')) })
  }))
  apiRoute('/signing/artifacts', ['GET', 'HEAD'], wrap(async (req) => {
    return json({ ok: true, items: svc.listArtifacts(q(req, 'requestId')) })
  }))
}
