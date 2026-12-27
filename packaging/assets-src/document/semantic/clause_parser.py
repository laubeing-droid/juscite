"""
Clause Hierarchy Parser - 条款层级解析

解析法律文档的条款层级结构（章 → 节 → 条 → 款 → 项 → 目），
支持按路径查找、按类型检索与条款树差异对比。
"""

from dataclasses import dataclass, field
import re
from typing import Any, Dict, List, Optional

from ._patterns import (
    ARTICLE_INLINE_PATTERN,
    CHAPTER_PATTERN,
    CLAUSE_PATTERN,
    CLAUSE_PATTERN2,
    CN_OR_DIGIT,
    ITEM_PATTERN,
    SECTION_PATTERN,
    SUBITEM_PATTERN,
    is_date_like,
)

_NUMBER_RE = re.compile(CN_OR_DIGIT)
_LEVEL_MAP = {"chapter": 1, "section": 2, "article": 3, "clause": 4, "item": 5, "subitem": 6}


@dataclass
class ClauseNode:
    """条款节点"""
    node_id: str
    type: str  # chapter / section / article / clause / item / subitem / root
    number: str
    title: str
    text: str
    full_text: str = ""
    children: List["ClauseNode"] = field(default_factory=list)
    parent: Optional["ClauseNode"] = None
    metadata: Dict[str, Any] = field(default_factory=dict)

    def path(self) -> str:
        parts, node = [], self
        while node and node.type != "root":
            parts.append(node.title)
            node = node.parent
        return "".join(reversed(parts))

    def find_by_path(self, path: str) -> Optional["ClauseNode"]:
        for child in self.children:
            if path.startswith(child.title):
                remaining = path[len(child.title):]
                return child if not remaining else child.find_by_path(remaining)
            if child.title in path or path in child.title:
                return child
        return None

    def find_by_type(self, node_type: str) -> List["ClauseNode"]:
        results = []
        for child in self.children:
            if child.type == node_type:
                results.append(child)
            results.extend(child.find_by_type(node_type))
        return results

    def to_dict(self) -> Dict[str, Any]:
        return {
            "node_id": self.node_id,
            "type": self.type,
            "number": self.number,
            "title": self.title,
            "text": self.text,
            "full_text": self.full_text or self.text,
            "path": self.path(),
            "children": [c.to_dict() for c in self.children],
            "metadata": self.metadata,
        }


class ClauseHierarchyParser:
    """条款层级解析器"""

    CHAPTER_PATTERN = CHAPTER_PATTERN
    SECTION_PATTERN = SECTION_PATTERN
    ARTICLE_PATTERN = ARTICLE_INLINE_PATTERN
    CLAUSE_PATTERN = CLAUSE_PATTERN
    CLAUSE_PATTERN2 = CLAUSE_PATTERN2
    ITEM_PATTERN = ITEM_PATTERN
    SUBITEM_PATTERN = SUBITEM_PATTERN

    def parse(self, text: str) -> ClauseNode:
        root = ClauseNode("root", "root", "", "文档", "")
        if not text:
            return root
        split_points = self._find_split_points(text)
        if not split_points:
            root.text = root.full_text = text
            return root
        self._build_tree(root, text, split_points)
        self._fill_full_text(root)
        return root

    def _find_split_points(self, text: str) -> List[Dict]:
        rules = (
            (self.CHAPTER_PATTERN, "chapter", True, True, None),
            (self.SECTION_PATTERN, "section", True, True, None),
            (self.ARTICLE_PATTERN, "article", True, False, None),
            (self.CLAUSE_PATTERN, "clause", False, False, "（{}）"),
            (self.CLAUSE_PATTERN2, "clause", False, False, "({})"),
            (self.ITEM_PATTERN, "item", False, False, "{}."),
            (self.SUBITEM_PATTERN, "subitem", False, False, "({})"),
        )
        points = []
        for pattern, kind, extract_num, has_heading, title_fmt in rules:
            for m in pattern.finditer(text):
                if kind == "item" and self._is_date_like(m.group(0)):
                    continue
                g1 = m.group(1)
                points.append({
                    "pos": m.start(),
                    "end": m.end(),
                    "type": kind,
                    "number": self._extract_number(g1) if extract_num else g1,
                    "title": title_fmt.format(g1) if title_fmt else g1,
                    "heading": m.group(2).strip() if has_heading else "",
                })
        points.sort(key=lambda x: x["pos"])
        filtered, seen_pos = [], set()
        for p in points:
            if not any(abs(p["pos"] - sp) < 5 for sp in seen_pos):
                filtered.append(p)
                seen_pos.add(p["pos"])
        return filtered

    def _build_tree(self, root: ClauseNode, text: str, split_points: List[Dict]) -> None:
        if not split_points:
            root.text = text
            return
        stack = [(0, root)]
        for i, point in enumerate(split_points):
            level = _LEVEL_MAP.get(point["type"], 99)
            end_pos = split_points[i + 1]["pos"] if i + 1 < len(split_points) else len(text)
            node_text = text[point["pos"]:end_pos].strip()
            heading = point.get("heading", "")
            body = node_text[len(point["title"]):].strip() if node_text.startswith(point["title"]) else node_text
            body = body.lstrip("，,、.． \n")
            node = ClauseNode(
                f"{point['type']}_{point['number']}", point["type"], point["number"], point["title"],
                body, metadata={"heading": heading} if heading else {},
            )
            while stack and stack[-1][0] >= level:
                stack.pop()
            parent = stack[-1][1] if stack else root
            node.parent = parent
            parent.children.append(node)
            stack.append((level, node))

    def _fill_full_text(self, node: ClauseNode) -> str:
        if not node.children:
            node.full_text = node.text
            return node.text
        parts = [node.text] if node.text else []
        for child in node.children:
            if child_text := self._fill_full_text(child):
                parts.append(f"{child.title}{child_text}" if child.title else child_text)
        node.full_text = "\n".join(parts)
        return node.full_text

    def _extract_number(self, text: str) -> str:
        match = _NUMBER_RE.search(text)
        return match.group(0) if match else ""

    def _is_date_like(self, text: str) -> bool:
        return is_date_like(text)

    def compare_trees(self, tree_a: ClauseNode, tree_b: ClauseNode) -> Dict[str, Any]:
        result: Dict[str, Any] = {"added": [], "removed": [], "modified": [], "unchanged": []}
        a_nodes = {c.title: c for c in tree_a.children}
        b_nodes = {c.title: c for c in tree_b.children}
        for title in sorted(set(a_nodes) | set(b_nodes)):
            if title in a_nodes and title not in b_nodes:
                result["removed"].append(a_nodes[title])
            elif title not in a_nodes:
                result["added"].append(b_nodes[title])
            else:
                a_node, b_node = a_nodes[title], b_nodes[title]
                if a_node.text.strip() != b_node.text.strip():
                    result["modified"].append({"a": a_node, "b": b_node, "path": a_node.path()})
                else:
                    result["unchanged"].append(a_node)
                child_diff = self.compare_trees(a_node, b_node)
                for key in result:
                    result[key].extend(child_diff[key])
        return result
