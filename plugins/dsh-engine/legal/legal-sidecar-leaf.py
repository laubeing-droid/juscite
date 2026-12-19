"""Dispatch the fixed legal-sidecar legal leaves without loading its agent CLI."""

import argparse
import json
import os
import sys
from pathlib import Path
from types import ModuleType

# Bind only the bundled package path. The upstream public __init__ also imports
# generic knowledge-vault services which are unnecessary for the legal leaves.
source = Path(os.environ["JUSCITE_legal-sidecar_SOURCE"]) / "legal-sidecar"
wheel = source.parents[1] / "wheel" / "defusedxml-0.7.1-py2.py3-none-any.whl"
sys.path.insert(0, str(wheel))
package = ModuleType("legal-sidecar")
package.__path__ = [str(source)]
sys.modules["legal-sidecar"] = package

parser = argparse.ArgumentParser()
commands = parser.add_subparsers(dest="operation", required=True)
build = commands.add_parser("build")
build.add_argument("--source-root", required=True, type=Path)
build.add_argument("--manifest", required=True, type=Path)
build.add_argument("--output-root", required=True, type=Path)
build.add_argument("--review-overlay", type=Path)
build.add_argument("--pdf-fallback", choices=["off"], default="off")
activate = commands.add_parser("activate")
activate.add_argument("--output-root", required=True, type=Path)
activate.add_argument("--release-id", required=True)
search = commands.add_parser("search")
search.add_argument("--query", required=True)
search.add_argument("--as-of", required=True)
search.add_argument("--limit", choices=[5], default=5, type=int)
search.add_argument("--db", required=True, type=Path)
for operation in ("research", "get-segment", "verify-segment", "verify-release", "query-plan", "evidence-graph"):
    command = commands.add_parser(operation)
    command.add_argument("--db", required=True, type=Path)
args = parser.parse_args()

if args.operation == "build":
    from legal-sidecar.ingest import build_release

    release_dir, report = build_release(
        source_root=args.source_root,
        manifest_path=args.manifest,
        output_root=args.output_root,
        review_overlay_path=args.review_overlay,
        pdf_fallback=args.pdf_fallback,
        activate=False,
    )
    print(json.dumps({"release_dir": str(release_dir), "report": report.to_dict()}, ensure_ascii=False))
elif args.operation == "activate":
    from legal-sidecar.store import activate_release

    activate_release(args.output_root, args.release_id)
    print(json.dumps({"releaseId": args.release_id}))
elif args.operation == "search":
    from legal-sidecar.models import SearchRequest
    from legal-sidecar.search import legal-sidecar, response_json

    with legal-sidecar(args.db, expected_scope="official") as law:
        print(response_json(law.search(SearchRequest(query=args.query, as_of=args.as_of, limit=args.limit))))

elif args.operation == "evidence-graph":
    from legal-sidecar.evidence_graph import release_evidence_graph

    print(json.dumps(release_evidence_graph(args.db), ensure_ascii=False))

else:
    from legal-sidecar.models import SearchRequest
    from legal-sidecar.query_plan import compile_query_plan
    from legal-sidecar.search import legal-sidecar, response_json

    request = json.load(sys.stdin)
    with legal-sidecar(args.db, expected_scope="official") as law:
        if args.operation == "research":
            result = law.search(SearchRequest(**request))
        elif args.operation == "get-segment":
            try:
                result = law.get(**request)
            except KeyError:
                result = {"error": "legal-sidecar_unknown_segment"}
        elif args.operation == "verify-segment":
            result = law.verify(**request)
        elif args.operation == "verify-release":
            info = law.release_info()
            result = {"valid": True, "scope": "asset_integrity", "release_id": law.release_id,
                      "release": info["release"]}
        else:
            query = SearchRequest(**request).normalized()
            result = compile_query_plan(query.query, query.purpose, law._route(query), query.as_of,
                                        document_title_only=law._is_document_title_query(query.query))
        print(response_json(result))
