"""Use the existing bundled OCR router with an explicitly local Tesseract closure."""
import json
import contextlib
import os
from pathlib import Path
import sys


def parserVersion(result):
    # P01-W13 结构层：解析版本标注取现 OCRRouter 自报版本（profile:engine:engine_version）。
    return 'ocr-router/%s:%s:%s' % (result.profile or 'default', result.engine or 'unknown', result.engine_version or '0')


def main():
    request = json.load(sys.stdin)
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
