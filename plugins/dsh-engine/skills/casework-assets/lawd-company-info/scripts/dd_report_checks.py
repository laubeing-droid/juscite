"""lawd-company-info 企业尽调报告门禁常量、结构解析与单项校验函数。"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Set, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from _common.legal_patterns import norm, strip_markup
from _common.validator_common import (
    is_separator_row as _is_sep,
    is_table_row as _is_tbl,
    table_cells,
)
from _common.vendor_purity import VENDOR_PATTERNS as _ALL_VENDORS, normalize_line

REQUIRED_SECTIONS: List[Tuple[str, Tuple[str, ...]]] = [
    ("一、执行摘要", ("执行摘要",)),
    ("二、企业基本信息", ("企业基本信息", "基本信息")),
    ("三、工商变更历史", ("工商变更历史", "变更历史")),
    ("四、股权结构", ("股权结构",)),
    ("五、关联企业图谱", ("关联企业图谱", "关联企业")),
    ("六、主要人员", ("主要人员",)),
    ("七、知识产权", ("知识产权",)),
    ("八、行业资质与许可证", ("行业资质", "资质与许可", "许可证")),
    ("九、风险评估", ("风险评估",)),
    ("十、招投标记录", ("招投标", "中标记录")),
    ("十一、法律评价与建议", ("法律评价", "法律评价与建议")),
    ("十二、待线下核实事项清单", ("待线下核实", "待核实事项")),
    ("十三、免责条款", ("免责条款", "免责声明")),
]
REQUIRED_DIMENSIONS: Tuple[str, ...] = (
    "二、企业基本信息", "四、股权结构", "六、主要人员",
    "七、知识产权", "八、行业资质与许可证", "九、风险评估",
)
RISK_SUBBLOCKS: List[Tuple[str, Tuple[str, ...]]] = [
    ("司法风险", ("司法风险", "司法")),
    ("经营风险", ("经营风险", "行政处罚", "经营异常")),
    ("周边风险", ("周边风险", "关联方风险")),
    ("风险交叉分析", ("交叉分析", "风险交叉")),
]
CONCLUSION_MARKERS = (
    "综合风险评级", "分维度风险评级", "风险评级说明",
    "法律评价与建议", "风险交叉分析", "建议后续调查重点", "专业建议",
)
_DD_VENDOR_LABELS = {"天眼查", "企查查", "tianyancha", "qichacha", "tyc", "qcc"}
VENDOR_PATTERNS: List[Tuple[str, re.Pattern[str]]] = [
    p for p in _ALL_VENDORS if p[0] in _DD_VENDOR_LABELS
]

TEMPLATE_NAME_RE = re.compile(r"report[-_ ]?template", re.IGNORECASE)
TEMPLATE_CONTENT_MARKERS = ("模板填写约束", "{actual_sources}", "{企业全称}")
STATUS_RE = re.compile(r"工商数据获取状态[^\n]{0,20}?(已取得|未取得)")
MAIN_SOURCE_RE = re.compile(r"主要数据来源[^\n]*")
PUBLIC_SOURCE_RE = re.compile(r"公开网络检索|WebSearch|公开检索|网络检索|公开信息检索")
DIM_FAIL_RE = re.compile(r"该维度数据获取失败|该维度获取失败|未探测到对应能力")
MISSING_MARKER_RE = re.compile(r"数据缺失|该维度数据获取失败|未查询到|未探测到对应能力|无相关记录")
PLACEHOLDER_RE = re.compile(r"\{[^{}\n]{1,40}\}")
UNVERIFIED_RE = re.compile(r"未核验")
CONNECTOR_HINT_RE = re.compile(r"连接器")
WARN_MARK_RE = re.compile(r"⚠")
SUMMARY_MODE_RE = re.compile(r"⚠[^\n。]*?(?:公开信息摘要|本摘要|未经工商数据核验)")
WEBSEARCH_ONLY_SELF_CLAIM_RE = re.compile(
    r"(?:全部|所有|整份|整体)(?:报告)?数据(?:均|都)?已?通过WebSearch(?:取得|获取)"
)
CN_SECTION_RE = re.compile(r"^[#\s>*]*[一二三四五六七八九十]{1,3}\s*[、.．]")
MD_H2_RE = re.compile(r"^##(?!#)\s*\S")
MD_ANY_H_RE = re.compile(r"^#{1,6}\s*\S")

MIN_SECTION_CHARS = 40
MIN_DIM_CHARS = 20
FULL_REPORT_THRESHOLD = 8
MAX_DETAIL = 8


def norm_vendor(text: str) -> str:
    return normalize_line(text).replace("~", "")


def is_table_row(line: str) -> bool:
    return _is_tbl(line, min_pipes=2)


def is_separator_row(line: str) -> bool:
    return "|" in line and _is_sep(line)


def is_comment_line(line: str) -> bool:
    s = line.strip()
    return s.startswith("<!--") or s.endswith("-->") or s.startswith("```")


def is_chapter_heading(line: str) -> bool:
    """章级标题：## 二级标题，或「一、/十三、」式中文序号短标题。"""
    if is_table_row(line):
        return False
    stripped = line.strip()
    if MD_H2_RE.match(stripped):
        return True
    if MD_ANY_H_RE.match(stripped):
        return False
    return bool(CN_SECTION_RE.match(stripped) and len(strip_markup(stripped)) <= 40)


def section_spans(lines: Sequence[str]) -> List[Tuple[int, str, int, int]]:
    heads = [idx for idx, line in enumerate(lines) if is_chapter_heading(line)]
    return [
        (idx, strip_markup(lines[idx]), idx + 1, heads[pos + 1] if pos + 1 < len(heads) else len(lines))
        for pos, idx in enumerate(heads)
    ]


def _header_row_indices(lines: Sequence[str]) -> Set[int]:
    return {
        idx - 1 for idx, line in enumerate(lines)
        if idx > 0 and is_separator_row(line) and is_table_row(lines[idx - 1])
    }


def effective_chars(lines: Sequence[str]) -> int:
    total = 0
    for line in lines:
        if not line.strip() or is_separator_row(line) or is_comment_line(line) or MD_ANY_H_RE.match(line.strip()):
            continue
        text = " ".join(table_cells(line)) if is_table_row(line) else strip_markup(line)
        total += len(norm(PLACEHOLDER_RE.sub("", text)))
    return total


def dimension_substance_chars(lines: Sequence[str]) -> int:
    """必需维度实质数据字数：非表格正文 + 表格除首列外数据单元格，剔除缺失标注与占位符。"""
    total = 0
    header_rows = _header_row_indices(lines)
    for idx, line in enumerate(lines):
        if not line.strip() or is_separator_row(line) or is_comment_line(line) or MD_ANY_H_RE.match(line.strip()):
            continue
        if is_table_row(line):
            if idx in header_rows:
                continue
            cells = table_cells(line)
            body = " ".join(cells[1:]) if len(cells) > 1 else ""
        else:
            body = strip_markup(line)
        body = PLACEHOLDER_RE.sub("", MISSING_MARKER_RE.sub("", body))
        total += len(norm(body))
    return total


def match_sections(spans: Sequence[Tuple[int, str, int, int]]) -> Tuple[Dict[str, Tuple[int, str, int, int]], List[str]]:
    found: Dict[str, Tuple[int, str, int, int]] = {}
    missing: List[str] = []
    for name, keywords in REQUIRED_SECTIONS:
        hit = next((sp for sp in spans if any(kw in norm(sp[1]) for kw in keywords)), None)
        if hit is None:
            missing.append(f"缺少必填章节：{name}（标题须含：{' / '.join(keywords)}）")
        else:
            found[name] = hit
    return found, missing


def check_vendor(lines: Sequence[str]) -> List[str]:
    hits: List[str] = []
    for idx, line in enumerate(lines, start=1):
        if is_comment_line(line):
            continue
        nline = norm_vendor(line)
        for label, pattern in VENDOR_PATTERNS:
            if pattern.search(nline):
                hits.append(f"第 {idx} 行出现供应商/工具名「{label}」→ {line.strip()[:80]}")
                break
    errors = [
        "供应商名回退：" + item + "（报告只允许写能力语义，如「企业工商信息查询连接器（运行时探测）」）"
        for item in hits[:MAX_DETAIL]
    ]
    if len(hits) > MAX_DETAIL:
        errors.append(f"供应商名回退：共 {len(hits)} 处，仅列出前 {MAX_DETAIL} 处")
    return errors


def check_blank_fields(lines: Sequence[str]) -> List[str]:
    blanks, holders = [], []
    header_rows = _header_row_indices(lines)
    for idx, line in enumerate(lines, start=1):
        if is_comment_line(line):
            continue
        if is_table_row(line) and not is_separator_row(line) and (idx - 1) not in header_rows:
            cells = table_cells(line)
            if len(cells) >= 2 and any(not c for c in cells):
                blanks.append(f"第 {idx} 行表格有留空单元格 → {line.strip()[:80]}")
        for match in PLACEHOLDER_RE.finditer(line):
            holders.append(f"第 {idx} 行占位符未填充 → {match.group(0)}")
    errors = ["缺失字段留空：" + i + "（须统一写 `数据缺失`，禁止留空或删节）" for i in blanks[:MAX_DETAIL]]
    if len(blanks) > MAX_DETAIL:
        errors.append(f"缺失字段留空：共 {len(blanks)} 处留空单元格，仅列出前 {MAX_DETAIL} 处")
    errors.extend("模板占位符未填充：" + i + "（交付稿不得保留 {} 占位符）" for i in holders[:MAX_DETAIL])
    if len(holders) > MAX_DETAIL:
        errors.append(f"模板占位符未填充：共 {len(holders)} 处，仅列出前 {MAX_DETAIL} 处")
    return errors


def check_shells(lines: Sequence[str], found: dict) -> List[str]:
    errors: List[str] = []
    for name, span in found.items():
        body = lines[span[2]:span[3]]
        chars = effective_chars(body)
        if chars >= MIN_SECTION_CHARS or MISSING_MARKER_RE.search("\n".join(body)):
            continue
        errors.append(
            f"章节空壳：「{name}」有标题但无实质内容（有效字数 {chars} < {MIN_SECTION_CHARS}），"
            "须补实质内容，或按规范写 `数据缺失` / `该维度数据获取失败` + 原因"
        )
    return errors


def check_risk_subblocks(lines: Sequence[str], found: dict) -> List[str]:
    span = found.get("九、风险评估")
    if span is None:
        return []
    body = norm("\n".join(lines[span[2]:span[3]]))
    return [
        f"风险评估章缺子块：{name}（须含 司法/经营/周边/交叉分析 四类）"
        for name, kws in RISK_SUBBLOCKS if not any(kw in body for kw in kws)
    ]


def check_required_dimensions(lines: Sequence[str], found: dict) -> List[str]:
    errors: List[str] = []
    for name in REQUIRED_DIMENSIONS:
        span = found.get(name)
        if span is None:
            continue
        chars = dimension_substance_chars(lines[span[2]:span[3]])
        if chars < MIN_DIM_CHARS:
            errors.append(
                f"必需维度「{name}」无实质内容（有效数据字数 {chars} < {MIN_DIM_CHARS}，"
                "全为「数据缺失」/「该维度数据获取失败」）时不得输出完整报告与综合评级："
                "须取得该维度数据并填实质内容；若必需能力（企业主体定位/工商登记/司法涉诉与强制执行/"
                "经营异常与合规负面）缺失，须按 SKILL.md §1.6 改出「公开信息摘要」，禁止带评级的完整报告"
            )
    return errors


def check_report_shell(lines: Sequence[str], found: dict) -> List[str]:
    if not found or any(dimension_substance_chars(lines[sp[2]:sp[3]]) >= MIN_SECTION_CHARS for sp in found.values()):
        return []
    return [
        f"空壳报告：全篇 {len(found)}/13 章均无实质信息（剔除「数据缺失/该维度数据获取失败」"
        "标注与表格标签后无任何章节达到实质内容线），禁止交付：至少一个章节须含非缺失的实质信息"
    ]


def check_form_consistency(text: str) -> List[str]:
    m = MAIN_SOURCE_RE.search(text)
    main_line = m.group(0) if m else ""
    declares_connector = ("连接器" in main_line) or ("工商信息查询" in main_line)
    if main_line and not declares_connector and PUBLIC_SOURCE_RE.search(main_line):
        return [(
            "数据形态不一致：头部「主要数据来源」仅声明公开网络检索（WebSearch），却输出完整 13 章报告。"
            "WebSearch-only 只能走「⚠️ 公开信息摘要」形态（SKILL.md §1.6），不得输出完整报告与综合评级；"
            "完整报告头部须声明「企业工商信息查询连接器（运行时探测）」等能力语义数据源"
        )]
    if not declares_connector and WEBSEARCH_ONLY_SELF_CLAIM_RE.search(text):
        return [(
            "数据形态不一致：报告自证全部数据仅通过 WebSearch 取得，却输出完整 13 章报告。"
            "WebSearch-only 只能走「⚠️ 公开信息摘要」形态（SKILL.md §1.6），不得输出完整报告与综合评级"
        )]
    return []


def detect_summary_mode(text: str) -> bool:
    return bool(SUMMARY_MODE_RE.search(text))


def check_summary_gate(text: str, lines: Sequence[str], found: dict) -> List[str]:
    errors: List[str] = []
    if len(found) >= FULL_REPORT_THRESHOLD:
        errors.append(
            f"公开信息摘要不得套用完整 13 章报告结构：识别到 {len(found)}/13 章。"
            "摘要形态只输出「已知公开信息 + 待核实事项清单」，不套用 report-template.md"
        )
    if not any(k in text for k in ("未经工商数据核验", "不得作为立案或合作决策依据", "不能替代正式尽调", "不能替代", "不构成正式")):
        errors.append(
            "公开信息摘要缺少强制免责声明：头部必须标注「⚠️ 本摘要基于公开网络检索整理，未经工商数据核验，"
            "可能滞后或不完整，不能替代正式尽调，不得作为立案或合作决策依据」（SKILL.md §1.6），"
            "并提示前往「本产品 设置 → 连接器」安装企业信息类连接器"
        )
    substance = effective_chars([ln for ln in lines if "⚠" not in ln])
    if substance < MIN_SECTION_CHARS:
        errors.append(
            f"公开信息摘要无实质内容（剔除 ⚠️ 强制声明后有效字数 {substance} < {MIN_SECTION_CHARS}）："
            "须输出已知公开信息与待核实事项清单，禁止只有声明没有内容"
        )
    for marker in [mk for mk in CONCLUSION_MARKERS if mk in text][:MAX_DETAIL]:
        errors.append(f"公开信息摘要禁止输出评级/结论内容：命中「{marker}」")
    return errors


def is_template_report(name: str, text: str) -> bool:
    return bool(TEMPLATE_NAME_RE.search(name)) or any(m in text for m in TEMPLATE_CONTENT_MARKERS)


def detect_registry_status(text: str, forced: str) -> Tuple[str, List[str], List[str]]:
    errors: List[str] = []
    signals: List[str] = []
    match = STATUS_RE.search(text)
    declared: Optional[str] = match.group(1) if match else None
    if declared is None:
        errors.append(
            "缺少必填声明行「**工商数据获取状态：** 已取得 / 未取得」"
            "（SKILL.md §6.1，门禁据此判定是否允许输出完整报告）"
        )
    elif declared == "未取得":
        signals.append("报告声明「工商数据获取状态：未取得」")
    status = "未取得" if signals else (declared or "已取得")
    if forced != "auto":
        expected = "已取得" if forced == "available" else "未取得"
        if declared and declared != expected:
            errors.append(f"--registry-data={forced} 与报告声明「{declared}」不一致，请先核对工商数据获取状态")
        if expected == "已取得" and signals:
            errors.append("--registry-data=available 与报告实际降级证据冲突：" + "；".join(signals))
        status = expected
    return status, signals, errors


def check_downgrade_gate(text: str, lines: Sequence[str], found: dict, signals: Sequence[str]) -> List[str]:
    del lines
    errors: List[str] = []
    evidence = "；".join(signals) if signals else "显式声明工商数据未取得"
    if len(found) >= FULL_REPORT_THRESHOLD:
        errors.append(
            f"降级态假装完整报告：工商数据未取得（{evidence}），却输出了 {len(found)}/13 章"
            "完整尽调报告结构。A 档禁止硬跑：只允许出「公开信息摘要」，"
            "并提示用户前往「本产品 设置 → 连接器」安装企业信息类连接器"
        )
    for marker in [mk for mk in CONCLUSION_MARKERS if mk in text][:MAX_DETAIL]:
        errors.append(f"降级态禁止输出结论/评级内容：命中「{marker}」")
    if not UNVERIFIED_RE.search(text):
        errors.append("降级态全文必须标注「未核验」，当前一处也没有")
    if not WARN_MARK_RE.search(text):
        errors.append("降级态头部必须有 ⚠️ 声明（未经工商数据核验，不得作为立案/合作决策依据）")
    if not CONNECTOR_HINT_RE.search(text):
        errors.append("降级态必须提示用户前往「本产品 设置 → 连接器」安装企业信息类连接器")
    return errors
