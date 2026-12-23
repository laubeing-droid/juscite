"""P05-W59 法院文书爬虫薄适配运行时（非上游原件；来源登记见 PROVENANCE.md 与 SOURCE.md）。

上游原件依赖 Django（task/storage/ServiceLocator）、httpx 与 Playwright；随包 Office Python
没有这些包。本模块只提供最小替换层：
- 现任务 DTO（Task）与 FID（result FID = 与 workspace materialId 同式的 path 稳定键）；
- 本地 media 目录存储（default_storage 代理）与文件名清理函数；
- 浏览器服务注入（缺 Playwright 时报告确切环境；上下文在 finally 统一清理并计数）；
- 文档登记服务（逐文书记录 source/deliveryId/docNo/operator/fid/url/downloadStatus/error）；
- 人工验证码暂停/续跑所需的读取器（识别器缺省为 None，不假造空识别）；
- 网络配置：由 _http.court_client 显式消费现环境代理（HTTPS_PROXY/HTTP_PROXY），
  测试可注入合成 HTTP 传输，全程不访问真实法院站点。
"""

from __future__ import annotations

import base64
import contextvars
import hashlib
import os
import platform
import random
import re
import sys
import tempfile
import time
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable


class DatabaseError(Exception):
    """替换 django.db.DatabaseError 的本地异常。"""


class CourtCancelled(Exception):
    """取消/中止任务时抛出；BaseScraper.execute 的 finally 仍会清理浏览器上下文。"""


class BrowserInstallError(RuntimeError):
    """浏览器二进制/驱动不可用（契约 A）。"""


# ---------------------------------------------------------------------------
# 文件名清理（替换 apps.core.filesystem.upload_paths / storage_service 的函数）
# ---------------------------------------------------------------------------

_ILLEGAL_FILENAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_WINDOWS_RESERVED = re.compile(r'^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)', re.I)


def replace_illegal_filename_chars(name: str) -> str:
    return _ILLEGAL_FILENAME.sub("_", str(name or ""))


def sanitize_filename(name: str) -> str:
    raw = str(name or "").replace("\\", "/").split("/")[-1]
    cleaned = replace_illegal_filename_chars(raw).strip().rstrip(". ")
    if cleaned in ("", ".", ".."):
        cleaned = "unnamed"
    if _WINDOWS_RESERVED.match(cleaned):
        cleaned = "_" + cleaned
    return cleaned[:180]


def sanitize_upload_filename(name: str) -> str:
    return sanitize_filename(name)


def safe_segment(value: Any) -> str:
    text = re.sub(r"[^A-Za-z0-9._-]+", "_", str(value if value is not None else ""))
    text = text.strip("._") or "task"
    return text[:80]


class ContentFile:
    """替换 django.core.files.base.ContentFile。"""

    def __init__(self, content: bytes):
        self.content = bytes(content)

    def read(self) -> bytes:
        return self.content


class LocalStorage:
    """media 根内的受限落盘（对应原 default_storage 的 save/size 语义，重名自动加后缀）。"""

    def __init__(self, root: Path):
        self.root = Path(root).resolve()

    def absolute(self, name: str) -> Path:
        rel = str(name).replace("\\", "/")
        target = (self.root / rel).resolve()
        if target != self.root and self.root not in target.parents:
            raise ValueError("storage path escapes media root")
        return target

    def available_name(self, name: str) -> str:
        rel = str(name).replace("\\", "/")
        if not self.absolute(rel).exists():
            return rel
        base, suffix = os.path.splitext(rel)
        index = 1
        while True:
            candidate = f"{base}_{index}{suffix}"
            if not self.absolute(candidate).exists():
                return candidate
            index += 1

    def save(self, name: str, content: Any) -> str:
        payload = content.content if isinstance(content, ContentFile) else (content.read() if hasattr(content, "read") else bytes(content))
        rel = self.available_name(name)
        target = self.absolute(rel)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(payload)
        return rel

    def size(self, name: str) -> int:
        return self.absolute(name).stat().st_size

    def path(self, name: str) -> Path:
        return self.absolute(name)


# ---------------------------------------------------------------------------
# 运行上下文
# ---------------------------------------------------------------------------

class Task:
    """现任务 DTO：id/url/config/case_id，兼容原 ScraperTask 被读到的字段。"""

    def __init__(self, task_id: Any, url: str, config: dict[str, Any] | None = None, case_id: str | None = None):
        self.id = task_id
        self.pk = task_id
        self.url = url
        self.config: dict[str, Any] = dict(config or {})
        self.case_id = case_id
        self.case = None
        self.status: Any = None
        self.result: Any = None
        self.error_message = ""
        self.started_at: Any = None
        self.finished_at: Any = None


class DocumentRow(SimpleNamespace):
    pass


class DocumentService:
    """逐文书登记（替换原 Django ICourtDocumentService / 数据库）。

    成功文件的结果 FID = fid_for_path(绝对路径)，与 workspace material-jobs 的 pathMaterialId
    同一公式；不计算内容 checksum（不新增 checksum 体系）。
    """

    def __init__(self, task: Task):
        self.task = task
        self.rows: list[dict[str, Any]] = []
        self.failed_ids: set[int] = set()
        self._by_id: dict[int, DocumentRow] = {}
        self._seq = 0
        # 可选注入：测试中模拟某路径登记失败（DB/登记失败不是完整归档成功）
        self.fail_when: Callable[[str], bool] | None = None

    def _should_fail(self, path: str) -> bool:
        return bool(self.fail_when and self.fail_when(str(path)))

    def create_document_from_api_data(self, scraper_task_id: Any, api_data: dict[str, Any], case_id: str | None = None) -> DocumentRow:
        self._seq += 1
        row = DocumentRow(id=self._seq, api_data=dict(api_data or {}), c_wsmc=str((api_data or {}).get("c_wsmc") or (api_data or {}).get("wjmc") or ""), download_status="pending", local_file_path=None, file_size=None, error=None, fid=None)
        self._by_id[row.id] = row
        return row

    def update_download_status(self, document_id: Any, status: str, local_file_path: str | None = None, file_size: int | None = None, error_message: str | None = None) -> DocumentRow:
        row = self._by_id.get(int(document_id))
        if row is None:
            raise DatabaseError("court document row not found")
        if status == "success":
            if not local_file_path:
                raise DatabaseError("missing local file path")
            if self._should_fail(local_file_path):
                raise DatabaseError("registration failed")
            abs_path = Path(local_file_path).resolve()
            row.local_file_path = str(abs_path)
            row.file_size = file_size if file_size is not None else (abs_path.stat().st_size if abs_path.exists() else 0)
            row.fid = fid_for_path(abs_path)
            row.download_status = "success"
            row.error = None
        else:
            row.download_status = "failed"
            row.error = error_message or "download failed"
        return row

    def register_file(self, path: str | Path, *, name: str = "", source: str = "", url: str = "", delivery_id: str = "", doc_no: str = "", remote_id: str = "") -> dict[str, Any]:
        abs_path = Path(path).resolve()
        if not abs_path.is_file():
            raise DatabaseError("file missing")
        if self._should_fail(str(abs_path)):
            raise DatabaseError("registration failed")
        record = {
            "source": source or source_domain_of(self.task),
            "deliveryId": delivery_id or delivery_id_of(self.task),
            "docNo": doc_no or "",
            "operator": str(self.task.config.get("operator") or ""),
            "fid": fid_for_path(abs_path),
            "url": url or self.task.url,
            "originalUrl": url or self.task.url,
            "name": name or abs_path.name,
            "downloadStatus": "success",
            "error": None,
            "path": str(abs_path),
            "bytes": abs_path.stat().st_size,
            "remoteId": remote_id or "",
        }
        self.rows.append(record)
        return record

    def export_records(self) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = [dict(row) for row in self.rows]
        for row in self._by_id.values():
            api = row.api_data
            url = str(api.get("wjlj") or api.get("url") or self.task.url)
            out.append({
                "source": source_domain_of(self.task),
                "deliveryId": delivery_id_of(self.task),
                "docNo": doc_no_of(api),
                "operator": str(self.task.config.get("operator") or ""),
                "fid": row.fid,
                "url": url,
                "originalUrl": url,
                "name": str(api.get("c_wsmc") or api.get("wjmc") or ""),
                "downloadStatus": row.download_status,
                "error": row.error,
                "path": row.local_file_path,
                "bytes": row.file_size or 0,
                "remoteId": remote_id_of(api, fallback=""),
            })
        return out


class RuntimeContext:
    def __init__(self, task: Task, media_root: Path, *, browser_service: Any = None, browser_available: bool | None = None,
                 browser_reason: str = "", captcha_recognizer: Any = None, http_transport: Callable[..., Any] | None = None,
                 document_service: DocumentService | None = None, proxy: str | None = None, sleep: Callable[[float], None] | None = None,
                 skip_remote_ids: list[str] | None = None):
        self.task = task
        self.media_root = Path(media_root).resolve()
        self.media_root.mkdir(parents=True, exist_ok=True)
        self.storage = LocalStorage(self.media_root)
        self.document_service = document_service or DocumentService(task)
        self.captcha_recognizer_raw = captcha_recognizer
        self.http_transport = http_transport
        self.proxy = proxy
        self.sleep_fn = sleep
        self.skip_remote_ids = set(str(x) for x in (skip_remote_ids or task.config.get("court_skip_remote_ids") or []))
        self.browser_opened = 0
        self.browser_closed = 0
        self._browser_service = browser_service
        if browser_available is None:
            browser_available = browser_service is not None and bool(getattr(browser_service, "available", True))
        self.browser_available = bool(browser_available)
        self.browser_reason = browser_reason or browser_unavailable_detail()

    @property
    def browser_service(self) -> Any:
        if not self.browser_available or self._browser_service is None:
            raise BrowserInstallError(self.browser_reason)
        return _TrackedBrowserService(self, self._browser_service)


class _TrackedContext:
    def __init__(self, ctx: RuntimeContext, inner: Any):
        self._ctx = ctx
        self._inner = inner
        self._closed = False

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    def new_page(self) -> Any:
        return self._inner.new_page()

    def close(self) -> Any:
        if self._closed:
            return None
        self._closed = True
        try:
            return self._inner.close()
        finally:
            self._ctx.browser_closed += 1


class _TrackedBrowserService:
    """把注入的浏览器服务包装成统一接口，并如实统计 opened/closed 供 finally 清理核对。"""

    def __init__(self, ctx: RuntimeContext, inner: Any):
        self._ctx = ctx
        self._inner = inner

    def create_context(self, use_anti_detection: bool = True) -> Any:
        context = self._inner.create_context(use_anti_detection=use_anti_detection)
        self._ctx.browser_opened += 1
        return _TrackedContext(self._ctx, context)


_CURRENT: contextvars.ContextVar[RuntimeContext | None] = contextvars.ContextVar("court_document_runtime", default=None)


def current() -> RuntimeContext:
    ctx = _CURRENT.get()
    if ctx is None:
        raise RuntimeError("court_document runtime is not configured")
    return ctx


class _ContextManager:
    def __init__(self, ctx: RuntimeContext):
        self.ctx = ctx
        self._token = None

    def __enter__(self) -> RuntimeContext:
        self._token = _CURRENT.set(self.ctx)
        return self.ctx

    def __exit__(self, exc_type, exc, tb) -> None:
        if self._token is not None:
            _CURRENT.reset(self._token)


def context(task: Task | None = None, *, media_root: str | Path | None = None, browser_service: Any = None,
            browser_available: bool | None = None, browser_reason: str = "", captcha_recognizer: Any = None,
            http_transport: Callable[..., Any] | None = None, document_service: DocumentService | None = None,
            proxy: str | None = None, sleep: Callable[[float], None] | None = None,
            skip_remote_ids: list[str] | None = None) -> _ContextManager:
    root = media_root or (task.config.get("outputDir") if task else None) or tempfile.mkdtemp(prefix="court-document-")
    ctx = RuntimeContext(task or Task("court", ""), Path(root), browser_service=browser_service,
                         browser_available=browser_available, browser_reason=browser_reason,
                         captcha_recognizer=captcha_recognizer, http_transport=http_transport,
                         document_service=document_service, proxy=proxy, sleep=sleep,
                         skip_remote_ids=skip_remote_ids)
    return _ContextManager(ctx)


# ---------------------------------------------------------------------------
# 存储 / FID / 网络 / 浏览器 / 验证码 / 跳过身份
# ---------------------------------------------------------------------------

def media_root() -> Path:
    return current().media_root


def to_media_abs(rel_path: str) -> Path:
    return current().storage.path(rel_path)


def resolve_media_path(filepath: str | Path) -> Path:
    path = Path(filepath)
    if path.is_absolute():
        return path
    return current().media_root / path


class _DefaultStorageProxy:
    def save(self, name: str, content: Any) -> str:
        return current().storage.save(name, content)

    def size(self, name: str) -> int:
        return current().storage.size(name)

    def path(self, name: str) -> Path:
        return current().storage.path(name)


default_storage = _DefaultStorageProxy()


def fid_for_path(path: str | Path) -> str:
    """与 workspace/material-jobs.js pathMaterialId 同式：'mat-' + sha256(路径规范化)[:12]。"""
    text = str(Path(path).resolve())
    if os.name == "nt":
        text = text.lower()
    return "mat-" + hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]


def document_service() -> DocumentService:
    return current().document_service


def register_saved_file(path: str | Path, *, name: str = "", source: str = "", url: str = "", delivery_id: str = "",
                        doc_no: str = "", remote_id: str = "") -> dict[str, Any]:
    return document_service().register_file(path, name=name, source=source, url=url, delivery_id=delivery_id,
                                            doc_no=doc_no, remote_id=remote_id)


def http_transport() -> Callable[..., Any] | None:
    return current().http_transport


def http_transport_or_none() -> Callable[..., Any] | None:
    ctx = _CURRENT.get()
    return ctx.http_transport if ctx is not None else None


def proxy_or_none() -> str | None:
    ctx = _CURRENT.get()
    return ctx.proxy if ctx is not None else None


def proxy_for_request() -> str | None:
    return current().proxy


def sleep_seconds(seconds: float) -> None:
    fn = current().sleep_fn if _CURRENT.get() is not None else None
    (fn or time.sleep)(seconds)


def skip_remote_ids() -> set[str]:
    return set(current().skip_remote_ids)


def should_skip_remote(remote_id: str) -> bool:
    return bool(remote_id) and remote_id in current().skip_remote_ids


def captcha_recognizer(task: Any = None) -> Any:
    raw = current().captcha_recognizer_raw
    if raw is None:
        return None
    if hasattr(raw, "recognize"):
        return raw

    class _CallableRecognizer:
        def __init__(self, fn: Callable[[bytes], str]):
            self._fn = fn

        def recognize(self, image_bytes: bytes) -> str:
            return self._fn(image_bytes) or ""

    return _CallableRecognizer(raw)


def captcha_answer(task: Any = None) -> str:
    cfg = getattr(task, "config", None) or {}
    return str(cfg.get("court_captcha_answer") or "").strip()


def captcha_state(task: Any = None) -> dict[str, Any]:
    cfg = getattr(task, "config", None) or {}
    value = cfg.get("court_captcha_state")
    return value if isinstance(value, dict) else {}


def user_confirmed(task: Any, key: str) -> bool:
    cfg = getattr(task, "config", None) or {}
    values = cfg.get("court_user_confirmations") or []
    return isinstance(values, (list, tuple)) and key in [str(x) for x in values]


# ---------------------------------------------------------------------------
# 身份字段提取
# ---------------------------------------------------------------------------

_REMOTE_ID_KEYS = ("id", "wj_id", "c_wjid", "sdjzwjid", "docId", "doc_id", "fileId", "file_id",
                   "c_wswh", "c_wsh", "wsh", "wjbh", "downloadPath", "wjlj")


def remote_id_of(item: dict[str, Any] | None, fallback: str = "") -> str:
    if isinstance(item, dict):
        for key in _REMOTE_ID_KEYS:
            value = item.get(key)
            if isinstance(value, (str, int)) and str(value).strip():
                return str(value).strip()
    return fallback


_DOC_NO_KEYS = ("c_wsh", "c_wswh", "wsh", "c_wjbh", "wjbh", "wsbh", "sdjzwjid", "id")


def doc_no_of(item: dict[str, Any] | None) -> str:
    if isinstance(item, dict):
        for key in _DOC_NO_KEYS:
            value = item.get(key)
            if isinstance(value, (str, int)) and str(value).strip():
                return str(value).strip()
    return ""


def source_domain_of(task: Any) -> str:
    cfg = getattr(task, "config", None) or {}
    explicit = str(cfg.get("source") or "").strip()
    if explicit:
        return explicit
    try:
        from urllib.parse import urlparse

        return (urlparse(str(getattr(task, "url", "") or "")).hostname or "").lower()
    except Exception:
        return ""


def delivery_id_of(task: Any) -> str:
    cfg = getattr(task, "config", None) or {}
    explicit = str(cfg.get("deliveryId") or "").strip()
    if explicit:
        return explicit
    url = str(getattr(task, "url", "") or "")
    for marker in ("sdbh=", "msg=", "tdhParams="):
        if marker in url:
            tail = url.split(marker, 1)[1]
            for sep in ("&", "#", "?", "/"):
                tail = tail.split(sep, 1)[0]
            if tail:
                return tail
    return ""


# ---------------------------------------------------------------------------
# 浏览器可用性（缺二进制时报告确切环境）
# ---------------------------------------------------------------------------

def browser_environment() -> dict[str, Any]:
    spec = None
    try:
        import importlib.util

        spec = importlib.util.find_spec("playwright")
    except Exception:
        spec = None
    installed = spec is not None
    detail = (
        f"本机 Playwright Chromium 不可用（python={sys.executable}, pythonVersion={platform.python_version()}, "
        f"playwrightInstalled={installed}）；修复：python -m playwright install chromium"
        "（Windows: .venv\\Scripts\\python.exe -m playwright install chromium；也可用 PLAYWRIGHT_BROWSERS_PATH 指定安装位置）"
    )
    return {"python": sys.executable, "pythonVersion": platform.python_version(),
            "playwrightInstalled": installed, "chromiumAvailable": False, "detail": detail}


def browser_unavailable_detail(platform_name: str = "") -> str:
    env = browser_environment()
    prefix = f"「{platform_name}」平台需要 Playwright 浏览器支持，" if platform_name else ""
    return f"{prefix}{env['detail']}"


def browser_binary_available() -> bool:
    ctx = _CURRENT.get()
    if ctx is not None:
        return bool(ctx.browser_available)
    return False


def browser_service_reason() -> str:
    ctx = _CURRENT.get()
    return ctx.browser_reason if ctx is not None else browser_unavailable_detail()


# ---------------------------------------------------------------------------
# 原 BaseScraper 的最小替换（原文件 apps/automation/services/scraper/scrapers/base.py）
# ---------------------------------------------------------------------------

class BaseScraper:
    requires_browser: bool = True

    def __init__(self, task: Task):
        self.task = task
        self.anti_detection = None
        self.context: Any = None
        self.page: Any = None
        self.site_name: str | None = None

    @property
    def browser_service(self) -> Any:
        return current().browser_service

    @browser_service.setter
    def browser_service(self, _value: Any) -> None:
        pass

    def execute(self) -> dict[str, Any]:
        self.task.status = "RUNNING"
        self.task.started_at = time.time()
        try:
            if self.requires_browser:
                if not browser_binary_available():
                    raise BrowserInstallError(browser_unavailable_detail())
                self.context = current().browser_service.create_context(use_anti_detection=True)
                self.page = self.context.new_page()
            result = self._run()
            self.task.status = "SUCCESS"
            self.task.result = result
            self.task.error_message = ""
            return result
        except Exception as exc:
            self.task.status = "FAILED"
            self.task.error_message = str(exc)
            raise
        finally:
            self._cleanup()
            self.task.finished_at = time.time()

    def _run(self) -> dict[str, Any]:
        raise NotImplementedError("子类必须实现 _run 方法")

    def _cleanup(self) -> None:
        page, context = self.page, self.context
        self.page = None
        self.context = None
        try:
            if page is not None:
                page.close()
        except Exception:
            pass
        try:
            if context is not None:
                context.close()
        except Exception:
            pass

    def navigate_to_url(self, timeout: int = 30000) -> None:
        assert self.page is not None, "浏览器页面未初始化，请先调用 execute()"
        self.page.goto(self.task.url, timeout=timeout, wait_until="domcontentloaded")

    def wait_for_selector(self, selector: str, timeout: int = 10000) -> None:
        assert self.page is not None, "浏览器页面未初始化，请先调用 execute()"
        self.page.wait_for_selector(selector, timeout=timeout)

    def random_wait(self, min_s: float, max_s: float) -> None:
        sleep_seconds(random.uniform(min_s, max_s))

    def screenshot(self, name: str = "screenshot") -> str:
        assert self.page is not None, "浏览器页面未初始化，请先调用 execute()"
        filename = f"{name}_{safe_segment(getattr(self.task, 'id', 'task'))}_{time.strftime('%Y%m%d_%H%M%S')}.png"
        filepath = Path(tempfile.gettempdir()) / filename
        self.page.screenshot(path=str(filepath))
        return str(filepath)

    def validate_and_clean_text(self, text: str) -> str:
        return " ".join(str(text or "").split())


def sniff_cookie_dict(jar: Any) -> dict[str, str]:
    """把 Client 的 CookieJar 导出为简单字典（用于人工验证码暂停/续跑保持同一会话）。"""
    try:
        return {cookie.name: cookie.value for cookie in jar}
    except Exception:
        return {}


def decode_base64_image(data: bytes, mime: str = "image/png") -> dict[str, str]:
    return {"imageBase64": base64.b64encode(data).decode("ascii"), "mimeType": mime}
