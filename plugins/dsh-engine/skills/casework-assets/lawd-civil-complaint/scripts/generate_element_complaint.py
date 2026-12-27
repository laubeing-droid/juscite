#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
要素式民事起诉状 Word 文档生成脚本

路径 A「严格按模板填充」：命中 references/templates/element-based/ 空白模板时保留原格式填充；
路径 B「通用要素式」：未命中模板时按通用 5 段骨架输出，并附警示语。
JSON Schema 详见 references/script-usage.md「第九节 要素式脚本」。
"""

from __future__ import annotations

import argparse
import os
import sys
from datetime import datetime
from pathlib import Path

_SCRIPT_DIR = str(Path(__file__).resolve().parent)
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)

from complaint_common import (  # noqa: E402
    load_json_arg_or_stdin,
    require_docx,
    resolve_output_path,
    short_name as _short_name,
    validate_complaint_data,
)
from element_field_mappings import (  # noqa: E402
    FIELD_MAPPINGS,
    OFFICIAL_11,
    _CAUSE_TO_MAPPING_KEY,
)

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
TEMPLATE_DIR = os.path.normpath(os.path.join(SCRIPT_DIR, "..", "references", "templates", "element-based"))

GENERAL_WARNING = (
    "⚠ 本案由不在最高人民法院《关于印发部分案件民事起诉状、答辩状示范文本"
    "（试行）的通知》要素式示范文本覆盖范围，本文按通用要素式结构输出，仅供"
    "参考。建议立案前向受理法院核实是否接受。"
)


def _get_mapping_for_cause(case_cause):
    """根据案由名称返回对应的字段映射表（dict），找不到返回 None。"""
    for keyword, key in _CAUSE_TO_MAPPING_KEY:
        if keyword in (case_cause or ""):
            return FIELD_MAPPINGS.get(key)
    return None


def _fields_to_replacements(fields, case_cause):
    """将 template_fill.fields 字典转换为 replacements 数组。"""
    mapping = _get_mapping_for_cause(case_cause)
    converted, unrecognized = [], []
    for field_name, field_value in (fields or {}).items():
        if not mapping or field_name not in mapping:
            unrecognized.append(field_name)
            continue
        if not field_value:
            field_value = "（未提供）"
            sys.stderr.write(f"[提示] 字段「{field_name}」值为空，已用「（未提供）」填充。\n")
        converted.append({"find": mapping[field_name], "replace": str(field_value), "once": False})
    return converted, unrecognized


def _clean(s):
    if not s:
        return ""
    for ch in (" ", "　", "（", "）", "(", ")", "、"):
        s = s.replace(ch, "")
    return s


def find_template(case_cause):
    """根据案由查找空白模板文件路径，找不到返回 None。"""
    if not os.path.isdir(TEMPLATE_DIR):
        return None
    target_clean = _clean(case_cause)
    candidates = []
    for fname in os.listdir(TEMPLATE_DIR):
        if not fname.endswith(".docx") or fname.startswith("~$"):
            continue
        stem = fname[:-5]
        type_name = stem[len("要素式起诉状-"):] if stem.startswith("要素式起诉状-") else stem
        type_clean = _clean(type_name)
        if type_clean == target_clean:
            return os.path.join(TEMPLATE_DIR, fname)
        if target_clean and (target_clean in type_clean or type_clean in target_clean):
            candidates.append((len(type_clean), os.path.join(TEMPLATE_DIR, fname)))
    if candidates:
        candidates.sort()
        return candidates[0][1]
    return None


def _iter_paragraphs(doc):
    """遍历文档中所有 paragraph，包括表格与嵌套表格单元格内的。"""
    yield from doc.paragraphs
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                yield from cell.paragraphs
                for nested in cell.tables:
                    for nrow in nested.rows:
                        for ncell in nrow.cells:
                            yield from ncell.paragraphs


def _paragraph_text(p):
    return "".join(run.text for run in p.runs)


def _replace_in_paragraph(p, find_text, replace_text):
    """在段落内做字符串替换并保留首个 run 格式。"""
    if not p.runs:
        return 0
    full = _paragraph_text(p)
    if find_text not in full:
        return 0
    count = full.count(find_text)
    p.runs[0].text = full.replace(find_text, replace_text)
    for r in p.runs[1:]:
        r.text = ""
    return count


def _collect_replacements(instructions, case_cause):
    fields = instructions.get("fields") or {}
    manual = instructions.get("replacements") or []
    if not fields:
        return manual
    converted, unrecognized = _fields_to_replacements(fields, case_cause)
    if unrecognized:
        sys.stderr.write(f"[提示] 以下字段名在案由「{case_cause}」的映射表中未找到，已跳过：\n")
        for k in unrecognized:
            sys.stderr.write(f"  - {k}\n")
    return converted + manual


def _apply_replacements(doc, replacements):
    total, unmatched = 0, []
    for item in replacements:
        find_text, replace_text = item.get("find") or "", item.get("replace") or ""
        if not find_text:
            continue
        once = bool(item.get("once", False))
        applied = 0
        for p in _iter_paragraphs(doc):
            n = _replace_in_paragraph(p, find_text, replace_text)
            if n > 0:
                applied += n
                total += n
                if once:
                    break
        if applied == 0:
            unmatched.append(find_text)
    return total, unmatched


def fill_template(template_path, data, output_path):
    """打开模板，应用 replacements / checkboxes / appendices 后另存。"""
    docx = require_docx()
    doc = docx.Document(template_path)
    instructions = data.get("template_fill") or {}
    replacements = _collect_replacements(instructions, data.get("case_cause", ""))
    total_replacements, unmatched = _apply_replacements(doc, replacements)

    for cb in instructions.get("checkboxes") or []:
        anchor, select = cb.get("anchor") or "", cb.get("select") or ""
        if anchor and select in ("是", "否"):
            _apply_checkbox(doc, anchor, select)
    for line in instructions.get("appendices") or []:
        doc.add_paragraph(line)
    if unmatched:
        sys.stderr.write("[提示] 以下 find 字符串在模板中未找到（可能模板已更新或写法不一致）：\n")
        for u in unmatched:
            sys.stderr.write(f"  - {u}\n")
    doc.save(output_path)
    return output_path, total_replacements


def _apply_checkbox(doc, anchor, select):
    paragraphs = list(_iter_paragraphs(doc))
    for idx, p in enumerate(paragraphs):
        if anchor not in _paragraph_text(p):
            continue
        for target in paragraphs[idx: idx + 3]:
            t = _paragraph_text(target)
            if not any(box in t for box in ("☐", "□", "☑")):
                continue
            new_t = _toggle_checkbox(t, select)
            if new_t != t and target.runs:
                target.runs[0].text = new_t
                for r in target.runs[1:]:
                    r.text = ""
                return True
        return False
    return False


def _toggle_checkbox(text, select):
    """把"是"前/后的框设为☑，"否"前/后的框设为☐（或反之）。"""
    empty_boxes, filled = ("☐", "□"), "☑"

    def _set(label, on):
        nonlocal text
        mark = filled if on else "☐"
        for empty in empty_boxes:
            if label + empty in text:
                text = text.replace(label + empty, label + mark, 1)
                return True
        for empty in empty_boxes:
            if empty + label in text:
                text = text.replace(empty + label, mark + label, 1)
                return True
        return False

    if select == "是":
        _set("是", True)
        _set("否", False)
    elif select == "否":
        _set("是", False)
        _set("否", True)
    return text


def _add_elements_items(doc, items):
    if isinstance(items, dict):
        for i, (k, v) in enumerate(items.items(), start=1):
            doc.add_paragraph(f"{i}. {k}：{v}")
    elif isinstance(items, list):
        for i, v in enumerate(items, start=1):
            doc.add_paragraph(f"{i}. {v}")


def _add_general_footer(doc, data):
    doc.add_paragraph("此致")
    doc.add_paragraph(data.get("court", "") or "")
    doc.add_paragraph("")
    p_signer = doc.add_paragraph()
    p_signer.alignment = 2
    plaintiff_names = "、".join(p.get("name", "") for p in (data.get("plaintiffs") or []) if p.get("name"))
    p_signer.add_run(f"具状人（签字/盖章）：{plaintiff_names}")
    p_date = doc.add_paragraph()
    p_date.alignment = 2
    p_date.add_run(data.get("filing_date", "") or "")


def build_general_element(data, output_path):
    """无模板时生成通用要素式起诉状（使用 python-docx 默认样式）。"""
    docx = require_docx()
    doc = docx.Document()
    doc.add_paragraph(GENERAL_WARNING)
    title = doc.add_paragraph()
    title.alignment = 1
    title.add_run("民事起诉状").bold = True

    doc.add_heading("一、当事人信息", level=2)
    for role, key in (("原告", "plaintiffs"), ("被告", "defendants"), ("第三人", "third_parties")):
        for party in data.get(key) or []:
            doc.add_paragraph(_format_party_inline(role, party))
    elements = data.get("elements") or {}
    for k, lbl in (("service_address", "送达地址："), ("electronic_service", "电子送达方式：")):
        if elements.get(k):
            doc.add_paragraph(f"{lbl}{elements[k]}")

    doc.add_heading("二、诉讼请求和依据", level=2)
    _add_elements_items(doc, elements.get("claim_elements") or {})
    if elements.get("claim_total"):
        doc.add_paragraph(f"标的总额：人民币 {elements['claim_total']} 元")
    if elements.get("claim_basis"):
        doc.add_paragraph(f"请求依据：{elements['claim_basis']}")

    doc.add_heading("三、约定管辖和诉讼保全", level=2)
    doc.add_paragraph(f"约定管辖：{elements.get('jurisdiction_clause', '无')}")
    doc.add_paragraph(f"仲裁约定：{elements.get('arbitration_clause', '无')}")
    doc.add_paragraph(f"诉讼保全申请：{elements.get('preservation', '不申请')}")

    doc.add_heading("四、事实和理由", level=2)
    _add_elements_items(doc, elements.get("fact_elements") or {})

    doc.add_heading("五、证据与附件", level=2)
    if data.get("evidence_hint"):
        doc.add_paragraph(data["evidence_hint"])
    attachments = data.get("attachments") or []
    if attachments:
        doc.add_paragraph("附件：")
        for i, att in enumerate(attachments, start=1):
            doc.add_paragraph(f"{i}. {att}")

    _add_general_footer(doc, data)
    doc.save(output_path)
    return output_path


def _format_party_inline(role, party):
    name, ptype = party.get("name", ""), party.get("type", "natural_person")
    bits = [f"{role}：{name}"]
    if ptype == "natural_person":
        specs = (
            ("gender", "", ""), ("ethnicity", "", "族"), ("birth_date", "", "出生"),
            ("id_number", "公民身份号码：", ""), ("address", "住", ""), ("phone", "联系电话：", ""),
        )
        for k, pre, suf in specs:
            if party.get(k):
                bits.append(f"{pre}{party[k]}{suf}")
    elif ptype in ("legal_person", "unincorporated"):
        for k, pre in (("address", "住所地："), ("uscc", "统一社会信用代码：")):
            if party.get(k):
                bits.append(f"{pre}{party[k]}")
        rep_title = party.get("legal_rep_title") or ("法定代表人" if ptype == "legal_person" else "负责人")
        if party.get("legal_rep_name"):
            bits.append(f"{rep_title}：{party['legal_rep_name']}")
        if party.get("phone"):
            bits.append(f"联系电话：{party['phone']}")
    return "，".join(bits) + "。"


def _validate(data):
    validate_complaint_data(data, required_top=("court", "case_cause", "plaintiffs", "defendants", "filing_date"))


def _default_filename(data):
    p_name = _short_name((data.get("plaintiffs") or [{}])[0])
    d_name = _short_name((data.get("defendants") or [{}])[0])
    return f"要素式民事起诉状-{p_name}诉{d_name}-{data.get('case_cause', '民事纠纷')}-{datetime.now().strftime('%Y%m%d')}.docx"


def _parse_args():
    parser = argparse.ArgumentParser(description="要素式民事起诉状 Word 生成器")
    parser.add_argument("--input", "-i", help="JSON 输入文件路径；不指定则从 stdin 读取")
    parser.add_argument("--output", "-o", help="输出 docx 文件路径")
    parser.add_argument("--output-dir", "-d", default=".", help="自动命名时的目录")
    parser.add_argument("--force-general", action="store_true", help="即使匹配到模板也走通用要素式路径（调试用）")
    return parser.parse_args()


def main():
    args = _parse_args()
    data = load_json_arg_or_stdin(args.input)
    _validate(data)
    output_path = resolve_output_path(args.output, args.output_dir, lambda: _default_filename(data))
    case_cause = data.get("case_cause", "")
    template_path = None if args.force_general else find_template(case_cause)
    try:
        if template_path:
            sys.stderr.write(f"[信息] 命中模板：{os.path.basename(template_path)}\n")
            fill_template(template_path, data, output_path)
        elif case_cause in OFFICIAL_11:
            sys.stderr.write(f"[错误] 案由「{case_cause}」属于《通知》11 类白名单，但模板目录 {TEMPLATE_DIR} 中未找到对应文件。\n")
            sys.exit(5)
        else:
            sys.stderr.write("[信息] 未匹配到模板，按通用要素式生成。\n")
            build_general_element(data, output_path)
    except SystemExit:
        raise
    except Exception as exc:
        sys.stderr.write(f"[错误] 文档生成失败：{type(exc).__name__}: {exc}\n")
        sys.exit(4)
    sys.stdout.write(f"{output_path}\n")


if __name__ == "__main__":
    main()
