"""Read an independently built Windows baseline. Never generate one from app-dir."""
import argparse
import gzip
import hashlib
import json
import os
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from delivery_audit import ROOT, POOL, audit, inventory
from windows_payload import digest, validate

REPO = Path(__file__).resolve().parents[1]
PIN = REPO / "tools/windows-baseline.json"
HISTORY = REPO / "tools/integrity-hashes.txt"
FROZEN_SHA256 = "16de1967a78fac3290bf14b01369264ae5caa0c57f95ac11f513f33dac3c649f"
INPUTS = (".gitattributes", ".github/actions/win-setup", ".github/scripts/bootstrap-package.ps1",
          "packaging", "plugins", "runtime", "shell-source", "vendor", "tools/env.ps1", "tools/stack-lock.json")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=REPO)


def check_inputs(pin):
    ref = pin["reference"]
    source = git("show", "HEAD:tools/stack-lock.json")
    lock = json.loads(source)
    if (json.loads((REPO / "tools/stack-lock.json").read_bytes()) != lock
            or ref["stack"] != hashlib.sha256(source).hexdigest()):
        raise ValueError("Windows baseline stack lock mismatch")
    version = lock["product"]["deliveredPackage"]
    if ref["version"] != version or any(json.loads((REPO / p / "package.json").read_bytes())["version"] != version
                                        for p in ("runtime", "shell-source", "packaging/repack")):
        raise ValueError("Windows baseline version mismatch")
    if ref["platform"] != "win32-x64" or lock["nodeRuntime"]["platform"] != "win-x64":
        raise ValueError("Windows baseline platform mismatch")
    # Git objects cover dependency locks and LFS pointers even on a depth-one checkout.
    rows = git("ls-tree", "HEAD", "--", *INPUTS).decode().splitlines()
    actual = {path: fields.split()[2] for fields, path in (row.split("\t", 1) for row in rows)}
    if set(actual) != set(INPUTS) or actual != pin["inputs"]:
        raise ValueError("Unreviewed Windows build inputs: " +
                         ", ".join(k for k in INPUTS if actual.get(k) != pin["inputs"].get(k)))


def manifest(output):
    pin = json.loads(PIN.read_bytes())
    check_inputs(pin)
    ref = pin["reference"]
    if not re.fullmatch("[1-9][0-9]*", ref["run"]) or not re.fullmatch("[1-9][0-9]*", ref["attempt"]):
        raise ValueError("Invalid Windows build identity")
    archive = REPO / "docs/handover/20261230/windows" / ref["run"]
    if (ref["job"] != "reference" or ref["run"] == os.getenv("GITHUB_RUN_ID")
            or json.loads((archive / "reference.json").read_bytes()) != ref
            or not re.fullmatch("[0-9a-f]{40}", ref["sha"])):
        raise ValueError("Independent archived build receipts do not agree with the pin")
    data = gzip.decompress((archive / "payload.txt.gz").read_bytes())
    if hashlib.sha256(data).hexdigest() != ref["inventory"]:
        raise ValueError("Archived Windows baseline digest mismatch")
    with TemporaryDirectory() as folder:
        parsed = Path(folder) / "pending.txt"
        parsed.write_bytes(data)
        if len(inventory(parsed)) != ref["count"]:
            raise ValueError("Archived Windows baseline count mismatch")
    with output.open("xb") as stream:
        stream.write(data)
    print("Pinned Windows baseline", json.dumps(ref))


def review(candidate, dest):
    """Keep the complete current delta and the frozen verifier's original scope separate."""
    dest.mkdir(parents=True, exist_ok=False)
    actual = validate(candidate, "package")
    with TemporaryDirectory() as temp:
        expected = Path(temp) / "pinned.txt"
        manifest(expected)
        counts = audit(expected, candidate / "payload.txt", dest / "current.tsv")
        print("Current baseline", json.dumps(counts))
        # Read the Git object to avoid checkout newline conversion on Windows.
        frozen = Path(temp) / "frozen.txt"
        frozen.write_bytes(git("show", "HEAD:tools/integrity-hashes.txt"))
        original = inventory(frozen)
        if digest(frozen) != FROZEN_SHA256 or original != inventory(HISTORY):
            raise ValueError("Frozen historical manifest changed")
        trees = (ROOT + "dist/", POOL, ROOT + "dsh-shims/")
        fixed = {p for p in original if not p.startswith(trees)}
        if len(fixed) != 6:
            raise ValueError("Unexpected historical scope")
        subset = Path(temp) / "observed.txt"
        with subset.open("x", encoding="utf-8", newline="\n") as out:
            for path, sha in actual.items():
                if path in fixed or path.startswith(trees):
                    print(sha, path, sep="  ", file=out)
        history = audit(frozen, subset, dest / "frozen.tsv")
        print("Historical 6f7aed19 vs current", json.dumps(history))
        (dest / "counts.json").write_text(json.dumps({"current": counts, "historical": history}, indent=2))
        if any(counts[k] for k in ("missing", "mismatched", "unexpected")):
            raise ValueError("Candidate differs from pinned Windows build")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    cmd = parser.add_subparsers(required=True)
    for fn, args in [(manifest, ["output"]), (review, ["candidate", "dest"])]:
        sub = cmd.add_parser(fn.__name__)
        sub.set_defaults(fn=fn)
        for arg in args:
            sub.add_argument(arg, type=Path)
    options = vars(parser.parse_args())
    options.pop("fn")(**options)
