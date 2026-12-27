"""Plugin-owned deterministic OOXML comments and contract comparison CLI entrypoint."""
import json
from pathlib import Path
import sys

# Ensure sibling py_workers package is importable even under `python -I`.
_DOCS_DIR = str(Path(__file__).resolve().parent)
if _DOCS_DIR not in sys.path:
    sys.path.insert(0, _DOCS_DIR)

from py_workers.review_meta import meta_selfcheck, metadata_command  # noqa: E402
from py_workers.review_ooxml import inspect_comments, read_package, write_comments, write_package  # noqa: E402
from py_workers.review_text import (  # noqa: E402
    compare,
    docling_import,
    opinion_command,
    sat_segment,
    segment_sat_cli,
    segment_sat_command,
)


def main(request):
    operation = request.get("operation")
    if operation == "segment-sat":
        return segment_sat_command(request)
    if operation == "docling-import":
        return docling_import(request)
    if operation == "sat-segment":
        return sat_segment(request)
    if operation == "compare":
        return compare(request)
    if operation == "opinion":
        return opinion_command(request)
    if operation in ("stamp", "snapshot", "negotiation", "ledger"):
        return metadata_command(operation, request)
    source, parts = read_package(request.get("path"))
    if operation in ("read", "verify"):
        return {"ok": True, **inspect_comments(parts)}
    if operation != "write":
        raise ValueError("operation 只允许 write/read/verify/compare/opinion")
    result = write_comments(parts, request)
    path = write_package(parts, source, request.get("output_path"))
    return {"ok": True, "path": path, "date_policy": "caller" if "date" in request else "fixed_metadata", **result}


def _run_cli(argv):
    if "--selfcheck" in argv:
        try:
            meta_selfcheck()
            return 0
        except SystemExit as exc:
            return exc.code if isinstance(exc.code, int) else 1
        except Exception as error:
            print(json.dumps({"ok": False, "error": str(error), "status": 503}, ensure_ascii=False))
            return 1
    if "--segment-sat" in argv:
        try:
            return segment_sat_cli(argv)
        except SystemExit as exc:
            return exc.code if isinstance(exc.code, int) else 1
        except Exception as error:
            print(json.dumps({"ok": False, "code": "sat_unavailable", "error": str(error), "status": 503}, ensure_ascii=False))
            return 1
    try:
        request = json.loads(Path(argv[0]).read_text(encoding="utf-8"))
        result, code = main(request), 0
    except Exception as error:
        result, code = {"ok": False, "error": str(error), "status": 404 if isinstance(error, FileNotFoundError) else 400}, 1
    Path(argv[1]).write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return code


if __name__ == "__main__":
    raise SystemExit(_run_cli(sys.argv[1:]))
