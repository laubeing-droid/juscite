"""Run from the tested repo with python3 /path/to/candidate/trace.py. Read-only inputs."""
import csv, hashlib, io, json, sys
from subprocess import check_output
from pathlib import Path
from collections import Counter
sys.path.insert(0,str(Path('tools').resolve()))
from delivery_audit import inventory,changes,POOL,ROOT
d=Path(__file__).resolve().parent
full=inventory(d/'payload.txt')
frozen=inventory('tools/integrity-hashes.txt')
assert hashlib.sha256(Path('tools/integrity-hashes.txt').read_bytes()).hexdigest()=='16de1967a78fac3290bf14b01369264ae5caa0c57f95ac11f513f33dac3c649f'
tablepath=d.parent/'52535576924/path-proof.tsv'
blob=tablepath.read_bytes() if tablepath.is_file() else check_output(['git','show','b9baef3e894654455c9de5cdb6a7deb6a59cbae1:proof-52535576924.tsv'])
assert hashlib.sha256(blob).hexdigest()=='ffaf52faa32e32cc1249dec5ce2eec6a8c1123cb3b32e228e06d6f76192a4090'
proof=list(csv.DictReader(io.StringIO(blob.decode()),delimiter='\t',quoting=csv.QUOTE_NONE))
original=frozen.copy()
for row in proof:
 name=row['path']
 assert frozen.get(name,'')==row['expected_SHA256']
 if row['actual_SHA256']:original[name]=row['actual_SHA256']
 else:del original[name]
assert len(original)==10562
if (tablepath.parent/'observed.txt').is_file():assert inventory(tablepath.parent/'observed.txt')==original
for role in ['reference','candidate']:
 meta=json.loads((d/(role+'.json')).read_text())
 raw=(d/'payload.txt').read_bytes()
 assert hashlib.sha256(raw).hexdigest()==meta['inventory']=='1d7774429ad2320c75c3f402a11c2be2b49847ce5f53cef30e5e077ebc78368d'
 assert len(full)==meta['count']==73440 and meta['platform']=='win32-x64'
 assert meta['job']=={'reference':'reference','candidate':'package'}[role]
 assert meta['sha']=='2883c6f51dc5b7c68e50c8e25c284735796f55cf' and meta['run']=='52612841899'
 assert hashlib.sha256(check_output(['git','show',meta['sha']+':tools/stack-lock.json'])).hexdigest()==meta['stack']
trees=(ROOT+'dist/',POOL,ROOT+'dsh-shims/')
fixed={n for n in frozen if not n.startswith(trees)}
assert len(fixed)==6 and fixed<=full.keys()
current={p:h for p,h in full.items() if p.startswith(trees) or p in fixed}
def moved(path):
 return path.replace(POOL+'knowledge/upstream/MemOS/',POOL+'knowledge/mem/')
def table(name,columns,rows):
 with (d/name).open('w',encoding='utf8',newline='') as f:
  out=csv.writer(f,delimiter='\t',quoting=csv.QUOTE_NONE,quotechar=None,lineterminator='\n')
  out.writerow(columns)
  out.writerows(rows)
delta=list(changes(frozen,current))
print('original freeze vs verified Windows',len(frozen),len(current),len(frozen.keys()&current.keys()),Counter(r[0] for r in delta))
table('frozen-vs-installed.tsv',['status','path','frozen','installed','same_digest_paths','source_or_next_owner','historical_context'],((a,b,c,e,f,moved(h),g) for a,b,c,e,f,g,h in delta))
assert len(proof)==9932
links=[]
for r in proof:
 p=r['path']
 assert frozen.get(p,'')==r['expected_SHA256'] and original.get(p,'')==r['actual_SHA256']
 dest=moved(r['candidate_or_retained_path'])
 if dest==POOL+'cases/viz/build-client.mjs':
  assert dest not in full
  client=POOL+'cases/viz/client.js'
  assert full[client]==hashlib.sha256(Path('plugins/dsh-engine/cases/viz/client.js').read_bytes()).hexdigest()
  assert Path('plugins/dsh-engine/cases/viz/build-client.mjs').is_file()
  r['disposition']+=' / 01cb9c99 build script excluded, packaged output in target column'
  dest=client
 h=full.get(dest,'')
 status='retired' if not dest else 'absent' if not h else 'same frozen bytes' if h==r['expected_SHA256'] else 'same observed bytes' if h==r['observed_destination_SHA256'] else 'changed'
 if 'build script excluded' in r['disposition']:status='build-time only, output verified'
 links.append((p,r['status'],r['expected_SHA256'],r['actual_SHA256'],r['disposition'],dest,h,status))
print('trace to installed',Counter(r[-1] for r in links))
table('original-9932-to-installed.tsv',['path','event','frozen','observed','disposition','target','installed','status'],links)
resolved={moved(p):h for p,h in original.items()}
assert len(resolved)==len(original)
evolution=list(changes(resolved,current))
print('changes after 7fde0b33 using MemOS relocation',Counter(r[0] for r in evolution))
table('after-original-run.tsv',['status','path_after_move','observed','installed','peers','context','source'],evolution)
for folder in ['materials-lib','research','video']:
 prefix=POOL+'workspace/'+folder+'/'
 new=[p for p in original if p.startswith(prefix) and p not in frozen]
 print(folder,len(new),sum(full.get(p)==original[p] for p in new),'same as observed')
 assert new and all(p in full for p in new)
assert not any(r[-1]=='absent' for r in links)

assets=[]
for line in Path('packaging/hashes/assets.sha256').read_text().splitlines():
 if not line or line.startswith('#'):continue
 want,src=line.split('  ',1)
 if src.startswith('vendor/'):target='resources/'+src.removeprefix('vendor/')
 else:
  assert src.startswith('packaging/assets-src/')
  suffix=src.removeprefix('packaging/assets-src/')
  target=('resources/app.asar.unpacked/' if suffix.startswith('vendor/') else 'resources/')+suffix
 assets.append((src,target,want,full.get(target,'')))
table('asset-proof.tsv',['original','target','expected','installed'],assets)
print('source asset paths, distinct deployed paths, differing items',len(assets),len(set(x[1] for x in assets)),sum(x[2]!=x[3] for x in assets))
assert len(assets)==22971 and all(x[2]==x[3] for x in assets)
# Verify shipped changes against Git objects (no dependency on the working tree).
sources=[]
for status,path,old,new,peers,reason,hint in evolution:
 if path.startswith(POOL) and new:
  source=path.removeprefix(ROOT)
  obj=check_output(['git','show',meta['sha']+':'+source])
  assert hashlib.sha256(obj).hexdigest()==new,source
  sources.append((path,status,new,source))
table('shipped-source.tsv',['target','event','installed_equal_to_git','git_path'],sources)
print('deployed sources verified against the product commit',len(sources),Counter(r[1] for r in sources))
