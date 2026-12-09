#!/usr/bin/env python3
"""
Juscite OCR Agent - 独立 OCR Agent 能力入口

可作为独立脚本运行，也可被其他 Agent 系统集成。
自动检测文件类型，选择最优 OCR 引擎，返回结构化识别结果。

用法：
  python3 ocr_agent.py scan <file_path>              # 对单文件执行 OCR
  python3 ocr_agent.py batch <dir_path>               # 批量 OCR 目录下所有文件
  python3 ocr_agent.py pipeline <file_path>            # 完整文处流水线（intake→OCR→LDIR）
  python3 ocr_agent.py engines                         # 列出可用 OCR 引擎
  python3 ocr_agent.py auto <file_path>                # 自动判断是否需要 OCR，按需执行
"""

import sys
import json
import os
from pathlib import Path

# 确保当前包可导入
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# 允许不经 OCR 直接 read_text 的纯文本后缀；其余类型禁止 read_text 读二进制
_TEXT_SUFFIXES = {".txt", ".md", ".markdown", ".csv", ".json", ".xml", ".html", ".htm", ".log", ".eml"}


def _read_docx_text(path: Path) -> str:
    """python-docx 提取正文文本；失败返回空串。"""
    try:
        from docx import Document
        doc = Document(str(path))
        return "\n".join(p.text for p in doc.paragraphs if p.text.strip())
    except Exception:
        return ""


def _read_text_layer(path: Path) -> dict:
    """
    非 OCR 直接读取，按 PDF/OOXML/纯文本显式分派：
    - PDF 调 MinerUAdapter（其实际 PDFium fallback），禁止 read_text 读二进制；
    - 纯文本白名单逐编码 read_text；
    - 其余返回具名失败。
    """
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        from document.parser.mineru_adapter import MinerUAdapter
        adapter = MinerUAdapter()
        parsed = adapter.parse_pdf(str(path))
        engine = (parsed.structured_json.get("parser") or {}).get("engine", "pypdfium2_fallback")
        if parsed.success and (parsed.markdown or "").strip():
            return {
                "success": True,
                "text": parsed.markdown,
                "markdown": parsed.markdown,
                "engine": engine,
                "confidence": 0.9,
                "ocr_performed": False,
                "parser": engine,
                "downgrade": "MinerU 未安装，实际 pypdfium2 兜底" if not adapter.is_available() else "",
            }
        return {
            "success": False,
            "error": parsed.error or "PDF 文本层解析失败",
            "engine": engine,
            "ocr_performed": False,
        }
    if suffix in _TEXT_SUFFIXES:
        for enc in ("utf-8", "utf-8-sig", "gbk", "gb18030"):
            try:
                text = path.read_text(encoding=enc)
                return {
                    "success": True,
                    "text": text,
                    "markdown": text,
                    "engine": f"direct_read({enc})",
                    "confidence": 1.0,
                    "ocr_performed": False,
                }
            except (UnicodeDecodeError, OSError):
                continue
        return {"success": False, "error": "文本文件解码失败", "engine": "direct_read"}
    return {"success": False, "error": f"不支持直接读取的类型: {suffix or '(无后缀)'}", "engine": "none"}


def scan_file(file_path: str, profile: str = "fast_local_ocr") -> dict:
    """
    对单个文件执行 OCR 识别。

    Args:
        file_path: 文件路径（支持 PDF、PNG、JPG、BMP、TIFF 等）
        profile: OCR profile（fast_local_ocr / legal_pdf_parser / complex_document / browser_local）

    Returns:
        dict: 包含 text、engine、confidence、blocks 等信息的结构化结果
    """
    from document.ocr.router import OCRRouter
    from document.intake.router import DocumentIntakeRouter

    path = Path(file_path)
    if not path.exists():
        return {"success": False, "error": f"文件不存在: {file_path}"}

    # 自动判断是否需要 OCR
    intake = DocumentIntakeRouter()
    decision = intake.route(str(path))

    # DOCX 特殊处理：python-docx 直接读正文；失败兜底走 OCR
    if path.suffix.lower() in {".docx", ".doc"}:
        text_content = _read_docx_text(path)
        if text_content:
            return {
                "success": True,
                "text": text_content,
                "file_path": file_path,
                "file_type": decision.detected_type.value,
                "engine": "python-docx",
                "confidence": 0.95,
                "ocr_performed": False,
            }

    if not decision.ocr_required:
        # 非 OCR 分支：PDF/OOXML/纯文本显式分派，PDF 不 read_text
        direct = _read_text_layer(path)
        if direct.get("success"):
            direct.update({
                "file_path": file_path,
                "file_type": decision.detected_type.value,
            })
            return direct
        return {
            "success": False,
            "file_path": file_path,
            "file_type": decision.detected_type.value,
            "error": direct.get("error", "直接读取失败"),
            "engine": direct.get("engine", "none"),
            "ocr_performed": False,
        }

    # 执行 OCR
    ocr = OCRRouter()
    result = ocr.process(str(path), profile_name=profile)

    if not result.text:
        return {
            "success": False,
            "file_path": file_path,
            "error": "OCR 未识别到文本",
            "available_engines": ocr.get_available_engines(),
            "file_type": decision.detected_type.value,
        }

    return {
        "success": True,
        "text": result.text,
        "markdown": result.markdown,
        "file_path": file_path,
        "file_type": decision.detected_type.value,
        "engine": result.engine,
        "confidence": result.confidence,
        "processing_time_ms": result.processing_time_ms,
        "blocks_count": len(result.blocks),
        "pages_count": len(result.pages),
        "ocr_performed": True,
        "profile": profile,
    }


def batch_scan(directory: str, profile: str = "fast_local_ocr") -> list:
    """
    批量 OCR 目录下所有可识别的文件。

    支持的格式：pdf, png, jpg, jpeg, bmp, tiff, tif, webp
    """
    supported = {".pdf", ".png", ".jpg", ".jpeg", ".bmp", ".tiff", ".tif", ".webp"}
    dir_path = Path(directory)
    if not dir_path.exists():
        return [{"success": False, "error": f"目录不存在: {directory}"}]

    results = []
    for f in sorted(dir_path.iterdir()):
        if f.is_file() and f.suffix.lower() in supported:
            result = scan_file(str(f), profile)
            results.append(result)

    return results


def pipeline(file_path: str) -> dict:
    """
    完整文档处理流水线：intake → OCR → LDIR → 结构化输出。

    适合需要结构化文档表示（带分块、坐标、置信度）的场景。
    """
    path = Path(file_path)
    if not path.exists():
        return {"success": False, "error": f"文件不存在: {file_path}"}

    from document.pipeline import DocumentPipeline

    # 每个任务用独立 matter_dir 子目录，避免同名文件互相覆盖
    job_dir = path.parent / f"ocr-pipeline-{path.stem}"
    seq = 1
    while job_dir.exists():
        seq += 1
        job_dir = path.parent / f"ocr-pipeline-{path.stem}-{seq}"
    job_dir.mkdir(parents=True, exist_ok=True)

    pipeline_runner = DocumentPipeline()
    result = pipeline_runner.process(
        str(path),
        matter_id="standalone",
        matter_dir=job_dir,
    )
    return result


def auto_ocr(file_path: str) -> dict:
    """
    自动判断文件是否需要 OCR，按需执行。

    - 有文本层的 PDF/文本文件 → 直接读取
    - 扫描 PDF/图片 → 自动 OCR
    - 已有文本层但文本提取失败 → 兜底 OCR
    """
    path = Path(file_path)
    if not path.exists():
        return {"success": False, "error": f"文件不存在: {file_path}"}

    from document.intake.router import DocumentIntakeRouter
    from document.ocr.router import OCRRouter

    intake = DocumentIntakeRouter()
    decision = intake.route(str(path))

    if not decision.ocr_required:
        # 非 OCR 分支：PDF/OOXML/纯文本显式分派，禁止 read_text 读二进制
        direct = _read_text_layer(path)
        if direct.get("success"):
            direct["file_path"] = file_path
            return direct

        # DOCX 兜底（intake 未识别出的 OOXML）
        text = _read_docx_text(path)
        if text:
            return {
                "success": True,
                "text": text,
                "file_path": file_path,
                "engine": "python-docx",
                "confidence": 0.95,
                "ocr_performed": False,
            }

        # 兜底 OCR
        ocr = OCRRouter()
        result = ocr.process(str(path), profile_name="fast_local_ocr")
        if result.text:
            return {
                "success": True,
                "text": result.text,
                "file_path": file_path,
                "engine": f"ocr_fallback:{result.engine}",
                "confidence": result.confidence,
                "ocr_performed": True,
            }

        return {"success": False, "file_path": file_path, "error": direct.get("error") or "无法提取文本内容"}

    # 需要 OCR
    ocr = OCRRouter()
    result = ocr.process(str(path), profile_name="fast_local_ocr")
    if result.text:
        return {
            "success": True,
            "text": result.text,
            "file_path": file_path,
            "engine": result.engine,
            "confidence": result.confidence,
            "ocr_performed": True,
        }

    return {"success": False, "file_path": file_path, "error": "OCR 未识别到文本"}


def list_engines() -> dict:
    """列出当前环境可用的 OCR 引擎"""
    from document.ocr.router import OCRRouter
    ocr = OCRRouter()
    available = ocr.get_available_engines()
    return {
        "success": True,
        "engines": {
            "registered": list(ocr.adapters.keys()),
            "available": available,
        },
    }


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)

    command = sys.argv[1]

    if command == "scan":
        if len(sys.argv) < 3:
            print("用法: python3 ocr_agent.py scan <file_path> [profile]")
            sys.exit(1)
        profile = sys.argv[3] if len(sys.argv) > 3 else "fast_local_ocr"
        result = scan_file(sys.argv[2], profile)

    elif command == "batch":
        if len(sys.argv) < 3:
            print("用法: python3 ocr_agent.py batch <dir_path> [profile]")
            sys.exit(1)
        profile = sys.argv[3] if len(sys.argv) > 3 else "fast_local_ocr"
        results = batch_scan(sys.argv[2], profile)
        ok_count = sum(1 for item in results if item.get("success"))
        # 逐件状态数组 + all/any 汇总：全失败不再报 success:true，部分失败标 partial
        result = {
            "success": bool(results) and all(item.get("success") for item in results),
            "any_success": any(item.get("success") for item in results),
            "count": len(results),
            "ok_count": ok_count,
            "failed_count": len(results) - ok_count,
            "partial": 0 < ok_count < len(results),
            "results": results,
        }

    elif command == "pipeline":
        if len(sys.argv) < 3:
            print("用法: python3 ocr_agent.py pipeline <file_path>")
            sys.exit(1)
        result = pipeline(sys.argv[2])

    elif command == "auto":
        if len(sys.argv) < 3:
            print("用法: python3 ocr_agent.py auto <file_path>")
            sys.exit(1)
        result = auto_ocr(sys.argv[2])

    elif command == "engines":
        result = list_engines()

    else:
        print(f"未知命令: {command}")
        print(__doc__)
        sys.exit(1)

    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
