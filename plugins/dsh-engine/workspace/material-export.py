#!/usr/bin/env python3
"""
P12-W15 事项/目录材料 ZIP 流式导出（A0464）。

来源说明：本文件使用 Python 标准库 zipfile（无第三方依赖、无 Git 或联网动作）。
语义参考 OpenContracts `opencontractserver/tasks/export_tasks.py`（MIT）的
finalize_export 异步收尾/流式写盘语义与 response-schema（AGPL-3.0，仅行为引用、未复制代码）的
目录保留与单件缺漏可见语义。

协议（stdin JSON）：
{
  "items": [{ "sourcePath": "...", "archivePath": "...", "materialId": "...", "revision": "...", "kind": "original|derived", "required": true, "caseId": "..." }],
  "outDir": "<host-controlled subdir under dataDir>",
  "archiveName": "optional-base-name",
  "allowPartial": false
}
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
    stem = p.stem
    suffix = p.suffix
    tag = re.sub(r"[^A-Za-z0-9_-]", "_", f"{material_id}_{revision}"[:24] or "dup")
    candidate = str(p.with_name(f"{stem}__{tag}{suffix}")).replace("\\", "/")
    idx = 2
    while candidate in used:
        candidate = str(p.with_name(f"{stem}__{tag}_{idx}{suffix}")).replace("\\", "/")
        idx += 1
    return candidate


def _stream_file_into_zip(zf: zipfile.ZipFile, src: Path, arc_path: str):
    before = src.stat()
    hasher = hashlib.sha256()
    written = 0
    with open(src, "rb") as fh, zf.open(arc_path, "w") as out:
        while True:
            chunk = fh.read(CHUNK_SIZE)
            if not chunk:
                break
            hasher.update(chunk)
            out.write(chunk)
            written += len(chunk)
    after = src.stat()
    if (
        after.st_size != before.st_size
        or after.st_mtime_ns != before.st_mtime_ns
        or written != before.st_size
    ):
        raise RuntimeError("changed_during_export")
    return hasher.hexdigest(), written


def main():
    payload = json.load(sys.stdin)
    items = payload.get("items") or []
    out_dir_raw = payload.get("outDir")
    if not out_dir_raw:
        print(json.dumps({"ok": False, "error": "missing_out_dir", "items": []}, ensure_ascii=False))
        return 2
    out_dir = Path(out_dir_raw).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    allow_partial = bool(payload.get("allowPartial", False))
    base_name = re.sub(r"[^A-Za-z0-9_.\u4e00-\u9fff-]", "_", str(payload.get("archiveName") or "materials-export"))
    if base_name.lower().endswith(".zip"):
        base_name = base_name[:-4]

    temp_zip = out_dir / f"{base_name}.zip.part"
    used_arc_paths = set()
    results = []
    missing = []
    required_failed = False

    try:
        with zipfile.ZipFile(temp_zip, "w", compression=zipfile.ZIP_DEFLATED, allowZip64=True) as zf:
            for item in items:
                raw_src = str(item.get("sourcePath") or "")
                raw_arc = str(item.get("archivePath") or "")
                material_id = str(item.get("materialId") or "")
                revision = str(item.get("revision") or "")
                kind = str(item.get("kind") or "original")
                required = bool(item.get("required", True))
                case_id = item.get("caseId")

                try:
                    arc_path = _safe_archive_path(raw_arc)
                except ValueError as err:
                    rec = {
                        "materialId": material_id,
                        "revision": revision,
                        "caseId": case_id,
                        "kind": kind,
                        "archivePath": raw_arc,
                        "sha256": None,
                        "bytes": 0,
                        "required": required,
                        "status": "failed",
                        "reason": str(err),
                    }
                    results.append(rec)
                    missing.append(rec)
                    if required:
                        required_failed = True
                    continue

                arc_path = _distinct_archive_path(arc_path, used_arc_paths, material_id, revision)
                if not raw_src:
                    rec = {
                        "materialId": material_id,
                        "revision": revision,
                        "caseId": case_id,
                        "kind": kind,
                        "archivePath": arc_path,
                        "sha256": None,
                        "bytes": 0,
                        "required": required,
                        "status": "failed",
                        "reason": "missing_source_path",
                    }
                    results.append(rec)
                    missing.append(rec)
                    if required:
                        required_failed = True
                    continue

                src = Path(raw_src)
                if _is_inside(src, out_dir):
                    rec = {
                        "materialId": material_id,
                        "revision": revision,
                        "caseId": case_id,
                        "kind": kind,
                        "archivePath": arc_path,
                        "sha256": None,
                        "bytes": 0,
                        "required": required,
                        "status": "skipped",
                        "reason": "output_dir_excluded",
                    }
                    results.append(rec)
                    continue

                if not src.exists() or not src.is_file():
                    rec = {
                        "materialId": material_id,
                        "revision": revision,
                        "caseId": case_id,
                        "kind": kind,
                        "archivePath": arc_path,
                        "sha256": None,
                        "bytes": 0,
                        "required": required,
                        "status": "failed",
                        "reason": "source_unreadable_or_missing",
                    }
                    results.append(rec)
                    missing.append(rec)
                    if required:
                        required_failed = True
                    continue

                try:
                    digest, size = _stream_file_into_zip(zf, src, arc_path)
                    used_arc_paths.add(arc_path)
                    results.append({
                        "materialId": material_id,
                        "revision": revision,
                        "caseId": case_id,
                        "kind": kind,
                        "archivePath": arc_path,
                        "sha256": digest,
                        "bytes": size,
                        "required": required,
                        "status": "ok",
                        "reason": None,
                    })
                except Exception as err:
                    reason = str(err) if str(err) == "changed_during_export" else f"read_error:{type(err).__name__}"
                    rec = {
                        "materialId": material_id,
                        "revision": revision,
                        "caseId": case_id,
                        "kind": kind,
                        "archivePath": arc_path,
                        "sha256": None,
                        "bytes": 0,
                        "required": required,
                        "status": "failed",
                        "reason": reason,
                    }
                    results.append(rec)
                    missing.append(rec)
                    if required:
                        required_failed = True

            if required_failed and not allow_partial:
                # 失败默认不发布完整包
                pass
            else:
                status = "PARTIAL" if (missing and allow_partial) else "complete"
                manifest = {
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
                zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"))

        if required_failed and not allow_partial:
            temp_zip.unlink(missing_ok=True)
            print(json.dumps({
                "ok": False,
                "code": "required_item_failed",
                "error": "required_item_failed",
                "status": "failed",
                "items": results,
                "missing": missing,
            }, ensure_ascii=False))
            return 2

        status = "PARTIAL" if (missing and allow_partial) else "complete"
        final_name = f"{base_name}.PARTIAL.zip" if status == "PARTIAL" else f"{base_name}.zip"
        final_zip = out_dir / final_name
        os.replace(temp_zip, final_zip)
        print(json.dumps({
            "ok": True,
            "status": status,
            "archive": str(final_zip),
            "filename": final_name,
            "manifest": manifest,
            "items": results,
            "missing": missing,
        }, ensure_ascii=False))
        return 0
    except Exception as err:
        temp_zip.unlink(missing_ok=True)
        print(json.dumps({
            "ok": False,
            "code": "material_export_failed",
            "error": str(err),
            "items": results,
            "missing": missing,
        }, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    sys.exit(main())
