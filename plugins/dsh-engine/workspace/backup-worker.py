"""Juscite owned-store backup transport. Stdlib only; no external product imports.

All paths are supplied by the host's fixed store map, never by archive metadata.
Export reserves SQLite writers before pinning read snapshots. Restore runs only
after the shell has stopped its runtime; preparation never changes a live store.
"""
import json
import os
import sys

_SUBDIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "infra", "backup")
if _SUBDIR not in sys.path:
    sys.path.insert(0, _SUBDIR)

from worker_core import (  # noqa: E402,F401
    BackupError, CHUNK, FORMAT, KEEP, VERSION, connect, copy_hash, counts,
    database_snapshot, digest_file, entries, extract_entry, fail, inside,
    pin_original, quote, require_stopped_runtime, rollback_path, skip_original,
    store_files, tables, verify_rollback,
)
from worker_export import create_rollback, export_backup  # noqa: E402,F401
from worker_ops import (  # noqa: E402,F401
    append_maintenance_audit, append_restore_audit, apply_restore,
    install_files, merge_database, prepare_restore,
    preserve_local_credentials, restore_point,
)
from worker_portable import (  # noqa: E402,F401
    _portable_safe_rel, _strip_sensitive, portable_export, portable_prepare, scoped_export,
)


def main():
    request = json.load(sys.stdin)
    operation = request["operation"]
    stores = request.get("stores") or {}
    if operation == "scoped-export":
        return scoped_export(request)
    if operation == "portable-export":
        return portable_export(request)
    if operation == "portable-prepare":
        return portable_prepare(request)
    if operation == "export":
        return export_backup(stores, request["target"])
    if operation == "prepare":
        return prepare_restore(stores, request["archive"], request["staging"], request["mode"])
    if operation == "apply":
        return apply_restore(stores, request["plan"], request["rollbackDirectory"], request.get("runtimePid"))
    if operation == "rollback":
        require_stopped_runtime(request.get("runtimePid"))
        source = rollback_path(request["rollbackDirectory"], request["path"])
        verify_rollback(source)
        restore_point(stores, source)
        return {"ok": True, "restartRequired": True}
    if operation == "audit":
        append_maintenance_audit(stores, request["event"]["kind"], request["event"])
        return {"ok": True}
    fail("invalid_request", "未知备份操作")


if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=False))
    except Exception as error:
        message = str(error) if isinstance(error, BackupError) else "本机备份引擎执行失败，请检查作业环境后重试"
        print(json.dumps({"ok": False, "code": getattr(error, "code", "backup_engine_failed"), "error": message}, ensure_ascii=False))
        sys.exit(1)
