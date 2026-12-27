"""内置脱敏引擎的 Python 桥：只调用 lcc/ 目录里 LegalTech CC 引擎的函数，不改引擎原件。
约定：参数走 argv，复杂输入走 stdin（JSON），结果走 stdout（一行 JSON），回执与人读信息走 stderr；退出码 0＝成功。
子命令：doctor / check-pattern / serve / text-restore / doc-restore / batch-one / pdf-render / pdf-burn
"""
import argparse
import json
import os
import re
import shutil
import sys
import threading
import time
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
LCC = os.path.join(HERE, 'lcc')
sys.path.insert(0, HERE)
sys.path.insert(0, LCC)
sys.stdout.reconfigure(encoding='utf-8')
sys.stderr.reconfigure(encoding='utf-8')
STOCK_RULES = os.path.join(LCC, '脱敏规则清单.md')

from lcc_bridge_ops import (  # noqa: E402
    cmd_doc_restore,
    cmd_text_restore,
    run_batch_one,
    run_pdf_burn,
    run_pdf_render,
    write_report_md,
)


def emit(obj, code=0):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + '\n')
    sys.stdout.flush()
    sys.exit(code)


def stdin_json():
    raw = sys.stdin.read()
    return json.loads(raw) if raw.strip() else {}


def _read_json_file(path):
    if not path or not os.path.exists(path):
        return {}
    with open(path, encoding='utf-8') as handle:
        return json.load(handle)


def _builtin_types():
    import contract_sensitive_detector as D
    return set(D.TYPE_META)


def _forced_types(store):
    doc = _read_json_file(store)
    if not doc:
        return set()
    builtin = _builtin_types()
    return {
        r['entityType']
        for r in doc.get('rules', [])
        if r.get('enabled', True) and r.get('entityType') in builtin
    }


def rules_path_for(store, work, forced=()):
    """产品规则库 JSON → LCC 规则 Markdown（内置规则在前，自定义规则与黑名单追加在末尾）。"""
    doc = _read_json_file(store)
    builtin = _builtin_types()
    rules = [
        r for r in doc.get('rules', [])
        if r.get('enabled', True) and r.get('pattern') and r.get('entityType') not in builtin
    ]
    blacklist = [v for v in doc.get('blacklist', []) if isinstance(v, str) and v]
    if not rules and not blacklist and not forced:
        return None
    with open(STOCK_RULES, encoding='utf-8') as handle:
        lines = handle.read().rstrip('\n').split('\n')
    if forced:
        for index, line in enumerate(lines):
            if line.startswith('|'):
                cells = line.split('|')
                if len(cells) == 11 and cells[2].strip() in forced and cells[8].strip() == '否':
                    cells[8] = cells[8].replace('否', '是')
                    lines[index] = '|'.join(cells)
    rows = [
        '| %d | juscite_r%d | 自定义 | 中 | 自定义规则：%s | 固定替换 | replacement=[已脱敏] | 是 | %s |'
        % (n + 1, n, str(r.get('label') or r['id']).replace('|', '／'), str(r['pattern']).replace('|', '\\|'))
        for n, r in enumerate(rules)
    ]
    rows += [
        '| %d | juscite_blacklist_%d | 自定义 | 高 | 黑名单值 | 固定替换 | replacement=[已脱敏] | 是 | %s |'
        % (n + len(rules) + 1, n, re.escape(v))
        for n, v in enumerate(blacklist)
    ]
    os.makedirs(work, exist_ok=True)
    out = os.path.join(work, 'effective-rules.md')
    with open(out, 'w', encoding='utf-8') as handle:
        handle.write('\n'.join(lines + rows) + '\n')
    return out


def scan(path, rules_md, whitelist, forced=(), *, preview_pdf=False):
    """识别一份文件，返回设置、文档、报告与同次识别候选。"""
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


def cmd_doctor(_):
    import platform
    missing, ok = [], True
    for mod in ('docx', 'lxml', 'reportlab', 'pypdfium2', 'PIL'):
        try:
            __import__(mod)
        except Exception:
            missing.append(mod)
            ok = False
    for mod in ('pdfplumber', 'pypdf'):
        try:
            __import__(mod)
        except Exception:
            missing.append(mod)
    try:
        for mod in (
            'contract_sensitive_detector', 'contract_redactor',
            'contract_app_server', 'contract_app_ui', 'docx_text', 'native_files',
        ):
            __import__(mod)
    except Exception as exc:
        emit(
            {'ok': False, 'python': {'ok': True, 'version': platform.python_version()}, 'missing': missing, 'error': str(exc)[:300]},
            1,
        )
    emit({'ok': ok, 'python': {'ok': True, 'version': platform.python_version()}, 'missing': missing}, 0 if ok else 1)


def cmd_check_pattern(_):
    bad = []
    for rule in stdin_json().get('rules', []):
        try:
            re.compile(rule.get('pattern') or '')
        except re.error:
            bad.append(rule.get('id'))
    emit({'ok': not bad, 'bad': bad}, 0 if not bad else 3)


def _make_review_handler(S, state, sid, entries, kept, review_state, done):
    Base = S._make_handler(state)

    class Handler(Base):
        def _send_json(self, obj, code=200):
            if isinstance(obj, dict):
                obj = {k: v for k, v in obj.items() if k not in {'mapping', 'mapping_name', 'mapping_url', 'log_url'}}
            super()._send_json(obj, code)

        def do_GET(self):
            path = urllib.parse.urlparse(self.path).path
            if path == '/api/state':
                return self._send_json(review_state()) if self._valid_request() else None
            match = re.fullmatch(r'/m/([A-Za-z0-9_-]+)', path)
            if match:
                if not self._valid_request():
                    return
                info = state.get(match.group(1))
                return self._send_html(S.build_workspace_body(match.group(1), info) if info else S.build_expired_page())
            output = state.get(sid)['outputs'].get('document')
            if path in ('/favicon.svg', '/favicon.ico') or (output and path == '/download/' + sid + '/' + urllib.parse.quote(os.path.basename(output))):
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

    return Handler


def _finalize_serve_output(a, D, result):
    if not result or not result.get('output'):
        sys.exit(3)
    if getattr(a, 'rebuild_text', False):
        rebuilt = D.load_document(result['output'], include_headers=True)
        with open(a.out, 'w', encoding='utf-8') as handle:
            handle.write('\n'.join(block.text.rstrip('\n') for block in rebuilt.blocks))
        receipt = {'mode': 'rebuilt-text', 'label': '重建产物', 'blocks': len(rebuilt.blocks)}
        sys.stderr.write('rebuild-text-receipt: ' + json.dumps(receipt, ensure_ascii=False) + '\n')
        sys.stderr.flush()
    else:
        shutil.copyfile(result['output'], a.out)
    if result.get('mapping'):
        shutil.copyfile(result['mapping'], a.out + '.mapping.json')
    sys.exit(0)


def _prepare_serve_session(a, S, D):
    state, forced = S.AppState(a.work), _forced_types(a.rules)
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
        sys.stdout.write('review panel: none\n')
        sys.stdout.flush()
        sys.exit(0)
    full_raw = '\n'.join(block.text.rstrip('\n') for block in doc.blocks)
    state.new_session(sid, {
        'sid': sid, 'filename': safe, 'input_path': a.in_, 'original_path': a.in_, 'mode': 'redact',
        'report': report, 'doc': doc, 'full_raw': full_raw, 'review_payload': S._build_review_payload(report, doc.blocks),
        'mapping_path': mapping_path, 'sibling_mapping': mapping_path, 'looks_redacted': looks_redacted,
        'counts': {'types': len(report['items']), 'occurrences': report['summary']['occurrences']}, 'outputs': {},
    })
    return state, rules_md, settings, report, sid, full_raw


def cmd_serve(a):
    import contract_app_server as S
    import contract_sensitive_detector as D
    D.enforce_loopback_only()
    os.makedirs(a.work, exist_ok=True)
    state, rules_md, settings, report, sid, full_raw = _prepare_serve_session(a, S, D)
    entries = [
        {'type': it['type'], 'offset': list(occ['offset']), 'text': occ.get('text', '')}
        for it in report['items'] for occ in it['occurrences']
    ]
    kept, done, applied = set(), threading.Event(), {}

    def review_state():
        return {
            'schemaVersion': 'review-state-v0', 'matterId': a.matter, 'text': full_raw, 'eventCount': len(kept),
            'spans': [{
                'index': n, 'type': e['type'], 'offset': e['offset'], 'text': e['text'], 'keep': n in kept,
                'start': e['offset'][0], 'end': e['offset'][1], 'surface': e['text'],
                'status': 'active', 'action': 'keep' if n in kept else 'redact',
            } for n, e in enumerate(entries)],
        }

    original = S.redact_file

    def hooked(*args, **kwargs):
        selection = dict(kwargs.get('selection') or {})
        if kept:
            drop = {(entries[n]['type'], tuple(entries[n]['offset'])) for n in kept}
            base = selection.get('items') if isinstance(selection.get('items'), list) else [{'type': e['type'], 'offset': e['offset']} for e in entries]
            selection['items'] = [w for w in base if (w.get('type'), tuple(w.get('offset') or ())) not in drop]
        kwargs.update(selection=selection, rules_path=rules_md, allowlist=settings.allowlist | set(kwargs.get('allowlist') or []))
        applied['result'] = original(*args, **kwargs)
        done.set()
        return applied['result']

    S.redact_file = hooked
    server = S.ThreadingHTTPServer(('127.0.0.1', 0), _make_review_handler(S, state, sid, entries, kept, review_state, done))
    sys.stdout.write('review panel: http://127.0.0.1:%d/m/%s\n' % (server.server_address[1], sid))
    sys.stdout.flush()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    done.wait(a.timeout)
    time.sleep(3.0)
    server.shutdown()
    server.server_close()
    _finalize_serve_output(a, D, applied.get('result'))


def main():
    parser = argparse.ArgumentParser(prog='lcc_bridge.py')
    sub = parser.add_subparsers(dest='command', required=True)
    sub.add_parser('doctor').set_defaults(fn=cmd_doctor)
    sub.add_parser('check-pattern').set_defaults(fn=cmd_check_pattern)

    p = sub.add_parser('serve')
    p.set_defaults(fn=cmd_serve)
    for flag in ('--matter', '--in', '--out', '--work'):
        p.add_argument(flag, dest=flag[2:] if flag != '--in' else 'in_', required=True)
    p.add_argument('--rules')
    p.add_argument('--whitelist', nargs='*', default=[])
    p.add_argument('--timeout', type=int, default=86400)
    p.add_argument('--auto-when-empty', action='store_true')
    p.add_argument('--rebuild-text', action='store_true')

    p = sub.add_parser('text-restore')
    p.set_defaults(fn=cmd_text_restore)
    p.add_argument('--in', dest='in_', required=True)
    p.add_argument('--out', required=True)
    p.add_argument('--work', required=True)
    p.add_argument('--mapping')

    p = sub.add_parser('doc-restore')
    p.set_defaults(fn=cmd_doc_restore)
    p.add_argument('--in', dest='in_', required=True)
    p.add_argument('--out', required=True)
    p.add_argument('--mapping', required=True)
    p.add_argument('--source', required=True)

    sub.add_parser('batch-one').set_defaults(fn=lambda _: run_batch_one(stdin_json, emit, _forced_types, rules_path_for, scan))
    sub.add_parser('pdf-render').set_defaults(fn=lambda _: run_pdf_render(stdin_json, emit))
    sub.add_parser('pdf-burn').set_defaults(fn=lambda _: run_pdf_burn(stdin_json, emit))
    args = parser.parse_args()
    args.fn(args)


if __name__ == '__main__':
    main()
