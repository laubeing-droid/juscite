"""Look up original binaries by exact content across the audit's pinned Git tips."""
from hashlib import sha256
from pathlib import Path
import re
import subprocess

tips = Path(__file__).with_name('refs.txt').read_text().splitlines()
if not all(re.fullmatch('[0-9a-f]{40}', item) for item in tips) or len(tips) != 8:
    raise ValueError('expected 8 Git tips')
hist = '6f7aed1903efa23b8def142070f5097ca8494902:tools/'
verify = subprocess.check_output(['git', 'show', hist + 'verify.ps1']).decode('utf-8-sig')
targets = dict(re.findall(r"Path = '([^']+)'; Sha256 = '([0-9a-f]{64})'", verify))
manifest = subprocess.check_output(['git', 'show', hist + 'integrity-hashes.txt']).decode('utf-8-sig')
for line in manifest.splitlines():
    sha, path = line.split('  ', 1)
    if path == 'resources/app.asar' or path.endswith(('/reference-materials.js', '/frameScenePrompt.shared.js')):
        targets[path] = sha
if len(targets) != 5:
    raise ValueError('expected three file hashes and two distribution targets')
print('tips', len(tips), 'commits', subprocess.check_output(['git', 'rev-list', '--count', *tips]).decode().strip())
counts = {name: 0 for name in targets}
pointers = {name: 0 for name in targets}
blobs = total = largest = 0
with subprocess.Popen(['git', 'rev-list', '--objects', '--no-object-names', *tips], stdout=subprocess.PIPE) as rev:
    with subprocess.Popen(['git', 'cat-file', '--batch'], stdin=rev.stdout, stdout=subprocess.PIPE) as proc:
        for line in proc.stdout:
            oid, kind, size = line.split()
            size = int(size)
            content = proc.stdout.read(size)
            if len(content) != size or proc.stdout.read(1) != b'\n':
                raise IOError('incomplete Git object')
            if kind != b'blob':
                continue
            blobs += 1
            total += size
            largest = max(size, largest)
            digest = sha256(content).hexdigest()
            for name, expected in targets.items():
                if digest == expected:
                    print('found', name, 'in', oid.decode())
                    counts[name] += 1
                if size < 1024 and b'oid sha256:' + expected.encode() in content:
                    pointers[name] += 1
        if proc.wait() != 0 or rev.wait() != 0:
            raise IOError('Git history read failed')
print('blobs', blobs, 'bytes', total, 'largest', largest)
for name, expected in targets.items():
    print(name, expected, 'blob_matches', counts[name], 'lfs_oid_matches', pointers[name])
