"""From the source checkout, pass the receipt directory and a new output directory.
Requires the two archived audit refs documented in the report, no installed application.
"""
import csv, gzip, hashlib, io, json, sys
from collections import Counter
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory

sys.path.insert(0,str(Path('tools').resolve()))
from delivery_audit import ROOT, POOL, inventory, changes

receipts, out = map(Path,sys.argv[1:3])
out.mkdir(exist_ok=False,parents=True)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def git(spec):
    return check_output(['git','show',spec])


def table(name, header, rows):
    with (out/name).open('x',encoding='utf-8',newline='') as f:
        w=csv.writer(f,delimiter='\t',quoting=csv.QUOTE_NONE,quotechar=None,lineterminator='\n')
        w.writerow(header.split())
        w.writerows(rows)


def comparison(name,a,b):
    entries=list(changes(a,b))
    table(name, 'event path expected installed peers context destination', entries)
    print(name, len(a),len(b),len(a.keys() & b.keys()),dict(Counter(r[0] for r in entries)))


with TemporaryDirectory() as td:
    f=Path(td)/'manifest'
    f.write_bytes(gzip.decompress((receipts/'payload.txt.gz').read_bytes()))
    full=inventory(f)
    meta=json.loads((receipts/'reference.json').read_text())
    candidate=json.loads((receipts/'candidate.json').read_text())
    assert candidate==dict(meta,job='package') and meta['job']=='reference'
    if meta['run']=='52697442911':
        assert meta['sha']=='13ebeb39f18c65838a8833eba987055438dca99b'
        assert meta['inventory']=='dd7098db678f4921668890213db28eeb95c1e82736279e0ee0719c8de57f8089'
    else:
        assert meta['sha']=='382b06e3fb7f3d07132a160c9f7c0bb078be3d65' and meta['run']=='52681491674'
    assert meta['inventory']==sha(f.read_bytes()) and meta['count']==len(full)
    assert sha(git(meta['sha']+':tools/stack-lock.json'))==meta['stack']
    assert sha(git(meta['sha']+':tools/integrity-hashes.txt'))=='16de1967a78fac3290bf14b01369264ae5caa0c57f95ac11f513f33dac3c649f'
    f.write_bytes(git(meta['sha']+':tools/integrity-hashes.txt'))
    frozen=inventory(f)
    f.write_bytes(git('8dbee73c2f99e921f83ee0e9a008d319cb716367:windows-reference/52612841899/payload.txt'))
    assert sha(f.read_bytes())=='1d7774429ad2320c75c3f402a11c2be2b49847ce5f53cef30e5e077ebc78368d'
    prior=inventory(f)
assert len(frozen)==10626
trees=(ROOT+'dist/',POOL,ROOT+'dsh-shims/')
fixed={p for p in frozen if not p.startswith(trees)}
assert len(fixed)==6 and fixed<=full.keys()
current={p:h for p,h in full.items() if p.startswith(trees) or p in fixed}
comparison('frozen.tsv',frozen,current)
comparison('from-2883c6f5.tsv',prior,full)
old=git('b9baef3e894654455c9de5cdb6a7deb6a59cbae1:proof-52535576924.tsv')
assert sha(old)=='ffaf52faa32e32cc1249dec5ce2eec6a8c1123cb3b32e228e06d6f76192a4090'
proof=list(csv.DictReader(io.StringIO(old.decode()),delimiter='\t',quoting=csv.QUOTE_NONE))
assert len(proof)==9932
original=frozen.copy()
linked=[]
for row in proof:
    name=row['path']
    assert frozen.get(name,'')==row['expected_SHA256']
    if row['actual_SHA256']: original[name]=row['actual_SHA256']
    else: del original[name]
    target=row['candidate_or_retained_path'].replace(POOL+'knowledge/upstream/MemOS/', POOL+'knowledge/mem/')
    if target==POOL+'cases/viz/build-client.mjs':
        assert target not in full
        target=POOL+'cases/viz/client.js'
        assert full[target]==sha(git(meta['sha']+':plugins/dsh-engine/cases/viz/client.js'))
        row['disposition']+=' / 01cb9c99 build input, delivered output verified'
    assert not target or target in full, target
    delivered=full.get(target,'')
    result=('retired' if not target else 'same frozen bytes' if delivered==row['expected_SHA256'] else
            'same observed bytes' if delivered==row['actual_SHA256'] else 'changed')
    linked.append((name,row['status'],row['expected_SHA256'],row['actual_SHA256'],row['disposition'],target,delivered,result))
assert len(original)==10562
table('original-9932.tsv','path event frozen original disposition target installed result',linked)
print('original paths',dict(Counter(r[-1] for r in linked)))
for group in ['materials-lib','research','video']:
    paths=[p for p in original if p.startswith(POOL+'workspace/'+group+'/') and p not in frozen]
    assert paths and all(p in full for p in paths)
    print(group,len(paths),'retained;',sum(full[p]==original[p] for p in paths),'byte-identical')
assets=[]
for line in git(meta['sha']+':packaging/hashes/assets.sha256').decode().splitlines():
    if not line or line.startswith('#'): continue
    want,src=line.split('  ',1)
    if src.startswith('vendor/'): target='resources/'+src.removeprefix('vendor/')
    else:
        assert src.startswith('packaging/assets-src/')
        rel=src.removeprefix('packaging/assets-src/')
        target=('resources/app.asar.unpacked/' if rel.startswith('vendor/') else 'resources/')+rel
    assert want==full.get(target),src
    assets.append((src,target,want))
assert len(assets)==22971
print('all locked assets', len(assets), 'deployed paths',len(set(a[1] for a in assets)))
