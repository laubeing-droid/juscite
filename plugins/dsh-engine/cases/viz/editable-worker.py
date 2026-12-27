"""#128: editable PPTX from the actual SVG master, using the bundled python-pptx."""
import base64
import copy
import datetime
import io
import json
import math
import sys
import traceback
import xml.etree.ElementTree as ET
import zipfile
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_AUTO_SHAPE_TYPE, MSO_CONNECTOR
from pptx.enum.text import PP_ALIGN
from pptx.enum.dml import MSO_LINE_DASH_STYLE
from pptx.oxml.xmlchemy import OxmlElement
from pptx.util import Pt


def _clip_line_band(element, part, low, high, offset):
    x1, y1, x2, y2 = [float(element.get(k)) for k in ("x1", "y1", "x2", "y2")]
    if y1 == y2:
        if not low <= y1 < high:
            return False
    else:
        start, end = sorted(((low - y1) / (y2 - y1), (high - y1) / (y2 - y1)))
        start, end = max(0, start), min(1, end)
        if end <= start:
            return False
        x1, y1, x2, y2 = x1 + (x2 - x1) * start, y1 + (y2 - y1) * start, x1 + (x2 - x1) * end, y1 + (y2 - y1) * end
    for k, v in zip(("x1", "y1", "x2", "y2"), (x1, y1 + offset, x2, y2 + offset)):
        part.set(k, str(v))
    return True


def page_scenes(root, pages, header):
    if not pages:
        return [list(root)], float(root.get("height"))
    height = max(p["bottom"] - p["top"] for p in pages) + header
    scenes = []
    for page in pages:
        elements = [ET.Element("rect", {"x": "0", "y": "0", "width": root.get("width"), "height": str(height), "fill": "#FFFFFF"})]
        for element in root:
            tag = element.tag.rsplit("}", 1)[-1]
            if tag == "rect" and float(element.get("width", 0)) == float(root.get("width")) and float(element.get("height", 0)) == float(root.get("height")):
                continue
            for low, high, offset in [(0, header, 0), (page["top"], page["bottom"], header - page["top"])]:
                part = copy.deepcopy(element)
                if tag == "line":
                    if not _clip_line_band(element, part, low, high, offset):
                        continue
                else:
                    pts = [tuple(map(float, p.split(","))) for p in element.get("points", "").split()]
                    y = min(p[1] for p in pts) if pts else float(element.get("cy", element.get("y", 0)))
                    if not low <= y < high:
                        continue
                    if pts:
                        part.set("points", " ".join(f"{x},{py + offset}" for x, py in pts))
                    else:
                        key = "cy" if tag == "circle" else "y"
                        part.set(key, str(float(element.get(key, 0)) + offset))
                elements.append(part)
        scenes.append(elements)
    return scenes, height


def _element_box(tag, element):
    pts = [tuple(map(float, p.split(","))) for p in element.get("points", "").split()]
    if pts:
        xs, ys = zip(*pts)
        return [min(xs), min(ys), max(xs), max(ys)]
    x, y = float(element.get("x", 0)), float(element.get("y", 0))
    if tag == "text":
        size = float(element.get("font-size", 14))
        tw = sum(size * (1 if ord(c) > 127 or c in "MW@#%&" else .72) for c in "".join(element.itertext()))
        x -= tw / 2 if element.get("text-anchor") == "middle" else tw if element.get("text-anchor") == "end" else 0
        return [x, y - size, x + tw, y + size * .4]
    return [x, y, x + float(element.get("width", 0)), y + float(element.get("height", 0))]


def _clip_tile_line(element, part, left, top, span, margin, header):
    x1, y1, x2, y2 = [float(element.get(k)) for k in ("x1", "y1", "x2", "y2")]
    dx, dy, start, end = x2 - x1, y2 - y1, 0, 1
    for p, q in [(-dx, x1 - left + margin), (dx, left + span + margin - x1), (-dy, y1 - top + margin), (dy, top + span + margin - y1)]:
        if not p:
            if q < 0:
                return False
        elif p < 0:
            start = max(start, q / p)
        else:
            end = min(end, q / p)
    if start > end:
        return False
    coords = (x1 + dx * start - left + margin, y1 + dy * start - top + header + margin, x1 + dx * end - left + margin, y1 + dy * end - top + header + margin)
    for k, v in zip(("x1", "y1", "x2", "y2"), coords):
        part.set(k, str(v))
    return True


def tiled_scenes(root, header):
    span, margin = 4000, 600
    width, height = span + margin * 2, span + margin * 2 + header
    groups, records, headings = {}, [], []
    for index, element in enumerate(root):
        tag = element.tag.rsplit("}", 1)[-1]
        if tag == "rect" and element.get("width") == root.get("width") and element.get("height") == root.get("height"):
            continue
        group = element.get("data-viz-group")
        if tag == "text" and not group and float(element.get("y", 0)) < header:
            headings.append(element)
            continue
        if tag != "line":
            group = group or f"primitive-{index}"
            box = _element_box(tag, element)
            prior = groups.get(group, box)
            groups[group] = [min(prior[0], box[0]), min(prior[1], box[1]), max(prior[2], box[2]), max(prior[3], box[3])]
        records.append((tag, group, element))
    owners = {g: (math.floor((b[0] + b[2]) / 2 / span), math.floor(max(0, (b[1] + b[3]) / 2 - header) / span)) for g, b in groups.items()}
    scenes = []
    for row in range(max(1, math.ceil((float(root.get("height")) - header) / span))):
        for col in range(max(1, math.ceil(float(root.get("width")) / span))):
            left, top, elements = col * span, header + row * span, []
            for tag, group, element in records:
                part = copy.deepcopy(element)
                if tag == "line":
                    if not _clip_tile_line(element, part, left, top, span, margin, header):
                        continue
                else:
                    if owners[group] != (col, row):
                        continue
                    if tag == "polygon":
                        part.set("points", " ".join(f"{float(x) - left + margin},{float(y) - top + header + margin}" for x, y in (p.split(",") for p in element.get("points").split())))
                    else:
                        part.set("x", str(float(element.get("x", 0)) - left + margin))
                        part.set("y", str(float(element.get("y", 0)) - top + header + margin))
                elements.append(part)
            if not elements:
                continue
            bg = ET.Element("rect", {"x": "0", "y": "0", "width": str(width), "height": str(height), "fill": "#FFFFFF"})
            titles = [copy.deepcopy(e) for e in headings]
            for t in titles:
                t.set("x", str(width / 2))
            lbl = ET.Element("text", {"x": "24", "y": str(height - 24), "font-size": "13", "fill": "#52525B"})
            lbl.text = f"局部区域 {row + 1} / {col + 1} · 完整关系请对照同份 SVG"
            scenes.append([bg, *titles, *elements, lbl])
    return scenes, width, height


def _add_text_shape(slide, element, get, px, scale):
    value, size = "".join(element.itertext()), get("font-size", 14)
    measured = max(size, sum(size * (1 if ord(c) > 127 else .62) for c in value)) + 4
    anchor = element.get("text-anchor", "start")
    x = get("x") - (measured / 2 if anchor == "middle" else measured if anchor == "end" else 0)
    shape = slide.shapes.add_textbox(px(x), px(get("y") - size), px(measured), px(size * 1.5))
    frame = shape.text_frame
    frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
    frame.word_wrap = False
    p = frame.paragraphs[0]
    p.alignment = PP_ALIGN.CENTER if anchor == "middle" else PP_ALIGN.RIGHT if anchor == "end" else PP_ALIGN.LEFT
    run = p.add_run()
    run.text, run.font.name, run.font.size = value, "MiSans", Pt(size * .75 * scale)
    run.font.bold = int(element.get("font-weight", 400)) >= 600
    run.font.color.rgb = RGBColor.from_string(element.get("fill", "#27272A").lstrip("#"))


def _style_shape(shape, tag, element, get, scale):
    fill = element.get("fill", "none")
    if tag != "line":
        if fill != "none":
            shape.fill.solid()
            shape.fill.fore_color.rgb = RGBColor.from_string(fill.lstrip("#"))
        else:
            shape.fill.background()
    stroke = element.get("stroke", "none")
    if stroke == "none":
        shape.line.fill.background()
    else:
        shape.line.color.rgb = RGBColor.from_string(stroke.lstrip("#"))
        shape.line.width = Pt(get("stroke-width", 1) * .75 * scale)
        if element.get("stroke-dasharray"):
            shape.line.dash_style = MSO_LINE_DASH_STYLE.DASH
    if element.get("opacity") and tag != "line":
        for color in shape._element.xpath(".//a:solidFill/a:srgbClr"):
            alpha = OxmlElement("a:alpha")
            alpha.set("val", str(round(get("opacity", 1) * 100000)))
            color.append(alpha)


def _add_element(slide, element, px, scale):
    tag = element.tag.rsplit("}", 1)[-1]
    get = lambda name, default=0: float(element.get(name, default))
    if tag == "text":
        _add_text_shape(slide, element, get, px, scale)
        return 1
    if tag == "rect":
        kind = MSO_AUTO_SHAPE_TYPE.ROUNDED_RECTANGLE if get("rx") else MSO_AUTO_SHAPE_TYPE.RECTANGLE
        shape = slide.shapes.add_shape(kind, px(get("x")), px(get("y")), px(get("width")), px(get("height")))
    elif tag == "circle":
        r = get("r")
        shape = slide.shapes.add_shape(MSO_AUTO_SHAPE_TYPE.OVAL, px(get("cx") - r), px(get("cy") - r), px(r * 2), px(r * 2))
    elif tag == "line":
        shape = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, px(get("x1")), px(get("y1")), px(get("x2")), px(get("y2")))
    elif tag == "polygon":
        pts = [tuple(map(float, p.split(","))) for p in element.get("points").split()]
        b = slide.shapes.build_freeform(pts[0][0], pts[0][1], scale=9525 * scale)
        b.add_line_segments(pts[1:], close=True)
        shape = b.convert_to_shape()
    else:
        raise ValueError("unsupported_svg_primitive:" + tag)
    _style_shape(shape, tag, element, get, scale)
    return 1


def export(svg, pages=None, header=148, tiled=False):
    root = ET.fromstring(svg)
    if tiled:
        scenes, width, height = tiled_scenes(root, header)
    else:
        scenes, height = page_scenes(root, pages, header)
        width = float(root.get("width"))
    scale = min(1, 5376 / max(width, height))
    px = lambda v: round(float(v) * 9525 * scale)
    pres = Presentation()
    pres.slide_width, pres.slide_height = px(width), px(height)
    count = sum(_add_element(slide, el, px, scale) for scene in scenes for slide in [pres.slides.add_slide(pres.slide_layouts[6])] for el in scene)
    props = pres.core_properties
    props.title, props.author, props.last_modified_by, props.revision = "Juscite 可编辑图", "Juscite", "Juscite", 1
    props.created = props.modified = datetime.datetime(1980, 1, 1)
    raw, result = io.BytesIO(), io.BytesIO()
    pres.save(raw)
    with zipfile.ZipFile(raw) as inc, zipfile.ZipFile(result, "w", compression=zipfile.ZIP_STORED) as out:
        for name in sorted(inc.namelist()):
            entry = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_STORED
            out.writestr(entry, inc.read(name))
    return {"ok": True, "contentBase64": base64.b64encode(result.getvalue()).decode("ascii"), "editableElements": count, "scale": scale, "source": "same_svg_master"}


if __name__ == "__main__":
    try:
        req = json.load(sys.stdin)
        print(json.dumps(export(req["svg"], req.get("pages"), req.get("header", 148), req.get("tiled", False)), ensure_ascii=False))
    except Exception:
        traceback.print_exc(file=sys.stderr)
        print(json.dumps({"ok": False, "code": "viz_editable_export_failed", "message": "可编辑文件生成失败，原有矢量图仍可保留。"}, ensure_ascii=False))
        sys.exit(1)
