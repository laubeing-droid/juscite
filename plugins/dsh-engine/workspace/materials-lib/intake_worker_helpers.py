"""Helpers for intake-document-worker.py: citations, CSV, PyMuPDF rendering, Docling layout, network guard."""
import base64
import contextlib
import csv
import io
import json
import os
import re
import sys
from pathlib import Path

WORKSPACE_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[4]

EU_CITATIONS = {
    'ECLI': r'\bECLI:[A-Z]{2}:[A-Z0-9.]+:\d{4}:[A-Z0-9.]+\b',
    'CELEX': r'\b(?:CELEX:\s*)?[0-9C][0-9]{4}[A-Z]{1,2}[0-9]{4}(?:\([0-9]{2}\))?\b',
    'Regulation': r'\bRegulation\s+(?:\([A-Z, ]+\)\s*)?(?:No\s+)?\d+/\d+\b',
    'Directive': r'\bDirective\s+(?:\([A-Z, ]+\)\s*)?\d+/\d+(?:/[A-Z]{2,})?\b',
    'OJ': r'\bOJ\s+[LC]\s+\d+(?:,\s*\d{1,2}[./]\d{1,2}[./]\d{2,4})?(?:,\s*p\.\s*\d+(?:[–-]\d+)?)?',
    'Article': r'\b(?:Article|Art\.)\s+\d+[a-z]?(?:\s*\([0-9a-z]+\))*',
}
CHINESE_CITATIONS = {
    'statute': r'《[^《》\r\n]+》\s*第[〇零一二三四五六七八九十百千万两\d]+条(?:之[〇零一二三四五六七八九十\d]+)?',
    'case_number': r'[（(]\d{4}[）)][\u4e00-\u9fff][\u4e00-\u9fff\d]{0,19}\d{1,8}号',
}


def citation_extract(request):
    text, jurisdiction = request['text'], request['jurisdiction']
    occurrences, offsets = [], [0]
    for ch in text:
        offsets.append(offsets[-1] + (2 if ord(ch) > 0xffff else 1))

    def append(kind, start, end, original, details=None):
        offset, finish = offsets[start], offsets[end]
        occurrences.append(dict(kind=kind, jurisdiction=jurisdiction, offset=offset, span=[offset, finish],
                                original=original, details=details, resolution='unresolved'))

    if jurisdiction == 'US':
        addon = Path(request['eyeCiteRoot'])
        try:
            from importlib.machinery import PathFinder
            for name in ('eyecite', 'ahocorasick', 'fast_diff_match_patch', 'regex', 'lxml', 'courts_db', 'reporters_db'):
                if PathFinder.find_spec(name, [str(addon)]) is None:
                    raise ImportError(name)
            sys.path.insert(0, str(addon))
            from eyecite import get_citations, resolve_citations
        except (ImportError, OSError) as error:
            return {'ok': False, 'code': 'citation_dependency_missing',
                    'message': 'eyecite 2.7.8 (Windows Python 3.11) dependency unavailable: ' + str(error)}
        citations = get_citations(text, remove_ambiguous=False)
        resolved = {id(c): grp[0].span() for grp in resolve_citations(citations).values() for c in grp}
        for c in citations:
            start, end = c.span()
            append(type(c).__name__, start, end, text[start:end], c.dump())
            occurrences[-1]['matchedText'] = c.matched_text()
            if id(c) in resolved:
                occurrences[-1].update(resolution='candidate', candidate=text[slice(*resolved[id(c)])])
    else:
        for kind, pattern in (EU_CITATIONS if jurisdiction == 'EU' else CHINESE_CITATIONS).items():
            for hit in re.finditer(pattern, text, flags=re.IGNORECASE):
                append(kind, *hit.span(), hit.group())
    for hit in re.finditer(r'\b(?:ibid\.?|supra\s+note\s+\d+)\b', text, flags=re.IGNORECASE):
        if not any(r['original'].lower().startswith(hit.group().lower()) and r['offset'] == offsets[hit.start()] for r in occurrences):
            append('Ibid' if hit.group().lower().startswith('ibid') else 'SupraNote', *hit.span(), hit.group())
    occurrences.sort(key=lambda r: r['offset'])
    return {'ok': True, 'occurrences': occurrences, 'unresolved': [r for r in occurrences if r['resolution'] == 'unresolved']}


def electronic_csv(request):
    path = Path(request['source'])
    if path.suffix.lower() != '.csv' or path.stat().st_size > 64 * 1024 * 1024:
        raise ValueError('csv required')
    raw = path.read_bytes()
    try:
        text, encoding = raw.decode('utf-8-sig'), 'utf-8'
    except UnicodeDecodeError:
        text, encoding = raw.decode('gb18030'), 'gb18030'
    records = csv.reader(io.StringIO(text, newline=''), strict=True)
    names, mode = next(records, []), request['mode']
    query = request.get('q', '').casefold() if mode == 'search' else ''
    offset, limit = int(request.get('offset', 0)), int(request.get('limit', 80))
    rows, total, matches = [], 0, 0
    for number, values in enumerate(records, 2):
        total += 1
        if len(values) > len(names):
            names.extend([''] * (len(values) - len(names)))
        if mode == 'profile' or (query and not any(query in v.casefold() for v in values)):
            continue
        matches += 1
        if offset < matches <= offset + limit:
            rows.append({'originalRowNumber': number, 'values': [{'v': v, 'c': 'string'} for v in values]})
    columns = [{'name': name or f'列{i + 1}', 'type': 'text'} for i, name in enumerate(names)]
    boundary = {'rowsScanned': total, 'truncated': False}
    if mode == 'profile':
        return {'ok': True, 'encoding': encoding, 'tables': [{'name': 'csv', 'rowCount': total, 'columns': columns, 'parseBoundary': boundary}]}
    for row in rows:
        row['values'].extend({'v': None, 'c': 'empty'} for _ in range(len(names) - len(row['values'])))
    return {'ok': True, 'encoding': encoding, 'table': 'csv', 'columns': columns, 'total': total,
            'parseBoundary': boundary, 'matchedTotal': matches if query else None, 'rows': rows}


def _import_fitz():
    with contextlib.redirect_stdout(sys.stderr):
        for mod in ('pymupdf', 'fitz'):
            try:
                return __import__(mod)
            except ImportError:
                pass
    return None


def _resolve_fitz(request):
    fitz = _import_fitz()
    if fitz is not None:
        return fitz
    candidates = [Path(v) for v in (request.get('fitzSite'), request.get('py311Site'),
                                    os.environ.get('JUSCITE_PY311_SITE'), os.environ.get('JUSCITE_FITZ_SITE')) if v]
    candidates.extend([
        WORKSPACE_DIR / 'vendor' / 'watermark' / 'py311-site',
        REPO_ROOT / 'packaging' / 'out' / 'app-dir' / 'resources' / 'watermark' / 'py311-site',
        REPO_ROOT / 'packaging' / 'assets-src' / 'watermark' / 'py311-site',
    ])
    for cand in candidates:
        if cand.is_dir():
            sys.path.insert(0, str(cand))
            fitz = _import_fitz()
            if fitz is not None:
                return fitz
    return None


def _render_pdf_doc(fitz, doc, request, page_number, dpi, width, out_path):
    if doc.needs_pass:
        pw = request.get('password')
        if pw is None:
            return {'ok': False, 'code': 'render_page_password_required', 'message': 'PDF 已加密，需要口令解锁后渲染'}
        if not isinstance(pw, str) or not doc.authenticate(pw):
            return {'ok': False, 'code': 'render_page_password_invalid', 'message': '口令不正确，未渲染页图'}
    page_count = int(doc.page_count)
    if page_number > page_count:
        return {'ok': False, 'code': 'render_page_out_of_range', 'message': '页码超出范围：该文件共 %d 页' % page_count,
                'page': page_number, 'page_count': page_count}
    page = doc.load_page(page_number - 1)
    scale = max(0.01, min(8.0, width / (float(page.rect.width) or 1.0))) if width is not None else float(dpi) / 72.0
    pixmap = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
    payload = pixmap.tobytes('png')
    base = {'ok': True, 'page': page_number, 'page_count': page_count, 'width': int(pixmap.width),
            'height': int(pixmap.height), 'rotated': int(page.rotation or 0), 'dpi': dpi if width is None else None}
    if out_path:
        target = Path(out_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(target.name + '.tmp')
        tmp.write_bytes(payload)
        os.replace(str(tmp), str(target))
        return {**base, 'bytes': len(payload)}
    return {**base, 'image': base64.b64encode(payload).decode('ascii')}


def render_page(request):
    """P01-W04/A0227：PyMuPDF 页级渲染（只读原件，派生 PNG 写 outPath）。"""
    page_number = request.get('page')
    if type(page_number) is not int or page_number < 1:
        return {'ok': False, 'code': 'render_page_page_invalid', 'message': '页码必须是从 1 开始的整数', 'page': page_number}
    dpi, width = request.get('dpi', 150), request.get('width')
    if width is not None and (type(width) is not int or not 16 <= width <= 4000):
        return {'ok': False, 'code': 'render_page_invalid', 'message': '渲染宽度须为 16..4000 的整数'}
    if not (isinstance(dpi, (int, float)) and not isinstance(dpi, bool) and 36 <= dpi <= 600):
        return {'ok': False, 'code': 'render_page_invalid', 'message': '渲染 dpi 须在 36..600 之间'}
    source, out_path = request.get('source'), request.get('outPath')
    if not source or not Path(source).is_file():
        return {'ok': False, 'code': 'render_page_invalid', 'message': '找不到 PDF 原件'}
    if out_path is not None and not isinstance(out_path, str):
        return {'ok': False, 'code': 'render_page_invalid', 'message': 'outPath 无效'}
    fitz = _resolve_fitz(request)
    if fitz is None:
        return {'ok': False, 'code': 'render_page_unavailable', 'message': 'PyMuPDF (fitz) 未安装，无法渲染页图'}
    try:
        doc = fitz.open(source)
    except Exception as error:
        return {'ok': False, 'code': 'render_page_failed', 'message': 'PDF 无法打开：%s' % type(error).__name__}
    try:
        return _render_pdf_doc(fitz, doc, request, page_number, dpi, width, out_path)
    except Exception as error:
        return {'ok': False, 'code': 'render_page_failed', 'message': '页渲染失败：%s' % type(error).__name__}
    finally:
        with contextlib.suppress(Exception):
            doc.close()


def _layout_page_of(prov):
    items = prov if isinstance(prov, list) else []
    first = next((r for r in items if isinstance(r, dict) and isinstance(r.get('page_no'), int)), None)
    page = first.get('page_no') if first else None
    return {'page': page, 'pageLevel': page is None, 'sourceRange': {'page': page, 'bbox': first.get('bbox') if first else None}}


def _layout_text_of(cell):
    if cell is None:
        return ''
    if isinstance(cell, (str, int, float, bool)):
        return str(cell)
    if isinstance(cell, dict):
        for key in ('text', 'value', 'orig'):
            if isinstance(cell.get(key), str):
                return cell[key]
    return ''


def _parse_layout_table(table):
    data = table.get('data', {}) if isinstance(table.get('data'), dict) else {}
    cells = data.get('table_cells', []) if isinstance(data.get('table_cells'), list) else []
    cols, rows_n, at = int(data.get('num_cols', 0) or 0), int(data.get('num_rows', 0) or 0), {}
    for cell in cells:
        if not isinstance(cell, dict):
            continue
        r, c = int(cell.get('row_idx', 0) or 0), int(cell.get('col_idx', 0) or 0)
        rs, cs = max(1, int(cell.get('row_span', 1) or 1)), max(1, int(cell.get('col_span', 1) or 1))
        at[(r, c)] = dict(cell, row_span=rs, col_span=cs)
        cols, rows_n = max(cols, c + cs), max(rows_n, r + rs)
    header_rows = 1 if rows_n else 0
    if rows_n > 1 and any(v.get('col_span', 1) > 1 for (r, _), v in at.items() if r == 0) and any(r == 1 for r, _ in at):
        header_rows = 2
    columns = []
    for col in range(cols):
        name, top = '', ''
        for row in range(header_rows):
            hit = next((v for (r, c), v in at.items() if r == row and c <= col < c + v['col_span']), None)
            val = _layout_text_of(hit) if hit else ''
            if row == 0:
                top = val
            if header_rows == 1:
                name = val
            elif row == 1 and val:
                name = top + '/' + val if top else val
        name = name or top or ('列' + str(col + 1))
        base, suffix = name, 2
        while name in columns:
            name, suffix = f'{base}#{suffix}', suffix + 1
        columns.append(name)
    rows = [{columns[col]: _layout_text_of(at.get((row, col))) for col in range(cols)} for row in range(header_rows, rows_n)]
    return {'type': 'table', 'columns': columns, 'rows': rows, **_layout_page_of(table.get('prov'))}


def document_layout(request):
    try:
        import docling_core  # noqa: F401
    except Exception:
        return {'ok': True, 'layout': 'unavailable'}
    layout = request.get('layoutJson')
    if layout is None:
        return {'ok': True, 'layout': 'docling', 'structureBlocks': []}
    if isinstance(layout, str):
        layout = json.loads(layout)
    if not isinstance(layout, dict):
        return {'ok': True, 'layout': 'unavailable'}
    blocks = []
    for item in (layout.get('texts') if isinstance(layout.get('texts'), list) else []):
        if isinstance(item, dict) and (text := str(item.get('text', item.get('orig', '')))):
            label = str(item.get('label', 'text'))
            blk = {'type': 'text' if label == 'paragraph' else label, 'text': text, **_layout_page_of(item.get('prov'))}
            if label == 'footnote':
                blk['footnote'] = True
            blocks.append(blk)
    for table in (layout.get('tables') if isinstance(layout.get('tables'), list) else []):
        if isinstance(table, dict):
            blocks.append(_parse_layout_table(table))
    for key in ('key_value_items', 'form_items'):
        for item in (layout.get(key) if isinstance(layout.get(key), list) else []):
            if isinstance(item, dict):
                label = str(item.get('label', item.get('key', item.get('name', ''))))
                value = _layout_text_of(item.get('value', item.get('text', '')))
                if label or value:
                    blocks.append({'type': 'key_value', 'key': label, 'value': value, **_layout_page_of(item.get('prov'))})
    for pic in (layout.get('pictures') if isinstance(layout.get('pictures'), list) else []):
        if isinstance(pic, dict):
            blocks.append({'type': 'picture', 'label': str(pic.get('label', 'picture')), 'text': None,
                           'note': '图片不自动生成文字事实；图内文字需 OCR 识别', **_layout_page_of(pic.get('prov'))})
    return {'ok': True, 'layout': 'docling', 'structureBlocks': blocks}


def enforce_loopback_only():
    import socket, ipaddress
    if getattr(socket, '_contract_loopback_guard', False):
        return
    connect, connect_ex, getaddrinfo, sendto = socket.socket.connect, socket.socket.connect_ex, socket.getaddrinfo, socket.socket.sendto
    def allowed(address):
        if not isinstance(address, (tuple, list)) or not address:
            return False
        host = address[0]
        try:
            return ipaddress.ip_address(host).is_loopback
        except ValueError:
            return isinstance(host, str) and host.lower() == 'localhost'
    def safe_connect(sock, address):
        if sock.family in (socket.AF_INET, socket.AF_INET6) and not allowed(address):
            raise RuntimeError('合同处理进程禁止外部网络连接')
        return connect(sock, address)
    def safe_connect_ex(sock, address):
        if sock.family in (socket.AF_INET, socket.AF_INET6) and not allowed(address):
            raise RuntimeError('合同处理进程禁止外部网络连接')
        return connect_ex(sock, address)
    def safe_getaddrinfo(host, port, *args, **kwargs):
        if host is not None and not allowed((host, port)):
            raise RuntimeError('合同处理进程禁止外部DNS查询')
        return getaddrinfo(host, port, *args, **kwargs)
    def safe_sendto(sock, data, *args):
        if sock.family in (socket.AF_INET, socket.AF_INET6) and not allowed(args[-1]):
            raise RuntimeError('合同处理进程禁止外部UDP发送')
        return sendto(sock, data, *args)
    socket.socket.sendto, socket.socket.connect, socket.socket.connect_ex, socket.getaddrinfo = safe_sendto, safe_connect, safe_connect_ex, safe_getaddrinfo
    socket._contract_loopback_guard = True


def enforce_offline() -> None:
    import socket
    def _deny(*_a, **_k):
        raise RuntimeError("离线模式已开启：本工具禁止任何网络连接")
    socket.socket.connect = socket.socket.connect_ex = socket.socket.sendto = _deny  # type: ignore[assignment]
    socket.socket = socket.create_connection = socket.getaddrinfo = _deny


def activate_network_guard(network_mode=None):
    mode = 'offline' if network_mode is None else network_mode
    if mode not in ('offline', 'loopback'):
        raise ValueError(f'network_mode_invalid:{mode}')
    enforce_offline() if mode == 'offline' else enforce_loopback_only()
    return mode
