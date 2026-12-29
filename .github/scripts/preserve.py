"""Assemble the reference receipt only after comparing independent artifacts."""
import hashlib,json,re,sys,os,csv
from pathlib import Path
sys.path.insert(0,str(Path('tools').resolve()))
from delivery_audit import inventory
src=Path(os.environ['RUNNER_TEMP'])/'evidence'
out=Path('windows-reference')/os.environ['PINNED_RUN']
out.mkdir(parents=True,exist_ok=False)
def copy_receipt(kind, job):
 folder=src/kind
 meta=json.loads((folder/'receipt.json').read_bytes())
 raw=(folder/'payload.txt').read_bytes()
 files=inventory(folder/'payload.txt')
 assert meta['inventory']==hashlib.sha256(raw).hexdigest()
 assert meta['job']==job and meta['run']==os.environ['PINNED_RUN']
 assert meta['sha']==os.environ['PINNED_SHA'] and meta['attempt']=='1' and meta['platform']=='win32-x64'
 assert meta['count']==len(files) and meta['version']=='0.9.0'
 assert set(meta)=={'inventory','count','job','run','sha','attempt','platform','version','stack'}
 (out/(kind+'.json')).write_bytes((folder/'receipt.json').read_bytes())
 return meta,files
ref,files=copy_receipt('reference','reference')
pkg,build=copy_receipt('candidate','package')
assert ref['stack']==pkg['stack'] and files==build
assert 'resources/elevate.exe' not in files
assert sum(x.endswith('feature_extraction_audio_spectrogram_transformer.js') and '/knowledge/mem/' in x for x in files)==1
assert sum(x.endswith(('runtime-optimization-record-container-entry.ts','runtime-optimization-record-container-entry.js')) and '/knowledge/mem/' in x for x in files)==2
for name in files:
 if re.search(r'(?i)(?:^|/)(?:\.env|\.npmrc|\.ssh|\.aws|userData|credentials\.json|secrets\.json|case-data|case-files|私有案卷|案件样例)(?:/|$)',name) or re.search(r'(?i)\.(?:db|sqlite|sqlite3|pfx|key|log)$',name):
  raise ValueError('Unexpected private path type')
logs=next((src/'logs').rglob('results.tsv')).parent
rows=list(csv.DictReader((logs/'results.tsv').open(encoding='utf-8-sig'),delimiter='\t'))
gates={r['gate']:r['status'] for r in rows}
for label in ['verify.ps1 independent Windows reference','ZIP independent Windows reference','nsis silent install','installed full file comparison','installed overwrite file comparison','nsis no residual install files','nsis silent uninstall']:
 assert gates[label]=='PASS',label
for sub in ['installed','overwrite']:
 observed=inventory(logs/sub/'payload.txt')
 uninstaller=observed.pop('Uninstall Juscite.exe')
 assert observed==files
 print('::notice::'+sub+' uninstaller '+uninstaller)
before=inventory(src/'long'/'payload.txt')
root='resources/app.asar.unpacked/juscite/plugins/dsh-engine/knowledge/'
def subset(m,dir):
 return {k.removeprefix(root+dir):v for k,v in m.items() if k.startswith(root+dir)}
first,second=subset(before,'upstream/MemOS/'),subset(files,'mem/')
assert first==second and len(first)>2500
print('::notice::'+str(len(first))+' MemOS files individually verified before and after move')
(out/'payload.txt').write_bytes((src/'reference'/'payload.txt').read_bytes())
with (out/'gates.tsv').open('w',newline='') as f:
 writer=csv.writer(f,delimiter='\t')
 writer.writerow(['gate','status','seconds'])
 writer.writerows((r['gate'],r['status'],r['seconds']) for r in rows)
print('::notice::Verified',ref)
business=(logs/'installed_business_UI_and_exported_files.log').read_text(encoding='utf-8-sig')
passed=re.findall(r'^PASS \[([A-Za-z0-9_-]+)\]',business,re.M)
counts={k:int(v) for k,v in re.findall(r'^((?:REACHED|NOT_RUN)_[A-Z0-9_]+)=(\d+)',business,re.M)}
method_ids=re.findall(r'^CALCULATOR_XLSX ([a-z0-9._-]+) ',business,re.M)
widths=re.findall(r'^S165_SPLITTERS=(\[[0-9,\[\]]{1,160})$',business,re.M)
if gates.get('installed business UI and exported files')=='PASS':
 assert 'PROBE-CANDIDATE-BUSINESS-UI: ALL PASS (94 checks)' in business
 assert len(set(passed))==len(passed)==94 and len(set(method_ids))==44
 assert all(v==0 for k,v in counts.items() if k.startswith('NOT_RUN'))
 assert len(widths)==1 and all(r[1]>r[0] and r[1]==r[2] and r[3:]==[1]*5 for r in json.loads(widths[0])[1:])
proof={'status':gates['installed business UI and exported files'],'passed':passed,'counters':counts,'methods':method_ids,'splitters':list(map(json.loads,widths))}
(out/'business.json').write_text(json.dumps(proof,indent=2)+'\n')
