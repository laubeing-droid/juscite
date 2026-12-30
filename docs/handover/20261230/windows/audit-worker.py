"""Confirm release-critical worker bytes against the installed file inventory."""
import gzip
import hashlib
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from subprocess import check_output

sys.path.insert(0,str(Path('tools').resolve()))
from delivery_audit import inventory, POOL
with TemporaryDirectory() as tmp:
    payload = Path(tmp)/'payload'
    payload.write_bytes(gzip.decompress((Path(sys.argv[1])/'payload.txt.gz').read_bytes()))
    full = inventory(payload)
worker = 'workspace/vendor/doc-worker-deps/'
files = [worker + path for path in ('UPSTREAM.md', 'mammoth/LICENSE', 'mammoth/lib/xml/xmldom.js',
    'mammoth/package.json', 'adm-zip/LICENSE', 'adm-zip/package.json', 'adm-zip/adm-zip.js')]
files.append('workspace/infra/privacy/helpers.js')
for rel in files:
    raw = check_output(['git','show',sys.argv[2]+':plugins/dsh-engine/'+rel])
    assert hashlib.sha256(raw).hexdigest() == full[POOL+rel],rel
    print(full[POOL+rel], rel)
