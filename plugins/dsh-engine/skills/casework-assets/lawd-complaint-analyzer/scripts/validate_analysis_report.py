#!/usr/bin/env python3
"""交付门禁：校验起诉状风险分析报告（模式A）/ 争议焦点分析报告（模式B）。

校验：1. 争点编号连续无重复 2. 要件↔争点映射完整 3. 模式A 逐项诉请回应数>=原告诉请数
4. 法条引用带法律名+条号（禁裸条号）。
用法：python3 validate_analysis_report.py REPORT.md [--mode {a,b,ab,auto}] [--claims N]
退出码：0=通过；1=拦截；2=参数/读取错误。
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Set, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from _common.legal_patterns import cn_num_to_int
from _common.validator_common import split_table_row

_NUM_CHARS = "0-9０-９〇零一二两三四五六七八九十百"
_FULLWIDTH_TRANS = str.maketrans("０１２３４５６７８９", "0123456789")
_HEAD_PREFIX = r"^[\s>*#\-•]*"
_TREE_CHARS = ("├", "└", "│", "┣", "┗")

FOCUS_PATTERNS: Sequence[Tuple[str, "re.Pattern[str]"]] = (
    ("争议焦点X", re.compile(_HEAD_PREFIX + r"\**\s*争议焦点\s*([" + _NUM_CHARS + r"]+)\s*[：:、.\)）】]")),
    ("【焦点X】", re.compile(_HEAD_PREFIX + r"\**\s*【?\s*焦点\s*([" + _NUM_CHARS + r"]+)\s*】")),
)
CLAIM_PATTERN = re.compile(_HEAD_PREFIX + r"\**\s*诉请\s*([" + _NUM_CHARS + r"]+)\s*[：:、.\)）]")
EMPTY_MAPPING_TOKENS = {
    "", "-", "—", "――", "无", "无对应", "未归属", "待定", "待补充", "n/a", "na",
    "none", "null", "/", "暂无", "空", "?", "？", "无争点", "未识别",
}
LAW_ARTICLE_PATTERN = re.compile(
    r"第\s*[" + _NUM_CHARS + r"]+\s*(?:[、,，]\s*[" + _NUM_CHARS + r"]+\s*)*条"
)
LAW_NAME_HINTS = ("》", "同法", "该法", "本法", "上述法律", "前述法律", "该司法解释", "同解释")
EXEMPT_CLAIM_TOKENS = ("随主请求", "不单独评估", "不单独分析", "不单独列项", "随主诉处理")


def cn_to_int(token: str) -> Optional[int]:
    val = cn_num_to_int(token, full=True)
    if val is None:
        return None
    return val if val > 0 or token.strip().translate(_FULLWIDTH_TRANS).isdigit() else None


class Result:
    def __init__(self) -> None:
        self.passes: List[str] = []
        self.fails: List[str] = []
        self.warns: List[str] = []

    def ok(self, msg: str) -> None:
        self.passes.append(msg)

    def fail(self, msg: str) -> None:
        self.fails.append(msg)

    def warn(self, msg: str) -> None:
        self.warns.append(msg)


def is_table_row(line: str) -> bool:
    return line.lstrip().startswith("|")


def is_separator_row(cells: Sequence[str]) -> bool:
    return bool(cells) and all(set(c) <= set("-: ") and c for c in cells)


def mask_code_fences(lines: Sequence[str]) -> List[str]:
    masked, in_fence = list(lines), False
    for i, raw in enumerate(lines):
        if raw.strip().startswith("```"):
            in_fence = not in_fence
            masked[i] = ""
        elif in_fence:
            masked[i] = ""
    return masked


def is_tree_line(line: str) -> bool:
    s = line.lstrip()
    return any(ch in s[:6] for ch in _TREE_CHARS)


def collect_focus_numbers(lines: Sequence[str]) -> Dict[str, List[Tuple[int, int]]]:
    found: Dict[str, List[Tuple[int, int]]] = {name: [] for name, _ in FOCUS_PATTERNS}
    for lineno, raw in enumerate(lines, start=1):
        if is_table_row(raw) or is_tree_line(raw):
            continue
        for name, pattern in FOCUS_PATTERNS:
            if (match := pattern.match(raw)):
                if (number := cn_to_int(match.group(1))):
                    found[name].append((number, lineno))
                break
    return found


def all_focus_numbers(found: Dict[str, List[Tuple[int, int]]]) -> Set[int]:
    return {n for items in found.values() for n, _ in items}


def _read_table_from(lines: Sequence[str], start: int) -> Optional[Tuple[int, List[List[str]]]]:
    i = start
    while i < len(lines) and not is_table_row(lines[i]):
        if lines[i].lstrip().startswith("#") and i != start:
            return None
        i += 1
    if i >= len(lines):
        return None
    header_line, rows = i, []
    while i < len(lines) and is_table_row(lines[i]):
        cells = split_table_row(lines[i])
        if not is_separator_row(cells):
            rows.append(cells)
        i += 1
    return (header_line + 1, rows) if rows else None


def find_mapping_table(lines: Sequence[str]) -> Optional[Tuple[int, List[List[str]]]]:
    for idx, raw in enumerate(lines):
        if is_table_row(raw):
            continue
        t = raw.strip()
        if "要件" in t and ("争点" in t or "焦点" in t) and ("映射" in t or "对应" in t):
            if (table := _read_table_from(lines, idx + 1)):
                return table
            break
    for idx, raw in enumerate(lines):
        if is_table_row(raw):
            joined = " ".join(split_table_row(raw))
            if "要件" in joined and ("争点" in joined or "焦点" in joined):
                return _read_table_from(lines, idx)
    return None


def find_claim_total_from_table(lines: Sequence[str]) -> Optional[Tuple[int, int]]:
    for idx, raw in enumerate(lines):
        if is_table_row(raw):
            continue
        t = raw.strip()
        if any(k in t for k in ("风险评级总表", "诉讼请求拆解", "诉请总表")):
            table = _read_table_from(lines, idx + 1)
            if not table:
                return None
            count = exempt = 0
            for cells in table[1]:
                if cells and cn_to_int(cells[0]) is not None and "序号" not in cells[0]:
                    count += 1
                    if any(tok in " ".join(cells) for tok in EXEMPT_CLAIM_TOKENS):
                        exempt += 1
            return (count, exempt) if count else None
    return None


def check_focus_numbering(lines: Sequence[str], result: Result, required: bool) -> Set[int]:
    found = collect_focus_numbers(lines)
    if not sum(len(items) for items in found.values()):
        if required:
            result.fail("未识别到任何争议焦点声明（应写成「争议焦点一：…」或「【焦点一】」），无法校验争点编号")
        else:
            result.ok("争点编号：报告未声明争议焦点，跳过该项")
        return set()
    clean = True
    for form, items in found.items():
        if not items:
            continue
        seen: Dict[int, int] = {}
        for num, lineno in items:
            if num in seen:
                result.fail(f"争点编号重复：{form} 形式的「{num}」在第 {seen[num]} 行与第 {lineno} 行各出现一次")
                clean = False
            else:
                seen[num] = lineno
        distinct = sorted(seen)
        expected = list(range(1, len(distinct) + 1))
        if distinct != expected:
            missing = sorted(set(expected) - set(distinct))
            result.fail(f"争点编号不连续：{form} 形式实际为 {distinct}，应为 {expected}" + (f"，缺 {missing}" if missing else ""))
            clean = False
    if clean:
        summary = "；".join(f"{form} {len(items)} 个" for form, items in found.items() if items)
        result.ok(f"争点编号连续且无重复（{summary}）")
    return all_focus_numbers(found)


def _parse_focus_refs(focus_cell: str) -> List[int]:
    refs = [r for m in re.findall(r"(?:争议焦点|争点|焦点)\s*([" + _NUM_CHARS + r"]+)", focus_cell) if (r := cn_to_int(m))]
    if not refs:
        refs = [r for m in re.findall(r"[" + _NUM_CHARS + r"]+", focus_cell) if (r := cn_to_int(m))]
    return refs


def _check_mapping_rows(
    data_rows: Sequence[List[str]], el_col: int, fc_col: int, focus_numbers: Set[int], result: Result
) -> None:
    dangling, unknown_refs, checked = [], [], 0
    for offset, cells in enumerate(data_rows, start=1):
        if max(el_col, fc_col) >= len(cells):
            result.fail(f"要件—争点映射表第 {offset} 个数据行列数不足，无法校验：{cells}")
            continue
        el, fc = cells[el_col].strip(), cells[fc_col].strip()
        if not el or el.lower() in EMPTY_MAPPING_TOKENS:
            continue
        checked += 1
        if fc.lower() in EMPTY_MAPPING_TOKENS:
            dangling.append(f"{el}（争点列为「{fc or '空'}」）")
            continue
        refs = _parse_focus_refs(fc)
        if not refs:
            dangling.append(f"{el}（争点列「{fc}」未指明具体争点编号）")
        elif focus_numbers:
            unknown_refs.extend(f"{el} → 争议焦点{r}（该争点不存在）" for r in refs if r not in focus_numbers)
    for item in dangling:
        result.fail(f"悬空要件（无争点归属）：{item}")
    for item in unknown_refs:
        result.fail(f"要件映射指向不存在的争点：{item}")
    if not dangling and not unknown_refs:
        result.ok(f"要件↔争点映射完整：{checked} 个要件全部有争点归属，且引用的争点编号均存在")


def check_element_mapping(lines: Sequence[str], result: Result, focus_numbers: Set[int], required: bool) -> None:
    table = find_mapping_table(lines)
    if table is None:
        if required:
            result.fail("缺少「要件—争点映射表」：模式B / A+B 连做必须给出每个法律要件的争点归属（表头需含「法律要件」与「对应争议焦点」两列）")
        else:
            result.ok("要件↔争点映射：报告无映射表，模式A 单独交付时不强制，跳过该项")
        return
    header_lineno, rows = table
    el_col = next((i for i, c in enumerate(rows[0]) if "要件" in c), None)
    fc_col = next((i for i, c in enumerate(rows[0]) if ("争点" in c or "焦点" in c) and "要件" not in c), None)
    if el_col is None or fc_col is None:
        result.fail(f"要件—争点映射表（第 {header_lineno} 行）表头无法识别：需同时包含「要件」列与「对应争议焦点」列")
        return
    if not rows[1:]:
        result.fail(f"要件—争点映射表（第 {header_lineno} 行）没有数据行，无法证明要件已全部归属")
        return
    _check_mapping_rows(rows[1:], el_col, fc_col, focus_numbers, result)


def check_claim_coverage(lines: Sequence[str], result: Result, declared_claims: Optional[int]) -> None:
    responses = [
        num for raw in lines if not is_table_row(raw) and not is_tree_line(raw)
        if (m := CLAIM_PATTERN.match(raw)) and (num := cn_to_int(m.group(1)))
    ]
    response_count = len(set(responses))
    exempt = 0
    if declared_claims is not None:
        total: Optional[int] = declared_claims
        source = "--claims 参数"
    else:
        parsed = find_claim_total_from_table(lines)
        total, exempt = parsed if parsed is not None else (None, 0)
        source = "风险评级总表"
    if total is None:
        result.fail("无法确定原告诉请数：报告缺少「诉讼请求拆解与风险评级总表」，请补齐总表或运行时加 --claims N")
        return
    required = total - exempt
    detail = f"原告诉请 {total} 项（来源：{source}）" + (
        f"，其中 {exempt} 项已在总表显式标注「随主请求/不单独评估」" if exempt else ""
    )
    if response_count == 0 and required > 0:
        result.fail(f"未识别到任何逐项诉请分析章节（应写成「诉请 1：…」）；{detail}")
    elif response_count < required:
        result.fail(f"逐项回应漏项：{detail}，需逐项分析 {required} 项，实际仅 {response_count} 项")
    else:
        result.ok(f"逐项回应完整：{detail}，需逐项分析 {required} 项，实际 {response_count} 项")


def check_law_citations(lines: Sequence[str], result: Result) -> None:
    bare, total = [], 0
    for lineno, raw in enumerate(lines, start=1):
        for match in LAW_ARTICLE_PATTERN.finditer(raw):
            total += 1
            before = raw[:match.start()]
            if any(h in before[-60:] for h in LAW_NAME_HINTS):
                continue
            prev = next((lines[b].strip()[-60:] for b in range(lineno - 2, max(-1, lineno - 5), -1) if b >= 0 and lines[b].strip()), "")
            if any(h in prev for h in LAW_NAME_HINTS) and not before.strip():
                continue
            snippet = raw.strip()
            snippet = snippet[:70] + "…" if len(snippet) > 70 else snippet
            bare.append(f"第 {lineno} 行：{match.group(0)}（缺法律名）｜{snippet}")
    if total == 0:
        result.warn("报告未出现任何「第X条」法条引用：若属未取得检索结果的降级情形，须在正文标注；否则请核查是否漏写法律依据")
        result.ok("法条引用格式：未发现裸条号（报告无条号引用）")
    elif bare:
        for item in bare:
            result.fail(f"法条引用缺法律名（应为《法律名称》第X条[第X款]）：{item}")
    else:
        result.ok(f"法条引用格式合规：{total} 处条号引用均带《法律名称》")


def detect_mode(text: str, lines: Sequence[str]) -> str:
    a_kws = ("起诉状深度解析报告", "起诉状风险分析报告", "风险评级总表", "诉讼请求拆解", "风险评分卡", "防御行动清单", "证据脆弱性分析")
    b_kws = ("焦点体系图", "法庭辩论推演", "焦点攻防路线图", "report_profile", "要件—争点映射", "要件-争点映射")
    a_hit = any(kw in text for kw in a_kws)
    b_hit = any(kw in text for kw in b_kws) or bool(all_focus_numbers(collect_focus_numbers(lines)))
    if a_hit and b_hit:
        return "ab"
    return "b" if b_hit else ("a" if a_hit else "unknown")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="validate_analysis_report.py",
        description=(
            "起诉状分析与攻防策略（lawd-complaint-analyzer）交付门禁脚本。"
            "校验：①争点编号连续无重复 ②要件↔争点映射完整（无悬空要件）"
            "③模式A 逐项回应数≥原告诉请数 ④法条引用带法律名+条号。交付前必须运行，未通过禁止交付。"
        ),
        epilog=(
            "示例：\n"
            "  python3 validate_analysis_report.py 起诉状风险分析报告.md --mode a --claims 3\n"
            "  python3 validate_analysis_report.py 争议焦点分析报告.md --mode b\n"
            "  python3 validate_analysis_report.py report.md            # 自动判定模式\n"
            "退出码：0 通过 / 1 有拦截项（禁止交付） / 2 参数或读取错误"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("report", type=Path, help="待校验的报告文件（Markdown 或纯文本）")
    parser.add_argument("--mode", choices=("a", "b", "ab", "auto"), default="auto",
                        help="a=起诉状风险分析报告；b=争议焦点分析报告；ab=连做产物；auto=按内容自动判定（默认）")
    parser.add_argument("--claims", type=int, default=None, help="模式A：原告诉请项数（不给则从「风险评级总表」推断）")
    return parser


def _print_result(path: Path, mode: str, raw_mode: str, result: Result) -> int:
    mode_label = {"a": "模式A 起诉状风险分析", "b": "模式B 争议焦点分析", "ab": "模式A+B 连做"}[mode]
    print(f"=== 交付门禁校验：{path} ===")
    print(f"判定模式：{mode_label}（--mode {raw_mode}）\n")
    print(f"【通过清单】{len(result.passes)} 项")
    for item in result.passes:
        print(f"  [PASS] {item}")
    if result.warns:
        print(f"\n【提示】{len(result.warns)} 项")
        for item in result.warns:
            print(f"  [WARN] {item}")
    print()
    if result.fails:
        print(f"【拦截清单】{len(result.fails)} 项 —— 未通过，禁止交付", file=sys.stderr)
        for item in result.fails:
            print(f"  [FAIL] {item}", file=sys.stderr)
        print("\n请修正上述问题后重跑本脚本；禁止绕过门禁交付。", file=sys.stderr)
        return 1
    print("【拦截清单】0 项 —— 门禁通过，可进入交付环节。")
    return 0


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    path: Path = args.report
    if not path.exists():
        print(f"校验失败：报告文件不存在：{path}", file=sys.stderr)
        return 2
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        print(f"校验失败：无法读取报告：{exc}", file=sys.stderr)
        return 2
    if not text.strip():
        print(f"校验失败：报告为空：{path}", file=sys.stderr)
        return 2

    lines = mask_code_fences(text.splitlines())
    mode = detect_mode(text, lines) if args.mode == "auto" else args.mode
    if mode == "unknown":
        print("校验失败：无法自动判定报告模式，请显式指定 --mode a|b|ab", file=sys.stderr)
        return 2

    result = Result()
    check_a, check_b = mode in ("a", "ab"), mode in ("b", "ab")
    focus_numbers = check_focus_numbering(lines, result, required=check_b)
    check_element_mapping(lines, result, focus_numbers, required=check_b)
    if check_a:
        check_claim_coverage(lines, result, args.claims)
    else:
        result.ok("逐项回应数校验：非模式A 报告，跳过该项")
    check_law_citations(lines, result)
    return _print_result(path, mode, args.mode, result)


if __name__ == "__main__":
    raise SystemExit(main())
