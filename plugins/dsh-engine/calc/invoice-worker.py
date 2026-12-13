# invoice-github 2dac8adb (MIT) app/domain/money.py and app/adapters/providers/rule_provider.py.
# Juscite adapts XML aliases and field traversal for per-line provenance, multiple attachments and guarded containers.
"""金额值对象：内部 Decimal，落库为整数最小货币单位（分）。

- 所有金额计算先经 Decimal 归一化（从 str 构造，杜绝浮点）；
- 入库统一整数分；跨系统边界（旧账套 REAL、外部 CSV）在适配器层转换。
"""
from __future__ import annotations

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

_SUBUNIT = Decimal(100)


class MoneyError(ValueError):
    pass


def parse_decimal(value) -> Decimal:
    """把 str/int/Decimal 转成 Decimal；float 通过 repr 保守转换。"""
    if isinstance(value, Decimal):
        return value
    if isinstance(value, float):
        value = repr(value)
    try:
        d = Decimal(str(value))
    except (InvalidOperation, ValueError) as e:
        raise MoneyError(f"金额格式不正确:{value!r}") from e
    if not d.is_finite():
        raise MoneyError(f"金额不是有限数:{value!r}")
    return d


def to_minor(value, subunit: int = 100) -> int:
    """金额 → 最小货币单位整数，四舍五入到分。"""
    d = parse_decimal(value)
    minor = (d * Decimal(subunit)).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    return int(minor)


def from_minor(minor: int, subunit: int = 100) -> Decimal:
    return Decimal(int(minor)) / Decimal(subunit)


class Money:
    """金额值对象：携带币种与最小单位整数。"""

    __slots__ = ("minor", "currency", "_subunit")

    def __init__(self, value, currency: str = "CNY", subunit: int = 100):
        self.minor = to_minor(value, subunit)
        self.currency = currency or "CNY"
        self._subunit = int(subunit)

    @classmethod
    def from_minor(cls, minor: int, currency: str = "CNY", subunit: int = 100):
        obj = cls.__new__(cls)
        obj.minor = int(minor)
        obj.currency = currency or "CNY"
        obj._subunit = int(subunit)
        return obj

    @property
    def decimal(self) -> Decimal:
        return from_minor(self.minor, self._subunit)


import sys, re, json, io, base64, zipfile
from datetime import date
import xml.etree.ElementTree as ET

LIMIT = 20 * 1024**2

_XML_SKIP_SUBTREES = ("Items", "Item", "Goods", "LineItems", "InvoiceLine",
                      "Line")
_XML_ALIASES = {
    "number": ("InvoiceNo", "InvoiceNumber", "FPHM", "Number"),
    "code": ("InvoiceCode", "FPDM", "fpdm", "Code"),
    "date": ("InvoiceIssueDate", "IssueDate", "InvoiceDate", "KPRQ",
             "BillingDate"),
    "seller_name": ("SellerName", "SellerCompanyName", "SellerPartyName",
                    "XSFMC", "Name", "CompanyName"),
    "seller_tax_no": ("SellerTaxID", "SellerTaxNo", "SellerIdentifier",
                      "XSFNSRSBH", "TaxID", "TaxNo"),
    "buyer_name": ("BuyerName", "BuyerCompanyName", "BuyerPartyName",
                   "GMFMC", "Name", "CompanyName"),
    "buyer_tax_no": ("BuyerTaxID", "BuyerTaxNo", "BuyerIdentifier",
                     "GMFNSRSBH", "TaxID", "TaxNo"),
    "amount": ("Amount", "PretaxAmount", "KPHJJE", "NetAmount",
               "ExcludingTaxAmount", "AmountExcludingTax"),
    "tax_amount": ("TaxAmount", "TotalTaxAmount", "HJSE"),
    "total_amount": ("TotalAmount", "AmountWithTax", "JSHJ", "GrossAmount",
                     "AmountIncludingTax", "TotalAmountWithTax"),
    "tax_rate": ("TaxRate", "SL", "Rate"),
    "invoice_type_name": ("InvoiceTypeName", "InvoiceType", "PiaoLei",
                          "TypeName"),
}


def _iter_no_subtrees(root) -> list:
    """文档序遍历但跳过行明细子树（金额汇总取汇总区，不误读行金额）。"""
    out = []
    stack = list(reversed(list(root)))
    while stack:
        el = stack.pop()
        tag = el.tag.split("}")[-1]
        if tag in _XML_SKIP_SUBTREES:
            continue
        out.append(el)
        stack.extend(reversed(list(el)))
    return out


def _xml_text(el) -> str:
    return (el.text or "").strip()



def tag(node):
    return node.tag.rsplit("}", 1)[-1]


def root_of(data):
    if data.startswith((b'\xff\xfe', b'\xfe\xff')):
        text = data.decode("utf-16")
    else:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("gb18030")
    if re.search(r"<!DOCTYPE|<!ENTITY", text, re.I):
        raise ValueError("invoice_unsafe_xml")
    try:
        return ET.fromstring(text)
    except ET.ParseError as exc:
        raise ValueError("invoice_invalid_xml") from exc


def cents(text):
    if not re.fullmatch(r"[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?", text) or len(text)>22:
        raise ValueError("invoice_invalid_amount")
    return Money(text.replace(",","")).minor


def parse_invoice_xml(root, member):
    nodes = _iter_no_subtrees(root)
    provenance = {}

    def field(key, elements=nodes, names=None, prefix=""):
        tags = names or _XML_ALIASES[key]
        found = [(tag(n),_xml_text(n)) for n in elements if tag(n) in tags and _xml_text(n)]
        if len(set(v for _, v in found))>1:
            raise ValueError("invoice_ambiguous_"+key)
        if not found:
            return ""
        provenance[prefix+key] = found[0][0]
        return found[0][1]

    out = {key:field(key) for key in ("number","date","code","invoice_type_name")}
    for side,containers in (("seller",("Seller","SellerParty","卖方")),("buyer",("Buyer","BuyerParty","买方"))):
        group = [child for el in nodes if tag(el) in containers for child in el.iter()]
        for part in ("name","tax_no"):
            key = side+"_"+part
            out[key] = field(key, group) if group else field(key,nodes,_XML_ALIASES[key][:4])
    for key in ("number","date","seller_name","buyer_name"):
        if not out[key]:
            raise ValueError("invoice_missing_"+key)
    try:
        out["date"] = date.fromisoformat(out["date"].replace("/","-")).isoformat()
    except ValueError as exc:
        raise ValueError("invoice_invalid_date") from exc
    def amount(key):
        value = field(key)
        if not value:
            raise ValueError("invoice_missing_"+key)
        return cents(value)
    net,tax,total = map(amount,("amount","tax_amount","total_amount"))
    issues = [] if net+tax==total else ["价税合计不平"]
    lines = []
    for node in root.iter():
        if tag(node) not in ("Item","Line","InvoiceLine","GoodsItem"):
            continue
        fields = list(node.iter())
        prefix = "line"+str(len(lines)+1)+"/"
        def item(key,aliases=None):
            return field(key,fields,aliases,prefix)
        price,levy = item("amount"),item("tax_amount")
        lines.append({"name":item("name",("Description","ItemName","GoodsName","Name","XMMC")),
                      "quantity":item("quantity",("Quantity","XMSL")),
                      "netCents":str(cents(price)) if price else None,
                      "taxCents":str(cents(levy)) if levy else None,
                      "rate":item("tax_rate")})
    for key,expected in (("netCents",net),("taxCents",tax)):
        if lines and (any(row[key] is None for row in lines) or sum(int(row[key]) for row in lines)!=expected):
            issues.append("明细金额缺失或不平："+key)
    if not lines:
        out["rate"]=field("tax_rate")
    out.update(netCents=str(net),taxCents=str(tax),amountCents=str(total),lines=lines,
               member=member,nodes=provenance,issues=issues,signature="UNKNOWN",taxCheck="UNKNOWN")
    return out


def extract_ofd_invoice_xml(data):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        members = archive.infolist()
        if len(members)>1024 or sum(m.file_size for m in members)>LIMIT*4:
            raise ValueError("invoice_zip_limit")
        if "OFD.xml" not in archive.namelist() or tag(root_of(archive.read("OFD.xml")))!="OFD":
            raise ValueError("invoice_invalid_ofd")
        for index,info in enumerate(members):
            if info.filename.lower().endswith(".xml") and info.filename!="OFD.xml":
                if info.file_size>LIMIT:
                    raise ValueError("invoice_too_large")
                yield f"{index}:{info.filename}",archive.read(info)


def extract_pdf_text(pdf):
    if not len(pdf):
        return ""
    page=pdf[0]
    try:
        text=page.get_textpage()
        return text.get_text_range(count=min(1500,text.count_chars())) if text.count_chars() else ""
    finally:
        page.close()


def extract_pdf_embedded_xml(data):
    import pypdfium2 as pdfium
    try:
        with pdfium.PdfDocument(data) as pdf:
            if pdf.count_attachments()>128:
                raise ValueError("invoice_attachment_limit")
            total=0
            for index in range(pdf.count_attachments()):
                item=pdf.get_attachment(index)
                name=item.get_name()
                if name.lower().endswith(".xml"):
                    size=pdfium.raw.FPDFAttachment_GetFile
                    from ctypes import c_ulong, byref
                    length=c_ulong()
                    if not size(item,None,0,byref(length)):
                        raise ValueError("invoice_invalid_attachment")
                    total+=length.value
                    if length.value>LIMIT or total>LIMIT*4:
                        raise ValueError("invoice_too_large")
                    yield f"{index}:{name}", bytes(item.get_data())
            if not total:
                raise ValueError("invoice_text_only" if extract_pdf_text(pdf) else "invoice_xml_missing")
    except pdfium.PdfiumError as exc:
        raise ValueError("invoice_invalid_pdf") from exc


def main():
    request=json.load(sys.stdin)
    data=base64.b64decode(request["base64"],validate=True)
    if len(data)>LIMIT:
        raise ValueError("invoice_too_large")
    name=request["filename"].lower()
    if name.endswith(".xml"):
        entries=[("XML",data)]
    elif name.endswith(".ofd"):
        if not data.startswith(b"PK\x03\x04") or not zipfile.is_zipfile(io.BytesIO(data)):
            raise ValueError("invoice_invalid_ofd")
        entries=extract_ofd_invoice_xml(data)
    elif name.endswith(".pdf") and data.startswith(b"%PDF-"):
        entries=extract_pdf_embedded_xml(data)
    else:
        raise ValueError("invoice_type_invalid")
    drafts=[]
    for name,content in entries:
        root=root_of(content)
        if tag(root).lower() in ("invoice","einvoice","digitalinvoice"):
            drafts.append(parse_invoice_xml(root,name))
    if not drafts:
        raise ValueError("invoice_schema_unsupported")
    print(json.dumps({"drafts":drafts},ensure_ascii=False))


if __name__=="__main__":
    try:
        main()
    except (ValueError,zipfile.BadZipFile,RuntimeError) as error:
        print(json.dumps({"error":str(error) if str(error).startswith("invoice_") else "invoice_parse_failed"}))
        raise SystemExit(1)

