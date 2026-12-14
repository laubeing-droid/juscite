#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Entry point: semantic-map.json -> final.svg (+ final.png).

    python render.py <semantic-map.json> [out_basename]

Picks the layout from the map:
    layout == "numbered_point_timeline"  -> render_points
    layout == "proportional_gantt"       -> render_spans
(falls back to heuristics if `layout` is absent).

SVG is the primary, editable deliverable. PNG is derived for preview/filing.
"""
import sys, os, re, shutil, subprocess, json
from common import C, load_map, validate_map, strip_unearned_emphasis, TITLE_FONT, TOKENS
import math
import render_points, render_spans, render_flow, render_relation, render_tree, render_dated, render_compare
import render_points_tall
import export_drawio
import export_pptx
import export_vsdx


def _best_installed_song():
    """LibreOffice does NOT walk the CSS font-family list for CJK: if the first
    family is missing it substitutes its own SANS default (WenQuanYi), ignoring
    the Song faces listed later. So for the PNG we find the best Song ACTUALLY
    installed on this machine and put it first. Priority prefers real 方正小标宋
    when present (so a lawyer's own machine renders the true face), then 思源宋/
    Noto Serif, then 华文中宋."""
    try:
        out = subprocess.run(["fc-list"], capture_output=True, text=True,
                             encoding="utf-8", errors="replace").stdout   # fc-list 输出 UTF-8
    except Exception:
        return None
    for fam in ("方正小标宋", "FZXiaoBiaoSong", "思源宋体", "Source Han Serif SC",
                "Noto Serif CJK SC", "华文中宋", "STZhongsong", "Songti SC", "SimSun"):
        if fam in out:
            return fam
    return None


def _png_safe_svg(svg_path):
    """Write a soffice-only copy of the SVG whose title font-family leads with an
    installed Song (see _best_installed_song). The on-disk master SVG is left
    untouched — it keeps 方正小标宋 first for viewers that DO walk the list."""
    song = _best_installed_song()
    src = open(svg_path, encoding="utf-8-sig").read()
    marker = f'font-family="{TITLE_FONT}"'
    if not song or marker not in src:
        return svg_path, None
    new_font = f"'{song}',serif"
    fixed = src.replace(marker, f'font-family="{new_font}"')
    # LibreOffice outlines *stroked* CJK <text> using its sans default (WenQuanYi)
    # instead of the requested Song, so the PNG title came out looking like 黑体.
    # The on-disk master SVG keeps the hairline stroke (renders fine on rsvg /
    # browsers); for the soffice-only copy we drop stroke on the TITLE text alone
    # and rely on the real Bold face (font-weight:700 -> Noto Serif CJK Bold).
    def _strip_title_stroke(m):
        tag = m.group(0)
        tag = re.sub(r'\s+stroke="[^"]*"', '', tag)
        tag = re.sub(r'\s+stroke-width="[^"]*"', '', tag)
        return tag
    fixed = re.sub(r'<text\b[^>]*font-family="' + re.escape(new_font) + r'"[^>]*>',
                   _strip_title_stroke, fixed)
    tmp = os.path.splitext(svg_path)[0] + "__png.svg"
    open(tmp, "w", encoding="utf-8").write(fixed)
    return tmp, tmp



def choose(m):
    layout = m.get("layout", "")
    if layout == "numbered_point_timeline":
        # 事件多到横向排不下时自动改用纵向：横向的列距是定值，画布宽度随事件数线性增长，
        # 高度又按固定比例从宽度反推，内容占比一路掉到 7%（28 件实测 6770x4668）。
        # 判据由代码算，不问使用者；现有示例最多 7 件，不受影响。
        if render_points_tall.should_go_tall(m):
            return render_points_tall
        return render_points
    if layout == "dated_point_timeline":
        return render_dated
    if layout == "proportional_gantt":
        return render_spans
    if layout == "graphviz_flow":
        return render_flow
    if layout == "graphviz_relation":
        return render_relation
    if layout == "relation_tree":
        return render_tree
    if layout == "comparison_table":
        return render_compare
    # heuristic fallback
    if m.get("nodes") and m.get("edges"):
        return render_flow
    return render_spans if m.get("spans") else render_points


def _svg_px_size(svg_path):
    """The master's own pixel canvas, so the raster can be pinned to an exact
    integer multiple of it."""
    try:
        head = open(svg_path, encoding="utf-8-sig").read(600)
    except OSError:
        return None
    m = re.search(r'<svg[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"', head)
    return (float(m.group(1)), float(m.group(2))) if m else None


_TOOL_CACHE = {}


def _find_tool(name):
    """在 PATH 上找，找不到就查 Windows 的常见安装位置。

    真实运行里撞上的：用户机器上装了 Inkscape 1.4.4，技能却报「找不到 SVG 转 PNG 的
    工具」，只能自己在外面手动转图。Windows 装 Inkscape 与 LibreOffice 默认都不写 PATH，
    而 shutil.which 只看 PATH。"""
    if name in _TOOL_CACHE:
        return _TOOL_CACHE[name]
    found = shutil.which(name)
    if not found and os.name == "nt":
        roots = [os.environ.get(v) for v in ("ProgramFiles", "ProgramFiles(x86)",
                                             "LOCALAPPDATA")]
        # 路径按「目录片段」写，用 os.path.join 拼。原来是硬拼反斜杠的字符串，
        # 只有真 Windows 上才成立，在别处既测不了也容易写错。
        rel = {"inkscape": [("Inkscape", "bin", "inkscape.exe"), ("Inkscape", "inkscape.exe")],
               "soffice": [("LibreOffice", "program", "soffice.exe"),
                           ("LibreOffice 7", "program", "soffice.exe")],
               "pdftoppm": [("poppler", "bin", "pdftoppm.exe"),
                            ("poppler", "Library", "bin", "pdftoppm.exe")],
               "rsvg-convert": [("rsvg-convert.exe",)],
               "resvg": [("resvg.exe",)]}.get(name, [])
        # 逐个拼出来看在不在
        for root in [r for r in roots if r]:
            for tail in rel:
                cand = os.path.join(root, *tail)
                if os.path.exists(cand):
                    found = cand
                    break
            if found:
                break
    _TOOL_CACHE[name] = found
    return found


def svg_to_png(svg_path, png_path, dpi=192):
    """Render SVG -> PNG with whatever is installed. Prefer a real SVG
    rasterizer; fall back to soffice -> PDF -> pdftoppm (works everywhere
    LibreOffice is present, which is the common minimal environment)."""
    def has(x):
        return _find_tool(x) is not None

    wh = _svg_px_size(svg_path)
    scale = max(1, int(round(dpi / 96.0)))
    if has("rsvg-convert"):
        cmd = [_find_tool("rsvg-convert"), "-d", str(dpi), "-p", str(dpi)]
        if wh:                      # exact integer scale — see the note below
            cmd += ["-w", str(int(wh[0] * scale)), "-h", str(int(wh[1] * scale))]
        subprocess.run(cmd + [svg_path, "-o", png_path], check=True)
        return "rsvg-convert"
    if has("resvg"):
        subprocess.run([_find_tool("resvg"), "--dpi", str(dpi), svg_path, png_path], check=True)
        return "resvg"
    if has("inkscape"):
        subprocess.run([_find_tool("inkscape"), svg_path, "--export-type=png",
                        f"--export-dpi={dpi}", f"--export-filename={png_path}"], check=True)
        return "inkscape"
    # LibreOffice SVG -> PDF -> pdftoppm. Preferred over cairosvg for THIS skill
    # because our text is all-CJK: soffice+Noto renders Chinese reliably, whereas
    # cairosvg's Cairo font API does not do fontconfig fallback and can emit □
    # tofu boxes for CJK. So soffice is tried first; cairosvg is the last resort.
    if has("soffice") and has("pdftoppm"):
        outdir = os.path.dirname(os.path.abspath(png_path)) or "."
        src_svg, tmp = _png_safe_svg(svg_path)   # title Song-first so soffice picks a Song, not its sans default
        from tempfile import TemporaryDirectory
        from pathlib import Path
        office = Path(_find_tool("soffice"))
        if os.name == "nt":
            office = office.with_name("soffice.com")
        with TemporaryDirectory() as profile:
            subprocess.run([str(office), "-env:UserInstallation=" + Path(profile).resolve().as_uri(),
                            "--headless", "--convert-to", "pdf", "--outdir", outdir, src_svg],
                           check=True, timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        pdf = os.path.splitext(src_svg)[0] + ".pdf"
        pdf = os.path.join(outdir, os.path.basename(pdf))
        prefix = os.path.splitext(png_path)[0]
        # Pin the output to an EXACT integer multiple of the SVG's own pixel size.
        # Left to `-r dpi`, the scale comes out at 2.0012 rather than 2 — soffice
        # rounds the PDF page by a few thousandths of a point — and that drift is
        # enough that a long bar's two horizontal edges land on different
        # sub-pixel phases and print at different weights (a visibly heavier rule
        # under the timeline band than over it). An exact scale puts every integer
        # coordinate on a pixel boundary and both edges come out equal.
        cmd = [_find_tool("pdftoppm"), "-png", "-r", str(dpi)]
        wh = _svg_px_size(svg_path)
        if wh:
            scale = max(1, int(round(dpi / 96.0)))
            cmd += ["-scale-to-x", str(int(wh[0] * scale)),
                    "-scale-to-y", str(int(wh[1] * scale))]
        subprocess.run(cmd + [pdf, prefix], check=True)
        produced = prefix + "-1.png"
        if os.path.exists(produced):
            os.replace(produced, png_path)
        # Clean up after the detour. The PNG is made by going through a PDF, and
        # that PDF was being left in the OUTPUT folder beside the deliverables —
        # so the lawyer received a stray file they never asked for, in a folder
        # they may forward as-is. It is also the one artefact here that is not
        # reproducible (LibreOffice stamps it with the creation time), which
        # would leave a permanent false positive in any byte-level comparison.
        for leftover in (tmp, pdf):
            if leftover and os.path.exists(leftover):
                try:
                    os.remove(leftover)
                except OSError:
                    pass
        return "soffice+pdftoppm"
    try:
        import cairosvg
    except (ImportError, OSError) as error:
        raise RuntimeError("缺少本地光栅工具，SVG 仍可用") from error
    cairosvg.svg2png(url=svg_path, write_to=png_path, dpi=dpi)
    return "cairosvg"


def surface(svg, style):
    # Replace presentation attributes exclusively. Never change text, path or size.
    if style == "qichuan":
        return svg
    if style == "guizang":
        svg = re.sub(r'font-family="[^"]*"', 'font-family="Microsoft YaHei, sans-serif"', svg)
    def color(match):
        tag, value = match.groups()
        rgb = bytes.fromhex(value)
        dark = sum(rgb) < 450
        if style == "baimiao":
            new = "#111111" if dark or tag == "stroke" else "#FFFFFF"
        else:
            new = "#002FA7" if value.lower() == C["red"].lstrip("#").lower() else (
                "#333333" if dark else "#BDBDBD" if tag == "stroke" else "#FAFAF8" if min(rgb)>240 else "#E7EBF2")
        return f'{tag}="{new}"'
    svg = re.sub(r'(fill|stroke)="#([0-9a-fA-F]{6})"', color, svg)
    # Middle levels originally used fill alone. Preserve their visible boundary.
    if style == "baimiao":
        svg = re.sub(r'<rect\b(?=[^>]*\bx=)(?![^>]*\bstroke=)', '<rect stroke="#111111"', svg)
    return svg


def to_monochrome(svg):
    return surface(svg, "baimiao")


def to_guizang(svg, layout=None):
    return surface(svg, "guizang")


def fit_title(svg):
    """Wrap a doc title that is wider than the canvas.

    Every renderer draws the title as one centred line. A long Chinese title on a
    narrow figure (a comparison table, a short timeline) therefore runs off both
    edges and gets clipped. Rather than shrink the type — which breaks the visual
    standard — split it into balanced lines, push the rest of the drawing down by
    the extra height, and grow the canvas to match. Verbatim: only line breaks are
    inserted, never an edited or dropped character."""
    tm = re.search(r'<text [^>]*stroke-width="0\.3"[^>]*>[^<]*</text>', svg)
    if not tm:
        return svg
    tag = tm.group(0)
    txt = re.search(r'>([^<]*)</text>', tag).group(1)
    fsm = re.search(r'font-size="([\d.]+)"', tag)
    wm = re.search(r'<svg[^>]*width="(\d+)"[^>]*height="(\d+)"', svg)
    if not (fsm and wm and txt.strip()):
        return svg
    fs, W, H = float(fsm.group(1)), int(wm.group(1)), int(wm.group(2))
    room = W - 80                                        # keep a margin either side
    cw = lambda s: sum(fs if ord(c) > 0x2E80 else fs * 0.55 for c in s)
    if cw(txt) <= room:
        return svg
    n = math.ceil(cw(txt) / room)                        # balanced lines
    per = math.ceil(len(txt) / n)
    lines, i = [], 0
    while i < len(txt):
        lines.append(txt[i:i + per]); i += per
    ym = re.search(r'\by="([\d.]+)"', tag)
    y0 = float(ym.group(1)) if ym else 44.0
    lh = fs * 1.32
    extra = int(lh * (len(lines) - 1))
    xm = re.search(r'\bx="([-\d.]+)"', tag)
    tx = xm.group(1) if xm else str(W // 2)
    body = "".join(f'<tspan x="{tx}" dy="{0 if k == 0 else lh:.1f}">{ln}</tspan>'
                   for k, ln in enumerate(lines))
    newtag = re.sub(r'>([^<]*)</text>', ">" + body + "</text>", tag)
    svg = svg.replace(tag, newtag, 1)
    # push the drawing down and grow the canvas by the added title height
    svg = svg.replace(f'height="{H}"', f'height="{H + extra}"')
    svg = re.sub(r'(viewBox="0 0 \d+ )' + str(H) + r'"', r'\g<1>' + str(H + extra) + '"', svg)
    head_end = svg.index(newtag) + len(newtag)
    svg = (svg[:head_end] + f'<g transform="translate(0,{extra})">' +
           svg[head_end:].replace("</svg>", "</g></svg>", 1))
    return svg


_GUIZANG_MODES = {"歸藏风", "归藏风", "guizang", "swiss", "ikb"}
# Back-compat only. v1.0.1 shipped the blogger's name mis-spelled (葬 for 藏) and
# used 流 where the mode is now 风. Maps written against v1.0.1 must keep working,
# so these values are still ACCEPTED — but they are never printed, documented or
# emitted anywhere. Do not add to them; do not surface them to users.
_GUIZANG_LEGACY = {"歸葬流", "归葬流", "歸藏流", "归藏流"}
_MONO_MODES = {"白描", "baimiao", "bai-miao", "mono", "monochrome", "print", "court"}


def _wants_mono(m, argv_mode):
    return bool(argv_mode) or str(m.get("visual_mode", "")).strip().lower() in _MONO_MODES \
        or m.get("visual_mode") == "白描"


ALL_FORMATS = ("svg", "png", "drawio", "pptx", "vsdx")


def _draft_base(base, m):
    """Mark an UNCONFIRMED figure in its own filename.

    The checkpoint used to print `>> CHECKPOINT REQUIRED` and then hand over a
    file named exactly like a final one. The failure that guards against is a
    specific and expensive one: a draft read of a judgment being filed as if it
    were settled. A printed warning scrolls away; a filename travels with the
    file, into the folder, the email and the bundle.

    Nothing is blocked — the figure renders either way. It is simply called what
    it is until `checkpoint.confirmed` says otherwise.
    """
    if (m.get("checkpoint") or {}).get("confirmed") is True:
        return base, False
    return base + "-draft", True


def main(mapfile, base="final", strict=False, mono=False, theme=None,
         pptx_fonts="safe", formats=ALL_FORMATS):
    try:
        m = load_map(mapfile)
    except RuntimeError as e:
        print(f"Error: {e}")
        return 1
    # 输出目录不存在时自己建。真实运行记录里，使用者给的输出路径带一层目录，
    # 这里报的是 FileNotFoundError，看起来像地图有问题，实际只是目录没建。
    _dir = os.path.dirname(os.path.abspath(base))
    if _dir and not os.path.isdir(_dir):
        os.makedirs(_dir, exist_ok=True)
    # Red is opt-in, and that is enforced HERE rather than requested of the model:
    # an emphasis the map does not attribute to the user is removed before anything
    # is drawn, so no downstream format can carry it either.
    for note in strip_unearned_emphasis(m):
        print(note)
    base, is_draft = _draft_base(base, m)
    if is_draft:
        print("checkpoint: not confirmed — writing *-draft.* so an unconfirmed read "
              "cannot be filed as a final. Set checkpoint.confirmed=true after the user "
              "confirms the structure.")
    mod = choose(m)
    svg_path = base + ".svg"
    vm = str(m.get("visual_mode", "")).strip().lower()
    is_guizang = (theme == "guizang" or m.get("visual_mode") in ("歸藏风", "归藏风")
                  or vm in _GUIZANG_MODES or m.get("visual_mode") in _GUIZANG_LEGACY)
    mod._THEME = None
    try:
        validate_map(m)
        svg, w, h = mod.render(m)
    except RuntimeError as e:
        print(f"Error: {e}")
        return 1
    except Exception as e:
        print(f"Error: {type(e).__name__}: {e}")
        return 1
    if mod is render_points_tall:
        print(f"版式：{len(m.get('events') or [])} 个事件，横向排不下（内容只占画布高度一成上下），"
              f"已自动改用纵向时间轴。这是代码算出来的，不需要你选。")
    svg = fit_title(svg)          # long titles wrap before any theme is applied
    if is_guizang:
        svg = to_guizang(svg, m.get("layout"))
        print("mode: 歸藏风 (Guizang Swiss / IKB — online / lecture)")
    elif _wants_mono(m, mono):
        svg = to_monochrome(svg)
        print("mode: 白描 (monochrome print / court)")
    open(svg_path, "w", encoding="utf-8").write(svg)
    print(f"SVG: {svg_path}  {w}x{h}")
    png_path = base + ".png"
    if "png" in formats:                 # 选了才出：PNG 最常出不来，没选就不去碰它
        try:
            engine = svg_to_png(svg_path, png_path)
            print(f"PNG: {png_path}  (via {engine})")
        except Exception as e:
            print(f"PNG skipped: {e}")
    # editable draw.io export (additive; NEVER breaks the SVG/PNG deliverable).
    # Node+edge layouts also get an editable .drawio and a .drawio.svg (a valid
    # SVG that additionally opens editable in draw.io). Guarded end-to-end so any
    # failure here is a skipped extra, not a broken render.
    if "drawio" in formats and m.get("layout") in export_drawio.SUPPORTED_LAYOUTS:
        try:
            mxfile, _, _ = export_drawio.build_model(m)
            _dmode = "guizang" if is_guizang else ("baimiao" if _wants_mono(m, mono) else None)
            mxfile = export_drawio.theme_drawio(mxfile, _dmode, None)
            drawio_path = base + ".drawio"
            open(drawio_path, "w", encoding="utf-8").write(mxfile)
            print(f"drawio: {drawio_path}  (editable)")
            dsvg_path = base + ".drawio.svg"
            open(dsvg_path, "w", encoding="utf-8").write(
                export_drawio.embed_in_svg(svg, mxfile))
            print(f"drawio: {dsvg_path}  (SVG + embedded editable model)")
        except Exception as e:
            print(f"drawio skipped: {e}")

    # editable .pptx — transcribed from the master SVG, so the deck IS the
    # delivered figure (same geometry, same mode). Every box, colour, word and
    # connector is a native PowerPoint object the lawyer can keep editing.
    try:
        if "pptx" not in formats:
            raise RuntimeError("skipped by --formats")
        pptx_path, n_obj = export_pptx.export(svg_path, base + ".pptx", fonts=pptx_fonts)
        print(f"pptx:   {pptx_path}  ({n_obj} editable objects, fonts: {pptx_fonts})")
    except Exception as e:
        print(f"pptx skipped: {e}")

    # editable .vsdx — the one format on ProcessOn's import list that carries
    # PLACED SHAPES. Its other nine (xmind / mmap / km / mm / opml / md / txt /
    # csv, plus its own private .pos) are outline and mind-map formats: pushing a
    # litigation figure through one would flatten dates, routes and arrow
    # direction into a tree and lose the argument. Opens in Visio / WPS / Edraw too.
    try:
        if "vsdx" not in formats:
            raise RuntimeError("skipped by --formats")
        vsdx_path, n_sh = export_vsdx.export(svg_path, base + ".vsdx")
        print(f"vsdx:   {vsdx_path}  ({n_sh} editable shapes — ProcessOn / Visio / WPS)")
    except Exception as e:
        print(f"vsdx skipped: {e}")

    # semantic audit
    try:
        import audit
        audit.report(m)
    except Exception as e:
        print(f"(audit unavailable: {e})")
    # final-SVG visual lint (read-only)
    try:
        import lint
        warns = lint.lint_svg(svg, w, h)
        if warns:
            print(f"lint: {len(warns)} warning(s)")
            for wn in warns:
                print("  - " + wn)
            if strict:
                return 2
        else:
            print("lint: clean")
    except Exception as e:
        print(f"(lint unavailable: {e})")
    _print_checklist(m, base, svg_path)
    return 0


def _print_checklist(m, base, svg_path):
    """文字核对清单：图上的结论用文字给出，模型不必再去转图、看图核对。

    起因是真实运行记录（时间轴那边）：PNG 出不来时，模型反复转格式、做预览网页，
    白花了五分多钟。这里只打印已经算好的事实，不新增判据。"""
    import os as _os
    lay = m.get("layout", "")
    n = next((len(m[k]) for k in ("events", "spans", "nodes", "rows") if m.get(k)), 0)
    cp = m.get("checkpoint") or {}
    def _emph(x):
        return [e.get("id") or e.get("title") or e.get("label_text")
                for e in x if isinstance(e, dict) and e.get("emphasis")]
    marks = sum((_emph(m.get(k) or []) for k in ("events", "spans", "points", "nodes")), [])
    # 连线上的深红也要算：真实运行记录里图上明明有一条红边，清单却印「全图不标」，
    # 与上方审计摘要 emphasized(red): 1 自相矛盾。
    marks += [f"{e.get('from')}→{e.get('to')}" for e in (m.get("edges") or [])
              if isinstance(e, dict) and e.get("emphasis")]
    print("核对清单（核对以此为准，不必查看图片）：")
    print(f"  版式 {lay}｜元素 {n} 个｜深红 "
          f"{('、'.join(str(x) for x in marks) if marks else '全图不标')}"
          f"（来源 {cp.get('emphasis_source', '未记录')}）")
    d = _os.path.dirname(_os.path.abspath(svg_path)) or "."
    stem = _os.path.basename(base)
    for f in sorted(x for x in _os.listdir(d) if x.startswith(stem)):
        print(f"  产物 {f}")


def _cli(argv):
    """Subcommands: `validate <map>`, `lint <svg>`, or the default render."""
    if argv and argv[0] == "validate":
        try:
            validate_map(load_map(argv[1]))
            print(f"validate: OK — {argv[1]}")
            return 0
        except Exception as e:
            print(f"validate: {e}")
            return 1
    if argv and argv[0] in ("lint", "check"):
        import lint
        return lint.main(argv[1])
    strict = "--strict" in argv
    mono = any(a in ("--baimiao", "--mono", "--print", "--court", "--白描") for a in argv)
    _GZ_FLAGS = ("--guizang", "--swiss", "--ikb", "--歸藏风", "--归藏风",
                 "--歸葬流", "--归葬流")   # last two: deprecated v1.0.1 spelling
    theme = "guizang" if any(a in _GZ_FLAGS for a in argv) else None
    pptx_fonts = "safe" if "--pptx-fonts=safe" in argv else "master"
    # 命令行默认：先看确认清单第④问的答案（记在地图的 checkpoint.formats 里），
    # 没答就只出 SVG + PPTX。原来一律五种全出，而 PNG 在典型的 Windows 机器上
    # 出不来（真实运行里五个 skill 无一幸免），模型只好现场去装工具；律师多数时候
    # 也只要 SVG 与 PPTX。要全套就 --formats=all。（Python API 的 main() 默认仍是全套，
    # 图库与时间轴大师依赖它。）
    fmt_arg = next((a for a in argv if a.startswith("--formats=")), None)
    try:
        import checkpoint as _cp
        _mp = json.load(open(argv[0], encoding="utf-8-sig")) if argv else {}
        formats = _cp.parse_formats(",".join((_mp.get("checkpoint") or {}).get("formats") or []))
    except Exception:
        formats = ("svg", "pptx")
    if fmt_arg and fmt_arg.split("=", 1)[1].strip().lower() in ("all", "全部"):
        formats, fmt_arg_all = ALL_FORMATS, fmt_arg
    elif fmt_arg:
        formats = tuple(x.strip().lower() for x in fmt_arg.split("=", 1)[1].split(",") if x.strip())
        unknown = [f for f in formats if f not in ALL_FORMATS]
        if unknown:
            print(f"unknown format(s) {unknown}; known: {list(ALL_FORMATS)}")
            return 1
        if "svg" not in formats:
            formats = ("svg",) + formats      # every other format is derived from it
    drop = (("--strict", "--baimiao", "--mono", "--print", "--court", "--白描",
             "--pptx-fonts=master", "--pptx-fonts=safe") + _GZ_FLAGS
            + ((fmt_arg,) if fmt_arg else ()))
    argv = [a for a in argv if a not in drop]
    return main(argv[0], argv[1] if len(argv) > 1 else "final", strict=strict, mono=mono,
                theme=theme, pptx_fonts=pptx_fonts, formats=formats)



def _quiet_broken_pipe():
    """`… | head` closes the pipe early; without this the script ends on a
    traceback, which looks like a crash to anyone reading the terminal."""
    import signal
    try:
        signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    except (AttributeError, ValueError):
        pass

if __name__ == "__main__":
    if {"-h", "--help"} & set(__import__("sys").argv[1:]):   # 只打印用法、什么都不做（原来会把 --help 当成文件名）
        getattr(__import__("sys").stdout, "reconfigure", lambda **k: None)(encoding="utf-8")
        print((__doc__ or "").strip() or "用法见本模块的 SKILL.md")
        raise SystemExit(0)
    try:                                   # 常见输入错误（路径、JSON、编码）说人话，不甩堆栈
        __import__("_cli_errors").install()
    except ImportError:
        pass
    # Windows 中文系统的控制台默认 GBK：不固定成 UTF-8，外部 AI（按 UTF-8 读）看到的是乱码，
    # 自检里的「↳」这类字符还会直接让程序崩溃。写法与关系图大师 make.py 一致。
    for _stream in (sys.stdout, sys.stderr):
        try:
            _stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
    _quiet_broken_pipe()
    sys.exit(_cli(sys.argv[1:]) or 0)
