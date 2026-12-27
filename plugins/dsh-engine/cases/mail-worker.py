"""Cases-owned SMTP/IMAP/MIME worker. Secrets exist only in stdin/memory.

Every socket connection and SMTP/IMAP write asks the parent M21 owner.
"""
import base64
import calendar
from datetime import date
import imaplib
import ipaddress
import json
import os
import smtplib
import socket
import ssl
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

from lib.mail_worker_mime import (  # noqa: E402, F401
    MAX_MAIL_BYTES,
    MAX_SMIME_DEPTH,
    TextOnly,
    addresses,
    attachment_bytes,
    attachment_leaves,
    cms_verify,
    compose,
    openssl_command,
    outbound_copy,
    parse_mail,
    parse_message,
    part_paths,
    parts_tree,
    plain_parse,
    smime_part,
)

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
            state["payload_attempted"], state["data_command"] = True, False
            emit("event", event="smtp_payload_attempt")
        elif not state["payload_attempted"] and data.upper().startswith(b"DATA\r\n"):
            state["data_command"] = True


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


def _run_smtp(operation, request):
    client = smtp_connect(request)
    try:
        if operation != "send":
            return {"authenticated": True}
        msg = request["message"]
        if msg.get("requires_smtputf8") and not client.has_extn("smtputf8"):
            raise ValueError("smtputf8_unavailable")
        options = ["SMTPUTF8", "BODY=8BITMIME"] if msg.get("requires_smtputf8") else []
        refused = client.sendmail(msg["envelope_from"], msg["recipients"], base64.b64decode(msg["raw_base64"], validate=True), mail_options=options)
        rejected = [{"address": addr, "code": val[0]} for addr, val in refused.items()]
        return {"accepted": [a for a in msg["recipients"] if a not in refused], "rejected": rejected}
    finally:
        client.close()


def _imap_receive(client, request):
    mailbox = request["account"].get("mailbox", "INBOX")
    status, _ = client.select(mailbox, readonly=True)
    if status != "OK":
        raise imaplib.IMAP4.error("mailbox_unavailable")
    _, validity = client.response("UIDVALIDITY")
    if not validity or not validity[0] or not validity[0].isdigit():
        raise imaplib.IMAP4.error("uidvalidity_unavailable")
    validity = validity[0].decode("ascii")
    wm = request["watermark"]
    same = validity == wm["uidvalidity"]
    last = wm["sinceUid"] if same else 0
    if same:
        search, scope = ("UID", f"{last + 1}:*"), f"增量自 UID {last + 1}"
    else:
        cutoff = date.fromisoformat(wm["sinceDate"])
        search = ("SINCE", f"{cutoff.day:02}-{calendar.month_abbr[cutoff.month]}-{cutoff.year}")
        scope = f"{'UIDVALIDITY 代变化' if wm['uidvalidity'] else '新邮箱'}，回补自 {cutoff.isoformat()}"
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
        raw = next((v[1] for v in fetched if isinstance(v, tuple)), None)
        if raw is None:
            raise imaplib.IMAP4.error("message_missing")
        emit("event", event="received", uid=uid, uidvalidity=validity, mailbox=mailbox, message=parse_mail(raw))
        count += 1
    return {"imported": count, "uidvalidity": validity, "scope": scope}


def main(request):
    op = request["operation"]
    openssl_root = request.get("openssl_root") or None
    if op == "outbound_copy":
        return outbound_copy(request["base64"])
    if op == "pdf_pages":
        import pypdfium2
        with pypdfium2.PdfDocument(base64.b64decode(request["base64"], validate=True)) as pdf:
            return {"pages": len(pdf)}
    if op == "compose":
        return compose(request)
    if op == "parse":
        return parse_mail(base64.b64decode(request["raw_base64"], validate=True), root=openssl_root)
    if op == "attachment":
        leaves = attachment_leaves(parts_tree(base64.b64decode(request["raw_base64"], validate=True), openssl_root))
        idx = request["index"]
        if type(idx) is not int or not 0 <= idx < len(leaves):
            raise ValueError("invalid_operation")
        leaf = leaves[idx]
        return {"base64": base64.b64encode(leaf["content"]).decode("ascii"), "name": leaf["name"], "content_type": leaf["content_type"]}
    if op in ("smtp_verify", "send"):
        return _run_smtp(op, request)
    client = imap_connect(request)
    try:
        if op == "imap_verify":
            return {"authenticated": True}
        if op != "receive":
            raise ValueError("invalid_operation")
        return _imap_receive(client, request)
    finally:
        client.shutdown()


def _error_code(error):
    if isinstance(error, PermissionError):
        return "tls_required" if str(error) == "tls_required" else "policy_blocked"
    mapping = (
        (smtplib.SMTPAuthenticationError, "authentication_failed"),
        (smtplib.SMTPRecipientsRefused, "recipients_refused"),
        (smtplib.SMTPDataError, "message_rejected"),
        (ssl.SSLError, "tls_failed"),
        ((socket.timeout, TimeoutError), "connection_timeout"),
    )
    for cls, code in mapping:
        if isinstance(error, cls):
            return code
    if isinstance(error, ValueError) and str(error) in {"invalid_address", "invalid_header", "invalid_attachment", "mail_too_large", "smtputf8_unavailable", "invalid_operation"}:
        return str(error)
    return "imap_failed" if isinstance(error, imaplib.IMAP4.error) else "mail_transport_failed"


if __name__ == "__main__":
    req = {"operation": "parse", "raw_base64": sys.argv[3]} if len(sys.argv) > 2 and sys.argv[1] == "parse" and sys.argv[2] == "--raw-base64" else json.loads(sys.stdin.readline())
    sys.addaudithook(audit)
    try:
        emit("result", ok=True, result=main(req))
    except BaseException as error:
        code = _error_code(error)
        emit("result", ok=False, code=code, delivery_unknown=bool(state["payload_attempted"] and code not in {"message_rejected", "recipients_refused"}))
        raise SystemExit(1)
