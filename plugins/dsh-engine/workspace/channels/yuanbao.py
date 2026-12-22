# -*- coding: utf-8 -*-
"""Per-account Yuanbao channel adapter wrapping upstream ``yuanbao`` (P12-W81 / A1049).

Fixes & hardening over upstream singleton adapter:
  - Strict per-account isolation (independent token cache dir, queue, dedupe set, cursor);
    never shares ``get_active()`` singleton or module-level caches across accounts.
  - ``list_all_group_members`` paginates across ALL pages via ``next_offset`` / ``is_complete``,
    tracking ``covered_pages`` and ``failed_pages``; non-advancing/duplicate offset fails
    explicitly (``partial``/``failed``) — never treats page 1 as the full group; distinguishes
    query failure (``None``) from genuinely empty group (``[]``).
  - Duplicate nickname resolution returns ``candidates`` without guessing; explicit ``user_id``
    keeps the authorized target.
  - ``send_dm_chunked`` removes silent truncation and validates every chunk via upstream
    ``send_ack.ack_from_response`` (checks BOTH ``head.status`` AND protobuf business ``code``
    and rejects malformed ACK payloads).
  - ``send_batch`` returns per-item receipts with overall ``ok`` / ``partial`` / ``failed``
    (earlier failure + last success => ``partial``, never fake ``success: true``).
  - Sticker lookup preserves upstream ``search_stickers`` / ``build_sticker_msg_body``
    (TIMFaceElem); empty sticker parameter refuses instead of sending a random sticker.
  - Receiving a group message NEVER triggers an automatic DM.
  - JSON-lines stdio entrypoint (``main()``), one account per process.
"""

from __future__ import annotations

import json
import sys
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import types

_UPSTREAM_DIR = Path(__file__).resolve().parent / "upstream"
_YB_PKG_DIR = _UPSTREAM_DIR / "yuanbao"
# Load upstream send_ack / yuanbao_proto / yuanbao_sticker under a private package
# alias so we neither shadow channels/yuanbao.py nor execute upstream __init__.py
# (which imports Hermes `gateway`).
import importlib.util as _importlib_util
_YB_NS = "_juscite_yuanbao_upstream"
if _YB_NS not in sys.modules:
    _yb_pkg = types.ModuleType(_YB_NS)
    _yb_pkg.__path__ = [str(_YB_PKG_DIR)]
    _yb_pkg.__package__ = _YB_NS
    sys.modules[_YB_NS] = _yb_pkg

def _load_yb_sub(subname: str):
    full = f"{_YB_NS}.{subname}"
    if full in sys.modules:
        return sys.modules[full]
    spec = _importlib_util.spec_from_file_location(full, _YB_PKG_DIR / f"{subname}.py")
    mod = _importlib_util.module_from_spec(spec)
    mod.__package__ = _YB_NS
    sys.modules[full] = mod
    spec.loader.exec_module(mod)
    return mod

_load_yb_sub("yuanbao_proto")
_yb_send_ack = _load_yb_sub("send_ack")
_yb_sticker = _load_yb_sub("yuanbao_sticker")
ack_from_response = _yb_send_ack.ack_from_response
STICKER_MAP = _yb_sticker.STICKER_MAP
build_sticker_msg_body = _yb_sticker.build_sticker_msg_body
search_stickers = _yb_sticker.search_stickers

YB_MAX_TEXT_CHARS = 1800
YB_INBOUND_MAX_QUEUE = 64


def chunk_text(text: str, max_chars: int = YB_MAX_TEXT_CHARS) -> List[str]:
    """Sequential non-truncating text chunking matching Yuanbao limits."""
    if not text:
        return []
    limit = max(1, int(max_chars))
    return [text[i:i + limit] for i in range(0, len(text), limit)]


class YuanbaoAccount:
    """One isolated Yuanbao account instance (zero shared singleton state)."""

    def __init__(
        self,
        *,
        account_id: str,
        bot_id: str,
        token: str,
        state_dir: str,
        max_chunk_chars: int = YB_MAX_TEXT_CHARS,
    ) -> None:
        self.account_id = str(account_id)
        self.bot_id = str(bot_id)
        # Secret stays private; never echoed in status/logs.
        self._token = str(token)
        self.max_chunk_chars = max(1, int(max_chunk_chars))
        self.state_dir = Path(state_dir) / self.account_id
        self.token_cache_dir = self.state_dir / "tokens"
        self.token_cache_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._auth_bound = False
        self._connected = False
        self._running = True
        self._auto_dm_count = 0
        self._cursor = 0
        self._seen_push_ids: set[tuple[str, str]] = set()
        self._recalled_ids: set[str] = set()
        self._inbound_queue: "deque[Dict[str, Any]]" = deque(maxlen=YB_INBOUND_MAX_QUEUE)
        self._heartbeats = 0
        self._load_state()

    def _state_path(self) -> Path:
        return self.state_dir / "yuanbao_state.json"

    def _load_state(self) -> None:
        p = self._state_path()
        if not p.exists():
            return
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            self._cursor = int(data.get("cursor", 0))
            for mid in data.get("seenPushIds", []):
                self._seen_push_ids.add((self.account_id, str(mid)))
            for mid in data.get("recalledIds", []):
                self._recalled_ids.add(str(mid))
        except Exception:
            pass

    def _save_state(self) -> None:
        with self._lock:
            payload = {
                "cursor": self._cursor,
                "seenPushIds": sorted(mid for aid, mid in self._seen_push_ids if aid == self.account_id),
                "recalledIds": sorted(self._recalled_ids),
            }
        tmp = self._state_path().with_suffix(".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self._state_path())

    def handle_auth_bind(self, response: Dict[str, Any]) -> Dict[str, Any]:
        """Handle AUTH_BIND result strictly (fail closed on nonzero status/code)."""
        res = ack_from_response(f"yuanbao:{self.account_id}", response)
        if res.get("success"):
            self._auth_bound = True
            self._connected = True
            return {"ok": True, "authBound": True}
        self._auth_bound = False
        self._connected = False
        return {"ok": False, "authBound": False, "error": res.get("error", "auth_bind_failed")}

    def handle_ping_pong(self) -> Dict[str, Any]:
        self._heartbeats += 1
        return {"ok": True, "heartbeats": self._heartbeats}

    def handle_reconnect(self) -> Dict[str, Any]:
        self._connected = self._auth_bound
        return {"ok": self._connected, "connected": self._connected}

    def handle_inbound_push(self, frame: Dict[str, Any]) -> Dict[str, Any]:
        """Persist-before-ACK bounded inbound T05 push ingestion; zero auto-DM on group messages."""
        if not self._running:
            return {"accepted": False, "reason": "account_stopped"}
        if frame.get("type") == "recall":
            mid = str(frame.get("messageId", ""))
            if mid:
                self._recalled_ids.add(mid)
                self._save_state()
            return {"accepted": True, "recalled": mid}

        msg_id = str(frame.get("messageId", "")).strip()
        if not msg_id:
            return {"accepted": False, "reason": "missing_message_id"}
        key = (self.account_id, msg_id)
        with self._lock:
            if key in self._seen_push_ids:
                return {"accepted": False, "reason": "duplicate_push", "messageId": msg_id}
            if len(self._inbound_queue) >= YB_INBOUND_MAX_QUEUE:
                return {"accepted": False, "reason": "inbound_backpressure"}
            seq = int(frame.get("seq", self._cursor + 1))
            event = {
                "accountId": self.account_id,
                "platform": "yuanbao",
                "chatType": str(frame.get("chatType", "group")),
                "chatId": str(frame.get("chatId", "")),
                "sender": str(frame.get("sender", "")),
                "messageId": msg_id,
                "text": str(frame.get("text", "")),
                "seq": seq,
                "autoDmTriggered": False,
            }
            self._seen_push_ids.add(key)
            self._cursor = max(self._cursor, seq)
            self._inbound_queue.append(event)
        self._save_state()
        return {"accepted": True, "event": event, "autoDmTriggered": False}

    def list_all_group_members(
        self,
        group_code: str,
        fetch_page: Callable[[str, int, int], Optional[Dict[str, Any]]],
        *,
        limit: int = 200,
    ) -> Dict[str, Any]:
        """Paginate ALL group member pages via ``next_offset``/``is_complete``; never fake full group."""
        if not group_code:
            return {"ok": False, "status": "failed", "error": "group_code_required", "members": []}
        members: List[Dict[str, Any]] = []
        covered_pages: List[int] = []
        failed_pages: List[Dict[str, Any]] = []
        seen_offsets: set[int] = set()
        offset = 0
        page_index = 0
        complete = False

        while True:
            if offset in seen_offsets:
                failed_pages.append({"page": page_index, "offset": offset, "error": "offset_not_advancing"})
                break
            seen_offsets.add(offset)
            try:
                page = fetch_page(group_code, offset, limit)
            except Exception as exc:
                failed_pages.append({"page": page_index, "offset": offset, "error": str(exc)})
                break
            if page is None:
                # Query failure MUST NOT be interpreted as an empty group.
                failed_pages.append({"page": page_index, "offset": offset, "error": "query_failed_none"})
                break
            page_members = page.get("members")
            if not isinstance(page_members, list):
                failed_pages.append({"page": page_index, "offset": offset, "error": "malformed_page"})
                break
            members.extend(page_members)
            covered_pages.append(page_index)
            if page.get("is_complete") is True:
                complete = True
                break
            next_offset = page.get("next_offset")
            if next_offset is None:
                if not page_members:
                    complete = True
                else:
                    failed_pages.append({"page": page_index, "offset": offset, "error": "missing_next_offset"})
                break
            try:
                next_offset_int = int(next_offset)
            except (TypeError, ValueError):
                failed_pages.append({"page": page_index, "offset": offset, "error": "invalid_next_offset"})
                break
            if next_offset_int <= offset:
                failed_pages.append({"page": page_index, "offset": offset, "error": "offset_not_advancing"})
                break
            offset = next_offset_int
            page_index += 1

        if complete and not failed_pages:
            status = "complete"
            ok = True
        elif members:
            status = "partial"
            ok = False
        else:
            status = "failed"
            ok = False

        return {
            "ok": ok,
            "status": status,
            "groupCode": group_code,
            "total": len(members),
            "members": members,
            "coveredPages": covered_pages,
            "failedPages": failed_pages,
            "isEmpty": bool(complete and not failed_pages and len(members) == 0),
        }

    def query_group_info(
        self,
        group_code: str,
        fetch_info: Callable[[str], Optional[Dict[str, Any]]],
    ) -> Dict[str, Any]:
        info = fetch_info(group_code)
        if info is None:
            return {"ok": False, "status": "query_failed", "error": "query_group_info_returned_none"}
        return {"ok": True, "status": "ok", "info": info}

    def resolve_recipient(
        self,
        members: List[Dict[str, Any]],
        *,
        name: str = "",
        user_id: str = "",
    ) -> Dict[str, Any]:
        """Explicit ``user_id`` keeps authorized target; duplicate nickname returns candidates."""
        if user_id:
            return {"ok": True, "userId": str(user_id), "resolution": "explicit_user_id"}
        if not name:
            return {"ok": False, "error": "recipient_required"}
        filt = name.strip().lower()
        matched = [
            m for m in members
            if filt in str(m.get("nickname") or m.get("nick_name") or "").lower()
        ]
        if not matched:
            return {"ok": False, "error": "member_not_found"}
        if len(matched) > 1:
            return {
                "ok": False,
                "error": "ambiguous_nickname",
                "candidates": [
                    {"user_id": m.get("user_id", ""), "nickname": m.get("nickname", m.get("nick_name", ""))}
                    for m in matched
                ],
            }
        return {"ok": True, "userId": str(matched[0].get("user_id", "")), "resolution": "unique_nickname"}

    def send_dm_chunked(
        self,
        *,
        target_user_id: str,
        text: str,
        transport: Callable[[int, str, str], Any],
    ) -> Dict[str, Any]:
        """Sequential chunked DM (no silent truncation) with dual send_ack validation."""
        chunks = chunk_text(text, self.max_chunk_chars)
        if not chunks:
            return {"ok": False, "status": "failed", "error": "empty_text", "chunks": []}
        results: List[Dict[str, Any]] = []
        for idx, chunk in enumerate(chunks):
            try:
                raw_resp = transport(idx, target_user_id, chunk)
            except TimeoutError:
                results.append({"index": idx, "status": "unknown", "error": "send_timeout"})
                break
            except Exception as exc:
                results.append({"index": idx, "status": "failed", "error": str(exc)})
                continue
            ack = ack_from_response(f"yuanbao:{self.account_id}", raw_resp)
            if ack.get("success"):
                results.append({"index": idx, "status": "sent", "msgKey": ack.get("msg_key", "")})
            else:
                results.append({"index": idx, "status": "failed", "error": ack.get("error", "send_rejected")})
        statuses = {r["status"] for r in results}
        if statuses == {"sent"} and len(results) == len(chunks):
            overall = "ok"
        elif "unknown" in statuses:
            overall = "unknown"
        elif "sent" in statuses:
            overall = "partial"
        else:
            overall = "failed"
        return {"ok": overall == "ok", "status": overall, "totalChunks": len(chunks), "chunks": results}

    def send_batch(
        self,
        *,
        items: List[Dict[str, Any]],
        transport: Callable[[Dict[str, Any]], Any],
    ) -> Dict[str, Any]:
        """Per-item send receipts; earlier failure + last success => status='partial', NOT ok=True."""
        results: List[Dict[str, Any]] = []
        for item in items:
            if item.get("kind") == "media" and not item.get("selectedArtifact"):
                results.append({"id": item.get("id"), "status": "failed", "error": "artifact_selection_required"})
                continue
            try:
                raw_resp = transport(item)
                ack = ack_from_response(f"yuanbao:{self.account_id}", raw_resp)
                if ack.get("success"):
                    results.append({"id": item.get("id"), "status": "sent", "msgKey": ack.get("msg_key", "")})
                else:
                    results.append({"id": item.get("id"), "status": "failed", "error": ack.get("error", "send_rejected")})
            except Exception as exc:
                results.append({"id": item.get("id"), "status": "failed", "error": str(exc)})
        statuses = {r["status"] for r in results}
        if results and statuses == {"sent"}:
            overall = "ok"
        elif "sent" in statuses:
            overall = "partial"
        else:
            overall = "failed"
        return {"ok": overall == "ok", "status": overall, "results": results}

    def search_stickers(self, query: str, limit: int = 10) -> List[Dict[str, Any]]:
        return search_stickers(query, limit=limit)

    def build_sticker_payload(self, sticker: str) -> Dict[str, Any]:
        """Build TIMFaceElem from explicit sticker name or id; empty input NEVER picks random."""
        key = str(sticker or "").strip()
        if not key:
            return {"ok": False, "error": "sticker_required_no_random"}
        match = STICKER_MAP.get(key)
        if match is None:
            for s in STICKER_MAP.values():
                if s["sticker_id"] == key:
                    match = s
                    break
        if match is None:
            return {"ok": False, "error": f"sticker_not_found:{key}"}
        return {"ok": True, "sticker": match, "msgBody": build_sticker_msg_body(match)}

    def status(self) -> Dict[str, Any]:
        # NEVER leak token.
        return {
            "accountId": self.account_id,
            "platform": "yuanbao",
            "botId": self.bot_id,
            "running": self._running,
            "authBound": self._auth_bound,
            "connected": self._connected,
            "cursor": self._cursor,
            "heartbeats": self._heartbeats,
            "queuedInbound": len(self._inbound_queue),
            "recalledCount": len(self._recalled_ids),
            "autoDmCount": self._auto_dm_count,
        }

    def stop(self) -> Dict[str, Any]:
        self._running = False
        self._connected = False
        self._inbound_queue.clear()
        return {"stopped": True, "accountId": self.account_id}


def create_yuanbao_account(**kwargs: Any) -> YuanbaoAccount:
    return YuanbaoAccount(**kwargs)


# CamelCase alias matching spec wording
createYuanbaoAccount = create_yuanbao_account


def main() -> None:
    """JSON-lines stdio worker entrypoint (one account per process)."""
    account: Optional[YuanbaoAccount] = None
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
            account = create_yuanbao_account(
                account_id=cmd["accountId"],
                bot_id=cmd["botId"],
                token=cmd.get("token", ""),
                state_dir=cmd["stateDir"],
            )
            out = {"ok": True, "status": account.status()}
        elif account is None:
            out = {"ok": False, "error": "not_initialized"}
        elif op == "push":
            out = {"ok": True, **account.handle_inbound_push(cmd.get("frame", {}))}
        elif op == "search_sticker":
            out = {"ok": True, "stickers": account.search_stickers(cmd.get("query", ""), cmd.get("limit", 10))}
        elif op == "build_sticker":
            out = account.build_sticker_payload(cmd.get("sticker", ""))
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
