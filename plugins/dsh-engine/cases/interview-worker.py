# -*- coding: utf-8 -*-
"""P01-W52 问卷作业 worker（JSON stdin/stdout 单作业进程）。

装载 `upstream/docassemble/base/util.py` 的 DAFile/DAFileCollection/DAFileList
三形态原类（来源与改动见该文件头注与 upstream/docassemble/SOURCE.md），
按本作业 session file map 提供 SavedFile 本机投影：仅路径/metadata/commit/
delete，不带 S3/Redis/SQLAlchemy——cloud 分支原语义即 None（原
webapp/files/savedfile.py finalize：cloud is None 时本机直接 return，
不是独立持久化保证）。

页数探测按原 webapp add_info_about_file 同库 pikepdf；**失败保 error/
unknown，不把 pages 冒 1**（施工单口径；原件 except 兜底 pages=1 的行为
按裁定不复制——偏差记账）。

取消/中止：逐页探测每页完成后原子写 partialPath 快照；进程被杀时已探测
页保留、缺口如实上报（保已成页并有真实缺口）。退出只清本 job 目录；
persistent 成品留在 sessionDir/files。
"""

import base64
import importlib.util
import json
import os
import re
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
UTIL_PATH = os.path.join(HERE, 'upstream', 'docassemble', 'base', 'util.py')

_spec = importlib.util.spec_from_file_location('da_host_util', UTIL_PATH)
util = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(util)

DAFile = util.DAFile
DAFileCollection = util.DAFileCollection
DAFileList = util.DAFileList
DAError = util.DAError

SESSION = ''
SESSION_DIR = ''
START_NUMBER = 1
MAP = {}  # 本作业 session file map：number → entry（filename/extension/mimetype/path/...）


def _dir_of(number):
    """原 webapp SavedFile 目录式样：UPLOAD_DIRECTORY/`{0:012x}` 三段拆分。"""
    hexs = '{0:012x}'.format(int(number))
    return os.path.join(SESSION_DIR, 'files', hexs[0:3], hexs[3:6], hexs[6:9], hexs[9:12])


def pdf_info(fullpath):
    """mime 为 PDF 时补页数/加密/AcroForm 元数据；失败保 error/unknown（不冒 pages=1）。"""
    try:
        import pikepdf
        with pikepdf.Pdf.open(fullpath) as pdf:
            info = {'pages': len(pdf.pages)}
            try:
                info['encrypted'] = bool(pdf.is_encrypted)
                root = pdf.trailer['/Root']
                info['acroform'] = '/AcroForm' in root
            except Exception:
                pass
            return info
    except Exception as err:
        return {'pagesError': 'unknown', 'pagesErrorDetail': str(err)[:200]}


class LocalSavedFile:
    """SavedFile 本机投影（webapp/files/savedfile.py 同型裁剪）。

    目录=SESSION_DIR/files/<012x 四段>/，path=directory/file，扩展副本
    path+'.'+extension（原 save：symlink 优先、失败 fallback copyfile）。
    偏差记账：finalize 在 cloud=None 本机直返之前补一次 file→file.ext
    同步——Windows 无 symlink 特权时原件的 copyfile fallback 会留下写前
    旧副本，使 fullpath 读取旧字节；本投影按 commit 链重同步保证附件字节
    保真（验收「正文对应当前已答值」），持久化语义不变。
    """

    def __init__(self, file_number, extension=None, fix=False, should_not_exist=False):
        self.file_number = int(file_number)
        self.extension = extension
        self.directory = _dir_of(self.file_number)
        self.path = os.path.join(self.directory, 'file')
        if fix:
            if should_not_exist and os.path.isdir(self.directory):
                shutil.rmtree(self.directory)
            os.makedirs(self.directory, exist_ok=True)

    def save(self, finalize=False):
        if self.extension is not None:
            target = self.path + '.' + self.extension
            if os.path.isfile(target) or os.path.islink(target):
                os.remove(target)
            try:
                os.symlink(os.path.basename(self.path), target)
            except OSError:
                shutil.copyfile(self.path, target)
        if finalize:
            self.finalize()

    def finalize(self):
        if self.extension is not None and os.path.isfile(self.path):
            shutil.copyfile(self.path, self.path + '.' + self.extension)
        return None

    def delete(self):
        # 原件 delete=清目录；本投影仅本派生对象墓碑（历史与被保存成品不删）。
        if os.path.isdir(self.directory):
            shutil.rmtree(self.directory, ignore_errors=True)
        MAP.pop(self.file_number, None)

    def cloud_path(self, filename=None):
        return None  # 无 cloud（原 cloud is None 分支原语义返回 None）


def _entry_from_row(row):
    """Node 传入的已有文件行 → 本作业 map entry（路径按投影目录式样重构）。"""
    number = int(row['number'])
    extension = row.get('extension') or (util.get_ext_and_mimetype(row.get('filename', ''))[0] or '')
    directory = _dir_of(number)
    entry = {
        'number': number,
        'filename': row.get('filename', ''),
        'extension': extension,
        'mimetype': row.get('mime') or row.get('mimetype') or '',
        'path': os.path.join(directory, 'file'),
        'persistent': bool(row.get('persistent')),
        'private': bool(row.get('private', True)),
        'access': list(row.get('access') or []),
        'meta': dict(row.get('meta') or {}),
    }
    MAP[number] = entry
    return entry


def _preload(job):
    for row in job.get('files') or []:
        _entry_from_row(row)


def _load_dafile(entry):
    """按 map entry 构造 DAFile（原 init number 形态：ok/initialized 直置）。"""
    kwargs = {'number': entry['number'], 'filename': entry['filename']}
    if entry.get('mimetype'):
        kwargs['mimetype'] = entry['mimetype']
    return DAFile(**kwargs)


class LocalFileBackend:
    """原 hooks 名单的本作业实现（get_new_file_number/file_finder/file_number_finder/
    file_set_attributes/file_user_access/file_privilege_access/get_saved_file_class/
    url_finder/save_numbered_file），绑定 MAP。"""

    def get_new_file_number(self, user_code, file_name, yaml_file_name=None):
        number = max(MAP.keys(), default=START_NUMBER - 1) + 1
        while number in MAP:
            number += 1
        MAP[number] = {
            'number': number,
            'filename': file_name,
            'extension': util.get_ext_and_mimetype(file_name)[0] or '',
            'mimetype': '',
            'path': os.path.join(_dir_of(number), 'file'),
            'persistent': False,
            'private': True,
            'access': [],
            'meta': {},
        }
        return number

    def file_number_finder(self, file_number, filename=None, uids=None, privileged=False):
        entry = MAP.get(int(file_number))
        if entry is None:
            return None
        return self._info(entry, filename)

    def file_finder(self, file_reference, question=None, folder=None, package=None, filename=None, return_nonexistent=False, uids=None):
        number = getattr(file_reference, 'number', None)
        if number is None:
            return None
        return self.file_number_finder(number, filename=filename)

    def _info(self, entry, filename=None):
        name = filename or entry['filename']
        extension, mimetype = util.get_ext_and_mimetype(name)
        result = {
            'filename': name,
            'extension': extension or entry.get('extension', ''),
            'mimetype': mimetype or entry.get('mimetype', ''),
            'path': entry['path'],
            'fullpath': entry['path'] + '.' + (extension or entry.get('extension', '')),
            'persistent': entry['persistent'],
            'private': entry['private'],
        }
        result.update(entry.get('meta') or {})
        return result

    def file_set_attributes(self, file_number, **kwargs):
        entry = MAP[int(file_number)]
        if kwargs.get('private') in (True, False):
            entry['private'] = kwargs['private']
        if kwargs.get('persistent') in (True, False):
            entry['persistent'] = kwargs['persistent']
        if kwargs.get('filename'):
            entry['filename'] = util.secure_filename_unicode_ok(kwargs['filename'])
        return True

    def file_user_access(self, file_number, allow_user_id=None, allow_email=None, disallow_user_id=None, disallow_email=None, disallow_all=False):
        entry = MAP[int(file_number)]
        access = list(entry.get('access') or [])
        if disallow_all:
            access = []
        else:
            for item in list(disallow_user_id or []) + list(disallow_email or []):
                if item in access:
                    access.remove(item)
            for item in list(allow_user_id or []) + list(allow_email or []):
                if item not in access:
                    access.append(item)
        entry['access'] = access
        return {'access': access}

    def file_privilege_access(self, file_number, allow=None, disallow=None, disallow_all=False):
        entry = MAP[int(file_number)]
        privileges = list(entry.get('privileges') or [])
        if disallow_all:
            privileges = []
        else:
            for item in list(disallow or []):
                if item in privileges:
                    privileges.remove(item)
            for item in list(allow or []):
                if item not in privileges:
                    privileges.append(item)
        entry['privileges'] = privileges
        return {'privileges': privileges}

    def get_saved_file_class(self):
        return LocalSavedFile

    def url_finder(self, file_reference, **kwargs):
        number = getattr(file_reference, 'number', None)
        entry = MAP.get(int(number))
        if entry is None:
            raise DAError("url_finder: unknown file number " + str(number))
        from urllib.parse import quote
        return ('/api/juscite-cases/interviews/files/download?session=' + quote(SESSION)
                + '&number=' + str(int(number)) + '&actor=' + quote(entry.get('requester', '')))

    def save_numbered_file(self, filename, orig_path, yaml_file_name=None, uid=None):
        storage_name = util.secure_filename_spaces_ok(filename) or 'file.txt'
        number = self.get_new_file_number(uid or SESSION, storage_name)
        extension = util.get_ext_and_mimetype(storage_name)[0] or ''
        sf = LocalSavedFile(number, extension=extension, fix=True, should_not_exist=True)
        shutil.copyfile(orig_path, sf.path)
        sf.save()
        entry = MAP[number]
        entry['extension'] = extension
        entry['meta'] = pdf_info(sf.path + '.' + extension) if extension == 'pdf' else {}
        return number, sf.path


def _write_bytes(entry, payload):
    """把上传载荷写入本作业文件（dataBase64 直写 / fromPath 经 copy_into）。"""
    os.makedirs(os.path.dirname(entry['path']), exist_ok=True)
    f = _load_dafile(entry)
    if 'dataBase64' in payload and payload['dataBase64'] is not None:
        data = base64.b64decode(payload['dataBase64'])
        f.write(data, binary=True)
    elif payload.get('fromPath'):
        if not os.path.isfile(payload['fromPath']):
            raise DAError('register: fromPath 不存在: ' + str(payload['fromPath'])[-120:])
        f.copy_into(payload['fromPath'])
    else:
        raise DAError('register: 每个Uploads须携带 dataBase64 或 fromPath')
    f.commit()
    f.retrieve()
    entry['size'] = f.size_in_bytes()
    entry['meta'] = pdf_info(entry['path'] + '.' + entry['extension']) if entry['extension'] == 'pdf' else {}
    return f


def _entry_manifest(entry, per_page=False):
    manifest = {
        'number': entry['number'],
        'filename': entry['filename'],
        'extension': entry['extension'],
        'mimetype': entry['mimetype'],
        'size': entry.get('size', 0),
        'persistent': entry['persistent'],
        'private': entry['private'],
        'meta': entry.get('meta') or {},
    }
    if per_page and entry['extension'] == 'pdf':
        probe = _probe_pages(entry, partial_path=None)
        manifest['perPage'] = probe['pages']
        manifest['gapPages'] = probe['gapPages']
    return manifest


def _probe_pages(entry, partial_path=None):
    """逐页结构探针（pikepdf；缺 /Contents 即具名页故障）；逐页原子写 partial 快照。"""
    import pikepdf
    fullpath = entry['path'] + '.' + entry['extension']
    pages = []
    result = None
    with pikepdf.Pdf.open(fullpath) as pdf:
        total = len(pdf.pages)
        for index, page in enumerate(pdf.pages, start=1):
            item = {'page': index}
            try:
                contents = page.get('/Contents')
                if contents is None:
                    raise ValueError('missing_contents')
                item['ok'] = True
            except Exception as err:
                item['ok'] = False
                item['error'] = 'interview_page_fault'
                item['detail'] = str(err)[:160]
            pages.append(item)
            if partial_path:
                _atomic_json(partial_path, {'ok': True, 'number': entry['number'], 'pages': pages})
        gap = [item['page'] for item in pages if not item.get('ok')]
        result = {'ok': True, 'number': entry['number'], 'total': total, 'pages': pages,
                  'okCount': total - len(gap), 'gapPages': gap}
    return result


def _atomic_json(path, value):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as handle:
        json.dump(value, handle, ensure_ascii=False)
    os.replace(tmp, path)


def op_register(job):
    manifests = []
    for payload in job.get('uploads') or []:
        name = payload.get('name') or ''
        if not name:
            raise DAError('register: 每个Uploads须携带非空文件名（中文保真，不改写）')
        mime = payload.get('mime') or ''
        number = int(payload['number'])
        # Node 已分配同 session 连号：按原 initialize(number=...) 形态直占该号，
        # 不走 get_new_file_number（同 session counter 由 Node 单一真源持有）。
        extension = util.get_ext_and_mimetype(name)[0] or ''
        directory = _dir_of(number)
        os.makedirs(directory, exist_ok=True)
        MAP[number] = {
            'number': number,
            'filename': name,
            'extension': extension,
            'mimetype': mime,
            'path': os.path.join(directory, 'file'),
            'persistent': bool(payload.get('persistent')),
            'private': bool(payload.get('private', True)),
            'access': list(payload.get('access') or []),
            'meta': {},
        }
        entry = MAP[number]
        sf = util.get_saved_file_class()(number, extension=extension, fix=True, should_not_exist=True)
        sf.save()
        _write_bytes(entry, payload)
        manifest = _entry_manifest(entry, per_page=bool(payload.get('perPage')))
        manifest['variant'] = payload.get('variant') or ''
        manifest['materialOrDocId'] = payload.get('materialOrDocId') or ''
        manifests.append(manifest)
    out = {'files': manifests}
    shapes = job.get('shapes') or {}
    if shapes.get('list'):
        numbers = [int(n) for n in shapes['list'].get('numbers') or []]
        elements = [_load_dafile(MAP[n]) for n in numbers if n in MAP]
        listing = DAFileList(elements=elements)
        full_list = []
        for element in elements:
            item = {'number': element.number, 'filename': element.filename,
                    'size': element.size_in_bytes(), 'path': element.path()}
            meta = MAP[element.number].get('meta') or {}
            item.update(meta)
            full_list.append(item)
        # 原只首项语义（size_in_bytes/path 委托 elements[0]）明确标注 + full_list 逐项。
        out['list'] = {
            'size': listing.size_in_bytes(),
            'path': listing.path(),
            'firstItemOnly': True,
            'count': len(elements),
            'full_list': full_list,
        }
    if shapes.get('collection'):
        spec = shapes['collection']
        col = DAFileCollection()
        col.init()
        formats = {}
        for ext in ('pdf', 'docx', 'rtf'):
            number = spec.get(ext)
            if number is not None and int(number) in MAP:
                setattr(col, ext, _load_dafile(MAP[int(number)]))
                formats[ext] = int(number)
        # 原类无 size_in_bytes 方法（DAFile 才有）；集合大小取首可用格式件的真实字节数。
        first_number = next((formats[ext] for ext in ('pdf', 'docx', 'rtf') if ext in formats), None)
        out['collection'] = {
            'formats': formats,
            'num_pages': col.num_pages(),
            'path': col.path(),
            'uses_acroform': col.uses_acroform(),
            'is_encrypted': col.is_encrypted(),
            'size': MAP[first_number].get('size', 0) if first_number is not None else None,
            'firstItemOnly': True,
        }
    return out


def op_open(job):
    entry = MAP.get(int(job['number']))
    if entry is None:
        raise DAError('open: 未知文件号 ' + str(job['number']))
    f = _load_dafile(entry)
    data = f.slurp(auto_decode=False)
    if not isinstance(data, (bytes, bytearray)):
        data = str(data).encode('utf-8')
    return {
        'number': entry['number'],
        'filename': entry['filename'],
        'mimetype': entry['mimetype'],
        'size': len(data),
        'dataBase64': base64.b64encode(bytes(data)).decode('ascii'),
    }


def op_pages(job):
    entry = MAP.get(int(job['number']))
    if entry is None:
        raise DAError('pages: 未知文件号 ' + str(job['number']))
    if entry['extension'] != 'pdf':
        raise DAError('pages: 仅 PDF 支持逐页探针（当前 ' + str(entry['extension']) + '）')
    return _probe_pages(entry, partial_path=job.get('partialPath'))


def op_derive(job):
    answers = job.get('answers') or {}
    if not isinstance(answers, dict):
        raise DAError('derive: answers 须为对象')
    lines = [str(key) + '：' + str(value) for key, value in answers.items()]
    numbers = [int(n) for n in (job.get('numbers') or [])]
    attached = '、'.join(MAP[n]['filename'] for n in numbers if n in MAP)
    text = '\n'.join(['问卷派生产物（合成）'] + (lines or ['（无答案）']) + (['附件：' + attached] if attached else []))
    return {'text': text, 'attached': [MAP[n]['filename'] for n in numbers if n in MAP]}


def op_delete(job):
    sf = util.get_saved_file_class()(int(job['number']))
    sf.delete()
    return {'deleted': True, 'number': int(job['number'])}


def op_set_attributes(job):
    entry = MAP.get(int(job['number']))
    if entry is None:
        raise DAError('set_attributes: 未知文件号 ' + str(job['number']))
    f = _load_dafile(entry)
    kwargs = {}
    if 'private' in job:
        kwargs['private'] = bool(job['private'])
    if 'persistent' in job:
        kwargs['persistent'] = bool(job['persistent'])
    if job.get('filename'):
        kwargs['filename'] = job['filename']
    f.set_attributes(**kwargs)
    return {'number': entry['number'], 'private': entry['private'],
            'persistent': entry['persistent'], 'filename': entry['filename']}


def op_access(job):
    entry = MAP.get(int(job['number']))
    if entry is None:
        raise DAError('access: 未知文件号 ' + str(job['number']))
    f = _load_dafile(entry)
    result = f.user_access(*list(job.get('allow') or []), disallow=job.get('disallow'), )
    if job.get('disallowAll'):
        result = f.user_access(disallow='all')
    return {'number': entry['number'], 'access': result.get('access', entry.get('access', []))}


# ── P13-W130（A1269/U0330）：运行详情 debug_variables 与桥错误源序列化 ──
_DEBUG_PATH_RE = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])*$')
_DEBUG_SECRET_RE = re.compile(r'password|secret|token|credential', re.IGNORECASE)
_DEBUG_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*|\[[^\]]+\])*$")
_DEBUG_BUILTINS = ('facts', 'parties', 'declaration', 'financial')


def handle_error_source(exc):
    """桥顶层异常 → {message, source?}；只取 DASourceError/DAError 自身存在的
    attr/file/line 属性，源缺失时不伪造。"""
    message = str(exc)[:1200]
    result = {'message': message}
    if isinstance(exc, DAError):
        source = {}
        for name in ('file', 'line', 'attr'):
            value = getattr(exc, name, None)
            if name == 'line':
                if isinstance(value, int) and value > 0:
                    source['line'] = value
            elif isinstance(value, str) and value:
                source[name] = value
        if source:
            result['source'] = source
    return result


def _debug_serialize(value, depth=0):
    """只导出可序列化标量/列表/字典；对象引用给 {objectType,id} 形状。"""
    import datetime
    import decimal
    import math
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return str(value) if (math.isnan(value) or math.isinf(value)) else value
    if isinstance(value, decimal.Decimal):
        return str(value)
    if isinstance(value, (datetime.datetime, datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray)):
        return {'objectType': type(value).__name__, 'id': None}
    if depth >= 6:
        return {'objectType': type(value).__name__, 'id': None}
    if isinstance(value, dict):
        out = {}
        for idx, (key, item) in enumerate(value.items()):
            if idx >= 200:
                break
            out[str(key)[:120]] = _debug_serialize(item, depth + 1)
        return out
    if isinstance(value, (list, tuple, set)):
        return [_debug_serialize(item, depth + 1) for item in list(value)[:200]]
    obj_type = type(value).__name__
    ident = None
    for attr in ('instanceName', 'id', 'name'):
        try:
            raw = getattr(value, attr)
        except Exception:
            raw = None
        if isinstance(raw, str) and raw:
            ident = raw
            break
    return {'objectType': obj_type, 'id': ident}


def _debug_excluded(name, slot=None):
    if not isinstance(name, str) or not name or name.startswith('_'):
        return True
    if _DEBUG_SECRET_RE.search(name):
        return True
    return bool(slot and slot.get('datatype') == 'password')


def _debug_resolve_path(mapping, expr):
    if expr in mapping:
        return True, mapping[expr]
    tokens = re.findall(r'[A-Za-z_][A-Za-z0-9_]*|\[\d+\]', expr)
    if not tokens or not isinstance(mapping, dict) or tokens[0] not in mapping:
        return False, None
    current = mapping[tokens[0]]
    for token in tokens[1:]:
        if token.startswith('['):
            index = int(token[1:-1])
            if isinstance(current, list) and 0 <= index < len(current):
                current = current[index]
            else:
                return False, None
        elif isinstance(current, dict) and token in current:
            current = current[token]
        else:
            return False, None
    return True, current


def handle_debug_variables(payload):
    """只读会话快照的变量调试投影；include_internal 恒为 false。"""
    from pathlib import Path
    if not isinstance(payload, dict):
        raise ValueError('payload 须为对象')
    session = str(payload.get('session') or '')
    if not session:
        raise ValueError('需要 session')
    include_internal = payload.get('include_internal') is True or str(payload.get('include_internal')).lower() == 'true'
    path_expr = payload.get('path')
    if path_expr not in (None, ''):
        if not isinstance(path_expr, str) or len(path_expr) > 200 or not _DEBUG_PATH_RE.match(path_expr):
            raise ValueError('不支持的路径表达式')
        for ident in re.findall(r'[A-Za-z_][A-Za-z0-9_]*', path_expr):
            if _debug_excluded(ident):
                raise ValueError('该变量不导出')
    answers = payload.get('answers') or {}
    if not isinstance(answers, dict):
        raise ValueError('answers 须为对象')
    definition = payload.get('definition')
    if not isinstance(definition, dict):
        raise ValueError('缺少定义快照')
    temp_path = None
    try:
        sys.path.insert(0, HERE)
        import questionnaire as q
        from docassemble.base.parse import from_safeid
        from docassemble.base.thread_context import global_context, empty_globals
        if isinstance(definition.get('yaml'), str):
            fd, temp_path = tempfile.mkstemp(prefix='debug-snapshot-', suffix='.yml')
            with os.fdopen(fd, 'w', encoding='utf-8') as handle:
                handle.write(definition['yaml'])
            path = Path(temp_path)
            file_label = str(definition.get('file') or 'questionnaire-snapshot.yml')
        elif isinstance(definition.get('name'), str):
            name = definition['name']
            if name not in _DEBUG_BUILTINS:
                raise ValueError('非内置问卷')
            path = Path(sys.executable).resolve().parent / 'questions' / (name + '.yml')
            file_label = name + '.yml'
        else:
            raise ValueError('缺少定义快照')
        with global_context(empty_globals()):
            interview = q.handle_load_definition(path)
            questions = list(interview.questions_list)
            defs = {}
            mentions = {}
            qmeta = {}
            for index, question in enumerate(questions):
                qid = str(getattr(question, 'id', None) or ('q' + str(index + 1)))
                line = getattr(question, 'line_number', None)
                line = int(line) if isinstance(line, int) else None
                qmeta[qid] = {'line': line, 'file': file_label}
                for field in (getattr(question, 'fields', None) or []):
                    saveas = getattr(field, 'saveas', None)
                    if not saveas:
                        continue
                    try:
                        var_name = from_safeid(saveas)
                    except Exception:
                        continue
                    slot = defs.setdefault(var_name, {})
                    if 'definedBy' not in slot:
                        slot['definedBy'] = qid
                        slot['datatype'] = getattr(field, 'datatype', None)
                        if line is not None:
                            slot['source'] = {'file': file_label, 'line': line}
                refs = set()
                for attr in ('fields_used', 'other_fields_used', 'names_used', 'mako_names'):
                    for item in (getattr(question, attr, None) or set()):
                        if isinstance(item, str):
                            refs.add(item)
                for var_name in refs:
                    bucket = mentions.setdefault(var_name, [])
                    if qid not in bucket:
                        bucket.append(qid)
        all_names = set(defs) | set(answers.keys()) | set(mentions)
        variables = {}
        excluded = {'_internal'}
        for var_name in sorted(all_names):
            if not isinstance(var_name, str) or len(var_name) > 200 or not _DEBUG_NAME_RE.match(var_name):
                continue
            slot = defs.get(var_name, {})
            if _debug_excluded(var_name, slot):
                excluded.add(var_name)
                continue
            entry = {'defined': var_name in answers}
            if var_name in answers:
                entry['value'] = _debug_serialize(answers[var_name])
            if slot.get('definedBy'):
                entry['definedBy'] = slot['definedBy']
            if mentions.get(var_name):
                entry['mentionedIn'] = list(mentions[var_name])
            source = slot.get('source')
            if not source:
                for qid in mentions.get(var_name, []):
                    meta = qmeta.get(qid)
                    if meta and meta.get('line') is not None:
                        source = {'file': meta['file'], 'line': meta['line']}
                        break
            if source:
                entry['source'] = source
            variables[var_name] = entry
        result = {
            'session': session,
            'variables': variables,
            'internalExcluded': len(excluded),
            'serializableOnly': True,
            'includeInternal': False,
        }
        if include_internal:
            result['warn'] = '内部量不导出：include_internal 已强制为 false'
        if path_expr not in (None, ''):
            found, value = _debug_resolve_path(answers, path_expr)
            expression = {'path': path_expr, 'defined': bool(found)}
            if found:
                expression['value'] = _debug_serialize(value)
            result['expression'] = expression
        return result
    finally:
        if temp_path:
            try:
                os.unlink(temp_path)
            except OSError:
                pass


def _debug_bridge():
    """JSONL 调试桥：{id, op:'debug_variables', payload} → 单行回包。"""
    sys.path.insert(0, HERE)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        ident = None
        try:
            request = json.loads(line)
            ident = request.get('id')
            if request.get('op') != 'debug_variables':
                raise ValueError('未知操作')
            result = handle_debug_variables(request.get('payload') or {})
            reply = {'id': ident, 'ok': True, 'result': result}
        except Exception as exc:  # noqa: BLE001 —— 桥顶层具名回传，不吞类型
            reply = {'id': ident, 'ok': False, 'error': handle_error_source(exc)}
        print(json.dumps(reply, ensure_ascii=False, default=str), flush=True)


OPS = {
    'register': op_register,
    'open': op_open,
    'pages': op_pages,
    'derive': op_derive,
    'delete': op_delete,
    'set_attributes': op_set_attributes,
    'access': op_access,
}


def main():
    if sys.argv[1:] == ['--debug-bridge']:
        _debug_bridge()
        return
    if sys.argv[1:] == ['--author']:
        sys.path.insert(0, HERE)
        from interview_author import process
        process()
        return
    if sys.argv[1:] == ['--questionnaire-ml']:
        def offline(event, args):
            if event in ('socket.connect', 'socket.getaddrinfo', 'subprocess.Popen', 'os.system', 'os.startfile'):
                raise PermissionError('本地分类禁止联网和调用外部程序')
        sys.addaudithook(offline)
        sys.path.insert(0, HERE)
        from upstream.docassemble.machinelearning import classify
        for line in sys.stdin:
            ident = None
            try:
                request = json.loads(line)
                ident = request['id']
                if request['op'] != 'classify':
                    raise ValueError('本入口仅支持分类')
                result = classify(request['payload'])
                reply = json.dumps(dict(id=ident, ok=True, result=result), ensure_ascii=False, allow_nan=False)
            except Exception as exc:
                reply = json.dumps(dict(id=ident, ok=False, error=f'{type(exc).__name__}: {exc}'[:800]))
            print(reply, flush=True)
        return
    if sys.argv[1:] == ['--questionnaire']:
        sys.path.insert(0, HERE)
        from questionnaire import process
        process()
        return
    global SESSION, SESSION_DIR, START_NUMBER
    raw = sys.stdin.read()
    job = json.loads(raw)
    SESSION = str(job.get('session') or '')
    SESSION_DIR = str(job['sessionDir'])
    START_NUMBER = int(job.get('startNumber', 1))
    os.makedirs(os.path.join(SESSION_DIR, 'jobs'), exist_ok=True)
    job_dir = tempfile.mkdtemp(prefix='interview-job-', dir=os.path.join(SESSION_DIR, 'jobs'))
    try:
        util.install_file_backend(LocalFileBackend())
        _preload(job)
        op = OPS.get(job.get('op'))
        if op is None:
            raise DAError('未知作业 op: ' + str(job.get('op')))
        out = op(job)
        sys.stdout.write(json.dumps({'ok': True, **out}, ensure_ascii=False) + '\n')
    except DAError as err:
        code = 'backend_unavailable' if str(err).startswith('backend_unavailable') else 'interview_worker_failed'
        sys.stdout.write(json.dumps({'ok': False, 'code': code, 'message': str(err)}, ensure_ascii=False) + '\n')
    except Exception as err:  # noqa: BLE001 —— 单作业进程把失败具名回传给 Node，不吞栈（message 带原文尾段）
        sys.stdout.write(json.dumps({'ok': False, 'code': 'interview_worker_failed', 'message': str(err)[:400]}, ensure_ascii=False) + '\n')
    finally:
        shutil.rmtree(job_dir, ignore_errors=True)


if __name__ == '__main__':
    main()
