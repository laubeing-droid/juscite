"""SSOT for shared legal regexes, Chinese numeral parsing, statute citation checks, and amounts."""

from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation
from typing import List, Optional, Sequence, Set, Tuple

TEXT_SUFFIXES = {".md", ".markdown", ".txt", ".text"}
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
W_NS = W

CN_DIGITS = {
    "零": 0, "〇": 0, "○": 0,
    "一": 1, "二": 2, "两": 2, "三": 3, "四": 4,
    "五": 5, "六": 6, "七": 7, "八": 8, "九": 9,
}
CN_DIGITS_FULL = {
    **CN_DIGITS,
    "壹": 1, "贰": 2, "叁": 3, "肆": 4, "伍": 5,
    "陆": 6, "柒": 7, "捌": 8, "玖": 9,
}
CN_UNITS = {"十": 10, "百": 100, "千": 1000}
CN_UNITS_FULL = {**CN_UNITS, "拾": 10, "佰": 100, "仟": 1000}

NUM_CHARS = "零〇○一二两三四五六七八九十百千0123456789"
NUM_CHARS_FULL = "零〇○一壹二贰两三叁四肆五伍六陆七柒八捌九玖十拾百佰千仟0123456789０-９"
CN_ONLY = "零〇○一二两三四五六七八九十百千"

_N = "[" + NUM_CHARS + "]+"
_SUFFIX = r"(?:\s*第" + _N + r"[款项])*"

CITATION_RE = re.compile(
    r"《([^《》\n]{2,80}?)》"
    r"(?:\s*[（(][^）)\n]{0,60}[）)])?"
    r"\s*(?:之|的)?\s*"
    r"第(" + _N + r")条" + _SUFFIX
    + r"((?:\s*[、，,;；和与及]?\s*第" + _N + r"条" + _SUFFIX + r")*)"
)
ARTICLE_RE = re.compile(r"第(" + _N + r")条")

NON_STATUTE_PREFIX_RE = re.compile(
    r"(?:合同|协议|合约|契约|章程|规约|公约|条款|细则|规则|规程|议事规则|管理规约|"
    r"业主公约|标准|规范|附件|附则|备忘录|意向书|承诺书|授权书|决议|判决|裁定|裁决|"
    r"调解书|通知|保单|制度|手册|须知|说明|方案|纪要|清单|明细)"
    r"\s*(?:书|文本)?\s*(?:之|的|中|里)?\s*$"
)
BACKREF_RE = re.compile(
    r"(?:该法|本法|上述法律|前述法律|同法|该司法解释|该解释|上述解释|该条例|"
    r"上述条例|该规定|上述规定)\s*(?:之|的)?\s*$"
)
STATUTE_NAME_RE = re.compile(
    r"(?:法|法典|宪法|条例|规定|解释|办法|细则|规则|通知|意见|纪要|批复|决定|准则|"
    r"标准|规范)$"
)
SUBHEAD_RE = re.compile(
    r"^(?:#{1,6}\s*)?(?:\*{1,2})?\s*(?:"
    r"[（(]\s*[" + NUM_CHARS + r"]{1,4}\s*[)）]"
    r"|[" + CN_ONLY + r"]{1,4}\s*[、.．]"
    r"|\d{1,3}\s*[.、)）]"
    r"|第[" + NUM_CHARS + r"]{1,4}[项条点]"
    r")"
)
LOOKBACK_FOR_LAW = 120

PLACEHOLDER_RE = re.compile(
    r"待补充|待填写|待确认|待核实|TBD|TODO|X{2,}|x{2,}|×{2,}|_{3,}"
    r"|【[^】]{0,50}(?:待|假设|填写|补充|确认|核实)[^】]{0,50}】",
    re.IGNORECASE,
)
DATE_RE = re.compile(
    r"(?:20\d{2}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|20\d{2}[-/.]\d{1,2}[-/.]\d{1,2})"
)
COURT_RE = re.compile(r"[\u4e00-\u9fa5]{2,30}(?:人民法院|海事法院|知识产权法院|金融法院)")
CASE_NO_RE = re.compile(r"[（(]\s*\d{4}\s*[）)]\s*[^\s，,。；;]{1,30}?号")
CASE_NO_STRICT_RE = re.compile(
    r"[（(〔［\[]\s*\d{4}\s*[）)〕］\]][\u4e00-\u9fa5A-Za-z0-9]{1,12}?\d+号"
)
AMOUNT_RE = re.compile(r"(?:人民币\s*|[￥¥]\s*)?([0-9][0-9,]*(?:\.\d+)?)\s*(万)?\s*元")
MISSING_MARKER_RE = re.compile(r"缺失|未提供|待补充|待核验|暂缺|无记录|未查到|未披露")

_FULLWIDTH_TRANS = {ord(c): ord("0") + i for i, c in enumerate("０１２３４５６７８９")}


def compact(value: str) -> str:
    return re.sub(r"\s+", "", value)


norm = compact


def strip_markup(line: str) -> str:
    s = line.strip()
    s = re.sub(r"^[#>\-*\s|]+", "", s)
    s = s.replace("**", "").replace("*", "").strip()
    return s.rstrip("|").strip()


def heading_like(line: str, max_len: int = 40) -> bool:
    return len(strip_markup(line)) <= max_len


def cn_num_to_int(text: str, *, full: bool = False) -> Optional[int]:
    s = re.sub(r"\s+", "", str(text)).strip() if full else str(text).strip()
    if not s:
        return None
    if full:
        s = s.translate(_FULLWIDTH_TRANS)
    if s.isdigit():
        return int(s)
    digits = CN_DIGITS_FULL if full else CN_DIGITS
    units = CN_UNITS_FULL if full else CN_UNITS
    total, current, valid = 0, 0, False
    for ch in s:
        if ch in digits:
            current = digits[ch]
            valid = True
        elif ch in units:
            total += (current or 1) * units[ch]
            current = 0
            valid = True
        else:
            return None
    return total + current if valid else None


def to_amount(raw: str, unit: str = "", error_cls: type[Exception] = ValueError) -> Decimal:
    try:
        value = Decimal(raw.replace(",", ""))
    except InvalidOperation as exc:
        raise error_cls(f"无法识别金额参数：{raw}") from exc
    return value * (Decimal("10000") if unit else Decimal("1"))


def extract_amounts(text: str) -> Set[Decimal]:
    found: Set[Decimal] = set()
    for raw, unit in AMOUNT_RE.findall(text):
        try:
            found.add(to_amount(raw, unit))
        except ValueError:
            continue
    return found


def parse_amount(raw: str, error_cls: type[Exception] = ValueError) -> Decimal:
    match = re.fullmatch(
        r"\s*(?:人民币\s*|[￥¥]\s*)?([0-9][0-9,]*(?:\.\d+)?)\s*(万)?\s*(?:元)?\s*",
        raw,
    )
    if not match:
        raise error_cls(f"无法识别金额参数：{raw}")
    return to_amount(match.group(1), match.group(2) or "", error_cls=error_cls)


def sentence_head(text: str, pos: int) -> str:
    start = max((text.rfind(ch, 0, pos) for ch in "。；;！!？?\n"), default=-1)
    return text[start + 1 : pos]


def statute_citations(text: str) -> List[re.Match]:
    return [m for m in CITATION_RE.finditer(text) if STATUTE_NAME_RE.search(m.group(1).strip())]


def law_name_nearby(text: str, pos: int, lookback: int = LOOKBACK_FOR_LAW) -> bool:
    window = text[max(0, pos - lookback) : pos]
    return any(STATUTE_NAME_RE.search(name.strip()) for name in re.findall(r"《([^《》\n]{2,80}?)》", window))


def classify_bare_articles(
    text: str,
    citations: Sequence[re.Match],
    *,
    lookback: int = LOOKBACK_FOR_LAW,
) -> Tuple[List[re.Match], List[re.Match], List[re.Match]]:
    """Classify uncovered '第X条' into (non_statute, attributed, bare)."""
    spans = [m.span() for m in citations]
    has_statute = bool(statute_citations(text))
    non_statute: List[re.Match] = []
    attributed: List[re.Match] = []
    bare: List[re.Match] = []
    for m in ARTICLE_RE.finditer(text):
        pos = m.start()
        if any(s <= pos < e for s, e in spans):
            continue
        prefix = text[max(0, pos - 20) : pos]
        if NON_STATUTE_PREFIX_RE.search(prefix):
            non_statute.append(m)
        elif has_statute and BACKREF_RE.search(prefix):
            attributed.append(m)
        elif any(STATUTE_NAME_RE.search(n.strip()) for n in re.findall(r"《([^《》\n]{2,80}?)》", sentence_head(text, pos))):
            attributed.append(m)
        elif law_name_nearby(text, pos, lookback):
            attributed.append(m)
        else:
            bare.append(m)
    return non_statute, attributed, bare
