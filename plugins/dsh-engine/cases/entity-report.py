"""Decode an agent's tabular report on stdin. No files, formulas or network."""
import csv
import io
import json
import sys
import zipfile


def records(kind, data):
    if kind == "xlsx":
        from openpyxl import load_workbook
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            if sum(e.file_size for e in z.infolist()) > 64 * 1024 * 1024:
                raise ValueError("工作簿过大")
        wb = load_workbook(io.BytesIO(data), read_only=True, keep_links=False)
        try:
            for row in wb.active.iter_rows():
                if any(c.data_type == "f" for c in row):
                    raise ValueError("请先将公式转换为文本")
                yield [str(c.value or "").strip() for c in row]
        finally:
            wb.close()
    else:
        if kind == "pdf":
            import pypdfium2 as pdf
            with pdf.PdfDocument(data) as doc:
                if len(doc) > 200:
                    raise ValueError("报告超过 200 页")
                pages = []
                for page in doc:
                    text = page.get_textpage()
                    pages.append(text.get_text_bounded())
                    text.close()
                    page.close()
                content = "\n".join(pages)
        else:
            content = data.decode("utf-8-sig")
        first = content.splitlines()[0]
        sep = next((s for s in ("\t", "|", ",") if s in first), ",")
        for row in csv.reader(io.StringIO(content), delimiter=sep, strict=True):
            yield [v.strip() for v in row]


def parse():
    rows = records(sys.argv[1], sys.stdin.buffer.read())
    header = next(rows)
    if not set(header).intersection({"name", "clientId", "registrationNo"}) or len(set(header)) != len(header):
        raise ValueError("需要唯一表头及主体信息")
    result = []
    for row in rows:
        if not any(row) or row == header:
            continue
        if len(row) != len(header) or len(result) >= 2000:
            raise ValueError("列数不符或超过 2000 条")
        result.append(dict(zip(header, row)))
    if not result:
        raise ValueError("报告没有可读行")
    return result


if __name__ == "__main__":
    print(json.dumps(parse()))
