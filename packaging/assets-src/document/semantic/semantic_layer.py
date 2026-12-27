"""
Semantic Layer - 法律语义层入口

整合 Chunker、EntityExtractor、ClauseParser，
为 LDIRDocument 添加语义信息，输出 EnhancedLDIR。
"""

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from document.ldir.builder import LDIRDocument
from .chunker import Chunk, SemanticChunker
from .clause_parser import ClauseHierarchyParser, ClauseNode
from .entity_extractor import LegalEntity, LegalEntityExtractor

_CONTRACT_SUBTYPES = (
    (("买卖", "购销"), "sales_contract"),
    (("租赁",), "lease_contract"),
    (("借款", "贷款"), "loan_contract"),
    (("劳动",), "employment_contract"),
    (("股权转让", "股权"), "equity_transfer"),
    (("建设工程", "施工"), "construction_contract"),
    (("知识产权", "专利", "商标"), "ip_contract"),
    (("保密", "竞业"), "nda"),
)


@dataclass
class EnhancedLDIR:
    """增强版 LDIR，包含语义信息"""
    ldir: LDIRDocument
    chunks: List[Chunk] = field(default_factory=list)
    entities: List[LegalEntity] = field(default_factory=list)
    clause_tree: Optional[ClauseNode] = None
    party_summary: List[Dict[str, Any]] = field(default_factory=list)
    key_dates: List[Dict[str, Any]] = field(default_factory=list)
    key_amounts: List[Dict[str, Any]] = field(default_factory=list)
    key_terms: List[Dict[str, Any]] = field(default_factory=list)
    doc_type: str = ""
    doc_subtype: str = ""

    def to_dict(self) -> Dict[str, Any]:
        return {
            "doc_id": self.ldir.doc_id if self.ldir else "",
            "source_file": self.ldir.source_file if self.ldir else "",
            "doc_type": self.doc_type,
            "doc_subtype": self.doc_subtype,
            "semantic": {
                "chunks_count": len(self.chunks),
                "entities_count": len(self.entities),
                "has_clause_tree": self.clause_tree is not None,
            },
            "parties": self.party_summary,
            "key_dates": self.key_dates,
            "key_amounts": self.key_amounts,
            "key_terms": self.key_terms,
            "chunks": [
                {"id": c.chunk_id, "type": c.type, "level": c.level, "title": c.title,
                 "text": c.text[:500] + "..." if len(c.text) > 500 else c.text}
                for c in self.chunks
            ],
            "entities": [
                {"id": e.entity_id, "type": e.type, "text": e.text, "normalized": e.normalized,
                 "unit": e.unit, "confidence": e.confidence, "attributes": e.attributes}
                for e in self.entities
            ],
            "clause_tree": self.clause_tree.to_dict() if self.clause_tree else None,
        }


class SemanticLayer:
    """法律语义层"""

    def __init__(self, model_router: Optional[Any] = None):
        self.chunker = SemanticChunker()
        self.entity_extractor = LegalEntityExtractor(model_router)
        self.clause_parser = ClauseHierarchyParser()
        self.model_router = model_router

    def enrich(self, ldir_doc: LDIRDocument, use_llm: bool = True) -> EnhancedLDIR:
        """为 LDIRDocument 添加语义信息。"""
        full_text = self._extract_text(ldir_doc)
        source_blocks = [
            {"block_id": b.block_id, "text": b.text, "type": b.type}
            for page in ldir_doc.pages for b in page.blocks
        ]
        chunks = self.chunker.chunk(full_text, source_blocks)
        clause_tree = self.clause_parser.parse(full_text)
        entities = self._extract_entities(chunks, full_text, use_llm)
        enhanced = EnhancedLDIR(ldir=ldir_doc, chunks=chunks, entities=entities, clause_tree=clause_tree)
        enhanced.party_summary = self._summarize_parties(entities)
        enhanced.key_dates = self._summarize_entities(entities, "date")
        enhanced.key_amounts = self._summarize_entities(entities, "amount")
        enhanced.key_terms = self._summarize_entities(entities, "term")
        enhanced.doc_type, enhanced.doc_subtype = self._infer_doc_type(full_text, chunks, entities)
        return enhanced

    def _extract_entities(self, chunks: List[Chunk], full_text: str, use_llm: bool) -> List[LegalEntity]:
        entities = []
        for chunk in chunks:
            entities.extend(self.entity_extractor.extract(chunk.text, chunk_id=chunk.chunk_id, use_llm=use_llm))
        if not entities and full_text:
            entities = self.entity_extractor.extract(full_text, chunk_id="full", use_llm=use_llm)
        return entities

    def _extract_text(self, ldir_doc: LDIRDocument) -> str:
        return "\n".join(b.text for page in ldir_doc.pages for b in page.blocks if b.text)

    def _summarize_parties(self, entities: List[LegalEntity]) -> List[Dict[str, Any]]:
        summary, seen = [], set()
        for p in entities:
            if p.type != "party":
                continue
            key = (p.normalized, p.attributes.get("role", ""))
            if key not in seen:
                seen.add(key)
                summary.append({"name": p.normalized, "role": key[1], "confidence": p.confidence})
        return summary

    def _summarize_entities(self, entities: List[LegalEntity], entity_type: str) -> List[Dict[str, Any]]:
        summary, seen = [], set()
        type_key = f"{entity_type}_type"
        for e in entities:
            if e.type != entity_type or e.normalized in seen:
                continue
            seen.add(e.normalized)
            item = {"text": e.text, "normalized": e.normalized, "unit": e.unit, "confidence": e.confidence}
            if type_key in e.attributes:
                item["type"] = e.attributes[type_key]
            summary.append(item)
        return summary

    def _infer_doc_type(self, text: str, chunks: List[Chunk], entities: List[LegalEntity]) -> tuple:
        text_lower = text.lower()
        if any(kw in text_lower for kw in ("合同", "协议", "甲方", "乙方", "签订", "盖章", "生效")):
            for keywords, subtype in _CONTRACT_SUBTYPES:
                if any(kw in text_lower for kw in keywords):
                    return "contract", subtype
            return "contract", "general_contract"
        if any(kw in text_lower for kw in ("判决书", "裁定书", "本院认为", "审判长", "书记员", "原告", "被告")):
            return "judgment", "civil_judgment"
        if "中华人民共和国" in text and "条" in text:
            return "statute", "national_law"
        if "起诉状" in text or "诉讼请求" in text:
            return "pleading", "complaint"
        if "答辩状" in text or "答辩意见" in text:
            return "pleading", "answer"
        if "证据" in text and ("清单" in text or "目录" in text):
            return "evidence", "evidence_list"
        return "other", ""
