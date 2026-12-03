"""Cases-owned SMTP/IMAP/MIME worker. Secrets exist only in stdin/memory.

Every socket connection and SMTP/IMAP write asks the parent M21 owner. The
worker never interprets message text as instructions, executes a model, or logs
protocol traffic. Python's standard clients own the actual protocol.
"""
import base64
from datetime import timezone
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import getaddresses, parsedate_to_datetime
from html.parser import HTMLParser
import imaplib
import ipaddress
import json
import re
import smtplib
import socket
import ssl
import sys

MAX_MAIL_BYTES = 64 * 1024 * 1024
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


def parse_mail(raw):
    if len(raw) > MAX_MAIL_BYTES:
        raise ValueError("mail_too_large")
    message = BytesParser(policy=policy.default).parsebytes(raw)
    part = message.get_body(preferencelist=("plain",))
    if part:
        text = part.get_content()
    else:
        html = message.get_body(preferencelist=("html",))
        reader = TextOnly()
        reader.feed(html.get_content() if html else "")
        text = "".join(reader.parts)
    attachments = []
    for index, item in enumerate(message.iter_attachments()):
        content = attachment_bytes(item)
        attachments.append({"index": index, "name": item.get_filename() or "附件", "content_type": item.get_content_type(), "bytes": len(content)})
    date = None
    if message.get("Date"):
        try:
            value = parsedate_to_datetime(str(message["Date"]))
            if value.tzinfo is not None:
                date = value.astimezone(timezone.utc).isoformat()
        except (ValueError, TypeError, OverflowError):
            date = None
    refs = re.findall(r"<[^<>\s]+>", " ".join(str(value) for value in message.get_all("References", [])))
    reply = re.findall(r"<[^<>\s]+>", str(message.get("In-Reply-To", "")))
    return {"subject": str(message.get("Subject", "")), "from": str(message.get("From", "")), "to": str(message.get("To", "")),
            "cc": str(message.get("Cc", "")), "message_id": str(message.get("Message-ID", "")), "references": refs, "in_reply_to": reply,
            "date_header": str(message.get("Date", "")), "header_date": date, "text": text, "attachments": attachments,
            "raw_base64": base64.b64encode(raw).decode("ascii"), "mime_defects": [type(value).__name__ for value in message.defects]}


def compose(request):
    source = request["message"]
    sender = addresses(source["from"])
    to, cc, bcc = (addresses(source.get(key, "")) for key in ("to", "cc", "bcc"))
    if len(sender) != 1 or not to + cc + bcc:
        raise ValueError("invalid_address")
    message = EmailMessage(policy=policy.SMTP)
    for header, key in (("From", "from"), ("To", "to"), ("Cc", "cc"), ("Subject", "subject"), ("Message-ID", "message_id"), ("Date", "date_header")):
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
    return {**parse_mail(raw), "envelope_from": sender[0], "recipients": recipients, "bcc": source.get("bcc", ""), "requires_smtputf8": utf8}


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


def main(request):
    operation = request["operation"]
    if operation == "compose":
        return compose(request)
    if operation == "parse":
        return parse_mail(base64.b64decode(request["raw_base64"], validate=True))
    if operation == "attachment":
        message = BytesParser(policy=policy.default).parsebytes(base64.b64decode(request["raw_base64"], validate=True))
        attachments = list(message.iter_attachments())
        item = attachments[request["index"]]
        content = attachment_bytes(item)
        return {"base64": base64.b64encode(content).decode("ascii"), "name": item.get_filename() or "附件", "content_type": item.get_content_type()}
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
        status, values = client.uid("search", None, "ALL")
        if status != "OK":
            raise imaplib.IMAP4.error("search_failed")
        known = set(request.get("known", []))
        count = 0
        for uid in (values[0] or b"").split():
            uid = uid.decode("ascii")
            if f"{validity}:{uid}" in known:
                continue
            status, fetched = client.uid("fetch", uid, "(BODY.PEEK[] FLAGS)")
            if status != "OK":
                raise imaplib.IMAP4.error("fetch_failed")
            raw = next((value[1] for value in fetched if isinstance(value, tuple)), None)
            if raw is None:
                raise imaplib.IMAP4.error("message_missing")
            emit("event", event="received", uid=uid, uidvalidity=validity, mailbox=mailbox, message=parse_mail(raw))
            count += 1
        return {"imported": count, "uidvalidity": validity}
    finally:
        client.shutdown()


if __name__ == "__main__":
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
