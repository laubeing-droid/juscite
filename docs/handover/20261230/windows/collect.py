"""Read the Windows artifacts without opening the application or running any of their files.
Pass the root of the downloaded artifacts, a new destination, run number and full source SHA.
The last argument is the encrypted installer archive's SHA-256.
Only verified checksums, relative filenames, gate metadata and allowlisted fields leave the runner.
"""
import csv
import gzip
import hashlib
import json
import re
import sys
from pathlib import Path
sys.path.insert(0, str(Path('tools').resolve()))
from delivery_audit import inventory, ROOT, POOL

src, out = map(Path, sys.argv[1:3])
run, sha = sys.argv[3:5]
assert re.fullmatch('[0-9]+', run) and re.fullmatch('[0-9a-f]{40}', sha)
out.mkdir(parents=True, exist_ok=False)


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def save(file, data):
    (out / file).write_text(json.dumps(data, indent=2, ensure_ascii=False)+'\n', encoding='utf8')


def tsv(directory, name):
    [file] = directory.rglob('results.tsv')
    with file.open(encoding='utf-8-sig') as f:
        rows = list(csv.DictReader(f, delimiter='\t'))
    assert rows and len(rows) == len(set(r['gate'] for r in rows))
    with (out / name).open('x', encoding='utf8', newline='') as receipt:
        writer = csv.writer(receipt, delimiter='\t', lineterminator='\n')
        writer.writerow(['gate','status','seconds'])
        for row in rows:
            assert row['status'] in {'PASS','FAIL','ENV_LIMIT','NOT_RUN'}
            assert re.fullmatch(r'[\w .#():/=+&-]{1,160}', row['gate'])
            assert float(row['seconds'].replace(',', '.')) >= 0
            writer.writerow([row['gate'], row['status'], row['seconds']])
    return file.parent, {r['gate']:r['status'] for r in rows}, rows


def receipt(kind, job):
    folder = src / kind
    meta = json.loads((folder / 'receipt.json').read_bytes())
    files = inventory(folder / 'payload.txt')
    assert meta == dict(sha=sha, run=run, attempt='1', version='0.9.0', platform='win32-x64',
                        stack=digest(Path('tools/stack-lock.json')), job=job, count=len(files),
                        inventory=digest(folder / 'payload.txt'))
    save(kind+'.json', meta)
    return files


def log(directory, label):
    path = directory / (re.sub('[^A-Za-z0-9._-]', '_', label)+'.log')
    return path.read_text(encoding='utf-8-sig',errors='replace') if path.is_file() else ''


files = receipt('reference','reference')
assert files == receipt('candidate','package')
for name in files:
    if (re.search(r'(?i)(?:^|/)(?:\.env|\.npmrc|\.ssh|\.aws|userData|credentials\.json|secrets\.json|case-data|case-files|私有案卷|案件样例)(?:/|$)',name)
        or re.search(r'(?i)\.(?:db|sqlite|sqlite3|pfx|key|log)$',name)):
        raise ValueError('Unexpected private path type')
logs, gates, rows = tsv(src / ('win-gates-package-logs-'+run), 'gates.tsv')
ui, probes, _ = tsv(src / ('win-gates-probes-logs-'+run), 'probes.tsv')
checks = {}
for label in ['verify.ps1 independent Windows reference','ZIP independent Windows reference','nsis silent install',
              'installed full file comparison','installed overwrite file comparison','nsis no residual install files',
              'nsis silent uninstall','installed lawyer recovery','installed business UI and exported files']:
    assert gates[label]=='PASS',label
for sub in ['installed','overwrite']:
    observed=inventory(logs/sub/'payload.txt')
    checks[sub+'_uninstaller_sha256']=observed.pop('Uninstall Juscite.exe')
    assert observed==files
    checks[sub]=json.loads((logs/sub/'delta.json').read_text())
    assert checks[sub]=={'missing':[],'mismatched':[],'unexpected':[]}
# Separate the legacy range from all other shipped bytes.
fixed = inventory('tools/integrity-hashes.txt')
assert digest(Path('tools/integrity-hashes.txt'))=='16de1967a78fac3290bf14b01369264ae5caa0c57f95ac11f513f33dac3c649f'
scope={p:h for p,h in files.items() if p in fixed or p.startswith((ROOT+'dist/',POOL,ROOT+'dsh-shims/'))}
assert scope == inventory(logs/'regenerated'/'integrity-hashes.regenerated.txt')
assert 'resources/elevate.exe' not in files
for rel in ['document/THIRD-PARTY-NOTICES.md','anonymizer-runtime/packages/engine/lib/rules-store.mjs',
            'anonymizer-runtime/dsh-bundle/vendor/packages/engine/lib/rules-store.mjs']:
    assert files['resources/'+rel] == digest(Path('packaging/assets-src')/rel)
checks['baseline']=re.findall(r'\d+ hash failures \(\d+ missing, \d+ mismatched, \d+ unexpected\) of \d+ baseline \(\d+ hashed\)', log(logs,'verify.ps1 baseline'))
checks['failures']=[r['gate'] for r in rows if r['status']=='FAIL']
checks['lifecycle']={r['gate']:re.findall(r'(?:remaining|appdataLeak|alive|owner|timeout|exit|install_exit|exeLeft)=(?:\d+|True|False)', r['note']) for r in rows if r['gate'].startswith(('nsis ','cold-start '))}
checks['B10']=re.findall(r'^(PASS|FAIL) ([A-Z]\d+) ',log(logs,'probe-b10-licenses'),re.M)
# Preserve only component names, license identifiers and known failure reasons.
checks['license_issues']={}
for line in log(logs,'probe-b10-licenses').splitlines():
    m=re.fullmatch(r'FAIL ([A-Z]\d+) (.*)',line)
    if not m: continue
    key,detail=m.groups()
    published=re.findall(r'"name":"([@a-zA-Z0-9._/+\-]{1,130})","issue":"([A-Za-z0-9. /_()+:\-]{1,140})"',detail)
    if published:
        checks['license_issues'][key]=published
    else:
        checks['license_issues'][key]=re.findall(r'(?:\.tools/node_modules 不存在|@officecli/officecli license 漂移|asar 包数异常：\d+|asar 扫描失败|\b\d+ != \d+|app.asar 不存在|site-packages 不存在|[a-zA-Z0-9_-]+ audit total != 0)',detail)
checks['installed_privacy']=re.findall(r'^RESULT \d+/\d+ PASS; \d+ FAIL',log(logs,'installed privacy rules'),re.M)
checks['ui']={}
for name in probes:
    hits = re.findall(r'(?:\[PASS\] b2-a4-threadops \(\d+s\)|started=\d+ failed=\d+ skipped=\d+ elapsed=\d+ms|b6-g6-rich-copy checks=\d+ pass=\d+ fail=\d+|S7p?-(?:word|wps)-paste|REGDB_E_CLASSNOTREG|[a-zA-Z0-9_-]+: ALL PASS \(\d+ checks\)|probe-148-backup-assets PASS \d+/\d+|ABSORB P\d+ \d+/\d+)', log(ui,name))
    if hits: checks['ui'][name]=hits
data=json.loads((logs/'lawyer/lawyer-result.json').read_text(encoding='utf-8-sig'))
doc=logs/'lawyer/lawyer-opinion.docx'
assert data['syntheticOnly'] and digest(doc)==data['deliverySha256'] and data['bytes']==doc.stat().st_size
assert data['restoredRevision']==4 and len(set(p['pid'] for p in data['phases']))==2
assert all(p['plugins']>=9 and p['exitCode']==0 for p in data['phases'])
assert re.fullmatch('[0-9a-f]{64}',data['sourceSha256'])
checks['lawyer']={k:data[k] for k in ['sourceSha256','deliverySha256','bytes','restoredRevision']}
checks['lawyer']['phases']=[{k:int(p[k]) for k in ['plugins','pid','exitCode','elapsedMs']} for p in data['phases']]
business=log(logs,'installed business UI and exported files')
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
[sealed] = (src/('Juscite-internal-test-'+run)).rglob('Juscite-test.7z')
checks['encrypted_sha256']=digest(sealed)
assert checks['encrypted_sha256']==sys.argv[5]
save('checks.json', checks)
(out/'payload.txt.gz').write_bytes(gzip.compress((src/'reference'/'payload.txt').read_bytes(),mtime=0))
print('::notice::verified', run,len(files),'files, encrypted archive',checks['encrypted_sha256'])
