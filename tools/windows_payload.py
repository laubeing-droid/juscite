"""Independent Windows build receipts. Never overwrite the release manifest."""
import argparse
import hashlib
import json
import os
import subprocess
import zipfile
from pathlib import Path

from delivery_audit import ROOT, POOL, audit, inventory


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def snapshot(root, output):
    """Hash the entire payload, including assets outside the legacy verifier."""
    def abort(error):
        raise error

    with output.open("x", encoding="utf-8", newline="\n") as out:
        for base, dirs, files in os.walk(root, onerror=abort):
            dirs.sort()
            for name in dirs + sorted(files):
                path = Path(base) / name
                if path.is_symlink() or getattr(path, "is_junction", lambda: False)():
                    raise ValueError("Unexpected link: " + str(path))
                if path.is_file():
                    print(digest(path), path.relative_to(root).as_posix(), sep="  ", file=out)
    return inventory(output)


def binding():
    lock = Path("tools/stack-lock.json")
    spec = json.loads(lock.read_text(encoding="utf-8"))
    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    source = subprocess.check_output(["git", "show", "HEAD:tools/stack-lock.json"])
    if json.loads(source) != spec:
        raise ValueError("Working stack differs from checkout")
    if sha != os.environ["GITHUB_SHA"]:
        raise ValueError("Source revision mismatch")
    return dict(sha=sha, run=os.environ["GITHUB_RUN_ID"], attempt=os.environ["GITHUB_RUN_ATTEMPT"],
                version=spec["product"]["deliveredPackage"], platform="win32-x64", stack=hashlib.sha256(source).hexdigest())


def capture(root, dest):
    meta = binding()
    dest.mkdir(parents=True, exist_ok=False)
    files = snapshot(root, dest / "payload.txt")
    required = ["Juscite.exe", "resources/app.asar", "resources/node-runtime/node.exe",
                ROOT + "boot/serve-entry.js", ROOT + "dist/cli/serve-entry.js", POOL + "plugins.json"]
    registry = Path("plugins/dsh-engine/plugins.json")
    if files.get(POOL + "plugins.json") != digest(registry):
        raise ValueError("Plugin registry differs from source")
    for plugin in json.loads(registry.read_text(encoding="utf-8"))["plugins"]:
        required.append(POOL + plugin["source"] + "/package.json")
    for path in required:
        if path not in files or not (root / path).stat().st_size:
            raise ValueError("Missing required payload: " + path)
    if any(p.startswith(POOL + "workspace/voice/models/") and ".onnx" in p
           and not p.endswith(".onnx.json") for p in files):
        raise ValueError("Local voice model leaked into the payload")
    meta.update(job=os.environ["GITHUB_JOB"], count=len(files), inventory=digest(dest / "payload.txt"))
    print(json.dumps(meta))
    (dest / "receipt.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")


def installed(root, candidate, dest):
    """Verify every installed byte before starting the UI, including hidden files."""
    dest.mkdir(parents=True, exist_ok=False)
    expected = inventory(candidate / "payload.txt")
    actual = snapshot(root, dest / "payload.txt")
    # NSIS adds its own, separately exercised uninstaller to the app directory.
    uninstaller = "Uninstall Juscite.exe"
    if not (root / uninstaller).is_file() or not (root / uninstaller).stat().st_size:
        raise ValueError("NSIS uninstaller absent or empty")
    if uninstaller in expected:
        raise ValueError("Installer artifact present in input payload")
    print("NSIS uninstaller SHA-256", actual.pop(uninstaller))
    missing = sorted(expected.keys() - actual.keys())
    extra = sorted(actual.keys() - expected.keys())
    changed = sorted(p for p in actual.keys() & expected.keys() if actual[p] != expected[p])
    delta = dict(missing=missing, unexpected=extra, mismatched=changed)
    (dest / "delta.json").write_text(json.dumps(delta, ensure_ascii=False, indent=2), encoding="utf-8")
    if any(delta.values()):
        raise ValueError("Installed payload differs: " + str({k: v[:3] for k, v in delta.items()}))
    print("Installed payload verified:", len(actual), "files")


def validate(reference, job="reference"):
    meta = json.loads((reference / "receipt.json").read_text(encoding="utf-8"))
    manifest = reference / "payload.txt"
    files = inventory(manifest)
    if meta != dict(**binding(), job=job, inventory=digest(manifest), count=len(files)):
        raise ValueError("Invalid build identity: " + job)
    return files


def check_zip(archive, expected):
    """Compare decompressed files without writing a second app-dir."""
    pending = set(expected)
    with zipfile.ZipFile(archive) as package:
        for item in package.infolist():
            if item.is_dir():
                continue
            if item.filename not in pending or (item.external_attr >> 16) & 0o170000 == 0o120000:
                raise ValueError("Unexpected ZIP member or link: " + item.filename)
            with package.open(item) as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != expected[item.filename]:
                    raise ValueError("ZIP content mismatch: " + item.filename)
            pending.remove(item.filename)
    if pending:
        raise ValueError("ZIP missing: " + sorted(pending)[0])
    print("ZIP verified against Windows reference:", len(expected), "files")


def archive(reference, dist):
    files = validate(reference)
    check_zip(dist / ("Juscite-" + binding()["version"] + "-win-x64.zip"), files)


def compare(reference, candidate, report):
    validate(reference)
    validate(candidate, "package")
    counts = audit(reference / "payload.txt", candidate / "payload.txt", report)
    print("::notice::Independent payload comparison " + json.dumps(counts))
    for line in report.read_text(encoding="utf-8").splitlines()[1:11]:
        print("::error::" + line.replace("%", "%25").split("\t", 2)[1])
    if any(counts[k] for k in ("missing", "mismatched", "unexpected")):
        raise ValueError(f"Independent builds differ: {counts}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    cmd = parser.add_subparsers(required=True)
    for fn, args in [(capture, ["root", "dest"]), (validate, ["reference"]), (archive, ["reference", "dist"]),
                     (installed, ["root", "candidate", "dest"]),
                     (compare, ["reference", "candidate", "report"])]:
        sub = cmd.add_parser(fn.__name__)
        sub.set_defaults(fn=fn)
        for arg in args:
            sub.add_argument(arg, type=Path)
    options = vars(parser.parse_args())
    options.pop("fn")(**options)
