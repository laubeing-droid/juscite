# 来源仓库：element-templatesHybridSystem（MIT，见同目录 LICENSE.txt）
# 原文件路径：backend/apps/message_hub/services/imap/imap_fetcher.py
# 改了什么：完整保留 ImapFetcher、fetch_new_messages、MIME/头解码、正文提取、附件提取、
# 主机候选与发件人过滤逻辑；移除 Django ORM/storage/MessageSource 依赖；增加 UIDVALIDITY
# 游标重置检测、body_text_full 全文与 BODY_TEXT_MAX=2000 摘要分离、离线合成 .eml 目录
# 测试辅助 fetch_from_test_dir 与 stdin/stdout JSON 薄入口 main()。不执行邮件内任何指令，
# HTML 仅存原文不渲染。
"""IMAP 邮箱增量拉取薄 Python 入口（标准库实现，无 Django 依赖）。"""

from __future__ import annotations

import base64
import email
import imaplib
import json
import logging
import socket
import ssl
import sys
from datetime import datetime, timezone
from email.header import decode_header
from email.message import Message
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

logger = logging.getLogger("juscite.intake.imap")

IMAP_PORT = 993
BODY_TEXT_MAX = 2000  # 正文纯文本摘要最大存储字符数（全文另存 body_full）


def _decode_header_value(raw: str | None) -> str:
    if not raw:
        return ""
    parts = decode_header(raw)
    result = []
    for part, charset in parts:
        if isinstance(part, bytes):
            result.append(part.decode(charset or "utf-8", errors="replace"))
        else:
            result.append(part)
    return "".join(result)


def _extract_body(msg: Message) -> tuple[str, str, str]:
    """提取纯文本摘要（<=2000 字）、完整纯文本全文和 HTML 原文（不渲染、不执行）。"""
    text_full, html = "", ""
    if msg.is_multipart():
        for part in msg.walk():
            ct = part.get_content_type()
            if part.get_content_disposition() == "attachment":
                continue
            payload = part.get_payload(decode=True)
            if not isinstance(payload, bytes):
                continue
            charset = part.get_content_charset() or "utf-8"
            decoded = payload.decode(charset, errors="replace")
            if ct == "text/plain" and not text_full:
                text_full = decoded
            elif ct == "text/html" and not html:
                html = decoded
    else:
        payload = msg.get_payload(decode=True)
        if isinstance(payload, bytes):
            charset = msg.get_content_charset() or "utf-8"
            decoded = payload.decode(charset, errors="replace")
            if msg.get_content_type() == "text/html":
                html = decoded
            else:
                text_full = decoded
    return text_full[:BODY_TEXT_MAX], text_full, html


def _extract_attachments(msg: Message) -> list[dict[str, Any]]:
    """提取附件元信息与 base64 内容（保留中文文件名，不执行附件）。"""
    attachments: list[dict[str, Any]] = []
    for idx, part in enumerate(msg.walk()):
        disp = part.get_content_disposition()
        filename_raw = part.get_filename()
        if disp != "attachment" and not filename_raw:
            continue
        filename = _decode_header_value(filename_raw) or f"attachment_{idx}"
        safe_name = Path(filename).name or f"attachment_{idx}"
        payload = part.get_payload(decode=True)
        content = payload if isinstance(payload, bytes) else b""
        attachments.append(
            {
                "filename": safe_name,
                "originalFilename": filename,
                "contentType": part.get_content_type() or "application/octet-stream",
                "size": len(content),
                "partIndex": idx,
                "bytes": base64.b64encode(content).decode("ascii"),
            }
        )
    return attachments


def _extract_imap_host(url_or_name: str) -> str:
    raw = (url_or_name or "").strip()
    if not raw:
        return ""
    parsed = urlparse(raw if "://" in raw else f"//{raw}")
    if parsed.hostname:
        return parsed.hostname.strip().lower()
    return parsed.path.split("/", 1)[0].strip().lower()


def _looks_like_valid_host(host: str) -> bool:
    candidate = (host or "").strip().lower()
    if not candidate:
        return False
    if "://" in candidate or "/" in candidate or " " in candidate:
        return False
    if candidate.startswith(".") or candidate.endswith("."):
        return False
    return True


def _build_imap_host_candidates(config_host: str, url_or_name: str = "") -> list[str]:
    explicit = _extract_imap_host(config_host)
    inferred = _extract_imap_host(url_or_name)
    candidates: list[str] = []

    def _add(value: str) -> None:
        host = value.strip().lower()
        if host and host not in candidates and _looks_like_valid_host(host):
            candidates.append(host)

    _add(explicit)
    _add(inferred)
    seed = explicit or inferred
    if seed:
        base = seed
        if seed.startswith("mail."):
            _add(f"imap.{seed[5:]}")
            base = seed[5:]
        elif seed.startswith("imap."):
            _add(f"mail.{seed[5:]}")
            base = seed[5:]
        else:
            _add(f"imap.{seed}")
            _add(f"mail.{seed}")
        if base:
            _add(base)
    return candidates


def _parse_date(date_str: str) -> str:
    try:
        dt = parsedate_to_datetime(date_str)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    except Exception:
        return datetime.now(timezone.utc).isoformat()


def _parse_filter_lines(text: str | list[str] | None) -> list[str]:
    if not text:
        return []
    if isinstance(text, list):
        return [str(line).strip().lower() for line in text if str(line).strip()]
    return [line.strip().lower() for line in str(text).splitlines() if line.strip()]


def _sender_allowed(sender: str, whitelist: str | list[str] | None = None, blacklist: str | list[str] | None = None) -> bool:
    sender_lower = sender.lower()
    wl = _parse_filter_lines(whitelist)
    if wl:
        return any(kw in sender_lower for kw in wl)
    bl = _parse_filter_lines(blacklist)
    if bl:
        return not any(kw in sender_lower for kw in bl)
    return True


def parse_eml_bytes(
    raw: bytes,
    *,
    uid: int,
    account_id: str = "",
    uidvalidity: str = "",
    whitelist: str | list[str] | None = None,
    blacklist: str | list[str] | None = None,
) -> dict[str, Any] | None:
    """解析单封 RFC822/.eml 原文；同时保留 2000 字摘要与完整全文，HTML 不渲染。"""
    msg = email.message_from_bytes(raw)
    sender = _decode_header_value(msg.get("From"))
    if not _sender_allowed(sender, whitelist, blacklist):
        return None
    subject = _decode_header_value(msg.get("Subject"))
    date_iso = _parse_date(msg.get("Date", ""))
    message_id = _decode_header_value(msg.get("Message-ID")) or f"{account_id}:{uidvalidity}:{uid}"
    text_preview, body_full, body_html = _extract_body(msg)
    attachments = _extract_attachments(msg)
    return {
        "messageId": message_id,
        "uid": uid,
        "accountId": account_id,
        "uidvalidity": str(uidvalidity),
        "date": date_iso,
        "from": sender,
        "subject": subject,
        "textPreview": text_preview,
        "bodyTextFull": body_full,
        "bodyHtml": body_html,
        "attachments": attachments,
        "rawSize": len(raw),
    }


def fetch_from_test_dir(
    eml_dir: str | Path,
    *,
    account_id: str,
    since_uid: int = 0,
    expected_uidvalidity: str = "",
    uidvalidity: str = "",
    whitelist: str | list[str] | None = None,
    blacklist: str | list[str] | None = None,
) -> dict[str, Any]:
    """离线合成 .eml 目录拉取：模拟 UID/UIDVALIDITY 游标重置与附件解码，零网络。"""
    root = Path(eml_dir)
    if not root.is_dir():
        raise FileNotFoundError(f"eml_dir_not_found: {root}")
    meta_path = root / "uidvalidity.txt"
    actual_uidvalidity = str(uidvalidity).strip() or (
        meta_path.read_text(encoding="utf-8").strip() if meta_path.is_file() else "1"
    )
    prev_uv = str(expected_uidvalidity or "").strip()
    uv_reset = bool(prev_uv and prev_uv != actual_uidvalidity)
    effective_since = 0 if uv_reset else int(since_uid or 0)

    eml_files = sorted(root.glob("*.eml"))
    messages: list[dict[str, Any]] = []
    max_uid = effective_since
    for idx, fp in enumerate(eml_files, start=1):
        stem = fp.stem
        digits = stem.split("_", 1)[0].split("-", 1)[0]
        uid = int(digits) if digits.isdigit() else idx
        if uid <= effective_since:
            continue
        parsed = parse_eml_bytes(
            fp.read_bytes(),
            uid=uid,
            account_id=account_id,
            uidvalidity=actual_uidvalidity,
            whitelist=whitelist,
            blacklist=blacklist,
        )
        if parsed is not None:
            messages.append(parsed)
        max_uid = max(max_uid, uid)

    return {
        "messages": messages,
        "newUid": max_uid,
        "newUidvalidity": actual_uidvalidity,
        "uidvalidityReset": uv_reset,
    }


class ImapFetcher:
    """无 Django 依赖的 IMAP 增量拉取器（密码仅运行时注入内存，不落盘）。"""

    def _connect(self, host: str, port: int, user: str, password: str, *, use_ssl: bool = True, timeout: int = 30) -> imaplib.IMAP4:
        candidates = _build_imap_host_candidates(host)
        if not candidates:
            raise ValueError("IMAP 主机配置无效: (空)")
        ctx = ssl.create_default_context() if use_ssl else None
        errors: list[tuple[str, Exception]] = []
        for cand in candidates:
            if not _looks_like_valid_host(cand):
                continue
            try:
                client: imaplib.IMAP4
                if use_ssl:
                    client = imaplib.IMAP4_SSL(cand, port or IMAP_PORT, ssl_context=ctx, timeout=timeout)
                else:
                    client = imaplib.IMAP4(cand, port or 143, timeout=timeout)
                client.login(user, password)
                return client
            except (socket.gaierror, TimeoutError, OSError) as exc:
                errors.append((cand, exc))
                continue
            except imaplib.IMAP4.error as exc:
                raise ValueError(f"IMAP 登录失败: host={cand}, account={user}, error={exc}") from exc
        if errors:
            tried = ", ".join(h for h, _ in errors)
            raise ConnectionError(f"IMAP 连接失败（已尝试: {tried}）: {errors[-1][1]}") from errors[-1][1]
        raise ValueError(f"IMAP 主机配置无效: {candidates}")

    def fetch_new_messages(self, config: dict[str, Any]) -> dict[str, Any]:
        """按 UID/UIDVALIDITY 游标增量拉取；若传入 emlDir 则走离线合成目录模式。"""
        account_id = str(config.get("accountId") or config.get("user") or "").strip()
        since_uid = int(config.get("sinceUid") or 0)
        expected_uv = str(config.get("uidvalidity") or "").strip()
        whitelist = config.get("senderWhitelist")
        blacklist = config.get("senderBlacklist")

        if config.get("emlDir"):
            return fetch_from_test_dir(
                config["emlDir"],
                account_id=account_id,
                since_uid=since_uid,
                expected_uidvalidity=expected_uv,
                uidvalidity=str(config.get("newUidvalidity") or ""),
                whitelist=whitelist,
                blacklist=blacklist,
            )

        host = str(config.get("host") or "").strip()
        port = int(config.get("port") or IMAP_PORT)
        user = str(config.get("user") or "").strip()
        password = str(config.get("password") or "")
        mailbox = str(config.get("mailbox") or "INBOX").strip() or "INBOX"
        use_ssl = bool(config.get("useSsl", port != 143))

        if not host or not user or not password:
            raise ValueError("IMAP 同步缺少 host/user/password")

        m = self._connect(host, port, user, password, use_ssl=use_ssl)
        try:
            m.select(mailbox, readonly=True)
            uv_resp = m.response("UIDVALIDITY")
            actual_uv = ""
            if uv_resp and uv_resp[1] and uv_resp[1][0]:
                raw_uv = uv_resp[1][0]
                actual_uv = raw_uv.decode("ascii", errors="ignore") if isinstance(raw_uv, bytes) else str(raw_uv)
            uv_reset = bool(expected_uv and actual_uv and expected_uv != actual_uv)
            effective_since = 0 if uv_reset else since_uid

            criteria = f"UID {effective_since + 1}:*" if effective_since > 0 else "ALL"
            _, data = m.uid("search", None, criteria)  # type: ignore[arg-type]
            uid_list = data[0].split() if data and data[0] else []

            messages: list[dict[str, Any]] = []
            max_uid = effective_since
            for uid_bytes in uid_list:
                uid = int(uid_bytes)
                if uid <= effective_since:
                    continue
                _, msg_data = m.uid("fetch", uid_bytes, "(RFC822)")
                if not msg_data or not msg_data[0] or not isinstance(msg_data[0], tuple):
                    continue
                raw = msg_data[0][1]
                if not isinstance(raw, bytes):
                    continue
                parsed = parse_eml_bytes(
                    raw,
                    uid=uid,
                    account_id=account_id,
                    uidvalidity=actual_uv,
                    whitelist=whitelist,
                    blacklist=blacklist,
                )
                if parsed is not None:
                    messages.append(parsed)
                max_uid = max(max_uid, uid)

            return {
                "messages": messages,
                "newUid": max_uid,
                "newUidvalidity": actual_uv,
                "uidvalidityReset": uv_reset,
            }
        finally:
            try:
                m.logout()
            except Exception:
                logger.debug("IMAP 登出失败（已忽略）", exc_info=True)


def main() -> int:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        if not isinstance(payload, dict):
            raise ValueError("stdin JSON 必须是对象")
        fetcher = ImapFetcher()
        result = fetcher.fetch_new_messages(payload)
        sys.stdout.write(json.dumps(result, ensure_ascii=False))
        return 0
    except Exception as exc:  # noqa: BLE001
        sys.stdout.write(json.dumps({"error": str(exc)}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
