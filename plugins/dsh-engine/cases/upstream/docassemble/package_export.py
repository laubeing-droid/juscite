"""Adapted from jhpyle/docassemble 1.10.18 webapp/files/savedfile.py, MIT.
Selected project files and declared metadata replace SavedFile, current_project and online lookups.
Only ZIP members are handled, never extract to client-controlled paths.
"""
import base64
import io
import json
import stat
import zipfile

LIMIT = 8 * 1024 * 1024
ROOT = "docassemble-project/"


def make_package_dir(selected_files, author_info, declared_dependencies):
    manifest = dict(author=author_info, dependencies=declared_dependencies)
    yield "project.json", json.dumps(manifest, ensure_ascii=False, indent=2).encode()
    for f in selected_files:
        yield f["path"], base64.b64decode(f["base64"], validate=True)


def make_package_zip(data):
    out = io.BytesIO()
    with zipfile.ZipFile(out, compression=zipfile.ZIP_DEFLATED, mode="w") as zf:
        for name, content in make_package_dir(data["files"], data["author"], data["dependencies"]):
            zinfo = zipfile.ZipInfo(ROOT + name)
            zinfo.compress_type = zipfile.ZIP_DEFLATED
            zinfo.external_attr = 0o644 << 16
            zf.writestr(zinfo, content)
    return {"base64": base64.b64encode(out.getvalue()).decode()}


def read_package(data):
    files, meta, names = [], {}, set()
    size = 0
    with zipfile.ZipFile(io.BytesIO(base64.b64decode(data["base64"], validate=True))) as zf:
        if len(zf.filelist) > 256:
            raise ValueError("压缩包文件过多")
        for entry in zf.infolist():
            path = entry.orig_filename
            if "\\" in path or ":" in path or "\0" in path or any(p in ("", ".", "..") for p in path.rstrip("/").split("/")):
                raise ValueError("压缩包路径无效")
            if stat.S_ISLNK(entry.external_attr >> 16):
                raise ValueError("拒绝链接")
            if entry.is_dir():
                continue
            name = path.removeprefix(ROOT)
            if name.casefold() in names:
                raise ValueError("重复文件")
            names.add(name.casefold())
            size += entry.file_size
            if size > LIMIT or entry.file_size > LIMIT // 2:
                raise ValueError("解包大小超限")
            content = zf.read(entry)
            if name == "project.json":
                meta = json.loads(content.decode())
            else:
                files.append(dict(path=name, base64=base64.b64encode(content).decode()))
    return dict(files=files, author=meta.get("author", ""), dependencies=meta.get("dependencies", []))
