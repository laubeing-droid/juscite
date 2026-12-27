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

import json
import os
import signal
import sys
import urllib.parse
from typing import Any, Callable, Dict, Optional, Tuple

_CLOUD_MOD_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "infra", "cloud")
if _CLOUD_MOD_DIR not in sys.path:
    sys.path.insert(0, _CLOUD_MOD_DIR)

from drive_worker_ops import (  # noqa: E402
    DEFAULT_CHUNK_SIZE,
    DEFAULT_TIMEOUT_SECONDS,
    GOOGLE_EXPORT_MAP,
    _auth_headers,
    _classify_changes,
    _conflict_copy_path,
    _emit,
    _http_request,
    _iso_from_epoch,
    _optional_sdk_available,
    _parse_iso_epoch,
    _recycle_local,
    _safe_join,
    _safe_rel,
    _scan_local,
    _sha256_file,
    _write_atomic,
    onedrive_upload_impl,
    run_provider_sync,
)

CANCELLED = False


def _on_cancel(_signum: int, _frame: Any) -> None:
    global CANCELLED
    CANCELLED = True


signal.signal(signal.SIGTERM, _on_cancel)
signal.signal(signal.SIGINT, _on_cancel)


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
    _ = folder_name
    return onedrive_upload_impl(
        http, folder_id, data, the_path, new_item_id, base_url,
        headers_base, chunk_size, resume_url, resume_offset, timeout, lambda: CANCELLED,
    )


def _list_onedrive_remote(base_url: str, headers: Dict[str, str], remote_root: str, timeout: int) -> Dict[str, Dict[str, Any]]:
    remote_map: Dict[str, Dict[str, Any]] = {}
    root_seg = f"/me/drive/items/{urllib.parse.quote(remote_root)}/children" if remote_root and remote_root != "root" else "/me/drive/root/children"
    next_url: Optional[str] = f"{base_url}{root_seg}?$select=id,name,deleted,fileSystemInfo,folder,size,eTag"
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
            remote_map[name] = {
                "id": entry.get("id"), "name": name, "size": int(entry.get("size") or 0),
                "mtime": _parse_iso_epoch(fsi.get("lastModifiedDateTime") or entry.get("lastModifiedDateTime")),
                "version": str(entry.get("eTag") or entry.get("lastModifiedDateTime") or ""),
                "deleted": bool(entry.get("deleted")),
            }
        next_url = info.get("@odata.nextLink")
    return remote_map


def _list_google_remote(base_url: str, headers: Dict[str, str], remote_root: str, timeout: int) -> Dict[str, Dict[str, Any]]:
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
        status, _rh, content = _http_request(f"{base_url}/files?{urllib.parse.urlencode(params)}", "GET", headers, timeout=timeout)
        if status != 200:
            raise RuntimeError(f"google_drive_list_failed:{status}")
        info = json.loads(content.decode("utf-8") or "{}")
        for entry in info.get("files") or []:
            if entry.get("mimeType") == "application/vnd.google-apps.folder" or not entry.get("name"):
                continue
            name = str(entry["name"])
            remote_map[name] = {
                "id": entry.get("id"), "name": name, "mimeType": entry.get("mimeType"),
                "size": int(entry.get("size") or 0), "mtime": _parse_iso_epoch(entry.get("modifiedTime")),
                "version": str(entry.get("version") or entry.get("modifiedTime") or ""),
                "deleted": bool(entry.get("trashed")),
            }
        page_token = info.get("nextPageToken")
        if not page_token or page_token in seen:
            break
        seen.add(page_token)
    return remote_map


def sync_with_onedrive(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Adapted from docassemble tasks.py:sync_with_onedrive (line 375)."""
    remote_root = str(payload.get("remote_root") or "root")
    base_url = str(payload.get("base_url") or "https://graph.microsoft.com/v1.0").rstrip("/")
    chunk_size = int(payload.get("chunk_size") or DEFAULT_CHUNK_SIZE)
    timeout = int(payload.get("timeout_seconds") or DEFAULT_TIMEOUT_SECONDS)
    headers = _auth_headers(payload.get("credentials") or {})

    def download_fn(item: Dict[str, Any]) -> Tuple[int, bytes]:
        url = f"{base_url}/me/drive/items/{urllib.parse.quote(str(item['remote_id']))}/content"
        status, _rh, content = _http_request(url, "GET", headers, timeout=timeout)
        return status, content

    def upload_fn(item: Dict[str, Any]) -> Dict[str, Any]:
        loc, modtime = item["local"], _iso_from_epoch(item["local"]["mtime"])
        res = onedrive_upload(
            _http_request, remote_root, remote_root,
            {"name": os.path.basename(item["path"]), "description": "", "fileSystemInfo": {"createdDateTime": modtime, "lastModifiedDateTime": modtime}},
            loc["full_path"], new_item_id=item.get("remote_id"), base_url=base_url, headers_base=headers, chunk_size=chunk_size, timeout=timeout,
        )
        if res.get("ok"):
            return {"ok": True, "status": "ok", "remote_id": res.get("id"), "bytes": res.get("bytes"), "ranges": res.get("ranges")}
        return {"ok": False, "status": "failed", "error": res.get("error"), "uncertain": bool(res.get("uncertain")), "ranges": res.get("ranges"), "resume_url": res.get("resume_url"), "resume_offset": res.get("resume_offset")}

    return run_provider_sync("onedrive", payload, lambda: _list_onedrive_remote(base_url, headers, remote_root, timeout), download_fn, upload_fn, "onedrive_download_failed", lambda: CANCELLED)


def sync_with_google_drive(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Adapted from docassemble tasks.py:sync_with_google_drive (line 87)."""
    remote_root = str(payload.get("remote_root") or "root")
    base_url = str(payload.get("base_url") or "https://www.googleapis.com/drive/v3").rstrip("/")
    upload_base = str(payload.get("upload_base_url") or "https://www.googleapis.com/upload/drive/v3").rstrip("/")
    timeout = int(payload.get("timeout_seconds") or DEFAULT_TIMEOUT_SECONDS)
    headers = _auth_headers(payload.get("credentials") or {})

    def download_fn(item: Dict[str, Any]) -> Tuple[int, bytes]:
        exp_mime = GOOGLE_EXPORT_MAP.get((item.get("remote") or {}).get("mimeType") or "")
        rid = urllib.parse.quote(str(item["remote_id"]))
        url = f"{base_url}/files/{rid}/export?mimeType={urllib.parse.quote(exp_mime)}" if exp_mime else f"{base_url}/files/{rid}?alt=media"
        status, _rh, content = _http_request(url, "GET", headers, timeout=timeout)
        return status, content

    def upload_fn(item: Dict[str, Any]) -> Dict[str, Any]:
        with open(item["local"]["full_path"], "rb") as fh:
            data = fh.read()
        up_url, method = (f"{upload_base}/files/{urllib.parse.quote(str(item['remote_id']))}?uploadType=media", "PATCH") if item.get("remote_id") else (f"{upload_base}/files?uploadType=media", "POST")
        status, _rh, content = _http_request(up_url, method, {**headers, "Content-Type": "application/octet-stream"}, data, timeout=timeout)
        if status in (200, 201):
            parsed = json.loads(content.decode("utf-8") or "{}") if content else {}
            return {"ok": True, "status": "ok", "remote_id": parsed.get("id") or item.get("remote_id"), "bytes": len(data)}
        return {"ok": False, "status": "failed", "error": f"google_upload_failed:{status}", "uncertain": status >= 500}

    return run_provider_sync("google_drive", payload, lambda: _list_google_remote(base_url, headers, remote_root, timeout), download_fn, upload_fn, "google_download_failed", lambda: CANCELLED)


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
    provider, sdks = str(payload.get("provider") or ""), _optional_sdk_available()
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
