"""Replay only the audited delta between two independent Windows references.
Run from repository root, with full Git history. Never reads the candidate.
"""
from collections import Counter
import gzip
from hashlib import sha256
import json
from pathlib import Path
from subprocess import check_output
import sys

sys.path.insert(0, str(Path('tools').resolve()))
from delivery_audit import inventory, POOL

HERE = Path(__file__).resolve().parent
MEM = POOL + 'knowledge/mem/'
MODULES = MEM + 'node_modules/'
SOURCE = 'b29438d34f744ddcf36457d6621e8a02999587da'


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def replay():
    old = HERE.parent / '52697442911'
    before = gzip.decompress((old / 'payload.txt.gz').read_bytes())
    require(sha256(before).hexdigest() == 'dd7098db678f4921668890213db28eeb95c1e82736279e0ee0719c8de57f8089',
            'Earlier Windows inventory differs')
    receipt = json.loads((HERE / 'reference.json').read_bytes())
    require((receipt['sha'], receipt['job'], receipt['run'], receipt['attempt']) ==
            (SOURCE, 'reference', '52729021482', '1'), 'Wrong Windows run')
    members = inventory(HERE / 'members.txt')
    require(set(members) == {MEM + 'package.json', 'resources/app.asar'}, 'Unexpected reference members')
    src = check_output(['git', 'show', SOURCE + ':plugins/dsh-engine/knowledge/upstream/MemOS/package.json'])
    pkg = json.loads(src)
    key = '@huggingface/transformers'
    require(pkg['dependencies'][key] == '4.2.0' and key not in pkg['devDependencies'], 'Unexpected upstream')
    pkg['devDependencies'][key] = pkg['dependencies'].pop(key)
    staged = (json.dumps(pkg, ensure_ascii=False, indent=2) + '\n').encode()
    require(sha256(staged).hexdigest() == members[MEM + 'package.json'], 'Staged manifest differs')
    removed = {}
    for row in (HERE / 'memory/diff.txt').read_text().split('}\n', 1)[1].splitlines():
        name, count, size = row.split()
        removed[name] = int(count)
    observed, changed, lines = Counter(), set(), []
    for line in before.decode().splitlines():
        digest, path = line.split('  ', 1)
        if path.startswith(MODULES):
            rel = path[len(MODULES):]
            name = '/'.join(rel.split('/')[:2 if rel.startswith('@') else 1])
            if name in removed:
                observed[name] += 1
                continue
        if path in members:
            require(digest != members[path], 'Expected change absent: ' + path)
            changed.add(path)
            digest = members[path]
        lines.append(digest + '  ' + path + '\n')
    require(observed == removed and sum(observed.values()) == 1531, 'Package delta differs')
    require(changed == members.keys(), 'Unexpected scope')
    data = ''.join(lines).encode()
    require(len(lines) == receipt['count'] == 72039, 'File count differs')
    require(sha256(data).hexdigest() == receipt['inventory'], 'Windows inventory differs')
    print('Unchanged', len(lines) - len(changed), 'changed', len(changed), 'removed', sum(observed.values()),
          'added 0, full inventory SHA-256', receipt['inventory'])
    return data


if __name__ == '__main__':
    require(replay() == gzip.decompress((HERE / 'payload.txt.gz').read_bytes()), 'Archive differs')
