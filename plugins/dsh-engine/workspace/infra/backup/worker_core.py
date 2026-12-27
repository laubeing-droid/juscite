"""Core primitives for Juscite owned-store backup transport. Stdlib only."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import sqlite3
import sys

FORMAT = "juscite-owned-stores"
VERSION = 1
CHUNK = 64 * 1024
KEEP = 3


class BackupError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def fail(code, message):
    raise BackupError(code, message)


def inside(root, relative):
    part = PurePosixPath(relative)
    if not relative or part.is_absolute() or ".." in part.parts or "\\" in relative or ":" in relative:
        fail("backup_path_invalid", "备份内含非法相对路径")
    target = Path(root).joinpath(*part.parts)
    if not target.resolve().is_relative_to(Path(root).resolve()):
        fail("backup_path_escape", "备份路径越过所属数据目录")
    return target


def rollback_path(directory, raw):
    path = Path(raw)
    if not path.is_absolute():
        fail("rollback_path_relative", "回滚点须使用绝对路径")
    if ".." in path.parts:
        fail("rollback_path_parent", "回滚路径不能包含上级目录")
    resolved = path.resolve(strict=True)
    if not resolved.is_relative_to(Path(directory).resolve(strict=True)):
        fail("rollback_path_escape", "回滚点必须位于本机回滚目录内")
    if not resolved.is_file():
        fail("rollback_path_invalid", "回滚点不是文件")
    return resolved


def connect(path, readonly=False):
    uri = Path(path).resolve().as_uri() + ("?mode=ro" if readonly else "")
    return sqlite3.connect(uri, uri=True, timeout=10)


def quote(value):
    return '"' + value.replace('"', '""') + '"'


def tables(db):
    shadows = {row[1] for row in db.execute("PRAGMA table_list") if row[2] == "shadow"}
    return [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name") if r[0] not in shadows]


def counts(db):
    return {table: db.execute("SELECT count(*) FROM " + quote(table)).fetchone()[0] for table in tables(db)}


def digest_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        for block in iter(lambda: stream.read(CHUNK), b""):
            digest.update(block)
    return digest.hexdigest()


def copy_hash(source, output, expected=None):
    digest = hashlib.sha256()
    size = 0
    for block in iter(lambda: source.read(CHUNK), b""):
        output.write(block)
        digest.update(block)
        size += len(block)
    actual = digest.hexdigest()
    if expected and actual != expected:
        fail("attachment_hash_mismatch", "原件摘要不匹配，未启用恢复内容")
    return actual, size


def store_files(stores):
    """Stream the host-approved existing storage trees; reject escaping symlinks."""
    for key, spec in sorted(stores.items()):
        if spec["kind"] == "configuration":
            continue
        root = Path(spec["path"])
        if not root.exists():
            continue
        if spec["kind"] in ("database", "file"):
            if not root.is_file():
                fail("backup_store_invalid", "登记的数据库不是文件")
            yield key, root, "data.db" if spec["kind"] == "database" else root.name, spec["kind"]
        else:
            for directory, dirs, names in os.walk(root):
                relative_dir = Path(directory).relative_to(root)
                dirs[:] = [n for n in dirs if (relative_dir / n).as_posix() not in spec.get("exclude", [])]
                dirs.sort()
                for child in dirs:
                    if not (Path(directory) / child).resolve().is_relative_to(root.resolve()):
                        fail("backup_path_escape", "数据目录含外部链接，请先核对存储位置")
                for name in sorted(names):
                    path = Path(directory) / name
                    relative = path.relative_to(root).as_posix()
                    if relative in spec.get("exclude", []) or any(name.startswith(p) for p in spec.get("excludePrefixes", [])):
                        continue
                    inside(root, relative)
                    if name.endswith(("-wal", "-shm", ".part")):
                        continue
                    kind = "database" if name in spec.get("nestedDatabaseNames", []) else "file"
                    yield key, path, relative, kind


def database_snapshot(source, target, excluded=()):
    """Never SELECT credential rows, even into a temporary exported image."""
    with closing(connect(target)) as dest:
        if not excluded:
            source.backup(dest, pages=256)
            return
        definitions = {row[0]: row[1] for row in source.execute("SELECT name,sql FROM sqlite_master WHERE type='table'")}
        names = tables(source)
        for table in names:
            dest.execute(definitions[table])
        for table in names:
            if table in excluded:
                continue
            info = source.execute("PRAGMA table_info(" + quote(table) + ")").fetchall()
            columns = [row[1] for row in info]
            if not any(row[5] for row in info):
                columns.insert(0, "rowid")
            selection = ",".join(map(quote, columns))
            dest.executemany(
                "INSERT INTO " + quote(table) + " (" + selection + ") VALUES (" + ",".join("?" for _ in columns) + ")",
                source.execute("SELECT " + selection + " FROM " + quote(table)),
            )
        for (sql,) in source.execute("SELECT sql FROM sqlite_master WHERE type IN ('index','trigger','view') AND sql IS NOT NULL"):
            dest.execute(sql)
        dest.execute("PRAGMA user_version=" + str(source.execute("PRAGMA user_version").fetchone()[0]))
        dest.execute("PRAGMA application_id=" + str(source.execute("PRAGMA application_id").fetchone()[0]))
        dest.commit()


def pin_original(path):
    """Pin file identity across rename; in-place changes abort before publication."""
    if sys.platform != "win32":
        return os.open(path, os.O_RDONLY)
    import ctypes
    from ctypes import wintypes
    import msvcrt
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p,
                                  wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    kernel.CreateFileW.restype = wintypes.HANDLE
    handle = kernel.CreateFileW(str(path), 0x80000000, 1 | 2 | 4, None, 3, 0x08000000, None)
    if handle == ctypes.c_void_p(-1).value:
        fail("backup_original_busy", "原件正在被其他程序写入，请保存或关闭后重试")
    return msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY)


def require_stopped_runtime(runtime_pid):
    if not isinstance(runtime_pid, int) or runtime_pid <= 0:
        fail("backup_maintenance_required", "恢复须由桌面停止运行时后在维护窗口执行")
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        handle = kernel.OpenProcess(0x1000, False, runtime_pid)
        if not handle:
            if ctypes.get_last_error() == 87:
                return
            fail("backup_runtime_state_unknown", "无法核实运行时是否停止，未启用恢复")
        try:
            code = wintypes.DWORD()
            if not kernel.GetExitCodeProcess(handle, ctypes.byref(code)):
                fail("backup_runtime_state_unknown", "无法读取运行时状态，未启用恢复")
            if code.value != 259:
                return
        finally:
            kernel.CloseHandle(handle)
        fail("backup_runtime_active", "运行时仍在运行，未启用恢复")
    try:
        os.kill(runtime_pid, 0)
    except ProcessLookupError:
        return
    except OSError as error:
        if getattr(error, "winerror", None) == 87:
            return
        raise
    fail("backup_runtime_active", "运行时仍在运行，未启用恢复")


def verify_rollback(archive):
    digest_path = Path(archive).with_suffix(".zip.sha256")
    if not digest_path.is_file() or digest_path.is_symlink() or digest_path.read_text(encoding="ascii").strip() != digest_file(archive):
        fail("rollback_integrity_failed", "回滚点完整性校验失败，未修改本机数据")


def entries(archive, stores):
    with archive.open("backup.json") as stream:
        header = json.load(stream)
    if header.get("format") != FORMAT:
        fail("backup_format_invalid", "这不是 Juscite 数据备份")
    version = header.get("schemaVersion")
    if version != VERSION:
        fail("backup_schema_upgrade_required" if isinstance(version, int) and version > VERSION else "backup_schema_unsupported",
             "备份格式版本不兼容，请先升级 Juscite 或使用具有对应迁移链的版本")
    seen = set()
    with archive.open("manifest.jsonl") as stream:
        for line in stream:
            entry = json.loads(line)
            key = entry.get("store")
            if key not in stores:
                fail("backup_store_unknown", "备份包含当前版本未登记的数据域")
            relative = entry.get("relative", "")
            expected_path = f"stores/{key}/{relative}"
            inside(Path.cwd(), relative)
            if entry.get("path") != expected_path or expected_path in seen:
                fail("backup_path_invalid", "备份条目路径重复或不匹配")
            seen.add(expected_path)
            kind = stores[key]["kind"]
            if kind == "database" and (relative != "data.db" or entry.get("kind") != "database"):
                fail("backup_store_invalid", "数据库备份条目形态不匹配")
            if kind == "file" and (relative != Path(stores[key]["path"]).name or entry.get("kind") != "file"):
                fail("backup_store_invalid", "文件备份条目形态不匹配")
            if kind == "configuration" and (relative != "snapshot.json" or entry.get("kind") != "configuration"):
                fail("backup_store_invalid", "配置快照条目形态不匹配")
            if kind == "directory" and entry.get("kind") not in (["file", "database"] if stores[key].get("nestedDatabaseNames") else ["file"]):
                fail("backup_store_invalid", "目录条目类型不匹配")
            if not isinstance(entry.get("bytes"), int) or entry["bytes"] < 0 or not isinstance(entry.get("sha256"), str) or len(entry["sha256"]) != 64:
                fail("backup_manifest_invalid", "备份清单缺少有效长度或摘要")
            yield entry
    if len(seen) != header.get("files"):
        fail("backup_manifest_invalid", "备份条目数与清单不一致")


def extract_entry(archive, entry, target, spec=None):
    target.parent.mkdir(parents=True, exist_ok=True)
    with archive.open(entry["path"]) as source, open(target, "xb") as output:
        _, size = copy_hash(source, output, entry["sha256"])
        output.flush()
        os.fsync(output.fileno())
    if size != entry["bytes"]:
        fail("backup_length_mismatch", "备份原件长度与清单不符")
    if entry["kind"] == "database":
        with closing(connect(target, True)) as db:
            if db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                fail("backup_database_corrupt", "备份数据库完整性检查失败")
            if db.execute("PRAGMA user_version").fetchone()[0] != entry["schemaVersion"] or counts(db) != entry["counts"]:
                fail("backup_database_mismatch", "备份数据库版本或内容摘要与清单不符")
            if entry["store"] == "session-db":
                try:
                    db.execute("SELECT id,title,status,mode,workspace,model,created_at,updated_at FROM threads LIMIT 0")
                    db.execute("SELECT id,thread_id,status,error,created_at,updated_at FROM turns LIMIT 0")
                except sqlite3.Error as error:
                    fail("backup_restore_failed", str(error))
            for table in (spec or {}).get("credentialTables", ()):
                if table in tables(db) and db.execute("SELECT count(*) FROM " + quote(table)).fetchone()[0]:
                    fail("backup_credentials_present", "备份数据库含凭据，已拒绝恢复")


def skip_original(entry, stores):
    if entry["kind"] == "configuration":
        return False
    owner = entry.get("owner")
    pair = (owner.get("store"), owner.get("table")) if owner else None
    if owner and pair in [("evidence-db", "evidence"), ("knowledge-db", "knowledge_wiki")]:
        database = Path(stores[owner["store"]]["path"])
        if database.is_file():
            with closing(connect(database, True)) as db:
                key = owner.get("key") or {"id": owner.get("id")}
                allowed = {"id"} if pair[1] == "evidence" else {"service_id", "team_id", "wiki_id"}
                if set(key) != allowed:
                    fail("backup_manifest_invalid", "备份原件的业务主键不完整")
                where = " AND ".join(quote(name) + "=?" for name in key)
                if owner.get("table") in tables(db) and db.execute("SELECT 1 FROM " + quote(owner["table"]) + " WHERE " + where, tuple(key.values())).fetchone():
                    return True
    if entry["kind"] == "database":
        return False
    spec = stores[entry["store"]]
    target = Path(spec["path"]) if spec["kind"] == "file" else inside(spec["path"], entry["relative"])
    return target.exists()
