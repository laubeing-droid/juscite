#!/usr/bin/env python3
"""lawd-civlit-judge-simulation 模拟裁判报告交付门禁（防缺编 / 防空壳 / 防幻觉 / 防漏项）。

用法：python3 validate_judge_report.py --file 模拟裁判报告.md --claims N
退出码：0=通过；1=拦截；2=输入错误（含缺 --claims、模板文件、格式不支持）。
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from typing import Dict, List, Sequence, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from _common.legal_patterns import CITATION_RE, norm, statute_citations
from _common.validator_common import InputError, load_document_lines
from judge_report_checks import (
    CHECKLIST_ITEM_RE,
    CHECKLIST_MIN_CHARS,
    DEFAULT_CHECKLIST_ITEMS,
    DEFAULT_MAX_MISSING,
    DEFAULT_MIN_CHARS,
    JUDGE_CASE_NO_RE,
    JUDGE_MISSING_RE,
    LIMITED_DISCLAIMER_RE,
    MIN_CLAIM_SUBSTANCE,
    MIN_DUP_COUNT,
    PARTS,
    RETRIEVAL_SHORT_RE,
    analyze_repetition,
    build_regions,
    choose_sections,
    claim_evaluations,
    classify_bare_articles_contextual,
    judge_substantive_length,
    part_hits,
    reject_template,
    section_body,
)


def _check_parts_and_substance(
    lines: Sequence[str], chosen: Dict[int, Tuple[int, int]], args: argparse.Namespace,
    checks: List[str], errors: List[str],
) -> None:
    missing = [p for p in PARTS if int(p["idx"]) not in chosen]
    if missing:
        names = "、".join(f"{p['ordinal']} {p['label']}" for p in missing)
        errors.append(f"十编缺编：缺 {len(missing)} 编 → {names}；请补齐缺失编次（勿只留标题）")
    else:
        checks.append("十编齐备：第一编至第十编标题全部命中")

    hollow, note = [], []
    for p in PARTS:
        idx = int(p["idx"])
        if idx not in chosen:
            continue
        text = section_body(lines, chosen[idx])
        size = judge_substantive_length(text)
        dups, deduped = analyze_repetition(text)
        if dups:
            samples = "、".join(f"「{c[:18]}」×{n}" for _, c, n in dups[:3])
            extra = f"（去重后仅 {deduped} 字）" if deduped < args.min_chars else ""
            errors.append(f"{p['ordinal']} {p['label']}：同一句/同一行出现 ≥ {MIN_DUP_COUNT} 次（{samples}），属整句复制凑数，请改写为实质分析内容{extra}")
        eff = deduped if dups else size
        dup_hint = f"（重复句/行去重后仅 {deduped} 字）" if dups else ""
        if idx == 10:
            items = sum(1 for ln in text.splitlines() if CHECKLIST_ITEM_RE.match(ln))
            note.append(f"{p['ordinal']} {size} 字/{items} 条清单")
            if not (eff >= CHECKLIST_MIN_CHARS or items >= args.checklist_min_items):
                hollow.append(f"{p['ordinal']} {p['label']}：实质内容仅 {size} 字{dup_hint}、清单 {items} 条（清单型编次口径：>= {CHECKLIST_MIN_CHARS} 字 或 >= {args.checklist_min_items} 条）")
        else:
            note.append(f"{p['ordinal']} {size} 字")
            if eff < args.min_chars:
                hollow.append(f"{p['ordinal']} {p['label']}：实质内容仅 {size} 字{dup_hint}（阈值 {args.min_chars} 字），有标题无实质内容，属空壳")
    errors.extend("各编空壳：" + h for h in hollow)
    if not hollow and chosen:
        checks.append("各编非空壳：" + "、".join(note))


def _check_citations_and_cases(
    lines: Sequence[str], chosen: Dict[int, Tuple[int, int]],
    checks: List[str], warns: List[str], errors: List[str],
) -> None:
    if 3 in chosen:
        sec3 = section_body(lines, chosen[3])
        statutes = statute_citations(sec3)
        if statutes:
            checks.append(f"第三编法条引用：命中 {len(statutes)} 处《法律名》+条号引用")
        else:
            msg = "第三编法条引用：本编未见「《法律名》+第X条」格式的法条引用（严禁编造，须经 lawd-regulation-retrieval 检索后按格式标注）"
            (warns if RETRIEVAL_SHORT_RE.search(sec3) else errors).append(
                msg + ("；本编已注明检索结果不足，按 SKILL.md 约束四点五降级为提示" if RETRIEVAL_SHORT_RE.search(sec3) else "")
            )

    part_label = {int(p["idx"]): str(p["ordinal"]) for p in PARTS}
    all_bare, total_art, total_non = [], 0, 0
    for label, region in build_regions(lines, chosen):
        non_s, attr, bare = classify_bare_articles_contextual(region, list(CITATION_RE.finditer(region)))
        total_art += len(non_s) + len(attr) + len(bare)
        total_non += len(non_s)
        all_bare.extend((part_label.get(label, "标题区/编间"), region, m) for m in bare)
    if all_bare:
        for where, region, m in all_bare[:5]:
            ctx = region[max(0, m.start() - 15) : m.end() + 5].replace("\n", " ")
            errors.append(f"法条引用格式：裸条号缺少法律名称归属（第X条所在小节/同段未见《法律名》或「某某法 第X条」）→ {where}…{ctx}…")
        if len(all_bare) > 5:
            errors.append(f"法条引用格式：共 {len(all_bare)} 处无归属裸条号，仅列前 5 处")
    elif total_art:
        checks.append(f"法条引用归属：全文 {total_art} 处条号均有法律名称归属（另 {total_non} 处合同/章程等非法条条号不作要求）")

    if 4 in chosen:
        sec4 = section_body(lines, chosen[4])
        uniq = {norm(m.group(0)) for m in JUDGE_CASE_NO_RE.finditer(sec4)}
        if uniq:
            checks.append(f"第四编类案引用：命中 {len(uniq)} 个案号（示例：{sorted(uniq)[0]}）")
        else:
            msg = "第四编类案引用：本编未见任何案号（格式如「（2023）沪01民终1234号」）；「指导案例X号」「案例1」不是案号，严禁无案号的类案表述"
            (warns if RETRIEVAL_SHORT_RE.search(sec4) else errors).append(
                msg + ("；本编已注明检索结果不足，按 SKILL.md 约束四点五降级为提示" if RETRIEVAL_SHORT_RE.search(sec4) else "")
            )


def _check_claims_and_missing(
    lines: Sequence[str], body: str, chosen: Dict[int, Tuple[int, int]], args: argparse.Namespace,
    checks: List[str], errors: List[str],
) -> None:
    if 5 in chosen:
        sizes, other, total_marks = claim_evaluations(section_body(lines, chosen[5]))
        solid = sorted(n for n, sz in sizes.items() if sz >= MIN_CLAIM_SUBSTANCE)
        thin = sorted(n for n, sz in sizes.items() if sz < MIN_CLAIM_SUBSTANCE)
        missing_claims = sorted(set(range(1, args.claims + 1)) - set(solid))
        detail = f"本编命中诉请序数 {total_marks} 处，实质评估 {len(solid)} 项（序号 {solid or '无'}）"
        if thin:
            detail += f"，另有 {len(thin)} 项仅列名不足 {MIN_CLAIM_SUBSTANCE} 字（序号 {thin}）"
        if other:
            detail += f"，无法解析的序数 {sorted(other)}"
        if len(solid) >= args.claims and not missing_claims:
            checks.append(f"第五编诉请逐项评估：{len(solid)} 项 >= 原告诉请 {args.claims} 项（{detail}）")
        else:
            miss_txt = f"，漏评第 {missing_claims} 项诉讼请求" if missing_claims else ""
            errors.append(f"第五编诉请漏项：实质评估 {len(solid)} 项 < 原告诉请 {args.claims} 项{miss_txt}（{detail}）；每项须逐条评估请求权基础、构成要件、证据支撑与支持度")

    disc_spans = [m.span() for m in LIMITED_DISCLAIMER_RE.finditer(body)]
    placeholders = [m for m in JUDGE_MISSING_RE.finditer(body) if not any(s <= m.start() < e for s, e in disc_spans)]
    has_prob = bool(re.search(r"胜诉概率|裁判结果综合预判|完全胜诉|概率\s*[:：]?\s*\d", body)) and 9 in chosen
    if len(placeholders) >= args.max_missing and (6 in chosen) and has_prob:
        samples = "、".join(sorted({m.group(0) for m in placeholders})[:5])
        errors.append(f"第零条信息收集被跳过：全文 {len(placeholders)} 处「材料未提供」类占位（>= {args.max_missing}，示例：{samples}），却仍输出完整模拟裁判文书与胜诉概率预判")
    else:
        checks.append(f"第零条信息收集：占位标记 {len(placeholders)} 处（容忍上限 {args.max_missing}），未见「材料严重缺失仍强行出完整预判」")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="模拟裁判报告交付门禁：十编齐备 / 各编非空壳 / 第三编法条引用 / 第四编类案案号 / 第五编诉请逐项评估 / 第零条信息收集。",
        epilog="退出码：0=通过 / 1=拦截 / 2=输入错误。",
    )
    parser.add_argument("--file", "--doc", "--docx", "--md", dest="path", required=True, type=Path, help="模拟裁判报告文件路径（.md/.markdown/.txt/.docx）")
    parser.add_argument("--claims", type=int, default=None, help="【必填】原告诉讼请求条数，用于核对第五编逐项评估不漏项")
    parser.add_argument("--min-chars", type=int, default=DEFAULT_MIN_CHARS, metavar="N", help=f"第一至第九编各编最小实质字数（默认 {DEFAULT_MIN_CHARS}）")
    parser.add_argument("--checklist-min-items", type=int, default=DEFAULT_CHECKLIST_ITEMS, metavar="N", help=f"第十编清单条目数达标线（默认 {DEFAULT_CHECKLIST_ITEMS}）")
    parser.add_argument("--max-missing", type=int, default=DEFAULT_MAX_MISSING, metavar="N", help=f"「材料未提供」类占位标记容忍上限（默认 {DEFAULT_MAX_MISSING}）")
    return parser


def main() -> int:
    args = build_parser().parse_args()
    if args.claims is None or args.claims < 1:
        print("输入错误：缺少合法 --claims（必须 >= 1）。例：python3 scripts/validate_judge_report.py --file 报告.md --claims 4", file=sys.stderr)
        return 2
    if args.min_chars < 0 or args.checklist_min_items < 0 or args.max_missing < 0:
        print("输入错误：--min-chars / --checklist-min-items / --max-missing 不能为负数", file=sys.stderr)
        return 2
    try:
        lines = load_document_lines(args.path, collapse_single=True)
        reject_template(args.path, lines)
    except InputError as exc:
        print(f"输入错误：{exc}", file=sys.stderr)
        return 2

    checks, warns, errors = [], [], []
    chosen = choose_sections(lines, part_hits(lines))
    _check_parts_and_substance(lines, chosen, args, checks, errors)
    _check_citations_and_cases(lines, chosen, checks, warns, errors)
    _check_claims_and_missing(lines, "\n".join(lines), chosen, args, checks, errors)

    print(f"== 模拟裁判报告交付门禁：{args.path.name}（通过清单）==")
    for item in checks or ["（无）"]:
        print(f"- {item}")
    if warns:
        print("== 提示 ==")
        for item in warns:
            print(f"- {item}")
    if errors:
        print("== 拦截清单 ==", file=sys.stderr)
        for item in errors:
            print(f"- {item}", file=sys.stderr)
        print(f"校验不通过：共拦截 {len(errors)} 项", file=sys.stderr)
        return 1
    print(f"校验通过：{args.path.name} 十编齐备且无空壳；法条、案号、第五编逐项评估 >= {args.claims} 项与第零条信息收集均合格")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
