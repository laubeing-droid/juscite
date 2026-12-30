"""Inspect WIP and the exact main tree using Git objects, without checking them out."""
import json
import re
import subprocess


def git(*args):
    return subprocess.check_output(['git', *args]).decode()


def show(rev, path):
    return git('show', rev + ':' + path)


old = '7a72899bef2489b6631c230c794ba045b85de7e7'
main = '3729575bdd325ca2a72d96c48b3a2e2c3a630507'
fix = '06a370f6e3b1d480dcded98931438261c4d213c2'
base = git('merge-base', old, main).strip()
print('merge-base', base)
print('unique WIP commits', git('rev-list', main + '..' + old).strip())
paths = git('diff', '--name-only', base, old).splitlines()
print('WIP lines added and deleted, by file')
print(git('diff', '--numstat', base, old), end='')
print('File equality to WIP (Git bytes)')
for p in paths:
    print(p, '06a370f6', show(old,p) == show(fix,p), '3729575b', show(old,p) == show(main,p))
probe = 'probes/probe-210-sidebar-squeeze.mjs'
for rev in [old, main]:
    lines = show(rev, probe).splitlines(keepends=True)
    checks = re.findall(r"\bcheck\('([^']+)'", ''.join(lines))
    print(rev[:8], len(checks), 'checks', ', '.join(checks))
print('probe tail identical from slots wait through end', show(old,probe).splitlines(True)[299:] == show(main,probe).splitlines(True)[305:])
print('manifest row identical', show(old,'probes/manifest.json').splitlines(True)[836:847] == show(main,'probes/manifest.json').splitlines(True)[836:847])
guard = 'shell-source/src/renderer/src/components/chat/Sidebar.squeeze-guard.test.ts'
print('component test expect counts', [block.count('expect(') for block in show(main, guard).split('  it(')[1:]])
print('shell-source and probes changes after Windows run 52697442911', git('diff', '--name-only', '13ebeb39', main, '--', 'shell-source', 'probes').splitlines())
w = 'docs/handover/20261230/windows/52697442911/'
records = json.loads(show(main,w+'checks.json'))['ui']
for line in show(main,w+'probes.tsv').splitlines():
    if '210' in line.split('\t')[0]:
        print(line, records[line.split('\t')[0]])
