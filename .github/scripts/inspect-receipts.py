"""Confirm historical reproduction and the effect of shell build deduplication."""
from pathlib import Path
import hashlib,sys,csv,json,collections
sys.path.insert(0,str(Path('tools').resolve()))
from delivery_audit import inventory
root=Path(sys.argv[1])
def delta(a,b):
    return dict(expected=len(a),actual=len(b),hashed=len(a.keys()&b.keys()),missing=len(a.keys()-b.keys()),
                changed=sum(a[i]!=b[i] for i in a.keys()&b.keys()),extra=len(b.keys()-a.keys()))
def show(label, value):
    print('::notice::'+label+' '+json.dumps(value))
observed={}
for name in ['old','rerun']:
    folder=root/name
    observed[name]=inventory(next(folder.rglob('integrity-hashes.regenerated.txt')))
    show(name,delta(inventory('tools/integrity-hashes.txt'),observed[name]))
    rows=csv.DictReader(next(folder.rglob('results.tsv')).open(encoding='utf-8-sig'),delimiter='\t')
    summary=[(r['gate'],r['status'],r['seconds']) for r in rows]
    show(name,summary)
show('historical observations',delta(observed['old'],observed['rerun']))
def load(name):
    d=root/name
    meta=json.loads((d/'receipt.json').read_text())
    assert hashlib.sha256((d/'payload.txt').read_bytes()).hexdigest()==meta['inventory']
    return inventory(d/'payload.txt')
show('first pair',delta(load('firstReference'),load('firstCandidate')))
show('deduplicated build',delta(load('repairedReference'),load('optimizedReference')))
a,b=load('firstReference'),load('firstCandidate')
show('candidate-only path and SHA256',[(p,b[p]) for p in sorted(b.keys()-a.keys())[:5]])
