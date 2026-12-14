"""Local workbench. Only the separate answers record carries a review decision."""
import json
from pathlib import Path
import sys
from xml.etree import ElementTree as ET

import checkpoint
import render
from common import validate_map

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "viz-trial-confrontation-master/scripts"))


def questions(m):
    name, why = checkpoint.LAYOUT_WHY[m["layout"]]
    _, options = checkpoint._siblings(m["layout"], m)
    return dict(structure=dict(name=name, why=why, options=options,
                               gaps=m.get("provenance", {}).get("uncertainties", [])),
                style=checkpoint.MODES, emphasis=checkpoint.candidates(m),
                formats=checkpoint.FORMAT_MENU, defaults=checkpoint.DEFAULT_FORMATS)


def process(data):
    m = data["map"]
    m.pop("checkpoint", None)
    m.pop("visual_mode", None)
    for key in ("nodes", "events", "spans", "points", "edges", "columns", "rows"):
        for entry in m.get(key, []):
            for meta in ("src_sids", "factualState", "source", "emphasis"):
                entry.pop(meta, None)
    if m.get("nodes"):
        m.setdefault("edges", [])
    validate_map(m)
    q = questions(m)
    if m["layout"] == "relation_tree":
        render.render_tree._assert_tree(m)
    if data["action"] == "check":
        return dict(questions=q)
    answer = data["answers"]
    selected = answer.get("emphasis")
    if selected and selected != "none":
        row = q["emphasis"][int(selected)-1]
        if not row["id"]:
            raise ValueError("强调项需要唯一编号")
        target = next(entry for entry in m[row["host"]] if entry.get("id") == row["id"])
        target["emphasis"] = True
    confirmed = bool(answer.get("structure") and answer.get("style") and selected and answer.get("formats"))
    m["checkpoint"] = dict(confirmed=confirmed, emphasis_source="user" if selected else "")
    base, draft = render._draft_base("redraw", m)
    style = answer.get("style") or "qichuan"
    name = base + ".svg"
    if data["action"] == "retry":
        svg = Path("master.svg").read_text(encoding="utf8")
    else:
        mod = render.choose(m)
        raw, _, _ = mod.render(m)
        svg = render.surface(render.fit_title(raw), style)
    ET.fromstring(svg)
    Path(name).write_text(svg, encoding="utf8")
    result = dict(questions=q, draft=draft, master=name, style=style, formats=[],
                  emphasis=q["emphasis"][int(selected)-1] if selected and selected != "none" else None,
                  emphasis_source="user" if selected and selected != "none" else "none")
    for fmt in data["formats"]:
        if fmt not in render.ALL_FORMATS:
            raise ValueError("未知格式")
        path = base + "." + fmt
        row = dict(format=fmt, file=path, status="done")
        try:
            if fmt == "png":
                from rasterize import single_font
                family, font = single_font(svg)
                row.update(status="pending", family=family, font=Path(font).name)
            elif fmt == "pptx":
                render.export_pptx.export(name, path)
            elif fmt == "vsdx":
                render.export_vsdx.export(name, path)
            elif fmt == "drawio":
                xml, _, _ = render.export_drawio.build_model(m)
                xml = render.export_drawio.theme_drawio(xml, None if style == "qichuan" else style, None)
                Path(path).write_text(xml, encoding="utf8")
                row["layout_reflowed"] = True
            if fmt != "png" and not Path(path).stat().st_size:
                raise ValueError("导出文件为空")
        except Exception as exc:
            row.update(status="failed", error=f"{type(exc).__name__}: {exc}")
        result["formats"].append(row)
    return result


if __name__ == "__main__":
    try:
        result = process(json.loads(Path("input.json").read_text(encoding="utf8")))
        Path("result.json").write_text(json.dumps(result, ensure_ascii=False), encoding="utf8")
    except Exception as exc:
        print(f"{type(exc).__name__}: {exc}", file=sys.stderr)
        raise SystemExit(1)
