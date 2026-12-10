# -*- coding: utf-8 -*-
"""docassemble DAFile 三形态宿主驻留件（施工包 P01-W52，2026-12-10）。

来源仓库：docassemble（jhpyle/docassemble，MIT，克隆版本 1.10.18，
LICENSE 全文随本目录 LICENSE.txt）。
来源文件：`docassemble_base/docassemble/base/util.py`；另随取同仓库
`docassemble_base/docassemble/base/error.py`（DAError/DAAttributeError/
DAIndexError）、`docassemble_base/docassemble/base/generate_key.py`
（random_string）、`docassemble_base/docassemble/base/functions.py`
（get_uid、get_gathering_mode）、`docassemble_webapp/docassemble/webapp/
utils/filenames.py`（get_ext_and_mimetype、secure_filename_spaces_ok、
secure_filename_unicode_ok）。

复制方式与改动（相对原件）：
  1. DAFile/DAFileCollection/DAFileList 三个完整类段**逐字复制**（保持原类
     名/继承/编号 variant/list 委托语义与行段注释；下方有原行号段注释）；
     同文件邻段 fix_*（698–731）与 DATemplate（8152–8199）随取逐字。
  2. 基类 DAObject/DAList 只取三形态类段实际调用的方法面（原文逐字取用）；
     原 763–1814 / 2329–3892 的问卷收集/问题机不迁（worker 无问卷问题面）；
     gather 触发按本包口径具名 backend_unavailable。
  3. SavedFile/Uploads 主库不迁：get_saved_file_class 等 hooks 名单委托给
     install_file_backend() 注入的本作业 backend（interview-worker.py 提供
     SavedFile 本机投影）；未注入即具名 backend_unavailable（fail-closed）。
  4. 原件经 pluggy 分发的 hooks.py 换成同名单直接委托（pluggy 不在宿主依赖）；
     对实际不支持的后端（Celery/OCR/S3/qpdf/pandoc/pikepdf 页抽取/docx 渲染/
     requests 直连下载）保留原调用名，触即抛 DAError("backend_unavailable: …")。
  5. this_thread 用 contextvars 同字段投影（原 thread_context.py 依赖
     werkzeug/markdown，不迁）；secure_filename 原件依赖 werkzeug，按其公开
     行为等价内联（头注注明，语义=NFKD→ascii 折叠+仅留 [A-Za-z0-9_.-]）。
"""

import contextvars
import inspect
import mimetypes
import os
import random
import re
import shutil
import stat
import string
import subprocess
import tempfile
import time
import unicodedata

# ══ 宿主随取段（逐字复制；来源见文件头注）═════════════════════════════
# error.py:24-29
class DAIndexError(IndexError):
    pass


class DAAttributeError(AttributeError):
    pass


# error.py:32-41
class DAError(Exception):

    def __init__(self, value, code=501):
        self.value = value
        self.error_code = code
        super().__init__(value)

    def __str__(self):
        return str(self.value)


# generate_key.py:11-12、18-19
r = random.SystemRandom()


def random_string(length):
    return ''.join(r.choice(string.ascii_letters) for i in range(length))


# util.py:749-750
def get_unique_name():
    return random_string(12)


# util.py:759-762
class DAObjectPlusParameters:
    """A wrapper pairing a DAObject with initialization parameters for lazy object construction."""


# ── this_thread 宿主投影（改动 5；字段对齐原 thread_context.empty_globals）──
class _ThreadState:

    def __init__(self):
        self.current_info = {}
        self.internal = {}
        self.initialized = False
        self.session_id = None
        self.current_package = None
        self.interview = None
        self.interview_status = None
        self.evaluation_context = None
        self.gathering_mode = {}
        self.global_vars = None
        self.current_variable = []
        self.open_files = set()
        self.saved_files = {}
        self.message_log = []
        self.misc = {}
        self.probing = False
        self.prevent_going_back = False
        self.current_question = None
        self.current_section = None


_current_thread_state = contextvars.ContextVar('p01w52_this_thread', default=None)


class _ThreadProxy:
    """原 werkzeug.local.LocalProxy 同语义投影：属性访问转发到当前上下文状态。"""

    def __getattr__(self, name):
        state = _current_thread_state.get()
        if state is None:
            state = _ThreadState()
            _current_thread_state.set(state)
        return getattr(state, name)


this_thread = _ThreadProxy()


def logmessage(*pargs, **kwargs):
    # 原 logger 面不迁（worker 无日志落点）；保留同名入口供原类段调用。
    return None


# ── functions.py:362-373（get_uid 原文逐字，bare except 收窄为 Exception）──
def get_uid():
    try:
        if this_thread.session_id is not None:
            return this_thread.session_id
    except Exception:
        pass
    try:
        return this_thread.current_info['session']
    except Exception:
        return None


# functions.py:331-340（get_gathering_mode 原文逐字）
def get_gathering_mode(instance_name):
    # logmessage("get_gathering_mode: " + str(instance_name))
    if instance_name not in this_thread.gathering_mode:
        # logmessage("get_gathering_mode: returning False")
        return False
    # logmessage("get_gathering_mode: returning True")
    return True


# ── docassemble_webapp utils/filenames.py（hookimpl 原文逐字；改动 5）──
def get_ext_and_mimetype(filename):
    mimetype, encoding = mimetypes.guess_type(filename)  # pylint: disable=unused-variable
    extension = filename.lower()
    extension = re.sub(r'.*\.', '', extension)
    if extension == "jpeg":
        extension = "jpg"
    if extension == "tiff":
        extension = "tif"
    if extension == '3gpp':
        mimetype = 'audio/3gpp'
    if extension in ('yaml', 'yml'):
        mimetype = 'text/plain'
    return (extension, mimetype)


def secure_filename_spaces_ok(filename):
    filename = unicodedata.normalize("NFKD", filename)
    filename = filename.encode("ascii", "ignore").decode("ascii")
    for sep in os.path.sep, os.path.altsep:
        if sep:
            filename = filename.replace(sep, "_")
    filename = str(re.sub(r'[^A-Za-z0-9\_\.\- ]', '', " ".join(filename.split(' ')))).strip("._ ")
    return filename


def secure_filename_unicode_ok(the_filename):
    for sep in (os.path.sep, os.path.altsep):
        if sep:
            the_filename = the_filename.replace(sep, "_")
    the_filename = re.sub(r'[^\w_\.\- ]', '', the_filename, flags=re.UNICODE).strip("._ ")
    return the_filename


def secure_filename(filename):
    # 仓口改动：原件调 werkzeug.utils.secure_filename（宿主不带 werkzeug），
    # 按其公开行为等价内联：NFKD→ascii 折叠、路径分隔折 '_'、仅留
    # [A-Za-z0-9_.-]、去首尾点划、空名回退 'file'、扩展名按 get_ext_and_mimetype 规整。
    filename = unicodedata.normalize("NFKD", filename)
    filename = filename.encode("ascii", "ignore").decode("ascii")
    for sep in os.path.sep, os.path.altsep:
        if sep:
            filename = filename.replace(sep, "_")
    filename = str(re.sub(r'[^A-Za-z0-9\_\.\-]', '_', filename)).strip("._ ")
    if filename in ('', '.', '..'):
        filename = 'file'
    if '.' in filename:
        extension, mimetype = get_ext_and_mimetype(filename)  # pylint: disable=assignment-from-none,unpacking-non-sequence,unused-variable
        filename = re.sub(r'\.[^\.]+$', '', filename).strip("._ ")
        if filename == '':
            filename = 'file'
        filename = filename + '.' + extension
    return filename


# ── 原 hooks.py 分发面 → backend 注入（改动 3/4；名单与原 hooks 同名）──
class _NoFileBackend:
    """未注入 backend 时的缺省：触即具名 backend_unavailable（fail-closed）。"""

    def __getattr__(self, name):
        raise DAError("backend_unavailable: no file backend installed (install_file_backend); hook " + str(name))


_FILE_BACKEND = _NoFileBackend()


def install_file_backend(backend):
    """装载本作业文件 backend（interview-worker.py 按 session file map 装载）。"""
    global _FILE_BACKEND
    _FILE_BACKEND = backend


def get_new_file_number(user_code, file_name, yaml_file_name=None):
    return _FILE_BACKEND.get_new_file_number(user_code=user_code, file_name=file_name, yaml_file_name=yaml_file_name)


def file_number_finder(file_number, filename=None, uids=None, privileged=False):
    return _FILE_BACKEND.file_number_finder(file_number=file_number, filename=filename, uids=uids, privileged=privileged)


def file_finder(file_reference, question=None, folder=None, package=None, filename=None, return_nonexistent=False, uids=None):
    return _FILE_BACKEND.file_finder(
        file_reference=file_reference, question=question, folder=folder, package=package,
        filename=filename, return_nonexistent=return_nonexistent, uids=uids,
    )


def file_set_attributes(file_number, **kwargs):
    return _FILE_BACKEND.file_set_attributes(file_number=file_number, **kwargs)


def file_user_access(file_number, allow_user_id=None, allow_email=None, disallow_user_id=None, disallow_email=None, disallow_all=False):
    return _FILE_BACKEND.file_user_access(
        file_number=file_number, allow_user_id=allow_user_id, allow_email=allow_email,
        disallow_user_id=disallow_user_id, disallow_email=disallow_email, disallow_all=disallow_all,
    )


def file_privilege_access(file_number, allow=None, disallow=None, disallow_all=False):
    return _FILE_BACKEND.file_privilege_access(file_number=file_number, allow=allow, disallow=disallow, disallow_all=disallow_all)


def get_saved_file_class():
    return _FILE_BACKEND.get_saved_file_class()


def url_finder(file_reference, **kwargs):
    return _FILE_BACKEND.url_finder(file_reference=file_reference, **kwargs)


def save_numbered_file(filename, orig_path, yaml_file_name=None, uid=None):
    return _FILE_BACKEND.save_numbered_file(filename=filename, orig_path=orig_path, yaml_file_name=yaml_file_name, uid=uid)


# ── 不迁后端的具名入口（改动 4：名单=三形态类段触到的外部面）──
def _backend_unavailable(what):
    raise DAError("backend_unavailable: " + what)


def concatenate_files(*pargs, **kwargs):
    _backend_unavailable("concatenate_files（pandoc 文档转换面不迁；转换/合并走宿主统一任务面）")


def convert_file(*pargs, **kwargs):
    _backend_unavailable("convert_file（pandoc 文档转换面不迁）")


def can_convert_word_to_markdown():
    # 能力探测：宿主无 pandoc，按"不可转"回答（convert_to md 分支据此走具名失败）。
    return False


def word_to_markdown(*pargs, **kwargs):
    _backend_unavailable("word_to_markdown（pandoc 面不迁）")


def apply_qpdf(*pargs, **kwargs):
    _backend_unavailable("apply_qpdf（qpdf 修复面不迁）")


def get_ocr_language(*pargs, **kwargs):
    _backend_unavailable("get_ocr_language（OCR 面不迁；OCR 委托宿主统一任务）")


def ocr_pdf(*pargs, **kwargs):
    _backend_unavailable("ocr_pdf（OCR 面不迁）")


def ocr_page_tasks(*pargs, **kwargs):
    _backend_unavailable("ocr_page_tasks（OCR 面不迁）")


def get_celery_app():
    _backend_unavailable("get_celery_app（Celery 后台任务面不迁）")


def chord(*pargs, **kwargs):
    _backend_unavailable("chord（Celery 后台任务面不迁）")


def task_ready(*pargs, **kwargs):
    _backend_unavailable("task_ready（后台任务面不迁）")


def wait_for_task(*pargs, **kwargs):
    _backend_unavailable("wait_for_task（后台任务面不迁）")


def server_make_png_for_pdf(*pargs, **kwargs):
    _backend_unavailable("server_make_png_for_pdf（PDF 渲染面不迁）")


def fg_make_png_for_pdf(*pargs, **kwargs):
    _backend_unavailable("fg_make_png_for_pdf（PDF 渲染面不迁）")


def pdf_concatenate(*pargs, **kwargs):
    _backend_unavailable("pdf_concatenate（PDF 合并面不迁）")


def get_configuration():
    _backend_unavailable("get_configuration（全局配置面不迁）")


def get_docx_variables(*pargs, **kwargs):
    _backend_unavailable("get_docx_variables（docx 模板解析面不迁）")


def read_fields(*pargs, **kwargs):
    _backend_unavailable("read_fields（PDF 表单域面不迁）")


def extract_pages(*pargs, **kwargs):
    _backend_unavailable("extract_pages（pdftk 页抽取面不迁）")


# ── 外部依赖名的宿主投影 ──
class _OutboundRefused:
    """外发下载在宿主不直连（A1264 口径：显式手动下载经宿主 M21 受控副本，
    取消保已成附件）；触即具名 backend_unavailable。"""

    def __getattr__(self, name):
        _backend_unavailable("requests." + str(name) + "（外发下载不直连；走宿主受控副本）")


requests = _OutboundRefused()


class _DocxRenderUnavailable:
    """docx 渲染域（docassemble.base.file_docx）不迁：触即具名 backend_unavailable。"""

    def __getattr__(self, name):
        _backend_unavailable("docassemble.base.file_docx." + str(name) + "（docx 渲染面不迁）")


docassemble = _DocxRenderUnavailable()

try:
    from PIL import Image
except ImportError:
    class _ImageUnavailable:
        """PIL 不在宿主时的投影：触即具名 backend_unavailable。"""

        def __getattr__(self, name):
            _backend_unavailable("PIL." + str(name) + "（图像库不在宿主）")
    Image = _ImageUnavailable()

try:
    from docxtpl import InlineImage, Subdoc
except ImportError:
    class InlineImage:
        """宿主投影：docxtpl 不在宿主；占位类型仅保 show() 的 isinstance 判型（永不为实例）。"""

    class Subdoc:
        """同上。"""


# ══ 基类投影（改动 2：DAObject/DAList 只取三形态实际调用的方法面，原文逐字）═══
class DAObject:
    """（宿主投影）原 DAObject（util.py 763–1814）只取三形态类段实际调用的
    方法面，原文逐字；问卷属性追问机不迁。"""

    def init(self, *pargs, **kwargs):  # pylint: disable=unused-argument
        """Initialize the object by setting keyword arguments as attributes.

        This method is called by ``__init__`` after the instance name is
        established. Subclasses can override it to perform custom
        initialization while still calling ``super().init()``.

        Args:
            *pargs: Positional arguments (unused in base implementation).
            **kwargs: Each keyword argument is set as an attribute on the
                object.
        """
        for key, the_value in kwargs.items():
            setattr(self, key, the_value)

    @classmethod
    def using(cls, **kwargs):
        """Return a class-with-parameters object for use with DAList/DADict.

        This is used as an argument to ``object_type`` or
        ``appendObject()`` when you want the new objects to be initialized
        with specific keyword arguments.

        Args:
            **kwargs: Keyword arguments that will be passed to the ``init``
                method when new objects of this class are created.

        Returns:
            DAObjectPlusParameters: An object that bundles the class and the
                initialization parameters.
        """
        object_plus = DAObjectPlusParameters()
        object_plus.object_type = cls
        object_plus.parameters = kwargs
        return object_plus

    def __init__(self, *pargs, **kwargs):
        thename = None
        if len(pargs) > 0:
            pargs = list(pargs)
            thename = pargs.pop(0)
        if thename is not None:
            self.has_nonrandom_instance_name = True
        else:
            stack = inspect.stack()
            frame = stack[1][0]
            the_names = frame.f_code.co_names
            # logmessage("co_name is " + str(frame.f_code.co_names))
            if len(the_names) == 2:
                thename = the_names[1]
                self.has_nonrandom_instance_name = True
            elif len(the_names) == 1 and len(stack) > 2 and len(stack[2][0].f_code.co_names) == 2:
                thename = stack[2][0].f_code.co_names[1]
                self.has_nonrandom_instance_name = True
            else:
                thename = get_unique_name()
                self.has_nonrandom_instance_name = False
            del frame
        self.instanceName = str(thename)  # pylint: disable=invalid-name
        self.attrList = []  # pylint: disable=invalid-name
        self.init(*pargs, **kwargs)

    def fix_instance_name(self, old_instance_name, new_instance_name):
        """Replace the instance name prefix for this object and all sub-objects.

        Args:
            old_instance_name (str): The old prefix to replace.
            new_instance_name (str): The new prefix to use.
        """
        self.instanceName = re.sub(r'^' + re.escape(old_instance_name), new_instance_name, self.instanceName)
        for aname in self.__dict__:
            if isinstance(getattr(self, aname), DAObject):
                getattr(self, aname).fix_instance_name(old_instance_name, new_instance_name)
        self.has_nonrandom_instance_name = True

    def set_instance_name(self, thename):
        """Set the instanceName, but only if it has not already been set explicitly.

        Args:
            thename (str): The desired instance name.
        """
        if not self.has_nonrandom_instance_name:
            self.instanceName = thename
            self.has_nonrandom_instance_name = True
        # else:
        #     logmessage("Not resetting name of " + self.instanceName)

    def set_random_instance_name(self):
        """Set the instanceName attribute to a randomly generated value."""
        self.instanceName = str(get_unique_name())
        self.has_nonrandom_instance_name = False

    def _set_instance_name_recursively(self, thename, matching=None):
        """Sets the instanceName attribute, if it is not already set, and that of subobjects."""
        # logmessage("Change " + str(self.instanceName) + " to " + str(thename))
        # if not self.has_nonrandom_instance_name:
        if matching is not None and not self.instanceName.startswith(matching):
            return
        self.instanceName = thename
        self.has_nonrandom_instance_name = True
        for aname in self.__dict__:
            if hasattr(self, aname) and isinstance(getattr(self, aname), DAObject):
                # logmessage("ASDF Setting " + str(thename) + " for " + str(aname))
                getattr(self, aname)._set_instance_name_recursively(thename + '.' + aname, matching=matching)

    def __getattr__(self, thename):
        if thename.startswith('__') or hasattr(self.__class__, thename):
            if 'pending_error' in this_thread.misc:
                pending_error = this_thread.misc['pending_error']
                del this_thread.misc['pending_error']
                raise pending_error
            return object.__getattribute__(self, thename)
        var_name = object.__getattribute__(self, 'instanceName') + "." + thename
        this_thread.misc['pending_error'] = DAAttributeError("name '" + var_name + "' is not defined")
        raise this_thread.misc['pending_error']

    def __setattr__(self, key, the_value):
        if isinstance(the_value, DAObject) and not the_value.has_nonrandom_instance_name:
            the_value.has_nonrandom_instance_name = True
            the_value.instanceName = self.instanceName + '.' + str(key)
        super().__setattr__(key, the_value)

    def __le__(self, other):
        return str(self) <= (str(other) if isinstance(other, DAObject) else other)

    def __ge__(self, other):
        return str(self) >= (str(other) if isinstance(other, DAObject) else other)

    def __gt__(self, other):
        return str(self) > (str(other) if isinstance(other, DAObject) else other)

    def __lt__(self, other):
        return str(self) < (str(other) if isinstance(other, DAObject) else other)

    def __eq__(self, other):
        return self is other

    def __ne__(self, other):
        return self is not other

    def __hash__(self):
        return hash((self.instanceName,))


class DAList(DAObject):
    """（宿主投影）原 DAList（util.py 2329–3892）只取三形态类段实际调用的
    方法面，原文逐字；gather/问数机不迁（worker 会话列表一律以 elements
    显式构造，init 原文即置 gathered=True）。"""

    def init(self, *pargs, **kwargs):
        self.elements = []
        if 'auto_gather' not in kwargs:
            self.auto_gather = True
        if 'ask_number' not in kwargs:
            self.ask_number = False
        if 'minimum_number' not in kwargs:
            self.minimum_number = None
        if 'set_instance_name' in kwargs:
            set_instance_name = kwargs['set_instance_name']
            del kwargs['set_instance_name']
        else:
            set_instance_name = False
        if 'elements' in kwargs:
            for element in kwargs['elements']:
                self.append(element)
            if len(self.elements) > 0:
                self.there_are_any = True
            else:
                self.there_are_any = False
            self.gathered = True
            self.revisit = True
            del kwargs['elements']
            if set_instance_name:
                self._set_instance_name_recursively(self.instanceName)
        if 'object_type' in kwargs:
            if isinstance(kwargs['object_type'], DAObjectPlusParameters):
                self.object_type = kwargs['object_type'].object_type
                self.object_type_parameters = kwargs['object_type'].parameters
            else:
                self.object_type = kwargs['object_type']
                self.object_type_parameters = {}
            del kwargs['object_type']
        if not hasattr(self, 'object_type'):
            self.object_type = None
        if not hasattr(self, 'object_type_parameters'):
            self.object_type_parameters = {}
        if 'complete_attribute' in kwargs:
            self.complete_attribute = kwargs['complete_attribute']
            del kwargs['complete_attribute']
        if not hasattr(self, 'complete_attribute'):
            self.complete_attribute = None
        if 'ask_object_type' in kwargs:
            if kwargs['ask_object_type']:
                self.ask_object_type = True
                self.object_type = None
                self.object_type_parameters = {}
            else:
                self.ask_object_type = False
            del kwargs['ask_object_type']
        if not hasattr(self, 'ask_object_type'):
            self.ask_object_type = False
        super().init(*pargs, **kwargs)

    def fix_instance_name(self, old_instance_name, new_instance_name):
        """Substitutes a different instance name for the object and its subobjects."""
        for item in self.elements:
            if isinstance(item, DAObject):
                item.fix_instance_name(old_instance_name, new_instance_name)
        super().fix_instance_name(old_instance_name, new_instance_name)

    def _set_instance_name_recursively(self, thename, matching=None):
        """Sets the instanceName attribute, if it is not already set, and that of subobjects."""
        indexno = 0
        for item in self.elements:
            if isinstance(item, DAObject):
                item._set_instance_name_recursively(thename + '[' + str(indexno) + ']', matching=matching)
            indexno += 1
        super()._set_instance_name_recursively(thename, matching=matching)

    def _reset_instance_names(self):
        indexno = 0
        for item in self.elements:
            if isinstance(item, DAObject) and item.instanceName.startswith(self.instanceName + '['):
                item._set_instance_name_recursively(self.instanceName + '[' + str(indexno) + ']', matching=self.instanceName + '[')
            indexno += 1

    def _trigger_gather(self):
        """Triggers the gathering process.

        （宿主投影）原 gather() 问题机不迁：worker 列表一律 elements 显式构造
        （gathered=True 时原语义即无操作）；未 gathered 触发即具名
        backend_unavailable，不冒装有数据。
        """
        if get_gathering_mode(self.instanceName) is False:
            if self.auto_gather:
                if hasattr(self, 'gathered') and self.gathered:
                    return
                _backend_unavailable("DAList.gather（问卷收集机不迁；列表须以 elements 显式构造）")
            self.gathered  # pylint: disable=pointless-statement

    def appendObject(self, *pargs, **kwargs):  # pylint: disable=invalid-name
        """Create a new object and append it to the list.

        Args:
            *pargs: An optional first positional argument specifies the class
                (or ``.using()`` result) for the new object. Falls back to
                ``object_type``, then ``new_object_type`` (when
                ``ask_object_type`` is True), then ``DAObject``.
            **kwargs: Additional keyword arguments passed to the new object's
                constructor.

        Returns:
            DAObject: The newly created object appended to the list.
        """
        # logmessage("Called appendObject where len is " + str(len(self.elements)))
        object_function = None
        if len(pargs) > 0:
            pargs = list(pargs)
            object_function = pargs.pop(0)
        new_obj_parameters = {}
        if object_function is None:
            if self.ask_object_type:
                if isinstance(self.new_object_type, DAObjectPlusParameters):
                    object_function = self.new_object_type.object_type
                    new_obj_parameters = self.new_object_type.parameters
                elif isinstance(self.new_object_type, type):
                    object_function = self.new_object_type
                else:
                    raise DAError("new_object_type must be an object type")
            elif self.object_type is not None:
                object_function = self.object_type
                for key, val in self.object_type_parameters.items():
                    new_obj_parameters[key] = val
            else:
                object_function = DAObject
        for key, val in kwargs.items():
            new_obj_parameters[key] = val
        newobject = object_function(self.instanceName + '[' + str(len(self.elements)) + ']', *pargs, **new_obj_parameters)
        self.elements.append(newobject)
        self.there_are_any = True
        if object_function is None and self.ask_object_type and hasattr(self, 'new_object_type'):
            delattr(self, 'new_object_type')
        return newobject

    append_object = appendObject

    def append(self, *pargs, **kwargs):
        """Add one or more items to the end of the list.

        Args:
            *pargs: Items to append. DAObject items without a non-random
                instance name are renamed to match their position in this
                list.
            **kwargs: Pass ``set_instance_name=True`` to force renaming of
                DAObject items even if they already have a non-random name.
        """
        something_added = False
        set_instance_name = kwargs.get('set_instance_name', False)
        for parg in pargs:
            if isinstance(parg, DAObject) and (set_instance_name or (not parg.has_nonrandom_instance_name)):
                parg.fix_instance_name(parg.instanceName, self.instanceName + '[' + str(len(self.elements)) + ']')
            self.elements.append(parg)
            something_added = True
        if something_added and len(self.elements) > 0:
            self.there_are_any = True

    def remove(self, *pargs):
        """Remove items from the list by value.

        Args:
            *pargs: Values to remove. Items not found in the list are
                silently ignored. Sets ``there_are_any`` to False if the
                list becomes empty.
        """
        something_removed = False
        for the_value in pargs:
            if the_value in self.elements:
                self.hook_on_remove(the_value)
                self.elements.remove(the_value)
                something_removed = True
        self._reset_instance_names()
        if something_removed and len(self.elements) == 0:
            self.there_are_any = False

    def insert(self, *pargs):
        """Inserts an item at the given position."""
        self.elements.insert(*pargs)
        self._reset_instance_names()
        self.there_are_any = True

    def count(self, item):
        """Returns the number of times item appears in the list."""
        self._trigger_gather()
        return self.elements.count(item)

    def extend(self, the_list):
        """Adds each of the elements of the given list to the end of the list."""
        self.elements.extend(the_list)

    def first(self):
        """Returns the first element of the list"""
        self._trigger_gather()
        return self.__getitem__(0)  # pylint: disable=unnecessary-dunder-call

    def last(self):
        """Returns the last element of the list"""
        self._trigger_gather()
        if len(self.elements) == 0:
            return self.__getitem__(0)  # pylint: disable=unnecessary-dunder-call
        return self.__getitem__(len(self.elements)-1)  # pylint: disable=unnecessary-dunder-call

    def clear(self):
        """Removes all the items from the list."""
        self.elements = []

    def delitem(self, *pargs):
        """Delete items by index.

        Args:
            *pargs (int): Zero or more index numbers of items to delete.
                Indices that exceed the list length are silently ignored.
        """
        for item in reversed([item for item in pargs if item < len(self.elements)]):
            self.elements.__delitem__(item)  # pylint: disable=unnecessary-dunder-call
        self._reset_instance_names()

    def copy(self):
        """Returns a copy of the list."""
        return self.elements.copy()

    def pop(self, *pargs):
        """Remove an item the list and return it."""
        # self._trigger_gather()
        if len(pargs) == 1:
            self.hook_on_remove(self.elements[pargs[0]])
        elif len(self.elements) > 0:
            self.hook_on_remove(self.elements[-1])
        result = self.elements.pop(*pargs)
        self._reset_instance_names()
        if len(self.elements) == 0:
            self.there_are_any = False
        return result

    def hook_on_gather(self, *pargs, **kwargs):
        """Override this method to run code just before the list is marked as gathered."""

    def hook_after_gather(self, *pargs, **kwargs):
        """Override this method to run code just after the list is marked as gathered."""

    def hook_on_item_complete(self, item, *pargs, **kwargs):
        """Override this method to run code when an item becomes complete.

        Args:
            item: The item that has just been marked complete.
        """

    def hook_on_remove(self, item, *pargs, **kwargs):
        """Override this method to run code when an item is removed from the list.

        Args:
            item: The item being removed.
        """

    def __contains__(self, item):
        self._trigger_gather()
        return self.elements.__contains__(item)

    def __iter__(self):
        self._trigger_gather()
        return self.elements.__iter__()

    def __len__(self):
        if self.ask_number:
            return self._target_or_actual()
        self._trigger_gather()
        return self.elements.__len__()

    def _target_or_actual(self):
        if hasattr(self, 'gathered') and self.gathered:
            return len(self.elements)
        if hasattr(self, 'there_are_any') and not self.there_are_any:
            return 0
        return int(self.target_number)

    def __delitem__(self, index):
        self[index]  # pylint: disable=pointless-statement
        self.elements.__delitem__(index)
        self._reset_instance_names()

    def __reversed__(self):
        self._trigger_gather()
        return self.elements.__reversed__()

    def _fill_up_to(self, index):
        if isinstance(index, str):
            raise DAError("Attempt to fill up " + self.instanceName + " with index " + index)
        if index < 0 and len(self.elements) + index < 0:
            num_to_add = (-1 * index) - len(self.elements)
            if num_to_add > 10:
                raise DAError("Attempt to fill up more than 10 items")
            for i in range(0, num_to_add):  # pylint: disable=unused-variable
                if self.object_type is None or self.ask_object_type:
                    self.elements.append(None)
                else:
                    self.appendObject(self.object_type, **self.object_type_parameters)
        elif len(self.elements) <= index:
            num_to_add = 1 + index - len(self.elements)
            if num_to_add > 10:
                raise DAError("Attempt to fill up more than 10 items")
            for i in range(0, num_to_add):
                if self.object_type is None or self.ask_object_type:
                    self.elements.append(None)
                else:
                    self.appendObject(self.object_type, **self.object_type_parameters)

    def __setitem__(self, index, the_value):
        self._fill_up_to(index)
        if isinstance(the_value, DAObject) and not the_value.has_nonrandom_instance_name:
            the_value.has_nonrandom_instance_name = True
            the_value.instanceName = self.instanceName + '[' + str(index) + ']'
            # the_value._set_instance_name_recursively(self.instanceName + '[' + str(index) + ']')
        return self.elements.__setitem__(index, the_value)

    def __getitem__(self, index):
        try:
            return self.elements[index]
        except Exception:
            if (self.auto_gather and hasattr(self, 'gathered') and not (hasattr(self, '_appending_allowed') and self._appending_allowed)) or this_thread.probing:
                try:
                    logmessage("list index " + str(index) + " out of range on " + str(self.instanceName))
                except Exception:
                    pass
                raise IndexError("list index out of range")
            if self.object_type is None and not self.ask_object_type:
                var_name = object.__getattribute__(self, 'instanceName') + '[' + str(index) + ']'
                # force_gather(var_name)
                raise DAIndexError("name '" + var_name + "' is not defined")
            # logmessage("Calling fill up to")
            self._fill_up_to(index)
            # logmessage("Assuming it is there!")
            return self.elements[index]

    def raise_undefined_index_error(self, index):
        var_name = object.__getattribute__(self, 'instanceName') + '[' + str(index) + ']'
        raise DAIndexError("name '" + var_name + "' is not defined")

    def __repr__(self):
        self._trigger_gather()
        return repr(self.elements)

    def __eq__(self, other):
        self._trigger_gather()
        return self.elements == other

    def __hash__(self):
        return hash((self.instanceName,))


class DAStaticFile(DAObject):
    """（宿主投影）静态文件域不迁（原件 7850–8059）；仅保 DAFile.copy_into 的
    isinstance 判型需要，触其方法即具名 backend_unavailable。"""

    def path(self):
        _backend_unavailable("DAStaticFile.path（静态文件域不迁）")


# ═══════════ 原件类段（逐字复制；行段注释=原 util.py 行号）═══════════
# ─── 原件 util.py 6315–7314：class DAFile(DAObject) ───
class DAFile(DAObject):
    """Represent an uploaded, generated, or stored file in a docassemble interview.

    DAFile objects track a file by a server-side number and offer methods to
    read, write, convert, and display the file.

    Attributes:
        number (int): Internal file number used to locate the file on the
            server.
        ok (bool): True when the file has been initialized with a valid
            number.
        filename (str): Original or assigned filename, including extension.
        extension (str): Lowercase file extension (e.g., ``'pdf'``, ``'docx'``).
        mimetype (str): MIME type of the file.
        initialized (bool): True after the file storage slot has been created.
        alt_text (str): Alternative text for image display.
    """

    def init(self, *pargs, **kwargs):
        if 'filename' in kwargs:
            self.filename = kwargs['filename']
            self.has_specific_filename = True
        else:
            self.has_specific_filename = False
        if 'mimetype' in kwargs:
            self.mimetype = kwargs['mimetype']
        if 'extension' in kwargs:
            self.extension = kwargs['extension']
        if 'content' in kwargs:
            self.content = kwargs['content']
        if 'markdown' in kwargs:
            self.markdown = kwargs['markdown']
        if 'alt_text' in kwargs:
            self.alt_text = kwargs['alt_text']
        if 'number' in kwargs:
            self.number = kwargs['number']
            self.ok = True
            self.initialized = True
        else:
            self.ok = False
        if hasattr(self, 'extension') and self.extension == 'pdf':
            if 'make_thumbnail' in kwargs and kwargs['make_thumbnail']:
                self._make_pdf_thumbnail(kwargs['make_thumbnail'])
            if 'make_pngs' in kwargs and kwargs['make_pngs']:
                self._make_pngs_for_pdf()

    def convert_to(self, output_extension, output_to=None):
        """Convert this file to a different format.

        Args:
            output_extension (str): Target file extension (e.g., ``'pdf'``).
            output_to (DAFile or DAFileList, optional): Destination file
                object. Defaults to converting this file in-place.

        Raises:
            DAError: If the file type cannot be identified or the conversion
                is not supported.
        """
        if output_to is None:
            output_to = self
        elif isinstance(output_to, DAFileList):
            output_to = output_to.elements[0]
        if not isinstance(output_to, DAFile):
            raise DAError("convert_to: output_to must be a DAFile")
        self.retrieve()
        if hasattr(self, 'extension'):
            input_extension = self.extension
        elif hasattr(self, 'filename'):
            input_extension, input_mimetype = get_ext_and_mimetype(self.filename)  # pylint: disable=assignment-from-none,unpacking-non-sequence,unused-variable
        else:
            raise DAError("DAFile.convert: could not identify file type")
        output_extension = output_extension.strip().lower()
        if output_to is self and output_extension == input_extension:
            return
        if hasattr(self, 'filename'):
            output_filename = re.sub(r'\.[^\.]+$', '.' + output_extension, self.filename)
        else:
            output_filename = 'file.' + output_extension
        input_path = self.path()
        if output_to is self:
            temp_file = tempfile.NamedTemporaryFile(prefix="datemp", suffix=input_extension, delete=False)
            shutil.copyfile(input_path, temp_file.name)
            input_path = temp_file.name
        output_to.initialize(extension=output_extension, filename=output_filename, reinitialize=output_to.ok)
        if input_extension == output_extension:
            shutil.copyfile(input_path, output_to.path())
        elif input_extension in ("docx", "doc", "odt", "rtf", "png", "jpg", "tif") and output_extension == "pdf":
            shutil.copyfile(concatenate_files([input_path]), output_to.path())
        elif input_extension in ("docx", "doc", "odt", "rtf") and output_extension in ("docx", "doc", "odt", "rtf"):
            if not convert_file(input_path, output_to.path(), input_extension, output_extension):
                raise DAError("Could not convert file")
        elif input_extension in ("docx", "doc", "odt", "rtf") and output_extension == 'md':
            if can_convert_word_to_markdown():
                result = word_to_markdown(input_path, input_extension)
            else:
                result = None
            if result is None:
                raise DAError("Could not convert file")
            shutil.copyfile(result.name, output_to.path())
        elif input_extension in ("png", "jpg", "tif") and output_extension in ("png", "jpg", "tif"):
            the_image = Image.open(input_path)
            if input_extension == 'png':
                rgb_image = the_image.convert('RGB')
                rgb_image.save(output_to.path())
            else:
                the_image.save(output_to.path())
        else:
            raise DAError("DAFile.convert: could not identify file type")
        output_to.commit()
        output_to.retrieve()

    def fix_up(self):
        """Attempt to repair the file in-place if it is corrupt or malformed.

        Raises:
            Exception: If the file is corrupt and cannot be repaired.
        """
        if not self.ok and not hasattr(self, 'content'):
            self.initialized  # pylint: disable=pointless-statement
        if hasattr(self, 'extension'):
            if self.extension == 'pdf':
                apply_qpdf(self.path())
            elif self.extension == 'gif':
                fix_gif(self.path())
            elif self.extension == 'png':
                fix_png(self.path())
            elif self.extension == 'jpg':
                fix_jpg(self.path())
            elif self.extension == 'docx':
                fix_docx(self.path())
            elif self.extension in ('odt', 'doc', 'rtf'):
                fix_word_processing(self.path(), self.extension)

    def set_alt_text(self, alt_text):
        """Set the alternative text for the file (used in image display).

        Args:
            alt_text (str): The alt text to associate with this file.
        """
        self.alt_text = alt_text

    def get_alt_text(self):
        """Return the alternative text for the file, or None if not set.

        Returns:
            str or None: The alt text string, or None if not defined.
        """
        if hasattr(self, 'alt_text'):
            return str(self.alt_text)
        return None

    def set_mimetype(self, mimetype):
        """Set the MIME type of the file and update the extension accordingly.

        Args:
            mimetype (str): MIME type string (e.g., ``'image/jpeg'``).
        """
        self.mimetype = mimetype
        if mimetype == 'image/jpeg':
            self.extension = 'jpg'
        else:
            self.extension = re.sub(r'^\.', '', mimetypes.guess_extension(mimetype))

    def __str__(self):
        return str(self.show())

    def initialize(self, **kwargs):
        """Create the file on the server if it does not already exist and prepare it for use.

        Args:
            **kwargs: Accepts ``filename`` (str), ``mimetype`` (str),
                ``extension`` (str), ``content`` (str), ``markdown`` (str),
                ``alt_text`` (str), ``number`` (int), and
                ``reinitialize`` (bool). Pass ``reinitialize=True`` to delete
                the existing file and create a fresh one.
        """
        # logmessage("initialize")
        to_delete = []
        for key, val in kwargs.items():
            if val is None:
                to_delete.append(key)
        for key in to_delete:
            del kwargs[key]
        if kwargs.get('reinitialize', False):
            if hasattr(self, 'mimetype'):
                del self.mimetype
            if hasattr(self, 'extension'):
                del self.extension
            if hasattr(self, 'filename'):
                del self.filename
            if hasattr(self, 'number'):
                get_saved_file_class()(self.number).delete()
                del self.number
            self.ok = False
            if hasattr(self, 'initialized'):
                del self.initialized
            self.has_specific_filename = False
            if hasattr(self, 'file_info'):
                del self.file_info
            for prefix in ('page', 'screen'):
                if hasattr(self, '_task' + prefix):
                    delattr(self, '_task' + prefix)
        if 'filename' in kwargs and kwargs['filename']:
            self.filename = kwargs['filename']
            self.has_specific_filename = True
        if 'mimetype' in kwargs:
            self.mimetype = kwargs['mimetype']
        if 'extension' in kwargs:
            self.extension = kwargs['extension']
        if 'content' in kwargs:
            self.content = kwargs['content']
        if 'markdown' in kwargs:
            self.markdown = kwargs['markdown']
        if 'alt_text' in kwargs:
            self.alt_text = kwargs['alt_text']
        if 'number' in kwargs:
            self.number = kwargs['number']
            self.ok = True
        if hasattr(self, 'extension'):
            self.extension = secure_filename(self.extension)
        if not hasattr(self, 'filename'):
            if hasattr(self, 'extension'):
                self.filename = kwargs.get('filename', 'file.' + self.extension)
            else:
                self.filename = kwargs.get('filename', 'file.txt')
        self.filename = secure_filename_unicode_ok(self.filename)
        if self.filename == '':
            if hasattr(self, 'extension'):
                self.filename = 'file.' + self.extension
            else:
                self.filename = 'file.txt'
        if hasattr(self, 'number'):
            should_not_exist = False
        else:
            yaml_filename = None
            uid = None
            if hasattr(this_thread, 'current_info'):
                yaml_filename = this_thread.current_info.get('yaml_filename', None)
            uid = get_uid()
            self.number = get_new_file_number(uid, secure_filename_spaces_ok(self.filename) or 'file.txt', yaml_file_name=yaml_filename)  # pylint: disable=assignment-from-none
            self.ok = True
            self.extension, self.mimetype = get_ext_and_mimetype(self.filename)  # pylint: disable=assignment-from-none,unpacking-non-sequence
            should_not_exist = True
        self.retrieve()
        the_path = self.path()
        if not (os.path.isfile(the_path) or os.path.islink(the_path)):
            sf = get_saved_file_class()(self.number, extension=self.extension, fix=True, should_not_exist=should_not_exist)
            sf.save()
        self.initialized = True

    def retrieve(self):
        """Ensure the file is available locally and update ``file_info``.

        Raises:
            DAError: If the file cannot be retrieved.
        """
        if not self.ok:
            self.initialize()
        if not hasattr(self, 'number'):
            raise DAError("Cannot retrieve a file without a file number.")
        this_thread.open_files.add(self)
        # logmessage("Retrieve: calling file finder")
        if self.has_specific_filename:
            self.file_info = file_number_finder(self.number, filename=self.filename)
        else:
            self.file_info = file_number_finder(self.number)
        if self.file_info is None:
            raise DAError("Could not retrieve file " + str(self.number))
        if 'path' not in self.file_info:
            raise DAError("Could not retrieve file: " + repr(self.file_info))
        self.extension = self.file_info.get('extension', None)
        self.mimetype = self.file_info.get('mimetype', None)
        self.persistent = self.file_info['persistent']
        self.private = self.file_info['private']

    def size_in_bytes(self):
        """Return the size of the file in bytes.

        Returns:
            int: Number of bytes in the file.
        """
        self.retrieve()
        the_path = self.path()
        return os.path.getsize(the_path)

    def slurp(self, auto_decode=True):
        """Return the entire contents of the file as a string or bytes.

        Args:
            auto_decode (bool): If True (the default), return a ``str`` for
                text and JSON files; otherwise return ``bytes``.

        Returns:
            str or bytes: File contents.

        Raises:
            DAError: If the file does not yet exist on disk.
        """
        self.retrieve()
        the_path = self.path()
        if not os.path.isfile(the_path):
            raise DAError("File " + str(the_path) + " does not exist yet.")
        if auto_decode and hasattr(self, 'mimetype') and (self.mimetype.startswith('text') or self.mimetype in ('application/json', 'application/javascript')):
            with open(the_path, 'r', encoding='utf-8') as f:
                return f.read()
        else:
            with open(the_path, 'rb') as f:
                return f.read()

    def readlines(self):
        """Return the lines of the file as a list of strings.

        Returns:
            list[str]: Lines of the file including newline characters.

        Raises:
            DAError: If the file does not yet exist on disk.
        """
        self.retrieve()
        the_path = self.path()
        if not os.path.isfile(the_path):
            raise DAError("File does not exist yet.")
        with open(the_path, 'r', encoding='utf-8') as f:
            return f.readlines()

    def write(self, content, binary=False):
        """Write content to the file, replacing any existing contents.

        Args:
            content (str or bytes): The content to write.
            binary (bool): If True, open the file in binary mode for writing
                bytes. Defaults to False.
        """
        self.retrieve()
        the_path = self.file_info['path']
        if binary:
            with open(the_path, 'wb') as f:
                f.write(content)
        else:
            with open(the_path, 'w', encoding='utf-8') as f:
                f.write(content)
        self.retrieve()

    def copy_into(self, other_file):
        """Replace this file's contents with the contents of another file.

        Args:
            other_file (DAFile, DAFileList, DAFileCollection, DAStaticFile,
                or str): Source file object or filesystem path.
        """
        if isinstance(other_file, (DAFile, DAFileList, DAFileCollection, DAStaticFile)):
            filepath = other_file.path()
        else:
            filepath = other_file
        self.retrieve()
        shutil.copyfile(filepath, self.file_info['path'])
        self.retrieve()

    def extract_pages(self, first=None, last=None, output_to=None):
        if first is None:
            first = 1
        elif not isinstance(first, int):
            raise DAError("extract_pages: first must be an integer")
        if first < 1:
            raise DAError("extract_pages: first must be 1 or greater")
        if last is None:
            last = ''
        elif not isinstance(last, int):
            raise DAError("extract_pages: last must be an integer")
        elif last < first:
            raise DAError("extract_pages: last must greater than or equal to first")
        self.retrieve()
        if output_to is None:
            output_to = DAFile()
            output_to.set_random_instance_name()
        elif isinstance(output_to, DAFileList):
            output_to = output_to.elements[0]
        else:
            raise DAError("extract_pages: output_to must be a DAFile")
        input_filename = self.filename
        input_path = self.path()
        if output_to is self:
            temp_file = tempfile.NamedTemporaryFile(prefix="datemp", suffix=".pdf", delete=False)
            shutil.copyfile(input_path, temp_file.name)
            input_path = temp_file.name
        output_to.initialize(extension='pdf', filename=input_filename, reinitialize=output_to.ok)
        try:
            extract_pages(input_path, output_to.path(), first, last)
        except BaseException as err:
            raise DAError("extract_pages: " + str(err))
        output_to.retrieve()
        output_to.commit()
        return output_to

    def bates_number(self, *pargs, **kwargs):
        """Apply Bates numbering to this file or a set of provided files.

        Args:
            *pargs: Optional source files (DAFile, DAFileList, DAFileCollection,
                or DAStaticFile) to Bates-number. If none provided, this file
                is used.
            **kwargs: Accepts ``filename`` (str), ``prefix`` (str, default
                ``'TEST'``), ``digits`` (int, default 5), ``start`` (int,
                default 1), ``area`` (str, one of ``'TOP_LEFT'``,
                ``'TOP_RIGHT'``, ``'BOTTOM_RIGHT'``, ``'BOTTOM_LEFT'``),
                ``font_size`` (int, default 10),
                ``offset_horizontal`` (int), ``offset_vertical`` (int).

        Raises:
            DAError: If Bates numbering fails.
        """
        docs = []
        all_pdf = True
        for other_file in pargs:
            if isinstance(other_file, DAFileList):
                for other_file_sub in other_file.elements:
                    if not other_file._is_pdf():
                        all_pdf = False
                    docs.append(other_file_sub)
            elif isinstance(other_file, DAFileCollection):
                if not hasattr(other_file, 'pdf'):
                    raise DAError('bates_number: DAFileCollection object did not have pdf attribute.')
                docs.append(other_file.pdf)
            elif isinstance(other_file, DAStaticFile):
                if not other_file._is_pdf():
                    all_pdf = False
                docs.append(other_file)
            else:
                all_pdf = False
                docs.append(other_file)
        if len(docs) == 0:
            if not self._is_pdf():
                all_pdf = False
            docs.append(self)
        if not all_pdf:
            docs = [pdf_concatenate(docs).path()]
        filename = kwargs.get('filename', None)
        prefix = kwargs.get('prefix') or 'TEST'
        digits = kwargs.get('digits') or 5
        start = kwargs.get('start') or 1
        area = kwargs.get('area') or None
        font_size = kwargs.get('font_size') or 10
        offset_horizontal = kwargs.get('offset_horizontal') or 15
        offset_vertical = kwargs.get('offset_vertical') or 15
        if area is None:
            area = 'BOTTOM_RIGHT'
        if area not in ('TOP_LEFT', 'TOP_RIGHT', 'BOTTOM_RIGHT', 'BOTTOM_LEFT'):
            raise DAError("bates_number: area must be one of TOP_LEFT, TOP_RIGHT, BOTTOM_RIGHT, or BOTTOM_LEFT")
        if filename is None:
            filename = 'file.pdf'
        args = [os.path.join(get_configuration()['modules'], 'bin', 'python'), '-m', 'docassemble.base.bates', '--prefix', str(prefix), '--digits', str(digits), '--start', str(start), '--area', area, '--font-size', str(font_size), '--offset-horizontal', str(offset_horizontal), '--offset-vertical', str(offset_vertical)]
        for doc in docs:
            if isinstance(doc, str):
                args.append(doc)
            else:
                args.append(doc.path())
        the_dir = tempfile.mkdtemp(prefix='SavedFile')
        try:
            result = subprocess.run(args, cwd=the_dir, timeout=300, check=False).returncode
        except subprocess.TimeoutExpired:
            logmessage("bates_number: took too long")
            result = 1
        if result != 0:
            raise DAError("bates_number: failure during processing; return value " + str(result) + " after " + ' '.join(args))
        outfiles = [os.path.join(the_dir, f) for f in os.listdir(the_dir) if f.endswith('.pdf')]
        if len(outfiles) == 0:
            raise DAError("bates_number: no files found in " + the_dir)
        self.initialize(filename=filename, extension='pdf', mimetype='application/pdf', reinitialize=True)
        if len(outfiles) > 1:
            shutil.copyfile(pdf_concatenate(sorted(outfiles)).path(), self.file_info['path'])
        else:
            shutil.copyfile(outfiles[0], self.file_info['path'])
        del self.file_info
        self._make_pdf_thumbnail(1)
        self.commit()
        self.retrieve()

    def make_ocr_pdf(self, *pargs, **kwargs):
        """Replace this file's contents with an OCR'd PDF of this or other files.

        Args:
            *pargs: Optional source files to OCR. Defaults to this file.
            **kwargs: Accepts ``language`` (str), ``psm`` (int), and
                ``preserve_color`` (bool).
        """
        lang = get_ocr_language(kwargs.get('language', None))
        ocr_pdf(*pargs, target=self, filename=kwargs.get('filename', None), lang=lang, psm=kwargs.get('psm', None), preserve_color=kwargs.get('preserve_color', False))

    def make_ocr_pdf_in_background(self, *pargs, **kwargs):
        """Asynchronously replace this file's contents with an OCR'd PDF.

        Starts a background Celery task. The result is a chord handle.

        Args:
            *pargs: Optional source files to OCR. Defaults to this file.
            **kwargs: Accepts ``language`` (str), ``psm`` (int),
                ``preserve_color`` (bool), ``dafilelist`` (DAFileList), and
                ``filename`` (str).

        Returns:
            AsyncResult: A Celery chord handle for the background task.
        """
        lang = get_ocr_language(kwargs.get('language', None))
        args = {'yaml_filename': this_thread.current_info['yaml_filename'], 'user': this_thread.current_info['user'], 'user_code': this_thread.current_info['session'], 'secret': this_thread.current_info['secret'], 'url': this_thread.current_info['url'], 'url_root': this_thread.current_info['url_root'], 'language': lang, 'psm': kwargs.get('psm', None), 'x': None, 'y': None, 'W': None, 'H': None, 'extra': None, 'message': None, 'pdf': True, 'preserve_color': kwargs.get('preserve_color', False), 'target': self, 'dafilelist': kwargs.get('dafilelist', None), 'filename': kwargs.get('filename', None)}
        celery_app = get_celery_app()
        collector = celery_app.signature('tasks.ocr_finalize', kwargs=args)
        docs = []
        for parg in pargs:
            if isinstance(parg, DAFileList):
                docs.extend(parg.elements)
            elif isinstance(parg, list):
                docs.extend(parg)
            else:
                docs.append(parg)
        todo = []
        indexno = 0
        for image_file in docs:
            if hasattr(image_file, 'extension') and image_file.extension in ('docx', 'doc', 'odt', 'rtf'):
                todo.append(celery_app.signature('tasks.ocr_dummy', args=[image_file, indexno], kwargs=args))
                indexno += 1
            elif hasattr(image_file, 'extension') and image_file._is_pdf() and hasattr(image_file, 'has_ocr') and image_file.has_ocr:
                todo.append(celery_app.signature('tasks.ocr_dummy', args=[image_file, indexno], kwargs=args))
                indexno += 1
            else:
                for item in ocr_page_tasks(image_file, **args):
                    todo.append(celery_app.signature('tasks.ocr_page', args=[indexno], kwargs=item))
                    indexno += 1
        if len(todo) == 0:
            if hasattr(self, 'extension') and self.extension in ('docx', 'doc', 'odt', 'rtf'):
                todo.append(celery_app.signature('tasks.ocr_dummy', args=[self, indexno], kwargs=args))
                indexno += 1
            elif self._is_pdf() and hasattr(self, 'has_ocr') and self.has_ocr:
                todo.append(celery_app.signature('tasks.ocr_dummy', args=[self, indexno], kwargs=args))
                indexno += 1
            else:
                for item in ocr_page_tasks(self, **args):
                    todo.append(celery_app.signature('tasks.ocr_page', args=[indexno], kwargs=item))
                    indexno += 1
        return chord(todo)(collector)  # pylint: disable=assignment-from-none

    def _is_pdf(self):
        if hasattr(self, 'extension') and self.extension.lower() == 'pdf':
            return True
        if hasattr(self, 'mimetype') and self.mimetype == 'application/pdf':
            return True
        return False

    def get_docx_variables(self):
        """Return a list of Jinja2 variable names used in a DOCX template file.

        Returns:
            list[str]: Variable names referenced in the document template.
        """
        return get_docx_variables(self.path())

    def get_pdf_fields(self):
        """Return a list of form fields found in the PDF document.

        Returns:
            list[tuple]: Each tuple contains field information: name, value,
                position, page number, field type, and flags.
        """
        results = []
        all_items = read_fields(self.path())
        if all_items is not None:
            for item in all_items:
                the_type = re.sub(r'[^/A-Za-z]', '', str(item[4]))
                if the_type == 'None':
                    the_type = None
                result = (item[0], '' if item[1] == 'something' else item[1], item[2], item[3], the_type, item[5])
                results.append(result)
        return results

    def from_url(self, url):
        """Download content from a URL and store it as this file's contents.

        Args:
            url (str): The URL to download.
        """
        self.retrieve()
        try:
            with requests.get(url, stream=True, timeout=60) as r:
                r.raise_for_status()
                with open(self.file_info['path'], 'wb') as fp:
                    for chunk in r.iter_content(8192):
                        fp.write(chunk)
        except requests.exceptions.HTTPError as err:
            raise DAError("from_url: Error %s" % (str(err),))
        self.retrieve()

    def uses_acroform(self):
        """Return True if the PDF file uses AcroForm fields.

        Returns:
            bool: True if the file uses AcroForm; False otherwise.
        """
        if not hasattr(self, 'file_info'):
            self.retrieve()
        return self.file_info.get('acroform', False)

    def is_encrypted(self):
        """Return True if the file is an encrypted PDF.

        Returns:
            bool: True if the file is an encrypted PDF; False otherwise.
        """
        if not hasattr(self, 'file_info'):
            self.retrieve()
        return self.file_info.get('encrypted', False)

    def _make_pdf_thumbnail(self, page, both_formats=False):
        """Creates a page image for the first page of a PDF file."""
        if not hasattr(self, 'file_info'):
            self.retrieve()
        max_pages = 1 + int(self.file_info['pages'])
        formatter = '%0' + str(len(str(max_pages))) + 'd'
        the_path = self.file_info['path'] + 'screen-' + (formatter % int(page)) + '.png'
        if not os.path.isfile(the_path):
            fg_make_png_for_pdf(self, 'screen', page=page)
        if both_formats:
            the_path = self.file_info['path'] + 'page-' + (formatter % int(page)) + '.png'
            if not os.path.isfile(the_path):
                fg_make_png_for_pdf(self, 'page', page=page)

    def pngs_ready(self):
        """Return True if the PNG page images for the PDF have been generated.

        Returns:
            bool: True if all PNG images are ready; False otherwise.
        """
        self._make_pngs_for_pdf()
        if task_ready(self._taskscreen) and task_ready(self._taskpage):
            return True
        return False

    def _delete_pngs(self):
        self.retrieve()
        did_something = False
        for prefix in ('page', 'screen'):
            test_path = self.file_info['path'] + prefix + '-in-progress'
            if os.path.isfile(test_path):
                while (os.path.isfile(test_path) and time.time() - os.stat(test_path)[stat.ST_MTIME]) < 10:
                    logmessage("Waiting for test path to go away")
                    if not os.path.isfile(test_path):
                        break
                    time.sleep(1)
                    self.commit()
                    self.retrieve()
            if os.path.isfile(test_path) and hasattr(self, '_task' + prefix):
                wait_for_task(getattr(self, '_task' + prefix), timeout=10)
                self.commit()
                self.retrieve()
            if os.path.isfile(test_path):
                did_something = True
                os.remove(test_path)
            if hasattr(self, '_task' + prefix):
                delattr(self, '_task' + prefix)
            the_dir = os.path.dirname(self.file_info['path'])
            to_remove = []
            for f in os.listdir(the_dir):
                the_path = os.path.join(the_dir, f)
                if the_path.endswith('.png') and the_path.startswith(self.file_info['path'] + prefix + '-'):
                    to_remove.append(the_path)
            for file_to_remove in to_remove:
                try:
                    os.remove(file_to_remove)
                    did_something = True
                except:
                    logmessage("Unable to remove png file " + file_to_remove)
        if did_something:
            self.commit()
            self.retrieve()

    def _make_pngs_for_pdf(self):
        if not hasattr(self, '_taskscreen'):
            setattr(self, '_taskscreen', server_make_png_for_pdf(self, 'screen'))
        if not hasattr(self, '_taskpage'):
            setattr(self, '_taskpage', server_make_png_for_pdf(self, 'page'))

    def num_pages(self):
        """Return the number of pages in the file.

        Returns:
            int: Number of pages for a PDF; 1 for all other file types.

        Raises:
            DAError: If the file has no file number assigned.
        """
        if not self.ok:
            self.initialized  # pylint: disable=pointless-statement
        if not hasattr(self, 'number'):
            raise DAError("Cannot get pages in file without a file number.")
        if not hasattr(self, 'file_info'):
            self.retrieve()
        if hasattr(self, 'mimetype'):
            if self.mimetype != 'application/pdf':
                return 1
            if 'pages' not in self.file_info:
                return 1
            return self.file_info['pages']
        return 1

    def _pdf_page_path(self, page):
        if not self.ok:
            self.initialized  # pylint: disable=pointless-statement
        if not hasattr(self, 'number'):
            raise DAError("Cannot get path of file without a file number.")
        self.retrieve()
        if 'fullpath' not in self.file_info:
            raise DAError("fullpath not found.")
        return self.file_info['path'] + 'page' + str(page) + '.pdf'

    def _path_ready(self, the_path):
        if os.path.isfile(the_path):
            if time.time() - os.stat(the_path)[stat.ST_MTIME] < 3:
                time.sleep(1)
            return True
        return False

    def page_path(self, page, prefix, wait=True):
        """Return the filesystem path for a PDF page image.

        Args:
            page (int): One-based page number.
            prefix (str): Image type prefix, either ``'page'`` or ``'screen'``.
            wait (bool): If True, wait for the image to be generated if not
                yet ready. Defaults to True.

        Returns:
            str or None: Filesystem path to the PNG image, or None if not
                ready and ``wait`` is False.

        Raises:
            DAError: If the file has no number or page count information.
        """
        if not self.ok:
            self.initialized  # pylint: disable=pointless-statement
        if not hasattr(self, 'number'):
            raise DAError("Cannot get path of file without a file number.")
        self.retrieve()
        if 'fullpath' not in self.file_info:
            raise DAError("fullpath not found.")
        if 'pages' not in self.file_info:
            raise DAError("number of pages not found. " + repr(self.file_info))
        max_pages = 1 + int(self.file_info['pages'])
        formatter = '%0' + str(len(str(max_pages))) + 'd'
        the_path = self.file_info['path'] + prefix + '-' + (formatter % int(page)) + '.png'
        if self._path_ready(the_path):
            return the_path
        test_path = self.file_info['path'] + prefix + '-in-progress'
        # logmessage("Test path is " + test_path)
        if wait and os.path.isfile(test_path):
            while (os.path.isfile(test_path) and time.time() - os.stat(test_path)[stat.ST_MTIME]) < 10:
                if not os.path.isfile(test_path):
                    break
                time.sleep(3)
                self.commit()
                self.retrieve()
                if self._path_ready(the_path):
                    return the_path
        if self._path_ready(the_path):
            return the_path
        if os.path.isfile(test_path) and hasattr(self, '_task' + prefix):
            if wait:
                tries = 4
                while tries > 0:
                    wait_for_task(getattr(self, '_task' + prefix))
                    self.commit()
                    self.retrieve()
                    if self._path_ready(the_path):
                        return the_path
                    tries -= 1
            else:
                return None
        if self._path_ready(the_path):
            return the_path
        if hasattr(self, '_task' + prefix):
            if wait:
                tries = 4
                while tries > 0:
                    wait_for_task(getattr(self, '_task' + prefix))
                    self.commit()
                    self.retrieve()
                    if self._path_ready(the_path):
                        return the_path
                    tries -= 1
        if wait:
            fg_make_png_for_pdf(self, prefix, page=page)
        if os.path.isfile(the_path):
            return the_path
        return None

    def cloud_path(self, filename=None):
        """Return the cloud storage path for the file, or None if cloud storage is not enabled.

        Args:
            filename (str, optional): Specific filename within the file's
                cloud storage directory.

        Returns:
            str or None: Cloud storage path (S3 or Azure Blob), or None.

        Raises:
            DAError: If the file has no file number assigned.
        """
        if not self.ok and not hasattr(self, 'content'):
            self.initialized  # pylint: disable=pointless-statement
        if not hasattr(self, 'number'):
            raise DAError("Cannot get the cloud path of file without a file number.")
        return get_saved_file_class()(self.number, fix=False).cloud_path(filename)

    def path(self):
        """Return the filesystem path at which the file can be accessed.

        Returns:
            str: Absolute filesystem path to the file.

        Raises:
            DAError: If the file has no file number assigned or the path
                cannot be determined.
        """
        # logmessage("path")
        if not self.ok and not hasattr(self, 'content'):
            self.initialized  # pylint: disable=pointless-statement
        if not hasattr(self, 'number'):
            raise DAError("Cannot get path of file without a file number.")
        # if not hasattr(self, 'file_info'):
        self.retrieve()
        if 'fullpath' not in self.file_info:
            raise DAError("fullpath not found.")
        return self.file_info['fullpath']

    def commit(self):
        """Persist any changes to the file so they are available in the future."""
        if hasattr(self, 'number'):
            sf = get_saved_file_class()(self.number, fix=True)
            sf.finalize()

    def show(self, width=None, wait=True, alt_text=None):
        """Return markup that displays the file inline.

        Args:
            width (str or int, optional): Display width for images.
            wait (bool): If True, wait for PDF page images to be generated
                before returning markup. Defaults to True.
            alt_text (str, optional): Alternative text for the image.

        Returns:
            str: Markup string for embedding the file in interview output.
        """
        if not self.ok:
            if hasattr(self, 'content'):
                return ''
            self.initialized  # pylint: disable=pointless-statement
        if hasattr(self, 'number') and hasattr(self, 'extension') and self.extension == 'pdf' and wait:
            self.page_path(1, 'page')
        if self.mimetype == 'text/markdown':
            the_template = DATemplate(content=self.slurp())
            return str(the_template)
        if self.mimetype == 'text/plain':
            the_content = self.slurp()
            return the_content
        if alt_text is None:
            alt_text = self.get_alt_text()
        if this_thread.evaluation_context == 'docx':
            if self.mimetype == 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
                return docassemble.base.file_docx.include_docx_template(self, _use_jinja2=False)
            if self.mimetype in ('application/pdf', 'application/rtf', 'application/vnd.oasis.opendocument.text', 'application/msword'):
                return self._pdf_pages(width)
            return docassemble.base.file_docx.image_for_docx(self.number, this_thread.current_question, this_thread.misc.get('docx_template', None), width=width, alt_text=alt_text)
        if width is not None:
            the_width = str(width)
        else:
            the_width = 'None'
        if alt_text is not None:
            the_alt_text = re.sub(r'\]', '', str(alt_text))
        else:
            the_alt_text = 'None'
        return '[FILE ' + str(self.number) + ', ' + the_width + ', ' + the_alt_text + ']'

    def _pdf_pages(self, width):
        file_info = file_finder(self.number, question=this_thread.current_question)
        if 'path' not in file_info:
            return ''
        return docassemble.base.file_docx.pdf_pages(file_info, width)

    def url_for(self, **kwargs):
        """Return a URL at which the file can be accessed.

        Args:
            **kwargs: Accepts ``temporary`` (bool), ``external`` (bool), and
                ``attachment`` (bool).

        Returns:
            str: URL string for the file.
        """
        if kwargs.get('temporary', False) and 'external' not in kwargs:
            kwargs['_external'] = True
        if kwargs.get('external', False):
            kwargs['_external'] = True
            del kwargs['external']
        if kwargs.get('attachment', False):
            kwargs['_attachment'] = True
            del kwargs['attachment']
        return url_finder(self, **kwargs)

    def set_attributes(self, **kwargs):
        """Set server-side attributes for the file.

        Args:
            **kwargs: Accepts ``private`` (bool), ``persistent`` (bool), and
                ``filename`` (str).
        """
        if 'private' in kwargs and kwargs['private'] in [True, False]:
            self.private = kwargs['private']
        if 'persistent' in kwargs and kwargs['persistent'] in [True, False]:
            self.persistent = kwargs['persistent']
        if 'filename' in kwargs:
            self.filename = secure_filename_unicode_ok(kwargs['filename'])
            if kwargs['filename'] == '':
                if hasattr(self, 'extension'):
                    self.extension = secure_filename(self.extension)
                    self.filename = 'file.' + self.extension
                else:
                    self.filename = 'file.txt'
                kwargs['filename'] = secure_filename_spaces_ok(self.filename)
        if 'session' in kwargs:
            del kwargs['session']
        return file_set_attributes(self.number, **kwargs)

    def user_access(self, *pargs, **kwargs):
        """Grant or revoke access to the file for specific users.

        Args:
            *pargs: User objects whose access should be modified.
            **kwargs: Accepts ``allow`` (bool, default True) and ``access``
                (str) to specify access level.
        """
        allow_user_id = []
        allow_email = []
        disallow_user_id = []
        disallow_email = []
        disallow_all = False
        for item in pargs:
            if isinstance(item, str):
                m = re.search('^[0-9]+$', item)
                if m:
                    item = int(item)
            if isinstance(item, int):
                allow_user_id.append(item)
            elif isinstance(item, str):
                allow_email.append(item)
        if 'disallow' in kwargs:
            disallow = kwargs['disallow']
            if disallow == 'all':
                allow_user_id = []
                allow_email = []
                disallow_all = True
            else:
                if isinstance(disallow, (int, str)):
                    disallow = [disallow]
                if isinstance(disallow, (list, DAList)):
                    for item in disallow:
                        if isinstance(item, str):
                            m = re.search('^[0-9]+$', item)
                            if m:
                                item = int(item)
                        if isinstance(item, int):
                            disallow_user_id.append(item)
                        elif isinstance(item, str):
                            disallow_email.append(item)
        return file_user_access(self.number, allow_user_id=allow_user_id, allow_email=allow_email, disallow_user_id=disallow_user_id, disallow_email=disallow_email, disallow_all=disallow_all)

    def privilege_access(self, *pargs, **kwargs):
        """Grant or revoke access to the file for users with specific privileges.

        Args:
            *pargs (str): Privilege names to grant access.
            **kwargs: Accepts ``disallow`` (str, list, or ``'all'``) to
                revoke access from named privileges or all privileges.
        """
        allow = []
        disallow = []
        disallow_all = False
        for item in pargs:
            if isinstance(item, str):
                allow.append(item)
        if 'disallow' in kwargs:
            disallow_arg = kwargs['disallow']
            if disallow_arg == 'all':
                allow = []
                disallow_all = True
            else:
                if isinstance(disallow_arg, str):
                    disallow_arg = [disallow_arg]
                if isinstance(disallow_arg, (list, DAList)):
                    for item in disallow_arg:
                        if isinstance(item, str):
                            disallow.append(item)
        return file_privilege_access(self.number, allow=allow, disallow=disallow, disallow_all=disallow_all)


# ─── 原件 util.py 7317–7567：class DAFileCollection(DAObject) ───
class DAFileCollection(DAObject):
    """Represent a collection of DAFile objects for the same document in multiple formats.

    Created by the ``attachments`` feature to group a document's PDF, DOCX,
    and RTF renderings. Each format is accessible as an attribute (e.g.,
    ``collection.pdf``, ``collection.docx``).

    Attributes:
        pdf (DAFile): The PDF version of the document, if available.
        docx (DAFile): The DOCX version of the document, if available.
        rtf (DAFile): The RTF version of the document, if available.
    """

    def init(self, *pargs, **kwargs):
        self.info = {}
        super().init(*pargs, **kwargs)

    def _extension_list(self):
        if hasattr(self, 'info') and 'formats' in self.info:
            return [item for item in self.info['formats'] if item != 'html']
        return ['pdf', 'docx', 'rtf']

    def fix_up(self):
        """Attempt to repair each file in the collection in-place.

        Raises:
            Exception: If a file is corrupt and cannot be repaired.
        """
        for ext in self._extension_list():
            if hasattr(self, ext):
                getattr(self, ext).fix_up()

    def set_alt_text(self, alt_text):
        """Set the alternative text on each file in the collection.

        Args:
            alt_text (str): The alt text to set on all files.
        """
        for ext in self._extension_list():
            if hasattr(self, ext):
                getattr(self, ext).alt_text = alt_text

    def get_alt_text(self):
        """Return the alternative text of the first file in the collection, or None.

        Returns:
            str or None: Alt text of the first file, or None if not defined.
        """
        for ext in self._extension_list():
            if hasattr(self, ext):
                return getattr(self, ext).get_alt_text()
        return None

    def uses_acroform(self):
        """Return True if the collection has a PDF file that uses AcroForm.

        Returns:
            bool: True if the PDF uses AcroForm; False otherwise.
        """
        if hasattr(self, 'pdf'):
            return self.pdf.uses_acroform()
        return False

    def is_encrypted(self):
        """Return True if the collection has an encrypted PDF file.

        Returns:
            bool: True if the PDF is encrypted; False otherwise.
        """
        if hasattr(self, 'pdf'):
            return self.pdf.is_encrypted()
        return False

    def num_pages(self):
        """Return the page count of the PDF file in the collection, or 1 if none.

        Returns:
            int: Number of pages in the PDF, or 1 if no PDF is present.
        """
        if hasattr(self, 'pdf'):
            return self.pdf.num_pages()
        return 1

    def _first_file(self):
        for ext in self._extension_list():
            if hasattr(self, ext):
                return getattr(self, ext)
        return None

    def path(self):
        """Return the filesystem path of the first available file in the collection.

        Returns:
            str or None: Absolute path to the first available file, or None.
        """
        the_file = self._first_file()
        if the_file is None:
            return None
        return the_file.path()

    def get_docx_variables(self):
        """Return a list of Jinja2 variable names used in a DOCX template file.

        Returns:
            list[str]: Variable names referenced in the document template.
        """
        if hasattr(self, 'docx'):
            return self.docx.get_docx_variables()
        return None

    def get_pdf_fields(self):
        """Return a list of form fields found in the PDF document.

        Returns:
            list[tuple]: Each tuple contains field information: name, value,
                position, page number, field type, and flags.
        """
        if hasattr(self, 'pdf'):
            return self.pdf.get_pdf_fields()
        return None

    def url_for(self, **kwargs):
        """Return a URL to the first available file in the collection.

        Args:
            **kwargs: Passed through to the individual file's ``url_for()``.

        Returns:
            str: URL for the first available format.

        Raises:
            DAError: If no file is found in the collection.
        """
        for ext in self._extension_list():
            if hasattr(self, ext):
                return getattr(self, ext).url_for(**kwargs)
        raise DAError("Could not find a file within a DACollection.")

    def set_attributes(self, **kwargs):
        """Set server-side attributes on each file in the collection.

        Args:
            **kwargs: Accepts ``private`` (bool) and ``persistent`` (bool).
                The ``filename`` argument is ignored.
        """
        if 'filename' in kwargs:
            del kwargs['filename']
        for ext in self._extension_list():
            if hasattr(self, ext):
                getattr(self, ext).set_attributes(**kwargs)

    def user_access(self, *pargs, **kwargs):
        """Grant or revoke access to all files in the collection for specific users.

        Args:
            *pargs: User objects whose access should be modified.
            **kwargs: Passed through to each file's ``user_access()``.
        """
        for ext in self._extension_list():
            if hasattr(self, ext):
                if getattr(self, ext).ok:
                    getattr(self, ext).user_access(*pargs, **kwargs)

    def privilege_access(self, *pargs, **kwargs):
        """Grant or revoke access to all files in the collection for specific privileges.

        Args:
            *pargs (str): Privilege names to grant access.
            **kwargs: Passed through to each file's ``privilege_access()``.
        """
        for ext in self._extension_list():
            if hasattr(self, ext):
                if getattr(self, ext).ok:
                    getattr(self, ext).privilege_access(*pargs, **kwargs)

    def show(self, **kwargs):
        """Return markup that displays each file in the collection inline.

        Returns:
            str: Markup for embedding the collection files in interview output.
        """
        the_files = [getattr(self, ext).show(**kwargs) for ext in self._extension_list() if hasattr(self, ext)]
        for the_file in the_files:
            if isinstance(the_file, (InlineImage, Subdoc)):
                return the_file
        return ' '.join(the_files)

    def extract_pages(self, first=None, last=None):
        """Extract a page range from the PDF and return a new DAFile.

        Args:
            first (int, optional): First page to include (1-based). Defaults
                to 1.
            last (int, optional): Last page to include (inclusive). Defaults
                to the last page.

        Returns:
            DAFile: A new DAFile containing the extracted pages.

        Raises:
            DAError: If no PDF is available.
        """
        if not hasattr(self, 'pdf'):
            raise DAError("Cannot call extract_pages() on a DAFileCollection object without a pdf attribute.")
        return self.pdf.extract_pages(first=first, last=last)

    def bates_number(self, **kwargs):
        """Apply Bates numbering to the collection's PDF file in-place.

        Args:
            **kwargs: Passed through to the PDF file's ``bates_number()``.

        Raises:
            DAError: If the collection has no PDF attribute.
        """
        if not hasattr(self, 'pdf'):
            raise DAError("Cannot call bates_number() on a DAFileCollection object without a pdf attribute.")
        self.pdf.bates_number(**kwargs)

    def make_ocr_pdf(self, **kwargs):
        """Replace the collection's PDF file with an OCR'd version.

        Args:
            **kwargs: Passed through to the PDF file's ``make_ocr_pdf()``.

        Raises:
            DAError: If the collection has no PDF attribute.
        """
        if not hasattr(self, 'pdf'):
            raise DAError("Cannot call make_ocr_pdf() on a DAFileCollection object without a pdf attribute.")
        self.pdf.make_ocr_pdf(**kwargs)

    def make_ocr_pdf_in_background(self, **kwargs):
        """Asynchronously replace the collection's PDF with an OCR'd version.

        Args:
            **kwargs: Passed through to the PDF file's
                ``make_ocr_pdf_in_background()``.

        Returns:
            AsyncResult: A Celery chord handle for the background task.

        Raises:
            DAError: If the collection has no PDF attribute.
        """
        if not hasattr(self, 'pdf'):
            raise DAError("Cannot call make_ocr_pdf_in_background() on a DAFileCollection object without a pdf attribute.")
        return self.pdf.make_ocr_pdf_in_background(**kwargs)

    def __str__(self):
        return str(self._first_file())


# ─── 原件 util.py 7570–7847：class DAFileList(DAList) ───
class DAFileList(DAList):
    """A list of DAFile objects, typically from a multi-file upload field.

    Inherits from DAList and is used internally to manage uploaded files.
    Each element is a DAFile. Most file operations (e.g., ``path()``,
    ``url_for()``, ``show()``) delegate to the first element.
    """

    def init(self, *pargs, **kwargs):
        if 'complete_attribute' not in kwargs:
            kwargs['complete_attribute'] = 'initialized'
        if 'object_type' not in kwargs:
            kwargs['object_type'] = DAFile
        super().init(*pargs, **kwargs)

    def __str__(self):
        return str(self.show())

    def fix_up(self):
        """Attempt to repair each file in the list in-place.

        Raises:
            Exception: If a file is corrupt and cannot be repaired.
        """
        for item in self.elements:
            item.fix_up()

    def set_alt_text(self, alt_text):
        """Set the alternative text on each file in the list.

        Args:
            alt_text (str): The alt text to assign to all files.
        """
        for item in self:
            item.alt_text = alt_text

    def get_alt_text(self):
        """Return the alternative text of the first file in the list, or None.

        Returns:
            str or None: Alt text of the first file, or None if the list is
                empty or no alt text is defined.
        """
        if len(self.elements) == 0:
            return None
        return self.elements[0].get_alt_text()

    def num_pages(self):
        """Return the total page count across all files in the list.

        Returns:
            int: Sum of pages for PDF files; non-PDF files count as one page
                each.
        """
        result = 0
        for element in sorted(self.elements):
            if element.ok:
                result += element.num_pages()
        return result

    def uses_acroform(self):
        """Return True if the first file is a PDF that uses AcroForm.

        Returns:
            bool or None: True if the first file uses AcroForm; None if the
                list is empty.
        """
        if len(self.elements) == 0:
            return None
        return self.elements[0].uses_acroform()

    def is_encrypted(self):
        """Return True if the first file is an encrypted PDF.

        Returns:
            bool or None: True if the first file is an encrypted PDF; None
                if the list is empty.
        """
        if len(self.elements) == 0:
            return None
        return self.elements[0].is_encrypted()

    def convert_to(self, output_extension, output_to=None):
        """Convert each file in the list to a different format.

        Args:
            output_extension (str): Target file extension (e.g., ``'pdf'``).
            output_to (DAFile or DAFileList, optional): Destination file;
                converts in-place when None.
        """
        for element in self.elements:
            element.convert_to(output_extension, output_to=output_to)

    def size_in_bytes(self):
        """Return the size in bytes of the first file, or None if the list is empty.

        Returns:
            int or None: Byte count of the first file, or None.
        """
        if len(self.elements) == 0:
            return None
        return self.elements[0].size_in_bytes()

    def slurp(self, auto_decode=True):
        """Return the contents of the first file, or None if the list is empty.

        Args:
            auto_decode (bool): If True (the default), return ``str`` for
                text files; otherwise return ``bytes``.

        Returns:
            str, bytes, or None: File contents, or None if the list is empty.
        """
        if len(self.elements) == 0:
            return None
        return self.elements[0].slurp(auto_decode=auto_decode)

    def show(self, width=None, alt_text=None):
        """Return markup that displays each file in the list inline.

        Args:
            width (str or int, optional): Display width for images.
            alt_text (str, optional): Alternative text for images.

        Returns:
            str: Markup for embedding the files in interview output.
        """
        output = ''
        for element in sorted(self.elements):
            if element.ok:
                new_image = element.show(width=width, alt_text=alt_text)
                if isinstance(new_image, (InlineImage, Subdoc)):
                    return new_image
                output += new_image
        return output

    def path(self):
        """Return the filesystem path of the first file in the list.

        Returns:
            str or None: Path to the first file, or None if the list is empty.
        """
        if len(self.elements) == 0:
            return None
        return self.elements[0].path()

    def get_docx_variables(self):
        """Return a list of Jinja2 variable names used in a DOCX template file.

        Returns:
            list[str]: Variable names referenced in the document template.
        """
        if len(self.elements) == 0:
            return None
        return self.elements[0].get_docx_variables()

    def get_pdf_fields(self):
        """Return a list of form fields found in the PDF document.

        Returns:
            list[tuple]: Each tuple contains field information: name, value,
                position, page number, field type, and flags.
        """
        if len(self.elements) == 0:
            return None
        return self.elements[0].get_pdf_fields()

    def url_for(self, **kwargs):
        """Return a URL for the first file in the list.

        Args:
            **kwargs: Passed through to the first file's ``url_for()``.

        Returns:
            str or None: URL for the first file, or None if the list is empty.
        """
        if len(self.elements) == 0:
            return None
        return self.elements[0].url_for(**kwargs)

    def set_attributes(self, **kwargs):
        """Set server-side attributes on each file in the list.

        Args:
            **kwargs: Accepts ``private`` (bool) and ``persistent`` (bool).
                The ``filename`` argument is ignored.
        """
        if 'filename' in kwargs:
            del kwargs['filename']
        for element in sorted(self.elements):
            if element.ok:
                element.set_attributes(**kwargs)

    def user_access(self, *pargs, **kwargs):
        """Grant or revoke access to all files in the list for specific users.

        Args:
            *pargs: User objects whose access should be modified.
            **kwargs: Passed through to each file's ``user_access()``.
        """
        for element in sorted(self.elements):
            if element.ok:
                element.user_access(*pargs, **kwargs)

    def privilege_access(self, *pargs, **kwargs):
        """Grant or revoke access to all files in the list for specific privileges.

        Args:
            *pargs (str): Privilege names to grant access.
            **kwargs: Passed through to each file's ``privilege_access()``.
        """
        for element in sorted(self.elements):
            if element.ok:
                element.privilege_access(*pargs, **kwargs)

    def extract_pages(self, first=None, last=None):
        """Extract a page range from the PDF and return a new DAFile.

        Args:
            first (int, optional): First page to include (1-based). Defaults
                to 1.
            last (int, optional): Last page to include (inclusive). Defaults
                to the last page.

        Returns:
            DAFile: A new DAFile containing the extracted pages.

        Raises:
            DAError: If no PDF is available.
        """
        return self.elements[0].extract_pages(first=first, last=last)

    def bates_number(self, **kwargs):
        """Apply Bates numbering to the list of files and store the result in the first file.

        Args:
            **kwargs: Passed through to the first file's ``bates_number()``.
        """
        if len(self.elements) == 0:
            return
        if len(self.elements) > 1:
            self.elements[0].bates_number(self, **kwargs)
            self.elements = [self.elements[0]]
        else:
            self.elements[0].bates_number(self.elements[0], **kwargs)
        return

    def make_ocr_pdf(self, **kwargs):
        """OCR the list of files and store the result in the first file.

        Args:
            **kwargs: Passed through to the first file's ``make_ocr_pdf()``.
        """
        if len(self.elements) == 0:
            return
        if len(self.elements) > 1:
            self.elements[0].make_ocr_pdf(self, **kwargs)
            self.elements = [self.elements[0]]
        else:
            self.elements[0].make_ocr_pdf(**kwargs)

    def make_ocr_pdf_in_background(self, **kwargs):
        """Asynchronously OCR the list of files and store the result in the first file.

        Args:
            **kwargs: Passed through to the first file's
                ``make_ocr_pdf_in_background()``.

        Returns:
            AsyncResult or None: Celery chord handle, or None if the list is
                empty.
        """
        if len(self.elements) == 0:
            return None
        if len(self.elements) > 1:
            kwargs['dafilelist'] = self
            return self.elements[0].make_ocr_pdf_in_background(self, **kwargs)
        return self.elements[0].make_ocr_pdf_in_background(**kwargs)


# ─── 原件 util.py 698–731：fix_* 同文件邻段随取（fix_up 用）───
def fix_word_processing(filename, extension):
    if can_convert_word_to_markdown():
        result = word_to_markdown(filename, extension)
        assert result is not None


def fix_docx(filename):
    Document(filename)


def fix_jpg(filename):
    image = Image.open(filename)
    assert image.format == 'JPEG'
    image.close()


def fix_png(filename):
    image = Image.open(filename)
    assert image.format == 'PNG'
    image.close()


def fix_gif(filename):
    image = Image.open(filename)
    assert image.format == 'GIF'
    if image.is_animated:
        new_filename = tempfile.NamedTemporaryFile(prefix="datemp", mode="wb", suffix=".gif")
        image.seek(0)
        image.save(new_filename.name)
        image.close()
        shutil.copyfile(new_filename.name, filename)
    else:
        image.close()



# ─── 原件 util.py 8152–8199：class DATemplate(DAObject)（DAFile.show text/markdown 分支用）───
class DATemplate(DAObject):
    """A Markdown template created from a ``template`` block.

    Attributes:
        subject (str): Subject line of the template (used for email subjects).
        content (str): Markdown body of the template.
        decorations (list): List of decoration identifiers attached to the
            template.
    """

    def init(self, *pargs, **kwargs):
        if 'content' in kwargs:
            self.content = kwargs['content']
        else:
            self.content = ""
        if 'subject' in kwargs:
            self.subject = kwargs['subject']
        else:
            self.subject = ""
        self.decorations = []
        if 'decorations' in kwargs:
            for decoration in kwargs['decorations']:
                if decoration and decoration != '':
                    self.decorations.append(decoration)

    def show(self, **kwargs):  # pylint: disable=unused-argument
        """Return the rendered content of the template as a string.

        Returns:
            str: Rendered template content.
        """
        return str(self)

    def show_as_markdown(self, **kwargs):  # pylint: disable=unused-argument
        """Return the raw Markdown content of the template.

        Returns:
            str: Markdown source of the template content.
        """
        return str(self.content)

    def __str__(self):
        if this_thread.evaluation_context == 'docx':
            content = self.content
            content = re.sub(r'\\_', r'\\\\_', content)
            return str(markdown_to_docx(content, this_thread.current_question, this_thread.misc.get('docx_template', None)))
        return str(self.content)

