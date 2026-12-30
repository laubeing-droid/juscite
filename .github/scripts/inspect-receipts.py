"""Read completed Windows CI logs without rerunning code from the archive."""
import csv, hashlib, json, re, sys
from pathlib import Path

root = Path(sys.argv[1])
out = next(root.rglob('results.tsv')).parent


def notice(key, data):
    print('::notice::' + key + ' ' + json.dumps(data, ensure_ascii=False).replace('%', '%25'))


rows = list(csv.DictReader((out / 'results.tsv').open(encoding='utf-8-sig'), delimiter='\t'))
notice('results', [(r['gate'], r['status'], r['seconds']) for r in rows])
checks = {}
errors = {}
for row in rows:
    label = row['gate']
    file = out / (re.sub(r'[^A-Za-z0-9._-]', '_', label) + '.log')
    if not file.is_file():
        if label.startswith(('nsis ', 'cold-start ')):
            checks[label] = re.findall(r'(?:remaining|appdataLeak|alive|owner|timeout|exit|install_exit|exeLeft)=(?:\d+|True|False)', row['note'])
        continue
    text = file.read_text(encoding='utf-8-sig', errors='replace')
    tokens = re.findall(r'(?:[0-9]+ hash failures \([0-9]+ missing, [0-9]+ mismatched, [0-9]+ unexpected\) of [0-9]+ baseline \([0-9]+ hashed\)|\[PASS\] b2-a4-threadops \(\d+s\)|\[packaged import\] [a-z-]+|NSIS uninstaller SHA-256 [a-f0-9]{64}|(?:integrity hashes verified|Installed payload verified|ZIP verified against Windows reference): [0-9]+ files|Juscite-[a-zA-Z0-9.\-]+ sha256 [0-9a-f]{64})', text)
    if tokens:
        checks[label] = tokens
    if row['status'] == 'FAIL' and label.startswith(('installed ', 'ZIP ', 'verify.ps1 independent')):
        # Only synthetic fixtures from installed-product probes. No system or network traces.
        lines = [line.strip()[:280] for line in text.splitlines()
                 if re.search(r'(?:AssertionError|TypeError|TimeoutError|Error:|Error \[|waiting for (?:getBy|locator)|(?:probe-(?:installed-lawyer|candidate-[a-z-]+)|candidate-product-rig)\.mjs:\d+|^[0-9]+ !== [0-9]+|^\[FAIL\])', line)
                 and not re.search(r'(?i)(?:token|cookie|password|bearer|api.?key|auth|headers|https?://|secret)', line)]
        errors[label] = lines[:8]
notice('checks', checks)
notice('failures', errors)
lawyer = out / 'lawyer/lawyer-result.json'
if lawyer.is_file():
    data = json.loads(lawyer.read_text())
    doc = (out / 'lawyer/lawyer-opinion.docx').read_bytes()
    assert data['syntheticOnly'] and hashlib.sha256(doc).hexdigest() == data['deliverySha256']
    notice('synthetic recovery', {k: data[k] for k in ['phases', 'restoredRevision', 'sourceSha256', 'deliverySha256', 'bytes']})
for folder in ['installed', 'overwrite']:
    d = out / folder
    if not (d/'delta.json').exists():
        continue
    delta = json.loads((d/'delta.json').read_text())
    notice(folder + ' counts',{key: len(v) for key,v in delta.items()})
    notice(folder + ' sample',{key: [(len(p),p) for p in v[:6]] for key,v in delta.items()})
    manifest = (d/'payload.txt').read_text().splitlines()
    for file in delta['missing'][:3]:
        found=[line.split('  ',1)[1] for line in manifest if line.split('  ',1)[1].lower()==file.lower()]
        if found:
            notice('case',found)
for name in ['installed_lawyer_recovery', 'installed_business_UI_and_exported_files']:
    log = out / (name+'.log')
    if log.exists():
        msg=log.read_text(encoding='utf-8-sig',errors='replace')
        notice('UI '+name, [s.strip()[:250] for s in msg.splitlines() if re.search(r'intercepts pointer events|Timeout \d+ms|locator resolved to|element is (?:visible|not visible)|(?:PROBE-CANDIDATE-BUSINESS-UI: )\d+ FAILED|unexpected value|strict mode violation',s) and not re.search(r'(?i)(?:token|cookie|password|bearer|api.?key|auth|headers|https?://|secret)',s)][:8])
for name in ['shell-source_vitest_run', 'probe-health', 'absorb_P13-W183', 'app-dir_business_UI', 'app-dir_14_to_9', 'app-dir_lawyer_workflow']:
    file = out / (name + '.log')
    if not file.is_file():
        continue
    text = re.sub(r'\x1b\[[0-9;]*m','',file.read_text(encoding='utf-8-sig', errors='replace'))
    lines = [s.strip()[:270] for s in text.splitlines() if re.search(r'FAIL|^Error:|\.test\.ts[: ]|AssertionError|expected |Test Files|Tests  |PROBE-CANDIDATE-BUSINESS-UI:|waiting for (?:locator|getBy)|\.mjs:\d+:[0-9]+\)?$',s)
             and not re.search(r'(?i)(?:token|cookie|password|bearer|api.?key|auth|headers|https?://|secret)',s)]
    if lines:
        notice(name,lines[-11:])
for name in ['app-dir_business_UI', 'installed_business_UI_and_exported_files']:
    file = out / (name + '.log')
    if file.is_file():
        text = re.sub(r'\x1b\[[0-9;]*m','',file.read_text(encoding='utf-8-sig',errors='replace'))
        notice('business results',re.findall(r'^(?:PASS|FAIL) \[[a-z0-9A-Z_-]+\]', text,re.M))
        info=re.findall(r'^(?:CALCULATOR_BUTTONS=\[.{1,300}\]|(?:REACHED|NOT_RUN)_[A-Z0-9_]+=\d+|PROBE-CANDIDATE-BUSINESS-UI: .+)', text, re.M)
        notice('business totals',info)
        trace=[line.strip()[:260] for line in text.splitlines() if re.search(r'(?:strict mode violation|Timeout \d+ms|waiting for (?:getBy|locator)|AssertionError|Error:|probe-candidate-business-ui.mjs:\d+)',line)
             and not re.search(r'(?i)(?:token|cookie|password|bearer|api.?key|auth|headers|https?://|secret)',line)]
        notice('business trace',trace[-8:])
