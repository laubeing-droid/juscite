"""Read the two pinned #191 declarations and the Windows receipt. Writes only to a fresh temporary directory."""
import csv, gzip, hashlib, io, json, os, re, subprocess, tarfile, tempfile
from pathlib import Path

old, main = '3cdf0d85', '3729575b'
notice = 'packaging/THIRD-PARTY-NOTICES.md'
asset = 'packaging/assets-src/document/THIRD-PARTY-NOTICES.md'
gen = 'packaging/scripts/gen-notices.mjs'
root = Path(tempfile.mkdtemp(prefix='jc-191-notices-'))
print(root, flush=True)

def run(*args):
    return subprocess.check_output(args)

def source(rev, path):
    return run('git', 'show', rev+':'+path)

def sha(b):
    return hashlib.sha256(b).hexdigest()

def rows(text):
    return [(n, parts[1] if len(parts)==6 else '', *parts[-4:])
            for n, line in enumerate(text.splitlines(), 1) if re.match(r'^\| \d+ \|',line)
            for parts in [[x.strip() for x in line.strip('|').split('|')]]]

def changed_lines(x,y):
    a,b=x.splitlines(keepends=True),y.splitlines(keepends=True)
    assert len(a)==len(b)
    return [i for i,p in enumerate(zip(a,b),1) if p[0]!=p[1]]

base=run('git','merge-base',old,main).decode().strip()
stats={'base':base, 'node':run('node','-v').decode().strip(), 'source':{}, 'generation':{}}
windows=gzip.decompress(source(main,'docs/handover/20261230/windows/52697442911/payload.txt.gz'))
payload={n:s for s,n in (l.split('  ',1) for l in windows.decode().splitlines())}
stats.update(windows_run='52697442911',payload_sha256=sha(windows),payload_entries=len(payload))
for rev in [base[:8],old,'12b0c57f','e17a39ce',main]:
    text=source(rev,notice)
    assert text==source(rev,asset)
    stats['source'][rev]=dict(identical_documents=True,sha256=sha(text),rows=len(rows(text.decode())),
        flint=b'## 12. ' in text,shell=b'## 13. ' in text)
assert payload['resources/document/THIRD-PARTY-NOTICES.md']==stats['source'][main]['sha256']
assert source(old,gen).splitlines(True)[201:208]==source(main,gen).splitlines(True)[203:210]
assert source(old,notice).splitlines(True)[154:161]==source(main,notice).splitlines(True)[220:227]
stats['section13_identical']=True
for rev in [old,main]:
    work=root/rev
    work.mkdir()
    archive=subprocess.Popen(['git','archive',rev,gen,'packaging/pip-wheels','packaging/anonymizer-runtime-lock.json'],stdout=subprocess.PIPE)
    with tarfile.open(mode='r|',fileobj=archive.stdout) as bundle:
        bundle.extractall(work,filter='data')
    assert archive.wait()==0
    checks=[]
    for _ in range(2):
        run('node',str(work/gen))
        result=(work/notice).read_bytes()
        assert result==(work/asset).read_bytes()
        diffs=changed_lines(source(rev,notice),result)
        assert diffs==([3] if rev==old else [])
        checks.append(dict(sha256=sha(result),changed_lines_vs_git=diffs,identical_documents=True))
    stats['generation'][rev]=checks

original=rows(source(old,notice).decode())
current=rows(source(main,notice).decode())
prior={r[2:] for r in rows(source(base,notice).decode())}
mapped={r[2:]:r for r in current if '/' not in r[1]}
assert len(mapped)==len(original)==69
assert len(current)==142
assert {r[1] for r in current}=={n.removeprefix('out/renderer/pip-wheels/') for n in payload
    if n.startswith('out/renderer/pip-wheels/') and n.endswith('.whl')}
for r in current:
    assert sha((root/main/'packaging/pip-wheels'/r[1]).read_bytes())==payload['out/renderer/pip-wheels/'+r[1]]
with (root/'wip-wheels.tsv').open('w',encoding='utf-8',newline='') as f:
    w=csv.writer(f,delimiter='\t',lineterminator='\n')
    w.writerow(['old_line','main_line','new_vs_base','filename','name','version','license','url'])
    for n,_,*fields in original:
        counter=mapped[tuple(fields)]
        assert (root/old/'packaging/pip-wheels'/counter[1]).read_bytes()==(root/main/'packaging/pip-wheels'/counter[1]).read_bytes()
        w.writerow([n,counter[0],tuple(fields) not in prior,*counter[1:]])
stats['wheel_rows']=dict(wip_covered=len(original),new_vs_base=sum(r[2:] not in prior for r in original),
                         current_windows_match=len(current))

flint='resources/mcp/flint-chart-mcp/'
files={p[len(flint):]:v for p,v in payload.items() if p.startswith(flint)}
pkgs=[n for n in files if re.fullmatch(r'(?:node_modules/(?:@[^/]+/)?[^/]+/)+package.json',n)]
assert len(pkgs)==196
for path,checksum in files.items():
    local=Path('packaging/assets-src/mcp/flint-chart-mcp')/path
    assert local.is_file() and sha(local.read_bytes())==checksum, path
stats['flint']=dict(identical_files=len(files),top_level=sum(n.count('node_modules/')==1 for n in pkgs),
                    nested=sum(n.count('node_modules/')>1 for n in pkgs))
assert stats['flint']['top_level']==184
stage='packaging/scripts/stage-shell-deps.mjs'
for path in [stage,'shell-source/tsconfig.node.json','shell-source/package-lock.json']:
    assert Path(path).read_bytes()==source(main,path)
run('node','shell-source/node_modules/typescript/bin/tsc','-p','shell-source/tsconfig.node.json','--outDir',str(root/'out'))
staged=run('node','--input-type=module','-e',"""
import {stageShellDeps} from './packaging/scripts/stage-shell-deps.mjs';
import {resolve} from 'node:path';
console.log(JSON.stringify(await stageShellDeps({
  outRoot:resolve(process.argv[1],'out'), shellNm:resolve('shell-source/node_modules'),
  nmDir:resolve(process.argv[1],'node_modules')
})));
""", str(root))
stats['stage']=json.loads(staged)
lock=json.loads(source(main,'shell-source/package-lock.json'))['packages']
stats['shell']={}
for name in stats['stage']['staged']:
    key='node_modules/'+name
    p=root/key
    pkg=json.loads((p/'package.json').read_bytes())
    assert all(pkg[k]==lock[key][k] for k in ('version','license'))
    [license_file]=list(p.glob('LICENSE*'))
    assert license_file.read_bytes()==(Path('shell-source')/key/license_file.name).read_bytes()
    stats['shell'][name]=dict(version=pkg['version'],license=pkg['license'],file=license_file.name,
                              sha256=sha(license_file.read_bytes()))
prefix='resources/app.asar.unpacked/node_modules/node-pty/'
pty=root/'node_modules/node-pty'
files={p.relative_to(pty).as_posix():sha(p.read_bytes()) for p in pty.rglob('*') if p.is_file()}
assert files=={p[len(prefix):]:v for p,v in payload.items() if p.startswith(prefix)}
stats['node_pty_windows_identical_files']=len(files)
(root/'receipt.json').write_text(json.dumps(stats,indent=2)+'\n')
print('OK')
