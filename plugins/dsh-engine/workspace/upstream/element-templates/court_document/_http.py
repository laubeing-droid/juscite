"""法院/政务站点专用 HTTP 客户端工厂（P05-W59 薄适配）。

原文件：element-templates element-templatesHybridSystem backend/apps/automation/services/scraper/scrapers/court_document/_http.py。
适配（随包 Office Python 无 httpx）：
- 用标准库 urllib 提供同名 httpx 风格接口（Client/Response/HTTPError/TimeoutException 等）；
- 网络配置显式消费现环境代理（HTTPS_PROXY/HTTP_PROXY，含小写与请求级显式 proxy），
  不再强制原 ``trust_env=False``，也不另建第二套代理配置；HTTP 请求逐次建 opener；
- 探针可经 ``runtime.http_transport`` 注入合成传输，确保合成测试全程不访问法院站点。
"""

from __future__ import annotations

import http.cookiejar
import json as _json
import os
import socket
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from . import runtime


class HTTPError(Exception):
    """httpx.HTTPError 同名替身（网络/协议层错误基类）。"""


class RequestError(HTTPError):
    pass


class ConnectError(RequestError):
    pass


class TimeoutException(HTTPError, TimeoutError):
    pass


class HTTPStatusError(HTTPError):
    def __init__(self, message: str, *, response: "Response | None" = None):
        super().__init__(message)
        self.response = response


class _Headers:
    """大小写不敏感的响应头映射（httpx.Headers 的最小替身）。"""

    def __init__(self, data: Any = None):
        self._items: dict[str, str] = {}
        if data:
            items = data.items() if hasattr(data, "items") else list(data)
            for key, value in items:
                self._items[str(key).lower()] = str(value)

    def get(self, key: str, default: Any = None) -> Any:
        return self._items.get(str(key).lower(), default)

    def __getitem__(self, key: str) -> str:
        return self._items[str(key).lower()]

    def __contains__(self, key: str) -> bool:
        return str(key).lower() in self._items

    def items(self):
        return self._items.items()

    def update(self, data: Any) -> None:
        if data:
            items = data.items() if hasattr(data, "items") else list(data)
            for key, value in items:
                self._items[str(key).lower()] = str(value)

    def __repr__(self) -> str:
        return f"Headers({self._items!r})"


class Response:
    def __init__(self, status_code: int, content: bytes, headers: Any = None, url: str = ""):
        self.status_code = int(status_code)
        self.content = bytes(content or b"")
        self.headers = headers if isinstance(headers, _Headers) else _Headers(headers)
        self.url = str(url)

    @property
    def charset_encoding(self) -> str | None:
        content_type = str(self.headers.get("content-type", "") or "")
        for part in content_type.split(";")[1:]:
            part = part.strip()
            if part.lower().startswith("charset="):
                value = part.split("=", 1)[1].strip().strip('"').strip("'")
                return value or None
        return None

    @property
    def encoding(self) -> str:
        return self.charset_encoding or "utf-8"

    @property
    def text(self) -> str:
        try:
            return self.content.decode(self.encoding, errors="replace")
        except LookupError:
            return self.content.decode("utf-8", errors="replace")

    def json(self) -> Any:
        return _json.loads(self.text)

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise HTTPStatusError(f"HTTP {self.status_code} for url {self.url}", response=self)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D401
        return None


def _resolve_proxy(explicit: str | None = None) -> str | None:
    raw = (explicit or runtime.proxy_or_none() or os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
           or os.environ.get("HTTP_PROXY") or os.environ.get("http_proxy") or "")
    raw = raw.strip()
    return raw or None


class Client:
    """httpx.Client 的最小同步替身（get/post/headers/cookies/上下文管理器）。"""

    def __init__(self, *, trust_env: bool = True, follow_redirects: bool = False, timeout: Any = None,
                 headers: Any = None, proxy: str | None = None, cookies: Any = None, **kwargs: Any):
        # trust_env 保留为参数以兼容原调用，但代理按现网络配置显式解析（见 _resolve_proxy）。
        self.follow_redirects = follow_redirects
        self.timeout = timeout
        self.headers = _Headers(headers)
        self._proxy = proxy
        self._jar = http.cookiejar.CookieJar()
        if cookies:
            self.set_cookie_state(cookies)

    # -- cookies（暂停/续跑保持同一登录会话；敏感值只在本次请求链内使用） --
    def cookie_state(self) -> list[dict[str, str]]:
        return [{"name": c.name, "value": c.value, "domain": c.domain, "path": c.path} for c in self._jar]

    def set_cookie_state(self, state: Any) -> None:
        if isinstance(state, dict):
            state = [{"name": k, "value": v, "domain": "", "path": "/"} for k, v in state.items()]
        for row in state or []:
            try:
                domain = str(row.get("domain") or "")
                path = str(row.get("path") or "/")
                cookie = http.cookiejar.Cookie(
                    version=0, name=str(row["name"]), value=str(row.get("value", "")), port=None, port_specified=False,
                    domain=domain, domain_specified=bool(domain), domain_initial_dot=domain.startswith("."),
                    path=path, path_specified=True, secure=False, expires=None, discard=True, comment=None,
                    comment_url=None, rest={}, rfc2109=False,
                )
                self._jar.set_cookie(cookie)
            except Exception:
                continue

    def close(self) -> None:
        return None

    def __enter__(self) -> "Client":
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.close()

    def request(self, method: str, url: str, *, json: Any = None, data: Any = None, params: Any = None,
                headers: Any = None, timeout: Any = None, follow_redirects: bool | None = None) -> Response:
        method = method.upper()
        if params:
            query = urllib.parse.urlencode(params, doseq=True)
            url = f"{url}{'&' if '?' in url else '?'}{query}"
        body: bytes | None = None
        merged = _Headers(self.headers)
        if headers:
            merged.update(headers)
        if json is not None:
            body = _json.dumps(json, ensure_ascii=False).encode("utf-8")
            if "content-type" not in merged:
                merged.update({"content-type": "application/json"})
        elif data is not None:
            if isinstance(data, bytes):
                body = data
            elif isinstance(data, str):
                body = data.encode("utf-8")
            else:
                body = urllib.parse.urlencode(data, doseq=True).encode("utf-8")
                if "content-type" not in merged:
                    merged.update({"content-type": "application/x-www-form-urlencoded"})
        timeout_s = timeout if timeout is not None else self.timeout
        if timeout_s is None:
            timeout_s = 30.0
        timeout_s = float(timeout_s)
        proxy = _resolve_proxy(self._proxy)
        follow = self.follow_redirects if follow_redirects is None else follow_redirects
        transport = runtime.http_transport_or_none()
        if transport is not None:
            raw = transport(method, url, dict(merged.items()), body, timeout_s, follow, proxy)
            if isinstance(raw, Response):
                return raw
            if isinstance(raw, dict):
                return Response(raw.get("status_code", raw.get("status", 200)), raw.get("content", b""),
                                raw.get("headers"), raw.get("url") or url)
            status, resp_headers, content, *rest = raw
            return Response(status, content, resp_headers, rest[0] if rest else url)
        return self._urllib_request(method, url, body, merged, timeout_s, follow, proxy)

    def _urllib_request(self, method: str, url: str, body: bytes | None, headers: _Headers,
                        timeout_s: float, follow: bool, proxy: str | None) -> Response:
        request_headers = dict(headers.items())
        request = urllib.request.Request(url, data=body, headers=request_headers, method=method)
        handlers: list[Any] = [urllib.request.ProxyHandler({"http": proxy, "https": proxy} if proxy else {}),
                               urllib.request.HTTPCookieProcessor(self._jar)]
        if not follow:
            handlers.append(_NoRedirect())
        opener = urllib.request.build_opener(*handlers)
        try:
            with opener.open(request, timeout=timeout_s) as raw:
                content = raw.read()
                return Response(getattr(raw, "status", 200) or 200, content, _Headers(raw.headers), raw.geturl())
        except urllib.error.HTTPError as exc:
            content = b""
            try:
                content = exc.read()
            except Exception:
                pass
            return Response(exc.code, content, _Headers(exc.headers), exc.geturl() or url)
        except (socket.timeout, TimeoutError) as exc:
            raise TimeoutException(str(exc) or "timeout") from exc
        except urllib.error.URLError as exc:
            reason = getattr(exc, "reason", exc)
            if isinstance(reason, (socket.timeout, TimeoutError)):
                raise TimeoutException(str(reason) or "timeout") from exc
            raise ConnectError(str(reason)) from exc
        except OSError as exc:
            raise RequestError(str(exc)) from exc

    def get(self, url: str, **kwargs: Any) -> Response:
        return self.request("GET", url, **kwargs)

    def post(self, url: str, **kwargs: Any) -> Response:
        return self.request("POST", url, **kwargs)


def court_client(**kwargs: Any) -> Client:
    """创建法院/政务站点同步客户端：显式消费现网络配置（环境代理），不私建第二代理配置。"""
    kwargs.pop("trust_env", None)
    return Client(**kwargs)
