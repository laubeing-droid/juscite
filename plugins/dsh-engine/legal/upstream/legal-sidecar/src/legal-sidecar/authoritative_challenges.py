# Source: Eysn0130/legal-sidecar @ 5990687918e7b017e40da00a2c258267bc41e7f5 (Apache-2.0)
# Original path: src/legal-sidecar/authoritative_challenges.py
# Changes (P13-W171 / A0257): enforce segment_id presence for satisfied result;
# validate closed v1 trace/challenge contract (7 unique challenge types & duty
# mapping), result/reason/gap invariants, optional query snapshot rebuild
# comparison (query_plan/evidence_compilation/candidate/required_capabilities/
# result/reason/gap/receipt), real segment receipt check, and expected_as_of
# temporal check.
from __future__ import annotations

from collections.abc import Callable
from typing import Any

from .evidence_capabilities import required_capabilities_for_duty
from .util import canonical_json, sha256_bytes, stable_id

_TRACE_FIELDS = frozenset({
    "schema_version",
    "trace_id",
    "release_id",
    "query_plan_sha256",
    "evidence_compilation_sha256",
    "challenges",
    "trace_hash",
})
_CHALLENGE_FIELDS = frozenset({
    "challenge_type",
    "duty_id",
    "required",
    "candidate_segment_id",
    "required_capabilities",
    "capabilities",
    "evidence",
    "reason",
    "result",
    "gap",
    "witness_sha256",
})
_CAPABILITY_NAMES = (
    "integrity",
    "source_identity",
    "authority_metadata",
    "temporal",
    "extraction",
    "provenance",
)

CHALLENGE_TYPES = (
    "temporal_challenge",
    "exception_challenge",
    "definition_challenge",
    "scope_challenge",
    "cross_reference_challenge",
    "extraction_challenge",
    "conflict_challenge",
)
_CHALLENGE_DUTIES = {
    "temporal_challenge": "temporal_status_version",
    "exception_challenge": "exceptions_counterevidence",
    "definition_challenge": "elements_definitions",
    "scope_challenge": "primary_rule",
    "cross_reference_challenge": "case_reference",
    "extraction_challenge": "exact_citation",
    "conflict_challenge": "exceptions_counterevidence",
}


def _trace_body(value: dict[str, Any]) -> dict[str, Any]:
    body = dict(value)
    body.pop("trace_hash", None)
    body.pop("trace_id", None)
    return body


def build_challenge_trace(
    *,
    release_id: str,
    search_result: dict[str, Any],
    capability_lookup: Callable[[str, str | None], dict[str, Any]],
    segment_lookup: Callable[[str], dict[str, Any]],
) -> dict[str, Any]:
    plan = search_result["query_plan"]
    temporal_as_of = plan.get("temporal_reference_date")
    obligations = {item["id"]: item for item in plan["obligations"]}
    coverage = {
        item["obligation_id"]: item for item in search_result["obligation_coverage"]
    }
    cards = {
        item["segment_id"]: item
        for item in [
            *search_result["evidence"],
            *search_result["uncertain_evidence"],
        ]
    }
    challenges: list[dict[str, Any]] = []
    for challenge_type in CHALLENGE_TYPES:
        duty_id = _CHALLENGE_DUTIES[challenge_type]
        obligation = obligations.get(duty_id)
        witness = coverage.get(duty_id)
        if obligation is None:
            result = "not_applicable"
            segment_id = None
            capability = None
            evidence = None
            reason = "duty_not_requested"
            gap = None
            required_capabilities: tuple[str, ...] = ()
        else:
            segment_ids = witness["evidence_segment_ids"] if witness else []
            segment_id = segment_ids[0] if segment_ids else None
            required_capabilities = required_capabilities_for_duty(
                duty_id,
                temporal_evaluated=(duty_id == "temporal_status_version"),
            )
            capability = (
                capability_lookup(segment_id, temporal_as_of)["capabilities"]
                if segment_id is not None
                else None
            )
            capability_ids = {
                f"{name}:{capability[name]}"
                for name in (
                    "integrity",
                    "source_identity",
                    "authority_metadata",
                    "temporal",
                    "extraction",
                    "provenance",
                )
            } if capability is not None else set()
            capabilities_satisfied = set(required_capabilities).issubset(capability_ids)
            covered = witness is not None and witness["status"] == "covered"
            result = (
                "satisfied"
                if covered and segment_id is not None and capabilities_satisfied
                else "unresolved"
            )
            if not covered or segment_id is None:
                reason = "duty_evidence_unavailable"
            elif not capabilities_satisfied:
                reason = "capability_predicate_failed"
            else:
                reason = "deterministic_witness_verified"
            gap = None if result == "satisfied" else reason
            if segment_id is None:
                evidence = None
            else:
                segment = segment_lookup(segment_id)
                card = cards.get(segment_id, {})
                evidence = {
                    "release_id": release_id,
                    "segment_id": segment_id,
                    "receipt_id": segment["receipt_id"],
                    "source_sha256": segment["source_sha256"],
                    "segment_sha256": segment["segment_sha256"],
                    "article_label": segment.get("article_label"),
                    "page_start": segment.get("page_start"),
                    "page_end": segment.get("page_end"),
                    "retrieval_channel": card.get("retrieval_channel"),
                }
        challenge_without_hash = {
            "challenge_type": challenge_type,
            "duty_id": duty_id,
            "required": bool(obligation and obligation["required"]),
            "candidate_segment_id": segment_id,
            "required_capabilities": list(required_capabilities),
            "capabilities": capability,
            "evidence": evidence,
            "reason": reason,
            "result": result,
            "gap": gap,
        }
        challenge_without_hash["witness_sha256"] = sha256_bytes(
            canonical_json(challenge_without_hash).encode("utf-8")
        )
        challenges.append(challenge_without_hash)
    value = {
        "schema_version": "legal-sidecar.authoritative-challenge-trace/v1",
        "release_id": release_id,
        "query_plan_sha256": sha256_bytes(canonical_json(plan).encode("utf-8")),
        "evidence_compilation_sha256": sha256_bytes(
            canonical_json(search_result["evidence_compilation"]).encode("utf-8")
        ),
        "challenges": challenges,
    }
    trace_hash = sha256_bytes(canonical_json(value).encode("utf-8"))
    value["trace_id"] = stable_id("lawtrace", release_id, trace_hash)
    value["trace_hash"] = trace_hash
    return value


def _replay_result(trace_id: Any, valid: bool, reason: str) -> dict[str, Any]:
    return {
        "schema_version": "legal-sidecar.authoritative-challenge-replay/v1",
        "trace_id": trace_id,
        "valid": valid,
        "reason": reason,
    }


def _capability_ids(capability: dict[str, Any] | None) -> set[str]:
    if not isinstance(capability, dict):
        return set()
    return {
        f"{name}:{capability[name]}"
        for name in _CAPABILITY_NAMES
        if name in capability
    }


def replay_challenge_trace(
    trace: dict[str, Any],
    *,
    expected_release_id: str,
    capability_lookup: Callable[[str, str | None], dict[str, Any]],
    segment_lookup: Callable[[str], dict[str, Any]] | None = None,
    search_result: dict[str, Any] | None = None,
    expected_as_of: str | None = None,
) -> dict[str, Any]:
    if not isinstance(trace, dict):
        return _replay_result(None, False, "trace_contract_invalid")
    trace_id = trace.get("trace_id")
    if trace.get("schema_version") != "legal-sidecar.authoritative-challenge-trace/v1":
        return _replay_result(trace_id, False, "unsupported_trace_schema")
    if trace.get("release_id") != expected_release_id:
        return _replay_result(trace_id, False, "release_mismatch")
    if set(trace) != _TRACE_FIELDS:
        return _replay_result(trace_id, False, "trace_contract_invalid")
    challenges = trace.get("challenges")
    if not isinstance(challenges, list) or len(challenges) != len(CHALLENGE_TYPES):
        return _replay_result(trace_id, False, "challenge_set_invalid")
    seen_types: set[str] = set()
    for challenge in challenges:
        if not isinstance(challenge, dict) or set(challenge) != _CHALLENGE_FIELDS:
            return _replay_result(trace_id, False, "trace_contract_invalid")
        challenge_type = challenge.get("challenge_type")
        if (
            not isinstance(challenge_type, str)
            or challenge_type not in _CHALLENGE_DUTIES
            or challenge_type in seen_types
        ):
            return _replay_result(trace_id, False, "challenge_set_invalid")
        seen_types.add(challenge_type)
        if challenge.get("duty_id") != _CHALLENGE_DUTIES[challenge_type]:
            return _replay_result(trace_id, False, "challenge_duty_mismatch")
    if seen_types != set(CHALLENGE_TYPES):
        return _replay_result(trace_id, False, "challenge_set_invalid")

    expected_hash = sha256_bytes(canonical_json(_trace_body(trace)).encode("utf-8"))
    expected_id = stable_id("lawtrace", expected_release_id, expected_hash)
    if trace.get("trace_hash") != expected_hash or trace_id != expected_id:
        return _replay_result(trace_id, False, "trace_digest_mismatch")

    for challenge in challenges:
        challenge_body = dict(challenge)
        witness_sha256 = challenge_body.pop("witness_sha256", None)
        if witness_sha256 != sha256_bytes(
            canonical_json(challenge_body).encode("utf-8")
        ):
            return _replay_result(trace_id, False, "trace_digest_mismatch")
        result = challenge.get("result")
        reason = challenge.get("reason")
        gap = challenge.get("gap")
        segment_id = challenge.get("candidate_segment_id")
        evidence = challenge.get("evidence")
        required_caps = challenge.get("required_capabilities")
        capability = challenge.get("capabilities")
        if not isinstance(required_caps, list):
            return _replay_result(trace_id, False, "trace_contract_invalid")
        if result == "not_applicable":
            if (
                segment_id is not None
                or evidence is not None
                or reason != "duty_not_requested"
                or gap is not None
            ):
                return _replay_result(trace_id, False, "challenge_witness_mismatch")
        elif result == "satisfied":
            if segment_id is None or evidence is None:
                return _replay_result(trace_id, False, "invalid_satisfied_without_segment")
            if reason != "deterministic_witness_verified" or gap is not None:
                return _replay_result(trace_id, False, "challenge_witness_mismatch")
            if not set(required_caps).issubset(_capability_ids(capability)):
                return _replay_result(trace_id, False, "capability_predicate_failed")
        elif result == "unresolved":
            if reason not in {"duty_evidence_unavailable", "capability_predicate_failed"} or gap != reason:
                return _replay_result(trace_id, False, "challenge_witness_mismatch")
        else:
            return _replay_result(trace_id, False, "trace_contract_invalid")

    plan_as_of: str | None = None
    expected_by_type: dict[str, dict[str, Any]] | None = None
    if search_result is not None:
        if not isinstance(search_result, dict) or "query_plan" not in search_result or "evidence_compilation" not in search_result:
            return _replay_result(trace_id, False, "query_plan_mismatch")
        plan = search_result["query_plan"]
        plan_sha = sha256_bytes(canonical_json(plan).encode("utf-8"))
        if trace.get("query_plan_sha256") != plan_sha:
            return _replay_result(trace_id, False, "query_plan_mismatch")
        compilation_sha = sha256_bytes(
            canonical_json(search_result["evidence_compilation"]).encode("utf-8")
        )
        if trace.get("evidence_compilation_sha256") != compilation_sha:
            return _replay_result(trace_id, False, "evidence_compilation_mismatch")
        plan_as_of = plan.get("temporal_reference_date")
        if segment_lookup is not None:
            rebuilt = build_challenge_trace(
                release_id=expected_release_id,
                search_result=search_result,
                capability_lookup=capability_lookup,
                segment_lookup=segment_lookup,
            )
            expected_by_type = {
                item["challenge_type"]: item for item in rebuilt["challenges"]
            }

    for challenge in challenges:
        segment_id = challenge.get("candidate_segment_id")
        capability = challenge.get("capabilities")
        evidence = challenge.get("evidence")
        if segment_id is None:
            if expected_by_type is not None:
                expected = expected_by_type[challenge["challenge_type"]]
                if (
                    expected["candidate_segment_id"] != segment_id
                    or expected["required_capabilities"] != challenge["required_capabilities"]
                    or expected["result"] != challenge["result"]
                    or expected["reason"] != challenge["reason"]
                    or expected["gap"] != challenge["gap"]
                    or expected["evidence"] != evidence
                ):
                    return _replay_result(trace_id, False, "challenge_witness_mismatch")
            continue

        if not isinstance(evidence, dict):
            return _replay_result(trace_id, False, "receipt_mismatch")
        if evidence.get("release_id") != expected_release_id:
            return _replay_result(trace_id, False, "release_mismatch")
        if segment_lookup is not None:
            try:
                live_segment = segment_lookup(segment_id)
            except KeyError:
                return _replay_result(trace_id, False, "unknown_segment")
            if (
                evidence.get("segment_id") != segment_id
                or evidence.get("receipt_id") != live_segment.get("receipt_id")
                or evidence.get("source_sha256") != live_segment.get("source_sha256")
                or evidence.get("segment_sha256") != live_segment.get("segment_sha256")
            ):
                return _replay_result(trace_id, False, "receipt_mismatch")

        as_of_explicit = expected_as_of is not None or plan_as_of is not None
        as_of = (
            expected_as_of
            if expected_as_of is not None
            else (
                plan_as_of
                if plan_as_of is not None
                else (capability.get("temporal_as_of") if isinstance(capability, dict) else None)
            )
        )
        current = capability_lookup(segment_id, as_of)["capabilities"]
        if current != capability:
            if (
                as_of_explicit
                and isinstance(capability, dict)
                and capability.get("temporal") == "verified_at"
                and current.get("temporal") != "verified_at"
            ):
                return _replay_result(trace_id, False, "temporal_witness_expired")
            return _replay_result(trace_id, False, "capability_witness_changed")

        if expected_by_type is not None:
            expected = expected_by_type[challenge["challenge_type"]]
            if (
                expected["evidence"] != evidence
            ):
                return _replay_result(trace_id, False, "receipt_mismatch")
            if (
                expected["candidate_segment_id"] != segment_id
                or expected["required_capabilities"] != challenge["required_capabilities"]
                or expected["result"] != challenge["result"]
                or expected["reason"] != challenge["reason"]
                or expected["gap"] != challenge["gap"]
            ):
                return _replay_result(trace_id, False, "challenge_witness_mismatch")

    return _replay_result(trace_id, True, "verified")
