import copy
import io
import os
import sys
import multiprocessing
from concurrent import futures
from enum import Enum
from pathlib import Path
from pikepdf import Pdf
from reportlab.pdfgen import canvas

# P01-W15 局部适配（来源 docassemble marisol/marisol.py；来源登记见同目录
# LICENSE.txt 与 legal_document_formatting/SOURCE.md / PROVENANCE.md）：
#   1) 页坐标改用实际 CropBox/rotation（原实现取 MediaBox 右上 (w,h) 且忽略
#      CropBox 原点与 /Rotate，旋转页/非零 CropBox 页会落到错误角）；
#   2) 编号字体改用随包 NotoSansSC（中文前缀不再走默认 Helvetica 丢字）；
#   3) 原 None 默认参数补为显式默认值（area=BOTTOM_RIGHT、偏移 15、字号 12）。
BATES_FONT_NAME = "JusciteBatesSans"
DEFAULT_AREA = "BOTTOM_RIGHT"
DEFAULT_OFFSET_HORIZONTAL = 15.0
DEFAULT_OFFSET_VERTICAL = 15.0
DEFAULT_FONT_SIZE = 12.0
BATES_FONT_FILENAMES = ("NotoSansSC-Regular.ttf",)


def bates_font_candidates() -> list:
    candidates = []
    for key in ("JUSCITE_BATES_FONT", "JUSCITE_BUNDLED_SANS_FONT"):
        value = os.environ.get(key, "").strip()
        if value:
            candidates.append(Path(value).expanduser())
    for name in BATES_FONT_FILENAMES:
        here = Path(__file__).resolve()
        for parent in here.parents[:8]:
            candidates.append(parent / "plugins" / "dsh-engine" / "docs" / "client" / "vendor" / "onlyoffice" / "fonts" / name)
            candidates.append(parent / "office-fonts" / name)
            candidates.append(parent / "resources" / "office-fonts" / name)
            candidates.append(parent / "resources" / "plugins" / "dsh-engine" / "docs" / "client" / "vendor" / "onlyoffice" / "fonts" / name)
        exe_parents = Path(sys.executable).resolve().parents
        for parent in exe_parents[:4]:
            candidates.append(parent / "office-fonts" / name)
            candidates.append(parent / "plugins" / "dsh-engine" / "docs" / "client" / "vendor" / "onlyoffice" / "fonts" / name)
    return candidates


def register_bates_font() -> str:
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    if BATES_FONT_NAME in pdfmetrics.getRegisteredFontNames():
        return BATES_FONT_NAME
    for candidate in bates_font_candidates():
        try:
            if candidate.is_file() and candidate.stat().st_size > 100_000:
                pdfmetrics.registerFont(TTFont(BATES_FONT_NAME, str(candidate)))
                return BATES_FONT_NAME
        except Exception:
            continue
    raise RuntimeError(
        "Juscite bundled NotoSansSC font is missing; refusing to draw Bates numbers "
        "with Helvetica (Chinese prefixes would lose glyphs)."
    )


def normalize_area(area):
    if isinstance(area, Area):
        return area
    name = str(area if area not in (None, "") else DEFAULT_AREA).strip().upper()
    value = getattr(Area, name, None)
    if value is None:
        raise ValueError("area must be one of TOP_LEFT, TOP_RIGHT, BOTTOM_RIGHT, BOTTOM_LEFT: {}".format(area))
    return value


def _offset(value, default):
    return default if value is None else float(value)


def _font_size(value):
    return DEFAULT_FONT_SIZE if value is None else float(value)


class Area(Enum):
    TOP_LEFT = 0
    TOP_RIGHT = 1
    BOTTOM_RIGHT = 2
    BOTTOM_LEFT = 3


class RedactionStyle(Enum):
    SOLID = ((0, 0, 0), (0, 0, 0), (1, 1, 1))
    OUTLINE = ((0, 0, 0), (1, 1, 1), (0, 0, 0))

    def __init__(self, stroke, fill, text):
        self.stroke = stroke
        self.fill = fill
        self.text = text


class Marisol:

    def __init__(self, prefix="", fill=6, start=1, area=Area.BOTTOM_RIGHT, offset_horizontal=DEFAULT_OFFSET_HORIZONTAL, offset_vertical=DEFAULT_OFFSET_VERTICAL, font_size=DEFAULT_FONT_SIZE):
        """
        Marisol Base Class - A collection of documents to be bates numbered.

        Args:
            prefix (str): Bates number prefix
            fill (int): Length for zero-filling
            start (int): Starting bates number
            area (Area): Area in which to place the bates number.
            offset_horizontal: distance from the left or right edge to place the bates number
            offset_vertical: distance from the top or bottom edge to place the bates number
            font_size: the size of the font for the bates number
        """
        self.prefix = "" if prefix is None else str(prefix)
        self.fill = int(fill if fill is not None else 6)
        self.start = int(start if start is not None else 1)
        self.area = normalize_area(area)

        self.index = 0
        self.number = 0

        self.documents = []
        self.offset_horizontal = _offset(offset_horizontal, DEFAULT_OFFSET_HORIZONTAL)
        self.offset_vertical = _offset(offset_vertical, DEFAULT_OFFSET_VERTICAL)
        self.font_size = _font_size(font_size)
        self.overwrite = False

    def __getitem__(self, key):
        return self.documents[key]

    def __len__(self):
        return len(self.documents)

    def __iter__(self):
        return self

    def __next__(self):
        if self.index >= len(self):
            raise StopIteration
        self.index += 1
        return self.documents[self.index-1]

    def _save_document(self, document):
        """
        Internal method called by thread pool executor.

        Args:
            document (Document):  The document to save.

        Returns:
            (str, bool): The file name saved to and success or failure.
        """
        try:
            filename = document.save(overwrite=self.overwrite)
        except FileExistsError:
            return "EXISTS", False
        else:
            return filename, True

    def append(self, file):
        """
        Add a document to the collection.

        Args:
            file (str or file-like object): PDF file or file name to add.

        Returns:
            marisol.Marisol: The current Marisol instance.
        """
        d = Document(file, self.prefix, self.fill, self.start+self.number, self.area, self.offset_horizontal, self.offset_vertical, self.font_size)
        self.number += len(d)
        self.documents.append(d)
        return self

    def save(self, overwrite=False, threads=None):
        """Save all documents using a thread pool executor

        Args:
            overwrite (bool, optional): Switch to allow overwriting of existing files.
            threads (int, optional): The number of threads to use when processing.  Defaults to the number of cores
                times six.

        Returns:
            list: each file name and true or false indicating success or failure
        """
        self.overwrite = overwrite
        if threads is None:
            threads = max(1, min(multiprocessing.cpu_count() or 1, 8))
        with futures.ThreadPoolExecutor(threads) as executor:
            results = executor.map(self._save_document, self)
        return list(results)


class Document:

    def __init__(self, file, prefix, fill, start, area, offset_horizontal=None, offset_vertical=None, font_size=None):
        """
        Represents a document to be numbered.

        Args:
            file (str): PDF file associated with this document.
            prefix (str): Bates number prefix.
            fill (int): Length to zero-pad number to.
            start (int): Number to start with.
            area (Area): Area on the document where the number should be drawn
            offset_horizontal: distance from the left or right edge to place the bates number
            offset_vertical: distance from the top or bottom edge to place the bates number
            font_size: the size of the font for the bates number
        """
        self.reader = Pdf.open(file)
        self.prefix = "" if prefix is None else str(prefix)
        self.fill = int(fill if fill is not None else 6)
        self.start = copy.copy(int(start if start is not None else 1))
        self.area = normalize_area(area)
        self.offset_horizontal = _offset(offset_horizontal, DEFAULT_OFFSET_HORIZONTAL)
        self.offset_vertical = _offset(offset_vertical, DEFAULT_OFFSET_VERTICAL)
        self.font_size = _font_size(font_size)

        self.overlays = {x: None for x in Area}
        self.overlays[self.area] = BatesOverlay(None, self.area, self.offset_horizontal, self.offset_vertical)

        self.index = 0

        self.pages = []
        for num, page in enumerate(self.reader.pages):
            p = Page(self, page, self.prefix, self.fill, self.start + num, self.font_size)
            self.pages.append(p)

    def __getitem__(self, k):
        return self.pages[k]

    def __len__(self):
        return len(self.reader.pages)

    def __iter__(self):
        return self

    def __next__(self):
        if self.index >= len(self):
            raise StopIteration
        self.index += 1
        return self.pages[self.index-1]

    def __str__(self):
        return "{begin} - {end}".format(begin=self.begin, end=self.end)

    @property
    def begin(self):
        """
        Beginning bates number for this document.

        Returns:
            str: Bates number of the first page of the document.
        """
        num = str(self.start)
        num = num.zfill(self.fill)
        return "{prefix}{num}".format(prefix=self.prefix, num=num)

    @property
    def end(self):
        """
        Ending bates number for the document

        Returns:
            str: Bates number of the last page of the document.
        """
        num = str(self.start+len(self)-1)
        num = num.zfill(self.fill)
        return "{prefix}{num}".format(prefix=self.prefix, num=num)

    def save(self, filename=None, overwrite=False):
        """
        Applies the bates numbers and saves to file.

        Args:
            filename (str): Path where the PDF should be saved.
            overwrite (bool): Switch to allow overwriting of existing files.

        Returns:
            str: Path where the file was saved.

        Raises:
            FileExistsError: When the file already exists and overwrite is not enabled.
        """
        filename = filename or "{begin}.pdf".format(begin=self.begin)

        if os.path.exists(filename) and not overwrite:
            raise FileExistsError("PDF file {} already exists and overwrite is disabled.".format(filename))

        for page in self:
            page.apply()
        self.reader.save(filename)
        return filename

    def add_overlay(self, overlay):
        """
        Add an overlay to the page in addition to the bates stamp.

        Args:
            overlay (Marisol.GenericTextOverlay):  Overlay to apply

        Raises:
            ValueError:  When area is already reserved for Bates Stamp
        """
        area = overlay.area
        if isinstance(self.overlays[area], BatesOverlay):
            raise ValueError("Area {} is already reserved for bates stamp.".format(area))
        self.overlays[area] = overlay
        return self


class Page:

    def __init__(self, document, page, prefix, fill, start, font_size=None):
        """
        Represents a page within a document that will be bates numbered.

        Args:
            document (Marisol.Document):  Parent document
            page (pikepdf.Page): PDF page associated with this page
            prefix (str): Bates number prefix.
            fill (int): Length to zero-pad number to.
            start (int): Number to start with.
            font_size: the size of the font for the bates number
        """
        self.document = document
        self.page = page
        self.prefix = prefix
        self.fill = fill
        self.start = start

        # P01-W15 修复：按实际 CropBox + /Rotate 计算显示尺寸（原实现取 MediaBox
        # 右上 (w,h) 且忽略 CropBox 原点与旋转）。overlay canvas 使用旋转后的
        # 显示尺寸，pikepdf add_overlay 会按显示方向 1:1 叠到页面上。
        crop = [float(value) for value in self.page.cropbox]
        raw_width = max(crop[2] - crop[0], 1.0)
        raw_height = max(crop[3] - crop[1], 1.0)
        rotation = int(getattr(self.page, "rotation", 0) or 0) % 360
        if rotation in (90, 270):
            self.width, self.height = raw_height, raw_width
        else:
            self.width, self.height = raw_width, raw_height
        self.font_size = _font_size(font_size)
        self.font_name = register_bates_font()

        self.canvas_file = io.BytesIO()
        self.canvas = canvas.Canvas(self.canvas_file, pagesize=(self.width, self.height))
        self.canvas.setFont(self.font_name, self.font_size)

        self.redactions = []

    def __str__(self):
        return self.number

    def add_redaction(self, redaction):
        """
        Add a redaction to the page.

        Args:
            redaction (Marisol.Redaction):  Redaction to add to the page.
        """
        position = redaction.position
        size = redaction.size
        if position[0]+size[0] > self.width or position[1]+size[1] > self.height:
            raise OutsideBoundariesError("Redaction with position {} and \
            size {} is outside of page ({},{})".format(position, size, self.width, self.height))
        self.redactions.append(redaction)
        return self

    def apply(self):
        """
        Applies all requested overlays to the page

        Returns:
            bool
        """
        for overlay in self.document.overlays.values():
            if isinstance(overlay, BatesOverlay):
                overlay.text = self.number
                overlay.apply(self.canvas)
            elif isinstance(overlay, GenericTextOverlay):
                overlay.apply(self.canvas)

        for redaction in self.redactions:
            redaction.apply(self.canvas)

        self.canvas.showPage()
        self.canvas.save()

        self.canvas_file.seek(0)
        reader = Pdf.open(self.canvas_file)
        overlay_page = reader.pages[0]
        self.page.add_overlay(overlay_page)
        return True

    @property
    def number(self):
        """
        The bates number for the page.

        Returns:
            str: Bates number.
        """
        num = str(self.start)
        num = num.zfill(self.fill)
        return "{prefix}{num}".format(prefix=self.prefix, num=num)


class GenericTextOverlay:

    def __init__(self, text, area, offset_horizontal=15, offset_vertical=15):
        self.text = text
        self.area = area
        self.offset_horizontal = offset_horizontal
        self.offset_vertical = offset_vertical

    def apply(self, c):
        """
        Applies the bates number to a canvas.

        Args:
             c (canvas.Canvas): canvas to apply the overlay to
        """
        position_left, position_bottom = self.position(c)
        c.drawString(position_left, position_bottom, self.text)

    def position(self, c):
        """
        Get the appropriate position on the page for the current text given an area.

        Args:
            c (canvas.Canvas): Page to get the positioning for

        Returns:
            tuple: the position
        """
        offset_horizontal = _offset(self.offset_horizontal, DEFAULT_OFFSET_HORIZONTAL)
        offset_vertical = _offset(self.offset_vertical, DEFAULT_OFFSET_VERTICAL)
        page_width, page_height = c._pagesize[0], c._pagesize[1]
        if self.area in [Area.TOP_LEFT, Area.TOP_RIGHT]:  # top
            from_bottom = page_height - offset_vertical # down from height of page
        elif self.area in [Area.BOTTOM_LEFT, Area.BOTTOM_RIGHT]:  # bottom
            from_bottom = offset_vertical  # up from bottom of page

        if self.area in [Area.TOP_LEFT, Area.BOTTOM_LEFT]:  # left
            from_left = offset_horizontal
        elif self.area in [Area.TOP_RIGHT, Area.BOTTOM_RIGHT]:  # right
            offset = offset_horizontal  # initial offset
            offset += c.stringWidth(self.text)  # offset for text length
            from_left = page_width - offset

        return from_left, from_bottom


class BatesOverlay(GenericTextOverlay):
    pass


class StaticOverlay(GenericTextOverlay):
    pass


class Redaction:

    def __init__(self, position, size, text=None, style=RedactionStyle.SOLID):
        """

        Args:
            position (tuple): from-left and from-bottom position to draw redaction at in points
            size (tuple): width and height of the redaction in points.
            text (str):
            style (Marisol.RedactionStyle):
        """
        self.position = position
        self.size = size

        # center of the drawn redaction (from-left, from-bottom)
        self.center = (self.position[0]+self.size[0]/2,
                       (self.position[1]+self.size[1]/2)-5.0)

        self.text = text
        self.style = style

    def apply(self, c):
        """
        Apply the redaction to a canvas.

        Args:
            c (Canvas): canvas to apply the redaction to.
        """

        c.setFont("Helvetica", 10)

        c.setStrokeColorRGB(*self.style.stroke)
        c.setFillColorRGB(*self.style.fill)

        c.rect(*self.position+self.size, fill=1)

        if self.text is not None:
            c.setStrokeColorRGB(*self.style.text)
            c.setFillColorRGB(*self.style.text)
            c.drawCentredString(self.center[0], self.center[1], self.text)


class OutsideBoundariesError(ValueError):
    """Raised when an item is drawn outside the page boundaries."""
