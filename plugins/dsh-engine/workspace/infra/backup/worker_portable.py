"""Portable V2/V3 export/prepare and legal delivery scoped-export operations for backup-worker.py."""
import hashlib
import json
import os
from pathlib import Path
import time
import zipfile

from worker_core import copy_hash, fail

SENSITIVE_SUFFIXES = (
    "apikey", "password", "passwd", "secret", "token", "authorization",
    "credential", "credentials", "cookie", "cookies", "privatekey", "keychain",
)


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
            if any(norm.endswith(s) for s in SENSITIVE_SUFFIXES):
                continue
            out[k] = _strip_sensitive(v)
        return out
    return value


def _export_portable_entity(zf, ent, missing, html_links):
    entry = dict(ent)
    src_raw = entry.pop("sourcePath", None)
    arc_raw = entry.get("bytesPath")
    if src_raw and arc_raw:
        arc = _portable_safe_rel(arc_raw)
        src = Path(src_raw)
        if src.is_file():
            with open(src, "rb") as fh, zf.open(arc, "w") as out:
                digest, total = copy_hash(fh, out)
            entry.update(bytesPath=arc, sha256=digest, bytes=total, missing=False)
            html_links.append((entry.get("title") or entry.get("id") or arc, arc))
            return entry
        entry.update(missing=True, reason="missing_history_bytes")
        missing.append({"id": entry.get("id"), "revision": entry.get("revision"), "bytesPath": arc, "reason": "missing_history_bytes"})
    elif arc_raw and not src_raw:
        entry.update(missing=True, reason="missing_history_bytes")
        missing.append({"id": entry.get("id"), "revision": entry.get("revision"), "bytesPath": arc_raw, "reason": "missing_history_bytes"})
    return entry


def portable_export(request):
    """V3 portable export package (streamed bytes, sanitized config, offline HTML)."""
    out_dir = Path(request["outDir"]).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    name = "".join(ch if (ch.isalnum() or ch in ("_", "-", ".")) else "_" for ch in str(request.get("archiveName") or "portable-export-v3"))
    if name.lower().endswith(".zip"):
        name = name[:-4]
    temp, final = out_dir / (name + ".zip.part"), out_dir / (name + ".zip")
    missing, exported_entities, html_links = [], [], []
    try:
        with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_DEFLATED, allowZip64=True) as zf:
            for ent in request.get("entities") or []:
                exported_entities.append(_export_portable_entity(zf, ent, missing, html_links))
            manifest = {
                "version": 3, "schema": "juscite-portable-v3",
                "exportedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "scope": request.get("scope") or {}, "entities": exported_entities,
                "relations": request.get("relations") or [], "folders": request.get("folders") or [],
                "pathTree": request.get("pathTree") or [], "structuralSets": request.get("structuralSets") or [],
                "agentConfig": _strip_sensitive(request.get("agentConfig") or {}),
                "conversations": request.get("conversations") or [],
                "actionTrail": [dict(a, archiveOnly=True, replayAllowed=False) for a in (request.get("actionTrail") or [])],
                "missing": missing, "sidecar": request.get("sidecar") or {},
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


def _read_portable_manifest(zf):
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
    return seen, manifest, version


def _evaluate_portable_entity(zf, seen, ent, existing, missing, conflicts):
    eid, rev, arc, digest = str(ent.get("id") or ent.get("stableId") or ""), ent.get("revision", 1), ent.get("bytesPath"), ent.get("sha256")
    is_missing = bool(ent.get("missing"))
    if arc:
        safe_arc = _portable_safe_rel(arc)
        if safe_arc not in seen:
            is_missing = True
            missing.append({"id": eid, "revision": rev, "bytesPath": safe_arc, "reason": "missing_history_bytes"})
        else:
            calc = hashlib.sha256(zf.read(safe_arc)).hexdigest()
            if digest and calc != digest:
                fail("portable_digest_mismatch", f"成员 {safe_arc} SHA-256 校验失败")
            digest = calc
    elif is_missing:
        missing.append({"id": eid, "revision": rev, "bytesPath": None, "reason": "missing_history_bytes"})
    action = "create"
    prev = existing.get(eid)
    if prev is not None:
        prev_hash = prev.get("sha256")
        if (prev_hash and digest and prev_hash == digest) or (prev_hash is None and digest is None and prev.get("revision") == rev):
            action = "idempotent"
        elif prev_hash and digest and prev_hash != digest:
            action = "conflict"
            conflicts.append({
                "id": eid, "existingRevision": prev.get("revision"), "incomingRevision": rev,
                "existingSha256": prev_hash, "incomingSha256": digest, "reason": "content_diverged",
            })
    return {"id": eid, "kind": ent.get("kind") or "document", "revision": rev, "sha256": digest, "bytesPath": arc, "missing": is_missing, "action": action}


def portable_prepare(request):
    """Read-only validation of V2/V3 portable ZIP package."""
    zip_path = Path(request["zipPath"])
    if not zip_path.is_file():
        fail("portable_archive_missing", "找不到指定的迁移包 ZIP")
    existing = request.get("existing") or {}
    with zipfile.ZipFile(zip_path, "r") as zf:
        seen, manifest, version = _read_portable_manifest(zf)
        missing_v3_fields = [f for f in ("structuralSets", "pathTree", "relations", "actionTrail") if f not in manifest] if version == 2 else []
        entities = manifest.get("entities") or manifest.get("documents") or []
        entity_ids = {str(e.get("id") or e.get("stableId") or "") for e in entities}
        missing, conflicts = [], []
        mapping = [_evaluate_portable_entity(zf, seen, ent, existing, missing, conflicts) for ent in entities]
        relations = manifest.get("relations") or []
        dangling_relations = [
            rel for rel in relations
            if (str(rel.get("from") or rel.get("sourceId") or "") not in ("", *entity_ids))
            or (str(rel.get("to") or rel.get("targetId") or "") not in ("", *entity_ids))
        ]
        action_trail = [dict(a, archiveOnly=True, replayAllowed=False) for a in (manifest.get("actionTrail") or [])]
        return {
            "ok": True, "version": version, "compatMode": "v2_compat" if version == 2 else "v3_native",
            "missingV3Fields": missing_v3_fields, "entities": entities, "relations": relations,
            "danglingRelations": dangling_relations, "folders": manifest.get("folders") or [],
            "pathTree": manifest.get("pathTree") or [], "structuralSets": manifest.get("structuralSets") or [],
            "agentConfig": _strip_sensitive(manifest.get("agentConfig") or {}),
            "conversations": manifest.get("conversations") or [], "actionTrail": action_trail,
            "sidecar": manifest.get("sidecar") or {}, "conflicts": conflicts, "missing": missing,
            "mapping": mapping, "hasOfflineIndex": "index.html" in seen,
            "summary": {
                "total": len(mapping), "create": sum(1 for m in mapping if m["action"] == "create"),
                "idempotent": sum(1 for m in mapping if m["action"] == "idempotent"),
                "conflict": len(conflicts), "missing": len(missing),
                "danglingRelations": len(dangling_relations), "actionTrailArchiveOnly": len(action_trail),
            },
        }


def scoped_export(request):
    """Write a selective legal_delivery ZIP with manifest.json without modifying originals."""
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
            zf.write(src, f"items/{idx + 1}_{src.name}")
            included_count += 1
    return {
        "ok": True, "type": "legal_delivery", "status": manifest.get("status", "completed"),
        "archive": str(archive), "includedFiles": included_count,
    }
