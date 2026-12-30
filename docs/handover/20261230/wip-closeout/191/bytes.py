"""Read the three draft changes, the frozen record, Git sources and Windows file inventory."""
import gzip, hashlib, subprocess

def git(rev, path):
    return subprocess.check_output(["git", "show", rev+":"+path])

def table(data):
    rows = [line.split("  ", 1) for line in data.decode().splitlines()]
    result = {p:(i,d) for i,(d,p) in enumerate(rows, 1)}
    assert len(result) == len(rows)
    return result

def digest(rev, path, crlf=False):
    data = git(rev, path)
    if crlf:
        assert b"\r" not in data
        data = data.replace(b"\n", b"\r\n")
    return hashlib.sha256(data).hexdigest()

main, wip = "3729575b", "3cdf0d85"
path = "tools/integrity-hashes.txt"
assert git(main, path) == git("6f7aed19", path) == git("b71696eb", path)
frozen, draft = (table(git(rev, path)) for rev in (main, wip))
installed = table(gzip.decompress(git(main, "docs/handover/20261230/windows/52697442911/payload.txt.gz")))
assert len(frozen) == 10626 and draft.keys() == frozen.keys()
prefix = "resources/app.asar.unpacked/juscite/"
patent = "plugins/dsh-engine/patent/client/patent-client.js"
new = "plugins/dsh-engine/legal/client/patent-page.js"
docs = "plugins/dsh-engine/docs/index.js"
changed = [p for p in frozen if frozen[p][1] != draft[p][1]]
assert set(changed) == {"resources/app.asar", prefix + patent, prefix + docs}
assert prefix + patent not in installed
for src in [patent, docs]:
    p = prefix + src
    assert frozen[p][1] == digest("3693cfb6^", src, True)
    assert draft[p][1] == digest("3693cfb6", src, src == docs)
    current = new if src == patent else src
    assert installed[prefix + current][1] == digest(main, current)
assert draft[prefix + patent][1] == digest(wip, patent)
assert draft[prefix + docs][1] not in (digest(wip, docs), digest(wip, docs, True))
print("path", "frozen_line", "frozen_sha256", "wip_line", "wip_sha256", "windows_path", "windows_line", "windows_sha256", sep="\t")
for p in changed:
    dest = prefix + new if p == prefix + patent else p
    print(p, *frozen[p], *draft[p], dest, *installed[dest], sep="\t")
