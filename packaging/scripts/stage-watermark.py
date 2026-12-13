"""Stage only the six Windows CPython 3.11 wheels for video and PDF processing."""
import argparse
import shutil
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
WHEELS = (
    'lxml-6.2.1-cp311-cp311-win_amd64.whl',
    'numpy-2.4.6-cp311-cp311-win_amd64.whl',
    'opencv_python_headless-5.0.0.93-cp37-abi3-win_amd64.whl',
    'packaging-26.4-py3-none-any.whl',
    'pikepdf-10.11.0-cp311-cp311-win_amd64.whl',
    'pillow-13.0.0-cp311-cp311-win_amd64.whl',
)


def stage(wheels, resources):
    parent = resources / 'watermark'
    parent.mkdir(parents=True, exist_ok=True)
    target = parent / 'py311-site'
    previous = parent / '.py311-site.previous'
    if previous.exists() and not target.exists():
        previous.rename(target)
    with tempfile.TemporaryDirectory(prefix='.stage-', dir=parent) as temp:
        incoming = Path(temp) / 'py311-site'
        incoming.mkdir()
        for name in WHEELS:
            with ZipFile(wheels / name) as archive:
                if not any('.dist-info/' in path and 'LICENSE' in path for path in archive.namelist()):
                    raise ValueError('Missing bundled license: ' + name)
                # These wheels contain only import roots and dist-info, no install-time scripts.
                for entry in archive.infolist():
                    parts = entry.filename.split('/')
                    if (not parts[0] or '..' in parts or ':' in entry.filename or
                            '\\' in entry.filename or parts[0].endswith('.data')):
                        raise ValueError('Unexpected wheel layout: ' + name)
                    if not entry.is_dir() and (incoming / entry.filename).exists():
                        raise ValueError('Overlapping wheel files: ' + entry.filename)
                    archive.extract(entry, incoming)
        # Both renames stay on the same volume. Leave the old tree intact on extraction failure.
        if previous.exists():
            shutil.rmtree(previous)
        if target.exists():
            target.rename(previous)
        try:
            incoming.rename(target)
        except OSError:
            if previous.exists():
                previous.rename(target)
            raise
        if previous.exists():
            shutil.rmtree(previous)
    print('Watermark dependencies staged:', len(WHEELS), 'wheels at', target)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--wheels', type=Path, default=ROOT / 'pip-wheels')
    parser.add_argument('--resources', type=Path, default=ROOT / 'out' / 'app-dir' / 'resources')
    args = parser.parse_args()
    if sys.version_info[:2] != (3, 11) or sys.platform != 'win32' or sys.maxsize < 2**32:
        parser.error('Use the bundled Windows x64 Python 3.11 interpreter')
    stage(args.wheels, args.resources)

