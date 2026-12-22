"""内置脱敏引擎的 Python 桥：只调用 lcc/ 目录里 LegalTech CC 原件的函数，不改原件。
约定：参数走 argv，复杂输入走 stdin（JSON），结果走 stdout（一行 JSON），回执与人读信息走 stderr；退出码 0＝成功。
子命令：doctor / check-pattern / serve / text-restore / doc-restore / batch-one / pdf-render / pdf-burn
改了什么：本产品新写；主审改口 2026-12-09 三处缺陷修正——cmd_batch_one 对检出类型全量脱敏（补 types 实参，零检出不调 redact_file）、cmd_text_restore substitute 按 used.get 取序（修首个占位符 KeyError）。
"""
import argparse, base64, glob, io, json, os, re, shutil, sys, threading, time, urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
LCC = os.path.join(HERE, 'lcc')
sys.path.insert(0, LCC)
sys.stdout.reconfigure(encoding='utf-8')
sys.stderr.reconfigure(encoding='utf-8')
STOCK_RULES = os.path.join(LCC, '脱敏规则清单.md')


def emit(obj, code=0):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + '\n')
    sys.stdout.flush()
    sys.exit(code)


def stdin_json():
    raw = sys.stdin.read()
    return json.loads(raw) if raw.strip() else {}


def _builtin_types():
    import contract_sensitive_detector as D
    return set(D.TYPE_META)


def _forced_types(store):
    if not store or not os.path.exists(store):
        return set()
    with open(store, encoding='utf-8') as handle:
        doc = json.load(handle)
    builtin = _builtin_types()
    return {rule['entityType'] for rule in doc.get('rules', [])
            if rule.get('enabled', True) and rule.get('entityType') in builtin}


def rules_path_for(store, work, forced=()):
    """产品规则库 JSON → LCC 规则 Markdown（内置规则全文在前，产品自定义规则与黑名单值加在规则表末尾）。没有自定义规则时返回 None（用内置默认）。"""
    doc = {}
    if store and os.path.exists(store):
        with open(store, encoding='utf-8') as handle:
            doc = json.load(handle)
    builtin = _builtin_types()
    rules = [rule for rule in doc.get('rules', [])
             if rule.get('enabled', True) and rule.get('pattern') and rule.get('entityType') not in builtin]
    blacklist = [value for value in doc.get('blacklist', []) if isinstance(value, str) and value]
    if not rules and not blacklist and not forced:
        return None
    with open(STOCK_RULES, encoding='utf-8') as handle:
        lines = handle.read().rstrip('\n').split('\n')
    if forced:
        for index, line in enumerate(lines):
            if not line.startswith('|'):
                continue
            cells = line.split('|')
            if len(cells) == 11 and cells[2].strip() in forced and cells[8].strip() == '否':
                cells[8] = cells[8].replace('否', '是')
                lines[index] = '|'.join(cells)
    rows = ['| %d | juscite_r%d | 自定义 | 中 | 自定义规则：%s | 固定替换 | replacement=[已脱敏] | 是 | %s |' % (n + 1, n, str(rule.get('label') or rule['id']).replace('|', '／'), str(rule['pattern']).replace('|', '\\|')) for n, rule in enumerate(rules)]
    rows += ['| %d | juscite_blacklist_%d | 自定义 | 高 | 黑名单值 | 固定替换 | replacement=[已脱敏] | 是 | %s |' % (n + len(rules) + 1, n, re.escape(value)) for n, value in enumerate(blacklist)]
    os.makedirs(work, exist_ok=True)
    out = os.path.join(work, 'effective-rules.md')
    with open(out, 'w', encoding='utf-8') as handle:
        handle.write('\n'.join(lines + rows) + '\n')
    return out


def scan(path, rules_md, whitelist, forced=(), *, preview_pdf=False):
    """识别一份文件，返回设置、文档、报告与用于产物的同次识别候选。调用次序与 contract_app_server._run_detector 相同。"""
    import contract_sensitive_detector as D
    with D.RULES_LOCK:
        settings = D.load_settings(rules_md, min_confidence=0.5, min_severity='low')
        settings.allowlist.update(whitelist or [])
        settings.force_enabled.update(forced)
        doc = D.load_document(path, include_headers=True)
        if not doc.blocks and not (preview_pdf and doc.file_type == 'pdf'):
            raise RuntimeError('没有可提取文字，请先检查文件或进行OCR')
        candidates = D.DetectorEngine(settings).scan_document(doc)
        report = D.build_report(doc, candidates, settings)
    return settings, doc, report, candidates


def write_report_md(report, path):
    items = report.get('items', [])
    with open(path, 'w', encoding='utf-8') as handle:
        handle.write('# 识别报告\n\n| 类型 | 处数 |\n|---|---|\n' + ''.join('| %s | %d |\n' % (item.get('label', item.get('type')), len(item.get('occurrences', []))) for item in items))


def cmd_doctor(_):
    import platform
    missing, ok = [], True
    for mod in ('docx', 'lxml', 'reportlab', 'pypdfium2', 'PIL'):
        try:
            __import__(mod)
        except Exception:
            missing.append(mod); ok = False
    for mod in ('pdfplumber', 'pypdf'):
        try:
            __import__(mod)
        except Exception:
            missing.append(mod)
    try:
        import contract_sensitive_detector, contract_redactor, contract_app_server, contract_app_ui, docx_text, native_files  # noqa: F401
    except Exception as exc:
        emit({'ok': False, 'python': {'ok': True, 'version': platform.python_version()}, 'missing': missing, 'error': str(exc)[:300]}, 1)
    emit({'ok': ok, 'python': {'ok': True, 'version': platform.python_version()}, 'missing': missing}, 0 if ok else 1)


def cmd_check_pattern(_):
    doc = stdin_json()
    bad = []
    for rule in doc.get('rules', []):
        try:
            re.compile(rule.get('pattern') or '')
        except re.error:
            bad.append(rule.get('id'))
    emit({'ok': not bad, 'bad': bad}, 0 if not bad else 3)


def cmd_serve(a):
    import contract_app_server as S
    import contract_sensitive_detector as D
    D.enforce_loopback_only()
    os.makedirs(a.work, exist_ok=True)
    state = S.AppState(a.work)
    forced = _forced_types(a.rules)
    rules_md = rules_path_for(a.rules, a.work, forced)
    settings, doc, report, _candidates = scan(a.in_, rules_md, a.whitelist, forced)
    sid = 'm' + re.sub(r'[^A-Za-z0-9_-]', '', a.matter)[:60]
    safe = S._safe_filename(os.path.basename(a.in_))
    mapping_path = os.path.join(a.work, safe + '.mapping.json')
    D.write_mapping(report, mapping_path)
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    write_report_md(report, a.out + '.report.md')
    redacted_scan = {}
    looks_redacted = S._looks_like_redacted(a.in_, redacted_scan)
    if redacted_scan.get('scanned'):
        sys.stderr.write('redacted-hint: ' + json.dumps({'hint': looks_redacted, **redacted_scan}, ensure_ascii=False) + '\n')
        sys.stderr.flush()
    if a.auto_when_empty and not report['items']:
        shutil.copyfile(a.in_, a.out)
        with open(a.out + '.mapping.json', 'w', encoding='utf-8') as handle:
            handle.write('{}')
        sys.stdout.write('review panel: none\n'); sys.stdout.flush()
        sys.exit(0)
    full_raw = '\n'.join(block.text.rstrip('\n') for block in doc.blocks)
    state.new_session(sid, {'sid': sid, 'filename': safe, 'input_path': a.in_, 'original_path': a.in_, 'mode': 'redact', 'report': report, 'doc': doc,
                            'full_raw': full_raw, 'review_payload': S._build_review_payload(report, doc.blocks), 'mapping_path': mapping_path,
                            'sibling_mapping': mapping_path, 'looks_redacted': looks_redacted,
                            'counts': {'types': len(report['items']), 'occurrences': report['summary']['occurrences']}, 'outputs': {}})
    entries = [{'type': item['type'], 'offset': list(occurrence['offset']), 'text': occurrence.get('text', '')} for item in report['items'] for occurrence in item['occurrences']]
    kept, done, applied = set(), threading.Event(), {}

    def review_state():
        return {'schemaVersion': 'review-state-v0', 'matterId': a.matter, 'text': full_raw, 'eventCount': len(kept),
                'spans': [{'index': n, 'type': entry['type'], 'offset': entry['offset'], 'text': entry['text'], 'keep': n in kept,
                           'start': entry['offset'][0], 'end': entry['offset'][1], 'surface': entry['text'],
                           'status': 'active', 'action': 'keep' if n in kept else 'redact'} for n, entry in enumerate(entries)]}

    original = S.redact_file

    def hooked(*args, **kwargs):
        selection = dict(kwargs.get('selection') or {})
        if kept:
            drop = {(entries[n]['type'], tuple(entries[n]['offset'])) for n in kept}
            base = selection.get('items') if isinstance(selection.get('items'), list) else [{'type': entry['type'], 'offset': entry['offset']} for entry in entries]
            selection['items'] = [want for want in base if (want.get('type'), tuple(want.get('offset') or ())) not in drop]
        kwargs['selection'] = selection
        kwargs['rules_path'] = rules_md
        kwargs['allowlist'] = settings.allowlist | set(kwargs.get('allowlist') or [])
        result = original(*args, **kwargs)
        applied['result'] = result
        done.set()
        return result
    S.redact_file = hooked
    Base = S._make_handler(state)

    class Handler(Base):
        def _send_json(self, obj, code=200):
            if isinstance(obj, dict):
                obj = {key: value for key, value in obj.items() if key not in {'mapping', 'mapping_name', 'mapping_url', 'log_url'}}
            super()._send_json(obj, code)

        def do_GET(self):
            path = urllib.parse.urlparse(self.path).path
            if path == '/api/state':
                if not self._valid_request():
                    return
                return self._send_json(review_state())
            match = re.fullmatch(r'/m/([A-Za-z0-9_-]+)', path)
            if match:
                if not self._valid_request():
                    return
                info = state.get(match.group(1))
                if not info:
                    return self._send_html(S.build_expired_page())
                return self._send_html(S.build_workspace_body(match.group(1), info))
            output = state.get(sid)['outputs'].get('document')
            if path in ('/favicon.svg', '/favicon.ico') or output and path == '/download/' + sid + '/' + urllib.parse.quote(os.path.basename(output)):
                return super().do_GET()
            return self._send_json({'ok': False, 'error': 'review_route_unavailable'}, 404)

        def do_POST(self):
            path = urllib.parse.urlparse(self.path).path
            if path == '/api/shutdown' and self.headers.get('x-lca-review') == '1' and self._valid_request():
                self._send_json({'ok': True})
                done.set()
                return
            if path == '/api/decision':
                if not self._valid_request():
                    return
                try:
                    body = json.loads(self.rfile.read(int(self.headers.get('Content-Length') or 0)).decode('utf-8') or '{}')
                except Exception:
                    return self._send_json({'ok': False, 'error': 'invalid json'}, 400)
                index = body.get('index')
                if body.get('op') != 'annotate' or body.get('action') != 'keep' or not isinstance(index, int) or not 0 <= index < len(entries):
                    return self._send_json({'ok': False, 'error': 'decision_invalid'}, 400)
                kept.add(index)
                return self._send_json(review_state())
            if path == '/api/apply/' + sid:
                return super().do_POST()
            return self._send_json({'ok': False, 'error': 'review_route_unavailable'}, 404)

    server = S.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    sys.stdout.write('review panel: http://127.0.0.1:%d/m/%s\n' % (server.server_address[1], sid))
    sys.stdout.flush()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    done.wait(a.timeout)
    time.sleep(3.0)  # 让“应用脱敏”的响应和面板随后的下载请求先走完
    server.shutdown()
    server.server_close()
    result = applied.get('result')
    if not result or not result.get('output'):
        sys.exit(3)
    if getattr(a, 'rebuild_text', False):
        rebuilt = D.load_document(result['output'], include_headers=True)
        with open(a.out, 'w', encoding='utf-8') as handle:
            handle.write('\n'.join(block.text.rstrip('\n') for block in rebuilt.blocks))
        sys.stderr.write('rebuild-text-receipt: ' + json.dumps({'mode': 'rebuilt-text', 'label': '重建产物', 'blocks': len(rebuilt.blocks)}, ensure_ascii=False) + '\n')
        sys.stderr.flush()
    else:
        shutil.copyfile(result['output'], a.out)
    if result.get('mapping'):
        shutil.copyfile(result['mapping'], a.out + '.mapping.json')
    sys.exit(0)


def cmd_text_restore(a):
    import contract_redactor as R
    import contract_sensitive_detector as D
    mapping = a.mapping
    if not mapping:
        found = sorted(glob.glob(os.path.join(a.work, 'sanitized*.mapping.json')))
        mapping = found[0] if found else None
    sequences = R.load_mapping_sequences(mapping) if mapping else {}
    with open(a.in_, encoding='utf-8') as handle:
        text = handle.read()
    used, count, leftover = {}, [0], []

    def substitute(match):
        name, sequence = match.group(0), sequences.get(match.group(0))
        index = used.get(name, 0)
        if sequence and index < len(sequence):
            value = sequence[index]
            used[name] = index + 1
            count[0] += 1
            return value
        leftover.append(name)
        return name
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, 'w', encoding='utf-8') as handle:
        handle.write(D.PLACEHOLDER_RE.sub(substitute, text))
    sys.stderr.write(json.dumps({'schemaVersion': 'restore-receipt-v0', 'restored': count[0], 'leftover': sorted(set(leftover))}, ensure_ascii=False) + '\n')
    sys.exit(0)


def cmd_doc_restore(a):
    import hashlib, tempfile, zipfile
    from pathlib import Path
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
        if os.path.realpath(a.out) in {os.path.realpath(path) for path in (a.source, a.in_, a.mapping)}:
            reject('restore_output_conflicts_with_input')
        with open(a.source, 'rb') as original:
            source = payload.get('source')
            if not isinstance(source, dict) or hashlib.file_digest(original, 'sha256').hexdigest() != source.get('sha256'):
                reject('restore_source_sha_mismatch')
            original.seek(0)
            source_doc = DocxText(original)
        target_doc = DocxText(a.in_)
        originals = [(part, paragraph_map(paragraph)[0].rstrip('\n')) for part, paragraph in source_doc.entries]
        targets = [(part, paragraph_map(paragraph)[0].rstrip('\n')) for part, paragraph in target_doc.entries]
        if len(originals) != len(targets):
            reject('restore_sequence_missing_or_position_mismatch')
        items = payload.get('items')
        if not isinstance(items, list) or any(not isinstance(item, dict) or type(item.get('start')) is not int for item in items):
            reject('restore_mapping_items_invalid')
        pending = iter(sorted(items, key=lambda item: item['start']))
        item = next(pending, None)
        offset, groups = 0, {}
        for index, ((source_part, text), (target_part, target)) in enumerate(zip(originals, targets)):
            if source_part != target_part:
                reject('restore_sequence_missing_or_position_mismatch')
            cursor, shift, expected, replacements = 0, 0, [], []
            while item is not None and item['start'] < offset + len(text):
                start = item['start'] - offset
                end = item.get('end')
                literal, placeholder = item.get('original'), item.get('placeholder')
                if type(end) is not int or not cursor <= start < end - offset <= len(text) or type(item.get('block_index')) is not int or item['block_index'] != index:
                    reject('restore_mapping_position_invalid')
                end -= offset
                if literal != text[start:end] or not isinstance(placeholder, str) or not PLACEHOLDER_RE.fullmatch(placeholder):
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
        with tempfile.TemporaryDirectory(dir=Path(a.out).absolute().parent) as temp:
            output = Path(temp) / 'restored.docx'
            result = DocxRestorer(a.in_, {}).restore(output, verified=(target_doc, groups))
            os.replace(output, a.out)
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile, etree.XMLSyntaxError):
        reject('restore_document_or_mapping_invalid')
    sys.stderr.write(json.dumps({'schemaVersion': 'restore-receipt-v0', 'restored': result['applied'], 'leftover': []}) + '\n')
    sys.exit(0)


def cmd_batch_one(_):
    import html, zipfile
    import contract_redactor as R
    import contract_sensitive_detector as D
    job = stdin_json()
    source, out_dir = job['input'], job['outDir']
    try:
        os.makedirs(out_dir, exist_ok=True)
        stem, ext = os.path.splitext(os.path.basename(source))
        forced = _forced_types(job.get('rules'))
        rules_md = rules_path_for(job.get('rules'), out_dir, forced)
        preview = ext.lower() == '.pdf'
        _settings, doc, report, candidates = scan(source, rules_md, job.get('whitelist') or [], forced, preview_pdf=preview)
        if preview:
            # PDF 批量只作本地候选预览。零检出、坏页、缺框均不能生成脱敏副本。
            import math
            def located(hit):
                box = hit.get('bbox')
                return (hit.get('page') and box and len(box) == 4 and all(map(math.isfinite, box))
                        and box[0] < box[2] and box[1] < box[3])
            missing = sum(1 for item in report['items'] for hit in item['occurrences'] if not located(hit))
            needs_ocr = any('OCR' in warning for warning in doc.warnings)
            report['preview'] = {'exportAllowed': False, 'missingBoxes': missing, 'needsOcr': needs_ocr,
                                 'coordinateSystem': 'pdf_points_top_left', 'pageBase': 1}
            destination = os.path.join(out_dir, stem + '.report.json')
            with open(destination, 'w', encoding='utf-8', opener=lambda p, flags: os.open(p, flags, 0o600)) as handle:
                json.dump(report, handle, ensure_ascii=False, allow_nan=False, indent=1)
            emit({'ok': True, 'preview': report['preview']})
        output = os.path.join(out_dir, stem + '_脱敏' + (ext.lower() or '.txt'))
        detected_types = sorted({item['type'] for item in report['items']})
        if detected_types:
            result = R.redact_file(source=source, out_path=output, types=detected_types, rules_path=rules_md, min_confidence=0.5, min_severity='low', allowlist=set(job.get('whitelist') or []), restore_mode=True, export_mode='external', write_log=False)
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
            result = {'applied': 0, 'skipped': 0}
        items = report['items']
        full_raw = '\n'.join(block.text.rstrip('\n') for block in doc.blocks)
        for suffix, build in (('.annotated.txt', D.build_annotated_text), ('.masked.txt', D.build_masked_text)):
            with open(os.path.join(out_dir, stem + suffix), 'w', encoding='utf-8') as handle:
                handle.write(build(doc, candidates, full_raw))
        dump = lambda name, value: json.dump(value, open(os.path.join(out_dir, stem + name), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        dump('.report.json', report)
        dump('.selection.json', {'schema': 'juscite-selection/v1', 'source': os.path.basename(source), 'status': 'pending-human-review', 'sourceSha256': report['source']['sha256'],
                                 'items': [{'type': item['type'], 'label': item['label'], 'offset': occurrence['offset'], 'text': occurrence.get('text', '')} for item in items for occurrence in item['occurrences']]})
        write_report_md(report, os.path.join(out_dir, stem + '.report.md'))
        with open(os.path.join(out_dir, stem + '.report.csv'), 'w', encoding='utf-8-sig', newline='') as handle:
            handle.write('type,label,start,end\n')
            for item in items:
                for occurrence in item['occurrences']:
                    handle.write('%s,%s,%d,%d\n' % (item['type'], item['label'], occurrence['offset'][0], occurrence['offset'][1]))
        with open(os.path.join(out_dir, stem + '.report.html'), 'w', encoding='utf-8') as handle:
            handle.write('<!doctype html><meta charset="utf-8"><title>' + html.escape(stem) + '</title><table border="1"><tr><th>类型</th><th>处数</th></tr>' + ''.join('<tr><td>%s</td><td>%d</td></tr>' % (item['label'], len(item['occurrences'])) for item in items) + '</table>')
        emit({'ok': True, 'output': output})
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile):
        emit({'ok': False, 'error': 'privacy_batch_item_failed'}, 4)


def cmd_pdf_render(_):
    import pypdfium2 as pdfium
    job = stdin_json()
    pdf = pdfium.PdfDocument(io.BytesIO(base64.b64decode(job['pdfBase64'])))
    image = pdf[int(job['page'])].render(scale=float(job.get('scale') or 2)).to_pil()
    buffer = io.BytesIO()
    image.save(buffer, format='PNG')
    emit({'page': int(job['page']), 'width': image.width, 'height': image.height, 'pngBase64': base64.b64encode(buffer.getvalue()).decode('ascii')})


def cmd_pdf_burn(_):
    import pypdfium2 as pdfium
    from PIL import ImageDraw
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas
    job = stdin_json()
    pdf = pdfium.PdfDocument(io.BytesIO(base64.b64decode(job['pdfBase64'])))
    scale = float(job.get('scale') or 2)
    out = io.BytesIO()
    sheet = canvas.Canvas(out)
    for number in range(len(pdf)):
        page = pdf[number]
        width, height = page.get_size()
        image = page.render(scale=scale).to_pil().convert('RGB')
        draw = ImageDraw.Draw(image)
        for box in job.get('boxes', []):
            if int(box['page']) != number:
                continue
            left, top = box['x'] * scale, (height - box['y'] - box['h']) * scale
            draw.rectangle([left, top, left + box['w'] * scale, top + box['h'] * scale], fill=(0, 0, 0))
        buffer = io.BytesIO()
        image.save(buffer, format='JPEG', quality=95)
        buffer.seek(0)
        sheet.setPageSize((width, height))
        sheet.drawImage(ImageReader(buffer), 0, 0, width, height)
        sheet.showPage()
    sheet.save()
    emit({'pdfBase64': base64.b64encode(out.getvalue()).decode('ascii'), 'pages': len(pdf)})


def main():
    parser = argparse.ArgumentParser(prog='lcc_bridge.py')
    sub = parser.add_subparsers(dest='command', required=True)
    sub.add_parser('doctor').set_defaults(fn=cmd_doctor)
    sub.add_parser('check-pattern').set_defaults(fn=cmd_check_pattern)
    p = sub.add_parser('serve'); p.set_defaults(fn=cmd_serve)
    for flag in ('--matter', '--in', '--out', '--work'):
        p.add_argument(flag, dest=flag[2:] if flag != '--in' else 'in_', required=True)
    p.add_argument('--rules'); p.add_argument('--whitelist', nargs='*', default=[]); p.add_argument('--timeout', type=int, default=86400); p.add_argument('--auto-when-empty', action='store_true'); p.add_argument('--rebuild-text', action='store_true')
    p = sub.add_parser('text-restore'); p.set_defaults(fn=cmd_text_restore)
    p.add_argument('--in', dest='in_', required=True); p.add_argument('--out', required=True); p.add_argument('--work', required=True); p.add_argument('--mapping')
    p = sub.add_parser('doc-restore'); p.set_defaults(fn=cmd_doc_restore)
    p.add_argument('--in', dest='in_', required=True); p.add_argument('--out', required=True); p.add_argument('--mapping', required=True); p.add_argument('--source', required=True)
    sub.add_parser('batch-one').set_defaults(fn=cmd_batch_one)
    sub.add_parser('pdf-render').set_defaults(fn=cmd_pdf_render)
    sub.add_parser('pdf-burn').set_defaults(fn=cmd_pdf_burn)
    args = parser.parse_args()
    args.fn(args)


if __name__ == '__main__':
    main()
