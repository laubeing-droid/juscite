"""
Semantic Chunker - 法律文档智能分块

基于法律文本特征（条/款/项/目及段落兜底）重新组织为语义块。
"""

from dataclasses import dataclass, field
import re
from typing import Any, Dict, List, Optional

from ._patterns import (
    ARTICLE_LINE_PATTERN,
    CLAUSE_PATTERN,
    CLAUSE_PATTERN2,
    ITEM_PATTERN,
    SUBITEM_PATTERN,
    is_date_like,
)


@dataclass
class Chunk:
    """语义块"""
    chunk_id: str
    type: str  # article / clause / item / subitem / paragraph
    level: int  # 层级：1=条, 2=款, 3=项, 4=目, 0=未分类
    title: str
    text: str
    source_blocks: List[str] = field(default_factory=list)
    metadata: Dict[str, Any] = field(default_factory=dict)


class SemanticChunker:
    """法律文档智能分块器"""

    ARTICLE_PATTERN = ARTICLE_LINE_PATTERN
    CLAUSE_PATTERN = CLAUSE_PATTERN
    CLAUSE_PATTERN2 = CLAUSE_PATTERN2
    ITEM_PATTERN = ITEM_PATTERN
    SUBITEM_PATTERN = SUBITEM_PATTERN
    CONTRACT_TITLE_PATTERN = re.compile(r"(?:^|\n)\s*(甲方|乙方|丙方|丁方)[：:]\s*")
    CONTRACT_SECTION_PATTERN = re.compile(r"(?:^|\n)\s*(一|二|三|四|五|六|七|八|九|十)[、.．]\s*")

    def chunk(self, text: str, source_blocks: Optional[List[Dict]] = None) -> List[Chunk]:
        if not text or len(text.strip()) < 10:
            return []
        chunks = self._chunk_by_hierarchy(text) or self._chunk_by_paragraph(text)
        return self._attach_source_blocks(chunks, source_blocks) if source_blocks else chunks

    def _chunk_by_hierarchy(self, text: str) -> List[Chunk]:
        split_points = self._find_all_split_points(text)
        if not split_points:
            return []
        type_map = {1: "article", 2: "clause", 3: "item", 4: "subitem"}
        chunks = []
        for i, (pos, level, title, _pattern_end) in enumerate(split_points):
            end_pos = split_points[i + 1][0] if i + 1 < len(split_points) else len(text)
            chunk_text = text[pos:end_pos].strip()
            if chunk_text:
                chunks.append(Chunk(f"c{len(chunks):04d}", type_map.get(level, "paragraph"), level, title, chunk_text))
        return chunks

    def _find_all_split_points(self, text: str) -> List[tuple]:
        rules = (
            (self.ARTICLE_PATTERN, 1, lambda g: g.strip(), False),
            (self.CLAUSE_PATTERN, 2, lambda g: f"（{g}）", False),
            (self.CLAUSE_PATTERN2, 2, lambda g: f"({g})", False),
            (self.ITEM_PATTERN, 3, lambda g: f"{g}.", True),
            (self.SUBITEM_PATTERN, 4, lambda g: f"({g})", False),
            (self.CONTRACT_TITLE_PATTERN, 1, lambda g: g, False),
        )
        points = []
        for pattern, level, fmt, skip_date in rules:
            for m in pattern.finditer(text):
                if skip_date and self._is_date_like(m.group(0)):
                    continue
                points.append((m.start(), level, fmt(m.group(1)), m.end()))
        seen, unique = set(), []
        for p in sorted(points, key=lambda x: x[0]):
            key = (p[0], p[1])
            if key not in seen:
                seen.add(key)
                unique.append(p)
        return unique

    def _is_date_like(self, text: str) -> bool:
        return is_date_like(text)

    def _chunk_by_paragraph(self, text: str) -> List[Chunk]:
        paragraphs = [p.strip() for p in text.split('\n\n') if p.strip()]
        level_map = {"heading": 0, "paragraph": 0, "list_item": 3}
        chunks = []
        for i, para in enumerate(paragraphs):
            ctype = self._guess_paragraph_type(para)
            chunks.append(Chunk(
                f"c{i:04d}", ctype, level_map.get(ctype, 0),
                para[:30] + "..." if len(para) > 30 else para, para,
            ))
        return chunks

    def _guess_paragraph_type(self, text: str) -> str:
        text = text.strip()
        if not text:
            return "paragraph"
        if len(text) < 50 and not text.endswith(('。', '.')) and (any(c in text for c in ('：', ':')) or text.endswith('条款')):
            return "heading"
        if re.match(r'^\d+[\.、]', text):
            return "list_item"
        return "paragraph"

    def _attach_source_blocks(self, chunks: List[Chunk], source_blocks: List[Dict]) -> List[Chunk]:
        for chunk in chunks:
            chunk.source_blocks = [
                b["block_id"] for b in source_blocks
                if b.get("text") and b.get("block_id") and (b["text"] in chunk.text or chunk.text in b["text"])
            ]
        return chunks

    def build_tree(self, chunks: List[Chunk]) -> List[Dict]:
        root, stack = [], []
        for chunk in chunks:
            node = {"chunk": chunk, "children": []}
            while stack and stack[-1][0] >= chunk.level:
                stack.pop()
            (stack[-1][1]["children"] if stack else root).append(node)
            stack.append((chunk.level, node))
        return root
