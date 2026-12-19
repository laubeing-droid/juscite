"""Adapted from jhpyle/docassemble 1.10.18 webapp/files/savedfile.py, MIT.
Selected project files and declared metadata replace SavedFile, current_project and online lookups.
Only ZIP members are handled, never extract to client-controlled paths.

P13-W130: build_package_zip / PACKAGE_SKELETON transcribe the pure generation
core of develop/views.py create_package (same upstream license; source record in
plugins/dsh-engine/PROVENANCE.md and upstream/docassemble/SOURCE.md). Flask user,
SavedFile and online lookups are replaced by explicit packageName/author/files;
nothing is pip-installed, published to PyPI/GitHub or extracted to client paths.
"""
import base64
import datetime
import io
import json
import os
import re
import shutil
import stat
import tempfile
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


# ── P13-W130（U0332）：playground 包生成段纯生成核转录（develop/views.py
#    create_package，:4864 起 270 行；去掉 Flask/WTForms/SavedFile/当前用户）。
#    目录布局保原 docassemble 包结构：docassemble-<pkg>/docassemble/<pkg>/...
#    输入 files 的相对路径只允许落在五目录（questions/templates/static/
#    sources/modules）与顶层骨架文件集合内；其余一律 invalid_package_path。

_GITIGNORE = """\
__pycache__/
*.py[cod]
*$py.class
.mypy_cache/
.dmypy.json
dmypy.json
*.egg-info/
.installed.cfg
*.egg
.vscode
*~
.#*
en
.history/
.idea
.dir-locals.el
.flake8
*.swp
.DS_Store
.envrc
.env
.venv
env/
venv/
ENV/
env.bak/
venv.bak/
.Python
build/
develop-eggs/
dist/
downloads/
eggs/
.eggs/
lib/
lib64/
parts/
sdist/
var/
wheels/
share/python-wheels/
"""

PACKAGE_SKELETON = {
    "version": "0.0.1",
    "directories": ["questions", "templates", "static", "sources", "modules"],
    "skeleton_files": [".gitignore", "README.md", "LICENSE", "setup.py", "setup.cfg",
                       "MANIFEST.in", "pyproject.toml"],
    "readmes": {
        "questions": "# Questions directory\n\nPut your interview YAML files in this directory.\n",
        "templates": "# Template directory\n\nIf you want to use templates for document assembly, put them in this directory.\n",
        "static": "# Static file directory\n\nIf you want to make files available in the web app, put them in\nthis directory.\n",
        "sources": "# Sources directory\n\nThis directory is used to store word translation files,\nmachine learning training files, and other sources of data.\n",
        "modules": "# Modules directory\n\nPut your Python modules in this directory.\n",
    },
    "gitignore": _GITIGNORE,
    "description": "A docassemble extension.",
    "url": "https://docassemble.org",
    "build_system": {
        "requires": ["setuptools>=80.9.0"],
        "build-backend": "setuptools.build_meta",
    },
}

_PACKAGE_NAME_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]*$")
_MIT_BODY = """\
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
"""


def _author_fields(author):
    if isinstance(author, str):
        name, email = author.strip(), ""
    elif isinstance(author, dict):
        name = str(author.get("name") or "").strip()
        email = str(author.get("email") or "").strip()
    else:
        name, email = "", ""
    if not name:
        raise ValueError("invalid_author")
    return name, email


def _toml_string(value):
    return json.dumps(str(value), ensure_ascii=False)


def _skeleton_defaults(package_name, author_name, author_email):
    """模板文本取 views.py create_package 原文（占位符换成显式作者/包名）。"""
    readme = "# docassemble." + package_name + "\n\nA docassemble extension.\n\n## Author\n\n" \
        + (author_name + " <" + author_email + ">" if author_email else author_name) + "\n"
    license_text = "The MIT License (MIT)\n\nCopyright (c) " + str(datetime.datetime.now().year) \
        + " " + author_name + "\n\n" + _MIT_BODY
    manifestin = (
        "include README.md\n"
        "graft docassemble/" + package_name + "/data\n"
        "recursive-exclude * *.egg-info\n"
        "recursive-exclude .git *\n"
        "recursive-exclude venv *\n"
        "recursive-exclude .github *\n"
        "recursive-exclude .pytest_cache *\n"
        "recursive-exclude .vscode *\n"
        "recursive-exclude build *\n"
        "recursive-exclude dist *\n"
        "recursive-exclude * __pycache__\n"
        "recursive-exclude * *.pyc\n"
        "recursive-exclude * *.pyo\n"
        "recursive-exclude * *.orig\n"
        "recursive-exclude * *~\n"
        "recursive-exclude * *.bak\n"
        "recursive-exclude * *.swp\n"
    )
    setupcfg = "[metadata]\nlong_description = file: README.md\n"
    setuppy = """\
import os
import sys
from setuptools import setup, find_namespace_packages
from fnmatch import fnmatchcase
from distutils2.util import convert_path

standard_exclude = ('*.pyc', '*~', '.*', '*.bak', '*.swp*')
standard_exclude_directories = ('.*', 'CVS', '_darcs', os.path.join('.', 'build'), os.path.join('.', 'dist'), 'EGG-INFO', '*.egg-info')
def find_package_data(where='.', package='', exclude=standard_exclude, exclude_directories=standard_exclude_directories):
    out = {}
    stack = [(convert_path(where), '', package)]
    while stack:
        where, prefix, package = stack.pop(0)
        for name in os.listdir(where):
            fn = os.path.join(where, name)
            if os.path.isdir(fn):
                bad_name = False
                for pattern in exclude_directories:
                    if (fnmatchcase(name, pattern)
                        or fn.lower() == pattern.lower()):
                        bad_name = True
                        break
                if bad_name:
                    continue
                if os.path.isfile(os.path.join(fn, '__init__.py')):
                    if not package:
                        new_package = name
                    else:
                        new_package = package + '.' + name
                        stack.append((fn, '', new_package))
                else:
                    stack.append((fn, prefix + name + os.path.sep, package))
            else:
                bad_name = False
                for pattern in exclude:
                    if (fnmatchcase(name, pattern)
                        or fn.lower() == pattern.lower()):
                        bad_name = True
                        break
                if bad_name:
                    continue
                out.setdefault(package, []).append(prefix+name)
    return out

""" + "setup(name='docassemble." + package_name + "',\n" + """\
      version='0.0.1',
      description=('A docassemble extension.'),
      long_description=""" + repr(readme) + """,
      long_description_content_type='text/markdown',
      author=""" + repr(author_name) + """,
      author_email=""" + repr(author_email) + """,
      license='MIT',
      url='https://docassemble.org',
      packages=find_namespace_packages(),
      zip_safe = False,
      package_data=find_package_data(where=os.path.join('docassemble', '""" + package_name + """', ''), package='docassemble.""" + package_name + """'),
     )
"""
    pyproject = (
        "[build-system]\n"
        "requires = [" + _toml_string(PACKAGE_SKELETON["build_system"]["requires"][0]) + "]\n"
        "build-backend = " + _toml_string(PACKAGE_SKELETON["build_system"]["build-backend"]) + "\n\n"
        "[project]\n"
        "name = " + _toml_string("docassemble." + package_name) + "\n"
        "version = " + _toml_string(PACKAGE_SKELETON["version"]) + "\n"
        "description = " + _toml_string(PACKAGE_SKELETON["description"]) + "\n"
        "readme = \"README.md\"\n"
        "authors = [\n"
        "    { name = " + _toml_string(author_name) + ", email = " + _toml_string(author_email) + " },\n"
        "]\n"
        "license = \"MIT\"\n"
        "license-files = [\"LICENSE\"]\n\n"
        "[project.urls]\n"
        "Homepage = " + _toml_string(PACKAGE_SKELETON["url"]) + "\n\n"
        "[tool.setuptools.packages.find]\n"
        "where = [\".\"]\n"
    )
    initpy = '__version__ = "0.0.1"\n'
    questionfiletext = """\
---
metadata:
  title: I am the title of the application
  short title: Mobile title
  description: |
    Insert description of question file here.
  authors:
    - name: """ + author_name + """
      organization:
  revision_date: """ + datetime.date.today().isoformat() + """
---
mandatory: True
code: |
  user_done
---
question: |
  % if user_doing_well:
  Good to hear it!
  % else:
  Sorry to hear that!
  % endif
sets: user_done
buttons:
  - Exit: exit
  - Restart: restart
---
question: Are you doing well today?
yesno: user_doing_well
...
"""
    objectfile = """\
# This is a Python module in which you can write your own Python code,
# if you want to.
#
# Include this module in a docassemble interview by writing:
# ---
# modules:
#   - docassemble.""" + package_name + """.objects
# ---
#
# Then you can do things like:
# ---
# objects:
#   - favorite_fruit: Fruit
# ---
# mandatory: True
# question: |
#   When I eat some ${ favorite_fruit.name },
#   I think, "${ favorite_fruit.eat() }"
# ---
# question: What is the best fruit?
# fields:
#   - Fruit Name: favorite_fruit.name
# ---
from docassemble.base.util import DAObject


class Fruit(DAObject):

    def eat(self):
        return "Yum, that " + self.name + " was good!"
"""
    defaults = {
        ".gitignore": PACKAGE_SKELETON["gitignore"],
        "README.md": readme,
        "LICENSE": license_text,
        "setup.py": setuppy,
        "setup.cfg": setupcfg,
        "MANIFEST.in": manifestin,
        "pyproject.toml": pyproject,
        "docassemble/" + package_name + "/__init__.py": initpy,
        "docassemble/" + package_name + "/objects.py": objectfile,
        "docassemble/" + package_name + "/data/questions/questions.yml": questionfiletext,
        "docassemble/" + package_name + "/data/templates/README.md": PACKAGE_SKELETON["readmes"]["templates"],
        "docassemble/" + package_name + "/data/static/README.md": PACKAGE_SKELETON["readmes"]["static"],
        "docassemble/" + package_name + "/data/sources/README.md": PACKAGE_SKELETON["readmes"]["sources"],
        "docassemble/" + package_name + "/modules/README.md": PACKAGE_SKELETON["readmes"]["modules"],
    }
    if not PACKAGE_SKELETON["readmes"]["questions"]:
        raise ValueError("invalid_skeleton")
    return defaults


def _package_target(package_name, rel):
    if not isinstance(rel, str) or not rel or len(rel) > 240:
        raise ValueError("invalid_package_path")
    if "\\" in rel or ":" in rel or "\x00" in rel or rel.startswith("/"):
        raise ValueError("invalid_package_path")
    if any(ord(ch) < 32 for ch in rel):
        raise ValueError("invalid_package_path")
    parts = rel.split("/")
    if any(part in ("", ".", "..") for part in parts):
        raise ValueError("invalid_package_path")
    if len(parts) == 1:
        if parts[0] in PACKAGE_SKELETON["skeleton_files"]:
            return parts[0]
        raise ValueError("invalid_package_path")
    root = parts[0]
    if root not in PACKAGE_SKELETON["directories"]:
        raise ValueError("invalid_package_path")
    rest = "/".join(parts[1:])
    if root == "modules":
        return "docassemble/" + package_name + "/modules/" + rest
    return "docassemble/" + package_name + "/data/" + root + "/" + rest


def build_package_zip(data):
    """生成结构完整的 docassemble 项目 ZIP（纯生成，不安装/不发布/不联网）。

    输入 {packageName, author, files: {相对路径: str|bytes|None}}；files 的路径必须
    落在骨架目录（questions/templates/static/sources/modules）或顶层骨架文件
    集合内。任一越目录路径/非法内容抛 ValueError（invalid_package_path / …）；
    任一写入失败抛错且 finally 清临时目录，不返回残包；files 中值为 None 记为
    缺件，返回 (None, 缺件列表)；全部成功返回 (完整 ZIP bytes, [])。
    """
    if not isinstance(data, dict):
        raise ValueError("invalid_package_data")
    package_name = data.get("packageName")
    if not isinstance(package_name, str) or not _PACKAGE_NAME_RE.match(package_name) or len(package_name) > 80:
        raise ValueError("invalid_package_name")
    author_name, author_email = _author_fields(data.get("author"))
    files = data.get("files")
    if files is None:
        files = {}
    if not isinstance(files, dict):
        raise ValueError("invalid_package_files")
    tempdir = tempfile.mkdtemp(prefix="docassemble-package-")
    try:
        packagedir = os.path.join(tempdir, "docassemble-" + package_name)
        defaults = _skeleton_defaults(package_name, author_name, author_email)
        for rel in sorted(defaults):
            full = os.path.join(packagedir, *rel.split("/"))
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "w", encoding="utf-8", newline="\n") as handler:
                handler.write(defaults[rel])
        missing = []
        seen = set()
        for rel in sorted(files):
            target = _package_target(package_name, rel)
            content = files[rel]
            if content is None:
                missing.append(rel)
                continue
            if isinstance(content, str):
                payload = content.encode("utf-8")
            elif isinstance(content, (bytes, bytearray)):
                payload = bytes(content)
            else:
                raise ValueError("invalid_package_file")
            if target in seen:
                raise ValueError("invalid_package_path")
            seen.add(target)
            full = os.path.join(packagedir, *target.split("/"))
            base = os.path.abspath(packagedir) + os.sep
            if not os.path.abspath(full).startswith(base):
                raise ValueError("invalid_package_path")
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "wb") as handler:
                handler.write(payload)
        if missing:
            return (None, sorted(missing))
        out = io.BytesIO()
        with zipfile.ZipFile(out, compression=zipfile.ZIP_DEFLATED, mode="w") as zf:
            for root, dirs, names in os.walk(packagedir):
                dirs.sort()
                for name in sorted(names):
                    filename = os.path.join(root, name)
                    archive = os.path.relpath(filename, tempdir).replace(os.sep, "/")
                    info = zipfile.ZipInfo(archive)
                    info.compress_type = zipfile.ZIP_DEFLATED
                    info.external_attr = 0o644 << 16
                    with open(filename, "rb") as handler:
                        zf.writestr(info, handler.read())
        return (out.getvalue(), [])
    finally:
        shutil.rmtree(tempdir, ignore_errors=True)
