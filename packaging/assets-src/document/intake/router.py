"""
Document Intake Router - 文档入口路由器

职责：判断文件类型、文本层、OCR 需求、版面解析、脱敏与人工复核需求。
"""

from dataclasses import dataclass, field
from enum import Enum
import mimetypes
from pathlib import Path
from typing import Any, Dict, List, Optional

from document.common import DOCX_SUFFIXES, IMAGE_SUFFIXES


class FileType(str, Enum):
    PDF = "pdf"
    SCANNED_PDF = "scanned_pdf"
    DOCX = "docx"
    XLSX = "xlsx"
    IMAGE = "image"
    EMAIL = "email"
    HTML = "html"
    TXT = "txt"
    ZIP = "zip"
    UNKNOWN = "unknown"


class LayoutNeed(str, Enum):
    REQUIRED = "required"
    RECOMMENDED = "recommended"
    NONE = "none"


@dataclass
class IntakeDecision:
    """Intake 路由决策结果"""
    file_path: str
    detected_type: FileType
    has_text_layer: bool = False
    ocr_required: bool = False
    layout_required: LayoutNeed = LayoutNeed.NONE
    redaction_required: bool = False
    human_review_recommended: bool = False
    warnings: List[str] = field(default_factory=list)
    suggested_profile: str = ""
    reason: str = ""


class DocumentIntakeRouter:
    """文档入口路由器"""

    def __init__(self, policy: Optional[Dict[str, Any]] = None):
        self.policy = policy or self._default_policy()

    def _default_policy(self) -> Dict[str, Any]:
        return {
            "default_redaction": False,
            "default_workspace": "working",
            "ocr_required_when": ["scanned_pdf", "image", "pdf_without_text_layer"],
            "layout_required_when": [
                "contract", "judgment", "regulatory_document", "table_heavy_pdf", "evidence_bundle",
            ],
            "redaction_required_when": [
                "user_requests_redaction", "export_to_external_party", "publish_case_summary", "build_training_dataset",
            ],
            "warn_when": [
                "contains_id_number", "contains_phone_number", "contains_minor_info",
                "contains_medical_info", "contains_bank_account", "contains_trade_secret_keywords",
            ],
        }

    def route(self, file_path: str, context: Optional[Dict] = None) -> IntakeDecision:
        """对单个文件进行 intake 路由决策。"""
        path = Path(file_path)
        if not path.exists():
            raise FileNotFoundError(f"文件不存在: {file_path}")
        context = context or {}
        detected_type = self._detect_file_type(path)
        has_text_layer = False
        ocr_required = False
        suggested_profile = ""

        if detected_type == FileType.PDF:
            has_text_layer = self._check_pdf_text_layer(path)
            suggested_profile = "legal_pdf_parser"
            if not has_text_layer:
                detected_type = FileType.SCANNED_PDF
                ocr_required = True
        if detected_type in (FileType.SCANNED_PDF, FileType.IMAGE):
            ocr_required = True
            if detected_type == FileType.IMAGE:
                suggested_profile = "fast_local_ocr"

        layout_required = self._check_layout_need(path, detected_type, context)
        if layout_required == LayoutNeed.REQUIRED and not suggested_profile:
            suggested_profile = "legal_pdf_parser"
        redaction_required = self._check_redaction_need(context)
        warnings: List[str] = []
        human_review = self._check_human_review(path, detected_type, context, warnings)
        reason = self._build_reason(detected_type, layout_required, redaction_required)

        return IntakeDecision(
            file_path=str(path), detected_type=detected_type, has_text_layer=has_text_layer,
            ocr_required=ocr_required, layout_required=layout_required, redaction_required=redaction_required,
            human_review_recommended=human_review, warnings=warnings,
            suggested_profile=suggested_profile or "default", reason=reason,
        )

    @staticmethod
    def _build_reason(detected_type: FileType, layout_required: LayoutNeed, redaction_required: bool) -> str:
        parts = []
        if detected_type == FileType.SCANNED_PDF:
            parts.append("扫描件/无文本层，需要 OCR")
        elif detected_type == FileType.IMAGE:
            parts.append("图片格式，需要 OCR")
        if layout_required == LayoutNeed.REQUIRED:
            parts.append("需要版面解析")
        if redaction_required:
            parts.append("需要脱敏")
        return "；".join(parts) if parts else "原生电子文档，直接解析"

    def _detect_file_type(self, path: Path) -> FileType:
        suffix = path.suffix.lower()
        mime = mimetypes.guess_type(str(path))[0] or ""
        if suffix == ".pdf" or mime == "application/pdf":
            return FileType.PDF
        if suffix in DOCX_SUFFIXES or mime in (
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/msword",
        ):
            return FileType.DOCX
        if suffix in (".xlsx", ".xls") or mime in (
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.ms-excel",
        ):
            return FileType.XLSX
        if suffix in IMAGE_SUFFIXES or mime.startswith("image/"):
            return FileType.IMAGE
        if suffix in (".eml", ".msg") or mime == "message/rfc822":
            return FileType.EMAIL
        if suffix in (".html", ".htm") or mime == "text/html":
            return FileType.HTML
        if suffix in (".txt", ".md", ".csv", ".json") or mime.startswith("text/"):
            return FileType.TXT
        if suffix in (".zip", ".rar", ".7z", ".tar", ".gz") or mime in ("application/zip", "application/x-rar-compressed"):
            return FileType.ZIP
        return FileType.UNKNOWN

    def _check_pdf_text_layer(self, path: Path) -> bool:
        try:
            import pypdfium2 as pdfium
            doc = pdfium.PdfDocument(str(path))
            try:
                for page_num in range(min(3, len(doc))):
                    text = doc[page_num].get_textpage().get_text_range().strip()
                    if len(text) > 20:
                        return True
                return False
            finally:
                doc.close()
        except Exception:
            return False

    def _check_layout_need(self, path: Path, file_type: FileType, context: Dict) -> LayoutNeed:
        triggers = ("contract", "judgment", "regulatory", "evidence")
        for tag in context.get("file_tags", []):
            if any(trigger in tag.lower() for trigger in triggers):
                return LayoutNeed.REQUIRED
        if file_type in (FileType.PDF, FileType.SCANNED_PDF):
            return LayoutNeed.RECOMMENDED
        return LayoutNeed.NONE

    def _check_redaction_need(self, context: Dict) -> bool:
        return bool(
            context.get("user_requests_redaction", False)
            or context.get("export_to_external_party", False)
            or context.get("matter_policy", {}).get("default_redaction", False)
        )

    def _check_human_review(self, path: Path, file_type: FileType, context: Dict, warnings: List[str]) -> bool:
        review_needed = False
        if file_type == FileType.SCANNED_PDF:
            review_needed = True
            warnings.append("扫描件建议人工复核 OCR 质量")
        elif file_type == FileType.IMAGE:
            review_needed = True
            warnings.append("图片证据建议人工复核内容")
        size = path.stat().st_size
        if size > 100 * 1024 * 1024:
            review_needed = True
            warnings.append(f"文件过大 ({size / 1024 / 1024:.1f} MB)，可能影响处理速度")
        return review_needed

    def batch_route(self, file_paths: List[str], context: Optional[Dict] = None) -> List[IntakeDecision]:
        return [self.route(fp, context) for fp in file_paths]
