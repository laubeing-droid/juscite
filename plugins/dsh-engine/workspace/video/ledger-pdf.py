import base64
import json
import sys
from io import BytesIO
from pathlib import Path

import pypdfium2 as pdfium
from PIL import Image
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas


def render(job):
    columns, rows = {1: (1, 1), 2: (1, 2), 4: (2, 2), 6: (2, 3), 9: (3, 3)}[job["grid"]]
    pdfmetrics.registerFont(TTFont("Ledger", str(Path(sys.executable).resolve().parents[2] /
                                                 "office-fonts/NotoSerifSC-Regular.ttf")))
    output = BytesIO()
    canvas = Canvas(output, pagesize=A4, pageCompression=1)
    width, height = A4
    w, h = (width - 48) / columns, (height - 80) / rows
    frames = job["frames"]
    captions = []
    for i, frame in enumerate(frames):
        cell = i % job["grid"]
        if cell == 0:
            if i:
                canvas.showPage()
            canvas.setFont("Ledger", 10)
            canvas.drawString(24, height - 25, "聊天录屏画面 · " + job["jobId"] + " · 快照 " + job["snapshotId"])
            canvas.drawString(24, 18, "录屏时间不代表发送时间，内容与身份待核。")
            canvas.drawRightString(width - 24, 18, str(i // job["grid"] + 1))
        x = 24 + cell % columns * w
        y = height - 40 - (cell // columns + 1) * h
        raw = BytesIO(base64.b64decode(frame["image"], validate=True))
        with Image.open(raw) as img:
            img.verify()
        raw.seek(0)
        canvas.drawImage(ImageReader(raw), x + 3, y + 21, w - 6, h - 24, preserveAspectRatio=True)
        label = "图 " + str(i + 1) + "  " + str(frame["timeMs"]) + " ms"
        captions.append(label)
        canvas.setFont("Ledger", 9)
        canvas.drawCentredString(x + w / 2, y + 6, label)
    canvas.save()
    data = output.getvalue()
    with pdfium.PdfDocument(data) as doc:
        if not frames or len(doc) != (len(frames) + job["grid"] - 1) // job["grid"]:
            raise ValueError("ledger_page_count")
        for n in range(len(doc)):
            page = doc[n]
            text = page.get_textpage().get_text_bounded()
            labels = captions[n * job["grid"]:(n + 1) * job["grid"]]
            if any(label.replace(" ", "") not in text.replace(" ", "") for label in labels):
                raise ValueError("ledger_caption")
        return dict(pages=len(doc), captions=captions, contentBase64=base64.b64encode(data).decode())


print(json.dumps(render(json.load(sys.stdin))))
