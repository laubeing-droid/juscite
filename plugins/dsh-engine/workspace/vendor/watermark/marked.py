"""Inspect page streams without editing the original PDF or mutating shared resources."""
import base64
import io
import sys
from pathlib import Path

resources = Path(sys.executable).resolve().parents[2]
if resources.name == 'assets-src':
    resources = resources.parent / 'out' / 'app-dir' / 'resources'
sys.path.insert(0, str(resources / 'watermark' / 'py311-site'))
import pikepdf as pdf
import pypdfium2 as pdfium


def is_watermark_artifact(instruction, properties):
    if str(instruction.operator) != "BDC" or len(instruction.operands) != 2:
        return False
    tag, props = instruction.operands
    if tag != pdf.Name.Artifact:
        return False
    if isinstance(props, pdf.Name):
        props = properties.get(str(props))
    return isinstance(props, pdf.Dictionary) and props.get('/Subtype') == pdf.Name.Watermark


def inspect_page(page, number):
    resources = page.resources
    objects = resources.get('/XObject', {})
    props = resources.get('/Properties', {})
    stream = list(pdf.parse_content_stream(page))
    records, stack, states = [], [], []
    matrix, alpha = pdf.Matrix(), 1
    active = None
    media = page.mediabox
    area = abs(float(media[2]-media[0])*float(media[3]-media[1]))
    for i, op in enumerate(stream):
        operator = str(op.operator)
        if operator == 'q':
            states.append((matrix, alpha))
        elif operator == 'Q' and states:
            matrix, alpha = states.pop()
        elif operator == 'gs':
            state = resources.get('/ExtGState', {}).get(str(op.operands[0]), {})
            alpha = float(state.get('/ca', alpha))
        elif operator == 'cm':
            matrix = pdf.Matrix(*map(float, op.operands)) @ matrix
        if operator in ('BMC', 'BDC'):
            stack.append(i)
            if active is None and is_watermark_artifact(op, props):
                active = i
        elif operator == 'EMC':
            if not stack:
                raise ValueError('unbalanced EMC')
            if stack.pop() == active:
                records.append(dict(kind='artifact', start=active, end=i, xref=page.objgen[0]))
                active = None
        elif operator == 'Do' and active is None:
            name = str(op.operands[0])
            obj = objects.get(name)
            if obj is None or str(obj.get('/Subtype')) not in ('/Image', '/Form'):
                continue
            a,b,c,d,e,f = matrix.shorthand
            row = dict(kind='form', start=i, end=i, name=name, xref=obj.objgen[0],
                       transform=list(matrix.shorthand), opacity=alpha)
            if obj.get('/Subtype') == pdf.Name.Image:
                scan = abs(a*d-b*c) >= area * .55
                row.update(kind='scan' if scan else 'image', width=int(obj.Width), height=int(obj.Height),
                           masked=('/SMask' in obj or '/Mask' in obj))
            records.append(row)
    if stack:
        raise ValueError('unbalanced marked content')
    for r in records:
        r.update(page=number, id=f"{number}:{r['start']}:{r['xref']}")
    return stream, records


def clean_scan(obj, row, selection):
    import numpy as np
    from color_mask import watermark_mask, ink_mask
    from multiply import extract_template, invert_multiply
    from PIL import Image
    if (row['masked'] or obj.get('/ColorSpace') != pdf.Name.DeviceRGB or
            obj.get('/BitsPerComponent') != 8 or '/Decode' in obj or
            row['width']*row['height'] > 16000000):
        return None
    box = selection.get('roi')
    if not isinstance(box,list) or len(box)!=4 or not all(type(n) is int for n in box):
        return None
    x,y,w,h = box
    if min(x,y)<0 or min(w,h)<1 or x+w>row['width'] or y+h>row['height'] or w*h>4000000:
        return None
    image = np.array(pdf.PdfImage(obj).as_pil_image().convert('RGB'))
    crop = image[y:y+h, x:x+w]
    bgr = np.ascontiguousarray(crop[:,:,::-1])
    protected = ink_mask(bgr) | (crop.min(axis=2)<145)
    method = selection.get('method')
    if method == 'color':
        mask = watermark_mask(bgr) & ~protected & (np.ptp(crop,axis=2)>=8)
        crop[mask] = 255
    elif method == 'multiply' and selection.get('confirmedTemplate') is True:
        blob = base64.b64decode(selection['template'],validate=True)
        with Image.open(io.BytesIO(blob)) as sample:
            if sample.size != (w,h) or sample.format!='PNG':
                return None
            template = extract_template(np.array(sample.convert('RGB'))[None])
        mask = (~protected & (template.min(axis=2)>=145) & (template.min(axis=2)<250)
                & (np.abs(crop.astype(float)-template).max(axis=2)<=12))
        crop[:] = invert_multiply(crop,template,mask)
    else:
        return None
    if not mask.any():
        return None
    row.update(method=method,roi=box,pixels=int(mask.sum()),protected=int(protected.sum()))
    return image.tobytes()


def render(source, page):
    with pdfium.PdfDocument(source) as doc:
        view = doc[page-1]
        bitmap = view.render(scale=min(2,900/max(view.get_size())))
        out = io.BytesIO()
        bitmap.to_pil().convert('RGB').save(out, 'JPEG', quality=88)
        return base64.b64encode(out.getvalue()).decode('ascii')


def process(request):
    source = request['source']
    try:
        document = pdf.Pdf.open(source)
    except pdf.PasswordError:
        return dict(ok=False,code='material_locked')
    with document:
        if document.is_encrypted:
            return dict(ok=False,code='material_locked')
        number = request.get('page',1)
        if type(number) is not int or not 1<=number<=len(document.pages):
            return dict(ok=False,code='material_page_invalid')
        records, affected = [], {}
        try:
            for n, page in enumerate(document.pages,1):
                _, rows = inspect_page(page,n)
                records.extend(rows)
                for row in rows:
                    affected.setdefault(row['xref'],set()).add(n)
        except (ValueError, pdf.PdfError):
            return dict(ok=False,code='material_stream_invalid')
        for row in records:
            row['pages'] = sorted(affected[row['xref']])
        result = dict(ok=True,pages=len(document.pages),page=number)
        if request['action']=='probe':
            return dict(result,candidates=records,original=render(source,number))
        selected = {item['id']:item for item in request['selection']}
        if not selected or len(selected)!=len(request['selection']) or not selected.keys()<={r['id'] for r in records}:
            return dict(ok=False,code='material_selection_invalid')
        processed, unsupported = [], []
        for n in sorted({r['page'] for r in records if r['id'] in selected}):
            page = document.pages[n-1]
            stream, rows = inspect_page(page,n)
            remove = set()
            for row in rows:
                if row['id'] not in selected:
                    continue
                row['pages'] = sorted(affected[row['xref']])
                if row['kind']=='scan':
                    resources = pdf.Dictionary(page.resources)
                    objects = pdf.Dictionary(resources.XObject)
                    pixels = clean_scan(objects[row['name']],row,selected[row['id']])
                    if pixels is None:
                        unsupported.append(row)
                        continue
                    image = document.make_stream(pixels)
                    image.Type, image.Subtype = pdf.Name.XObject, pdf.Name.Image
                    image.Width, image.Height = row['width'], row['height']
                    image.ColorSpace, image.BitsPerComponent = pdf.Name.DeviceRGB, 8
                    key = pdf.Name.random(prefix='Clean')
                    objects[key] = image
                    resources.XObject = objects
                    page.Resources = resources
                    stream[row['start']] = pdf.ContentStreamInstruction([key],pdf.Operator('Do'))
                else:
                    remove.update(range(row['start'],row['end']+1))
                processed.append(row)
            if any(r['page']==n for r in processed):
                page.Contents = document.make_stream(pdf.unparse_content_stream(
                    [op for i,op in enumerate(stream) if i not in remove]))
        result.update(processed=processed,unsupported=unsupported,
                      kept=[r for r in records if r['id'] not in selected])
        if not processed:
            return dict(result,status='UNSUPPORTED')
        out = io.BytesIO()
        document.save(out)
        data = out.getvalue()
        result.update(status='PARTIAL' if unsupported else 'PROCESSED',preview=render(data,number))
        if request['action']=='strip':
            with open(request['destination'],'xb') as f:
                f.write(data)
        return result
