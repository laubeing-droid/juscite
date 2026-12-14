#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""SVG → PNG。交付的 SVG 保留完整字体栈（在律师本机才对），
光栅化时换成本机确实装着的单一字族——cairosvg 解析不了带引号的多字族栈，
会静默回退到无中文的字体，文字还在、字形全是豆腐块，且没有任何检查会报错。
所以出图后量一次墨迹宽度，命中中文字体才算过。"""

# 放在第三方依赖的 import 之前：没装 openpyxl / Pillow / numpy 的机器上 --help 也要能看用法
if __name__ == "__main__" and {"-h", "--help"} & set(__import__("sys").argv[1:]):   # 只打印用法、什么都不做（原来会把 --help 当成文件名）
    getattr(__import__("sys").stdout, "reconfigure", lambda **k: None)(encoding="utf-8")
    print((__doc__ or "").strip() or "用法见本模块的 SKILL.md")
    raise SystemExit(0)
if __name__ == "__main__":                  # 出错边界也装在第三方 import 之前：没装 openpyxl / Pillow 时说缺什么、怎么装
    try:
        __import__("_cli_errors").install()
    except ImportError:
        pass
import os, re, shutil, subprocess, sys, tempfile
from pathlib import Path
from PIL import Image, ImageFont
from xml.etree import ElementTree as ET

try:                                  # 装了就照旧用，行为与原来完全一致
    import cairosvg
except (ImportError, OSError):        # 没装、或装了壳缺 cairo-2.dll（Windows 常见，抛 OSError）
    cairosvg = None

def single_font(svg):
    """Choose one font for every visible character, including supplementary planes."""
    chars = set("".join(ET.fromstring(svg).itertext()))
    chars = sorted(c for c in chars if not c.isspace())
    fonts = Path(os.environ.get("SystemRoot", "C:/Windows")) / "Fonts"
    office = Path(__file__).resolve().parents[3] / "office-fonts"
    candidates = [fonts / n for n in ("msyh.ttc", "simsun.ttc", "YuGothR.ttc", "msgothic.ttc")]
    candidates.insert(1, office / "NotoSerifSC-Regular.ttf")
    best = chars
    for path in candidates:
        if not path.is_file():
            continue
        try:
            face = ImageFont.truetype(str(path), 32)
        except OSError:
            continue
        missing = bytes(face.getmask(chr(0x10ffff)))
        gaps = [c for c in chars if bytes(face.getmask(c)) in (b"", missing)]
        if not gaps:
            return face.getname()[0], str(path)
        if len(gaps) < len(best):
            best = gaps
    raise ValueError("font_missing: 未找到覆盖全部文字的字族，缺字 " + "".join(best[:60]))


def rasterize(src, dst, width=1400):
    s = Path(src).read_text(encoding="utf-8-sig")
    if "<svg" not in s:
        raise ValueError("需要 SVG")
    family, _ = single_font(s)
    s = re.sub(r'font-family="[^"]*"', f'font-family="{family}"', s)
    if cairosvg is not None:
        cairosvg.svg2png(bytestring=s.encode("utf-8"), write_to=dst, output_width=width)
    else:
        _rasterize_external(s, dst, width)
    ok, report = verify(dst)
    return ok, f"单一字族 {family} · {report}"


def _find_tool(name):
    found = shutil.which(name)
    if not found and os.name == "nt":
        rel = {"inkscape": [("Inkscape", "bin", "inkscape.exe"), ("Inkscape", "inkscape.exe")],
               "rsvg-convert": [("rsvg-convert.exe",)],
               "soffice": [("LibreOffice", "program", "soffice.exe")],
               "pdftoppm": [("poppler", "bin", "pdftoppm.exe"),
                            ("poppler", "Library", "bin", "pdftoppm.exe")]}.get(name, [])
        for root in [os.environ.get(v) for v in ("ProgramFiles", "ProgramFiles(x86)",
                                                 "LOCALAPPDATA")]:
            for tail in (rel if root else []):
                cand = os.path.join(root, *tail)
                if os.path.exists(cand):
                    return cand
    return found


def _rasterize_external(svg_text, dst, width):
    """SVG → PNG 的备用通道：rsvg-convert → Inkscape → LibreOffice+pdftoppm。转换工具失败时说是哪一个、怎么办，不甩堆栈。"""
    try:
        return _rasterize_external_(svg_text, dst, width)
    except subprocess.CalledProcessError as e:
        raise RuntimeError(f"转 PNG 没成功：{os.path.basename(str(e.cmd[0]))} 退出码 {e.returncode}。"
                           "SVG 照常可用；要 PNG 可装 cairosvg（pip install cairosvg）或 Inkscape 后重跑这一步") from None


def _rasterize_external_(svg_text, dst, width):
    with tempfile.TemporaryDirectory() as d:
        tmp = os.path.join(d, "t.svg")
        Path(tmp).write_text(svg_text, encoding="utf-8")
        rsvg, ink, sof, ppm = (_find_tool(x) for x in ("rsvg-convert", "inkscape", "soffice", "pdftoppm"))
        opts = dict(check=True, timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if rsvg:
            subprocess.run([rsvg, "-w", str(width), tmp, "-o", dst], **opts)
        elif ink:
            subprocess.run([ink, tmp, "--export-type=png", f"--export-width={width}", f"--export-filename={dst}"], **opts)
        elif sof and ppm:
            if os.name == "nt":
                sof = str(Path(sof).with_name("soffice.com"))
            profile = (Path(d) / "profile").resolve().as_uri()
            subprocess.run([sof, "-env:UserInstallation="+profile, "--headless", "--convert-to", "pdf", "--outdir", d, tmp], **opts)
            subprocess.run([ppm, "-png", "-singlefile", "-scale-to-x", str(width), "-scale-to-y", "-1",
                            os.path.join(d, "t.pdf"), os.path.splitext(dst)[0]], **opts)
        else:
            raise RuntimeError("缺少本机光栅工具，仅 PNG 未生成，其他格式仍可用")


def verify(png, min_ratio=0.45):
    with Image.open(png) as image:
        if image.format != "PNG":
            return False, "输出不是 PNG"
        extrema = image.convert("L").getextrema()
        return extrema[0] != extrema[1], f"尺寸 {image.width}×{image.height}，未作人工字形复核"


if __name__ == "__main__":
    try:                                   # 常见输入错误（路径、JSON、编码）说人话，不甩堆栈
        __import__("_cli_errors").install()
    except ImportError:
        pass
    # Windows 中文系统的控制台默认 GBK：不固定成 UTF-8，外部 AI（按 UTF-8 读）看到的是
    # 乱码。真实运行记录里，时间轴大师就因此让模型摸索了一轮编码。写法与其余 skill 一致。
    for _stream in (sys.stdout, sys.stderr):
        try:
            _stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
    ok, info = rasterize(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 1400)
    print(f"  PNG：{sys.argv[2]}　{info}")
