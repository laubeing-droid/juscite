"""Read-only analysis for fixed CI runs. Print only gate status and build paths."""
from pathlib import Path
import hashlib,sys,csv,json,collections
sys.path.insert(0, str(Path('tools').resolve()))
from delivery_audit import inventory, POOL
root=Path(sys.argv[1])
def notice(message):
    print('::notice::'+str(message).replace('%','%25').replace('\n',' ').replace('\r',' ')[:1200])
for log in sorted(root.glob('*/results.tsv')):
    rows=list(csv.DictReader(log.open(encoding='utf-8-sig'), delimiter='\t'))
    notice((log.parent.name, collections.Counter(r['status'] for r in rows),
        [(r['gate'],r['status'],r['seconds']) for r in rows if r['status']!='PASS' or r['gate'].startswith(('installed ', 'nsis ', 'cold-start ', 'probe-213','gates-five'))]))
for log in sorted(root.glob('*/gate.ps1_-Steps_all.log')):
    for ln in log.read_text(encoding='utf-8-sig',errors='replace').splitlines():
        if 'B9X-REPACK-OK' in ln or 'asar size out of band:' in ln:notice((log.parent.name,ln[:175]))
manifests={}
for directory in sorted(root.glob('*/payload.txt')):
    meta=json.loads(directory.with_name('receipt.json').read_text())
    assert hashlib.sha256(directory.read_bytes()).hexdigest()==meta['inventory']
    data=inventory(directory)
    assert len(data)==meta['count']
    manifests[directory.parent.name]=data
    notice((directory.parent.name,meta))
    notice((directory.parent.name,'renderer assets',sum('/out/renderer/dsh/docs/' in p for p in data)))
if len(manifests)>1:
    baseline=next(iter(manifests))
    for k,b in list(manifests.items())[1:]:
        a=manifests[baseline]
        removed=sorted(a.keys()-b.keys())
        added=sorted(b.keys()-a.keys())
        changed=sorted(p for p in b.keys()&a.keys() if a[p]!=b[p])
        notice((baseline,k,'removed',len(removed),'changed',len(changed),'added',len(added)))
        for label,paths in [('missing',removed),('content',changed),('new',added)]:
            distinct=[s.removeprefix(POOL) for s in paths if not s.startswith(POOL+'skills/casework-assets/')]
            notice((label,len(distinct),distinct[:18]))
