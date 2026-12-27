/** 递归检查 PDF AcroForm（参照 docassemble parse.py / pdftk.py 字段遍历语义）。 */
export const PY_INSPECT_ACROFORM = `
import json, sys
from pypdf import PdfReader

path = sys.argv[1]
reader = PdfReader(path)
if reader.is_encrypted:
    print(json.dumps({'ok': True, 'encrypted': True, 'pageCount': 0, 'pages': [], 'sigFields': [], 'textFields': [], 'formValues': {}}))
    raise SystemExit(0)

pages, page_obj_to_num = [], {}
for idx, p in enumerate(reader.pages):
    mb = [float(v) for v in p.mediabox]
    cb = [float(v) for v in (p.cropbox if p.cropbox is not None else p.mediabox)]
    rot = int(p.get('/Rotate') or 0) % 360
    pages.append({'pageNumber': idx + 1, 'mediaBox': mb, 'cropBox': cb, 'rotation': rot})
    if getattr(p, 'indirect_reference', None) is not None:
        page_obj_to_num[p.indirect_reference.idnum] = idx + 1

sig_fields, text_fields, form_values = [], [], {}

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
        p_ref = obj.get('/P')
        page_num = page_obj_to_num.get(getattr(p_ref, 'idnum', None), 1)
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
            entry = {'name': full_name, 'type': ft or '', 'pageNumber': page_num, 'rect': rect, 'required': bool(ff & 2), 'signed': '/V' in obj and obj['/V'] is not None, 'value': form_values.get(full_name)}
            if ft == '/Sig':
                sig_fields.append(entry)
            elif ft in ('/Tx', '/Btn', '/Ch') or full_name:
                text_fields.append(entry)

root = reader.trailer.get('/Root')
if root is not None and root.get_object().get('/AcroForm') is not None:
    walk_fields(root.get_object()['/AcroForm'].get_object().get('/Fields'))

annots = []
for idx, p in enumerate(reader.pages):
    for a in (p.get('/Annots') or []):
        ao = a.get_object()
        sub = str(ao.get('/Subtype') or '')
        if sub and sub != '/Widget':
            annots.append({'pageNumber': idx + 1, 'subtype': sub, 'contents': str(ao.get('/Contents') or ''), 'rect': [float(v) for v in ao['/Rect']] if '/Rect' in ao else None})

print(json.dumps({'ok': True, 'encrypted': False, 'pageCount': len(pages), 'pages': pages, 'sigFields': sig_fields, 'textFields': text_fields, 'formValues': form_values, 'annotations': annots}))
`

/** 写入真实 PDF 批注/表单值（保留 0 与 false；支持旋转页与 CropBox；加密 PDF 失败关闭）。 */
export const PY_SAVE_ANNOTATIONS = `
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
    x, y, w, h = float(ann.get('x', 50)), float(ann.get('y', 50)), float(ann.get('width', 120)), float(ann.get('height', 24))
    pw, ph = crop.width, crop.height
    x0, y0, x1, y1 = x, y, x + w, y + h
    if rot == 90:
        rect = pymupdf.Rect(y0, pw - x1, y1, pw - x0)
    elif rot == 180:
        rect = pymupdf.Rect(pw - x1, ph - y1, pw - x0, ph - y0)
    elif rot == 270:
        rect = pymupdf.Rect(ph - y1, x0, ph - y0, x1)
    else:
        rect = pymupdf.Rect(x0, y0, x1, y1)
    kind = str(ann.get('type') or 'highlight').lower()
    text = str(ann.get('text') or '')
    if kind == 'highlight':
        a = page.add_highlight_annot(rect)
        if text:
            a.set_info(content=text)
        a.update()
    elif kind in ('note', 'text'):
        a = page.add_text_annot(rect.tl, text or '批注')
        a.update()
    else:
        a = page.add_rect_annot(rect)
        if text:
            a.set_info(content=text)
        a.update()
    applied_annotations.append({'id': ann.get('id') or '', 'type': kind, 'pageNumber': page_num, 'rotation': rot, 'cropBox': [crop.x0, crop.y0, crop.x1, crop.y1], 'rect': [rect.x0, rect.y0, rect.x1, rect.y1], 'text': text})

form_values = payload.get('formValues') or {}
existing_widgets = {wg.field_name: (p_idx, wg) for p_idx in range(len(doc)) for wg in (doc[p_idx].widgets() or [])}
stored_form_values, y_cursor = {}, 260
for fname, fval in form_values.items():
    if isinstance(fval, bool):
        stored_val, pdf_val = fval, fval
    elif fval == 0:
        stored_val, pdf_val = 0, '0'
    else:
        stored_val, pdf_val = fval, (str(fval) if fval is not None else '')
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

print(json.dumps({'ok': True, 'pageCount': page_count, 'annotCount': annot_count, 'appliedAnnotations': applied_annotations, 'storedFormValues': stored_form_values, 'readBackForms': read_back_forms}))
`
