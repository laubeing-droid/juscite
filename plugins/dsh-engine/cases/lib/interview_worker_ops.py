# -*- coding: utf-8 -*-
"""Local file backend and job operations for interview-worker.py."""
import base64
import json
import os
import shutil
from urllib.parse import quote

CTX = {'util': None, 'session': '', 'session_dir': '', 'start_number': 1, 'map': {}}


def init_runtime(util_mod, session='', session_dir='', start_number=1):
    CTX.update(util=util_mod, session=session, session_dir=session_dir, start_number=int(start_number), map={})


def dir_of(number):
    h = '{0:012x}'.format(int(number))
    return os.path.join(CTX['session_dir'], 'files', h[0:3], h[3:6], h[6:9], h[9:12])


def pdf_info(fullpath):
    """Return PDF page/encryption/AcroForm metadata; on error preserve error/unknown."""
    try:
        import pikepdf
        with pikepdf.Pdf.open(fullpath) as pdf:
            info = {'pages': len(pdf.pages)}
            try:
                info['encrypted'] = bool(pdf.is_encrypted)
                info['acroform'] = '/AcroForm' in pdf.trailer['/Root']
            except Exception:
                pass
            return info
    except Exception as err:
        return {'pagesError': 'unknown', 'pagesErrorDetail': str(err)[:200]}


def _atomic_json(path, value):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as handle:
        json.dump(value, handle, ensure_ascii=False)
    os.replace(tmp, path)


def probe_pages(entry, partial_path=None):
    import pikepdf
    fullpath = entry['path'] + '.' + entry['extension']
    pages = []
    with pikepdf.Pdf.open(fullpath) as pdf:
        total = len(pdf.pages)
        for index, page in enumerate(pdf.pages, start=1):
            item = {'page': index}
            try:
                if page.get('/Contents') is None:
                    raise ValueError('missing_contents')
                item['ok'] = True
            except Exception as err:
                item.update(ok=False, error='interview_page_fault', detail=str(err)[:160])
            pages.append(item)
            if partial_path:
                _atomic_json(partial_path, {'ok': True, 'number': entry['number'], 'pages': pages})
        gap = [p['page'] for p in pages if not p.get('ok')]
        return {'ok': True, 'number': entry['number'], 'total': total, 'pages': pages, 'okCount': total - len(gap), 'gapPages': gap}


class LocalSavedFile:
    def __init__(self, file_number, extension=None, fix=False, should_not_exist=False):
        self.file_number = int(file_number)
        self.extension = extension
        self.directory = dir_of(self.file_number)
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
        if os.path.isdir(self.directory):
            shutil.rmtree(self.directory, ignore_errors=True)
        CTX['map'].pop(self.file_number, None)

    def cloud_path(self, filename=None):
        return None


class LocalFileBackend:
    def get_new_file_number(self, user_code, file_name, yaml_file_name=None):
        util = CTX['util']
        num = max(CTX['map'].keys(), default=CTX['start_number'] - 1) + 1
        while num in CTX['map']:
            num += 1
        CTX['map'][num] = {
            'number': num, 'filename': file_name, 'extension': util.get_ext_and_mimetype(file_name)[0] or '',
            'mimetype': '', 'path': os.path.join(dir_of(num), 'file'),
            'persistent': False, 'private': True, 'access': [], 'meta': {},
        }
        return num

    def file_number_finder(self, file_number, filename=None, uids=None, privileged=False):
        entry = CTX['map'].get(int(file_number))
        return None if entry is None else self._info(entry, filename)

    def file_finder(self, file_reference, question=None, folder=None, package=None, filename=None, return_nonexistent=False, uids=None):
        number = getattr(file_reference, 'number', None)
        return None if number is None else self.file_number_finder(number, filename=filename)

    def _info(self, entry, filename=None):
        util = CTX['util']
        name = filename or entry['filename']
        ext, mime = util.get_ext_and_mimetype(name)
        eff_ext = ext or entry.get('extension', '')
        result = {
            'filename': name, 'extension': eff_ext, 'mimetype': mime or entry.get('mimetype', ''),
            'path': entry['path'], 'fullpath': entry['path'] + '.' + eff_ext,
            'persistent': entry['persistent'], 'private': entry['private'],
        }
        result.update(entry.get('meta') or {})
        return result

    def file_set_attributes(self, file_number, **kwargs):
        entry = CTX['map'][int(file_number)]
        if kwargs.get('private') in (True, False):
            entry['private'] = kwargs['private']
        if kwargs.get('persistent') in (True, False):
            entry['persistent'] = kwargs['persistent']
        if kwargs.get('filename'):
            entry['filename'] = CTX['util'].secure_filename_unicode_ok(kwargs['filename'])
        return True

    def file_user_access(self, file_number, allow_user_id=None, allow_email=None, disallow_user_id=None, disallow_email=None, disallow_all=False):
        entry = CTX['map'][int(file_number)]
        access = [] if disallow_all else list(entry.get('access') or [])
        if not disallow_all:
            for item in list(disallow_user_id or []) + list(disallow_email or []):
                if item in access:
                    access.remove(item)
            for item in list(allow_user_id or []) + list(allow_email or []):
                if item not in access:
                    access.append(item)
        entry['access'] = access
        return {'access': access}

    def file_privilege_access(self, file_number, allow=None, disallow=None, disallow_all=False):
        entry = CTX['map'][int(file_number)]
        privs = [] if disallow_all else list(entry.get('privileges') or [])
        if not disallow_all:
            for item in list(disallow or []):
                if item in privs:
                    privs.remove(item)
            for item in list(allow or []):
                if item not in privs:
                    privs.append(item)
        entry['privileges'] = privs
        return {'privileges': privs}

    def get_saved_file_class(self):
        return LocalSavedFile

    def url_finder(self, file_reference, **kwargs):
        num = getattr(file_reference, 'number', None)
        entry = CTX['map'].get(int(num))
        if entry is None:
            raise CTX['util'].DAError("url_finder: unknown file number " + str(num))
        return f"/api/juscite-cases/interviews/files/download?session={quote(CTX['session'])}&number={int(num)}&actor={quote(entry.get('requester', ''))}"

    def save_numbered_file(self, filename, orig_path, yaml_file_name=None, uid=None):
        util = CTX['util']
        sname = util.secure_filename_spaces_ok(filename) or 'file.txt'
        num = self.get_new_file_number(uid or CTX['session'], sname)
        ext = util.get_ext_and_mimetype(sname)[0] or ''
        sf = LocalSavedFile(num, extension=ext, fix=True, should_not_exist=True)
        shutil.copyfile(orig_path, sf.path)
        sf.save()
        CTX['map'][num]['extension'] = ext
        CTX['map'][num]['meta'] = pdf_info(sf.path + '.' + ext) if ext == 'pdf' else {}
        return num, sf.path


def _load_dafile(entry):
    kw = {'number': entry['number'], 'filename': entry['filename']}
    if entry.get('mimetype'):
        kw['mimetype'] = entry['mimetype']
    return CTX['util'].DAFile(**kw)


def _write_bytes(entry, payload):
    os.makedirs(os.path.dirname(entry['path']), exist_ok=True)
    f = _load_dafile(entry)
    if 'dataBase64' in payload and payload['dataBase64'] is not None:
        f.write(base64.b64decode(payload['dataBase64']), binary=True)
    elif payload.get('fromPath'):
        if not os.path.isfile(payload['fromPath']):
            raise CTX['util'].DAError('register: fromPath 不存在: ' + str(payload['fromPath'])[-120:])
        f.copy_into(payload['fromPath'])
    else:
        raise CTX['util'].DAError('register: 每个Uploads须携带 dataBase64 或 fromPath')
    f.commit()
    f.retrieve()
    entry['size'] = f.size_in_bytes()
    entry['meta'] = pdf_info(entry['path'] + '.' + entry['extension']) if entry['extension'] == 'pdf' else {}
    return f


def _build_shapes(shapes):
    util, out = CTX['util'], {}
    if shapes.get('list'):
        nums = [int(n) for n in shapes['list'].get('numbers') or []]
        els = [_load_dafile(CTX['map'][n]) for n in nums if n in CTX['map']]
        listing = util.DAFileList(elements=els)
        full_list = [{**{'number': e.number, 'filename': e.filename, 'size': e.size_in_bytes(), 'path': e.path()}, **(CTX['map'][e.number].get('meta') or {})} for e in els]
        out['list'] = {'size': listing.size_in_bytes(), 'path': listing.path(), 'firstItemOnly': True, 'count': len(els), 'full_list': full_list}
    if shapes.get('collection'):
        spec, col, formats = shapes['collection'], util.DAFileCollection(), {}
        col.init()
        for ext in ('pdf', 'docx', 'rtf'):
            num = spec.get(ext)
            if num is not None and int(num) in CTX['map']:
                setattr(col, ext, _load_dafile(CTX['map'][int(num)]))
                formats[ext] = int(num)
        first = next((formats[e] for e in ('pdf', 'docx', 'rtf') if e in formats), None)
        out['collection'] = {
            'formats': formats, 'num_pages': col.num_pages(), 'path': col.path(),
            'uses_acroform': col.uses_acroform(), 'is_encrypted': col.is_encrypted(),
            'size': CTX['map'][first].get('size', 0) if first is not None else None, 'firstItemOnly': True,
        }
    return out


def _require_entry(job, op_name):
    entry = CTX['map'].get(int(job['number']))
    if entry is None:
        raise CTX['util'].DAError(f"{op_name}: 未知文件号 {job['number']}")
    return entry


def op_register(job):
    util, manifests = CTX['util'], []
    for payload in job.get('uploads') or []:
        name = payload.get('name') or ''
        if not name:
            raise util.DAError('register: 每个Uploads须携带非空文件名（中文保真，不改写）')
        num = int(payload['number'])
        ext = util.get_ext_and_mimetype(name)[0] or ''
        d = dir_of(num)
        os.makedirs(d, exist_ok=True)
        entry = {
            'number': num, 'filename': name, 'extension': ext, 'mimetype': payload.get('mime') or '',
            'path': os.path.join(d, 'file'), 'persistent': bool(payload.get('persistent')),
            'private': bool(payload.get('private', True)), 'access': list(payload.get('access') or []), 'meta': {},
        }
        CTX['map'][num] = entry
        util.get_saved_file_class()(num, extension=ext, fix=True, should_not_exist=True).save()
        _write_bytes(entry, payload)
        m = {
            'number': num, 'filename': name, 'extension': ext, 'mimetype': entry['mimetype'],
            'size': entry.get('size', 0), 'persistent': entry['persistent'], 'private': entry['private'],
            'meta': entry.get('meta') or {}, 'variant': payload.get('variant') or '',
            'materialOrDocId': payload.get('materialOrDocId') or '',
        }
        if payload.get('perPage') and ext == 'pdf':
            probe = probe_pages(entry, partial_path=None)
            m['perPage'], m['gapPages'] = probe['pages'], probe['gapPages']
        manifests.append(m)
    return {'files': manifests, **_build_shapes(job.get('shapes') or {})}


def op_open(job):
    entry = _require_entry(job, 'open')
    data = _load_dafile(entry).slurp(auto_decode=False)
    if not isinstance(data, (bytes, bytearray)):
        data = str(data).encode('utf-8')
    return {'number': entry['number'], 'filename': entry['filename'], 'mimetype': entry['mimetype'],
            'size': len(data), 'dataBase64': base64.b64encode(bytes(data)).decode('ascii')}


def op_pages(job):
    entry = _require_entry(job, 'pages')
    if entry['extension'] != 'pdf':
        raise CTX['util'].DAError('pages: 仅 PDF 支持逐页探针（当前 ' + str(entry['extension']) + '）')
    return probe_pages(entry, partial_path=job.get('partialPath'))


def op_derive(job):
    answers = job.get('answers') or {}
    if not isinstance(answers, dict):
        raise CTX['util'].DAError('derive: answers 须为对象')
    lines = [f'{k}：{v}' for k, v in answers.items()]
    nums = [int(n) for n in (job.get('numbers') or [])]
    names = [CTX['map'][n]['filename'] for n in nums if n in CTX['map']]
    text = '\n'.join(['问卷派生产物（合成）'] + (lines or ['（无答案）']) + (['附件：' + '、'.join(names)] if names else []))
    return {'text': text, 'attached': names}


def op_delete(job):
    CTX['util'].get_saved_file_class()(int(job['number'])).delete()
    return {'deleted': True, 'number': int(job['number'])}


def op_set_attributes(job):
    entry = _require_entry(job, 'set_attributes')
    kw = {}
    if 'private' in job:
        kw['private'] = bool(job['private'])
    if 'persistent' in job:
        kw['persistent'] = bool(job['persistent'])
    if job.get('filename'):
        kw['filename'] = job['filename']
    _load_dafile(entry).set_attributes(**kw)
    return {'number': entry['number'], 'private': entry['private'], 'persistent': entry['persistent'], 'filename': entry['filename']}


def op_access(job):
    entry = _require_entry(job, 'access')
    f = _load_dafile(entry)
    res = f.user_access(disallow='all') if job.get('disallowAll') else f.user_access(*list(job.get('allow') or []), disallow=job.get('disallow'))
    return {'number': entry['number'], 'access': res.get('access', entry.get('access', []))}


def preload(job):
    util = CTX['util']
    for row in job.get('files') or []:
        num = int(row['number'])
        ext = row.get('extension') or (util.get_ext_and_mimetype(row.get('filename', ''))[0] or '')
        CTX['map'][num] = {
            'number': num, 'filename': row.get('filename', ''), 'extension': ext,
            'mimetype': row.get('mime') or row.get('mimetype') or '', 'path': os.path.join(dir_of(num), 'file'),
            'persistent': bool(row.get('persistent')), 'private': bool(row.get('private', True)),
            'access': list(row.get('access') or []), 'meta': dict(row.get('meta') or {}),
        }


OPS = {
    'register': op_register, 'open': op_open, 'pages': op_pages, 'derive': op_derive,
    'delete': op_delete, 'set_attributes': op_set_attributes, 'access': op_access,
}
