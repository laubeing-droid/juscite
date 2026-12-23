"""Validate an already attributed structured tool call. No material text is parsed."""
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(sys.executable).resolve().parents[1] / "handoff" / "py311-site"))
sys.path.insert(0, str(Path(__file__).resolve().parent / "upstream" / "workflow-gates"))
import orchestrate as gates


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("duplicate field")
    return obj


def reject(code):
    return {"ok": False, "code": code, "reason": code}


def prepare(request):
    if not isinstance(request, dict) or set(request) != {"target", "intent", "params", "source_event_id"}:
        return reject("handoff_fields_invalid")
    source = request["source_event_id"]
    if not isinstance(source, str) or not re.fullmatch(r"[A-Za-z0-9._|:#-]{1,256}", source):
        return reject("handoff_no_real_event")
    target, intent, params = request["target"], request["intent"], request["params"]
    if not isinstance(target, str) or target not in gates.ALLOWED_TARGETS:
        return reject("handoff_target_not_allowlisted")
    if not isinstance(intent, str) or intent not in gates.HANDOFF_INTENTS:
        return reject("handoff_unknown_intent")
    fields = gates.HANDOFF_INTENTS[intent]["properties"]
    if not isinstance(params, dict) or "note" in params or set(params) - fields.keys():
        return reject("handoff_params_schema")
    if any(not isinstance(v, str) or not re.fullmatch(fields[k]["pattern"], v)
           or ".." in v.split("/") for k, v in params.items()):
        return reject("handoff_bad_slug")
    if not gates._validate_params(intent, params):
        return reject("handoff_params_schema")

    # Only serialize a newly constructed envelope. Never forward source output.
    payload = {"type": "handoff_request", "target_agent": target,
               "payload": {"intent": intent, "params": params}}
    audit = []
    gates.audit_log = audit.append
    result = gates.extract_handoff(json.dumps(payload), "juscite")
    if not result or len(audit) != 1 or audit[0]["result"] != "approve":
        return reject("handoff_invalid_request")
    reference = gates.frame_handoff("juscite", json.dumps({"source_event_id": source}))
    # The host audits each attempt. Its wall time must not change a replayed frame.
    when = os.environ.get("JUSCITE_HANDOFF_TIME", "")
    stamp = f' timestamp="{when}"' if re.fullmatch(r"[0-9:T.Z-]{20,24}", when) else ""
    reference = re.sub(r' timestamp="[^"]+"', stamp, reference, count=1)
    return {"ok": True, "frame": {**request, "steering_input": result["steering_input"],
                                  "reference": reference}}


def main():
    try:
        request = json.load(sys.stdin, object_pairs_hook=unique)
        result = prepare(request)
    except (ValueError, RecursionError):
        request = {}
        result = reject("handoff_invalid_json")
    info = request if isinstance(request, dict) else {}
    intent, target, source = (info.get(key) for key in ("intent", "target", "source_event_id"))
    # stdio only. The host is the sole durable writer, after cancellation checks.
    print(json.dumps({
        "intent": intent if isinstance(intent, str) and intent in gates.HANDOFF_INTENTS else None,
        "target": target if isinstance(target, str) and target in gates.ALLOWED_TARGETS else None,
        "source_event_id": source if isinstance(source, str) and re.fullmatch(r"[A-Za-z0-9._|:#-]{1,256}", source) else None,
        "code": result.get("code", "accepted"),
    }), file=sys.stderr)
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
