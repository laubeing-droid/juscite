"""
OCR Router - OCR 路由器

职责：
1. 根据文件类型和 profile 选择最优 OCR 引擎
2. 管理多种 OCR 引擎适配器
3. 处理引擎不可用时的降级策略
4. 统一输出格式（text / markdown / ldir）
"""

from dataclasses import replace
from pathlib import Path
from typing import Dict, List, Optional

from .adapters import (
    BaseOCRAdapter,
    OCROutput,
    OCRProfile,
    PaddleOCRAdapter,
    TesseractAdapter,
)
from .text_assembly import (
    _assemble_ocr_text,
    _bbox_rect,
    _paddle_model_dirs,
    _paddle_model_options,
)

__all__ = [
    "BaseOCRAdapter",
    "OCROutput",
    "OCRProfile",
    "OCRRouter",
    "PaddleOCRAdapter",
    "TesseractAdapter",
    "_assemble_ocr_text",
    "_bbox_rect",
    "_paddle_model_dirs",
    "_paddle_model_options",
]


class OCRRouter:
    """OCR 路由器：管理 OCR 引擎选择和降级"""

    def __init__(self):
        self.adapters: Dict[str, BaseOCRAdapter] = {
            "paddleocr": PaddleOCRAdapter(),
            "tesseract": TesseractAdapter(),
        }
        self.profiles: Dict[str, OCRProfile] = self._init_profiles()

    def _init_profiles(self) -> Dict[str, OCRProfile]:
        return {
            "fast_local_ocr": OCRProfile("fast_local_ocr", "paddleocr", ["tesseract"], ["text", "markdown", "ldir"], "ch"),
            "legal_pdf_parser": OCRProfile("legal_pdf_parser", "paddleocr", ["tesseract"], ["markdown", "json", "ldir"], "ch"),
            "complex_document": OCRProfile("complex_document", "paddleocr", ["tesseract"], ["markdown", "json", "ldir"], "ch", {"requires_review": True}),
            "browser_local": OCRProfile("browser_local", "tesseract", [], ["plain_text", "temporary_markdown"], "chi_sim+eng"),
        }

    def get_available_engines(self) -> List[str]:
        return [name for name, adapter in self.adapters.items() if adapter.is_available()]

    def process(self, file_path: str, profile_name: str = "fast_local_ocr", **kwargs) -> OCROutput:
        """处理文件：按 profile 选择首选引擎并按 fallback 列表降级。"""
        profile = self.profiles.get(profile_name, self.profiles["fast_local_ocr"])
        if "language" in kwargs:
            profile = replace(profile, lang=kwargs.pop("language"), fallback_engines=[])
        path = Path(file_path)
        is_pdf = path.suffix.lower() == ".pdf"

        for engine_name in [profile.engine, *profile.fallback_engines]:
            adapter = self.adapters.get(engine_name)
            if not adapter:
                continue
            if not adapter.is_available():
                print(f"[OCR] 引擎 {engine_name} 不可用，尝试下一个")
                continue
            print(f"[OCR] 使用引擎: {engine_name}")
            try:
                result = (adapter.recognize_pdf if is_pdf else adapter.recognize)(str(path), lang=profile.lang, **kwargs)
            except Exception as exc:
                print(f"[OCR] 引擎 {engine_name} 执行失败: {exc}，尝试下一个")
                continue
            if result.text or (kwargs.get("pages") and result.pages):
                result.profile = profile_name
                return result
            print(f"[OCR] 引擎 {engine_name} 未识别到文本，尝试下一个")

        print("[OCR] 警告: 所有 OCR 引擎均不可用或未识别到文本")
        return OCROutput(text="", engine="none", confidence=0.0, profile=profile_name)

    def get_profile(self, name: str) -> Optional[OCRProfile]:
        return self.profiles.get(name)
