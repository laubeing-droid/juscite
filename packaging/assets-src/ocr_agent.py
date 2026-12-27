#!/usr/bin/env python3
"""
Juscite OCR Agent - 独立 OCR Agent 能力入口

用法：
  python3 ocr_agent.py scan <file_path>              # 对单文件执行 OCR
  python3 ocr_agent.py batch <dir_path>               # 批量 OCR 目录下所有文件
  python3 ocr_agent.py pipeline <file_path>            # 完整文处流水线（intake→OCR→LDIR）
  python3 ocr_agent.py engines                         # 列出可用 OCR 引擎
  python3 ocr_agent.py auto <file_path>                # 自动判断是否需要 OCR，按需执行
"""

import json
import os
from pathlib import Path
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from document.common import BATCH_OCR_SUFFIXES, DOCX_SUFFIXES, TEXT_SUFFIXES, read_docx_text  # noqa: E402

_TEXT_SUFFIXES = TEXT_SUFFIXES
_read_docx_text = read_docx_text


def _read_text_layer(path: Path) -> dict:
    """非 OCR 直接读取：PDF 走 MinerUAdapter，纯文本按白名单编码读。"""
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        from document.parser.mineru_adapter import MinerUAdapter
        adapter = MinerUAdapter()
        parsed = adapter.parse_pdf(str(path))
        engine = (parsed.structured_json.get("parser") or {}).get("engine", "pypdfium2_fallback")
        if parsed.success and (parsed.markdown or "").strip():
            return {
                "success": True, "text": parsed.markdown, "markdown": parsed.markdown,
                "engine": engine, "confidence": 0.9, "ocr_performed": False, "parser": engine,
                "downgrade": "MinerU 未安装，实际 pypdfium2 兜底" if not adapter.is_available() else "",
            }
        return {"success": False, "error": parsed.error or "PDF 文本层解析失败", "engine": engine, "ocr_performed": False}
    if suffix in TEXT_SUFFIXES:
        for enc in ("utf-8", "utf-8-sig", "gbk", "gb18030"):
            try:
                text = path.read_text(encoding=enc)
                return {"success": True, "text": text, "markdown": text, "engine": f"direct_read({enc})", "confidence": 1.0, "ocr_performed": False}
            except (UnicodeDecodeError, OSError):
                continue
        return {"success": False, "error": "文本文件解码失败", "engine": "direct_read"}
    return {"success": False, "error": f"不支持直接读取的类型: {suffix or '(无后缀)'}", "engine": "none"}


def _docx_payload(file_path: str, text: str, file_type: str = "") -> dict:
    payload = {"success": True, "text": text, "file_path": file_path, "engine": "python-docx", "confidence": 0.95, "ocr_performed": False}
    if file_type:
        payload["file_type"] = file_type
    return payload


def _run_ocr_payload(file_path: str, profile: str, *, file_type: str = "", engine_prefix: str = "", include_detail: bool = False) -> dict:
    from document.ocr.router import OCRRouter
    ocr = OCRRouter()
    result = ocr.process(file_path, profile_name=profile)
    if not result.text:
        err = {"success": False, "file_path": file_path, "error": "OCR 未识别到文本"}
        if include_detail:
            err.update(available_engines=ocr.get_available_engines(), file_type=file_type)
        return err
    payload = {
        "success": True, "text": result.text, "file_path": file_path,
        "engine": f"{engine_prefix}{result.engine}", "confidence": result.confidence, "ocr_performed": True,
    }
    if include_detail:
        payload.update(
            markdown=result.markdown, file_type=file_type, processing_time_ms=result.processing_time_ms,
            blocks_count=len(result.blocks), pages_count=len(result.pages), profile=profile,
        )
    return payload


def scan_file(file_path: str, profile: str = "fast_local_ocr") -> dict:
    """对单个文件执行 OCR 或文本层直读识别。"""
    from document.intake.router import DocumentIntakeRouter
    path = Path(file_path)
    if not path.exists():
        return {"success": False, "error": f"文件不存在: {file_path}"}
    decision = DocumentIntakeRouter().route(str(path))
    ftype = decision.detected_type.value
    if path.suffix.lower() in DOCX_SUFFIXES:
        if text := read_docx_text(path):
            return _docx_payload(file_path, text, ftype)
    if not decision.ocr_required:
        direct = _read_text_layer(path)
        if direct.get("success"):
            direct.update(file_path=file_path, file_type=ftype)
            return direct
        return {"success": False, "file_path": file_path, "file_type": ftype,
                "error": direct.get("error", "直接读取失败"), "engine": direct.get("engine", "none"), "ocr_performed": False}
    return _run_ocr_payload(str(path), profile, file_type=ftype, include_detail=True)


def batch_scan(directory: str, profile: str = "fast_local_ocr") -> list:
    """批量 OCR 目录下所有可识别的文件。"""
    dir_path = Path(directory)
    if not dir_path.exists():
        return [{"success": False, "error": f"目录不存在: {directory}"}]
    return [scan_file(str(f), profile) for f in sorted(dir_path.iterdir()) if f.is_file() and f.suffix.lower() in BATCH_OCR_SUFFIXES]


def pipeline(file_path: str) -> dict:
    """完整文档处理流水线：intake → OCR → LDIR → 结构化输出。"""
    path = Path(file_path)
    if not path.exists():
        return {"success": False, "error": f"文件不存在: {file_path}"}
    from document.pipeline import DocumentPipeline
    job_dir, seq = path.parent / f"ocr-pipeline-{path.stem}", 1
    while job_dir.exists():
        seq += 1
        job_dir = path.parent / f"ocr-pipeline-{path.stem}-{seq}"
    job_dir.mkdir(parents=True, exist_ok=True)
    return DocumentPipeline().process(str(path), matter_id="standalone", matter_dir=job_dir)


def auto_ocr(file_path: str) -> dict:
    """自动判断文件是否需要 OCR，按需执行。"""
    from document.intake.router import DocumentIntakeRouter
    path = Path(file_path)
    if not path.exists():
        return {"success": False, "error": f"文件不存在: {file_path}"}
    decision = DocumentIntakeRouter().route(str(path))
    if not decision.ocr_required:
        direct = _read_text_layer(path)
        if direct.get("success"):
            direct["file_path"] = file_path
            return direct
        if text := read_docx_text(path):
            return _docx_payload(file_path, text)
        fallback = _run_ocr_payload(str(path), "fast_local_ocr", engine_prefix="ocr_fallback:")
        if fallback.get("success"):
            return fallback
        return {"success": False, "file_path": file_path, "error": direct.get("error") or "无法提取文本内容"}
    return _run_ocr_payload(str(path), "fast_local_ocr")


def list_engines() -> dict:
    """列出当前环境可用的 OCR 引擎。"""
    from document.ocr.router import OCRRouter
    ocr = OCRRouter()
    return {"success": True, "engines": {"registered": list(ocr.adapters.keys()), "available": ocr.get_available_engines()}}


def _summarize_batch(results: list) -> dict:
    ok_count = sum(1 for item in results if item.get("success"))
    return {
        "success": bool(results) and all(item.get("success") for item in results),
        "any_success": any(item.get("success") for item in results),
        "count": len(results),
        "ok_count": ok_count,
        "failed_count": len(results) - ok_count,
        "partial": 0 < ok_count < len(results),
        "results": results,
    }


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    command = sys.argv[1]
    if command in ("scan", "batch", "pipeline", "auto") and len(sys.argv) < 3:
        usage = {
            "scan": "用法: python3 ocr_agent.py scan <file_path> [profile]",
            "batch": "用法: python3 ocr_agent.py batch <dir_path> [profile]",
            "pipeline": "用法: python3 ocr_agent.py pipeline <file_path>",
            "auto": "用法: python3 ocr_agent.py auto <file_path>",
        }[command]
        print(usage)
        sys.exit(1)
    if command == "scan":
        result = scan_file(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "fast_local_ocr")
    elif command == "batch":
        result = _summarize_batch(batch_scan(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "fast_local_ocr"))
    elif command == "pipeline":
        result = pipeline(sys.argv[2])
    elif command == "auto":
        result = auto_ocr(sys.argv[2])
    elif command == "engines":
        result = list_engines()
    else:
        print(f"未知命令: {command}\n{__doc__}")
        sys.exit(1)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
