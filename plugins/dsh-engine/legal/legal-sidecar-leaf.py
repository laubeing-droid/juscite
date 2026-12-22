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
build.add_argument("--allow-needs-ocr", action="store_true")
activate = commands.add_parser("activate")
activate.add_argument("--output-root", required=True, type=Path)
activate.add_argument("--release-id", required=True)
verify_sig = commands.add_parser("verify-signature")
verify_sig.add_argument("--catalog", required=True, type=Path)
verify_sig.add_argument("--signature", type=Path)
verify_sig.add_argument("--trust-store", type=Path)
search = commands.add_parser("search")
search.add_argument("--query", required=True)
search.add_argument("--as-of", required=True)
search.add_argument("--limit", choices=[5], default=5, type=int)
search.add_argument("--db", required=True, type=Path)
for operation in (
    "research",
    "get-segment",
    "verify-segment",
    "verify-release",
    "query-plan",
    "evidence-graph",
    "capabilities",
    "challenge-build",
    "challenge-replay",
):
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
        allow_needs_ocr=args.allow_needs_ocr,
        activate=False,
    )
    print(json.dumps({"release_dir": str(release_dir), "report": report.to_dict()}, ensure_ascii=False))
elif args.operation == "activate":
    from legal-sidecar.store import activate_release

    activate_release(args.output_root, args.release_id)
    print(json.dumps({"releaseId": args.release_id}))
elif args.operation == "verify-signature":
    from legal-sidecar.catalog_signing import CATALOG_SIGNATURE_SUFFIX, verify_catalog_signature

    catalog_path = args.catalog.expanduser().absolute()
    if catalog_path.is_symlink() or not catalog_path.is_file():
        raise FileNotFoundError(f"catalog file is missing or unsafe: {catalog_path}")
    signature_path = (
        args.signature.expanduser().absolute()
        if args.signature is not None
        else Path(f"{catalog_path}{CATALOG_SIGNATURE_SUFFIX}")
    )
    if signature_path.is_symlink() or not signature_path.is_file():
        raise FileNotFoundError(f"signature file is missing or unsafe: {signature_path}")
    result = verify_catalog_signature(
        catalog_path.read_bytes(),
        signature_path.read_bytes(),
        trust_store_path=args.trust_store,
    )
    print(
        json.dumps(
            {
                **result,
                "authority_notice": "签名核验仅证明发布者身份与目录字节未被篡改，不提升法效、抽取质量或审查状态；法律准确性 UNKNOWN。",
            },
            ensure_ascii=False,
        )
    )
elif args.operation == "search":
    from legal-sidecar.models import SearchRequest
    from legal-sidecar.search import legal-sidecar, response_json

    with legal-sidecar(args.db, expected_scope="official") as law:
        print(response_json(law.search(SearchRequest(query=args.query, as_of=args.as_of, limit=args.limit))))

elif args.operation == "evidence-graph":
    from legal-sidecar.evidence_graph import release_evidence_graph

    print(json.dumps(release_evidence_graph(args.db), ensure_ascii=False))

else:
    from legal-sidecar.authoritative_challenges import build_challenge_trace
    from legal-sidecar.evidence_capabilities import required_capabilities_for_duty
    from legal-sidecar.models import SearchRequest
    from legal-sidecar.query_plan import compile_query_plan
    from legal-sidecar.search import legal-sidecar, response_json

    request = json.load(sys.stdin)
    scope = None if args.operation == "capabilities" else "official"
    with legal-sidecar(args.db, expected_scope=scope) as law:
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
        elif args.operation == "capabilities":
            segment_id = request["segment_id"]
            as_of = request.get("as_of")
            duties = request.get("duties") or []
            if not isinstance(duties, list):
                raise ValueError("duties must be a list")
            raw = law.evidence_capabilities(segment_id, as_of=as_of)
            row = law.connection.execute(
                "SELECT extraction_review_required FROM segments WHERE segment_id = ?",
                (segment_id,),
            ).fetchone()
            review_required = bool(row["extraction_review_required"]) if row is not None else False
            cap = raw["capabilities"]
            cap_ids = {
                f"{name}:{cap[name]}"
                for name in ("integrity", "source_identity", "authority_metadata", "temporal", "extraction", "provenance")
            }
            duty_reports = []
            for duty_id in duties:
                if not isinstance(duty_id, str) or not duty_id.strip():
                    raise ValueError("duty_id must be a non-empty string")
                required = list(
                    required_capabilities_for_duty(
                        duty_id,
                        temporal_evaluated=(duty_id == "temporal_status_version"),
                    )
                )
                missing = [item for item in required if item not in cap_ids]
                duty_reports.append(
                    {
                        "duty_id": duty_id,
                        "required_capabilities": required,
                        "satisfied": not missing,
                        "missing_capabilities": missing,
                    }
                )
            temporal_val = cap["temporal"]
            temporal_status = "unverified" if temporal_val == "unknown" else temporal_val
            result = {
                **raw,
                "collection_scope": law.collection_scope,
                "verified_release": True,
                "reviewed_on": law.temporal_reviewed_on,
                "extraction_review_required": review_required,
                "extraction_status": "review_required" if review_required else "ok",
                "temporal_status": temporal_status,
                "duties": duty_reports,
                "legal_accuracy": "UNKNOWN",
                "authority_notice": "六面能力仅表达已验证 release 的确定性字节/元数据/审查记录谓词；integrity_verified/covered 不代表法律准确性或政府权威。",
            }
        elif args.operation == "challenge-build":
            search_req = SearchRequest(**request)
            search_result = law.search(search_req).to_dict()
            trace = build_challenge_trace(
                release_id=law.release_id,
                search_result=search_result,
                capability_lookup=lambda seg_id, as_of: law.evidence_capabilities(seg_id, as_of=as_of),
                segment_lookup=lambda seg_id: law.get(seg_id, max_chars=500),
            )
            result = {
                "trace": trace,
                "query_snapshot": search_result,
                "legal_judgment": "UNKNOWN",
                "authority_notice": "挑战追踪仅记录确定性取证谓词与缺口，法律判断为 UNKNOWN。",
            }
        elif args.operation == "challenge-replay":
            trace = request.get("trace")
            if not isinstance(trace, dict):
                raise ValueError("trace must be a JSON object")
            query_snapshot = request.get("query_snapshot")
            expected_as_of = request.get("expected_as_of")
            result = law.replay_challenge_trace(
                trace,
                search_result=query_snapshot,
                expected_as_of=expected_as_of,
            )
        else:
            query = SearchRequest(**request).normalized()
            result = compile_query_plan(query.query, query.purpose, law._route(query), query.as_of,
                                        document_title_only=law._is_document_title_query(query.query))
        print(response_json(result))
