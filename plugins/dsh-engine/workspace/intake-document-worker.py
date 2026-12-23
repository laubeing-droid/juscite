"""Use the existing bundled OCR router with an explicitly local Tesseract closure."""
import json
import contextlib
import csv
import os
import re
from pathlib import Path
import sys


def parserVersion(result):
    # P01-W13 结构层：解析版本标注取现 OCRRouter 自报版本（profile:engine:engine_version）。
    return 'ocr-router/%s:%s:%s' % (result.profile or 'default', result.engine or 'unknown', result.engine_version or '0')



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
    occurrences = []
    offsets = [0]
    for character in text:
        offsets.append(offsets[-1] + (2 if ord(character) > 0xffff else 1))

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
        resolved = {}
        for citations_in_group in resolve_citations(citations).values():
            for citation in citations_in_group:
                resolved[id(citation)] = citations_in_group[0].span()
        for citation in citations:
            start, end = citation.span()
            append(type(citation).__name__, start, end, text[start:end], citation.dump())
            occurrences[-1]['matchedText'] = citation.matched_text()
            if id(citation) in resolved:
                candidate = resolved[id(citation)]
                occurrences[-1].update(resolution='candidate', candidate=text[slice(*candidate)])
    else:
        patterns = EU_CITATIONS if jurisdiction == 'EU' else CHINESE_CITATIONS
        for kind, pattern in patterns.items():
            for hit in re.finditer(pattern, text, flags=re.IGNORECASE):
                append(kind, *hit.span(), hit.group())
    for hit in re.finditer(r'\b(?:ibid\.?|supra\s+note\s+\d+)\b', text, flags=re.IGNORECASE):
        if not any(row['original'].lower().startswith(hit.group().lower()) and row['offset'] == offsets[hit.start()] for row in occurrences):
            append('Ibid' if hit.group().lower().startswith('ibid') else 'SupraNote', *hit.span(), hit.group())
    occurrences.sort(key=lambda row: row['offset'])
    return {'ok': True, 'occurrences': occurrences,
            'unresolved': [row for row in occurrences if row['resolution'] == 'unresolved']}

def electronic_csv(request):
    path = Path(request['source'])
    if path.suffix.lower() != '.csv' or path.stat().st_size > 64 * 1024 * 1024:
        raise ValueError('csv required')
    raw = path.read_bytes()
    try:
        text, encoding = raw.decode('utf-8-sig'), 'utf-8'
    except UnicodeDecodeError:
        text, encoding = raw.decode('gb18030'), 'gb18030'
    import io
    records = csv.reader(io.StringIO(text, newline=''), strict=True)
    names = next(records, [])
    mode = request['mode']
    query = request.get('q', '').casefold() if mode == 'search' else ''
    offset, limit = int(request.get('offset', 0)), int(request.get('limit', 80))
    rows, total, matches = [], 0, 0
    for number, values in enumerate(records, 2):
        total += 1
        if len(values) > len(names):
            names.extend([''] * (len(values) - len(names)))
        if mode == 'profile' or query and not any(query in value.casefold() for value in values):
            continue
        matches += 1
        if offset < matches <= offset + limit:
            rows.append({'originalRowNumber': number, 'values': [{'v': v, 'c': 'string'} for v in values]})
    columns = [{'name': name or f'列{i+1}', 'type': 'text'} for i, name in enumerate(names)]
    boundary = {'rowsScanned': total, 'truncated': False}
    if mode == 'profile':
        return {'ok': True, 'encoding': encoding, 'tables': [{'name': 'csv', 'rowCount': total,
                'columns': columns, 'parseBoundary': boundary}]}
    for row in rows:
        row['values'].extend({'v': None, 'c': 'empty'} for _ in range(len(names)-len(row['values'])))
    return {'ok': True, 'encoding': encoding, 'table': 'csv', 'columns': columns, 'total': total,
            'parseBoundary': boundary, 'matchedTotal': matches if query else None, 'rows': rows}


def render_page(request):
    """P01-W04/A0227：PyMuPDF 页级渲染（只读原件，派生 PNG 写 outPath）。"""
    import base64
    page_number = request.get('page')
    if type(page_number) is not int or page_number < 1:
        return {'ok': False, 'code': 'render_page_page_invalid', 'message': '页码必须是从 1 开始的整数', 'page': page_number}
    dpi = request.get('dpi', 150)
    width = request.get('width')
    if width is not None and (type(width) is not int or not 16 <= width <= 4000):
        return {'ok': False, 'code': 'render_page_invalid', 'message': '渲染宽度须为 16..4000 的整数'}
    if not (isinstance(dpi, (int, float)) and not isinstance(dpi, bool) and 36 <= dpi <= 600):
        return {'ok': False, 'code': 'render_page_invalid', 'message': '渲染 dpi 须在 36..600 之间'}
    source = request.get('source')
    out_path = request.get('outPath')
    if not source or not Path(source).is_file():
        return {'ok': False, 'code': 'render_page_invalid', 'message': '找不到 PDF 原件'}
    if out_path is not None and not isinstance(out_path, str):
        return {'ok': False, 'code': 'render_page_invalid', 'message': 'outPath 无效'}
    # 依赖注入：请求指定 site 优先，其后环境变量与随包 resources 候选；不复制 GPL 依赖进源码树。
    candidates = []
    for value in (request.get('fitzSite'), request.get('py311Site'), os.environ.get('JUSCITE_PY311_SITE'), os.environ.get('JUSCITE_FITZ_SITE')):
        if value:
            candidates.append(Path(value))
    here = Path(__file__).resolve()
    candidates.extend([
        here.parent / 'vendor' / 'watermark' / 'py311-site',
        here.parents[3] / 'packaging' / 'out' / 'app-dir' / 'resources' / 'watermark' / 'py311-site',
        here.parents[3] / 'packaging' / 'assets-src' / 'watermark' / 'py311-site',
    ])
    def import_fitz():
        # PyMuPDF 1.28 的 fitz 别名向 stdout 打弃用提示；导入期 stdout 重定向到 stderr，
        # 保证本 worker 的 JSON stdout 单行纯净（runOcrWorker 整段 JSON.parse）。
        with contextlib.redirect_stdout(sys.stderr):
            try:
                import pymupdf
                return pymupdf
            except ImportError:
                try:
                    import fitz
                    return fitz
                except ImportError:
                    return None

    fitz = import_fitz()
    if fitz is None:
        for candidate in candidates:
            if candidate.is_dir():
                sys.path.insert(0, str(candidate))
                fitz = import_fitz()
                if fitz is not None:
                    break
    if fitz is None:
        return {'ok': False, 'code': 'render_page_unavailable', 'message': 'PyMuPDF (fitz) 未安装，无法渲染页图'}
    try:
        doc = fitz.open(source)
    except Exception as error:
        return {'ok': False, 'code': 'render_page_failed', 'message': 'PDF 无法打开：%s' % type(error).__name__}
    try:
        if doc.needs_pass:
            password = request.get('password')
            if password is None:
                return {'ok': False, 'code': 'render_page_password_required', 'message': 'PDF 已加密，需要口令解锁后渲染'}
            if not isinstance(password, str) or not doc.authenticate(password):
                return {'ok': False, 'code': 'render_page_password_invalid', 'message': '口令不正确，未渲染页图'}
        page_count = int(doc.page_count)
        if page_number > page_count:
            return {'ok': False, 'code': 'render_page_out_of_range', 'message': '页码超出范围：该文件共 %d 页' % page_count,
                    'page': page_number, 'page_count': page_count}
        page = doc.load_page(page_number - 1)
        rotated = int(page.rotation or 0)
        if width is not None:
            base_width = float(page.rect.width) or 1.0
            scale = max(0.01, min(8.0, width / base_width))
            matrix = fitz.Matrix(scale, scale)
        else:
            zoom = float(dpi) / 72.0
            matrix = fitz.Matrix(zoom, zoom)
        pixmap = page.get_pixmap(matrix=matrix, alpha=False)
        payload = pixmap.tobytes('png')
        width_px, height_px = int(pixmap.width), int(pixmap.height)
        if out_path:
            target = Path(out_path)
            target.parent.mkdir(parents=True, exist_ok=True)
            temporary = target.with_name(target.name + '.tmp')
            temporary.write_bytes(payload)
            os.replace(str(temporary), str(target))
            return {'ok': True, 'page': page_number, 'page_count': page_count, 'width': width_px, 'height': height_px,
                    'rotated': rotated, 'dpi': dpi if width is None else None, 'bytes': len(payload)}
        return {'ok': True, 'page': page_number, 'page_count': page_count, 'width': width_px, 'height': height_px,
                'rotated': rotated, 'dpi': dpi if width is None else None, 'image': base64.b64encode(payload).decode('ascii')}
    except Exception as error:
        return {'ok': False, 'code': 'render_page_failed', 'message': '页渲染失败：%s' % type(error).__name__}
    finally:
        try:
            doc.close()
        except Exception:
            pass


def document_layout(request):
    """P12-W14/U0243：可选 Docling 布局适配；仅在显式 --layout docling / mode=document_layout 时尝试。"""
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

    def page_of(prov):
        items = prov if isinstance(prov, list) else []
        first = next((row for row in items if isinstance(row, dict) and isinstance(row.get('page_no'), int)), None)
        page = first.get('page_no') if first else None
        return {'page': page, 'pageLevel': page is None,
                'sourceRange': {'page': page, 'bbox': first.get('bbox') if first else None}}

    def text_of(cell):
        if cell is None:
            return ''
        if isinstance(cell, (str, int, float, bool)):
            return str(cell)
        if isinstance(cell, dict):
            for key in ('text', 'value', 'orig'):
                if isinstance(cell.get(key), str):
                    return cell[key]
        return ''

    blocks = []
    texts = layout.get('texts') if isinstance(layout.get('texts'), list) else []
    for item in texts:
        if not isinstance(item, dict):
            continue
        label = str(item.get('label', 'text'))
        text = str(item.get('text', item.get('orig', '')))
        if not text:
            continue
        block = {'type': 'text' if label == 'paragraph' else label, 'text': text}
        block.update(page_of(item.get('prov')))
        if label == 'footnote':
            block['footnote'] = True
        blocks.append(block)
    tables = layout.get('tables') if isinstance(layout.get('tables'), list) else []
    for table in tables:
        if not isinstance(table, dict):
            continue
        data = table.get('data', {}) if isinstance(table.get('data'), dict) else {}
        cells = data.get('table_cells', []) if isinstance(data.get('table_cells'), list) else []
        cols = int(data.get('num_cols', 0) or 0)
        rows_n = int(data.get('num_rows', 0) or 0)
        at = {}
        for cell in cells:
            if not isinstance(cell, dict):
                continue
            r = int(cell.get('row_idx', 0) or 0)
            c = int(cell.get('col_idx', 0) or 0)
            rs = max(1, int(cell.get('row_span', 1) or 1))
            cs = max(1, int(cell.get('col_span', 1) or 1))
            at[(r, c)] = dict(cell, row_span=rs, col_span=cs)
            cols = max(cols, c + cs)
            rows_n = max(rows_n, r + rs)
        header_rows = 1 if rows_n else 0
        if rows_n > 1 and any(cell.get('col_span', 1) > 1 for (r, _), cell in at.items() if r == 0) and any(r == 1 for r, _ in at):
            header_rows = 2
        columns = []
        for col in range(cols):
            name = ''
            top = ''
            for row in range(header_rows):
                hit = next((cell for (r, c), cell in at.items() if r == row and c <= col < c + cell['col_span']), None)
                value = text_of(hit) if hit else ''
                if row == 0:
                    top = value
                if header_rows == 1:
                    name = value
                elif row == 1 and value:
                    name = top + '/' + value if top else value
            if not name:
                name = top or ('列' + str(col + 1))
            base, suffix = name, 2
            while name in columns:
                name = base + '#' + str(suffix)
                suffix += 1
            columns.append(name)
        rows = []
        for row in range(header_rows, rows_n):
            record = {}
            for col in range(cols):
                record[columns[col]] = text_of(at.get((row, col)))
            rows.append(record)
        block = {'type': 'table', 'columns': columns, 'rows': rows}
        block.update(page_of(table.get('prov')))
        blocks.append(block)
    for key in ('key_value_items', 'form_items'):
        items = layout.get(key) if isinstance(layout.get(key), list) else []
        for item in items:
            if not isinstance(item, dict):
                continue
            label = str(item.get('label', item.get('key', item.get('name', ''))))
            value = text_of(item.get('value', item.get('text', '')))
            if not label and not value:
                continue
            block = {'type': 'key_value', 'key': label, 'value': value}
            block.update(page_of(item.get('prov')))
            blocks.append(block)
    pictures = layout.get('pictures') if isinstance(layout.get('pictures'), list) else []
    for picture in pictures:
        if not isinstance(picture, dict):
            continue
        block = {'type': 'picture', 'label': str(picture.get('label', 'picture')), 'text': None,
                 'note': '图片不自动生成文字事实；图内文字需 OCR 识别'}
        block.update(page_of(picture.get('prov')))
        blocks.append(block)
    return {'ok': True, 'layout': 'docling', 'structureBlocks': blocks}

# P10-W59 (A0660): 进程级 socket 离线守卫双档
# 来源：LegalTech CC v1.4.1 _support/tool/contract_sensitive_detector.py:2647-2686
# 许可：MIT, Copyright (c) 2026 whatcccup
# 仅对当前 Python worker 子进程生效，不影响父 Node 进程；不接受白名单 patch 参数。
def enforce_loopback_only():
    import socket, ipaddress
    if getattr(socket, '_contract_loopback_guard', False):
        return
    connect, connect_ex, getaddrinfo = socket.socket.connect, socket.socket.connect_ex, socket.getaddrinfo
    sendto = socket.socket.sendto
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
    socket.socket.sendto = safe_sendto
    socket.socket.connect = safe_connect
    socket.socket.connect_ex = safe_connect_ex
    socket.getaddrinfo = safe_getaddrinfo
    socket._contract_loopback_guard = True


def enforce_offline() -> None:
    """禁用 socket，任何联网尝试立即抛错 —— 从机制层面保证不外传。"""
    import socket

    def _deny(*_a, **_k):
        raise RuntimeError("离线模式已开启：本工具禁止任何网络连接")

    # 覆盖已创建 socket 的实例方法，并封死新建/连接/DNS 解析入口
    socket.socket.connect = _deny        # type: ignore[assignment]
    socket.socket.connect_ex = _deny     # type: ignore[assignment]
    socket.socket.sendto = _deny         # type: ignore[assignment]
    socket.socket = _deny                # type: ignore[assignment]
    socket.create_connection = _deny     # type: ignore[assignment]
    socket.getaddrinfo = _deny           # type: ignore[assignment]


def activate_network_guard(network_mode=None):
    mode = 'offline' if network_mode is None else network_mode
    if mode not in ('offline', 'loopback'):
        raise ValueError(f'network_mode_invalid:{mode}')
    if mode == 'offline':
        enforce_offline()
    else:
        enforce_loopback_only()
    return mode


def main():
    request = json.load(sys.stdin)
    try:
        activate_network_guard(request.get('network_mode'))
    except ValueError:
        return {'ok': False, 'code': 'network_mode_invalid', 'message': '仅允许预定义的 offline 或 loopback 网络模式'}
    mode = request.get("mode")
    if '--layout' in sys.argv or mode == 'document_layout':
        return document_layout(request)
    if mode == 'render_page':
        return render_page(request)
    if mode in ('intake_probe', 'ocr_pages'):
        import runpy
        run = runpy.run_path(str(Path(__file__).with_name("chronicle-intake.py")))["run"]
        try:
            return run(request)
        except Exception as exc:
            code = str(exc) if re.fullmatch(r"(?:ocr|intake)_[a-z0-9_]+", str(exc)) else "intake_probe_failed"
            return {"ok": False, "code": code, "message": {
                "ocr_split_at_50_pages": "每批最多识别 50 页，请分批选择",
                "ocr_language_unavailable": "缺少所选语言包，未切换语言",
                "intake_split_required": "超过十万字，请拆分材料",
            }.get(code, "处理未完成，请检查选件、页码和本机引擎")}
    if mode == 'document_page':
        import base64
        import pypdfium2 as pdfium
        try:
            with pdfium.PdfDocument(base64.b64decode(request['data'], validate=True)) as pdf:
                number = request['page']
                if not 1 <= number <= len(pdf):
                    raise ValueError('page out of range')
                with contextlib.closing(pdf[number - 1]) as page:
                    width, height = page.get_size()
                    if not (0 < width and 0 < height):
                        raise ValueError('invalid page dimensions')
                    scale = min(2, 1400 / max(width, height))
                    with contextlib.closing(page.render(scale=scale)) as bitmap:
                        bitmap.to_pil().save('page.png')
            if Path('page.png').stat().st_size > 2 * 1024 * 1024:
                return {'ok': False, 'code': 'document_image_limit', 'message': '选页图像超过 2 MiB'}
            return {'ok': True}
        except (ValueError, OSError, pdfium.PdfiumError):
            return {'ok': False, 'code': 'document_page_invalid', 'message': '无法渲染所选 PDF 页面'}
    if mode == 'watermark':
        sys.path.insert(0, str(Path(__file__).resolve().parent / 'vendor' / 'watermark'))
        try:
            from marked import process
            return process(request)
        except ImportError:
            return {'ok': False, 'code': 'material_watermark_unavailable', 'message': '水印处理组件未装配'}
        except (ValueError, KeyError, TypeError, OSError):
            return {'ok': False, 'code': 'material_watermark_invalid', 'message': '无法读取 PDF 或区域模板'}
    if mode in ("validate_review_answer", "parse_answerability", "validate_grounding", "build_collaboration"):
        try:
            import types
            rev_dir = Path(__file__).resolve().parent / "upstream" / "review-collab-ref"
            if "review_graph" not in sys.modules:
                pkg = types.ModuleType("review_graph")
                pkg.__path__ = [str(rev_dir)]
                pkg.__package__ = "review_graph"
                sys.modules["review_graph"] = pkg
            from review_graph.review_contract import validate_review_answer
            from review_graph.answerability import parse_decision
            from review_graph.review_collaboration import (
                build_collaboration, review_appendix, validate_grounding, source_reference,
            )
            contexts = request["contexts"]
            if mode == "validate_review_answer":
                result = validate_review_answer(request["answer"], contexts)
            elif mode == "parse_answerability":
                result = parse_decision(request["content"], contexts, question=request["question"])
                result["amount_calculations_checked"] = False
                result["lawyer_review_required"] = True
                if result["decision"] != "supported":
                    result["rejection"] = "SourceRejection"
            elif mode == "validate_grounding":
                output = request["output"]
                validate_grounding(output, contexts)
                result = {"bound": "grounding_version" in output,
                          "references": [source_reference(contexts, i + 1) for i in range(len(contexts))]}
            else:
                specialists = request.get("specialists")
                if specialists is None:
                    from review_graph import review_agents
                    # This worker handles one request. Reuse the rule agents with versioned citations.
                    review_agents.source_reference = source_reference
                    specialists = {name: agent().run(request["question"], contexts) for name, agent in (
                        ("facts", review_agents.FactAgent), ("evidence", review_agents.EvidenceAgent),
                        ("contradiction", review_agents.ContradictionAgent))}
                result = build_collaboration(contexts, specialists)
                result["appendix"] = review_appendix(result)
            return {"ok": True, "result": result}
        except Exception as exc:
            return {"ok": False, "code": "review_contract_invalid",
                    "message": f"引用契约校验失败 {type(exc).__name__}: {exc}"}
    if request.get('mode') in ('profile', 'rows', 'search'):
        try:
            return electronic_csv(request)
        except (ValueError, OSError, csv.Error):
            return {'ok': False, 'code': 'electronic_csv_invalid', 'message': 'CSV 无法读取或编码错误'}
    if request.get('mode') == 'law-review':
        import types
        rev_dir = Path(__file__).resolve().parent / "upstream" / "review-collab-ref"
        if "review_graph" not in sys.modules:
            pkg = types.ModuleType("review_graph")
            pkg.__path__ = [str(rev_dir)]
            pkg.__package__ = "review_graph"
            sys.modules["review_graph"] = pkg
        from review_graph.review_agents import LawReviewCoordinator
        try:
            return {'ok': True, 'output': LawReviewCoordinator(request.get('caseType')).run(request)}
        except Exception as exc:
            return {'ok': False, 'code': 'review_node_failed', 'message': str(exc)}
    if request.get('mode') == 'citation_extract':
        if 'texts' in request:
            results = [citation_extract(dict(request, text=text)) for text in request['texts']]
            failure = next((row for row in results if not row['ok']), None)
            return failure if failure else {'ok': True, 'stories': results}
        return citation_extract(request)
    tessdata = Path(request['tessdata'])
    if not all((tessdata / (lang + '.traineddata')).is_file() for lang in ('chi_sim', 'eng')):
        return {'ok': False, 'code': 'intake_ocr_language_missing', 'resourcePath': str(tessdata),
                'message': f'本机OCR简体中文或英文模型缺失（离线资源目录：{tessdata}），请修复安装；未回退其他语言或联网模型'}
    sys.path.insert(0, str(Path(request['documentRoot']).parent))
    import pytesseract
    pytesseract.pytesseract.tesseract_cmd = request['executable']
    # Windows Tesseract writes --list-langs' path header in the active ANSI page.
    # Keep that public query ASCII while loading the same explicitly selected models.
    os.chdir(tessdata.parent)
    os.environ['TESSDATA_PREFIX'] = 'tessdata'
    with contextlib.redirect_stdout(sys.stderr):
        from document.ocr.router import OCRRouter
        router = OCRRouter()
        # K0080 页级路由：request.pages（原页号数组，1-based）给出时只跑所选页——
        source = request['source']
        selected_pages = request.get('pages') if Path(source).suffix.lower() == '.pdf' else None
        options = {}
        if selected_pages is not None:
            if not selected_pages or len(selected_pages) > 500 or any(type(n) is not int or n < 1 for n in selected_pages):
                return {'ok': False, 'code': 'intake_ocr_pages_out_of_range', 'message': '所选页超出 PDF 实际范围'}
            selected_pages = sorted(set(selected_pages))
            options = {'pages': selected_pages, 'language': 'chi_sim+eng',
                       'dpi': 300 if request.get('pdfMode') == 'local' else
                       (150 if request.get('renderScale') == 1.5 else 200)}
        result = router.process(source, profile_name='browser_local', **options)
    if not result.text.strip() and not (selected_pages and result.pages):
        return {'ok': False, 'code': 'intake_ocr_empty', 'message': '本机OCR未识别到可用文字，请核对清晰度、方向和语言后重试；原文未替换'}
    if len(result.text) > 100000:
        return {'ok': False, 'code': 'intake_document_text_too_long', 'message': '提取文字超过10万字，请拆分文档后重试；原文未替换'}
    if selected_pages is not None:
        page_results = [{'page': page['page_number'],
                         'text': '\n'.join(str(block.get('text', '')) for block in page.get('blocks', [])).strip(),
                         'confidence': page.get('confidence'), 'dpi': page.get('dpi'), 'language': page.get('language'),
                         'error': page.get('error'), 'engine': result.engine}
                        for page in result.pages]
        merged_text = '\n\n'.join(page['text'] for page in page_results if page['text'])
        return {'ok': True, 'text': merged_text, 'engine': result.engine,
                'pages': len(selected_pages), 'pages_detail': page_results,
                'pages_structure': result.pages, 'pages_payload': result.pages,
                'parser_version': parserVersion(result)}
    # P01-W13 结构层：OCR 文本主流程不动，仅追加 pages/blocks 坐标原样透传与解析版本标注。
    # P07-W14（A0385）：同页级结构以 pages_payload 别名透传（页尺寸/旋转 + token/blocks），
    # 不改 pages 数量字段与 OCR 引擎。
    return {'ok': True, 'text': result.text, 'engine': result.engine, 'pages': len(result.pages) or 1,
            'pages_structure': result.pages, 'pages_payload': result.pages, 'parser_version': parserVersion(result)}


if __name__ == '__main__':
    try:
        response = main()
    except Exception:
        response = {'ok': False, 'code': 'intake_ocr_failed', 'message': '本机OCR运行环境或文档解析失败，请核对源文件及安装；未调用联网模型'}
    print(json.dumps(response, ensure_ascii=False))
    raise SystemExit(0 if response['ok'] else 1)
