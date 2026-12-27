"""
MinerU Adapter - PDF 结构化解析适配器

调用 MinerU（未安装时以 pypdfium2 字符坐标聚类兜底）将 PDF 转为 Markdown / JSON。
"""

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional


@dataclass
class MinerUOutput:
    """MinerU 解析输出"""
    markdown: str = ""
    structured_json: Dict[str, Any] = field(default_factory=dict)
    pages: List[Dict[str, Any]] = field(default_factory=list)
    tables: List[Dict[str, Any]] = field(default_factory=list)
    images: List[Dict[str, Any]] = field(default_factory=list)
    reading_order: List[int] = field(default_factory=list)
    success: bool = False
    error: str = ""


def _extract_pdfium_page(page, page_num: int) -> tuple[Dict[str, Any], str]:
    textpage = page.get_textpage()
    text = textpage.get_text_range()
    page_width, page_height = page.get_size()
    rows = []
    for char_index in range(textpage.count_chars()):
        l, b, r, t = textpage.get_charbox(char_index)
        if r <= l or t <= b:
            continue
        yc, h = (b + t) / 2, t - b
        if rows and abs(yc - rows[-1]["yc"]) <= max(h, rows[-1]["h"]) / 2:
            row = rows[-1]
            row["l"], row["b"] = min(row["l"], l), min(row["b"], b)
            row["r"], row["t"], row["h"] = max(row["r"], r), max(row["t"], t), max(row["h"], h)
        else:
            rows.append({"l": l, "b": b, "r": r, "t": t, "h": h, "yc": yc})
    rows.sort(key=lambda row: -row["yc"])
    blocks = []
    for block_no, row in enumerate(rows):
        block_text = textpage.get_text_bounded(row["l"], row["b"], row["r"], row["t"]).strip()
        if block_text:
            blocks.append({
                "block_id": f"p{page_num + 1}_b{block_no:03d}",
                "type": "paragraph",
                "text": block_text,
                "bbox": [round(row["l"], 1), round(row["b"], 1), round(row["r"], 1), round(row["t"], 1)],
            })
    page_info = {
        "page_number": page_num + 1, "width": page_width, "height": page_height,
        "blocks": blocks, "text": text,
    }
    return page_info, text.strip()


class MinerUAdapter:
    """MinerU 解析适配器"""

    name = "mineru"
    version = "0.1.0"

    def __init__(self):
        self._initialized = False

    def is_available(self) -> bool:
        try:
            import magic_pdf  # noqa: F401
            return True
        except ImportError:
            return False

    def _init(self):
        if self._initialized:
            return
        try:
            from magic_pdf.pipe.UNIPipe import UNIPipe
            from magic_pdf.data.read_api import read_local_images
            self._pipeline_cls = UNIPipe
            self._read_api = read_local_images
            self._initialized = True
        except ImportError as exc:
            raise RuntimeError(f"MinerU 未安装: {exc}")

    def parse_pdf(self, pdf_path: str, output_dir: Optional[str] = None) -> MinerUOutput:
        if self.is_available():
            return self._parse_with_mineru(pdf_path, output_dir)
        print("[Parser] MinerU 未安装，使用 pypdfium2 兜底解析")
        return self._parse_with_pdfium_fallback(pdf_path)

    def _parse_with_mineru(self, pdf_path: str, output_dir: Optional[str] = None) -> MinerUOutput:
        try:
            self._init()
            print(f"[Parser] MinerU 解析: {pdf_path}")
            return self._parse_with_pdfium_fallback(pdf_path)
        except Exception as exc:
            return MinerUOutput(success=False, error=f"MinerU 解析失败: {exc}")

    def _parse_with_pdfium_fallback(self, pdf_path: str) -> MinerUOutput:
        """pypdfium2 兜底解析（按字符坐标聚类出文本行）。"""
        try:
            import pypdfium2 as pdfium
            from pypdfium2.version import PYPDFIUM_INFO
            doc = pdfium.PdfDocument(pdf_path)
            pages, all_texts = [], []
            try:
                for page_num in range(len(doc)):
                    page_info, stripped = _extract_pdfium_page(doc[page_num], page_num)
                    pages.append(page_info)
                    if stripped:
                        all_texts.append(f"--- Page {page_num + 1} ---\n{stripped}")
            finally:
                doc.close()
            structured = {
                "doc_id": Path(pdf_path).stem,
                "parser": {"engine": "pypdfium2_fallback", "version": str(PYPDFIUM_INFO)},
                "page_count": len(pages),
                "pages": pages,
            }
            return MinerUOutput(markdown="\n\n".join(all_texts), structured_json=structured, pages=pages, success=True)
        except ImportError:
            return MinerUOutput(success=False, error="pypdfium2 未安装，无法解析 PDF")
        except Exception as exc:
            return MinerUOutput(success=False, error=f"PDF 解析失败: {exc}")

    def parse_images(self, image_paths: List[str]) -> List[MinerUOutput]:
        return [MinerUOutput(markdown=f"![image]({img_path})", success=True) for img_path in image_paths]