"""#128: editable PPTX from the actual SVG master, using the bundled python-pptx."""
import base64
import copy
import datetime
import io
import json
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


def page_scenes(root, pages, header):
    if not pages:
        return [list(root)], float(root.get("height"))
    height = max(page["bottom"] - page["top"] for page in pages) + header
    scenes = []
    for page in pages:
        elements = []
        background = ET.Element("rect", {"x": "0", "y": "0", "width": root.get("width"), "height": str(height), "fill": "#FFFFFF"})
        elements.append(background)
        for element in root:
            tag = element.tag.rsplit("}", 1)[-1]
            if tag == "rect" and float(element.get("width", 0)) == float(root.get("width")) and float(element.get("height", 0)) == float(root.get("height")):
                continue
            for low, high, offset in [(0, header, 0), (page["top"], page["bottom"], header - page["top"])]:
                part = copy.deepcopy(element)
                if tag == "line":
                    x1, y1, x2, y2 = [float(element.get(key)) for key in ("x1", "y1", "x2", "y2")]
                    if y1 == y2:
                        if not low <= y1 < high:
                            continue
                    else:
                        start, end = sorted(((low - y1) / (y2 - y1), (high - y1) / (y2 - y1)))
                        start, end = max(0, start), min(1, end)
                        if end <= start:
                            continue
                        x1, y1, x2, y2 = x1 + (x2 - x1) * start, y1 + (y2 - y1) * start, x1 + (x2 - x1) * end, y1 + (y2 - y1) * end
                    for key, value in zip(("x1", "y1", "x2", "y2"), (x1, y1 + offset, x2, y2 + offset)):
                        part.set(key, str(value))
                else:
                    points = [tuple(map(float, point.split(","))) for point in element.get("points", "").split()]
                    y = min(point[1] for point in points) if points else float(element.get("cy", element.get("y", 0)))
                    if not low <= y < high:
                        continue
                    if points:
                        part.set("points", " ".join(f"{x},{y + offset}" for x, y in points))
                    else:
                        key = "cy" if tag == "circle" else "y"
                        part.set(key, str(float(element.get(key, 0)) + offset))
                elements.append(part)
        scenes.append(elements)
    return scenes, height


def export(svg, pages=None, header=148):
    root = ET.fromstring(svg)
    scenes, height = page_scenes(root, pages, header)
    width = float(root.get("width"))
    scale = min(1, 5376 / max(width, height))
    px = lambda value: round(float(value) * 9525 * scale)
    presentation = Presentation()
    presentation.slide_width, presentation.slide_height = px(width), px(height)
    count = 0
    for scene in scenes:
      slide = presentation.slides.add_slide(presentation.slide_layouts[6])
      for element in scene:
        tag = element.tag.rsplit("}", 1)[-1]
        get = lambda name, default=0: float(element.get(name, default))
        shape = None
        if tag == "rect":
            shape = slide.shapes.add_shape(MSO_AUTO_SHAPE_TYPE.ROUNDED_RECTANGLE if get("rx") else MSO_AUTO_SHAPE_TYPE.RECTANGLE,
                px(get("x")), px(get("y")), px(get("width")), px(get("height")))
        elif tag == "circle":
            radius = get("r")
            shape = slide.shapes.add_shape(MSO_AUTO_SHAPE_TYPE.OVAL, px(get("cx") - radius), px(get("cy") - radius), px(radius * 2), px(radius * 2))
        elif tag == "line":
            shape = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, px(get("x1")), px(get("y1")), px(get("x2")), px(get("y2")))
        elif tag == "polygon":
            points = [tuple(map(float, point.split(","))) for point in element.get("points").split()]
            builder = slide.shapes.build_freeform(points[0][0], points[0][1], scale=9525 * scale)
            builder.add_line_segments(points[1:], close=True)
            shape = builder.convert_to_shape()
        elif tag == "text":
            value = "".join(element.itertext())
            size = get("font-size", 14)
            measured = max(size, sum(size * (1 if ord(char) > 127 else .62) for char in value)) + 4
            anchor = element.get("text-anchor", "start")
            x = get("x") - (measured / 2 if anchor == "middle" else measured if anchor == "end" else 0)
            shape = slide.shapes.add_textbox(px(x), px(get("y") - size), px(measured), px(size * 1.5))
            frame = shape.text_frame
            frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
            frame.word_wrap = False
            paragraph = frame.paragraphs[0]
            paragraph.alignment = PP_ALIGN.CENTER if anchor == "middle" else PP_ALIGN.RIGHT if anchor == "end" else PP_ALIGN.LEFT
            run = paragraph.add_run()
            run.text = value
            run.font.name = "MiSans"
            run.font.size = Pt(size * .75 * scale)
            run.font.bold = int(element.get("font-weight", 400)) >= 600
            run.font.color.rgb = RGBColor.from_string(element.get("fill", "#27272A").lstrip("#"))
            count += 1
            continue
        else:
            raise ValueError("unsupported_svg_primitive:" + tag)
        if shape is not None:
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
            count += 1
    properties = presentation.core_properties
    properties.title = "Juscite 可编辑图"
    properties.author = "Juscite"
    properties.last_modified_by = "Juscite"
    properties.created = properties.modified = datetime.datetime(1980, 1, 1)
    properties.revision = 1
    raw = io.BytesIO()
    presentation.save(raw)
    result = io.BytesIO()
    with zipfile.ZipFile(raw) as incoming, zipfile.ZipFile(result, "w", compression=zipfile.ZIP_STORED) as outgoing:
        for name in sorted(incoming.namelist()):
            entry = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_STORED
            outgoing.writestr(entry, incoming.read(name))
    return {"ok": True, "contentBase64": base64.b64encode(result.getvalue()).decode("ascii"), "editableElements": count,
        "scale": scale, "source": "same_svg_master"}


if __name__ == "__main__":
    try:
        request = json.load(sys.stdin)
        print(json.dumps(export(request["svg"], request.get("pages"), request.get("header", 148)), ensure_ascii=False))
    except Exception:
        traceback.print_exc(file=sys.stderr)
        print(json.dumps({"ok": False, "code": "viz_editable_export_failed", "message": "可编辑文件生成失败，原有矢量图仍可保留。"}, ensure_ascii=False))
        sys.exit(1)
