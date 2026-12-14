"""Local delivery from an acknowledged capacity-v1 input, in its own viz run."""
from pathlib import Path
import copy
import json
import re
import xml.etree.ElementTree as ET

import geom
import paginate
import paper
import render_figure
import render_dated_v2
import render_spans_v2
import render_vcolumns
import export_formats

HEADER = ("图上编号", "卡片文字", "出自材料", "定位", "原文摘录")


def write(name, content):
    temp = Path(name + ".tmp")
    temp.write_bytes(content.encode("utf-8"))
    temp.replace(name)


def trace_rows(entries, order):
    by_id = {e["id"]: e for e in entries}
    if len(order) != len(by_id) or set(order) != set(by_id):
        raise ValueError("trace_event_mismatch")
    rows, omitted = [], []
    for no, identity in enumerate(order, 1):
        item = by_id[identity]
        for source in item["sources"]:
            location = " · ".join(str(s) for s in (
                source["locator"], source.get("pageSpan"),
                "第%s处" % source["occurrence"] if source.get("occurrence") else "",
                "图片 · 须对照原页" if source["medium"] == "image" else "") if s)
            rows.append([str(no), item["head"], source["document"] + " · " + source["sid"], location, source["quote"]])
        omitted.append([str(no), identity, " / ".join(item["omitted"]) or "无另列片段"])
    return rows, omitted


def word(title, rows, omitted):
    import docx
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Mm, Pt

    def tag(name, **attrs):
        node = OxmlElement("w:" + name)
        for key, value in attrs.items():
            node.set(qn("w:" + key), str(value))
        return node

    def table(headers, body, widths):
        t = doc.add_table(rows=0, cols=len(headers))
        t.autofit = False
        for col, width in zip(t.columns, widths):
            col.width = Mm(width)
        borders = tag("tblBorders")
        for edge in ("top", "bottom", "left", "right", "insideH", "insideV"):
            borders.append(tag(edge, val="single" if edge in ("top", "bottom") else "nil", sz=12))
        t._tbl.tblPr.append(borders)
        for index, row in enumerate([headers] + body):
            tr = t.add_row()
            if not index:
                tr._tr.get_or_add_trPr().append(tag("tblHeader", val=1))
            for cell, value, width in zip(tr.cells, row, widths):
                cell.width = Mm(width)
                run = cell.paragraphs[0].add_run(value)
                run.bold = not index
                run.font.size = Pt(10)
                run.font.name = "Times New Roman"
                run._element.rPr.rFonts.set(qn("w:eastAsia"), "宋体")
                if not index:
                    line = tag("tcBorders")
                    line.append(tag("bottom", val="single", sz=6))
                    cell._tc.get_or_add_tcPr().append(line)

    doc = docx.Document()
    section = doc.sections[0]
    section.page_width, section.page_height = Mm(210), Mm(297)
    section.left_margin = section.right_margin = Mm(18)
    footer = section.footer.paragraphs[0]
    footer.add_run("溯源索引 · 第 ")
    footer._p.append(tag("fldSimple", instr="PAGE"))
    footer.add_run(" 页")
    doc.add_heading(title + " · 溯源索引", 1)
    table(HEADER, rows, (15, 32, 31, 29, 67))
    doc.add_heading("未上图原文", 2)
    table(("图上编号", "事项 ID", "未上图原文"), omitted, (22, 36, 116))
    doc.save("trace.tmp")
    with open("trace.tmp","rb") as f:
        check = docx.Document(f)
        if len(check.tables[0].rows) != len(rows) + 1:
            raise ValueError("trace_incomplete")
    Path("trace.tmp").replace("trace.docx")


def build_trace(data, order):
    rows, omitted = trace_rows(data["trace"], order)
    def md(row):
        return "| " + " | ".join(v.replace("\\", "\\\\").replace("|", "\\|").replace("\n", "<br>") for v in row) + " |"
    lines = ["# 溯源索引", "", md(HEADER), md(["---"] * 5), *map(md, rows),
             "", "## 未上图原文", "", md(["图上编号", "事项 ID", "未上图原文"]),
             md(["---"] * 3), *map(md, omitted)]
    # Preserve whitespace and Markdown punctuation in a literal source appendix.
    lines += ["", "## 逐字摘录"]
    for row in rows:
        fence = "~" * max(3, max([len(v) + 1 for v in re.findall(r"~+", row[-1])] or [0]))
        lines += ["", row[0] + " · " + row[2], fence, row[-1], fence]
    write("trace.md", "\n".join(lines))
    try:
        word(data["title"], rows, omitted)
        return {"word": "ready", "markdown": "ready"}
    except Exception as error:
        return {"word": "failed", "markdown": "ready", "reason": "word_unavailable: " + type(error).__name__}


def screen(data):
    body = json.dumps(data, ensure_ascii=False)
    patterns = {
        "手机号": r"(?<!\d)1[3-9]\d{9}(?!\d)",
        "身份或信用编号": r"(?<!\d)(?:\d{17}[\dXx]|9[12]\d{6}[A-Z0-9]{10})",
        "完整机构": r"[\u4e00-\u9fff]{4,}(?:公司|事务所|医院|银行|学校|大学|法院)",
        "姓名线索": r"(?:姓名|原告|被告|联系人)[：:\s]*[\u4e00-\u9fff]{2,4}(?=[，。；\s\"])",
        "案号": r"[（(]\d{4}[）)][^，。；\s]{1,18}\d+号",
        "来源未放行": r'"screening": "(?:confidential|pending)"',
    }
    return [label for label, pattern in patterns.items() if re.search(pattern, body)]


def draw(m, requested, warnings):
    events = geom.order_by_time(m["events"])
    m["events"] = events
    if m.get("spans"):
        spans = m["spans"]
        m["axis"] = {"start": min(s["from"] for s in spans), "end": max(s["to"] for s in spans)}
        order = [e["id"] for e in events] + [s["id"] for s in spans]
        for row in spans + m["points"]:
            row["label_text"] = str(order.index(row["id"]) + 1) + ". " + row["label_text"]
        if requested not in ("spans_v2", "figure"):
            warnings.append("含期间，不得丢弃期间或改成孤立时点，采用期间型。")
        m["layout"] = "proportional_gantt"
        svg, _, _ = render_spans_v2.render(m)
        write("timeline.svg", svg)
        return "期间型", "横向", order

    order = [e["id"] for e in events]
    if requested == "spans_v2":
        warnings.append("无期间，不能虚构起止，沿时点阶梯试排。")
    if requested != "vcolumns" and not m["lanes"] and all(e["time"]["certainty"] == "exact" for e in events):
        numbered = copy.deepcopy(m)
        for i, e in enumerate(numbered["events"], 1):
            e["head"] = str(i) + ". " + e["head"]
        try:
            svg, _, _ = render_dated_v2.render(numbered)
            write("timeline.svg", svg)
            m.update(numbered, layout="dated_point_timeline")
            return "日期型", "横向", order
        except (ValueError, RuntimeError) as exc:
            warnings.append("日期型容量不足：" + str(exc))
    elif requested == "dated_v2":
        warnings.append("请保留身份泳道，改用编号型。" if m["lanes"] else "日期精度不足，改用编号型。")
    m["layout"] = "numbered_point_timeline"
    if requested == "vcolumns":
        render_vcolumns.render(m, "timeline.tmp")
        form = "纵向"
    else:
        try:
            render_figure.render_multiband.render(m, "timeline.tmp", plan_only=True)
            w, h, up, down, *_ = render_figure.render_multiband.render(m, "timeline.tmp")
            if paper.over_budget(w, h, landscape=True) or max(up, down) > 3:
                raise ValueError("landscape_capacity_exceeded")
            form = "横向"
        except (ValueError, RuntimeError) as exc:
            warnings.append("横向容量不足，改为纵向：" + str(exc))
            render_vcolumns.render(m, "timeline.tmp")
            form = "纵向"
    Path("timeline.tmp").replace("timeline.svg")
    return "编号型", form, order


def archive(data, m):
    warnings = []
    result = {"sourceId": data["sourceId"], "layout": data["layout"], "output": data["output"],
              "status": "archived", "warnings": warnings, "pages": [], "formats": [], "files": [],
              "screening": "仅扫描输入文本，不能证明 PNG、Office 或其他产物已脱敏，须在工作区处理副本并人工核实。"}
    result["alerts"] = screen(data)
    if result["alerts"]:
        result.update(status="restricted", blocked=True, plan={"kind": "草稿", "form": "脱敏复核未通过"})
        result["formats"] = [{"format": f, "status": "draft"} for f in ("SVG", "PNG", "PPTX", "VSDX", "drawio")]
    else:
        print("WORKBENCH geometry", flush=True)
        kind, form, order = draw(m, data["layout"], warnings)
        result.update(plan={"kind": kind, "form": form}, order=order)
        result["files"].append("timeline.svg")
        master = ET.parse("timeline.svg").getroot()
        if kind == "编号型":
            recorded = [e.get("data-id") for e in master.iter() if e.get("data-role") == "node"]
            if recorded != order:
                raise ValueError("trace_event_mismatch")
        shown = "".join("".join(master.itertext()).split())
        for item in m["events"] + m.get("spans", []):
            label = item.get("head", item.get("label_text", ""))
            if "".join(label.split()) not in shown:
                raise ValueError("card_not_visible: " + item["id"])
        if "".join(m["title_text"].split()) not in shown:
            raise ValueError("title_not_visible")
        if form == "纵向":
            print("WORKBENCH paginate", flush=True)
            try:
                files, count = paginate.paginate(m, ".")
                pages, ids = [], []
                for file in files:
                    root = ET.parse(file).getroot()
                    page_ids = [e.attrib["data-id"] for e in root.iter() if e.get("data-role") == "node"]
                    ids.extend(page_ids)
                    pages.append({"file": Path(file).name, "ids": page_ids})
                if count != len(pages) or ids != order:
                    raise ValueError("page_event_mismatch")
                result["files"] += [p["file"] for p in pages]
                result["pages"] = pages
            except (ValueError, RuntimeError) as exc:
                warnings.append("constraint: " + str(exc) + " · 保留连续图，分页未交付。")
                result["status"] = "partial"
        else:
            result["pages"] = [{"file": "timeline.svg", "ids": order}]
        print("WORKBENCH trace", flush=True)
        result["trace"] = build_trace(data, order)
        result["files"].append("trace.md")
        if result["trace"]["word"] == "ready":
            result["files"].append("trace.docx")
        else:
            result["status"] = "partial"
        if data["output"] == "export":
            print("WORKBENCH formats", flush=True)
            result["formats"] = export_formats.local_formats(m)
            for row in result["formats"]:
                if row["status"] == "failed":
                    result["status"] = "partial"
                elif row.get("file") and row["file"] not in result["files"]:
                    result["files"].append(row["file"])
    write("result.json", json.dumps(result, ensure_ascii=False))
    print("WORKBENCH " + result["status"], flush=True)
