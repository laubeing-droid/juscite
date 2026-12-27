"""Check functions and section/citation analysis for validate_judge_report.py."""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Set, Tuple

from _common.legal_patterns import (
    ARTICLE_RE,
    CITATION_RE,
    CN_ONLY,
    NON_STATUTE_PREFIX_RE,
    NUM_CHARS,
    STATUTE_NAME_RE,
    _N,
    cn_num_to_int,
    norm,
)
from _common.validator_common import InputError, is_separator_row, is_table_row

BACKREF_EXT_RE = re.compile(
    r"(?:该法|本法|上述法律|前述法律|同法|该司法解释|该解释|上述解释|该条例|"
    r"上述条例|该规定|上述规定|前引法条|上引法条)\s*(?:之|的)?\s*$"
)
NON_BRACKET_CITATION_RE = re.compile(
    r"([\u4e00-\u9fa5]{2,24}?(?:法|法典|宪法|条例|规定|解释|办法|细则|规则|通知|意见|纪要|批复|决定|准则|标准|规范))"
    r"\s*(?:之|的)?\s*第\s*[" + NUM_CHARS + r"]+\s*条"
)
GENERIC_LAW_EXACT = {"该法", "本法", "同法", "该条例", "该解释", "该司法解释", "上述规定"}
GENERIC_LAW_SUFFIX = (
    "法律规定", "行政法规", "地方性法规", "部门规章", "司法解释", "相关规定", "有关规定",
    "该规定", "该项规定", "本条规定", "前款规定", "上述法律", "前述法律", "合同规定", "公司规定", "单位规定",
)
JUDGE_CASE_NO_RE = re.compile(r"[（(]\s*(?:19|20)\d{2}\s*[）)]\s*[^\n，,。；;：:、]{2,24}?\d+\s*号")
CLAIM_ORD_A_RE = re.compile(r"第\s*(" + _N + r")\s*项\s*(?:之)?\s*(?:诉讼请求|诉请|请求|主张)")
CLAIM_ORD_B_RE = re.compile(r"(?:诉讼请求|诉请|请求)\s*[（(]?\s*(" + _N + r")\s*[）)]?(?![" + NUM_CHARS + r"])")
JUDGE_MISSING_RE = re.compile(
    r"材料未提供|未提供材料|材料缺失|证据未提供|未提交证据|尚未提供|暂未提供|"
    r"待用户补充|待补充材料|待当事人补充|材料待提供|（未提供）|\(未提供\)|【未提供】|无法获取材料|材料不详|未见材料"
)
LIMITED_DISCLAIMER_RE = re.compile(r"因材料不完整[，,]\s*分析深度受限|分析深度受限|检索结果不足|检索服务暂时不可用|未经检索验证")
RETRIEVAL_SHORT_RE = re.compile(r"检索结果不足|检索服务暂时不可用|未经检索验证|检索结果为空")
TEMPLATE_NAME_PATTERNS = ("template", "example", "sample", "knowledge-base", "knowledge_base", "readme", "changelog", "skill.md", "模板", "示例", "样例", "知识库", "规范")
TEMPLATE_TITLE_PATTERNS = ("输出格式模板", "格式模板", "模板", "template", "示例", "样例", "知识库", "格式规范", "填写说明")
CHECKLIST_ITEM_RE = re.compile(r"^\s*(?:[-*+]\s*)?\[\s*[xX ]?\s*\]|^\s*[-*+•·]\s+\S|^\s*□|^\s*☐")
LIST_ITEM_RE = re.compile(r"^\s*(?:[-*+•·]\s|\[\s*[xX ]?\s*\]|□|☐|\d{1,2}[.)、]\s)")
LEADING_ORDINAL_RE = re.compile(r"^(?:第?[" + CN_ONLY + r"]{1,3}[、.．)）]|[（(]\s*[" + NUM_CHARS + r"]{1,3}\s*[）)]|\d{1,2}[.、)）])\s*")

MARKER_COVERAGE = 0.5
HEADING_MAX_LEN = 60
TITLE_ZONE_LINES = 12
DEFAULT_MIN_CHARS = 350
CHECKLIST_MIN_CHARS = 120
DEFAULT_CHECKLIST_ITEMS = 8
DEFAULT_MAX_MISSING = 8
MIN_CLAIM_SUBSTANCE = 40
MIN_DUP_CHARS = 8
MIN_DUP_COUNT = 3
SUB_HEADING_MAX = 20

PARTS: Tuple[Dict[str, object], ...] = (
    {"idx": 1, "ordinal": "第一编", "label": "案件事实法庭认定模拟", "markers": ("案件事实法庭认定模拟", "事实法庭认定模拟", "案件事实法庭认定", "事实法庭认定", "法庭认定模拟", "事实认定模拟")},
    {"idx": 2, "ordinal": "第二编", "label": "争议焦点法庭归纳模拟", "markers": ("争议焦点法庭归纳模拟", "争议焦点法庭归纳", "焦点法庭归纳", "争议焦点归纳模拟", "争议焦点归纳")},
    {"idx": 3, "ordinal": "第三编", "label": "法律法规检索与适用分析", "markers": ("法律法规检索与适用分析", "法律法规检索与适用", "法律法规检索", "法规检索与适用", "法律适用分析")},
    {"idx": 4, "ordinal": "第四编", "label": "类案检索与裁判规则分析", "markers": ("类案检索与裁判规则分析", "类案检索与裁判规则", "类案检索", "裁判规则分析")},
    {"idx": 5, "ordinal": "第五编", "label": "诉讼请求支持度法庭评估", "markers": ("诉讼请求支持度法庭评估", "诉讼请求支持度", "诉请支持度评估", "诉请支持度")},
    {"idx": 6, "ordinal": "第六编", "label": "模拟裁判文书", "markers": ("模拟裁判文书", "模拟判决书", "模拟裁决书")},
    {"idx": 7, "ordinal": "第七编", "label": "案件弱点识别与补强建议", "markers": ("案件弱点识别与补强建议", "案件弱点识别", "弱点识别与补强", "弱点识别")},
    {"idx": 8, "ordinal": "第八编", "label": "庭审发问与辩论模拟推演", "markers": ("庭审发问与辩论模拟推演", "庭审发问与辩论", "发问与辩论模拟推演", "发问与辩论推演", "辩论模拟推演")},
    {"idx": 9, "ordinal": "第九编", "label": "裁判结果预判与后续策略", "markers": ("裁判结果预判与后续策略", "裁判结果预判", "结果预判与后续策略", "裁判结果综合预判")},
    {"idx": 10, "ordinal": "第十编", "label": "庭前准备检查清单", "markers": ("庭前准备检查清单", "庭前检查清单", "庭前准备清单", "庭前准备检查表")},
)


def judge_substantive_length(text: str) -> int:
    return sum(
        1 for ch in text
        if not ch.isspace() and ch != "\ufffd" and unicodedata.category(ch) not in {"Cc", "Cf", "Cs", "Co", "Cn"}
    )


def strip_heading_markup(line: str) -> str:
    s = re.sub(r"^[#>\-*\s|=]+", "", line.strip()).replace("**", "").replace("*", "").strip()
    s = s.strip("━─—–═＝=~・·|").strip().strip("【】〖〗[]《》<>").strip()
    return s.strip("：:、.。 ").strip()


def is_decoration(line: str) -> bool:
    return bool(re.fullmatch(r"[\s━─—–═＝=*#~_·・]+", line.strip()))


def heading_like(line: str) -> bool:
    if is_table_row(line) or is_separator_row(line) or is_decoration(line):
        return False
    return 0 < len(strip_heading_markup(line)) <= HEADING_MAX_LEN


def reject_template(path: Path, lines: Sequence[str]) -> None:
    hit_name = next((p for p in TEMPLATE_NAME_PATTERNS if p in path.name.lower()), None)
    title_zone = [strip_heading_markup(ln) for ln in lines if ln.strip()][:TITLE_ZONE_LINES]
    hit_title = next((p for ln in title_zone for p in TEMPLATE_TITLE_PATTERNS if p in ln.lower()), None)
    if hit_name or hit_title:
        why = f"文件名含「{hit_name}」" if hit_name else f"标题区含「{hit_title}」"
        raise InputError(f"{path.name} 看起来是模板/示例/知识库文件（{why}），不是待交付的模拟裁判报告。请传入本案实际生成的报告文件。")


def part_hits(lines: Sequence[str]) -> Dict[int, List[int]]:
    hits: Dict[int, List[int]] = {int(p["idx"]): [] for p in PARTS}
    for i, line in enumerate(lines):
        if not heading_like(line):
            continue
        cleaned = strip_heading_markup(line)
        flat = norm(cleaned)
        if not flat:
            continue
        is_list = bool(LIST_ITEM_RE.match(line))
        core = norm(LEADING_ORDINAL_RE.sub("", cleaned))
        for p in PARTS:
            idx = int(p["idx"])
            if str(p["ordinal"]) in flat:
                hits[idx].append(i)
            elif not is_list and core:
                best = max((len(m) for m in p["markers"] if m in core), default=0)  # type: ignore[attr-defined]
                if best and best / len(core) >= MARKER_COVERAGE:
                    hits[idx].append(i)
    return hits


def choose_sections(lines: Sequence[str], hits: Dict[int, List[int]]) -> Dict[int, Tuple[int, int]]:
    all_hits = [(pos, idx) for idx, positions in hits.items() for pos in positions]
    chosen: Dict[int, Tuple[int, int]] = {}
    for idx, positions in hits.items():
        others = sorted({pos for pos, j in all_hits if j != idx})
        best: Optional[Tuple[int, int, int]] = None
        for start in positions:
            nxt = [b for b in others if b > start]
            end = nxt[0] if nxt else len(lines)
            score = judge_substantive_length("\n".join(lines[start + 1 : end]))
            if best is None or score > best[0]:
                best = (score, start, end)
        if best is not None:
            chosen[idx] = (best[1], best[2])
    return chosen


def section_body(lines: Sequence[str], span: Tuple[int, int]) -> str:
    return "\n".join(lines[span[0] + 1 : span[1]])


def analyze_repetition(text: str) -> Tuple[List[Tuple[str, str, int]], int]:
    dups: List[Tuple[str, str, int]] = []
    seen: Set[str] = set()
    line_counts = Counter(norm(ln) for ln in text.splitlines() if judge_substantive_length(norm(ln)) >= MIN_DUP_CHARS)
    for key, n in line_counts.items():
        if n >= MIN_DUP_COUNT:
            sample = next(ln.strip() for ln in text.splitlines() if norm(ln) == key)
            dups.append(("行", sample, n))
            seen.add(key)
    sent_counts = Counter(norm(c) for c in re.split(r"[。；;！!？?\n]+", text) if judge_substantive_length(norm(c)) >= MIN_DUP_CHARS)
    for key, n in sent_counts.items():
        if n >= MIN_DUP_COUNT and key not in seen:
            dups.append(("句", key, n))
    return dups, sum(judge_substantive_length(k) for k in sent_counts)


def build_regions(lines: Sequence[str], chosen: Dict[int, Tuple[int, int]]) -> List[Tuple[int, str]]:
    region_of = {i: idx for idx, (s, e) in chosen.items() for i in range(s + 1, e)}
    regions: List[Tuple[int, str]] = []
    cur_label: Optional[int] = None
    cur: List[str] = []
    for i, line in enumerate(lines):
        label = region_of.get(i, 0)
        if cur_label is not None and label != cur_label:
            regions.append((cur_label, "\n".join(cur)))
            cur = []
        cur_label = label
        cur.append(line)
    if cur_label is not None:
        regions.append((cur_label, "\n".join(cur)))
    return regions


def _collect_law_name_matches(text: str) -> List[Tuple[int, int, str]]:
    out = [(m.start(), m.end(), m.group(1)) for m in re.finditer(r"《([^《》\n]{2,80}?)》", text) if STATUTE_NAME_RE.search(m.group(1))]
    for m in NON_BRACKET_CITATION_RE.finditer(text):
        name = m.group(1)
        if name not in GENERIC_LAW_EXACT and not any(name.endswith(sfx) for sfx in GENERIC_LAW_SUFFIX):
            out.append((m.start(), m.end(), name))
    return out


def _is_sub_heading(line: str) -> bool:
    if is_table_row(line) or is_separator_row(line) or is_decoration(line):
        return False
    s = line.strip()
    flat = norm(strip_heading_markup(s))
    if not s or not flat or len(flat) > SUB_HEADING_MAX:
        return False
    return bool(re.match(r"^#{1,6}\s", s) or (s.startswith("【") and s.endswith("】")) or LEADING_ORDINAL_RE.match(s))


def classify_bare_articles_contextual(text: str, citations: Sequence[re.Match]) -> Tuple[List[re.Match], List[re.Match], List[re.Match]]:
    spans = [m.span() for m in citations]
    starts = [0]
    offset = 0
    for ln in text.splitlines(keepends=True):
        if offset > 0 and _is_sub_heading(ln):
            starts.append(offset)
        offset += len(ln)
    starts.append(len(text))
    ranges = [(starts[i], starts[i + 1], text[starts[i] : starts[i + 1]]) for i in range(len(starts) - 1)]
    block_matches = [_collect_law_name_matches(t) for _, _, t in ranges]
    non_statute, attributed, bare = [], [], []
    for m in ARTICLE_RE.finditer(text):
        pos = m.start()
        if any(s <= pos < e for s, e in spans):
            continue
        prefix = text[max(0, pos - 20) : pos]
        if NON_STATUTE_PREFIX_RE.search(prefix):
            non_statute.append(m)
            continue
        bidx = next(i for i, (s, e, _) in enumerate(ranges) if s <= pos < e)
        bstart = ranges[bidx][0]
        if any(bstart + ns < pos for ns, _, _ in block_matches[bidx]):
            attributed.append(m)
        else:
            bare.append(m)
    return non_statute, attributed, bare


def claim_evaluations(section: str) -> Tuple[Dict[int, int], Set[str], int]:
    marks = sorted((m.start(), m.group(1)) for rgx in (CLAIM_ORD_A_RE, CLAIM_ORD_B_RE) for m in rgx.finditer(section))
    sizes: Dict[int, int] = {}
    other: Set[str] = set()
    for i, (pos, raw) in enumerate(marks):
        end = marks[i + 1][0] if i + 1 < len(marks) else len(section)
        num = cn_num_to_int(raw)
        if num is None:
            other.add(raw)
        else:
            sizes[num] = max(sizes.get(num, 0), judge_substantive_length(section[pos:end]))
    return sizes, other, len(marks)
