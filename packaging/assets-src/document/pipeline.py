"""
Document Pipeline - 文档处理流水线

整合全流程：Intake Router → OCR/Parser → LDIR Builder → Semantic Layer → Working Workspace。
"""

from dataclasses import asdict
from datetime import datetime
import json
from pathlib import Path
import shutil
from typing import Any, Dict, Optional

from .common import read_docx_text
from .intake.router import DocumentIntakeRouter, IntakeDecision, LayoutNeed
from .ldir.builder import LDIRBuilder
from .ocr.router import OCROutput, OCRRouter
from .parser.mineru_adapter import MinerUAdapter
from .semantic import EnhancedLDIR, SemanticLayer


class DocumentPipeline:
    """文档处理流水线"""

    def __init__(self, model_router=None):
        self.intake_router = DocumentIntakeRouter()
        self.ocr_router = OCRRouter()
        self.mineru = MinerUAdapter()
        self.ldir_builder = LDIRBuilder()
        self.semantic_layer = SemanticLayer(model_router)

    def _run_extraction(self, raw_path: Path, decision: IntakeDecision):
        """Step 2: 按 intake 决策执行 OCR / MinerU / DOCX / 纯文本解析。"""
        ocr_result, parser_result, status, downgrade = None, None, "ok", ""
        if decision.ocr_required:
            profile_name = decision.suggested_profile or "fast_local_ocr"
            profile = self.ocr_router.get_profile(profile_name)
            primary = profile.engine if profile else ""
            ocr_result = self.ocr_router.process(str(raw_path), profile_name=profile_name)
            print(f"[Pipeline]   OCR 引擎: {ocr_result.engine}, 置信度: {ocr_result.confidence}")
            if ocr_result.engine and ocr_result.engine != "none" and primary and ocr_result.engine != primary:
                downgrade = f"OCR 降级: 首选 {primary} 不可用，实际 {ocr_result.engine}"
                print(f"[Pipeline]   {downgrade}")
        elif decision.detected_type.value == "pdf":
            parser_result = self.mineru.parse_pdf(str(raw_path))
            if parser_result.success and not self.mineru.is_available():
                downgrade = "MinerU 未安装，PDF 实际由 pypdfium2 兜底解析"
                if decision.layout_required == LayoutNeed.REQUIRED:
                    status = "needs_review"
                print(f"[Pipeline]   {downgrade}")
            print(f"[Pipeline]   解析器: {(parser_result.structured_json.get('parser') or {}).get('engine', 'unknown')}")
        elif decision.detected_type.value == "docx":
            text = read_docx_text(raw_path)
            if not text:
                return None, None, "error", "DOCX 解析失败"
            ocr_result = OCROutput(text=text, markdown=text, engine="python-docx", confidence=0.95)
            print("[Pipeline]   解析器: python-docx")
        else:
            text = raw_path.read_text(encoding="utf-8")
            ocr_result = OCROutput(text=text, markdown=text, engine="direct_read", confidence=1.0)
        return ocr_result, parser_result, status, downgrade

    @staticmethod
    def _evaluate_status(decision: IntakeDecision, ocr_result, parser_result, status: str) -> tuple[str, str]:
        failure = ""
        if ocr_result is not None and not (ocr_result.text or "").strip():
            status, failure = "failed", "empty_ocr_result"
        elif parser_result is not None:
            if not parser_result.success:
                status, failure = "failed", parser_result.error or "parser_failed"
            elif not (parser_result.markdown or "").strip():
                status, failure = "failed", "empty_parser_result"
        if decision.human_review_recommended and status == "ok":
            status = "needs_review"
        return status, failure

    @staticmethod
    def _write_failed_report(working_dir: Path, path: Path, raw_path: Path, doc_id: str,
                             status: str, failure: str, downgrade: str, decision: IntakeDecision) -> Dict[str, Any]:
        working_dir.mkdir(parents=True, exist_ok=True)
        report_path = working_dir / f"{path.stem}_ocr_report.json"
        report_path.write_text(json.dumps({
            "file_name": path.name, "doc_id": doc_id, "processed_at": datetime.now().isoformat(),
            "status": status, "failure": failure, "downgrade": downgrade, "intake_decision": asdict(decision),
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[Pipeline] ❌ 失败: {path.name} ({failure})，已成产物保留")
        return {"success": False, "status": status, "failure": failure,
                "file_path": str(raw_path), "outputs": {"ocr_report": str(report_path)}}

    def _build_ldir(self, raw_path: Path, doc_id: str, ocr_result, parser_result):
        if ocr_result:
            return self.ldir_builder.from_ocr(ocr_result, source_file=str(raw_path), doc_id=doc_id), (ocr_result.markdown or ocr_result.text)
        if parser_result and parser_result.success:
            return (
                self.ldir_builder.from_parser(
                    parser_result, source_file=str(raw_path), doc_id=doc_id,
                    parser_info=dict(parser_result.structured_json.get("parser") or {}),
                ),
                parser_result.markdown,
            )
        return None, ""

    def _save_outputs(self, working_dir: Path, path: Path, doc_id: str, status: str, downgrade: str,
                      decision: IntakeDecision, ocr_result, parser_result, ldir_doc, markdown_text: str,
                      enhanced: EnhancedLDIR) -> Dict[str, str]:
        working_dir.mkdir(parents=True, exist_ok=True)
        md_path = working_dir / f"{path.stem}.md"
        ldir_path = working_dir / f"{path.stem}.ldir.json"
        semantic_path = working_dir / f"{path.stem}.semantic.json"
        report_path = working_dir / f"{path.stem}_ocr_report.json"

        md_path.write_text(markdown_text, encoding="utf-8")
        self.ldir_builder.save(ldir_doc, str(ldir_path))
        semantic_path.write_text(json.dumps(enhanced.to_dict(), ensure_ascii=False, indent=2), encoding="utf-8")

        parser_engine = (parser_result.structured_json.get("parser") or {}).get("engine", "unknown") if parser_result else ""
        report = {
            "file_name": path.name, "doc_id": doc_id, "processed_at": datetime.now().isoformat(),
            "status": status, "downgrade": downgrade,
            "intake_decision": {
                "detected_type": decision.detected_type.value, "has_text_layer": decision.has_text_layer,
                "ocr_required": decision.ocr_required, "layout_required": decision.layout_required.value,
                "human_review_recommended": decision.human_review_recommended, "warnings": decision.warnings,
            },
            "parser": {"engine": parser_engine or (getattr(ocr_result, "engine", "unknown") if ocr_result else "none")},
            "ocr_result": {
                "engine": getattr(ocr_result, "engine", "unknown") if ocr_result else "none",
                "confidence": getattr(ocr_result, "confidence", 0.0) if ocr_result else 0.0,
                "processing_time_ms": getattr(ocr_result, "processing_time_ms", 0) if ocr_result else 0,
            },
            "semantic": {
                "doc_type": enhanced.doc_type, "doc_subtype": enhanced.doc_subtype,
                "chunks_count": len(enhanced.chunks), "entities_count": len(enhanced.entities),
                "parties": enhanced.party_summary, "key_dates": enhanced.key_dates,
                "key_amounts": enhanced.key_amounts, "key_terms": enhanced.key_terms,
            },
            "page_count": len(ldir_doc.pages),
            "block_count": sum(len(p.blocks) for p in ldir_doc.pages),
        }
        report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[Pipeline] ✅ 完成: {path.name}\n[Pipeline]    Markdown: {md_path.name}\n"
              f"[Pipeline]    LDIR: {ldir_path.name}\n[Pipeline]    Semantic: {semantic_path.name}\n[Pipeline]    Report: {report_path.name}")
        return {"markdown": str(md_path), "ldir": str(ldir_path), "semantic": str(semantic_path), "ocr_report": str(report_path)}

    def process(self, file_path: str, matter_id: str, matter_dir: Path, context: Optional[Dict] = None) -> Dict[str, Any]:
        """处理单个文件，输出到 Working Workspace。"""
        path = Path(file_path)
        if not path.exists():
            return {"success": False, "error": f"文件不存在: {file_path}"}
        print("[Pipeline] Step 1/4: Intake 路由...")
        decision = self.intake_router.route(file_path, context or {})
        print(f"[Pipeline]   类型: {decision.detected_type.value}, OCR: {decision.ocr_required}, Profile: {decision.suggested_profile}")

        raw_dir = matter_dir / "raw"
        raw_dir.mkdir(parents=True, exist_ok=True)
        raw_path = raw_dir / path.name
        if path.resolve() != raw_path.resolve():
            shutil.copy2(path, raw_path)

        print("[Pipeline] Step 2/4: 文档解析...")
        ocr_result, parser_result, status, downgrade = self._run_extraction(raw_path, decision)
        if status == "error":
            return {"success": False, "error": downgrade}
        doc_id = f"{matter_id}_doc_{path.stem}"
        status, failure = self._evaluate_status(decision, ocr_result, parser_result, status)
        if status == "failed":
            return self._write_failed_report(matter_dir / "working", path, raw_path, doc_id, status, failure, downgrade, decision)

        print("[Pipeline] Step 3/5: 生成 LDIR...")
        ldir_doc, markdown_text = self._build_ldir(raw_path, doc_id, ocr_result, parser_result)
        if ldir_doc is None:
            return {"success": False, "error": "解析失败，无法生成 LDIR"}

        print("[Pipeline] Step 4/5: 法律语义解析...")
        enhanced = self.semantic_layer.enrich(ldir_doc, use_llm=True)
        print(f"[Pipeline]   文档类型: {enhanced.doc_type}/{enhanced.doc_subtype}")
        print(f"[Pipeline]   语义块: {len(enhanced.chunks)}, 实体: {len(enhanced.entities)}")
        if enhanced.party_summary:
            print(f"[Pipeline]   当事人: {', '.join(p['name'] for p in enhanced.party_summary[:3])}")

        print("[Pipeline] Step 5/5: 保存到 Working...")
        outputs = self._save_outputs(matter_dir / "working", path, doc_id, status, downgrade, decision, ocr_result, parser_result, ldir_doc, markdown_text, enhanced)
        return {
            "success": True, "status": status, "downgrade": downgrade, "file_path": str(raw_path),
            "outputs": outputs, "intake_decision": asdict(decision), "ldir_doc_id": doc_id, "semantic": enhanced.to_dict(),
        }
