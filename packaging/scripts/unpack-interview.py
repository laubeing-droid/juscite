"""Unpack the approved Win64 interview closure without installing or running setup."""
import hashlib
import json
import shutil
import sys
import tarfile
import zipfile
from pathlib import Path

sources, packages, target = map(Path, sys.argv[1:])
site = target / 'site'
pure = {'docassemble-pattern': 'docassemble_pattern', 'pylatex': 'pylatex', 'docopt': 'docopt.py', 'titlecase': 'titlecase'}


def copy(src, root, name):
    if any(c in name for c in ':\\') or any(part in ('', '..', '.') for part in name.split('/')):
        raise ValueError(name)
    file = root / name
    file.parent.mkdir(exist_ok=True, parents=True)
    with file.open('xb') as out:
        shutil.copyfileobj(src, out)


xlsx = [
    {'name': 'et_xmlfile', 'file': 'et_xmlfile-2.0.0-py3-none-any.whl',
     'sha256': '7a91720bc756843502c3b7504c77b8fe44217c85c537d85037f0f536151b2caa'},
    {'name': 'openpyxl', 'file': 'openpyxl-3.1.5-py2.py3-none-any.whl',
     'sha256': '5282c12b107bffeef825f4617dc029afaf41d0ea60823bbb665ef3079dc79de2'},
]
for item in json.loads((sources / 'sources.json').read_text('utf8')) + xlsx:
    archive = (packages.parent if item in xlsx else packages) / item['file']
    pkg = item['name']
    if hashlib.sha256(archive.read_bytes()).hexdigest() != item['sha256']:
        raise ValueError(archive)
    if pkg in pure:
        with tarfile.open(archive) as tar:
            for entry in tar:
                if not entry.isfile():
                    continue
                name = entry.name.split('/', 1)[1]
                if name.split('/')[0] == pure[pkg]:
                    copy(tar.extractfile(entry), site, name)
                elif name.lower().startswith(('license', 'copying', 'notice', 'authors', 'pkg-info')):
                    copy(tar.extractfile(entry), target / 'licenses' / pkg, name)
        continue
    with zipfile.ZipFile(archive) as z:
        for entry in z.infolist():
            if entry.is_dir():
                continue
            name = entry.filename
            if name.split('/')[0].endswith('.data'):
                parts = name.split('/', 2)
                if parts[1] not in ('purelib', 'platlib'):
                    continue
                name = parts[2]
            with z.open(entry) as stream:
                copy(stream, target if pkg == 'cpython' else site, name)
shutil.copytree(sources / 'licenses', target / 'licenses', dirs_exist_ok=True)
english = site / 'docassemble_pattern/text/en/__init__.py'
english.write_bytes(english.read_bytes().replace(b'from docassemble_pattern.text.en import wordnet', b''))
shutil.copytree(sources / 'questions', target / 'questions')
for name in ['sources.json', 'requirements.txt', 'SOURCE.md', '.gitattributes']:
    shutil.copyfile(sources / name, target / name)
shutil.copytree(sources / 'upstream', target / 'upstream')
(target / 'python312._pth').write_bytes(b'python312.zip\n.\nsite\nupstream\n')


vector = site / 'docassemble_pattern/vector'
dll = vector / 'svm/windows/libsvm-3.22/libsvm.dll'
dll.parent.mkdir(parents=True, exist_ok=True)
shutil.copyfile(sources / 'libsvm.dll', dll)
module = vector / '__init__.py'
code = module.read_bytes()
start = code.index(b'            try:',code.index(b'if self._type == CLASSIFICATION and probability:\n'))
end = code.index(b'        if self._type == CLASSIFICATION:',start)
module.write_bytes(code[:start] + b'            return Probabilities(self, defaultdict(float, ((H3[label], w) for label, w in zip(M.get_labels(), p[2][0], strict=True))))\n' + code[end:])
