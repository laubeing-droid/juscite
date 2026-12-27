#!/usr/bin/env python3
"""
P12-W15 事项/目录材料 ZIP 流式导出（A0464）。

来源说明：本文件使用 Python 标准库 zipfile（无第三方依赖、无 Git 或联网动作）。
语义参考 OpenContracts `opencontractserver/tasks/export_tasks.py`（MIT）的
finalize_export 异步收尾/流式写盘语义与 org_ref（AGPL-3.0，仅行为引用、未复制代码）的
目录保留与单件缺漏可见语义。
"""
import hashlib
import json
import os
import re
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

CHUNK_SIZE = 65536


def _safe_archive_path(raw: str) -> str:
    norm = str(raw or "").replace("\\", "/").strip()
    if not norm or norm.startswith("/") or re.match(r"^[A-Za-z]:", norm):
        raise ValueError("invalid_archive_path")
    parts = PurePosixPath(norm).parts
    if any(p in ("", ".", "..") for p in parts):
        raise ValueError("archive_path_traversal")
    return "/".join(parts)


def _is_inside(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except ValueError:
        return False


def _distinct_archive_path(archive_path: str, used: set, material_id: str, revision: str) -> str:
    if archive_path not in used:
        return archive_path
    p = PurePosixPath(archive_path)
    tag = re.sub(r"[^A-Za-z0-9_-]", "_", f"{material_id}_{revision}"[:24] or "dup")
    candidate = str(p.with_name(f"{p.stem}__{tag}{p.suffix}")).replace("\\", "/")
    idx = 2
    while candidate in used:
        candidate = str(p.with_name(f"{p.stem}__{tag}_{idx}{p.suffix}")).replace("\\", "/")
        idx += 1
    return candidate


def _stream_file_into_zip(zf: zipfile.ZipFile, src: Path, arc_path: str):
    before = src.stat()
    hasher = hashlib.sha256()
    written = 0
    with open(src, "rb") as fh, zf.open(arc_path, "w") as out:
        while chunk := fh.read(CHUNK_SIZE):
            hasher.update(chunk)
            out.write(chunk)
            written += len(chunk)
    after = src.stat()
    if after.st_size != before.st_size or after.st_mtime_ns != before.st_mtime_ns or written != before.st_size:
        raise RuntimeError("changed_during_export")
    return hasher.hexdigest(), written


def _make_record(item: dict, arc_path: str, status: str, reason=None, digest=None, size: int = 0) -> dict:
    return {
        "materialId": str(item.get("materialId") or ""),
        "revision": str(item.get("revision") or ""),
        "caseId": item.get("caseId"),
        "kind": str(item.get("kind") or "original"),
        "archivePath": arc_path,
        "sha256": digest,
        "bytes": size,
        "required": bool(item.get("required", True)),
        "status": status,
        "reason": reason,
    }


def _export_item(zf: zipfile.ZipFile, item: dict, out_dir: Path, used: set):
    raw_src = str(item.get("sourcePath") or "")
    raw_arc = str(item.get("archivePath") or "")
    material_id = str(item.get("materialId") or "")
    revision = str(item.get("revision") or "")
    try:
        arc_path = _distinct_archive_path(_safe_archive_path(raw_arc), used, material_id, revision)
    except ValueError as err:
        return _make_record(item, raw_arc, "failed", str(err))
    if not raw_src:
        return _make_record(item, arc_path, "failed", "missing_source_path")
    src = Path(raw_src)
    if _is_inside(src, out_dir):
        return _make_record(item, arc_path, "skipped", "output_dir_excluded")
    if not src.exists() or not src.is_file():
        return _make_record(item, arc_path, "failed", "source_unreadable_or_missing")
    try:
        digest, size = _stream_file_into_zip(zf, src, arc_path)
        used.add(arc_path)
        return _make_record(item, arc_path, "ok", None, digest, size)
    except Exception as err:
        reason = str(err) if str(err) == "changed_during_export" else f"read_error:{type(err).__name__}"
        return _make_record(item, arc_path, "failed", reason)


def _build_manifest(results: list, missing: list, allow_partial: bool) -> dict:
    status = "PARTIAL" if (missing and allow_partial) else "complete"
    return {
        "version": 1,
        "status": status,
        "allowPartial": allow_partial,
        "exportedAt": datetime.now(timezone.utc).isoformat(),
        "items": results,
        "missing": missing,
        "okCount": sum(1 for r in results if r["status"] == "ok"),
        "failedCount": sum(1 for r in results if r["status"] == "failed"),
        "skippedCount": sum(1 for r in results if r["status"] == "skipped"),
    }


def _emit(obj: dict, code: int) -> int:
    print(json.dumps(obj, ensure_ascii=False))
    return code


def main():
    payload = json.load(sys.stdin)
    out_dir_raw = payload.get("outDir")
    if not out_dir_raw:
        return _emit({"ok": False, "error": "missing_out_dir", "items": []}, 2)
    out_dir = Path(out_dir_raw).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    allow_partial = bool(payload.get("allowPartial", False))
    base_name = re.sub(r"[^A-Za-z0-9_.\u4e00-\u9fff-]", "_", str(payload.get("archiveName") or "materials-export"))
    if base_name.lower().endswith(".zip"):
        base_name = base_name[:-4]
    temp_zip = out_dir / f"{base_name}.zip.part"
    used, results, missing, required_failed = set(), [], [], False
    try:
        with zipfile.ZipFile(temp_zip, "w", compression=zipfile.ZIP_DEFLATED, allowZip64=True) as zf:
            for item in payload.get("items") or []:
                rec = _export_item(zf, item, out_dir, used)
                results.append(rec)
                if rec["status"] == "failed":
                    missing.append(rec)
                    required_failed = required_failed or rec["required"]
            if not (required_failed and not allow_partial):
                manifest = _build_manifest(results, missing, allow_partial)
                zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"))
        if required_failed and not allow_partial:
            temp_zip.unlink(missing_ok=True)
            return _emit({"ok": False, "code": "required_item_failed", "error": "required_item_failed", "status": "failed", "items": results, "missing": missing}, 2)
        final_name = f"{base_name}.PARTIAL.zip" if manifest["status"] == "PARTIAL" else f"{base_name}.zip"
        final_zip = out_dir / final_name
        os.replace(temp_zip, final_zip)
        return _emit({"ok": True, "status": manifest["status"], "archive": str(final_zip), "filename": final_name, "manifest": manifest, "items": results, "missing": missing}, 0)
    except Exception as err:
        temp_zip.unlink(missing_ok=True)
        return _emit({"ok": False, "code": "material_export_failed", "error": str(err), "items": results, "missing": missing}, 1)


if __name__ == "__main__":
    sys.exit(main())
