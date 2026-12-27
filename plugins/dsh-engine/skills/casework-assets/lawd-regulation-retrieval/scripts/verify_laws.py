#!/usr/bin/env python3
"""lawd-regulation-retrieval 法条引用核验门禁（防幻觉 / 防缺漏）。

用法：python3 verify_laws.py --json <归一化 JSON> --doc <交付物 md/txt/docx> [--require-citations]
退出码：0=通过（可能含警告）；1=拦截；2=输入错误。
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from typing import Any, List, Optional, Set, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from _common.legal_patterns import NUM_CHARS_FULL, TEXT_SUFFIXES, cn_num_to_int
from _common.validator_common import InputError, load_json_file, load_text_or_docx_xml

NAME_KEYS = {"lawname", "law_name", "法规名称", "法律名称"}
ORDER_KEYS = {
    "laworder", "law_order", "articlenumber", "article_number",
    "articleno", "article_no", "条号", "条款编号", "条款号",
}
NON_STATUTE_SUFFIXES = (
    "合同", "协议", "章程", "承诺书", "确认书", "备忘录", "纪要",
    "说明书", "投标书", "标书", "报告书", "招股书",
)

_NUM = "[" + NUM_CHARS_FULL + "]+"
_SUB = r"(?:\s*第" + _NUM + r"[款项目]\s*)*"
_ART = r"第" + _NUM + r"条(?:之" + _NUM + r")?"
_SEP = r"(?:\s*[、，,;；]\s*(?:和|与|及|以及)?\s*|\s*(?:和|与|及|以及)\s*)"

ARTICLE_FULL_RE = re.compile(r"第(" + _NUM + r")条(?:之(" + _NUM + r"))?")
LAW_CITATION_RE = re.compile(
    r"《(?P<law>[^《》\n]{2,80}?)》"
    r"(?:\s*(?:（[^（）\n]{0,60}）|\([^()\n]{0,60}\)))?"
    r"\s*(?P<first>" + _ART + r")" + _SUB
    + r"(?P<more>(?:" + _SEP + _ART + _SUB + r")*)"
)
VALUE_PLACEHOLDERS = {
    "", "-", "--", "—", "–", "/", "n/a", "na", "none", "null", "nil",
    "未提供", "未填写", "未知", "无", "空", "略", "待补充", "待填写", "tbd",
    "...", "…", "xxx", "xx", "待定", "省略",
}
SEARCH_NOTE_FIELDS: Tuple[Tuple[str, Tuple[str, ...]], ...] = (
    ("query", (r"query", r"检\s*索\s*词", r"查\s*询\s*词", r"查\s*询")),
    ("keywords", (r"keywords", r"关\s*键\s*词", r"关\s*键\s*字")),
    ("size", (r"--\s*size", r"\bsize\b", r"返\s*回\s*条\s*数", r"条\s*数", r"每\s*页")),
    ("执行时间", (r"执\s*行\s*时\s*间", r"检\s*索\s*时\s*间", r"时\s*间")),
)
PRC_PREFIX = "中华人民共和国"
ArticleKey = Tuple[str, Any, int]


def article_key(raw: str) -> ArticleKey:
    s = re.sub(r"\s+", "", str(raw))
    m = ARTICLE_FULL_RE.search(s)
    if m:
        num = cn_num_to_int(m.group(1), full=True)
        sub = cn_num_to_int(m.group(2), full=True) if m.group(2) else 0
        if num is not None and sub is not None:
            return ("num", num, sub)
    num = cn_num_to_int(s, full=True)
    return ("num", num, 0) if num is not None else ("str", s, 0)


def article_keys_of_field(value: str) -> Set[ArticleKey]:
    keys = {article_key(m.group(0)) for m in ARTICLE_FULL_RE.finditer(str(value))}
    return keys or {article_key(value)}


def normalize_law_name(name: str) -> str:
    return re.sub(r"\s+", "", str(name)).strip("《》 \u3000")


def names_match(cited: str, record_name: str) -> bool:
    a, b = normalize_law_name(cited), normalize_law_name(record_name)
    if not a or not b:
        return False
    if a == b:
        return True
    stripped = a.removeprefix(PRC_PREFIX)
    return bool(stripped) and stripped == b.removeprefix(PRC_PREFIX)


class LawRecord:
    __slots__ = ("path", "names", "orders")

    def __init__(self, path: str, names: List[Tuple[str, str]], orders: List[Tuple[str, str, Set[ArticleKey]]]) -> None:
        self.path, self.names, self.orders = path, names, orders


def collect_records(node: Any) -> List[LawRecord]:
    records: List[LawRecord] = []

    def walk(n: Any, path: str) -> None:
        if isinstance(n, dict):
            names, orders = [], []
            for key, value in n.items():
                k = str(key).strip().lower()
                text = value.strip() if isinstance(value, str) else (str(value) if isinstance(value, (int, float)) else "")
                if not text:
                    continue
                if k in NAME_KEYS:
                    names.append((str(key), text))
                elif k in ORDER_KEYS:
                    orders.append((str(key), text, article_keys_of_field(text)))
            if names:
                records.append(LawRecord(path or "$", names, orders))
            for key, value in n.items():
                walk(value, f"{path}.{key}" if path else str(key))
        elif isinstance(n, list):
            for i, item in enumerate(n):
                walk(item, f"{path}[{i}]")

    walk(node, "")
    return records


def match_citation(law: str, article: str, records: List[LawRecord]) -> Tuple[Optional[str], Optional[str]]:
    target = article_key(article)
    name_hits = [
        (rec, nk, nv)
        for rec in records
        for nk, nv in rec.names
        if names_match(law, nv)
    ]
    if not name_hits:
        return None, "法规名未出现在检索 JSON 的法规名字段（lawName 等）中"
    for rec, nk, nv in name_hits:
        for fn, fv, keys in rec.orders:
            if target in keys:
                return f'{rec.path}（{nk}="{nv}"，{fn}="{fv}"）', None
    known: List[str] = []
    for rec, _, _ in name_hits:
        for _, fv, _ in rec.orders:
            if fv not in known:
                known.append(fv)
    detail = ("该法在 JSON 中仅有条号：" + "、".join(known)) if known else "该法在 JSON 中无条号字段（lawOrder 等），仅命中整部法律，未取到具体条文"
    return None, f"法规名命中 {len(name_hits)} 条记录，但条号字段不匹配（{detail}）"


def validate_contract(data: Any, records: List[LawRecord]) -> Tuple[List[str], List[str], List[str]]:
    checks, warns, errors = [], [], []
    law_result = data["data"].get("lawResult") if isinstance(data, dict) and isinstance(data.get("data"), dict) else None
    explicit_empty = isinstance(law_result, list) and not law_result
    if records:
        with_order = sum(1 for r in records if r.orders)
        checks.append(f"JSON 识别出 {len(records)} 条法条记录（含法规名专用字段），其中 {with_order} 条带条号字段")
        if isinstance(law_result, list):
            checks.append(f"JSON 符合归一化契约：data.lawResult 为数组（{len(law_result)} 项）")
        else:
            warns.append(f"JSON 未见 data.lawResult 数组（结构偏离 references/response-schema.md），已按专用字段名识别出 {len(records)} 条记录；建议按契约落盘")
        if with_order == 0:
            warns.append("JSON 中所有记录均无条号字段（lawOrder 等），任何“第X条”引用都无法溯源")
    elif explicit_empty:
        checks.append("JSON 符合归一化契约，但 data.lawResult 为 0 条（本次检索无结果）")
        warns.append("本次检索无任何法条结果，交付物不得引用具体法条")
    else:
        errors.append(
            "检索结果未按归一化契约落盘：JSON 中识别不出任何含法规名专用字段（lawName / law_name / 法规名称 / 法律名称）的法条记录，无法进行引用溯源。"
            "请按 references/response-schema.md 归一化后重新落盘再跑门禁（本脚本不会降级为宽松匹配放行）"
        )
    if isinstance(data, dict) and data.get("success") is False:
        warns.append("JSON 中 success=false（本次检索标记为失败），请确认交付物是否应引用其结果")
    return checks, warns, errors


def extract_citations(text: str) -> Tuple[List[Tuple[str, str]], List[Tuple[str, str]]]:
    cited, skipped = [], []
    for m in LAW_CITATION_RE.finditer(text):
        law = normalize_law_name(m.group("law"))
        if not law:
            continue
        articles = [m.group("first")] + [a.group(0) for a in ARTICLE_FULL_RE.finditer(m.group("more") or "")]
        bucket = skipped if law.endswith(NON_STATUTE_SUFFIXES) else cited
        for art in articles:
            item = (law, re.sub(r"\s+", "", art))
            if item not in bucket:
                bucket.append(item)
    return cited, skipped


def _clean_line(line: str) -> str:
    return re.sub(r"[*`_>#]", "", line).replace("\u3000", " ")


def _clean_value(value: str) -> str:
    v = re.sub(r"^[\s：:=\-·•]+", "", value.strip()).strip(" \t|`\"'“”‘’")
    return re.sub(r"^[\[（(【]+|[\]）)】]+$", "", v).strip()


def _is_empty_value(value: str) -> bool:
    return _clean_value(value).lower() in VALUE_PLACEHOLDERS


def _value_from_line(line: str, pattern: str) -> Optional[str]:
    clean = _clean_line(line)
    if clean.count("|") >= 2:
        cells = [c.strip() for c in clean.strip().strip("|").split("|")]
        for idx, cell in enumerate(cells):
            m = re.search(pattern, cell, re.IGNORECASE)
            if not m:
                continue
            m2 = re.match(r"\s*[：:=]\s*(.*)$", cell[m.end() :])
            if m2 and m2.group(1).strip():
                return m2.group(1)
            return next((nxt for nxt in cells[idx + 1 :] if nxt), "")
        return None
    m = re.search(pattern, clean, re.IGNORECASE)
    if not m:
        return None
    tail = clean[m.end() :]
    m2 = re.match(r"\s*[：:=]\s*(.*)$", tail)
    return m2.group(1) if m2 else tail.strip()


def find_note_field(block: str, patterns: Tuple[str, ...]) -> Tuple[bool, Optional[str]]:
    all_pats = [p for _, ps in SEARCH_NOTE_FIELDS for p in ps]
    lines = block.splitlines()
    found_label = False
    for i, line in enumerate(lines):
        for pat in patterns:
            val = _value_from_line(line, pat)
            if val is None:
                continue
            found_label = True
            if not _is_empty_value(val):
                return True, _clean_value(val)
            for nxt in lines[i + 1 :]:
                if not nxt.strip():
                    continue
                nc = _clean_line(nxt)
                if any(re.search(p, nc, re.IGNORECASE) for p in all_pats) or re.match(r"\s*(#{1,6}\s|[-*]\s*$)", nc):
                    break
                if not _is_empty_value(nc):
                    return True, _clean_value(nc)
                break
    return found_label, None


def locate_search_note_block(text: str) -> Optional[str]:
    candidates: List[Tuple[int, int, str]] = []
    for order, m in enumerate(re.finditer(r"检\s*索\s*说\s*明", text[:2000])):
        window = text[m.start() : m.start() + 2500]
        rel = m.end() - m.start()
        cut = re.search(r"\n\s*(?:#{1,6}\s|(?:[一二三四五六七八九十]+)、)", window[rel:])
        block = window[: rel + cut.start()] if cut else window
        score = sum(
            2 if val is not None else (1 if found else 0)
            for _, pats in SEARCH_NOTE_FIELDS
            for found, val in [find_note_field(block, pats)]
        )
        candidates.append((score, -order, block))
    if not candidates:
        return None
    candidates.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return candidates[0][2]


def check_search_note(text: str) -> Tuple[List[str], List[str]]:
    checks, errors = [], []
    block = locate_search_note_block(text)
    if block is None:
        errors.append("交付物开头缺少「检索说明」块（应含 query、keywords、size/条数、执行时间四要素及其实值）")
        return checks, errors
    checks.append("交付物开头存在「检索说明」块")
    for name, pats in SEARCH_NOTE_FIELDS:
        found, value = find_note_field(block, pats)
        if not found:
            errors.append(f"「检索说明」块缺少要素：{name}")
        elif value is None:
            errors.append(f"「检索说明」块要素 {name} 值为空（只写了字样，未填实值）")
        elif name == "size" and not re.search(r"[0-9０-９" + NUM_CHARS_FULL + r"]", value):
            errors.append(f"「检索说明」块要素 size 值不含条数数字：{value!r}")
        elif name == "执行时间" and not re.search(r"\d{4}\s*[-/.年]\s*\d{1,2}|\d{4}\s*年", value):
            errors.append(f"「检索说明」块要素 执行时间 值不含具体日期：{value!r}")
        else:
            checks.append(f"「检索说明」要素 {name} = {value if len(value) <= 60 else value[:57] + '...'}")
    return checks, errors


def load_doc_text(path: Path) -> str:
    if not path.exists():
        raise InputError(f"交付物不存在：{path}")
    suffix = path.suffix.lower()
    if suffix in TEXT_SUFFIXES or suffix == "":
        try:
            return path.read_text(encoding="utf-8", errors="replace")
        except OSError as exc:
            raise InputError(f"无法读取交付物：{exc}") from exc
    if suffix == ".docx":
        return load_text_or_docx_xml(path, error_cls=InputError)
    raise InputError(f"不支持的交付物类型：{suffix}（主要支持 .md/.txt，可选支持 .docx）")


def _verify_citations(
    doc_text: str, records: List[LawRecord], contract_ok: bool, require_citations: bool,
    checks: List[str], warns: List[str], errors: List[str],
) -> Tuple[int, int]:
    citations, skipped = extract_citations(doc_text)
    for law, art in skipped:
        checks.append(f"[非法条条号已忽略] 《{law}》{art}（非法律法规名称，不参与溯源）")
    if not citations:
        msg = "交付物未提取到任何《法律名》第X条引用（如本次检索仅命中整部法律、尚未取具体条文，属合规情形）"
        (errors if require_citations else warns).append(
            f"{msg}；{'--require-citations 已开启，按缺漏拦截' if require_citations else '已按告警处理，如需强制要求请加 --require-citations'}"
        )
    verified = 0
    for law, art in citations:
        label = f"《{law}》{art}"
        if not contract_ok:
            errors.append(f"[引用无法核验] {label} —— JSON 未按归一化契约落盘，拒绝降级放行")
            continue
        hit, reason = match_citation(law, art, records)
        if hit:
            verified += 1
            checks.append(f"[引用可溯源] {label} → {hit}")
        else:
            errors.append(f"[引用不可溯源] {label} 未见于检索 JSON 的法规名+条号字段（疑似幻觉或超出本次检索范围）：{reason}")
    return verified, len(citations)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="法条引用核验门禁：从交付物提取《法律名》第X条，与落盘检索 JSON 严格比对，并校验「检索说明」块四要素。",
        epilog="退出码：0=通过，1=拦截，2=输入错误。",
    )
    parser.add_argument("--json", required=True, type=Path, help="本次检索返回落盘的归一化 JSON 文件路径")
    parser.add_argument("--doc", required=True, type=Path, help="交付物文本（.md/.txt 为主，.docx 可选）")
    parser.add_argument("--require-citations", action="store_true", help="要求交付物必须至少含一条《法律名》第X条引用")
    args = parser.parse_args()
    try:
        data = load_json_file(args.json, error_cls=InputError)
        doc_text = load_doc_text(args.doc)
    except InputError as exc:
        print(f"输入错误：{exc}", file=sys.stderr)
        return 2

    records = collect_records(data)
    checks, warns, errors = validate_contract(data, records)
    verified, total = _verify_citations(doc_text, records, not errors, args.require_citations, checks, warns, errors)
    note_checks, note_errors = check_search_note(doc_text)
    checks.extend(note_checks)
    errors.extend(note_errors)

    print("== 法条引用核验：通过清单 ==")
    for item in checks:
        print(f"- {item}")
    if warns:
        print("== 警告清单（不阻断） ==")
        for item in warns:
            print(f"- {item}")
    if errors:
        print("== 拦截清单 ==", file=sys.stderr)
        for item in errors:
            print(f"- {item}", file=sys.stderr)
        print(f"核验不通过：共拦截 {len(errors)} 项（禁止交付）", file=sys.stderr)
        return 1
    print(f"核验通过：{verified}/{total} 条法条引用均可溯源至检索 JSON 的法规名+条号字段，「检索说明」块四要素齐备且有实值")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
