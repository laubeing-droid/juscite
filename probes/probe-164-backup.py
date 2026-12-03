"""#161/#164 synthetic owned-store backup checks. No production paths or keys."""
from contextlib import closing
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import zipfile

sys.dont_write_bytecode = True
WORKER = Path(__file__).resolve().parents[1] / "plugins/dsh-engine/workspace/backup-worker.py"
spec = importlib.util.spec_from_file_location("backup_worker", WORKER)
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)
checks = 0


def check(label, condition):
    global checks
    assert condition, label
    checks += 1
    print("PASS " + label, flush=True)


def rejects(code, action):
    try:
        action()
    except worker.BackupError as error:
        check(code, error.code == code)
    else:
        raise AssertionError("expected rejection " + code)


def rewrite_zip(source, target, change):
    with zipfile.ZipFile(source) as original, zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as output:
        for entry in original.infolist():
            output.writestr(entry.filename, change(entry.filename, original.read(entry)))


def main():
    with tempfile.TemporaryDirectory(prefix="juscite-164-synthetic-") as directory:
        root = Path(directory)
        data = root / "owned"
        data.mkdir()
        db_file = data / "cases.db"
        files = data / "evidence"
        files.mkdir()
        (files / "合成证据.txt").write_bytes(b"synthetic original")
        audit = data / "audit.db"
        with closing(sqlite3.connect(db_file)) as db:
            db.executescript("PRAGMA journal_mode=WAL; CREATE TABLE cases(id TEXT PRIMARY KEY, title TEXT); INSERT INTO cases VALUES('same','backup value'); INSERT INTO cases VALUES('new','new row');")
        with closing(sqlite3.connect(audit)) as db:
            db.executescript("CREATE TABLE audit_events(id INTEGER PRIMARY KEY,thread_id TEXT,kind TEXT,subject TEXT,payload TEXT,prev_hash TEXT,hash TEXT,created_at INTEGER,hash_version INTEGER);")
        stores = {"cases-db": {"kind": "database", "path": str(db_file)},
                  "evidence-files": {"kind": "directory", "path": str(files)},
                  "audit-db": {"kind": "database", "path": str(audit)}}
        exported = worker.export_backup(stores, root / "export")
        archive_path = Path(exported["archive"])
        check("real ZIP archive produced", archive_path.is_file())
        with zipfile.ZipFile(archive_path) as archive:
            header = json.loads(archive.read("backup.json"))
            rows = list(worker.entries(archive, stores))
            check("manifest denominator equals every owned file", header["files"] == len(rows) == 3)
            check("ZIP64 headers enabled", all(archive.getinfo(r["path"]).extract_version >= 45 for r in rows))
            check("all manifest digests match archive bytes", all(hashlib.sha256(archive.read(r["path"])).hexdigest() == r["sha256"] for r in rows))
            listing = archive.read("原件清单.csv")
            check("human-readable CSV has BOM and original name", listing.startswith(b"\xef\xbb\xbf") and "合成证据.txt" in listing.decode("utf-8-sig"))
        # Reserve writers, take pinned snapshots, release writers even on exceptions.
        with closing(sqlite3.connect(db_file)) as db:
            db.execute("DELETE FROM cases WHERE id='new'")
            db.execute("UPDATE cases SET title='local value' WHERE id='same'")
            db.commit()
        (files / "合成证据.txt").write_bytes(b"local content")
        corrupt = root / "skipped-original-corrupt.zip"
        rewrite_zip(archive_path, corrupt, lambda name, content: b"same length wrong!" if name.endswith("合成证据.txt") else content)
        prepared = worker.prepare_restore(stores, corrupt, root / "prepare-merge", "merge")
        check("merge preflight does not read skipped original", Path(prepared["plan"]).is_file())
        child = subprocess.Popen([sys.executable, "-c", "pass"])
        child.wait()
        result = worker.apply_restore(stores, prepared["plan"], root / "rollbacks", child.pid)
        with closing(sqlite3.connect(db_file)) as db:
            records = dict(db.execute("SELECT id,title FROM cases"))
        check("merge preserves same id and adds new id", records == {"same": "local value", "new": "new row"})
        check("merge preserves existing original", (files / "合成证据.txt").read_bytes() == b"local content")
        check("merge report uses UTF-8 BOM", Path(result["report"]).read_bytes().startswith(b"\xef\xbb\xbf"))
        rejects("backup_runtime_active", lambda: worker.apply_restore(stores, prepared["plan"], root / "rollbacks", os.getpid()))
        rejects("backup_maintenance_required", lambda: worker.apply_restore(stores, prepared["plan"], root / "rollbacks", None))
        replace = worker.prepare_restore(stores, archive_path, root / "prepare-replace", "replace")
        (files / "local-extra.txt").write_text("must leave selected restore scope", encoding="utf-8")
        result = worker.apply_restore(stores, replace["plan"], root / "rollbacks", child.pid)
        check("replace keeps a validated rollback point", Path(result["rollback"]).is_file())
        with closing(sqlite3.connect(db_file)) as db:
            check("replace restores original database content", dict(db.execute("SELECT id,title FROM cases")) == {"same": "backup value", "new": "new row"})
        check("replace restores original bytes", (files / "合成证据.txt").read_bytes() == b"synthetic original")
        check("replace removes local originals absent from selected backup", not (files / "local-extra.txt").exists())
        check("replace removes stale WAL and SHM", not Path(str(db_file) + "-wal").exists() and not Path(str(db_file) + "-shm").exists())
        with closing(sqlite3.connect(audit)) as db:
            event = db.execute("SELECT kind,payload FROM audit_events ORDER BY id DESC LIMIT 1").fetchone()
            check("replace semantic audit uses collection counts", event[0] == "backup.restore" and json.loads(event[1])["replacedCollections"][0]["previousCount"] == 2)
        rejects("rollback_path_relative", lambda: worker.rollback_path(root / "rollbacks", "rollback.db"))
        rejects("rollback_path_parent", lambda: worker.rollback_path(root / "rollbacks", str(root / "rollbacks" / ".." / "cases.db")))
        rejects("rollback_path_escape", lambda: worker.rollback_path(root / "rollbacks", str(db_file)))
        escaped = root / "rollbacks" / "escape.db"
        try:
            escaped.symlink_to(db_file)
        except OSError:
            print("NOT_RUN rollback symlink escape: Windows account cannot create symlink", flush=True)
        else:
            rejects("rollback_path_escape", lambda: worker.rollback_path(root / "rollbacks", str(escaped)))
            escaped.unlink()
        for n in range(4):
            worker.create_rollback(stores, root / "rollbacks")
        check("rollback retention is exactly three", len(list((root / "rollbacks").glob("rollback-*"))) == 3)
        newer = root / "newer.zip"
        rewrite_zip(archive_path, newer, lambda name, content: json.dumps({"format": worker.FORMAT, "schemaVersion": 99, "files": 3}).encode() if name == "backup.json" else content)
        rejects("backup_schema_upgrade_required", lambda: worker.prepare_restore(stores, newer, root / "prepare-newer", "replace"))
        older = root / "older.zip"
        rewrite_zip(archive_path, older, lambda name, content: json.dumps({"format": worker.FORMAT, "schemaVersion": 0, "files": 3}).encode() if name == "backup.json" else content)
        rejects("backup_schema_unsupported", lambda: worker.prepare_restore(stores, older, root / "prepare-older", "replace"))
        bad = root / "bad.zip"
        rewrite_zip(archive_path, bad, lambda name, content: b"corrupt original!" if name.endswith("合成证据.txt") else content)
        rejects("attachment_hash_mismatch", lambda: worker.prepare_restore(stores, bad, root / "prepare-bad", "replace"))
        # Force a merge error after one database has changed: the validated point
        # must restore every store, including files created in the partial apply.
        with closing(sqlite3.connect(db_file)) as db:
            db.execute("DELETE FROM cases WHERE id='new'")
            db.execute("UPDATE cases SET title='before failed merge' WHERE id='same'")
            db.commit()
        before = worker.digest_file(db_file)
        original_merge = worker.merge_database
        def failing_merge(local, incoming, report, key, excluded=()):
            original_merge(local, incoming, report, key, excluded)
            if key == "cases-db":
                raise RuntimeError("synthetic merge failure")
        worker.merge_database = failing_merge
        failed = worker.prepare_restore(stores, archive_path, root / "prepare-failed", "merge")
        try:
            rejects("backup_restore_failed_rolled_back", lambda: worker.apply_restore(stores, failed["plan"], root / "rollbacks", child.pid))
        finally:
            worker.merge_database = original_merge
        check("failed multi-store restore rolls database back", worker.digest_file(db_file) == before)
        original_rollback = worker.create_rollback
        def corrupted_point(store_map, folder):
            point = original_rollback(store_map, folder)
            Path(point).write_bytes(b"synthetic corrupt recovery point")
            return point
        worker.create_rollback = corrupted_point
        try:
            rejects("rollback_integrity_failed", lambda: worker.apply_restore(stores, failed["plan"], root / "rollbacks", child.pid))
        finally:
            worker.create_rollback = original_rollback
        check("unusable rollback point prevents every live database write", worker.digest_file(db_file) == before)
        # A real SQLite writer and an original path replacement both finish
        # while the compressor is paused. The archive must keep both old versions.
        copied = worker.copy_hash
        written = threading.Event()
        writer_errors = []
        def update_source():
            try:
                with closing(sqlite3.connect(db_file)) as db:
                    db.execute("UPDATE cases SET title='concurrent new version' WHERE id='same'")
                    db.commit()
                temporary = files / "new-version.part"
                temporary.write_bytes(b"concurrent new original")
                # Windows MoveFileEx cannot replace an open target in one step;
                # rename-away is supported with FILE_SHARE_DELETE. The pinned
                # version must remain valid after the original pathname changes.
                os.rename(files / "合成证据.txt", files / "old-version.txt")
                os.replace(temporary, files / "合成证据.txt")
            except Exception as error:
                writer_errors.append(str(error))
            finally:
                written.set()
        started = False
        def paused_copy(source, output, expected=None):
            nonlocal started
            if not started:
                started = True
                threading.Thread(target=update_source).start()
                assert written.wait(3), "writer remained blocked during compression"
                assert not writer_errors, writer_errors
            return copied(source, output, expected)
        worker.copy_hash = paused_copy
        try:
            concurrent = worker.export_backup(stores, root / "concurrent")
        finally:
            worker.copy_hash = copied
        check("writer completes while original streaming is paused", written.is_set() and not writer_errors)
        check("writer lock released before streaming", concurrent["lockReleasedBeforeStreaming"] is True)
        print("MEASURE snapshotLockMs=" + str(concurrent["snapshotLockMs"]), flush=True)
        with zipfile.ZipFile(concurrent["archive"]) as archive:
            snapshot = root / "concurrent-check.db"
            snapshot.write_bytes(archive.read("stores/cases-db/data.db"))
            with closing(sqlite3.connect(snapshot)) as db:
                check("database snapshot keeps pre-concurrency version", db.execute("SELECT title FROM cases WHERE id='same'").fetchone()[0] == "before failed merge")
            check("pinned original keeps matching pre-concurrency bytes", archive.read("stores/evidence-files/合成证据.txt") == b"synthetic original")
        changed = False
        def mutate_original(source, output, expected=None):
            nonlocal changed
            if not changed:
                changed = True
                (files / "合成证据.txt").write_bytes(b"in-place changed bytes")
            return copied(source, output, expected)
        worker.copy_hash = mutate_original
        try:
            rejects("backup_source_changed", lambda: worker.export_backup(stores, root / "in-place-change"))
        finally:
            worker.copy_hash = copied
        check("in-place mutation never publishes a torn archive", not (root / "in-place-change" / "Juscite-backup.zip").exists())
        fts_local = root / "fts-local.db"
        fts_backup = root / "fts-backup.db"
        for path, rows in [(fts_local, [(1, "local retained")]), (fts_backup, [(1, "source skipped"), (2, "new searchable")])]:
            with closing(sqlite3.connect(path)) as db:
                db.execute("CREATE VIRTUAL TABLE search USING fts5(body)")
                db.executemany("INSERT INTO search(rowid,body) VALUES(?,?)", rows)
                db.commit()
        worker.merge_database(fts_local, fts_backup, __import__('csv').writer(io.StringIO()), "knowledge")
        with closing(sqlite3.connect(fts_local)) as db:
            check("FTS merge preserves existing rows and rebuilds virtual indexes", list(db.execute("SELECT rowid,body FROM search ORDER BY rowid")) == [(1, "local retained"), (2, "new searchable")]
                  and db.execute("SELECT count(*) FROM search WHERE search MATCH 'searchable'").fetchone()[0] == 1)
        asset_scope_tests(root, child.pid)
        if "--large" in sys.argv:
            large_export(root)
        print(f"probe-164-backup PASS {checks}/{checks}", flush=True)


def large_export(root):
    large_root = root / "large-originals"
    large_root.mkdir()
    original = large_root / "合成大卷宗.bin"
    size = 4 * 1024 ** 3 + 65537
    with open(original, "wb") as stream:
        if sys.platform == "win32":
            import ctypes
            import msvcrt
            from ctypes import wintypes
            kernel = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel.DeviceIoControl.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD,
                                              ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
            returned = wintypes.DWORD()
            if not kernel.DeviceIoControl(msvcrt.get_osfhandle(stream.fileno()), 0x900C4, None, 0, None, 0, ctypes.byref(returned), None):
                raise ctypes.WinError(ctypes.get_last_error())
        stream.truncate(size)
    started = time.monotonic()
    result = worker.export_backup({"large": {"kind": "directory", "path": str(large_root)}}, root / "large-export")
    check("over 4 GiB sparse original exported", original.stat().st_size == size)
    with zipfile.ZipFile(result["archive"]) as archive:
        info = archive.getinfo("stores/large/合成大卷宗.bin")
        check("large member is ZIP64 and has exact length", info.file_size == size and info.extract_version >= 45)
        digest = hashlib.sha256()
        with archive.open(info) as stream:
            for block in iter(lambda: stream.read(worker.CHUNK), b""):
                digest.update(block)
        manifest = json.loads(archive.read("manifest.jsonl"))
        check("large archive reads back and digest matches manifest", digest.hexdigest() == manifest["sha256"])
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes
        class Counters(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [(name, ctypes.c_size_t) for name in (
                "PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage", "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage",
                "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage")]
        memory = Counters()
        memory.cb = ctypes.sizeof(memory)
        kernel = ctypes.WinDLL("kernel32")
        kernel.GetCurrentProcess.restype = wintypes.HANDLE
        psapi = ctypes.WinDLL("psapi", use_last_error=True)
        psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
        assert psapi.GetProcessMemoryInfo(kernel.GetCurrentProcess(), ctypes.byref(memory), memory.cb)
        check("large export memory stays below 256 MiB", memory.PeakWorkingSetSize < 256 * 1024 ** 2)
        print("MEASURE largePeakWorkingSetBytes=" + str(memory.PeakWorkingSetSize), flush=True)
    print("MEASURE largeBytes=" + str(size) + " elapsedSeconds=" + str(round(time.monotonic() - started, 3))
          + " archiveBytes=" + str(Path(result["archive"]).stat().st_size) + " snapshotLockMs=" + str(result["snapshotLockMs"]), flush=True)


def asset_scope_tests(root, stopped_pid):
    knowledge = root / "custom-knowledge-data"
    wiki = knowledge / "svc" / "team" / "one"
    wiki.mkdir(parents=True)
    private = knowledge / "ssh-keys"
    private.mkdir()
    (private / "id_ed25519").write_text("SYNTHETIC-PRIVATE-KEY-NOT-FOR-EXPORT", encoding="utf-8")
    (wiki / "source.md").write_text("合成知识原件", encoding="utf-8")
    metadata = root / "custom-knowledge-metadata.db"
    secret = "SYNTHETIC-DB-CREDENTIAL-NOT-FOR-EXPORT"
    with closing(sqlite3.connect(metadata)) as db:
        db.executescript("PRAGMA journal_mode=WAL; CREATE TABLE knowledge_wiki(wiki_id TEXT PRIMARY KEY,service_id TEXT,team_id TEXT,title TEXT);"
                         "CREATE TABLE knowledge_source_credential(id TEXT PRIMARY KEY,cred_secret TEXT);"
                         "CREATE TABLE llm_binding(id TEXT PRIMARY KEY,api_key TEXT);")
        db.execute("INSERT INTO knowledge_wiki VALUES('one','svc','team','backup title')")
        db.execute("INSERT INTO knowledge_source_credential VALUES('one',?)", (secret,))
        db.execute("INSERT INTO llm_binding VALUES('one',?)", (secret,))
        db.commit()
    with closing(sqlite3.connect(wiki / "index.db")) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("CREATE VIRTUAL TABLE wiki_fts USING fts5(body)")
        db.execute("INSERT INTO wiki_fts(rowid,body) VALUES(1,'synthetic searchable')")
        db.commit()
    stores = {
        "knowledge-db": {"kind": "database", "path": str(metadata), "credentialTables": ["knowledge_source_credential", "llm_binding"]},
        "knowledge-files": {"kind": "directory", "path": str(knowledge), "exclude": ["ssh-keys"], "nestedDatabaseNames": ["index.db"], "knowledgeWikiFiles": True},
        "plugin-configuration": {"kind": "configuration", "restoreKey": "plugins", "value": {"version": 1, "plugins": [{"source": "knowledge"}]}},
        "shell-settings": {"kind": "configuration", "restoreKey": "shell-settings", "value": {"theme": "dark"}},
    }
    exported = worker.export_backup(stores, root / "knowledge-export")
    with zipfile.ZipFile(exported["archive"]) as archive:
        rows = list(worker.entries(archive, stores))
        check("knowledge private-key directory is never archived", not any("ssh-keys" in name for name in archive.namelist()))
        db_bytes = archive.read("stores/knowledge-db/data.db")
        check("knowledge exported SQLite bytes contain no credential values", secret.encode() not in db_bytes)
        image = root / "clean-knowledge.db"
        image.write_bytes(db_bytes)
        with closing(sqlite3.connect(image)) as db:
            check("credential tables retain schema but export no rows", all(db.execute("SELECT count(*) FROM " + table).fetchone()[0] == 0 for table in ["knowledge_source_credential", "llm_binding"]))
        nested = next(row for row in rows if row["relative"].endswith("index.db"))
        check("nested KS index is a SQLite snapshot, not a plain WAL-torn file", nested["kind"] == "database" and nested["counts"]["wiki_fts"] == 1)
        check("public plugin and shell configuration snapshots are included", sum(row["kind"] == "configuration" for row in rows) == 2)
    local_secret = "SYNTHETIC-LOCAL-CREDENTIAL-RETAINED"
    with closing(sqlite3.connect(metadata)) as db:
        db.execute("UPDATE knowledge_wiki SET title='local later title'")
        db.execute("UPDATE llm_binding SET api_key=?", (local_secret,))
        db.execute("UPDATE knowledge_source_credential SET cred_secret=?", (local_secret,))
        db.commit()
    missing_original = wiki / "source.md"
    missing_original.unlink()
    skipped_archive = root / "knowledge-skipped-originals.zip"
    rewrite_zip(exported["archive"], skipped_archive,
                lambda name, content: b"synthetic corrupt skipped original" if name.endswith(("/source.md", "/index.db")) else content)
    skipped_plan = worker.prepare_restore(stores, skipped_archive, root / "knowledge-skipped-plan", "merge")
    worker.apply_restore(stores, skipped_plan["plan"], root / "knowledge-rollbacks", stopped_pid)
    check("same-wiki merge does not read skipped raw originals or FTS images", not missing_original.exists())
    with closing(sqlite3.connect(metadata)) as db:
        check("same-wiki merge keeps current metadata and credentials", db.execute("SELECT title FROM knowledge_wiki").fetchone()[0] == "local later title"
              and db.execute("SELECT api_key FROM llm_binding").fetchone()[0] == local_secret)
    protected_stores = {**stores, "knowledge-db": {**stores["knowledge-db"], "ownerPid": os.getpid()}}
    live_plan = worker.prepare_restore(protected_stores, exported["archive"], root / "knowledge-live-plan", "replace")
    rejects("backup_runtime_active", lambda: worker.apply_restore(protected_stores, live_plan["plan"], root / "knowledge-rollbacks", stopped_pid))
    prepared = worker.prepare_restore(stores, exported["archive"], root / "knowledge-plan", "replace")
    result = worker.apply_restore(stores, prepared["plan"], root / "knowledge-rollbacks", stopped_pid)
    with closing(sqlite3.connect(metadata)) as db:
        check("KS business rows restore while current credentials stay local", db.execute("SELECT title FROM knowledge_wiki").fetchone()[0] == "backup title"
              and db.execute("SELECT api_key FROM llm_binding").fetchone()[0] == local_secret
              and db.execute("SELECT cred_secret FROM knowledge_source_credential").fetchone()[0] == local_secret)
    with closing(sqlite3.connect(wiki / "index.db")) as db:
        check("restored KS nested FTS index remains queryable", db.execute("SELECT count(*) FROM wiki_fts WHERE wiki_fts MATCH 'searchable'").fetchone()[0] == 1)
    check("configuration restore is handed to its owners before restart", result["configurationPending"] is True
          and {item["restoreKey"] for item in result["configuration"]} == {"plugins", "shell-settings"})
    unsafe = worker.export_backup({"knowledge-db": {"kind": "database", "path": str(metadata)}}, root / "unsafe-old-style-knowledge")
    rejects("backup_credentials_present", lambda: worker.prepare_restore(stores, unsafe["archive"], root / "unsafe-knowledge-plan", "replace"))


if __name__ == "__main__":
    main()
