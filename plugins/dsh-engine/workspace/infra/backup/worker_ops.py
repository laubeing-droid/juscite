"""Restore, merge, rollback-apply, and audit operations for backup-worker.py."""
from contextlib import closing
import csv
import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile
import time
import uuid
import zipfile

from worker_core import (
    BackupError, FORMAT, VERSION, connect, counts, digest_file, entries,
    extract_entry, fail, inside, quote, require_stopped_runtime,
    rollback_path, skip_original, store_files, tables, verify_rollback,
)
from worker_export import create_rollback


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
        plan = {
            "format": FORMAT, "schemaVersion": VERSION, "mode": mode,
            "archive": str(Path(archive_path).resolve()), "staging": str(staging),
            "requiredPids": sorted({s["ownerPid"] for s in stores.values() if isinstance(s.get("ownerPid"), int) and s["ownerPid"] > 0}),
        }
        (staging / "restore-plan.json").write_text(json.dumps(plan, ensure_ascii=False), encoding="utf-8")
        return {"ok": True, "plan": str(staging / "restore-plan.json"), "restartRequired": True, "mode": mode}
    except Exception:
        shutil.rmtree(staging)
        raise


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
    return append_maintenance_audit(stores, "backup.restore", {
        "mode": mode, "replacedCollections": replaced,
        "criterion": "existing_business_collection_replaced" if replaced else "no_business_collection_replaced",
    })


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


def _apply_restore_entries(stores, indexed, skipped, scratch, plan_path, mode, report):
    configuration = []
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
        elif entry["path"] in skipped:
            report.writerow([entry["store"], "原件", entry["relative"], "保留本机记录；未读取备份原件"])
        elif mode == "merge" and entry["kind"] == "database":
            merge_database(target, incoming, report, entry["store"], spec.get("credentialTables", ()))
        elif mode == "merge" and target.exists():
            report.writerow([entry["store"], "原件", entry["relative"], "保留本机原件"])
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            replacement = target.with_name(target.name + "." + uuid.uuid4().hex + ".part")
            shutil.copyfile(incoming, replacement)
            os.replace(replacement, target)
            report.writerow([entry["store"], entry["kind"], entry["relative"], "恢复"])
    return configuration


def _collect_replaced_counts(stores):
    replaced = []
    for key, spec in stores.items():
        if spec["kind"] == "database" and Path(spec["path"]).is_file():
            with closing(connect(spec["path"], True)) as current:
                replaced.extend({"store": key, "table": t, "previousCount": n} for t, n in counts(current).items() if n and t != "audit_events")
    return replaced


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
    with tempfile.TemporaryDirectory(prefix="juscite-restore-") as scratch, zipfile.ZipFile(archive_path) as archive:
        indexed = list(entries(archive, stores))
        skipped = {entry["path"] for entry in indexed if mode == "merge" and skip_original(entry, stores)}
        for entry in indexed:
            if entry["path"] not in skipped:
                extract_entry(archive, entry, inside(scratch, entry["path"]), stores[entry["store"]])
        rollback = create_rollback(stores, rollback_directory)
        rollback_path(rollback_directory, rollback)
        verify_rollback(rollback)
        try:
            report_path = plan_path.parent / "合并报告.csv"
            with open(report_path, "w", encoding="utf-8-sig", newline="") as report_file:
                report = csv.writer(report_file)
                report.writerow(["数据域", "数据表", "主键", "处理结果"])
                replaced = _collect_replaced_counts(stores) if mode == "replace" else []
                if mode == "replace":
                    install_files(stores, indexed, scratch)
                configuration = _apply_restore_entries(stores, indexed, skipped, scratch, plan_path, mode, report)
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
