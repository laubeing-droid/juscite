"""Compare independent verify.ps1 inventories without changing either input."""
import argparse
import hashlib
import json
import re
from collections import defaultdict
from pathlib import Path

ROOT = "resources/app.asar.unpacked/juscite/"
POOL = ROOT + "plugins/dsh-engine/"
MERGES = {
    "memory": ("knowledge", "a1de14a5"), "viz": ("cases/viz", "f5b5bd8b"),
    "calc": ("legal/calc", "e4edd7a5"), "patent": ("legal/patent", "2627661c"),
    "data-provider": ("workspace/data-provider", "7e96817f"),
}


# Ownership after the 14-to-9 domain merge. Destination is a code or route
# owner. Only the digest columns establish byte equality.
OWNERS = {
    "calc/client/calc-client.js": "legal/client/index.js",
    "patent/client/patent-client.js": "legal/client/patent-page.js",
    "memory/client/index.js": "knowledge/client/knowledge-client.js",
    "memory/client/memory-client.tsx": "knowledge/client/memory-client.tsx",
    "docs/reports.js": "docs/core/routes-reports-exports.js",
    "workspace/browser/browser-tools.js": "workspace/browser.js",
    "workspace/browser/policy.mjs": "workspace/browser.js",
}
RETIRED = {
    "memory/notes.js": "a1de14a5 unused local notes object",
    "skills/build-presets.mjs": "4ec9a94e build helper, presets.js retained",
    "workspace/voice/models/zh_CN-huayan-medium.onnx": "de97f38e optional external model",
    "dist/contract/redaction-vocabulary.js": "7658744e unimported constants",
}


def inventory(file):
    result, seen = {}, set()
    for line in Path(file).read_text(encoding="utf-8-sig").splitlines():
        if not line:
            continue
        digest, _, name = line.partition("  ")
        if (not re.fullmatch("[a-f0-9]{64}", digest) or re.search(r"[\x00-\x1f:\\]", name)
                or any(not part or part.endswith((".", " ")) for part in name.split("/"))):
            raise ValueError("Invalid manifest entry")
        if name.lower() in seen:
            raise ValueError("Duplicate path: " + name)
        seen.add(name.lower())
        result[name] = digest
    if not result:
        raise ValueError("Empty manifest")
    return result


def evidence(name, old, new):
    rel = name.removeprefix(POOL)
    owner, _, tail = rel.partition("/")
    if not new:
        relative = rel.removeprefix(ROOT)
        if relative in RETIRED:
            return RETIRED[relative], ""
        if relative == "dist/knowledge/knowledge-structured-chunker.js":
            return "parseHeadingMarker moved 7658744e", ROOT + "dist/attachments/document-map.js"
        if rel in OWNERS:
            commit = MERGES[owner][1] if owner in MERGES else {"docs": "6f9b196b", "workspace": "e64c6a15"}[owner]
            return "new owner " + commit, POOL + OWNERS[rel]
        if rel.startswith("calc/client/"):
            return "merged calc UI e4edd7a5", POOL + "legal/client/calc/" + tail.removeprefix("client/")
        if owner in ("calc", "patent", "data-provider") and tail.endswith(".md"):
            return "standalone documentation retired " + MERGES[owner][1], ""
    if owner in MERGES:
        target, commit = MERGES[owner]
        if owner == "memory" and not tail.startswith("upstream/"):
            target += "/memory"
        if tail in ("package.json", "cordis.patch.yml"):
            # Registration belongs to the surviving domain.
            target = target.partition("/")[0]
        return "merged domain " + commit, POOL + target + "/" + tail
    if not new and re.match("docs/client/vendor/(office-pdf|docxodus|onlyoffice)/", rel):
        return "renderer move 06031882", ("resources/app.asar.unpacked/out/renderer/dsh/docs/"
                                          + rel.removeprefix("docs/client/vendor/"))
    if name.startswith(ROOT + "dist/"):
        return "runtime build", "runtime/" + name.removeprefix(ROOT)
    if name == ROOT + "boot/serve-entry.js":
        return "esbuild", "packaging/scripts/bundle-runtime-cli.mjs"
    if name == "resources/app.asar":
        return "ASAR", "packaging/scripts/b9x-repack.mjs"
    if rel.startswith(("knowledge/upstream/MemOS/node_modules/", "knowledge/upstream/MemOS/dist/")):
        return "MemOS build/lock", "plugins/dsh-engine/knowledge/upstream/MemOS/package-lock.json"
    source = ""
    for prefix, directory in [(POOL+"node_modules/", "runtime/dsh-shims/"),
                              (POOL, "plugins/dsh-engine/"), (ROOT+"dsh-shims/", "runtime/dsh-shims/")]:
        if name.startswith(prefix):
            source = directory + name.removeprefix(prefix)
            break
    if not new:
        return "removed path, inspect history", source
    if source and Path(source).is_file():
        data = Path(source).read_bytes()
        if hashlib.sha256(data).hexdigest() == new:
            if old and b"\0" not in data:
                crlf = data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
                if hashlib.sha256(crlf).hexdigest() == old:
                    return "CRLF to LF verified", source
            return "matches source", source
    return "inspect generated or changed bytes", source


def changes(expected, actual):
    def by_digest(left, right):
        index = defaultdict(list)
        for name in sorted(left.keys() - right.keys()):
            index[left[name]].append(name)
        return index
    removed, added = by_digest(expected, actual), by_digest(actual, expected)
    for name in sorted(expected.keys() | actual.keys()):
        old, new = expected.get(name, ""), actual.get(name, "")
        if old == new:
            continue
        status = "missing" if not new else "unexpected" if not old else "mismatched"
        peers = added[old] if not new else removed[new] if not old else []
        yield status, name, old, new, json.dumps(peers, ensure_ascii=False), *evidence(name, old, new)


def audit(baseline, observed, output):
    expected, actual = inventory(baseline), inventory(observed)
    counts = dict(baseline=len(expected), actual=len(actual), hashed=len(expected.keys() & actual.keys()),
                  missing=0, mismatched=0, unexpected=0)
    with open(output, "x", encoding="utf-8", newline="\n") as report:
        print("status\tpath\texpected_sha256\tactual_sha256\tsame_digest_other_paths_json\t"
              "evidence\tsource_or_proposed_destination", file=report)
        for row in changes(expected, actual):
            counts[row[0]] += 1
            print(*row, sep="\t", file=report)
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ("baseline", "observed", "output"):
        parser.add_argument(field)
    result = audit(**vars(parser.parse_args()))
    print(json.dumps(result))
    raise SystemExit(int(any(result[k] for k in ("missing", "mismatched", "unexpected"))))
