"""本地时间轴工作台。输入已经过 capacity-v1 校验，材料仅作为数据。"""
import copy
import json
import os
import re
from datetime import date, timedelta
from pathlib import Path
from xml.etree import ElementTree as ET

import capacity
import feasible
import check_model_output
import validate_map
import omission
import render_dated_v2 as dated
import render_multiband as horizontal
import render_spans_v2 as spans
import render_vcolumns
from common import text_w


def stage(name):
    print("WORKBENCH " + name, flush=True)


def model(data, planning):
    lanes = [{"id": lane["id"], "label_text": lane["label"]} for lane in data["lanes"]]
    m = {"title_text": data["title"], "style": "奇川风", "events": [], "lanes": lanes}
    for row in data["events"]:
        t = dict(row["time"], raw=row["time"].get("raw") or row["time"]["date_text"])
        item = {"id": row["id"], "head": "事" if planning else row["title"] + row["note"], "time": t}
        if row.get("rangeLabel"):
            item["head"] = row["rangeLabel"] + " " + item["head"]
        if lanes:
            item.update(lane=row["lane"], band="up" if row["lane"] == lanes[0]["id"] else "down")
        m["events"].append(item)
    if data["spans"]:
        m["spans"] = []
        for s in data["spans"]:
            inclusive = s["endConvention"] == "inclusive"
            end = date.fromisoformat(s["end"]) + timedelta(days=int(inclusive))
            if end <= date.fromisoformat(s["start"]):
                raise ValueError("empty_span: 不含末日的期间没有持续时间")
            suffix = "（含末日）" if inclusive else "（不含末日）"
            label = ("事" if planning else s["title"] + s["note"]) + suffix
            m["spans"].append({"id": s["id"], "from": s["start"].replace("-", "/"),
                               "to": end.isoformat().replace("-", "/"),
                               "display_end": s["end"].replace("-", "/"), "label_text": label})
        m["axis"] = {"start": m["spans"][0]["from"], "end": m["spans"][-1]["to"]}
        m["points"] = [{"id": e["id"], "date": e["time"]["date"], "label_text": e["head"]} for e in m["events"]]
    return m


def validate(data, m, plan):
    sources = {s["sid"]: s for s in data["sources"]}
    labels = {l["id"]: l["label"] for l in data["lanes"]}
    owners = {sources[l["sourceSid"]]["document"]: l["id"] for l in data["lanes"]}
    checks = [dict(id=e["id"], lane=e.get("lane"), src_file=sources[sid]["document"])
              for e in data["events"] for sid in e["src_sids"]]
    errors = check_model_output.check_lane_labels(labels, checks, owners)
    errors += check_model_output.check_lane_source(checks, owners)[0]
    if errors:
        raise ValueError("lane_invalid: " + "；".join(errors))
    shape = {"日期型": "dated_point_timeline", "期间型": "proportional_gantt", "编号型": "numbered_point_timeline"}
    document = dict(m, schema_version=2, layout=shape[plan["kind"]])
    path = Path("semantic-map.json")
    path.write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")
    errors, warnings = validate_map.check(path)
    if errors:
        raise ValueError("map_invalid: " + "；".join(errors))
    return warnings


def geometry(m, vertical, force_vertical):
    events = m["events"]
    why = ""
    if m.get("spans"):
        if force_vertical or m["lanes"]:
            raise ValueError("span_layout: 期间请使用无身份泳道的自动比例条")
        plan = spans.render(m, plan_only=True)
    else:
        plan = None
        if not force_vertical and all(e["time"]["certainty"] == "exact" for e in events):
            try:
                plan = dated.render(m, plan_only=True)
            except (RuntimeError, ValueError) as error:
                why = str(error)
        if plan is None and not force_vertical and (len(events) < 10 or m["lanes"]):
            try:
                plan = horizontal.render(m, os.devnull, plan_only=True)
            except (RuntimeError, ValueError) as error:
                why = str(error)
        if plan is None:
            plan = vertical.render(m, os.devnull, plan_only=True)
            plan["estimatedPages"] = plan["pages"]
    if len(m["lanes"]) == 1 and "bands_dn" in plan:
        plan["bands_dn"] = 0  # the horizontal renderer reserves an empty lower band
    errors = feasible.verify(plan)
    if plan.get("bands_up", 0) > 3 or plan.get("bands_dn", 0) > 3:
        errors.append("每侧最多三条横带，请分页")
    if plan["kind"] in ("日期型", "期间型") and text_w(m["title_text"], dated.FS_TITLE) > plan["width"] - 80:
        errors.append("title_capacity_exceeded: 请律师摘录确认图题")
    if errors:
        raise ValueError("layout_infeasible: " + "；".join(errors))
    if why:
        plan["fallback"] = why
    return plan


def capacities(m, plan, vertical):
    kind = plan["kind"]
    items = {}
    if plan["form"] == "纵向":
        count = plan["cols"]
        cap = max(1, int((plan["card_w"] - 2 * vertical.CARD_PAD_X) // vertical.FS_BODY)) * 3
        for ev in m["events"]:
            items[ev["id"]] = {"cap": cap, "cols": count}
    elif kind == "期间型":
        probed = capacity.probe(copy.deepcopy(m))
        for part in probed["per_span"]:
            items[part["id"]] = {**part, "cap": max(1, probed["below_cap"] - 6)}
        for ev in m["events"]:
            items[ev["id"]] = {"cap": 12}
    else:
        measured, form = capacity.measured_cap(copy.deepcopy(m))
        if not form.startswith(kind):
            raise ValueError("capacity_kind_mismatch: 首次试排与当前图种不一致")
        for ev in m["events"]:
            cw = plan.get("card_w_by_id", {}).get(ev["id"], plan["card_w"])
            cap = measured
            if kind == "日期型":
                cap = min(cap, int((cw - 2 * dated.PAD_X) // dated.FS_BODY) * 4)
            items[ev["id"]] = {"cap": cap, "cardWidth": cw}
    return items


def inspection(data):
    sources = {row["sid"]: row for row in data["sources"]}
    out = []
    for item in data["events"] + data["spans"]:
        quote = "".join(sources[s]["quote"] for s in item["src_sids"])
        shown = item["title"] + item["note"]
        row = omission.review_event(item["id"], shown, quote, shown_dates=[item.get("date") or ""])
        if not row["aligned"]:
            raise ValueError("omission_unaligned: " + item["id"])
        row.update(quote=quote, head=item["title"], note=item["note"], src_sids=item["src_sids"])
        out.append(row)
    return out


def page_constraint(m, vertical):
    """连续图可否原位切开。重排分页由落档入口处理。"""
    box = vertical.layout(m)
    intervals = []
    for y, ev in zip(box["ys"], box["evs"]):
        half = vertical._h(ev, box["cw"]) / 2
        intervals.append((y - half, y + half, ev["id"]))
    start, end, first = min(intervals)
    for lo, hi, item in sorted(intervals):
        if lo > end:
            start, first = lo, item
        end = max(end, hi)
        if end - start > vertical.PAGE_H:
            return f"no_safe_break: 事项 {first} 至 {item} 的连续卡片区超过 A4 一页，无安全横切位置，保留连续 SVG。"
    return None


def draw(m, plan, vertical):
    path = Path("draft.svg")
    if plan["form"] == "纵向":
        vertical.render(m, str(path))
    elif plan["kind"] == "编号型":
        horizontal.render(m, str(path))
    else:
        renderer = spans if plan["kind"] == "期间型" else dated
        svg, _, _ = renderer.render(m)
        if m["lanes"]:
            from html import escape
            labels = "　".join(s + escape(l["label_text"]) for s, l in zip(("上侧 ", "下侧 "), m["lanes"]))
            svg = svg.replace("</svg>", f'<text x="24" y="20" font-size="13">{labels}</text></svg>')
        path.write_text(svg, encoding="utf-8")
    root = ET.parse(path).getroot()
    visible = re.sub(r"\s+", "", "".join(root.itertext()))
    for txt in [m["title_text"]] + [e["head"] for e in m["events"]] + [s["label_text"] for s in m.get("spans", [])]:
        if re.sub(r"\s+", "", txt) not in visible:
            raise ValueError("text_not_visible: 文字未完整显示，请按容量摘录确认")
    path.replace("timeline.svg")


def main(vertical=None):
    stage("read")
    data = json.loads(Path("input.json").read_text(encoding="utf-8"))
    if data["action"] == "archive":
        from archive_timeline import archive
        archive(data, model(data, False))
        return 0
    force_vertical = vertical is not None
    vertical = vertical or render_vcolumns
    stage("capacity")
    skeleton = model(data, True)
    plan = geometry(skeleton, vertical, force_vertical)
    warnings = validate(data, skeleton, plan)
    caps = capacities(skeleton, plan, vertical)
    redo = []
    for row in data["events"] + data["spans"]:
        text = row["title"] + row["note"]
        cap = caps[row["id"]]["cap"] - (len(row["rangeLabel"]) + 1 if row.get("rangeLabel") else 0)
        caps[row["id"]]["cap"] = max(0, cap)
        if len(text) > cap:
            redo.append({"id": row["id"], "length": len(text), "cap": cap, "reason": "请按容量摘录原文后确认"})
    result = {"warnings": warnings, "plan": plan, "capacities": caps, "redo": redo, "status": "redo" if redo else "planned"}
    if data["action"] == "render" and not redo:
        stage("omission")
        result["review"] = inspection(data)
        stage("render")
        m = model(data, False)
        final = geometry(m, vertical, force_vertical)
        if (plan["form"], plan["kind"]) != (final["form"], final["kind"]):
            raise ValueError("layout_changed: 摘录后的文字无法保持试排形态，请按容量重新核对")
        result["warnings"] = validate(data, m, final)
        draw(m, final, vertical)
        if final.get("estimatedPages", 1) > 1:
            warning = page_constraint(m, vertical)
            if warning:
                result["warnings"].append(warning)
        result.update(status="draft", plan=final)
    Path("result.json").write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    stage(result["status"])
    return 0

