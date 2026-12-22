# -*- coding: utf-8 -*-
"""Thin QQ Bot account adapter wrapping upstream ``qqbot_agent_sdk`` (P12-W81 / A1048).

Provides:
  - Per-account isolated ``QqAccount`` using upstream ``EventParser``, ``WSSessionStore``,
    and chunked text sending (order-preserving, retries=1, timeout -> status='unknown'
    never transparently retried).
  - Thread-safe event queue bridging WS sync callbacks onto the account loop.
  - Strict deduplication keyed by ``(account_id, message_id)``: duplicate ``message_id``
    is dropped; same body with a new ``message_id`` is preserved.
  - Persist-before-ACK semantics: WS cursor/session state is separate from inbox receipt.
  - One-shot ``ApprovalTicketStore`` binding ``(account_id, chat_id, sender, call_id, version, expires_at)``:
    rendering an SDK button alone NEVER counts as approval; expired, forwarded, or second-click
    redemptions are rejected; never upgrades to a permanent grant.
  - JSON-lines stdio entrypoint (``main()``), one account per process, secrets via stdin only.
"""

from __future__ import annotations

import json
import os
import queue
import re
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

_UPSTREAM_PARENT = str(Path(__file__).resolve().parent / "upstream")
if _UPSTREAM_PARENT not in sys.path:
    # Append (do not prepend) so `import yuanbao` still resolves channels/yuanbao.py.
    sys.path.append(_UPSTREAM_PARENT)

from qqbot_agent_sdk.event_parser import EventParser, InboundEvent
from qqbot_agent_sdk.session_store import WSSessionStore

QQ_MAX_TEXT_CHARS = 1800
_AT_MENTION_RE = re.compile(r"^\s*<@!?[^>]+>\s*|\s*@[^\s]+\s*")


def chunk_text(text: str, max_chars: int = QQ_MAX_TEXT_CHARS) -> List[str]:
    """Split over-long text into ordered chunks without silent truncation."""
    if not text:
        return []
    limit = max(1, int(max_chars))
    chunks: List[str] = []
    pos = 0
    total = len(text)
    while pos < total:
        end = min(pos + limit, total)
        chunks.append(text[pos:end])
        pos = end
    return chunks


@dataclass
class ApprovalTicket:
    ticket_id: str
    account_id: str
    chat_id: str
    sender: str
    call_id: str
    version: int
    expires_at: float
    consumed: bool = False


class ApprovalTicketStore:
    """Bind interactive QQ button approvals strictly to account/chat/sender/call/version/TTL."""

    def __init__(self, now_fn: Callable[[], float] = time.time) -> None:
        self._now = now_fn
        self._lock = threading.Lock()
        self._tickets: Dict[str, ApprovalTicket] = {}

    def issue(
        self,
        *,
        ticket_id: str,
        account_id: str,
        chat_id: str,
        sender: str,
        call_id: str,
        version: int = 1,
        ttl_sec: float = 120.0,
    ) -> ApprovalTicket:
        ticket = ApprovalTicket(
            ticket_id=ticket_id,
            account_id=account_id,
            chat_id=chat_id,
            sender=sender,
            call_id=call_id,
            version=version,
            expires_at=self._now() + max(1.0, float(ttl_sec)),
        )
        with self._lock:
            self._tickets[ticket_id] = ticket
        return ticket

    def redeem(
        self,
        *,
        ticket_id: str,
        account_id: str,
        chat_id: str,
        sender: str,
        call_id: str,
        version: int,
        decision: str,
    ) -> Dict[str, Any]:
        if decision not in ("allow-once", "deny"):
            return {"ok": False, "error": "approval_option_rejected"}
        with self._lock:
            t = self._tickets.get(ticket_id)
            if t is None:
                return {"ok": False, "error": "approval_not_found"}
            if t.consumed:
                return {"ok": False, "error": "approval_already_consumed"}
            if self._now() >= t.expires_at:
                return {"ok": False, "error": "approval_expired"}
            if (
                t.account_id != account_id
                or t.chat_id != chat_id
                or t.sender != sender
                or t.call_id != call_id
                or t.version != version
            ):
                return {"ok": False, "error": "approval_binding_mismatch"}
            t.consumed = True
            return {
                "ok": True,
                "ticketId": t.ticket_id,
                "decision": decision,
                "scope": "once",
            }


class QqAccount:
    """Per-account isolated QQ Bot host wrapper."""

    def __init__(
        self,
        *,
        account_id: str,
        app_id: str,
        client_secret: str,
        state_dir: str,
        bot_user_id: str = "",
        max_chunk_chars: int = QQ_MAX_TEXT_CHARS,
    ) -> None:
        self.account_id = str(account_id)
        self.app_id = str(app_id)
        # Keep secret private; never emit in status/logs/prompts.
        self._client_secret = str(client_secret)
        self.bot_user_id = str(bot_user_id)
        self.max_chunk_chars = max(1, int(max_chunk_chars))
        self.state_dir = Path(state_dir) / self.account_id
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self.session_store = WSSessionStore(str(self.state_dir), "ws_sessions.json")
        self.approvals = ApprovalTicketStore()
        self._seen_lock = threading.Lock()
        self._seen_ids: set[tuple[str, str]] = set()
        self._inbox_queue: "queue.Queue[Dict[str, Any]]" = queue.Queue(maxsize=256)
        self._outbox_records: List[Dict[str, Any]] = []
        self._stop_event = threading.Event()
        self._running = True
        self._ws_state: Dict[str, Any] = {"connected": False, "resumed": False, "seq": None, "heartbeat": 0}
        self._load_inbox_ids()

    def _inbox_path(self) -> Path:
        return self.state_dir / "inbox_seen.json"

    def _load_inbox_ids(self) -> None:
        p = self._inbox_path()
        if not p.exists():
            return
        try:
            items = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(items, list):
                for mid in items:
                    self._seen_ids.add((self.account_id, str(mid)))
        except Exception:
            pass

    def _persist_inbox_id(self, message_id: str) -> None:
        with self._seen_lock:
            mids = sorted(mid for aid, mid in self._seen_ids if aid == self.account_id)
        tmp = self._inbox_path().with_suffix(".tmp")
        tmp.write_text(json.dumps(mids, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self._inbox_path())

    def handle_ws_frame(self, event_type: str, data: Dict[str, Any], seq: Optional[int] = None) -> Dict[str, Any]:
        """Thread-safe ingestion of one WS dispatch frame (READY/RESUMED/HEARTBEAT/C2C/GROUP/GUILD/DM)."""
        if not self._running or self._stop_event.is_set():
            return {"accepted": False, "reason": "account_stopped"}
        if seq is not None:
            self._ws_state["seq"] = int(seq)

        if event_type == "READY":
            sid = str(data.get("session_id", ""))
            self._ws_state["connected"] = True
            self._ws_state["resumed"] = False
            self.session_store.save(
                self.app_id,
                sid,
                seq=seq if seq is not None else 0,
                intents=int(data.get("intents", 0)),
                bot_username=str(data.get("user", {}).get("username", "")),
            )
            return {"accepted": True, "kind": "ready", "sessionId": sid}
        if event_type == "RESUMED":
            self._ws_state["connected"] = True
            self._ws_state["resumed"] = True
            return {"accepted": True, "kind": "resumed"}
        if event_type == "HEARTBEAT":
            self._ws_state["heartbeat"] += 1
            return {"accepted": True, "kind": "heartbeat", "count": self._ws_state["heartbeat"]}
        if event_type == "DISCONNECT":
            self._ws_state["connected"] = False
            return {"accepted": True, "kind": "disconnect"}

        parsed: Optional[InboundEvent] = EventParser.parse(event_type, data)
        if parsed is None:
            # Unknown/unsupported events never masquerade as legal tasks.
            return {"accepted": False, "reason": "unknown_or_unsupported_event", "eventType": event_type}

        # Filter bot's own echo.
        if self.bot_user_id and parsed.user_id == self.bot_user_id:
            return {"accepted": False, "reason": "bot_echo_filtered"}

        key = (self.account_id, str(parsed.message_id))
        with self._seen_lock:
            if key in self._seen_ids:
                return {"accepted": False, "reason": "duplicate_message_id", "messageId": parsed.message_id}
            self._seen_ids.add(key)

        cleaned = parsed.content.strip()
        attachments = [
            {
                "url": getattr(a, "url", ""),
                "filename": getattr(a, "filename", ""),
                "contentType": getattr(a, "content_type", ""),
                "size": getattr(a, "size", 0),
            }
            for a in (parsed.attachments or [])
        ]
        envelope = {
            "accountId": self.account_id,
            "platform": "qqbot",
            "eventType": parsed.event_type,
            "chatScope": parsed.chat_scope,
            "chatId": parsed.chat_id,
            "userId": parsed.user_id,
            "messageId": parsed.message_id,
            "text": cleaned,
            "attachments": attachments,
            "seq": seq,
        }
        # Persist accepted inbox id before confirming receipt (cursor != inbox proof).
        self._persist_inbox_id(parsed.message_id)
        try:
            self._inbox_queue.put_nowait(envelope)
        except queue.Full:
            return {"accepted": False, "reason": "inbox_queue_full"}
        return {"accepted": True, "kind": "inbound", "event": envelope}

    def send_text_chunked(
        self,
        *,
        chat_id: str,
        text: str,
        transport: Callable[[int, str, str], Dict[str, Any]],
    ) -> Dict[str, Any]:
        """Send text strictly in order, chunked to platform limit, retries=1, timeout -> unknown."""
        chunks = chunk_text(text, self.max_chunk_chars)
        if not chunks:
            return {"status": "failed", "error": "empty_text", "chunks": []}
        results: List[Dict[str, Any]] = []
        for idx, chunk in enumerate(chunks):
            try:
                # Single attempt (retries=1); timeout/ambiguous failure MUST NOT auto-retry.
                receipt = transport(idx, chat_id, chunk)
                if receipt.get("timeout"):
                    rec = {"index": idx, "size": len(chunk), "status": "unknown", "error": "send_timeout"}
                elif receipt.get("ok") and receipt.get("message_id"):
                    rec = {
                        "index": idx,
                        "size": len(chunk),
                        "status": "sent",
                        "externalMsgId": str(receipt["message_id"]),
                    }
                else:
                    rec = {
                        "index": idx,
                        "size": len(chunk),
                        "status": "failed",
                        "error": str(receipt.get("error") or "send_rejected"),
                    }
            except TimeoutError:
                rec = {"index": idx, "size": len(chunk), "status": "unknown", "error": "send_timeout"}
            except Exception as exc:
                rec = {"index": idx, "size": len(chunk), "status": "failed", "error": str(exc)}
            results.append(rec)
            self._outbox_records.append({"accountId": self.account_id, "chatId": chat_id, **rec})
            if rec["status"] == "unknown":
                # Do NOT blindly resend subsequent chunks or retry after unknown outcome.
                break
        statuses = {r["status"] for r in results}
        if statuses == {"sent"} and len(results) == len(chunks):
            overall = "sent"
        elif "unknown" in statuses:
            overall = "unknown"
        elif "sent" in statuses:
            overall = "partial"
        else:
            overall = "failed"
        return {"status": overall, "totalChunks": len(chunks), "chunks": results}

    def send_attachments(
        self,
        *,
        selected_files: List[Dict[str, Any]],
        uploader: Callable[[Dict[str, Any]], Dict[str, Any]],
    ) -> Dict[str, Any]:
        """Upload/send ONLY explicitly selected artifacts; return per-item receipts."""
        results: List[Dict[str, Any]] = []
        for item in selected_files:
            if not item.get("selected"):
                continue
            try:
                res = uploader(item)
                if res.get("ok"):
                    results.append({"id": item.get("id"), "status": "sent", "externalMsgId": str(res.get("message_id", ""))})
                else:
                    results.append({"id": item.get("id"), "status": "failed", "error": str(res.get("error") or "upload_failed")})
            except Exception as exc:
                results.append({"id": item.get("id"), "status": "failed", "error": str(exc)})
        statuses = {r["status"] for r in results}
        if not results:
            overall = "failed"
        elif statuses == {"sent"}:
            overall = "sent"
        elif "sent" in statuses:
            overall = "partial"
        else:
            overall = "failed"
        return {"status": overall, "results": results}

    def status(self) -> Dict[str, Any]:
        # NEVER return client_secret.
        sess = self.session_store.get(self.app_id)
        return {
            "accountId": self.account_id,
            "platform": "qqbot",
            "appId": self.app_id,
            "running": self._running,
            "connected": bool(self._ws_state["connected"]),
            "resumed": bool(self._ws_state["resumed"]),
            "seq": self._ws_state["seq"] if self._ws_state["seq"] is not None else sess.seq,
            "sessionId": sess.session_id,
            "heartbeat": self._ws_state["heartbeat"],
            "queuedInbound": self._inbox_queue.qsize(),
        }

    def stop(self) -> Dict[str, Any]:
        self._running = False
        self._stop_event.set()
        self._ws_state["connected"] = False
        while True:
            try:
                self._inbox_queue.get_nowait()
            except queue.Empty:
                break
        return {"stopped": True, "accountId": self.account_id}


def create_qq_account(**kwargs: Any) -> QqAccount:
    return QqAccount(**kwargs)


# CamelCase alias matching spec wording
createQqAccount = create_qq_account


def main() -> None:
    """JSON-lines stdio worker entrypoint (one account per process; secret via stdin init only)."""
    account: Optional[QqAccount] = None
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            cmd = json.loads(line)
        except Exception as exc:
            sys.stdout.write(json.dumps({"ok": False, "error": f"bad_json:{exc}"}) + "\n")
            sys.stdout.flush()
            continue
        op = cmd.get("op")
        if op == "init":
            account = create_qq_account(
                account_id=cmd["accountId"],
                app_id=cmd["appId"],
                client_secret=cmd.get("clientSecret", ""),
                state_dir=cmd["stateDir"],
                bot_user_id=cmd.get("botUserId", ""),
            )
            out = {"ok": True, "status": account.status()}
        elif account is None:
            out = {"ok": False, "error": "not_initialized"}
        elif op == "ws_frame":
            out = {"ok": True, **account.handle_ws_frame(cmd["eventType"], cmd.get("data", {}), cmd.get("seq"))}
        elif op == "status":
            out = {"ok": True, "status": account.status()}
        elif op == "stop":
            out = {"ok": True, **account.stop()}
            sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
            sys.stdout.flush()
            return
        else:
            out = {"ok": False, "error": f"unknown_op:{op}"}
        sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
