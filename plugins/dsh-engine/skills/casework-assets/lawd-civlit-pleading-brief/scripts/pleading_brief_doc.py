"""Document model, regex patterns, and structural helpers for validate_pleading_brief.py."""

from __future__ import annotations

import re
from pathlib import Path
from typing import List, Optional, Sequence, Tuple

from _common.legal_patterns import (
    CN_ONLY,
    NUM_CHARS,
    heading_like,
    norm,
    strip_markup,
)
from _common.validator_common import (
    is_separator_row,
    is_table_row,
    load_document_blocks,
    table_cells,
)

BRIEF_SUBHEAD_RE = re.compile(
    r"^(?:#{1,6}\s*)?(?:\*{1,2})?\s*(?:[（(]\s*[" + NUM_CHARS + r"]{1,4}\s*[)）]"
    r"|[" + CN_ONLY + r"]{1,4}\s*[、.．]|\d{1,3}(?:\.\d{1,3})?\s*[.、)）]|第[" + NUM_CHARS + r"]{1,4}[项条点])"
)
TOP_HEAD_RE = re.compile(r"^(?:#{1,4}\s*)?(?:\*{1,2})?\s*[" + CN_ONLY + r"]{1,3}\s*[、.．]")
FOCUS_ITEM_RE = re.compile(
    r"^(?:#{1,6}\s*)?(?:\*{1,2})?\s*(?:(?:争议)?(?:焦点|争点)\s*[" + NUM_CHARS + r"]{1,3}|[（(]\s*[" + NUM_CHARS + r"]{1,4}\s*[)）]|F-?\d{1,3})"
)
FOCUS_CHAPTER_RE = re.compile(r"争议焦点|争点|焦点")
FACT_CHAPTER_RE = re.compile(r"案件事实|事实陈述|事实经过|事实\s*[与和及]?\s*理由|事实认定")
FACT_EXEMPT_SECTION_RE = re.compile(r"无争议|对方自认|自认事实|双方无异议|不争议事实")
FACT_EXEMPT_MARK_RE = re.compile(r"待证事实|待证|待补充|待确认|待核实|待律师")
EVIDENCE_REF_RE = re.compile(
    r"\[\s*证[^\]]{0,30}\]|(?:原告|被告|上诉人|被上诉人|申请人|被申请人|我方|对方|本方)?\s*证据\s*(?:材料\s*)?[" + NUM_CHARS + r"]{1,4}"
    r"|证\s*[" + NUM_CHARS + r"]{1,4}\s*(?:[-—－]\s*P?[" + NUM_CHARS + r"-]{1,10})?\s*(?:号)?|附件\s*[" + NUM_CHARS + r"]{1,4}"
)
EVIDENCE_NO_RE = re.compile(r"证据?\s*[第]?\s*([" + NUM_CHARS + r"]{1,4})")
INSTITUTION_COURT_RE = re.compile(r"人民法院|海事法院|知识产权法院|金融法院|审判长|审判员")
INSTITUTION_ARBI_RE = re.compile(r"仲裁委员会|仲裁院|仲裁中心|仲裁庭|首席仲裁员|仲裁委")
STAGE_RE = re.compile(r"一审|二审|再审|初审|终审|上诉|仲裁|first_instance|second_instance|retrial|arbitration")
_ROLE_W = r"(?:原告|被告|上诉人|被上诉人|申请人|被申请人|再审申请人|第三人)"
ROLE_DECL_RE = re.compile(
    r"(?:我方|本方|本代理人|代理人|委托人|当事人)?\s*(?:诉讼|仲裁)?\s*(?:地位|身份)\s*[：:是为]?\s*(?:一审|二审|再审|初审|终审|仲裁)?\s*" + _ROLE_W
    + r"|(?:我方|本方|本代理人)\s*(?:作为|系|为|是|代理)\s*" + _ROLE_W
    + r"|受\s*" + _ROLE_W + r"[^。\n]{0,25}(?:之?委托)|" + _ROLE_W + r"[^。\n]{0,20}(?:的)?(?:委托)?代理人"
    + r"|(?:担任|作为)\s*" + _ROLE_W + r"[^。\n]{0,15}代理人|场景[^。\n]{0,60}" + _ROLE_W
    + r"|role\s*[:：]\s*(?:plaintiff|defendant|appellant|appellee|applicant|respondent)"
)
SALUTATION_COURT_RE = re.compile(r"审判长|审判员|合议庭")
SALUTATION_ARBI_RE = re.compile(r"仲裁庭|首席仲裁员|独任仲裁员")
DISCLAIMER_A_RE = re.compile(r"辅助生成|AI\s*辅助|智能辅助")
DISCLAIMER_B_RE = re.compile(r"不构成正式法律意见|承办律师审核|律师审核|律师复核|审核修改")
OUTLINE_TITLE_RE = re.compile(r"提纲|大纲|outline")
BRIEF_TITLE_RE = re.compile(r"代理词|代理意见|辩论意见|出庭意见")
CLOSING_REQUEST_RE = re.compile(
    r"综上所述|综上，|综上,|恳请|请依法|请求(?:法庭|贵院|仲裁庭|合议庭)|结尾请求|请求事项|判令|判如所请"
    r"|驳回(?:原告|上诉|申请人)|维持原判|撤销原判|依法改判|发回重审|支持(?:全部|部分)?(?:诉讼请求|仲裁请求)"
)
SIGN_AGENT_RE = re.compile(r"代理人|委托代理人|出庭代理人")
SIGN_FIRM_RE = re.compile(r"律师事务所|律所")
SIGN_DATE_RE = re.compile(r"\d{4}\s*年\s*\d{1,2}\s*月|年\s+月\s+日|年\s*月\s*日|\d{4}-\d{1,2}-\d{1,2}")
SALUTATION_ANY_RE = re.compile(r"尊敬的\s*(?:审判长|审判员|仲裁庭|首席仲裁员|合议庭)|审判长、审判员|仲裁庭、首席仲裁员")
REVIEW_NOTE_RE = re.compile(r"待律师人工复核|需律师人工复核|待律师复核|检索结果不足|检索不足|人工复核")
GAP_TITLE_RE = re.compile(r"材料缺口清单|材料缺口|缺口清单")
GAP_LEVEL_RE = re.compile(r"必需|强烈建议|可选|最低启动条件")
PENDING_MARK_RE = re.compile(r"待补充|待确认|未齐备|待提供|待核实")
BRIEF_FACT_SECTION_RE = re.compile(r"案件事实|事实陈述|事实经过|事实\s*[与和及]?\s*理由|事实认定|一审裁判|裁判要点|认定事实|裁判事实|裁决事实")
BRIEF_LAW_SECTION_RE = re.compile(r"法律依据|法律适用|法律论证|法律规定|法条")
MATRIX_COL_GROUPS: List[Tuple[str, re.Pattern]] = [
    ("争点", re.compile(r"争点|争议焦点|焦点")), ("我方主张/立场", re.compile(r"主张|立场|意见|观点")),
    ("事实", re.compile(r"事实")), ("证据", re.compile(r"证据|证明|锚点")), ("法律", re.compile(r"法律|法条|法规|依据")),
]
PLACEHOLDER_WORDS = {
    "待补充", "待填", "待填写", "待定", "待确认", "待完善", "待写", "略", "无", "暂无",
    "na", "n/a", "tbd", "todo", "xx", "xxx", "示例", "同上", "见上", "略述",
}
PLACEHOLDER_PUNCT_RE = re.compile(r"^[\s\-—–_.。、,，;；:：…·*#/\\|]+$")
PLACEHOLDER_BRACKET_RE = re.compile(r"^[\[\(（<【]?[^\]\)）>】]{0,10}[\]\)）>】]?$")

MIN_FACT_LEN, MIN_FOCUS_LEN, MIN_MATRIX_CELL = 20, 40, 2
UNANCHORED_MIN, UNANCHORED_RATIO = 3, 0.5
MIN_BRIEF_LEN, MIN_BRIEF_NEW_LEN, MIN_BRIEF_SECTION_HIT = 400, 200, 2


class Doc:
    def __init__(self, path: Path, label: str):
        self.path, self.label = path, label
        self.blocks, self.extras = load_document_blocks(path, collapse_single=True)
        self.text = "\n".join(self.blocks + self.extras)
        self.lines = self.text.splitlines()
        self.head = [b for b in self.blocks if b.strip()][:15]

    @property
    def name(self) -> str:
        return self.path.name


def is_placeholder(cell: str) -> bool:
    s = norm(cell)
    if not s:
        return True
    if re.search(r"证\s*[" + NUM_CHARS + r"]|待证|《|第[" + NUM_CHARS + r"]+条", s):
        return False
    inner = re.sub(r"[\[\]\(\)（）<>【】]", "", s)
    return (
        s.lower() in PLACEHOLDER_WORDS
        or bool(PLACEHOLDER_PUNCT_RE.fullmatch(s))
        or inner.lower() in PLACEHOLDER_WORDS
        or (len(s) < MIN_MATRIX_CELL and bool(PLACEHOLDER_BRACKET_RE.fullmatch(s)))
    )


def chapter_spans(lines: Sequence[str], keyword_re: re.Pattern) -> List[Tuple[int, int]]:
    tops = [i for i, l in enumerate(lines) if TOP_HEAD_RE.match(l.strip()) and heading_like(l) and not is_table_row(l)]
    starts = [i for i in tops if keyword_re.search(strip_markup(lines[i]))]
    if starts:
        return [
            (s, next((i for i in tops if i > s and not keyword_re.search(strip_markup(lines[i]))), len(lines)))
            for s in starts
        ]
    mds = [i for i, l in enumerate(lines) if re.match(r"^#{1,6}\s", l.strip()) and heading_like(l)]
    spans: List[Tuple[int, int]] = []
    for s in [i for i in mds if keyword_re.search(strip_markup(lines[i]))]:
        lvl = len(re.match(r"^#+", lines[s].strip()).group(0))  # type: ignore[union-attr]
        end = next(
            (i for i in mds if i > s and len(re.match(r"^#+", lines[i].strip()).group(0)) <= lvl and not keyword_re.search(strip_markup(lines[i]))),  # type: ignore[union-attr]
            len(lines),
        )
        spans.append((s, end))
    return spans


def split_items(lines: Sequence[str], item_re: re.Pattern) -> List[Tuple[str, List[str]]]:
    items, title, buf = [], None, []
    for line in lines:
        s = line.strip()
        if s and item_re.match(s) and heading_like(line) and not is_table_row(line):
            if title is not None:
                items.append((title, buf))
            title, buf = s, []
        elif title is not None:
            buf.append(line)
    if title is not None:
        items.append((title, buf))
    return items


def focus_items(doc: Doc) -> List[Tuple[str, List[str]]]:
    items = [it for s, e in chapter_spans(doc.lines, FOCUS_CHAPTER_RE) for it in split_items(doc.lines[s + 1 : e], FOCUS_ITEM_RE)]
    return items or split_items(doc.lines, re.compile(r"^(?:#{1,6}\s*)?(?:\*{1,2})?\s*(?:争议)?(?:焦点|争点)\s*[" + NUM_CHARS + r"]{1,3}"))


def read_tables(lines: Sequence[str]) -> List[List[List[str]]]:
    tables, cur = [], []
    for line in lines:
        if is_table_row(line):
            if not is_separator_row(line):
                cur.append(table_cells(line))
        elif cur:
            tables.append(cur)
            cur = []
    if cur:
        tables.append(cur)
    return tables
