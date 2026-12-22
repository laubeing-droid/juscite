"""Juscite owned-store backup transport. Stdlib only; no external product imports.

All paths are supplied by the host's fixed store map, never by archive metadata.
Export reserves SQLite writers before pinning read snapshots. Restore runs only
after the shell has stopped its runtime; preparation never changes a live store.
"""
from contextlib import closing, ExitStack
import csv
import errno
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import sqlite3
import sys
import tempfile
import time
import uuid
import zipfile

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
    resolved_root = Path(root).resolve()
    if not target.resolve().is_relative_to(resolved_root):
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
    if readonly:
        return sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True, timeout=10)
    return sqlite3.connect(Path(path).resolve().as_uri(), uri=True, timeout=10)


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
                dirs[:] = [name for name in dirs if (relative_dir / name).as_posix() not in spec.get("exclude", [])]
                dirs.sort()
                for child in dirs:
                    if not (Path(directory) / child).resolve().is_relative_to(root.resolve()):
                        fail("backup_path_escape", "数据目录含外部链接，请先核对存储位置")
                for name in sorted(names):
                    path = Path(directory) / name
                    relative = path.relative_to(root).as_posix()
                    if relative in spec.get("exclude", []) or any(name.startswith(prefix) for prefix in spec.get("excludePrefixes", [])):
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
            columns = [row[1] for row in source.execute("PRAGMA table_info(" + quote(table) + ")")]
            if not any(row[5] for row in source.execute("PRAGMA table_info(" + quote(table) + ")")):
                columns.insert(0, "rowid")
            selection = ",".join(map(quote, columns))
            dest.executemany("INSERT INTO " + quote(table) + " (" + selection + ") VALUES (" + ",".join("?" for _ in columns) + ")",
                             source.execute("SELECT " + selection + " FROM " + quote(table)))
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


def export_backup(stores, target):
    target = Path(target)
    resolved_target = target.resolve()
    for _key, spec in stores.items():
        if spec.get("kind") != "directory":
            continue
        src_path = spec.get("path")
        if not src_path:
            continue
        src_base = Path(src_path).resolve()
        if resolved_target == src_base or resolved_target.is_relative_to(src_base):
            fail("backup_target_inside_source", "备份输出目录不能位于受备份源目录之内，防止递归自嵌套")
    target.mkdir(parents=True, exist_ok=False)
    temporary = target / "Juscite-backup.zip.part"
    output = target / "Juscite-backup.zip"
    reservations = []
    readers = {}
    unique_readers = {}
    total = 0
    pinned = 0
    catalog = None
    preparation_started = time.monotonic()
    lock_started = None
    def release_sources():
        nonlocal catalog
        if catalog is not None:
            for (fd,) in catalog.execute("SELECT fd FROM source WHERE fd>=0"):
                try:
                    os.close(fd)
                except OSError as error:
                    if error.errno != errno.EBADF:
                        raise
            catalog.close()
            catalog = None
    try:
        # Acquire every writer reservation first. At the final acquisition all
        # registered DB states coexist; readonly transactions then pin that state.
        databases = [(key, path, relative) for key, path, relative, kind in store_files(stores) if kind == "database"]
        for path in sorted({str(path.resolve()) for _key, path, _relative in databases}):
            writer = connect(path)
            writer.execute("BEGIN IMMEDIATE")
            if lock_started is None:
                lock_started = time.monotonic()
            reservations.append(writer)
        for key, path, relative in databases:
            resolved = str(path.resolve())
            if resolved not in unique_readers:
                reader = connect(path, True)
                reader.execute("BEGIN")
                reader.execute("SELECT count(*) FROM sqlite_master").fetchone()
                unique_readers[resolved] = reader
            readers[(key, relative)] = unique_readers[resolved]
        with ExitStack() as stack:
            scratch = stack.enter_context(tempfile.TemporaryDirectory(prefix="juscite-backup-"))
            catalog = connect(Path(scratch) / "sources.db")
            catalog.execute("CREATE TABLE source(id INTEGER PRIMARY KEY, fd INTEGER, details TEXT, size INTEGER, mtime INTEGER)")
            stack.callback(release_sources)
            # The catalog is disk-backed; no full state tree or original is held
            # in memory. Only one 64 KiB content block is passed to the compressor.
            materialized = dict(stores)
            for key, spec in stores.items():
                if spec["kind"] == "configuration":
                    path = Path(scratch) / (key + ".json")
                    path.write_text(json.dumps(spec["value"], ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                    materialized[key] = {"kind": "file", "path": str(path)}
            for key, original, relative, kind in store_files(materialized):
                if stores[key]["kind"] == "configuration":
                    kind, relative = "configuration", "snapshot.json"
                entry = {"path": f"stores/{key}/{relative}", "store": key, "relative": relative,
                         "kind": kind, "name": original.name}
                path = original
                if kind == "database":
                    reader = readers.get((key, relative))
                    if reader is None:
                        fail("backup_database_set_changed", "备份准备期间数据库集合改变，请重试")
                    path = Path(scratch) / (hashlib.sha256((key + relative).encode()).hexdigest() + ".db")
                    database_snapshot(reader, path, stores[key].get("credentialTables", ()))
                    with closing(connect(path, True)) as image:
                        entry["schemaVersion"] = image.execute("PRAGMA user_version").fetchone()[0]
                        entry["counts"] = counts(image)
                if key == "evidence-files" and ("evidence-db", "data.db") in readers:
                    parts = PurePosixPath(relative).parts
                    if len(parts) == 4 and parts[0] == "cases" and parts[2] == "evidence":
                        row = readers[("evidence-db", "data.db")].execute("SELECT id,name FROM evidence WHERE case_id=? AND file_name=?", (parts[1], parts[3])).fetchone()
                        if row:
                            entry["name"] = row[1]
                            entry["owner"] = {"store": "evidence-db", "table": "evidence", "id": row[0]}
                if stores[key].get("knowledgeWikiFiles") and ("knowledge-db", "data.db") in readers:
                    parts = PurePosixPath(relative).parts
                    if len(parts) > 3:
                        service, team, wiki = parts[:3]
                        row = readers[("knowledge-db", "data.db")].execute(
                            "SELECT 1 FROM knowledge_wiki WHERE service_id=? AND team_id=? AND wiki_id=?", (service, team, wiki)).fetchone()
                        if row:
                            entry["owner"] = {"store": "knowledge-db", "table": "knowledge_wiki",
                                              "key": {"service_id": service, "team_id": team, "wiki_id": wiki}}
                if key == "attachments" and original.suffix == ".bin":
                    metadata = original.with_suffix(".json")
                    if metadata.is_file():
                        with open(metadata, encoding="utf-8") as info:
                            record = json.load(info)
                        entry["name"] = record.get("name") or original.name
                        entry["owner"] = {"store": "session-db", "table": "attachments", "id": original.stem}
                        entry["expectedSha256"] = record.get("hash")
                fd = pin_original(path)
                info = os.fstat(fd)
                catalog.execute("INSERT INTO source(fd,details,size,mtime) VALUES(?,?,?,?)",
                                (fd, json.dumps(entry, ensure_ascii=False), info.st_size, info.st_mtime_ns))
                pinned += kind == "file"
            catalog.commit()
            for reader in unique_readers.values():
                reader.close()
            readers.clear()
            unique_readers.clear()
            for writer in reservations:
                writer.rollback()
                writer.close()
            reservations.clear()
            lock_ms = round((time.monotonic() - lock_started) * 1000, 3) if lock_started is not None else 0
            preparation_ms = round((time.monotonic() - preparation_started) * 1000, 3)
            manifest_path = Path(scratch) / "manifest.jsonl"
            csv_path = Path(scratch) / "原件清单.csv"
            with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1, allowZip64=True) as archive, \
                    open(manifest_path, "w", encoding="utf-8", newline="\n") as manifest, \
                    open(csv_path, "w", encoding="utf-8-sig", newline="") as csv_file:
                listing = csv.writer(csv_file)
                listing.writerow(["文件名", "SHA-256", "原件定位", "字节数"])
                for row_id, fd, details, size, mtime in catalog.execute("SELECT id,fd,details,size,mtime FROM source ORDER BY id"):
                    entry = json.loads(details)
                    with os.fdopen(fd, "rb", buffering=0) as source, archive.open(entry["path"], "w", force_zip64=True) as dest:
                        entry["sha256"], entry["bytes"] = copy_hash(source, dest, entry.pop("expectedSha256", None))
                        after = os.fstat(source.fileno())
                    catalog.execute("UPDATE source SET fd=-1 WHERE id=?", (row_id,))
                    if size != after.st_size or mtime != after.st_mtime_ns:
                        fail("backup_source_changed", "备份期间原件被其他程序改写，请重试")
                    manifest.write(json.dumps(entry, ensure_ascii=False, separators=(",", ":")) + "\n")
                    listing.writerow([entry["name"], entry["sha256"], entry["path"], entry["bytes"]])
                    total += 1
                manifest.flush()
                csv_file.flush()
                archive.write(manifest_path, "manifest.jsonl")
                archive.write(csv_path, "原件清单.csv")
                archive.writestr("backup.json", json.dumps({"format": FORMAT, "schemaVersion": VERSION, "files": total,
                    "consistency": "pinned-databases-and-originals", "credentials": "excluded",
                    "snapshotLockMs": lock_ms, "lockReleasedBeforeStreaming": True}, ensure_ascii=False))
            catalog.close()
            catalog = None
        os.replace(temporary, output)
        return {"ok": True, "archive": str(output), "files": total, "snapshotLockMs": lock_ms,
                "snapshotPreparationMs": preparation_ms, "pinnedOriginals": pinned, "lockReleasedBeforeStreaming": True}
    finally:
        release_sources()
        for reader in unique_readers.values():
            reader.close()
        for writer in reservations:
            writer.rollback()
            writer.close()
        temporary.unlink(missing_ok=True)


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
            if stores[key]["kind"] == "database" and (relative != "data.db" or entry.get("kind") != "database"):
                fail("backup_store_invalid", "数据库备份条目形态不匹配")
            if stores[key]["kind"] == "file" and (relative != Path(stores[key]["path"]).name or entry.get("kind") != "file"):
                fail("backup_store_invalid", "文件备份条目形态不匹配")
            if stores[key]["kind"] == "configuration" and (relative != "snapshot.json" or entry.get("kind") != "configuration"):
                fail("backup_store_invalid", "配置快照条目形态不匹配")
            if stores[key]["kind"] == "directory" and entry.get("kind") not in (["file", "database"] if stores[key].get("nestedDatabaseNames") else ["file"]):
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
    if target.exists():
        return True
    return False


def prepare_restore(stores, archive_path, staging, mode):
    if mode not in ("merge", "replace"):
        fail("invalid_request", "恢复模式须为 merge 或 replace")
    staging = Path(staging)
    staging.mkdir(parents=True, exist_ok=False)
    try:
        with zipfile.ZipFile(archive_path) as archive:
            for entry in entries(archive, stores):
                if mode == "merge" and skip_original(entry, stores):
                    continue
                extract_entry(archive, entry, inside(staging, entry["path"]), stores[entry["store"]])
        plan = {"format": FORMAT, "schemaVersion": VERSION, "mode": mode, "archive": str(Path(archive_path).resolve()), "staging": str(staging),
                "requiredPids": sorted({spec["ownerPid"] for spec in stores.values() if isinstance(spec.get("ownerPid"), int) and spec["ownerPid"] > 0})}
        (staging / "restore-plan.json").write_text(json.dumps(plan, ensure_ascii=False), encoding="utf-8")
        return {"ok": True, "plan": str(staging / "restore-plan.json"), "restartRequired": True, "mode": mode}
    except Exception:
        shutil.rmtree(staging)
        raise


def create_rollback(stores, directory):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    point = directory / ("rollback-" + str(time.time_ns()) + "-" + uuid.uuid4().hex[:8])
    result = export_backup(stores, point)
    archive = Path(result["archive"])
    # Validate every original and SQLite image before accepting the recovery point.
    with tempfile.TemporaryDirectory(prefix="juscite-rollback-check-") as scratch, zipfile.ZipFile(archive) as source:
        for entry in entries(source, stores):
            extract_entry(source, entry, inside(scratch, entry["path"]), stores[entry["store"]])
    archive.with_suffix(".zip.sha256").write_text(digest_file(archive), encoding="ascii")
    for old in sorted(directory.glob("rollback-*"))[:-KEEP]:
        if old.is_dir() and old.resolve().parent == directory.resolve():
            shutil.rmtree(old)
    return str(archive)


def merge_database(local, incoming, report, store_key, excluded=()):
    if not Path(local).exists():
        Path(local).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(incoming, local)
        report.writerow([store_key, "*", "", "新增数据库"])
        return
    with closing(connect(local)) as db, closing(connect(incoming, True)) as source:
        if db.execute("PRAGMA user_version").fetchone()[0] != source.execute("PRAGMA user_version").fetchone()[0]:
            fail("backup_schema_unsupported", "数据库版本没有兼容迁移链，未合并")
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("BEGIN IMMEDIATE")
        db.execute("PRAGMA defer_foreign_keys=ON")
        for table in tables(source):
            if table in excluded:
                continue
            columns = source.execute("PRAGMA table_info(" + quote(table) + ")").fetchall()
            local_columns = db.execute("PRAGMA table_info(" + quote(table) + ")").fetchall()
            if not columns or not {r[1] for r in columns}.issubset({r[1] for r in local_columns}):
                fail("backup_schema_unsupported", "备份数据表没有兼容迁移链，未合并")
            names = [r[1] for r in columns]
            primary = [r[1] for r in sorted(columns, key=lambda r: r[5]) if r[5]]
            if not primary:
                # FTS virtual tables use SQLite rowid. Insert through the virtual
                # table itself; its shadow/index tables must never be merged.
                names.insert(0, "rowid")
                primary = ["rowid"]
            where = " AND ".join(quote(k) + " IS ?" for k in primary)
            sql = "INSERT INTO " + quote(table) + " (" + ",".join(map(quote, names)) + ") VALUES (" + ",".join("?" for _ in names) + ")"
            for row in source.execute("SELECT " + ",".join(map(quote, names)) + " FROM " + quote(table)):
                key = [row[names.index(k)] for k in primary]
                if db.execute("SELECT 1 FROM " + quote(table) + " WHERE " + where, key).fetchone():
                    report.writerow([store_key, table, json.dumps(key, ensure_ascii=False), "保留本机同主键记录"])
                    continue
                if "prev_hash" in names and "hash" in names:
                    tail = db.execute("SELECT hash FROM " + quote(table) + " ORDER BY id DESC LIMIT 1").fetchone()
                    if row[names.index("prev_hash")] != (tail[0] if tail else "0" * 64):
                        fail("backup_audit_chain_conflict", "审计链已有分叉，请用整库恢复保全原链")
                db.execute(sql, row)
                report.writerow([store_key, table, json.dumps(key, ensure_ascii=False), "新增"])
        db.commit()


def require_stopped_runtime(runtime_pid):
    if not isinstance(runtime_pid, int) or runtime_pid <= 0:
        fail("backup_maintenance_required", "恢复须由桌面停止运行时后在维护窗口执行")
    if sys.platform == "win32":
        # A waited-for Windows child retains a process object while its handle
        # remains open; signal 0 alone therefore cannot prove it is still live.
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


def preserve_local_credentials(target, incoming, excluded):
    """Transfer existing local rows inside SQLite; never return them to Python."""
    if not excluded or not Path(target).is_file():
        return
    with closing(connect(incoming)) as db:
        db.execute("ATTACH DATABASE ? AS current_credentials", (Path(target).resolve().as_uri() + "?mode=ro",))
        for table in excluded:
            local = db.execute("SELECT 1 FROM current_credentials.sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()
            backup = db.execute("SELECT 1 FROM main.sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()
            if local and backup:
                if db.execute("SELECT count(*) FROM main." + quote(table)).fetchone()[0]:
                    fail("backup_credentials_present", "备份数据库含凭据，已拒绝恢复")
                db.execute("INSERT INTO main." + quote(table) + " SELECT * FROM current_credentials." + quote(table))
        db.commit()


def install_files(stores, index, scratch):
    names = {entry["path"] for entry in index}
    # No deletes happen until every recovery byte has passed verification.
    for key, path, relative, kind in store_files(stores):
        if f"stores/{key}/{relative}" not in names:
            path.unlink()
            if kind == "database":
                Path(str(path) + "-wal").unlink(missing_ok=True)
                Path(str(path) + "-shm").unlink(missing_ok=True)
    for entry in index:
        if entry["kind"] == "configuration":
            continue
        spec = stores[entry["store"]]
        target = Path(spec["path"]) if spec["kind"] in ("database", "file") else inside(spec["path"], entry["relative"])
        target.parent.mkdir(parents=True, exist_ok=True)
        replacement = target.with_name(target.name + "." + uuid.uuid4().hex + ".part")
        incoming = inside(scratch, entry["path"])
        if entry["kind"] == "database":
            preserve_local_credentials(target, incoming, spec.get("credentialTables", ()))
        installed_digest = digest_file(incoming)
        shutil.copyfile(incoming, replacement)
        os.replace(replacement, target)
        if entry["kind"] == "database":
            Path(str(target) + "-wal").unlink(missing_ok=True)
            Path(str(target) + "-shm").unlink(missing_ok=True)
            if digest_file(target) != installed_digest:
                fail("rollback_readback_mismatch", "恢复后数据库字节摘要不符")


def restore_point(stores, archive_path):
    """Apply a validated recovery point while all application DB handles are closed."""
    with tempfile.TemporaryDirectory(prefix="juscite-recover-") as scratch, zipfile.ZipFile(archive_path) as archive:
        index = list(entries(archive, stores))
        for entry in index:
            extract_entry(archive, entry, inside(scratch, entry["path"]), stores[entry["store"]])
        install_files(stores, index, scratch)


def append_restore_audit(stores, mode, replaced):
    """Append to the existing audit chain; never rewrite historical events."""
    if "audit-db" not in stores or not Path(stores["audit-db"]["path"]).is_file():
        return
    return append_maintenance_audit(stores, "backup.restore", {"mode": mode, "replacedCollections": replaced,
        "criterion": "existing_business_collection_replaced" if replaced else "no_business_collection_replaced"})


def append_maintenance_audit(stores, kind, event):
    if "audit-db" not in stores or not Path(stores["audit-db"]["path"]).is_file():
        fail("backup_audit_missing", "既有审计账本不可用，恢复尚未完成")
    with closing(connect(stores["audit-db"]["path"])) as db:
        now = int(time.time() * 1000)
        payload = json.dumps(event, ensure_ascii=False, separators=(",", ":"))
        tail = db.execute("SELECT hash FROM audit_events ORDER BY id DESC LIMIT 1").fetchone()
        previous = tail[0] if tail else "0" * 64
        preimage = json.dumps(["juscite.audit-ledger.v2", previous, kind, None, now, payload], ensure_ascii=False, separators=(",", ":"))
        digest = hashlib.sha256(preimage.encode("utf-8")).hexdigest()
        db.execute("INSERT INTO audit_events(thread_id,kind,subject,payload,prev_hash,hash,created_at,hash_version) VALUES(NULL,?,NULL,?,?,?,?,2)",
                   (kind, payload, previous, digest, now))
        db.commit()


def apply_restore(stores, plan_path, rollback_directory, runtime_pid):
    require_stopped_runtime(runtime_pid)
    plan_path = Path(plan_path)
    plan = json.loads(plan_path.read_text(encoding="utf-8"))
    for pid in plan.get("requiredPids", []):
        require_stopped_runtime(pid)
    archive_path = Path(plan.get("archive", ""))
    if not archive_path.is_absolute() or not archive_path.is_file():
        fail("backup_plan_invalid", "恢复计划中的归档文件不存在")
    mode = plan.get("mode")
    if mode not in ("merge", "replace") or plan.get("schemaVersion") != VERSION:
        fail("backup_plan_invalid", "恢复计划无效")
    # Re-verify staging and archive immediately before any rollback/write.
    with tempfile.TemporaryDirectory(prefix="juscite-restore-") as scratch, zipfile.ZipFile(archive_path) as archive:
        indexed = list(entries(archive, stores))
        skipped = {entry["path"] for entry in indexed if mode == "merge" and skip_original(entry, stores)}
        for entry in indexed:
            if entry["path"] in skipped:
                continue
            extract_entry(archive, entry, inside(scratch, entry["path"]), stores[entry["store"]])
        rollback = create_rollback(stores, rollback_directory)
        rollback_path(rollback_directory, rollback)
        verify_rollback(rollback)
        replaced = []
        configuration = []
        try:
            report_path = plan_path.parent / "合并报告.csv"
            with open(report_path, "w", encoding="utf-8-sig", newline="") as report_file:
                report = csv.writer(report_file)
                report.writerow(["数据域", "数据表", "主键", "处理结果"])
                if mode == "replace":
                    for key, spec in stores.items():
                        if spec["kind"] == "database" and Path(spec["path"]).is_file():
                            with closing(connect(spec["path"], True)) as current:
                                replaced.extend({"store": key, "table": table, "previousCount": number}
                                    for table, number in counts(current).items() if number and table != "audit_events")
                    install_files(stores, indexed, scratch)
                for entry in indexed:
                    spec = stores[entry["store"]]
                    if entry["kind"] == "configuration":
                        path = inside(plan_path.parent, "configuration/" + entry["store"] + ".json")
                        path.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copyfile(inside(scratch, entry["path"]), path)
                        configuration.append({"key": entry["store"], "restoreKey": spec["restoreKey"], "path": str(path), "mode": mode})
                        continue
                    target = Path(spec["path"]) if spec["kind"] in ("database", "file") else inside(spec["path"], entry["relative"])
                    incoming = inside(scratch, entry["path"])
                    if mode == "replace":
                        report.writerow([entry["store"], entry["kind"], entry["relative"], "恢复"])
                        continue
                    if entry["path"] in skipped:
                        report.writerow([entry["store"], "原件", entry["relative"], "保留本机记录；未读取备份原件"])
                        continue
                    if mode == "merge" and entry["kind"] == "database":
                        merge_database(target, incoming, report, entry["store"], spec.get("credentialTables", ()))
                    elif mode == "merge" and target.exists():
                        report.writerow([entry["store"], "原件", entry["relative"], "保留本机原件"])
                    else:
                        target.parent.mkdir(parents=True, exist_ok=True)
                        replacement = target.with_name(target.name + "." + uuid.uuid4().hex + ".part")
                        shutil.copyfile(incoming, replacement)
                        os.replace(replacement, target)
                        report.writerow([entry["store"], entry["kind"], entry["relative"], "恢复"])
            append_restore_audit(stores, mode, replaced)
            return {"ok": True, "rollback": rollback, "report": str(report_path), "configuration": configuration,
                    "configurationPending": bool(configuration), "restartRequired": True}
        except Exception as error:
            try:
                verify_rollback(rollback)
                restore_point(stores, rollback)
            except Exception as rollback_error:
                raise BackupError("backup_rollback_failed", "恢复及自动回滚失败；禁止启动运行时，须从保留回滚点恢复") from rollback_error
            raise BackupError("backup_restore_failed_rolled_back", "恢复失败，已自动回滚至执行前状态：" + str(error)) from error


def _portable_safe_rel(raw):
    text = str(raw or "").replace("\\", "/").strip()
    if not text or text.startswith("/") or (len(text) >= 2 and text[1] == ":"):
        fail("zip_path_traversal", "迁移包内包含非法路径：" + text)
    parts = [p for p in text.split("/") if p != ""]
    if any(p in (".", "..") for p in parts):
        fail("zip_path_traversal", "迁移包内包含越界路径：" + text)
    return "/".join(parts)


def _strip_sensitive(value):
    if isinstance(value, list):
        return [_strip_sensitive(v) for v in value]
    if isinstance(value, dict):
        out = {}
        for k, v in value.items():
            norm = "".join(ch for ch in str(k).lower() if ch.isalnum())
            if any(norm.endswith(s) for s in ("apikey", "password", "passwd", "secret", "token", "authorization", "credential", "credentials", "cookie", "cookies", "privatekey", "keychain")):
                continue
            out[k] = _strip_sensitive(v)
        return out
    return value


def portable_export(request):
    """P12-W15 (A0562): V3 portable export package (streamed bytes, sanitized config, offline HTML)."""
    scope = request.get("scope") or {}
    out_dir = Path(request["outDir"]).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    name = "".join(ch if (ch.isalnum() or ch in ("_", "-", ".")) else "_" for ch in str(request.get("archiveName") or "portable-export-v3"))
    if name.lower().endswith(".zip"):
        name = name[:-4]
    temp = out_dir / (name + ".zip.part")
    final = out_dir / (name + ".zip")
    entities = request.get("entities") or []
    relations = request.get("relations") or []
    folders = request.get("folders") or []
    path_tree = request.get("pathTree") or []
    structural_sets = request.get("structuralSets") or []
    conversations = request.get("conversations") or []
    action_trail = request.get("actionTrail") or []
    agent_config = _strip_sensitive(request.get("agentConfig") or {})
    sidecar = request.get("sidecar") or {}
    missing = []
    exported_entities = []
    html_links = []

    try:
        with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_DEFLATED, allowZip64=True) as zf:
            for ent in entities:
                entry = dict(ent)
                src_raw = entry.pop("sourcePath", None)
                arc_raw = entry.get("bytesPath")
                if src_raw and arc_raw:
                    arc = _portable_safe_rel(arc_raw)
                    src = Path(src_raw)
                    if src.is_file():
                        digest = hashlib.sha256()
                        total = 0
                        with open(src, "rb") as fh, zf.open(arc, "w") as out:
                            while True:
                                chunk = fh.read(65536)
                                if not chunk:
                                    break
                                digest.update(chunk)
                                out.write(chunk)
                                total += len(chunk)
                        entry["bytesPath"] = arc
                        entry["sha256"] = digest.hexdigest()
                        entry["bytes"] = total
                        entry["missing"] = False
                        html_links.append((entry.get("title") or entry.get("id") or arc, arc))
                    else:
                        entry["missing"] = True
                        entry["reason"] = "missing_history_bytes"
                        missing.append({"id": entry.get("id"), "revision": entry.get("revision"), "bytesPath": arc, "reason": "missing_history_bytes"})
                elif arc_raw and not src_raw:
                    entry["missing"] = True
                    entry["reason"] = "missing_history_bytes"
                    missing.append({"id": entry.get("id"), "revision": entry.get("revision"), "bytesPath": arc_raw, "reason": "missing_history_bytes"})
                exported_entities.append(entry)

            manifest = {
                "version": 3,
                "schema": "juscite-portable-v3",
                "exportedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "scope": scope,
                "entities": exported_entities,
                "relations": relations,
                "folders": folders,
                "pathTree": path_tree,
                "structuralSets": structural_sets,
                "agentConfig": agent_config,
                "conversations": conversations,
                "actionTrail": [dict(a, archiveOnly=True, replayAllowed=False) for a in action_trail],
                "missing": missing,
                "sidecar": sidecar,
                "excludedSecrets": ["apiKeys", "tokens", "cookies", "keychain", "sessions"],
            }
            zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"))
            links_html = "\n".join(f'<li><a href="{p}">{t}</a></li>' for t, p in html_links)
            zf.writestr("index.html", f"<!doctype html><meta charset='utf-8'><title>Juscite Portable Export</title><h1>离线迁移索引</h1><ul>{links_html}</ul>".encode("utf-8"))
        os.replace(temp, final)
        return {"ok": True, "version": 3, "archive": str(final), "manifest": manifest, "missing": missing}
    except Exception:
        temp.unlink(missing_ok=True)
        raise


def portable_prepare(request):
    """P12-W15 (A0562): Read-only validation of V2/V3 portable ZIP package."""
    zip_path = Path(request["zipPath"])
    if not zip_path.is_file():
        fail("portable_archive_missing", "找不到指定的迁移包 ZIP")
    existing = request.get("existing") or {}
    with zipfile.ZipFile(zip_path, "r") as zf:
        seen = set()
        for info in zf.infolist():
            norm = _portable_safe_rel(info.filename)
            if norm in seen:
                fail("duplicate_zip_member", "迁移包包含重复成员：" + norm)
            seen.add(norm)
        if "manifest.json" not in seen:
            fail("portable_manifest_missing", "迁移包缺少 manifest.json")
        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        version = manifest.get("version")
        if version not in (2, 3):
            fail("portable_version_unsupported", "不支持的迁移包版本：" + str(version))
        compat_mode = "v2_compat" if version == 2 else "v3_native"
        missing_v3_fields = []
        if version == 2:
            for field in ("structuralSets", "pathTree", "relations", "actionTrail"):
                if field not in manifest:
                    missing_v3_fields.append(field)

        entities = manifest.get("entities") or manifest.get("documents") or []
        entity_ids = {str(e.get("id") or e.get("stableId") or "") for e in entities}
        missing = []
        conflicts = []
        mapping = []
        for ent in entities:
            eid = str(ent.get("id") or ent.get("stableId") or "")
            rev = ent.get("revision", 1)
            arc = ent.get("bytesPath")
            digest = ent.get("sha256")
            is_missing = bool(ent.get("missing"))
            if arc:
                safe_arc = _portable_safe_rel(arc)
                if safe_arc not in seen:
                    is_missing = True
                    missing.append({"id": eid, "revision": rev, "bytesPath": safe_arc, "reason": "missing_history_bytes"})
                else:
                    raw = zf.read(safe_arc)
                    calc = hashlib.sha256(raw).hexdigest()
                    if digest and calc != digest:
                        fail("portable_digest_mismatch", f"成员 {safe_arc} SHA-256 校验失败")
                    digest = calc
            elif is_missing:
                missing.append({"id": eid, "revision": rev, "bytesPath": None, "reason": "missing_history_bytes"})

            action = "create"
            prev = existing.get(eid)
            if prev is not None:
                prev_hash = prev.get("sha256")
                if prev_hash and digest and prev_hash == digest:
                    action = "idempotent"
                elif prev_hash and digest and prev_hash != digest:
                    action = "conflict"
                    conflicts.append({
                        "id": eid,
                        "existingRevision": prev.get("revision"),
                        "incomingRevision": rev,
                        "existingSha256": prev_hash,
                        "incomingSha256": digest,
                        "reason": "content_diverged",
                    })
                elif prev_hash is None and digest is None and prev.get("revision") == rev:
                    action = "idempotent"
            mapping.append({
                "id": eid,
                "kind": ent.get("kind") or "document",
                "revision": rev,
                "sha256": digest,
                "bytesPath": arc,
                "missing": is_missing,
                "action": action,
            })

        relations = manifest.get("relations") or []
        dangling_relations = []
        for rel in relations:
            src_id = str(rel.get("from") or rel.get("sourceId") or "")
            dst_id = str(rel.get("to") or rel.get("targetId") or "")
            if (src_id and src_id not in entity_ids) or (dst_id and dst_id not in entity_ids):
                dangling_relations.append(rel)

        action_trail = [dict(a, archiveOnly=True, replayAllowed=False) for a in (manifest.get("actionTrail") or [])]
        return {
            "ok": True,
            "version": version,
            "compatMode": compat_mode,
            "missingV3Fields": missing_v3_fields,
            "entities": entities,
            "relations": relations,
            "danglingRelations": dangling_relations,
            "folders": manifest.get("folders") or [],
            "pathTree": manifest.get("pathTree") or [],
            "structuralSets": manifest.get("structuralSets") or [],
            "agentConfig": _strip_sensitive(manifest.get("agentConfig") or {}),
            "conversations": manifest.get("conversations") or [],
            "actionTrail": action_trail,
            "sidecar": manifest.get("sidecar") or {},
            "conflicts": conflicts,
            "missing": missing,
            "mapping": mapping,
            "hasOfflineIndex": "index.html" in seen,
            "summary": {
                "total": len(mapping),
                "create": sum(1 for m in mapping if m["action"] == "create"),
                "idempotent": sum(1 for m in mapping if m["action"] == "idempotent"),
                "conflict": len(conflicts),
                "missing": len(missing),
                "danglingRelations": len(dangling_relations),
                "actionTrailArchiveOnly": len(action_trail),
            },
        }


def scoped_export(request):
    """P10-W05 (A0474): write a selective legal_delivery ZIP with manifest.json.
    Never modifies or deletes external original files; records partial status verbatim."""
    archive = Path(request["archive"])
    archive.parent.mkdir(parents=True, exist_ok=True)
    manifest = request.get("manifest") or {}
    items = request.get("items") or []
    included_count = 0
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED, allowZip64=True) as zf:
        zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        for idx, item in enumerate(items):
            src = Path(item["path"])
            if not src.is_file():
                continue
            arc_name = f"items/{idx + 1}_{src.name}"
            zf.write(src, arc_name)
            included_count += 1
    return {
        "ok": True,
        "type": "legal_delivery",
        "status": manifest.get("status", "completed"),
        "archive": str(archive),
        "includedFiles": included_count,
    }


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
