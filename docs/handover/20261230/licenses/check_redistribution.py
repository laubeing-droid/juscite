"""Read-only comparison against Windows installed payload evidence. Run from the source root."""
import argparse
import base64
import io
import tarfile
import collections
import csv
import email
import hashlib
import json
from pathlib import Path
import re
import subprocess
import zipfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("payload", type=Path, help="Windows installed payload.txt")
parser.add_argument("out", type=Path, help="new evidence directory")
parser.add_argument("--revision", default="HEAD", help="Git revision for lock, original declarations and asset files")
parser.add_argument("--candidate", type=Path, default=Path("packaging/THIRD-PARTY-NOTICES.md"))
parser.add_argument("--npm-cache", type=Path, action="append", default=[],
                    help="npm cache root. Reads locally cached archives only, matching lockfile SRI before inspection.")
args = parser.parse_args()
args.out.mkdir(parents=True, exist_ok=True)
revision = subprocess.check_output(["git", "rev-parse", args.revision], text=True).strip()


def git_bytes(path):
    return subprocess.check_output(["git", "show", revision + ":" + path])


def digest(data):
    return hashlib.sha256(data).hexdigest()


def report(name, rows):
    with (args.out / (name + ".tsv")).open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=rows[0].keys(), delimiter="\t", lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def failures(rows, key):
    return sum(not x[key] for x in rows)


def declared(md):
    data = {}
    for line in md.splitlines():
        if re.match(r"^\| \d+ \|", line):
            values = line.strip("|").split(" | ")
            key = values[1] if len(values) == 6 else (values[1], values[2])
            if key in data:
                raise ValueError("repeated notice row " + str(key))
            data[key] = tuple(v.strip() for v in values[-4:-1])
    return data


payload = {}
for line in args.payload.read_text(encoding="utf-8-sig").splitlines():
    checksum, path = line.split("  ", 1)
    if path in payload or not re.fullmatch("[a-f0-9]{64}", checksum):
        raise ValueError("invalid or duplicate row " + path)
    payload[path] = checksum

old = git_bytes("packaging/THIRD-PARTY-NOTICES.md")
candidate = args.candidate.read_bytes()
before = declared(old.decode())
after = declared(candidate.decode())
document = "resources/document/THIRD-PARTY-NOTICES.md"
summary = dict(revision=revision, payload_sha256=digest(args.payload.read_bytes()), payload_entries=len(payload),
               installed_notice=payload.get(document), reference_notice=digest(old), candidate_notice=digest(candidate),
               reference_rows=len(before), candidate_rows=len(after))
roots = "out/renderer/pip-wheels/"
wheels = []
wheel_dists = {}
source_wheels = {x.relative_to("packaging/pip-wheels").as_posix() for x in Path("packaging/pip-wheels").rglob("*.whl")}
installed_wheels = {x[len(roots):] for x in payload if x.startswith(roots) and x.endswith(".whl")}
for name in sorted(source_wheels):
    p = Path("packaging/pip-wheels") / name
    checksum = digest(p.read_bytes())
    with zipfile.ZipFile(p) as z:
        [path] = [x for x in z.namelist() if x.endswith(".dist-info/METADATA")]
        data = z.read(path)
        m = email.message_from_bytes(data)
        headers = m.get_all("Classifier", [])
        labels = [x[len("License ::"):].strip() for x in headers if x.startswith("License ::")]
        license_field = " ".join((m.get("License") or "").split())
        if len(license_field) > 120:
            license_field = license_field[:117] + "…（全文见包内 METADATA）"
        lic = m.get("License-Expression") or " / ".join(labels) or license_field
        files = [x for x in z.namelist() if re.search(r"/(?:licen[cs]es?/|(?:licen[cs]e|copying|notice)[^/]*$)", x, re.I)]
        extra_notices = [x for x in payload if name.startswith("interview/") and
                         x.lower().startswith("resources/interview-runtime/licenses/" + m["Name"].lower().replace("_","-") + "/")]
        wheel_dists[digest(data)] = (m["Name"], m["Version"], lic, name)
    expected = (m["Name"], m["Version"], lic)
    wheels.append(dict(path=roots + name, sha256=checksum, installed=payload.get(roots + name) == checksum, name=m["Name"],
                       version=m["Version"], license=lic, notice_files=len(files), companion_files=",".join(extra_notices),
                       reference_by_name_version=before.get(expected[:2]) == expected or before.get(name) == expected,
                       candidate_by_path=after.get(name) == expected))
report("wheels", wheels)
summary.update(wheel_files=len(wheels), interview=sum(x.startswith("interview/") for x in source_wheels),
               unique_wheel_bytes=len(set(x["sha256"] for x in wheels)), distinct_distributions=len(set((x["name"], x["version"]) for x in wheels)),
               wheel_bytes_mismatched_or_missing=failures(wheels,"installed"), unexpected_wheels=sorted(installed_wheels-source_wheels),
               other_wheel_locations=[x for x in payload if x.endswith(".whl") and not x.startswith(roots)],
               reference_unmatched_by_name_version_license=failures(wheels,"reference_by_name_version"),
               candidate_unmatched_by_path_name_version_license=failures(wheels,"candidate_by_path"),
               candidate_extra_rows=len(set(after)-source_wheels), wheels_no_named_notice_files=failures(wheels, "notice_files"))

j = "resources/app.asar.unpacked/juscite"
plugins = j + "/plugins/dsh-engine"
flint = "resources/mcp/flint-chart-mcp"
mem = plugins + "/knowledge/mem"
ks = plugins + "/knowledge/ks"
lockfiles = {j:"runtime/package-lock.json", flint:"packaging/assets-src/mcp/flint-chart-mcp/package-lock.json",
             mem:"plugins/dsh-engine/knowledge/upstream/MemOS/package-lock.json", j.rsplit("/",1)[0]:"shell-source/package-lock.json"}
lockfiles[plugins + "/schedule-links/vendor/@deepseek-ai/dsh-util-time"] = "packaging/scripts/schedule-time-lock.json"
locks = {k:json.loads(git_bytes(v))["packages"] for k,v in lockfiles.items()}
prefixes = {flint:"packaging/assets-src/mcp/flint-chart-mcp/", ks:"plugins/dsh-engine/knowledge/ks/"}
children = collections.defaultdict(list)
for path in payload:
    folder, _, leaf = path.rpartition("/")
    if re.match(r"^(licen[cs]e|copying|notice)",leaf,re.I):
        children[folder].append(leaf)
# Some upstream tarballs bundle their own nested dependencies outside the top-level lock.
# Never extract files to disk, run package scripts or infer versions from filenames.
def cached_manifests(row):
    integrity = row.get("integrity", "")
    if not integrity.startswith("sha512-"):
        return {}
    key = base64.b64decode(integrity[7:]).hex()
    for cache in args.npm_cache:
        f = cache / "_cacache/content-v2/sha512" / key[:2] / key[2:4] / key[4:]
        if not f.is_file():
            continue
        raw = f.read_bytes()
        if hashlib.sha512(raw).hexdigest() != key:
            raise ValueError("npm cache differs from the locked SRI for " + key)
        result = {}
        with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
            for member in archive:
                if member.isfile() and member.name.endswith("/package.json") and member.size < 2**20:
                    result[member.name.split("/",1)[1]] = archive.extractfile(member).read()
        return result
    return {}


cli = j + "/node_modules/onnx-proto/node_modules/protobufjs/cli"
cli_owner = "node_modules/onnx-proto/node_modules/protobufjs"
cli_files = cached_manifests(locks[j].get(cli_owner, {}))
vendor = plugins + "/docs/upstream/doc-formatter/vendor/"
for name in ("docxtemplater", "pizzip"):
    prefixes[vendor + name] = vendor[len(j)+1:] + name + "/"
npm = []
for path, sha in payload.items():
    m = re.fullmatch(r"(.+?)/((?:node_modules/(?:@[^/]+/)?[^/]+/)+)package.json", path)
    if not m:
        continue
    root, key = m[1], m[2][:-1]
    evidence = lockfiles.get(root, "")
    pkg = locks.get(root, {}).get(key, {})
    kind = "lock-path" if pkg else "unresolved"
    manifest = None
    if root == cli:
        manifest = cli_files.get("cli/" + key + "/package.json")
        evidence = lockfiles[j] + "#" + cli_owner
    elif root == plugins:
        evidence = "runtime/dsh-shims/" + key.removeprefix("node_modules/") + "/package.json"
        manifest = git_bytes(evidence)
    elif root in locks and root != flint:
        manifest = cached_manifests(pkg).get("package.json")
    if manifest and digest(manifest) == sha:
        pkg = json.loads(manifest)
        kind = "identical-manifest"
    elif manifest:
        kind = "changed-manifest"
    if root in prefixes:
        local = Path(prefixes[root] + key + "/package.json")
        if local.is_file() and digest(local.read_bytes()) == sha:
            pkg = json.loads(local.read_bytes())
            evidence = local.as_posix()
            kind = "identical-manifest"
    npm.append(dict(root=root,key=key,sha256=sha,version=pkg.get("version",""),license=pkg.get("license",""),
                    evidence=kind,source=evidence,loose_notice_files=",".join(children[root + "/" + key])))
report("npm", npm)
summary.update(npm_by_root=collections.Counter(x["root"] for x in npm),
               npm_evidence=collections.Counter(x["evidence"] for x in npm), npm_no_root_notice=failures(npm, "loose_notice_files"),
               flint_top=sum(x["root"] == flint and x["key"].count("node_modules/")==1 for x in npm),
               officecli_in_runtime_lock="node_modules/@officecli/officecli" in locks[j],
               officecli_paths=[x for x in payload if "officecli" in x.lower()])
dist = []
for path, sha in payload.items():
    if not path.endswith(".dist-info/METADATA"):
        continue
    pkg = wheel_dists.get(sha)
    if pkg:
        name, version, lic, source = pkg
    else:
        name, version, lic, source = "", "", "", ""
        local = Path("packaging/assets-src") / path[len("resources/"):]
        if local.is_file() and digest(local.read_bytes()) == sha:
            meta = email.message_from_bytes(local.read_bytes())
            name, version, source = meta["Name"], meta["Version"], local.as_posix()
            lic = meta.get("License-Expression") or meta.get("License") or " / ".join(
                x for x in meta.get_all("Classifier", []) if x.startswith("License ::"))
            lic = " ".join(lic.split())[:120]
    folder = path.rsplit("/",1)[0]
    files = children[folder] + children[folder + "/licenses"]
    dist.append(dict(path=path,sha256=sha,metadata_match=source,name=name,version=version,license=lic,
                     loose_notice_files=",".join(files)))
report("dist-info",dist)
summary.update(dist_info_records=len(dist), dist_info_metadata_matched=sum(bool(x["metadata_match"]) for x in dist))

evidence = []
def check(installed, source=None):
    digest_from_git = digest(git_bytes(source)) if source else ""
    status = ("absent" if installed not in payload else "path-only" if not source else
              "identical" if digest_from_git == payload[installed] else "different")
    evidence.append(dict(path=installed, sha256=payload.get(installed,""),source=source or "",git_sha256=digest_from_git,status=status))

for path in ("LICENSE.electron.txt","LICENSES.chromium.html","resources/node-runtime/LICENSE",
             "resources/law-data-subset/LCCC-LICENSE",j + "/node_modules/pdfjs-dist/LICENSE",
             j + "/node_modules/ical.js/LICENSE", j + "/node_modules/onnxruntime-web/node_modules/flatbuffers/LICENSE.txt",
             mem + "/node_modules/@img/sharp-win32-x64/LICENSE","resources/app.asar.unpacked/node_modules/node-pty/LICENSE"):
    check(path)
for path in ("document/THIRD-PARTY-NOTICES.md","office-fonts/OFL.txt","office-fonts/fonts.json",
             "office-runtime/python/LICENSE.txt","office-runtime/python/tcl/tk8.6/license.terms",
             "office-runtime/tesseract/SOURCE.json","mcp/flint-chart-mcp/LICENSE","mcp/flint-chart-mcp/LICENSE.txt",
             "mcp/flint-chart-mcp/SOURCE.md","mcp/flint-chart-mcp/package.json",
             "anonymizer-runtime/dsh-bundle/package.json","anonymizer-runtime/packages/engine/package.json",
             "anonymizer-runtime/python/lcc/SOURCE.md","anonymizer-runtime/python/lcc/LICENSE.txt",
             "anonymizer-runtime/dsh-bundle/vendor/python/lcc/LICENSE.txt"):
    check("resources/" + path,"packaging/assets-src/" + path)
for item in wheels:
    for path in item["companion_files"].split(","):
        if path:
            check(path, "packaging/assets-src/" + path[len("resources/"):])
check("resources/anonymizer-runtime/LICENSE","packaging/assets-src/anonymizer-runtime/python/lcc/LICENSE.txt")
check("resources/anonymizer-runtime/juscite-public-anonymizer-runtime.json","packaging/anonymizer-runtime-lock.json")
for path in ("workspace/video/vendor/ffmpeg/win32-x64/SOURCE.txt","workspace/video/vendor/ffmpeg/win32-x64/LICENSE.txt",
             "workspace/vendor/unpdf/LICENSE","knowledge/LICENSE","knowledge/mem/LICENSE.txt","knowledge/mem/package.json"):
    check(plugins+"/"+path,"plugins/dsh-engine/"+path.replace("knowledge/mem/","knowledge/upstream/MemOS/"))
for path in payload:
    if path.startswith(plugins+"/cases/assets/demo-case/"):
        check(path,path[len(j)+1:])
report("artifacts",evidence)
summary.update(artifact_evidence=collections.Counter(x["status"] for x in evidence),
               demo_installed=sum("/cases/assets/demo-case/" in x["path"] for x in evidence))
print(json.dumps(summary, ensure_ascii=False, indent=2))
(args.out/"summary.json").write_text(json.dumps(summary,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
if (summary["wheel_bytes_mismatched_or_missing"] or summary["unexpected_wheels"] or summary["candidate_extra_rows"]
        or summary["candidate_unmatched_by_path_name_version_license"] or summary["installed_notice"] != summary["reference_notice"]
        or any(x["status"] in ("absent","different") for x in evidence)):
    raise SystemExit(1)
