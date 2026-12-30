"""Check the eight names in the original B10 receipt. Read-only audit of Windows inventory."""
import base64, gzip, hashlib, json, sys, tarfile
from pathlib import Path

run = Path("docs/handover/20261230/windows/52697442911")
payload = {p:s for s,p in (l.rstrip("\n").split("  ", 1) for l in gzip.open(run/"payload.txt.gz", "rt"))}
issues = json.loads((run/"checks.json").read_text())["license_issues"]
names = {n for group in issues.values() for n, msg in group}
seen = set()
print("name", "source", "windows_prefix", "files", "matched", "license_text_sha256", sep="\t")

def compare(name, source, prefix, files):
    seen.add(name)
    actual = {p[len(prefix):]:s for p,s in payload.items() if p.startswith(prefix)}
    expect = {p:hashlib.sha256(b).hexdigest() for p,b in files.items()}
    texts = sorted({s for p,s in expect.items() if Path(p).name.startswith("LICENSE")})
    print(name, source, prefix, len(files), len(expect.items() & actual.items()), ",".join(texts) or "-", sep="\t", flush=True)
    assert actual and actual == expect, (name, sorted(actual.keys() ^ expect.keys()),
        sorted(p for p in actual.keys() & expect.keys() if actual[p] != expect[p]))

def local(path):
    return {p.relative_to(path).as_posix():p.read_bytes() for p in path.rglob("*") if p.is_file()}

app = "resources/app.asar.unpacked/juscite/"
plugins = app + "plugins/dsh-engine/"
for name, root, dest in [("ical.js", "runtime", app),
    ("@img/sharp-win32-x64", "plugins/dsh-engine/knowledge/upstream/MemOS", plugins+"knowledge/mem/")]:
    path = "node_modules/" + name
    lock = root + "/package-lock.json"
    sri = json.loads(Path(lock).read_text())["packages"][path]["integrity"]
    alg, digest = sri.split("-")
    assert alg == "sha512"
    key = base64.b64decode(digest).hex()
    paths = [Path(d)/"_cacache"/"content-v2"/alg/key[:2]/key[2:4]/key[4:] for d in sys.argv[1:]]
    archive = next(p for p in paths if p.is_file())
    assert hashlib.sha512(archive.read_bytes()).hexdigest() == key
    with tarfile.open(archive) as tgz:
        files = {p.name.removeprefix("package/"):tgz.extractfile(p).read() for p in tgz if p.isfile()}
    compare(name, lock, dest + path + "/", files)

for short in ("dsh-tools", "dsh-user-questions", "schemastery"):
    name = "@deepseek-ai/" + short
    path = Path("runtime/dsh-shims") / name
    pkg = json.loads((path/"package.json").read_text())
    assert pkg["private"] and not pkg.get("license")
    for prefix in (app + "dsh-shims/", plugins + "node_modules/"):
        compare(name, path, prefix + name + "/", local(path))

site = "office-runtime/python/Lib/site-packages/"
for name in ("cffi", "docxtpl", "pytesseract"):
    folder = Path("packaging/assets-src") / site
    [metadata] = folder.glob(name + "-*.dist-info")
    for path in (metadata, folder/name):
        compare(name, path, "resources/" + site + path.name + "/", local(path))

assert seen == names
