"""民事起诉状生成脚本共用辅助模块（lazy python-docx / JSON 读取 / 基础校验 / 路径解析）。"""

from __future__ import annotations

import json
import os
import sys
from typing import Callable, Iterable, Tuple


def require_docx():
    """延迟导入 python-docx；缺失时按既有约定以退出码 2 退出。"""
    try:
        import docx
        return docx
    except ImportError:
        sys.stderr.write(
            "[错误] 缺少依赖 python-docx。\n"
            "请执行：pip install python-docx\n"
        )
        sys.exit(2)


def load_json_arg_or_stdin(input_path: str | None) -> dict:
    """从 --input 文件或 stdin 读取 JSON；失败按既有约定以退出码 1 退出。"""
    try:
        if input_path:
            with open(input_path, "r", encoding="utf-8") as f:
                return json.load(f)
        raw = sys.stdin.read()
        if not raw.strip():
            sys.stderr.write("[错误] 未提供 --input 且 stdin 为空。\n")
            sys.exit(1)
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        sys.stderr.write(f"[错误] JSON 解析失败：{exc}\n")
        sys.exit(1)
    except FileNotFoundError:
        sys.stderr.write(f"[错误] 输入文件不存在：{input_path}\n")
        sys.exit(1)


def short_name(party: dict | None) -> str:
    """提取当事人简称（最多 8 字），用于文件命名。"""
    name = (party or {}).get("name", "当事人") or "当事人"
    return name[:8]


def resolve_output_path(
    output: str | None,
    output_dir: str,
    default_filename_fn: Callable[[], str],
) -> str:
    """解析输出路径并确保父目录存在。"""
    if output:
        out_dir = os.path.dirname(output)
        if out_dir and not os.path.isdir(out_dir):
            os.makedirs(out_dir, exist_ok=True)
        return output
    os.makedirs(output_dir, exist_ok=True)
    return os.path.join(output_dir, default_filename_fn())


def validate_complaint_data(
    data: dict,
    required_top: Iterable[str],
    list_fields: Tuple[str, ...] = (),
    require_claims: bool = False,
) -> None:
    """对必填字段与当事人进行校验，缺失即输出错误并以退出码 3 退出。"""
    errors = [f"缺少必填字段：{k}" for k in required_top if k not in data or not data[k]]
    for k in list_fields:
        if k in data and not isinstance(data[k], list):
            errors.append(f"{k} 必须为列表")
    if isinstance(data.get("plaintiffs"), list) and len(data["plaintiffs"]) == 0:
        errors.append("至少需要 1 名原告")
    if isinstance(data.get("defendants"), list) and len(data["defendants"]) == 0:
        errors.append("至少需要 1 名被告")
    if require_claims and isinstance(data.get("claims"), list) and len(data["claims"]) == 0:
        errors.append("诉讼请求 claims 不得为空")
    for label, key in (("原告", "plaintiffs"), ("被告", "defendants")):
        for i, p in enumerate(data.get(key) or []):
            if not isinstance(p, dict) or not p.get("name"):
                errors.append(f"{label} #{i + 1} 缺少 name")
    if errors:
        sys.stderr.write("[校验失败]\n")
        for err in errors:
            sys.stderr.write(f"  - {err}\n")
        sys.exit(3)


def _join_line(head: str, attrs: list[str]) -> str:
    return f"{head}，{'，'.join(attrs)}。" if attrs else f"{head}。"


def _append_nationality_attr(attrs: list[str], party: dict) -> None:
    nationality = party.get("nationality", "")
    hkmo_tw = ("香港特别行政区居民", "澳门特别行政区居民", "台湾地区居民")
    if nationality in hkmo_tw:
        cert_no = party.get("cert_no", "")
        attrs.append(f"{nationality}，证件号码：{cert_no}" if cert_no else nationality)
    elif nationality and nationality not in ("中国", "中华人民共和国", ""):
        passport_no = party.get("passport_no", "")
        attrs.append(f"{nationality}国籍，护照号码：{passport_no}" if passport_no else f"{nationality}国籍")
    elif not nationality and party.get("passport_no"):
        attrs.append(f"无国籍，护照号码：{party['passport_no']}")


def _format_natural_person(role_label: str, party: dict, suffix: str = "", include_extras: bool = True) -> list[str]:
    name, alias = party.get("name", ""), party.get("alias", "")
    name_str = f"{name}（{alias}）" if alias else name
    attrs: list[str] = []
    if party.get("gender"):
        attrs.append(party["gender"])
    if party.get("ethnicity"):
        attrs.append(f"{party['ethnicity']}族")
    if party.get("birth_date"):
        attrs.append(f"{party['birth_date']}出生")
    if party.get("id_number"):
        attrs.append(f"公民身份号码：{party['id_number']}")
    address = party.get("address", "")
    if address:
        attrs.append(f"住{address}")
    if include_extras:
        current_address = party.get("current_address", "")
        if current_address and current_address != address:
            attrs.append(f"现住{current_address}")
    if party.get("phone"):
        attrs.append(f"联系电话：{party['phone']}")
    if include_extras:
        if party.get("email"):
            attrs.append(f"电子邮箱：{party['email']}")
        _append_nationality_attr(attrs, party)
    return [_join_line(f"{role_label}：{name_str}{suffix}", attrs)]


def _format_org_party(role_label: str, party: dict, ptype: str) -> list[str]:
    attrs = [
        f"{lbl}{party[k]}" for k, lbl in (("address", "住所地："), ("uscc", "统一社会信用代码："), ("phone", "联系电话："))
        if party.get(k)
    ]
    line1 = _join_line(f"{role_label}：{party.get('name', '')}", attrs)
    if ptype == "partnership_enterprise":
        gp_name, gp_delegate = party.get("gp_name", ""), party.get("gp_delegate", "")
        line2 = f"执行事务合伙人：{gp_name}（委派代表：{gp_delegate}）。" if (gp_name and gp_delegate) else f"执行事务合伙人：{gp_name}。"
        return [line1, line2]
    if ptype == "unincorporated":
        rep_name, rep_title = party.get("rep_name") or party.get("legal_rep_name", ""), "代表人"
    else:
        rep_name = party.get("legal_rep_name") or party.get("rep_name", "")
        rep_title = party.get("legal_rep_title") or "法定代表人"
    rep_pos = party.get("rep_position", "")
    return [line1, f"{rep_title}：{rep_name}" + (f"，{rep_pos}" if rep_pos else "") + "。"]


def _format_individual_business(role_label: str, party: dict) -> list[str]:
    if not party.get("has_trade_name", bool(party.get("operator_name"))):
        return _format_natural_person(role_label, party, suffix="（个体工商户）", include_extras=False)
    attrs = [f"{lbl}{party[k]}" for k, lbl in (("address", "经营场所："), ("phone", "联系电话：")) if party.get(k)]
    line1 = _join_line(f"{role_label}：{party.get('name', '')}（个体工商户）", attrs)
    op_attrs: list[str] = []
    for k, pre, suf in (
        ("operator_gender", "", ""), ("operator_ethnicity", "", "族"), ("operator_birth_date", "", "出生"),
        ("id_number", "公民身份号码：", ""), ("operator_address", "住", ""),
    ):
        if party.get(k):
            op_attrs.append(f"{pre}{party[k]}{suf}")
    return [line1, _join_line(f"经营者：{party.get('operator_name', '')}", op_attrs)]


def _format_minor(role_label: str, party: dict) -> list[str]:
    attrs = [
        f"{pre}{party[k]}{suf}" for k, pre, suf in (
            ("gender", "", ""), ("birth_date", "", "出生（未成年人）"),
            ("id_number", "公民身份号码：", ""), ("address", "住", ""),
        ) if party.get(k)
    ]
    line1 = _join_line(f"{role_label}：{party.get('name', '')}", attrs)
    guardian = party.get("guardian") or {}
    if not guardian:
        return [line1]
    g_attrs = [f"系{role_label}{guardian['relation']}"] if guardian.get("relation") else []
    for k, lbl in (("id_number", "公民身份号码："), ("address", "住"), ("phone", "联系电话：")):
        if guardian.get(k):
            g_attrs.append(f"{lbl}{guardian[k]}")
    return [line1, _join_line(f"法定代理人：{guardian.get('name', '')}", g_attrs)]


def _format_partnership_individual(role_label: str, party: dict) -> list[str]:
    lines: list[str] = []
    for i, partner in enumerate(party.get("partners", [])):
        role = f"{role_label}{'一二三四五六七八九十'[i] if i < 10 else str(i + 1)}"
        lines.extend(format_party_text(role, {**partner, "type": "natural_person"}))
    trade_name = party.get("trade_name", "")
    if trade_name:
        biz_addr = party.get("business_address", "")
        lines.append(f"（经营字号：{trade_name}" + (f"，经营场所：{biz_addr}" if biz_addr else "") + "）")
    return lines or [f"{role_label}：（待补充）。"]


def format_party_text(role_label: str, party: dict) -> list[str]:
    """根据当事人类型生成规范化的描述文本列表（每元素对应起诉状中一行）。"""
    ptype = party.get("type", "natural_person")
    if ptype == "natural_person":
        return _format_natural_person(role_label, party)
    if ptype in ("legal_person", "unincorporated", "partnership_enterprise"):
        return _format_org_party(role_label, party, ptype)
    if ptype == "partnership_individual":
        return _format_partnership_individual(role_label, party)
    if ptype == "individual_business":
        return _format_individual_business(role_label, party)
    if ptype == "minor":
        return _format_minor(role_label, party)
    return [f"{role_label}：{party.get('name', '')}。"]

