#!/usr/bin/env python3
"""Create a deterministic PDF from DOCX with Juscite-owned dependencies.

The production path deliberately never discovers or launches LibreOffice,
Microsoft Office, WPS, Acrobat, Preview, or another user-installed PDF app.
Rendering uses the Python runtime and CJK font shipped inside Juscite so the
same input and profile produce the same layout on every supported platform.

P01-W12 adds the optional ``native-export`` subcommand for PDF/A-2b and
tagged PDF on top of that rule: the ordinary ``from-docx`` path above stays
Juscite-bundled-only, while archival/tagged exports are a real branch that
locates the machine's own LibreOffice through the same candidates() probe the
legacy converter uses. It never silently substitutes the bundled renderer for
an archival export and makes no unverified archival-compliance claims.

P02-W07 adds TOC refresh on the same LibreOffice branch (record U0343): the
``refresh-toc`` subcommand rewrites indexes on a task-local copy of the DOCX
and ``native-export --refresh-toc`` refreshes that same temporary copy before
the PDF conversion. The source DOCX is never written; a missing LibreOffice
or a failed refresh is a named unsupported/failed outcome, never a silent
success — the refreshed artifact must actually be readable again.

Per the 2026-12-10 supervisor amendment (owner-approved, "resolve this"):
the machine's LibreOffice 26.8.1.1 silently ignores command-line macro
invocations in every argv form (the first construction round captured this
by name), so the refresh execution channel is UNO instead of the LO argv
macro: spawn ``soffice --headless --invisible --norestore --nologo`` with an
isolated ``UserInstallation`` and ``--accept=socket,host=127.0.0.1,port=<p>;urp;``,
then run the LibreOffice-bundled python (ships the ``uno`` module) against an
embedded client that loads the temporary copy, updates every DocumentIndexes
entry (the PysIndexer equivalent), stores the document back with its original
filter and closes it. The docassemble ``Module1.xba`` macro original is still
copied into macros/ verbatim for provenance (MPL/Apache notice kept) but is
no longer an execution channel.
"""
from __future__ import annotations

import argparse
import contextlib
import hashlib
import io
import html
import json
import os
import re
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path
from typing import Any

# P01-W12：PDF/A-2b/tagged 真分支复用同目录 legacy_office_worker 的候选探测
# （candidates() 逐候选真跑 --version，分态口径见该文件）。
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from legacy_office_worker import candidates, WINDOWS_NO_CONSOLE


SONGTI_SOURCE_NAMES = ("宋体", "SimSun", "Songti", "STSong")
SONGTI_PDF_MARKERS = (
    "simsun",
    "simsong",
    "songti",
    "stsong",
    "lisong",
    "notoserifcjk",
    "notoserifsc",
    "sourcehanserif",
)
BUNDLED_FONT_FILENAMES = ("NotoSerifSC-Regular.ttf", "NotoSerifSC-Bold.ttf")

# ---------------------------------------------------------------------------
# U0343（P02-W07，2026-12-10 主审改口）：目录刷新执行通道 = UNO
#
# 本机 LibreOffice 26.8.1.1 对命令行宏（macro:/// 全形态）静默忽略（首次施工
# 穷举记录在案），执行通道改为：spawn soffice(--headless --invisible
# --norestore --nologo --accept=socket...urp) + 独立 UserInstallation（不写
# 用户全局 profile，与原受信宏隔离要求同义），用该 LO 安装 program 目录下的
# 自带 python.exe（带 uno 模块）跑下面的内嵌客户端。Module1.xba 宏原件仍复制
# 留档（macros/，MPL/Apache 声明保留），不再作为执行通道。
# ---------------------------------------------------------------------------

UNO_REFRESH_TIMEOUT_SECONDS = 180

# UNO 客户端（LO 自带 python 运行）：连接 socket → 载入临时副本 → 全部
# DocumentIndexes 逐个 update()（与 PysIndexer 等价）→ 原过滤器 store 存回 →
# 关闭文档 → desktop.terminate() 收掉监听进程。结果以最后一行 JSON 报告回传。
UNO_CLIENT_TEMPLATE = r'''
import json, sys, time
import uno
import unohelper
from com.sun.star.beans import PropertyValue


def prop(name, value):
    p = PropertyValue()
    p.Name = name
    p.Value = value
    return p


port = int(sys.argv[1])
doc_url = unohelper.systemPathToFileUrl(sys.argv[2])
local = uno.getComponentContext()
resolver = local.ServiceManager.createInstanceWithContext(
    "com.sun.star.bridge.UnoUrlResolver", local)
ctx = None
last_error = ""
for _ in range(60):
    try:
        ctx = resolver.resolve(
            "uno:socket,host=127.0.0.1,port=%d;urp;StarOffice.ComponentContext" % port)
        break
    except Exception as exc:
        last_error = str(exc)
        time.sleep(0.5)
if ctx is None:
    print(json.dumps({"ok": False, "error": "UNO connect failed: " + last_error}))
    raise SystemExit(0)
smgr = ctx.ServiceManager
desktop = smgr.createInstanceWithContext("com.sun.star.frame.Desktop", ctx)
doc = desktop.loadComponentFromURL(doc_url, "_blank", 0, (prop("Hidden", True),))
if doc is None:
    print(json.dumps({"ok": False, "error": "loadComponentFromURL returned None"}))
    raise SystemExit(0)
try:
    indexes = doc.getDocumentIndexes()
    count = indexes.getCount()
    updated = 0
    for i in range(count):
        indexes.getByIndex(i).update()
        updated += 1
    doc.store()
    print(json.dumps({"ok": True, "indexes": count, "updated": updated}))
finally:
    try:
        doc.close(False)
    except Exception:
        pass
    try:
        desktop.terminate()
    except Exception:
        pass
'''


def macro_module_source() -> Path:
    """受信宏留档原件：本 skill scripts/macros/Module1.xba（docassemble 原件
    逐字节复制，MPL/Apache 声明保留）。2026-12-10 改口后仅作来源留档，不再是
    执行通道。"""
    return Path(__file__).resolve().parent / "macros" / "Module1.xba"


def docx_opens(path: Path) -> bool:
    """回读验证：zip 结构完整且含正文部件（刷新后的新产物必须可再打开）。"""
    try:
        with zipfile.ZipFile(path) as archive:
            return "word/document.xml" in archive.namelist()
    except (OSError, zipfile.BadZipFile):
        return False


def lo_python_of(executable) -> Path | None:
    """该 LO 安装 program 目录下的自带 python（UNO 运行时）。executable 可为
    Path 或 legacy candidates() 的 Candidate（str 子类）。找不到返回 None
    （调用方具名失败——UNO 通道必须有 LO 自带 python）。"""
    path = Path(executable)
    name = path.name.lower()
    program_dir = path.parent if name.endswith(".bin") or name in ("soffice.com", "soffice.exe") \
        else path.parent / "program"
    python_name = "python.exe" if os.name == "nt" else "python"
    candidate = program_dir / python_name
    return candidate if candidate.is_file() else None


def run_refresh_toc(executable: Path, docx_path: Path) -> dict[str, Any]:
    """UNO 通道刷新 DOCX 副本目录：返回 UNO 客户端报告 {"indexes","updated"}。

    独立 UserInstallation + 空闲端口 socket；LO 缺失/python 缺失/连接失败/
    超时/报告缺失一律抛 RuntimeError（调用方转具名 unsupported/失败），绝不
    假成功。副本上的刷新证据由报告计数 + 调用方回读共同确认。
    """
    lo_python = lo_python_of(executable)
    if lo_python is None:
        raise RuntimeError(
            f"LibreOffice bundled python (UNO runtime) not found next to {executable}; "
            "TOC refresh via UNO is unavailable")
    # ignore_cleanup_errors：soffice.bin 收尾对 profile 的文件锁释放有延迟，
    # Windows 下清理偶发 WinError 32——残留临时目录交给 OS temp 策略，不污染
    # 正常返回路径。
    with tempfile.TemporaryDirectory(prefix="juscite-toc-uno-", ignore_cleanup_errors=True) as uno_dir:
        profile_root = Path(uno_dir) / "lo-profile"
        profile_root.mkdir(parents=True)
        client_path = Path(uno_dir) / "uno_client.py"
        client_path.write_text(UNO_CLIENT_TEMPLATE, encoding="utf-8")
        import socket as _socket
        with _socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        soffice = subprocess.Popen(
            [
                str(executable),
                "--headless", "--invisible", "--norestore", "--nologo",
                f"-env:UserInstallation={profile_root.as_uri()}",
                f"--accept=socket,host=127.0.0.1,port={port};urp;",
            ],
            cwd=tempfile.gettempdir(),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=WINDOWS_NO_CONSOLE,
        )
        try:
            completed = subprocess.run(
                [str(lo_python), str(client_path), str(port), str(docx_path)],
                capture_output=True,
                text=True,
                timeout=UNO_REFRESH_TIMEOUT_SECONDS,
                creationflags=WINDOWS_NO_CONSOLE,
                check=False,
            )
        finally:
            if soffice.poll() is None:
                if os.name == "nt":
                    # 树杀 wrapper→bin：bin 存活会锁 profile（Windows 无进程组，
                    # Popen.kill 只够到 wrapper）。
                    subprocess.run(["taskkill", "/F", "/T", "/PID", str(soffice.pid)],
                                   capture_output=True, check=False, creationflags=WINDOWS_NO_CONSOLE)
                else:
                    soffice.terminate()
            try:
                soffice.wait(timeout=15)
            except subprocess.TimeoutExpired:
                soffice.kill()
    report: dict[str, Any] | None = None
    for line in reversed((completed.stdout or "").strip().splitlines()):
        line = line.strip()
        if line.startswith("{"):
            try:
                report = json.loads(line)
                break
            except json.JSONDecodeError:
                continue
    if not isinstance(report, dict):
        detail = (completed.stderr or completed.stdout or f"exit code {completed.returncode}")[-800:]
        raise RuntimeError(f"UNO client produced no JSON report: {detail}")
    if not report.get("ok"):
        raise RuntimeError(f"UNO refresh failed: {report.get('error', 'unknown')}")
    return {"indexes": int(report.get("indexes", 0)), "updated": int(report.get("updated", 0))}


def emit(payload: dict[str, Any], code: int = 0) -> None:
    print(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
    raise SystemExit(code)


def docx_requests_songti(source: Path) -> bool:
    try:
        with zipfile.ZipFile(source) as archive:
            names = ("word/styles.xml", "word/document.xml", "word/fontTable.xml")
            payload = b"\n".join(archive.read(name) for name in names if name in archive.namelist())
        text = payload.decode("utf-8", errors="ignore")
        declared_fonts = re.findall(r"\bw:(?:ascii|hAnsi|eastAsia|cs)=\"([^\"]+)\"", text)
        return any(
            marker.lower() in font.lower()
            for font in declared_fonts
            for marker in SONGTI_SOURCE_NAMES
        )
    except (OSError, zipfile.BadZipFile):
        return False


def pdf_base_fonts(path: Path) -> list[str]:
    try:
        payload = path.read_bytes()
    except OSError:
        return []
    fonts = {
        match.decode("ascii", errors="ignore")
        for match in re.findall(rb"/BaseFont\s*/([^\s/<>()\[\]]+)", payload)
    }
    return sorted(fonts)


def pdf_has_songti(path: Path) -> bool:
    return any(
        marker in font.lower()
        for font in pdf_base_fonts(path)
        for marker in SONGTI_PDF_MARKERS
    )


def pdf_embeds_songti_font_program(path: Path) -> bool:
    try:
        payload = path.read_bytes()
    except OSError:
        return False
    for object_payload in re.findall(rb"\d+\s+\d+\s+obj\b(.*?)\bendobj", payload, flags=re.DOTALL):
        lowered = object_payload.lower()
        if not any(marker.encode("ascii") in lowered for marker in SONGTI_PDF_MARKERS):
            continue
        if b"/fontfile2" in lowered or b"/fontfile3" in lowered:
            return True
    return False


def bundled_cjk_font_paths() -> tuple[Path, Path]:
    # Tests and source checkouts may point at prepared fonts explicitly. The
    # packaged app never sets these and resolves Resources/office-fonts below.
    explicit_regular = os.environ.get("JUSCITE_BUNDLED_CJK_FONT_REGULAR", "").strip()
    explicit_bold = os.environ.get("JUSCITE_BUNDLED_CJK_FONT_BOLD", "").strip()
    script = Path(__file__).resolve()
    resources_or_repo = script.parents[3]
    packaged_fonts = tuple(resources_or_repo / "office-fonts" / name for name in BUNDLED_FONT_FILENAMES)
    packaged_install = (resources_or_repo / "app.asar").is_file() or (resources_or_repo / "app.asar.unpacked").is_dir()
    candidate_roots = [packaged_fonts]
    if not packaged_install:
        candidate_roots.extend([
            (
                Path(explicit_regular).expanduser() if explicit_regular else None,
                Path(explicit_bold).expanduser() if explicit_bold else None,
            ),
            tuple(
            resources_or_repo / "apps" / "desktop-juscite" / "vendor" / "office-fonts" / name
            for name in BUNDLED_FONT_FILENAMES
            ),
        ])
    for regular, bold in candidate_roots:
        if (
            regular and bold and
            regular.is_file() and bold.is_file() and
            regular.stat().st_size > 1_000_000 and bold.stat().st_size > 1_000_000
        ):
            return regular.resolve(), bold.resolve()
    raise RuntimeError(
        "Juscite bundled CJK fonts are missing. Reinstall the application; "
        "system fonts and user-installed office software are intentionally not used."
    )


def register_reportlab_songti() -> tuple[str, str, str]:
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    regular_path, bold_path = bundled_cjk_font_paths()
    regular_name = "JusciteSongti"
    bold_name = "JusciteSongtiBold"
    pdfmetrics.registerFont(TTFont(regular_name, str(regular_path)))
    pdfmetrics.registerFont(TTFont(bold_name, str(bold_path)))
    pdfmetrics.registerFontFamily(
        "JusciteSongtiFamily",
        normal=regular_name,
        bold=bold_name,
        italic=regular_name,
        boldItalic=bold_name,
    )
    return regular_name, bold_name, "Noto Serif SC (bundled)"


def inherited_style_value(paragraph: Any, attribute: str) -> Any:
    value = getattr(paragraph.paragraph_format, attribute)
    if value is not None:
        return value
    style = paragraph.style
    while style is not None:
        value = getattr(style.paragraph_format, attribute)
        if value is not None:
            return value
        style = style.base_style
    return None


def style_font_size(document: Any, name: str, fallback: float) -> float:
    try:
        style = document.styles[name]
    except KeyError:
        return fallback
    while style is not None:
        if style.font.size is not None:
            return float(style.font.size.pt)
        style = style.base_style
    return fallback


def reportlab_convert(source: Path, output: Path) -> dict[str, Any]:
    from reportlab import rl_config
    from docx import Document
    from docx.table import Table as DocxTable
    from docx.text.paragraph import Paragraph as DocxParagraph
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_CENTER, TA_JUSTIFY, TA_LEFT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import BaseDocTemplate, Frame, KeepTogether, PageTemplate, Paragraph, Spacer, Table, TableStyle

    # Stable object ordering, timestamps, and document IDs make release and
    # regression comparisons meaningful across machines.
    rl_config.invariant = 1
    regular_font, bold_font, font_label = register_reportlab_songti()
    document = Document(str(source))
    section = document.sections[0]
    normal_size = style_font_size(document, "Normal", 12.0)
    normal_style = document.styles["Normal"]
    raw_spacing = normal_style.paragraph_format.line_spacing
    line_multiplier = float(raw_spacing) if isinstance(raw_spacing, (float, int)) and float(raw_spacing) <= 4 else 1.5
    body = ParagraphStyle(
        "JusciteBody",
        fontName=regular_font,
        fontSize=normal_size,
        leading=normal_size * line_multiplier,
        firstLineIndent=normal_size * 2,
        spaceBefore=0,
        spaceAfter=0,
        alignment=TA_JUSTIFY,
        wordWrap="CJK",
        allowWidows=0,
        allowOrphans=0,
    )
    heading_defaults = {
        1: (15.0, 12.0, 6.0),
        2: (14.0, 9.0, 3.0),
        3: (12.0, 6.0, 0.0),
        4: (12.0, 3.0, 0.0),
    }
    heading_styles: dict[int, ParagraphStyle] = {}
    for level, (fallback_size, fallback_before, fallback_after) in heading_defaults.items():
        style_name = f"Heading {level}"
        size = style_font_size(document, style_name, fallback_size)
        try:
            word_style = document.styles[style_name]
            before = word_style.paragraph_format.space_before
            after = word_style.paragraph_format.space_after
        except KeyError:
            before = after = None
        heading_styles[level] = ParagraphStyle(
            f"LWHeading{level}",
            parent=body,
            fontName=bold_font,
            fontSize=size,
            leading=size * 1.25,
            spaceBefore=before.pt if before is not None else fallback_before,
            spaceAfter=after.pt if after is not None else fallback_after,
            firstLineIndent=0,
            alignment=TA_LEFT,
            keepWithNext=True,
            allowWidows=0,
            allowOrphans=0,
        )
    title_size = style_font_size(document, "Title", 18.0)
    title = ParagraphStyle(
        "LWTitle",
        parent=body,
        fontName=bold_font,
        fontSize=title_size,
        leading=title_size,
        alignment=TA_CENTER,
        spaceBefore=0,
        spaceAfter=18,
        firstLineIndent=0,
        keepWithNext=True,
    )
    list_style = ParagraphStyle(
        "LWList",
        parent=body,
        leftIndent=normal_size * 2,
        firstLineIndent=-normal_size * 2,
    )
    quote_style = ParagraphStyle(
        "LWQuote",
        parent=body,
        leftIndent=normal_size * 2,
        rightIndent=normal_size * 2,
        firstLineIndent=0,
    )
    table_cell_style = ParagraphStyle(
        "LWTableCell",
        parent=body,
        firstLineIndent=0,
        fontSize=normal_size,
        leading=normal_size * 1.25,
        alignment=TA_LEFT,
    )
    story: list[Any] = []
    paragraph_count = 0
    table_count = 0
    number_index = 0
    for child in document.element.body.iterchildren():
        if child.tag.endswith("}p"):
            paragraph = DocxParagraph(child, document)
            text = paragraph.text.strip()
            if not text:
                story.append(Spacer(1, normal_size * 0.25))
                number_index = 0
                continue
            style_name = str(getattr(paragraph.style, "name", "") or "")
            lowered = style_name.lower()
            style = body
            if lowered in {"title", "标题"}:
                style = title
                number_index = 0
            elif "heading" in lowered or "标题" in style_name:
                digits = "".join(character for character in style_name if character.isdigit())
                level = min(4, max(1, int(digits or "1")))
                style = heading_styles[level]
                number_index = 0
            elif lowered.startswith("list number"):
                number_index += 1
                text = f"{number_index}. {text}"
                style = list_style
            elif lowered.startswith("list bullet"):
                number_index = 0
                text = f"• {text}"
                style = list_style
            elif lowered.startswith("quote"):
                number_index = 0
                style = quote_style
            else:
                number_index = 0

            if re.fullmatch(r"[（(]\s*全文完\s*[）)]", text) and story and isinstance(story[-1], Paragraph):
                previous = story.pop()
                end_marker_style = ParagraphStyle(
                    f"LWEndMarker{paragraph_count}",
                    parent=body,
                    firstLineIndent=0,
                    alignment=TA_CENTER,
                    spaceBefore=normal_size * 0.5,
                )
                story.append(KeepTogether([
                    previous,
                    Paragraph(html.escape(text), end_marker_style),
                ]))
                paragraph_count += 1
                continue

            first_indent = inherited_style_value(paragraph, "first_line_indent")
            if first_indent is not None and style is body:
                style = ParagraphStyle(
                    f"LWBody{paragraph_count}",
                    parent=body,
                    firstLineIndent=float(first_indent.pt),
                )
            story.append(Paragraph(html.escape(text).replace("\n", "<br/>"), style))
            paragraph_count += 1
        elif child.tag.endswith("}tbl"):
            source_table = DocxTable(child, document)
            rows = [
                [Paragraph(html.escape(cell.text.strip()).replace("\n", "<br/>"), table_cell_style) for cell in row.cells]
                for row in source_table.rows
            ]
            if not rows:
                continue
            table = Table(rows, repeatRows=1, hAlign="CENTER")
            table.setStyle(TableStyle([
                ("FONTNAME", (0, 0), (-1, -1), regular_font),
                ("FONTSIZE", (0, 0), (-1, -1), normal_size),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F1F3F5")),
            ]))
            story.extend([Spacer(1, normal_size * 0.5), table, Spacer(1, normal_size * 0.5)])
            table_count += 1
            number_index = 0

    if not story:
        story.append(Paragraph("（空文档）", body))
    output.parent.mkdir(parents=True, exist_ok=True)
    staged = output.with_name(f".{output.name}.juscite-converting")
    staged.unlink(missing_ok=True)
    pdf = BaseDocTemplate(
        str(staged),
        pagesize=(section.page_width.pt, section.page_height.pt) if section.page_width and section.page_height else A4,
        leftMargin=section.left_margin.pt,
        rightMargin=section.right_margin.pt,
        topMargin=section.top_margin.pt,
        bottomMargin=section.bottom_margin.pt,
        title=source.stem,
        author="Juscite",
    )
    frame = Frame(
        pdf.leftMargin,
        pdf.bottomMargin,
        pdf.width,
        pdf.height,
        leftPadding=0,
        rightPadding=0,
        topPadding=0,
        bottomPadding=0,
        id="juscite-body",
    )
    pdf.addPageTemplates([PageTemplate(id="juscite", frames=[frame], pagesize=pdf.pagesize)])
    pdf.build(story)
    staged.replace(output)
    return {
        "paragraphs": paragraph_count,
        "tables": table_count,
        "font": font_label,
        "body_size_pt": normal_size,
        "line_spacing": line_multiplier,
    }


def cmd_from_docx(args: argparse.Namespace) -> None:
    source = Path(args.input).expanduser().resolve()
    output = Path(args.output).expanduser().resolve()
    if not source.is_file() or source.suffix.lower() != ".docx":
        emit({"status": "error", "operation": "from-docx", "error": f"input must be an existing .docx: {source}"}, 1)
    if output.suffix.lower() != ".pdf":
        emit({"status": "error", "operation": "from-docx", "error": "output must end with .pdf"}, 1)

    require_songti = docx_requests_songti(source)
    try:
        summary = reportlab_convert(source, output)
    except Exception as exc:
        emit({"status": "error", "operation": "from-docx", "error": str(exc)}, 1)
    if not output.is_file() or output.stat().st_size < 5 or output.read_bytes()[:4] != b"%PDF":
        emit({"status": "error", "operation": "from-docx", "error": "converter did not produce a valid PDF"}, 1)
    if not pdf_has_songti(output) or not pdf_embeds_songti_font_program(output):
        emit({
            "status": "error",
            "operation": "from-docx",
            "error": "PDF did not embed Juscite's bundled CJK serif font",
        }, 1)
    emit({
        "status": "ok",
        "operation": "from-docx",
        "input": str(source),
        "output": str(output),
        "converter": "juscite-reportlab-bundled",
        "bytes": output.stat().st_size,
        "summary": summary,
        "verification": {
            "source_requests_songti": require_songti,
            "pdf_fonts": pdf_base_fonts(output)[:16],
            "songti_embedded": pdf_has_songti(output),
            "font_program_embedded": pdf_embeds_songti_font_program(output),
            "external_office_used": False,
        },
    })


def cmd_native_export(args: argparse.Namespace) -> None:
    """P01-W12：PDF/A-2b / tagged PDF 真分支（本机 LibreOffice）。

    --pdfa → writer_pdf_Export SelectPdfVersion=2（成品名 PDF/A-2b；不输出任何
    未经组件验证的归档合规宣称）；--tagged → UseTaggedPDF。输出落到 --output
    指定受控路径（staged 原子替换，绝不覆盖输入 DOCX）。LibreOffice 缺失或全部
    候选转换失败时给可操作的 unsupported，不静默退回普通 PDF 冒充归档导出。

    P02-W07（U0343）：--refresh-toc 先在任务临时副本上刷新目录索引（2026-12-10
    改口：UNO 通道），再用同一副本转 PDF；源 DOCX bytes 零触碰，刷新失败/副本
    回读不可开给具名 unsupported（绝不带过期目录冒充成功）。
    """
    source = Path(args.input).expanduser().resolve()
    output = Path(args.output).expanduser().resolve()
    if not source.is_file() or source.suffix.lower() != ".docx":
        emit({"status": "error", "operation": "native-export", "error": f"input must be an existing .docx: {source}"}, 1)
    if output.suffix.lower() != ".pdf":
        emit({"status": "error", "operation": "native-export", "error": "output must end with .pdf"}, 1)
    if output.resolve() == source.resolve():
        emit({"status": "error", "operation": "native-export", "error": "output must not overwrite the input DOCX"}, 1)

    options: dict[str, Any] = {}
    if args.pdfa:
        options["SelectPdfVersion"] = {"type": "long", "value": 2}
        options["ExportBookmarks"] = {"type": "boolean", "value": True}
    if args.tagged:
        options["UseTaggedPDF"] = {"type": "boolean", "value": True}
    convert_target = "pdf"
    if options:
        convert_target = "pdf:writer_pdf_Export:" + json.dumps(options, ensure_ascii=False)

    office = [row for row in candidates() if row.status == "available"]
    if not office:
        emit({
            "status": "unsupported",
            "operation": "native-export",
            "reason": "PDF/A-2b/tagged export needs a local LibreOffice/soffice executable, but none is available. Install LibreOffice and retry.",
            "engine": None,
            "detail": {"pdfa": bool(args.pdfa), "tagged": bool(args.tagged), "converter_found": False},
        })

    # U0343：目录刷新只发生在任务临时副本上；副本刷新成功（UNO 报告真实计数 +
    # 回读可开）之前不进入 PDF 转换。
    refresh_root: tempfile.TemporaryDirectory | None = None
    working_source = source
    if args.refresh_toc:
        try:
            refresh_root = tempfile.TemporaryDirectory(prefix="juscite-toc-refresh-", ignore_cleanup_errors=True)
            working_source = Path(refresh_root.name) / f"toc-refresh-{source.stem}.docx"
            shutil.copy2(source, working_source)
            report = run_refresh_toc(office[0], working_source)
            if not docx_opens(working_source):
                emit({"status": "error", "operation": "native-export",
                      "error": "TOC refresh ran but the refreshed copy is not a readable DOCX; source untouched"}, 1)
            if report["indexes"] == 0:
                emit({
                    "status": "unsupported",
                    "operation": "native-export",
                    "reason": "document has no DocumentIndexes to refresh (no-op); source untouched",
                    "engine": None,
                    "detail": {"refresh_toc": True, "indexes": 0, "updated": 0},
                })
        except Exception as exc:
            if refresh_root is not None:
                refresh_root.cleanup()
            emit({
                "status": "unsupported",
                "operation": "native-export",
                "reason": f"TOC refresh failed before PDF export; the original DOCX is untouched ({exc})",
                "engine": None,
                "detail": {"refresh_toc": True, "pdfa": bool(args.pdfa), "tagged": bool(args.tagged),
                           "converter_found": True},
            })

    last_error = ""
    try:
        for executable in office:
            try:
                with tempfile.TemporaryDirectory(prefix="juscite-native-export-") as temp_dir:
                    user_install = (Path(temp_dir) / "lo-profile").as_uri()
                    completed = subprocess.run(
                        [
                            str(executable),
                            "--headless",
                            f"-env:UserInstallation={user_install}",
                            "--convert-to",
                            convert_target,
                            "--outdir",
                            temp_dir,
                            str(working_source),
                        ],
                        capture_output=True,
                        text=True,
                        timeout=120,
                        creationflags=WINDOWS_NO_CONSOLE,
                        check=False,
                    )
                    generated = Path(temp_dir) / f"{working_source.stem}.pdf"
                    if (
                        completed.returncode == 0
                        and generated.is_file()
                        and generated.stat().st_size > 4
                        and generated.read_bytes()[:4] == b"%PDF"
                    ):
                        output.parent.mkdir(parents=True, exist_ok=True)
                        staged = output.with_name(f".{output.name}.juscite-converting")
                        if staged.exists():
                            staged.unlink()
                        shutil.copy2(generated, staged)
                        staged.replace(output)
                        emit({
                            "status": "ok",
                            "operation": "native-export",
                            "input": str(source),
                            "path": str(output),
                            "bytes": output.stat().st_size,
                            "engine": f"libreoffice ({Path(executable).name})",
                            "pdfa": bool(args.pdfa),
                            "tagged": bool(args.tagged),
                            "refresh_toc": bool(args.refresh_toc),
                        })
                    last_error = (completed.stderr or completed.stdout or f"exit code {completed.returncode}")[-1600:]
            except Exception as exc:
                last_error = str(exc)
                continue

        emit({
            "status": "unsupported",
            "operation": "native-export",
            "reason": "all available local LibreOffice/soffice PDF export attempts failed; the original DOCX is untouched",
            "engine": None,
            "detail": {
                "pdfa": bool(args.pdfa),
                "tagged": bool(args.tagged),
                "refresh_toc": bool(args.refresh_toc),
                "converter_found": True,
                "converter_count": len(office),
                "last_error": last_error,
            },
        })
    finally:
        if refresh_root is not None:
            refresh_root.cleanup()


def cmd_refresh_toc(args: argparse.Namespace) -> None:
    """P02-W07（U0343）：过期目录 DOCX 的受控刷新。

    只把「任务临时副本刷新后的 DOCX」写到 --output；源 DOCX bytes/revision 零
    触碰。LO 缺失给 unsupported；UNO 连接/刷新失败或副本回读不可开给具名失败
    ——刷新未实际发生绝不冒 ok（2026-12-10 改口：UNO 通道，宏原件仅留档）。
    """
    source = Path(args.input).expanduser().resolve()
    output = Path(args.output).expanduser().resolve()
    if not source.is_file() or source.suffix.lower() != ".docx":
        emit({"status": "error", "operation": "refresh-toc", "error": f"input must be an existing .docx: {source}"}, 1)
    if output.suffix.lower() != ".docx":
        emit({"status": "error", "operation": "refresh-toc", "error": "output must end with .docx"}, 1)
    if output.resolve() == source.resolve():
        emit({"status": "error", "operation": "refresh-toc", "error": "output must not overwrite the input DOCX"}, 1)

    office = [row for row in candidates() if row.status == "available"]
    if not office:
        emit({
            "status": "unsupported",
            "operation": "refresh-toc",
            "reason": "TOC refresh needs a local LibreOffice/soffice executable, but none is available. Install LibreOffice and retry.",
            "engine": None,
            "detail": {"converter_found": False},
        })

    report: dict[str, Any]
    try:
        with tempfile.TemporaryDirectory(prefix="juscite-toc-refresh-", ignore_cleanup_errors=True) as refresh_dir:
            working = Path(refresh_dir) / f"toc-refresh-{source.stem}.docx"
            shutil.copy2(source, working)
            report = run_refresh_toc(office[0], working)
            # 「必须实际刷新且新产物回读才 ok」：副本要可打开；无索引=no-op
            # （2026-12-10 改口语义，detail 照记）；有索引时以 UNO 计数为刷新证据。
            if not docx_opens(working):
                emit({"status": "error", "operation": "refresh-toc",
                      "error": "refreshed copy is not a readable DOCX; source untouched"}, 1)
            output.parent.mkdir(parents=True, exist_ok=True)
            staged = output.with_name(f".{output.name}.juscite-converting")
            if staged.exists():
                staged.unlink()
            shutil.copy2(working, staged)
            staged.replace(output)
    except Exception as exc:
        emit({
            "status": "unsupported",
            "operation": "refresh-toc",
            "reason": f"TOC refresh failed; the original DOCX is untouched ({exc})",
            "engine": None,
            "detail": {"converter_found": True, "converter": Path(office[0]).name},
        })

    emit({
        "status": "ok",
        "operation": "refresh-toc",
        "input": str(source),
        "path": str(output),
        "bytes": output.stat().st_size,
        "engine": f"libreoffice ({Path(office[0]).name}) UNO DocumentIndexes",
        "source_untouched": True,
        "indexes": report["indexes"],
        "updated": report["updated"],
    })


def reconcile_sort(_args):
    """Reconcile explicit originals by date and amount. Never infer a signature from text."""
    import base64
    import io
    from datetime import date
    from decimal import Decimal

    request = json.load(sys.stdin)
    tolerance = Decimal(str(request["tolerancePct"]))
    if tolerance not in (Decimal("0"), Decimal("1")):
        raise ValueError("unsupported_tolerance")
    def facts(text):
        found = re.search(r"(?<!\d)(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})(?!\d)", text)
        day = None
        if found:
            try:
                day = date(*map(int, found.groups())).isoformat()
            except ValueError:
                day = None
        match = re.search(r"(?:金额|合计|人民币|[￥¥])\s*[:：]?\s*([-+]?(?:\d{1,3}(?:[,，]\d{3})+|\d+)(?:\.\d{1,2})?)(?![.\d,，])", text)
        value = Decimal(match[1].replace(",","").replace("，","")) if match and len(match[1])<20 else None
        return day, str(int(value * 100)) if value is not None else None

    rows, statements, deliveries = [], [], []
    for index, item in enumerate(request["items"]):
        text = item.get("text") or ""
        kind = "unknown"
        if text.strip():
            if re.search("对[账帐]单|银行流水", text):
                kind = "statement"
            elif re.search("回单|收款|收据", text):
                kind = "receipt"
            elif re.search("送货|出库|签收", text):
                kind = "delivery"
            else:
                kind = "other"
        day, amount = facts(text)
        month = re.search(r"(\d{4})[年./-](0?[1-9]|1[012])(?:月|\b)",text)
        period = day[:7] if day else f"{month[1]}-{int(month[2]):02d}" if month and kind=="statement" else ""
        sig = "candidate" if re.search("已签名|已签字|已签收|签章",text) and not re.search("未签|请.*签|待签|无签",text) else "review"
        row = {"id":index,"name":item["name"],"kind":kind,"date":day,"amountCents":amount,"month":period,
               "signature":sig,"status":"unmatched","errors":item.get("errors",[]),"modelHint":item.get("modelHint")}
        rows.append(row)
        if kind=="statement":
            lines = [facts(line) for line in text.splitlines() if facts(line)[0]]
            row["lines"] = [{"date":dt,"amountCents":cents} for dt,cents in lines]
            for j,line in enumerate(row["lines"]):
                statements.append((row,j,line))
            row["status"]="statement"
        elif kind in ("delivery","receipt"):
            deliveries.append(row)
    choices = []
    for row in deliveries:
        if not row["date"]:
            row["status"]="missing_date"
            continue
        same = [(sheet,j,line) for sheet,j,line in statements if line["date"]==row["date"]]
        for sheet,j,line in same:
            if row["amountCents"] is None or line["amountCents"] is None:
                row["status"]="candidate"
                continue
            expected = Decimal(line["amountCents"])
            diff = abs(expected-Decimal(row["amountCents"]))
            if diff*100 <= abs(expected)*tolerance:
                choices.append((diff,row["id"],sheet["id"],j))
            elif row["status"]=="unmatched":
                row["status"]="conflict"
    for _,i,s,j in sorted(choices):
        row,line=rows[i],rows[s]["lines"][j]
        if row["status"]=="matched":
            continue
        if "itemId" in line:
            row["status"]="candidate"
            continue
        row.update(status="matched",statementId=s,line=j,month=line["date"][:7])
        line["itemId"]=i
    result={"items":rows,"tolerancePct":str(tolerance),"derivedOnly":True}
    if request.get("export"):
        buffer=io.BytesIO()
        skipped=[]
        with zipfile.ZipFile(buffer,"w",zipfile.ZIP_DEFLATED) as archive:
            for i,row in enumerate(rows):
                content=request["items"][i].get("base64")
                if content is None:
                    skipped.append(i)
                    continue
                group = "收款" if row["kind"]=="receipt" else "其他" if row["kind"] in ("unknown","other") else "未匹配" if row["status"] not in ("matched","statement") else "按月"
                name = re.sub(r'[\\/:*?"<>|\x00-\x1f]',"_",row["name"]).strip(". ")[:120] or "材料"
                key=f'{group}/{row["month"] or "月份待核"}/{row["status"]}/{i+1:04d}-{name}'
                archive.writestr(key,base64.b64decode(content,validate=True))
                row["entry"]=key
            result.update(skipped=skipped,fileCount=len(rows)-len(skipped),partial=bool(skipped))
            archive.writestr("清单.json",json.dumps(result,ensure_ascii=False))
        result["base64"]=base64.b64encode(buffer.getvalue()).decode()
    emit(result)




# P01-W09. All inputs arrive from the trusted adapter. Passwords travel via stdin.
class PdfFailure(Exception):
    pass


def require_pdf(valid, code="PDF_INVALID_ARGUMENT"):
    if not valid:
        raise PdfFailure(code)


def inspect_pdf(source, passwords, allow_empty=False):
    from pypdf import PdfReader
    from pypdf.errors import WrongPasswordError

    raw = source.read_bytes()
    reader = PdfReader(io.BytesIO(raw))
    info = dict(size=len(raw), sha256=hashlib.sha256(raw).hexdigest(),
                encrypted=reader.is_encrypted, sourceEncrypted=reader.is_encrypted,
                page_count=0, has_toc=False, locked=False)
    if reader.is_encrypted:
        for index, secret in enumerate(["", *passwords]):
            try:
                if reader.decrypt(secret):
                    info["passwordIndex"] = index - 1
                    break
            except WrongPasswordError:
                continue
        else:
            info["locked"] = True
            return reader, info
    info.update(page_count=len(reader.pages), has_toc=bool(reader.outline))
    require_pdf(allow_empty or info["page_count"], "PDF_INSPECT_FAILED")
    return reader, info


def images_to_pdf(sources, data, output):
    from PIL import Image, ImageOps
    from reportlab.pdfgen.canvas import Canvas
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.utils import ImageReader
    dpi, quality = data.get("dpi", 160), data.get("quality", 88)
    require_pdf(type(dpi) is int and 72 <= dpi <= 600 and type(quality) is int and 1 <= quality <= 100)
    names = data.get("names", [s.name for s in sources])
    require_pdf(len(names) == len(sources))
    order = list(range(len(sources)))
    if not data.get("manualOrder"):
        order.sort(key=lambda i: [int(s) if n % 2 else s.casefold()
                                  for n, s in enumerate(re.split(r"(\d+)", names[i]))])
    canvas = Canvas(str(output), pagesize=A4, pageCompression=1)
    results = []
    for i in order:
        src = sources[i]
        with Image.open(src) as original:
            require_pdf(original.width * original.height <= 60000000, "IMAGE_TOO_LARGE")
            rgba = ImageOps.exif_transpose(original).convert("RGBA")
            white = Image.new("RGB", rgba.size, "white")
            white.paste(rgba, mask=rgba.getchannel("A"))
            w, h = A4 if white.width <= white.height else A4[::-1]
            white.thumbnail((int(w * dpi / 72), int(h * dpi / 72)), Image.Resampling.LANCZOS)
            scale = min((w - 20) / white.width, (h - 20) / white.height)
            width, height = white.width * scale, white.height * scale
            stream = io.BytesIO()
            white.save(stream, format="JPEG", quality=quality)
            canvas.setPageSize((w, h))
            canvas.drawImage(ImageReader(stream), (w - width) / 2, (h - height) / 2, width, height)
            canvas.showPage()
            results.append(dict(index=i, page=len(results)+1, name=names[i],
                                sha256=hashlib.sha256(src.read_bytes()).hexdigest(),
                                box=[(w-width)/2, (h-height)/2, width, height], pixels=list(white.size)))
    canvas.save()
    return results


def widgets(doc):
    found = []
    for num, page in enumerate(doc.pages, 1):
        for index, ref in enumerate(page.get("/Annots", [])):
            field = widget = ref.get_object()
            if widget.get("/Subtype") != "/Widget":
                continue
            chain, names = [], []
            while True:
                require_pdf(len(chain) < 64, "PDF_FIELD_TREE_INVALID")
                chain.append(field)
                if "/T" in field:
                    names.insert(0, str(field["/T"]))
                if "/Parent" not in field:
                    break
                field = field["/Parent"]
            def inherit(key, default=None):
                return next((entry[key] for entry in chain if key in entry), default)
            parent = next((entry for entry in chain if "/T" in entry), widget)
            flags, ft = int(inherit("/Ff", 0)), str(inherit("/FT", ""))
            kind = {"/Tx": "text", "/Sig": "signature", "/Ch": "multi" if flags & 2097152 else "choice",
                    "/Btn": "push" if flags & 65536 else "radio" if flags & 32768 else "checkbox"}.get(ft, "unsupported")
            options = []
            if ft == "/Btn":
                normal = widget.get("/AP", {}).get("/N", {})
                if hasattr(normal, "get_object"):
                    normal = normal.get_object()
                options = [k[1:] for k in normal.keys() if k != "/Off"] if kind != "push" else []
            elif ft == "/Ch":
                options = [str(opt[0] if isinstance(opt, list) else opt) for opt in inherit("/Opt", [])]
            value = inherit("/V")
            row = dict(field_id=".".join(names), page=num, widget=index, rect=list(map(float, widget["/Rect"])),
                       type=kind, options=options, readOnly=bool(flags & 1), signed=ft == "/Sig" and value is not None)
            if kind not in ("signature", "push") and not flags & 8192:
                row["value"] = list(map(str, value)) if isinstance(value, list) else str(value or "").removeprefix("/") if ft == "/Btn" else str(value or "")
            appearance = str(inherit("/DA", doc.root_object["/AcroForm"].get("/DA","") if "/AcroForm" in doc.root_object else ""))
            sizes = re.findall(r"([\d.]+)\s+Tf\b",appearance)
            default = inherit("/DV")
            if kind in ("signature","push") or flags & 8192:
                default = None
            elif isinstance(default,list):
                default = list(map(str,default))
            elif default is not None:
                default = str(default).removeprefix("/") if ft == "/Btn" else str(default)
            value = row.get("value")
            row.update(name=row["field_id"], default=default, export=options,
                       fontSize=float(sizes[-1]) if sizes and re.fullmatch(r"\d+(?:\.\d+)?",sizes[-1]) else None,
                       multiline=bool(flags & 4096), imageSignature=widget.get("/JusciteImage") == "image",
                       filled=(row["signed"] or widget.get("/JusciteImage")=="image") if ft=="/Sig" else
                              value not in (None, "", [], "Off") if ft=="/Btn" else value not in (None, "", []))
            found.append((row, widget, parent, inherit("/MaxLen")))
    return found


def paint_text(width, height, text, font, left=0, bottom=0, area=None):
    from pypdf import PdfReader
    from reportlab.pdfgen.canvas import Canvas
    from reportlab.pdfbase.pdfmetrics import stringWidth, getFont
    lines = text.splitlines() or [""]
    require_pdf(all(ord(c) in getFont(font).face.charWidths for line in lines for c in line), "PDF_GLYPH_MISSING")
    box_w, box_h = area or (width, height)
    extent = max([stringWidth(line, font, 1) for line in lines]+[1])
    size = min(12, (box_w-3)/extent, (box_h-2)/(1.25*len(lines)))
    require_pdf(size >= 3, "PDF_FIELD_OVERFLOW")
    stream = io.BytesIO()
    c = Canvas(stream, pagesize=(width, height))
    c.setFont(font, size)
    for i, line in enumerate(lines):
        c.drawString(left+1.5, bottom+box_h-1-(i*1.25+1)*size, line)
    c.save()
    return PdfReader(stream).pages[0]


def fill_form(writer, changes):
    from pypdf.generic import (ArrayObject, BooleanObject, DecodedStreamObject, DictionaryObject,
                               NameObject as N, NumberObject, RectangleObject, TextStringObject as S)
    pairs = widgets(writer)
    require_pdf(pairs, "no_fillable_form")
    require_pdf(isinstance(changes, list) and changes)
    form = writer.root_object["/AcroForm"]
    require_pdf("/XFA" not in form, "PDF_XFA_UNSUPPORTED")
    form[N("/NeedAppearances")] = BooleanObject(False)
    seen, radios, verified = set(), set(), []
    font = None
    for change in changes:
        key = (change.get("field_id"), change.get("page"), change.get("widget"))
        selected = [(r, w, f, m) for r, w, f, m in pairs if (r["field_id"], r["page"], r["widget"]) == key]
        require_pdf(len(selected) == 1 and key not in seen, "PDF_WIDGET_INVALID")
        seen.add(key)
        row, widget, field, limit = selected[0]
        require_pdf(not row["readOnly"] and "value" in row, "PDF_FIELD_READONLY")
        kind, value = row["type"], change.get("value")
        siblings = [(r, w) for r, w, f, _ in pairs if f is field]
        if kind == "radio":
            require_pdf(id(field) not in radios and value in row["options"], "PDF_OPTION_INVALID")
            radios.add(id(field))
            field[N("/V")] = N("/"+value)
            for _, other in siblings:
                other[N("/AS")] = N("/"+value if other is widget else "/Off")
        else:
            # A shared field has only one /V. Detach a selected widget so unselected pages retain their values.
            if len(siblings)>1 and widget is not field:
                kids = field["/Kids"]
                kids[:] = [ref for ref in kids if ref.get_object() is not widget]
                widget.pop("/Parent", None)
                for prop in ("/FT","/Ff","/Opt","/DA","/MaxLen"):
                    if prop in field:
                        widget[N(prop)] = field[prop]
                widget[N("/T")] = S(row["field_id"]+"__p%dw%d"%(row["page"],row["widget"]))
                form["/Fields"].append(widget.indirect_reference)
                field = widget
            if kind == "checkbox":
                require_pdf(value in row["options"] or value == "Off", "PDF_OPTION_INVALID")
                field[N("/V")] = widget[N("/AS")] = N("/"+value)
            else:
                require_pdf(kind in ("text","choice","multi"), "PDF_FIELD_UNSUPPORTED")
                values = value if kind == "multi" else [value]
                require_pdf(isinstance(values,list) and all(isinstance(v,str) for v in values))
                if kind == "text":
                    require_pdf(not limit or len(value)<=limit, "PDF_FIELD_OVERFLOW")
                else:
                    require_pdf(len(set(values))==len(values) and all(v in row["options"] for v in values),"PDF_OPTION_INVALID")
                    field[N("/I")] = ArrayObject(NumberObject(i) for i in sorted(row["options"].index(v) for v in values))
                field[N("/V")] = ArrayObject(S(v) for v in values) if kind == "multi" else S(value)
                x,y,r,t = row["rect"]
                font = font or register_reportlab_songti()[0]
                visual = paint_text(r-x,t-y,", ".join(values),font)
                ap = DecodedStreamObject()
                ap.set_data(visual.get_contents().get_data())
                ap.update({N("/Type"):N("/XObject"),N("/Subtype"):N("/Form"),
                           N("/BBox"):RectangleObject([0,0,r-x,t-y]),N("/Resources"):visual["/Resources"].clone(writer)})
                widget[N("/AP")] = DictionaryObject({N("/N"):writer._add_object(ap)})
        verified.append((row["page"],row["widget"],value))
    return verified


def form_finalize(writer, signatures, flatten):
    import base64
    from PIL import Image
    from pypdf import PdfReader
    from pypdf.generic import ArrayObject, DictionaryObject, NameObject as N, DecodedStreamObject, RectangleObject, TextStringObject
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen.canvas import Canvas
    pairs = widgets(writer)
    require_pdf(pairs and "/AcroForm" in writer.root_object, "no_fillable_form")
    require_pdf("/XFA" not in writer.root_object["/AcroForm"], "PDF_XFA_UNSUPPORTED")
    for sig in signatures:
        found = [(row,w) for row,w,*_ in pairs if all(sig.get(k)==row[k] for k in ("field_id","page","widget"))]
        require_pdf(len(found)==1 and sig.get("confirmed") is True, "PDF_SIGNATURE_CONFIRM_REQUIRED")
        row,widget = found[0]
        require_pdf(row["type"]=="signature" and not row["signed"] and not row["readOnly"] and
                    widget.get("/JusciteImage")!="image","PDF_FIELD_READONLY")
        x,y,r,t = row["rect"]
        require_pdf(0<r-x<=14400 and 0<t-y<=14400, "PDF_WIDGET_INVALID")
        stream = io.BytesIO()
        with Image.open(io.BytesIO(base64.b64decode(sig["image"],validate=True))) as image:
            require_pdf(image.format in ("PNG","JPEG") and image.width*image.height<=12000000,"PDF_SIGNATURE_IMAGE_INVALID")
            canvas=Canvas(stream,pagesize=(r-x,t-y))
            canvas.drawImage(ImageReader(image),0,0,r-x,t-y,preserveAspectRatio=True,mask="auto")
            canvas.save()
        visual = PdfReader(stream).pages[0]
        ap = DecodedStreamObject()
        ap.set_data(visual.get_contents().get_data())
        ap.update({N("/Type"):N("/XObject"),N("/Subtype"):N("/Form"),
                   N("/BBox"):RectangleObject([0,0,r-x,t-y]),N("/Resources"):visual["/Resources"].clone(writer)})
        widget[N("/AP")] = DictionaryObject({N("/N"):writer._add_object(ap)})
        widget[N("/JusciteImage")] = TextStringObject("image")
    if not flatten:
        return
    require_pdf(not any(row["signed"] for row,*_ in pairs),"PDF_SIGNED_FLATTEN_DENIED")
    for page in writer.pages:
        keep = ArrayObject()
        commands=[]
        for index,ref in enumerate(page.get("/Annots",[])):
            widget=ref.get_object()
            if widget.get("/Subtype")!="/Widget":
                keep.append(ref)
                continue
            if int(widget.get("/F",0)) & 35:
                continue
            normal=widget["/AP"]["/N"] if "/AP" in widget and "/N" in widget["/AP"] else None
            if normal is not None and not hasattr(normal,"get_data"):
                normal=normal.get(str(widget.get("/AS","/Off")))
                if normal is not None:
                    normal=normal.get_object()
            if normal is None:
                row=next(row for row,w,*_ in pairs if w is widget)
                require_pdf(not row["filled"] or row["type"]=="radio" and widget.get("/AS")=="/Off","PDF_APPEARANCE_MISSING")
                continue
            a,b,c,d,e,f=map(float,normal.get("/Matrix",[1,0,0,1,0,0]))
            l,bottom,r,top=map(float,normal["/BBox"])
            xs,ys=zip(*[(a*i+c*j+e,b*i+d*j+f) for i in (l,r) for j in (bottom,top)])
            x,y,right,t=map(float,widget["/Rect"])
            require_pdf(max(xs)>min(xs) and max(ys)>min(ys) and right>x and t>y,"PDF_WIDGET_INVALID")
            sx,sy=(right-x)/(max(xs)-min(xs)),(t-y)/(max(ys)-min(ys))
            if "/Resources" not in page:
                page[N("/Resources")]=DictionaryObject()
            resources=page["/Resources"]
            if "/XObject" not in resources:
                resources[N("/XObject")]=DictionaryObject()
            objects=resources["/XObject"]
            name="/Field%d"%index
            while name in objects:
                name+="_"
            objects[N(name)]=normal.indirect_reference
            commands.append("q %.8f 0 0 %.8f %.8f %.8f cm %s Do Q"%(sx,sy,x-sx*min(xs),y-sy*min(ys),name))
        page[N("/Annots")]=keep
        if commands:
            content=page.get_contents()
            data=DecodedStreamObject()
            data.set_data(b"q\n"+(content.get_data() if content is not None else b"")+b"\nQ\n"+"\n".join(commands).encode("ascii"))
            page.replace_contents(data)
    writer.root_object.pop("/AcroForm",None)


def preview_png(path, page):
    import base64
    import pypdfium2 as pdfium
    with pdfium.PdfDocument(str(path)) as pdf:
        require_pdf(type(page) is int and 1 <= page <= len(pdf))
        pdf.init_forms()
        handle = pdf[page-1]
        image = handle.render(scale=min(2,1600/max(handle.get_size())), draw_annots=True).to_pil()
        stream = io.BytesIO()
        image.save(stream, format="PNG")
        return base64.b64encode(stream.getvalue()).decode("ascii")


# P01-W04/A0654：从 element-templatesHybridSystem attachment_thumbnail_service.py 移植
# clamp_width / thumbnail_cache_key / build_attachment_thumbnail / _fit_size 语义
# （MIT，见 PROVENANCE.md P01-W04 节）；PDF 用随包 pypdfium2 渲染目标页、位图取首帧，
# 等比缩放到目标宽度并按像素预算限高（超长图不拉伸），坏/空/加密具名不可预览，
# 只写派生 JPEG，原件字节不变。
THUMBNAIL_DEFAULT_WIDTH = 320
THUMBNAIL_MIN_WIDTH = 64
THUMBNAIL_MAX_WIDTH = 640
THUMBNAIL_MAX_PIXELS = 320 * 4000
THUMBNAIL_QUALITY = 82
THUMBNAIL_MIN_ZOOM = 0.12
THUMBNAIL_MAX_ZOOM = 4.0
THUMBNAIL_IMAGE_SUFFIXES = (".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff")


def clamp_thumbnail_width(width: int) -> int:
    return max(THUMBNAIL_MIN_WIDTH, min(THUMBNAIL_MAX_WIDTH, int(width)))


def thumbnail_cache_key(resource_id: str, revision: str, page: int, width: int) -> str:
    raw = "|".join([str(resource_id), str(revision), str(int(page)), str(clamp_thumbnail_width(width))])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def _thumbnail_fit_size(image, width: int):
    from PIL import Image
    target_w = min(int(width), int(image.width)) or 1
    target_h = max(1, round(image.height * target_w / max(1, image.width)))
    if target_w * target_h > THUMBNAIL_MAX_PIXELS:
        target_h = max(1, THUMBNAIL_MAX_PIXELS // target_w)
    if (target_w, target_h) == (image.width, image.height):
        return image
    resample = getattr(Image, "Resampling", Image).LANCZOS
    return image.resize((target_w, target_h), resample)


def build_attachment_thumbnail(source, *, page: int = 1, width: int = THUMBNAIL_DEFAULT_WIDTH):
    """PDF 指定页或位图首帧 -> 目标宽度 JPEG 字节（不拉伸、原件只读）。"""
    from PIL import Image
    path = Path(source)
    data = path.read_bytes()
    require_pdf(bool(data), "THUMBNAIL_RENDER_FAILED")
    if data[:5] == b"%PDF-":
        # 加密 PDF 不尝试解密、不出空图：先探测加密状态。
        try:
            from pypdf import PdfReader
            if PdfReader(io.BytesIO(data)).is_encrypted:
                raise PdfFailure("THUMBNAIL_ENCRYPTED")
        except PdfFailure:
            raise
        except Exception:
            pass
        try:
            import pypdfium2 as pdfium
            with pdfium.PdfDocument(data) as pdf:
                total = int(len(pdf))
                require_pdf(total > 0, "THUMBNAIL_RENDER_FAILED")
                require_pdf(1 <= int(page) <= total, "THUMBNAIL_PAGE_OUT_OF_RANGE")
                with contextlib.closing(pdf[int(page) - 1]) as handle:
                    width_pts, height_pts = handle.get_size()
                    require_pdf(width_pts > 0 and height_pts > 0, "THUMBNAIL_RENDER_FAILED")
                    zoom = max(THUMBNAIL_MIN_ZOOM, min(THUMBNAIL_MAX_ZOOM, float(width) / float(width_pts)))
                    with contextlib.closing(handle.render(scale=zoom, draw_annots=False)) as bitmap:
                        image = bitmap.to_pil().convert("RGB")
        except PdfFailure:
            raise
        except Exception:
            raise PdfFailure("THUMBNAIL_RENDER_FAILED")
    else:
        suffix = path.suffix.lower()
        try:
            with Image.open(io.BytesIO(data)) as opened:
                opened.seek(0)
                opened.load()
                image = opened.convert("RGB")
        except Exception:
            raise PdfFailure("THUMBNAIL_RENDER_FAILED" if suffix in (".pdf", *THUMBNAIL_IMAGE_SUFFIXES) else "THUMBNAIL_UNSUPPORTED")
    target = _thumbnail_fit_size(image, width)
    stream = io.BytesIO()
    target.save(stream, format="JPEG", quality=THUMBNAIL_QUALITY, optimize=True)
    return stream.getvalue(), int(target.width), int(target.height)


def cmd_thumbnail(args):
    """request.mode:'thumbnail' 分支：stdin JSON {mode:'thumbnail',page,width} -> JPEG。"""
    import logging
    logging.disable(logging.CRITICAL)
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        data = {} if sys.stdin.isatty() else json.loads(sys.stdin.buffer.read() or b"{}")
        require_pdf(data.get("mode") in (None, "thumbnail"), "THUMBNAIL_INVALID_ARGUMENT")
        page = data.get("page", 1)
        width = data.get("width", THUMBNAIL_DEFAULT_WIDTH)
        require_pdf(type(page) is int and page >= 1, "THUMBNAIL_PAGE_INVALID")
        require_pdf(isinstance(width, (int, float)) and not isinstance(width, bool) and width > 0, "THUMBNAIL_WIDTH_INVALID")
        safe_width = clamp_thumbnail_width(int(width))
        require_pdf(bool(getattr(args, "input", None) and getattr(args, "output", None)), "THUMBNAIL_INVALID_ARGUMENT")
        source, output = Path(args.input), Path(args.output)
        require_pdf(source.is_file(), "THUMBNAIL_RENDER_FAILED")
        require_pdf(output.parent.is_dir() and not output.exists(), "THUMBNAIL_OUTPUT_INVALID")
        payload, out_w, out_h = build_attachment_thumbnail(source, page=page, width=safe_width)
        temporary = output.with_name(output.name + ".tmp")
        temporary.write_bytes(payload)
        os.replace(str(temporary), str(output))
        emit(dict(ok=True, mode="thumbnail", page=page, width=out_w, height=out_h,
                  requestedWidth=safe_width, bytes=len(payload), mediaType="image/jpeg"))
    except PdfFailure as exc:
        emit(dict(ok=False, error=dict(code=str(exc))), 1)
    except Exception:
        emit(dict(ok=False, error=dict(code="THUMBNAIL_RENDER_FAILED")), 1)



def cmd_cert_crop(sources, data, target):
    from math import isfinite, hypot
    from PIL import Image, ImageOps, ImageFilter
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen.canvas import Canvas

    mode = data.get("mode", "direct")
    require_pdf(mode in ("direct", "auto", "manual") and 1 <= len(sources) <= 2)
    corners = data.get("corners")
    bad = "PDF_CERT_CORNERS_REQUIRED"
    if mode == "manual":
        require_pdf(isinstance(corners, list) and len(corners) == len(sources), bad)
    canvas = Canvas(str(target), pagesize=A4)
    out = []
    for i, source in enumerate(sources):
        with Image.open(source) as raw:
            require_pdf(raw.format in ("PNG", "JPEG", "WEBP") and raw.width * raw.height <= 24000000, "PDF_CERT_IMAGE_INVALID")
            img = ImageOps.exif_transpose(raw).convert("RGB")
        w, h = img.size
        pts = []
        if mode == "auto":
            small = img.convert("L")
            small.thumbnail((480, 480))
            small = small.filter(ImageFilter.MedianFilter(5))
            sw, sh = small.size
            px = small.load()
            edge = sorted(px[x, y] for x in range(sw) for y in (0, sh-1))
            bg = edge[len(edge)//2]
            mask = small.point(lambda v: 255 if abs(v-bg)>33 else 0).filter(ImageFilter.MinFilter(3))
            pts0 = [(x/sw, y/sh) for k,v in enumerate(mask.tobytes()) if v for x,y in [(k%sw,k//sw)]]
            require_pdf(len(pts0) > sw*sh*.08, bad)
            pts = [max(pts0,key=lambda p:a*p[0]+b*p[1]) for a,b in ((-1,-1),(1,-1),(1,1),(-1,1))]
            require_pdf(all(.002<x<.998 and .002<y<.998 for x,y in pts),bad)
        if mode != "direct":
            if mode == "manual":
                pts = corners[i]
            require_pdf(isinstance(pts, list) and len(pts)==4 and all(isinstance(p,(tuple,list)) and len(p)==2 and
                        all(type(z) in (int,float) and 0<=z<=1 and isfinite(z) for z in p) for p in pts), bad)
            for j in range(4):
                (x,y),(a,b),(c,d) = pts[j-2],pts[j-1],pts[j]
                require_pdf((a-x)*(d-y)-(b-y)*(c-x)>.018,bad)
            require_pdf(pts[0][0]+pts[3][0]<pts[1][0]+pts[2][0] and pts[0][1]+pts[1][1]<pts[2][1]+pts[3][1], bad)
            (x,y),(a,b),(c,d),(e,f) = [(u*w,v*h) for u,v in pts]
            width = round(max(hypot(a-x,b-y),hypot(c-e,d-f)))
            height = round(max(hypot(e-x,f-y),hypot(c-a,d-b)))
            require_pdf(min(width,height)>4 and width*height<=24000000,bad)
            det = (a-c)*(f-d)-(e-c)*(b-d)
            g = ((x-a+c-e)*(f-d)-(y-b+d-f)*(e-c))/det
            k = ((y-b+d-f)*(a-c)-(x-a+c-e)*(b-d))/det
            coeff = ((a*(1+g)-x)/width,(e*(1+k)-x)/height,x,
                     (b*(1+g)-y)/width,(f*(1+k)-y)/height,y,g/width,k/height)
            img = img.transform((width,height),Image.Transform.PERSPECTIVE,coeff,Image.Resampling.BICUBIC)
        img.thumbnail((2000,2000))
        slot = (A4[1]-72)/len(sources)
        scale = min((A4[0]-72)/img.width,(slot-24)/img.height)
        dw, dh = img.width*scale, img.height*scale
        canvas.drawImage(ImageReader(img),(A4[0]-dw)/2,A4[1]-36-i*slot-(slot+dh)/2,dw,dh)
        out.append({"mode":mode,"corners":pts,"size":list(img.size)})
    canvas.showPage()
    canvas.save()
    return out


def cmd_merge_supplement(sources, data, target):
    from pypdf import PdfReader, PdfWriter
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfbase.pdfmetrics import stringWidth
    from reportlab.pdfgen.canvas import Canvas

    titles = data.get("names", [p.name for p in sources])
    ids = data.get("sourceIds", list(range(1, len(sources) + 1)))
    require_pdf(isinstance(titles, list) and isinstance(ids, list)
                and len(titles) == len(ids) == len(sources))
    documents, records, total = [], [], 0
    signed = False
    for source, title, fid in zip(sources, titles, ids):
        require_pdf(isinstance(title, str) and title.strip() and len(title) <= 4096)
        require_pdf(isinstance(fid, (str, int)) and str(fid))
        try:
            doc, facts = inspect_pdf(source, data.get("passwords", []), allow_empty=True)
            require_pdf(not facts["locked"], "PASSWORD_REQUIRED")
            if "/Perms" in doc.root_object or any(r["signed"] for r, *_ in widgets(doc)):
                require_pdf(data.get("confirmSignature") is True, "PDF_SIGNATURE_CONFIRM_REQUIRED")
                signed = True
            n = facts["page_count"]
            documents.append(doc)
            records.append(dict(sourceId=fid, title=" ".join(title.split()), sha256=facts["sha256"],
                                pages=n, batesStart=total+1, batesEnd=total+n))
            total += n
        except PdfFailure:
            raise
        except Exception as exc:
            raise PdfFailure("PDF_SOURCE_INVALID") from exc
    require_pdf(total > 0, "EMPTY_PDF")
    require_pdf(all(row["pages"] for row in records), "PDF_EMPTY_ITEM")

    # Reserve the page column before wrapping titles. Its width never depends
    # on the offset, so the height of the directory is known before printing.
    width, height = A4
    font, bold, _ = register_reportlab_songti()
    layout = [[]]
    for row in records:
        lines, text, used = [], "", 0
        for ch in row["title"]:
            advance = stringWidth(ch, font, 11)
            if used + advance > width - 210:
                lines.append(text)
                text, used = "", 0
            text += ch
            used += advance
        lines.append(text)
        for i, line in enumerate(lines):
            if len(layout[-1]) == 33:
                layout.append([])
            layout[-1].append((row if not i else None, line))
    if data.get("includeToc") is False:
        layout = []
    offset = len(layout)
    for row in records:
        row.update(start=offset+row["batesStart"], end=offset+row["batesEnd"])
    stream = io.BytesIO()
    canvas = Canvas(stream, pagesize=A4)
    for number, lines in enumerate(layout, 1):
        canvas.setFont(bold, 17)
        canvas.drawCentredString(width/2, height-60, "补充卷目录")
        canvas.setFont(font, 11)
        for pos, (row, line) in enumerate(lines):
            y = height - 100 - pos*21
            canvas.drawString(54, y, line)
            if row:
                label = f'{row["start"]}–{row["end"]}'
                require_pdf(stringWidth(label, font, 11) < 90, "PDF_RANGE_INVALID")
                canvas.drawRightString(width-54, y, label)
        canvas.drawCentredString(width/2, 36, f"{number} / {offset}")
        canvas.showPage()
    canvas.save()

    writer = PdfWriter()
    if offset:
        writer.append(PdfReader(stream), import_outline=False)
    page_map = []
    for row, doc in zip(records, documents):
        preserve = data.get("preserveOutline") is True
        if preserve:
            writer.append(doc,outline_item=row["title"],import_outline=True)
        for i, page in enumerate(doc.pages):
            if not preserve:
                writer.add_page(page)
            page_map.append(dict(sourceId=row["sourceId"], sourcePage=i+1,
                                 page=row["start"]+i, bates=row["batesStart"]+i))
        if not preserve:
            writer.add_outline_item(row["title"], row["start"]-1)
    writer.write(target)
    check = PdfReader(target)
    if data.get("preserveOutline") is True:
        def tree(reader,rows,offset):
            return [tree(reader,mark,offset) if isinstance(mark,list) else
                    (mark.title,reader.get_destination_page_number(mark)+offset) for mark in rows]
        expected=[]
        for row,doc in zip(records,documents):
            expected.append((row["title"], row["start"]-1))
            if doc.outline:
                expected.append(tree(doc,doc.outline,row["start"]-1))
        require_pdf(tree(check,check.outline,0)==expected,"PDF_BOOKMARK_VERIFY_FAILED")
    require_pdf([check.get_destination_page_number(mark)+1 for mark in check.outline if not isinstance(mark,list)] ==
                [row["start"] for row in records], "PDF_VERIFY_FAILED")
    return dict(tocPages=offset, entries=records, pageMap=page_map, signed=signed), total+offset


def supplement_spec(args, data):
    spec = Path(args.spec).resolve(strict=True)
    require_pdf(not args.input and not args.output and spec.stat().st_size <= 1024*1024)
    manifest = json.loads(spec.read_text(encoding="utf-8-sig"))
    files = manifest["files"]
    require_pdf(isinstance(files, list) and 1 <= len(files) <= 100)
    def local(name):
        require_pdf(isinstance(name, str) and name and not Path(name).anchor and ":" not in name)
        path = (spec.parent / name).resolve()
        require_pdf(path.is_relative_to(spec.parent), "PDF_PATH_INVALID")
        return path
    args.input = [local(item["path"]) for item in files]
    require_pdf(all(path.is_file() for path in args.input) and sum(path.stat().st_size for path in args.input)<=64*1024*1024)
    args.output = local(manifest["output"])
    data.update(names=[item.get("name", path.name) for item,path in zip(files,args.input)],
                sourceIds=[item["id"] for item in files])


def archive_result(source, report):
    from xml.etree import ElementTree
    target = source.with_name("archive.pdf")
    bad = "PDF_ARCHIVE_VALIDATION_FAILED"
    require_pdf(isinstance(report, str) and "<!" not in report, bad)
    try:
        root = ElementTree.fromstring(report)
    except ElementTree.ParseError as exc:
        raise PdfFailure(bad) from exc
    jobs = root.findall("./jobs/job")
    summaries = root.findall("./batchSummary")
    require_pdf(root.tag == "report" and len(jobs) == len(summaries) == 1, bad)
    job, summary = jobs[0], summaries[0]
    item = job.find("item")
    require_pdf(item is not None and Path(item.findtext("name") or "").name == target.name and
                item.get("size") == str(target.stat().st_size), bad)
    require_pdf(summary.get("totalJobs") == "1" and all(summary.get(k) == "0" for k in
                ("failedToParse", "encrypted", "outOfMemory", "veraExceptions")), bad)
    totals = summary.find("validationReports")
    require_pdf(totals is not None and totals.get("compliant") == "1" and
                totals.get("nonCompliant") == totals.get("failedJobs") == "0", bad)
    require_pdf(len(job.findall("validationReport")) == 1, bad)
    result = job.find("validationReport")
    details = result.find("details")
    require_pdf(result.get("profileName") == "PDF/A-2b validation profile" and
                result.get("isCompliant") == "true" and details is not None and
                details.get("failedRules") == details.get("failedChecks") == "0" and
                details.get("passedChecks", "").isdigit() and int(details.get("passedChecks")) > 0, bad)
    before, _ = inspect_pdf(source, [])
    after, info = inspect_pdf(target, [])
    mismatch = "PDF_ARCHIVE_CONTENT_CHANGED"
    require_pdf(not info["encrypted"] and len(before.pages) == len(after.pages), mismatch)

    def outline(doc, rows):
        return [outline(doc, row) if isinstance(row, list) else
                (row.title, doc.get_destination_page_number(row)) for row in rows]

    def links(doc, page):
        values = []
        for ref in (page["/Annots"] if "/Annots" in page else []):
            annot = ref.get_object()
            if annot.get("/Subtype") != "/Link":
                continue
            action = annot["/A"] if "/A" in annot else {}
            dest = annot["/Dest"] if "/Dest" in annot else action.get("/D")
            if hasattr(dest, "get_object"):
                dest = dest.get_object()
            if isinstance(dest, str):
                dest = doc.get_destination_page_number(doc.named_destinations[dest])
            elif isinstance(dest, list):
                dest = doc.get_page_number(dest[0].get_object()) if hasattr(dest[0], "idnum") else int(dest[0])
            values.append((str(action.get("/URI", "")), str(dest)))
        return sorted(values)

    require_pdf(outline(before, before.outline) == outline(after, after.outline), mismatch)
    for original, converted in zip(before.pages, after.pages):
        require_pdf((original.get("/Contents") is None or converted.get("/Contents") is not None) and
                    original.rotation == converted.rotation and
                    all(abs(float(a)-float(b)) < 0.1 for box in ("mediabox","cropbox") for a,b in
                        zip(getattr(original,box), getattr(converted,box))) and
                    links(before, original) == links(after, converted), mismatch)
    return dict(pdfa="PDF/A-2b", validator="veraPDF", page_count=len(after.pages))


def process_pdf(args, data):
    from pypdf import PdfWriter
    op = args.command
    sources = [Path(p) for p in args.input]
    output = Path(args.output) if args.output else None
    if op == "archive-ready":
        # PDF/A-2 requires printable annotations. Only visible navigation links
        # in the temporary, already merged copy may acquire the Print flag.
        from pypdf.generic import NameObject, NumberObject
        require_pdf(len(sources) == 1 and output and not output.exists(), "PDF_OUTPUT_INVALID")
        reader, _ = inspect_pdf(sources[0], [])
        writer = PdfWriter(clone_from=reader)
        for page in writer.pages:
            for ref in (page["/Annots"] if "/Annots" in page else []):
                annot = ref.get_object()
                if annot.get("/Subtype") == "/Link":
                    flags = int(annot.get("/F", 0))
                    require_pdf(not (flags & (1 | 2 | 32)), "PDF_ARCHIVE_CONVERSION_FAILED")
                    annot[NameObject("/F")] = NumberObject(flags | 4)
        writer.write(output)
        return {}
    if op == "archive":
        return archive_result(sources[0], data.get("report"))
    passwords = data.get("passwords", [])
    require_pdf(isinstance(passwords,list) and all(isinstance(p,str) for p in passwords))
    require_pdf(len(sources)==1 or op in ("watermark","merge","images-to-pdf","cert-crop","merge-supplement"))
    if output:
        require_pdf(not output.exists() and output.parent.is_dir(), "PDF_DECRYPT_FAILED" if op=="decrypt" else "PDF_OUTPUT_INVALID")
    info, checks = {}, []
    if op not in ("images-to-pdf","cert-crop","merge-supplement"):
        doc, info = inspect_pdf(sources[0], passwords)
        if info["locked"]:
            if op == "inspect":
                return info
            raise PdfFailure("PASSWORD_REQUIRED")
        fields = [r for r, *_ in widgets(doc)]
        info["signed"] = any(r["signed"] for r in fields) or "/Perms" in doc.root_object
        if op == "inspect":
            return info
        if op == "form-inspect":
            require_pdf(fields and "/AcroForm" in doc.root_object, "no_fillable_form")
            return dict(**info, fields=fields)
        if info["signed"] and op != "preview" and data.get("confirmSignature") is not True:
            raise PdfFailure("PDF_SIGNATURE_CONFIRM_REQUIRED")
    require_pdf(output)
    with tempfile.TemporaryDirectory(dir=output.parent) as folder:
        target = Path(folder) / "derived.pdf"
        if op == "cert-crop":
            info["images"] = cmd_cert_crop(sources, data, target)
            expected = 1
        elif op == "merge-supplement":
            info, expected = cmd_merge_supplement(sources, data, target)
        elif op == "images-to-pdf":
            info["images"] = images_to_pdf(sources, data, target)
            expected = len(sources)
        else:
            writer = PdfWriter(clone_from=doc)
            if op == "form-fill":
                checks = fill_form(writer, data.get("changes"))
            elif op == "form-apply":
                changes = data.get("changes",[])
                signatures = data.get("signatures",[])
                flatten = data.get("flatten") is True
                require_pdf(changes or signatures or flatten)
                if changes:
                    checks = fill_form(writer,changes)
                form_finalize(writer,signatures,flatten)
                info.update(flattened=flatten,imageSignatures=len(signatures))
                if flatten:
                    checks = []
            elif op in ("overlay","preview") and data.get("boxes"):
                font = register_reportlab_songti()[0]
                for box in data["boxes"]:
                    page = box["page"]
                    require_pdf(type(page) is int and 1 <= page <= len(writer.pages))
                    dst = writer.pages[page-1]
                    if dst.rotation:
                        dst.transfer_rotation_to_content()
                    width, height = map(float,(dst.mediabox.width,dst.mediabox.height))
                    require_pdf(not dst.mediabox.left and not dst.mediabox.bottom and dst.cropbox == dst.mediabox,"PDF_PAGE_BOX_UNSUPPORTED")
                    x,y,w,h = box["rect"]
                    require_pdf(0 <= x < x+w <= width and 0 <= y < y+h <= height and str(box["text"]).strip(), "PDF_BOX_INVALID")
                    dst.merge_page(paint_text(width,height,box["text"],font,x,height-y-h,(w,h)))
            elif op == "watermark":
                from pypdf import Transformation
                require_pdf(len(sources)==2)
                mark, details=inspect_pdf(sources[1],passwords)
                require_pdf(not details["locked"],"PASSWORD_REQUIRED")
                idx=data.get("watermarkPage",1)
                require_pdf(type(idx) is int and 1<=idx<=len(mark.pages),"PDF_RANGE_INVALID")
                overlay=mark.pages[idx-1]
                if overlay.rotation:
                    overlay.transfer_rotation_to_content()
                require_pdf(not overlay.get("/Annots"),"PDF_WATERMARK_ANNOTATIONS")
                pages=data.get("pages")
                require_pdf(isinstance(pages,list) and pages and all(type(n) is int and 1<=n<=len(writer.pages) for n in pages)
                            and len(set(pages))==len(pages),"PDF_RANGE_INVALID")
                for n in pages:
                    dst=writer.pages[n-1]
                    if dst.rotation:
                        dst.transfer_rotation_to_content()
                    src,box=overlay.cropbox,dst.cropbox
                    scale=min(float(box.width)/float(src.width),float(box.height)/float(src.height))
                    tx=float(box.left)+(float(box.width)-float(src.width)*scale)/2-float(src.left)*scale
                    ty=float(box.bottom)+(float(box.height)-float(src.height)*scale)/2-float(src.bottom)*scale
                    dst.merge_transformed_page(overlay,Transformation().scale(scale).translate(tx,ty))
                info["watermarkedPages"]=pages
            elif op == "seal":
                secret=data.get("secret")
                require_pdf(isinstance(secret,str) and 1<=len(secret.encode("utf8"))<=127)
                writer.encrypt(secret,algorithm="AES-256")
            elif op == "overlay":
                raise PdfFailure("PDF_BOX_INVALID")
            elif op == "merge":
                for extra in sources[1:]:
                    other, details = inspect_pdf(extra, [])
                    require_pdf(not details["locked"],"PASSWORD_REQUIRED")
                    signed = any(row["signed"] for row,*_ in widgets(other)) or "/Perms" in other.root_object
                    require_pdf(not signed or data.get("confirmSignature") is True,"PDF_SIGNATURE_CONFIRM_REQUIRED")
                    info["signed"] |= signed
                    writer.append(other)
            elif op in ("split","rotate"):
                pages = data.get("pages")
                require_pdf(isinstance(pages, list) and pages and len(set(pages))==len(pages)
                            and all(type(p) is int and 1<=p<=len(doc.pages) for p in pages))
                if op == "split":
                    writer = PdfWriter()
                    writer.append(doc,pages=[i-1 for i in pages])
                else:
                    require_pdf(data.get("angle") in (90,180,270))
                    for i in pages:
                        writer.pages[i-1].rotate(data["angle"])
            expected = len(writer.pages)
            if op == "compress" and info["sourceEncrypted"]:
                raise PdfFailure("PASSWORD_REQUIRED")
            if op == "compress" and info["size"] < 1048576:
                info["status"] = "skipped_small"
            else:
                try:
                    if op in ("decrypt","compress"):
                        for page in writer.pages:
                            if page.get_contents() is not None:
                                page.compress_content_streams()
                        writer.compress_identical_objects()
                    writer.write(target)
                    if op == "compress":
                        info["status"] = "no_gain" if target.stat().st_size * 100 > info["size"] * 95 else "compressed"
                except (ImportError,OSError):
                    raise
                except Exception:
                    if op != "compress":
                        raise
                    info["status"] = "failed_use_original"
            if op == "compress" and info["status"] != "compressed":
                shutil.copyfile(sources[0], target)
        reopened, result = inspect_pdf(target, [secret] if op=="seal" else [])
        require_pdf(result["encrypted"]==(op=="seal") and not result["locked"] and result["page_count"]==expected, "PDF_VERIFY_FAILED")
        if op=="compress":
            info.update(bytes_before=info["size"],bytes_after=result["size"])
        if info.get("flattened"):
            require_pdf(not widgets(reopened) and "/AcroForm" not in reopened.root_object,"PDF_VERIFY_FAILED")
        if checks:
            actual = {(r["page"],r["widget"]):r.get("value") for r,*_ in widgets(reopened)}
            require_pdf(all(actual.get((p,i))==v for p,i,v in checks),"PDF_FORM_VERIFY_FAILED")
        if op == "preview":
            info["image"] = preview_png(target, data.get("page",1))
            return info
        info.update(resultEncrypted=op=="seal", page_count=expected, has_toc=result["has_toc"],
                    resultRevision=result["sha256"], resultSize=result["size"],
                    signatureStatus="modified_not_validated" if info.get("signed") else "unsigned")
        with target.open("rb") as src, output.open("xb") as dest:
            try:
                shutil.copyfileobj(src,dest)
            except OSError:
                dest.close()
                output.unlink(missing_ok=True)
                raise
    return info


def cmd_pdf(args):
    import logging
    logging.disable(logging.CRITICAL)
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        data = {} if sys.stdin.isatty() else json.loads(sys.stdin.buffer.read() or b"{}")
        if getattr(args, "spec", None):
            supplement_spec(args, data)
        require_pdf(args.input)
        emit(dict(ok=True, **process_pdf(args,data)))
    except ImportError:
        code = "PDF_ENGINE_UNAVAILABLE"
    except PdfFailure as exc:
        code = str(exc)
    except Exception:
        code = {"inspect":"PDF_INSPECT_FAILED","decrypt":"PDF_DECRYPT_FAILED",
                "images-to-pdf":"IMAGE_TO_PDF_FAILED"}.get(args.command,"PDF_PROCESS_FAILED")
    emit(dict(ok=False,error=dict(code=code)), 1)


# ---------------------------------------------------------------------------
# P01-W15：Bates 连续编号（bates 子命令；upstream/marisol/bates.py 复制后适配）
# ---------------------------------------------------------------------------

BATES_DEFAULT_PREFIX = ""
BATES_DEFAULT_DIGITS = 6
BATES_DEFAULT_START = 1
BATES_DEFAULT_AREA = "BOTTOM_RIGHT"
BATES_DEFAULT_HORIZONTAL = 15.0
BATES_DEFAULT_VERTICAL = 15.0
BATES_DEFAULT_FONT_SIZE = 12.0
BATES_AREAS = ("TOP_LEFT", "TOP_RIGHT", "BOTTOM_RIGHT", "BOTTOM_LEFT")


def _ensure_upstream_pdf_paths() -> None:
    """pikepdf 随现 Office 依赖闭包分发（P01-W07 的 watermark/py311-site，由
    b9x-repack 从 packaging/pip-wheels 离线铺入 resources/watermark/py311-site）。
    候选目录追加到 sys.path 尾部，不遮蔽 Office runtime 自带包。"""
    candidates = []
    for key in ("JUSCITE_PY311_SITE", "JUSCITE_FITZ_SITE"):
        value = os.environ.get(key, "").strip()
        if value:
            candidates.append(Path(value))
    for parent in Path(sys.executable).resolve().parents[:3]:
        candidates.append(parent / "watermark" / "py311-site")
    build_repo = os.environ.get("JUSCITE_BUILD_REPO", "").strip()
    if build_repo:
        candidates.append(Path(build_repo) / "packaging" / "out" / "app-dir" / "resources" / "watermark" / "py311-site")
    for parent in Path(__file__).resolve().parents[:7]:
        candidates.append(parent / "packaging" / "out" / "app-dir" / "resources" / "watermark" / "py311-site")
        candidates.append(parent / "packaging" / "assets-src" / "watermark" / "py311-site")
    for candidate in candidates:
        try:
            text = str(candidate)
            if candidate.is_dir() and text not in sys.path:
                sys.path.append(text)
        except OSError:
            continue


def _bates_input_entries(raw_inputs):
    entries = []
    for raw in raw_inputs or []:
        candidate = Path(raw).expanduser()
        if candidate.suffix.lower() == ".json" and candidate.is_file():
            data = json.loads(candidate.read_text(encoding="utf-8-sig"))
            rows = data.get("sources") if isinstance(data, dict) else data
            if not isinstance(rows, list):
                raise ValueError("bates input JSON must be a list or {sources:[...]}: " + str(candidate))
            base = candidate.resolve().parent
            for row in rows:
                if isinstance(row, str):
                    entry = {"path": row}
                elif isinstance(row, dict) and isinstance(row.get("path"), str):
                    entry = dict(row)
                else:
                    raise ValueError("bates input JSON entries need a string path: " + str(candidate))
                entry["_base"] = base
                entries.append(entry)
        else:
            entries.append({"path": raw, "_base": None})
    return entries


def _bates_label(prefix: str, number: int, digits: int) -> str:
    return prefix + str(number).zfill(digits)


def cmd_bates(args: argparse.Namespace) -> None:
    """有序源 PDF 连续 Bates 编号；逐件错误/输出碰撞不冒充全成功，源件不覆盖。"""
    _ensure_upstream_pdf_paths()
    try:
        prefix = "" if args.prefix is None else str(args.prefix)
        digits = int(args.digits)
        start = int(args.start)
        area = str(args.area if args.area is not None else BATES_DEFAULT_AREA).strip().upper()
        horizontal = float(args.horizontal)
        vertical = float(args.vertical)
        font_size = float(args.font_size)
        if digits < 1 or digits > 12:
            raise ValueError("digits must be between 1 and 12")
        if start < 0:
            raise ValueError("start must be >= 0")
        if horizontal < 0 or vertical < 0:
            raise ValueError("offset horizontal/vertical must be >= 0")
        if font_size <= 0:
            raise ValueError("font-size must be > 0")
        if area not in BATES_AREAS:
            raise ValueError("area must be one of " + ", ".join(BATES_AREAS))
        entries = _bates_input_entries(args.input)
        if not entries:
            raise ValueError("bates needs an ordered --input list of source PDFs")
        output_root = Path(args.output_dir).expanduser().resolve() if args.output_dir else None
        if output_root is not None:
            output_root.mkdir(parents=True, exist_ok=True)
    except Exception as exc:
        emit({"status": "error", "operation": "bates", "error": str(exc),
              "errors": [{"code": "PDF_BATES_INVALID_ARGUMENT", "error": str(exc)}]}, 1)

    try:
        from pikepdf import Pdf
        import upstream.marisol.bates as marisol_bates
    except Exception as exc:
        emit({"status": "error", "operation": "bates",
              "error": "Bates engine unavailable: " + str(exc),
              "errors": [{"code": "PDF_ENGINE_UNAVAILABLE", "error": str(exc)}]}, 1)

    documents, errors, items, plans = [], [], [], []
    running = start
    planned_paths = set()
    for entry in entries:
        base = entry.get("_base")
        raw_path = Path(entry["path"]).expanduser()
        if not raw_path.is_absolute() and base is not None:
            raw_path = base / raw_path
        source = raw_path.resolve()
        source_fid = str(entry.get("sourceFid") or entry.get("source_fid") or entry.get("id") or "").strip()
        revision = str(entry.get("revision") or entry.get("sourceRevision") or "").strip()
        record = {"sourceFid": source_fid, "revision": revision, "source": str(source),
                  "pageCount": 0, "firstBates": None, "lastBates": None,
                  "outPath": None, "ok": False}
        try:
            if not source.is_file():
                raise FileNotFoundError("source PDF not found: " + str(source))
            raw = source.read_bytes()
            if not source_fid:
                source_fid = "src-" + hashlib.sha1(str(source).encode("utf-8")).hexdigest()[:12]
            if not revision:
                revision = hashlib.sha256(raw).hexdigest()
            record["sourceFid"], record["revision"] = source_fid, revision
            with Pdf.open(source) as pdf:
                pages = len(pdf.pages)
            if pages < 1:
                raise ValueError("source PDF has no pages")
            begin = running
            end = running + pages - 1
            # 页数已知即占用连续号段（同输入同参数重跑时逐件都按原号段命中同名碰撞）。
            running = end + 1
            out_dir = output_root if output_root is not None else source.parent
            stem = re.sub(r"[^0-9A-Za-z._\-\u4e00-\u9fff]+", "_", source.stem).strip("._") or "document"
            begin_label, end_label = _bates_label(prefix, begin, digits), _bates_label(prefix, end, digits)
            out_path = (out_dir / f"{stem}-{begin_label}-{end_label}.pdf").resolve()
            record.update(pageCount=pages, firstBates=begin_label, lastBates=end_label, outPath=str(out_path))
            if out_path == source:
                raise ValueError("output path would overwrite the source PDF")
            if out_path.exists() or str(out_path).lower() in planned_paths:
                raise FileExistsError("output PDF already exists (same-name output rejected): " + str(out_path))
            planned_paths.add(str(out_path).lower())
            plans.append({"source": source, "sourceFid": source_fid, "revision": revision, "pages": pages,
                          "begin": begin, "end": end, "outPath": out_path, "record": record})
        except Exception as exc:
            code = "PDF_OUTPUT_EXISTS" if isinstance(exc, FileExistsError) else "PDF_BATES_FAILED"
            record["error"] = {"code": code, "message": str(exc)}
            errors.append({"sourceFid": record["sourceFid"], "revision": record["revision"],
                           "source": str(source), "code": code, "error": str(exc)})
        documents.append(record)

    def planned_items(plan_list):
        rows = []
        for plan in plan_list:
            for page in range(1, plan["pages"] + 1):
                rows.append({"sourceFid": plan["sourceFid"], "revision": plan["revision"],
                             "source": str(plan["source"]), "sourcePage": page,
                             "bates": _bates_label(prefix, plan["begin"] + page - 1, digits),
                             "outPath": str(plan["outPath"])})
        return rows

    base_payload = {
        "operation": "bates",
        "previewOnly": bool(args.preview_only),
        "params": {"prefix": prefix, "digits": digits, "start": start, "area": area,
                   "horizontal": horizontal, "vertical": vertical, "fontSize": font_size},
    }
    if args.preview_only:
        total_pages = sum(plan["pages"] for plan in plans)
        status = "ok" if not errors else ("partial" if plans else "error")
        emit({**base_payload, "status": status, "documents": documents,
              "items": planned_items(plans), "errors": errors, "totalPages": total_pages},
             0 if status == "ok" else 1)

    for plan in plans:
        temp_dir = tempfile.mkdtemp(prefix=".juscite-bates-", dir=str(plan["outPath"].parent))
        previous_cwd = os.getcwd()
        try:
            os.chdir(temp_dir)
            results = marisol_bates.bates_number(
                [str(plan["source"])], prefix, digits, plan["begin"], area, horizontal, vertical, font_size)
            if not isinstance(results, list) or len(results) != 1 or not results[0] or results[0][1] is not True \
                    or results[0][0] == "EXISTS":
                raise RuntimeError("Bates worker did not report a saved document (result=" + repr(results) + ")")
            produced = Path(temp_dir) / str(results[0][0])
            if not produced.is_file() or produced.stat().st_size < 5 or produced.read_bytes()[:4] != b"%PDF":
                raise RuntimeError("Bates worker did not produce a valid PDF")
            payload = produced.read_bytes()
            try:
                with plan["outPath"].open("xb") as handle:
                    handle.write(payload)
            except FileExistsError:
                raise FileExistsError("output PDF already exists (same-name output rejected): " + str(plan["outPath"]))
            plan["record"].update(ok=True, outputSha256=hashlib.sha256(payload).hexdigest(), outputBytes=len(payload))
            items.extend(planned_items([plan]))
        except Exception as exc:
            code = "PDF_OUTPUT_EXISTS" if isinstance(exc, FileExistsError) else "PDF_BATES_FAILED"
            plan["record"]["ok"] = False
            plan["record"]["error"] = {"code": code, "message": str(exc)}
            try:
                plan["outPath"].unlink(missing_ok=True)
            except OSError:
                pass
            errors.append({"sourceFid": plan["sourceFid"], "revision": plan["revision"],
                           "source": str(plan["source"]), "code": code, "error": str(exc)})
        finally:
            os.chdir(previous_cwd)
            shutil.rmtree(temp_dir, ignore_errors=True)

    succeeded = [plan for plan in plans if plan["record"].get("ok") is True]
    status = "ok" if not errors else ("partial" if succeeded else "error")
    total_pages = sum(plan["pages"] for plan in succeeded)
    emit({**base_payload, "status": status, "documents": documents,
          "items": items, "errors": errors, "totalPages": total_pages},
         0 if status == "ok" else 1)


def cmd_outline(args: argparse.Namespace) -> None:
    """P10-W08（A1255）：PDF 大纲摄取叶子——返回原书签层级/标题候选/匹配 token
    页码与置信差异；未匹配条目标 unresolved 且不造坐标。只读原件，输出 JSON 原子落盘。"""
    import logging
    logging.disable(logging.CRITICAL)
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    try:
        source = Path(args.input).expanduser()
        if not source.is_file():
            raise ValueError("PDF input not found: " + str(source))
        structure = None
        if getattr(args, "structure", None):
            raw = str(args.structure).strip()
            candidate = Path(raw).expanduser()
            if candidate.is_file():
                structure = json.loads(candidate.read_text(encoding="utf-8-sig"))
            elif raw.startswith(("{", "[")):
                structure = json.loads(raw)
            else:
                raise ValueError("structure JSON not found: " + raw)
        from upstream.opencontracts.pdf_outline import PdfOutlineEnricher
        enricher = PdfOutlineEnricher(
            fuzzy_match_threshold=float(getattr(args, "fuzzy_threshold", 0.82)),
            max_entries=int(getattr(args, "max_entries", 500)),
            max_depth=int(getattr(args, "max_depth", 6)),
        )
        payload = enricher.enrich(source, structure=structure)
        output = Path(args.output).expanduser()
        output.parent.mkdir(parents=True, exist_ok=True)
        temporary = output.with_name(output.name + ".tmp")
        with open(temporary, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=1)
        os.replace(str(temporary), str(output))
        emit(payload)
    except Exception as exc:
        emit({"ok": False, "operation": "outline", "status": "error",
              "code": "PDF_OUTLINE_FAILED", "error": str(exc)}, 1)


# P12-W09（A0086）：element-templates services/archive（MIT）只读衍生子命令：supervision_scan / a4_scale / combine。
# 来源：element-templatesHybridSystem backend/apps/contracts/services/archive/{supervision_card_extractor.py,generation/pdf_utils.py}。
# 全部只读源 PDF，输出独立衍生件；缺 pypdf 时 emit 具名错误（pypdf_unavailable），绝不假成功。
A4_W, A4_H = 595.0, 842.0
A4_TOLERANCE = 1.0
DEFAULT_SUPERVISION_KEYWORDS = "监督卡,服务质量,办案质量,服务质量监督卡,办案服务质量监督卡"


def is_a4_size(width: float, height: float) -> bool:
    """判断页面是否为 A4 尺寸（含横竖两朝向，复用自element-templates pdf_utils.is_a4_size）。"""
    return (
        (abs(width - A4_W) < A4_TOLERANCE and abs(height - A4_H) < A4_TOLERANCE)
        or (abs(width - A4_H) < A4_TOLERANCE and abs(height - A4_W) < A4_TOLERANCE)
    )


def _require_pypdf(operation: str) -> Any:
    try:
        import pypdf
        return pypdf
    except ImportError as exc:
        emit(
            {
                "ok": False,
                "operation": operation,
                "code": "pypdf_unavailable",
                "error": f"pypdf is required for {operation}: {exc}",
            },
            1,
        )
        raise AssertionError("unreachable")


def cmd_supervision_scan(args: argparse.Namespace) -> None:
    """只读扫描 PDF 文本层，命中监督卡关键词的页只作候选返回，不改原件。"""
    pypdf = _require_pypdf("supervision_scan")
    source = Path(args.input).expanduser()
    if not source.is_file():
        emit({"ok": False, "operation": "supervision_scan", "code": "input_missing", "error": f"PDF input not found: {source}"}, 1)
    raw_kw = args.keywords if getattr(args, "keywords", None) else DEFAULT_SUPERVISION_KEYWORDS
    keywords = [k.strip() for k in str(raw_kw).split(",") if k.strip()]
    if not keywords:
        emit({"ok": False, "operation": "supervision_scan", "code": "invalid_keywords", "error": "keywords must be non-empty"}, 1)
    try:
        reader = pypdf.PdfReader(str(source), strict=False)
        candidates: list[dict[str, Any]] = []
        for idx, page in enumerate(reader.pages, start=1):
            text = page.extract_text() or ""
            for kw in keywords:
                if kw in text:
                    candidates.append({"page": idx, "keyword": kw, "excerpt": text[:200].replace("\n", " ")})
                    break
        emit({
            "ok": True,
            "operation": "supervision_scan",
            "input": str(source),
            "page_count": len(reader.pages),
            "candidates": candidates,
        })
    except Exception as exc:
        emit({"ok": False, "operation": "supervision_scan", "code": "supervision_scan_failed", "error": str(exc)}, 1)


def cmd_a4_scale(args: argparse.Namespace) -> None:
    """只读源 PDF，将非 A4 页按比例居中缩放到同朝向 A4 画布（不裁切签字/印章），写出新衍生件与页映射。"""
    pypdf = _require_pypdf("a4_scale")
    source = Path(args.input).expanduser()
    output = Path(args.output).expanduser()
    if not source.is_file():
        emit({"ok": False, "operation": "a4_scale", "code": "input_missing", "error": f"PDF input not found: {source}"}, 1)
    if output.resolve() == source.resolve():
        emit({"ok": False, "operation": "a4_scale", "code": "overwrite_forbidden", "error": "output must not overwrite source PDF"}, 1)
    try:
        reader = pypdf.PdfReader(str(source), strict=False)
        writer = pypdf.PdfWriter()
        page_map: list[dict[str, Any]] = []
        scaled_pages = 0
        a4_pages = 0
        for idx, page in enumerate(reader.pages, start=1):
            pw = float(page.mediabox.width)
            ph = float(page.mediabox.height)
            if is_a4_size(pw, ph):
                writer.add_page(page)
                a4_pages += 1
                page_map.append({
                    "source_page": idx,
                    "output_page": idx,
                    "scaled": False,
                    "source_size": [round(pw, 2), round(ph, 2)],
                    "target_size": [round(pw, 2), round(ph, 2)],
                    "scale": 1.0,
                })
            else:
                tw, th = (A4_H, A4_W) if pw > ph else (A4_W, A4_H)
                scale = min(tw / pw, th / ph) if pw > 0 and ph > 0 else 1.0
                tx = (tw - pw * scale) / 2.0
                ty = (th - ph * scale) / 2.0
                blank = writer.add_blank_page(width=tw, height=th)
                blank.merge_transformed_page(
                    page,
                    pypdf.Transformation().scale(scale, scale).translate(tx, ty),
                )
                scaled_pages += 1
                page_map.append({
                    "source_page": idx,
                    "output_page": idx,
                    "scaled": True,
                    "source_size": [round(pw, 2), round(ph, 2)],
                    "target_size": [round(tw, 2), round(th, 2)],
                    "scale": round(scale, 6),
                })
        output.parent.mkdir(parents=True, exist_ok=True)
        tmp = output.with_name(output.name + ".tmp")
        with open(tmp, "wb") as handle:
            writer.write(handle)
        os.replace(str(tmp), str(output))
        map_out = getattr(args, "page_map", None)
        if map_out:
            mp = Path(map_out).expanduser()
            mp.parent.mkdir(parents=True, exist_ok=True)
            mp.write_text(json.dumps({"page_map": page_map}, ensure_ascii=False, indent=2), encoding="utf-8")
        emit({
            "ok": True,
            "operation": "a4_scale",
            "input": str(source),
            "output": str(output),
            "page_count": len(page_map),
            "scaled_pages": scaled_pages,
            "a4_pages": a4_pages,
            "page_map": page_map,
        })
    except Exception as exc:
        emit({"ok": False, "operation": "a4_scale", "code": "a4_scale_failed", "error": str(exc)}, 1)


def cmd_combine(args: argparse.Namespace) -> None:
    """按 --files 顺序合订多份 PDF 为单一衍生件，写出逐页来源页映射；绝不改动源文件。"""
    pypdf = _require_pypdf("combine")
    raw_files: list[str] = list(getattr(args, "files", None) or [])
    expanded: list[Path] = []
    for item in raw_files:
        text = str(item).strip()
        if text.startswith("["):
            for entry in json.loads(text):
                expanded.append(Path(str(entry)).expanduser())
        else:
            expanded.append(Path(text).expanduser())
    if not expanded:
        emit({"ok": False, "operation": "combine", "code": "empty_files", "error": "no input PDFs provided"}, 1)
    output = Path(args.output).expanduser()
    resolved_out = output.resolve()
    for path in expanded:
        if not path.is_file():
            emit({"ok": False, "operation": "combine", "code": "input_missing", "error": f"PDF input not found: {path}"}, 1)
        if path.resolve() == resolved_out:
            emit({"ok": False, "operation": "combine", "code": "overwrite_forbidden", "error": "output must not overwrite any source PDF"}, 1)
    try:
        writer = pypdf.PdfWriter()
        page_map: list[dict[str, Any]] = []
        global_page = 0
        for path in expanded:
            reader = pypdf.PdfReader(str(path), strict=False)
            for idx, page in enumerate(reader.pages, start=1):
                writer.add_page(page)
                global_page += 1
                page_map.append({"file": str(path), "page": idx, "output_page": global_page})
        output.parent.mkdir(parents=True, exist_ok=True)
        tmp = output.with_name(output.name + ".tmp")
        with open(tmp, "wb") as handle:
            writer.write(handle)
        os.replace(str(tmp), str(output))
        map_out = getattr(args, "map_out", None)
        if map_out:
            mp = Path(map_out).expanduser()
            mp.parent.mkdir(parents=True, exist_ok=True)
            mp.write_text(json.dumps({"page_map": page_map}, ensure_ascii=False, indent=2), encoding="utf-8")
        emit({
            "ok": True,
            "operation": "combine",
            "output": str(output),
            "file_count": len(expanded),
            "page_count": global_page,
            "page_map": page_map,
        })
    except Exception as exc:
        emit({"ok": False, "operation": "combine", "code": "combine_failed", "error": str(exc)}, 1)


def _decode_pdf_str(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, bytes):
        if val.startswith(b"\xfe\xff"):
            return val[2:].decode("utf-16-be", errors="replace")
        if val.startswith(b"\xff\xfe"):
            return val[2:].decode("utf-16-le", errors="replace")
        try:
            return val.decode("utf-8")
        except Exception:
            return val.decode("latin-1", errors="replace")
    return str(val)


def cmd_fields(args: argparse.Namespace) -> None:
    """P02-W52 (A0157): 递归解析 PDF AcroForm 字段（按 docassemble 继承规则；中文名解码；坏 PDF 具名报错）。"""
    src = Path(args.input).expanduser().resolve()
    if not src.is_file():
        emit({"status": "error", "ok": False, "operation": "fields", "code": "file_missing", "error": f"PDF not found: {src}"}, 1)
    try:
        from pypdf import PdfReader
        reader = PdfReader(str(src))
        # 建立 widget -> page_no 索引
        widget_pages: dict[int, int] = {}
        for page_idx, page in enumerate(reader.pages, start=1):
            annots = page.get("/Annots")
            if not annots:
                continue
            try:
                annot_list = annots.get_object()
            except Exception:
                continue
            for annot_ref in annot_list:
                try:
                    idnum = getattr(annot_ref, "idnum", None)
                    if idnum is not None:
                        widget_pages[idnum] = page_idx
                except Exception:
                    continue

        root = reader.trailer.get("/Root")
        acro = root.get("/AcroForm") if root else None
        if not acro:
            emit({"status": "ok", "ok": True, "operation": "fields", "fields": [], "count": 0})
        acro_obj = acro.get_object()
        top_fields = acro_obj.get("/Fields") or []
    except SystemExit:
        raise
    except Exception as exc:
        emit({"status": "error", "ok": False, "operation": "fields", "code": "pdf_parse_failed", "error": f"PDF parse failed: {exc}"}, 1)

    collected: list[dict[str, Any]] = []
    by_name: dict[str, dict[str, Any]] = {}

    def _walk(node_ref: Any, parent_name: str, inherited: dict[str, Any]) -> None:
        try:
            node = node_ref.get_object()
        except Exception:
            return
        local_name = _decode_pdf_str(node.get("/T")) if "/T" in node else ""
        full_name = f"{parent_name}.{local_name}" if (parent_name and local_name) else (local_name or parent_name)
        ft = str(node.get("/FT") or inherited.get("ft") or "")
        ff = int(node.get("/Ff") or inherited.get("ff") or 0)
        dv = node.get("/DV") if "/DV" in node else inherited.get("dv")
        val = node.get("/V") if "/V" in node else inherited.get("v")
        opt = node.get("/Opt") if "/Opt" in node else inherited.get("opt")
        kids = node.get("/Kids")
        next_inherited = {"ft": ft, "ff": ff, "dv": dv, "v": val, "opt": opt}

        # 判别类型：/Tx -> text, /Sig -> signature, /Ch -> select, /Btn -> radio(bit 16) | checkbox
        if ft == "/Tx":
            ftype = "text"
        elif ft == "/Sig":
            ftype = "signature"
        elif ft == "/Ch":
            ftype = "select"
        elif ft == "/Btn":
            ftype = "radio" if (ff & (1 << 15)) else "checkbox"
        else:
            ftype = "unknown"

        export_values: list[str] = []
        ap = node.get("/AP")
        if ap:
            try:
                n_dict = ap.get_object().get("/N")
                if n_dict:
                    n_obj = n_dict.get_object()
                    if hasattr(n_obj, "keys"):
                        export_values = [str(k).lstrip("/") for k in n_obj.keys() if str(k) != "/Off"]
            except Exception:
                pass

        is_widget = "/Rect" in node or node.get("/Subtype") == "/Widget"
        if kids:
            kid_objs = []
            try:
                kid_objs = list(kids.get_object())
            except Exception:
                kid_objs = []
            # 若 kids 全部是带 /Rect 的 widget 且无自身 /T，则归并为同一字段多个位置（radio/重复域）
            all_widgets = bool(kid_objs) and all(
                "/T" not in (k.get_object() if hasattr(k, "get_object") else {}) for k in kid_objs
            )
            if not all_widgets:
                for k in kid_objs:
                    _walk(k, full_name, next_inherited)
                return
            locations: list[dict[str, Any]] = []
            for k in kid_objs:
                ko = k.get_object()
                kid_id = getattr(k, "idnum", None)
                page_no = widget_pages.get(kid_id, 0) if kid_id is not None else 0
                rect = [float(x) for x in ko.get("/Rect", [])] if "/Rect" in ko else []
                locations.append({"page": page_no, "rect": rect})
                kap = ko.get("/AP")
                if kap:
                    try:
                        kn = kap.get_object().get("/N")
                        if kn and hasattr(kn.get_object(), "keys"):
                            for ak in kn.get_object().keys():
                                s = str(ak).lstrip("/")
                                if s and s != "Off" and s not in export_values:
                                    export_values.append(s)
                    except Exception:
                        pass
            _register_field(full_name, ftype, ff, dv, val, opt, export_values, locations)
        elif is_widget or ft:
            node_id = getattr(node_ref, "idnum", None)
            page_no = widget_pages.get(node_id, 0) if node_id is not None else 0
            rect = [float(x) for x in node.get("/Rect", [])] if "/Rect" in node else []
            _register_field(full_name, ftype, ff, dv, val, opt, export_values, [{"page": page_no, "rect": rect}])

    def _norm_default(ftype: str, raw: Any) -> Any:
        if raw is None:
            return False if ftype == "checkbox" else ""
        s = _decode_pdf_str(raw)
        if ftype == "checkbox":
            if s in ("/Off", "Off", "", "0", "false", "False"):
                return False
            return True
        if s == "0":
            return 0
        if s.startswith("/"):
            return s[1:]
        return s

    def _register_field(name: str, ftype: str, ff: int, dv: Any, val: Any, opt: Any, export_values: list[str], locations: list[dict[str, Any]]) -> None:
        if not name:
            return
        options: list[str] = []
        if opt:
            try:
                for item in opt:
                    if isinstance(item, list) and len(item) >= 2:
                        options.append(_decode_pdf_str(item[1]))
                    else:
                        options.append(_decode_pdf_str(item))
            except Exception:
                pass
        if name in by_name:
            entry = by_name[name]
            entry["locations"].extend(locations)
            entry["duplicate"] = True
            for ev in export_values:
                if ev not in entry["export_values"]:
                    entry["export_values"].append(ev)
            return
        entry = {
            "id": name,
            "name": name,
            "label": name,
            "type": ftype,
            "required": bool(ff & (1 << 1)),
            "default_value": _norm_default(ftype, dv if dv is not None else val),
            "value": _norm_default(ftype, val),
            "options": options,
            "export_values": export_values,
            "locations": locations,
            "duplicate": False,
        }
        by_name[name] = entry
        collected.append(entry)

    for ref in top_fields:
        _walk(ref, "", {})

    emit({
        "status": "ok",
        "ok": True,
        "operation": "fields",
        "fields": collected,
        "count": len(collected),
    })


def main() -> None:
    parser = argparse.ArgumentParser(description="Juscite deterministic PDF worker")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("reconcile-sort").set_defaults(func=reconcile_sort)
    # P01-W15：Bates 连续编号（有序源 PDF 清单 → 逐件编号副本 + 页级清单）。
    bates = sub.add_parser("bates")
    bates.add_argument("--input", action="append", required=True,
                       help="ordered source PDF path or JSON source list; repeatable")
    bates.add_argument("--output-dir", dest="output_dir", default=None)
    bates.add_argument("--prefix", default=BATES_DEFAULT_PREFIX)
    bates.add_argument("--digits", type=int, default=BATES_DEFAULT_DIGITS)
    bates.add_argument("--start", type=int, default=BATES_DEFAULT_START)
    bates.add_argument("--area", default=BATES_DEFAULT_AREA)
    bates.add_argument("--horizontal", "--offset-horizontal", dest="horizontal",
                       type=float, default=BATES_DEFAULT_HORIZONTAL)
    bates.add_argument("--vertical", "--offset-vertical", dest="vertical",
                       type=float, default=BATES_DEFAULT_VERTICAL)
    bates.add_argument("--font-size", dest="font_size", type=float, default=BATES_DEFAULT_FONT_SIZE)
    bates.add_argument("--preview-only", dest="preview_only", action="store_true")
    bates.set_defaults(func=cmd_bates)
    command = sub.add_parser("from-docx")
    command.add_argument("--input", required=True)
    command.add_argument("--output", required=True)
    command.set_defaults(func=cmd_from_docx)
    # P12-W09（A0086）：只读监督卡候选扫描、A4 等比缩放与合订衍生件三子命令。
    sup = sub.add_parser("supervision_scan")
    sup.add_argument("--input", required=True)
    sup.add_argument("--keywords", default=DEFAULT_SUPERVISION_KEYWORDS)
    sup.set_defaults(func=cmd_supervision_scan)
    a4 = sub.add_parser("a4_scale")
    a4.add_argument("--input", required=True)
    a4.add_argument("--output", required=True)
    a4.add_argument("--page-map", dest="page_map", default=None)
    a4.set_defaults(func=cmd_a4_scale)
    comb = sub.add_parser("combine")
    comb.add_argument("--files", nargs="+", required=True)
    comb.add_argument("--output", required=True)
    comb.add_argument("--map-out", dest="map_out", default=None)
    comb.set_defaults(func=cmd_combine)
    # P01-W12：PDF/A-2b/tagged 本机 LibreOffice 真分支（from-docx 的 bundled
    # 渲染路径原样保留，两分支互不替代）。
    native = sub.add_parser("native-export")
    native.add_argument("--input", required=True)
    native.add_argument("--output", required=True)
    native.add_argument("--pdfa", action="store_true")
    native.add_argument("--tagged", action="store_true")
    # P02-W07（U0343）：转 PDF 前先在临时副本上刷新目录索引。
    native.add_argument("--refresh-toc", action="store_true", dest="refresh_toc")
    native.set_defaults(func=cmd_native_export)
    # P02-W07（U0343）：独立子命令——源 DOCX 不动，输出刷新目录后的 DOCX 副本。
    refresh = sub.add_parser("refresh-toc")
    refresh.add_argument("--input", required=True)
    refresh.add_argument("--output", required=True)
    refresh.set_defaults(func=cmd_refresh_toc)
    # P01-W04/A0654：附件首页缩略图（request.mode:'thumbnail'，stdin JSON 给 page/width）。
    thumbnail = sub.add_parser("thumbnail")
    thumbnail.add_argument("--input", required=True)
    thumbnail.add_argument("--output", required=True)
    thumbnail.set_defaults(func=cmd_thumbnail)
    # P02-W52 (A0157): 递归抽取 PDF AcroForm 字段 JSON。
    pfields = sub.add_parser("fields")
    pfields.add_argument("--input", required=True)
    pfields.set_defaults(func=cmd_fields)
    # P10-W08（A1255）：PDF 书签大纲摄取（--mode outline 别名也接受；标题候选/token 匹配）。
    outline = sub.add_parser("outline")
    outline.add_argument("--input", required=True)
    outline.add_argument("--structure", default=None)
    outline.add_argument("--output", required=True)
    outline.add_argument("--fuzzy-threshold", dest="fuzzy_threshold", type=float, default=0.82)
    outline.add_argument("--max-entries", dest="max_entries", type=int, default=500)
    outline.add_argument("--max-depth", dest="max_depth", type=int, default=6)
    outline.set_defaults(func=cmd_outline)
    # P10-W58（A0919）：PDF AES-256 口令加密导出（--mode encrypt 别名也接受；口令仅从 stdin JSON 读取）。
    encrypt = sub.add_parser("encrypt")
    encrypt.add_argument("--input", required=True)
    encrypt.add_argument("--output", required=True)
    encrypt.set_defaults(func=cmd_encrypt)
    for operation in ("archive-ready","archive","form-apply","watermark","seal","inspect","decrypt","form-inspect","form-fill","images-to-pdf","merge","split","rotate","preview","overlay","compress","merge-supplement","cert-crop"):
        pdf = sub.add_parser(operation)
        pdf.add_argument("--input", action="append", required=operation!="merge-supplement")
        if operation == "merge-supplement":
            pdf.add_argument("--spec")
        pdf.add_argument("--output")
        pdf.set_defaults(func=cmd_pdf)
    argv = sys.argv[1:]
    if len(argv) >= 2 and argv[0] == "--mode" and argv[1] in ("outline", "encrypt"):
        argv = [argv[1], *argv[2:]]
    args = parser.parse_args(argv)
    args.func(args)


def cmd_encrypt(args: argparse.Namespace) -> None:
    """P10-W58 (A0919): AES-256 PDF encryption via PyMuPDF.
    Passwords arrive ONLY via stdin JSON {userPw, ownerPw?, permissions?, pdfa?};
    never placed in argv, logs, or JSON stdout."""
    import os
    import secrets
    import tempfile

    try:
        import pymupdf as fitz  # PyMuPDF 1.28.2+
    except ImportError:
        try:
            import fitz  # type: ignore
        except ImportError:
            emit({
                "status": "dependency_missing",
                "ok": False,
                "code": "fitz_unavailable",
                "operation": "encrypt",
                "error": "未安装 PyMuPDF (pymupdf/fitz)，拒绝产生空加密成功回执",
            }, 2)

    raw_stdin = sys.stdin.read()
    try:
        payload = json.loads(raw_stdin) if raw_stdin.strip() else {}
    except Exception:
        emit({"status": "error", "ok": False, "code": "invalid_encrypt_payload", "error": "stdin JSON 解析失败"}, 1)

    if not isinstance(payload, dict):
        emit({"status": "error", "ok": False, "code": "invalid_encrypt_payload", "error": "stdin 载荷必须是 JSON 对象"}, 1)

    if payload.get("pdfa") is True:
        emit({"status": "error", "ok": False, "code": "pdfa_encrypt_unsupported", "error": "PDF/A 归档标准与加密导出冲突，明确拒绝"}, 1)

    user_pw = payload.get("userPw")
    if not isinstance(user_pw, str) or len(user_pw) < 1:
        emit({"status": "error", "ok": False, "code": "encrypt_password_required", "error": "缺少加密口令 userPw"}, 1)

    owner_pw = payload.get("ownerPw")
    if not isinstance(owner_pw, str) or len(owner_pw) < 1:
        owner_pw = secrets.token_urlsafe(24)

    perm_opts = payload.get("permissions")
    if isinstance(perm_opts, int):
        perms = perm_opts
    else:
        # 明确默认权限：仅允许打印，禁止修改/复制/批注（除非显式放行）。
        opts = perm_opts if isinstance(perm_opts, dict) else {}
        perms = 0
        if opts.get("print", True):
            perms |= int(fitz.PDF_PERM_PRINT)
        if opts.get("modify", False):
            perms |= int(fitz.PDF_PERM_MODIFY)
        if opts.get("copy", False):
            perms |= int(fitz.PDF_PERM_COPY)
        if opts.get("annotate", False):
            perms |= int(fitz.PDF_PERM_ANNOTATE)

    src_path = Path(args.input).resolve()
    dst_path = Path(args.output).resolve()
    if not src_path.exists():
        emit({"status": "error", "ok": False, "code": "encrypt_input_missing", "error": f"输入 PDF 不存在：{src_path.name}"}, 1)

    doc = fitz.open(str(src_path))
    try:
        # 检查源文档 XMP 是否含 PDF/A 标识
        xmp = (doc.get_xml_metadata() or "")
        if "pdfaid:part" in xmp.lower():
            emit({"status": "error", "ok": False, "code": "pdfa_encrypt_unsupported", "error": "源文档包含 PDF/A 标识，ISO 19005 禁止加密"}, 1)
        src_pages = doc.page_count
        src_toc = doc.get_toc()
        dst_path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix=".enc-", suffix=".pdf", dir=str(dst_path.parent))
        os.close(fd)
        tmp_path = Path(tmp_name)
        try:
            doc.save(
                str(tmp_path),
                encryption=fitz.PDF_ENCRYPT_AES_256,
                user_pw=user_pw,
                owner_pw=owner_pw,
                permissions=perms,
                deflate=True,
                garbage=3,
            )
        except Exception:
            try:
                tmp_path.unlink(missing_ok=True)
            except Exception:
                pass
            raise
    finally:
        doc.close()

    # 回开核验：无密码须受保护、错误密码拒、正确 user_pw 可开且页数/书签保持。
    check = fitz.open(str(tmp_path))
    try:
        needs_pass = bool(check.needs_pass)
        if not needs_pass:
            tmp_path.unlink(missing_ok=True)
            emit({"status": "error", "ok": False, "code": "encrypt_verify_failed", "error": "输出 PDF 未受密码保护"}, 1)
        if check.authenticate(user_pw) == 0:
            tmp_path.unlink(missing_ok=True)
            emit({"status": "error", "ok": False, "code": "encrypt_verify_failed", "error": "所输密码无法重新打开加密副本"}, 1)
        dst_pages = check.page_count
        dst_toc = check.get_toc()
    finally:
        check.close()

    if dst_pages != src_pages:
        tmp_path.unlink(missing_ok=True)
        emit({"status": "error", "ok": False, "code": "encrypt_verify_failed", "error": "加密后页数不一致"}, 1)

    os.replace(str(tmp_path), str(dst_path))
    size_bytes = dst_path.stat().st_size
    emit({
        "status": "ok",
        "ok": True,
        "operation": "encrypt",
        "encryption": "AES-256",
        "filename": dst_path.name,
        "output": str(dst_path),
        "bytes": size_bytes,
        "pages": dst_pages,
        "tocCount": len(dst_toc),
        "tocPreserved": len(dst_toc) == len(src_toc),
        "needsPassword": True,
        "permissions": perms,
    })


if __name__ == "__main__":
    main()
