"""Cases-owned SMTP/IMAP/MIME worker. Secrets exist only in stdin/memory.

Every socket connection and SMTP/IMAP write asks the parent M21 owner. The
worker never interprets message text as instructions, executes a model, or logs
protocol traffic. Python's standard clients own the actual protocol.
"""
import base64
from datetime import date, timezone
import calendar
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import getaddresses, parsedate_to_datetime
from html.parser import HTMLParser
import imaplib
import ipaddress
import json
import os
import re
import smtplib
import socket
import ssl
import subprocess
import sys
import tempfile

MAX_MAIL_BYTES = 64 * 1024 * 1024
MAX_SMIME_DEPTH = 4
state = {"domain": "", "denied": False, "data_command": False, "payload_attempted": False}


def emit(kind, **values):
    print(json.dumps({"type": kind, **values}, ensure_ascii=False, separators=(",", ":")), flush=True)


def permit():
    if state["denied"]:
        raise PermissionError("policy_blocked")
    emit("gate", domain=state["domain"])
    answer = sys.stdin.readline()
    if not answer or json.loads(answer).get("allowed") is not True:
        state["denied"] = True
        raise PermissionError("policy_blocked")


def audit(event, args):
    if event in ("socket.getaddrinfo", "socket.gethostbyname", "socket.gethostbyaddr", "socket.connect", "smtplib.send", "imaplib.send"):
        permit()
    if event == "smtplib.send":
        data = args[1]
        if state["data_command"]:
            state["payload_attempted"] = True
            state["data_command"] = False
            emit("event", event="smtp_payload_attempt")
        elif not state["payload_attempted"] and data.upper().startswith(b"DATA\r\n"):
            state["data_command"] = True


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
    result = [address for _, address in getaddresses([value])]
    if any(not address or "@" not in address or any(c.isspace() for c in address) for address in result):
        raise ValueError("invalid_address")
    return result


def attachment_bytes(item):
    content = item.get_payload(decode=True)
    if content is None and item.get_content_type() == "message/rfc822":
        content = b"\n".join(value.as_bytes(policy=policy.SMTP) for value in item.get_payload())
    return content or b""


def openssl_command(root=None):
    """随包 OpenSSL 定位：宿主注入 root（openssl_root，插件经 stage 拷贝后相对查找失效）>
    环境变量 JUSCITE_OPENSSL_ROOT > 源码检出树相对查找。找不到返回 None（具名缺组件）。"""
    root = root or os.environ.get("JUSCITE_OPENSSL_ROOT", "")
    if not root:
        base = os.path.dirname(os.path.abspath(__file__))
        for _ in range(6):
            candidate = os.path.join(base, "packaging", "assets-src", "office-runtime", "openssl")
            if os.path.isfile(os.path.join(candidate, "openssl.exe" if os.name == "nt" else "openssl")):
                root = candidate
                break
            base = os.path.dirname(base)
    if not root:
        return None
    command = os.path.join(root, "openssl.exe" if os.name == "nt" else "openssl")
    return command if os.path.isfile(command) else None


def cms_verify(data, root=None):
    """CMS SignedData DER → (内层 MIME 字节, None) 或 (None, 具名错误码)。

    先带 -noverify（不验证书链，只验签名完整性）；非零退出版本回退到不带
    -noverify 再试，仍失败 = 签名损坏（cms_verify_failed），组件不可用 =
    cms_decoder_unavailable。信任面不含在本判定内（certificateTrust 由调用方标 unknown）。
    """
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
                outcome = subprocess.run([command, "cms", "-verify", "-inform", "DER", *options, "-in", source, "-out", inner],
                                         capture_output=True, timeout=30,
                                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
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
            for index, child in enumerate(item.get_payload()):
                visit(child, path + "." + str(index))

    visit(root, "0")
    return paths


def attachment_leaves(body):
    leaves = []
    paths = part_paths(body)

    def visit(item, attached=False):
        kind = item.get_content_type()
        signature = kind in ('application/pgp-signature', 'application/pkcs7-signature', 'application/x-pkcs7-signature')
        opaque = kind in ('application/pkcs7-mime', 'application/x-pkcs7-mime')
        if attached or item.is_attachment() or opaque or signature:
            if not item.is_multipart() or item.get_content_maintype() == 'message':
                content = attachment_bytes(item)
                entry = dict(index=len(leaves), name=item.get_filename() or "附件", content_type=kind,
                             partPath=paths.get(id(item), ""), bytes=len(content), content=content)
                if signature:
                    entry['verified'] = False
                if opaque:
                    entry.update(opaque=True, verified=False, note="未解密，保留原包装")
                leaves.append(entry)
        if item.is_multipart():
            attachments = {id(part) for part in item.iter_attachments()}
            for part in item.iter_parts():
                visit(part, id(part) in attachments)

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
    attachments = [{k: v for k, v in entry.items() if k != 'content'} for entry in attachment_leaves(body)]
    date = None
    if headers.get("Date"):
        try:
            value = parsedate_to_datetime(str(headers["Date"]))
            if value.tzinfo is not None:
                date = value.astimezone(timezone.utc).isoformat()
        except (ValueError, TypeError, OverflowError):
            date = None
    refs = re.findall(r"<[^<>\s]+>", " ".join(str(value) for value in headers.get_all("References", [])))
    reply = re.findall(r"<[^<>\s]+>", str(headers.get("In-Reply-To", "")))
    defects = [type(value).__name__ for value in headers.defects]
    if parts is not None:
        defects += [type(value).__name__ for value in parts.defects]
    return {"subject": str(headers.get("Subject", "")), "from": str(headers.get("From", "")), "to": str(headers.get("To", "")),
            "cc": str(headers.get("Cc", "")), "message_id": str(headers.get("Message-ID", "")), "references": refs, "in_reply_to": reply,
            "date_header": str(headers.get("Date", "")), "header_date": date, "text": text, "attachments": attachments,
            "raw_base64": base64.b64encode(raw).decode("ascii"), "mime_defects": defects}


def parse_message(message, raw, depth, root=None):
    """S/MIME 递归展开：保外层 raw 与 headers；pkcs7-mime 网关包按 smime-type 分派。"""
    signed = smime_part(message)
    if signed is None:
        return plain_parse(raw, message)
    smime_type = str(signed.get_param("smime-type", "") or "")
    if smime_type in ("enveloped-data", "encrypted-data"):
        result = plain_parse(raw, message)
        result["parse_error"] = "unsupported_encrypted"
        return result
    if depth >= MAX_SMIME_DEPTH:
        return plain_parse(raw, message)
    inner, error = cms_verify(attachment_bytes(signed), root)
    if error == "cms_decoder_unavailable":
        result = plain_parse(raw, message)
        result["parse_error"] = error
        return result
    if error:
        result = plain_parse(raw, message)
        result["parse_error"] = "cms_verify_failed"
        return result
    inner_message = BytesParser(policy=policy.default).parsebytes(inner)
    result = plain_parse(raw, message, parts=inner_message)
    result["signatureIntegrity"] = "valid"
    result["certificateTrust"] = "unknown"
    return result


def parse_mail(raw, depth=0, root=None):
    if len(raw) > MAX_MAIL_BYTES:
        raise ValueError("mail_too_large")
    return parse_message(BytesParser(policy=policy.default).parsebytes(raw), raw, depth, root)


def parts_tree(raw, root=None):
    """附件提取树：与 parse_mail 的附件列表同源（解包成功取内层，否则外层原样）。"""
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
    to, cc, bcc = (addresses(source.get(key, "")) for key in ("to", "cc", "bcc"))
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
        content_type = item.get("content_type", "application/octet-stream").split("/", 1)
        if len(content_type) != 2:
            raise ValueError("invalid_attachment")
        message.add_attachment(content, maintype=content_type[0], subtype=content_type[1], filename=item["name"])
    recipients = list(dict.fromkeys(to + cc + bcc))
    utf8 = any(not value.isascii() for value in sender + recipients)
    raw = message.as_bytes(policy=policy.SMTP.clone(utf8=utf8))
    return {**parse_mail(raw), "envelope_from": sender[0], "recipients": recipients, "bcc": source.get("bcc", ""), "requires_smtputf8": utf8, "address_lists": {"to": to, "cc": cc, "bcc": bcc, "reply_to": addresses(source.get("reply_to", ""))}}


def plain_peer(connection, mode):
    if mode == "plain" and not ipaddress.ip_address(connection.sock.getpeername()[0]).is_loopback:
        raise PermissionError("tls_required")


class CheckedChunks:
    def send(self, data):
        if isinstance(data, str):
            data = data.encode(self.command_encoding)
        for offset in range(0, len(data), 8192):
            super().send(data[offset:offset + 8192])


class GuardedSMTP(CheckedChunks, smtplib.SMTP):
    pass


class GuardedSMTPSSL(CheckedChunks, smtplib.SMTP_SSL):
    pass


def smtp_connect(request):
    account = request["account"]
    state["domain"] = account["smtp_host"]
    if account["smtp_security"] == "tls":
        client = GuardedSMTPSSL(account["smtp_host"], account["smtp_port"], timeout=20, context=ssl.create_default_context(), local_hostname="juscite.local")
    else:
        client = GuardedSMTP(account["smtp_host"], account["smtp_port"], timeout=20, local_hostname="juscite.local")
        plain_peer(client, account["smtp_security"])
        if account["smtp_security"] == "starttls":
            client.starttls(context=ssl.create_default_context())
    client.ehlo_or_helo_if_needed()
    client.login(account["smtp_username"], request["password"])
    emit("event", event="smtp_authenticated")
    return client


class BoundedIMAP(imaplib.IMAP4):
    def read(self, size):
        if size > MAX_MAIL_BYTES:
            raise ValueError("mail_too_large")
        return super().read(size)


class BoundedIMAPSSL(imaplib.IMAP4_SSL):
    def read(self, size):
        if size > MAX_MAIL_BYTES:
            raise ValueError("mail_too_large")
        return super().read(size)


def imap_connect(request):
    account = request["account"]
    state["domain"] = account["imap_host"]
    if account["imap_security"] == "tls":
        client = BoundedIMAPSSL(account["imap_host"], account["imap_port"], timeout=20, ssl_context=ssl.create_default_context())
    else:
        client = BoundedIMAP(account["imap_host"], account["imap_port"], timeout=20)
        plain_peer(client, account["imap_security"])
        if account["imap_security"] == "starttls":
            client.starttls(ssl_context=ssl.create_default_context())
    status, _ = client.login(account["imap_username"], request["password"])
    if status != "OK":
        raise imaplib.IMAP4.error("authentication_failed")
    emit("event", event="imap_authenticated")
    return client


def outbound_copy(encoded):
    import io
    import zipfile
    from xml.etree import ElementTree as ET

    source = io.BytesIO(base64.b64decode(encoded, validate=True))
    result = io.BytesIO()
    # Never silently accept tracked changes or include embedded objects in a client copy.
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


def main(request):
    operation = request["operation"]
    openssl_root = request.get("openssl_root") or None
    if operation == "outbound_copy":
        return outbound_copy(request["base64"])
    if operation == "pdf_pages":
        import pypdfium2
        with pypdfium2.PdfDocument(base64.b64decode(request["base64"], validate=True)) as pdf:
            return {"pages": len(pdf)}
    if operation == "compose":
        return compose(request)
    if operation == "parse":
        return parse_mail(base64.b64decode(request["raw_base64"], validate=True), root=openssl_root)
    if operation == "attachment":
        leaves = attachment_leaves(parts_tree(base64.b64decode(request["raw_base64"], validate=True), openssl_root))
        index = request["index"]
        if type(index) is not int or not 0 <= index < len(leaves):
            raise ValueError("invalid_operation")
        leaf = leaves[index]
        return {"base64": base64.b64encode(leaf["content"]).decode("ascii"), "name": leaf["name"], "content_type": leaf["content_type"]}
    if operation in ("smtp_verify", "send"):
        client = smtp_connect(request)
        try:
            if operation == "send":
                message = request["message"]
                if message.get("requires_smtputf8") and not client.has_extn("smtputf8"):
                    raise ValueError("smtputf8_unavailable")
                options = ["SMTPUTF8", "BODY=8BITMIME"] if message.get("requires_smtputf8") else []
                refused = client.sendmail(message["envelope_from"], message["recipients"], base64.b64decode(message["raw_base64"], validate=True), mail_options=options)
                rejected = [{"address": address, "code": value[0]} for address, value in refused.items()]
                return {"accepted": [address for address in message["recipients"] if address not in refused], "rejected": rejected}
            return {"authenticated": True}
        finally:
            client.close()
    client = imap_connect(request)
    try:
        if operation == "imap_verify":
            return {"authenticated": True}
        if operation != "receive":
            raise ValueError("invalid_operation")
        mailbox = request["account"].get("mailbox", "INBOX")
        status, _ = client.select(mailbox, readonly=True)
        if status != "OK":
            raise imaplib.IMAP4.error("mailbox_unavailable")
        _, validity = client.response("UIDVALIDITY")
        if not validity or not validity[0] or not validity[0].isdigit():
            raise imaplib.IMAP4.error("uidvalidity_unavailable")
        validity = validity[0].decode("ascii")
        watermark = request['watermark']
        same = validity == watermark['uidvalidity']
        last = watermark['sinceUid'] if same else 0
        if same:
            search = ('UID', f'{last + 1}:*')
            scope = f'增量自 UID {last + 1}'
        else:
            cutoff = date.fromisoformat(watermark['sinceDate'])
            search = ('SINCE', f'{cutoff.day:02}-{calendar.month_abbr[cutoff.month]}-{cutoff.year}')
            reason = 'UIDVALIDITY 代变化' if watermark['uidvalidity'] else '新邮箱'
            scope = f'{reason}，回补自 {cutoff.isoformat()}'
        emit("event", event="scope", scope=scope, uidvalidity=validity, mailbox=mailbox)
        status, values = client.uid("search", None, *search)
        if status != "OK":
            raise imaplib.IMAP4.error("search_failed")
        count = 0
        for value in sorted(set(map(int, (values[0] or b"").split()))):
            if value <= last:
                continue
            uid = str(value)
            status, fetched = client.uid("fetch", uid, "(BODY.PEEK[] FLAGS)")
            if status != "OK":
                raise imaplib.IMAP4.error("fetch_failed")
            raw = next((value[1] for value in fetched if isinstance(value, tuple)), None)
            if raw is None:
                raise imaplib.IMAP4.error("message_missing")
            emit("event", event="received", uid=uid, uidvalidity=validity, mailbox=mailbox, message=parse_mail(raw))
            count += 1
        return {"imported": count, "uidvalidity": validity, "scope": scope}
    finally:
        client.shutdown()


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "parse" and sys.argv[2] == "--raw-base64":
        request = {"operation": "parse", "raw_base64": sys.argv[3]}
    else:
        request = json.loads(sys.stdin.readline())
    sys.addaudithook(audit)
    try:
        result = main(request)
        emit("result", ok=True, result=result)
    except BaseException as error:
        if isinstance(error, PermissionError):
            code = "policy_blocked" if str(error) != "tls_required" else "tls_required"
        elif isinstance(error, smtplib.SMTPAuthenticationError):
            code = "authentication_failed"
        elif isinstance(error, smtplib.SMTPRecipientsRefused):
            code = "recipients_refused"
        elif isinstance(error, smtplib.SMTPDataError):
            code = "message_rejected"
        elif isinstance(error, ssl.SSLError):
            code = "tls_failed"
        elif isinstance(error, (socket.timeout, TimeoutError)):
            code = "connection_timeout"
        elif isinstance(error, ValueError) and str(error) in {"invalid_address", "invalid_header", "invalid_attachment", "mail_too_large", "smtputf8_unavailable", "invalid_operation"}:
            code = str(error)
        elif isinstance(error, imaplib.IMAP4.error):
            code = "imap_failed"
        else:
            code = "mail_transport_failed"
        emit("result", ok=False, code=code, delivery_unknown=bool(state["payload_attempted"] and code not in {"message_rejected", "recipients_refused"}))
        raise SystemExit(1)
