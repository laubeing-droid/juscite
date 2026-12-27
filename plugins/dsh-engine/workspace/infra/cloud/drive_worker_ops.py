"""Shared helpers and upload/sync engine for cloud-drive-worker.py."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

DEFAULT_CHUNK_SIZE = 327680 * 10  # 3.2 MiB (multiple of 320 KiB per Graph API)
DEFAULT_TIMEOUT_SECONDS = 30
GOOGLE_EXPORT_MAP = {
    "application/vnd.google-apps.document": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.google-apps.spreadsheet": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.google-apps.presentation": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}


def _emit(event: Dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(event, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _optional_sdk_available() -> Dict[str, bool]:
    out = {}
    for mod in ("googleapiclient", "httplib2", "oauth2client"):
        try:
            __import__(mod)
            out[mod] = True
        except Exception:
            out[mod] = False
    return out


def _sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _safe_rel(root: str, full_path: str) -> str:
    rel = os.path.relpath(full_path, root).replace("\\", "/")
    if rel.startswith("../") or rel == ".." or os.path.isabs(rel):
        raise ValueError(f"path_outside_root:{rel}")
    return rel


def _safe_join(root: str, rel_path: str) -> str:
    norm = rel_path.replace("\\", "/").lstrip("/")
    if not norm or ".." in norm.split("/"):
        raise ValueError(f"invalid_rel_path:{rel_path}")
    target, base = os.path.realpath(os.path.join(root, norm)), os.path.realpath(root)
    if target != base and not target.startswith(base + os.sep):
        raise ValueError(f"path_escape:{rel_path}")
    return target


def _parse_iso_epoch(value: Optional[str]) -> float:
    if not value:
        return 0.0
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0.0


def _iso_from_epoch(epoch: float) -> str:
    return datetime.fromtimestamp(epoch, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _http_request(
    url: str, method: str = "GET", headers: Optional[Dict[str, str]] = None,
    body: Optional[bytes] = None, timeout: int = DEFAULT_TIMEOUT_SECONDS,
) -> Tuple[int, Dict[str, str], bytes]:
    req = urllib.request.Request(url, data=body, method=method)
    for key, val in (headers or {}).items():
        req.add_header(key, val)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return int(resp.getcode() or 200), {k.lower(): v for k, v in resp.headers.items()}, resp.read()
    except urllib.error.HTTPError as err:
        rh = {k.lower(): v for k, v in (err.headers.items() if err.headers else [])}
        return int(err.code), rh, (err.read() if err.fp else b"")


def _auth_headers(credentials: Dict[str, Any], extra: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    token = str(credentials.get("access_token") or "")
    headers: Dict[str, str] = {"Authorization": f"Bearer {token}"} if token else {}
    if extra:
        headers.update(extra)
    return headers


def _scan_local(local_root: str) -> Dict[str, Dict[str, Any]]:
    result: Dict[str, Dict[str, Any]] = {}
    if not os.path.isdir(local_root):
        return result
    for dirpath, dirnames, filenames in os.walk(local_root):
        dirnames[:] = [d for d in dirnames if d not in (".recycle", ".sync-conflicts", ".tmp")]
        for name in filenames:
            if name.startswith("~") or name.endswith(".syncpart"):
                continue
            full = os.path.join(dirpath, name)
            if not os.path.isfile(full):
                continue
            rel, st = _safe_rel(local_root, full), os.stat(full)
            result[rel] = {
                "path": rel, "full_path": full, "size": int(st.st_size), "mtime": float(st.st_mtime),
                "sha256": _sha256_file(full) if st.st_size > 0 else "",
            }
    return result


def _recycle_local(local_root: str, rel_path: str, tag: str = "deleted") -> str:
    src = _safe_join(local_root, rel_path)
    if not os.path.exists(src):
        return ""
    stamp = datetime.now(tz=timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    dest = _safe_join(os.path.join(local_root, ".recycle", f"{stamp}_{tag}"), rel_path)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    shutil.move(src, dest)
    return os.path.relpath(dest, local_root).replace("\\", "/")


def _write_atomic(local_root: str, rel_path: str, data: bytes, mtime: Optional[float] = None) -> str:
    dest = _safe_join(local_root, rel_path)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".syncpart-", dir=os.path.dirname(dest))
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        if mtime and mtime > 0:
            os.utime(tmp_path, (mtime, mtime))
        os.replace(tmp_path, dest)
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise
    return dest


def _conflict_copy_path(rel_path: str, side: str) -> str:
    root, ext = os.path.splitext(rel_path)
    return f"{root}.conflict-{side}-{datetime.now(tz=timezone.utc).strftime('%Y%m%dT%H%M%SZ')}{ext}"


def _classify_both(rel: str, loc: Dict[str, Any], rem: Dict[str, Any], base: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if rem.get("deleted"):
        return {"path": rel, "action": "deleted_remote", "side": "remote", "local": loc, "remote": rem, "remote_id": rem.get("id")}
    if loc["size"] == 0 and int(rem.get("size") or 0) == 0:
        return {"path": rel, "action": "zero_byte", "side": "both", "local": loc, "remote": rem, "remote_id": rem.get("id")}
    rem_mtime = float(rem.get("mtime") or 0.0)
    if base:
        loc_ch = (base.get("local_hash") and loc["sha256"] != base.get("local_hash")) or abs(loc["mtime"] - float(base.get("local_mtime") or 0.0)) > 3
        rem_ch = (base.get("remote_version") and str(rem.get("version") or "") != str(base.get("remote_version") or "")) or abs(rem_mtime - float(base.get("remote_mtime") or 0.0)) > 3
    else:
        loc_ch, rem_ch = loc["mtime"] - rem_mtime > 3, rem_mtime - loc["mtime"] > 3
        if not loc_ch and not rem_ch and loc["size"] != int(rem.get("size") or 0):
            loc_ch = rem_ch = True
    if loc_ch and rem_ch:
        return {"path": rel, "action": "both_modified", "side": "both", "local": loc, "remote": rem, "remote_id": rem.get("id"), "local_mtime": loc["mtime"], "remote_mtime": rem.get("mtime"), "remote_version": rem.get("version")}
    if loc_ch:
        return {"path": rel, "action": "local_modified", "side": "local", "local": loc, "remote": rem, "remote_id": rem.get("id")}
    if rem_ch:
        return {"path": rel, "action": "remote_modified", "side": "remote", "local": loc, "remote": rem, "remote_id": rem.get("id")}
    return None


def _classify_changes(local_map: Dict[str, Dict[str, Any]], remote_map: Dict[str, Dict[str, Any]], baseline: Dict[str, Dict[str, Any]]) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    for rel in sorted(set(local_map.keys()) | set(remote_map.keys()) | set(baseline.keys())):
        loc, rem, base = local_map.get(rel), remote_map.get(rel), baseline.get(rel)
        if loc and not rem:
            if loc["size"] == 0:
                items.append({"path": rel, "action": "zero_byte", "side": "local", "local": loc, "remote": None})
            elif base:
                items.append({"path": rel, "action": "deleted_remote", "side": "remote", "local": loc, "remote": None, "remote_id": base.get("remote_id")})
            else:
                items.append({"path": rel, "action": "local_added", "side": "local", "local": loc, "remote": None})
        elif rem and not loc:
            if rem.get("deleted"):
                continue
            if int(rem.get("size") or 0) == 0:
                items.append({"path": rel, "action": "zero_byte", "side": "remote", "local": None, "remote": rem, "remote_id": rem.get("id")})
            elif base:
                items.append({"path": rel, "action": "deleted_local", "side": "local", "local": None, "remote": rem, "remote_id": rem.get("id")})
            else:
                items.append({"path": rel, "action": "remote_added", "side": "remote", "local": None, "remote": rem, "remote_id": rem.get("id")})
        elif loc and rem:
            entry = _classify_both(rel, loc, rem, base)
            if entry:
                items.append(entry)
    return items


def _create_onedrive_session(
    http: Callable[..., Tuple[int, Dict[str, str], bytes]], base_url: str, folder_id: str,
    name: str, json_headers: Dict[str, str], resume_url: Optional[str], resume_offset: int, timeout: int,
) -> Tuple[Optional[str], int, Optional[Dict[str, Any]]]:
    start_byte = max(0, int(resume_offset))
    if resume_url:
        return resume_url, start_byte, None
    url = f"{base_url}/me/drive/items/{urllib.parse.quote(folder_id)}:/{urllib.parse.quote(name)}:/createUploadSession"
    body = json.dumps({"item": {"@microsoft.graph.conflictBehavior": "replace", "name": name}}, sort_keys=True).encode("utf-8")
    status, _rh, content = http(url, "POST", json_headers, body, timeout=timeout)
    if status not in (200, 201):
        return None, start_byte, {"ok": False, "error": f"onedrive_upload_session_failed:{status}", "status": status}
    session = json.loads(content.decode("utf-8") or "{}")
    upload_url = session.get("uploadUrl")
    if not upload_url:
        return None, start_byte, {"ok": False, "error": "onedrive_upload_url_missing", "status": status}
    if session.get("nextExpectedRanges"):
        first = str(session["nextExpectedRanges"][0]).split("-", 1)[0]
        if first.isdigit():
            start_byte = int(first)
    return upload_url, start_byte, None


def _upload_onedrive_chunks(
    http: Callable[..., Tuple[int, Dict[str, str], bytes]], the_path: str, upload_url: str,
    start_byte: int, total_bytes: int, chunk_size: int, headers_base: Optional[Dict[str, str]],
    timeout: int, item_id: Optional[str], is_cancelled: Callable[[], bool],
) -> Tuple[Optional[str], List[str], Optional[Dict[str, Any]]]:
    ranges_sent: List[str] = []
    with open(the_path, "rb") as fh:
        fh.seek(start_byte)
        while start_byte < total_bytes:
            if is_cancelled():
                return item_id, ranges_sent, {"ok": False, "cancelled": True, "error": "cancelled", "resume_url": upload_url, "resume_offset": start_byte, "ranges": ranges_sent}
            chunk = fh.read(min(int(chunk_size), total_bytes - start_byte))
            content_range = f"bytes {start_byte}-{start_byte + len(chunk) - 1}/{total_bytes}"
            chunk_headers = {**(headers_base or {}), "Content-Length": str(len(chunk)), "Content-Range": content_range, "Content-Type": "application/octet-stream"}
            try:
                status, _rh, content = http(upload_url, "PUT", chunk_headers, chunk, timeout=timeout)
            except Exception as err:
                return item_id, ranges_sent, {"ok": False, "uncertain": True, "error": f"onedrive_chunk_transport_error:{type(err).__name__}", "resume_url": upload_url, "resume_offset": start_byte, "ranges": ranges_sent}
            ranges_sent.append(content_range)
            next_start = start_byte + len(chunk)
            if next_start >= total_bytes:
                if status not in (200, 201):
                    return item_id, ranges_sent, {"ok": False, "uncertain": status >= 500, "error": f"onedrive_final_chunk_failed:{status}", "status": status, "resume_url": upload_url, "resume_offset": start_byte, "ranges": ranges_sent}
                item_id = item_id or (json.loads(content.decode("utf-8") or "{}") if content else {}).get("id")
                start_byte = next_start
            else:
                if status != 202:
                    return item_id, ranges_sent, {"ok": False, "uncertain": status >= 500, "error": f"onedrive_intermediate_chunk_failed:{status}", "status": status, "resume_url": upload_url, "resume_offset": start_byte, "ranges": ranges_sent}
                expected = (json.loads(content.decode("utf-8") or "{}") if content else {}).get("nextExpectedRanges") or []
                first = str(expected[0]).split("-", 1)[0] if expected else ""
                start_byte = int(first) if first.isdigit() else next_start
    return item_id, ranges_sent, None


def onedrive_upload_impl(
    http: Callable[..., Tuple[int, Dict[str, str], bytes]], folder_id: str, data: Dict[str, Any],
    the_path: str, new_item_id: Optional[str], base_url: str, headers_base: Optional[Dict[str, str]],
    chunk_size: int, resume_url: Optional[str], resume_offset: int, timeout: int, is_cancelled: Callable[[], bool],
) -> Dict[str, Any]:
    total_bytes = os.path.getsize(the_path)
    name = os.path.basename(str(data.get("name") or os.path.basename(the_path)))
    json_headers = {**(headers_base or {}), "Content-Type": "application/json"}
    if total_bytes == 0:
        url = f"{base_url}/me/drive/items/{urllib.parse.quote(folder_id)}:/{urllib.parse.quote(name)}:/content"
        status, _rh, content = http(url, "PUT", {**(headers_base or {}), "Content-Type": "text/plain"}, b"", timeout=timeout)
        if status not in (200, 201):
            return {"ok": False, "error": f"onedrive_zero_byte_put_failed:{status}", "status": status}
        return {"ok": True, "id": new_item_id or json.loads(content.decode("utf-8") or "{}").get("id"), "bytes": 0, "ranges": []}
    upload_url, start_byte, err = _create_onedrive_session(http, base_url, folder_id, name, json_headers, resume_url, resume_offset, timeout)
    if err or not upload_url:
        return err or {"ok": False, "error": "onedrive_upload_url_missing"}
    item_id, ranges_sent, chunk_err = _upload_onedrive_chunks(http, the_path, upload_url, start_byte, total_bytes, chunk_size, headers_base, timeout, new_item_id, is_cancelled)
    if chunk_err:
        return chunk_err
    if not item_id:
        return {"ok": False, "uncertain": True, "error": "onedrive_item_id_missing", "ranges": ranges_sent}
    patch_data = dict(data)
    if isinstance(patch_data.get("fileSystemInfo"), dict) and "createdDateTime" in patch_data["fileSystemInfo"]:
        patch_data["fileSystemInfo"] = {k: v for k, v in patch_data["fileSystemInfo"].items() if k != "createdDateTime"}
    patch_data["name"] = name
    status, _rh, _c = http(f"{base_url}/me/drive/items/{urllib.parse.quote(str(item_id))}", "PATCH", json_headers, json.dumps(patch_data, sort_keys=True).encode("utf-8"), timeout=timeout)
    if status not in (200, 201):
        return {"ok": False, "error": f"onedrive_patch_metadata_failed:{status}", "status": status, "id": item_id, "ranges": ranges_sent}
    return {"ok": True, "id": item_id, "bytes": total_bytes, "ranges": ranges_sent}


def _handle_conflict(item: Dict[str, Any], conflict_policy: str, local_root: str, download_fn: Callable[[Dict[str, Any]], Tuple[int, bytes]], counts: Dict[str, int]) -> bool:
    rel, action = item["path"], item["action"]
    counts["conflicts"] += 1
    if conflict_policy == "manual":
        _emit({"path": rel, "action": action, "status": "conflict", "conflict": True, "remote_id": item.get("remote_id")})
        return True
    if conflict_policy == "keep_both":
        status, content = download_fn(item)
        if status == 200:
            copy_rel = _conflict_copy_path(rel, "remote")
            mtime = item["remote"].get("mtime") if item.get("remote") else item.get("remote_mtime")
            _write_atomic(local_root, copy_rel, content, mtime)
            _emit({"path": rel, "conflict_copy": copy_rel, "action": action, "status": "conflict_kept_both", "conflict": True, "remote_id": item.get("remote_id")})
        else:
            counts["failed"] += 1
            _emit({"path": rel, "action": action, "status": "failed", "conflict": True, "error": f"conflict_download_failed:{status}"})
        return True
    return False


def run_provider_sync(
    provider: str, payload: Dict[str, Any], list_remote_fn: Callable[[], Dict[str, Dict[str, Any]]],
    download_fn: Callable[[Dict[str, Any]], Tuple[int, bytes]], upload_fn: Callable[[Dict[str, Any]], Dict[str, Any]],
    download_err_prefix: str, is_cancelled: Callable[[], bool],
) -> Dict[str, Any]:
    local_root, credentials = str(payload.get("local_root") or ""), payload.get("credentials") or {}
    direction, conflict_policy = str(payload.get("direction") or "bidirectional"), str(payload.get("conflict_policy") or "keep_both")
    if not credentials.get("access_token"):
        return {"ok": False, "error": "credentials_missing"}
    if not local_root:
        return {"ok": False, "error": "local_root_required"}
    diff = _classify_changes(_scan_local(local_root), list_remote_fn(), payload.get("baseline") or {})
    counts = {"copied_to_local": 0, "copied_to_remote": 0, "recycled": 0, "conflicts": 0, "skipped": 0, "failed": 0}
    allow_pull, allow_push = direction in ("bidirectional", "pull"), direction in ("bidirectional", "push")
    for item in diff:
        rel, action = item["path"], item["action"]
        if is_cancelled():
            _emit({"path": rel, "action": action, "status": "cancelled"})
            return {"ok": False, "cancelled": True, "counts": counts}
        if direction == "plan":
            _emit({"path": rel, "action": action, "status": "planned", "remote_id": item.get("remote_id")})
        elif action == "zero_byte":
            counts["skipped"] += 1
            _emit({"path": rel, "action": action, "status": "skipped", "error": "zero_byte_file"})
        elif action == "both_modified" and _handle_conflict(item, conflict_policy, local_root, download_fn, counts):
            continue
        elif action in ("remote_added", "remote_modified") or (action == "both_modified" and conflict_policy == "remote_wins"):
            if not allow_pull:
                counts["skipped"] += 1
                _emit({"path": rel, "action": action, "status": "skipped"})
                continue
            status, content = download_fn(item)
            if status != 200:
                counts["failed"] += 1
                _emit({"path": rel, "action": action, "status": "failed", "error": f"{download_err_prefix}:{status}", "remote_id": item.get("remote_id")})
                continue
            _write_atomic(local_root, rel, content, item["remote"].get("mtime"))
            counts["copied_to_local"] += 1
            _emit({"path": rel, "action": action, "status": "ok", "remote_id": item.get("remote_id"), "bytes": len(content)})
        elif action in ("local_added", "local_modified") or (action == "both_modified" and conflict_policy == "local_wins"):
            if not allow_push:
                counts["skipped"] += 1
                _emit({"path": rel, "action": action, "status": "skipped"})
                continue
            res = upload_fn(item)
            counts["copied_to_remote" if res.get("ok") else "failed"] += 1
            _emit({"path": rel, "action": action, **{k: v for k, v in res.items() if k != "ok"}})
        elif action == "deleted_remote":
            counts["recycled"] += 1
            _emit({"path": rel, "action": action, "status": "recycled", "recycled_to": _recycle_local(local_root, rel, "remote_deleted"), "remote_id": item.get("remote_id")})
        elif action == "deleted_local":
            counts["skipped"] += 1
            _emit({"path": rel, "action": action, "status": "skipped_preserve_evidence", "remote_id": item.get("remote_id")})
    return {"ok": counts["failed"] == 0, "provider": provider, "direction": direction, "conflict_policy": conflict_policy, "counts": counts, "diff_count": len(diff)}
