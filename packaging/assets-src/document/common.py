"""Shared file suffix tables and DOCX text reader for document & OCR pipeline."""

from pathlib import Path

TEXT_SUFFIXES = frozenset({
    ".txt", ".md", ".markdown", ".csv", ".json", ".xml", ".html", ".htm", ".log", ".eml",
})
IMAGE_SUFFIXES = frozenset({
    ".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".tif", ".gif", ".webp",
})
BATCH_OCR_SUFFIXES = frozenset({
    ".pdf", ".png", ".jpg", ".jpeg", ".bmp", ".tiff", ".tif", ".webp",
})
DOCX_SUFFIXES = frozenset({".docx", ".doc"})


def read_docx_text(path: Path) -> str:
    """使用 python-docx 提取正文文本；失败返回空串。"""
    try:
        from docx import Document
        doc = Document(str(path))
        return "\n".join(p.text for p in doc.paragraphs if p.text.strip())
    except Exception:
        return ""
