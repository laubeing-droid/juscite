#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
证据时间线思维导图生成脚本

功能：根据 JSON 格式的时间线数据，生成基于 ECharts 的交互式 HTML 思维导图文件。
依赖：Python 3.7+（仅使用标准库）
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path


def load_template(template_path=None):
    """加载 HTML 模板文件"""
    if template_path is None:
        template_path = Path(__file__).parent.parent / "references" / "mindmap-template.html"
    if not os.path.exists(template_path):
        print(f"错误：模板文件不存在：{template_path}", file=sys.stderr)
        sys.exit(1)
    with open(template_path, "r", encoding="utf-8") as f:
        return f.read()


def _build_timeline_branch(timeline: list) -> dict:
    children = []
    for month_data in timeline:
        events = month_data.get("events", [])
        if not events:
            continue
        event_nodes = []
        for event in events:
            date_s, name_s, page = event.get("date", ""), event.get("event", ""), event.get("page", "")
            node_name = f'{date_s}<br>{name_s}<br><span style="color:#999">{page}</span>' if page else f"{date_s}<br>{name_s}"
            event_nodes.append({"name": node_name})
        children.append({"name": month_data.get("month", ""), "children": event_nodes})
    return {"name": "时间线事件", "itemStyle": {"color": "#90EE90"}, "children": children}


def _build_disputes_branch(disputes: list) -> dict:
    children = [
        {
            "name": d.get("name", ""),
            "children": [{"name": item.get("name", "")} for item in d.get("items", [])],
        }
        for d in disputes
    ]
    return {"name": "关键争议点", "itemStyle": {"color": "#FF6B6B"}, "children": children}


def build_tree_data(data):
    """构建 ECharts 树形图数据结构。"""
    root = {"name": f"{data.get('case_name', '案件名称')}\n证据材料", "children": []}
    if data.get("basic_info"):
        root["children"].append({
            "name": "案件基本信息",
            "itemStyle": {"color": "#FFD700"},
            "children": [{"name": item.get("name", "")} for item in data["basic_info"]],
        })
    if data.get("timeline"):
        root["children"].append(_build_timeline_branch(data["timeline"]))
    if data.get("disputes"):
        root["children"].append(_build_disputes_branch(data["disputes"]))
    if data.get("evidence_list"):
        root["children"].append({
            "name": "证据清单",
            "itemStyle": {"color": "#87CEEB"},
            "children": [{"name": item.get("name", "")} for item in data["evidence_list"]],
        })
    return root


def generate_html(case_name, data, output_path, template_path=None):
    """生成 HTML 思维导图文件。"""
    template = load_template(template_path)
    data_dict = json.loads(data) if isinstance(data, str) else data
    tree_data = build_tree_data(data_dict)
    html = template.replace("{CASE_NAME}", case_name)
    html = html.replace("{DATA}", json.dumps(tree_data, ensure_ascii=False, indent=4))

    output_dir = os.path.dirname(output_path)
    if output_dir:
        os.makedirs(output_dir, exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        f.write(html)
    print(f"✓ 思维导图已生成：{output_path}")
    return output_path


def _parse_args():
    parser = argparse.ArgumentParser(
        description="生成证据时间线思维导图（HTML 格式）",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--case-name", required=True, help="案件名称")
    parser.add_argument("--output", required=True, help="输出文件路径（HTML 文件）")
    parser.add_argument("--data", help="JSON 格式的时间线数据（字符串）")
    parser.add_argument("--data-file", help="JSON 格式的时间线数据文件路径")
    parser.add_argument("--template", help="HTML 模板文件路径（可选，默认使用 references/mindmap-template.html）")
    args = parser.parse_args()
    if not args.data and not args.data_file:
        parser.error("必须指定 --data 或 --data-file 参数")
    return args


def main():
    args = _parse_args()
    if args.data_file:
        if not os.path.exists(args.data_file):
            print(f"错误：数据文件不存在：{args.data_file}", file=sys.stderr)
            sys.exit(1)
        with open(args.data_file, "r", encoding="utf-8") as f:
            data = f.read()
    else:
        data = args.data
    try:
        generate_html(case_name=args.case_name, data=data, output_path=args.output, template_path=args.template)
    except Exception as exc:
        print(f"错误：生成失败：{exc}", file=sys.stderr)
        import traceback
        traceback.print_exc()
        sys.exit(1)


if __name__ == "__main__":
    main()
