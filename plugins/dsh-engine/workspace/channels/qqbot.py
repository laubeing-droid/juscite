# -*- coding: utf-8 -*-
"""Thin QQ Bot account adapter wrapping upstream ``qqbot_agent_sdk`` (P12-W81 / A1048).

Provides per-account ``QqAccount``, strict ``(account_id, message_id)`` deduplication,
persist-before-ACK inbox receipts, one-shot ``ApprovalTicketStore``, and JSON-lines stdio ``main()``.
"""

from __future__ import annotations

import json
import queue
import re
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

_WS_ROOT = str(Path(__file__).resolve().parent.parent)
if _WS_ROOT not in sys.path:
    sys.path.insert(0, _WS_ROOT)
_UPSTREAM_PARENT = str(Path(__file__).resolve().parent / "upstream")
if _UPSTREAM_PARENT not in sys.path:
    # Append (do not prepend) so `import yuanbao` still resolves channels/yuanbao.py.
    sys.path.append(_UPSTREAM_PARENT)

from infra.channels.py_common import aggregate_status, atomic_write_json, chunk_text_by, run_stdio_loop
from qqbot_agent_sdk.event_parser import EventParser, InboundEvent
from qqbot_agent_sdk.session_store import WSSessionStore

QQ_MAX_TEXT_CHARS = 1800
_AT_MENTION_RE = re.compile(r"^\s*<@!?[^>]+>\s*|\s*@[^\s]+\s*")


def chunk_text(text: str, max_chars: int = QQ_MAX_TEXT_CHARS) -> List[str]:
    """Split over-long text into ordered chunks without silent truncation."""
    return chunk_text_by(text, max_chars)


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
            if (t.account_id, t.chat_id, t.sender, t.call_id, t.version) != (
                account_id, chat_id, sender, call_id, version
            ):
                return {"ok": False, "error": "approval_binding_mismatch"}
            t.consumed = True
            return {"ok": True, "ticketId": t.ticket_id, "decision": decision, "scope": "once"}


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
        atomic_write_json(self._inbox_path(), mids)

    def _handle_control_frame(self, event_type: str, data: Dict[str, Any], seq: Optional[int]) -> Optional[Dict[str, Any]]:
        if event_type == "READY":
            sid = str(data.get("session_id", ""))
            self._ws_state["connected"] = True
            self._ws_state["resumed"] = False
            self.session_store.save(
                self.app_id, sid, seq=seq if seq is not None else 0,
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
        return None

    def handle_ws_frame(self, event_type: str, data: Dict[str, Any], seq: Optional[int] = None) -> Dict[str, Any]:
        """Thread-safe ingestion of one WS dispatch frame (READY/RESUMED/HEARTBEAT/C2C/GROUP/GUILD/DM)."""
        if not self._running or self._stop_event.is_set():
            return {"accepted": False, "reason": "account_stopped"}
        if seq is not None:
            self._ws_state["seq"] = int(seq)
        ctrl = self._handle_control_frame(event_type, data, seq)
        if ctrl is not None:
            return ctrl
        parsed: Optional[InboundEvent] = EventParser.parse(event_type, data)
        if parsed is None:
            return {"accepted": False, "reason": "unknown_or_unsupported_event", "eventType": event_type}
        if self.bot_user_id and parsed.user_id == self.bot_user_id:
            return {"accepted": False, "reason": "bot_echo_filtered"}
        key = (self.account_id, str(parsed.message_id))
        with self._seen_lock:
            if key in self._seen_ids:
                return {"accepted": False, "reason": "duplicate_message_id", "messageId": parsed.message_id}
            self._seen_ids.add(key)
        attachments = [
            {"url": getattr(a, "url", ""), "filename": getattr(a, "filename", ""),
             "contentType": getattr(a, "content_type", ""), "size": getattr(a, "size", 0)}
            for a in (parsed.attachments or [])
        ]
        envelope = {
            "accountId": self.account_id, "platform": "qqbot", "eventType": parsed.event_type,
            "chatScope": parsed.chat_scope, "chatId": parsed.chat_id, "userId": parsed.user_id,
            "messageId": parsed.message_id, "text": parsed.content.strip(), "attachments": attachments, "seq": seq,
        }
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
                receipt = transport(idx, chat_id, chunk)
                if receipt.get("timeout"):
                    rec = {"index": idx, "size": len(chunk), "status": "unknown", "error": "send_timeout"}
                elif receipt.get("ok") and receipt.get("message_id"):
                    rec = {"index": idx, "size": len(chunk), "status": "sent", "externalMsgId": str(receipt["message_id"])}
                else:
                    rec = {"index": idx, "size": len(chunk), "status": "failed", "error": str(receipt.get("error") or "send_rejected")}
            except TimeoutError:
                rec = {"index": idx, "size": len(chunk), "status": "unknown", "error": "send_timeout"}
            except Exception as exc:
                rec = {"index": idx, "size": len(chunk), "status": "failed", "error": str(exc)}
            results.append(rec)
            self._outbox_records.append({"accountId": self.account_id, "chatId": chat_id, **rec})
            if rec["status"] == "unknown":
                break
        return {"status": aggregate_status(results, expected_count=len(chunks), all_ok_label="sent"), "totalChunks": len(chunks), "chunks": results}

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
        return {"status": aggregate_status(results, all_ok_label="sent"), "results": results}

    def status(self) -> Dict[str, Any]:
        sess = self.session_store.get(self.app_id)
        return {
            "accountId": self.account_id, "platform": "qqbot", "appId": self.app_id, "running": self._running,
            "connected": bool(self._ws_state["connected"]), "resumed": bool(self._ws_state["resumed"]),
            "seq": self._ws_state["seq"] if self._ws_state["seq"] is not None else sess.seq,
            "sessionId": sess.session_id, "heartbeat": self._ws_state["heartbeat"], "queuedInbound": self._inbox_queue.qsize(),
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


createQqAccount = create_qq_account


def main() -> None:
    """JSON-lines stdio worker entrypoint (one account per process; secret via stdin init only)."""
    state: Dict[str, Optional[QqAccount]] = {"account": None}

    def dispatch(cmd: Dict[str, Any]) -> Tuple[Dict[str, Any], bool]:
        op = cmd.get("op")
        account = state["account"]
        if op == "init":
            account = create_qq_account(
                account_id=cmd["accountId"], app_id=cmd["appId"], client_secret=cmd.get("clientSecret", ""),
                state_dir=cmd["stateDir"], bot_user_id=cmd.get("botUserId", ""),
            )
            state["account"] = account
            return {"ok": True, "status": account.status()}, False
        if account is None:
            return {"ok": False, "error": "not_initialized"}, False
        if op == "ws_frame":
            return {"ok": True, **account.handle_ws_frame(cmd["eventType"], cmd.get("data", {}), cmd.get("seq"))}, False
        if op == "status":
            return {"ok": True, "status": account.status()}, False
        if op == "stop":
            return {"ok": True, **account.stop()}, True
        return {"ok": False, "error": f"unknown_op:{op}"}, False

    run_stdio_loop(dispatch)


if __name__ == "__main__":
    main()
