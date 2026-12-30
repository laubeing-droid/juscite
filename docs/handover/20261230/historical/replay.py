"""Read-only historical experiment. Run from the repository root with Python 3.12."""
from base64 import b64encode
import csv
import difflib
from hashlib import sha256, sha512
import io
import json
from pathlib import Path
import re
import struct
import subprocess
import sys
import tarfile
import tempfile


def check(ok, what):
    if not ok:
        raise ValueError(what)


def git(ref, path):
    return subprocess.check_output(['git', 'show', f'{ref}:{path}'])


def digest(data):
    return sha256(data).hexdigest()


def manifest(data):
    items = [row.split('  ', 1) for row in data.decode('utf-8-sig').splitlines()]
    mapped = {name: value for value, name in items}
    check(len(mapped) == len(items), 'duplicate manifest path')
    return mapped


def crlf(data):
    check(b'\r' not in data, 'input must be LF')
    return data.replace(b'\n', b'\r\n')


HIST = '6f7aed1903efa23b8def142070f5097ca8494902'
FAIL = '7fde0b338104dcc597436daf77afc1e5c78a8905'
WIN = '2883c6f51dc5b7c68e50c8e25c284735796f55cf'
HANDOVER = 'cf1970d101f7243cc371bf088a987fe296978f24'
MAN = 'tools/integrity-hashes.txt'
ARCHIVE = 'resources/app.asar'
PREFIX = ARCHIVE + '.unpacked/juscite/'
LEGAL = 'plugins/dsh-engine/legal/reference-materials.js'
LEGAL_DATA = 'plugins/dsh-engine/legal/reference-materials.json'
VIDEO = 'plugins/dsh-engine/workspace/video/main/services/vision/frameScenePrompt.shared.js'
SOURCE = (LEGAL, VIDEO)


def replay_legal():
    base = git('d4046d6f', LEGAL)
    check(base == git('6602e448', LEGAL) == git('ca4f43af^', LEGAL), 'pre-edit Git blob')
    before = crlf(base).splitlines(True)
    check(digest(b''.join(before)) == manifest(git('6602e448', MAN))[PREFIX + LEGAL], 'prior Windows bytes')
    changed = git('ca4f43af', LEGAL)
    check(changed == git(HIST, LEGAL), 'post-edit Git blob')
    edits = difflib.SequenceMatcher(None, base.splitlines(True), changed.splitlines(True)).get_opcodes()
    check([e for e in edits if e[0] != 'equal'] == [('insert', 14, 14, 14, 18)], 'single insertion')
    before[14:14] = changed.splitlines(True)[14:18]
    return b''.join(before)


def replay_video(work, tarball):
    # Re-emit the earliest tracked source, valid TS input, with the locked compiler.
    spec = json.loads(git(HIST, 'runtime/package-lock.json'))['packages']['node_modules/typescript']
    data = tarball.read_bytes()
    check('sha512-' + b64encode(sha512(data).digest()).decode() == spec['integrity'], 'TypeScript SRI')
    with tarfile.open(fileobj=io.BytesIO(data)) as tar:
        tar.extractall(work, filter='data')
    source = git('aea0c386', VIDEO)
    check(source == git(HIST, VIDEO), 'earliest video blob')
    (work / 'frame.ts').write_bytes(crlf(source))
    subprocess.run(['node', 'package/bin/tsc', '--target', 'ES2022', '--module', 'ESNext',
                    '--newLine', 'lf', '--outDir', 'compiled', 'frame.ts'], cwd=work, check=True)
    result = (work / 'compiled/frame.js').read_bytes()
    parts = source.split(b'`')
    check(len(parts) == 5, 'two template literals')
    check(result == b'`'.join(crlf(s) if i % 2 else s for i, s in enumerate(parts)), 'template bytes')
    return result


def run_js(work, replay, expected):
    (work / 'package.json').write_bytes(b'{"type":"module"}')
    materials = crlf(git(HIST, LEGAL_DATA))
    check(digest(materials) == expected[PREFIX + LEGAL_DATA], 'historical policy data')
    (work / 'reference-materials.json').write_bytes(materials)
    test = Path(VIDEO).stem + '.test.js'
    (work / test).write_bytes(git(HIST, VIDEO[:-3] + '.test.js'))
    for src in SOURCE:
        (work / Path(src).name).write_bytes(replay[src])
        (work / ('lf-' + Path(src).name)).write_bytes(git(HIST, src))
    tap = subprocess.check_output(['node', '--test', '--test-reporter=tap', test], cwd=work).decode()
    passed = int(re.search(r'^# pass (\d+)', tap, re.M)[1])
    check(passed and re.search(r'^# tests (\d+)', tap, re.M)[1] == str(passed), 'all original video cases')
    print(f'original_frame_tests={passed} passed', flush=True)
    subprocess.run(['node', '--input-type=module', '-e', """
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import * as a from './frameScenePrompt.shared.js'
import * as b from './lf-frameScenePrompt.shared.js'
import {readReferenceMaterial as orig} from './reference-materials.js'
import {readReferenceMaterial as lf} from './lf-reference-materials.js'
assert.equal(Object.keys(a).length, 2)
assert.deepEqual({...a}, {...b})
let count = 0
for (const m of JSON.parse(readFileSync('reference-materials.json')).materials) {
  const q = new URLSearchParams({id:m.id})
  assert.equal(orig(q).ok, true)
  assert.deepEqual(orig(q), lf(q))
  count++
  if (m.kind === 'source_navigation') {
    q.set('paragraphs', '1')
    for (const read of [orig,lf])
      assert.throws(() => read(q), {status:404, code:'reference_paragraph_not_found'})
    count++
  } else {
    for (const row of m.articles) {
      q.set('paragraphs', row.id)
      assert.equal(orig(q).articles[0].text, row.text)
      assert.deepEqual(orig(q), lf(q))
      count++
    }
  }
}
assert.equal(count, 67)
console.log('equal_runtime_prompts=2 validated_legal_queries=' + count)
"""], cwd=work, check=True)


def pack(work, asar, label, sources):
    # Controlled two-file probe, never an app build or an expected manifest.
    spec = json.loads((asar / 'package.json').read_bytes())
    check(spec['name'] == '@electron/asar' and spec['version'] == '4.3.2', 'asar version')
    repack = git(HIST, 'packaging/scripts/b9x-repack.mjs').decode()
    unpack = re.search(r"const UNPACK_GLOB = '([^']+)'", repack)[1]
    root = work / label
    for name, content in sources.items():
        target = root / 'juscite' / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    out = work / (label + '.asar')
    subprocess.run(['node', asar / 'bin/asar.mjs', 'pack', root, out, '--unpack-dir', unpack], check=True)
    data = out.read_bytes()
    size = struct.unpack_from('<I', data, 12)[0]
    header = json.loads(data[16:16 + size])
    for name, content in sources.items():
        path = 'juscite/' + name
        check((work / (label + '.asar.unpacked') / path).read_bytes() == content, path)
        node = header
        for piece in path.split('/'):
            node = node['files'][piece]
        check(node['unpacked'] and node['size'] == len(content), path)
        check(node['integrity']['algorithm'] == 'SHA256' and node['integrity']['hash'] == digest(content), path)
    print(f'two_file_probe={label} bytes={len(data)} sha256={digest(data)}')
    return data


def main(tarball, asar):
    raw = git(HIST, MAN)
    check(digest(raw) == '16de1967a78fac3290bf14b01369264ae5caa0c57f95ac11f513f33dac3c649f', MAN)
    for ref in (FAIL, WIN, HANDOVER):
        check(raw == git(ref, MAN), ref)
    expected = manifest(raw)
    check(len(expected) == 10626, 'old path count')
    evidence = git('b9baef3e894654455c9de5cdb6a7deb6a59cbae1', 'proof-52535576924.tsv')
    failed = {row['path']: row for row in csv.DictReader(io.StringIO(evidence.decode('utf-8-sig')), delimiter='\t')
              if row['status'] == 'mismatched'}
    payload = git('8dbee73c2f99e921f83ee0e9a008d319cb716367', 'windows-reference/52612841899/payload.txt')
    check(digest(payload) == '1d7774429ad2320c75c3f402a11c2be2b49847ce5f53cef30e5e077ebc78368d', '52612841899')
    windows = manifest(payload)
    print('frozen_sha256=' + digest(raw), 'frozen_paths=' + str(len(expected)))
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        replay = {LEGAL: replay_legal(), VIDEO: replay_video(work, tarball)}
        normal = {name: git(HIST, name) for name in SOURCE}
        for name, data in replay.items():
            path = PREFIX + name
            check(data.replace(b'\r\n', b'\n') == normal[name], path)
            check(digest(data) == expected[path], path)
            check(digest(git(FAIL, name)) == failed[path]['actual_SHA256'], path)
            check(digest(git(WIN, name)) == windows[path], path)
            cr = data.count(b'\r\n')
            print(name, 'bytes', len(data), 'CRLF', cr, 'LF', data.count(b'\n') - cr, 'sha256', digest(data))
            print('git_lf', digest(normal[name]), 'all_crlf', digest(crlf(normal[name])))
        run_js(work, replay, expected)
        check(pack(work, asar, 'replayed', replay) != pack(work, asar, 'lf', normal), 'header difference')
    print('path\tfrozen_6f7aed19\trun_52535576924\trun_52612841899\thistorical_source')
    for path in [PREFIX + n for n in SOURCE] + [ARCHIVE]:
        check(failed[path]['expected_SHA256'] == expected[path], path)
        print(path, expected[path], failed[path]['actual_SHA256'], windows[path],
              'UNRESOLVED' if path == ARCHIVE else 'REPRODUCED', sep='\t')


if __name__ == '__main__':
    main(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())
