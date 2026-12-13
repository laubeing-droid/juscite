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


def main():
    request = json.load(sys.stdin)
    mode = request.get("mode")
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
            sys.path.insert(0, str(Path(__file__).resolve().parent / "upstream"))
            from vendor-registry.review_contract import validate_review_answer
            from vendor-registry.answerability import parse_decision
            from vendor-registry.review_collaboration import (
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
                    from vendor-registry import review_agents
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
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from upstream.vendor-registry.review_agents import LawReviewCoordinator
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
        return {'ok': False, 'code': 'intake_ocr_language_missing', 'message': '本机OCR简体中文或英文模型缺失，请修复安装；未回退其他语言或联网模型'}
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
        # 用 pypdfium2 把所选页拆成临时 PDF 再走现 OCRRouter（接口按页适配，引擎不动），
        # 返回体按原页号合并。
        pages = request.get('pages')
        source = request['source']
        selected_pages = None
        if pages and Path(source).suffix.lower() == '.pdf':
            numbers = sorted({int(number) for number in pages if int(number) >= 1})
            if numbers:
                import pypdfium2 as pdfium
                document = pdfium.PdfDocument(source)
                total = len(document)
                in_range = [number for number in numbers if number <= total]
                if not in_range:
                    return {'ok': False, 'code': 'intake_ocr_pages_out_of_range', 'message': '所选页超出 PDF 实际页数；未识别'}
                reduced = pdfium.PdfDocument.new()
                reduced.import_pages(document, pages=[number - 1 for number in in_range])
                temp_source = str(Path(source).with_name('selected-pages.pdf'))
                reduced.save(temp_source)
                reduced.close()
                document.close()
                source = temp_source
                selected_pages = in_range
        result = router.process(source, profile_name='browser_local')
    if not result.text.strip():
        return {'ok': False, 'code': 'intake_ocr_empty', 'message': '本机OCR未识别到可用文字，请核对清晰度、方向和语言后重试；原文未替换'}
    if len(result.text) > 100000:
        return {'ok': False, 'code': 'intake_document_text_too_long', 'message': '提取文字超过10万字，请拆分文档后重试；原文未替换'}
    if selected_pages is not None:
        # 页级返回体：router 结果的 page_number 是拆后序号，映射回原页号；
        # 逐页文本从 blocks 拼（router 的 pages[].blocks 带 text）。
        page_results = [{'page': selected_pages[index] if index < len(selected_pages) else index + 1,
                         'text': '\n'.join(str(block.get('text', '')) for block in page.get('blocks', [])).strip(),
                         'engine': result.engine}
                        for index, page in enumerate(result.pages or [])]
        merged_text = '\n\n'.join(page['text'] for page in page_results if page['text'])
        if not merged_text.strip():
            return {'ok': False, 'code': 'intake_ocr_empty', 'message': '所选页本机OCR未识别到可用文字，请核对清晰度、方向和语言后重试；原文未替换'}
        return {'ok': True, 'text': merged_text, 'engine': result.engine,
                'pages': len(selected_pages), 'pages_detail': page_results,
                'pages_structure': result.pages, 'parser_version': parserVersion(result)}
    # P01-W13 结构层：OCR 文本主流程不动，仅追加 pages/blocks 坐标原样透传与解析版本标注。
    return {'ok': True, 'text': result.text, 'engine': result.engine, 'pages': len(result.pages) or 1,
            'pages_structure': result.pages, 'parser_version': parserVersion(result)}


try:
    response = main()
except Exception:
    response = {'ok': False, 'code': 'intake_ocr_failed', 'message': '本机OCR运行环境或文档解析失败，请核对源文件及安装；未调用联网模型'}
print(json.dumps(response, ensure_ascii=False))
raise SystemExit(0 if response['ok'] else 1)
