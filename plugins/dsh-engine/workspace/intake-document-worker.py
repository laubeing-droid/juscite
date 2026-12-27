"""Use the existing bundled OCR router with an explicitly local Tesseract closure."""
import contextlib
import csv
import json
import os
import re
import sys
import types
from pathlib import Path

_LIB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'materials-lib')
if _LIB_DIR not in sys.path:
    sys.path.insert(0, _LIB_DIR)

from intake_worker_helpers import (  # noqa: E402
    CHINESE_CITATIONS, EU_CITATIONS, activate_network_guard, citation_extract,
    document_layout, electronic_csv, enforce_loopback_only, enforce_offline, render_page,
)


def parserVersion(result):
    return 'ocr-router/%s:%s:%s' % (result.profile or 'default', result.engine or 'unknown', result.engine_version or '0')


def _ensure_review_pkg():
    if 'review_graph' not in sys.modules:
        pkg = types.ModuleType('review_graph')
        pkg.__path__ = [str(Path(__file__).resolve().parent / 'upstream' / 'review-collab-ref')]
        pkg.__package__ = 'review_graph'
        sys.modules['review_graph'] = pkg


def _handle_intake_probe(request):
    import runpy
    run = runpy.run_path(str(Path(__file__).with_name('chronicle-intake.py')))['run']
    try:
        return run(request)
    except Exception as exc:
        code = str(exc) if re.fullmatch(r'(?:ocr|intake)_[a-z0-9_]+', str(exc)) else 'intake_probe_failed'
        return {'ok': False, 'code': code, 'message': {
            'ocr_split_at_50_pages': '每批最多识别 50 页，请分批选择',
            'ocr_language_unavailable': '缺少所选语言包，未切换语言',
            'intake_split_required': '超过十万字，请拆分材料',
        }.get(code, '处理未完成，请检查选件、页码和本机引擎')}


def _handle_document_page(request):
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
                with contextlib.closing(page.render(scale=min(2, 1400 / max(width, height)))) as bitmap:
                    bitmap.to_pil().save('page.png')
        if Path('page.png').stat().st_size > 2 * 1024 * 1024:
            return {'ok': False, 'code': 'document_image_limit', 'message': '选页图像超过 2 MiB'}
        return {'ok': True}
    except (ValueError, OSError, pdfium.PdfiumError):
        return {'ok': False, 'code': 'document_page_invalid', 'message': '无法渲染所选 PDF 页面'}


def _handle_review_contract(request, mode):
    try:
        _ensure_review_pkg()
        from review_graph.review_contract import validate_review_answer
        from review_graph.answerability import parse_decision
        from review_graph.review_collaboration import build_collaboration, review_appendix, validate_grounding, source_reference
        contexts = request['contexts']
        if mode == 'validate_review_answer':
            result = validate_review_answer(request['answer'], contexts)
        elif mode == 'parse_answerability':
            result = parse_decision(request['content'], contexts, question=request['question'])
            result['amount_calculations_checked'] = False
            result['lawyer_review_required'] = True
            if result['decision'] != 'supported':
                result['rejection'] = 'SourceRejection'
        elif mode == 'validate_grounding':
            output = request['output']
            validate_grounding(output, contexts)
            result = {'bound': 'grounding_version' in output, 'references': [source_reference(contexts, i + 1) for i in range(len(contexts))]}
        else:
            specialists = request.get('specialists')
            if specialists is None:
                from review_graph import review_agents
                review_agents.source_reference = source_reference
                specialists = {n: a().run(request['question'], contexts) for n, a in (
                    ('facts', review_agents.FactAgent), ('evidence', review_agents.EvidenceAgent),
                    ('contradiction', review_agents.ContradictionAgent))}
            result = build_collaboration(contexts, specialists)
            result['appendix'] = review_appendix(result)
        return {'ok': True, 'result': result}
    except Exception as exc:
        return {'ok': False, 'code': 'review_contract_invalid', 'message': f'引用契约校验失败 {type(exc).__name__}: {exc}'}


def _handle_ocr_router(request):
    tessdata = Path(request['tessdata'])
    if not all((tessdata / (lang + '.traineddata')).is_file() for lang in ('chi_sim', 'eng')):
        return {'ok': False, 'code': 'intake_ocr_language_missing', 'resourcePath': str(tessdata),
                'message': f'本机OCR简体中文或英文模型缺失（离线资源目录：{tessdata}），请修复安装；未回退其他语言或联网模型'}
    sys.path.insert(0, str(Path(request['documentRoot']).parent))
    import pytesseract
    pytesseract.pytesseract.tesseract_cmd = request['executable']
    os.chdir(tessdata.parent)
    os.environ['TESSDATA_PREFIX'] = 'tessdata'
    with contextlib.redirect_stdout(sys.stderr):
        from document.ocr.router import OCRRouter
        source = request['source']
        selected_pages = request.get('pages') if Path(source).suffix.lower() == '.pdf' else None
        options = {}
        if selected_pages is not None:
            if not selected_pages or len(selected_pages) > 500 or any(type(n) is not int or n < 1 for n in selected_pages):
                return {'ok': False, 'code': 'intake_ocr_pages_out_of_range', 'message': '所选页超出 PDF 实际范围'}
            selected_pages = sorted(set(selected_pages))
            options = {'pages': selected_pages, 'language': 'chi_sim+eng',
                       'dpi': 300 if request.get('pdfMode') == 'local' else (150 if request.get('renderScale') == 1.5 else 200)}
        result = OCRRouter().process(source, profile_name='browser_local', **options)
    if not result.text.strip() and not (selected_pages and result.pages):
        return {'ok': False, 'code': 'intake_ocr_empty', 'message': '本机OCR未识别到可用文字，请核对清晰度、方向和语言后重试；原文未替换'}
    if len(result.text) > 100000:
        return {'ok': False, 'code': 'intake_document_text_too_long', 'message': '提取文字超过10万字，请拆分文档后重试；原文未替换'}
    if selected_pages is not None:
        page_results = [{'page': p['page_number'], 'text': '\n'.join(str(b.get('text', '')) for b in p.get('blocks', [])).strip(),
                         'confidence': p.get('confidence'), 'dpi': p.get('dpi'), 'language': p.get('language'),
                         'error': p.get('error'), 'engine': result.engine} for p in result.pages]
        return {'ok': True, 'text': '\n\n'.join(p['text'] for p in page_results if p['text']), 'engine': result.engine,
                'pages': len(selected_pages), 'pages_detail': page_results, 'pages_structure': result.pages,
                'pages_payload': result.pages, 'parser_version': parserVersion(result)}
    return {'ok': True, 'text': result.text, 'engine': result.engine, 'pages': len(result.pages) or 1,
            'pages_structure': result.pages, 'pages_payload': result.pages, 'parser_version': parserVersion(result)}


def main():
    request = json.load(sys.stdin)
    try:
        activate_network_guard(request.get('network_mode'))
    except ValueError:
        return {'ok': False, 'code': 'network_mode_invalid', 'message': '仅允许预定义的 offline 或 loopback 网络模式'}
    mode = request.get('mode')
    if '--layout' in sys.argv or mode == 'document_layout':
        return document_layout(request)
    if mode == 'render_page':
        return render_page(request)
    if mode in ('intake_probe', 'ocr_pages'):
        return _handle_intake_probe(request)
    if mode == 'document_page':
        return _handle_document_page(request)
    if mode == 'watermark':
        sys.path.insert(0, str(Path(__file__).resolve().parent / 'vendor' / 'watermark'))
        try:
            from marked import process
            return process(request)
        except ImportError:
            return {'ok': False, 'code': 'material_watermark_unavailable', 'message': '水印处理组件未装配'}
        except (ValueError, KeyError, TypeError, OSError):
            return {'ok': False, 'code': 'material_watermark_invalid', 'message': '无法读取 PDF 或区域模板'}
    if mode in ('validate_review_answer', 'parse_answerability', 'validate_grounding', 'build_collaboration'):
        return _handle_review_contract(request, mode)
    if mode in ('profile', 'rows', 'search'):
        try:
            return electronic_csv(request)
        except (ValueError, OSError, csv.Error):
            return {'ok': False, 'code': 'electronic_csv_invalid', 'message': 'CSV 无法读取或编码错误'}
    if mode == 'law-review':
        _ensure_review_pkg()
        from review_graph.review_agents import LawReviewCoordinator
        try:
            return {'ok': True, 'output': LawReviewCoordinator(request.get('caseType')).run(request)}
        except Exception as exc:
            return {'ok': False, 'code': 'review_node_failed', 'message': str(exc)}
    if mode == 'citation_extract':
        if 'texts' in request:
            results = [citation_extract(dict(request, text=t)) for t in request['texts']]
            return next((r for r in results if not r['ok']), None) or {'ok': True, 'stories': results}
        return citation_extract(request)
    return _handle_ocr_router(request)


if __name__ == '__main__':
    try:
        response = main()
    except Exception:
        response = {'ok': False, 'code': 'intake_ocr_failed', 'message': '本机OCR运行环境或文档解析失败，请核对源文件及安装；未调用联网模型'}
    print(json.dumps(response, ensure_ascii=False))
    raise SystemExit(0 if response['ok'] else 1)
