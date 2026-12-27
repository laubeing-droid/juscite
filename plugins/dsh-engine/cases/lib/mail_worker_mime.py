"""MIME, S/MIME, attachment, and outbound DOCX sanitization helpers for mail-worker.py."""
import base64
from datetime import timezone
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import getaddresses, parsedate_to_datetime
from html.parser import HTMLParser
import os
import re
import subprocess
import tempfile

MAX_MAIL_BYTES = 64 * 1024 * 1024
MAX_SMIME_DEPTH = 4


class TextOnly(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.hidden += 1
        if tag in ("p", "div", "br", "li", "tr"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self.hidden:
            self.hidden -= 1

    def handle_data(self, value):
        if not self.hidden:
            self.parts.append(value)


def addresses(value):
    if not isinstance(value, str) or "\r" in value or "\n" in value:
        raise ValueError("invalid_address")
    if not value.strip():
        return []
    result = [addr for _, addr in getaddresses([value])]
    if any(not addr or "@" not in addr or any(c.isspace() for c in addr) for addr in result):
        raise ValueError("invalid_address")
    return result


def attachment_bytes(item):
    content = item.get_payload(decode=True)
    if content is None and item.get_content_type() == "message/rfc822":
        content = b"\n".join(v.as_bytes(policy=policy.SMTP) for v in item.get_payload())
    return content or b""


def openssl_command(root=None):
    root = root or os.environ.get("JUSCITE_OPENSSL_ROOT", "")
    exe = "openssl.exe" if os.name == "nt" else "openssl"
    if not root:
        base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        for _ in range(6):
            candidate = os.path.join(base, "packaging", "assets-src", "office-runtime", "openssl")
            if os.path.isfile(os.path.join(candidate, exe)):
                root = candidate
                break
            base = os.path.dirname(base)
    if not root:
        return None
    cmd = os.path.join(root, exe)
    return cmd if os.path.isfile(cmd) else None


def cms_verify(data, root=None):
    command = openssl_command(root)
    if not command:
        return None, "cms_decoder_unavailable"
    with tempfile.TemporaryDirectory() as folder:
        source = os.path.join(folder, "outer.p7m")
        with open(source, "wb") as handle:
            handle.write(data)
        for index, options in enumerate((["-noverify"], [])):
            inner = os.path.join(folder, "inner-%d.eml" % index)
            try:
                outcome = subprocess.run(
                    [command, "cms", "-verify", "-inform", "DER", *options, "-in", source, "-out", inner],
                    capture_output=True, timeout=30, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
            except (OSError, subprocess.TimeoutExpired):
                return None, "cms_decoder_unavailable" if index == 0 else "cms_verify_failed"
            if outcome.returncode == 0:
                with open(inner, "rb") as handle:
                    return handle.read(), None
    return None, "cms_verify_failed"


def smime_part(message):
    for item in message.walk():
        if item.get_content_type() == "application/pkcs7-mime" and not item.is_multipart():
            return item
    return None


def part_paths(root):
    paths = {}

    def visit(item, path):
        paths[id(item)] = path
        if item.is_multipart():
            for idx, child in enumerate(item.get_payload()):
                visit(child, f"{path}.{idx}")

    visit(root, "0")
    return paths


def attachment_leaves(body):
    leaves, paths = [], part_paths(body)

    def visit(item, attached=False):
        kind = item.get_content_type()
        signature = kind in ("application/pgp-signature", "application/pkcs7-signature", "application/x-pkcs7-signature")
        opaque = kind in ("application/pkcs7-mime", "application/x-pkcs7-mime")
        if (attached or item.is_attachment() or opaque or signature) and (not item.is_multipart() or item.get_content_maintype() == "message"):
            content = attachment_bytes(item)
            entry = dict(index=len(leaves), name=item.get_filename() or "附件", content_type=kind,
                         partPath=paths.get(id(item), ""), bytes=len(content), content=content)
            if signature:
                entry["verified"] = False
            if opaque:
                entry.update(opaque=True, verified=False, note="未解密，保留原包装")
            leaves.append(entry)
        if item.is_multipart():
            attached_ids = {id(p) for p in item.iter_attachments()}
            for part in item.iter_parts():
                visit(part, id(part) in attached_ids)

    visit(body)
    return leaves


def plain_parse(raw, headers, parts=None):
    body = parts if parts is not None else headers
    part = body.get_body(preferencelist=("plain",))
    if part:
        text = part.get_content()
    else:
        html = body.get_body(preferencelist=("html",))
        reader = TextOnly()
        reader.feed(html.get_content() if html else "")
        text = "".join(reader.parts)
    attachments = [{k: v for k, v in e.items() if k != "content"} for e in attachment_leaves(body)]
    header_date = None
    if headers.get("Date"):
        try:
            dt = parsedate_to_datetime(str(headers["Date"]))
            if dt.tzinfo is not None:
                header_date = dt.astimezone(timezone.utc).isoformat()
        except (ValueError, TypeError, OverflowError):
            header_date = None
    refs = re.findall(r"<[^<>\s]+>", " ".join(str(v) for v in headers.get_all("References", [])))
    reply = re.findall(r"<[^<>\s]+>", str(headers.get("In-Reply-To", "")))
    defects = [type(v).__name__ for v in headers.defects] + ([type(v).__name__ for v in parts.defects] if parts is not None else [])
    return {
        "subject": str(headers.get("Subject", "")), "from": str(headers.get("From", "")), "to": str(headers.get("To", "")),
        "cc": str(headers.get("Cc", "")), "message_id": str(headers.get("Message-ID", "")), "references": refs, "in_reply_to": reply,
        "date_header": str(headers.get("Date", "")), "header_date": header_date, "text": text, "attachments": attachments,
        "raw_base64": base64.b64encode(raw).decode("ascii"), "mime_defects": defects,
    }


def parse_message(message, raw, depth, root=None):
    signed = smime_part(message)
    if signed is None:
        return plain_parse(raw, message)
    if str(signed.get_param("smime-type", "") or "") in ("enveloped-data", "encrypted-data"):
        res = plain_parse(raw, message)
        res["parse_error"] = "unsupported_encrypted"
        return res
    if depth >= MAX_SMIME_DEPTH:
        return plain_parse(raw, message)
    inner, error = cms_verify(attachment_bytes(signed), root)
    if error:
        res = plain_parse(raw, message)
        res["parse_error"] = error if error == "cms_decoder_unavailable" else "cms_verify_failed"
        return res
    inner_message = BytesParser(policy=policy.default).parsebytes(inner)
    res = plain_parse(raw, message, parts=inner_message)
    res["signatureIntegrity"], res["certificateTrust"] = "valid", "unknown"
    return res


def parse_mail(raw, depth=0, root=None):
    if len(raw) > MAX_MAIL_BYTES:
        raise ValueError("mail_too_large")
    return parse_message(BytesParser(policy=policy.default).parsebytes(raw), raw, depth, root)


def parts_tree(raw, root=None):
    message = BytesParser(policy=policy.default).parsebytes(raw)
    signed = smime_part(message)
    if signed is not None and str(signed.get_param("smime-type", "") or "") not in ("enveloped-data", "encrypted-data"):
        inner, error = cms_verify(attachment_bytes(signed), root)
        if not error:
            return BytesParser(policy=policy.default).parsebytes(inner)
    return message


def compose(request):
    source = request["message"]
    sender = addresses(source["from"])
    to, cc, bcc = (addresses(source.get(k, "")) for k in ("to", "cc", "bcc"))
    if len(sender) != 1 or not to + cc + bcc:
        raise ValueError("invalid_address")
    message = EmailMessage(policy=policy.SMTP)
    for header, key in (("Reply-To", "reply_to"), ("From", "from"), ("To", "to"), ("Cc", "cc"), ("Subject", "subject"), ("Message-ID", "message_id"), ("Date", "date_header")):
        value = source.get(key, "")
        if "\r" in value or "\n" in value:
            raise ValueError("invalid_header")
        if value:
            message[header] = value
    if source.get("references"):
        message["References"] = " ".join(source["references"])
    if source.get("in_reply_to"):
        message["In-Reply-To"] = source["in_reply_to"]
    message.set_content(source["text"], subtype="plain", charset="utf-8", cte="base64")
    if source.get("html"):
        message.add_alternative(source["html"], subtype="html", charset="utf-8", cte="base64")
    for item in source.get("attachments", []):
        content = base64.b64decode(item["base64"], validate=True)
        if len(content) > MAX_MAIL_BYTES:
            raise ValueError("mail_too_large")
        ctype = item.get("content_type", "application/octet-stream").split("/", 1)
        if len(ctype) != 2:
            raise ValueError("invalid_attachment")
        message.add_attachment(content, maintype=ctype[0], subtype=ctype[1], filename=item["name"])
    recipients = list(dict.fromkeys(to + cc + bcc))
    utf8 = any(not v.isascii() for v in sender + recipients)
    raw = message.as_bytes(policy=policy.SMTP.clone(utf8=utf8))
    return {
        **parse_mail(raw), "envelope_from": sender[0], "recipients": recipients, "bcc": source.get("bcc", ""),
        "requires_smtputf8": utf8, "address_lists": {"to": to, "cc": cc, "bcc": bcc, "reply_to": addresses(source.get("reply_to", ""))},
    }


def outbound_copy(encoded):
    import io
    import zipfile
    from xml.etree import ElementTree as ET

    source, result = io.BytesIO(base64.b64decode(encoded, validate=True)), io.BytesIO()
    with zipfile.ZipFile(source) as archive, zipfile.ZipFile(result, "w", zipfile.ZIP_DEFLATED) as target:
        if sum(i.file_size for i in archive.infolist()) > MAX_MAIL_BYTES:
            raise ValueError("mail_too_large")
        for item in archive.infolist():
            name = item.filename
            if name.startswith(("docProps/", "customXml/")):
                continue
            if name.startswith(("word/comments", "word/embeddings/", "word/people", "word/vbaProject", "_xmlsignatures/")):
                raise ValueError("review_required")
            data = archive.read(item)
            if name.endswith((".xml", ".rels")):
                if b"<!DOCTYPE" in data:
                    raise ValueError("invalid_attachment")
                root = ET.fromstring(data)
                if name.endswith(".rels") or name == "[Content_Types].xml":
                    changed = False
                    for child in list(root):
                        link = child.get("Target", child.get("PartName", "")).lstrip("/")
                        if link.startswith(("docProps/", "customXml/", "../customXml/")):
                            root.remove(child)
                            changed = True
                        elif child.get("TargetMode") == "External" and not child.get("Type", "").endswith("/hyperlink"):
                            raise ValueError("review_required")
                    if changed:
                        data = ET.tostring(root, encoding="utf-8", xml_declaration=True)
                elif any(e.tag.split("}")[-1] in ("ins", "del", "moveFrom", "moveTo", "vanish", "commentReference", "dataBinding") for e in root.iter()):
                    raise ValueError("review_required")
            target.writestr(name, data)
    return {"base64": base64.b64encode(result.getvalue()).decode("ascii")}
