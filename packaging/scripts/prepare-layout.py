"""Explicit Windows x64 setup for PPStructureV3. Usage: py prepare-layout.py NEW_DIRECTORY."""
import json
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import tarfile
import tempfile
from urllib.request import urlopen


def prepare(home):
    root = Path(__file__).resolve().parents[2]
    lock = json.loads((root / "plugins/dsh-engine/workspace/video/layout.lock.json").read_text("utf-8"))
    home.mkdir(parents=True, exist_ok=False)
    env = home / "venv"
    flags = subprocess.CREATE_NO_WINDOW
    subprocess.run(["uv", "venv", "--python", lock["python"], str(env)], check=True, creationflags=flags)
    packages = lock["packages"]
    subprocess.run(["uv", "pip", "install", "--python", str(env / "Scripts/python.exe"),
                    "--only-binary", ":all:", lock["wheel"],
                    "paddleocr[doc-parser]==" + packages["paddleocr"], "paddlex==" + packages["paddlex"],
                    "nvidia-cudnn-cu12==" + packages["nvidia-cudnn-cu12"]], check=True, creationflags=flags)

    required = {"inference.json", "inference.pdiparams", "inference.yml"}
    for name in lock["models"].values():
        target = home / "models" / name
        target.mkdir(parents=True)
        print(name, flush=True)
        with tempfile.TemporaryFile(dir=home) as temp:
            with urlopen(lock["source"].format(name=name), timeout=180) as stream:
                shutil.copyfileobj(stream, temp)
            temp.seek(0)
            with tarfile.open(fileobj=temp) as archive:
                for member in archive:
                    filename = PurePosixPath(member.name).name
                    if member.isfile() and filename in required:
                        with archive.extractfile(member) as src, (target / filename).open("xb") as dest:
                            shutil.copyfileobj(src, dest)
        if not all((target / key).is_file() for key in required):
            raise RuntimeError(f"Incomplete local model: {name}")
    print(f"Set JUSCITE_LAYOUT_HOME={home} for this deployment. GPU checked at job start.")


if __name__ == "__main__":
    prepare(Path(sys.argv[1]).resolve())
