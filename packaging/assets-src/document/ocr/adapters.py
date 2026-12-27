"""OCR engine adapters (PaddleOCR v2/v3 and Tesseract) with shared PDFium page runner."""

from dataclasses import dataclass, field
from datetime import datetime
from math import ceil
from pathlib import Path
from typing import Any, Dict, List, Optional
import importlib.util
import tempfile

from .text_assembly import (
    _assemble_ocr_text,
    _paddle_model_dirs,
    _paddle_model_options,
    clean_tesseract_text,
)

_TESSERACT_LANG_MAP = {
    "ch": "chi_sim", "chi": "chi_sim", "chinese": "chi_sim",
    "zh": "chi_sim+eng", "zh-cn": "chi_sim+eng",
}


@dataclass
class OCROutput:
    """OCR 统一输出"""
    text: str = ""
    markdown: str = ""
    blocks: List[Dict[str, Any]] = field(default_factory=list)
    pages: List[Dict[str, Any]] = field(default_factory=list)
    confidence: float = 0.0
    engine: str = ""
    engine_version: str = ""
    processing_time_ms: int = 0
    profile: str = ""


@dataclass
class OCRProfile:
    """OCR Profile 配置"""
    name: str
    engine: str
    fallback_engines: List[str] = field(default_factory=list)
    output_formats: List[str] = field(default_factory=lambda: ["text", "markdown"])
    lang: str = "ch_sim"
    options: Dict[str, Any] = field(default_factory=dict)


class BaseOCRAdapter:
    """OCR 适配器基类"""
    name: str = "base"
    version: str = "0.0.1"

    def is_available(self) -> bool:
        return False

    def recognize(self, image_path: str, **kwargs) -> OCROutput:
        raise NotImplementedError

    def recognize_pdf(self, pdf_path: str, **kwargs) -> OCROutput:
        raise NotImplementedError

    def _empty_output(self) -> OCROutput:
        return OCROutput(text="", engine=self.name, confidence=0.0)

    def _open_pdf(self, pdf_path: str):
        if not self.is_available():
            return None
        try:
            import pypdfium2 as pdfium
            return pdfium.PdfDocument(pdf_path)
        except Exception:
            return None

    def _render_pdf_page(self, page, dpi: int, lang: str, extra_recognize_kwargs: dict,
                         check_pixel_limit: bool) -> tuple[Optional[OCROutput], int, int, Optional[str]]:
        width, height = (ceil(v * dpi / 72) for v in page.get_size())
        if check_pixel_limit and (width <= 0 or height <= 0 or width * height > 32_000_000):
            return None, width, height, "ocr_pixel_limit"
        bitmap = page.render(scale=dpi / 72)
        try:
            image = bitmap.to_pil()
            width, height = (width, height) if check_pixel_limit else (image.width, image.height)
            with tempfile.TemporaryDirectory(prefix="ocr-page-") as folder:
                img_path = str(Path(folder) / "page.png")
                image.save(img_path)
                output = self.recognize(img_path, lang=lang, **extra_recognize_kwargs)
            return output, width, height, None
        finally:
            bitmap.close()

    def _run_pdf_ocr(self, pdf_path: str, lang: str, engine_version: str, *,
                     dpi: int = 200, page_numbers=None, validate_bounds: bool = False,
                     pass_dpi: bool = False, include_meta: bool = False, tag: str = "OCR") -> OCROutput:
        doc = self._open_pdf(pdf_path)
        if doc is None:
            return self._empty_output()
        all_texts, all_blocks, pages, confidences = [], [], [], []
        try:
            numbers = page_numbers or range(1, len(doc) + 1)
            if validate_bounds and (dpi not in (150, 200, 300) or len(numbers) > 500 or any(n < 1 or n > len(doc) for n in numbers)):
                raise ValueError("invalid OCR page range or resolution")
            rec_kwargs = {"dpi": dpi} if pass_dpi else {}
            for num in numbers:
                page = doc[num - 1]
                try:
                    output, width, height, err = self._render_pdf_page(page, dpi, lang, rec_kwargs, validate_bounds)
                finally:
                    page.close()
                if err:
                    pages.append({"page_number": num, "blocks": [], "error": err})
                    continue
                if output.text:
                    all_texts.append(f"--- Page {num} ---\n{output.text}")
                all_blocks.extend(output.blocks)
                confidences.append(output.confidence)
                entry = {"page_number": num, "width": width, "height": height, "blocks": output.blocks, "confidence": output.confidence}
                if include_meta:
                    entry.update(dpi=dpi, language=lang)
                pages.append(entry)
            avg_conf = sum(confidences) / len(confidences) if confidences else 0.0
            full_text = "\n\n".join(all_texts)
            return OCROutput(text=full_text, markdown=full_text, blocks=all_blocks, pages=pages,
                             confidence=round(avg_conf, 3), engine=self.name, engine_version=engine_version)
        except Exception as exc:
            print(f"[{tag}] PDF 识别失败: {exc}")
            return self._empty_output()
        finally:
            doc.close()


class PaddleOCRAdapter(BaseOCRAdapter):
    """PaddleOCR 适配器 - 默认中文 OCR 引擎（兼容 v2.x 与 v3.x）。"""
    name = "paddleocr"

    def __init__(self):
        self._engine = None
        self._initialized = False
        self._version = "0.0.0"
        self._import_error = None

    def is_available(self) -> bool:
        try:
            import paddleocr
            self._version = getattr(paddleocr, "__version__", "unknown")
        except ImportError as exc:
            self._import_error = str(exc)
            return False
        if self._version.startswith(("3.", "2.")):
            try:
                from paddleocr import PaddleOCR  # noqa: F401
                if importlib.util.find_spec("paddle") is None:
                    self._import_error = "缺少 paddlepaddle 运行时"
                    return False
                return True
            except Exception as exc:
                self._import_error = str(exc)
                return False
        return True

    def _init_engine(self, lang: str = "ch"):
        if self._initialized and self._engine is not None:
            return
        try:
            import paddleocr
            from paddleocr import PaddleOCR
            ver = getattr(paddleocr, "__version__", "0.0.0")
            if ver.startswith("3."):
                options: Dict[str, Any] = {"lang": lang, "use_textline_orientation": True}
                model_dirs = _paddle_model_dirs()
                options.update(_paddle_model_options(model_dirs))
                if model_dirs:
                    options.pop("lang", None)
                self._engine = PaddleOCR(**options)
            else:
                self._engine = PaddleOCR(use_angle_cls=True, lang=lang, show_log=False)
            self._initialized = True
            self._version = ver
        except Exception as exc:
            self._initialized = False
            self._engine = None
            raise RuntimeError(f"PaddleOCR 初始化失败: {exc}")

    def _extract_v3_blocks(self, result) -> tuple[list, float]:
        page = result[0] if isinstance(result, list) else result
        blocks, total = [], 0.0
        for text, conf, box in zip(page.get("rec_texts", []), page.get("rec_scores", []), page.get("rec_boxes", [])):
            text = str(text).strip()
            if not text:
                continue
            blocks.append({"text": text, "bbox": box.tolist() if hasattr(box, "tolist") else list(box), "confidence": float(conf)})
            total += float(conf)
        return blocks, (total / len(blocks) if blocks else 0.0)

    def _extract_v2_blocks(self, result) -> tuple[list, float]:
        blocks, total = [], 0.0
        for bbox, (text, conf) in result[0]:
            blocks.append({"text": text, "bbox": bbox, "confidence": conf})
            total += conf
        return blocks, (total / len(blocks) if blocks else 0.0)

    def recognize(self, image_path: str, lang: str = "ch", **kwargs) -> OCROutput:
        if not self.is_available():
            return self._empty_output()
        try:
            self._init_engine(lang)
        except Exception as exc:
            print(f"[PaddleOCR] 引擎初始化失败: {exc}")
            return self._empty_output()
        start = datetime.now()
        try:
            if self._version.startswith("3."):
                result = self._engine.predict(image_path)
                if not result:
                    return self._empty_output()
                blocks, avg_conf = self._extract_v3_blocks(result)
            else:
                result = self._engine.ocr(image_path, cls=True)
                if not result or not result[0]:
                    return self._empty_output()
                blocks, avg_conf = self._extract_v2_blocks(result)
            full_text = _assemble_ocr_text(blocks)
            elapsed = int((datetime.now() - start).total_seconds() * 1000)
            return OCROutput(text=full_text, markdown=full_text, blocks=blocks, confidence=round(avg_conf, 3),
                             engine=self.name, engine_version=self._version, processing_time_ms=elapsed)
        except Exception as exc:
            print(f"[PaddleOCR] 识别失败: {exc}")
            return self._empty_output()

    def recognize_pdf(self, pdf_path: str, lang: str = "ch", **kwargs) -> OCROutput:
        return self._run_pdf_ocr(pdf_path, lang, self._version, dpi=200, tag="PaddleOCR")


class TesseractAdapter(BaseOCRAdapter):
    """Tesseract 适配器 - 兜底 OCR 引擎"""
    name = "tesseract"
    version = "5.0"

    def __init__(self):
        self._available = None

    def is_available(self) -> bool:
        if self._available is not None:
            return self._available
        try:
            import pytesseract
            version = pytesseract.get_tesseract_version()
            self._available = version is not None
            self.version = str(version.major) if version else "0.0"
            return self._available
        except Exception:
            self._available = False
            return False

    def _check_chinese_lang(self) -> bool:
        try:
            import pytesseract
            return "chi_sim" in pytesseract.get_languages()
        except Exception:
            return False

    def _extract_tess_blocks(self, data: dict) -> tuple[list, float]:
        blocks, total = [], 0.0
        for i, raw in enumerate(data["text"]):
            text = raw.strip()
            if not text:
                continue
            conf = int(data["conf"][i]) if data["conf"][i] != "-1" else 0
            left, top = data["left"][i], data["top"][i]
            blocks.append({"text": text, "bbox": [left, top, left + data["width"][i], top + data["height"][i]], "confidence": conf / 100.0})
            total += conf
        return blocks, (total / (len(blocks) * 100.0) if blocks else 0.0)

    def recognize(self, image_path: str, lang: str = "chi_sim+eng", **kwargs) -> OCROutput:
        if not self.is_available():
            return self._empty_output()
        import pytesseract
        from PIL import Image
        start = datetime.now()
        try:
            img = Image.open(image_path)
            lang = _TESSERACT_LANG_MAP.get(lang, lang)
            if not kwargs.get("strict_language") and "chi_sim" in lang and not self._check_chinese_lang():
                lang = "eng"
                print("[Tesseract] 中文语言包不可用，回退到英文")
            config = " ".join(f"--{k} {int(kwargs[k])}" for k in ("psm", "dpi") if k in kwargs)
            data = pytesseract.image_to_data(img, lang=lang, config=config, output_type=pytesseract.Output.DICT)
            blocks, avg_conf = self._extract_tess_blocks(data)
            clean_text = clean_tesseract_text(_assemble_ocr_text(blocks))
            elapsed = int((datetime.now() - start).total_seconds() * 1000)
            return OCROutput(text=clean_text, markdown=clean_text, blocks=blocks, confidence=round(avg_conf, 3),
                             engine=self.name, engine_version=self.version, processing_time_ms=elapsed)
        except Exception as exc:
            print(f"[Tesseract] 识别失败: {exc}")
            return self._empty_output()

    @staticmethod
    def _clean_ocr_text(text: str) -> str:
        return clean_tesseract_text(text)

    def recognize_pdf(self, pdf_path: str, lang: str = "chi_sim+eng", **kwargs) -> OCROutput:
        return self._run_pdf_ocr(
            pdf_path, lang, self.version,
            dpi=kwargs.get("dpi", 200),
            page_numbers=kwargs.get("pages"),
            validate_bounds=True,
            pass_dpi=True,
            include_meta=True,
            tag="Tesseract",
        )
