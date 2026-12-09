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
        result = router.process(request['source'], profile_name='browser_local')
    if not result.text.strip():
        return {'ok': False, 'code': 'intake_ocr_empty', 'message': '本机OCR未识别到可用文字，请核对清晰度、方向和语言后重试；原文未替换'}
    if len(result.text) > 100000:
        return {'ok': False, 'code': 'intake_document_text_too_long', 'message': '提取文字超过10万字，请拆分文档后重试；原文未替换'}
    # P01-W13 结构层：OCR 文本主流程不动，仅追加 pages/blocks 坐标原样透传与解析版本标注。
    return {'ok': True, 'text': result.text, 'engine': result.engine, 'pages': len(result.pages) or 1,
            'pages_structure': result.pages, 'parser_version': parserVersion(result)}


try:
    response = main()
except Exception:
    response = {'ok': False, 'code': 'intake_ocr_failed', 'message': '本机OCR运行环境或文档解析失败，请核对源文件及安装；未调用联网模型'}
print(json.dumps(response, ensure_ascii=False))
raise SystemExit(0 if response['ok'] else 1)
