"""Auxiliary subcommands for lcc_bridge: restore, batch-one, and PDF visual render/burn."""
import base64
import glob
import hashlib
import html
import io
import json
import math
import os
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path


def write_report_md(report, path):
    items = report.get('items', [])
    with open(path, 'w', encoding='utf-8') as handle:
        handle.write(
            '# 识别报告\n\n| 类型 | 处数 |\n|---|---|\n'
            + ''.join('| %s | %d |\n' % (it.get('label', it.get('type')), len(it.get('occurrences', []))) for it in items)
        )


def cmd_text_restore(a):
    import contract_redactor as R
    import contract_sensitive_detector as D
    mapping = a.mapping or next(iter(sorted(glob.glob(os.path.join(a.work, 'sanitized*.mapping.json')))), None)
    sequences = R.load_mapping_sequences(mapping) if mapping else {}
    with open(a.in_, encoding='utf-8') as handle:
        text = handle.read()
    used, count, leftover = {}, [0], []

    def substitute(match):
        name, sequence = match.group(0), sequences.get(match.group(0))
        index = used.get(name, 0)
        if sequence and index < len(sequence):
            used[name] = index + 1
            count[0] += 1
            return sequence[index]
        leftover.append(name)
        return name

    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, 'w', encoding='utf-8') as handle:
        handle.write(D.PLACEHOLDER_RE.sub(substitute, text))
    receipt = {'schemaVersion': 'restore-receipt-v0', 'restored': count[0], 'leftover': sorted(set(leftover))}
    sys.stderr.write(json.dumps(receipt, ensure_ascii=False) + '\n')
    sys.exit(0)


def _verify_restore_groups(items, originals, targets, placeholder_re, reject):
    pending = iter(sorted(items, key=lambda item: item['start']))
    item = next(pending, None)
    offset, groups = 0, {}
    for index, ((source_part, text), (target_part, target)) in enumerate(zip(originals, targets)):
        if source_part != target_part:
            reject('restore_sequence_missing_or_position_mismatch')
        cursor, shift, expected, replacements = 0, 0, [], []
        while item is not None and item['start'] < offset + len(text):
            start, end = item['start'] - offset, item.get('end')
            literal, placeholder = item.get('original'), item.get('placeholder')
            if type(end) is not int or not cursor <= start < end - offset <= len(text) or type(item.get('block_index')) is not int or item['block_index'] != index:
                reject('restore_mapping_position_invalid')
            end -= offset
            if literal != text[start:end] or not isinstance(placeholder, str) or not placeholder_re.fullmatch(placeholder):
                reject('restore_mapping_literal_invalid')
            expected.extend((text[cursor:start], placeholder))
            target_start = start + shift
            replacements.append((target_start, target_start + len(placeholder), literal, placeholder))
            shift += len(placeholder) - (end - start)
            cursor = end
            item = next(pending, None)
        expected.append(text[cursor:])
        if ''.join(expected) != target:
            reject('restore_sequence_missing_or_position_mismatch')
        if replacements:
            groups[index] = replacements
        offset += len(text) + 1
    if item is not None:
        reject('restore_mapping_position_invalid')
    return groups


def cmd_doc_restore(a):
    from lxml import etree
    from contract_redactor import DocxRestorer
    from contract_sensitive_detector import PLACEHOLDER_RE
    from docx_text import DocxText, paragraph_map

    def reject(code):
        sys.stderr.write(code + '\n')
        sys.exit(4)

    try:
        with open(a.mapping, encoding='utf-8') as handle:
            payload = json.load(handle)
        if not isinstance(payload, dict) or payload.get('schema') != 'contract-mapping/v1' or type(payload.get('version')) is not int or payload['version'] != 1:
            reject('restore_mapping_version_invalid')
        if os.path.realpath(a.out) in {os.path.realpath(p) for p in (a.source, a.in_, a.mapping)}:
            reject('restore_output_conflicts_with_input')
        with open(a.source, 'rb') as original:
            source = payload.get('source')
            if not isinstance(source, dict) or hashlib.file_digest(original, 'sha256').hexdigest() != source.get('sha256'):
                reject('restore_source_sha_mismatch')
            original.seek(0)
            source_doc = DocxText(original)
        target_doc = DocxText(a.in_)
        originals = [(part, paragraph_map(p)[0].rstrip('\n')) for part, p in source_doc.entries]
        targets = [(part, paragraph_map(p)[0].rstrip('\n')) for part, p in target_doc.entries]
        if len(originals) != len(targets):
            reject('restore_sequence_missing_or_position_mismatch')
        items = payload.get('items')
        if not isinstance(items, list) or any(not isinstance(it, dict) or type(it.get('start')) is not int for it in items):
            reject('restore_mapping_items_invalid')
        groups = _verify_restore_groups(items, originals, targets, PLACEHOLDER_RE, reject)
        with tempfile.TemporaryDirectory(dir=Path(a.out).absolute().parent) as temp:
            output = Path(temp) / 'restored.docx'
            result = DocxRestorer(a.in_, {}).restore(output, verified=(target_doc, groups))
            os.replace(output, a.out)
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile, etree.XMLSyntaxError):
        reject('restore_document_or_mapping_invalid')
    sys.stderr.write(json.dumps({'schemaVersion': 'restore-receipt-v0', 'restored': result['applied'], 'leftover': []}) + '\n')
    sys.exit(0)


def _is_located_hit(hit):
    box = hit.get('bbox')
    return bool(
        hit.get('page') and box and len(box) == 4
        and all(map(math.isfinite, box)) and box[0] < box[2] and box[1] < box[3]
    )


def _emit_pdf_preview(report, doc, out_dir, stem, emit):
    missing = sum(1 for it in report['items'] for hit in it['occurrences'] if not _is_located_hit(hit))
    report['preview'] = {
        'exportAllowed': False, 'missingBoxes': missing, 'needsOcr': any('OCR' in w for w in doc.warnings),
        'coordinateSystem': 'pdf_points_top_left', 'pageBase': 1,
    }
    destination = os.path.join(out_dir, stem + '.report.json')
    with open(destination, 'w', encoding='utf-8', opener=lambda p, flags: os.open(p, flags, 0o600)) as handle:
        json.dump(report, handle, ensure_ascii=False, allow_nan=False, indent=1)
    emit({'ok': True, 'preview': report['preview']})


def _write_batch_artifacts(D, out_dir, stem, source, doc, report, candidates):
    items = report['items']
    full_raw = '\n'.join(block.text.rstrip('\n') for block in doc.blocks)
    for suffix, build in (('.annotated.txt', D.build_annotated_text), ('.masked.txt', D.build_masked_text)):
        with open(os.path.join(out_dir, stem + suffix), 'w', encoding='utf-8') as handle:
            handle.write(build(doc, candidates, full_raw))
    selection = {
        'schema': 'juscite-selection/v1', 'source': os.path.basename(source), 'status': 'pending-human-review',
        'sourceSha256': report['source']['sha256'],
        'items': [
            {'type': it['type'], 'label': it['label'], 'offset': occ['offset'], 'text': occ.get('text', '')}
            for it in items for occ in it['occurrences']
        ],
    }
    for name, value in (('.report.json', report), ('.selection.json', selection)):
        with open(os.path.join(out_dir, stem + name), 'w', encoding='utf-8') as handle:
            json.dump(value, handle, ensure_ascii=False, indent=1)
    write_report_md(report, os.path.join(out_dir, stem + '.report.md'))
    with open(os.path.join(out_dir, stem + '.report.csv'), 'w', encoding='utf-8-sig', newline='') as handle:
        handle.write(
            'type,label,start,end\n'
            + ''.join('%s,%s,%d,%d\n' % (it['type'], it['label'], occ['offset'][0], occ['offset'][1]) for it in items for occ in it['occurrences'])
        )
    html_body = (
        '<!doctype html><meta charset="utf-8"><title>' + html.escape(stem)
        + '</title><table border="1"><tr><th>类型</th><th>处数</th></tr>'
        + ''.join('<tr><td>%s</td><td>%d</td></tr>' % (it['label'], len(it['occurrences'])) for it in items)
        + '</table>'
    )
    with open(os.path.join(out_dir, stem + '.report.html'), 'w', encoding='utf-8') as handle:
        handle.write(html_body)


def run_batch_one(stdin_json, emit, forced_types, rules_path_for, scan):
    import contract_redactor as R
    import contract_sensitive_detector as D
    job = stdin_json()
    source, out_dir = job['input'], job['outDir']
    try:
        os.makedirs(out_dir, exist_ok=True)
        stem, ext = os.path.splitext(os.path.basename(source))
        forced = forced_types(job.get('rules'))
        rules_md = rules_path_for(job.get('rules'), out_dir, forced)
        preview = ext.lower() == '.pdf'
        _settings, doc, report, candidates = scan(source, rules_md, job.get('whitelist') or [], forced, preview_pdf=preview)
        if preview:
            _emit_pdf_preview(report, doc, out_dir, stem, emit)
        output = os.path.join(out_dir, stem + '_脱敏' + (ext.lower() or '.txt'))
        detected_types = sorted({it['type'] for it in report['items']})
        if detected_types:
            result = R.redact_file(
                source=source, out_path=output, types=detected_types, rules_path=rules_md,
                min_confidence=0.5, min_severity='low', allowlist=set(job.get('whitelist') or []),
                restore_mode=True, export_mode='external', write_log=False,
            )
            shutil.copyfile(result['mapping'], os.path.join(out_dir, stem + '.mapping.json'))
        else:
            if ext.lower() == '.docx':
                from docx_text import DocxText
                document = DocxText(source)
                document.sanitize_external()
                document.save(output)
            else:
                shutil.copyfile(source, output)
            D.write_mapping(report, os.path.join(out_dir, stem + '.mapping.json'))
        _write_batch_artifacts(D, out_dir, stem, source, doc, report, candidates)
        emit({'ok': True, 'output': output})
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile):
        emit({'ok': False, 'error': 'privacy_batch_item_failed'}, 4)


def run_pdf_render(stdin_json, emit):
    import pypdfium2 as pdfium
    job = stdin_json()
    pdf = pdfium.PdfDocument(io.BytesIO(base64.b64decode(job['pdfBase64'])))
    image = pdf[int(job['page'])].render(scale=float(job.get('scale') or 2)).to_pil()
    buf = io.BytesIO()
    image.save(buf, format='PNG')
    emit({
        'page': int(job['page']), 'width': image.width, 'height': image.height,
        'pngBase64': base64.b64encode(buf.getvalue()).decode('ascii'),
    })


def run_pdf_burn(stdin_json, emit):
    import pypdfium2 as pdfium
    from PIL import ImageDraw
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas
    job = stdin_json()
    pdf = pdfium.PdfDocument(io.BytesIO(base64.b64decode(job['pdfBase64'])))
    scale, out = float(job.get('scale') or 2), io.BytesIO()
    sheet = canvas.Canvas(out)
    for number in range(len(pdf)):
        page = pdf[number]
        width, height = page.get_size()
        image = page.render(scale=scale).to_pil().convert('RGB')
        draw = ImageDraw.Draw(image)
        for box in job.get('boxes', []):
            if int(box['page']) == number:
                left, top = box['x'] * scale, (height - box['y'] - box['h']) * scale
                draw.rectangle([left, top, left + box['w'] * scale, top + box['h'] * scale], fill=(0, 0, 0))
        buf = io.BytesIO()
        image.save(buf, format='JPEG', quality=95)
        buf.seek(0)
        sheet.setPageSize((width, height))
        sheet.drawImage(ImageReader(buf), 0, 0, width, height)
        sheet.showPage()
    sheet.save()
    emit({'pdfBase64': base64.b64encode(out.getvalue()).decode('ascii'), 'pages': len(pdf)})
