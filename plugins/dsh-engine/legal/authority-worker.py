import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "upstream"))
from oc_enrichment import constants as C
from oc_enrichment.grammars import GenericCitationExtractor
from oc_enrichment.extractor import ReferenceExtractor
from oc_enrichment.authorities import candidate_keys


def extract(request):
    text = request["text"]
    registry = request.get("registry", [])
    for row in registry:
        C.PREFIX_CLASSIFICATION[row["prefix"]] = row.get("jurisdiction"), row.get("kind")
        for alias in row.get("aliases", []):
            C.AUTHORITY_PREFIX[alias.lower()] = row["prefix"]
    candidates = []
    ranges = {}
    offsets = [0]
    for c in text:
        offsets.append(offsets[-1] + 1 + (ord(c) > 65535))

    def add(a, b, kind, key, jurisdiction, tier, version=None):
        if not key:
            return
        found = ranges.setdefault((kind, key), [])
        if found and found[-1][0] < b and a < found[-1][1]:
            return
        if found and a < found[-1][0] and any(x < b and a < y for x, y in found):
            return
        found.append((a, b))
        candidates.append(dict(originalId=request.get("originalId"), revision=request.get("revision"),
                               raw_text=text[a:b], start=offsets[a], end=offsets[b], type=kind,
                               key=key, jurisdiction=jurisdiction, detection_tier=tier,
                               version=version, verified=False, status="UNKNOWN"))

    for match in re.finditer(r"《([^《》\n]{1,100})》\s*第([〇零一二三四五六七八九十百千万两0-9０-９]+)条(?:之[一二三四五六七八九十0-9]+)?", text):
        aliases = [r for r in registry if match[1] in [r.get("title"), *r.get("aliases", [])]]
        for row in aliases or [dict(prefix="cn:"+match[1])]:
            add(*match.span(), "LAW", row["prefix"]+":"+match[0].split("》")[1].strip(),
                "cn", "registry" if aliases else "grammar", row.get("version"))
    for match in re.finditer(r"[（(]\d{4}[）)][\u4e00-\u9fff0-9]{1,15}\d+号", text):
        add(*match.span(), "CASE", "cn-case:"+match[0], "cn", "grammar")
    passes = [GenericCitationExtractor(abbreviations=request.get("abbreviations"))]
    if C.AUTHORITY_PREFIX:
        passes.insert(0, ReferenceExtractor(C.AUTHORITY_PREFIX))
    for parser in passes:
        for hit in parser.extract(text, reference_types={"LAW", "SECTION"}):
            if hit.reference_type == "SECTION" and re.search(r"Agreement\s*$", text[:hit.start], re.I):
                continue
            key = hit.canonical_key or "heading:"+hit.normalized_data["heading"]
            jurisdiction = hit.jurisdiction or C.PREFIX_CLASSIFICATION.get(key.split(":")[0], (None,))[0]
            add(hit.start, hit.end, hit.reference_type, key, jurisdiction,
                hit.detection_tier)
    return dict(items=sorted(candidates, key=lambda x: x["start"]))


request = json.load(sys.stdin)
if request["mode"] == "extract":
    result = extract(request)
elif request["mode"] == "equivalence":
    result = dict(lookupCandidates=candidate_keys(request["key"]))
elif request["mode"] == "frontier":
    result = dict(wanted=list(dict.fromkeys(request["keys"])))
else:
    raise ValueError("unknown mode")
print(json.dumps(dict(ok=True, **result), ensure_ascii=False))
