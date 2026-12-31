"""Verify the reviewed Windows reference, without reading any candidate build.

Run from repo root with Git history and both npm ws tarballs as arguments.
"""
import base64
import gzip
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tarfile

HERE = Path(__file__).resolve().parent
PREVIOUS = HERE.parent / "52729021482"
COMMIT = "2b9695b46c92e67c55c7f2e318a6c60a8ff952dd"
PREFIX = "resources/app.asar.unpacked/juscite/node_modules/"


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read_inputs(commit, archive, version):
    lock = json.loads(subprocess.check_output(["git", "show", commit + ":runtime/package-lock.json"]))
    spec = lock["packages"]["node_modules/ws"]
    require(spec["version"] == version and spec["resolved"] == f"https://registry.npmjs.org/ws/-/ws-{version}.tgz",
            "Unexpected npm provenance")
    sri = base64.b64encode(hashlib.sha512(Path(archive).read_bytes()).digest()).decode()
    require(spec["integrity"] == "sha512-" + sri, "Invalid archive")
    files = {}
    with tarfile.open(archive, "r:gz") as package:
        for member in package:
            require(member.isfile() and member.name.startswith("package/"), "Invalid member")
            path = PREFIX + "ws/" + member.name.removeprefix("package/")
            require(path not in files, "Duplicate member")
            files[path] = sha(package.extractfile(member).read())
    require(len(files) == 19, "Unexpected ws file set")
    # Recreate the npm 11 hidden Windows lock independently for BOTH receipts.
    lock["packages"] = {name: p for name, p in lock["packages"].items()
                        if name and "win32" in p.get("os", ["win32"]) and "x64" in p.get("cpu", ["x64"])}
    hidden = (json.dumps(lock, indent=2, ensure_ascii=False) + "\n").replace("\n", "\r\n").encode()
    files[PREFIX + ".package-lock.json"] = sha(hidden)
    return files


def review(old_tar, new_tar):
    old = gzip.decompress((PREVIOUS / "payload.txt.gz").read_bytes())
    require(sha(old) == "3ded44a43839fdf349d0c8560c3ae839232830424d86b6c4657b1ed99ea4f6f3", "Prior inventory changed")
    receipt = json.loads((HERE / "reference.json").read_bytes())
    require((receipt["sha"], receipt["job"], receipt["run"], receipt["attempt"]) ==
            (COMMIT, "reference", "52981827730", "1"), "Unexpected reference")
    before = read_inputs(COMMIT + "^", old_tar, "8.23.1")
    after = read_inputs(COMMIT, new_tar, "8.23.4")
    require(before.keys() == after.keys(), "Changed package layout")
    members = {s.split("  ", 1)[1]: s.split("  ", 1)[0] for s in (HERE / "members.txt").read_text().splitlines()}
    lock = PREFIX + ".package-lock.json"
    require(members[lock] == after[lock], "Generated lock differs")
    require(len(members) == 3, "Missing Windows member evidence")
    lines = []
    changed = []
    for row in old.decode().splitlines():
        digest, path = row.split("  ", 1)
        new = digest
        if path in before:
            require(before.pop(path) == digest, "Unexpected prior bytes " + path)
            new = after[path]
        if path == "resources/app.asar":
            new = members[path]
        if path in members:
            require(members[path] == new, "Unexpected Windows member " + path)
        if new != digest:
            changed.append(path)
        lines.append(new + "  " + path + "\n")
    data = "".join(lines).encode()
    require(not before and len(lines) == receipt["count"] == 72039, "File set differs")
    require(len(changed) == 10 and sha(data) == receipt["inventory"], "Windows inventory differs")
    print("Verified", len(lines), "files with", len(changed), "changes", sha(data))
    return data


if __name__ == "__main__":
    require(review(*sys.argv[1:]) == gzip.decompress((HERE / "payload.txt.gz").read_bytes()), "Archive differs")
