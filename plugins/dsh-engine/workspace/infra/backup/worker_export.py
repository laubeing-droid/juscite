"""Snapshot export and rollback creation operations for backup-worker.py."""
from contextlib import closing, ExitStack
import csv
import errno
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import tempfile
import time
import uuid
import zipfile

from worker_core import (
    FORMAT, KEEP, VERSION, connect, copy_hash, counts, database_snapshot,
    digest_file, entries, extract_entry, fail, inside, pin_original, store_files,
)


def _check_target_not_inside_source(stores, target):
    resolved_target = target.resolve()
    for _key, spec in stores.items():
        if spec.get("kind") == "directory" and spec.get("path"):
            src_base = Path(spec["path"]).resolve()
            if resolved_target == src_base or resolved_target.is_relative_to(src_base):
                fail("backup_target_inside_source", "备份输出目录不能位于受备份源目录之内，防止递归自嵌套")


def _release_catalog(state):
    catalog = state.get("catalog")
    if catalog is not None:
        for (fd,) in catalog.execute("SELECT fd FROM source WHERE fd>=0"):
            try:
                os.close(fd)
            except OSError as error:
                if error.errno != errno.EBADF:
                    raise
        catalog.close()
        state["catalog"] = None


def _lock_and_pin_databases(stores):
    reservations, readers, unique_readers = [], {}, {}
    lock_started = None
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
    return reservations, readers, unique_readers, lock_started


def _attach_entry_metadata(stores, readers, key, original, relative, entry):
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
                entry["owner"] = {"store": "knowledge-db", "table": "knowledge_wiki", "key": {"service_id": service, "team_id": team, "wiki_id": wiki}}
    if key == "attachments" and original.suffix == ".bin":
        metadata = original.with_suffix(".json")
        if metadata.is_file():
            with open(metadata, encoding="utf-8") as info:
                record = json.load(info)
            entry["name"] = record.get("name") or original.name
            entry["owner"] = {"store": "session-db", "table": "attachments", "id": original.stem}
            entry["expectedSha256"] = record.get("hash")


def _populate_catalog(stores, readers, scratch, catalog):
    materialized = dict(stores)
    for key, spec in stores.items():
        if spec["kind"] == "configuration":
            cfg_path = Path(scratch) / (key + ".json")
            cfg_path.write_text(json.dumps(spec["value"], ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            materialized[key] = {"kind": "file", "path": str(cfg_path)}
    pinned = 0
    for key, original, relative, kind in store_files(materialized):
        if stores[key]["kind"] == "configuration":
            kind, relative = "configuration", "snapshot.json"
        entry = {"path": f"stores/{key}/{relative}", "store": key, "relative": relative, "kind": kind, "name": original.name}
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
        _attach_entry_metadata(stores, readers, key, original, relative, entry)
        fd = pin_original(path)
        info = os.fstat(fd)
        catalog.execute("INSERT INTO source(fd,details,size,mtime) VALUES(?,?,?,?)",
                        (fd, json.dumps(entry, ensure_ascii=False), info.st_size, info.st_mtime_ns))
        pinned += kind == "file"
    catalog.commit()
    return pinned


def _stream_catalog_to_zip(catalog, scratch, temporary, lock_ms):
    total = 0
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
        archive.writestr("backup.json", json.dumps({
            "format": FORMAT, "schemaVersion": VERSION, "files": total,
            "consistency": "pinned-databases-and-originals", "credentials": "excluded",
            "snapshotLockMs": lock_ms, "lockReleasedBeforeStreaming": True,
        }, ensure_ascii=False))
    return total


def export_backup(stores, target):
    target = Path(target)
    _check_target_not_inside_source(stores, target)
    target.mkdir(parents=True, exist_ok=False)
    temporary, output = target / "Juscite-backup.zip.part", target / "Juscite-backup.zip"
    reservations, readers, unique_readers = [], {}, {}
    state = {"catalog": None}
    preparation_started = time.monotonic()
    try:
        reservations, readers, unique_readers, lock_started = _lock_and_pin_databases(stores)
        with ExitStack() as stack:
            scratch = stack.enter_context(tempfile.TemporaryDirectory(prefix="juscite-backup-"))
            catalog = connect(Path(scratch) / "sources.db")
            catalog.execute("CREATE TABLE source(id INTEGER PRIMARY KEY, fd INTEGER, details TEXT, size INTEGER, mtime INTEGER)")
            state["catalog"] = catalog
            stack.callback(_release_catalog, state)
            pinned = _populate_catalog(stores, readers, scratch, catalog)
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
            total = _stream_catalog_to_zip(catalog, scratch, temporary, lock_ms)
            catalog.close()
            state["catalog"] = None
        os.replace(temporary, output)
        return {"ok": True, "archive": str(output), "files": total, "snapshotLockMs": lock_ms,
                "snapshotPreparationMs": preparation_ms, "pinnedOriginals": pinned, "lockReleasedBeforeStreaming": True}
    finally:
        _release_catalog(state)
        for reader in unique_readers.values():
            reader.close()
        for writer in reservations:
            writer.rollback()
            writer.close()
        temporary.unlink(missing_ok=True)


def create_rollback(stores, directory):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    point = directory / ("rollback-" + str(time.time_ns()) + "-" + uuid.uuid4().hex[:8])
    archive = Path(export_backup(stores, point)["archive"])
    with tempfile.TemporaryDirectory(prefix="juscite-rollback-check-") as scratch, zipfile.ZipFile(archive) as source:
        for entry in entries(source, stores):
            extract_entry(source, entry, inside(scratch, entry["path"]), stores[entry["store"]])
    archive.with_suffix(".zip.sha256").write_text(digest_file(archive), encoding="ascii")
    for old in sorted(directory.glob("rollback-*"))[:-KEEP]:
        if old.is_dir() and old.resolve().parent == directory.resolve():
            shutil.rmtree(old)
    return str(archive)
