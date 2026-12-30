"""Join audit advisories to exact package locations in the installed tree."""
import csv
import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parent
base = 'resources/app.asar.unpacked/juscite'
with Path(sys.argv[1]).open(encoding='utf8') as fp:
    packages = {(r['root'], r['key']): r for r in csv.DictReader(fp, delimiter='\t')}
writer = csv.writer(sys.stdout, delimiter='\t', lineterminator='\n')
writer.writerow('scope name severity location version evidence sha256'.split())
for scope, prefix in [('runtime', base), ('memos', base+'/plugins/dsh-engine/knowledge/mem')]:
    table = json.loads((root/'post'/f'{scope}.json').read_text())['vulnerabilities']
    for name, row in table.items():
        for path in row['nodes']:
            data = packages.get((prefix, path), {})
            writer.writerow([scope, name, row['severity'], prefix+'/'+path, data.get('version','-'),
                             data.get('evidence','no loose manifest'), data.get('sha256','-')])
