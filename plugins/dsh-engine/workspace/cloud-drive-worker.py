#!/usr/bin/env python3
"""
Cloud drive bidirectional sync worker (Google Drive & OneDrive).

Provenance / License:
  Adapted from docassemble (MIT License):
    docassemble/docassemble_webapp/docassemble/webapp/tasks/tasks.py
      - sync_with_google_drive (line 87)
      - sync_with_onedrive (line 375)
      - onedrive_upload (line 673)
  Adaptations:
    - Removed Flask app context, RedisCredStorage, Celery task decorator,
      and SavedFile/playground directory assumptions.
    - Reads a single JSON payload from stdin; credentials stay strictly in
      memory and are never written to disk or printed to stdout/stderr.
    - Outputs JSON-lines (one per file action + final summary line).
    - Adds conflict detection (both_modified) honoring conflict_policy without
      silent overwrites; deletions move local files to .recycle/ instead of
      permanently removing evidence originals.
    - Adds resumable OneDrive uploadSession support (Content-Range, 202
      intermediate chunks, 200/201 final chunk, nextExpectedRanges).
    - Uses stdlib urllib.request so synthetic loopback and REST sync work
      even before optional google-api-python-client/httplib2/oauth2client
      wheels are installed; reports optional_sdk_available accurately.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import signal
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

DEFAULT_CHUNK_SIZE = 327680 * 10  # 3.2 MiB (multiple of 320 KiB per Graph API)
DEFAULT_TIMEOUT_SECONDS = 30
CANCELLED = False


def _on_cancel(_signum: int, _frame: Any) -> None:
    global CANCELLED
    CANCELLED = True


signal.signal(signal.SIGTERM, _on_cancel)
signal.signal(signal.SIGINT, _on_cancel)


def _emit(event: Dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(event, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _optional_sdk_available() -> Dict[str, bool]:
    available = {}
    for mod in ("googleapiclient", "httplib2", "oauth2client"):
        try:
            __import__(mod)
            available[mod] = True
        except Exception:
            available[mod] = False
    return available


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
    target = os.path.realpath(os.path.join(root, norm))
    base = os.path.realpath(root)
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
    url: str,
    method: str = "GET",
    headers: Optional[Dict[str, str]] = None,
    body: Optional[bytes] = None,
    timeout: int = DEFAULT_TIMEOUT_SECONDS,
) -> Tuple[int, Dict[str, str], bytes]:
    req = urllib.request.Request(url, data=body, method=method)
    for key, val in (headers or {}).items():
        req.add_header(key, val)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = int(resp.getcode() or 200)
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            return status, resp_headers, resp.read()
    except urllib.error.HTTPError as err:
        resp_headers = {k.lower(): v for k, v in (err.headers.items() if err.headers else [])}
        data = err.read() if err.fp else b""
        return int(err.code), resp_headers, data


def _auth_headers(credentials: Dict[str, Any], extra: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    token = str(credentials.get("access_token") or "")
    headers: Dict[str, str] = {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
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
            rel = _safe_rel(local_root, full)
            st = os.stat(full)
            result[rel] = {
                "path": rel,
                "full_path": full,
                "size": int(st.st_size),
                "mtime": float(st.st_mtime),
                "sha256": _sha256_file(full) if st.st_size > 0 else "",
            }
    return result


def _recycle_local(local_root: str, rel_path: str, tag: str = "deleted") -> str:
    src = _safe_join(local_root, rel_path)
    if not os.path.exists(src):
        return ""
    stamp = datetime.now(tz=timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    dest_dir = os.path.join(local_root, ".recycle", f"{stamp}_{tag}")
    dest = _safe_join(dest_dir, rel_path)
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
    stamp = datetime.now(tz=timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    return f"{root}.conflict-{side}-{stamp}{ext}"


def _classify_changes(
    local_map: Dict[str, Dict[str, Any]],
    remote_map: Dict[str, Dict[str, Any]],
    baseline: Dict[str, Dict[str, Any]],
) -> List[Dict[str, Any]]:
    all_paths = sorted(set(local_map.keys()) | set(remote_map.keys()) | set(baseline.keys()))
    items: List[Dict[str, Any]] = []
    for rel in all_paths:
        loc = local_map.get(rel)
        rem = remote_map.get(rel)
        base = baseline.get(rel)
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
            if rem.get("deleted"):
                items.append({"path": rel, "action": "deleted_remote", "side": "remote", "local": loc, "remote": rem, "remote_id": rem.get("id")})
                continue
            if loc["size"] == 0 and int(rem.get("size") or 0) == 0:
                items.append({"path": rel, "action": "zero_byte", "side": "both", "local": loc, "remote": rem, "remote_id": rem.get("id")})
                continue
            if base:
                loc_changed = (
                    (base.get("local_hash") and loc["sha256"] != base.get("local_hash"))
                    or abs(loc["mtime"] - float(base.get("local_mtime") or 0.0)) > 3
                )
                rem_changed = (
                    (base.get("remote_version") and str(rem.get("version") or "") != str(base.get("remote_version") or ""))
                    or abs(float(rem.get("mtime") or 0.0) - float(base.get("remote_mtime") or 0.0)) > 3
                )
            else:
                loc_changed = loc["mtime"] - float(rem.get("mtime") or 0.0) > 3
                rem_changed = float(rem.get("mtime") or 0.0) - loc["mtime"] > 3
                if not loc_changed and not rem_changed and loc["size"] != int(rem.get("size") or 0):
                    loc_changed = True
                    rem_changed = True
            if loc_changed and rem_changed:
                items.append({
                    "path": rel,
                    "action": "both_modified",
                    "side": "both",
                    "local": loc,
                    "remote": rem,
                    "remote_id": rem.get("id"),
                    "local_mtime": loc["mtime"],
                    "remote_mtime": rem.get("mtime"),
                    "remote_version": rem.get("version"),
                })
            elif loc_changed:
                items.append({"path": rel, "action": "local_modified", "side": "local", "local": loc, "remote": rem, "remote_id": rem.get("id")})
            elif rem_changed:
                items.append({"path": rel, "action": "remote_modified", "side": "remote", "local": loc, "remote": rem, "remote_id": rem.get("id")})
    return items


def onedrive_upload(
    http: Callable[..., Tuple[int, Dict[str, str], bytes]],
    folder_id: str,
    folder_name: str,
    data: Dict[str, Any],
    the_path: str,
    new_item_id: Optional[str] = None,
    *,
    base_url: str = "https://graph.microsoft.com/v1.0",
    headers_base: Optional[Dict[str, str]] = None,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    resume_url: Optional[str] = None,
    resume_offset: int = 0,
    timeout: int = DEFAULT_TIMEOUT_SECONDS,
) -> Dict[str, Any]:
    """
    Adapted from docassemble tasks.py:onedrive_upload (line 673).
    Performs zero-byte PUT or Graph uploadSession chunked PUT with
    Content-Range validation (202 intermediate, 200/201 final) and resume.
    """
    total_bytes = os.path.getsize(the_path)
    name = os.path.basename(str(data.get("name") or os.path.basename(the_path)))
    json_headers = dict(headers_base or {})
    json_headers["Content-Type"] = "application/json"
    ranges_sent: List[str] = []

    if total_bytes == 0:
        url = (
            f"{base_url}/me/drive/items/{urllib.parse.quote(folder_id)}"
            f":/{urllib.parse.quote(name)}:/content"
        )
        put_headers = dict(headers_base or {})
        put_headers["Content-Type"] = "text/plain"
        status, _rh, content = http(url, "PUT", put_headers, b"", timeout=timeout)
        if status not in (200, 201):
            return {"ok": False, "error": f"onedrive_zero_byte_put_failed:{status}", "status": status}
        parsed = json.loads(content.decode("utf-8") or "{}")
        return {"ok": True, "id": new_item_id or parsed.get("id"), "bytes": 0, "ranges": []}

    upload_url = resume_url
    start_byte = max(0, int(resume_offset))
    if not upload_url:
        session_url = (
            f"{base_url}/me/drive/items/{urllib.parse.quote(folder_id)}"
            f":/{urllib.parse.quote(name)}:/createUploadSession"
        )
        body_data = {"item": {"@microsoft.graph.conflictBehavior": "replace", "name": name}}
        status, _rh, content = http(
            session_url, "POST", json_headers, json.dumps(body_data, sort_keys=True).encode("utf-8"), timeout=timeout
        )
        if status not in (200, 201):
            return {"ok": False, "error": f"onedrive_upload_session_failed:{status}", "status": status}
        session = json.loads(content.decode("utf-8") or "{}")
        upload_url = session.get("uploadUrl")
        if not upload_url:
            return {"ok": False, "error": "onedrive_upload_url_missing", "status": status}
        if session.get("nextExpectedRanges"):
            first = str(session["nextExpectedRanges"][0]).split("-", 1)[0]
            if first.isdigit():
                start_byte = int(first)

    item_id = new_item_id
    with open(the_path, "rb") as fh:
        fh.seek(start_byte)
        while start_byte < total_bytes:
            if CANCELLED:
                return {
                    "ok": False,
                    "cancelled": True,
                    "error": "cancelled",
                    "resume_url": upload_url,
                    "resume_offset": start_byte,
                    "ranges": ranges_sent,
                }
            num_bytes = min(int(chunk_size), total_bytes - start_byte)
            chunk = fh.read(num_bytes)
            end_byte = start_byte + len(chunk) - 1
            content_range = f"bytes {start_byte}-{end_byte}/{total_bytes}"
            chunk_headers = dict(headers_base or {})
            chunk_headers.update({
                "Content-Length": str(len(chunk)),
                "Content-Range": content_range,
                "Content-Type": "application/octet-stream",
            })
            try:
                status, _rh, content = http(upload_url, "PUT", chunk_headers, chunk, timeout=timeout)
            except Exception as err:
                return {
                    "ok": False,
                    "uncertain": True,
                    "error": f"onedrive_chunk_transport_error:{type(err).__name__}",
                    "resume_url": upload_url,
                    "resume_offset": start_byte,
                    "ranges": ranges_sent,
                }
            ranges_sent.append(content_range)
            next_start = start_byte + len(chunk)
            if next_start >= total_bytes:
                if status not in (200, 201):
                    return {
                        "ok": False,
                        "uncertain": status >= 500,
                        "error": f"onedrive_final_chunk_failed:{status}",
                        "status": status,
                        "resume_url": upload_url,
                        "resume_offset": start_byte,
                        "ranges": ranges_sent,
                    }
                parsed = json.loads(content.decode("utf-8") or "{}") if content else {}
                item_id = item_id or parsed.get("id")
                start_byte = next_start
            else:
                if status != 202:
                    return {
                        "ok": False,
                        "uncertain": status >= 500,
                        "error": f"onedrive_intermediate_chunk_failed:{status}",
                        "status": status,
                        "resume_url": upload_url,
                        "resume_offset": start_byte,
                        "ranges": ranges_sent,
                    }
                parsed = json.loads(content.decode("utf-8") or "{}") if content else {}
                expected = parsed.get("nextExpectedRanges") or []
                if expected and str(expected[0]).split("-", 1)[0].isdigit():
                    start_byte = int(str(expected[0]).split("-", 1)[0])
                else:
                    start_byte = next_start

    if not item_id:
        return {"ok": False, "uncertain": True, "error": "onedrive_item_id_missing", "ranges": ranges_sent}

    patch_data = dict(data)
    if isinstance(patch_data.get("fileSystemInfo"), dict) and "createdDateTime" in patch_data["fileSystemInfo"]:
        patch_data["fileSystemInfo"] = {
            k: v for k, v in patch_data["fileSystemInfo"].items() if k != "createdDateTime"
        }
    patch_data["name"] = name
    status, _rh, _content = http(
        f"{base_url}/me/drive/items/{urllib.parse.quote(str(item_id))}",
        "PATCH",
        json_headers,
        json.dumps(patch_data, sort_keys=True).encode("utf-8"),
        timeout=timeout,
    )
    if status not in (200, 201):
        return {
            "ok": False,
            "error": f"onedrive_patch_metadata_failed:{status}",
            "status": status,
            "id": item_id,
            "ranges": ranges_sent,
        }
    return {"ok": True, "id": item_id, "bytes": total_bytes, "ranges": ranges_sent}


def _list_onedrive_remote(
    base_url: str,
    headers: Dict[str, str],
    remote_root: str,
    timeout: int,
) -> Dict[str, Dict[str, Any]]:
    remote_map: Dict[str, Dict[str, Any]] = {}
    root_seg = (
        f"/me/drive/items/{urllib.parse.quote(remote_root)}/children"
        if remote_root and remote_root != "root"
        else "/me/drive/root/children"
    )
    next_url: Optional[str] = (
        f"{base_url}{root_seg}?$select=id,name,deleted,fileSystemInfo,folder,size,eTag"
    )
    seen = set()
    while next_url and next_url not in seen:
        seen.add(next_url)
        status, _rh, content = _http_request(next_url, "GET", headers, timeout=timeout)
        if status != 200:
            raise RuntimeError(f"onedrive_list_failed:{status}")
        info = json.loads(content.decode("utf-8") or "{}")
        for entry in info.get("value") or []:
            if "folder" in entry:
                continue
            name = str(entry.get("name") or "")
            if not name or name.startswith("~"):
                continue
            fsi = entry.get("fileSystemInfo") or {}
            mtime = _parse_iso_epoch(fsi.get("lastModifiedDateTime") or entry.get("lastModifiedDateTime"))
            remote_map[name] = {
                "id": entry.get("id"),
                "name": name,
                "size": int(entry.get("size") or 0),
                "mtime": mtime,
                "version": str(entry.get("eTag") or entry.get("lastModifiedDateTime") or ""),
                "deleted": bool(entry.get("deleted")),
            }
        next_url = info.get("@odata.nextLink")
    return remote_map


def _list_google_remote(
    base_url: str,
    headers: Dict[str, str],
    remote_root: str,
    timeout: int,
) -> Dict[str, Dict[str, Any]]:
    remote_map: Dict[str, Dict[str, Any]] = {}
    page_token: Optional[str] = None
    seen = set()
    while True:
        params = {
            "pageSize": "100",
            "fields": "nextPageToken,files(id,name,mimeType,size,modifiedTime,version,trashed)",
            "q": f"'{remote_root}' in parents and trashed = false" if remote_root and remote_root != "root" else "trashed = false",
        }
        if page_token:
            params["pageToken"] = page_token
        url = f"{base_url}/files?{urllib.parse.urlencode(params)}"
        status, _rh, content = _http_request(url, "GET", headers, timeout=timeout)
        if status != 200:
            raise RuntimeError(f"google_drive_list_failed:{status}")
        info = json.loads(content.decode("utf-8") or "{}")
        for entry in info.get("files") or []:
            if entry.get("mimeType") == "application/vnd.google-apps.folder":
                continue
            name = str(entry.get("name") or "")
            if not name:
                continue
            remote_map[name] = {
                "id": entry.get("id"),
                "name": name,
                "mimeType": entry.get("mimeType"),
                "size": int(entry.get("size") or 0),
                "mtime": _parse_iso_epoch(entry.get("modifiedTime")),
                "version": str(entry.get("version") or entry.get("modifiedTime") or ""),
                "deleted": bool(entry.get("trashed")),
            }
        page_token = info.get("nextPageToken")
        if not page_token or page_token in seen:
            break
        seen.add(page_token)
    return remote_map


def sync_with_onedrive(payload: Dict[str, Any]) -> Dict[str, Any]:
    """
    Adapted from docassemble tasks.py:sync_with_onedrive (line 375).
    """
    local_root = str(payload.get("local_root") or "")
    remote_root = str(payload.get("remote_root") or "root")
    credentials = payload.get("credentials") or {}
    direction = str(payload.get("direction") or "bidirectional")
    conflict_policy = str(payload.get("conflict_policy") or "keep_both")
    base_url = str(payload.get("base_url") or "https://graph.microsoft.com/v1.0").rstrip("/")
    chunk_size = int(payload.get("chunk_size") or DEFAULT_CHUNK_SIZE)
    timeout = int(payload.get("timeout_seconds") or DEFAULT_TIMEOUT_SECONDS)
    baseline = payload.get("baseline") or {}
    headers = _auth_headers(credentials)

    if not credentials.get("access_token"):
        return {"ok": False, "error": "credentials_missing"}
    if not local_root:
        return {"ok": False, "error": "local_root_required"}

    local_map = _scan_local(local_root)
    remote_map = _list_onedrive_remote(base_url, headers, remote_root, timeout)
    diff = _classify_changes(local_map, remote_map, baseline)
    counts = {"copied_to_local": 0, "copied_to_remote": 0, "recycled": 0, "conflicts": 0, "skipped": 0, "failed": 0}

    for item in diff:
        if CANCELLED:
            _emit({"path": item["path"], "action": item["action"], "status": "cancelled"})
            return {"ok": False, "cancelled": True, "counts": counts}
        rel = item["path"]
        action = item["action"]
        if direction == "plan":
            _emit({"path": rel, "action": action, "status": "planned", "remote_id": item.get("remote_id")})
            continue
        if action == "zero_byte":
            counts["skipped"] += 1
            _emit({"path": rel, "action": action, "status": "skipped", "error": "zero_byte_file"})
            continue
        if action == "both_modified":
            counts["conflicts"] += 1
            if conflict_policy == "manual":
                _emit({"path": rel, "action": action, "status": "conflict", "conflict": True, "remote_id": item.get("remote_id")})
                continue
            if conflict_policy == "keep_both":
                # Keep local original untouched and save remote version alongside it.
                dl_url = f"{base_url}/me/drive/items/{urllib.parse.quote(str(item['remote_id']))}/content"
                status, _rh, content = _http_request(dl_url, "GET", headers, timeout=timeout)
                if status == 200:
                    copy_rel = _conflict_copy_path(rel, "remote")
                    _write_atomic(local_root, copy_rel, content, item.get("remote_mtime"))
                    _emit({"path": rel, "conflict_copy": copy_rel, "action": action, "status": "conflict_kept_both", "conflict": True, "remote_id": item.get("remote_id")})
                else:
                    counts["failed"] += 1
                    _emit({"path": rel, "action": action, "status": "failed", "conflict": True, "error": f"conflict_download_failed:{status}"})
                continue
        allow_pull = direction in ("bidirectional", "pull")
        allow_push = direction in ("bidirectional", "push")
        if action in ("remote_added", "remote_modified") or (action == "both_modified" and conflict_policy == "remote_wins"):
            if not allow_pull:
                counts["skipped"] += 1
                _emit({"path": rel, "action": action, "status": "skipped"})
                continue
            dl_url = f"{base_url}/me/drive/items/{urllib.parse.quote(str(item['remote_id']))}/content"
            status, _rh, content = _http_request(dl_url, "GET", headers, timeout=timeout)
            if status != 200:
                counts["failed"] += 1
                _emit({"path": rel, "action": action, "status": "failed", "error": f"onedrive_download_failed:{status}", "remote_id": item.get("remote_id")})
                continue
            _write_atomic(local_root, rel, content, item["remote"].get("mtime"))
            counts["copied_to_local"] += 1
            _emit({"path": rel, "action": action, "status": "ok", "remote_id": item.get("remote_id"), "bytes": len(content)})
        elif action in ("local_added", "local_modified") or (action == "both_modified" and conflict_policy == "local_wins"):
            if not allow_push:
                counts["skipped"] += 1
                _emit({"path": rel, "action": action, "status": "skipped"})
                continue
            loc = item["local"]
            modtime = _iso_from_epoch(loc["mtime"])
            upload_res = onedrive_upload(
                _http_request,
                remote_root,
                remote_root,
                {"name": os.path.basename(rel), "description": "", "fileSystemInfo": {"createdDateTime": modtime, "lastModifiedDateTime": modtime}},
                loc["full_path"],
                new_item_id=item.get("remote_id"),
                base_url=base_url,
                headers_base=headers,
                chunk_size=chunk_size,
                timeout=timeout,
            )
            if upload_res.get("ok"):
                counts["copied_to_remote"] += 1
                _emit({"path": rel, "action": action, "status": "ok", "remote_id": upload_res.get("id"), "bytes": upload_res.get("bytes"), "ranges": upload_res.get("ranges")})
            else:
                counts["failed"] += 1
                _emit({"path": rel, "action": action, "status": "failed", "error": upload_res.get("error"), "uncertain": bool(upload_res.get("uncertain")), "ranges": upload_res.get("ranges"), "resume_url": upload_res.get("resume_url"), "resume_offset": upload_res.get("resume_offset")})
        elif action == "deleted_remote":
            recycled_to = _recycle_local(local_root, rel, "remote_deleted")
            counts["recycled"] += 1
            _emit({"path": rel, "action": action, "status": "recycled", "recycled_to": recycled_to, "remote_id": item.get("remote_id")})
        elif action == "deleted_local":
            counts["skipped"] += 1
            _emit({"path": rel, "action": action, "status": "skipped_preserve_evidence", "remote_id": item.get("remote_id")})

    return {"ok": counts["failed"] == 0, "provider": "onedrive", "direction": direction, "conflict_policy": conflict_policy, "counts": counts, "diff_count": len(diff)}


def sync_with_google_drive(payload: Dict[str, Any]) -> Dict[str, Any]:
    """
    Adapted from docassemble tasks.py:sync_with_google_drive (line 87).
    """
    local_root = str(payload.get("local_root") or "")
    remote_root = str(payload.get("remote_root") or "root")
    credentials = payload.get("credentials") or {}
    direction = str(payload.get("direction") or "bidirectional")
    conflict_policy = str(payload.get("conflict_policy") or "keep_both")
    base_url = str(payload.get("base_url") or "https://www.googleapis.com/drive/v3").rstrip("/")
    upload_base = str(payload.get("upload_base_url") or "https://www.googleapis.com/upload/drive/v3").rstrip("/")
    timeout = int(payload.get("timeout_seconds") or DEFAULT_TIMEOUT_SECONDS)
    baseline = payload.get("baseline") or {}
    headers = _auth_headers(credentials)

    if not credentials.get("access_token"):
        return {"ok": False, "error": "credentials_missing"}
    if not local_root:
        return {"ok": False, "error": "local_root_required"}

    local_map = _scan_local(local_root)
    remote_map = _list_google_remote(base_url, headers, remote_root, timeout)
    diff = _classify_changes(local_map, remote_map, baseline)
    counts = {"copied_to_local": 0, "copied_to_remote": 0, "recycled": 0, "conflicts": 0, "skipped": 0, "failed": 0}

    export_map = {
        "application/vnd.google-apps.document": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.google-apps.spreadsheet": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.google-apps.presentation": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    }

    for item in diff:
        if CANCELLED:
            _emit({"path": item["path"], "action": item["action"], "status": "cancelled"})
            return {"ok": False, "cancelled": True, "counts": counts}
        rel = item["path"]
        action = item["action"]
        if direction == "plan":
            _emit({"path": rel, "action": action, "status": "planned", "remote_id": item.get("remote_id")})
            continue
        if action == "zero_byte":
            counts["skipped"] += 1
            _emit({"path": rel, "action": action, "status": "skipped", "error": "zero_byte_file"})
            continue
        if action == "both_modified":
            counts["conflicts"] += 1
            if conflict_policy == "manual":
                _emit({"path": rel, "action": action, "status": "conflict", "conflict": True, "remote_id": item.get("remote_id")})
                continue
            if conflict_policy == "keep_both":
                rem = item["remote"]
                exp_mime = export_map.get(rem.get("mimeType") or "")
                dl_url = (
                    f"{base_url}/files/{urllib.parse.quote(str(item['remote_id']))}/export?mimeType={urllib.parse.quote(exp_mime)}"
                    if exp_mime
                    else f"{base_url}/files/{urllib.parse.quote(str(item['remote_id']))}?alt=media"
                )
                status, _rh, content = _http_request(dl_url, "GET", headers, timeout=timeout)
                if status == 200:
                    copy_rel = _conflict_copy_path(rel, "remote")
                    _write_atomic(local_root, copy_rel, content, rem.get("mtime"))
                    _emit({"path": rel, "conflict_copy": copy_rel, "action": action, "status": "conflict_kept_both", "conflict": True, "remote_id": item.get("remote_id")})
                else:
                    counts["failed"] += 1
                    _emit({"path": rel, "action": action, "status": "failed", "conflict": True, "error": f"conflict_download_failed:{status}"})
                continue
        allow_pull = direction in ("bidirectional", "pull")
        allow_push = direction in ("bidirectional", "push")
        if action in ("remote_added", "remote_modified") or (action == "both_modified" and conflict_policy == "remote_wins"):
            if not allow_pull:
                counts["skipped"] += 1
                _emit({"path": rel, "action": action, "status": "skipped"})
                continue
            rem = item["remote"]
            exp_mime = export_map.get(rem.get("mimeType") or "")
            dl_url = (
                f"{base_url}/files/{urllib.parse.quote(str(item['remote_id']))}/export?mimeType={urllib.parse.quote(exp_mime)}"
                if exp_mime
                else f"{base_url}/files/{urllib.parse.quote(str(item['remote_id']))}?alt=media"
            )
            status, _rh, content = _http_request(dl_url, "GET", headers, timeout=timeout)
            if status != 200:
                counts["failed"] += 1
                _emit({"path": rel, "action": action, "status": "failed", "error": f"google_download_failed:{status}", "remote_id": item.get("remote_id")})
                continue
            _write_atomic(local_root, rel, content, rem.get("mtime"))
            counts["copied_to_local"] += 1
            _emit({"path": rel, "action": action, "status": "ok", "remote_id": item.get("remote_id"), "bytes": len(content)})
        elif action in ("local_added", "local_modified") or (action == "both_modified" and conflict_policy == "local_wins"):
            if not allow_push:
                counts["skipped"] += 1
                _emit({"path": rel, "action": action, "status": "skipped"})
                continue
            loc = item["local"]
            with open(loc["full_path"], "rb") as fh:
                data = fh.read()
            if item.get("remote_id"):
                up_url = f"{upload_base}/files/{urllib.parse.quote(str(item['remote_id']))}?uploadType=media"
                method = "PATCH"
            else:
                up_url = f"{upload_base}/files?uploadType=media"
                method = "POST"
            up_headers = dict(headers)
            up_headers["Content-Type"] = "application/octet-stream"
            status, _rh, content = _http_request(up_url, method, up_headers, data, timeout=timeout)
            if status in (200, 201):
                parsed = json.loads(content.decode("utf-8") or "{}") if content else {}
                counts["copied_to_remote"] += 1
                _emit({"path": rel, "action": action, "status": "ok", "remote_id": parsed.get("id") or item.get("remote_id"), "bytes": len(data)})
            else:
                counts["failed"] += 1
                _emit({"path": rel, "action": action, "status": "failed", "error": f"google_upload_failed:{status}", "uncertain": status >= 500})
        elif action == "deleted_remote":
            recycled_to = _recycle_local(local_root, rel, "remote_deleted")
            counts["recycled"] += 1
            _emit({"path": rel, "action": action, "status": "recycled", "recycled_to": recycled_to, "remote_id": item.get("remote_id")})
        elif action == "deleted_local":
            counts["skipped"] += 1
            _emit({"path": rel, "action": action, "status": "skipped_preserve_evidence", "remote_id": item.get("remote_id")})

    return {"ok": counts["failed"] == 0, "provider": "google_drive", "direction": direction, "conflict_policy": conflict_policy, "counts": counts, "diff_count": len(diff)}


def main() -> int:
    raw = sys.stdin.read()
    if not raw.strip():
        _emit({"type": "summary", "ok": False, "error": "empty_stdin"})
        return 1
    try:
        payload = json.loads(raw)
    except Exception as err:
        _emit({"type": "summary", "ok": False, "error": f"invalid_json:{type(err).__name__}"})
        return 1

    provider = str(payload.get("provider") or "")
    sdks = _optional_sdk_available()
    try:
        if provider == "google_drive":
            summary = sync_with_google_drive(payload)
        elif provider == "onedrive":
            summary = sync_with_onedrive(payload)
        elif provider == "dropbox":
            summary = {"ok": False, "provider": "dropbox", "error": "dropbox_import_only"}
        else:
            summary = {"ok": False, "provider": provider, "error": "unsupported_provider"}
    except Exception as err:
        summary = {"ok": False, "provider": provider, "error": f"{type(err).__name__}:{err}"}

    summary["type"] = "summary"
    summary["optional_sdk_available"] = sdks
    _emit(summary)
    return 0 if summary.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
