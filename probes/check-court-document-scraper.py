# -*- coding: utf-8 -*-
"""P05-W59 法院文书爬虫合成夹具检查（无真实法院访问、无真实签收）。

对 plugins/dsh-engine/workspace/upstream/element-templates/court_document 复制件跑七站合成
HTTP/DOM/Download 夹具，验证：列出/保存真实字节、文件数与逐文件失败、签收独立、
广东 ZIP 实际 FID 与 ../ 条目、重启跳过/续跑、同名不同远端 ID 两份、人工验证码暂停续跑、
浏览器缺二进制环境报告与 context 清理、浏览器未授权按钮不代点。

跑法：py -X utf8 probes/check-court-document-scraper.py
"""
from __future__ import annotations

import base64
import io
import json
import os
import shutil
import sys
import tempfile
import time
import zipfile
from pathlib import Path

sys.dont_write_bytecode = True  # 不在 upstream 目录生成 __pycache__

REPO = Path(__file__).resolve().parents[1]
UPSTREAM = REPO / "plugins" / "dsh-engine" / "workspace" / "upstream" / "element-templates"
sys.path.insert(0, str(UPSTREAM))

import court_document  # noqa: E402,F401
from court_document import leaf, runtime  # noqa: E402
from court_document._http import Response  # noqa: E402


class FakeTimeout(Exception):
    pass


class CancelledByUser(Exception):
    pass


PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"synthetic-\x00" * 4


def _val(spec, key, default=None):
    value = spec.get(key, default)
    return value() if callable(value) else value


class FakeDownload:
    def __init__(self, name: str, data: bytes):
        self.suggested_filename = name
        self._data = bytes(data)

    def save_as(self, path: str) -> None:
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(self._data)


class _ExpectDownload:
    def __init__(self, page):
        self.page = page
        self.value = None

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        if exc_type is not None:
            return False
        self.value = self.page.next_download()
        return False


class FakeElement:
    def __init__(self, page, spec):
        self.page = page
        self.spec = spec or {}

    def count(self):
        return 1

    @property
    def first(self):
        return self

    def nth(self, _i):
        return self

    def all(self):
        return [self]

    def is_visible(self):
        return bool(_val(self.spec, "visible", True))

    def inner_text(self):
        return str(_val(self.spec, "text", "") or "")

    def get_attribute(self, name):
        return str((_val(self.spec, "attrs", {}) or {}).get(name, "") or "")

    def click(self, **kwargs):
        self.page.clicks.append(self.spec.get("name", "element"))
        fn = self.spec.get("click")
        if callable(fn):
            fn(self, kwargs)

    def fill(self, value=""):
        self.page.fills.append((self.spec.get("name", "element"), value))
        fn = self.spec.get("fill")
        if callable(fn):
            fn(self, value)

    def scroll_into_view_if_needed(self):
        return None

    def wait_for(self, **kwargs):
        return None

    def screenshot(self):
        fn = self.spec.get("screenshot")
        if callable(fn):
            return fn()
        return _val(self.spec, "screenshot", PNG_BYTES) or PNG_BYTES

    def evaluate(self, js, arg=None):
        fn = self.spec.get("evaluate")
        if callable(fn):
            return fn(js, arg)
        return None

    def locator(self, selector):
        children = _val(self.spec, "children", {}) or {}
        raw = children.get(selector, [])
        if callable(raw):
            raw = raw()
        specs = raw if isinstance(raw, list) else [raw]
        return FakeLocator(self.page, specs)


class FakeLocator:
    def __init__(self, page, specs):
        self.page = page
        self.specs = list(specs or [])

    def count(self):
        return len(self.specs)

    @property
    def first(self):
        return FakeElement(self.page, self.specs[0] if self.specs else {})

    def nth(self, i):
        return FakeElement(self.page, self.specs[i] if 0 <= i < len(self.specs) else {})

    def all(self):
        return [FakeElement(self.page, spec) for spec in self.specs]

    def locator(self, selector):
        return self.first.locator(selector)


class FakeFrame:
    def __init__(self, url, specs=None, evaluate_fn=None):
        self.url = url
        self._specs = specs or {}
        self._evaluate = evaluate_fn
        self.clicks = []
        self.fills = []

    def locator(self, selector):
        raw = self._specs.get(selector, [])
        if callable(raw):
            raw = raw()
        specs = raw if isinstance(raw, list) else [raw]
        return FakeLocator(self, specs)

    def evaluate(self, js, arg=None):
        if self._evaluate:
            return self._evaluate(self, js, arg)
        return None


class FakePage:
    def __init__(self, url="", specs=None, text_specs=None, evaluate_fn=None, download_provider=None, goto_map=None, frames=None):
        self.url = url
        self._specs = specs or {}
        self._texts = text_specs or {}
        self._evaluate = evaluate_fn
        self._download_provider = download_provider
        self._goto_map = goto_map or {}
        self.frames = list(frames or [])
        self.clicks = []
        self.fills = []
        self.reloads = 0
        self.screenshots = []
        self.goto_urls = []
        self.listeners = {}
        self.closed = False
        self.download_count = 0
        self.current = {}

    def locator(self, selector):
        raw = self._specs.get(selector, [])
        if callable(raw):
            raw = raw()
        specs = raw if isinstance(raw, list) else [raw]
        return FakeLocator(self, specs)

    def get_by_text(self, text, exact=False):
        raw = self._texts.get(text, [])
        if callable(raw):
            raw = raw()
        specs = raw if isinstance(raw, list) else [raw]
        return FakeLocator(self, specs)

    def goto(self, url, timeout=None, wait_until=None):
        self.goto_urls.append(url)
        self.url = self._goto_map.get(url, url)

    def reload(self, **kwargs):
        self.reloads += 1
        hook = self._specs.get("__reload__")
        if callable(hook):
            hook(self)

    def evaluate(self, js, arg=None):
        if self._evaluate:
            return self._evaluate(self, js, arg)
        return None

    def wait_for_timeout(self, ms):
        return None

    def wait_for_load_state(self, *args, **kwargs):
        return None

    def content(self):
        return "<html>synthetic</html>"

    def title(self):
        return "组装合成页"

    def on(self, event, callback):
        self.listeners.setdefault(event, []).append(callback)

    def remove_listener(self, event, callback):
        if callback in self.listeners.get(event, []):
            self.listeners[event].remove(callback)

    def emit(self, event, *args):
        for callback in list(self.listeners.get(event, [])):
            callback(*args)

    def expect_download(self, timeout=None):
        return _ExpectDownload(self)

    def next_download(self):
        self.download_count += 1
        if self._download_provider is None:
            raise FakeTimeout("expect_download timeout")
        value = self._download_provider(self)
        if isinstance(value, BaseException):
            raise value
        return value

    def screenshot(self, path=None):
        if path:
            target = Path(path)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(PNG_BYTES)
        self.screenshots.append(path)
        return PNG_BYTES

    def close(self):
        self.closed = True


class FakeContext:
    def __init__(self, page):
        self._page = page
        self.closed_flag = False
        self.pages = 0

    def new_page(self):
        self.pages += 1
        return self._page

    def close(self):
        self.closed_flag = True


class FakeBrowserService:
    available = True

    def __init__(self, page):
        self.page = page
        self.contexts = []

    def create_context(self, use_anti_detection=True):
        context = FakeContext(self.page)
        self.contexts.append(context)
        return context


class Transport:
    """合成 HTTP 传输：记录全部请求，绝不触碰真实网络。"""

    def __init__(self, handler):
        self.handler = handler
        self.requests = []

    def __call__(self, method, url, headers, body, timeout, follow, proxy):
        parsed_body = None
        if body:
            try:
                parsed_body = json.loads(body.decode("utf-8"))
            except Exception:
                parsed_body = body.decode("utf-8", errors="replace")
        self.requests.append({"method": method, "url": url, "headers": dict(headers or {}), "body": parsed_body})
        return self.handler(method, url, headers, body, parsed_body)

    # 便捷过滤
    def count(self, predicate):
        return sum(1 for item in self.requests if predicate(item))


def json_response(status, payload, url="", headers=None):
    content = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    merged = {"content-type": "application/json; charset=utf-8"}
    if headers:
        merged.update(headers)
    return Response(status, content, merged, url)


def text_response(status, text, url="", content_type="text/html; charset=utf-8", headers=None):
    merged = {"content-type": content_type}
    if headers:
        merged.update(headers)
    return Response(status, text.encode("utf-8"), merged, url)


def bytes_response(status, data, url="", content_type="application/octet-stream"):
    return Response(status, bytes(data), {"content-type": content_type}, url)


class Checks:
    def __init__(self):
        self.items = []

    def ok(self, name):
        self.items.append(name)
        print("PASS", name)

    def eq(self, actual, expected, name):
        if actual != expected:
            raise AssertionError(f"{name}: expected {expected!r}, got {actual!r}")
        self.ok(name)

    def true(self, value, name):
        if not value:
            raise AssertionError(f"{name}: expected truthy, got {value!r}")
        self.ok(name)


def fid_file_map(out_dir: Path, fids):
    """把 FID 还原为真实文件（FID = mat- + sha256(绝对路径小写)[:12]）。"""
    found = {}
    for path in out_dir.rglob("*"):
        if path.is_file() and not path.name.endswith(".json"):
            fid = runtime.fid_for_path(path)
            if fid in fids:
                found[fid] = path
    return found


def make_zip(entries):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as archive:
        for name, data in entries:
            archive.writestr(name, data)
    return buffer.getvalue()


def run_task(request, **injections):
    defaults = {"sleep": lambda _s: None}
    defaults.update(injections)
    request.setdefault("task", {})["config"] = dict((request.get("task") or {}).get("config") or {})
    request["task"]["config"].setdefault("operator", "probe-operator")
    return leaf.run(request, **defaults)


# ===========================================================================
# 1. 一张网（zxfw.court.gov.cn）直接 API
# ===========================================================================
def check_zxfw(work: Path, checks: Checks):
    url = "https://zxfw.court.gov.cn/zxfw/?sdbh=SD-Z1&qdbh=QD-Z1&sdsin=SIN-Z1"
    list_url = "https://zxfw.court.gov.cn/yzw/yzw-zxfw-sdfw/api/v1/sdfw/getWsListBySdbhNew"
    confirm_url = "https://zxfw.court.gov.cn/yzw/yzw-zxfw-sdfw/api/v1/sdfw/updateSdxxBySdzt"
    docs = [
        {"c_wsmc": "送达文书A", "c_wjgs": "pdf", "wjlj": "https://oss.court.example/a.pdf", "wj_id": "DOC-A", "c_wsh": "WS-A"},
        {"c_wsmc": "送达文书A", "c_wjgs": "pdf", "wjlj": "https://oss.court.example/b.pdf", "wj_id": "DOC-B", "c_wsh": "WS-B"},
    ]
    state = {"file_fail": set(), "confirm_mode": "ok", "list_calls": 0, "file_calls": []}

    def handler(method, req_url, headers, body, parsed):
        if method == "POST" and req_url == list_url:
            state["list_calls"] += 1
            assert parsed == {"sdbh": "SD-Z1", "qdbh": "QD-Z1", "sdsin": "SIN-Z1"}, parsed
            return json_response(200, {"code": 200, "data": docs}, req_url)
        if method == "GET" and req_url.startswith("https://oss.court.example/"):
            state["file_calls"].append(req_url)
            if req_url.endswith("a.pdf"):
                return bytes_response(200, b"ZXFW-PDF-A", req_url) if "a" not in state["file_fail"] else bytes_response(500, b"err", req_url)
            if req_url.endswith("b.pdf"):
                return bytes_response(200, b"ZXFW-PDF-B", req_url) if "b" not in state["file_fail"] else bytes_response(500, b"err", req_url)
        if method == "POST" and req_url == confirm_url:
            if state["confirm_mode"] == "ok":
                return json_response(200, {"code": 200, "msg": "ok"}, req_url)
            if state["confirm_mode"] == "timeout":
                raise runtime_timeout("synthetic confirm timeout")
            if state["confirm_mode"] == "http500":
                return text_response(500, "gateway error", req_url)
            if state["confirm_mode"] == "nonjson":
                return text_response(200, "<html>not json</html>", req_url)
            if state["confirm_mode"] == "reject":
                return json_response(200, {"code": 401, "msg": "rejected"}, req_url)
        raise AssertionError(f"unexpected request: {method} {req_url}")

    from court_document._http import TimeoutException as runtime_timeout

    transport = Transport(handler)
    out = work / "zxfw-main"
    response = run_task({"action": "download", "task": {"id": "court-z1", "url": url}, "outputDir": str(out)}, http_transport=transport)
    checks.true(response["ok"], "zxfw 合成直连下载成功")
    result = response["result"]
    checks.eq(result["summary"], {"total": 2, "success": 2, "failed": 0, "skipped": 0}, "zxfw summary=2 成功")
    checks.eq(len(result["files"]), 2, "zxfw 返回 2 个 FID")
    checks.true(all(fid.startswith("mat-") for fid in result["files"]), "zxfw FID 为真实 mat- 键")
    checks.eq(len(set(result["files"])), 2, "同名不同远端 ID 保留两份（两个不同 FID）")
    mapping = fid_file_map(out, result["files"])
    checks.eq(len(mapping), 2, "zxfw 两份 FID 均落盘")
    checks.eq(sorted(p.read_bytes() for p in mapping.values()), [b"ZXFW-PDF-A", b"ZXFW-PDF-B"], "zxfw 保存真实字节且同名不覆盖")
    checks.eq(transport.count(lambda r: "updateSdxxBySdzt" in r["url"]), 0, "zxfw 普通下载无 updateSdxxBySdzt（签收独立）")
    checks.eq(transport.count(lambda r: r["method"] == "GET" and r["url"].startswith("https://oss.court.example/")), 2, "zxfw 文件 GET 2 次")
    docs_out = {row["remoteId"]: row for row in result["documents"]}
    checks.eq(docs_out["DOC-A"]["source"], "zxfw.court.gov.cn", "登记保留 source 域")
    checks.eq(docs_out["DOC-A"]["deliveryId"], "SD-Z1", "登记保留远端送达号")
    checks.eq(docs_out["DOC-A"]["docNo"], "WS-A", "登记保留文书号")
    checks.eq(docs_out["DOC-A"]["operator"], "probe-operator", "登记保留实际操作者")
    checks.eq(docs_out["DOC-A"]["originalUrl"], "https://oss.court.example/a.pdf", "登记保留原 URL 来源")
    checks.eq(docs_out["DOC-A"]["downloadStatus"], "success", "登记真实下载状态")

    # 重启跳过：全部成功且 FID 存在 → 不再下载文件
    before = len(transport.requests)
    skipped = run_task({"action": "download", "task": {"id": "court-z1", "url": url}, "outputDir": str(out),
                        "skipRemoteIds": ["DOC-A", "DOC-B"]}, http_transport=transport)
    checks.true(skipped["ok"], "zxfw 重启跳过运行成功")
    checks.eq(skipped["result"]["summary"]["skipped"], 2, "zxfw 已成功且 FID 存在项跳过 2 份")
    checks.eq(transport.count(lambda r: r["method"] == "GET" and r["url"].startswith("https://oss.court.example/")), 2,
              "zxfw 跳过项不重复下载文件")
    checks.true(any(r["method"] == "POST" and r["url"] == list_url for r in transport.requests[before:]), "zxfw 跳过运行仍列出列表")

    # 逐文件失败：B 文件 500 → summary 2 份中 1 成功 1 失败
    state["file_fail"] = {"b"}
    out2 = work / "zxfw-partial"
    partial = run_task({"action": "download", "task": {"id": "court-z2", "url": url}, "outputDir": str(out2)}, http_transport=transport)
    checks.true(partial["ok"], "zxfw 部分失败仍返回逐文件结果")
    checks.eq(partial["result"]["summary"], {"total": 2, "success": 1, "failed": 1, "skipped": 0}, "zxfw 逐文件失败 summary=1 成功 1 失败")
    checks.eq(partial["result"]["status"], "partial", "zxfw 部分失败 status=partial")
    checks.eq(partial["result"]["failed_details"][0]["name"], "送达文书A", "zxfw 失败项具名")
    # 续跑：跳过已成功 A，仅重试失败 B
    state["file_fail"] = set()
    before_calls = len(state["file_calls"])
    retried = run_task({"action": "download", "task": {"id": "court-z2", "url": url}, "outputDir": str(out2),
                        "skipRemoteIds": ["DOC-A"]}, http_transport=transport)
    new_calls = state["file_calls"][before_calls:]
    checks.eq(new_calls, ["https://oss.court.example/b.pdf"], "zxfw 续跑仅下载缺失/失败项")
    checks.eq(retried["result"]["summary"], {"total": 2, "success": 1, "failed": 0, "skipped": 1}, "zxfw 续跑 summary=1 成功 1 跳过")

    # DB/登记失败不是完整归档成功
    out3 = work / "zxfw-regfail"
    holder = {}

    class FailingRegistrar(runtime.DocumentService):
        def _should_fail(self, path):
            return path.replace("\\", "/").endswith("送达文书A_1.pdf")

    task_dto = runtime.Task("court-z3", url, {"operator": "probe-operator"})
    registrar = FailingRegistrar(task_dto)
    reg_fail = run_task({"action": "download", "task": {"id": "court-z3", "url": url}, "outputDir": str(out3)},
                        http_transport=transport, document_service=registrar)
    checks.true(reg_fail["ok"], "zxfw 登记部分失败仍逐文件回报")
    checks.eq(reg_fail["result"]["summary"], {"total": 2, "success": 1, "failed": 1, "skipped": 0}, "zxfw 登记失败计入真实失败")
    checks.eq(reg_fail["result"]["status"], "partial", "zxfw 登记失败 status=partial 非完整成功")
    # 全部登记失败 → 失败，不假成功
    class AllFailRegistrar(runtime.DocumentService):
        def _should_fail(self, path):
            return True

    all_fail = run_task({"action": "download", "task": {"id": "court-z4", "url": url}, "outputDir": str(work / "zxfw-regall")},
                        http_transport=transport, document_service=AllFailRegistrar(runtime.Task("court-z4", url, {})))
    checks.true(not all_fail["ok"] and all_fail["error"]["code"] == "ZXFW_FILE_DOWNLOAD_FAILED",
                "zxfw 全部登记失败报失败 ZXFW_FILE_DOWNLOAD_FAILED")

    # 独立用户签收：成功一次；timeout/未知不自动重发（每次动作只发 1 次）
    for mode, expected, label in (("ok", "confirmed", "签收成功 confirmed"), ("timeout", "unknown", "签收超时 unknown"),
                                  ("http500", "unknown", "签收 500 unknown"), ("nonjson", "unknown", "签收非 JSON unknown"),
                                  ("reject", "rejected", "签收业务拒绝 rejected")):
        state["confirm_mode"] = mode
        before_n = transport.count(lambda r: "updateSdxxBySdzt" in r["url"])
        response = run_task({"action": "confirm_receipt", "task": {"id": "court-z1", "url": url}, "outputDir": str(out)}, http_transport=transport)
        after_n = transport.count(lambda r: "updateSdxxBySdzt" in r["url"])
        checks.true(response["ok"] and response["result"]["status"] == expected, f"zxfw {label}")
        checks.eq(after_n - before_n, 1, f"zxfw {label} 仅发送一次不自动重试")
        if expected == "unknown":
            checks.true(response["result"].get("message"), f"zxfw {label} 提示人工核对")

    # 不支持签收的平台具名拒绝
    other = run_task({"action": "confirm_receipt", "task": {"id": "court-x", "url": "https://sd.gdems.com/x"}, "outputDir": str(out)}, http_transport=transport)
    checks.true(not other["ok"] and other["error"]["code"] == "COURT_PLATFORM_UNSUPPORTED", "zxfw 外平台签收动作具名拒绝")


# ===========================================================================
# 2. 司法送达网 sfdw（Vue / 手机号后 6 位 / DOM 下载夹具）
# ===========================================================================
def check_sfdw(work: Path, checks: Checks):
    url = "https://sfpt.cdfy12368.gov.cn/link/synth123"
    docs = [
        {"wjmc": "司法文书一", "wjgs": "pdf", "sdjzwjid": "SF-1"},
        {"wjmc": "司法文书二", "wjgs": "pdf", "sdjzwjid": "SF-2"},
        {"wjmc": "司法文书三", "wjgs": "pdf", "sdjzwjid": "SF-3"},
    ]
    state = {"code": "", "verified": False, "fail_ids": {"SF-2"}, "cancel": False}

    def evaluate(page, js, arg=None):
        if "app.checkYzm" in js:
            if state["cancel"]:
                raise runtime.CourtCancelled("synthetic cancel")
            state["verified"] = state["code"] == "123456"
            return "called app.checkYzm()" if state["verified"] else "app.checkYzm not found"
        if "JSON.stringify(app.$data)" in js:
            return json.dumps({"isVerified": state["verified"], "wsList": docs if state["verified"] else [], "ah": "合成案号", "fymc": "合成法院"}, ensure_ascii=False)
        if "downloadFile" in js:
            ws = json.loads(arg) if isinstance(arg, str) else {}
            page.current["doc"] = ws.get("sdjzwjid")
            if page.listeners.get("download") and page.current["doc"] not in state["fail_ids"]:
                page.emit("download", FakeDownload(f"{ws.get('wjmc', 'doc')}.{ws.get('wjgs', 'pdf')}", b"SFDW-" + page.current["doc"].encode()))
            return "called downloadFile"
        return None

    def download_provider(page):
        doc_id = page.current.get("doc")
        if doc_id in state["fail_ids"]:
            raise FakeTimeout("no download")
        return FakeDownload(f"sfdw_{doc_id}.pdf", b"SFDW-" + doc_id.encode())

    page = FakePage(
        url=url, goto_map={url: "https://sfpt.cdfy12368.gov.cn/pc.html?tdhParams=synth"},
        specs={
            "#checkCode": [{"name": "checkCode", "visible": True, "fill": lambda el, v: state.__setitem__("code", v)}],
            "__reload__": lambda p: state.update(code="", verified=False),
        },
        evaluate_fn=evaluate, download_provider=download_provider,
    )
    browser = FakeBrowserService(page)
    out = work / "sfdw"
    response = run_task({
        "action": "download",
        "task": {"id": "court-s1", "url": url, "config": {"sfdw_phone_tail6_candidates": ["000000", "123456"]}},
        "outputDir": str(out),
    }, browser_service=browser)
    checks.true(response["ok"], "sfdw 合成 DOM/下载夹具成功")
    result = response["result"]
    checks.eq(result["summary"], {"total": 3, "success": 2, "failed": 1, "skipped": 0}, "sfdw summary=2 成功 1 失败")
    checks.eq(page.reloads, 1, "sfdw 后 6 位第一候选失败后刷页重试第二候选")
    checks.true(len(result["files"]) == 2 and all(f.startswith("mat-") for f in result["files"]), "sfdw 返回 2 真实 FID")
    mapping = fid_file_map(out, result["files"])
    checks.eq(sorted(p.read_bytes() for p in mapping.values()), [b"SFDW-SF-1", b"SFDW-SF-3"], "sfdw 保存真实字节")
    checks.eq(result["failed_details"][0]["name"], "司法文书二.pdf", "sfdw 逐文件失败具名")
    checks.eq(response["browser"], {"opened": 1, "closed": 1}, "sfdw 成功后 browser context 清理")

    # 全部失败：失败路径也清理 context
    state["fail_ids"] = {"SF-1", "SF-2", "SF-3"}
    page2 = FakePage(
        url=url, goto_map={url: "https://sfpt.cdfy12368.gov.cn/pc.html?tdhParams=synth"},
        specs={
            "#checkCode": [{"name": "checkCode", "visible": True, "fill": lambda el, v: state.__setitem__("code", v)}],
            "__reload__": lambda p: state.update(code="", verified=False),
        },
        evaluate_fn=evaluate, download_provider=download_provider,
    )
    browser2 = FakeBrowserService(page2)
    failed = run_task({"action": "download", "task": {"id": "court-s2", "url": url, "config": {"sfdw_phone_tail6": "123456"}}, "outputDir": str(work / "sfdw-fail")}, browser_service=browser2)
    checks.true(not failed["ok"], "sfdw 全部下载失败为失败")
    checks.eq(failed["browser"], {"opened": 1, "closed": 1}, "sfdw 失败后 browser context 清理")

    # 取消：异常中断也清理 context
    state["fail_ids"] = set()
    state["cancel"] = True
    page3 = FakePage(
        url=url, goto_map={url: "https://sfpt.cdfy12368.gov.cn/pc.html?tdhParams=synth"},
        specs={
            "#checkCode": [{"name": "checkCode", "visible": True, "fill": lambda el, v: state.__setitem__("code", v)}],
            "__reload__": lambda p: state.update(code="", verified=False),
        },
        evaluate_fn=evaluate, download_provider=download_provider,
    )
    browser3 = FakeBrowserService(page3)
    cancelled = run_task({"action": "download", "task": {"id": "court-s3", "url": url, "config": {"sfdw_phone_tail6": "123456"}}, "outputDir": str(work / "sfdw-cancel")}, browser_service=browser3)
    checks.true(not cancelled["ok"] and cancelled["error"]["code"] == "COURT_CANCELLED", "sfdw 取消如实回报 COURT_CANCELLED")
    checks.eq(cancelled["browser"], {"opened": 1, "closed": 1}, "sfdw 取消后 browser context 清理")
    state["cancel"] = False


# ===========================================================================
# 3. 广东电子送达 gdems（确认按钮门禁 / ZIP / ../ 条目 / 失败非成功 0 件）
# ===========================================================================
def check_gdems(work: Path, checks: Checks):
    url = "https://sd.gdems.com/notice/abc"
    good_zip = make_zip([("文书一.pdf", b"GD-FILE-1"), ("sub/文书二.pdf", b"GD-FILE-2"), ("../evil.txt", b"EVIL")])
    state = {"zip": good_zip}

    def make_page(zip_bytes, confirm_visible=True):
        page = FakePage(url=url)

        def confirm_specs():
            return [{"name": "gdems_confirm", "visible": True}] if confirm_visible else []

        def download_specs():
            return [{"name": "gdems_download", "visible": True}]

        page._specs = {
            "#submit-btn": lambda: [{"name": "gdems_confirm_btn", "visible": True}] if confirm_visible else [],
            "#submit-btn, #confirm-btn, .submit-btn, .confirm-btn": confirm_specs,
            "a.downloadPackClass": download_specs,
        }
        page._texts = {"确认并预览材料": [{"name": "gdems_confirm_text", "visible": True,
                                          "click": lambda el, kw: page.clicks.append("gdems_confirm_clicked")}]}
        page._download_provider = lambda p: FakeDownload("materials.zip", zip_bytes)
        return page

    # A. 未授权批处理不代点「确认并预览材料」按钮
    page = make_page(good_zip)
    browser = FakeBrowserService(page)
    response = run_task({"action": "download", "task": {"id": "court-g0", "url": url}, "outputDir": str(work / "gdems-gate")}, browser_service=browser)
    checks.true(not response["ok"] and response["error"]["code"] == "USER_CONFIRM_REQUIRED", "gdems 未授权确认按钮：USER_CONFIRM_REQUIRED")
    checks.eq(response["error"].get("status"), "waiting_user", "gdems 未授权等待用户确认状态")
    checks.eq(response["error"]["context"].get("button"), "确认并预览材料", "gdems 明确呈示按钮名")
    checks.eq(page.clicks, [], "gdems 未授权不点击确认按钮")
    checks.eq(response["browser"], {"opened": 1, "closed": 1}, "gdems 等待用户后 context 清理")

    # B. 用户确认后：ZIP 含 2 合法文件和 ../ 条目 → 只登记 2 真实 FID 并返回 files
    page = make_page(good_zip)
    browser = FakeBrowserService(page)
    out = work / "gdems-ok"
    response = run_task({"action": "download", "task": {"id": "court-g1", "url": url}, "outputDir": str(out),
                         "userConfirmations": ["gdems_confirm"]}, browser_service=browser)
    checks.true(response["ok"], "gdems 合成 ZIP 夹具成功")
    result = response["result"]
    checks.eq(result["files"].__len__(), 2, "gdems files 返回 2 个真实 FID")
    checks.true(all(fid.startswith("mat-") for fid in result["files"]), "gdems 返回真实 mat- FID")
    checks.eq(result["file_count"], 2, "gdems file_count=2")
    mapping = fid_file_map(out, result["files"])
    checks.eq(sorted(p.read_bytes() for p in mapping.values()), [b"GD-FILE-1", b"GD-FILE-2"], "gdems 解压保存真实字节")
    checks.true(not list(out.rglob("evil.txt")), "gdems ../ 条目未落盘")
    checks.eq(result["skipped_entries"], ["../evil.txt"], "gdems 记录跳过不安全条目")
    checks.eq(result["summary"], {"total": 2, "success": 2, "failed": 0, "skipped": 0}, "gdems summary=2 成功")
    checks.true("gdems_confirm_clicked" in page.clicks or "gdems_confirm" in page.clicks, "gdems 用户确认后才点击确认按钮")

    # C. 解压失败是失败，不出现「成功 0 件」
    page = make_page(b"NOT-A-ZIP")
    browser = FakeBrowserService(page)
    failed = run_task({"action": "download", "task": {"id": "court-g2", "url": url}, "outputDir": str(work / "gdems-badzip"),
                       "userConfirmations": ["gdems_confirm"]}, browser_service=browser)
    checks.true(not failed["ok"] and failed["error"]["code"] == "GDEMS_ZIP_EXTRACT_FAILED", "gdems 解压失败为失败 GDEMS_ZIP_EXTRACT_FAILED")
    checks.true("成功下载并解压" not in failed["error"]["message"] and "成功" not in failed["error"]["message"].split("0/")[0],
                "gdems 解压失败不出现成功 0 件文案")
    checks.eq(failed["browser"], {"opened": 1, "closed": 1}, "gdems 解压失败 context 清理")

    # D. 部分条目损坏：逐文件回报，部分成功不假称完整归档
    corrupt = bytearray(make_zip([("好文书.pdf", b"GOOD-DATA"), ("坏文书.pdf", b"BAD-DATA")]))
    index = corrupt.find(b"BAD-DATA")
    corrupt[index] ^= 0xFF
    page = make_page(bytes(corrupt))
    browser = FakeBrowserService(page)
    partial = run_task({"action": "download", "task": {"id": "court-g3", "url": url}, "outputDir": str(work / "gdems-partial"),
                        "userConfirmations": ["gdems_confirm"]}, browser_service=browser)
    checks.true(partial["ok"], "gdems 部分条目损坏仍逐文件回报")
    checks.eq(partial["result"]["summary"], {"total": 2, "success": 1, "failed": 1, "skipped": 0}, "gdems 损坏条目 summary=1 成功 1 失败")
    checks.eq(partial["result"]["status"], "partial", "gdems 部分失败 status=partial")

    # E. 登记失败不是完整归档成功
    page = make_page(good_zip)
    browser = FakeBrowserService(page)
    task_dto = runtime.Task("court-g4", url, {"operator": "probe-operator"})
    registrar = runtime.DocumentService(task_dto)
    registrar.fail_when = lambda path: "sub" in path.replace("\\", "/") or "文书二" in path
    reg = run_task({"action": "download", "task": {"id": "court-g4", "url": url}, "outputDir": str(work / "gdems-regfail"),
                    "userConfirmations": ["gdems_confirm"]}, browser_service=browser, document_service=registrar)
    checks.true(reg["ok"], "gdems 登记部分失败仍逐文件回报")
    checks.eq(reg["result"]["summary"], {"total": 2, "success": 1, "failed": 1, "skipped": 0}, "gdems 登记失败计为真实失败")
    checks.eq(reg["result"]["status"], "partial", "gdems 登记失败 status=partial")

    # F. 无文书：明确无文书，不是失败也不是成功 0 件
    page = make_page(good_zip, confirm_visible=False)
    browser = FakeBrowserService(page)
    empty = run_task({"action": "download", "task": {"id": "court-g5", "url": url}, "outputDir": str(work / "gdems-empty")}, browser_service=browser)
    checks.true(empty["ok"] and empty["result"]["status"] == "no_document" and empty["result"]["files"] == [], "gdems 无文书明确 no_document")


# ===========================================================================
# 4. 湖北 hbfy（免账号 HTTP / 验证码暂停续跑 / 账号模式 / 浏览器缺失）
# ===========================================================================
def check_hbfy(work: Path, checks: Checks):
    base_transport_state = {"doc_fail": "/files/3"}

    def public_handler(method, url, headers, body, parsed, state):
        if method == "POST" and url.startswith("http://dzsd.hbfy.gov.cn/delimobile/tDeliSms/findSmsInfo"):
            if state.get("need_captcha") and parsed and parsed.get("code"):
                if parsed.get("code") == "abcd" and parsed.get("uuid") == "U-1":
                    return json_response(200, {"data": {"isNeedCaptcha": "N", "docList": [
                        {"id": "H1", "docName": "湖北文书一", "downloadPath": "/files/1", "pdfPath": "a.pdf"},
                    ]}}, url)
                return json_response(200, {"data": {"isNeedCaptcha": "Y", "docList": []}}, url)
            if state.get("need_captcha"):
                return json_response(200, {"data": {"isNeedCaptcha": "Y", "docList": []}}, url)
            return json_response(200, {"data": {"isNeedCaptcha": "N", "docList": [
                {"id": "H1", "docName": "湖北文书一", "downloadPath": "/files/1", "pdfPath": "a.pdf"},
                {"id": "H2", "docName": "湖北文书二", "downloadPath": "/files/2", "pdfPath": "b.pdf"},
                {"id": "H3", "docName": "湖北文书三", "downloadPath": "/files/3", "pdfPath": "c.pdf"},
            ]}}, url)
        if method == "POST" and url.startswith("http://dzsd.hbfy.gov.cn/delimobile/loginCaptcha"):
            state["captcha_fetches"] = state.get("captcha_fetches", 0) + 1
            image = base64.b64encode(b"HBFY-CAPTCHA-PNG").decode("ascii")
            return json_response(200, {"data": {"uuid": "U-1", "img": "data:image/png;base64," + image}}, url)
        if method == "GET" and url.startswith("http://dzsd.hbfy.gov.cn/delimobile/files/"):
            if url.endswith(state.get("doc_fail", "/files/3")) or url.endswith("/files/3"):
                return text_response(500, "not found", url)
            if url.endswith("/files/1"):
                return bytes_response(200, b"HBFY-1", url)
            if url.endswith("/files/2"):
                return bytes_response(200, b"HBFY-2", url)
        raise AssertionError(f"unexpected hbfy public request: {method} {url}")

    state = {}
    transport = Transport(lambda m, u, h, b, p: public_handler(m, u, h, b, p, state))
    url = "http://dzsd.hbfy.gov.cn/hb/msg=MSG123"
    out = work / "hbfy-public"
    response = run_task({"action": "download", "task": {"id": "court-h1", "url": url}, "outputDir": str(out)}, http_transport=transport)
    checks.true(response["ok"], "hbfy 免账号 HTTP 合成夹具成功")
    checks.eq(response["result"]["summary"], {"total": 3, "success": 2, "failed": 1, "skipped": 0}, "hbfy 3 件中 1 失败 summary=2 成功 1 失败")
    checks.eq(response["result"]["status"], "partial", "hbfy partial 状态")
    mapping = fid_file_map(out, response["result"]["files"])
    checks.eq(sorted(p.read_bytes() for p in mapping.values()), [b"HBFY-1", b"HBFY-2"], "hbfy 保存真实字节")
    checks.eq(response["result"]["failed_details"][0]["name"], "湖北文书三", "hbfy 失败项具名")
    checks.eq(response["browser"], {"opened": 0, "closed": 0}, "hbfy HTTP 链路不开浏览器")

    # 验证码缺私有识别器：待人工（1 次取图，不 12 次空识别），续跑后成功
    state2 = {"need_captcha": True, "captcha_fetches": 0}
    transport2 = Transport(lambda m, u, h, b, p: public_handler(m, u, h, b, p, state2))
    waiting = run_task({"action": "download", "task": {"id": "court-h2", "url": url}, "outputDir": str(work / "hbfy-captcha")}, http_transport=transport2)
    checks.true(not waiting["ok"] and waiting["error"]["code"] == "CAPTCHA_REQUIRED", "hbfy 验证码缺包 → CAPTCHA_REQUIRED 待人工")
    checks.eq(waiting["error"].get("status"), "waiting_captcha", "hbfy 验证码待人工状态")
    checks.eq(state2["captcha_fetches"], 1, "hbfy 缺识别器只取一次验证码图（不是 12 次空识别）")
    captcha = waiting["error"]["captcha"]
    checks.eq(captcha["provider"], "hbfy_public", "hbfy 验证码 provider")
    checks.eq(base64.b64decode(captcha["imageBase64"]), b"HBFY-CAPTCHA-PNG", "hbfy 验证码图像真实回传")
    checks.eq(captcha["state"]["uuid"], "U-1", "hbfy 续跑 state 带 uuid")
    resumed = run_task({"action": "download", "task": {"id": "court-h2", "url": url}, "outputDir": str(work / "hbfy-captcha"),
                        "captchaAnswer": "abcd", "captchaState": captcha["state"]}, http_transport=transport2)
    checks.true(resumed["ok"] and resumed["result"]["summary"]["success"] == 1, "hbfy 人工验证码续跑成功")
    code_calls = [r for r in transport2.requests if "findSmsInfo" in r["url"] and isinstance(r["body"], dict) and r["body"].get("code") == "abcd"]
    checks.eq(len(code_calls), 1, "hbfy 续跑携带人工验证码与 uuid 提交")
    checks.eq(code_calls[0]["body"].get("uuid"), "U-1", "hbfy 续跑 uuid 一致")

    # 免账号 HTTP 拿不到文书（文件全部下载失败）且浏览器缺失 → 降级报告确切环境
    def empty_docs(method, url, headers, body, parsed):
        if method == "POST" and "findSmsInfo" in url:
            return json_response(200, {"data": {"isNeedCaptcha": "N", "docList": [
                {"id": "H9", "docName": "湖北文书九", "downloadPath": "/files/bad", "pdfPath": "z.pdf"},
            ]}}, url)
        if method == "GET" and url.startswith("http://dzsd.hbfy.gov.cn/delimobile/files/"):
            return text_response(500, "fail", url)
        raise AssertionError(f"unexpected: {method} {url}")
    transport3 = Transport(empty_docs)
    missing = run_task({"action": "download", "task": {"id": "court-h3", "url": url}, "outputDir": str(work / "hbfy-nobrowser")}, http_transport=transport3)
    checks.true(not missing["ok"] and missing["error"]["code"] == "ZXFW_BROWSER_UNAVAILABLE", "hbfy 降级缺浏览器报 ZXFW_BROWSER_UNAVAILABLE")
    checks.true("playwrightInstalled" in missing["error"]["message"] and "修复" in missing["error"]["message"], "hbfy 缺浏览器报告确切环境与修复")
    checks.true(missing["error"]["context"]["environment"]["python"] == sys.executable, "hbfy 环境报告含真实 python 路径")

    # 账号模式（daolv 基类）：识别器可用 → 2 份成功；缺识别器 → 待人工续跑
    account = run_account_fixture(work, checks, "http://dzsd.hbfy.gov.cn/sfsddz", "hbfy", {"hbfy_account": "1234567890123456", "hbfy_password": "pw"}, "dzsd.hbfy.gov.cn")


def run_account_fixture(work: Path, checks: Checks, login_url: str, label: str, config: dict, host: str):
    """道律/湖北/江西共用账号模式合成夹具：登录 → 列表 → input → 下载。"""
    state = {"checkyzm": [], "logins": 0, "captcha_fetches": 0, "downloads": 0, "resume": False}
    base = f"http://{host}"
    rows = "".join(
        f'<tr><td title="合成文书{i}"><a href="#">标题</a></td><td><a onclick="toViewInput(\'ACCT-{i}\');return false;" href="#">查看</a></td></tr>'
        for i in (1, 2)
    )
    list_urls = [
        f"{base}:80/deli/TdeliPubRecord/tdelipubrecord!todoList.action",
        f"{base}:80/deli/TdeliPubRecord/tdelipubrecord!doneList.action",
        f"{base}:80/deli/TdeliPubRecord/tdelipubrecord!expiredList.action",
    ]

    def handler(method, url, headers, body, parsed):
        if method == "GET" and url == login_url:
            return text_response(200, "<html>login</html>", url, headers={"set-cookie": "JSESSIONID=synth-session; Path=/"})
        if method == "GET" and url.startswith(f"{base}:80/deli/images/yanz.png"):
            state["captcha_fetches"] += 1
            return bytes_response(200, b"CAPTCHA-PNG-" + host.encode(), url, content_type="image/png")
        if method == "POST" and url.endswith("checkyzmAjaxp.action"):
            answer = None
            if isinstance(body, bytes):
                from urllib.parse import parse_qs
                answer = parse_qs(body.decode()).get("yzm", [""])[0]
            state["checkyzm"].append(answer)
            return text_response(200, "1" if answer == "abcd" else "0", url)
        if method == "POST" and url.endswith("dologinAjax.action"):
            state["logins"] += 1
            return json_response(200, {"success": True, "message": {"result": True}}, url)
        if method == "GET" and url.endswith("login!main.action"):
            return text_response(200, "<html>main</html>", url)
        if method == "GET" and url in list_urls:
            return text_response(200, f"<table>{rows}</table>" if url == list_urls[0] else "<table></table>", url)
        if method == "GET" and "tdelipubrecord!input.action?id=" in url:
            doc_id = url.rsplit("=", 1)[-1]
            return text_response(200, f'<a href="/deli/TsysFilesInfo/tsysfilesinfo!downloadByPath.action?path=p_{doc_id}">下载</a>', url)
        if method == "GET" and "downloadByPath.action" in url:
            state["downloads"] += 1
            index = url.rsplit("-", 1)[-1]
            return bytes_response(200, b"ACCT-" + index.encode(), url, content_type="application/pdf")
        raise AssertionError(f"unexpected account request: {method} {url} body={body!r}")

    transport = Transport(handler)
    url = login_url
    out = work / (label + "-acct")
    request = {"action": "download", "task": {"id": f"court-{label}-a1", "url": url, "config": dict(config, operator="probe-operator")}, "outputDir": str(out)}
    # A. 缺私有识别器 → CAPTCHA_REQUIRED（不空转）
    waiting = run_task(request, http_transport=transport)
    checks.true(not waiting["ok"] and waiting["error"]["code"] == "CAPTCHA_REQUIRED", f"{label} 账号模式缺识别器 → CAPTCHA_REQUIRED")
    checks.eq(waiting["error"]["captcha"]["provider"], "daolv", f"{label} 账号模式验证码 provider=daolv")
    checks.eq(state["captcha_fetches"], 1, f"{label} 账号模式只取一次验证码图（不是 12 次空识别）")
    checks.eq(state["checkyzm"], [], f"{label} 账号模式缺识别器不发空识别 checkyzm")
    # B. 人工验证码续跑 → 登录 + 2 份成功
    resumed = run_task({**request, "captchaAnswer": "abcd", "captchaState": waiting["error"]["captcha"]["state"]}, http_transport=transport)
    checks.true(resumed["ok"], f"{label} 账号模式人工验证码续跑成功")
    checks.eq(resumed["result"]["summary"], {"total": 2, "success": 2, "failed": 0, "skipped": 0}, f"{label} 账号模式 summary=2 成功")
    checks.true(len(resumed["result"]["files"]) == 2 and all(f.startswith("mat-") for f in resumed["result"]["files"]), f"{label} 账号模式返回 2 真实 FID")
    mapping = fid_file_map(out, resumed["result"]["files"])
    checks.eq(sorted(p.read_bytes() for p in mapping.values()), [b"ACCT-1", b"ACCT-2"], f"{label} 账号模式保存真实字节")
    checks.eq(state["checkyzm"][-1], "abcd", f"{label} 账号模式续跑提交人工验证码")
    # C. 识别器可用直接成功
    transport2 = Transport(handler)
    state["checkyzm"].clear()
    direct = run_task({"action": "download", "task": {"id": f"court-{label}-a2", "url": url, "config": dict(config, operator="probe-operator")}, "outputDir": str(work / (label + "-acct2"))},
                      http_transport=transport2, captcha_recognizer=lambda image_bytes: "abcd")
    checks.true(direct["ok"] and direct["result"]["summary"]["success"] == 2, f"{label} 账号模式识别器可用直接成功")
    return resumed


# ===========================================================================
# 5. 江西 jxfy（仅账号模式）
# ===========================================================================
def check_jxfy(work: Path, checks: Checks):
    run_account_fixture(work, checks, "http://sfsd.jxfy.gov.cn/sfsddz", "jxfy",
                        {"jxfy_account": "1234567890123456", "jxfy_password": "pw"}, "sfsd.jxfy.gov.cn")
    transport = Transport(lambda *a: (_ for _ in ()).throw(AssertionError("no request expected")))
    bad = run_task({"action": "download", "task": {"id": "court-j0", "url": "http://sfsd.jxfy.gov.cn/other"}, "outputDir": str(work / "jxfy-bad")}, http_transport=transport)
    checks.true(not bad["ok"] and bad["error"]["code"] == "COURT_PLATFORM_UNSUPPORTED", "jxfy 仅账号入口，其他链接具名拒绝")


# ===========================================================================
# 6. 简易送达 jysd（所选律师手机号 / iframe / 逐文件失败 / 下载并核验门禁）
# ===========================================================================
def check_jysd(work: Path, checks: Checks):
    url = "https://jysd.10102368.com/sd/synth"
    state = {"fills": [], "clicks": [], "confirm_visible": False, "dialog_clicked": False}

    def make_page(mode="partial"):
        page = FakePage(url=url)
        frame = FakeFrame("https://sd5.sifayun.com/checkLoginPc")

        def fill_phone(el, value):
            state["fills"].append(value)

        def login_click(el, kwargs):
            state["clicks"].append("login")
            frame.url = "https://sd5.sifayun.com/middlePagePc"

        def view_click(el, kwargs):
            state["clicks"].append("view")
            frame.url = "https://sd5.sifayun.com/home"

        def confirm_click(el, kwargs):
            state["dialog_clicked"] = True
            state["clicks"].append("confirm_dl")
            page.current["dialog_ok"] = True

        frame._specs = {
            "input[placeholder*='手机号']": [{"name": "phone", "visible": True, "fill": fill_phone}],
            "button:has-text('登录')": [{"name": "login", "visible": True, "click": login_click}],
            "button:has-text('查看文书详情')": [{"name": "view", "visible": True, "click": view_click}],
            ".el-table__body-wrapper tr.el-table__row": lambda: [
                {
                    "name": f"row{i}",
                    "children": {
                        "td:nth-child(2) .cell": [{"name": f"cell{i}", "text": f"简易文书{i + 1}"}],
                        "button:has-text('下载')": [{"name": f"dl{i}", "visible": True,
                                                      "click": lambda el, kw, i=i: page.current.__setitem__("row", i)}],
                    },
                    "evaluate": lambda js, arg, i=i: page.current.__setitem__("row", i),
                }
                for i in range(3)
            ],
            ".checkFileDialog .el-dialog__wrapper:not([style*='display: none']) button:has-text('下载文书并核验')":
                lambda: [{"name": "confirm_dl", "visible": True, "click": confirm_click}] if state["confirm_visible"] else [],
        }
        page.frames = [frame]
        page._download_provider = lambda p: _jysd_download(p, mode)
        return page

    def _jysd_download(page, mode):
        row = page.current.get("row", -1)
        if mode == "dialog":
            if page.current.get("dialog_ok"):
                return FakeDownload("简易确认.pdf", b"JYSD-DIALOG")
            raise FakeTimeout("dialog required")
        if row == 1:
            raise FakeTimeout("行 2 下载失败")
        return FakeDownload(f"简易{row + 1}.pdf", f"JYSD-{row + 1}".encode())

    # A. 3 件中 1 失败；只尝试所选律师手机号
    state.update(fills=[], clicks=[], confirm_visible=False, dialog_clicked=False)
    page = make_page("partial")
    browser = FakeBrowserService(page)
    out = work / "jysd"
    response = run_task({"action": "download", "task": {"id": "court-y1", "url": url, "config": {"jysd_lawyer_phones": ["13800000001"]}}, "outputDir": str(out)}, browser_service=browser)
    checks.true(response["ok"], "jysd 合成 iframe/表格夹具成功")
    checks.eq(response["result"]["summary"], {"total": 3, "success": 2, "failed": 1, "skipped": 0}, "jysd summary=2 成功 1 失败")
    mapping = fid_file_map(out, response["result"]["files"])
    checks.eq(sorted(p.read_bytes() for p in mapping.values()), [b"JYSD-1", b"JYSD-3"], "jysd 保存真实字节")
    checks.eq([value for value in state["fills"] if value], ["13800000001"], "jysd 只尝试所选律师手机号（不扫全用户）")
    checks.eq(response["browser"], {"opened": 1, "closed": 1}, "jysd 成功后 context 清理")

    # B. 「下载文书并核验」按钮：未授权批处理不代点，明确等待用户
    state.update(fills=[], clicks=[], confirm_visible=True, dialog_clicked=False)
    page = make_page("dialog")
    browser = FakeBrowserService(page)
    gate = run_task({"action": "download", "task": {"id": "court-y2", "url": url, "config": {"jysd_lawyer_phones": ["13800000001"]}}, "outputDir": str(work / "jysd-gate")}, browser_service=browser)
    checks.true(not gate["ok"] and gate["error"]["code"] == "USER_CONFIRM_REQUIRED", "jysd 未授权不代点「下载文书并核验」")
    checks.eq(gate["error"]["context"].get("button"), "下载文书并核验", "jysd 明确呈示按钮名")
    checks.eq(gate["error"].get("status"), "waiting_user", "jysd 等待用户确认状态")
    checks.eq(state["dialog_clicked"], False, "jysd 未授权确认按钮零点击")
    checks.eq(gate["browser"], {"opened": 1, "closed": 1}, "jysd 等待用户后 context 清理")


# ===========================================================================
# 7. 道律 daolv（未知道律域动态适配 / 账号模式）
# ===========================================================================
def check_daolv(work: Path, checks: Checks):
    host = "daolv.example.test"
    run_account_fixture(work, checks, f"http://{host}/sfsddz", "daolv",
                        {"hbfy_account": "1234567890123456", "hbfy_password": "pw"}, host)


# ===========================================================================
# 8. 浏览器缺二进制报告确切环境
# ===========================================================================
def check_browser_unavailable(work: Path, checks: Checks):
    url = "https://sd.gdems.com/notice/no-browser"
    response = run_task({"action": "download", "task": {"id": "court-b1", "url": url}, "outputDir": str(work / "nobrowser")},
                        http_transport=Transport(lambda *a: (_ for _ in ()).throw(AssertionError("no HTTP expected"))))
    checks.true(not response["ok"] and response["error"]["code"] == "ZXFW_BROWSER_UNAVAILABLE", "浏览器缺二进制报 ZXFW_BROWSER_UNAVAILABLE")
    message = response["error"]["message"]
    checks.true("广东电子送达" in message and "Chromium" in message and "python" in message and "playwright install chromium" in message,
                "浏览器缺二进制报告确切平台/环境/修复命令")
    env = response["error"]["context"]["environment"]
    import importlib.util as _importlib_util

    checks.eq(env["python"], sys.executable, "浏览器环境报告含真实 python 路径")
    checks.eq(env["playwrightInstalled"], _importlib_util.find_spec("playwright") is not None,
              "浏览器环境如实报告 playwrightInstalled（未注入浏览器服务即不可用）")
    checks.true("pythonVersion" in env and env["chromiumAvailable"] is False, "浏览器环境报告含版本与 Chromium 不可用实况")
    checks.eq(response["browser"], {"opened": 0, "closed": 0}, "缺二进制未创建 context")


def main():
    if hasattr(time, "sleep"):
        time.sleep = lambda *_args, **_kwargs: None  # 合成夹具不等待真实退避
    temp_root = Path(os.environ.get("TEMP") or os.environ.get("TMP") or "<home>//Downloads/Programs/juscite-tests-81c84f64")
    temp_root.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="P05-W59-court-", dir=str(temp_root)))
    previous_tempdir = tempfile.tempdir
    tempfile.tempdir = str(work)
    checks = Checks()
    try:
        check_zxfw(work, checks)
        check_sfdw(work, checks)
        check_gdems(work, checks)
        check_hbfy(work, checks)
        check_jxfy(work, checks)
        check_jysd(work, checks)
        check_daolv(work, checks)
        check_browser_unavailable(work, checks)
        print(f"COURT_DOCUMENT_SYNTHETIC_PASS {len(checks.items)} checks; real court/accounts/VPN/legal receipt effect NOT_RUN/UNKNOWN")
        return 0
    finally:
        tempfile.tempdir = previous_tempdir
        try:
            shutil.rmtree(work, ignore_errors=True)
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main())
